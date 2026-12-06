# Changelog

## v0.1.0 (2026-12-06)

First public alpha.

### Added

- Run real Claude Code, Codex and Antigravity sessions as one local swarm. Watch assignments, help requests, handoffs and review on one board.
- Queue peer help, open a help card when a worker stalls and send rider alerts for decisions that need a person.
- Organize work with independent exploration, a selected candidate and outside review. Use optional Git worktrees and reviewed merges tied to an exact commit.
- Try the board with `./starling demo`, a scripted replay that needs Node but no agent sessions or logins.
- Install from checksum-verified hcom assets when a matching macOS or Linux build is available. The installer can build hcom from source with Rust when needed.
- Diagnose local prerequisites with `./starling doctor` and move stopped swarm rooms with `./starling swarm move`.
- Install the `starling` command and the swarm skill for your user, with installer flags to skip either set of links.

### Fixed

- Report harness login and effective Git identity during first-run checks.
- Start the stall timer when a listening bird begins work.

See the [v0.1.0 release notes](docs/launch/release-notes-v0.1.0.md).
