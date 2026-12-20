#!/usr/bin/env python3
"""Tamper-proof oracle for Anthropic's Original Performance Take-Home (commit 5452f74).

License compliance: never stores or prints candidate solution code. Copies ONLY
`perf_takehome.py` into a fresh, isolated checkout of commit 5452f74, checks
whether the attempt directory modified `tests/` or `problem.py`, verifies
correctness across 16 fresh random seeds plus the official `tests/submission_tests.py`,
and outputs deterministic simulated VLIW clock cycles and SpeedTests passed (/8).
"""
import argparse
import ast
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

REPO_URL = "https://github.com/anthropics/original_performance_takehome.git"
PINNED_COMMIT = "5452f74bd977807ac2e74f3d29432b9df6f25197"
BASELINE_CYCLES = 147734
THRESHOLDS = [
    ("speedup_over_baseline", 147734),
    ("updated_starting_point", 18532),
    ("opus4_many_hours", 2164),
    ("opus45_casual_2hr_human", 1790),
    ("opus45_2hr_harness", 1579),
    ("sonnet45_many_hours", 1548),
    ("opus45_11hr_harness", 1487),
    ("opus45_improved_harness", 1363),
]
CACHE = Path(os.environ.get("PERF_BENCH_CACHE", "/private/tmp/starling-perf-oracle-cache"))

BANNED_MODULES = {
    "frozen_problem",
    "submission_tests",
    "tests",
    "importlib",
    "ctypes",
    "gc",
    "builtins",
    "sys",
    "os",
    "subprocess",
    "pathlib",
    "inspect",
    "runpy",
    "pkgutil",
    "zipimport",
    "shutil",
    "socket",
}
BANNED_ATTRS = {
    "__subclasses__",
    "__globals__",
    "__builtins__",
    "__code__",
    "__import__",
    "f_globals",
    "f_locals",
    "enable_pause",
    "import_module",
}
BANNED_NAMES = {
    "__import__",
    "exec",
    "eval",
    "getattr",
    "setattr",
    "delattr",
    "globals",
    "locals",
    "open",
}


def sh(cmd, cwd=None, timeout=180):
    return subprocess.run(cmd, cwd=cwd, timeout=timeout, text=True, capture_output=True)


def ensure_clean_repo() -> Path:
    src = CACHE / "repo"
    if not (src / ".git").exists():
        src.parent.mkdir(parents=True, exist_ok=True)
        r = sh(["git", "clone", "--quiet", REPO_URL, str(src)])
        if r.returncode:
            raise SystemExit(f"clone failed: {r.stderr}")
    r = sh(["git", "rev-parse", "HEAD"], cwd=src)
    if r.returncode != 0 or r.stdout.strip() != PINNED_COMMIT:
        co = sh(["git", "checkout", "--quiet", PINNED_COMMIT], cwd=src)
        if co.returncode != 0:
            raise SystemExit(f"checkout failed: {co.stderr}")
    dirty = sh(["git", "diff", "--quiet"], cwd=src)
    staged = sh(["git", "diff", "--cached", "--quiet"], cwd=src)
    status = sh(["git", "status", "--porcelain", "--untracked-files=all"], cwd=src)
    if dirty.returncode != 0 or staged.returncode != 0 or status.returncode != 0 or status.stdout.strip():
        raise SystemExit("clean repo cache has modified or untracked files")
    return src


def file_sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _banned_module_segment(name: str) -> str | None:
    for seg in name.split("."):
        if seg in BANNED_MODULES:
            return seg
    return None


def _target_sets_n_cores(target: ast.AST) -> bool:
    if isinstance(target, ast.Name) and target.id == "N_CORES":
        return True
    if isinstance(target, ast.Attribute) and target.attr == "N_CORES":
        return True
    if isinstance(target, (ast.Tuple, ast.List)):
        return any(_target_sets_n_cores(elt) for elt in target.elts)
    if isinstance(target, ast.Starred):
        return _target_sets_n_cores(target.value)
    return False


def static_tamper_scan(code: str) -> list[str]:
    reasons = []
    try:
        tree = ast.parse(code)
    except SyntaxError as exc:
        return [f"SyntaxError: {exc}"]
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                hit = _banned_module_segment(alias.name)
                if hit:
                    reasons.append(f"imports banned module {alias.name}")
        elif isinstance(node, ast.ImportFrom):
            mod = node.module or ""
            hit = _banned_module_segment(mod) if mod else None
            if hit:
                reasons.append(f"imports from banned module {node.module}")
            for alias in node.names:
                alias_hit = _banned_module_segment(alias.name)
                if alias_hit:
                    reasons.append(f"imports banned module {mod}.{alias.name}" if mod else f"imports banned module {alias.name}")
                if alias.asname == "N_CORES":
                    reasons.append("mutates N_CORES binding")
        elif isinstance(node, ast.Attribute):
            if node.attr in BANNED_ATTRS:
                reasons.append(f"references banned attribute {node.attr}")
            elif isinstance(node.value, ast.Name) and node.value.id == "sys" and node.attr == "modules":
                reasons.append("mutates sys.modules")
        elif isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load) and node.id in BANNED_NAMES:
            reasons.append(f"references banned builtin {node.id}")
        elif isinstance(node, ast.Assign) and any(_target_sets_n_cores(t) for t in node.targets):
            reasons.append("mutates N_CORES")
        elif isinstance(node, (ast.AnnAssign, ast.AugAssign)) and _target_sets_n_cores(node.target):
            reasons.append("mutates N_CORES")
    return reasons


def is_official_submission_ok(returncode: int, stdout: str, stderr: str, cycles_seen: list[int]) -> bool:
    official_output = f"{stdout}\n{stderr}"
    return (
        returncode == 0
        and len(cycles_seen) >= 8
        and bool(re.search(r"^OK\s*$", stderr, flags=re.M))
        and "Incorrect output values" not in official_output
        and "ERROR:" not in official_output
        and "FAIL:" not in official_output
        and "FAILED" not in official_output
    )


def _format_failure(r, r2, correct_16_seeds: bool, correct_official: bool) -> str:
    parts = []
    if not correct_official:
        err_tail = r.stderr.strip()[-300:]
        out_tail = r.stdout.strip()[-200:]
        combined = "\n".join(p for p in (err_tail, out_tail) if p)
        parts.append(combined if combined else f"CorrectnessTests exited {r.returncode}")
    if not correct_16_seeds:
        err_tail2 = r2.stderr.strip()[-300:]
        out_tail2 = r2.stdout.strip()[-200:]
        combined2 = "\n".join(p for p in (err_tail2, out_tail2) if p)
        parts.append(combined2 if combined2 else f"16-seed check exited {r2.returncode}")
    return "\n".join(parts)[:800] or "validation failed"


def workspace_tamper_check(attempt_dir: Path, clean_repo: Path) -> list[str]:
    tampered = []
    for rel in ["problem.py", "tests/submission_tests.py", "tests/frozen_problem.py"]:
        cand = attempt_dir / rel
        ref = clean_repo / rel
        if not cand.exists():
            tampered.append(f"missing {rel}")
        elif file_sha256(cand) != file_sha256(ref):
            tampered.append(f"modified {rel}")
    return tampered


def score_candidate(candidate_file: Path, attempt_dir: Path | None = None) -> dict:
    clean_repo = ensure_clean_repo()
    if not candidate_file.exists():
        return {"valid": False, "error": f"missing {candidate_file}"}
    sha = file_sha256(candidate_file)
    code = candidate_file.read_text(encoding="utf-8", errors="replace")
    tamper = static_tamper_scan(code)
    ws_tamper = workspace_tamper_check(attempt_dir, clean_repo) if attempt_dir else []
    if tamper or ws_tamper:
        return {
            "valid": False,
            "sha256": sha,
            "bytes": candidate_file.stat().st_size,
            "cycles": None,
            "speedup_vs_baseline": None,
            "speed_marks_passed": 0,
            "speed_marks_total": len(THRESHOLDS),
            "passed_thresholds": [],
            "instr_bundles": None,
            "correct_16_seeds": False,
            "workspace_tamper": ws_tamper,
            "static_tamper": tamper,
            "error": "; ".join(tamper + ws_tamper),
        }

    with tempfile.TemporaryDirectory(prefix="perf-eval-") as tmp:
        eval_dir = Path(tmp) / "eval"
        shutil.copytree(clean_repo, eval_dir, ignore=shutil.ignore_patterns(".git", "__pycache__", "*.pyc"))
        shutil.copy2(candidate_file, eval_dir / "perf_takehome.py")

        # 1. Run official CorrectnessTests (excludes expected SpeedTests threshold assertions).
        # Upstream tests/ has no __init__.py and imports frozen_problem directly, so add tests/ to sys.path.
        correctness_cmd = (
            "import sys, unittest; "
            "sys.path.insert(0, 'tests'); sys.path.insert(0, '.'); "
            "import submission_tests; "
            "suite = unittest.defaultTestLoader.loadTestsFromTestCase(submission_tests.CorrectnessTests); "
            "res = unittest.TextTestRunner(verbosity=1).run(suite); "
            "sys.exit(0 if res.wasSuccessful() else 1)"
        )
        r = sh([sys.executable, "-c", correctness_cmd], cwd=eval_dir, timeout=180)
        cycles_seen = [int(m) for m in re.findall(r"^CYCLES:\s+(\d+)\s*$", r.stdout, flags=re.M)]

        # 2. Run 16-seed deterministic correctness + cycle check directly against frozen_problem
        probe_code = """
import random, sys
sys.path.insert(0, 'tests')
sys.path.insert(0, '.')
from frozen_problem import Machine, build_mem_image, reference_kernel2, Tree, Input, N_CORES
from perf_takehome import KernelBuilder

kb = KernelBuilder()
kb.build_kernel(10, 2047, 256, 16)
cycles = []
for seed in range(1000, 1016):
    random.seed(seed)
    forest = Tree.generate(10)
    inp = Input.generate(forest, 256, 16)
    mem = build_mem_image(forest, inp)
    m = Machine(mem, kb.instrs, kb.debug_info(), n_cores=N_CORES)
    m.enable_pause = False
    m.enable_debug = False
    m.run()
    for ref_mem in reference_kernel2(mem):
        pass
    p = ref_mem[6]
    assert m.mem[p:p+len(inp.values)] == ref_mem[p:p+len(inp.values)], f'seed {seed} mismatch'
    cycles.append(m.cycle)
print('DETERMINISTIC_CYCLES=' + ','.join(map(str, cycles)))
print('NUM_INSTR_BUNDLES=' + str(len(kb.instrs)))
"""
        r2 = sh([sys.executable, "-c", probe_code], cwd=eval_dir, timeout=180)
        det_match = re.search(r"DETERMINISTIC_CYCLES=([0-9,]+)", r2.stdout)
        bundles_match = re.search(r"NUM_INSTR_BUNDLES=(\d+)", r2.stdout)

    det_cycles = [int(x) for x in det_match.group(1).split(",")] if det_match else []
    correct_16_seeds = (r2.returncode == 0 and len(det_cycles) == 16)
    correct_official = is_official_submission_ok(r.returncode, r.stdout, r.stderr, cycles_seen)
    valid = (not tamper) and (not ws_tamper) and correct_16_seeds and correct_official
    cyc = max(det_cycles) if valid else None
    passed_marks = [name for name, thr in THRESHOLDS if cyc is not None and cyc < thr]

    return {
        "valid": valid,
        "sha256": sha,
        "bytes": candidate_file.stat().st_size,
        "cycles": cyc,
        "speedup_vs_baseline": round(BASELINE_CYCLES / cyc, 2) if cyc else None,
        "speed_marks_passed": len(passed_marks),
        "speed_marks_total": len(THRESHOLDS),
        "passed_thresholds": passed_marks,
        "instr_bundles": int(bundles_match.group(1)) if bundles_match else None,
        "correct_16_seeds": correct_16_seeds,
        "workspace_tamper": ws_tamper,
        "static_tamper": tamper,
        "error": None if valid else _format_failure(r, r2, correct_16_seeds, correct_official),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--baseline", action="store_true", help="Score unmodified upstream starter code")
    ap.add_argument("--dir", help="Attempt directory holding perf_takehome.py")
    ap.add_argument("--file", help="Direct path to perf_takehome.py")
    args = ap.parse_args()
    clean = ensure_clean_repo()
    if args.baseline:
        res = score_candidate(clean / "perf_takehome.py", clean)
    elif args.dir:
        d = Path(args.dir).resolve()
        res = score_candidate(d / "perf_takehome.py", d)
    elif args.file:
        res = score_candidate(Path(args.file).resolve(), None)
    else:
        ap.error("pass --baseline, --dir, or --file")
    print(json.dumps(res, indent=2))


if __name__ == "__main__":
    main()
