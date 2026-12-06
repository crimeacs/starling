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

## 2. Stage 1 — Controlled 3-Arm Pilot (`voluptuous` + `tinydb`, 349 Held-Out Reference Tests)

### Protocol and anti-cheating controls
- **Libraries:** `voluptuous` (`148` reference tests, `0/148` at `base`) and `tinydb` (`201` reference tests, `0/201` at `base`) — **349 reference test cases per arm** (`0.0%` baseline).
- **Held-out oracle (`0` leaks):** Each arm worked in an isolated copy of `base_commit` with `.git` removed **and** the upstream reference test directories (`voluptuous/tests` and `tests/`) withheld during implementation, so every arm had to implement from module stubs, docstrings, `README*`, `CHANGELOG*`, and `docs/*.rst` and write its own checks. [verify_stage1.py](../bench/verify_stage1.py) scanned all outer and subagent JSONL transcripts (`leaks = 0` across all three arms; `0` subagent calls in Arm `x`; `2` parallel native Opus subagents in Arm `y`).
- **Budget note:** Stage 1 is the sizing pilot (`1` run per library per arm, un-capped token budget to measure natural token and wall-clock ratios before equal-budget Stage 2). All three arms used `claude-opus-5-5`; Arm `z` also ran one decoupled Gemini Pro (`gemini-4-neon`) spec-exploration pass during `Explore` plus a contributor-disjoint `claude-opus-5-5` (`high` effort) outside counterfactual judge (`@armzjudge`).

### Pre-registered Commit0 oracle results (`349` held-out reference tests)

| Arm | Setup | `voluptuous` (`148`) | `tinydb` (`201`) | Combined (`349`) | Billable-eq tokens (`input + cache_write + output`) | Total tokens incl. cache reads | Active wall-clock |
|---|---|---:|---:|---:|---:|---:|---:|
| **x: Solo agent** | 1 `claude-opus-5-5` session, `0` subagents | `146 / 148` (`98.65%`) | `201 / 201` (`100.0%`) | **`347 / 349` (`99.43%`)** | `172,642` | `2,248,601` | `7.7 min` (`459s`) |
| **y: Agent + subagents** | 1 `claude-opus-5-5` session + `2` parallel native Opus subagents | `148 / 148` (`100.0%`) | `201 / 201` (`100.0%`) | **`349 / 349` (`100.0%`)** | `437,811` (`2.5×`) | `3,893,887` (`1.7×`) | `9.8 min` (`590s`) |
| **z: Starling AMS swarm** | `Explore` (Opus 5.5 + Gemini Pro) → `Prove` (Opus 5.5) → Outside counterfactual judge (Opus 5.5 `high`, 2 reject-fix rounds) | `148 / 148` (`100.0%`) | `201 / 201` (`100.0%`) | **`349 / 349` (`100.0%`)** | `671,787` (`3.9×`, excl. 1 Gemini Pro pass) | `7,534,884` (`3.4×`) | `32.6 min` (`1,957s`) |

*(Arm `x`'s two missed `voluptuous` reference tests were `test_humanize_error` formatting edge cases.)*

## 3. What the Extra Swarm Review Tokens Bought (and What They Did Not)

1. **Where Solo and Native Subagents win (cost and speed near ceiling):**
   On standard upstream unit tests of clean ~2-kloc Python libraries, `claude-opus-5-5` is already near saturation (`99.43%` solo, `100.0%` with 2 native subagents). Arm `z` tied Arm `y` at `349 / 349` (`100.0%`) while spending **3.9× the billable-equivalent tokens and 4.2× the wall-clock** of Solo (`1.5×` the billable-equivalent tokens and `3.3×` the wall-clock of Agent + Subagents). For straightforward implementation where standard unit tests cover the contract, a solo session or native subagents are cheaper and faster.

2. **Where Starling's Outside Counterfactual Judge caught silent data-corruption bugs that passed 100% of upstream tests:**
   Without seeing the held-out upstream tests, Arm `z`'s contributor-disjoint judge (`@armzjudge`) derived adversarial counterfactual probes from `tinydb/docs/usage.rst`, `CHANGELOG*`, and docstrings, rejecting Arm `z` twice (`#27320`, `#27410`) before accepting (`#27441`). When those **5 documented cross-feature contracts** were evaluated post-hoc across all three locked arms:

   | Documented in-tree contract | **x: Solo** | **y: Agent + subagents** | **z: Starling AMS swarm** |
   |---|:---:|:---:|:---:|
   | `tinydb`: `Query().a.fragment(d)` vs `Query().b.fragment(d)` with default `LRUCache` enabled (`docs/usage.rst`) | Fail *(returns `a`'s rows for `b`)* | Fail *(returns `a`'s rows for `b`)* | **Pass** |
   | `tinydb`: `where('name').matches('john', flags=re.IGNORECASE)` after case-sensitive miss (`docs/usage.rst`, v3.10) | Fail *(returns stale `[]`)* | Fail *(returns stale `[]`)* | **Pass** |
   | `voluptuous`: custom `Invalid` message surfaced from callable dict-key validator (`CHANGELOG` #479) | Fail *(masked as extra key)* | **Pass** | **Pass** |
   | `voluptuous`: `Coerce(lambda v: int(v))` non-class callable raises `Invalid`, not `TypeError` (`CHANGELOG` #488) | Fail *(`TypeError`)* | Fail *(`TypeError`)* | **Pass** |
   | `voluptuous`: `Remove(Match('^x_'))` non-matching key treated as extra per `Remove` docstring | **Pass** | Fail *(raises `MatchInvalid`)* | **Pass** |
   | **Documented interaction probes passed** *(post-hoc; surfaced by Arm `z`'s judge)* | **`1 / 5` (`20%`)** | **`1 / 5` (`20%`)** | **`5 / 5` (`100%`)** |

   **Methodological caveat:** Those 5 probes are post-hoc — they were discovered by Arm `z`'s blind outside judge during Arm `z`'s review loop, not pre-registered before the run, so they are **not** an unbiased benchmark score. What they show qualitatively is *mechanism*: both Solo (`x`) and Native Subagents (`y`) scored `201 / 201` (`100%`) on `tinydb`'s reference suite while shipping identical query-cache collisions that return another query's records whenever `fragment()` or regex `flags` are used with caching on. Self-testing by the author (or by homogeneous subagents without an adversarial outside judge) did not probe cache-key collisions across back-to-back distinct queries.

## 4. Limitations & Next Benchmark Stages

- **Sample size (`n = 2` libraries, `1` run per arm, un-equalized budget):** Stage 1 sizes token and wall-clock multipliers (`1× : 2.5× : 3.9×` billable-equivalent tokens). Stage 2 in [benchmark-plan.md](benchmark-plan.md) runs all 16 Commit0 `lite` libraries × 3 runs **at equalized total token budget** (`x` given 3–4 retry/self-review passes to match `z`'s token spend), plus Terminal-Bench 2.0 as a single-thread control.
- **Gemini Pro token accounting:** Arm `z`'s `671,787` billable-equivalent token count covers all Claude Code sessions in Arm `z` (`@moku` + `@armzjudge`); the single read-only Antigravity Gemini Pro spec-exploration pass (`explore-gemini-pro.md`, ~1.1k output words) ran in Antigravity's app harness and is reported alongside rather than summed into Anthropic token units.

## 5. Reproducing the Audit & Counterfactual Check

```bash
python3 bench/score_commit0.py voluptuous --commit reference
python3 bench/score_commit0.py tinydb --commit reference
python3 bench/verify_stage1.py --counterfactual
```
