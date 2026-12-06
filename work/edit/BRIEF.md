# Edit the prose: brief

Founder, 2026-12-06: "the text in repo is horrible, it is clearly AI, it was not written with reader in
mind and its not valuable from english language perspective". Goal: every public page reads as if a careful
human editor wrote it for the person reading it.

## Who reads these pages

A developer who found Starling on GitHub or Hacker News. They use Claude Code or Codex already. They have
five minutes and they want to know three things: what this does for them, how to try it, and whether to
trust it. Contributors read CONTRIBUTING and the docs later, with a task in hand.

## How to edit

1. Read the whole page first. Ask what the reader came for and put that first.
2. Cut. Most pages can lose a third of their words. Remove sentences that announce, restate, reassure or
   summarise. If a paragraph says the same thing twice, keep the better half.
3. Say the concrete thing. "Run `./starling demo`" beats "you can easily explore the board".
   Replace an abstraction with the example it stands for.
4. Short sentences, active voice, ordinary words. One idea per sentence. No semicolon chains.
5. Keep the voice of a person who built the tool and uses it: plain, a little dry, never selling.
6. Structure only where it helps. A heading per real section; a list only for things that are
   parallel; bold only for the one term a reader must not miss. No bold-label bullets in every list.

## Tells to remove (each one costs the reader's trust)

- Inflated words: seamless, robust, powerful, leverage, delve, crucial, comprehensive, streamline,
  empower, cutting-edge, game-changer, unlock, elevate, ensure (when "make sure" or nothing will do).
- Triplets for rhythm ("fast, simple and reliable"), "not just X but Y", "It's not X. It's Y.",
  "Here's the thing", "In short", "Whether you're X or Y", rhetorical questions as headings.
- Em-dash chains and colon set-ups used for drama. Use them rarely.
- Hedge stacks and filler: "simply", "just", "basically", "note that", "it is worth noting", "in order to".
- Self-description of the prose ("This guide walks you through...") unless it is the only orientation the
  reader gets.
- Over-qualified claims written to dodge criticism. State what is true once, with its limit.
- Repeated internal jargon. Starling's own words (bird, flock, rider, board, help card) are fine once
  introduced; do not invent new metaphors.

You can check a draft with the `ai-tells-validator` skill (`validate` op). Treat its output as a hint;
your judgement wins.

## What must not change

- Every command, flag, path, file name, port, version, number and link: byte-for-byte unless it is wrong,
  and if it is wrong, say so in your reply instead of silently changing it. Run each changed command's
  `--help` if you touch its description.
- Claims: do not add a claim, a number, a benchmark or a feature. Do not remove a limitation or a safety
  statement (privacy, security, Antigravity runs only in Google's official app, alpha status, no benchmark yet).
- Legal/security meaning in SECURITY.md and LICENSE text. CODE_OF_CONDUCT.md is out of scope.
- Anchors other pages link to (`#why-there-is-a-help-board` etc.). If you rename a heading, grep the repo
  for links to it and keep them working.
- Tests that pin text: run `node validation/cli-regressions.test.mjs` and `./starling verify` only if you
  touched a file a test reads; `grep -rn "<phrase>" validation bridge adapter` before changing a sentence
  that might be asserted.

## Ownership (disjoint; edit only your files)

- A: README.md, CHANGELOG.md, docs/launch/release-notes-v0.1.0.md, docs/launch/repo-metadata.md,
  .github/PULL_REQUEST_TEMPLATE.md
- B: docs/riding-a-swarm.md, docs/help-board.md, docs/swarm-work.md, docs/findings.md, docs/film.md
- C: CONTRIBUTING.md, SECURITY.md, docs/git-flight.md, docs/benchmark-plan.md
- D: ui/README.md, ui/INTEGRATION.md, templates/COLLABORATOR_BRIEF.md, templates/PROJECT_ROOM.md,
  templates/ASSIGNMENT.md
- E: docs/launch/show-hn.md, docs/launch/x-thread.md, docs/launch/demo-script.md, docs/launch/share-list.md,
  docs/launch/good-first-issues.md, docs/launch/README.md, docs/blog/agentic-swarms.md

## Done means

Each editor commits on its own branch (`item EDIT-<letter>: ...`) and replies with: the files, word count
before/after, the three edits they are proudest of (before -> after), anything they found wrong but did not
change, and the test commands they ran. The outside judge then checks every diff:
(1) no fact, command, flag, path, number, link or limitation changed or lost (diff each code span and URL);
(2) the prose is better for the reader, judged on the page, not on the diff;
COUNTERFACTUAL: the judge plants one changed flag and one AI-tell sentence in a scratch copy and confirms its
own check catches both.
