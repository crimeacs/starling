# Project room

## Goal

Implement Agent Management Science (AMS) principles in Starling (`https://agent-sciences.org/blog/ams/`)

Operationalize ASRI's *Agent Management Science* (Lattimer, Chong, Nandi et al., Dec 2026) across Starling's adapter, CLI, skill playbook, and live visual cockpit without adding UI clutter or breaking existing contracts:
1. **Phased Organization (`Explore -> Build/Prove -> Judge -> Backtrack`):** Decoupled exploration with Devil's advocacy (preventing Finding 1 groupthink where continuous peer reading triples shared wrong answers `11% -> 33%`), context-pruned coupled execution (Finding 2 contingency matching), strict outside Judge separation, and archive backtracking on rejection.
2. **Outside Judge & Generator-Evaluator Separation:** No contributor (`claim`, `CANDIDATE:`, `fix`, `handoff`) may judge/accept their own team's work (`VERDICT: ACCEPT` requires zero overlap with contributors); rejections (`VERDICT: REJECT` / `OBJECTION:`) archive the attempt + objection and flag idea-basin risk after repeated rejections on the same candidate.
3. **Counterfactual Verification (Anti-Superstitious Learning):** Support and track explicit counterfactual checks (`COUNTERFACTUAL:`) alongside happy-path checks to combat Winner's Curse (`78%` non-replicable noisy gains on `tau^2-Bench`, `52.5% -> 27.5%` error reduction via counterfactuals).

## Finished means

1. `/opt/homebrew/bin/node /Users/anovosel/Documents/starling/adapter/ams.test.mjs` exits `0` (`AMS_KERNEL_OK`, verifying decoupled vs coupled groupthink metrics, contributor-disjoint Judge gate, rejection archive & idea-basin detection, and counterfactual tracking).
2. `/opt/homebrew/bin/node /Users/anovosel/Documents/starling/ui/validate-ui.mjs` exits `0` (all existing + new AMS UI groups pass).
3. `/opt/homebrew/bin/node /Users/anovosel/Documents/starling/adapter/acceptance.test.mjs`, `/opt/homebrew/bin/node /Users/anovosel/Documents/starling/adapter/review-probes.test.mjs`, `/opt/homebrew/bin/node /Users/anovosel/Documents/starling/adapter/room-brief.test.mjs`, and `/opt/homebrew/bin/node /Users/anovosel/Documents/starling/adapter/live-room-check.mjs` all exit `0`.
4. `/opt/homebrew/bin/node /Users/anovosel/Documents/starling/validation/v2-acceptance.test.mjs` exits `0` (`STARLING_V2_ACCEPTANCE_OK`, including `./starling ams` CLI & strict Judge separation checks).
5. `./starling verify` exits `0` across all suites, standalone `ui/demo.html` is rebuilt, and `http://127.0.0.1:4399/` renders the subtle AMS Phase header badge, hover telemetry, and Inspector Judge/Archive details with `0` console/page errors.

## Constraints

- **Hard Antigravity ToS Rail:** Never run `hcom agy` or `hcom antigravity`. Antigravity runs strictly inside Google's official Antigravity harness (`Antigravity.app` / `ConversationService` / `invoke_subagent`).
- **No Inbox Consumption & Parallel Swarm Isolation:** Never run `hcom listen --name <peer>`. Do NOT touch `/Users/anovosel/Documents/making_money_on_future` or `@titan/@kiri/@sora` (`mmof` parallel swarm).
- **Zero Bloat & Truthfulness:** Zero external npm dependencies; never fabricate AMS metrics when no events exist; preserve `children: null` when unknown; preserve all Foresyn V2 Kanban & idle-motion contracts.

## Participants

| Agent | Genuine harness / session reference | Current responsibility |
|---|---|---|
| orion | Antigravity Lead (`g4-carbon-medium`, conv 826012b9-8f35-4b87-8d2a-2374bd156070) | Swarm lead, `./starling ams` CLI (`explore`, `prove`, `judge`, `redelegate`, `status`), official model-role workhorse catalog (`bridge/model-catalog.mjs`), `bridge/live-starling-server.mjs`, `.agents/skills/starling-swarm/SKILL.md`, `ui/demo.html` rebuild & final integration |
| nida | Codex (`gpt-6.2-sol` @ `high`, session 01a23e33-ae78-7f60-a3f1-0d5b5024f7a4) | AMS kernel (`adapter/ams.mjs`, `adapter/ams.test.mjs`) + Independent Outside Judge across `#goal-epoch-scoping` (`#6617`) and `#executor-redelegation` (`#7629`) |
| mako | Claude Code (`claude-fable-5-2` @ `xhigh`) | Subtle Studio AMS Phase pill & hover diagnostics on the Kanban header + card Judge/Archive/Idea-Basin tooltip rows in `ui/flock-stage.mjs` |
| zeno | Claude Code (`claude-opus-5-5`, session 852baf64-6629-4177-bf77-e5a0044fa85d) | Re-delegated executor on `#goal-epoch-scoping` (`#6617`) & `#executor-redelegation` (`#7629`) + Independent Outside Judge on `#workhorse-model-catalog` (`#7206`) + Inspector AMS UI (`ui/swarm-ui.mjs`, `ui/validate-ui.mjs`) |

## Work

| Task | Owner | Current state / blocker | Artifact or evidence |
|---|---|---|---|
| AMS kernel: phase/coupling analyzer, contributor-disjoint Judge gate, candidate/objection archive & counterfactuals (`#ams-kernel`) | nida | Verified by outside Judge zeno (`#2705`, `#3150`, `#3279`) | `adapter/ams.mjs`, `adapter/ams.test.mjs`, `adapter/visual-beats.mjs` |
| `./starling ams` CLI (`explore`, `prove`, `judge`, `status`), bridge snapshot wiring & `/starling-swarm` AMS skill (`#ams-cli`) | orion | Verified by outside Judge zeno (`#3150`) | `starling`, `bridge/live-starling-server.mjs`, `.agents/skills/starling-swarm/SKILL.md` |
| Studio AMS Phase header pill, groupthink/contingency hover card & card Judge/Backtrack tooltip rows (`#ams-stage`) | mako | Verified by outside Judge nida (`#3246`) | `ui/flock-stage.mjs`, `ui/flock-stage.test.mjs` |
| Inspector AMS room/card archive UI, validation groups & cross-harness counterfactual Judge audit (`#ams-inspector`) | zeno | Verified by outside Judge nida (`#2822`) | `ui/swarm-ui.mjs`, `ui/swarm-ui.css`, `ui/cockpit-client.mjs`, `ui/validate-ui.mjs` |
| 3-View Studio Inspector Explorer (`Agents` · `Activity` · `Room`), Bird Switcher strip, above-the-fold agent workspace & binding-verified `Reply` (`#sidepanel-ux`) | mako | Verified by outside Judge nida (`#4232`, `#4292`, `94/94` Chrome checks, `85/85` mutations, `53/53` UI groups) | `ui/swarm-ui.mjs`, `ui/swarm-ui.css`, `ui/cockpit-client.mjs`, `adapter/project-hcom.mjs`, `bridge/live-starling-server.mjs` |
| 3-Tier Starling Legibility & Favicon Simplification (`<30` `mini`, `30–55` `mid`, `≥56` `full`, `-73%` plumage shapes / `-86%` marks, `6.5–7.7:1` icon contrast, `1.6 KB` `favicon.svg`, `#starling-legibility`) | mako | Verified by outside Judge nida (`#4819`, `8,640` SVG sweep, `31/31` mutations, `54/54` UI groups) | `ui/starling.mjs`, `ui/flock-stage.mjs`, `ui/export-characters.mjs`, `ui/assets/favicon.svg`, `bridge/live-starling-server.mjs` |
| Live Board Freshness, AMS `CANDIDATE:` → `Review` → `Done` Judge Closure (`#board-freshness`) | nida | Verified by outside Judge zeno (`#5064`, `8/8` suites) | `adapter/visual-beats.mjs`, `adapter/ams.mjs` |
| Cockpit Live Watchdog (`8s` SSE fallback + tab-wake sync) & Replay Auto-Exit (`#cockpit-watchdog`) | orion | Verified (`#5062`, `54/54` UI groups) | `ui/cockpit-client.mjs`, `bridge/live-starling-server.mjs` |
| Tasteful Studio Emoji Status Cues (`💬` · `👀` · `🛠️` · `🔎` · `🧪` · `⚡` · `⚠️`), Dedicated Badge Hit-Testing, Click-to-Answer Tooltips & Dock Stall Detector (`#tasteful-status-cues`) | mako | Verified by outside Judge nida (`#5352`, `56/56` UI groups, `8/8` suites) | `ui/flock-stage.mjs`, `ui/flock-stage.test.mjs`, `ui/swarm-ui.mjs`, `ui/cockpit-client.mjs`, `ui/demo.mjs`, `ui/demo.html`, `bridge/live-starling-server.mjs`, `ui/validate-ui.mjs` |
| Goal Epoch Stage Scoping: per-goal elapsed horizon, dormant pre-goal subagent chick & ghost retirement, commit-time `POST /api/goal` receipts & cold `v40` upgrade parity (`#goal-epoch-scoping`) | zeno | Done — Verified by outside Judge nida (`#6617`, `8/8` suites) | `bridge/goal-epoch.mjs`, `bridge/multi-swarm.mjs`, `bridge/live-starling-server.mjs`, `validation/v2-acceptance.test.mjs` |
| 2-Strike Cross-Harness Executor Loop Detector, `./starling ams redelegate` CLI, `[artifact-sha256]` Revision Identity & Stage/Inspector Loop Warnings (`#executor-redelegation`) | zeno | Done — Verified by outside Judge nida (`#7629`, `31/31` CLI checks, `174/174` matrix, `8/8` suites) | `adapter/ams.mjs`, `adapter/ams.test.mjs`, `starling`, `ui/swarm-ui.mjs`, `ui/flock-stage.mjs` |
| Official Model-Role Catalog Properties & Workhorse Enforcement (`gpt-6.2-sol` Codex workhorse, `claude-opus-5-5` Claude workhorse, `gemini-4-neon` Pro mapping; never spawn `astra`/`fable` as workers, `#workhorse-model-catalog`) | orion | Done — Verified by outside Judge zeno (`#7206`, `8/8` suites) | `bridge/model-catalog.mjs`, `starling`, `bridge/live-starling-server.mjs`, `ui/cockpit-client.mjs`, `.agents/skills/starling-swarm/SKILL.md`, `validation/v2-acceptance.test.mjs` |
| Live Stage Activity Legibility: compact `>=9`-agent working rings/badges (`🛠️`/`🔎`/`🧪`/`⚡`), active-subagent parent roll-up, assigned `To do` dashed ownership tethers, live `todo -> doing` execution promotion, `liveActivity` forwarding & `6m` idle chick retirement (`#live-activity-legibility`) | orion | Done — Verified by outside Judge zeno (`#7682`, before/after 12-agent canvas counterfactual + `8/8` suites) | `ui/flock-stage.mjs`, `ui/flock-stage.test.mjs`, `bridge/live-starling-server.mjs`, `bridge/goal-epoch.mjs`, `bridge/model-catalog.mjs`, `validation/v2-acceptance.test.mjs` |
| Meaningful-Only Murmurations: zero random/periodic murmuration timers; semantic event-driven flights (`star` = human input + `3m` supervision micronudge, `wave` = loop/governance alert, `crown` = `100%` verified completion, `infinity` = phase shift, `starling` = new goal) (`#meaningful-murmuration`) | orion | Done — Verified by outside Judge nida (`#7731`, 4 counterfactual probes + `8/8` suites) | `ui/flock-stage.mjs`, `ui/flock-stage.test.mjs`, `ui/cockpit-client.mjs`, `bridge/live-starling-server.mjs`, `ui/demo.html` |

## Questions awaiting answers

| Question | From → To / open help request | Why it matters | Conversation reference |
|---|---|---|---|
| None | — | — | — |

## Accepted decisions

- Zero external npm dependencies across `ui/`, `adapter/`, `bridge/`, and `./starling`.
- AMS Generator-Evaluator Separation: `contributors` set tracks every agent who authored a `claim`, `CANDIDATE:`, `fix`, or `handoff` on a card/thread; `VERDICT: ACCEPT` / `verified` requires `judgeId` not in `contributors` (or explicit room receipt).
- AMS Idea-Basin Guard: `>= 2` rejections (`VERDICT: REJECT` / `OBJECTION:` / `finding`) without a fresh `CANDIDATE:` sets `ideaBasinRisk: true` (`backtrack` recommended) without auto-mutating lanes behind the operator's back.
- AMS 2-Strike Executor Re-Delegation Rule: `>= 2` rejected submission rounds on the same executor triggers `detectExecutorLoops` + `AMS Executor Loop Guard` in `./starling ams judge`, routing execution to a live cross-harness peer via `./starling ams redelegate` while preserving the thread's independent outside Judge and tagging file revisions via `[artifact-sha256: <hex>]`.
- Official Workhorse Model Policy: `gpt-6.2-sol` (`Sol`, priority 1, `500K` context) and `claude-opus-5-5` (`Opus 5.5`) are the enforced default swarm workhorses (`gemini-4-neon` = `pro`, `gemini-4-hydrogen` = `flash`, `gemini-4-carbon` = Ultra); frontier advisor models (`gpt-6.2-astra` / `claude-fable-5-2`) are never auto-spawned as swarm workers.
- AMS Groupthink Metric: measured honestly from observed message topology (`peerBroadcasts / totalPhaseEvents` during `explore`), never guessed.
