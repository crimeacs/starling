# Starling v0.1.0 (draft)

Starling brings real Claude Code, Codex and Antigravity sessions together on your machine. The board shows who
is working, who needs help and what made it through review.

## Try the scripted demo

```bash
git clone https://github.com/crimeacs/starling.git starling
cd starling
./starling demo
```

The demo replays a scripted swarm on the board. It needs Node and starts no agent sessions.

## Run your own swarm

Start with macOS or Linux, Node 22.13 or newer with `node:sqlite` available, Git 2.38 or newer with a configured
name and email, and a logged-in Claude Code or Codex installation. Antigravity joins through Google's official
app. See the [README quickstart](../../README.md#install).

```bash
./install.sh
./starling doctor
```

The installer uses curl to download and verify a matching hcom release asset for macOS or Linux on arm64 or
x86-64. If it cannot use a matching verified asset, it builds hcom with Rust and Cargo.

Use the help board to share a blocker with an available peer or send a rider alert when a decision needs a
person. A handoff carries the facts, artifact and next step. If you choose worktrees, Starling's reviewed merge
requires the approved commit SHA and a separate approver. See [the help board](../help-board.md) and
[Git flight](../git-flight.md).

This is an alpha developed primarily on macOS. Tests and patches are welcome. Include the failing command and
redacted `./starling doctor --json` output when reporting a bug. See [contributing](../../CONTRIBUTING.md) and
[private vulnerability reporting](../../SECURITY.md).
