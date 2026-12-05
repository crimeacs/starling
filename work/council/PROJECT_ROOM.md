# PROJECT ROOM: learn from llm-council, improve Starling (swarm `council`)

Lead: Claude Code (claudelead). Created 2026-12-05.

## Goal
Study karpathy/llm-council, adopt the practices that make Starling's swarms reach better answers, and prove each adopted change improves Starling

## Founder request (2026-12-05)
"RUN SWARM TO STUDY https://github.com/karpathy/llm-council and adopt best practices and dramatically improve starling"

## How
1. Explore apart (AMS): two birds read the repo independently (clone to /tmp, read every file), each writes a CANDIDATE: the 3-5 practices worth adopting, mapped to concrete Starling changes (file + behaviour), with what Starling already does. No peeking at each other.
2. Lead picks/merges candidates; birds build in git worktrees (`spawn --worktree`), one change per branch, with a test and a before/after measurement where possible.
3. Outside judge (did not build) checks each change + a counterfactual.

## Finished means
- research/council-study.md: what llm-council does (stages, anonymised peer review/ranking, chairman synthesis, …), with file/line citations
- Each adopted practice is a working Starling feature (CLI + stage where relevant), tested, ./starling verify green
- A measured improvement on at least one real task (e.g. anonymised cross-review vs current judge: wrong-answer catch rate on planted mistakes), not just claims
- Outside judge ACCEPT with a counterfactual

## Work
| Task | Owner | State | Artifact |
|---|---|---|---|
| Explore A: read llm-council, CANDIDATE practices -> Starling changes | @luto | done #11318: blind ams review | work/council/candidate-luto.md |
| Explore B: same, written apart | @nase | done #11322: blind judge panel | work/council/candidate-nase.md |
| Pick + plan builds | lead | done: adopt BOTH (different gates: review chooses among candidates, panel judges the result); one shared benchmark, answer key committed before any run | |
| Benchmark: planted-mistake set from Starling git history + answer key (committed first) | @nase | to do | bench/council/ |
| Build `ams judge --panel` (blind, cross-harness, unanimous, fail-closed) + measure vs single judge | @nase | to do | |
| Build `ams review` (blind shuffled cross-review + strict ranking, CHOSEN/OVERRIDE before reveal, stage tabs) + measure vs today | @luto | to do | |
| Outside judge | @filmjudge | to do | |

## Git rules
Same as work/queue/PROJECT_ROOM.md: commit your own paths only, never stash/reset/rewrite, never push.
