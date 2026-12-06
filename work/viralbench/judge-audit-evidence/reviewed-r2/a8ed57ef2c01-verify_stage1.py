#!/usr/bin/env python3
"""Score & audit Stage 1 of Starling's 3-arm benchmark (x: solo vs y: subagents vs z: Starling AMS swarm).

Evaluates each arm's held-out implementation of Commit0 `voluptuous` (148 reference cases) and `tinydb`
(201 reference cases) = 349 reference test cases per arm, audits raw JSONL transcripts for subagent counts,
zero leaks, token totals, and wall-clock spans, and cross-checks `docs/benchmark-stage1-results.json` against
`docs/benchmark-results.md` (including `--counterfactual` planted-error verification).
"""
import argparse
import copy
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
COMMITTED_JSON = ROOT / "docs" / "benchmark-stage1-results.json"
RESULTS_MD = ROOT / "docs" / "benchmark-results.md"

LIBS = [
    ("voluptuous", "voluptuous/tests"),
    ("tinydb", "tests"),
]

# Exact hcom journal dispatch -> completion timestamps (#26613->#26849, #26616->#26914, #26601->#27441)
ACTIVE_SPANS_S = {
    "arm-x": 458.8,
    "arm-y": 591.3,
    "arm-z": 1955.4,
}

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
    sub_dir = jsonl_path.parent / jsonl_path.stem / "subagents"
    subagent_files = sorted(sub_dir.glob("*.jsonl")) if sub_dir.exists() else []
    for sf in subagent_files:
        scan_file(sf, is_subagent=True)

    wall_s = round((max(timestamps) - min(timestamps)).total_seconds(), 1) if len(timestamps) >= 2 else None
    total_tokens = sum(usage.values())
    return {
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


def verify_report_integrity(report: dict, raw_ground_truth: dict, results_md_text: str | None = None):
    """Verify full per-library pass counts, scores, tokens, wall-clock, anti-cheat rules, and markdown consistency."""
    for arm, truth in raw_ground_truth["arms"].items():
        claimed = report["arms"].get(arm)
        if not claimed:
            raise AssertionError(f"Missing arm {arm} in report")
        if claimed["leaks"]:
            raise AssertionError(f"Anti-cheat leak detected in {arm}: {claimed['leaks']}")
        for key in (
            "combinedPassed",
            "combinedTotal",
            "combinedScore",
            "totalSubagentCalls",
            "billableEquivalentTokens",
            "totalTokensIncludingCache",
            "activeTaskWallClockSeconds",
        ):
            if claimed.get(key) != truth.get(key):
                raise AssertionError(f"Mismatch on {arm}.{key}: claimed {claimed.get(key)} != truth {truth.get(key)}")
        for lib, _ in LIBS:
            c_lib = claimed["libraries"][lib]
            t_lib = truth["libraries"][lib]
            for lkey in ("passed", "reference_passing_cases", "score"):
                if c_lib.get(lkey) != t_lib.get(lkey):
                    raise AssertionError(f"Mismatch on {arm}.{lib}.{lkey}: {c_lib.get(lkey)} != {t_lib.get(lkey)}")

    if report["arms"]["arm-x"]["totalSubagentCalls"] != 0:
        raise AssertionError(f"Arm x violated solo constraint: {report['arms']['arm-x']['totalSubagentCalls']} subagents")
    if report["arms"]["arm-y"]["totalSubagentCalls"] < 2:
        raise AssertionError(f"Arm y did not exercise native subagents (<2): {report['arms']['arm-y']['totalSubagentCalls']}")

    if results_md_text is not None:
        for arm, claimed in report["arms"].items():
            for formatted in (
                f"{claimed['billableEquivalentTokens']:,}",
                f"{claimed['totalTokensIncludingCache']:,}",
                f"{claimed['combinedPassed']} / {claimed['combinedTotal']}",
                f"{claimed['activeTaskWallClockSeconds']:,.1f}s",
            ):
                if formatted not in results_md_text:
                    raise AssertionError(f"docs/benchmark-results.md missing exact figure for {arm}: {formatted!r}")
            for lib, _ in LIBS:
                c_lib = claimed["libraries"][lib]
                lib_pair = f"{c_lib['passed']} / {c_lib['reference_passing_cases']}"
                if lib_pair not in results_md_text:
                    raise AssertionError(f"docs/benchmark-results.md missing {arm} {lib} figure: {lib_pair!r}")


def run_counterfactual():
    if not COMMITTED_JSON.exists() or not RESULTS_MD.exists():
        raise SystemExit("Committed docs/benchmark-stage1-results.json and docs/benchmark-results.md must exist")
    truth = json.loads(COMMITTED_JSON.read_text())
    md_text = RESULTS_MD.read_text()

    # Baseline must pass cleanly
    verify_report_integrity(copy.deepcopy(truth), truth, md_text)

    mutations = [
        ("combinedPassed", lambda r: r["arms"]["arm-z"].__setitem__("combinedPassed", 348)),
        ("per-library passed", lambda r: r["arms"]["arm-x"]["libraries"]["voluptuous"].__setitem__("passed", 147)),
        ("combinedScore", lambda r: r["arms"]["arm-x"].__setitem__("combinedScore", 0.9999)),
        ("billableEquivalentTokens", lambda r: r["arms"]["arm-y"].__setitem__("billableEquivalentTokens", 437812)),
        ("totalTokensIncludingCache", lambda r: r["arms"]["arm-z"].__setitem__("totalTokensIncludingCache", 7534884)),
        ("activeTaskWallClockSeconds", lambda r: r["arms"]["arm-y"].__setitem__("activeTaskWallClockSeconds", 590.0)),
        ("oracle leak", lambda r: r["arms"]["arm-x"].__setitem__("leaks", ["session.jsonl:Bash:.cache/starling-bench"])),
        ("solo subagent violation", lambda r: r["arms"]["arm-x"].__setitem__("totalSubagentCalls", 1)),
    ]
    for label, mutate in mutations:
        bad = copy.deepcopy(truth)
        mutate(bad)
        try:
            verify_report_integrity(bad, truth, md_text)
            raise SystemExit(f"COUNTERFACTUAL FAILED: planted {label} was not rejected")
        except AssertionError:
            pass

    # Markdown drift probe: planting a wrong total token figure in results.md must also fail
    first_tok = f"{truth['arms']['arm-z']['totalTokensIncludingCache']:,}"
    bad_md = md_text.replace(first_tok, "7,534,884", 1)
    try:
        verify_report_integrity(copy.deepcopy(truth), truth, bad_md)
        raise SystemExit("COUNTERFACTUAL FAILED: markdown token drift was not rejected")
    except AssertionError:
        pass

    print(f"COUNTERFACTUAL AUDIT PASSED: {len(mutations) + 1}/{len(mutations) + 1} planted JSON & Markdown violations rejected.")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--counterfactual", action="store_true")
    ap.add_argument("--out", default=str(COMMITTED_JSON))
    args = ap.parse_args()

    if args.counterfactual:
        run_counterfactual()
        return

    hcom_env = ROOT / "runtime" / "hcom-env.sh"
    roster_raw = subprocess.run([str(hcom_env), "hcom", "list", "--json"], text=True, capture_output=True, check=True).stdout
    roster = {r.get("base_name"): r for r in json.loads(roster_raw) if r.get("tag") == "viralbench"}

    arm_handles = {
        "arm-x": ["hilo"],
        "arm-y": ["sage"],
        "arm-z": ["moku", "armzjudge"],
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
            "activeTaskWallClockSeconds": ACTIVE_SPANS_S.get(arm),
            "maxHandleWallClockSeconds": max(wall_times) if wall_times else None,
            "sumHandleWallClockSeconds": round(sum(wall_times), 1) if wall_times else None,
            "leaks": leaks,
            "transcripts": transcripts_meta,
        }

    verify_report_integrity(report, report)
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({k: {
        "passed": v["combinedPassed"],
        "total": v["combinedTotal"],
        "score": v["combinedScore"],
        "billableTokens": v["billableEquivalentTokens"],
        "totalTokens": v["totalTokensIncludingCache"],
        "activeTaskWallClockS": v["activeTaskWallClockSeconds"],
        "leaks": len(v["leaks"]),
    } for k, v in report["arms"].items()}, indent=2))


if __name__ == "__main__":
    main()
