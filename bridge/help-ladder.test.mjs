// R8 (founder, 2026-12-06): "help is not working as intended, i want enthusiastic agents that are happy to
// spin up a subagent or jump on it themselves to help". These drive the real scheduler (createSwarmScheduler)
// with a real store in a temp folder, a clock the test moves and a `send` that records instead of sending.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  ASK_BUSY_WINDOW_MS, ASK_FREE_WINDOW_MS, ASK_QUIET_LIMIT_MS, ASK_UNSENT_LIMIT, OFFER_OVERDUE_MS, askMessage, cardText, claimOverdueOffers, createRequest,
  createSwarmScheduler, createWorkStore, declinesHelp, helpStatus, overdueOfferNotice, planHelp, projectWork, givesBack, readAnswer, reconcileStallHelp, workCards,
} from './swarm-work.mjs';
import { createOrchestration, createWorkDispatch } from './orchestration.mjs';

const SWARM = 'bain';
const STARTED = '2026-12-06T16:00:00.000Z';
const T0 = Date.parse('2026-12-06T17:00:00.000Z');
const MIN = 60 * 1000;

const bird = (handle, state = 'listening', extra = {}) => ({ id: `${SWARM}/${handle}`, name: handle, state, sessionId: `${handle}-session`, capacity: { state: 'available' }, ...extra });
const workerOf = (agent, provider = 'claude') => ({
  handle: agent.id.split('/').pop(), target: `${SWARM}-${agent.id.split('/').pop()}`, provider, sessionId: agent.sessionId, state: agent.state, agent,
});

/** A swarm with a lead, a stuck bird (@demo) and the given others; `tick()` runs one scheduler pass. */
function world(t, others, { lead = bird('lead', 'active'), providers = {}, dir = null } = {}) {
  if (!dir) {
    dir = mkdtempSync(join(tmpdir(), 'starling-help-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
  }
  const store = createWorkStore(dir);
  const state = { now: T0, events: [], sent: [], nextId: 100, agents: [bird('demo', 'blocked'), ...others, ...(lead ? [lead] : [])] };
  const entry = { id: SWARM, goal: { startedAt: STARTED }, stage: { agents: state.agents, board: [] } };
  const workers = () => state.agents.filter(agent => agent.id !== `${SWARM}/lead`).map(agent => workerOf(agent, providers[agent.name] || 'claude'));
  const scheduler = createSwarmScheduler({
    store, refresh() {}, now: () => state.now,
    async send(message) {
      // R14: what the bridge's dispatch does before it sends (bridge/live-starling-server.mjs): `transport` stands
      // for the roster read, which can throw or take long enough for a newer frame to replace this one.
      if (state.transport) { const out = await state.transport(message); if (out) return out; }
      if (message.canDispatch && !message.canDispatch()) return { rejected: true, error: 'Swarm changed before dispatch' };
      const id = state.nextId++;
      // The capacity handoff note to an exhausted bird is another rule's message, not a request for help.
      if (message.kind !== 'handoff') state.sent.push({ id, target: message.target, kind: message.kind || null, thread: message.thread, body: message.body });
      return { event_id: id, delivered_to: [message.target] };
    },
  });
  const api = {
    state, store, entry, dir,
    // One bridge frame as bridge/orchestration.mjs runs it: the stalls of this frame, then the scheduler.
    async frame(stalls) {
      entry.stage.stalls = stalls;
      reconcileStallHelp(store, entry, store.load(), { events: state.events, now: state.now });
      return api.tick();
    },
    items: () => store.load().filter(row => row.stall),
    ask(body = 'The export step fails on slide 4', extra = {}) {
      // A stuck bird's request, as reconcileStallHelp files it: that is the "Help · @demo" card of the founder's screenshot.
      const item = { ...createRequest({ swarm: SWARM, startedAt: STARTED, requestedBy: 'demo', thread: 'help-demo', body, ...extra }),
        stall: { agentId: `${SWARM}/demo`, sessionId: 'demo-session' } };
      store.mutate(all => { all.push(item); return item; });
      return item.id;
    },
    async tick() {
      await scheduler({ entry, workers: workers(), events: state.events, canDispatch: () => state.frameCurrent !== false && state.canRun !== false,
        canRun: () => state.canRun !== false, lead: lead ? 'lead' : null });
      return api.item();
    },
    item: (id = null) => store.load().find(row => (id ? row.id === id : row.stall)),
    wait(ms) { state.now += ms; },
    // A bird's line. With no thread given it is on the thread the bird was asked on (the request's own).
    says(handle, text, thread = null, extra = {}) {
      const asked = store.load().filter(row => row.askThread && (row.ask?.handle === handle || row.asked?.some(past => past.handle === handle))).at(-1);
      state.events.push({ id: state.nextId++, type: 'message', ts: new Date(state.now).toISOString(),
        data: { from: handle === 'lead' ? 'lead' : `${SWARM}-${handle}`, thread: thread ?? asked?.askThread ?? 'help-demo', text, ...extra } });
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
  // osprey #33195: the bird is asked on a thread that is the request's alone, and the message says so.
  const own = `help-demo-${id.slice(0, 8)}`;
  assert.deepEqual([w.state.sent[0].thread, item.askThread, item.thread], [own, own, 'help-demo']);
  assert.equal(w.state.sent[0].body, [
    `[starling-work:${id}] The export step fails on slide 4`,
    'Done means the work is moving again: unblock @demo if you can, otherwise take the task and finish it.',
    `Answer on this thread (#${own}): it is for this request only. One line on what you are doing puts it on the board; "I cannot" sends it to the next bird.`,
    'While you have it, write here when something changes: after 30 minutes without a line from you it goes to the next bird. To give it back, say "giving it back".',
    `When it is done: ./starling work done ${id} --swarm bain --as kite`,
  ].join('\n'));
  assert.equal(w.card().thread, 'help-demo', 'the card stays on the stuck card\'s thread');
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
  // It keeps the card while it shows itself on the thread, however long the work takes.
  for (let i = 0; i < 4; i++) {
    w.wait(25 * MIN);
    w.says('kite', `Still on it, step ${i + 1} of the export.`);
    await w.tick();
  }
  assert.equal(w.state.sent.length, 1, 'a bird that has it and reports is not replaced');
  assert.equal(w.card().detail.split('\n').at(-1), '@kite: "Taking it: the template path is wrong, fixing it now"', 'its own words are on the card');
  assert.equal(w.card().said, '"Taking it: the template path is wrong, fixing it now"');
});

test('R8 (osprey note, lead #32954): a take followed by silence has a limit while the trouble stands', async t => {
  const w = world(t, [bird('kite'), bird('sora')]);
  w.ask();
  await w.tick();
  w.says('kite', 'On it.');
  await w.tick();
  assert.equal(w.card().next, '@kite is on it');
  w.wait(ASK_QUIET_LIMIT_MS - 1000);
  await w.tick();
  assert.deepEqual([w.state.sent.length, w.card().next], [1, '@kite is on it'], 'one second short of the limit: still @kite');
  w.wait(1000);
  const item = await w.tick();
  assert.deepEqual(w.state.sent.map(m => m.target), ['bain-kite', 'bain-sora'], 'the limit is reached: the next bird');
  assert.deepEqual(item.asked.map(entry => [entry.handle, entry.outcome, entry.says]), [['kite', 'quiet', 'On it.']]);
  assert.ok(item.excluded.includes('kite'), 'it is not asked again');
  assert.equal(w.card().next, 'asked @sora · 0m');
  // The lead, asked later, is told what happened.
  w.wait(ASK_FREE_WINDOW_MS);
  await w.tick();
  assert.match(w.state.sent.at(-1).body, /\nNo bird could take this \(@kite took it and went quiet, @sora did not answer\), so it comes to you\./);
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
  assert.match(w.state.sent[0].body, /\nYou are busy; keep that going\. Put a subagent on this now \(spawn_agent\) and give it this message as its brief\. Done means the work is moving again: unblock @demo if you can, otherwise take the task and finish it\.\nAnswer on this thread \(#help-demo-[0-9a-f]{8}\): it is for this request only\. One line on what you are doing puts it on the board; "I cannot spare one" sends it to the next bird\.\n/);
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
  assert.match(w.state.sent[2].body, /\nNo bird could take this \(@kite said it cannot, @sora did not answer\), so it comes to you\. Do it, put a subagent on it, or give it to a bird by name\. Done means the work is moving again: unblock @demo if you can, otherwise take the task and finish it\.\nAnswer on this thread \(#help-demo-[0-9a-f]{8}\): it is for this request only\. One line on what you are doing puts it on the board; "I cannot" sends it to the rider\.\nWhile you have it, write here when something changes: after 30 minutes without a line from you it goes to the rider\./);
  assert.equal(new Set(w.state.sent.map(m => m.thread)).size, 1, 'every bird is asked on the same thread');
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

test('R8 (osprey note): a plain ./starling ask that ends with nobody is a Rider card too', async t => {
  const w = world(t, [bird('kite')]);
  const item = createRequest({ swarm: SWARM, startedAt: STARTED, requestedBy: 'sora', thread: 'parser', body: 'Review the parser' });
  w.store.mutate(all => { all.push(item); return all; });
  await w.tick();
  assert.deepEqual(w.cards(), [], 'while a bird is asked it has no card of its own, as before');
  w.says('kite', 'Nope.');
  await w.tick();
  w.wait(ASK_BUSY_WINDOW_MS);
  await w.tick();
  assert.deepEqual(w.state.sent.map(m => m.target), ['bain-kite', 'lead']);
  const [card] = w.cards();
  assert.deepEqual([card.workType, card.label, card.thread], ['human', 'Nobody can help @sora', 'parser']);
  assert.match(card.detail, /^Nobody in the swarm can help @sora: @demo blocked; @kite said it cannot; @lead asked, no answer\.\nReview the parser$/);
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

// osprey #32949, must-fix 1. Its own lines: 9 refusals that read as "has it", 5 lines that are no answer, 4 takes
// that read as a refusal.
const REFUSALS = ['Busy, can\'t right now.', 'Not now, I am mid-merge.', 'Nope.', 'I\'m busy with R4, ask someone else.', 'Please ask another bird.',
  'I have no time for this today.', 'Not me, I am the judge on that card.', 'I do not have access to that repo.', 'This is not something I can do.',
  'Cannot spare one right now.', 'No, I do not have that repo.', 'Sorry, out of context for this.', 'pass', 'I am unable to take it.',
  'I am out of Codex capacity until 6 pm.', '[phase: prove] I can\'t take this', 'Sorry, I cannot take this: no access to that folder.', 'I will not.',
  // A way of saying "I have it" inside a clause that negates it.
  'I am not taking this one.', 'Won\'t be looking at it today.', 'Not on it, and I will not be.', 'I can\'t be fixing that now.'];
const TAKES = ['No worries, I\'ve got this.', 'Sorry for the delay, looking now.', 'Not able to reproduce yet, still digging.', 'I can\'t see the card yet; checking.',
  'Taking it now.', 'On it: reading the log.', 'Spawned a subagent on it; it is reading the export log.', 'Busy on R4, but I put a subagent on it.',
  'Yes, on it.', 'I\'m on it now.', 'Still on it, step 2 of the export.', 'Got it.', 'Mine.', 'I have it.', 'I\'ll unblock demo.',
  'Looking at the export step.', 'No problem, I have it.', 'Taking it: the template path is wrong, fixing it now.', 'Will do.', '[phase: prove] I\'ll take this.'];
// osprey #33195: a take phrase in a line that takes nothing. Its 17 lines, then mine. None may read as a take.
const NOT_A_TAKE = ['I\'m on R4, ask someone else.', 'I am on another card right now.', 'Got it, but I can\'t today.', 'I\'ll take a look later, busy now.',
  'I will look at it tomorrow.', 'Will do after R4 lands.', 'I have it on my list for next week.', 'Mine is the R4 card.', 'On it? No.',
  'I\'ll check with the lead whether I may.', 'I am looking for the card, which one is it?', 'I\'m taking a break.', 'I was on it yesterday and gave up.',
  'Who is on it?', 'Is anyone on it?', 'ibis is on it already.', 'The subagent tool is not available to me.',
  'I\'m on the R4 merge right now, can\'t spare one.', 'I am on the R4 merge.', 'I have it merged: 79e6f53.', 'Will do the tag after lunch.',
  'I cannot fix the prompt, so I am taking the task myself.', 'Taking it once R4 lands.', 'Got it merged.', 'The subagent is on R4.', 'On it in an hour.',
  // A take phrase inside a clause that negates it, in a line that is no refusal.
  'I never started on it.', 'Nobody is fixing it.', 'I don\'t know who is checking it.'];
// Of those, the ones that say no: the request passes on at once.
const NOT_A_TAKE_REFUSES = ['I\'m on R4, ask someone else.', 'Got it, but I can\'t today.', 'I\'ll take a look later, busy now.', 'The subagent tool is not available to me.',
  'I\'m on the R4 merge right now, can\'t spare one.', 'I cannot: demo waits on a prompt.', 'Can\'t, sorry.', 'I won\'t be able to.'];
// The asked bird's own work, written on the stuck card's thread (osprey's 10 lines).
const OWN_WORK = ['Fixing the last R4 nit now.', 'Started the merge of bird/pipit.', 'Checking the CI run for R4.', 'Investigating the flaky test in R7.',
  'Spawned a subagent for the R4 review.', 'Still digging into the relay timeout.', 'I am on the R4 merge.', 'I will do the changelog next.',
  'I have it merged: 79e6f53.', 'Will do the tag after lunch.'];
const NO_ANSWER = ['What is this about?', 'ok', 'VERDICT: ACCEPT. bird/pipit 4b88f95.', 'Deck v9 is exported, see artifact.', 'Which card is that?', '',
  'Thanks.', 'I can\'t see the card yet.'];

test('R8 (osprey 1): only a listed take is a take, a plain refusal is a refusal, anything else is no answer yet', () => {
  for (const text of REFUSALS) assert.equal(readAnswer(text), 'decline', text);
  for (const text of TAKES) assert.equal(readAnswer(text), 'take', text);
  for (const text of NO_ANSWER) assert.equal(readAnswer(text), null, text);
  for (const text of NOT_A_TAKE) assert.notEqual(readAnswer(text), 'take', text);
  for (const text of NOT_A_TAKE_REFUSES) assert.equal(readAnswer(text), 'decline', text);
  // A line that has "pass" in it is not a pass.
  assert.equal(readAnswer('Pass me the logs and I will look.'), 'take');
});

test('R8 (osprey #33195): the asked bird\'s own work on the stuck card\'s thread is not an answer', async t => {
  for (const text of OWN_WORK) {
    const w = world(t, [bird('carto'), bird('judge')]);
    w.ask();
    await w.tick();
    w.wait(MIN);
    w.says('carto', text, 'help-demo');
    await w.tick();
    const card = w.card();
    assert.deepEqual([w.state.sent.length, card.lane, card.ownerId, card.next], [1, 'todo', null, 'asked @carto · 1m'], `"${text}": not taken`);
  }
  // osprey's run: such a line a minute after the ask, then a line about R4 on that thread every 20 minutes for two hours.
  const w = world(t, [bird('carto'), bird('judge')]);
  w.ask();
  await w.tick();
  w.wait(MIN);
  w.says('carto', 'Fixing the last R4 nit now.', 'help-demo');
  await w.tick();
  const seen = [];
  for (let minute = 1; minute < 121; minute++) {
    w.wait(MIN);
    if (minute % 20 === 0) w.says('carto', `R4: nit ${minute / 20} is fixed, checking the next one.`, 'help-demo');
    await w.tick();
    seen.push(w.card().next);
  }
  assert.equal(seen.some(next => /@carto is on it/.test(next)), false, 'the board never says @carto has it');
  assert.deepEqual(w.state.sent.map(m => m.target), ['bain-carto', 'bain-judge', 'lead'], 'the next bird was asked when its window ended, then the lead');
  assert.deepEqual(w.item().asked.map(entry => [entry.handle, entry.outcome]), [['carto', 'silent'], ['judge', 'silent'], ['lead', 'silent']]);
  assert.equal(seen[1], 'asked @judge · 0m', 'three minutes after the ask, not two hours');
});

test('R8 (osprey #33195): the thread\'s name is one the bridge can send on, whatever the stuck bird is called', async t => {
  const w = world(t, [bird('kite')]);
  const item = createRequest({ swarm: SWARM, startedAt: STARTED, requestedBy: 'ext_bird with spaces/and a very long name that goes on and on and on', thread: 'parser', body: 'Review the parser' });
  w.store.mutate(all => { all.push(item); return all; });
  await w.tick();
  assert.match(w.state.sent[0].thread, /^help-[a-zA-Z0-9.-]{1,40}-[0-9a-f]{8}$/);
  assert.ok(w.state.sent[0].thread.length <= 64);
});

test('R8 (osprey #33195): a busy bird that says what it is on and that it cannot spare a subagent has refused', async t => {
  const w = world(t, [bird('carto', 'active'), bird('judge', 'active')]);
  w.ask();
  await w.tick();
  assert.deepEqual(w.state.sent.map(m => [m.target, m.kind]), [['bain-carto', 'ask']]);
  w.wait(MIN);
  w.says('carto', 'I\'m on the R4 merge right now, can\'t spare one.');
  const item = await w.tick();
  assert.deepEqual(w.state.sent.map(m => m.target), ['bain-carto', 'bain-judge'], 'the next bird is asked at once');
  assert.deepEqual(item.asked.map(entry => [entry.handle, entry.outcome, entry.says]), [['carto', 'declined', 'I\'m on the R4 merge right now, can\'t spare one']]);
  assert.equal(w.card().next, 'asked @judge for a subagent · 0m');
});

test('R8 (osprey #33195): a reply to the ask counts wherever the bird put it; a line on another thread that is no reply does not', async t => {
  const w = world(t, [bird('kite'), bird('sora')]);
  w.ask();
  let item = await w.tick();
  w.says('kite', 'Taking it.', 'release-help');
  await w.tick();
  assert.equal(w.card().ownerId, null, 'another thread, no reply: not an answer');
  w.says('kite', 'Taking it.', 'release-help', { reply_to_local: String(item.deliveryEventId) });
  item = await w.tick();
  assert.deepEqual([w.card().ownerId, w.card().next, item.ask.says], ['bain/kite', '@kite is on it', 'Taking it.']);
});

test('R8 (osprey #33195): a takeover is asked on its own thread too; once taken, the taker\'s lines on the card it took over count', async t => {
  const w = world(t, [bird('kite'), bird('sora')]);
  w.store.mutate(all => {
    all.push({ ...createRequest({ swarm: SWARM, startedAt: STARTED, requestedBy: 'demo', thread: 'help-demo', body: 'Do this work yourself. @demo cannot go on.\nBuild the deck' }),
      takeover: { card: 'Build the deck', cardId: 'c1' } });
    return all;
  });
  await w.tick();
  const taken = () => w.store.load().find(row => row.takeover);
  const item = taken();
  assert.deepEqual([w.state.sent[0].target, w.state.sent[0].thread], ['bain-kite', `help-demo-${item.id.slice(0, 8)}`]);
  assert.match(w.state.sent[0].body, /\nWhile you have it, write here or on #help-demo when something changes: /);
  // Before it has taken it, its lines on the card's thread are its own business there.
  w.says('kite', 'Checking the deck fonts for my review.', 'help-demo');
  await w.tick();
  assert.equal(taken().ask.acceptedAt, undefined);
  w.says('kite', 'Taking it over.');
  await w.tick();
  assert.equal(taken().ask.handle, 'kite');
  assert.ok(taken().ask.acceptedAt);
  // Now the card is its work: reports on the card's thread keep it.
  for (let i = 0; i < 4; i++) { w.wait(20 * MIN); w.says('kite', `Deck: slide ${i + 1} rebuilt.`, 'help-demo'); await w.tick(); }
  assert.deepEqual([taken().assignedTo, w.state.sent.length], ['kite', 1]);
  w.wait(31 * MIN);
  await w.tick();
  assert.deepEqual(taken().asked.map(entry => [entry.handle, entry.outcome]), [['kite', 'quiet']]);
});

test('R8 (osprey #33752, limit 1): after a take, only a give-back phrase or a line that is nothing but a refusal gives it back', async t => {
  // osprey's six progress lines: none lets go of the request.
  const REPORTS = ['Can\'t reproduce it yet, still digging.', 'Still can\'t fix the prompt, trying the export another way.',
    'I can\'t do the last step without the lead, asked it.', 'The export cannot handle slide 4, patching it.', 'Not able to check the fonts yet.',
    'Step 2 of 3 done.', 'Passed the logs to the lead.', 'No luck so far.', 'No luck with the first fix, on the second.', 'I can\'t see the log, so I asked for it.',
    'Sorry for the wait, fonts are fixed.', 'Busy with the export step.', 'It will not take long now.', 'This won\'t take much more time.'];
  const BACK = ['Giving it back: I have no access to the export folder.', 'I gave up on the export.', 'Back to you, I ran out of context.', 'I cannot.',
    'I cannot finish this, ask someone else.', 'Sorry, I can\'t take this any further.', 'I can\'t do this: no access to the folder.', 'Nope.',
    'I won\'t be able to.', 'Dropping it, ask another bird.'];
  for (const text of REPORTS) assert.equal(givesBack(text), false, text);
  // "will not take long" is about time, as a first answer too (ibis #35069).
  assert.equal(readAnswer('It will not take long.'), null);
  assert.equal(readAnswer('I will not take it.'), 'decline');
  for (const text of BACK) assert.equal(givesBack(text), true, text);
  // Through the scheduler: the bird that took it reports with every one of those lines and keeps the request.
  const w = world(t, [bird('kite'), bird('sora')]);
  w.ask();
  await w.tick();
  w.says('kite', 'Taking it.');
  await w.tick();
  for (const text of REPORTS) { w.wait(2 * MIN); w.says('kite', text); await w.tick(); }
  assert.deepEqual([w.item().assignedTo, w.item().asked || [], w.state.sent.length, w.card().next], ['kite', [], 1, '@kite is on it']);
  w.wait(MIN);
  w.says('kite', 'I cannot finish this, ask someone else.');
  const item = await w.tick();
  assert.deepEqual([item.asked.map(entry => [entry.handle, entry.outcome]), w.state.sent.map(m => m.target)], [[['kite', 'returned']], ['bain-kite', 'bain-sora']]);
});

test('R8 (osprey #33195): after a take, only lines on the request\'s thread keep it; "giving it back" passes it on at once', async t => {
  const w = world(t, [bird('kite'), bird('sora')]);
  w.ask();
  await w.tick();
  w.says('kite', 'Taking it.');
  await w.tick();
  // Its own work on the stuck card's thread does not show that it still has the request.
  for (let i = 0; i < 3; i++) { w.wait(10 * MIN); w.says('kite', `R4: step ${i + 1} is merged.`, 'help-demo'); await w.tick(); }
  let item = w.item();
  assert.deepEqual([item.asked.map(entry => [entry.handle, entry.outcome]), w.state.sent.map(m => m.target)], [[['kite', 'quiet']], ['bain-kite', 'bain-sora']]);
  // The second bird takes it, reports, and then lets go of it.
  w.says('sora', 'On it.');
  await w.tick();
  w.wait(5 * MIN);
  w.says('sora', 'Can\'t reproduce it yet, still digging.');
  await w.tick();
  assert.equal(w.card().next, '@sora is on it', 'a report that has "can\'t" in it is not a give-back');
  w.wait(5 * MIN);
  w.says('sora', 'Giving it back: I have no access to the export folder.');
  item = await w.tick();
  assert.deepEqual(item.asked.map(entry => [entry.handle, entry.outcome]), [['kite', 'quiet'], ['sora', 'returned']]);
  assert.deepEqual(w.state.sent.map(m => m.target), ['bain-kite', 'bain-sora', 'lead'], 'the lead is asked at once');
  assert.match(w.state.sent[2].body, /No bird could take this \(@kite took it and went quiet, @sora took it and gave it back\)/);
  w.wait(ASK_BUSY_WINDOW_MS);
  await w.tick();
  assert.match(w.card().detail, /@kite took it, then went quiet; @sora took it, then gave it back; @lead asked, no answer\./);
});

test('R8 (osprey 1): through the scheduler: a plain refusal passes the request on at once; a line that is no answer does not give the bird the card', async t => {
  for (const text of REFUSALS.slice(0, 9)) {
    const w = world(t, [bird('kite'), bird('sora')]);
    w.ask();
    await w.tick();
    w.says('kite', text);
    w.wait(10 * 1000);
    const item = await w.tick();
    assert.deepEqual(w.state.sent.map(m => m.target), ['bain-kite', 'bain-sora'], `"${text}": the next bird is asked at once`);
    assert.deepEqual(item.asked.map(entry => [entry.handle, entry.outcome]), [['kite', 'declined']], text);
    assert.equal(w.card().ownerId, null, text);
  }
  for (const text of NO_ANSWER.filter(Boolean)) {
    const w = world(t, [bird('kite'), bird('sora')]);
    w.ask();
    await w.tick();
    w.says('kite', text);
    w.wait(10 * 1000);
    await w.tick();
    let card = w.card();
    assert.deepEqual([w.state.sent.length, card.lane, card.ownerId, card.next], [1, 'todo', null, 'asked @kite · 0m'], `"${text}": not taken, and nobody else asked yet`);
    // The window runs on from the ask, not from that line; at its end the next bird is asked.
    w.wait(ASK_FREE_WINDOW_MS - 10 * 1000);
    const item = await w.tick();
    assert.deepEqual(w.state.sent.map(m => m.target), ['bain-kite', 'bain-sora'], `"${text}": the window ends, the next bird`);
    assert.deepEqual(item.asked.map(entry => [entry.handle, entry.outcome]), [['kite', 'silent']], text);
    // A take after a line that was no answer still counts, inside the window.
    const second = world(t, [bird('kite'), bird('sora')]);
    second.ask();
    await second.tick();
    second.says('kite', text);
    second.says('kite', 'Got it, looking now.');
    await second.tick();
    card = second.card();
    assert.deepEqual([second.state.sent.length, card.lane, card.ownerId], [1, 'doing', 'bain/kite'], text);
  }
  // osprey's run: 155 minutes after "Busy, can't right now." the request is not sitting with the bird that refused.
  const w = world(t, [bird('carto'), bird('judge', 'active')]);
  w.ask();
  await w.tick();
  w.says('carto', 'Busy, can\'t right now.');
  for (let i = 0; i < 31; i++) { w.wait(5 * MIN); await w.tick(); }
  const item = w.item();
  assert.notEqual(item.assignedTo, 'carto');
  assert.deepEqual(w.state.sent.map(m => m.target), ['bain-carto', 'bain-judge', 'lead'], 'everybody was asked in turn');
  assert.ok(item.nobody, 'and then it is the rider\'s');
});

test('R8: what counts as "I cannot"', () => {
  for (const text of ['Cannot spare one right now.', 'No, I do not have that repo.', 'Sorry, out of context for this.', 'pass', 'I am unable to take it.',
    'I am out of Codex capacity until 6 pm.', '[phase: prove] I can\'t take this']) {
    assert.equal(declinesHelp(text), true, text);
  }
  // A refusal anywhere in the line beats a take in it (osprey #33195): this bird does the task, and one more is asked.
  assert.equal(declinesHelp('I cannot fix the prompt, so I am taking the task myself.'), true);
  for (const text of ['Taking it now.', 'On it: reading the log.', 'Spawned a subagent.',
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
  assert.match(askMessage(takeover, { mode: 'free', handle: 'kite' }), /\nDone means the card is being worked on again\.\n/);
  assert.match(askMessage(takeover, { mode: 'free', handle: 'kite' }), /\] Do this work yourself\. @demo cannot go on\./);
  // A bird asked for a subagent is not told to do it itself.
  assert.doesNotMatch(askMessage(takeover, { mode: 'subagent', handle: 'kite', provider: 'antigravity' }), /Do this work yourself/);
  assert.match(askMessage(takeover, { mode: 'subagent', handle: 'kite', provider: 'antigravity' }), /Put a subagent on this now \(invoke_subagent\)/);
  assert.match(askMessage(item, { mode: 'subagent', handle: 'kite', provider: 'cursor' }), /\(your harness's subagent tool\)/);
});

// osprey #32949, must-fix 2. On the live journal one stall of @demo became 7 requests: six were filed 6 to 40 s
// after a bridge start, because the first frames after a start have no status history and the stall is absent.
const stallOf = (handle, since = '2026-12-06T16:14:41.000Z') => ({ agentId: `${SWARM}/${handle}`, kind: 'bird', reason: 'stuck', since, name: handle, task: '', card: null });

test('R8 (osprey 2): one stall is one request across a frame without it: the bird that refused is not asked again, the bird that has it keeps it', async t => {
  const w = world(t, [bird('carto'), bird('judge')]);
  await w.frame([stallOf('demo')]);
  assert.deepEqual(w.state.sent.map(m => m.target), ['bain-carto']);
  w.says('carto', 'Busy, can\'t right now.');
  await w.frame([stallOf('demo')]);
  w.says('judge', 'Taking it: reading its last messages.');
  await w.frame([stallOf('demo')]);
  assert.deepEqual(w.state.sent.map(m => m.target), ['bain-carto', 'bain-judge']);
  const before = w.items();
  assert.deepEqual(before.map(item => [item.state, item.assignedTo, Boolean(item.ask?.acceptedAt)]), [['claimed', 'judge', true]]);
  // One frame without the stall, as after a bridge start; then it is back.
  await w.frame([]);
  assert.deepEqual(w.items().map(item => item.state), ['done'], 'while the stall is not seen the request is closed, as before');
  await w.frame([stallOf('demo')]);
  const after = w.items();
  assert.equal(after.length, 1, 'one stall, one request');
  assert.equal(after[0].id, before[0].id);
  assert.deepEqual([after[0].state, after[0].assignedTo, after[0].ask.handle, Boolean(after[0].ask.acceptedAt)], ['claimed', 'judge', 'judge', true]);
  assert.deepEqual(after[0].asked.map(entry => [entry.handle, entry.outcome]), [['carto', 'declined']], 'who was asked is kept');
  assert.equal(after[0].completedAt, undefined);
  assert.deepEqual(w.state.sent.map(m => m.target), ['bain-carto', 'bain-judge'], 'nothing is sent for the stall that came back');
  assert.equal(w.cards().find(card => card.thread === after[0].thread).next, '@judge is on it');
  // Several such frames in a row change nothing either.
  for (let i = 0; i < 3; i++) { await w.frame([]); await w.frame([stallOf('demo')]); }
  assert.deepEqual([w.items().length, w.state.sent.length], [1, 2]);
});

test('R8 (osprey 2): the same across a bridge start: a new scheduler and store on the same journal, first frame without the stall', async t => {
  const first = world(t, [bird('carto'), bird('judge', 'active')]);
  await first.frame([stallOf('demo')]);
  assert.deepEqual(first.state.sent.map(m => m.target), ['bain-carto']);
  const id = first.items()[0].id;
  // The bridge stops while @carto is asked and has not answered. A new one starts on the same runtime folder.
  for (let start = 1; start <= 6; start++) {
    const next = world(t, [bird('carto'), bird('judge', 'active')], { dir: first.dir });
    next.state.now = first.state.now + start * 20 * 1000;
    await next.frame([]);
    next.wait(6 * 1000);
    await next.frame([stallOf('demo')]);
    assert.deepEqual(next.items().map(item => [item.id, item.state, item.assignedTo]), [[id, 'claimed', 'carto']], `start ${start}: the same request, still with @carto`);
    assert.deepEqual(next.state.sent, [], `start ${start}: @carto is not asked again`);
  }
  // The ask's own clock was not reset by the starts: at its end the next bird is asked, once.
  const late = world(t, [bird('carto'), bird('judge', 'active')], { dir: first.dir });
  late.state.now = first.state.now + ASK_FREE_WINDOW_MS;
  await late.frame([stallOf('demo')]);
  assert.deepEqual(late.state.sent.map(m => [m.target, m.kind]), [['bain-judge', 'ask']]);
  assert.deepEqual(late.items().map(item => item.asked.map(entry => [entry.handle, entry.outcome])), [[['carto', 'silent']]]);
});

test('R8 (osprey 2): what is and is not the same stall; a request closed by older code; a helper that marked it done', async t => {
  const w = world(t, [bird('carto'), bird('judge')]);
  await w.frame([stallOf('demo')]);
  // The bird works again and is stuck again later: another stall (another start time), another request.
  await w.frame([]);
  w.wait(40 * MIN);
  await w.frame([stallOf('demo', '2026-12-06T17:36:00.000Z')]);
  assert.deepEqual(w.items().map(item => [item.state, item.stall.since]), [['done', '2026-12-06T16:14:41.000Z'], ['claimed', '2026-12-06T17:36:00.000Z']]);
  // A new session of that bird is another stall too.
  w.set('demo', { sessionId: 'demo-session-2' });
  await w.frame([stallOf('demo', '2026-12-06T17:36:00.000Z')]);
  assert.equal(w.items().length, 3);

  // A request that main's code closed (no record of what it was): it comes back open, and the bird it was with is not asked again.
  const old = world(t, [bird('carto'), bird('judge')]);
  await old.frame([stallOf('demo')]);
  old.store.mutate(all => {
    const item = all.find(row => row.stall);
    Object.assign(item, { state: 'done', completedAt: new Date(old.state.now).toISOString() });
    item.stall.endedAt = item.completedAt;
    delete item.ask;
    return all;
  });
  const back = await old.frame([stallOf('demo')]);
  assert.equal(old.items().length, 1);
  assert.deepEqual(old.state.sent.map(m => m.target), ['bain-carto', 'bain-judge'], '@carto got it once; the request goes on to @judge');
  assert.deepEqual(back.asked.map(entry => [entry.handle, entry.outcome]), [['carto', 'silent']]);

  // The helper marks the request done while the stall stands: no new request, before or after a frame without the stall.
  const done = world(t, [bird('carto'), bird('judge')]);
  await done.frame([stallOf('demo')]);
  done.store.mutate(all => { Object.assign(all.find(row => row.stall), { state: 'done', completedAt: new Date(done.state.now).toISOString() }); return all; });
  await done.frame([stallOf('demo')]);
  await done.frame([]);
  await done.frame([stallOf('demo')]);
  assert.deepEqual([done.items().length, done.items()[0].state, done.state.sent.length], [1, 'done', 1]);
});

test('R8 (osprey note, lead #32954): a bird out of capacity that holds no card gets no request; with a card it does', async t => {
  const out = { capacity: { state: 'exhausted', resetsAt: '2026-12-10T08:28:00.000Z' } };
  const w = world(t, [bird('zumi', 'blocked', out), bird('carto')]);
  await w.frame([stallOf('zumi')]);
  assert.deepEqual([w.items().length, w.state.sent.length], [0, 0], 'nothing a peer could unblock or take');
  // The same bird with an open card: the request names the card.
  w.entry.stage.board = [{ id: 'c1', lane: 'doing', ownerId: 'bain/zumi', title: 'Journey map', label: 'Journey map', thread: 'journey-map' }];
  await w.frame([stallOf('zumi')]);
  assert.equal(w.items().length, 1);
  assert.match(w.items()[0].body, /^@zumi is stuck and needs a hand\.\nIt was on "Journey map" \(#journey-map\)/);
  // A bird that is blocked for another reason and holds no card still gets one.
  const other = world(t, [bird('carto')]);
  await other.frame([stallOf('demo')]);
  assert.equal(other.items().length, 1);
});


// R14 item 5 (founder, 2026-12-06 22:14Z, bainbio board: "noone is claiming takeover, this is wrong"). Takeover
// dcfa82e2 was opened at 22:12:01 and reached a bird at 22:17:48. The journal: the first offer, to a free bird, was
// never sent ("hcom list --json failed: invalid JSON", the bridge's roster read before every dispatch), and the
// scheduler held the bird's whole three-minute window for it, then wrote the bird down as "asked, no answer".
const takeoverOf = w => {
  w.store.mutate(all => {
    all.push({ ...createRequest({ swarm: SWARM, startedAt: STARTED, requestedBy: 'demo', thread: 'deck-build',
      body: 'Take over from @demo (out of Codex capacity): Build the deck\nDo this work yourself. Do not wait for @demo.' }),
    createdAt: new Date(T0).toISOString(), takeover: { card: 'Build the deck', cardId: 'c1', handle: 'demo', provider: 'codex' }, avoidProvider: 'codex' });
    return all;
  });
  return () => w.store.load().find(row => row.takeover);
};

test('R14 item 5: an offer the bridge refused to send because it could not read the roster is not the bird\'s three minutes: it goes out on the next pass, and the bird is not written down', async t => {
  const w = world(t, [bird('kestrel'), bird('milo', 'active')]);
  const item = takeoverOf(w);
  // What the bridge's send answers when `hcom list --json` fails (createWorkDispatch): refused, nothing sent, not about the bird.
  let failures = 2;
  w.state.transport = () => (failures-- > 0 ? { rejected: true, transient: true, error: 'Roster could not be read before dispatch: hcom list --json failed: invalid JSON' } : null);
  for (const pass of [1, 2]) {
    await w.tick();
    assert.deepEqual([item().state, item().assignedTo, item().ask || null, item().error, w.state.sent.length],
      ['open', null, null, 'Roster could not be read before dispatch: hcom list --json failed: invalid JSON', 0], `pass ${pass}: open again at once`);
  }
  await w.tick();
  assert.deepEqual(w.state.sent.map(m => m.target), ['bain-kestrel'], 'the same free bird, on the next pass, with no wait');
  assert.deepEqual([item().state, item().assignedTo, item().asked || [], item().error || null, item().unsent || null], ['claimed', 'kestrel', [], null, null],
    'kestrel was never asked before: nothing in the history, no stale error, nothing counted against it');
});

// ibis #36713 and lead #36771: a send that may have arrived is never sent to the same bird again.
test('R14 item 5: a send that was not confirmed: the bird keeps its window, a late confirmation in the journal makes it a delivered ask, and it never gets a second copy', async t => {
  const late = world(t, [bird('kestrel'), bird('milo', 'active')]);
  const item = takeoverOf(late);
  let asked = null;
  late.state.transport = message => { asked = message; throw new Error('socket hang up'); };
  await late.tick();
  assert.deepEqual([item().state, item().assignedTo, item().error, item().unsent || null], ['dispatching', 'kestrel', 'socket hang up', null], 'held, and not counted as a refusal');
  late.wait(30_000);
  await late.tick();
  assert.deepEqual([item().state, late.state.sent.length], ['dispatching', 0], '30 seconds on: still kestrel\'s, and nothing is sent again');
  // 45 seconds after the send the journal shows that it did arrive.
  late.wait(15_000);
  late.state.transport = null;
  const delivery = late.state.nextId++;
  late.state.events.push({ id: delivery, type: 'message', ts: new Date(late.state.now).toISOString(),
    data: { from: 'starling-work', text: asked.body, thread: asked.thread, delivered_to: [asked.target] } });
  await late.tick();
  assert.deepEqual([item().state, item().assignedTo, item().deliveryEventId, item().error || null, late.state.sent.length], ['claimed', 'kestrel', delivery, null, 0], 'one copy');
  late.says('kestrel', 'On it.');
  await late.tick();
  assert.equal(late.cards().find(card => card.workType === 'help').next, '@kestrel is on it');

  // Never confirmed: after the bird's window the next bird is asked, and the first is not "asked, no answer".
  const never = world(t, [bird('kestrel'), bird('milo', 'active')]);
  const lost = takeoverOf(never);
  never.state.transport = message => { if (message.target === 'bain-kestrel') throw new Error('socket hang up'); };
  await never.tick();
  never.wait(ASK_FREE_WINDOW_MS - 1000);
  await never.tick();
  assert.deepEqual([lost().state, lost().assignedTo, never.state.sent.length], ['dispatching', 'kestrel', 0]);
  never.wait(1000);
  await never.tick();
  assert.deepEqual([lost().asked.map(past => [past.handle, past.outcome]), never.state.sent.map(m => [m.target, m.kind])], [[['kestrel', 'unconfirmed']], [['bain-milo', 'ask']]]);
  never.wait(ASK_BUSY_WINDOW_MS);
  await never.tick();
  assert.match(never.state.sent.at(-1).body, /\nNo bird could take this \(@kestrel may not have been reached, @milo did not answer\), so it comes to you\./);
});

test('R14 item 5: an offer is not refused because another event arrived while the bridge read the roster; a swarm that cannot run still gets nothing', async t => {
  const w = world(t, [bird('kestrel')]);
  const item = takeoverOf(w);
  // The frame that planned the offer is no longer the newest by the time the roster is read: on a busy machine
  // (one event every 2.4 s on 2026-12-06 22:12Z) that is every frame.
  w.state.transport = () => { w.state.frameCurrent = false; };
  await w.tick();
  assert.deepEqual(w.state.sent.map(m => m.target), ['bain-kestrel']);
  assert.equal(item().state, 'claimed');
  // The item was closed while the roster was read: nothing is sent.
  const closed = world(t, [bird('kestrel')]);
  const done = takeoverOf(closed);
  closed.state.transport = () => { closed.state.frameCurrent = false; closed.store.mutate(all => { Object.assign(all.find(row => row.takeover), { state: 'done' }); return all; }); };
  await closed.tick();
  assert.deepEqual([closed.state.sent.length, done().state], [0, 'done']);
  // ibis #36713 (3): the request was given to another bird while the roster was read: this bird gets nothing.
  const moved = world(t, [bird('kestrel'), bird('milo')]);
  const other = takeoverOf(moved);
  moved.state.transport = () => { moved.store.mutate(all => { Object.assign(all.find(row => row.takeover), { assignedTo: 'milo' }); return all; }); };
  await moved.tick();
  assert.deepEqual([moved.state.sent.length, other().assignedTo], [0, 'milo']);
  // A stopped or paused swarm.
  const stopped = world(t, [bird('kestrel')]);
  const held = takeoverOf(stopped);
  stopped.state.transport = () => { stopped.state.canRun = false; };
  await stopped.tick();
  assert.deepEqual([stopped.state.sent.length, held().state, held().ask || null], [0, 'open', null], 'stopped while the roster was read: refused, and open again');
  // ibis #37326: that refusal is about the swarm, not the bird. Paused during the read four times running, then it
  // runs: the bird is not written down, nothing is counted against it, and it gets the offer.
  for (let pass = 0; pass < ASK_UNSENT_LIMIT + 1; pass++) { stopped.state.canRun = true; await stopped.tick(); }
  assert.deepEqual([held().asked || [], held().unsent || null, held().excluded], [[], null, []]);
  stopped.state.canRun = true;
  stopped.state.transport = null;
  await stopped.tick();
  assert.deepEqual([stopped.state.sent.map(m => m.target), held().assignedTo], [['bain-kestrel'], 'kestrel']);
});

test('R14 item 5: a takeover that reached nobody in a minute: the lead is told once, why, and what to run', async t => {
  const w = world(t, [bird('kestrel'), bird('milo', 'active')]);
  const item = takeoverOf(w);
  w.state.transport = () => { throw new Error('hcom list --json failed: invalid JSON'); };
  await w.tick();
  assert.deepEqual(claimOverdueOffers(w.store, w.entry, { now: w.state.now + OFFER_OVERDUE_MS - 1000 }), [], 'not before a minute');
  w.wait(OFFER_OVERDUE_MS);
  await w.tick();
  const overdue = claimOverdueOffers(w.store, w.entry, { now: w.state.now });
  assert.deepEqual(overdue.map(row => row.id), [item().id]);
  assert.equal(overdueOfferNotice(overdue[0], { now: w.state.now }), [
    'No offer delivered: the takeover of "Build the deck" (was @demo\'s) has reached no bird in 1 minute.',
    'Starling could not send it: hcom list --json failed: invalid JSON. It keeps trying, one bird at a time.',
    `If it cannot wait, give it to a bird yourself: ./starling dispatch @<bird> --thread deck-build -- "<the assignment>", or start one: ./starling spawn <claude|antigravity> --swarm bain. Then close this request: ./starling work done ${item().id} --swarm bain --as lead`,
  ].join('\n'));
  assert.deepEqual(claimOverdueOffers(w.store, w.entry, { now: w.state.now + 10 * MIN }), [], 'once');
  assert.equal(OFFER_OVERDUE_MS, 60_000);

  // Nobody can take it and the lead cannot be asked: the reasons, bird by bird.
  const none = world(t, [bird('volt', 'listening', { capacity: { state: 'exhausted', resetsAt: '2026-12-10T08:28:00.000Z' } })], { lead: bird('lead', 'inactive'), providers: { volt: 'codex' } });
  const stuck = takeoverOf(none);
  await none.tick();
  none.wait(OFFER_OVERDUE_MS);
  await none.tick();
  const [late] = claimOverdueOffers(none.store, none.entry, { now: none.state.now });
  assert.equal(late.id, stuck().id);
  assert.match(overdueOfferNotice(late, { now: none.state.now }), /\nNobody in the swarm can take it: @volt out of Codex capacity until [^\n]+\.\n/);

  // An offer that was delivered in time is not overdue, whatever happens to it later; nor is a request that is done.
  const fine = world(t, [bird('kestrel')]);
  const ok = takeoverOf(fine);
  await fine.tick();
  // ibis #36713 (4): with its first bird, 61 seconds after it was opened: a bird has it now, nobody is in the history yet.
  assert.deepEqual([ok().state, ok().asked || [], claimOverdueOffers(fine.store, fine.entry, { now: fine.state.now + OFFER_OVERDUE_MS + 1000 })], ['claimed', [], []]);
  fine.wait(10 * MIN);
  await fine.tick();
  // Passed on after its bird stayed silent: it was offered, to a bird that is in the history.
  assert.deepEqual([ok().ask.handle, ok().asked.map(past => past.outcome), claimOverdueOffers(fine.store, fine.entry, { now: fine.state.now })], ['lead', ['silent'], []]);
  // Open, with a bird in its history and nobody left to ask (no lead): it was offered; the Rider card says the rest.
  const lone = world(t, [bird('kestrel')], { lead: null });
  const once = takeoverOf(lone);
  await lone.tick();
  lone.wait(ASK_FREE_WINDOW_MS);
  await lone.tick();
  assert.deepEqual([once().state, once().ask || null, once().asked.map(past => past.outcome), claimOverdueOffers(lone.store, lone.entry, { now: lone.state.now })], ['open', null, ['silent'], []]);
  // Never offered, and closed meanwhile (the stuck bird moved again): nothing to tell.
  const closed = world(t, [bird('kestrel')]);
  const gone = takeoverOf(closed);
  closed.store.mutate(all => { Object.assign(all.find(row => row.takeover), { state: 'done' }); return all; });
  assert.deepEqual([gone().state, gone().asked || [], claimOverdueOffers(closed.store, closed.entry, { now: closed.state.now + 10 * MIN })], ['done', [], []]);
});

test('R14 item 5: the lead, asked last for a takeover, is given the commands', async t => {
  const item = { ...createRequest({ swarm: SWARM, startedAt: STARTED, requestedBy: 'demo', thread: 'deck-build', body: 'Take over from @demo: Build the deck' }), takeover: { card: 'Build the deck', cardId: 'c1' } };
  assert.match(askMessage(item, { mode: 'lead', handle: 'lead' }),
    /\nNo bird could take this, so it comes to you\. Do it, put a subagent on it, give it to a bird by name \(\.\/starling dispatch @<bird> --thread deck-build -- "<the assignment>"\) or start a bird for it \(\.\/starling spawn <claude\|antigravity> --swarm bain\)\. Done means the card is being worked on again\.\n/);
});

test('R14 item 5: the bridge\'s send to a worker: a roster that cannot be read is a refusal (nothing was sent), never an error the scheduler has to wait out', async () => {
  const sent = [];
  const worker = { handle: 'kestrel', target: 'bain-kestrel', provider: 'claude', sessionId: 'kestrel-session' };
  const row = { name: 'bain-kestrel', session_id: 'kestrel-session', status: 'listening', unread_count: 0 };
  const message = { worker, target: 'bain-kestrel', body: 'x', canDispatch: () => true };
  const make = getRoster => createWorkDispatch({ getRoster, loadNativeSessions: () => ({}), send: async m => { sent.push(m.target); return { event_id: 7, delivered_to: [m.target] }; } });
  // 2026-12-06 22:14:24Z, takeover dcfa82e2: the error as the bridge raised it.
  const broken = make(async () => { throw new Error('hcom list --json failed: invalid JSON'); });
  assert.deepEqual(await broken(message), { rejected: true, transient: true, error: 'Roster could not be read before dispatch: hcom list --json failed: invalid JSON' });
  assert.deepEqual(sent, []);
  // The other ways out, as before the move from bridge/live-starling-server.mjs.
  const good = make(async () => [row]);
  assert.deepEqual(await good(message), { event_id: 7, delivered_to: ['bain-kestrel'] });
  assert.deepEqual(await good({ ...message, canDispatch: () => false }), { rejected: true, error: 'Swarm changed before dispatch' });
  assert.deepEqual(await make(async () => [{ ...row, status: 'active' }])(message), { rejected: true, error: 'Worker became busy or changed sessions before dispatch' });
  assert.deepEqual(await make(async () => [{ ...row, status: 'active' }])({ ...message, kind: 'ask' }), { event_id: 7, delivered_to: ['bain-kestrel'] }, 'a busy bird is asked for a subagent while it works');
  assert.deepEqual(await make(async () => [{ ...row, unread_count: 2 }])(message), { rejected: true, error: 'Worker became busy or changed sessions before dispatch' });
  assert.deepEqual(await make(async () => [{ ...row, status: 'blocked' }])({ ...message, kind: 'handoff' }), { event_id: 7, delivered_to: ['bain-kestrel'] });
  assert.deepEqual(await make(async () => [{ ...row, session_id: 'other' }])(message), { rejected: true, error: 'Worker became busy or changed sessions before dispatch' });
  assert.deepEqual(await good({ target: 'lead', kind: 'ask', body: 'x', canDispatch: () => true }), { event_id: 7, delivered_to: ['lead'] }, 'the lead is no managed worker');
  assert.deepEqual(await good({ target: 'lead', body: 'x', canDispatch: () => true }), { rejected: true, error: 'No worker to dispatch to' });
  const native = { ...worker, provider: 'antigravity', target: 'falcon', sessionId: 'conv-1' };
  const agy = sessions => createWorkDispatch({ getRoster: async () => { throw new Error('not read for a native bird'); }, loadNativeSessions: () => sessions, send: async () => ({ event_id: 8, delivered_to: ['falcon'] }) });
  assert.deepEqual(await agy({ falcon: { conversationId: 'conv-1', relayIncoming: true } })({ ...message, worker: native, target: 'falcon' }), { event_id: 8, delivered_to: ['falcon'] });
  assert.deepEqual(await agy({ falcon: { conversationId: 'conv-2', relayIncoming: true } })({ ...message, worker: native, target: 'falcon' }), { rejected: true, error: 'Native worker binding changed before dispatch' });
});

// ibis #36713, "different from main": with no limit, a bird whose sends keep failing was tried for ever and nobody
// else was asked; with the lead as the last rung the request never became a Rider card.
test('R14 item 5: a bird the bridge refuses to send to three times running is passed over as "could not be reached"; then the next bird, the lead, the rider', async t => {
  const w = world(t, [bird('kestrel'), bird('milo', 'active')]);
  const item = takeoverOf(w);
  // The frame shows the bird as free and the roster does not (it has an unread message, or another session): every pass.
  const busy = { rejected: true, error: 'Worker became busy or changed sessions before dispatch' };
  w.state.transport = message => (message.target === 'bain-kestrel' ? busy : null);
  for (let attempt = 1; attempt < ASK_UNSENT_LIMIT; attempt++) {
    await w.tick();
    assert.deepEqual([item().state, item().unsent, item().asked || []], ['open', { handle: 'kestrel', count: attempt }, []], `refusal ${attempt}: kestrel is tried again`);
  }
  await w.tick();
  assert.deepEqual([item().state, item().asked.map(past => [past.handle, past.outcome]), item().excluded.includes('kestrel'), item().unsent || null],
    ['open', [['kestrel', 'unsent']], true, null]);
  await w.tick();
  assert.deepEqual(w.state.sent.map(m => [m.target, m.kind]), [['bain-milo', 'ask']], 'the busy bird is asked for a subagent');
  assert.equal(ASK_UNSENT_LIMIT, 3);
  // Two refusals and then a delivery: nothing is held against the bird.
  const twice = world(t, [bird('kestrel')]);
  const fine = takeoverOf(twice);
  let refusals = 2;
  twice.state.transport = () => (refusals-- > 0 ? busy : null);
  for (let pass = 0; pass < 3; pass++) await twice.tick();
  assert.deepEqual([fine().state, fine().assignedTo, fine().unsent || null, fine().asked || []], ['claimed', 'kestrel', null, []]);

  // ibis #37326: the count is one bird's. Two refusals for @finch, which then starts a turn of its own; the
  // next bird's first refusal is its first, not the third.
  const pair = world(t, [bird('kestrel'), bird('finch')]);
  const shared = takeoverOf(pair);
  pair.state.transport = () => busy;
  await pair.tick();
  await pair.tick();
  assert.deepEqual(shared().unsent, { handle: 'finch', count: 2 });
  pair.set('finch', { state: 'active' });
  await pair.tick();
  assert.deepEqual([shared().unsent, shared().asked || [], shared().excluded], [{ handle: 'kestrel', count: 1 }, [], []]);

  // The lead is the last rung. Refused three times: a Rider card that says so, not a retry for ever.
  const alone = world(t, []);
  const last = takeoverOf(alone);
  alone.state.transport = () => ({ rejected: true, error: 'No worker to dispatch to' });
  for (let attempt = 0; attempt <= ASK_UNSENT_LIMIT; attempt++) await alone.tick();
  assert.deepEqual([last().asked.map(past => [past.handle, past.outcome]), last().nobody.reasons], [[['lead', 'unsent']], [{ handle: 'lead', why: 'could not be reached' }]]);
  assert.match(alone.cards().find(card => card.workType === 'human').what, /^Nobody in the swarm can take "Build the deck" \(was @demo's\): @lead could not be reached\.$/);
  // Not confirmed (hcom took it and names no recipient): a Rider card after the lead's window, as before this change.
  const unsure = world(t, []);
  const maybe = takeoverOf(unsure);
  unsure.state.transport = () => ({ event_id: 9, delivered_to: [] });
  await unsure.tick();
  unsure.wait(ASK_BUSY_WINDOW_MS);
  await unsure.tick();
  assert.deepEqual([maybe().asked.map(past => [past.handle, past.outcome]), maybe().nobody.reasons], [[['lead', 'unconfirmed']], [{ handle: 'lead', why: 'may not have been reached' }]]);

  // A roster that cannot be read says nothing about the bird: ten refusals, and the bird is asked as soon as it works.
  const outage = world(t, [bird('kestrel'), bird('milo', 'active')]);
  const waits = takeoverOf(outage);
  outage.state.transport = () => ({ rejected: true, transient: true, error: 'Roster could not be read before dispatch: hcom list --json failed: timed out' });
  for (let pass = 0; pass < 10; pass++) { await outage.tick(); outage.wait(5000); }
  assert.deepEqual([waits().asked || [], waits().unsent || null, waits().excluded], [[], null, []]);
  outage.state.transport = null;
  await outage.tick();
  assert.deepEqual(outage.state.sent.map(m => m.target), ['bain-kestrel']);
});

// ibis #36713 (1) and (2): the two bridge lines that make the above live, through the real orchestration.
test('R14 item 5: in the bridge: a ladder offer goes out although a newer frame arrived during the send, and the lead is told about a request that reached nobody', async t => {
  const runtimeDir = mkdtempSync(join(tmpdir(), 'starling-r14-bridge-'));
  t.after(() => rmSync(runtimeDir, { recursive: true, force: true }));
  const swarm = 'bain';
  let current = true;
  let refuse = false;
  const sent = [];
  const notices = [];
  const orch = createOrchestration({
    runtimeDir, getNativeStatus: () => null, refresh: () => {},
    getRegistry: () => ({ swarms: { [swarm]: { lead: { handle: 'lead' } } } }),
    // What the bridge's dispatch does: read the roster (meanwhile an event arrives), then ask whether to send.
    dispatch: async message => {
      current = false;
      if (refuse) return { rejected: true, error: 'Worker became busy or changed sessions before dispatch' };
      if (!message.canDispatch()) return { rejected: true, error: 'Swarm changed before dispatch' };
      sent.push(message.target);
      return { event_id: 40 + sent.length, delivered_to: [message.target] };
    },
    notify: async message => { notices.push(message); return { event_id: 900 + notices.length, delivered_to: [message.target] }; },
    // R10: what Starling tells the lead goes through the lead's own sender (its inbox, and its conversation where switched on).
    nudgeLead: async message => { notices.push({ ...message, toLead: true }); return { event_id: 900 + notices.length, delivered_to: [message.target] }; },
  });
  const store = createWorkStore(runtimeDir);
  const open = (id, createdAt) => store.mutate(all => {
    // A plain ./starling ask from @demo: a ladder item that no other rule of the frame opens or closes.
    all.push({ ...createRequest({ swarm, startedAt: STARTED, requestedBy: 'demo', thread: `deck-${id}`, body: `The export of card ${id} fails` }), createdAt });
    return all;
  });
  const row = (handle, tool, status) => ({ tag: swarm, base_name: handle, name: `${swarm}-${handle}`, tool, session_id: `${handle}-session`, status });
  const desc = { id: swarm, events: [], roster: [row('demo', 'codex', 'active'), row('kestrel', 'claude', 'listening')] };
  const frame = () => ({ id: swarm, goal: { startedAt: STARTED }, model: { agents: [] }, stage: { stalls: [],
    agents: [{ id: `${swarm}/demo`, sessionId: 'demo-session', state: 'active', provider: 'Codex' }, { id: `${swarm}/kestrel`, sessionId: 'kestrel-session', state: 'listening', provider: 'Claude Code' },
      { id: `${swarm}/lead`, sessionId: 'lead-session', state: 'active', provider: 'Claude Code' }],
    board: [{ id: 'c-1', lane: 'doing', ownerId: `${swarm}/demo`, title: 'card 1', thread: 'deck-1' }, { id: 'c-2', lane: 'doing', ownerId: `${swarm}/demo`, title: 'card 2', thread: 'deck-2' }] } });
  const settle = () => new Promise(resolve => setTimeout(resolve, 30));

  // (2) A request opened just now: the offer is sent although the frame that planned it is no longer the newest.
  open(1, new Date().toISOString());
  orch.project([frame()], [desc], () => current);
  await settle();
  assert.deepEqual(sent, ['bain-kestrel']);
  assert.equal(notices.length, 0, 'offered in time: nothing to tell the lead');

  // (1) A second one, opened two minutes ago, that no send can deliver: the lead is told once.
  refuse = true;
  open(2, new Date(Date.now() - 2 * MIN).toISOString());
  for (let pass = 0; pass < 3; pass++) {
    current = true;
    orch.project([frame()], [desc], () => current);
    await settle();
  }
  const told = notices.filter(message => /^No offer delivered: /.test(message.body));
  assert.deepEqual(told.map(message => [message.target, message.thread, message.intent, message.toLead]), [['lead', 'deck-2', 'inform', true]]);
  assert.match(told[0].body, /^No offer delivered: the help request of @demo has reached no bird in 2 minutes\.\n/);
  assert.match(told[0].body, /--as lead$/);
});
