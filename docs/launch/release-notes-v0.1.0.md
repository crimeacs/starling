# Starling v0.1.0

The first public alpha. Starling runs Claude Code, Codex and Antigravity sessions on one goal on your machine. A
board shows who is working, who needs help and what passed review.

## Try the demo

```bash
git clone https://github.com/crimeacs/starling.git starling
cd starling
./starling demo
```

The demo replays a scripted swarm on the board. It needs Node and starts no agent sessions.

## Install

You need macOS or Linux, Node 22.13 or newer with `node:sqlite` available, Git 2.38 or newer with a configured
name and email, and a logged-in Claude Code or Codex installation. Antigravity joins only through Google's
official app.

```bash
./install.sh
./starling doctor
```

The installer uses curl to download and verify a matching hcom release asset for macOS or Linux on arm64 or
x86-64. If it cannot use one, it builds hcom with Rust and Cargo. The [README](../../README.md#install) has the
full steps and your first swarm.

## What is in it

A stuck bird posts its blocker to the help board for a free peer to take. When a decision needs a person, a
rider alert reaches you. A handoff carries the facts, the artifact and the next step. If you use worktrees,
Starling's reviewed merge requires the approved commit SHA and a separate approver. See
[the help board](../help-board.md) and [Git flight](../git-flight.md).

## Known limits

Alpha, developed mostly on macOS. When you report a bug, include the failing command and redacted
`./starling doctor --json` output. Tests and patches are welcome. See [contributing](../../CONTRIBUTING.md) and
[private vulnerability reporting](../../SECURITY.md).
