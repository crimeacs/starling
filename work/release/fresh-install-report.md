# C: fresh install as a new user, plus privacy and secret scan

Judge: @wren (outside; built nothing in the product). Run on 2026-12-05 against `main` = `96c4394`.

## Setup
- A local clone of main in a scratch directory, run with an empty environment (`env -i`) and a temporary `HOME`.
  PATH held only system and Homebrew tools, `~/.local/bin` (claude), and `~/.cargo/bin`. It did not include the
  live checkout's `runtime/bin`. `RUSTUP_HOME` pointed at the existing toolchain. `CARGO_HOME` was new and empty, so
  crate downloads were measured. There was no `~/.gitconfig` and no harness logins (Claude Code and Codex both
  logged out), which is the case for a user who has the tools but has never used them.
- `STARLING_PORT=4519`. **The CLI honours `STARLING_PORT`** (`starling:96`), so the live `:4399` bridge and the real
  `runtime/` were never touched. The test bridge and the three test birds were stopped afterwards. `:4399` still
  answered 200 at the end.
- The machine was busy during the run: about 8 live agent sessions and a parallel judge run. Treat the build times
  as a busy-laptop figure.

## Step log (times are wall clock)
| Step | Time | Result |
|---|---|---|
| `git clone` (local) | 3.6 s | ok, 38 MB |
| `./install.sh` (first run) | **650 s (10 m 50 s)**, about 9 m 40 s of it the hcom clone, crate fetch and `cargo build` | **exit 1**: `FAIL git/flight.test.mjs … FlightError: git merge refused and was aborted: Committer identity unknown` |
| `git config --global user.name/email`, then `./install.sh` again | 57 s | ok, "verify passed", "Ready." |
| `./starling up --task "Add dark mode"` | 7.6 s | 0 Claude birds (trust gate, clear message); 1 Codex bird "launched" but stuck at Codex's sign-in screen, **reported to nobody**; the room goal shown is the repo's own AMS goal, not "Add dark mode" |
| `./starling doctor` (not in the README) | 3.4 s | correctly names all three problems: Claude Code login, Codex login, folder trust |
| `./starling board` | n/a | I used `--url` so that a browser would not open on the founder's desktop. The page returned 200 in 18 ms. Screenshot: the board shows the repo's internal goal at **100 %, 10/10 Done, "All work done · ./starling end"**, with no birds |
| `./starling verify` after `up` (4 runs) | about 60 s each | 26/26 once; 25/26 three times: `git/flight.test.mjs` `spawnSync node ETIMEDOUT` twice, and `validation/v2-acceptance.test.mjs` once (494 ms; the error was not captured and the failure did not come back in 3 more runs) |
| `./starling spawn claude` | 0.3 s | clear refusal with two fixes (`--trust`, or run `claude` once) |
| `./starling spawn claude --trust`, logged out | 11.8 s | "started but is waiting on its screen; hcom says: launch blocked: screen settled but the hcom plugin never connected", then a raw screen dump of Claude's first-run theme picker. It is not a bare "Command failed", but it never says **not logged in** |
| `./starling spawn codex`, logged out | 2.8 s | **silent success**: JSON with `names: ["reko"]`. The bird sits at "Sign in with ChatGPT", hcom lists it as `listening`, and `status` does not count it |

A spawn with a working login was **not reachable**. The temporary HOME has no harness credentials, and I did not
copy keychain or `auth.json` secrets into a scratch directory. Spawn for a logged-in user is covered by A1
(lead-verified live `--name` check). It was not re-measured here.

Disk cost of the first install: `hcom-swarm/` 452 MB (source plus `target/`), `~/.cargo` registry 274 MB (shared
with any existing Rust use), clone 38 MB. That is about **760 MB** and roughly **11 minutes** before the first board.

## Blockers and fixes, ranked
1. **A new user's first `./starling up` produces nothing that works, and only one of the two failures is reported.**
   Codex logged out means the bird hangs at the sign-in screen while `up`/`spawn` report success. Claude logged out
   gives a screen dump that never says "log in". `doctor` already detects both.
   *Fix:* run doctor's login checks inside `up` and `spawn` before launching. Refuse each harness that is not
   logged in, using the doctor's own message ("Codex is not logged in: run `codex login`, then spawn again").
   Make `install.sh` print the doctor summary at the end. Add `./starling doctor` to the README quickstart.
   *Check:* temp HOME with no logins → `spawn codex` exits non-zero with that line, and no hcom row is created.
2. **The quickstart points the swarm at Starling's own checkout and its internal room.** `up --task "Add dark mode"`
   without `--dir` runs in the Starling repo itself. The board then shows the repo's internal AMS goal at 100 %,
   10/10 Done, "All work done". `--task` does not become the goal.
   *Fix:* B3 (rooms out of the repo, so a clone has no `PROJECT_ROOM.md` at the root, nor in `adapter/`). Also, when
   no room exists, `up --task` should write the task as the goal. Make the README's first example
   `--dir ~/code/myapp`, or say that the bare form makes Starling work on itself.
   *Check:* fresh clone → `up --task X` → the board title is X, at 0 %.
3. **`./install.sh` fails when git has no identity.** `git/flight.test.mjs` merges without a configured committer.
   The install stops at `exit 1`, and its 6-line excerpt cuts off git's own "git config --global user.email" hint.
   *Fix:* the test sets `GIT_AUTHOR_*`/`GIT_COMMITTER_*` (or `-c user.name= -c user.email=`) in its own fixture
   repos. `install.sh` and `doctor` check `git config user.email` and say how to set it, because bird commits and
   `git merge` need it in the user's own repo too. List "git with user.name/email set" among the README
   prerequisites.
   *Check:* `env -i HOME=$(mktemp -d) … ./install.sh` → verify passes.
4. **`./starling verify` is flaky on a busy machine, and a machine running a swarm is a busy one.**
   `git/flight.test.mjs` takes 13.7 s when the machine is idle and 20–25 s under load, against the 25 s per-suite
   cap (`starling:1607`). It timed out in 4 of 7 verify runs (those with a git identity set) across this check and the H1/H2 judging.
   *Fix:* raise that suite's cap (for example to 90 s) or split it. Print "timed out after 25 s" instead of
   `spawnSync … ETIMEDOUT`.
5. **"60-second quickstart" against a measured 11 minutes and 760 MB.** *Fix:* I1 (prebuilt, checksummed hcom),
   which is pending my judgment, and V1 `./starling demo` for the first 30 seconds. Until both land, the README
   should state the build time and disk cost.
6. **The README does not mention the trust gate.** The refusal message is good, but a stranger following the README
   verbatim gets 0 Claude birds. *Fix:* one README line about the trust question and `--trust`.

## Smaller things a stranger trips on
- The installer's "Ready." text and the README hard-code `http://127.0.0.1:4399`, even with `STARLING_PORT` set.
  `STARLING_PORT` is undocumented: someone who already uses port 4399 has no way to learn about it.
- There is no `./starling down`/`stop` for the bridge. `runtime/live-starling-bridge.pid` is JSON, so
  `kill $(cat …)` fails.
- Every command prints `ExperimentalWarning: SQLite is an experimental feature` (Node 24.4). Suppress it, for
  example with `--disable-warning=ExperimentalWarning` in the launcher.
- `Lead: CLI (CLI (Terminal))` repeats itself in the status header.
- hcom lists a Codex bird waiting at the sign-in screen as `listening`, which is why nobody notices it (see blocker
  1).
- `./starling board` calls `open`. That is fine for a user, but the README could mention `--url` for headless or SSH
  use.

## Privacy and secret scan (clone of `96c4394`, all refs)
- `git grep -I -i -E 'anovosel|foresyn|sweat|novoselov'` on the tree: **30 files**, all of them in `work/` (tokens
  labels, session-end sandboxes, queue notes), `film/`, or room files. **Product-path hits: only the room files
  `PROJECT_ROOM.md` (root) and `adapter/PROJECT_ROOM.md`**, which hold absolute `/Users/…/starling` paths, a
  private sibling project path, and "Foresyn". These are B3's job (rooms out) and B2's (`work/`, `film/` to
  starling-lab). The grep for `/Users/[a-z]` outside `work/` and `film/` hits only those two files.
- `grep -w arsh`: `work/release/PROJECT_ROOM.md`, `work/release/classify.md`. Both move with `work/`.
- **History:** 15 of 106 commits add or remove a matching string (`git log --all -G`). **Commit metadata:** 72
  commits are authored and committed as the founder's real name with a personal email address (`crimeacs@…`). The
  content scan does not see this; `git log --format='%an %ae'` does. D (clean root) has to cover the author and
  committer fields too, so new commits should use a neutral identity. Add `crimeacs` to the scan pattern.
- Secrets: `gitleaks 8.30.1 detect` over the full history (all refs): **0 findings**. `gitleaks --no-git` over the
  checked-out tree: **0 findings**. A regex sweep for `sk-`, `ghp_`, `github_pat_`, `AKIA…`, `xox?-`, Telegram bot
  tokens, `AIza…` and PEM private keys across the tree and `git log -p --all`: **0 hits**. Emails in the tree are only
  fixtures (`example.com`, `starling.local`) and `codex@openai.com`.
- Not done here: the counterfactual for the scan (plant a home path or a fake token and show the scan catches it)
  belongs to the final judge pass on D.

## Verdict on C's "finished means" items, as of 96c4394
- README quickstart works verbatim on a fresh clone: **NO** (blockers 1–3).
- A new user's first `spawn claude` works or fails with a clear message: **PARTLY**. The trust refusal is clear.
  Logged out, Claude gives a screen dump with no login hint, and Codex reports a silent success.
- `./starling verify` green on the fresh install: **yes once git has an identity, but flaky** (blocker 4).
- Tree and history scans clean: **NO** until B2, B3 and D land. Secrets: clean.
