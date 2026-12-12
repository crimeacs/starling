# Working on Starling

This is the source checkout for a local CLI and browser board. The
[starling-swarm skill](.agents/skills/starling-swarm/SKILL.md) is for **running a
swarm** when requested. Developing Starling needs no live workers.

## Start here

- Check `git status --short --branch`. The root checkout may be serving the board
  from `main`. Leave that branch in place, use your own branch/worktree and stage
  only your paths. Preserve other sessions’ edits and room files.
- From your checkout root, run **`./starling verify --quick`** for a baseline.
  Use Node 22.13+ with built-in SQLite, ES modules and the standard library.
  No dependency install or build. The docs check uses Bash. On Windows run
  `node starling verify --quick` from Git Bash.
- For a complex change, trace one example from input to output. Name the expected
  behavior, files and check before editing. Give parallel writers disjoint paths.
  At handoff, include changed paths, the exact check and the next unresolved question.
- Scope searches to product paths. Copies under `work/` and other worktrees can
  match the same symbols. The early handover and old rooms record past tasks.
  Use `./starling` here so you exercise this checkout.

## Find the change

- **CLI** — `starling` validates `CLI_COMMANDS` and grouped actions in `CLI_GROUPS`
  before `runStarling` dispatches. Inspect usage without launching anything,
  e.g. `./starling spawn --help`.
- **Board** — `adapter/project-hcom.mjs` projects journal events. After
  `normalizeModel` in `ui/swarm-ui.mjs`, `buildStageData` in `bridge/live-starling-server.mjs`
  uses `adapter/visual-beats.mjs` for cards and the timeline. `ui/cockpit-client.mjs`
  consumes snapshots and streams. `ui/flock-stage.mjs` draws the stage.
- **Tests** — use the [focused checks](CONTRIBUTING.md#focused-checks) for your
  area. Run named files, e.g. `node --test bridge/assignment.test.mjs`. Bare
  `node --test` can collect old experiments. Register new product suites in the
  `fullSuites` array in `cmdVerify` in `starling`. It does no test discovery.

## Keep live state separate

- Prefer fixtures. `./starling demo --no-open` serves a scripted replay.
  `./starling up` can launch real sessions and write a room. Leave live swarms
  alone unless requested. Never consume another bird’s inbox or wrap Antigravity
  with hcom. Use Google’s official app for Antigravity peers.
- Keep `runtime/` private. Use synthetic fixtures and redact diagnostics with
  `./starling doctor --json --redact`. Preserve the [bridge safeguards](SECURITY.md).

## Finish

Reproduce bugs with a failing test, then show it passing. Run the full suite before
and after code changes. In an [isolated checkout](CONTRIBUTING.md#set-up), use
`STARLING_PORT=1 ./starling verify` to avoid probing the live board on port 4399.
Report the result first, commands, failures and skipped live checks. Include
light and dark renders for board changes. Review `git diff --check` and the diff.
An independent reviewer must approve the exact commit before merge.
