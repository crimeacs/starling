# Release checklist: making Starling public (founder decides; nothing is pushed)

Prepared 2026-12-04 by @lana (item 12). Evidence lines name the command that found each issue.

## Done in this pass

- [x] **A fresh clone now installs and passes its tests.** Before: `runtime/` (hcom wrapper, harness links) was
  hand-made and git-ignored, so a clone could not run `./starling`. Now `./install.sh` checks Node/git/harnesses,
  clones hcom at the pinned commit, applies `install/hcom-starling.patch`, builds it, writes `runtime/`, and runs
  verify. Evidence: fresh clone in a temp dir → hcom built in 4m16s, verify 11 pass + 2 skipped (live-swarm
  suites), exit 0; with a planted failing suite, exit 1.
- [x] **The tracked hcom patch was stale.** `validation/hcom-fixes.patch` covers 5 files; the binary actually in use
  was built with a 6th change (`src/commands/events.rs`: 20 ms follow poll + flush). `install/hcom-starling.patch`
  is the full current diff (sha256 55befd3d…), so a new install gets the same hcom as this machine.
- [x] README with a 60-second quickstart, the film poster and page (`docs/film.md`), and sourced claims.
- [x] Benchmark plan (`docs/benchmark-plan.md`) and oracle (`bench/score_commit0.py`).
- [x] License options (`license-decision.md`), demo GIF plan (`demo-gif-plan.md`).

## Blockers before going public

1. **Publish a clean tree, not this history.** The history and tree hold personal and internal material: 16
   tracked files contain the founder's home path or name (`git ls-files | xargs grep -l -i anovosel`), plus
   `work/` (199 files of internal rooms, sandboxes and evidence), `film/**/review` sheets with live board text,
   `film/swarm-riding/tools/deliver_telegram.sh`, and `background/*.zip`. Recommended: build the public repo from
   an **allowlist** (`starling`, `install.sh`, `install/`, `bridge/`, `adapter/`, `ui/`, `git/`, `bench/`,
   `templates/`, `docs/`, `.agents/skills/starling-swarm/`, `validation/*.test.mjs`, `README.md`, `LICENSE`)
   into a **new repository with fresh history**, then grep that tree again for paths, names, emails and tokens.
2. **Hard-coded home paths in code.** `bridge/spawn-official-antigravity.mjs:34` defaults agentapi to
   `/Users/anovosel/.gemini/...` (should be `join(homedir(), '.gemini', ...)`); the skill says
   "Run from `/Users/anovosel/Documents/starling`" (should be "from your Starling checkout").
3. **Two verify suites assume this machine's live swarm.** `adapter/live-room-check.mjs` asserts ≥ 3 roster rows
   named zeno/nida/vega; `validation/v2-acceptance.test.mjs:479` reads `runtime/bridge-ipc.token` that its own
   test bridge never wrote. `install.sh` reports them as skipped on a fresh install, but they should skip
   themselves when there is no live swarm (owners: Workstream A / C).
4. **Test fixtures mention internal projects** ("Study Foresyn" in `bridge/multi-swarm.mjs:409`,
   `ui/validate-ui.mjs`, `adapter/visual-beats.mjs:1423`). Replace them with neutral names.
5. **LICENSE**: founder picks (recommendation Apache-2.0); then add `LICENSE` (+ `NOTICE`).
6. **Film rights**: confirm the licence of the music and of each generated shot before attaching the video.
7. **Demo GIF** (plan written; needs one real recorded run on a throwaway repo).
8. **Antigravity wording**: the README says Starling runs Antigravity only inside the official app. Have the
   founder confirm this is how they want to describe the integration in public.

## Nice to have

- Upstream the hcom patch (or publish a fork) so `install.sh` can download a binary instead of needing Rust.
- `CONTRIBUTING.md` built from the git-flight rules (bird branches, approved merges, item-numbered commits).
- A `starling doctor` that runs the installer's checks again on a machine that has drifted.
