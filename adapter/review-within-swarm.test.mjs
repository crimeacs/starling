// R4 (founder, 2026-12-06): waiting reviews are the swarm's job. The board rules that make a
// card's review state true: a delivery is not an objection, a verdict reaches the card it judges,
// an accepted head covers the earlier ones, Done on a branch needs the merge, and Starling's own
// invitation seats a judge. The journal below is shaped like swarm `edit` on that day.
import assert from 'node:assert/strict';
import { distillBoardCards, summarizeBoardProgress } from './visual-beats.mjs';
import { parseAmsSignal } from './ams.mjs';

const SWARM = 'starling-edit';
const handles = ['lead', 'vire', 'wick', 'sable', 'tarn'];
const agents = handles.map(h => ({ id: `${SWARM}/${h}`, name: h, isLead: h === 'lead' }));
const idByHandle = new Map(handles.map(h => [h, `${SWARM}/${h}`]));
const id = h => `${SWARM}/${h}`;

function journal() {
  let seq = 100;
  const events = [];
  const say = (from, to, text, { thread, replyTo, intent = 'inform', external = false } = {}) => {
    const ev = { id: ++seq, type: 'message', instance: external ? `ext_${from}` : from, ts: new Date(Date.UTC(2026, 11, 6, 14, 0, seq)).toISOString(),
      data: { from, delivered_to: [].concat(to), text, intent, sender_kind: external ? 'external' : 'instance', ...(thread ? { thread } : {}),
        ...(replyTo ? { reply_to: String(replyTo), reply_to_local: replyTo } : {}) } };
    events.push(ev);
    return ev.id;
  };
  return { events, say };
}
const board = (events, extra = {}) => distillBoardCards({ room: null, agents, events, idByHandle, maxCards: 40, ...extra });
const cardOf = (cards, origin) => cards.find(card => card.id.split('.')[0] === `post-${origin}`);
// Every rule runs, so a run against older code lists each rule it breaks.
const failed = [];
let ran = 0;
function rule(name, check) {
  ran++;
  try { check(); console.log(`ok    ${name}`); }
  catch (err) { failed.push(name); console.log(`FAIL  ${name}\n      ${String(err.message).split('\n').slice(0, 8).join('\n      ')}`); }
}

// 1. A delivery is not an objection. The owner's own reply names a commit on its own branch; words
//    like "Two issues remain" describe a file. Before: badge "!" and "Changes requested".
rule('a delivery with a head is not an objection', () => {
  const { events, say } = journal();
  const task = say('lead', 'wick', '[task: Drop rider alert issue] Drop it, commit on top of 22f825d and reply with the sha.', { thread: 'edit-E', intent: 'request' });
  say('wick', 'lead', "Dropped 'Complete the rider alert example': 216edd9 on bird/wick, on top of 22f825d. Two issues remain: 'Make the commands copyable' and 'Offer a doctor report'. Nothing else changed.", { thread: 'edit-E', replyTo: task });
  const cards = board(events);
  const card = cardOf(cards, task);
  assert.deepEqual([card.lane, card.badge, card.waitingOn, card.head, card.ownerId], ['review', '⇄', 'review', '216edd9', id('wick')]);
  assert.equal(card.objections.length, 0, 'the owner reported a delivery, nobody objected');
  assert.doesNotMatch(card.next, /changes requested/i);
  assert.equal(summarizeBoardProgress(cards).blocked, 0);
});

// 2. "Commit <sha>" after a done-lead is the same delivery; a request that only mentions a commit is not.
rule("Commit <sha> delivers; naming another bird's head does not", () => {
  const { events, say } = journal();
  const task = say('lead', 'sable', '[task: Copy-edit slice C] Edit the four pages.', { thread: 'edit-C', intent: 'request' });
  say('sable', 'lead', 'EDIT-C done. Commit 44eea8e on bird/sable.\nThe cut is far short of a third: three tests failed before the fix.', { thread: 'edit-C', replyTo: task, intent: 'ack' });
  const other = say('lead', 'tarn', "[task: Read wick's head] Wick's follow-up landed: bird/wick 216edd9. Tell me what it changed.", { thread: 'edit-D', intent: 'request' });
  const cards = board(events);
  assert.deepEqual([cardOf(cards, task).lane, cardOf(cards, task).head, cardOf(cards, task).badge], ['review', '44eea8e', '⇄']);
  assert.deepEqual([cardOf(cards, other).lane, cardOf(cards, other).head], ['todo', undefined], "naming another bird's head delivers nothing");
});

// 3. A verdict reaches the card whose head it names, from another thread, and the request it
//    answered closes as answered. Before: the verdict stayed on the judge's own card; 0 done.
function judged({ verdict = 'ACCEPT', merged } = {}) {
  const { events, say } = journal();
  const task = say('lead', 'sable', '[task: Copy-edit slice C, round 2] Restructure for the reader.', { thread: 'edit-C', intent: 'request' });
  const delivery = say('sable', 'lead', 'EDIT-C r2 done. Commit 99d7ec4 on bird/sable (on top of 44eea8e).', { thread: 'edit-C', replyTo: task, intent: 'ack' });
  const ask = say('lead', 'vire', '[task: Judge slice C] Judge bird/sable 99d7ec4 against base 725bde9.', { thread: 'edit-judge', intent: 'request' });
  const reply = say('vire', 'lead', `VERDICT: ${verdict} — bird/sable 99d7ec4 (slice C: CONTRIBUTING.md, SECURITY.md).\n\nFact-check: one line ${verdict === 'ACCEPT' ? 'verified' : 'must change'}.`, { thread: 'edit-judge', replyTo: ask });
  return { events, say, task, delivery, ask, reply, cards: board(events, merged === undefined ? {} : { mergedHeads: merged }) };
}
rule('a verdict reaches the card whose head it names, on another thread', () => {
  const { cards, task, ask } = judged();
  const card = cardOf(cards, task);
  assert.deepEqual([card.lane, card.badge, card.judgedBy, card.verifiedBy], ['done', '✓', id('vire'), id('vire')]);
  assert.equal(card.next, 'Done · verified by @vire');
  assert.deepEqual([cardOf(cards, ask).lane, cardOf(cards, ask).retiredAs], ['cancelled', 'answered'], 'the judging request is answered by its verdict');
  assert.equal(summarizeBoardProgress(cards).done, 1);
});

// 4. A REJECT by head sends the card back to its owner, and says who asked for the change.
rule('a REJECT by head goes back to the owner and names the judge', () => {
  const { cards, task, ask } = judged({ verdict: 'REJECT' });
  const card = cardOf(cards, task);
  assert.deepEqual([card.lane, card.waitingOn, card.awaitingId, card.reviewerId, card.reworkCount], ['doing', 'rework', id('sable'), id('vire'), 1]);
  assert.equal(card.next, 'Changes requested by @vire · @sable to fix');
  assert.equal(cardOf(cards, ask).retiredAs, 'answered', 'a REJECT answers "judge this" as well as an ACCEPT does');
});

// 5. Only a bird that did not work on the card can judge it by naming its head.
rule('the owner cannot accept its own head', () => {
  const { events, say } = journal();
  const task = say('lead', 'sable', '[task: Copy-edit slice C] Edit.', { thread: 'edit-C', intent: 'request' });
  say('sable', 'lead', 'EDIT-C done. Commit 44eea8e on bird/sable.', { thread: 'edit-C', replyTo: task });
  say('sable', 'lead', 'VERDICT: ACCEPT — 44eea8e, I checked it myself.', { thread: 'edit-judge' });
  assert.equal(cardOf(board(events), task).lane, 'review', "the owner's own ACCEPT changes nothing");
});

// 6. An ACCEPT of an owner's later head covers its earlier open deliveries on the same thread
//    (round 1, a rejected round 2, fix-ups); work on another thread stays open.
rule('an accepted later head covers earlier deliveries on the thread', () => {
  const { events, say } = journal();
  const r1 = say('lead', 'wick', '[task: Copy-edit slice E] Edit.', { thread: 'edit-E', intent: 'request' });
  say('wick', 'lead', 'EDIT-E done. Commit 7047f94 on bird/wick.', { thread: 'edit-E', replyTo: r1 });
  const r2 = say('lead', 'wick', '[task: Copy-edit slice E, round 2] Restructure.', { thread: 'edit-E', intent: 'request' });
  say('wick', 'lead', 'EDIT-E r2 done: commit b7b4694 on bird/wick (on top of 7047f94).', { thread: 'edit-E', replyTo: r2 });
  const elsewhere = say('lead', 'wick', '[task: Blog table] Fix the table.', { thread: 'blog', intent: 'request' });
  say('wick', 'lead', 'Table fixed: 0a1b2c3 on bird/wick.', { thread: 'blog', replyTo: elsewhere });
  const ask = say('lead', 'vire', '[task: Judge slice E] Judge bird/wick b7b4694.', { thread: 'edit-judge', intent: 'request' });
  say('vire', 'lead', "VERDICT: REJECT — bird/wick b7b4694 (slice E).\n\nOne must-fix: x-thread.md:8 omits 'official'.", { thread: 'edit-judge', replyTo: ask });
  const fix = say('lead', 'wick', "[task: x-thread official app] Fix only that line, reply with sha.", { thread: 'edit-E', intent: 'request' });
  say('wick', 'lead', 'x-thread post 1 now says "official app": 2eedef3 on bird/wick, on top of b7b4694.', { thread: 'edit-E', replyTo: fix });
  const mid = board(events);
  assert.deepEqual([cardOf(mid, r2).lane, cardOf(mid, r2).waitingOn], ['doing', 'rework']);
  const again = say('lead', 'vire', '[task: Wick final head] Final head bird/wick 2eedef3: give the final verdict.', { thread: 'edit-judge', intent: 'request' });
  say('vire', 'lead', 'VERDICT: ACCEPT — bird/wick 2eedef3 (final head for slice E).\n\nConfirmed on top of b7b4694.', { thread: 'edit-judge', replyTo: again });
  const cards = board(events);
  for (const origin of [r1, r2, fix]) {
    const card = cardOf(cards, origin);
    assert.deepEqual([card.lane, card.judgedBy], ['done', id('vire')], `card post-${origin} is in the accepted head`);
  }
  assert.equal(cardOf(cards, r1).coveredBy, cardOf(cards, fix).id);
  assert.equal(cardOf(cards, elsewhere).lane, 'review', 'another thread is other work: it still waits');
  assert.deepEqual(summarizeBoardProgress(cards), { total: 4, todo: 0, doing: 0, review: 1, done: 3, blocked: 0, pct: 96 });
});

// 7. A verdict on the card's own thread by a non-owner counts without a reply link, even when the
//    thread holds several cards, as long as only one of them waits in Review.
rule("a verdict on the card's thread counts without a reply link", () => {
  const { events, say } = journal();
  const a = say('lead', 'tarn', '[task: Templates] Edit the templates.', { thread: 'edit-D', intent: 'request' });
  const b = say('lead', 'tarn', '[task: UI readme] Edit the UI readme.', { thread: 'edit-D', intent: 'request' });
  say('tarn', 'lead', 'Templates done. Commit 2401d95 on bird/tarn.', { thread: 'edit-D', replyTo: a });
  say('vire', 'lead', 'VERDICT: ACCEPT — the templates read cleanly and parse.', { thread: 'edit-D' });
  const cards = board(events);
  assert.deepEqual([cardOf(cards, a).lane, cardOf(cards, a).judgedBy, cardOf(cards, b).lane], ['done', id('vire'), 'todo']);
});

// 8. Done on a bird branch needs the merge. The bridge says which heads are in main.
rule('Done on a bird branch needs the merge', () => {
  const held = cardOf(judged({ merged: new Set() }).cards, 102 - 1);
  assert.deepEqual([held.lane, held.waitingOn, held.acceptedBy, held.judgedBy, held.badge], ['review', 'merge', id('vire'), null, null]);
  assert.equal(held.next, 'Accepted by @vire · waiting for the merge into main');
  assert.equal(summarizeBoardProgress(judged({ merged: new Set() }).cards).blocked, 0);
  assert.equal(cardOf(judged({ merged: new Set(['99d7ec4aa11']) }).cards, 101).lane, 'done', 'a merged head (any length of the sha) is Done');
  assert.equal(cardOf(judged({ merged: () => null }).cards, 101).lane, 'done', 'a commit git does not know has no merge to wait for');
  assert.equal(cardOf(judged({ merged: () => undefined }).cards, 101).waitingOn, 'merge', 'not looked up yet holds: Done is never taken back');
  assert.equal(cardOf(judged({ merged: new Map([['99d7ec4', false]]) }).cards, 101).waitingOn, 'merge');
});

// 9. Starling's invitation seats a judge on the card it names; the judge's reply decides it.
const invitation = (card, head, uuid = '11111111-2222-3333-4444-555555555555') =>
  `[starling-work:${uuid}] Review request [card: post-${card}]${head ? ` [head: ${head}]` : ''}\nSwarm edit: "Slice C" by @sable waits in Review.\nStart with these two lines:\n  line 1: VERDICT: <ACCEPT or REJECT> — ${head}\n  line 2: COUNTERFACTUAL: <one check that would have failed if the work were wrong>`;
function invited(reviewer = 'tarn') {
  const { events, say } = journal();
  const task = say('lead', 'sable', '[task: Copy-edit slice C] Edit.', { thread: 'edit-C', intent: 'request' });
  say('sable', 'lead', 'EDIT-C done. Commit 44eea8e on bird/sable.', { thread: 'edit-C', replyTo: task });
  const ask = say('starling-work', reviewer, invitation(task, '44eea8e'), { thread: 'edit-C', intent: 'request', external: true });
  return { events, say, task, ask };
}
rule("Starling's invitation seats a judge; an ACCEPT reply is Done", () => {
  const shown = parseAmsSignal(invitation(101, '44eea8e'));
  assert.deepEqual([shown.verdict, shown.counterfactual], [null, null], 'the invitation shows the reply format without issuing a verdict');
  const { events, say, task, ask } = invited();
  const waiting = board(events);
  const card = cardOf(waiting, task);
  assert.deepEqual([card.lane, card.reviewerId, card.awaitingId, card.replay.autoReview, card.replay.judgeIds], ['review', id('tarn'), id('tarn'), true, [id('tarn')]]);
  assert.equal(card.next, "Waiting for @tarn's verdict");
  assert.equal(waiting.length, 1, 'the invitation is not a card of its own');
  say('tarn', ['sable', 'lead'], 'VERDICT: ACCEPT — 44eea8e\nCOUNTERFACTUAL: reverting the SECURITY.md tool list fails factcheck.mjs; it passes at 44eea8e.', { thread: 'edit-C', replyTo: ask });
  const done = cardOf(board(events), task);
  assert.deepEqual([done.lane, done.judgedBy, done.counterfactuals], ['done', id('tarn'), 1]);
});
rule('a REJECT reply, a new head, and an outside ACCEPT by head', () => {
  const { events, say, task, ask } = invited();
  say('tarn', ['sable', 'lead'], 'VERDICT: REJECT — 44eea8e\nSECURITY.md lists a tool that does not exist.', { thread: 'edit-C', replyTo: ask });
  const back = cardOf(board(events), task);
  assert.deepEqual([back.lane, back.waitingOn, back.awaitingId], ['doing', 'rework', id('sable')]);
  // The owner delivers a new head: it waits for a verdict again, and the old invitation no longer covers it.
  say('sable', 'lead', 'Fixed the tool list: 5e6f7a8 on bird/sable, on top of 44eea8e.', { thread: 'edit-C', replyTo: task });
  say('tarn', ['sable', 'lead'], 'VERDICT: ACCEPT — looks fine now.', { thread: 'edit-C', replyTo: ask });
  const redelivered = cardOf(board(events), task);
  assert.deepEqual([redelivered.lane, redelivered.waitingOn, redelivered.head], ['review', 'review', '5e6f7a8'], 'a reply to the old invitation that names no head does not accept the new one');
  // Another outside bird that names the new head does, although Starling invited someone else.
  say('vire', 'lead', 'VERDICT: ACCEPT — bird/sable 5e6f7a8.', { thread: 'edit-judge' });
  assert.deepEqual([cardOf(board(events), task).lane, cardOf(board(events), task).judgedBy], ['done', id('vire')]);
});
rule('an invitation to an author or for another head seats nobody; a notice moves nothing', () => {
  // An invitation to a bird that worked on the card, for a head the card no longer has, or for a
  // card that is not waiting, seats nobody. Starling's notices move nothing.
  const own = invited('sable');
  assert.equal(cardOf(board(own.events), own.task).reviewerId, id('lead'));
  const { events, say, task } = invited();
  say('starling-work', 'vire', invitation(task, 'abcdef1', '99999999-2222-3333-4444-555555555555'), { thread: 'edit-C', intent: 'request', external: true });
  assert.equal(cardOf(board(events), task).reviewerId, id('tarn'), 'an invitation for another head is ignored');
  say('starling-work', 'sable', '[starling-work:11111111-2222-3333-4444-555555555555] Review notice: changes requested on "Slice C" (44eea8e)\n@tarn judged it REJECT.\n> VERDICT: REJECT — 44eea8e broken', { thread: 'edit-C', external: true });
  const after = cardOf(board(events), task);
  assert.deepEqual([after.lane, after.waitingOn, after.reviewerId], ['review', 'review', id('tarn')], 'a notice is not a verdict');
});

// 10. An owner that reports an open issue without delivering a head keeps "!" on a card that still
//     waits for a verdict: that is a report, not a request for changes, and not a block.
rule("an owner's open issue is a report, not a block", () => {
  const { events, say } = journal();
  const task = say('lead', 'tarn', '[task: Fix parser] Fix the parser in adapter/room-brief.mjs.', { thread: 'parser', intent: 'request' });
  say('tarn', 'lead', 'Two tests still fail in adapter/room-brief.test.mjs.', { thread: 'parser', replyTo: task });
  const cards = board(events);
  const card = cardOf(cards, task);
  assert.deepEqual([card.lane, card.badge, card.waitingOn], ['review', '!', 'review']);
  assert.doesNotMatch(card.next, /changes requested/i);
  assert.equal(summarizeBoardProgress(cards).blocked, 0);
});

// 11. (judge merl, #27494) Only an authored line names the head a verdict judges. A quoted verdict
//     above the judge's own cannot mark the quoted card.
rule('a quoted verdict line cannot name the head that is judged', () => {
  const { events, say } = journal();
  const a = say('lead', 'wick', '[task: Slice E] Edit slice E.', { thread: 'edit-E', intent: 'request' });
  say('wick', 'lead', 'Slice E done: aaaaaaa on bird/wick.', { thread: 'edit-E', replyTo: a });
  const b = say('lead', 'sable', '[task: Slice C] Edit slice C.', { thread: 'edit-C', intent: 'request' });
  say('sable', 'lead', 'Slice C done: bbbbbbb on bird/sable.', { thread: 'edit-C', replyTo: b });
  say('vire', 'lead', '> VERDICT: REJECT — aaaaaaa (earlier quote)\n\nVERDICT: ACCEPT — bbbbbbb\nCOUNTERFACTUAL: probed', { thread: 'edit-judge' });
  const cards = board(events);
  assert.deepEqual([cardOf(cards, b).lane, cardOf(cards, b).judgedBy], ['done', id('vire')], 'the authored ACCEPT judges the head on its own line');
  assert.deepEqual([cardOf(cards, a).lane, cardOf(cards, a).judgedBy, cardOf(cards, a).objections.length], ['review', null, 0], 'the quoted line judges nothing');
  // A head named elsewhere in the message, off the verdict line, is not judged either.
  say('vire', 'lead', 'I also looked at aaaaaaa.\nVERDICT: ACCEPT — the slice C tables parse.', { thread: 'edit-judge' });
  assert.equal(cardOf(board(events), a).lane, 'review');
});

// 12. (judge merl) A head that is already in main was reviewed by whoever merged it: the card is
//     Done whatever lane it was in, and while the answer is not known yet the card says so.
rule('a head already in main is Done, by its merge receipt', () => {
  const { events, say } = journal();
  const task = say('lead', 'wick', '[task: R5 skill icon] Draw the icon.', { thread: 'release-icon', intent: 'request' });
  say('wick', 'lead', 'Icon drawn: c4fd665 on bird/wick. One question remains about the dark theme.', { thread: 'release-icon', replyTo: task });
  const waiting = cardOf(board(events, { mergedHeads: new Set() }), task);
  assert.deepEqual([waiting.lane, waiting.waitingOn, waiting.mergeUnknown], ['review', 'review', undefined]);
  const merged = cardOf(board(events, { mergedHeads: new Set(['c4fd665']) }), task);
  assert.deepEqual([merged.lane, merged.badge, merged.judgedBy, merged.mergedHead, merged.next], ['done', '✓', 'room', 'c4fd665', 'Done · merged into main']);
  const approved = cardOf(board(events, { mergedHeads: new Set(['c4fd665']), mergeApprover: head => (head === 'c4fd665' ? 'lead' : null) }), task);
  assert.deepEqual([approved.lane, approved.judgedBy, approved.next], ['done', id('lead'), 'Done · merged into main · approved by @lead']);
  const unknown = cardOf(board(events, { mergedHeads: () => undefined }), task);
  assert.deepEqual([unknown.lane, unknown.mergeUnknown], ['review', true], 'not looked up yet: nobody is asked to review it meanwhile');
  assert.equal(cardOf(board(events), task).mergeUnknown, undefined, 'a board built without merge receipts makes no claim');
  // Sent back for changes, then merged as it was: the merge is the review.
  say('vire', 'lead', 'VERDICT: REJECT — bird/wick c4fd665: the dark theme is unreadable.', { thread: 'edit-judge' });
  assert.equal(cardOf(board(events, { mergedHeads: new Set() }), task).waitingOn, 'rework');
  assert.deepEqual([cardOf(board(events, { mergedHeads: new Set(['c4fd665']) }), task).lane], ['done']);
});

// 13. (judge merl) A [phase: judge] dispatch that names a submitted head seats that judge on the
//     owner's card. It is not a card of its own, and the judge's reply decides the owner's card.
rule('a judge dispatch naming a head seats its judge on the owner\'s card', () => {
  const { events, say } = journal();
  const task = say('lead', 'wick', '[task: R4 reviews within the swarm] Build it.', { thread: 'release-review', intent: 'request' });
  say('wick', 'lead', 'R4 done: 4a65840 on bird/wick, main merged in.', { thread: 'release-review', replyTo: task });
  const ask = say('lead', 'vire', '[phase: judge] [task: Judge R4] Judge bird/wick 4a65840 against base main 5257b35. Reply with a verdict.', { thread: 'release-judge', intent: 'request' });
  const cards = board(events);
  assert.equal(cards.length, 1, `the dispatch is not a card: ${cards.map(c => c.label || c.title).join(' | ')}`);
  const card = cardOf(cards, task);
  assert.deepEqual([card.lane, card.waitingOn, card.reviewerId, card.replay.judgeIds, Boolean(card.replay.autoReview)], ['review', 'review', id('vire'), [id('vire')], false]);
  assert.equal(card.next, "Waiting for @vire's verdict");
  say('vire', 'lead', 'VERDICT: ACCEPT — the queue opens one item per head.\nCOUNTERFACTUAL: without the guard the Blocked row test fails.', { thread: 'release-judge', replyTo: ask });
  const done = board(events);
  assert.deepEqual([done.length, cardOf(done, task).lane, cardOf(done, task).judgedBy], [1, 'done', id('vire')]);
  // A dispatch that names no card's head, or goes to the card's own author, is what it was before.
  const other = journal();
  const t2 = other.say('lead', 'wick', '[task: Build] Build it.', { thread: 'build', intent: 'request' });
  other.say('wick', 'lead', 'Built: 4a65840 on bird/wick.', { thread: 'build', replyTo: t2 });
  other.say('lead', 'wick', '[phase: judge] [task: Judge yourself] Judge bird/wick 4a65840.', { thread: 'judge', intent: 'request' });
  assert.notDeepEqual(cardOf(board(other.events), t2).replay.judgeIds, [id('wick')], 'an author is never seated as judge');
});

// 14. (live swarm `swarmblog`, #26586) The bird that asked for the work gives its verdict as a reply
//     to its own assignment, after the delivery. It did not do the work, and it is on the card's
//     thread: the verdict counts. Before: ignored, and the card waited for a verdict for ever.
rule("the requester's verdict on its own assignment, after the delivery, judges the card", () => {
  const { events, say } = journal();
  const task = say('lead', 'wick', '[task: Token-spend analysis] [artifact: work/blog/TOKEN-ANALYSIS.md] Write the analysis.', { thread: 'blog-tokens', intent: 'request' });
  say('wick', 'lead', 'DONE: work/blog/TOKEN-ANALYSIS.md (report) and analyze-tokens.mjs (script).', { thread: 'blog-tokens', replyTo: task, intent: 'ack' });
  const waiting = cardOf(board(events), task);
  assert.deepEqual([waiting.lane, waiting.waitingOn, waiting.judgedBy], ['review', 'review', null]);
  say('lead', 'wick', 'VERDICT: ACCEPT — TOKEN-ANALYSIS.md and analyze-tokens.mjs independently re-run and verified field-by-field by outside judge @vire in #498.', { thread: 'blog-tokens', replyTo: task });
  const done = cardOf(board(events), task);
  assert.deepEqual([done.lane, done.judgedBy, done.next], ['done', id('lead'), 'Done · verified by @lead']);
  // A REJECT the same way sends it back to its owner.
  const again = journal();
  const t2 = again.say('lead', 'wick', '[task: Token-spend analysis] [artifact: work/blog/TOKEN-ANALYSIS.md] Write the analysis.', { thread: 'blog-tokens', intent: 'request' });
  again.say('wick', 'lead', 'DONE: work/blog/TOKEN-ANALYSIS.md (report).', { thread: 'blog-tokens', replyTo: t2, intent: 'ack' });
  again.say('lead', 'wick', 'VERDICT: REJECT — the totals do not match token-stats.json.', { thread: 'blog-tokens', replyTo: t2 });
  const back = cardOf(board(again.events), t2);
  assert.deepEqual([back.lane, back.waitingOn, back.objections.length], ['doing', 'rework', 1]);
  // Not before anything was delivered, and never from the bird that did the work.
  const early = journal();
  const t3 = early.say('lead', 'wick', '[task: Token-spend analysis] [artifact: work/blog/TOKEN-ANALYSIS.md] Write the analysis.', { thread: 'blog-tokens', intent: 'request' });
  early.say('lead', 'wick', 'VERDICT: ACCEPT — the plan is fine, go.', { thread: 'blog-tokens', replyTo: t3 });
  assert.notEqual(cardOf(board(early.events), t3).lane, 'done', 'nothing was delivered yet');
  const own = journal();
  const t4 = own.say('wick', 'sable', '[task: Check my table] [artifact: docs/table.md] Check it.', { thread: 'tbl', intent: 'request' });
  own.say('sable', 'wick', 'DONE: docs/table.md checked and fixed.', { thread: 'tbl', replyTo: t4, intent: 'ack' });
  own.say('sable', 'wick', 'VERDICT: ACCEPT — my fix is right.', { thread: 'tbl', replyTo: t4 });
  assert.notEqual(cardOf(board(own.events), t4).judgedBy, id('sable'), 'the bird that did the work cannot accept it');
});

// 15. (live swarm `swarmblog`, #28124) A verdict given as a reply to a message this swarm cannot see
//     (the owner's note to a bird of another swarm) is still a verdict on the card's thread by a
//     bird that did not do the work: it judges the one card that waits for a verdict there.
rule('a verdict whose reply target is outside the swarm judges the one waiting card of its thread', () => {
  const { events, say } = journal();
  const task = say('lead', 'tarn', '[task: Research models and hardware] [artifact: work/blog/research-2.md] Write the dossier.', { thread: 'q-research-2', intent: 'request' });
  say('tarn', 'lead', 'DONE. work/blog/research-2.md written; only that file touched.', { thread: 'q-research-2', replyTo: task, intent: 'ack' });
  say('lead', 'tarn', 'VERDICT: ACCEPT — q-research-2 research dossier verified (primary DOIs and git checks).', { thread: 'q-research-2', replyTo: 99046 });
  const card = cardOf(board(events), task);
  assert.deepEqual([card.lane, card.judgedBy], ['done', id('lead')]);
  // The owner cannot do it, and with two cards waiting on the thread nobody can tell which is meant.
  const own = journal();
  const t2 = own.say('lead', 'tarn', '[task: Research models and hardware] [artifact: work/blog/research-2.md] Write the dossier.', { thread: 'q-research-2', intent: 'request' });
  own.say('tarn', 'lead', 'DONE. work/blog/research-2.md written.', { thread: 'q-research-2', replyTo: t2, intent: 'ack' });
  own.say('tarn', 'lead', 'VERDICT: ACCEPT — my dossier is right.', { thread: 'q-research-2', replyTo: 99046 });
  assert.equal(cardOf(board(own.events), t2).lane, 'review');
  const two = journal();
  const a = two.say('lead', 'tarn', '[task: Research models] [artifact: work/blog/research-2.md] Write the dossier.', { thread: 'q-research', intent: 'request' });
  const b = two.say('lead', 'sable', '[task: Research hardware] [artifact: work/blog/research-3.md] Write the dossier.', { thread: 'q-research', intent: 'request' });
  two.say('tarn', 'lead', 'DONE. work/blog/research-2.md written.', { thread: 'q-research', replyTo: a, intent: 'ack' });
  two.say('sable', 'lead', 'DONE. work/blog/research-3.md written.', { thread: 'q-research', replyTo: b, intent: 'ack' });
  two.say('vire', 'lead', 'VERDICT: ACCEPT — the dossier is verified.', { thread: 'q-research', replyTo: 99046 });
  assert.deepEqual([cardOf(board(two.events), a).lane, cardOf(board(two.events), b).lane], ['review', 'review']);
});

// 16. (judge merl, #28645) In any doubt a verdict judges nothing. The cards that wait on the thread
//     are counted across every owner before the author's own card is set aside, and an invitation
//     held on one thread says nothing about a verdict posted on another.
rule('a verdict that could mean two cards judges neither, and the cards say so', () => {
  const two = () => {
    const j = journal();
    const a = j.say('lead', 'wick', '[task: Slice A] [artifact: docs/a.md] Edit slice A.', { thread: 't7', intent: 'request' });
    const b = j.say('lead', 'sable', '[task: Slice B] [artifact: docs/b.md] Edit slice B.', { thread: 't7', intent: 'request' });
    j.say('wick', 'lead', 'DONE. docs/a.md edited.', { thread: 't7', replyTo: a, intent: 'ack' });
    j.say('sable', 'lead', 'DONE. docs/b.md edited.', { thread: 't7', replyTo: b, intent: 'ack' });
    return { ...j, a, b };
  };
  // Owner @sable's own unanchored ACCEPT: two cards wait on t7, so it is not "the one waiting card".
  const own = two();
  const said = own.say('sable', 'lead', 'VERDICT: ACCEPT — looks right to me.', { thread: 't7', replyTo: 99046 });
  let cards = board(own.events);
  assert.deepEqual([cardOf(cards, own.a).lane, cardOf(cards, own.a).judgedBy, cardOf(cards, own.b).lane], ['review', null, 'review'], "the other owner's card is not accepted by it");
  assert.deepEqual(cardOf(cards, own.a).unplacedVerdict, { seq: said, by: id('sable'), verdict: 'ACCEPT' }, 'the card it could have meant carries the open question');
  assert.equal(cardOf(cards, own.b).unplacedVerdict, undefined, 'never its own card');
  // The same from an outside bird, with or without a reply target: neither card, both carry the question.
  for (const replyTo of [99046, undefined]) {
    const out = two();
    const seq = out.say('vire', 'lead', 'VERDICT: REJECT — the table is wrong.', { thread: 't7', ...(replyTo ? { replyTo } : {}) });
    cards = board(out.events);
    assert.deepEqual([cardOf(cards, out.a).lane, cardOf(cards, out.b).lane, cardOf(cards, out.a).objections.length, cardOf(cards, out.b).objections.length], ['review', 'review', 0, 0], `replyTo ${replyTo}`);
    assert.deepEqual([cardOf(cards, out.a).unplacedVerdict?.seq, cardOf(cards, out.b).unplacedVerdict?.seq], [seq, seq]);
    // Said again with the card on the verdict line, it lands, and the question is gone.
    out.say('vire', 'lead', `VERDICT: REJECT — post-${out.b}: the table in slice B is wrong.`, { thread: 't7' });
    cards = board(out.events);
    assert.deepEqual([cardOf(cards, out.a).lane, cardOf(cards, out.b).waitingOn, cardOf(cards, out.b).unplacedVerdict], ['review', 'rework', undefined]);
  }
  // A judge seated on one of the two cards of the thread is not in doubt: its verdict is for that card.
  const seated = journal();
  const a = seated.say('lead', 'wick', '[task: Slice A] Edit slice A.', { thread: 't7', intent: 'request' });
  const b = seated.say('lead', 'sable', '[task: Slice B] Edit slice B.', { thread: 't7', intent: 'request' });
  seated.say('wick', 'lead', 'Slice A done: aaaaaaa on bird/wick.', { thread: 't7', replyTo: a });
  seated.say('sable', 'lead', 'Slice B done: bbbbbbb on bird/sable.', { thread: 't7', replyTo: b });
  seated.say('lead', 'vire', '[phase: judge] [task: Judge slice B] Judge bird/sable bbbbbbb.', { thread: 't7', intent: 'request' });
  seated.say('vire', 'lead', 'VERDICT: ACCEPT — the tables parse.', { thread: 't7', replyTo: 99046 });
  cards = board(seated.events);
  assert.deepEqual([cardOf(cards, a).lane, cardOf(cards, b).lane, cardOf(cards, b).judgedBy, cardOf(cards, a).unplacedVerdict], ['review', 'done', id('vire'), undefined]);
});

rule('an invitation on one thread is not used for a verdict posted on another', () => {
  const { events, say } = journal();
  const x = say('lead', 'wick', '[task: Slice X] Edit slice X.', { thread: 'tx', intent: 'request' });
  say('wick', 'lead', 'Slice X done: aaaaaaa on bird/wick.', { thread: 'tx', replyTo: x });
  say('lead', 'vire', '[phase: judge] [task: Judge slice X] Judge bird/wick aaaaaaa.', { thread: 'tx', intent: 'request' });
  const y = say('lead', 'sable', '[task: Slice Y] [artifact: docs/y.md] Edit slice Y.', { thread: 'ty', intent: 'request' });
  say('sable', 'lead', 'DONE. docs/y.md edited.', { thread: 'ty', replyTo: y, intent: 'ack' });
  say('vire', 'lead', 'VERDICT: REJECT — the links are dead.', { thread: 'ty', replyTo: 99046 });
  const cards = board(events);
  assert.deepEqual([cardOf(cards, x).lane, cardOf(cards, x).waitingOn, cardOf(cards, x).objections.length], ['review', 'review', 0], 'the card on tx is untouched');
  assert.deepEqual([cardOf(cards, y).waitingOn, cardOf(cards, y).objections.length], ['rework', 1], 'it judges the one card that waits on its own thread');
  // A verdict line that names some other head is about that head, not about the card on its thread.
  const other = journal();
  const z = other.say('lead', 'wick', '[task: Slice Z] Edit slice Z.', { thread: 'tz', intent: 'request' });
  other.say('wick', 'lead', 'Slice Z done: aaaaaaa on bird/wick.', { thread: 'tz', replyTo: z });
  other.say('vire', 'lead', 'VERDICT: ACCEPT — bird/tarn ccccccc is fine.', { thread: 'tz', replyTo: 99046 });
  assert.equal(cardOf(board(other.events), z).lane, 'review');
});

// 17. (judge merl, #28645) An accepted head waits for a merge only where Starling can merge it: the
//     merge lookup answers 'untracked' for a head that is not on the owner's bird branch (or in a
//     repo that does not merge through Starling). ACCEPT alone then closes the card.
rule('an accepted head Starling cannot merge is Done on the ACCEPT, and says so', () => {
  const { events, say } = journal();
  const task = say('lead', 'wick', '[task: Classifier fix] Fix it.', { thread: 'bt', intent: 'request' });
  say('wick', 'lead', 'Classifier fixed: dead999 on bird/wick.', { thread: 'bt', replyTo: task });
  say('vire', 'lead', 'VERDICT: ACCEPT — bird/wick dead999.', { thread: 'bt-judge' });
  const held = cardOf(board(events, { mergedHeads: new Map([['dead999', false]]) }), task);
  assert.deepEqual([held.lane, held.waitingOn], ['review', 'merge']);
  const loose = cardOf(board(events, { mergedHeads: new Map([['dead999', 'untracked']]) }), task);
  assert.deepEqual([loose.lane, loose.waitingOn, loose.judgedBy, loose.mergeUntracked, loose.next],
    ['done', null, id('vire'), true, 'Accepted by @vire · no Starling merge to wait for']);
  // The lookup is asked for the head together with its owner's handle.
  const asked = [];
  board(events, { mergedHeads: (head, owner) => { asked.push([head, owner]); return false; } });
  assert.deepEqual(asked.at(-1), ['dead999', 'wick']);
});

// Release R9, 2026-12-06 (#29440, #29646, #29909, #29996): the owner's interim report named no head
// on its branch; a judge asked through a work item accepted "bird/ibis 9c0aed7" in a reply to that
// work item, which no card owns; the owner's final report then named that same head. Before: the
// verdict reached no card, and the final report made the card wait for a second judge.
rule('an ACCEPT that names a head before its owner reports it judges the card that then delivers that head', () => {
  const { events, say } = journal();
  const task = say('lead', 'wick', '[task: Land the old branches] [artifact: work/briefs/old-branches.md] Merge them on your branch and report.', { thread: 'cut', intent: 'request' });
  say('wick', 'lead', 'DONE, interim (suites still running, final sha follows). Both branches carry nothing main lacks; one more change sits on top of the merges.', { thread: 'cut', replyTo: task, intent: 'ack' });
  const asked = say('starling-work', 'vire', '[starling-work:a4eb412d-d9b9-417f-8bdf-ceee4676596e] Backlog assignment\nRequested by @wick in swarm edit.\n[phase: judge] INDEPENDENT JUDGE REVIEW for "Land the old branches" (#cut).\nDeliverable: old-branches.md\nPost VERDICT: ACCEPT or VERDICT: REJECT.', { thread: 'cut', intent: 'request', external: true });
  const verdict = say('vire', ['wick', 'lead'], 'VERDICT: ACCEPT — at bird/wick 9c0aed7 (merges 54045b8, 38c34b9). Judged from the interim report.', { thread: 'cut', replyTo: asked, intent: 'ack' });
  say('wick', 'lead', 'Final. Sha to merge: bird/wick 9c0aed7 (vire ACCEPTED it). If you want the merges alone, take 38c34b9.', { thread: 'cut', replyTo: task });
  const after = cardOf(board(events), task);
  assert.deepEqual([after.lane, after.waitingOn, after.judgedBy, after.head], ['done', null, id('vire'), '9c0aed7'], 'accepted by the verdict that named this head');
  // The accepted head still has to reach main: the card waits for the merge, not for a second verdict.
  const held = cardOf(board(events, { mergedHeads: new Map([['9c0aed7', false]]) }), task);
  assert.deepEqual([held.lane, held.waitingOn, held.acceptedBy], ['review', 'merge', id('vire')]);
  // The owner's correction about the same head changes nothing.
  say('wick', 'lead', 'Correction to my final: one suite on 9c0aed7 is not clean under load.', { thread: 'cut', replyTo: task });
  assert.deepEqual([cardOf(board(events), task).lane, cardOf(board(events), task).judgedBy], ['done', id('vire')]);
  // A different head is new work and is judged again; so is the same head named by a bird that worked on the card.
  say('wick', 'lead', 'One more fix on top: 5ee1c0d on bird/wick.', { thread: 'cut', replyTo: task });
  const again = cardOf(board(events), task);
  assert.deepEqual([again.lane, again.waitingOn, again.judgedBy, again.head], ['review', 'review', null, '5ee1c0d']);
  const own = journal();
  const mine = own.say('lead', 'wick', '[task: Land the old branches] [artifact: work/briefs/old-branches.md] Merge them and report.', { thread: 'cut', intent: 'request' });
  own.say('wick', 'lead', 'VERDICT: ACCEPT — bird/wick 9c0aed7 is fine by me.', { thread: 'cut' });
  own.say('wick', 'lead', 'Final: 9c0aed7 on bird/wick.', { thread: 'cut', replyTo: mine });
  assert.deepEqual([cardOf(board(own.events), mine).lane, cardOf(board(own.events), mine).waitingOn], ['review', 'review'], "the owner's own ACCEPT judges nothing");
  // A verdict given before the card was assigned is about other work.
  const old = journal();
  old.say('vire', 'lead', 'VERDICT: ACCEPT — bird/wick 9c0aed7.', { thread: 'earlier' });
  const later = old.say('lead', 'wick', '[task: Land the old branches] [artifact: work/briefs/old-branches.md] Merge them and report.', { thread: 'cut', intent: 'request' });
  old.say('wick', 'lead', 'Final: 9c0aed7 on bird/wick.', { thread: 'cut', replyTo: later });
  assert.deepEqual([cardOf(board(old.events), later).lane, cardOf(board(old.events), later).waitingOn], ['review', 'review']);
  assert.ok(verdict > asked);
});

// Lead #30409, judge ibis #30311: "bird/dipper is e76ae25" was not read as a head, so no card carried
// it and three REJECTs of that commit reached nothing.
rule('"bird/<owner> is <sha>" names the head the owner hands back', () => {
  const { events, say } = journal();
  const task = say('lead', 'wick', '[task: Undelivered assignments] Fix it and report.', { thread: 'r7', intent: 'request' });
  say('wick', 'lead', 'Rework done. bird/wick is e76ae25 now, on top of main. The other branch, bird/sable is 1234567, is not mine.', { thread: 'r7', replyTo: task });
  const card = cardOf(board(events), task);
  assert.deepEqual([card.lane, card.waitingOn, card.head], ['review', 'review', 'e76ae25']);
  say('vire', 'lead', 'VERDICT: REJECT — bird/wick e76ae25: the test still passes without the fix.', { thread: 'elsewhere' });
  const judged = cardOf(board(events), task);
  assert.deepEqual([judged.lane, judged.waitingOn], ['doing', 'rework'], 'a verdict naming that head now reaches the card');
  // Another bird's branch named the same way delivers nothing.
  const other = journal();
  const asked = other.say('lead', 'tarn', '[task: Read it] Tell me what changed.', { thread: 'q', intent: 'request' });
  other.say('tarn', 'lead', 'I looked: bird/wick is e76ae25 and it changes two files.', { thread: 'q', replyTo: asked });
  assert.equal(cardOf(board(other.events), asked).head, undefined);
});

// Lead #30409, judge ibis #30311: release R7 at 36a9430 still asked for a judge after its owner had
// delivered later heads on the same branch. A bird commits on one branch, so its later head contains
// the earlier one: the earlier card is judged with the later head and asks for no judge of its own.
rule("a head superseded by its owner's later head asks for no judge of its own", () => {
  const { events, say } = journal();
  const first = say('lead', 'wick', '[task: Undelivered assignments] Fix it and report.', { thread: 'r7', intent: 'request' });
  say('wick', 'lead', 'R7 done: 36a9430 on bird/wick.', { thread: 'r7', replyTo: first });
  const alone = cardOf(board(events), first);
  assert.deepEqual([alone.waitingOn, alone.supersededBy], ['review', undefined]);
  const second = say('lead', 'wick', '[task: Quota display] Fix it and report.', { thread: 'r8', intent: 'request' });
  say('wick', 'lead', 'R8 done: e76ae25 on bird/wick, on top of R7.', { thread: 'r8', replyTo: second });
  const cards = board(events);
  assert.deepEqual([cardOf(cards, first).lane, cardOf(cards, first).waitingOn, cardOf(cards, first).head, cardOf(cards, first).supersededBy],
    ['review', 'review', '36a9430', 'e76ae25']);
  assert.equal(cardOf(cards, first).next, 'Waiting with the later head e76ae25');
  assert.equal(cardOf(cards, second).supersededBy, undefined, 'the latest head is the one to judge');
  // Another bird's later head supersedes nothing of wick's.
  const third = say('lead', 'sable', '[task: Copy-edit] Edit and report.', { thread: 'c', intent: 'request' });
  say('sable', 'lead', 'Done: 99d7ec4 on bird/sable.', { thread: 'c', replyTo: third });
  assert.equal(cardOf(board(events), second).supersededBy, undefined);
  // A verdict that names the earlier head still judges the earlier card.
  say('vire', 'lead', 'VERDICT: ACCEPT — bird/wick 36a9430.', { thread: 'judge' });
  const after = cardOf(board(events), first);
  assert.deepEqual([after.lane, after.judgedBy, after.supersededBy], ['done', id('vire'), undefined]);
});

// bainintro, 2026-12-06 (#31546, #32369, #32386): a thread with a Done card and a waiting card. The
// judge accepted the waiting one in a reply to a work item ("Backlog assignment … [phase: judge]"),
// a message no card owns. The verdict reached no card, and a restart would have asked the same judge
// again. Such a reply places a verdict no better than no reply at all: it judges the one card of its
// thread that was waiting when the item was sent.
rule('a verdict that answers a judge item no card owns judges the one waiting card of its thread', () => {
  const ITEM = '[starling-work:5afd0777-3cb9-46ca-adb3-9f4102f08bd8] Backlog assignment\nRequested by @wick in swarm edit.\n[phase: judge] INDEPENDENT JUDGE REVIEW (AMS Generator-Evaluator Separation) for "Rebuild the deck" (#t9).\nContext: Rebuild the deck\nDeliverable: intro-b.md\nYou have zero contributor overlap with this card. Read the artifact/diff cold and post VERDICT: ACCEPT or VERDICT: REJECT + COUNTERFACTUAL: on #t9.';
  const setup = ({ item = true } = {}) => {
    const j = journal();
    const first = j.say('lead', 'wick', '[task: Build the deck] [artifact: deck/intro-a.md] Build it.', { thread: 't9', intent: 'request' });
    const built = j.say('wick', ['lead', 'vire'], 'DONE. deck/intro-a.md built.', { thread: 't9', replyTo: first, intent: 'ack' });
    j.say('vire', ['lead', 'wick'], 'VERDICT: ACCEPT — the deck renders clean.', { thread: 't9', replyTo: built });
    const task = j.say('lead', 'wick', '[task: Rebuild the deck] [artifact: deck/intro-b.md] Rebuild it.', { thread: 't9', intent: 'request' });
    j.say('wick', ['lead', 'vire'], 'DONE. deck/intro-b.md rebuilt.', { thread: 't9', replyTo: task, intent: 'ack' });
    const sent = item ? j.say('starling-work', 'vire', ITEM, { thread: 't9', intent: 'request', external: true }) : 0;
    return { ...j, first, task, item: sent };
  };
  const state = (s, origin) => { const card = cardOf(board(s.events), origin); return [card.lane, card.waitingOn, card.judgedBy || null]; };
  const a = setup();
  assert.deepEqual([state(a, a.first), state(a, a.task)], [['done', null, id('vire')], ['review', 'review', null]]);
  a.say('vire', ['lead', 'wick'], 'VERDICT: ACCEPT — the rebuild. This covers the same file I ruled on earlier.', { thread: 't9', replyTo: a.item });
  assert.deepEqual(state(a, a.task), ['done', null, id('vire')]);
  // A REJECT the same way sends the card back to its owner and leaves the Done card alone.
  const c = setup();
  c.say('vire', ['lead', 'wick'], 'VERDICT: REJECT — the wordmark is still clipped.', { thread: 't9', replyTo: c.item });
  assert.deepEqual([state(c, c.task).slice(0, 2), state(c, c.first)[0]], [['doing', 'rework'], 'done']);
  // The item is stale once the owner has delivered again: its verdict does not judge the later delivery.
  const g = setup();
  g.say('wick', ['lead', 'vire'], 'DONE. deck/intro-b.md rebuilt again, with the unclipped wordmark.', { thread: 't9', replyTo: g.task, intent: 'ack' });
  g.say('vire', ['lead', 'wick'], 'VERDICT: ACCEPT — the rebuild.', { thread: 't9', replyTo: g.item });
  assert.deepEqual(state(g, g.task), ['review', 'review', null]);
  // Two cards waited when the item was sent: in doubt it judges neither, and both carry the question.
  const d = setup({ item: false });
  const other = d.say('lead', 'sable', '[task: Speaker notes] [artifact: deck/notes.md] Write them.', { thread: 't9', intent: 'request' });
  d.say('sable', ['lead', 'vire'], 'DONE. deck/notes.md written.', { thread: 't9', replyTo: other, intent: 'ack' });
  const item = d.say('starling-work', 'vire', ITEM.replace('Rebuild the deck', 'The deck'), { thread: 't9', intent: 'request', external: true });
  const said = d.say('vire', ['lead', 'wick'], 'VERDICT: ACCEPT — looks right.', { thread: 't9', replyTo: item });
  const cards = board(d.events);
  assert.deepEqual([cardOf(cards, d.task).waitingOn, cardOf(cards, other).waitingOn], ['review', 'review']);
  assert.deepEqual([cardOf(cards, d.task).unplacedVerdict?.seq, cardOf(cards, other).unplacedVerdict?.seq], [said, said]);
  // The owner of the waiting card cannot accept it this way.
  const e = setup();
  e.say('wick', 'lead', 'VERDICT: ACCEPT — fine by me.', { thread: 't9', replyTo: e.item });
  assert.deepEqual(state(e, e.task), ['review', 'review', null]);
  // The real verdict carried the file's hash on its line; the card has no head to compare it with.
  const f = setup();
  f.say('vire', ['lead', 'wick'], 'VERDICT: ACCEPT — v9b, sha256 146f764c8e4f9fe2875df86cabfa9efbd24aa844c1d167bdf9bfc7b9f945f378.', { thread: 't9', replyTo: f.item });
  assert.deepEqual(state(f, f.task), ['done', null, id('vire')]);
});

// Judge ibis, #32993, and the lead's decision in #32999: for one head, the latest verdict by a bird
// that did not work on the card decides, the same whether or not it replies to anything. Two judges
// on one head is how swarm `release` worked on 2026-12-06. Before: a REJECT after another bird's
// ACCEPT left the card "Waiting for @<the bird that had just rejected>'s verdict" and asked for a
// judge; a REJECT given before the owner reported the head was forgotten.
rule('for one head the latest verdict by a bird that did not work on the card decides', () => {
  const ACC = 'VERDICT: ACCEPT — bird/wick ccccccc\nCOUNTERFACTUAL: mutant caught.';
  const REJ = 'VERDICT: REJECT — bird/wick ccccccc: the retry sends two copies.\nCOUNTERFACTUAL: probe shows 2 sends.';
  const text = { vire: ACC, sable: REJ };
  const state = (events, task) => {
    const card = cardOf(board(events, { mergedHeads: () => 'untracked' }), task);
    return [card.lane, card.waitingOn, card.lane === 'done' ? card.judgedBy : card.awaitingId, card.head];
  };
  const done = ['done', null, id('vire'), 'ccccccc'];
  const rework = ['doing', 'rework', id('wick'), 'ccccccc'];
  // The owner reports the head, then the verdicts come, with and without a reply to the report.
  for (const [order, expected] of [[['vire', 'sable'], rework], [['sable', 'vire'], done], [['sable'], rework], [['vire'], done], [['vire', 'sable', 'vire'], done], [['sable', 'vire', 'sable'], rework]]) {
    for (const reply of [false, true]) {
      const { events, say } = journal();
      const task = say('lead', 'wick', '[task: Land it] Reply with the sha.', { thread: 'te', intent: 'request' });
      const report = say('wick', 'lead', 'READY: bird/wick is ccccccc.', { thread: 'te', replyTo: task });
      for (const who of order) say(who, ['wick', 'lead'], text[who], { thread: 'te', intent: 'ack', ...(reply ? { replyTo: report } : {}) });
      assert.deepEqual(state(events, task), expected, `reported, then ${order.join(', ')}${reply ? ' in reply to the report' : ''}`);
      if (expected === rework) assert.match(cardOf(board(events), task).next, /Changes requested by @sable/);
    }
  }
  // The verdicts come before the owner reports the head (the judges read it from the branch).
  for (const [order, expected] of [[['vire', 'sable'], rework], [['sable', 'vire'], done], [['sable'], rework], [['vire'], done]]) {
    const { events, say } = journal();
    const task = say('lead', 'wick', '[task: Land it] Reply with the sha.', { thread: 'te', intent: 'request' });
    say('wick', 'lead', 'Interim: one commit on top, suites running.', { thread: 'te', replyTo: task });
    for (const who of order) say(who, ['wick', 'lead'], text[who], { thread: 'te', intent: 'ack' });
    say('wick', 'lead', 'Final: sha to merge is bird/wick ccccccc.', { thread: 'te', replyTo: task });
    assert.deepEqual(state(events, task), expected, `${order.join(', ')}, then reported`);
    if (expected === rework) assert.match(cardOf(board(events), task).next, /Changes requested by @sable/);
  }
  // An early REJECT of an older head does not reject the head the owner then reports.
  {
    const { events, say } = journal();
    const task = say('lead', 'wick', '[task: Land it] Reply with the sha.', { thread: 'te', intent: 'request' });
    say('sable', ['wick', 'lead'], REJ, { thread: 'te', intent: 'ack' });
    say('wick', 'lead', 'Final: bird/wick is ddddddd (one fix on top of ccccccc).', { thread: 'te', replyTo: task });
    assert.deepEqual(state(events, task), ['review', 'review', id('lead'), 'ddddddd']);
  }
  // The owner's own ACCEPT after a REJECT decides nothing; the owner's next head asks for a new verdict.
  {
    const { events, say } = journal();
    const task = say('lead', 'wick', '[task: Land it] Reply with the sha.', { thread: 'te', intent: 'request' });
    say('wick', 'lead', 'READY: bird/wick is ccccccc.', { thread: 'te', replyTo: task });
    say('vire', ['wick', 'lead'], ACC, { thread: 'te', intent: 'ack' });
    say('sable', ['wick', 'lead'], REJ, { thread: 'te', intent: 'ack' });
    say('wick', 'lead', 'VERDICT: ACCEPT — bird/wick ccccccc is fine, sable misread it.', { thread: 'te' });
    assert.deepEqual(state(events, task), rework);
    say('wick', 'lead', 'READY: bird/wick is eeeeeee, the retry sends one copy.', { thread: 'te', replyTo: task });
    assert.deepEqual(state(events, task).slice(0, 2).concat(state(events, task)[3]), ['review', 'review', 'eeeeeee']);
  }
});

// Lead #32999, ibis #32993: a bird can work on a second branch of its own ("bird/dipper-r8").
// release, 2026-12-06 (#34247): judge ibis had accepted bird/pipit bbaf352 in a reply, then rejected the
// later head 0f58b30 in a message that replied to nothing and named bbaf352 on its verdict line
// ("already in bbaf352, which I accepted"). The REJECT sent the card to rework and the older
// ACCEPT, being a reply to the request, closed it again: "Accepted · waiting for the merge".
// Lead #32999: the latest verdict decides, the same whether or not it replies to anything.
rule('a later REJECT decides over an earlier ACCEPT whichever of the two was a reply', () => {
  const ACC = 'VERDICT: ACCEPT — bird/wick ccccccc\nCOUNTERFACTUAL: mutant caught.';
  const REJ = 'VERDICT: REJECT — bird/wick ddddddd (main merged in). One must-fix, already in ccccccc, which I accepted.\nCOUNTERFACTUAL: probe shows 4 commands.';
  for (const judge of ['vire', 'sable']) {
    for (const acceptTo of ['task', 'report', null]) {
      for (const rejectTo of ['task', 'report', null]) {
        for (const mergedHeads of [new Set(), () => 'untracked']) {
          const { events, say } = journal();
          const task = say('lead', 'wick', '[task: Land it] Reply with the sha.', { thread: 'te', intent: 'request' });
          const report = say('wick', ['lead', 'vire'], 'READY: bird/wick is ccccccc.', { thread: 'te', replyTo: task });
          const to = { task, report };
          say('vire', ['wick', 'lead'], ACC, { thread: 'te', ...(acceptTo ? { replyTo: to[acceptTo] } : {}) });
          say(judge, ['wick', 'lead'], REJ, { thread: 'te', intent: 'ack', ...(rejectTo ? { replyTo: to[rejectTo] } : {}) });
          const card = cardOf(board(events, { mergedHeads }), task);
          assert.deepEqual([card.lane, card.waitingOn, card.awaitingId, card.acceptedBy || null], ['doing', 'rework', id('wick'), null],
            `ACCEPT in reply to ${acceptTo}, then @${judge}'s REJECT in reply to ${rejectTo}${mergedHeads instanceof Set ? '' : ', repo without Starling merges'}`);
          assert.match(card.next, new RegExp(`Changes requested by @${judge}`));
        }
      }
    }
  }
  // The other order still ends accepted: a REJECT in a reply, then an ACCEPT that replies to nothing.
  const { events, say } = journal();
  const task = say('lead', 'wick', '[task: Land it] Reply with the sha.', { thread: 'te', intent: 'request' });
  say('wick', ['lead', 'vire'], 'READY: bird/wick is ccccccc.', { thread: 'te', replyTo: task });
  say('sable', ['wick', 'lead'], 'VERDICT: REJECT — bird/wick ccccccc: two copies.\nCOUNTERFACTUAL: probe.', { thread: 'te', intent: 'ack', replyTo: task });
  say('vire', ['wick', 'lead'], ACC, { thread: 'te', intent: 'ack' });
  assert.deepEqual([cardOf(board(events, { mergedHeads: () => 'untracked' }), task).lane, cardOf(board(events, { mergedHeads: () => 'untracked' }), task).judgedBy], ['done', id('vire')]);
});

// release, 2026-12-06 (judge ibis #35614, lead #35652): the lead asked heron (#35219) to "reply with
// where R11 stands … before you hand in a sha". heron's reply (#35329) named its branch head in a
// status list, the card went to Review at that head, and a restart would have invited a judge
// (main's utilization pass did: lark declined, "there is no head to judge").
// Naming a commit is not handing it in. The line: a message that names a commit on its author's
// own branch hands it in when it says so (READY, done, submission, for judging, … in its first line
// or in the sentence that names the commit) or when it is a reply; and never when its first line is
// headed status / progress / interim / question, when its opening or the commit's sentence says it
// is held back (WIP, not ready, do not judge, before any sha is handed in), or when the commit's
// sentence is a question.
rule('naming a commit is not handing it in: a status line, work in progress or a question opens no review', () => {
  const TASK = "[task: R11: the final card answers the goal first] New founder report on the ended card. This is now the bar for R11. Reply with where R11 stands and the before/after render before you hand in a sha.";
  // heron's #35329 as sent, to its second list item; only the branch name is the fixture bird's.
  const HERON = `R11 status, before any sha is handed in. Brief read at 66b1deb3 (hash checked).

Where it stands
- bird/wick c55245f = main 447e7c7 + acec3a9 (first cut: fallback names the goal's object and files, whole sentences of at most 140 characters, request with four questions and a good/bad example, who is asked incl. Antigravity lead, panel never cuts a line). validation/end-summary 9/9, unit 48/48 when I ran them.
- Goal ties on the summary side (your "go"): built, uncommitted. End-to-end test of the edit shape passes and four single-line mutants are caught.
- It does NOT meet the new bar. On the real bainintro record line one is "Partly verified: a standout Bain New Hire_IntroSlide.pptx, with 8 of 10 cards verified." A count, no version, no verdict. I am not handing that in.`;
  const reply = (text, intent = 'inform') => {
    const { events, say } = journal();
    const task = say('lead', 'wick', TASK, { thread: 'r11', intent: 'request' });
    say('wick', 'lead', text, { thread: 'r11', replyTo: task, intent });
    return cardOf(board(events), task);
  };
  for (const [name, text, intent] of [
    ["heron's #35329", HERON],
    ['work in progress', 'WIP, do not judge yet: bird/wick ccccccc.'],
    ['not ready', 'Not ready: bird/wick ccccccc, two tests still fail.'],
    ['a question', 'Question before I go on: bird/wick is ccccccc, should the doc go in the same commit?', 'request'],
    ['a question without the heading', 'One thing first. Should the doc go into bird/wick ccccccc as well, or into a second commit?', 'request'],
    ['so far', 'bird/wick is ccccccc so far. The doc comes next.'],
    ['held back in the opening, the commit named later', 'Not handing anything in yet.\nWhere the branch is: bird/wick ccccccc, on top of main.'],
    ['held back in the commit\'s own sentence', 'Two things. bird/wick is ccccccc now, work in progress.'],
    ['progress', 'Progress: bird/wick is ccccccc, the second half follows tonight.'],
  ]) {
    const card = reply(text, intent);
    assert.ok(card, name);
    assert.equal(card.head, undefined, `${name}: the card waits at no head`);
    // ("two tests still fail" reads as the owner's own finding, as on main: Review with no head, and no review item.)
    assert.ok(name === 'not ready' ? card.lane === 'review' : ['todo', 'doing'].includes(card.lane), `${name}: the work stays with its owner, not answered and not handed in (${card.lane})`);
    assert.equal(card.ownerId, id('wick'), name);
  }
  // A hand-in still is one: in words, or as a plain reply to "reply with the sha".
  for (const text of ['READY: bird/wick is ccccccc. Suites pass.', 'bird/wick is ccccccc.', '[R11 round 2] bird/wick ccccccc. Main 4038c47 is merged in.',
    'Done as asked: ccccccc on bird/wick. Two issues remain in the list, which is fine.', 'For judging: bird/wick ccccccc, one commit on main.']) {
    const card = reply(text);
    assert.deepEqual([card.lane, card.waitingOn, card.head], ['review', 'review', 'ccccccc'], text);
  }
  // Outside a reply: words hand in, and so does a commit sent to two birds (the judge and whoever asked).
  // A commit named to one bird with neither is information and moves nothing.
  const outside = (to, text) => {
    const { events, say } = journal();
    const task = say('lead', 'wick', '[task: Land it] Reply with the sha.', { thread: 'te', intent: 'request' });
    say('wick', to, text, { thread: 'te' });
    const card = cardOf(board(events), task);
    return [card.lane === 'review' && card.waitingOn === 'review', card.head];
  };
  assert.deepEqual(outside('tarn', 'wick, for your merge: bird/wick ccccccc touches two places you also edit.'), [false, undefined]);
  assert.deepEqual(outside('lead', 'Judge ACCEPT #33830 for both unit lines with the flags kept (bird/wick ccccccc; runbooks now at a9a0213).'), [false, undefined]);
  assert.deepEqual(outside('lead', 'For judging: bird/wick ccccccc, one commit on main.'), [true, 'ccccccc']);
  // The word is in the first line only; the sentence that names the commit has none (ibis #38111: this mutant passed).
  assert.deepEqual(outside('lead', 'READY, round 2.\nThe branch after main came in: bird/wick ccccccc, suites 12/12.'), [true, 'ccccccc']);
  assert.deepEqual(outside('lead', 'Round 2.\nThe branch after main came in: bird/wick ccccccc, suites 12/12.'), [false, undefined]);
  // lark's #35896 as sent (to its judge and the lead, no reply): "R10 built: bird/lark 72791b1. …".
  assert.deepEqual(outside(['vire', 'lead'], 'R10: bird/wick ccccccc. It is bf8b921, a merge of main 7a07921 and one fix.'), [true, 'ccccccc']);
  assert.deepEqual(outside('lead', 'R10 built: bird/wick ccccccc. It is bf8b921, a merge of main 7a07921 and one fix.'), [true, 'ccccccc']);
  assert.deepEqual(outside(['vire', 'lead'], 'Status: bird/wick ccccccc, not for judging.'), [false, undefined]);
  // After a hand-in, a status line that names a later commit hands nothing in: the card keeps its head.
  const { events, say } = journal();
  const task = say('lead', 'wick', '[task: Land it] Reply with the sha.', { thread: 'te', intent: 'request' });
  say('wick', 'lead', 'READY: bird/wick is ccccccc.', { thread: 'te', replyTo: task });
  say('wick', 'lead', 'Status: bird/wick is ddddddd, not ready, one test still fails.', { thread: 'te', replyTo: task });
  assert.deepEqual([cardOf(board(events), task).lane, cardOf(board(events), task).head], ['review', 'ccccccc']);
});

// swarmblog, 2026-12-06 (restart simulation at 22:22Z, with main 7a07921 merged in): main's utilization
// pass nudged muse to resume its Doing card (#34619: 'Resume active slice "Writer companion
// synthesis" (#companion-v2-synthesis)'). The nudge opened a card of its own, muse's CANDIDATE reply
// (#34634) put that card in Review, the verdicts went to the real card, and a restart would have
// invited a judge for work two outside judges had accepted. Like the judge item (main, #34343), a
// nudge to resume is not a task with a card of its own: its card is the one it names.
rule("Starling's nudge to resume a Doing card opens no card of its own; the reply lands on the card it names", () => {
  const { events, say } = journal();
  const task = say('lead', 'wick', '[task: Writer companion synthesis] [artifact: docs/blog/agentic-swarms.md] Rewrite it to the brief and post a CANDIDATE.', { thread: 'companion', intent: 'request' });
  say('lead', 'tarn', '[task: Teaser for the companion] Write the teaser and post a CANDIDATE.', { thread: 'companion', intent: 'request' });
  const before = JSON.stringify({ ...cardOf(board(events), task), replay: undefined });
  const nudge = say('starling-work', 'wick', `[starling-work:5ff7391b-9b07-4f9a-97ea-a5c2cd2dc178] Backlog assignment
Requested by @lead in swarm starling-edit.
Resume active slice "Writer companion synthesis" (#companion): you own this Doing card and are currently idle.
Task: Rewrite it to the brief and post a CANDIDATE.
Finish the work and post CANDIDATE: <summary> [artifact: agentic-swarms.md] on #companion, or post OPEN HELP REQUEST: / HANDOFF: if blocked.
Keep the work within the request's file ownership and acceptance checks.`, { thread: 'companion', intent: 'request', external: true });
  const onThread = () => board(events).filter(card => card.thread === 'companion' && card.lane !== 'cancelled' && card.ownerId === id('wick'));
  assert.deepEqual(onThread().map(card => card.id.split('.')[0]), [`post-${task}`], 'the nudge is no card');
  // It changes nothing on the card it joins, and it joins its recipient's card, not another bird's on that thread.
  const face = card => JSON.stringify({ ...card, replay: undefined });
  assert.equal(face(cardOf(board(events), task)), before);
  assert.equal(board(events).filter(card => card.thread === 'companion' && card.lane !== 'cancelled').length, 2);
  say('wick', 'lead', 'READY: companion essay rewritten to the brief, bird/wick is ccccccc.', { thread: 'companion', replyTo: nudge, intent: 'ack' });
  assert.deepEqual(onThread().map(card => [card.id.split('.')[0], card.lane, card.waitingOn, card.head]), [[`post-${task}`, 'review', 'review', 'ccccccc']], 'the delivery is on the card the nudge names');
  say('vire', ['wick', 'lead'], 'VERDICT: ACCEPT — bird/wick ccccccc (revision 2)\nCOUNTERFACTUAL: the old sentence fails the check.', { thread: 'companion' });
  // A card of the same bird on that thread that is Done is not the card a nudge names (ibis #38111: this
  // mutant passed). With a Done card and an open one, the nudge is about the open one.
  {
    const { events, say } = journal();
    const first = say('lead', 'wick', '[task: Companion, part one] Write part one and reply with the sha.', { thread: 'companion', intent: 'request' });
    say('wick', 'lead', 'READY: part one, bird/wick is aaaaaaa.', { thread: 'companion', replyTo: first });
    say('vire', ['wick', 'lead'], 'VERDICT: ACCEPT — bird/wick aaaaaaa\nCOUNTERFACTUAL: reverted, the check fails.', { thread: 'companion' });
    const second = say('lead', 'wick', '[task: Companion, part two] Write part two and reply with the sha.', { thread: 'companion', intent: 'request' });
    const merged = new Set(['aaaaaaa']);
    assert.equal(cardOf(board(events, { mergedHeads: merged }), first).lane, 'done');
    const nudge = say('starling-work', 'wick', `[starling-work:5ff7391b-9b07-4f9a-97ea-a5c2cd2dc179] Backlog assignment
Requested by @lead in swarm starling-edit.
Resume active slice "Companion, part two" (#companion): you own this Doing card and are currently idle.
Task: Write part two and reply with the sha.`, { thread: 'companion', intent: 'request', external: true });
    say('wick', 'lead', 'READY: part two, bird/wick is bbbbbbb.', { thread: 'companion', replyTo: nudge, intent: 'ack' });
    const cards = board(events, { mergedHeads: merged });
    assert.deepEqual([cardOf(cards, second).lane, cardOf(cards, second).head], ['review', 'bbbbbbb'], 'the reply to the nudge is the open card\'s delivery');
    assert.deepEqual([cardOf(cards, first).lane, cardOf(cards, first).head], ['done', 'aaaaaaa'], 'the Done card is left alone');
  }
  assert.deepEqual(board(events).filter(card => card.lane === 'review').map(card => card.id.split('.')[0]), [], 'nothing waits for a judge');
  assert.deepEqual([cardOf(board(events), task).lane, cardOf(board(events), task).judgedBy], ['done', id('vire')]);
});

// swarmblog, 2026-12-06 (ibis #38111, point 2; my trace on f153ea8): lozi's CANDIDATE #36753 went to its
// lead. The lead gave nano a judge task (#36822), main's utilization pass gave muse a judge item
// (#36910); neither has a card. Both answered with an ACCEPT (#36935, #37000) and both verdicts were
// placed on lozi's card, the one card waiting on that thread. The card turned them away: its hand-in
// had gone to the lead, so only the lead could judge it, unless the verdict named a commit. An essay
// has no commit. A restart would have invited a third judge.
rule('a verdict that answers a judge request no card owns counts on the one waiting card of its thread, also when the hand-in went to the lead', () => {
  const shape = () => {
    const { events, say } = journal();
    const task = say('lead', 'wick', '[task: Synthesize the short essay] [phase: prove] Synthesize docs/blog/short-essay.md (at most 1,000 words) from the three accepted drafts.', { thread: 'distill', intent: 'request' });
    say('wick', 'lead', 'CANDIDATE: the short essay is in docs/blog/short-essay.md, 960 words, all three checks exit 0.\n\nsha256\n- docs/blog/short-essay.md 80a9d7de43fbaeb79bb5df179e81a61401d3a5ad786d6d3f715c24ebbe38fbaf', { thread: 'distill', replyTo: task, intent: 'ack' });
    // The lead's first judge request names the file by its full path: it gets a card of its own, with no owner (as on main).
    // The path must stay a full one (with a relative path the request seats its judge on the card and the REJECT case
    // below fails, as on main ac73973), and must not be under a home folder (validation/home-paths).
    say('lead', 'vire', '[phase: judge] INDEPENDENT JUDGE REVIEW (AMS Generator-Evaluator Separation + Counterfactual Check)\n[artifact: /srv/starling/docs/blog/short-essay.md]\n[artifact-sha256: 80a9d7de43fbaeb79bb5df179e81a61401d3a5ad786d6d3f715c24ebbe38fbaf]\nDecisive & Counterfactual Check: node check-1000w.mjs\nYou are an independent outside Judge (zero overlap with #distill contributors).', { thread: 'distill', intent: 'request' });
    const gate = say('lead', 'vire', `[task: Outside judge + counterfactual on the short essay] [phase: judge] INDEPENDENT OUTSIDE JUDGE GATE on docs/blog/short-essay.md (sha256 80a9d7de…, synthesized by @wick in #${task + 1}; you have zero authorship on this synthesis). Read it cold and verify every claim.`, { thread: 'distill', intent: 'request' });
    const item = say('starling-work', 'sable', `[starling-work:c662e213-c6ef-4390-a9c5-1b88d2f47e81] Backlog assignment
Requested by @wick in swarm starling-edit.
[phase: judge] INDEPENDENT JUDGE REVIEW (AMS Generator-Evaluator Separation) for "Synthesize the short essay" (#distill).
You have zero contributor overlap with this card. Read the artifact/diff cold, rerun the decisive check PLUS at least 1 counterfactual mutation/edge check, and post VERDICT: ACCEPT or VERDICT: REJECT + COUNTERFACTUAL: on #distill.`, { thread: 'distill', intent: 'request', external: true });
    return { events, say, task, gate, item };
  };
  const state = (events, task) => { const card = cardOf(board(events), task); return [card.lane, card.waitingOn, card.judgedBy]; };
  // The lead's judge answers the lead's judge task.
  let s = shape();
  assert.deepEqual(state(s.events, s.task), ['review', 'review', null]);
  s.say('vire', ['wick', 'lead'], 'VERDICT: ACCEPT — docs/blog/short-essay.md at sha256 f565d54739401a654b6355715bdb3edc3b78abe50009deedb6f8be81ab236f95, which is what is on disk now. This is not the hash in your request: 80a9d7de… was replaced during my review.\nCOUNTERFACTUAL: I changed "four times" to "twice" in a scratch copy and the check failed.', { thread: 'distill', replyTo: s.gate, intent: 'ack' });
  assert.deepEqual(state(s.events, s.task), ['done', null, id('vire')], "the lead's judge decides the card");
  // The judge main's pass asked answers main's item.
  s = shape();
  s.say('sable', ['wick', 'lead'], 'VERDICT: ACCEPT — the short essay says nothing the data does not support. Judged at docs/blog/short-essay.md sha256 f565d547…36f95.\nCOUNTERFACTUAL (six planted changes on scratch copies): all six caught.', { thread: 'distill', replyTo: s.item, intent: 'ack' });
  assert.deepEqual(state(s.events, s.task), ['done', null, id('sable')], "the judge main's pass asked decides the card");
  // A REJECT given that way sends the card back to its owner.
  s = shape();
  s.say('vire', ['wick', 'lead'], 'VERDICT: REJECT — one sentence says more than the data.\nCOUNTERFACTUAL: with the sentence fixed the check passes.', { thread: 'distill', replyTo: s.gate, intent: 'ack' });
  assert.deepEqual(state(s.events, s.task).slice(0, 2), ['doing', 'rework']);
  // Not from a bird nobody asked: a verdict that answers nothing is no judge request's answer.
  s = shape();
  s.say('tarn', ['wick', 'lead'], 'VERDICT: ACCEPT — reads fine to me.\nCOUNTERFACTUAL: none run.', { thread: 'distill' });
  assert.deepEqual(state(s.events, s.task), ['review', 'review', null], 'the hand-in went to the lead: a bird nobody asked does not decide it');
});

// swarmblog, 2026-12-06 (lead #38199): the lead fanned an explore round out to three writers. rafa's
// #37614 and vero's #37604 came back as CANDIDATEs, and the review queue would have invited a judge
// for each. A proposal waits for the lead's choice; the chosen one is reviewed once built and handed in.
// A live swarm, 2026-12-06 23:58Z (lead #39441): the owner's hand-in #38153 opened with "RESUBMIT 3:
// bird/<the work's branch> @ a6ee3f1" and said further down where the mutants and the runbook live,
// "bird/<owner> @ 682c388". The board took the second for the card's head, the judge's ACCEPT of a6ee3f1
// settled the card, and the queue asked the lead to merge 682c388, which nobody had judged.
rule("a hand-in's head is the one its first line opens with, not a later mention of the owner's bird branch", () => {
  const start = () => {
    const { events, say } = journal();
    const task = say('lead', 'wick', '[task: Shadow scorer] Close the two required items and resubmit to the judge.', { thread: 'scorer', intent: 'request' });
    return { events, say, task };
  };
  const head = (events, task) => { const card = cardOf(board(events), task); return [card.lane, card.head ?? null, card.headBranch ?? null]; };
  {
    const { events, say, task } = start();
    // As the real hand-in: one paragraph, the owner's own branch at its end.
    const handIn = say('wick', ['vire', 'lead'], 'RESUBMIT 3: bird/shadow-scorer @ a6ee3f1 (ea30e2f + one commit: 6 files, +262/-47). It closes the two items and changes no scoring. On the merge: strategy_stages 46 pass. Mutants and runbook: bird/wick @ 682c388.', { thread: 'scorer', replyTo: task });
    assert.deepEqual(head(events, task), ['review', 'a6ee3f1', 'shadow-scorer']);
    say('vire', ['wick', 'lead'], 'VERDICT: ACCEPT — bird/shadow-scorer @ a6ee3f1. Both required items are closed.', { thread: 'scorer', replyTo: handIn });
    assert.deepEqual(head(events, task), ['done', 'a6ee3f1', 'shadow-scorer']);
  }
  // The note to the lead that followed the real hand-in (#38154) is the message the card took 682c388 from:
  // its first line names the handed-in head in its second sentence, its third paragraph the runbook's place.
  {
    const { events, say, task } = start();
    const handIn = say('wick', ['vire', 'lead'], 'RESUBMIT 3: bird/shadow-scorer @ a6ee3f1 (ea30e2f + one commit). It closes the two items.\n\nMutants and runbook: bird/wick @ 682c388.', { thread: 'scorer', replyTo: task });
    say('wick', 'lead', 'Reply to your note. Both remaining required items are closed on bird/shadow-scorer @ a6ee3f1 and resubmitted to the judge just now (details in that message). Hold the deploy for its verdict.\n\nNo problem alert at deploy either.\n\nDEPLOY_RUNBOOK.md (bird/wick @ 682c388) matches the final commit: I compared each md5 in it with the file at a6ee3f1.', { thread: 'scorer' });
    assert.deepEqual(head(events, task), ['review', 'a6ee3f1', 'shadow-scorer']);
    say('vire', ['wick', 'lead'], 'VERDICT: ACCEPT — bird/shadow-scorer @ a6ee3f1. Both required items are closed.', { thread: 'scorer', replyTo: handIn });
    assert.deepEqual(head(events, task), ['done', 'a6ee3f1', 'shadow-scorer']);
  }
  // As before when the first line opens with the owner's own branch: the other branch is a mention.
  {
    const { events, say, task } = start();
    say('wick', ['vire', 'lead'], 'For judging: bird/wick 682c388. The experiments it was cut from are on bird/shadow-scorer @ a6ee3f1.', { thread: 'scorer', replyTo: task });
    assert.deepEqual(head(events, task), ['review', '682c388', 'wick']);
  }
  // The line goes on to name the owner's own branch: that one is the head.
  {
    const { events, say, task } = start();
    say('wick', ['vire', 'lead'], 'Done: merged bird/shadow-scorer a6ee3f1 into bird/wick 682c388, all stages pass.', { thread: 'scorer', replyTo: task });
    assert.deepEqual(head(events, task), ['review', '682c388', 'wick']);
  }
  // A branch of one word is some bird's own branch, also a bird that is not in the swarm any more: never the
  // head of whoever writes about it. Found by building every card of every swarm with this change: osprey's
  // readiness card took f42948a from "bird/kite" and went from Done back to Review; two judge requests of
  // the ended swarm edit, whose birds the snapshot no longer lists, lost their cards.
  {
    const { events, say, task } = start();
    say('wick', ['vire', 'lead'], 'Verified: bird/kite f42948a starts on a fresh clone.\n\nNothing of mine changed.', { thread: 'scorer', replyTo: task });
    assert.equal(head(events, task)[1], null);
  }
  // Nor a second branch of a bird known only from the journal ("bird/kite-r2", kite wrote earlier and has left).
  {
    const { events, say, task } = start();
    say('kite', 'lead', 'kite: leaving, my work is on bird/kite-r2.', { thread: 'scorer' });
    say('wick', ['vire', 'lead'], 'Verified: bird/kite-r2 f42948a starts on a fresh clone.\n\nNothing of mine changed.', { thread: 'scorer', replyTo: task });
    assert.equal(head(events, task)[1], null);
  }
  // Never a branch named after another bird of the swarm: that is the other bird's work.
  {
    const { events, say, task } = start();
    say('wick', ['vire', 'lead'], 'Ready: bird/tarn 1234567 is what I built on.\n\nMine is bird/wick 7654321.', { thread: 'scorer', replyTo: task });
    assert.deepEqual(head(events, task), ['review', '7654321', 'wick']);
  }
  // Only where the line hands it in: a branch the first line merely talks about is not the head.
  {
    const { events, say, task } = start();
    say('wick', ['vire', 'lead'], 'I looked at bird/shadow-scorer @ a6ee3f1 again and took two fixes from it.\n\nFor judging: bird/wick 682c388.', { thread: 'scorer', replyTo: task });
    assert.deepEqual(head(events, task), ['review', '682c388', 'wick']);
  }
  {
    const { events, say, task } = start();
    say('wick', ['vire', 'lead'], 'Not ready: bird/shadow-scorer @ a6ee3f1 still fails one stage.\n\nThe last judged head is bird/wick 682c388.', { thread: 'scorer', replyTo: task });
    assert.notEqual(head(events, task)[1], 'a6ee3f1');
  }
  // Only in the sentence the message opens with. The same swarm, #39457, found by the read-only simulation of
  // this very change: the judge's note "For the record … I have NOT accepted 682c388 on bird/<owner>. My verdicts
  // cover bird/<the work's branch> only: … delta 356071d (ACCEPT …) …" is one long line, and the first
  // version of this rule read it as the judge handing in 356071d on a card of its own.
  {
    const { events, say } = journal();
    const note = say('lead', 'vire', '[task: Notice names the wrong head: do not merge 682c388 on it] A correction to a message Starling sent, not a task for you.', { thread: 'scorer', intent: 'request' });
    say('vire', 'lead', 'For the record on that notice: I have NOT accepted 682c388 on bird/wick. My verdicts are final and cover the scorer branch only, done and verified: bird/shadow-scorer @ 356071d (ACCEPT) and a6ee3f1 before it. Do not run the merge for bird/wick 682c388.', { thread: 'scorer', replyTo: note });
    // (R12: a [task: Notice …] that asks for nothing opens no card, so there is none to read; no card
    // anywhere holds that head.)
    assert.equal(cardOf(board(events), note)?.head ?? null, null);
    assert.ok(!board(events).some(card => card.head === '356071d'));
  }
  // Only in the first line, also when that line hands in and names no head: the scorer's branch on the second
  // line is a mention like any other, and the owner's own branch is the head as before.
  {
    const { events, say, task } = start();
    say('wick', ['vire', 'lead'], 'Done, both items are closed, for judging.\nThe scorer: bird/shadow-scorer @ a6ee3f1. Runbook: bird/wick @ 682c388.', { thread: 'scorer', replyTo: task });
    assert.deepEqual(head(events, task), ['review', '682c388', 'wick']);
  }
  // And only in the first line.
  {
    const { events, say, task } = start();
    say('wick', ['vire', 'lead'], 'Two notes on the scorer.\n\nReady: bird/shadow-scorer @ a6ee3f1.', { thread: 'scorer', replyTo: task });
    assert.equal(head(events, task)[1], null);
  }
});

// osprey's judging of a92268a (#38946) and the lead's answer (#38967).
// A live swarm, 2026-12-07 00:38:02Z (#39788): the queue told the lead "@<judge> accepted @<owner>'s head …,
// merge it". The judge had accepted the card's first round the day before (#27709, a reply to the task),
// had sent the next round back (REJECT #38582), and the resubmission (#39107) was still with it.
rule('an ACCEPT of an earlier round does not accept a head handed in after it', () => {
  const { events, say } = journal();
  const task = say('lead', 'wick', '[task: Executor] Build the order path.', { thread: 'exec', intent: 'request' });
  say('wick', ['vire', 'lead'], 'Done: bird/wick aaaaaaa, for judging.', { thread: 'exec', replyTo: task });
  say('vire', ['wick', 'lead'], 'VERDICT: ACCEPT — bird/wick aaaaaaa.', { thread: 'exec', replyTo: task });
  const at = () => { const card = cardOf(board(events), task); return [card.lane, card.waitingOn ?? null, card.head ?? null, String(card.judgedBy || '').split('/').pop() || null]; };
  assert.deepEqual(at(), ['done', null, 'aaaaaaa', 'vire']);
  const second = say('wick', 'vire', 'SUBMIT: the reviewed order path, bird/wick bbbbbbb, for judging.', { thread: 'exec', intent: 'request', replyTo: task });
  assert.deepEqual(at(), ['review', 'review', 'bbbbbbb', null]);
  const reject = say('vire', 'wick', 'VERDICT: REJECT — bird/wick bbbbbbb, for one defect on the default path.', { thread: 'exec', replyTo: second });
  assert.deepEqual(at().slice(0, 3), ['doing', 'rework', 'bbbbbbb']);
  const third = say('wick', 'vire', 'RESUBMIT after the REJECT: bird/wick ccccccc, for judging. The defect is fixed.', { thread: 'exec', intent: 'request', replyTo: reject });
  assert.deepEqual(at(), ['review', 'review', 'ccccccc', null]);
  // The judge's own later ACCEPT still decides.
  const accept = say('vire', 'wick', 'VERDICT: ACCEPT — bird/wick ccccccc.', { thread: 'exec', replyTo: third });
  assert.deepEqual(at(), ['done', null, 'ccccccc', 'vire']);
  // Work with no head has nothing to tell one round from the next: as before, the accept it got stands when
  // the owner writes about it again.
  {
    const { events, say } = journal();
    const note = say('lead', 'wick', '[task: Note] Write the note.', { thread: 'note', intent: 'request' });
    say('wick', ['vire', 'lead'], 'Done: the note is written. [artifact: /srv/starling/docs/note.md]', { thread: 'note', replyTo: note });
    const ok = say('vire', ['wick', 'lead'], 'VERDICT: ACCEPT — the note says what was asked.', { thread: 'note', replyTo: note });
    say('wick', ['vire', 'lead'], 'Done: one typo fixed in the note. [artifact: /srv/starling/docs/note.md]', { thread: 'note', replyTo: ok });
    assert.equal(cardOf(board(events), note).lane, 'done');
  }
  // As it went live: the task's own answers hold only the first ACCEPT, because the later verdicts reached the
  // card another way (here: by the head they name, on the judge's thread). The judge accepts the resubmission;
  // the owner then tells the lead, naming the accepted head and, further down, its own branch with the report.
  // The card stays accepted at the head the judge named (#40827, #40913; the queue asked for the merge of the
  // report's head, #41223).
  {
    const { events, say } = journal();
    const first = say('lead', 'wick', '[task: Executor] Build the order path.', { thread: 'exec', intent: 'request' });
    say('wick', ['vire', 'lead'], 'Done: bird/wick aaaaaaa, for judging.', { thread: 'exec', replyTo: first });
    say('vire', ['wick', 'lead'], 'VERDICT: ACCEPT — bird/wick aaaaaaa.', { thread: 'exec', replyTo: first });
    const state = () => { const card = cardOf(board(events), first); return [card.lane, card.waitingOn ?? null, card.head ?? null, String(card.judgedBy || '').split('/').pop() || null, card.replay?.acceptedHeads ?? null]; };
    say('wick', ['vire', 'lead'], 'SUBMIT for judging: the reviewed order path. Code: bird/order-fastpath bbbbbbb (two commits). Report: bird/wick 1111111.', { thread: 'exec', intent: 'request', replyTo: first });
    assert.deepEqual(state().slice(0, 4), ['review', 'review', 'bbbbbbb', null]);
    say('vire', ['wick', 'lead'], 'VERDICT: REJECT — bird/order-fastpath @ bbbbbbb, for one defect on the default path.', { thread: 'judge' });
    assert.deepEqual(state().slice(0, 3), ['doing', 'rework', 'bbbbbbb']);
    say('wick', ['vire', 'lead'], 'RESUBMIT after the REJECT: the order path. Code: bird/order-fastpath ccccccc. Report: bird/wick 2222222.', { thread: 'exec', intent: 'request', replyTo: first });
    assert.deepEqual(state().slice(0, 4), ['review', 'review', 'ccccccc', null]);
    say('vire', ['wick', 'lead'], 'VERDICT: ACCEPT — bird/order-fastpath @ ccccccc, for merge with the flag off.', { thread: 'judge' });
    assert.deepEqual(state(), ['done', null, 'ccccccc', 'vire', ['ccccccc']]);
    say('wick', 'lead', 'Fast path: judge ACCEPT on bird/order-fastpath ccccccc (merge with the flag off). I am not touching ccccccc. Report correction 2 is done on bird/wick 3333333.', { thread: 'exec', replyTo: first });
    assert.deepEqual(state(), ['done', null, 'ccccccc', 'vire', ['ccccccc']]);
  }
  // The owner telling others what was accepted names the same head again: no new round (release #35602, #33769,
  // found by building every card of every swarm with the first version of this rule).
  say('wick', ['tarn', 'lead'], 'bird/wick ccccccc is accepted by vire: done, the defect is fixed. It is not on main.', { thread: 'exec', replyTo: accept });
  assert.deepEqual(at(), ['done', null, 'ccccccc', 'vire']);
});

rule('an explore round ends on its card when a judge is asked for the proposal, or when the asker has answered and a new head comes for judging', () => {
  const explore = say => say('lead', 'wick', '[task: Opening of the essay] [phase: explore] Try an opening your own way and come back with a CANDIDATE.', { thread: 'opening', intent: 'request' });
  const propose = (say, task) => say('wick', 'lead', 'CANDIDATE: bird/wick aaaaaaa, the opening starts on the wire.', { thread: 'opening', replyTo: task, intent: 'ack' });
  // The lead asks a judge for the proposal: it is a review from then on, on the card and in its text.
  {
    const { events, say } = journal();
    const task = explore(say);
    propose(say, task);
    assert.equal(cardOf(board(events), task).proposal, true);
    const asks = say('lead', 'vire', '[phase: judge] [task: Judge the opening] Judge bird/wick aaaaaaa against the brief.', { thread: 'opening-judge', intent: 'request' });
    let card = cardOf(board(events), task);
    assert.deepEqual([card.lane, card.waitingOn, Boolean(card.proposal), card.next], ['review', 'review', false, "Waiting for @vire's verdict"]);
    say('vire', 'lead', 'VERDICT: REJECT — bird/wick aaaaaaa: the first paragraph explains before it shows.', { thread: 'opening-judge', replyTo: asks });
    say('wick', 'vire', 'For judging: bird/wick bbbbbbb, the first paragraph shows first.', { thread: 'opening', replyTo: task });
    card = cardOf(board(events), task);
    assert.deepEqual([card.lane, card.waitingOn, card.head, Boolean(card.proposal)], ['review', 'review', 'bbbbbbb', false], 'the rework goes to the judge, not back to a choice');
    say('vire', 'lead', 'VERDICT: ACCEPT — bird/wick bbbbbbb.', { thread: 'opening-judge', replyTo: asks });
    card = cardOf(board(events), task);
    assert.deepEqual([card.lane, Boolean(card.proposal)], ['done', false], 'a judged card is no proposal');
  }
  // The asker's own verdict on a proposal settles it: a judged card is no proposal either.
  {
    const { events, say } = journal();
    const task = explore(say);
    const first = propose(say, task);
    say('lead', 'wick', 'VERDICT: ACCEPT — bird/wick aaaaaaa. This is the opening.', { thread: 'opening', replyTo: first });
    const card = cardOf(board(events), task);
    assert.deepEqual([card.lane, Boolean(card.proposal)], ['done', false]);
  }
  // The asker answers in plain words and the bird hands in a new head for judging: built work, reviewed.
  {
    const { events, say } = journal();
    const task = explore(say);
    const first = propose(say, task);
    say('lead', 'wick', 'This one. Tighten the last sentence and hand it in.', { thread: 'opening', replyTo: first });
    say('wick', 'lead', 'For judging: bird/wick bbbbbbb, the last sentence is tightened.', { thread: 'opening', replyTo: task });
    const card = cardOf(board(events), task);
    assert.deepEqual([card.lane, card.waitingOn, card.head, Boolean(card.proposal)], ['review', 'review', 'bbbbbbb', false]);
    assert.doesNotMatch(card.next, /Proposal/);
    // The round is over on this card: what follows is reviewed too.
    say('wick', 'lead', 'CANDIDATE: bird/wick ccccccc, one typo fixed.', { thread: 'opening', replyTo: task });
    assert.deepEqual([cardOf(board(events), task).head, Boolean(cardOf(board(events), task).proposal)], ['ccccccc', false]);
  }
  // Or as a reply to something else the owner wrote on that thread (ibis #39682: the guard that refused it had no case, and no reason).
  {
    const { events, say } = journal();
    const task = explore(say);
    propose(say, task);
    const question = say('wick', 'lead', 'A question next to it: is 700 words still the limit?', { thread: 'opening' });
    say('lead', 'wick', 'Yes, 700. And take the proposal you sent: tighten the last sentence and hand it in.', { thread: 'opening', replyTo: question });
    say('wick', 'lead', 'Tightened; bird/wick bbbbbbb is ready for review.', { thread: 'opening', replyTo: task });
    assert.equal(Boolean(cardOf(board(events), task).proposal), false);
  }
  // The answer may come on the thread with no reply-to.
  {
    const { events, say } = journal();
    const task = explore(say);
    propose(say, task);
    say('lead', 'wick', 'This one. Tighten the last sentence and hand it in.', { thread: 'opening' });
    say('wick', 'lead', 'Tightened; bird/wick bbbbbbb is ready for review.', { thread: 'opening', replyTo: task });
    assert.equal(Boolean(cardOf(board(events), task).proposal), false);
  }
  // Each of the three conditions is needed. No answer from the asker: still a proposal.
  {
    const { events, say } = journal();
    const task = explore(say);
    propose(say, task);
    say('wick', 'lead', 'For judging: bird/wick bbbbbbb, a second try.', { thread: 'opening', replyTo: task });
    assert.equal(cardOf(board(events), task).proposal, true, 'the asker has not answered');
  }
  // An answer from a bird that did not ask is not the asker's.
  {
    const { events, say } = journal();
    const task = explore(say);
    const first = propose(say, task);
    say('tarn', 'wick', 'I like this one.', { thread: 'opening', replyTo: first });
    say('wick', 'lead', 'For judging: bird/wick bbbbbbb, a second try.', { thread: 'opening', replyTo: task });
    assert.equal(cardOf(board(events), task).proposal, true, 'a peer is not the asker');
  }
  // The asker's words to another bird about the proposal are no answer to its owner.
  {
    const { events, say } = journal();
    const task = explore(say);
    const first = propose(say, task);
    say('lead', 'tarn', 'tarn, read this one next to yours.', { thread: 'opening', replyTo: first });
    say('wick', 'lead', 'For judging: bird/wick bbbbbbb, a second try.', { thread: 'opening', replyTo: task });
    assert.equal(cardOf(board(events), task).proposal, true, 'the asker wrote to another bird');
  }
  // The words that ask for a judge count in the first line or on the line that names the head, not elsewhere.
  {
    const { events, say } = journal();
    const task = explore(say);
    const first = propose(say, task);
    say('lead', 'wick', 'This one. Tighten the last sentence and hand it in.', { thread: 'opening', replyTo: first });
    say('wick', 'lead', 'CANDIDATE: bird/wick bbbbbbb, a variant with a shorter ending.\n\nThe first one was sent for review of its opening only.', { thread: 'opening', replyTo: task });
    assert.equal(cardOf(board(events), task).proposal, true, 'the words are about something else');
    say('lead', 'wick', 'The shorter ending, then.', { thread: 'opening', replyTo: first });
    say('wick', 'lead', 'The ending is shorter now.\n\nbird/wick ccccccc is ready for review.', { thread: 'opening', replyTo: task });
    assert.deepEqual([cardOf(board(events), task).head, Boolean(cardOf(board(events), task).proposal)], ['ccccccc', false], 'on the line that names the head');
  }
  // In the first line, with the head named further down.
  {
    const { events, say } = journal();
    const task = explore(say);
    const first = propose(say, task);
    say('lead', 'wick', 'This one. Tighten the last sentence and hand it in.', { thread: 'opening', replyTo: first });
    say('wick', 'lead', 'For judging: the opening, with the last sentence tightened.\n\nThe head is bird/wick ddddddd.', { thread: 'opening', replyTo: task });
    assert.deepEqual([cardOf(board(events), task).head, Boolean(cardOf(board(events), task).proposal)], ['ddddddd', false], 'in the first line');
  }
  // The same head again: nothing new was built.
  {
    const { events, say } = journal();
    const task = explore(say);
    const first = propose(say, task);
    say('lead', 'wick', 'Noted, I am still reading the other two.', { thread: 'opening', replyTo: first });
    say('wick', 'lead', 'For judging: bird/wick aaaaaaa, as before.', { thread: 'opening', replyTo: task });
    assert.equal(cardOf(board(events), task).proposal, true, 'no new head');
  }
  // A second candidate that does not ask for a judge is another proposal (the one real case, #5447 and #5565).
  {
    const { events, say } = journal();
    const task = explore(say);
    const first = propose(say, task);
    say('lead', 'wick', 'The tiers are 100 to 1,000 and 10,000 to 50,000.', { thread: 'opening', replyTo: first });
    say('wick', 'lead', 'CANDIDATE: bird/wick bbbbbbb, a second variant with the tiers.', { thread: 'opening', replyTo: task, intent: 'inform' });
    assert.equal(cardOf(board(events), task).proposal, true, 'no words that ask for a judge');
  }
});

rule('what comes back in an explore round is a proposal: it waits for the choice of whoever asked, not for a verdict', () => {
  const { events, say } = journal();
  const two = say('lead', 'wick', '[task: Anti-boredom rewrite 2: pure PG narrative momentum (~750w)] [phase: explore] DECOUPLED REWRITE (do NOT read rewrite/1-* or rewrite/3-*). Read work/blog/rewrite/BRIEF.md first! Write a fresh 650-800 word piece in work/blog/rewrite/2-pg-essay.md.', { thread: 'rewrite-2', intent: 'request' });
  const three = say('lead', 'tarn', '[task: Anti-boredom rewrite 3: visceral story-first field note (~750w)] [phase: explore] DECOUPLED REWRITE (do NOT read rewrite/1-* or rewrite/2-*). Read work/blog/rewrite/BRIEF.md first! Write a fresh 650-820 word story-first field note in work/blog/rewrite/3-story-first.md.', { thread: 'rewrite-3', intent: 'request' });
  say('tarn', 'lead', 'CANDIDATE: work/blog/rewrite/3-story-first.md. BRIEF.md read first; rewrite/1-* and rewrite/2-* not opened.\n\nWord count: 785 whitespace tokens, 777 prose words by check-1000w.mjs. Inside 650-820.', { thread: 'rewrite-3', replyTo: three, intent: 'ack' });
  say('wick', 'lead', 'CANDIDATE: work/blog/rewrite/2-pg-essay.md\n\nWord count: 675 whitespace tokens, 672 prose words (check-1000w.mjs). sha256 3f6d5dc05ee454d37758afce8ccf2b7abaeafed1705c0b18a544764b7cc610e1.', { thread: 'rewrite-2', replyTo: two, intent: 'ack' });
  for (const origin of [two, three]) {
    const card = cardOf(board(events), origin);
    assert.deepEqual([card.lane, card.waitingOn, card.proposal], ['review', 'review', true], `#${origin} is a proposal`);
    assert.equal(card.next, "Proposal · waiting for @lead's choice", 'the card says what it waits for');
  }
  // Chosen, built in a prove round and handed in: that delivery is one to review.
  const build = say('lead', 'wick', '[phase: prove] Rewrite 2 is the one. Build it into docs/blog/short-essay.md and post a CANDIDATE.', { thread: 'rewrite-2', replyTo: two + 3, intent: 'request' });
  say('wick', 'lead', 'CANDIDATE: docs/blog/short-essay.md is rewrite 2, built and checked: 672 words, links resolve.', { thread: 'rewrite-2', replyTo: build, intent: 'ack' });
  const cards = board(events);
  const built = cards.filter(card => card.thread === 'rewrite-2' && card.lane === 'review');
  assert.deepEqual(built.map(card => [card.waitingOn, Boolean(card.proposal)]), [['review', false]], 'the built one waits for a verdict');
  assert.equal(cardOf(cards, three).proposal, true, 'the other proposal still waits for the choice');
  // A candidate that says itself it is an exploration is a proposal too, whatever it answers.
  {
    const { events, say } = journal();
    const task = say('lead', 'wick', '[task: Title for the essay] Come back with options.', { thread: 'title', intent: 'request' });
    say('wick', 'lead', '[phase: explore] CANDIDATE: bird/wick aaaaaaa, three titles in work/blog/titles.md, my pick is the second.', { thread: 'title', replyTo: task, intent: 'ack' });
    const card = cardOf(board(events), task);
    assert.deepEqual([card.lane, card.waitingOn, card.proposal, card.next], ['review', 'review', true, "Proposal · waiting for @lead's choice"]);
  }
  // The owner's own request for ideas from a peer does not turn its card into an explore round.
  {
    const { events, say } = journal();
    const task = say('lead', 'wick', '[task: Synthesize the short essay] [phase: prove] Synthesize docs/blog/short-essay.md from the three drafts.', { thread: 'distill', intent: 'request' });
    say('wick', 'vire', '[phase: explore] vire, two variants of the closing line for docs/blog/short-essay.md, please.', { thread: 'distill', replyTo: task, intent: 'request' });
    say('wick', 'lead', 'CANDIDATE: the short essay is in docs/blog/short-essay.md, 960 words.', { thread: 'distill', replyTo: task, intent: 'ack' });
    assert.equal(Boolean(cardOf(board(events), task).proposal), false);
  }
  // A request that only talks about explore rounds is not one: the tag counts among the tags a message
  // opens with, not in its running text. The lead's #38199 as sent, which asked for this very rule; the
  // read-only simulation of my hand-in showed its card as a proposal, so no judge would have come.
  {
    const { events, say } = journal();
    const task = say('lead', 'wick', "[task: R4 follow-up: go] Go, all three, one commit on main 88554e9 (f153ea8 is merged). Add a fourth: explore candidates get no judge each. A CANDIDATE sent in an explore round (reply to an ams explore, or [phase: explore]) waits for the lead's choice, not a verdict; only the chosen one, once built and handed in, is reviewed. Rule with rafa's #37614 and vero's #37604 shape. Hand in 'for judging' so the live queue invites the judge itself; tell me if it does not.", { thread: 'review', intent: 'request' });
    say('wick', 'lead', '[R4 follow-up] For judging: bird/wick ccccccc, one commit on main 88554e9.\nNEXT: watching the live queue.', { thread: 'review', replyTo: task });
    const card = cardOf(board(events), task);
    assert.deepEqual([card.lane, card.waitingOn, card.head, Boolean(card.proposal)], ['review', 'review', 'ccccccc', false]);
  }
  // Outside an explore round a CANDIDATE is a delivery, as before.
  {
    const { events, say } = journal();
    const task = say('lead', 'wick', '[task: Synthesize the short essay] [phase: prove] Synthesize docs/blog/short-essay.md from the three drafts.', { thread: 'distill', intent: 'request' });
    say('wick', 'lead', 'CANDIDATE: the short essay is in docs/blog/short-essay.md, 960 words.', { thread: 'distill', replyTo: task, intent: 'ack' });
    assert.equal(Boolean(cardOf(board(events), task).proposal), false);
  }
});

rule('"bird/<owner>-<suffix> is <sha>" is a head; a later head on another branch supersedes nothing', () => {
  for (const [text, head] of [['READY: bird/wick-r8 is bbbbbbb. Suites pass.', 'bbbbbbb'], ['READY: bbbbbbb on bird/wick-r8. Suites pass.', 'bbbbbbb'],
    ['CANDIDATE: R8 is on bird/wick-r8 at bbbbbbb. Suites pass.', 'bbbbbbb'], ['CANDIDATE: R8 is on bird/wick at bbbbbbb. Suites pass.', 'bbbbbbb'], ['READY: merged bird/sable-r8 bbbbbbb into my tree, no sha of mine yet.', undefined],
    ['READY: bird/wicket is bbbbbbb.', undefined]]) {
    const { events, say } = journal();
    const task = say('lead', 'wick', '[task: R8 stage] Work on bird/wick-r8. Reply with the sha.', { thread: 'r8', intent: 'request' });
    say('wick', 'lead', text, { thread: 'r8', replyTo: task });
    assert.equal(cardOf(board(events), task).head, head, text);
    if (head) assert.deepEqual([cardOf(board(events), task).lane, cardOf(board(events), task).waitingOn], ['review', 'review'], text);
  }
  const { events, say } = journal();
  const r7 = say('lead', 'wick', '[task: R7 relay] Reply with the sha.', { thread: 'r7', intent: 'request' });
  say('wick', 'lead', 'READY: bird/wick is aaaaaaa. Suites pass.', { thread: 'r7', replyTo: r7 });
  const r8 = say('lead', 'wick', '[task: R8 stage] Reply with the sha.', { thread: 'r8', intent: 'request' });
  say('wick', 'lead', 'READY: bird/wick-r8 is bbbbbbb. Suites pass.', { thread: 'r8', replyTo: r8 });
  let cards = board(events);
  assert.deepEqual([cardOf(cards, r7).head, cardOf(cards, r7).supersededBy, cardOf(cards, r8).head, cardOf(cards, r8).supersededBy], ['aaaaaaa', undefined, 'bbbbbbb', undefined]);
  // A later head on the same branch still supersedes the earlier one.
  const r9 = say('lead', 'wick', '[task: R9 polish] Reply with the sha.', { thread: 'r9', intent: 'request' });
  say('wick', 'lead', 'READY: bird/wick-r8 is ccccccc. Suites pass.', { thread: 'r9', replyTo: r9 });
  cards = board(events);
  assert.deepEqual([cardOf(cards, r7).supersededBy, cardOf(cards, r8).supersededBy, cardOf(cards, r9).supersededBy], [undefined, 'ccccccc', undefined]);
  // A verdict that names the second branch's head judges that card.
  say('vire', ['wick', 'lead'], 'VERDICT: ACCEPT — bird/wick-r8 ccccccc\nCOUNTERFACTUAL: mutant caught.', { thread: 'r9', intent: 'ack' });
  assert.equal(cardOf(board(events, { mergedHeads: () => 'untracked' }), r9).judgedBy, id('vire'));
});

// release, 2026-12-06 (#32131, #32770, #32949), found by the restart simulation: dipper reported
// bird/dipper-r8 0029c3f on its card, then named a later head of that branch in a message to its
// judge that sits on no card ("for judging: bird/dipper-r8 481385e", a reply on another thread's
// message). The judge rejected 481385e. The card still asked for a judge of 0029c3f.
rule('a later head the owner names in any message supersedes the head its card waits at', () => {
  const setup = () => {
    const j = journal();
    const cut = j.say('lead', ['wick', 'sable', 'vire'], '[task: v1 cut] v1 is tagged. vire: stay as judge for R8.', { thread: 'cut', intent: 'request' });
    const task = j.say('lead', 'wick', '[task: R8 plan approved] Plan approved. Build it on bird/wick-r8.', { thread: 'help', intent: 'request' });
    j.say('wick', 'lead', 'READY: R8 (help that gets taken) is bird/wick-r8 0029c3f. Not judged.', { thread: 'help', replyTo: task });
    return { ...j, cut, task };
  };
  const a = setup();
  assert.deepEqual([cardOf(board(a.events), a.task).head, cardOf(board(a.events), a.task).supersededBy], ['0029c3f', undefined]);
  const ask = a.say('wick', ['vire', 'lead'], 'R8 (help that gets taken) for judging: bird/wick-r8 481385e, worktree .worktrees/wick. It contains main. @vire: this is the sha.', { thread: 'help', replyTo: a.cut, intent: 'request' });
  let card = cardOf(board(a.events), a.task);
  assert.deepEqual([card.lane, card.waitingOn, card.head, card.supersededBy, card.next], ['review', 'review', '0029c3f', '481385e', 'Waiting with the later head 481385e']);
  a.say('vire', ['wick', 'lead'], 'VERDICT: REJECT — bird/wick-r8 481385e (main is its ancestor). Two must-fixes.', { thread: 'help', replyTo: ask, intent: 'ack' });
  assert.equal(cardOf(board(a.events), a.task).supersededBy, '481385e');
  // Naming the same head again, or a head the owner had reported before this one, supersedes nothing.
  const b = setup();
  b.say('wick', ['vire', 'lead'], 'For judging: bird/wick-r8 0029c3f is still the head.', { thread: 'help', replyTo: b.cut, intent: 'request' });
  assert.equal(cardOf(board(b.events), b.task).supersededBy, undefined);
  const c = journal();
  const first = c.say('lead', 'wick', '[task: R7 relay] Reply with the sha.', { thread: 'r7', intent: 'request' });
  c.say('wick', 'lead', 'READY: bird/wick is aaaaaaa. Suites pass.', { thread: 'r7', replyTo: first });
  c.say('vire', ['wick', 'lead'], 'VERDICT: ACCEPT — bird/wick aaaaaaa\nCOUNTERFACTUAL: mutant caught.', { thread: 'r7', intent: 'ack' });
  const second = c.say('lead', 'wick', '[task: R7 notes] Reply with the sha.', { thread: 'r7b', intent: 'request' });
  c.say('wick', 'lead', 'READY: bird/wick is bbbbbbb. Suites pass.', { thread: 'r7b', replyTo: second });
  c.say('wick', ['vire', 'lead'], 'For the record: bird/wick aaaaaaa is what main already has.', { thread: 'cut' });
  assert.deepEqual([cardOf(board(c.events), second).head, cardOf(board(c.events), second).supersededBy], ['bbbbbbb', undefined]);
  // Another bird naming a head on the owner's branch supersedes nothing; nor does a head on the owner's other branch.
  const d = setup();
  d.say('sable', ['vire', 'lead'], 'I looked at bird/wick-r8 481385e, it builds.', { thread: 'help' });
  d.say('wick', ['vire', 'lead'], 'Unrelated: bird/wick is ccccccc now.', { thread: 'cut' });
  assert.equal(cardOf(board(d.events), d.task).supersededBy, undefined);
});

if (failed.length) { console.log(`REVIEW_WITHIN_SWARM_FAILED: ${failed.length} of ${ran} rules`); process.exit(1); }
console.log('REVIEW_WITHIN_SWARM_OK');
