# Founder direction v3 (2026-12-05 22:50) — verbatim notes, pasted by the founder

> Status of the research claims below: gathered by the founder with another assistant. Treat every study,
> number and quote as a LEAD until verified in `SOURCES-v3.md`. X posts: Orrow (Jacob) and Makarov/Spacesheep
> were recovered by that assistant; Nova Spivack's exact X post was NOT recovered — do not attribute anything
> to it. EOS is his separate public announcement/repo.

## The core line (founder marked as key)
**Let agents try things their own way. When one figures something out, help the others build on it.**

Longer form: *The art of swarm riding is to increase useful independence while keeping useful discoveries able to travel.*
Shorter: *Let them think for themselves and learn from each other.*
The human's job: *Your job is to notice when everyone is stuck on the same idea, when someone has found a better way, and when it's time to bring their work together.*

Requested: human language. Management science is the backbone; swarm research supplies evidence and limits.

## Management-science backbone (leads)
- Differentiation and integration — Lawrence & Lorsch (1960s): let specialists work differently while making their work fit.
- Exploration–exploitation — James March: refinement of the current approach crowds out search for better ones.
- Puranam: human–AI collaboration as an organization-design problem (division of work, combining contributions, arranging learning). Conceptual framework, not proof of an architecture.
- Components vs same-bug investigations need different organization (interfaces vs preserved hypotheses).

1. **Give each agent something it can move forward on.** Galbraith, information-processing view: the less predictable the task, the more decisions/info exchange needed; two responses: make work more self-contained, or increase coordination capacity; routing every exception upward overloads the hierarchy. Translation: *Give each agent a clear outcome, room to decide how to reach it, and a clear reason to involve someone else.* Example assignment: "Investigate why reconnecting creates duplicate events. Produce a reproducing test and a proposed fix. You can change the reconnect logic. Bring in the API owner if your fix changes delivery guarantees." (engineering application, not an experimentally established best prompt)
2. **Let people develop ideas before comparing notes.** March. Bernstein, Shore & Lazer: 3-person groups, traveling-salesperson problems, constant / intermittent / no social influence; intermittent preserved frequent discovery of excellent solutions with relatively high average performance (narrow task + group size). Hypothesis: *Work separately long enough to have something different to contribute. Then compare notes.* Correction: Mason & Watts, 256 experiments, 16-person groups: efficient information-spreading networks outperformed less efficient ones in their setting. So: preserve independent search while making valuable information easy to use; slowing communication is only one intervention, sometimes a poor one.
3. **Sharing evidence and sharing an explanation are different acts.** Shore, Bernstein & Lazer, "Facts and Figuring", 16-person networks: more clustered networks collected more diverse information but generated less diverse theories. Evidence update vs conclusion update example (log + test vs "everyone focus there"). Rule: *Share what you found, show why you believe it, and leave room for another explanation.* Distinguish a discovery, a promising guess, and a confident mistake.
4. **Make it easy to find the person who knows.** Transactive memory. Mystery-clue experiment, 3-person groups: more unique clues shared and correct suspect identified more often when everyone knew which member had extra info on each suspect; privately telling individuals did not help. *People need to know whom to ask.* Record of actual work ("has checked the three places where this interface is used") beats titles ("architect").
5. **Turn discoveries into something another person can work with.** Carlile, product development, year-long ethnography: shared objects (drawings, prototypes) helped specialists expose and work through dependencies. *A good handoff gives the next agent something it can inspect, test, or change.* Example handoff: "A reconnect can register the same listener twice. This test reproduces it. Removing the old listener fixes the test, but I haven't checked whether it changes recovery after a timeout."
6. **Assign the work of making everything fit.** Heath & Staudenmayer, coordination neglect (conceptual chapter): people focus on dividing work and improving components, underestimate integrating them. *Whenever you divide the work, decide who will put it back together.* Integrator questions: compatible assumptions? agreed interface? combined result passes checks? local improvement broke something elsewhere? Sometimes resolve/integrate before adding more parallel work.

## The rider (worked example)
Three agents on a production bug: retries / database / client reconnect. Same goal and evidence, no single shared diagnosis up front. DB: writes are idempotent (rules out explanations). Client: test showing duplicate event delivery. Retry: conditions that trigger it. Then converge: someone combines evidence, chooses a fix, checks it solves the original problem. The rider decided what to investigate separately, what to share, when to bring work together — a management contribution even with zero code written.
Evaluation question: **Did one agent's discovery change what another agent did — and did that improve the result?** (closer to collaboration than counting messages or busy agents)

## What transfers vs needs testing
Confident: management research identifies the questions (divide work; who decides what; what info each needs; how discoveries become usable; who resolves conflicts and integrates). Precise answers for Claude Code / Codex / Antigravity need experiments; cited studies are theory, field observation and controlled human tasks — not a cadence or team size for mixed-harness swarms. Be selective: task-dependency / information-flow research transfers; motivation, status, fear need extra justification. "Learning from another" = revising a plan or using a newly available test, not retraining.

## Suggested frame
Keep the core line, then: "That sounds like managing a team, because it is. You need to give people useful work, let them make decisions, help them exchange what they learn, and make sure their contributions fit together. Management researchers have spent decades studying these problems. AI gives us a new setting in which to apply those ideas. We can create another participant quickly. We still have to decide what it should do, what it needs to know, and how its work will help everyone else."
Practical sections: Give each agent a clear job. / Leave room for different approaches. / Share findings people can use. / Know whom to ask. / Decide who brings the work together.

## Practitioner cases (leads; case accounts, not experiments)
- **Orrow (Jacob, X):** explorable game world, 1,600+ agents over a week, 18 workflows, largest 281 agents (reported counts, not simultaneous). Places were individually interesting but not a coherent world; he stopped, reconsidered, developed inhabitants/history, wrote lore, drew a map, changed/removed misfits, then resumed. Quote: "it's taste, said out loud, over and over." Takeaway: *Give agents room to make things. Keep looking at what they are making together.*
- **Makarov / Spacesheep (X):** "355 hours of reading in a week" (his account, method unexplained). Put agent work into shared spaces people can inspect, comment on, revise with agents; output shape matters (diagram, working example, comparison). Takeaway: *Make it easy to see what the swarm has figured out.* Criteria: understand what changed; inspect evidence behind a claim; notice contradiction/missing piece; give feedback on the exact thing. Spacesheep posts: Kanban + orchestrator reviewing to Done (described, not evaluated); Sheep Town agents developing abbreviations (convention; value unmeasured); idea of packaging orchestration approaches as skills and running board arrangements side by side (proposal, no results). "When agents work together for a while, they may develop habits of their own. We should check which habits help."
- **EOS (Nova Spivack, separate announcement + repo; NOT the linked X post):** project memory in Git-versioned files: work cards, dependencies, ownership, acceptance criteria, decisions, evidence; atomic claiming on one machine; flags evidence when referenced files change; recommends worktrees. Caveats: a claim does not lock files; unchanged evidence is not necessarily correct. Takeaway: *Make sure the team remembers what it has already figured out.*
- **Sessionpipe** (session visibility/control across Claude Code, Codex, Antigravity): product/reuse decision for Starling, NOT blog material.

Three added responsibilities: keep the work coherent (Orrow) · make progress understandable (Spacesheep) · preserve what the team learns (EOS).

Suggested paragraph: "Let agents try things their own way. When one figures something out, help the others build on it. Then look at what you're making together. Do the pieces fit? Can you understand why the agents made their choices? Will the next agent know what has already been tried? This is where managing a swarm starts to resemble managing any ambitious project: give people room to work, make their discoveries useful to each other, and keep checking the result."
