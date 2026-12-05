# Decision (item 10): should claude-note / claude-notes ship with Starling installs?

> Founder, 2026-12-04: "study if we should use /Users/anovosel/Documents/claude-note
> /Users/anovosel/Documents/claude-notes as part of starling installation (for new devices and agents), does
> it add value? make it worse? really study and decide"

## Decision

1. **`claude-notes` (the vault) never ships.** It is the founder's personal and company memory (13 GB, 5,240 Markdown notes), holding client work,
   other projects' notes and personal material. Installing Starling must not copy,
   index or reference it. This is a privacy rule, not a judgment call.
2. **`claude-note` (the tool) is not part of the default Starling install.** It stays a separate, **opt-in**
   integration, documented and off by default. Nothing in Starling depends on it.
3. **On the founder's own machine, keep using it as today.** Its Starling notes are real and sometimes the right
   ones (see the probe below). The decision is about what new devices and new users get.
4. **Starling's own memory is the repo.** Lessons a swarm learns about Starling go into tracked files (the retro
   bird from item 13 proposes them on a `bird/retro-*` branch, reviewed and merged like code). They are
   project-scoped, reviewable, versioned and shipped to every install with no extra service.
5. **Revisit when there is evidence of benefit**: claude-note becomes a default only if an equal-budget A/B on
   the Starling benchmark (`docs/benchmark-plan.md`, arm z with and without recall) shows a gain that survives
   its CI.

## Evidence

### Does recall help? Its own measurements are mixed, and its main learning study failed

- **Learning loop, preregistered public study (claude-note `docs/learning-loop-public-study-2026-10-30.md`):**
  "This implementation failed the adoption gate." First-action success on 25 transfer tasks: continually learned
  memory **13/25 (52%)**, plain growing raw history **15/25 (60%)**, frozen memory 3/25 (12%). Learned minus raw
  averaged −8 points (range −60 to +40), and late-episode first-action success fell to 30%. Accumulated memory
  did not keep getting more useful.
- **Recall finds the right note more often since the October fixes**: right note injected 28% → 78% on the
  held-out half of 80 labelled probes over 15,052 notes, p95 latency 5.3 s with the reranker
  (`docs/evals.md`, 12 Oct 2026). Finding a note is not the same as a better answer.
- **Does the answer change?** On 10 held-out questions a judge found the answer followed the team's note
  **5 times with recall and 3 without**, with a clean control (10/10 "neither" on unrelated notes). The tool's own
  docs say "Ten questions do not separate the two."

### What it did in this Starling swarm today (this bird's session, 2026-12-04)

- **Sentinel (failure hook): 0 useful out of 7.** Each time one of my commands failed, it injected notes unrelated
  to the failure: an EC2 bootstrap gotcha for an `ls` typo, Kanban transition notes for "No active agent @bali", a
  KYB concurrency test and a regtime red/green note for a JS assertion, fincrime Reddit thread notes, an AMLSim
  appendix. The real causes (macOS `/var` symlink, a stale JSON key) were found by reading the error.
- **Cross-project leakage.** Those injections put other projects' content (client and company research) into a
  Starling bird's context. In a swarm, a bird's context flows into hcom messages, board cards and commits. Shipped
  by default to new users, the same mechanism would carry their private notes into shared swarm artifacts.
- **Recall probe, 5 Starling-shaped questions** (`claude-note recall`): 2 returned a relevant Starling note in the top
  results ("swarm stuck at 69%/Backtrack…" for an hcom/Antigravity question; a git-worktree pattern note for a
  merge-conflict question). 3 led with notes from other projects (earthquake-strategy and whitehouse autoresearch
  memories for "codex sandbox git commit"; a Santander/Foresyn study for "swarm judge counterfactual"). Latency:
  5.6 s for the first (cold) query, then 0.06–0.26 s.

### Cost

- **Context:** each recall output measured 1,760–1,984 characters (≈ 450–500 tokens) per prompt, per bird. A
  10-bird swarm doing 100 prompts each would carry about 450–500k tokens of injected notes, before any sentinel
  output.
- **Install weight on a new device:** Python ≥ 3.11, uv, QMD with local embedding and reranker models, the Claude
  CLI for synthesis, an hourly background service, and hooks in each harness's settings (claude-note README). Starling
  today needs Node, git and one harness; hcom is built by `install.sh`. claude-note would more than double the setup,
  and it would touch the user's global agent settings, which Starling's installer does not do.
- **A new device starts with an empty vault,** so there is nothing to recall on day one. The benefit, where there is
  one, comes only after weeks of accumulated notes. That is the opposite of a 60-second quickstart.

## If a user opts in (documented, not automatic)

- Scope it to the swarm: one collection per Starling swarm directory, so recall returns only notes from this repo.
- Sentinel off for birds by default; recall on for the lead only, where one rider reads the notes and decides.
- Never index `runtime/` (hcom state, tokens) or other users' vaults.
- Treat hits as leads, as the tool itself says ("Existing notes remain unverified leads").

## What I did not measure

No equal-budget task-success A/B with and without recall inside a Starling swarm. That needs model spend and is
folded into the benchmark plan (stage 1 onwards, after the lead's ledger check). The 5-question probe is small and
judged by me, the author, so it is a lead, not a result. The vault's contents were sized and sampled by path only;
I did not read personal notes.
