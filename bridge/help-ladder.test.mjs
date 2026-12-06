// R8 (founder, 2026-12-06): "help is not working as intended, i want enthusiastic agents that are happy to
// spin up a subagent or jump on it themselves to help". These drive the real scheduler (createSwarmScheduler)
// with a real store in a temp folder, a clock the test moves and a `send` that records instead of sending.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  ASK_BUSY_WINDOW_MS, ASK_FREE_WINDOW_MS, askMessage, cardText, createRequest, createSwarmScheduler, createWorkStore,
  declinesHelp, helpStatus, planHelp, projectWork, workCards,
} from './swarm-work.mjs';

const SWARM = 'bain';
const STARTED = '2026-12-06T16:00:00.000Z';
const T0 = Date.parse('2026-12-06T17:00:00.000Z');
const MIN = 60 * 1000;

const bird = (handle, state = 'listening', extra = {}) => ({ id: `${SWARM}/${handle}`, name: handle, state, sessionId: `${handle}-session`, capacity: { state: 'available' }, ...extra });
const workerOf = (agent, provider = 'claude') => ({
  handle: agent.id.split('/').pop(), target: `${SWARM}-${agent.id.split('/').pop()}`, provider, sessionId: agent.sessionId, state: agent.state, agent,
});

/** A swarm with a lead, a stuck bird (@demo) and the given others; `tick()` runs one scheduler pass. */
function world(t, others, { lead = bird('lead', 'active'), providers = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'starling-help-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = createWorkStore(dir);
  const state = { now: T0, events: [], sent: [], nextId: 100, agents: [bird('demo', 'blocked'), ...others, ...(lead ? [lead] : [])] };
  const entry = { id: SWARM, goal: { startedAt: STARTED }, stage: { agents: state.agents, board: [] } };
  const workers = () => state.agents.filter(agent => agent.id !== `${SWARM}/lead`).map(agent => workerOf(agent, providers[agent.name] || 'claude'));
  const scheduler = createSwarmScheduler({
    store, refresh() {}, now: () => state.now,
    async send(message) {
      const id = state.nextId++;
      // The capacity handoff note to an exhausted bird is another rule's message, not a request for help.
      if (message.kind !== 'handoff') state.sent.push({ id, target: message.target, kind: message.kind || null, thread: message.thread, body: message.body });
      return { event_id: id, delivered_to: [message.target] };
    },
  });
  const api = {
    state, store, entry,
    ask(body = 'The export step fails on slide 4', extra = {}) {
      // A stuck bird's request, as reconcileStallHelp files it: that is the "Help · @demo" card of the founder's screenshot.
      const item = { ...createRequest({ swarm: SWARM, startedAt: STARTED, requestedBy: 'demo', thread: 'help-demo', body, ...extra }),
        stall: { agentId: `${SWARM}/demo`, sessionId: 'demo-session' } };
      store.mutate(all => { all.push(item); return item; });
      return item.id;
    },
    async tick() {
      await scheduler({ entry, workers: workers(), events: state.events, canDispatch: () => true, lead: lead ? 'lead' : null });
      return api.item();
    },
    item: (id = null) => store.load().find(row => (id ? row.id === id : row.stall)),
    wait(ms) { state.now += ms; },
    says(handle, text, thread = 'help-demo') {
      state.events.push({ id: state.nextId++, type: 'message', ts: new Date(state.now).toISOString(), data: { from: handle === 'lead' ? 'lead' : `${SWARM}-${handle}`, thread, text } });
    },
    set(handle, patch) { Object.assign(state.agents.find(agent => agent.name === handle), patch); },
    cards() {
      const requests = store.load();
      const stage = { ...entry.stage, work: projectWork({ entry, workers: workers(), requests }) };
      return workCards({ ...entry, stage }, { now: state.now });
    },
    card() { return api.cards().find(card => card.thread === 'help-demo'); },
  };
  return api;
}

// Every string a card shows, wherever it sits in the card.
const texts = value => (typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(texts) : []);

test('R8: a free bird is asked first, by itself, and the card says who was asked until that bird answers', async t => {
  const w = world(t, [bird('kite'), bird('sora', 'active')]);
  const id = w.ask();
  const item = await w.tick();
  assert.deepEqual(w.state.sent.map(m => [m.target, m.kind]), [['bain-kite', null]], 'one bird, not two; a free bird gets a plain request');
  assert.deepEqual([item.state, item.assignedTo, item.ask.handle, item.ask.mode], ['claimed', 'kite', 'kite', 'free']);
  assert.match(w.state.sent[0].body, new RegExp(`^\\[starling-work:${id}\\] The export step fails on slide 4\\nDone means the work is moving again: unblock @demo if you can, otherwise take the task and finish it\\. Say in one line here what you are doing, so the board shows it\\. If you cannot, say so here and the next bird is asked\\.\\nWhen it is done: \\./starling work done ${id} --swarm bain --as kite$`));
  // Asked is not taken: no owner yet, the card waits on @kite by name.
  let card = w.card();
  assert.deepEqual([card.lane, card.ownerId, card.awaitingId, card.askedHandle, card.next], ['todo', null, 'bain/kite', 'kite', 'asked @kite · 0m']);
  w.wait(2 * MIN);
  await w.tick();
  assert.equal(w.card().next, 'asked @kite · 2m');
  assert.equal(w.state.sent.length, 1, 'inside its window nobody else is asked');
  // It says what it is doing: the card is its own.
  w.says('kite', 'Taking it: the template path is wrong, fixing it now.');
  await w.tick();
  card = w.card();
  assert.deepEqual([card.lane, card.ownerId, card.next, card.badge], ['doing', 'bain/kite', '@kite is on it', null]);
  assert.equal(card.awaitingId, undefined);
  w.wait(30 * MIN);
  await w.tick();
  assert.equal(w.state.sent.length, 1, 'a bird that has it is never replaced for being quiet');
});

test('R8: when every peer is busy, a busy bird is asked to put a subagent on it and keep its own work', async t => {
  const w = world(t, [bird('kite', 'active'), bird('sora', 'active')], { providers: { kite: 'claude', sora: 'codex' } });
  // @kite's own work, so the ask can name it.
  w.store.mutate(all => {
    all.push({ ...createRequest({ swarm: SWARM, startedAt: STARTED, requestedBy: 'lead', thread: 'charts', body: 'Rebuild the chart palette', type: 'backlog' }),
      state: 'claimed', assignedTo: 'kite', assignedSessionId: 'kite-session', claimedAt: new Date(T0 - 10 * MIN).toISOString() });
    return all;
  });
  const id = w.ask();
  const item = await w.tick();
  // @sora has no claim, so it is asked before @kite; both are busy, so it is a subagent ask that waits in the inbox.
  assert.deepEqual(w.state.sent.map(m => [m.target, m.kind]), [['bain-sora', 'ask']]);
  assert.deepEqual([item.ask.handle, item.ask.mode], ['sora', 'subagent']);
  assert.match(w.state.sent[0].body, /\nYou are busy; keep that going\. Put a subagent on this now \(spawn_agent\) and give it this message as its brief\. Done means the work is moving again: unblock @demo if you can, otherwise take the task and finish it\. Say in one line here what you are doing, so the board shows it\. If you cannot spare one, say so here and the next bird is asked\.\n/);
  assert.equal(w.card().next, 'asked @sora for a subagent · 0m');
  // It cannot: the next bird is asked at once, not after the window.
  w.says('sora', 'Cannot spare one: I am out of Codex capacity until 6 pm.');
  w.wait(20 * 1000);
  await w.tick();
  assert.deepEqual(w.state.sent.map(m => [m.target, m.kind]), [['bain-sora', 'ask'], ['bain-kite', 'ask']]);
  assert.match(w.state.sent[1].body, /\nYou are busy on "Rebuild the chart palette"; keep that going\. Put a subagent on this now \(the Agent \(Task\) tool\) and give it this message as its brief\./);
  assert.deepEqual(w.item(id).asked.map(entry => [entry.handle, entry.mode, entry.outcome]), [['sora', 'subagent', 'declined']]);
  // It spawns one.
  w.says('kite', 'Spawned a subagent on it; it is reading the export log.');
  await w.tick();
  const card = w.card();
  assert.deepEqual([card.lane, card.ownerId, card.next], ['doing', 'bain/kite', '@kite is on it · subagent']);
  // The stuck bird and the bird that asked are never asked.
  assert.ok(!w.state.sent.some(m => m.target === 'bain-demo'));
});

test('R8: silence moves the request on: three minutes for a free bird, five for a busy one, never two birds at once', async t => {
  const w = world(t, [bird('kite'), bird('sora', 'active')]);
  w.ask();
  await w.tick();
  assert.deepEqual(w.state.sent.map(m => m.target), ['bain-kite']);
  w.wait(ASK_FREE_WINDOW_MS - 1000);
  await w.tick();
  assert.equal(w.state.sent.length, 1, 'one second short of the window: still @kite');
  w.wait(1000);
  let item = await w.tick();
  assert.deepEqual(w.state.sent.map(m => [m.target, m.kind]), [['bain-kite', null], ['bain-sora', 'ask']], 'the window ran out: the next bird');
  assert.deepEqual(item.asked.map(entry => [entry.handle, entry.outcome]), [['kite', 'silent']]);
  assert.deepEqual([item.assignedTo, item.ask.handle, item.ask.mode], ['sora', 'sora', 'subagent']);
  assert.equal(w.card().next, 'asked @sora for a subagent · 0m');
  // A busy bird reads its messages between tool calls: it has five minutes.
  w.wait(ASK_FREE_WINDOW_MS);
  await w.tick();
  assert.equal(w.state.sent.length, 2, 'three minutes is not enough to pass a busy bird by');
  w.wait(ASK_BUSY_WINDOW_MS - ASK_FREE_WINDOW_MS);
  item = await w.tick();
  assert.deepEqual(w.state.sent.map(m => m.target), ['bain-kite', 'bain-sora', 'lead']);
  // At every moment the item was with one bird.
  assert.deepEqual(item.asked.map(entry => entry.handle), ['kite', 'sora']);
  assert.equal(item.ask.handle, 'lead');
});

test('R8: the lead is asked last, once, and is told who was asked before it', async t => {
  const w = world(t, [bird('kite'), bird('sora', 'active')]);
  w.ask();
  await w.tick();
  w.says('kite', 'Sorry, I cannot take this: no access to that folder.');
  await w.tick();
  w.wait(ASK_BUSY_WINDOW_MS);
  const item = await w.tick();
  assert.deepEqual(w.state.sent.map(m => [m.target, m.kind]), [['bain-kite', null], ['bain-sora', 'ask'], ['lead', 'ask']], 'the lead comes after every bird');
  assert.match(w.state.sent[2].body, /\nNo bird could take this \(@kite said it cannot, @sora did not answer\), so it comes to you\. Do it, put a subagent on it, or give it to a bird by name\. Done means the work is moving again: unblock @demo if you can, otherwise take the task and finish it\. Say in one line here what you are doing, so the board shows it\.\n/);
  assert.match(w.state.sent[2].body, /--as lead$/);
  assert.deepEqual([item.ask.handle, item.ask.mode], ['lead', 'lead']);
  assert.equal(w.card().next, 'asked @lead · 0m');
  // With a free bird present the lead is not asked first.
  const second = world(t, [bird('kite')]);
  second.ask();
  await second.tick();
  assert.deepEqual(second.state.sent.map(m => m.target), ['bain-kite']);
});

test('R8: when nobody can take it, it is a Rider card that says why, bird by bird; it goes back to a bird that becomes free', async t => {
  const w = world(t, [
    bird('kite'),
    bird('sora', 'active'),
    bird('kira', 'listening', { capacity: { state: 'exhausted', resetsAt: '2026-12-06T23:00:00.000Z' } }),
  ], { providers: { kira: 'codex' } });
  w.ask();
  await w.tick();
  w.says('kite', 'No: I do not have that repository.');
  await w.tick();
  w.wait(ASK_BUSY_WINDOW_MS);
  await w.tick();
  assert.deepEqual(w.state.sent.map(m => m.target), ['bain-kite', 'bain-sora', 'lead'], '@kira is out of capacity and is never asked');
  // Before the lead's window ends it is still a help card with a bird's name on it.
  assert.equal(w.card().workType, 'help');
  w.wait(ASK_BUSY_WINDOW_MS);
  const item = await w.tick();
  assert.equal(w.state.sent.length, 3, 'nobody is asked twice');
  assert.equal(item.state, 'open');
  assert.deepEqual(item.nobody.reasons.map(reason => [reason.handle, reason.why.replace(/until .*/, 'until <time>')]), [
    ['kite', 'said it cannot'], ['sora', 'asked, no answer'], ['kira', 'out of Codex capacity until <time>'], ['lead', 'asked, no answer'],
  ]);
  const card = w.card();
  assert.deepEqual([card.workType, card.lane, card.badge, card.ownerId], ['human', 'todo', '?', null], 'it is the rider\'s now');
  assert.equal(card.label, 'Nobody can help @demo');
  assert.equal(card.next, 'Nobody in the swarm can take this');
  assert.match(card.detail, /^Nobody in the swarm can help @demo: @kite said it cannot; @sora asked, no answer; @kira out of Codex capacity until [^;]+; @lead asked, no answer\.\nThe export step fails on slide 4$/);
  // Nothing is sent while nobody can be asked, however long it lasts.
  w.wait(60 * MIN);
  await w.tick();
  assert.equal(w.state.sent.length, 3);
  // @sora finishes its own work: a busy bird that did not answer may be asked once it is free.
  w.set('sora', { state: 'listening' });
  const back = await w.tick();
  assert.deepEqual(w.state.sent.map(m => [m.target, m.kind]).at(-1), ['bain-sora', null]);
  assert.equal(back.nobody, undefined);
  assert.deepEqual([w.card().workType, w.card().next], ['help', 'asked @sora · 0m']);
});

test('R8: no lead and no other bird: the Rider card says there is nobody, and nothing is sent', async t => {
  const w = world(t, [], { lead: null });
  w.ask();
  const item = await w.tick();
  assert.equal(w.state.sent.length, 0);
  assert.deepEqual(item.nobody.reasons, []);
  assert.match(w.card().detail, /^Nobody in the swarm can help @demo: there is no other live bird\.\n/);
});

test('R8: who is asked: never the bird that asked, a stuck bird, a bird already helping, or one with no session on record', () => {
  const agents = [bird('demo', 'blocked'), bird('kite'), bird('limo', 'listening', { sessionId: null }), bird('neon'), bird('sora'), bird('lead', 'active')];
  const workers = agents.filter(agent => agent.name !== 'lead').map(agent => workerOf(agent));
  const help = (requestedBy, extra = {}) => ({ ...createRequest({ swarm: SWARM, startedAt: STARTED, requestedBy, thread: `help-${requestedBy}`, body: 'Stuck' }), ...extra });
  // Two birds are stuck at once: each request goes to a different helper, and neither stuck bird is asked.
  const first = help('demo');
  const second = help('neon');
  let plan = planHelp(workers, [first, second], { lead: 'lead', agents });
  assert.deepEqual(plan.plans.map(p => [p.item.requestedBy, p.handle, p.mode]), [['demo', 'kite', 'free'], ['neon', 'sora', 'free']]);
  // A third: the birds are taken, so the lead; a fourth has nobody left.
  const third = help('kite');
  const fourth = help('sora');
  plan = planHelp(workers, [first, second, third, fourth], { lead: 'lead', agents });
  assert.deepEqual(plan.plans.map(p => [p.item.requestedBy, p.handle, p.mode]), [['demo', 'lead', 'lead']], 'every bird is stuck: only the lead is left, for one of them');
  assert.deepEqual(plan.nobody.map(n => n.item.requestedBy), ['neon', 'kite', 'sora']);
  // @limo has no session on record: the bridge would refuse the send, so it is not chosen.
  plan = planHelp(workers.filter(worker => ['demo', 'limo'].includes(worker.handle)), [first], { lead: null, agents: agents.slice(0, 3) });
  assert.deepEqual(plan.plans, []);
  assert.deepEqual(plan.nobody[0].reasons, [{ handle: 'kite', why: 'could not be reached' }, { handle: 'limo', why: 'not available' }]);
  // The lead that asked is not asked for its own request.
  plan = planHelp([], [help('lead')], { lead: 'lead', agents });
  assert.deepEqual(plan.plans, []);
});

test('R8: what counts as "I cannot"', () => {
  for (const text of ['Cannot spare one right now.', 'No, I do not have that repo.', 'Sorry, out of context for this.', 'pass', 'I am unable to take it.',
    'I am out of Codex capacity until 6 pm.', '[phase: prove] I can\'t take this']) {
    assert.equal(declinesHelp(text), true, text);
  }
  for (const text of ['Taking it now.', 'On it: reading the log.', 'I cannot fix the prompt, so I am taking the task myself.', 'Spawned a subagent.',
    'Looking at the export step.', 'No problem, I have it.']) {
    assert.equal(declinesHelp(text), false, text);
  }
});

test('R8: no card text shows a control tag, whole or cut off: title, face, detail, what, status, source', async t => {
  const w = world(t, [bird('kite')]);
  // What the founder saw: a stall request that quotes a card whose title was itself a tagged message, cut off by the label.
  const body = '@demo is blocked for 30m (stuck).\nOpen card: [starling-work:9d2d603c-1402-4f6f…\nCheck the blocker and report what would let the bird resume';
  const id = w.ask(body);
  w.store.mutate(all => {
    const item = all.find(row => row.id === id);
    item.title = '[starling-work:9d2d603c-1402-4f6f-8f6e-0c1d2e3f4a5b] Backlog assignment';
    // A rider alert and a takeover with the same trouble.
    all.push({ ...createRequest({ swarm: SWARM, startedAt: STARTED, requestedBy: 'demo', thread: 'rider', body: '[starling-stall:abc] Confirm the release', type: 'human' }) });
    all.push({ ...createRequest({ swarm: SWARM, startedAt: STARTED, requestedBy: 'demo', thread: 'take', body: 'Take over: [starling-work:9d2d603c-1402' }),
      takeover: { card: '[starling-work:9d2d603c-1402-4f6f-8f6e-0c1d2e3f4a5b] Build the deck', cardId: 'c1' } });
    return all;
  });
  const leaks = () => w.cards().flatMap(card => texts(card).filter(text => /\[starling-/.test(text)).map(text => `${card.id}: ${text}`));
  assert.equal(w.cards().length, 3);
  assert.deepEqual(leaks(), [], 'open');
  await w.tick();
  assert.deepEqual(leaks(), [], 'asked');
  // The message the helper gets does carry the tag: that is how the bridge knows its own message. Cards do not.
  assert.ok(w.state.sent.every(message => message.body.startsWith('[starling-work:')));
  w.wait(ASK_FREE_WINDOW_MS + ASK_BUSY_WINDOW_MS * 2);
  for (let i = 0; i < 4; i++) { await w.tick(); w.wait(ASK_BUSY_WINDOW_MS); }
  assert.ok(w.cards().some(card => /^Nobody can/.test(card.label)), 'the nobody card is among them');
  assert.deepEqual(leaks(), [], 'nobody');
  assert.equal(cardText('[starling-work:9d2d603c-1402-4f6f…'), '');
  assert.equal(cardText('[starling-work:abc] Help request\nfor @demo'), 'Help request\nfor @demo');
  assert.equal(cardText('See [artifact: a.md] and [1]'), 'See [artifact: a.md] and [1]', 'other brackets stay');
});

test('R8: the status line and the ask, case by case', () => {
  const item = { ...createRequest({ swarm: SWARM, startedAt: STARTED, requestedBy: 'demo', thread: 'help-demo', body: 'Stuck on export' }) };
  assert.equal(helpStatus(item, T0), 'looking for a bird');
  assert.equal(helpStatus({ ...item, asked: [{ handle: 'kite' }, { handle: 'sora' }, { handle: 'kite' }] }, T0), 'asked @kite, @sora; looking for the next bird');
  assert.equal(helpStatus({ ...item, ask: { handle: 'kite', mode: 'free', at: new Date(T0 - 2 * MIN).toISOString() } }, T0), 'asked @kite · 2m');
  assert.equal(helpStatus({ ...item, ask: { handle: 'kite', mode: 'subagent', at: new Date(T0).toISOString(), acceptedAt: 'x' } }, T0), '@kite is on it · subagent');
  assert.equal(helpStatus({ ...item, assignedTo: 'kite' }, T0), '@kite is on it', 'a claim from before the ladder');
  // A takeover is not "unblock the bird": the card is what has to move.
  const takeover = { ...item, takeover: { card: 'Build the deck', cardId: 'c1' }, body: 'Do this work yourself. @demo cannot go on.\nBuild the deck' };
  assert.match(askMessage(takeover, { mode: 'free', handle: 'kite' }), /\nDone means the card is being worked on again\. /);
  assert.match(askMessage(takeover, { mode: 'free', handle: 'kite' }), /\] Do this work yourself\. @demo cannot go on\./);
  // A bird asked for a subagent is not told to do it itself.
  assert.doesNotMatch(askMessage(takeover, { mode: 'subagent', handle: 'kite', provider: 'antigravity' }), /Do this work yourself/);
  assert.match(askMessage(takeover, { mode: 'subagent', handle: 'kite', provider: 'antigravity' }), /Put a subagent on this now \(invoke_subagent\)/);
  assert.match(askMessage(item, { mode: 'subagent', handle: 'kite', provider: 'cursor' }), /\(your harness's subagent tool\)/);
});
