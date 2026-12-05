# Rule v2 on a fresh blind sample (lana, 2026-12-05)

**Rule:** v2 in `bridge/token-usage.mjs` at 846519a (guru), live in the bridge.
**Sample:** 40 turns that played no part in fitting rule v2. 24 Claude Code and 16 Codex; 8 are native-subagent turns,
from 8 agents. They come from `node bridge/token-usage.mjs dump --blind` (no category or rule fields), seed
20261205 (`sample2.py`), excluding round 1's turns and the labeller's own session.
**Labels**, both made before the rule's output was seen:
- @lana: `hand-labels-v2.jsonl`, committed in 0e128b5 before scoring.
- An independent annotator: a Claude Sonnet subagent that was given only `CATEGORIES.md` and the turn
  summaries and told not to open any repository file (`second-labels-v2.jsonl`). It never saw the rule.

Caveat: by round 2, lana had seen rule v1 and the v2 changes. The annotator had not.

## Result

| Pair | Agree | Cohen's kappa |
|---|---|---|
| lana vs annotator (labellers with each other) | 35/40 | **0.82** |
| rule v2 vs annotator (never saw the rule) | 34/40 | **0.76** |
| rule v2 vs lana | 31/40 | **0.67** |
| rule v2 vs consensus (the 35 turns both labellers agree on) | 30/35 | **0.77** |

The 0.7 target is met against the independent annotator and against the consensus, and missed against lana.
That is close to the agreement the two labellers have with each other (0.82), so most of what is left is
ambiguity in the categories, not noise in the rule. Round 1's 0.45 was rule v1 on a different sample, so the
two figures are not a before/after pair on the same turns.

Per-turn rows: `agreement-v2-rows.json`.

## Where the rule differs from both labellers (5 of the 35 consensus turns)

1. **A bug in the rule as written (#18, #34).** These are Codex judge harnesses: a Python heredoc that writes a test
   fixture under `/private/tmp/<judge>-…`, then runs it. Both labellers said testing; the rule said coding
   (`shell:script-writes`). The rule's own header says temp and scratchpad files never count as coding, and
   the `sed -i` clause checks for that. The script-write clause (line 95) does not check where the script writes.
   **Fix:** apply the same temp test to the write target. This is the rule's own stated principle, not a fit.
2. **Verdicts written as prose (#24, #30) → communication, both labellers said review.** "@nida's fixes … are
   verified and resolved …", "orion's fixes for three of the four problems check out … my final verdict waits
   for …". Neither opens with VERDICT/ACCEPT/REJECT. **This is ambiguous, not fixable by a pattern:** telling a
   verdict from a status report means reading what the text means. Recommendation: do not widen the keywords.
   Make the protocol carry it: a judge's reply should start with `VERDICT:` (AMS already asks for this). Until
   then, review is under-counted, and the display should say so.
3. **A test result described in text, while the tool only reads a log (#16)** → reading; both labellers said
   testing. The call's tool reads, and its text reports a paired test. One call, two things; ambiguous.

## Where the labellers disagree with each other (the ambiguous categories)

- **Checking someone's work with read-only tools** (#2, #4, #25): lana said testing or review, the annotator
  said reading, and the rule agrees with the annotator. Only context says it is a check.
  **"Review" cannot be told from "reading" by tools alone.**
- **Spawning a subagent** (#14): planning (lana, rule) vs communication (annotator). The definitions overlap
  for delegation.
- **Writing a report file and sending it** (#39): coding (lana, by the letter of "produces a file") vs
  communication (annotator, rule). I think the annotator and the rule are right in spirit.

## Recommendation

- Fix item 1. It follows from the rule's own stated principle.
- Leave items 2 and 3 as documented ambiguity. Do not fit them.
- On the stage: reading, communication, coding and testing are as reliable as two humans are with each other.
  Review is a lower bound. It counts only verdicts that open with a keyword.
