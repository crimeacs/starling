# claude-note telemetry, latency and noise audit (Slice B)

Author: claudenote-ctele, 2026-12-06. Independent of `explorer-architecture.md` and `explorer-ams-design.md` (not read).
Numbers are in `metrics-telemetry.json`. Scripts: `/private/tmp/claude-503/s/413254424612/scratchpad/{mine,an,an2,rc,conc,fin}.py`.

## Verdict

The retrieval engine is good when an agent asks it a real question. The automatic triggers are the noise source.
In Starling sessions, about two thirds of automatically injected notes belong to another project, and agents
acted on an injected note after about 1 injection in 18.

## What was inspected

| Harness | Transcripts scanned | With claude-note injections | Injection window |
|---|---|---|---|
| Antigravity | 399 | 17 | 12-04 to 12-06 |
| Claude Code | 1,759 | 50 | 11-27 to 12-06 |
| Codex | 89 | 24 | 11-29 to 12-06 |
| **Total** | **2,247** | **91** | |

| Injection | Antigravity | Claude Code | Codex | Total |
|---|---|---|---|---|
| Recall (PreInvocation / UserPromptSubmit / developer message) | **41** | 341 | 35 | 417 |
| Sentinel (PostInvocation / PostToolUseFailure) | **66** (+39 delivered at the PreInvocation stage) | 332 | 0 | 437 |

Of the 39 Antigravity sentinel messages delivered at PreInvocation, 7 repeat one already delivered at PostInvocation.

## Cross-project leakage in Starling sessions

Two measurements, made differently, give the same rate.

**By note path (all 109 recall injections, 419 notes, sessions whose cwd is under `Documents/starling`):**

| Bucket | Notes | Share |
|---|---|---|
| Starling | 102 | 24.3% |
| Unclassified ("generic") | 48 | 11.5% |
| Another project | 269 | **64.2%** |

- Other projects: Foresyn/Sweat 236, making-money 14, trading 7, hightouch 5, Regtime 4, petcam 3.
  Salv appears inside the Foresyn vault (a Salv partnership-call transcript was injected) and is counted there.
- 67 of 109 injections (61.5%) contained no Starling note at all; 89 (81.7%) contained at least one from another project.
- By harness: Claude Code 73.5% off-project, Codex 62.5%, Antigravity 37.4%.
- A hand sample of the "generic" bucket was mostly off-topic too (Seedance API, KYB patterns, BRTI), so 64.2% is a lower bound.

**By intent (hand labels, 31 Starling-session queries with hits from `recall.jsonl`, 123 hits):**
44 hits relevant to what was asked (35.8%), 79 not (**64.2%**); 17 of 31 queries (54.8%) returned nothing relevant.
One annotator, labelled from query plus hit path.

Three causes are visible in the query log:

1. **Subagent hand-backs are treated as prompts.** 11 of 32 Starling queries began "Subagent hand back text below …";
   2 of their 44 hits were relevant.
2. **Throwaway prompts are searched.** "sorry wrong chat" returned four Foresyn meeting notes.
3. **Mirrored notes fill the slots.** 253 of 1,615 injected entries (15.7%) repeat a title already in the same
   injection (the same note under `notes/`, `foresyn/inbox/<date>/`, `foresyn/memory/`); one query returned the same note four times.

The nightly eval reports "off-topic 0%, right note injected 100%". The field rate is 64%, so the eval set does not represent real prompts.

## Sentinel false positives

| | All (437) | Starling (193) |
|---|---|---|
| Benign exit | 143 (**32.7%**) | 59 (30.6%) |
| – no-match `grep`/`diff` | 48 | 21 |
| – bare "Exit code N", no error text | 52 | 16 |
| – red test run | 27 | 22 |
| – timeout | 16 | 0 |
| Carried notes | 279 | 129 |
| Note-bearing with no note from the session's project | 241 (**86.4%**) | 98 (76.0%) |

- Failure class was "unknown" in 395 of 437 (90.4%).
- Antigravity fired the sentinel on exit code 0 four times, once after the command `true`.
- Typical miss: an hcom SQL error (`no such column: thread`) in a Starling session received two earthquake-magnitude memory notes.
- The benign classes mostly carry no notes (114 of 143), so their cost is the roughly 0.9 KB advisory text, not wrong advice.

## Latency

Live benchmark, `claude-note recall "starling swarm session termination"`, five consecutive runs:

| Run | Wall clock |
|---|---|
| 1 (cold) | **7,261 ms** |
| 2 | 2,592 ms |
| 3–5 | 1,741 / 1,623 / 1,709 ms |

Warm median 1,725 ms. Output 2,065 bytes; 3 of 4 hits were the right Starling notes, the fourth a Socure research page.

Field log (`recall.jsonl`, 172 non-skipped calls, 12-05 17:16 to 12-06 09:52): p50 2,337 ms, p90 5,781, p95 6,694, max 8,105.
The prompt hook's p50 is 2,942 ms, paid before every prompt.

The recall server is unstable: 45 of 257 server calls (17.5%) ended in a deadline or transport error, and 62 of 175 calls fell back to SQLite.
`recall-server.err` since 10-12 records 3,625 server starts, 2,166 deadline errors (2,073 in the `vector_sql` phase) and 3,506 "poisoned" retirements.

## Injected volume

| | Mean | p95 | Approx. tokens (bytes/4) |
|---|---|---|---|
| Recall injection | 2,342 B | 2,684 B | 585 |
| Sentinel injection | 895 B | 1,436 B | 224 |
| Per session (91 sessions) | 15,029 B | 65,057 B | 3,757 |

Median session 2,966 B; the largest took 296,080 B (about 74k tokens) across 189 injections. Total 1.37 MB, about 342k tokens.
Starling: 50 sessions, 427,878 B (about 107k tokens), largest 67,011 B over 36 injections.

## Multi-agent concurrency

- **`proof_revision_mismatch`**: 988 of 2,473 index-refresh records (40.0%). It reaches agents as
  "Index freshness: proof_revision_mismatch" after `claude-note remember` (exit 0) in 21 Antigravity, 6 Codex and 4 Claude Code Starling transcripts.
  It is mostly not a concurrency effect: 50.9% when another refresh overlapped (n=106) against 39.5% when alone (n=2,367).
  Vector proof failed in 1,625 of 2,473 refreshes (65.7%).
- **"Could not run qmd update"**: zero real occurrences; the only matches are the task prompt quoting it.
- **SQLite locking**: zero "database is locked" or `SQLITE_BUSY` in the server and worker logs.
- **Recall under load**: no sign of contention. Failure rate was 27.4% with no other call within 5 s (n=146) and 7.7% with one (n=26); only 3 calls had two or more.
- **Synthesis backlog**: 19 of 51 daily queue files are not fully consumed; today's lag is 754 KB of 70 MB, the largest is 11-05 with 58.7 MB.
  Today's worker log shows 263 notes written against 1,700 "session deferred without acknowledgement", 566 "incompatible session state" and 4 `rss_limit` stops.

## Wins

A later tool call named an injected note after 6 of 109 Starling recall injections (5.5%) and 3 of 193 sentinel injections; across all projects, 57 of 417 (13.7%).
This is an upper bound, because it also matches a session writing that note itself.

Starling notes touched after being injected:

- `starling-bridge-never-delivered-hcom-messages-to-antigravity-pee.md` (Antigravity, 12-06)
- `codex-on-path-is-a-stale-homebrew-0-22-0-opt-homebrew-bin-codex.md` (Antigravity, 12-05)
- `starling-board-2026-12-04.md` (Codex, 12-05)
- `starling-lead-identity-2026-12-04.md` (Antigravity sentinel, 12-04)
- `public-release-goal.md` (Claude Code, injected 12-06 04:14, read with `sed` at 13:31; an earlier match was the session writing it)
- `stall-alerts-fire-on-idle-and-ghost-leads.md`, `starling-suite-copy-roster-paths.md` (Claude Code sentinel)
- `citation-verification.md` (Claude Code, blog research)

Recall does well when the prompt names Starling: "restart swarm server run starling debug", "public release easy install viral"
and three other swarm prompts each returned four Starling notes out of four.

## Devil's advocate

- **cwd is not intent.** Starling swarms run trading work (`work/mmofstrat`), so an earthquake memory in a Starling session can be on-topic.
  That is why the second measurement labels by intent; it lands on the same 64%.
- **Reading the snippet may be enough.** Each entry carries about 250 characters of the note, so a lesson can land without the note being opened.
  The 5.5% open rate understates use by an unknown amount.
- **The window is short.** This injection format exists only since 11-27 (Antigravity since 12-04).
- **The classifiers are regex heuristics and the labels are one person's.** No second annotator, no kappa.
- **The benign-sentinel count is conservative in one direction and loose in the other.** A red test run can be a real, unexpected failure.

None of these reverses the finding: targeted queries work, untargeted automatic ones mostly return another project's notes.

## Candidate plan

1. Scope automatic recall in a swarm bird to the session's project (its `agentmem` folder plus notes naming the project); admit a cross-project note only when it outranks every in-project one.
2. Do not fire on subagent hand-backs, hcom-delivered messages or prompts under about five content words.
3. Collapse mirrored copies of a note before filling the four slots.
4. Sentinel: stay silent on exit 0, bare exit codes and no-match `grep`/`diff`; attach notes only when they share terms with the error text.
5. Rebuild the nightly eval from `recall.jsonl` field queries with hand labels.

**Fallback:** switch automatic injection off for swarm birds, keep manual `claude-note recall`, and have the lead run one recall per task and post the hits in `PROJECT_ROOM.md`.

## Not covered

- Claude Code subagent transcripts (`projects/*/*/subagents`) were not scanned.
- No Codex sentinel injections exist to measure.
- Hook process start-up time beyond the logged `ms` was not measured separately.
- Whether an opened note actually shortened the task was not judged; only that it was touched.
