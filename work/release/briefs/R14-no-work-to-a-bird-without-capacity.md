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

## Added 22:16Z, founder, same board: "noone is claiming takeover, this is wrong"
Help lane shows "Takeover · @volu" with no claimant. Facts at 22:15:36Z: takeover dcfa82e2 opened 22:12:02
(#35922). In the 3.5 minutes after, the journal has NO message offering it to anyone. Birds: @kestrel (Claude,
spawned as the judge) listening and free; @milo (Claude) working; @falcon (Antigravity worker) launch_failed;
the lead is Antigravity. The card "Dissect Bio Slide template" still sits in Doing under grounded @volu.
5. A takeover is offered at once, by the same ladder as help (R8): a free bird on another harness now; else a busy
   bird (subagent); else the lead, who is told "nobody can take it: spawn a bird or reassign" with the command.
   Find out why nothing was sent here (was kestrel excluded as the judge? is a takeover not a ladder item? did
   the pass not run?) and show it on the real journal. If the only free bird is the reserved judge, the lead is
   told that in one message within a minute, not silence. One offer path, the ladder's; no third assigner.
6. A bird whose launch failed (@falcon "launch_failed") is shown as failed with the reason and the lead is told
   once; it is not drawn as a bird waiting on the wire.
