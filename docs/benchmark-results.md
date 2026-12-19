# Benchmark Results (Stage 0, 1 and 2): Solo vs. Agent + Subagents vs. Starling Swarm

Date: 2026-12-06. Plan: [benchmark-plan.md](benchmark-plan.md).

| Stage | Task | Oracle | Verifier | Raw JSON |
|---|---|---|---|---|
| 0–1 | Commit0 `lite` libraries | [score_commit0.py](../bench/score_commit0.py) | [verify_stage1.py](../bench/verify_stage1.py) | [benchmark-stage1-results.json](benchmark-stage1-results.json) |
| 2 | Anthropic's performance take-home | [score_perf_takehome.py](../bench/score_perf_takehome.py) | [verify_stage2.py](../bench/verify_stage2.py) | [benchmark-stage2-results.json](benchmark-stage2-results.json) |

We promised in [benchmark-plan.md](benchmark-plan.md) to publish whatever came out, including where a swarm costs more for little or no gain. Here are the exact results of all three stages.

**In short**

- **Stage 1 (two small Python libraries, 349 tests):** a solo agent scored 347, an agent with subagents 349, and a Starling swarm 349. The swarm cost 3.9× the solo agent's tokens. The task was too easy to separate the arms.
- **Stage 2 (a performance task with no ceiling; lower is better):** three solo runs stopped at 1,304–1,329 cycles. An agent with two subagents reached 1,124 and a Starling swarm reached 1,131. Both beat the best of three solo runs by about 13%. The 7-cycle gap between them is inside the solo runs' own 25-cycle spread, and the subagent arm used 42% fewer tokens.
- **What that means:** working on several independent lines and then combining them beat one agent working alone. On a single file with a complete built-in test, one tool's own subagents got that gain more cheaply than a swarm.

## 1. Stage 0 — Commit0 Oracle Sanity Check (Zero Model Spend)

Fixed two environment issues in [score_commit0.py](../bench/score_commit0.py) (`pytest>=8,<9` to avoid a `pytest 9.x` `NodeId._str_cache` JUnit XML error, and `PYTHONPATH` fallback when an incomplete `base` checkout fails `pip install -e .`), then verified four [Commit0 `lite`](https://github.com/commit-0/commit0) libraries:

| Library | Reference test cases | `base` passed (`score`) | `reference` passed (`score`) |
|---|---:|---:|---:|
| `wcwidth` | 38 | 1 (`0.0263`) | 38 (`1.0000`) |
| `voluptuous` | 148 | 0 (`0.0000`) | 148 (`1.0000`) |
| `cachetools` | 215 | 153 (`0.7116`) | 215 (`1.0000`) |
| `tinydb` | 201 | 0 (`0.0000`) | 201 (`1.0000`) |

## 2. Stage 1 — Controlled 3-Arm Pilot (`voluptuous` + `tinydb`, 349 Reference Tests)

### Protocol, anti-cheating controls, and pilot departures from the planned full protocol
- **Libraries:** `voluptuous` (`148` reference tests, `0 / 148` at `base`) and `tinydb` (`201` reference tests, `0 / 201` at `base`) — **349 reference test cases per arm** (`0.0%` baseline).
- **Withheld test directories (`0` workspace leaks):** Each arm worked in an isolated copy of `base_commit` with `.git`, `spec.pdf.bz2`, and the upstream test directories (`voluptuous/tests` and `tests/`) removed from the workspace so agents implemented from module stubs, docstrings, `README*`, `CHANGELOG*`, and `docs/*.rst` and wrote their own checks. Both libraries are public open-source packages, so "held out" means withheld from the workspace folders (not unseen during model pretraining). [verify_stage1.py](../bench/verify_stage1.py) verified `leaks = 0` across all outer and subagent JSONL transcripts (`0` subagents in Arm `x`; `2` parallel native Opus subagents in Arm `y`).
- **Pilot departures from the plan's full container protocol:** Stage 1 is the un-capped sizing pilot (`1` run per library per arm, no preregistration commit SHA pinned before the pilot, local workspace isolation rather than offline Docker containers, and `tests/` + `spec.pdf.bz2` withheld rather than left in-tree). Arm `z` was orchestrated by an Antigravity lead (`@orion`) with one decoupled Gemini Pro (`explore-gemini-pro.md`, `342` words) pass during `Explore`, one Claude Code `claude-opus-5-5` builder (`@moku`) during `Prove`, and a separate `claude-opus-5-5` (`high` effort) judge (`@armzjudge`) during `Judge`.

### Commit0 oracle results (`349` withheld reference tests)

| Arm | Setup | `voluptuous` (`148`) | `tinydb` (`201`) | Combined (`349`) | Billable-eq tokens (`input + cache_write + output`) | Total tokens incl. cache reads | Active task wall-clock (`dispatch → done`) |
|---|---|---:|---:|---:|---:|---:|---:|
| **x: Solo agent** | 1 `claude-opus-5-5` session, `0` subagents | `146 / 148` (`98.65%`) | `201 / 201` (`100.0%`) | **`347 / 349` (`99.43%`)** | `172,642` | `1,972,764` | `7.6 min` (`458.8s`) |
| **y: Agent + subagents** | 1 `claude-opus-5-5` session + `2` parallel native Opus subagents | `148 / 148` (`100.0%`) | `201 / 201` (`100.0%`) | **`349 / 349` (`100.0%`)** | `437,811` (`2.5×`) | `4,318,660` (`2.2×`) | `9.9 min` (`591.3s`, `1.3×`) |
| **z: Starling AMS swarm** | `Explore` (Opus 5.5 + Gemini Pro) → `Prove` (Opus 5.5) → Outside judge (Opus 5.5 `high`, 2 reject-fix rounds) | `148 / 148` (`100.0%`) | `201 / 201` (`100.0%`) | **`349 / 349` (`100.0%`)** | `671,787` (`3.9×`, Claude birds only) | `11,252,373` (`5.7×`, Claude birds only) | `32.6 min` (`1,955.4s`, `4.3×`) |

*(Arm `x`'s two missed `voluptuous` reference tests were `test_key1` and `test_key2` — callable key-validator error reporting from `CHANGELOG` `#479`, the same contract tested in row 3 below.)*

### What the Extra Swarm Review Tokens Bought (and What They Did Not)

1. **Where Solo and Native Subagents win (cost and speed near ceiling):**
   On upstream unit tests of clean ~2-kloc Python libraries, `claude-opus-5-5` is already near saturation (`99.43%` solo, `100.0%` with 2 native subagents). Arm `z` tied Arm `y` at `349 / 349` (`100.0%`) while spending **3.9× the billable-equivalent tokens (5.7× total tokens incl. cache reads) and 4.3× the active wall-clock** of Solo (`1.5×` billable-equivalent tokens, `2.6×` total tokens, and `3.3×` wall-clock vs. Agent + Subagents). For straightforward implementation where standard unit tests cover the contract, a solo session or native subagents are cheaper and faster.

2. **Where Arm `z`'s judge caught documented query-cache & validator bugs — including four present in upstream `reference_commit` itself:**
   Without workspace access to the withheld test suites, Arm `z`'s judge (`@armzjudge`) wrote counterfactual probes from `tinydb/docs/usage.rst`, `CHANGELOG*`, and docstrings, rejecting Arm `z` twice (`#27320`, `#27410`) before accepting (`#27441`). Evaluating those **5 documented contracts** post-hoc across all three locked arms **and** the upstream Commit0 `reference_commit` libraries:

   | Documented in-tree contract | Upstream `reference_commit` | **x: Solo** | **y: Agent + subagents** | **z: Starling AMS swarm** |
   |---|:---:|:---:|:---:|:---:|
   | 1. `tinydb`: `Query().a.fragment(d)` vs `Query().b.fragment(d)` with default `LRUCache` (`docs/usage.rst`) | Fail *(returns `a`'s rows for `b`)* | Fail *(returns `a`'s rows for `b`)* | Fail *(returns `a`'s rows for `b`)* | **Pass** |
   | 2. `tinydb`: `where('name').matches('john', flags=re.IGNORECASE)` after case-sensitive miss (`docs/usage.rst`, v3.10) | Fail *(returns cached `[]`)* | Fail *(returns cached `[]`)* | Fail *(returns cached `[]`)* | **Pass** |
   | 3. `voluptuous`: custom `Invalid` message surfaced from callable dict-key validator (`CHANGELOG` #479; covered by `test_key1`/`test_key2`) | **Pass** | Fail *(already counted in `146 / 148`)* | **Pass** | **Pass** |
   | 4. `voluptuous`: `Coerce(lambda v: int(v))` non-class callable raises `Invalid`, not `TypeError` (`CHANGELOG` #488) | Fail *(`TypeError`)* | Fail *(`TypeError`)* | Fail *(`TypeError`)* | **Pass** |
   | 5. `voluptuous`: `Remove(Match('^x_'))` non-matching key treated as extra per `Remove` docstring | Fail *(raises `MatchInvalid`)* | **Pass** | Fail *(raises `MatchInvalid`)* | **Pass** |
   | **Documented probes passed** *(post-hoc; surfaced by Arm `z`'s judge)* | **`1 / 5` (`20%`)** | **`1 / 5` (`20%`)** | **`1 / 5` (`20%`)** | **`5 / 5` (`100%`)** |

   **Disclosures and methodological caveats on this table:**
   - **Post-hoc & upstream comparison:** These 5 probes were surfaced during Arm `z`'s review loop, not pre-registered before the run, and **upstream `tinydb` v4.8.0 / `voluptuous` v0.15.2 themselves score `1 / 5`** (upstream `tinydb` hashes `('fragment', freeze(document))` without `self._path` and `('matches', path, regex)` without `flags`, causing cached `search()`/`count()` calls to return wrong rows while leaving stored data intact; Arm `y` matched upstream `1 / 5` behavior identically). Row 3 is already counted in Arm `x`'s `146 / 148` score (`test_key1`, `test_key2`).
   - **Judge & Lead involvement in Arm `z`:** `@armzjudge` did not edit `arms/arm-z` directly, but supplied concrete patch hunks in both rejection messages that `@moku` applied (`#27347`, `#27418`); probe 5 caught a regression introduced by `@armzjudge`'s own Round-1 patch (`#27410`), and its final Round-2 hunk had no second independent reader (`#27441`). In addition, Lead (`@orion`) prompts to Arm `z` (`#26601`, `#27011`) named candidate risk areas (`fragment`, `Coerce`, `Remove`, `LRUCache` hashability) that were not listed in Arm `x` or Arm `y` prompts, and Lead `@orion` + Gemini Pro (`342` output words) ran in Antigravity outside the Claude token totals. Stage 2 below gave every builder one byte-identical task specification, with a different setup paragraph per arm.

## 3. Stage 2 — Ceiling-Free Systems Optimization (Anthropic Original Performance Take-Home, 147,734 Baseline Cycles)

Stage 1 hit a ceiling: the solo agent passed 99.4% of the tests, so no arm had room to do better. Stage 2 uses a task with
no ceiling and a single number as its score.

Raw data and per-checkpoint scores: [benchmark-stage2-results.json](./benchmark-stage2-results.json).
Oracle: [score_perf_takehome.py](../bench/score_perf_takehome.py). Integrity and anti-spoiler verifier: [verify_stage2.py](../bench/verify_stage2.py).

### Protocol

- **Task:** Anthropic's [Original Performance Engineering Take-Home](https://github.com/anthropics/original_performance_takehome),
  pinned at commit `5452f74bd977807ac2e74f3d29432b9df6f25197`. An agent optimizes one function, `KernelBuilder.build_kernel` in
  `perf_takehome.py`, for a simulated machine. The unmodified starter takes `147,734` clock cycles. Lower is better. The
  upstream `SpeedTests` have 8 thresholds, the last at under `1,363` cycles.
- **Oracle:** [score_perf_takehome.py](../bench/score_perf_takehome.py) copies only the candidate `perf_takehome.py` into a clean
  reference checkout and checks it on 16 fresh random seeds plus the official `submission_tests.py`. It never calls a model.
- **Model and time:** every session was a fresh `claude-opus-5-5` at `high` effort (`178 / 178` API requests verified as Opus).
  The target was 15 minutes of wall-clock. The recorder stopped at `907.4s` (Wave 1) and `906.7s` (Wave 2). Every final file was
  last written before `900s` (the five scored files by `781s`; `z2`'s own workspace last at `897.2s`).
- **Curves:** a recorder snapshotted every arm's file at about 3, 6, 9, 12 and 15 minutes and logged the tokens spent so far.
  All snapshots were scored afterwards. That gives one comparison at equal time and one at equal tokens from the same runs,
  which Stage 1 could not do. The checkpoints were recorded slightly late: `182.1 / 370.0 / 547.8 / 723.4 / 907.4s` in Wave 1
  and `184.5 / 365.9 / 549.5 / 724.8 / 906.7s` in Wave 2.
- **Two waves on one machine:** Wave 1 ran `x1`, `x2`, `x3` and `y` together. Wave 2 ran `z`.
- **Anti-spoiler rule:** upstream asks that solutions not be published. Every candidate file and snapshot stays in
  `/private/tmp/starling-stage2-perf/` and is never committed or quoted. This page describes no optimization technique.
  [verify_stage2.py](../bench/verify_stage2.py) scans the repository for candidate files and solution snippets.

### What was identical across arms, and what was not

All 7 builder dispatches (`#29794, #29796, #29797, #29798, #31002, #31003, #31005`) ended with the same 576-character task
specification, byte for byte, with no hints. Each arm had a **different setup paragraph** in front of it:

| Arm | Setup paragraph |
|---|---|
| `x1`, `x2`, `x3` (solo) | Work alone in your own directory. `Agent`/`Task` disabled. No peer messages. |
| `y` (agent + subagents) | `Agent`/`Task` enabled, with the instruction to "spawn at least 2 subagents (using model `claude-opus-5-5` or `opus`) to explore or prototype in scratch files". That gives 3 parallel lines of work **by design**, matching `z`'s 3 builders. No peer messages. |
| `z` (Starling phased swarm) | `Agent`/`Task` disabled. Minutes 0–4: work apart, with a first measured `FINDING` by about minute 4. Minutes 4–12.5: share and combine on `#arm-z`, with `z1` as integrator for `z/final/perf_takehome.py`. Minutes 12.5–15: an outside judge, `zjudge`, that wrote no code (`#31455`). |

Sessions that went idle before the cutoff (`13.25` minutes in Wave 1, `13.5` in Wave 2) got a reminder to keep going, at most one
a minute (`x1` 4, `x2` 3, `x3` 4, `y` 3, `z1` 2, `z2` 3, `z3` 0). For `x` and `y` it read "If further valid
cycle reductions are possible ... continue iterating". For `z` it read "Continue pushing valid `CYCLES` lower ... and sharing
breakthroughs", and `z1` was also reminded after minute 4 to keep `final/` up to date.

### Operational and isolation disclosures

The audit found these. None changes a number, and all are checked against the raw transcripts.

1. **A smoke test and an aborted first Wave 2 launch.** A 7-second spawn-and-kill check (`s2smoke`) ran at `18:19:31Z`. After
   Wave 1 (`18:21–18:36Z`), the first Wave 2 launch (`18:36:24Z`) failed with `launch_blocked: screen settled but the hcom
   plugin never connected`. None of its 4 instances bound a session or created a transcript (`0` API calls, `0` tokens). The
   runner still ticked through its 15-minute loop and recorded baseline-only snapshots before killing them. `run_stage2.py`
   was patched to confirm each bird's session before starting the clock, and the real Wave 2 ran once, end to end
   (`18:58:57–19:13:57Z`). It received none of the stale messages.
2. **The `z` judge listed the Wave 1 folders.** All 7 builders had `0` cross-arm path accesses, `0` web, git or oracle-cache
   reads, and `0` MCP calls. The judge did not. At about `t+704s` it ran `find` and `shasum` from the stage root and printed
   `run_metadata.json`. It saw Wave 1 handles, snapshot hashes and token counts. It opened no Wave 1 source file and saw no
   Wave 1 cycle count, because scoring had not run. `z/final` had been last written at `651.2s` (logged by the runner at `660.9s`) at `1,131` cycles, and the judge
   wrote no code.
3. **A global note-store lookup.** Every session loaded the operator's global rules. `y` (`t+23s`), `z2` (`t+8s`) and `z3`
   (`t+8s`) each ran one `claude-note recall` on the task name following that instruction file; `zjudge` ran one about judging; `x1`–`x3` ran none. The top
   hit's snippet mentioned a note that links to public repositories for this take-home. No session opened the note or any URL.
4. **Uncounted helper calls in `y`.** `y`'s session metadata records `12,335` input and `1,323` output tokens on
   `claude-haiku-5-5` helper calls. They are not in the Opus token columns below.

Other things to know: `zjudge` started at about `t+678s`, when `z1` mentioned it in `#31393`, ahead of its formal prompt at
`746.7s`. Summed active turn time was `748s` (`x1`), `752s` (`x2`), `728s` (`x3`), `741s` (`y`), `835s` (`z1`), `706s` (`z2`),
`848s` (`z3`) and `181s` (`zjudge`). The task and solutions to it are public, so any arm's model may have seen them in training.

### Results at 15 minutes (16 fresh random seeds + official `submission_tests.py`)

| Arm | Setup (`claude-opus-5-5`, `high`) | Valid `CYCLES` (lower is better) | Speedup vs. `147,734` | `SpeedTests` (of 8) | Billable-eq tokens (`in + cache_write + out`) | Total tokens (incl. cache reads) | API calls (subagents) |
|---|---|---:|---:|---:|---:|---:|---:|
| **`x1`** (solo run 1) | 1 isolated session, `0` subagents | **`1,304`** | `113.29×` | `8 / 8` | `158,808` | `2,311,368` | `23` (`0`) |
| **`x2`** (solo run 2) | 1 isolated session, `0` subagents | **`1,329`** | `111.16×` | `8 / 8` | `152,768` | `2,011,928` | `20` (`0`) |
| **`x3`** (solo run 3) | 1 isolated session, `0` subagents | **`1,329`** | `111.16×` | `8 / 8` | `148,043` | `2,018,924` | `21` (`0`) |
| **`x`** (solo, mean of 3) | range `1,304–1,329` | **`1,320.7`** | `111.86×` | `8 / 8` | `153,206` per run | `2,114,073` per run | `21.3` (`0`) |
| **`x_best3`** (best of 3 solo) | `min(x1, x2, x3)`: 3 solo runs that never communicate | **`1,304`** | `113.29×` | `8 / 8` | `459,619` (sum of 3) | `6,342,220` (sum of 3) | `64` (`0`) |
| **`y`** (agent + subagents) | 1 outer session + `2` parallel native Opus subagents, `n = 1` | **`1,124`** | `131.44×` | `8 / 8` | `306,177` (`0.67×` `x_best3`) | `3,025,222` (`0.48×` `x_best3`) | `35` (`2`) |
| **`z`** (Starling phased swarm) | `3` peer builders (`z1`, `z2`, `z3`) + `1` outside judge (`zjudge`, `ACCEPT` in `#31514`), `n = 1` | **`1,131`** | `130.62×` | `8 / 8` | `528,916` (`443,685` builders + `85,231` judge) | `7,984,648` (`7,354,208` builders + `630,440` judge) | `79` (`0`) |

All 8 final workspaces, including `z1 = 1,131`, `z2 = 1,139` and `z3 = 1,148`, scored `valid: true` and correct on all 16
seeds, with no tampering found. For every arm the score at the 15-minute mark equals its best valid score within the 15 minutes.

`x_best3` is the control for "more attempts": it gives a solo agent three independent tries and keeps the best, at the cost of
all three.

### Curves: best valid `CYCLES` and cumulative billable-equivalent tokens at each checkpoint

| Checkpoint (Wave 1 / Wave 2, actual seconds) | `x` solo (`x1` / `x2` / `x3`) | `x_best3` (min of 3, tokens summed) | `y` (agent + 2 subagents) | `z` (`final/`, tokens of all 4 birds) |
|---|---|---|---|---|
| **~3 min** (`182s / 185s`) | `147,734` / `147,734` / `147,734` | `147,734` (`139,998` tok) | `147,734` (`17,864` tok) | `147,734` in `final/` (`1,416` in `z2`'s own folder; `230,167` tok) |
| **~6 min** (`370s / 366s`) | `1,345` / `1,383` / `1,382` | `1,345` (`349,247` tok) | `147,734` (subagents still prototyping; `147,941` tok) | **`1,198`** (`298,826` tok) |
| **~9 min** (`548s / 550s`) | `1,321` / `1,331` / `1,344` | `1,321` (`410,645` tok) | **`1,135`** (`272,269` tok) | **`1,140`** (`1,135` in `z1`'s own folder; `360,926` tok) |
| **~12 min** (`723s / 725s`) | `1,304` / `1,329` / `1,329` | `1,304` (`451,952` tok) | **`1,124`** (`303,865` tok) | **`1,131`** (`451,292` tok) |
| **~15 min** (`907s / 907s`) | `1,304` / `1,329` / `1,329` | `1,304` (`459,619` tok) | **`1,124`** (`306,177` tok) | **`1,131`** (`443,685` builders + `85,231` judge tok; total as in the table above) |

Two notes on reading the curve. At the ~6-minute checkpoint, `z`'s `1,198` reached `final/` between about `353s` and `366s`; `z3`
had the same result in its own folder from `309s`. At ~12 minutes, `z` and `x_best3` are `660` tokens apart (`0.15%`), which is
less than one in-flight call, so treat their token spend there as about the same.

### What Stage 2 shows

1. **Solo runs stopped in a narrow band.** `x1 = 1,304`, `x2 = 1,329`, `x3 = 1,329`: a 25-cycle range. All three passed all 8
   thresholds early (`x1` by the ~6-minute checkpoint, `x2` and `x3` by the ~9-minute one), then gained 2 to 41 cycles and stopped by about minute 11, even after 3–4 reminders that time remained. Taking the best of
   three (`1,304`, at `459,619` tokens) did not get below `1,300`.
2. **Several independent lines of work, then combining them, got well below that band.** `y` (`1,124`) and `z` (`1,131`) are
   `180` and `173` cycles below `x_best3`, which is 13.8% and 13.3% lower. More attempts alone did not do this; the best of
   three solo runs did not come close.
3. **The swarm got there early and at about the same tokens as the three solo runs.** By the ~6-minute checkpoint `z` had
   `1,198` in `final/` at `298,826` tokens: `106` cycles better than `x_best3`'s final `1,304`, for 35% fewer tokens. At ~12
   minutes it had `1,131` at about the same tokens as `x_best3` (`451,292` against `451,952`). Its builders finished at
   `443,685`, against `x_best3`'s `459,619`.
4. **Discoveries moved between the swarm's builders.** In the first 4 minutes the three builders produced three different
   designs (`1,467`, `1,416` and `1,588 → 1,359` cycles). One then reached `1,198 → 1,179`. Another warned that one approach
   risked timing out the external scorer (`#31244`). The integrator combined compatible improvements from all three, and
   `final/` only ever went down: `147,734 → 1,416 → 1,198 → 1,140 → 1,135 → 1,131`. The outside judge then checked the official
   tests and 12 fresh seeds and accepted (`#31514`). The journal for this is `#31094 → #31393 → #31514`.
5. **`y` and `z` are a tie, and `y` was cheaper.** Each was run once. Their 7-cycle gap (`0.6%`) is well inside the 25-cycle
   spread of the three solo runs, so one run each does not establish an order. `y` spent **42% fewer** billable-equivalent
   tokens (`306,177` against `z`'s total with its judge), because it had no peer-room coordination and no separate judge.
6. **The judge cost `85,231` tokens here and changed no cycle count.** It found nothing to reject. On this task the built-in
   test is complete and deterministic, so an outside judge had nothing to add.

Limits: one machine, one model, three solo runs and one run each for `y` and `z`. `y` was told to use subagents; it did not
choose to. The setup paragraphs differ by arm, so this compares three ways of organizing the work, not one prompt in three
tools.

## 4. Reading the Stages Together: When Subagents Are Enough

- **If one agent can already do the task, use one agent.** Stage 1: 99.4% solo, at about a quarter of the swarm's tokens.
- **If the task rewards trying different approaches, parallel lines plus a combiner help.** Stage 2: about 13% better than the
  best of three solo runs. `y` did it for 33% fewer tokens than those three runs; `z`'s builders used about the same, and `z`
  with its judge used 15% more.
- **If the work is one file, in one vendor's tool, with a complete automatic test, native subagents are the cheaper way to get
  that.** Stage 2: `y` tied `z` for 42% fewer tokens.
- **A swarm with an outside judge earns its extra cost when the tests are incomplete, or when the work spans tools.** Native
  subagents live inside one session of one vendor's tool and report only to their parent. In Stage 1 the swarm's judge probed
  five documented behaviours, four of which the reference tests do not cover: `z` passed `5 / 5` and `y` passed `1 / 5`. That result
  carries the caveats in §2: the probes were found after the fact, the Stage 1 judge supplied patch hunks that the builder
  applied, and upstream `tinydb` v4.8.0 and `voluptuous` v0.15.2 themselves pass `1 / 5`.

Neither stage is the equal-budget, three-runs-per-task comparison the [plan](benchmark-plan.md) describes. Both are small.

## 5. Reproducing the Oracles, JSON Integrity & Counterfactual Checks

```bash
# Stage 0–1
python3 bench/score_commit0.py voluptuous --commit reference
python3 bench/score_commit0.py tinydb --commit reference
python3 bench/verify_stage1.py --counterfactual

# Stage 2 (-B keeps Python from writing __pycache__ into the repository)
python3 -B bench/score_perf_takehome.py --baseline      # the unmodified starter: 147,734 cycles
python3 -B bench/verify_stage2.py --counterfactual      # recounts tokens from transcripts, checks headline figures, scans for spoilers
```

`verify_stage2.py` needs the run's transcripts and the workspaces in `/private/tmp/starling-stage2-perf/`. Where the workspaces
have been cleaned up, it falls back to pinned file hashes and their verified cycle counts.

## 6. Timed Codex comparisons and a review diagnostic

**Native Codex won the December 10 circuit run by one strict checkpoint.** Starling and native Codex both failed the WideSWE Actions task. The December 12 diagnostic shows which circuit mistakes another review could catch with extra time. A new matched trial is needed to measure the effect under the original limit.

### Original paired runs, December 10, 2026

The circuit run used SlopCodeBench `circuit_eval`, dataset `5d067d6c497180081949cb9c0dc4502c9d750b1b`, fixtures `ba1f7fec544dae4ff274d2447d9b65aebfbc5196`, and Starling `cfd6a08`. Both arms used GPT-6.2 Sol high, one lead, two workers and 240 seconds per checkpoint. Strict means every current and earlier test passed on the saved snapshot. Native passed 4/8 in 1,594 seconds of work, Starling 3/8 in 1,708 seconds. Recorded work includes early finishes. A failed dispatch before the fourth Starling checkpoint was checked for non-delivery and the team received a fresh timebox. The two arms shared a host.

In the WideSWE Docker Actions pilot at release `1ed82442bfde7d7ca25d3fab69e074d318c2b783`, the same model and team sizes had 600 seconds. Starling finished in 406 seconds and native Codex in 524. Both passed 2/28 required changes and preserved 170/215 passing tests. An adapted harness had reported 46/46 checks for a Starling consumer. The unchanged callers needed their own check.

### Saved submission diagnostic, December 12, 2026

| Circuit checkpoint | Matched native | Matched Starling | Starling with extra review |
|---|---:|---:|---:|
| 1–3 | All passed | All passed | Original results retained |
| 4 | 430/430 | 429/430 | 430/430 |
| 5 | 456/457 | 455/457 | 457/457 |
| 6 | 507/508 | 505/508 | 507/508 |
| 7 | 528/529 | 526/529 | 528/529 |
| 8 | 563/566 | 561/566 | 565/566 |

The analyst had seen the failures and selected each checkpoint that introduced a new failure family (4, 5, 6, 8). Four fresh Codex reviewers received separate copies of the corresponding original submission, its public requirements through that stage and the new verification brief. They used the [pairwise input generator](guides/terminal.md#check-combinations-of-inputs) plus independently written probes. Their instructions excluded grading data, earlier answers and other runs. The separation relied on fresh contexts and instructions on a shared machine.

Each reviewer then repaired its own findings on a copy without receiving grader feedback. The fixes were carried forward across refactors. The original frozen scorer reproduced 429/430 on the untouched fourth snapshot before scoring repaired copies. The result rose to 5/8 strict with additional work. One cross-format statistics mismatch remained through the last three checkpoints. The diagnostic cannot isolate the effect of the generator, briefing, model, or additional time.

For the next comparison, freeze the starting revision and an unseen problem before assigning either arm. Match model, tools, concurrency, review access and time limits. Start the clock before dispatch. Count timeouts and delivery failures. Score the submitted bytes at the deadline, and keep any later repairs separate. Compare strict passes first, then regressions, time and uncached token use.

The [diagnostic record](benchmark-circuit-diagnostic.json) lists the original and repaired snapshot hashes, scorer hash and results. A separate transport fixture simulated a denied loopback connection with a fake mailbox. The old CLI recorded no sends in 16 attempts. The updated CLI sent each assignment once and reduced roster reads from 80 to 16. Historical logs captured only `fetch failed`, so the underlying network error remains unknown.

We also replayed 58 journal messages across two circuit threads and one WideSWE thread, using reconstructed worker availability. At the three selected incidents, the previous scheduler proposed a contributor three times. The updated scheduler proposed none and kept the original integrator on all three cards. A contributor’s verdict on one component left the combined WideSWE card open. These are regression checks on known incidents.

## 7. Phase 2 Frontier Trials (December 19, 2026): Blind Council (E1), Nelson Tapering (E2), and Discovery Topology (E3)

Three preregistered experiments tested Paradigm's *Swarm Scaling Laws* (`nanoclimb`, Nelson tapering + clean-artifact amnesia) and *Agentic Group Evolution* (`arXiv:2612.00750`) against Starling's new relay and epistemic-library primitives. Initial protocols were committed before live arms ran (`2be3e49`, `83af356`); all post-freeze operational departures (Codex weekly quota cap, E3's 240s call cap, and E3's withheld-test overlay fix in `c9e8c03`) are disclosed below.

### E1 — Blind Council Benchmark (`bench/council/`, 42 Real Commits & Planted Defects)

Raw receipt: [bench/council/results-2026-12-19.json](../bench/council/results-2026-12-19.json) (per-patch cost, timing, and clean-reject transcript breakdown are aggregated from the local `bench/council/runs/` transcripts, which stay outside git).

| Arm | Plants caught (all 28) | Plants caught (test 14) | Shipped "clean" rejected (of 14) | Equiv cost (USD) | Mean wall-clock / patch |
|---|---:|---:|---:|---:|---:|
| `verify` (`./starling verify` alone) | `18 / 28` (`64%`) | `6 / 14` (`43%`) | `3 / 14` | `\$0.00` | — |
| `named-claude` (Opus 5.5, author named) | **`28 / 28` (`100%`)** | **`14 / 14` (`100%`)** | `10 / 14` (`9` lenient) | `\$30.86` | `59.6s` |
| **`blind-claude` (Opus 5.5, blind)** | **`28 / 28` (`100%`)** | **`14 / 14` (`100%`)** | **`8 / 14`** *(7 real defects + 1 timeout)* | **`\$27.40`** | `77.8s` |

- **Takeaway:** A single blind Opus 5.5 judge beats automated tests alone by **+36 percentage points** (+57 pp on test split) and beats a named Opus 5.5 judge on both clean rejections (`8` vs `10`) and cost (`-11%`). Because `blind-claude` already reached 100% recall, an unanimous second judge cannot improve recall on this cohort. `codex` hit its weekly subscription cap (resets Dec 21) on `blind-codex`.

### E2 — Nelson Tapering & Cross-Model Clean-Reset Relays (Anthropic VLIW Take-Home, 8 Legs / Arm)

Protocol: `bench/relay-vliw/PROTOCOL.md` (`2be3e49`). Raw receipt: [bench/relay-vliw/results.json](../bench/relay-vliw/results.json). Anti-spoiler verified (zero candidate code committed).

| Arm | Schedule (8 legs) | Model(s) | Final Valid `CYCLES` | Speedup vs `147,734` | Wall-Clock | Wave Trajectory |
|---|---|---|---:|---:|---:|---|
| `arm-a-solo` | `[1×8]` | Opus 5.5 | `1,020` | `144.84×` | `48.4 min` | `147734 → 1125 → 1020 → 1020 → 1020 → 1020 → 1020 → 1020` |
| `arm-b-const4` | `[4, 4]` | Opus 5.5 | `1,024` | `144.27×` | `13.6 min` | `147734 → 1024` |
| **`arm-c-taper`** | **`[4, 2, 1, 1]`** | **Opus 5.5** | **`964`** | **`153.25×`** | **`24.5 min`** | **`1062 → 964 → 964 → 964`** |
| `arm-d-cross` | `[4, 2, 1, 1]` | Opus 5.5 + Sonnet | `1,024` | `144.27×` | `24.3 min` | `1043 (Opus) → 1027 (Opus) → 1024 (Sonnet) → 1024` |

- **Nelson tapering ($n = 1$ per arm, not falsified):** At equal 8-leg budget, `[4, 2, 1, 1]` reached **`964` cycles**, beating solo relay (`1,020`) by **5.5% in half the wall-clock**, constant-width `K=4` (`1,024`) by **5.9%**, and Stage 2's best (`1,124`) by **14.2%**.
- **Caveats & disclosures:** Each arm ran once (`n = 1`); `arm-b-const4` and `arm-c-taper` share an identical unhinted Wave 1 (4 Opus legs), yet `arm-b-const4` got `0/4` valid improvements on Wave 1 while `arm-c-taper` got `1/4`, so single-run variance can contribute to the `964` vs `1,024` gap. All 32 legs hit the 360s hard wall-clock cap (leaving CLI JSON `usage: null`), so token-matched curves require multi-seed repeats with mid-leg checkpointing.
- **Weaker same-family mixing:** With `codex` on weekly quota cap, `arm-d-cross` substituted Sonnet for half the slots (`--cross-provider claude-sonnet`), yielding one cross-tier win on Wave 3 (`1,027 → 1,024`) but trailing pure Opus 5.5 tapering (`1,024` vs `964`). True cross-family Opus 5.5 ↔ GPT-6.2 Sol remains open once Codex quota resets.

### E3 — Discovery Communication Topology (`parsel` + `simpy`, 345 Withheld Reference Tests, 6 Calls / Arm)

Protocol: `bench/discovery-topology/PROTOCOL.md` (`83af356`). Raw receipt: [bench/discovery-topology/results.json](../bench/discovery-topology/results.json).

- **Protocol departures (disclosed):** (1) Calls ran with a **240s** cap rather than the 300s cap written in `PROTOCOL.md` (`--call-sec 240`), which directly affected `arm-3-epistemic` on `simpy` where both edit calls timed out; (2) `c9e8c03` patched `scoreAttempt` after the initial freeze to overlay withheld `tests/` onto a clean reference checkout and set `SETUPTOOLS_SCM_PRETEND_VERSION`; (3) `claude-sonnet` replaced `codex` as the second blind panel judge due to Codex's weekly quota cap; (4) `vettedLibrary()` capped output at `max: 40` (retaining the latest 40 findings).

| Arm | Call Allocation (6 calls, 240s cap) | `parsel` (`205`, base `0`) | `simpy` (`140`, base `83`) | Combined (`345`) | Sum Call Time |
|---|---|---:|---:|---:|---:|
| `arm-1-amnesia` | 6 code-only edit legs (Opus 5.5) | `205 / 205` (`100.0%`) | `137 / 140` (`97.9%`) | `342 / 345` (`99.1%`) | `2,512s` |
| **`arm-2-raw-chat`** | **6 peer-chat edit legs (Opus 5.5)** | **`205 / 205` (`100.0%`)** | **`139 / 140` (`99.3%`)** | **`344 / 345` (`99.7%`)** | `2,513s` |
| `arm-3-epistemic` | 2 read-only explore + 1 build + 2 blind judges (Opus + Sonnet) + 1 repair (2 edit legs) | `203 / 205` (`99.0%`) | `83 / 140` (`59.3%`) | `286 / 345` (`82.9%`) | `2,017s` |

- **Falsification & design lesson:** `arm-3-epistemic` hit the `max: 40` vetted-findings cap and excluded `11` guesses per library, but under a strict 6-call / 240s-per-call cap, spending 4 of 6 calls on read-only explore + panel review left only 2 edit calls — causing `simpy` to time out before completing its multi-file implementation (`83/140`, unchanged from base). Epistemic gating and blind judges must **augment** a sufficient builder budget (as in E1), never cannibalize it.
