# Phantom cards after swarm delivery

## Reproduction

At journal cursor `9147`, the live `swarmfilm` snapshot showed 80%, 6/10 verified, two To do cards, and two Review cards. Every open card had a `post-` ID. The live `mmof` control showed 69%, 2/10 verified, two To do, six Review, four flagged, and lifecycle `live`.

| Swarmfilm card | Journal evidence | Required disposition |
|---|---|---|
| Report Guru, `post-9136…` | `#9136` is the `session-end` outside-judge request to `filmjudge`. The active room for that thread is under `work/session-end`. | Show the request in `swarmend` alone. |
| Phase Work, `post-8703` | `#8710` directly replies to `#8703` with the judge's review and counterfactual. `#8841` records the final ACCEPT on the same thread and references `#8710`. | Retire the answered request card from open work. Preserve the judgment as evidence on the proper deliverable. |
| Chosen Work, `post-8588…` | `#8588` carries the same task tag as the verified Work row “Pick best sky take per shot”. `#8706` confirms the sky picks via a linked report. The dispatched output path differed from the row's artifact path. | Match the exact tagged task and preserve one Work card and its receipt. |
| Work Item, `post-8090` | The complete body of `#8090` is `OPEN HELP REQUEST: --help`. | Keep the message in the journal and suppress the help request projection. |

## Ownership (agreed #9150/#9152/#9164)

- **@lipe**: implementation step 1 (thread to swarm routing in `bridge/multi-swarm.mjs`, plus the map plumbing for fast-beat SSE in `bridge/live-starling-server.mjs`), routing tests, the `cockpit-client` hint rendering, and the before/after table. Delivered as a patch, which @guru reads and applies.
- **@guru**: steps 2 to 4 in `adapter/visual-beats.mjs` and the lifecycle `complete` hint (`bridge/swarm-end.mjs` + server), root cause 6 (status reports classified as findings), and the adapter tests.

## Guru: concrete rules (steps 2-4 and root cause 6)

These rules run as a reconciliation pass in `distillBoardCards`, after the replay and before the visible-card cap. Each closure is written as a replay checkpoint on the card (`card.replay.checkpoints`), so live, replay and JSON round-trip boards agree. The projection is replayed again when anything changes.

- **R1, Work-row merge.** A `post-` card merges into a Work-table card when:
  - its task tag (`[task: …]` or the card detail) equals the row's task, case and space folded; or
  - its request was answered (reply chain, or a later message on the request's thread from one of its recipients) by an event that the row's State cites (`done #N`).
  
  The post card retires with `lane: 'cancelled'` and `mergedInto: <work card id>`, so it leaves the totals. The row stays the single source of truth. A merge applies only to a uniquely matched row.
- **R2, answered request.** A `post-` card that came from a request (dispatch, judge request or help) closes **done ✓** only when a VERDICT: ACCEPT answers it. Answering means `reply_to` the request (or its reply chain), or the same thread from one of the request's recipients, after the request. The author must not be the card's owner or a contributor.
  - A REJECT, a claim, an ACK, interim tests or quoted ids leave the card open, as now.
  - No other closure exists: an answered request is never Done without an ACCEPT.
- **R3, junk help.** A help request whose body, after `OPEN HELP REQUEST:`, is only CLI flags (`--help`, `-h`, `--json` …) is not a card. This applies in the journal replay and in the room's `openRequests`.
- **R4, completion hint.** On a live swarm, `stage.lifecycle.complete = true` and `stage.lifecycle.hint = 'All work done · ./starling end --swarm <id>'` when all of these hold:
  - the room has at least one Work row;
  - every Work row is done or cancelled;
  - every board card is done or cancelled, including those beyond the visible cap;
  - no open request remains.
  
  `state` stays `live`. Birds are never touched.
- **R5, root cause 6.** Classifier fixes, tested with the real mmof bodies:
  - "0 failed", "0 losses, 0 HALTs", "NO_HALT…" and "RE-FROZEN" (a re-submission) clear the adverse wording;
  - a lead's status report is not an objection.

## Implementation (shared plan)

1. Route known threads by owning swarm before participant fallback. Recognize canonical swarm IDs and uniquely assigned project/room directory aliases on whole hyphen boundaries, so `session-end` and `session-end-phantom` resolve to `swarmend`. Treat conflicting aliases as ambiguous and prefer the longest definite prefix among overlapping swarm names. Register or derive shared film thread ownership from room evidence where available. Keep existing routing for unresolved thread families. Use one resolver for full snapshots, CLI partitioning, and fast-beat SSE. An outside judge still receives HCOM messages normally.
2. Match a message to a uniquely identified Work row using an exact task tag or the established reply chain, then the existing thread/artifact rules. Preserve work-card identity and evidence through live projection and replay. Ambiguous labels and unrelated artifacts on shared threads must keep their own work. Merged or retired communication cards release their board slot before the visible-card limit.
3. Treat receipt and verification as separate events. A substantive answer addressed back to the original requester on a verified ancestry chain can retire the standalone request, including a judge's REJECT. The existing independent-verdict rules still govern deliverable Done. Mere ACK, claims, quoted IDs and interim tests do not close pending work. A no-reply final verdict can resolve a single eligible outstanding request only when its scope and reviewer uniquely match. Keep rejected work or rework visible where it belongs. Filter option-only help in both journal classification and room-summary rehydration so the old request cannot reappear after event eviction.
4. Detect a nonempty Work table whose rows are verified and which has zero open requests/work, including beyond the visible-card cap. Surface “All work done · Run ./starling end”. Keep the swarm lifecycle live and the birds untouched. Preserve historical replay and durable ended records.

## Verification

Independent live check at cursor `9322` after integration. `swarmfilm` moved from 80% and 6/10 Done with four visible open message cards to 99% and 9/10 Done with zero visible open message cards. The remaining visible card is `Assemble Work` in Review. The corrected parser reads 31 source rows. Sixteen are marked done with a journal reference, thirteen are marked done without one, one is blocked, and one is superseded. The completion check also finds open message cards beyond the visible cap, so the stage makes no completion offer. `mmof` stayed live with Backtrack. It moved from 69% to 72%, from 2/10 to 4/10 Done, and from eight to six visible open message cards. No `mmof` process or trading action was taken.

The captured-journal routing comparison through cursor `9147` held the input roster and events fixed. Message `#9136` moved from `swarmfilm` to `swarmend`, and `#8710` and `#8841` returned to `swarmfilm`. `mmof` retained exactly the same 216 routed messages. Re-ran the routing/closure integration tests and the phantom-card adapter tests from the integrated tree. Both passed. The captured `./starling verify` output reports 13/13 passing suites.

Cover each of the four posts with a focused regression plus positive controls for a real cross-swarm judgment on its owner board, genuine unresolved help, a distinct tagged task on a shared thread, and a still-listening bird after work verification. Include a mismatched or stale reply probe so an unrelated ACCEPT cannot clear a card. Compare freshly fetched scoped snapshots for `swarmfilm` and `mmof` before and after, including card IDs, lanes, verification counts and lifecycle. Run `./starling verify` from the integrated tree. Keep real swarm goals, processes and journal history intact.

## Result (guru, 2026-12-04, bridge pid 56849 on the integrated tree)

`./starling verify`: **PASS 13/13** (new suite `adapter/phantom-cards.test.mjs`); output in `evidence/verify-phantom.txt`.

Live snapshots, fetched fresh before and after the deploy (`evidence/phantom-{before,after}-*.json`):

| Swarm | Before | After |
|---|---|---|
| swarmfilm | 80%: 2 To do, 2 Review, 6 done. 4 open message cards (9136, 8703, 8588, 8090). | 99%: 0 To do, 1 Review (Assemble, a "done" row with no #event), 9 done. **0 open message cards.** Screenshot: `evidence/phantom-after-swarmfilm.png`. |
| mmof | 69%: 2/6/2, Backtrack, 8 open message cards. | 72%: 2/4/4, Backtrack, 6 open message cards. See the mmof notes below. |
| swarmend | 60%: 3/4/2, 3 open message cards. | 88%: 0/5/1, 0 open message cards; #9136 now sits on its own "Report Guru" row. |

**How the four swarmfilm cards closed:**
- **#9136:** routed to swarmend by lipe's thread-owner routing.
- **#8703:** merged into "Outside judge" (its State cites #8841, the judge's ACCEPT on the same thread).
- **#8588:** the task tag matches the Work row "Pick best sky take per shot", so it is that row.
- **#8090:** an option-only help request, so it is no card.

**mmof (same classes; birds, processes and trading untouched):**
- **Retired as answered (not Done):** 4305 and 4307, explore requests that each recipient answered with a CANDIDATE; and 4438, a prove request with a frozen handoff.
- **Done by an independent judge:** 4551, a judge request; kiri's VERDICT: ACCEPT #4585 closes it.
- **Root cause 6:** 3448 shows sora's ACCEPT again. A lead status report, "18 active / 0 failed", was being read as a finding. It is now `sync`: neither a finding nor verification.

**The completion hint is not shown for swarmfilm, which is correct:**
- The room still has a blocked row: "Final captures b09 (judge finding) + b13 replay | blocked: waits for judge".
- Four older message cards are open past the visible cap: 7820, 7780, 7850 and 7868. None has a verdict; 7820 includes hone's #7825, which nobody accepted.

The hint appears once the room resolves these. The swarm stays live, and no bird is touched.
