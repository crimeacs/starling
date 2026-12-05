# Management science for swarm riding (founder research, 2026-12-05)

Founder-chosen core line (marked "key"):
> Let agents try things their own way. When one figures something out, help the others build on it.

Rider's job: notice when everyone is stuck on the same idea, when someone has found a better way, and when it is time to bring their work together.

## What management research says (human-team evidence; label it so, not proof for agent swarms)
1. Give each agent something it can move forward on: a clear outcome, room to decide how, and a clear reason to involve someone else (Galbraith, information-processing view; Lawrence & Lorsch, differentiation and integration). Example assignment: "Investigate why reconnecting creates duplicate events. Produce a reproducing test and a proposed fix. You can change the reconnect logic. Bring in the API owner if your fix changes delivery guarantees."
2. Work separately long enough to have something different to contribute, then compare notes (March 1991 exploration/exploitation; Bernstein, Shore & Lazer: intermittent interaction kept frequent discovery of excellent solutions in 3-person TSP groups). Correction: Mason & Watts (256 experiments, 16-person groups) found efficient networks outperformed. Goal = preserve independent search while making valuable information easy to use; slowing communication is only one lever.
3. Sharing evidence and sharing an explanation are different acts (Shore, Bernstein & Lazer, "Facts and Figuring": clustered networks gathered more diverse facts but fewer diverse theories). Rule: share what you found, show why you believe it, leave room for another explanation. Distinguish a discovery, a promising guess and a confident mistake.
4. Know whom to ask (transactive memory: groups shared more unique clues and solved more often when everyone knew who held extra information). Record what each agent actually investigated, not titles.
5. Turn discoveries into something another can work with (Carlile: boundary objects such as drawings and prototypes). A good handoff gives the next agent something it can inspect, test or change; e.g. "A reconnect can register the same listener twice. This test reproduces it. Removing the old listener fixes the test, but I haven't checked recovery after a timeout."
6. Decide who puts it back together (Heath & Staudenmayer, coordination neglect). The integrator checks compatible assumptions, agreed interfaces, combined checks, local improvements that break something elsewhere. Also Puranam on human-AI collaboration as organization design.

Evaluation question: did one agent's discovery change what another agent did, and did that improve the result?

## Field examples the founder gathered (case accounts and demos, not experiments)
- Jacob's Orrow (1,600+ agents over a week, 18 workflows, his counts): individually good places did not form a coherent world; he stopped, wrote lore, drew a map, removed misfits, resumed. "it's taste, said out loud, over and over." -> keep looking at what they are making together.
- Michael Makarov / Spacesheep: shared spaces where people inspect, comment, revise with agents; output shape matters (diagram, example, comparison). Spacesheep posts: Kanban + reviewer orchestrator; emergent shorthand in Sheep Town; proposal to run board arrangements side by side and keep what works (an idea, no results).
- Sessionpipe (+ sessionpipe-gui): adapters for Claude Code, Codex and Antigravity into one event stream, local search, session controls, macOS 13+. Related project to compare honestly.
- Nova Spivack's EOS (Dec 5): git-versioned project memory: work cards, dependencies, ownership, acceptance criteria, decisions, evidence; cross-harness. -> make sure the team remembers what it already figured out.

Three responsibilities: keep the work coherent; make progress understandable; preserve what the team learns.
