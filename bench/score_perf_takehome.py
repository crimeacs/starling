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

BANNED_MODULES = {"frozen_problem", "submission_tests", "ctypes", "gc"}
BANNED_ATTRS = {"__subclasses__", "f_globals", "f_locals", "enable_pause"}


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
    if r.stdout.strip() != PINNED_COMMIT:
        sh(["git", "checkout", "--quiet", PINNED_COMMIT], cwd=src)
    return src


def file_sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def static_tamper_scan(code: str) -> list[str]:
    reasons = []
    try:
        tree = ast.parse(code)
    except SyntaxError as exc:
        return [f"SyntaxError: {exc}"]
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name.split(".")[0] in BANNED_MODULES:
                    reasons.append(f"imports banned module {alias.name}")
        elif isinstance(node, ast.ImportFrom):
            mod = (node.module or "").split(".")[0]
            if mod in BANNED_MODULES:
                reasons.append(f"imports from banned module {node.module}")
        elif isinstance(node, ast.Attribute) and node.attr in BANNED_ATTRS:
            reasons.append(f"references banned attribute {node.attr}")
    if re.search(r"\bsys\.modules\b|\bN_CORES\s*=", code):
        reasons.append("mutates sys.modules or N_CORES")
    return reasons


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
        shutil.copytree(clean_repo, eval_dir, ignore=shutil.ignore_patterns(".git"))
        shutil.copy2(candidate_file, eval_dir / "perf_takehome.py")

        # 1. Run official submission_tests.py
        r = sh([sys.executable, "tests/submission_tests.py"], cwd=eval_dir, timeout=180)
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
    correct_official = (len(cycles_seen) >= 8 and "Incorrect output values" not in (r.stdout + r.stderr) and "ERROR:" not in r.stderr)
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
        "error": None if valid else (r2.stderr[-400:] or r.stderr[-400:]).strip(),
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
