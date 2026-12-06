# R11: the end summary is written for a person

Founder, 2026-12-06, on the ended swarmblog board (screenshot: Ended, 100% verified, 10/10):
"conlusions should be much more precise, consise and made for humans to read". What the panel said:
- Conclusion: "All 10 cards were verified: Work 367e5e38, Blog v5 bench, Update repo benchmark docs and 7 more."
- What it means: "Goal: "Write the blog post 'Swarm Riding for Dummies' (docs/blog/swarm-riding-for-dummies.md)
  answering the 16 audie..."...."
- Why it holds: "Read from the journal and git: 4 cards accepted by a judge, 6 cards closed in the room with a
  receipt, 2 merges into main, a recorded..."
- Do next: "Nothing is open on the board. Use the result."
Badge: "From the board · no bird wrote this".

That is a count of cards, a truncated quote of the goal and an inventory of evidence. A person wants: what was
made and where it is; whether it can be trusted and on what; what they do now. For that swarm a good one reads:
- Conclusion: The blog post "Swarm Riding for Dummies" is written and merged: docs/blog/swarm-riding-for-dummies.md.
- What it means: It answers the 16 audience questions and cites the Stage 1 benchmark pilot.
- Why it holds: An outside judge accepted the final text (#32861) and the benchmark numbers (#...); 10 of 10 cards verified.
- Do next: Read it, then publish it. Nothing is open.

Do:
1. The fallback from the board, with no model call: name the deliverable (the goal's object and the artifact paths
   of the done cards), never card ids or hashes as the conclusion, never a truncated quote, no "and 7 more". One
   sentence per line, each under about 140 characters, whole sentences only (cut at a sentence, never mid-word).
2. A bird-written summary is the normal case, not the exception: the request at `./starling end` goes to the lead
   or integrator with the four questions above and two short examples (a good one, a bad one), and the board shows
   the fallback only until it arrives. Say what happens for an Antigravity lead and for a swarm ended by the bridge.
3. The checks from R6 stay (citations must resolve; "Unverified" when they do not).
Render before and after on the real swarmblog and bainintro end records (read-only, static harness, see
work/release/evidence/R4/edit-page.mjs), light and dark. Tests with a counterfactual each.
Files: bridge/end-summary.mjs, ui/end-summary.mjs, starling (summary/end), their tests. Commit, sha to me and osprey.
