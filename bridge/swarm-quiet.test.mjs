// R10: a swarm that has finished looks finished. Run: node --test bridge/swarm-quiet.test.mjs
// The three fixtures have the shape of real swarms on 2026-12-06 (lanes, owners, states and times; none of
// their text): `slide` is a deck swarm an hour after its lead's last answer, `strat` is a second swarm while a judge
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
import { withoutDelivered } from './stalls.mjs';
import { deliveredCards, FINISHED_LABEL_AFTER_MS, IDLE_END_AFTER_MS, idleEndReopens, lastSignOfWork, leadNudge, leftoverLine, mergeReports, outsideWork, readQuiet, reportsToLead } from './swarm-quiet.mjs';
import { createRequest, createWorkStore } from './swarm-work.mjs';
import { idleNotice } from './work-watch.mjs';

const NOW = Date.parse('2026-12-06T20:40:00Z');
const at = min => new Date(NOW - min * 60000).toISOString();
const START = '2026-12-06T15:57:05.903Z';
const card = (id, lane, extra = {}) => ({ id, lane, label: id, thread: `t-${id}`, ownerId: null, reviewerId: null, awaitingId: null, ...extra });

/** The deck swarm, 53 minutes after its last bird went quiet. */
function slide() {
  const agents = [
    { id: 's/lead', isLead: true, state: 'inactive', parked: true, turn: { lastStep: 'answer', lastStepAt: at(71) }, children: [] },
    { id: 's/neon', state: 'inactive', parked: true, turn: { lastStep: 'answer', lastStepAt: at(198) }, children: [] },
    { id: 's/zest', state: 'blocked', capacity: { state: 'exhausted' }, children: [] },
    { id: 's/cask', state: 'listening', children: [] },
    { id: 's/judge', state: 'listening', children: [] },
  ];
  const board = [
    card('v7', 'done', { ownerId: 's/cask', reviewerId: 's/judge', freshness: { lastEventAt: at(54) } }),
    card('v8', 'done', { ownerId: 's/cask', reviewerId: 's/judge', freshness: { lastEventAt: at(61) } }),
    card('v9', 'done', { freshness: { lastEventAt: at(72) } }),
    card('v9b', 'review', { ownerId: 's/cask', freshness: { lastEventAt: at(87) } }),
    card('v4', 'todo', { freshness: { lastEventAt: at(184) } }),
    card('bio', 'done', { freshness: { lastEventAt: at(199) } }),
  ];
  const requests = [
    { id: 'stall-1', swarm: 'slide', startedAt: START, type: 'help', state: 'done', requestedBy: 'demo', assignedTo: 'cask', thread: 'work-stall1', stall: { agentId: 's/demo', endedAt: at(116) } },
    { id: 'rider-1', swarm: 'slide', startedAt: START, type: 'human', reason: 'decision', state: 'open', requestedBy: 'cask', thread: 'work-stall1', title: 'Decision needed on @demo' },
  ];
  const events = [
    { id: 9001, type: 'message', ts: at(72), data: { from: 'judge', thread: 't-v9', text: 'VERDICT: ACCEPT' } },
    { id: 9002, type: 'message', ts: at(71), data: { from: 'starling-work', thread: 'slide-idle', text: 'Free now' } },
    { id: 9003, type: 'status', ts: at(54), instance: 'judge', data: { status: 'active', context: 'tool:Bash' } },
    { id: 9004, type: 'message', ts: at(54), data: { from: 'judge', thread: 't-v7', text: 'VERDICT: ACCEPT' } },
    { id: 9005, type: 'status', ts: at(53), instance: 'judge', data: { status: 'listening', context: '' } },
    { id: 9006, type: 'message', ts: at(42), data: { from: 'starling-work', thread: 'slide-handoff', text: 'HANDOFF REQUEST' } },
    { id: 9007, type: 'status', ts: at(2), instance: 'cask', data: { status: 'active', context: 'deliver:starling-work' } },
  ];
  return { entry: { id: 'slide', label: 'Slide', goal: { startedAt: START, full: 'Make the slide' }, stage: { agents, board, lifecycle: { state: 'live' } } }, requests, events, lead: 'lead' };
}
const read = (fx, extra = {}) => readQuiet({ entry: fx.entry, requests: fx.requests, lead: fx.lead, now: NOW,
  since: lastSignOfWork({ events: fx.events, board: fx.entry.stage.board, agents: fx.entry.stage.agents, lead: fx.lead }), ...extra });

test('1. the deck swarm reads finished an hour after its lead\'s last answer; one card in Doing and it does not', () => {
  const fx = slide();
  const quiet = read(fx);
  assert.equal(quiet.state, 'finished');
  assert.equal(quiet.since, at(54), 'quiet since the last bird posted; Starling\'s own messages and a delivery are not work');
  assert.equal(quiet.text, 'Finished? idle 54m');
  assert.equal(quiet.line, '1 card never started, 1 never judged, 1 decision never answered');
  assert.equal(quiet.endDue, true, '54 minutes is past the 45-minute grace');
  // Counterfactual: the same swarm with a card in Doing that a live bird holds is not finished.
  fx.entry.stage.board.push(card('v10', 'doing', { ownerId: 's/cask' }));
  assert.equal(read(fx), null, 'a card in Doing a live bird holds is work in flight: the board keeps saying Stalled');
  // A Doing card whose only holder is out of capacity is left unfinished, not in flight.
  fx.entry.stage.board.at(-1).ownerId = 's/zest';
  const left = read(fx);
  assert.equal(left.state, 'finished');
  assert.match(left.line, /1 left unfinished/);
});

test('2. a swarm stays live while a judge holds a review; with the hold gone it reads finished', () => {
  const fx = slide();
  // 20:02 to 20:22 UTC in that swarm: nobody active, a request to the judge open, the verdict 20 minutes later.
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
  fx.entry.stage.agents.find(a => a.id === 's/cask').children = [{ id: 'kid', state: 'active' }];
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
  fx.requests.push({ id: 'take-1', swarm: 'slide', startedAt: START, type: 'help', state: 'open', requestedBy: 'zest', thread: 't-v4',
    takeover: { agentId: 's/zest' }, nobody: { at: at(60), reasons: [{ handle: 'cask', why: 'said no' }] } });
  assert.deepEqual([read(fx).state, read(fx).left.decisions], ['finished', 1]);
  fx.requests.push({ id: 'ask-1', swarm: 'slide', startedAt: START, type: 'help', state: 'open', requestedBy: 'cask', thread: 'work-ask1',
    nobody: { at: at(60), reasons: [] } });
  assert.deepEqual([read(fx).state, read(fx).asked], ['waiting', 1]);
  delete fx.requests.at(-1).nobody;
  assert.equal(read(fx), null, 'a help request birds are still being asked about is in flight, not the rider\'s and not a leftover');
  fx.requests.at(-1).stall = { agentId: 's/zest' };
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
    { id: 'p/vole', state: 'inactive', parked: true, turn: { lastStep: 'answer', lastStepAt: at(349) }, children: [] },
  ];
  const board = [
    card('judge2', 'todo', { thread: 'edit-judge2', freshness: { lastEventAt: at(303) } }),
    card('wisp', 'review', { ownerId: 'p/vole', thread: 'edit-judge', freshness: { lastEventAt: at(353) } }),
    ...['B', 'C', 'D', 'E'].map(s => card(`slice-${s}`, 'todo', { thread: `edit-${s}`, freshness: { lastEventAt: at(363) } })),
  ];
  const entry = { id: 'prose', goal: { startedAt: at(400) }, stage: { agents, board, lifecycle: { state: 'live' } } };
  // The bridge gives a swarm every message its lead sends or receives. This lead leads two other live swarms:
  // their birds write to it and it writes to them, minutes ago. None of that is work in this swarm.
  const elsewhere = [
    { id: 11, type: 'message', ts: at(6), data: { from: 'stjudge', delivered_to: ['claudelead'], text: 'VERDICT: ACCEPT' } },
    { id: 12, type: 'message', ts: at(5), data: { from: 'claudelead', thread: 'st-econ', delivered_to: ['strat-econ'], text: 'merged' } },
    { id: 13, type: 'status', ts: at(4), instance: 'claudelead', data: { status: 'active', context: 'tool:Bash' } },
    { id: 14, type: 'status', ts: at(3), instance: 'stjudge', data: { status: 'active', context: 'tool:Bash' } },
    { id: 15, type: 'message', ts: at(2), data: { from: '[hcom-events]', delivered_to: ['claudelead'], text: 'heron went idle' } },
  ];
  const sign = extra => lastSignOfWork({ events: [...elsewhere, ...extra], board, agents, lead: 'claudelead', members: ['claudelead', 'vole'], swarm: 'prose' });
  assert.equal(sign([]), NOW - 303 * 60000, 'the newest sign is the newest card change, five hours ago');
  // Counterfactuals: each of these is work in this swarm, and restarts its quiet spell.
  assert.equal(sign([{ id: 16, type: 'message', ts: at(9), data: { from: 'prose-vole', text: 'a member, under the name hcom shows' } }]), NOW - 9 * 60000);
  assert.equal(sign([{ id: 17, type: 'message', ts: at(8), data: { from: 'claudelead', thread: 'new', mentions: ['vole'], text: 'the lead to a bird of this swarm' } }]), NOW - 8 * 60000);
  assert.equal(sign([{ id: 18, type: 'message', ts: at(7), data: { from: 'quay', thread: 'EDIT-B', text: 'an outside bird on a card of this board' } }]), NOW - 7 * 60000);
  assert.equal(sign([{ id: 19, type: 'status', ts: at(6), instance: 'vole', data: { status: 'active', context: 'tool:Edit' } }]), NOW - 6 * 60000);
  assert.equal(sign([{ id: 20, type: 'status', ts: at(6), instance: 'vole', data: { status: 'active', context: 'deliver:claudelead' } }]), NOW - 303 * 60000, 'a delivery is not work');
  const quiet = readQuiet({ entry, lead: 'claudelead', now: NOW, since: sign([]) });
  assert.deepEqual([quiet.state, quiet.text], ['finished', 'Finished? idle 5h 3m']);
  assert.equal(quiet.line, '5 cards never started, 1 never judged');
  // The editors were spawned under another swarm: their posts are in that swarm's window.
  const events = [
    { id: 1, type: 'message', ts: at(360), data: { from: 'quay', thread: 'edit-B', text: 'DELIVERED' } },
    { id: 2, type: 'message', ts: at(359), data: { from: 'inch', thread: 'edit-C', text: 'DELIVERED' } },
    { id: 3, type: 'message', ts: at(358), data: { from: 'claudelead', thread: 'edit-D', text: 'task' } },
    { id: 4, type: 'message', ts: at(357), data: { from: 'starling-work', thread: 'edit-E', text: 'notice' } },
    { id: 5, type: 'message', ts: at(356), data: { from: 'vole', thread: 'edit-judge2', text: 'a member' } },
  ];
  const outside = outsideWork({ board, members: ['vole'], lead: 'claudelead', events, goalStartedAt: at(400), swarm: 'prose' });
  assert.deepEqual([...outside], [['slice-B', ['quay']], ['slice-C', ['inch']]], 'the lead, Starling and members are not outside birds');
  assert.deepEqual([...outsideWork({ board, members: ['vole'], lead: 'claudelead', events, goalStartedAt: at(358.5), swarm: 'prose' })], [],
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
      board: fx.entry.stage.board, settleBoard, persist: true, lead: 'lead', members: ['lead', 'cask', 'judge', 'neon', 'zest'] });
  };
  const ended = resolve(fx.events);
  assert.equal(ended.ended, true, 'two birds still listen: the existing auto rule would reopen here, the idle rule does not');
  assert.deepEqual([ended.lifecycle.source, ended.lifecycle.state], ['idle', 'ended']);
  assert.deepEqual(ended.board.filter(c => c.lane === 'closed').map(c => [c.id, c.closedAs]), [['v9b', 'unverified'], ['v4', 'not-started']]);
  const after = (...more) => [...fx.events, ...more];
  const stay = [
    { id: 9010, type: 'status', ts: at(5), instance: 'cask', data: { status: 'listening', context: '' } },
    { id: 9011, type: 'status', ts: at(4), instance: 'cask', data: { status: 'active', context: 'deliver:starling-work' } },
    { id: 9012, type: 'message', ts: at(4), data: { from: 'starling-work', thread: 'slide-idle', text: 'notice' } },
    { id: 9013, type: 'message', ts: at(3), data: { from: '[hcom-events]', text: 'judge went idle' } },
    // The lead's own hcom status says nothing about this swarm: a shared lead works elsewhere.
    { id: 9014, type: 'status', ts: at(3), instance: 'lead', data: { status: 'active', context: 'tool:Bash' } },
    // A lead that leads other swarms: their birds write to it and it answers them. Not this swarm's work.
    { id: 9015, type: 'message', ts: at(3), data: { from: 'stjudge', delivered_to: ['lead'], text: 'VERDICT: ACCEPT' } },
    { id: 9016, type: 'message', ts: at(3), data: { from: 'lead', thread: 'st-econ', delivered_to: ['econ'], text: 'merged' } },
    { id: 9017, type: 'status', ts: at(3), instance: 'stjudge', data: { status: 'active', context: 'tool:Bash' } },
    { id: 9018, type: 'message', ts: at(2), data: { from: 'lead', thread: 'slide-end', delivered_to: ['cask'], text: 'SWARM-END: done' } },
  ];
  assert.equal(resolve(after(...stay)).ended, true, 'a heartbeat, a delivery, Starling\'s own message, an end marker and the lead working in another swarm do not reopen it');
  assert.equal(resolve(after({ id: 9005, type: 'message', ts: at(53), data: { from: 'judge', text: 'old' } })).ended, true, 'a post from before the end does not reopen it');
  const reopens = [
    [{ id: 9020, type: 'message', ts: at(2), data: { from: 'lead', thread: 't-v11', intent: 'request', delivered_to: ['slide-cask'], text: '[task: v11]' } }, '@lead posted (#9020)'],
    [{ id: 9023, type: 'message', ts: at(2), data: { from: 'lead', thread: 'T-V4', text: 'a note on a card of this board' } }, '@lead posted (#9023)'],
    [{ id: 9024, type: 'message', ts: at(2), data: { from: 'quay', thread: 't-v4', text: 'an outside bird takes the card' } }, '@quay posted (#9024)'],
    [{ id: 9021, type: 'message', ts: at(2), data: { from: 'cask', thread: 't-v9', text: 'one more thing' } }, '@cask posted (#9021)'],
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
function harness(t, { runtimeDir = mkdtempSync(join(tmpdir(), 'starling-quiet-orch-')), swarm = 'slide', nudgeLead = null } = {}) {
  t.after(() => rmSync(runtimeDir, { recursive: true, force: true }));
  const sent = [];
  const record = kind => async message => { sent.push({ kind, ...message }); return { event_id: 9100 + sent.length, delivered_to: [message.target] }; };
  const orch = createOrchestration({ runtimeDir, getRegistry: () => ({ swarms: { [swarm]: { lead: { handle: 'lead', provider: 'Antigravity' } } } }),
    getNativeStatus: () => null, refresh: () => {}, dispatch: record('dispatch'), notify: record('notify'), remindIntegrator: record('remind'),
    nudgeLead: nudgeLead ? message => { sent.push({ kind: 'nudge', ...message }); return nudgeLead(message, sent.length); } : record('nudge') });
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
  // What the bridge would list for this frame: zest blocked for hours, as it was in the deck swarm.
  fx.entry.stage.stalls = [{ agentId: 's/zest', name: 'zest', kind: 'bird', reason: 'stuck', since: move(at(280)), text: '@zest is blocked for 4h 40m', task: '' }];
  const roster = ['cask', 'judge', 'zest'].map(name => ({ tag: 'slide', base_name: name, name: `slide-${name}`, tool: name === 'zest' ? 'codex' : 'claude',
    session_id: `sess-${name}`, status: name === 'zest' ? 'blocked' : 'listening' }));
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
  stalled.entry.stage.board.push(card('v10', 'doing', { ownerId: 's/cask' }));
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
  assert.deepEqual(sent.map(m => [m.kind, m.target, m.thread]), [['nudge', 'lead', 'slide-idle']], 'the free-birds notice goes the way every notice to the lead goes');
  const kept = JSON.parse(readFileSync(memoryFile, 'utf8'))['quiet:slide:' + START].since;
  // The window has moved on and holds no sign of work, and the cards carry no time: the memory still knows.
  const later = frame();
  later.desc.events = [];
  for (const c of later.entry.stage.board) delete c.freshness;
  orch.project([later.entry], [later.desc], () => true);
  assert.equal(Date.parse(later.entry.stage.quiet.since), kept, 'since is the remembered time, not "now"');
  // A bird works: the spell is over and forgotten.
  const working = frame();
  working.entry.stage.agents.find(a => a.id === 's/cask').state = 'active';
  orch.project([working.entry], [working.desc], () => true);
  assert.equal(working.entry.stage.quiet, null);
  assert.equal(JSON.parse(readFileSync(memoryFile, 'utf8'))['quiet:slide:' + START], undefined);
  // Quiet again after a fresh post: the spell starts at that post.
  const again = frame();
  again.desc.events.push({ id: 9030, type: 'message', ts: new Date(Date.now() - 2 * 60000).toISOString(), data: { from: 'cask', thread: 't-v9', text: 'done' } });
  orch.project([again.entry], [again.desc], () => true);
  assert.deepEqual([again.entry.stage.quiet.state, again.entry.stage.quiet.text], ['idle', 'Idle 2m']);
  await delay(30);
  // A working swarm is handed board work as before R10 (the unowned To do card goes to a free bird). The lead
  // is still told once per quiet spell, not once per frame.
  assert.equal(sent.filter(m => m.target === 'lead').length, 1, 'three more frames, and still only the one notice');
});

test('10. the one idle notice tells the lead how to end the swarm', () => {
  const text = idleNotice({ quietFor: 17 * 60000, atLeast: false, free: ['cask'], cards: [{ title: 'v9b', lane: 'review', thread: 't-v9b', why: 'delivered, no judge yet' }], queue: [], unstarted: [] }, { id: 'slide' });
  assert.match(text, /\nIf the goal is done, run \.\/starling end --swarm slide\. A swarm nobody works on reads "Finished\?" on the board and ends by itself after 45 min of quiet\.$/);
});

test('11. the end record lists the birds tied to the goal once, and a card they worked on does not close as "never started"', t => {
  const runtimeDir = mkdtempSync(join(tmpdir(), 'starling-quiet-ties-'));
  t.after(() => rmSync(runtimeDir, { recursive: true, force: true }));
  const journal = join(runtimeDir, 'journal-stream.jsonl');
  const line = (id, min, from, thread, type = 'message') => JSON.stringify({ data: { from, thread, text: 'x' }, id, instance: from, ts: at(min), type });
  // edit: the editors were spawned under another swarm. The whole journal has their posts; the swarm's own events do not.
  writeFileSync(journal, [
    line(1, 900, 'tack', 'edit-D'), line(2, 360, 'release-quay', 'edit-B'), line(3, 359, 'inch', 'edit-C'), line(4, 358, 'claudelead', 'edit-D'),
    line(5, 357, 'starling-work', 'edit-E'), line(6, 356, 'vole', 'edit-judge'),
    line(7, 355, 'sack', 'edit-B', 'status'), '{"type":"message", broken', '',
  ].join('\n'));
  const messages = createJournalMessages(journal);
  assert.deepEqual(messages().map(ev => [ev.id, ev.data.from, ev.data.thread]),
    [[1, 'tack', 'edit-D'], [2, 'release-quay', 'edit-B'], [3, 'inch', 'edit-C'], [4, 'claudelead', 'edit-D'], [5, 'starling-work', 'edit-E'], [6, 'vole', 'edit-judge']],
    'messages only; a status row and a broken line are skipped');
  assert.equal(messages(), messages(), 'read once, then from memory');
  assert.deepEqual(createJournalMessages(join(runtimeDir, 'absent.jsonl'))(), []);

  const board = [
    card('wisp', 'review', { ownerId: 'p/vole', thread: 'edit-judge' }),
    ...['B', 'C', 'D', 'E'].map(s => card(`slice-${s}`, 'todo', { thread: `edit-${s}` })),
  ];
  const record = { swarm: 'prose', goalKey: '', goalStartedAt: at(400), goalGen: 0, endedAt: at(8), endedBy: null,
    reason: 'Idle 45m after the last sign of work', source: 'idle', eventId: null, eventFence: 50, board: null };
  const resolve = journalMessages => {
    saveSwarmEnd(runtimeDir, { ...record });
    return resolveSwarmLifecycle({ runtimeDir, swarmId: 'prose', goal: '', epoch: { startedAt: at(400) }, events: [], agents: [{ id: 'p/vole', state: 'inactive', parked: true }],
      board, settleBoard, persist: true, lead: 'claudelead', members: ['vole'], journalMessages });
  };
  const res = resolve(messages);
  assert.deepEqual(res.record.goalBirds, [
    { handle: 'claudelead', tie: 'member', threads: ['edit-d'] },
    { handle: 'inch', tie: 'thread', threads: ['edit-c'] },
    { handle: 'release-quay', tie: 'thread', threads: ['edit-b'] },
    { handle: 'vole', tie: 'member', threads: ['edit-judge'] },
  ], 'the lead and the member list are members; tack wrote before the goal started; Starling is no bird');
  assert.deepEqual(res.board.map(c => [c.id, c.closedAs]),
    [['wisp', 'unverified'], ['slice-B', 'unverified'], ['slice-C', 'unverified'], ['slice-D', 'not-started'], ['slice-E', 'not-started']],
    'B and C were worked on by birds outside the member list; D has only the lead\'s own post, E only Starling\'s');
  assert.equal(res.board[1].next, "Closed when the swarm ended · not verified here: @release-quay wrote on its thread and is not in this swarm's member list");
  assert.deepEqual(res.board[1].outsideWork, ['release-quay']);
  assert.equal(res.board.some(c => c.lane === 'done'), false, 'nothing is promoted to done');
  const stored = loadSwarmEnds(runtimeDir).swarms.prose;
  assert.deepEqual(stored.goalBirds, res.record.goalBirds, 'written on the record');
  // Written once: a later frame with a different journal does not rewrite the list or the board.
  const again = resolveSwarmLifecycle({ runtimeDir, swarmId: 'prose', goal: '', epoch: { startedAt: at(400) }, events: [], agents: [], board,
    settleBoard, persist: true, lead: 'claudelead', members: [], journalMessages: () => { throw new Error('must not be read again'); } });
  assert.deepEqual([again.changed, again.record.goalBirds.length, again.board[1].closedAs], [false, 4, 'unverified']);
  // Counterfactual: the same end with no outside post in the journal closes every slice as never started.
  const bare = resolve(() => [{ id: 1, type: 'message', ts: at(900), instance: 'tack', data: { from: 'tack', thread: 'edit-D' } }]);
  assert.deepEqual(bare.record.goalBirds.map(b => [b.handle, b.tie]), [['claudelead', 'member'], ['vole', 'member']]);
  assert.deepEqual(bare.board.slice(1).map(c => c.closedAs), ['not-started', 'not-started', 'not-started', 'not-started']);
  // A journal that begins after the goal did cannot say who wrote before: the field stays absent.
  const late = resolve(() => [{ id: 9, type: 'message', ts: at(100), instance: 'inch', data: { from: 'inch', thread: 'edit-C' } }]);
  assert.equal('goalBirds' in late.record, false);
  assert.deepEqual(late.board.slice(1).map(c => c.closedAs), ['not-started', 'not-started', 'not-started', 'not-started']);
  // No journal reader (the CLI's read-only status): the field stays absent, which reads as "not computed".
  const none = resolve(null);
  assert.equal('goalBirds' in none.record, false);
  assert.deepEqual(closeOutsideWork(bare.board, undefined), bare.board);
});

test('12. what hcom shows for a bird counts only if the bird can work: the deck swarm\'s out-of-capacity bird was "active" inside a delivery for hours', async t => {
  // Unit: the row of slide-zest at 20:40Z was status active, context deliver:<lead>, 16769 s old, 16 unread.
  // confirmedWorkers turns that into a worker in state "active".
  const fx = slide();
  const agent = id => fx.entry.stage.agents.find(a => a.id === id);
  const worker = (id, state) => ({ handle: id.split('/').pop(), state, agent: agent(id) });
  assert.equal(read(fx, { workers: [worker('s/zest', 'active')] }).state, 'finished', 'out of capacity: not working, whatever hcom shows');
  // Counterfactuals: the same row for a bird that can work is a working bird, and so is a listening bird with unread messages.
  assert.equal(read(fx, { workers: [worker('s/cask', 'active')] }), null);
  agent('s/zest').capacity = { state: 'available' };
  assert.equal(read(fx, { workers: [worker('s/zest', 'active')] }), null, 'with capacity, the same row means a bird at work');
  agent('s/zest').capacity = { state: 'exhausted' };
  assert.equal(read(fx, { workers: [worker('s/zest', 'active')], unable: new Map([['s/cask', 'undelivered']]) }).state, 'finished');
  assert.equal(read(fx, { workers: [worker('s/cask', 'active')], unable: new Map([['s/cask', 'waits on a prompt']]) }).state, 'finished',
    'a bird that waits on a prompt nobody answers cannot work either');

  // Through the orchestration, with the real row and a Codex transcript that ended on the usage limit.
  const run = async exhausted => {
    const { runtimeDir, sent, orch } = harness(t);
    const fr = frame();
    const path = join(runtimeDir, 'zest-rollout.jsonl');
    const stamp = new Date(Date.now() - 280 * 60000).toISOString();
    const line = payload => JSON.stringify({ timestamp: stamp, type: 'event_msg', payload });
    writeFileSync(path, [line({ type: 'task_started', turn_id: 't' }), line({ type: 'task_complete', turn_id: 't', last_agent_message: exhausted ? null : 'Done.',
      ...(exhausted ? { error: { message: "You've hit your usage limit. Visit the usage page to purchase more credits or try again at Jan 1st, 2099 3:28 AM.", codex_error_info: 'usage_limit_exceeded' } } : {}) })].join('\n') + '\n');
    Object.assign(fr.desc.roster.find(row => row.base_name === 'zest'), { status: 'active', status_context: 'deliver:lead', status_age_seconds: 16769, unread_count: 16, transcript_path: path });
    createWorkStore(runtimeDir).mutate(items => items.push(...fr.requests));
    orch.project([fr.entry], [fr.desc], () => true);
    await delay(30);
    return { fr, sent, end: loadSwarmEnds(runtimeDir).swarms.slide, items: createWorkStore(runtimeDir).load() };
  };
  const real = await run(true);
  assert.equal(real.fr.entry.stage.agents.find(a => a.id === 's/zest').capacity.state, 'exhausted', 'read from the bird\'s own transcript');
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

// ---- Waiting for the lead (founder, 2026-12-06 22:35Z, an essay swarm: "just saw another stale swarm") ----
// A scrubbed slice of that journal, #35282 to #35608: the real ids, times, senders, recipients, intents and
// signal words; the swarm's name, its lead's handle, the thread names and every text are replaced. The lead
// dispatched four slices at 21:50, all six birds reported by 21:57:51, a judge accepted the last card on the
// thread of its review item, and the board said "Stalled · 34m" and blamed @gorse until the rider looked.
const ESSAY_START = '2026-12-05T14:08:04.876Z';
const LAST_REPORT = Date.parse('2026-12-06T21:57:51.381Z');
const CANDIDATE = 'CANDIDATE: the slice is built and checked.';
const ACCEPT = 'VERDICT: ACCEPT — read cold, the check passes.';
const TASK = '[task: a slice of the essay] Build it and report.';
const WORK = 'Backlog assignment for a card of this swarm.';
const NOTE = 'Both points are taken in the file.';
const SLICE = [
  [35282, '21:50:24.226', 'lead', 'essay-a', 'request', ['musk'], TASK],
  [35288, '21:50:27.697', 'lead', 'essay-b', 'request', ['rail'], TASK],
  [35290, '21:50:28.058', 'lead', 'essay-c', 'request', ['vetch'], TASK],
  [35297, '21:50:32.480', 'lead', 'essay-d', 'request', ['gorse'], TASK],
  [35354, '21:51:51.403', 'gorse', 'essay-d', 'ack', ['lead'], CANDIDATE],
  [35389, '21:52:43.547', 'starling-work', 'work-ce99', 'request', ['loon'], WORK],
  [35411, '21:53:04.920', 'vetch', 'essay-c', 'ack', ['lead'], CANDIDATE],
  [35423, '21:53:22.308', 'musk', 'essay-a', 'ack', ['lead'], CANDIDATE],
  [35440, '21:53:50.883', 'starling-work', 'essay-c', 'request', ['gorse'], WORK],
  [35450, '21:54:00.760', 'rail', 'essay-b', 'ack', ['lead'], CANDIDATE],
  [35463, '21:54:18.430', 'starling-work', 'essay-a', 'request', ['nard'], WORK],
  [35482, '21:54:49.488', 'starling-work', 'essay-b', 'request', ['musk'], WORK],
  [35525, '21:56:00.239', 'gorse', 'essay-c', 'ack', ['lead', 'vetch'], ACCEPT],
  [35530, '21:56:04.440', 'nard', 'essay-a', 'ack', ['musk', 'lead'], ACCEPT],
  [35539, '21:56:23.185', 'vetch', 'essay-c', 'inform', ['gorse', 'lead'], NOTE],
  [35543, '21:56:27.164', 'musk', 'essay-b', 'ack', ['rail', 'lead'], ACCEPT],
  [35552, '21:56:40.772', 'starling-work', 'work-1768', 'request', ['gorse'], WORK],
  [35571, '21:57:08.108', 'gorse', 'work-1768', 'ack', ['lead'], CANDIDATE],
  [35574, '21:57:13.685', 'rail', 'essay-b', 'inform', ['musk', 'lead'], NOTE],
  [35596, '21:57:36.115', 'musk', 'essay-b', 'inform', ['rail', 'lead'], NOTE],
  [35608, '21:57:51.381', 'loon', 'work-ce99', 'ack', ['gorse', 'lead'], ACCEPT],
];
const BIRDS = ['loon', 'nard', 'musk', 'gorse', 'rail', 'vetch'];
/** The swarm as it stood `quietMin` minutes after the last report, with every time moved so that this is `now`. */
function essay(now = LAST_REPORT + 35 * 60000, quietMin = 35) {
  const shift = now - quietMin * 60000 - LAST_REPORT;
  const iso = hms => new Date(Date.parse(`2026-12-06T${hms}Z`) + shift).toISOString();
  const events = SLICE.map(([id, hms, from, thread, intent, to, text]) => ({ id, type: 'message', ts: iso(hms), data: { from, thread, intent, delivered_to: to, text } }));
  const agents = [
    // The lead as the stage had it from 21:58 to 22:33: an Antigravity conversation whose status could not be read.
    { id: 'e/lead', isLead: true, state: 'unknown', sessionId: 'sess-lead', turn: { lastStep: 'answer', lastStepAt: iso('21:55:02.000') }, children: [] },
    ...BIRDS.map(name => ({ id: `e/${name}`, state: 'listening', sessionId: `sess-${name}`, children: [] })),
  ];
  const board = [
    ...['a', 'b', 'c'].map(k => card(`essay-${k}`, 'done', { thread: `essay-${k}`, freshness: { lastEventAt: iso('21:57:36.115') } })),
    ...[1, 2, 3, 4, 5, 6].map(n => card(`old-${n}`, 'done', { freshness: { lastEventAt: iso('21:40:00.000') } })),
    // The real card: no thread of its own, its owner's candidate on it, the lead as its reviewer, still in Doing.
    card('sync', 'doing', { thread: '', label: 'Sync the archive', ownerId: 'e/gorse', reviewerId: 'e/lead', candidates: [{ by: 'e/gorse', summary: 'built', seq: 35354 }],
      updatedSeq: 35354, freshness: { lastEventId: 35354, lastEventAt: iso('21:51:51.403') } }),
  ];
  const item = (id, thread, assignedTo, autoWork) => ({ id, swarm: 'essay', startedAt: ESSAY_START, type: 'backlog', state: 'done', requestedBy: 'gorse', assignedTo, thread, title: 'auto', autoWork });
  const requests = [
    item('ce99202d', 'work-ce99', 'loon', { kind: 'review', key: 'review:sync:35354', cardId: 'sync' }),
    item('17688f56', 'work-1768', 'gorse', { kind: 'resume', key: 'resume:doing:sync:sess-gorse', cardId: 'sync', targetHandle: 'gorse' }),
  ];
  const entry = { id: 'essay', label: 'Essay', goal: { startedAt: ESSAY_START, full: 'Write the essay' }, model: { agents: [] },
    stage: { agents, board, lifecycle: { state: 'live' },
      // The banner of the founder's screenshot.
      stalls: [{ agentId: 'e/gorse', name: 'gorse', kind: 'bird', reason: 'idle-work', since: iso('21:57:08.108'), task: 'Sync the archive',
        text: `@gorse holds "Sync the archive" and has not worked on anything for ${quietMin}m`, card: { title: 'Sync the archive', thread: '' } }] } };
  const roster = [
    ...BIRDS.map(name => ({ tag: 'essay', base_name: name, name: `essay-${name}`, tool: 'claude', session_id: `sess-${name}`, status: 'listening', unread_count: 0 })),
    // hcom's row for the lead's inbox at 22:13Z: twelve unread.
    { tag: null, base_name: 'lead', name: 'lead', tool: 'adhoc', status: 'inactive', status_context: 'tool:send', unread_count: 12 },
  ];
  return { entry, requests, events, lead: 'lead', desc: { id: 'essay', events, sessions: {}, roster }, now };
}
const scopeOf = fx => ({ board: fx.entry.stage.board, agents: fx.entry.stage.agents, lead: 'lead', members: BIRDS, swarm: 'essay' });
/** The reading as the orchestration makes it: delivered cards, reports and the last sign of work from one frame. */
function readEssay(fx, extra = {}) {
  const scope = scopeOf(fx);
  const reports = reportsToLead({ ...scope, events: fx.events });
  return readQuiet({ entry: fx.entry, requests: fx.requests, lead: 'lead', now: fx.now, since: lastSignOfWork({ ...scope, events: fx.events }),
    delivered: deliveredCards({ ...scope, events: fx.events, requests: fx.requests }), reports: { ...reports, unread: true }, ...extra });
}

test('14. the essay swarm: every bird has delivered and the lead has twelve reports: "Waiting for lead", not "Stalled"', () => {
  const fx = essay();
  // The rule failed first here: as merged in R10 (no delivered cards, no reports) this frame is not quiet,
  // so the pill said "Stalled" and the banner named @gorse.
  assert.equal(readQuiet({ entry: fx.entry, requests: fx.requests, lead: 'lead', now: fx.now, since: LAST_REPORT }), null);

  const delivered = deliveredCards({ ...scopeOf(fx), events: fx.events, requests: fx.requests });
  assert.deepEqual([...delivered], [['sync', { owner: 'gorse', how: 'accepted', eventId: 35608, at: LAST_REPORT }]],
    'the judge\'s ACCEPT is on the thread of the review item Starling opened for the card, not on a thread of the card');
  const reports = reportsToLead({ ...scopeOf(fx), events: fx.events });
  assert.deepEqual([reports.after, reports.ids.length, reports.birds, reports.oldest.id, reports.oldest.from, reports.oldest.thread],
    [35297, 12, ['gorse', 'loon', 'musk', 'nard', 'rail', 'vetch'], 35354, 'gorse', 'essay-d'], 'hcom counted the same twelve as unread; Starling\'s five messages are not reports');

  const quiet = readEssay(fx);
  assert.deepEqual([quiet.state, quiet.text, quiet.line], ['lead', 'Waiting for lead (@lead) · 35m', 'All 6 birds have reported · 12 reports unread']);
  assert.deepEqual([quiet.endDue, quiet.endsInMs, quiet.nudgeDue], [false, null, true], 'a lead whose state cannot be read is not known to have finished: nothing ends');
  assert.deepEqual([quiet.lead.handle, quiet.lead.reports, quiet.lead.birds, quiet.lead.of, quiet.lead.cards], ['lead', 12, 6, 6, 1]);
  assert.equal(readEssay(fx, { reports: { ...reports, unread: false } }).line, 'All 6 birds have reported · 12 reports not answered', '"unread" is said only when hcom\'s own count covers the reports');

  // Counterfactuals, one change each.
  // The lead works: the swarm is live, whatever waits for it.
  const working = essay();
  working.entry.stage.agents[0].state = 'active';
  assert.equal(readEssay(working), null);
  // The lead answers a bird: nothing is unanswered, and with the lead's state unknown the frame is not quiet, as before.
  const answered = essay();
  answered.events.push({ id: 35700, type: 'message', ts: new Date(answered.now - 60000).toISOString(), data: { from: 'lead', thread: 'essay-a', intent: 'inform', delivered_to: ['musk'], text: 'Read. Next step follows.' } });
  answered.entry.stage.board.find(c => c.id === 'sync').lane = 'done';
  assert.equal(reportsToLead({ ...scopeOf(answered), events: answered.events }).ids.length, 0);
  assert.equal(readEssay(answered), null);
  // A judge of the swarm is named on the delivered card and can work: the card is in flight at the judge.
  const judged = essay();
  judged.entry.stage.board.find(c => c.id === 'sync').awaitingId = 'e/loon';
  assert.equal(readEssay(judged), null);
  // One bird has said nothing since the lead's last post.
  const partial = essay();
  partial.events = partial.events.filter(ev => ev.data.from !== 'nard');
  assert.equal(readEssay(partial).line, '5 of 6 birds have reported · 11 reports unread');
  // A bird that works is work in flight.
  const busy = essay();
  busy.entry.stage.agents.find(a => a.id === 'e/loon').state = 'active';
  assert.equal(readEssay(busy), null);
});

test('15. a card is delivered when its owner\'s last word on it is a candidate, or a judge accepted it after; not once it was sent back', () => {
  const how = fx => deliveredCards({ ...scopeOf(fx), events: fx.events, requests: fx.requests }).get('sync')?.how ?? null;
  const without = (fx, ...ids) => { fx.events = fx.events.filter(ev => !ids.includes(ev.id)); return fx; };
  assert.equal(how(essay()), 'accepted');
  // No ACCEPT: the owner's last message on the card is still its candidate.
  assert.equal(how(without(essay(), 35608)), 'candidate');
  // Neither the ACCEPT nor the second candidate in the window: the candidate on the card itself is the last word.
  assert.equal(how(without(essay(), 35608, 35571)), 'candidate');
  // The owner wrote something else after its candidate and nobody accepted: it is still at it.
  const talking = without(essay(), 35608);
  talking.events.push({ id: 35650, type: 'message', ts: new Date(talking.now).toISOString(), data: { from: 'gorse', thread: 'work-1768', delivered_to: ['lead'], text: 'One table is still wrong, fixing it.' } });
  assert.equal(how(talking), null);
  // ...unless a judge accepted the candidate before that word: the work has a later ACCEPT.
  const thanked = essay();
  thanked.events.push({ id: 35650, type: 'message', ts: new Date(thanked.now).toISOString(), data: { from: 'gorse', thread: 'work-1768', delivered_to: ['loon'], text: 'Thanks, both points taken.' } });
  assert.equal(how(thanked), 'accepted');
  // A REJECT after the candidate sends it back, and so does a word from the lead on the card.
  for (const [from, text] of [['loon', 'VERDICT: REJECT — the table is wrong.'], ['lead', 'Redo the table first.']]) {
    const back = essay();
    back.events.push({ id: 35650, type: 'message', ts: new Date(back.now).toISOString(), data: { from, thread: 'work-ce99', delivered_to: ['gorse'], text } });
    assert.equal(how(back), null, `${from}: ${text}`);
  }
  // A new candidate after the REJECT is a delivery again.
  const again = essay();
  again.events.push({ id: 35650, type: 'message', ts: new Date(again.now).toISOString(), data: { from: 'loon', thread: 'work-ce99', delivered_to: ['gorse'], text: 'VERDICT: REJECT — the table is wrong.' } },
    { id: 35660, type: 'message', ts: new Date(again.now).toISOString(), data: { from: 'gorse', thread: 'work-ce99', delivered_to: ['loon'], text: CANDIDATE } });
  assert.equal(how(again), 'candidate');
  // The board put a newer event on the card and this frame cannot read it: not known to be delivered.
  const unread = essay();
  Object.assign(unread.entry.stage.board.find(c => c.id === 'sync'), { updatedSeq: 35900 });
  assert.equal(how(unread), null);
  // Starling's own nudge on the card's work thread is nobody's word; a card with no candidate is not delivered;
  // a quoted signal is not a signal; the lead's own Doing card is not a bird's.
  assert.equal(how(without(essay(), 35608)), 'candidate', '#35552, Starling\'s resume nudge, is later than the candidate on the card');
  const none = without(essay(), 35354, 35571, 35608);
  none.entry.stage.board.find(c => c.id === 'sync').candidates = [];
  assert.equal(how(none), null);
  const quoted = without(essay(), 35608);
  quoted.events.push({ id: 35650, type: 'message', ts: new Date(quoted.now).toISOString(), data: { from: 'loon', thread: 'work-ce99', delivered_to: ['gorse'], text: 'I will post `VERDICT: ACCEPT` once the table is right.' } });
  assert.equal(how(quoted), 'candidate', 'a verdict quoted in code is not a verdict: the card is delivered by its candidate, not accepted');
  const own = essay();
  own.entry.stage.board.find(c => c.id === 'sync').ownerId = 'e/lead';
  assert.equal(how(own), null);
});

test('16. the stall line does not blame a bird for a card it delivered; a card it has not delivered keeps the stall, on that card', () => {
  const fx = essay();
  const board = fx.entry.stage.board;
  const stalls = fx.entry.stage.stalls;
  assert.deepEqual(withoutDelivered(stalls, { board, delivered: new Map([['sync', {}]]), now: fx.now }), []);
  // Counterfactual: the card is not delivered, the stall stays as it was.
  assert.deepEqual(withoutDelivered(stalls, { board, delivered: new Map(), now: fx.now }), stalls);
  // The bird also holds a card it has not delivered: the stall names that card.
  board.push(card('notes', 'doing', { label: 'Speaker notes', ownerId: 'e/gorse' }));
  const [kept] = withoutDelivered(stalls, { board, delivered: new Map([['sync', {}]]), now: fx.now });
  assert.equal(kept.text, '@gorse holds "Speaker notes" and has not worked on anything for 35m');
  assert.deepEqual([kept.task, kept.card], ['Speaker notes', { title: 'Speaker notes', thread: 't-notes' }]);
  // A card that waits on this bird's verdict is not its delivery; other kinds of stall are not touched.
  const judge = [{ agentId: 'e/loon', name: 'loon', kind: 'bird', reason: 'idle-work', since: new Date(fx.now - 40 * 60000).toISOString(), text: 'x', task: 'Sync the archive' },
    { agentId: 'e/gorse', name: 'gorse', kind: 'bird', reason: 'stuck', since: new Date(fx.now - 40 * 60000).toISOString(), text: '@gorse is blocked for 40m', task: '' }];
  board.find(c => c.id === 'sync').awaitingId = 'e/loon';
  assert.deepEqual(withoutDelivered(judge, { board, delivered: new Map([['sync', {}]]), now: fx.now }), judge);
});

test('17. a lead whose turn is over gets the grace and no more: the deck swarm\'s lead had five reports after its last post and had finished', () => {
  // The same frame with a lead that is idle after an answer.
  const at35 = essay();
  Object.assign(at35.entry.stage.agents[0], { state: 'inactive' });
  const waiting = readEssay(at35);
  assert.deepEqual([waiting.state, waiting.endDue, waiting.endsInMs], ['lead', false, 10 * 60000], '35 minutes quiet: 10 minutes of the grace are left');
  const at46 = essay(LAST_REPORT + 46 * 60000, 46);
  Object.assign(at46.entry.stage.agents[0], { state: 'inactive' });
  const over = readEssay(at46);
  assert.deepEqual([over.state, over.endDue, over.text], ['finished', true, 'Finished? idle 46m']);
  assert.equal(over.line, '1 delivered and not closed, 12 reports the lead did not answer');
  // Counterfactual: the lead's state cannot be read. It is not known to have finished, however long it is quiet.
  const unknown = readEssay(essay(LAST_REPORT + 200 * 60000, 200));
  assert.deepEqual([unknown.state, unknown.endDue, unknown.endsInMs, unknown.text], ['lead', false, null, 'Waiting for lead (@lead) · 3h 20m']);
  // And a lead cut short mid-turn (its last step is a tool call) holds the swarm the same way.
  const cut = essay(LAST_REPORT + 200 * 60000, 200);
  Object.assign(cut.entry.stage.agents[0], { state: 'inactive', turn: { lastStep: 'tool', lastStepAt: new Date(LAST_REPORT).toISOString() } });
  assert.deepEqual([readEssay(cut).state, readEssay(cut).endsInMs], ['lead', null]);
  // A decision the lead asked the rider for comes first while the lead's turn is over.
  const asked = essay();
  Object.assign(asked.entry.stage.agents[0], { state: 'inactive' });
  asked.requests.push({ id: 'rider-9', swarm: 'essay', startedAt: ESSAY_START, type: 'human', reason: 'decision', state: 'open', requestedBy: 'lead', thread: 'essay-a', title: 'Which title?' });
  assert.equal(readEssay(asked).state, 'waiting');
  // Nothing delivered and nothing reported: the lead is not waited for, and an unknown lead keeps "Stalled".
  const bare = essay();
  bare.events = bare.events.filter(ev => ev.data.from === 'lead');
  Object.assign(bare.entry.stage.board.find(c => c.id === 'sync'), { candidates: [] });
  assert.equal(readEssay(bare), null);
});

test('18. the lead is told once, where it reads, with the count and the oldest report; nobody else hears anything', async t => {
  const first = harness(t, { swarm: 'essay' });
  const run = async (h, fx) => {
    const store = createWorkStore(h.runtimeDir);
    if (!store.load().length) store.mutate(items => items.push(...fx.requests));
    h.orch.project([fx.entry], [fx.desc], () => true);
    await delay(60);
    return { quiet: fx.entry.stage.quiet, stalls: fx.entry.stage.stalls, items: store.load() };
  };
  const a = await run(first, essay(Date.now(), 35));
  assert.deepEqual([a.quiet.state, a.quiet.line], ['lead', 'All 6 birds have reported · 12 reports unread']);
  assert.match(a.quiet.text, /^Waiting for lead \(@lead\) · 35m$/);
  assert.equal('nudgeDue' in a.quiet, false, 'the frame carries what the board shows, not the bridge\'s own decision');
  assert.deepEqual(a.stalls, [], 'the banner that blamed @gorse is gone');
  assert.equal(a.items.length, 2, 'no stall help and no second resume nudge: the work journal holds what it held');
  assert.deepEqual(first.sent.map(m => [m.kind, m.target, m.thread, m.sender, m.intent]), [['nudge', 'lead', 'essay-lead', 'starling-work', 'inform']],
    'one message, through the path that reaches the lead; nothing to a bird, no handoff, no dispatch');
  const body = first.sent[0].body;
  assert.match(body, /^All 6 birds have reported in swarm essay and nobody is working: the swarm has waited for you for 35m\.\n12 reports from your birds since your last message in the swarm are not answered \(#35354 to #35608\)\. The oldest is #35354 from @gorse on #essay-d, \d\d:\d\dZ: "CANDIDATE: the slice is built and checked\."\n/);
  assert.match(body, /\nRead them \(\.\/runtime\/hcom-env\.sh hcom events --full --last 36\) and dispatch the next work, or tell the rider\.\nStarling says this once/);
  assert.doesNotMatch(body, /starling end/, 'the notice does not tell a lead agent to end a swarm');
  assert.equal(loadSwarmEnds(first.runtimeDir).swarms.essay, undefined);
  // The next frame, and a restarted bridge: the lead is not told again, and the board says when it was told.
  const b = await run(first, essay(Date.now(), 36));
  assert.match(b.quiet.line, /^All 6 birds have reported · 12 reports unread · @lead was told in its inbox at \d\d:\d\dZ$/);
  assert.ok(Date.parse(b.quiet.lead.nudgedAt) > Date.now() - 60000);
  assert.deepEqual([b.quiet.lead.nudgedWhere, b.quiet.lead.nudgeFailedAt], ['inbox', null]);
  const restarted = harness(t, { runtimeDir: first.runtimeDir, swarm: 'essay' });
  await run(restarted, essay(Date.now(), 37));
  assert.equal(first.sent.length + restarted.sent.length, 1, 'once per spell, across frames and a restart');
  // The reports of the spell outlive the event window: the count does not fall when they leave it.
  const later = essay(Date.now(), 90);
  later.desc.events = later.events = later.events.filter(ev => ev.id > 35590);
  later.entry.stage.board.find(c => c.id === 'sync').freshness.lastEventId = 35354;
  const kept = await run(restarted, later);
  assert.deepEqual([kept.quiet.state, kept.quiet.lead.reports, kept.quiet.lead.oldest.id], ['lead', 12, 35354]);

  // Counterfactual: under 10 minutes the swarm already reads "Waiting for lead", and the lead is not told yet.
  const early = harness(t, { swarm: 'essay' });
  const e = await run(early, essay(Date.now(), 5));
  assert.deepEqual([e.quiet.state, e.quiet.text, early.sent], ['lead', 'Waiting for lead (@lead) · 5m', []]);
  // Counterfactual: hcom's own count for the lead's inbox does not cover the reports (3 unread, or no row at
  // all). The board does not say "unread" on its own account.
  for (const unread of [3, null]) {
    const fewer = essay(Date.now(), 5);
    if (unread === null) fewer.desc.roster = fewer.desc.roster.filter(row => row.base_name !== 'lead');
    else fewer.desc.roster.find(row => row.base_name === 'lead').unread_count = unread;
    assert.equal((await run(harness(t, { swarm: 'essay' }), fewer)).quiet.line, 'All 6 birds have reported · 12 reports not answered');
  }

  // Counterfactual: @gorse's last word on the card is not a delivery. The swarm is stalled at @gorse as before:
  // the banner stays, Starling asks it to resume or opens help, and the lead is not told that its birds wait.
  const other = harness(t, { swarm: 'essay' });
  const fx = essay(Date.now(), 35);
  fx.desc.events = fx.events = fx.events.filter(ev => ![35354, 35571, 35608].includes(ev.id));
  fx.requests = [];
  Object.assign(fx.entry.stage.board.find(c => c.id === 'sync'), { candidates: [], updatedSeq: 35297, freshness: { lastEventId: 35297, lastEventAt: new Date(Date.now() - 42 * 60000).toISOString() } });
  const s = await run(other, fx);
  assert.equal(s.quiet, null);
  assert.equal(s.stalls.length, 1, 'the stall stays on the stage');
  assert.ok(s.items.some(item => item.autoWork?.kind === 'resume' || item.stall), `Starling acts on the stall: ${JSON.stringify(s.items.map(item => item.autoWork?.kind || (item.stall ? 'stall' : item.type)))}`);
  assert.equal(other.sent.filter(m => m.kind === 'nudge').length, 0);
});

test('19. while another bird works, the bird that delivered is still not blamed, and not asked to resume', async t => {
  const run = async delivered => {
    const h = harness(t, { swarm: 'essay' });
    const fx = essay(Date.now(), 35);
    // loon is at work on something else: the swarm is live.
    fx.entry.stage.agents.find(a => a.id === 'e/loon').state = 'active';
    fx.desc.roster.find(row => row.base_name === 'loon').status = 'active';
    // Before Starling's resume nudge existed (it was filed at 21:56:21, after the candidate of 21:51:51).
    fx.requests = fx.requests.filter(item => item.autoWork.kind !== 'resume');
    if (!delivered) {
      fx.desc.events = fx.events = fx.events.filter(ev => ![35354, 35571, 35608].includes(ev.id));
      Object.assign(fx.entry.stage.board.find(c => c.id === 'sync'), { candidates: [], updatedSeq: 35297, freshness: { lastEventId: 35297, lastEventAt: new Date(Date.now() - 42 * 60000).toISOString() } });
    }
    const store = createWorkStore(h.runtimeDir);
    store.mutate(items => items.push(...fx.requests));
    h.orch.project([fx.entry], [fx.desc], () => true);
    await delay(60);
    return { quiet: fx.entry.stage.quiet, stalls: fx.entry.stage.stalls.map(stall => stall.text), kinds: store.load().map(item => item.autoWork?.kind || (item.stall ? 'stall' : item.type)), sent: h.sent };
  };
  const yes = await run(true);
  assert.deepEqual([yes.quiet, yes.stalls, yes.kinds, yes.sent.filter(m => m.kind === 'nudge').length], [null, [], ['review'], 0]);
  // Counterfactual: not delivered. The banner names @gorse and Starling acts on it.
  const no = await run(false);
  assert.equal(no.quiet, null);
  assert.deepEqual(no.stalls, ['@gorse holds "Sync the archive" and has not worked on anything for 35m']);
  assert.ok(no.kinds.some(kind => kind === 'resume' || kind === 'stall'), `acted on: ${no.kinds}`);
});

test('20. one notice, not two: the lead that is told its birds wait is not also told that birds are free', async t => {
  const run = async reported => {
    const h = harness(t, { swarm: 'essay' });
    const fx = essay(Date.now(), 35);
    // A card nobody owns waits on the board while six birds are free: R7's notice to the lead is due.
    fx.entry.stage.board.push(card('notes', 'todo', { label: 'Speaker notes', freshness: { lastEventAt: new Date(Date.now() - 50 * 60000).toISOString() } }));
    // Without reports: the same frame, the birds' messages not addressed to the lead.
    if (!reported) for (const ev of fx.events) if (ev.data.from !== 'lead') ev.data.delivered_to = ev.data.delivered_to.filter(name => name !== 'lead');
    createWorkStore(h.runtimeDir).mutate(items => items.push(...fx.requests));
    h.orch.project([fx.entry], [fx.desc], () => true);
    await delay(80);
    return { state: fx.entry.stage.quiet?.state, toLead: h.sent.filter(m => m.target === 'lead').map(m => [m.kind, m.thread]) };
  };
  assert.deepEqual(await run(true), { state: 'lead', toLead: [['nudge', 'essay-lead']] });
  // Counterfactual: no report waits for the lead. The card still waits for it (delivered, not closed), and the
  // notice about free birds goes out as on main.
  const plain = await run(false);
  assert.equal(plain.state, 'lead');
  assert.deepEqual(plain.toLead, [['nudge', 'essay-idle']]);
});

test('21. reports of one spell are kept together; Starling\'s own queue items are not "queued items never taken"', () => {
  const a = { after: 35297, ids: [35354, 35411], birds: ['gorse', 'vetch'], oldest: { id: 35354, from: 'gorse' } };
  const b = { after: 35297, ids: [35411, 35608], birds: ['loon', 'vetch'], oldest: { id: 35411, from: 'vetch' } };
  assert.deepEqual(mergeReports(b, a), { after: 35297, ids: [35354, 35411, 35608], birds: ['gorse', 'loon', 'vetch'], oldest: { id: 35354, from: 'gorse' } });
  // Counterfactual: the lead has posted since. What was kept belongs to the spell before that post.
  assert.deepEqual(mergeReports({ ...b, after: 35700 }, a), { ...b, after: 35700 });
  assert.equal(leadNudge({ state: 'idle' }, { id: 'essay' }), '', 'no notice without a lead that is waited for');
  // ibis's mutant (#36889): an open item Starling filed by itself (a review, a resume) is not something the
  // lead queued and nobody took.
  const fx = slide();
  fx.entry.stage.board = fx.entry.stage.board.filter(c => c.lane !== 'todo');
  fx.requests.push({ id: 'auto-1', swarm: 'slide', startedAt: START, type: 'backlog', state: 'open', thread: 'work-auto1', autoWork: { kind: 'review', cardId: 'v9b' } });
  assert.equal(read(fx).line, '1 never judged, 1 decision never answered');
  // Counterfactual: the same item without Starling's mark is one the lead queued.
  delete fx.requests.at(-1).autoWork;
  assert.equal(read(fx).line, '1 never judged, 1 decision never answered, 1 queued item never taken');
});

/** One frame of the essay swarm through the orchestration, on a harness's runtime folder. */
async function essayFrame(h, fx, wait = 60) {
  const store = createWorkStore(h.runtimeDir);
  if (!store.load().length) store.mutate(items => items.push(...fx.requests));
  h.orch.project([fx.entry], [fx.desc], () => true);
  await delay(wait);
  return fx.entry.stage.quiet;
}

test('22. "was told" is said after the notice was sent, and says where; a notice that could not be sent is not "told"', async t => {
  // The send fails (hcom down, the lead's inbox gone). The claim stands, so nothing is sent twice; the board
  // does not say the lead was told, it says the notice could not be sent.
  const failing = harness(t, { swarm: 'essay', nudgeLead: async () => { throw new Error('hcom send failed'); } });
  await essayFrame(failing, essay(Date.now(), 35));
  const f = await essayFrame(failing, essay(Date.now(), 36));
  assert.match(f.line, /^All 6 birds have reported · 12 reports unread · the notice to @lead could not be sent \(\d\d:\d\dZ\)$/);
  assert.doesNotMatch(f.line, /was told/);
  assert.deepEqual([f.lead.nudgedAt, f.lead.nudgedWhere], [null, null]);
  assert.ok(Date.parse(f.lead.nudgeFailedAt) > Date.now() - 60000);
  await essayFrame(failing, essay(Date.now(), 37));
  assert.equal(failing.sent.length, 1, 'one attempt: a failed notice is not sent again by itself');

  // The send is still under way when the next frame is read: nothing is said yet, and it is not sent again.
  let finish = null;
  const slow = harness(t, { swarm: 'essay', nudgeLead: () => new Promise(resolve => { finish = () => resolve({ event_id: 9300, delivered_to: ['lead'] }); }) });
  await essayFrame(slow, essay(Date.now(), 35));
  const pending = await essayFrame(slow, essay(Date.now(), 36));
  assert.equal(pending.line, 'All 6 birds have reported · 12 reports unread');
  assert.equal(slow.sent.length, 1);
  finish();
  await delay(20);
  assert.match((await essayFrame(slow, essay(Date.now(), 36))).line, / · @lead was told in its inbox at \d\d:\d\dZ$/);

  // The bridge also wrote it into the lead's conversation (opt-in): said once the relay says it arrived, and
  // only then. A relay that failed, or that skipped the conversation, leaves "in its inbox".
  for (const [state, where] of [['delivered', 'conversation'], ['failed', 'inbox'], ['skipped', 'inbox']]) {
    const relayed = harness(t, { swarm: 'essay', nudgeLead: async () => ({ event_id: 9400, delivered_to: ['lead'], relay: Promise.resolve(state) }) });
    await essayFrame(relayed, essay(Date.now(), 35));
    const r = await essayFrame(relayed, essay(Date.now(), 36));
    assert.match(r.line, new RegExp(` · @lead was told in its ${where} at \\d\\d:\\d\\dZ$`), `${state}: ${r.line}`);
    assert.equal(r.lead.nudgedWhere, where);
    assert.equal(relayed.sent.length, 1);
  }
});

test('23. the lead is told again only after it has written in the swarm and new reports wait', async t => {
  const lastReportAt = fx => Date.parse(fx.events.find(ev => ev.id === 35608).ts);
  const more = (fx, rows) => {
    for (const [id, minAgo, from, to, intent, text] of rows) fx.events.push({ id, type: 'message', ts: new Date(fx.now - minAgo * 60000).toISOString(), data: { from, thread: 'essay-d', intent, delivered_to: to, text } });
    fx.desc.events = fx.events;
    return fx;
  };
  const again = harness(t, { swarm: 'essay' });
  await essayFrame(again, essay(Date.now(), 35));
  assert.equal(again.sent.length, 1);
  // The lead answers, a bird reports back, and twelve quiet minutes pass: a new spell, a new notice, about
  // the one report the lead has not seen.
  const second = more(essay(Date.now(), 60), [[35700, 14, 'lead', ['gorse'], 'inform', NOTE], [35710, 12, 'gorse', ['lead'], 'ack', NOTE]]);
  assert.ok(lastReportAt(second) < second.now - 59 * 60000);
  const q = await essayFrame(again, second);
  assert.deepEqual([q.state, q.lead.reports, q.lead.after, q.lead.oldest.id], ['lead', 1, 35700, 35710]);
  assert.deepEqual(again.sent.map(m => m.kind), ['nudge', 'nudge']);
  assert.match(again.sent[1].body, /\n1 report from your birds since your last message in the swarm is not answered \(#35710\)\./);
  await essayFrame(again, more(essay(Date.now(), 61), [[35700, 15, 'lead', ['gorse'], 'inform', NOTE], [35710, 13, 'gorse', ['lead'], 'ack', NOTE]]));
  assert.equal(again.sent.length, 2, 'once for each message of the lead');

  // Counterfactual: the lead did not write. One more report in the same spell: thirteen reports, no second notice.
  const silent = harness(t, { swarm: 'essay' });
  await essayFrame(silent, essay(Date.now(), 35));
  const same = await essayFrame(silent, more(essay(Date.now(), 60), [[35710, 12, 'gorse', ['lead'], 'ack', NOTE]]));
  assert.deepEqual([same.state, same.lead.reports, same.lead.after], ['lead', 13, 35297]);
  assert.equal(silent.sent.length, 1);
  // Counterfactual: the lead wrote and no bird has reported since. It is waited for (the card), and not told.
  const quietLead = harness(t, { swarm: 'essay' });
  await essayFrame(quietLead, essay(Date.now(), 35));
  const none = await essayFrame(quietLead, more(essay(Date.now(), 60), [[35700, 14, 'lead', ['gorse'], 'inform', NOTE]]));
  assert.deepEqual([none.state, none.lead.reports, none.line], ['lead', 0, '1 of 6 birds has reported · 1 card delivered and not closed']);
  assert.equal(quietLead.sent.filter(m => m.kind === 'nudge').length, 1);
});

test('24. a swarm with a delivered card and no lead on the stage is read, not thrown on', () => {
  const fx = essay();
  fx.entry.stage.agents = fx.entry.stage.agents.filter(agent => !agent.isLead);
  let quiet = null;
  assert.doesNotThrow(() => { quiet = readEssay(fx); });
  // Nobody to wait for: the delivered card is what is left, and the swarm reads as any quiet swarm does.
  assert.deepEqual([quiet.state, quiet.lead, quiet.left.delivered], ['finished', undefined, 1]);
  assert.match(quiet.line, /1 delivered and not closed/);
});

test('25. the lead that was told its birds wait is not told "birds are free" a frame later, when Starling has handed a waiting card to a free bird', async t => {
  const run = async told => {
    const h = harness(t, { swarm: 'essay' });
    const build = quietMin => {
      const fx = essay(Date.now(), quietMin);
      // A card nobody owns waits while six birds are free: R7's notice to the lead is due, and Starling gives
      // the card to a free bird in the first frame. From then on work is in flight: not "Waiting for lead".
      fx.entry.stage.board.push(card('notes', 'todo', { label: 'Speaker notes', freshness: { lastEventAt: new Date(Date.now() - 80 * 60000).toISOString() } }));
      if (!told) for (const ev of fx.events) if (ev.data.from !== 'lead') ev.data.delivered_to = ev.data.delivered_to.filter(name => name !== 'lead');
      return fx;
    };
    const states = [];
    for (const quietMin of [35, 36, 37]) states.push((await essayFrame(h, build(quietMin), 80))?.state ?? null);
    return { states, toLead: h.sent.filter(m => m.target === 'lead').map(m => [m.kind, m.thread]), dispatched: h.sent.filter(m => m.kind === 'dispatch').length };
  };
  const told = await run(true);
  assert.deepEqual([told.states, told.dispatched], [['lead', null, null], 1], 'the card went to a free bird; the swarm works again');
  assert.deepEqual(told.toLead, [['nudge', 'essay-lead']], 'one notice in the lead\'s quiet spell, not two');
  // Counterfactual: no report waited, so the lead was never told its birds wait: the free-birds notice is its one notice.
  assert.deepEqual((await run(false)).toLead, [['nudge', 'essay-idle']]);
});

test('26. in the minutes before the lead is told its birds wait, it is not told "birds are free" first (ibis #40282)', async t => {
  const run = async (reported, frames) => {
    const h = harness(t, { swarm: 'essay' });
    const states = [];
    for (const quietMin of frames) {
      const fx = essay(Date.now(), quietMin);
      // A To do card Starling cannot hand out by itself: its owner has left the swarm. Six birds are free and
      // the lead has not dispatched for more than ten minutes, so R7's free-birds notice is due.
      fx.entry.stage.board.push(card('notes', 'todo', { label: 'Speaker notes', ownerId: 'e/gone', thread: 'essay-notes', freshness: { lastEventAt: new Date(Date.now() - 80 * 60000).toISOString() } }));
      if (!reported) for (const ev of fx.events) if (ev.data.from !== 'lead') ev.data.delivered_to = ev.data.delivered_to.filter(name => name !== 'lead');
      states.push((await essayFrame(h, fx, 80))?.state ?? null);
    }
    return { states, toLead: h.sent.filter(m => m.target === 'lead').map(m => [m.kind, m.thread]), dispatched: h.sent.filter(m => m.kind === 'dispatch').length };
  };
  const before = await run(true, [5, 6]);
  assert.deepEqual([before.states, before.dispatched], [['lead', 'lead'], 0], 'nothing is handed out; the swarm waits for its lead');
  assert.deepEqual(before.toLead, [], 'under ten quiet minutes the lead hears nothing yet');
  // At ten minutes it hears one thing: that its birds wait.
  assert.deepEqual((await run(true, [12, 13])).toLead, [['nudge', 'essay-lead']]);
  // Counterfactual: no report waits for the lead. The free-birds notice is its one notice, and it goes out in the first frame.
  const plain = await run(false, [5]);
  assert.deepEqual(plain.toLead, [['nudge', 'essay-idle']]);
});

test('27. outsideWork isolates generic #thread traffic between concurrent swarms unless alpha dispatches beta\'s bird', () => {
  const board = [card('readme', 'todo', { thread: 'readme' })];
  const otherSwarms = { beta: ['vole', 'wren'] };
  const intraBeta = [
    { id: 1, type: 'message', ts: at(30), instance: 'beta-vole', data: { from: 'beta-vole', thread: 'readme', delivered_to: ['beta-wren'], text: 'beta notes' } },
    { id: 2, type: 'message', ts: at(29), instance: 'beta-wren', data: { from: 'beta-wren', thread: 'readme', delivered_to: ['beta-vole'], reply_to: '1', text: 'looks good' } },
  ];
  assert.deepEqual(
    [...outsideWork({ board, members: ['cedar'], lead: 'lead', events: intraBeta, goalStartedAt: at(60), swarm: 'alpha', otherSwarms })],
    [],
    'beta\'s own conversation on #readme does not mark alpha\'s card as outside-worked',
  );
  // Counterfactual: alpha's lead dispatches beta's bird @vole (beta-vole) on #readme, then @vole replies.
  const dispatched = [
    ...intraBeta,
    { id: 3, type: 'message', ts: at(20), instance: 'alpha-lead', data: { from: 'alpha-lead', thread: 'readme', delivered_to: ['beta-vole'], text: 'update alpha readme' } },
    { id: 4, type: 'message', ts: at(19), instance: 'beta-vole', data: { from: 'beta-vole', thread: 'readme', delivered_to: ['alpha-lead'], reply_to: '3', text: 'DELIVERED' } },
  ];
  assert.deepEqual(
    [...outsideWork({ board, members: ['cedar'], lead: 'lead', events: dispatched, goalStartedAt: at(60), swarm: 'alpha', otherSwarms })],
    [['readme', ['beta-vole']]],
    'when alpha dispatches beta-vole on #readme, @vole\'s work and reply tie to alpha',
  );
});
