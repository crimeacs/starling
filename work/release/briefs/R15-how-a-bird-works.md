# R15: how a bird works (the swarm's working values)

Founder, 2026-12-06 23:05Z, with a slide of four mindsets (be curious, growth mindset, be proactive, be a team
player): "lets instill those values into the starling, i think this swarm have highest chances of success".

The slide is the founder's reference, not our text: do not copy its sentences, its headings as a set, or name its
source anywhere in the repo. Turn each value into what a bird DOES, in Starling's own words and mechanics, so a
bird reading its brief behaves that way and a rider reading the README sees why the swarm works.

The four, as behaviour (starting point; improve it):
1. Curious. Ask when you do not know: a question to the bird that knows, or the help board, beats a guess. Try a
   second approach before settling (explore says CANDIDATE before reading peers). Look at how the thing is used
   before changing it.
2. Learns from review. A REJECT is information, not a fight: fix the cause, say what you changed, and write the
   lesson where the next bird finds it (the room's decisions, a test, memory). Report your own mistakes first
   (as dipper did with its mutant runner today). Be bold: propose the larger fix when the small one hides the
   cause, and say it is a proposal.
3. Proactive. Do not wait to be asked: report progress, say when you are free, pull the next queued item, tell the
   lead what you noticed outside your slice, bring in the bird or the source that knows. Never end a turn silent.
4. Team player. Say what you need and what you are doing; take a help request when you are free, however small;
   hand over with facts, artifact and next step; give your view even when not asked, once, with evidence.

Where it goes (find the real places; these are the ones I know)
- templates/COLLABORATOR_BRIEF.md: the text every spawned bird reads. A short section, at most 12 lines, each line
  a behaviour with the Starling command or marker that carries it. No slogans.
- .agents/skills/starling-swarm/SKILL.md: what the lead does to make it true (asks for candidates, thanks a
  self-reported mistake, keeps birds fed). Another session has uncommitted edits in that file in the root
  checkout: keep your change to one small block and name the lines.
- The spawn prompt / first message a bird gets (bridge/spawn-launch.mjs or wherever the brief is injected): check
  it actually reaches Claude, Codex and Antigravity birds; say where each reads it.
- README.md or docs/riding-a-swarm.md: three or four sentences for the rider on how birds are asked to work, tied
  to the core line "Let agents try things their own way. When one figures something out, help the others build
  on it." Style bar: work/edit/BRIEF.md and ROUND2.md (plain, no triplets, no bold-label bullets).
- Make one of them checkable, not just words: pick the behaviour that most often failed today on the live boards
  (a bird finishing and saying nothing to the lead; a free bird not saying it is free) and say which existing
  mechanism enforces it, or propose the smallest one. Do not build a new mechanism in this slice; propose it.
Done: CANDIDATE first on thread release-values (the lines you would add, where, and how a bird of each harness
receives them). Then commit on your branch; cli-regressions and any test that pins the brief text; ibis judges
(does a fresh bird given only the brief behave differently: one small probe with a real Claude bird on a toy task
is allowed, no Codex).
