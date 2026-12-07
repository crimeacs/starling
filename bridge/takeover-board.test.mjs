// R14 item 3 (founder, 2026-12-06 22:13Z, bainbio board): the card "Dissect Bio Slide template" sat in Doing
// under @volu, a Codex bird that was out of capacity, with a second card "Takeover · @volu" beside it.
// A bird that is out of capacity holds no Doing card: its card waits in To do for a free bird, says so, and
// shows the new owner once a bird has taken it. One card, not two.
// Run: node --test bridge/takeover-board.test.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createOrchestration } from './orchestration.mjs';
import { createWorkStore, journalBoard, takeoverBoard } from './swarm-work.mjs';

const MIN = 60 * 1000;
const STARTED = '2026-12-06T00:00:00Z';
const SWARM = 'bain';
const codexLine = (timestamp, payload) => JSON.stringify({ timestamp, type: 'event_msg', payload });
const codexTurn = (timestamp, error) => [
  codexLine(timestamp, { type: 'task_started', turn_id: 't' }),
  codexLine(timestamp, { type: 'task_complete', turn_id: 't', last_agent_message: error ? null : 'Done.', ...(error ? { error } : {}) }),
];
const retryStamp = date => date.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
  .replace(/^(\w{3} \d+),/, (_, day) => `${day}th,`).replace(/, (\d+:)/, ' $1');
const limitError = reset => ({ codex_error_info: 'usage_limit_exceeded',
  message: `You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at ${retryStamp(reset)}.` });

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'starling-r14-board-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const agent = (handle, state, provider = 'Claude Code') => ({ id: `${SWARM}/${handle}`, sessionId: `${handle}-session`, state, provider });
const row = (handle, tool, status, transcript_path = null) => ({ tag: SWARM, base_name: handle, name: `${SWARM}-${handle}`, tool, session_id: `${handle}-session`, status, transcript_path });
const CARD = { id: 'post-35902', lane: 'doing', ownerId: `${SWARM}/volu`, title: 'Dissect the slide template', label: 'Dissect the slide template', thread: 'pptx-dissect',
  freshness: { lastEventId: 35902, lastEventAt: '2026-12-06T22:11:36Z', live: true } };
const OTHER = { id: 'post-35800', lane: 'doing', ownerId: `${SWARM}/milo`, title: 'Mine the sessions', thread: 'session-mining' };

/** The founder's swarm: @volu (Codex) out of capacity on its card, @kestrel (Claude) free, @milo (Claude) working. */
function swarm(t, { others = [['kestrel', 'listening'], ['milo', 'active']], lead = 'lead' } = {}) {
  const runtimeDir = scratch(t);
  const path = join(runtimeDir, 'volu.jsonl');
  const limited = () => writeFileSync(path, `${codexTurn(new Date(Date.now() - 2 * MIN).toISOString(), limitError(new Date(Date.now() + 4 * 86400_000))).join('\n')}\n`);
  limited();
  const sent = [];
  const events = [];
  let nextId = 36000;
  const orch = createOrchestration({
    runtimeDir, getNativeStatus: () => null, refresh: () => {},
    getRegistry: () => ({ swarms: lead ? { [SWARM]: { lead: { handle: lead } } } : {} }),
    dispatch: async message => { const id = nextId++; sent.push({ id, ...message }); return { event_id: id, delivered_to: [message.target] }; },
    notify: async message => ({ event_id: nextId++, delivered_to: [message.target] }),
  });
  const desc = () => ({ id: SWARM, events, roster: [row('volu', 'codex', 'active', path), ...others.map(([handle, status]) => row(handle, 'claude', status))] });
  const api = {
    runtimeDir, sent, events, store: createWorkStore(runtimeDir),
    /** One bridge frame, built new as the bridge builds it, then a moment for what the frame queued. */
    async frame(entry = null) {
      entry ||= { id: SWARM, goal: { startedAt: STARTED }, model: { agents: [] }, stage: { stalls: [],
        agents: [agent('volu', 'active', 'Codex'), ...others.map(([handle, state]) => agent(handle, state)), ...(lead ? [agent(lead, 'active')] : [])],
        board: [{ ...CARD }, { ...OTHER }] } };
      orch.project([entry], [desc()], () => true);
      await delay(40);
      return entry;
    },
    takeover: () => api.store.load().find(item => item.takeover),
    says(handle, text) {
      const ask = api.takeover();
      events.push({ id: nextId++, type: 'message', ts: new Date().toISOString(), data: { from: `${SWARM}-${handle}`, thread: ask.askThread, text } });
    },
    /** @volu's next Codex turn ends without the error. */
    back() { writeFileSync(path, `${codexTurn(new Date().toISOString()).join('\n')}\n`); },
  };
  return api;
}
const card = (entry, id = CARD.id) => entry.stage.board.find(item => item.id === id);
const face = item => [item.lane, item.ownerId ?? null, item.awaitingId ?? null, item.next ?? null];

test('R14 item 3: the card of a bird that is out of capacity waits in To do for a free bird, then shows the bird that took it; there is one card, not two', async t => {
  const w = swarm(t);
  const first = await w.frame();
  const item = w.takeover();
  assert.equal(item.takeover.cardId, CARD.id);
  // Frame 1: nobody is asked yet. The card is not @volu's and not in Doing.
  assert.deepEqual(face(card(first)), ['todo', null, null, 'waiting for a free bird: @volu ran out of Codex capacity · looking for a bird']);
  assert.equal(card(first).badge, '?');
  assert.equal(card(first).freshness.live, false, 'no bird is working on it');
  assert.deepEqual(first.stage.board.filter(item => item.lane === 'doing' && item.ownerId === `${SWARM}/volu`), [], 'a grounded bird holds no Doing card');
  assert.equal(first.stage.board.some(row => row.id === `work-${item.id}` || /^Takeover · /.test(row.label || '')), false, 'no second card for the same work');
  assert.deepEqual(face(card(first, OTHER.id)), ['doing', `${SWARM}/milo`, null, null], 'another bird\'s card is left alone');
  assert.deepEqual(card(first).takeover, { workId: item.id, from: `${SWARM}/volu` });

  // Frame 2: the ladder asked the free Claude bird. The card waits on that bird, by name.
  const second = await w.frame();
  assert.deepEqual(w.sent.filter(message => /^help-volu-/.test(message.thread)).map(message => message.target), [`${SWARM}-kestrel`], 'the takeover was offered to the free Claude bird');
  assert.deepEqual(face(card(second)).slice(0, 3), ['todo', null, `${SWARM}/kestrel`]);
  assert.match(card(second).next, /^waiting for a free bird: @volu ran out of Codex capacity · asked @kestrel · \d+[sm]$/);
  assert.equal(card(second).askedHandle, 'kestrel');

  // Frame 3: @kestrel says it has it. The card is @kestrel's, in Doing.
  w.says('kestrel', 'On it.');
  await w.frame(); // the scheduler reads the answer after this frame is drawn, and asks for the next one
  const third = await w.frame();
  assert.deepEqual(face(card(third)), ['doing', `${SWARM}/kestrel`, null, '@kestrel took this over: @volu ran out of Codex capacity']);
  assert.equal(card(third).badge ?? null, null);
  assert.equal(third.stage.board.filter(item => item.thread === CARD.thread).length, 1, 'still one card');
  // The same frame object projected again (a bridge that kept it): the takeover is not closed because the
  // board it wrote no longer shows @volu on the card.
  const again = await w.frame(third);
  assert.deepEqual([w.takeover().state, w.store.load().filter(row => row.takeover).length, face(card(again))[1]], ['claimed', 1, `${SWARM}/kestrel`]);
});

test('R14 item 3: the same frame projected twice keeps an open takeover open; the bird that is back before anyone took it has its card again', async t => {
  // No other bird and no lead: the takeover stays open, which is the state the withdrawal rule acts on.
  const w = swarm(t, { others: [], lead: null });
  const first = await w.frame();
  assert.deepEqual(face(card(first)).slice(0, 2), ['todo', null]);
  const open = w.takeover();
  assert.equal(open.state, 'open');
  // The board this frame wrote is read again by the next pass over the same object.
  const again = await w.frame(first);
  assert.deepEqual([w.takeover().id, w.takeover().takeover.endedAt ?? null, w.store.load().filter(row => row.takeover).length], [open.id, null, 1]);
  assert.deepEqual(face(card(again)).slice(0, 2), ['todo', null]);
  assert.deepEqual(journalBoard(again.stage.board).find(item => item.id === CARD.id), { ...CARD }, 'the journal\'s card, exactly, for the rules that read it');

  // @volu's next turn ends clean: the record is dropped, the takeover is withdrawn, the card is @volu's in Doing.
  w.store.mutate(all => { Object.assign(all.find(row => row.takeover), { state: 'open', assignedTo: null }); delete all.find(row => row.takeover).ask; return all; });
  w.back();
  const back = await w.frame();
  assert.equal(w.takeover().state, 'done');
  assert.deepEqual(face(card(back)), ['doing', `${SWARM}/volu`, null, null]);
  assert.equal(card(back).takeover, undefined);
});

test('R14 item 3: nobody can take it: the card says so and the Rider card stays; a card that only waited on the grounded bird keeps its owner', async t => {
  // No other bird and no lead: the takeover ends with the rider.
  const w = swarm(t, { others: [], lead: null });
  let entry = await w.frame();
  for (let pass = 0; pass < 3 && !w.takeover().nobody; pass++) entry = await w.frame();
  assert.ok(w.takeover().nobody, 'nobody in the swarm can take it');
  entry = await w.frame();
  assert.deepEqual(face(card(entry)), ['todo', null, null, 'waiting for a free bird: @volu ran out of Codex capacity · nobody in the swarm can take it']);
  const rider = entry.stage.board.find(item => item.workType === 'human');
  assert.match(rider.title, /^Nobody can take "Dissect the slide template" \(was @volu's\)$/);

  // The pure rule, on a card owned by @milo that waits on @volu's review, and on the kinds it leaves alone.
  const board = [
    { id: 'c-review', lane: 'review', ownerId: `${SWARM}/milo`, awaitingId: `${SWARM}/volu`, title: 'Deck v2', thread: 'deck' },
    { id: 'work-t1', workType: 'help', lane: 'todo', ownerId: null, awaitingId: `${SWARM}/kestrel`, askedHandle: 'kestrel', next: 'asked @kestrel · 1m', label: 'Takeover · @volu', thread: 'deck' },
    { id: 'c-prompt', lane: 'doing', ownerId: `${SWARM}/wren`, title: 'Export', thread: 'export' },
    { id: 'work-t2', workType: 'help', lane: 'todo', ownerId: null, next: 'looking for a bird', label: 'Takeover · @wren', thread: 'export' },
    // @volu no longer holds this one (the journal gave it to @milo since): its takeover is about to be withdrawn.
    { id: 'c-moved-on', lane: 'doing', ownerId: `${SWARM}/milo`, title: 'Notes', thread: 'notes' },
    { id: 'work-t3', workType: 'help', lane: 'todo', ownerId: null, next: 'looking for a bird', label: 'Takeover · @volu', thread: 'notes' },
  ];
  const takeover = (id, cardId, handle, extra = {}) => ({ id, state: 'open', takeover: { agentId: `${SWARM}/${handle}`, handle, provider: 'codex', cardId, ...extra } });
  const out = takeoverBoard(board, [takeover('t1', 'c-review', 'volu'), takeover('t2', 'c-prompt', 'wren', { cause: 'approval', reason: 'Bash' }), takeover('t3', 'c-moved-on', 'volu')]);
  assert.deepEqual(out.map(item => item.id), ['c-review', 'c-prompt', 'work-t2', 'c-moved-on', 'work-t3'], 'the capacity takeover\'s own card is left out; a takeover for another cause keeps its card');
  assert.deepEqual([out[3], out[4]], [board[4], board[5]], 'a card the grounded bird does not hold is not touched');
  assert.deepEqual(face(out[0]), ['review', `${SWARM}/milo`, `${SWARM}/kestrel`, 'waiting for a free bird: @volu ran out of Codex capacity · asked @kestrel · 1m'],
    '@milo still owns it; it now waits on the bird that was asked, not on @volu');
  assert.equal(out[1], board[2], 'a card whose bird waits on a permission prompt is not this rule\'s');
  assert.equal(board[0].awaitingId, `${SWARM}/volu`, 'the board that came in is not changed');
  assert.equal(journalBoard(out), board, 'the board that came in, for every rule that decides something');
  // @volu has capacity again (same session) while @kestrel is still only asked: the card is @volu's, and both
  // cards are shown as they came in. A new session of @volu, or a @volu that left, did leave the card.
  const volu = (capacity, sessionId = 's1') => [{ id: `${SWARM}/volu`, sessionId, capacity: { state: capacity } }];
  const offered = [{ ...takeover('t1', 'c-review', 'volu', { sessionId: 's1' }) }];
  assert.equal(takeoverBoard(board, offered, { agents: volu('available') }), board, 'back before anyone said yes');
  assert.deepEqual(takeoverBoard(board, offered, { agents: volu('exhausted') })[0].awaitingId, `${SWARM}/kestrel`);
  assert.deepEqual(takeoverBoard(board, offered, { agents: volu('available', 's2') })[0].awaitingId, `${SWARM}/kestrel`, 'another session of @volu does not have the first one\'s card');
  assert.deepEqual(takeoverBoard(board, offered, { agents: [] })[0].awaitingId, `${SWARM}/kestrel`, 'a bird that left the swarm left the card');
  // Once a bird has said it has it, the card is that bird's, whatever @volu's capacity is now.
  const taken = board.map(item => item.id === 'work-t1' ? { ...item, lane: 'doing', ownerId: `${SWARM}/kestrel`, awaitingId: null, next: '@kestrel is on it' } : item);
  assert.deepEqual(face(takeoverBoard(taken, offered, { agents: volu('available') })[0]),
    ['review', `${SWARM}/milo`, `${SWARM}/kestrel`, '@kestrel took this over: @volu ran out of Codex capacity']);
  assert.equal(journalBoard(out.map(item => item))[0], board[0], 'a copy of the list still gives back the journal\'s cards');
  // Closed, ended, or with no card on the board: nothing moves.
  assert.equal(takeoverBoard(board, [{ ...takeover('t1', 'c-review', 'volu'), state: 'done' }]), board);
  assert.equal(takeoverBoard(board, [takeover('t1', 'c-gone', 'volu')]), board);
  assert.equal(takeoverBoard(board, []), board);
});

test('R14 item 3: no Doing card is drawn under a bird that is out of capacity, also when the card has no open takeover; the lead keeps its cards', () => {
  const id = handle => `${SWARM}/${handle}`;
  const out = { state: 'exhausted', resetsAt: null };
  const agents = [{ id: id('volu'), provider: 'Codex', capacity: out }, { id: id('kira'), provider: 'Antigravity', capacity: out },
    { id: id('kestrel'), provider: 'Claude Code', capacity: { state: 'available' } }, { id: id('lead'), provider: 'Codex', capacity: out }];
  const board = [
    { id: 'c-queue', lane: 'doing', ownerId: id('volu'), title: 'From the queue', thread: 'queue-1', badge: '!' },
    { id: 'c-closed', lane: 'doing', ownerId: id('volu'), title: 'Taken and finished', thread: 'deck', freshness: { lastEventId: 9, lastEventAt: STARTED, live: true } },
    { id: 'c-alone', lane: 'doing', ownerId: id('kira'), title: 'Nobody asked yet', thread: 'alone' },
    { id: 'c-review', lane: 'review', ownerId: id('volu'), title: 'Delivered, in review', thread: 'review-1' },
    { id: 'c-lead', lane: 'doing', ownerId: id('lead'), title: 'The lead\'s own', thread: 'lead-1' },
    { id: 'c-kestrel', lane: 'doing', ownerId: id('kestrel'), title: 'A working bird\'s', thread: 'k-1' },
  ];
  const here = { swarm: SWARM, startedAt: STARTED };
  const requests = [
    // The queue's item on c-queue's thread, taken back from @volu and given to @kestrel.
    { ...here, id: 'q1', type: 'backlog', state: 'claimed', thread: 'queue-1', assignedTo: 'kestrel', excluded: ['volu'] },
    // A review of the same thread, with a reviewer: not a takeover of the card.
    { ...here, id: 'r1', type: 'review', state: 'claimed', thread: 'alone', assignedTo: 'kestrel', excluded: [] },
    // Another swarm's queue item on a thread of the same name, taken back from its own @kira.
    { swarm: 'other', startedAt: STARTED, id: 'q2', type: 'backlog', state: 'claimed', thread: 'alone', assignedTo: 'kestrel', excluded: ['kira'] },
    // Two earlier takeovers of c-alone: one closed with a bird asked that never said yes, one that a bird had
    // accepted and that was then withdrawn. Neither bird has the card.
    { ...here, id: 't7', type: 'help', state: 'done', thread: 'alone', takeover: { agentId: id('kira'), handle: 'kira', provider: 'antigravity', cardId: 'c-alone' },
      ask: { handle: 'kestrel', mode: 'free', at: STARTED } },
    { ...here, id: 't8', type: 'help', state: 'done', thread: 'alone', takeover: { agentId: id('kira'), handle: 'kira', provider: 'antigravity', cardId: 'c-alone', endedAt: STARTED },
      ask: { handle: 'kestrel', mode: 'free', at: STARTED, acceptedAt: STARTED } },
    // A takeover of c-closed that @kestrel accepted and finished; the journal's card still names @volu.
    { ...here, id: 't9', type: 'help', state: 'done', thread: 'deck', takeover: { agentId: id('volu'), handle: 'volu', provider: 'codex', cardId: 'c-closed' },
      ask: { handle: 'kestrel', mode: 'free', at: STARTED, acceptedAt: STARTED } },
  ];
  const shown = takeoverBoard(board, requests, { agents, lead: 'lead', entry: { id: SWARM, goal: { startedAt: STARTED } } });
  const of = cardId => shown.find(item => item.id === cardId);
  assert.deepEqual(face(of('c-queue')), ['doing', id('kestrel'), null, '@kestrel took this over: @volu ran out of Codex capacity']);
  assert.deepEqual(face(of('c-closed')), ['doing', id('kestrel'), null, '@kestrel took this over: @volu ran out of Codex capacity']);
  assert.equal(of('c-closed').freshness.live, false);
  assert.deepEqual([...face(of('c-alone')), of('c-alone').badge], ['todo', null, null, 'waiting for a free bird: @kira ran out of Antigravity capacity', '?'],
    'a review on the same thread is not a takeover of the card, and neither is another swarm\'s item');
  assert.equal(of('c-queue').badge, undefined, 'the badge the grounded bird raised goes with it');
  for (const cardId of ['c-review', 'c-lead', 'c-kestrel']) assert.equal(of(cardId), board.find(item => item.id === cardId), `${cardId} is left as it is`);
  assert.deepEqual(shown.filter(item => item.lane === 'doing' && [id('volu'), id('kira')].includes(item.ownerId)), []);
  assert.equal(journalBoard(shown), board);
  // No bird is out of capacity: the board is the one that came in.
  assert.equal(takeoverBoard(board, requests, { agents: agents.map(item => ({ ...item, capacity: { state: 'available' } })), lead: 'lead' }), board);
});

// From the judge round on b261978 (osprey #41112): the mutant that dropped this guard survived. An ended swarm's
// board is its record. Nothing waits for a bird there, so its cards stay where the journal left them.
test('R14 item 3: the board of a swarm that has ended is not moved, by either sign of the end', async t => {
  const w = swarm(t);
  const live = await w.frame();
  assert.deepEqual([card(live).lane, card(live).ownerId ?? null, Boolean(card(live).takeover)], ['todo', null, true], 'while the swarm runs the card waits in To do');
  const grounded = CARD.ownerId.split('/')[1];
  const asEnded = extra => ({ id: SWARM, goal: { startedAt: STARTED }, model: { agents: [] }, ...(extra.entry || {}), stage: { stalls: [],
    agents: [agent(grounded, 'active', 'Codex'), ...live.stage.agents.filter(item => item.id !== CARD.ownerId).map(item => agent(item.id.split('/')[1], 'listening'))],
    board: [{ ...CARD }, { ...OTHER }], ...(extra.stage || {}) } });
  const sentBefore = w.sent.length;
  for (const [sign, extra] of [
    ['the end record', { entry: { ended: { at: '2026-12-06T23:00:00Z', reason: 'done' } } }],
    ['the lifecycle', { stage: { lifecycle: { state: 'ended' } } }],
  ]) {
    const ended = await w.frame(asEnded(extra));
    assert.deepEqual(face(card(ended)), ['doing', CARD.ownerId, null, null], `${sign}: the card is where the journal has it`);
    assert.equal(ended.stage.board.some(item => item.takeover), false, `${sign}: no card was moved`);
    assert.equal(journalBoard(ended.stage.board), ended.stage.board, `${sign}: the board is the journal's board`);
  }
  assert.equal(w.sent.length, sentBefore, 'an ended swarm is offered nothing');
  // The same swarm, running: the card is moved again.
  assert.equal(card(await w.frame(asEnded({}))).lane, 'todo');
});
