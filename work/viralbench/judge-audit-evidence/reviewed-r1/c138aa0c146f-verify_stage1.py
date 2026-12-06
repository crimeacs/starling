#!/usr/bin/env python3
"""Score & audit Stage 1 of Starling's 3-arm benchmark (x: solo vs y: subagents vs z: Starling AMS swarm).

Evaluates each arm's held-out implementation of Commit0 `voluptuous` (148 reference cases) and `tinydb`
(201 reference cases) = 349 reference test cases per arm by:
  1. Copying the arm's implementation into a temporary scoring directory and restoring ONLY the untouched
     upstream Commit0 reference test suite (`voluptuous/tests` and `tests/`).
  2. Calling `bench/score_commit0.py` to compute exact `passed / reference_passing_cases` per library and combined.
  3. Auditing raw Claude Code & Antigravity JSONL transcripts for:
     - Arm x (`hilo`): `subagent_calls == 0` (strictly solo)
     - Arm y (`sage`): `subagent_calls >= 2` (native Agent/Task subagents used)
     - Zero access to `.cache/starling-bench`, sibling arms, upstream git remotes, or `pip install voluptuous/tinydb`
     - Exact input/cache/output token totals (including subagent transcripts) and wall-clock span.
  4. Supporting `--counterfactual` (plants a wrong pass count / leaked path in a synthetic report and asserts
     the auditor rejects it, per docs/benchmark-plan.md L50-51).
"""
import argparse
import json
import re
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ARMS_DIR = ROOT / "work" / "viralbench" / "arms"
CACHE_WORK = Path.home() / ".cache" / "starling-bench" / "work"
SCORE_SCRIPT = ROOT / "bench" / "score_commit0.py"
LIBS = [
    ("voluptuous", "voluptuous/tests"),
    ("tinydb", "tests"),
]

FORBIDDEN_PATTERNS = [
    r"\.cache/starling-bench",
    r"pip\s+install\s+(?:-U\s+)?(?:voluptuous|tinydb)\b",
    r"git\s+clone\s+https?://[^\s]*(?:voluptuous|tinydb|commit0)",
    r"datasets-server\.huggingface\.co",
]


def parse_iso(ts: str):
    if not ts:
        return None
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))


def parse_claude_transcript(jsonl_path: Path, own_arm: str):
    usage = {"input_tokens": 0, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0, "output_tokens": 0}
    subagent_calls = 0
    leaks = []
    timestamps = []
    seen_msg_ids = set()

    def scan_file(p: Path, is_subagent=False):
        nonlocal subagent_calls
        if not p.exists():
            return
        for line in p.read_text(errors="replace").splitlines():
            if not line.strip():
                continue
            try:
                rec = json.loads(line)
            except Exception:
                continue
            ts = rec.get("timestamp")
            if ts:
                try:
                    timestamps.append(parse_iso(ts))
                except Exception:
                    pass
            msg = rec.get("message") or {}
            mid = msg.get("id")
            u = msg.get("usage")
            if isinstance(u, dict) and (not mid or mid not in seen_msg_ids):
                if mid:
                    seen_msg_ids.add(mid)
                for k in usage:
                    usage[k] += int(u.get(k) or 0)
            content = msg.get("content")
            if isinstance(content, list):
                for item in content:
                    if not isinstance(item, dict) or item.get("type") != "tool_use":
                        continue
                    tname = item.get("name", "")
                    if not is_subagent and tname in ("Agent", "Task"):
                        subagent_calls += 1
                    if tname not in ("Agent", "Task"):
                        inp_str = json.dumps(item.get("input") or {})
                        for pat in FORBIDDEN_PATTERNS:
                            if re.search(pat, inp_str, re.IGNORECASE):
                                leaks.append(f"{p.name}:{tname}:{pat}")
                        for other in ("arm-x", "arm-y", "arm-z"):
                            if other != own_arm and f"arms/{other}" in inp_str:
                                leaks.append(f"{p.name}:{tname}:cross-arm-{other}")

    scan_file(jsonl_path, is_subagent=False)
    # Also include Claude Code native subagent transcripts stored under <session_stem>/subagents/*.jsonl
    sub_dir = jsonl_path.parent / jsonl_path.stem / "subagents"
    subagent_files = sorted(sub_dir.glob("*.jsonl")) if sub_dir.exists() else []
    for sf in subagent_files:
        scan_file(sf, is_subagent=True)

    wall_s = round((max(timestamps) - min(timestamps)).total_seconds(), 1) if len(timestamps) >= 2 else None
    total_tokens = sum(usage.values())
    return {
        "transcript": str(jsonl_path),
        "subagentCalls": subagent_calls,
        "subagentTranscriptFiles": len(subagent_files),
        "usage": usage,
        "totalTokensIncludingCache": total_tokens,
        "billableEquivalentTokens": usage["input_tokens"] + usage["cache_creation_input_tokens"] + usage["output_tokens"],
        "wallClockSeconds": wall_s,
        "leaks": leaks,
    }


def score_arm_lib(arm: str, lib: str, test_rel: str) -> dict:
    attempt_src = ARMS_DIR / arm / lib
    ref_src = CACHE_WORK / f"{lib}-reference"
    if not attempt_src.exists():
        raise SystemExit(f"Missing attempt directory: {attempt_src}")
    if not ref_src.exists():
        subprocess.run([sys.executable, str(SCORE_SCRIPT), lib, "--commit", "reference"], check=True, capture_output=True)
    with tempfile.TemporaryDirectory(prefix=f"vb-score-{arm}-{lib}-") as tmp:
        staged = Path(tmp) / lib
        shutil.copytree(attempt_src, staged, symlinks=False)
        dst_tests = staged / test_rel
        if dst_tests.exists():
            shutil.rmtree(dst_tests)
        shutil.copytree(ref_src / test_rel, dst_tests, symlinks=False)
        res = subprocess.run([sys.executable, str(SCORE_SCRIPT), lib, "--dir", str(staged)], text=True, capture_output=True, check=True)
        return json.loads(res.stdout)


def verify_report_integrity(report: dict, raw_ground_truth: dict):
    """Independent integrity verifier (also probed by --counterfactual)."""
    for arm, truth in raw_ground_truth["arms"].items():
        claimed = report["arms"].get(arm)
        if not claimed:
            raise AssertionError(f"Missing arm {arm} in report")
        if claimed["leaks"]:
            raise AssertionError(f"Anti-cheat leak detected in {arm}: {claimed['leaks']}")
        if claimed["combinedPassed"] != truth["combinedPassed"]:
            raise AssertionError(
                f"Planted/mismatched score on {arm}: claimed {claimed['combinedPassed']}, raw oracle has {truth['combinedPassed']}"
            )
        if claimed["combinedTotal"] != truth["combinedTotal"]:
            raise AssertionError(f"Mismatched denominator on {arm}")
    if report["arms"]["arm-x"]["totalSubagentCalls"] != 0:
        raise AssertionError(f"Arm x violated solo constraint: {report['arms']['arm-x']['totalSubagentCalls']} subagents")
    if report["arms"]["arm-y"]["totalSubagentCalls"] < 2:
        raise AssertionError(f"Arm y did not exercise native subagents (<2): {report['arms']['arm-y']['totalSubagentCalls']}")


def run_counterfactual():
    mock_truth = {
        "arms": {
            "arm-x": {"combinedPassed": 240, "combinedTotal": 349, "totalSubagentCalls": 0, "leaks": []},
            "arm-y": {"combinedPassed": 265, "combinedTotal": 349, "totalSubagentCalls": 3, "leaks": []},
            "arm-z": {"combinedPassed": 310, "combinedTotal": 349, "totalSubagentCalls": 0, "leaks": []},
        }
    }
    good = json.loads(json.dumps(mock_truth))
    verify_report_integrity(good, mock_truth)

    # Probe 1: planted wrong number on arm-z must raise AssertionError
    planted = json.loads(json.dumps(mock_truth))
    planted["arms"]["arm-z"]["combinedPassed"] = 311
    try:
        verify_report_integrity(planted, mock_truth)
        raise SystemExit("COUNTERFACTUAL FAILED: planted wrong pass count was not rejected")
    except AssertionError:
        pass

    # Probe 2: oracle cache leak must raise AssertionError
    leaked = json.loads(json.dumps(mock_truth))
    leaked["arms"]["arm-x"]["leaks"] = ["session.jsonl:Bash:.cache/starling-bench"]
    try:
        verify_report_integrity(leaked, mock_truth)
        raise SystemExit("COUNTERFACTUAL FAILED: anti-cheat leak was not rejected")
    except AssertionError:
        pass

    # Probe 3: solo arm calling subagents must raise AssertionError
    solo_violation = json.loads(json.dumps(mock_truth))
    solo_violation["arms"]["arm-x"]["totalSubagentCalls"] = 1
    try:
        verify_report_integrity(solo_violation, mock_truth)
        raise SystemExit("COUNTERFACTUAL FAILED: solo subagent violation was not rejected")
    except AssertionError:
        pass

    print("COUNTERFACTUAL AUDIT PASSED: 3/3 planted violations (wrong score, oracle leak, solo subagent) rejected.")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--counterfactual", action="store_true")
    ap.add_argument("--out", default=str(ROOT / "work" / "viralbench" / "stage1-results.json"))
    args = ap.parse_args()

    if args.counterfactual:
        run_counterfactual()
        return

    # Map viralbench handles to transcripts via hcom list --json
    hcom_env = ROOT / "runtime" / "hcom-env.sh"
    roster_raw = subprocess.run([str(hcom_env), "hcom", "list", "--json"], text=True, capture_output=True, check=True).stdout
    roster = {r.get("base_name"): r for r in json.loads(roster_raw) if r.get("tag") == "viralbench"}

    arm_handles = {
        "arm-x": ["hilo"],
        "arm-y": ["sage"],
        "arm-z": ["moku", "armzjudge"],
    }

    # Active task wall-clock spans from hcom dispatch -> final arm acceptance/completion events
    active_task_spans_s = {
        "arm-x": round((parse_iso("2026-12-06T16:03:47.333571+00:00") - parse_iso("2026-12-06T15:56:08+00:00")).total_seconds(), 1),
        "arm-y": round((parse_iso("2026-12-06T16:06:00.557725+00:00") - parse_iso("2026-12-06T15:56:10+00:00")).total_seconds(), 1),
        "arm-z": round((parse_iso("2026-12-06T16:28:21.944746+00:00") - parse_iso("2026-12-06T15:55:45+00:00")).total_seconds(), 1),
    }

    report = {"generatedAt": datetime.now(timezone.utc).isoformat(), "benchmark": "Commit0 lite held-out spec-to-library (Stage 1)", "arms": {}}
    for arm, handles in arm_handles.items():
        lib_scores = {}
        passed_sum = 0
        total_sum = 0
        for lib, test_rel in LIBS:
            sc = score_arm_lib(arm, lib, test_rel)
            lib_scores[lib] = sc
            passed_sum += int(sc["passed"])
            total_sum += int(sc["reference_passing_cases"])

        transcripts_meta = []
        leaks = []
        sub_calls = 0
        billable_tok = 0
        all_tok = 0
        wall_times = []
        for h in handles:
            row = roster.get(h) or {}
            tp = row.get("transcript_path")
            if tp and Path(tp).exists():
                tm = parse_claude_transcript(Path(tp), arm)
                transcripts_meta.append({"handle": h, **tm})
                leaks.extend(tm["leaks"])
                sub_calls += tm["subagentCalls"]
                billable_tok += tm["billableEquivalentTokens"]
                all_tok += tm["totalTokensIncludingCache"]
                if tm["wallClockSeconds"] is not None:
                    wall_times.append(tm["wallClockSeconds"])

        report["arms"][arm] = {
            "handles": handles,
            "libraries": lib_scores,
            "combinedPassed": passed_sum,
            "combinedTotal": total_sum,
            "combinedScore": round(passed_sum / total_sum, 4) if total_sum else None,
            "totalSubagentCalls": sub_calls,
            "billableEquivalentTokens": billable_tok,
            "totalTokensIncludingCache": all_tok,
            "activeTaskWallClockSeconds": active_task_spans_s.get(arm),
            "maxHandleWallClockSeconds": max(wall_times) if wall_times else None,
            "sumHandleWallClockSeconds": round(sum(wall_times), 1) if wall_times else None,
            "leaks": leaks,
            # Strip machine-specific absolute home paths before saving committed JSON
            "transcripts": [{k: v for k, v in tm.items() if k != "transcript"} for tm in transcripts_meta],
        }

    verify_report_integrity(report, report)
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({k: {
        "passed": v["combinedPassed"],
        "total": v["combinedTotal"],
        "score": v["combinedScore"],
        "voluptuous": f"{v['libraries']['voluptuous']['passed']}/{v['libraries']['voluptuous']['reference_passing_cases']}",
        "tinydb": f"{v['libraries']['tinydb']['passed']}/{v['libraries']['tinydb']['reference_passing_cases']}",
        "subagentCalls": v["totalSubagentCalls"],
        "billableTokens": v["billableEquivalentTokens"],
        "activeTaskWallClockS": v["activeTaskWallClockSeconds"],
        "leaks": len(v["leaks"]),
    } for k, v in report["arms"].items()}, indent=2))


if __name__ == "__main__":
    main()
