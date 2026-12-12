# Contributing to Starling

Every change goes on its own branch and is merged only after someone who did not write it approves the exact
commit. The same rule applies to people and to the agents ("birds") in a swarm.

## Set up

Use Node 22.13+ (built-in SQLite) and Git 2.38+. [AGENTS.md](AGENTS.md) maps the
main code paths and describes how to work alongside other sessions.
Starling uses ES modules and the Node standard library. Keep it free of npm dependencies.

```bash
git clone https://github.com/crimeacs/starling.git starling && cd starling
./starling verify --quick
```

The quick check exercises the board, projection, coordination rules and documented CLI examples.
It needs no login, hcom, running bridge or installation. Use `./starling verify --quick --json`
for per-suite results and timings. The docs check uses Bash.
On Windows run `node starling verify --quick` from Git Bash.

For the full suite, [choose your working branch](#make-a-change) first and check the
[installation prerequisites](README.md#install). Each worktree has its own ignored `runtime/`,
but the acceptance suite can still probe a bridge on port 4399. On macOS or Linux,
run the following in your fresh worktree. Using an unused port skips live board checks.

```bash
./install.sh --no-link --no-skill
STARLING_PORT=1 ./starling verify
```

The installer runs `./starling verify --smoke` to check installed hcom and the demo server.
Run the full suite before and after code changes. It takes several minutes. Some live checks
can print a skip reason on a passing line. Include those reasons in your handoff. There is no
need to start a swarm to clear a skip. If a check fails, use the printed rerun command to see the full error.
For an intended live check, run `./starling verify` in the corresponding checkout with its bridge port.

For a personal install, plain `./install.sh` also links the CLI and the `starling-swarm` skill.
It preserves existing entries from other checkouts. See [install and remove](docs/guides/terminal.md#install-and-remove)
for the link locations and [starting a swarm](README.md#start-from-your-agent) for live operation.

## Focused checks

Choose the row for the behavior you changed. Put regression tests beside the code
(`*.test.mjs`) or in `validation/` for cross-module behavior. Add new product suites to
`fullSuites` inside `cmdVerify` in [starling](starling). A filename alone won't register a test.

| Change | Where to look | Run from the checkout root |
| --- | --- | --- |
| Command or flag | `CLI_COMMANDS`, `CLI_GROUPS`, handlers in `starling` | `node --test validation/cli-regressions.test.mjs` |
| CLI examples or agent instructions | [AGENTS.md](AGENTS.md), README and guides | `node --test validation/docs-commands.test.mjs` |
| Verification modes and timeouts | `cmdVerify` | `node --test validation/verify-slow.test.mjs` |
| Worker startup and sizing | `bridge/spawn-launch.mjs`, CLI staffing | `node --test bridge/spawn-launch.test.mjs validation/staffing-cli.test.mjs` |
| Journal, tasks and review | `adapter/project-hcom.mjs`, `visual-beats.mjs`, `ams.mjs` | `node --test adapter/acceptance.test.mjs adapter/ams.test.mjs adapter/live-swarm.test.mjs` |
| Bridge, snapshots and recovery from I/O errors | `bridge/live-starling-server.mjs`, `resilient-io.mjs` | `node --test validation/bridge-resilience.test.mjs` |
| Stage, inspector and replay | [UI notes](ui/README.md), `bridge/demo-server.mjs` | `node ui/validate-ui.mjs` and `node --test ui/flock-stage.test.mjs bridge/demo.test.mjs` |
| [Repair policy](docs/recovery.md) | `bridge/recovery.mjs`, `recovery-policy.mjs` | `node --test bridge/recovery-policy.test.mjs validation/recovery.test.mjs` |
| [Worktrees and merges](docs/git-flight.md) | `git/flight.mjs` | `node --test git/flight.test.mjs` |
| Install or skill links | `install.sh`, `install.ps1`, `install/hcom-starling.patch` | `node --test validation/global-install.test.mjs bridge/windows-port.test.mjs` |

For launch and dispatch tests, [fixtureOf](validation/harness-fixture.mjs) supplies a temporary
checkout, fake harnesses and a log of hcom calls. Many fixtures copy a fixed list of modules.
When adding a top-level import, check the fixture's copy list if CLI help fails there.

For benchmark changes, follow the experiment's reproduction instructions, e.g.
[repair scoring](bench/recovery/README.md#reproduce-locally) or
[route exchange](bench/route-exchange/REPRODUCE.md). The product suite doesn't run those trials.

## Make a change

1. If you need a branch and worktree, create them from the root checkout (for example, as `@heron`):
   ```bash
   ./starling git start @heron            # creates branch bird/heron in .worktrees/heron
   cd .worktrees/heron
   ```
   The main checkout stays on `main` because the board and the bridge run from it. If no swarm runs from your
   clone, plain `git switch -c` works too.
2. Commit small, and stage only your own paths (never use `git add -A` or `git add .` in a checkout others
   share). Start the message with the issue number or the area, e.g. `stage: ...`:
   ```bash
   git add bridge/doctor.mjs
   git commit -m "doctor: describe your change"
   ```
3. Run the [full suite](#set-up) before every code commit. If a suite fails for a reason outside your change, put
   the failing line in your review request. Do not skip or weaken the test.
4. Never rewrite shared history: no `git push --force`, no `git rebase` of commits others have, no
   `git reset --hard` or `git stash` on files you do not own.

## Get it reviewed and merged

Return to the main checkout (`cd ../..` from `.worktrees/heron`), then run `./starling git review @heron` to print
the commits, diffstat, conflict check, and head SHA to approve:

```bash
cd ../..
./starling git review @heron             # prints commits, diffstat, conflicts, and the head SHA
```

`./starling git review @heron` prints the head SHA on its first line (`bird/heron head ...`) and on its final
`approve with:` line. Send that SHA to the reviewer. The reviewer (for example, `@merlin`), never the author,
captures the reviewed SHA in a quoted variable and merges:

```bash
SHA="$(git -C .worktrees/heron rev-parse HEAD)"   # or paste the SHA printed by ./starling git review @heron
./starling git merge @heron --approved-by @merlin --sha "$SHA"
```

The merge is refused if you approve your own branch, if you committed after the review, if the branch
conflicts with `main`, if it has uncommitted changes, or if it would overwrite edits in the main checkout. Each refusal tells you the fix. For a
conflict, run `git merge main` in your own folder, resolve, commit and ask for review again. A hosted pull
request follows the same rule: a reviewer who is not the author approves the exact head commit.

[docs/git-flight.md](docs/git-flight.md) has the full rules, including how a sandboxed Codex bird commits.

## What to include in a review request

The command that proves the change works (a test, `./starling verify`, a probe) and what it printed. For a bug
fix, the test should fail without the fix. For a board or UI change, a screenshot of the live board in light
and dark: these are judged from the rendered page, not the code. Any claim about speed, accuracy or a
benchmark names the run or paper it comes from.

## Keep private things out

No home-directory paths, real names, email addresses, client or project names, tokens or keys, anywhere in
code, tests, fixtures or docs. Use neutral fixtures (`orbit`, `acme`, `/tmp/...`). `runtime/` holds local state
and tokens and is never committed. Check your diff before asking for review:

```bash
git diff main --stat
git diff main | grep -n -i -E "/Users/|/home/|@[a-z0-9-]+\.(com|io|dev)|api[_-]?key|token="
```

Starling never pushes, publishes or spends money on its own. Do not add code that does.

## Cut a release (maintainers)

After the release is approved, an authorized maintainer tags the reviewed commit `vX.Y.Z` and pushes the tag
to GitHub. The [hcom binaries workflow](.github/workflows/hcom-binaries.yml) builds the pinned hcom source with
`install/hcom-starling.patch` for macOS and Linux on arm64 and x86_64. When all four builds pass it attaches
four tarballs and `SHA256SUMS` to the release. Check them before announcing.

Then run `./install.sh` from a fresh checkout of the tag. It should download, verify and install the matching
binary (this needs `curl`, not Rust). If the archive is missing, fails verification or will not run, the
installer builds from source with Cargo. `STARLING_RELEASE_URL` points it at a trusted mirror's archives and
`SHA256SUMS` instead of GitHub. `--hcom-bin PATH` uses a local binary, and `--rebuild-hcom` rebuilds the pinned
source.

## License

Starling is licensed under the [Apache License 2.0](LICENSE). By submitting a contribution you agree that it is
licensed under the same terms (section 5 of the license).
