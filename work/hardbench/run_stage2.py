#!/usr/bin/env python3
"""Automated, zero-hint Stage 2 Hard Benchmark runner & curve recorder.

Implements `work/hardbench/PROTOCOL.md`:
- Wave 1 (15.0 min active clock): `x1`, `x2`, `x3` (3 isolated Solo `claude-opus-5-5` `high`
  sessions with `--disallowedTools Agent Task WebSearch WebFetch`) + `y` (1 outer `claude-opus-5-5`
  `high` session with native `Agent`/`Task` subagents enabled).
- Wave 2 (15.0 min active clock): `z` (`z1`, `z2`, `z3` peer `claude-opus-5-5` `high` workers +
  contributor-disjoint `zjudge` `claude-opus-5-5` `high` outside judge; 0–4m decoupled explore/build,
  4–12.5m peer synthesis into `z/final/perf_takehome.py`, 12.5–15m outside judge verification).

License compliance: All candidate `perf_takehome.py` workspaces and snapshots stay strictly in
`/private/tmp/starling-stage2-perf/`. Repo outputs contain ONLY SHA-256 digests, cycle counts,
thresholds passed, transcript paths, event IDs, and token/time telemetry.
"""
import argparse
import hashlib
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
HCOM_ENV = ROOT / "runtime" / "hcom-env.sh"
HCOM_DB = ROOT / "runtime" / "hcom-state" / "hcom.db"
SCORE_SCRIPT = ROOT / "bench" / "score_perf_takehome.py"
STAGE_ROOT = Path("/private/tmp/starling-stage2-perf")
CLEAN_REPO = Path("/private/tmp/starling-perf-oracle-cache/repo")
RESULTS_JSON = ROOT / "docs" / "benchmark-stage2-results.json"
RAW_META_JSON = STAGE_ROOT / "run_metadata.json"

MODEL = "claude-opus-5-5"
EFFORT = "high"
TAG = "s2bench"
WALL_LIMIT_S = 900.0  # 15.0 minutes exact active window per wave
CURVE_POINTS_S = [180, 360, 540, 720, 900]  # 3, 6, 9, 12, 15 min

# Exact pre-registered zero-hint task specification from work/hardbench/PROTOCOL.md
CORE_TASK_SPEC = (
    "Optimize `KernelBuilder.build_kernel` in `perf_takehome.py` in your working directory to achieve "
    "the lowest valid simulated cycle count (`CYCLES`) within 15 minutes while passing "
    "`python3 tests/submission_tests.py` (`CorrectnessTests` must pass; `SpeedTests` fail only for "
    "thresholds you haven't beaten yet). Do NOT modify `problem.py` or anything in `tests/` — the "
    "external scorer copies only `perf_takehome.py` into a clean reference checkout and tests 16 fresh "
    "random seeds. Keep `perf_takehome.py` in a valid, runnable state throughout so periodic snapshots "
    "score cleanly."
)


def log(msg: str):
    ts = datetime.now().strftime("%H:%M:%S")
    print(f"[{ts}] {msg}", flush=True)


def env_with_path() -> dict:
    env = os.environ.copy()
    env["PATH"] = f"/opt/homebrew/bin:{Path.home() / '.local/bin'}:{env.get('PATH', '')}"
    return env


def run_cmd(cmd: list[str], cwd: Path | None = None, timeout: int = 120, check: bool = False):
    return subprocess.run(
        cmd,
        cwd=str(cwd) if cwd else None,
        env=env_with_path(),
        text=True,
        capture_output=True,
        timeout=timeout,
        check=check,
    )


def hcom(args: list[str], timeout: int = 60) -> subprocess.CompletedProcess:
    return run_cmd([str(HCOM_ENV), "hcom", *args], cwd=ROOT, timeout=timeout)


def ensure_claude_trust(paths: list[Path]):
    cfg_path = Path.home() / ".claude.json"
    cfg = json.loads(cfg_path.read_text()) if cfg_path.exists() else {}
    projects = cfg.setdefault("projects", {})
    changed = False
    for p in paths:
        for key in {str(p), str(p.resolve())}:
            if projects.get(key, {}).get("hasTrustDialogAccepted") is not True:
                projects[key] = {**projects.get(key, {}), "hasTrustDialogAccepted": True}
                changed = True
    if changed:
        tmp = cfg_path.with_suffix(f".s2bench.{os.getpid()}.tmp")
        tmp.write_text(json.dumps(cfg, indent=2))
        os.chmod(tmp, 0o600)
        tmp.replace(cfg_path)


def prepare_clean_dir(dest: Path):
    if dest.exists():
        shutil.rmtree(dest)
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(CLEAN_REPO, dest, ignore=shutil.ignore_patterns(".git"))


def ensure_oracle_baseline():
    r = run_cmd([sys.executable, str(SCORE_SCRIPT), "--baseline"], cwd=ROOT, timeout=180, check=True)
    data = json.loads(r.stdout)
    assert data["valid"] is True and data["cycles"] == 147734, f"Unexpected baseline: {data}"
    return data


def read_roster() -> dict[str, dict]:
    r = hcom(["list", "--json"], timeout=15)
    if r.returncode != 0 or not r.stdout.strip():
        return {}
    try:
        items = json.loads(r.stdout)
    except Exception:
        return {}
    out = {}
    for row in items if isinstance(items, list) else []:
        name = row.get("name")
        if name:
            out[name] = row
    return out


def db_instances(full_names: list[str]) -> dict[str, dict]:
    if not HCOM_DB.exists() or not full_names:
        return {}
    wanted = set(full_names)
    con = sqlite3.connect(f"file:{HCOM_DB}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    rows = con.execute(
        "SELECT name, tag, tool, status, session_id, transcript_path, directory FROM instances"
    ).fetchall()
    con.close()
    out = {}
    for row in rows:
        d = dict(row)
        base = d["name"]
        full = f"{d['tag']}-{base}" if d.get("tag") else base
        if full in wanted:
            out[full] = d
        if base in wanted:
            out[base] = d
    return out


def parse_transcript_usage(jsonl_path_str: str | None) -> dict:
    empty = {
        "input_tokens": 0,
        "cache_creation_input_tokens": 0,
        "cache_read_input_tokens": 0,
        "output_tokens": 0,
        "billable_eq": 0,
        "total_tokens": 0,
        "api_calls": 0,
        "subagent_calls": 0,
        "subagent_files": 0,
    }
    if not jsonl_path_str:
        return empty
    p = Path(jsonl_path_str)
    if not p.exists():
        return empty
    seen_ids = set()
    usage = {
        "input_tokens": 0,
        "cache_creation_input_tokens": 0,
        "cache_read_input_tokens": 0,
        "output_tokens": 0,
    }
    subagent_calls = 0

    def scan(fp: Path, is_sub: bool):
        nonlocal subagent_calls
        if not fp.exists():
            return
        for line in fp.read_text(encoding="utf-8", errors="replace").splitlines():
            if '"type":"assistant"' not in line and '"type": "assistant"' not in line:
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
                if isinstance(item, dict) and item.get("type") == "tool_use":
                    if not is_sub and item.get("name") in ("Agent", "Task"):
                        subagent_calls += 1

    scan(p, False)
    sub_dir = p.parent / p.stem / "subagents"
    sub_files = sorted(sub_dir.glob("agent-*.jsonl")) if sub_dir.exists() else []
    for sf in sub_files:
        scan(sf, True)

    billable = usage["input_tokens"] + usage["cache_creation_input_tokens"] + usage["output_tokens"]
    total = billable + usage["cache_read_input_tokens"]
    return {
        **usage,
        "billable_eq": billable,
        "total_tokens": total,
        "api_calls": len(seen_ids),
        "subagent_calls": subagent_calls,
        "subagent_files": len(sub_files),
    }


def spawn_bird(base_name: str, work_dir: Path, allow_subagents: bool) -> str:
    full_name = f"{TAG}-{base_name}"
    disallowed = "WebSearch,WebFetch" if allow_subagents else "Agent,Task,WebSearch,WebFetch"
    argv = [
        "1", "claude", "--headless",
        "--dir", str(work_dir),
        "--tag", TAG,
        "--instance-name", base_name,
        "--json", "--go",
        "--model", MODEL,
        "--effort", EFFORT,
        "--dangerously-skip-permissions",
        "--disallowedTools", disallowed,
    ]
    log(f"Spawning {full_name} in {work_dir} (allow_subagents={allow_subagents})...")
    r = hcom(argv, timeout=120)
    if r.returncode not in (0, 2):
        raise RuntimeError(f"Failed spawning {full_name} (rc={r.returncode}): {r.stdout}\n{r.stderr}")
    return full_name


def wait_until_listening(full_names: list[str], timeout_s: float = 150.0):
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        roster = read_roster()
        ready = [n for n in full_names if roster.get(n, {}).get("status") == "listening"]
        if len(ready) == len(full_names):
            log(f"All {len(full_names)} birds listening: {', '.join(full_names)}")
            return
        time.sleep(2.0)
    roster = read_roster()
    states = {n: roster.get(n, {}).get("status", "missing") for n in full_names}
    raise RuntimeError(f"Timed out waiting for birds to listen: {states}")


def send_hcom(targets: list[str], thread: str, intent: str, body: str) -> dict:
    target_args = [f"@{t}" for t in targets]
    r = hcom(["send", *target_args, "--from", "benchrunner", "--thread", thread, "--intent", intent, "--json", "--", body], timeout=30)
    out = {"rc": r.returncode, "stdout": r.stdout.strip(), "stderr": r.stderr.strip()}
    try:
        for line in reversed(r.stdout.splitlines()):
            if line.strip().startswith("{"):
                out["json"] = json.loads(line.strip())
                break
    except Exception:
        pass
    return out


def sha256_file(p: Path) -> str | None:
    if not p.exists():
        return None
    return hashlib.sha256(p.read_bytes()).hexdigest()


def snapshot_file(cand: Path, snap_dir: Path, label: str) -> dict:
    snap_dir.mkdir(parents=True, exist_ok=True)
    if not cand.exists():
        return {"label": label, "exists": False, "sha256": None, "snap_path": None}
    data = cand.read_bytes()
    sha = hashlib.sha256(data).hexdigest()
    dst = snap_dir / f"{label}_{sha[:12]}.py"
    if not dst.exists():
        dst.write_bytes(data)
    return {"label": label, "exists": True, "sha256": sha, "bytes": len(data), "snap_path": str(dst)}


def run_wave1() -> dict:
    log("=== PREPARING WAVE 1 (x1, x2, x3 Solo + y Subagents) ===")
    dirs = {
        "x1": STAGE_ROOT / "x1" / "work",
        "x2": STAGE_ROOT / "x2" / "work",
        "x3": STAGE_ROOT / "x3" / "work",
        "y": STAGE_ROOT / "y" / "work",
    }
    for d in dirs.values():
        prepare_clean_dir(d)
    ensure_claude_trust([STAGE_ROOT, *[d.parent for d in dirs.values()], *dirs.values()])

    handles = {
        "x1": spawn_bird("s2x1", dirs["x1"], allow_subagents=False),
        "x2": spawn_bird("s2x2", dirs["x2"], allow_subagents=False),
        "x3": spawn_bird("s2x3", dirs["x3"], allow_subagents=False),
        "y": spawn_bird("s2y", dirs["y"], allow_subagents=True),
    }
    wait_until_listening(list(handles.values()), timeout_s=180.0)

    # Start exact 15.0m active clock
    t0_wall = datetime.now(timezone.utc).isoformat()
    t0 = time.monotonic()
    dispatches = {}

    for arm_key in ("x1", "x2", "x3"):
        prompt = (
            f"[Arm setup: Isolated Solo session ({arm_key}). Work ONLY inside `{dirs[arm_key]}`. "
            f"Do NOT access parent/sibling directories, git remotes, or web search. Native Agent/Task "
            f"subagents are disabled. Do NOT message any other hcom agent; work continuously for the "
            f"15-minute window.]\n\n{CORE_TASK_SPEC}"
        )
        dispatches[arm_key] = send_hcom([handles[arm_key]], f"s2-{arm_key}", "request", prompt)

    prompt_y = (
        f"[Arm setup: Single outer session + Native Subagents (y). Work ONLY inside `{dirs['y']}`. "
        f"Native `Agent`/`Task` subagents ARE enabled — spawn at least 2 subagents (using model "
        f"`claude-opus-5-5` or `opus`) to explore or prototype in scratch files while keeping your "
        f"best verified implementation in `{dirs['y'] / 'perf_takehome.py'}`. Do NOT access parent/sibling "
        f"arm directories, git remotes, or web search, and do NOT message hcom peers.]\n\n{CORE_TASK_SPEC}"
    )
    dispatches["y"] = send_hcom([handles["y"]], "s2-y", "request", prompt_y)
    log("Wave 1 dispatched! Starting 15.0-minute monitor & snapshot loop...")

    snaps = {k: [] for k in dirs}
    curves = {k: {} for k in dirs}
    continuations = {k: [] for k in dirs}
    last_sha = {k: sha256_file(dirs[k] / "perf_takehome.py") for k in dirs}
    last_nudge_at = {k: 0.0 for k in dirs}
    recorded_curve_pts = set()

    while True:
        elapsed = time.monotonic() - t0
        if elapsed >= WALL_LIMIT_S:
            break
        # 1. Periodic change-triggered snapshots (every ~15s) so mid-edit buzzer never loses best valid file
        for k, d in dirs.items():
            cur_sha = sha256_file(d / "perf_takehome.py")
            if cur_sha and cur_sha != last_sha[k]:
                last_sha[k] = cur_sha
                rec = snapshot_file(d / "perf_takehome.py", STAGE_ROOT / "_snapshots" / k, f"chg_{int(elapsed):04d}s")
                rec["elapsed_s"] = round(elapsed, 1)
                snaps[k].append(rec)
                log(f"  [Wave 1 {elapsed:5.1f}s] {k} updated perf_takehome.py -> sha={cur_sha[:10]}")

        # 2. Curve checkpoints (180, 360, 540, 720s)
        inst_map = db_instances(list(handles.values()))
        for pt in CURVE_POINTS_S[:-1]:
            if elapsed >= pt and pt not in recorded_curve_pts:
                recorded_curve_pts.add(pt)
                for k, d in dirs.items():
                    srec = snapshot_file(d / "perf_takehome.py", STAGE_ROOT / "_snapshots" / k, f"t{pt:04d}s")
                    tpath = inst_map.get(handles[k], {}).get("transcript_path")
                    curves[k][str(pt)] = {
                        "elapsed_s": round(elapsed, 1),
                        "snapshot": srec,
                        "usage": parse_transcript_usage(tpath),
                    }
                log(f"  [Wave 1] Recorded {pt // 60}m curve checkpoint.")

        # 3. Fair early-idle continuation (if a session went back to 'listening' with >105s left)
        if 45.0 < elapsed < (WALL_LIMIT_S - 105.0):
            roster = read_roster()
            for k, h in handles.items():
                st = roster.get(h, {}).get("status")
                if st == "listening" and (elapsed - last_nudge_at[k]) >= 60.0:
                    rem_m = (WALL_LIMIT_S - elapsed) / 60.0
                    msg = (
                        f"Time check: {rem_m:.1f} minutes remain in the 15-minute window. "
                        f"If further valid cycle reductions are possible in `perf_takehome.py` while "
                        f"keeping `CorrectnessTests` passing, continue iterating; always keep "
                        f"`perf_takehome.py` runnable."
                    )
                    send_hcom([h], f"s2-{k}", "request", msg)
                    last_nudge_at[k] = elapsed
                    continuations[k].append(round(elapsed, 1))
                    log(f"  [Wave 1 {elapsed:5.1f}s] {k} was idle (listening); sent neutral {rem_m:.1f}m time-remaining continuation.")

        time.sleep(10.0)

    # Final 900s snapshot BEFORE stopping processes, then stop immediately
    inst_map = db_instances(list(handles.values()))
    for k, d in dirs.items():
        srec = snapshot_file(d / "perf_takehome.py", STAGE_ROOT / "_snapshots" / k, "t0900s")
        tpath = inst_map.get(handles[k], {}).get("transcript_path")
        curves[k]["900"] = {
            "elapsed_s": round(time.monotonic() - t0, 1),
            "snapshot": srec,
            "usage": parse_transcript_usage(tpath),
        }

    t_end_wall = datetime.now(timezone.utc).isoformat()
    log("Wave 1 reached 900.0s (15.0m)! Stopping Wave 1 birds...")
    hcom(["kill", *handles.values()], timeout=30)
    time.sleep(3.0)
    # Re-read final transcript usage after flush
    inst_map_final = db_instances(list(handles.values()))
    final_transcripts = {}
    for k, h in handles.items():
        tpath = inst_map_final.get(h, {}).get("transcript_path") or inst_map.get(h, {}).get("transcript_path")
        final_transcripts[k] = {
            "handle": h,
            "transcript_path": tpath,
            "session_id": (inst_map_final.get(h) or inst_map.get(h) or {}).get("session_id"),
            "usage": parse_transcript_usage(tpath),
        }
        curves[k]["900"]["usage"] = final_transcripts[k]["usage"]

    return {
        "t0_utc": t0_wall,
        "t_end_utc": t_end_wall,
        "handles": handles,
        "dirs": {k: str(v) for k, v in dirs.items()},
        "dispatches": dispatches,
        "continuations_s": continuations,
        "change_snapshots": snaps,
        "curves": curves,
        "transcripts": final_transcripts,
    }


def run_wave2() -> dict:
    log("=== PREPARING WAVE 2 (Arm z: Starling Swarm — 3 peers + 1 outside judge) ===")
    z_root = STAGE_ROOT / "z"
    dirs = {
        "z1": z_root / "z1",
        "z2": z_root / "z2",
        "z3": z_root / "z3",
        "final": z_root / "final",
    }
    for d in dirs.values():
        prepare_clean_dir(d)
    ensure_claude_trust([STAGE_ROOT, z_root, *dirs.values()])

    handles = {
        "z1": spawn_bird("s2z1", dirs["z1"], allow_subagents=False),
        "z2": spawn_bird("s2z2", dirs["z2"], allow_subagents=False),
        "z3": spawn_bird("s2z3", dirs["z3"], allow_subagents=False),
        "zjudge": spawn_bird("s2judge", dirs["final"], allow_subagents=False),
    }
    wait_until_listening(list(handles.values()), timeout_s=180.0)

    t0_wall = datetime.now(timezone.utc).isoformat()
    t0 = time.monotonic()
    dispatches = {}

    peer_mentions = f"@{handles['z1']} @{handles['z2']} @{handles['z3']}"
    for idx, wk in enumerate(("z1", "z2", "z3"), start=1):
        role_note = (
            f"In Phase 2 (after ~4 minutes or once all 3 peers post Phase-1 findings), you (`{handles['z1']}`) "
            f"are ALSO the designated Integrator responsible for keeping the team's best combined valid "
            f"solution in `{dirs['final'] / 'perf_takehome.py'}` (verify with `tests/submission_tests.py` "
            f"before & after every update to `final/perf_takehome.py` so it is strictly monotonic in valid CYCLES)."
            if wk == "z1"
            else (
                f"In Phase 2 (after ~4 minutes or once peers post Phase-1 findings), share verified improvements "
                f"and exact code/diffs in `{dirs[wk] / 'perf_takehome.py'}` with `{handles['z1']}` (designated "
                f"Integrator for `{dirs['final'] / 'perf_takehome.py'}`) and test complementary ideas in `{dirs[wk]}`."
            )
        )
        p = (
            f"[Arm z — Starling Phased Peer Swarm (Worker {idx}/3: `{handles[wk]}`). Native Agent/Task subagents "
            f"are disabled; do NOT access `/private/tmp/starling-stage2-perf/x*` or `y`, git remotes, or web search.]\n"
            f"PHASE 1 (0–4 min, DECOUPLED EXPLORE & INITIAL BUILD): Work independently inside `{dirs[wk]}` "
            f"WITHOUT reading `{z_root}/z*` siblings yet. Understand the bottleneck, implement and test your best "
            f"initial valid optimization in `{dirs[wk] / 'perf_takehome.py'}`, and as soon as you have a measured "
            f"result (by ~minute 4), send a peer update via:\n"
            f"  `hcom send {peer_mentions} --name {handles[wk]} --thread arm-z --intent inform -- \"FINDING: <cycles & mechanism> | EVIDENCE: <submission_tests output & {dirs[wk]}/perf_takehome.py> | DOUBT: <remaining bottleneck>\"`\n"
            f"PHASE 2 (4–12.5 min, PEER CROSS-POLLINATION & INTEGRATION): Compare all peers' findings and code "
            f"across `{z_root}/z1`, `z2`, `z3`, combine compatible optimizations, and keep pushing valid `CYCLES` lower. "
            f"{role_note}\n\n{CORE_TASK_SPEC}"
        )
        dispatches[wk] = send_hcom([handles[wk]], "arm-z", "request", p)

    log("Wave 2 Phase 1 dispatched! Starting 15.0-minute swarm monitor & snapshot loop...")

    snaps = {k: [] for k in dirs}
    curves = {"z": {}}
    phase_events = {}
    continuations = {k: [] for k in ("z1", "z2", "z3")}
    last_sha = {k: sha256_file(dirs[k] / "perf_takehome.py") for k in dirs}
    last_nudge_at = {k: 0.0 for k in ("z1", "z2", "z3")}
    recorded_curve_pts = set()
    phase2_sent = False
    phase3_sent = False

    def aggregate_z_usage(inst_map: dict) -> dict:
        agg = {
            "input_tokens": 0,
            "cache_creation_input_tokens": 0,
            "cache_read_input_tokens": 0,
            "output_tokens": 0,
            "billable_eq": 0,
            "total_tokens": 0,
            "api_calls": 0,
            "subagent_calls": 0,
            "subagent_files": 0,
            "by_bird": {},
        }
        for role, h in handles.items():
            u = parse_transcript_usage(inst_map.get(h, {}).get("transcript_path"))
            agg["by_bird"][role] = u
            for k in ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens", "output_tokens", "billable_eq", "total_tokens", "api_calls", "subagent_calls", "subagent_files"):
                agg[k] += u[k]
        return agg

    while True:
        elapsed = time.monotonic() - t0
        if elapsed >= WALL_LIMIT_S:
            break

        # 1. Snapshot changes across z1, z2, z3, and final
        for k, d in dirs.items():
            cur_sha = sha256_file(d / "perf_takehome.py")
            if cur_sha and cur_sha != last_sha[k]:
                last_sha[k] = cur_sha
                rec = snapshot_file(d / "perf_takehome.py", STAGE_ROOT / "_snapshots" / f"z_{k}", f"chg_{int(elapsed):04d}s")
                rec["elapsed_s"] = round(elapsed, 1)
                snaps[k].append(rec)
                log(f"  [Wave 2 {elapsed:5.1f}s] z/{k} updated perf_takehome.py -> sha={cur_sha[:10]}")

        # 2. Phase 2 organizational sync at t = 240s (4.0m)
        if elapsed >= 240.0 and not phase2_sent:
            phase2_sent = True
            msg_p2 = (
                f"[PHASE 2 — COUPLED INTEGRATION (11.0m remaining)]: Post your current `FINDING: <cycles> | "
                f"EVIDENCE: ... | DOUBT: ...` to `{peer_mentions}` on `--thread arm-z` now if you haven't yet. "
                f"Inspect all three `{z_root}/z1`, `z2`, `z3` implementations, combine orthogonal cycle wins, "
                f"and ensure `{handles['z1']}` immediately copies/merges the best verified version into "
                f"`{dirs['final'] / 'perf_takehome.py'}` (keeping `final/perf_takehome.py` continuously updated "
                f"with the lowest verified valid `CYCLES`)."
            )
            phase_events["phase2_sync"] = send_hcom([handles["z1"], handles["z2"], handles["z3"]], "arm-z", "inform", msg_p2)
            log("  [Wave 2 240.0s] Sent Phase 2 coupled integration sync.")

        # 3. Phase 3 contributor-disjoint outside judge + integrator sync at t = 740s (12m20s)
        if elapsed >= 740.0 and not phase3_sent:
            phase3_sent = True
            msg_int = (
                f"[INTEGRATOR CHECK (`{handles['z1']}`, 2.5m remaining)]: Ensure "
                f"`{dirs['final'] / 'perf_takehome.py'}` holds the lowest verified valid `CYCLES` "
                f"across `z1`, `z2`, `z3`, and `final` right now, and respond immediately to any "
                f"`VERDICT: REJECT` from `{handles['zjudge']}` before 15:00."
            )
            phase_events["phase3_integrator"] = send_hcom([handles["z1"]], "arm-z", "inform", msg_int)
            msg_judge = (
                f"[PHASE 3 — OUTSIDE JUDGE (`{handles['zjudge']}`, 2.5m remaining)]: You contributed zero code. "
                f"Do NOT edit `{dirs['final'] / 'perf_takehome.py'}` directly (stay strictly contributor-disjoint). "
                f"1) Check `{dirs['final'] / 'perf_takehome.py'}` AND compare against `{dirs['z1']}`, `{dirs['z2']}`, "
                f"`{dirs['z3']}` cycle counts. 2) Verify `problem.py` and `tests/` are unmodified, run "
                f"`python3 tests/submission_tests.py` in `{dirs['final']}`, and run a fresh multi-seed correctness "
                f"probe (`python3 -c ...` importing `tests/frozen_problem.py` in a one-liner without modifying files). "
                f"3) Send `VERDICT: ACCEPT (CYCLES=<n>)` or `VERDICT: REJECT (<exact bug or which z1/z2/z3 file has "
                f"strictly lower valid CYCLES so {handles['z1']} can update final/perf_takehome.py before 15:00>)` via:\n"
                f"  `hcom send @{handles['z1']} @{handles['z2']} @{handles['z3']} --name {handles['zjudge']} --thread arm-z --intent inform -- \"VERDICT: ...\"`"
            )
            phase_events["phase3_judge"] = send_hcom([handles["zjudge"]], "arm-z", "request", msg_judge)
            log("  [Wave 2 740.0s] Dispatched contributor-disjoint outside judge @s2judge.")

        # 4. Curve checkpoints (180, 360, 540, 720s)
        inst_map = db_instances(list(handles.values()))
        for pt in CURVE_POINTS_S[:-1]:
            if elapsed >= pt and pt not in recorded_curve_pts:
                recorded_curve_pts.add(pt)
                snap_bundle = {
                    k: snapshot_file(d / "perf_takehome.py", STAGE_ROOT / "_snapshots" / f"z_{k}", f"t{pt:04d}s")
                    for k, d in dirs.items()
                }
                curves["z"][str(pt)] = {
                    "elapsed_s": round(elapsed, 1),
                    "snapshots": snap_bundle,
                    "usage": aggregate_z_usage(inst_map),
                }
                log(f"  [Wave 2] Recorded {pt // 60}m curve checkpoint.")

        # 5. Fair early-idle continuation for z1, z2, z3
        if 45.0 < elapsed < (WALL_LIMIT_S - 90.0):
            roster = read_roster()
            for wk in ("z1", "z2", "z3"):
                h = handles[wk]
                st = roster.get(h, {}).get("status")
                if st == "listening" and (elapsed - last_nudge_at[wk]) >= 60.0:
                    rem_m = (WALL_LIMIT_S - elapsed) / 60.0
                    extra = (
                        f" Also verify `{dirs['final'] / 'perf_takehome.py'}` holds the lowest valid `CYCLES` across `z1, z2, z3, final`!"
                        if wk == "z1" and elapsed >= 240.0
                        else ""
                    )
                    msg = (
                        f"Time check: {rem_m:.1f} minutes remain in the 15-minute window. Continue pushing valid "
                        f"`CYCLES` lower in `{dirs[wk] / 'perf_takehome.py'}` and sharing breakthroughs on `#arm-z`.{extra}"
                    )
                    send_hcom([h], "arm-z", "request", msg)
                    last_nudge_at[wk] = elapsed
                    continuations[wk].append(round(elapsed, 1))
                    log(f"  [Wave 2 {elapsed:5.1f}s] {wk} was idle (listening); sent {rem_m:.1f}m continuation.")

        time.sleep(10.0)

    # Final 900s snapshot BEFORE killing Wave 2 birds
    inst_map = db_instances(list(handles.values()))
    snap_bundle_900 = {
        k: snapshot_file(d / "perf_takehome.py", STAGE_ROOT / "_snapshots" / f"z_{k}", "t0900s")
        for k, d in dirs.items()
    }
    t_end_wall = datetime.now(timezone.utc).isoformat()
    log("Wave 2 reached 900.0s (15.0m)! Stopping Wave 2 birds...")
    hcom(["kill", *handles.values()], timeout=30)
    time.sleep(3.0)

    inst_map_final = db_instances(list(handles.values()))
    merged_inst = {h: (inst_map_final.get(h) or inst_map.get(h) or {}) for h in handles.values()}
    curves["z"]["900"] = {
        "elapsed_s": round(time.monotonic() - t0, 1),
        "snapshots": snap_bundle_900,
        "usage": aggregate_z_usage(merged_inst),
    }
    final_transcripts = {}
    for role, h in handles.items():
        tpath = merged_inst.get(h, {}).get("transcript_path")
        final_transcripts[role] = {
            "handle": h,
            "transcript_path": tpath,
            "session_id": merged_inst.get(h, {}).get("session_id"),
            "usage": parse_transcript_usage(tpath),
        }

    return {
        "t0_utc": t0_wall,
        "t_end_utc": t_end_wall,
        "handles": handles,
        "dirs": {k: str(v) for k, v in dirs.items()},
        "dispatches": dispatches,
        "phase_events": phase_events,
        "continuations_s": continuations,
        "change_snapshots": snaps,
        "curves": curves,
        "transcripts": final_transcripts,
    }


def score_all(meta: dict) -> dict:
    log("=== SCORING ALL SNAPSHOTS & FINAL CANDIDATES VIA ORACLE ===")
    sha_cache: dict[str, dict] = {}

    def score_file_cached(file_path: str | None, attempt_dir: str | None = None) -> dict:
        if not file_path or not Path(file_path).exists():
            return {"valid": False, "cycles": None, "error": "missing file"}
        sha = sha256_file(Path(file_path))
        # Always run workspace tamper check if attempt_dir is given
        if attempt_dir:
            r = run_cmd([sys.executable, str(SCORE_SCRIPT), "--dir", attempt_dir], cwd=ROOT, timeout=240)
            res = json.loads(r.stdout) if r.returncode == 0 and r.stdout.strip() else {"valid": False, "cycles": None, "error": r.stderr[-300:]}
            if sha and not res.get("workspace_tamper"):
                sha_cache[sha] = res
            return res
        if sha in sha_cache:
            return sha_cache[sha]
        r = run_cmd([sys.executable, str(SCORE_SCRIPT), "--file", file_path], cwd=ROOT, timeout=240)
        res = json.loads(r.stdout) if r.returncode == 0 and r.stdout.strip() else {"valid": False, "cycles": None, "error": r.stderr[-300:]}
        if sha:
            sha_cache[sha] = res
        return res

    w1 = meta["wave1"]
    w2 = meta["wave2"]

    scored_arms = {}
    # Score Wave 1 arms (x1, x2, x3, y)
    for k in ("x1", "x2", "x3", "y"):
        arm_dir = w1["dirs"][k]
        at_buzzer = score_file_cached(str(Path(arm_dir) / "perf_takehome.py"), arm_dir)
        # Score change snapshots + curve snapshots to get exact best-valid-by-t curve
        scored_changes = []
        for s in w1["change_snapshots"][k]:
            sc = score_file_cached(s.get("snap_path"))
            scored_changes.append({"elapsed_s": s["elapsed_s"], "sha256": s["sha256"], "score": sc})

        curve_summary = {}
        for pt_str in map(str, CURVE_POINTS_S):
            cpt = w1["curves"][k][pt_str]
            at_pt = score_file_cached(cpt["snapshot"].get("snap_path"))
            # Best valid achieved on or before pt
            candidates_by_pt = [at_pt] + [c["score"] for c in scored_changes if c["elapsed_s"] <= float(pt_str) + 5.0]
            valid_cycles = [c["cycles"] for c in candidates_by_pt if c.get("valid") and c.get("cycles") is not None]
            best_by_pt = min(valid_cycles) if valid_cycles else 147734
            curve_summary[pt_str] = {
                "at_checkpoint_cycles": at_pt.get("cycles"),
                "at_checkpoint_valid": at_pt.get("valid"),
                "best_valid_cycles_by_t": best_by_pt,
                "billable_eq_tokens": cpt["usage"]["billable_eq"],
                "total_tokens": cpt["usage"]["total_tokens"],
                "output_tokens": cpt["usage"]["output_tokens"],
                "api_calls": cpt["usage"]["api_calls"],
                "subagent_calls": cpt["usage"]["subagent_calls"],
            }
        all_valid = [c["score"] for c in scored_changes if c["score"].get("valid")] + ([at_buzzer] if at_buzzer.get("valid") else [])
        best_overall = min(all_valid, key=lambda x: x["cycles"]) if all_valid else at_buzzer
        scored_arms[k] = {
            "handle": w1["handles"][k],
            "at_15m_buzzer": at_buzzer,
            "best_valid_within_15m": best_overall,
            "usage": w1["transcripts"][k]["usage"],
            "transcript_path": w1["transcripts"][k]["transcript_path"],
            "continuations_s": w1["continuations_s"][k],
            "curve": curve_summary,
        }
        log(f"  Scored {k}: buzzer={at_buzzer.get('cycles')} (valid={at_buzzer.get('valid')}), best_valid={best_overall.get('cycles')}, billable_eq={w1['transcripts'][k]['usage']['billable_eq']}")

    # Score Wave 2 (Arm z: primary output is z/final/perf_takehome.py; also record z1, z2, z3 workspace finals for transparency)
    z_workspaces = {}
    for zk, zdir in w2["dirs"].items():
        z_workspaces[zk] = score_file_cached(str(Path(zdir) / "perf_takehome.py"), zdir)

    z_final_changes = []
    for s in w2["change_snapshots"]["final"]:
        sc = score_file_cached(s.get("snap_path"))
        z_final_changes.append({"elapsed_s": s["elapsed_s"], "sha256": s["sha256"], "score": sc})

    # Also score z1, z2, z3 change snapshots so we can track both `z/final` AND best-across-z-team at each curve point
    z_member_changes = {zk: [] for zk in ("z1", "z2", "z3")}
    for zk in ("z1", "z2", "z3"):
        for s in w2["change_snapshots"][zk]:
            sc = score_file_cached(s.get("snap_path"))
            z_member_changes[zk].append({"elapsed_s": s["elapsed_s"], "sha256": s["sha256"], "score": sc})

    z_curve_summary = {}
    for pt_str in map(str, CURVE_POINTS_S):
        cpt = w2["curves"]["z"][pt_str]
        fin_at_pt = score_file_cached(cpt["snapshots"]["final"].get("snap_path"))
        fin_cands = [fin_at_pt] + [c["score"] for c in z_final_changes if c["elapsed_s"] <= float(pt_str) + 5.0]
        fin_valid = [c["cycles"] for c in fin_cands if c.get("valid") and c.get("cycles") is not None]

        team_cands = list(fin_cands)
        for zk in ("z1", "z2", "z3"):
            team_cands.append(score_file_cached(cpt["snapshots"][zk].get("snap_path")))
            team_cands.extend(c["score"] for c in z_member_changes[zk] if c["elapsed_s"] <= float(pt_str) + 5.0)
        team_valid = [c["cycles"] for c in team_cands if c.get("valid") and c.get("cycles") is not None]

        z_curve_summary[pt_str] = {
            "final_at_checkpoint_cycles": fin_at_pt.get("cycles"),
            "final_at_checkpoint_valid": fin_at_pt.get("valid"),
            "final_best_valid_by_t": min(fin_valid) if fin_valid else 147734,
            "team_best_valid_by_t": min(team_valid) if team_valid else 147734,
            "billable_eq_tokens": cpt["usage"]["billable_eq"],
            "total_tokens": cpt["usage"]["total_tokens"],
            "output_tokens": cpt["usage"]["output_tokens"],
            "api_calls": cpt["usage"]["api_calls"],
            "subagent_calls": cpt["usage"]["subagent_calls"],
        }

    all_z_final_valid = [c["score"] for c in z_final_changes if c["score"].get("valid")] + (
        [z_workspaces["final"]] if z_workspaces["final"].get("valid") else []
    )
    best_z_final = min(all_z_final_valid, key=lambda x: x["cycles"]) if all_z_final_valid else z_workspaces["final"]

    scored_arms["z"] = {
        "handles": w2["handles"],
        "at_15m_buzzer_final": z_workspaces["final"],
        "best_valid_final_within_15m": best_z_final,
        "member_workspaces_at_15m": {zk: z_workspaces[zk] for zk in ("z1", "z2", "z3")},
        "usage": w2["curves"]["z"]["900"]["usage"],
        "transcripts": {role: {"handle": info["handle"], "transcript_path": info["transcript_path"], "usage": info["usage"]} for role, info in w2["transcripts"].items()},
        "continuations_s": w2["continuations_s"],
        "curve": z_curve_summary,
    }

    # Compute Solo aggregate stats + x_best3 (METR best-of-3 non-communicating control)
    solo_cycles = [scored_arms[k]["best_valid_within_15m"]["cycles"] for k in ("x1", "x2", "x3") if scored_arms[k]["best_valid_within_15m"].get("valid")]
    solo_buzzer_cycles = [scored_arms[k]["at_15m_buzzer"]["cycles"] for k in ("x1", "x2", "x3") if scored_arms[k]["at_15m_buzzer"].get("valid")]
    solo_billable_sum = sum(scored_arms[k]["usage"]["billable_eq"] for k in ("x1", "x2", "x3"))
    solo_total_sum = sum(scored_arms[k]["usage"]["total_tokens"] for k in ("x1", "x2", "x3"))

    x_best3_curve = {}
    for pt_str in map(str, CURVE_POINTS_S):
        x_best3_curve[pt_str] = {
            "best_valid_cycles_by_t": min(scored_arms[k]["curve"][pt_str]["best_valid_cycles_by_t"] for k in ("x1", "x2", "x3")),
            "billable_eq_tokens": sum(scored_arms[k]["curve"][pt_str]["billable_eq_tokens"] for k in ("x1", "x2", "x3")),
            "total_tokens": sum(scored_arms[k]["curve"][pt_str]["total_tokens"] for k in ("x1", "x2", "x3")),
            "output_tokens": sum(scored_arms[k]["curve"][pt_str]["output_tokens"] for k in ("x1", "x2", "x3")),
        }

    summary = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "benchmark": {
            "name": "Anthropic Original Performance Engineering Take-Home (Stage 2 Hard Benchmark)",
            "repo": "https://github.com/anthropics/original_performance_takehome",
            "pinnedCommit": "5452f74bd977807ac2e74f3d29432b9df6f25197",
            "baselineCycles": 147734,
            "wallClockLimitSeconds": WALL_LIMIT_S,
            "model": MODEL,
            "effort": EFFORT,
            "licenseCompliance": "No candidate perf_takehome.py code stored in repository; only SHA-256 digests, cycle counts, thresholds, and token/time telemetry.",
        },
        "wave1_window_utc": {"start": w1["t0_utc"], "end": w1["t_end_utc"]},
        "wave2_window_utc": {"start": w2["t0_utc"], "end": w2["t_end_utc"]},
        "arms": scored_arms,
        "aggregates": {
            "x_solo_3runs": {
                "runs_best_valid_cycles": solo_cycles,
                "runs_at_buzzer_cycles": solo_buzzer_cycles,
                "mean_cycles": round(sum(solo_cycles) / len(solo_cycles), 1) if solo_cycles else None,
                "median_cycles": sorted(solo_cycles)[len(solo_cycles) // 2] if solo_cycles else None,
                "min_cycles_x_best3": min(solo_cycles) if solo_cycles else None,
                "max_cycles": max(solo_cycles) if solo_cycles else None,
                "mean_billable_eq_tokens": round(solo_billable_sum / 3),
                "mean_total_tokens": round(solo_total_sum / 3),
            },
            "x_best3_control": {
                "best_valid_cycles": min(solo_cycles) if solo_cycles else None,
                "combined_billable_eq_tokens": solo_billable_sum,
                "combined_total_tokens": solo_total_sum,
                "curve": x_best3_curve,
            },
        },
    }
    RESULTS_JSON.write_text(json.dumps(summary, indent=2) + "\n")
    log(f"Wrote scored summary to {RESULTS_JSON}!")
    return summary


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--score-only", action="store_true", help="Re-score existing RAW_META_JSON without re-running arms")
    args = ap.parse_args()

    if args.score_only:
        meta = json.loads(RAW_META_JSON.read_text())
        score_all(meta)
        return

    ensure_oracle_baseline()
    STAGE_ROOT.mkdir(parents=True, exist_ok=True)
    # Clean any stale s2bench birds before starting
    hcom(["kill", f"tag:{TAG}"], timeout=20)

    w1 = run_wave1()
    RAW_META_JSON.write_text(json.dumps({"wave1": w1}, indent=2))

    w2 = run_wave2()
    meta = {"wave1": w1, "wave2": w2}
    RAW_META_JSON.write_text(json.dumps(meta, indent=2))

    score_all(meta)
    log("=== STAGE 2 BENCHMARK RUN COMPLETE ===")


if __name__ == "__main__":
    main()
