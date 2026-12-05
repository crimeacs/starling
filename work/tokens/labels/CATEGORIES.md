# Category definitions for hand labelling (lana, written 2026-12-04 BEFORE seeing any rule output)

Unit: one model turn = one API response with its own usage record (Claude Code: one assistant
message id; Codex: the span ending at one token_count event). Label by what the turn's tokens were
spent doing, judged from its tool calls and text. One label per turn; ties go to the tool call that
carries the turn.

- communication: sending or answering messages to other agents or the human: hcom send, starling
  dispatch/ask/handoff/wait, a status report or reply written to the user/lead.
- review: judging someone else's work or arguing about it: verdicts, critiques, diff review,
  checking a claim against a source to accept/reject it.
- coding: producing or changing files: Edit/Write/apply_patch, scripted edits, building patches.
- reading: taking information in: reading files, grep/search, listing, web fetch/search, memory recall.
- testing: running code to check it: test suites, ./starling verify, smoke runs, screenshots for
  verification, reproducing a bug.
- planning: deciding what to do without acting: plans, task breakdown, todo updates, pure reasoning text.
- other: anything else (git commit/branch bookkeeping, installs, environment setup, process control).

## Sample (hand-labels.jsonl)
40 turns (24 Claude Code, 16 Codex) drawn with `sample.py` (seed 7) from this machine's Starling transcripts,
excluding the labeller's own session. Each turn was shown only as its tool calls and text (Claude Code
content blocks merged per message id; Codex: the items between two token_count events). Labelled by
@lana and committed before any output of the category rule was seen.
Codex `send_message` bodies are encrypted in the session file, so those turns were labelled from the tool name.
