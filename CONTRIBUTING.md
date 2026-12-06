# Contributing to Starling

Every change goes on its own branch, is reviewed by someone who did not write it, and is merged as the exact
commit that was reviewed. The same rules apply to you and to the agents ("birds") in a swarm.

## Set up

```bash
git clone https://github.com/crimeacs/starling.git starling && cd starling
./install.sh          # checks Node, git and your harnesses, installs hcom, runs the tests
./starling verify     # the full test suite; it must be green before and after your change
```

Starling has no npm dependencies, only Node's standard library; keep it that way. Tests sit next to the code
they cover (`*.test.mjs`), where `./starling verify` finds them.

### Use Starling from another project

The installer links `~/.local/bin/starling` to this checkout and prints the shell `PATH` line if you need one.
Run `starling up` in your project directory. The folder name becomes the swarm ID, runtime state stays in the
Starling checkout, and your `PROJECT_ROOM.md` is kept (or created from the template). Open the board with
`starling board --swarm <id>`. `--dir` or `--swarm` picks a directory or registered swarm explicitly.

New harness sessions load the `starling-swarm` skill from links in `~/.claude/skills`, `~/.agents/skills` and
`~/.gemini/config/skills`. For Claude Code, the installer uses `$CLAUDE_CONFIG_DIR/skills` when it is set.
`./install.sh --no-link --no-skill` skips these per-user links. The installer leaves existing files and links
from other checkouts in place. To undo an install, check each target with `readlink` and `unlink` the ones
that point at this checkout.

## Make a change

1. **Work on your own branch, in your own folder.**
   ```bash
   ./starling git start @<your-handle>      # creates branch bird/<handle> in .worktrees/<handle>
   cd .worktrees/<your-handle>
   ```
   The main checkout stays on `main`, because the board and the bridge run from it. If you are not running a
   swarm from your clone, plain `git switch -c` works too.
2. **Commit small, and commit only your own paths.** In a checkout that other people or birds share, use
   `git add <paths>`, never `git add -A` or `git add .`. Start the message with the issue number or the area,
   e.g. `stage: ...`, `git: ...`.
3. **Run `./starling verify` before every code commit.** If a suite fails for a reason outside your change,
   put the failing line in your review request. Do not skip or weaken the test.
4. **Never rewrite shared history.** No `git push --force`, no `git rebase` of commits others have, no
   `git reset --hard` or `git stash` on files you do not own.

## Get it reviewed and merged

```bash
./starling git review @<your-handle>     # commits, diffstat, conflicts, and the sha to approve
```

Send the reviewer the sha. The reviewer merges, never the author:

```bash
./starling git merge @<your-handle> --approved-by @<reviewer> --sha <reviewed sha>
```

The merge tool enforces these rules. Each refusal tells you the fix.

- **No self-approval.** `--approved-by` cannot be the author.
- **Approval pins the bytes.** Commit again after review and the merge is refused until the new head is
  reviewed.
- **Conflicts never land on `main`.** Run `git merge main` in your own folder, resolve, commit, and ask for
  review again.
- **Uncommitted work is never merged or lost.** If the merge would overwrite edits in the main checkout, it
  stops before git touches anything.
- **Merges are serial and recorded.** Each merge is `--no-ff` with `Bird:`, `Approved-by:` and `Reviewed-sha:`
  trailers, so `git log --merges` shows who did what.

Hosted pull requests follow the same rule: one reviewer who is not the author approves the exact head commit.

The full design is in [docs/git-flight.md](docs/git-flight.md); the code and its tests are `git/flight.mjs`
and `git/flight.test.mjs`.

### Sandboxed agents

Codex's default sandbox cannot write `.git`, so a sandboxed Codex bird queues its commit instead:

```bash
node git/flight.mjs request-commit --paths ui/a.mjs,ui/b.css -m "stage: legend at bottom" --harness "Codex"
```

Someone outside the sandbox, usually the swarm's lead, then runs `./starling git apply`. It commits exactly
those paths as that bird and writes a receipt to `.flight/receipts/`.

## What a good change shows

- **A command that proves it.** Name the test, `./starling verify` run or probe, and what it printed.
  For a bug fix, the test should fail without the fix.
- **A screenshot for board and UI changes.** They are judged from the rendered page, not the code. Attach the
  live board with the change, in light and dark.
- **A source for every number.** A claim about speed, accuracy or a benchmark names the run or the paper it
  comes from.

## Keep private things out

No home-directory paths, real names, email addresses, client or project names, tokens or keys: not in code,
tests, fixtures or docs. Use neutral fixtures (`orbit`, `acme`, `/tmp/...`). `runtime/` holds local state and
tokens and is never committed. Check your diff before asking for review:

```bash
git diff main --stat
git diff main | grep -n -i -E "/Users/|/home/|@[a-z0-9-]+\.(com|io|dev)|api[_-]?key|token="
```

Starling never pushes, publishes or spends money on its own. Do not add code that does.

## Cut a release

After the release is approved, an authorized maintainer tags the reviewed commit `vX.Y.Z` and pushes the tag
to GitHub. The [hcom binaries workflow](.github/workflows/hcom-binaries.yml) then builds the pinned hcom
source with `install/hcom-starling.patch` for macOS and Linux, on arm64 and x86_64. When all four builds pass,
it attaches four tarballs and `SHA256SUMS` to the tag's release. Check those assets before announcing.

Then test `./install.sh` from a fresh checkout of the tag. With `curl`, it verifies and installs the matching
release binary without Rust. On a branch, the installer looks in the latest GitHub release
for an archive built from the checkout's hcom commit and patch. To use a trusted mirror instead of GitHub, set
`STARLING_RELEASE_URL` to the directory that holds its archives and `SHA256SUMS`. If the matching archive is
missing, fails verification or will not run, the installer builds from source with Cargo. `--hcom-bin PATH`
uses a local binary instead, and `--rebuild-hcom` rebuilds the pinned source.

## License

Starling is licensed under the [Apache License 2.0](LICENSE). By submitting a contribution you agree that it is
licensed under the same terms (section 5 of the license).
