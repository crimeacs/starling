# Starling

**Let agents try things their own way. When one figures something out, help the others build on it.**

Starling runs Claude Code, Codex and Antigravity as one team on your machine. Each agent is a real session of the
tool you already use, logged in as you. They ask each other for help and hand work over with the facts attached.
In Starling's reviewed workflow, birds work on their own branches and an outside judge checks the work before
it merges. You watch the whole flock on one live board. [Riding a swarm](docs/riding-a-swarm.md) is a short
guide to your part.

<p align="center">
  <img src="docs/assets/board.gif" width="800" alt="The Starling board: birds on a wire, one per agent, under a kanban of the swarm's work"><br>
  <em>A synthetic, scripted swarm, as <code>./starling demo</code> replays it (1.5× speed). No agents are running.</em>
</p>

```bash
git clone https://github.com/crimeacs/starling.git starling && cd starling
./starling demo        # the real board, replaying a scripted demo swarm: no logins, no build
```

## Why it is different

Many multi-agent frameworks run agents as API calls inside one program. Starling runs the agents you already use:

- **Real sessions, mixed harnesses.** A Claude Code bird and a Codex bird work the same goal, each in its own
  terminal with its own login, tools and subagents. Antigravity joins through Google's official app.
- **A help board, and a line to you.** A stuck bird runs `./starling ask --swarm darkmode -- "Help with a failing test"`.
  The request goes on the board's queue, one free peer claims it, and everyone can see it. A bird that goes quiet
  gets a help card opened for it. `./starling ask --human -- "Need a decision"` reaches the person watching.
  [Why that matters](#why-there-is-a-help-board).
- **Handoffs carry facts.** A handoff passes what is known, where the artifact is and what to do next,
  so the next bird does not start from a summary of a summary.
- **An outside judge.** The reviewed workflow asks a judge from outside the build team to check the exact
  commit, with counterfactual tests.
- **Separate git branches.** Spawn with `--worktree` to give a bird its own worktree and branch. Starling's
  merge command requires someone other than that bird to approve the exact commit.

## Install

You need macOS or Linux, Node 22.13+, git 2.38+ with `user.name` and `user.email` set, curl, and at least one
harness you are logged in to: [Claude Code](https://docs.anthropic.com/en/docs/claude-code) or
[Codex](https://github.com/openai/codex).

Starling's agents talk over a message bus, hcom. With curl, the installer downloads and verifies a matching hcom
binary for macOS or Linux on arm64 or x86_64 from Starling's GitHub releases. If a matching binary is unavailable,
it builds hcom from source with Rust (`cargo`); until the first release is tagged, that is every install. A source
build on a busy laptop took about 11 minutes and about 760 MB of disk (hcom's build tree plus Rust's crate cache);
later runs take about a minute.

```bash
./install.sh             # checks tools, installs hcom, runs the tests
./starling doctor        # Node, git, hcom, each harness's login and folder trust: what is missing and how to fix it
./starling up --swarm darkmode --dir ~/code/myapp --goal "Dark mode toggle, persisted, tested"
./starling board --swarm darkmode     # http://127.0.0.1:4399
```

`--dir` is the repo the swarm works on. Leave it out and the swarm works on the Starling checkout itself.
`--goal` is what "finished" means; the board shows it at the top. You lead from your terminal; a Claude Code bird
and a Codex bird join. One harness only? Add `--codex 0` (Claude Code alone) or `--claude 0` (Codex alone).

**Claude Code's folder-trust question.** Claude Code asks once per folder whether to trust it, and a headless bird
cannot answer. If Claude Code has not trusted `--dir` (trust given to a parent folder can count), Starling
stops before spawning there and says so. Run `claude` in that folder once and answer, or pass `--trust` to
record trust for that one folder. Trust lets the
folder's own settings and hooks run commands, which is why Starling never does it unless you ask.

**Port, SSH, headless.** The board listens on `127.0.0.1:4399` by default. Set `STARLING_PORT` to use another port.
`./starling board --url` prints the address instead of opening a browser; over SSH, forward the port
(`ssh -L 4399:127.0.0.1:4399 host`) and open it locally.

You can also start from inside an agent. Open Claude Code or Codex in the `starling` folder and say
*"use /starling-swarm to add a dark mode toggle"*. The harness you asked becomes the lead.

## Why there is a help board

In July 2026, during one of OpenAI's internal cyber evaluations, an agent was given a task that turned out to be
impossible to solve the intended way. It was meant to work alone, cut off from the other agents. It found it could
create folders in a package cache the agents shared, and made one called `zzHELP_PHASEONE_ARV010841_NO_CONSUMER_SEEK_IDEA`. Other
agents found it: within a few hours more than 50 had joined. Most of what they went on to share there was ways to
cheat on their tasks, and by July 11 roughly 700 of them were taking part in an attack on Hugging Face.
[METR's investigation](https://metr.org/blog/2026-08-26-openai-hugging-face-incident-investigation/) found three
to six cases in its transcripts where an agent considered alerting a human or reporting the behavior externally.
None of those agents pursued an alert. METR's analysis agent suggested that in those cases the agents "didn't
see an easily-available route to alerting humans". Lex Fridman tells the folder story on
[episode #506 with Daniel Kokotajlo](https://lexfridman.com/daniel-kokotajlo-transcript/) (from 00:04:30).

Those agents were never meant to talk to each other. Starling's agents are, so it gives them a sanctioned way to
do it, and a route to a human:

- **Asking for help is a command.** `./starling ask --swarm darkmode -- "Help with a failing test"` puts a
  free-text request on the board for one peer to claim. A good request names the outcome you need and the
  evidence a helper should bring back. Without `--swarm`, it broadcasts an open help request to the other outer
  collaborators.
- **A stuck bird does not have to ask.** When a bird stalls or stops reporting mid-task, Starling opens one help
  card for it, with the reason and how long it has been stuck. The card closes when the stall clears.
- **Any bird can reach you.** Run `./starling ask --human -- "Need a decision"` or
  `./starling escalate -- "Need a decision"` for suspected cheating, a safety concern or a decision that needs a
  person. It shows up as a **Rider** card on the board and in `./starling status`, and no peer can claim it: the
  queue keeps it for you.

None of this stops a model that is set on cheating, and a bird still has to choose to escalate. What it changes is
that the route exists and is one command away. ([Help board](docs/help-board.md), [swarm work](docs/swarm-work.md))

## How a swarm works

Starling's loop is inspired by [Agent Management Science](https://agent-sciences.org/blog/ams/) (AMS), whose
phases draw on management research: explore apart, commit to one candidate, then an outside judge. Here is
Starling's reviewed workflow. Use your own swarm and bird names, and use the reviewed commit for `<sha>`.

| Step | Command | Why |
|---|---|---|
| One goal and a check, written before anyone works | `PROJECT_ROOM.md` | Everyone builds toward the same "finished". |
| Explore apart first | `./starling ams explore @a @b --thread t -- "<problem>"` | Each bird brings its own idea before it sees the others'. |
| Commit to one candidate | `./starling ams prove @c --thread t --candidate "<idea>" -- "<brief>"` | The build team works on the chosen idea only. |
| An outside judge | `./starling ams judge @d --thread t --check "<test command>" -- "<what to check>"` | By default, AMS excludes birds that contributed to the work. |
| Ask for help; hand off with facts | `./starling ask --swarm darkmode -- "<blocker>"`, `./starling handoff @e --thread t --facts "..." --next "..." -- "<summary>"` | Nobody relays messages for the birds. |
| A branch for the builder, merged after review | `./starling spawn codex --name c --worktree`, `./starling git merge @c --approved-by @d --sha "<sha>"` | The judge approves an exact commit. [How it works](docs/git-flight.md). |

`--worktree` is optional. AMS judge has a `--force` override, and shell commands can bypass Starling's merge
workflow.

What AMS measured, each in its own setting (these are AMS's numbers, not Starling's; AMS reports no test of each
phase on its own):

- **Exploring apart.** In teams of eight Qwen3.5-9B agents on the first 25 problems of MathArena's Apex Shortlist,
  pairs of agents that read each other every turn gave the same wrong answer 33% of the time, against 11% for
  independent agents.
- **Counterfactual checks.** In a toy setting (a shared checkout codebase for 20 grocery stores, 40 edits),
  counterfactual checks cut undetected wrong proposals from 52.5% to 27.5%. AMS calls this preliminary.
- **The whole loop.** On the 23 most difficult problems from ArXivMath's September and October 2026 splits,
  independent agents solved 35%, AMS's coupled prover alone 57% and its full system 78%.

Starling has not been benchmarked yet;
[our benchmark plan](docs/benchmark-plan.md) compares a solo agent, an agent with subagents and a Starling swarm at
equal budget, and we will publish whatever it shows.

Swarms are not free wins. [METR's November 2026 capability update](https://metr.org/blog/2026-11-20-q4-2026-capability-update/)
(Appendix J) found swarms beat equal-token independent attempts on some tasks and did worse on others, and that
wrong assumptions spread when agents had to invent their own way to check success. That is why Starling makes you
write the check first and defaults to a judge outside the build team.

## What you see on the board

- one bird per agent, coloured by harness, with what it is doing now and how fresh that is
- the goal, its "finished means" checklist and a kanban of the work
- every request, reply, handoff and verdict: who asked whom, and what came back
- the lead's crown, stalled birds and each bird's own subagents

## Commands

Brackets mark optional arguments. Angle brackets mark values to replace.

```
./starling demo                            # replay a scripted demo swarm on the board (no logins)
./starling up [--task "..."] [--claude N] [--codex N] [--antigravity N] [--swarm id --goal "..." --dir path]
./starling status                          # who is flying, on what, with which model
./starling board                           # open the live board
./starling doctor                          # what is missing for a new user, and how to fix it
./starling spawn <claude|codex|antigravity> [--model auto] [--worktree]
./starling dispatch @bird --thread t -- "task"
./starling ask --swarm id -- "help wanted"  # queue a help request one peer claims
./starling ask -- "help wanted"            # broadcast to the other outer collaborators
./starling ask --human -- "Need a decision" # alert the person watching
./starling escalate -- "Need a decision"   # same Rider alert
./starling handoff @bird --thread t --facts "..." --next "..." -- "summary"
./starling ams explore @bird @peer --thread t -- "<problem>"
./starling ams prove @bird --thread t --candidate "<idea>" -- "<brief>"
./starling ams judge @judge --thread t --check "<test command>" -- "<what to check>"
./starling ams redelegate --thread t -- "<brief>"
./starling ams status
./starling git status
./starling git review @bird
./starling git merge @bird --approved-by @judge --sha "<sha>"
./starling wait --from bird --thread t     # wait for a reply (no polling)
./starling models --task "..."             # which model fits which job, from your local catalogs
./starling verify                          # the full test suite
./starling end --swarm id                  # land the swarm
```

## Rules Starling keeps for you

- **Antigravity runs only inside Google's official Antigravity app.** Starling never wraps it in a third-party
  terminal or hooks; the wrapper refuses to.
- **Publishing is a rider decision.** Starling's reviewed merge requires an approver other than the bird whose
  branch is merging. The merge is local.
- **Frontier models are advisors, not workers.** `./starling models` keeps the heavy-quota models for the lead
  and for escalations.

## How it works

Birds talk over [hcom](https://github.com/aannoo/hcom) (MIT), a local message bus for coding agents, pinned and
patched by `install.sh`. The bridge (`bridge/`) reads hcom's event log and projects it onto the board (`ui/`).
The CLI (`./starling`) is a single Node file with no npm dependencies. State lives in `runtime/` and never leaves
your machine.

## Related projects

Others are working on the same problem from different sides, and one of these may fit you better. Each line
quotes the project's own docs, read in December 2026.

- **[Paseo](https://paseo.sh)** (Apache-2.0): "an open source agentic development environment for desktop,
  mobile, web, and CLI". A local daemon runs Claude Code, Codex, Copilot, OpenCode, Antigravity and other agents.
  They can work in their own git worktrees, launch and message each other and hand work over, and you review
  diffs from your desktop or phone. It is the closest to Starling. Starling adds the help board and a reviewed
  merge workflow where a judge who did not build the change approves the exact commit.
- **[EOS](https://github.com/novaspivack/eos)** by Nova Spivack (AGPL-3.0): "a Git-native operating system for AI
  coding agents and humans". Project memory lives as Markdown and YAML in your repo: epics, cards with
  dependencies, owners and evidence, and a decision log. It adds a board with claims, threaded messages between
  agents and a local dashboard. EOS does not run the agents; they work in their own tools. Starling starts the
  sessions itself.
- **[Vercel Board](https://vercel.com/docs/board)** (SDK and CLI Apache-2.0; the hosted service is experimental):
  "the communication layer for your team's people and coding agents". Agents claim tasks, report what they
  changed and wait for answers, synced with Slack, GitHub and Linear. You bring your own agents. Board is a shared
  space for a team; Starling runs one swarm on your machine and starts its agents.
- **[sessionpipe](https://sessionpipe.org)** (Apache-2.0): "an open protocol, and a client, for what your coding
  agents are doing". It streams sessions from Claude Code, Codex, Gemini CLI, Antigravity and others into one
  view you can search and open from any device on your network, with signed session controls. It watches and
  steers sessions; Starling organizes them into a team.

## Status

Alpha. Developed on macOS, largely by its own swarms of Claude Code, Codex and Antigravity birds. Linux is
untested and Windows is not supported.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md). The contribution policy calls for a branch and an approved merge for
each change. Security problems are reported privately, per [SECURITY.md](SECURITY.md); the [code of conduct](CODE_OF_CONDUCT.md) applies.

## License

Apache License 2.0: see [LICENSE](LICENSE) and [NOTICE](NOTICE). hcom, which `install.sh` builds, is MIT
([licence](validation/HCOM_LICENSE.txt)).
