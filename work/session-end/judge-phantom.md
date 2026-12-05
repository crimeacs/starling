# Independent Outside Judge Review: Phantom Cards & Completion Hint (`#session-end-phantom`)

- **Judge:** `filmjudge` (Antigravity independent outside judge; zero overlap with `#session-end-phantom` contributors)
- **Reply-To:** hcom `#9526` (`thread: session-end-phantom`)
- **Artifact:** `adapter/phantom-cards.test.mjs` (`sha256: 0ffff00c0cd84d4c6fddc4b2d0b0e6cc1e5fed903bc7fd7135f687685d8bfc7f`)
- **Reports Audited:** `@guru` `#9317`, `#9467`, `#9510` (plus `@lipe` `#9202`, `#9386`, `#9461`, `#9520`)

## Verdict

`VERDICT: ACCEPT` — Verified `./starling verify` (`13/13 PASS` in `14003ms`), audited all changes in `adapter/visual-beats.mjs`, `adapter/ams.mjs`, `bridge/multi-swarm.mjs`, `bridge/live-starling-server.mjs`, `ui/cockpit-client.mjs`, `adapter/phantom-cards.test.mjs`, and `validation/swarm-end.test.mjs`, confirmed live bridge snapshots (`swarmfilm` `100%` + `complete: true`, `mmof` `live` + `complete: false` + birds untouched), diagnosed `validation/v2-acceptance.test.mjs` timing margins, and killed two counterfactual mutants in isolated `/tmp` copies.

## Decisive Verification Evidence

1. **`./starling verify` & `v2-acceptance` Flakiness Diagnosis:**
   - `./starling verify` passed **`13/13`** in `14003ms` (`adapter/phantom-cards.test.mjs` → `PHANTOM_CARDS_OK`, `validation/swarm-end.test.mjs` → `4/4`, `validation/v2-acceptance.test.mjs` → `STARLING_V2_ACCEPTANCE_OK`).
   - Standalone `node validation/v2-acceptance.test.mjs` passed **`3/3`** (`3680ms`, `3367ms`, `4161ms`).
   - **Why `v2-acceptance` can fail ~1/3 times under full `verify`:** Not a phantom-card regression — `v2-acceptance.test.mjs` enforces tight live-bridge wall-clock budgets against the active multi-swarm bridge (`warmMs < 35` at line `467` when cached `/api/snapshot` already measures `29.44–32.71ms`, and `wakeMs < 50` at line `491`), plus compares two sequential calls (`fetch /api/snapshot?swarm=<id>` followed by `execFileSync ./starling ams status --swarm <id>` at lines `533–545`) that can race if an event lands or the `1200ms` snapshot TTL expires between them.
2. **Code & Rule Audit (`no Done without independent ACCEPT or cited receipt; retired/merged never Done`):**
   - **Reconciliation (`adapter/visual-beats.mjs:1190-1247`):** Answered requests merge (`lane: 'cancelled', retiredAs: 'merged', mergedInto`) into a unique citing Work row; without a row, `lane: 'done'` requires `verdict === 'ACCEPT'` and `independent` (`judge !== card.ownerId`, `recipients.has(judge)` for review/handoff or `!recipients.has(judge)` for assigned work). Plain requests answered without `claim`/`help`/`finding`/`fix`/`handoff` retire as `lane: 'cancelled', retiredAs: 'answered'` (`verifiedBy: null`).
   - **Explore-round retirement & proposal guard (`766-767`, `1256-1309`):** Explore requests/candidates without `[artifact: ...]` cannot attach to incidental CLI paths (such as `./starling`), and `closeAcceptedRounds()` retires open round cards (`retiredAs: 'merged'`) only when an independent `ACCEPT` closes that round/Work row while keeping disjoint `[task:]` slices, disjoint artifacts, post-ACCEPT activity, and `REJECT` rounds open.
   - **`isOwnRetirement` (`266-274`, `364-369`):** Allows an author to retire (`CANCELLED:` / `SUPERSEDED:`) their own same-thread request into `lane: 'cancelled'` without admitting self-replies as peer completions or self-accepts (`isOwnReviewReply` only admits `judgeRequest` reassignment or `REJECT` withdrawal).
   - **Numbered verdicts (`adapter/ams.mjs:6,35,74`):** `listMarker` strips `(4)` before `VERDICT: ACCEPT|REJECT` while preserving quoted-example/fence exclusions.
   - **Cross-swarm thread routing (`bridge/multi-swarm.mjs:324-377`, `bridge/live-starling-server.mjs:618-633`, `validation/swarm-end.test.mjs:228-275`):** `swarmsForMessageEvent` and `rememberThreadOrigin` bind threads (`<swarm>-*` or lowest-ID non-default opener) to their owning swarm across snapshots, CLI, and fast-SSE, preventing outside-judge threads (e.g. `#session-end` via `@filmjudge`) from leaking onto `swarmfilm`.
   - **`boardCompletion` (`adapter/visual-beats.mjs:615-621`, `bridge/live-starling-server.mjs:1821-1827`, `ui/cockpit-client.mjs:384-432`):** Emits `complete: true` and `hint` only when `work.length > 0`, all Work rows are `done|verified|cancelled|superseded`, `openRequests === 0` (excluding `optionOnlyHelp`), and `openCards === 0` (including `openBeyondCap`), never auto-ending birds.
3. **Live Bridge Snapshots (`http://127.0.0.1:4399`):**
   - **`swarmfilm`:** `lifecycle.state: "live"`, `lifecycle.complete: true`, `lifecycle.hint: "All work done · ./starling end --swarm swarmfilm"`, `summary: { total: 10, todo: 0, doing: 0, review: 0, done: 10, blocked: 0, pct: 100 }`.
   - **`mmof`:** `lifecycle.state: "live"`, `lifecycle.complete: false`, `stillRunning: ["starling-mmof/titan", "starling-mmof/sora", "starling-mmof/kiri"]` (`listening`, untouched), `ams: "backtrack"`, `summary: { total: 10, todo: 1, doing: 0, review: 5, done: 4, blocked: 3, pct: 81 }`.

## Counterfactual Probes (Isolated `/tmp` Copies)

1. **Retirement path landing in `'done'`:** In a `/tmp` copy of `adapter/`, mutated `settleAnsweredRequests()` (`retiredAs: 'answered'`) to set `lane: 'done', badge: '✓'`. Running `node adapter/phantom-cards.test.mjs` failed immediately (`exit 1`: `AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal`).
2. **Self-reply `ACCEPT` counting:** In a `/tmp` copy of `adapter/`, bypassed the `independent` check in `settleAnsweredRequests()` (`true;`). Running `node adapter/phantom-cards.test.mjs` failed immediately (`exit 1`: `AssertionError [ERR_ASSERTION]: the requester cannot accept its own review request`).
