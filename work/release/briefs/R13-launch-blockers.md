# R13: fix what a Hacker News visitor would trip on

Source: osprey's launch readiness report, journal #34870 (read it in full first:
./runtime/hcom-env.sh hcom events --full --last 600 from the root checkout), evidence in
work/release/evidence/launch/judge-osprey/. Public repo: github.com/crimeacs/starling at v0.1.1. You work on main
in your worktree; nothing is pushed by you. The lead exports to the public repo after the judge accepts.

Blockers
B1. .github/workflows/hcom-binaries.yml: `gh release upload ... --clobber`, so a re-pushed tag does not fail.
B2. The benchmark claim. README.md, docs/launch/show-hn.md, docs/launch/x-thread.md say what osprey's rewrites
    say: one small pilot, one run per setup, the swarm did not win, 4x tokens and time, the tinydb bugs were
    already fixed upstream (#640, #650), prompts differed between arms, not a fair comparison yet. Use osprey's
    rewrites as the base. "held-out" becomes "kept out of the workspace". The root checkout has an uncommitted,
    more careful README paragraph by another session (git -C /Users/anovosel/Documents/starling diff -- README.md,
    read-only): take its facts, check each against docs/benchmark-results.md, and write it in the README's plain
    voice (work/edit/BRIEF.md is the style bar). Do not claim Stage 2 results unless the committed docs hold them.
B3. ./install.sh must not sit silent for 16 minutes and end red on a timing suite. Default: install, link, doctor,
    a short smoke check (a few seconds), then "Ready. Next:". `./install.sh --verify` runs the full suite and
    prints each suite as it finishes. README line and the installer's own help say so. Tests in
    validation/global-install.test.mjs (failing first), and keep the existing flags working.

Improvements (osprey's numbers)
1. README: the two-line demo command directly under the tagline, above the GIF, with what it costs
   ("needs only Node and git, installs nothing, logs in to nothing").
2. README.md:87: say what --help really lists; and make `./starling ams --help`, `./starling git --help` and
   `./starling ask --help` print usage instead of "Unknown command" if that is a small change (test it).
3. README: what the installer writes outside the folder, and how to remove Starling.
4. The "nothing merges on its author's word" lines in both drafts: osprey's rewrite.
6. One line under the demo command saying what to watch for.
9. show-hn.md: title limit is 80.
10. `./starling ams` with no arguments on a fresh clone: no "Active phase: ended" panel; print usage.
Not yours: 5 (re-cutting the GIF) and 7 (filing issues); list them as open in your reply.

Done means: commit(s) on your branch, a fresh `git archive` of your head installed in a scratch folder under a
clean HOME with the README quickstart run verbatim and timed, node work/edit/factcheck.mjs on the changed docs,
suites one at a time. Reply on thread release-launch with the sha, timings, and every claim you changed with its
source line in docs/benchmark-results.md. osprey judges.
