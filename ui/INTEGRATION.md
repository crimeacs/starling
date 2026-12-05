# Connect the presentation model

The bird avatars and compact board consume **our normalized UI model**, not an upstream hcom API schema. Rendering and callbacks do not establish a live bridge, execution control, or task completion. Keep transport in a separate adapter.

## Roster, observation, and sending

Run the adapter as an unbound control process in the selected hcom room; do not inherit an agent's identity variables. Obtain the current roster with:

```sh
hcom list --json
```

This returns one JSON array, including `base_name`, `name`, `tool`, `created_at`, `session_id`, `status`, context/detail, binding flags, and `parent_name`. **Listing performs upstream stale-state housekeeping**; it is not a strictly passive database read. Refresh deliberately instead of polling once per card.

Observe messages without consuming participant inboxes:

```sh
hcom events --type message --full --last 50
hcom events --follow --full --after-id 123 --type message
```

Replace `123` with the UI's saved event ID. These emit JSON Lines; there is no `events --json` flag. One follower polls every 250 ms. Retain IDs and deduplicate on reconnect. Handle `{"db_reset":true}` by invalidating the old cursor and rebuilding the snapshot; reset handling is source-reviewed, not exercised by our probe. The executed follower probe verified delivery, unchanged inbox position, and reconnect without replay.

**Never populate the board using `hcom listen --name <native-agent>`:** it consumes that participant's inbox. The UI owns only its observation cursor.

Send explicitly addressed messages using JSON output; `-b` selects hcom's human operator identity:

```sh
hcom send -b --json --thread task-17 --intent request @agent-name -- "Please review this task."
```

Replace example targets/thread/text. Spawn an argv array, not an interpolated shell command. JSON sending leaves incoming messages unread. Retain `event_id` and `delivered_to`; a routing receipt **does not prove reading or action**. Reconcile uncertain sends before retrying. Normalize `reply_id` from the local event ID or verified `_relay.id:_relay.short` origin pair; imported local row IDs are not remote reply IDs.

## Identity and honest state

Use room/device plus `base_name` for the participant key and deterministic bird seed; display names/tags are labels. Preserve `created_at` as the row incarnation and `session_id` separately. Invalidate stale callbacks when either incarnation or provider-session binding changes. Missing generation evidence must not authorize a destructive action. These are UI rules, not a new upstream identity guarantee.

Suggested presentation mapping:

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

Keep raw status/context/detail and observation age alongside the normalized state. Birds, color, and motion supplement explicit text. Listening/inactive does not prove descendants finished; silence does not complete a task. “Blocked” alone does not identify an approval request.

## Children and controls

Claude's registered child rows attach to the root; they do not promise a complete nested tree. Codex native children need not be separately registered. Unobserved children remain unknown, not zero; never invent outer participants to fill the board.

`hcom stop` disconnects interactive participation while its harness may keep running, but can terminate headless process groups. `hcom kill <name> --json` attempts termination; “sent” is not proof every descendant exited. Preserve native controls for interrupting a turn. No universal Stop/Pause callback may silently conflate these meanings.

## Verified source and evidence

Source pin: `47e6d9f94618e695f2e6125c2fe1553149dd62eb` in [aannoo/hcom](https://github.com/aannoo/hcom/tree/47e6d9f94618e695f2e6125c2fe1553149dd62eb).

- Roster/state: `src/commands/list.rs::cmd_list`, `src/instance_lifecycle.rs::get_instance_status`, `src/shared/constants.rs`.
- Events/send: `src/commands/events.rs::events_follow`, `src/commands/send.rs::cmd_send`, `src/commands/listen.rs::message_json`.
- Children/control: `src/hooks/claude.rs::ensure_subagent_row`, `src/hooks/codex.rs::is_internal_thread`, `src/hooks/common.rs::stop_instance_inner`, `src/commands/kill.rs::kill_instance`.
- Executed evidence: `../validation/messaging/{patched_results,event_observer_results,campaign_results}.json`; synthetic participants, no native inference or Mac capacity claim.
