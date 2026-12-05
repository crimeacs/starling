// Item 11 (founder, 2026-12-04: "this is a bad description, it literally tells me nothing").
// Every card says, in plain words, what it is (`what`, also the hover `detail` of a message card)
// and what is left (`next`), and carries a readable `label` and face `tag` from the Work row or
// the request's task, never "Work Item" / "Work7". `title` stays the matching key.
// Run: node adapter/card-text.test.mjs
import assert from 'node:assert/strict';
import { distillBoardCards } from './visual-beats.mjs';

const ids = new Map(['lead', 'codex', 'judge', 'kiri', 'titan', 'hone', 'riko'].map(h => [h, `q/${h}`]));
const message = (id, from, text, to, fields = {}) => ({ id, type: 'message', instance: from,
  data: { from, text, thread: 'q', intent: 'inform', delivered_to: Array.isArray(to) ? to : [to], ...fields } });
const board = (events, work = [], maxCards = 30) => distillBoardCards({ events, idByHandle: ids, room: { work }, maxCards });
const byLabel = (cards, label) => cards.find(c => c.label === label);

// 1. Work rows: label and tag from the task, what = the task, next from the room's State.
{
  const work = [
    { task: '9: Top 100 Traders finished but shows Stalled', owner: '@codex', state: 'done', artifact: '' },
    { task: '11: card descriptions say nothing (e.g. "Round-2 goal-epoch-scoping v31")', owner: '@codex', state: 'to do', artifact: '' },
    { task: '16: goal timer says 11h; track real session time per goal', owner: '', state: 'to do', artifact: '' },
    { task: 'Final captures b09 + b13 replay', owner: '@hone', state: 'blocked: waits for judge', artifact: '' },
    { task: 'Pick best sky take per shot', owner: '@hone', state: 'done #41', artifact: '' },
  ];
  const cards = board([], work);
  const top = byLabel(cards, 'Top 100 Traders finished but shows…');
  assert.ok(top, JSON.stringify(cards.map(c => c.label)));
  assert.equal(top.what, 'Top 100 Traders finished but shows Stalled');
  assert.equal(top.detail, top.what, 'the hover text of a row card is its task');
  assert.equal(top.next, 'Marked done in the room · no receipt (#event) cited yet');
  assert.equal(byLabel(cards, 'Card descriptions say nothing').next, 'Not started · assigned to @codex');
  assert.equal(byLabel(cards, 'Goal timer says 11h').next, 'Not started · nobody assigned');
  assert.equal(byLabel(cards, 'Final captures b09 + b13 replay').next, 'Blocked: waits for judge');
  assert.equal(byLabel(cards, 'Pick best sky take per shot').next, 'Done · receipt #41 in the room');
  const tags = cards.map(c => c.tag);
  assert.equal(new Set(tags.map(t => t.toLowerCase())).size, tags.length, `tags are unique: ${tags}`);
  for (const tag of tags) assert.doesNotMatch(tag, /^(?:Work|Item|Top|And|Card|Goal)\d*$/i, `a telling face word, not "${tag}"`);
  assert.equal(top.tag, 'Traders');
  assert.equal(byLabel(cards, 'Goal timer says 11h').tag, 'Timer');
  for (const card of cards) assert.notEqual(card.label, 'Work Item');
}

// 2. The founder's card: a HANDOFF with a [task:], AMS boilerplate and an artifact tag.
{
  const handoff = message(500, 'lead', 'HANDOFF: [task: Goal Epoch Stage Scoping & Subagent Retirement (#goal-epoch-scoping)] CANDIDATE: '
    + 'Round-2 goal-epoch-scoping v31 candidate ready for outside Judge re-audit [artifact: bridge/goal-epoch.mjs]', 'codex',
  { intent: 'request', thread: 'goal-epoch-scoping' });
  const card = board([handoff]).find(c => c.id.startsWith('post-500'));
  assert.equal(card.what, 'Goal Epoch Stage Scoping & Subagent Retirement');
  assert.equal(card.detail, card.what, 'the hover text is the plain line, not the raw message');
  assert.equal(card.next, "Waiting for @codex's verdict");
  assert.doesNotMatch(card.label, /\[|AMS|#/);
}

// 3. Requests: judge, explore (Task: line), nested swarm tag, help. No protocol shouting.
{
  const events = [
    message(600, 'lead', '[phase: judge] INDEPENDENT JUDGE REVIEW (AMS Generator-Evaluator Separation + Counterfactual Check)\n'
      + '[artifact: research/ETA_10USD_REPORT.md]\nDecisive & Counterfactual Check: python3 validate.py', 'judge', { intent: 'request', thread: 'eta10' }),
    message(610, 'lead', '[phase: explore] DECOUPLED EXPLORATION (AMS Anti-Groupthink + Devils Advocacy)\nTask: Kalshi Top 100 empirical forensics\n'
      + 'Work independently without reading peers drafts.', 'kiri', { intent: 'request', thread: 'top100-kalshi' }),
    message(620, 'titan', '[phase: explore] [task: [mmof] Wave 7A Decoupled Catalog & Tape Scan] Scan the tape.', 'kiri',
      { intent: 'request', thread: 'mmof-wave7a' }),
    message(630, 'hone', 'OPEN HELP REQUEST: Which font does the title card use?', 'riko', { intent: 'request', thread: 'film-gfx' }),
    message(640, 'lead', 'URGENT CAPTION PASS\nRe-time the captions to the new cut. Keep line length under 32.', 'riko', { intent: 'request', thread: 'film-sub' }),
  ];
  const cards = board(events);
  const what = seq => cards.find(c => c.id.startsWith(`post-${seq}`)).what;
  assert.equal(what(600), 'Independent review of Eta 10USD Report');
  assert.equal(what(610), 'Explore: Kalshi Top 100 empirical forensics');
  assert.equal(what(620), 'Explore: Wave 7A Decoupled Catalog & Tape Scan');
  assert.equal(what(630), 'Help needed: Which font does the title card use?');
  assert.equal(what(640), 'Re-time the captions to the new cut', 'an unknown shouted header is skipped, then the first sentence');
  for (const card of cards) {
    assert.doesNotMatch(card.what, /INDEPENDENT JUDGE|DECOUPLED EXPLORATION|\(AMS|\[phase/, card.what);
    assert.equal(card.detail, card.what);
  }
}

// 4. Closed cards say how: verified by whom, or folded into which card.
{
  const judge = message(700, 'lead', '[phase: judge] [task: Snipers playbook] Audit it.', 'judge', { intent: 'request', thread: 'w2-kalshi' });
  const accept = message(710, 'judge', 'VERDICT: ACCEPT — validate exits 0.', 'lead', { thread: 'w2-kalshi', reply_to: '700' });
  const cards = board([judge, accept]);
  assert.equal(cards.find(c => c.id.startsWith('post-700')).next, 'Done · verified by @judge');
}

// 5. Work past the visible cap is counted, not silently hidden (lead #9768: "+13").
{
  const work = Array.from({ length: 14 }, (_, i) => ({ task: `Row task number ${i + 1} about topic${i + 1}`, owner: '', state: 'to do', artifact: '' }));
  const cards = board([], work, 10);
  assert.equal(cards.length, 10);
  assert.deepEqual(cards.hidden, { count: 4, open: 4 });
  assert.deepEqual(board([], work.slice(0, 3), 10).hidden, { count: 0, open: 0 });
}

console.log('CARD_TEXT_OK');
