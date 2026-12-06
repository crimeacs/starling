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
