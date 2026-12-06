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
| B1 `starling swarm move <id> --to <dir>`: moves a room, repoints swarms.json/roster/goal state, refuses with live birds; tests | @tern | done: cherry-picked d1e52e7+3467e45 (@lark REJECT #12908 -> ACCEPT #13399 at f0390fa) | bridge/swarm-move.mjs |
| B2 Create private ~/Documents/starling-lab repo; move non-room internal files per classify.md (root handover docs, background/, film/ production, stale validation/) with history preserved there | @tern | done: cherry-picked d1e52e7+3467e45 (@lark REJECT #12908 -> ACCEPT #13399 at f0390fa) | bridge/swarm-move.mjs |
| B3 Move every room out with B1 as swarms finish; default swarm room no longer the repo root | lead | to do | |
| C Fresh-install test as new user + privacy/secret scan | @wren | done: report on 96c4394 (README quickstart fails verbatim: logins, room, git identity, 11 min) -> F1, V2 items | work/release/fresh-install-report.md |
| D History: export with one clean root commit + privacy scan (d-public-export.sh) | lead | RC0 clean (see pipeline) | work/release/d-public-export.sh |
| H1 Help board: a stalled/stuck bird gets an automatic open help card (no cry into the dark); `./starling ask --human` escalates to the rider as a distinct, loud card; help cards show asker, age, claimer | @hula | done: merged 914703b (@wren ACCEPT #12890 at ef8ca93) | bridge/swarm-work.mjs, bridge/stalls.mjs, starling |
| H2 Out-of-budget handoff: a bird whose capacity goes exhausted is asked for a structured HANDOFF (facts/artifact/next) and the work is re-queued to a live peer | @hula | done: merged 914703b (@wren ACCEPT #12890 at ef8ca93) | bridge/orchestration.mjs |
| V1 `./starling demo`: the live board in <30s with NO harness, login or Rust build (replays a recorded swarm) | @dove | done: V1 7ba95ef + V1b a62bc1c (@lark #12994, @wren #14140) | bridge/demo*, starling |
| V2 Front page for strangers: README hero (board GIF from V1), 3-line install, honest claims; launch kit drafts (Show HN, X thread) in docs/launch/, NOT posted | @pica -> @rook | done: merged 98d2606 (@kite ACCEPT #15392 at 7d0ab95) | README.md, docs/launch/ |
| I1 Install without Rust: prebuilt patched hcom from our GitHub releases, checksum, cargo fallback | @hula | done: merged 90bd4f0 (@wren ACCEPT #13409 at 7be2945) | .github/workflows/hcom-binaries.yml, install.sh |
| I2 `starling` on PATH; `starling up` in any repo targets it; skill install explicit | @hula | done: part 1 dd33708, part 2 in 5f842d8 (@kite REJECT #14177 -> @wren ACCEPT #16140) | install.sh, starling |
| F1 First-run failures from C: login preflight in up/spawn, git identity, warnings, `starling down` | @tern | done: 8d2c5c0+b8f1468 (@kite REJECT #13879 -> ACCEPT #14999 at 89937b9) | starling, bridge/doctor.mjs |
| V4 Core line ('Let agents try things their own way...') + docs/riding-a-swarm.md (management science) + related projects | @pica | ACCEPT #15026 at 57f68f2; folded into @rook's README branch | README.md, docs/riding-a-swarm.md |
| M1 `starling finding` (evidence vs guess), `starling who` (whom to ask, from real activity), discoveries-that-traveled count | @dove | done: c49d92f (@lark REJECT #15217 -> ACCEPT #15734 at 498ce0b) | starling, bridge/ |
| M2 Integrator per goal + assignment template (outcome / freedom / when to involve others) | @hula | done: merged 5f842d8 with H2b + I2p2 (@wren #15829, #15685, #16140) | templates/, starling |
| F2 `up --lead <harness>` crowned a judge bird; lead must be the caller | @tern | done: 7d28b82 (@lark ACCEPT #14082 at e389988) | starling |
| H1c False 'silent' card on wake from idle (cascade) | @tern | done: @lark ACCEPT #15316 at b7745e1, cherry-picked; verify 30/30 | bridge/stalls.mjs |
| H1b False 'silent' stall after a delivery (live hourly card storm) | @hula | done: eb32136 (@lark ACCEPT #14155); bridge restarted | bridge/stalls.mjs |
| F3 `starling stop @bird`; Antigravity quota = exhausted not silent; stale LS port; work-done no-op | @dove, @hula | V1c done on main (Node 22.13, work-done no-op, live LS port; @lark #15649); H2b ACCEPT #15685 (lands with hula's branch); stop 888dad9 judged by @lark | starling, bridge/swarm-capacity.mjs |
| R Private repo github.com/crimeacs/starling (founder OK) + v0.0.1-rc tag -> binary workflow | lead | done: 4/4 binaries + SHA256SUMS on v0.0.1-rc; fresh clone env -i install from those assets, no cargo: 53 s, prebuilt hcom 0.7.31 | .github/workflows/hcom-binaries.yml |
| P1 Stranger walkthrough + board polish: fresh clone, README verbatim (demo, install, up --dir, board); board at 1440/1280/390 px, first-run and empty states, Mobbin references | @pica | done: 316ff28, 73cd5f3, 4d4c536 (@lark #15988, #16369); copy nit left (overflow sign, bird names); papercuts 4-6 -> @tern, 7-8 -> @dove | ui/, docs/assets/ |
| P2 CLI papercuts: every command's --help, bad/missing args, unknown command, typo suggestions, exit codes, no ExperimentalWarning, no 'CLI (CLI (Terminal))' | @tern | ACCEPT #17519 at 4dfa05c (+ P3b #16599); integrating with main 5f842d8 (H2b/M2 conflicts) | starling (arg parsing/help only) |
| P3c Bridge keeps last good roster on transient failure; atomic board writes + ENOSPC backoff (kite #17410) | @hula | doing #thread release-bridge-resilience | bridge/live-starling-server.mjs, bridge/project-to-swarm-board.mjs |
| P3 Debug hunt: verify 5x under load (flaky suites), bridge log errors/unhandled rejections, bridge RSS (463 MB) growth over 1 h | @kite (hunt), @tern (fixes) | 5/5 verify green under load; P3a done 7bb8e6d + hotfixes (@wren ACCEPT #16270); P3b ACCEPT #16599 at 4661099 (lands with bird/tern after P2 verdict) | findings only, fixes go to owners |
| P4 Prep for success: repo description + topics, issue/PR templates, CHANGELOG + v0.1.0 release notes, 5 good-first-issues, CONTRIBUTING check | @rook | done: merged (@wren #15933; link fix 98d2606 post-check by @wren) | .github/, CHANGELOG.md, docs/launch/ |
| J Outside judges for every merge (ACCEPT at exact sha, counterfactuals) | @wren, @lark, @kite (agy judge out of quota till Dec 8) | doing | |

## Git rules
Same as work/queue/PROJECT_ROOM.md: commit your own paths only, never stash/reset/rewrite, never push.

## Founder decisions
- 2026-12-06: make github.com/crimeacs/starling PUBLIC and enable private vulnerability reporting ONLY once every gate passes (all items ACCEPT and merged, RC rebuilt with clean privacy scan, README quickstart re-run verbatim on a fresh clone); show the checklist + evidence. Launch posts (Show HN, X) still need a separate OK. (2026-12-05, asked by the lead)
- Public commits: a neutral project identity (repo-local git user), not the founder's name/email.
- Repo home: the founder's personal GitHub account -> github.com/crimeacs/starling (handle from `gh api user`; repo name to confirm at push).
- SECURITY/CoC contact: GitHub private vulnerability reporting; no email published.

## Release pipeline (lead, 2026-12-05) — repeatable, nothing pushed
1. `git clone <this repo> rc/clean && cd rc/clean && git config user.name Starling && git config user.email starling@example.invalid`
2. `work/release/b2-move.sh <lab-dir>` in the clone (B2, @lark ACCEPT #13905): internal files -> private lab with history; product cleanup commit.
3. `STARLING_PUBLIC_AUTHOR="Starling <starling@users.noreply.github.com>" <this repo>/work/release/d-public-export.sh rc/public` (D): one clean root commit + privacy scan.
4. New-user check: `env -i HOME=<empty> ./install.sh` in rc/public; verify must pass.
RC0 on main 5df1db9: 97 files, PRIVACY_SCAN_CLEAN, install + verify passed (hcom via --hcom-bin). Missing from RC0: V2-V4 README/docs, V1b, F1, F2, I2, M1, M2 (in review).
The working repo keeps work/ until its swarms end; the public repo is the export, so no live room has to move first.
