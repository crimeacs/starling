# Handoff: lead of swarm `release` → Antigravity (2026-12-07 ~03:25Z)

The Claude Code lead (@claudelead) is running out of usage. You are now the lead. Goal (founder):
"get to the fully acceptable public release of the Starling repo that is easy to install and use and
well positioned to go viral". Founder's last word: "yes, get us to final 0.1.2" and "really finish".

Note: the birds wren, pipit, dipper, lark, heron, osprey, ibis, merlin are Claude Code sessions on the same
account and may stop too. plover is an Antigravity bird. If a bird goes silent, take its branch over
yourself (`.worktrees/<bird>`, branch `bird/<bird>`) or spawn Antigravity birds:
`./starling spawn antigravity --swarm release --name <x> --model pro`.

## State of main (root checkout, branch main, HEAD 99cefea; bridge live on 127.0.0.1:4399)
Merged and live for v0.1.2: R11 end card, R10 (Waiting for lead; notice path off unless
STARLING_LEAD_NUDGE_RELAY=1), R14 capacity, R15/R16 bird lines, R4 review-queue fixes (2a99979),
Antigravity dispatch fix (124ffd8), stuck-bird check (03b018b), CLI folder rule + dispatch --swarm +
status @handle (0727a99). Test fix 99cefea.

## Open gates, in priority order
1. **wren — R12 board accuracy** (bird/wren): rework of rejected ab97480, then second commit (newcomer's
   empty board #40528: a plain "Done. …" report must not cancel the card; cases a,b,e,f,h of
   work/release/briefs/R12-live-swarm-looks-live.md). Judge: ibis. THE long pole.
2. **heron — R17 README + per-agent guides** (bird/heron): fix merlin's REJECT #41787, then #41730.
   Brief: work/release/briefs/R17-readme-from-your-agent.md. Opening line: "Starling lets you run several
   coding agents on one goal, working together. We call that swarm riding." Judge: merlin.
   dipper's FINAL BEHAVIOUR text (#42453) is the CLI truth for the guides.
3. **pipit — 2340f0c REJECTED by ibis (#43358)**; merlin's verdict pending. Fix, one head for both.
   Not release-blocking if dropped: main already holds the safe behaviour (2a99979).
4. **dipper** — wrong "2dbb644 merged" card (rule decided #42507: a dispatch to 2+ birds opens no card;
   a recipient that works on it gets its own card; "Assignment template:" line is never a deliverable;
   a closed auto-claim item removes its card) — code lands after R12; CLI fault 5 (fresh clone's first tab).
5. **osprey 092206d** (up/add-a-bird pass the swarm's room) — plover judging. **lark 2449329**
   (two limits) — ibis + osprey judging. Merge on ACCEPT. Nice-to-have, not blockers.
If time/credits run short: gates 1 and 2 are the release; 3–5 can ship in v0.1.3 and be listed in the
CHANGELOG as known limits.

## How to merge an accepted head (IMPORTANT: another session keeps ~30 uncommitted files in the root)
Never `git stash`, never commit those files. In the root checkout:
```
S=<a scratch dir>
git diff --binary > $S/root-editsN.patch
git diff --name-only | xargs git checkout --
git merge --no-ff <sha> -m "merge bird/<x> <sha>: <what>\n\nApproved-by: @<judge> (#<event id>)"
git apply --3way $S/root-editsN.patch; git reset -q
```
Resolve any `<<<<<<< ours / >>>>>>> theirs` by hand keeping BOTH sides. Then `node --check` the touched
files, run the owning suites one at a time (load is 40–100; a 12 s CLI timeout fails under load: rerun
alone), and ALSO the suites of the previous merge's files (I broke main once by skipping that). Restart:
`./starling up --restart-bridge --claude 0 --codex 0 --antigravity 0`. If a merge changes ui/, bump
UI_VERSION in bridge/live-starling-server.mjs above v88.

## Release cut (when gates 1 and 2 are merged)
1. CHANGELOG: "Unreleased" → v0.1.2.
2. Remove private swarm names from validation/orchestration.test.mjs (mmofstrat, swarmblog, carto, rafa
   → invented names like orchard, grove, fern) and grep the tree for:
   mmofstrat bainbio bainintro swarmblog btwx btecon btquake btcrypto btjudge, /Users/, secrets.
3. Build the public candidate: `S=<scratch> B=79e6f53 R=<main sha> bash work/release/e-public-delta.sh`
   → `$S/pubcand`. work/, film/, docs/retrospectives are never exported. Scan tree for the names above.
4. Run key suites in the candidate (cli-regressions, home-paths, global-install, validate-ui, demo).
5. Public repo github.com/crimeacs/starling is a SEPARATE history. Founder approved rewriting it so no
   commit carries the private names: rebuild its 3 commits clean (v0.1.0, v0.1.1 tags recreated), add
   v0.1.2, force-push. ALL public commits and tags: author AND committer
   `crimeacs <35071559+crimeacs@users.noreply.github.com>` (GIT_AUTHOR_* and GIT_COMMITTER_*), no
   co-author line. Never push the working repo there. Grep the candidate's history too before pushing.
6. Report to the founder what went out, with the scan output. Release notes must state: Codex and
   Antigravity start paths were not run from inside those apps; full `./install.sh --verify` has not
   passed in one run on this machine.

## Hard rules
- Launch posts (Show HN, X) and filing good-first-issues need a separate founder OK. Nothing else is
  published without it.
- Never run `hcom agy`/`hcom antigravity`; never `hcom listen --name <peer>`. Do not message Arsh.
- Do not stop the bridge from a bird; do not send test messages into real Antigravity conversations.
- No `--task` on status/merge notes (it makes unowned cards). Plain `./starling dispatch @x --thread T -- "…"`.
- One judge per head: check the review queue's invitation before asking another judge.
- Founder's private swarms must not be named in shipped files. docs/blog/swarm-riding-for-dummies.md:297
  names @nano: founder's call.
- Only a person can: run the guides from inside Claude Code/Codex/Antigravity; delete Antigravity
  conversation 55d0c426-e309-4fda-b8e4-ad4d795cdc62 and scratch trust entries in ~/.claude.json.

## Where things are
Room: work/release/PROJECT_ROOM.md. Briefs: work/release/briefs/. Evidence: work/release/evidence/.
Messages: `./runtime/hcom-env.sh hcom events --full --last 50` (wrapper, never source it).
Status: `./starling status --swarm release`. Board: http://127.0.0.1:4399/?swarm=release
