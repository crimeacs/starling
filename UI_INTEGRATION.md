# Smallest useful Swarm adapter

> **Archived design proposal.** See [the current board and component demos](ui/README.md).

Keep the first adapter narrow: discover actual participants, show their requests and replies, link task artifacts, and offer only controls whose behavior has been verified for that session. The existing Google pane remains the preferred renderer. This package does not implement its mixed-harness bridge.

## Native character and interaction reference

[ui/README.md](ui/README.md) describes the included component; open [ui/demo.html](ui/demo.html) for a self-contained, simulated preview. [ui/starling.mjs](ui/starling.mjs) draws the simplified characters with SVG or Canvas primitives. [ui/swarm-ui.mjs](ui/swarm-ui.mjs) demonstrates compact rows, stable selection, task and review detail, a bounded conversation, reported children, and action callbacks. It needs no bitmap assets or background animation timer.

The component's identity is `(stable id, incarnation, native session id)`. Selection, drafts, pending sends, and feedback belong to that identity. Replacing a session clears the old selection; asynchronous receipts do not attach themselves to the replacement. The backend must still revalidate the captured identity before an external action. The demo's send result explicitly says no agent received it; a real routed receipt is distinct from acknowledgement or completed work. Open-session is disabled until a real callback is supplied. Native interrupt/approval controls remain in the harness.

Reuse these decisions within verified Swarm-pane surfaces. The offline component is a reference, not a claim of installed-pane compatibility. Its schema is our presentation model, not hcom's wire format. [ui/INTEGRATION.md](ui/INTEGRATION.md) gives exact source-reviewed CLI and identity mappings, including unknown children and the housekeeping side effects of `hcom list`.

## Display without consuming messages

From an unbound control process, query the journal or follow new events:

```sh
hcom events --type message --full --last 50
hcom events --follow --full --after-id 123
```

Replace `123` with the last journal ID actually retained by the UI; it is an example, not a required starting cursor. `events` emits JSON Lines already and has no `--json` flag. Use one follower, not one per agent. Upstream follow mode polls every 250 ms. A `{"db_reset":true}` record invalidates the old UI cursor. Bound retained/visible history and load detail when needed.

The actual CLI query and follower were exercised on Linux. A dedicated observer probe received a message, disconnected, then restarted from its saved event ID and received a message sent while offline without replaying the prior event. The participant's inbox cursor remained unchanged throughout. See `validation/messaging/event_observer_results.json`. The database-reset marker remains source-reviewed and was not exercised by this probe.

Do not inherit a native participant's hcom identity into the observer. Do not use `hcom listen --name <native-agent>` to populate the board; that is consumptive delivery. Reserve it for an explicitly owned inbox path.

For sending, use hcom's JSON send mode and keep the returned event ID and recipient receipt. This path leaves incoming messages unread. Show whether the peer acknowledged or acted separately. When a send outcome is uncertain, reconcile the event before retrying the whole action. `validation/messaging/findings.md` contains the actual CLI evidence.

## Controls need distinct meanings

| Intended user action | Reviewed hcom/native behavior | UI consequence |
|---|---|---|
| Stop interactive participation | `hcom stop` retires hcom bindings/control state and registered child rows, while an interactive PTY process can continue running. | Do not label this as interrupting or finishing the native task. |
| Stop a headless participant | The same command can terminate an owned process group, escalating on Unix after up to two seconds if the tracked leader remains alive. | Inspect session mode; do not present this as harmless disconnection. |
| Terminate a tracked process | `hcom kill <name> --json` attempts supported pane closure and process-group termination. Missing/untracked PID paths differ. | Its `sent` result means signal delivery, not proof that every descendant exited. |
| Interrupt the current native turn | Preserve the harness's native control. Raw terminal injection is not a provider-neutral turn cancellation API. | Keep the native terminal/control reachable; do not invent a universal pause guarantee. |

These are source-reviewed semantics at the pinned revision, not live Mac control tests. Sources: [stop command](https://github.com/aannoo/hcom/blob/47e6d9f94618e695f2e6125c2fe1553149dd62eb/src/commands/stop.rs), [stop implementation](https://github.com/aannoo/hcom/blob/47e6d9f94618e695f2e6125c2fe1553149dd62eb/src/hooks/common.rs), [kill command](https://github.com/aannoo/hcom/blob/47e6d9f94618e695f2e6125c2fe1553149dd62eb/src/commands/kill.rs), [terminal control](https://github.com/aannoo/hcom/blob/47e6d9f94618e695f2e6125c2fe1553149dd62eb/src/terminal.rs).

## Keep the first conversation useful

An open help request can be an ordinary existing room message; a peer claims it and continues in its thread. The shared brief contains the goal, acceptance check, current ownership, verified findings, working hypotheses, and decisions. A compact handoff links artifacts and identifies the next action. This does not require a new scheduler, role framework, or dashboard.

Render native children according to actual provider evidence. Codex children remaining inside their native harness is valid; Claude's hcom rows attach to the root and do not promise a full nested tree. Do not create fake outer agents to fill the pane or infer task completion from silence.
