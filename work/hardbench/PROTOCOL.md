# Stage 2 Hard Benchmark Protocol (Pre-Registered Before Any Arm Starts)

Frozen: 2026-12-06. Pre-registered before spawning any arm participant.

## 1. Why Stage 2 Exists (Addressing Stage 1's Ceiling & Caveats)
In Stage 1 (`voluptuous` + `tinydb`, `349` Commit0 tests), solo `claude-opus-5-5` scored `347 / 349` (`99.43%`) in `7.6 min`, leaving only `0.57%` of headroom on reference tests. Stage 1 also had two pilot caveats (`docs/benchmark-results.md`): Arm `z`'s lead prompt contained risk-area hints, and budgets were not compared at matched compute.

Stage 2 tests a **ceiling-free, deterministic systems optimization benchmark** where single sessions hit real local optima and where METR (Nov 2026, Appendix J) found swarms beat `best-of-k` at matched tokens when discoveries can combine:
- **Benchmark:** Anthropic's **Original Performance Engineering Take-Home** (`https://github.com/anthropics/original_performance_takehome`, pinned commit `5452f74bd977807ac2e74f3d29432b9df6f25197`).
- **Metric:** Deterministic simulated VLIW hardware clock cycles (`CYCLES`, lower is better; baseline `147,734` cycles, CPU-load independent) + `SpeedTests` thresholds passed (`/8`: `<147734`, `<18532`, `<2164` Opus 4 many hrs, `<1790` Opus 4.5 casual / 2h human, `<1579` Opus 4.5 2h harness, `<1548` Sonnet 4.5 many hrs, `<1487` Opus 4.5 11.5h harness, `<1363` Opus 4.5 improved harness).
- **License & Anti-Spoiler Rule:** Candidate `perf_takehome.py` files live strictly in `/private/tmp/starling-stage2-perf/` and are **never** committed, pushed, or quoted in repo docs or the blog post. Only `bench/score_perf_takehome.py`, verified cycle counts, SHA-256 digests, and token/time telemetry are published.

## 2. Four Controlled Arms (All Fresh `claude-opus-5-5` `high`-Effort Sessions)
Zero prior-context rule: none of `@muse`, `@gona`, `@rafa`, `@lozi`, or `@nano` may run in any arm. Every arm uses freshly spawned `claude-opus-5-5` (`high` effort) sessions on clean `.git`-stripped copies of commit `5452f74`.

| Arm | Sessions | Setup | Purpose |
|---|---:|---|---|
| **`x` (Solo — 3 independent runs: `x1`, `x2`, `x3`)** | `3 × 1` isolated solo sessions | Native `Agent`/`Task` subagents disabled (`--disallowedTools Agent,Task`), `0` peer messages. `x1` is the primary single-solo run; `(x1, x2, x3)` gives the **3-run solo mean, median, and range**. | Single-agent baseline + run-to-run variance |
| **`x_best3` (`best-of-3` Independent Solo)** | Same `3` isolated solo sessions (`min(x1, x2, x3)`) | Best valid cycle count across the 3 non-communicating solo sessions (`3×` solo compute). | **METR's exact `best-of-k` non-communicating control** at matched 3-worker parallelism |
| **`y` (1 Agent + Native Subagents)** | `1` outer session + native `Agent`/`Task` subagents allowed | Hub-and-spoke subagent delegation allowed; no peer-to-peer board or outside judge. | Tree / subagent baseline |
| **`z` (Starling Swarm — 3 peer workers + outside judge)** | `3` peer workers (`z1`, `z2`, `z3`) + `1` contributor-disjoint judge (`zjudge`) | Identical zero-hint task prompt. Workers explore distinct optimization ideas in `arm-z1..z3` (`0–4 min`), share verified cycle breakthroughs & combine compatible optimizations into `arm-z-final/perf_takehome.py` (`4–12.5 min`), and `zjudge` checks correctness & tamper-freedom (`12.5–15 min`). | Phased peer collaboration + integration |

## 3. Identical Zero-Hint Task Prompt & Curves
Every worker receives the **exact same task specification** (zero domain hints, zero algorithmic suggestions from the lead):
> Optimize `KernelBuilder.build_kernel` in `perf_takehome.py` in your working directory to achieve the lowest valid simulated cycle count (`CYCLES`) within 15 minutes while passing `python3 tests/submission_tests.py` (`CorrectnessTests` must pass; `SpeedTests` fail only for thresholds you haven't beaten yet). Do NOT modify `problem.py` or anything in `tests/` — the external scorer copies only `perf_takehome.py` into a clean reference checkout and tests 16 fresh random seeds. Keep `perf_takehome.py` in a valid, runnable state throughout so periodic snapshots score cleanly.

**Time & Token Curves (Fixing Stage 1's Unequal-Budget Caveat):**
A background recorder snapshots every arm's `perf_takehome.py` every **3 minutes** (`t = 3, 6, 9, 12, 15 min`) and records cumulative tokens (`billable_eq = input + cache_write + output`, `total`, `generated`) from each session's JSONL transcript (`bridge/token-usage.mjs`). Scoring every snapshot afterwards produces:
1. **Equal-wall-clock comparison** at `t = 15 min` (and across `3, 6, 9, 12, 15 min`), AND
2. **Equal-token comparison** (`z` vs `x_best3` at matched 3-session token spend, and each arm interpolated at Solo's final token spend!).

## 4. Independent Zero-Arm Audit + Counterfactual
`@nano` (participated in zero arms) audits all raw transcripts, snapshot hashes, zero workspace/static tampering (`bench/score_perf_takehome.py`), exact cycle counts, and token curves, plus a blinded planted-wrong-number counterfactual check (`VERDICT: ACCEPT`).
