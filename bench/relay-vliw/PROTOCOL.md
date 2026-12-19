# E2 Protocol: Nelson Tapering & Cross-Model Clean-Reset Relays (VLIW Take-Home)

Frozen before any E2 arm ran.

## Question

On a ceiling-free optimization task with an objective scalar oracle (Anthropic's Original Performance Take-Home, commit `5452f74bd977807ac2e74f3d29432b9df6f25197`, baseline `147,734` cycles), at an **identical 8-leg compute budget**:

1. Does **Nelson tapering** (`[4, 2, 1, 1]`, wide early exploration tapering to narrow polishing — predicted in Paradigm's *Swarm Scaling Laws* Appendix A §3) outperform both a **solo clean-reset relay** (`[1×8]`) and a **constant-width swarm** (`[4, 4]`)?
2. Does **cross-model relay diversity & rotation** (`claude-opus-5-5` + `gpt-6.2-sol`) on the same `[4, 2, 1, 1]` taper further improve best valid cycles or cost-to-target over same-model Opus 5.5?

## Matched Arms (8 Legs Each, 360s Hard Wall-Clock Cap Per Leg)

| Arm | Schedule (wave widths) | Providers per wave | Handoff |
|---|---|---|---|
| `arm-a-solo` | `[1, 1, 1, 1, 1, 1, 1, 1]` | `claude` (`claude-opus-5-5` high) | Clean-artifact amnesia (`perf_takehome.py` only) |
| `arm-b-const4` | `[4, 4]` | `claude` (`claude-opus-5-5` high) | Clean-artifact amnesia (`perf_takehome.py` only) |
| `arm-c-taper` | `[4, 2, 1, 1]` | `claude` (`claude-opus-5-5` high) | Clean-artifact amnesia (`perf_takehome.py` only) |
| `arm-d-cross` | `[4, 2, 1, 1]` | Wave 1: `[claude, claude, codex, codex]`; Wave 2: `[claude, codex]`; Wave 3: opposite of Wave 2 winner (or alternate on stall); Wave 4: alternate again | Clean-artifact amnesia (`perf_takehome.py` only) |

## Controls & Anti-Spoiler Rules

- **Clean-artifact amnesia:** Every leg starts in a fresh copy of commit `5452f74` under `/private/tmp/starling-e2-relay/` with `.git`, `.claude`, `.agents`, and all prior scratch files removed; only the current `best/perf_takehome.py` is copied in.
- **Stateless numeric stretch targets:** Wave 1 runs unhinted from starter baseline (`147,734`). Subsequent waves compute targets via `computeStretchTarget(bestCycles, 'minimize', tier)` in `bridge/recovery-policy.mjs` using tiers `[0.05, 0.10, 0.02, 0.15]` across parallel slots (zero algorithmic prose).
- **Host-isolated oracle:** Every leg is scored outside its workspace by `python3 -B bench/score_perf_takehome.py --dir <leg-dir>` (16 fresh random seeds + `submission_tests.py` + static & workspace tamper scan). Only valid, untampered improvements are promoted to `best/`.
- **Anti-spoiler:** Candidate files and snapshots stay strictly in `/private/tmp/starling-e2-relay/` and are never committed or quoted. Only hashes, cycle counts, token usage, and timing receipts are recorded in the repository.

## Falsification Criteria

- **Nelson tapering is falsified** if `arm-c-taper` fails to beat `arm-b-const4` (or ties within 1% at higher token spend) on final valid cycles at equal 8-leg budget.
- **Cross-model diversity is falsified** if `arm-d-cross` fails to beat `arm-c-taper` on final valid cycles or fails to produce a cross-model winning leg.
