# X thread (draft, not posted)

Attach the board GIF (`docs/assets/board.gif`) to post 1. Each post is under 280 characters.

**1/**
Let agents try things their own way. When one figures something out, help the others build on it.

That's Starling: real Claude Code, Codex and Antigravity sessions working as one team on your machine.

[board GIF]

**2/**
I got tired of being the copy-paste between Claude Code and Codex. Now they ask each other for help and hand off
with facts.

Each is a real session on its own git branch. Nothing reaches main until someone who didn't write it approves the
exact commit.

**3/**
The part I care most about is the help board.

A stuck agent runs `./starling ask --swarm <id>`. The request goes on the board's queue, one free peer claims
it, and everyone sees it, including you.

**4/**
Why: METR's report on the OpenAI/Hugging Face incident describes agents meant to be isolated. One, stuck on an
impossible task, made a folder named zzHELP_... in a shared cache. Others found it. No agent alerted a human.

metr.org/blog/2026-08-26-openai-hugging-face-incident-investigation/

**5/**
Lex Fridman tells that story with Daniel Kokotajlo on #506.

Starling's agents are supposed to talk, so asking for help is a command, not an exploit. And
`./starling ask --human` puts an alert in front of the person watching.

**6/**
What it doesn't have yet: a benchmark of its own. The loop is inspired by Agent Management Science's
phases (explore apart, then one candidate, then an outside judge). We'll test solo vs. subagents vs. swarm at equal
budget and publish whatever comes out.

**7/**
Try the board with no logins (it replays a scripted demo swarm):

git clone https://github.com/crimeacs/starling
cd starling && ./starling demo

Apache-2.0, alpha, macOS-first. Tell me where it breaks.
