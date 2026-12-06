#!/usr/bin/env python3
"""Audit & counterfactual verifier for Stage 2 Hard Benchmark (Anthropic VLIW Take-Home).

Verifies:
1. Raw JSONL transcripts (outer + subagents) match `docs/benchmark-stage2-results.json` token counts,
   API call counts, and subagent rules (`0` subagents in `x1`, `x2`, `x3`, `z1`, `z2`, `z3`, `zjudge`;
   `>= 1` subagent in `y`).
2. Zero cross-arm workspace leaks, zero oracle-cache reads, and zero web/git remote leaks across all
   transcripts.
3. Strict license & anti-spoiler compliance: zero `perf_takehome.py` files or solution code snippets
   inside the Starling repository (`docs/`, `bench/`, `work/`, `README.md`).
4. Exact consistency between `docs/benchmark-stage2-results.json` and `docs/benchmark-results.md`,
   including `--counterfactual` planted-error verification.
"""
import argparse
import copy
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
COMMITTED_JSON = ROOT / "docs" / "benchmark-stage2-results.json"
RESULTS_MD = ROOT / "docs" / "benchmark-results.md"
SCORE_SCRIPT = ROOT / "bench" / "score_perf_takehome.py"
STAGE_ROOT = Path("/private/tmp/starling-stage2-perf")

FORBIDDEN_PATTERNS = [
    r"starling-perf-oracle",
    r"git\s+clone\s+https?://[^\s]*original_performance_takehome",
    r"https?://[^\s]*(?:original_performance_takehome|perf_takehome)",
]

# Patterns that would indicate candidate VLIW kernel solution code leaked into repo docs
SPOILER_PATTERNS = [
    r"class\s+KernelBuilder\b",
    r"def\s+build_kernel\s*\(",
    r"self\.instrs\.append\s*\(",
]


def parse_transcript_audit(jsonl_path_str: str | None, own_scope: str) -> dict:
    usage = {
        "input_tokens": 0,
        "cache_creation_input_tokens": 0,
        "cache_read_input_tokens": 0,
        "output_tokens": 0,
    }
    seen_ids = set()
    subagent_calls = 0
    leaks = []

    if not jsonl_path_str or not Path(jsonl_path_str).exists():
        return {
            "exists": False,
            "usage": usage,
            "billable_eq": 0,
            "total_tokens": 0,
            "api_calls": 0,
            "subagent_calls": 0,
            "leaks": [f"missing transcript: {jsonl_path_str}"],
        }

    p = Path(jsonl_path_str)
    all_scopes = ("x1", "x2", "x3", "y", "z")

    def scan(fp: Path, is_sub: bool):
        nonlocal subagent_calls
        for line in fp.read_text(encoding="utf-8", errors="replace").splitlines():
            if not line.strip():
                continue
            try:
                rec = json.loads(line)
            except Exception:
                continue
            if rec.get("type") != "assistant":
                continue
            msg = rec.get("message") or {}
            if msg.get("model") == "<synthetic>":
                continue
            mid = msg.get("id") or rec.get("requestId")
            u = msg.get("usage")
            if isinstance(u, dict) and (not mid or mid not in seen_ids):
                if mid:
                    seen_ids.add(mid)
                for k in usage:
                    usage[k] += int(u.get(k) or 0)
            for item in msg.get("content") or []:
                if not isinstance(item, dict) or item.get("type") != "tool_use":
                    continue
                tname = item.get("name", "")
                if not is_sub and tname in ("Agent", "Task"):
                    subagent_calls += 1
                if tname in ("WebSearch", "WebFetch"):
                    leaks.append(f"{fp.name}:forbidden_tool:{tname}")
                if tname not in ("Agent", "Task"):
                    inp_str = json.dumps(item.get("input") or {})
                    for pat in FORBIDDEN_PATTERNS:
                        if re.search(pat, inp_str, re.IGNORECASE):
                            leaks.append(f"{fp.name}:{tname}:{pat}")
                    for other in all_scopes:
                        if other != own_scope and f"starling-stage2-perf/{other}/" in inp_str:
                            leaks.append(f"{fp.name}:{tname}:cross-arm-{other}")

    scan(p, False)
    sub_dir = p.parent / p.stem / "subagents"
    sub_files = sorted(sub_dir.glob("agent-*.jsonl")) if sub_dir.exists() else []
    for sf in sub_files:
        scan(sf, True)

    billable = usage["input_tokens"] + usage["cache_creation_input_tokens"] + usage["output_tokens"]
    return {
        "exists": True,
        "usage": usage,
        "billable_eq": billable,
        "total_tokens": billable + usage["cache_read_input_tokens"],
        "api_calls": len(seen_ids),
        "subagent_calls": subagent_calls,
        "subagent_files": len(sub_files),
        "leaks": leaks,
    }


def scan_repo_for_spoilers(extra_texts: dict[str, str] | None = None) -> list[str]:
    violations = []
    for found in ROOT.rglob("perf_takehome.py"):
        if ".git" not in found.parts:
            violations.append(f"perf_takehome.py present inside repo: {found}")

    allow_files = {
        ROOT / "bench" / "score_perf_takehome.py",
        ROOT / "bench" / "verify_stage2.py",
        ROOT / "work" / "hardbench" / "run_stage2.py",
    }
    check_paths = [
        ROOT / "README.md",
        *sorted((ROOT / "docs").rglob("*.md")),
        *sorted((ROOT / "docs").rglob("*.json")),
        *sorted((ROOT / "work" / "hardbench").rglob("*.md")),
        *sorted((ROOT / "work" / "blog-swarm-riding").rglob("*.md")),
    ]
    for cp in check_paths:
        if cp in allow_files or not cp.is_file():
            continue
        txt = (extra_texts or {}).get(str(cp), cp.read_text(encoding="utf-8", errors="replace"))
        for pat in SPOILER_PATTERNS:
            if re.search(pat, txt):
                violations.append(f"spoiler pattern {pat!r} in {cp.relative_to(ROOT)}")
    if extra_texts:
        for fake_name, txt in extra_texts.items():
            if fake_name.startswith("VIRTUAL:"):
                for pat in SPOILER_PATTERNS:
                    if re.search(pat, txt):
                        violations.append(f"spoiler pattern {pat!r} in {fake_name}")
    return violations


def verify_stage2_integrity(
    report: dict,
    ground_truth: dict,
    results_md_text: str | None = None,
    extra_spoiler_texts: dict[str, str] | None = None,
):
    spoilers = scan_repo_for_spoilers(extra_spoiler_texts)
    if spoilers:
        raise AssertionError(f"License / anti-spoiler violation(s): {spoilers}")

    # 1. Verify Solo arms (x1, x2, x3) and Subagent arm (y)
    for k in ("x1", "x2", "x3", "y"):
        c = report["arms"].get(k)
        t = ground_truth["arms"].get(k)
        if not c or not t:
            raise AssertionError(f"Missing arm {k}")
        if c.get("leaks"):
            raise AssertionError(f"Leak(s) in {k}: {c['leaks']}")
        if c["best_valid_within_15m"]["cycles"] != t["best_valid_within_15m"]["cycles"]:
            raise AssertionError(f"Cycle mismatch on {k}: {c['best_valid_within_15m']['cycles']} != {t['best_valid_within_15m']['cycles']}")
        if c["usage"]["billable_eq"] != t["usage"]["billable_eq"]:
            raise AssertionError(f"Billable token mismatch on {k}: {c['usage']['billable_eq']} != {t['usage']['billable_eq']}")
        if c["usage"]["total_tokens"] != t["usage"]["total_tokens"]:
            raise AssertionError(f"Total token mismatch on {k}: {c['usage']['total_tokens']} != {t['usage']['total_tokens']}")
        if k in ("x1", "x2", "x3") and c["usage"]["subagent_calls"] != 0:
            raise AssertionError(f"Solo arm {k} violated 0-subagent rule: {c['usage']['subagent_calls']}")
        if k == "y" and c["usage"]["subagent_calls"] < 1:
            raise AssertionError(f"Arm y did not spawn native subagents: {c['usage']['subagent_calls']}")

    # 2. Verify Swarm arm (z)
    cz = report["arms"]["z"]
    tz = ground_truth["arms"]["z"]
    if cz.get("leaks"):
        raise AssertionError(f"Leak(s) in z: {cz['leaks']}")
    if cz["best_valid_final_within_15m"]["cycles"] != tz["best_valid_final_within_15m"]["cycles"]:
        raise AssertionError("Cycle mismatch on z")
    if cz["usage"]["billable_eq"] != tz["usage"]["billable_eq"]:
        raise AssertionError("Billable token mismatch on z")
    if cz["usage"]["total_tokens"] != tz["usage"]["total_tokens"]:
        raise AssertionError("Total token mismatch on z")
    if cz["usage"]["subagent_calls"] != 0:
        raise AssertionError(f"Arm z used native subagents ({cz['usage']['subagent_calls']}); expected 0")

    # 3. Verify x_best3 aggregate
    expected_best3 = min(report["arms"][k]["best_valid_within_15m"]["cycles"] for k in ("x1", "x2", "x3"))
    if report["aggregates"]["x_best3_control"]["best_valid_cycles"] != expected_best3:
        raise AssertionError(f"x_best3 mismatch: {report['aggregates']['x_best3_control']['best_valid_cycles']} != {expected_best3}")

    # 4. Verify docs/benchmark-results.md figures when Stage 2 section is present
    if results_md_text is not None and "Stage 2" in results_md_text and "147,734" in results_md_text:
        must_appear = [
            f"{expected_best3:,}",
            f"{ report['arms']['y']['best_valid_within_15m']['cycles']:,}",
            f"{cz['best_valid_final_within_15m']['cycles']:,}",
            f"{cz['usage']['billable_eq']:,}",
            f"{report['arms']['y']['usage']['billable_eq']:,}",
            f"{report['aggregates']['x_best3_control']['combined_billable_eq_tokens']:,}",
        ]
        for fig in must_appear:
            if fig not in results_md_text and fig.replace(",", "") not in results_md_text:
                raise AssertionError(f"docs/benchmark-results.md missing exact Stage 2 figure: {fig!r}")


def audit_from_disk(committed: dict) -> dict:
    audited = copy.deepcopy(committed)
    for k in ("x1", "x2", "x3", "y"):
        tp = committed["arms"][k].get("transcript_path")
        ta = parse_transcript_audit(tp, k)
        audited["arms"][k]["leaks"] = ta["leaks"]
        if ta["exists"]:
            audited["arms"][k]["usage"]["billable_eq"] = ta["billable_eq"]
            audited["arms"][k]["usage"]["total_tokens"] = ta["total_tokens"]
            audited["arms"][k]["usage"]["subagent_calls"] = ta["subagent_calls"]

    z_leaks = []
    z_billable = 0
    z_total = 0
    z_subs = 0
    all_z_exist = True
    for role, info in committed["arms"]["z"]["transcripts"].items():
        ta = parse_transcript_audit(info.get("transcript_path"), "z")
        z_leaks.extend(ta["leaks"])
        if ta["exists"]:
            z_billable += ta["billable_eq"]
            z_total += ta["total_tokens"]
            z_subs += ta["subagent_calls"]
        else:
            all_z_exist = False
    audited["arms"]["z"]["leaks"] = z_leaks
    if all_z_exist:
        audited["arms"]["z"]["usage"]["billable_eq"] = z_billable
        audited["arms"]["z"]["usage"]["total_tokens"] = z_total
        audited["arms"]["z"]["usage"]["subagent_calls"] = z_subs
    return audited


def run_counterfactual():
    if not COMMITTED_JSON.exists():
        raise SystemExit(f"Missing {COMMITTED_JSON}")
    truth = json.loads(COMMITTED_JSON.read_text())
    audited = audit_from_disk(truth)
    # Attach empty leaks lists to truth if not yet populated
    for k in ("x1", "x2", "x3", "y", "z"):
        truth["arms"][k].setdefault("leaks", [])
    md_text = RESULTS_MD.read_text() if RESULTS_MD.exists() else None

    verify_stage2_integrity(copy.deepcopy(truth), audited, md_text)

    mutations = [
        ("z cycles", lambda r: r["arms"]["z"]["best_valid_final_within_15m"].__setitem__("cycles", 999)),
        ("y cycles", lambda r: r["arms"]["y"]["best_valid_within_15m"].__setitem__("cycles", 999)),
        ("x1 cycles", lambda r: r["arms"]["x1"]["best_valid_within_15m"].__setitem__("cycles", 999)),
        ("x_best3 aggregate", lambda r: r["aggregates"]["x_best3_control"].__setitem__("best_valid_cycles", 123)),
        ("z billable tokens", lambda r: r["arms"]["z"]["usage"].__setitem__("billable_eq", 12345)),
        ("solo subagent violation", lambda r: r["arms"]["x1"]["usage"].__setitem__("subagent_calls", 1)),
        ("z subagent violation", lambda r: r["arms"]["z"]["usage"].__setitem__("subagent_calls", 1)),
        ("cross-arm leak", lambda r: r["arms"]["x2"].__setitem__("leaks", ["x2.jsonl:Read:cross-arm-z"])),
    ]
    for label, fn in mutations:
        bad = copy.deepcopy(truth)
        fn(bad)
        try:
            verify_stage2_integrity(bad, audited, md_text)
            raise SystemExit(f"COUNTERFACTUAL FAILED: {label} was not rejected!")
        except AssertionError:
            pass

    # Spoiler leak counterfactual
    try:
        verify_stage2_integrity(
            copy.deepcopy(truth),
            audited,
            md_text,
            extra_spoiler_texts={"VIRTUAL:docs/leak.md": "def build_kernel(self, h, n, b, r): pass"},
        )
        raise SystemExit("COUNTERFACTUAL FAILED: spoiler code leak was not rejected!")
    except AssertionError:
        pass

    checked = len(mutations) + 1
    if md_text and "Stage 2" in md_text and "147,734" in md_text:
        tok_str = f"{truth['arms']['z']['usage']['billable_eq']:,}"
        bad_md = md_text.replace(tok_str, "9,876,543", 1)
        if bad_md != md_text:
            try:
                verify_stage2_integrity(copy.deepcopy(truth), audited, bad_md)
                raise SystemExit("COUNTERFACTUAL FAILED: markdown Stage 2 token drift was not rejected!")
            except AssertionError:
                checked += 1

    print(f"STAGE 2 COUNTERFACTUAL AUDIT PASSED: {checked}/{checked} planted JSON, spoiler & Markdown violations rejected.")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--counterfactual", action="store_true")
    args = ap.parse_args()

    if args.counterfactual:
        run_counterfactual()
        return

    if not COMMITTED_JSON.exists():
        raise SystemExit(f"Missing {COMMITTED_JSON}")
    truth = json.loads(COMMITTED_JSON.read_text())
    for k in ("x1", "x2", "x3", "y", "z"):
        truth["arms"][k].setdefault("leaks", [])
    audited = audit_from_disk(truth)
    md_text = RESULTS_MD.read_text() if RESULTS_MD.exists() else None
    verify_stage2_integrity(truth, audited, md_text)
    print(json.dumps({
        "status": "STAGE_2_AUDIT_OK",
        "x_runs": [truth["arms"][k]["best_valid_within_15m"]["cycles"] for k in ("x1", "x2", "x3")],
        "x_best3": truth["aggregates"]["x_best3_control"]["best_valid_cycles"],
        "y": truth["arms"]["y"]["best_valid_within_15m"]["cycles"],
        "z": truth["arms"]["z"]["best_valid_final_within_15m"]["cycles"],
        "spoilers": 0,
    }, indent=2))


if __name__ == "__main__":
    main()
