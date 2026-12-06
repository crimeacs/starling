// R7: an assignment that did not arrive must not look like one; a bird on a permission prompt must be
// reported; free birds must not sit while work waits.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { claimTakeoverNotices, createRequest, createWorkStore, planAssignments, reconcileTakeovers, reopenUndelivered } from './swarm-work.mjs';
import {
  APPROVAL_GRACE_MS, APPROVAL_NOTICE_AFTER_MS, IDLE_NUDGE_AFTER_MS, applyUndelivered, approvalBlocks, approvalNotice,
  approvalUnable, createNoticeLedger, idleCapacity, idleNotice,
} from './work-watch.mjs';

const NOW = Date.parse('2026-12-06T16:30:00Z');
const at = minutesAgo => new Date(NOW - minutesAgo * 60000).toISOString();
const bird = (handle, state = 'listening', extra = {}) => ({ id: `bain/${handle}`, name: handle, state, sessionId: `${handle}-session`, ...extra });
const card = (id, lane, owner, extra = {}) => ({ id, lane, ownerId: owner ? `bain/${owner}` : null, title: `Card ${id}`, thread: `t-${id}`,
  next: lane === 'todo' ? (owner ? `Not started · assigned to @${owner}` : 'Not started · nobody assigned') : `In progress · @${owner}`,
  freshness: { lastEventAt: at(30) }, ...extra });
const swarm = (agents, board, extra = {}) => ({ id: 'bain', goal: { startedAt: at(120) }, stage: { agents, board }, model: { agents: agents.map(agent => ({ ...agent })) }, ...extra });
const record = (eventId, state, extra = {}) => ({ key: `${eventId}:neon`, eventId, recipient: 'neon', from: 'lead', thread: 'slide-toolkit',
  intent: 'request', conversationId: 'neon-session', state, attempts: state === 'failed' ? 5 : 2,
  reason: 'agentapi exit 1: connection refused', firstAt: at(3), lastAt: at(1), ...extra });
const worker = (agent, provider = 'claude') => ({ handle: agent.id.split('/').pop(), target: `bain-${agent.id.split('/').pop()}`, provider, sessionId: agent.sessionId, state: agent.state, agent });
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
  assert.deepEqual([...unable.get('bain/neon').cards], ['post-27039']);
  assert.equal(unable.get('bain/neon').cause, 'undelivered');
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
  assert.deepEqual([...unable.get('bain/neon').cards], ['row-1'], 'only the card that was never started is offered');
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
  const make = (deliveryEventId, state = 'claimed') => Object.assign(createRequest({ swarm: 'bain', startedAt: entry.goal.startedAt, requestedBy: 'lead', body: `help ${deliveryEventId}` }),
    { state, assignedTo: 'neon', deliveryEventId });
  store.mutate(all => { all.push(make(100), make(101), make(102, 'done')); return all; });
  assert.equal(reopenUndelivered(store, entry, new Set()), null);
  reopenUndelivered(store, entry, new Set([100, 102]));
  assert.deepEqual(store.load().map(item => [item.state, item.assignedTo, item.excluded]), [['open', null, ['neon']], ['claimed', 'neon', []], ['done', 'neon', []]]);
});

const blockedRow = (extra = {}) => ({ name: 'bain-demo', base_name: 'demo', tool: 'claude', status: 'blocked', status_context: 'approval', status_detail: '',
  session_id: 'demo-session', status_age_seconds: 600, headless: true, ...extra });
const asked = (id, minutesAgo, data = {}) => ({ id, type: 'status', instance: 'demo', ts: at(minutesAgo).replace('T', ' ').replace(/\.\d+Z$/, ''),
  data: { status: 'blocked', context: 'approval', tool_name: 'Bash', detail: 'cd /private/tmp/final && rm -rf build...', ...data } });

test('a bird on a permission prompt: the lead is told what was asked after 20 s, the bird cannot work after 2 min', () => {
  const entry = swarm([bird('demo', 'blocked'), bird('lead', 'active'), bird('kite')], [card('post-7', 'doing', 'demo', { title: 'Slide anatomy' })]);
  const read = (roster, events, now = NOW) => approvalBlocks(entry, { roster, events, lead: 'lead', now });

  assert.deepEqual(read([blockedRow({ status: 'active', status_context: 'tool:Bash' })], [asked(1, 10)]), [], 'a working bird is not listed');
  assert.deepEqual(read([blockedRow({ name: 'bain-lead', base_name: 'lead', session_id: 'lead-session' })], []), [], 'the lead\'s own prompt has a person');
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
  assert.deepEqual([...approvalUnable([late])], [['bain/demo', { cause: 'approval', since: NOW - 360000, reason: 'Bash: cd /private/tmp/final && rm -rf build...' }]]);
  // A newer status that is not a prompt in the window: the roster row still says blocked, so it is listed without the detail.
  const stale = read([blockedRow()], [asked(27006, 12), { id: 27100, type: 'status', instance: 'demo', ts: at(11), data: { status: 'active', context: 'tool:Read' } }])[0];
  assert.deepEqual([stale.key, stale.tool, stale.since], ['demo-session:prompt', '', NOW - 600000]);

  const text = approvalNotice(due, entry, { now: NOW });
  assert.match(text, /^@demo is waiting on a permission prompt and cannot go on by itself \(1 min so far; its session is headless, so nobody is at its terminal\)\.\n/);
  assert.match(text, /\nAsked for: Bash: cd \/private\/tmp\/final && rm -rf build\.\.\. \(hcom cuts the text here\)\n/);
  assert.match(text, /\nIt holds: "Slide anatomy" \[doing\]\.\n/);
  assert.match(text, /hcom term bain-demo/);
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

const leadDispatch = (id, minutesAgo, to = ['bain-kite']) => ({ id, type: 'message', ts: at(minutesAgo), data: { from: 'lead', intent: 'request', delivered_to: to, text: 'do it' } });

test('idle capacity: free birds, waiting cards, a quiet lead; said once per quiet spell', () => {
  const agents = [bird('kite'), bird('zane', 'active'), bird('neon'), bird('demo', 'blocked'), bird('lead', 'active')];
  const board = [
    card('c-free', 'todo', null, { title: 'Nobody has this' }),
    card('c-idle-owner', 'todo', 'neon', { title: 'Neon has not started' }),
    card('c-busy-owner', 'todo', 'zane', { title: 'Zane is on it' }),
    card('c-blocked', 'todo', 'demo', { title: 'Demo is on a prompt' }),
    card('c-review', 'review', 'zane', { title: 'Needs a judge' }),
    card('c-reviewed', 'review', 'zane', { reviewerId: 'bain/neon' }),
    card('c-outside', 'todo', null, { outsideTo: ['other'] }),
    card('c-done', 'done', 'zane'),
    card('work-1', 'todo', null, { workType: 'help' }),
  ];
  const entry = swarm(agents, board);
  const workers = agents.slice(0, 4).map(agent => worker(agent));
  const unable = new Map([['bain/demo', { cause: 'approval' }]]);
  const read = (events, extra = {}) => idleCapacity(entry, { workers, requests: [], events, lead: 'lead', unable, now: NOW, ...extra });

  assert.equal(read([leadDispatch(50, 4)]), null, 'the lead dispatched 4 minutes ago: not yet');
  const idle = read([leadDispatch(50, 12), { id: 60, type: 'message', ts: at(1), data: { from: 'lead', intent: 'inform', delivered_to: ['bain-kite'] } }]);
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
  const busy = agents.map(agent => agent.id === 'bain/kite' || agent.id === 'bain/neon' ? { ...agent, state: 'active' } : agent);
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
  const claim = Object.assign(createRequest({ swarm: 'bain', startedAt: goal, requestedBy: 'zane', body: 'help' }), { state: 'claimed', assignedTo: 'kite' });
  assert.equal(one(kite, [claim]), null, 'it holds a queue item');
  // A fresh card is not waiting yet.
  assert.equal(idleCapacity(swarm([kite], [card('c-new', 'todo', null, { freshness: { lastEventAt: at(2) } })]), { workers: [worker(kite)], events: [], lead: 'lead', now: NOW }), null);

  const stuck = Object.assign(createRequest({ swarm: 'bain', startedAt: goal, requestedBy: 'neon', body: 'Take over from @neon: cleaner', priorWorker: { handle: 'neon', provider: 'claude' } }),
    { createdAt: at(15), takeover: { cardId: 'c-free' } });
  const young = Object.assign(createRequest({ swarm: 'bain', startedAt: goal, requestedBy: 'neon', body: 'new help' }), { createdAt: at(1) });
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
