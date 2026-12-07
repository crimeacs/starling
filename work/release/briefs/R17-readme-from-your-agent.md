# R17: rewrite the README around how people start Starling: from the agent they already have open

Founder, 2026-12-07: "with the next release, i want you to considerably rewrite readme. think how people will
actually use starling (from their local agents), write guides how to run from each".

Goes out with v0.1.2. Style rules: work/edit/BRIEF.md and work/edit/ROUND2.md (reader first, plain words, no
bold-label bullet lists, no sled, README <= 1400 words; facts stay true; limits stay: alpha, macOS-first,
Antigravity only through Google's app, the honest benchmark paragraph as committed on main).

The reader
A developer with Claude Code, Codex or Antigravity already open on a repo of theirs. They will not learn a new
CLI first. They will type something into the agent they are in. Today's README leads with `./starling` commands
in a terminal; that is the fourth way in, not the first.

What to find out first (by doing it, not by reading the old README)
For each of: Claude Code, Codex, Antigravity, plain terminal:
1. From a fresh clone + `./install.sh` (clean HOME; see memory notes "fresh-clone stranger check" and
   "fresh-archive install recipe": never `up`/`board` against the live bridge on 4399 from a clone, use
   STARLING_PORT), what does install put where so that agent can lead a swarm (the skill file, AGENTS.md, a
   slash command)? What must the user do by hand?
2. The exact words a user types in that agent to start a swarm on THEIR repo (not Starling's checkout), and what
   they see next: the board opening, birds appearing, the first reply.
3. How they add a bird, watch, answer a Rider card, and end; which of that the agent does for them.
4. What does not work or is rough from that agent (say it in the guide; list it for the lead).
You cannot log in to Codex (out of capacity until Thu) or drive Antigravity's app; for those, read the code path
and the skill, mark each step "run by me" or "read from code, not run", and give the lead the list of steps a
person must run once before release.

Deliverables
A. README.md, rewritten: what it is (two sentences) -> see it (GIF, `./starling demo`) -> install (one block) ->
   "Start from your agent": three short blocks, Claude Code / Codex / Antigravity, each the two or three lines a
   user types, each linking to its guide; terminal as the fourth -> what you will see (board, cards, a judge, the
   end card) -> limits -> the rest by link. Keep heading anchors other pages link to (grep first).
B. docs/guides/claude-code.md, codex.md, antigravity.md, terminal.md: one page each, task-ordered: before you
   start, start a swarm on your repo, give it a goal, watch, add or stop a bird, answer the rider's cards, end and
   read the end card, troubleshooting (the three failures most likely from that agent). Real commands and real
   prompts only, each one run or marked not run.
C. A test that every command and flag in README and the guides exists (`./starling <cmd> --help` or the CLI
   validator's list), so the guides cannot drift.
Not yours: the other session's uncommitted README paragraph in the root checkout (work from committed main).
CANDIDATE first on thread release-readme: the README outline with the three "start from your agent" blocks
written out, and your findings for point 4. Then build; a judge who did not write it runs every command.

## Founder's wording for the opening (2026-12-07)
Not "Starling runs several coding agents on one goal". The founder's line: Starling "allows running several
coding agents to pursue a common goal together (aka swarm riding)". Keep its three points in sentence one: you
run them (Starling lets you; it is not the actor), a common goal pursued together, and the name "swarm riding"
introduced there. You may tighten the grammar ("lets you run several coding agents on one shared goal, together:
swarm riding"); show the founder's line and yours side by side in the CANDIDATE. Use the same opening in the
repo description, the guides' first lines and the launch posts.
