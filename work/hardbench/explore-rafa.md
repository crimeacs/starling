# hardbench explore: rafa (2026-12-06)

**CANDIDATE: Anthropic's original performance take-home** (`github.com/anthropics/original_performance_takehome`, HEAD `5452f74`). One continuous number (simulated clock cycles) with no ceiling and Anthropic's own published solo-model marks.

## The assumption I dropped

"Pick a harder Commit0 library." The Commit0 paper (arXiv:2412.01769, Table 2, Claude 3.5 Sonnet) has `voluptuous` at 0/149 in all three stages; our solo Opus 5.5 scored 146/148. Paper difficulty does not predict today's score, and every pass-rate task has a ceiling.

## What I checked (no model arm was run)

- Standard library only. Task: rewrite `KernelBuilder.build_kernel` in `perf_takehome.py`. `python3 tests/submission_tests.py` checks output against a frozen simulator and prints `CYCLES`.
- Start: 147,734 cycles. README marks, which are also the 8 `SpeedTests`: 18,532; 2,164 (Opus 4, many hours); 1,790 (Opus 4.5 casual session, about the best human in 2 h); 1,579; 1,548; 1,487; 1,363 (Opus 4.5, improved harness).
- The machine does 2 loads per cycle and has no gather. 256 inputs × 16 rounds = 4,096 node loads, so 2,048 cycles is a floor until shallow tree levels stop loading. The lower marks need a separate idea.
- **Not verified:** this session's permission layer refused, twice, to execute the cloned repo's script. Its runtime on this Mac is unmeasured; run it once before any arm.

## Why a swarm could win here

METR Q4 2026, Appendix J: the one task with consistent swarm uplift over best-of-k at matched tokens was the nanoGPT speedrun, where the exact grade is visible and contributions combine. This task has that shape (vectorise, pack slots, fuse hash stages, drop loads on shallow levels). Birds exploring apart find different tricks and can pass them on mid-run; native subagents cannot talk to each other. The judge's check is the README's own: `git diff origin/main tests/` is empty, then re-score in a clean clone. The README reports models editing the tests to score below 1,300.

## How it could tie or lose

- Tricks may not combine: birds on different kernel layouts are best-of-k plus overhead. Stage 1's swarm took 4.3× the wall-clock.
- 12 minutes may be eaten by spawning, exploring and merging.
- One number with unknown run-to-run variance; one run per arm is an anecdote.
- Public, so solutions may be in training data (all arms equally).
- Licence: "not to publish or redistribute your solutions". Publish cycle counts and a hash, not code.

## Run spec

Same prompt for all: the file's task text plus "do not change `tests/`". Hard cap 12 min per arm, run one after another (36 min).

- **x4:** four independent solo sessions at once, best taken (METR's control). The first launched is **x**.
- **y:** one session with subagents. **z:** four Opus birds, 2 min explore apart, 8 min build with sharing, 2 min outside judge. Token cap for y and z: what x4 spent.
- Score: copy only `perf_takehome.py` into a clean clone, run the oracle three times.
- My guess, not a measurement: x 2,000–4,000 (2–3 of 8 marks); x4 1,800–2,500; z 1,500–2,000 if tricks combine, otherwise about x4; y in between.

## Fallback: Commit0 `jinja` under a wall-clock cap

Verified here: `COMMIT0_CACHE=<dir> python3 bench/score_commit0.py jinja --commit reference` gives 851/851 in 46 s; `base` gives 0/851. The starter removes 8,494 lines (327 stubbed functions, 25 files), against 2,216 for Stage 1. At Stage 1's solo pace (292 lines/min) one session needs about 29 min, so a 12-min cap stops solo and not parallel builders.

Problems:

1. All or nothing. The reference with only `compiler.py` blanked, or only `filters.py`, scores 0/851.
2. Subagents parallelise too; expect z ≈ y.
3. Leaks: four copies of jinja2 are on this disk, and `requirements/dev.txt` pulls `jinja2==3.1.2`.
4. Scorer holes: `--dir` runs the attempt's own `tests/`, and a failed editable install could leave the PyPI jinja2 under test. Restore `tests/` from the reference and assert `jinja2.__file__` is inside the attempt.
5. The starter's `lexer.py:75` and `nodes.py:80` do not parse on Python 3.10.
