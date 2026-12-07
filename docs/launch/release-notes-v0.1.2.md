# Starling v0.1.2

Draft, written before the release was cut. The section "Not merged yet" names two changes that were not on
the main branch when this was written. At the cut, move each one that was merged into "What changed since v0.1.1" and delete the section.

Starling lets you run several coding agents on one goal, working together. We call that swarm riding. The agents
are real Claude Code and Codex sessions on your machine, logged in as you, plus Antigravity through Google's
official app. A board in your browser shows who is working, who needs help and what passed review.

This release makes the board say what is true about a swarm that has gone quiet: idle, finished, or waiting for
its lead. It also makes the ended board answer the goal before it counts anything.

## Try the demo

```bash
git clone https://github.com/crimeacs/starling.git starling
cd starling
./starling demo
```

The demo replays a scripted swarm on the board. It needs Node and git, and starts no agent sessions.

## Install

You need macOS or Linux, Node 22.13 or newer with `node:sqlite` available, Git 2.38 or newer with a configured
name and email, and a logged-in Claude Code or Codex installation. Antigravity joins only through Google's
official app.

```bash
./install.sh
./starling doctor
```

The installer no longer runs the whole test suite. It installs hcom, runs a smoke check that takes
a few seconds, then `./starling doctor`. `./install.sh --verify` runs the full suite and prints each suite as it
finishes. The [README](../../README.md#install) has the full steps and your first swarm.

## What changed since v0.1.1

A quiet swarm no longer reads "Stalled". With nobody working and nothing in flight it reads "Idle", then
"Finished?" after ten minutes with what is left, and it ends by itself after 45 quiet minutes. A new task reopens
it, and `./starling end` ends it sooner.

The ended board answers the goal first. Its first line says what was delivered, in what state and who accepted
it, read from the candidate and verdict messages and never from a count of cards. A summary a bird writes is
refused when it opens with a count or names no delivered file. See [the ended board](../end-summary.md).

When every bird has reported and the lead has not answered, the board says "Waiting for lead" where it used to
blame a bird. After ten minutes Starling tells the lead once in its inbox. A bridge started with
`STARLING_LEAD_NUDGE_RELAY=1` also writes that notice into an Antigravity lead's conversation; this is off by
default.

Help for a stuck bird is asked for in order: a free bird, then a busy one, then the lead, with one request per
stall. A bird waiting in `hcom listen N` gets its N seconds and two minutes before it reads as stuck, and a bird
in any other shell command gets twelve minutes.

`./starling up`, `spawn` and `dispatch` refuse a harness whose account is out of capacity, in one line, and
`--force` overrides. A bird that failed to start is drawn on the board and the lead is told. The card of a bird
that ran out of capacity goes back to To do and is offered to another bird, and a bird that cannot be reached is
passed over after three refusals.

A task says what a bird would otherwise have to ask. [The template](../../templates/ASSIGNMENT.md) is six
labelled lines: `Outcome:`, `Role:`, `First:`, `Ask:`, `Report as:`, `Not yours:`. `./starling dispatch --task`
prints one line of advice when `Outcome:` is missing. Every new bird gets the same working rules at launch, on
all three harnesses.

A command run in a swarm's folder, or in a folder inside it, takes that swarm without `--swarm` and says so once.
`./starling status` shows each bird's `@handle`, the name `dispatch` takes. `./starling dispatch --swarm <id>`
refuses a handle that is not one of that swarm's birds and lists them.

A hand-in invites one outside judge, once per commit, and makes no second card. An ACCEPT sends one merge
command, and none when the verdict names another commit than the card's.

For an Antigravity bird of a swarm that has its own folder, a task is delivered where it used to be refused, and
the bird is told to read that swarm's `PROJECT_ROOM.md`.

Smaller fixes: "Close tab" works on the first click, a report that says "None of the tests pass" is not read as
a pass, `./starling ams` with no arguments prints its usage (the panel is `./starling ams status`), and pushing
a release tag again replaces the hcom binaries.

The README, the Show HN draft and the X thread describe the [benchmark pilot](../benchmark-results.md) as what it
was: one run per setup, no win for the swarm, and a comparison that is not fair yet.

## Not merged yet

Board accuracy for a newcomer (NOT MERGED YET): a bird's plain report, "Done." and a sentence, keeps its card on
the board. Today only a report that opens with `DONE:` or `HANDOFF:` does.

The README and a guide for each agent (NOT MERGED YET): the README starts from the agent you already have open,
with a guide each for Claude Code, Codex, Antigravity and a terminal. A command Starling shows you runs from the
folder you are in. The installer makes three links outside its folder. The README's GIF starts where the work
starts.

## What was not verified

Starting a swarm from inside Codex and from inside Antigravity was not run in those apps, and neither was the
`/starling-swarm` command inside Claude Code. The `starling` commands those starts run were run from a shell.

The full `./install.sh --verify` has not passed in one run on the machine this release was built on. That machine
was busy with the swarms that built it, and suites with time limits failed there and passed when run alone.

Linux is untested.

## Known limits

Two swarms that use the same thread name in the same hours see each other's messages on that thread, and so each
other's work in the end summary. For a goal that names no file, Starling's own summary cannot name what was
delivered; one a bird writes can. A swarm whose lead's state cannot be read, such as an Antigravity lead with the
app closed, does not end by itself. A single shell command that runs longer than twelve minutes still reads as a
stuck bird: run it in the background and wait with `hcom listen N`.

Alpha, developed mostly on macOS. When you report a bug, include the failing command and redacted
`./starling doctor --json` output. Tests and patches are welcome. See [contributing](../../CONTRIBUTING.md) and
[private vulnerability reporting](../../SECURITY.md).
