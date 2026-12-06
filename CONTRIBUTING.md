# Contributing to Starling

Starling is built the way it asks swarms to work: every change is made on its own branch, reviewed by someone
who did not write it, and merged as the exact commit that was reviewed. The same rules apply to you and to the
agents ("birds") in a swarm.

## Set up

```bash
git clone https://github.com/crimeacs/starling.git starling && cd starling
./install.sh          # checks Node, git and your harnesses, installs hcom, runs the tests
./starling verify     # the full test suite; it must be green before and after your change
```

Starling has no npm dependencies. Please keep it that way: use Node's standard library, and put tests next to
the code they cover (`*.test.mjs`), so `./starling verify` picks them up.

### Use Starling from another project

The installer links `~/.local/bin/starling` to this checkout and prints the shell `PATH` line when needed.
Run `starling up` from your project directory. Starling uses the folder name for the swarm ID, keeps
its runtime in the Starling checkout, and preserves your project's `PROJECT_ROOM.md` or creates one from
the template. Open the board with `starling board --swarm <id>`. You can also select a directory or registered
swarm explicitly with `--dir` or `--swarm`.

New harness sessions can load `starling-swarm` from the links in `~/.claude/skills`, `~/.agents/skills`, and
`~/.gemini/config/skills`. For Claude Code, the installer uses `$CLAUDE_CONFIG_DIR/skills` when set.
`./install.sh --no-link --no-skill` skips these per-user links. To undo an earlier install, check the targets
with `readlink` and use `unlink` on the links pointing at this checkout. The installer leaves existing
files and links from other checkouts in place.

## Cut a release

Once the release has been approved, an authorized maintainer tags the reviewed commit as `vX.Y.Z` and pushes
that tag to the GitHub repository. The [hcom binaries workflow](.github/workflows/hcom-binaries.yml) builds
the pinned hcom source with `install/hcom-starling.patch` on arm64 and x86_64 for macOS and Linux. It attaches
four tarballs and `SHA256SUMS` to the tag's release after all four builds pass. Check those assets before
announcing the release.

Test `./install.sh` from a fresh checkout of the tag. With `curl` available, it verifies and installs the
matching release binary without Rust. On a branch, the installer checks the latest GitHub release for an
archive with the checkout's hcom commit and patch. Set `STARLING_RELEASE_URL` to the directory containing a
trusted mirror's archives and `SHA256SUMS` to override the GitHub URL. If the matching archive is unavailable,
fails verification, or cannot run, the installer builds from source with Cargo. `--hcom-bin PATH` supplies a
local binary and `--rebuild-hcom` rebuilds the pinned source.

## Make a change

1. **Work on your own branch, in your own folder.**
   ```bash
   ./starling git start @<your-handle>      # creates branch bird/<handle> in .worktrees/<handle>
   cd .worktrees/<your-handle>
   ```
   The main checkout stays on `main`, because the board and the bridge run from it. Plain `git switch -c` on
   your own clone works too, if you are not running a swarm from that clone.
2. **Commit small, and commit only your own paths.** Use `git add <paths>`, never `git add -A` or `git add .`
   in a checkout other people or birds share. Start the message with what it is about (an issue number or the
   area, e.g. `stage: ...`, `git: ...`).
3. **Run `./starling verify` before every code commit.** If a suite fails for a reason outside your change, say
   so in the review request with the failing line; do not skip or weaken the test.
4. **Never rewrite shared history.** No `git push --force`, no `git rebase` of commits others have, no
   `git reset --hard` or `git stash` on files you do not own.

## Get it reviewed and merged

```bash
./starling git review @<your-handle>     # commits, diffstat, conflicts, and the sha to approve
```

Send the reviewer the sha. The reviewer, never the author, merges:

```bash
./starling git merge @<your-handle> --approved-by @<reviewer> --sha <reviewed sha>
```

The merge tool enforces the rules, and every refusal names its fix:

- **No self-approval.** `--approved-by` cannot be the author.
- **Approval pins the bytes.** If you commit again after review, the merge is refused until the new head is
  reviewed.
- **Conflicts never land on `main`.** Run `git merge main` in your own folder, resolve, commit, and ask for
  review again.
- **Uncommitted work is never merged or lost**, and edits in the main checkout that the merge would overwrite
  stop it before git touches anything.
- **Merges are serial and recorded.** Each merge is `--no-ff` with `Bird:`, `Approved-by:` and `Reviewed-sha:`
  trailers, so `git log --merges` shows who did what.

If you contribute through a hosted pull request instead, the same rules apply: one reviewer who is not the
author approves the exact head commit.

Full design and the test suite for these rules: [docs/git-flight.md](docs/git-flight.md),
`git/flight.mjs`, `git/flight.test.mjs`.

### Sandboxed agents

Codex's default sandbox cannot write `.git`, so a sandboxed Codex bird queues its commit instead:

```bash
node git/flight.mjs request-commit --paths ui/a.mjs,ui/b.css -m "stage: legend at bottom" --harness "Codex"
```

Someone outside the sandbox (usually the swarm's lead) runs `./starling git apply`, which commits exactly those
paths as that bird and writes a receipt to `.flight/receipts/`.

## What a good change shows

- **Evidence you can rerun.** Say which command proves the change (a test, `./starling verify`, a probe), and
  what it printed. For a bug fix, the test should fail without the fix.
- **Board and UI changes are judged from the rendered page**, not from the code: attach a screenshot of the
  live board (light and dark) with the change.
- **Numbers carry their source.** Any claim about speed, accuracy or a benchmark names the run or the paper it
  comes from.

## Keep private things out

Nothing personal or secret belongs in the repo: no home-directory paths, real names, email addresses, client
or project names, tokens or keys, in code, tests, fixtures or docs. Use neutral fixtures (`orbit`, `acme`,
`/tmp/...`). `runtime/` holds local state and tokens and is never committed. Before asking for review, check
your diff:

```bash
git diff main --stat
git diff main | grep -n -i -E "/Users/|/home/|@[a-z0-9-]+\.(com|io|dev)|api[_-]?key|token="
```

Starling never pushes, publishes or spends money on its own, and a contribution should not add code that does.

## License

Starling is licensed under the [Apache License 2.0](LICENSE). By submitting a contribution you agree that it is
licensed under the same terms (section 5 of the license).
