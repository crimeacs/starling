# R7: an assignment that did not arrive must not look like an assignment; idle birds must not stay idle

Founder, 2026-12-06 (screenshot of swarm `bainintro`: card "Pre-build Reusable PPTX Cleaning", To do, "Not started ·
assigned to @bainintro-neon", the bird sitting idle): "i noticed that parallelism is not very high, why is this agent
idling instead of working in parallel?"

## What happened (verified)
The lead's dispatch #27039 (16:10:21Z) to the Antigravity peer bainintro-neon was never delivered. runtime/live-starling-bridge.log:
"[agy-relay] failed for bainintro-neon (#27039): Command failed: .../language_server agentapi send-message ...".
The same for #26852 and #27133. relayToOfficialAntigravity (bridge/live-starling-server.mjs ~553-600) tries once with a
10 s timeout, logs err.message (the command line, not stderr), never retries, and tells nobody. runtime/agy-ls-env.json
was refreshed at 16:13:08Z, after the send: the attempt very likely used stale language-server address/token (or hit the
bridge restart). Re-running the identical command by hand at 16:18Z succeeded in 0.4 s. Meanwhile the board said
"assigned" and the lead believed the bird was working.
In the same swarm: the Claude bird `demo` sat "blocked · approval" (a permission prompt in a headless session) and the
Codex bird was out of capacity (R1 now shows that). So one of three workers was actually able to work.

## Build
1. Relay reliability: on failure, refresh the LS credentials (getLsCredentials source) and retry with backoff
   (e.g. 2 s, 5 s, 15 s, 45 s; wall-clock bounded; still serialized per conversation; never duplicate a delivered
   message: keep the relayedKeys dedup). Log stderr/stdout tail, not the prompt. Do not hammer a dead LS: respect the
   existing LS backoffs (AGY_* constants) and stop when the conversation is gone.
2. Truth on the board: a message whose relay has not succeeded is "not delivered yet" (card and bird tooltip say
   "Not delivered to @x · retrying" then "Could not deliver to @x"), never "assigned". After the last retry fails,
   Starling tells the sender once on the same thread ("#27039 did not reach @x: <reason>. Re-send or assign another
   bird") and, if the card is a board card with no other owner, offers it to the swarm the way R1's takeover does
   (bridge/swarm-work.mjs reconcileTakeovers, now on main) so a free bird can do it.
3. Headless approval prompts: find how state "blocked · approval" is detected and what happens next (bridge/stalls.mjs
   waits; reconcileStallHelp). A headless bird waiting on a permission prompt can never proceed by itself. Propose and
   build the smallest safe thing: tell the lead at once with the exact tool/command asked for (if the transcript or
   hcom status carries it), and count it as "cannot work" for takeover after a short grace. Never auto-approve.
4. Idle capacity while work waits: when a swarm has To do cards (or review/takeover items) and a live, free bird with
   capacity that is not their owner, and the lead has not dispatched for N minutes (pick and justify), Starling nudges
   the lead once with the idle birds and the waiting cards. Check what already exists (integration reminder, stall
   help 'idle-work', scheduler planAssignments) and reuse it; pipit's R4 (bird/pipit, being judged) adds a review queue
   and orders planAssignments by item.prefer: base on main, and tell me before touching the same functions.
5. Tests for each + COUNTERFACTUAL on main. A fake agentapi executable that fails N times then succeeds is the fixture
   for 1 and 2 (see bridge/agy-backoff.test.mjs startFixture for the pattern).

## Rules
Own branch, commit only your paths, "item R7: ...". The root checkout has someone else's uncommitted edits in
bridge/live-starling-server.mjs, bridge/swarm-work.mjs and starling: you work in your own worktree, so they do not
affect you, but keep your diff in those files tight. Never run `hcom agy`/`hcom antigravity`, never
`hcom listen --name <peer>`, never kill or restart Antigravity or its language server, never stop the bridge on 4399.
Do not send test messages into real Antigravity conversations. Do not touch docs/*.md or README.md.
Send CANDIDATE: your plan first if 3 or 4 turn out bigger than a day's work; otherwise build. Reply with sha + evidence.
