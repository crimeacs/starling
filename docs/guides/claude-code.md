# Starling from Claude Code

Starling lets you run several coding agents on one goal, working together. We call that swarm riding. From
Claude Code you ask for a swarm in one line, and Claude Code leads it: it starts the birds, hands out the work
and reads their reports.

What was run for this page, on 2026-12-06: the install, and every `starling` command below, from a shell that
Claude Code's own shell tool would give it, with one real Claude Code bird. A Claude Code session read the skill
and listed the commands it would run; they are the ones below. Nobody has yet watched a Claude Code session lead
a whole swarm from the slash command, so the steps inside Claude Code are marked *not run*.

## Before you start

Install Starling once ([terminal guide](terminal.md#install-and-remove)). The installer links a skill named
`starling-swarm` into `~/.claude/skills`, which is what gives Claude Code the `/starling-swarm` command, and
links `starling` into `~/.local/bin`. Check both from the repo you want to work on:

```bash
starling doctor
ls ~/.claude/skills/starling-swarm
```

You have already told Claude Code that it may trust this repo, the first time you opened it there. The birds
need the same answer, and they get it from yours.

The birds are Claude Code and Codex sessions, whichever agent leads. At least one of the two must be installed
and logged in on this machine; `starling doctor` shows both.

## Start a swarm on your repo

Open Claude Code in the repo and type (*not run*):

```
/starling-swarm add a dark mode toggle, persisted, with tests
```

Claude Code reads the skill and runs, in your repo:

```bash
starling models --task "add a dark mode toggle, persisted, with tests"
starling up --goal "Dark mode toggle, persisted, tested" --antigravity 0
starling board --swarm myapp
starling status --swarm myapp --json
```

It asks before it runs a command it has not run before; allow the `starling` ones. `up` names the swarm after
the folder (`myapp` for `~/code/myapp`), starts one Claude Code bird and one Codex bird, and records Claude Code
as the lead under the name `claudelead`. The board says "Lead and integrator @claudelead" at the top.

`up` writes a `PROJECT_ROOM.md` into your repo, and the birds edit your working tree on the branch you are on.
Commit or stash first if that matters.

## Give it a goal

The sentence after `/starling-swarm` is the goal. Say what finished means and how to check it: "dark mode
toggle, persisted across reloads, `npm test` passes" gives the lead something to hold the birds to. Claude Code
writes the goal and the check into `PROJECT_ROOM.md`, then hands each bird a task.

`@soda` stands for a bird's handle: the name under the bird on the board. Without the board,
`starling status --swarm myapp --json` gives it: the part after `/` in each `agents[].id`
(`starling-myapp/lilo` is `@lilo`). Plain `status` shows the harness and a colour word, which is not a handle.
Look the handle up before the first task.
<!-- R17 depends: when status prints the handle (dipper), say so here in place of the --json line. -->

```bash
starling dispatch @soda --thread toggle --task "Toggle component" --wait --timeout 600 -- \
  "Outcome: the toggle component and its test, with npm test passing. Report as: open with DONE: and give the test result."
```

A task says what is true when it is done and how to report, as labelled lines
([the template](../../templates/ASSIGNMENT.md)). Without an `Outcome:` line, `dispatch` prints one line of advice.

The reply came back to `claudelead` through `--wait` in 35 seconds for a toy task.

## Watch

The board is at `http://127.0.0.1:4399/?swarm=myapp`. Claude Code opens it in Chrome when its Chrome tool is
connected, and in your default browser otherwise (*not run*). Each task is a card; a report moves it to Review.
<!-- R17 depends: a plain "Done." report keeps its card (wren). Today only DONE: or HANDOFF: does. -->

Claude Code waits for the birds with `starling wait`. When its turn ends the birds keep working, and their
reports wait for it: say "check the swarm" to pick them up (*not run*).

## Add or stop a bird

Ask for it: "add another Claude Code bird", "stop finch". The commands it runs are these, and you can run them
yourself:

```bash
starling spawn claude --swarm myapp --name finch
starling stop @finch --swarm myapp
```

## Answer the rider's cards

When a bird needs you it raises a Rider card. It is on the board and in `starling status --swarm myapp`. Tell
Claude Code your decision in the chat and it passes it on, or close the card yourself as the
[terminal guide](terminal.md#answer-the-riders-cards) shows.

## End, and read the end card

Say "end the swarm". Claude Code runs:

```bash
starling end --swarm myapp --reason "done"
```

The board then shows the end card: what was delivered, its state, where it is and what is left for you. It is
written from the cards unless the lead or a bird writes it, which `starling summary --swarm myapp --template`
starts (*not run*; see [End summary](../end-summary.md)). Ending stops no process: ask Claude Code to stop the
birds, or run `starling stop` for each.

## Troubleshooting

Claude Code cannot find `starling`, or looks for a Starling folder. The skill tells it to run `starling` from
your repo. If the shell does not find it, add `~/.local/bin` to your `PATH` and start Claude Code again.

`/starling-swarm` is not in the list. The link is missing: run `./install.sh` again in the Starling folder. If
you set `CLAUDE_CONFIG_DIR`, the installer links the skill there.

The work is done and the board is empty. A bird that reports in plain words loses its card today. Ask for
reports that open with `DONE:`, as the dispatch above does.
<!-- R17 depends: remove this entry once a plain "Done." report keeps its card (wren). -->
