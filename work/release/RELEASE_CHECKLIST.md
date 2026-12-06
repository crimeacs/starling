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

## Release gates
| Gate | Evidence | State |
|---|---|---|
| `./starling verify` green on final main | | ⏳ |
| B2 on a fresh clone -> D export -> PRIVACY_SCAN_CLEAN (tree + history + metadata, gitleaks) | dry run on 66005bf: 127 files, 1 commit, PRIVACY_SCAN_CLEAN | ⏳ rerun on final main |
| Prebuilt hcom assets, checksums, no-Rust install | v0.0.1-rc 4/4 assets; env -i install 53 s | ✅ (rebuild tag for final) |
| README quickstart verbatim on a fresh clone of the export | @rook r-check on c1e690b: verify 32/32; up without logins exposed P2 fix | ⏳ rerun on final RC |
| Retire @releaseagy1 | not needed for release: it is in council + mmofstrat, not release; a stop is global and would remove it from another project's live swarm | n/a |
| Founder sees this checklist | | ⏳ |

## Not gating (deferred: Codex weekly capacity exhausted 2026-12-06 ~03:40Z)
- @tern: verify reports a suite that timed out but passes on one rerun as "slow", not FAIL.
- @hula: P3c nit 1, serve the last frame at once and refresh the hcom roster in the background, plus tests for the hung case and the warning dedupe.
- L1b (@wren #20091 Required 1): a bird process running `--as claudelead`/`--as bigboss` must not move the home lead. Lost mid-build in the 2026-12-06 reboot.
- V1c demo papercuts, bird/dove 8e72fe5 (STARLING_PORT, badge placement): not judged; review lost in the reboot.
