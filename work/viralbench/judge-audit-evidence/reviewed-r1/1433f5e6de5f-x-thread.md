# X thread (draft, not posted)

Attach the board GIF (`docs/assets/board.gif`) to post 1. Each post is under 280 characters.

**1/**
Let agents try things their own way. When one figures something out, help the others build on it.

Starling runs real Claude Code and Codex sessions, plus Antigravity through Google's official app, as one team on your
machine.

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
Nothing merges on its author's word. Give an agent its own branch with `--worktree`. Starling's merge command
takes a commit into main only after another agent approves that exact commit.

**6/**
Stage 1 pilot (349 held-out Commit0 tests): solo 347/349 (173k tok), subagents 349/349 (438k), swarm 349/349 (672k). Solo is ~4x cheaper near unit-test ceiling, while the outside judge caught silent query-cache bugs both others shipped. Equal-budget Stage 2 next.

**7/**
Try the board with no logins (it replays a scripted demo swarm):

git clone https://github.com/crimeacs/starling
cd starling && ./starling demo

Apache-2.0, alpha, macOS-first. Tell me where it breaks.
