# Viral Launch & Controlled 3-Arm Benchmark (`viralbench`)

## Goal
Execute Stage 0 + Stage 1 of Starling's pre-registered 3-arm benchmark (`x: Solo Agent` vs. `y: Single Agent + Native Subagents` vs. `z: Starling Cross-Harness AMS Swarm`) on two multi-module Commit0 `lite` libraries (`voluptuous` [148 reference tests] + `tinydb` [201 reference tests] = **349 held-out reference tests**, base score `0 / 349 = 0.0%`), verify raw logs + token/wall-clock metrics with a contributor-disjoint outside auditor (`@vbjudge`) including a planted-wrong-number counterfactual probe, and update Starling's `README.md`, `docs/benchmark-results.md`, and `docs/launch/` package with the verified results for viral open-source launch.

## Finished means
- `bench/score_commit0.py` Stage 0 oracle verified (`wcwidth` `2.6% -> 100%`, `voluptuous` `0.0% -> 100%`, `cachetools` `71.2% -> 100%`, `tinydb` `0.0% -> 100%`).
- Clean, `.git`-free, held-out-oracle sandboxes (`arms/arm-x`, `arms/arm-y`, `arms/arm-z`) run under strict anti-cheating isolation:
  - **Arm `x` (Solo):** `@hilo` (`claude-opus-5-5`), `0` subagents, `0` peer messages.
  - **Arm `y` (Agent + Subagents):** `@sage` (`claude-opus-5-5`), native `Agent`/`Task` subagents enabled (`>= 2` subagent delegations), no outside counterfactual judge.
  - **Arm `z` (Starling AMS Swarm):** Cross-harness `Explore` (Antigravity Gemini `pro` + Claude `Opus 5.5` `@moku`) -> `Prove` (`@moku`) -> contributor-disjoint Outside Counterfactual Judge (`@armzjudge`, without access to held-out oracle tests).
- Independent Benchmark Auditor `@vbjudge` (contributed to zero arms) verifies raw transcripts, zero oracle leakage, exact `passed / 349` scores, token totals (including subagents), wall-clock, and passes a planted-wrong-number counterfactual check (`VERDICT: ACCEPT`).
- `docs/benchmark-results.md`, `README.md`, and `docs/launch/show-hn.md` updated truthfully with exact numbers, caveats, and reproducible scripts, and `./starling verify` passes.

## Participants
- Lead & Integrator: @orion (Antigravity `g4-carbon-medium`)
- Arm `x` (Solo Agent): @hilo (`claude-opus-5-5`) — owns `arms/arm-x/`
- Arm `y` (Agent + Native Subagents): @sage (`claude-opus-5-5`) — owns `arms/arm-y/`
- Arm `z` Builder (Starling AMS Swarm): @moku (`claude-opus-5-5`) + Antigravity `pro` explorer — owns `arms/arm-z/`
- Arm `z` Spec Counterfactual Judge: @armzjudge (`claude-opus-5-5` `high`) — reviews `arms/arm-z/` against spec/docstrings ONLY (no held-out tests)
- Independent Benchmark Auditor (Zero-Arm Judge): @vbjudge (`claude-opus-5-5` `high`) — audits all 3 arms, transcripts, and `docs/benchmark-results.md`

## Accepted decisions
- `#arm-z-swarm` (`#27441`, `@moku` -> Outside Judge `@armzjudge` ACCEPT): Arm `z` passed 355/355 doctests + 20/20 Round-3 counterfactual probes after fixing 4 documented contract bugs caught in Rounds 1–2 (`tinydb` `fragment()` path-omission cache collision, `matches()`/`search()` regex `flags` cache collision, `voluptuous` `Coerce(callable)` `issubclass` crash, and `Remove`/`Any` key-validator reporting).
- `#bench-audit` (`#28160`, Zero-Arm Auditor `@vbjudge` ACCEPT): Verified all 8 benchmark and launch artifacts against raw transcripts and fresh Commit0 oracle runs (`x = 347/349 [99.43%]` at `172,642` billable-eq tokens / `7.6m`, `y = 349/349 [100.0%]` at `437,811` tokens / `9.9m`, `z = 349/349 [100.0%]` at `671,787` Claude tokens / `32.6m`, `0` workspace leaks, `9/9` counterfactual mutations rejected, and upstream `reference_commit` itself verified at `1/5` on the 5 post-hoc boundary probes).

