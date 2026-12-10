# Contributing to Starling

Every change goes on its own branch and is merged only after someone who did not write it approves the exact
commit. The same rule applies to people and to the agents ("birds") in a swarm.

## Set up

```bash
git clone https://github.com/crimeacs/starling.git starling && cd starling
./install.sh          # checks Node, git and your harnesses, installs hcom, runs a short smoke check
./starling verify     # the full test suite; it must be green before and after your change
```

Starling has no npm dependencies and should stay that way. Use Node's standard library, and put tests next to
the code they cover (`*.test.mjs`) so `./starling verify` picks them up.

The installer also links `~/.local/bin/starling` to this checkout and prints the shell `PATH` line if you need
one. Then run `starling up` in any project directory: the folder name becomes the swarm ID, your
`PROJECT_ROOM.md` is kept (or created from the template), and `starling board --swarm <id>` opens the board.
Pass `--dir` or `--swarm` to pick a directory or registered swarm explicitly.

New harness sessions find the `starling-swarm` skill through links in `~/.claude/skills` (or
`$CLAUDE_CONFIG_DIR/skills`), `~/.codex/skills` (or `$CODEX_HOME/skills`) and `~/.agents/skills`. `./install.sh --no-link
--no-skill` skips them. The installer leaves existing files and links from other checkouts alone. To remove its
links later, `unlink` each one whose `readlink` target is this checkout.

## Make a change

1. Create your branch and folder, and work there (for example, as `@heron`):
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
3. Run `./starling verify` before every code commit. If a suite fails for a reason outside your change, put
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
