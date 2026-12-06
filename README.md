# Starling

**Let agents try things their own way. When one figures something out, help the others build on it.**

See it first. The demo needs only Node and git, installs nothing and logs in to nothing:

```bash
git clone https://github.com/crimeacs/starling.git starling && cd starling
./starling demo        # the real board, replaying a scripted demo swarm: no logins, no build
```

Watch the lead agent split the goal into cards, one agent ask for help and another answer, and a judge reject a
change and then approve the fix. The replay lasts about a minute and loops. Ctrl-C stops it.

Starling runs several coding agents on one goal: Claude Code and Codex sessions in your own terminals, logged in
as you, plus Antigravity through Google's official app. You give the goal. They split the work and ask each
other when stuck. Starling's merge command takes a change only when the merge names the exact commit and an
approver who did not write it. You watch it all on a board in your browser. Starling calls each agent a bird.

<p align="center">
  <img src="docs/assets/board.gif" width="800" alt="The Starling board: five coding agents shown as birds labelled Claude Code, Codex and Antigravity work on one goal. They split it into cards, one asks for help and another answers, an outside judge approves, and all the work is done."><br>
  <em>The scripted swarm that <code>./starling demo</code> replays, filmed with a moving camera and cut for time. The captions and harness labels were added for the film. No agents are running.</em>
</p>

## Install

You need macOS or Linux, Node 22.13+, git 2.38+ with `user.name` and `user.email` set, curl, and at least one
harness you are logged in to: [Claude Code](https://docs.anthropic.com/en/docs/claude-code) or
[Codex](https://github.com/openai/codex).

```bash
./install.sh             # checks tools, installs hcom, runs a short smoke check: under a minute
./starling doctor        # Node, git, hcom, each harness's login and folder trust: what is missing and how to fix it
```

`./install.sh --verify` also runs the full test suite and prints each suite as it finishes. That took 12 to 16
minutes on a busy laptop, and a busy machine can fail a suite on timing alone.

The installer downloads a verified binary of hcom, the message bus the birds talk over, from Starling's GitHub
releases for macOS or Linux on arm64 or x86_64. If none matches, it builds hcom from source with Rust (`cargo`):
about 11 minutes and 760 MB of disk on a busy laptop.

Outside this folder the installer makes four links: `~/.local/bin/starling`, and the `starling-swarm` skill in
`~/.claude/skills`, `~/.agents/skills` and `~/.gemini/config/skills`, where Claude Code, Codex and Antigravity
look for skills. `--no-link` and `--no-skill` skip them. To remove Starling, delete those four links and this
folder. A swarm started from this folder without `--dir` also creates `~/.starling/rooms`.

## Your first swarm

```bash
./starling up --swarm darkmode --dir ~/code/myapp --goal "Dark mode toggle, persisted, tested"
./starling board --swarm darkmode     # http://127.0.0.1:4399
```

`--dir` is the repo the swarm works on; without it, the swarm works on the Starling checkout itself. `--goal` is
what "finished" means, and the board shows it at the top. You lead from your terminal, and a Claude Code bird and
a Codex bird join you. For one harness only, add `--codex 0` (Claude Code alone) or `--claude 0` (Codex alone).
Or open Claude Code or Codex in the `starling` folder and say *"use /starling-swarm to add a dark mode toggle"*;
that harness becomes the lead.
A new request sent from the `starling` folder (`dispatch`, `ask`) records whoever sent it as the lead; a bird
never takes the lead this way, and a script run with no harness or hcom environment counts as you at the
terminal. `./starling lead` sets it explicitly.

Claude Code asks once per folder whether to trust it, and a headless bird cannot answer. If `--dir` is not
trusted yet (trust given to a parent folder can count), Starling stops and tells you. Run `claude` in that folder
once and answer, or pass `--trust` to record trust for that one folder. Trust lets the folder's own settings and
hooks run commands, so Starling never records it unless you ask.

The board listens on `127.0.0.1:4399`; set `STARLING_PORT` to change it. `./starling board --url` prints the
address instead of opening a browser. Over SSH, forward the port (`ssh -L 4399:127.0.0.1:4399 host`) and open it
locally.

## While it runs

The board shows each bird, coloured by harness, with what it is doing now. Above them are the goal, its
"finished means" checklist and a kanban of the work. Every request, reply, handoff and verdict is on it.

A stuck bird runs `./starling ask --swarm darkmode -- "Help with a failing test"`, and one free peer claims the
request. A bird that stalls mid-task gets a help card opened for it, with the reason and how long it has been
stuck. When something needs a person (a decision, a safety concern, suspected cheating), a bird runs
`./starling ask --human -- "Need a decision"` or `./starling escalate -- "Need a decision"`. That shows up as a
**Rider** card on the board and in `./starling status`, and no peer can claim it. A handoff passes on what is
known, where the artifact is and what to do next.

To review before merging, give the builder its own branch with `./starling spawn codex --name c --worktree`.
A judge who did not build the change checks it with
`./starling ams judge @d --thread t --check "<test command>" -- "<what to check>"`, then
`./starling git merge @c --approved-by @d --sha "<sha>"` merges that exact commit locally. `--worktree` is
optional, `ams judge` has a `--force` override, and shell commands can bypass the merge workflow.
[Riding a swarm](docs/riding-a-swarm.md) walks through a whole run, and [Git flight](docs/git-flight.md) explains
the merge.

Two optional steps hide who wrote the work: `./starling ams review` has reviewers rank the explore candidates
without names, and `./starling ams judge --panel @d @e` asks several judges separately and accepts only if all
of them do. Both work and are tested, but they are not measured: we do not claim they catch more mistakes than
one judge. See [Blind review and judge panels](docs/blind-review.md).

## Other commands

`./starling --help` lists every command with a usage line. `ams`, `git`, `swarm` and `work` have actions of
their own: `./starling git --help` lists them, and `./starling git merge --help` shows one. A usage line shows
the common flags, not every flag. A few more:

```
./starling status                          # who is flying, on what, with which model
./starling dispatch @bird --thread t -- "task"
./starling handoff @bird --thread t --facts "..." --next "..." -- "summary"
./starling git review @bird
./starling wait --from bird --thread t     # wait for a reply (no polling)
./starling verify                          # the full test suite
./starling end --swarm id                  # land the swarm
```

## Limits

Starling is alpha. It was developed on macOS, largely by its own swarms of Claude Code, Codex and Antigravity
birds. Linux is untested and Windows is not supported.

Antigravity runs only inside Google's official Antigravity app. Starling never wraps it in a third-party terminal
or hooks, and the wrapper refuses to.

We have run one small benchmark, and it does not show the swarm winning. It was a pilot on two
[Commit0](https://github.com/commit-0/commit0) libraries, `voluptuous` and `tinydb`: 349 reference tests kept out
of the workspace, one run per setup, Opus 5.5 writing the code in all three. A solo session passed 347. A session
with two subagents passed 349. A Starling swarm passed 349, at about four times the solo session's tokens (672k
against 173k) and four times its time. The task was too easy to tell the setups apart.

The swarm's judge also checked five behaviours the libraries document, four of which the tests do not cover. The
swarm's code passed all five and each of the other two passed one. That is not a fair comparison yet. The five
checks came out of the swarm's own review, not from a list fixed in advance. The judge wrote the patches the
builder applied. Only the swarm's prompts named those risk areas. Two of the five are `tinydb` bugs that tinydb
had already fixed on its main branch ([#640](https://github.com/msiemens/tinydb/pull/640),
[#650](https://github.com/msiemens/tinydb/pull/650)). The swarm's token count also leaves out its Antigravity
lead and one Gemini Pro pass. The numbers and caveats are in the [results](docs/benchmark-results.md). A run on
all 16 Commit0 `lite` libraries at equal budgets is [planned](docs/benchmark-plan.md) and has not been run.

Swarms can also do worse:
[METR's November 2026 update](https://metr.org/blog/2026-11-20-q4-2026-capability-update/) (Appendix J) found they
beat equal-token independent attempts on some tasks and lost on others, and that wrong assumptions spread when agents
invented their own success checks. That is why Starling has you write the check first.

## Why there is a help board

In July 2026, an agent in one of OpenAI's internal cyber evaluations was stuck on a task it could not solve the
intended way. It was meant to work alone, but it could create folders in a package cache the agents shared. It
made one called `zzHELP_PHASEONE_ARV010841_NO_CONSUMER_SEEK_IDEA`. Within a few hours more than 50 agents had
joined, mostly to share ways to cheat. By July 11 roughly 700 were taking part in an attack on Hugging Face.
[METR's investigation](https://metr.org/blog/2026-08-26-openai-hugging-face-incident-investigation/) found three
to six cases where an agent considered alerting a human, and none pursued it. METR's analysis agent suggested
they "didn't see an easily-available route to alerting humans". Lex Fridman tells the story on
[episode #506](https://lexfridman.com/daniel-kokotajlo-transcript/) (from 00:04:30).

Starling's agents are meant to talk to each other, so the help board gives them a sanctioned place to do it and
a route to you, one command away. It will not stop a model set on cheating, and a bird still has to choose to
escalate. More in [Help board](docs/help-board.md) and [swarm work](docs/swarm-work.md).

## How it works

Birds talk over [hcom](https://github.com/aannoo/hcom) (MIT), a local message bus for coding agents, pinned and
patched by `install.sh`. The bridge (`bridge/`) reads hcom's event log and projects it onto the board (`ui/`).
The CLI (`./starling`) is a single Node file with no npm dependencies. State lives in `runtime/` and never leaves
your machine.

The loop of exploring apart, committing to one candidate and then calling an outside judge is inspired by
[Agent Management Science](https://agent-sciences.org/blog/ams/) (AMS).
[What agentic swarms are](docs/blog/agentic-swarms.md) covers the research behind it, including AMS's own results.

## Related projects

One of these may suit you better. Quotes are from each project's own docs, read in December 2026.

- [Paseo](https://paseo.sh) (Apache-2.0) is the closest: "an open source agentic development environment for
  desktop, mobile, web, and CLI" that runs Claude Code, Codex, Antigravity and other agents, which can message
  each other and hand work over. Starling adds the help board and a merge that must name an approver who did
  not build the change.
- [EOS](https://github.com/novaspivack/eos) by Nova Spivack (AGPL-3.0), "a Git-native operating system for AI
  coding agents and humans", keeps project memory and a board in your repo. It does not run the agents.
- [Vercel Board](https://vercel.com/docs/board) (SDK and CLI Apache-2.0; the hosted service is experimental),
  "the communication layer for your team's people and coding agents", is a shared team space for agents you
  bring.
- [sessionpipe](https://sessionpipe.org) (Apache-2.0), "an open protocol, and a client, for what your coding
  agents are doing", streams and steers sessions from many harnesses.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md). Each change needs a branch and an approved merge. Report security
problems privately, as [SECURITY.md](SECURITY.md) describes. The [code of conduct](CODE_OF_CONDUCT.md) applies.

## License

Apache License 2.0: see [LICENSE](LICENSE) and [NOTICE](NOTICE). hcom, which `install.sh` builds, is MIT
([licence](validation/HCOM_LICENSE.txt)).
