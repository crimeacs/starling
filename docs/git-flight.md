# Git-native flight: how birds work in git

> Founder, 2026-12-04: "swarms should modify files using git, mastering git completely."

Every bird in a Starling swarm works on its own branch, in its own folder, and commits there. Nothing reaches
`main` unless someone other than that bird has reviewed the exact commit and approved it. The root checkout
stays on `main`, and the bridge and stage run from it, so the board always shows merged code.

In the sled picture: each bird pulls on its own trace (branch) and the gangline (`main`) only takes the load
the rider (the lead or a judge) lets onto it.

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

`./starling git ...` is a thin wrapper over `node git/flight.mjs ...`. Both work from the repo root.

## Rules the code enforces

Every refusal names its fix. Tests: `node git/flight.test.mjs` (part of `./starling verify`).

1. **The root stays on main.** Starting or merging a bird is refused if the root checkout is on another
   branch, because the stage and bridge would then run unmerged code.
2. **No self-approval.** `--approved-by` is required and cannot be the bird itself.
3. **Approval pins bytes.** `--sha` must equal the branch head at merge time. If the bird commits again after
   review, the merge is refused and the new head has to be reviewed. This is the git form of the AMS
   generator/evaluator split: the judge approves a commit, not a description of one.
4. **Conflicts never land on main.** `git merge-tree` checks the merge without touching any working tree.
   A conflicting bird runs `git merge main` inside its own tree, resolves, commits, and asks for review again.
   A refused merge leaves `main` and the root tree byte-for-byte unchanged (tested).
5. **No uncommitted work is merged or lost.** A bird with uncommitted changes cannot be merged; a bird with
   uncommitted or unmerged work cannot be dropped without `--force`.
6. **Root edits are protected.** If someone edited a file in the root checkout that the merge would change,
   the merge is refused before git touches anything. Unrelated root edits are left alone.
7. **Merges are serial.** A lock file in the git dir allows one merge at a time (a stale lock older than
   10 minutes is cleared).
8. **The history says who did what.** Merges are `--no-ff` with trailers:
   `Bird: @nova`, `Approved-by: @judge`, `Reviewed-sha: <sha>`. `git log --merges` is the swarm's audit trail.
9. **Git never waits for a person.** Every call runs with `GIT_TERMINAL_PROMPT=0`, `GIT_EDITOR=true`,
   `GIT_MERGE_AUTOEDIT=no` and a 20-second timeout.

## Sandboxed birds (Codex)

Codex's `workspace-write` sandbox keeps `.git` read-only, even in the bird's own worktree (the worktree's
index and the shared object store both live under `<repo>/.git`). A sandboxed Codex bird therefore cannot run
`git commit`. It does not need to:

1. The bird edits files in `.worktrees/<handle>` (its cwd, which the sandbox lets it write).
2. It queues a commit: `node git/flight.mjs request-commit --paths ui/a.js,ui/b.css -m "item 18: legend at bottom"`.
   This writes only `.worktrees/<handle>/.flight/requests/<id>.json`, which the sandbox allows.
3. A steward outside any sandbox runs `./starling git apply`. It commits exactly the requested paths
   (`git commit --only`) with the bird as author (`nova (Codex Sol) <nova@starling.local>`), writes a receipt
   to `.flight/receipts/<id>.json` with the sha or the reason it refused, and removes the request.
4. The bird reads its receipt, then asks for review as usual.

The steward refuses requests whose paths are absolute, contain `..`, `.git` or `.flight`, or have no changes,
and requests that sit in a different bird's tree from the one they name. `.flight/` is excluded through the
shared `info/exclude`, so it never shows up as a change in any tree.

Who runs `apply`: the lead, by hand or on its turn loop, until the bridge does it on a timer. A Codex bird
spawned with `--yolo` (founder-authorised, no sandbox) can commit directly like a Claude Code bird.

## Swarm membership

hcom files a bird under the directory it was started in. A bird started in `<repo>/.worktrees/nova` must still
count as a member of the swarm whose directory is `<repo>`. `ownerCheckout(dir)` in `git/flight.mjs` maps
`<X>/.worktrees/<h>[/...]` back to `<X>`. The swarm partition (`bridge/multi-swarm.mjs`) applies the
same rule to roster directories in both passes (6b07bd5). It keeps its own copy so the bridge does not import
`git/`, and `bridge/worktree-partition.test.mjs` fails verify if the two copies ever disagree. Tagged birds keep
their tag.

## Bird names and worktree names

hcom picks a bird's name at spawn, after the working directory has been fixed, so the worktree is named from
`--name` (or `<swarm>-<4 hex>`). The spawn output prints both (`worktree.handle`, `result`), and `git status`
lists each tree with its last commit subject. Pass `--name` when you want the tree to match the bird.

## What is not automatic (yet)

- **Merging is a human or judge decision.** Nothing merges on its own. The retro bird (item 13) proposes fixes
  on its own `bird/retro-*` branch, which go through the same review and merge.
- **No remote.** Starling is local-only until the founder decides to publish; nothing here pushes.
- **Stage display.** A per-bird git badge (branch, ahead count, conflict) on the board is a Workstream B item;
  the data is `node git/flight.mjs status --json`.
