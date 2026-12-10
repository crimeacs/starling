# Starling v0.2.2

Starling lets you run several coding agents on one goal, working together. We call that swarm riding. The agents
are real Claude Code and Codex sessions on your machine, logged in as you, plus Antigravity through Google's
official app. A board in your browser shows who is working, who needs help and what passed review.

This release fixes Codex skill installation so `./install.sh` and `install.ps1` link `starling-swarm` directly into
Codex's user skills folder (`~/.codex/skills` or `$CODEX_HOME/skills`, `%USERPROFILE%\.codex\skills` on Windows) and
populates Codex's `agents/openai.yaml` UI metadata (`display_name`, `short_description`, `default_prompt`).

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
checkout, home, registered swarm, and Claude parent-trust paths as well as usernames, hostnames, and daemon hub
filenames. The [README](../../README.md#install) has the full setup steps and your first swarm.

## What changed since v0.2.1

### Codex Skill Installation & Desktop UI Metadata (`install.sh`, `install.ps1`, `agents/openai.yaml`)

- `./install.sh` and `install.ps1` now link `starling-swarm` into `${CODEX_HOME:-$HOME/.codex}/skills/starling-swarm`
  (`%CODEX_HOME%\skills\starling-swarm` or `%USERPROFILE%\.codex\skills\starling-swarm` on Windows) in addition to
  `~/.claude/skills` and `~/.agents/skills`. Tools and scripts that inspect `$CODEX_HOME/skills` (including Codex's
  built-in `$skill-installer`) and custom `CODEX_HOME` setups now find `starling-swarm`, while Codex's `app-server`
  `skills/list` deduplicates the canonical `SKILL.md` path cleanly without duplicate entries.
- `.agents/skills/starling-swarm/agents/openai.yaml` now defines `display_name` (`"Starling Swarm"`),
  `short_description` (`"Coordinate a cross-harness Starling coding swarm"`), and `default_prompt`
  (`"Use $starling-swarm to lead a cross-harness Starling swarm on this goal."`) alongside `icon_small` and
  `icon_large`, satisfying Codex's `agents/openai.yaml` schema and eliminating missing `short_description` notices in
  Codex Desktop.
- Extended `validation/global-install.test.mjs` and `bridge/windows-port.test.mjs` to verify `~/.codex/skills`
  linking, `CLAUDE_CONFIG_DIR` and `CODEX_HOME` overrides, and `agents/openai.yaml` metadata fields, and updated
  [README.md](../../README.md), [CONTRIBUTING.md](../../CONTRIBUTING.md), [docs/guides/codex.md](../guides/codex.md),
  and [docs/guides/terminal.md](../guides/terminal.md).

## What was not verified

- The `install.ps1` `CODEX_HOME` / `.codex\skills` junction update is covered by cross-platform static contract tests
  on macOS (`bridge/windows-port.test.mjs`), not re-run live on a Windows 11 host for this point release.
- `--worktree` birds, `./starling git merge`, and the board's "Add agent" scale action remain untested end-to-end on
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
