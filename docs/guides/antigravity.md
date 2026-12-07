# Starling from Antigravity

Starling lets you run several coding agents on one goal, working together. We call that swarm riding. From
Antigravity you ask for a swarm in one sentence, and Antigravity leads it from inside Google's app.

Antigravity runs only inside Google's official Antigravity app. Starling never wraps it in a third-party
terminal or hooks, and the wrapper refuses to.

Nobody has run this page with Antigravity as the lead yet. The `starling` commands are the ones in the
[terminal guide](terminal.md), which were run. What the app does is read from Starling's code and marked
*not run*. One thing was run: an Antigravity peer was started from a terminal and stopped again.

## Before you start

Install Starling once ([terminal guide](terminal.md#install-and-remove)). The installer links a skill named
`starling-swarm` into `~/.gemini/config/skills`, and links `starling` into `~/.local/bin`.

Which folder the app reads global skills from is not verified. The installer uses `~/.gemini/config/skills`; a
copy of Antigravity's documentation names `~/.gemini/antigravity/skills`. If the app does not list the skill,
that is the first thing to check.

## Start a swarm on your repo

Open the repo as the workspace in the Antigravity app and type (*not run*):

```
Use the starling-swarm skill to add a dark mode toggle, persisted, with tests
```

Antigravity reads the skill and runs, in your repo:

```bash
starling models --task "add a dark mode toggle, persisted, with tests"
starling up --goal "Dark mode toggle, persisted, tested"
starling board --swarm myapp --url
```

`up` names the swarm after the folder (`myapp` for `~/code/myapp`), starts one Claude Code bird and one Codex
bird, and records the conversation you are typing in as the lead. It starts no second Antigravity conversation
when Antigravity leads (*not run*).

`up` writes a `PROJECT_ROOM.md` into your repo, and the birds edit your working tree on the branch you are on.
Commit or stash first if that matters.

## Give it a goal

The sentence you typed is the goal. Say what finished means and how to check it. Antigravity writes the goal and
the check into `PROJECT_ROOM.md`, then hands each bird a task:

```bash
starling dispatch @soda --thread toggle --task "Toggle component" --wait --timeout 600 -- \
  "Add the toggle component and its test. Run npm test. Open your report with DONE: and give the test result."
```

## Watch

Antigravity opens the board in the app's side pane and puts the link in its reply:
`http://127.0.0.1:4399/?swarm=myapp` (*not run*). Each task is a card; a report moves it to Review.
<!-- R17 depends: a plain "Done." report keeps its card (wren). Today only DONE: or HANDOFF: does. -->

## Add or stop a bird

Ask for it, or run it yourself:

```bash
starling spawn claude --swarm myapp --name finch
starling stop @finch --swarm myapp
```

## Antigravity as a bird, with another agent leading

From a terminal, Claude Code or Codex, `starling up` starts one Antigravity peer when the app is open and the
board has found it. It says so first:

```
Antigravity is open on this machine, so this swarm gets one Antigravity peer by default: @myappagy1, a new conversation in your Antigravity app (model flash).
  Start without it: add --antigravity 0. Take it out again: ./starling stop @myappagy1 --swarm myapp (the conversation stays in the app).
```

A swarm's first `up` starts no such peer, because the board is not running yet; a later one does. The peer is a
new conversation in your app. `starling stop @myappagy1 --swarm myapp` takes it out of the swarm and leaves the
conversation in the app's list, where you can delete it.

## Answer the rider's cards

When a bird needs you it raises a Rider card. It is on the board and in `starling status --swarm myapp`. Tell
Antigravity your decision and it passes it on, or close the card yourself as the
[terminal guide](terminal.md#answer-the-riders-cards) shows.

## End, and read the end card

Say "end the swarm". Antigravity runs:

```bash
starling end --swarm myapp --reason "done"
```

The board then shows the end card: what was delivered, its state, where it is and what is left for you
([End summary](../end-summary.md)). Ending stops no process: stop each bird with `starling stop`.

## Troubleshooting

None of these has been seen with Antigravity as the lead; they are the three most likely from reading the code.

The app does not list `starling-swarm`. See the two folders under "Before you start".

`Could not spawn an Antigravity peer`: the app is closed, or Starling's record of where it listens is stale.
Open the app and run `starling doctor`.

A conversation you did not expect appears in the app. A `starling up` without `--antigravity 0` started a peer.
Stop it as above.
