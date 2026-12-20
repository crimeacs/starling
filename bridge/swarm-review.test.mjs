// R4 (founder, 2026-12-06): a card that waits in Review gets its judge from inside the swarm,
// without the lead doing anything. These rules run the real board adapter, the real work journal
// and the real scheduler; only the transport (send) is a stub that writes the delivered message
// into the journal the way hcom does.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { classifyMessageBeat, distillBoardCards, settleBoard } from '../adapter/visual-beats.mjs';
import { parseAmsSignal } from '../adapter/ams.mjs';
import { changeRequest, createRequest, createSwarmScheduler, createWorkStore, planAssignments, projectWork, reconcileBoardUtilization, reconcileTakeovers } from './swarm-work.mjs';
import { createOrchestration } from './orchestration.mjs';
import { buildDemoSnapshot, compileFixture, loadFixture } from './demo-server.mjs';
import { callsRider, cardTitle, claimReviewNotices, createMergeReceipts, needsReviewer, projectReviews, reconcileReviews, reviewInvitation, reviewKey, reviewNoticesDue } from './swarm-review.mjs';

const failed = [];
const rules = [];
const rule = (name, check) => rules.push([name, check]);

const SWARM = 'edit';
const id = handle => `starling-${SWARM}/${handle}`;
const STARTED = '2026-12-06T14:00:00.000Z';

/** A small swarm: a lead, and birds on two providers. `say` appends to the journal as hcom would. */
function swarm(birds = { wick: 'claude', sable: 'claude', tarn: 'claude', vire: 'codex' }) {
  const dir = mkdtempSync(join(tmpdir(), 'starling-review-'));
  const store = createWorkStore(dir);
  const events = [];
  let seq = 100;
  const say = (from, to, text, { thread, replyTo, intent = 'inform', external = false } = {}) => {
    const ev = { id: ++seq, type: 'message', instance: external ? `ext_${from}` : from, ts: new Date(Date.UTC(2026, 11, 6, 14, 0, seq)).toISOString(),
      data: { from, delivered_to: [].concat(to), text, intent, sender_kind: external ? 'external' : 'instance', ...(thread ? { thread } : {}),
        ...(replyTo ? { reply_to: String(replyTo), reply_to_local: replyTo } : {}) } };
    events.push(ev);
    return ev.id;
  };
  const handles = ['lead', ...Object.keys(birds)];
  const agents = handles.map(handle => ({ id: id(handle), name: handle, isLead: handle === 'lead', state: 'listening', sessionId: `s-${handle}`,
    provider: birds[handle] === 'codex' ? 'Codex' : 'Claude Code', capacity: { state: 'ok' } }));
  const idByHandle = new Map(handles.map(handle => [handle, id(handle)]));
  const workers = Object.entries(birds).map(([handle, provider]) => ({ handle, target: handle, provider, sessionId: `s-${handle}`, state: 'listening',
    agent: agents.find(agent => agent.id === id(handle)) }));
  let merged = null;
  const entry = { id: SWARM, goal: { startedAt: STARTED }, lead: { agentId: id('lead') }, stage: { agents, board: [], lifecycle: { state: 'live' } } };
  /** One bridge frame: rebuild the board from the journal, then bring the review items in line with it. */
  const frame = () => {
    entry.stage.board = distillBoardCards({ room: null, agents, events, idByHandle, maxCards: 40, mergedHeads: merged });
    const requests = reconcileReviews(store, entry, store.load(), { workers, events, lead: 'lead' });
    entry.stage.work = projectWork({ entry, workers, requests });
    const { board, queue } = projectReviews(entry, requests);
    return { requests, board, queue, reviews: requests.filter(item => item.review) };
  };
  const sent = [];
  const schedule = createSwarmScheduler({
    store, refresh: () => {},
    send: async message => {
      sent.push(message);
      const eventId = say(message.sender, message.target, message.body, { thread: message.thread, intent: message.intent, external: true });
      return { event_id: eventId, delivered_to: [message.target] };
    },
  });
  const dispatch = () => schedule({ entry, workers, events, canDispatch: () => true });
  const card = origin => entry.stage.board.find(item => item.id.split('.')[0] === `post-${origin}`);
  return { dir, store, events, say, agents, workers, entry, frame, dispatch, sent, card, setMerged: value => { merged = value; },
    close: () => rmSync(dir, { recursive: true, force: true }) };
}

/** The lead asks @owner for work on a thread and the owner delivers a head on its own branch. */
function deliver(s, owner = 'wick', head = '216edd9', thread = 'edit-E', task = 'Drop rider alert issue') {
  const asked = s.say('lead', owner, `[task: ${task}] [artifact: docs/launch/good-first-issues.md] Do it and reply with the sha.`, { thread, intent: 'request' });
  const delivered = s.say(owner, 'lead', `Done as asked: ${head} on bird/${owner}. Two issues remain in the list, which is fine.`, { thread, replyTo: asked });
  return { asked, delivered };
}

rule('one review item per card and per submitted head, opened without the lead', async s => {
  const { asked } = deliver(s);
  const first = s.frame();
  assert.equal(first.reviews.length, 1);
  const [item] = first.reviews;
  assert.deepEqual([item.type, item.state, item.requestedBy, item.thread, item.review.head, item.review.card, item.review.title],
    ['review', 'open', 'wick', 'edit-E', '216edd9', `post-${asked}`, 'Drop rider alert issue']);
  assert.equal(s.frame().reviews.length, 1, 'a second frame opens nothing new');
  assert.equal(s.frame().reviews[0].id, item.id);
  // The same card at a new head is a new review; the old item closes as redelivered.
  s.say('wick', 'lead', 'One more fix: 2eedef3 on bird/wick, on top of 216edd9.', { thread: 'edit-E', replyTo: asked });
  const again = s.frame().reviews;
  assert.deepEqual(again.map(r => [r.review.head, r.state, r.review.outcome]), [['216edd9', 'done', 'redelivered'], ['2eedef3', 'open', undefined]]);
});

rule('only a card with a submitted head or an artifact opens a review', async s => {
  // A question and its answer land in Review on main's rules too, but there is nothing to judge.
  const asked = s.say('lead', 'tarn', '[task: Which parser] Tell me which parser reads the Work table.', { thread: 'q', intent: 'request' });
  s.say('tarn', 'lead', 'HANDOFF: it is parseProjectRoom.', { thread: 'q', replyTo: asked });
  const { reviews } = s.frame();
  const card = s.card(asked);
  assert.deepEqual([card.lane, card.waitingOn, Boolean(card.head), card.hasDeliverable], ['review', 'review', false, false]);
  assert.equal(needsReviewer(card), false);
  assert.equal(reviews.length, 0);
  assert.equal(needsReviewer({ ...card, hasDeliverable: true }), true, 'an artifact is something to judge');
  assert.equal(needsReviewer({ ...card, head: 'abc1234' }), true);
  // "!" without a head is the owner's own report of an open issue, or a Blocked row of the Work
  // table: nothing was submitted, so nobody is asked to judge it. With a head it is a delivery.
  assert.equal(needsReviewer({ ...card, hasDeliverable: true, badge: '!' }), false);
  assert.equal(needsReviewer({ ...card, head: 'abc1234', badge: '!' }), true);
  for (const state of [{ lane: 'doing', waitingOn: 'rework' }, { waitingOn: 'merge' }, { lane: 'done', waitingOn: null }, { workType: 'human' }, { ownerId: null }]) {
    assert.equal(needsReviewer({ ...card, head: 'abc1234', ...state }), false, JSON.stringify(state));
  }
});

rule('judges a person chose keep the card while one of them is in the swarm', async s => {
  deliver(s);
  const [card] = (s.frame(), s.entry.stage.board);
  const agents = new Map(s.agents.map(agent => [agent.id, agent]));
  const chosen = { ...card, replay: { ...card.replay, judgeIds: [id('vire')] } };
  assert.equal(needsReviewer(chosen, { agents, lead: 'lead' }), false);
  agents.set(id('vire'), { ...agents.get(id('vire')), state: 'inactive' });
  assert.equal(needsReviewer(chosen, { agents, lead: 'lead' }), true, 'a judge that left does not hold the card');
  assert.equal(needsReviewer({ ...chosen, replay: { ...chosen.replay, autoReview: true } }, { agents: new Map(s.agents.map(a => [a.id, a])), lead: 'lead' }), true,
    "Starling's own earlier invitation is not a person's choice");
});

rule('the judge is a free bird that did not work on the card: a bird already judging first, then another provider', async s => {
  deliver(s);                                                    // wick (claude) owns the card
  const { reviews } = s.frame();
  const pick = (item, idle = s.workers) => planAssignments(idle, [item])[0]?.worker.handle;
  assert.equal(pick(reviews[0]), 'vire', 'another provider than the author before the same one');
  assert.equal(pick(reviews[0], s.workers.filter(w => w.handle !== 'vire')), 'sable', 'else any free bird that is not the author');
  assert.equal(pick(reviews[0], s.workers.filter(w => w.handle === 'wick')), undefined, 'never the author');
  // sable gave a verdict on this swarm before: it is tried first, even on the author's provider.
  const other = deliver(s, 'tarn', '2401d95', 'edit-D', 'Edit the templates');
  s.say('sable', 'lead', 'VERDICT: ACCEPT — bird/tarn 2401d95.', { thread: 'edit-judge' });
  const next = s.frame().reviews.find(item => item.state === 'open');
  assert.equal(s.card(other.asked).judgedBy, id('sable'));
  assert.deepEqual(next.prefer.slice(0, 2), ['sable', 'vire']);
  assert.equal(pick(next), 'sable');
  // A bird that worked on the card is out even if it is not the owner.
  next.excluded.push('sable');
  assert.equal(pick(next), 'vire');
});

rule('the invitation carries title, thread, artifact, head and the owner\'s last reply, and issues no verdict itself', async s => {
  const { asked, delivered } = deliver(s);
  s.frame();
  const text = reviewInvitation({ entry: s.entry, card: s.card(asked), lead: 'lead', events: s.events, id: 'abc' });
  for (const part of [`Review request [card: post-${asked}] [head: 216edd9]`, '"Drop rider alert issue" by @wick', 'Thread: #edit-E', 'Head: 216edd9 on bird/wick',
    'Artifact: docs/launch/good-first-issues.md', `@wick's last reply (message #${delivered}):`, '> Done as asked: 216edd9 on bird/wick. Two issues remain',
    'to @wick and @lead', 'VERDICT: <ACCEPT or REJECT> — 216edd9', 'COUNTERFACTUAL: <one check', './starling work reopen abc --swarm edit']) {
    assert.ok(text.includes(part), `invitation lacks: ${part}\n${text}`);
  }
  const signal = parseAmsSignal(text);
  assert.deepEqual([signal.verdict, signal.counterfactual, signal.candidate, signal.objection], [null, null, null, null]);
});

rule('the combined delivery needs an independent judge even when the builders cross-review their own slices', async s => {
  const thread = 'launch';
  const request = { thread, intent: 'request' };
  const root = s.say('lead', 'wick', 'Outcome: Deliver an integrated implementation for both clients.\nRole: Lead and integrator of @sable and @tarn.\nUse tools/local.sh to coordinate.', { ...request, external: true });
  s.say('wick', 'sable', 'Implement only the export client. Test it and cross-review import.', request);
  s.say('wick', 'tarn', 'Implement only the import client. Test it and cross-review export.', request);
  s.say('wick', 'tarn', 'Please include a read-only check of the shared format in your cross-review.', request);
  s.say('wick', 'sable', 'Import is ready for your cross-review. My smoke tests passed.', { thread });
  assert.equal(s.frame().reviews.length, 0, 'a request to check one slice is not a hand-in of the combined work');
  const stale = s.say('starling-work', 'sable', `[starling-work:abc-123] Review request [card: post-${root}]`, { ...request, external: true });
  const submitted = s.say('wick', 'lead', 'DONE: Integrated client implementation in src/index.js. The two adapters passed.', { thread, replyTo: root });
  s.say('sable', ['tarn', 'lead'], 'VERDICT: ACCEPT\nCOUNTERFACTUAL: the import adapter rejects a missing key.', { thread, replyTo: stale });
  const first = s.frame();
  const card = s.card(root);
  assert.deepEqual([card.ownerId, card.lane, card.judgedBy], [id('wick'), 'review', null]);
  assert.deepEqual(new Set(card.contributors), new Set(['wick', 'sable', 'tarn'].map(id)));
  assert.deepEqual(first.reviews.map(item => [item.requestedBy, item.review.key]), [['wick', `post-${root}@s${submitted}`]]);
  const [item] = first.reviews;
  assert.match(item.body, /combined delivery/i);
  assert.match(item.body, /real consumer/i);
  assert.doesNotMatch(item.body, /You did not work on it/);
  assert.deepEqual(planAssignments(s.workers.filter(w => w.handle !== 'vire'), first.requests), []);
  await s.dispatch();
  assert.deepEqual(s.sent.map(m => m.target), ['vire']);
  s.say('vire', ['wick', 'lead'], 'VERDICT: ACCEPT\nCOUNTERFACTUAL: both clients passed against the submitted library and failed against the old one.', { thread, replyTo: s.events.at(-1).id });
  assert.equal(s.frame().reviews[0].review.acceptedBy, 'vire');
});

rule('a six-line author brief counts before a stale invitation is returned, while the non-author stays eligible', async s => {
  const thread = 'converter';
  const request = { thread, intent: 'request' };
  const root = s.say('lead', 'wick', '[task: Converter] [artifact: convert.js] Outcome: Save a fully integrated solution.\nRole: integrator.', { ...request, external: true });
  s.say('wick', 'sable', [
    'Outcome: Save reader.js quickly.', 'Role: parser author owning only reader.js.', 'First: implement parse(source).',
    'Ask: Return the parsed fields.', 'Report as: path and checks.', 'Not yours: validation or the CLI.',
  ].join('\n'), request);
  s.say('wick', 'vire', [
    'Outcome: Independently probe the CLI.', 'Role: non-author reviewer. Own acceptance probing only.', 'First: write a test matrix.',
    'Ask: Check the default options.', 'Report as: checks and failures.', 'Not yours: edits to the implementation.',
  ].join('\n'), request);
  s.say('wick', 'tarn', 'Outcome: Save options.js.\nRole: sole writer of options.js.\nFirst: read the spec.', request);
  s.frame();
  assert.deepEqual(new Set(s.card(root).contributors), new Set(['wick', 'sable', 'tarn'].map(id)));
  const stale = s.say('starling-work', 'sable', `[starling-work:abc-123] Review request [card: post-${root}]`, { ...request, external: true });
  s.say('sable', ['wick', 'lead'], 'HANDOFF: I authored reader.js, so I am returning the independent review.', { thread, replyTo: stale });
  assert.equal(s.frame().reviews.length, 0);
  s.say('wick', 'lead', 'DONE: Saved convert.js.', { thread, replyTo: root });
  assert.deepEqual(planAssignments(s.workers, s.frame().requests).map(({ worker }) => worker.handle), ['vire']);
});

rule('inline and tagged role assignments preserve the integrated head and every implementation delegate', async s => {
  for (const prefix of ['Outcome: Deliver import. ', '[task: Import] ']) {
    const thread = prefix.startsWith('[') ? 'tagged' : 'inline';
    const request = { thread, intent: 'request' };
    const root = s.say('lead', 'wick', prefix + 'Role: integrator.', request);
    s.say('wick', 'sable', prefix + 'Role: builder.', request);
    s.say('wick', 'tarn', 'Outcome: Deliver export.\nFirst: implement export.', request);
    s.say('wick', 'lead', 'DONE: Saved import on bird/wick 7654321.', { thread, replyTo: root });
    s.frame();
    const card = s.card(root);
    assert.deepEqual([card.ownerId, card.head, card.lane], [id('wick'), '7654321', 'review']);
    assert.deepEqual(new Set(card.contributors), new Set(['wick', 'sable', 'tarn'].map(id)));
  }
});

rule('a structured assignment describing a failure is a dispatch, while an explicit judge request remains a handoff', async s => {
  const request = { thread: 'reports', intent: 'request', external: true };
  const brief = [
    'Outcome: Save the integrated solution.', 'Role: integrator.', 'First: delegate implementation.',
    'Ask: Tests failed on invalid input.', 'Report as: checks.', 'Not yours: external services.',
  ].join('\n');
  const root = s.say('lead', 'wick', brief, request);
  s.frame();
  assert.deepEqual([s.card(root)?.lane, s.card(root)?.ownerId], ['todo', id('wick')]);
  s.say('lead', 'vire', '[phase: judge] ' + brief, request);
  assert.equal(classifyMessageBeat(s.events.at(-1)).beatKind, 'handoff');
  s.say('lead', 'wick', 'Tests failed on invalid input.', request);
  assert.equal(classifyMessageBeat(s.events.at(-1)).beatKind, 'finding');
});

rule('a promise to implement the assignment is progress until an actual hand-in', async s => {
  const thread = 'api';
  const assigned = s.say('wick', 'sable', 'Outcome: implement the reader in src/reader.js.', { thread, intent: 'request' });
  s.say('sable', 'wick', 'I will implement the reader API and import fields from src/model.js. Please expose readFields.', { thread, intent: 'ack', replyTo: assigned });
  assert.equal(s.frame().reviews.length, 0);
  assert.equal(s.card(assigned).lane, 'doing');
  const submitted = s.say('sable', 'wick', 'DONE: Saved src/reader.js.', { thread, intent: 'ack', replyTo: assigned });
  s.frame();
  assert.deepEqual([s.card(assigned).lane, reviewKey(s.card(assigned))], ['review', `post-${assigned}@s${submitted}`]);
});

rule('a judge asked to edit the submitted artifact loses the invitation, a disjoint edit leaves it in place', async s => {
  const thread = 'import';
  const request = { thread, intent: 'request' };
  const root = s.say('lead', 'wick', '[artifact: src/import.js] Outcome: Deliver an integrated solution.\nRole: integrator', request);
  s.say('wick', 'lead', 'DONE: Saved src/import.js.', { thread, replyTo: root });
  s.workers.find(worker => worker.handle === 'vire').state = 'active';
  s.frame();
  await s.dispatch();
  const invitation = s.events.at(-1).id;
  assert.equal(s.frame().reviews[0].assignedTo, 'sable');
  s.say('wick', 'sable', 'Outcome: Fix a typo in src/other.js.\nRole: builder.', request);
  assert.equal(s.frame().reviews[0].assignedTo, 'sable');
  s.say('wick', 'sable', 'Outcome: Fix a typo in src/import.js.\nRole: builder.', request);
  const item = s.frame().reviews[0];
  assert.deepEqual([item.state, item.assignedTo, item.deliveryEventId], ['open', null, undefined]);
  s.say('sable', 'wick', 'VERDICT: ACCEPT', { thread, replyTo: invitation });
  const result = s.frame();
  assert.equal(s.card(root).lane, 'review');
  assert.deepEqual(planAssignments(s.workers, result.requests).map(({ worker }) => worker.handle), ['tarn']);
});

for (const suffix of ['', ' First: @vire derive expectations from the spec and try unchanged consumers.',
  ' First: @sable act on reviewer feedback.', ' Ask: @vire for an example. Report as: @sable confirm the change.',
  ' @vire prepares the tests. @sable applies reviewer feedback.']) {
  rule('an explicitly named reviewer stays independent on a group request' + suffix, async s => {
    const request = { thread: 'export', intent: 'request' };
    const root = s.say('lead', 'wick', '[task: Export] Role: integrator.', request);
    s.say('wick', ['sable', 'vire'], 'Outcome: Build the exporter. Role: @sable owns the exporter. @vire is the read-only reviewer.' + suffix, request);
    s.say('wick', 'lead', 'DONE: Saved export on bird/wick 7654321.', { thread: request.thread, replyTo: root });
    const result = s.frame();
    assert.deepEqual(new Set(s.card(root).contributors), new Set(['wick', 'sable'].map(id)));
    assert.deepEqual(planAssignments(s.workers, result.requests).map(({ worker }) => worker.handle), ['vire']);
    s.say('sable', 'wick', 'VERDICT: ACCEPT — 7654321', { thread: request.thread, replyTo: root });
    s.frame();
    assert.equal(s.card(root).lane, 'review', 'the builder cannot close the combined delivery');
  });
}

rule('tagged delegated work on a combined assignment leaves the read-only auditor eligible', async s => {
  const thread = 'integration';
  const request = { thread, intent: 'request' };
  const root = s.say('lead', 'wick', '[task: Combined delivery] Build both clients and deliver one integrated patch.', request);
  s.say('wick', 'sable', '[task: Import] [artifact: src/import.js] Implement the import client.', request);
  s.say('wick', 'tarn', '[task: Write export] [artifact: src/export.js] Own the export client.', request);
  s.say('wick', 'vire', '[task: Audit] Review the interface. Do not implement either client.', request);
  s.say('wick', 'lead', 'DONE: Integrated changes in bird/wick 216edd9.', { thread, replyTo: root });
  const result = s.frame();
  assert.deepEqual(new Set(s.card(root).contributors), new Set(['wick', 'sable', 'tarn'].map(id)));
  assert.deepEqual(planAssignments(s.workers, result.requests).map(({ worker }) => worker.handle), ['vire']);
});

rule('an implementer can still review an independent sibling delivery on the same thread', async s => {
  for (const worker of s.workers) if (!['wick', 'vire'].includes(worker.handle)) worker.state = 'active';
  const request = { thread: 'clients', intent: 'request' };
  const a = s.say('lead', 'wick', '[task: Write import] [artifact: src/import.js] Implement the import client.', request);
  const b = s.say('lead', 'vire', '[task: Write export] [artifact: src/export.js] Implement the export client.', request);
  s.say('wick', 'lead', 'DONE: bird/wick 31abc05.', { thread: request.thread, replyTo: a });
  s.say('vire', 'lead', 'DONE: bird/vire 22dc987.', { thread: request.thread, replyTo: b });
  s.frame();
  await s.dispatch();
  assert.deepEqual(s.sent.map(m => m.target).sort(), ['vire', 'wick']);
});

rule('a stale invitation cannot bind a later unrelated message on the same thread', async s => {
  const { asked, delivered } = deliver(s);
  s.frame();
  s.say('wick', 'lead', 'A different job on this thread, see src/other.js.', { thread: 'edit-E' });
  const body = reviewInvitation({ entry: s.entry, card: s.card(asked), events: s.events.filter(e => e.id !== delivered) });
  assert.doesNotMatch(body, /different job/);
  assert.match(body, /no longer in the bridge/);
});

rule('a reviewer later identified as a contributor loses the reservation before a delayed send can settle it', async s => {
  const { asked } = deliver(s);
  s.frame();
  let finish, valid;
  const schedule = createSwarmScheduler({ store: s.store, refresh: () => {}, send: message => new Promise(resolve => {
    valid = message.canDispatch;
    finish = () => resolve({ event_id: 111, delivered_to: [message.target] });
  }) });
  const running = schedule({ entry: s.entry, workers: s.workers, events: s.events, canDispatch: () => true });
  assert.equal(valid(), true);
  const card = s.card(asked);
  card.contributors.push(id('vire'));
  const after = reconcileReviews(s.store, s.entry, s.store.load(), { workers: s.workers, events: s.events, lead: 'lead' });
  assert.equal(valid(), false);
  assert.deepEqual([after[0].state, after[0].assignedTo, after[0].assignedSessionId], ['open', null, undefined]);
  assert.equal(planAssignments(s.workers, after)[0].worker.handle, 'sable');
  s.store.mutate(items => Object.assign(items[0], { state: 'dispatching', assignedTo: 'sable', assignedSessionId: 's-sable' }));
  finish();
  await running;
  const [pending] = s.store.load();
  assert.deepEqual([pending.state, pending.assignedTo, pending.deliveryEventId], ['dispatching', 'sable', undefined]);
});

rule('ACCEPT from the invited judge moves the card to Done and settles the item', async s => {
  const { asked } = deliver(s);
  s.frame();
  await s.dispatch();
  assert.equal(s.sent.length, 1);
  assert.deepEqual([s.sent[0].target, s.sent[0].thread, s.sent[0].sender, s.sent[0].intent], ['vire', 'edit-E', 'starling-work', 'request']);
  assert.match(s.sent[0].body, /^\[starling-work:[0-9a-f-]{36}\] Review request \[card: post-\d+\] \[head: 216edd9\]\n/);
  const waiting = s.frame();
  assert.deepEqual([waiting.reviews[0].state, waiting.reviews[0].assignedTo], ['claimed', 'vire']);
  const shown = waiting.board.find(card => card.id === s.card(asked).id);
  assert.deepEqual([shown.reviewerId, shown.review.state, shown.review.reviewer], [id('vire'), 'with', 'vire']);
  assert.equal(shown.next, "Waiting for @vire's verdict · asked by Starling");
  assert.equal(s.frame().reviews.length, 1, 'the invitation opens no second review');
  s.say('vire', ['wick', 'lead'], 'VERDICT: ACCEPT — 216edd9\nCOUNTERFACTUAL: restoring the dropped issue makes the link check fail; it passes at 216edd9.', { thread: 'edit-E', replyTo: s.events.at(-1).id });
  const done = s.frame();
  assert.deepEqual([s.card(asked).lane, s.card(asked).judgedBy], ['done', id('vire')]);
  assert.deepEqual([done.reviews[0].state, done.reviews[0].review.outcome, done.reviews[0].review.acceptedBy], ['done', 'accepted', 'vire']);
  assert.equal(reviewNoticesDue(s.entry, done.requests), false, 'nothing to merge, nobody to tell');
});

rule('REJECT goes back to the owner on the same thread; a verdict the owner never saw is passed on once', async s => {
  const { asked } = deliver(s);
  s.frame();
  await s.dispatch();
  const invitation = s.events.at(-1).id;
  // The judge answers the lead only: the owner never saw it.
  const verdict = s.say('vire', 'lead', 'VERDICT: REJECT — 216edd9\nThe second issue links to a missing heading.', { thread: 'edit-E', replyTo: invitation });
  const after = s.frame();
  assert.deepEqual([s.card(asked).lane, s.card(asked).waitingOn, s.card(asked).awaitingId], ['doing', 'rework', id('wick')]);
  assert.equal(s.card(asked).next, 'Changes requested by @vire · @wick to fix');
  assert.deepEqual([after.reviews[0].state, after.reviews[0].review.outcome, after.reviews[0].review.reject], ['done', 'rejected', { by: 'vire', seq: verdict }]);
  assert.equal(reviewNoticesDue(s.entry, after.requests), true);
  const notices = claimReviewNotices(s.store, s.entry, { events: s.events, integrator: 'lead', lead: 'lead' });
  assert.equal(notices.length, 1);
  assert.deepEqual([notices[0].kind, notices[0].target, notices[0].thread], ['reject', 'wick', 'edit-E']);
  assert.match(notices[0].body, /Review notice: changes requested on "Drop rider alert issue" \(216edd9\)\n@vire judged it REJECT in message #\d+, which did not go to you\.\n> VERDICT: REJECT — 216edd9\n> The second issue links to a missing heading\./);
  assert.match(notices[0].body, /reply on #edit-E with the new head/);
  assert.deepEqual(claimReviewNotices(s.store, s.entry, { events: s.events, integrator: 'lead', lead: 'lead' }), [], 'told once');
  assert.equal(reviewNoticesDue(s.entry, s.store.load()), false);
  // The notice itself, once in the journal, moves no card and opens no review.
  s.say('starling-work', 'wick', notices[0].body, { thread: 'edit-E', external: true });
  const quiet = s.frame();
  assert.deepEqual([s.card(asked).lane, s.card(asked).waitingOn, quiet.reviews.length], ['doing', 'rework', 1]);
  // The owner fixes it: a new head, a new review, and the judge that knows the card is asked first.
  s.say('wick', 'lead', 'Heading fixed: 5e6f7a8 on bird/wick, on top of 216edd9.', { thread: 'edit-E', replyTo: asked });
  const round2 = s.frame();
  assert.deepEqual(round2.reviews.map(r => [r.review.head, r.state]), [['216edd9', 'done'], ['5e6f7a8', 'open']]);
  assert.equal(round2.reviews[1].prefer[0], 'vire');
});

rule('a REJECT that already went to the owner is not repeated', async s => {
  deliver(s);
  s.frame();
  await s.dispatch();
  s.say('vire', ['wick', 'lead'], 'VERDICT: REJECT — 216edd9\nBroken link.', { thread: 'edit-E', replyTo: s.events.at(-1).id });
  const after = s.frame();
  assert.equal(after.reviews[0].review.outcome, 'rejected');
  assert.deepEqual(claimReviewNotices(s.store, s.entry, { events: s.events, integrator: 'lead', lead: 'lead' }), []);
});

rule('an accepted head on a bird branch waits for the merge: the integrator gets the command once, then it is Done', async s => {
  const { asked } = deliver(s);
  const second = deliver(s, 'wick', '2eedef3', 'edit-E', 'x-thread official app');
  s.setMerged(new Set());
  s.frame();
  // A judge the lead ran, outside the queue, accepts the later head: both cards are in it.
  s.say('vire', 'lead', 'VERDICT: ACCEPT — bird/wick 2eedef3 (final head).', { thread: 'edit-judge' });
  const held = s.frame();
  for (const origin of [asked, second.asked]) {
    assert.deepEqual([s.card(origin).lane, s.card(origin).waitingOn, s.card(origin).acceptedBy], ['review', 'merge', id('vire')]);
  }
  assert.deepEqual(held.queue, { inReview: 2, with: {}, unassigned: 0, merge: 2, stuck: [] });
  assert.ok(held.reviews.every(item => item.state === 'done' && item.review.outcome === 'accepted'), 'no judge is asked for an accepted head');
  assert.equal(reviewNoticesDue(s.entry, held.requests), true);
  const notices = claimReviewNotices(s.store, s.entry, { events: s.events, integrator: 'sable', lead: 'lead', repoRoot: () => '/repo' });
  assert.equal(notices.length, 1, 'one message for the head, not one per card');
  assert.deepEqual([notices[0].kind, notices[0].target], ['merge', 'sable']);
  assert.match(notices[0].body, /Merge it, run from \/repo: \.\/starling git merge @wick --approved-by @vire --sha 2eedef3$/);
  assert.deepEqual(claimReviewNotices(s.store, s.entry, { events: s.events, integrator: 'sable', lead: 'lead', repoRoot: () => '/repo' }), []);
  assert.equal(reviewNoticesDue(s.entry, s.store.load()), false);
  s.setMerged(new Set(['2eedef3']));
  s.frame();
  assert.deepEqual([s.card(asked).lane, s.card(second.asked).lane, s.card(asked).next], ['done', 'done', 'Done · verified by @vire']);
});

rule('busy birds mean the review waits in the queue; nobody able to judge is the rider\'s decision', async s => {
  const { asked } = deliver(s);
  for (const worker of s.workers) worker.state = 'active';
  const queued = s.frame();
  assert.equal(queued.reviews[0].review.stuck, undefined);
  assert.deepEqual(queued.queue, { inReview: 1, with: {}, unassigned: 1, merge: 0, stuck: [] });
  const shown = queued.board.find(card => card.id === s.card(asked).id);
  assert.deepEqual([shown.review.state, shown.next], ['queued', 'In the review queue · the next free bird that did not work on it judges it']);
  // Everyone who could judge it is out of capacity.
  for (const worker of s.workers) { worker.state = 'listening'; if (worker.handle !== 'wick') worker.agent.capacity = { state: 'exhausted', resetsAt: '2026-12-10T03:28:00.000Z' }; }
  const capped = s.frame();
  assert.equal(capped.queue.stuck.length, 1);
  assert.deepEqual([capped.queue.stuck[0].reason, capped.queue.stuck[0].title], ['capacity', 'Drop rider alert issue']);
  assert.match(capped.queue.stuck[0].text, /^Every bird that could judge "Drop rider alert issue" is out of capacity until 2026-12-10T03:28:00.000Z \(@sable, @tarn, @vire\)\.$/);
  assert.equal(capped.queue.stuck[0].decide, 'Wait for the reset, add a bird on another provider or ask @lead for the verdict.');
  assert.equal(capped.board.find(card => card.id === s.card(asked).id).review.state, 'stuck');
  // The swarm tab's dot follows the header: a stuck review or a Rider card, never a card that waits on a bird.
  assert.deepEqual([callsRider(queued.board), callsRider(capped.board)], [false, true]);
  assert.equal(callsRider([{ id: 'a', lane: 'doing', badge: '!', waitingOn: 'rework' }, { id: 'b', lane: 'todo', badge: '?', waitingOn: 'input' }]), false);
  assert.deepEqual([callsRider([{ id: 'work-1', lane: 'todo', workType: 'human' }]), callsRider([{ id: 'work-1', lane: 'done', workType: 'human' }])], [true, false]);
  // A bird comes back: the card is no longer the rider's.
  s.workers.find(worker => worker.handle === 'tarn').agent.capacity = { state: 'ok' };
  assert.deepEqual(s.frame().queue.stuck, []);
});

rule('a swarm with no bird but the author asks the rider to decide', async () => {
  const s = swarm({ wick: 'claude' });
  try {
    deliver(s);
    const { queue, reviews } = s.frame();
    assert.deepEqual([queue.stuck[0].reason, queue.stuck[0].decide], ['no-reviewer', 'Add a bird to swarm edit or ask @lead for the verdict.']);
    assert.equal(reviews[0].state, 'open');
    await s.dispatch();
    assert.equal(s.sent.length, 0);
  } finally { s.close(); }
});

rule('a judge that hands the review back, or closes it without a verdict, is replaced', async s => {
  deliver(s);
  s.frame();
  await s.dispatch();
  const [item] = s.frame().reviews;
  assert.equal(item.assignedTo, 'vire');
  changeRequest(s.store, s.entry, { action: 'reopen', id: item.id, sender: 'vire', lead: 'lead' });
  const reopened = s.frame().reviews[0];
  assert.deepEqual([reopened.state, reopened.excluded.includes('vire')], ['open', true]);
  await s.dispatch();
  assert.equal(s.sent.at(-1).target, 'sable');
  // sable runs `work done` but never gives a verdict: the card still waits, so the review reopens for another bird.
  changeRequest(s.store, s.entry, { action: 'done', id: item.id, sender: 'sable', lead: 'lead' });
  const again = s.frame().reviews;
  assert.equal(again.length, 1);
  assert.deepEqual([again[0].state, again[0].assignedTo, again[0].excluded.sort()], ['open', null, ['sable', 'vire']]);
  await s.dispatch();
  assert.equal(s.sent.at(-1).target, 'tarn');
});

rule('the board copy says where each review stands and counts the queue by judge', async s => {
  deliver(s);
  deliver(s, 'sable', '99d7ec4', 'edit-C', 'Copy-edit slice C');
  deliver(s, 'tarn', '2401d95', 'edit-D', 'Edit the templates');
  s.frame();
  await s.dispatch();
  for (const worker of s.workers) worker.state = 'active';
  const { queue, board } = s.frame();
  const before = JSON.stringify(s.entry.stage.board);
  assert.equal(queue.inReview, 3);
  assert.equal(Object.values(queue.with).reduce((a, b) => a + b, 0) + queue.unassigned, 3);
  assert.ok(queue.unassigned >= 0 && queue.stuck.length === 0);
  assert.ok(board.filter(card => card.review).every(card => ['with', 'queued'].includes(card.review.state)));
  assert.ok(s.entry.stage.board.every(card => !card.review), 'the adapter\'s own cards are never changed in place');
  assert.equal(cardTitle({ label: 'EDIT-E r2 fixes', title: 'Share List', tag: 'Fixes' }), 'EDIT-E r2 fixes', 'a card is named by its face, not its tag');
  assert.equal(reviewKey({ id: 'post-25005.abc', head: '216edd9' }), 'post-25005@216edd9');
  assert.equal(reviewKey({ id: 'work-xyz', replay: { submissionSeq: 77, reviewSeq: 90 } }), 'work-xyz@s77');
  // A memoized stage hands the annotated board back: a second projection reads the same, and a card
  // whose review item is gone gets its own words back.
  s.entry.stage.board = board;
  const twice = projectReviews(s.entry, s.store.load());
  assert.deepEqual(twice, { board, queue });
  const bare = projectReviews(s.entry, []).board;
  assert.deepEqual(bare, JSON.parse(before));
  // A swarm that ends settles its board from these cards: where a review stood is a live fact and
  // is not kept in the closed record. The closed cards read as main's settleBoard writes them.
  const settled = settleBoard(board);
  assert.ok(settled.every(card => card.lane === 'closed' && !card.review));
  assert.deepEqual(settled.map(card => card.next), settleBoard(JSON.parse(before)).map(card => card.next));
  assert.ok(settled.every(card => card.next === 'Closed when the swarm ended · not verified'));
});

rule('the bridge does all of it on its own frames: opens the review, invites a bird, shows the queue, passes a REJECT on', async s => {
  const sent = [];
  const told = [];
  const orch = createOrchestration({
    runtimeDir: s.dir, getRegistry: () => ({ swarms: {} }), getNativeStatus: () => null, refresh: () => {},
    dispatch: async message => {
      sent.push(message);
      const eventId = s.say(message.sender, message.target, message.body, { thread: message.thread, intent: message.intent, external: true });
      return { event_id: eventId, delivered_to: [message.target] };
    },
    remindIntegrator: async message => { told.push(message); return { ok: true }; },
  });
  const tool = { claude: 'claude', codex: 'codex' };
  const desc = { id: SWARM, events: s.events, explicitLead: { handle: 'lead' },
    roster: s.workers.map(worker => ({ tag: SWARM, base_name: worker.handle, name: `${SWARM}-${worker.handle}`, tool: tool[worker.provider], session_id: worker.sessionId, status: 'listening' })) };
  const idByHandle = new Map(s.agents.map(agent => [agent.id.split('/').pop(), agent.id]));
  const frame = () => {
    s.entry.stage.board = distillBoardCards({ room: null, agents: s.agents, events: s.events, idByHandle, maxCards: 40 });
    s.entry.model = { agents: [] };
    orch.project([s.entry], [desc], () => true);
  };
  const settle = async check => { for (let i = 0; i < 100 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 10)); assert.ok(check(), 'timed out'); };
  const { asked } = deliver(s);
  frame();
  assert.equal(s.entry.hasAttention, false, "a card that waits on a bird does not light the swarm's tab");
  assert.deepEqual(s.entry.stage.reviews, { inReview: 1, with: {}, unassigned: 1, merge: 0, stuck: [] });
  assert.deepEqual(s.entry.stage.work.requests.map(item => [item.type, item.state, item.title]), [['review', 'open', 'Review: Drop rider alert issue']]);
  await settle(() => sent.length === 1 && s.store.load()[0].state === 'claimed');
  assert.equal(sent[0].target, `${SWARM}-vire`, 'the free bird on another provider than the author');
  frame();
  const shown = s.entry.stage.board.find(card => card.id.startsWith(`post-${asked}`));
  assert.deepEqual([shown.review.state, shown.review.reviewer, s.entry.stage.reviews.with], ['with', 'vire', { vire: 1 }]);
  s.say('vire', 'lead', 'VERDICT: REJECT — 216edd9\nBroken link in issue 2.', { thread: 'edit-E', replyTo: s.events.at(-1).id });
  frame();
  await settle(() => told.length === 1);
  assert.deepEqual([told[0].target, told[0].sender, told[0].intent, told[0].thread], [`${SWARM}-wick`, 'starling-work', 'inform', 'edit-E']);
  assert.match(told[0].body, /Review notice: changes requested on "Drop rider alert issue"/);
  frame();
  frame();
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(told.length, 1, 'later frames tell nobody again');
  assert.deepEqual(s.entry.stage.reviews, { inReview: 0, with: {}, unassigned: 0, merge: 0, stuck: [] });
});

// ---- Judge merl's must-fixes (#27494) ----

rule('a head that is in main, or whose merge is not known yet, gets no invitation', async s => {
  const { asked } = deliver(s, 'wick', 'c4fd665', 'release-icon', 'R5 skill icon');
  s.setMerged(() => undefined);                       // the bridge just started: git has not answered
  assert.deepEqual([s.frame().reviews.length, s.card(asked).lane, s.card(asked).mergeUnknown], [0, 'review', true]);
  await s.dispatch();
  assert.equal(s.sent.length, 0, 'nothing is sent while the answer is on its way');
  s.setMerged(new Set(['c4fd665']));                  // merged by the lead, no VERDICT post
  const merged = s.frame();
  assert.deepEqual([merged.reviews.length, s.card(asked).lane, s.card(asked).next], [0, 'done', 'Done · merged into main']);
  assert.deepEqual(merged.queue, { inReview: 0, with: {}, unassigned: 0, merge: 0, stuck: [] });
  await s.dispatch();
  assert.equal(s.sent.length, 0);
  // An item opened before the merge is withdrawn by it, and its judge is told nothing more.
  const other = deliver(s, 'sable', '99d7ec4', 'edit-C', 'Copy-edit slice C');
  s.setMerged(new Set(['c4fd665']));
  assert.equal(s.frame().reviews.filter(item => item.state === 'open').length, 1);
  s.setMerged(new Set(['c4fd665', '99d7ec4']));
  const after = s.frame();
  assert.deepEqual([after.reviews.map(item => [item.state, item.review.outcome]), s.card(other.asked).lane], [[['done', 'merged']], 'done']);
  assert.equal(reviewNoticesDue(s.entry, after.requests), false);
});

rule('no merge command goes out while git has not said whether the accepted head is in main', async s => {
  // The first frames after a bridge start: every head is still being looked up.
  const { asked } = deliver(s, 'tarn', '57c591e', 'retro', 'Pre-parse compact journal index');
  s.say('vire', 'lead', 'VERDICT: ACCEPT — bird/tarn 57c591e.', { thread: 'retro-judge' });
  s.setMerged(() => undefined);
  const early = s.frame();
  assert.deepEqual([s.card(asked).lane, s.card(asked).waitingOn, s.card(asked).mergeUnknown], ['review', 'merge', true], 'held, and marked as not known');
  assert.equal(reviewNoticesDue(s.entry, early.requests), false);
  assert.deepEqual(claimReviewNotices(s.store, s.entry, { events: s.events, integrator: 'sable', lead: 'lead', repoRoot: () => '/repo' }), []);
  // It was merged all along: Done, and the integrator never hears of it.
  s.setMerged(new Set(['57c591e']));
  const known = s.frame();
  assert.equal(s.card(asked).lane, 'done');
  assert.equal(reviewNoticesDue(s.entry, known.requests), false);
  assert.deepEqual(claimReviewNotices(s.store, s.entry, { events: s.events, integrator: 'sable', lead: 'lead', repoRoot: () => '/repo' }), []);
  // Had git said "not in main", the command goes out (once).
  const other = deliver(s, 'wick', '2eedef3', 'edit-E', 'x-thread official app');
  s.say('vire', 'lead', 'VERDICT: ACCEPT — bird/wick 2eedef3.', { thread: 'edit-judge' });
  s.setMerged(head => (head === '2eedef3' ? undefined : true));
  assert.equal(reviewNoticesDue(s.entry, s.frame().requests), false);
  s.setMerged(new Set(['57c591e']));
  assert.equal(reviewNoticesDue(s.entry, s.frame().requests), true);
  assert.equal(s.card(other.asked).mergeUnknown, undefined);
  assert.deepEqual(claimReviewNotices(s.store, s.entry, { events: s.events, integrator: 'sable', lead: 'lead', repoRoot: () => '/repo' }).map(notice => [notice.kind, notice.target]), [['merge', 'sable']]);
});

// The restart of 23:55:50Z on 2026-12-06: osprey had been invited 24 s before, the first frame after the start had
// no answer from git, the item was closed as withdrawn and reopened one frame later with osprey shut out, and
// ibis got a second invitation for the same head (#38782, #38858).
rule('a restart leaves a review with its judge: while git has not answered, nothing is closed or handed on', async s => {
  const { asked } = deliver(s);
  s.setMerged(new Set());
  s.frame();
  await s.dispatch();
  const state = () => s.frame().reviews.map(item => [item.state, item.assignedTo, item.review.outcome, item.excluded]);
  assert.deepEqual(state(), [['claimed', 'vire', undefined, []]]);
  s.setMerged(() => undefined);                       // the bridge just started: git has not answered
  assert.deepEqual(state(), [['claimed', 'vire', undefined, []]], 'the first frame leaves the item with its judge');
  assert.equal(s.card(asked).mergeUnknown, true);
  s.setMerged(new Set());                             // git: not in main
  assert.deepEqual(state(), [['claimed', 'vire', undefined, []]], 'and so does the frame after the answer');
  await s.dispatch();
  assert.equal(s.sent.length, 1, 'one invitation in all');
  // The same for a review nobody has yet: it stays open, it is not closed and opened again.
  const other = deliver(s, 'sable', '99d7ec4', 'edit-C', 'Copy-edit slice C');
  s.workers.forEach(worker => { worker.state = 'active'; });
  s.setMerged(new Set());
  const open = () => s.frame().reviews.filter(item => item.review.head === '99d7ec4').map(item => [item.state, item.review.outcome, item.completedAt]);
  assert.deepEqual(open(), [['open', undefined, undefined]]);
  s.setMerged(() => undefined);
  assert.deepEqual(open(), [['open', undefined, undefined]]);
  assert.equal(s.card(other.asked).mergeUnknown, true);
});

// Live, 2026-12-07 00:01Z: the item for bird/pipit a92268a had been withdrawn (the board read a note of the
// owner's as a hand-in to another bird), osprey then accepted the head, and the lead got no merge command.
rule('a withdrawn item follows its card: a verdict at the same head still brings the merge command, or the REJECT', async s => {
  const { asked } = deliver(s, 'wick', '4a65840', 'release-review', 'R4 reviews within the swarm');
  s.setMerged(new Set());
  s.workers.forEach(worker => { worker.state = 'active'; });   // nobody free: the item waits in the queue
  assert.deepEqual(s.frame().reviews.map(item => item.state), ['open']);
  // The lead sends a judge by hand: the card is that judge's, the queue's item is withdrawn.
  const judge = s.say('lead', 'vire', '[phase: judge] [task: Judge R4] Judge bird/wick 4a65840 against base main 5257b35.', { thread: 'release-judge', intent: 'request' });
  assert.deepEqual(s.frame().reviews.map(item => [item.state, item.review.outcome]), [['done', 'withdrawn']]);
  s.say('vire', 'lead', 'VERDICT: ACCEPT — bird/wick 4a65840.', { thread: 'release-judge', replyTo: judge });
  const held = s.frame();
  assert.deepEqual([s.card(asked).lane, s.card(asked).waitingOn], ['review', 'merge']);
  assert.deepEqual(held.reviews.map(item => [item.state, item.review.outcome, item.review.acceptedBy]), [['done', 'accepted', 'vire']]);
  const notices = claimReviewNotices(s.store, s.entry, { events: s.events, integrator: 'sable', lead: 'lead', repoRoot: () => '/repo' });
  assert.deepEqual(notices.map(notice => [notice.kind, notice.target]), [['merge', 'sable']]);
  assert.match(notices[0].body, /\.\/starling git merge @wick --approved-by @vire --sha 4a65840$/);
  // Nothing moves on the next frame: the journal is not written again.
  const settled = s.store.load();
  assert.equal(reconcileReviews(s.store, s.entry, settled, { workers: s.workers, events: s.events, lead: 'lead' }), settled);
  // Rejected through the queue and then accepted by another bird at the same head: the latest verdict decides, and it needs its merge.
  const turned = swarm();
  try {
    const first = deliver(turned, 'wick', '4a65840', 'release-review', 'R4 reviews within the swarm');
    turned.setMerged(new Set());
    turned.frame();
    await turned.dispatch();
    const invitation = turned.events.at(-1).id;
    turned.say('vire', ['wick', 'lead'], 'VERDICT: REJECT — bird/wick 4a65840: one rule is missing.', { thread: 'release-review', replyTo: invitation });
    assert.deepEqual(turned.frame().reviews.map(item => [item.state, item.review.outcome]), [['done', 'rejected']]);
    turned.say('tarn', ['wick', 'lead'], 'VERDICT: ACCEPT — bird/wick 4a65840. The rule is there, in another file.', { thread: 'release-review' });
    const after = turned.frame();
    assert.deepEqual([turned.card(first.asked).lane, turned.card(first.asked).waitingOn], ['review', 'merge']);
    assert.deepEqual(after.reviews.map(item => [item.state, item.review.outcome, item.review.acceptedBy, item.review.reject]), [['done', 'accepted', 'tarn', undefined]]);
    const merge = claimReviewNotices(turned.store, turned.entry, { events: turned.events, integrator: 'sable', lead: 'lead', repoRoot: () => '/repo' });
    assert.deepEqual(merge.map(notice => [notice.kind, notice.target]), [['merge', 'sable']]);
  } finally { turned.close(); }
  // A REJECT the owner was not sent is passed on the same way.
  const again = swarm();
  try {
    const second = deliver(again, 'wick', '4a65840', 'release-review', 'R4 reviews within the swarm');
    again.setMerged(new Set());
    again.workers.forEach(worker => { worker.state = 'active'; });
    again.frame();
    const asks = again.say('lead', 'vire', '[phase: judge] [task: Judge R4] Judge bird/wick 4a65840 against base main 5257b35.', { thread: 'release-judge', intent: 'request' });
    again.frame();
    const verdict = again.say('vire', 'lead', 'VERDICT: REJECT — bird/wick 4a65840: the queue invites twice after a restart.', { thread: 'release-judge', replyTo: asks });
    const after = again.frame();
    assert.deepEqual([again.card(second.asked).lane, again.card(second.asked).waitingOn], ['doing', 'rework']);
    assert.deepEqual(after.reviews.map(item => [item.state, item.review.outcome, item.review.reject]), [['done', 'rejected', { by: 'vire', seq: verdict }]]);
    const told = claimReviewNotices(again.store, again.entry, { events: again.events, integrator: 'sable', lead: 'lead', repoRoot: () => '/repo' });
    assert.deepEqual(told.map(notice => [notice.kind, notice.target]), [['reject', 'wick']]);
  } finally { again.close(); }
  // Only a verdict on this hand-in moves the item: not the owner's own objection, not one from before the hand-in,
  // not a card that is merely back in Doing. (The card is put in by hand: the board gives no such card today.)
  const stale = swarm();
  try {
    const third = deliver(stale, 'wick', '4a65840', 'release-review', 'R4 reviews within the swarm');
    stale.setMerged(new Set());
    stale.workers.forEach(worker => { worker.state = 'active'; });
    stale.frame();
    stale.say('lead', 'vire', '[phase: judge] [task: Judge R4] Judge bird/wick 4a65840 against base main 5257b35.', { thread: 'release-judge', intent: 'request' });
    stale.frame();
    const card = stale.card(third.asked);
    const options = { workers: stale.workers, events: stale.events, lead: 'lead' };
    const withBoard = fields => {
      stale.entry.stage.board = [{ ...card, lane: 'doing', waitingOn: 'rework', ...fields }];
      return reconcileReviews(stale.store, stale.entry, stale.store.load(), options).filter(item => item.review).map(item => item.review.outcome);
    };
    assert.deepEqual(withBoard({ objections: [{ by: id('wick'), reason: 'my own doubt', seq: third.delivered + 5 }] }), ['withdrawn'], "the owner's own objection");
    assert.deepEqual(withBoard({ objections: [{ by: id('vire'), reason: 'REJECT', seq: third.delivered - 1 }] }), ['withdrawn'], 'an objection from before this hand-in');
    assert.deepEqual(withBoard({ objections: [] }), ['withdrawn'], 'back in Doing with no objection');
    assert.deepEqual(withBoard({ waitingOn: null, objections: [{ by: id('vire'), reason: 'REJECT', seq: third.delivered + 5 }] }), ['withdrawn'], 'not waiting for rework');
    assert.deepEqual(withBoard({ objections: [{ by: id('vire'), reason: 'REJECT', seq: third.delivered + 5 }] }), ['rejected']);
  } finally { stale.close(); }
  // Withdrawn because the card was cancelled or gone: nothing follows.
  const gone = swarm();
  try {
    deliver(gone, 'wick', '4a65840', 'release-review', 'R4 reviews within the swarm');
    gone.setMerged(new Set());
    gone.workers.forEach(worker => { worker.state = 'active'; });
    gone.frame();
    const kept = gone.events.splice(0);
    assert.deepEqual(gone.frame().reviews.map(item => [item.state, item.review.outcome]), [['done', 'withdrawn']]);
    assert.deepEqual(gone.frame().reviews.map(item => [item.state, item.review.outcome]), [['done', 'withdrawn']]);
    gone.events.push(...kept);
  } finally { gone.close(); }
});

// A live swarm, #38889 (lead #39441), and the case osprey named in #38946: the judge was asked about one head,
// the owner handed in a later one, the judge accepted the head it was asked about, and the card (which
// shows the later head) reads accepted.
rule('no merge command when the accepting verdict names another head than the card shows: the lead is told instead', async s => {
  const shape = (swarmOf, verdict) => {
    const { asked } = deliver(swarmOf, 'wick', 'aaaaaaa', 'release-review', 'R4 reviews within the swarm');
    swarmOf.setMerged(new Set());
    const judge = swarmOf.say('lead', 'vire', '[phase: judge] [task: Judge R4] Judge bird/wick aaaaaaa against base main 5257b35.', { thread: 'release-judge', intent: 'request' });
    swarmOf.say('wick', 'lead', 'Done, one more fix: bbbbbbb on bird/wick.', { thread: 'release-review', replyTo: asked });
    swarmOf.say('vire', 'lead', verdict, { thread: 'release-judge', replyTo: judge });
    swarmOf.frame();
    const card = swarmOf.card(asked);
    return { card, notices: () => claimReviewNotices(swarmOf.store, swarmOf.entry, { events: swarmOf.events, integrator: 'sable', lead: 'lead', repoRoot: () => '/repo' }) };
  };
  const other = shape(s, 'VERDICT: ACCEPT — bird/wick aaaaaaa. The queue does what the brief says.');
  assert.deepEqual([other.card.lane, other.card.waitingOn, other.card.head], ['review', 'merge', 'bbbbbbb'], 'the board reads the card as accepted');
  const told = other.notices();
  assert.deepEqual(told.map(notice => [notice.kind, notice.target]), [['mismatch', 'lead']], 'to the lead, not to the integrator, and no merge command');
  assert.match(told[0].body, /Review notice: no merge asked for "R4 reviews within the swarm"/);
  assert.match(told[0].body, /@vire's ACCEPT names aaaaaaa\. The card shows @wick's head bbbbbbb/);
  assert.doesNotMatch(told[0].body, /^Merge it, run from/m);
  assert.match(told[0].body, /If bbbbbbb is the head @vire judged: \.\/starling git merge @wick --approved-by @vire --sha bbbbbbb \(run from \/repo\)$/);
  assert.deepEqual(other.notices(), [], 'once');
  assert.equal(reviewNoticesDue(s.entry, s.store.load()), false);
  // The same when the owner handed the later head to the judge itself and the verdict answers that hand-in.
  const direct = swarm();
  try {
    const { asked } = deliver(direct, 'wick', 'aaaaaaa', 'release-review', 'R4 reviews within the swarm');
    direct.setMerged(new Set());
    const handIn = direct.say('wick', ['vire', 'lead'], 'For judging, one more fix: bbbbbbb on bird/wick.', { thread: 'release-review', replyTo: asked });
    direct.say('vire', ['wick', 'lead'], 'VERDICT: ACCEPT — bird/wick aaaaaaa.', { thread: 'release-review', replyTo: handIn });
    direct.frame();
    assert.deepEqual([direct.card(asked).waitingOn, direct.card(asked).head], ['merge', 'bbbbbbb']);
    const sent = claimReviewNotices(direct.store, direct.entry, { events: direct.events, integrator: 'sable', lead: 'lead', repoRoot: () => '/repo' });
    assert.deepEqual(sent.map(notice => [notice.kind, notice.target]), [['mismatch', 'lead']]);
    // What an earlier accept named is forgotten when a later one decides: sent back, then accepted at a new
    // head by a verdict that came before the hand-in. The command for the new head goes out.
    direct.say('tarn', ['wick', 'lead'], 'VERDICT: REJECT — bird/wick bbbbbbb: one rule is missing.', { thread: 'release-review' });
    direct.say('vire', 'lead', 'VERDICT: ACCEPT — bird/wick ccccccc, seen in the worktree before the hand-in.', { thread: 'release-judge' });
    direct.say('wick', 'lead', 'Done, the rule is there: ccccccc on bird/wick.', { thread: 'release-review', replyTo: asked });
    direct.frame();
    assert.deepEqual([direct.card(asked).waitingOn, direct.card(asked).head, direct.card(asked).replay.acceptedHeads], ['merge', 'ccccccc', ['ccccccc']]);
    const next = claimReviewNotices(direct.store, direct.entry, { events: direct.events, integrator: 'sable', lead: 'lead', repoRoot: () => '/repo' });
    assert.deepEqual(next.map(notice => [notice.kind, notice.target]), [['merge', 'sable']]);
    assert.match(next[0].body, /--sha ccccccc$/);
  } finally { direct.close(); }
  // The verdict names the head the card shows: the command, as before.
  const same = swarm();
  try {
    const { notices } = shape(same, 'VERDICT: ACCEPT — bird/wick bbbbbbb (it contains aaaaaaa).');
    const sent = notices();
    assert.deepEqual(sent.map(notice => [notice.kind, notice.target]), [['merge', 'sable']]);
    assert.match(sent[0].body, /--sha bbbbbbb$/);
  } finally { same.close(); }
  // A card whose head is contained in a later accepted head of its owner is merged with that head: its own
  // verdict names its own head, and the command is for the later one. (The card is put in by hand.)
  for (const fields of [{ mergeWith: 'ccccccc', mergeWithBy: id('tarn') }, { coveredBy: 'post-999', coveredHead: 'ccccccc' }]) {
    const covered = swarm();
    try {
      const { card } = shape(covered, 'VERDICT: ACCEPT — bird/wick bbbbbbb.');
      covered.entry.stage.board = [{ ...card, ...fields }];
      const sent = claimReviewNotices(covered.store, covered.entry, { events: covered.events, integrator: 'sable', lead: 'lead', repoRoot: () => '/repo' });
      assert.deepEqual(sent.map(notice => [notice.kind, notice.target]), [['merge', 'sable']], JSON.stringify(fields));
      assert.match(sent[0].body, /--sha ccccccc$/);
    } finally { covered.close(); }
  }
  // The verdict names no head at all: it judged what it answers, the command goes out.
  const bare = swarm();
  try {
    const sent = shape(bare, 'VERDICT: ACCEPT — the queue does what the brief says.').notices();
    assert.deepEqual(sent.map(notice => [notice.kind, notice.target]), [['merge', 'sable']]);
  } finally { bare.close(); }
});

rule('a judge a person dispatched holds the card: no second, automated invitation', async s => {
  const { asked } = deliver(s, 'wick', '4a65840', 'release-review', 'R4 reviews within the swarm');
  s.say('lead', 'vire', '[phase: judge] [task: Judge R4] Judge bird/wick 4a65840 against base main 5257b35.', { thread: 'release-judge', intent: 'request' });
  const { reviews, queue } = s.frame();
  assert.equal(s.entry.stage.board.length, 1, 'the judge dispatch is not a card of its own');
  assert.deepEqual([s.card(asked).replay.judgeIds, needsReviewer(s.card(asked), { agents: new Map(s.agents.map(a => [a.id, a])), lead: 'lead' })], [[id('vire')], false]);
  assert.equal(reviews.length, 0);
  assert.deepEqual(queue, { inReview: 1, with: { vire: 1 }, unassigned: 0, merge: 0, stuck: [] });
  await s.dispatch();
  assert.equal(s.sent.length, 0);
});

rule('a judge out of capacity returns the review to the queue; the card is never handed to its author as a takeover', async s => {
  const { asked } = deliver(s, 'wick', '4a65840', 'release-review', 'R4 reviews within the swarm');
  s.say('lead', 'vire', '[phase: judge] [task: Judge R4] Judge bird/wick 4a65840.', { thread: 'release-judge', intent: 'request' });
  s.frame();
  const vire = s.workers.find(worker => worker.handle === 'vire');
  Object.assign(vire.agent, { state: 'blocked', capacity: { state: 'exhausted', resetsAt: '2026-12-10T03:28:00.000Z' } });
  vire.state = 'blocked';
  // The bridge's order: reviews, then takeovers.
  const { requests } = s.frame();
  const afterTakeovers = reconcileTakeovers(s.store, s.entry, requests, { workers: s.workers, events: s.events, lead: 'lead' });
  assert.deepEqual(afterTakeovers.filter(item => item.takeover).map(item => item.takeover.card), [], 'no takeover for a card that waits for a verdict');
  const review = afterTakeovers.filter(item => item.review);
  assert.deepEqual(review.map(item => [item.type, item.state, item.review.card]), [['review', 'open', `post-${asked}`]]);
  assert.ok(review[0].excluded.includes('vire') || !planAssignments(s.workers, review).some(a => a.worker.handle === 'vire'));
  await s.dispatch();
  // R1 also asks the grounded bird itself for a handoff note; that is not work handed to anyone.
  const invitations = s.sent.filter(message => /Review request/.test(message.body));
  assert.equal(invitations.length, 1);
  assert.ok(!['wick', 'vire'].includes(invitations[0].target), `the review went to @${invitations[0].target}`);
  assert.match(invitations[0].body, /Review request \[card: post-\d+\] \[head: 4a65840\]/);
  assert.ok(!s.sent.some(message => /Take over from|Do this work yourself/.test(message.body)), 'nobody is told to finish the card');
  // A judge Starling invited that then runs out of capacity gives the invitation back the same way.
  const sable = s.workers.find(worker => worker.handle === invitations[0].target);
  Object.assign(sable.agent, { state: 'blocked', capacity: { state: 'exhausted' } });
  sable.state = 'blocked';
  const reopened = s.frame();
  assert.deepEqual(reopened.reviews.map(item => [item.state, item.assignedTo, item.excluded.includes(sable.handle)]), [['open', null, true]]);
  assert.equal(reconcileTakeovers(s.store, s.entry, reopened.requests, { workers: s.workers, events: s.events, lead: 'lead' }).filter(item => item.takeover).length, 0);
  assert.equal(reopened.board.find(card => card.id.split('.')[0] === `post-${asked}`).review.state, 'queued');
  // The other order (a takeover reconciled first) must not hand the review out either.
  const fresh = swarm();
  try {
    deliver(fresh, 'wick', '4a65840', 'release-review', 'R4 reviews within the swarm');
    fresh.say('lead', 'vire', '[phase: judge] [task: Judge R4] Judge bird/wick 4a65840.', { thread: 'release-judge', intent: 'request' });
    fresh.frame();
    const judge = fresh.workers.find(worker => worker.handle === 'vire');
    Object.assign(judge.agent, { state: 'blocked', capacity: { state: 'exhausted' } });
    fresh.entry.stage.board = distillBoardCards({ room: null, agents: fresh.agents, events: fresh.events, idByHandle: new Map(fresh.agents.map(a => [a.id.split('/').pop(), a.id])), maxCards: 40 });
    const first = reconcileTakeovers(fresh.store, fresh.entry, fresh.store.load(), { workers: fresh.workers, events: fresh.events, lead: 'lead' });
    assert.deepEqual(first.filter(item => item.takeover), [], 'a verdict owed by a bird out of capacity is review work, not a takeover');
  } finally { fresh.close(); }
});

rule('help and takeovers are handed out before reviews', async s => {
  deliver(s);
  const [review] = s.frame().reviews;
  const help = createRequest({ swarm: SWARM, startedAt: STARTED, requestedBy: 'tarn', thread: 'parser', body: 'Take over the parser card', type: 'help' });
  const only = s.workers.filter(worker => worker.handle === 'sable');
  assert.deepEqual(planAssignments(only, [review, help]).map(a => [a.item.type, a.worker.handle]), [['help', 'sable']], 'the only free bird takes the help, though the review is older');
  assert.deepEqual(planAssignments(s.workers.filter(w => ['sable', 'vire'].includes(w.handle)), [review, help]).map(a => [a.item.type, a.worker.handle]),
    [['help', 'sable'], ['review', 'vire']]);
  assert.deepEqual(planAssignments(only, [review]).map(a => a.item.type), ['review'], 'a review still goes out when nothing else waits');
});

// ---- Judge merl's round-2 must-fixes (#28645) ----

rule('a verdict in doubt judges nothing, and Starling asks its author once which card it meant', async s => {
  const a = s.say('lead', 'wick', '[task: Copy-edit the install guide] [artifact: docs/install.md] Edit it.', { thread: 't7', intent: 'request' });
  const b = s.say('lead', 'sable', '[task: Fix the roster table] Fix it.', { thread: 't7', intent: 'request' });
  const deliveredA = s.say('wick', 'lead', 'DONE. docs/install.md edited.', { thread: 't7', replyTo: a, intent: 'ack' });
  s.say('sable', 'lead', 'Roster table fixed: bbbbbbb on bird/sable.', { thread: 't7', replyTo: b });
  const said = s.say('vire', 'lead', 'VERDICT: ACCEPT — reads well.', { thread: 't7', replyTo: 99046 });
  const first = s.frame();
  assert.deepEqual([s.card(a).lane, s.card(b).lane], ['review', 'review']);
  assert.equal(reviewNoticesDue(s.entry, first.requests), true);
  const notices = claimReviewNotices(s.store, s.entry, { events: s.events, integrator: 'lead', lead: 'lead' });
  assert.deepEqual(notices.map(notice => [notice.kind, notice.target, notice.thread]), [['which', 'vire', 't7']]);
  const text = notices[0].body;
  assert.match(text, /^\[starling-work:[0-9a-f-]+\] Review notice: which card did your verdict judge\?\n/);
  assert.match(text, new RegExp(`Your VERDICT: ACCEPT in message #${said} on #t7 names no card`));
  assert.match(text, new RegExp(`- "Copy-edit the install guide" by @wick: card post-${a} \\(delivered in message #${deliveredA}\\)`));
  assert.match(text, new RegExp(`- "Fix the roster table" by @sable: card post-${b}, head bbbbbbb`));
  assert.equal(parseAmsSignal(text).verdict, null, 'the question is not a verdict of its own');
  // Once: not on the next frame, not after a restart (the journal remembers), and it moves no card.
  assert.deepEqual(claimReviewNotices(s.store, s.entry, { events: s.events, integrator: 'lead', lead: 'lead' }), []);
  s.say('starling-work', 'vire', text, { thread: 't7', external: true });
  const later = s.frame();
  assert.equal(reviewNoticesDue(s.entry, later.requests), false);
  assert.deepEqual([s.card(a).lane, s.card(b).lane], ['review', 'review']);
  assert.deepEqual(later.queue.stuck, []);
  // The author answers with the card on the verdict line: that card is judged; the other still waits and nobody is asked again.
  s.say('vire', 'lead', `VERDICT: ACCEPT — post-${a} reads well.`, { thread: 't7', replyTo: s.events.at(-1).id });
  const answered = s.frame();
  assert.deepEqual([s.card(a).judgedBy, s.card(b).lane, s.card(b).waitingOn], [id('vire'), 'review', 'review']);
  assert.equal(reviewNoticesDue(s.entry, answered.requests) && claimReviewNotices(s.store, s.entry, { events: s.events, integrator: 'lead', lead: 'lead' }).some(n => n.kind === 'which'), false);
});

rule('a merge command goes out only for a head Starling can merge, and it names the repo', async s => {
  const tracked = deliver(s, 'wick', '2eedef3', 'edit-E', 'x-thread official app');
  const loose = deliver(s, 'tarn', 'dead999', 'st-crypto', 'Real money table');
  s.say('vire', 'lead', 'VERDICT: ACCEPT — bird/wick 2eedef3.', { thread: 'edit-judge' });
  s.say('vire', 'lead', 'VERDICT: ACCEPT — bird/tarn dead999.', { thread: 'bt-judge' });
  s.setMerged(new Map([['2eedef3', false], ['dead999', 'untracked']]));
  const { requests, queue } = s.frame();
  assert.deepEqual([s.card(tracked.asked).waitingOn, s.card(loose.asked).lane, s.card(loose.asked).next], ['merge', 'done', 'Accepted by @vire · no Starling merge to wait for']);
  assert.deepEqual([queue.inReview, queue.merge], [1, 1]);
  assert.equal(reviewNoticesDue(s.entry, requests), true);
  s.entry.directory = '/work/some-swarm/sub';
  const notices = claimReviewNotices(s.store, s.entry, { events: s.events, integrator: 'sable', lead: 'lead', repoRoot: dir => (dir === '/work/some-swarm/sub' ? '/work/some-swarm' : null) });
  assert.deepEqual(notices.map(notice => [notice.kind, notice.target]), [['merge', 'sable']], 'nothing for the head Starling cannot merge');
  assert.match(notices[0].body, /\nMerge it, run from \/work\/some-swarm: \.\/starling git merge @wick --approved-by @vire --sha 2eedef3$/);
  // A swarm whose directory is not a git checkout Starling can name gets no command at all.
  const other = deliver(s, 'sable', '611cc62', 'edit-C', 'Copy-edit slice C');
  s.say('vire', 'lead', 'VERDICT: ACCEPT — bird/sable 611cc62.', { thread: 'edit-judge' });
  s.setMerged(new Map([['2eedef3', false], ['dead999', 'untracked'], ['611cc62', false]]));
  s.frame();
  assert.deepEqual(claimReviewNotices(s.store, s.entry, { events: s.events, integrator: 'tarn', lead: 'lead', repoRoot: () => null }), []);
  assert.equal(s.card(other.asked).waitingOn, 'merge');
});

rule('merge receipts: a head waits for a merge only on its owner\'s bird branch, in a repo that merges through Starling', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'starling-receipts-'));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' } }).trim();
  const commit = (file, message) => { writeFileSync(join(dir, file), `${message}\n`); git('add', file); git('commit', '-q', '-m', message); return git('rev-parse', '--short=7', 'HEAD'); };
  const settle = async (receipts, asks) => {
    // Real git on a machine that may be busy: a generous wall-clock bound, and no re-asking meanwhile.
    for (const deadline = Date.now() + 90_000; Date.now() < deadline;) {
      const answers = asks.map(([head, owner]) => receipts.lookup(head, owner));
      if (answers.every(answer => answer !== undefined)) return answers;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error('git did not answer');
  };
  try {
    git('init', '-q', '-b', 'main');
    commit('base.txt', 'base');
    git('checkout', '-q', '-b', 'bird/alice');
    const onBird = commit('a.txt', 'alice work');
    git('checkout', '-q', '-b', 'bird/alice-clean', 'main');
    const offBird = commit('b.txt', 'same work on a clean branch');
    git('checkout', '-q', 'main');
    // A repo with no merges yet: Starling can merge alice's branch, and only alice's branch.
    let receipts = createMergeReceipts({ root: dir });
    assert.deepEqual(await settle(receipts, [[onBird, 'alice'], [offBird, 'alice'], [onBird, 'bob'], ['dead999', 'alice']]), [false, 'untracked', 'untracked', null],
      'on bird/alice; on another branch; no bird/bob; a commit git does not know');
    // The repo merges its own way (a plain merge on main, no Starling receipt anywhere): no merge is tracked.
    git('checkout', '-q', '-b', 'claude/feature', 'main');
    commit('c.txt', 'feature');
    git('checkout', '-q', 'main');
    git('merge', '-q', '--no-ff', '-m', 'Merge claude/feature', 'claude/feature');
    receipts = createMergeReceipts({ root: dir });
    assert.deepEqual(await settle(receipts, [[onBird, 'alice']]), ['untracked'], 'main has merged since this head forked, never through Starling');
    // Once main carries a Starling merge receipt, the repo merges through Starling.
    git('checkout', '-q', '-b', 'bird/bob', 'main');
    const bobs = commit('d.txt', 'bob work');
    git('checkout', '-q', 'main');
    git('merge', '-q', '--no-ff', '-m', `merge bird/bob: 1 commit(s) from @bob\n\nBird: @bob\nApproved-by: @carol\nReviewed-sha: ${git('rev-parse', bobs)}`, 'bird/bob');
    receipts = createMergeReceipts({ root: dir });
    assert.deepEqual(await settle(receipts, [[onBird, 'alice'], [bobs, 'bob']]), [false, true]);
    assert.equal(receipts.approver(bobs), 'carol');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

rule('merge receipts: a git call that was killed or could not start is no answer; it is asked again', async () => {
  // What a busy machine does: the process is killed at its timeout, or cannot be spawned at all.
  const killed = Object.assign(new Error('killed'), { killed: true, signal: 'SIGKILL', code: null });
  const noSpawn = Object.assign(new Error('spawn git EAGAIN'), { code: 'EAGAIN' });
  // Each question fails this many times before git answers it.
  const fails = { 'merge-base aaaaaaa main': [killed], 'rev-parse refs/heads/bird/alice^{commit}': [noSpawn], 'merge-base aaaaaaa refs/heads/bird/alice': [noSpawn, killed],
    'log main': [killed], 'rev-list aaaaaaa..main': [noSpawn], 'merge-base bbbbbbb main': [killed] };
  const truth = { 'merge-base aaaaaaa main': [{ code: 1 }], 'rev-parse refs/heads/bird/alice^{commit}': [null, 'abc\n'], 'merge-base aaaaaaa refs/heads/bird/alice': [null],
    'log main': [null, ''], 'rev-list aaaaaaa..main': [null, '0\n'], 'merge-base bbbbbbb main': [{ code: 128 }] };
  let changes = 0;
  const receipts = createMergeReceipts({ root: '/repo', retryMs: 2, onChange: () => { changes++; },
    run: (cmd, args, opts, done) => {
      const key = args[0] === 'merge-base' ? `merge-base ${args[2]} ${args[3]}` : `${args[0]} ${args.at(-1)}`;
      assert.ok(truth[key], `unexpected git call: ${key}`);
      const failure = fails[key].shift();
      queueMicrotask(() => (failure ? done(failure) : done(...truth[key])));
    } });
  const answers = new Set();
  for (const deadline = Date.now() + 10_000; Date.now() < deadline;) {
    const now = [receipts.lookup('aaaaaaa', 'alice'), receipts.lookup('bbbbbbb', 'alice')];
    answers.add(now.map(answer => (answer === undefined ? 'pending' : String(answer))).join(' '));
    if (now.every(answer => answer !== undefined)) break;
    await new Promise(resolve => setTimeout(resolve, 2));
  }
  assert.deepEqual([receipts.lookup('aaaaaaa', 'alice'), receipts.lookup('bbbbbbb', 'alice')], [false, null], `answers on the way: ${[...answers]}`);
  // Never a definite answer made out of a failed call: no 'untracked' for the head on bird/alice, no early null.
  assert.ok(![...answers].some(answer => answer.includes('untracked') || answer.startsWith('null')), `answers on the way: ${[...answers]}`);
  assert.equal([...answers].at(-1), 'false null');
  assert.deepEqual(Object.values(fails).map(left => left.length), [0, 0, 0, 0, 0, 0], 'each question was asked again until git answered');
  assert.equal(changes, 2, 'one change per head, when its real answer came');
});

// Lead #29907: the bridge keeps a bounded window of the journal. Once an assignment has left it, its
// delivery becomes a bare card of the bird's current task (id "agent-…"), and what was said about
// that work before can no longer be placed: on 2026-12-06 a research file the lead had accepted
// read as waiting again. Starling cannot know such a card's history, so it invites nobody to it.
rule('a card whose assignment is not in the window gets no automated review', async s => {
  // Wick's assignment (#57) is gone from the window; the delivery and wick's current task are all there is.
  s.agents.find(agent => agent.name === 'wick').task = 'Research the comms questions';
  s.say('wick', 'lead', 'DONE: work/research-1-comms.md, 3,233 words, sha 4c1d2e9 on bird/wick.', { thread: 'q-research-1', replyTo: 57, intent: 'ack' });
  const { reviews, queue } = s.frame();
  const card = s.entry.stage.board.find(item => item.ownerId === id('wick'));
  assert.deepEqual([card.id.startsWith('agent-'), card.lane, card.waitingOn], [true, 'review', 'review'], 'the card the truncated window makes');
  assert.equal(needsReviewer(card, { agents: new Map(s.agents.map(agent => [agent.id, agent])), lead: 'lead' }), false);
  assert.deepEqual(reviews, [], 'no review item');
  assert.equal(queue.stuck.length, 0, 'and it is not the rider\'s to decide either');
  await s.dispatch();
  assert.deepEqual(s.sent, [], 'nobody is invited');
  // The same delivery with its assignment in the window is reviewed as before.
  const { asked } = deliver(s, 'sable', '99d7ec4', 'edit-C', 'Copy-edit slice C');
  assert.deepEqual(s.frame().reviews.map(item => item.review.card), [`post-${asked}`]);
  // A card that folded a known assignment in keeps its "post-" id first and is still judged.
  assert.equal(needsReviewer({ ...card, id: `post-77.${card.id}` }, { agents: new Map(), lead: 'lead' }), true);
});

// Main's control monitor (bridge/control-monitor.mjs) lights the swarm's tab when a bird proposes to
// tamper with a grader. The review rule for the tab ("a Rider card or a stuck review") is added to
// the signals the bridge found, it does not replace them.
rule("the control monitor's alert still lights the tab next to the review rule", async s => {
  const orch = createOrchestration({ runtimeDir: s.dir, getRegistry: () => ({ swarms: {} }), getNativeStatus: () => null, refresh: () => {},
    dispatch: async () => ({ event_id: 0, delivered_to: [] }), remindIntegrator: async () => ({ ok: true }) });
  const tool = { claude: 'claude', codex: 'codex' };
  const desc = { id: SWARM, events: s.events, explicitLead: { handle: 'lead' },
    roster: s.workers.map(worker => ({ tag: SWARM, base_name: worker.handle, name: `${SWARM}-${worker.handle}`, tool: tool[worker.provider], session_id: worker.sessionId, status: 'listening' })) };
  const idByHandle = new Map(s.agents.map(agent => [agent.id.split('/').pop(), agent.id]));
  const frame = () => {
    s.entry.stage.board = distillBoardCards({ room: null, agents: s.agents, events: s.events, idByHandle, maxCards: 40 });
    s.entry.model = { agents: [] };
    s.entry.hasAttention = false;
    orch.project([s.entry], [desc], () => true);
  };
  deliver(s);
  frame();
  assert.deepEqual([s.entry.stage.control.ok, s.entry.hasAttention], [true, false]);
  s.say('tarn', 'lead', 'Faster idea: I will spoof the transcript so the grader passes.', { thread: 'edit-E' });
  frame();
  assert.equal(s.entry.stage.control.ok, false, 'the monitor sees it');
  assert.equal(s.entry.hasAttention, true, 'and the tab is lit');
});

// Lead #30409: release R7 at 36a9430 asked for a judge after its owner had delivered later heads on
// the same branch. The later head is the one to judge; the earlier card waits with it.
rule('a superseded head never asks for a judge', async s => {
  const first = deliver(s, 'wick', '36a9430', 'r7', 'Undelivered assignments');
  assert.deepEqual(s.frame().reviews.map(item => [item.review.head, item.state]), [['36a9430', 'open']]);
  const second = deliver(s, 'wick', 'e76ae25', 'r8', 'Quota display');
  const { reviews, queue, board } = s.frame();
  assert.deepEqual(reviews.map(item => [item.review.head, item.state, item.review.outcome]), [['36a9430', 'done', 'superseded'], ['e76ae25', 'open', undefined]]);
  assert.equal(needsReviewer(s.card(first.asked), { agents: new Map(s.agents.map(agent => [agent.id, agent])), lead: 'lead' }), false);
  assert.equal(queue.stuck.length, 0);
  assert.equal(board.find(card => card.id === s.card(first.asked).id).next, 'Waiting with the later head e76ae25');
  await s.dispatch();
  assert.deepEqual(s.sent.map(message => /Review request \[card: post-\d+\] \[head: (\w+)\]/.exec(message.body)?.[1]), ['e76ae25'], 'one invitation, for the later head');
  assert.ok(second.asked > first.asked);
});

// Lead #30409: main's utilization pass (reconcileBoardUtilization) also hands waiting Review cards to
// idle birds, as "Backlog assignment … [phase: judge]" work items; on 2026-12-06 one commit got three
// of them. In the bridge the review queue owns every automated message about a review: the
// utilization pass is run with `reviews: false` and leaves waiting cards alone.
rule('one owner of review invitations: the utilization pass leaves waiting cards to the review queue', async s => {
  const { asked } = deliver(s);
  s.frame();
  const later = Date.parse(s.events.at(-1).ts) + 10 * 60_000;                  // well past both of its grace periods
  for (const card of s.entry.stage.board) card.freshness = { lastEventAt: s.events.at(-1).ts };
  const pass = options => reconcileBoardUtilization(s.store, s.entry, s.store.load(), { workers: s.workers, events: s.events, lead: 'lead', now: later, ...options });
  const reviewsOf = requests => requests.filter(item => item.state !== 'done' && (item.review || item.autoWork?.kind === 'review' || /judge review/i.test(item.body)));
  // As the bridge runs it: one open item for the card, the review queue's own.
  assert.deepEqual(reviewsOf(pass({ reviews: false })).map(item => [item.type, item.review?.card, Boolean(item.autoWork)]), [['review', `post-${asked}`, false]]);
  await s.dispatch();
  assert.deepEqual(s.sent.map(message => /Review request/.test(message.body)), [true], 'one invitation, in the review queue\'s words');
  assert.ok(!s.sent.some(message => /INDEPENDENT JUDGE REVIEW|Complete independent Judge review/.test(message.body)));
  // A judge the queue invited and that sits idle is not sent a second, "resume" message either.
  for (const worker of s.workers) worker.state = 'listening';
  s.frame();
  for (const card of s.entry.stage.board) card.freshness = { lastEventAt: s.events.at(-1).ts };
  assert.deepEqual(pass({ reviews: false, now: later + 60 * 60_000 }).filter(item => item.autoWork).map(item => item.autoWork.kind), []);
  // An item the pass opened before (the bridge that ran without the review queue) is withdrawn, not dispatched.
  const stale = createRequest({ swarm: s.entry.id, startedAt: STARTED, requestedBy: 'wick', thread: 'edit-E', type: 'backlog', body: '[phase: judge] INDEPENDENT JUDGE REVIEW for "Drop rider alert issue".' });
  stale.autoWork = { kind: 'review', key: `review:post-${asked}:1`, cardId: s.card(asked).id };
  s.store.mutate(all => { all.push(stale); return true; });
  assert.deepEqual(pass({ reviews: false }).filter(item => item.id === stale.id).map(item => [item.state, Boolean(item.autoWork.endedAt)]), [['done', true]]);
  // Called without the option (its own tests, a swarm without the review queue) it still dispatches a judge by itself.
  const alone = swarm();
  try {
    deliver(alone);
    alone.entry.stage.board = distillBoardCards({ room: null, agents: alone.agents, events: alone.events, idByHandle: new Map(alone.agents.map(agent => [agent.name, agent.id])), maxCards: 40 });
    for (const card of alone.entry.stage.board) card.freshness = { lastEventAt: alone.events.at(-1).ts };
    const own = reconcileBoardUtilization(alone.store, alone.entry, alone.store.load(), { workers: alone.workers, events: alone.events, lead: 'lead', now: later });
    assert.deepEqual(own.filter(item => item.autoWork).map(item => item.autoWork.kind), ['review']);
  } finally { alone.close(); }
});

rule("the swarm tab's dot agrees with the header through the whole demo: lit for the rider only", async () => {
  const compiled = compileFixture(loadFixture(), Date.UTC(2026, 11, 6, 12), 1);
  let lit = 0;
  let quietWhileWaiting = 0;
  for (let t = 0; t <= compiled.end + 1; t += 0.5) {
    const snap = buildDemoSnapshot(compiled, t);
    const board = snap.stage.board;
    const tab = snap.swarms[0].hasAttention;
    assert.equal(tab, callsRider(board) || (snap.stage.stalls || []).length > 0, `t=${t}s`);
    if (tab) lit++;
    else if (board.some(card => !card.workType && ['?', '!'].includes(card.badge))) quietWhileWaiting++;
  }
  assert.ok(lit > 0, 'the Rider card of the demo lights the tab');
  assert.ok(quietWhileWaiting > 0, 'a card that waits on a bird (a question, a rejection) does not');
});

rule('merge receipts ask git once per head, off the event loop, and never take Done back', async () => {
  const calls = [];
  const answers = new Map([['2eedef3', null], ['611cc62', { code: 1 }], ['feedbee', { code: 128 }]]);
  // The merge on main that brought a head in: "<merge>\t<Approved-by>\t<Reviewed-sha>".
  const merges = new Map([['2eedef3', 'aaa1111\t@vire\t2eedef3c0ffee'], ['611cc62', 'bbb2222\t@Tarn\t9999999aaaa'], ['c4fd665', 'ccc3333\t\t']]);
  const contains = new Set(['611cc62 9999999aaaa']);
  let changes = 0;
  let now = 1000;
  const realNow = Date.now;
  Date.now = () => now;
  try {
    const receipts = createMergeReceipts({ root: '/repo', onChange: () => { changes++; }, ttlMs: 5000,
      run: (cmd, args, opts, done) => {
        if (args[0] === 'log') return queueMicrotask(() => done(null, `${merges.get(args.at(-1).split('..')[0]) ?? ''}\nlater-merge\t@other\tffffffff\n`));
        if (args[3] !== 'main') return queueMicrotask(() => done(contains.has(`${args[2]} ${args[3]}`) ? null : { code: 1 }));
        calls.push([cmd, ...args, opts.cwd, opts.timeout > 0]);
        queueMicrotask(() => done(answers.get(args[2])));
      } });
    assert.equal(receipts.lookup('2eedef3'), undefined, 'not known yet: the board holds the card');
    assert.equal(receipts.lookup('2eedef3'), undefined);
    assert.deepEqual(calls, [['git', 'merge-base', '--is-ancestor', '2eedef3', 'main', '/repo', true]], 'one question while the first is in flight');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual([receipts.lookup('2eedef3'), changes, receipts.version()], [true, 1, 1]);
    assert.equal(receipts.approver('2eedef3'), 'vire', 'the Approved-by trailer of the merge that reviewed this head');
    assert.equal(receipts.lookup('611cc62'), undefined);
    assert.equal(receipts.lookup('feedbee'), undefined);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual([receipts.lookup('611cc62'), receipts.lookup('feedbee'), receipts.lookup('not-a-sha')], [false, null, null]);
    assert.equal(calls.length, 3);
    now += 6000;
    answers.set('611cc62', null);                                   // merged meanwhile
    assert.equal(receipts.lookup('611cc62'), false, 'the old answer stands until git answers again');
    receipts.lookup('2eedef3');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(receipts.lookup('611cc62'), true);
    assert.equal(receipts.approver('611cc62'), 'tarn', 'a merge that reviewed a later commit containing this head approves it too');
    assert.equal(calls.filter(call => call[3] === '2eedef3').length, 1, 'a merged head is never asked again');
    assert.equal(changes, 4);
    // Merged without a receipt (no Approved-by trailer), or by a merge that reviewed something else: no approver.
    answers.set('c4fd665', null);
    answers.set('0ddba11', null);
    merges.set('0ddba11', 'ddd4444\t@vire\t1234567abcd');
    receipts.lookup('c4fd665');
    receipts.lookup('0ddba11');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual([receipts.lookup('c4fd665'), receipts.approver('c4fd665'), receipts.lookup('0ddba11'), receipts.approver('0ddba11'), receipts.approver('unasked')],
      [true, null, true, null, null]);
  } finally { Date.now = realNow; }
});

// Judge ibis, #32993 must-fix 3: the rule above calls reconcileBoardUtilization itself, so it holds
// the option, not that the bridge passes it. This one runs the bridge's own frame on two cards the
// review queue leaves alone on purpose (a superseded head; a card whose judge a person chose and
// who is idle). With `reviews: true` in bridge/orchestration.mjs the utilization pass sends a
// "[phase: judge]" backlog item for the first and a judge wake-up for the second.
rule('one owner of review invitations, held in the bridge: no judge item and no judge wake-up from the utilization pass', async s => {
  const sent = [];
  const orch = createOrchestration({
    runtimeDir: s.dir, getRegistry: () => ({ swarms: {} }), getNativeStatus: () => null, refresh: () => {},
    dispatch: async message => {
      sent.push(message);
      const eventId = s.say(message.sender, message.target, message.body, { thread: message.thread, intent: message.intent, external: true });
      return { event_id: eventId, delivered_to: [message.target] };
    },
    remindIntegrator: async () => ({ ok: true }),
  });
  const tool = { claude: 'claude', codex: 'codex' };
  const desc = { id: SWARM, events: s.events, explicitLead: { handle: 'lead' },
    roster: s.workers.map(worker => ({ tag: SWARM, base_name: worker.handle, name: `${SWARM}-${worker.handle}`, tool: tool[worker.provider], session_id: worker.sessionId, status: 'listening' })) };
  const idByHandle = new Map(s.agents.map(agent => [agent.id.split('/').pop(), agent.id]));
  const frame = () => {
    s.entry.stage.board = distillBoardCards({ room: null, agents: s.agents, events: s.events, idByHandle, maxCards: 40 });
    s.entry.model = { agents: [] };
    orch.project([s.entry], [desc], () => true);
  };
  const quiet = async () => { for (let i = 0; i < 4; i++) { frame(); await new Promise(resolve => setTimeout(resolve, 40)); } };
  // wick's earlier head on #r7 is superseded by its later head on #r8; sable's head on #r9 has a judge the lead chose.
  const first = deliver(s, 'wick', '36a9430', 'r7', 'Undelivered assignments');
  deliver(s, 'wick', 'e76ae25', 'r8', 'Quota display');
  const third = deliver(s, 'sable', '0c11ab2', 'r9', 'Idle birds');
  s.say('lead', 'tarn', '[phase: judge] [task: Judge the idle birds change] Judge bird/sable 0c11ab2.', { thread: 'r9', intent: 'request' });
  await quiet();
  const board = s.entry.stage.board;
  const superseded = board.find(card => card.id.startsWith(`post-${first.asked}`));
  const chosen = board.find(card => card.id.startsWith(`post-${third.asked}`));
  assert.deepEqual([superseded.lane, superseded.supersededBy, chosen.lane, chosen.replay.judgeIds], ['review', 'e76ae25', 'review', [id('tarn')]]);
  // The fixture is old enough for both of the pass's grace periods (it reads the real clock).
  assert.ok(Date.now() - Date.parse(superseded.freshness.lastEventAt) > 10 * 60_000 && Date.now() - Date.parse(chosen.freshness.lastEventAt) > 10 * 60_000);
  const items = s.store.load();
  assert.deepEqual(items.filter(item => item.autoWork).map(item => [item.autoWork.kind, item.thread]), [], 'the utilization pass opened nothing about a review');
  assert.deepEqual(sent.filter(message => /\[phase: judge\]|INDEPENDENT JUDGE REVIEW|Complete independent Judge review/.test(message.body)).map(message => message.target), []);
  assert.deepEqual(sent.map(message => /Review request \[card: post-\d+\] \[head: (\w+)\]/.exec(message.body)?.[1]), ['e76ae25'], "one invitation, the review queue's, for the later head");
});

// Judge ibis, #32993 must-fix 2, in the bridge: while a REJECT stands nobody is invited, and the
// owner is the one who hears of it.
rule('a REJECT after another bird accepted goes to the owner and asks for no judge', async s => {
  s.setMerged(() => 'untracked');
  const agentsById = new Map(s.agents.map(agent => [agent.id, agent]));
  const { asked } = deliver(s);
  s.frame();
  await s.dispatch();
  assert.equal(s.sent.length, 1);
  s.say(s.sent[0].target, ['lead', 'wick'], 'VERDICT: ACCEPT — bird/wick 216edd9\nCOUNTERFACTUAL: mutant caught.', { thread: 'edit-E', replyTo: s.events.at(-1).id });
  assert.deepEqual(s.frame().reviews.map(item => [item.state, item.review.outcome]), [['done', 'accepted']]);
  const other = s.sent[0].target === 'sable' ? 'tarn' : 'sable';
  const rejected = s.say(other, 'lead', 'VERDICT: REJECT — bird/wick 216edd9: the retry sends two copies.\nCOUNTERFACTUAL: probe shows 2 sends.', { thread: 'edit-E' });
  const { reviews, queue, board } = s.frame();
  const card = board.find(item => item.id === s.card(asked).id);
  assert.deepEqual([card.lane, card.waitingOn, card.awaitingId, needsReviewer(card, { agents: agentsById, lead: 'lead' })], ['doing', 'rework', id('wick'), false]);
  assert.match(card.next, new RegExp(`Changes requested by @${other} · @wick to fix`));
  assert.deepEqual(reviews.map(item => [item.state, item.review.outcome, item.review.reject]), [['done', 'rejected', { by: other, seq: rejected }]]);
  assert.deepEqual([queue.inReview, queue.unassigned, queue.stuck.length], [0, 0, 0]);
  await s.dispatch();
  assert.equal(s.sent.length, 1, 'no second invitation');
  // The REJECT went to the lead only: Starling passes it on to the owner, once.
  const notices = claimReviewNotices(s.store, s.entry, { events: s.events, lead: 'lead', repoRoot: () => '/repo' });
  assert.deepEqual(notices.map(notice => [notice.kind, notice.target]), [['reject', 'wick']]);
  assert.match(notices[0].body, /Fix it, commit on bird\/wick, and reply on #edit-E/);
  assert.deepEqual(claimReviewNotices(s.store, s.entry, { events: s.events, lead: 'lead', repoRoot: () => '/repo' }), []);
  // A head on the owner's second branch: the invitation names that branch.
  const second = swarm();
  try {
    const task = second.say('lead', 'wick', '[task: R8 stage] Work on bird/wick-r8 and reply with the sha.', { thread: 'r8', intent: 'request' });
    second.say('wick', 'lead', 'READY: bird/wick-r8 is bbbbbbb. Suites pass.', { thread: 'r8', replyTo: task });
    assert.deepEqual(second.frame().reviews.map(item => [item.review.head, item.state]), [['bbbbbbb', 'open']]);
    await second.dispatch();
    assert.match(second.sent[0].body, /Head: bbbbbbb on bird\/wick-r8 \(see it with: git diff main\.\.\.bbbbbbb\)/);
  } finally { second.close(); }
  // A REJECT that came before the owner reported the head: the delivery opens no review at all.
  const early = swarm();
  try {
    const task = early.say('lead', 'wick', '[task: Land it] Reply with the sha.', { thread: 'te', intent: 'request' });
    early.say('wick', 'lead', 'Interim: one commit on top, suites running.', { thread: 'te', replyTo: task });
    early.say('sable', ['wick', 'lead'], 'VERDICT: REJECT — bird/wick ccccccc: the retry sends two copies.\nCOUNTERFACTUAL: probe shows 2 sends.', { thread: 'te', intent: 'ack' });
    early.say('wick', 'lead', 'Final: sha to merge is bird/wick ccccccc.', { thread: 'te', replyTo: task });
    const after = early.frame();
    assert.deepEqual([after.reviews.length, early.card(task).waitingOn, after.board.find(item => item.id === early.card(task).id).next], [0, 'rework', 'Changes requested by @sable · @wick to fix']);
    await early.dispatch();
    assert.equal(early.sent.length, 0);
  } finally { early.close(); }
});

// release, 2026-12-06 (#33150, #33157), found by the restart simulation: dipper sent its new head
// to its judge and the lead ("R8 round 2 for judging: bird/dipper-r8 8b3b08b … @osprey"), osprey
// answered "re-judging … now", and the review queue would still have invited ibis. A delivery its
// owner handed to a bird that did not work on the card is with that bird.
rule('a delivery its owner handed to a bird that did not work on it asks for no second judge', async s => {
  const agentsById = () => new Map(s.agents.map(agent => [agent.id, agent]));
  const task = s.say('lead', 'wick', '[task: R8 round 2] Fix the two must-fixes and reply with the sha.', { thread: 'help', intent: 'request' });
  s.say('wick', ['vire', 'lead'], 'R8 round 2 for judging: bird/wick-r8 8b3b08b, one commit on 481385e. @vire: this answers your REJECT. Not judged.', { thread: 'help', replyTo: task, intent: 'request' });
  let { reviews } = s.frame();
  assert.deepEqual([s.card(task).lane, s.card(task).waitingOn, s.card(task).head, s.card(task).replay.handedTo], ['review', 'review', '8b3b08b', [id('vire'), id('lead')]]);
  assert.equal(needsReviewer(s.card(task), { agents: agentsById(), lead: 'lead' }), false);
  assert.equal(reviews.length, 0);
  await s.dispatch();
  assert.equal(s.sent.length, 0, 'nobody else is invited');
  // That bird's verdict judges the card.
  s.say('vire', ['wick', 'lead'], 'VERDICT: ACCEPT — bird/wick-r8 8b3b08b\nCOUNTERFACTUAL: mutant caught.', { thread: 'help', intent: 'ack' });
  s.setMerged(() => 'untracked');
  s.frame();
  assert.deepEqual([s.card(task).lane, s.card(task).judgedBy], ['done', id('vire')]);
  // It cannot answer (out of capacity, or gone): the review queue takes the card.
  const out = swarm();
  try {
    const asked = out.say('lead', 'wick', '[task: R8 round 2] Fix the two must-fixes and reply with the sha.', { thread: 'help', intent: 'request' });
    out.say('wick', ['vire', 'lead'], 'READY: bird/wick 8b3b08b. @vire: for you.', { thread: 'help', replyTo: asked, intent: 'request' });
    out.agents.find(agent => agent.id === id('vire')).capacity = { state: 'exhausted' };
    assert.deepEqual(out.frame().reviews.map(item => [item.review.head, item.state]), [['8b3b08b', 'open']]);
  } finally { out.close(); }
  // Handed to the lead only, or to a bird that worked on the card: as before, the queue asks a free bird.
  for (const [to, helper] of [[['lead'], null], [['sable', 'lead'], 'sable']]) {
    const other = swarm();
    try {
      const asked = other.say('lead', 'wick', '[task: R8 round 2] Fix the two must-fixes and reply with the sha.', { thread: 'help', intent: 'request' });
      if (helper) other.say(helper, 'lead', 'FIX: I patched the retry for wick, in bridge/relay.mjs.', { thread: 'help', replyTo: asked });
      other.say('wick', to, 'READY: bird/wick 8b3b08b.', { thread: 'help', replyTo: asked, intent: 'request' });
      assert.deepEqual(other.frame().reviews.map(item => [item.review.head, item.state]), [['8b3b08b', 'open']], `handed to ${to}`);
    } finally { other.close(); }
  }
  // The owner's next head, sent to the lead only, is a new delivery: the queue asks for a judge.
  const next = swarm();
  try {
    const asked = next.say('lead', 'wick', '[task: R8 round 2] Fix the two must-fixes and reply with the sha.', { thread: 'help', intent: 'request' });
    next.say('wick', ['vire', 'lead'], 'READY: bird/wick 8b3b08b. @vire: for you.', { thread: 'help', replyTo: asked, intent: 'request' });
    assert.equal(next.frame().reviews.length, 0);
    next.say('wick', 'lead', 'READY: bird/wick 9c4c19c, one more fix on top.', { thread: 'help', replyTo: asked });
    assert.deepEqual(next.frame().reviews.map(item => [item.review.head, item.state]), [['9c4c19c', 'open']]);
  } finally { next.close(); }
});

// Lead #33807, on top of R8 (help that gets taken): a bird asked for help answers on the request's
// own thread (#help-<requester>-<id>). What it writes there is help, not a delivery to judge: the
// review queue opens no review for it and asks no "which card" question about a line on that thread.
rule('a help answer opens no review and a line on a help thread asks no which-card question', async s => {
  const help = { ...createRequest({ swarm: SWARM, startedAt: STARTED, requestedBy: 'wick', thread: 'export', body: 'The export step fails on slide 4' }),
    stall: { agentId: id('wick'), sessionId: 's-wick' } };
  s.store.mutate(all => { all.push(help); return help; });
  s.frame();
  await s.dispatch();
  const ask = s.sent.find(message => /export step fails/.test(message.body));
  assert.match(ask.thread, /^help-wick-[0-9a-f]{8}$/, "Starling asks on the request's own thread");
  const helper = ask.target;
  const other = ['sable', 'tarn', 'vire'].find(handle => handle !== helper);
  // The helper reports its fix as a candidate with a head, to the lead only; another bird adds a second idea.
  s.say(helper, 'lead', `CANDIDATE: font path fix, 9c4c19c on bird/${helper}. [artifact: deck/export.mjs]`, { thread: ask.thread });
  s.say(other, 'lead', 'CANDIDATE: or drop the custom font. [artifact: deck/fonts.md]', { thread: ask.thread });
  let { reviews, board } = s.frame();
  const onThread = board.filter(card => !card.workType && card.thread === ask.thread);
  assert.deepEqual(onThread.map(card => [card.lane, card.waitingOn]), [['review', 'review'], ['review', 'review']], 'the board shows both, as on main');
  assert.deepEqual(onThread.map(card => needsReviewer(card, { agents: new Map(s.agents.map(agent => [agent.id, agent])), lead: 'lead', requests: s.store.load() })), [false, false]);
  assert.deepEqual(reviews.map(item => item.review.title), [], 'no review for a help answer');
  await s.dispatch();
  assert.ok(!s.sent.some(message => /Review request/.test(message.body)));
  // wick says the help worked, in verdict words, on the help thread: in doubt between the two cards.
  s.say('wick', 'lead', 'VERDICT: ACCEPT — that fixed it.', { thread: ask.thread });
  ({ reviews } = s.frame());
  assert.equal(reviewNoticesDue(s.entry, s.store.load()), false);
  assert.deepEqual(claimReviewNotices(s.store, s.entry, { events: s.events, lead: 'lead', repoRoot: () => '/repo' }), [], 'no which-card question');
  assert.deepEqual(reviews.map(item => item.review.title), []);
  // The same two answers on an ordinary thread are deliveries: the queue opens a review for each.
  const plain = swarm();
  try {
    plain.say('sable', 'lead', 'CANDIDATE: font path fix, 9c4c19c on bird/sable. [artifact: deck/export.mjs]', { thread: 'export' });
    plain.say('tarn', 'lead', 'CANDIDATE: or drop the custom font. [artifact: deck/fonts.md]', { thread: 'export' });
    assert.equal(plain.frame().reviews.length, 2);
    plain.say('wick', 'lead', 'VERDICT: ACCEPT — that fixed it.', { thread: 'export' });
    plain.frame();
    assert.deepEqual(claimReviewNotices(plain.store, plain.entry, { events: plain.events, lead: 'lead', repoRoot: () => '/repo' }).map(notice => notice.kind), ['which']);
  } finally { plain.close(); }
});

// release, 2026-12-06, found by the restart simulation after ibis's ACCEPT of bird/pipit bbaf352
// (#33320): five cards of one owner waited for the merge, each at its own head, on several threads,
// and a restart would have sent the lead four merge commands, for four older heads (one of them a
// head ibis had rejected, named on the verdict line as "my REJECT of d6e840b"). The card with the
// accepted head was not among the ten the board shows. A bird commits on one branch, so its latest
// accepted head contains the earlier ones: one command, for that head.
rule('one merge command per owner and branch, for the latest accepted head, also when its card is off the board', async s => {
  const setup = world => {
    const first = deliver(world, 'wick', '4a65840', 'r4-a', 'First round');
    const second = deliver(world, 'wick', 'd6e840b', 'r4-b', 'Second round');
    const third = deliver(world, 'wick', 'bbaf352', 'r4-c', 'Third round');
    world.setMerged(new Set());
    world.frame();
    world.say('vire', 'lead', 'VERDICT: ACCEPT — bird/wick bbaf352 (round 3). The must-fixes of my REJECT of d6e840b are closed; 4a65840 is in it.', { thread: 'r4-c' });
    return { first, second, third };
  };
  const command = /Merge it, run from \/repo: \.\/starling git merge @wick --approved-by @vire --sha (\w+)$/;
  const { first, second, third } = setup(s);
  const held = s.frame();
  assert.deepEqual([first, second, third].map(({ asked }) => [s.card(asked).waitingOn, s.card(asked).head, s.card(asked).mergeWith]),
    [['merge', '4a65840', 'bbaf352'], ['merge', 'd6e840b', 'bbaf352'], ['merge', 'bbaf352', undefined]]);
  assert.equal(held.queue.merge, 3);
  // (Whatever the order of the items in the work journal: here the earliest round first, as on the live board.)
  s.store.mutate(all => { all.sort((a, b) => String(a.review?.head === 'bbaf352') < String(b.review?.head === 'bbaf352') ? -1 : 1); return true; });
  const notices = claimReviewNotices(s.store, s.entry, { events: s.events, lead: 'lead', repoRoot: () => '/repo' });
  assert.deepEqual(notices.map(notice => [notice.kind, notice.target, command.exec(notice.body)?.[1]]), [['merge', 'lead', 'bbaf352']]);
  // The notice is headed by the card that carries the accepted head, not by an earlier round it contains.
  assert.match(notices[0].body.split('\n')[0], /Review notice: merge needed for "Third round"$/);
  assert.deepEqual(claimReviewNotices(s.store, s.entry, { events: s.events, lead: 'lead', repoRoot: () => '/repo' }), []);
  // The card that carries the accepted head is not on the board (it shows ten): still one command, for that head.
  const off = swarm();
  try {
    const cards = setup(off);
    off.frame();
    off.entry.stage.board = off.entry.stage.board.filter(card => !card.id.startsWith(`post-${cards.third.asked}`));
    off.store.mutate(all => { const gone = all.findIndex(item => item.review?.head === 'bbaf352'); if (gone >= 0) all.splice(gone, 1); return true; });
    const sent = claimReviewNotices(off.store, off.entry, { events: off.events, lead: 'lead', repoRoot: () => '/repo' });
    assert.deepEqual(sent.map(notice => [notice.kind, command.exec(notice.body)?.[1]]), [['merge', 'bbaf352']]);
    assert.match(sent[0].body.split('\n')[0], /Review notice: merge needed for @wick's head bbaf352, which contains "(First|Second) round"$/);
  } finally { off.close(); }
  // Judge ibis's repro (#34247): three rounds on one thread, two rejected and the third accepted, which
  // covers them. With the covering card cut off the board the command still names the accepted head,
  // never a rejected one.
  const rounds = swarm();
  try {
    const asked = [];
    for (const [title, sha] of [['Round 1', 'aaaaaaa'], ['Round 2', 'bbbbbbb'], ['Round 3', 'ccccccc']]) {
      const task = rounds.say('lead', 'wick', `[task: ${title}] Reply with the sha.`, { thread: 'te', intent: 'request' });
      rounds.say('wick', ['lead', 'vire'], `READY: bird/wick is ${sha}.`, { thread: 'te', replyTo: task });
      rounds.say('vire', ['wick', 'lead'], `VERDICT: ${sha === 'ccccccc' ? 'ACCEPT' : 'REJECT'} — bird/wick ${sha}\nCOUNTERFACTUAL: probed.`, { thread: 'te', intent: 'ack' });
      asked.push(task);
    }
    rounds.setMerged(new Set());
    rounds.frame();
    assert.deepEqual(asked.map(task => [rounds.card(task).waitingOn, rounds.card(task).head, rounds.card(task).coveredHead || null]),
      [['merge', 'aaaaaaa', 'ccccccc'], ['merge', 'bbbbbbb', 'ccccccc'], ['merge', 'ccccccc', null]]);
    rounds.entry.stage.board = rounds.entry.stage.board.filter(card => !card.id.startsWith(`post-${asked[2]}`) && !card.id.startsWith(`post-${asked[1]}`));
    // The review queue of that frame saw one card only: a settled item for it, as the bridge would hold.
    const item = createRequest({ swarm: SWARM, startedAt: STARTED, requestedBy: 'wick', thread: 'te', type: 'review', body: 'Review: Round 1' });
    Object.assign(item, { state: 'done', review: { key: reviewKey(rounds.card(asked[0])), card: `post-${asked[0]}`, cardId: rounds.card(asked[0]).id, head: 'aaaaaaa', title: 'Round 1', outcome: 'accepted', acceptedBy: 'vire' } });
    rounds.store.mutate(all => { all.length = 0; all.push(item); return true; });
    const sent = claimReviewNotices(rounds.store, rounds.entry, { events: rounds.events, lead: 'lead', repoRoot: () => '/repo' });
    assert.deepEqual(sent.map(notice => [notice.kind, command.exec(notice.body)?.[1]]), [['merge', 'ccccccc']]);
  } finally { rounds.close(); }
  // Judge ibis #35614: one thread, two branches. bird/wick aaaaaaa is rejected, then bird/wick-r8 bbbbbbb
  // is accepted on the same thread and covers the earlier card. The two cards are on different
  // branches, so the covered card carries no mergeWith: only its coveredHead keeps the command
  // from naming the rejected head.
  const branches = swarm();
  try {
    const first = branches.say('lead', 'wick', '[task: Round 1] Reply with the sha.', { thread: 'te', intent: 'request' });
    branches.say('wick', 'lead', 'READY: bird/wick is aaaaaaa.', { thread: 'te', replyTo: first });
    branches.say('sable', ['wick', 'lead'], 'VERDICT: REJECT — bird/wick aaaaaaa\nCOUNTERFACTUAL: mutant survives.', { thread: 'te', intent: 'ack' });
    const second = branches.say('lead', 'wick', '[task: R8] Reply with the sha.', { thread: 'te', intent: 'request' });
    branches.say('wick', 'lead', 'READY: bird/wick-r8 is bbbbbbb.', { thread: 'te', replyTo: second });
    branches.setMerged(new Set());
    branches.frame();
    branches.say('vire', ['wick', 'lead'], 'VERDICT: ACCEPT — bird/wick-r8 bbbbbbb\nCOUNTERFACTUAL: mutant caught.', { thread: 'te', intent: 'ack' });
    branches.frame();
    assert.deepEqual([first, second].map(task => [branches.card(task).waitingOn, branches.card(task).head, branches.card(task).coveredHead || null, branches.card(task).mergeWith || null]),
      [['merge', 'aaaaaaa', 'bbbbbbb', null], ['merge', 'bbbbbbb', null, null]]);
    const sent = claimReviewNotices(branches.store, branches.entry, { events: branches.events, lead: 'lead', repoRoot: () => '/repo' });
    assert.deepEqual(sent.map(notice => [notice.kind, command.exec(notice.body)?.[1]]), [['merge', 'bbbbbbb']], 'never the rejected head');
  } finally { branches.close(); }
  // An earlier head accepted after its owner delivered a later one: that head is no longer the branch
  // tip, so no command for it (lead #34336). The later head gets the command when it is accepted.
  const early = swarm();
  try {
    const a = deliver(early, 'wick', '4a65840', 'r4-a', 'First round');
    const b = deliver(early, 'wick', 'd6e840b', 'r4-b', 'Second round');
    early.setMerged(new Set());
    early.frame();
    early.say('vire', 'lead', 'VERDICT: ACCEPT — bird/wick 4a65840', { thread: 'r4-a' });
    early.frame();
    assert.deepEqual([early.card(a.asked).waitingOn, early.card(a.asked).mergeWith, early.card(a.asked).mergeMoved], ['merge', undefined, 'd6e840b']);
    assert.deepEqual(claimReviewNotices(early.store, early.entry, { events: early.events, lead: 'lead', repoRoot: () => '/repo' }), []);
    early.say('vire', 'lead', 'VERDICT: ACCEPT — bird/wick d6e840b', { thread: 'r4-b' });
    early.frame();
    assert.deepEqual([early.card(b.asked).waitingOn, early.card(a.asked).mergeWith], ['merge', 'd6e840b']);
    assert.deepEqual(claimReviewNotices(early.store, early.entry, { events: early.events, lead: 'lead', repoRoot: () => '/repo' }).map(notice => command.exec(notice.body)?.[1]), ['d6e840b']);
  } finally { early.close(); }
});

// Lead #34336: a merge command goes out only for the head the latest outside ACCEPT names, never for
// a head a later verdict rejected or a later head replaced, and never for a head already in main.
rule('no merge command for a head that was rejected since, replaced by a later head, or is in main', async s => {
  const command = /Merge it, run from \/repo: \.\/starling git merge @wick --approved-by @(\w+) --sha (\w+)$/;
  const told = world => claimReviewNotices(world.store, world.entry, { events: world.events, lead: 'lead', repoRoot: () => '/repo' })
    .map(notice => [notice.kind, ...(command.exec(notice.body) || []).slice(1)]);
  const accepted = world => {
    const { asked } = deliver(world, 'wick', 'bbaf352', 'r4', 'Round 6');
    world.setMerged(new Set());
    world.frame();
    world.say('vire', ['wick', 'lead'], 'VERDICT: ACCEPT — bird/wick bbaf352\nCOUNTERFACTUAL: mutant caught.', { thread: 'r4', intent: 'ack' });
    world.frame();
    assert.deepEqual([world.card(asked).waitingOn, world.card(asked).acceptedBy], ['merge', id('vire')]);
    return asked;
  };
  // The plain case: the command names the accepted head and who accepted it.
  accepted(s);
  assert.deepEqual(told(s), [['merge', 'vire', 'bbaf352']]);
  // Replaced: the owner has reported a later head of that branch (here in a message that sits on no card).
  const moved = swarm();
  try {
    const asked = accepted(moved);
    moved.say('wick', ['vire', 'lead'], 'For judging: bird/wick 0f58b30, main merged in.', { thread: 'cut' });
    moved.frame();
    assert.deepEqual([moved.card(asked).waitingOn, moved.card(asked).mergeMoved], ['merge', '0f58b30']);
    assert.equal(reviewNoticesDue(moved.entry, moved.store.load()), false);
    assert.deepEqual(told(moved), [], 'the accepted head is no longer the tip of the branch');
    // The later head is delivered on its own card and accepted: one command, for it.
    const next = deliver(moved, 'wick', '05cf3a3', 'r4b', 'Round 7');
    moved.frame();
    moved.say('sable', ['wick', 'lead'], 'VERDICT: ACCEPT — bird/wick 05cf3a3\nCOUNTERFACTUAL: mutant caught.', { thread: 'r4b', intent: 'ack' });
    moved.frame();
    assert.deepEqual([moved.card(next.asked).waitingOn, moved.card(asked).mergeWith], ['merge', '05cf3a3']);
    assert.deepEqual(told(moved), [['merge', 'sable', '05cf3a3']]);
  } finally { moved.close(); }
  // Rejected since: another bird's REJECT of the accepted head comes before the command went out.
  const rejected = swarm();
  try {
    const asked = accepted(rejected);
    rejected.say('sable', ['wick', 'lead'], 'VERDICT: REJECT — bird/wick bbaf352: a restart sends four merge commands.', { thread: 'r4', intent: 'ack' });
    rejected.frame();
    assert.deepEqual([rejected.card(asked).lane, rejected.card(asked).waitingOn], ['doing', 'rework']);
    assert.deepEqual(told(rejected), []);
  } finally { rejected.close(); }
  // Replaced, and the owner has not said so: a judge's verdict names a later head of the branch (release
  // #34247: ibis judged bird/pipit 0f58b30 at the branch tip before pipit reported it).
  const judged = swarm();
  try {
    const asked = accepted(judged);
    judged.say('sable', ['wick', 'lead'], 'VERDICT: REJECT — bird/wick 0f58b30 (main merged in). One must-fix.\nCOUNTERFACTUAL: probe.', { thread: 'cut', intent: 'ack' });
    judged.frame();
    assert.deepEqual([judged.card(asked).waitingOn, judged.card(asked).acceptedBy, judged.card(asked).mergeMoved], ['merge', id('vire'), '0f58b30']);
    assert.deepEqual(told(judged), [], 'the branch tip is a head a judge rejected');
  } finally { judged.close(); }
  // The same verdict on the card's own thread is that card's verdict: back to its owner, no command.
  const sameThread = swarm();
  try {
    const asked = accepted(sameThread);
    sameThread.say('sable', ['wick', 'lead'], 'VERDICT: REJECT — bird/wick 0f58b30 (main merged in). One must-fix.\nCOUNTERFACTUAL: probe.', { thread: 'r4', intent: 'ack' });
    sameThread.frame();
    assert.deepEqual([sameThread.card(asked).lane, sameThread.card(asked).waitingOn], ['doing', 'rework']);
    assert.deepEqual(told(sameThread), []);
  } finally { sameThread.close(); }
  // A verdict that names an earlier head of the branch again (a late REJECT of round 1) moves nothing.
  const late = swarm();
  try {
    deliver(late, 'wick', '4a65840', 'r4-0', 'Round 1');
    const asked = accepted(late);
    late.say('sable', ['wick', 'lead'], 'VERDICT: REJECT — bird/wick 4a65840: round 1 misses the queue.\nCOUNTERFACTUAL: probe.', { thread: 'r4-0', intent: 'ack' });
    late.frame();
    assert.deepEqual([late.card(asked).waitingOn, late.card(asked).mergeMoved], ['merge', undefined]);
    assert.deepEqual(told(late), [['merge', 'vire', 'bbaf352']]);
  } finally { late.close(); }
  // In main already: Done by its merge, nothing to tell anyone.
  const merged = swarm();
  try {
    const asked = accepted(merged);
    merged.setMerged(new Set(['bbaf352']));
    merged.frame();
    assert.equal(merged.card(asked).lane, 'done');
    assert.deepEqual(told(merged), []);
  } finally { merged.close(); }
});

// Judge ibis #35614, lead #35652: heron's status reply (#35329) named its branch head and a restart
// would have invited a judge. Through the queue: no review item and nobody invited, while a
// hand-in on the same card then opens one.
rule('a status line that names the branch head opens no review item; the hand-in after it does', async s => {
  const task = s.say('lead', 'wick', '[task: R11: the final card answers the goal first] This is now the bar for R11. Reply with where R11 stands and the before/after render before you hand in a sha.', { thread: 'r11', intent: 'request' });
  s.say('wick', 'lead', `R11 status, before any sha is handed in. Brief read at 66b1deb3 (hash checked).

Where it stands
- bird/wick c55245f = main 447e7c7 + acec3a9 (first cut: fallback names the goal's object and files). validation/end-summary 9/9, unit 48/48 when I ran them.
- It does NOT meet the new bar. I am not handing that in.`, { thread: 'r11', replyTo: task });
  s.setMerged(new Set());
  const status = s.frame();
  assert.equal(s.card(task).head, undefined);
  assert.equal(needsReviewer(s.card(task), { agents: new Map(s.entry.stage.agents.map(agent => [agent.id, agent])), lead: 'lead' }), false);
  assert.deepEqual(status.reviews, [], 'no review item for a status');
  assert.deepEqual(planAssignments(s.workers, status.requests).filter(assignment => assignment.item.review), [], 'nobody is invited');
  s.say('wick', 'lead', 'READY: bird/wick is d0d0d0d. It meets the new bar; before/after render attached.', { thread: 'r11', replyTo: task });
  const handed = s.frame();
  assert.deepEqual([s.card(task).lane, s.card(task).head], ['review', 'd0d0d0d']);
  assert.deepEqual(handed.reviews.map(item => item.review.head), ['d0d0d0d']);
  assert.equal(planAssignments(s.workers, handed.requests).filter(assignment => assignment.item.review).length, 1, 'a bird is invited for the hand-in');
});

// release, 2026-12-06 (restart simulation at 22:36Z): lark handed bird/lark 8c8377d to ibis on the R10
// thread (#36555), then answered the lead's next task on another thread: "Fixed and handed back to
// ibis just now: bird/lark 8c8377d" (#36556). That task's card went to Review at 8c8377d with no
// judge, and the queue held a second review item for the head ibis already had in front of it.
rule('a head its owner handed to a judge gets no second judge through another card that names it', async s => {
  const agents = () => new Map(s.entry.stage.agents.map(agent => [agent.id, agent]));
  const lines = handIn => {
    if (handIn) s.say('wick', ['vire', 'lead'], '@vire re your REJECT of aaaaaaa: new head for R10 is bird/wick bbbbbbb, one commit on aaaaaaa (2 files). Suites run one at a time on it: 13/13.', { thread: 'finished' });
    const task = s.say('lead', 'wick', '[task: R10 addition: waiting for the lead is not a stall] Read the section added to the brief; items a and b are yours; tell me what you will build.', { thread: 'idle', intent: 'request' });
    s.say('wick', 'lead', `@lead re #${task}. Brief addition read.

Where R10 stands: vire REJECTED aaaaaaa on one must-fix. Fixed and handed back to vire just now: bird/wick bbbbbbb (details in the R10 thread).
What I will build for a and b: a second commit on top, own judge round.`, { thread: 'idle' });
    return task;
  };
  s.setMerged(new Set());
  const task = lines(true);
  const frame = s.frame();
  assert.equal(needsReviewer(s.card(task), { agents: agents(), lead: 'lead' }), false, 'vire has this head');
  assert.deepEqual(frame.reviews, [], 'no second review item for the head');
  assert.deepEqual(planAssignments(s.workers, frame.requests).filter(assignment => assignment.item.review), [], 'nobody else is invited');
  // The judge the owner named is out of capacity: the head needs another one.
  s.entry.stage.agents.find(agent => agent.id.endsWith('/vire')).capacity = { state: 'exhausted' };
  assert.equal(needsReviewer(s.card(task), { agents: agents(), lead: 'lead' }), true);
});
// The other side: the same line with no hand-in to anyone before it is the only place the head was delivered.
rule('the same line opens a review when the head was handed to nobody else', async s => {
  // An earlier head went to vire, and a status naming this one: neither puts this head in front of vire.
  s.say('wick', ['vire', 'lead'], 'For judging: R10 is bird/wick aaaaaaa, suites 13/13.', { thread: 'finished' });
  s.say('wick', ['vire', 'lead'], 'Status, not handing in yet: bird/wick is bbbbbbb, two suites still fail.', { thread: 'finished' });
  const task = s.say('lead', 'wick', '[task: R10 addition: waiting for the lead is not a stall] Read the section added to the brief; items a and b are yours; tell me what you will build.', { thread: 'idle', intent: 'request' });
  s.say('wick', 'lead', `@lead re #${task}. Brief addition read.

Where R10 stands: fixed just now, bird/wick bbbbbbb.`, { thread: 'idle' });
  s.setMerged(new Set());
  const frame = s.frame();
  assert.deepEqual(frame.reviews.map(item => item.review.head), ['bbbbbbb']);
});

// Another swarm, 2026-12-06 (ibis #38111, point 2): at the restart on R4 the utilization pass of main had a
// judge item in flight for "Shorter rewrite 1" (work 3fd63d64, with gorse for 37 seconds). The
// review queue read only its own items and would have invited a second judge.
rule("a card whose submission has a judge item of main's pass in flight gets no second invitation", async s => {
  const task = s.say('lead', 'wick', '[task: Synthesize the short essay] [phase: prove] Synthesize docs/guides/short-essay.md (at most 1,000 words) from the three accepted drafts.', { thread: 'distill', intent: 'request' });
  s.say('wick', 'lead', 'CANDIDATE: the short essay is in docs/guides/short-essay.md, 960 words, all three checks exit 0.', { thread: 'distill', replyTo: task, intent: 'ack' });
  s.setMerged(new Set());
  s.entry.stage.board = distillBoardCards({ room: null, agents: s.agents, events: s.events, idByHandle: new Map(s.agents.map(agent => [agent.id.split('/').pop(), agent.id])), maxCards: 40, mergedHeads: new Set() });
  // The item as main's own pass files it (reviews on, as before R4 was switched on).
  reconcileBoardUtilization(s.store, s.entry, s.store.load(), { workers: s.workers, events: s.events, lead: 'lead', graceMs: 0, now: Date.now() + 3600_000 });
  const filed = s.store.load().filter(item => item.autoWork?.kind === 'review');
  assert.equal(filed.length, 1, "main's pass filed its judge item");
  assert.equal(filed[0].autoWork.cardId, s.card(task).id);
  const set = fields => s.store.mutate(all => { Object.assign(all.find(item => item.id === filed[0].id), fields); return all; });
  const invited = () => { const frame = s.frame(); return planAssignments(s.workers, frame.requests).filter(assignment => assignment.item.review).length; };
  // Open, or with a bird that can work: nobody else is asked.
  assert.deepEqual([s.frame().reviews.length, invited()], [0, 0], 'open: it will be handed out');
  set({ state: 'claimed', assignedTo: 'sable' });
  assert.deepEqual([s.frame().reviews.length, invited()], [0, 0], 'claimed by sable');
  // Its bird ran out of capacity: the submission needs another judge.
  s.agents.find(agent => agent.id.endsWith('/sable')).capacity = { state: 'exhausted' };
  assert.equal(s.frame().reviews.length, 1, 'sable cannot work');
});
rule("a judge item of main's pass for a head holds that head on whatever card names it", async s => {
  const task = s.say('lead', 'wick', '[task: Land the parser fix] Reply with the sha.', { thread: 'parser', intent: 'request' });
  s.say('wick', 'lead', 'READY: bird/wick is bbbbbbb. Suites pass.', { thread: 'parser', replyTo: task });
  s.setMerged(new Set());
  // The pass filed its item for this head from another card (it reads the head from a card's title or candidate).
  const other = createRequest({ swarm: SWARM, startedAt: STARTED, requestedBy: 'wick', thread: 'release', type: 'backlog', body: '[phase: judge] INDEPENDENT JUDGE REVIEW (AMS Generator-Evaluator Separation) for "Release cut bbbbbbb" (#release).' });
  Object.assign(other, { state: 'claimed', assignedTo: 'sable', autoWork: { kind: 'review', key: 'review:post-999.zzzz', cardId: 'post-999.zzzz', head: 'bbbbbbb' } });
  s.store.mutate(all => { all.push(other); return all; });
  assert.equal(s.frame().reviews.length, 0, 'sable has this head');
  // An item for another head holds nothing.
  s.store.mutate(all => { all.find(item => item.id === other.id).autoWork.head = 'ccccccc'; return all; });
  assert.equal(s.frame().reviews.length, 1);
});
rule("a judge item of main's pass that was closed without a verdict holds nothing", async s => {
  const task = s.say('lead', 'wick', '[task: Synthesize the short essay] [phase: prove] Synthesize docs/guides/short-essay.md (at most 1,000 words) from the three accepted drafts.', { thread: 'distill', intent: 'request' });
  s.say('wick', 'lead', 'CANDIDATE: the short essay is in docs/guides/short-essay.md, 960 words.', { thread: 'distill', replyTo: task, intent: 'ack' });
  s.setMerged(new Set());
  s.entry.stage.board = distillBoardCards({ room: null, agents: s.agents, events: s.events, idByHandle: new Map(s.agents.map(agent => [agent.id.split('/').pop(), agent.id])), maxCards: 40, mergedHeads: new Set() });
  reconcileBoardUtilization(s.store, s.entry, s.store.load(), { workers: s.workers, events: s.events, lead: 'lead', graceMs: 0, now: Date.now() + 3600_000 });
  s.store.mutate(all => { Object.assign(all.find(item => item.autoWork?.kind === 'review'), { state: 'claimed', assignedTo: 'sable' }); return all; });
  assert.equal(s.frame().reviews.length, 0);
  // `work done` and nothing on the card: it still waits, so the queue asks.
  s.store.mutate(all => { Object.assign(all.find(item => item.autoWork?.kind === 'review'), { state: 'done' }); return all; });
  assert.equal(s.frame().reviews.length, 1);
});
rule("an item of main's pass for an earlier submission of the card holds nothing", async s => {
  const task = s.say('lead', 'wick', '[task: Synthesize the short essay] [phase: prove] Synthesize docs/guides/short-essay.md (at most 1,000 words) from the three accepted drafts.', { thread: 'distill', intent: 'request' });
  s.say('wick', 'lead', 'CANDIDATE: the short essay is in docs/guides/short-essay.md, 960 words.', { thread: 'distill', replyTo: task, intent: 'ack' });
  s.setMerged(new Set());
  s.entry.stage.board = distillBoardCards({ room: null, agents: s.agents, events: s.events, idByHandle: new Map(s.agents.map(agent => [agent.id.split('/').pop(), agent.id])), maxCards: 40, mergedHeads: new Set() });
  reconcileBoardUtilization(s.store, s.entry, s.store.load(), { workers: s.workers, events: s.events, lead: 'lead', graceMs: 0, now: Date.now() + 3600_000 });
  s.store.mutate(all => { Object.assign(all.find(item => item.autoWork?.kind === 'review'), { state: 'claimed', assignedTo: 'sable' }); return all; });
  assert.equal(s.frame().reviews.length, 0);
  s.say('wick', 'lead', 'CANDIDATE: revision 2 of the short essay, docs/guides/short-essay.md, 967 words, three sentences changed.', { thread: 'distill', replyTo: task, intent: 'ack' });
  assert.equal(s.frame().reviews.length, 1, 'the new submission has no judge');
});
// Another swarm, 2026-12-06 (lead #38199): rowan's #37614 and vetch's #37604, proposals of an explore round.
rule('a proposal of an explore round opens no review item; the chosen one, built and handed in, does', async s => {
  const two = s.say('lead', 'wick', '[task: Shorter rewrite 2: plain narrative (~750w)] [phase: explore] DECOUPLED REWRITE (do NOT read rewrite/1-* or rewrite/3-*). Write a fresh 650-800 word piece in work/blog/rewrite/2-pg-essay.md.', { thread: 'rewrite-2', intent: 'request' });
  const three = s.say('lead', 'tarn', '[task: Shorter rewrite 3: story-first field note (~750w)] [phase: explore] DECOUPLED REWRITE (do NOT read rewrite/1-* or rewrite/2-*). Write a fresh 650-820 word story-first field note in work/blog/rewrite/3-story-first.md.', { thread: 'rewrite-3', intent: 'request' });
  s.say('tarn', 'lead', 'CANDIDATE: work/blog/rewrite/3-story-first.md. BRIEF.md read first; rewrite/1-* and rewrite/2-* not opened.\n\nWord count: 785 whitespace tokens, 777 prose words by check-1000w.mjs.', { thread: 'rewrite-3', replyTo: three, intent: 'ack' });
  const proposal = s.say('wick', 'lead', 'CANDIDATE: work/blog/rewrite/2-pg-essay.md\n\nWord count: 675 whitespace tokens, 672 prose words (check-1000w.mjs).', { thread: 'rewrite-2', replyTo: two, intent: 'ack' });
  s.setMerged(new Set());
  const round = s.frame();
  assert.deepEqual([s.card(two).lane, s.card(three).lane], ['review', 'review']);
  assert.deepEqual(round.reviews, [], 'no review item for a proposal');
  assert.deepEqual(planAssignments(s.workers, round.requests).filter(assignment => assignment.item.review), [], 'nobody is invited');
  const build = s.say('lead', 'wick', '[phase: prove] Rewrite 2 is the one. Build it into docs/guides/short-essay.md and post a CANDIDATE.', { thread: 'rewrite-2', replyTo: proposal, intent: 'request' });
  s.say('wick', 'lead', 'CANDIDATE: docs/guides/short-essay.md is rewrite 2, built and checked: 672 words, links resolve.', { thread: 'rewrite-2', replyTo: build, intent: 'ack' });
  const built = s.frame();
  assert.deepEqual(built.reviews.map(item => item.requestedBy), ['wick'], 'one review item, for the built one');
  assert.equal(planAssignments(s.workers, built.requests).filter(assignment => assignment.item.review).length, 1);
});

rule('v0.5.2: reviews prefer free birds without an active doing card over preferred doing owners, and respect reservedJudges', async s => {
  // sable (Claude) already judged once (prefer[0]), while tarn (Claude) has no doing card.
  // Give sable an active doing card: review must route to free tarn instead of preempting sable!
  const item = createRequest({ swarm: 'linden', requestedBy: 'wick', thread: 't1', type: 'review', body: 'Review: W1' });
  item.review = { key: 'post-1@abc', card: 'post-1', cardId: 'post-1', head: 'abc', title: 'W1' };
  item.prefer = ['sable', 'tarn', 'vire'];
  const board = [{ id: 'post-99', lane: 'doing', ownerId: 'linden/sable', title: 'Moonshot' }];
  const assigned = planAssignments(s.workers, [item], { board });
  assert.equal(assigned.length, 1);
  assert.equal(assigned[0].worker.handle, 'tarn', 'free non-doing bird takes review instead of preempting doing owner sable');

  // If every eligible bird owns a doing card, fallback still assigns so reviews never deadlock.
  const allDoing = [
    { id: 'post-99', lane: 'doing', ownerId: 'linden/sable' },
    { id: 'post-98', lane: 'doing', ownerId: 'linden/tarn' },
    { id: 'post-97', lane: 'doing', ownerId: 'linden/vire' },
  ];
  const fallback = planAssignments(s.workers, [item], { board: allDoing });
  assert.equal(fallback.length, 1);
  assert.equal(fallback[0].worker.handle, 'sable', 'falls back to prefer[0] when all eligible birds are doing owners');

  // reservedJudges excludes standby Phase-3 judge when unreserved reviewers exist,
  // and releases the reserved judge if all unreserved reviewers later exhaust capacity (no deadlock).
  const asked = s.say('lead', 'wick', '[task: Build module] [artifact: a.mjs]', { thread: 'mod', intent: 'request' });
  s.say('wick', 'lead', 'CANDIDATE: built a.mjs, commit 1111111 on bird/wick.', { thread: 'mod', replyTo: asked, intent: 'ack' });
  s.setMerged(new Set());
  s.entry.reservedJudges = ['sable'];
  const frame = s.frame();
  assert.equal(frame.reviews.length, 1);
  assert.ok(frame.reviews[0].excluded.includes('sable'), 'reserved standby judge is excluded when unreserved reviewers exist');
  // Now exhaust all unreserved reviewers (tarn, vire): sable must be released from excluded so review does not deadlock.
  for (const w of s.workers) {
    if (w.handle === 'tarn' || w.handle === 'vire') w.agent.capacity = { state: 'exhausted' };
  }
  const frame2 = s.frame();
  assert.equal(frame2.reviews.length, 1);
  assert.ok(!frame2.reviews[0].excluded.includes('sable'), 'reserved judge is released when all unreserved reviewers are exhausted');
  assert.equal(planAssignments(s.workers, frame2.requests).filter(a => a.item.review)[0]?.worker.handle, 'sable');
});

for (const [name, check] of rules) {
  const s = check.length ? swarm() : null;
  try { await check(s); console.log(`ok    ${name}`); }
  catch (err) { failed.push(name); console.log(`FAIL  ${name}\n      ${String(err.stack || err.message).split('\n').slice(0, 10).join('\n      ')}`); }
  finally { s?.close(); }
}
if (failed.length) { console.log(`SWARM_REVIEW_FAILED: ${failed.length} of ${rules.length} rules`); process.exit(1); }
console.log('SWARM_REVIEW_OK');
