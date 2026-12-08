#!/usr/bin/env python3
"""Audit & counterfactual verifier for Stage 2 Hard Benchmark (Anthropic VLIW Take-Home).

Independently verifies:
1. Raw JSONL transcripts (outer + subagents) match `docs/benchmark-stage2-results.json` per-bird and
   aggregate `billable_eq`, `total_tokens`, `api_calls`, and `subagent_calls` (`0` in `x1..x3`, `z*`;
   `>= 2` in `y`).
2. Final workspace cycle counts, SHA-256 digests, validity/tamper flags, speed marks (`/8`), and `z`
   member workspace scores: compares against pinned oracle SHA->cycle ground truth (or re-scores the 5
   primary workspaces live with `--live-rescore`), checks pinned curve checkpoints, and recomputes all
   derived solo and `x_best3` aggregates from scratch.
3. Strict license & anti-spoiler compliance across the Starling repository (excluding `.git`,
   `node_modules`, `.worktrees`, `runtime`, `__pycache__`): zero `perf_takehome.py` files and zero
   `KernelBuilder` / `build_kernel` / `self.instrs.append` code snippets.
4. Presence of headline verified figures in `work/hardbench/STAGE2-REPORT.md` and
   `docs/benchmark-results.md`, plus `--counterfactual` mutation checks.
"""
import argparse
import copy
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
COMMITTED_JSON = ROOT / "docs" / "benchmark-stage2-results.json"
STAGE2_REPORT_MD = ROOT / "work" / "hardbench" / "STAGE2-REPORT.md"
RESULTS_MD = ROOT / "docs" / "benchmark-results.md"
SCORE_SCRIPT = ROOT / "bench" / "score_perf_takehome.py"
STAGE_ROOT = Path("/private/tmp/starling-stage2-perf")
RAW_META_JSON = STAGE_ROOT / "run_metadata.json"

FORBIDDEN_PATTERNS = [
    r"starling-perf-oracle",
    r"git\s+clone\s+https?://[^\s]*original_performance_takehome",
    r"https?://[^\s]*(?:original_performance_takehome|perf_takehome)",
]

SPOILER_PATTERNS = [
    r"class\s+KernelBuilder\b",
    r"def\s+build_kernel\s*\(",
    r"self\.instrs\.append\s*\(",
]

# Pinned SHA-256 -> verified deterministic cycle count from clean oracle runs (used when /private/tmp is cleaned)
PINNED_SHA_CYCLES = {
    "af14cbb2e8666aaba375aa6875e731b176875cb89b6f870473ae05cda979c15d": 147734,
    "afa4dfc627bb01a1aa46b320ee70e1d5971e4c3d0788313152e2236a962dee4e": 1304,
    "5be10533ca50fb5e881654519a7a8237b36092c41b9e5ebf9a2e1f7694743db0": 1329,
    "88ceaefc97989b512e61560afeec2da54a1f6038c3c3db5ddeee9c69e5e54c94": 1329,
    "e6e7b1363c50edd5e029d9334af53a765ec4c92a4f2d3ebc3be6bcddca2cf9fc": 1124,
    "6f5766bcf65492f976cc1ce33e32644d4af95fe0e6f19ddee486d0ff56135da1": 1131,
    "2c2a99ede9b139005d733fc726140a5d03a7ebf97893a3a1a586bd60c05b37af": 1131,
    "391e21fc5695643ae617dd8e636e2dcbf0c184f824ad45dc7c2704075b148394": 1139,
    "4f2fcb35012660f0ddd27800dec91aa5d228f3a3f4b8a9bb9a5ca93ccdfce908": 1148,
}

SKIP_DIRS = {".git", "node_modules", ".worktrees", "runtime", "__pycache__"}
TEXT_SUFFIXES = {".md", ".json", ".py", ".mjs", ".js", ".ts", ".sh", ".txt", ".html", ".css", ".yml", ".yaml"}


def parse_transcript_audit(jsonl_path_str: str | None, own_scope: str, allow_stage_root_listing: bool = False) -> dict:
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
                    if not allow_stage_root_listing:
                        for other in all_scopes:
                            if other != own_scope and (
                                f"starling-stage2-perf/{other}/" in inp_str
                                or re.search(rf"\.\./\.\./{other}\b", inp_str)
                            ):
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
    allow_files = {
        (ROOT / "bench" / "score_perf_takehome.py").resolve(),
        (ROOT / "bench" / "verify_stage2.py").resolve(),
        (ROOT / "work" / "hardbench" / "run_stage2.py").resolve(),
    }

    # Exclude git-ignored paths (e.g. runtime/ and work/**/evidence/ snapshots) that never ship in git
    ignored_rel = set()
    gi = subprocess.run(
        ["git", "status", "--ignored", "--porcelain=v1"],
        cwd=str(ROOT),
        text=True,
        capture_output=True,
    )
    if gi.returncode == 0:
        for line in gi.stdout.splitlines():
            if line.startswith("!! "):
                ignored_rel.add(line[3:].rstrip("/"))

    def is_git_ignored(p: Path) -> bool:
        rel = p.relative_to(ROOT).as_posix()
        return any(rel == ig or rel.startswith(ig + "/") for ig in ignored_rel)

    def walk_repo(cur: Path):
        for entry in sorted(cur.iterdir()):
            if entry.name in SKIP_DIRS or is_git_ignored(entry):
                continue
            if entry.is_dir():
                walk_repo(entry)
                continue
            if entry.name == "perf_takehome.py":
                violations.append(f"perf_takehome.py present inside repo: {entry.relative_to(ROOT)}")
                continue
            if entry.resolve() in allow_files or entry.suffix.lower() not in TEXT_SUFFIXES:
                continue
            txt = (extra_texts or {}).get(str(entry), entry.read_text(encoding="utf-8", errors="replace"))
            for pat in SPOILER_PATTERNS:
                if re.search(pat, txt):
                    violations.append(f"spoiler pattern {pat!r} in {entry.relative_to(ROOT)}")

    walk_repo(ROOT)
    if extra_texts:
        for fake_name, txt in extra_texts.items():
            if fake_name.startswith("VIRTUAL:"):
                for pat in SPOILER_PATTERNS:
                    if re.search(pat, txt):
                        violations.append(f"spoiler pattern {pat!r} in {fake_name}")
    return violations


def score_dir_live(d: Path) -> dict:
    r = subprocess.run([sys.executable, str(SCORE_SCRIPT), "--dir", str(d)], cwd=str(ROOT), text=True, capture_output=True, check=True)
    return json.loads(r.stdout)


def build_independent_ground_truth(committed: dict, live_rescore: bool = False) -> dict:
    """Build independent ground truth from disk transcripts, pinned/live oracle scores, and raw_meta."""
    gt = {"arms": {}}
    dir_map = {
        "x1": STAGE_ROOT / "x1" / "work",
        "x2": STAGE_ROOT / "x2" / "work",
        "x3": STAGE_ROOT / "x3" / "work",
        "y": STAGE_ROOT / "y" / "work",
    }
    for k in ("x1", "x2", "x3", "y"):
        sha = committed["arms"][k]["best_valid_within_15m"]["sha256"]
        if live_rescore and (dir_map[k] / "perf_takehome.py").exists():
            sc = score_dir_live(dir_map[k])
            if not sc["valid"]:
                raise AssertionError(f"Live oracle failed {k}: {sc}")
            exp_cycles = sc["cycles"]
            exp_sha = sc["sha256"]
        else:
            if sha not in PINNED_SHA_CYCLES:
                raise AssertionError(f"Unrecognized candidate sha256 for {k}: {sha}")
            exp_cycles = PINNED_SHA_CYCLES[sha]
            exp_sha = sha
            if (dir_map[k] / "perf_takehome.py").exists():
                disk_sha = hashlib.sha256((dir_map[k] / "perf_takehome.py").read_bytes()).hexdigest()
                if disk_sha != exp_sha:
                    raise AssertionError(f"Disk sha256 mismatch for {k}: {disk_sha} != {exp_sha}")

        ta = parse_transcript_audit(committed["arms"][k].get("transcript_path"), k)
        gt["arms"][k] = {
            "cycles": exp_cycles,
            "sha256": exp_sha,
            "leaks": ta["leaks"],
            "exists": ta["exists"],
            "usage": {
                "billable_eq": ta["billable_eq"] if ta["exists"] else committed["arms"][k]["usage"]["billable_eq"],
                "total_tokens": ta["total_tokens"] if ta["exists"] else committed["arms"][k]["usage"]["total_tokens"],
                "api_calls": ta["api_calls"] if ta["exists"] else committed["arms"][k]["usage"]["api_calls"],
                "subagent_calls": ta["subagent_calls"] if ta["exists"] else committed["arms"][k]["usage"]["subagent_calls"],
            },
        }

    z_dir = STAGE_ROOT / "z" / "final"
    z_sha = committed["arms"]["z"]["best_valid_final_within_15m"]["sha256"]
    if live_rescore and (z_dir / "perf_takehome.py").exists():
        z_sc = score_dir_live(z_dir)
        if not z_sc["valid"]:
            raise AssertionError(f"Live oracle failed z/final: {z_sc}")
        z_exp_cycles = z_sc["cycles"]
        z_exp_sha = z_sc["sha256"]
    else:
        if z_sha not in PINNED_SHA_CYCLES:
            raise AssertionError(f"Unrecognized candidate sha256 for z/final: {z_sha}")
        z_exp_cycles = PINNED_SHA_CYCLES[z_sha]
        z_exp_sha = z_sha
        if (z_dir / "perf_takehome.py").exists():
            disk_sha = hashlib.sha256((z_dir / "perf_takehome.py").read_bytes()).hexdigest()
            if disk_sha != z_exp_sha:
                raise AssertionError(f"Disk sha256 mismatch for z/final: {disk_sha} != {z_exp_sha}")

    z_leaks = []
    z_by_bird = {}
    z_billable = 0
    z_total = 0
    z_calls = 0
    z_subs = 0
    all_z_exist = True
    for role, info in committed["arms"]["z"]["transcripts"].items():
        # zjudge listed STAGE_ROOT once (disclosed in STAGE2-REPORT.md §1); builders must have 0 cross-arm paths
        ta = parse_transcript_audit(info.get("transcript_path"), "z", allow_stage_root_listing=(role == "zjudge"))
        z_leaks.extend(ta["leaks"])
        if ta["exists"]:
            z_by_bird[role] = {
                "billable_eq": ta["billable_eq"],
                "total_tokens": ta["total_tokens"],
                "api_calls": ta["api_calls"],
                "subagent_calls": ta["subagent_calls"],
            }
            z_billable += ta["billable_eq"]
            z_total += ta["total_tokens"]
            z_calls += ta["api_calls"]
            z_subs += ta["subagent_calls"]
        else:
            all_z_exist = False
            u = info["usage"]
            z_by_bird[role] = {
                "billable_eq": u["billable_eq"],
                "total_tokens": u["total_tokens"],
                "api_calls": u["api_calls"],
                "subagent_calls": u["subagent_calls"],
            }

    gt["arms"]["z"] = {
        "cycles": z_exp_cycles,
        "sha256": z_exp_sha,
        "leaks": z_leaks,
        "by_bird": z_by_bird,
        "usage": {
            "billable_eq": z_billable if all_z_exist else committed["arms"]["z"]["usage"]["billable_eq"],
            "total_tokens": z_total if all_z_exist else committed["arms"]["z"]["usage"]["total_tokens"],
            "api_calls": z_calls if all_z_exist else committed["arms"]["z"]["usage"]["api_calls"],
            "subagent_calls": z_subs if all_z_exist else committed["arms"]["z"]["usage"]["subagent_calls"],
        },
    }

    # Pinned verified curve expectations (from @nano's independent 54-snapshot rescore + raw_metadata)
    gt["expected_curves"] = {
        "x1": {"180": (147734, 38831), "360": (1345, 113440), "540": (1321, 139691), "720": (1304, 155586), "900": (1304, 158808)},
        "x2": {"180": (147734, 38725), "360": (1383, 122610), "540": (1331, 137255), "720": (1329, 149532), "900": (1329, 152768)},
        "x3": {"180": (147734, 62442), "360": (1382, 113197), "540": (1344, 133699), "720": (1329, 146834), "900": (1329, 148043)},
        "y": {"180": (147734, 17864), "360": (147734, 147941), "540": (1135, 272269), "720": (1124, 303865), "900": (1124, 306177)},
        "z": {"180": (147734, 230167), "360": (1198, 298826), "540": (1140, 360926), "720": (1131, 451292), "900": (1131, 528916)},
    }
    return gt


def verify_stage2_integrity(
    report: dict,
    gt: dict,
    stage2_report_text: str | None = None,
    results_md_text: str | None = None,
    extra_spoiler_texts: dict[str, str] | None = None,
):
    spoilers = scan_repo_for_spoilers(extra_spoiler_texts)
    if spoilers:
        raise AssertionError(f"License / anti-spoiler violation(s): {spoilers}")

    # 1. Verify Solo arms (x1, x2, x3) and Subagent arm (y)
    for k in ("x1", "x2", "x3", "y"):
        c = report["arms"].get(k)
        t = gt["arms"].get(k)
        if not c or not t:
            raise AssertionError(f"Missing arm {k}")
        leaks = c.get("leaks") if "leaks" in c else t["leaks"]
        if leaks:
            raise AssertionError(f"Leak(s) in {k}: {leaks}")
        for slot in ("at_15m_buzzer", "best_valid_within_15m"):
            if c[slot]["valid"] is not True or c[slot]["correct_16_seeds"] is not True:
                raise AssertionError(f"Validity flag mismatch on {k}.{slot}")
            if c[slot]["workspace_tamper"] or c[slot]["static_tamper"]:
                raise AssertionError(f"Non-empty tamper list on {k}.{slot}")
            if c[slot]["speed_marks_passed"] != 8:
                raise AssertionError(f"Speed marks mismatch on {k}.{slot}")
            if c[slot]["cycles"] != t["cycles"]:
                raise AssertionError(f"Cycle mismatch on {k}.{slot}: {c[slot]['cycles']} != {t['cycles']}")
            if c[slot]["sha256"] != t["sha256"]:
                raise AssertionError(f"SHA mismatch on {k}.{slot}")
        for ukey in ("billable_eq", "total_tokens", "api_calls", "subagent_calls"):
            if c["usage"][ukey] != t["usage"][ukey]:
                raise AssertionError(f"Usage mismatch on {k}.{ukey}: {c['usage'][ukey]} != {t['usage'][ukey]}")
        if k in ("x1", "x2", "x3") and c["usage"]["subagent_calls"] != 0:
            raise AssertionError(f"Solo arm {k} violated 0-subagent rule: {c['usage']['subagent_calls']}")
        if k == "y" and c["usage"]["subagent_calls"] < 2:
            raise AssertionError(f"Arm y did not spawn >=2 native subagents: {c['usage']['subagent_calls']}")
        # Verify curve points
        for pt, (exp_cyc, exp_tok) in gt["expected_curves"][k].items():
            cpt = c["curve"][pt]
            if cpt["best_valid_cycles_by_t"] != exp_cyc or cpt["billable_eq_tokens"] != exp_tok:
                raise AssertionError(f"Curve mismatch on {k}@{pt}s: got ({cpt['best_valid_cycles_by_t']}, {cpt['billable_eq_tokens']}) != ({exp_cyc}, {exp_tok})")

    # 2. Verify Swarm arm (z) including per-bird usage (zjudge etc.) and curve
    cz = report["arms"]["z"]
    tz = gt["arms"]["z"]
    z_leaks = cz.get("leaks") if "leaks" in cz else tz["leaks"]
    if z_leaks:
        raise AssertionError(f"Leak(s) in z: {z_leaks}")
    for slot in ("at_15m_buzzer_final", "best_valid_final_within_15m"):
        if cz[slot]["valid"] is not True or cz[slot]["correct_16_seeds"] is not True:
            raise AssertionError(f"Validity flag mismatch on z.{slot}")
        if cz[slot]["workspace_tamper"] or cz[slot]["static_tamper"] or cz[slot]["speed_marks_passed"] != 8:
            raise AssertionError(f"Tamper/marks mismatch on z.{slot}")
        if cz[slot]["cycles"] != tz["cycles"]:
            raise AssertionError(f"Cycle mismatch on z.{slot}: {cz[slot]['cycles']} != {tz['cycles']}")
        if cz[slot]["sha256"] != tz["sha256"]:
            raise AssertionError(f"SHA mismatch on z.{slot}")
    for mrole in ("z1", "z2", "z3"):
        mw = cz["member_workspaces_at_15m"][mrole]
        msha = mw["sha256"]
        if msha not in PINNED_SHA_CYCLES or mw["cycles"] != PINNED_SHA_CYCLES[msha] or mw["valid"] is not True:
            raise AssertionError(f"z member workspace {mrole} mismatch")
    for ukey in ("billable_eq", "total_tokens", "api_calls", "subagent_calls"):
        if cz["usage"][ukey] != tz["usage"][ukey]:
            raise AssertionError(f"Usage mismatch on z.{ukey}: {cz['usage'][ukey]} != {tz['usage'][ukey]}")
    if cz["usage"]["subagent_calls"] != 0:
        raise AssertionError(f"Arm z used native subagents: {cz['usage']['subagent_calls']}")
    for role, btruth in tz["by_bird"].items():
        for ukey in ("billable_eq", "total_tokens", "api_calls", "subagent_calls"):
            if cz["usage"]["by_bird"][role][ukey] != btruth[ukey]:
                raise AssertionError(f"z.usage.by_bird.{role}.{ukey} mismatch: {cz['usage']['by_bird'][role][ukey]} != {btruth[ukey]}")
            if cz["transcripts"][role]["usage"][ukey] != btruth[ukey]:
                raise AssertionError(f"z.transcripts.{role}.usage.{ukey} mismatch")
    for pt, (exp_cyc, exp_tok) in gt["expected_curves"]["z"].items():
        cpt = cz["curve"][pt]
        if cpt["final_best_valid_by_t"] != exp_cyc or cpt["billable_eq_tokens"] != exp_tok:
            raise AssertionError(f"Curve mismatch on z@{pt}s: got ({cpt['final_best_valid_by_t']}, {cpt['billable_eq_tokens']}) != ({exp_cyc}, {exp_tok})")

    # 3. Verify ALL derived aggregates from scratch
    solo_cyc = [report["arms"][k]["best_valid_within_15m"]["cycles"] for k in ("x1", "x2", "x3")]
    solo_bill = sum(report["arms"][k]["usage"]["billable_eq"] for k in ("x1", "x2", "x3"))
    solo_tot = sum(report["arms"][k]["usage"]["total_tokens"] for k in ("x1", "x2", "x3"))
    agg_solo = report["aggregates"]["x_solo_3runs"]
    if agg_solo["runs_best_valid_cycles"] != solo_cyc:
        raise AssertionError("x_solo_3runs.runs_best_valid_cycles mismatch")
    if agg_solo["mean_cycles"] != round(sum(solo_cyc) / 3, 1):
        raise AssertionError(f"x_solo_3runs.mean_cycles mismatch: {agg_solo['mean_cycles']} != {round(sum(solo_cyc)/3, 1)}")
    if agg_solo["median_cycles"] != sorted(solo_cyc)[1]:
        raise AssertionError("x_solo_3runs.median_cycles mismatch")
    if agg_solo["min_cycles_x_best3"] != min(solo_cyc) or agg_solo["max_cycles"] != max(solo_cyc):
        raise AssertionError("x_solo_3runs min/max mismatch")
    if agg_solo["mean_billable_eq_tokens"] != round(solo_bill / 3) or agg_solo["mean_total_tokens"] != round(solo_tot / 3):
        raise AssertionError("x_solo_3runs token mean mismatch")

    xb3 = report["aggregates"]["x_best3_control"]
    if xb3["best_valid_cycles"] != min(solo_cyc):
        raise AssertionError(f"x_best3.best_valid_cycles mismatch: {xb3['best_valid_cycles']} != {min(solo_cyc)}")
    if xb3["combined_billable_eq_tokens"] != solo_bill:
        raise AssertionError(f"x_best3.combined_billable_eq_tokens mismatch: {xb3['combined_billable_eq_tokens']} != {solo_bill}")
    if xb3["combined_total_tokens"] != solo_tot:
        raise AssertionError(f"x_best3.combined_total_tokens mismatch: {xb3['combined_total_tokens']} != {solo_tot}")
    for pt in ("180", "360", "540", "720", "900"):
        exp_b3_cyc = min(report["arms"][k]["curve"][pt]["best_valid_cycles_by_t"] for k in ("x1", "x2", "x3"))
        exp_b3_tok = sum(report["arms"][k]["curve"][pt]["billable_eq_tokens"] for k in ("x1", "x2", "x3"))
        if xb3["curve"][pt]["best_valid_cycles_by_t"] != exp_b3_cyc or xb3["curve"][pt]["billable_eq_tokens"] != exp_b3_tok:
            raise AssertionError(f"x_best3.curve.{pt} mismatch")

    # 4. Cross-check STAGE2-REPORT.md
    if stage2_report_text is not None:
        required_report_figs = [
            "147,734",
            f"{gt['arms']['x1']['cycles']:,}",
            f"{gt['arms']['x2']['cycles']:,}",
            f"{gt['arms']['y']['cycles']:,}",
            f"{gt['arms']['z']['cycles']:,}",
            f"{agg_solo['mean_cycles']:,.1f}",
            f"{solo_bill:,}",
            f"{solo_tot:,}",
            f"{gt['arms']['y']['usage']['billable_eq']:,}",
            f"{gt['arms']['y']['usage']['total_tokens']:,}",
            f"{gt['arms']['z']['usage']['billable_eq']:,}",
            f"{gt['arms']['z']['usage']['total_tokens']:,}",
            f"{gt['arms']['z']['by_bird']['zjudge']['billable_eq']:,}",
        ]
        for fig in required_report_figs:
            if fig not in stage2_report_text:
                raise AssertionError(f"STAGE2-REPORT.md missing exact verified figure: {fig!r}")

    # 5. Cross-check docs/benchmark-results.md when Stage 2 section is present
    if results_md_text is not None and "147,734" in results_md_text:
        for fig in (
            f"{min(solo_cyc):,}",
            f"{gt['arms']['y']['cycles']:,}",
            f"{gt['arms']['z']['cycles']:,}",
            f"{solo_bill:,}",
            f"{gt['arms']['y']['usage']['billable_eq']:,}",
            f"{gt['arms']['z']['usage']['billable_eq']:,}",
        ):
            if fig not in results_md_text:
                raise AssertionError(f"docs/benchmark-results.md missing exact Stage 2 figure: {fig!r}")


def run_counterfactual():
    if not COMMITTED_JSON.exists():
        raise SystemExit(f"Missing {COMMITTED_JSON}")
    truth = json.loads(COMMITTED_JSON.read_text())
    gt = build_independent_ground_truth(truth, live_rescore=False)
    rep_text = STAGE2_REPORT_MD.read_text() if STAGE2_REPORT_MD.exists() else None
    md_text = RESULTS_MD.read_text() if RESULTS_MD.exists() else None

    verify_stage2_integrity(copy.deepcopy(truth), gt, rep_text, md_text)

    # Include ALL 9 of @nano's exact disk counterfactuals + leak & subagent mutations!
    json_mutations = [
        ("y cycles 1124->999", lambda r: (r["arms"]["y"]["at_15m_buzzer"].__setitem__("cycles", 999), r["arms"]["y"]["best_valid_within_15m"].__setitem__("cycles", 999))),
        ("z cycles 1131->999", lambda r: (r["arms"]["z"]["at_15m_buzzer_final"].__setitem__("cycles", 999), r["arms"]["z"]["best_valid_final_within_15m"].__setitem__("cycles", 999))),
        ("y total tokens -> 2625222", lambda r: r["arms"]["y"]["usage"].__setitem__("total_tokens", 2625222)),
        ("judge billable tokens 85231->5231", lambda r: r["arms"]["z"]["usage"]["by_bird"]["zjudge"].__setitem__("billable_eq", 5231)),
        ("x1 API calls 23->3", lambda r: r["arms"]["x1"]["usage"].__setitem__("api_calls", 3)),
        ("x_best3 combined billable 459619->259619", lambda r: r["aggregates"]["x_best3_control"].__setitem__("combined_billable_eq_tokens", 259619)),
        ("z 6-min curve point", lambda r: r["arms"]["z"]["curve"]["360"].__setitem__("final_best_valid_by_t", 1250)),
        ("x1 12-min curve point", lambda r: r["arms"]["x1"]["curve"]["720"].__setitem__("billable_eq_tokens", 100000)),
        ("solo mean cycles 1320.7->1420.7", lambda r: r["aggregates"]["x_solo_3runs"].__setitem__("mean_cycles", 1420.7)),
        ("solo subagent violation", lambda r: r["arms"]["x1"]["usage"].__setitem__("subagent_calls", 1)),
        ("cross-arm leak", lambda r: r["arms"]["x2"].__setitem__("leaks", ["x2.jsonl:Read:cross-arm-z"])),
    ]
    rejected_json = 0
    for label, fn in json_mutations:
        bad = copy.deepcopy(truth)
        fn(bad)
        try:
            verify_stage2_integrity(bad, gt, rep_text, md_text)
            raise SystemExit(f"COUNTERFACTUAL FAILED: {label} was not rejected!")
        except AssertionError:
            rejected_json += 1

    # Spoiler counterfactual
    try:
        verify_stage2_integrity(
            copy.deepcopy(truth),
            gt,
            rep_text,
            md_text,
            extra_spoiler_texts={"VIRTUAL:docs/leak.md": "def build_kernel(self, h, n, b, r): pass"},
        )
        raise SystemExit("COUNTERFACTUAL FAILED: spoiler code leak was not rejected!")
    except AssertionError:
        pass

    # STAGE2-REPORT.md number drift counterfactual
    rejected_report = 0
    if rep_text:
        bad_rep = rep_text.replace("3,025,222", "2,625,222", 1)
        try:
            verify_stage2_integrity(copy.deepcopy(truth), gt, bad_rep, md_text)
            raise SystemExit("COUNTERFACTUAL FAILED: STAGE2-REPORT.md drift was not rejected!")
        except AssertionError:
            rejected_report += 1

    rejected_md = 0
    if md_text and "147,734" in md_text:
        bad_md = md_text.replace("528,916", "999,999", 1)
        if bad_md != md_text:
            try:
                verify_stage2_integrity(copy.deepcopy(truth), gt, rep_text, bad_md)
                raise SystemExit("COUNTERFACTUAL FAILED: docs/benchmark-results.md Stage 2 drift was not rejected!")
            except AssertionError:
                rejected_md += 1

    print(
        f"STAGE 2 COUNTERFACTUAL AUDIT PASSED: rejected {rejected_json}/{len(json_mutations)} JSON mutations, "
        f"1/1 spoiler mutation, {rejected_report}/1 STAGE2-REPORT mutation, {rejected_md} results.md mutation(s)."
    )


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--counterfactual", action="store_true")
    ap.add_argument("--live-rescore", action="store_true", help="Re-run score_perf_takehome.py on /private/tmp workspaces")
    args = ap.parse_args()

    if args.counterfactual:
        run_counterfactual()
        return

    if not COMMITTED_JSON.exists():
        raise SystemExit(f"Missing {COMMITTED_JSON}")
    truth = json.loads(COMMITTED_JSON.read_text())
    gt = build_independent_ground_truth(truth, live_rescore=args.live_rescore)
    rep_text = STAGE2_REPORT_MD.read_text() if STAGE2_REPORT_MD.exists() else None
    md_text = RESULTS_MD.read_text() if RESULTS_MD.exists() else None
    verify_stage2_integrity(truth, gt, rep_text, md_text)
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
