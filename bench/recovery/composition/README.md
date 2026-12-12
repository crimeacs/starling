# Can a rejected software repair still help?

**File salvage recovered 42 of 50 independent Python programs.** Requiring one clean submission per 25-program batch recovered zero. Accepting fresh Codex outright solved 45, with five regressions on the checks available to Starling. The result supports keeping useful work under a strict no-regression rule. It does not show a general advantage over Codex.

The [protocol](PROTOCOL.md) was hashed before splitting or rescoring. This is a retrospective analysis of the [previous trial](../README.md). We already knew the original outcomes. The two batches are correlated and the programs are independent functions. Results do not predict performance on interacting repository edits.

## The hidden cost of strict improvement

The selection gate sees 7,877 individual checks. The other 29,016 are reserved for evaluation. Each entry below counts programs passing **every** check in a column. The full suite has 36,893 checks. Losses count individual cases previously passed by the starters.

| Policy | Visible solves | Visible losses | Reserved solves | Full solves | Full losses |
|---|---:|---:|---:|---:|---:|
| Starters | 4 | 0 | 1 | 0 | 0 |
| Fresh Codex, accept all | 46 | 5 | 47 | 45 | 205 |
| Claude, accept all | 46 | 27 | 44 | 44 | 173 |
| Resumed Codex, accept all | 46 | 5 | 47 | 45 | 18 |
| Strict whole batches, all three orders | 4 | 0 | 1 | 0 | 0 |
| File salvage, fresh Codex then Claude | 48 | 0 | 42 | 42 | 190 |
| File salvage, Claude then fresh Codex | 48 | 0 | 42 | 42 | 3 |
| File salvage, fresh then resumed Codex | 46 | 0 | 42 | 41 | 189 |

The zero comes from the unit of acceptance. **Every 25-file submission broke at least one previously passing visible case.** The gate therefore kept the original files. With file salvage enabled, both mixed orders recovered 21 programs in each batch. In Codex-first order, Claude supplied the missing repair for 116. Its replacement for 91 passed every visible check but broke one reserved case. The earlier [oracle caveats](../README.md) apply.

The full-suite grader reached its 2.8-second wall deadline on fresh Codex for 96 and on Claude and resumed Codex for 39. These were charged as all failures for their respective full evaluations. The separate visible runs had no timeouts. A timeout includes cases with no measured wrong answer. It accounts for 189 of 190 full losses for the Codex-first mixed run. In the original trial fresh Codex had solved 96. With the original full scores for the same selected bytes, the three salvage orders above score 43, 42 and 42. All starter failure lists and reference controls matched on both runs of the grader, visible and full.

## Two diagnostic rules explored after the result

Four starters already passed every visible check and failed reserved tests. Tasks 46, 49, 122 and 154 could never show a strict local gain. Choosing the file with the most visible passes among fresh Codex, Claude and the starter, breaking ties in that order, solved 46 on the full replay and lost four visible cases. Requiring no visible losses per file, but allowing a proposal to tie its starter, solved 46 with zero visible losses. Both reached 47 with the original full scores. These are exploratory selectors on independent files. Equal scores do not establish equivalent behavior.

## Check the experiment

The two orders and the same-family control use the real production [recover function](../../../bridge/recovery.mjs) with the original full proposals supplied in fixed order. The adapter ignores live model routing. A verifier looks up each file by SHA-256 and rebuilds all visible case IDs for every assembled submission. This is valid here because each program runs alone in its own sandbox. For interacting edits run the full project verifier on the assembled files. No additional language model calls were made.

The [ledger](ledger.json) records failed positions in each sandbox evaluation, base cases followed by extra cases, or an error. The [cohort](../cohort.json) supplies starter outcomes and the [first-pass results](../results.json) bind submissions to hashes. The [report](results.json) includes both blocks, attempted salvages, selected hashes and the later diagnostics. Run from the repository root with Node 24.

```sh
bench=bench/recovery/composition
node "$bench/replay.mjs" > replay.json
cmp replay.json "$bench/results.json"
```

This public replay uses each source hash as a stand-in for its bytes. It exercises the actual gate and reproduces the decisions and metrics. It cannot independently regrade unpublished source. We also ran the same driver on the private source files and compared its report byte for byte with the public replay.

To audit the underlying grades with the original private trial directory and pinned datasets, use the [original macOS sandbox requirements](../README.md) and commands below. The measurement script verifies the private receipts against the published report. Wall deadlines can vary under load. Inspect any differences before interpreting the scores.

```sh
python3 -B "$bench/measure.py" "$data" "$run" > measured.json
cmp measured.json "$bench/ledger.json"
node "$bench/replay.mjs" "$run" > sources.json
cmp sources.json "$bench/results.json"
```
