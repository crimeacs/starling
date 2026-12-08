# Starling v0.2.0

Starling lets you run several coding agents on one goal, working together. We call that swarm riding. The agents
are real Claude Code and Codex sessions on your machine, logged in as you, plus Antigravity through Google's
official app. A board in your browser shows who is working, who needs help and what passed review.

This release adds `@warden` (a persistent cross-swarm maintainer that remembers lessons and builds verified fix
branches), autonomous utilization reconciliation and an agent-only Help Board with AI control checks, O(1)
Antigravity fledgling discovery and token bars, 20× faster `git flight`, cross-swarm `#thread` isolation, and
Stage 2 ceiling-free benchmark results.

## Try the demo

```bash
git clone https://github.com/crimeacs/starling.git starling
cd starling
./starling demo
```

The demo replays a scripted swarm on the board. It needs Node and git, and starts no agent sessions.

## Install

You need macOS or Linux, Node 22.13 or newer with `node:sqlite` available, Git 2.38 or newer with a configured
name and email, and a logged-in Claude Code or Codex installation. Antigravity joins only through Google's
official app.

```bash
./install.sh
./starling doctor
```

Pass `--redact` (`./starling doctor --json --redact`) when sharing diagnostics in a bug report to strip local
checkout, home, registered swarm, and Claude parent-trust paths as well as usernames, hostnames, and daemon
hub filenames. The [README](../../README.md#install) has the full setup steps and your first swarm.

## What changed since v0.1.2

### Persistent Swarm Maintainer (`@warden`)

- `@warden` runs automatically when a swarm completes its goal (`stage.lifecycle.complete === true`), when
  `--with-retro` or `--maintainer-fix` is passed to `./starling end --swarm <id>`, or on demand
  (`./starling maintainer fix --swarm <id>`). It does not run on early manual `./starling end --swarm <id>`
  calls before goal completion unless `--with-retro` or `--maintainer-fix` is passed.
- Reads the goal-scoped journal, measured token/latency/Help-Board telemetry, and durable cross-swarm lesson
  memory (`~/.starling/maintainer/MEMORY.md` and `ledger.jsonl`, seeded from `docs/retrospectives/*.md`).
  Persistence uses `atomicWriteFileSync`, POSIX/Windows home-path and credential scrubbing
  (`scrubMaintainerText`), corrupt JSON/JSONL recovery, and bounded 200-entry ledger/PR retention.
- In `fix` mode, `@warden` works in an isolated `bird/maintainer-<swarm>-<key>` worktree, stays outside protected
  benchmark/launch/runtime paths, and runs `node --check`, `ui/validate-ui.mjs`, privacy-scrub checks, and unit
  tests before committing a verified patch packet. Inspect status, memory, and queued or open PRs with
  `./starling maintainer status`, `memory`, `prs`, and `sync-prs`, or from the Cockpit `@warden` HUD badge and panel.

### Autonomous Utilization Reconciler, Agent-Only Help Board & AI Control

- `reconcileBoardUtilization` wakes idle owners or reviewers whose `Doing` or `Review` cards have gone quiet,
  steers idle `listening` birds to unclaimed `To do` cards, unanswered help requests, and cross-provider outside
  Judge reviews, and surfaces live help-claim latency metrics (`helpMetrics`) on the board. The `To do` lane
  splits horizontally into queued tasks (top) and unassigned `Help` cards (bottom).
- The Help Board is agent-only: `./starling escalate` (with `--impossible` and `--whistleblow`) routes worker
  escalations directly to the swarm lead's inbox (`[LEAD DECISION FOR @<lead>]`, `[IMPOSSIBLE TASK FOR @<lead>]`,
  `[INTEGRITY WHISTLEBLOW FOR @<lead>]`) and closes via `./starling work done <id> --swarm <id> --as <lead>`,
  instead of parking human decision buttons on the board. Self-escalations posted by the lead auto-close with a
  reminder to decide within goal rails or ask in the lead's native main session.
- `bridge/control-monitor.mjs` flags unowned evaluator/scorer edits (`eval-tamper`) and unquoted grader-bypass
  proposals (`grader-bypass`) in the Inspector Help Board and HUD. See [the help board](../help-board.md).

### Stage 2 Hard Benchmark Suite

- Published Stage 2 results ([benchmark results](../benchmark-results.md),
  [benchmark-stage2-results.json](../benchmark-stage2-results.json)) on Anthropic's performance take-home
  (`147,734` baseline cycles, lower is better, 15 minutes, Opus 5.5 in every arm): three solo runs stopped at
  `1,304–1,329` cycles (best of 3: `1,304` at `459,619` billable-eq tokens), 2 parallel native subagents reached
  `1,124` cycles at `306,177` tokens, and a Starling phased swarm reached `1,131` cycles at `528,916` tokens
  (`443,685` builders + `85,231` judge; `1,198` by ~6 minutes). One run each for subagents and swarm, so they
  tie while native subagents cost 42% fewer tokens on a single-file task with a complete built-in test.
- Added an offline counterfactual verifier (`python3 -B bench/verify_stage2.py --counterfactual`) that checks
  pinned SHA-256 cycle ground truth, transcript token and API counts, zero cross-arm leaks, anti-spoiler rules,
  derived solo/`x_best3` aggregates, and `docs/benchmark-results.md` consistency against counterfactual mutations.

### Antigravity Native Fledglings & Subagent Token Telemetry

- Replaced slow `ListConversations` sweeps (which timed out past 8 seconds on busy Language Server instances) with
  O(1) ~40 ms per-child `GetConversation` queries driven by `readAntigravitySubagentSpecs`
  (`bridge/native-children-observer.mjs`), falling back to `ListConversations` only when `specs.size === 0`.
- Tracks parallel `invoke_subagent` turns and `manage_subagents` `kill` / `kill_all` transitions, keeps a 30 s
  conversation status freshness window (`AGY_CONV_STALE_MS = 30000`) to eliminate fledgling state flicker, and
  parses Antigravity parent + subagent usage (`readAntigravityTranscriptTokens` in `bridge/token-usage.mjs`) into
  the Inspector token bars.

### 20× Faster `git flight` & Cross-Swarm `#thread` Isolation

- `flightCommits` (`git/flight.mjs`) now runs a batched 3-call git DAG walk (`~3.5 s` down to `~160 ms` on 350+
  commits), eliminating `[starling-who]` timeouts during `./starling who` and summary checks while keeping
  bird-to-bird merge attribution accurate.
- `goalTies`, `otherSwarmsOf`, and `extractRoomWorkThreads` (`bridge/goal-ties.mjs`), wired across
  `bridge/swarm-end.mjs`, `bridge/swarm-quiet.mjs`, `bridge/orchestration.mjs`, `bridge/live-starling-server.mjs`,
  and `starling`, isolate concurrent swarms sharing generic thread names such as `#readme` while preserving R11
  ties when an outside bird is dispatched/invited on a card thread or posts uncontested. Resolves the `v0.1.2`
  cross-swarm `#thread` collision limit.

### Lifecycle, Onboarding, Installer & Community Fixes

- **Tarball / `origin`-less `./install.sh` & `rustup` guard:** downloaded GitHub Release tarballs without `.git`
  or an `origin` remote now resolve prebuilt `crimeacs/starling` `hcom` releases automatically
  (`install/hcom-release.sh`); `hcom_probe` checks candidate `hcom` binaries hermetically without writing
  `$HOME/.hcom`; and `install.sh` probes `cargo --version` to detect unconfigured `rustup` `cargo` shims before
  cloning `hcom-swarm/`.
- **External room fallback (`bridge/spawn-launch.mjs`):** `antigravityBootstrapPrompt` resolves
  `~/.starling/rooms/.../PROJECT_ROOM.md` via `homeRoomFile` when neither the swarm's room directory nor the
  checkout root has a `PROJECT_ROOM.md`.
- **Fileless-goal `Finished` recognition:** `isBirdFinished` (`bridge/end-summary.mjs`) marks cited,
  verdict-backed bird summaries for fileless goals `Finished` when no bird branch sits unmerged, while rejecting
  summaries whose prose says work is partial or awaiting verdicts. See [the ended board](../end-summary.md).
- **Window-evicted `Progress: #<id>` handoffs:** `handoffOnProgress` (`adapter/visual-beats.mjs`) moves a bird's
  `Progress: #<id>` stand-in card from `Doing` to `Review` when it submits its branch head on the same thread.
- **Newcomer first-swarm default tab:** `untouchedHome` and `openingSwarm` (`bridge/home-tab.mjs`) land newcomers
  on their first active or existing swarm tab rather than an empty checkout home swarm.
- **Doctor redaction & Antigravity LS health check:** `inspectAntigravity` (`bridge/doctor.mjs`) inspects
  daemon hubs, cached `runtime/agy-ls-env.json`, and `runtime/antigravity-sessions.json` without exposing
  `csrfToken`, while `redactDoctorChecks` (`--redact` / `--json --redact`) strips local paths, usernames,
  hostnames, and `hub_*.json` filenames (closes GitHub Issue #2).
- **Copyable `CONTRIBUTING.md` commands & `bash -n` validator:** replaced `<your-handle>` placeholders in
  [contributing](../../CONTRIBUTING.md) with runnable `@heron` / `@merlin` examples and quoted `"$SHA"`, enforced
  by `bash -n` checks in `validation/docs-commands.test.mjs` (closes GitHub Issue #1).
- **`.gemini` `TMPDIR` install test & `verify` registration:** `validation/global-install.test.mjs` strips the
  temporary fixture root so running tests under a `.gemini` `TMPDIR` no longer self-matches, and `./starling verify`
  now registers 74 suites.

## What was not verified

- Starting a swarm from inside the Claude Code `/starling-swarm` slash command, inside Codex, or inside
  Antigravity was not run end-to-end inside those app UIs; the underlying `starling` commands and bridges were
  verified from shells and automated suites.
- Linux remains untested.
- Optional live-harness, browser-UI, and cleaned `/private/tmp/starling-stage2-perf/` workspace re-scoring checks
  require live CLI credentials, an active Antigravity Language Server, or the original candidate workspaces; on a
  clean checkout they verify via their offline/mocked and pinned SHA-256 suites.

## Known limits

- Alpha, developed on macOS; Linux is untested and Windows is not supported.
- Antigravity runs only inside Google's official app.
- `"Finished?"` needs to know the lead's turn is over. A lead whose state cannot be read (such as an Antigravity
  lead with the app closed), a card left in `Doing` undelivered, or an unreleased work item keeps the swarm from
  ending by itself.
- For a goal that names no single file, Starling's own mechanical end summary cannot name what was delivered; a
  cited, verdict-backed bird-written summary can.
- A single foreground shell command that runs longer than twelve minutes still reads as a stuck bird: run it in
  the background and wait with `hcom listen N`.
- `@warden` opens GitHub pull requests autonomously only when an upstream target
  (`git config starling.maintainer.upstream <owner/repo>`) and `gh` authentication are configured; otherwise
  verified `bird/maintainer-*` fix branches and patch packets queue locally until `./starling maintainer sync-prs`.

See the [full changelog](../../CHANGELOG.md). When reporting a bug, include the failing command and redacted
`./starling doctor --json --redact` output. Tests and patches are welcome. See
[contributing](../../CONTRIBUTING.md) and [private vulnerability reporting](../../SECURITY.md).
