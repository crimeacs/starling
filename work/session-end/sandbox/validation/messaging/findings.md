# hcom messaging checks

## Concrete defect: delayed inline acknowledgement crosses stop/resume

The official Linux x86_64 v0.7.31 release reproduced a stale acknowledgement:
an inline receive selected 50 inbox messages, blocked while writing stdout,
and then acknowledged a replacement participant using the same name. Its
cursor advanced from **1 to 52**, although the replacement had never consumed
those messages. The test interleaving uses a small local socket buffer and
waits for the first emitted byte; it does not depend on a timing sleep.

The inspected source is `aannoo/hcom` commit
`47e6d9f94618e695f2e6125c2fe1553149dd62eb`. The release binary predates this
commit despite sharing the version number. The relevant source defect is in
`src/cli_context.rs`: `InlineBatch` carried messages but no participant
incarnation, and `emit` used a name-only acknowledgement.

The patch captures `created_at` **before** fetching unread messages and uses
the existing conditional, forward-only `ack_hook_delivery` operation. A row
removed or replaced during output causes a reported acknowledgement failure;
the replacement's cursor is retained. Reading the incarnation before the
message snapshot is deliberate: a concurrent replacement can cause a retry,
but must not bind an old batch to the new row. Two Rust unit regressions cover
replacement plus retry, and concurrent forward-only acknowledgement.

This uses upstream's existing `created_at` incarnation convention. It is not
a claim that timestamps provide a cryptographic or universally unique epoch.
The later status write remains a separate operation: replacement between a
successful guarded acknowledgement and that status write could change the new
row's displayed status. This patch protects the inbox cursor, not every
status mutation in the process.

## Concrete defect: automatic hook reads bind the generation too late

`src/hooks/common.rs` already guarded its acknowledgement by `created_at`, but
it fetched unread messages first and only captured `created_at` later while
formatting. A stop/resume between those reads made the old batch acknowledge
the replacement row. A missing row during formatting could also produce the
helper's unguarded `created_at=None` form.

The deterministic regression executes that exact read/replace/prepare/commit
sequence through the actual Rust functions. Before the fix it fails: the new
row has **zero unread messages instead of one**. The raw failure is retained
in `hook_baseline_results.json`; `hook-baseline-regression.patch` is only for
reproducing the failing test on the base revision, not a patch to stack with
the final fix.

The final `hook-incarnation.patch` captures the generation before reading,
requires the raw-message helper to receive that `f64`, and always constructs
a guarded acknowledgement. The polling path passes its already captured
generation and keeps its existing check after the inbox read. The legacy
immediate-delivery helper reuses the corrected preparation path.

All **41 tests in `hooks::common::tests` pass**, including the new regression;
see `hook_patched_results.json`. Independent review checked both production
call sites and the required generation argument. As with the inline fix, this
protects cursor/announcement acknowledgement; it does not retract output that
has already reached a stale process or make later status writes atomic.

## Executable checks

`check_messaging.py` runs a supplied **real hcom executable** with isolated
temporary hcom state and an empty environment except fixture settings. It
creates local adhoc identities, sends/receives messages, and inspects their
SQLite state. It never launches Claude, Codex, Antigravity, or model calls.
Update checks are disabled using hcom's `HCOM_UPDATE_VERIFY` setting.

Six checks:

1. Delayed output must not acknowledge a replacement incarnation.
2. Delayed output must not rewind a newer concurrent acknowledgement.
3. Broken output leaves the incoming message unread for retry, while the
   outgoing send has already persisted exactly one event.
4. A capped batch does not skip messages from interleaved senders.
5. A remote reply uses origin ID plus device and inherits the correct thread,
   even when its origin ID collides with a different local message.
6. An unbound UI observer can query the event journal without consuming an
   agent inbox; JSON sends return a receipt without inline receive, while an
   explicit JSON listen consumes the queued message.

The release run has **five passes and one expected regression failure**;
see `release_results.json`. The failure is evidence of the discovered defect,
not a successful patched validation. The patched source run has **six passes**
in `patched_results.json`. Both added Rust unit regressions pass
(`unit_results.json`). All 23 tests in upstream `tests/send_delivery.rs` pass.

Run:

```bash
python3 -B check_messaging.py --binary /absolute/path/to/hcom --report results.json
```

The messaging source patches are `inline-incarnation.patch`
(`src/cli_context.rs`) and `hook-incarnation.patch` (`src/hooks/common.rs`).

## Bounded 50-participant exercise

`campaign.py` registers 50 disposable identities using the actual hcom CLI,
sends three messages to each with up to eight concurrent CLI commands, and
checks each recipient's exact event IDs, text, thread, reply IDs, and final
cursor. All **150 sends and 50 inbox checks passed** in
`campaign_results.json`. There are no coding-agent processes or native
descendants in this exercise. It validates local messaging interleavings,
not the memory or inference capacity of 50 running agents.

```bash
python3 -B campaign.py --binary /absolute/path/to/hcom --report campaign_results.json
```

## First UI integration

Use `hcom send --json` for outgoing messages and store its returned `event_id`
and `delivered_to` receipt. This mode deliberately leaves the caller's inbox
unread. For display, observe the event journal from an unbound control process:

```bash
hcom events --type message --full --last 50
hcom events --follow --full --after-id 123
```

These commands already output JSON Lines; `events` has no `--json` flag.
The follower's saved cursor belongs to the UI. Do not use
`hcom listen --name <native-agent>` as a dashboard read: that consumes the
native participant's incoming messages. Reserve consumptive `listen` for
an explicitly owned delivery path or the controller's own adhoc identity.
The control process should not inherit an agent's hcom identity/binding.

Upstream follow mode polls the shared event journal every 250 ms; use one
follower for the board rather than a follower per participant. Handle its
`{"db_reset":true}` marker by discarding the prior UI cursor. This is not a
zero-polling transport or a versioned public SDK guarantee.

## Delivery semantics that remain relevant

A successful write/flush proves local output delivery, not that an LLM
understood or acted on the message. Concurrent receives may duplicate output;
the cursor is forward-only. A send can persist its outgoing message and then
fail while emitting incoming messages, so an unsuccessful command is not
proof that nothing was sent. Blindly retrying the whole send can duplicate
work; inspect its durable message event and use an explicit reply/acknowledge
when the collaboration needs confirmation.

These checks do not validate macOS native hooks, terminal integrations,
cross-device transport, real provider sessions, or capacity for many running
agents. They isolate a real messaging defect and its neighboring guarantees.
