# PROJECT ROOM: swarm management (swarm `manage`)

Lead: Claude Code (claudelead). Created 2026-12-04.

## Goal
Let the founder manage swarms from the stage: close tabs, reorder and find swarms, and end or reopen them safely

## Founder request (2026-12-04)
"we should have much better swarm management, e.g. allow me to close tabs" (screenshot: the swarm tab strip, 7 tabs incl. 4 ended ones, overflowing the window)

## Finished means
- Each tab has a close (x) on hover/focus. Closing an ENDED swarm archives it from the strip (data kept, journal untouched); closing a LIVE swarm asks first and offers "Hide tab" (birds keep working) or "End swarm" (existing auth-gated stop, confirm + goal epoch)
- Undo toast after close; an "Archived (N)" menu at the end of the strip restores any tab; state persists server-side (survives reload/restart), also `./starling swarm hide|show|list`
- The strip never overflows: ended swarms collapse behind the overflow menu first; keyboard accessible
- Never hides or ends mmof by default/accident; tests + ./starling verify; screenshots; outside judge with one counterfactual

## Work
| Task | Owner | State | Artifact |
|---|---|---|---|
| Close/hide/archive tabs + overflow + undo + CLI (Mobbin refs first) | @kazu | in review #11128: 7a5dafb (lead saw it live) | work/manage/evidence/ |
| Outside judge | @zulu (Claude; Antigravity judge offline) | in progress | |

## Git rules
Same as work/queue/PROJECT_ROOM.md: commit your own paths only, never stash/reset/rewrite, never push.
