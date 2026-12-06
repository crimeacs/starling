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
idea behind Starling, and the rest of this post is how it works.

I use Claude Code and Codex every day, and I kept being the message bus between them: copy this error to the
other one, paste that answer back, decide who checks whose work. Starling is the tool I built to stop doing that.

It runs real sessions of the harnesses you already use, each logged in as you, as one swarm on your machine.
They talk over hcom, a local message bus for coding agents. You watch it on a live board
in the browser.

The parts that turned out to matter:

- A help board. A stuck agent runs `./starling ask --swarm myapp -- "Help with a failing test"`: the request goes on the board's
  queue, one free peer claims it, and everyone can see it. METR's write-up of the OpenAI/Hugging Face incident describes isolated agents
  that improvised a message board out of folder names in a shared cache, starting with one stuck agent's folder
  called `zzHELP_...`. In METR's transcript review, a few agents considered alerting a human and none of those
  agents went ahead. Starling's agents are meant to talk, so asking for help is a
  command, every scoped request lands on the board you are watching, a bird that stalls gets a help card opened for
  it, and `./starling ask --human -- "Need a decision"` goes straight to you.
- Handoffs with facts: what is known, where the artifact is, what to do next.
- An outside judge. In Starling's reviewed workflow, a judge who did not build the change approves an exact commit.
- Separate branches. Spawn with `--worktree` to give an agent its own branch. Starling's merge command requires
  another agent's approval of the exact commit going into main.

Try the board without logging in to anything: `git clone https://github.com/crimeacs/starling && cd starling && ./starling demo`. It
replays a synthetic, scripted swarm: nothing runs and nothing is sent. A real swarm needs Node 22.13+, git and one logged-in harness. `./install.sh`
downloads a checksum-verified hcom binary on macOS or Linux when a matching asset is available. If it cannot
download and verify one, it builds hcom with Rust, which took about 11 minutes and 760 MB on my laptop.
Then `./starling up --swarm myapp --dir ~/code/myapp --goal "..."`.

What it is not: it has no benchmark result yet. The loop is inspired by Agent Management Science's phases
(explore apart, commit to one candidate, outside judge), whose numbers come from their own settings, not ours, and METR's November update found
swarms help on some tasks and hurt on others. Our benchmark plan compares a solo agent, an agent with subagents
and a swarm at equal budget, and we will publish the result either way.

Alpha, macOS-first, Apache-2.0. Much of it was built by its own swarms. I'd like to hear where it breaks for you.
