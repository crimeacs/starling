# Hardbench explore: @gona (2026-12-06, written alone, no peer drafts read)

CANDIDATE: **Commit0-lite-5 under one 15-minute clock.** One task, five libraries, scored as the mean of the
five per-library pass rates (Commit0's own metric). Solo cannot type it in the time; five builders can.

## What I checked today (no model arm was run)

- **Published Commit0 scores are no guide.** The paper's Table 2 (arXiv:2412.01769, full text) gives voluptuous
  0/149, jinja 0/851, babel 0/5663, marshmallow 456/1229. Our solo Opus 5.5 scored 146/148 on voluptuous today.
  So I sized the work from the repositories.
- **Solo's measured pace.** Stage 1: 64 KB of removed function bodies (voluptuous 33 + tinydb 31, GitHub trees,
  reference minus base) in 458.8 s, the audited figure. About **8.4 KB per minute** at 99% correct.
- **Oracle, run today** with `bench/score_commit0.py <lib> --commit base` in a private `COMMIT0_CACHE`, one at a
  time. All ran cleanly in 14–193 s each:

| Library | To write (KB) | Reference tests passing here | Passing at base |
|---|---:|---:|---:|
| marshmallow | 76 | 1,229 | 0 |
| imapclient | 64 | 267 | 0 |
| pyjwt | 51 | 259 | 0 |
| cookiecutter | 50 | 255 | 14 |
| parsel | 18 | 205 | 0 |
| **Set** | **259** | **2,215** | **14 (0.6%)** |

  Dropped: simpy (83 of 140 pass at base, 59%) and jinja (851 tests, 258 KB, base 0; see fallback).

## Why a swarm should win, and by how much

At 8.4 KB/min, 15 minutes is about 126 KB: two or three of the five libraries. Predicted solo score **40–60%**,
lower if it slows as its context grows. Five builders each have a library that fits: the largest, marshmallow,
is 9 minutes at solo's pace. Predicted **y 85–100%, z 75–95%**. These are predictions from one calibration
run, not measurements.

The structural reasons: the work is larger than one agent can write before the deadline, and each builder keeps
a small clean context instead of one context holding five libraries. A testable side prediction: because a
session's total tokens grow with context × calls, five short contexts may cost fewer total tokens than one long
one doing the same work. Report it either way.

## Arguing against myself

1. **This measures typing against a deadline.** A sceptic will say five agents obviously write faster. True, and
   the results must be labelled "equal wall-clock", with tokens shown beside them.
2. **Native subagents will probably tie or beat Starling.** In Stage 1, y took 1.3× solo's wall-clock and z took
   4.3×, because of explore and two judge rounds. Inside a 15-minute cap, z has to skip explore and pay for its
   judge out of the same clock. z below y is a likely outcome.
3. **The libraries are in the training data.** The Commit0 paper raises memorisation itself. This benchmark does
   not show a swarm reasons better.
4. **One run per arm.** Five independent libraries and 2,215 tests make the score less lumpy than one coupled
   library, but it is still n = 1.

## Run spec

- Prompt, identical for all arms, no hints: implement every stubbed function in the five libraries from the
  stubs, docstrings and docs; upstream tests withheld (Stage 1 protocol); hard stop at 15:00.
- Arms: x one session, subagents off; y the same with native subagents allowed; z `./starling up`, one builder
  per library plus one outside judge, all inside the cap.
- Oracle, per arm and library, one at a time: `COMMIT0_CACHE=<private dir> python3 bench/score_commit0.py <lib>
  --dir <arm>/<lib>`. Score = mean of five pass rates.
- Budget (estimates scaled from Stage 1): x about 0.4M billable-equivalent tokens, y about 1.8M, z about 2.5M.
  Arms run at the same time: 15 minutes, plus about 10 minutes of scoring, about 30 minutes in all.

## Fallback: one AtCoder heuristic problem from ALE-Bench

ALE-Bench (arXiv:2506.09050, NeurIPS 2025) scores optimisation problems with no known exact solution. The score
is continuous, so there is no ceiling, and METR's Appendix J found swarms helped on tasks with a clear metric
and fast feedback. Decoupled explore fits it directly. Docker is running here (server 29.4.0); I did **not**
build its images or run a problem, so it is unproven on this Mac today.

Not recommended: jinja alone. Most of its tests need the whole lexer-to-runtime pipeline, so one run per arm
would land near 0 or near 90.
