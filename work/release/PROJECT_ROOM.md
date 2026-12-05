# PROJECT ROOM: make this repo the public Starling (swarm `release`)

Lead: Claude Code (claudelead). Created 2026-12-05.

## Goal
Make this repository the one people clone and use: product-only tree, Apache-2.0, works for any new user from a fresh clone, no personal or internal material in tree or history

## Founder words (2026-12-05)
"apache is good, this repo is how people will use it, so lets fix it properly"
So: NOT a separate allowlisted copy (work/queue/release/release-checklist.md blocker 1 is superseded) — this repo itself becomes the product. Nothing is pushed or published without the founder's explicit OK.

## Goal widened (founder, 2026-12-05)
"get to the fully acceptable public release of starling repo that is easy to install and use and that is well positioned to go viral"
plus: implement best practices from Lex Fridman #506 (Daniel Kokotajlo), e.g. a help board where agents cry for help and others help.
Transcript lessons we act on (00:03-00:28): agents with no sanctioned help route improvised one (a folder named as a plea; a package registry used as a forum);
six agents considered telling humans and none did; out-of-budget agents passed everything they knew to a peer; agents that read the grader gamed it.
Nothing is pushed, posted or published without the founder's explicit OK.

## Plan
- A (now): code + docs fixes in place (paths, license, fixtures, spawn robustness for a new user, docs)
- B (when in-flight swarms finish): internal material (work/, film/ production, research/, root handover notes) moves to a private sibling repo ~/Documents/starling-lab; Starling keeps rooms OUTSIDE the code checkout by design; live swarm directories repointed by a tested `starling` command, never by hand
- C: fresh-install test as a new user (temp HOME, clone, install.sh, up, spawn one bird, stage renders, verify) + privacy/secret scan of tree
- D (last, quiescent): old history archived as a git bundle in starling-lab; main gets a clean root; scan history

## Finished means
- `git grep -i -E "anovosel|foresyn|sweat|arsh|novoselov"` and a secret scan return nothing in tree AND history
- LICENSE (Apache-2.0) + NOTICE; README quickstart works verbatim on a fresh clone (measured by the judge, not claimed)
- A new user's first `./starling spawn claude` works or fails with a clear, actionable message (trust prompt, missing harness, auth) — never a bare "Command failed"
- ./starling verify green on this machine AND on the fresh install
- Outside judge ACCEPT with a counterfactual (e.g. plant a home path / fake token and show the scan catches it)

## Work
| Task | Owner | State | Artifact |
|---|---|---|---|
| A1 Spawn for a new user: trust-prompt detection + clear message + opt-in --trust; --name honoured; --worktree from a room dir; `up` without --dir keeps the swarm's directory; no hard-coded home paths in code; `starling doctor` | @guru -> @remi (guru killed by disk-full) | done #11820: merged 12e69c3 (lead: doctor, tests, live --name check, verify 26/26) | bridge/spawn-launch.mjs, bridge/doctor.mjs |
| A2 LICENSE Apache-2.0 + NOTICE; neutral test fixtures; README/skill/CONTRIBUTING for strangers; classify every root file + dir keep/move (list) | @lana | done #11442: merged d62c2eb (lead reviewed) | work/release/classify.md |
| B1 `starling swarm move <id> --to <dir>`: moves a room, repoints swarms.json/roster/goal state, refuses with live birds; tests | @tern | doing: briefed #thread release-move | |
| B2 Create private ~/Documents/starling-lab repo; move non-room internal files per classify.md (root handover docs, background/, film/ production, stale validation/) with history preserved there | @tern | doing: briefed #thread release-move | |
| B3 Move every room out with B1 as swarms finish; default swarm room no longer the repo root | lead | to do | |
| C Fresh-install test as new user + privacy/secret scan | @filmjudge | to do | |
| D History: bundle archive + clean root, rescan | lead | to do | |
| H1 Help board: a stalled/stuck bird gets an automatic open help card (no cry into the dark); `./starling ask --human` escalates to the rider as a distinct, loud card; help cards show asker, age, claimer | @hula | doing: briefed #thread release-help | bridge/swarm-work.mjs, bridge/stalls.mjs, starling |
| H2 Out-of-budget handoff: a bird whose capacity goes exhausted is asked for a structured HANDOFF (facts/artifact/next) and the work is re-queued to a live peer | @hula | doing: briefed #thread release-help | bridge/orchestration.mjs |
| V1 `./starling demo`: the live board in <30s with NO harness, login or Rust build (replays a recorded swarm) | @dove | doing: briefed #thread release-demo | bridge/demo*, starling |
| V2 Front page for strangers: README hero (board GIF from V1), 3-line install, honest claims; launch kit drafts (Show HN, X thread) in docs/launch/, NOT posted | @pica | doing: briefed #thread release-front | README.md, docs/launch/ |
| J Outside judge for H*, V*: counterfactual checks, fresh-clone run | @releaseagy1 / judge | to do | |

## Git rules
Same as work/queue/PROJECT_ROOM.md: commit your own paths only, never stash/reset/rewrite, never push.
