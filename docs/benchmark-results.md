# Stage 0 & Stage 1 Benchmark Results: Solo vs. Agent + Subagents vs. Starling Swarm

Date: 2026-12-06. Pre-registered plan: [benchmark-plan.md](benchmark-plan.md). Oracle: [score_commit0.py](../bench/score_commit0.py). Stage 1 auditor & counterfactual checker: [verify_stage1.py](../bench/verify_stage1.py). Raw summary JSON: [benchmark-stage1-results.json](benchmark-stage1-results.json).

We promised in [benchmark-plan.md](benchmark-plan.md) to publish whatever came out, including where a swarm costs more for little or no gain on standard unit tests. Here are the exact Stage 0 and Stage 1 results.

## 1. Stage 0 — Commit0 Oracle Sanity Check (Zero Model Spend)

Fixed two environment issues in [score_commit0.py](../bench/score_commit0.py) (`pytest>=8,<9` to avoid a `pytest 9.x` `NodeId._str_cache` JUnit XML error, and `PYTHONPATH` fallback when an incomplete `base` checkout fails `pip install -e .`), then verified four [Commit0 `lite`](https://github.com/commit-0/commit0) libraries:

| Library | Reference test cases | `base` passed (`score`) | `reference` passed (`score`) |
|---|---:|---:|---:|
| `wcwidth` | 38 | 1 (`0.0263`) | 38 (`1.0000`) |
| `voluptuous` | 148 | 0 (`0.0000`) | 148 (`1.0000`) |
| `cachetools` | 215 | 153 (`0.7116`) | 215 (`1.0000`) |
| `tinydb` | 201 | 0 (`0.0000`) | 201 (`1.0000`) |

## 2. Stage 1 — Controlled 3-Arm Pilot (`voluptuous` + `tinydb`, 349 Reference Tests)

### Protocol, anti-cheating controls, and pilot departures from Stage 2
- **Libraries:** `voluptuous` (`148` reference tests, `0 / 148` at `base`) and `tinydb` (`201` reference tests, `0 / 201` at `base`) — **349 reference test cases per arm** (`0.0%` baseline).
- **Withheld test directories (`0` workspace leaks):** Each arm worked in an isolated copy of `base_commit` with `.git`, `spec.pdf.bz2`, and the upstream test directories (`voluptuous/tests` and `tests/`) removed from the workspace so agents implemented from module stubs, docstrings, `README*`, `CHANGELOG*`, and `docs/*.rst` and wrote their own checks. Both libraries are public open-source packages, so "held out" means withheld from the workspace folders (not unseen during model pretraining). [verify_stage1.py](../bench/verify_stage1.py) verified `leaks = 0` across all outer and subagent JSONL transcripts (`0` subagents in Arm `x`; `2` parallel native Opus subagents in Arm `y`).
- **Pilot departures from Stage 2's full container protocol:** Stage 1 is the un-capped sizing pilot (`1` run per library per arm, no preregistration commit SHA pinned before the pilot, local workspace isolation rather than offline Docker containers, and `tests/` + `spec.pdf.bz2` withheld rather than left in-tree). Arm `z` was orchestrated by an Antigravity lead (`@orion`) with one decoupled Gemini Pro (`explore-gemini-pro.md`, `342` words) pass during `Explore`, one Claude Code `claude-opus-5-5` builder (`@moku`) during `Prove`, and a separate `claude-opus-5-5` (`high` effort) judge (`@armzjudge`) during `Judge`.

### Commit0 oracle results (`349` withheld reference tests)

| Arm | Setup | `voluptuous` (`148`) | `tinydb` (`201`) | Combined (`349`) | Billable-eq tokens (`input + cache_write + output`) | Total tokens incl. cache reads | Active task wall-clock (`dispatch → done`) |
|---|---|---:|---:|---:|---:|---:|---:|
| **x: Solo agent** | 1 `claude-opus-5-5` session, `0` subagents | `146 / 148` (`98.65%`) | `201 / 201` (`100.0%`) | **`347 / 349` (`99.43%`)** | `172,642` | `1,972,764` | `7.6 min` (`458.8s`) |
| **y: Agent + subagents** | 1 `claude-opus-5-5` session + `2` parallel native Opus subagents | `148 / 148` (`100.0%`) | `201 / 201` (`100.0%`) | **`349 / 349` (`100.0%`)** | `437,811` (`2.5×`) | `4,318,660` (`2.2×`) | `9.9 min` (`591.3s`, `1.3×`) |
| **z: Starling AMS swarm** | `Explore` (Opus 5.5 + Gemini Pro) → `Prove` (Opus 5.5) → Outside judge (Opus 5.5 `high`, 2 reject-fix rounds) | `148 / 148` (`100.0%`) | `201 / 201` (`100.0%`) | **`349 / 349` (`100.0%`)** | `671,787` (`3.9×`, Claude birds only) | `11,252,373` (`5.7×`, Claude birds only) | `32.6 min` (`1,955.4s`, `4.3×`) |

*(Arm `x`'s two missed `voluptuous` reference tests were `test_key1` and `test_key2` — callable key-validator error reporting from `CHANGELOG` `#479`, the same contract tested in row 3 below.)*

## 3. What the Extra Swarm Review Tokens Bought (and What They Did Not)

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
   - **Judge & Lead involvement in Arm `z`:** `@armzjudge` did not edit `arms/arm-z` directly, but supplied concrete patch hunks in both rejection messages that `@moku` applied (`#27347`, `#27418`); probe 5 caught a regression introduced by `@armzjudge`'s own Round-1 patch (`#27410`), and its final Round-2 hunk had no second independent reader (`#27441`). In addition, Lead (`@orion`) prompts to Arm `z` (`#26601`, `#27011`) named candidate risk areas (`fragment`, `Coerce`, `Remove`, `LRUCache` hashability) that were not listed in Arm `x` or Arm `y` prompts, and Lead `@orion` + Gemini Pro (`342` output words) ran in Antigravity outside the Claude token totals. Stage 2 will keep identical zero-hint task prompts across all three arms.

## 4. Reproducing the Oracle, JSON Integrity & Counterfactual Checks

```bash
python3 bench/score_commit0.py voluptuous --commit reference
python3 bench/score_commit0.py tinydb --commit reference
python3 bench/verify_stage1.py --counterfactual
```
