// Lead #10883 (item 15, trust): lana's request #9886 went to @guru, a bird of another swarm, but
// the queue board showed it as kazu's, "Waiting for @movu's verdict": an unrelated local exchange
// on the same thread (#9977/#10007) took over the ownerless card. A card asked of outside birds
// names them, keeps them, and is closed by a verdict that answers it.
// Run: node adapter/outside-recipients.test.mjs
import assert from 'node:assert/strict';
import { parseAmsSignal } from './ams.mjs';
import { distillBoardCards } from './visual-beats.mjs';

const ids = new Map(['claudelead', 'kazu', 'movu', 'lana'].map(h => [h, `q/${h}`]));
const m = (id, from, to, text, extra = {}) => ({ id, type: 'message', instance: from, ts: `2026-12-05T03:${String(id % 60).padStart(2, '0')}:00Z`,
  data: { from, delivered_to: to, mentions: to, text, thread: 'queue-contract', intent: 'inform', ...extra } });
const board = events => distillBoardCards({ events, idByHandle: ids, room: { work: [] }, maxCards: 30 });
const card = (cards, seq) => cards.find(c => c.id === `post-${seq}` || c.id.startsWith(`post-${seq}.`));

const ask = m(9886, 'lana', ['guru'], 'lana (git-native swarm): In bridge/multi-swarm.mjs partition an untagged row founds a new swarm. '
  + 'Ask: map roster directories through ownerCheckout() exported from git/flight.mjs. Reply yes/no.', { intent: 'request' });
const yes = m(9892, 'guru', ['lana'], "Yes. I'll map roster directories through ownerCheckout().", { intent: 'ack', reply_to: '9886' });
const stop = m(9977, 'movu', ['kazu'], 'Please notify me when Stop endpoint is integrated and where its isolated verification is.', { intent: 'request' });
const ok = m(10007, 'kazu', ['movu'], 'Confirmed. I will send the isolated Stop verification and commit once the mount is in.', { intent: 'ack', reply_to: '9977' });
const done = m(10757, 'guru', ['lana'], 'Done in 6b07bd5. bridge/multi-swarm.mjs Pass 1 and Pass 2 map roster directories.', { reply_to: '9886' });
const accept = m(10877, 'claudelead', ['guru', 'lana'], "VERDICT: ACCEPT — guru implemented the ownerCheckout mapping in 6b07bd5 "
  + "(bridge/multi-swarm.mjs maps '<X>/.worktrees/<h>' roster dirs to '<X>'); lead ran bridge/worktree-partition.test.mjs: pass.",
{ reply_to: '9886', reply_to_local: 9886 });

// 1. The card names the outside bird it waits on; it borrows no local owner or reviewer.
{
  const c = card(board([ask, yes]), 9886);
  assert.deepEqual(c.outsideTo, ['guru']);
  assert.equal(c.requestedBy, 'q/lana');
  assert.equal(c.ownerId, null);
  assert.equal(c.lane, 'todo');
  assert.equal(c.next, 'Waiting for @guru (outside this swarm)');
}

// 2. The live failure: a local request and its ack on the same thread keep their own card.
{
  const cards = board([ask, yes, stop, ok, done]);
  const c = card(cards, 9886);
  assert.equal(c.ownerId, null, 'not kazu');
  assert.equal(c.reviewerId, null, 'not movu');
  assert.equal(c.next, 'Waiting for @guru (outside this swarm)');
  const own = card(cards, 9977);
  assert.ok(own, 'movu\'s request to kazu is its own card');
  assert.equal(own.ownerId, 'q/kazu');
}

// 3. The verdict that answers the request closes it, verified by its author, who does not
//    become its implementer. Its quoted '<X>' is a literal, not an unfilled template.
{
  const c = card(board([ask, yes, stop, ok, done, accept]), 9886);
  assert.equal(c.lane, 'done');
  assert.equal(c.verifiedBy, 'q/claudelead');
  assert.equal(c.ownerId, null);
  assert.equal(c.next, 'Done · verified by @claudelead');
  // Control: an ACCEPT on the thread that does not answer this request leaves it open.
  const stray = m(10880, 'movu', ['kazu'], 'VERDICT: ACCEPT — the Stop verification passes.', { reply_to: '10007' });
  assert.equal(card(board([ask, yes, stop, ok, stray]), 9886).lane, 'todo');
  // Nor does a verdict from the requester that answers nothing: it cannot say whose work it judged,
  // and it never makes the requester the implementer.
  const unlinked = m(10890, 'lana', ['claudelead'], 'VERDICT: ACCEPT — the worktree mapping works for my swarm.');
  const left = card(board([ask, yes, unlinked]), 9886);
  assert.equal(left.lane, 'todo');
  assert.equal(left.ownerId, null);
  assert.equal(left.next, 'Waiting for @guru (outside this swarm)');
}

// 4. Control: a request to a bird of this swarm is unchanged (that bird owns it).
{
  const local = m(9886, 'lana', ['kazu'], 'Ask: map roster directories in bridge/multi-swarm.mjs. Reply yes/no.', { intent: 'request' });
  const c = card(board([local]), 9886);
  assert.equal(c.outsideTo, undefined);
  assert.equal(c.ownerId, 'q/kazu');
}

// 4b. A judge request to an outside judge waits on that judge by name.
{
  const judge = m(9526, 'claudelead', ['filmjudge'], '[phase: judge] INDEPENDENT JUDGE REVIEW\n[artifact: adapter/phantom-cards.test.mjs]\nRe-run it cold.',
    { intent: 'request', thread: 'session-end-phantom' });
  const c = card(board([judge]), 9526);
  assert.equal(c.lane, 'review');
  assert.deepEqual(c.outsideTo, ['filmjudge']);
  assert.equal(c.next, "Waiting for @filmjudge's verdict (outside this swarm)");
}

// 5. Verdict parsing: quoted or code literals with angle brackets are text; a bare "<reason>"
//    is still an unfilled template, not a verdict.
assert.equal(parseAmsSignal(accept.data.text).verdict, 'ACCEPT');
assert.equal(parseAmsSignal('VERDICT: ACCEPT — maps `<X>/.worktrees/<h>` to `<X>`.').verdict, 'ACCEPT');
assert.equal(parseAmsSignal('VERDICT: ACCEPT — <one-line reason>').verdict, null);
assert.equal(parseAmsSignal('VERDICT: REJECT — maps <X> to it.').verdict, null);

console.log('OUTSIDE_RECIPIENTS_OK');
