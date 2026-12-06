# Good first issue drafts

Label each one `good first issue`. Each can be done in a scratch checkout. Before filing, check every source
location on the public release commit and replace the links below with permalinks to that commit's lines.

## Make the contribution commands copyable

The worktree, review and merge commands in CONTRIBUTING.md ([Make a change](../../CONTRIBUTING.md#make-a-change)
and [Get it reviewed and merged](../../CONTRIBUTING.md#get-it-reviewed-and-merged)) use unquoted angle brackets for
handles and the reviewed SHA, as in `./starling git review @<your-handle>`. Bash reads them as redirections. With
real arguments, the same Git sequence works in a disposable repository.

Use example handles and a quoted variable for the reviewed SHA, and show where the reader gets that SHA. Check
each shell block with `bash -n`, then run the worktree, review and merge sequence in a disposable repository.

## Complete the rider alert example

The [help board guide](../help-board.md) offers `./starling escalate` as an alternative to `ask --human`. Run
bare, it exits with a usage message that asks for an alert body. Readers need an example they can copy.

Use `./starling escalate -- "Need a decision"` and check it against `./starling escalate --help`. The
[CLI regression suite](../../validation/cli-regressions.test.mjs) shows how to test request parsing in a fixture.

## Offer a path-redacted doctor report for bug issues

In a fixture with a registered swarm, the trust check in `runDoctor` puts the directory in the JSON check detail
(see [bridge/doctor.mjs:146](../../bridge/doctor.mjs#L146)). Anyone sharing their report has to remove those paths
by hand.

Add an opt-in way to redact the checkout path and the registered swarms' trust paths from the JSON report. Start
from the existing doctor tests in [spawn-launch.test.mjs](../../bridge/spawn-launch.test.mjs). Use a fixture with
distinct example paths, and check that the redacted report leaves out those paths but keeps the same check names
and levels. The default report should still show the paths locally.
