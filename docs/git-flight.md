# Git-native flight: how birds work in git

A bird spawned with `--worktree` works on its own branch, in its own folder, and commits there.
`./starling git merge` takes its work to `main` only when the merge names the exact commit and an approver
other than that bird. The root checkout stays on `main` and the bridge and stage run from it, so the board always shows
merged code.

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

## What the merge refuses

Each refusal names its fix. The tests are in `node git/flight.test.mjs`, which `./starling verify` runs.

1. Starting or merging a bird while the root checkout is off `main`, where the stage would run unmerged code.
2. A merge without `--approved-by`, or one the bird approves itself.
3. A `--sha` that is not the branch head. If the bird commits after review, the new head needs review. The
   judge approves a commit, not a description of one.
4. A merge that conflicts. `git merge-tree` checks without touching any working tree, and a refused merge
   leaves `main` and the root tree byte-for-byte unchanged (tested). The bird runs `git merge main` in its own
   tree, resolves, commits and asks for review again.
5. A bird with uncommitted changes. Dropping a bird with uncommitted or unmerged work also needs `--force`.
6. A merge that would change a file someone edited in the root checkout, checked before git touches anything.
   Unrelated root edits are left alone.
7. A second merge at the same time. A lock file in the git dir allows one; a lock older than 10 minutes is
   cleared as stale.

Every merge is `--no-ff` with the trailers `Bird: @nova`, `Approved-by: @judge` and `Reviewed-sha: <sha>`, so
`git log --merges` is the swarm's audit trail. Git never waits for a person: every call runs with
`GIT_TERMINAL_PROMPT=0`, `GIT_EDITOR=true`, `GIT_MERGE_AUTOEDIT=no` and a 20-second timeout.

## Sandboxed birds (Codex)

Codex's `workspace-write` sandbox keeps `.git` read-only, even in the bird's own worktree, because the index and
the object store live under `<repo>/.git`. So a sandboxed Codex bird edits files in `.worktrees/<handle>` and
queues its commit:

```bash
node git/flight.mjs request-commit --paths ui/a.js,ui/b.css -m "item 18: legend at bottom"
```

That writes only `.worktrees/<handle>/.flight/requests/<id>.json`, which the sandbox allows. The lead, outside
any sandbox, runs `./starling git apply` by hand or on its turn loop. It commits exactly the requested paths
(`git commit --only`) with the bird as author (`nova (Codex Sol) <nova@starling.local>`), writes the sha or the
reason it refused to `.flight/receipts/<id>.json`, and removes the request. The bird reads its receipt and
asks for review as usual.

`apply` refuses paths that are absolute, contain `..`, `.git` or `.flight`, or have no changes, and requests
that sit in a different bird's tree from the one they name. `.flight/` is listed in the shared `info/exclude`,
so it never shows up as a change. A Codex bird spawned with `--yolo` has no sandbox and commits directly; use
that only when the person running the swarm allows it.

## Swarm membership and names

A bird in `<repo>/.worktrees/nova` belongs to the swarm at `<repo>`, though hcom files it under the worktree.
`ownerCheckout(dir)` in `git/flight.mjs` maps `<X>/.worktrees/<h>[/...]` back to `<X>`. `bridge/multi-swarm.mjs`
keeps its own copy of that rule, and `bridge/worktree-partition.test.mjs` fails verify if the two disagree.

hcom names a bird after its working directory is fixed, so the worktree takes its name from `--name`, or
`<swarm>-<4 hex>` without it. The spawn output prints both (`worktree.handle`, `result`). Pass `--name` if you
want them to match.

## Not automatic yet

Nothing merges on its own: a person or a judge decides. Retro birds propose fixes on their own
`bird/retro-*` branches, through the same review. Nothing here pushes to a remote; publishing is a person's
decision. The board has no per-bird git badge yet; the data for one is `node git/flight.mjs status --json`.
