# Outline B: agentic swarms (miko, independent)

**Thesis:** An agentic swarm is not "more agents, so better answers"; it is a way of *organizing* AI agents (who explores alone, who builds together, who judges from outside) and it pays off only when the work splits into independent parts and success can be checked by something other than the agents themselves.

## Devil's advocacy (how the thesis changed)

- First framing: "swarms beat single agents because many minds cover more ground." Anthropic's +90.2% supports it.
- Challenge: that gain is on breadth-first research, on an internal eval; Anthropic itself says most coding is a poor fit; METR finds uplift only on verifiable, decomposable tasks and downlift elsewhere; MAST says gains on popular benchmarks are "often minimal"; MAD benchmarks say debate does not reliably beat self-consistency.
- Result: the post's spine is "structure and checks, not headcount". The headline number stays, but always with its scope and its price (about 15× the tokens of a chat).

## 1. What is an agentic swarm?

- Define terms first: an *agent* is a model that runs in a loop, calls tools, and decides its next step; a *swarm* (multi-agent system) is several such agents, each with its own context, working on one goal. Source: https://www.anthropic.com/engineering/multi-agent-research-system
- The simplest version: OpenAI Swarm defines an agent as instructions plus functions, and a *handoff* as a function that returns another agent ("execution will be transferred to that Agent"). It is labelled experimental/educational and replaced by the Agents SDK. Source: https://github.com/openai/swarm
- In production SDKs, handoffs are presented to the model as tools (`transfer_to_<agent_name>`), and by default the receiving agent sees the full history. Source: https://openai.github.io/openai-agents-python/handoffs/
- Most common shape, orchestrator-worker: a lead agent plans and spawns 3-5 subagents in parallel, then merges their findings. Source: https://www.anthropic.com/engineering/multi-agent-research-system
- Concrete local example: Starling runs real Claude Code, Codex and Antigravity sessions as one swarm with a lead, a message bus (hcom) and a live board. Source: `README.md` ("The picture", "How it works")
- Scope note for readers: "swarm" here means cooperating LLM agents, not swarm robotics or particle-swarm optimization (one sentence, no source needed; definitional).

## 2. How does a swarm work?

- Split, run in parallel, merge: the lead writes a plan, subagents search with tools in parallel and return condensed findings; a separate step adds citations. Source: https://www.anthropic.com/engineering/multi-agent-research-system
- Talk on a shared channel, not a relay: Starling birds post requests to a swarm board, one listening worker claims each, and the claim and reply stay inspectable. Source: `docs/swarm-work.md`; `README.md` (`./starling ask`, `./starling handoff`)
- Phases matter more than headcount. AMS proposes: *explore* apart (3 independent agents, each challenges its own belief), *prove* together (a small coupled team on one candidate), *judge* from outside (1 agent that did not build it, reruns decisive checks). Source: https://agent-sciences.org/blog/ams/
- Starling implements those phases as commands: `ams explore` (decoupled), `ams prove` (coupled), `ams judge` (independent; contributors excluded). Source: `starling` lines ~2188-2456; `README.md` table "What a swarm does differently"
- Write "finished" before anyone works: one goal plus an executable check in `PROJECT_ROOM.md` (this post itself is gated by `check.mjs`). Source: `README.md`; `work/blog-agentic-swarms/PROJECT_ROOM.md`
- Separate the maker from the checker in code: each bird works on its own git branch; merges need an approver who is not the author and pin the exact reviewed commit SHA. Source: `docs/git-flight.md` (rules 2-3)

## 3. What does a swarm buy you? (benefits)

- Breadth: a lead (Claude Opus 4) with Sonnet 4 subagents beat single-agent Opus 4 by 90.2% on Anthropic's internal research eval, mainly on breadth-first queries. Source: https://www.anthropic.com/engineering/multi-agent-research-system
- Speed: parallel subagents and parallel tool calls "cut research time by up to 90% for complex queries". Source: same Anthropic post
- Room to think: each subagent has its own context window, so total information can exceed one window. Source: same Anthropic post
- Diversity, if you protect it: agents kept apart gave the same wrong answer 11% of the time vs 33% when they read each other every turn (25 MathArena problems, small models). Source: https://agent-sciences.org/blog/ams/
- Structure compounds: on the 23 hardest ArXivMath problems, independent agents solved 35%, the coupled prover alone 57%, the full explore/prove/judge system 78%. Present as AMS's result, not Starling's. Source: https://agent-sciences.org/blog/ams/ ; `README.md` makes the same disclaimer
- Debate can catch errors: multiple instances proposing and debating answers improved reasoning and reduced hallucinations (abstract claim). Source: https://arxiv.org/abs/2305.14325

## 4. What does it cost? (limits)

- Tokens: agents use about 4× the tokens of chat; multi-agent systems about 15×; token usage alone explained 80% of performance variance on BrowseComp. So part of "swarm gains" is just "spent more". Source: https://www.anthropic.com/engineering/multi-agent-research-system
- Poor fit for tightly coupled work: tasks needing shared context or many dependencies, and most coding, are "not a good fit ... today". Source: same Anthropic post
- Errors spread: METR found swarms beat a matched-token best-of-k control mainly on verifiable, decomposable tasks (nanoGPT); on tasks where agents had to invent their own verification, they propagated wrong assumptions and larger swarms overestimated their own performance more. Source: https://metr.org/blog/2026-11-20-q4-2026-capability-update/ (Appendix J)
- Coordination failures are common and named: MAST catalogs 14 failure modes in 3 groups (system design, inter-agent misalignment, task verification) from 1600+ traces; performance gains on popular benchmarks are "often minimal". Source: https://arxiv.org/abs/2503.13657
- Debate is not a free upgrade: MAD systems "do not reliably outperform" self-consistency/ensembling and are sensitive to tuning; once a model is confident it stops generating new ideas (degeneration of thought). Sources: https://arxiv.org/abs/2311.17371 ; https://arxiv.org/abs/2305.19118
- Practical overhead: early agents spawned 50 subagents for simple queries and duplicated each other's searches; a judge that approves a commit still needs a human to say what "finished" means. Sources: Anthropic post; `README.md` ("Swarms are not free wins"), `docs/git-flight.md`
- Close with a decision rule (synthesis, no new numbers): use a swarm when the work splits, the stakes justify ~15× tokens, and there is an outside check; otherwise use one agent.

## Two claims this post deliberately does NOT make

1. **"Starling swarms outperform single agents by X%."** Starling has no published benchmark of its own yet; `README.md` says the 35%→78% figure is AMS's result and `docs/benchmark-plan.md` is a plan, not a result. Any Starling performance number would be invented. (Good counterfactual for the judge.)
2. **"More agents means better results" / "swarms are now the best way to write code."** Contradicted by the sources: Anthropic says most coding is a poor fit today; METR saw no clean relationship between swarm size and uplift and saw scores fall as swarm size grew on Train a Program; MAST reports minimal gains on popular benchmarks. Also avoided: restating the 90.2% as a general "swarms are 90% better" (it is one internal eval, breadth-first research).

## Notes for the drafter

- Number hygiene for `check.mjs`: every %/× sentence carries its link inline (e.g. the 15× and 4× must sit in a linked sentence).
- METR wording: say "best-of-k control with matched token spend", not "equal-token independent attempts" (README's phrasing is looser than the source).
- arXiv items were read at abstract level only; cite only abstract claims.
- Headings that pass `check.mjs`: "What is an agentic swarm?", "How does a swarm work?", "What a swarm buys you", "What it costs: the limits".
