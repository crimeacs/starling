# explore-muse — hard benchmark candidate (written alone, no peer drafts read)

## CANDIDATE: Commit0 `jinja`, tests withheld, scored as a curve

Implement Jinja2 from its stubs and docs. Snapshot every arm's tree every 5 minutes and score every snapshot afterwards:
one run per arm gives score against wall-clock **and** against tokens, so no budget has to be picked in advance.

**Why this library (probed today)**
- Oracle works on this Mac: `score_commit0.py jinja --commit base` → 851 reference tests pass, base scores 0/851, 87 s for
  both runs at load average 85. (marshmallow: 1,229 pass, base 0, 61 s.)
- Published: the Commit0 paper (arXiv:2412.01769, Table 2) reports **0 of 851** for jinja at all three agent stages, on 2024
  models. It reports 0 for voluptuous too, which our solo run scored 146/148, so the paper does not predict Opus 5.5.
  **No published Opus 5.5 number exists; the solo score is unknown until we run it.**
- Size: 8,470 lines to write (14,310 reference, 5,840 of stubs and docstrings), 335 stubbed functions, 25 files. Stage 1's
  solo wrote two small libraries in 7.7 min at about 6.4k output tokens a minute; at that rate typing jinja alone is about
  15 minutes before any reading or debugging. The spec is 4,023 lines of docs.
- Breadth: 22 test files. Lexer and parser 107 tests, filters 99, core tags 62, async 56, extensions 51, regressions 50,
  loaders 35.

**Why a swarm has a structural edge here**
1. It splits along real seams: lexer/parser, compiler, runtime, filters and tests, loaders, extensions. The stubs keep every
   signature, so builders share an interface from minute one.
2. One context would hold 8.5k lines of its own code plus 4k lines of spec. Our own data: the average call already carries
   193k tokens and grows over a bird's life.
3. Withheld tests are broad enough (851) to register what a non-author judge finds. In Stage 1 the judge's catches were real
   but invisible to 349 tests.

**Devil's advocacy: how the swarm loses or ties**
- **Jinja is a pipeline, so scoring is close to all-or-nothing.** Almost every test renders a template end to end. If parallel
  builders' modules don't fit, the swarm scores near 0 at the cap while solo's one coherent context scores something.
  Integration is exactly where one context is strong.
- **Subagents may tie it.** Stage 1: y reached 100% at 2.5× tokens; z needed 3.9× and 4.2× the wall-clock. Under a hard cap
  the judge's reject rounds may not fit.
- **At equal tokens I expect the swarm to tie or lose** for most of the curve, and win only if the solo context bloats.
  The stark gap, if any, will be at equal wall-clock.
- Jinja is in the training data, which compresses differences. One run per arm is an anecdote.

**Run spec**
- Arms start together (same machine load): x solo Opus 5.5; y same plus native subagents; z Starling lead plus birds on
  worktrees, same model.
- One identical prompt, no hints: "Implement the library in this folder from its stubs and `docs/`. The upstream tests are
  withheld. Stop at 30 minutes. Commit your work every 5 minutes." Folder: base commit, `.git` reset, `tests/` removed.
- Cap 30 minutes wall-clock per arm; a watcher commits each tree at 5, 10, … 30 minutes and records tokens so far.
- Oracle, after the runs, never during: `python3 bench/score_commit0.py jinja --dir <snapshot>` for 18 snapshots, about
  90 s each. Use a private `COMMIT0_CACHE` per scorer: the default cache is shared and concurrent runs collide.
- Report two readings: score at 30 minutes, and each arm's score at the token count where solo stopped.
- My guess at 30 minutes, low confidence: x 10–40%, y 40–75%, z 50–85%, with z the most likely to score near 0.

## Fallback: Commit0 `marshmallow`

1,229 tests, 2,587 lines to write, modules that add up independently (fields, schema, validate), so partial work scores
partially and the result is lower-variance. Oracle verified (61 s). Less stark: solo probably finishes high inside the cap.

Set aside for today: ALE-Bench (arXiv:2506.09050). No ceiling, but its scoring is time-limited compute, unreliable at load 85.
