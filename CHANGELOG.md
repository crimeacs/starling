# Changelog

## Unreleased

### Changed

- `./install.sh` no longer runs the full test suite. It runs a smoke check that takes a few seconds (hcom answers, the board serves the demo swarm), then `./starling doctor`. `./install.sh --verify` runs the full suite and prints each suite as it finishes; `--no-verify` skips both. `./starling verify --smoke` runs the smoke check on its own.
- `./starling verify` prints each suite as it finishes instead of all of them at the end.
- `./starling ams` with no arguments prints its usage. The telemetry panel is `./starling ams status`.
- The README, the Show HN draft and the X thread describe the benchmark pilot as what it was: one run per setup, no win for the swarm, and a comparison that is not yet fair.

### Fixed

- Pushing a release tag again no longer fails the hcom binaries workflow: the release's files are replaced.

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
