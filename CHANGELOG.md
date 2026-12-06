# Changelog

## v0.1.0 (2026-12-06)

First public alpha.

### Added

- Run real Claude Code, Codex and Antigravity sessions as one local swarm, and watch assignments, help requests, handoffs and review on one board.
- A help board: a bird queues a request for one peer to claim, a help card opens when a bird stalls, and rider alerts reach a person when a decision needs one.
- A reviewed workflow: explore apart, commit to one candidate, then outside review. Optional Git worktrees, and reviewed merges tied to an exact commit.
- `./starling demo`, a scripted replay of the board that needs Node but no agent sessions or logins.
- The installer downloads checksum-verified hcom assets when a matching macOS or Linux build is available, and builds hcom from source with Rust otherwise.
- `./starling doctor` checks local prerequisites, and `./starling swarm move` moves stopped swarm rooms.
- The installer links the `starling` command and the swarm skill for your user. `--no-link` and `--no-skill` skip either.

### Fixed

- First-run checks report the harness login and the effective Git identity.
- The stall timer starts when a listening bird begins work.

See the [v0.1.0 release notes](docs/launch/release-notes-v0.1.0.md).
