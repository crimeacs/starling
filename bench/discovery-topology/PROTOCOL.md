# E3 Protocol: Discovery Communication Topology on Incomplete-Spec Multi-File Engineering

Frozen before any E3 arm ran.

## Question

On multi-file software engineering tasks where the reference test suite is **withheld** (no complete scalar oracle — agents must discover edge cases from docstrings, docs, and counterfactual probes), at an **identical 6-call compute budget**:

Does Starling's **epistemic-gated discovery topology** (`ams explore --isolated` + `vettedLibrary()` evidence-only findings + unanimous blind cross-harness judge panel) beat both:
1. **`arm-1-amnesia`** (`nanoclimb`-style code-only clean-reset relay, zero chat, zero prose), and
2. **`arm-2-raw-chat`** (unstructured shared peer-chat swarm with unfiltered drafts and guesses)?

## Libraries (Unseen in Stage 1)

Two multi-file Commit0 `lite` libraries verified at `base` (~0% pass) and `reference` (100% pass) via `bench/score_commit0.py`:
- `simpy` (discrete-event simulation: `core.py`, `events.py`, `resources/`, `rt.py`)
- `parsel` (HTML/XML CSS/XPath selector engine: `selector.py`, `csstranslator.py`, `xpathfuncs.py`, `utils.py`)

## Workspace Anti-Leak Controls

For every arm, the starting directory is a fresh copy of `base_commit` with `.git`, `tests/`, and `spec.pdf.bz2` removed. Agents have no access to the withheld reference test suite or git history. Final scoring runs externally via `python3 -B bench/score_commit0.py <lib> --dir <attempt>`.

## Matched Arms (Exact 6-Call Budget Per Library, 300s Cap Per Call)

| Arm | Structure (6 calls total) | Shared Context Rule |
|---|---|---|
| `arm-1-amnesia` | 6 sequential clean-reset legs (`claude-opus-5-5` high) | Code-only baton: only package source files survive between legs; zero chat, zero prose, zero judge. |
| `arm-2-raw-chat` | 2 parallel Wave-1 builders + 2 parallel Wave-2 builders + 2 sequential polish/integration legs (`claude-opus-5-5` high) | Unfiltered peer chat: every worker reads and appends free-form prose, guesses, and commentary to a shared `CHAT.md`. |
| `arm-3-epistemic` | 2 strictly isolated explorers (`claude-opus-5-5`) → `vettedLibrary()` gate → 1 builder (`claude-opus-5-5`) → 2 blind independent judges (`claude-opus-5-5` + `gpt-6.2-sol`, `panelVerdict()`) → 1 targeted repair leg (`claude-opus-5-5`, if panel rejects) | Strictly isolated exploration; only evidence-backed `FINDING:` entries (author-stripped, `GUESS:` & raw chat excluded) pass to builder; unanimous blind panel objects on spec defects. |

## Falsification Criteria

- **Epistemic-gated discovery is falsified** if `arm-3-epistemic` fails to beat both `arm-1-amnesia` and `arm-2-raw-chat` on withheld reference test pass rate across the two libraries.
