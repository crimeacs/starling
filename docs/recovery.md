# Recover a stalled repair

Use `starling recover` when you have a failing implementation, a short specification and reproducible checks. Starling can evaluate saved proposals locally or ask one worker at a time for a repair. It keeps a candidate only if it fixes at least one check and preserves every existing pass. It can hand the best verified copy to the other provider after a stall or regression.

## Try it locally

From the Starling checkout, run the [example](../templates/recovery/plan.json) with a verifier that only reads JSON.

```sh
./starling recover templates/recovery/plan.json --check
./starling recover templates/recovery/plan.json --json
```

The first command runs one trusted local check program, makes no model calls and should show 1/3 passing. The second uses your logged-in providers and can consume quota. A repair run exits 0 only on full verification. A check-only run exits 0 if the verifier ran successfully, including on a red baseline.

The CLI prints the path to `best/`. Diff it against your working files, inspect the changes and run your normal review process before applying them. Starling writes private copies under its own `runtime/recovery/run-*/`. It never copies them back into the project or commits them. This is an explicit command independent of active rooms.

## Create a plan

Put the JSON plan alongside your trusted verifier. Paths are relative to that directory. Use a dedicated directory if a project contains private material.

```json
{
  "category": "configuration",
  "spec": "requirements.txt",
  "files": ["settings.json"],
  "verify": ["node", "verify.mjs"],
  "first": "auto",
  "patience": 1,
  "attempts": 3,
  "timeoutSeconds": 180,
  "verifySeconds": 60
}
```

- `files` names 1–32 distinct regular UTF-8 files, up to 128 KiB in total. Symlinks and parent paths are rejected. `spec` names a UTF-8 file of at most 32 KiB.
- Expect the specification, file names and contents, up to 32 failing check IDs and truncated details, and up to 32 prior regression IDs to reach either provider. Keep secrets and hidden tests out of these fields. Workers return file replacements by index. Starling never executes model-supplied commands.
- `first` defaults to `auto`. You can start with `codex` (GPT-6.2 Sol) or `claude` (Claude Opus 5.5). Each proposal starts a fresh CLI session at high effort. Both providers may be called. A green baseline needs neither.
- `patience` counts consecutive attempts with no new pass or with any regression, default 1. A verified gain resets it. An unavailable provider or invalid answer switches immediately and disables that provider for the run. The attempt budget includes these skips. Both limits accept 1–10. Each worker and verifier call has its own 1–1800 second timeout.
- `category` defaults to `general`. Use a stable, non-sensitive name for similar problems. Automatic selection ranks each model by `(solved + 1) / (comparable attempts + 2)` for that category, then by mean time on solves. Codex wins a cold tie. Only verified attempts contribute. The history reflects previous routing choices, task difficulty and check quality. It is local to the Starling installation and shared across its projects.

## Combine saved proposals

Use `proposals` to evaluate 1–10 existing candidate directories in order with **no model calls**. Each directory must contain the same named files as the starter. All names are relative to the plan directory. Starling reads a snapshot of every candidate before invoking the verifier, never edits the inputs, and stops on the first fully passing result. This mode skips provider selection, history and billing. Omit `first`, `rates`, `patience`, `attempts` and `timeoutSeconds`. The trusted verifier still runs with your privileges.

```json
{
  "files": ["prices.json", "taxes.json"],
  "proposals": ["first", "second"],
  "salvageFiles": true,
  "spec": "requirements.txt",
  "verify": ["node", "verify.mjs"]
}
```

Run `./starling recover path/to/plan.json --json` or try the [six-file replay](../bench/recovery/live/README.md) with `node bench/recovery/live/replay.mjs`.

**File selection is opt-in in both modes.** Set `salvageFiles` to true and prefix local check IDs with the exact submitted name and a slash, for example `prices.json/nonnegative`. Give cross-file checks separate IDs. When a whole submission regresses, Starling proposes only those changed files whose own checks gained at least one pass and lost none. It tries at most one additional combination per submission. The combined files still have to gain a pass and preserve **every** prior pass, including global checks. A file with no visible gains stays out. This greedy rule can miss cooperating changes and depends on the input order. Include meaningful integration tests.

The whole submission keeps its original status for provider history and switching. The nested `attempts[].salvage` record names the selected files, their combined fingerprint and the recheck outcome. Compare the retained fingerprint to the previous one. A reused fingerprint uses the original verdict. The composed tree must also fit within the total source limit.

## Write a verifier

**Only use plans and verifiers you trust.** Starling runs the command as an argument array in the plan directory with your environment. It appends the absolute path of a new directory containing just the submitted files. Read candidates there. Keep the tests outside the submitted files. See the [example verifier](../templates/recovery/verify.mjs).

The verifier itself has normal host privileges. File copies, CLI tool restrictions and timeouts do not isolate candidate code. If you run a submitted program, isolate it separately with no secrets, network or writable host mounts and impose resource limits. Keep verdict generation in a trusted process. Never let candidate stdout serve as a verifier report.

Print a single JSON object to stdout, then exit 0 even if some checks failed. Reserve a nonzero exit for verifier errors.

```json
{"checks":[{"id":"channel","passed":true},{"id":"day","passed":false,"detail":"Delivery must be on monday."}]}
```

Return the same 1–10,000 unique IDs every time, with a boolean `passed` and optional UTF-8 `detail`. The report limit is 4 MiB. Use a stable ID for each distinct assertion. Include a minimal reproducer in `detail` when it is safe to share. Missing, added or duplicate cases, malformed evidence, modified source or verifier errors stop the run. An invalid initial report prevents any worker call. Later errors preserve the last verified result. Repeated bytes reuse the original evidence within the run.

## Inspect the result

The run contains the baseline, each distinct checked proposal, named check reports, `best/` and `report.json`. The report records the source fingerprints, retained revision, model order, changes in passing IDs, tokens, elapsed milliseconds and cost. A repeated candidate has `reused: true`. The local `runtime/recovery/history.jsonl` records only model, category, duration, comparable outcome and known price. Removing that file clears learned preferences for all projects on the installation.

`timeToVerifiedMs` includes the baseline, unsuccessful attempts and verification on a solved run. `costPerSolveUsd` includes rejected attempts on a solved repair. Totals stay null if any billed attempt lacks a price. A skipped call before launch costs zero. Reported provider cost takes priority. To estimate missing costs, supply a `rates` object keyed by provider with all four USD prices per million tokens, `input`, `cacheRead`, `cacheWrite` and `output`. Use rates appropriate to the selected model. Missing usage leaves the price unknown.

The [50-problem trial](../bench/recovery/README.md) shows why retaining passing checks matters. A passing suite establishes agreement with that verifier. Review mismatches with the written requirements independently.

## Scalar relays and Nelson tapering

For optimization tasks with an objective numeric metric (such as clock cycles, latency, or score), `plan.json` supports opt-in clean-reset relay fields inspired by Paradigm's *Swarm Scaling Laws* (`nanoclimb`) and *Scaling Discovery Requires Forgetting* (`arXiv:2610.20563`):

- `objective`: `"minimize"` or `"maximize"`. The verifier prints `{"checks":[...],"score":1234}`; all named checks remain a hard validity gate before `score` is ranked.
- `targetScore`: optional finite stopping target. Without it, the relay runs all waves/attempts and retains the best valid `score`.
- `handoff`: `"code-only"` (default `"full"`). Strips prior prose summaries and regression logs between legs so workers inherit only the specification, `best/` files, verified score, and optional stretch target.
- `stretchTiers`: array of 1–8 fractions in `(0, 1)` (for example `[0.02, 0.05, 0.10]`) generating stateless numeric stretch targets across parallel slots.
- `schedule`: array of 1–32 wave widths in `1..8` (for example `[4, 2, 1]` for Nelson tapering: wide early exploration tapering to narrow polishing).
- `rotateProviders`: boolean (default `true`; set `false` to pin a single-model control arm).
- `referee`: boolean (default `false`). Runs a stateless Two-Gate qualitative plateau check (`calibrated`, `lockedIn`, `plateauScore >= 80`) on stalled waves to trigger provider rotation.
