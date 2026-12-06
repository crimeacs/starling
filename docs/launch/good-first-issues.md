# Good first issue drafts

Suggested label for each issue is `good first issue`. The examples use a scratch checkout or the scripted demo.

Before filing, confirm each source location on the public release commit and use a permalink to that commit's lines.

## Make the contribution commands copyable

The worktree, review and merge examples at [CONTRIBUTING.md:49](../../CONTRIBUTING.md?plain=1#L49),
[CONTRIBUTING.md:65](../../CONTRIBUTING.md?plain=1#L65) and
[CONTRIBUTING.md:71](../../CONTRIBUTING.md?plain=1#L71) use unquoted angle brackets for handles and the reviewed
SHA. Bash reads them as redirections. Running the Git sequence with real arguments works in a disposable
repository.

Use example handles and a quoted variable for the reviewed SHA. Show where the reader gets that SHA. Check
each shell block with `bash -n`, then try the worktree, review and merge sequence in a disposable repository.

## Complete the rider alert example

The help board guide at [docs/help-board.md:5](../help-board.md?plain=1#L5) gives `./starling escalate` as an
alternative to `ask --human`.
The bare command exits with usage that asks for an alert body. Readers need an example they can copy.

Use `./starling escalate -- "Need a decision"` and verify it against `./starling escalate --help`. The
[CLI regression suite](../../validation/cli-regressions.test.mjs) shows how to check request parsing in a fixture.

## Document when birds get separate Git worktrees

The Git flight guide at [docs/git-flight.md:3](../git-flight.md?plain=1#L3) says each bird works on its own
branch. The guard in `cmdSpawn` at [starling:2040](../../starling#L2040) creates a worktree when the caller supplies
`--worktree`. The guide already shows the flag in its command table.

Update the introduction to describe opt-in worktrees and the reviewed merge through Starling. Keep the exact
SHA and separate approver requirements for that merge. Check the wording against [Git flight](../../git/flight.mjs)
and the spawn command.

## Call the demo a scripted replay at startup

Running `./starling demo --no-open --once --port 0` starts the board and prints “A recorded swarm (synthetic, …)”.
The fixture is scripted. The startup message is in `runDemoCli` at
[bridge/demo-server.mjs:612](../../bridge/demo-server.mjs#L612).

Use “Scripted demo replay” in the startup message. Keep the duration, loop description and server URL. Start
the demo on an ephemeral port and verify that the startup text describes the replay and the board responds.

## Offer a path-redacted doctor report for bug issues

In a fixture with a registered swarm, the trust check in `runDoctor` includes the directory in the JSON
check detail. See [bridge/doctor.mjs:146](../../bridge/doctor.mjs#L146). Someone sharing their report currently
has to remove those paths by hand.

Add an opt-in way to redact the checkout path and registered swarm trust paths from the JSON report. Start
with the existing doctor tests in [spawn-launch.test.mjs](../../bridge/spawn-launch.test.mjs). Use a fixture with
distinct example paths and check that the redacted report omits those paths while keeping the same check names
and levels. The existing report should still show the paths locally.
