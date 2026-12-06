# R6: when a swarm ends, one paragraph the rider can trust

Founder, 2026-12-06 (screenshot of an ended swarm: 100%, 10/10 done, "All work done · ./starling end"): "i have an idea
how to increase transparency of swarms, when swarm ended - lets write 1 visually parsable paragraph aka executive
summary. i guess useful will be: main conclusion, implications of this conclusion, why its true/correct (how we got to
it), what should we do with it. something like that, i want it to: 1) inspire trust that work is done and 2) actually
help us deliver".

## What to build
When a goal ends (`./starling end --swarm <id>`, and the board's ended state), Starling produces an executive summary
with four short parts, each one or two sentences, in this order:
  Conclusion: what the swarm found or built, stated as a result (not "we worked on").
  What it means: the consequence for the rider's goal.
  Why it holds: how the swarm got there, citing checkable evidence: which judge accepted what (handle + verdict event),
  commits merged (sha), tests run, and anything NOT verified or left open, said plainly.
  Do next: the one to three actions the rider should take.
Trust comes from evidence, so every claim in "Why it holds" must point to something in the journal or git that Starling
can check itself; a summary whose citations do not resolve is shown as unverified, never as fact.

## Design questions to settle first (send me CANDIDATE: your plan before building)
- Who writes it: the lead/integrator bird is asked on end (it knows the work), from a fixed template, with the board's
  facts (cards, verdicts, merges, open items, hours, tokens) attached by Starling. Read how `./starling end` and
  `./starling retro` work today (starling cmdEnd/cmdRetro, bridge/orchestration.mjs lifecycle, validation/swarm-end
  tests). The retro uses a fresh Codex review; Codex may be out of quota, so the summary must not depend on one provider.
- Who checks it: an outside bird (not a contributor) or, at minimum, Starling's own mechanical check that each cited
  event id, sha and card exists and says what is claimed. What happens if no bird is alive at end (all stopped):
  a mechanical summary from the board facts, labelled as such.
- Where it shows: at the top of the ended board (replacing the bare "All work done"), in `./starling end` output,
  `./starling status --swarm`, and saved in runtime next to the end receipt. Four labelled lines that can be read in ten
  seconds; evidence as small links/chips, not a wall of text. No bold-label bullet lists in docs prose, but in the UI
  the four labels are the structure.
- What it must not do: invent results, hide open or unverified cards (the 20% verified / 7 closed unverified case in
  swarm `release` must read as such), or block ending the swarm if writing fails (time out, fall back, say so).

## Rules
Own branch, commit only your paths, "item R6: ...". Others are in flight: pipit (R4) is changing review handling in
adapter/visual-beats.mjs, bridge/swarm-review.mjs, the board header counter in ui/flock-stage.mjs; R1 (merged) added
takeovers in bridge/swarm-work.mjs. Base on main; tell me before touching the same functions. Tests for each rule +
COUNTERFACTUAL; judge the board from rendered screenshots (`./starling demo` on another port; never stop the bridge on
4399; Playwright: PLAYWRIGHT_MODULE=/Users/anovosel/.claude/plugins/marketplaces/playwright-skill/skills/playwright-skill/node_modules/playwright/index.mjs).
Design references: try Mobbin first (ToolSearch select:mcp__mobbin__search_sections,mcp__mobbin__search_screens);
if it needs authentication say so and continue. Do not touch docs/*.md or README.md; propose doc text in your reply.
