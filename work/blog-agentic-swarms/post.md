# Agentic swarms: an organization chart, not a headcount

Put several AI agents on one problem and it is tempting to assume the answer gets better in proportion to the number of agents. The published evidence says something narrower. A swarm is a way of *organizing* agents: who explores alone, who builds together, and who checks the result from outside. In published experiments it helped most when the work split into independent parts and something other than the agents could check the result; elsewhere, results were mixed or worse.

This post explains what a swarm is, how one runs, and what it buys and costs. Where it describes Starling, the open-source tool we use to run swarms of coding agents, it cites the file in the Starling repository that the claim rests on.

## What is an agentic swarm?

Start with the smaller word. An **agent** is a language model running in a loop: it reads a goal, chooses an action such as searching the web or running a command, looks at the result, and decides what to do next.

An **agentic swarm**, also called a multi-agent system, is several such agents, each with its own working memory (its *context window*, the text the model can see at once), cooperating on one goal. (This is unrelated to swarm robotics or to "particle swarm" optimization, which share the name.)

The simplest version is almost a programming pattern. OpenAI's Swarm library defines an agent as a set of instructions plus the functions it may call, and a **handoff** as a function that returns another agent: "execution will be transferred to that Agent." OpenAI labels the library experimental and educational and points users to its Agents SDK instead ([OpenAI Swarm on GitHub](https://github.com/openai/swarm)). In that SDK, a handoff appears to the model as one more tool, named like `transfer_to_<agent_name>`, and by default the receiving agent sees the whole conversation so far ([OpenAI Agents SDK, Handoffs](https://openai.github.io/openai-agents-python/handoffs/)).

Anthropic's research system uses an **orchestrator-worker** shape. A lead agent reads the request, writes a plan, and starts several worker agents, typically three to five, that search in parallel and report their findings back. The lead merges them into one answer ([Anthropic, "How we built our multi-agent research system"](https://www.anthropic.com/engineering/multi-agent-research-system)).

Starling takes the same idea to coding. It runs real sessions of Claude Code, Codex and Antigravity (three different coding-agent programs) as one swarm, which it calls a flock of "birds": a lead plus workers, all connected by a local message bus called hcom and shown on a live board in the browser (Starling `README.md`, "The picture" and "How it works").

## How does a swarm work?

The mechanics are easiest to follow with one small job. Starling's quickstart uses this one: add a dark-mode toggle to an app, and make it remember the user's choice (`README.md`, "60-second quickstart"). One agent could do this alone. Here is what changes when a swarm does it.

**1. Write down "finished" before anyone works.** The lead writes a short brief, `PROJECT_ROOM.md`, with one goal and a check that can be run: for the toggle, that the theme switches and the choice survives a page reload. Everyone builds toward the same definition of done (`README.md`, table "What a swarm does differently"). This post was produced the same way: its brief sets a word range and required headings, and a small script, `check.mjs`, fails the draft if they are missing.

**2. Explore apart.** The lead sends the problem to two or three agents separately. Each is told to work "without reading peers' in-progress drafts," to argue against its own first idea, and to reply with one candidate plan plus one fallback (Starling's `ams explore` command, in the `starling` CLI). For the toggle, one agent might propose a CSS variable switch saved in local storage; another might find the app already has a settings store and propose using it. The separation is deliberate, for reasons covered under limits below.

**3. Commit to one candidate and build together.** The lead picks the winner and sends it, with a focused brief, to a small build team (`ams prove`). The losing plans are dropped so the builders work from one plan, not from the whole debate. This mirrors the phases proposed by Agent Management Science (AMS), a research program that applies findings from human management science to agent teams: explore with independent agents, prove one candidate with a small collaborating team, then judge ([AMS, Agent Sciences Research Initiative](https://agent-sciences.org/blog/ams/)).

**4. Ask for help on a board, not through a relay.** A stuck agent posts a request with the files involved and the evidence it wants back. One listening worker claims it, replies on the request's thread, and the claim and reply stay on the board for anyone to read (`docs/swarm-work.md`).

**5. Judge from outside.** A judge that did not build the change reviews it. Starling's `ams judge` command refuses a judge who contributed to the work, and tells the judge to rerun the decisive check plus at least one **counterfactual probe**: a deliberately wrong case the check ought to catch. For the toggle, that is a version that changes colors but forgets the choice on reload; if the check passes it, the check is broken. The judge answers ACCEPT or REJECT with evidence (`starling`, `ams judge`).

**6. Merge only what was reviewed.** An agent started with Starling's `--worktree` option works on its own git branch. A merge into the main branch needs an approver who is not the author, and the approval names the exact commit reviewed; if the agent commits again afterwards, the merge is refused until the new commit is reviewed (`docs/git-flight.md`, rules 2 and 3).

## What a swarm buys you: the benefits

**Breadth.** Parallel workers can chase several leads at once. Anthropic reports that a lead agent on Claude Opus 4 with Claude Sonnet 4 workers outperformed a single Opus 4 agent by 90.2% on its internal research evaluation ([Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system)). Two qualifiers belong with that number every time it is repeated: it is one company's internal test, and Anthropic says such systems excel especially at "breadth-first" questions that split into independent directions.

**Speed.** Running workers and their tool calls in parallel cut research time by up to 90% on complex queries, by the same account ([Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system)).

**More room to think.** Each worker has its own context window, so a team can read more material than fits in any single window, and the lead receives only each worker's findings ([Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system)).

**Real alternatives, if you keep agents apart.** In an AMS experiment on 25 MathArena problems with teams of eight small open-model agents, the share of agent pairs giving the *same wrong answer* was 33% when agents read a peer's work every turn, against 11% when they worked independently ([AMS](https://agent-sciences.org/blog/ams/)). Sharing raised agreement in both directions: right and wrong. Separate exploration keeps genuinely different options on the table until there is evidence to choose between them.

**Structure that adds up.** On the 23 hardest problems in the ArXivMath benchmark, AMS reports that independent agents solved 35%, a collaborating proof team alone solved 57%, and the full explore, prove and judge system solved 78% ([AMS](https://agent-sciences.org/blog/ams/)). That is AMS's result on its own math system, not a measurement of Starling; Starling's README says so explicitly.

**Work you can inspect.** Because requests, replies, handoffs and verdicts go through one board, a person can trace who built a change, who reviewed it, and what evidence the verdict cited (`README.md`, "What you see on the board").

## What it costs: the limits

**Tokens.** A *token* is a chunk of text a model reads or writes, and it is what you pay for. Anthropic measured agents using about 4× the tokens of a chat, and multi-agent systems about 15× ([Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system)). In its analysis of the BrowseComp benchmark, token usage alone explained 80% of the variation in performance ([Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system)). So before crediting the coordination, compare against a single agent given the same budget.

**A poor fit for tightly coupled work.** Anthropic says tasks where every agent needs the same context, or where agents depend heavily on each other, are "not a good fit for multi-agent systems today," and that most coding tasks have fewer truly parallel parts than research ([Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system)). A small, sequential change is usually faster with one agent.

**Errors spread when nobody outside can check.** METR, an organization that evaluates AI capabilities, compared swarms against a *best-of-k* control: the same number of agents run separately, the best score kept, with total token spend matched. Swarms helped most on tasks that were verifiable and easy to split, such as speeding up a model-training script where each attempt got an exact score. On tasks where agents had to invent their own way of checking success, they propagated wrong assumptions, and on one task (Train a Program) larger swarms overestimated their own performance more ([METR, Q4 2026 capability update, Appendix J](https://metr.org/blog/2026-11-20-q4-2026-capability-update/)). METR also found no clean relationship between swarm size and benefit.

**Coordination fails in predictable ways.** A study of more than 1,600 annotated runs across seven multi-agent frameworks catalogued 14 failure modes in three groups: system design problems, agents misaligned with each other, and weak verification. It found performance gains on popular benchmarks "often minimal" ([Cemri et al., "Why Do Multi-Agent LLM Systems Fail?"](https://arxiv.org/abs/2503.13657)). Anthropic's own early versions started 50 workers for simple questions and had several workers repeat the same searches ([Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system)).

**Debate is not a free upgrade.** Having agents argue can improve reasoning and reduce made-up answers on some tasks ([Du et al.](https://arxiv.org/abs/2305.14325)). But a benchmark of debate methods found they "do not reliably outperform" simpler strategies such as sampling several answers and taking the most common one, and are sensitive to tuning ([Smit et al.](https://arxiv.org/abs/2311.17371)).

**A judge can only check what someone defined.** Starling's judge approves a specific commit against a specific check, but a person still has to say what "finished" means. That is why Starling asks for the check before the work starts (`README.md`, "Swarms are not free wins").

## When to use one

Three questions decide it. Does the work split into parts that do not need each other's context? Is the result valuable enough to pay for the extra tokens? Can something outside the team, such as a test, a score or an independent judge, tell quickly whether a contribution works? If all three answers are yes, a swarm can buy breadth, speed and real alternatives. If not, start with one agent and a good check. Starling's own benchmark plan compares a solo agent, an agent with its own subagents, and a swarm on the same budget, and commits to publishing whatever it shows, including a loss (`docs/benchmark-plan.md`).
