// R12 (kite #36544): the lead's task to two named birds (#36506, to lark and wren) had no single owner, so the
// board read "nobody assigned" and the utilization pass filed it to a third bird (work item 5d2b3418) 45 seconds
// later. A note the lead sent to several birds of the swarm is with those birds: the card says who, and the
// pass does not hand it to anyone else.
// Run: node bridge/group-note-not-claimed.test.mjs
import assert from 'node:assert/strict';
import { distillBoardCards } from '../adapter/visual-beats.mjs';
import { planAssignments, reconcileBoardUtilization } from './swarm-work.mjs';

const now = Date.parse('2026-12-06T23:40:00.000Z');
const handles = ['claudelead', 'lark', 'wren', 'kite'];
const idByHandle = new Map(handles.map(handle => [handle, `starling-release/${handle}`]));
const agent = (handle, extra = {}) => ({ id: idByHandle.get(handle), sessionId: `${handle}-s1`, provider: 'Claude Code', state: 'listening',
  capacity: { state: 'available', weeklyRemainingPct: 70 }, ...extra });
const agents = [agent('claudelead', { isLead: true }), agent('lark', { state: 'active' }), agent('wren', { state: 'active' }), agent('kite')];
const workers = ['lark', 'wren', 'kite'].map(handle => ({ handle, target: handle, provider: 'claude', sessionId: `${handle}-s1`,
  state: handle === 'kite' ? 'listening' : 'active', agent: agents.find(a => a.id === idByHandle.get(handle)) }));
// The real text of #36506.
const text = "[task: R10 addition: waiting for the lead is not a stall] [artifact: work/release/briefs/R10-finished-looks-finished.md] New founder report ('just saw another stale swarm'). lark: read the section added at the end of work/release/briefs/R10-finished-looks-finished.md (main 4699a28); items a and b are yours; tell me whether they go in your R10 hand-in or a second commit, and where R10 stands. wren: item c is a live case for your verdict-lands-on-the-reviewed-card change: gorse's card 'Sync deep-dive archive & companion', ACCEPT #35608 on thread work-ce99202d, candidate #35571 on work-17688f56; add it to your slice if it is not covered. [artifact-sha256: 506edcb774f6a924d22f045aa13f9a7ccc9b7d7b8834381c989571affc9c2d36]";
const note = to => ({ id: 36506, type: 'message', instance: 'claudelead', ts: '2026-12-06T23:20:00.000000+00:00',
  data: { from: 'claudelead', delivered_to: to, mentions: to, scope: 'mentions', sender_kind: 'instance', intent: 'request', text, thread: 'release-idle' } });

function pass(events, change = card => card) {
  const board = distillBoardCards({ room: null, agents, events, idByHandle, leadId: idByHandle.get('claudelead'), maxCards: 10 })
    .map(card => change({ ...card, freshness: { lastEventAt: new Date(now - 10 * 60000).toISOString(), live: false } }));
  let items = [];
  const store = { load: () => items, mutate(fn) { const out = fn(items); if (Array.isArray(out)) items = out; return out; } };
  const entry = { id: 'release', goal: { startedAt: '2026-12-06T16:00:00.000Z' }, model: { room: { openRequests: [] } }, stage: { agents, board } };
  reconcileBoardUtilization(store, entry, store.load(), { workers, lead: 'claudelead', now });
  return { board, filed: items.filter(item => item.autoWork) };
}

{
  const { board, filed } = pass([note(['lark', 'wren'])]);
  assert.equal(board.length, 1, 'one card: the note');
  const [card] = board;
  assert.deepEqual([card.lane, card.ownerId], ['todo', null], 'no single owner');
  assert.deepEqual(card.sentTo, [idByHandle.get('lark'), idByHandle.get('wren')], 'the card knows who has it');
  assert.equal(card.next, 'Sent to @lark, @wren', `not "nobody assigned": ${card.next}`);
  assert.deepEqual(filed.map(item => `${item.autoWork.kind} -> ${item.assignedTo || 'queue'}`), [], 'the pass hands it to nobody else');
}

// Counterfactual: the same card without the mark is claimed for a free bird, as any unowned To do card is.
{
  const { filed } = pass([note(['lark', 'wren'])], ({ sentTo, ...card }) => card);
  assert.deepEqual(filed.map(item => item.autoWork.kind), ['todo'], 'an unowned To do card with no named birds is still claimed');
}

// A request to one bird is that bird's card, as before.
{
  const { board, filed } = pass([note(['lark'])]);
  assert.deepEqual([board[0].ownerId, board[0].sentTo ?? null], [idByHandle.get('lark'), null]);
  assert.equal(board[0].next, 'Not started · assigned to @lark');
  assert.deepEqual(filed.filter(item => item.autoWork.kind === 'todo'), []);
}

// Orphaned To do card (stopped owner absent from stage.agents) is reclaimed — and when all remaining
// workers are active (none free), an active worker with capacity and no busy child is asked to delegate
// it to a native subagent instead of leaving it stranded in To do.
{
  const orphanCard = {
    id: 'orphan-1', lane: 'todo', ownerId: 'starling-release/stoppedbird', title: 'Orphaned Slice',
    thread: 'arch-e-hash', freshness: { lastEventAt: new Date(now - 10 * 60000).toISOString(), live: false },
  };
  const activeOnly = workers.filter(w => w.state === 'active');
  let items = [];
  const store = { load: () => items, mutate(fn) { const out = fn(items); if (Array.isArray(out)) items = out; return out; } };
  const entry = { id: 'release', goal: { startedAt: '2026-12-06T16:00:00.000Z' }, model: { room: { openRequests: [] } }, stage: { agents, board: [orphanCard] } };
  reconcileBoardUtilization(store, entry, store.load(), { workers: activeOnly, lead: 'claudelead', now });
  const filed = items.filter(item => item.autoWork?.kind === 'todo');
  assert.equal(filed.length, 1, 'orphaned To do card is queued for subagent delegation when all workers are active');
  assert.equal(filed[0].autoWork.subagent, true);
  assert.equal(filed[0].onlyWorker, 'lark');
  assert.match(filed[0].body, /native subagent/i);
  const planned = planAssignments(activeOnly, items, { board: [orphanCard] });
  assert.equal(planned.length, 1, 'planAssignments dispatches the subagent todo delegation to the active worker');
  assert.equal(planned[0].worker.handle, 'lark');

  // Stopped former member listed in outsideTo is also reclaimed (not mistaken for an active outside bird).
  const outsideStoppedCard = {
    id: 'orphan-outside-1', lane: 'todo', ownerId: null, outsideTo: ['goshawk'], title: 'Stopped Bird Slice',
    thread: 'arch-e-params', freshness: { lastEventAt: new Date(now - 10 * 60000).toISOString(), live: false },
  };
  const stopEvents = [{ id: 1, type: 'life', instance: 'goshawk', data: { action: 'stopped' } }];
  let items2 = [];
  const store2 = { load: () => items2, mutate(fn) { const out = fn(items2); if (Array.isArray(out)) items2 = out; return out; } };
  const entry2 = { id: 'release', goal: { startedAt: '2026-12-06T16:00:00.000Z' }, model: { room: { openRequests: [] } }, stage: { agents, board: [outsideStoppedCard] } };
  reconcileBoardUtilization(store2, entry2, store2.load(), { workers: activeOnly, events: stopEvents, lead: 'claudelead', now });
  assert.equal(items2.filter(item => item.autoWork?.kind === 'todo').length, 1, 'stopped former bird in outsideTo is reclaimed');
}

console.log('GROUP_NOTE_NOT_CLAIMED_OK');
