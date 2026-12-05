# Release A2: classify every tracked root file and top-level directory

Prepared 2026-12-05 by @lana for phase B. **Nothing has been moved.** KEEP = product, ships in this repo.
MOVE = internal, goes to the private `~/Documents/starling-lab`. DELETE = no value in either place.
Counts come from `git ls-files` on `main` at 23acdb1. Lines marked **code dep** must be handled in the same change
as the move, or `./starling verify` or `install.sh` breaks.

## Root files

| Path | Verdict | Why |
|---|---|---|
| `README.md` | KEEP | Product front page; rewritten for a new user in A2. |
| `LICENSE`, `NOTICE` | KEEP | Added in A2 (Apache-2.0; NOTICE credits hcom, MIT). |
| `CONTRIBUTING.md` | KEEP | Added in A2, built from the git-flight rules. |
| `starling` | KEEP | The CLI itself. |
| `install.sh` | KEEP | Makes a fresh clone runnable. |
| `.gitignore` | KEEP | Keeps `runtime/` tokens, `hcom-swarm/`, `.worktrees/` out. Its `/0` and `/10` lines cover two stray untracked files in the root; delete those files and lines in B. |
| `start-swarm.sh` | DELETE | Older launcher that `./starling up` replaced. **Code dep:** `install.sh:142` chmods it; drop it from that line in the same commit. |
| `PROJECT_ROOM.md` | MOVE | The room for the internal AMS build (home paths, `/opt/homebrew` commands, private swarm names). **Code dep:** the bridge and CLI read `<swarm dir>/PROJECT_ROOM.md` for the home swarm, and 5 validation tests name it. The product should create it from `templates/PROJECT_ROOM.md` on first `up` (or keep it git-ignored). Decide before moving. |
| `HANDOVER.md` | MOVE | Build brief from the original handover ("The user enjoyed Antigravity's Swarm UI ... on their Mac"). History, not product. |
| `START_HERE.md` | MOVE | Entry point of the same handover package. |
| `ANTIGRAVITY_PROMPT.txt` | MOVE | Kickoff prompt for the handover. |
| `FIRST_MILESTONE.md` | MOVE | Superseded plan ("It has not been executed."). |
| `CHANGES_AND_EVIDENCE.md` | MOVE | Sprint log from 3 Dec; evidence for history, not docs. |
| `COLLABORATION_LESSONS.md` | MOVE | Notes on a podcast episode. `docs/benchmark-plan.md` links it: fix that link when moving. |
| `SOURCES.md` | MOVE | Research links for the handover. Anything still cited belongs in the docs that cite it. |
| `MANIFEST.json` | MOVE | Manifest of the handover package (revision 3); describes the old file set. |
| `UI_INTEGRATION.md` | MOVE | Early adapter notes; `ui/INTEGRATION.md` is the current version. |

## Top-level directories

| Path | Files | Verdict | Why |
|---|---|---|---|
| `.agents/` | 1 | KEEP | The `/starling-swarm` skill. Local path removed in A2. |
| `.claude/` | 1 | KEEP | Symlink so Claude Code finds the same skill. |
| `adapter/` | 14 | KEEP, except `adapter/PROJECT_ROOM.md` → MOVE | Product code and tests. The room file is an internal brief full of `/Users/...` paths. |
| `bridge/` | 24 | KEEP | Product code and tests. A2 removed the hard-coded labels for two private swarms from `multi-swarm.mjs`. Still for A1: `spawn-official-antigravity.mjs:34` home path, and `swarmRootFor()` treats `~/Documents/<repo>` as a project boundary. |
| `git/` | 2 | KEEP | Git-native flight and its tests. |
| `install/` | 1 | KEEP | `hcom-starling.patch`, applied by `install.sh`. |
| `templates/` | 2 | KEEP | Room and collaborator brief templates. |
| `ui/` | 20 | KEEP, except `ui/validation-results.json` → DELETE | Product code and tests. That JSON is a stale result from 3 Dec (8 groups; the suite has 61 now). |
| `bench/` | 1 | KEEP | Oracle for the benchmark plan. |
| `docs/` | 6 | KEEP, with edits | `git-flight.md`, `swarm-work.md`, `film.md`, `blog/`, `assets/`. Edit before publishing: `benchmark-plan.md` quotes "Founder" and refers to `mledger.py`, a private ledger script (lines 3, 73, 82, 86). `blog/agentic-swarms.md:5` quotes "our founder" (fine for a blog if the founder wants it). `film.md` and the poster depend on the film rights below. |
| `validation/` | 41 | Split | KEEP: the 7 `*.test.mjs` suites that `./starling verify` runs, and `HCOM_LICENSE.txt` (**code dep:** NOTICE and README point to it). MOVE: `messaging/`, `native_children/`, `preflight/` (incl. `HANDOVER_ADDENDUM.md`), `BUILD_PROVENANCE.json`, `README.md` and `hcom-fixes.patch`. These are de-risking evidence from 3 Dec; `install/hcom-starling.patch` supersedes the patch. Check `validation/README.md` for anything a user still needs first. |
| `background/` | 2 | MOVE | A zip of the earlier research kit and its README. History only. |
| `film/` | 102 | MOVE, then maybe KEEP the poster | Production files: scripts and candidates, review sheets with live board text, judge notes, tools (`deliver_telegram.sh` posts to a private chat), `__pycache__` `.pyc` (DELETE). Only `docs/assets/film-poster.jpg` and `docs/film.md` sit in the product, and only if the rights below are clear. |
| `work/` | 233 | MOVE | Internal rooms and evidence: `session-end` 189, `queue` 19, `tokens` 13, `manage` 8, `council` 3, `release` 1. Hand labels in `work/tokens/labels` quote real session turns. |
| `research/` | 0 tracked | MOVE (already untracked) | 37 MB on disk, git-ignored: a study for another project. It was never committed (`git log --all -- research` is empty). |

Not tracked, no action in the repo: `runtime/` (live state and tokens, ignored), `hcom-swarm/` (built hcom, 518 MB,
ignored), `.worktrees/` (bird trees, ignored).

## Film rights to confirm before the film or poster ships

- **Music:** generated from a text prompt (`film/swarm-riding/film/audio/music.json`, 62 s). Check that vendor's
  terms allow public and commercial use on the plan used.
- **Narration:** synthetic voice (`film/build/vo.pcm`). Same check, and confirm the voice is not a cloned real
  person.
- **Sky shots:** keyframes from Codex image generation, animated on Modal with Cosmos or LTX (`shots.md`). Check
  the output terms of the image model and the licence of each video model used (LTX-2.5's licence has use
  limits).
- **Board captures:** made from our own UI. Check each frame for private card text, handles or paths before
  publishing; the review sheets show live board text.

## Still to do outside A2

- `git grep -i arsh` also matches inside other words: today it hits `docs/benchmark-plan.md` for that reason
  alone. The Finished-means scan should use `git grep -i -w arsh`, or it reports false positives.
- 12 lines of code and test comments quote "founder" with dates (e.g. `adapter/card-text.test.mjs:1`, `bridge/stalls.mjs:1`).
  They name no one and are not in the Finished-means grep. I left them: they record why a rule exists. Reword
  them if the lead wants no "founder" anywhere.
