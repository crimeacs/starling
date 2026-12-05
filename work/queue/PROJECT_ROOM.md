# PROJECT ROOM: founder queue, items 4-23 (swarm `queue`)

Lead: Claude Code (claudelead). Created 2026-12-04. Source: runtime/takeover/antigravity-queue-2026-12-04.md
(the founder's own words per item; screenshots in the Antigravity upload paths listed there; contact sheets
work/queue/screens-a.png and screens-b.png — NOTE the red labels on the sheets are shifted: in order they are
items 4, 6, 7, 8, 9, 9 | 11, 14, 15, 16, 18, 23).

## Goal
Resolve every remaining founder queue item (4-23) with working, verified changes to Starling, or a written decision where the item asks for one

## Finished means
- Each item: a change the founder can see (or a decision doc), evidence (test, screenshot of the live stage, or command output), and an outside judge's ACCEPT per workstream
- ./starling verify passes; no regression on live swarms (mmof keeps running, untouched)
- Nothing published or pushed outside this machine without the founder's OK (repo stays local)

## Workstreams and ownership (disjoint files)
- A. Stage truth & liveness — @guru — bridge/, adapter/ (projection, lifecycle, timers, card text). Items 9, 11, 14, 15, 16.
- B. Visual language — design @hone (Claude, Mobbin refs required), build @qui (Codex) — ui/ only. Items 7, 17, 18, 20, 22.
  Needs from A/C: snapshot fields (activity, quota/food, model size) — agree names on #queue-contract.
- C. Orchestration — @qrun (Codex) — starling CLI, new runtime modules, skill text. Items 4, 6, 8, 13, 19, 21, 23.
- D. Content & decisions — @qdoc (Claude) — docs/, work/queue/. Items 5, 10, 12 (repo prepared locally, no push).

## Work
| Task | Owner | State | Artifact |
|---|---|---|---|
| 9: Top 100 Traders finished but shows Stalled | @guru | to do | |
| 11: card descriptions say nothing (e.g. "Round-2 goal-epoch-scoping v31 candidate ready") | @guru | to do | |
| 14: stalled agents hidden in the sidecar Inspector | @guru | to do | |
| 15: cards must be provably real and live (provenance + freshness on every card) | @guru | to do | |
| 16: goal timer says 11h; track real session time per goal | @guru | to do | |
| 7: visual language (ticks) for what each bird is doing | @hone design, @qui build | to do | |
| 17: tiny idle animations | @qui | to do | |
| 18: legend (provider pills) to the bottom, expand on hover | @qui | to do | |
| 20: remaining weekly limit per bird ("food") | @qui UI, @qrun data | to do | |
| 22: bigger model = bigger/stronger bird (Astra > Sol) | @qui | to do | |
| 4: board opens in the harness sidecar | @qrun | to do | |
| 6: birds "listening" instead of working; fast but long-running | @qrun | to do | |
| 19: maximize utilization, no idle birds | @qrun | to do | |
| 8: stop a goal from the UI (really stops agents) + report to the calling thread | @qrun | to do | |
| 13: before completion, a retro agent reads the full log and proposes Starling fixes | @qrun | to do | |
| 21: Kokotajlo transcript research -> best practices (help board) | @qrun | to do | |
| 23: quota errors (Antigravity "Individual quota reached") handled | @qrun | to do | |
| 5: blog post: what agentic swarms are, how they work, benefits | @qdoc | to do | |
| 10: decide whether claude-note belongs in Starling install | @qdoc | to do | |
| 12: prepare repo to go viral + benchmark plan (solo / subagents / swarm) | @qdoc | to do | |
| Outside judge per workstream | @filmjudge | to do | |
