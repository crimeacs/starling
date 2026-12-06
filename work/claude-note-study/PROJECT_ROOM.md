# Claude-Note & Claude-Notes Installation Study (`claudenote`)

## Goal
Rigorously study whether `/Users/anovosel/Documents/claude-note` (the CLI/plugin/hook engine) and/or `/Users/anovosel/Documents/claude-notes` (the personal/company vault) should be part of Starling installation (`./install.sh`) for new devices and agents: measure concrete value vs. latency, false-positive noise, privacy/leakage, dependency friction, and AMS groupthink harm, and make a clear evidence-backed decision.

## Finished means
- Separate, explicit, evidence-backed decisions for `/Users/anovosel/Documents/claude-notes` (the vault) and `/Users/anovosel/Documents/claude-note` (the tool/hooks engine) across both new third-party Starling users and new personal devices/agents.
- Quantitative empirical measurements (`metrics-architecture.json` and `metrics-telemetry.json`) verified against live files, hook implementations, and real multi-harness transcripts on disk.
- Clear architecture & operational blueprint in `DECISION.md` detailing what helps swarms, what actively degrades swarms (latency, sentinel false positives, `qmd` index lock contention, cross-repo leakage, AMS decoupled-explorer contamination), and exact integration boundaries.
- `node /Users/anovosel/Documents/starling/work/claude-note-study/check.mjs` and `node /Users/anovosel/Documents/starling/work/claude-note-study/check.mjs --counterfactual` both pass (`0` exit code), and Independent Outside Judge `@cnjudge` issues `VERDICT: ACCEPT`.

## Participants
- Lead: @orion (Antigravity `g4-carbon-medium`)
- Integrator: @orion
- Explorer A (Codebase, Packaging & Vault Audit): @zere (Claude Code `claude-opus-5-5`) — owns `explorer-architecture.md`, `metrics-architecture.json`
- Explorer B (Empirical Transcripts, Latency, Sentinel Noise & Concurrency Audit): @kira (Codex `gpt-6.2-sol`) — owns `explorer-telemetry.md`, `metrics-telemetry.json`
- Explorer C & Synthesis Author (AMS Groupthink, Native Starling Memory & Architectural Options): @hobo (Claude Code `claude-opus-5-5`) — owns `explorer-ams-design.md`, and in Phase 2 (`prove`) owns `DECISION.md`
- Independent Outside Judge: @cnjudge (Claude Code `claude-opus-5-5` `high`) — zero authoring overlap; owns `judge.md`

## Acceptance Check
```bash
node /Users/anovosel/Documents/starling/work/claude-note-study/check.mjs && node /Users/anovosel/Documents/starling/work/claude-note-study/check.mjs --counterfactual
```

## Accepted decisions
- `#ams-design` (`#25009` + rev 3 `#25631`, `@hobo` -> Judge `@cnjudge` ACCEPT): Shared prompt recall (`inject=4`, up to `4 KB` on `UserPromptSubmit`) + immediate lexical reindexing on `remember` create an unmetered coupling channel across decoupled AMS explorers (`adapter/ams.mjs` reads `0` over `hcom`), while `Prove` coordination messages inject off-slice bloat and `enqueue` captures unjudged chatter. Worker hook gating must be applied at spawn/launch time (`runtime/hcom-state/env` / `launchHcomBirds`), paired with Judge-gated lesson promotion at `./starling end`.
- `#arch-vault` (`#25055`, `@zere` -> Judge `@cnjudge` ACCEPT): `/Users/anovosel/Documents/claude-notes` holds `91,568+` files (`21.8 GB` apparent / `13.1 GiB` on disk), of which **93.4% (`85,518+` files, `98.7%` of disk bytes)** are `.claude-note/` runtime churn (`state` 9.7 GB, `queue` 2.1 GB, `mutations` 1.0 GB) vs. **~172 MiB** of curated Markdown (`3,462+` root notes), with `2,130+` Sweat and `1,033` Foresyn private notes plus `5` credential-shaped files. `/Users/anovosel/Documents/claude-note` already provides unattended `scripts/install-from-checkout.sh --non-interactive` (`0` prompts), but requires Python 3.11+, `uv`, Bun/`qmd`, `~3.0 GB` index + GGUF models, `5` launchd plists, and `14` global hooks.
- `#telemetry-noise` (`#25509`, `@ctele` -> Judge `@cnjudge` ACCEPT): Across `2,247` real transcripts (`1,759` Claude Code, `399` Antigravity, `89` Codex), **64.2%** (`269/419`) of notes auto-injected into Starling sessions leaked from other private projects, **86.4%** (`241/279`) of note-bearing `sentinel` hits carried zero current-project notes (`32.7%` benign exits; `26.5%` excluding red tests), prompt-hook p50 latency is **2,942 ms** (`17.5%` recall-server failure rate; `2,166` deadline errors), and `eval-nightly.log` hit `ENOSPC` (`5.1 GiB` free on disk) — whereas explicit Starling-named `recall` queries achieved `3–4/4` relevance.
- `#decision-synthesis` (`#25631`, `@hobo` -> Judge `@cnjudge` ACCEPT): Final `DECISION.md` (`sha256 219b4c9e…1600cc`) verified (`40/40` figures matched, `check.mjs` + `--counterfactual` exit `0`): **NO** to bundling `claude-notes` or `claude-note` in Starling's `install.sh`; **YES** for personal-device bootstrap as a separate private setup (`scripts/install-from-checkout.sh --non-interactive` + `~172 MiB` private-git curated Markdown excluding `.claude-note/`) paired with spawn-time auto-injection suppression for swarm workers and Judge-gated promotion at `./starling end`.

