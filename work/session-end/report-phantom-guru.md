# Phantom cards: build report (@guru), reply to #9139

**Verify:** `./starling verify` **PASS 13/13**, including the new `adapter/phantom-cards.test.mjs`; output in `work/session-end/evidence/verify-phantom.txt`.

**Deploy:** the bridge was restarted on the integrated tree (pid 56849). `validation/v2-acceptance` was re-run against the restarted bridge: STARLING_V2_ACCEPTANCE_OK.

## Before and after (fresh /api/snapshot)

| swarm | before | after |
|---|---|---|
| swarmfilm | 80%, To do 2 / Review 2 / Done 6, 4 open message cards | **99%**, To do 0 / Review 1 / Done 9, **0 open message cards** |
| mmof | 69%, 2/6/2, Backtrack, 8 open message cards | 72%, 2/4/4, Backtrack, 6 open message cards |
| swarmend | 60%, 3/4/2, 3 open message cards | 88%, 0/5/1, 0 open message cards (#9136 lands on its own "Report Guru" row) |

- **swarmfilm:** the one remaining Review card is "Assemble": the room says "done" but cites no #event, and the existing rule keeps a self-reported done without a receipt in Review.
- **Screenshot:** `evidence/phantom-after-swarmfilm.png`. The JSON is in `evidence/phantom-{before,after}-{swarmfilm,mmof,swarmend}.json`.

## How each class is fixed (`adapter/visual-beats.mjs` unless noted)

1. **Cross-swarm leak** (`post-9136`): lipe's patch routes a thread to the swarm that owns it. It was read before applying.
2. **Duplicate of a Work row** (`post-8588`, and `post-8463`, which appeared once 8588 was gone):
   - A `[task: X]` equal to a Work row's task is that row, even when the path differs (`film/swarm-riding/gen/chosen.json` vs `gen/chosen.json`).
   - An agent's context that only lists its own Work rows no longer makes an extra "agent-" card. This was filmjudge's "Final Work" card.
3. **Answered request not closed** (`post-8703`): a reconciliation pass runs after the replay.
   - **Answers:** the request's reply chain, plus its recipients' later messages on its thread until the next task or review round there.
   - **Merge:** the card merges into a Work row whose State cites an answer (`lane: 'cancelled', retiredAs: 'merged', mergedInto`). It must be a unique row, and the request's recipient breaks ties. 8703 → "Outside judge" (done #8841).
   - **No row:** only an independent VERDICT: ACCEPT closes the card as Done. On a review request, the reviewer must issue it. On assigned work, someone other than the assignee must.
   - **Plain requests:** a plain request whose every recipient answered without delivering work is retired (`retiredAs: 'answered'`). Nothing becomes verified.
   - **Stays open:** a REJECT, a claim, an objection, a fix or a handoff without a verdict, or a verdict that the replay placed on another card.
   - **Replay:** each closure is a checkpoint, so a replay of the JSON-published board reaches the same lane.
4. **Junk help** (`post-8090`): `OPEN HELP REQUEST:` followed only by CLI flags is not a help request. It is filtered in three places:
   - `adapter/project-hcom.mjs`, `optionOnlyHelp`, which also keeps it out of the room's `openRequests`;
   - the classifier;
   - room-summary rehydration.
5. **Root cause 6:** "0 failed", "0 losses, 0 HALTs" and "failed closed" in a status report are neither a finding nor verification. "363 passed, 2 failed" is still a finding. On mmof this let sora's ACCEPT on 3448 stand.
6. **Room parser** (`adapter/room-brief.mjs`): a Work row without its trailing Artifact cell was silently dropped. GitHub-flavoured Markdown reads missing cells as empty. swarmfilm lost 5 rows this way, including "Outside judge" and "Recapture C1-C4, C6".
7. **Completion:** `boardCompletion()` plus `stage.lifecycle.complete` and `stage.lifecycle.hint` (`bridge/live-starling-server.mjs`).
   - **Conditions:** the room has Work rows; every row's State is done, verified, cancelled or superseded; no help is open; no message card is open, past the visible cap included.
   - `state` stays `live`, and no bird is touched. lipe's UI shows the hint.

## Tests: `adapter/phantom-cards.test.mjs` (8 groups, each with a negative control)

- **Groups:**
  - tag → row;
  - agent context = rows;
  - answer-cited merge, with replay parity;
  - independent ACCEPT only (REJECT, interim reply, the requester's own ACCEPT and a stale other-thread ACCEPT all stay open);
  - a verdict routed to another card;
  - plainly answered vs. silent / objection / delivered fix;
  - option-only help vs. a genuine question;
  - zero counts vs. a real failure count;
  - completion: a blocked row, open help and an open card past the cap all block it;
  - GFM short rows.
- **Mutation check:** each of these 8 mutants was killed:
  - the tag match;
  - the verdict-independence check;
  - the routed-elsewhere guard;
  - the delivered-work guard;
  - the option-only classifier;
  - the benign-phrase filter;
  - the beyond-cap count;
  - the agent-row rule.

## Why the swarmfilm completion hint is (correctly) absent

- The room still has `Final captures b09 (judge finding) + b13 replay | @riko | blocked: waits for judge`.
- Four older message cards are open past the cap, with no verdict:
  - 7780, the prove dispatch on film-build;
  - 7820, the founder change; hone's #7825 delivery was never accepted;
  - 7850 and 7868, script judge requests whose ACCEPT #7881 is not on their thread/chain.
- Resolve the row and accept or close these, and the hint appears. I did not relax the rules to force it.

## mmof (data read only; birds, processes and trading untouched)

- 4305 and 4307 (explore requests answered by CANDIDATEs) and 4438 are retired as answered.
- 4551 is done by kiri's ACCEPT #4585.
- 3448 is done: sora's ACCEPT, no longer undone by a status report.
- 4720, 4440, 3740 and 2942 remain flagged; that is root cause 7, accepts landing on sibling cards, out of scope.

## Files

- **Changed (mine):**
  - `adapter/visual-beats.mjs`
  - `adapter/project-hcom.mjs`
  - `adapter/room-brief.mjs`
  - `bridge/live-starling-server.mjs`
  - `starling` (verify)
- **New:** `adapter/phantom-cards.test.mjs`
- **Applied from lipe:** `bridge/multi-swarm.mjs`, `bridge/live-starling-server.mjs` (fast-SSE map), `ui/cockpit-client.mjs`, `ui/validate-ui.mjs`, `validation/swarm-end.test.mjs`
- **Plan and result:** `work/session-end/phantom-cards.md`

**UI note for @lipe:** retired cards use `lane: 'cancelled'` plus `retiredAs: 'merged' | 'answered'` (and `mergedInto`). A label like "Merged" or "Answered" would read better than "Cancelled".
