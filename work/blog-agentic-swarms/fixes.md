# Fixes for post.md from sources.md

Base: `post.md` sha256 `10a4a466799c4d2bd5d9a4d2e51136c64f20be78353bae9ebb818fa8b45baa5d`. Each fix is an exact find/replace. None adds a claim or a number; every replacement is shorter than or the same length as the original.

## Rows that appear in post.md

### 1. B3: splittable work plus an outside check as a universal threshold (UNSOURCEABLE)

Line 3. Find:

> It pays off when the work splits into independent parts and when something other than the agents themselves can tell whether the result is right. When either condition is missing, a swarm mostly multiplies cost and spreads mistakes.

Replace:

> In published experiments it helped most when the work split into independent parts and something other than the agents could check the result; elsewhere, results were mixed or worse.

### 2. B16: orchestrator-worker as "the most common" shape (UNSOURCEABLE)

Line 15. Find:

> The most common production shape is **orchestrator-worker**.

Replace:

> Anthropic's research system uses an **orchestrator-worker** shape.

### 3. B27: every Starling worker gets its own git branch (WRONG, worktrees are opt-in)

Line 33. Find:

> Each agent works on its own git branch.

Replace:

> An agent started with Starling's `--worktree` option works on its own git branch.

### 4. B31: "the gains were largest on breadth-first questions" (UNSOURCEABLE, no breakdown reported)

Line 37. Find:

> it is one company's internal test, and the gains were largest on "breadth-first" questions that split into independent directions.

Replace:

> it is one company's internal test, and Anthropic says the setup suits "breadth-first" questions that split into independent directions.

### 5. B46: the 15× figure as a general budgeting rule (WRONG)

Line 65. Find:

> Is the result worth spending many times the tokens of one agent?

Replace:

> Is the result valuable enough to pay for the extra tokens?

(Rests on Anthropic's line that multi-agent systems need tasks whose value is high enough to pay for the increased performance.)

## Same rows, adjacent wording (my own catch, same evidence)

### 6. B40: 80% variance read as "part of the gain is budget" (OK row, but the post's inference exceeds it: rumi notes the analysis gives no causal estimate)

Line 51. Find:

> Part of what looks like a swarm's cleverness is simply a bigger budget, so a fair comparison gives the single agent the same budget.

Replace:

> So before crediting the coordination, compare against a single agent given the same budget.

### 7. B42/B51: larger swarms overestimating themselves (OK only scoped to Train a Program)

Line 55. Find:

> they propagated wrong assumptions, and larger swarms overestimated their own performance more

Replace:

> they propagated wrong assumptions, and on one such task larger swarms overestimated their own performance more

## Rows that do NOT appear in post.md (no change)

- B24 "exactly three AMS explorers": the post gives no AMS explorer count; "two or three agents" describes Starling's lead, not AMS.
- B24 "AMS verifier reran a decisive check": the post attributes the rerun only to Starling's `ams judge`.
- B44 Liang et al. "confidence prevents new ideas": not in the post (degeneration of thought was cut while drafting).
- B8 "METR gains only on verifiable work, losses elsewhere": the post says "helped most", matching METR's "most uplifted"; fix 1 removes the remaining overreach in the intro.
- B50 "Starling has published no benchmark results anywhere": the post says only that the 78% is AMS's result, not Starling's, and that the README says so.

Net effect: 11 fewer words (1765 -> 1754); links, headings and every number sentence unchanged, so `check.mjs` still passes (verified on a scratch copy).
