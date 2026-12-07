# Show HN (draft, not posted)

## Title (80 characters max)

Show HN: Starling – run several coding agents on one goal, working together

Alternates:

- Show HN: Starling – swarm riding: Claude Code, Codex and Antigravity on one goal
- Show HN: Starling – a help board and an outside judge for your coding agents
- Show HN: Starling – let coding agents try their own way and build together

## URL

https://github.com/crimeacs/starling

## Text

Let agents try things their own way. When one figures something out, help the others build on it. That is the
idea behind Starling.

I use Claude Code and Codex every day, and I kept being the message bus between them: copy this error to the
other one, paste that answer back, decide who checks whose work. Starling lets you run several coding agents on
one goal, working together. We call that swarm riding. The agents are real Claude Code and Codex sessions on your
machine, logged in as you, plus Antigravity through Google's official app. They talk over hcom, a local message
bus for coding agents, and you watch them on a board in your browser.

You can see the board without logging in to anything:
`git clone https://github.com/crimeacs/starling && cd starling && ./starling demo`. It replays a synthetic,
scripted swarm. Nothing runs and nothing is sent.

The part I care most about is the help board. A stuck agent runs
`./starling ask --swarm myapp -- "Help with a failing test"`, and one free peer claims the request where everyone
can see it. If an agent stalls, Starling opens a help card for it. `./starling ask --human -- "Need a decision"`
goes straight to you. It is a response to METR's report on the OpenAI/Hugging Face incident, where agents that
were meant to be isolated improvised a message board out of folder names in a shared cache, starting with a stuck
agent's folder called `zzHELP_...`. A few of them considered alerting a human. None went ahead.

Spawn with `--worktree` to give an agent its own branch. Starling's merge command refuses a commit unless the
merge names the exact sha and an approver who did not write it. It is a workflow, not a sandbox: an agent with a
shell can still run git itself. Handoffs carry facts: what is known, where the artifact is, what to do next.

A real swarm needs Node 22.13+, git and one logged-in harness. `./install.sh` downloads a checksum-verified hcom
binary on macOS or Linux when a matching asset is available. If it cannot download and verify one, it builds hcom
with Rust, which took about 11 minutes and 760 MB on my laptop. Then run
`./starling up --swarm myapp --dir ~/code/myapp --goal "..."`.

We have run one small pilot, and it does not show the swarm winning. On two Commit0 libraries (voluptuous and
tinydb, 349 reference tests kept out of the workspace, one run per setup), a solo Opus 5.5 session passed 347,
Opus with two subagents passed 349, and a Starling swarm passed 349 at about four times the solo tokens and four
times the time. The swarm's judge also found two tinydb query-cache bugs the tests do not cover, and wrote the
fixes. Only the swarm's prompts pointed at those areas, and tinydb had already fixed both on its main branch
(#640, #650), so this is not a fair comparison yet. The numbers and caveats are in `docs/benchmark-results.md`. A
run on all 16 Commit0 lite libraries at equal budgets is planned and has not been run.

Alpha, macOS-first, Apache-2.0. Much of it was built by its own swarms. Tell me where it breaks.
