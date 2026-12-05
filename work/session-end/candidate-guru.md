# CANDIDATE (guru): add an explicit, journaled swarm end, and settle the board when a swarm ends

Author: @guru (swarmend-guru), 2026-12-04. Read-only exploration: I edited no code and did not touch mmof's processes.

## 1. Reproduction from real data (mmof)

`curl -s 'http://127.0.0.1:4399/api/snapshot?swarm=mmof'` → `stage.summary`:
`{total:10, todo:2, doing:0, review:6, done:2, blocked:4, pct:69}`, `ams.phase: "backtrack"`. This matches the founder's screenshot exactly.

**Board, card by card (`stage.board`):**

| card | lane | badge | progress | what really happened (journal) |
|---|---|---|---|---|
| post-3672 API Bls | done | ✓ | 100 | judged by sora |
| post-4553 (7B judge) | done | ✓ | 100 | sora VERDICT: ACCEPT #4773 |
| post-4551 (7A judge) | review | ! | 75 | kiri gave VERDICT: ACCEPT at #4585. Titan's #4809 "Wave 7 is LIVE … 0 failed" was then read as an objection |
| post-4720 Brti Settlement | review | ! | 75 | kiri re-froze it (#4757). Its ACCEPT #4773 landed on the sibling card post-4553 |
| post-4440 Polymarket Intl | review | ! | 75 | idea-basin flag from "objections" #4489 and #4689, which are kiri's own re-freeze reports |
| post-3448 Econ Upstream | review | ! | 75 | idea-basin flag. Titan's "Wave 6 LIVE" report #4303 was counted as an objection |
| post-4305 / post-4307 | review | ⇄ | 85 | explore-phase CANDIDATEs, superseded by the prove dispatches #4438/#4440 and never closed |
| post-4438 / post-4750 | todo | – | 10 | build requests that were done (#4534, #4757), but the card never moved |

The 69% is arithmetic: (2×100 + 4×75 + 2×85 + 2×10) / 10 = 690/10 = **69**.

**Who is actually running:**
- **titan** (the Antigravity lead, conv 28e96fc2) has been `RUN_STATE_IDLE`, i.e. `rawState: inactive`, since **#5215, 13:55:13Z**. Twelve milliseconds later it posted **#5216**: *"Starling Swarm [mmof] session complete! All 7 waves are committed & live … standing down cleanly!"*
- **mmof-kiri** (claude, pid 55885 tree) and **mmof-sora** (codex, pid 55932) are **still alive**. hcom shows them `listening`, idle since 13:55:31Z. What the founder terminated was the lead's session. The birds' processes were not terminated.
- There have been no mmof messages since #5216.

## 2. Root causes (file:line)

1. **Starling has no concept of a swarm ending.** No code path, field or CLI command for "ended" exists. A grep for ended/endedAt/terminated in `bridge/`, `adapter/` and `ui/` returns nothing. The CLI table in `starling:1945-1990` has `up/spawn/dispatch/…/reset`, but no `end`. The lead's explicit stand-down (#5216) is ordinary prose to the adapter. With no end state, every open card stays open forever.
2. **Review is weighted as 75–85% progress, and nothing settles it.**
   - `adapter/visual-beats.mjs:579-584` (`cardProgress`): review = 75 (or 85).
   - `adapter/visual-beats.mjs:586-597` (`summarizeBoardProgress`): averages those weights.
   - A swarm that stops with cards in Review is therefore frozen mid-bar at a number that is neither progress nor verification.
3. **Phase stays "Backtrack" because the idea-basin rule counts open cards.** `adapter/ams.mjs:1011-1028`: `phase = ideaBasinCards.length ? 'backtrack' : …`, over `open = lane !== done && !== cancelled`. Because no card can close, Backtrack never clears.
4. **The status pill has only Live, Idle, Stalled and Done.** `ui/cockpit-client.mjs:403-410`:
   - "Done" requires `unfinished === 0`, which is unreachable when cards are unverified.
   - Otherwise the pill shows Idle, or "Stalled" after 3 minutes with 0 active agents.
   - "Ended" cannot be expressed.
5. **The Antigravity run state is mapped to "listening".** `bridge/live-starling-server.mjs:903-907` (`mapRunState`): `RUN_STATE_IDLE → 'listening'`. A lead that has stood down looks the same as a lead waiting for input.
6. **Contributing cause: status reports are misread as objections.**
   - `adapter/visual-beats.mjs:105-112` (finding heuristics) and `:806-811` (`archiveEvidence` → `objections`).
   - The misread reports: "LIVE … 0 failed / NO_HALT", "RE-FROZEN", and BLS telemetry containing "HALTs".
   - Effects: 4 false "!" warnings (`summary.blocked=4`), both idea-basin flags (so Backtrack), and a reopened accepted card (post-4551).
   - Accepts also attach to sibling cards (post-4720 vs post-4553).
   - This is a separate bug. It should get its own task, not be mixed into session-end.
7. **Hazard for any detector: hcom handles are reused.**
   - An unrelated ad-hoc `titan` (launch_failed in ~/Documents/starling, events #8739-8758) is merged into mmof.
   - Its `life stopped (inactive_cleanup)` #8749 and status #8758 set mmof's `stage.lastBeatAt` (`live-starling-server.mjs:1599`) to 01:44Z, and also the goal-epoch `anchor.id 8758` in `runtime/goal-epochs.json`.
   - A handle-keyed "all birds stopped" detector would be fooled.

## 3. Devil's advocacy against my own first idea

**My first idea** was: detect that every bird is stopped, then auto-end the swarm.

**Why it fails mmof:**
- kiri's and sora's processes are alive and `listening`. Detection never fires.
- The constraint "live swarms must not be ended by detection" forbids loosening it to "idle for N hours".
- The founder's case would still show 69% after the fix.

So detection can only be the secondary path. The primary path has to be an **explicit end**, and the lead's stand-down should prompt it.

**A second trap** is to retire open cards as `cancelled`. That lane is excluded from the totals (`summarizeBoardProgress` counts only todo/doing/review/done), so mmof would become 2/2 = **100%**. That is a lie: it hides unverified work. Rejected.

**A third trap** is to regex the lead's prose ("session complete", "standing down") into an automatic end. That is too fuzzy to end anything on its own. It may only *suggest* an end.

## 4. Design

### 4a. How a swarm ends

- **Explicit end (primary):** `./starling end [--swarm <id>] [--reason "..."] [--as <handle>]`
  - It appends one hcom message on the swarm's lead thread with a parseable marker, `SWARM-END: <reason>`. The journal stays the source of truth: the end is additive, replayable and visible in Replay, and no history is deleted.
  - It also writes a cache entry `runtime/swarm-ends.json[swarmId] = {endedAt, endedBy, reason, eventId, goalGen}`, so the server does not have to rescan.
  - It does **not** kill processes. An optional `--stop-birds` may run `hcom kill` on that swarm's birds. It is never the default and is never used on mmof here.
  - `./starling end --undo` (or a new goal epoch, `goalGen` bump) reopens the swarm.
- **Detection (secondary):** auto-end with `source: 'all-stopped'` only when **every outer roster incarnation** of the swarm is terminal:
  - hcom `life stopped`, or `inactive` with a dead process for its `session_id`/`created_at`;
  - Antigravity conversations that are not RUNNING.
  - It is keyed by incarnation (session id + created_at, as in `adapter/project-hcom.mjs:315-327`), never by handle. That rules out the titan collision.
  - It reverts automatically if any incarnation of the swarm becomes active again.
- **Suggestion state (the mmof case):** when the lead is inactive or IDLE, its last message is a stand-down, and no message has arrived for at least 30 minutes, then `lifecycle.state = 'quiet'`. The pill reads "Lead stood down · 12h", with a one-line hint: `./starling end --swarm mmof`. Nothing is closed automatically.

### 4b. What the stage shows when ended

The server computes `stage.lifecycle = {state: 'live'|'quiet'|'ended', endedAt, endedBy, reason, source}`. A pure adapter function then applies `settleBoard(board, lifecycle)` to the stage copy only, the same way the live-board projection already works (`live-starling-server.mjs:1543-1585`).

- **Pill:** "■ Ended · 12h ago" (no live dot, no Stalled, no amber), with a tooltip giving the reason and who ended it.
- **AMS capsule:** `phase: 'ended'`. Backtrack, idea-basin and loop warnings are suppressed after the end because no work returns. The archived objections stay inspectable.
- **Cards** become a closed variant (`settled: true`). They keep their last lane in `closedFrom`, so history is preserved:
  - `done` stays **Done ✓**, and only verified cards are Done;
  - `review` and `doing` become **Closed · unverified** (hatched, muted, with the badge "unverified");
  - `todo` becomes **Closed · not started**.
- **Unverified Review cards are never moved to Done.** They are counted visibly in the summary.

### 4c. What the % means at the end

While live, the % stays the weighted progress. When ended, `summarizeBoardProgress(board, {ended: true})` returns `{verified, unverified, notStarted, settled: true, pct: round(100·done/total)}`, and the header reads **"Ended · 20% verified · 2 of 10"**. The bar becomes a full-width *settled* bar: green verified, hatched unverified, grey not started. It reads as finished, not stuck mid-way, without inflating verification.

The fix for root cause 6 will honestly raise mmof's number (7A and 7B were accepted), but that belongs to a separate task.

### 4d. Tests (regression and counterfactual)

- `adapter/*.test.mjs`, `settleBoard`, mmof-shaped fixture: before the end 69% backtrack; after the end 2 done, 6 closed-unverified, 2 not-started, pct 20, phase `ended`, and no card with lane `done` unless it was done before.
- Explicit end replay: the `SWARM-END:` event round-trips through JSON, and the board survives `distillBoardCards` replay unchanged.
- Detection: all incarnations stopped → ended. **Counterfactual:** the same fixture with one bird `listening` and a live session → stays `live`/`quiet`, and nothing is closed.
- Handle collision: an unrelated `titan` incarnation that stopped does not count toward mmof's all-stopped.
- `--undo` or a goal-gen bump reopens the swarm, and the board returns to its pre-end lanes.
- UI: `validate-ui.mjs` shows the pill "Ended" and never "Stalled"/"Done" when `lifecycle.state === 'ended'`.
- `./starling verify` passes.

**Counterfactual probe for the judge:** delete the `runtime/swarm-ends.json` entry and filter out the `SWARM-END` event. mmof must return to exactly `pct 69 / backtrack`, which proves the end state, and nothing else, settles the board.

## 5. Fallback alternative (distinct)

**Freeze and label, with no card transitions.** `./starling end` records the end in `runtime/swarms.json[swarmId].ended` only, not in the journal. The server leaves the cards untouched and adds `stage.lifecycle`. The UI then overlays a frozen "Ended" state on the board:
- the pill reads "Ended";
- the % is replaced by "2/10 verified · 8 left unverified";
- the Backtrack capsule is hidden;
- the open lanes are dimmed with an "unverified at end" caption.

This means less adapter work and no replay semantics. The cost: the end is not in the journal, so Replay does not show it, and the open cards keep their in-progress lanes; only the overlay explains them.

## 6. Out of scope, recommended follow-ups

- Root cause 6: classifying status reports as findings, and accepts landing on sibling cards. It needs its own task with the mmof events #4303, #4585, #4689, #4757, #4773 and #4809 as fixtures.
- Root cause 7: per-incarnation event scoping for `lastBeatAt` and goal-epoch anchors.
- The swarm skill playbook should teach leads to run `./starling end` (or emit `SWARM-END:`) when they stand down.
