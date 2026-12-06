// R12 (kite #36087): a bird's reply to the lead's request that hands nothing in ("item 9 goes in a second
// commit; I hand in items 1-8 first") put the card in Review, and the utilization pass filed a judge item
// for it 51 seconds later: "there is nothing to judge". The card of such a reply waits for the lead to read
// it. An outside judge is sent only for something handed in.
// Run: node bridge/report-not-judged.test.mjs
import assert from 'node:assert/strict';
import { distillBoardCards } from '../adapter/visual-beats.mjs';
import { reconcileBoardUtilization } from './swarm-work.mjs';

const now = Date.parse('2026-12-06T22:30:00.000Z');
const handles = ['claudelead', 'wren', 'kite'];
const idByHandle = new Map(handles.map(handle => [handle, `starling-release/${handle}`]));
const agent = (handle, extra = {}) => ({ id: idByHandle.get(handle), sessionId: `${handle}-s1`, provider: 'Claude Code', state: 'listening',
  capacity: { state: 'available', weeklyRemainingPct: 70 }, ...extra });
const agents = [agent('claudelead', { isLead: true }), agent('wren'), agent('kite')];
const workers = ['wren', 'kite'].map(handle => ({ handle, target: handle, provider: 'claude', sessionId: `${handle}-s1`, state: 'listening', agent: agents.find(a => a.id === idByHandle.get(handle)) }));
const say = (id, from, to, intent, text, replyTo = 0) => ({ id, type: 'message', instance: from, ts: '2026-12-06T22:16:00.000000+00:00',
  data: { from, delivered_to: to, mentions: to, scope: 'mentions', sender_kind: 'instance', intent, text, thread: 'release-live',
    ...(replyTo ? { reply_to: String(replyTo), reply_to_local: replyTo } : {}) } });

// The real texts: the lead's request #35973 and the builder's reply #36022.
const request = say(35973, 'claudelead', ['wren'], 'request', '[task: R12 item 9: a starting swarm is not idle] [artifact: work/release/briefs/R12-live-swarm-looks-live.md] Third founder report on the same theme: read item 9 at the end of the R12 brief (main ef81113). If it would delay your hand-in of items 1-8 by more than half an hour, hand in 1-8 first and do 9 as a second commit; say which.\nAssignment template: /Users/anovosel/Documents/starling/templates/ASSIGNMENT.md');
const reply = 'wren: item 9 goes in a second commit; I hand in items 1-8 plus your #35757 addition first. Where that stands: 14 rules pass on the scrubbed slice (rule 14 is the announcement and the decline, with the real texts of #35634, #35665 and #35752). The replay of the real mmofstrat journal at 21:17:27Z showed two faults the slice had hidden, both now in the slice with a failing rule first: the progress report #33694 landed on a four-hour-old request card (#28183), and the lead fix order #23871 opened no card. Left before the sha: renders, the title rule on all swarms, the restart simulation.';

function judgeItems(events) {
  const board = distillBoardCards({ room: null, agents, events, idByHandle, leadId: idByHandle.get('claudelead'), maxCards: 10 })
    .map(card => ({ ...card, freshness: { lastEventAt: new Date(now - 10 * 60000).toISOString(), live: false } }));
  let items = [];
  const store = { load: () => items, mutate(fn) { const out = fn(items); if (Array.isArray(out)) items = out; return out; } };
  const entry = { id: 'release', goal: { startedAt: '2026-12-06T16:00:00.000Z' }, model: { room: { openRequests: [] } }, stage: { agents, board } };
  reconcileBoardUtilization(store, entry, store.load(), { workers, lead: 'claudelead', now });
  return { board, review: items.filter(item => item.autoWork?.kind === 'review') };
}

{
  const { board, review } = judgeItems([request, say(36022, 'wren', ['claudelead'], 'ack', reply, 35973)]);
  assert.equal(board.length, 1, 'one card: the request');
  assert.equal(board[0].ownerId, idByHandle.get('wren'), 'held by the bird the request went to');
  assert.equal(board[0].next, 'Reported · waiting for @claudelead', `the reply is with the lead: ${board[0].lane} "${board[0].next}"`);
  assert.deepEqual(review, [], `no judge item for a reply that hands nothing in: ${JSON.stringify(review.map(item => item.body?.split('\n')[0]))}`);
}

// Counterfactual: the same request answered by a hand-in is judged from outside, as before.
{
  const { board, review } = judgeItems([request, say(36022, 'wren', ['claudelead'], 'inform',
    'HANDOFF: item 9 is on bird/wren at 1a2b3c4 (adapter/live-state.mjs); the rule fails on main and passes here.', 35973)]);
  assert.equal(board[0].lane, 'review');
  assert.equal(review.length, 1, 'a hand-in that waits on the lead gets an outside judge');
  assert.notEqual(review[0].assignedTo, 'wren');
}
console.log('REPORT_NOT_JUDGED_OK');
