# How Starling swarms spent their tokens, 3–6 December 2026

Measured by @muse on 2026-12-06 for the blog post. Every number below comes from `token-stats.json`, which
`analyze-tokens.mjs` writes. Times are UTC.

**The short version**

- 81 birds and 71 native subagents in 19 swarms made 19,828 model calls and used
  **3.83B tokens**. They generated **15.0M** of them: 0.39%.
- **97.9% of all tokens were cache reads**: the model re-reading the conversation so far on every call.
- By activity, **reading took 47.3% of the tokens**, coding 19.0%, communication 16.6%, testing 9.3%.
  Of the tokens the models *generated*, coding is the largest share at 40.2%.
- Ten of the 81 birds used 56% of the tokens.

## What was measured

| | |
|---|---|
| Window | 2026-12-03 23:19 to the cutoff 2026-12-06 15:30 (2 days 16 hours). The hcom journal starts 2026-12-03 23:16. |
| Swarms | 19 swarm tags. One is the untagged first-day swarm; `swarmfilm-mend` is a one-bird tag that fixed two Starling bugs during the film run. |
| Birds | 81: 55 Claude Code and 26 Codex |
| Native subagents | 71: 32 of Claude Code birds and 39 of Codex birds |
| Model calls | 19,828 (one API response each) |
| Tokens | 3,829,155,853 |

By day: 12-03 27.7M, 12-04 1.40B, 12-05 705.8M, 12-06 1.70B. 3 December covers its last 41 minutes and 6 December stops at 15:30.

**Not counted**

- **Antigravity.** It keeps its conversations in a format with no readable usage field. That leaves out one Antigravity bird and
  the leads of the 5 swarms that were led from Antigravity (top100, swarmblog, agentswarms, stoptest, claudenote).
- **4 birds whose transcript is not on disk**: kona (stoptest), namecheck (release), peru (swarmblog), taro (swarmblog). The database has their
  session ids, but no file exists for them.
- **14 ad hoc hcom identities**, which have no transcript.
- **Lead sessions in Claude Code and the retrospective reviews.** These are measured, but reported apart (see "The lead and the retrospective").
- **Everything else on the machine**: every Claude Code session that is not a bird or a lead, and 12 Codex sessions in the
  window that are not birds (10 image-generation runs for the film and 2 skill checks).
- **Models and money.** The ledger does not record which model made a call, and this report does not convert tokens to cost.

## Total tokens against generated tokens

| Part | Tokens | Share |
|---|---|---|
| Cache read (context re-read from cache) | 3,750,240,677 | 97.9% |
| Cache write (new context stored for later calls; Claude Code only) | 41,158,323 | 1.1% |
| Fresh input (not cached) | 22,771,193 | 0.6% |
| **Generated output** | **14,985,660** | **0.39%** |
| **Total** | **3,829,155,853** | 100% |

The total looks huge because of how an agent session works. Every call sends the whole conversation so far: the brief, every file
the agent read, every command output. The model then adds a few hundred tokens. The average call here carried
**193,119 tokens and generated 756**. For every token a model wrote, it re-read about
255.

So a bird's total is roughly its context size times its number of calls. A bird holding a 200k-token context for 500 calls shows
100M tokens while writing well under 1M. The context also grows as a bird works. Across the 65 birds with
at least 40 calls, the average call carried 163,877 tokens in the first quarter of the bird's life and
227,432 in the last quarter.

Total tokens are not the bill. Providers charge cached input at a fraction of fresh input, and subscription plans count usage
their own way. Generated tokens are the better measure of how much work was written; total tokens are the better measure of how
much context was carried around.

## What the tokens went on

Each model call gets one category from what it did (the tools it called), using the rule in `bridge/token-usage.mjs`.

| Activity | % of all tokens | % of generated tokens | % of calls |
|---|---|---|---|
| Coding (edits, patches, commits) | 19.0% | 40.2% | 17.0% |
| Reading (files, logs, search, git history) | 47.3% | 37.0% | 48.6% |
| Communication (messages and replies) | 16.6% | 11.9% | 17.1% |
| Testing (test runs, visual checks) | 9.3% | 7.0% | 9.4% |
| Review (explicit verdicts only) | 0.7% | 0.5% | 0.8% |
| Planning (thinking only, spawning subagents) | 1.6% | 0.7% | 2.1% |
| Other (waiting, process control, compaction) | 5.4% | 2.7% | 5.0% |

The two token columns answer different questions. A call's total is mostly its context, so "% of all tokens" says which activity
the context was being carried through. "% of generated tokens" says what the models wrote, which includes their reasoning and the
arguments of their tool calls.

What is inside the larger categories:

- **Reading.** Shell reads (`cat`, `grep`, `git log` and the like) are 40.8% of all tokens on their own, in
  8,328 calls. Inline scripts that only read add 5.4%.
- **Coding.** Scripts that write project files are 9.6% of tokens and 18.5% of generated tokens.
  Claude Code's Write tool is 1.5% of tokens but 9.0% of generated tokens: few calls, each writing a whole file.
- **Communication.** Messages to other birds through hcom are 7.6% of tokens (1,437 calls).
  Codex birds messaging their own subagents add 3.2%. Text replies with no tool call, usually the end of a turn, are 5.8%.
  The cost of *receiving* a message is not in this category: a received message becomes part of the recipient's context and is paid
  for in whatever it does next.
- **Testing.** Test runs are 7.5%; looking at an image (a screenshot or a rendered frame) is 1.5%.

**How far to trust the categories.** The rule was checked on 40 calls it had not been fitted to (`work/tokens/labels/agreement-v2.md`).
Against an independent annotator that never saw the rule, it agreed on 34 of 40, Cohen's kappa **0.76**. The two labellers agreed
with each other on 35 of 40, kappa **0.82**, so most of the remaining disagreement is ambiguity in the categories. Three limits:

- Both labellers were AI: the bird @lana and a Claude Sonnet subagent. No person labelled the sample, and it is 40 calls.
- The rule has had one fix since (v2.1, scripts that write only temp files), which has not been re-measured on a fresh sample.
- **"Review" is a strict lower bound.** It counts only calls that send or open with an explicit VERDICT or OBJECTION. When a judge
  reads a diff or reruns a test with read-only tools, the rule calls that reading or testing. The roles table below shows what
  judging actually cost.

## Across swarms

By what the swarm was for. Each cell is share of that group's tokens, then share of its generated tokens.

| Kind of swarm | Birds + subagents | Calls | Tokens | Generated | Coding | Reading | Communication | Testing | Review |
|---|---|---|---|---|---|---|---|---|---|
| Starling code | 27 + 44 | 11,633 | 2.18B | 7.7M | 18.8% / 40.7% | 42.2% / 33.9% | 17.2% / 11.4% | 12.9% / 10.1% | 0.9% / 0.4% |
| Trading code (other repo) | 23 + 14 | 6,403 | 1.37B | 5.5M | 19.6% / 38.7% | 55.1% / 42.2% | 14.9% / 12.2% | 3.8% / 3.3% | 0.4% / 0.2% |
| Research and study | 12 + 0 | 695 | 116.1M | 834k | 17.6% / 42.7% | 60.4% / 39.7% | 17.6% / 11.8% | 2.2% / 4.9% | 0.3% / 0.2% |
| Writing | 15 + 13 | 727 | 94.8M | 665k | 22.2% / 45.8% | 45.4% / 28.4% | 22.5% / 14.1% | 3.7% / 2.4% | 3.2% / 3.4% |
| Film | 2 + 0 | 361 | 74.7M | 232k | 11.9% / 33.5% | 37.6% / 35.7% | 22.9% / 14.0% | 21.4% / 12.8% | 0.0% / 0.0% |
| Throwaway tests | 2 + 0 | 9 | 392k | 1,153 | 0.0% / 0.0% | 0.0% / 0.0% | 100.0% / 100.0% | 0.0% / 0.0% | 0.0% / 0.0% |

- **Research and study swarms read the most**: 60.4% of their tokens, against 42.2% for Starling's own code.
- **The film swarm tested the most**: 21.4%. That includes looking at rendered frames, which the rule counts as a visual check.
- **Writing swarms had the most explicit review**, 3.2%. They and the film swarm also communicated the most (22.5% and 22.9%).
- **Starling's own code got far more testing than the trading code**: 12.9% against 3.8%.
- The throwaway test swarms barely ran: 9 calls in total.

Per swarm, share of that swarm's tokens:

| Swarm | Kind | Birds + subagents | Active | Calls | Tokens | Generated | Coding | Reading | Comm. | Testing | Review |
|---|---|---|---|---|---|---|---|---|---|---|---|
| mmofstrat | Trading code (other repo) | 21 + 8 | 12-06 02:11 to 12-06 15:29 | 4,959 | 1.11B | 4.5M | 20.4% | 57.0% | 13.6% | 3.3% | 0.4% |
| (untagged) | Starling code | 3 + 34 | 12-03 23:19 to 12-04 21:11 | 6,185 | 1.02B | 3.5M | 14.1% | 38.3% | 23.2% | 13.9% | 1.6% |
| release | Starling code | 13 + 6 | 12-05 14:04 to 12-06 15:28 | 3,454 | 743.0M | 2.4M | 20.5% | 46.1% | 12.8% | 11.6% | 0.3% |
| mmof | Trading code (other repo) | 2 + 6 | 12-04 05:38 to 12-04 13:55 | 1,444 | 254.8M | 1.0M | 16.1% | 46.9% | 20.4% | 6.0% | 0.3% |
| swarmend | Starling code | 2 + 0 | 12-05 02:14 to 12-05 08:21 | 971 | 225.1M | 812k | 28.5% | 49.4% | 9.0% | 11.2% | 0.3% |
| queue | Starling code | 5 + 4 | 12-05 03:23 to 12-05 08:06 | 749 | 144.3M | 453k | 25.1% | 37.1% | 14.6% | 13.2% | 0.2% |
| swarmfilm | Film | 2 + 0 | 12-04 21:15 to 12-05 04:31 | 361 | 74.7M | 232k | 11.9% | 37.6% | 22.9% | 21.4% | 0.0% |
| top100 | Research and study | 3 + 0 | 12-04 15:31 to 12-05 03:35 | 355 | 66.2M | 462k | 14.4% | 60.6% | 19.9% | 2.7% | 0.0% |
| swarmblog | Writing | 6 + 5 | 12-05 14:09 to 12-06 15:28 | 340 | 53.2M | 300k | 17.1% | 50.3% | 22.8% | 2.4% | 5.1% |
| council | Research and study | 4 + 0 | 12-05 05:07 to 12-05 14:17 | 195 | 32.0M | 219k | 24.1% | 63.1% | 9.4% | 2.5% | 0.7% |
| edit | Writing | 6 + 0 | 12-06 14:30 to 12-06 14:47 | 247 | 27.6M | 267k | 37.8% | 37.3% | 16.0% | 7.9% | 0.0% |
| pelican | Starling code | 1 + 0 | 12-04 02:26 to 12-04 03:17 | 86 | 19.7M | 264k | 24.0% | 39.0% | 3.4% | 28.8% | 0.0% |
| claudenote | Research and study | 5 + 0 | 12-06 14:35 to 12-06 15:11 | 145 | 17.8M | 153k | 17.6% | 54.8% | 23.8% | 0.0% | 0.6% |
| agentswarms | Writing | 3 + 8 | 12-05 14:57 to 12-06 02:02 | 140 | 14.0M | 98k | 10.9% | 43.0% | 34.4% | 0.0% | 2.2% |
| fable | Starling code | 1 + 0 | 12-04 01:36 to 12-04 02:11 | 63 | 13.4M | 170k | 41.9% | 31.0% | 3.6% | 19.0% | 0.3% |
| manage | Starling code | 1 + 0 | 12-05 14:05 to 12-05 14:17 | 65 | 7.3M | 31k | 12.2% | 77.0% | 3.3% | 7.5% | 0.0% |
| swarmfilm-mend | Starling code | 1 + 0 | 12-04 22:15 to 12-04 22:27 | 60 | 7.1M | 30k | 20.1% | 51.7% | 13.9% | 7.2% | 0.0% |
| judgetmp | Throwaway tests | 1 + 0 | 12-05 14:12 to 12-05 14:15 | 7 | 289k | 677 | 0.0% | 0.0% | 100.0% | 0.0% | 0.0% |
| captest | Throwaway tests | 1 + 0 | 12-06 03:12 to 12-06 03:13 | 2 | 103k | 476 | 0.0% | 0.0% | 100.0% | 0.0% | 0.0% |

## Across roles

Roles come from the hcom journal, not from the tokens: what each bird was asked to do and what it sent back.
An **outside judge** sent at least 3 verdicts and at least one for every two requests it received. **Judged and built** birds sent a
verdict or were asked to judge, but mostly did other work. An **explorer** got explore-phase requests and no build request. Every
other bird that received requests is a **builder**.

| Role | Birds + subagents | Calls | Tokens | Share of all tokens | Generated | Coding | Reading | Communication | Testing | Review |
|---|---|---|---|---|---|---|---|---|---|---|
| builder | 53 + 21 | 9,075 | 1.95B | 50.8% | 8.9M | 23.4% / 47.1% | 49.3% / 37.0% | 13.6% / 8.6% | 7.9% / 4.9% | 0.2% / 0.2% |
| judged and built | 10 + 48 | 8,557 | 1.46B | 38.2% | 4.2M | 15.2% / 32.5% | 41.2% / 33.5% | 20.7% / 16.0% | 11.1% / 10.5% | 1.2% / 0.8% |
| outside judge | 9 + 1 | 1,815 | 361.3M | 9.4% | 1.4M | 10.7% / 18.2% | 60.3% / 47.8% | 15.9% / 21.1% | 10.4% / 9.9% | 1.5% / 1.8% |
| explorer | 8 + 1 | 374 | 57.0M | 1.5% | 449k | 16.1% / 42.6% | 56.9% / 39.1% | 20.2% / 9.9% | 2.8% / 7.7% | 0.0% / 0.0% |
| no requests | 1 + 0 | 7 | 289k | 0.0% | 677 | 0.0% / 0.0% | 0.0% / 0.0% | 100.0% / 100.0% | 0.0% / 0.0% | 0.0% / 0.0% |

- **Judging cost about a tenth of the tokens.** The 9 outside judges used 361.3M, 9.4% of the total.
  60.3% of a judge's tokens were reading and 10.4% testing; the explicit "review" label caught 1.5%.
  The 10 birds that judged and built also judged, so a tenth is a floor for what checking cost.
- **Builders spend 23.4% of their tokens coding**, and 47.1% of what they generate is code. Even for a builder,
  reading is the largest share at 49.3%.
- **Explorers were cheap.** 8 explorers used 57.0M, 1.5% of the total. They are short-lived: 374 calls between them.

## Outer birds against native subagents

| | Calls | Tokens | Share of all tokens | Generated | Mean tokens per call | Mean generated per call |
|---|---|---|---|---|---|---|
| Claude Code outer bird | 10,437 | 2.24B | 58.6% | 10.8M | 214,902 | 1,037 |
| Claude Code native subagent | 1,099 | 219.1M | 5.7% | 1.0M | 199,352 | 923 |
| Codex outer bird | 5,286 | 947.7M | 24.8% | 2.3M | 179,290 | 437 |
| Codex native subagent | 3,006 | 419.4M | 11.0% | 842k | 139,523 | 280 |

- **Native subagents used 16.7% of the tokens** (638.5M in 4,105 calls). They read more than their birds
  (52.4% against 46.3%) and code less (11.4% against 20.5%).
- **Subagents are not small.** A subagent call carried 199,352 tokens on average in Claude Code and
  139,523 in Codex, close to an outer bird's.
- **One bird's subagents outspent the bird.** The Codex bird @nida used 287.6M itself and 393.1M through 32 subagents.
  Together that is 17.8% of everything measured.
- **Codex birds communicate more**: 23.7% of their tokens against 12.7% for Claude Code birds, partly because
  messaging their own subagents counts as communication. Codex generated 380 tokens per call and Claude Code 1,026.

## Where the spend concentrates

- The top 5 birds (with their subagents) used 38% of the tokens, the top 10 56%, the top 20 79%.
- 21 birds used more than 50M each. 7 used less than 1M. The median bird used 16.0M.
- The five largest: @nida (untagged, 680.7M), @btwx (mmofstrat, 207.2M), @zeno (untagged, 206.8M), @guru (swarmend, 187.4M), @btecon (mmofstrat, 181.3M). All five worked for many hours.

## This post's own swarm

The `swarmblog` swarm wrote "Swarm Riding for Dummies". Its first bird started on 5 December at 14:09 and the swarm was still running
at the cutoff, so these are its numbers up to 6 December 15:30.

| Bird | Harness | Role | Calls | Tokens | Generated | Mostly |
|---|---|---|---|---|---|---|
| @nano | Claude Code | outside judge | 111 | 19,477,075 | 82,190 | reading 54%, communication 21% |
| @muse (5 subagents, 179k) | Claude Code | builder | 100 | 16,220,028 | 114,637 | reading 56%, coding 24% |
| @lozi | Claude Code | builder | 95 | 16,029,035 | 92,664 | reading 41%, communication 31% |
| @luvo | Codex | explorer | 13 | 665,736 | 5,664 | reading 48%, coding 27% |
| @zero | Codex | builder | 15 | 637,885 | 2,265 | planning 34%, reading 30% |
| @vuni | Codex | explorer | 6 | 199,511 | 2,237 | communication 60%, reading 40% |
| **Total** | | | **340** | **53,229,270** | **299,657** | reading 50.3%, communication 22.8% |

- The swarm used **53.2M tokens and generated 300k** (0.56%). Cache reads were 95.6%.
- By activity: reading 50.3%, communication 22.8%, coding 17.1% (which here means writing the post, the source files and scripts),
  explicit review 5.1%, testing 2.4%. Coding is 44.0% of what the swarm generated.
- Explicit review is 5.1% here against 0.7% across all swarms. The judge @nano sent 15 verdicts and used the most tokens of any bird in the swarm.
- The three Codex birds ran for minutes each and used 1.5M together, 2.8% of the swarm.
- **Not in these numbers:** @peru and @taro (their transcripts are not on disk), and the lead, which ran in Antigravity and
  exposes no token counts. The true total is higher by an unknown amount.

For scale: this whole swarm is 1.4% of the tokens measured. A writing swarm of short tasks is cheap next to a coding swarm
whose birds work all day.

## The lead and the retrospective

These are real swarm costs that sit outside the roster, so they are not in the totals above.

- **Lead sessions in Claude Code: 596.0M tokens, 1.2M generated, 2,602 calls** across 3 sessions. Adding them would raise the
  total by 15.6%. A lead joins hcom ad hoc, so the board has no transcript for it. These sessions were found by a rule: a
  Claude Code session, not on the roster, that ran `./starling up`, `dispatch`, `ams`, `work`, `end` or `spawn` at least three
  times. The same session may hold work that had nothing to do with a swarm, so treat this as an upper estimate of lead cost.
  Their mix: reading 49.5%, communication 14.6%, coding 13.4%, other 11.2%.
- **Retrospective reviews: 2.5M tokens, 26k generated** in 4 Codex sessions that `./starling end` started.

## Takeaways for the blog reader

1. **Agents spend their tokens re-reading, not writing.** 97.9% of 3.83B tokens were the context being read again, and
   0.39% were generated. What drives a swarm's token count is how large each bird's context is and how many calls
   it makes with it. Keeping contexts small (a fresh bird for a new slice, a pruned brief between phases) attacks the number
   that matters. Asking agents to write less does not.
2. **Most tokens go on looking around, not on talking.** Communication was 16.6% of tokens, and messages between birds
   only 7.6%. Reading was 47.3%: nearly half of all calls were an agent reading files, logs or history. One caveat:
   a received message is paid for by the recipient as context, which this split cannot show.
3. **Independent judging cost about a tenth of the tokens, and looks like reading.** The outside judges used 9.4% of the total. The
   "review" label shows 0.7%, because a judge mostly reads and reruns checks. Anyone measuring review by counting verdict
   messages will undercount it badly.
4. **A few long-lived birds are most of the bill.** Ten birds of 81 used 56%. Explorers, which are short-lived, used 1.5%
   between all 8 of them. Native subagents are not free either, at 16.7%, and the lead's own sessions, which are not on the roster, would add about
   16% more.

What this does not show: whether the spend was worth it. There is no outcome measure here, so nothing says a swarm did
better or worse than one agent with the same tokens. That comparison is still the benchmark plan.

## Method, checks and limits

- **Source of truth.** Token counts come from the harnesses' own records: `message.usage` in Claude Code transcripts and
  `token_usage_record` in Codex rollouts. Nothing is estimated. Reading and categorising is done by `createTokenLedger` from
  `bridge/token-usage.mjs` (rule v2.1, file SHA-256 `a639f8ac8884b0ec…`), unchanged.
- **Finding every bird.** The hcom `instances` table holds only current birds (17 of them). The other 63 came from the snapshot
  that every "stopped" event carries, and 1 from a session id the database had recorded for a bird. As a cross-check, every Claude Code transcript on
  disk that opens with this database's hcom marker was already in that set.
- **No double counting.** Each transcript is read once. hcom rows for native subagents (22 of them) are dropped because the ledger
  reads subagents as children of their bird. Calls are then de-duplicated across all files by API id; that removed 2 calls.
- **Checks that passed.** The four token parts add up to the total exactly. Swarm totals and outer-plus-subagent totals each add up
  to the grand total (the script stops if they do not). An independent Python count of four birds (@muse, @nano, @zero, @tern)
  matched the script's calls, tokens and generated tokens exactly. Two runs at the same cutoff gave identical numbers.
- **Limits.** One team, its own repositories, under three days. Timestamps decide the cutoff, so a call in flight at 15:30 may be
  missing. Swarm kinds are assigned by hand from each swarm's goal. Roles are a rule over the journal, and a bird that changed
  jobs gets one label.

## Reproduce

```bash
node work/blog-swarm-riding/analyze-tokens.mjs --until 2026-12-06T15:30:00Z
python3 work/blog-swarm-riding/render-token-analysis.py work/blog-swarm-riding/token-stats.json work/blog-swarm-riding/TOKEN-ANALYSIS.md
```

The first command rewrites `token-stats.json` and prints the tables. The second writes this file from that JSON, so no number
here is typed by hand. The script reads `runtime/hcom-state/hcom.db`, `~/.claude/projects` and
`~/.codex/sessions`, and writes only `token-stats.json`. Without `--until` it counts up to now. The numbers stay reproducible only while
the transcripts stay on disk.
