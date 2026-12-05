# PROJECT ROOM: session termination and completion (swarm `swarmend`)

Lead: Claude Code (claudelead). Created 2026-12-04. Source: Antigravity queue item 2 (founder).

## Goal
Make a Starling swarm finish truthfully: when its sessions are terminated, the board settles instead of staying stuck in progress

Founder report (2026-12-04): "the agent is done here and not working anymore really, the process is off, i terminated the session
and yet it is not completed and shows 69%. we need to debug sessions termination and completion." Screenshot: swarm `mmof`
("Double the Money"), 69%, Backtrack, 4 warnings, 2/10 done, Review 6 (Mmof, Brti, Intl, Econ, Catalog, Exec), To do 2.

## Finished means
- Reproduce: a swarm whose birds are all stopped/terminated is shown with a root cause, from real code and real data (mmof)
- A terminated swarm reaches a clear end state on the stage (not a progress bar stuck mid-way)
- Unverified work is never shown as Done: it ends as closed-unverified (or similar), visibly
- There is an explicit way to end a swarm (CLI command) and terminating every bird is detected
- Regression tests, and ./starling verify passes
- An outside judge accepts it, with one counterfactual probe

## Constraints
- Never mark unverified cards Done. Never delete journal history. Live swarms (birds still running) must not be ended by detection.
- Do not stop or modify the mmof birds' processes or its trading; read its data only.
- Never run 'hcom agy', never 'hcom listen --name <peer>'.

## Work
| Task | Owner | State | Artifact |
|---|---|---|---|
| Explore apart: root cause + design | @guru, @lipe | done | work/session-end/candidate-*.md |
| Decision: guru base + lipe durable record | lead | done | work/session-end/decision.md |
| Build: end command, end record, settleBoard, auto-end (adapter/, bridge/, starling CLI) | @guru | done #9129 (lead checked: verify 12/12) | work/session-end/build-report-guru.md |
| Build: stage Ended state + tests incl. mmof-shaped counterfactual fixture (ui/, validation/) | @lipe | done (patch applied by guru) | validation/swarm-end.test.mjs |
| Outside judge | @filmjudge | done: ACCEPT 12/12 + counterfactual | work/session-end/judge.md |
| Phantom message cards never close (founder: swarmfilm stuck at 80% after delivery) | @guru code, @lipe tests | done #9528: judge ACCEPT + 2 counterfactuals |
| Flaky v2-acceptance timing (35 ms budget vs 29-33 ms live; racing live calls) | @guru | in progress | work/session-end/phantom-cards.md |
