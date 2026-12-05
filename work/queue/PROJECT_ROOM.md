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
- B. Visual language — design @hone (Claude, Mobbin refs required), build @movu (Codex) — ui/ only. Items 7, 17, 18, 20, 22.
  Needs from A/C: snapshot fields (activity, quota/food, model size) — agree names on #queue-contract.
- C. Orchestration — @kazu (Codex) — starling CLI, new runtime modules, skill text. Items 4, 6, 8, 13, 19, 21, 23.
- D. Content & decisions — @lana (Claude) — docs/, work/queue/. Items 5, 10, 12 (repo prepared locally, no push).

## Work
| Task | Owner | State | Artifact |
|---|---|---|---|
| 9: Top 100 Traders finished but shows Stalled | @guru | done #10723: shows 'All work done', then ended by lead on founder's word (100% verified) — evidence work/queue/evidence/item-9-top100-ended.png | |
| 11: card descriptions say nothing (e.g. "Round-2 goal-epoch-scoping v31 candidate ready") | @guru | done #10534: 881bcd5 + 7984cbf (lead: faces readable, +N more) | |
| 14: stalled agents hidden in the sidecar Inspector | @guru | done #10568: 9e5ba19 (stall strip live on mmof) | |
| 15: cards must be provably real and live (provenance + freshness on every card) | @guru | done #10578: 881bcd5 + ceeae65 (provenance + freshness, source link) | |
| 16: goal timer says 11h; track real session time per goal | @guru | done #10126: fd62cf7 (lead: pill 6h 10m -> 14m) | |
| 7: visual language (ticks) for what each bird is doing | @hone design, @movu build | done #10461: da755af + 89ed17e (sled, poses, ticks) | |
| 17: tiny idle animations | @movu | done #10111: 7ed1258 (lead frame-diff checked) | |
| 18: legend (provider pills) to the bottom, expand on hover | @movu | done #10723: 54a2a4c (lead checked live) | |
| 20: remaining weekly limit per bird ("food") | @movu UI, @kazu data | done #10489: 12b3dd4 (seeds; Codex 6-7% live) | |
| 22: bigger model = bigger/stronger bird (Astra > Sol) | @movu | done #10062: e626f6f (tier proof item-22-tiers.png) | |
| 4: board opens in the harness sidecar | @kazu | done #10027: 2913caf (live Antigravity sidecar not yet exercised) | |
| 6: birds "listening" instead of working; fast but long-running | @kazu | done #10236: 8255965 (live utilization checked) | |
| 19: maximize utilization, no idle birds | @kazu | done #10238: 8255965 | |
| 8: stop a goal from the UI (really stops agents) + report to the calling thread | @kazu | done #10240: UI 2db9cf7 + server 8255965 (Antigravity native sessions stop as partial) | |
| 13: before completion, a retro agent reads the full log and proposes Starling fixes | @kazu | done #10726: c093e68 + 3f6aad1; live retro branch bird/retro-swarmend-57fcb851af89 | |
| 21: Kokotajlo transcript research -> best practices (help board) | @kazu | done #10244: 8255965, docs/swarm-work.md (citation checked) | |
| 23: quota errors (Antigravity "Individual quota reached") handled | @kazu | done #10246: 8255965 (quota replay test) | |
| 5: blog post: what agentic swarms are, how they work, benefits | @lana | done #10454: 270bf7e (docs/blog/agentic-swarms.md, sources live-checked) | |
| 10: decide whether claude-note belongs in Starling install | @lana | done #10274: 08a92c3 (vault never ships; tool opt-in, off by default) | |
| 12: prepare repo to go viral + benchmark plan (solo / subagents / swarm) | @lana | done #10222: 3e084a6 (local only; founder to pick license + approve publishing a fresh allowlisted tree) | |
| Git-native swarm: every bird works on its own branch/worktree, commits, merges via review (founder: 'swarms should modify files using git, mastering git completely') | @lana | done #10723: 896d8df (./starling git, worktrees, review-gated merge) | |
| Starling git repo initialised (local, baseline f09323a) | lead | done #10824: judge ACCEPT (no secrets, ignores checked) | .gitignore |
| spawn --writable <dir> and --yolo so Codex birds can edit and commit Starling | lead | done #10824: judge ACCEPT (opt-in; default keeps sandbox) | starling |
| Outside judge: workstreams A, B, D | @filmjudge | done #10723: ACCEPT all items + 3 counterfactuals | work/queue/judge-ABD.md |
| Outside judge: workstream C | @filmjudge | done #10765: ACCEPT all items | work/queue/judge-C.md |
| Revert the stage sled back to birds on the wire (founder: 'i hate sledge implementation') | @lana | done #10803: d0b4034 (lead checked live, verify 21/21) | work/queue/evidence/lead-unsled-check.png |

## Git rules (every bird, from now)
Starling is a git repo (local only, baseline f09323a, branch main). Commit your own work in small commits:
`git add <your paths>` (never `git add -A`/`.`), message starts with the item number ("item 15: ..."), ends with a
Co-Authored-By line for your model. Never `git stash`, `git reset --hard`, `git checkout -- <file>` on files you don't own,
never rewrite history, never push (no remote exists; publishing needs the founder). Run ./starling verify before committing code.

## Founder direction on the metaphor (2026-12-04) — SUPERSEDED for the stage
Founder, later the same night: "i hate sledge implementation, please reverse it to birds". The stage goes back to birds on the wire (no sled, rider, gangline, tuglines or beads). Earlier note kept for history:
"a sledge of starlings": the starlings are harnessed to the founder's sled and carry it through the sky ("we are flying
because they are in our sledge"). Keep the Starling name and birds. Lead bird at the front of the team; every bird on one
gangline (the board); the human is the rider on the sled who steers. Harness = literal (Claude Code / Codex / Antigravity).

## Handover 2026-12-04
loki -> @movu (visual build), bali -> @kazu (orchestration): restarted without sandbox (founder: codex --yolo). Their sessions could not be resumed (hcom kept the sandbox flags), so fresh birds took over from the threads and the uncommitted files in the tree.

## Review and result
2026-12-04: every queue item 4-23 done, each accepted by the lead and by the outside judge (work/queue/judge-ABD.md #10723, judge-C.md #10765, lead rows #10824). Founder decisions still open: license (rec. Apache-2.0) and publishing a fresh allowlisted tree; Codex weekly limit at ~6%.
