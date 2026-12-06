# Explorer C: AMS phases vs. claude-note auto-recall (Starling-native view)

Author: claudenote-hobo (Claude Code, Opus 5.5). **Rev 3**: gate moved from dispatch to spawn after judge #25544. Rev 2 was accepted by outside Judge claudenote-cnjudge (#25009) after REJECT #24815 (claudenote-cnjudge): the gating mechanism is re-specified (§5 change #1) and the settings.json evidence row is corrected. Diagnosis (§1-§3) and promotion (change #3) are unchanged.
 Written without reading explorer-architecture.md or explorer-telemetry.md.
Date: 2026-12-06.

## What I read (evidence)

| Source | What matters here |
|---|---|
| `PROJECT_ROOM.md` | Per-goal brief: goal, finished-means, constraints, owners, **Accepted decisions**. Rewritten per goal; no cross-goal search. Decision: groupthink metric is "measured honestly from observed message topology (`peerBroadcasts / totalPhaseEvents` during `explore`)". |
| `bridge/swarm-retro.mjs:151-175` | `./starling retro` runs a read-only Codex review of the goal-scoped journal and commits a proposal to `docs/retrospectives/` on a review branch. Prompt: "Keep the proposal focused on Starling." It records `traveledDiscoveries` counts. It is about fixing Starling, not about the domain lessons a goal learned. |
| `bridge/swarm-end.mjs` | Durable end record (`runtime/swarm-ends.json`) with final board + history. Lifecycle, not knowledge. |
| `starling:1508` `cmdWho`, `adapter/findings.mjs` | `who` answers "whom to ask" from the journal and git flight commits; findings carry claim/evidence/doubt and a "traveled" signal. Scope: one swarm's journal. |
| `SKILL.md` §5 | Retrospective is invoked at `end`; nothing promotes a lesson into any cross-session store. |
| `install.sh` | No claude-note, qmd or memory hooks. Has a hard ToS guard against hooking Antigravity via hcom. |
| `claude-note/src/claude_note/recall.py:97-106` | Prompt recall injects up to `inject=4` hits, `context_token_budget=4096` bytes, `packet_bytes=8192`, on **every** `UserPromptSubmit`. Off-switch: `CLAUDE_NOTE_RECALL=off` (`recall.py:140`). Hits are marked `"verification": "unverified"` unless a receipt-verified claim. Off-switch semantics: see the settings.json row. |
| `claude-note/src/claude_note/remember.py:5,126-187` | `remember` writes the note and **reindexes immediately "so the very next" recall finds it**; `--no-index` defers. Rev 2 qualifiers: the reindex is `qmd update` (lexical) only, not embed, so meaning-only matches lag; and a note can come back "Staged for review" (exit 2, L173-175), which is not recallable. §1.2 holds for lexical hits on unstaged notes. |
| `~/.claude/settings.json` + hook entry points | On this device: `UserPromptSubmit` runs `claude-note enqueue` and `claude-note hook recall`; `PostToolUse`/`PostToolUseFailure` (matcher Bash) run `claude-note hook sentinel`. *Corrected (rev 2):* the shell gate `CLAUDE_CODE_HOOKS_ENABLED=false` covers only enqueue, **but** `recall.py:1598`, `sentinel.py:303` and `antigravity.py:125` also return early on it. So that variable turns off **all three**. `CLAUDE_NOTE_RECALL=off` sets `Settings.enabled=False` (`recall.py:140`), and the sentinel loads that same `Settings` (`sentinel.py:274`), so it also strips the sentinel's vault notes and leaves generic advice only. Neither variable gives "prompt recall off, sentinel with vault notes on". |
| This session | The hcom `#ams-design` request was delivered to me as a `UserPromptSubmit`, so the recall hook keyed on the **broadcast brief text**, not on anything I chose. |

## 1. Phase 1 (Explore): auto-recall is an unmetered coupling channel

AMS Finding 1 says explorers must not see each other's in-progress work, because shared context triples shared wrong answers (11% to 33%). Two claude-note paths break that, and Starling's metric would miss both.

1. **Same brief in, same notes out.** The lead sends one brief to N explorers. Every Claude/Codex/Gemini bird with the hook runs the same deterministic query over the same index and gets the same top 4 notes, placed before its own reasoning. Those notes are unverified leads, often stale. This is a shared prior with correlation near 1.0. It is the "everyone read the same wrong draft" failure, with the draft written last week.
2. **Mid-flight `remember` is a peer draft by another route.** `remember` reindexes right away. If explorer A writes "X is the cause" at minute 5, explorer B's next hcom-delivered message can surface it at minute 6. AMS forbids exactly this ("work independently without reading peers' in-progress drafts"), and it goes through the vault, not hcom.
3. **The AMS groupthink metric reads too low.** `peerBroadcasts / totalPhaseEvents` counts hcom topology only. Vault injections and vault writes never enter the journal, so a swarm can show "decoupled" on the board while every explorer started from the same four notes.

Devil's advocate on myself: all birds already share base-model priors, and a known gotcha (for example "auth 401 is deterministic, do not retry") is not groupthink. It saves money. My answer is that the two kinds of memory need different handling:
- **Error-keyed sentinel memory** fires after a command fails. It is keyed on that bird's own failure and is operational rather than shaping a hypothesis. It adds little correlation, so keep it on in every phase.
- **Prompt-keyed recall** fires before reasoning, is keyed on the shared brief and shapes hypotheses. That is the coupling, so turn it off for explorers.

## 2. Phase 2 (Prove): hooks defeat context pruning

AMS Finding 2 asks for tightly pruned worker context. With hooks on:
- Each hcom message a prover receives is a `UserPromptSubmit`, so each one can inject up to about 4 KB more. That text is keyed on the message ("ack", "rebase please", the judge's objection), not on the slice. Ten coordination messages can add about 40 KB of unpruned, off-slice context. The lead's pruning is undone below the level Starling controls.
- `claude-note enqueue` captures every bird's transcript for background synthesis. N parallel birds produce N near-duplicate session notes and N synthesis calls on the subscription. That is cost, and it pollutes the vault with unjudged swarm chatter that later recall will serve as "prior knowledge". This is the superstitious-learning loop that AMS counterfactuals exist to stop: lessons get written before the Judge has accepted anything.
- Sentinel stays cheap and relevant: it fires on that prover's own failures and is small.

## 3. Cross-session value: what Starling lacks and what it already covers

| Need | PROJECT_ROOM / retro / who / end | claude-note |
|---|---|---|
| Within-goal coordination, ownership, decisions | **Covered** (room, Accepted decisions, board) | Redundant |
| Who did what, attribution | **Covered** (`who`, flight commits, findings) | Redundant |
| Fixing Starling itself after a goal | **Covered** (`retro` proposal branch) | Redundant |
| Domain lessons that outlive the goal ("this API needs X", "this test flakes because Y") | **Missing.** The room is rewritten per goal, and retro is told to stay on Starling. | **Provides it** (typed, searchable notes) |
| Error-keyed "known fix" at the moment of failure | **Missing** | **Provides it** (sentinel) |
| Cross-project and cross-harness recall | **Missing** | **Provides it** (one index across Claude/Codex/Gemini) |
| Judge-gated truth | **Has the gate** (contributor-disjoint `VERDICT: ACCEPT`) | Lacks it: anything written is recallable at once |

So the two systems fit together: Starling owns the gate and claude-note owns the long-lived store. Today nothing connects them. Accepted findings never reach the vault, and unaccepted ones reach it with no gate.

## 4. Four options

| # | Option | (a) Default `install.sh` for new users/devices | (b) Personal bootstrap, user owns a vault |
|---|---|---|---|
| 1 | **Status quo**: Starling ignores claude-note | Fine for new users. But on any device that already has the hooks (this one), explore is silently coupled and the metric reads too low. | Coupled explore, unpruned prove, unjudged writes. Worst option for AMS. |
| 2 | **Bundle and turn on everything** (recall, remember, sentinel, enqueue) | Bad. Adds Python 3.11, uv, QMD and the Claude CLI to a zero-npm-dependency installer, ships an empty vault (no value on day 1), and raises egress/policy questions for strangers. | Maximum recall, and also maximum groupthink and context bloat (§1, §2). |
| 3 | **Phase-gated seam** (recommended): Starling sets the environment per bird role/phase and gates writes on the Judge | Ship the **seam only**: detect claude-note, never install it. If present, explore and prove birds get `CLAUDE_NOTE_PROMPT_RECALL=off` and `CLAUDE_NOTE_CAPTURE=off`, and the sentinel stays on with vault notes. The interim uses `CLAUDE_NOTE_RECALL=off`, which gives a degraded sentinel (change #1). Zero new dependencies. | Lead: one recall at goal start, written into a **"Prior leads (unverified)"** section of PROJECT_ROOM with note paths. The lead decides per explorer whether to pass a lead or hold it back (for example, give it to one explorer and keep it from another as a deliberate control). Explorers and provers: `CLAUDE_NOTE_PROMPT_RECALL=off` + `CLAUDE_NOTE_CAPTURE=off`. The sentinel stays on with its vault notes (change #1). Judge: explicit `claude-note recall` when it wants known gotchas (rev 3: no automatic recall for any spawned bird). Writes: `remember --no-index` into a per-goal quarantine; after `VERDICT: ACCEPT`, `./starling end` promotes accepted findings (claim + evidence + verdict id) into the vault and reindexes. Rejected ones stay in the archive and are never promoted. |
| 4 | **Starling-native only**: extend retro to emit `docs/lessons/*.md` in the repo and teach `who` to search them | Clean and dependency-free, but rebuilds search, typing and cross-project reach in a smaller form. Lessons stay inside one repo. | Duplicates the user's vault. Two memories that drift apart. |

## 5. Verdict

**Option 3.** For (a), the default installer ships only a detect-and-gate seam and installs nothing. For (b), the personal bootstrap runs claude-note under phase gates: prompt recall off for explorers and provers, sentinel on for everyone, recall on for the lead (snapshotted into the room) and the Judge, and vault writes promoted only after a contributor-disjoint `VERDICT: ACCEPT`.

Changes this implies (each with an acceptance check):
1. **Spawn environment (rev 2: two new claude-note switches; never `CLAUDE_CODE_HOOKS_ENABLED`).** Today no existing variable can separate prompt recall from the sentinel (see the evidence row). Required claude-note change, small and backward-compatible:
   - `CLAUDE_NOTE_PROMPT_RECALL=off`, checked **only** in `recall.hook_main` (the `UserPromptSubmit` path), not in `Settings.load`, so `sentinel.analyse` still searches the vault.
   - `CLAUDE_NOTE_CAPTURE=off`, checked in `claude-note enqueue`, so transcript capture can be turned off without the global hooks variable.
   **Rev 3 (judge #25544):** `./starling dispatch` only sends a message and cannot change a running bird's environment, and a bird's role changes per task within one process. So `./starling spawn` sets both switches once, for the life of the process, for every non-lead Claude Code and Codex bird. No spawned bird gets automatic prompt recall in any phase; a Judge runs `claude-note recall` explicitly. Birds Starling cannot launch with an environment (Antigravity, joined sessions) rely on claude-note not firing automatic recall on hcom-delivered messages. Spawn sets neither `CLAUDE_CODE_HOOKS_ENABLED` nor `CLAUDE_NOTE_RECALL`. **Interim**, until claude-note ships them: Starling sets `CLAUDE_NOTE_RECALL=off` only, and states the cost plainly. The sentinel falls back to generic failure-class advice (measured by the judge at 602 bytes vs 1091 bytes) and loses its vault notes. Capture stays on, so the vault gets unjudged swarm transcripts until `CLAUDE_NOTE_CAPTURE` exists.
   Acceptance check, on a device with the hooks installed:
   (a) An explore bird's prompt hook emits 0 bytes. Counterfactual: the same prompt without the switch emits > 0.
   (b) **Sentinel assertion:** an induced Bash failure in the same explore bird (e.g. a known-error string seeded in a test vault) yields a sentinel block that **contains at least one vault note path**. Counterfactual: with `CLAUDE_NOTE_RECALL=off` (the interim), (b) fails. This is the regression the rev-1 check could not see.
   (c) With `CLAUDE_NOTE_CAPTURE=off`, `enqueue` writes no queue record.
   Tests (a)-(c) run as direct `claude-note hook recall|sentinel` / `enqueue` invocations with stub payloads and fresh session ids, plus one end-to-end bird started with `./starling spawn`, re-checked after it is given a prove task and a judge task in the same process.
2. **Journal the injections.** When recall *is* on (lead/Judge, or if a user overrides), the bird or lead posts `RECALL: <note ids>` so `adapter/ams.mjs` can add shared-injection overlap (Jaccard of note ids across explorers) to the groupthink metric. Check: two explorers given an identical override produce overlap 1.0, and the metric rises.
3. **Promotion on acceptance.** `./starling end` collects `CANDIDATE:`/finding events with a contributor-disjoint `VERDICT: ACCEPT` and calls `claude-note remember --type <gotcha|decision|pattern>` with the verdict event id as provenance. Check: an accepted finding appears in `claude-note recall`. Counterfactual: a `VERDICT: REJECT`ed one does not.
   Residual (judge #25009): `claude-note hook antigravity` (antigravity.py:731) also recalls. If Antigravity birds are ever phase-gated, `CLAUDE_NOTE_PROMPT_RECALL` must be checked there too.
4. **No Antigravity hooking from Starling.** Starling only sets the environment. Whether claude-note's own Gemini plugin hook is allowed under Antigravity's ToS is **not verified here** and needs a check before the personal bootstrap enables the Antigravity wiring: `scripts/install-from-checkout.sh --antigravity-hooks` (flag exists at L98), or `claude-note setup --antigravity` / `claude-note install-antigravity-hooks`.

## 6. Fallback alternative (distinct)

**Diversified recall instead of no recall.** Keep recall on for explorers, but give each one a different slice: different collections, or ranks 1-4, 5-8 and 9-12 of the same query, so their priors are spread out instead of identical. That keeps more memory value and still breaks the correlation near 1.0. It is weaker because each explorer still anchors on unverified notes, and it needs claude-note changes (a rank-offset or collection setting per bird). Use it only if the recall-off experiment shows that explorers without recall repeat known mistakes often enough to cost more than the groupthink does.

## 7. What would prove me wrong

Run the same goal twice with 3 explorers each: recall on for all, and recall off (sentinel on). If the share of wrong answers held by more than one explorer is not higher in the recall-on run, and recall-off explorers hit known gotchas significantly more often, then prompt recall is not a material coupling channel and Option 1 with change #3 alone would be enough.
