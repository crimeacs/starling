# Category rule vs hand labels (lana, 2026-12-04)

**Sample:** 40 real model calls from this machine's Starling transcripts: 24 Claude Code and 16 Codex,
seed 7, excluding the labeller's own session (`sample.py`, `CATEGORIES.md`). They were hand-labelled and
committed in 84fde70 before any output of the rule was seen.

**Rule:** `bridge/token-usage.mjs` (guru, uncommitted working copy of 2026-12-04, header "THE CATEGORY RULE"),
applied through its own parsers (`createTokenLedger().turnsFor`) to the same session files. All 40 turns were
found: Claude by message id, Codex by the token record nearest the labelled timestamp (within 3 s).
Reproduce with `node work/tokens/labels/agree.mjs`; per-turn rows are in `agreement-rows.json`.
Re-running `sample.py` now draws different turns, because the transcripts kept growing after labelling. The
sample is fixed by the turn IDs in `hand-labels.jsonl`, and `agree.mjs` joins on those IDs.

## Result

| | |
|---|---|
| Raw agreement | **25 / 40 (62.5%)** |
| Cohen's kappa (hand vs rule) | **0.45** (chance agreement 0.32): moderate |
| Reading | 17 / 17 agree |
| Communication | 6 / 6 agree |
| Coding | 2 / 7 agree |
| **Testing** | **0 / 7 agree** |
| Review | 0 / 2 agree |

| hand \ rule | coding | review | reading | testing | communication | planning | other |
|---|---|---|---|---|---|---|---|
| **coding** | 2 | · | · | 5 | · | · | · |
| **review** | · | · | 1 | · | 1 | · | · |
| **reading** | · | · | 17 | · | · | · | · |
| **testing** | 2 | · | 5 | · | · | · | · |
| **communication** | · | · | · | · | 6 | · | · |
| **other** | · | · | 1 | · | · | · | · |

Rows are hand labels, columns are the rule. There were no planning turns in the sample, so planning is untested.

## Where they disagree (15 turns), grouped by cause

1. **Edit and test in one call → rule says testing, hand says coding (5: #22 #25 #26 #27 #32).** A Bash call
   that patches a file with a script and then runs the tests (`python3 - <<EOF … EOF && node x.test.mjs`)
   takes the testing clause, because testing comes before coding in the priority list. Most of that call's
   generated tokens are the patch. **Proposed:** in the priority list, put coding before testing whenever the
   command writes a file.
2. **Looking at screenshots → rule says reading, hand says testing (3: #2 #31 #39).** `Read` of a .png/.jpg
   that the bird just rendered is visual verification. **Proposed:** treat `Read` and `view_image` of an image
   file as testing.
3. **Running a test that the rule's patterns miss → rule says reading or coding, hand says testing
   (4: #3 #7 #9 #30).** Examples: `for t in …test.mjs; do node $t` (the file name sits in a variable);
   `sed -i` on a Playwright script and then running it; an inline `node` script that times a function 35
   times; a judge building a fixture in its sandbox and running it. **Proposed:** match `node $var` when the
   loop list holds *.test.*. Also, a command that both writes and runs a file under /tmp or a scratchpad
   should count as testing (it is a harness, not project code). The inline timing script is a hard case.
4. **A verdict written as text → rule says communication, hand says review (1: #6, Codex "PASS for the
   commit-time POST receipt …").** **Proposed:** text-only turns that open with PASS/FAIL/VERDICT/ACCEPT/
   REJECT/OBJECTION count as review.
5. **Context only a human sees (2: #0 #33).** #0 runs `rg`/`shasum` inside a judge's `*-validation/candidate`
   sandbox, which I labelled review; no tool-based rule can see that. In #33 (`git diff --cached`, `git log`)
   **the rule is right and my label (other) was wrong**: it is reading.

## What this means for the display

- Reading and communication are reliable as shown.
- **Coding vs testing is not reliable yet:** with this rule, testing is over-counted on edit-and-test calls
  and under-counted on screenshot checks and custom test scripts. Until the rule changes, treat the
  coding/testing split as approximate.
- Fixes 1, 2 and 4 would turn 9 of the 15 disagreements into agreements on *this* sample (34/40). That number
  was fitted on this sample, so it is not evidence. A changed rule needs a **fresh** hand-labelled sample,
  drawn after the change and labelled blind, before anyone quotes its agreement.
- This is one labeller against the rule. A second human labeller on a subsample would show how much of the
  coding/testing disagreement is the rule and how much is the labeller.
