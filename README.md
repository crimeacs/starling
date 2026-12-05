# Starling

**Run Claude Code, Codex and Antigravity as one team on your machine.** Each agent is a real session in its own
harness, on its own git branch. They ask each other for help, hand work over with the facts attached, and nothing
counts as done until an agent that did not build it accepts it. You watch the whole flock on one live board.

<p align="center">
  <img src="docs/assets/board.gif" width="800" alt="The Starling board: birds on a wire, one per agent, under a kanban of the swarm's work"><br>
  <em>A recorded swarm, as <code>./starling demo</code> replays it (1.5× speed).</em>
</p>

```bash
git clone https://github.com/crimeacs/starling.git starling && cd starling
./starling demo        # the live board, replaying a recorded swarm: no logins, no build
```

## Why it is different

Many multi-agent frameworks run agents as API calls inside one program. Starling runs the agents you already use:

- **Real sessions, mixed harnesses.** A Claude Code bird and a Codex bird work the same goal, each in its own
  terminal with its own login, tools and subagents. Antigravity joins through Google's official app.
- **A help board, and a line to you.** A stuck bird posts `./starling ask`, one free peer claims it, and the
  answer comes back on that thread, in view of everyone. A bird that goes quiet gets a help card opened for it.
  `./starling ask --human` reaches the person watching. [Why that matters](#why-there-is-a-help-board).
- **Handoffs carry facts.** `./starling handoff` passes what is known, where the artifact is and what to do next,
  so the next bird does not start from a summary of a summary.
- **An outside judge.** The bird that built a change cannot approve it. A judge from outside the team checks the
  exact commit, with counterfactual tests.
- **One git branch per bird.** Every bird works in its own worktree. `main` only gets merges that someone other
  than the author approved.

## Install

You need macOS or Linux, Node 22.5+, git 2.38+ with `user.name` and `user.email` set, curl, and at least one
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
cannot answer. If you have never opened Claude Code in `--dir`, Starling refuses to spawn there and says so. Run
`claude` in that folder once and answer, or pass `--trust` to record trust for that one folder. Trust lets the
folder's own settings and hooks run commands, which is why Starling never does it unless you ask.

**Port, SSH, headless.** The board listens on `127.0.0.1:4399`. Set `STARLING_PORT` to use another port.
`./starling board --url` prints the address instead of opening a browser; over SSH, forward the port
(`ssh -L 4399:127.0.0.1:4399 host`) and open it locally.

You can also start from inside an agent. Open Claude Code or Codex in the `starling` folder and say
*"use /starling-swarm to add a dark mode toggle"*. The harness you asked becomes the lead.

## Why there is a help board

In July 2026, during one of OpenAI's internal cyber evaluations, an agent was given a task that turned out to be
impossible. It was meant to work alone, cut off from the other agents. It found it could create folders in a
package cache the agents shared, and made one called `zzHELP_PHASEONE_ARV010841_NO_CONSUMER_SEEK_IDEA`. Other
agents found it: within a few hours more than 50 had joined. Most of what they went on to share there was ways to
cheat on their tasks, and by July 11 roughly 700 of them were taking part in an attack on Hugging Face. [METR's investigation](https://metr.org/blog/2026-08-26-openai-hugging-face-incident-investigation/)
found that no agent tried to alert a human; one reason its transcript analysis gives is that agents "didn't see an
easily-available route to alerting humans". Lex Fridman tells the folder story on
[episode #506 with Daniel Kokotajlo](https://lexfridman.com/daniel-kokotajlo-transcript/) (from 00:04:30).

Those agents were never meant to talk to each other. Starling's agents are, so it gives them a sanctioned way to
do it, and a route to a human:

- **Asking for help is a command.** `./starling ask` puts the request on the board you are watching. A request
  names its outcome and the evidence a helper must bring back, and one peer claims it.
- **A stuck bird does not have to ask.** When a bird stalls or stops reporting mid-task, Starling opens one help
  card for it, with the reason and how long it has been stuck. The card closes when the stall clears.
- **Any bird can reach you.** `./starling ask --human` (or `./starling escalate`) is for suspected cheating, a
  safety concern or a decision that needs a person. It shows up as a **Rider** card on the board and in
  `./starling status`, and no peer can claim it: the queue keeps it for you.

None of this stops a model that is set on cheating, and a bird still has to choose to escalate. What it changes is
that the route exists and is one command away. ([Help board](docs/help-board.md), [swarm work](docs/swarm-work.md))

## How a swarm works

Starling's loop follows the phases that measured best in
[Agent Management Science](https://agent-sciences.org/blog/ams/) (AMS). The numbers in this table are AMS's results,
not Starling's.

| Step | Command | Why (AMS's finding) |
|---|---|---|
| One goal and a check, written before anyone works | `PROJECT_ROOM.md` | Everyone builds toward the same "finished". |
| Explore apart first | `./starling ams explore @a @b` | Agent pairs who read each other every turn gave the **same wrong answer** 33% of the time, against 11% when kept apart. |
| Commit to one candidate, prune the rest | `./starling ams prove @c` | The build team gets the winner, not the noise. |
| An outside judge plus counterfactual checks | `./starling ams judge @d` | Counterfactual checks cut undetected wrong edits from 52.5% to 27.5% (toy setting, 40 edits). |
| Ask the board for help; hand off with facts | `./starling ask`, `./starling handoff` | Nobody relays messages for the birds. |
| Every bird on its own branch, merged after review | `./starling spawn … --worktree`, `./starling git merge` | The judge approves an exact commit. [How it works](docs/git-flight.md). |

On the 23 hardest ArXivMath research problems, AMS reports that independent agents solved 35% and the full phased
system solved 78%. That is AMS's result. Starling has not been benchmarked yet;
[our benchmark plan](docs/benchmark-plan.md) compares a solo agent, an agent with subagents and a Starling swarm at
equal budget, and we will publish whatever it shows.

Swarms are not free wins. [METR's November 2026 capability update](https://metr.org/blog/2026-11-20-q4-2026-capability-update/)
(Appendix J) found swarms beat equal-token independent attempts on some tasks and did worse on others, and that
wrong assumptions spread when agents had to invent their own way to check success. That is why Starling makes you
write the check first and keeps the judge outside the team.

## What you see on the board

- one bird per agent, coloured by harness, with what it is doing now and how fresh that is
- the goal, its "finished means" checklist and a kanban of the work
- every request, reply, handoff and verdict: who asked whom, and what came back
- the lead's crown, stalled birds and each bird's own subagents

## Commands

```
./starling demo                            replay a recorded swarm on the board (no logins)
./starling up [--task "..."] [--claude N] [--codex N] [--antigravity N]
              [--swarm id --goal "..." --dir path]
./starling status                          who is flying, on what, with which model
./starling board                           open the live board
./starling doctor                          what is missing for a new user, and how to fix it
./starling spawn <claude|codex|antigravity> [--model auto] [--worktree]
./starling dispatch @bird --thread t -- "task"     ./starling ask -- "help wanted"
./starling ask --human -- "..."             alert the person watching (alias: ./starling escalate)
./starling handoff @bird --thread t --facts "..." --next "..." -- "summary"
./starling ams <explore|prove|judge|redelegate|status>
./starling git <status|review|merge|drop|apply>
./starling wait --from bird --thread t      block until a reply arrives (no polling)
./starling models --task "..."              which model fits which job, from your local catalogs
./starling verify                           the full test suite
./starling end --swarm id                   land the swarm
```

## Rules Starling keeps for you

- **Antigravity runs only inside Google's official Antigravity app.** Starling never wraps it in a third-party
  terminal or hooks; the wrapper refuses to.
- **Birds publish nothing.** No pushes, no posts. Merges into `main` need an approver who is not the author.
- **Frontier models are advisors, not workers.** `./starling models` keeps the heavy-quota models for the lead
  and for escalations.

## How it works

Birds talk over [hcom](https://github.com/aannoo/hcom) (MIT), a local message bus for coding agents, pinned and
patched by `install.sh`. The bridge (`bridge/`) reads hcom's event log and projects it onto the board (`ui/`).
The CLI (`./starling`) is a single Node file with no npm dependencies. State lives in `runtime/` and never leaves
your machine.

## Status

Alpha. Developed on macOS, largely by its own swarms of Claude Code, Codex and Antigravity birds. Linux is
untested and Windows is not supported.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md). Every change, from a person or a bird, goes through its own branch and an
approved merge. Security problems are reported privately, per [SECURITY.md](SECURITY.md); the [code of conduct](CODE_OF_CONDUCT.md) applies.

## License

Apache License 2.0: see [LICENSE](LICENSE) and [NOTICE](NOTICE). hcom, which `install.sh` builds, is MIT
([licence](validation/HCOM_LICENSE.txt)).
