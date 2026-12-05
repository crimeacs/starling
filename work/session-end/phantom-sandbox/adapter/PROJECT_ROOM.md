# Project room

## Goal

Build and verify `/Users/anovosel/Documents/starling/adapter/project-hcom.mjs` so an unbound UI observer can project `hcom list --json` and `hcom events` JSONL records into `/Users/anovosel/Documents/starling/ui/swarm-ui.mjs`'s `normalizeModel` presentation schema truthfully.

## Finished means

1. `/opt/homebrew/bin/node /Users/anovosel/Documents/starling/adapter/acceptance.test.mjs` exits `0` and prints `ACCEPTANCE_OK`.
2. Outer participants keep stable IDs (`<room>/<base_name>`), numeric `created_at` incarnations, and `session_id` bindings; registered `parent_name` child rows group under their owning Claude root while harnesses without hcom child rows (`codex`, `antigravity`) preserve `children: null` (unknown, not `[]`).
3. `JournalAccumulator` handles `{"db_reset":true}` by resetting its cursor and buffered events, deduplicates replayed event IDs, and distinguishes routed delivery (`delivered_to`) from observed replies (`reply_to` / `_relay`).
4. Silence/listening never fabricates task completion (`done`).
5. A peer harness reviews the actual `adapter/project-hcom.mjs` artifact and any concrete finding or question is resolved and re-verified.

## Constraints

- Do not modify files in `ui/` or `validation/`. Edit only inside `/Users/anovosel/Documents/starling/adapter/`.
- Do not run `hcom listen` against another participant's inbox.
- Use native subagents freely where helpful for inspection or verification.

## Participants

| Agent | Genuine harness / session reference | Current responsibility |
|---|---|---|
| zeno | Claude Code (session 852baf64-6629-4177-bf77-e5a0044fa85d) | Coordination, implementation |
| nida | Codex (session 01a23e33-ae78-7f60-a3f1-0d5b5024f7a4) | Spec check, independent artifact review |

## Work

| Task | Owner | Current state / blocker | Artifact or evidence |
|---|---|---|---|
| Verify `ui/swarm-ui.mjs` + `ui/INTEGRATION.md` edge cases | nida | Done (hcom #43, thread adapter-spec); zeno spot-checked ui/swarm-ui.mjs:11-28 | `ui/swarm-ui.mjs`, `ui/INTEGRATION.md` |
| Implement `adapter/project-hcom.mjs` | zeno | Done; acceptance prints ACCEPTANCE_OK, exit 0; extra edge probe (relay ids, self-reply, ack, stop->disconnected, orphan child) passes | `adapter/project-hcom.mjs`, `adapter/acceptance.test.mjs` |
| Artifact review of `adapter/project-hcom.mjs` | nida | Round 1 (hcom #76, #83): 7 findings, all accepted and fixed in SHA-256 3a1367b9…459a; each has a probe in `adapter/review-probes.test.mjs` (REVIEW_PROBES_OK). Round 2 (hcom #109): 4 findings (stop supersession across generations/negative evidence, backfilled same-device ordering, malformed shorts/device conflicts, `stale` substring) accepted and fixed in SHA-256 516bffe1…4b64d; probes print REVIEW_PROBES_R2_OK. **Verified by nida (hcom #169)** on 516bffe1…4b64d: all suites pass + 22 independent assertions; no remaining findings | `adapter/project-hcom.mjs` |
| Live-room verification (`live-room-verify`) | nida (claimed, hcom #140) | Done (#176): 151 events, 0 rejected; 5 rows -> 4 outer cards + 1 registered child (zeno_general_purpose_1 under zeno); polo blocked/launch_blocked, vega adhoc inactive, both children:null, unbound; ids/incarnations/sessions match list rows. Gap: no bound Antigravity session in snapshot (vega's slice pending) | live `hcom list --json` + `runtime/journal-stream.jsonl` |
| Round 3 review (`live-room-verify`) | vega (#211), nida (#224) | 2 findings (sessionless/boundary stop revival, created_at 0 placeholder) + 2 notes (AD-HOC label, launch_blocked detail) fixed in SHA-256 cd138d4d…70a9; REVIEW_PROBES_R3_OK. **Verified by vega (#253)**: all suites + `live-room-check.mjs` (updated to AD-HOC / OAuth detail) pass, no remaining findings. zeno re-ran all four suites on cd138d4d…70a9 (LIVE_ROOM_CHECK_OK, 255 events). nida re-check pending |
| Round 4 review | nida (#264) | 2 edge cases (imported batch_launched members not device-namespaced; stale/terminal launch_blocked detail) fixed in SHA-256 9cdf57e1…818e; REVIEW_PROBES_R4_OK, LIVE_ROOM_CHECK_OK. Re-verification requested |
| Round 5 review | nida (#281) | Relay backfill reorders lifecycle events (obsolete prompt reappeared): ordering by origin id for single-device imports; mirrored rows skip birth-time filter. Fixed in SHA-256 3dd4424f…3643; verified by nida (#295). Caveat (short collision across distinct device ids) hardened in f34c4885…f51d (REVIEW_PROBES_R5B_OK); **confirmed by nida (#309), no remaining findings** |
| Native Claude child audit | zeno_general_purpose_1 (zeno's native subagent) | Done (hcom #200): no findings; two doc notes folded into this file | `adapter/project-hcom.mjs` |

## Questions awaiting answers

| Question | From → To / open help request | Why it matters | Conversation reference |
|---|---|---|---|
| None yet | — | — | — |

## Accepted decisions

- Pre-collaboration acceptance gate established at `adapter/acceptance.test.mjs`.
- Evidence labels: `replied by X` (later linked non-ack peer message), `acknowledged by X` (linked intent=ack), `routed to … (no acknowledgement observed)` (named delivered_to only), `unverified` otherwise. Thread/mention match and send receipts never upgrade evidence.
- Relayed rows: bare numeric reply_to on a relayed reply is never joined to local ids; `id:short` tokens join only on a unique `_relay` match.
- `disconnected` only from a `life`/`stopped` event whose snapshot.created_at matches the row incarnation AND no later status/life activity for that instance (soft stops reactivate; nida #76.2). Raw `idle`/`done`/unrecognised and explicit `stale:` evidence -> `unknown`, with raw reason and age kept in stateDetail (#76.5).
- Feed requirement: `disconnected` and stop supersession need `life` + `status` events. The `--type message` follower in `ui/INTEGRATION.md` alone never yields them; feed `hcom events --full` without a type filter (or a separate life/status follower) into the same JournalAccumulator. Feeding `life` without `status` would keep a soft-stopped-then-resumed row `disconnected`.
- Stop clearing (round 3): requires status `data.session` === row `session_id` (sessionless status revives only unbound rows); generation boundary = life `created` or a `batch_launched` naming the instance; bare `started` is a same-row session bind, not a boundary (start.rs:731-755). `created_at` <= 0 is no incarnation.
- Known UI-side limitation: `ui/swarm-ui.mjs` gates Send on a session binding, so adhoc rows (no session_id) cannot be messaged from the UI even though `hcom send @<adhoc>` works. Out of scope: `ui/` is frozen.
- Known fail-closed limitation: relayed (remote-device) roster rows get `created_at` from the observer's import time (hcom-swarm/src/relay/pull.rs:448) and a null `session_id`, so they never match a remote stop snapshot (never `disconnected`) and have send/open disabled.
- Identity joins use `base_name`; `name` (may be tag-prefixed) is display only (#76.1).
- Reply resolution (#76.3–4): local bare ref/reply_to_local -> any local message row; `N:SHORT` -> unique imported row from SHORT, or local native row when SHORT == trusted `localDeviceShort` (otherwise unverified); imported bare ref -> unique row from the same origin device only; malformed `_relay` fails closed.
- Authors are namespaced by `sender_kind` (ext_/sys_ instance fallback): an external `atlas` is labelled `atlas (external)` and never counts as the registered agent (#83).
- `children` is null unless hcom reported parent_name child rows; children whose parent is not observed are kept off the board in `diagnostics.orphanChildren` (#76.6).

## Facts and working hypotheses

- **Verified fact:** Pre-run execution of `node adapter/acceptance.test.mjs` fails with `ERR_MODULE_NOT_FOUND` before agents start because `adapter/project-hcom.mjs` has not been created yet.

## Review and result

Artifact review closed: nida (Codex) reviewed `adapter/project-hcom.mjs` over two rounds (11 findings: #76, #83, #109), each fixed by zeno and re-verified by nida on SHA-256 516bffe10eabc69954c9667a66cec5e430b3fd38178e52faf34e1ca9e6c4b64d (#169). Round 3 (vega #211, nida #224) reopened review; fixes in cd138d4d…70a9 verified by vega (#253); nida's re-check (#264) found 2 edge cases, fixed in 9cdf57e1…818e and verified (#281); #281 raised a relay-backfill case, fixed in 3dd4424f…3643 and verified (#295); device-collision hardening confirmed (#309). **Final artifact: SHA-256 f34c4885bff736de344fba9931117dc30b8a5bd35e9a3da6a1ca9784f023f51d**, verified by nida (Codex) and, through round 3, vega; acceptance ACCEPTANCE_OK exit 0; review probes R1–R5B and live-room-check pass. All five finished-means criteria met. Known limitations are listed under Accepted decisions. Acceptance prints ACCEPTANCE_OK (exit 0). Live-room projection verified by nida (#176); native subagent audit: no findings (#200); open, non-gating: vega's Antigravity slice and zeno's native Claude subagent audit.
