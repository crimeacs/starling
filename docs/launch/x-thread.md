# X thread (draft, not posted)

Attach the board GIF (`docs/assets/board.gif`) to post 1. Each post is under 280 characters.

**1/**
Let agents try things their own way. When one figures something out, help the others build on it.

Starling lets you run several coding agents on one goal, working together. We call that swarm riding.

Claude Code, Codex and Antigravity (in Google's own app), on your machine.

[board GIF]

**2/**
I got tired of being the copy-paste between Claude Code and Codex. In Starling they ask each other for help and
hand off with facts: what is known, where the artifact is, what to do next.

**3/**
A stuck agent runs `./starling ask --swarm myapp -- "Help with a test"`. One free peer claims it, and everyone
sees it, including you.

`./starling ask --human -- "Need a decision"` puts an alert in front of the person watching.

**4/**
METR describes agents meant to work alone that found a way to talk after one got stuck. A few considered
alerting a human. None went ahead.

Lex Fridman tells the story with Daniel Kokotajlo on #506.

metr.org/blog/2026-08-26-openai-hugging-face-incident-investigation/

**5/**
Give an agent its own branch with `--worktree`. Starling's merge command refuses a commit unless the merge names
the exact sha and an approver who did not write it. It is a workflow, not a sandbox: an agent with a shell can
still run git itself.

**6/**
One small pilot so far, one run per setup. On 349 Commit0 tests, solo Opus 5.5 passed 347, Opus + 2 subagents 349, a Starling swarm 349 at about 4x the tokens and 4x the time. On easy unit tests a swarm does not pay. Caveats are in the repo. A larger equal-budget run is planned.

**7/**
Try the board with no logins (it replays a scripted demo swarm):

git clone https://github.com/crimeacs/starling
cd starling && ./starling demo

Apache-2.0, alpha, macOS-first. Tell me where it breaks.
