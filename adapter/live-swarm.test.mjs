// R12: a swarm that is working looks like it is working (founder, 2026-12-06 21:17Z and 21:25Z).
// The journal slice in r12-live-swarm.fixture.mjs showed one card in Doing, "Readme", "Unclaimed",
// "Idle now (no agent active)", "Changes requested", while a bird worked and a judge had accepted.
// Run: node adapter/live-swarm.test.mjs
import assert from 'node:assert/strict';
import { classifyMessageBeat, distillBoardCards, distillVisualBeats, summarizeBoardProgress } from './visual-beats.mjs';
import { cardIsLive, leadWaiting, leadLine } from './live-state.mjs';
import { agents, events, idByHandle, NOW } from './r12-live-swarm.fixture.mjs';

const id = handle => idByHandle.get(handle);
const leadId = id('claudelead');
const distill = (maxCards, extra = {}) => distillBoardCards({ room: null, agents, events, idByHandle, leadId, maxCards, ...extra });
const all = distill(1000);
const ten = distill(10);
const key = card => card.id.split('.')[0];
// Shapes written for one rule: a message, the board of a list of them, and one card's lane, owner and status line.
const said = (seq, from, to, thread, intent, text, replyTo = 0) => ({ id: seq, type: 'message', instance: from, ts: `2026-12-06T12:${String(Math.floor(seq / 60) % 60).padStart(2, '0')}:${String(seq % 60).padStart(2, '0')}.000000+00:00`,
  data: { from, delivered_to: to, mentions: to, scope: 'mentions', sender_kind: 'instance', intent, text, thread, ...(replyTo ? { reply_to: String(replyTo), reply_to_local: replyTo } : {}) } });
const boardOf = (list, upTo = Infinity, limit = 1000) => distillBoardCards({ room: null, agents, events: list.filter(e => e.id <= upTo), idByHandle, leadId, maxCards: limit });
const faceOf = (cards, seq) => { const c = cards.find(c => key(c) === `post-${seq}`); return c ? [c.lane, String(c.ownerId || '').split('/').pop(), c.next] : null; };
const rows = value => Array.isArray(value) ? value : [];
const card = seq => all.find(c => key(c) === `post-${seq}`);
const open = c => ['todo', 'doing', 'review'].includes(c.lane);
const event = seq => events.find(e => e.id === seq);

// Each rule runs on its own, so one run shows every rule that fails. R12_ONLY=<n> runs one.
const failed = [];
function rule(number, body) {
  if (process.env.R12_ONLY && Number(process.env.R12_ONLY) !== number) return;
  try { body(); console.log(`rule ${number}: ok`); }
  catch (error) { failed.push(number); console.log(`rule ${number}: FAIL ${String(error?.message || error).split('\n').slice(0, 6).join(' | ')}`); }
}

// 1. The reviewed work has its author as owner (item 1). The lead's judge request #30929 names no owner;
// @aldo then submitted to the judge three times on that card (#31926, #32722, #33116). Each is a
// resubmission: the card waits for the judge, and each of the judge's ACCEPTs lands.
// (Re-derived against main's R4 with the commit names back in the slice: each hand-in names a commit on
// bird/aldo, and a card is Done for the commit its verdict names.)
rule(1, () => {
  const upTo = seq => distillBoardCards({ room: null, agents, events: events.filter(e => e.id <= seq), idByHandle, leadId, maxCards: 1000 })
    .find(c => key(c) === 'post-30929');
  // Control: before the author wrote to the judge, nobody owned the request.
  assert.deepEqual([upTo(31800).ownerId, upTo(31800).lane], [null, 'review']);
  // After resubmission #31926 and before its verdict, the card is in Review and waits for the judge.
  const waiting = upTo(32070);
  assert.deepEqual([waiting.lane, waiting.ownerId, waiting.awaitingId, waiting.head], ['review', id('aldo'), id('jude'), '73a08ef']);
  assert.equal(waiting.next, "Waiting for @jude's verdict");
  // The ACCEPT of the last resubmission (#33373) names the commit handed in with #33116 and closes the card.
  // (#33116 names two: the branch under review first, the bird's own branch after it. Main's R4 reads the
  // first, which is the one the verdict names.)
  const accepted = upTo(33373);
  assert.deepEqual([accepted.lane, accepted.ownerId, accepted.judgedBy, accepted.head, accepted.updatedSeq], ['done', id('aldo'), id('jude'), '6802caf', 33373]);
  assert.equal(accepted.next, 'Done · verified by @jude');
  // #33444 is a reply to that verdict that hands in a next commit (the scorer fix): the card waits again.
  // The judge's "no further change needed" (#33480) is no verdict line, and it is no objection either.
  const again = upTo(33480);
  assert.deepEqual([again.lane, again.ownerId, again.reviewerId, again.head, again.waitingOn], ['review', id('aldo'), id('jude'), '758b4cc', 'review']);
  assert.equal(again.next, "Waiting for @jude's verdict", 'not "Changes requested"');
  // At the founder's minute the bird has handed in a later commit on the same branch (#33601, the runbook):
  // main's R4 has this card judged with that one.
  const reviewed = card(30929);
  assert.deepEqual([reviewed.lane, reviewed.ownerId, reviewed.reviewerId, reviewed.updatedSeq], ['review', id('aldo'), id('jude'), 33444]);
  assert.equal(reviewed.next, 'Waiting with the later head 8c6f08c');
  // Counterfactual: had #33444 named no commit (the slice as it was scrubbed first), it is the owner's note on
  // its accepted card, and the card stays Done.
  const noCommit = events.map(e => e.id === 33444 ? { ...e, data: { ...e.data, text: e.data.text.replace(': bird/aldo 758b4cc', '') } } : e);
  const plain = distillBoardCards({ room: null, agents, events: noCommit, idByHandle, leadId, maxCards: 1000 }).find(c => key(c) === 'post-30929');
  assert.deepEqual([plain.lane, plain.updatedSeq], ['done', 33373]);
});

// 2. "No further change needed" is not "change needed" (#33480).
rule(2, () => {
  assert.notEqual(classifyMessageBeat(event(33480), { idByHandle }).beatKind, 'finding');
  const say = text => classifyMessageBeat({ ...event(33480), data: { ...event(33480).data, text } }, { idByHandle }).beatKind;
  for (const text of ['No other changes are required.', 'No more rework needed on this branch.', 'No further changes required here.']) {
    assert.notEqual(say(text), 'finding', text);
  }
  // Control: a real request for changes is still one.
  assert.equal(say('Changes are needed before this can merge.'), 'finding');
  assert.equal(say('One further change needed: restore the default.'), 'finding');
});

// 3. A verdict older than the latest resubmission does not close the card (#33700). @cato submitted a
// new commit to the judge at 21:00; the card was shown Done with the ACCEPT #27709 of 16:44.
rule(3, () => {
  const executor = card(27401);
  assert.equal(executor.lane, 'review', 'an unjudged commit is not Done');
  assert.equal(executor.ownerId, id('cato'));
  assert.equal(executor.next, "Waiting for @jude's verdict");
  assert.equal(executor.verifiedBy, null);
  // Control: without the new submission the old ACCEPT stands.
  const before = distillBoardCards({ room: null, agents, events: events.filter(e => e.id < 33700), idByHandle, leadId, maxCards: 1000 })
    .find(c => key(c) === 'post-27401');
  assert.deepEqual([before.lane, before.judgedBy, before.updatedSeq], ['done', id('jude'), 27709]);
});

// 4. The lead's request to one bird is a card, owned by that bird, even on a thread that has cards (items 1, 2).
rule(4, () => {
  const runbook = card(33486);
  assert.ok(runbook, 'the lead\'s request #33486 to @aldo has a card');
  assert.equal(runbook.ownerId, id('aldo'));
  assert.equal(runbook.lane, 'review', 'the bird delivered (#33601): it waits for the lead');
  assert.equal(runbook.awaitingId, leadId);
  assert.match(runbook.label, /runbook/i, `named from the request, not from a file: "${runbook.label}"`);
  const deploy = card(33212);
  assert.deepEqual([deploy.ownerId, deploy.lane, deploy.awaitingId, deploy.updatedSeq], [id('cato'), 'review', leadId, 33828]);
  // @bree answered the lead (#33641), then asked the judge about its own card (#33646); the ACCEPT #33830 closes it.
  const units = card(33472);
  assert.deepEqual([units.ownerId, units.lane, units.judgedBy, units.updatedSeq], [id('bree'), 'done', id('jude'), 33830]);
  assert.equal(units.next, 'Done · verified by @jude');
  // Control: a request to two birds, or a reply inside another card's chain, opens no card of its own.
  const two = distillBoardCards({ room: null, agents, idByHandle, leadId, maxCards: 1000, events: [...events,
    { ...event(33486), id: 34200, data: { ...event(33486).data, delivered_to: ['aldo', 'bree'], mentions: ['aldo', 'bree'] } }] });
  assert.equal(two.find(c => key(c) === 'post-34200'), undefined);
  // Control: a bird that is not the lead does not get a card for every request it sends.
  const peer = distillBoardCards({ room: null, agents, idByHandle, leadId, maxCards: 1000, events: [...events,
    { ...event(33486), id: 34201, instance: 'dune', data: { ...event(33486).data, from: 'dune', thread: 'dock-c' } }] });
  assert.equal(peer.find(c => key(c) === 'post-34201'), undefined);
  // The lead's request that reads as a fix order ("fix the restart path") is a request all the same: the
  // bird it went to holds its card. Shape of #23871, which fell on the thread's only card and made the lead its owner.
  const order = distillBoardCards({ room: null, agents, idByHandle, leadId, maxCards: 1000, events: [...events,
    { ...event(33486), id: 34202, data: { ...event(33486).data, thread: 'dock-c', delivered_to: ['cato'], mentions: ['cato'],
      text: 'All four FIXED-v2 items are in. Fixed the restart path on the branch; @cato now patch the executor so the day maximum survives a restart, then resubmit.' } }] });
  const orderEvent = { ...event(33486), id: 34202, data: { ...event(33486).data, thread: 'dock-c', delivered_to: ['cato'], mentions: ['cato'],
    text: 'All four FIXED-v2 items are in. Fixed the restart path on the branch; @cato now patch the executor so the day maximum survives a restart, then resubmit.' } };
  assert.equal(classifyMessageBeat(orderEvent, { idByHandle }).beatKind, 'fix', 'the control reads as a fix report, as #23871 did');
  const fixCard = order.find(c => key(c) === 'post-34202');
  assert.ok(fixCard, "the lead's fix order has a card");
  assert.deepEqual([fixCard.lane, fixCard.ownerId], ['todo', id('cato')]);
  assert.ok(order.every(c => c.ownerId !== leadId || key(c) === 'post-34202'), 'no card is handed to the lead by its own request');
});

// 5. The lead's next request to the same bird on the thread retires the answered one (never Done).
rule(5, () => {
  // @cato reported on #33212 (#33828 names no commit to judge). The lead asks it for the next thing.
  const next = { ...event(33212), id: 34300, ts: '2026-12-06T21:20:00.000000+00:00',
    data: { ...event(33212).data, text: '@cato thanks. Now write the rollback steps for the same branch.' } };
  const later = distillBoardCards({ room: null, agents, events: [...events, next], idByHandle, leadId, maxCards: 1000 });
  const old = later.find(c => key(c) === 'post-33212');
  assert.deepEqual([old.lane, old.retiredAs], ['cancelled', 'answered']);
  assert.deepEqual([later.find(c => key(c) === 'post-34300').lane, later.find(c => key(c) === 'post-34300').ownerId], ['todo', id('cato')]);
  // Control (main's R4): a request its bird answered with a commit (#33601 on #33486) is not retired by the
  // lead's next request. The commit waits for a verdict.
  const more = { ...event(33486), id: 34302, ts: '2026-12-06T21:20:30.000000+00:00',
    data: { ...event(33486).data, text: '@aldo thanks. Now write the rollback steps for the same branch.' } };
  const held = distillBoardCards({ room: null, agents, events: [...events, more], idByHandle, leadId, maxCards: 1000 });
  assert.deepEqual([held.find(c => key(c) === 'post-33486').lane, held.find(c => key(c) === 'post-33486').head], ['review', '8c6f08c']);
  assert.deepEqual([held.find(c => key(c) === 'post-34302').lane, held.find(c => key(c) === 'post-34302').ownerId], ['todo', id('aldo')]);
  // Control: a card that waits for a judge, or is Done, is not retired by the lead's next request.
  const again = { ...event(33472), id: 34301, ts: '2026-12-06T21:21:00.000000+00:00',
    data: { ...event(33472).data, text: '@bree apply the same change to the third unit.' } };
  const kept = distillBoardCards({ room: null, agents, events: [...events, again], idByHandle, leadId, maxCards: 1000 });
  assert.equal(kept.find(c => key(c) === 'post-33472').lane, 'done');
});

// 6. A bird's "Progress:" owns a card in Doing (item 1). #33694 says what @aldo moved on to; #34182 updates it.
rule(6, () => {
  const progress = card(33694);
  assert.ok(progress, 'the progress report has a card');
  assert.deepEqual([progress.lane, progress.ownerId, progress.updatedSeq], ['doing', id('aldo'), 34182]);
  assert.equal(progress.next, 'In progress · @aldo');
  assert.match(progress.label, /follow-ups/i, `named from what the bird is on now: "${progress.label}"`);
  assert.equal(classifyMessageBeat(event(33694), { idByHandle }).beatKind, 'progress');
  // The lead's older request to this bird on this thread (#28183, acknowledged, never reported on) does not
  // catch the report: the lead has asked this bird for something else since. It is retired, not Doing.
  const stale = card(28183);
  assert.deepEqual([stale.lane, stale.retiredAs, stale.updatedSeq < 33694], ['cancelled', 'answered', true], 'the older request is retired, untouched by the progress report');
  // Control: the lead's own progress note opens no card.
  const own = distillBoardCards({ room: null, agents, idByHandle, leadId, maxCards: 1000, events: [...events,
    { ...event(34182), id: 34400, instance: 'claudelead', data: { ...event(34182).data, from: 'claudelead', delivered_to: ['aldo'], mentions: ['aldo'] } }] });
  assert.equal(own.find(c => key(c) === 'post-34400'), undefined);
  // Control: progress on a card the bird holds in To do or Doing moves that card, and opens no second one.
  const direct = [event(33486), { ...event(33694), data: { ...event(33694).data, text: 'Progress: half of the runbook is written.' } }];
  const cards = distillBoardCards({ room: null, agents, events: direct, idByHandle, leadId, maxCards: 1000 });
  assert.deepEqual(cards.map(c => [key(c), c.lane, c.ownerId]), [['post-33486', 'doing', id('aldo')]]);
});

// 7. Seats: open cards that moved lately sit before Done cards (item 2).
rule(7, () => {
  assert.equal(ten.length, 10);
  const openAll = all.filter(open);
  assert.deepEqual(openAll.map(key).sort(), ['post-27401', 'post-30929', 'post-33212', 'post-33486', 'post-33694']);
  for (const c of openAll) assert.ok(ten.some(shown => shown.id === c.id), `open card ${key(c)} is among the ten`);
  assert.ok(ten.some(c => key(c) === 'post-33472'), "@jude's ACCEPT of 21:04 (#33830) is among the ten");
  assert.deepEqual(ten.hidden, { count: all.filter(c => c.lane !== 'cancelled').length - 10, open: 0 });
  // Counterfactual on the rule itself: with three seats, the three newest open cards hold them, no Done card.
  assert.deepEqual(distill(3).map(c => c.lane).filter(lane => lane === 'done'), []);
  // Control: an open card that last moved long ago still yields to newer Done work (the existing 1200-event window).
  const stale = { ...event(33486), id: 20000, ts: '2026-12-06T09:00:00.000000+00:00', data: { ...event(33486).data, thread: 'dock-old', delivered_to: ['dune'], mentions: ['dune'] } };
  const withStale = distillBoardCards({ room: null, agents, events: [stale, ...events], idByHandle, leadId, maxCards: 3 });
  assert.equal(withStale.find(c => key(c) === 'post-20000'), undefined);
  // With every seat in play: ten Done cards newer than the window keep an open card of long ago off the ten;
  // it is counted as hidden and open, not lost.
  const done = Array.from({ length: 10 }, (_, i) => [
    said(30000 + i * 10, 'claudelead', ['jude'], `t${i}`, 'request', `[phase: judge] Judge @aldo's table ${i}. Reply VERDICT: ACCEPT or VERDICT: REJECT.`),
    said(30001 + i * 10, 'jude', ['claudelead'], `t${i}`, 'inform', `VERDICT: ACCEPT — table ${i} checks out on a fresh clone.\nCOUNTERFACTUAL: with the old input the check goes red.`, 30000 + i * 10)]).flat();
  const old = said(20000, 'claudelead', ['dune'], 'dock-old', 'request', '@dune give me the exact runbook for the host: files, order, checks.');
  const full = boardOf([old, ...done], Infinity, 10);
  assert.deepEqual([full.length, full.filter(c => c.lane === 'done').length, full.some(c => key(c) === 'post-20000')], [10, 10, false]);
  assert.deepEqual(full.hidden, { count: 1, open: 1 });
  // The same card within the window is seated before a Done card.
  const recent = boardOf([{ ...old, id: 29990 }, ...done], Infinity, 10);
  assert.ok(recent.some(c => key(c) === 'post-29990'));
});

// 8. Every card in Doing has an owner; nobody holding it means To do, "nobody assigned" (item 7).
rule(8, () => {
  for (const c of all) if (c.lane === 'doing') assert.ok(c.ownerId, `Doing card ${key(c)} "${c.label}" has an owner`);
  // The state of the screenshot: the judge objects (#32070) to a review nobody owns.
  const unowned = distillBoardCards({ room: null, agents, events: events.filter(e => [30929, 32070].includes(e.id)), idByHandle, leadId, maxCards: 1000 })[0];
  assert.deepEqual([unowned.lane, unowned.ownerId, unowned.waitingOn], ['todo', null, 'rework']);
  assert.equal(unowned.next, 'Changes requested by @jude · nobody assigned');
  // With an owner: who has to change it, and who asked.
  const owned = distillBoardCards({ room: null, agents, idByHandle, leadId, maxCards: 1000,
    events: [event(30929), event(31926), { ...event(32070), id: 32071, data: { ...event(32070).data, delivered_to: ['aldo'], mentions: ['aldo'], reply_to: '31926', reply_to_local: 31926 } }] })[0];
  assert.deepEqual([owned.lane, owned.ownerId], ['doing', id('aldo')]);
  assert.equal(owned.next, 'Changes requested by @jude · @aldo to fix');
});

// 9. Titles come from the task, never from a file name or an id (items 5, 6).
rule(9, () => {
  assert.equal(card(30929).label, 'Pause fixes', 'the lead\'s own subject line, not "Readme"');
  assert.equal(card(27401).label, 'Executor fixes');
  const idLike = label => /^Work [0-9a-f]{8}$/i.test(label) || /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,}\b/i.test(label);
  for (const c of all) {
    assert.ok(c.label && !idLike(c.label), `card ${key(c)} is not named by an id: "${c.label}"`);
    assert.doesNotMatch(c.label, /^(?:readme|results?|notes|summary|v2|replay)$/i, `card ${key(c)} is not named by its file: "${c.label}"`);
  }
  // A request that says nothing but a file keeps the file's name; a thread named by an id never names a card.
  const bare = { ...event(30929), id: 40000, data: { ...event(30929).data, thread: 'work-8a114b3b',
    text: '[phase: judge] INDEPENDENT JUDGE REVIEW\n[artifact: docs/area-z/README.md]' } };
  const named = distillBoardCards({ room: null, agents, events: [bare], idByHandle, leadId, maxCards: 10 })[0];
  assert.equal(named.label, 'Readme');
  const idOnly = { ...bare, data: { ...bare.data, text: '[phase: judge] INDEPENDENT JUDGE REVIEW' } };
  const fallback = distillBoardCards({ room: null, agents, events: [idOnly], idByHandle, leadId, maxCards: 10 })[0];
  assert.ok(!idLike(fallback.label), `"${fallback.label}"`);
  assert.equal(fallback.label, 'Review asked by @claudelead');
  assert.equal(fallback.thread, 'work-8a114b3b', 'the thread stays a detail of the card');
});

// 10. A Starling judge item's verdict lands on the card under review (founder 21:25Z, lead #34718).
// The delivery opens no card (dipper, 46ee228). The reviewed card says who it waits for; a REJECT on
// thread work-<id> is a change request to the card's owner, by name.
rule(10, () => {
  const ids = new Map(['lead', 'maple', 'nettle'].map(h => [h, `blog/${h}`]));
  const birds = [...ids].map(([h, bird]) => ({ id: bird, name: h, ...(h === 'lead' ? { isLead: true } : {}) }));
  const msg = (seq, from, to, thread, intent, text, replyTo, kind = 'instance') => ({ id: seq, type: 'message', instance: kind === 'external' ? `ext_${from}` : from,
    ts: `2026-12-06T21:${String(seq % 60).padStart(2, '0')}:00.000000+00:00`,
    data: { from, delivered_to: to, mentions: to, sender_kind: kind, intent, thread, text, ...(replyTo ? { reply_to: String(replyTo), reply_to_local: replyTo } : {}) } });
  const journal = [
    msg(34000, 'lead', ['maple'], 'panel-one', 'request', '[phase: prove] [task: Essay pass 1] [artifact: panel/one.md] Rewrite the opening in the first voice.'),
    msg(34005, 'maple', ['lead'], 'panel-one', 'inform', 'CANDIDATE: a zoom-out opening, four named images, one result each. [artifact: panel/one.md]', 34000),
    msg(34022, 'starling-work', ['nettle'], 'work-8a114b3b', 'request', [
      '[starling-work:8a114b3b-63be-4143-94d2-551bfe843248] Backlog assignment',
      'Requested by @maple in swarm blog.',
      '[phase: judge] INDEPENDENT JUDGE REVIEW (AMS Generator-Evaluator Separation) for "Essay pass 1".',
      'Latest candidate: a zoom-out opening, four named images, one result each.',
      'Deliverable: one.md',
      'You have zero contributor overlap with this card. Read the artifact/diff cold, rerun the decisive check PLUS at least 1 counterfactual mutation/edge check, and post VERDICT: ACCEPT or VERDICT: REJECT + COUNTERFACTUAL: on #thread.',
      "Keep the work within the request's file ownership and acceptance checks. Otherwise reply with results on this thread, then run ./starling work done 8a114b3b-63be-4143-94d2-551bfe843248 --swarm blog --as nettle.",
    ].join('\n'), 0, 'external'),
  ];
  const reject = msg(34138, 'nettle', ['maple', 'lead'], 'work-8a114b3b', 'ack',
    'VERDICT: REJECT — two sentences in part 3 claim more than the results show.\nCOUNTERFACTUAL: read part 3 against the table; the two numbers are not in it.', 34022);
  const build = (list, workItems) => distillBoardCards({ room: null, agents: birds, events: list, idByHandle: ids, leadId: ids.get('lead'), maxCards: 20, workItems });
  const reviewedId = build(journal.slice(0, 2)).find(c => c.thread === 'panel-one').id;
  const item = { id: '8a114b3b-63be-4143-94d2-551bfe843248', thread: 'work-8a114b3b', deliveryEventId: 34022, assignedTo: 'nettle',
    autoWork: { kind: 'review', key: `review:${reviewedId}:34005`, cardId: reviewedId } };

  const invited = build(journal, [item]);
  assert.equal(invited.length, 1, 'one card: the reviewed one');
  assert.deepEqual([invited[0].id, invited[0].lane, invited[0].ownerId, invited[0].reviewerId], [reviewedId, 'review', ids.get('maple'), ids.get('nettle')]);
  assert.equal(invited[0].next, "Waiting for @nettle's verdict");

  const rejected = build([...journal, reject], [item]);
  assert.equal(rejected.length, 1, 'the verdict opens no second card');
  assert.deepEqual([rejected[0].id, rejected[0].lane, rejected[0].ownerId, rejected[0].reworkCount], [reviewedId, 'doing', ids.get('maple'), 1]);
  assert.equal(rejected[0].next, 'Changes requested by @nettle · @maple to fix');
  assert.equal(rejected[0].label, 'Essay pass 1');
  // A verdict posted on the item's thread without a reply link lands there too.
  const loose = build([...journal, { ...reject, data: { ...reject.data, reply_to: undefined, reply_to_local: undefined } }].map(e => JSON.parse(JSON.stringify(e))), [item]);
  assert.deepEqual([loose.length, loose[0].lane, loose[0].next], [1, 'doing', 'Changes requested by @nettle · @maple to fix']);
  // An ACCEPT closes the reviewed card, verified by the judge.
  const accepted = build([...journal, msg(34139, 'nettle', ['maple', 'lead'], 'work-8a114b3b', 'ack',
    'VERDICT: ACCEPT — part 3 matches the table.\nCOUNTERFACTUAL: changed one number and the check caught it.', 34022)], [item]);
  assert.deepEqual([accepted.length, accepted[0].lane, accepted[0].judgedBy], [1, 'done', ids.get('nettle')]);
  // The replay of the published board (the timeline's frames) reaches the same lane.
  const frames = distillVisualBeats([...journal, reject], { idByHandle: ids, leadId: ids.get('lead'), boardCards: JSON.parse(JSON.stringify(rejected)) });
  assert.equal(frames.at(-1).boardAt.find(c => c.id === reviewedId).lane, 'doing');
  // Control: without the work item the verdict cannot be placed, and still opens no card named by an id.
  const blind = build([...journal, reject]);
  assert.equal(blind.length, 1);
  assert.equal(blind[0].lane, 'review');
});

// 11. The replay of the published ten reaches the same lanes as the live board (the stage's timeline).
rule(11, () => {
  const frames = distillVisualBeats(events, { idByHandle, leadId, maxBeats: 40, boardCards: JSON.parse(JSON.stringify(ten)) });
  const final = new Map(frames.at(-1).boardAt.map(c => [c.id, c]));
  for (const c of ten) {
    assert.equal(final.get(c.id)?.lane, c.lane, `replay lane of ${key(c)}`);
    assert.equal(final.get(c.id)?.ownerId ?? null, c.ownerId ?? null, `replay owner of ${key(c)}`);
  }
});

// 12. "Idle now (no agent active)" is not said of a card a working bird is on (item 3).
rule(12, () => {
  const working = new Set([id('aldo')]);
  const lastThread = new Map([[id('aldo'), 'dock-a'], [id('cato'), 'dock-c']]);
  assert.equal(cardIsLive(card(33694), { working, lastThread }).live, true, 'the owner works');
  assert.equal(cardIsLive(card(33694), { working, lastThread }).by, id('aldo'));
  assert.equal(cardIsLive(card(33486), { working, lastThread }).live, true, 'delivered, and its owner still works on that thread');
  assert.equal(cardIsLive(card(33212), { working, lastThread }).live, false, '@cato is not working');
  // The screenshot's card before the fix: no owner, yet a contributor is active on its thread.
  const contributor = { ...card(30929), lane: 'doing', ownerId: null, replay: { contributors: [id('aldo')] } };
  assert.equal(cardIsLive(contributor, { working, lastThread }).live, true);
  // Controls: a working bird whose last message is on another thread; a Done card; an ended swarm.
  assert.equal(cardIsLive(contributor, { working, lastThread: new Map([[id('aldo'), 'dock-b']]) }).live, false);
  assert.equal(cardIsLive(card(33472), { working, lastThread }).live, false, 'a Done card');
  assert.equal(cardIsLive(card(30929), { working, lastThread }).live, true, 'in Review again (#33444), and its owner works on that thread');
  assert.equal(cardIsLive(card(33694), { working, lastThread, ended: true }).live, false);
});

// 13. The lead that has asked and is waiting says so (item 4).
rule(13, () => {
  const state = leadWaiting({ events, leadId, idByHandle, working: new Set([id('aldo')]) });
  assert.deepEqual(state.waitingOn.map(w => [w.handle, w.requestId]), [['aldo', 33486]]);
  assert.equal(state.lastSentId, 33486);
  assert.equal(state.reportsSince, 6, 'messages birds sent the lead after its last one');
  assert.equal(leadLine(state, NOW), 'waiting on @aldo · 27m');
  // A bird that never answered is waited on, working or not.
  const silent = leadWaiting({ events: events.filter(e => e.id <= 33486), leadId, idByHandle, working: new Set() });
  assert.deepEqual(silent.waitingOn.map(w => w.handle), ['bree', 'aldo'], '@cato answered (#33405) and is not working');
  // Everybody answered and nobody works: the lead is not waiting, the reports are.
  const idle = leadWaiting({ events, leadId, idByHandle, working: new Set() });
  assert.deepEqual(idle.waitingOn, []);
  assert.equal(leadLine(idle, NOW), 'last message 27m ago · 6 reports since');
  // A lead that never wrote in this swarm says nothing about waiting.
  assert.equal(leadLine(leadWaiting({ events: [], leadId, idByHandle, working: new Set() }), NOW), '');
  // Only this swarm's journal counts: a request to a bird that is not in the swarm is not a wait here.
  const foreign = { ...event(33486), id: 34500, data: { ...event(33486).data, delivered_to: ['lark'], mentions: ['lark'] } };
  assert.deepEqual(leadWaiting({ events: [foreign], leadId, idByHandle, working: new Set() }).waitingOn, []);
});

// 14. An announcement is not a card, and a decline is not a hand-in (lead #35757, from ibis #35752). The
// texts are the release swarm's own: #35634 became a To do card, was auto-assigned, the decline #35665 moved
// it to Review "Changes requested", and a judge item was filed for it.
rule(14, () => {
  const birds = ['claudelead', 'pipit', 'wren', 'dipper', 'ibis'];
  const ids = new Map(birds.map(handle => [handle, `starling-release/${handle}`]));
  const flock = birds.map(handle => ({ id: ids.get(handle), name: handle, ...(handle === 'claudelead' ? { isLead: true } : {}) }));
  const say = (seq, from, to, intent, text, replyTo = 0) => ({ id: seq, type: 'message', instance: from, ts: '2026-12-06T22:10:00.000000+00:00',
    data: { from, delivered_to: to, mentions: to, scope: 'mentions', sender_kind: 'instance', intent, text, thread: 'release-help',
      ...(replyTo ? { reply_to: String(replyTo), reply_to_local: replyTo } : {}) } });
  const board = journal => distillBoardCards({ room: null, agents: flock, events: journal, idByHandle: ids, leadId: ids.get('claudelead'), maxCards: 1000 });
  const announcement = '[task: dipper-r8 merged] bird/dipper-r8 bc1832c is on main as 7a07921 (ibis ACCEPT #35588); the live bridge runs it. pipit, wren: merge main before your next hand-in. dipper: thank you, you are done; stand by.\nAssignment template: templates/ASSIGNMENT.md';
  const decline = 'Nothing to take here (work bd403c80, auto-assigned): #35634 is an announcement, with tasks for pipit and wren only. Checked while here: main 7a07921 contains bc1832c, and the six files of that branch are byte for byte as I judged them. Closing the item.';
  const noVerdict = 'No verdict (work 96c33f1a): there is nothing to judge. The card is your announcement #35634 "Dipper-r8 merged". Closing the item.';
  // The announcement, as sent (a request to three birds) and as an inform: no card either way.
  for (const intent of ['request', 'inform']) {
    assert.deepEqual(board([say(35634, 'claudelead', ['pipit', 'wren', 'dipper'], intent, announcement)]).map(key), [], `no card for the announcement sent as ${intent}`);
  }
  for (const title of ['R4 is on main', 'stand by', 'FYI: bridge restarted', 'ui v70 released']) {
    assert.deepEqual(board([say(35634, 'claudelead', ['pipit', 'wren'], 'request', `[task: ${title}] Nothing to do for now.`)]).map(key), [], `"${title}" announces`);
  }
  // Counterfactual: a task that asks for something is a card, whatever word it ends on.
  for (const title of ['merge dipper-r8', 'get R4 merged', 'R12 addition: an announcement is not a card', 'check what is on main']) {
    assert.equal(board([say(35634, 'claudelead', ['pipit', 'wren'], 'request', `[task: ${title}] Do it and report.`)]).length, 1, `"${title}" is a task`);
  }
  // A decline moves no card: unlinked on the thread (as ibis sent it), and as a reply to the request.
  const task = say(35600, 'claudelead', ['ibis'], 'request', '[task: Close tab on the first click] [artifact: ui/tabs.mjs] Fix it and hand in.');
  const before = board([task])[0];
  assert.deepEqual([before.lane, before.ownerId], ['todo', ids.get('ibis')]);
  for (const [text, replyTo] of [[decline, 0], [decline, 35600], [noVerdict, 0], [noVerdict, 35600], ['Nothing to do here: this is already on main.', 35600]]) {
    const after = board([task, say(35665, 'ibis', ['claudelead'], 'ack', text, replyTo)]);
    assert.equal(after.length, 1, 'a decline opens no card');
    assert.ok(['todo', 'cancelled'].includes(after[0].lane), `a decline is not a hand-in: lane ${after[0].lane} after ${JSON.stringify(text.slice(0, 40))}`);
    assert.notEqual(after[0].waitingOn, 'rework');
    assert.ok(!['handoff', 'candidate', 'finding', 'verified', 'fix'].includes(classifyMessageBeat(say(35665, 'ibis', ['claudelead'], 'ack', text, replyTo), { idByHandle: ids }).beatKind));
  }
  // Counterfactual: a hand-in that happens to hold the words is still a hand-in.
  const handed = board([task, say(35665, 'ibis', ['claudelead'], 'inform', 'HANDOFF: ui/tabs.mjs fixed at 1a2b3c4; there was nothing to take out of the old handler. Tests pass.', 35600)]);
  assert.equal(handed[0].lane, 'review');
});

// 15. Starling's own nudges belong to the card they are about (lead #36506 item c, a live case on the founder's
// blog swarm: one task, three cards' worth of traffic). The utilization pass sent a judge to the card
// (#35389, thread work-ce99202d) and a "Resume active slice" nudge to its owner (#35552, thread
// work-17688f56). The nudge opened a card of its own, the owner's CANDIDATE (#35571) answered the nudge, and
// the judge's ACCEPT (#35608) answered the judge item: the board kept a To do card "Not started".
rule(15, () => {
  const birds = ['lead', 'gorse', 'linden'];
  const ids = new Map(birds.map(handle => [handle, `starling-blog/${handle}`]));
  const flock = birds.map(handle => ({ id: ids.get(handle), name: handle, ...(handle === 'lead' ? { isLead: true } : {}) }));
  // Starling's own deliveries are in the journal as an external sender (instance ext_starling-work), as on the live bus.
  const say = (seq, from, to, thread, intent, text, replyTo = 0) => ({ id: seq, type: 'message', instance: from === 'starling-work' ? 'ext_starling-work' : from, ts: '2026-12-06T21:50:00.000000+00:00',
    data: { from, delivered_to: to, mentions: to, scope: 'mentions', sender_kind: from === 'starling-work' ? 'external' : 'instance', intent, text, thread,
      ...(replyTo ? { reply_to: String(replyTo), reply_to_local: replyTo } : {}) } });
  const tail = (uuid, bird) => `Keep the work within the request's file ownership and acceptance checks. Otherwise reply with results on this thread, then run ./starling work done ${uuid} --swarm blog --as ${bird}.`;
  const journal = [
    say(35297, 'lead', ['gorse'], 'sync-archive', 'request', '[task: Sync the archive page and its companion link] [artifact: site/archive.md] Bring both in line with the long post.'),
    say(35354, 'gorse', ['lead'], 'sync-archive', 'ack', 'CANDIDATE: the archive page and the companion both point at the long post now. [artifact: site/archive.md]', 35297),
    say(35389, 'starling-work', ['linden'], 'work-ce99202d', 'request', ['[starling-work:ce99202d-b312-40f6-982e-b0d3ef44f4a9] Backlog assignment', 'Requested by @gorse in swarm blog.',
      '[phase: judge] INDEPENDENT JUDGE REVIEW (AMS Generator-Evaluator Separation) for "Sync the archive page".',
      'Latest candidate: the archive page and the companion both point at the long post now.',
      'You have zero contributor overlap with this card. Read the artifact/diff cold, rerun the decisive check PLUS at least 1 counterfactual mutation/edge check, and post VERDICT: ACCEPT or VERDICT: REJECT + COUNTERFACTUAL: on #thread.',
      tail('ce99202d-b312-40f6-982e-b0d3ef44f4a9', 'linden')].join('\n')),
    say(35552, 'starling-work', ['gorse'], 'work-17688f56', 'request', ['[starling-work:17688f56-049c-45c3-861d-0ce04e32f833] Backlog assignment', 'Requested by @lead in swarm blog.',
      'Resume active slice "Sync the archive page": you own this Doing card and are currently idle.', 'Task: Sync the archive page and its companion link',
      'Finish the work and post CANDIDATE: <summary> [artifact: site/archive.md] on #thread, or post OPEN HELP REQUEST: / HANDOFF: if blocked.',
      tail('17688f56-049c-45c3-861d-0ce04e32f833', 'gorse')].join('\n')),
    say(35571, 'gorse', ['lead'], 'work-17688f56', 'ack', 'CANDIDATE: nothing left to resume; the archive page and the companion are in line with the long post at 4f2a9c1. [artifact: site/archive.md]', 35552),
    say(35608, 'linden', ['gorse', 'lead'], 'work-ce99202d', 'ack', 'VERDICT: ACCEPT — the archive page and the companion both resolve to the long post on a fresh clone.\nCOUNTERFACTUAL: pointed the companion back at the short post and the link check went red.', 35389),
  ];
  const board = workItems => distillBoardCards({ room: null, agents: flock, events: journal, idByHandle: ids, leadId: ids.get('lead'), maxCards: 1000, workItems });
  const taskId = board([]).find(c => key(c) === 'post-35297').id;
  const items = cardId => [
    { id: 'ce99202d-b312-40f6-982e-b0d3ef44f4a9', thread: 'work-ce99202d', deliveryEventId: 35389, assignedTo: 'linden', autoWork: { kind: 'review', key: `review:${cardId}:35354`, cardId } },
    { id: '17688f56-049c-45c3-861d-0ce04e32f833', thread: 'work-17688f56', deliveryEventId: 35552, assignedTo: 'gorse', autoWork: { kind: 'resume', key: `resume:doing:${cardId}:17688f56`, cardId } },
  ];
  // The items name the card as the bridge knew it; and (the live case) by an id the board no longer has: the
  // judge item still finds its card by the candidate it was filed for.
  for (const cardId of [taskId, 'work-1v2rlhs7g4s9j.2vqpk8u8fx6iu']) {
    const cards = board(items(cardId)).filter(c => c.lane !== 'cancelled');
    assert.deepEqual(cards.map(key), ['post-35297'], `one card for one task (items name ${cardId.slice(0, 12)})`);
    const [task] = cards;
    assert.deepEqual([task.lane, task.ownerId, task.judgedBy], ['done', ids.get('gorse'), ids.get('linden')], `the ACCEPT on the judge item's thread closes the task: ${task.next}`);
    assert.equal(task.next, 'Done · verified by @linden');
    assert.ok(!board(items(cardId)).some(c => c.thread === 'work-17688f56' || c.thread === 'work-ce99202d'), 'no card is made of a nudge or of a judge item');
  }
  // The reminder to the owner (#35552) is filed under its card and moves nothing on it.
  const upTo = seq => distillBoardCards({ room: null, agents: flock, events: journal.filter(e => e.id <= seq), idByHandle: ids, leadId: ids.get('lead'), maxCards: 1000, workItems: items(taskId) })
    .filter(c => key(c) === 'post-35297').map(c => [c.lane, c.ownerId, c.reviewerId, c.next, c.updatedSeq]);
  assert.deepEqual(upTo(35552), upTo(35389), 'the card reads the same after the reminder as before it');
  // So is the pass's reminder to an idle judge ("this Review card is waiting on your verdict while you are
  // idle"): no second review request, no fresher card (ibis #40792: no rule held this line).
  const reminder = say(35560, 'starling-work', ['linden'], 'work-aa11bb22', 'request', ['[starling-work:aa11bb22-0000-4000-8000-000000000001] Backlog assignment', 'Requested by @lead in swarm blog.',
    'Complete independent Judge review for "Sync the archive page" (#sync-archive): this Review card is waiting on your verdict while you are idle.',
    'Read the candidate artifact/diff cold, run the decisive check plus at least 1 counterfactual check, and post VERDICT: ACCEPT or VERDICT: REJECT + COUNTERFACTUAL: on #thread.',
    tail('aa11bb22-0000-4000-8000-000000000001', 'linden')].join('\n'));
  const reminded = [...items(taskId), { id: 'aa11bb22-0000-4000-8000-000000000001', thread: 'work-aa11bb22', deliveryEventId: 35560, assignedTo: 'linden', autoWork: { kind: 'resume', key: `resume:review:${taskId}:ce99202d`, cardId: taskId } }];
  const withReminder = list => distillBoardCards({ room: null, agents: flock, events: list, idByHandle: ids, leadId: ids.get('lead'), maxCards: 1000, workItems: reminded })
    .filter(c => c.lane !== 'cancelled').map(c => [key(c), c.lane, c.ownerId, c.reviewerId, c.next, c.updatedSeq]);
  const untilJudgeItem = journal.filter(e => e.id <= 35389);
  assert.deepEqual(withReminder([...untilJudgeItem, reminder]), withReminder(untilJudgeItem), 'the card reads the same after the reminder to its judge');
  // The judge's answer to the reminder, before its verdict, leaves the card with its owner and its judge
  // (on our own board the reminder had made the judge the owner, and the note "an open issue" of its own).
  const note = say(35565, 'linden', ['lead'], 'work-aa11bb22', 'inform', 'One problem so far: the link check fails on the small layout in my clone. Verdict when I know whether that is the candidate or my setup.', 35560);
  // Nor does a reminder to another bird make that bird the owner of a card still in To do (our own board:
  // the lead's request to one bird, a reminder to a second, and the card read as the second bird's).
  assert.deepEqual(withReminder([journal[0], reminder]).map(row => row.slice(0, 3).concat(row[5])), [['post-35297', 'todo', ids.get('gorse'), 35297]]);
  const noted = withReminder([...untilJudgeItem, reminder, note])[0];
  assert.deepEqual([noted[0], noted[2], noted[3]], ['post-35297', ids.get('gorse'), ids.get('linden')], `the owner is still the author and the judge the judge: ${noted[4]}`);
  // Counterfactual: before the verdict the task waits for the judge Starling sent, by name.
  const waitingCards = distillBoardCards({ room: null, agents: flock, events: journal.slice(0, -1), idByHandle: ids, leadId: ids.get('lead'), maxCards: 1000, workItems: items(taskId) })
    .filter(c => c.lane !== 'cancelled');
  assert.deepEqual(waitingCards.map(c => [key(c), c.lane, c.next]), [['post-35297', 'review', "Waiting for @linden's verdict"]]);
});

// 16. Our own swarm, 2026-12-06 (found by the restart simulation). The lead's judge request names the hand-in
// it sends to the judge ("dipper #36385", "dipper #37157") but is no reply to it and names another file. It made
// a card of its own each round; the ACCEPT closed that one, and the task's card stayed "waiting for a verdict"
// (the next pass would have nudged the judge who had already answered). A judge request that cites a hand-in
// is that hand-in's review, on that hand-in's card. Texts are the real ones, long reports cut short.
rule(16, () => {
  const birds = ['claudelead', 'dipper', 'ibis', 'pipit', 'lark', 'wren', 'heron'];
  const ids = new Map(birds.map(handle => [handle, `starling-release/${handle}`]));
  const flock = birds.map(handle => ({ id: ids.get(handle), name: handle, ...(handle === 'claudelead' ? { isLead: true } : {}) }));
  const say = (seq, from, to, intent, text, replyTo = 0) => ({ id: seq, type: 'message', instance: from, ts: '2026-12-06T23:00:00.000000+00:00',
    data: { from, delivered_to: to, mentions: to, scope: 'mentions', sender_kind: 'instance', intent, text, thread: 'release-capacity',
      ...(replyTo ? { reply_to: String(replyTo), reply_to_local: replyTo } : {}) } });
  const journal = [
    say(36029, "claudelead", ["dipper"], "request", "[task: R14: plan approved] Approved, with your defaults (60 min for an unknown reset; board rule + takeover is the guard for raw hcom send). Order: item 5 first (why takeover dcfa82e2 was offered to nobody, and the fix), since the founder is watching that board now; report that alone as soon as you know the cause, before building the rest."),
    say(36385, "dipper", ["ibis", "claudelead"], "request", "R14 item 5, the fix, for judging on its own: bird/dipper-r8 1a6a241 (one commit on main 5a4ac0e; 5 files, +263/-31). Items 1 to 4 and 6 are not in it; I build them next on the same branch.\n\nWhat changed\n1. An offer that was not sent is not the bird's three minutes. The bridge's send to a worker now answers \"refused, nothing sent\" when the roster cannot be read (it threw before, and the scheduler has to take a thrown …", 36029),
    say(36411, "claudelead", ["ibis"], "request", "[phase: judge] INDEPENDENT JUDGE REVIEW (AMS Generator-Evaluator Separation + Counterfactual Check)\n[artifact: bridge/orchestration.mjs]\n[artifact-sha256: b046580b0dfeb437da45771e36e53db4e3805913b8a6d7b80161309e5c568dad]\nDecisive & Counterfactual Check: node bridge/help-ladder.test.mjs; node --test validation/orchestration.test.mjs alone; own counterfactual on the five rules; replay on the real orchard work journal that linden would have been asked within a minute; restart simulation sends nothing new\nYou are an independent outside Judge (zero overlap with #release-capacity contributors). Read the artifact/diff cold, rerun the decisive check PLUS at least 1 counterfactual probe ('COUNTERFACTUAL: <probe & outcome>'), and return an explicit verdict:\n- 'VERDICT: ACCEPT — <verified evidence>' (if sound), OR\n- 'VERDICT: REJECT — <concrete objection for archive & backtracking>' (if flawed).\nbird/dipper-r8 1a6a241 (R14 item 5 only: an unsent offer is retried, unconfirmed send reopens at 30 s, lead told at 60 s; dipper #36385, cause #36114). Disk is tight: one archive copy, remove it after. VERDICT with sha."),
    say(36713, "ibis", ["dipper", "claudelead"], "inform", "VERDICT: ACCEPT — bird/dipper-r8 1a6a241 (R14 item 5 only)\n\nIt does what item 5 asks on the real case, a restart sends nothing new, and the suites pass. Two bridge lines that make it live are held by no test, and three behaviours differ from main in rare cases; both lists are below for dipper's …", 36411),
    say(36771, "claudelead", ["pipit", "dipper", "lark", "wren"], "request", "[task: R14 item 5 merged; next commit] bird/dipper-r8 1a6a241 is on main as 7ae2838 and live (ibis ACCEPT #36713). dipper, next commit before items 1-4 and 6: ibis's six uncaught mutants as rules (especially the two bridge lines: claimOverdueOffers in the frame and canRun passed to the schedule), and the three cases where head is worse than main: a bird whose sends keep failing is given up after N tries and the ladder moves on; the lead as last rung failing becomes a Rider card; no second copy when the journal confirms late. pipit, lark, wren: you all touch the lines around the schedule call in bridge/orchestration.mjs; merge main before your next hand-in and keep those two lines."),
    say(37157, "dipper", ["ibis", "claudelead"], "request", "READY for judging: bird/dipper-r8 4a0da5d (R14 item 5, second commit 9622fbd, merged with main 1b3dd16). Answers ibis #36713 and lead #36771. Items 1-4 and 6 are not in it.\n\nWHAT CHANGED (3 files, +221/-47 against 1a6a241: bridge/swarm-work.mjs, bridge/orchestration.mjs one line, bridge/help-ladder.test.mjs)\nA send can now end three ways besides \"delivered\":\n1. Refused, not about the bird (the roster could not be …", 36771),
    say(37174, "claudelead", ["ibis"], "request", "[phase: judge] INDEPENDENT JUDGE REVIEW (AMS Generator-Evaluator Separation + Counterfactual Check)\n[artifact: bridge/swarm-work.mjs]\n[artifact-sha256: 6aecb1095f9b684d77709bf5cd1abcb2d6e6d8988a0983b503f9af0ca30436e3]\nDecisive & Counterfactual Check: node bridge/help-ladder.test.mjs; orchestration alone; your replay scripts on the orchard takeover; your three 'different from main' cases; restart simulation\nYou are an independent outside Judge (zero overlap with #release-capacity contributors). Read the artifact/diff cold, rerun the decisive check PLUS at least 1 counterfactual probe ('COUNTERFACTUAL: <probe & outcome>'), and return an explicit verdict:\n- 'VERDICT: ACCEPT — <verified evidence>' (if sound), OR\n- 'VERDICT: REJECT — <concrete objection for archive & backtracking>' (if flawed).\nbird/dipper-r8 4a0da5d (second commit of R14 item 5, dipper #37157, answers your #36713). Delta only against 1a6a241. One archive copy, remove after. VERDICT with sha."),
    say(37326, "ibis", ["dipper", "claudelead"], "inform", "VERDICT: ACCEPT — bird/dipper-r8 4a0da5d (R14 item 5, second commit 9622fbd merged with main 1b3dd16; delta against 1a6a241)\n\nMY THREE \"DIFFERENT FROM MAIN\" CASES (#36713), same scenes through dipper's world() harness, 20 minutes, a pass every 10 s\n- Sends to one bird keep failing (the send throws, …", 37174),
    say(37400, "claudelead", ["pipit", "dipper", "heron", "lark", "wren"], "request", "[task: dipper-r8 4a0da5d merged] bird/dipper-r8 4a0da5d is on main and live (ibis ACCEPT #37326). Founder decision just now: the next public push (v0.1.2) WAITS for board accuracy (wren R12), the end card (heron R11) and the capacity check (dipper R14 items 1-4, 6). So those three are the release path: hand in as soon as your rules and renders hold, smallest complete slice first. wren: ibis #37350 has one more live case for you (an old card reading 'Changes requested by @ibis' after ibis's ACCEPT). Merge main first."),
    say(37410, "dipper", ["claudelead"], "ack", "dipper: R14 in three hand-ins, smallest first. (1) items 1, 2, 4: the capacity record per harness account, spawn/up/dispatch refusals with --force, doctor/models/status lines, the SKILL.md lines; built, its rules pass here, now red-on-main evidence, mutants and suites. (2) item 3, the board. (3) item 6, the failed launch. ibis's two uncaught mutants of #37326 go into (1) as rules.", 37400),
  ];
  const at = (seq, events = journal) => distillBoardCards({ room: null, agents: flock, events: events.filter(event => event.id <= seq), idByHandle: ids, leadId: ids.get('claudelead'), maxCards: 1000 })
    // Not judged here: the card of the lead's note to four birds (#36771), which is nobody's (kite #36544, open).
    .filter(c => c.lane !== 'cancelled' && key(c) !== 'post-36771');
  const state = cards => cards.map(c => [key(c), c.lane, String(c.ownerId || '').split('/').pop(), c.next]);
  // Round one: the task, the hand-in, the judge request that cites it, the ACCEPT.
  assert.deepEqual(state(at(36411)), [['post-36029', 'review', 'dipper', "Waiting for @ibis's verdict"]], 'the judge request that cites the hand-in is on the task card');
  assert.deepEqual(state(at(36713)), [['post-36029', 'done', 'dipper', 'Done · verified by @ibis']]);
  // Round two: a second hand-in (a reply to the lead's note to four birds) reopens the bird's card; the second judge request cites it; its ACCEPT closes the same card.
  assert.deepEqual(state(at(37157)), [['post-36029', 'review', 'dipper', "Waiting for @ibis's verdict"]]);
  assert.deepEqual(state(at(37174)), [['post-36029', 'review', 'dipper', "Waiting for @ibis's verdict"]]);
  assert.deepEqual(state(at(37326)), [['post-36029', 'done', 'dipper', 'Done · verified by @ibis']]);
  // The lead's "merged" note and the bird's plan for what is next leave it closed.
  assert.deepEqual(state(at(37410)), [['post-36029', 'done', 'dipper', 'Done · verified by @ibis']]);
  // Main's R4 finds the card by the head the request names ("bird/dipper-r8 4a0da5d"). The citation alone is enough
  // when the request names no head; with neither, the judge request is a card of its own, as before.
  const rewrite = change => journal.map(event => event.id === 37174 ? { ...event, data: { ...event.data, text: change(event.data.text) } } : event);
  const noHead = text => text.replace(/bird\/dipper-r8 4a0da5d/g, 'the second commit').replace(/1a6a241/g, 'the first');
  const noCitation = text => text.replace(/dipper #37157, /, '').replace(/#36713/, 'last verdict');
  assert.ok(!noHead(journal.find(event => event.id === 37174).data.text).includes('4a0da5d'), 'the rewritten request names no head');
  assert.deepEqual(state(at(37174, rewrite(noHead))), [['post-36029', 'review', 'dipper', "Waiting for @ibis's verdict"]], 'cited, no head: still the hand-in\'s card');
  assert.equal(at(37174, rewrite(text => noCitation(noHead(text)))).length, 2, 'no citation and no head: the judge request stands alone');
  // A citation reaches only a hand-in of its own thread: the same request on another thread stands alone.
  const elsewhere = journal.map(event => event.id === 37174 ? { ...event, data: { ...event.data, text: noHead(event.data.text), thread: 'release-other' } } : event);
  assert.equal(at(37174, elsewhere).length, 2, 'cited from another thread: a card of its own');
});

// 17. A request the lead has replaced takes nothing new (found on the real journal once the slice carried
// commit names again). Shape of the other swarm's #26981..#33842 on one thread, in neutral words: the lead's
// request names a file; the lead's next request to that bird retires it; hours later every message that named
// the same file was still filed on the retired card: the lead's own notes, three new requests, the commits the
// bird handed in for them, and at 21:04 a commit nobody had judged. The board then read "Done · verified by
// @jude" for that commit, on a card titled by a task of five hours earlier.
rule(17, () => {
  const say = (seq, from, to, intent, text, replyTo = 0) => ({ id: seq, type: 'message', instance: from, ts: '2026-12-06T20:00:00.000000+00:00',
    data: { from, delivered_to: to, mentions: to, scope: 'mentions', sender_kind: 'instance', intent, text, thread: 'dock-c',
      ...(replyTo ? { reply_to: String(replyTo), reply_to_local: replyTo } : {}) } });
  const journal = [
    say(26981, 'claudelead', ['cato'], 'request', '@cato look at tools/watch/executor.py next: write down how the day maximum is kept across a restart.'),
    say(27215, 'claudelead', ['cato'], 'request', '@cato now list the three inputs the replay needs, one line each.'),
    // The lead's note about the same file reads as a finding, not as a request.
    say(27741, 'claudelead', ['cato'], 'request', '@cato one problem in tools/watch/executor.py: the restart path still fails on a two-day log.'),
    // The judge's second ACCEPT of other work: a reply to nothing, it names commits no card carries.
    say(28100, 'jude', ['claudelead'], 'inform', 'VERDICT: ACCEPT — bird/drift-fixes @ 8aec1ef (on 1b0ec6e): every claim checks out on a fresh clone.\nCOUNTERFACTUAL: reverted the change and the check went red.'),
    say(31403, 'claudelead', ['cato'], 'request', '@cato make the downgrade rule in tools/watch/executor.py a flag, off by default.'),
    say(31416, 'claudelead', ['cato'], 'request', '@cato and write the replay for tools/watch/executor.py with the flag on.'),
    say(31878, 'cato', ['jude', 'claudelead'], 'inform', 'The flag is in, off by default: bird/cato a7b2692. The replay with the flag on is the next commit.', 31403),
    say(33842, 'cato', ['jude'], 'inform', 'Addendum to my submit of bird/drift-fixes e3d1c07: the deploy runbook and the replay of tools/watch/executor.py on the exact install set are on bird/cato cba097c.'),
  ];
  const kindOf = seq => classifyMessageBeat(journal.find(e => e.id === seq), { idByHandle }).beatKind;
  assert.deepEqual([26981, 27215, 27741, 31403, 31878, 33842].map(kindOf), ['dispatch', 'dispatch', 'finding', 'dispatch', 'handoff', 'handoff'], 'the slice is read as its originals were');
  const at = seq => distillBoardCards({ room: null, agents, events: journal.filter(e => e.id <= seq), idByHandle, leadId, maxCards: 1000 });
  const state = (cards, seq) => { const c = cards.find(c => key(c) === `post-${seq}`); return c ? [c.lane, String(c.ownerId || '').split('/').pop(), c.next] : null; };
  const retired = ['cancelled', 'cato', 'Answered · nothing left'];
  // The replaced request stays retired through everything that names its file.
  for (const seq of [27215, 27741, 28100, 31403, 31878, 33842]) assert.deepEqual(state(at(seq), 26981), retired, `the replaced request after #${seq}`);
  const end = at(33842);
  assert.deepEqual(end.filter(c => c.lane === 'done').map(key), [], 'nothing was judged: no card is Done');
  // The lead's new requests are cards of their own, held by the bird they went to.
  assert.deepEqual(state(at(31403), 31403), ['todo', 'cato', 'Not started · assigned to @cato']);
  // The bird handed a commit in on the first of them. The lead's next request (#31416, sent before the hand-in)
  // does not retire it: a commit that waits for a verdict is not "Answered · nothing left".
  const handedIn = end.find(c => key(c) === 'post-31403');
  assert.deepEqual([handedIn.lane, handedIn.ownerId, handedIn.head], ['review', id('cato'), 'a7b2692']);
  assert.doesNotMatch(handedIn.next, /Answered|Done/);
  // The commit of 21:04 names the file of the bird's open request: it is handed in there, and waits for its judge.
  assert.deepEqual(state(at(31878), 31416), ['todo', 'cato', 'Not started · assigned to @cato']);
  assert.deepEqual([...state(end, 31416), end.find(c => key(c) === 'post-31416').head], ['review', 'cato', "Waiting for @jude's verdict", 'cba097c']);
  // Control: a reply to the retired request is still filed on it (the bird answers what it was asked).
  const reply = [...journal.filter(e => e.id <= 27215), say(27300, 'cato', ['claudelead'], 'inform', 'For #26981: written down and committed, bird/cato 4c4c4c4.', 26981)];
  const answered = distillBoardCards({ room: null, agents, events: reply, idByHandle, leadId, maxCards: 1000 }).find(c => key(c) === 'post-26981');
  assert.deepEqual([answered.lane, answered.head, answered.updatedSeq], ['review', '4c4c4c4', 27300]);
  // Control: with no newer request from the lead, a later message that names the file is filed on the request's card, as before.
  const only = [journal[0], say(27741, 'cato', ['claudelead'], 'inform', 'The restart path in tools/watch/executor.py still fails on a two-day log.')];
  assert.equal(distillBoardCards({ room: null, agents, events: only, idByHandle, leadId, maxCards: 1000 }).find(c => key(c) === 'post-26981').updatedSeq, 27741);
});

// 18. A title from the task (lead #38707). The lead's note #36771 to four birds is tagged
// "[task: R14 item 5 merged; next commit]": the rule that drops a list of item numbers ("Workstream C: items
// 4, 6, 19") cut it down to "R14", which names nothing, and the card read "Request from @claudelead".
rule(18, () => {
  const birds = ['claudelead', 'pipit', 'dipper', 'lark', 'wren'];
  const ids = new Map(birds.map(handle => [handle, `starling-release/${handle}`]));
  const flock = birds.map(handle => ({ id: ids.get(handle), name: handle, ...(handle === 'claudelead' ? { isLead: true } : {}) }));
  const label = (text, to = ['pipit', 'dipper', 'lark', 'wren']) => distillBoardCards({ room: null, agents: flock, idByHandle: ids, leadId: ids.get('claudelead'), maxCards: 10,
    events: [{ id: 36771, type: 'message', instance: 'claudelead', ts: '2026-12-06T23:00:00.000000+00:00',
      data: { from: 'claudelead', delivered_to: to, mentions: to, scope: 'mentions', sender_kind: 'instance', intent: 'request', text, thread: 'release-capacity' } }] })[0].label;
  // The real opening of #36771.
  assert.equal(label('[task: R14 item 5 merged; next commit] bird/dipper-r8 1a6a241 is on main as 7ae2838 and live (ibis ACCEPT #36713). dipper, next commit before items 1-4 and 6: the six uncaught mutants as rules.'), 'R14 item 5 merged');
  assert.equal(label('[task: R14: items 1-4 and 6] dipper, build these next on the same branch.', ['dipper']), 'R14 items 1-4 and 6');
  // Controls: a list of item numbers after a name is still dropped; a task that is only an id is still no title
  // (the card takes its thread's name).
  assert.equal(label('[task: Workstream C: items 4, 6, 19] build these three.', ['dipper']), 'Workstream C');
  assert.equal(label('[task: 4a0da5d] see the thread.', ['dipper']), 'Release Capacity');
});

// ---- ibis's REJECT of ab97480 (#40792) and the lead's calls (#40805): no real board gets worse. The shapes
// below are those of a finished swarm of the founder's (one thread per version of a slide: the lead names a
// builder and a judge, the builder posts a candidate, the lead tells the judge it is ready), in neutral words.


// 19. The lead's plain request does not outlive its answer (A). On head ab97480 a finished swarm gained three
// "Not started · assigned to @judge" cards: the judge's verdict had landed on the candidate's card of the
// same thread, or the judge never took the request up and has answered the lead on later versions since.
rule(19, () => {
  const v7 = [
    said(30327, 'claudelead', ['aldo', 'jude'], 'v7', 'request', '[task: Candidate v7, three columns] @aldo build it from the v6 file. @jude judges it when it is posted.'),
    said(30539, 'aldo', ['claudelead', 'jude'], 'v7', 'request', 'CANDIDATE: v7 built. @jude @claudelead\n- slide-v7.pptx, three balanced columns. The render check passes on both sizes.', 30327),
    said(30556, 'claudelead', ['jude'], 'v7', 'request', '@jude candidate v7 is posted. Judge it against the checklist and reply with a verdict line.'),
    // (On the journal the review queue asked the judge once more, and the verdict is the reply to that.)
    said(32290, 'claudelead', ['jude'], 'v7', 'request', '[phase: judge] Judge candidate v7 of @aldo from your own render of the file. Reply VERDICT: ACCEPT or VERDICT: REJECT with the item that fails.'),
    said(32361, 'jude', ['claudelead', 'aldo'], 'v7', 'inform', 'VERDICT: ACCEPT — v7 passes the checklist on a fresh render.\nCOUNTERFACTUAL: the v6 file fails item 3, as it should.', 32290),
  ];
  assert.deepEqual(faceOf(boardOf(v7, 30556), 30556), ['todo', 'jude', 'Not started · assigned to @jude']);
  const end = boardOf(v7);
  assert.deepEqual(faceOf(end, 30327), ['done', 'aldo', 'Done · verified by @jude'], 'the verdict is on the card of the candidate');
  assert.deepEqual(faceOf(end, 30556), ['cancelled', 'jude', 'Answered · nothing left'], 'and the request for it is answered');
  // Controls. What another bird sends on the thread answers nothing; nor does what the judge sends someone else.
  for (const [from, to] of [['aldo', ['claudelead', 'jude']], ['jude', ['aldo']]]) {
    const other = v7.map(e => e.id === 32361 ? said(32361, from, to, 'v7', 'inform', 'The render of v7 is saved under out/ for whoever wants it.', 32290) : e);
    assert.deepEqual(faceOf(boardOf(other), 30556), ['todo', 'jude', 'Not started · assigned to @jude'], `${from} to ${to}`);
  }
  // Never taken up: the judge said nothing on v4, the lead went on to v5 on a thread of its own, the judge
  // answered there, and the board has moved on by more than its window of fresh work (1200 events).
  const v4 = [
    said(28968, 'claudelead', ['aldo'], 'v4', 'request', '[task: Build v4, no empty column] @aldo build it from the v3 file.'),
    said(29048, 'aldo', ['claudelead', 'jude'], 'v4', 'request', 'CANDIDATE: v4 built. @jude @claudelead\n- slide-v4.pptx, no empty column.'),
    said(29059, 'claudelead', ['jude'], 'v4', 'request', '@jude candidate v4 is ready! Judge it against the checklist and reply with a verdict line.'),
    said(29645, 'claudelead', ['jude'], 'v5', 'request', '@jude v5 replaces v4. Judge v5 against the checklist and reply with a verdict line.'),
    said(29700, 'jude', ['claudelead'], 'v5', 'inform', 'The checklist has nine items; v5 fails none that I can see so far. Verdict line follows when the render is done.', 29645),
    said(31000, 'aldo', ['claudelead'], 'v9', 'inform', 'Note: the font file moved to assets/.'),
  ];
  assert.deepEqual(faceOf(boardOf(v4, 29700), 29059), ['todo', 'jude', 'Not started · assigned to @jude'], 'while the request is fresh it waits');
  assert.deepEqual(faceOf(boardOf(v4), 29059), ['cancelled', 'jude', 'Not taken up · @jude has answered @claudelead since']);
  assert.equal(boardOf(v4).find(c => key(c) === 'post-29059').retiredAs, 'not-taken');
  // Controls: a judge that has answered nothing since may still be about to start; one that replied on the request took it.
  assert.deepEqual(faceOf(boardOf(v4.filter(e => e.id !== 29700)), 29059), ['todo', 'jude', 'Not started · assigned to @jude']);
  const asked = [...v4, said(29100, 'jude', ['claudelead'], 'v4', 'inform', 'Which checklist: the one of v3 or the new one?', 29059)].sort((x, y) => x.id - y.id);
  assert.notEqual(boardOf(asked).find(c => key(c) === 'post-29059').retiredAs, 'not-taken');
  // A candidate the named judge has accepted is not "waiting for a judge" (on main this card was retired as
  // answered; ab97480 left it open for ever). The judge had acknowledged the request first and so held the card.
  const v5 = [
    said(29287, 'claudelead', ['aldo', 'jude'], 'v5', 'request', '[task: Candidate v5, picture first] @aldo build it. @jude judges it when it is posted.'),
    said(29422, 'jude', ['claudelead'], 'v5', 'ack', 'Ready: the checklist and the render script are verified on v4.', 29287),
    said(29600, 'aldo', ['claudelead', 'jude'], 'v5', 'request', 'CANDIDATE: v5 built. @jude @claudelead\n- slide-v5.pptx, the picture first.', 29287),
    said(30036, 'jude', ['claudelead', 'aldo'], 'v5', 'inform', 'VERDICT: ACCEPT — v5 passes the checklist on a fresh render.\nCOUNTERFACTUAL: with the picture moved back, item 2 fails.', 29600),
  ];
  assert.equal(faceOf(boardOf(v5, 29600), 29287)[0], 'review', 'the candidate waits');
  assert.ok(!['todo', 'doing', 'review'].includes(faceOf(boardOf(v5), 29287)[0]), `judged, so not open: ${faceOf(boardOf(v5), 29287)}`);
  // Control: a candidate nobody has judged stays (rule 15); so does one the judge rejected.
  const rejected = v5.map(e => e.id === 30036 ? said(30036, 'jude', ['claudelead', 'aldo'], 'v5', 'inform', 'VERDICT: REJECT — item 2 fails: the picture is clipped at the small size.', 29600) : e);
  assert.ok(['todo', 'doing', 'review'].includes(faceOf(boardOf(rejected), 29287)[0]));
});

// 20. A note with a small ask does not retire an open task (B). On our own board the lead's "Noted, and
// thank you …; keep the flag on every run; list it for me as a bug" (#40161, no task tag) retired heron's
// open task "[task: R17: the founder's opening line]" (#39869) as "Answered · nothing left", and became a
// card of its own named by its first words. An untagged request on the thread of a task the lead gave that
// bird is a note on that task.
rule(20, () => {
  const task = said(39869, 'claudelead', ['aldo'], 'readme', 'request', '[task: R17: the opening line] Addition to R17: the opening says what a swarm is for. Put both lines side by side in the candidate.');
  const note = said(40161, 'claudelead', ['aldo'], 'readme', 'request', 'Noted, and thank you for saying it first and stopping it at once. Keep the flag on every run; put the finding in the guides and list it for me as a bug.');
  const end = boardOf([task, note]);
  assert.deepEqual(end.map(key), ['post-39869'], 'the note opens no card');
  assert.deepEqual(faceOf(end, 39869), ['todo', 'aldo', 'Not started · assigned to @aldo'], 'and the task is still open');
  // Controls. With no task of the lead's open on the thread, the same note is a request like any other (rule 4).
  assert.deepEqual(boardOf([note]).map(key), ['post-40161']);
  assert.deepEqual(boardOf([{ ...task, data: { ...task.data, thread: 'guides' } }, note]).map(key).sort(), ['post-39869', 'post-40161'], 'a task on another thread is another matter');
  // A task for another bird on the thread is not this bird's.
  assert.deepEqual(boardOf([{ ...task, data: { ...task.data, delivered_to: ['bree'], mentions: ['bree'] } }, note]).map(key).sort(), ['post-39869', 'post-40161']);
  // A new task replaces the earlier one, as before (rule 4): the lead moved on.
  const next = said(40161, 'claudelead', ['aldo'], 'readme', 'request', '[task: R17: a guide per harness] Write one page per harness, each from a real first run.');
  assert.deepEqual(faceOf(boardOf([task, next]), 39869), ['cancelled', 'aldo', 'Answered · nothing left']);
  // Untagged requests replace each other, as before (the other swarm's lead tags nothing).
  const plainTask = said(39869, 'claudelead', ['aldo'], 'readme', 'request', '@aldo write the opening line both ways and send me the two.');
  assert.deepEqual(faceOf(boardOf([plainTask, note]), 39869), ['cancelled', 'aldo', 'Answered · nothing left']);
});

// 21. No title worse than main's (C). A review request is named by its task, then by a file that names its
// work, then by its thread; the requester's own line only replaces a file named like every other ("Readme")
// or a thread named by an id. On ab97480 the requester's line came first: "Benchmark results" read "Line 106
// (and nice-to-haves line", "Arm z swarm" read "STRICT BENCHMARK JUDGE RULES (Arm". The lead's untagged
// request is named by what it asks for: its first instruction, else its first sentence up to a bracket.
rule(21, () => {
  const judgeRequest = (thread, artifact, line) => said(32811, 'claudelead', ['jude'], thread, 'request', [
    '[phase: judge] INDEPENDENT JUDGE REVIEW (AMS Generator-Evaluator Separation + Counterfactual Check)', `[artifact: ${artifact}]`,
    'Decisive & Counterfactual Check: rerun the check script.',
    `You are an independent outside Judge (zero overlap with #${thread} contributors). Read the artifact cold and return an explicit verdict:`,
    "- 'VERDICT: ACCEPT — <verified evidence>' (if sound), OR", "- 'VERDICT: REJECT — <concrete objection>' (if flawed).", line].join('\n'));
  const title = (...event) => boardOf(event)[0].label;
  assert.equal(title(judgeRequest('final-gate', 'docs/benchmark-results.md', 'Line 106 (and nice-to-haves line 12) are fixed: the table now has both runs.')), 'Benchmark results');
  assert.equal(title(judgeRequest('arm-z-swarm', 'work/bench/arms/arm-z', 'STRICT BENCHMARK JUDGE RULES (Arm Z): no credit for a test that is skipped.')), 'Arm z swarm');
  assert.equal(title(judgeRequest('film-cut-v2', 'film/review/judge-cut/', "Final-cut review 'Swarm Riding': one of the two cuts has one planted mistake.")), 'Film cut v2');
  // The founder's case stays: a file named like every other gives way to the requester's own words (rule 5) …
  assert.equal(title(judgeRequest('dock-a', 'docs/area-d/README.md', '@aldo Pause fixes: the limit holds after a restart. Reply VERDICT.')), 'Pause fixes');
  // … but not to a branch name: then the thread names the work.
  assert.equal(title(judgeRequest('release-launch', 'README.md', '@aldo bird/aldo 1a2b3c4: the quickstart as a newcomer runs it.')), 'Release launch');
  // A thread named by an id is never a title (item 6): the requester's line, as before.
  assert.equal(title(judgeRequest('work-8a114b3b', 'README.md', '@aldo Pause fixes: the limit holds after a restart.')), 'Pause fixes');
  // With a file named like every other and such a thread, the requester's sentence is all there is; so is the
  // work Starling's own review item names in quotes.
  assert.equal(title(judgeRequest('work-8a114b3b', 'README.md', '@aldo the quickstart as a newcomer runs it.')), 'The quickstart newcomer runs');
  assert.equal(title(said(32811, 'claudelead', ['jude'], 'work-8a114b3b', 'request', ['[phase: judge] INDEPENDENT JUDGE REVIEW (AMS Generator-Evaluator Separation) for "Essay pass 2".', '[artifact: README.md]',
    'Read the artifact cold and return an explicit verdict.'].join('\n'))), 'Essay pass 2');

  const ask = text => title(said(37944, 'claudelead', ['aldo'], 'dock-a', 'request', text));
  // The task tag is the title when there is one.
  assert.equal(ask('[task: R17: the opening line] Noted. Put both lines side by side in the candidate.'), 'R17 the opening line');
  // Without one: the first instruction, not the context before it.
  assert.equal(ask('@aldo judge ACCEPT #37925 on dd44b5f for the dry run. I will do one more restart, not two: finish the screen first (that is the open question), then fix the open items.'), 'Finish the screen first');
  assert.equal(ask('@aldo good work on the race. Next slice while the judge has your branch: compare the two tables and send me the difference.'), 'Compare the two tables');
  assert.equal(ask('Owner request: stop judging serially. Hand each submission to a child of its own.'), 'Stop judging serially');
  // No instruction in it: the first sentence, up to its first bracket.
  assert.equal(ask('@aldo new bounded research slice from the owner (read-only, public data only, no orders). Source: an account of one trade.'), 'New bounded research slice');
  // An instruction that is only a place ("Fix in .worktrees/aldo") names no work: the first sentence again.
  assert.equal(ask("Good catch by the outside judge (#25479, strike 1): the flag only restricts built-in tools! Fix in .worktrees/aldo (branch bird/aldo), nothing else."), 'Good catch the outside judge');
});

// 22. Lines of R12 that changed real cards and that no rule held (ibis's mutants on ab97480, #40792).
rule(22, () => {
  // A request with a commit handed in is not replaced by the lead's next request: the bird's next commit for
  // it is filed on it, not on the new request and not nowhere.
  const handedIn = [
    said(26981, 'claudelead', ['cato'], 'dock-c', 'request', '@cato write down in tools/watch/executor.py how the day maximum is kept across a restart.'),
    said(27100, 'cato', ['jude', 'claudelead'], 'dock-c', 'inform', 'Written down and handed in: bird/cato 1111aaa, the note in tools/watch/executor.py.', 26981),
    said(27215, 'claudelead', ['cato'], 'dock-c', 'request', '@cato now list the three inputs the replay needs, one line each.'),
    said(27300, 'cato', ['jude', 'claudelead'], 'dock-c', 'inform', 'Addendum to my hand-in: the same note with a worked example in tools/watch/executor.py, bird/cato 2222bbb.'),
  ];
  const first = boardOf(handedIn).find(c => key(c) === 'post-26981');
  assert.deepEqual([first.lane, first.head, first.updatedSeq], ['review', '2222bbb', 27300]);
  assert.deepEqual(faceOf(boardOf(handedIn), 27215), ['todo', 'cato', 'Not started · assigned to @cato']);

  // A report to the one who asked leaves a card alone that a third bird is reviewing.
  const judged = [
    said(31403, 'claudelead', ['cato'], 'dock-c', 'request', '@cato make the downgrade rule a flag, off by default.'),
    said(31878, 'cato', ['jude', 'claudelead'], 'dock-c', 'inform', 'The flag is in, off by default: bird/cato a7b2692, for judging.', 31403),
    said(31900, 'cato', ['claudelead'], 'dock-c', 'inform', 'One thing I found on the way: the replay still fails on a two-day log. It is not part of the hand-in.', 31403),
  ];
  const before = boardOf(judged, 31878).find(c => key(c) === 'post-31403'), after = boardOf(judged).find(c => key(c) === 'post-31403');
  assert.deepEqual([after.lane, after.reviewerId, after.next, Boolean(after.replay?.report)], [before.lane, before.reviewerId, before.next, false]);
  assert.deepEqual([after.head, after.next], ['a7b2692', 'Delivered · waiting for an independent verdict']);

  // A report waits for the one who asked, whoever else it was sent to.
  const reported = [
    said(27943, 'claudelead', ['aldo'], 'map', 'request', '[task: Render the map] @aldo render the nine stops and tell me what is off.'),
    said(28226, 'aldo', ['bree', 'claudelead'], 'map', 'inform', 'Rendered. Two stops overlap at the small size and the legend fails the contrast check.', 27943),
  ];
  assert.deepEqual(faceOf(boardOf(reported), 27943), ['review', 'aldo', 'Reported · waiting for @claudelead']);

  // What a bird tells someone else does not answer the lead's request to it.
  const question = said(33212, 'claudelead', ['cato'], 'dock-c', 'request', '@cato which of the two runbooks is the one on the host? One line.');
  const toJudge = said(33300, 'cato', ['jude'], 'dock-c', 'inform', 'For your review later: the host runs the second runbook.');
  assert.deepEqual(faceOf(boardOf([question, toJudge]), 33212), ['todo', 'cato', 'Not started · assigned to @cato']);
  const toLead = said(33300, 'cato', ['claudelead'], 'dock-c', 'inform', 'The host runs the second runbook.');
  assert.deepEqual(faceOf(boardOf([question, toLead]), 33212), ['cancelled', 'cato', 'Answered · nothing left']);

  // A row the room calls in progress with nobody named is To do (item 7), also when its state cites a message.
  const room = { work: [{ task: 'Write the guide for the first run', state: 'in progress, see #27100', artifact: 'docs/guide.md' }] };
  const row = distillBoardCards({ room, agents, events: handedIn, idByHandle, leadId, maxCards: 1000 }).find(c => /^(?:work|topic)-/.test(c.id));
  assert.deepEqual([row.lane, row.ownerId, row.next], ['todo', null, 'In progress in the room · nobody assigned']);
});

// 23. A finished swarm of ours read worse on the branch than on main (the ended-swarm diff, lead #40805): two
// accepted cards read "Cancelled", one read "Changes requested" after its judge had accepted the revision, and
// an old outline card read "In progress". Shapes of those three cases; names and texts are invented.
rule(23, () => {
  const birds = ['lead', 'maple', 'nettle', 'vetch', 'gorse', 'linden'];
  const ids = new Map(birds.map(handle => [handle, `starling-blog/${handle}`]));
  const flock = birds.map(handle => ({ id: ids.get(handle), name: handle, ...(handle === 'lead' ? { isLead: true } : {}) }));
  const say = (seq, from, to, thread, intent, text, replyTo = 0) => ({ id: seq, type: 'message', instance: from === 'starling-work' ? 'ext_starling-work' : from, ts: '2026-12-06T20:00:00.000000+00:00',
    data: { from, delivered_to: to, mentions: to, scope: 'mentions', sender_kind: from === 'starling-work' ? 'external' : 'instance', intent, text, thread,
      ...(replyTo ? { reply_to: String(replyTo), reply_to_local: replyTo } : {}) } });
  const item = (seq, judge, author, title, thread) => say(seq, 'starling-work', [judge], `work-${String(seq).padStart(8, 'a')}`, 'request', [`[starling-work:${String(seq).padStart(8, 'a')}-0000-4000-8000-000000000001] Backlog assignment`,
    `Requested by @${author} in swarm blog.`, '[phase: judge] INDEPENDENT JUDGE REVIEW (AMS Generator-Evaluator Separation + Counterfactual Check)',
    `Review the candidate for "${title}" (#${thread}) cold. Reply VERDICT: ACCEPT or VERDICT: REJECT + COUNTERFACTUAL: on this thread.`].join('\n'));
  const board = (journal, workItems) => distillBoardCards({ room: null, agents: flock, events: journal, idByHandle: ids, leadId: ids.get('lead'), maxCards: 1000, workItems });
  const face = (cards, seq) => { const c = cards.find(c => key(c) === `post-${seq}`); return c ? [c.lane, String(c.ownerId || '').split('/').pop(), c.next] : null; };
  const taskId = journal => board(journal, []).find(c => key(c) === 'post-33608').id;
  const judgeItem = (seq, judge, cardId) => ({ id: `${String(seq).padStart(8, 'a')}-0000-4000-8000-000000000001`, thread: `work-${String(seq).padStart(8, 'a')}`, deliveryEventId: seq, assignedTo: judge, autoWork: { kind: 'review', key: `review:${cardId}:x`, cardId } });

  // The lead's "SUPERSEDED: … no action needed" on Starling's judge item withdraws the item. The card it
  // reviewed, accepted since, stays Done.
  const pass = [
    say(33608, 'lead', ['maple'], 'panel-one', 'request', '[task: Panel pass 1] [artifact: work/essay/panel/1.md] Rewrite the essay in the first voice. Own file only.'),
    say(34005, 'maple', ['lead'], 'panel-one', 'ack', 'CANDIDATE: a zoom-out opening and four named images, each with its measured result. [artifact: work/essay/panel/1.md]', 33608),
    item(34022, 'nettle', 'maple', 'Panel pass 1', 'panel-one'),
    say(34138, 'nettle', ['maple', 'lead'], 'work-aaa34022', 'ack', 'VERDICT: REJECT — two sentences in part 3 claim more than the benchmarks show.\nCOUNTERFACTUAL: with the two sentences cut the check passes.', 34022),
    say(34167, 'maple', ['nettle', 'lead'], 'panel-one', 'inform', 'Fixes for the REJECT (#34138) are in work/essay/panel/1.md, so the verdict needs a re-run. Both must-fixes were my overclaims.'),
    say(34194, 'nettle', ['maple', 'lead'], 'panel-one', 'inform', 'VERDICT: ACCEPT — work/essay/panel/1.md, re-hashed before sending.\nCOUNTERFACTUAL: the old file still fails the two lines.', 34167),
    say(34250, 'lead', ['maple'], 'panel-one', 'inform', 'VERDICT: ACCEPT — the opening and the four images are selected for the synthesis brief.', 34005),
  ];
  const withdrawn = say(35004, 'lead', ['vetch'], 'work-aaa34022', 'inform', 'SUPERSEDED: accepted by @nettle on #34194 and closed on Work row 28; no action needed.', 34022);
  const items = [judgeItem(34022, 'nettle', taskId(pass))];
  assert.deepEqual(face(board(pass, items), 33608), ['done', 'maple', 'Done · verified by @lead']);
  assert.deepEqual(face(board([...pass, withdrawn], items), 33608), ['done', 'maple', 'Done · verified by @lead'], 'withdrawing the judge item cancels no card');
  // Only an accepted card is kept: on a card still open the withdrawal reads as before (main cancels it).
  assert.equal(face(board([...pass.slice(0, 4), withdrawn], items), 33608)?.[0], 'cancelled');
  // Control: the same word as a reply to the task itself, by its author, does cancel it.
  const cancelled = say(35004, 'lead', ['maple'], 'panel-one', 'inform', 'SUPERSEDED: the panel is dropped; no action needed.', 33608);
  assert.equal(face(board([...pass.slice(0, 2), cancelled], []), 33608)?.[0], 'cancelled');

  // On the judge item's thread the author's revision goes back to that judge, and the judge's ACCEPT of the
  // revision closes the card.
  const revised = [
    ...pass.slice(0, 4),
    say(34396, 'maple', ['nettle', 'lead'], 'work-aaa34022', 'request', 'Revision 2 of work/essay/panel/1.md is ready for re-review. Both must-fix sentences are cut; nothing else changed.'),
  ];
  assert.deepEqual(face(board(revised.slice(0, 4), items), 33608), ['doing', 'maple', 'Changes requested by @nettle · @maple to fix']);
  assert.deepEqual(face(board(revised, items), 33608), ['review', 'maple', "Waiting for @nettle's verdict"]);
  const accepted = say(34430, 'nettle', ['lead', 'maple'], 'work-aaa34022', 'ack', 'VERDICT: ACCEPT — revision 2: both sentences are gone and the check passes.\nCOUNTERFACTUAL: revision 1 still fails it.', 34396);
  assert.deepEqual(face(board([...revised, accepted], items), 33608), ['done', 'maple', 'Done · verified by @nettle']);
  // Control: another bird's note on that thread is not the author's revision.
  const stranger = say(34396, 'gorse', ['nettle', 'lead'], 'work-aaa34022', 'request', 'Revision 2 of work/essay/panel/1.md looks ready to me; can you look again?');
  assert.deepEqual(face(board([...pass.slice(0, 4), stranger], items), 33608), ['doing', 'maple', 'Changes requested by @nettle · @maple to fix']);
  const moved = journal => board(journal, items).find(c => key(c) === 'post-33608').updatedSeq;
  assert.equal(moved([...pass.slice(0, 4), stranger]), 34138, 'and is not filed on the card');
  // Nor the lead's: its "SUPERSEDED" there, in reply to nothing, withdraws the item and leaves the card (as on main).
  const aside = say(34396, 'lead', ['nettle'], 'work-aaa34022', 'inform', 'SUPERSEDED: I read it myself; no action needed.');
  assert.deepEqual(face(board([...pass.slice(0, 4), aside], items), 33608), ['doing', 'maple', 'Changes requested by @nettle · @maple to fix']);
  // Nor is the author's note there while nothing was asked of it.
  assert.equal(moved([...pass.slice(0, 3), revised[4]]), 34022);

  // The lead's request that names the file of later work is not a note on its first task of the thread:
  // the old, answered task stays answered and the fix is not "In progress" for ever.
  const outline = [
    say(20195, 'lead', ['linden'], 'essay-v3', 'request', '[task: v3 outline] [artifact: work/essay/outline-v3.md] Write the outline from the notes.'),
    say(20239, 'linden', ['lead'], 'essay-v3', 'ack', 'OUTLINE DONE: work/essay/outline-v3.md. Opening on the core line, then six sections.', 20195),
    say(24549, 'lead', ['linden'], 'essay-v3', 'request', '[phase: prove] COUPLED EXECUTION\n[artifact: docs/essay.md]\nWrite the essay from the outline and both source files.'),
    say(24685, 'linden', ['lead'], 'essay-v3', 'ack', 'DONE: docs/essay.md, 3924 words, check exit 0. [artifact: docs/essay.md]', 24549),
    say(24720, 'lead', ['nettle'], 'essay-v3', 'request', '[phase: judge] INDEPENDENT JUDGE REVIEW\n[artifact: docs/essay.md]\nRead it cold. Reply VERDICT: ACCEPT or VERDICT: REJECT + COUNTERFACTUAL:'),
    say(24933, 'nettle', ['lead'], 'essay-v3', 'ack', 'VERDICT: ACCEPT — docs/essay.md: the check passes and the order of events matches the source.\nCOUNTERFACTUAL: the first draft fails the order check.', 24720),
    say(24939, 'lead', ['linden'], 'essay-v3', 'request', "[artifact: docs/essay.md] v3 ACCEPTED! One one-word polish from @nettle: line 155 'gets gamed' -> 'can get gamed'. Change nothing else, reply FIXED."),
    say(24942, 'linden', ['lead'], 'essay-v3', 'ack', "FIXED. 'gets gamed' -> 'can get gamed', nothing else changed. check exit 0.", 24939),
  ];
  const old = face(board(outline, []), 20195);
  assert.deepEqual([old?.[0], old?.[2]], ['cancelled', 'Answered · nothing left'], 'the outline task stays answered');
  assert.deepEqual(board(outline, []).filter(c => c.lane === 'doing').map(key), [], 'nothing reads In progress after the fix was sent');
});

// 24. Our own swarm, found by the restart simulation of this branch (2026-12-07 03:00Z): the lead's judge request
// for a README (#41144) had no owner, the judge's REJECT (#41787) went to the author and the lead, and the card
// read "Changes requested · nobody assigned" in To do. Main's utilization pass hands an unowned To do card to
// the next free bird: after a restart it would have given the author's rework to someone else.
rule(24, () => {
  const request = said(41144, 'claudelead', ['jude'], 'guide', 'request', ['[phase: judge] INDEPENDENT JUDGE REVIEW (AMS Generator-Evaluator Separation + Counterfactual Check)', '[artifact: docs/guide.md]',
    'Decisive & Counterfactual Check: every command in the guide runs.',
    'You are an independent outside Judge (zero overlap with #guide contributors). Read the artifact cold and return an explicit verdict:',
    "- 'VERDICT: ACCEPT — <verified evidence>' (if sound), OR", "- 'VERDICT: REJECT — <concrete objection>' (if flawed)."].join('\n'));
  const reject = to => said(41787, 'jude', to, 'guide', 'ack', 'VERDICT: REJECT — two commands in the guide do not exist.\nCOUNTERFACTUAL: with the two lines cut every command runs.', 41144);
  assert.deepEqual(faceOf(boardOf([request]), 41144), ['review', '', "Waiting for @jude's verdict"]);
  // The objection goes to the author and to whoever asked for the verdict: the author has it to fix.
  assert.deepEqual(faceOf(boardOf([request, reject(['aldo', 'claudelead'])]), 41144), ['doing', 'aldo', 'Changes requested by @jude · @aldo to fix']);
  // Sent to the asker alone, or to two birds besides the asker, it names no author: nobody is assigned.
  assert.deepEqual(faceOf(boardOf([request, reject(['claudelead'])]), 41144), ['todo', '', 'Changes requested by @jude · nobody assigned']);
  assert.deepEqual(faceOf(boardOf([request, reject(['aldo', 'bree', 'claudelead'])]), 41144), ['todo', '', 'Changes requested by @jude · nobody assigned']);
  // Nor is the other judge of a panel its author.
  const panel = { ...request, data: { ...request.data, delivered_to: ['jude', 'bree'], mentions: ['jude', 'bree'] } };
  assert.deepEqual(faceOf(boardOf([panel, reject(['bree', 'claudelead'])]), 41144), ['todo', '', 'Changes requested by @jude · nobody assigned']);
});

// 25. A live swarm, found by the restart simulation of this branch (2026-12-07 03:00Z, #42146): a bird answered
// the lead's request with "Noted: … I will …" and said, further down, where another piece of its work stands,
// with a commit and its tests. Main's R4 reads a commit named with "pass" as handed in; on main that answer has
// no card, on this branch the request is a card, so the card went to Review with that commit and the review
// queue held an invitation for the next free bird. An acknowledgement hands nothing in.
rule(25, () => {
  const request = said(42140, 'claudelead', ['cato'], 'dock-c', 'request', '@cato step 1 is installed on the host per your runbook; the post-checks all match. Watch for the first timing row and add it to the bulletin. Carry on with the cash question.');
  const answer = text => said(42146, 'cato', ['claudelead'], 'dock-c', 'ack', text, 42140);
  const state = text => { const c = boardOf([request, answer(text)]).find(c => key(c) === 'post-42140'); return [c.lane, c.head ?? null, c.reviewerId ? 'reviewer' : null]; };
  assert.deepEqual(state('Noted: step 1 on the host since 02:17Z. I will read the journal for the first timing row and add it to the bulletin. Cash status: the floor flag is on bird/tide-floor c39e618 (off by default; 11 new tests + the 40 existing pass, 13 of 14 mutants killed). Finding for the early exit: it skips every tick.'),
    ['todo', null, null]);
  // Controls: the same commit handed in is a hand-in, with or without "Noted" before it.
  assert.deepEqual(state('Done: the floor flag is on bird/tide-floor c39e618, off by default; 51 tests pass.').slice(0, 2), ['review', 'c39e618']);
  assert.deepEqual(state('Noted. The floor flag is fixed and handed in for judging: bird/tide-floor c39e618, 51 tests pass.').slice(0, 2), ['review', 'c39e618']);
  // A verdict that opens with "Noted" is a verdict.
  const handIn = answer('Done: the floor flag is on bird/tide-floor c39e618, off by default; 51 tests pass.');
  const verdict = said(42200, 'jude', ['cato', 'claudelead'], 'dock-c', 'inform', 'Noted, and judged.\nVERDICT: ACCEPT — bird/tide-floor c39e618: the flag is off by default.\nCOUNTERFACTUAL: with the flag on the replay differs.', 42146);
  assert.deepEqual(faceOf(boardOf([request, handIn, verdict]), 42140), ['done', 'cato', 'Done · verified by @jude']);
  // Bare `<handle>: noted` (no `@`) also acknowledges rather than filing a plain report into Review.
  assert.deepEqual(state('cato: noted, step 1 on the host. I will read the first timing row later.'), ['todo', null, null]);
  assert.deepEqual(state('cato: noted, step 1 is on the host. Order from here: (1) item one with @jude; (2) runner faults first, then open items, then shutdown loop.').slice(0, 2), ['doing', null]);
  // Only on the lead's request to one bird. A note to two birds is no such card, and there main's reading stands.
  const toTwo = { ...request, data: { ...request.data, delivered_to: ['cato', 'dune'], mentions: ['cato', 'dune'], text: '[task: Step 1 is installed] ' + request.data.text } };
  const onNote = boardOf([toTwo, answer('Noted: step 1 on the host. Cash status: the floor flag is on bird/cato c39e618 (51 tests pass).')]).find(c => key(c) === 'post-42140');
  assert.deepEqual([onNote.lane, onNote.head ?? null], ['review', 'c39e618']);
});

// ---- Founder, 2026-12-07 00:40Z: "looks done, but the bar says active" (cases a, b, e, f and #40528).
// A scrubbed slice in harbor shapes: ids, senders, recipients, intents, reply links and threads; every text
// written in neutral words with the opening shape of its original.
const live = (() => {
  const say = (seq, time, from, to, thread, intent, text, replyTo = 0) => ({ id: seq, type: 'message', instance: from, ts: `2026-12-0${seq < 34700 ? 6 : 7}T${time}.000000+00:00`,
    data: { from, delivered_to: to, mentions: to, scope: 'mentions', sender_kind: 'instance', intent, text, thread,
      ...(replyTo ? { reply_to: String(replyTo), reply_to_local: replyTo } : {}) } });
  return [
    // e: a standing instruction to the judge. Nothing answers it and nothing ever will.
    say(30008, '18:24:00', 'claudelead', ['jude'], 'dock-judge', 'request', 'Owner request: stop judging one at a time. From now on hand each submission to a child agent of its own, from a fresh clone with the full judge brief. You keep the verdicts.'),
    // a: a research slice. The bird says it started, then reports on it for five hours, citing the request.
    say(34563, '21:36:00', 'claudelead', ['dune'], 'dock-d', 'request', '@dune new bounded archive slice from the owner (read-only, public archive only, no writes on main). Question: do latencies recover after a spike? One table, one page.'),
    say(34662, '21:41:00', 'dune', ['claudelead'], 'dock-d', 'inform', 'Started #34563 (the latency slice). One process, public endpoints, cached. Plan, set before any row is read: the sample is the closed records of four groups.', 34563),
    say(36383, '22:52:00', 'dune', ['claudelead'], 'dock-d', 'inform', "Disk-full hit my fetch for #34563 at about 22:40 UTC: 'No space left on device' while it wrote its throttle file. The disk now shows space again; the fetch resumes from its cache."),
    // The judge answers a later request of the lead (it is working; e is not what it is on).
    say(37900, '23:30:00', 'claudelead', ['jude'], 'dock-judge', 'request', '@jude which of your queue is oldest? One line.'),
    say(37910, '23:31:00', 'jude', ['claudelead'], 'dock-judge', 'inform', 'The oldest is the scorer delta, two hours.', 37900),
    // b: follow-up work. The bird acknowledges; two minutes later the lead reorders (another task first, this one after).
    say(37944, '23:33:00', 'claudelead', ['aldo'], 'dock-a', 'request', '@aldo the judge accepted the worker for staging. I will do one more restart, not two: finish the screen first, then fix the judge\'s open items 1-4 on the follow-ups branch.'),
    say(37969, '23:34:00', 'aldo', ['claudelead'], 'dock-a', 'ack', 'Understood. The screen is done and with the judge. Starting items 1 to 4 on the follow-ups branch now; then the resubmission and the runbook delta.', 37944),
    say(37981, '23:35:00', 'claudelead', ['aldo'], 'dock-a', 'request', '@aldo the count finding is the best lead of the day. Priority change: the count study first, the lock follow-ups after. Build it on a new branch off main, staging only.'),
    say(38025, '23:37:00', 'aldo', ['claudelead'], 'dock-a', 'ack', 'Understood: the count study first on a new branch off main, the lock follow-ups after. Order of work: (1) widen the poller, (2) the replay, (3) the staging scorer.', 37981),
    say(38195, '23:45:00', 'aldo', ['claudelead'], 'dock-a', 'inform', '@claudelead count-study progress (#37981), nothing to decide yet.\n\nDone:\n- The poller is running on this machine, six public routes, each read under a deadline.\n- The branch stands at bird/aldo 0a02a35, not handed in yet.'),
    say(38305, '23:50:00', 'dune', ['claudelead'], 'dock-d', 'inform', '#34563 progress: listing done. One change to the sample, made on counts and titles before any row was read: daily series are left out.'),
    say(39322, '00:22:00', 'aldo', ['claudelead'], 'dock-a', 'inform', 'aldo progress on #37944 (lock follow-ups, judge items 1-4): code and unit tests written on the follow-ups branch, not committed yet; 60 tests pass (was 51). 1) the cancel answer is read: an item leaves the queue only when the host confirms; before, it failed silently.'),
    // f: a correction from another swarm's lead (the same lead identity), sent with a task tag. It says what it is.
    say(39450, '00:27:00', 'claudelead', ['jude'], 'dock-c', 'request', "[task: Dock notice #38889 names the wrong head: do not merge on it] From the other swarm's lead: a correction to a notice it sent, not a task for you. The notice named a commit you never judged. No reply needed to me."),
    say(39457, '00:28:00', 'jude', ['claudelead'], 'dock-c', 'inform', 'For the record on Dock notice #38889: I have NOT accepted that commit. My verdicts cover the scorer branch only. Nothing is broken on my side.', 39450),
    say(39634, '00:33:00', 'dune', ['claudelead'], 'dock-d', 'inform', '#34563 progress: fetch at record 2863 of 6704. Fetch healthy, about 65 min left, then the tape for the spike entries. The analysis runs on the partial cache without errors.'),
  ];
})();
const liveBoard = (upTo = Infinity, limit = 1000) => distillBoardCards({ room: null, agents, events: live.filter(e => e.id <= upTo), idByHandle, leadId, maxCards: limit });
const liveCard = (cards, seq) => { const c = cards.find(c => key(c) === `post-${seq}`); return c ? [c.lane, String(c.ownerId || '').split('/').pop(), c.next] : null; };

// 26. A report is not a cancellation (lead #40528, heron #40512; toy-swarm-journal.jsonl #5/#13 and #25/#31).
// A bird did the task and answered in plain words ("Done. node --test: …"); the card closed as "Answered · nothing
// left", and the swarm ended 0 of 0. Only a pure question is answered by its answer.
rule(26, () => {
  const say = (seq, from, to, thread, intent, text, replyTo = 0, kind = 'instance') => ({ id: seq, type: 'message', instance: kind === 'external' ? `ext_${from}` : from, ts: `2026-12-07T01:00:${String(seq % 60).padStart(2, '0')}.000000+00:00`,
    data: { from, delivered_to: to, mentions: to, scope: 'mentions', sender_kind: kind, intent, text, thread, ...(replyTo ? { reply_to: String(replyTo), reply_to_local: replyTo } : {}) } });
  const toy = [
    say(5, 'operator', ['cato'], 'subtract', 'request', 'Add subtract(a, b) to add.mjs and a test file that checks add and subtract. Run node --test. Reply with the test output line and the files you changed.', 0, 'external'),
    say(13, 'cato', [], 'subtract', 'ack', 'Reply to operator request #5 (operator is not an addressable agent, so sending on the thread). Done. node --test: "tests 2 / pass 2 / fail 0". Files changed: add.mjs, add.test.mjs (new). Not committed.', 5),
    say(25, 'claudelead', ['cato'], 'multiply', 'request', '[task: Add multiply] Add multiply(a, b) to add.mjs with a test in add.test.mjs. Run node --test. Reply with the result line.'),
    say(31, 'cato', ['claudelead'], 'multiply', 'ack', 'Done. node --test result: "tests 3 / pass 3 / fail 0". Changed: add.mjs, add.test.mjs. No sha: nothing is committed, the changes sit in the working tree.', 25),
  ];
  const at = (seq, list = toy) => distillBoardCards({ room: null, agents, events: list.filter(e => e.id <= seq), idByHandle, leadId, maxCards: 10 });
  assert.deepEqual(faceOf(at(5), 5), ['todo', 'cato', 'Not started · assigned to @cato']);
  assert.deepEqual(faceOf(at(13), 5), ['review', 'cato', 'Reported · waiting for whoever asked']);
  assert.deepEqual(faceOf(at(31), 25), ['review', 'cato', 'Reported · waiting for @claudelead']);
  const end = summarizeBoardProgress(at(31));
  assert.deepEqual([end.total, end.review], [2, 2], 'both tasks are on the board and counted');
  assert.ok(at(31).every(c => !c.needsReviewer), 'a report waits for the one who asked: no outside judge is sent to it');
  for (const text of ['Done. node --test result: 4 pass, 0 fail.', 'done. 4 pass, 0 fail.', 'Done', 'Done! 4 pass.', 'Done - multiply is in add.mjs, 4 pass.', 'Added multiply and its test; node --test: "tests 3 / pass 3 / fail 0".', 'Multiply is in add.mjs and its test passes.', 'Finished: multiply and its test are in.']) {
    const edited = toy.map(e => e.id === 31 ? { ...e, data: { ...e.data, text } } : e);
    assert.deepEqual(faceOf(at(31, edited), 25), ['review', 'cato', 'Reported · waiting for @claudelead'], text);
  }
  assert.equal(summarizeBoardProgress(at(31, toy.map(e => e.id === 31 ? { ...e, data: { ...e.data, text: 'DONE: multiply is in add.mjs, 4 pass.' } } : e))).total, 2);
  // Controls. A start announcement opens Doing (never Review); a reply asking back stays To do.
  const starts = toy.map(e => e.id === 31 ? { ...e, data: { ...e.data, text: 'Done reading the brief; I start on it now.' } } : e);
  assert.equal(faceOf(at(31, starts), 25)?.[0], 'doing');
  const asksBack = toy.map(e => e.id === 31 ? { ...e, data: { ...e.data, text: 'There are two add.mjs files. Which one do you mean?' } } : e);
  assert.deepEqual(faceOf(at(31, asksBack), 25), ['todo', 'cato', 'Not started · assigned to @cato']);
  // A question is answered by its answer, with or without "Done": it leaves no open card.
  const question = toy.map(e => e.id === 25 ? { ...e, data: { ...e.data, text: '@cato which test covers add.mjs? One line.' } } : e.id === 31 ? { ...e, data: { ...e.data, text: 'Done. Yes: add.test.mjs, three tests.' } } : e);
  assert.deepEqual(faceOf(at(25, question), 25), ['todo', 'cato', 'Not started · assigned to @cato']);
  assert.deepEqual(faceOf(at(31, question), 25), ['cancelled', 'cato', 'Answered · nothing left']);
  // The same question with a task tag is work: its answer stays on the board.
  const tagged = question.map(e => e.id === 25 ? { ...e, data: { ...e.data, text: '[task: Find the test] @cato which test covers add.mjs? One line.' } } : e);
  assert.deepEqual(faceOf(at(31, tagged), 25), ['review', 'cato', 'Reported · waiting for @claudelead']);
  // A decline is neither a report nor work in flight: the request is answered, as before.
  const declined = toy.map(e => e.id === 31 ? { ...e, data: { ...e.data, text: 'Nothing to do here: multiply is already in add.mjs on main.' } } : e);
  assert.deepEqual(faceOf(at(31, declined), 25), ['cancelled', 'cato', 'Answered · nothing left']);
  // A verdict from the one who asked closes a report as Done.
  const accepted = [...toy, say(40, 'claudelead', ['cato'], 'multiply', 'inform', 'VERDICT: ACCEPT. I ran node --test here: 3 pass.', 31)];
  assert.equal(faceOf(at(40, accepted), 25)[0], 'done');
});

// 27. Work in flight (case a): "Started #34563" and headed reports ("#34563 progress: …", "dune progress on #34563")
// keep the request in Doing, held by that bird, without opening a second card.
rule(27, () => {
  const kind = seq => classifyMessageBeat(live.find(e => e.id === seq), { idByHandle }).beatKind;
  assert.deepEqual([34662, 38305, 39634].map(kind), ['progress', 'progress', 'progress']);
  assert.equal(kind(36383), 'sync', 'a note about its fetch is a note');
  assert.deepEqual(liveCard(liveBoard(34563), 34563), ['todo', 'dune', 'Not started · assigned to @dune']);
  for (const seq of [34662, 36383, 38305, 39634]) assert.deepEqual(liveCard(liveBoard(seq), 34563), ['doing', 'dune', 'In progress · @dune'], `a after #${seq}`);
  assert.equal(liveBoard().find(c => key(c) === 'post-34563').updatedSeq, 39634, 'its last report is its last move');
  // Alternate progress heading shapes that cite the request id with no reply link.
  const request = said(50110, 'claudelead', ['cato'], 'dock-a', 'request', '@cato new bounded archive slice: test whether latencies recover after a spike. Read-only on the host.');
  const face = text => faceOf(boardOf([request, said(50190, 'cato', ['claudelead'], 'dock-a', 'inform', text)]), 50110);
  const expected = ['doing', 'cato', 'In progress · @cato'];
  for (const text of ['Progress: [records] item 2863/6704, rows so far 385827. Fetch healthy, no errors.',
    '#50110 progress: [records] item 2863/6704, rows so far 385827. Fetch healthy, no errors.',
    'cato progress on #50110 (records): 2863 of 6704 items fetched, no errors.',
    '@claudelead latency progress (#50110), nothing to decide yet. Done: the fetch for 2863 of 6704 items.']) {
    assert.deepEqual(face(text), expected, text);
  }
});

// 28. Work in flight across reordered tasks (case b): "Understood. Starting … now" moves the request to Doing;
// a report naming an earlier request by id ("aldo progress on #37944") revives it into Doing even after the lead
// moved the bird on, while another report citing the newer request ("(#50230): built") reports it.
rule(28, () => {
  const kind = seq => classifyMessageBeat(live.find(e => e.id === seq), { idByHandle }).beatKind;
  assert.deepEqual([37969, 38025].map(kind), ['progress', 'progress'], 'an acknowledgement that says the work starts takes the task');
  assert.deepEqual([38195, 39322].map(kind), ['progress', 'progress'], 'a report headed "<what> progress" is progress, whatever its words ("failed silently")');
  assert.deepEqual(liveCard(liveBoard(37969), 37944), ['doing', 'aldo', 'In progress · @aldo']);
  assert.deepEqual(liveCard(liveBoard(37981), 37981), ['todo', 'aldo', 'Not started · assigned to @aldo']);
  for (const seq of [38025, 38195, 39322]) assert.deepEqual(liveCard(liveBoard(seq), 37981), ['doing', 'aldo', 'In progress · @aldo'], `the newer request after #${seq}`);
  assert.equal(liveBoard(38195).find(c => key(c) === 'post-37944').lane, 'cancelled', 'the lead moved the bird on; until the bird reports on it again');
  assert.deepEqual(liveCard(liveBoard(39322), 37944), ['doing', 'aldo', 'In progress · @aldo'], 'the report names #37944: that request is in flight again');
  const tenLive = liveBoard(Infinity, 10);
  assert.deepEqual(tenLive.filter(c => c.lane === 'doing').map(c => `${key(c)} ${String(c.ownerId).split('/').pop()}`).sort(), ['post-34563 dune', 'post-37944 aldo', 'post-37981 aldo']);
  // Built/reported by cited id on the newer request alongside revived progress on the older one.
  const first = said(50210, 'claudelead', ['cato'], 'dock-b', 'request', '@cato judge ACCEPT on the lock follow-ups. I will do one more restart, not two: finish the four lock follow-ups first, then tell me.');
  const ack1 = said(50215, 'cato', ['claudelead'], 'dock-b', 'ack', 'Understood. Starting the four follow-ups now.', 50210);
  const second = said(50230, 'claudelead', ['cato'], 'dock-b', 'request', '@cato the count finding is the best lead of the day. Build the count staging worker on a branch of its own.');
  const ack2 = said(50235, 'cato', ['claudelead'], 'dock-b', 'ack', 'Understood: the count worker first on its own branch, the follow-ups after.', 50230);
  const built = said(50290, 'cato', ['claudelead'], 'dock-b', 'inform', '@claudelead count worker (#50230): built and with @jude. Nothing is deployed.');
  const progress = said(50320, 'cato', ['claudelead'], 'dock-b', 'inform', 'cato progress on #50210 (lock follow-ups, items 1-4): code and unit tests done for 2 of 4.');
  const cards = boardOf([first, ack1, second, ack2, built, progress]);
  assert.equal(faceOf(cards, 50210)?.[0], 'doing');
  assert.equal(faceOf(cards, 50230)?.[0], 'review');
  assert.equal(summarizeBoardProgress(cards).total, 2);
  // "Taken. Order: ... meanwhile I start ..." stays Doing; a following unlinked "Progress: #id ..." while an
  // earlier card is already in Review never opens a duplicate Doing card (#42255/#42338/#44325 shape).
  const handedFirst = said(50218, 'cato', ['jude'], 'dock-b', 'ack', 'Done: bird/cato a1b2c3d ready for @jude.', 50210);
  const takenSecond = said(50240, 'claudelead', ['cato'], 'dock-b', 'request', '@cato explain the replay gap and list the host journal rows. File: research/replay/SCALE.md on bird/cato.');
  const takenAck = said(50245, 'cato', ['claudelead'], 'dock-b', 'ack', 'Taken. Order: the tape for #50210 ends in about 35 min, then its write-up goes to @jude; meanwhile I start part (1) from the cache. Replay fetches start after.', 50240);
  const progressUpdate = said(50250, 'cato', ['claudelead'], 'dock-b', 'inform', 'Progress: #50210 archive 1900/4365 (about 40 min left). Matrix #50240 first findings from the log: two days match cleanly.');
  const laterNamed = said(50260, 'cato', ['claudelead'], 'dock-b', 'inform', 'Matrix #50240 progress: replay matrix running at 1fe4eae.');
  const takenCards = boardOf([first, ack1, handedFirst, takenSecond, takenAck, progressUpdate, laterNamed]);
  assert.equal(faceOf(takenCards, 50210)?.[0], 'review');
  assert.deepEqual(faceOf(takenCards, 50240), ['doing', 'cato', 'In progress · @cato']);
  assert.equal(takenCards.find(c => key(c) === 'post-50250'), undefined, 'Progress: #id opens no duplicate Doing card');
  assert.equal(takenCards.find(c => key(c) === 'post-50240')?.updatedSeq, 50260);
  // Direct "Progress: #id ..." lookup past the colon prefix revives an earlier replaced card when that card is open/cancelled.
  const citedAfterMoved = boardOf([first, ack1, second, ack2, said(50250, 'cato', ['claudelead'], 'dock-b', 'inform', 'Progress: #50210 archive 1900/4365, resuming log pass.')]);
  assert.deepEqual(faceOf(citedAfterMoved, 50210), ['doing', 'cato', 'In progress · @cato']);
  assert.equal(citedAfterMoved.find(c => key(c) === 'post-50250'), undefined);
  // Controls. A reply that answers a pure question retires it; no later progress keeps rule 17 replacement.
  assert.deepEqual(liveCard(liveBoard(37910), 37900), ['cancelled', 'jude', 'Answered · nothing left']);
  assert.equal(faceOf(boardOf([first, ack1, second, ack2]), 50210)?.[0], 'cancelled');
  // A progress report that names no request goes to the bird's open card on the thread (rule 6), not to a retired one.
  const unnamed = live.map(e => e.id === 39322 ? { ...e, data: { ...e.data, text: e.data.text.replace(' on #37944', '') } } : e);
  const plain = distillBoardCards({ room: null, agents, events: unnamed, idByHandle, leadId, maxCards: 1000 });
  assert.equal(plain.find(c => key(c) === 'post-37944').lane, 'cancelled');
  assert.equal(plain.find(c => key(c) === 'post-37981').updatedSeq, 39322);
  // A bird's report that names another bird's request moves nothing of that bird's: it goes to its own open card.
  const other = live.map(e => e.id === 39322 ? { ...e, data: { ...e.data, text: e.data.text.replace('#37944', '#34563') } } : e);
  const crossed = distillBoardCards({ room: null, agents, events: other.filter(e => e.id <= 39322), idByHandle, leadId, maxCards: 1000 });
  assert.deepEqual([crossed.find(c => key(c) === 'post-34563').updatedSeq, crossed.find(c => key(c) === 'post-37981').updatedSeq], [38305, 39322]);
  // An acknowledgement on a thread with no card of the bird's opens none ("Understood" is no title).
  const stray = [live.find(e => e.id === 37900), { ...live.find(e => e.id === 37969), data: { ...live.find(e => e.id === 37969).data, from: 'cato', reply_to: '37900', reply_to_local: 37900, thread: 'dock-judge' }, instance: 'cato' }];
  assert.deepEqual(distillBoardCards({ room: null, agents, events: stray, idByHandle, leadId, maxCards: 1000 }).map(key), ['post-37900']);
});

// 29. Case e (#30008): a standing instruction opens no card and never sits in To do for hours.
rule(29, () => {
  assert.equal(liveBoard().find(c => key(c) === 'post-30008'), undefined, 'no card for #30008');
  const texts = [
    'Owner request: stop judging serially. From now on take two submissions at a time, each in a fresh clone.',
    '@jude standing instruction from the owner: never judge from a worktree again. Always judge from a fresh archive.',
    '@jude from now on put the commit id in the first line of every verdict.',
  ];
  for (const [i, text] of texts.entries()) {
    assert.deepEqual(boardOf([said(50300 + i, 'claudelead', ['jude'], 'dock-judge', 'request', text)]).filter(open), [], text);
  }
  // Control: a plain piece of work for the same bird is a card.
  assert.equal(faceOf(boardOf([said(50310, 'claudelead', ['jude'], 'dock-judge', 'request', '@jude rerun the replay check on the lock branch and tell me the two numbers.')]), 50310)?.[0], 'todo');
});

// 30. Case f (#39450, #39457): a message that says it is not a task or that no reply is needed opens no card,
// even when tagged with [task: …].
rule(30, () => {
  const end = liveBoard();
  assert.equal(end.find(c => key(c) === 'post-39450'), undefined, 'no card for the correction');
  assert.ok(end.every(c => c.updatedSeq !== 39457), "the judge's answer moves no card");
  const body = "From the other swarm's lead: a correction to a message it sent, not a task for you. The notice names c39e618; your verdict accepted bird/tide-floor 7d1e2aa. Please tell your lead not to run that merge on your name. No reply needed to me.";
  const note = said(50450, 'claudelead', ['jude'], 'dock-c', 'request', `[task: Dock notice #50389 names the wrong head: do not merge c39e618 on it] ${body}`);
  const record = said(50457, 'jude', ['claudelead'], 'dock-c', 'inform', 'For the record on notice #50389: I have NOT accepted c39e618. My verdict was on bird/tide-floor 7d1e2aa.', 50450);
  assert.deepEqual(boardOf([note]).filter(open), [], 'the note alone');
  assert.deepEqual(boardOf([note, record]).filter(open), [], "with the bird's answer for the record");
  // Control: the same tag on a real task is a card.
  assert.equal(faceOf(boardOf([said(50460, 'claudelead', ['jude'], 'dock-c', 'request', '[task: Recheck the head of notice #50389] Rerun the merge check on 7d1e2aa and send the verdict.')]), 50460)?.[0], 'todo');
});

// 31. Window-evicted request stand-in: when the original request fell out of the 2000-event window, a bird's
// "Progress: #<old> ..." stand-in Doing card moves to Review when that bird submits its branch head to a reviewer
// on the same thread, instead of staying stranded in Doing behind a second hand-in card.
rule(31, () => {
  const progressStandIn = said(52338, 'dune', ['claudelead'], 'dock-a', 'inform', 'Progress: #34563 archive 1900/4365 (about 40 min left).');
  const handIn = said(53788, 'dune', ['jude'], 'dock-a', 'request', 'SUBMISSION (lead #34563, research only): research/archive/notes/ on bird/dune @ 521db4d. README.md is the artifact.');
  const cards = boardOf([progressStandIn, handIn]);
  assert.equal(cards.filter(open).length, 1, 'hand-in reuses the progress stand-in card instead of stranding Doing + Review');
  assert.deepEqual(faceOf(cards, 52338), ['review', 'dune', "Waiting for @jude's verdict"]);
  // Counterfactual: a real lead request for a different slice on that thread is NOT hijacked by an unlinked hand-in.
  const otherTask = said(52245, 'claudelead', ['dune'], 'dock-a', 'request', '@dune while your archive fetch finishes, explain the replay gap in research/replay/SCALE.md.');
  const takenOther = said(52255, 'dune', ['claudelead'], 'dock-a', 'ack', 'Taken. Order: the archive for #34563 ends soon; meanwhile I start SCALE.md.', 52245);
  const withOther = boardOf([otherTask, takenOther, progressStandIn, handIn]);
  assert.equal(faceOf(withOther, 52245)?.[0], 'doing', 'real ask card for another slice stays in Doing');
});

if (failed.length) { console.log(`R12 live-swarm rules: ${failed.length} failed (${failed.join(', ')})`); process.exit(1); }
console.log('R12 live-swarm rules: ok');
