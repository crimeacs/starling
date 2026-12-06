# Changelog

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
