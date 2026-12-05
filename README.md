# Starling

**Harness a flock of AI coding agents to your sled.** Starling runs real Claude Code, Codex and Antigravity
sessions as one swarm: they ask each other for help, hand off work with facts attached, get judged by an agent
that did not build the thing, and commit to git on their own branches. You watch it all on one live board and steer.

<p align="center">
  <a href="docs/film.md"><img src="docs/assets/film-poster.jpg" width="260" alt="Swarm Riding for Dummies: a 58-second film made by a Starling swarm"></a><br>
  <em><a href="docs/film.md">Swarm Riding for Dummies</a>: a 58-second film about riding a swarm. A Starling swarm wrote, cut and judged it.</em>
</p>

## The picture

You are the rider on the sled. The birds are agents, each in its own harness (literally: Claude Code, Codex,
Antigravity), all on one gangline: the board. The lead bird flies at the front and keeps the team together.
You say where to go and when something is finished, and the birds pull.

## 60-second quickstart

You need macOS or Linux, Node ≥ 22.5, git ≥ 2.38, and at least one harness you are already logged in to
([Claude Code](https://docs.anthropic.com/en/docs/claude-code) or [Codex](https://github.com/openai/codex)).
Rust is needed once, to build the message bus.

```bash
git clone <repo-url> starling && cd starling
./install.sh                     # checks tools, builds hcom, runs the tests
./starling up --task "Add dark mode"   # you lead; a Claude Code and a Codex bird join
./starling board                 # the live board, http://127.0.0.1:4399
```

`<repo-url>` is the address you cloned Starling from. If you have only one harness, say so:
`./starling up --codex 0 --task "..."` (Claude Code only) or `./starling up --claude 0 --task "..."` (Codex only).

You can also start from an agent. Open Claude Code or Codex in the `starling` folder and ask:
*"use /starling-swarm to add a dark mode toggle"*. Whichever harness you ask from becomes the lead.

Point a swarm at your own repo:

```bash
./starling up --swarm darkmode --dir ~/code/myapp \
  --label "Dark mode" --goal "Dark mode toggle, persisted, tested"
```

## What a swarm does differently

Starling's working loop follows the phases that measured best in
[Agent Management Science](https://agent-sciences.org/blog/ams/) (AMS):

| Step | Command | Why |
|---|---|---|
| One goal and a check written before anyone works | `PROJECT_ROOM.md` | Everyone builds toward the same "finished". |
| Explore apart first | `./starling ams explore @a @b` | Agents who read each other every turn gave the **same wrong answer** 33% of the time, against 11% when kept apart (AMS, agent pairs). |
| Commit to one candidate, prune the rest | `./starling ams prove @c` | The build team gets the winner, not the noise. |
| An outside judge plus counterfactual checks | `./starling ams judge @d` | Counterfactual checks cut undetected wrong edits from 52.5% to 27.5% (AMS, toy setting, 40 edits). |
| Ask the whole board for help; hand off with facts | `./starling ask`, `./starling handoff` | Nobody relays messages for the birds. |
| Every bird on its own git branch, merged after review | `./starling spawn … --worktree`, `./starling git merge` | The judge approves an exact commit, and `main` only gets reviewed bytes. [How it works](docs/git-flight.md). |

On the 23 hardest ArXivMath research problems, independent agents solved 35% and the full phased system
(explore apart, coupled build, independent judge) solved 78% (AMS). That is AMS's result, not Starling's;
[our own benchmark plan](docs/benchmark-plan.md) measures solo agent vs. agent + subagents vs. Starling swarm
on a public benchmark, and we will publish whatever it shows.

Swarms are not free wins. [METR's November 2026 capability update](https://metr.org/blog/2026-11-20-q4-2026-capability-update/) (Appendix J) found swarms beat equal-token independent attempts on
some tasks and did worse on others, and that wrong assumptions spread when agents had to invent their own way
to check success. That is why Starling makes you write the check first and keeps the judge outside the team.

## What you see on the board

- one bird per agent, coloured by harness, with what it is doing right now and how fresh that is
- the goal, its "finished means" checklist, and a kanban of the work
- every request, reply, handoff and verdict, so you can see who asked whom and what came back
- the lead's crown, stalled birds, and each bird's own subagents

## Commands

```
./starling up [--task "..."] [--claude N] [--codex N] [--antigravity N]
              [--swarm id --goal "..." --dir path]
./starling status                          who is flying, on what, with which model
./starling board                           open the live board
./starling spawn <claude|codex|antigravity> [--model auto] [--worktree]
./starling dispatch @bird --thread t -- "task"     ./starling ask -- "help wanted"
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
- **Nothing is published by a bird.** No pushes, no posts. Merges into `main` need an approver who is not the author.
- **Frontier models are advisors, not workers.** `./starling models` keeps the heavy-quota models for the lead
  and for escalations.

## How it works

Birds talk over [hcom](https://github.com/aannoo/hcom) (MIT), a local message bus for coding agents, pinned and
patched by `install.sh`. The bridge (`bridge/`) reads hcom's event log and projects it into the board (`ui/`).
The CLI (`./starling`) is a single Node file with no npm dependencies. State lives in `runtime/` and never leaves
your machine.

## Status

Alpha. Developed on macOS, largely by its own swarms of Claude Code, Codex and Antigravity birds. Linux is
untested and Windows is not supported.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md). Every change, from a person or a bird, goes through its own branch and
an approved merge.

## License

Apache License 2.0: see [LICENSE](LICENSE) and [NOTICE](NOTICE). hcom, which `install.sh` builds, is MIT
([licence](validation/HCOM_LICENSE.txt)).
