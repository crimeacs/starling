# Decision: claude-note and the claude-notes vault in Starling

Date: 2026-12-06. **Rev 2** after REJECT #25544 (gate moved from dispatch to spawn; latency, benign-exit and disk rows corrected). Synthesized by claudenote-hobo from three independently explored, judge-reviewed slices in `/Users/anovosel/Documents/starling/work/claude-note-study`:
`explorer-architecture.md` (rev 2) with `metrics-architecture.json`, `explorer-telemetry.md` with `metrics-telemetry.json`, and `explorer-ams-design.md` (rev 2, accepted #25009).

Two different things are decided here and must not be confused:
- **`claude-notes`** = the vault, `/Users/anovosel/Documents/claude-notes` (private Markdown notes plus machine state).
- **`claude-note`** = the engine, `/Users/anovosel/Documents/claude-note` (Python CLI, hooks, worker; v2.2.0 at `39e7b9c`).

## 1. Executive decision matrix

| | (a) Starling public/default `install.sh` (new users, new devices) | (b) Founder's own new devices and agents |
|---|---|---|
| **Verdict (`claude-notes`)** vault | **NO, never.** Not bundled, copied, linked or used as a template. | **YES, curated Markdown only** (about 172 MiB), synced through a private git remote. **NO** to copying `.claude-note/` runtime state or the 5 credential-shaped files before review. |
| **Verdict (`claude-note`)** engine | **NO bundling.** `install.sh` stays zero-npm, zero-Python. Starling ships only a detect-and-gate seam; README gets an OPT-IN "add memory" section. | **YES, as a SEPARATE private setup** using `scripts/install-from-checkout.sh --non-interactive`, run with automatic injection off for Starling-spawned birds and with collection scoping. |

Short form: the vault is private data, and the engine is a personal tool. Neither goes into the public installer. On the founder's machines both are useful, provided automatic injection is scoped and gated.

## 2. Value vs. harm balance sheet

All figures are from the two metrics files unless marked "live". Telemetry covers **2,247 transcripts** (1,759 Claude Code, 399 Antigravity, 89 Codex), of which 91 carried injections: 417 recall and 437 sentinel injections in total.

### Harm and cost

| Dimension | Measured | Source |
|---|---|---|
| Cross-project leakage, automatic recall in Starling sessions | **64.2%** of 419 injected notes belong to another project (236 Foresyn/Sweat); 61.5% of injections contain no Starling note. The by-intent hand labels give the same 64.2% (79 of 123 hits). | telemetry |
| Sentinel noise | **86.4%** of note-bearing sentinel injections carry no note from the session's project (241 of 279). **32.7%** fire on benign exits (143 of 437: no-match grep/diff, bare exit codes, red tests, timeouts). Caveat: 27 of the 143 are red test runs, which can be real, unexpected failures; without them the rate is 26.5%. Failure class "unknown" in 90.4%. | telemetry |
| Latency paid before every prompt | Prompt hook p50 **2,942 ms** (field log, 54 prompt-hook calls). All 172 non-skipped calls: p50 2,337 ms, p95 6,694 ms. Benchmark: **7,261 ms** cold, **1,725 ms** warm median. | telemetry |
| Recall server stability | **17.5%** of server calls fail (45 of 257). Error log since 2026-10-12: **2,166** deadline errors, 2,073 of them in the `vector_sql` phase; 3,625 server starts. | telemetry |
| Vault contents | 91,568 files, 21.8 GB apparent, 13.1 GiB on disk. **85,518 (93.4%)** are `.claude-note/` runtime files. Curated notes are about **172 MiB**. Not a git repo. Live recount at synthesis time: 85,726 of 91,790 files, still 93.4%; the vault grows while agents run. | architecture, live |
| Private content | 2,130 root notes mention Sweat, 1,033 Foresyn, 498 Regtime, 335 Kalshi. **5 files** match credential-shaped patterns (not opened). `privateOrProjectSpecificLeakRisk: true`. | architecture |
| Install footprint | Python 3.11+, uv, Bun + qmd, **3.0 GB** qmd index and GGUF models, 5 launchd agents, **14 global hook registrations** across 3 harness files, about 8 extra steps on top of Starling's 6. | architecture |
| Disk pressure | `/Users/anovosel/.local/share/claude-note/eval-nightly.log` records ENOSPC (no space left on device). Live: 5.1 GiB free on the system volume, while the vault holds 13.1 GiB, almost all runtime state, and grows as agents run. | judge, live |
| Synthesis backlog | Today's worker log: 263 notes written against **1,700** "session deferred without acknowledgement" records; 19 of 51 daily queue files lag. | telemetry |
| Context volume | 585 tokens per recall, 224 per sentinel (bytes/4). Worst Starling session: 67,011 bytes. Worst overall: about 74k tokens. | telemetry |
| AMS Explore coupling | Every explorer's prompt hook runs the same query on the same brief and gets the same top notes; `remember` reindexes at once, so a mid-flight note reaches peers. Neither path enters the hcom journal, so Starling's groupthink metric in `/Users/anovosel/Documents/starling/adapter/ams.mjs` reads too low. | AMS design |
| AMS Prove context bloat | Each hcom message is a new prompt and can add off-slice notes, undoing the lead's pruning; capture stores unjudged swarm transcripts. | AMS design |

### Value

| Dimension | Measured | Source |
|---|---|---|
| Explicit, well-named queries work | Starling-named queries returned **3 to 4 relevant notes out of 4** (benchmark 3 of 4; five swarm prompts 4 of 4). | telemetry |
| Notes that were used | Agents touched an injected note after 6 of 109 Starling recall injections (5.5%) and 57 of 417 overall (13.7%); upper bound. 8 named Starling notes were opened after injection. | telemetry |
| What Starling lacks | Cross-goal domain lessons, error-keyed known fixes and cross-harness recall exist only in claude-note. Starling's room, `retro` and `who` cover one goal and fixes to Starling itself. | AMS design |
| Engine quality | Standard-library-only Python, 64 Python test files, a clean `recall` / `remember` / `doctor` surface, and an unattended installer. | architecture |

**Reading the balance:** the search engine is good when asked a real question. The automatic triggers are the problem: they are slow, mostly off-project, and couple agents that AMS wants independent. So keep explicit recall and gated writes, and turn automatic injection off for swarm workers.

## 3. Nuances caught by the judge and telemetry

- **(a) An unattended installer already exists.** `/Users/anovosel/Documents/claude-note/scripts/install-from-checkout.sh` with `--non-interactive` closes stdin and has 0 `read` calls (re-checked). The 6 `read -p` prompts are only in the legacy `/Users/anovosel/Documents/claude-note/install.sh`. Prompts are not the obstacle to bundling; the dependency stack and global hooks are.
- **(b) No SQLite lock contention in qmd.** Zero "database is locked" or `SQLITE_BUSY` records. `proof_revision_mismatch` is a **40%** baseline (988 of 2,473 refreshes) and is 39.5% even with no overlapping refresh, so it is not caused by parallel birds.
- **(c) No existing switch gives "prompt recall off, vault-backed sentinel on".** `CLAUDE_CODE_HOOKS_ENABLED=false` silences recall, sentinel and capture together (`/Users/anovosel/Documents/claude-note/src/claude_note/recall.py` L1600, `/Users/anovosel/Documents/claude-note/src/claude_note/sentinel.py` L303). `CLAUDE_NOTE_RECALL=off` leaves the sentinel with generic advice only (602 bytes against 1,091). The clean gate needs two new switches, `CLAUDE_NOTE_PROMPT_RECALL=off` and `CLAUDE_NOTE_CAPTURE=off`, plus collection scoping. Both switches are **proposed, not implemented**; `/Users/anovosel/Documents/claude-note/src/claude_note/enqueue.py` has no environment gate today.
- **(d) The nightly eval does not represent field use.** It reports 0% off-topic and 100% right-note-injected; field logs show 64.2% off-project. The eval set needs rebuilding from `/Users/anovosel/.local/share/claude-note/recall.jsonl`.
- **Caveats on the numbers.** Leakage labels come from one annotator (no second rater, no kappa). The injection format exists only since 2026-11-27. Claude Code subagent transcripts were not scanned. "1,700 deferred" counts log records for one day, not distinct stuck sessions. The Antigravity ToS position of claude-note's own plugin hook (`/Users/anovosel/.gemini/config/plugins/claude-note/hooks.json`) is unverified.

## 4. Action plan

### Starling

1. **Keep `/Users/anovosel/Documents/starling/install.sh` unchanged** in its dependencies: no Python, no qmd, no global hooks. Add an optional "Add memory" README section that points to claude-note's non-interactive installer.
2. **Spawn-time seam (detect, never install).** `./starling dispatch` only sends a message (`cmdDispatch` in `/Users/anovosel/Documents/starling/starling` calls `runFastSend`), so it cannot change the environment of a running bird, and a bird's role changes per task inside one process. The gate is therefore set **once, at spawn, for the life of the process**: when claude-note is on PATH, `./starling spawn` (the `launchHcomBirds` path) launches every non-lead Claude Code and Codex bird with `CLAUDE_NOTE_PROMPT_RECALL=off` and `CLAUDE_NOTE_CAPTURE=off`. No spawned bird gets automatic prompt recall in any phase. The sentinel stays on. Until claude-note ships those switches, spawn sets `CLAUDE_NOTE_RECALL=off` and accepts the degraded sentinel. Never set `CLAUDE_CODE_HOOKS_ENABLED=false` for this purpose.
   - **Judge and lead recall are explicit.** A Judge runs `claude-note recall "<terms>"` itself when it wants prior gotchas; the command is not a hook, so the switch does not block it. The lead is the human's own session, is not spawned by Starling, and keeps its normal hooks.
   - **Birds Starling does not launch with an environment** (Antigravity peers started through the official harness, or sessions that joined an existing swarm) are covered by upstream item 3 below: no automatic recall on hcom-delivered messages. That is defence in depth for spawned birds and the only cover for these.
   - Rejected alternative: a per-session gate file that the claude-note hook reads by session id. It follows the role per task, but it needs a new shared file contract on both sides for a gain the two mechanisms above already give.
   - To verify when building: that hcom's launch script passes the two variables through to the harness process (it already exports its own `HCOM_*` variables there).
3. **Collection scoping.** Birds may only recall from a per-swarm allow-list (the repo's own notes plus its `agentmem` folder). `./starling doctor` reports the active provider and collections.
4. **Lead recall at goal start.** The lead runs one explicit recall and records the hits in the room as "Prior leads (unverified)" with note paths, then chooses which explorer gets which lead.
5. **Judge-gated promotion.** `./starling end` writes a lesson to memory only for findings with a contributor-disjoint `VERDICT: ACCEPT`, carrying the verdict id. Rejected findings are never promoted.
6. **Make the coupling visible.** Journal `RECALL: <note ids>` events when recall is on, and add shared-injection overlap to the groupthink metric.
7. **Acceptance checks** (all on a device with the hooks installed):
   - A bird launched by `./starling spawn` gets 0 bytes from its prompt hook on an hcom-delivered brief. Counterfactual: the same bird launched without the switches gets more than 0.
   - The same holds after that bird is given a prove task and then a judge task in the same process (the gate does not depend on role).
   - An induced Bash failure in that bird still yields a sentinel block with at least one vault note. Counterfactual: under the interim `CLAUDE_NOTE_RECALL=off` this check fails.
   - With capture off, `enqueue` writes no queue record for that bird's session.
   - An explicit `claude-note recall` run by a Judge bird returns hits.
   - An accepted finding is recallable after `./starling end`; a rejected one is not.

### claude-note (upstream)

1. Add `CLAUDE_NOTE_PROMPT_RECALL` (checked only in the prompt hook, which the Antigravity PreInvocation path also calls, `/Users/anovosel/Documents/claude-note/src/claude_note/antigravity.py`) and `CLAUDE_NOTE_CAPTURE` (checked in `enqueue`).
2. Scope automatic recall to the session's project; admit a cross-project note only when it outranks every in-project one. Collapse mirrored copies (15.7% of injected entries are duplicates).
3. Do not fire automatic recall on subagent hand-backs, hcom-delivered messages or very short prompts. This is also the gate for birds Starling cannot launch with an environment (11 of 32 Starling queries were hand-backs with 2 relevant hits of 44).
4. Sentinel: stay silent on exit 0, bare exit codes and no-match grep/diff; attach notes only when they share terms with the error. Fix the Antigravity PostInvocation path firing on exit 0.
5. Fix the recall server's `vector_sql` deadline failures, and clear or bound the synthesis backlog.
6. Move `.claude-note/state`, `queue` and `mutations` out of the vault so the vault is only notes, and bound their size; the machine has already hit ENOSPC.
7. Rebuild the nightly eval from field queries with hand labels and a second annotator.

### Founder: bootstrapping a new device (Mac or Linux)

1. Install Starling the normal way: clone, then `./install.sh`, then `./starling doctor`.
2. **Before any sync, on the current machine:** review the 5 credential-shaped files, then put only the curated Markdown of `claude-notes` (about 172 MiB) in a private git remote with `.claude-note/` ignored.
3. On the new device: clone claude-note at a pinned commit and run `scripts/install-from-checkout.sh --non-interactive --vault <path> --author <email> --claude-hooks --codex-hooks`. Add `--antigravity-hooks` only after the ToS question is settled.
4. Render `config.toml` from a private template (the current `/Users/anovosel/.config/claude-note/config.toml` holds 12 project-specific egress rules and is a personal record, not a template). Keep the template and secrets outside the public Starling repo.
5. Clone the curated vault, register qmd collections, then run `claude-note setup`, `claude-note refresh` and `claude-note doctor`. Expect a one-time download of about 2.1 GB of models and a 3.0 GB qmd cache (`/Users/anovosel/.cache/qmd/index.sqlite` is the index).
6. Verify with one explicit Starling-named recall that returns Starling notes, and one bird started with `./starling spawn` that receives no automatic injection on its first brief. Check free disk first: the models and index need about 3 GB.

## 5. Not decided here

- Whether a Starling-native memory (per-repo Markdown with `node:sqlite` FTS5) should replace the seam for users without claude-note. It is the agreed fallback from the architecture slice, not part of this decision.
- Whether "diversified recall" (different notes per explorer) is worth building. It needs the recall-on vs. recall-off experiment described in `explorer-ams-design.md` §7.
