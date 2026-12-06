# Starling retrospective for swarmend

Reviewed 886 events (#8843 through #10654) from the goal that started 2026-12-04T21:15:39.206Z.
Journal SHA-256 `79cab46d35061dd317cc27af7aa12890510f28e4cd341ca27aca4a65d7beac9e`.

# PR proposal — Settle Starling swarms from terminal evidence

Starling should retain a swarm and settle its board when every session enrolled in the current goal has affirmative terminal evidence. The final board should show how much work was verified, including cards beyond the display limit.

I parsed all 886 records from **#8843 through #10654** in 11 chunks and inspected committed Starling code at `3f6aad1`. The export contains three lifecycle records, none recording a stop. The live demo and verifier results below are attributed to their journal reports. I independently checked the remaining lifecycle and board gaps with read-only, synthetic probes.

## What the journal establishes

| Events | Finding |
|---|---|
| #8851, #8936, #8940, #9062 | The original `mmof` board showed 69%, six cards in Review, and two verified. Both explorers reported listening workers. Automatic closure was unwarranted on that evidence. |
| #9105, #9108, #9129, #9176 | The throwaway swarm recorded explicit end and reopen. A second demo reportedly lost its roster rows immediately on termination and initially vanished. The build report cites stop events #9122 and #9123, which are absent from this scoped export. The judge confirmed the reported restart and roster-loss behavior and checked that a listening member kept a fixture live. |
| #9139, #9340, #9386, #9490, #9510, #9520 | A cross-swarm judge request and other message-derived cards inflated the film board. The first pass cleared four visible false blockers. An uncapped replay found more, including a superseded request hidden beyond a board already showing 100%. The final replay reported 27 verified cards, 15 retired cards, and two unreceipted Review rows. |
| #9528, #9537, #9556 | The judge reported flaky live verification. The follow-up reported five passing full runs after changing the timing checks and pinning CLI/HTTP comparisons to a cursor. A deliberately delayed snapshot still failed. |

## Proposed changes

### 1. Keep terminal evidence for each enrolled session

Persist membership by goal and session incarnation as it is enrolled. Keep entries when roster rows disappear. For a stop without an incarnation stamp, require an event newer than the recorded enrollment boundary and no intervening replacement or later evidence of activity. Apply the same identity rule to launch failures. Keep the swarm visible with the specific unresolved members while evidence is incomplete.

The roster-loss demo in #9129 and the stale-incarnation concern in #9033 explain why this matters. The current bridge replaces remembered membership with the visible handles, and the vanished-swarm check accepts a latest stop by handle alone. An in-memory probe also found that an old `launch_failed` can count as terminal for a newer inactive session, even after that session has emitted a status. [bridge/live-starling-server.mjs:2025](/Users/anovosel/Documents/starling/.worktrees/retro-swarmend-57fcb851af89/bridge/live-starling-server.mjs:2025) · [bridge/swarm-end.mjs:132](/Users/anovosel/Documents/starling/.worktrees/retro-swarmend-57fcb851af89/bridge/swarm-end.mjs:132) · [bridge/swarm-end.mjs:262](/Users/anovosel/Documents/starling/.worktrees/retro-swarmend-57fcb851af89/bridge/swarm-end.mjs:262)

**Acceptance check.** Enroll two sessions, remove their rows in separate updates, and restart between updates. A prior-incarnation stop or launch failure, a missing receipt, and a listening replacement each keep the swarm live and identify the unresolved member. With terminal evidence for both current sessions, HTTP, SSE, and offline status return the same retained Ended board. Review work closes as unverified.

### 2. Compute the final result before applying the card limit

Use the uncapped projection for completion checks and the frozen verification totals. Keep ten cards in the stage preview. Expose the IDs and provenance of hidden blockers, and show the verified and unverified counts when offering to end. Persist the final totals with their goal and evidence cursor. If scoped board evidence changes during retrospective review, revalidate it before freezing the result.

In #9490 and #9510, `post-7780` blocked completion beyond the display limit. The committed code now counts hidden message blockers, but closure still receives the capped `stage.board`. An in-memory fixture with ten verified rows and one hidden unreceipted row produced **100%** when settled through the capped projection and **91%** with one closed-unverified card through the full projection. The CLI also reloads status after retrospective review but settles the original snapshot. [adapter/visual-beats.mjs:620](/Users/anovosel/Documents/starling/.worktrees/retro-swarmend-57fcb851af89/adapter/visual-beats.mjs:620) · [bridge/live-starling-server.mjs:1819](/Users/anovosel/Documents/starling/.worktrees/retro-swarmend-57fcb851af89/bridge/live-starling-server.mjs:1819) · [starling:1425](/Users/anovosel/Documents/starling/.worktrees/retro-swarmend-57fcb851af89/starling:1425)

**Acceptance check.** The eleven-row fixture settles to 10 of 11 verified, with one closed unverified, across end, restart, and offline status. A hidden open request blocks completion and names its event. A same-thread supersession retires that request, while a verdict for a different artifact leaves it open. A verification receipt arriving during retrospective review forces revalidation before the end record is written.

### 3. Isolate bridge startup and verification

Publish IPC state only after the bridge successfully binds and owns its runtime directory. Give acceptance fixtures their own runtime state, and keep the existing median latency budgets and cursor-matched comparisons.

In #9065, a second bridge process reportedly replaced live IPC state before failing to bind, interrupting fast-send and dispatch for roughly three minutes. The committed server still publishes IPC state before `listen`. Separately, #9556 reported warm snapshot medians of 25–27 ms and a median wake-up of 1.1 ms. The journal leaves the original failing assertion and stop-to-Ended latency inconclusive. [bridge/live-starling-server.mjs:399](/Users/anovosel/Documents/starling/.worktrees/retro-swarmend-57fcb851af89/bridge/live-starling-server.mjs:399) · [bridge/live-starling-server.mjs:3813](/Users/anovosel/Documents/starling/.worktrees/retro-swarmend-57fcb851af89/bridge/live-starling-server.mjs:3813) · [validation/v2-acceptance.test.mjs:457](/Users/anovosel/Documents/starling/.worktrees/retro-swarmend-57fcb851af89/validation/v2-acceptance.test.mjs:457)

**Acceptance check.** A second bridge attempting to bind an occupied port leaves the first bridge’s IPC and PID state intact and its nonce ping working. On an isolated fixture, five consecutive full runs pass. An injected 100 ms snapshot delay and an AMS mismatch at a fixed cursor each fail their respective check.

### 4. Show which handoff is holding up closure

Attach the handoff event, next owner, and elapsed wait to closure blockers. Reuse Starling’s status and stall projections to distinguish an observed listening interval from a confirmed worker eligible for ready work. Give the lead the uncapped blocker list at the first integration review.

The routing patch was reported ready at #9202. `lipe` reported listening at #9225, and their next scoped record was delivery of the integration report at #9318, **11m24s** later. The uncapped audit was requested only after deployment at #9337 and exposed further reconciliation work at #9386. That interval supports a visible integration wait. Spare quota, off-journal work, and whether another assignment would have shortened the run are inconclusive. The final 41m51s after #9556 include other queue work, such as the goal clock at #10103 and stage stalls at #10565. [bridge/stalls.mjs:38](/Users/anovosel/Documents/starling/.worktrees/retro-swarmend-57fcb851af89/bridge/stalls.mjs:38) · [bridge/orchestration.mjs:104](/Users/anovosel/Documents/starling/.worktrees/retro-swarmend-57fcb851af89/bridge/orchestration.mjs:104)

**Acceptance check.** Replay a patch-ready event, a listening interval, and an integration receipt. The view names the integration owner and computes the wait from the recorded timestamps. Missing worker eligibility remains unknown. A judge verdict still closes only its linked artifact and round.
