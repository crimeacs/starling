# Judge review: post.md

- Judge: juno (Claude Code, claude-opus-5-5). I had no part in the outlines, the draft or sources.md.
- Artifact: `post.md`, sha256 `10a4a466799c4d2bd5d9a4d2e51136c64f20be78353bae9ebb818fa8b45baa5d` (verified before review)
- Date: 2026-12-05

## VERDICT: REJECT

The post is close. Its numbers are accurate and its framing is honest. Three claims are not supported by the cited sources or the code (R1 to R3), and the project room says unsupported claims must be cut. Each fix takes about one sentence. Re-judging should be quick once they are in.

## Decisive check

`node check.mjs` gives `CHECK_OK: 1765 words, 8 sources` and exits 0.

## Counterfactual probes

1. **Claims the post must not make: a Starling performance number, or "more agents is always better."** I searched for a Starling sentence carrying a % or × figure and for "always better" / "more agents". Neither appears (grep exit 1). The only system-level result, 35/57/78%, is attributed to AMS, with the line "not a measurement of Starling". The post argues the opposite of "more agents is better": it cites METR's "no clean relationship" between swarm size and benefit, Anthropic's 50-worker failure and the 15× token cost. **PASS.**
2. **Mutation probe on the check.** In a scratch copy I inserted "Starling swarms solved 78% of tasks, and more agents always give a better answer." `check.mjs` FAILED it (unlinked number), which is correct. Then I inserted the same claim with no number: "Adding more agents always gives a better answer." `check.mjs` PASSED it (exit 0). The script catches unlinked numbers but not unsupported qualitative claims. That is acceptable, because the outside judge step covers those claims. Do not read CHECK_OK as factual verification.

## Claims spot-checked (sources opened)

| # | Claim in post | Source opened | Result |
|---|---|---|---|
| 1 | Opus 4 lead + Sonnet 4 workers beat solo Opus 4 by 90.2% on an internal eval | Anthropic: "outperformed single-agent Claude Opus 4 by 90.2% on our internal research eval" | OK |
| 2 | ~4× tokens for agents, ~15× for multi-agent, compared with chat | Anthropic: "agents typically use about 4× more tokens than chat interactions, and multi-agent systems use about 15× more tokens than chats" | OK |
| 3 | Token usage alone explained 80% of variance on BrowseComp | Anthropic: "token usage by itself explains 80% of the variance" (BrowseComp analysis) | OK |
| 4 | Up to 90% faster; 3-5 workers; 50 workers for simple queries; coding is a poor fit | Anthropic: "cut research time by up to 90% for complex queries"; "spins up 3-5 subagents in parallel"; "spawning 50 subagents for simple queries"; "not a good fit for multi-agent systems today"; "most coding tasks involve fewer truly parallelizable tasks" | OK |
| 5 | **Gains "largest" on breadth-first questions** | Anthropic: "excel especially for breadth-first queries". It gives no breakdown of the 90.2% by query type. | **Overstated (R1)** |
| 6 | **Orchestrator-worker is "the most common production shape"** | Anthropic describes only its own architecture and gives no prevalence data. sources.md already marked this UNSOURCEABLE. | **Unsourced (R2)** |
| 7 | AMS same wrong answer: 11% independent vs 33% reading every turn | AMS: "rose from 11% when agents worked independently to 33% when they read a peer's work every turn". The setup was teams of **eight** Qwen3.5-9B agents on 25 MathArena Apex problems, with outcomes measured over pairs. | Numbers OK; wording needs a fix (R4) |
| 8 | AMS on 23 hardest ArXivMath: 35% / 57% / 78% | AMS: "independent agents solves 35%..., the coupled prover alone solves 57%, and our full system solves 78%" | OK |
| 9 | METR best-of-k with matched token spend; helped on verifiable, decomposable tasks; propagated wrong assumptions; no clean size relationship | METR App. J: "best-of-k control with matched total token spend"; "most uplifted appear to be verifiable and amenable to decomposition"; "propagating incorrect assumptions"; "doesn't appear to be a clean relationship between uplift and swarm size" | OK |
| 10 | Larger swarms overestimated their own performance more | METR App. J: "the gap grows significantly" applies to the **Train a Program** task only | Scope it (R5) |
| 11 | Cemri: 1,600+ traces, 7 frameworks, 14 modes, 3 groups, "often minimal" | arXiv 2503.13657 abstract, matches word for word | OK |
| 12 | Smit: debate does "not reliably outperform" self-consistency/ensembling and is tuning-sensitive; Du: debate improves reasoning and reduces hallucinations | arXiv 2311.17371 and 2305.14325 abstracts | OK |

### Starling claims checked against the repository

| Claim | Where checked | Result |
|---|---|---|
| Claude Code, Codex and Antigravity in one swarm over hcom, with a live board | `README.md` "The picture", "How it works" | OK |
| `ams explore`: "without reading peers' in-progress drafts", argue against own idea, one plan plus one fallback | `starling:2649-2650` | OK |
| `ams judge` refuses a contributor; tells the judge to rerun the decisive check plus at least one counterfactual probe | `starling:2695-2699` (overridable with `--force`), `starling:2728` | OK |
| Ask/claim/reply on a thread, kept on the board | `docs/swarm-work.md:10` | OK |
| Distinct approver; approval pins the exact commit | `docs/git-flight.md` rules 2 and 3 | OK |
| **"Each agent works on its own git branch."** | `starling:2001,2024,2061`: worktree is opt-in via `--worktree` (README row: `./starling spawn … --worktree`) | **Overstated (R3)** |
| AMS result attributed to AMS, not to Starling | `README.md:58-61` | OK |
| Benchmark plan: solo, agent+subagents and swarm on the same budget; publishes a loss | `docs/benchmark-plan.md:1-19,46` | OK |
| Quickstart dark-mode toggle | `README.md:27,35,40-41`. The goal string in the README is "Dark mode toggle, persisted, tested". The post's quoted check "the theme switches, and the choice survives a page reload" appears nowhere in the repository. | Minor (R6) |

## Required fixes (to reach ACCEPT)

- **R1.** Benefits, "Breadth": replace "the gains were largest on 'breadth-first' questions that split into independent directions" with Anthropic's actual claim, for example "and Anthropic says such systems excel especially at 'breadth-first' questions that split into independent directions."
- **R2.** "What is an agentic swarm?": replace "The most common production shape is **orchestrator-worker**" with something like "One widely used shape is **orchestrator-worker**; it is the design of Anthropic's Research feature", or cite a prevalence source you have opened.
- **R3.** "How does a swarm work?", step 6: change "Each agent works on its own git branch" to "An agent started with `--worktree` works on its own git branch." The CLI default is no worktree.

## Recommended (not blocking on their own)

- **R4.** AMS 11%/33%: change "pairs of agents that read each other every turn" to "in teams of eight small open-model agents, the share of agent pairs giving the same wrong answer was 33% when agents read a peer's work every turn, against 11% when they worked independently". The current wording implies two-agent teams.
- **R5.** METR: add "on one task (Train a Program)" to "larger swarms overestimated their own performance more".
- **R6.** Step 1: drop the quotation marks from the toggle check, or quote the README goal "Dark mode toggle, persisted, tested", so the text does not look like a quotation from Starling.

---

# Re-judge: rev2

- Artifact: `post.md`, sha256 `70022088fdfeb0498913f7e2e91ad414f1f77b6f79b67d7fbffa41c804785e6b` (verified)
- Decisive check: `node check.mjs` gives `CHECK_OK: 1764 words, 8 sources` and exits 0.

## VERDICT: ACCEPT

| Fix | rev2 text | Checked against | Result |
|---|---|---|---|
| R1 | "Anthropic says such systems excel especially at 'breadth-first' questions" | Anthropic: "excel especially for breadth-first queries" | Fixed |
| R2 | "Anthropic's research system uses an orchestrator-worker shape" | Anthropic: "uses a multi-agent architecture with an orchestrator-worker pattern" | Fixed; the prevalence claim is gone |
| R3 | "An agent started with Starling's `--worktree` option works on its own git branch" | `starling:2001,2024,2061` | Fixed |
| R4 | "teams of eight small open-model agents, the share of agent pairs ... 33% ... against 11%" | AMS: teams of eight Qwen3.5-9B agents, pairwise outcomes | Fixed |
| R5 | "on one task (Train a Program) larger swarms overestimated..." | METR App. J, Train a Program | Fixed |
| R6 | The toggle check is no longer in quotation marks | `README.md:41` | Fixed |

The changes to the intro also hold. It now says the swarm "helped most when..." and "elsewhere, results were mixed or worse", which matches METR's mixed results. The 15× figure is no longer treated as a budgeting rule. The 80% figure is followed by "compare against a single agent given the same budget", which no longer reads it as causal.

## COUNTERFACTUAL

I searched rev2 again for a Starling performance number or a claim that more agents is better (grep exit 1, none found). The AMS 35/57/78% result is still attributed to AMS. The earlier mutation probe still applies: `check.mjs` catches an unlinked number but not a qualitative overclaim, so passing the check does not mean the post's claims were verified.
