# Benchmark plan: solo agent vs. agent + subagents vs. Starling swarm

> Founder, 2026-12-04: "we should show gains on some benchmarks, like each individual agent - x, each agent
> running subagents y and swarm xy*100."

The plan measures x, y and z honestly and publishes whatever comes out, including a loss. A ×100 is not a
target. Published evidence says swarms help on some tasks and hurt on others
([METR, Nov 2026, Appendix J](https://metr.org/blog/2026-11-20-q4-2026-capability-update/)). The comparison
that convinces people is one where the swarm got **no more budget** than the solo agent. This repo's own
research note already makes that point (`COLLABORATION_LESSONS.md`: "a bounded comparison against independent
attempts at a similar total budget is more informative than jumping directly to fifty agents").

## The three arms

| Arm | What runs | Same for all arms |
|---|---|---|
| **x: solo** | one Claude Code session (Opus 5.5), native subagents disabled | model and effort, tools, container image, task prompt, spec, tests, wall-clock cap, token budget |
| **y: agent + subagents** | the same session with its native `Agent`/`Task` subagents allowed | as above |
| **z: Starling swarm** | `./starling up` with the same model as lead and birds, AMS loop (explore → prove → judge), `--worktree` birds, `./starling git merge` | as above; **the token budget is shared across all birds** |

A second pass repeats x/y/z with Codex (Sol) to show the result is not one vendor's quirk. A mixed swarm
(Claude Code + Codex birds) is reported separately, because it changes two things at once.

## Benchmarks

**Primary: [Commit0](https://github.com/commit-0/commit0), `lite` split.** Each task is a real Python library
with every function body removed. The agent gets the starter repo, the library's documentation and its unit
tests, and has to make the tests pass ([paper](https://arxiv.org/abs/2412.01769)). The `lite` split is 16
libraries (`commit0/harness/constants.py`: tinydb, simpy, deprecated, wcwidth, voluptuous, cachetools,
imapclient, marshmallow, jinja, cookiecutter, portalocker, parsel, pyjwt, chardet, babel, minitorch); the full
set is 54 in the [dataset](https://huggingface.co/datasets/commit0/commit0). Why it suits this question:
a library splits into many modules, which is the shape of work where parallel birds should help. The score
is objective (fraction of reference test cases passing), and it is not saturated.

**Control: [Terminal-Bench 2.0](https://www.tbench.ai/news/announcement-2-0).** 89 hard terminal tasks
([paper](https://arxiv.org/abs/2601.11868)) run through the official Harbor harness. Most are single-thread
tasks where a swarm might add only overhead. Including one is how we show we are not picking only
benchmarks that favour swarms.

**Optional: [SWE-bench Verified](https://openai.com/index/introducing-swe-bench-verified/)**, 500
human-validated GitHub issues, restricted to the tasks its annotators rated longest. Short bug fixes leave
nothing to parallelise.

## Controls (what makes the result believable)

1. **Equal budget.** Each arm gets the same total tokens per task (for the swarm, summed over every bird
   and subagent) and the same wall-clock cap. We also report an "unequal" run in which the swarm gets N times
   the budget, labelled as such, because that is how people actually use swarms.
2. **Same everything else.** The same model ID and effort, a fresh container from one image, the same task
   prompt and the same tests in every arm. No human messages during a run (the rider stays off the sled).
3. **No peeking at the answer.** Commit0 libraries are public, so the container blocks `pip install` of the
   target library and blocks access to its upstream repo. Network goes only to the model API.
   A post-hoc grep compares each attempt with the upstream source to flag verbatim copies.
4. **Preregistered.** This file, the task list, seeds and analysis script are committed before the first scored
   run; the commit sha goes in the results.
5. **Repeats and uncertainty.** Three runs per task per arm. Report the mean score with a paired bootstrap
   95% CI per arm pair (tasks are the pairing unit), plus wins/ties/losses per task.
6. **Cost is a result.** Report tokens, cash-equivalent cost and wall-clock per arm next to the score. A swarm
   that scores 5 points higher at 8× the cost is a different story from one that scores higher at equal cost.
7. **Outside judge for the write-up.** An agent that ran no arm checks the numbers against the raw logs
   before anything is published (AMS judge step), with one planted wrong number in a copy.

## Oracle (written, run pending)

`bench/score_commit0.py <library> [--commit base|reference] [--dir attempt]` clones the library, builds a
fresh `uv` venv with the dataset's Python version, runs its tests, and scores **passed / test cases that pass
at the reference commit**. That way an attempt that breaks test collection scores 0 instead of shrinking its own
denominator. It never calls a model.

**Dry-run status (2026-12-04):** the scorer is written and resolves instances from the dataset (all 54 rows
fetched; wcwidth, cachetools, deprecated, tinydb and portalocker set up with no extra packages beyond pytest
and their own extras). Running it means installing and executing third-party library code, which this
machine's agent permissions blocked. It runs once the founder or lead allows it. The expected sanity check
is `base` ≈ 0 and `reference` = 1.0 for wcwidth and cachetools; that dry run costs no model spend.

## Staged rollout and spend

| Stage | Scope | Spend |
|---|---|---|
| 0 | oracle sanity on 2 libraries (above) | none |
| 1 | x/y/z on 2 small lite libraries, 1 run each, to size tokens and wall-clock | subscription only; lead's ledger check first |
| 2 | full `lite` × 3 arms × 3 runs (144 runs) with Claude Code | estimate from stage 1; founder approves the number before it starts |
| 3 | Terminal-Bench 2.0 control, Codex repeat | same |

Subscription runs do not count as cash, but they draw the same weekly limits the swarm uses for real work.
API-billed runs go through `mledger.py check` before starting. Nothing runs past stage 1 without the founder
seeing the stage-1 cost per run.

## What we publish

A table with x, y and z for each benchmark, each with its CI, cost and wall-clock, linked to the raw logs and
the preregistration commit. Copy: "On Commit0 lite, at equal budget, a Starling swarm scored z vs. x for a solo
agent." If z ≤ y, we publish that too, with what we changed in Starling as a result.
