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

## Added 22:10Z, founder on the ended bainintro card
"this summary is really bad, adopt bain principles and make this final card really really valuable".
Screenshot of the board-written fallback: Conclusion "8 of 10 cards were verified (Candidate v7 Balanced 3-Column,
Candidate v8 Final Polish Balanced, Slide v9 and 5 more); 1 closed unverified, 1 never started." What it means:
'Goal: "Research vault profile … Hire_IntroSlide.p…". The board does not show it met: 2 of 10 cards have no
accepted verdict.' Why it holds: "Read from the journal and git: 3 cards accepted by a judge, 5 closed in the room
with a receipt." Do next: "Get an independent verdict on Rebuild v9b Unclipped Flat-FF5A00. Decide whether to
restart or drop Candidate v4 Zero-Waste Column 1."

What is wrong with it: it counts cards. The rider asked for a slide and the card never says whether there is a
slide, where it is, or whether it is good. Card titles are internal working names. The goal is quoted and cut off.

The standard (how a consulting partner writes the one page a client reads):
1. Answer first. Line one answers the rider's goal in the rider's words: what was delivered, its state, where it
   is. "The intro slide is finished: New Hire_IntroSlide.pptx, version 9, accepted by an outside judge." or
   "Not finished: the slide exists (v9) but the last rebuild was never judged." Never a card count as the headline.
2. So what. One sentence on what the rider can do with it now and the one caveat that matters ("Ready to send;
   the unclipped rebuild v9b is an untested alternative, not the accepted file").
3. Support, grouped and non-overlapping, at most three lines, each a finding with its evidence link: what was
   accepted and by whom; what was tried and dropped, in one line ("7 earlier layouts were superseded"); what is
   unverified. Numbers only where they carry meaning.
4. Next steps: decisions for the rider, each with the option recommended and why, or "Nothing: it is done."
   Not chores phrased as card names.
5. The deliverable is a link/path the rider can open from the card (artifact of the last accepted card).
6. No internal names: no candidate numbers as subjects, no "closed in the room with a receipt", no truncated
   quote of the goal. Plain words; each line under about 20 words.
How: the final accepted artifact and its verdict are in the journal; the goal text is in the swarm record. The
board-written fallback must reach items 1, 2, 5 from those alone. The bird-written summary (normal case) is
prompted with this structure and refused if line one is a count or does not name the deliverable.
Rule to fail first: on the real bainintro journal, line one names the .pptx and its accepted version and contains
no "of 10 cards". Render the card before/after for bainintro and edit from the static harness.
