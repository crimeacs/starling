# Project room

## Goal

Write a clear, accurate blog post explaining what agentic swarms are, how they work, and what their benefits (and honest limits) are, grounded in published research and in how Starling actually runs swarms

## Finished means

1. `post.md` exists in this folder: 1,200 to 1,800 words, plain English, for a technical but non-specialist reader.
2. It answers three questions in order, each under its own heading: what an agentic swarm is, how one works, what it buys you (benefits) and what it costs (limits).
3. Every factual claim about research or numbers carries an inline link to a public source, and every claim about Starling matches the code or docs in `/Users/anovosel/Documents/starling` (cite the file).
4. `node check.mjs` exits 0 (word count, the three headings, at least five distinct source links, no unlinked percentage).
5. An outside judge who did not write the post returns `VERDICT: ACCEPT` after spot-checking at least five claims, including one counterfactual (a claim the post must NOT make).

## Constraints

- Plain language; define every term the first time it appears. No hype words ("revolutionary", "game-changing").
- Only cite sources you opened. No invented numbers. If a number cannot be sourced, cut it.
- Writers own only their own files (see Work). Nobody edits another bird's file.
- Never run `hcom agy`/`hcom antigravity`; never `hcom listen --name <peer>`.

## Participants

| Agent | Genuine harness / session reference | Current responsibility |
|---|---|---|
| orion | Antigravity lead (Opus 5.5) | Lead: brief, picks the outline, merges, runs the judge gate |
| rumi | Codex (gpt-6.2-sol) | Outline candidate A, then source check |
| miko | Claude Code (claude-opus-5-5) | Outline candidate B (independent), then the draft |
| juno | Claude Code (claude-opus-5-5) | Outside judge (no part in outlines or draft) |

## Work

| Task | Owner | Current state / blocker | Artifact or evidence |
|---|---|---|---|
| Acceptance check script | orion | done (#12278) | `check.mjs` |
| Outline candidate A (independent, research-backed) | rumi | done | `outline-a.md` |
| Outline candidate B (independent, research-backed) | miko | done | `outline-b.md` |
| Draft the post from the chosen outline (outline B spine + A example) | miko | done (#16348, judged by juno) | `post.md` |
| Source and Starling-claim check | rumi | done (#16298) | `sources.md` |
| Outside judge review | juno | done: VERDICT ACCEPT (#16348) | `judge.md` |

## Questions awaiting answers

| Question | From → To / open help request | Why it matters | Conversation reference |
|---|---|---|---|
| None | — | — | — |

## Accepted decisions

- Two outlines are written independently before anyone reads the other (AMS explore phase), then the lead picks one and the drafter only sees the winner.
