# Benchmark plan: solo agent vs. agent + subagents vs. Starling swarm

Does a swarm beat one agent, or one agent with its own subagents? Call the scores x (solo), y (agent +
subagents) and z (Starling swarm). We will publish them whatever they are, including a loss. Swarms help on
some tasks and hurt on others ([METR, Nov 2026, Appendix J](https://metr.org/blog/2026-11-20-q4-2026-capability-update/)),
so the comparison that matters gives the swarm **no more budget** than the solo agent.

## The three arms

| Arm | What runs | Same for all arms |
|---|---|---|
| **x: solo** | one Claude Code session (Opus 5.5), native subagents disabled | model and effort, tools, container image, task prompt, spec, tests, wall-clock cap, token budget |
| **y: agent + subagents** | the same session with its native `Agent`/`Task` subagents allowed | as above |
| **z: Starling swarm** | `./starling up` with the same model as lead and birds, AMS loop (explore → prove → judge), `--worktree` birds, `./starling git merge` | as above; **the token budget is shared across all birds** |

A second pass repeats all three with Codex (Sol), so the result is not one vendor's quirk. A mixed swarm of
Claude Code and Codex birds changes two things at once and is reported separately.

## Benchmarks

The primary benchmark is [Commit0](https://github.com/commit-0/commit0), `lite` split
([paper](https://arxiv.org/abs/2412.01769)): real Python libraries with every function body removed. The
agent gets the starter repo, the docs and the unit tests, and has to make the tests pass. A library splits into many modules, where parallel birds
should help. The score, the fraction of reference test cases passing, is objective and not saturated. `lite` is 16 libraries
(`commit0/harness/constants.py`: tinydb, simpy, deprecated, wcwidth, voluptuous, cachetools, imapclient,
marshmallow, jinja, cookiecutter, portalocker, parsel, pyjwt, chardet, babel, minitorch) out of 54 in the
[dataset](https://huggingface.co/datasets/commit0/commit0).

The control is [Terminal-Bench 2.0](https://www.tbench.ai/news/announcement-2-0): 89 hard terminal tasks
([paper](https://arxiv.org/abs/2601.11868)) run through the official Harbor harness. Most are single-thread
work where a swarm may add only overhead, so we are not picking only benchmarks that favour swarms.

[SWE-bench Verified](https://openai.com/index/introducing-swe-bench-verified/) (500 human-validated GitHub
issues) is optional, restricted to the tasks its annotators rated longest. Short bug fixes leave nothing to
parallelise.

## Controls

Each arm gets the same total tokens per task (for the swarm, summed over every bird and subagent), the same
wall-clock cap, model ID and effort, a fresh container from one image, and no human messages during a run. A
separate run labelled "unequal" gives the swarm N times the budget, because that is how people use swarms.

Commit0 libraries are public, so the container blocks `pip install` of the target library and access to its
upstream repo; network goes only to the model API. A grep against the upstream source afterwards flags verbatim copies.

This file, the task list, the seeds and the analysis script are committed before the first scored run, and
that sha goes in the results. Each arm runs three times per task. We report the mean with a paired bootstrap
95% CI for each pair of arms (tasks are the pairing unit), wins, ties and losses per task, and tokens,
cash-equivalent cost and wall-clock. A swarm that scores 5 points higher at 8× the cost is a different story
from one that scores higher at equal cost. Before publishing, an agent that ran no arm checks the numbers
against the raw logs, including on a copy with one planted wrong number.

## Oracles and Stage 0–2 Results

`bench/score_commit0.py <library> [--commit base|reference] [--dir attempt]` clones the library, builds a
fresh `uv` venv with the dataset's Python version and runs its tests. It never calls a model. The score is
**passed / test cases that pass at the reference commit**, so an attempt that breaks test collection scores 0
instead of shrinking its own denominator.

Stage 0 (oracle sanity on `wcwidth`, `voluptuous`, `cachetools` and `tinydb`) and Stage 1 (`x: solo` vs.
`y: agent + subagents` vs. `z: Starling AMS swarm` on `voluptuous` + `tinydb`, 349 held-out reference tests) are
complete and published in [benchmark-results.md](benchmark-results.md) with raw JSON in
[benchmark-stage1-results.json](benchmark-stage1-results.json) and transcript/counterfactual verification in
[verify_stage1.py](../bench/verify_stage1.py).

Stage 1 hit a ceiling: the solo agent passed 99.4% of the tests, so the arms could not separate. Stage 2 therefore
switched to a task with no ceiling, Anthropic's
[Original Performance Engineering Take-Home](https://github.com/anthropics/original_performance_takehome) (147,734
baseline cycles, lower is better). `bench/score_perf_takehome.py [--baseline] [--dir attempt]` copies only the
candidate file into a clean reference checkout and scores it on 16 fresh random seeds plus the official tests. It
never calls a model. Every arm was snapshotted at about 3, 6, 9, 12 and 15 minutes and every snapshot scored
afterwards, which gives the equal-time and the equal-token comparison from the same runs. Stage 2 is published in
[benchmark-results.md](benchmark-results.md) next to Stage 0–1, with raw JSON in
[benchmark-stage2-results.json](benchmark-stage2-results.json) and verification in
[verify_stage2.py](../bench/verify_stage2.py). It ran three solo runs and one run each for the other two arms, on
one machine, so it is still a pilot and not the three-runs-per-task comparison described under Controls.

## Staged rollout and spend

| Stage | Scope | Status / Spend |
|---|---|---|
| 0 | oracle sanity on 4 `lite` libraries (`wcwidth`, `voluptuous`, `cachetools`, `tinydb`) | **Done** (`0.026/0.0/0.712/0.0` at `base`, `1.0` at `reference`; [results](benchmark-results.md)) |
| 1 | `x`/`y`/`z` pilot on `voluptuous` + `tinydb` (`349` held-out tests, 1 run each) to size tokens & wall-clock | **Done** (`x=347/349` at `173k` tok, `y=349/349` at `438k` tok, `z=349/349` at `672k` tok + silent cache-bug analysis; [results](benchmark-results.md)) |
| 2 | ceiling-free systems optimization: Anthropic's performance take-home (147,734 baseline cycles), 3 solo runs + 1 run each of `y` and `z`, 15 minutes, scored at 5 checkpoints | **Done** (solo `1,304–1,329` cycles, best of 3 `1,304` at `460k` tok; `y=1,124` at `306k` tok; `z=1,131` at `529k` tok incl. `85k` judge; [results](benchmark-results.md)) |
| 3 | full `lite` × 3 arms × 3 runs (144 runs) at equalized token budget | optional future work; needs maintainer spend sign-off |
| 4 | Terminal-Bench 2.0 control, Codex repeat | pending |

Subscription runs are not cash but use the same weekly limits as real swarm work. API-billed runs are checked
against a spending cap first. Nothing larger than Stage 2 runs until a maintainer has seen its cost per run.

## What we publish

A table of x, y and z for each benchmark, each with its CI, cost and wall-clock, linked to the raw logs and the
preregistration commit, under a line like "On Commit0 lite, at equal budget, a Starling swarm scored z vs. x
for a solo agent." If z ≤ y, we publish that too, with what we changed in Starling as a result.
