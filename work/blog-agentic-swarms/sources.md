# Agentic swarms source check

Opened all 11 URLs cited in the outlines. Anthropic’s engineering URL redirects to its Research URL. A and B refer to outline line numbers. Repeated claims share a row.

| Claim | Source | Exact excerpt | Verdict and scope |
| --- | --- | --- | --- |
| A10/B13 · An agent uses tools in a loop and chooses next steps. | [Anthropic engineering], [SDK orchestration] | SDK “using tools to take actions” | OK. A shared-goal team is a working definition for this article. |
| A11, B16/B22 · Anthropic’s lead plans, assigns parallel searches, and combines findings. | [Anthropic], architecture | “synthesizes” | OK. This describes Claude Research. |
| B16 · A lead-worker setup is the most common architecture. | [Anthropic], architecture | “orchestrator-worker pattern” | UNSOURCEABLE. The source describes its own architecture and gives no prevalence data. |
| B16 · Anthropic used 3–5 subagents in parallel. | [Anthropic], prompting §8 | “3-5 subagents” | OK for the reported speed intervention. The number varies by query complexity. |
| B22 · A separate step adds citations. | [Anthropic], architecture | “CitationAgent” | OK for Anthropic’s workflow. |
| A12/B14 · OpenAI Swarm used instructions and functions, with a function returning an agent to transfer control. | [OpenAI Swarm], Overview and Functions | “`instructions` and `tools`”; “execution will be transferred to that `Agent`” | OK. The SDK calls the transfer a handoff. |
| A12/B14 · OpenAI Swarm was educational and succeeded by the Agents SDK. | [OpenAI Swarm], README opening | “experimental, educational”; “replaced by the OpenAI Agents SDK” | OK. |
| B15 · In the OpenAI Agents SDK, handoffs appear as tools with a default transfer name. | [SDK handoffs], Customizing handoffs | “`transfer_to_<agent_name>`” | OK. Scope to this SDK. |
| B15 · A receiving agent sees conversation history by default. | [SDK handoffs], Input filters | “gets to see the entire previous conversation history” | OK. Input filters and optional history settings change what it receives. |
| A11 · METR tested peers using a shared forum, without a predefined lead hierarchy. | [METR], Appendix J, Overview and Methodology | “without a clear leader”; “shared messageboard” | OK. A coordinator emerged in some runs. |
| A17/B24 · AMS phases explored independently, collaborated on a candidate proof, and used a separate verifier, with backtracking on rejection. | [AMS], prover design | “challenge its own beliefs”; “four agents”; “independent verifier”; “Backtracking” | OK. The prover iterated until acceptance or its compute limit. |
| B24 · AMS used exactly three independent explorers. | [AMS], prover design | “Each explorer” | UNSOURCEABLE. The post gives five turns per explorer and four agents per proof team without a fixed explorer count. |
| B24 · The AMS verifier reran a decisive check. | [AMS], prover design | “accepts or rejects” | UNSOURCEABLE. AMS describes proof verification. The rerun instruction comes from Starling. |
| A23/B31 · Anthropic’s Opus 4 lead plus Sonnet 4 workers scored 90.2% better than solo Opus 4. | [Anthropic], Benefits | “90.2%”; “internal research eval” | OK for that comparison. Relative improvement, with neither an equal-budget claim nor a general accuracy gain. |
| B31 · Most of the 90.2% gain came from breadth-first queries. | [Anthropic], Benefits | “breadth-first” | UNSOURCEABLE. Anthropic calls breadth-first queries a strong fit and gives the overall internal result. It reports no breakdown of the gain. |
| B32 · Parallel workers and tool calls cut complex-query research time by as much as 90%. | [Anthropic], prompting §8 | “up to 90%” | OK. Anthropic’s reported upper end after both changes compared with its earlier sequential approach. |
| B33 · Anthropic workers have separate context windows, increasing total information they can process. | [Anthropic], Benefits | “own context windows” | OK. Each worker still has an individual context limit. |
| A30/B40 · Anthropic observed about 4× the tokens for agents and 15× for multi-agent systems. | [Anthropic], Benefits | “4×”; “15×”; “chats” | OK. Both baselines are chat interactions, and the figures describe token use. |
| B40 · Token use accounted for 80% of variance in Anthropic’s BrowseComp analysis. | [Anthropic], Benefits | “80%” | OK. This analysis supplies no causal estimate of how much benefit came from coordination or extra tokens. |
| B46 · A swarm decision turns on whether the task justifies 15× token use. | [Anthropic], Benefits | See the token-use excerpt above. | WRONG as a general budgeting rule. The reported multiple compares one provider’s systems with chat. |
| A30 · Anthropic’s Research lead can wait for the slowest worker in a batch. | [Anthropic], Reliability | “bottlenecks” | OK for the synchronous design described. |
| B8/B41 · Work with shared context and many dependencies can be a poor fit. | [Anthropic], Benefits | “dependencies” | OK as Anthropic’s assessment. It observed fewer parallel subtasks in most coding tasks than in research. A blanket claim about coding performance would exceed the evidence. |
| B45 · An early Research agent spawned 50 workers for a simple query. | [Anthropic], Prompt engineering | “50” | OK as an early failure example. |
| B45 · Early Research workers sometimes ran duplicate searches. | [Anthropic], prompting §2 | “duplicated” | OK as a separate early failure example. |
| A24 · Tokens are units of text models process. | [OpenAI tokens] | “units that OpenAI models use to process text” | OK. This source directly supports the definition. |
| A24/B42 · METR compared swarms with the best of the same number of independent attempts, including token-matched comparisons. | [METR], Appendix J, Overview and Methodology | “matched total token spend”; “take the best score” | OK. The control keeps the highest score, and matched tokens measure a specific resource. |
| A24/B42 · METR’s most consistent positive result was training-script optimization with quick scoring and shareable improvements. | [METR], Appendix J, Results | “nanoGPT” | OK. Few configurations were tested for that task. |
| A5/A38/B51 · METR had positive, mixed, and negative results and found no clear size trend. | [METR], Appendix J, Overview and Results | “somewhat unevenly” | OK. Coverage of team sizes and configurations was uneven. |
| B8 · METR found gains only on verifiable, decomposable work and losses elsewhere. | [METR], Appendix J, Overview and Results | “most uplifted” | WRONG. METR observed a pattern and reported unclear or mixed results on some other tasks. |
| A32/B42 · Some METR teams propagated bad assumptions when they had to devise their own checks. | [METR], Appendix J, Overview and Results | “propagating incorrect assumptions” | OK. The hidden score made their substitute metrics hard to validate. |
| B42/B51 · Larger swarms overestimated their performance more. | [METR], Appendix J, Train a Program | “gap grows significantly” | OK on Train a Program. Scope this to the widening gap between self-generated and held-out tests on that task. |
| A25/A37/B35/B50 · AMS reported 35%, 57%, and 78% solved for independent agents, its coupled prover, and its full system. | [AMS], prover Results | “35%”; “57%”; “78%” | OK on 23 difficult selected ArXivMath problems from the September and October 2026 splits. The 35% baseline was independent agents, and the result belongs to AMS. |
| A5/A31/B34 · Same wrong answer rose from 11% to 33% with peer reading every turn. | [AMS], MathArena experiment | “Same wrong answer”; “11%”; “33%” | OK for **pairs** of final answers on 25 problems. Add the denominator explicitly in B. |
| A5/A31 · Both answers correct rose from 28% to 44% under the same conditions. | [AMS], MathArena experiment | “28%”; “44%” | OK for pairs. Report alongside the increase in shared errors. |
| A31/B36 · Du et al. found improvements on some reasoning and factuality tasks. | [Du et al.], abstract | “enhances mathematical and strategic reasoning”; “reducing fallacious answers and hallucinations” | OK for the tested tasks. |
| A31/B8/B44 · Smit et al. found that debate did not reliably beat simpler approaches, and tuning helped some variants. | [Smit et al.], abstract | “do not reliably outperform”; “several MAD systems”; “perform better” | OK for their comparison with self-consistency and ensembling. |
| B44 · Confidence prevents a model from producing new ideas. | [Liang et al.], abstract | “generate novel thoughts later through reflection” | WRONG as a general claim. The finding concerns the studied iterative self-reflection methods. |
| A32/B43 · MAST catalogs 14 failure modes in three groups and reports 1,600+ annotated traces. | [Cemri et al.], abstract and [full paper] | “14 unique modes”; “3 categories”; “1600+ annotated traces”; “Fail to ask for clarification”; “No or incomplete verification” | OK. The study identifies specification and coordination failures, including missing clarification and verification. |
| B8/B43/B51 · Published gains on popular benchmarks can be small. | [Cemri et al.], abstract | “often minimal” | OK as the authors’ assessment. The taxonomy does not establish a general failure rate. |
| B3 · Splittable work and outside verification are necessary for any swarm benefit. | [METR], Appendix J | See METR Overview excerpts above. | UNSOURCEABLE as a universal threshold. These are useful signs of task fit in the experiments. |
| A9/A16/B26/B45 · Starling’s documented process starts with a goal and completion check. | [Starling README], working loop, [project room] | “One goal and a check written before anyone works”; “Dark mode toggle, persisted, tested” | OK. The toggle is an illustrative scenario. The project room assigns this post both an executable check and an outside review. |
| A18/B17 · Starling connects separate Claude Code, Codex and Antigravity sessions through a lead, hcom and a live board. | [Starling README], opening and How it works | “Starling runs real Claude Code, Codex and Antigravity”; “a local message bus for coding agents” | OK. |
| A17/B25 · Starling sends separate exploration requests before passing a chosen candidate and brief to the builders. | [Starling CLI], `cmdAms` | “Work independently without reading peers' in-progress drafts”; “Committed Candidate:” | OK. The lead selects and supplies the candidate; separation is prompted. |
| A18/B23 · A scoped request goes to one worker and the reply stays on its thread. | [Starling work], Help and backlog | “keeps the claim on the board”; “they reply on the request thread” | OK. |
| A19/B25 · Starling checks contributor overlap and requests a decisive check and a counterfactual probe. | [Starling CLI], `cmdAms` | “rerun the decisive check PLUS at least 1 counterfactual probe” | OK by default. The CLI has a force override and instructs the judge to run the probe. |
| B27 · Every Starling worker automatically gets its own Git branch. | [Starling CLI], spawn, [Git workflow] | “`if (useWorktree)`” | WRONG. A separate worktree is opt-in. |
| A19/B27 · A Starling worktree merge needs a distinct approver and the exact reviewed commit. | [Git workflow], rules 2–3 | “cannot be the bird itself”; “`--sha` must equal the branch head at merge time” | OK for the documented worktree merge path. |
| A26 · The board shows work status and communications, with a record of review. | [Starling README], Board, [Git workflow] | “every request, reply, handoff and verdict”; “the swarm's audit trail” | OK. The merge record also names the worker, approver and reviewed commit. |
| A33/A37/B50 · Starling documents a planned three-arm benchmark. | [Starling benchmark], The three arms, [Starling README] | “solo agent vs. agent + subagents vs. Starling swarm” | OK. The inspected docs present a plan and attribute the ArXivMath result to AMS. |
| B50 · Starling has published no benchmark results anywhere. | [Starling benchmark], [Starling README] | See the three-arm excerpt above. | UNSOURCEABLE as a global absence claim. The cited materials document a benchmark plan. |
| B55/B58 · The post’s automated check looks for four heading patterns and linked percentages or multipliers. | [Post check] | “Every percentage or \"Nx\" multiplier must sit in a sentence that also carries a link.” | OK for the listed script checks. The project also requires outside review. |

[Anthropic engineering]: https://www.anthropic.com/engineering/multi-agent-research-system
[Anthropic]: https://www.anthropic.com/research/multi-agent-research-system
[OpenAI Swarm]: https://github.com/openai/swarm
[SDK orchestration]: https://openai.github.io/openai-agents-python/multi_agent/
[SDK handoffs]: https://openai.github.io/openai-agents-python/handoffs/
[OpenAI tokens]: https://help.openai.com/en/articles/4936856-understanding-and-counting-tokens
[AMS]: https://agent-sciences.org/blog/ams/
[METR]: https://metr.org/blog/2026-11-20-q4-2026-capability-update/
[Du et al.]: https://arxiv.org/abs/2305.14325
[Smit et al.]: https://arxiv.org/abs/2311.17371
[Liang et al.]: https://arxiv.org/abs/2305.19118
[Cemri et al.]: https://arxiv.org/abs/2503.13657
[full paper]: https://arxiv.org/html/2503.13657v3
[Starling README]: ../../README.md
[project room]: PROJECT_ROOM.md
[Starling CLI]: ../../starling
[Starling work]: ../../docs/swarm-work.md
[Git workflow]: ../../docs/git-flight.md
[Starling benchmark]: ../../docs/benchmark-plan.md
[Post check]: check.mjs
