# Starling

**Let agents try things their own way. When one figures something out, help the others build on it.**

Starling lets you run several coding agents on one goal, working together. We call that swarm riding. The agents
are real Claude Code and Codex sessions on your machine, logged in as you, plus Antigravity through Google's
official app. You give the goal from the agent you already have open and watch the work on a board in your
browser. Starling calls each agent a bird.

<p align="center">
  <img src="docs/assets/board.gif" width="800" alt="The Starling board: five coding agents shown as birds labelled Claude Code, Codex and Antigravity work on one goal. They split it into cards, one asks for help and another answers, an outside judge approves, and all the work is done."><br>
  <em>The scripted swarm that <code>./starling demo</code> replays, filmed with a moving camera and cut for time. The captions and harness labels were added for the film. No agents are running.</em>
</p>

## See it

The demo needs only Node and git, installs nothing and logs in to nothing:

```bash
git clone https://github.com/crimeacs/starling.git starling && cd starling
./starling demo        # replays a scripted swarm on the real board
```

The replay lasts about a minute and loops. Ctrl-C stops it.

## Install

You need macOS or Linux, Node 22.13+, git 2.38+ with `user.name` and `user.email` set, curl, and at least one
harness you are logged in to: [Claude Code](https://docs.anthropic.com/en/docs/claude-code) or
[Codex](https://github.com/openai/codex).

```bash
./install.sh             # installs hcom, runs a smoke check: under a minute
./starling doctor        # what is missing and how to fix it
```

The installer downloads a verified binary of hcom, or builds it with Rust when no binary fits your machine
(about 11 minutes). Outside this folder it makes four links:
`~/.local/bin/starling`, and the `starling-swarm` skill in `~/.claude/skills`, `~/.agents/skills` and
`~/.gemini/config/skills`. `--no-link` and `--no-skill` skip them. [To remove Starling](docs/guides/terminal.md#install-and-remove),
delete those links and this folder. If your shell does not find `starling`, add `~/.local/bin` to your `PATH`.

## Start from your agent

Open your agent in the repo you want changed and ask for a swarm. That agent
becomes the lead: it starts the swarm for that folder, opens the board, splits the goal into cards and hands
them to the birds. Guides: [Claude Code](docs/guides/claude-code.md), [Codex](docs/guides/codex.md),
[Antigravity](docs/guides/antigravity.md), [terminal](docs/guides/terminal.md). Only the terminal path has been
run end to end; each guide says which steps were run.

### Claude Code

```
/starling-swarm add a dark mode toggle, persisted, with tests
```

### Codex

```
Use the starling-swarm skill to add a dark mode toggle, persisted, with tests
```

`/skills` lists the skill.

### Antigravity

Open your repo in Google's Antigravity app and type:

```
Use the starling-swarm skill to add a dark mode toggle, persisted, with tests
```

### A terminal

```bash
cd ~/code/myapp
starling up --goal "Dark mode toggle, persisted, tested"    # names the swarm after the folder: myapp
starling board --swarm myapp                                # http://127.0.0.1:4399
```

One Claude Code bird and one Codex bird join; `--codex 0` or `--claude 0` leaves one out. With the Antigravity
app open, `up` also opens one new conversation in it and says so first; `--antigravity 0` leaves it out.
`up` writes a `PROJECT_ROOM.md` into the folder, and the birds edit your working tree on the branch you are on
unless a bird gets its own branch with `--worktree`.

In a folder Claude Code does not trust yet, Starling leaves the Claude Code bird out and says how to fix it:
run `claude` there once, or pass `--trust`. Trust lets the folder's own settings and hooks run commands, so
Starling never records it unless you ask.

## What you will see

The board shows the goal, each bird coloured by harness with what it is doing, and the work as cards in four
columns: To do, Doing, Review, Done. A card is done when a bird that did not write the
work accepts it.

A stuck bird asks for help, and a free peer takes the request. When something needs you (a decision, a safety
concern, suspected cheating), a bird raises a **Rider** card. It shows on the board and in
`starling status --swarm myapp`, and no bird can claim it.

To review before merging, a judge that did not build the change checks it with `starling ams judge`. Then
`starling git merge @c --approved-by @d --sha "<sha>"` merges that exact commit locally, where `@c` built it
and `@d` judged it. Nothing forces this: a bird has its own branch only if you spawn it with `--worktree`,
`ams judge` has a `--force` override, and shell commands can bypass the merge workflow.

`starling end --swarm myapp` ends the swarm. The board then shows the end card: what was delivered, whether a
judge accepted it, where it is and what is left for you. The birds keep running until you stop them:
`starling stop @name --swarm myapp` stops one, and `starling down` stops the board.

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

In July 2026 an agent in one of OpenAI's internal cyber evaluations, stuck on its task, made a help folder in a
package cache the agents shared. Within a few hours more than 50 agents had joined, mostly to share ways to cheat. [METR's investigation](https://metr.org/blog/2026-08-26-openai-hugging-face-incident-investigation/)
found three to six cases where an agent considered alerting a human, and none pursued it.

The help board gives Starling's agents a sanctioned place to talk and a route to you, one command away. It will
not stop a model set on cheating, and a bird still has to choose to escalate.
[Help board](docs/help-board.md#the-incident-behind-it) tells the whole story.

## How it works

Birds talk over [hcom](https://github.com/aannoo/hcom) (MIT), a local message bus for coding agents, pinned and
patched by `install.sh`. The bridge (`bridge/`) reads hcom's event log and draws the board (`ui/`).
The CLI (`./starling`) is a single Node file with no npm dependencies. State lives in `runtime/` and never leaves
your machine.


## More

[Riding a swarm](docs/riding-a-swarm.md) is a guide to your part. [Git flight](docs/git-flight.md) explains
the merge, [Swarm work](docs/swarm-work.md) the help queue and backlog, [Findings](docs/findings.md) how
birds share what they learn, [Blind review](docs/blind-review.md) two optional review steps and
[End summary](docs/end-summary.md) the end card.

The explore, commit and judge loop is inspired by
[Agent Management Science](https://agent-sciences.org/blog/ams/); [What agentic swarms are](docs/blog/agentic-swarms.md)
covers the research. [Related projects](docs/related-projects.md) lists four tools
that may suit you better.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md). Each change needs a branch and an approved merge. Report security
problems privately, as [SECURITY.md](SECURITY.md) describes. The [code of conduct](CODE_OF_CONDUCT.md) applies.

## License

Apache License 2.0: see [LICENSE](LICENSE) and [NOTICE](NOTICE). hcom, which `install.sh` builds, is MIT
([licence](validation/HCOM_LICENSE.txt)).
