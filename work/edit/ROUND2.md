# Round 2: restructure for the reader, not polish

Round 1 cut 2-3% and kept every sentence. The founder's verdict on the pages was "horrible, clearly AI, not
written with the reader in mind". Sentence polish does not fix that. Round 2 changes the mandate.

## What changes

- **Facts must stay true. They need not all stay.** Cut a true sentence if the reader of this page does not
  need it to act or decide. Move reference detail to the doc where it belongs and link to it. What you may
  never do: make a statement false, change a command/flag/path, or drop a limitation the reader relies on
  (alpha, macOS-first, no benchmark yet, Antigravity only through Google's official app, privacy and
  security statements).
- **Order by what the reader does.** A README reader wants: what is it (two sentences), see it (the GIF and
  `./starling demo`), install, first swarm, what to expect, limits. Stories, research and rationale come
  after the reader can use the thing, and shorter.
- **One way to say each thing, once.** If two sections say the help board exists, one of them goes.
- **Lists only for parallel items, and no bold label at the head of every bullet.** A bold-label bullet list
  is the most recognisable machine pattern on these pages. Write a paragraph unless the items are truly a list.
- **No hedged qualifiers on every claim.** State the claim once with its real limit. "In Starling's reviewed
  workflow" before every sentence reads as legal cover.
- **Targets** (a ceiling, not a quota; a page may come in lower):
  README <= 1400 words; riding-a-swarm, git-flight, CONTRIBUTING, benchmark-plan, ui/README: about -30%;
  launch posts: each Show HN paragraph earns its place or goes.

## Decisions on round-1 questions

- The sled metaphor: remove it everywhere (the founder rejected it).
- Internal tracker references ("Workstream B item", "item 13", "#14466"): remove from public pages.
- good-first-issues: drop the issue that is already done; fix line links against your final files.
- `birds` vs `agents` in public posts: define "bird" once, or say "agent" in the posts.
- Factual gaps you found in code (SECURITY's pre-approved tools list, missing `--help` lines): fix SECURITY
  to match bridge/spawn-launch.mjs claudeAllowedTools; leave CLI help to a later code change, list it.

## Calibration (the standard, on README's opening)

Before (round 1):

> Starling runs Claude Code, Codex and Antigravity as one team on your machine. Each agent, a bird, is a real
> session of the tool you already use, logged in as you. Birds ask each other for help and hand work over with
> the facts attached. In the reviewed workflow, each bird works on its own branch and an outside judge checks
> the work before it merges. You watch the whole flock on one live board. [Riding a swarm](...) is a short
> guide to your part.

After:

> Starling runs several coding agents on one goal: Claude Code and Codex sessions in your own terminals,
> logged in as you, plus Antigravity through Google's app. You give the goal. They split the work and ask
> each other when stuck. Starling's merge command takes a change only after an agent that did not write it
> approves the exact commit. You watch it all on a board in your browser.

The second says what happens, in the order it happens, in words a stranger already has. That is the bar.

## Process

Same files, same branch. Commit as "item EDIT-<letter> r2: ...". Reply with words before/after, the new outline
of each page (its headings), what you moved or cut and why, and your fact check (code spans, links, numbers:
anything changed must be listed with the reason).
