// R6: the end summary. Each rule has its test and, beside it, the COUNTERFACTUAL that shows the
// rule is what decides the outcome.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  birdSummary, boardFacts, checkEvidence, contributorsOf, countFlags, gitReader, mechanicalSummary,
  notVerifiedLine, parseEvidence, recordOutsideCheck, sentenceCount, summaryLines, summaryRequest,
} from './end-summary.mjs';
import { settleBoard } from '../adapter/visual-beats.mjs';

const START = '2026-12-06T10:00:00.000Z';
const card = (id, label, lane, extra = {}) => ({ id, label, title: label, lane, ownerId: null, contributors: [], judgedBy: null, verifiedBy: null, updatedSeq: 0, ...extra });
const message = (id, from, text, extra = {}) => ({ id, type: 'message', instance: from, ts: '2026-12-06T11:00:00.000Z', data: { from, text, thread: extra.thread || 'work', ...extra } });

// The shape of swarm `release` when the brief was written: 2 of 10 verified, 7 delivered without
// a verdict, 1 never picked up.
function releaseBoard() {
  return settleBoard([
    card('c1', 'Install script', 'done', { ownerId: 'starling-release/lark', contributors: ['starling-release/lark'], judgedBy: 'starling-release/kite', verifiedBy: 'starling-release/kite', updatedSeq: 120, thread: 'install' }),
    card('c2', 'Fresh install report', 'done', { ownerId: 'starling-release/rook', verifiedBy: 'room', updatedSeq: 131 }),
    ...['Help board', 'README pass', 'Demo film', 'Changelog', 'License audit', 'Security note', 'Launch post']
      .map((label, i) => card(`u${i}`, label, 'review', { ownerId: 'starling-release/tern' })),
    card('n1', 'Windows installer', 'todo'),
  ]);
}
const events = [
  message(120, 'kite', 'VERDICT: ACCEPT — the install script runs clean on a fresh machine.', { thread: 'install' }),
  message(121, 'lark', 'VERDICT: ACCEPT — my install script is fine.', { thread: 'install' }),
  message(122, 'kite', 'VERDICT: REJECT — the help board links are dead.', { thread: 'help' }),
  message(123, 'rook', 'validation/global-install.test.mjs: 14/14 passed on a clean checkout.'),
  message(124, 'rook', 'I will look at the README next.'),
  message(125, 'hobo', 'tests passed here too'),
  { ...message(90, 'kite', 'VERDICT: ACCEPT — an earlier goal.'), ts: '2026-12-05T08:00:00.000Z' },
];
const git = { commit: sha => (sha.startsWith('5257b35') ? { sha: '5257b35a9ff692ffc2be5cc2cc4a0b5a274bbacc', subject: 'merge bird/lark: 2 commit(s) from @lark', onMain: true }
  : sha.startsWith('abc1234') ? { sha: 'abc1234'.padEnd(40, '0'), subject: 'item 4: help board', onMain: false } : null) };
const ctx = board => ({ swarm: 'release', board, events, goalStartedAt: START, members: new Set(['kite', 'lark', 'rook', 'tern']), git });
const goodParts = {
  conclusion: 'The install script works on a fresh machine and the report confirms it.',
  means: 'A new rider can install Starling today; the rest of the release is not ready.',
  why: 'An outside judge accepted the script and the install suite passed on a clean checkout.',
  next: ['Get verdicts on the seven delivered cards.'],
};

test('the board summary states the verified share and names what was not verified', () => {
  const board = releaseBoard();
  const facts = boardFacts({ board, goal: 'Public release: easy install' });
  assert.deepEqual(facts.cards, { total: 10, verified: 2, unverified: 7, notStarted: 1, cancelled: 0, pct: 20 });
  const s = mechanicalSummary(facts, { swarm: 'release' });
  assert.equal(s.source, 'board');
  assert.equal(s.status, 'board');
  assert.match(s.statusLabel, /no bird wrote this/);
  assert.match(s.parts.conclusion, /^2 of 10 cards were verified/);
  assert.match(s.parts.conclusion, /7 closed unverified, 1 never started/);
  assert.match(s.parts.means, /does not show it met: 8 cards of 10 have no accepted verdict/);
  assert.match(s.notVerified, /^Not verified, 8 of 10 cards: Help board, README pass, Demo film and 4 more \(closed unverified\); Windows installer \(never started\)\.$/);
  assert.match(s.parts.next[0], /^Get an independent verdict on Help board/);
  assert.match(s.parts.next[1], /restart or drop Windows installer/);
  assert.ok(s.parts.next.length <= 3);
  // Its evidence is what the board holds: the judge's verdict and the room receipt.
  assert.deepEqual(s.evidence.map(e => [e.kind, e.ref]), [['verdict', 120], ['receipt', 131]]);

  // COUNTERFACTUAL: the same swarm with every card verified says so and has no "Not verified" line.
  const all = boardFacts({ board: settleBoard(board.map(c => ({ ...c, lane: 'done', closedAs: undefined, verifiedBy: 'room', updatedSeq: 131 }))) });
  const done = mechanicalSummary(all, { swarm: 'release' });
  assert.match(done.parts.conclusion, /^All 10 cards were verified/);
  assert.equal(done.notVerified, null);
  assert.equal(notVerifiedLine(all), null);
  assert.match(done.parts.next[0], /combined acceptance check/);
});

test('a board with nothing on it claims nothing', () => {
  const s = mechanicalSummary(boardFacts({ board: [] }), { swarm: 'empty' });
  assert.match(s.parts.conclusion, /no cards on its board/);
  assert.equal(s.notVerified, null);
  assert.deepEqual(s.evidence, []);
});

test('unmerged bird branches and a recorded combined check change what to do next', () => {
  const board = settleBoard([card('c1', 'Parser', 'done', { verifiedBy: 'room', updatedSeq: 5 })]);
  const open = mechanicalSummary(boardFacts({ board, unmerged: [{ bird: 'lark', ahead: 3 }] }));
  assert.match(open.parts.next[0], /Review and merge bird\/lark \(3 commits\)/);
  const closed = mechanicalSummary(boardFacts({ board, check: { by: 'kite', evidence: 'ran the suite: 40/40' }, merges: [{ sha: 'a'.repeat(40), bird: 'lark', approvedBy: 'kite', commits: 2 }] }));
  assert.match(closed.parts.means, /@kite recorded the combined acceptance check/);
  assert.match(closed.parts.next[0], /Nothing is open on the board/);
  assert.match(closed.evidence.at(-1).text, /bird\/lark merged · approved by @kite/);
});

test('evidence must be typed', () => {
  assert.deepEqual(parseEvidence('verdict:#120'), { kind: 'verdict', ref: 120 });
  assert.deepEqual(parseEvidence('test: 123'), { kind: 'test', ref: 123 });
  assert.deepEqual(parseEvidence('commit:5257B35'), { kind: 'commit', ref: '5257b35' });
  assert.deepEqual(parseEvidence('card:Install script'), { kind: 'card', ref: 'Install script' });
  assert.throws(() => parseEvidence('#120'), /must be verdict:#<event>/);
  assert.throws(() => parseEvidence('verdict:latest'), /needs a journal event number/);
  assert.throws(() => parseEvidence('commit:main'), /commit sha/);
});

test('a citation resolves only when the cited thing says what is claimed', () => {
  const board = releaseBoard();
  const check = item => checkEvidence([parseEvidence(item)], ctx(board))[0];

  const verdict = check('verdict:#120');
  assert.equal(verdict.ok, true);
  assert.equal(verdict.text, '@kite accepted Install script');
  assert.equal(verdict.href, '/api/source?swarm=release&event=120');

  // COUNTERFACTUALS: each differs from the accepted citation in one respect.
  assert.match(check('verdict:#999').reason, /#999 is not in this swarm's journal for this goal/);
  assert.match(check('verdict:#90').reason, /not in this swarm's journal for this goal/, 'a verdict from before this goal started');
  assert.match(check('verdict:#122').reason, /#122 is a REJECT by @kite/);
  assert.match(check('verdict:#124').reason, /#124 is not a verdict/);
  assert.match(check('verdict:#121').reason, /@lark accepting its own work/);

  assert.equal(check('test:#123').text, '@rook reported a test run');
  assert.match(check('test:#124').reason, /does not report a test run/);
  assert.match(check('test:#125').reason, /@hobo, who is not in this swarm/);

  const merged = check('commit:5257b35');
  assert.equal(merged.ok, true);
  assert.equal(merged.onMain, true);
  assert.match(merged.text, /on main$/);
  assert.match(check('commit:abc1234').text, /not on main$/, 'an unmerged commit exists, and the chip says it is not on main');
  assert.match(check('commit:deadbeef').reason, /no commit deadbeef in this repository/);

  assert.equal(check('card:c1').text, 'Install script · verified');
  assert.equal(check('card:help board').text, 'Help board · closed unverified');
  assert.equal(check('card:Windows installer').lane, 'never started');
  assert.match(check('card:Nonexistent').reason, /no card "Nonexistent" on the ended board/);
});

test('a bird summary is Unverified when one citation fails, and cited when all resolve', () => {
  const board = releaseBoard();
  const facts = boardFacts({ board });
  const build = evidence => birdSummary({ author: '@lark', parts: goodParts, evidence: evidence.map(parseEvidence), facts, ctx: ctx(board), swarm: 'release' });

  const good = build(['verdict:#120', 'test:#123', 'commit:5257b35']);
  assert.equal(good.status, 'cited');
  assert.equal(good.statusLabel, 'Citations check out');
  assert.equal(good.author, 'lark');
  // Starling's line about what was not verified is there whatever the author wrote.
  assert.match(good.notVerified, /^Not verified, 8 of 10 cards/);

  // COUNTERFACTUAL: the same summary with one event number that is not a verdict.
  const bad = build(['verdict:#124', 'test:#123', 'commit:5257b35']);
  assert.equal(bad.status, 'unverified');
  assert.equal(bad.statusLabel, 'Unverified');
  assert.equal(bad.evidence.filter(e => !e.ok).length, 1);

  // COUNTERFACTUAL: no evidence at all is not a fact either.
  assert.equal(build([]).status, 'unverified');
});

test('a count that contradicts the board is flagged with the board\'s number', () => {
  const board = releaseBoard();
  const facts = boardFacts({ board });
  assert.deepEqual(countFlags('All work is verified and 10/10 cards are done.', facts), [
    { claim: '10/10', board: '2 of 10 verified' },
    { claim: 'All work is verified', board: '2 of 10 verified' },
  ]);
  assert.deepEqual(countFlags('The release is 100% complete.', facts), [{ claim: '100%', board: '20% verified' }]);
  // COUNTERFACTUAL: the board's own numbers, and counts of other things, are not flagged.
  assert.deepEqual(countFlags('2 of 10 cards were verified, 20% done.', facts), []);
  assert.deepEqual(countFlags('The install suite passed 14/14 tests and 3 of 5 checks were verified by hand.', facts), []);

  const rosy = birdSummary({ author: 'lark', parts: { ...goodParts, conclusion: 'The release is ready: 10/10 cards done.' },
    evidence: [parseEvidence('verdict:#120')], facts, ctx: ctx(board), swarm: 'release' });
  assert.equal(rosy.status, 'unverified');
  assert.match(summaryLines(rosy).join('\n'), /the text says "10\/10"; the board says 2 of 10 verified/);
  const honest = birdSummary({ author: 'lark', parts: { ...goodParts, conclusion: 'Only 2 of 10 cards were verified: the install path.' },
    evidence: [parseEvidence('verdict:#120')], facts, ctx: ctx(board), swarm: 'release' });
  assert.equal(honest.status, 'cited');
});

test('each part is one or two sentences, and Do next is one to three actions', () => {
  const board = releaseBoard();
  const facts = boardFacts({ board });
  const build = parts => birdSummary({ author: 'lark', parts: { ...goodParts, ...parts }, evidence: [], facts, ctx: ctx(board) });
  assert.equal(sentenceCount('One. Two. Three.'), 3);
  assert.equal(sentenceCount('Starling v1.2 installs with npx. It needs Node 22, e.g. from nvm.'), 2);
  assert.throws(() => build({ why: 'First we explored. Then we proved it. Then we judged it.' }), /"Why it holds" must be one or two sentences.*has 3 sentences/);
  assert.throws(() => build({ conclusion: 'x'.repeat(321) }), /at most 320 characters/);
  assert.throws(() => build({ means: '' }), /"What it means" is missing: pass --means/);
  assert.throws(() => build({ next: [] }), /"Do next" needs one to 3 actions/);
  assert.throws(() => build({ next: ['a', 'b', 'c', 'd'] }), /"Do next" needs one to 3 actions/);
  assert.throws(() => birdSummary({ author: '', parts: goodParts, facts, ctx: ctx(board) }), /needs its author/);
  // COUNTERFACTUAL: two sentences and three actions are accepted.
  assert.equal(build({ why: 'First we explored. Then we judged it.', next: ['a', 'b', 'c'] }).parts.next.length, 3);
});

test('only a bird outside the goal can check a summary', () => {
  const board = releaseBoard();
  const facts = boardFacts({ board });
  const cited = birdSummary({ author: 'lark', parts: goodParts, evidence: [parseEvidence('verdict:#120')], facts, ctx: ctx(board), swarm: 'release' });
  const contributors = contributorsOf({ board, merges: [{ bird: 'finch' }], author: cited.author });
  assert.deepEqual([...contributors].sort(), ['finch', 'lark', 'rook', 'tern']);

  assert.throws(() => recordOutsideCheck(cited, { judge: 'lark', verdict: 'accept', contributors }), /@lark wrote this summary and cannot check it/);
  assert.throws(() => recordOutsideCheck(cited, { judge: 'tern', verdict: 'accept', contributors }), /@tern worked on this goal and cannot check its summary/);
  assert.throws(() => recordOutsideCheck(cited, { judge: 'finch', verdict: 'accept', contributors }), /@finch worked on this goal/);
  assert.throws(() => recordOutsideCheck(cited, { judge: 'hobo', verdict: 'maybe', contributors }), /accept or --verdict reject/);
  assert.throws(() => recordOutsideCheck(cited, { judge: 'hobo', verdict: 'reject', contributors }), /rejection needs its reason/);
  assert.throws(() => recordOutsideCheck(mechanicalSummary(facts), { judge: 'hobo', verdict: 'accept', contributors }), /no bird-written summary to check/);

  // COUNTERFACTUAL: the same call by a bird outside the goal is recorded.
  const checked = recordOutsideCheck(cited, { judge: '@hobo', verdict: 'accept', reason: 'read the three citations', contributors, eventId: 140 });
  assert.equal(checked.status, 'checked');
  assert.equal(checked.statusLabel, 'Checked by @hobo');
  assert.equal(checked.check.eventId, 140);
  const rejected = recordOutsideCheck(cited, { judge: 'hobo', verdict: 'reject', reason: 'the report is from before the fix', contributors });
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.statusLabel, 'Rejected by @hobo');

  // A summary whose citations do not resolve cannot be accepted into "checked".
  const broken = birdSummary({ author: 'lark', parts: goodParts, evidence: [parseEvidence('verdict:#124')], facts, ctx: ctx(board), swarm: 'release' });
  assert.throws(() => recordOutsideCheck(broken, { judge: 'hobo', verdict: 'accept', contributors }), /citations that do not resolve/);
});

test('the terminal form is four labelled lines, then the evidence', () => {
  const board = releaseBoard();
  const facts = boardFacts({ board, activeMs: 5_400_000, tokens: 1_250_000 });
  const s = birdSummary({ author: 'lark', parts: { ...goodParts, next: ['Get verdicts.', 'Drop the Windows installer.'] },
    evidence: ['verdict:#120', 'verdict:#124'].map(parseEvidence), facts, ctx: ctx(board), swarm: 'release' });
  const lines = summaryLines(s);
  assert.equal(lines[0], 'End summary (Unverified · written by @lark)');
  assert.match(lines[1], /^ {2}Conclusion: {4}The install script works/);
  assert.match(lines[2], /^ {2}What it means: A new rider/);
  assert.match(lines[3], /^ {2}Why it holds: {2}An outside judge.*Not verified, 8 of 10 cards/);
  assert.match(lines[4], /^ {2}Do next: {7}1\. Get verdicts\.$/);
  assert.match(lines[5], /^ {17}2\. Drop the Windows installer\.$/);
  assert.equal(lines[6], '  ✓ verdict #120 @kite accepted Install script');
  assert.equal(lines[7], '  ✗ verdict #124 #124 is not a verdict');
  assert.equal(lines.at(-1), '  1.5 h worked · 1.3M tokens');
  assert.deepEqual(summaryLines(null), []);
});

test('the request a bird receives carries the template and the board facts', () => {
  const facts = boardFacts({ board: releaseBoard(), goal: 'Public release', unmerged: [{ bird: 'tern', ahead: 4 }],
    merges: [{ sha: '5257b35a9ff692ffc2be5cc2cc4a0b5a274bbacc', bird: 'lark', approvedBy: 'kite', commits: 2 }] });
  const body = summaryRequest({ swarm: 'release', to: 'lark', facts });
  assert.match(body, /^End summary wanted: swarm "release" has ended\./);
  assert.match(body, /\.\/starling summary --swarm release --as lark/);
  for (const flag of ['--conclusion', '--means', '--why', '--next', '--evidence verdict:#<event>']) assert.ok(body.includes(flag), flag);
  assert.match(body, /2 of 10 cards verified \(20%\), 7 closed unverified, 1 never started, 0 cancelled\./);
  assert.match(body, /Install script \[card:c1\] · accepted by @kite #120/);
  assert.match(body, /5257b35a9 bird\/lark · approved by @kite/);
  assert.match(body, /bird\/tern · 4 commits ahead of main/);
  assert.match(body, /No combined acceptance check was recorded\./);
  // It must never read as a lifecycle marker (bridge/swarm-end.mjs reads the first line).
  assert.doesNotMatch(body, /^\s*SWARM-(?:END|REOPEN)\s*:/im);
});

test('the git reader resolves commits and merges in a real repository, and fails closed', () => {
  const root = mkdtempSync(join(tmpdir(), 'starling-summary-git-'));
  const run = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' } }).trim();
  try {
    run('init', '-q', '-b', 'main');
    writeFileSync(join(root, 'a.txt'), 'a\n');
    run('add', '.'); run('commit', '-q', '-m', 'base');
    run('checkout', '-q', '-b', 'bird/lark');
    writeFileSync(join(root, 'b.txt'), 'b\n');
    run('add', '.'); run('commit', '-q', '-m', 'item 1: lark work');
    const larkSha = run('rev-parse', 'HEAD');
    run('checkout', '-q', 'main');
    run('merge', '-q', '--no-ff', '-m', 'merge bird/lark: 1 commit(s) from @lark\n\nBird: @lark\nApproved-by: @kite\nReviewed-sha: ' + larkSha, 'bird/lark');
    run('checkout', '-q', '-b', 'bird/tern');
    writeFileSync(join(root, 'c.txt'), 'c\n');
    run('add', '.'); run('commit', '-q', '-m', 'item 2: tern work');
    const ternSha = run('rev-parse', 'HEAD');
    run('checkout', '-q', 'main');

    const reader = gitReader(root);
    assert.deepEqual(reader.commit(larkSha.slice(0, 8)), { sha: larkSha, subject: 'item 1: lark work', onMain: true });
    assert.equal(reader.commit(ternSha).onMain, false);
    assert.equal(reader.commit('deadbeef'), null);
    assert.equal(reader.commit('main; rm -rf /'), null, 'only a hex sha reaches git');
    const merges = reader.merges({ birds: ['lark', 'tern'] });
    assert.equal(merges.length, 1);
    assert.deepEqual([merges[0].bird, merges[0].approvedBy, merges[0].commits], ['lark', 'kite', 1]);
    assert.deepEqual(reader.merges({ birds: ['tern'] }), [], 'another swarm\'s bird is left out');
    assert.deepEqual(reader.unmerged(), [{ bird: 'tern', ahead: 1 }]);
    // Outside a repository every method answers "nothing", it never throws.
    const lost = gitReader(join(root, 'does-not-exist'));
    assert.equal(lost.commit(larkSha), null);
    assert.deepEqual(lost.merges(), []);
    assert.deepEqual(lost.unmerged(), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
