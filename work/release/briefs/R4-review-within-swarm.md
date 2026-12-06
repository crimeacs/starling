# R4: waiting reviews are the swarm's job, not the rider's

Founder, 2026-12-06 (screenshot of swarm `edit`: "Needs Attention · 9 waiting · Wick (changes requested) · Slices (changes
requested) · Drop (changes requested) · Click to filter board to stuck tasks", Review lane 9 cards, Done 0, 0/10):
"its not my attention they will get, we need to deal with it within a swarm".

## What is wrong
1. Nine cards sit in Review and nothing in the swarm is asked to review them. They only move if the lead remembers to
   run a judge. Several are small lead dispatches whose owner already replied with a sha ("Wick follow-up", "Drop rider
   alert issue", "EDIT-E r2 fixes"); several were in fact judged (vire: VERDICT ACCEPT for wick 2eedef3 and sable 99d7ec4,
   both merged to main) and still show 0 done.
2. The board raises this as "Needs Attention" with a warning triangle and a count, which reads as a call on the rider.
   The rider's attention is for Rider cards only (`ask --human` / `escalate`).
3. Labels like "Wick (changes requested)" are the first word of a card title plus a state nobody set: find where
   "changes requested" comes from and whether it is true.

## Build
- Find how a card reaches Review and Done and where "Needs Attention"/"waiting"/"changes requested" are computed
  (grep ui/flock-stage.mjs, ui/swarm-ui.mjs, adapter/visual-beats.mjs, bridge/orchestration.mjs, bridge/swarm-work.mjs,
  bridge/stalls.mjs). Reproduce with the live `edit` swarm: `curl -s 'http://127.0.0.1:4399/api/snapshot?swarm=edit'`
  (read-only; never restart or stop the bridge on 4399).
- A card that waits in Review gets a reviewer from inside the swarm without the lead doing anything: Starling opens a
  review request in the work queue for a free bird that is not the card's owner (prefer a different provider, prefer a
  bird already acting as judge on that swarm), carrying the card title, thread, artifact and the owner's last reply, and
  asking for VERDICT: ACCEPT or REJECT with one counterfactual. One request per card and per submitted head; a REJECT goes
  back to the owner on the same thread; an ACCEPT (and a merge receipt, if the card has a branch) moves the card to Done.
  A verdict already given on the card's thread by a non-owner must count, so the edit swarm's judged cards read Done.
- The warning: Review cards waiting on a bird are shown as the swarm's queue ("9 in review · 3 with @vire · 6 unassigned"
  or similar, plain colour), never as "Needs Attention". Only Rider cards and things truly stuck with no bird able to act
  (no eligible reviewer, everyone out of capacity) use the warning, and then it says what the rider must decide.
- Titles in the summary use the card's real title, not its first word.
- Tests for each rule + COUNTERFACTUAL that they fail on main. Judge the board from a rendered screenshot of
  `./starling demo` and of the live edit swarm page (Playwright:
  PLAYWRIGHT_MODULE=/Users/anovosel/.claude/plugins/marketplaces/playwright-skill/skills/playwright-skill/node_modules/playwright/index.mjs).

## Rules
Own branch, commit only your paths, "item R4: ...". @finch is changing bridge/swarm-capacity.mjs and adding a takeover
request next to reconcileStallHelp in bridge/swarm-work.mjs (R1); @wren is changing the murmuration button in
ui/cockpit-client.mjs and ui/flock-stage.mjs (R2). Keep your edits away from those functions and tell me if you must
touch the same lines. ui/demo.html is generated (see ui/README.md). Do not touch docs/*.md or README.md.
If the right design is bigger than this brief, send me your plan first (CANDIDATE: ...) and then build it.
Reply with sha, screenshots, test output, and what is not done.
