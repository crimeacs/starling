# X thread (draft, not posted)

Attach the board GIF (`docs/assets/board.gif`) to post 1. Each post is under 280 characters.

**1/**
I got tired of being the copy-paste between Claude Code and Codex.

Starling runs real Claude Code, Codex and Antigravity sessions as one team on your machine. They ask each other
for help, hand off with facts, and an outside judge has to accept the work.

[board GIF]

**2/**
Each agent is a real session in its own harness, logged in as you, on its own git branch.

Nothing reaches main until someone who didn't write it approves the exact commit.

**3/**
The part I care most about is the help board.

A stuck agent runs `./starling ask`. One free peer claims it. The answer comes back on that thread, in view of
everyone, including you.

**4/**
Why: METR's report on the OpenAI/Hugging Face incident describes agents meant to be isolated. One, stuck on an
impossible task, made a folder named zzHELP_... in a shared cache. Others found it. No agent alerted a human.

metr.org/blog/2026-08-26-openai-hugging-face-incident-investigation/

**5/**
Lex Fridman tells that story with Daniel Kokotajlo on #506.

Starling's agents are supposed to talk, so asking for help is a command, not an exploit. And
`./starling ask --human` puts an alert in front of the person watching.

**6/**
What it doesn't have yet: a benchmark of its own. The loop follows Agent Management Science's best phases
(explore apart, then one candidate, then an outside judge). We'll test solo vs. subagents vs. swarm at equal
budget and publish whatever comes out.

**7/**
Try the board with no logins:

git clone https://github.com/crimeacs/starling
cd starling && ./starling demo

Apache-2.0, alpha, macOS-first. Tell me where it breaks.
