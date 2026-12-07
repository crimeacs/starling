# Starling from Codex

Starling lets you run several coding agents on one goal, working together. We call that swarm riding. From Codex
you ask for a swarm in one sentence, and Codex leads it.

Nobody has run this page inside Codex yet: the Codex account on the machine it was written on was out of
capacity. The `starling` commands are the ones in the [terminal guide](terminal.md), which were run. What Codex
itself does is read from Starling's code and from Codex's source, and is marked *not run*.

## Before you start

Install Starling once ([terminal guide](terminal.md#install-and-remove)). The installer links a skill named
`starling-swarm` into `~/.agents/skills`, the folder Codex reads a user's skills from, and links `starling` into
`~/.local/bin`. From the repo you want to work on:

```bash
starling doctor
ls ~/.agents/skills/starling-swarm
```

In Codex, `/skills` lists the skills it found (*not run*).

## Start a swarm on your repo

Open Codex in the repo and type (*not run*):

```
Use the starling-swarm skill to add a dark mode toggle, persisted, with tests
```

Codex reads the skill and runs, in your repo:

```bash
starling models --task "add a dark mode toggle, persisted, with tests"
starling up --goal "Dark mode toggle, persisted, tested" --antigravity 0
starling board --swarm myapp
starling status --swarm myapp --json
```

`up` names the swarm after the folder (`myapp` for `~/code/myapp`), starts one Claude Code bird and one Codex
bird, and records Codex as the lead under the name `codexlead` (*not run*).

`up` writes a `PROJECT_ROOM.md` into your repo, and the birds edit your working tree on the branch you are on.
Commit or stash first if that matters.

## Give it a goal

The sentence you typed is the goal. Say what finished means and how to check it. Codex writes the goal and the
check into `PROJECT_ROOM.md`, then hands each bird a task:

```bash
starling dispatch @soda --thread toggle --task "Toggle component" --wait --timeout 600 -- \
  "Add the toggle component and its test. Run npm test. Open your report with DONE: and give the test result."
```

## Watch

The board is at `http://127.0.0.1:4399/?swarm=myapp`. Codex opens it in its built-in browser when it has one,
and in your default browser otherwise (*not run*). Each task is a card; a report moves it to Review.
<!-- R17 depends: a plain "Done." report keeps its card (wren). Today only DONE: or HANDOFF: does. -->

## Add or stop a bird

Ask for it, or run it yourself:

```bash
starling spawn claude --swarm myapp --name finch
starling stop @finch --swarm myapp
```

## Answer the rider's cards

When a bird needs you it raises a Rider card. It is on the board and in `starling status --swarm myapp`. Tell
Codex your decision and it passes it on, or close the card yourself as the
[terminal guide](terminal.md#answer-the-riders-cards) shows.

## End, and read the end card

Say "end the swarm". Codex runs:

```bash
starling end --swarm myapp --reason "done"
```

The board then shows the end card: what was delivered, its state, where it is and what is left for you
([End summary](../end-summary.md)). Ending stops no process: stop each bird with `starling stop`.

## Troubleshooting

None of these has been seen; they are the three most likely from reading the code.

Codex's sandbox refuses `starling up`. Starling keeps its state in the Starling folder, outside your repo, and
talks to the board on `127.0.0.1:4399`. A Codex session that may write only inside the workspace has to be
allowed to run `starling`.

Codex is out of capacity. `starling status` ends with a `Capacity:` line that says until when, and `up` leaves
the Codex bird out with a line saying so. The swarm runs on Claude Code birds until then.

`/skills` does not list `starling-swarm`. The link is missing: run `./install.sh` again in the Starling folder.
