# R12: a swarm that is working looks like it is working

Founder, 2026-12-06 21:17Z, on the mmofstrat board: "its another claudes session as lead, yet it looks stale and
not working, fix it please". Screenshot: 95%, 9/10, one card in Doing called "Readme", hover: "Idle now (no agent
active) · Updated 25m ago · Owner: Unclaimed · Reviewer: Claude Code #4 · #bt-wx · Deliverable: README.md ·
Idle-basin risk (3 rejections) · Changes requested"; six birds on the wire with no sign of work; "+30" hidden cards.

What was true at that minute (snapshot saved: work/release/evidence/R12/snapshot-mmofstrat-2117Z.json; journal
#33480..#34182):
- The lead (another Claude Code session, handle claudelead) dispatched to @btwx at 20:50:41Z (#33486) and had a
  wait armed. It was not idle; it was waiting on replies.
- @btwx was active (running a replay, status age 45 s) on thread bt-wx. It had posted progress at 20:59 (#33694)
  and 21:14 (#34182).
- @btquake delivered a deploy runbook at 21:04 (#33828) and submitted a branch to @btjudge (#33700); @btjudge
  ACCEPTED btecon's work at 21:04 (#33830); @btecon reported after-checks at 21:05 (#33884).
- The board: one non-done card, "Readme Work", thread bt-wx, owner null, reviewer btjudge, last event #33480,
  "Changes requested". The active bird has no activeCardId. None of the 21:00-21:14 work is a visible card.

So the board showed a 25-minute-old review state as the only live thing, with nobody on it. Find out why, on the
real journal (read-only), and fix what is wrong:
1. The work a bird is doing now has a card, owned by that bird, in Doing, and the bird points at it. btwx's
   progress messages on bt-wx should move/own the bt-wx card (or open the right one), not leave it "Unclaimed".
2. Fresh deliveries and verdicts (bt-quake, bt-econ) appear among the visible ten: say how the ten are chosen and
   why 21:04's work lost to older Done cards. Recent, unfinished work must win over old Done cards.
3. "Idle now (no agent active)" must not show while a bird of the swarm is active on that card's thread.
4. The lead: when the lead has dispatched and is waiting, the stage should say so ("waiting on @btwx · 27m"),
   not look like a bird doing nothing. All Claude leads share the hcom name claudelead (one row, "+1013"), so say
   what can be known per swarm about its lead and what cannot.
5. The card title "Readme" for a card whose task is a trading-strategy fix: the title should come from the task,
   not from the first file name.
CANDIDATE first on thread release-live: causes with the event ids that show them, and the smallest set of
changes. Then build with a failing rule first for each, replayed on the saved journal slice as a fixture (scrub
anything private: the other swarm's repo paths and strategy details stay out of fixtures; use shapes only).
Render before/after from a static harness (work/release/evidence/R4/edit-page.mjs pattern), never a second bridge.
Never stop the bridge on 4399. Do not message mmofstrat birds.

## Added 21:25Z, founder on the swarmblog board (reopened, 5/10)
"1) why noone is assigned to this? 2) Works ... is a real failure of transperency, we need to make things
intuitive, not obfurscated". Screenshot: cards titled "Work 8a114b3b" and "Work 4cd52888"; hover: "Doing · Idle
now (no agent active) · Owner: Unclaimed · Reviewer: Claude Code #2 · 1 counterfactual · #work-8a114b3b ·
Deliverable: 1-tim-urban.md · Message #34022 from @starling-work · Objection from Claude Code #2: two sentences in
Part 3 … · Changes requested".
6. No card is ever titled by an internal id. A card made from a Starling work item (thread work-<id>, sender
   starling-work) takes the item's own task text as its title ("Review Part 3 against Tim Urban's voice"), and its
   thread is shown as a detail, not as the name. Rule: no card title matches /^Work [0-9a-f]{8}$/ or contains a
   bare hex id, on the live journals of all swarms.
7. A card in Doing has an owner. For a work item: the bird the item was assigned to or that claimed it. For
   "Changes requested": the bird that has to make the changes, by name ("Changes requested of @x by @y"). If
   nobody holds it, it is not in Doing: it is To do and says "nobody assigned", and the scheduler is told (say
   whether main's utilization pass or the help ladder should pick it up; do not add a third assigner).
8. Hover text names birds by handle (@nano), not "Claude Code #2".

## Added 22:13Z, founder on the new bainbio board
"there is clearly work happening, but board is idle..." Screenshot at about 22:10Z: 0%, 0/0, "No tasks yet · The
lead's first task appears in To do", "Idle · 1m", "0m worked", four birds on the wire, while the Antigravity lead
had been working for 4m44s (spawning a judge and workers, editing PROJECT_ROOM.md, about to dispatch).
9. Before the first dispatch a swarm is not idle. From up/spawn until the first card: the stage says what is known
   ("Lead is setting up · 3 birds spawned · 4m"), birds just spawned read "ready", the clock counts from `up`.
   "Idle" needs a swarm that has had work. The Antigravity lead's state: use what the bridge can already read
   (agy trajectory / relay state); if it cannot be read, say "lead status not available", never "Idle".
