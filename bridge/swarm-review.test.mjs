// R4 (founder, 2026-12-06): a card that waits in Review gets its judge from inside the swarm,
// without the lead doing anything. These rules run the real board adapter, the real work journal
// and the real scheduler; only the transport (send) is a stub that writes the delivered message
// into the journal the way hcom does.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { distillBoardCards, settleBoard } from '../adapter/visual-beats.mjs';
import { parseAmsSignal } from '../adapter/ams.mjs';
import { changeRequest, createSwarmScheduler, createWorkStore, planAssignments, projectWork } from './swarm-work.mjs';
import { createOrchestration } from './orchestration.mjs';
import { cardTitle, claimReviewNotices, createMergeReceipts, needsReviewer, projectReviews, reconcileReviews, reviewInvitation, reviewKey, reviewNoticesDue } from './swarm-review.mjs';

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
  const notices = claimReviewNotices(s.store, s.entry, { events: s.events, integrator: 'sable', lead: 'lead' });
  assert.equal(notices.length, 1, 'one message for the head, not one per card');
  assert.deepEqual([notices[0].kind, notices[0].target], ['merge', 'sable']);
  assert.match(notices[0].body, /Merge it: \.\/starling git merge @wick --approved-by @vire --sha 2eedef3$/);
  assert.deepEqual(claimReviewNotices(s.store, s.entry, { events: s.events, integrator: 'sable', lead: 'lead' }), []);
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
  // is not kept in the closed record.
  const settled = settleBoard(board);
  assert.ok(settled.every(card => card.lane === 'closed' && !card.review));
  assert.deepEqual(settled.map(card => card.next), JSON.parse(before).map(card => card.next));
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

rule('merge receipts ask git once per head, off the event loop, and never take Done back', async () => {
  const calls = [];
  const answers = new Map([['2eedef3', null], ['611cc62', { code: 1 }], ['feedbee', { code: 128 }]]);
  let changes = 0;
  let now = 1000;
  const realNow = Date.now;
  Date.now = () => now;
  try {
    const receipts = createMergeReceipts({ root: '/repo', onChange: () => { changes++; }, ttlMs: 5000,
      run: (cmd, args, opts, done) => { calls.push([cmd, ...args, opts.cwd, opts.timeout > 0]); queueMicrotask(() => done(answers.get(args[2]))); } });
    assert.equal(receipts.lookup('2eedef3'), undefined, 'not known yet: the board holds the card');
    assert.equal(receipts.lookup('2eedef3'), undefined);
    assert.deepEqual(calls, [['git', 'merge-base', '--is-ancestor', '2eedef3', 'main', '/repo', true]], 'one question while the first is in flight');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual([receipts.lookup('2eedef3'), changes, receipts.version()], [true, 1, 1]);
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
    assert.equal(calls.filter(call => call[3] === '2eedef3').length, 1, 'a merged head is never asked again');
    assert.equal(changes, 4);
  } finally { Date.now = realNow; }
});

for (const [name, check] of rules) {
  const s = check.length ? swarm() : null;
  try { await check(s); console.log(`ok    ${name}`); }
  catch (err) { failed.push(name); console.log(`FAIL  ${name}\n      ${String(err.stack || err.message).split('\n').slice(0, 10).join('\n      ')}`); }
  finally { s?.close(); }
}
if (failed.length) { console.log(`SWARM_REVIEW_FAILED: ${failed.length} of ${rules.length} rules`); process.exit(1); }
console.log('SWARM_REVIEW_OK');
