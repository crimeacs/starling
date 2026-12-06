# R9: bring an unmerged branch onto main for the release cut

Founder, 2026-12-06: "lets get all changes together (including from other agents) and get us to main and get all
branches and make a new release for git".

You are given one or two old bird branches that were never merged and now conflict with main. For each:
1. Find out what it is and where it stood: `git log main..bird/<x>`, `git cherry main bird/<x>` (a `+` line is a patch
   main does not have), and search the journal for its verdicts
   (`./runtime/hcom-env.sh hcom events --full --last 20000 | grep -i '<sha7>'`, run from the root checkout
   /Users/anovosel/Documents/starling; read-only). Say for each unique commit: accepted by whom (event id), rejected,
   or never judged; and whether main already has the same change by another route.
2. In YOUR worktree (you start on main): `git merge bird/<x>`, resolve every conflict keeping main's newer behaviour
   where both changed the same thing (main moved a lot today: card descriptions, capacity, takeovers, tabs, token
   refresh, murmuration switch), rebuild `node ui/build-demo.mjs` if ui/ changed, bump UI_VERSION past main's if you
   touched ui or the bridge page.
3. Test, one suite at a time (the machine is loaded; parallel runs time out): the branch's own tests, then
   node ui/validate-ui.mjs, node ui/flock-stage.test.mjs, node bridge/demo.test.mjs,
   node --test validation/cli-regressions.test.mjs, node --test validation/orchestration.test.mjs, and
   `./starling verify` once at the end if the machine allows (your worktree has no runtime/, so
   validation/lead-inbox fails there for that reason only).
4. If a commit is superseded, wrong, or was rejected and not fixed, leave it out (revert it in your merge) and say so.
   Do not "fix forward" a rejected design; report it.
5. Commit, reply with: the sha to merge, what each branch adds in one line each, test results, what you left out and
   why, and anything that changes what a public user sees (commands, flags, docs) so the changelog can say it.
Never stop the bridge on 4399, never push, never touch other worktrees.
