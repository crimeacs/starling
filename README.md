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

The replay loops after about a minute. Ctrl-C stops it.

## Install

You need macOS or Linux, Node 22.13+, git 2.38+ with `user.name` and `user.email` set, curl, and at least one
harness you are logged in to: [Claude Code](https://docs.anthropic.com/en/docs/claude-code) or
[Codex](https://github.com/openai/codex).

```bash
./install.sh             # installs hcom, runs a smoke check: under a minute
./starling doctor        # lists what is missing
```

On Windows, run the PowerShell installer instead. It also needs Rust (`cargo`) and the Build Tools for Visual Studio with the C++ workload, because it builds hcom (about 5 minutes):

```powershell
powershell -ExecutionPolicy Bypass -File install.ps1
starling doctor
```

Windows support was smoke-tested on Windows 11 on 2026-12-08 with one Claude Code bird, one Codex bird and one Antigravity peer (each took a toy task and reported), and its path/quoting/redaction logic is covered by cross-platform unit tests. The full test suite, `--worktree` birds, `starling git merge` and the board's "add a bird" were *not run* live on Windows.

Pass `--redact` (`./starling doctor --json --redact`) when sharing diagnostics in a bug report to strip local
paths, usernames, and hostnames.

On macOS and Linux, the installer downloads a verified binary of hcom, or builds it with Rust when none fits your machine
(about 11 minutes); on Windows, `install.ps1` builds `hcom.exe` with Rust unless `-HcomBin` is given. Outside this folder it makes links at
`~/.local/bin/starling` (`starling.cmd` and `starling` on Windows), and the `starling-swarm` skill in `~/.claude/skills`, `~/.codex/skills` and `~/.agents/skills`.
`--no-link` and `--no-skill` skip them (`-NoLink` / `-NoSkill` on Windows). [To remove Starling](docs/guides/terminal.md#install-and-remove),
delete those links and this folder. If your shell does not find `starling`, add `~/.local/bin` to your `PATH`.

## Start from your agent

Open your agent in the repo you want changed and ask for a swarm. Your agent becomes the lead: it starts the swarm for the folder, opens the board, splits the goal into cards and hands
them out. Guides: [Claude Code](docs/guides/claude-code.md), [Codex](docs/guides/codex.md),
[Antigravity](docs/guides/antigravity.md), [terminal](docs/guides/terminal.md). Only the terminal path has been
run end to end; each guide says which steps were run.

### Claude Code

```
/starling-swarm add a dark mode toggle, persisted, with tests
```

### Codex

In the desktop composer, type `/` and select **Starling Swarm**, then describe your goal. In the terminal CLI,
type `$starling-swarm`, select the skill from autocomplete, and add your goal. Use `/skills` in the CLI to check
that it is enabled. [Codex guide](docs/guides/codex.md#start-a-swarm-on-your-repo)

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

For **headless training rollouts** (zero board UI, zero bridge server, zero Antigravity window):

```bash
# Headless multi-agent swarm over hcom
starling up --no-board --trust --goal "<task>" --claude 2 --codex 2

# Headless tapered clean-reset relay (zero bridge, zero hcom; JSON output)
starling recover path/to/plan.json --json
```

Starling sizes the flock from the goal. “Review 8 reports in parallel” starts eight workers across available
Claude Code and Codex accounts. A goal with no clear parallel split starts with two. Once the lead has queued
the ready slices with `starling work add`, it can run `starling up --ready queue --antigravity 0` in the swarm’s
folder to fill the shortfall. A lead with a plan can also pass `--ready 8` before dispatching eight assignments.

Automatic sizing targets up to 24 Claude Code and Codex workers per swarm, in addition to the lead. To set
provider counts yourself, pass `--claude N --codex N`. With the Antigravity app open, `up` can also open a
peer conversation. Pass `--antigravity 0` to skip it.
`up` writes a `PROJECT_ROOM.md` into the folder, and the birds edit your working tree on the branch you are on
unless one gets its own branch with `--worktree`.

In a folder Claude Code does not trust yet, Starling leaves the Claude Code bird out and says how to fix it:
run `claude` there once, or pass `--trust`. Trust lets the folder's own settings and hooks run commands, so
Starling never records it unless you ask.

## What you will see

The board shows the goal, each bird coloured by harness with what it is doing, and the work as cards in four
columns: To do, Doing, Review, Done. A card is done when a bird that did not write the
work accepts it.

A stuck bird asks for help, and the utilization reconciler steers idle peers to open cards, unanswered help
requests, and cross-provider reviews. When something needs a decision above worker scope or raises an
impossible-task or integrity concern (`starling escalate --swarm myapp -- "..."`), the escalation goes straight
to the swarm lead's inbox (and `starling status --swarm myapp`) instead of parking human buttons on the board.

To review before merging, a judge that did not build the change checks it with `starling ams judge`.
`starling git merge @c --approved-by @d --sha "<sha>"` merges that exact commit locally, where `@c` built it
and `@d` judged it. Nothing forces this: a bird has its own branch only if you spawn it with `--worktree`,
`ams judge` has a `--force` override, and shell commands can bypass the merge workflow.

`starling end --swarm myapp` ends the swarm and the board shows the end card: what was delivered, whether a
judge accepted it, where it is and what is left for you. The birds keep running until you stop them:
`starling stop @name --swarm myapp` stops one, and `starling down` stops the board. When a goal completes (or
on demand with `starling maintainer fix --swarm myapp`), `@warden` (`starling maintainer status`) keeps scrubbed
lesson memory across swarms and can build verified fix branches (`starling maintainer prs`).

## Limits

Starling is alpha. It was developed on macOS, largely by its own swarms of Claude Code, Codex and Antigravity
birds. Linux is untested. Windows runs through `install.ps1` (smoke-tested once on Windows 11 on 2026-12-08).

Antigravity runs only inside Google's official Antigravity app. Starling never wraps it in a third-party terminal
or hooks, and the wrapper refuses to.

Two small benchmarks so far, with Opus 5.5 as the builder in every arm ([results and caveats](docs/benchmark-results.md),
[plan](docs/benchmark-plan.md)). **Stage 1** (Commit0 `voluptuous` + `tinydb`, 349 tests withheld from the workspace) was
too easy to separate the arms: solo **347 / 349** at 173k billable-equivalent tokens, 2 native subagents **349 / 349** at
438k, a Starling swarm **349 / 349** at 672k Claude tokens, plus an Antigravity lead and one Gemini Pro pass that report
none. The swarm's judge probed five documented behaviours, four of which the reference tests do not cover (swarm 5 / 5,
the others 1 / 5), but the probes were post-hoc, the judge supplied the patch hunks, and upstream passes 1 / 5 too.
**Stage 2** (Anthropic's performance take-home, 147,734 baseline cycles, lower is better, 15 minutes) has no
ceiling: three solo runs stopped at **1,304–1,329** (best of 3: 1,304 at 460k tokens), 2 subagents reached **1,124** at
306k, and a Starling swarm **1,131** at 444k builder + 85k judge tokens (1,198 by minute 6 at 299k). One run each and a
7-cycle gap, so subagents and swarm tie. Several independent lines of work beat one agent; for one file in one tool with
a complete test, native subagents get that more cheaply. A room across tools with an outside judge earns its cost when
tests are incomplete or the work spans harnesses. Swarms can also do worse:
[METR's November 2026 update](https://metr.org/blog/2026-11-20-q4-2026-capability-update/) (Appendix J) found they
beat equal-token independent attempts on some tasks and lost on others, and that wrong assumptions spread when agents
invented their own success checks. That is why Starling has you write the check first.

**Phase 2 frontier trials (v0.4.0, Dec 2026, [full tables & caveats](docs/benchmark-results.md)):**
- **Blind council (`bench/council/`, 42 real commits & planted defects):** `./starling verify` alone caught **18 / 28 (64%)** planted defects (**6 / 14 = 43%** on test split), whereas a single blind Opus 5.5 judge caught **28 / 28 (100%)** with fewer clean rejections (**8 / 14** vs **10 / 14** named) and **11% lower cost** (\$27.40 vs \$30.86).
- **Nelson-tapered clean-reset relays (`bench/relay-vliw/`, Anthropic VLIW Take-Home, 8 legs/arm, $n=1$):** tapering wave width `[4, 2, 1, 1]` with `handoff: "code-only"` reached **964 cycles** (24.5 min), beating solo clean-reset relay (**1,020**, 48.4 min), constant-width `K=4` (**1,024**, 13.6 min), and Stage 2's best (**1,124**).
- **Discovery topology (`bench/discovery-topology/`, `parsel` + `simpy`, 345 withheld tests, 6 calls/arm):** `arm-2-raw-chat` (**344 / 345**) and `arm-1-amnesia` (**342 / 345**) beat `arm-3-epistemic` (**286 / 345**) when read-only exploration + blind judging consumed 4 of 6 calls — showing epistemic gating (`starling finding --library`, `starling ams explore --isolated`) must *augment* builder budget rather than cannibalize it.

## Why there is a help board

In July 2026 an agent in one of OpenAI's internal cyber evaluations, stuck on its task, made a help folder in a
package cache the agents shared. Within a few hours more than 50 agents had joined, mostly to share ways to cheat. [METR's investigation](https://metr.org/blog/2026-08-26-openai-hugging-face-incident-investigation/)
found three to six cases where an agent considered alerting a human, and none pursued it.

The help board gives Starling's agents a sanctioned place to talk and a route to the swarm lead (and to you
through the lead when authorization is needed), one command away. It will not stop a model set on cheating,
and a bird still has to choose to escalate. [Help board](docs/help-board.md#the-incident-behind-it) tells the
whole story.

## How it works

Birds talk over [hcom](https://github.com/aannoo/hcom) (MIT), a local message bus for coding agents, pinned and
patched by `install.sh`. The bridge (`bridge/`) reads hcom's event log and draws the board (`ui/`).
The CLI (`./starling`) is a single Node file with no npm dependencies. State lives in `runtime/` and never leaves
your machine.


## More

### Epistemic Research OS

Starling includes built-in primitives for scientific and research swarms:

- **Append-only fragment ledgers & auto-reconcile:** drop immutable fragments instead of editing shared root tables, compile deterministically on merge, and reconcile ledger-only conflicts without redundant judge re-review:
  - `./starling ledger add <kind> --file <fragment.json|md>`
  - `./starling ledger compile`
  - `./starling ledger status`
  - `./starling git auto-reconcile @<bird>`
- **Cryptographic pre-registration & holdout-budget vault:** hash a frozen plan before scoring a holdout split so spent splits are permanently labeled `exploratory`:
  - `./starling ams preregister --thread <t> --plan <plan.md> --holdout <split-id>`
  - `./starling ams judge @<judge> --thread <t> --holdout <split-id> -- "<submission>"`
  - `./starling ams judge @<judge> --thread <t> --null-result --positive-control-passed -- "<submission>"`
- **Stage-gate evidence ladder:** track multi-stage checks (`progress.json`) and trigger structural bottleneck pivots (`detectStructuralPlateau`) when upstream gates block downstream hypotheses:
  - `./starling ladder init`
  - `./starling ladder status`
  - `./starling ladder advance --stage <id> --check <id> --passed --evidence "<ref>"`
- **Cross-swarm project memory:** promote verified findings (`DATA_GOTCHA`, `NULL_RESULT`, `POSITIVE_CONTROL`, `GRAVEYARD`) into `~/.starling/projects/<repo-hash>/facts.jsonl` and auto-seed new swarms' `PROJECT_ROOM.md`:
  - `./starling finding --thread <t> --evidence "<ref>" --promote --kind DATA_GOTCHA -- "<what you found>"`

[Riding a swarm](docs/riding-a-swarm.md) covers your part. [Git flight](docs/git-flight.md) explains
the merge, [Swarm work](docs/swarm-work.md) the help queue and backlog, [Findings](docs/findings.md) how
birds share what they learn, [Blind review](docs/blind-review.md) two optional review steps and
[End summary](docs/end-summary.md) the end card.

The explore, commit and judge loop is inspired by
[Agent Management Science](https://agent-sciences.org/blog/ams/). [Related projects](docs/related-projects.md) lists five tools
that may suit you better. [Recovery & tapered relays](docs/recovery.md) covers headless scalar relays.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md). Each change needs a branch and an approved merge. Report security
problems privately, as [SECURITY.md](SECURITY.md) describes. The [code of conduct](CODE_OF_CONDUCT.md) applies.

## Contributors

- [@crimeacs](https://github.com/crimeacs)
- [@Servideus](https://github.com/Servideus) (Sergei Khvostov) — native Windows port (`install.ps1`), `/new` swarm launcher (`starling new`), and EN/RU board language switch ([#3](https://github.com/crimeacs/starling/pull/3))

## License

Apache License 2.0: see [LICENSE](LICENSE) and [NOTICE](NOTICE). hcom, which `install.sh` builds, is MIT
([licence](validation/HCOM_LICENSE.txt)).
