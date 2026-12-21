# Changelog

## v0.6.0 (2026-12-21)

- **Append-Only Fragment Ledgers & Ledger-Only Auto-Reconcile (`git/ledger.mjs`, `git/flight.mjs`, `starling`):** Added `./starling ledger add|compile|status` so birds write immutable fragments under `.starling/ledger/<kind>/<id>.(json|md)` instead of editing shared root tables (`LOG.md`, `SOURCES.md`, etc.), with deterministic compilation on `mergeBird()`, `.git/` and symlink-escape guards, and `./starling git auto-reconcile @<bird>` verifying git blob/parent invariance so ledger-only conflicts skip redundant judge re-review.
- **Phase-0 Data Auditor & Scientific Claim Monitor (`bridge/discover.mjs`, `bridge/control-monitor.mjs`):** Added Phase-0 `data_auditor` role, `validateDataContract()` / `canUnlockExplorers()` (enforcing input SHA-256 digests, ID stability, clock-offset & cross-sensor checks, and `>=80%` positive-control scorable power), and `auditScientificClaim()` (flagging single-date dominance, missing abstention denominators, unverified ID joins, and floating-point `sum()` tie sensitivity).
- **Cryptographic Pre-Registration & Holdout-Budget Vault (`adapter/preregister.mjs`, `starling`):** Added `./starling ams preregister --thread <t> --plan <plan.md> --holdout <split-id>` and repo-wide `.starling/holdouts.json`; first matching spend is `confirmatory` and permanently marks the split `SPENT`, auto-labeling any later `ams judge --holdout` access `exploratory`.
- **Cross-Swarm Domain Memory Fabric (`adapter/project-memory.mjs`, `adapter/findings.mjs`, `starling`):** Added repo-hash-keyed `~/.starling/projects/<repo-hash>/facts.jsonl` store (`DATA_GOTCHA`, `NULL_RESULT`, `POSITIVE_CONTROL`, `FINDING`, `GRAVEYARD`), `./starling finding --promote --kind`, auto-seeding into `PROJECT_ROOM.md` on `starling up`, and automatic merging into `ams explore --with-library`.
- **Stage-Gate Evidence Ladder & Bottleneck Auto-Pivot (`adapter/evidence-ladder.mjs`, `bridge/recovery-policy.mjs`, `starling`):** Added `./starling ladder init|status|advance` (`progress.json` schema), `detectStructuralPlateau()` returning `BOTTLENECK_PIVOT` to upstream incomplete stages on repeated upstream blockers, and `ams judge --null-result --positive-control-passed` fast-path.
- **Runtime & Telemetry Hardening (`install.sh`, `bridge/doctor.mjs`, `bridge/swarm-review.mjs`, `git/flight.mjs`, `starling`):** Resolved `runtime/bin/node` to `process.execPath` and blocked `nodenv`/`asdf`/`volta` shim loops, added `inspectRuntimeNodeLink()` in `doctor`, added `validateVerdictSha()` in `swarm-review.mjs`, and added `upstreamDrift()` telemetry in `starling status`.

## v0.5.5 (2026-12-20)

- **First-Class Cross-Provider Literature Scouts (`bridge/recovery-policy.mjs`, `bridge/discover.mjs`):** Added opt-in `includeLiteratureScout` + `scoutProviders` to `selectBreakthroughWave()` (allocating 1–2 cross-provider `literature_scout` slots with `tools: ['web_search', 'scibot']` without starving builder slots) and a dedicated `literature_scout` prompt in `buildBreakthroughDispatchPrompt()` combining each harness's native web search with the `scibot` CLI (`search`, `present`, `read`, `similar`). Updated `DISCOVERY_ROLES.librarian` to reference `scibot` alongside PubMed/arXiv/web search.

## v0.5.4 (2026-12-20)

- **Autonomous Breakthrough Breeding & Anti-Self-Sabotage Prompts (`bridge/recovery-policy.mjs`):** Added `rankBreedableCandidates()` (prioritizes sub-frontier `opFloor` candidates with small scheduling gaps instead of discarding them when raw score loses to `globalBest`), `selectBreakthroughWave()` (pairs `breed_low_floor`, `alien_clean_slate`, and `schedule_deep_floor` tracks with `allowProofs: false`), and `buildBreakthroughDispatchPrompt()` (bans premature impossibility proofs from builders and enforces `realized / opFloor / gap / sha256` telemetry).

## v0.5.3 (2026-12-20)

- **Idempotent & Resilient `work reopen` (`bridge/swarm-work.mjs`, `starling`):** `changeRequest` now supports unambiguous `>=6`-char prefix IDs, returns `{ alreadyOpen: true }` idempotently when already open, allows `operator` reopens, deduplicates `excluded`, and clears stale claim fields (`assignedTarget`, `assignedSessionId`, `claimedAt`, `deliveryEventId`, `completedAt`, `error`). `workRequest` raises the bridge HTTP timeout to `25s` and retries once on transient timeout/socket resets for idempotent `done` calls.
- **Bare `ack` Wake-Up Suppression (`bridge/swarm-work.mjs`, `bridge/live-starling-server.mjs`):** Added `isBareAckMessage()` so pure short acknowledgement chatter (`"ack"`, `"got it"`, `"noted"`, etc.) is recorded without waking peer LLM turns, while preserving substantive `ack` replies carrying `CANDIDATE:`, `VERDICT:`, `FINDING`, or tags.
- **Automatic Reply Thread Inheritance (`bridge/swarm-work.mjs`, `bridge/live-starling-server.mjs`):** Added `inferThreadFromReply()` in `/api/fast-send` so replies carrying `--reply-to <id>` without an explicit `--thread` automatically inherit the parent message's thread instead of dropping off-thread.

## v0.5.2 (2026-12-20)

- **Review Preemption Protection & Reserved Judges (`bridge/swarm-work.mjs`, `bridge/swarm-review.mjs`):** `planAssignments` now always routes `review` items to free birds without an active `doing` card before falling back to `doingOwners` (stopping active explorers from being repeatedly preempted by preferred-judge lock-in). `reconcileReviews` now supports `reservedJudges` (on `entry.reservedJudges` or options) to keep standby Phase-3 judges out of intermediate auto-reviews when unreserved reviewers exist.
- **Takeover Storm Cooldown & Active-Shipper Capacity Guard (`bridge/swarm-work.mjs`):** `reconcileTakeovers` now enforces a `10m` reopen cooldown (`TAKEOVER_REOPEN_COOLDOWN_MS`) on withdrawn takeovers (stopping duplicate takeover retry storms from flickering prompts/probes) and suppresses transient capacity takeovers when the bird posted a message within `2m` (`CAPACITY_LIVENESS_GRACE_MS`).
- **Isolated Clean-Slate Niche Gate & 2-Turn Blind-First-Derivation (`bridge/recovery-policy.mjs`):** Added `promoteIsolatedNiche()` (prevents clean-slate `N2` niches from collapsing onto `N0`'s artifact path while allowing one-way promotion) and `buildBlindFirstTurn1Prompt()` / `buildBlindFirstTurn2Prompt()` (enforcing a 2-turn architectural split that eliminates single-prompt peer/scout herding).
- **Clean Worker Shutdown on Swarm End (`starling`):** Added `--stop` to `./starling end` to cleanly retire all live hcom workers in the swarm (leaving Antigravity apps untouched) and report `stoppedWorkers` alongside updated `stillRunning`.

## v0.5.1 (2026-12-19)

- **No-Op / Duplicate-SHA Eval Rejection & Reasoning-Truncation Recovery (`bridge/open-worker.mjs`):** `runOpenWorker` now hashes `seedCode` and evaluated candidates to reject identical no-op submissions before burning eval slots, recovers from `finish_reason: "length"` reasoning truncations instead of exiting silently, and raises default `maxTokens` to `8192`.
- **Op-Count Floor Ranking & Adaptive Large-Kernel QD Threshold (`bridge/recovery-policy.mjs`):** `updateQualityDiversityArchive` now ranks non-global niches (`index >= 1`) by theoretical `opFloor` when provided (keeping Slot 0 strictly `global_best` by raw score) and lowers `minDistance` to `0.10` on `>=25KB` kernels so single-subsystem structural rewrites enter Niche 1 in Gen 1.
- **Bridge Roster-Cache Fallback (`bridge/orchestration.mjs`):** `createWorkDispatch` now retries `getRoster(true)` once and falls back to a fresh (`<=30s`) cached roster snapshot during transient `hcom list --json` timeouts/parse glitches instead of dropping queued dispatches.

## v0.5.0 (2026-12-19)

- **Quality-Diversity Archive & Persistent Graveyard (`adapter/findings.mjs`, `bridge/recovery-policy.mjs`):** Added `updateQualityDiversityArchive()` (protects structurally distinct runner-up niches alongside `global_best` via `structuralFingerprint`/`structuralDistance`), `formatGraveyardEntry()`/`graveyardEntries()`/`formatGraveyard()` for persistent cross-generation dropped leads, and `formatRawMetricsLibrary()` to strip stale negative prose beliefs while preserving raw measured evidence.
- **50/50 Split-Amnesia & Plateau-Triggered Roles (`bridge/recovery-policy.mjs`):** Added `selectWaveRoles()` routing Wave 2+ as 50% pure `code-only` amnesiac birds (tiered numeric stretch targets) and 50% board-connected birds, spawning `grave_digger` and `forbidden_assumption` moonshot slots only when `detectOptimizationPlateau()` fires.
- **Deterministic Anti-Reward-Hacking Gate (`bridge/control-monitor.mjs`):** Added `auditOptimizationCandidate()` to reject static input/result memoization and eval-tamper cheats immediately (`ok: false`) and flag `>=3×` score jumps for unseen-seed counterfactual re-scoring.
- **Native Open-Weight / Modal Bird Provider (`bridge/open-worker.mjs`):** Added zero-dependency OpenAI-compatible worker (`runOpenWorker`, `STARLING_JSON_TOOLS`, `piggybackBoardDelta`) with auto-piggybacked unread `vettedLibrary` + `globalBest` deltas on `evaluate_candidate` and every 4th `run_bash`, T-minus-60s flush warnings, UTF-8 safe subprocess buffers, and automatic host-side end-of-wave evaluation sweeps.
- **Scientific Discovery Presets (`bridge/discover.mjs`):** Added `DISCOVERY_ROLES`, `buildDiscoveryFlock()`, and `checkLibrarianNovelty()` (enforcing external Librarian literature search and falsifiable predictions before novelty credit).

## v0.4.1 (2026-12-19)

- **Autonomous plateau-escape (`bridge/recovery-policy.mjs`, `SKILL.md`):** Added `detectOptimizationPlateau()` to automatically detect when recent verified milestones stall (`<0.5%` gain over the last 5 evaluations while `targetScore` is unmet) and escalate from chat-coupled polishing to a clean-reset `code-only` amnesia relay + forced architectural backtrack with tiered numeric stretch targets (`2%`, `5%`, `10%`).
- **Eliminated ended-swarm zombie Antigravity churn (`bridge/live-starling-server.mjs`, `bridge/agy-relay.mjs`):** `refreshRoster` now skips handles in `runtime/antigravity-sessions.json` whose swarm is already ended in `loadSwarmEnds()`, preventing ended-swarm `claimInboxAsync` floods in the `hcom` journal, `hcom list` timeouts, and bridge RSS bloat. `agy-relay` now treats permanent cross-project `PermissionDenied` (`does not match target project_id`) errors as `gone` on attempt 1 instead of wasting 5 retries.
- **Orphaned `To do` reclamation & busy-worker native subagent delegation (`bridge/swarm-work.mjs`):** `reconcileBoardUtilization` and `planAssignments` now reclaim `To do` cards whose owner left the swarm or was stopped (including stopped former members placed in `outsideTo`) and delegate waiting `To do` cards to active workers with capacity and no busy child via native subagents when no listening worker is free.
- **Accurate live/stall board telemetry (`bridge/stalls.mjs`, `bridge/live-starling-server.mjs`, `adapter/live-state.mjs`, `adapter/visual-beats.mjs`):**
  - Clamped `idle-work` stall age with `floorAt` (`desc.createdAt` / `epoch.startedAt` / `row.created_at`) so reused handles in a new swarm never inherit multi-day idle ages from older swarms.
  - Counted outbound `message` events in `lastActiveInWindow` so Antigravity Leads dispatching via CLI do not trigger false `idle-work` stall banners.
  - Included `card.sentTo` in `cardIsLive` so multi-recipient cards show live while any recipient is working instead of turning `Stale`.
  - Classified non-lead bird replies containing `FINDING`, `CANDIDATE:`, or `NEXT: free` as reports even when sent with `intent: "request"`, preventing completed cards from staying stuck in `To do` (`Not started`).

## v0.4.0 (2026-12-19)

- **Tapered cross-model clean-reset relays (`starling recover`):** Added opt-in `objective` (`minimize` | `maximize`), `targetScore`, `handoff: "code-only"` (clean-artifact amnesia), `stretchTiers`, `schedule` (parallel Nelson-tapering waves, e.g. `[4, 2, 1]`), `rotateProviders`, and Two-Gate qualitative `referee` (with referee spend included in `costUsd` and `costPerSolveUsd`).
- **Epistemic-gated discovery (`starling finding --library`, `starling ams explore --isolated --with-library`):** Added `vettedLibrary()` and `formatVettedLibrary()` in `adapter/findings.mjs` to export evidence-backed `FINDING` entries only (excluding `GUESS`, raw peer chat, rejected findings, and author handles), plus per-explorer thread isolation for `ams explore`.
- **Headless rollout mode (`starling up --no-board` / `--headless`):** Skips starting the local HTTP board/bridge server and defaults `--antigravity 0` so multi-agent training rollouts run purely headless (alongside `starling recover --json`, which is already 100% headless with zero bridge or `hcom` dependency).
- **Zero-prompt workspace trust in `starling-swarm` skill:** Leads pass `--trust` directly when starting a swarm in the user's active authorized workspace, eliminating the extra `"use --trust"` confirmation round-trip.
- **Phase 2 frontier benchmarks (`docs/benchmark-results.md`, `docs/blind-review.md`):** Recorded E1 (`bench/council/`, 42 commits/plants: `blind-claude` 28/28 vs `verify` 18/28), E2 (`bench/relay-vliw/`, Anthropic VLIW Take-Home: `[4, 2, 1, 1]` reached `964` cycles vs solo `1,020` and constant-4 `1,024`), and E3 (`bench/discovery-topology/`, `parsel` + `simpy`, 345 withheld tests).
- Give a builder and reviewer the same requirements and deadline with `starling dispatch --spec <file> --budget <seconds>`. Run `starling cases` on JSON dimensions to generate pairwise test inputs.
- Dispatch shares one roster lookup across membership, capacity and sender checks. Workers can use `--local` for direct mailbox delivery. The CLI checks for a failed connection before automatic fallback to avoid sending a request twice.
- Combined deliveries retain their integrator and exclude delegated builders from independent review. A contributor's stale review invitation can no longer close the combined card.
- Search open and archived swarms with **⌘K** or **Ctrl+K**. Filter for work that needs attention and preview archived boards without restoring them for everyone. Direct links now open the requested board even when its tab is hidden.
- `starling status` puts the selected swarm and its link first. `starling status --all` lists every swarm, with alerts first. `starling status --find "dark mode"` searches the directory from any folder.
- The board streams summaries of archived rooms and loads their details on demand. The bridge shares unchanged end records within a snapshot and skips redundant cross-swarm lookups. Existing API clients keep their full snapshots.
- Pending decisions, unanswered reports and stalls keep idle swarms visible. Automatic archiving still respects tabs you closed yourself.

## v0.3.0 (2026-12-10)

Starling now sizes CLI and board launches from the parallel work in a goal. The lead can resize a running flock from ready assignments or its work queue. [Release notes](docs/launch/release-notes-v0.3.0.md)

## v0.2.2 (2026-12-10)

See the [v0.2.2 release notes](docs/launch/release-notes-v0.2.2.md).

### Fixed

- **Codex skill installation and UI metadata (`install.sh`, `install.ps1`, `.agents/skills/starling-swarm/agents/openai.yaml`):** `./install.sh` and `install.ps1` now link `starling-swarm` into `${CODEX_HOME:-$HOME/.codex}/skills/starling-swarm` (`%USERPROFILE%\.codex\skills\starling-swarm` or `%CODEX_HOME%\skills\starling-swarm` on Windows) alongside `~/.claude/skills` and `~/.agents/skills`, so Codex's `$CODEX_HOME/skills` directory, custom `CODEX_HOME` profiles, and `$skill-installer` recognize `starling-swarm` as installed while Codex's `skills/list` canonical-path deduplication keeps a single entry. Populated `display_name`, `short_description`, and `default_prompt` (`$starling-swarm`) in `agents/openai.yaml` so Codex Desktop renders the skill title, summary, and starter prompt without missing-metadata warnings.

## v0.2.1 (2026-12-08)

See the [v0.2.1 release notes](docs/launch/release-notes-v0.2.1.md).

### Added

- **Native Windows port (`install.ps1`, `bridge/hcom-env.mjs`, `bridge/hcom-fast.mjs`):** PowerShell installer builds pinned, patched `hcom.exe`, writes `%USERPROFILE%\.local\bin\starling.cmd` and a Git Bash shim, creates user skill junctions and a desktop shortcut, runs the bridge in a single hidden console on Windows, resolves Antigravity `agentapi.bat` / `language_server*.exe` (`bridge/agy-ls.mjs`), normalizes Windows Claude folder-trust keys and double-quoted `statusLine` settings (`bridge/spawn-launch.mjs`, `bridge/claude-statusline.mjs`), redacts forward- and backslash Windows paths in `./starling doctor --redact` (`bridge/doctor.mjs`), and enforces LF line endings via `.gitattributes`. Contributed by [@Servideus](https://github.com/Servideus) in [#3](https://github.com/crimeacs/starling/pull/3), reviewed and hardened by the `pr3` Starling swarm.
- **"New swarm" board page (`/new`, `./starling new [--url]`):** `bridge/new-swarm.mjs` and `ui/new-swarm.mjs` provide a browser launcher with OS folder picker, goal prompt, and capacity- and harness-aware workhorse model selection (excluding advisor-only models, respecting multi-account `CLAUDE_CONFIG_DIR` capacity, and atomically rolling back partial launches). Contributed by [@Servideus](https://github.com/Servideus) in [#3](https://github.com/crimeacs/starling/pull/3).
- **Board language switch (`EN` / `RU`, `ui/i18n.mjs`):** translates board UI chrome, tooltips, and flock-stage canvas labels in place while keeping agent/operator prose untouched, preventing SSE `.innerHTML` rebuild thrash (`ui/cockpit-client.mjs`), and serving `/ui/i18n.mjs` and `/new` cleanly in `./starling demo` (`bridge/demo-server.mjs`). Contributed by [@Servideus](https://github.com/Servideus) in [#3](https://github.com/crimeacs/starling/pull/3).

### Known limits

- Windows support (`install.ps1`) was smoke-tested on Windows 11; full cross-platform unit suites (`bridge/windows-port.test.mjs`, `bridge/windows-statusline.test.mjs`, `bridge/new-swarm.test.mjs`, `ui/i18n.test.mjs`) run on macOS/Linux in `./starling verify`, while `--worktree` git-flight merges on a native Windows host remain untested end-to-end.

## v0.2.0 (2026-12-08)

See the [v0.2.0 release notes](docs/launch/release-notes-v0.2.0.md).

### Added

- **Persistent Swarm Maintainer (`@warden`):** wakes automatically when a swarm goal completes (`stage.lifecycle.complete === true`), when `--with-retro` or `--maintainer-fix` is passed to `./starling end --swarm <id>`, or on demand (`./starling maintainer fix --swarm <id>`); it does not run on early manual `./starling end --swarm <id>` calls before goal completion unless `--with-retro` or `--maintainer-fix` is passed. Reads the goal journal, measured token/latency/Help-Board telemetry, and durable cross-swarm lesson memory (`~/.starling/maintainer/MEMORY.md` and `ledger.jsonl`, seeded from `docs/retrospectives/*.md`). Persistence is hardened with `atomicWriteFileSync`, POSIX/Windows home-path and credential scrubbing (`scrubMaintainerText`), corrupt JSON/JSONL recovery, and bounded 200-entry ledger/PR retention. In `fix` mode, `@warden` edits an isolated `bird/maintainer-<swarm>-<key>` worktree, enforces protected-path, executable-code, and privacy-scrub fences plus `node --check`, `ui/validate-ui.mjs`, and unit tests before committing, and exposes `./starling maintainer status`, `memory`, `prs`, `sync-prs`, and `fix` alongside the Cockpit `@warden` HUD badge and panel.
- **Autonomous utilization reconciler and AI control monitor:** `reconcileBoardUtilization` wakes idle owners or reviewers whose `Doing` or `Review` cards have gone quiet, steers idle `listening` birds to unclaimed `To do` cards, unanswered help requests, and cross-provider outside Judge reviews, and projects live help-claim latency metrics (`helpMetrics`). The stage splits the `To do` column horizontally into tasks (top) and unassigned `Help` cards (bottom) with live resolved/latency HUD details. `bridge/control-monitor.mjs` checks for unowned evaluator/scorer edits (`eval-tamper`) and unquoted grader-bypass proposals (`grader-bypass`) and surfaces targeted alerts in the Inspector Help Board and HUD. See [docs/help-board.md](docs/help-board.md).
- **Stage 2 ceiling-free benchmark results and offline counterfactual verifier:** published Stage 2 results ([docs/benchmark-results.md](docs/benchmark-results.md), [docs/benchmark-stage2-results.json](docs/benchmark-stage2-results.json)) on Anthropic's performance take-home (`147,734` baseline cycles, lower is better, 15 minutes): three solo Opus 5.5 runs stopped at `1,304–1,329` cycles (best of 3: `1,304` at `459,619` billable-eq tokens), 2 native subagents reached `1,124` cycles at `306,177` tokens, and a Starling phased swarm reached `1,131` cycles at `528,916` tokens (`443,685` builders + `85,231` judge; `1,198` by ~6 minutes). One run each for the subagent and swarm arms, so they tie while native subagents spent 42% fewer tokens on a single-file task with a complete built-in test. `bench/verify_stage2.py --counterfactual` verifies pinned SHA-256 cycle ground truth, transcript token and API call totals, zero cross-arm leaks, anti-spoiler scanning, derived solo/`x_best3` aggregates, and `docs/benchmark-results.md` figures under counterfactual mutations.
- **Antigravity native fledglings and subagent token telemetry:** `readAntigravitySubagentSpecs` (`bridge/native-children-observer.mjs`) paired with O(1) ~40 ms per-child `GetConversation` queries (`ListConversations` fallback only when `specs.size === 0`) replaces slow sweeps that timed out past 8 s on busy Language Server instances. Tracks parallel `invoke_subagent` turns and `manage_subagents` `kill` / `kill_all` transitions, keeps a 30 s status freshness window (`AGY_CONV_STALE_MS = 30000`) to prevent fledgling state flicker, and parses Antigravity parent + subagent usage (`readAntigravityTranscriptTokens` in `bridge/token-usage.mjs`) for the Inspector token bars.
- **Path-redacted doctor output and Antigravity LS health check (`./starling doctor --redact`):** `inspectAntigravity` (`bridge/doctor.mjs`) inspects live Antigravity Language Server daemon hubs (`hub_*.json`), `runtime/agy-ls-env.json`, and `runtime/antigravity-sessions.json` without exposing `csrfToken`. `./starling doctor --redact` and `--json --redact` (`redactDoctorChecks`) strip checkout, home, registered swarm, and Claude parent-trust paths as well as usernames, hostnames, and `hub_*.json` filenames while preserving check names and levels (closes GitHub Issue #2).
- **Newcomer first-swarm default tab (`bridge/home-tab.mjs`):** `untouchedHome` and `openingSwarm` open a newcomer's active or first swarm tab by default when the checkout's home swarm has no birds or messages of its own.
- **Expanded `./starling verify` coverage:** `cmdVerify` now registers 74 test suites, adding `bridge/home-tab.test.mjs`, `validation/antigravity-fledglings.test.mjs`, `validation/doctor-redact.test.mjs`, `validation/hcom-release.test.mjs`, `validation/swarm-maintainer.test.mjs`, and `validation/end-summary.test.mjs`.

### Changed

- **Agent-only Help Board:** `./starling escalate` (with `--impossible` and `--whistleblow`) delivers escalations straight to the swarm lead's inbox (`[LEAD DECISION FOR @<lead>]`, `[IMPOSSIBLE TASK FOR @<lead>]`, `[INTEGRITY WHISTLEBLOW FOR @<lead>]`) and closes via `./starling work done <id> --swarm <id> --as <lead>` instead of parking human decision buttons on the board. Self-escalations posted by the lead auto-close with a reminder to decide within goal rails or ask the user directly in the lead's native main chat session.
- **20× faster `git flight` commit attribution:** `flightCommits` in `git/flight.mjs` replaces per-branch and per-merge `rev-list` spawns with a batched 3-call DAG walk (`~3.5 s` down to `~160 ms` on 350+ commits), eliminating `[starling-who]` timeouts during `./starling who` and end-summary checks while preserving bird-to-bird merge attribution.
- **Cross-swarm generic `#thread` isolation:** `goalTies`, `otherSwarmsOf`, and `extractRoomWorkThreads` (`bridge/goal-ties.mjs`), wired across `bridge/swarm-end.mjs`, `bridge/swarm-quiet.mjs`, `bridge/orchestration.mjs`, `bridge/live-starling-server.mjs`, and `starling`, isolate concurrent swarms sharing generic thread names (such as `#readme`) while preserving R11 ties when an outside bird is dispatched/invited on a card thread or posts uncontested. Resolves the v0.1.2 cross-swarm thread collision limit.
- **Tarball / `origin`-less `./install.sh` & `rustup` guard (`install/hcom-release.sh`, `install.sh`):** downloaded GitHub Release tarballs without `.git` or an `origin` remote now resolve prebuilt `crimeacs/starling` `hcom` releases via `STARLING_DEFAULT_REPO`; `hcom_probe` probes candidate `hcom` binaries hermetically without writing `$HOME/.hcom`; and `install.sh` checks `cargo --version` to detect unconfigured `rustup` `cargo` shims before cloning `hcom-swarm/`.
- **Copyable `CONTRIBUTING.md` commands and `bash -n` docs validator:** replaced unquoted `<placeholder>` tokens in [CONTRIBUTING.md](CONTRIBUTING.md) worktree, review, and merge examples with runnable `@heron` / `@merlin` examples and a quoted `"$SHA"` variable (closes GitHub Issue #1). `validation/docs-commands.test.mjs` now syntax-checks all `CONTRIBUTING.md` bash blocks with `bash -n` and rejects unquoted angle-bracket placeholders.

### Fixed

- **External room fallback (`bridge/spawn-launch.mjs`):** `antigravityBootstrapPrompt` resolves `~/.starling/rooms/.../PROJECT_ROOM.md` via `homeRoomFile` when neither the swarm's room directory nor the checkout root contains a `PROJECT_ROOM.md`.
- **Fileless-goal `Finished` end-summary recognition (`isBirdFinished`):** cited, verdict-backed bird summaries for goals that name no single file now mark the ended board `Finished` when no bird branch is unmerged, while keeping summaries marked unfinished if their conclusion, means, or next steps state that work is partial or awaiting verdicts.
- **Window-evicted `Progress: #<id>` stand-in card handoffs (`handoffOnProgress`):** when the original request fell out of the 2,000-event window, a bird's `Progress: #<id>` stand-in card in `Doing` now moves to `Review` when that bird submits its branch head to a reviewer on the same thread instead of staying stranded behind a duplicate card.
- **`.gemini` `TMPDIR` self-match in `validation/global-install.test.mjs`:** strips the temporary fixture root before checking that `install.sh` leaves no `~/.gemini` entries, preventing false failures when `TMPDIR` itself sits inside a `.gemini` directory.

### What was not verified

- Starting a swarm from inside the Claude Code `/starling-swarm` slash command, inside Codex, or inside Antigravity was not run end-to-end inside those app UIs; the underlying `starling` commands and bridges were tested from shells and automated suites.
- Linux remains untested.
- Optional live-harness, browser-UI, and cleaned `/private/tmp/starling-stage2-perf/` workspace re-scoring checks require live CLI logins, an active Antigravity Language Server, or the original candidate workspaces and are verified offline via mocked/pinned suites on a clean checkout.

### Known limits

- Alpha, developed on macOS; Linux is untested and Windows is not supported.
- Antigravity runs only inside Google's official app.
- `"Finished?"` needs to know the lead's turn is over. A lead whose state cannot be read (such as an Antigravity lead with the app closed), a card left in `Doing` undelivered, or an unreleased work item keeps the swarm from ending by itself.
- For a goal that names no single file, Starling's own mechanical end summary cannot name what was delivered; a cited, verdict-backed bird-written summary can.
- A single foreground shell command that runs longer than 12 minutes still reads as a stuck bird: run it in the background and wait with `hcom listen N`.
- `@warden` opens GitHub pull requests autonomously only when an upstream target (`git config starling.maintainer.upstream <owner/repo>`) and `gh` authentication are configured; otherwise verified `bird/maintainer-*` fix branches and patch packets queue locally until `./starling maintainer sync-prs`.

## v0.1.2 (2026-12-07)

### Changed

- A task says what a bird would otherwise have to ask. `templates/ASSIGNMENT.md` is six labelled lines: `Outcome:`, `Role:`, `First:`, `Ask:`, `Report as:`, `Not yours:`. `./starling dispatch --task` sends a task with no `Outcome:` line as written and prints one line of advice; `./starling dispatch --help` names the six. A bird whose task leaves out the outcome, its role or what comes first asks once, with its proposal, and starts on it. A free bird says so and what it could take; one that holds too much asks what comes first.
- `./install.sh` no longer runs the full test suite. It runs a smoke check that takes a few seconds (hcom answers, the board serves the demo swarm), then `./starling doctor`. `./install.sh --verify` runs the full suite and prints each suite as it finishes; `--no-verify` skips both. `./starling verify --smoke` runs the smoke check on its own.
- `./starling verify` prints each suite as it finishes instead of all of them at the end.
- `./starling ams` with no arguments prints its usage. The telemetry panel is `./starling ams status`.
- The README, the Show HN draft and the X thread describe the benchmark pilot as what it was: one run per setup, no win for the swarm, and a comparison that is not yet fair.
- A swarm with nobody working and nothing in flight no longer reads "Stalled": it reads "Idle", then "Finished? idle 12m" after ten minutes with what is left ("1 card never started, 1 never judged"), and ends by itself after 45 quiet minutes with a summary written from the board. A new dispatch reopens it. Tell it sooner with `./starling end`.
- When a bird is stuck, help is asked for in order: a free bird, then a busy bird (which can use a subagent), then the lead. One request per stall.
- An automatic review request is handed out once per commit, and it no longer makes a second card on the board.
- A swarm whose birds have all reported, while the lead has not answered them, says so above the board, where a stall would be said, in a calm line: "Waiting for lead (@lead) · 35m · All 6 birds have reported · 12 reports unread". The pill reads "Waiting for lead · 35m". The board no longer blames a bird for a card it has delivered: a card counts as delivered when its owner's last message on it is a CANDIDATE, or another bird accepted that candidate, and nobody sent it back. After 10 minutes Starling tells the lead once in its hcom inbox, with the count and the oldest report, and the line then says "@lead was told in its inbox at 22:08Z". It says so only after the message was sent. A bridge started with `STARLING_LEAD_NUDGE_RELAY=1` also writes that notice, and Starling's other notices to the lead (free birds, a bird on a permission prompt, a takeover, an offer that reached nobody, a bird that did not start), into an Antigravity lead's conversation; this is off by default. The copy in the conversation says "tell the rider" where the inbox copy says to run `./starling end`.
- An end record lists the birds tied to the goal: its members, and any bird that wrote on a thread of one of the board's cards while the goal ran. A card such a bird wrote on closes as "not verified", not "never started".
- The summary on an ended board answers the goal first. Line one says what was delivered, its state and who accepted it ("Finished: the intro slide (IntroSlide.pptx, version 9), accepted by @judge."), read from the candidate and verdict messages in the journal, never from a count of cards. The delivered file's path is on the card, and the board is headed "Finished" when that file was accepted and nothing was worked on after. See [The ended board](docs/end-summary.md).
- A bird-written summary is asked for in the same structure and is refused when line one is a count, in figures or in the common words ("8/10 verified", "80% of the board", "most of the cards", "eight of ten cards"), or does not name the delivered file.
- When the ended board is headed "Finished", the swarm's tab and the bar under the stage say "Finished" too. On a phone the end card grows to show all four lines without a scroll inside it.
- Work by birds the swarm does not list counts toward its summary when they wrote on a thread of one of its cards.
- No line of the summary is cut off on a small board; the panel drops its chips, then its labels, then grows past the board to the height of its text.
- The README starts from the agent you already have open: one block each for Claude Code, Codex, Antigravity and a terminal, then what you will see. Each has a guide in `docs/guides/` that says which steps were run and which were not. The list of related projects moved to `docs/related-projects.md` and the full story behind the help board to `docs/help-board.md`.
- The `starling-swarm` skill tells a lead where to run: `starling` from your repo, with folder inference across commands and `--swarm` when acting from outside (including `dispatch --swarm`). It also says where `runtime/hcom-env.sh` is when the lead works in your repo, that `status` prints `@handle`, and that a lead asks you before it adds `--trust`.
- A test checks the commands and flags the README and the guides show (`validation/docs-commands.test.mjs`): each command line against that command's usage line, a flag named alone against every usage line and the installer's flags, and the harness word of `spawn`. It does not check prose or a flag's value.
- The README's GIF starts where the work starts: the first 9.2 seconds, in which the board was still empty, are cut. It is 18 seconds and 4.4 MB (was 27 seconds and 7.5 MB); the frames that remain are unchanged.
- The installer no longer links the skill into `~/.gemini/config/skills`: Antigravity finds it in `~/.agents/skills`, the link Codex uses. A link an older install made there is removed when it points at this checkout, and left alone otherwise.
- A command Starling shows you runs from the folder you are in. `./starling`, `./runtime/hcom-env.sh` and `./install.sh` exist only in the Starling folder, so a message Starling sends to a lead or a bird, a new bird's first notes, the end card's note and whatever the CLI prints when it is run from another folder now say `starling` (when that name on your `PATH` is this checkout) or the file's full path. Run from the Starling folder, the CLI prints `./starling` as before. The board's own hints ("All work done · ./starling end") are unchanged.
- `./starling up` says what it is about to open before it starts an Antigravity peer nobody asked for: the peer's name, that it is a new conversation in your Antigravity app, how to start without it (`--antigravity 0`) and how to take it out again. The first `up` after a fresh install starts no such peer, because the bridge has not found the app yet; every later `up` does, for a new swarm too, unless Antigravity leads or the swarm already has one.

### Fixed

- A task sent to an Antigravity bird of a swarm that has its own folder is delivered. Before, in the minutes between `./starling spawn antigravity --swarm <id>` and the bird's first message, and whenever its hcom name lapsed, `./starling dispatch` answered "Refusing to reclaim '<bird>': latest identity used directory …" and nothing was sent. If the name still cannot be claimed, the error says so and that nothing was sent.
- An Antigravity bird started for a swarm with its own folder, by `./starling up`, `./starling spawn` or the board's "add a bird", is told to read that swarm's `PROJECT_ROOM.md`, not the checkout's.
- A takeover or help request whose offer could not be sent is tried again on the next pass. Before, the bird was recorded as "asked, no answer" for a message that never left. If no bird has been reached after a minute, the lead is told why and what to run.
- A bird's plain completion report ("Done." and a sentence) keeps its card in Review until verified instead of retiring as answered; progress updates, start acknowledgements, standing instructions, and non-task notices keep live boards accurate without opening duplicate or phantom cards.
- A status line that only repeats "It will not take long now" after a bird took a request is no longer read as giving the request back.
- Pushing a release tag again no longer fails the hcom binaries workflow: the release's files are replaced.
- A test report that negates a pass ("None of the tests pass") is no longer read as passing.
- A bird inside one long call no longer gets a help card as "stuck" at ten minutes. A call is one step for Starling, however long it runs: a wait in `hcom listen 595`, or a run of test suites that Claude Code ends at ten minutes, crossed the limit by seconds before the bird's next step. A bird waiting in `hcom listen N` is now given its N seconds and two minutes (at most 30 minutes are believed); a bird in any other shell command, 12 minutes. A message delivered to the bird during the call does not shorten that time. A bird that hangs past that still gets the card.

### What was not verified

- Starting a swarm from inside Codex and from inside Antigravity was not run in those apps, and neither was the `/starling-swarm` command inside Claude Code. The `starling` commands those starts run were tested from a shell.
- The full `./install.sh --verify` has not passed in one run on this machine (busy with the swarms that built it; suites with time limits pass when run alone).
- Linux is untested.

### Known limits

- "Finished?" needs to know the lead's turn is over. A lead whose state cannot be read (an Antigravity lead with the app closed) keeps the swarm at "Stalled", or at "Waiting for lead" when its birds have reported; neither ends by itself. So does a card left in Doing that its owner has not delivered, and a claimed work item nobody released.
- "Waiting for lead" counts the reports since the lead's last message in the swarm. A lead that read them and wrote nothing still reads as waited for, and is told once. If its turn is over and it does nothing, the swarm ends by itself after the same 45 quiet minutes. A lead in an Antigravity conversation does not read its hcom inbox by itself, so with the default setting it sees the notice only when it looks there.
- Two swarms that use the same thread name in the same hours see each other's messages on that thread, and so each other's work in the end summary; a bird whose card is not on the board is not listed in the goal's tied-birds list.
- For a goal that names no file, Starling's own summary cannot name what was delivered; a bird-written one can.
- A single shell command that runs longer than 12 minutes still reads as a stuck bird (a Codex bird can run one): Starling cannot tell it from a hang. Run it in the background and wait with `hcom listen N`.
- Deferred to `v0.1.3`: first-click "Close tab" edge fix (`bird/dipper-r8`) and additional R4 edge-case refinements (`bird/pipit`; `main` keeps the safe R4 behavior).

## v0.1.1 (2026-12-06)

### Added

- A bird that runs out of Codex or Claude capacity says so on the board ("Out of Codex capacity", with the reset time when the harness gives one), and the card it was working on is offered to a bird on another provider.
- The murmuration button is an on/off switch. Off stays off across reloads.
- The `starling-swarm` skill has an icon in Antigravity and Codex. Claude Code does not show skill icons.
- Results of the first benchmark pilot on two Commit0 libraries: [docs/benchmark-results.md](docs/benchmark-results.md). It is a pilot with one run per arm, not the full benchmark.
- Board cards carry a short description of the work under the title.
- A message that fails to reach an Antigravity bird is retried, and Starling reads the conversation first so the bird never gets two copies. If it still cannot be delivered, the card says "Could not deliver" or "May not have reached" and the sender is told.
- The lead is told once when a bird waits on a permission prompt, and once when birds sit idle while cards are open.

- When a swarm ends, the board shows a four-line summary: the conclusion, what it means, why it holds, and what to do next. Each claim links to the card, commit, verdict or test report behind it, and the summary reads "Unverified" when a claim has nothing behind it. `./starling summary` writes or checks one; `./starling demo --ended` shows an example.
- Experimental: `./starling ams review` has reviewers rank candidates without seeing who wrote them, and `./starling ams judge --panel` asks several judges separately and accepts only a unanimous verdict. Both are tested. Neither has been measured, so there is no claim that they catch more mistakes. See [docs/blind-review.md](docs/blind-review.md).

### Changed

- The README and the docs were edited for length and plain wording. The README is about 1,400 words, down from 2,400.
- The README film is a 27-second directed cut of `./starling demo`, with captions and harness labels added for the film.
- Claude birds started before limit tracking existed show the account's latest reading.

### Fixed

- Closing a board tab after the bridge restarted failed with "Missing or invalid X-Starling-Token". The page now fetches the current token and retries once.
- A card moved to Doing because its owner is working no longer says "Not started".
- A bird process can no longer make itself the home lead by naming a lead's handle.

### Known limits

- Two test suites (`validation/orchestration`, `validation/swarm-retro`) time out when the machine is heavily loaded. Run `./starling verify` on a quiet machine.
- The end summary reads a cited test report's words. A report that negates a pass in an unusual way ("None of the tests pass") can be read as passing; the chip quotes the sentence so you can see it.
- When birds sit idle, Starling hands open review cards to them by itself. One commit can get more than one review request this way.

## v0.1.0 (2026-12-06)

First public alpha.

### Added

- Claude Code, Codex and Antigravity (through Google's official app) run as one local swarm, with assignments, help requests, handoffs and review on one board.
- A bird can queue a help request for one peer to claim. A help card opens when a bird stalls, and rider alerts reach a person when a decision needs one.
- Work can follow a reviewed loop: explore apart, commit to one candidate, then outside review. Git worktrees are optional, and reviewed merges are tied to an exact commit.
- `./starling demo` replays a scripted swarm on the board. It needs Node but no agent sessions or logins.
- The installer downloads checksum-verified hcom assets when a matching macOS or Linux build is available, and otherwise builds hcom from source with Rust.
- `./starling doctor` checks local prerequisites. `./starling swarm move` moves stopped swarm rooms.
- The installer links the `starling` command and the swarm skill for your user; `--no-link` and `--no-skill` skip either.

### Fixed

- First-run checks report the harness login and the effective Git identity.
- The stall timer starts when a listening bird begins work.

See the [v0.1.0 release notes](docs/launch/release-notes-v0.1.0.md).
