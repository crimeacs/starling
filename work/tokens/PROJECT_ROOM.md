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
| Token data: per-turn usage from Claude/Codex/Antigravity records, per bird + subagent, categorised; snapshot field | @guru | to do | |
| Display: per-bird token mix on hover/Inspector + swarm total (Mobbin refs first) | @lana | to do | |
| Hand-labelled sample + agreement check for the category rule | @lana | to do | |
| Outside judge | @filmjudge | to do | |

## Git rules
Same as work/queue/PROJECT_ROOM.md: commit your own paths only, never stash/reset/rewrite, never push.
