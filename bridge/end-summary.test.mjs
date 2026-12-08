// R6: the end summary. Each rule has its test and, beside it, the COUNTERFACTUAL that shows the
// rule is what decides the outcome.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  birdSummary, boardFacts, checkEvidence, contributorsOf, countFlags, deliveryOf, factsOfRecord, gitReader, goalFile, goalObject, isFinished, mechanicalSummary, MAX_LINE_CHARS, thingNoun,
  birdHandle, notVerifiedLine, ownerlessCards, parseEvidence, pickOutsideJudge, pickWorkingAuthor, testOutcome, recordOutsideCheck, sentenceCount, sentencesOf,
  summaryCheckRequest, summaryLines, summaryOfRecord, summaryRequest,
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
const git = { commit: sha => (sha.startsWith('5257b35') ? { sha: '5257b35a9ff692ffc2be5cc2cc4a0b5a274bbacc', subject: 'merge bird/lark: 2 commit(s) from @lark', onMain: true, at: '2026-12-06T11:20:00.000Z', bird: 'lark' }
  : sha.startsWith('abc1234') ? { sha: 'abc1234'.padEnd(40, '0'), subject: 'item 4: help board', onMain: false, at: '2026-12-06T11:25:00.000Z', bird: null } : null) };
const ctx = board => ({ swarm: 'release', board, events, goalStartedAt: START, members: new Set(['kite', 'lark', 'rook', 'tern']), git });
// The birds Starling knows when a check is signed: the swarm's members and the birds running now.
const KNOWN = new Set(['kite', 'lark', 'rook', 'tern', 'finch', 'hobo', 'wren', 'merl', 'moth']);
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
  // Line one is the answer, never a count of cards; the counts are in the "so what" and the support.
  assert.equal(s.parts.conclusion, 'Not finished, and only partly verified: "Public release: easy install".');
  assert.equal(s.parts.means, 'Do not rely on it yet: 7 cards delivered without a verdict, 1 card never started.');
  assert.equal(s.parts.why, '@kite accepted 1 card (#120); 8 cards have no verdict; 1 was signed off without a judge.');
  // Eight names do not fit one line, so Starling's own list of them stays, below the four lines: every name, never "and 4 more".
  assert.equal(s.notVerified, 'Not verified, 8 of 10 cards: Help board, README pass, Demo film, Changelog, License audit, Security note, Launch post (closed unverified); Windows installer (never started).');
  // COUNTERFACTUAL: past eight names in one group the list is a count that says where the names are.
  const many = Array.from({ length: 12 }, (_, i) => card(`m${i}`, 'done', { label: `Slice ${i}`, closedBy: { handle: 'lead' } }));
  assert.equal(mechanicalSummary(boardFacts({ board: many, goal: 'Public release: easy install' }), { swarm: 'release' }).notVerified, 'Not verified, 12 of 12 cards: 12 cards, listed under Cards (closed unverified).');
  // What to do is a decision with the option Starling recommends, not a chore named after a card.
  assert.equal(s.parts.next[0], 'Decide whether the 7 unjudged cards matter for your use; recommended: get a verdict before you rely on them.');
  assert.equal(s.parts.next[1], 'Decide whether the 1 card that never started is still wanted; recommended: drop it unless the goal needs it.');
  assert.ok(s.parts.next.length <= 3);
  // Its evidence is what the board holds: the judge's verdict and the room receipt.
  assert.deepEqual(s.evidence.map(e => [e.kind, e.ref]), [['verdict', 120], ['receipt', 131]]);

  // COUNTERFACTUAL: the same swarm with every card verified says so and has no "Not verified" line.
  const all = boardFacts({ board: settleBoard(board.map(c => ({ ...c, lane: 'done', closedAs: undefined, verifiedBy: 'room', updatedSeq: 131 }))) });
  const done = mechanicalSummary(all, { swarm: 'release' });
  assert.equal(done.parts.conclusion, 'Every part is verified; the combined check of the goal is still to run.');
  assert.equal(done.parts.means, 'Every part is verified, but nobody recorded a combined check of the whole goal.');
  assert.equal(done.notVerified, null);
  assert.equal(notVerifiedLine(all), null);
  assert.equal(done.parts.next[0], 'Decide whether to run the combined check against the goal; recommended: yes, before you rely on the whole.');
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
  assert.equal(open.parts.next[0], 'Decide whether to merge bird/lark (3 commits); recommended: review first.');
  const closed = mechanicalSummary(boardFacts({ board, check: { by: 'kite', evidence: 'ran the suite: 40/40' }, merges: [{ sha: 'a'.repeat(40), bird: 'lark', approvedBy: 'kite', commits: 2 }] }));
  assert.equal(closed.parts.why, '@kite checked the whole goal; 1 was signed off without a judge; 1 merge into main.');
  assert.equal(closed.parts.next[0], 'Nothing: it is done.');
  assert.match(closed.evidence.at(-1).text, /bird\/lark merged · approved by @kite/);
});

// ---------- R11: Starling's own four lines are written for a person ----------

// The shape of another swarm when the founder read its ended board: ten verified cards, a goal
// that names the thing and its file, cards that hold files, a lead that judged, a combined check.
const BLOG_GOAL = "Write the blog post 'Offline Sync Notes' (notes/offline-sync.md) answering the 16 audience questions from https://example.com/posts/2756, grounded in how sync actually works, plus a short summary teaser.";
function blogBoard() {
  const judged = (id, label, seq, extra = {}) => card(id, label, 'done', { judgedBy: 'starling-blog/lead', verifiedBy: 'starling-blog/lead', ownerId: 'starling-blog/linden', updatedSeq: seq, ...extra });
  const receipt = (id, label, seq, path) => card(id, label, 'done', { verifiedBy: 'room', ownerId: 'starling-blog/maple', updatedSeq: seq, ...(path ? { artifactCheck: { path, exists: true } } : {}) });
  return settleBoard([
    judged('post-32747.p5hr2sq2e4yp', 'Work 367e5e38', 32861, { what: 'Independent review of Work 367e5e38', deliverable: 'check.mjs' }),
    judged('b2', 'Blog v5 bench', 32828, { deliverable: 'offline-sync.md' }),
    judged('b3', 'Update repo benchmark docs', 32828, { deliverable: 'benchmark-results.md', artifactCheck: { path: 'docs/benchmark-results.md', exists: true } }),
    receipt('b4', 'Independent zero-arm audit', 32828, 'work/hardbench/audit.md'),
    receipt('b5', 'Run Arm x Arm y', 31514, 'work/hardbench/STAGE2-REPORT.md'),
    judged('b6', 'Hardbench explore', 29442, { deliverable: 'benchmark-plan.md +4' }),
    receipt('b7', 'Explore hard benchmarks stark', 29121, 'work/hardbench/explore-rowan.md'),
    receipt('b8', 'Pre-register zero-hint hard', 29121, 'work/hardbench/PROTOCOL.md'),
    receipt('b9', 'Swarm Riding', 28667),
    receipt('b10', 'Judge Work', 28667),
  ]);
}
const blogFacts = (extra = {}) => boardFacts({ board: blogBoard(), goal: BLOG_GOAL, check: { by: 'lead', evidence: 'check.mjs exit 0' },
  merges: [{ sha: '5390fe5'.padEnd(40, '0'), bird: 'maple', approvedBy: 'nettle', commits: 1 }, { sha: '1852706'.padEnd(40, '0'), bird: 'maple', approvedBy: 'nettle', commits: 2 }], ...extra });
const fourLines = s => [s.parts.conclusion, s.parts.means, s.parts.why, ...s.parts.next];

test('R11: Starling\'s own summary names what was made and where it is, not a tally of cards', () => {
  const s = mechanicalSummary(blogFacts(), { swarm: 'blog' });
  assert.equal(s.parts.conclusion, "Written: the blog post 'Offline Sync Notes' (notes/offline-sync.md).");
  assert.equal(s.parts.means, 'Ready to use; every part was verified and the whole was checked against the goal.');
  // "it" is the card that holds the file the goal names; the event is the one that verified it.
  assert.equal(s.parts.why, '@lead accepted it (#32828), one of 4 cards it accepted; @lead checked the whole goal; 6 were signed off without a judge.');
  assert.deepEqual(s.parts.next, ['Nothing: it is done.']);
  // The file is on the card as a path of its own, with the event that verified it.
  assert.deepEqual(s.deliverable, { path: 'notes/offline-sync.md', eventId: 32828 });
  // What the founder was shown: a count of cards, a card id and a hash as the conclusion, "and 7 more".
  assert.doesNotMatch(s.parts.conclusion, /\bcards?\b|367e5e38|\d+ more/);
  assert.equal(s.notVerified, null);
  // The citations behind it are unchanged: one row per verified card and per merge.
  assert.equal(s.evidence.length, 12);

  // COUNTERFACTUAL: the same board with a goal Starling cannot restate says only what the board shows,
  // and names no file, because no card holds the thing the goal names.
  const bare = mechanicalSummary(blogFacts({ goal: 'Swarm riding, explained' }), { swarm: 'blog' });
  assert.equal(bare.parts.conclusion, 'The goal is met on the board: "Swarm riding, explained".');
  assert.equal(bare.parts.next[0], 'Nothing: it is done.');
  assert.equal(bare.deliverable, null);
  // COUNTERFACTUAL: with no combined check on record, nothing is called finished.
  const unchecked = mechanicalSummary(blogFacts({ check: null }), { swarm: 'blog' });
  assert.equal(unchecked.parts.conclusion, "Written, pending the combined check: the blog post 'Offline Sync Notes' (notes/offline-sync.md).");
  assert.equal(unchecked.parts.next[0], 'Decide whether to run the combined check against the goal; recommended: yes, before you rely on the whole.');
});

// The shape of another swarm (names invented): one slide rebuilt nine times, a card per version.
// The board ends at eight of ten; the journal holds the last file and the verdict on it.
const SLIDE_GOAL = 'Research the profile, align the creative concept, and craft a standout Acme New Hire_IntroSlide.pptx';
const SLIDE = '/work/acme/Jo_Doe_New_Hire_IntroSlide.pptx';
const sha = n => String(n).repeat(64).slice(0, 64);
function slideBoard() {
  return settleBoard([
    ...[6, 7, 8].map(v => card(`v${v}`, `Candidate v${v}`, 'done', { judgedBy: 'starling-grove/judge', verifiedBy: 'starling-grove/judge', ownerId: 'starling-grove/cedar', updatedSeq: 30000 + v })),
    ...['Slide v9', 'Design alignment', 'PPTX geometry', 'Journey map', 'Vault bio'].map((label, i) => card(`r${i}`, label, 'done', { verifiedBy: 'room', updatedSeq: 28638 })),
    // Its last event is the candidate itself (#31546): the board filed the judge's accept under another card.
    card('v9b', 'Rebuild v9b Unclipped Flat-FF5A00', 'review', { what: 'Rebuild Candidate v9b with Unclipped Flat-FF5A00 Acme Wordmark', ownerId: 'starling-grove/cedar', thread: 'slide-v9', updatedSeq: 31546 }),
    card('v4', 'Candidate v4 Zero-Waste Column 1', 'todo', { what: 'Candidate v4: Zero-Waste Column 1 + Official Vector Logos + Drop T-Shirt Labels' }),
  ]);
}
const slideMessage = (id, from, thread, text, extra = {}) => ({ ...message(id, from, text, { thread, ...extra }), ts: '2026-12-06T12:00:00.000Z' });
function slideJournal() {
  return [
    slideMessage(28100, 'grove-cedar', 'slide-build', `CANDIDATE: journey map delivered. /work/acme/journey_map.png [artifact-sha256: ${sha(1)}]`),
    ...[6, 7, 8, 9].map(v => slideMessage(30000 + v * 100, 'grove-cedar', `slide-v${v}`, `CANDIDATE: v${v} built. ${SLIDE} [artifact-sha256: ${sha(v)}]`)),
    slideMessage(31546, 'grove-cedar', 'slide-v9', `CANDIDATE: v9b built from the unclipped wordmark. ${SLIDE} [artifact-sha256: ${sha('b')}]`),
    slideMessage(31989, 'grove-judge', 'slide-v9', `VERDICT: ACCEPT — candidate v9b, sha256 ${sha('b')}: opens in PowerPoint and LibreOffice.`),
    // An older version accepted afterwards, on its own thread: it closes that card, not the delivery.
    slideMessage(32284, 'grove-judge', 'slide-v8', `VERDICT: ACCEPT — candidate v8, sha256 ${sha(8)}. This closes the review card only.`),
  ];
}
const slideFacts = (events = slideJournal(), extra = {}) => {
  const board = slideBoard();
  const delivery = deliveryOf({ events, goal: SLIDE_GOAL, board, goalStartedAt: START, endedAt: '2026-12-06T20:00:00.000Z', swarm: 'grove' });
  return { ...boardFacts({ board, goal: SLIDE_GOAL }), delivery, ...extra };
};

test('R11: line one answers the goal from the journal: the file, its accepted version, by whom; never a count of cards', () => {
  assert.equal(goalFile(SLIDE_GOAL), 'Hire_IntroSlide.pptx');
  const facts = slideFacts();
  assert.deepEqual(facts.delivery, { file: SLIDE, version: '9b', candidate: { eventId: 31546, by: 'cedar' }, verdict: { eventId: 31989, by: 'judge', accept: true },
    earlier: 4, later: 0, covered: ['v9b'], accepts: { count: 2, judges: ['judge'], branches: false } });
  const s = mechanicalSummary(facts, { swarm: 'grove' });
  // THE RULE: the .pptx and its accepted version are in line one, and no "of 10 cards".
  assert.equal(s.parts.conclusion, 'Finished: the intro slide (Jo_Doe_New_Hire_IntroSlide.pptx, version 9b), accepted by @judge.');
  assert.doesNotMatch(s.parts.conclusion, /\bcards?\b|\bof 10\b/);
  // So what, with the one caveat; the support in three findings; a decision or "Nothing".
  // The thing is called by its noun and its file, never by the goal's adjectives glued to a file name.
  assert.doesNotMatch(s.parts.conclusion, /standout|Acme/);
  assert.equal(s.parts.means, 'Ready to use.');
  // Accepted, and nothing was worked on after: the summary is marked finished, and what was left open is earlier work.
  assert.equal(s.finished, true);
  // The card of the accepted version is not listed as unverified one click on: the accept covers it.
  assert.equal(s.notVerified, 'Earlier work not verified, 1 card from before the accepted version: Candidate v4 Zero-Waste Column 1 (never started).');
  assert.equal(s.facts.open, 1);
  assert.deepEqual([s.facts.cards.verified, s.facts.cards.total], [8, 10], 'the board\'s own count is not rewritten');
  assert.equal(s.evidence[0].delivery, true);
  assert.ok(s.evidence.slice(1).every(row => row.delivery !== true));
  assert.equal(s.parts.why, '@judge accepted version 9b (#31989); 4 earlier versions were superseded; 1 card never got a verdict.');
  assert.deepEqual(s.parts.next, ['Nothing: it is done.']);
  // COUNTERFACTUAL: a card of the same name whose last event is an earlier one is not the judged version's card.
  const stale = slideBoard().map(c => (c.id === 'v9b' ? { ...c, thread: 'slide-old', updatedSeq: 30950 } : c));
  const older = { ...boardFacts({ board: stale, goal: SLIDE_GOAL }), delivery: deliveryOf({ events: slideJournal(), goal: SLIDE_GOAL, board: stale, goalStartedAt: START, swarm: 'grove' }) };
  assert.deepEqual(older.delivery.covered, []);
  assert.match(mechanicalSummary(older).notVerified, /^Earlier work not verified, 2 cards from before the accepted version: Rebuild v9b Unclipped Flat-FF5A00 \(closed unverified\); /);
  assert.match(mechanicalSummary(older).parts.why, /; 2 cards never got a verdict\.$/);
  // A card on the candidate's thread whose last event lies between the candidate and the verdict is covered too; one past the verdict is later work.
  const between = seq => deliveryOf({ events: slideJournal(), goal: SLIDE_GOAL, goalStartedAt: START, swarm: 'grove', board: slideBoard().map(c => (c.id === 'v9b' ? { ...c, updatedSeq: seq } : c)) });
  assert.deepEqual([between(31700).covered, between(31700).later], [['v9b'], 0]);
  assert.deepEqual([between(31990).covered, between(31990).later], [[], 1]);
  // COUNTERFACTUAL: the same card on another thread is somebody else's work in those minutes.
  assert.deepEqual(deliveryOf({ events: slideJournal(), goal: SLIDE_GOAL, goalStartedAt: START, swarm: 'grove', board: slideBoard().map(c => (c.id === 'v9b' ? { ...c, thread: 'slide-old', updatedSeq: 31700 } : c)) }).covered, []);
  // A rejected version's card got its verdict too, and is still not verified.
  const refused = slideFacts(slideJournal().map(ev => (ev.id === 31989 ? slideMessage(31989, 'grove-judge', 'slide-v9', `VERDICT: REJECT — candidate v9b, sha256 ${sha('b')}: clipped.`) : ev)));
  assert.match(mechanicalSummary(refused).parts.why, /^@judge rejected version 9b \(#31989\); 4 earlier versions were superseded; 1 card never got a verdict\.$/);
  assert.match(mechanicalSummary(refused).notVerified, /^Not verified, 2 of 10 cards: Rebuild v9b Unclipped Flat-FF5A00 \(closed unverified\); /);
  // The file the rider opens, as posted (the CLI and the bridge put the path found on disk here).
  assert.deepEqual(s.deliverable, { path: SLIDE, eventId: 31989 });
  assert.deepEqual(mechanicalSummary({ ...facts, delivery: { ...facts.delivery, path: '/srv/decks/acme/Jo_Doe_New_Hire_IntroSlide.pptx' } }).deliverable, { path: '/srv/decks/acme/Jo_Doe_New_Hire_IntroSlide.pptx', eventId: 31989 });
  // The verdict on the delivered file is the first thing behind the text.
  assert.deepEqual([s.evidence[0].kind, s.evidence[0].ref, s.evidence[0].ok, s.evidence[0].text], ['verdict', 31989, true, '@judge accepted version 9b']);
  // No working names: no card title is a subject in the four lines.
  for (const line of fourLines(s)) { assert.doesNotMatch(line, /Candidate v|Rebuild|Zero-Waste|room receipt|"/, line); assert.ok(line.split(/\s+/).length <= 20, line); }

  // COUNTERFACTUAL (what the founder was shown): the same board with no journal read counts cards' parts and names no version.
  const boardOnly = mechanicalSummary(boardFacts({ board: slideBoard(), goal: SLIDE_GOAL }), { swarm: 'grove' });
  assert.equal(boardOnly.parts.conclusion, 'Not finished: the intro slide (Hire_IntroSlide.pptx) is only partly verified.');
  assert.equal(boardOnly.parts.means, 'Do not rely on it yet: 1 card delivered without a verdict, 1 card never started.');
  assert.equal(boardOnly.parts.why, '@judge accepted 3 cards (#30006, #30007, #30008); 2 cards have no verdict; 5 were signed off without a judge.');
  assert.deepEqual(boardOnly.parts.next, ['Decide whether the 1 unjudged card matters for your use; recommended: get a verdict before you rely on it.',
    'Decide whether the 1 card that never started is still wanted; recommended: drop it unless the goal needs it.']);
  assert.equal(boardOnly.deliverable, null);
  assert.equal(boardOnly.finished, false);
  assert.equal(boardOnly.notVerified, 'Not verified, 2 of 10 cards: Rebuild v9b Unclipped Flat-FF5A00 (closed unverified); Candidate v4 Zero-Waste Column 1 (never started).');
  // COUNTERFACTUAL: with nothing verified and nothing in the journal, no judge is named.
  const none = mechanicalSummary(boardFacts({ board: settleBoard(slideBoard().map(c => (c.lane === 'done' ? { ...c, lane: 'review', judgedBy: null, verifiedBy: null } : c))), goal: SLIDE_GOAL }), { swarm: 'grove' });
  assert.equal(none.parts.conclusion, 'Not finished: no part of the intro slide (Hire_IntroSlide.pptx) was verified.');
  assert.equal(none.parts.why, 'The journal and git hold no verdict or merge for this goal.');
});

test('R11: the state of the delivery is the last verdict on the last version, from another bird', () => {
  const journal = slideJournal();
  const lines = events => { const s = mechanicalSummary(slideFacts(events), { swarm: 'grove' }); return [s.parts.conclusion, s.parts.means, s.parts.next[0]]; };
  // COUNTERFACTUAL: no verdict on the last version. The accept of v8 that came later is not one.
  const unjudged = journal.filter(ev => ev.id !== 31989);
  assert.equal(slideFacts(unjudged).delivery.verdict, null);
  assert.deepEqual(lines(unjudged), ['Not finished: the intro slide (Jo_Doe_New_Hire_IntroSlide.pptx, version 9b) exists, but nobody judged it.',
    'Treat it as a draft: no other bird has checked the last version.',
    'Decide whether to use it unjudged; recommended: have another bird judge it first (a dispatch reopens the swarm).']);
  // The author's own accept is no verdict; neither is one on the same thread about other bytes.
  const self = journal.map(ev => (ev.id === 31989 ? slideMessage(31989, 'grove-cedar', 'slide-v9', `VERDICT: ACCEPT — candidate v9b, sha256 ${sha('b')}.`) : ev));
  assert.equal(slideFacts(self).delivery.verdict, null);
  const otherBytes = journal.map(ev => (ev.id === 31989 ? slideMessage(31989, 'grove-judge', 'slide-v9', `VERDICT: ACCEPT — candidate v9, sha256 ${sha(9)}.`) : ev));
  assert.equal(slideFacts(otherBytes).delivery.verdict, null);
  // An accept on some other thread that is not a reply to it says nothing about this file.
  const elsewhere = journal.map(ev => (ev.id === 31989 ? slideMessage(31989, 'grove-judge', 'verdicts', 'VERDICT: ACCEPT — the slide is fine.') : ev));
  assert.equal(slideFacts(elsewhere).delivery.verdict, null);
  // A verdict in reply to the candidate counts on any thread.
  const replied = journal.map(ev => (ev.id === 31989 ? slideMessage(31989, 'grove-judge', 'verdicts', 'VERDICT: ACCEPT — the slide is fine.', { reply_to: 31546 }) : ev));
  assert.deepEqual(slideFacts(replied).delivery.verdict, { eventId: 31989, by: 'judge', accept: true });
  // A reject is the answer, and the next step is a decision about it.
  const rejected = journal.map(ev => (ev.id === 31989 ? slideMessage(31989, 'grove-judge', 'slide-v9', `VERDICT: REJECT — candidate v9b, sha256 ${sha('b')}: the wordmark is clipped.`) : ev));
  assert.deepEqual(lines(rejected), ['Not finished: @judge rejected the intro slide (Jo_Doe_New_Hire_IntroSlide.pptx, version 9b), and no later version followed.',
    'Do not use it as it is: the last word on it is a reject.',
    'Decide whether to fix it or stop; recommended: reopen the swarm with a dispatch that answers the reject (#31989).']);
  assert.equal(mechanicalSummary(slideFacts(rejected)).evidence[0].ok, false);
  // Neither an unjudged file nor a rejected one is finished: the amber count stays in the head.
  for (const events of [unjudged, rejected]) {
    assert.equal(isFinished(slideFacts(events)), false);
    assert.match(mechanicalSummary(slideFacts(events)).notVerified, /^Not verified, 2 of 10 cards: /);
  }
  // A later reject after an accept is the last word.
  const reversed = [...journal, slideMessage(32400, 'grove-judge', 'slide-v9', `VERDICT: REJECT — candidate v9b, sha256 ${sha('b')}: it no longer opens.`)];
  assert.equal(slideFacts(reversed).delivery.verdict.accept, false);
  // Work that went on after the accept and was never judged is the one caveat.
  const board = slideBoard().map(c => (c.id === 'v9b' ? { ...c, updatedSeq: 32390 } : c));
  const after = mechanicalSummary({ ...slideFacts(), delivery: deliveryOf({ events: journal, goal: SLIDE_GOAL, board, goalStartedAt: START, swarm: 'grove' }) });
  // Line one does not say "Finished" then: on a phone it is the only line in full view.
  assert.equal(after.parts.conclusion, 'Accepted by @judge: the intro slide (Jo_Doe_New_Hire_IntroSlide.pptx, version 9b); later work on it was not judged.');
  assert.doesNotMatch(after.parts.conclusion, /Finished/);
  assert.equal(after.parts.means, 'Check it before use: work went on after the accept, so the file may not be the accepted one.');
  for (const line of fourLines(after)) assert.ok(line.split(/\s+/).length <= 20 && line.length <= 140, line);
  assert.deepEqual(after.parts.next, ['Decide whether the later work replaces the accepted file; recommended: no, until a judge rules on it.']);
  assert.equal(after.finished, false);
  assert.match(after.notVerified, /^Not verified, 2 of 10 cards: /);
  // A message from before the goal began is not part of it.
  const old = journal.map(ev => (ev.id === 31546 || ev.id === 31989 ? { ...ev, ts: '2026-12-05T08:00:00.000Z' } : ev));
  assert.equal(slideFacts(old).delivery.version, '9');
});

test('R11: a verdict is about the last version only when it comes after it and names no other version', () => {
  const GOAL = 'Build the pitch deck deck/pitch.pptx';
  const post = (id, version, extra = '') => slideMessage(id, 'grove-cedar', 'pitch', `CANDIDATE: ${version} built. deck/pitch.pptx${extra}`);
  const say = (id, text, thread = 'pitch') => slideMessage(id, 'grove-judge', thread, text);
  const read = events => {
    const delivery = deliveryOf({ events, goal: GOAL, board: [], goalStartedAt: START, swarm: 'grove' });
    return [delivery.version, delivery.verdict?.eventId ?? null, mechanicalSummary({ ...boardFacts({ board: [], goal: GOAL }), delivery }).parts.conclusion];
  };
  // THE RULE (after): an accept posted before the last version says nothing about it, on the same thread, with no hash and no version named.
  assert.deepEqual(read([post(10, 'v1'), say(11, 'VERDICT: ACCEPT — opens fine.'), post(12, 'v2')]),
    ['2', null, 'Not finished: the pitch deck (pitch.pptx, version 2) exists, but nobody judged it.']);
  // COUNTERFACTUAL: the same accept posted after it is the verdict on it.
  assert.deepEqual(read([post(10, 'v1'), post(12, 'v2'), say(13, 'VERDICT: ACCEPT — opens fine.')]),
    ['2', 13, 'Finished: the pitch deck (pitch.pptx, version 2), accepted by @judge.']);

  // THE RULE (another version): a verdict whose line names another version is about that one.
  const both = [post(10, 'v1'), post(12, 'v2')];
  assert.deepEqual(read([...both, say(13, 'VERDICT: ACCEPT — v1 is fine, I have not opened v2.')]),
    ['2', null, 'Not finished: the pitch deck (pitch.pptx, version 2) exists, but nobody judged it.']);
  assert.equal(read([...both, say(13, 'VERDICT: REJECT — version 1 does not open.')])[1], null);
  // COUNTERFACTUAL: it names this version, in either spelling; or it names none.
  assert.equal(read([...both, say(13, 'VERDICT: ACCEPT — v2 opens fine.')])[1], 13);
  assert.equal(read([...both, say(13, 'VERDICT: ACCEPT — Version 2 opens fine, unlike v1.')])[1], 13);
  assert.equal(read([...both, say(13, 'VERDICT: ACCEPT — opens fine.')])[1], 13);
  // Only the verdict's own line is read for the version: a later line that mentions another does not move it.
  assert.equal(read([...both, say(13, 'VERDICT: ACCEPT — opens fine.\nI compared it against v1 as well.')])[1], 13);
  // The same bytes decide before the name does: an accept that gives this version's hash is about it, whatever it calls it.
  const hashed = [post(10, 'v1', ` [artifact-sha256: ${sha(1)}]`), post(12, 'v2', ` [artifact-sha256: ${sha(2)}]`)];
  assert.equal(read([...hashed, say(13, `VERDICT: ACCEPT — v1 rebuilt, sha256 ${sha(2)}.`)])[1], 13);
  assert.equal(read([...hashed, say(13, `VERDICT: ACCEPT — v2, sha256 ${sha(1)}.`)])[1], null, 'another hash is another file, whatever it is called');
});

test('R11: the thing is named by its noun, from the goal or the file, never by an adjective', () => {
  assert.equal(thingNoun('a standout Acme New Hire_IntroSlide.pptx', 'Jo_Doe_New_Hire_IntroSlide.pptx'), 'the intro slide');
  assert.equal(thingNoun("the blog post 'Offline Sync Notes' (notes/offline-sync.md), plus a teaser", 'offline-sync.md'), 'the blog post');
  assert.equal(thingNoun('the research report report-final.pdf', 'report-final.pdf'), 'the research report');
  assert.equal(thingNoun('a great new final quarterly deck q3.pptx', 'q3.pptx'), 'the deck');
  assert.equal(thingNoun('the slide deck in deck/q3.pptx', 'q3.pptx'), 'the slide deck');
  // A word inside a quoted title or a path is not the kind of thing; with nothing to go by there is no noun.
  assert.equal(thingNoun("the 'Report of the Year' in out/x.bin", 'x.bin'), '');
  assert.equal(thingNoun('a standout thing in out/x.bin', 'x.bin'), '');
  const line = (goal, file) => mechanicalSummary({ ...boardFacts({ board: [], goal }), delivery: { file, version: '2', candidate: { eventId: 5, by: 'moth' }, verdict: { eventId: 6, by: 'rook', accept: true }, earlier: 0, later: 0 } }).parts.conclusion;
  assert.equal(line("Write the blog post 'Offline Sync Notes' (notes/offline-sync.md), plus a teaser", 'notes/offline-sync.md'),
    "Finished: the blog post 'Offline Sync Notes' (offline-sync.md, version 2), accepted by @rook.");
  // COUNTERFACTUAL: no noun in the goal or the file: the file's name alone.
  assert.equal(line('Produce a standout out/x.bin', 'out/x.bin'), 'Finished: x.bin, version 2, accepted by @rook.');
});

test('R11: a goal that names no file has no file delivery; what the journal shows accepted is said, and not called finished', () => {
  // The shape of swarm `edit`: the board verified nothing, two outside judges accepted five branches.
  const goal = 'Every public page reads as if a careful human editor wrote it';
  const board = settleBoard([card('w', 'Wick follow-up', 'review', { ownerId: 'edit/wick' }), ...[1, 2, 3].map(i => card(`n${i}`, `Slice ${i}`, 'todo'))]);
  const events = [
    slideMessage(25031, 'vire', 'edit-judge', 'VERDICT: REJECT — bird/wick b7b4694 (slice E).'),
    ...['tarn', 'quill', 'inka', 'wick', 'sable'].map((bird, i) => slideMessage(25076 + i, 'vire', 'edit-judge', `VERDICT: ACCEPT — bird/${bird} 2401d9${i} (a slice).`)),
    ...['quill', 'inka'].map((bird, i) => slideMessage(26228 + i, 'merl', 'edit-judge2', `VERDICT: ACCEPT — bird/${bird} 2401d9${i} (second read).`)),
    // A note posted on the way names a file; with no file in the goal it is not the answer.
    slideMessage(26300, 'inka', 'edit-B', 'CANDIDATE: notes for slice B are in work/edit/notes-b.md'),
    // A bird's accept of its own branch is not one.
    slideMessage(26301, 'wick', 'edit-judge', 'VERDICT: ACCEPT — bird/wick 2eedef3 is fine by me.'),
  ];
  const delivery = deliveryOf({ events, goal, board, goalStartedAt: START, swarm: 'edit' });
  assert.deepEqual(delivery, { file: '', version: '', candidate: null, verdict: null, earlier: 0, later: 0, accepts: { count: 5, judges: ['merl', 'vire'], branches: true } });
  const s = mechanicalSummary({ ...boardFacts({ board, goal }), delivery }, { swarm: 'edit' });
  assert.equal(s.parts.conclusion, 'Not confirmed: the board verified nothing, but 2 judges accepted 5 branches.');
  assert.equal(s.parts.means, 'The accepted work may be all of it; the board cannot show whether it covers the whole goal.');
  assert.equal(s.parts.why, '@merl and @vire accepted 5 branches in the journal; 4 cards have no verdict.');
  assert.deepEqual(s.parts.next, ['Decide whether the accepted work meets the goal; recommended: have the lead write this summary, it knows what was asked.']);
  assert.equal(s.deliverable, null);
  // COUNTERFACTUAL: on a board that verified something, an accept the board already counted is not said twice.
  const counted = mechanicalSummary({ ...boardFacts({ board: releaseBoard(), goal }), delivery: { ...delivery, accepts: { count: 1, judges: ['kite'], branches: false } } });
  assert.equal(counted.parts.why, '@kite accepted 1 card (#120); 8 cards have no verdict; 1 was signed off without a judge.');
  // COUNTERFACTUAL: the same board with no journal read (what the founder was shown for `edit`).
  const blind = mechanicalSummary(boardFacts({ board, goal }), { swarm: 'edit' });
  assert.equal(blind.parts.conclusion, 'Not finished, and nothing was verified: "Every public page reads as if a careful human editor wrote it".');
  assert.equal(blind.parts.why, 'The journal and git hold no verdict or merge for this goal.');
  // COUNTERFACTUAL: a journal with neither a candidate nor an accept gives null, and null is kept as "read, nothing there".
  assert.equal(deliveryOf({ events: events.slice(0, 1), goal, board, goalStartedAt: START, swarm: 'edit' }), null);
  // A goal that names a file takes the candidate that names it over a later one of the same kind.
  const named = deliveryOf({ goal: 'Write the guide docs/guide.md', goalStartedAt: START, events: [
    slideMessage(1, 'lark', 'guide', 'CANDIDATE: the guide is in docs/guide.md'), slideMessage(2, 'lark', 'guide', 'CANDIDATE: notes are in work/notes.md')] });
  assert.equal(named.file, 'docs/guide.md');
});

test('R11: every line of Starling\'s own summary is one whole sentence of at most 140 characters', () => {
  const long = 'a very long card title that goes on and on about the layout of the third column and the map'.repeat(2);
  const goals = [BLOG_GOAL, '', 'Ship the release', `Write the guide ${'that covers every flag of every command '.repeat(6)}`, 'Public release: easy install',
    `Build the "fast" parser in ${'deep/'.repeat(30)}parser.mjs`, `Fix the bug (${'docs/very/long/path/'.repeat(8)}notes.md) in the reader`];
  const boards = [
    [], blogBoard(), releaseBoard(),
    settleBoard(Array.from({ length: 30 }, (_, i) => card(`c${i}`, `${long} ${i}`, i % 3 === 0 ? 'done' : i % 3 === 1 ? 'review' : 'todo',
      { what: `${long} ${i}`, verifiedBy: 'room', updatedSeq: 100 + i, judgedBy: i % 6 === 0 ? `s/judge${i}` : null, artifactCheck: { path: `${'dir/'.repeat(i)}file-${i}.md`, exists: true } }))),
  ];
  for (const board of boards) for (const goal of goals) for (const check of [null, { by: 'kite', evidence: 'ok' }]) {
    const s = mechanicalSummary(boardFacts({ board, goal, check, unmerged: [{ bird: 'lark', ahead: 3 }, { bird: 'tern', ahead: 1 }], merges: [{ sha: 'a'.repeat(40), bird: 'lark' }] }));
    for (const line of fourLines(s)) {
      assert.ok(line.length <= MAX_LINE_CHARS, `${line.length} characters: ${line}`);
      assert.match(line, /^[A-Z0-9@"].*\.$/s, line);
      assert.doesNotMatch(line, /…|\.\.\.|\band \d+ more\b/, line);
    }
    assert.ok(s.parts.next.length >= 1 && s.parts.next.length <= 3);
  }
});

test('R11: the goal is restated only when every ask in it can be read', () => {
  const thing = goal => { const g = goalObject(goal); return g && [g.done, g.object, g.path]; };
  assert.deepEqual(thing(BLOG_GOAL), ['Written', "the blog post 'Offline Sync Notes' (notes/offline-sync.md) answering the 16 audience questions, grounded in how sync actually works, plus a short summary teaser", 'notes/offline-sync.md']);
  assert.deepEqual(thing('Ship the release.'), ['Shipped', 'the release', '']);
  assert.deepEqual(thing('Build a fast, small parser'), ['Built', 'a fast, small parser', '']);
  assert.deepEqual(thing('Write the guide (see https://example.com/x) for new riders'), ['Written', 'the guide for new riders', '']);
  assert.deepEqual(thing('Fix the bug that breaks login when the session expires'), ['Fixed', 'the bug that breaks login when the session expires', '']);
  // Several asks: the one that names a file is the thing; with no file to tell them apart, none is picked.
  assert.deepEqual(thing('Research vault profile, align the concept, and craft a standout IntroSlide.pptx'), ['Crafted', 'a standout IntroSlide.pptx', 'IntroSlide.pptx']);
  assert.equal(thing('Fix the flaky test and add a regression test'), null);
  // COUNTERFACTUAL: an ask Starling cannot read is never dropped from the conclusion without a word.
  assert.equal(thing('Make the cockpit faster and fix the three flaky tests'), null);
  assert.equal(thing('Add a way to export the board, then document it in docs/export.md'), null);
  // A title is not an ask, whatever its first word.
  for (const goal of ['Test coverage report', 'Public release: easy install', 'Write tests for the parser', '']) assert.equal(thing(goal), null, goal);
});

test('R11: an old end record reads like a new one; a bird\'s summary is shown as stored', () => {
  const board = blogBoard();
  // What Starling stored before R11: the old wording, and facts with no card names or files.
  const old = { v: 1, source: 'board', parts: { conclusion: 'All 10 cards were verified: Work 367e5e38, Blog v5 bench, Update repo benchmark docs and 7 more.', means: 'Goal: "Write the blog post…".', why: 'Read from the journal and git.', next: ['Nothing is open on the board. Use the result.'] },
    note: 'No integrator or lead of this swarm was running to write it; Starling wrote this from the board.', request: null, checkRequest: null, writtenAt: '2026-12-06T20:30:01.448Z' };
  const facts = blogFacts();
  const stale = { ...facts, verified: facts.verified.map(({ name, artifact, deliverable, ...rest }) => rest), members: ['linden', 'maple'] };
  const record = { swarm: 'blog', endedAt: '2026-12-06T20:30:00.644Z', goal: BLOG_GOAL, board, endSummary: old, endFacts: stale };
  const shown = summaryOfRecord(record);
  assert.equal(shown.parts.conclusion, "Written: the blog post 'Offline Sync Notes' (notes/offline-sync.md).");
  assert.deepEqual([shown.v, shown.note, shown.writtenAt, shown.endedAt], [2, old.note, old.writtenAt, record.endedAt]);
  assert.deepEqual(factsOfRecord(record).members, ['linden', 'maple']);
  assert.equal(factsOfRecord(record).merges.length, 2, 'what git said at the end is kept');
  // A swarm the bridge ended has no stored summary and no stored facts: the board alone is enough.
  assert.equal(summaryOfRecord({ swarm: 'blog', goal: BLOG_GOAL, board }, { note: 'n' }).parts.conclusion, "Written, pending the combined check: the blog post 'Offline Sync Notes' (notes/offline-sync.md).");
  // COUNTERFACTUAL: a bird's summary is never rewritten.
  const bird = { ...old, source: 'bird', author: 'linden' };
  assert.equal(summaryOfRecord({ ...record, endSummary: bird }), bird);
});

test('R11: the badge names the bird that was asked, and says so only when one was', () => {
  const facts = blogFacts();
  assert.equal(mechanicalSummary(facts).statusLabel, 'From the board · no bird wrote this');
  const asked = mechanicalSummary(facts, { request: { to: 'starling-blog/linden', via: 'hcom', eventId: 9 } });
  assert.deepEqual([asked.status, asked.statusLabel, asked.request.to], ['board', 'From the board · @linden was asked to write it', 'starling-blog/linden']);
});

test('R11: when neither the lead nor the integrator can be asked, the bird with the most verified work is', () => {
  const board = settleBoard([
    card('a', 'A', 'done', { ownerId: 's/cedar', contributors: ['s/cedar'], verifiedBy: 'room', updatedSeq: 1 }),
    card('b', 'B', 'done', { ownerId: 's/cedar', verifiedBy: 'room', updatedSeq: 2 }),
    card('c', 'C', 'done', { ownerId: 's/neon', contributors: ['s/zinc'], verifiedBy: 'room', updatedSeq: 3 }),
    card('d', 'D', 'review', { ownerId: 's/zinc' }),
    card('e', 'E', 'review', { ownerId: 's/zinc' }),
  ]);
  assert.equal(pickWorkingAuthor({ reachable: ['grove-cedar', 'grove-judge', 'grove-zinc'], board, swarm: 'grove' }), 'cedar');
  // A card counts once for a bird that is both its owner and a contributor; unverified work does not count.
  assert.equal(pickWorkingAuthor({ reachable: ['zinc', 'neon'], board }), 'neon');
  // COUNTERFACTUAL: a bird that is not listening is not asked, and a judge with no verified work never is.
  assert.equal(pickWorkingAuthor({ reachable: ['judge'], board }), '');
  assert.equal(pickWorkingAuthor({ reachable: [], board }), '');
});

test('R11: a bird\'s text is refused when a person could not read it', () => {
  const board = releaseBoard();
  const facts = boardFacts({ board });
  const write = parts => () => birdSummary({ author: 'lark', parts: { ...goodParts, ...parts }, evidence: [parseEvidence('verdict:#120')], facts, ctx: ctx(board), swarm: 'release' });
  assert.throws(write({ conclusion: 'All 10 cards were verified: Work 367e5e38, Blog v5 bench and 7 more.' }), /"Conclusion" counts what it leaves out \("and 7 more"\)/);
  assert.throws(write({ conclusion: 'Work 367e5e38 is done and on main.' }), /"Conclusion" names a card id, a hash or an event number \("367e5e38"\)/);
  assert.throws(write({ conclusion: 'The judge accepted it in #32861.' }), /names a card id, a hash or an event number \("#32861"\)/);
  assert.throws(write({ conclusion: 'Card post-32747.p5hr2sq2e4yp is verified.' }), /names a card id/);
  assert.throws(write({ means: 'Goal: "Write the blog post \'Offline Sync Notes\' (notes/offline-sync.md) answering the 16 audie…".' }), /"What it means" is cut off with an ellipsis/);
  assert.throws(write({ why: 'The judge accepted it and then...' }), /"Why it holds" is cut off/);
  assert.throws(write({ next: ['Use it, read the cards and 3 others.'] }), /"Do next" counts what it leaves out/);
  assert.throws(write({ why: `An outside judge accepted the script ${'after reading every line of it '.repeat(6)}and said so.` }), /"Why it holds" has a sentence of \d+ characters; keep each under 140/);
  // COUNTERFACTUAL: the same facts said plainly are accepted; an event number is fine where the trust is argued.
  const good = write({ conclusion: 'The install script is written and merged: install.sh.', why: 'An outside judge accepted the script (#120) and the install suite passed.' })();
  assert.equal(good.status, 'cited');
  // A word that only looks like a hash, a version and a plain number are not ids.
  for (const conclusion of ['The facade and the decade view are added.', 'Starling v0.1.1 is released with 1234567 downloads.', 'The install script works on a fresh machine.']) assert.equal(write({ conclusion })().status, 'cited', conclusion);
});

test('R11: a bird\'s line one is refused when it is a count of cards or does not name what was delivered', () => {
  const facts = slideFacts();
  const board = slideBoard();
  const events = slideJournal();
  const context = { swarm: 'grove', board, events, goalStartedAt: START, members: new Set(['cedar', 'judge', 'lead']), git };
  const write = parts => () => birdSummary({ author: 'lead', evidence: [parseEvidence('card:v8')], facts, ctx: context, swarm: 'grove',
    parts: { means: 'Ready to send.', why: 'An outside judge accepted the last version.', next: ['Nothing: it is done.'], ...parts } });
  for (const conclusion of ['8 of 10 cards were verified; the slide is in the folder.', 'All 10 cards are done.', 'Every card is verified and the slide is ready.', 'The slide is ready: 10 cards closed.']) {
    assert.throws(write({ conclusion }), /"Conclusion" is a count of cards \(".*"\)\. Line one answers the goal: what was delivered, its state, where it is\. Counts belong in "Why it holds"\./, conclusion);
  }
  // A count is refused in every form, with the file named or not: figures, a percent, a quantity in words.
  for (const [conclusion, quoted] of [
    ['8/10 verified: Jo_Doe_New_Hire_IntroSlide.pptx.', '("8/10 verified")'],
    ['80% of the board is verified; Jo_Doe_New_Hire_IntroSlide.pptx is the slide.', '("80% of the board is verified")'],
    ['Most of the cards are verified and the slide is Jo_Doe_New_Hire_IntroSlide.pptx.', 'of cards ("Most of the cards")'],
    ['Jo_Doe_New_Hire_IntroSlide.pptx is ready, 8 out of 10 done.', '("8 out of 10 done")'],
    ['Jo_Doe_New_Hire_IntroSlide.pptx: 8/10.', '("8/10", the board\'s own)'],
    ['Half the cards are closed; see Jo_Doe_New_Hire_IntroSlide.pptx.', 'of cards ("Half the cards")'],
    // In number words (osprey #39142), with the file named.
    ['Eight of ten cards were verified; the slide is Jo_Doe_New_Hire_IntroSlide.pptx.', 'of cards ("Eight of ten cards")'],
    ['All but two cards are verified; the slide is Jo_Doe_New_Hire_IntroSlide.pptx.', 'of cards ("All but two cards")'],
    ['Two cards are left unverified, the rest is done: Jo_Doe_New_Hire_IntroSlide.pptx.', 'of cards ("Two cards")'],
    ['Nine in ten cards are done; the slide is Jo_Doe_New_Hire_IntroSlide.pptx.', 'of cards ("Nine in ten cards")'],
    ['Four fifths of the board is verified; the slide is Jo_Doe_New_Hire_IntroSlide.pptx.', '("Four fifths of the board")'],
    ['Half of the board is verified; the slide is Jo_Doe_New_Hire_IntroSlide.pptx.', '("Half of the board")'],
    ['80% of the work is done: Jo_Doe_New_Hire_IntroSlide.pptx.', '("80% of the work is done")'],
    ['8 of the 10 pieces were accepted, among them Jo_Doe_New_Hire_IntroSlide.pptx.', '("8 of the 10 pieces were accepted")'],
  ]) assert.throws(write({ conclusion }), err => err.message.startsWith('"Conclusion" is a count ' + quoted + '. Line one answers the goal: what was delivered, its state, where it is. Counts belong in "Why it holds".'), conclusion);
  // COUNTERFACTUAL: a figure that is about the thing is not a count of the board, and a path is not a ratio.
  for (const conclusion of ['Jo_Doe_New_Hire_IntroSlide.pptx is finished, 30% smaller than the template.', 'Finished: Jo_Doe_New_Hire_IntroSlide.pptx, slide 1 of 1, in decks/2026/12/Jo_Doe_New_Hire_IntroSlide.pptx.',
    'The intro slide is finished and accepted in decks/2026/12/Jo_Doe_New_Hire_IntroSlide.pptx.',
    // A number word that counts something else, and a word that only ends like a fraction.
    'Jo_Doe_New_Hire_IntroSlide.pptx is finished: two layouts, one of them on the board of the vault.',
    'The fifth of the slides, Jo_Doe_New_Hire_IntroSlide.pptx, is finished and accepted by an outside judge.',
    // An honest not-finished answer speaks of the work, not of the board (osprey #39604).
    'Not finished: part of the work is in Jo_Doe_New_Hire_IntroSlide.pptx; the photo column is missing.',
    'Not finished: Jo_Doe_New_Hire_IntroSlide.pptx holds half of the work asked for, and nobody judged it.',
    'Not finished: Jo_Doe_New_Hire_IntroSlide.pptx holds 80% of the work asked for; the photo column is missing.']) {
    assert.equal(write({ conclusion, evidence: [] })().source, 'bird', conclusion);
  }
  assert.throws(write({ conclusion: 'The intro slide is finished and accepted by an outside judge.' }),
    /"Conclusion" does not name what was delivered\. Line one answers the goal: name Jo_Doe_New_Hire_IntroSlide\.pptx, say its state/);
  // COUNTERFACTUAL: the same answer with the file in it is taken, under the file's own name or the goal's.
  const good = write({ conclusion: 'The intro slide is finished: Jo_Doe_New_Hire_IntroSlide.pptx, version 9b, accepted by an outside judge.' })();
  assert.equal(good.source, 'bird');
  assert.deepEqual(good.deliverable, { path: SLIDE, eventId: 31989 });
  assert.equal(write({ conclusion: 'Not finished: Hire_IntroSlide.pptx exists (version 9b), but the last rebuild was never judged.' })().source, 'bird');
  // A count stays where the trust is argued, and a word that only contains "card" is not a count.
  assert.equal(write({ conclusion: 'Jo_Doe_New_Hire_IntroSlide.pptx is finished, with a scorecard for all 3 layouts.', why: 'The judge accepted it; 8 of 10 cards are verified.' })().source, 'bird');
  // COUNTERFACTUAL: with no file in the goal and none in the journal there is nothing to hold the line to.
  const loose = boardFacts({ board: releaseBoard() });
  assert.equal(birdSummary({ author: 'lark', parts: goodParts, evidence: [parseEvidence('verdict:#120')], facts: loose, ctx: ctx(releaseBoard()), swarm: 'release' }).deliverable, null);
});

test('R11: a sentence ends at its full stop, not at a point inside a number or after an abbreviation', () => {
  // The text the lead of swarm `edit` was refused (#33715): three sentences, and the refusal now lists them.
  const refused = 'The README is about 1,400 words, down from 2,400. Commands, flags, links and limits are unchanged. It shipped in v0.1.1.';
  assert.deepEqual(sentencesOf(refused), ['The README is about 1,400 words, down from 2,400.', 'Commands, flags, links and limits are unchanged.', 'It shipped in v0.1.1.']);
  const board = releaseBoard();
  assert.throws(() => birdSummary({ author: 'lark', parts: { ...goodParts, means: refused }, evidence: [], facts: boardFacts({ board }), ctx: ctx(board), swarm: 'release' }),
    /it has 3 sentences and 120 characters: "The README is about 1,400 words, down \.\.\.", "Commands, flags, links and limits are \.\.\.", "It shipped in v0\.1\.1\."\.$/);
  // The same facts in two sentences pass, numbers and version included.
  assert.equal(sentenceCount('The README is about 1,400 words, down from 2,400, with every command unchanged. It shipped in v0.1.1.'), 2);
  // An abbreviation before a number or a capital ends nothing.
  assert.equal(sentenceCount('The README is about 1,400 words (approx. 2,400 before). It shipped in v0.1.1.'), 2);
  assert.equal(sentenceCount('It covers e.g. README and docs. It shipped.'), 2);
  assert.equal(sentenceCount('Now 1,400 words vs. 2,400 before.'), 1);
  assert.equal(sentenceCount('See No. 5 in the list. Done.'), 2);
  // COUNTERFACTUAL: the same words at a real end of a sentence still end it.
  assert.equal(sentenceCount('The answer is no. It failed.'), 2);
  assert.equal(sentenceCount('One. Two! Three? Four.'), 4);
  assert.equal(sentenceCount(''), 0);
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

  assert.equal(check('test:#123').text, '@rook reported: "validation/global-install.test.mjs: 14/14 passed on a clean checkout."');
  assert.equal(check('test:#123').outcome, 'pass');
  assert.match(check('test:#124').reason, /does not report a test run/);
  assert.match(check('test:#125').reason, /@hobo, who is not in this swarm$/);
  // R11, the goal-tie rule (bridge/goal-ties.mjs): the caller's member list holds every bird tied
  // to the goal. hobo, tied by a message on a card's thread, is cited like a member...
  const tiedCtx = { ...ctx(board), members: new Set(['kite', 'lark', 'rook', 'tern', 'hobo']), tied: true };
  assert.equal(checkEvidence([parseEvidence('test:#125')], tiedCtx)[0].text, '@hobo reported: "tests passed here too"');
  // ...and COUNTERFACTUAL: with the ties computed and hobo not among them, the reason names both ties.
  assert.equal(checkEvidence([parseEvidence('test:#125')], { ...ctx(board), tied: true })[0].reason, "#125 is from @hobo, who is not in this swarm and wrote on none of its cards' threads");

  const merged = check('commit:5257b35');
  assert.equal(merged.ok, true);
  assert.equal(merged.onMain, true);
  assert.match(merged.text, /on main$/);
  assert.match(check('commit:abc1234').text, /not on main$/, 'an unmerged commit exists, and the chip says it is not on main');
  // When git did not answer whether it is on main, the chip says that, not "not on main".
  const unasked = checkEvidence([{ kind: 'commit', ref: 'abc1234' }], { ...ctx(board), git: { commit: sha => ({ ...git.commit(sha), onMain: null }) } })[0];
  assert.equal(unasked.ok, true);
  assert.equal(unasked.onMain, false, 'it is not claimed to be on main');
  assert.match(unasked.text, / · main not checked$/);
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
  // A count of something else stands only on a cited report that shows it (MERL-3 has the uncited case).
  assert.deepEqual(countFlags('The install suite passed 14/14 tests and 3 of 5 checks were verified by hand.', facts,
    { evidenceText: ['install suite: 14/14 passed', 'by hand: 3 of 5 checks hold'] }), []);

  const rosy = birdSummary({ author: 'lark', parts: { ...goodParts, means: 'The release is ready: 10/10 cards done.' },
    evidence: [parseEvidence('verdict:#120')], facts, ctx: ctx(board), swarm: 'release' });
  assert.equal(rosy.status, 'unverified');
  assert.match(summaryLines(rosy).join('\n'), /the text says "10\/10"; the board says 2 of 10 verified/);
  const honest = birdSummary({ author: 'lark', parts: { ...goodParts, means: 'Only 2 of 10 cards were verified: the install path.' },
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

  assert.throws(() => recordOutsideCheck(cited, { known: KNOWN, judge: 'lark', verdict: 'accept', contributors }), /@lark wrote this summary and cannot check it/);
  assert.throws(() => recordOutsideCheck(cited, { known: KNOWN, judge: 'tern', verdict: 'accept', contributors }), /@tern worked on this goal and cannot check its summary/);
  assert.throws(() => recordOutsideCheck(cited, { known: KNOWN, judge: 'finch', verdict: 'accept', contributors }), /@finch worked on this goal/);
  assert.throws(() => recordOutsideCheck(cited, { known: KNOWN, judge: 'hobo', verdict: 'maybe', contributors }), /accept or --verdict reject/);
  assert.throws(() => recordOutsideCheck(cited, { known: KNOWN, judge: 'hobo', verdict: 'reject', contributors }), /rejection needs its reason/);
  assert.throws(() => recordOutsideCheck(mechanicalSummary(facts), { known: KNOWN, judge: 'hobo', verdict: 'accept', contributors }), /no bird-written summary to check/);

  // COUNTERFACTUAL: the same call by a bird outside the goal is recorded.
  const checked = recordOutsideCheck(cited, { known: KNOWN, judge: '@hobo', verdict: 'accept', reason: 'read the three citations', contributors, eventId: 140 });
  assert.equal(checked.status, 'checked');
  assert.equal(checked.statusLabel, 'Checked by @hobo');
  assert.equal(checked.check.eventId, 140);
  const rejected = recordOutsideCheck(cited, { known: KNOWN, judge: 'hobo', verdict: 'reject', reason: 'the report is from before the fix', contributors });
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.statusLabel, 'Rejected by @hobo');

  // A summary whose citations do not resolve cannot be accepted into "checked".
  const broken = birdSummary({ author: 'lark', parts: goodParts, evidence: [parseEvidence('verdict:#124')], facts, ctx: ctx(board), swarm: 'release' });
  assert.throws(() => recordOutsideCheck(broken, { known: KNOWN, judge: 'hobo', verdict: 'accept', contributors }), /citations that do not resolve/);
});

// ---- The three holes judge @merl found in 1a7bd8c (event #28521). Each failed before its fix. ----

test('MERL-1a: a verdict citation counts only when it is the independent acceptance that verified a card on this board', () => {
  // The probe: owner @lark accepts its own card. The board refuses that, so the card closes unverified.
  const board = settleBoard([
    card('h1', 'Help board', 'review', { ownerId: 'sw/lark', contributors: ['sw/lark'], thread: 'help', updatedSeq: 12 }),
    card('c1', 'Install script', 'done', { ownerId: 'sw/lark', contributors: ['sw/lark'], judgedBy: 'sw/kite', verifiedBy: 'sw/kite', updatedSeq: 120, thread: 'install' }),
  ]);
  const bare = (id, from, text) => ({ id, type: 'message', instance: from, ts: '2026-12-06T11:00:00.000Z', data: { from, text } });
  const journal = [
    message(12, 'lark', 'VERDICT: ACCEPT — my help board is fine.', { thread: 'help' }),
    message(13, 'kite', 'VERDICT: ACCEPT — the help board reads well.', { thread: 'help' }),
    bare(14, 'kite', 'VERDICT: ACCEPT — fine by me.'),
    message(15, 'rook', 'VERDICT: ACCEPT — install script also works for me.', { thread: 'install' }),
    message(16, 'zeta', 'VERDICT: ACCEPT — install script is good.', { thread: 'install' }),
    message(120, 'kite', 'VERDICT: ACCEPT — the install script runs clean on a fresh machine.', { thread: 'install' }),
  ];
  const context = { swarm: 'release', board, events: journal, goalStartedAt: START, members: new Set(['kite', 'lark', 'rook']), git };
  const check = item => checkEvidence([parseEvidence(item)], context)[0];
  const own = check('verdict:#12');
  assert.equal(own.ok, false, 'an owner accepting its own unverified card is not evidence');
  assert.match(own.reason, /#12 is @lark accepting its own work/);
  assert.equal(own.card, 'h1');
  assert.match(check('verdict:#13').reason, /#13 did not verify a card: Help board closed unverified/);
  assert.match(check('verdict:#14').reason, /#14 is not the acceptance of any card on this board/);
  assert.match(check('verdict:#15').reason, /#15 is not the acceptance that verified Install script \(that was @kite\)/);
  assert.match(check('verdict:#16').reason, /#16 is from @zeta, who is not in this swarm/);
  // A card verified by a room receipt: only the message the receipt closed on counts, and not from its owner.
  const receipts = settleBoard([card('r1', 'Fresh install report', 'done', { ownerId: 'sw/rook', contributors: ['sw/rook'], verifiedBy: 'room', updatedSeq: 131, thread: 'report' })]);
  const receiptCheck = (id, from) => checkEvidence([parseEvidence(`verdict:#${id}`)], { ...context, board: receipts,
    events: [message(id, from, 'VERDICT: ACCEPT — the report matches a clean install.', { thread: 'report' })] })[0];
  assert.equal(receiptCheck(131, 'kite').text, '@kite accepted Fresh install report');
  assert.equal(receiptCheck(131, 'kite').ok, true);
  assert.match(receiptCheck(131, 'rook').reason, /#131 is @rook accepting its own work/);
  assert.match(receiptCheck(140, 'kite').reason, /#140 is not the acceptance that verified Fresh install report \(it has a room receipt; cite the card\)/);
  // A summary resting on the self-accept is Unverified, not "Citations check out".
  const facts = boardFacts({ board });
  const resting = birdSummary({ author: 'lark', parts: goodParts, evidence: [parseEvidence('verdict:#12')], facts, ctx: context, swarm: 'release' });
  assert.equal(resting.status, 'unverified');
  // With no member list Starling cannot place an author, so nothing from the journal resolves.
  assert.match(checkEvidence([parseEvidence('verdict:#120')], { ...context, members: new Set() })[0].reason, /no member list/);
  assert.match(checkEvidence([parseEvidence('test:#120')], { ...context, members: new Set() })[0].reason, /no member list/);
  // COUNTERFACTUAL: the judge's acceptance that closed the card.
  const real = check('verdict:#120');
  assert.equal(real.ok, true);
  assert.equal(real.text, '@kite accepted Install script');
  assert.equal(birdSummary({ author: 'lark', parts: goodParts, evidence: [parseEvidence('verdict:#120')], facts, ctx: context, swarm: 'release' }).status, 'cited');
});

test('MERL-1b: a commit is evidence for this goal only if it was made during it, by a bird of the swarm when it names one', () => {
  const during = '2026-12-06T11:30:00.000Z';
  const reader = { commit: sha => ({
    aaaaaaa: { sha: 'a'.repeat(40), subject: 'item 1: parser', onMain: true, at: during, bird: null },
    bbbbbbb: { sha: 'b'.repeat(40), subject: 'an older fix', onMain: true, at: '2026-12-01T09:00:00.000Z', bird: null },
    ccccccc: { sha: 'c'.repeat(40), subject: 'merge bird/zeta: 2 commit(s) from @zeta', onMain: true, at: during, bird: 'zeta' },
    ddddddd: { sha: 'd'.repeat(40), subject: 'merge bird/lark: 2 commit(s) from @lark', onMain: true, at: during, bird: 'release-lark' },
    eeeeeee: { sha: 'e'.repeat(40), subject: 'undated', onMain: true },
  }[sha] || null) };
  const check = item => checkEvidence([parseEvidence(item)], { ...ctx(releaseBoard()), git: reader })[0];
  assert.match(check('commit:bbbbbbb').reason, /commit bbbbbbbbb was made before this goal started/);
  assert.match(check('commit:ccccccc').reason, /commit ccccccccc is from @zeta, who is not in this swarm/);
  assert.match(check('commit:eeeeeee').reason, /Starling cannot date commit eeeeeeeee/);
  // COUNTERFACTUAL: made during the goal; and a bird of the swarm under its tagged name.
  assert.equal(check('commit:aaaaaaa').ok, true);
  assert.equal(check('commit:ddddddd').ok, true);
});

test('MERL-2: a bird is the same bird under its hcom name, its card id and its handle', () => {
  assert.equal(birdHandle('@Release-Lark', { swarm: 'release' }), 'lark');
  assert.equal(birdHandle('starling-release/lark', { swarm: 'release' }), 'lark');
  assert.equal(birdHandle('orbit-lark', { swarm: 'release', aliases: { 'orbit-lark': 'lark' } }), 'lark', 'a roster name with another tag');
  assert.equal(birdHandle('release-', { swarm: 'release' }), 'release-', 'a bare prefix is not a handle');
  assert.equal(birdHandle('lark', { swarm: 'release' }), 'lark');

  const board = releaseBoard();
  const facts = boardFacts({ board });
  const cited = birdSummary({ author: 'release-lark', parts: goodParts, evidence: [parseEvidence('verdict:#120')], facts, ctx: ctx(board), swarm: 'release' });
  assert.equal(cited.author, 'lark', 'the author is stored once, under its handle');
  const contributors = contributorsOf({ board, author: cited.author });
  const attempt = judge => () => recordOutsideCheck(cited, { known: KNOWN, judge, verdict: 'accept', contributors });
  assert.throws(attempt('release-lark'), /@lark wrote this summary and cannot check it/);
  assert.throws(attempt('@RELEASE-LARK'), /@lark wrote this summary/);
  assert.throws(attempt('starling-release/lark'), /@lark wrote this summary/);
  assert.throws(attempt('release-tern'), /@tern worked on this goal and cannot check its summary/);
  assert.throws(attempt('release-rook'), /@rook worked on this goal/);
  // A tag Starling does not know still ends in the worker's handle: refused rather than waved through.
  assert.throws(attempt('orbit-lark'), /wrote this summary/);
  assert.throws(attempt('orbit-tern'), /worked on this goal/);
  // COUNTERFACTUAL: a bird outside the goal, by either name, is recorded under one handle.
  assert.equal(attempt('hobo')().statusLabel, 'Checked by @hobo');
  assert.equal(attempt('release-hobo')().check.by, 'hobo');

  // Journal authors and the people asked at the end go through the same door.
  const tagged = [message(123, 'release-rook', 'validation/global-install.test.mjs: 14/14 passed.'), message(121, 'release-lark', 'VERDICT: ACCEPT — my install script is fine.', { thread: 'install' })];
  const check = item => checkEvidence([parseEvidence(item)], { ...ctx(board), events: tagged })[0];
  assert.equal(check('test:#123').text, '@rook reported: "validation/global-install.test.mjs: 14/14 passed."');
  assert.match(check('verdict:#121').reason, /#121 is @lark accepting its own work/);
  assert.equal(pickOutsideJudge({ reachable: ['release-lark', 'release-tern', 'release-wren'], board, author: 'release-tern', swarm: 'release' }), 'wren');
  assert.equal(pickOutsideJudge({ reachable: ['orbit-lark'], board, author: 'tern', swarm: 'release' }), '', 'an unknown tag on a worker is still that worker');
});

test('MERL-3: a count is the board\'s own or one Starling can find in a cited report, in all four parts', () => {
  const facts = boardFacts({ board: releaseBoard() }); // 2 of 10 verified
  const report = ['validation/global-install.test.mjs: 14/14 passed on a clean checkout.'];
  const claims = (text, evidenceText = []) => countFlags(text, facts, { evidenceText }).map(f => f.claim);
  // The judge's three sentences.
  assert.deepEqual(claims('Tests 10/10 done.'), ['10/10']);
  assert.deepEqual(claims('10/10 verified, all tests passed.'), ['10/10']);
  assert.deepEqual(claims(['Fine.', 'Fine too.', 'Because.', 'Ship 10/10 done.']), ['10/10'], 'the Do next part is read too');
  // A cited report with the same digits does not launder a card claim.
  assert.deepEqual(claims('10/10 verified, all tests passed.', ['suite: 10/10 passed']), ['10/10']);
  assert.deepEqual(claims('10/10 cards have tests.', ['suite: 10/10 passed']), ['10/10']);
  // A count of something else that no cited report shows is not taken on trust either.
  const unseen = countFlags('The install suite passed 14/14 on a clean checkout.', facts);
  assert.deepEqual(unseen, [{ claim: '14/14', board: '2 of 10 verified', note: 'no cited report says 14/14' }]);
  assert.deepEqual(claims('3 of 5 tests fail.'), ['3 of 5']);
  assert.deepEqual(claims('100% of tests verified.'), ['100%']);
  // COUNTERFACTUAL: the same sentence once the report is cited; and the board's own numbers.
  assert.deepEqual(claims('The install suite passed 14/14 on a clean checkout.', report), []);
  assert.deepEqual(claims('The suite passed 14 of 14 tests.', report), [], 'the same count in other words');
  assert.deepEqual(claims('2 of 10 cards are verified, which is 20% of the board.'), []);
  assert.deepEqual(claims('Roll the build out to 10% of users first.'), [], 'a plan is not a count of cards');

  // Through the whole summary: the cited report is what makes the test count visible.
  const board = releaseBoard();
  const build = (parts, evidence) => birdSummary({ author: 'lark', parts: { ...goodParts, ...parts }, evidence: evidence.map(parseEvidence), facts, ctx: ctx(board), swarm: 'release' });
  assert.equal(build({ next: ['Ship 10/10 done.'] }, ['verdict:#120']).status, 'unverified');
  assert.throws(() => build({ conclusion: 'Tests 10/10 done.' }, ['verdict:#120']), /"Conclusion" is a count \("Tests 10\/10 done"\)\. Line one answers the goal/, 'as line one a count is refused outright (R11)');
  assert.equal(build({ why: 'The judge accepted the script and the install suite passed 14/14.' }, ['verdict:#120']).status, 'unverified', 'the report is not cited');
  assert.equal(build({ why: 'The judge accepted the script and the install suite passed 14/14.' }, ['verdict:#120', 'test:#123']).status, 'cited');
});

// ---- The three holes judge @osprey found in 717d897 (event #30247). Each failed before its fix. ----

test('OSPREY-1: an outside check is signed by a bird Starling knows, never an invented name', () => {
  const board = releaseBoard();
  const facts = boardFacts({ board });
  const cited = birdSummary({ author: 'lark', parts: goodParts, evidence: [parseEvidence('verdict:#120')], facts, ctx: ctx(board), swarm: 'release' });
  const contributors = contributorsOf({ board, author: 'lark' });
  const known = new Set(['kite', 'lark', 'rook', 'tern', 'release-hobo']);
  // The probe: a name nobody has, and the author's or a worker's name plus a digit.
  for (const ghost of ['ghost', 'lark2', 'tern2', 'release-ghost', 'orbit-hobo2']) {
    assert.throws(() => recordOutsideCheck(cited, { judge: ghost, verdict: 'accept', contributors, known }), /is not a bird Starling knows/, ghost);
    assert.throws(() => recordOutsideCheck(cited, { judge: ghost, verdict: 'reject', reason: 'no', contributors, known }), /is not a bird Starling knows/, ghost);
  }
  // With no list of birds there is nothing to know a judge by: nothing is recorded.
  assert.throws(() => recordOutsideCheck(cited, { judge: 'hobo', verdict: 'accept', contributors }), /has no list of birds/);
  assert.throws(() => recordOutsideCheck(cited, { judge: 'hobo', verdict: 'accept', contributors, known: new Set() }), /has no list of birds/);
  // COUNTERFACTUAL: a bird on the list is recorded, under either spelling of its name.
  assert.equal(recordOutsideCheck(cited, { judge: 'hobo', verdict: 'accept', contributors, known }).statusLabel, 'Checked by @hobo');
  assert.equal(recordOutsideCheck(cited, { judge: 'release-hobo', verdict: 'accept', contributors, known: ['hobo'] }).statusLabel, 'Checked by @hobo');
});

test('OSPREY-2: a bird with a branch worked on the goal, and with ownerless cards nobody is asked or taken as outside', () => {
  const board = releaseBoard();
  const facts = boardFacts({ board });
  // wren owns no card, but its branch has six commits that are not on main; auk's branch was merged.
  const unmerged = [{ bird: 'release-wren', ahead: 6 }];
  const merges = [{ bird: 'auk', sha: 'a'.repeat(40) }];
  assert.deepEqual([...contributorsOf({ board, unmerged, merges, swarm: 'release' })].sort(), ['auk', 'lark', 'rook', 'tern', 'wren']);
  assert.equal(pickOutsideJudge({ reachable: ['wren', 'auk', 'zed'], board, author: 'tern', unmerged, merges, swarm: 'release' }), 'zed');
  assert.equal(pickOutsideJudge({ reachable: ['wren', 'auk'], board, author: 'tern', unmerged, merges, swarm: 'release' }), '', 'both worked: nobody is asked');
  const cited = birdSummary({ author: 'lark', parts: goodParts, evidence: [parseEvidence('verdict:#120')], facts, ctx: ctx(board), swarm: 'release' });
  const known = ['wren', 'auk', 'zed', 'lark'];
  assert.throws(() => recordOutsideCheck(cited, { judge: 'wren', verdict: 'accept', known, contributors: contributorsOf({ board, unmerged, merges, author: 'lark', swarm: 'release' }) }), /@wren worked on this goal/);
  // COUNTERFACTUAL: with no branch of its own wren is outside the goal.
  assert.equal(pickOutsideJudge({ reachable: ['wren'], board, author: 'tern' }), 'wren');
  assert.equal(recordOutsideCheck(cited, { judge: 'wren', verdict: 'accept', known, contributors: contributorsOf({ board, author: 'lark' }) }).statusLabel, 'Checked by @wren');

  // A card somebody worked on that names no owner: Starling cannot tell who is outside the goal.
  const orphaned = board.map(c => (c.id === 'u3' ? { ...c, ownerId: null, contributors: [] } : c));
  assert.deepEqual(ownerlessCards(orphaned).map(c => c.id), ['u3']);
  assert.equal(pickOutsideJudge({ reachable: ['kite', 'wren'], board: orphaned, author: 'tern' }), '', 'nobody is asked rather than guessed');
  assert.throws(() => recordOutsideCheck(cited, { judge: 'wren', verdict: 'accept', known, contributors: contributorsOf({ board: orphaned, author: 'lark' }), ownerless: 1 }),
    /1 card on this board has no owner, so Starling cannot tell who worked on this goal/);
  assert.throws(() => recordOutsideCheck(cited, { judge: 'wren', verdict: 'reject', reason: 'no', known, contributors: new Set(), ownerless: 4 }), /4 cards on this board have no owner/);
  // COUNTERFACTUAL: a card nobody ever started has no owner either, and that hides no worker.
  assert.equal(board.find(c => c.id === 'n1').ownerId, null);
  assert.deepEqual(ownerlessCards(board), []);
  assert.deepEqual(ownerlessCards([card('t1', 'Queued', 'todo'), card('x1', 'Dropped', 'cancelled')]), [], 'the same on a board that is still live');
  assert.deepEqual(ownerlessCards([card('d1', 'In hand', 'doing'), card('r1', 'Delivered', 'review'), card('v1', 'Verified', 'done', { judgedBy: 'merl' })]).map(c => c.id), ['d1', 'r1', 'v1']);
  assert.equal(pickOutsideJudge({ reachable: ['kite', 'wren'], board, author: 'tern' }), 'kite');
});

test('OSPREY-3: a card citation alone or a failing test report is not "Citations check out"; the chip says what the report says', () => {
  const board = releaseBoard();
  const facts = boardFacts({ board });
  const more = [...events,
    message(126, 'rook', 'Ran the install suite. 3/14 failing, the suite is red.'),
    message(127, 'rook', 'install suite: 11/14 passing'),
    message(128, 'rook', 'install suite: 14/14 passed, 0 failed'),
    message(129, 'rook', 'I ran the tests.'),
    message(130, 'rook', 'Board is at 2 of 10 cards. The install suite is green, no failures.'),
    message(131, 'rook', 'The install suite is green with the board at 2 of 10 cards'),
    message(132, 'rook', 'COUNTERFACTUAL: reverted the fix and case 41 fails again (the edit is lost); restored it and 41/41 pass. The test catches the bug.'),
    message(133, 'rook', 'COUNTERFACTUAL: reverted the fix and 3/14 fail.')];
  const build = (...evidence) => birdSummary({ author: 'lark', parts: goodParts, evidence: evidence.map(parseEvidence), facts, ctx: { ...ctx(board), events: more }, swarm: 'release' });

  // A card on the board proves the card exists, not that the conclusion holds.
  const cardOnly = build('card:Help board');
  assert.equal(cardOnly.evidence[0].ok, true);
  assert.equal(cardOnly.status, 'unverified');
  assert.equal(cardOnly.statusLabel, 'Unverified');
  assert.match(cardOnly.note, /^Nothing cited here shows the work was accepted, passed its tests or was committed/);
  assert.equal(build('card:Help board', 'card:Install script').status, 'unverified', 'two cards are no better, one of them verified');

  // A report that says tests fail resolves, is quoted, and backs nothing.
  const red = build('test:#126');
  assert.deepEqual([red.evidence[0].ok, red.evidence[0].outcome], [true, 'fail']);
  assert.equal(red.evidence[0].text, '@rook reported: "3/14 failing, the suite is red."');
  assert.equal(red.status, 'unverified');
  assert.match(red.note, /^Nothing cited here shows the work was accepted, passed its tests or was committed/);
  assert.deepEqual([build('test:#127').evidence[0].outcome, build('test:#127').status], ['fail', 'unverified'], '11/14 passing is 3 failing');
  assert.deepEqual([build('test:#129').evidence[0].outcome, build('test:#129').status], ['unclear', 'unverified'], 'a report with no result');
  assert.equal(build('card:Help board', 'test:#126').status, 'unverified');
  assert.throws(() => recordOutsideCheck(cardOnly, { judge: 'hobo', verdict: 'accept', known: KNOWN, contributors: new Set() }), /cites nothing that shows the work was accepted, passed its tests or was committed/);

  // COUNTERFACTUAL: a passing report, an accepted verdict or a commit backs the same text.
  const green = build('test:#128');
  assert.deepEqual([green.evidence[0].outcome, green.status, green.note], ['pass', 'cited', '']);
  assert.equal(green.evidence[0].text, '@rook reported: "install suite: 14/14 passed, 0 failed"');
  assert.deepEqual([build('test:#130').evidence[0].outcome, build('test:#130').status], ['pass', 'cited'], 'a card count beside it is not a test result');
  assert.deepEqual([build('test:#131').evidence[0].outcome, build('test:#131').status], ['pass', 'cited'], 'nor is one in the same sentence');
  // A report in the house style: the counterfactual clause is what happens without the fix, not the result.
  const house = build('test:#132');
  assert.deepEqual([house.evidence[0].outcome, house.status], ['pass', 'cited']);
  assert.equal(house.evidence[0].text, '@rook reported: "restored it and 41/41 pass."');
  assert.deepEqual([build('test:#133').evidence[0].outcome, build('test:#133').status], ['unclear', 'unverified'], 'a counterfactual alone reports no result');
  assert.equal(build('card:Help board', 'verdict:#120').status, 'cited');
  assert.equal(build('card:Help board', 'commit:5257b35').status, 'cited');
  assert.equal(build('test:#126', 'verdict:#120').status, 'cited', 'the failing report is still shown, in its own words');
});

// Judge @osprey's second round (event #32277, on 48c8467): the rest of must-fix 3.
test('OSPREY-3b: a report that says the tests were not run, or only expects them to pass, is not a passing report', () => {
  const board = releaseBoard();
  const facts = boardFacts({ board });
  const lines = [
    ['I did not run the tests. They should pass.', 'I did not run the tests.'],
    ['The tests will pass once the fix lands.', 'The tests will pass once the fix lands.'],
    ['pass? I am not sure.', 'pass?'],
    ['It passed review.', 'It passed review.'],
    ['Passing this on to the lead.', 'Passing this on to the lead.'],
    ['The suite was not run on this machine. On CI 14/14 passed.', 'The suite was not run on this machine.'],
    ['Tests skipped; I expect 14/14 to pass.', 'Tests skipped;'],
  ];
  const more = [...events, ...lines.map(([text], i) => message(140 + i, 'rook', text))];
  const build = (...evidence) => birdSummary({ author: 'lark', parts: goodParts, evidence: evidence.map(parseEvidence), facts, ctx: { ...ctx(board), events: more }, swarm: 'release' });
  lines.forEach(([text, quoted], i) => {
    assert.equal(testOutcome(text), 'unclear', text);
    const s = build(`test:#${140 + i}`);
    assert.deepEqual([s.evidence[0].ok, s.evidence[0].outcome, s.status], [true, 'unclear', 'unverified'], text);
    assert.equal(s.evidence[0].text, `@rook reported: "${quoted}"`, 'the chip shows the clause that says so');
    assert.match(s.note, /^Nothing cited here shows/);
  });
  // The tick belongs to a citation that backs the text. One that only resolves gets a plain mark,
  // on the board and in the terminal.
  const mixed = build('test:#140', 'card:Help board', 'verdict:#120');
  assert.deepEqual(mixed.evidence.map(e => [e.kind, e.ok, e.backs]), [['test', true, false], ['card', true, false], ['verdict', true, true]]);
  const shown = summaryLines(mixed);
  assert.ok(shown.some(line => line.startsWith('  · test #140 @rook reported: "I did not run the tests."')), shown.join('\n'));
  assert.ok(shown.some(line => line.startsWith('  · card ')));
  assert.ok(shown.some(line => line.startsWith('  ✓ verdict #120 ')));
  // A failure said beside a hope is still a failure, and it is the failure that is quoted.
  assert.equal(testOutcome('They should pass. 3/14 failing.'), 'fail');
  // COUNTERFACTUAL: the same words as a statement that the tests ran and passed.
  for (const text of ['I ran the tests. They pass: 14/14.', 'The tests pass now that the fix has landed.', 'All 14 tests passed.', '0 of 14 failing.', 'Ran 14 tests, none failed.',
    '14/14 passed. Tell me if you want more tests.', '14/14 passed; I will merge it next.']) {
    assert.equal(testOutcome(text), 'pass', text);
  }
});

// Judge @osprey's third round (event #32547, ACCEPT of 7096b27 with this as a known limit).
test('OSPREY-3c: a pass word that is negated, partial or hedged is not a pass; a pass comes only in a plain form', () => {
  const board = releaseBoard();
  const facts = boardFacts({ board });
  const not = ['No tests pass.', 'None of the tests pass.', 'The tests no longer pass.', 'Not a single test passed.', 'The tests never pass on CI.',
    'The tests cannot pass with this bug.', 'Only half the tests pass.', 'I think the tests pass.', 'The tests are supposed to pass.',
    'Most of the tests pass.', "The tests don't all pass.", 'The suite is almost green.', 'The suite is green except for the sync cases.', '14/14 passed, but only with the cache off.',
    'Passing tests are listed in the report.', 'The pass rate of the suite is in the log.'];
  for (const text of not) assert.notEqual(testOutcome(text), 'pass', text);
  // One such clause beside a plain pass leaves the report unclear: it is not for Starling to weigh them.
  assert.equal(testOutcome('None of the e2e tests pass. Unit: 14/14 passed.'), 'unclear');
  const more = [...events, message(150, 'rook', 'None of the tests pass.'), message(151, 'rook', 'node --test: 14/14 passed.')];
  const build = (...evidence) => birdSummary({ author: 'lark', parts: goodParts, evidence: evidence.map(parseEvidence), facts, ctx: { ...ctx(board), events: more }, swarm: 'release' });
  const none = build('test:#150');
  assert.deepEqual([none.evidence[0].outcome, none.evidence[0].backs, none.status], ['unclear', false, 'unverified']);
  assert.equal(none.evidence[0].text, '@rook reported: "None of the tests pass."');
  assert.throws(() => recordOutsideCheck(none, { judge: 'hobo', verdict: 'accept', known: KNOWN, contributors: new Set() }), /cannot be accepted/);
  // COUNTERFACTUAL: the plain forms of a pass.
  for (const text of ['node --test: 14/14 passed.', 'validation/global-install.test.mjs: 14/14 passed on a clean checkout.', 'install suite: 14/14 passed, 0 failed',
    'The install suite is green, no failures.', 'main is green: 59 tests pass.', 'All 14 tests passed.', 'All tests pass.', 'The tests pass now that the fix has landed.',
    'I ran the tests. They pass: 14/14.', 'restored it and 41/41 pass.', '0 of 14 failing.', 'Ran 14 tests, none failed.', 'The suite passes.', 'CI is green.']) {
    assert.equal(testOutcome(text), 'pass', text);
  }
  assert.deepEqual([build('test:#151').evidence[0].outcome, build('test:#151').status], ['pass', 'cited']);
});

test('a commit made after the swarm ended is not evidence for its goal', () => {
  const board = releaseBoard();
  const late = { commit: () => ({ sha: 'f'.repeat(40), subject: 'item 9: later work', onMain: true, at: '2026-12-06T13:00:00.000Z', bird: null }) };
  const check = endedAt => checkEvidence([parseEvidence('commit:fffffff')], { ...ctx(board), git: late, endedAt })[0];
  assert.equal(check('2026-12-06T12:00:00.000Z').ok, false);
  assert.match(check('2026-12-06T12:00:00.000Z').reason, /commit fffffffff was made after this swarm ended/);
  // COUNTERFACTUAL: the same commit inside the goal resolves.
  assert.equal(check('2026-12-06T14:00:00.000Z').ok, true);
});

test('the bird asked to check at the end did not work on the goal, and a judge of the swarm comes first', () => {
  // lark and rook own verified cards, tern owns the open ones, kite judged lark's card.
  const board = releaseBoard();
  const pick = (reachable, extra = {}) => pickOutsideJudge({ reachable, board, author: 'tern', exclude: ['claudelead'], ...extra });
  // Everyone is running: the judge of the swarm is asked, not the plain bystander, whatever the order.
  assert.equal(pick(['wren', 'lark', 'rook', 'tern', 'kite', 'claudelead']), 'kite');
  assert.equal(pick(['starling-release/kite', 'wren']), 'kite', 'a full id is the same bird');
  // The judge is gone: a bird that only watched is still outside the goal.
  assert.equal(pick(['wren', 'lark', 'rook', 'tern', 'claudelead']), 'wren');
  assert.equal(pick(['wren', 'auk']), 'auk', 'between two bystanders the choice is stable');
  // No bird outside the goal is running: nobody is asked.
  assert.equal(pick(['lark', 'rook', 'tern', 'claudelead']), '');
  assert.equal(pick([]), '');
  assert.equal(pick(['room']), '', 'the room is not a bird');
  // Never the author, a card owner, a bird with a merge, or the lead, even one that also judged.
  const judgedByOwner = board.map(c => (c.id === 'c2' ? { ...c, judgedBy: 'starling-release/lark' } : c));
  assert.equal(pickOutsideJudge({ reachable: ['lark', 'wren'], board: judgedByOwner, author: 'tern' }), 'wren', 'lark judged c2 but owns c1');
  assert.equal(pick(['kite', 'wren'], { merges: [{ bird: 'kite', sha: 'a'.repeat(40) }] }), 'wren', 'a judge with its own merge worked on the goal');
  assert.equal(pick(['kite'], { author: 'kite' }), '', 'the author is never its own check');
  assert.equal(pick(['claudelead']), '');
  // A bird that only objected judged too.
  const objected = board.map(c => (c.id === 'u0' ? { ...c, objections: [{ by: 'starling-release/merl', reason: 'dead links' }] } : c));
  assert.equal(pickOutsideJudge({ reachable: ['wren', 'merl'], board: objected, author: 'tern' }), 'merl');
  // COUNTERFACTUAL: without the exclusion the lead would be picked like any bystander.
  assert.equal(pickOutsideJudge({ reachable: ['claudelead'], board, author: 'tern' }), 'claudelead');
});

test('a summary names the bird asked to check it until that bird answers', () => {
  const board = releaseBoard();
  const facts = boardFacts({ board });
  const build = (author, checkRequest) => birdSummary({ author, parts: goodParts, evidence: ['verdict:#120'].map(parseEvidence), facts, ctx: ctx(board), swarm: 'release', checkRequest });
  const asked = build('lark', { to: 'hobo', eventId: 140, at: START });
  assert.deepEqual(asked.checkRequest, { to: 'hobo', eventId: 140, at: START });
  assert.equal(asked.note, '@hobo was asked to check it (#140); no check yet.');
  assert.equal(asked.status, 'cited', 'being asked is not being checked');
  assert.ok(summaryLines(asked).some(line => line.includes('@hobo was asked to check it (#140); no check yet.')));
  const done = recordOutsideCheck(asked, { known: KNOWN, judge: 'hobo', verdict: 'accept', reason: 'Opened #120.', contributors: contributorsOf({ board, author: 'lark' }) });
  assert.equal(done.statusLabel, 'Checked by @hobo');
  assert.equal(done.note, '', 'the pending line goes when the check lands');
  // The request does not make the asked bird the only one allowed to check.
  assert.equal(recordOutsideCheck(asked, { known: KNOWN, judge: 'wren', verdict: 'accept', contributors: contributorsOf({ board, author: 'lark' }) }).statusLabel, 'Checked by @wren');
  // COUNTERFACTUAL: nobody asked, nothing said; and an asked bird that writes the summary itself is not its own check.
  assert.equal(build('lark', null).note, '');
  assert.equal(build('lark', null).checkRequest, null);
  const self = build('hobo', { to: 'hobo', eventId: 140, at: START });
  assert.equal(self.checkRequest, null);
  assert.equal(self.note, '');
  assert.equal(mechanicalSummary(facts).checkRequest, null);

  const text = summaryCheckRequest({ swarm: 'release', to: 'hobo', author: 'lark', facts: boardFacts({ board, goal: 'Ship the release' }) });
  assert.match(text, /^End summary check wanted: swarm "release" has ended and @lark has been asked to write its summary\. You did not work on this goal/);
  assert.match(text, /\.\/starling summary --swarm release --as hobo --verdict accept -- "/);
  assert.match(text, /\.\/starling summary --swarm release --as hobo --verdict reject -- "/);
  assert.match(text, /There is nothing to do until it is written/);
  assert.match(text, /goal "Ship the release": 2 of 10 cards verified \(20%\), 7 closed unverified, 1 never started\./);
  assert.ok(!/--conclusion/.test(text), 'the judge is not handed the writing form');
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
  assert.match(body, /^End summary wanted: swarm "release" has ended\. The rider reads your four lines first/);
  // R11: the structure of the one page a client reads, a good example (done and not done) and a bad one.
  for (const rule of ['The answer to the goal, in the rider\'s words: what was delivered, its state, where it is. Never a count of cards.',
    'So what: what the rider can do with it now, and the one caveat that matters.', 'at most three findings that do not overlap',
    'Decisions for the rider, each with the option you recommend and why', 'Or: "Nothing: it is done."', 'each under about 20 words', 'No working names']) assert.ok(body.includes(rule), rule);
  assert.match(body, /\nGood:\n {2}--conclusion "The intro slide is finished: deck\/intro-slide\.pptx, version 9, accepted by an outside judge\."/);
  assert.match(body, /\nAlso good, when it is not done:\n {2}--conclusion "Not finished: deck\/intro-slide\.pptx exists \(version 9\), but the last rebuild was never judged\."/);
  assert.match(body, /\nBad \(a tally of cards, a cut-off quote of the goal, an inventory of evidence, a chore named after a card\):\n {2}--conclusion "8 of 10 cards were verified/);
  assert.match(body, /It refuses a conclusion that is a count of cards, that does not name the delivered file, or that names a card id or a hash/);
  // What the journal shows delivered is handed to the author; with none read, the line is absent.
  assert.doesNotMatch(body, /Delivered, as the journal shows it/);
  const withDelivery = summaryRequest({ swarm: 'grove', to: 'lead', facts: { ...slideFacts(), delivery: { ...slideFacts().delivery, path: '/srv/decks/acme/Jo_Doe_New_Hire_IntroSlide.pptx' } } });
  assert.match(withDelivery, /\nDelivered, as the journal shows it: \/work\/acme\/Jo_Doe_New_Hire_IntroSlide\.pptx, version 9b \(candidate #31546 by @cedar\); accepted by @judge \(#31989\); 4 earlier versions before it\. On disk: \/srv\/decks\/acme\/Jo_Doe_New_Hire_IntroSlide\.pptx\n/);
  assert.match(body, /Board facts for the goal "Public release":/);
  assert.match(body, /\.\/starling summary --swarm release --as lark/);
  for (const flag of ['--conclusion', '--means', '--why', '--next', '--evidence verdict:#<event>']) assert.ok(body.includes(flag), flag);
  assert.match(body, /2 of 10 cards verified \(20%\), 7 closed unverified, 1 never started, 0 cancelled\./);
  assert.match(body, /Install script \[card:c1\] · accepted by @kite #120/);
  assert.match(body, /5257b35a9 bird\/lark · approved by @kite/);
  assert.match(body, /bird\/tern · 4 commits ahead of main/);
  assert.match(body, /No combined acceptance check was recorded\./);
  // R11: birds outside the member list whose work is part of the goal are named, so the author knows it may cite them.
  assert.doesNotMatch(body, /tied to the goal/);
  const tied = summaryRequest({ swarm: 'release', to: 'lark', facts, goalBirds: [{ handle: 'kite', tie: 'member', threads: [] }, { handle: 'inka', tie: 'thread', threads: ['edit-b'] }, { handle: 'merl', tie: 'thread', threads: ['edit-judge2'] }] });
  assert.match(tied, /\nNot in this swarm, but tied to the goal \(wrote on a thread of one of its cards\), so you may cite their verdicts, reports and commits: @inka, @merl\.$/);
  // COUNTERFACTUAL: a list of members only adds nothing.
  assert.doesNotMatch(summaryRequest({ swarm: 'release', to: 'lark', facts, goalBirds: [{ handle: 'kite', tie: 'member', threads: [] }] }), /tied to the goal/);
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
    const plain = reader.commit(larkSha.slice(0, 8));
    assert.deepEqual({ ...plain, at: null }, { sha: larkSha, subject: 'item 1: lark work', at: null, bird: null, onMain: true });
    assert.ok(Math.abs(Date.parse(plain.at) - Date.now()) < 600000, `the commit is dated: ${plain.at}`);
    // A flight merge names its bird, in the subject and in the trailer.
    assert.equal(reader.commit(run('rev-parse', 'main')).bird, 'lark');
    assert.equal(reader.commit(ternSha).onMain, false);
    // A git that cannot answer (here: no such base branch) is "unknown", never "not on main".
    assert.equal(gitReader(root, { base: 'no-such-branch' }).commit(larkSha).onMain, null);
    assert.equal(reader.commit('deadbeef'), null);
    assert.equal(reader.commit('main; rm -rf /'), null, 'only a hex sha reaches git');
    const merges = reader.merges({ birds: ['lark', 'tern'] });
    assert.equal(merges.length, 1);
    assert.deepEqual([merges[0].bird, merges[0].approvedBy, merges[0].commits], ['lark', 'kite', 1]);
    assert.deepEqual(reader.merges({ birds: ['tern'] }), [], 'another swarm\'s bird is left out');
    // R11: a goal's window has an end. A merge after it is not that goal's (a bird tied to an
    // ended goal goes on merging for its own swarm).
    assert.equal(reader.merges({ birds: ['lark'], since: new Date(Date.now() - 3600000).toISOString(), until: new Date(Date.now() + 3600000).toISOString() }).length, 1);
    assert.deepEqual(reader.merges({ birds: ['lark'], until: new Date(Date.now() - 3600000).toISOString() }), []);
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

test('a cited bird summary with an accepted verdict marks a fileless goal finished, while counterfactual doubts stay ended', () => {
  const board = releaseBoard();
  const baseFacts = boardFacts({ board, goal: 'Make this repository ready for public release with Apache-2.0 and a clean install' });
  const make = (overrides = {}, factOverrides = {}) => birdSummary({
    author: 'relead',
    parts: {
      conclusion: 'Starling v0.1.2 is published with README.md, per-agent guides and live board fixes.',
      means: 'Anyone can clone, run the demo or install prebuilt binaries now.',
      why: 'An outside judge accepted the install fix (#120) and every public commit scanned clean.',
      next: ['Nothing: it is done.'],
      ...(overrides.parts || {}),
    },
    evidence: overrides.evidence || [parseEvidence('verdict:#120')],
    facts: { ...baseFacts, ...factOverrides },
    ctx: ctx(board),
    swarm: 'release',
  });

  const finished = make();
  assert.equal(finished.status, 'cited');
  assert.equal(finished.finished, true);
  assert.match(finished.notVerified, /^Earlier work not verified, 8 cards from before the accepted version:/);

  // COUNTERFACTUAL 1: conclusion opens with "Not finished" -> stays ended (finished: false).
  const notDone = make({ parts: { conclusion: 'Not finished: README.md is merged, but the release cut has not run.' } });
  assert.equal(notDone.status, 'cited');
  assert.equal(notDone.finished, false);
  assert.match(notDone.notVerified, /^Not verified, 8 of 10 cards:/);

  // COUNTERFACTUAL 2: an unmerged bird branch remains -> stays ended.
  const unmerged = make({}, { unmerged: [{ bird: 'tern', ahead: 1 }] });
  assert.equal(unmerged.finished, false);

  // COUNTERFACTUAL 3: only a commit citation (no independent verdict) -> stays ended.
  const commitOnly = birdSummary({
    author: 'relead',
    parts: {
      conclusion: 'Starling v0.1.2 is published with README.md, per-agent guides and live board fixes.',
      means: 'Anyone can clone and run the demo.',
      why: 'Merged commit abcdef1 on main.',
      next: ['Nothing: it is done.'],
    },
    evidence: [parseEvidence('commit:abcdef1')],
    facts: baseFacts,
    ctx: { ...ctx(board), git: { commit: () => ({ sha: 'abcdef1'.padEnd(40, '0'), subject: 'merge', at: '2026-12-06T12:00:00Z', bird: 'lark', onMain: true }) } },
    swarm: 'release',
  });
  assert.equal(commitOnly.status, 'cited');
  assert.equal(commitOnly.finished, false);

  // COUNTERFACTUAL 4: an outside check rejects the bird summary -> flips finished back to false.
  const rejected = recordOutsideCheck(finished, {
    judge: 'merl',
    verdict: 'reject',
    reason: 'The release tag was not pushed yet.',
    contributors: contributorsOf({ board, author: 'relead', swarm: 'release' }),
    known: ['relead', 'lark', 'kite', 'merl'],
  });
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.finished, false);
  assert.match(rejected.notVerified, /^Not verified, 8 of 10 cards:/);

  // COUNTERFACTUAL 5: when a single-file delivery exists with no verdict on its last version, bird prose cannot override isFinished(facts).
  const unjudgedFile = make(
    { parts: { conclusion: 'The pitch deck is ready: pitch.pptx, version 2.' } },
    { delivery: { file: 'pitch.pptx', version: '2', candidate: { eventId: 120, by: 'lark' }, verdict: null, earlier: 1, later: 0 } },
  );
  assert.equal(unjudgedFile.finished, false);
});
