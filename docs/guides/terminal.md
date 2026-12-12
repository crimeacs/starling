# Starling from a terminal

Starling lets you run several coding agents on one goal, working together. We call that swarm riding. This page
is for leading a swarm by hand from a shell. If you have [Claude Code](claude-code.md), [Codex](codex.md) or
[Antigravity](antigravity.md) open, let it lead: it runs these same commands for you.

The examples were run on a fresh install on 2026-12-06 with one Claude Code bird, except for the swarm
directory commands tested separately and commands marked *not run*.
The example repo is `~/code/myapp` and its swarm is `myapp`.

## Install and remove

You need macOS or Linux, Node 22.13+, git 2.38+ with `user.name` and `user.email` set, curl, and a login to
Claude Code or Codex.

```bash
git clone https://github.com/crimeacs/starling.git starling && cd starling
./install.sh
./starling doctor
```

The install took 14 seconds on a busy laptop. It downloads a verified binary of hcom, the message bus the birds
talk over, from Starling's GitHub releases for macOS or Linux on arm64 or x86_64. If none matches, it builds hcom
from source with Rust (`cargo`): about 11 minutes and 760 MB of disk. `./install.sh --verify` also runs the full
test suite (*not run* for this page; earlier runs took 12 to 16 minutes on a busy laptop and can fail a suite on
timing alone).

Outside the Starling folder the installer makes four links: `~/.local/bin/starling`, and the `starling-swarm`
skill in `~/.claude/skills` (for Claude Code), `~/.codex/skills` (for Codex) and `~/.agents/skills` (for Codex
and Antigravity). An install up
to v0.1.1 also linked `~/.gemini/config/skills`, which Antigravity does not read; the installer removes that
link if it points at this folder. `./install.sh --no-link` and
`./install.sh --no-skill` skip them. If your shell does not find `starling`, add `~/.local/bin` to your `PATH`;
the installer prints the line.

`./starling doctor` lists Node, git, hcom, each harness's login and folder trust, with the fix for anything
missing. When a harness is missing or not logged in, the install ends with a line such as "Installed. Fix the 1
problem above before up/spawn."

To remove Starling, delete the four links and the Starling folder. A swarm leaves a `PROJECT_ROOM.md` in the
repo it worked on, and a swarm started from the Starling folder itself without `--dir` creates
`~/.starling/rooms`.

## Start a swarm on your repo

```bash
cd ~/code/myapp
starling up --goal "Dark mode toggle, persisted, tested"
```

`up` takes the folder you are in, names the swarm after it and says so:

```
Starling selected the current directory ~/code/myapp for swarm "myapp". Room: ~/code/myapp/PROJECT_ROOM.md
Launching 1 Claude Code worker(s) [swarm=myapp, model=claude-opus-5-5, effort=medium]...
```

It starts the board on `http://127.0.0.1:4399` and sizes the available Claude Code and Codex workers from the
parallel work in the goal. The example output above was recorded before automatic sizing, with Codex out of capacity.
`--codex 0` or `--claude 0` leaves a harness out. The bird was listening 20 seconds later. `--goal` is what
"finished" means, and the board shows it at the top.

Three things to know before you run it:

- `up` writes `PROJECT_ROOM.md` into your repo, and the birds edit your working tree on the branch you are on.
  Commit or stash first if that matters.
- To choose the swarm's name, name the folder too: `starling up --swarm darkmode --dir . --goal "..."`.
  That form writes no `PROJECT_ROOM.md`. `--swarm` without `--dir` puts a new swarm on the Starling folder, not
  on yours.
- A later command run in the swarm's folder, or in a folder inside it, takes that swarm and says so once:
  `Swarm "myapp": taken from the folder ~/code/myapp. Pass --swarm <id> for another.` From any other folder,
  pass `--swarm myapp`.

With the Antigravity app open, `up` also starts one Antigravity peer, a new conversation in your app. Only the
first `up` after a fresh install does not, because the board has not found the app yet; every later one does,
for a new swarm too, unless the swarm already has one. It says so before it opens one. `--antigravity 0` starts
without it.

## Give it work

A bird's handle is the name under it on the board, and the first word of its line in
`starling status --swarm myapp`.

```bash
starling dispatch @soda --thread toggle --task "Toggle component" --wait --timeout 600 -- \
  "Outcome: the toggle component and its test, with npm test passing. Report as: open with DONE: and give the test result."
```

A task says what is true when it is done and how to report, as labelled lines
([the template](../../templates/ASSIGNMENT.md)). Without an `Outcome:` line, `dispatch` prints one line of advice.

Run in the swarm's folder, or with `--swarm myapp`, `dispatch` checks that `@soda` is one of that swarm's birds;
for any other name it sends nothing and lists the birds (*not run*). `--wait` holds until the bird replies and
prints the reply as JSON. Two toy tasks came back in 66 and 35 seconds.

The task becomes a card in To do, and a report moves it to Review.

### Start review alongside implementation

Give a builder and an independent reviewer the same source requirements. The reviewer can prepare checks while the builder works. Here both receive one request with different roles.

```bash
starling dispatch @soda @fern --thread export --spec requirements.md --budget 240 -- \
  "Outcome: existing imports still work with the new export. Role: @soda owns the exporter. @fern is the read-only reviewer. First: @fern derive expectations from the spec and try unchanged consumers. Report the smallest failure immediately. Retest the final version."
```

- `--spec` includes the file contents in the message and its SHA-256 in the receipt. Use a shareable UTF-8 file up to 24,000 bytes. Everyone on the request and readers of its journal can see it.
- `--budget` gives everyone the same UTC deadline. For 240 seconds, aim for a runnable build at 168 seconds and stop edits at 216 seconds. Reserve the last 24 seconds for final checks. These are coordination targets. The command never kills a worker. Use the receipt's `clock.deadline` as the budget for a later dispatch to keep the original finish time. `--timeout` still controls how long `--wait` waits for a reply.
- `--local` uses the local hcom mailbox directly when the bridge is unreachable from a worker. It keeps the swarm membership, sender and capacity checks. A receipt confirms a send. Verify a worker's participation from its reply. After an uncertain delivery, check the thread before resending.

For a combined delivery, explicitly assign one integrator using `Role: integrator`. Keep implementation requests on the same thread and name each builder with `Role: builder`. Starling excludes these contributors when selecting an independent reviewer. A cross-check of one slice still leaves the combined delivery to verify.

### Check combinations of inputs

```bash
starling cases '{"count":[0,1,2],"input":["plain","tagged"],"mode":["old","new"],"json":[false,true]}'
```

The JSON result contains the full combination count and a smaller set of inputs when possible. Every pair of values from different dimensions appears in at least one row. Supply 1–12 independent dimensions with 1–16 distinct scalar values each. The generator is deterministic and runs offline. Write assertions from the specification and run them through the public entry point. Add explicit cases for interactions that require three or more values together. If some combinations are invalid, check the expected errors or split the input domains before generating cases.

### Recover a stalled repair

In the Starling checkout, try the [example recovery plan](../../templates/recovery/plan.json) without calling a model.

```bash
./starling recover templates/recovery/plan.json --check
```

Remove `--check` to request repairs. Starling keeps each verified improvement and switches between Codex and Claude when progress stalls. Review the copy in `best/` before applying it. See [recovery plans and verifier safety](../recovery.md).

### Queue work

To queue work for whichever bird is free:

```bash
starling work add --swarm myapp -- "Persist the toggle in localStorage. Check: npm test passes."
starling work list --swarm myapp
```

`work add` was run with no bird in the swarm; a bird picking the item up was *not run*.

## Watch

```bash
starling board --swarm myapp        # opens http://127.0.0.1:4399/?swarm=myapp
starling board --swarm myapp --url  # prints the address instead
starling status --swarm myapp
```

Set `STARLING_PORT` to move the board. Over SSH, forward the port (`ssh -L 4399:127.0.0.1:4399 host`) and open
it locally.

### Find another swarm

`starling status` gives you a direct link to the current swarm and a short list of other live swarms.
To see every swarm, including archived tabs, use the directory from any folder.

```bash
starling status --all
starling status --find "dark mode"
starling status --find stalled --json
```

Swarms needing attention come first, followed by working and idle swarms. Ended swarms appear last, most
recent first. **Finished** means the end summary records success. **Ended** alone means the swarm stopped.
Open a row's link to see that board, or use its ID with `starling status --swarm myapp`.

On the board, press **⌘K** or **Ctrl+K** to find a swarm by name, goal, lead or delivered file.
Use **Needs attention** to see stalled birds, unanswered reports and pending decisions across tabs.
Arrow keys move through the results. Enter opens the selected board. An archived result opens in this
browser tab without changing anyone's tab list. Choose **Restore** to put it back on the shared strip.

`--find` searches IDs, names, goal headlines, lead handles and states. It matches every word in any order,
ignoring case. Try `starling status -f "@tern live"` to find a lead's live swarms. The short forms are
`-a` for `--all` and `-f` for `--find`. Add `--json` for the matching rows in `swarms`. With the bridge offline,
you can still search local swarm names and open their saved status from the terminal.

## Add or stop a bird

```bash
starling spawn claude --swarm myapp --name finch
starling stop @finch --swarm myapp
```

The new bird was listening 13 seconds later. `starling spawn codex --swarm myapp --worktree` gives a bird its own
branch, so its change can be judged and merged as one commit (*not run*; see [Git flight](../git-flight.md)).

## Answer the rider's cards

When a bird needs a person it raises a Rider card with `starling ask --human --swarm myapp -- "<question>"`. The
card is on the board, and in `status`:

```
Rider alerts (1):
  ! @operator · #work-3eb72468 · Should subtract accept strings?
```

Answer the bird with a `dispatch` on that thread, then close the card:

```bash
starling work list --swarm myapp                 # the card's id
starling work done 3eb72468-c084-42e6-8050-98524b0aec5a --swarm myapp
```

The board's Help Board panel has a **Resolve & close** button for the same thing (*not run*).

## End, and read the end card

```bash
starling end --swarm myapp --reason "done"
starling summary --swarm myapp
```

The end card has four lines: the conclusion, what it means, why it holds and what to do next. It is written from
the board unless a bird of the swarm writes it ([End summary](../end-summary.md)). The board shows it in place of
the columns.

Ending a swarm stops no process. Stop each bird with `starling stop`, and the board with `starling down`.

The end card also gives the cost. The run above, two toy tasks by one bird, read "2 min worked · 625k tokens".

## Other commands

`starling --help` lists every command with a usage line. `ams`, `git`, `swarm` and `work` have actions of their
own: `starling git --help` lists them, and `starling git merge --help` shows one. A usage line shows the common
flags, not every flag. `starling verify` runs Starling's own test suite (*not run* for this page).

## Troubleshooting

`No bird could start`, followed by the reason for each harness: Claude Code is not installed, or Codex is not
logged in. `starling doctor` gives the fix for each.

`Not launched: a new Claude Code bird would stop at the "trust this folder" question`: Claude Code asks once per
folder before it lets that folder's settings and hooks run, and a headless bird cannot answer. Run `claude` in
the folder once and choose yes, or add `--trust` to the same command to record trust for that folder only.

`No active agent for @copper`: `copper` is the colour of the bird in `status`, not its handle. The error lists
the handles that exist.
