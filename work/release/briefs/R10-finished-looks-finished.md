# R10: a swarm that has finished looks finished

Founder, 2026-12-06, on the bainintro board: "bain swarm is clearly done (as indicated by lead chat) but board is
alive and it looks like it isnt done - fix it please". The lead (an Antigravity conversation) had given its final
answer an hour earlier. The board said 89%, 8/10, "Stalled · 23m", with three leftover cards: a Rider "Decision
needed on @demo (5th identical help request)", a candidate nobody judged, and a "Design Spec" card nobody was
assigned. The lead never ran `./starling end`. The bridge ends a swarm by itself only when every member has stopped
(endVanishedSwarms, bridge/live-starling-server.mjs). I ended bainintro by hand at the founder's word.

Make this not need a person:
1. Know that the lead has finished. Signals to study on the real data (read-only): the lead's conversation is idle
   and its last turn is a final answer (Antigravity: bridge/agy-trajectory.mjs reads the state; Claude/Codex leads:
   transcript last turn), no bird is active, nothing is in Doing, nothing was dispatched since. Say which signals
   are reliable and which are not, with the bainintro journal as the test case and at least one live swarm that is
   merely waiting (mmofstrat) as the case that must NOT read as finished.
2. Then the board says so: not "Stalled", but a quiet state such as "Finished? idle 23m" with what is left
   ("2 cards never started, 1 never judged"), and the swarm ends by itself after a grace period you propose
   (the end record freezes the board; a new dispatch or a new goal reopens it, as today). Leftover cards close as
   "never started" / "not verified" as the end already does. No message is sent to anyone that a finished swarm
   does not need.
3. The lead is told to end it: the skill and COLLABORATOR_BRIEF say "when you tell the rider the goal is done, run
   ./starling end --swarm <slug> in the same turn".
Tests with a counterfactual each; a read-only run on the live swarms that lists which would be ended and why.
Reply first with a CANDIDATE (signals, the grace period, what the board says), then build after my OK.
Never stop the bridge on 4399; never end a real swarm from a test.

## Added 22:35Z, founder on the swarmblog board: "just saw another stale swarm"
Screenshot: banner '@gona holds "Sync deep-dive archive & companion" and has not worked on anything for 35m',
"Stalled · 34m", 95%, 9/10, one card in Doing under @gona, six birds with ticks.
Facts (journal #35354..#35608, hcom list 22:33Z): gona finished at 21:52 and reported it (#35354, again #35571 as
CANDIDATE on thread work-17688f56 in answer to a "resume" nudge); @lozi ACCEPTED it at 21:57:51 (#35608, thread
work-ce99202d). All six birds listening since 21:57. The Antigravity lead last sent 42 min ago and has 12 unread
reports. So nothing is stalled at a bird: every bird delivered and the swarm waits for its lead.
Wanted:
a. The stall line never blames a bird whose last message on the card is a delivery or whose work has a later
   ACCEPT. When every bird has delivered and the lead has unread reports, the banner says so:
   "All 6 birds have reported · waiting for the lead (@x) · 12 reports unread · 35m", state "Waiting for lead",
   not "Stalled". This is the same family as your Idle / "Finished?" signals: one rule set, not a second.
b. The lead is nudged once through the path that reaches it (Antigravity relay), with the count and the oldest
   unread report. Use the existing lead-inbox/relay code; if it already nudged, show when.
c. The card itself (ACCEPT on a work-<id> thread not closing the reviewed card) is wren's R12 change; do not fix it
   twice. Tell wren the event ids.
Rule failing first on a scrubbed slice of this journal.
