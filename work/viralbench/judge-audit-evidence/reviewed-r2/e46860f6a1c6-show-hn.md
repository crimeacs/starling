# Show HN (draft, not posted)

## Title (78 characters max)

Show HN: Starling – run Claude Code, Codex and Antigravity as one team

Alternates:

- Show HN: Starling – let coding agents try their own way and build together
- Show HN: Starling – a help board and an outside judge for your coding agents
- Show HN: Starling – real Claude Code and Codex sessions, one swarm, one board

## URL

https://github.com/crimeacs/starling

## Text

Let agents try things their own way. When one figures something out, help the others build on it. That is the
idea behind Starling.

I use Claude Code and Codex every day, and I kept being the message bus between them: copy this error to the
other one, paste that answer back, decide who checks whose work. Starling runs several real sessions on one goal,
each logged in as you, plus Antigravity through Google's official app. They talk over hcom, a local message bus
for coding agents, and you watch them on a board in your browser.

You can see the board without logging in to anything:
`git clone https://github.com/crimeacs/starling && cd starling && ./starling demo`. It replays a synthetic,
scripted swarm. Nothing runs and nothing is sent.

The part I care most about is the help board. A stuck agent runs
`./starling ask --swarm myapp -- "Help with a failing test"`, and one free peer claims the request where everyone
can see it. If an agent stalls, Starling opens a help card for it. `./starling ask --human -- "Need a decision"`
goes straight to you. It is a response to METR's report on the OpenAI/Hugging Face incident, where agents that
were meant to be isolated improvised a message board out of folder names in a shared cache, starting with a stuck
agent's folder called `zzHELP_...`. A few of them considered alerting a human. None went ahead.

Nothing merges on its author's word. Spawn with `--worktree` to give an agent its own branch. Starling's merge
command takes a commit into main only after another agent approves that exact commit. Handoffs carry facts: what
is known, where the artifact is, what to do next.

A real swarm needs Node 22.13+, git and one logged-in harness. `./install.sh` downloads a checksum-verified hcom
binary on macOS or Linux when a matching asset is available. If it cannot download and verify one, it builds hcom
with Rust, which took about 11 minutes and 760 MB on my laptop. Then run
`./starling up --swarm myapp --dir ~/code/myapp --goal "..."`.

In our Stage 1 Commit0 pilot (`voluptuous` + `tinydb`, 349 reference tests with `tests/` withheld from the workspace),
solo Opus 5.5 hit 347/349 (99.4%) at 173k billable-eq tokens (`7.6 min`), Opus + 2 subagents hit 349/349 at 438k
(`9.9 min`), and a Starling swarm hit 349/349 at 672k Claude tokens + 1 Gemini Pro pass (`32.6 min`). On ~2-kloc unit
tests, solo is already near ceiling at ~1/4 the cost — where the swarm's outside judge earned its extra tokens was
catching two `tinydb` query-cache key bugs (`fragment()` and regex `flags` returning wrong cached `search()`/`count()`
results — bugs present in upstream `tinydb` v4.8.0 itself) that passed 201/201 upstream tests in both solo and subagent
runs (`docs/benchmark-results.md`, including full caveats). Equal-budget Stage 2 across all 16 `lite` libraries is next.

Alpha, macOS-first, Apache-2.0. Much of it was built by its own swarms. Tell me where it breaks.
