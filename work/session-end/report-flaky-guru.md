# v2-acceptance flake: fix (@guru), reply to #9537

All three flaky checks in `validation/v2-acceptance.test.mjs` are now deterministic. Each still catches the regression it exists for.

## Measured first (live bridge, 7 swarms, 2026-12-04)
- **Warm `/api/snapshot`:** median 25-27 ms, p90 29-31 ms, max 31-38 ms, over 40 calls × 3 runs. The old check took the min of 3 calls against a hard 35 ms budget, about 1.3× the median, so one slow tail call failed it.
- **`/api/wait` wake-up:** median 1.1 ms, max 4 ms. A 50 ms miss is a single event-loop stall in the bridge, not a slow path.
- **verify runs suites one after another,** so the variance comes from the live bridge's own load, not from the other tests.

## Changes
1. **Warm snapshot:** the median of 9 warm calls must be under **60 ms**. The budget is stated in the test: measured median 25-33 ms, so about 2× headroom. The test prints the median and, on failure, every sample.
2. **`/api/wait`:** the median of 5 nonce pings must be under 50 ms. The nonce and `ok` assertions apply to every ping.
3. **AMS parity at a pinned cursor:**
   - `./starling ams status --json` now also returns `cursor`, the journal cursor of the snapshot it read. This is an additive field.
   - The test reads the scoped snapshot, runs the CLI, then reads the snapshot again.
   - It compares only when all three report the same cursor and both snapshots agree on `ams`.
   - If the live journal moved in between, it retries, at most 6 times; if the view never holds still, it fails with the cursor list.
   - A mismatch at a pinned view always fails.

## Evidence
- **`./starling verify`, 5 consecutive full runs: 5/5 PASS 13/13** (9.8-10.6 s each). Files: `evidence/verify-flaky-5x.txt`, `evidence/verify-flaky-run{1..5}.txt`.
- **Standalone suite:** 3/3 passed, warm median 25.0-25.4 ms.
- **Counterfactual, slowed snapshot:**
  - A proxy on :4499 forwards to the live bridge and sleeps 100 ms before every `/api/snapshot`.
  - With `STARLING_PORT=4499` the suite **fails**: `Warm /api/snapshot median 130.54ms (>60ms budget); samples 129.5, 130.6, 131.8, 129.6, 130.4, 265.9, 130.5, 137.3, 129.5`.
  - **Control:** the same proxy with 0 ms delay passes (median 28.4 ms). So the failure comes from the delay, not from the proxy.
  - I used a proxy instead of a copy of the bridge because starting a second bridge rewrites `runtime/bridge-ipc.token`, which would break the live one.
- **Counterfactual, parity:** a CLI forced to report a different `ams.phase` (an env-gated mutation, since reverted; `cmp` confirms it) **fails**: `CLI ams status for starling must match /api/snapshot?swarm=starling.ams at cursor 9549`.

## Files
- `validation/v2-acceptance.test.mjs`
- `starling`: `ams status --json` adds `cursor`.

Backups: `/private/tmp/claude-503/s/082870633354/scratchpad/h/{v2-acceptance.pre-flaky.mjs,starling.pre-flaky}`.

Untouched: the bridge (no restart needed), the mmof birds and the live swarms.
