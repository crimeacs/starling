# Good first issue drafts

Label each one `good first issue`. The examples run in a scratch checkout or the scripted demo.

Before filing, confirm each source location on the public release commit and link to that commit's lines with a
permalink.

## Make the contribution commands copyable

The worktree, review and merge examples at [CONTRIBUTING.md:49](../../CONTRIBUTING.md?plain=1#L49),
[CONTRIBUTING.md:65](../../CONTRIBUTING.md?plain=1#L65) and
[CONTRIBUTING.md:71](../../CONTRIBUTING.md?plain=1#L71) use unquoted angle brackets for handles and the reviewed
SHA. Bash reads them as redirections. With real arguments, the same Git sequence works in a disposable repository.

Use example handles and a quoted variable for the reviewed SHA, and show where the reader gets that SHA. Check
each shell block with `bash -n`, then run the worktree, review and merge sequence in a disposable repository.

## Complete the rider alert example

The help board guide at [docs/help-board.md:5](../help-board.md?plain=1#L5) offers `./starling escalate` as an
alternative to `ask --human`. Run bare, it exits with a usage message that asks for an alert body. Readers need an
example they can copy.

Use `./starling escalate -- "Need a decision"` and check it against `./starling escalate --help`. The
[CLI regression suite](../../validation/cli-regressions.test.mjs) shows how to test request parsing in a fixture.

## Document when birds get separate Git worktrees

The Git flight guide at [docs/git-flight.md:3](../git-flight.md?plain=1#L3) says each bird works on its own
branch. The guard in `cmdSpawn` at [starling:2040](../../starling#L2040) creates a worktree only when the
caller passes `--worktree`. The guide already shows the flag in its command table.

Update the introduction to say worktrees are opt-in and merges go through Starling's review. Keep the requirements
for that merge: an exact SHA and an approver other than the author. Check the wording against
[Git flight](../../git/flight.mjs) and the spawn command.

## Call the demo a scripted replay at startup

`./starling demo --no-open --once --port 0` starts the board and prints "A recorded swarm (synthetic, …)". The
fixture is scripted. The startup message is in `runDemoCli` at
[bridge/demo-server.mjs:612](../../bridge/demo-server.mjs#L612).

Change the startup message to say "Scripted demo replay". Keep the duration, loop description and server URL.
Start the demo on an ephemeral port and check that the startup text describes the replay and the board responds.

## Offer a path-redacted doctor report for bug issues

In a fixture with a registered swarm, the trust check in `runDoctor` puts the directory in the JSON check detail
(see [bridge/doctor.mjs:146](../../bridge/doctor.mjs#L146)). Anyone sharing their report has to remove those paths
by hand.

Add an opt-in way to redact the checkout path and the registered swarms' trust paths from the JSON report. Start
from the existing doctor tests in [spawn-launch.test.mjs](../../bridge/spawn-launch.test.mjs). Use a fixture with
distinct example paths, and check that the redacted report leaves out those paths but keeps the same check names
and levels. The default report should still show the paths locally.
