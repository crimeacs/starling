// R10: a swarm that has finished looks finished. Run: node --test bridge/swarm-quiet.test.mjs
// The three fixtures have the shape of real swarms on 2026-12-06 (lanes, owners, states and times; none of
// their text): `slide` is bainintro an hour after its lead's last answer, `strat` is mmofstrat while a judge
// held a review, `prose` is edit: a lead that leads other live swarms, and birds that are all gone.
// Every test states its counterfactual: the one change that must flip the reading.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { settleBoard } from '../adapter/visual-beats.mjs';
import { createOrchestration } from './orchestration.mjs';
import { closeOutsideWork, createJournalMessages, loadSwarmEnds, resolveSwarmLifecycle, saveSwarmEnd } from './swarm-end.mjs';
import { FINISHED_LABEL_AFTER_MS, IDLE_END_AFTER_MS, idleEndReopens, lastSignOfWork, leftoverLine, outsideWork, readQuiet } from './swarm-quiet.mjs';
import { createRequest, createWorkStore } from './swarm-work.mjs';
import { idleNotice } from './work-watch.mjs';

const NOW = Date.parse('2026-12-06T20:40:00Z');
const at = min => new Date(NOW - min * 60000).toISOString();
const START = '2026-12-06T15:57:05.903Z';
const card = (id, lane, extra = {}) => ({ id, lane, label: id, thread: `t-${id}`, ownerId: null, reviewerId: null, awaitingId: null, ...extra });

/** bainintro, 53 minutes after its last bird went quiet. */
function slide() {
  const agents = [
    { id: 's/lead', isLead: true, state: 'inactive', parked: true, turn: { lastStep: 'answer', lastStepAt: at(71) }, children: [] },
    { id: 's/neon', state: 'inactive', parked: true, turn: { lastStep: 'answer', lastStepAt: at(198) }, children: [] },
    { id: 's/zumi', state: 'blocked', capacity: { state: 'exhausted' }, children: [] },
    { id: 's/carto', state: 'listening', children: [] },
    { id: 's/judge', state: 'listening', children: [] },
  ];
  const board = [
    card('v7', 'done', { ownerId: 's/carto', reviewerId: 's/judge', freshness: { lastEventAt: at(54) } }),
    card('v8', 'done', { ownerId: 's/carto', reviewerId: 's/judge', freshness: { lastEventAt: at(61) } }),
    card('v9', 'done', { freshness: { lastEventAt: at(72) } }),
    card('v9b', 'review', { ownerId: 's/carto', freshness: { lastEventAt: at(87) } }),
    card('v4', 'todo', { freshness: { lastEventAt: at(184) } }),
    card('bio', 'done', { freshness: { lastEventAt: at(199) } }),
  ];
  const requests = [
    { id: 'stall-1', swarm: 'slide', startedAt: START, type: 'help', state: 'done', requestedBy: 'demo', assignedTo: 'carto', thread: 'work-stall1', stall: { agentId: 's/demo', endedAt: at(116) } },
    { id: 'rider-1', swarm: 'slide', startedAt: START, type: 'human', reason: 'decision', state: 'open', requestedBy: 'carto', thread: 'work-stall1', title: 'Decision needed on @demo' },
  ];
  const events = [
    { id: 9001, type: 'message', ts: at(72), data: { from: 'judge', thread: 't-v9', text: 'VERDICT: ACCEPT' } },
    { id: 9002, type: 'message', ts: at(71), data: { from: 'starling-work', thread: 'slide-idle', text: 'Free now' } },
    { id: 9003, type: 'status', ts: at(54), instance: 'judge', data: { status: 'active', context: 'tool:Bash' } },
    { id: 9004, type: 'message', ts: at(54), data: { from: 'judge', thread: 't-v7', text: 'VERDICT: ACCEPT' } },
    { id: 9005, type: 'status', ts: at(53), instance: 'judge', data: { status: 'listening', context: '' } },
    { id: 9006, type: 'message', ts: at(42), data: { from: 'starling-work', thread: 'slide-handoff', text: 'HANDOFF REQUEST' } },
    { id: 9007, type: 'status', ts: at(2), instance: 'carto', data: { status: 'active', context: 'deliver:starling-work' } },
  ];
  return { entry: { id: 'slide', label: 'Slide', goal: { startedAt: START, full: 'Make the slide' }, stage: { agents, board, lifecycle: { state: 'live' } } }, requests, events, lead: 'lead' };
}
const read = (fx, extra = {}) => readQuiet({ entry: fx.entry, requests: fx.requests, lead: fx.lead, now: NOW,
  since: lastSignOfWork({ events: fx.events, board: fx.entry.stage.board, agents: fx.entry.stage.agents, lead: fx.lead }), ...extra });

test('1. bainintro reads finished an hour after its lead\'s last answer; one card in Doing and it does not', () => {
  const fx = slide();
  const quiet = read(fx);
  assert.equal(quiet.state, 'finished');
  assert.equal(quiet.since, at(54), 'quiet since the last bird posted; Starling\'s own messages and a delivery are not work');
  assert.equal(quiet.text, 'Finished? idle 54m');
  assert.equal(quiet.line, '1 card never started, 1 never judged, 1 decision never answered');
  assert.equal(quiet.endDue, true, '54 minutes is past the 45-minute grace');
  // Counterfactual: the same swarm with a card in Doing that a live bird holds is not finished.
  fx.entry.stage.board.push(card('v10', 'doing', { ownerId: 's/carto' }));
  assert.equal(read(fx), null, 'a card in Doing a live bird holds is work in flight: the board keeps saying Stalled');
  // A Doing card whose only holder is out of capacity is left unfinished, not in flight.
  fx.entry.stage.board.at(-1).ownerId = 's/zumi';
  const left = read(fx);
  assert.equal(left.state, 'finished');
  assert.match(left.line, /1 left unfinished/);
});

test('2. mmofstrat stays live while a judge holds a review; with the hold gone it reads finished', () => {
  const fx = slide();
  // 20:02 to 20:22 UTC in mmofstrat: nobody active, a request to the judge open, the verdict 20 minutes later.
  fx.entry.stage.board.find(c => c.id === 'v9b').reviewerId = 's/judge';
  assert.equal(read(fx), null, 'a Review card a live judge holds is in flight');
  fx.entry.stage.board.find(c => c.id === 'v9b').reviewerId = 's/neon';
  assert.equal(read(fx)?.state, 'finished', 'a judge whose conversation is parked holds nothing');
  // A Review card handed to a judge outside the swarm is in flight as well.
  fx.entry.stage.board.find(c => c.id === 'v9b').outsideTo = ['ibis'];
  assert.equal(read(fx), null, 'an outside judge holds the review');
  delete fx.entry.stage.board.find(c => c.id === 'v9b').outsideTo;
  assert.equal(read(fx)?.state, 'finished');
  // A claimed work item is in flight too; done, it is not.
  fx.requests.push({ id: 'w1', swarm: 'slide', startedAt: START, type: 'backlog', state: 'claimed', assignedTo: 'judge', thread: 'work-w1' });
  assert.equal(read(fx), null);
  fx.requests.at(-1).state = 'done';
  assert.equal(read(fx)?.state, 'finished');
  // A bird that works, or one with a running child, is not quiet.
  fx.entry.stage.agents.find(a => a.id === 's/carto').children = [{ id: 'kid', state: 'active' }];
  assert.equal(read(fx), null, 'a bird listening while its child works is working');
});

test('3. a lead cut short mid-turn is not a finished lead; with an answer as its last step it is', () => {
  const fx = slide();
  const lead = fx.entry.stage.agents[0];
  for (const lastStep of ['tool', 'error', 'input', 'other']) {
    lead.turn = { lastStep, lastStepAt: at(71) };
    assert.equal(read(fx), null, `last step "${lastStep}": the turn did not end with an answer`);
  }
  lead.turn = { lastStep: 'answer', lastStepAt: at(71) };
  assert.equal(read(fx)?.state, 'finished');
  lead.state = 'active';
  assert.equal(read(fx), null, 'the lead is in a turn');
  lead.state = 'unknown';
  assert.equal(read(fx), null, 'a lead whose state cannot be read is not known to have finished');
  lead.state = 'blocked';
  assert.equal(read(fx), null, 'a lead that waits at a permission prompt is in a turn that is not over');
  lead.capacity = { state: 'exhausted' };
  assert.equal(read(fx)?.state, 'finished', 'a lead out of capacity has stopped; its turn will not go on');
  delete lead.capacity;
  // The lead's own last step is a sign of work: a lead that answered 3 minutes ago is idle, not finished.
  lead.state = 'listening';
  lead.turn = { lastStep: 'answer', lastStepAt: at(3) };
  const fresh = read(fx);
  assert.deepEqual([fresh.state, fresh.text], ['idle', 'Idle 3m']);
});

test('4. a decision the lead asked for holds the swarm at "Waiting for you"; a bird\'s question about a stuck bird is a leftover', () => {
  const fx = slide();
  assert.equal(read(fx).left.decisions, 1, 'raised by a bird on a stall thread: a leftover');
  fx.requests.push({ id: 'rider-2', swarm: 'slide', startedAt: START, type: 'human', state: 'open', requestedBy: 'lead', thread: 'work-rider2', title: 'Owner decision: cap at 35%?' });
  const waiting = read(fx);
  assert.deepEqual([waiting.state, waiting.text, waiting.asked, waiting.endDue], ['waiting', 'Waiting for you · 54m', 1, false]);
  fx.requests.at(-1).state = 'done';
  assert.equal(read(fx).state, 'finished', 'answered: the swarm no longer waits');
  // A whistleblow is never a leftover, whoever raised it and on whatever thread.
  fx.requests.find(item => item.id === 'rider-1').reason = 'integrity';
  assert.equal(read(fx).state, 'waiting');
  // A bird's question on a thread that is no stall thread is about the goal: it waits for the rider.
  Object.assign(fx.requests.find(item => item.id === 'rider-1'), { reason: 'decision', thread: 'work-other' });
  assert.equal(read(fx).state, 'waiting');
  // A help request nobody in the swarm can take is shown as a Rider card. About a stuck bird's cards it is a
  // leftover; a bird's own question is the rider's to answer.
  fx.requests.find(item => item.id === 'rider-1').state = 'done';
  fx.requests.push({ id: 'take-1', swarm: 'slide', startedAt: START, type: 'help', state: 'open', requestedBy: 'zumi', thread: 't-v4',
    takeover: { agentId: 's/zumi' }, nobody: { at: at(60), reasons: [{ handle: 'carto', why: 'said no' }] } });
  assert.deepEqual([read(fx).state, read(fx).left.decisions], ['finished', 1]);
  fx.requests.push({ id: 'ask-1', swarm: 'slide', startedAt: START, type: 'help', state: 'open', requestedBy: 'carto', thread: 'work-ask1',
    nobody: { at: at(60), reasons: [] } });
  assert.deepEqual([read(fx).state, read(fx).asked], ['waiting', 1]);
  delete fx.requests.at(-1).nobody;
  assert.equal(read(fx), null, 'a help request birds are still being asked about is in flight, not the rider\'s and not a leftover');
  fx.requests.at(-1).stall = { agentId: 's/zumi' };
  assert.equal(read(fx).state, 'finished', 'open help for a stuck bird is help no one needs once nobody works');
  fx.requests.splice(-2);
  fx.requests.find(item => item.id === 'rider-1').state = 'open';
  // An item of an earlier goal of the same swarm is not this goal's.
  Object.assign(fx.requests.find(item => item.id === 'rider-1'), { startedAt: '2026-12-01T00:00:00Z' });
  assert.equal(read(fx).state, 'finished');
});

test('5. the grace: idle under 10 minutes, "Finished?" from 10, end due at 45 and not at 44', () => {
  const fx = slide();
  const after = min => readQuiet({ entry: fx.entry, requests: fx.requests, lead: fx.lead, now: NOW, since: NOW - min * 60000 });
  assert.deepEqual([FINISHED_LABEL_AFTER_MS, IDLE_END_AFTER_MS], [10 * 60000, 45 * 60000]);
  assert.deepEqual([after(4).state, after(4).text], ['idle', 'Idle 4m']);
  assert.equal(after(9).state, 'idle');
  assert.deepEqual([after(10).state, after(10).endDue], ['finished', false]);
  assert.deepEqual([after(23).text, after(23).endsInMs], ['Finished? idle 23m', 22 * 60000]);
  assert.equal(after(44).endDue, false);
  assert.equal(after(45).endDue, true);
  // A swarm that has delivered nothing has not finished, however long it is quiet.
  for (const c of fx.entry.stage.board) c.lane = 'todo';
  assert.equal(after(300), null, 'nothing done and nothing in review: not started, or stuck');
  // No sign of work known: the quiet spell begins now.
  const bare = slide();
  assert.equal(readQuiet({ entry: bare.entry, requests: bare.requests, lead: bare.lead, now: NOW, since: null }).text, 'Idle 0m');
});

test('6. edit: a lead that leads other live swarms and birds that are all gone reads finished; work by birds the swarm does not list is not "never started"', () => {
  const agents = [
    // The lead is busy in another swarm. On this stage it shows what it did here: nothing for five hours.
    { id: 'p/claudelead', isLead: true, state: 'listening', children: null },
    { id: 'p/vire', state: 'inactive', parked: true, turn: { lastStep: 'answer', lastStepAt: at(349) }, children: [] },
  ];
  const board = [
    card('judge2', 'todo', { thread: 'edit-judge2', freshness: { lastEventAt: at(303) } }),
    card('wick', 'review', { ownerId: 'p/vire', thread: 'edit-judge', freshness: { lastEventAt: at(353) } }),
    ...['B', 'C', 'D', 'E'].map(s => card(`slice-${s}`, 'todo', { thread: `edit-${s}`, freshness: { lastEventAt: at(363) } })),
  ];
  const entry = { id: 'prose', goal: { startedAt: at(400) }, stage: { agents, board, lifecycle: { state: 'live' } } };
  // The bridge gives a swarm every message its lead sends or receives. This lead leads two other live swarms:
  // their birds write to it and it writes to them, minutes ago. None of that is work in this swarm.
  const elsewhere = [
    { id: 11, type: 'message', ts: at(6), data: { from: 'btjudge', delivered_to: ['claudelead'], text: 'VERDICT: ACCEPT' } },
    { id: 12, type: 'message', ts: at(5), data: { from: 'claudelead', thread: 'bt-econ', delivered_to: ['strat-btecon'], text: 'merged' } },
    { id: 13, type: 'status', ts: at(4), instance: 'claudelead', data: { status: 'active', context: 'tool:Bash' } },
    { id: 14, type: 'status', ts: at(3), instance: 'btjudge', data: { status: 'active', context: 'tool:Bash' } },
    { id: 15, type: 'message', ts: at(2), data: { from: '[hcom-events]', delivered_to: ['claudelead'], text: 'heron went idle' } },
  ];
  const sign = extra => lastSignOfWork({ events: [...elsewhere, ...extra], board, agents, lead: 'claudelead', members: ['claudelead', 'vire'], swarm: 'prose' });
  assert.equal(sign([]), NOW - 303 * 60000, 'the newest sign is the newest card change, five hours ago');
  // Counterfactuals: each of these is work in this swarm, and restarts its quiet spell.
  assert.equal(sign([{ id: 16, type: 'message', ts: at(9), data: { from: 'prose-vire', text: 'a member, under the name hcom shows' } }]), NOW - 9 * 60000);
  assert.equal(sign([{ id: 17, type: 'message', ts: at(8), data: { from: 'claudelead', thread: 'new', mentions: ['vire'], text: 'the lead to a bird of this swarm' } }]), NOW - 8 * 60000);
  assert.equal(sign([{ id: 18, type: 'message', ts: at(7), data: { from: 'quill', thread: 'EDIT-B', text: 'an outside bird on a card of this board' } }]), NOW - 7 * 60000);
  assert.equal(sign([{ id: 19, type: 'status', ts: at(6), instance: 'vire', data: { status: 'active', context: 'tool:Edit' } }]), NOW - 6 * 60000);
  assert.equal(sign([{ id: 20, type: 'status', ts: at(6), instance: 'vire', data: { status: 'active', context: 'deliver:claudelead' } }]), NOW - 303 * 60000, 'a delivery is not work');
  const quiet = readQuiet({ entry, lead: 'claudelead', now: NOW, since: sign([]) });
  assert.deepEqual([quiet.state, quiet.text], ['finished', 'Finished? idle 5h 3m']);
  assert.equal(quiet.line, '5 cards never started, 1 never judged');
  // The editors were spawned under another swarm: their posts are in that swarm's window.
  const events = [
    { id: 1, type: 'message', ts: at(360), data: { from: 'quill', thread: 'edit-B', text: 'DELIVERED' } },
    { id: 2, type: 'message', ts: at(359), data: { from: 'inka', thread: 'edit-C', text: 'DELIVERED' } },
    { id: 3, type: 'message', ts: at(358), data: { from: 'claudelead', thread: 'edit-D', text: 'task' } },
    { id: 4, type: 'message', ts: at(357), data: { from: 'starling-work', thread: 'edit-E', text: 'notice' } },
    { id: 5, type: 'message', ts: at(356), data: { from: 'vire', thread: 'edit-judge2', text: 'a member' } },
  ];
  const outside = outsideWork({ board, members: ['vire'], lead: 'claudelead', events, goalStartedAt: at(400), swarm: 'prose' });
  assert.deepEqual([...outside], [['slice-B', ['quill']], ['slice-C', ['inka']]], 'the lead, Starling and members are not outside birds');
  assert.deepEqual([...outsideWork({ board, members: ['vire'], lead: 'claudelead', events, goalStartedAt: at(358.5), swarm: 'prose' })], [],
    'posts from before the goal started tie nobody (the shared rule of bridge/goal-ties.mjs)');
  const told = readQuiet({ entry, lead: 'claudelead', now: NOW, since: NOW - 303 * 60000, outside });
  assert.equal(told.line, '3 cards never started, 2 cards that outside birds wrote on, 1 never judged');
  // Counterfactual: the same lead working in this swarm keeps it live.
  agents[0].state = 'active';
  assert.equal(readQuiet({ entry, lead: 'claudelead', now: NOW, since: NOW - 303 * 60000 }), null);
  assert.equal(leftoverLine({ neverStarted: 0, outsideWork: 0, neverJudged: 0, unfinished: 0, decisions: 0 }), '', 'nothing left: no line');
});

test('7. an idle end stays ended through heartbeats and deliveries, and reopens when the lead or a bird posts or a bird works', t => {
  const runtimeDir = mkdtempSync(join(tmpdir(), 'starling-quiet-end-'));
  t.after(() => rmSync(runtimeDir, { recursive: true, force: true }));
  const fx = slide();
  const record = { swarm: 'slide', goalKey: '', goalStartedAt: START, goalGen: 0, endedAt: at(8), endedBy: null,
    reason: 'Idle 45m after the last sign of work', source: 'idle', eventId: null, eventFence: 9007, board: null };
  const resolve = (events, agents = fx.entry.stage.agents) => {
    saveSwarmEnd(runtimeDir, { ...record });
    return resolveSwarmLifecycle({ runtimeDir, swarmId: 'slide', goal: '', epoch: { startedAt: START }, events, agents,
      board: fx.entry.stage.board, settleBoard, persist: true, lead: 'lead', members: ['lead', 'carto', 'judge', 'neon', 'zumi'] });
  };
  const ended = resolve(fx.events);
  assert.equal(ended.ended, true, 'two birds still listen: the existing auto rule would reopen here, the idle rule does not');
  assert.deepEqual([ended.lifecycle.source, ended.lifecycle.state], ['idle', 'ended']);
  assert.deepEqual(ended.board.filter(c => c.lane === 'closed').map(c => [c.id, c.closedAs]), [['v9b', 'unverified'], ['v4', 'not-started']]);
  const after = (...more) => [...fx.events, ...more];
  const stay = [
    { id: 9010, type: 'status', ts: at(5), instance: 'carto', data: { status: 'listening', context: '' } },
    { id: 9011, type: 'status', ts: at(4), instance: 'carto', data: { status: 'active', context: 'deliver:starling-work' } },
    { id: 9012, type: 'message', ts: at(4), data: { from: 'starling-work', thread: 'slide-idle', text: 'notice' } },
    { id: 9013, type: 'message', ts: at(3), data: { from: '[hcom-events]', text: 'judge went idle' } },
    // The lead's own hcom status says nothing about this swarm: a shared lead works elsewhere.
    { id: 9014, type: 'status', ts: at(3), instance: 'lead', data: { status: 'active', context: 'tool:Bash' } },
    // A lead that leads other swarms: their birds write to it and it answers them. Not this swarm's work.
    { id: 9015, type: 'message', ts: at(3), data: { from: 'btjudge', delivered_to: ['lead'], text: 'VERDICT: ACCEPT' } },
    { id: 9016, type: 'message', ts: at(3), data: { from: 'lead', thread: 'bt-econ', delivered_to: ['btecon'], text: 'merged' } },
    { id: 9017, type: 'status', ts: at(3), instance: 'btjudge', data: { status: 'active', context: 'tool:Bash' } },
    { id: 9018, type: 'message', ts: at(2), data: { from: 'lead', thread: 'slide-end', delivered_to: ['carto'], text: 'SWARM-END: done' } },
  ];
  assert.equal(resolve(after(...stay)).ended, true, 'a heartbeat, a delivery, Starling\'s own message, an end marker and the lead working in another swarm do not reopen it');
  assert.equal(resolve(after({ id: 9005, type: 'message', ts: at(53), data: { from: 'judge', text: 'old' } })).ended, true, 'a post from before the end does not reopen it');
  const reopens = [
    [{ id: 9020, type: 'message', ts: at(2), data: { from: 'lead', thread: 't-v11', intent: 'request', delivered_to: ['slide-carto'], text: '[task: v11]' } }, '@lead posted (#9020)'],
    [{ id: 9023, type: 'message', ts: at(2), data: { from: 'lead', thread: 'T-V4', text: 'a note on a card of this board' } }, '@lead posted (#9023)'],
    [{ id: 9024, type: 'message', ts: at(2), data: { from: 'quill', thread: 't-v4', text: 'an outside bird takes the card' } }, '@quill posted (#9024)'],
    [{ id: 9021, type: 'message', ts: at(2), data: { from: 'carto', thread: 't-v9', text: 'one more thing' } }, '@carto posted (#9021)'],
    [{ id: 9022, type: 'status', ts: at(2), instance: 'judge', data: { status: 'active', context: 'tool:Bash' } }, '@judge is working again'],
  ];
  for (const [ev, why] of reopens) {
    const res = resolve(after(ev));
    assert.equal(res.ended, false, why);
    assert.deepEqual(res.board.map(c => c.lane), fx.entry.stage.board.map(c => c.lane), 'the live board is back, nothing stays closed');
    assert.equal(loadSwarmEnds(runtimeDir).swarms.slide, undefined);
    assert.equal(loadSwarmEnds(runtimeDir).history.at(-1).reopenReason, why);
  }
  // An Antigravity lead has no hcom status: its conversation running again reopens the swarm it is bound to.
  const running = fx.entry.stage.agents.map(a => (a.isLead ? { ...a, state: 'active', parked: false } : a));
  assert.equal(resolve(fx.events, running).ended, false);
  assert.equal(idleEndReopens(record, { events: fx.events, agents: running, lead: 'lead' }), 'the lead is working again');
  assert.equal(idleEndReopens(record, { events: after(...stay), agents: fx.entry.stage.agents, lead: 'lead' }), null);
});

/** One orchestration over a temp runtime dir that records every message it would send. */
function harness(t) {
  const runtimeDir = mkdtempSync(join(tmpdir(), 'starling-quiet-orch-'));
  t.after(() => rmSync(runtimeDir, { recursive: true, force: true }));
  const sent = [];
  const record = kind => async message => { sent.push({ kind, ...message }); return { event_id: 9100 + sent.length, delivered_to: [message.target] }; };
  const orch = createOrchestration({ runtimeDir, getRegistry: () => ({ swarms: { slide: { lead: { handle: 'lead', provider: 'Antigravity' } } } }),
    getNativeStatus: () => null, refresh: () => {}, dispatch: record('dispatch'), notify: record('notify'), remindIntegrator: record('remind') });
  return { runtimeDir, sent, orch };
}
/** The slide swarm as the bridge hands it to the orchestration: a roster for its two live birds, and a stall. */
function frame(now = Date.now()) {
  const fx = slide();
  const shift = now - NOW;
  const move = raw => new Date(Date.parse(raw) + shift).toISOString();
  for (const ev of fx.events) ev.ts = move(ev.ts);
  for (const c of fx.entry.stage.board) if (c.freshness) c.freshness.lastEventAt = move(c.freshness.lastEventAt);
  for (const a of fx.entry.stage.agents) { if (a.turn) a.turn.lastStepAt = move(a.turn.lastStepAt); a.sessionId = `sess-${a.id.split('/').pop()}`; }
  fx.entry.model = { agents: [] };
  // What the bridge would list for this frame: zumi blocked for hours, as it was in bainintro.
  fx.entry.stage.stalls = [{ agentId: 's/zumi', name: 'zumi', kind: 'bird', reason: 'stuck', since: move(at(280)), text: '@zumi is blocked for 4h 40m', task: '' }];
  const roster = ['carto', 'judge', 'zumi'].map(name => ({ tag: 'slide', base_name: name, name: `slide-${name}`, tool: name === 'zumi' ? 'codex' : 'claude',
    session_id: `sess-${name}`, status: name === 'zumi' ? 'blocked' : 'listening' }));
  return { entry: fx.entry, desc: { id: 'slide', events: fx.events, sessions: {}, roster }, requests: fx.requests };
}

test('8. the idle end writes one record and sends nothing; while a swarm reads "Finished?" Starling opens no stall help', async t => {
  const { runtimeDir, sent, orch } = harness(t);
  const store = createWorkStore(runtimeDir);
  const first = frame();
  store.mutate(items => items.push(...first.requests));
  orch.project([first.entry], [first.desc], () => true);
  await delay(30);
  assert.equal(first.entry.stage.quiet.state, 'finished');
  assert.match(first.entry.stage.quiet.text, /^Finished\? idle 5[34]m$/);
  assert.equal('endDue' in first.entry.stage.quiet, false, 'the frame carries what the board shows, not the bridge\'s own decision');
  assert.deepEqual(first.entry.stage.stalls, [], 'a blocked bird is not a stall once nobody works');
  assert.equal(store.load().length, 2, 'the work journal holds what it held: no stall help was opened for the blocked bird');
  assert.equal(store.load().filter(item => item.stall && !item.stall.endedAt).length, 0, 'no stall help was opened for it');
  const end = loadSwarmEnds(runtimeDir).swarms.slide;
  assert.deepEqual([end.source, end.endedBy, end.eventFence, end.board], ['idle', null, 9007, null]);
  assert.match(end.reason, /^Idle 5[34]m after the last sign of work: no bird working, nothing in flight\. Left: 1 card never started, 1 never judged, 1 decision never answered$/);
  assert.deepEqual(sent, [], 'no message to anyone: no SWARM-END, no handoff request, no dispatch, and not the idle notice that was still due');
  assert.equal(JSON.parse(readFileSync(join(runtimeDir, 'work-watch-memory.json'), 'utf8'))['quiet:slide:' + START], undefined, 'the quiet spell is forgotten once it ended the swarm');

  // Counterfactual: the same frame with a card in Doing is a stall, as before R10: help is opened, nothing ends.
  const other = harness(t);
  const stalled = frame();
  stalled.entry.stage.board.push(card('v10', 'doing', { ownerId: 's/carto' }));
  createWorkStore(other.runtimeDir).mutate(items => items.push(...stalled.requests));
  other.orch.project([stalled.entry], [stalled.desc], () => true);
  await delay(30);
  assert.equal(stalled.entry.stage.quiet, null);
  assert.equal(stalled.entry.stage.stalls.length, 1, 'the stall stays on the stage');
  assert.equal(createWorkStore(other.runtimeDir).load().filter(item => item.stall && !item.stall.endedAt).length, 1, 'and its help item is opened');
  assert.equal(loadSwarmEnds(other.runtimeDir).swarms.slide, undefined, 'a stalled swarm does not end by itself');
});

test('9. the quiet spell is remembered across frames and restarts, and a new sign of work restarts it', async t => {
  const { runtimeDir, sent, orch } = harness(t);
  const memoryFile = join(runtimeDir, 'work-watch-memory.json');
  // 20 minutes quiet: the label, no end.
  const young = frame();
  for (const ev of young.desc.events) ev.ts = new Date(Date.parse(ev.ts) + 34 * 60000).toISOString();
  for (const c of young.entry.stage.board) c.freshness.lastEventAt = new Date(Date.parse(c.freshness.lastEventAt) + 34 * 60000).toISOString();
  orch.project([young.entry], [young.desc], () => true);
  await delay(30);
  assert.match(young.entry.stage.quiet.text, /^Finished\? idle (?:19|20)m$/);
  assert.equal(loadSwarmEnds(runtimeDir).swarms.slide, undefined);
  // While it reads "Finished?" and has not ended: no stall help for the blocked bird, and the only message
  // is the one idle notice the lead gets per quiet spell.
  assert.deepEqual(young.entry.stage.stalls, []);
  assert.deepEqual(createWorkStore(runtimeDir).load(), []);
  assert.deepEqual(sent.map(m => [m.kind, m.target, m.thread]), [['notify', 'lead', 'slide-idle']]);
  const kept = JSON.parse(readFileSync(memoryFile, 'utf8'))['quiet:slide:' + START].since;
  // The window has moved on and holds no sign of work, and the cards carry no time: the memory still knows.
  const later = frame();
  later.desc.events = [];
  for (const c of later.entry.stage.board) delete c.freshness;
  orch.project([later.entry], [later.desc], () => true);
  assert.equal(Date.parse(later.entry.stage.quiet.since), kept, 'since is the remembered time, not "now"');
  // A bird works: the spell is over and forgotten.
  const working = frame();
  working.entry.stage.agents.find(a => a.id === 's/carto').state = 'active';
  orch.project([working.entry], [working.desc], () => true);
  assert.equal(working.entry.stage.quiet, null);
  assert.equal(JSON.parse(readFileSync(memoryFile, 'utf8'))['quiet:slide:' + START], undefined);
  // Quiet again after a fresh post: the spell starts at that post.
  const again = frame();
  again.desc.events.push({ id: 9030, type: 'message', ts: new Date(Date.now() - 2 * 60000).toISOString(), data: { from: 'carto', thread: 't-v9', text: 'done' } });
  orch.project([again.entry], [again.desc], () => true);
  assert.deepEqual([again.entry.stage.quiet.state, again.entry.stage.quiet.text], ['idle', 'Idle 2m']);
  await delay(30);
  // A working swarm is handed board work as before R10 (the unowned To do card goes to a free bird). The lead
  // is still told once per quiet spell, not once per frame.
  assert.equal(sent.filter(m => m.kind === 'notify').length, 1, 'three more frames, and still only the one notice');
});

test('10. the one idle notice tells the lead how to end the swarm', () => {
  const text = idleNotice({ quietFor: 17 * 60000, atLeast: false, free: ['carto'], cards: [{ title: 'v9b', lane: 'review', thread: 't-v9b', why: 'delivered, no judge yet' }], queue: [], unstarted: [] }, { id: 'slide' });
  assert.match(text, /\nIf the goal is done, run \.\/starling end --swarm slide\. A swarm nobody works on reads "Finished\?" on the board and ends by itself after 45 min of quiet\.$/);
});

test('11. the end record lists the birds tied to the goal once, and a card they worked on does not close as "never started"', t => {
  const runtimeDir = mkdtempSync(join(tmpdir(), 'starling-quiet-ties-'));
  t.after(() => rmSync(runtimeDir, { recursive: true, force: true }));
  const journal = join(runtimeDir, 'journal-stream.jsonl');
  const line = (id, min, from, thread, type = 'message') => JSON.stringify({ data: { from, thread, text: 'x' }, id, instance: from, ts: at(min), type });
  // edit: the editors were spawned under another swarm. The whole journal has their posts; the swarm's own events do not.
  writeFileSync(journal, [
    line(1, 900, 'tarn', 'edit-D'), line(2, 360, 'release-quill', 'edit-B'), line(3, 359, 'inka', 'edit-C'), line(4, 358, 'claudelead', 'edit-D'),
    line(5, 357, 'starling-work', 'edit-E'), line(6, 356, 'vire', 'edit-judge'),
    line(7, 355, 'sable', 'edit-B', 'status'), '{"type":"message", broken', '',
  ].join('\n'));
  const messages = createJournalMessages(journal);
  assert.deepEqual(messages().map(ev => [ev.id, ev.data.from, ev.data.thread]),
    [[1, 'tarn', 'edit-D'], [2, 'release-quill', 'edit-B'], [3, 'inka', 'edit-C'], [4, 'claudelead', 'edit-D'], [5, 'starling-work', 'edit-E'], [6, 'vire', 'edit-judge']],
    'messages only; a status row and a broken line are skipped');
  assert.equal(messages(), messages(), 'read once, then from memory');
  assert.deepEqual(createJournalMessages(join(runtimeDir, 'absent.jsonl'))(), []);

  const board = [
    card('wick', 'review', { ownerId: 'p/vire', thread: 'edit-judge' }),
    ...['B', 'C', 'D', 'E'].map(s => card(`slice-${s}`, 'todo', { thread: `edit-${s}` })),
  ];
  const record = { swarm: 'prose', goalKey: '', goalStartedAt: at(400), goalGen: 0, endedAt: at(8), endedBy: null,
    reason: 'Idle 45m after the last sign of work', source: 'idle', eventId: null, eventFence: 50, board: null };
  const resolve = journalMessages => {
    saveSwarmEnd(runtimeDir, { ...record });
    return resolveSwarmLifecycle({ runtimeDir, swarmId: 'prose', goal: '', epoch: { startedAt: at(400) }, events: [], agents: [{ id: 'p/vire', state: 'inactive', parked: true }],
      board, settleBoard, persist: true, lead: 'claudelead', members: ['vire'], journalMessages });
  };
  const res = resolve(messages);
  assert.deepEqual(res.record.goalBirds, [
    { handle: 'claudelead', tie: 'member', threads: ['edit-d'] },
    { handle: 'inka', tie: 'thread', threads: ['edit-c'] },
    { handle: 'release-quill', tie: 'thread', threads: ['edit-b'] },
    { handle: 'vire', tie: 'member', threads: ['edit-judge'] },
  ], 'the lead and the member list are members; tarn wrote before the goal started; Starling is no bird');
  assert.deepEqual(res.board.map(c => [c.id, c.closedAs]),
    [['wick', 'unverified'], ['slice-B', 'unverified'], ['slice-C', 'unverified'], ['slice-D', 'not-started'], ['slice-E', 'not-started']],
    'B and C were worked on by birds outside the member list; D has only the lead\'s own post, E only Starling\'s');
  assert.equal(res.board[1].next, "Closed when the swarm ended · not verified here: @release-quill wrote on its thread and is not in this swarm's member list");
  assert.deepEqual(res.board[1].outsideWork, ['release-quill']);
  assert.equal(res.board.some(c => c.lane === 'done'), false, 'nothing is promoted to done');
  const stored = loadSwarmEnds(runtimeDir).swarms.prose;
  assert.deepEqual(stored.goalBirds, res.record.goalBirds, 'written on the record');
  // Written once: a later frame with a different journal does not rewrite the list or the board.
  const again = resolveSwarmLifecycle({ runtimeDir, swarmId: 'prose', goal: '', epoch: { startedAt: at(400) }, events: [], agents: [], board,
    settleBoard, persist: true, lead: 'claudelead', members: [], journalMessages: () => { throw new Error('must not be read again'); } });
  assert.deepEqual([again.changed, again.record.goalBirds.length, again.board[1].closedAs], [false, 4, 'unverified']);
  // Counterfactual: the same end with no outside post in the journal closes every slice as never started.
  const bare = resolve(() => [{ id: 1, type: 'message', ts: at(900), instance: 'tarn', data: { from: 'tarn', thread: 'edit-D' } }]);
  assert.deepEqual(bare.record.goalBirds.map(b => [b.handle, b.tie]), [['claudelead', 'member'], ['vire', 'member']]);
  assert.deepEqual(bare.board.slice(1).map(c => c.closedAs), ['not-started', 'not-started', 'not-started', 'not-started']);
  // A journal that begins after the goal did cannot say who wrote before: the field stays absent.
  const late = resolve(() => [{ id: 9, type: 'message', ts: at(100), instance: 'inka', data: { from: 'inka', thread: 'edit-C' } }]);
  assert.equal('goalBirds' in late.record, false);
  assert.deepEqual(late.board.slice(1).map(c => c.closedAs), ['not-started', 'not-started', 'not-started', 'not-started']);
  // No journal reader (the CLI's read-only status): the field stays absent, which reads as "not computed".
  const none = resolve(null);
  assert.equal('goalBirds' in none.record, false);
  assert.deepEqual(closeOutsideWork(bare.board, undefined), bare.board);
});

test('12. what hcom shows for a bird counts only if the bird can work: bainintro\'s out-of-capacity bird was "active" inside a delivery for hours', async t => {
  // Unit: the row of bainintro-zumi at 20:40Z was status active, context deliver:<lead>, 16769 s old, 16 unread.
  // confirmedWorkers turns that into a worker in state "active".
  const fx = slide();
  const agent = id => fx.entry.stage.agents.find(a => a.id === id);
  const worker = (id, state) => ({ handle: id.split('/').pop(), state, agent: agent(id) });
  assert.equal(read(fx, { workers: [worker('s/zumi', 'active')] }).state, 'finished', 'out of capacity: not working, whatever hcom shows');
  // Counterfactuals: the same row for a bird that can work is a working bird, and so is a listening bird with unread messages.
  assert.equal(read(fx, { workers: [worker('s/carto', 'active')] }), null);
  agent('s/zumi').capacity = { state: 'available' };
  assert.equal(read(fx, { workers: [worker('s/zumi', 'active')] }), null, 'with capacity, the same row means a bird at work');
  agent('s/zumi').capacity = { state: 'exhausted' };
  assert.equal(read(fx, { workers: [worker('s/zumi', 'active')], unable: new Map([['s/carto', 'undelivered']]) }).state, 'finished');
  assert.equal(read(fx, { workers: [worker('s/carto', 'active')], unable: new Map([['s/carto', 'waits on a prompt']]) }).state, 'finished',
    'a bird that waits on a prompt nobody answers cannot work either');

  // Through the orchestration, with the real row and a Codex transcript that ended on the usage limit.
  const run = async exhausted => {
    const { runtimeDir, sent, orch } = harness(t);
    const fr = frame();
    const path = join(runtimeDir, 'zumi-rollout.jsonl');
    const stamp = new Date(Date.now() - 280 * 60000).toISOString();
    const line = payload => JSON.stringify({ timestamp: stamp, type: 'event_msg', payload });
    writeFileSync(path, [line({ type: 'task_started', turn_id: 't' }), line({ type: 'task_complete', turn_id: 't', last_agent_message: exhausted ? null : 'Done.',
      ...(exhausted ? { error: { message: "You've hit your usage limit. Visit the usage page to purchase more credits or try again at Jan 1st, 2099 3:28 AM.", codex_error_info: 'usage_limit_exceeded' } } : {}) })].join('\n') + '\n');
    Object.assign(fr.desc.roster.find(row => row.base_name === 'zumi'), { status: 'active', status_context: 'deliver:lead', status_age_seconds: 16769, unread_count: 16, transcript_path: path });
    createWorkStore(runtimeDir).mutate(items => items.push(...fr.requests));
    orch.project([fr.entry], [fr.desc], () => true);
    await delay(30);
    return { fr, sent, end: loadSwarmEnds(runtimeDir).swarms.slide, items: createWorkStore(runtimeDir).load() };
  };
  const real = await run(true);
  assert.equal(real.fr.entry.stage.agents.find(a => a.id === 's/zumi').capacity.state, 'exhausted', 'read from the bird\'s own transcript');
  assert.equal(real.fr.entry.stage.quiet.state, 'finished');
  assert.deepEqual([real.end?.source, real.sent.length, real.items.length, real.fr.entry.stage.stalls.length], ['idle', 0, 2, 0],
    'the founder\'s frame ends by itself: no message, no stall help');
  // Counterfactual: the same row on a bird whose last Codex turn ended cleanly is a bird at work. Nothing ends.
  const able = await run(false);
  assert.equal(able.fr.entry.stage.quiet, null);
  assert.equal(able.end, undefined);
  assert.equal(able.fr.entry.stage.stalls.length, 1, 'and the stall stays on the stage');
});

test('13. while a swarm reads "Finished?" nothing is handed out from the queue; under 10 minutes it still is', async t => {
  const run = async quietMin => {
    const { runtimeDir, sent, orch } = harness(t);
    const fr = frame();
    const shift = (54 - quietMin) * 60000;
    for (const ev of fr.desc.events) ev.ts = new Date(Date.parse(ev.ts) + shift).toISOString();
    for (const c of fr.entry.stage.board) c.freshness.lastEventAt = new Date(Date.parse(c.freshness.lastEventAt) + shift).toISOString();
    // No unowned card on the board: what could be handed out is the one item the lead queued.
    fr.entry.stage.board = fr.entry.stage.board.filter(c => c.lane !== 'todo');
    createWorkStore(runtimeDir).mutate(items => items.push(createRequest({ swarm: 'slide', startedAt: START, requestedBy: 'lead', body: 'Proofread the speaker notes', type: 'backlog' })));
    orch.project([fr.entry], [fr.desc], () => true);
    await delay(60);
    return { quiet: fr.entry.stage.quiet, dispatched: sent.filter(m => m.kind === 'dispatch').map(m => m.target), item: createWorkStore(runtimeDir).load()[0], end: loadSwarmEnds(runtimeDir).swarms.slide };
  };
  const finished = await run(20);
  assert.deepEqual([finished.quiet.state, finished.quiet.line, finished.dispatched, finished.item.state, finished.end],
    ['finished', '1 never judged, 1 queued item never taken', [], 'open', undefined]);
  // Counterfactual: 3 minutes quiet is "Idle": the queue still goes to a free bird, as before R10.
  const idle = await run(3);
  assert.equal(idle.quiet.state, 'idle');
  assert.ok(['dispatching', 'claimed'].includes(idle.item.state), `the queued item is given to a free bird (${idle.item.state})`);
  assert.ok(idle.dispatched.length >= 1);
});
