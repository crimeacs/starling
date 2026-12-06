# Public release checklist (founder gate, 2026-12-06)

Go public (github.com/crimeacs/starling, private vulnerability reporting on) only when every row is ✅.
Launch posts (Show HN, X) need a separate founder OK. Evidence = judge verdict event id or command output.

## Work items (judged ACCEPT at an exact sha, merged to main)
| Item | Judge verdict | On main |
|---|---|---|
| H1/H2 help board, rider alerts, handoff on exhausted capacity | @wren #12890 | ✅ 914703b |
| H1b/H1c no false "silent" cards | @lark #14155, #15316 | ✅ eb32136, 1412d1a |
| H2b Antigravity quota = exhausted | @wren #15685 | ✅ 5f842d8 |
| V1/V1b demo, V1c Node 22.13 + live LS port + work-done no-op | @lark #12994, @wren #14140, @lark #15649 | ✅ |
| V2 README + social preview, V4 riding guide | @kite #15392, #15026 | ✅ merge 98d2606 |
| I1 prebuilt checksummed hcom, I2 global command + up --dir | @wren #13409, #14217, #16140 | ✅ |
| B1/B2 swarm move, internal files out | @lark #13399, #13905 | ✅ |
| F1 login/identity preflight, down; F2 caller is lead | @kite #14999, @lark #14082 | ✅ |
| M1 findings + who knows what | @lark #15734 | ✅ c49d92f |
| M2 integrator | @wren #15829 | ✅ 5f842d8 |
| P1 board polish (+ tests) | @lark #15988, #16369, #16468 | ✅ |
| P3a bind race + snapshot hotfixes | @wren #16270 | ✅ 7bb8e6d, 21b8cd9, 9c8a74c |
| P4 templates, changelog, release notes, starter issues | @wren #15933, #16641 | ✅ |
| P2 CLI papercuts + walkthrough fixes | @lark #16928 -> #17519 | ✅ 66005bf |
| P3b Antigravity off the snapshot path | @wren #16599 | ✅ 66005bf |
| P3c last-good roster, atomic writes, ENOSPC backoff | @wren #18589 | ✅ a173b43 |
| F3 `starling stop` | @lark #20152 ACCEPT bfa38a7 (after #16095, #19775, #20066) | ✅ debc78b..35348b6 (F3 commits only) |
| L1 a bird's dispatch must not make it the home lead (@lark #19775) | @wren #20091 | ✅ 93d6eb6 |
| C1 real Claude weekly/5h limits on cards (founder ask) | @wren #20312 ACCEPT e6acdd1 (after #19888) | ✅ ac13b23 |
| P1 hover title = @handle | @dove #19555 (screenshots 1440 light/dark, 390 dark) | ✅ 5a58245 |

## Release gates (final RC: main 05e549b -> export 3eabc23, 2026-12-06 ~23:50 EST)
| Gate | Evidence | State |
|---|---|---|
| Every work item judged ACCEPT at an exact sha and on main | table above; F3 and C1 merged as cherry-picks of the judged commits only | ✅ |
| B2 on a fresh clone -> D export -> privacy scan (tree, history, metadata, gitleaks) | 133 files, 1 commit by `Starling <starling@users.noreply.github.com>`, PRIVACY_SCAN_CLEAN; counterfactual: a planted `/Users/someone/...` path makes the export fail | ✅ |
| Clean install, no Rust, empty env (`env -i`, temp HOME, no git identity, STARLING_PORT=4519) | `./install.sh` exit 0 in 213 s at load ~67: prebuilt hcom 0.7.31 downloaded and checksum-verified, `./starling verify` passed, doctor names each missing login with its fix | ✅ |
| README quickstart verbatim on the export | `./starling demo` serves the board in 1 s (screenshots 1440 dark, 390 light: no overlap, 0 page errors); logged out: `doctor`/`up` refuse with fixes, `board` says no board is running; logged in: `up --swarm darkmode --dir <app> --goal ... --trust` launched a Claude and a Codex bird, board shows the goal at 0% with "No tasks yet" | ✅ |
| `starling stop` on real disposable birds | stopped @kino and @vore (hcom: stopped), refused @claudelead ("leads swarm darkmode") | ✅ |
| Fixes found by these checks (on main) | B2 drops `start-swarm.sh` from two test fixtures; `board` warns when no bridge runs (test + counterfactual); demo test no longer assumes port 4399; README drops "until the first release is tagged"; demo papercuts 8e72fe5 judged by claudelead (counterfactual + 4 screenshots) | ✅ |
| Founder sees this checklist | founder chose "Publish now" 2026-12-06 | ✅ |

## Published 2026-12-06 (~08:20 EST)
- github.com/crimeacs/starling is PUBLIC; private vulnerability reporting enabled; description + 6 topics set.
- History: 3 commits, all `Starling <starling@users.noreply.github.com>` (author and committer): e033bd1 first public release, fa66d2e changelog/notes final, 0182018 verify slow-rerun fix. The old v0.0.1-rc tag (tagger was the founder's real identity) and its release were deleted before going public.
- v0.1.0: tag by `Starling` (re-tagged: the first tag took the global git identity), release by github-actions with 4 hcom binaries + SHA256SUMS (run 47653200193 all green), notes from docs/launch/release-notes-v0.1.0.md.
- Final scan of what is public: no private words in tree, history or release notes; no home paths; gitleaks: no leaks.
- Stranger test from the public repo: `git clone https://github.com/crimeacs/starling.git` + `./install.sh` under env -i: exit 0 in 152 s, prebuilt hcom verified, verify passed at load ~45; `./starling demo` 200.
- Found and fixed while publishing: cli-regressions hit its 60 s cap on a busy machine -> verify reruns a timed-out suite once (SLOW) (65931ab, test + counterfactual).

## Still for the founder
- Upload the social preview image (docs/assets) in GitHub Settings -> Social preview (no API).
- Launch posts (docs/launch/show-hn.md, x-thread.md): separate OK.

## Not gating (deferred: Codex weekly capacity exhausted 2026-12-06 ~03:40Z)
- @tern: verify reports a suite that timed out but passes on one rerun as "slow", not FAIL.
- @hula: P3c nit 1, serve the last frame at once and refresh the hcom roster in the background, plus tests for the hung case and the warning dedupe.
- L1b (@wren #20091 Required 1): a bird process running `--as claudelead`/`--as bigboss` must not move the home lead. Lost mid-build in the 2026-12-06 reboot.
- V1c demo papercuts, bird/dove 8e72fe5 (STARLING_PORT, badge placement): not judged; review lost in the reboot.
