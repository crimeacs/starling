# PROJECT ROOM: semantic token tracking (swarm `tokens`)

Lead: Claude Code (claudelead). Created 2026-12-04.

## Goal
Show, for every agent and subagent, how many tokens it used and what for at a high level (communication, arguing/review, coding, reading/research, testing, planning), from real usage data

## Founder request (2026-12-04)
"would love to also have semantic token tracking and display somewhere for each agent and subagent - like what are they using their tokens for on a high level, like communications, arguing, coding and so on"

## Finished means
- Real token counts per bird and per native subagent, read from each harness's own records (Claude Code transcripts' usage, Codex session token_count events, Antigravity where exposed) — unknown shown as unknown, never estimated silently
- Each turn's tokens assigned to one category by a deterministic, documented rule (tool calls + message intent), with an 'other' bucket; the rule is checked against a hand-labelled sample (>= 30 turns, report agreement)
- Shown on the stage per bird (e.g. a small stacked bar on hover/Inspector) and per swarm, without cluttering the wire
- Tests + ./starling verify; an outside judge accepts with one counterfactual

## Work
| Task | Owner | State | Artifact |
|---|---|---|---|
| Token data: per-turn usage from Claude/Codex/Antigravity records, per bird + subagent, categorised; snapshot field | @guru | done #11154: 846519a (live, lead checked) | bridge/token-usage.mjs |
| Display: per-bird token mix on hover/Inspector + swarm total (Mobbin refs first) | @lana | done #11107: 188380d (live hover, lead checked) | work/tokens/lead-hover-live.png |
| Rule v2 from lana's disagreements (a-d) | @guru | done #11275: 846519a + 3eb4144 | bridge/token-usage.mjs |
| Hand-labelled sample + agreement check for the category rule | @lana | round 1 #11107: 25/40, kappa 0.45; done #11207: fresh blind 40, rule vs independent annotator kappa 0.76 (0.80 after v2.1), annotators 0.82 | work/tokens/labels/ |
| Outside judge | @zulu (Claude; Antigravity judge offline) | in progress | |

## Git rules
Same as work/queue/PROJECT_ROOM.md: commit your own paths only, never stash/reset/rewrite, never push.
