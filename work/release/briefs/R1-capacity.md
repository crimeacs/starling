# R1: detect a bird that ran out of capacity, and move its work

Founder, 2026-12-06 (screenshot of @kira, Codex, "Stalled · No step for 11m · Weekly limit unreported by Codex · 0 tokens"):
"we should be much better at detecting that agents run out of tokens and reassigning work to someone else".

## What happened (verified)
kira's Codex account was out of credits. Its transcript
(~/.codex/sessions/2026/12/06/rollout-2026-12-06T09-32-06-01a24bc4-*.jsonl) ends with:
- event_msg token_count with rate_limits {limit_id:"premium", primary:null, secondary:null, credits:{has_credits:false,balance:"0"}}
- event_msg task_complete with error {message:"You've hit your usage limit. ... try again at Dec 10th, 2026 3:28 AM.", codex_error_info:"usage_limit_exceeded"}, last_agent_message null
`createCodexCapacityReader` (bridge/swarm-capacity.mjs) only reads weekly-percentage token_count records, so capacity stayed
"unknown", the board said "Working ... no sign of life", a generic stall help card went to a peer 10 minutes later, and
the task (dispatched directly by the lead, not through the work queue) was never moved. Same thing happened to @lumo.

## Build
1. Detection (bridge/swarm-capacity.mjs): the Codex reader also treats the transcript's latest turn outcome as evidence.
   A final `event_msg` / `task_complete` whose structured `error.codex_error_info` is `usage_limit_exceeded` (read only that
   structured record, never model text or a quoted example) means state `exhausted`, source "Codex usage limit error".
   Parse "try again at <date>" as the machine's local time for `resetsAt` (Codex prints local time; say so in a comment);
   once it is past, or a later turn completes without that error, the bird is available/unknown again. Keep the cache.
   Check whether Claude Code birds have the equivalent gap (a headless turn ending in "You've hit your limit") and say
   what you found; fix it if the evidence is as structured as Codex's, otherwise report.
2. The board must say it plainly: the bird reads Grounded / "Out of Codex capacity · resets Thu 3:28 AM", not "Stalled".
   Find where the tooltip and state come from (ui/swarm-ui.mjs weeklyCapacityLabel, ui/flock-stage.mjs ~4534,
   bridge/orchestration.mjs fillCapacities sets state 'blocked' only for Antigravity today).
3. Reassignment (bridge/swarm-work.mjs, next to reconcileStallHelp; called from bridge/orchestration.mjs): queue items a bird
   had claimed are already re-queued with avoidProvider. Add the missing case: an exhausted bird that holds an open board
   card that is NOT a queue item (direct dispatch). Open one takeover request per (bird session, card), at once (no 10 min
   wait), excluded from that bird and avoiding its provider, saying who ran out, until when, which card, the thread, and
   the original assignment text if the card/event carries it, so a peer can do the work rather than "check the blocker".
   Never open a second one for the same session+card; close nothing the bird did. Tell the lead once (one message from
   starling-work on the card's thread) so the lead knows the work moved.
4. Tests: unit tests for the reader (the two records above as a fixture; a later clean turn clears it; a quoted error in a
   user message does not trip it), for the takeover (opened once, right provider avoided, not for queue items), and the
   label. COUNTERFACTUAL: show each new test fails on main's code.

## Rules
Own branch (you are in .worktrees/<you>). Commit only your paths, message "item R1: ...". Do not touch docs/*.md or
README.md (another swarm is editing them). ui/demo.html is generated: run the ui build the repo uses if you change ui/*.mjs
(see ui/README.md "Rebuild and test"). Run the tests you touch plus `node validation/claude-limits.test.mjs`,
`node validation/orchestration.test.mjs`. Reply with the sha, what changed, test output, and anything not done.
