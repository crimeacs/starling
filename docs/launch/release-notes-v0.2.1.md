# Starling v0.2.1

Starling lets you run several coding agents on one goal, working together. We call that swarm riding. The agents
are real Claude Code and Codex sessions on your machine, logged in as you, plus Antigravity through Google's
official app. A board in your browser shows who is working, who needs help and what passed review.

This release adds native Windows support (`install.ps1`, no WSL required), a graphical **New swarm** launcher on
the board (`/new` and `./starling new`), and an in-place **EN / RU** board language switch (`ui/i18n.mjs`),
contributed by [@Servideus](https://github.com/Servideus) (Sergei Khvostov) in
[#3](https://github.com/crimeacs/starling/pull/3) and reviewed and hardened by a phased Starling swarm across 78
verification suites.

## Try the demo

```bash
git clone https://github.com/crimeacs/starling.git starling
cd starling
./starling demo
```

The demo replays a synthetic, scripted swarm on the board. It needs Node and git, and starts no agent sessions.

## Install

You need Node 22.13 or newer with `node:sqlite` available, Git 2.38 or newer with a configured name and email,
and a logged-in Claude Code or Codex installation. Antigravity joins only through Google's official app.

On macOS or Linux:

```bash
./install.sh
./starling doctor
```

On Windows (PowerShell, with Rust `cargo` and the Visual Studio C++ Build Tools for building `hcom.exe`):

```powershell
powershell -ExecutionPolicy Bypass -File install.ps1
starling doctor
```

Pass `--redact` (`./starling doctor --json --redact`) when sharing diagnostics in a bug report to strip local
checkout, home, registered swarm, and Claude parent-trust paths (in both backslash and forward-slash forms) as
well as usernames, hostnames, and daemon hub filenames. The [README](../../README.md#install) has the full setup
steps and your first swarm.

## What changed since v0.2.0

### Native Windows Port (`install.ps1`, `bridge/hcom-env.mjs`, `.gitattributes`)

- `install.ps1` mirrors `./install.sh` on Windows: validates Node `>= 22.13`, Git `>= 2.38`, and harness
  availability, builds pinned and patched `hcom.exe` (`--instance-name` verified on cached builds), writes
  `%USERPROFILE%\.local\bin\starling.cmd` and a Git Bash shim, creates idempotent per-user skill junctions and a
  `Starling.lnk` desktop shortcut, and runs `./starling verify --smoke` plus `./starling doctor`.
- `bridge/hcom-fast.mjs` (`hcomEnvCall`, `hcomEnvSync`, `hcomEnvAsync`) and `bridge/hcom-env.mjs` run `hcom.exe`
  directly on Windows with case-insensitive `Path` preservation, `HCOM_DEV_ROOT` hook paths, `windowsHide: true`,
  explicit `HCOM_DIR` precedence, and the same Antigravity ToS guard (`exit 2`) as `runtime/hcom-env.sh`.
- The bridge launches in a single hidden console on Windows (`starling`), eliminating per-subprocess terminal
  window flashes, and falls back to PowerShell/CIM process command-line verification when `ps` is absent.
- `bridge/agy-ls.mjs` (`defaultAgentApi`, `agentApiPrefix`) resolves `language_server*.exe` from Windows
  `agentapi.bat` shims across both backslash and forward-slash paths; `bridge/spawn-launch.mjs` and
  `bridge/claude-statusline.mjs` normalize Windows Claude trust keys, emit `cmd.exe`-safe double-quoted
  `statusLine` commands, and support cross-platform chained status lines; `bridge/runnable.mjs` resolves
  `starling.cmd` targets and rewrites bird commands for PowerShell and Git Bash; `bridge/doctor.mjs` redacts both
  `\` and `/` Windows path forms; and `.gitattributes` enforces LF line endings on `*.patch`, `*.sh`, and
  `starling`.
- Headless Codex birds launch with `-c check_for_update_on_startup=false` so startup update prompts cannot block
  headless sessions.

### "New swarm" Board Launcher (`/new`, `./starling new [--url]`)

- `GET /new` (`bridge/new-swarm.mjs`, `ui/new-swarm.mjs`) and `./starling new` (`--url` to print the URL without
  opening a browser) let you pick a project folder via the OS folder dialog, write what finished means, and start
  a swarm with one button from the browser (`＋ New swarm` in the top-right HUD bar).
- Lead model selection filters out `frontier_advisor` (`fable` / `astra`), usage-drawdown-warning, and deprecated
  models, falls back to `alias` models when no local catalog cache is on disk, supports Claude Code, Codex, and
  Antigravity leads, and respects live harness capacity including multi-account `CLAUDE_CONFIG_DIR` scoping.
- `launchSwarm` initializes `PROJECT_ROOM.md` from `templates/PROJECT_ROOM.md` when absent, avoids reusing ended
  swarms or overwriting the Starling checkout itself, preserves `CLAUDE_CONFIG_DIR` in child environments, and
  atomically cleans up newly registered swarm entries and stops spawned birds if a later launch step fails.

### Board Language Switch (`EN` / `RU`, `ui/i18n.mjs`)

- `ui/i18n.mjs` adds an `EN` / `RU` switch on the board and `/new` (persisted in `localStorage`) that translates
  board chrome labels, tooltips, and flock-stage canvas labels in place while skipping user and agent prose
  containers (`pre`, `code`, `.pty-box`, `.sb-msg-body`, `#goal-headline`, `.es-text`, `.es-file`,
  `.swarm-tab-label`, `#lead option`).
- `ui/cockpit-client.mjs` caches untranslated English source HTML (`setHtmlIfChanged`) so localized DOM nodes do
  not trigger `.innerHTML` teardown and rebuild thrash on live SSE snapshots, and `bridge/demo-server.mjs` serves
  `/ui/i18n.mjs` and `/new` cleanly in `./starling demo`.

### Expanded Verification & Contributor Credit

- `./starling verify` now runs **78 test suites** (71 UI validation groups in `ui/validate-ui.mjs`), adding
  `bridge/windows-port.test.mjs`, `bridge/windows-statusline.test.mjs`, `bridge/new-swarm.test.mjs`, and
  `ui/i18n.test.mjs`.
- Credited [@Servideus](https://github.com/Servideus) (Sergei Khvostov) in
  [README Contributors](../../README.md#contributors) and [CHANGELOG](../../CHANGELOG.md) ([#3](https://github.com/crimeacs/starling/pull/3)).

## What was not verified

- `install.ps1`, `./starling doctor`, `./starling verify --smoke`, `/new`, and the `EN` / `RU` switch were run on
  Windows 11 by the PR author; our hardening fixes and the four new cross-platform unit suites were verified on
  macOS across all 78 `./starling verify` suites, not re-run on a native Windows 11 host after hardening.
- `--worktree` birds, `./starling git merge`, and the board's "Add agent" scale action were not run end-to-end on
  a native Windows host.
- Linux remains untested on bare metal outside GitHub Actions `hcom` binary builds.

## Known limits

- Alpha, developed on macOS; Linux is untested and Windows support (`install.ps1`) is smoke-tested on Windows 11
  (building `hcom.exe` on Windows requires Rust `cargo` and the Visual Studio C++ Build Tools, whereas macOS and
  Linux releases attach prebuilt `hcom` tarballs).
- Antigravity runs only inside Google's official app.
- `"Finished?"` needs to know the lead's turn is over. A lead whose state cannot be read (such as an Antigravity
  lead with the app closed), a card left in `Doing` undelivered, or an unreleased work item keeps the swarm from
  ending by itself.
- For a goal that names no single file, Starling's own mechanical end summary cannot name what was delivered; a
  cited, verdict-backed bird-written summary can.
- A single foreground shell command that runs longer than twelve minutes still reads as a stuck bird: run it in
  the background and wait with `hcom listen N`.

See the [full changelog](../../CHANGELOG.md). When reporting a bug, include the failing command and redacted
`./starling doctor --json --redact` output. Tests and patches are welcome. See
[contributing](../../CONTRIBUTING.md) and [private vulnerability reporting](../../SECURITY.md).
