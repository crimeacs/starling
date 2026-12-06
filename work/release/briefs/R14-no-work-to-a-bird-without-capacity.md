# R14: no work goes to a bird whose harness is out of capacity

Founder, 2026-12-06 22:13Z, bainbio board: "why are we assigning tasks to bird without credits". Screenshot: card
"Dissect Bio Slide template" in Doing, owned by @volu; hover on @volu: "Grounded · Codex · gpt-6.2-sol · Out of
Codex capacity · resets Thu 3:28 AM · From Codex usage limit error · just now".

What happened (journal #35902, #35922): the Antigravity lead spawned a Codex bird and dispatched to it at 22:11:36.
26 s later Codex returned a usage-limit error; Starling grounded the bird and opened a takeover request (that part
worked). But the same Codex account hit the same limit earlier today on other swarms' birds (reset 2026-12-10
08:28Z). Starling knew, per bird, and forgot per machine. And after the takeover the card still sits in Doing
under the grounded bird.

Wanted
1. Capacity is a fact about the harness account on this machine, not about one bird. Once a usage-limit error
   gives a reset time, it is kept (runtime file, with source and time read) until the reset time passes or a
   Codex/Claude turn succeeds after it.
2. While it holds: `./starling spawn codex` and `./starling up --codex N` say so and refuse (exit non-zero, one
   line: "Codex is out of capacity until Thu 3:28 AM; spawn claude or antigravity, or --force"), `./starling
   dispatch @codexbird` refuses the same way and names free birds on other harnesses, `./starling models` and
   `doctor` show it. --force overrides. The lead skill text (.agents/skills/starling-swarm/SKILL.md) tells a lead
   to check `./starling status` capacity before spawning. NOTE: SKILL.md has uncommitted edits by another session
   in the root checkout; make your change small and say which lines.
3. The board: a grounded bird holds no Doing card. Its card moves to To do "waiting for a free bird: @volu ran out
   of Codex capacity" until the takeover is claimed, then shows the new owner.
4. Same rule for Claude and Antigravity where the limit error gives a reset time; where it does not, ground for a
   stated default and say "reset time unknown".
Find first how capacity is read today (bridge/work-watch.mjs, bridge/swarm-work.mjs, bridge/orchestration.mjs)
and reuse it; do not add a second detector. Failing rules first with the real shapes of #35902/#35922 (scrub the
private file names). Never spawn a real Codex bird to test; use fakes. Never stop the bridge on 4399.
CANDIDATE first on thread release-capacity (short: where the fact lives today, what you add). Then build; sha to
ibis and the lead.
