# Git-native flight: how birds work in git

Each bird in a Starling swarm works and commits on its own branch, in its own folder. Nothing reaches `main`
until someone other than that bird has reviewed the exact commit and approved it. The root checkout stays on
`main` and the bridge and stage run from it, so the board always shows merged code.

## The shape

```
<repo>/                      root checkout, always on main  <- bridge + stage run here
<repo>/.worktrees/nova/      bird/nova   (git worktree, ignored by the root)
<repo>/.worktrees/luna/      bird/luna
```

| Step | Who | Command |
|---|---|---|
| Start a bird in its own tree | lead | `./starling spawn codex --swarm <id> --name nova --worktree` |
| (or give an existing bird a tree) | lead | `./starling git start @nova` |
| Work and commit | bird | `git add <its paths>` then `git commit -m "item 7: ..."` in `.worktrees/nova` |
| Commit from inside a sandbox | bird | `node git/flight.mjs request-commit --paths a,b -m "item 7: ..." --harness "Codex Sol"` |
| Apply sandboxed commits | steward (lead) | `./starling git apply` |
| See every bird's state | anyone | `./starling git status` |
| Review | judge or lead | `./starling git review @nova` (commits, diffstat, conflicts, sha to approve) |
| Merge | judge or lead | `./starling git merge @nova --approved-by @judge --sha <reviewed sha>` |
| Retire | lead | `./starling git drop @nova` |

`./starling git ...` wraps `node git/flight.mjs ...`. Both work from the repo root.

## Rules the code enforces

Every refusal names its fix. The tests are `node git/flight.test.mjs`, part of `./starling verify`.

1. **The root stays on main.** Starting or merging a bird is refused if the root checkout is on another
   branch, because the stage and bridge would then run unmerged code.
2. **No self-approval.** `--approved-by` is required and cannot be the bird itself.
3. **Approval pins bytes.** `--sha` must equal the branch head at merge time. If the bird commits again after
   review, the merge is refused until the new head is reviewed. This is the AMS generator/evaluator split in
   git form: the judge approves a commit, not a description of one.
4. **Conflicts never land on main.** `git merge-tree` checks the merge without touching any working tree.
   A bird with a conflict runs `git merge main` in its own tree, resolves, commits and asks for review again.
   A refused merge leaves `main` and the root tree byte-for-byte unchanged (tested).
5. **No uncommitted work is merged or lost.** A bird with uncommitted changes cannot be merged. A bird with
   uncommitted or unmerged work cannot be dropped without `--force`.
6. **Root edits are protected.** If a file edited in the root checkout would be changed by the merge, the merge
   is refused before git touches anything. Unrelated root edits are left alone.
7. **Merges are serial.** A lock file in the git dir allows one merge at a time. A lock older than 10 minutes
   is treated as stale and cleared.
8. **The history says who did what.** Merges are `--no-ff` with the trailers `Bird: @nova`,
   `Approved-by: @judge` and `Reviewed-sha: <sha>`. `git log --merges` is the swarm's audit trail.
9. **Git never waits for a person.** Every call runs with `GIT_TERMINAL_PROMPT=0`, `GIT_EDITOR=true`,
   `GIT_MERGE_AUTOEDIT=no` and a 20-second timeout.

## Sandboxed birds (Codex)

Codex's `workspace-write` sandbox keeps `.git` read-only, even in the bird's own worktree, because the
worktree's index and the shared object store both live under `<repo>/.git`. A sandboxed Codex bird cannot run
`git commit`, so it queues the commit:

1. The bird edits files in `.worktrees/<handle>`, its working directory, which the sandbox lets it write.
2. It queues a commit: `node git/flight.mjs request-commit --paths ui/a.js,ui/b.css -m "item 18: legend at bottom"`.
   This writes only `.worktrees/<handle>/.flight/requests/<id>.json`, which the sandbox allows.
3. A steward outside any sandbox runs `./starling git apply`. It commits exactly the requested paths
   (`git commit --only`) with the bird as author (`nova (Codex Sol) <nova@starling.local>`). It writes a
   receipt to `.flight/receipts/<id>.json` with the sha or the reason it refused, and removes the request.
4. The bird reads its receipt, then asks for review as usual.

The steward refuses a request if a path is absolute, contains `..`, `.git` or `.flight`, or has no changes. It
also refuses a request that sits in a different bird's tree from the one it names. `.flight/` is excluded
through the shared `info/exclude`, so it never shows up as a change in any tree.

The lead runs `apply`, by hand or on its turn loop, until the bridge does it on a timer. A Codex bird spawned
with `--yolo` has no sandbox and commits directly, like a Claude Code bird. Use `--yolo` only when the person
running the swarm allows it.

## Swarm membership

hcom files a bird under the directory it was started in. A bird started in `<repo>/.worktrees/nova` still
belongs to the swarm whose directory is `<repo>`. `ownerCheckout(dir)` in `git/flight.mjs` maps
`<X>/.worktrees/<h>[/...]` back to `<X>`. The swarm partition (`bridge/multi-swarm.mjs`) applies the same rule
to roster directories in both passes (6b07bd5). It keeps its own copy so the bridge does not import `git/`;
`bridge/worktree-partition.test.mjs` fails verify if the two copies ever disagree. Tagged birds keep their tag.

## Bird names and worktree names

hcom picks a bird's name at spawn, after the working directory is fixed. So the worktree is named from
`--name`, or `<swarm>-<4 hex>` without it. The spawn output prints both (`worktree.handle`, `result`), and
`git status` lists each tree with its last commit subject. Pass `--name` if you want the tree to match the
bird.

## Not automatic yet

- **Merging is a human or judge decision.** Nothing merges on its own. The retro bird (item 13) proposes fixes
  on its own `bird/retro-*` branch, and they go through the same review and merge.
- **No remote.** Nothing here pushes. Publishing is a human decision.
- **Stage display.** A per-bird git badge (branch, ahead count, conflict) on the board is a Workstream B item.
  The data is `node git/flight.mjs status --json`.
