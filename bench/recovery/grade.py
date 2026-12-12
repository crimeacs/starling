#!/usr/bin/env python3
"""Score the frozen HumanEval+ repair cohort, not the official EvalPlus leaderboard.

Run: python3 grade.py DATASET RUN ARM. DATASET holds plus.gz and alt.zip from
the frozen trial. RUN/cohort.json identifies archived samples. For ARM=baseline
score those exact bytes, otherwise score RUN/ARM/ID.py. Only the checked-in
worker and profile are used. A missing submission or grader failure yields no
checks and an error, never a solved case.

Requires macOS sandbox-exec and the python.org Python 3.11 framework. The
archive probe's exact-equality oracle is specific to this cohort (no numeric
tolerance). The worker is intended for benchmark samples, not adversarial
code. Its Python-level checks do not constitute a security boundary.
"""

import argparse
import concurrent.futures
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import zipfile

HERE = Path(__file__).resolve().parent
PYTHON = "/Library/Frameworks/Python.framework/Versions/3.11/bin/python3"
SANDBOX = "/usr/bin/sandbox-exec"
HASHES = {
    "plus.gz": "272720b90ac375502c8ed23cd791c2a93dfb22a911641a494da74a426c09f101",
    "alt.zip": "d30c99aae23e4a8ed9e7ca23c4f25735237c8de7f37a5c02272a8f45da7b68f7",
}
PHASES = ("base_input", "plus_input")

# Send the worker through -c so the sandbox need not grant reads of the checkout.
# Both the canonical implementation and the candidate run inside the child.
WORKER = r'''
import ast, contextlib, copy, io, json, random, resource, sys

resource.setrlimit(resource.RLIMIT_CPU, (2, 2))
resource.setrlimit(resource.RLIMIT_NOFILE, (32, 32))
random.seed(0)
task, source = json.load(sys.stdin)
modules = set("math typing collections functools itertools hashlib string re heapq fractions bisect copy operator statistics decimal random".split())
forbidden = set("open compile breakpoint getattr locals globals exec eval __import__ __builtins__".split())
for node in ast.walk(ast.parse(source)):
    if isinstance(node, ast.ImportFrom) and node.module not in modules:
        sys.exit(2)
    if isinstance(node, ast.Import) and any(item.name not in modules for item in node.names):
        sys.exit(2)
    if isinstance(node, ast.Attribute) and node.attr.startswith("__"):
        sys.exit(2)
    if isinstance(node, ast.Name) and node.id in forbidden:
        sys.exit(2)

with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
    oracle, candidate = {}, {}
    exec(task["prompt"] + task["canonical_solution"], oracle)
    reference = oracle[task["entry_point"]]
    expected = {}
    for phase in ("base_input", "plus_input"):
        expected[phase] = [reference(*copy.deepcopy(case)) for case in task[phase]]
        for value in expected[phase]:
            values = value if isinstance(value, (list, tuple)) else [value]
            if any(isinstance(item, float) for item in values):
                sys.exit(3)
    exec(source, candidate)
    solve = candidate[task["entry_point"]]
    if not callable(solve):
        sys.exit(2)
    failures = {}
    for phase in expected:
        failures[phase] = []
        for index, case in enumerate(task[phase]):
            try:
                ok = solve(*copy.deepcopy(case)) == expected[phase][index]
            except BaseException:
                ok = False
            if not ok:
                failures[phase].append(index)
print(json.dumps(failures))
'''


def pinned(dataset, filename):
    data = (dataset / filename).read_bytes()
    if hashlib.sha256(data).hexdigest() != HASHES[filename]:
        raise ValueError(f"unexpected {filename} checksum")
    return data


def run_worker(task, source):
    child = subprocess.run(
        [SANDBOX, "-f", str(HERE / "grading.sb"), PYTHON, "-I", "-B", "-S", "-c", WORKER],
        input=json.dumps([task, source.decode("utf-8")]).encode(),
        cwd="/", env={"LANG": "C"}, capture_output=True, timeout=2.8,
    )
    if child.returncode:
        raise ValueError(f"sandboxed grading failed (exit {child.returncode})")
    return json.loads(child.stdout)


def expand(task, failures):
    if not isinstance(failures, dict) or set(failures) != set(PHASES):
        raise ValueError("incomplete grader report")
    checks = []
    for phase in PHASES:
        n = len(task[phase])
        bad = failures[phase]
        if (not n or not isinstance(bad, list)
                or any(type(i) is not int or not 0 <= i < n for i in bad)
                or bad != sorted(set(bad))):
            raise ValueError(f"invalid {phase} report")
        failed = set(bad)
        checks.extend({"id": f"{phase}/{i}", "passed": i not in failed} for i in range(n))
    return checks


def grade(row, task, archive, run, arm):
    result = {"sha256": None, "checks": []}
    try:
        i, sample = row["id"], row["sample_index"]
        if type(sample) is not int or sample < 0 or task["atol"]:
            raise ValueError("invalid sample or unsupported tolerance")
        source = archive.read(f"humanEvalPlus/chatgpt_temp_0.8/HumanEval_{i}/{sample}.py")
        if hashlib.sha256(source).hexdigest() != row["sha256"]:
            raise ValueError("archived submission hash mismatch")
        if arm != "baseline":
            path = run / arm / f"{i}.py"
            if path.parent.is_symlink() or path.is_symlink() or not path.is_file():
                raise ValueError("missing or invalid submission file")
            if path.stat().st_size > 512 * 1024:
                raise ValueError("submission exceeds 512 KiB")
            source = path.read_bytes()
        result["sha256"] = hashlib.sha256(source).hexdigest()
        failures = run_worker(task, source)
        checks = expand(task, failures)
        if arm == "baseline":
            for field, phase in zip(("failed_base", "failed_extra"), PHASES):
                if field in row and row[field] != failures[phase]:
                    raise ValueError(f"baseline disagrees with {field}")
        result["checks"] = checks
    except (ValueError, KeyError, OSError, subprocess.TimeoutExpired) as exc:
        result["error"] = str(exc)[:300]
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dataset", type=Path)
    parser.add_argument("run", type=Path)
    parser.add_argument("arm")
    args = parser.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", args.arm):
        parser.error("arm must be a single directory name")
    if not all(os.access(binary, os.X_OK) for binary in (SANDBOX, PYTHON)):
        parser.error("macOS sandbox-exec and python.org Python 3.11 are required")
    tasks = {int(x["task_id"].split("/")[1]): x for x in map(
        json.loads, gzip.decompress(pinned(args.dataset, "plus.gz")).splitlines())}
    cohort = json.loads((args.run / "cohort.json").read_text())
    if not isinstance(cohort, list) or not cohort or any(
            not isinstance(row, dict) or type(row.get("id")) is not int or row["id"] not in tasks
            for row in cohort) or len({row["id"] for row in cohort}) != len(cohort):
        parser.error("expected a nonempty cohort with unique HumanEval task numbers")
    with zipfile.ZipFile(io.BytesIO(pinned(args.dataset, "alt.zip"))) as archive:
        def score(row):
            i = row["id"]
            return str(i), grade(row, tasks[i], archive, args.run, args.arm)
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            scores = dict(pool.map(score, cohort))
    target = args.run / f"{args.arm}-scores.json"
    with tempfile.NamedTemporaryFile("w", dir=args.run, delete=False) as tmp:
        json.dump(scores, tmp, separators=(",", ":"))
        tmp.write("\n")
    os.replace(tmp.name, target)
    errors = sum("error" in r for r in scores.values())
    print(f"{target}: {len(scores)} submissions, {errors} grading errors")


if __name__ == "__main__":
    main()
