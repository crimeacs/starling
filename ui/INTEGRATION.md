# Feed the board from hcom

The board renders **our normalized UI model**, not an upstream hcom API schema. You write a small adapter that reads hcom, builds the model, and carries out sends. Rendering the board and its callbacks do not create a live bridge, control execution, or complete tasks.

Run the adapter as an unbound control process in the selected hcom room. Do not let it inherit an agent's identity variables.

## Read the roster

```sh
hcom list --json
```

This returns one JSON array. Each entry has `base_name`, `name`, `tool`, `created_at`, `session_id`, `status`, context/detail, binding flags, and `parent_name`. Listing also runs upstream stale-state housekeeping, so it is not a passive read. Refresh when you need to, not once per card.

## Watch messages

```sh
hcom events --type message --full --last 50
hcom events --follow --full --after-id 123 --type message
```

Both print JSON Lines; there is no `events --json` flag. Replace `123` with the UI's saved event ID. A follower polls every 250 ms. Keep event IDs and drop duplicates after a reconnect. On `{"db_reset":true}`, discard the old cursor and rebuild the snapshot.

We ran the follower in a probe. It delivered messages, left inbox positions unchanged, and reconnected without replay. Reset handling was reviewed in source but not exercised.

Never fill the board with `hcom listen --name <native-agent>`. It consumes that participant's inbox. The UI owns only its own observation cursor.

## Send

```sh
hcom send -b --json --thread task-17 --intent request @agent-name -- "Please review this task."
```

`-b` sends as hcom's human operator identity. Replace the example target, thread, and text, and spawn an argv array, not an interpolated shell command. Sending with JSON output leaves incoming messages unread.

Keep `event_id` and `delivered_to` from the result. They show the message was routed, **not that anyone read it or acted on it**. Reconcile an uncertain send before retrying. Take `reply_id` from the local event ID or a verified `_relay.id:_relay.short` origin pair. An imported local row ID is not a remote reply ID.

## Map participants to the model

Key each participant on room/device plus `base_name`, and seed its bird from the same key. Display names and tags are only labels. Store `created_at` as the row's incarnation and `session_id` beside it. When either changes, callbacks captured earlier are stale. Never allow a destructive action without generation evidence. These are rules for this UI, not a new upstream identity guarantee.

Suggested labels:

| Evidence | Text label |
|---|---|
| `launching` | Starting |
| `active` | Working |
| `listening` | Listening |
| `blocked` | Blocked |
| `inactive` | Inactive |
| `error` | Error |
| Recorded participation stop | Disconnected |
| Missing, stale, or unrecognized evidence | Unknown |

Keep the raw status, context/detail, and observation age next to the label. The bird, its color, and motion supplement the text. Listening or inactive does not mean descendants finished. Silence does not complete a task. "Blocked" alone does not mean the agent is waiting for approval.

Claude's registered child rows attach to the root, but they are not a complete nested tree. Codex native children need not be registered at all. Show children you have not observed as unknown, not zero, and never invent outer participants to fill the board.

## Stop and kill are different

`hcom stop` disconnects interactive participation while the harness may keep running, but it can terminate headless process groups. `hcom kill <name> --json` attempts termination, and "sent" does not prove every descendant exited. Interrupting a turn is a native control in each harness. Do not offer one Stop or Pause callback that hides these differences.

## Sources

Source pin: `47e6d9f94618e695f2e6125c2fe1553149dd62eb` in [aannoo/hcom](https://github.com/aannoo/hcom/tree/47e6d9f94618e695f2e6125c2fe1553149dd62eb).

- Roster/state: `src/commands/list.rs::cmd_list`, `src/instance_lifecycle.rs::get_instance_status`, `src/shared/constants.rs`.
- Events/send: `src/commands/events.rs::events_follow`, `src/commands/send.rs::cmd_send`, `src/commands/listen.rs::message_json`.
- Children/control: `src/hooks/claude.rs::ensure_subagent_row`, `src/hooks/codex.rs::is_internal_thread`, `src/hooks/common.rs::stop_instance_inner`, `src/commands/kill.rs::kill_instance`.
- Executed evidence: `../validation/messaging/{patched_results,event_observer_results,campaign_results}.json`, from synthetic participants. They make no claim about native inference or Mac capacity.
