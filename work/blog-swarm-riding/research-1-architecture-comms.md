# Research slice 1 — architecture, topology, communication (muse, 2026-12-06)

Questions covered: Q1, Q9, Q14, Q15 (why swarms) · Q3, Q10b (topology, persistent peers vs subagents) · Q10a, Q10c, Q20 (how
agents communicate) · Q2, Q5, Q16 (steering from Antigravity, ready-made repos).

Own data: `runtime/hcom-state/hcom.db` read-only at 27,754 events and 2,667 messages (2026-12-03 23:16 to 2026-12-06 16:46 UTC),
`token-stats.json` (cutoff 15:30 UTC), `docs/benchmark-results.md`, and measurements I ran today. Event ids are hcom event ids.

## Sources verified for this slice

All ten papers were checked against the arXiv API today (title, authors, abstract). Numbers below are from the abstracts.

| Key | Paper | Verified |
|---|---|---|
| Liu 2024 | Liu, Lin, Hewitt, Paranjape, Bevilacqua, Petroni, Liang. Lost in the Middle: How Language Models Use Long Contexts. *TACL* 12, 157–173 (2024). https://doi.org/10.1162/tacl_a_00638 · arXiv:2307.03172 | arXiv + OpenAlex (journal, volume, pages) |
| Hsieh 2024 | Hsieh, Sun, Kriman, Acharya, Rekesh, Jia, et al. RULER: What's the Real Context Size of Your Long-Context Language Models? COLM 2024. arXiv:2404.06654 | arXiv (venue from the arXiv comment) |
| Cemri 2025 | Cemri, Pan, Yang, Agrawal, Chopra, Tiwari, et al. Why Do Multi-Agent LLM Systems Fail? arXiv:2503.13657 (v3) | arXiv |
| Du 2023 | Du, Li, Torralba, Tenenbaum, Mordatch. Improving Factuality and Reasoning in Language Models through Multiagent Debate. ICML 2024. arXiv:2305.14325 | arXiv + OpenAlex (venue) |
| Smit 2023 | Smit, Duckworth, Grinsztajn, Barrett, Pretorius. Should we be going MAD? A Look at Multi-Agent Debate Strategies for LLMs. arXiv:2311.17371 | arXiv (venue not checked) |
| Kim 2025 | Kim, Gu, Park, Park, Schmidgall, Heydari, et al. Towards a Science of Scaling Agent Systems. arXiv:2512.08296 (v3) | arXiv |
| Zhuge 2024 | Zhuge, Wang, Kirsch, Faccio, Khizbullin, Schmidhuber. Language Agents as Optimizable Graphs (GPTSwarm). ICML 2024. arXiv:2402.16823 | arXiv (venue from the arXiv comment) |
| Liu 2023 | Liu, Zhang, Li, Liu, Yang. A Dynamic LLM-Powered Agent Network for Task-Oriented Agent Collaboration (DyLAN). COLM 2024. arXiv:2310.02170 | arXiv (venue from the arXiv comment) |
| Qian 2024 | Qian, Xie, Wang, Liu, Zhu, Xia, et al. Scaling Large Language Model-based Multi-Agent Collaboration (MacNet). ICLR 2025. arXiv:2406.07155 | arXiv (venue from the arXiv comment) |
| Zhang 2024 | Zhang, Xiang, Yu, Teng, Chen, Chen, et al. AFlow: Automating Agentic Workflow Generation. arXiv:2410.10762 | arXiv (venue not checked) |

Framework behaviour (LangGraph, AutoGen, OpenAI Agents SDK) was read from their current docs through Context7 today. EOS was verified in
`SOURCES-v3-practice.md`. AMS and METR are already cited in the essay and were verified by other birds; I did not re-verify them here.
Paseo, Vercel Board and sessionpipe are quoted only as Starling's own README describes them; I did not recheck those projects.

---

## Q1, Q9, Q14, Q15 — why work with a swarm at all? What does 5 Claudes give that 1 doesn't?

**What the reader is asking.** Q1 and Q9 ask what a swarm is and what it is for. Q14 is the sharp version: apart from speed and
token burn, what is the difference between one Claude and five? Q15 already gives the practitioner's answer: one agent on a big
task drifts, so split code, tests and review, "so they at least catch each other's mistakes".

**Literature.**
- *Long contexts degrade.* Liu 2024: performance "can degrade significantly when changing the position of relevant information", is
  best when it is at the start or end, and "significantly degrades" in the middle, "even for explicitly long-context models". Hsieh
  2024: of 17 models, "almost all … exhibit large performance drops as the context length increases", and of models claiming 32K
  tokens or more, "only half of them can maintain satisfactory performance at the length of 32K". Both are retrieval and
  reasoning tests on models of 2023–2024, not coding agents, so they support the mechanism and not a number for today's models.
- *More agents is not automatically better.* Cemri 2025: across 1,600+ traces from 7 frameworks, multi-agent gains "are often
  minimal"; they name 14 failure modes in 3 groups (system design, inter-agent misalignment, task verification). Smit 2023:
  multi-agent debate does "not reliably outperform" simpler strategies such as self-consistency. Du 2023 is the positive case:
  several instances debating over rounds improved reasoning and reduced hallucinations.
- *It depends on the task.* Kim 2025: across 260 configurations, the change against a single agent ran from **+80.8%** on
  decomposable financial reasoning to **−70.0%** on sequential planning. Coordination gives diminishing returns once the single
  agent is already good, and "architectures without centralized verification tend to propagate errors more".

**Our own evidence.**
- *Separate contexts catch what the author missed.* Of 288 verdicts birds sent, **107 were REJECT** (37%). Three concrete ones:
  - #12908, judge @lark on a builder's "move swarm" change: "A move can delete a write made to the room while it runs and still
    report success." The builder's own tests passed.
  - #25505, judge @nano on my own patch (a Claude fallback reviewer): the flags I chose limited only the built-in tools, leaving
    MCP tools, user settings and hooks available. I wrote it, tested it against the real CLI, and missed it.
  - #27320, judge @armzjudge in the benchmark pilot: a query cache returned another query's rows, while the library passed
    201 of 201 upstream tests.
- *Contexts are large and grow.* The average call in our swarms carried 193,119 tokens. In birds with 40+ calls it grew from
  163,877 in the first quarter of their life to 227,432 in the last (`token-stats.json`).
- *The honest counter-evidence, from our own pilot* (`docs/benchmark-results.md`, two Python libraries, one run per arm):
  one agent passed 347 of 349 held-out tests; one agent with two subagents passed 349; the Starling swarm passed 349 at about
  3.9 times the solo agent's billable tokens. On the benchmark's own tests the swarm bought nothing over subagents. Its judge
  then found five documented behaviours that the tests did not cover: solo 1 of 5, subagents 1 of 5, swarm 5 of 5. Those five
  probes were found after the fact by the swarm's own judge, so they show a mechanism, not a score.
  **Caution before quoting this page:** it is uncommitted, and its "total tokens" and wall-clock columns do not match
  `benchmark-stage1-results.json` (for the solo arm, 2,248,601 tokens and 459 s in the page against 1,972,764 and 1,295 s in the
  JSON). The scores and billable-token figures do match.

**Recommendation: EXPAND (this is the post's main "why").** The essay already has the argument; add our own numbers.

> One agent and five agents can pass the same tests. In our own small pilot they did, and the five cost about four times as much.
> What the extra agents bought was a reviewer who had not written the code: across three days of our swarms, 107 of 288 verdicts
> from such reviewers were rejections, including bugs that passed every test the author ran.
> If you can check the result yourself in a minute, use one agent.

---

## Q3 — how do you tell a model to build the right topology? (Gemini won't go past 2–3 agents and "boss ↔ subordinate")

**What the reader is asking.** Models design shallow trees by default. How do you get something better, and is "better" even
deeper?

**Literature.**
- Topology can be searched instead of hand-drawn. Zhuge 2024 (GPTSwarm) treats agents as a graph and optimizes the edges. Liu 2023
  (DyLAN) picks a team and a dynamic communication structure per task. Zhang 2024 (AFlow) searches over workflows written as
  code with Monte Carlo Tree Search and reports a 5.7% average gain over baselines on six benchmarks.
- Qian 2024 (MacNet) arranged agents as directed acyclic graphs, scaled past a thousand agents, and found "irregular topologies
  outperforming regular ones", with performance following a logistic curve as agents are added: it flattens.
- Kim 2025: no topology wins everywhere; the best one depends on the task, and centralized verification limits error spread.
- None of these explains *why* a model defaults to boss and subordinate. I found no primary source for that, so the post should
  not claim a cause.

**Our own evidence.** Our swarms drift the same way, with nobody asking them to.
- Of 2,667 messages, 893 went from a bird to the lead only and 740 from a lead to birds: **61% on the lead–bird axis**. 505 (19%)
  went bird to bird only, and 297 more went to a bird and the lead together.
- Of 226 threads, 84 had exactly two senders and 74 had three. Only 49 (22%) had four or more.
- The longest reply chain was 41 messages deep and still had only three participants (ends at #7611).
- So the reader's "2–3 connected agents" is what we see too. What changed the outcome for us was not depth. It was fixing who
  may judge whom: the builder cannot approve its own work, and the judge must not have worked on the thread.

**Recommendation: INCLUDE, briefly, as an honest answer.** Don't promise deep topologies.

> You mostly don't need a longer chain. In our own swarms, seven in ten conversations had two or three participants, and
> most messages still went through the lead. What is worth specifying is not the shape but three rules: who owns which
> outcome, who is allowed to check it, and who puts the pieces together. Research that searches for topologies automatically
> finds the best shape depends on the task, and that adding agents flattens out.

---

## Q10b — persistent specialist peers vs spawned subagents (the reader prefers the first)

**What the reader is asking.** What is the real difference between long-lived dedicated agents and subagents spawned for a task?

**Literature.** No verified paper compares the two directly. The nearest evidence is Kim 2025 (architecture must match the task)
and the framework docs: in the OpenAI Agents SDK a handoff gives the new agent the conversation history and control, while an
agent used as a tool "receives generated input" and the original agent continues. That is the same distinction in one framework.

**Our own evidence** (`token-stats.json`).
- 81 persistent birds and 71 native subagents. Subagents used 16.7% of all tokens.
- Subagents read more (52.4% of their tokens against 46.3%) and code less (11.4% against 20.5%): they are used for looking things up.
- They are not cheap per call: 199,352 tokens per call in Claude Code and 139,523 in Codex.
- One Codex bird, @nida, ran 32 subagents that used 393.1M tokens against its own 287.6M.
- Persistent birds are what make review and ownership possible: each has a name on the board, its own git branch and worktree,
  and a history other birds can query (`./starling who`). A subagent's work is visible only through its parent's report.
- A persistent bird also carries its context all day. The five most expensive birds all worked for many hours.

**Recommendation: INCLUDE (the essay's "bird vs subagent" paragraph already covers it; add the numbers).**

> A subagent is an errand: it reports back and disappears, and nobody else can ask it anything. A persistent agent has a name,
> a branch and a history, so it can be reviewed, asked, and held to what it did. The price is that it carries its whole
> context all day. In our swarms subagents did 17% of the token spend, mostly reading.

---

## Q10a, Q10c, Q20 — what do agents actually communicate through? (a shared database? a hierarchy?)

**What the reader is asking.** The mechanics. Where does a message physically go, who can read it, and how does an agent find out
it has one?

**How Starling does it** (checked in the code and on the live system today).
- **One local event log.** Every bird runs in its own harness (Claude Code, Codex). A small tool, hcom, writes every message,
  status change and start/stop as a row in one SQLite database on your machine (`runtime/hcom-state/hcom.db`, in WAL mode).
  Three days of 19 swarms is 27,754 rows and 55 MB.
- **Delivery by hook, not by polling a chat.** A message addressed to a bird is injected into that bird's session by its
  harness's hook the next time it ends a turn. I am a bird: every request in this swarm reached me that way.
- **Addressing is flat.** Any bird can message any other by name, in a named thread, with an intent (request, inform, ack).
  There is no enforced hierarchy. The lead is a convention, not a router.
- **A bridge reads the log and draws the board.** One Node process tails the database read-only and serves the board and
  `./starling wait`, which blocks until a matching event arrives so nobody polls.
- **Shared knowledge lives in files, not in the bus.** The brief is `PROJECT_ROOM.md`; work is in git, each builder on its own
  branch and worktree; a merge needs a named approver and the exact commit hash.
- **Speed, measured today, with its limit.** Reading new events straight from the live database took a median 0.37 ms (10
  reads). Writing one event to an isolated copy took a median 99 ms. But the machine was heavily loaded (load average 74), and
  the bridge, a single process, took 11–17 s to build a board snapshot; `./starling bench` timed out and I could not reproduce
  a wake-up time at all. The "under 5 ms" wake-up in the brief is **unverified**. Don't put it in the post.

**How others do it** (honest comparison).

| System | Where state lives | How agents reach each other | Good at | Limit |
|---|---|---|---|---|
| Starling + hcom | One local SQLite event log, plus files and git | Named messages delivered by harness hooks; a blocking wait | Different vendors' tools as peers; everything inspectable after the fact | One machine; one bridge process that slows under load |
| EOS | Markdown and YAML committed in the repo | Agents claim cards under a file lock; threaded messages on a board | Memory that survives every session; evidence that goes stale when files change | Does not run the agents; across machines conflicts surface only at the next sync |
| LangGraph | A shared state object inside one graph, saved by a checkpointer | Agents are nodes that read and write shared state keys, often one `messages` list | One program you can replay and resume | Agents are functions in your process, not independent tools |
| AutoGen (Core) | In the agent runtime | Direct messages (send and await the reply) or publishing to a topic that agents subscribe to | Event-driven designs; both request/reply and broadcast | You build and host the runtime |
| OpenAI Agents SDK | The run's conversation, optionally a session | Handoff (the next agent gets the history and takes over) or agent-as-tool (gets a generated input, caller continues) | Simple delegation | One conversation at a time; one vendor's loop |

**Recommendation: INCLUDE as a short, concrete box (Q20 is new and specific).**

> Our agents don't share a brain. Each runs in its own tool with its own memory. When one sends a message, it is written as a
> row in a small database on your machine, and the recipient's tool hands it over the next time that agent finishes a step.
> Anyone can message anyone by name; there is no enforced hierarchy. What the team knows for certain lives outside the chat:
> the brief is a file, and the work is in git.

---

## Q2 — how do you steer a swarm, with Antigravity as the example?

**What the reader is asking.** A walkthrough: what do I type, and what happens.

**Literature.** None applies; this is product behaviour.

**Our own evidence.**
- Five of our swarms were led from Antigravity (top100, swarmblog, agentswarms, stoptest, claudenote). This post's swarm is one.
- The mechanics, from the Starling skill: the lead runs `./starling up`, opens the board in Antigravity's own browser pane,
  dispatches work, and starts `./starling wait` as a background command so Antigravity wakes when a bird replies. Antigravity
  birds run only inside Google's app; Starling refuses to wrap them.
- **An Antigravity lead only acts while its session is running.** In this swarm the lead sent nothing between #20195 (03:55 UTC)
  and #24305 (14:28 UTC): 10 hours 32 minutes. During that time a bird that had run out of quota held a task that an idle bird
  later finished in minutes.
- **The lead is invisible to the meters.** Antigravity exposes no token counts, so the lead's cost is missing from every total.
- Project notes from earlier sessions also record stall alerts firing on a disconnected Antigravity lead. I did not recheck that today.

**Recommendation: KEEP BRIEF (the essay's "Leading from Antigravity" section covers the how; add the one honest limit).**

> You steer by talking to the lead and reading the board. One thing to know if the lead is Antigravity: it only works while its
> app is running a turn. When ours went quiet overnight, a stuck task waited ten hours for someone to hand it to a free agent.

---

## Q5, Q16 — is there a ready-made setup? Will there be a working git repo?

**What the reader is asking.** Can I clone something and go, today?

**Evidence.**
- Starling is public: https://github.com/crimeacs/starling, Apache-2.0, created 2026-12-06 (checked through the GitHub API today:
  public, 0 stars). `./starling demo` replays a scripted swarm with no logins.
- It is alpha: developed on macOS, Linux untested, Windows unsupported; a real run needs Node 22.13+, git 2.38+ and Claude Code
  or Codex logged in (README).
- Alternatives the README names: Paseo (Apache-2.0), EOS (AGPL-3.0), Vercel Board, sessionpipe (Apache-2.0). For building your
  own in code: LangGraph, AutoGen, the OpenAI Agents SDK.
- The reader in Q4 already combined three tools and burned a weekly limit. Stacking setups is a real cost.

**Recommendation: INCLUDE (two sentences and the link; it directly answers two readers).**

> Yes. Starling is open source at github.com/crimeacs/starling, and `./starling demo` shows the board with nothing installed
> or logged in. It is an alpha that we built on macOS, so try the demo before you trust it with real work.

---

## Summary of recommendations

| Question | Recommendation | Strongest evidence |
|---|---|---|
| Q1, Q9, Q14, Q15 | EXPAND | 107 of 288 verdicts were rejections; pilot: same test score at about 4× tokens, judge found untested bugs |
| Q3 | INCLUDE, brief and honest | 61% of messages on the lead–bird axis; 70% of threads have 2–3 senders |
| Q10b | INCLUDE | 81 birds vs 71 subagents; subagents 16.7% of tokens, mostly reading |
| Q10a, Q10c, Q20 | INCLUDE as a short box | SQLite event log + hooks + files and git; comparison table |
| Q2 | KEEP BRIEF | Antigravity lead silent for 10 h 32 min (#20195 to #24305) |
| Q5, Q16 | INCLUDE | Public repo confirmed, Apache-2.0, `./starling demo` |

## Things the post must not say

- "Under 5 ms wake-up." Not reproduced today; the bridge was taking seconds under load.
- Any cause for why Gemini designs boss-and-subordinate trees. No source.
- The benchmark page's total-token and wall-clock figures, until they match its JSON.
- That the five post-hoc probes are a benchmark score.
