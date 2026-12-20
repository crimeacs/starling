// R7: an assignment that did not arrive must not look like one; a bird on a permission prompt must be
// reported; free birds must not sit while work waits.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { changeRequest, claimTakeoverNotices, createRequest, createWorkStore, inferThreadFromReply, isBareAckMessage, planAssignments, reconcileTakeovers, reopenUndelivered } from './swarm-work.mjs';
import {
  APPROVAL_GRACE_MS, APPROVAL_NOTICE_AFTER_MS, IDLE_NUDGE_AFTER_MS, applyUndelivered, approvalBlocks, approvalNotice,
  approvalUnable, createNoticeLedger, createWatchMemory, idleCapacity, idleNotice, lastLeadDispatch,
} from './work-watch.mjs';

const NOW = Date.parse('2026-12-06T16:30:00Z');
const at = minutesAgo => new Date(NOW - minutesAgo * 60000).toISOString();
const bird = (handle, state = 'listening', extra = {}) => ({ id: `linden/${handle}`, name: handle, state, sessionId: `${handle}-session`, ...extra });
const card = (id, lane, owner, extra = {}) => ({ id, lane, ownerId: owner ? `linden/${owner}` : null, title: `Card ${id}`, thread: `t-${id}`,
  next: lane === 'todo' ? (owner ? `Not started · assigned to @${owner}` : 'Not started · nobody assigned') : `In progress · @${owner}`,
  freshness: { lastEventAt: at(30) }, ...extra });
const swarm = (agents, board, extra = {}) => ({ id: 'linden', goal: { startedAt: at(120) }, stage: { agents, board }, model: { agents: agents.map(agent => ({ ...agent })) }, ...extra });
const record = (eventId, state, extra = {}) => ({ key: `${eventId}:neon`, eventId, recipient: 'neon', from: 'lead', thread: 'slide-toolkit',
  intent: 'request', conversationId: 'neon-session', state, attempts: state === 'failed' ? 5 : 2,
  reason: 'agentapi exit 1: connection refused', firstAt: at(3), lastAt: at(1), ...extra });
const worker = (agent, provider = 'claude') => ({ handle: agent.id.split('/').pop(), target: `linden-${agent.id.split('/').pop()}`, provider, sessionId: agent.sessionId, state: agent.state, agent });
function tempStore(t) {
  const dir = mkdtempSync(join(tmpdir(), 'starling-work-watch-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, store: createWorkStore(dir) };
}

test('the incident: a dispatch that did not arrive is "Not delivered · retrying", then "Could not deliver", never "assigned"', () => {
  const board = () => [card('post-27039', 'todo', 'neon', { thread: 'slide-toolkit', title: 'Pre-build Reusable PPTX Cleaning' }), card('post-9', 'todo', 'demo')];
  // Delivered (no record): the card says assigned.
  let entry = swarm([bird('neon'), bird('demo')], board());
  assert.equal(applyUndelivered(entry, []).size, 0);
  assert.equal(entry.stage.board[0].next, 'Not started · assigned to @neon');
  assert.equal(entry.stage.agents[0].undelivered, undefined);

  // From the moment it is queued, before any failure.
  entry = swarm([bird('neon'), bird('demo')], board());
  assert.equal(applyUndelivered(entry, [record(27039, 'sending', { attempts: 0, reason: '' })]).size, 0);
  assert.equal(entry.stage.board[0].next, 'Not delivered to @neon · sending');
  assert.equal(entry.stage.agents[0].undelivered.state, 'sending');

  // While the relay retries.
  entry = swarm([bird('neon'), bird('demo')], board());
  const before = entry.stage.board[0];
  let unable = applyUndelivered(entry, [record(27039, 'retrying')]);
  assert.equal(entry.stage.board[0].next, 'Not delivered to @neon · retrying');
  assert.deepEqual(entry.stage.board[0].delivery, { state: 'retrying', to: 'neon', eventId: 27039, reason: 'agentapi exit 1: connection refused' });
  assert.equal(entry.stage.board[1].next, 'Not started · assigned to @demo', 'another bird\'s card is untouched');
  assert.equal(entry.stage.agents[0].undelivered.text, 'Not delivered to @neon · retrying');
  assert.equal(entry.model.agents[0].undelivered.state, 'retrying');
  assert.equal(unable.size, 0, 'a message still being retried takes no card away');
  assert.equal(before.next, 'Not started · assigned to @neon', 'the frame\'s shared card object is not changed in place');

  // After the last retry.
  entry = swarm([bird('neon'), bird('demo')], board());
  unable = applyUndelivered(entry, [record(27039, 'failed')]);
  assert.equal(entry.stage.board[0].next, 'Could not deliver to @neon');
  assert.doesNotMatch(entry.stage.board[0].next, /assigned/);
  assert.deepEqual(entry.stage.agents[0].undelivered, { state: 'failed', eventId: 27039, from: 'lead', reason: 'agentapi exit 1: connection refused',
    text: 'Could not deliver to @neon', count: 1 });
  assert.deepEqual([...unable.get('linden/neon').cards], ['post-27039']);
  assert.equal(unable.get('linden/neon').cause, 'undelivered');
});

test('undelivered: matched by thread too, kept apart from other birds, and added to a card already in progress', () => {
  const entry = swarm([bird('neon'), bird('demo')], [
    card('row-1', 'todo', 'neon', { thread: 'slide-toolkit' }),
    card('row-2', 'doing', 'neon', { thread: 'pptx-anatomy' }),
    card('row-3', 'todo', 'demo', { thread: 'slide-toolkit' }),
    card('row-4', 'done', 'neon', { thread: 'slide-toolkit' }),
    card('work-x', 'todo', 'neon', { thread: 'slide-toolkit', workType: 'help' }),
  ]);
  const unable = applyUndelivered(entry, [
    record(27039, 'failed'),
    record(27133, 'failed', { thread: 'pptx-anatomy', from: 'demo' }),
    record(27200, 'failed', { thread: 'slide-toolkit', intent: 'inform' }),
    record(1, 'failed', { recipient: 'ghost', conversationId: 'nobody' }),
  ]);
  const next = Object.fromEntries(entry.stage.board.map(item => [item.id, item.next]));
  assert.equal(next['row-1'], 'Could not deliver to @neon');
  assert.equal(next['row-2'], 'In progress · @neon · #27133 could not be delivered to @neon');
  assert.equal(next['row-3'], 'Not started · assigned to @demo');
  assert.equal(entry.stage.board[3].delivery, undefined, 'a finished card is not marked');
  assert.equal(entry.stage.board[4].delivery, undefined, 'Starling\'s own work cards are not marked');
  assert.deepEqual([...unable.get('linden/neon').cards], ['row-1'], 'only the card that was never started is offered');
  assert.equal(entry.stage.agents[0].undelivered.count, 3);
});

test('a failed delivery offers the card to the swarm, closed to that bird and its harness; the offer ends when the message arrives', t => {
  const { store } = tempStore(t);
  const neon = bird('neon');
  const agents = [neon, bird('kite'), bird('zane')];
  const board = [card('post-27039', 'todo', 'neon', { thread: 'slide-toolkit', title: 'Pre-build Reusable PPTX Cleaning' }), card('post-5', 'doing', 'neon')];
  const entry = swarm(agents, board);
  const workers = [worker(agents[0], 'antigravity'), worker(agents[1], 'antigravity'), worker(agents[2], 'claude')];
  const events = [{ id: 27039, type: 'message', data: { from: 'lead', intent: 'request', thread: 'slide-toolkit', text: 'Build the PPTX cleaner.', delivered_to: ['neon'] } }];
  const unable = applyUndelivered(entry, [record(27039, 'failed')]);
  reconcileTakeovers(store, entry, store.load(), { workers, events, lead: 'lead', unable });
  const [item] = store.load();
  assert.equal(store.load().length, 1, 'one takeover: the undelivered card, not the card the bird is working on');
  assert.deepEqual([item.takeover.cardId, item.takeover.cause, item.excluded, item.avoidProvider], ['post-27039', 'undelivered', ['neon'], 'antigravity']);
  assert.match(item.body, /^Take over from @neon \(the assignment never reached it\): Pre-build Reusable PPTX Cleaning\n/);
  assert.match(item.body, /could not deliver the assignment to @neon: agentapi exit 1: connection refused/);
  assert.match(item.body, /The assignment, from @lead \(message #27039\):\nBuild the PPTX cleaner\./);
  assert.deepEqual(planAssignments(workers, store.load()).map(plan => plan.worker.handle), ['zane'], 'a free bird on another harness gets it');
  // No second takeover on later frames.
  reconcileTakeovers(store, entry, store.load(), { workers, events, lead: 'lead', unable });
  assert.equal(store.load().length, 1);
  assert.deepEqual(claimTakeoverNotices(store, entry).map(notice => notice.takeover.cause), ['undelivered']);
  // The lead sent it again and it arrived: nothing is unable, the unclaimed offer is withdrawn.
  reconcileTakeovers(store, entry, store.load(), { workers, events, lead: 'lead', unable: new Map() });
  assert.deepEqual([store.load()[0].state, Boolean(store.load()[0].takeover.endedAt)], ['done', true]);
});

test('a queue item Starling handed to a bird that never got the message goes back to the queue', t => {
  const { store } = tempStore(t);
  const entry = swarm([bird('neon'), bird('zane')], []);
  const make = (deliveryEventId, state = 'claimed') => Object.assign(createRequest({ swarm: 'linden', startedAt: entry.goal.startedAt, requestedBy: 'lead', body: `help ${deliveryEventId}` }),
    { state, assignedTo: 'neon', deliveryEventId });
  store.mutate(all => { all.push(make(100), make(101), make(102, 'done')); return all; });
  assert.equal(reopenUndelivered(store, entry, new Set()), null);
  reopenUndelivered(store, entry, new Set([100, 102]));
  assert.deepEqual(store.load().map(item => [item.state, item.assignedTo, item.excluded]), [['open', null, ['neon']], ['claimed', 'neon', []], ['done', 'neon', []]]);
});

const blockedRow = (extra = {}) => ({ name: 'linden-demo', base_name: 'demo', tool: 'claude', status: 'blocked', status_context: 'approval', status_detail: '',
  session_id: 'demo-session', status_age_seconds: 600, headless: true, ...extra });
const asked = (id, minutesAgo, data = {}) => ({ id, type: 'status', instance: 'demo', ts: at(minutesAgo).replace('T', ' ').replace(/\.\d+Z$/, ''),
  data: { status: 'blocked', context: 'approval', tool_name: 'Bash', detail: 'cd /private/tmp/final && rm -rf build...', ...data } });

test('a bird on a permission prompt: the lead is told what was asked after 20 s, the bird cannot work after 2 min', () => {
  const entry = swarm([bird('demo', 'blocked'), bird('lead', 'active'), bird('kite')], [card('post-7', 'doing', 'demo', { title: 'Slide anatomy' })]);
  const read = (roster, events, now = NOW) => approvalBlocks(entry, { roster, events, lead: 'lead', now });

  assert.deepEqual(read([blockedRow({ status: 'active', status_context: 'tool:Bash' })], [asked(1, 10)]), [], 'a working bird is not listed');
  assert.deepEqual(read([blockedRow({ name: 'linden-lead', base_name: 'lead', session_id: 'lead-session' })], []), [], 'the lead\'s own prompt has a person');
  assert.deepEqual(read([blockedRow({ session_id: 'another-session' })], []), [], 'a row that is not this stage\'s session is not trusted');
  assert.deepEqual(read([blockedRow({ status_context: 'launch_blocked' })], []), [], 'only a prompt');

  const fresh = read([blockedRow()], [asked(27006, 0.2)])[0];
  assert.deepEqual([fresh.noticeDue, fresh.unable], [false, false], 'a prompt 12 s old may be being answered');
  const due = read([blockedRow()], [asked(27006, 1)])[0];
  assert.deepEqual([due.noticeDue, due.unable, due.tool, due.headless, due.key], [true, false, 'Bash', true, 'demo-session:27006']);
  assert.equal(due.since, NOW - 60000);
  const late = read([blockedRow()], [asked(27006, 6)])[0];
  assert.equal(late.unable, true);
  assert.deepEqual([read([blockedRow()], [asked(27006, 1.9)])[0].unable, read([blockedRow()], [asked(27006, 2.1)])[0].unable], [false, true], 'two minutes of grace');
  assert.equal(approvalUnable([due]).size, 0);
  assert.deepEqual([...approvalUnable([late])], [['linden/demo', { cause: 'approval', since: NOW - 360000, reason: 'Bash: cd /private/tmp/final && rm -rf build...' }]]);
  // A newer status that is not a prompt in the window: the roster row still says blocked, so it is listed without the detail.
  const stale = read([blockedRow()], [asked(27006, 12), { id: 27100, type: 'status', instance: 'demo', ts: at(11), data: { status: 'active', context: 'tool:Read' } }])[0];
  assert.deepEqual([stale.key, stale.tool, stale.since], ['demo-session:prompt', '', NOW - 600000]);

  const text = approvalNotice(due, entry, { now: NOW });
  assert.match(text, /^@demo is waiting on a permission prompt and cannot go on by itself \(1 min so far; its session is headless, so nobody is at its terminal\)\.\n/);
  assert.match(text, /\nAsked for: Bash: cd \/private\/tmp\/final && rm -rf build\.\.\. \(hcom cuts the text here\)\n/);
  assert.match(text, /\nIt holds: "Slide anatomy" \[doing\]\.\n/);
  assert.match(text, /hcom term linden-demo/);
  assert.match(text, /Starling never answers a prompt\./);
  const question = approvalNotice(read([blockedRow()], [asked(27148, 2, { tool_name: 'AskUserQuestion', detail: undefined })])[0], entry, { now: NOW });
  assert.match(question, /^@demo is waiting on a question to the user/);
  assert.match(question, /\nAsked for: AskUserQuestion\n/);
  assert.equal(APPROVAL_NOTICE_AFTER_MS, 20000);
  assert.equal(APPROVAL_GRACE_MS, 120000);
});

test('a bird still on a prompt after the grace: its card is offered to any free bird, and withdrawn when it works again', t => {
  const { store } = tempStore(t);
  const demo = bird('demo', 'blocked');
  const agents = [demo, bird('zane')];
  const entry = swarm(agents, [card('post-7', 'doing', 'demo', { title: 'Slide anatomy' })]);
  const workers = [worker(agents[0], 'claude'), worker(agents[1], 'claude')];
  const unable = approvalUnable(approvalBlocks(entry, { roster: [blockedRow()], events: [asked(27006, 6)], lead: 'lead', now: NOW }));
  reconcileTakeovers(store, entry, store.load(), { workers, lead: 'lead', unable });
  const [item] = store.load();
  assert.deepEqual([item.takeover.cause, item.takeover.cardId, item.excluded, item.avoidProvider], ['approval', 'post-7', ['demo'], null]);
  assert.match(item.body, /^Take over from @demo \(waiting on a permission prompt\): Slide anatomy\n@demo waits on a permission prompt it cannot answer itself \(Bash: cd \/private/);
  assert.deepEqual(planAssignments(workers, store.load()).map(plan => plan.worker.handle), ['zane'], 'another bird on the same harness may take it');
  reconcileTakeovers(store, entry, store.load(), { workers, lead: 'lead', unable: new Map() });
  assert.equal(store.load()[0].state, 'done', 'the prompt was answered: the unclaimed offer is withdrawn');
  // Capacity takeovers are what they were.
  const out = swarm([bird('kira', 'blocked', { capacity: { state: 'exhausted', resetsAt: at(-60) } })], [card('post-8', 'doing', 'kira')]);
  reconcileTakeovers(store, out, store.load(), { workers: [], lead: 'lead' });
  const capacity = store.load().find(row => row.takeover.cardId === 'post-8');
  assert.equal(capacity.takeover.cause, undefined);
  assert.match(capacity.body, /^Take over from @kira \(out of harness capacity\)/);
});

const leadDispatch = (id, minutesAgo, to = ['linden-kite']) => ({ id, type: 'message', ts: at(minutesAgo), data: { from: 'lead', intent: 'request', delivered_to: to, text: 'do it' } });

test('idle capacity: free birds, waiting cards, a quiet lead; said once per quiet spell', () => {
  const agents = [bird('kite'), bird('zane', 'active'), bird('neon'), bird('demo', 'blocked'), bird('lead', 'active')];
  const board = [
    card('c-free', 'todo', null, { title: 'Nobody has this' }),
    card('c-idle-owner', 'todo', 'neon', { title: 'Neon has not started' }),
    card('c-busy-owner', 'todo', 'zane', { title: 'Zane is on it' }),
    card('c-blocked', 'todo', 'demo', { title: 'Demo is on a prompt' }),
    card('c-review', 'review', 'zane', { title: 'Needs a judge' }),
    card('c-reviewed', 'review', 'zane', { reviewerId: 'linden/neon' }),
    card('c-outside', 'todo', null, { outsideTo: ['other'] }),
    card('c-done', 'done', 'zane'),
    card('work-1', 'todo', null, { workType: 'help' }),
  ];
  const entry = swarm(agents, board);
  const workers = agents.slice(0, 4).map(agent => worker(agent));
  const unable = new Map([['linden/demo', { cause: 'approval' }]]);
  const read = (events, extra = {}) => idleCapacity(entry, { workers, requests: [], events, lead: 'lead', unable, now: NOW, ...extra });

  assert.equal(read([leadDispatch(50, 4)]), null, 'the lead dispatched 4 minutes ago: not yet');
  const idle = read([leadDispatch(50, 12), { id: 60, type: 'message', ts: at(1), data: { from: 'lead', intent: 'inform', delivered_to: ['linden-kite'] } }]);
  assert.equal(idle.key, '50', 'the spell is the one since the last dispatch; an inform is not a dispatch');
  assert.deepEqual(idle.free, ['kite'], 'neon holds a card, zane works, demo is on a prompt');
  assert.deepEqual(idle.cards.map(item => [item.id, item.why]), [
    ['c-free', 'nobody assigned'],
    ['c-idle-owner', '@neon is idle and has not started it'],
    ['c-blocked', '@demo cannot work'],
    ['c-review', 'delivered, no judge yet'],
  ]);
  assert.deepEqual(idle.unstarted.map(item => [item.handle, item.title]), [['neon', 'Neon has not started']]);
  const text = idleNotice(idle, entry);
  assert.match(text, /^Free now, with capacity and no card: @kite\. You have not dispatched for 12 min\.\nWaiting on the board:\n- "Nobody has this" \[To do\] #t-c-free: nobody assigned\n/);
  assert.match(text, /\nIdle with their own card not started:\n- @neon: "Neon has not started" #t-c-idle-owner, untouched for 30 min\n/);
  assert.match(text, /Starling says this once/);

  // No dispatch in the window: the goal's start is the beginning of the quiet spell.
  assert.equal(read([]).key, 'start');
  assert.equal(idleCapacity({ ...entry, goal: { startedAt: at(3) } }, { workers, events: [], lead: 'lead', unable, now: NOW }), null, 'a goal three minutes old');
  // Nothing waits for a free bird: no nudge.
  assert.equal(idleCapacity(swarm(agents, [card('c-done', 'done', 'zane')]), { workers, events: [], lead: 'lead', now: NOW }), null);
  // Nobody is free and nobody holds an unstarted card: no nudge.
  const busy = agents.map(agent => agent.id === 'linden/kite' || agent.id === 'linden/neon' ? { ...agent, state: 'active' } : agent);
  assert.equal(idleCapacity(swarm(busy, board), { workers: busy.slice(0, 4).map(agent => worker(agent)), events: [], lead: 'lead', unable, now: NOW }), null);
  assert.equal(IDLE_NUDGE_AFTER_MS, 600000);
});

test('idle capacity: who is not free, and queue items the scheduler cannot place', () => {
  const kite = bird('kite');
  const board = [card('c-free', 'todo', null)];
  const one = (agent, requests = []) => idleCapacity(swarm([agent], board), { workers: [worker(agent)], requests, events: [], lead: 'lead', now: NOW });
  assert.deepEqual(one(kite).free, ['kite']);
  assert.equal(one({ ...kite, capacity: { state: 'exhausted' } }), null, 'out of capacity');
  assert.equal(one({ ...kite, children: [{ state: 'active' }] }), null, 'a fledgling is working');
  assert.equal(one({ ...kite, lastStepAt: at(2) }), null, 'it worked two minutes ago');
  assert.deepEqual(one({ ...kite, lastStepAt: at(20) }).free, ['kite']);
  const goal = swarm([kite], board).goal.startedAt;
  const claim = Object.assign(createRequest({ swarm: 'linden', startedAt: goal, requestedBy: 'zane', body: 'help' }), { state: 'claimed', assignedTo: 'kite' });
  assert.equal(one(kite, [claim]), null, 'it holds a queue item');
  // A fresh card is not waiting yet.
  assert.equal(idleCapacity(swarm([kite], [card('c-new', 'todo', null, { freshness: { lastEventAt: at(2) } })]), { workers: [worker(kite)], events: [], lead: 'lead', now: NOW }), null);

  const stuck = Object.assign(createRequest({ swarm: 'linden', startedAt: goal, requestedBy: 'neon', body: 'Take over from @neon: cleaner', priorWorker: { handle: 'neon', provider: 'claude' } }),
    { createdAt: at(15), takeover: { cardId: 'c-free' } });
  const young = Object.assign(createRequest({ swarm: 'linden', startedAt: goal, requestedBy: 'neon', body: 'new help' }), { createdAt: at(1) });
  const other = Object.assign(createRequest({ swarm: 'other', startedAt: goal, requestedBy: 'neon', body: 'elsewhere' }), { createdAt: at(15) });
  const idle = one(kite, [stuck, young, other]);
  assert.deepEqual(idle.queue.map(item => [item.type, item.why]), [['takeover', 'not for @neon, not for a claude bird']]);
  assert.deepEqual(idle.cards, [], 'a card already offered as a takeover is listed once, in the queue');
  assert.match(idleNotice(idle, swarm([kite], board)), /Waiting in the work queue:\n- takeover [0-9a-f]{8} "Take over from @neon: cleaner": not for @neon, not for a claude bird/);
});

test('the notice ledger says a key once, across restarts', t => {
  const { dir } = tempStore(t);
  const ledger = createNoticeLedger(dir);
  assert.equal(ledger.has('approval:s:1'), false);
  assert.equal(ledger.claim('approval:s:1'), true);
  assert.equal(ledger.claim('approval:s:1'), false);
  assert.equal(ledger.claim('approval:s:2'), true);
  const again = createNoticeLedger(dir);
  assert.equal(again.has('approval:s:1'), true);
  assert.equal(again.claim('approval:s:1'), false);
});

// ---- Must-fixes from the judges of e76ae25 (ibis #29814, osprey #29770) ----

const BUSY = 'no answer from the Antigravity language server within 20 s and its conversation was busy each time Starling looked (4 times), so the message may be waiting there: Starling cannot tell whether it arrived and did not send it again';
const UNREADABLE = 'no answer from the Antigravity language server within 20 s and its conversation could not be read (4 times), so Starling cannot tell whether the message arrived and did not send it again';

test('ibis 1: a message that may have arrived is said as that, and takes no card from the bird (busy and unreadable)', () => {
  for (const reason of [BUSY, UNREADABLE]) {
    const entry = swarm([bird('neon'), bird('demo')], [
      card('post-27039', 'todo', 'neon', { thread: 'slide-toolkit', title: 'Build the deck' }),
      card('post-5', 'doing', 'neon', { thread: 'slide-toolkit' }),
    ]);
    const unable = applyUndelivered(entry, [record(27039, 'failed', { uncertain: true, attempts: 1, reason })]);
    assert.equal(unable.size, 0, 'no takeover is offered for a message that may be waiting in the conversation');
    assert.equal(entry.stage.board[0].next, 'May not have reached @neon');
    assert.deepEqual(entry.stage.board[0].delivery, { state: 'failed', to: 'neon', eventId: 27039, reason, uncertain: true });
    assert.equal(entry.stage.board[1].next, 'In progress · @neon · #27039 may not have reached @neon');
    assert.deepEqual([entry.stage.agents[0].undelivered.text, entry.stage.agents[0].undelivered.uncertain], ['May not have reached @neon', true]);
    assert.ok(!JSON.stringify(entry.stage).includes('Could not deliver'), 'nothing on the board says it did not arrive');
  }
  // The same record without the mark is a definite failure: the card is offered, as before.
  const entry = swarm([bird('neon')], [card('post-27039', 'todo', 'neon', { thread: 'slide-toolkit' })]);
  const unable = applyUndelivered(entry, [record(27039, 'failed')]);
  assert.deepEqual([...unable.keys()], ['linden/neon']);
  assert.equal(entry.stage.board[0].next, 'Could not deliver to @neon');
  // The idle nudge names such a card truthfully.
  const agents = [bird('kite'), bird('neon'), bird('lead', 'active')];
  const waiting = swarm(agents, [card('post-27039', 'todo', 'neon', { thread: 'slide-toolkit', title: 'Build the deck' })]);
  applyUndelivered(waiting, [record(27039, 'failed', { uncertain: true, reason: BUSY })]);
  const idle = idleCapacity(waiting, { workers: agents.slice(0, 2).map(agent => worker(agent)), events: [], lead: 'lead', now: NOW });
  assert.deepEqual(idle.cards.map(item => item.why), ['may not have reached @neon: ask it before you give the card to another bird']);
});

test('osprey 2: a prompt that outlasts the event window keeps its key and its text', t => {
  const entry = swarm([bird('demo', 'blocked'), bird('lead', 'active')], []);
  const { dir } = tempStore(t);
  const memory = createWatchMemory(dir);
  const read = (roster, events) => approvalBlocks(entry, { roster, events, lead: 'lead', now: NOW, remembered: id => memory.get(`prompt:${id}`) })[0];
  // In the window: the status event names the prompt. The caller keeps what it said.
  const row = blockedRow({ status_age_seconds: 95 * 60 });
  const first = read([row], [asked(27148, 95, { tool_name: 'AskUserQuestion', detail: 'Which palette?' })]);
  assert.deepEqual([first.key, first.eventId, first.tool, first.detail, first.since], ['demo-session:27148', 27148, 'AskUserQuestion', 'Which palette?', NOW - 95 * 60000]);
  assert.equal(memory.set(`prompt:${first.sessionId}`, { eventId: first.eventId, since: first.since, tool: first.tool, detail: first.detail }), true);
  assert.equal(memory.set(`prompt:${first.sessionId}`, { eventId: first.eventId, since: first.since, tool: first.tool, detail: first.detail }), false, 'written only when it changes');
  // The event has left the window (no status of this bird is in it): same key, same text, same start.
  const later = read([row], [{ id: 29000, type: 'status', instance: 'kite', ts: at(1), data: { status: 'active' } }]);
  assert.deepEqual([later.key, later.eventId, later.tool, later.detail, later.since], ['demo-session:27148', 27148, 'AskUserQuestion', 'Which palette?', NOW - 95 * 60000]);
  assert.match(approvalNotice(later, entry, { now: NOW }), /^@demo is waiting on a question to the user .*\nAsked for: AskUserQuestion: Which palette\?\n/);
  // A restarted bridge reads the same memory from disk.
  const again = approvalBlocks(entry, { roster: [row], events: [], lead: 'lead', now: NOW, remembered: id => createWatchMemory(dir).get(`prompt:${id}`) })[0];
  assert.equal(again.key, 'demo-session:27148');
  // Without the memory this is the degraded notice the bridge sent a second time.
  const forgotten = approvalBlocks(entry, { roster: [row], events: [], lead: 'lead', now: NOW })[0];
  assert.deepEqual([forgotten.key, forgotten.tool], ['demo-session:prompt', '']);
  // What is kept is not trusted for another prompt: a roster row that began at another time, or a newer status in the window.
  assert.equal(read([blockedRow({ status_age_seconds: 4 * 60 })], []).key, 'demo-session:prompt', 'the row began 4 minutes ago, the kept prompt 95');
  assert.equal(read([row], [{ id: 29001, type: 'status', instance: 'demo', ts: at(3), data: { status: 'active', context: 'tool:Read' } }]).key, 'demo-session:prompt');
  // The bird works again: the caller drops it.
  assert.deepEqual([memory.delete('prompt:demo-session'), memory.delete('prompt:demo-session'), memory.get('prompt:demo-session')], [true, false, null]);
});

test('osprey note: a bird with a person at its terminal is reported, and its cards are never offered', () => {
  const entry = swarm([bird('demo', 'blocked'), bird('lead', 'active')], [card('post-7', 'doing', 'demo', { title: 'Slide anatomy' })]);
  const read = row => approvalBlocks(entry, { roster: [row], events: [asked(27006, 45)], lead: 'lead', now: NOW })[0];
  const attended = read(blockedRow({ headless: false }));
  assert.deepEqual([attended.noticeDue, attended.unable, attended.headless], [true, false, false], '45 minutes on a prompt, with a terminal');
  assert.equal(approvalUnable([attended]).size, 0);
  const text = approvalNotice(attended, entry, { now: NOW });
  assert.match(text, /\nIts session has a terminal, so its cards stay with it: Starling offers them to nobody\.$/);
  assert.doesNotMatch(text, /offers its open cards/);
  const headless = read(blockedRow());
  assert.equal(headless.unable, true);
  assert.match(approvalNotice(headless, entry, { now: NOW }), /\nIf it still waits 2 min after it was asked, Starling offers its open cards to the other birds\.$/);
});

test('osprey 3: one quiet spell is one key and a true duration after the dispatch has left the window', () => {
  const agents = [bird('kite'), bird('lead', 'active')];
  const entry = swarm(agents, [card('c-free', 'todo', null, { title: 'Nobody has this' })], { goal: { startedAt: at(3060) } });
  const workers = [worker(agents[0])];
  const read = (events, lastDispatch) => idleCapacity(entry, { workers, requests: [], events, lead: 'lead', now: NOW, lastDispatch });
  // The dispatch is in the window.
  const events = [leadDispatch(100, 175)];
  const seen = lastLeadDispatch(events, workers, 'lead');
  assert.deepEqual(seen, { id: 100, at: NOW - 175 * 60000 });
  const first = read(events, seen);
  assert.deepEqual([first.key, first.quietFor, first.atLeast], ['100', 175 * 60000, false]);
  // It has left the window; the caller remembers it. Same spell: same key, and the duration is still counted from it.
  const window = [{ id: 5000, type: 'status', instance: 'kite', ts: at(90), data: { status: 'listening' } }];
  assert.equal(lastLeadDispatch(window, workers, 'lead'), null);
  const later = read(window, seen);
  assert.deepEqual([later.key, later.quietFor, later.atLeast], ['100', 175 * 60000, false]);
  assert.match(idleNotice(later, entry), /You have not dispatched for 175 min\./);
  // No dispatch known at all (a bridge started late in a long swarm): the window began after the goal did, so
  // the spell is at least as long as the window, and the notice says no more than that.
  const unknown = read(window, null);
  assert.deepEqual([unknown.key, unknown.quietFor, unknown.atLeast], ['start', 90 * 60000, true]);
  assert.match(idleNotice(unknown, entry), /You have not dispatched for at least 90 min\./);
  assert.doesNotMatch(idleNotice(unknown, entry), /3060/);
  // A window that reaches back to the goal's start: the goal's start is the true beginning.
  const young = swarm(agents, entry.stage.board, { goal: { startedAt: at(40) } });
  const whole = idleCapacity(young, { workers, events: [{ id: 1, type: 'status', instance: 'kite', ts: at(45), data: {} }], lead: 'lead', now: NOW, lastDispatch: null });
  assert.deepEqual([whole.key, whole.quietFor, whole.atLeast], ['start', 40 * 60000, false]);
  // Left out, the dispatch is read from the events, as before.
  assert.equal(idleCapacity(entry, { workers, events, lead: 'lead', now: NOW }).key, '100');
  // osprey's corner: no dispatch known and no event of the swarm in the window. The nudge is due, without a duration.
  const blind = read([], null);
  assert.deepEqual([blind.key, blind.quietFor, blind.atLeast], ['start', null, false]);
  assert.match(idleNotice(blind, entry), /^Free now, with capacity and no card: @kite\.\nWaiting on the board:/);
  assert.doesNotMatch(idleNotice(blind, entry), /not dispatched|3060/);
});

test('ibis note 1: a card with a message that may have arrived is never offered, whatever else failed on it, in either order', () => {
  const run = records => {
    const entry = swarm([bird('neon'), bird('demo')], [card('post-7', 'todo', 'neon', { thread: 'slide-toolkit', title: 'Build the deck' })]);
    const unable = applyUndelivered(entry, records);
    return { unable, next: entry.stage.board[0].next, mark: entry.stage.agents[0].undelivered };
  };
  // The assignment may have arrived; a later request on its thread failed for certain.
  let seen = run([record(7, 'failed', { uncertain: true, reason: BUSY }), record(9, 'failed')]);
  assert.equal(seen.unable.size, 0, 'no takeover: #7 may be in the conversation');
  assert.equal(seen.next, 'May not have reached @neon');
  assert.deepEqual([seen.mark.text, seen.mark.eventId, seen.mark.count], ['May not have reached @neon', 7, 2]);
  // The other order: the assignment failed for certain, its re-send may have arrived.
  seen = run([record(7, 'failed'), record(9, 'failed', { uncertain: true, reason: UNREADABLE })]);
  assert.equal(seen.unable.size, 0);
  assert.equal(seen.next, 'May not have reached @neon');
  assert.equal(seen.mark.eventId, 9);
  // Two certain failures: offered, as before; the newest is named.
  seen = run([record(7, 'failed'), record(9, 'failed')]);
  assert.deepEqual([[...seen.unable.keys()], seen.next, seen.mark.eventId], [['linden/neon'], 'Could not deliver to @neon', 9]);
  // Another card of the same bird with a certain failure is still offered.
  const entry = swarm([bird('neon')], [card('post-7', 'todo', 'neon', { thread: 'slide-toolkit' }), card('post-20', 'todo', 'neon', { thread: 'charts' })]);
  const unable = applyUndelivered(entry, [record(7, 'failed', { uncertain: true, reason: BUSY }), record(20, 'failed', { thread: 'charts' })]);
  assert.deepEqual([...unable.get('linden/neon').cards], ['post-20']);
});

test('v0.5.2: reconcileTakeovers suppresses transient capacity probes for active shippers and rate-limits takeover reopens', t => {
  const { store } = tempStore(t);
  const astra = bird('astra2', 'active', { capacity: { state: 'exhausted', resetsAt: at(-60) } });
  const entry = swarm([astra, bird('zane')], [card('post-9', 'doing', 'astra2', { title: 'W04 audit' })]);
  const workers = [worker(astra, 'codex'), worker(bird('zane'), 'claude')];
  const recentMsg = [{ id: 100, type: 'message', ts: new Date(NOW - 41_000).toISOString(), data: { from: 'astra2', text: 'CANDIDATE: shipped W04' } }];
  // Active shipper posted 41s ago: transient capacity probe must NOT trigger a takeover.
  reconcileTakeovers(store, entry, store.load(), { workers, events: recentMsg, lead: 'lead', nowMs: NOW });
  assert.equal(store.load().length, 0, 'no false-positive capacity takeover for active shipper');

  // Permission-prompt takeover opens once, withdraws when prompt clears, and MUST NOT re-blast within 10m cooldown.
  const hera = bird('hera', 'blocked');
  const hEntry = swarm([hera, bird('zane')], [card('post-10', 'doing', 'hera', { title: 'Phasehunter' })]);
  const hWorkers = [worker(hera, 'claude'), worker(bird('zane'), 'claude')];
  const unable = new Map([[hera.id, { cause: 'approval', reason: 'Bash: cd /tmp' }]]);
  reconcileTakeovers(store, hEntry, store.load(), { workers: hWorkers, lead: 'lead', unable, nowMs: NOW });
  assert.equal(store.load().filter(r => r.takeover?.cardId === 'post-10' && r.state === 'open').length, 1);
  // Flickers off at +1m -> withdrawn.
  reconcileTakeovers(store, hEntry, store.load(), { workers: hWorkers, lead: 'lead', unable: new Map(), nowMs: NOW + 60_000 });
  assert.equal(store.load().find(r => r.takeover?.cardId === 'post-10').state, 'done');
  // Flickers back on at +2m (within 10m cooldown) -> MUST stay done, no duplicate blast.
  reconcileTakeovers(store, hEntry, store.load(), { workers: hWorkers, lead: 'lead', unable, nowMs: NOW + 120_000 });
  assert.equal(store.load().find(r => r.takeover?.cardId === 'post-10').state, 'done', 'cooldown suppresses duplicate takeover blast');
  // After 10m cooldown (+12m) -> allowed to reopen.
  reconcileTakeovers(store, hEntry, store.load(), { workers: hWorkers, lead: 'lead', unable, nowMs: NOW + 12 * 60_000 });
  assert.equal(store.load().find(r => r.takeover?.cardId === 'post-10').state, 'open', 'reopens once cooldown expires');
});

test('v0.5.3: isBareAckMessage suppresses pure ack chatter while preserving substantive ack replies', () => {
  assert.equal(isBareAckMessage({ data: { intent: 'ack', text: 'ack' } }), true);
  assert.equal(isBareAckMessage({ data: { intent: 'ack', text: 'Got it, on it!' } }), true);
  assert.equal(isBareAckMessage({ data: { intent: 'ack', text: 'Noted, standing by.' } }), true);
  assert.equal(isBareAckMessage({ data: { intent: 'ack', text: '' } }), true);
  // Substantive replies sent with intent="ack" MUST NOT be suppressed.
  assert.equal(isBareAckMessage({ data: { intent: 'ack', text: 'Done' } }), false);
  assert.equal(isBareAckMessage({ data: { intent: 'ack', text: 'LGTM' } }), false);
  assert.equal(isBareAckMessage({ data: { intent: 'ack', text: 'CANDIDATE: docs/a.md, 672 words.' } }), false);
  assert.equal(isBareAckMessage({ data: { intent: 'ack', text: 'VERDICT: ACCEPT — 9c4c19c' } }), false);
  assert.equal(isBareAckMessage({ data: { intent: 'ack', text: 'FINDING: S06 returns 403' } }), false);
  assert.equal(isBareAckMessage({ data: { intent: 'ack', text: 'Got it, starting the refactor of bridge/swarm-work.mjs now and will run tests.' } }), false);
  // Non-ack intents are never suppressed.
  assert.equal(isBareAckMessage({ data: { intent: 'inform', text: 'Got it' } }), false);
  assert.equal(isBareAckMessage({ data: { intent: 'request', text: 'ok' } }), false);
});

test('v0.5.3: inferThreadFromReply inherits parent thread without foreign/local ID collisions', () => {
  const map = new Map([['42', 'local-work'], ['42:ABCD', 'remote-work'], ['999', '#bad thread!']]);
  assert.equal(inferThreadFromReply(map, '42'), 'local-work');
  assert.equal(inferThreadFromReply(map, '42:ABCD'), 'remote-work');
  // Unseen foreign token must NOT collide with local #42!
  assert.equal(inferThreadFromReply(map, '42:WXYZ'), '');
  assert.equal(inferThreadFromReply(map, '999'), '');
  assert.equal(inferThreadFromReply(map, 'not-a-token'), '');

  const events = [
    { id: 42, type: 'message', data: { thread: 'local-work' } },
    { id: 900, type: 'message', data: { thread: '#remote-work', _relay: { id: 42, short: 'ABCD' } } },
    { id: 501, type: 'life', data: { thread: 'ignored' } },
  ];
  assert.equal(inferThreadFromReply(events, '42'), 'local-work');
  assert.equal(inferThreadFromReply(events, '42:ABCD'), 'remote-work');
  assert.equal(inferThreadFromReply(events, '42:WXYZ'), '');
  assert.equal(inferThreadFromReply(events, '501'), '');
});

test('v0.5.3: changeRequest reopen supports prefix IDs, operator access, idempotency, and clears stale claim metadata', t => {
  const { store } = tempStore(t);
  const entry = swarm([bird('vire'), bird('sable')], []);
  const item = createRequest({ swarm: 'linden', startedAt: entry.goal.startedAt, requestedBy: 'lead', thread: 't1', body: 'Review W1' });
  Object.assign(item, {
    state: 'claimed', assignedTo: 'vire', assignedTarget: 'linden-vire',
    assignedSessionId: 'sess-1', claimedAt: at(1), deliveryEventId: 42, error: 'stale err',
  });
  store.mutate(all => { all.push(item); return all; });

  // Unambiguous 8-char prefix + operator reopen clears stale claim fields and deduplicates excluded.
  const prefix = item.id.slice(0, 8);
  const reopened = changeRequest(store, entry, { action: 'reopen', id: prefix, sender: 'operator', lead: 'lead' });
  assert.equal(reopened.state, 'open');
  assert.equal(reopened.assignedTo, null);
  assert.deepEqual(reopened.excluded, ['vire']);
  assert.equal(reopened.assignedTarget, undefined);
  assert.equal(reopened.assignedSessionId, undefined);
  assert.equal(reopened.claimedAt, undefined);
  assert.equal(reopened.deliveryEventId, undefined);
  assert.equal(reopened.error, undefined);

  // Calling reopen a second time is idempotent (alreadyOpen: true), not a throw.
  const again = changeRequest(store, entry, { action: 'reopen', id: prefix, sender: 'vire', lead: 'lead' });
  assert.equal(again.alreadyOpen, true);
  assert.equal(again.state, 'open');
});

