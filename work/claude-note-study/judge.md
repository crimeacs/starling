# Judge summary: DECISION.md

Judge: claudenote-cnjudge (outside the #decision-synthesis contributors). Date: 2026-12-06.
Artifact: `DECISION.md`, sha256 `a47933f74e963e52733f2c34ab4e1b312e82cf8616d546f00af8f15a7fb9d877` (matches the request). I did not edit it.

## Verdict

**REJECT, narrowly.** The decision matrix (§1) and every cited figure are sound. One action-plan step cannot be built as written: Starling action 2 says `./starling dispatch` sets environment variables for explore and prove birds, and acceptance check 7 depends on that. `dispatch` only sends an hcom message to a bird that is already running, so it cannot change that bird's environment.

## Decisive check

- `node check.mjs`: `ALL CHECKS PASSED: live vault root md=3469, transcripts=2247, pre=41, post=66`, exit 0.
- `node check.mjs --counterfactual`: `COUNTERFACTUAL CHECKS PASSED (3/3 negative probes rejected as expected)`, exit 0.
- Limit of `check.mjs`: it tests structure, that cited paths exist, and the root note count within ±25. It does not compare any other number in DECISION.md with the metrics files. I did that by script and by hand, below.

## Metrics cross-check

All 40 figures I compared match `metrics-architecture.json` and `metrics-telemetry.json` exactly. They include:

- 2,247 transcripts (1,759 / 399 / 89), 91 with injections, 417 recall and 437 sentinel injections.
- 64.2% of 419 notes off-project, 236 Foresyn/Sweat, 61.5% of injections with no Starling note, 79 of 123 by intent.
- Sentinel: 241 of 279 (86.4%), 143 of 437 (32.7%), failure class unknown 90.4%.
- Latency: 2,942 ms, 6,694 ms, 7,261 ms cold, 1,725 ms warm. Server: 45 of 257 (17.5%), 2,166 / 2,073 / 3,625.
- Vault: 91,568 files, 85,518 runtime (93.4%), 21.8 GB apparent, 13.1 GiB on disk, curated 176,160 KiB (about 172 MiB).
- Keyword counts, 5 credential-shaped files, 5 launchd agents, 14 hook registrations, 8 extra steps on top of 6.
- 263 notes against 1,700 deferrals, 19 of 51 queue files, 585 and 224 tokens, 67,011 bytes, 74k tokens.
- 6 of 109 and 57 of 417 opened, 988 of 2,473 (39.5% solo), 15.7% duplicates, 11 of 32 hand-backs with 2 of 44 relevant.

Against live disk, from my own recounts in the three slice reviews:

- Vault now: 91,808 files, 85,742 under `.claude-note/` (93.4%).
- `recall.py:1600` and `sentinel.py:303` return early on `CLAUDE_CODE_HOOKS_ENABLED=false`. Measured sentinel output: 1,091 bytes by default, 602 with `CLAUDE_NOTE_RECALL=off`, 0 with hooks disabled.
- `enqueue.py` has no environment gate.
- `scripts/install-from-checkout.sh:108` closes stdin in non-interactive mode; the script has 0 `read` calls. The `--codex-hooks` and `--antigravity-hooks` flags exist.
- `recall-server.err` and `recall.jsonl` counts match to within one record.
- My own classifier over Starling Claude Code sessions gives 73.6% off-project, against 73.5% in the telemetry slice.

## Counterfactual

**Probe:** can `./starling dispatch` apply the phase gate that Starling action 2 and check 7 rely on?

**Outcome: no.** `cmdDispatch` (`starling` L1231-1256) builds a message and calls `runFastSend`. It starts no process. A bird's hooks inherit the environment its harness had at launch, so a variable can only be set at spawn (`cmdSpawn`, L2164) or `up`. The role is also per task, not per process: this judge session received explore-style and judge requests in one process. An environment variable set at launch cannot follow a bird from explore to prove to judge.

Ways to make the step buildable:

1. Set the two switches at spawn for every non-lead bird, for the life of the process, and give the Judge an explicit `claude-note recall` instead of the automatic one.
2. Have Starling write a per-session gate file on dispatch that the claude-note hook reads by `session_id`.
3. Rely on upstream item 3 (do not fire on hcom-delivered messages), which already covers almost every prompt a bird receives.

Check 7 then needs rewording to match whichever is chosen.

The same wording ("`./starling dispatch` and spawn set …") is in `explorer-ams-design.md` §5 change 1. I accepted that revision without catching it; the objection applies there too.

## Smaller points, not blocking

- Latency row: "Prompt hook p50 2,942 ms (field log, 172 calls; p95 6,694 ms)". The 172 is all non-skipped calls (prompt, failure and manual). The prompt hook itself has 54 calls; its p50 is 2,942 and its p95 is 6,694 by nearest rank.
- "32.7% fire on benign exits" includes 27 red test runs. The telemetry slice notes that a red test can be a real failure; DECISION.md drops that caveat.
- "The by-intent hand labels give the same 64.2%" is one annotator. §3 says so, but the two measurements should not read as independent confirmation.
- Two accepted artifacts changed after acceptance: `explorer-ams-design.md` is now `224ceb18…` (accepted as `786983f7…`), and `metrics-architecture.json` is now `286b56b3…` (accepted as `6a53cf33…`). The visible changes are the acceptance header, the Antigravity residual line, and the uv label fix from my notes. I did not diff them line by line.
- `eval-nightly.log` contains `OSError: [Errno 28] No space left on device`. Nothing in the decision mentions disk pressure, though the vault's runtime state is 13 GB.

## What stands

The §1 matrix: the vault never goes into the public installer; the engine is not bundled and is offered as an opt-in; on the founder's devices the engine is a separate private setup with the curated Markdown only. The §2 balance sheet, the §3 nuances, the upstream claude-note list and the founder bootstrap steps are supported by the evidence.

---

## Re-check of rev 2 (after REJECT #25544)

Artifact: `DECISION.md` rev 2, sha256 `219b4c9e83b8f177351990ecd53288edfe67a9bd1b557f84b06f01bfaf1600cc`. `explorer-ams-design.md` rev 3, sha256 `711ee95b0f71fdebe4b9df8b3fb82a086396cfe52656b7bd09f1d8887b99f581`. Both match the request.

**Verdict: ACCEPT.**

- `node check.mjs` and `node check.mjs --counterfactual` both exit 0 (same output as before; 3 of 3 negative probes rejected).
- Blocking point fixed. Action 2 is now a spawn-time seam: `./starling spawn` goes through `launchHcomBirds` (`starling` L2325, called at L958, L978 and L2275), which starts the process. The gate is set once for every non-lead bird and no longer depends on role. Check 7 is reworded to match and includes the "same bird after a prove task and a judge task" case.
- The Judge's recall is explicit (`claude-note recall`), which no hook switch blocks. Birds that Starling does not launch are covered only by upstream item 3, and the memo says so.
- Smaller points fixed: the latency row separates 54 prompt-hook calls from 172 non-skipped calls; the benign-exit caveat is back (116 of 437 = 26.5% without red tests); a disk-pressure row is added. I measured 5.1 GiB free on the data volume, which matches.

**Counterfactual (does hcom pass the two variables to a spawned bird?): not settled, and the memo says so.**

- A real launch script (`runtime/hcom-state/.tmp/launch/hcom_*.sh`) explicitly exports only `HCOM_*` and `PATH`. It unsets a list of harness variables and nothing else.
- hcom has a passthrough file, `runtime/hcom-state/env` ("Env vars passed through to agents"). It is the likely place for the two switches: it is global to Starling's own hcom state, which fits "every non-lead bird", and the lead is not launched through it.
- I could not confirm the file works from this session: its three entries have empty values and none is in my environment. I did not spawn a bird to test it.
- The first acceptance check (0 bytes from the prompt hook for a spawned bird) will catch a failure here, so this is a build-time item and does not block the decision.

Still unimplemented and labelled as such in the memo: `CLAUDE_NOTE_PROMPT_RECALL` and `CLAUDE_NOTE_CAPTURE` in claude-note.
