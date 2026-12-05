# Session end: build report (@guru), 2026-12-04

This report covers the committed design in `decision.md`: guru's plan as the base, plus lipe's durable end record. lipe's UI and test patch was applied after I read it. The mmof birds and their processes were not touched.

## Files changed

| File | Change |
|---|---|
| `bridge/swarm-end.mjs` (new) | Lifecycle rules. <br>• Durable `runtime/swarm-ends.json` record: `STARLING_SWARM_ENDS_FILE` overrides its location; superseded or reopened records move to `history` and are never deleted. <br>• `resolveSwarmLifecycle`: explicit record → journal `SWARM-END:` rebuild → auto end; reopen on `SWARM-REOPEN:`, on a new goal, or when an auto-ended member comes back. <br>• `memberTerminalState`: a stop counts only when it matches the member's incarnation. <br>• `journalStoppedMembers` + `vanishedSwarmEndRecord`: handle the case where hcom removed the killed rows. |
| `adapter/visual-beats.mjs` | • `settleBoard()`: done stays done; review/doing → `closed`/`unverified`; todo → `closed`/`not-started`; never promotes a card. <br>• `summarizeBoardProgress` counts `closed` cards; on a settled board `pct = round(100·done/total)`. <br>• A `SWARM-END:`/`SWARM-REOPEN:` first line is classified as `sync`, so it never creates a card. |
| `adapter/ams.mjs` | `summarizeAmsHealth({ended})` → `phase: 'ended'`, with no idea-basin or redelegation warnings. `closed` cards are never treated as open work. |
| `bridge/live-starling-server.mjs` | Every stage gets `stage.lifecycle` and `swarms[i].ended`. <br>• An ended swarm's stage shows its frozen, settled board and summary. <br>• The SSE fingerprint includes the lifecycle. <br>• Membership memory (`runtime/swarm-members.json`): when a swarm vanishes and the journal shows every remembered member's latest life event is `stopped`, the bridge records an auto end with the swarm's last board settled. |
| `bridge/multi-swarm.mjs` | An ended swarm stays listed with no roster rows. It is seeded from its record (label, goal, directory). |
| `starling` | • New `./starling end --swarm <id> [--reason] [--as] [--undo] [--force]`: journals `SWARM-END: <reason> [swarm: id]` on thread `<id>-end` to live non-Antigravity members, writes the record, and is idempotent. It never touches processes; the receipt lists `stillRunning`. <br>• `status` reports the lifecycle when the bridge is up and when it is offline (same frozen board). <br>• `verify` gains 2 suites. <br>• The CLI imports `swarm-end` lazily, so the cli-regressions fixture still copies the same files. |
| `adapter/swarm-end.test.mjs` (new) | 7 groups: <br>• mmof 69% arithmetic, then settle to 20%; <br>• no Done promotion; <br>• marker makes no card; <br>• incarnation and vanished-member detection; <br>• record lifecycle (explicit, idempotent, frozen board, empty board stays empty, reopen marker, new goal, journal rebuild, auto end and revert, default swarm never auto-ends); <br>• partition keeps an ended tag-only swarm; <br>• the real kill events #9110/#9111. |
| lipe patch (applied) | `ui/cockpit-client.mjs`, `ui/flock-stage.mjs`, `ui/swarm-ui.mjs`, `ui/flock-stage.test.mjs`, `ui/validate-ui.mjs`, `validation/swarm-end.test.mjs` |

## Evidence

- `./starling verify`: **PASS 12/12**; output in `evidence/verify.txt`.
- **Mutation check.** Each of these broke the unit suite:
  - accepting an unmatched `stopped` on an inactive row as terminal;
  - letting settle move review cards to done.
- **Live demo 1: explicit end** (swarm `sedemo`, two idle Haiku birds, my own):
  - **Before:** live, 65%, Judge, 1/4.
  - **End:** `./starling end --swarm sedemo --reason "demo: work wrapped up"` journaled event #9105, delivered to levi and hazu. The stage then read Ended · 25% verified · 2 closed unverified · 1 not started, with phase `ended`, and the tab read "Ended · 1/4". Both birds were left running (`stillRunning`).
  - **Repeat end:** `alreadyEnded: true`, no new event.
  - **Counterfactual:** `--undo` (#9108) returned exactly to live, 65%, Judge. The record moved to history.
  - Screenshots: `evidence/demo-1-live.png`, `evidence/demo-2-ended.png`.
- **Live demo 2: every bird terminated** (swarm `sedemotwo`):
  - `hcom kill` both birds. hcom deleted the rows at once; the stop events (#9122/#9123) carry no incarnation snapshot.
  - The bridge recorded an auto end: `reason: every member stopped`, `stops: [halo #9122, lava #9123]`. Ended · 25% verified, 0 birds on stage.
  - Board and summary were identical across the live bridge, offline `./starling status`, and a bridge restart.
  - Screenshot: `evidence/demo-3-auto-ended.png`.
- **mmof** after every step: still `live`, 69%, backtrack. kiri and sora are listening, so it is never auto-ended.

## Found while building

- **Real hcom behaviour differs from the design's assumption.** `hcom kill` removes the row and writes a `stopped` life event without the `snapshot.created_at` incarnation stamp. Without the membership memory, a fully terminated swarm vanished (404) instead of ending; that is what happened to demo 1 after the reopen.
- **Incident (mine, fixed).** Importing `live-starling-server.mjs` for a syntax check rewrote `runtime/bridge-ipc.token`, so CLI fast-send to the live bridge returned 400 from about 21:22 to 21:25. I restarted the bridge (21:25, and again for the demo and the parity check). The lesson is saved in claude-note.
- **Ad-hoc `hcom start --as X` from inside a Claude session rebinds that session's identity.** I reclaimed `guru` within about 1 minute; no messages were missed.

## Left as is / out of scope

- Root causes 6 and 7 (status reports read as findings, accepts landing on sibling cards; handle collision) are unchanged, as decided.
- Demo records remain in `runtime/swarm-ends.json`: `sedemotwo` is active, and `sedemo` is in history. Remove them only if the lead wants a clean file.
