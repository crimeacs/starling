# Benchmark plan: solo agent vs. agent + subagents vs. Starling swarm

Does a swarm beat one agent, or one agent with its own subagents? Call the scores x (solo), y (agent +
subagents) and z (Starling swarm).

We will publish x, y and z whatever they are, including a loss. A big multiple is not the goal.
Published evidence says swarms help on some tasks and hurt on others
([METR, Nov 2026, Appendix J](https://metr.org/blog/2026-11-20-q4-2026-capability-update/)). The result that
convinces people is one where the swarm got **no more budget** than the solo agent. A bounded comparison
against independent attempts at a similar total budget says more than jumping straight to fifty agents.

## The three arms

| Arm | What runs | Same for all arms |
|---|---|---|
| **x: solo** | one Claude Code session (Opus 5.5), native subagents disabled | model and effort, tools, container image, task prompt, spec, tests, wall-clock cap, token budget |
| **y: agent + subagents** | the same session with its native `Agent`/`Task` subagents allowed | as above |
| **z: Starling swarm** | `./starling up` with the same model as lead and birds, AMS loop (explore → prove → judge), `--worktree` birds, `./starling git merge` | as above; **the token budget is shared across all birds** |

A second pass repeats x, y and z with Codex (Sol), to show the result is not one vendor's quirk. A mixed swarm
of Claude Code and Codex birds changes two things at once, so it is reported separately.

## Benchmarks

**Primary: [Commit0](https://github.com/commit-0/commit0), `lite` split.** Each task is a real Python library
with every function body removed. The agent gets the starter repo, the library's documentation and its unit
tests, and has to make the tests pass ([paper](https://arxiv.org/abs/2412.01769)). The `lite` split is 16
libraries (`commit0/harness/constants.py`: tinydb, simpy, deprecated, wcwidth, voluptuous, cachetools,
imapclient, marshmallow, jinja, cookiecutter, portalocker, parsel, pyjwt, chardet, babel, minitorch); the full
set is 54 in the [dataset](https://huggingface.co/datasets/commit0/commit0). A library splits into many
modules, which is the kind of work where parallel birds should help. The score is objective (the fraction of
reference test cases passing), and the benchmark is not saturated.

**Control: [Terminal-Bench 2.0](https://www.tbench.ai/news/announcement-2-0).** 89 hard terminal tasks
([paper](https://arxiv.org/abs/2601.11868)), run through the official Harbor harness. Most are single-thread
tasks where a swarm may add only overhead, which is the point: it shows we are not picking only benchmarks
that favour swarms.

**Optional: [SWE-bench Verified](https://openai.com/index/introducing-swe-bench-verified/)**, 500
human-validated GitHub issues, restricted to the tasks its annotators rated longest. Short bug fixes leave
nothing to parallelise.

## Controls

1. **Equal budget.** Each arm gets the same total tokens per task (for the swarm, summed over every bird
   and subagent) and the same wall-clock cap. We also report a run in which the swarm gets N times the
   budget, labelled "unequal", because that is how people actually use swarms.
2. **Same everything else.** Every arm uses the same model ID and effort, a fresh container from one image,
   the same task prompt and the same tests. No human sends a message during a run.
3. **No peeking at the answer.** Commit0 libraries are public, so the container blocks `pip install` of the
   target library and access to its upstream repo. Network goes only to the model API. Afterwards, a grep
   compares each attempt with the upstream source to flag verbatim copies.
4. **Preregistered.** This file, the task list, the seeds and the analysis script are committed before the
   first scored run. The commit sha goes in the results.
5. **Repeats and uncertainty.** Three runs per task per arm. We report the mean score with a paired bootstrap
   95% CI for each pair of arms (tasks are the pairing unit), plus wins, ties and losses per task.
6. **Cost is a result.** Tokens, cash-equivalent cost and wall-clock are reported per arm, next to the score.
   A swarm that scores 5 points higher at 8× the cost is a different story from one that scores higher at
   equal cost.
7. **Outside judge for the write-up.** Before anything is published, an agent that ran no arm checks the
   numbers against the raw logs (the AMS judge step). The check includes a copy with one planted wrong
   number.

## Oracle (written, run pending)

`bench/score_commit0.py <library> [--commit base|reference] [--dir attempt]` clones the library, builds a
fresh `uv` venv with the dataset's Python version and runs its tests. The score is **passed / test cases that
pass at the reference commit**, so an attempt that breaks test collection scores 0 instead of shrinking its
own denominator. The scorer never calls a model.

**Dry-run status (2026-12-04):** the scorer is written and resolves instances from the dataset. All 54 rows
were fetched, and wcwidth, cachetools, deprecated, tinydb and portalocker set up with nothing beyond pytest
and their own extras. Running it means installing and executing third-party library code, which this
machine's agent permissions blocked, so it waits for a maintainer to allow it. The sanity check is `base` ≈ 0
and `reference` = 1.0 for wcwidth and cachetools. That dry run costs no model spend.

## Staged rollout and spend

| Stage | Scope | Spend |
|---|---|---|
| 0 | oracle sanity on 2 libraries (above) | none |
| 1 | x/y/z on 2 small lite libraries, 1 run each, to size tokens and wall-clock | subscription only; budget check first |
| 2 | full `lite` × 3 arms × 3 runs (144 runs) with Claude Code | estimate from stage 1; a maintainer approves the number before it starts |
| 3 | Terminal-Bench 2.0 control, Codex repeat | same |

Subscription runs are not cash, though they draw on the same weekly limits the swarm uses for real work.
API-billed runs are checked against a spending cap before they start. Nothing runs past stage 1 until a
maintainer has seen the stage-1 cost per run.

## What we publish

A table with x, y and z for each benchmark, each with its CI, cost and wall-clock, linked to the raw logs and
the preregistration commit. The copy will read: "On Commit0 lite, at equal budget, a Starling swarm scored z
vs. x for a solo agent." If z ≤ y, we publish that too, along with what we changed in Starling as a result.
