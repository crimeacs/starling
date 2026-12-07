# Starling from Antigravity

Starling lets you run several coding agents on one goal, working together. We call that swarm riding. From
Antigravity you ask for a swarm in one sentence, and Antigravity leads it from inside Google's app.

Antigravity runs only inside Google's official Antigravity app. Starling never wraps it in a third-party
terminal or hooks, and the wrapper refuses to.

Nobody has led a swarm from Antigravity with this page yet. The `starling` commands are the ones in the
[terminal guide](terminal.md), which were run. An Antigravity session read this page and checked what it could
without starting a swarm: where the app finds the skill, the wording of the prompt, and how Starling recognises
the conversation that leads. The rest is written from reading Starling's code, not from a run, and is marked *not run*. An Antigravity peer was
also started from a terminal and stopped again.

## Before you start

Install Starling once ([terminal guide](terminal.md#install-and-remove)). The installer links a skill named
`starling-swarm` into `~/.agents/skills`, where Antigravity finds it, and links `starling` into `~/.local/bin`:

```bash
starling doctor
ls ~/.agents/skills/starling-swarm
```

The birds are Claude Code and Codex sessions, whichever agent leads. At least one of the two must be installed
and logged in on this machine; `starling doctor` shows both.

Claude Code asks once per folder whether to trust it, and a headless bird cannot answer. If you have never
opened this repo in Claude Code, run `claude` there once and say yes, or tell Antigravity to add `--trust` to
`starling up`. Until then no Claude Code bird starts, and if Codex is missing or out of capacity the swarm has
no birds at all.

## Start a swarm on your repo

Open your repo in Antigravity and type:

```
Use the starling-swarm skill to add a dark mode toggle, persisted, with tests
```

Antigravity has no slash command for a skill; the sentence names it. Antigravity reads the skill and runs, in
your repo (*not run*):

```bash
starling models --task "add a dark mode toggle, persisted, with tests"
starling up --goal "Dark mode toggle, persisted, tested"
starling board --swarm myapp --url
```

`up` names the swarm after the folder (`myapp` for `~/code/myapp`), starts one Claude Code bird and one Codex
bird, and records the conversation you are typing in as the lead. It starts no second Antigravity conversation
when Antigravity leads: the app sets `ANTIGRAVITY_CONVERSATION_ID` in the session, and `up` reads it (*not run*).

`up` writes a `PROJECT_ROOM.md` into your repo, and the birds edit your working tree on the branch you are on.
Commit or stash first if that matters.

## Give it a goal

The sentence you typed is the goal. Say what finished means and how to check it. Antigravity writes the goal and
the check into `PROJECT_ROOM.md`, then hands each bird a task.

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

The first `up` after a fresh install starts no such peer, because the board has not found the app yet. Every
later `up` does, for a new swarm too, unless Antigravity leads or the swarm already has one. The peer is a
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

The app does not find `starling-swarm`. Check `ls ~/.agents/skills/starling-swarm`; if it is missing, run
`./install.sh` again in the Starling folder.

`Could not spawn an Antigravity peer`: the app is closed, or the board has not found it yet. Open the app and
run `starling up` again. `starling doctor` checks only that Antigravity's `agentapi` is installed.

A conversation you did not expect appears in the app. A `starling up` without `--antigravity 0` started a peer.
Stop it as above.
