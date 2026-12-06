#!/usr/bin/env python3
"""Score a Commit0 library checkout: fraction of the reference test cases that pass.

The oracle for the solo / subagents / swarm benchmark (docs/benchmark-plan.md). It never calls a model.

  python3 bench/score_commit0.py wcwidth --commit base        # the blank starter repo (expect ~0)
  python3 bench/score_commit0.py wcwidth --commit reference   # the real library (expect ~1.0)
  python3 bench/score_commit0.py wcwidth --dir path/to/attempt   # score an arm's attempt

Denominator: the test cases collected at the reference commit, so a run that breaks collection scores 0
instead of shrinking its own denominator. Each run gets a fresh uv venv with the dataset's Python version.
Network is used only to clone and install; the attempt's own code is what gets tested.
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

DATASET_ROWS = "https://datasets-server.huggingface.co/rows?dataset=commit0/commit0&config=default&split=test&offset=0&length=100"
CACHE = Path(os.environ.get("COMMIT0_CACHE", Path.home() / ".cache" / "starling-bench"))
STEP_TIMEOUT_S = 900


def sh(cmd, cwd=None, timeout=STEP_TIMEOUT_S, env=None):
    return subprocess.run(cmd, cwd=cwd, timeout=timeout, env=env, text=True, capture_output=True)


def instance(name):
    CACHE.mkdir(parents=True, exist_ok=True)
    rows_file = CACHE / "commit0-rows.json"
    if not rows_file.exists():
        with urllib.request.urlopen(DATASET_ROWS, timeout=60) as r:
            rows_file.write_bytes(r.read())
    for row in json.loads(rows_file.read_text())["rows"]:
        r = row["row"]
        if r["repo"].split("/")[1] == name:
            return r
    raise SystemExit(f"no Commit0 instance named {name}")


def checkout(inst, commit, dest):
    src = CACHE / "repos" / inst["repo"].split("/")[1]
    if not (src / ".git").exists():
        src.parent.mkdir(parents=True, exist_ok=True)
        r = sh(["git", "clone", "--quiet", f"https://github.com/{inst['repo']}.git", str(src)],
               env={**os.environ, "GIT_TERMINAL_PROMPT": "0"})
        if r.returncode:
            raise SystemExit(r.stderr)
    if dest.exists():
        shutil.rmtree(dest)
    r = sh(["git", "worktree", "add", "--force", "--detach", str(dest), commit], cwd=src)
    if r.returncode:
        raise SystemExit(r.stderr)
    return dest


def run_tests(inst, repo_dir, label):
    setup, test = inst["setup"], inst["test"]
    venv = repo_dir / ".bench-venv"
    if venv.exists():
        shutil.rmtree(venv, ignore_errors=True)
    py = setup.get("python") or "3.10"
    try:
        r_venv = sh(["uv", "venv", "--quiet", "--python", py, str(venv)], cwd=repo_dir)
        if r_venv.returncode:
            return {"label": label, "cases": {}, "error": f"venv failed: {r_venv.stderr[-600:]}"}
        pip = ["uv", "pip", "install", "--quiet", "--python", str(venv / "bin" / "python")]
        for req in setup.get("packages") or []:
            if (repo_dir / req).exists():
                sh(pip + ["-r", req], cwd=repo_dir)
        if setup.get("pip_packages"):
            sh(pip + list(setup["pip_packages"]), cwd=repo_dir)
        install = setup.get("install", "pip install -e .").split()
        install_res = sh(pip + install[2:], cwd=repo_dir)
        sh(pip + ["--upgrade", "pytest>=8,<9"], cwd=repo_dir)
        xml = repo_dir / ".bench-junit.xml"
        if xml.exists():
            xml.unlink()
        test_env = {
            **os.environ,
            "PYTEST_DISABLE_PLUGIN_AUTOLOAD": "1",
            "PYTHONPATH": str(repo_dir) + (os.pathsep + os.environ["PYTHONPATH"] if os.environ.get("PYTHONPATH") else ""),
        }
        r = sh([str(venv / "bin" / "python"), "-m", "pytest", test.get("test_dir", "tests/"), "-q", "-p", "no:cacheprovider",
                f"--junitxml={xml}", "-o", "addopts="], cwd=repo_dir, env=test_env)
        cases = {}
        if xml.exists():
            for tc in ET.parse(xml).getroot().iter("testcase"):
                key = f"{tc.get('classname')}::{tc.get('name')}"
                bad = any(child.tag in ("failure", "error") for child in tc)
                skipped = any(child.tag == "skipped" for child in tc)
                cases[key] = "skipped" if skipped else ("failed" if bad else "passed")
        tail = (r.stdout.strip().splitlines() or r.stderr.strip().splitlines() or [""])[-1]
        err = f"editable install warning: {install_res.stderr[-300:]}" if (install_res.returncode and not cases) else None
        return {"label": label, "cases": cases, "pytest_tail": tail, "exit": r.returncode, "error": err}
    finally:
        shutil.rmtree(venv, ignore_errors=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("library")
    ap.add_argument("--commit", choices=["base", "reference"])
    ap.add_argument("--dir", help="an attempt's checkout to score")
    ap.add_argument("--work", default=str(CACHE / "work"))
    args = ap.parse_args()
    inst = instance(args.library)
    work = Path(args.work)
    ref = run_tests(inst, checkout(inst, inst["reference_commit"], work / f"{args.library}-reference"), "reference")
    if not ref.get("cases"):
        print(json.dumps(ref, indent=2)); sys.exit(1)
    denom = [k for k, v in ref["cases"].items() if v == "passed"]
    if args.dir:
        target = run_tests(inst, Path(args.dir).resolve(), "attempt")
    elif args.commit == "base":
        target = run_tests(inst, checkout(inst, inst["base_commit"], work / f"{args.library}-base"), "base")
    else:
        target = ref
    passed = sum(1 for k in denom if target.get("cases", {}).get(k) == "passed")
    out = {
        "library": args.library,
        "scored": target["label"],
        "reference_passing_cases": len(denom),
        "passed": passed,
        "score": round(passed / len(denom), 4) if denom else None,
        "pytest_tail": target.get("pytest_tail"),
        "error": target.get("error"),
    }
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
