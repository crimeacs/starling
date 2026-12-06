# Connect the presentation model

The avatars and compact board read **our normalized UI model**, not an upstream hcom API schema. Rendering and callbacks do not create a live bridge, control execution, or complete tasks. Keep transport in a separate adapter.

## Roster, observation, and sending

Run the adapter as an unbound control process in the selected hcom room, without inheriting an agent's identity variables. Get the roster with:

```sh
hcom list --json
```

It returns one JSON array including `base_name`, `name`, `tool`, `created_at`, `session_id`, `status`, context/detail, binding flags, and `parent_name`. **Listing also runs upstream stale-state housekeeping**, so it is not a passive read. Refresh deliberately, not once per card.

Observe messages without consuming participant inboxes:

```sh
hcom events --type message --full --last 50
hcom events --follow --full --after-id 123 --type message
```

Replace `123` with the UI's saved event ID. Output is JSON Lines; there is no `events --json` flag. A follower polls every 250 ms. Keep event IDs and deduplicate on reconnect. On `{"db_reset":true}`, drop the old cursor and rebuild the snapshot. Reset handling is source-reviewed, not exercised by our probe. The follower probe we ran verified delivery, an unchanged inbox position, and reconnect without replay.

**Never populate the board with `hcom listen --name <native-agent>`:** it consumes that participant's inbox. The UI owns only its observation cursor.

Send addressed messages with JSON output. `-b` uses hcom's human operator identity:

```sh
hcom send -b --json --thread task-17 --intent request @agent-name -- "Please review this task."
```

Replace the example target, thread, and text. Spawn an argv array, not an interpolated shell command. JSON sending leaves incoming messages unread. Keep `event_id` and `delivered_to`: a routing receipt **does not prove reading or action**. Reconcile uncertain sends before retrying. Take `reply_id` from the local event ID or a verified `_relay.id:_relay.short` origin pair; imported local row IDs are not remote reply IDs.

## Identity and honest state

Key each participant, and seed its bird, on room/device plus `base_name`. Display names and tags are labels. Keep `created_at` as the row incarnation and `session_id` separately, and invalidate stale callbacks when either changes. Missing generation evidence must not authorize a destructive action. These are UI rules, not a new upstream identity guarantee.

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

Keep raw status, context/detail, and observation age beside the normalized state. Birds, color, and motion supplement the text. Listening or inactive does not prove descendants finished. Silence does not complete a task. "Blocked" alone does not mean an approval request.

## Children and controls

Claude's registered child rows attach to the root and do not promise a complete nested tree. Codex native children need not be registered separately. Unobserved children are unknown, not zero. Never invent outer participants to fill the board.

`hcom stop` disconnects interactive participation while the harness may keep running, but it can terminate headless process groups. `hcom kill <name> --json` attempts termination; "sent" does not prove every descendant exited. Keep native controls for interrupting a turn. No universal Stop/Pause callback may silently conflate these.

## Verified source and evidence

Source pin: `47e6d9f94618e695f2e6125c2fe1553149dd62eb` in [aannoo/hcom](https://github.com/aannoo/hcom/tree/47e6d9f94618e695f2e6125c2fe1553149dd62eb).

- Roster/state: `src/commands/list.rs::cmd_list`, `src/instance_lifecycle.rs::get_instance_status`, `src/shared/constants.rs`.
- Events/send: `src/commands/events.rs::events_follow`, `src/commands/send.rs::cmd_send`, `src/commands/listen.rs::message_json`.
- Children/control: `src/hooks/claude.rs::ensure_subagent_row`, `src/hooks/codex.rs::is_internal_thread`, `src/hooks/common.rs::stop_instance_inner`, `src/commands/kill.rs::kill_instance`.
- Executed evidence: `../validation/messaging/{patched_results,event_observer_results,campaign_results}.json` (synthetic participants; no claim about native inference or Mac capacity).
