// R12 fixture: a slice of a live swarm's journal on 2026-12-06 (events #22641..#34182, 53 messages), in shapes only.
// Kept from the journal: event ids, UTC times, handles, threads, intents and reply links. Every text is
// written for this file: Starling's own judge template and markers (VERDICT:, Progress:, [submit: …]) with
// neutral words around them. No path, branch name, number or sentence of the other swarm's work is in here.
//
// Commit names keep their shape, because main's R4 reads them: where an original names a commit on its
// author's own branch ("bird/btwx 8c6f08c"), on another branch, in a verdict line or in a judge request, so
// does the text here. Every commit id is made up (a hash of the real one), so two messages name the same id
// here exactly when their originals do. Branches other than bird/<handle> have made-up names.
//
// Two read-only checkers in work/release/evidence/R12/ hold the slice to the journal:
//   r4-reading.mjs         for every message: the same commit handed in, hand-in or not, the same commits named
//                          by a verdict line and by a judge request, as its original (53 of 53).
//   fixture-vs-journal.mjs every message has its original's sender, recipients, thread, intent and reply link
//                          and is read as the same kind; every card of the slice ends in the lane, with the
//                          owner and reviewer, that it has on the real journal at 21:17:27Z.
// Two cards differ, as the second prints: post-29263 has no owner here (its author's own message to the judge
// is not in the slice), and post-30922 is a card here while on the journal that judge request is filed on the
// card of the hand-in it names (#30560, not in the slice).

export const swarm = 'mmofstrat';
export const handles = ['claudelead', 'btjudge', 'btwx', 'btecon', 'btquake', 'btcrypto'];
export const idByHandle = new Map(handles.map(handle => [handle, `starling-${swarm}/${handle}`]));
export const agents = handles.map(handle => ({ id: idByHandle.get(handle), name: handle, ...(handle === 'claudelead' ? { isLead: true } : {}) }));
/** The moment of the founder's screenshot. */
export const NOW = Date.parse('2026-12-06T21:17:27Z');

function m(id, time, from, to, thread, intent, replyTo, text) {
  return { id, type: 'message', instance: from, ts: `2026-12-06T${time}.000000+00:00`,
    data: { from, delivered_to: to, mentions: to, scope: 'mentions', sender_kind: 'instance', intent, text,
      ...(thread ? { thread } : {}), ...(replyTo ? { reply_to: String(replyTo), reply_to_local: replyTo } : {}) } };
}

// `./starling ams judge`: the lead's review request. The last line is the lead's own: author, subject, summary.
const judge = (thread, artifact, check, body) => [
  '[phase: judge] INDEPENDENT JUDGE REVIEW (AMS Generator-Evaluator Separation + Counterfactual Check)',
  `[artifact: ${artifact}]`,
  `Decisive & Counterfactual Check: ${check}`,
  `You are an independent outside Judge (zero overlap with #${thread} contributors). Read the artifact/diff cold, rerun the decisive check PLUS at least 1 counterfactual probe ('COUNTERFACTUAL: <probe & outcome>'), and return an explicit verdict:`,
  "- 'VERDICT: ACCEPT — <verified evidence>' (if sound), OR",
  "- 'VERDICT: REJECT — <concrete objection for archive & backtracking>' (if flawed).",
  body,
].join('\n');
const accept = what => `VERDICT: ACCEPT — ${what}. Every claim checks out on a fresh clone.\nCOUNTERFACTUAL: reverted the change and the check went red, as it should.`;

export const events = [
  // Older reviews: the lead asks the judge, the judge accepts. These are the Done cards that held nine seats.
  m(22641, '06:25:47', 'claudelead', ['btjudge'], 'bt-wx', 'request', 0, judge('bt-wx', 'docs/area-d/price/RESULT.md', 'bird/wx-price at 71b9b72; the replay of one week',
    '@btwx Price study: one table, no change proposed. Reply VERDICT.')),
  m(23963, '14:07:51', 'claudelead', ['btjudge'], 'bt-wx', 'request', 0, judge('bt-wx', 'docs/area-d/price/RESULT.md', 'bird/wx-price at c7fac6b (on main c07eac8), second pass; the replay of one week',
    '@btwx Price study, second pass: the table with the corrected week. Reply VERDICT.')),
  m(24266, '14:25:38', 'btjudge', ['claudelead'], 'bt-wx', 'ack', 23963, accept('bird/wx-price @ c7fac6b (with e10ed39), the price study')),
  m(27401, '16:26:21', 'claudelead', ['btjudge'], 'bt-quake', 'request', 0, judge('bt-quake', 'tools/watch/executor.py', 'bird/quake-fixes at 1b0ec6e (two commits on main dd82197); replay of the host log',
    '@btquake Executor fixes: the day maximum is restored after a restart. Reply VERDICT.')),
  m(27709, '16:44:58', 'btjudge', ['claudelead'], 'bt-quake', 'ack', 27401, accept('bird/quake-fixes @ 1b0ec6e (two commits on main dd82197), the executor fixes')),
  // An older request of the lead to the same bird on the same thread, acknowledged and never reported on.
  // On the real journal this request (#28183) was still open at 20:59, and the bird's progress report landed on it.
  m(28183, '17:06:54', 'claudelead', ['btwx'], 'bt-wx', 'request', 0, '@btwx take the grid study next: the same inputs as the calendar study, one table of results.'),
  m(28200, '17:07:09', 'btwx', ['claudelead'], 'bt-wx', 'ack', 28183, 'Understood. I start on the grid study now.'),
  m(28796, '17:35:20', 'claudelead', ['btjudge'], 'bt-econ', 'request', 0, judge('bt-econ', 'docs/area-b/README.md', 'bird/btecon at cd9650f; offline run with the shuffle flag',
    '@btecon Calendar study: proposes no change. Reply VERDICT.')),
  m(28863, '17:39:04', 'claudelead', ['btjudge'], 'bt-wx', 'request', 0, judge('bt-wx', 'docs/area-d/RESULT.md', 'bird/wx-grid at da2ea3c (off main 2e024c0); inputs as in the earlier message',
    '@btwx Grid study: one part cannot be checked. Reply VERDICT.')),
  m(29263, '18:00:02', 'claudelead', ['btjudge'], 'bt-econ', 'request', 0, judge('bt-econ', 'docs/area-c/README.md', 'bird/btecon at 646cd3e; offline with a later order',
    '@btecon Intraday forecast: proposes a fix, shadow only. Reply VERDICT.')),
  m(29516, '18:09:02', 'claudelead', ['btjudge'], 'bt-econ', 'request', 0, judge('bt-econ', 'docs/area-e/NOTES.md', 'bird/econ-release at f7f88b6 (off main 72758e9); rerun the notebook cold',
    '@btecon Release timing: one rule changes. Reply VERDICT.')),
  m(29572, '18:11:37', 'btjudge', ['claudelead'], 'bt-econ', 'ack', 28796, accept('bird/btecon @ 6bf45e3 (cd9650f and the rework), the calendar study')),
  m(29588, '18:12:03', 'claudelead', ['btjudge'], 'bt-econ', 'request', 0, judge('bt-econ', 'docs/area-f/README.md', 'bird/btecon at 8a5b321; the grid on the held-out days',
    '@btecon Auction study: no change proposed. Reply VERDICT.')),
  m(29618, '18:13:40', 'claudelead', ['btjudge'], 'bt-crypto', 'request', 0, judge('bt-crypto', 'docs/area-g/SUMMARY.md', 'bird/crypto-settle at ade708f (one commit off main 72758e9); settlement replay',
    '@btcrypto Settlement study: proposes a guard. Reply VERDICT.')),
  m(30052, '18:28:45', 'btjudge', ['claudelead'], 'bt-wx', 'ack', 28863, accept('bird/wx-grid @ da2ea3c (off main 2e024c0), the grid study')),
  m(30477, '18:44:16', 'btjudge', ['claudelead'], 'bt-crypto', 'ack', 29618, accept('bird/crypto-settle @ ade708f (one commit off main 72758e9), the settlement study')),
  m(30526, '18:45:44', 'btjudge', ['claudelead'], 'bt-econ', 'ack', 29588, accept('bird/btecon @ 8a5b321, the auction study')),
  m(30907, '18:56:36', 'btjudge', ['claudelead'], 'bt-econ', 'ack', 29263, accept('bird/btecon 646cd3e and the shadow branch bird/econ-intraday 4ab2552, the intraday forecast')),
  m(30922, '18:57:00', 'claudelead', ['btjudge'], 'bt-quake', 'request', 0, judge('bt-quake', 'docs/area-h/REPLAY.md', 'bird/btquake at c4e26c8, next to bird/quake-fixes 8aec1ef; replay with a delayed feed',
    '@btquake Downgrade replay: the rule stays. Reply VERDICT.')),

  // The card of the screenshot: the lead asks the judge to review @btwx's pause fixes.
  m(30929, '18:57:08', 'claudelead', ['btjudge'], 'bt-wx', 'request', 0, judge('bt-wx', 'docs/area-a/README.md', 'bird/btwx at ceee7b1; per-section commands',
    '@btwx Pause fixes: five cannot be fixed, one passes (shadow branch to follow). Reply VERDICT per item. Use child agents.')),
  m(31370, '19:09:36', 'btjudge', ['claudelead'], 'bt-quake', 'ack', 30922, accept('bird/btquake @ c4e26c8, the downgrade replay')),
  m(31672, '19:17:29', 'claudelead', ['btjudge'], 'bt-econ', 'request', 0, judge('bt-econ', 'docs/area-i/README.md', 'bird/econ-intraday at cf0b29f (two commits on main f179f9a, replaces 4ab2552, base 38b5c46); the yield series with one day dropped',
    '@btecon Yield study: proposes a fix. Reply VERDICT.')),
  m(31709, '19:18:53', 'claudelead', ['btjudge'], 'bt-quake', 'request', 0, judge('bt-quake', 'docs/area-j/V2.md', 'bird/quake-fixes at cad1d83 (one commit on 8aec1ef); the v2 replay',
    '@btquake Executor v2: one order path added. Reply VERDICT.')),
  m(31784, '19:21:09', 'claudelead', ['btjudge'], 'bt-wx', 'request', 0, judge('bt-wx', 'docs/area-k/RESULT.md', 'bird/wx-bounds at 1a5a86f (one commit off main f179f9a, table at 1ac70d9); the station table',
    '@btwx Station study: one bound holds. Reply VERDICT.')),
  m(31799, '19:21:40', 'claudelead', ['btjudge'], 'bt-econ', 'request', 0, judge('bt-econ', 'docs/area-e/NOTES.md', 'bird/econ-release at f01da5d (on 38b5c46; next to 1a5a86f, cf0b29f and cad1d83); the delta only',
    '@btecon Release timing, the delta you asked for. Reply VERDICT.')),
  // The author submits to the judge himself. intent=request, so it is read as a dispatch.
  m(31926, '19:26:39', 'btwx', ['btjudge'], 'bt-wx', 'request', 0,
    'Two things: (A) the row I owed for the bounds branch, (B) submission 2 of the pause-fix round: bird/wx-limit a6ea53d, with its rows on bird/btwx 73a08ef. The evidence is in docs/area-a/README.md, section 6, with the commands to rerun it.'),
  m(31930, '19:26:41', 'btjudge', ['claudelead'], 'bt-econ', 'ack', 31672, accept('bird/econ-intraday @ cf0b29f (two commits on main f179f9a), with bird/btecon @ d1f10d1, the yield study')),
  m(32041, '19:29:55', 'btjudge', ['claudelead'], 'bt-quake', 'ack', 31709, accept('bird/quake-fixes @ cad1d83 (one commit on 8aec1ef), the executor v2')),
  m(32070, '19:30:41', 'btjudge', ['claudelead'], 'bt-wx', 'ack', 30929,
    'Verdict per item, pause-fix round, submission 1, bird/btwx @ ceee7b1:\n- Items one to five: cannot be fixed, agreed.\n- Item six: the limit check still fails on the flipped run. Changes are needed before it can go to shadow.'),
  m(32212, '19:35:18', 'btjudge', ['claudelead'], 'bt-econ', 'ack', 31799, accept('bird/econ-release @ 89990c7 (main 9dc5802 + e4d97db + 89990c7), the release timing delta')),
  m(32375, '19:46:20', 'btjudge', ['claudelead'], 'bt-wx', 'ack', 31784, accept('bird/wx-bounds @ 1a5a86f (one commit off main f179f9a), the station study')),
  m(32492, '19:53:16', 'btjudge', ['btwx'], 'bt-wx', 'inform', 31926,
    'VERDICT: ACCEPT — bird/wx-limit @ a6ea53d, as a move to shadow, with one change before it is merged: the default of the limit goes back to its old value.\nCOUNTERFACTUAL: flipped the sign and the test set lost, as it should.'),
  m(32722, '20:01:54', 'btwx', ['btjudge'], 'bt-wx', 'request', 32492,
    'The delta you required in #32492, on bird/wx-limit. Three commits on top of a6ea53d; the branch is now at 10352ef and merges cleanly, and the rows are on bird/btwx 54f19f7. All checks pass.'),
  m(33041, '20:23:42', 'btjudge', ['btwx'], 'bt-wx', 'inform', 32722,
    'VERDICT: ACCEPT — bird/wx-limit @ 10352ef (main 7a3c26d, rows 388fc61), for the limit part: the change I required is done.\nCOUNTERFACTUAL: left the unit on live mode and the guard stopped it.'),
  m(33116, '20:29:43', 'btwx', ['btjudge'], 'bt-wx', 'request', 33041,
    'Follow-up to #33041 (limit part accepted at 10352ef). Two commits on the branch, now bird/wx-limit 6802caf (2 files against 10352ef), rows on bird/btwx 7a5fe18. Please judge the worker delta.'),
  m(33212, '20:37:12', 'claudelead', ['btquake'], 'bt-quake', 'request', 0,
    '@btquake the owner approved deploying bird/quake-fixes cad1d83 to the live worker. I deploy; you write the runbook now, read-only on the host: files to install, backup names, the host test command.'),
  m(33373, '20:46:17', 'btjudge', ['btwx'], 'bt-wx', 'inform', 33116,
    'VERDICT: ACCEPT — bird/wx-limit @ 6802caf, the worker delta: every claim checks out and live orders are identical to 10352ef (rows 7a5fe18, 388fc61).\nCOUNTERFACTUAL: removed the new guard and the replay diverged.'),
  m(33405, '20:48:09', 'btquake', ['claudelead'], 'bt-quake', 'inform', 33212,
    'HOLD the install until my next message: one blocker found while writing the runbook. It is in my own code, so it is in both branches.'),
  m(33444, '20:49:14', 'btwx', ['btjudge'], 'bt-wx', 'inform', 33373,
    'On #33373. The scorer fix is committed before any row exists: bird/btwx 758b4cc, version name unchanged (the worker stays at 6802caf).\nOn the pre-fix scorer file the new tests fail (result line below).'),
  m(33445, '20:49:14', 'btwx', ['claudelead'], 'bt-wx', 'inform', 0,
    'Judge: the worker delta of bird/wx-limit 6802caf has its ACCEPT (#33373), and the scorer fix is on bird/btwx 758b4cc. Per the judge this clears the last condition for shadow.'),
  m(33472, '20:50:15', 'claudelead', ['btecon'], 'bt-econ', 'request', 0,
    '@btecon both runbooks are wrong on the unit lines and I have not applied them: the release script refuses a deploy unless every unit keeps its lock flag. Redo both with the flags kept.'),
  // The judge confirms. "No further change needed" was read as "change needed".
  m(33480, '20:50:30', 'btjudge', ['btwx'], 'bt-wx', 'inform', 33444,
    'Checked bird/btwx 758b4cc inline: the fix is my rule. No further change needed to the scorer.\n- Tests (mine): 8 pass.'),
  // The lead asks @btwx for a runbook. The thread already has cards, so this opened none.
  m(33486, '20:50:41', 'claudelead', ['btwx'], 'bt-wx', 'request', 0,
    '@btwx give me the exact deploy runbook for bird/wx-limit 6802caf to shadow: files to install, backup names, the host test command.'),
  m(33601, '20:55:46', 'btwx', ['claudelead'], 'bt-wx', 'inform', 33486,
    'Runbook for #33486, also committed as docs/area-a/RUNBOOK.md on bird/btwx 8c6f08c. Three things in it you would not guess: one test reads the unit file, so the suite fails outside a staging copy.'),
  m(33641, '20:56:56', 'btecon', ['claudelead'], 'bt-econ', 'inform', 33472,
    'Reply to #33472. You are right and the first runbooks were wrong: the first check failed because the unit lines dropped the flags. Both runbooks are redone with the flags kept, on bird/btecon b000735.'),
  m(33646, '20:57:12', 'btecon', ['btjudge'], 'bt-econ', 'request', 0,
    'DELTA on your conditions in #30963 and #32211, no worker code changed: bird/btecon b000735. That condition cannot be met: the release script refuses such a unit. Please judge the two unit lines with the flags kept.'),
  m(33694, '20:59:57', 'btwx', ['claudelead'], 'bt-wx', 'inform', 0,
    'Progress: runbook for 6802caf sent (#33486 reply; bird/btwx 8c6f08c). The judge confirmed the scorer fix (#33480), so the scorer is frozen before the first shadow row. Now on the lock follow-ups branch (off 6802caf, not for this deploy).'),
  m(33700, '21:00:15', 'btquake', ['btjudge'], 'bt-quake', 'request', 0,
    '[submit: bird/quake-fixes @ e3d1c07, one commit on b7c2d90] tools/watch/executor.py (+24/-13) and its test (+45). The owner approved deploying this branch (#33212); without this commit the start-up rebuild fails on a two-day log.'),
  m(33828, '21:04:21', 'btquake', ['claudelead'], 'bt-quake', 'inform', 33212,
    'Runbook for the deploy, on bird/btquake (cba097c). Read-only on the host throughout; nothing written there.\nNot verified: a real start on the host under the memory limit.'),
  m(33830, '21:04:22', 'btjudge', ['btecon'], 'bt-econ', 'inform', 33646,
    'VERDICT: ACCEPT — bird/btecon @ b000735, the two shadow unit lines with the flags kept. My earlier condition is withdrawn: the release check refuses such a unit.\nCOUNTERFACTUAL: dropped one flag and the release check refused the unit.'),
  m(33842, '21:04:33', 'btquake', ['btjudge'], 'bt-quake', 'inform', 0,
    'Addendum to my submit of bird/quake-fixes e3d1c07: the deploy runbook and the replay on the exact install set are on bird/btquake cba097c.'),
  m(33884, '21:05:11', 'btecon', ['claudelead'], 'bt-econ', 'inform', 0,
    'Judge ACCEPT #33830 for both unit lines with the flags kept (bird/btecon b000735). I ran the runbooks\' read-only after-checks at 21:04 UTC: both units active, 0 restarts.'),
  m(34182, '21:14:14', 'btwx', ['claudelead'], 'bt-wx', 'inform', 0,
    'Progress: bird/wx-lock-followups is at d5a9e21 (two commits on 6802caf; not part of the shadow deploy). It holds the judge\'s code items: the status file now shows the age of the last report. The tests pass.'),
];
