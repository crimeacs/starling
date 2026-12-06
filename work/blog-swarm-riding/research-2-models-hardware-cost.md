# Research 2: tokens, cheap and local models, eight phones (Q4, Q6, Q11, Q12, Q13, Q17, Q19)

Written by @gona on 2026-12-06 for the `swarmblog` swarm. This file is research for the writer. It is not post
copy, and the post is not edited.

## How this was checked

- **Literature.** Every paper below was opened today. Titles, authors and abstracts came from the arXiv API
  (`https://export.arxiv.org/api/query?id_list=…`). Where a number is not in the abstract, I read the arXiv HTML
  full text and say so. The Anthropic, AMS, METR and Aider pages and the exo, llama.cpp and MLC documents were
  fetched and read directly. arXiv papers have the DOI `10.48550/arXiv.<id>`.
- **Our own swarms.** Numbers come from `token-stats.json` (cutoff 2026-12-06 15:30 UTC), the hcom journal
  `runtime/hcom-state/hcom.db` (read-only), the birds' own transcripts, `git log`, and `bridge/`. Each number
  says where it came from. Anything I calculated myself is marked **(my calculation)**; anything I estimated is
  marked **(estimate)**.
- **Not verified, so not used:** the Berkeley Function-Calling Leaderboard paper (not found on arXiv today), and
  any claim about how a subscription plan counts cached tokens against a weekly limit (no public source).

## Summary

| Q | Question in one line | Recommendation |
|---|---|---|
| Q4 | A stack of frameworks burned a weekly limit on one hard maths diff | **KEEP**, add two sentences (our tokens-per-line rate; what caching does to the bill) |
| Q11 | Ten agents negotiating cost more than the task; 2–3 clear roles work better | **KEEP**, add one sourced number and one of ours |
| Q13 | A thousand cheap agents in a loop, or one strong model thinking longer? | **EXPAND**: the current sentence is asserted, and the literature says "it depends on whether you can check" |
| Q6 | Is quality possible on non-frontier models? | **EXPAND** (one paragraph, shared with Q12 and Q19) |
| Q12 | A strong model managing many free weak ones | **EXPAND** (same paragraph) |
| Q19 | A hybrid swarm of paid and local models | **INCLUDE**, short, and say plainly that Starling does not run local models today |
| Q17 | A swarm from eight budget phones | **One or two sentences inside the local-model paragraph, or skip** |

Two things the writer should know before using anything here:

1. **We have almost no experience with cheap models.** In the 55 Claude Code birds, Opus 5.5 made 92.7% of the
   tokens, Fable 5.2 7.2%, and Haiku 5.5 made 9 calls. Of 26 Codex birds, 22 ran Sol, 3 Astra and 1 Luna
   (@vuni, 6 calls). No bird ran a local or open model. Source: the `model` field in each bird's transcript,
   outer birds only (my calculation). Everything the post says about cheap or local models must come from the
   literature and be labelled as such.
2. **`docs/benchmark-results.md` disagrees with its own raw file on two columns, and the outside judge has
   rejected it.** See Q13 before quoting anything from the Stage 1 pilot.

---

## Q4. Token burn on a hard maths or code task

**Core question.** Why does a stacked setup (EGM + Superpowered + Swarm) exhaust a weekly limit on one diff of
about +20k/−5k lines, and how do you build a swarm that doesn't?

**Literature (verified).**

- Anthropic, "How we built our multi-agent research system"
  (https://www.anthropic.com/engineering/multi-agent-research-system): "agents typically use about 4× more tokens
  than chat interactions, and multi-agent systems use about 15× more tokens than chats." Token usage alone
  explained 80% of the performance variance on BrowseComp. The same page says "most coding tasks involve fewer
  truly parallelizable tasks than research". These are Anthropic's own data on a research product, not a coding
  benchmark.
- Kim et al., "Towards a Science of Scaling Agent Systems", arXiv:2512.08296 (v3, April 2026). 260
  configurations, six agentic benchmarks, compute matched between single-agent and multi-agent systems. Abstract:
  tool-heavy tasks "appear to incur multi-agent overhead"; change against a single agent ranged from +80.8% on
  decomposable financial reasoning to −70.0% on sequential planning. Full text: the mechanism is that "multi-agent
  systems fragment the per-agent token budget".
- Liu et al., "Lost in the Middle", arXiv:2307.03172 (TACL 2023): models use information in the middle of a long
  context worse than at the ends. It is the published reason a long-lived agent with a growing context gets less
  reliable. It was measured on 2023 models and on retrieval tasks, so use it for the idea, not for a number.

**Our own evidence.**

- `token-stats.json`: the average call carried 193,119 tokens and generated 756. Context grew during a bird's
  life: 163,877 tokens per call in the first quarter of its calls, 227,432 in the last (65 birds with ≥ 40 calls).
- **Tokens per line of diff (my calculation, rough).** In the window, Starling's own repository took 277
  non-merge commits changing +55,548/−4,603 lines of source, tests and docs (`git log --numstat`, excluding
  `work/`, `runtime/`, and generated HTML and JSON). The swarms working on Starling code used 2.18B tokens and
  generated 7.7M. That is about **36,000 tokens carried and about 130 generated per changed line**. At that rate
  a +20k/−5k diff is roughly 0.9B tokens carried and 3M generated. Limits: the commits and the swarm tokens cover
  the same days but were not matched one to one, a lead's commits are in the count, and a hard maths change
  probably costs more per line than ours did.
- **What caching does to the bill (my calculation, indicative).** The Claude Code birds and their subagents used
  2.46B tokens: 2.409B cache reads, 41.2M cache writes, 23k fresh input, 11.8M output. Priced at Opus 5.5 list
  rates ($4 input, $20 output, $0.20 cache read, cache write at 1.25× input, per million tokens), that is about
  **$920**. The same tokens with nothing cached would be about **$10,000**. Of the $920, cache reads are 52%,
  output 26% and cache writes 22%. So caching cut the cost about elevenfold, and re-reading was still half of
  what was left. Limits: the birds ran on subscriptions, not the metered API; 7% of outer-bird tokens were Fable
  5.2, which costs twice as much; subagent models were not checked; the price table is the one bundled with
  Claude Code, dated 2026-11-03.
- Concentration: ten of 81 birds used 56% of the tokens. One Codex bird, @nida, used 287.6M itself and 393.1M
  through 32 subagents.

**Recommendation: KEEP, add two sentences.** The post already answers this well. Worth adding: (a) our rate of
tokens per changed line, as a scale for the reader's own diff, clearly marked rough; (b) that cached re-reading
is cheap, not free: it was about half of the list-price cost even at a twentieth of the input price. Stacking
three frameworks multiplies the number of long-lived contexts, which is the number that drives the total.

---

## Q11. Coordination cost: ten agents negotiating against 2–3 clear roles

**Core question.** Is the reader right that negotiation eats more than the task, and that a small team with
clear roles is more reliable than a hive of twenty?

**Literature (verified).**

- Kim et al., arXiv:2512.08296 (full text): "all multi-agent variants universally degrade performance on tasks
  requiring sequential constraint satisfaction (planning: −39% to −70%)". Tasks where a single agent already
  exceeds 45% accuracy "experience negative returns from additional agents". Independent agents amplified errors
  17.2×; centralised coordination held that to 4.4× "by enforcing validation bottlenecks". The best-supported
  sentence for this reader: what decides success is the fit between architecture and task, "not number of
  agents".
- Cemri et al., "Why Do Multi-Agent LLM Systems Fail?", arXiv:2503.13657: 1,600+ annotated traces from 7
  frameworks, 14 failure modes in three groups: system design, inter-agent misalignment, task verification
  (inter-annotator kappa 0.88). Abstract: gains on popular benchmarks "are often minimal". Already cited in
  `docs/blog/agentic-swarms.md`.
- METR, Q4 2026 capability update, Appendix J
  (https://metr.org/blog/2026-11-20-q4-2026-capability-update/), re-read today: swarms "can consistently
  outperform a best-of-k control with matched total token spend" on some tasks; others "are downlifted"; "there
  doesn't appear to be a clean relationship between uplift and swarm size". On Train a Program, "increasing swarm
  size resulted in decreasing scores". Swarms "tend towards overcommunication".
- Wang et al., "Rethinking the Bounds of LLM Reasoning", arXiv:2402.18272: "a single-agent LLM with strong
  prompts can achieve almost the same performance as the best existing discussion approach". Smit et al.,
  arXiv:2311.17371: multi-agent debate does "not reliably outperform" self-consistency and ensembling. Both are
  reasoning benchmarks, not coding.

**Our own evidence.**

- **Our birds do not all talk to each other (my calculation, from the hcom journal up to the cutoff).** In
  `mmofstrat`, 21 birds sent 570 messages, and only **32 of the 210 possible pairs of birds** ever exchanged a
  direct message. In `release` it was 17 of 78 pairs. Most messages run between a bird and the lead.
- **The share of tokens spent on communication did not rise with swarm size.** The two largest swarms spent the
  least of the big ones: `mmofstrat` (21 birds) 13.6%, `release` (13 birds) 12.8%. The three-bird first-day swarm
  spent 23.2% and this post's six-bird swarm 22.8% (`token-stats.json`). The likely reason is the shape above:
  a request goes to the one bird that owns the slice. This is 19 swarms observed, not an experiment. It also
  misses two costs: a received message is paid for by the recipient as context, and Antigravity leads report no
  tokens.
- The reader's "2–3 roles" is what we see working. One example from the journal, 4 December 07:00–07:24 UTC
  (events #2586 to #3052): a Claude Code builder and a Codex reviewer went four review rounds on one file; each
  round the reviewer found a new defect and the test count went from 36 to 82.

**Recommendation: KEEP, add one sourced number and one of ours.** The closing line of the post ("a few agents
with clear jobs … will do more than a hive of twenty") is the reader's own point and is supported. Kim et al.
gives it a number (−39% to −70% on sequential tasks). Ours gives the mechanism: 21 birds were workable because
only 15% of pairs ever spoke. The honest framing is that the reader is right about all-to-all negotiation, and
that a larger swarm stays affordable only when it is not all-to-all.

---

## Q13. A thousand cheap agents in a loop, or one strong model thinking longer?

**Core question.** For the same task, is it better to run many weak attempts or give one strong model more time?

**Literature (verified).** It does not support a flat "one strong agent beats many". It says the answer depends
on whether attempts can be checked.

- Brown et al., "Large Language Monkeys", arXiv:2407.21787 (v3). Abstract: coverage "scales with the number of
  samples over four orders of magnitude". On SWE-bench Lite, DeepSeek-Coder-V2-Instruct went from 15.9% with one
  sample to 56% with 250, above the single-sample state of the art of 43%. "In domains without automatic
  verifiers … majority voting and reward models plateau beyond several hundred samples." Full text, Table 1:
  five samples from the DeepSeek model solved 29.62% of issues for $10.8 in total, against 24.00% for one
  GPT-4o attempt ($39, 3.6×) and 26.70% for one Claude 3.5 Sonnet attempt ($51, 4.7×). The paper's framing:
  repeated sampling needs both coverage (some attempt is right) and precision (you can find it). It also reports
  flaky tests in SWE-bench Lite as a caution about verifiers.
- Snell et al., "Scaling LLM Test-Time Compute Optimally…", arXiv:2408.03314. Abstract: where a smaller model
  "attains somewhat non-trivial success rates, test-time compute can be used to outperform a 14x larger model".
  Full text: "with the most challenging questions, we observe very little benefits from scaling up test-time
  compute. Instead … it is more effective to make progress by applying additional pretraining compute."
- Chen et al., "Are More LLM Calls All You Need?", arXiv:2403.02419: with voting, performance "can first
  increase but then decrease as a function of the number of LM calls": more calls help easy queries and hurt hard
  ones.
- Li et al., "More Agents Is All You Need", arXiv:2402.05120 (TMLR): sampling and voting scales with the number
  of agents, and the gain is "correlated to the task difficulty".
- Olausson et al., "Is Self-Repair a Silver Bullet for Code Generation?", arXiv:2306.09896 (ICLR 2024): when the
  cost of repair is counted, gains from a model fixing its own code are "often modest" and sometimes absent.
  Self-repair "is bottlenecked by the model's ability to provide feedback on its own code"; feedback from a
  stronger model gave much larger gains. This is the closest published result to "a cheap agent going round in
  circles".
- AMS (https://agent-sciences.org/blog/ams/), re-read today: teams of eight Qwen3.5-9B agents on 25 MathArena
  problems; pairs agreeing on the same wrong answer went from 11% (independent) to 33% (reading a peer every
  turn); pairs both correct went from 28% to 44%.

**What that adds up to (my synthesis).** Many cheap attempts work when three things hold: each attempt has a
real chance of being right, the attempts are independent, and something other than the agents can tell a right
answer from a wrong one. Without the check, more attempts stop helping after roughly a hundred. On the hardest
problems, extra attempts from a weak model buy little and a stronger model is the better spend. A weak model
correcting itself in a loop is the worst case, because its own feedback is the bottleneck.

**Our own evidence.**

- We have not run this comparison at scale. See the note on model mix above.
- **Stage 1 pilot** (`docs/benchmark-results.md`, raw file `docs/benchmark-stage1-results.json`, both dated
  today, both uncommitted). Two small Commit0 libraries, 349 held-out tests, one run per arm, budgets not
  equalised, all arms on Opus 5.5. The two files agree on this: solo 347/349; one agent with two subagents
  349/349 at 2.5× the billable-equivalent tokens; the Starling swarm 349/349 at 3.9× (172,642 / 437,811 /
  671,787). **They disagree on total tokens and wall-clock.** The document says solo 2,248,601 tokens and 7.7
  minutes, swarm 7,534,884 (3.4×) and 32.6 minutes (4.2×). The JSON says solo 1,972,764 and 1,295 s, swarm
  11,252,373 (5.7×) and 2,776 s for the longest bird. The outside judge @vbjudge found the same thing
  independently: `work/viralbench/judge-audit.md`, round 1, **VERDICT: REJECT**. That audit recomputed the totals
  from the transcripts, found they equal the JSON exactly, and says the document's figures "appear in no log and
  no JSON". It confirms the pass counts, the billable token counts and the zero-leak claim. **Do not quote the
  3.4× total or the 4.2× wall-clock figures.** The total-token ratio that the raw data supports is 5.7×. I did
  not resolve the wall-clock difference.
- **Do not use the document's five "contract probes" table** (solo 1/5, swarm 5/5). The same audit found that
  the upstream reference libraries themselves score 1/5 on those probes, that one probe is a held-out test the
  solo arm had already been counted as failing, and that the description of the solo arm's two missed tests is
  wrong. Wait for the corrected document and a judge ACCEPT.
- What the pilot does show, in line with Kim et al.: where one strong agent is already near the ceiling
  (99.4%), a swarm buys two more tests for about four times the billable tokens.

**Recommendation: EXPAND.** The post's bullet "one strong agent thinking longer beats five rereading the same
context, and a thousand cheap agents won't escape a loop that harder thinking might" has no source, as the gap
audit noted, and Brown et al. contradicts the second half when a verifier exists. Replace it with the
conditional version. A draft the writer can rework (every number sourced above):

> There are two ways to spend more on a hard problem: more attempts, or more thinking per attempt. More attempts
> work when something outside the agents can check them. With unit tests as the check, a cheap open model given
> 250 tries solved 56% of a coding benchmark, up from 16% in one try. Without a check, picking the best answer by
> vote stopped improving after about a hundred samples. And on the hardest problems, more tries from a small
> model bought little; a stronger model did better. So a thousand cheap agents are worth running only if a test
> can tell which one is right.

---

## Q6. Can non-frontier models (DeepSeek, Flash, Qwen, Luna, Haiku) give adequate quality?

**Core question.** Is a swarm on cheaper models good enough, and for what?

**Literature (verified).**

- Brown et al. (above) is the direct answer for code: a model more than 10× cheaper per attempt matched and
  passed frontier single attempts on SWE-bench Lite when sampled five times and checked by tests. These are 2024
  models; the mechanism carries over, the percentages do not.
- Chen, Zaharia & Zou, "FrugalGPT", arXiv:2305.05176: a cascade that tries cheaper models first "can match the
  performance of the best individual LLM (e.g. GPT-4) with up to 98% cost reduction".
- Ong et al., "RouteLLM", arXiv:2406.18665: a learned router between a strong and a weak model cut cost "by over
  2 times in certain cases" without losing quality.
- Aggarwal et al., "AutoMix", arXiv:2310.12963 (NeurIPS 2024): route to a larger model when the small model's
  self-check is unsure; "over 50%" lower cost at comparable performance.
- Ding et al., "Hybrid LLM", arXiv:2404.14618 (ICLR 2024): a router that predicts query difficulty made "up to
  40% fewer calls to the large model, with no drop in response quality".
- Kim et al.: across three model families, performance rose with model capability (their Figure 1). A swarm did
  not substitute for it.
- AMS: the 11% → 33% groupthink result was measured on Qwen3.5-9B. The AMS page also reports small Qwen2.5-7B
  experiments (three agents on 20 story prompts; two microapps), which it calls preliminary.

**A limit on all the routing papers.** They route single questions on question-answering benchmarks (the
abstracts speak of "queries"). None measures a multi-hour coding agent that holds a 190k-token context and
makes hundreds of tool calls. Their savings percentages must not be presented as swarm savings.

**Our own evidence.** None on quality. Starling's catalogue (`bridge/model-catalog.mjs`, printed by
`./starling models`) sorts models into roles: workhorse (Opus 5.5, Sol, Antigravity pro), fast (Haiku 5.5,
Luna, flash-lite) and advisor-only (Fable 5.2, Astra, never spawned as a worker automatically). In practice we
ran workhorses almost exclusively. The post's sentence "We haven't measured open models such as qwen or
DeepSeek" is still true and should stay.

**Recommendation: EXPAND, in one paragraph shared with Q12 and Q19.** Say what the literature supports: cheaper
models are adequate on work that can be checked automatically and retried, and the saving comes from sending
only the failures up to a stronger model. Say it is literature, on single questions and 2024 models, and that
we have not measured it.

---

## Q12. A strong model managing many weak ones (Sol over free Qwen)

**Core question.** How do you get value from a lot of weak agents under one strong one?

**Literature (verified).**

- Anthropic (above): a Claude Opus 4 lead with Claude Sonnet 4 subagents "outperformed single-agent Claude Opus
  4 by 90.2% on our internal research eval". It is a relative gain on breadth-first research questions, not at
  equal budget, and not coding.
- Narayan et al., "Minions", arXiv:2502.15964: a small local model with a frontier cloud model. When the two
  simply chat, cloud cost falls 30.4× but only 87% of the frontier model's performance is recovered, because the
  local model "struggles to (1) follow the remote model's multi-step instructions and (2) reason over long
  contexts". When the strong model instead splits the work into small subtasks over short chunks that run locally
  in parallel, cost falls 5.7× and 97.9% of performance is recovered. Tasks were financial, medical and scientific
  reasoning over long documents, not code. This is the cleanest published version of the reader's question, and
  its lesson is the shape of the hand-off: the strong model writes small, short-context jobs.
- Aider, "Separating code reasoning and editing" (https://aider.chat/2024/09/26/architect.html): a strong
  "architect" model describes the solution and a second "editor" model turns it into file edits. o1-preview with
  DeepSeek or o1-mini as editor scored 85% on aider's own editing benchmark, its best at the time. A tool
  author's benchmark on 2024 models, not a peer-reviewed study.
- Wang et al., "Mixture-of-Agents", arXiv:2406.04692: layers of open models, each reading all outputs of the
  layer before, scored 65.1% on AlpacaEval 2.0 against 57.5% for GPT-4o. That is a chat-quality benchmark, and
  every layer re-reads every answer, so it is not a cheap design.
- Olausson et al. (above): feedback from a stronger model is what makes a weaker model's repair loop pay. This
  is the published support for "never let a cheap model judge".
- Belcak et al., "Small Language Models are the Future of Agentic AI", arXiv:2506.02153: a position paper
  arguing that most agent calls are narrow and repetitive and suit small models, with a large model only where
  general ability is needed. It is an argument, not a measurement. Cite it as a position if at all.

**Our own evidence.** Thin. Explorers, which are short-lived, were cheap in tokens: 8 explorers used 1.5% of
everything. Native subagents used 16.7% and were not small (a Claude Code subagent call averaged 199,352
tokens). We did not run a strong lead over cheap workers; the one Luna bird made six calls.

**Recommendation: EXPAND, same paragraph as Q6.** The pattern the sources agree on:

1. The strong model plans, cuts the work into small jobs that each fit a short context, and judges.
2. Cheap models execute the jobs, in parallel, each with a check it can run.
3. Only failures and disagreements go back up.
4. Cheap agents do not review each other and do not read each other's drafts (AMS, Olausson).

---

## Q19. Managing a hybrid swarm of paid frontier and local models

**Core question.** How do you run paid cloud models and local models in one swarm?

**Literature (verified).**

- Minions (above) is the main source: local and cloud models working on one task, with the cost and quality
  numbers given under Q12. The paper states "we do not address privacy concerns".
- Li et al., "PAPILLON", arXiv:2410.17127 (NAACL 2025): a local model decides what may go to a cloud model. The
  best pipeline kept response quality high for 85.5% of queries while leaking private information in 7.5%. So
  the privacy split helps and is not watertight.
- Ding et al., "Hybrid LLM" (above): written for a small model on an edge device and a large one in the cloud.
- Erdogan et al., "TinyAgent", arXiv:2409.00608 (EMNLP 2024 demo): 1.1B and 7B models fine-tuned for function
  calling, with tool retrieval to shorten the prompt, matched GPT-4-Turbo on the paper's own Mac assistant task.
  The point for us: small models call tools reliably after task-specific fine-tuning and with a short tool list,
  not out of the box.
- Laskaridis et al., "MELTing point", arXiv:2403.12844 (MobiCom 2024): on-device inference "is largely
  memory-bound"; quantisation makes it viable "but at a non-negligible accuracy cost".

**The engineering bottlenecks, with what backs each one.**

- **Context size.** Our average call carried 193,119 tokens. A local model must hold that much context in
  memory on the machine. For Llama 3.2 3B (28 layers, 8 key-value heads of 128 dimensions, from its published
  config) the cache is about 115 KB per token at 16-bit precision, so 8k tokens need 0.9 GB and 193k tokens need
  about 22 GB, on top of 2.0 GB of weights (my calculation). Minions' Figure 3 reports that Llama-3.2-3B's
  performance "drops significantly as context length increases". A local bird therefore needs slices far
  smaller than the ones our birds work on.
- **Cache economics.** On a paid API, re-reading is what caching discounts (about elevenfold in our numbers,
  under Q4). Anthropic's caches are scoped to one model, so a swarm that moves a conversation between models
  pays to re-read it at full price each time it moves (Claude API reference bundled with Claude Code). On a
  local model, re-reading costs no money and costs time instead. That is the gap audit's inference, and I agree
  with it; it remains an inference from our numbers.
- **Tool-call reliability.** TinyAgent and Minions above. I found no verified measurement of small local models
  driving a coding agent's tools over hundreds of calls.
- **Security and privacy.** Keeping private code on a local model is the usual reason for a hybrid. PAPILLON
  shows the split leaks a little. The llama.cpp documentation calls its own network backend "fragile and
  insecure. Never run the RPC server on an open network" (`tools/rpc/README.md`, fetched today).
- **Quotas that differ per provider.** This is the part we have lived, below.

**Our own evidence (multi-provider, not local).**

- **Starling does not run local models today.** A search of `starling`, `bridge/`, `adapter/`, the README and
  the skill for Ollama, llama.cpp, OpenRouter or a custom base URL finds nothing. Birds are Claude Code, Codex
  and Antigravity sessions.
- **Codex ran out of quota and the birds looked busy.** Three separate help requests found a silent Codex bird
  that was out of quota while hcom still showed it active: @zero (#20347, 6 December 04:04 UTC), @lumo (#24875)
  and @kira (#24969). @lumo and @kira made zero model calls (`token-stats.json`). Each time another bird found
  the cause by reading the Codex session log.
- **Antigravity's fast model returned 429 for about 64 hours**, so this post's swarm ran with no flash birds
  (`PROJECT_ROOM.md`, Models).
- **What we built in response.** `bridge/swarm-capacity.mjs` reads each tool's usage-limit error and grounds the
  bird until the reset time. A replay of the quota error reassigns the queued work once to another provider
  (journal #10246, commit 8255965). When the end-of-swarm review failed because Codex was out of quota, it was
  given a read-only Claude fallback (commits e1152e1, 6454c4f, 57c591e, accepted by the outside judge). During
  that fix the judge caught that restricting the fallback's built-in tools still left its MCP servers reachable
  (#25513), which is a small real example of how a second provider widens what must be locked down.

**Recommendation: INCLUDE, short.** One paragraph, honest in three ways: Starling mixes paid providers and does
not run local models yet; the published pattern for local plus cloud is "the strong model cuts small jobs, the
local model runs them, a check decides" (Minions); and the practical trouble we actually met was not model
quality but quota, where a bird that has run out looks exactly like a bird that is working.

---

## Q17. Eight budget smartphones: a swarm, or at least a small one?

**Core question.** Can eight cheap phones be turned into an agent swarm?

**What the tools actually support (primary sources, fetched today).**

- **exo** (README, `exo-explore/exo`): a macOS app for Apple-silicon Macs, or a source build on macOS or Linux,
  where "currently, exo runs on CPU on Linux". Its benchmarks are Mac Studio clusters over Thunderbolt 5. The
  current README does not mention Android or iOS at all. Do not tell readers exo will cluster their phones.
- **llama.cpp RPC** (`tools/rpc/README.md`): spreads one model's weights and cache across several machines over
  TCP. Its own first line: "currently in a proof-of-concept development stage … fragile and insecure". Weights
  travel over the network at load unless each node keeps a local cache.
- **llama.cpp on Android** (`docs/android.md`): builds and runs in Termux, "as if the environment were Linux".
  It advises starting with a context of 4096, "otherwise, memory could spike and kill your terminal".
- **MLC LLM** (`docs/deploy/android.rst`): an Android app; its demo build "is built for Samsung S23 with
  Snapdragon 8 Gen 2", a flagship. Its example configs estimate about 1.9 GB to 3 GB of memory per model.
- **Petals**, Borzunov et al., arXiv:2209.01188: the academic precedent for one model spread over many
  volunteers' machines, about one step per second for a 176B model on consumer GPUs. GPUs, not phones.

**The arithmetic.**

- **Memory.** Measured file sizes on Hugging Face: Llama 3.2 1B at 4-bit is 0.81 GB, Llama 3.2 3B is 2.02 GB,
  Qwen2.5 3B is 2.10 GB. Add the context cache: 1B, 8k tokens, 0.27 GB; 3B, 4k tokens, 0.47 GB; 3B, 8k tokens,
  0.94 GB (my calculation, from the models' configs). A 4 GB phone can run a 1B model comfortably and a 3B model
  with a short context, if Android leaves it the room (estimate). A 6 GB phone can run 3B with 8k.
- **Speed.** MELT measured TinyLlama-1.1B at 4-bit on a Galaxy S23, a 2023 flagship, at about 13.6 tokens per
  second. Budget phones will be slower (estimate). MELT also reports out-of-memory kills, devices becoming
  unresponsive, and reboots under sustained load, and concludes "the continuous execution of LLMs remains
  elusive" because of energy and heat. Even its mid-tier phones had 4 to 8 GB.
- **Against what an agent needs.** Our birds' average call carried 193,119 tokens of context. A phone model has
  room for 4k to 8k. That is 25 to 50 times less. The Minions paper found a 1B model scoring close to zero on its
  own on their tasks, and a 3B model far below the cloud model.
- **Pooling the phones into one bigger model.** Eight phones with about 2 GB free each give about 16 GB
  (estimate), enough for a model of roughly 14B at 4-bit with a short context. But the layers run one device
  after another for every token, so it gets slower, not faster, and the result is still a small model. No
  maintained tool supports this on phones.
- **Phones as thin clients.** A phone running Termux can be a terminal to a cloud model or to a real machine.
  Then the phone adds a screen, not compute, and eight of them add nothing over eight terminal tabs. Each call
  uploads the whole conversation: about 0.8 MB at our average (4 characters per token, estimate), about 190 MB
  over a bird's 245 calls, so about 1.5 GB for eight birds. Fine on Wi-Fi, noticeable on mobile data.
- **Starling itself** needs macOS or Linux and Node 22.13+ (README; Linux is untested). hcom has a relay for
  joining devices (`hcom relay new`, `hcom relay connect <token>`). Nobody here has tried either on Android.

**Honest answer.** Not a coding swarm. Eight phones can be eight independent small models (1B to 3B) that do
narrow, checkable jobs such as classifying, extracting or tagging short texts, with a strong model elsewhere
cutting the jobs and checking the results. That is the Minions pattern in miniature, and it is also exactly the
setting where the AMS groupthink result was measured, so the phones should not review each other.

**Recommendation: one or two sentences inside the local-model paragraph, or skip.** It agrees with the gap
audit: a section on phone clusters would break the essay. If it goes in, a draft:

> Eight budget phones will not make a coding swarm: a phone has room for a model of one to three billion
> parameters and a few thousand tokens of context, and our agents carried about 190,000 tokens per call. As eight
> small workers on short, checkable jobs under one strong model they can be useful, and as eight terminals to a
> cloud model they add nothing a laptop doesn't already have.

---

## What the post should not say

- "One strong agent thinking longer beats five" as a general fact. The literature is conditional (Q13).
- Any routing or cascade saving (98%, 2×, 50%, 40%) as a saving for coding swarms. They are single-question
  benchmarks.
- That cached re-reading is free. It was about half of the list-price cost in our numbers.
- That exo, or anything else, clusters phones into a usable agent.
- The Stage 1 pilot's 3.4× total tokens, its 4.2× wall-clock, or its five-probe table. The outside judge
  rejected that document on 6 December. The scores (347/349, 349/349, 349/349) and the 2.5× and 3.9×
  billable-equivalent ratios were confirmed by the same audit; even those are one run on two small libraries.
- That we have measured cheap, open or local models. We have not.
- That Starling runs hybrid local and paid swarms. It runs Claude Code, Codex and Antigravity.

## Source ledger

| Source | Identifier | What was read | Status |
|---|---|---|---|
| Brown et al. 2024, Large Language Monkeys | arXiv:2407.21787 v3 | abstract + full text (Table 1, §4) | VERIFIED |
| Snell et al. 2024, Scaling LLM Test-Time Compute Optimally | arXiv:2408.03314 | abstract + full text | VERIFIED |
| Chen, Zaharia & Zou 2023, FrugalGPT | arXiv:2305.05176 | abstract | VERIFIED |
| Ong et al. 2024, RouteLLM | arXiv:2406.18665 v4 | abstract | VERIFIED |
| Narayan et al. 2025, Minions | arXiv:2502.15964 | abstract + full text | VERIFIED |
| Li et al. 2024, PAPILLON | arXiv:2410.17127 | abstract | VERIFIED |
| Ding et al. 2024, Hybrid LLM | arXiv:2404.14618 | abstract | VERIFIED |
| Aggarwal et al. 2023, AutoMix | arXiv:2310.12963 | abstract | VERIFIED |
| Wang et al. 2024, Mixture-of-Agents | arXiv:2406.04692 | abstract | VERIFIED |
| Li et al. 2024, More Agents Is All You Need | arXiv:2402.05120 | abstract | VERIFIED |
| Chen et al. 2024, Are More LLM Calls All You Need? | arXiv:2403.02419 | abstract | VERIFIED |
| Wang et al. 2024, Rethinking the Bounds of LLM Reasoning | arXiv:2402.18272 | abstract | VERIFIED |
| Smit et al. 2023, Should we be going MAD? | arXiv:2311.17371 | abstract | VERIFIED |
| Olausson et al. 2023, Is Self-Repair a Silver Bullet? | arXiv:2306.09896 | abstract | VERIFIED |
| Kim et al. 2025, Towards a Science of Scaling Agent Systems | arXiv:2512.08296 v3 | abstract + full text | VERIFIED |
| Cemri et al. 2025, Why Do Multi-Agent LLM Systems Fail? | arXiv:2503.13657 | abstract | VERIFIED |
| Liu et al. 2023, Lost in the Middle | arXiv:2307.03172 | abstract | VERIFIED |
| Laskaridis et al. 2024, MELTing point | arXiv:2403.12844 | abstract + full text | VERIFIED |
| Erdogan et al. 2024, TinyAgent | arXiv:2409.00608 | abstract | VERIFIED |
| Belcak et al. 2025, Small Language Models are the Future of Agentic AI | arXiv:2506.02153 | abstract | VERIFIED (position paper) |
| Borzunov et al. 2022, Petals | arXiv:2209.01188 | abstract | VERIFIED |
| Anthropic, multi-agent research system | anthropic.com/engineering/multi-agent-research-system | page | VERIFIED (90.2%, 4×, 15×, 80%, coding caveat) |
| AMS | agent-sciences.org/blog/ams/ | page | VERIFIED (Qwen3.5-9B, eight agents, 11→33%, 28→44%, 35/57/78%) |
| METR Q4 2026 update, Appendix J | metr.org/blog/2026-11-20-q4-2026-capability-update/ | page | VERIFIED |
| Aider, architect/editor | aider.chat/2024/09/26/architect.html | page | VERIFIED (practitioner benchmark) |
| exo README | github.com/exo-explore/exo | README, main | VERIFIED (no phone support stated) |
| llama.cpp RPC and Android docs | github.com/ggml-org/llama.cpp | `tools/rpc/README.md`, `docs/android.md` | VERIFIED |
| MLC LLM Android docs | github.com/mlc-ai/mlc-llm | `docs/deploy/android.rst` | VERIFIED |
| Model sizes and configs | huggingface.co (bartowski GGUF repos, Qwen GGUF, unsloth configs) | file listings, `config.json` | VERIFIED |
| Claude prices and cache rules | Claude API reference bundled with Claude Code (prices cached 2026-11-03) | reference text | VERIFIED as of that date |
| Berkeley Function-Calling Leaderboard paper | — | not found on arXiv | NOT VERIFIED, not used |

## Reproduce the local numbers

```bash
# per-swarm tokens, context growth, per-harness parts
python3 -c "import json;d=json.load(open('work/blog-swarm-riding/token-stats.json'));print(d['contextGrowth'],d['byHarness'][0]['parts'])"
# lines changed in the window (then drop work/, runtime/, *.html, *.json)
git log --since=2026-12-03T23:00:00Z --until=2026-12-06T15:30:00Z --no-merges --numstat --format=@@%h
# quota incidents
sqlite3 runtime/hcom-state/hcom.db "select id,timestamp,instance from events where id in (20347,24875,24969,10246,25513)"
```

The message-pair counts and the model mix came from short one-off scripts over the hcom journal and the birds'
transcripts; they are not saved in the repository. Ask @gona if a saved script is wanted.
