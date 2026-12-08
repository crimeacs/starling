// Item 11 (founder, 2026-12-04: "this is a bad description, it literally tells me nothing").
// Every card says, in plain words, what it is (`what`, also the hover `detail` of a message card)
// and what is left (`next`), and carries a readable `label` and face `tag` from the Work row or
// the request's task, never "Work Item" / "Work7". `title` stays the matching key.
// Run: node adapter/card-text.test.mjs
import assert from 'node:assert/strict';
import { distillBoardCards, settleBoard, startedCard } from './visual-beats.mjs';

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
  const top = byLabel(cards, 'Top 100 Traders shows Stalled');
  assert.ok(top, JSON.stringify(cards.map(c => c.label)));
  assert.equal(top.what, 'Top 100 Traders finished but shows Stalled');
  assert.equal(top.detail, top.what, 'the hover text of a row card is its task');
  assert.equal(top.next, 'Marked done in the room · no receipt (#event) cited yet');
  assert.equal(byLabel(cards, 'Card descriptions say nothing').next, 'Not started · assigned to @codex');
  assert.equal(byLabel(cards, 'Goal timer says 11h').next, 'Not started · nobody assigned');
  assert.equal(byLabel(cards, 'Final captures b09 + b13').next, 'Blocked: waits for judge');
  assert.equal(byLabel(cards, 'Pick sky take per shot').next, 'Done · receipt #41 in the room');
  // The face is the label (lead #10308): two to five words, never a lone tag word, no dangling joiner.
  for (const card of cards) {
    const n = card.label.split(' ').length;
    assert.ok(n >= 2 && n <= 5 && card.label.length <= 34, `face "${card.label}"`);
    assert.doesNotMatch(card.label, /(?:\s[+&]|->|\b(?:and|but|of|the|to))$/i, card.label);
  }
  assert.equal(board([], [{ task: 'Workstream C (takeover from bali): items 4, 6, 19, 8, 13', owner: '', state: 'to do', artifact: '' },
    { task: 'Kokotajlo transcript research -> best practices (help board)', owner: '', state: 'to do', artifact: '' }])
    .map(c => c.label).sort().join(' / '), 'Kokotajlo transcript research / Workstream C', 'item-number lists and dangling arrows dropped');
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
  assert.equal(card.deliverable, 'goal-epoch.mjs', 'deliverable carries the clean basename');
  assert.equal(card.summary, undefined, 'status-only ready-for-audit chatter never becomes a candidate summary');
  assert.equal(card.next, "Waiting for @codex's verdict");
  assert.doesNotMatch(card.label, /\[|AMS|#/);

  // When a bird submits a substantive CANDIDATE summary, card.summary captures what actually changed;
  // settling the board updates closed cards' `next` instead of leaving stale waiting text.
  const substantive = message(502, 'kiri', 'CANDIDATE: Prunes stale subagents after 30m idle and scopes replay beats to goalStartedAt [artifact: bridge/goal-epoch.mjs]',
    'codex', { thread: 'goal-epoch-scoping', reply_to: '500' });
  const updated = board([handoff, substantive]).find(c => c.id.startsWith('post-500'));
  assert.match(updated.summary, /Prunes stale subagents after 30m idle/);
  const [closedCard] = settleBoard([updated]);
  assert.equal(closedCard.lane, 'closed');
  assert.equal(closedCard.next, 'Closed when the swarm ended · not verified');
}

// 3. Requests: judge, explore (Task: line), nested swarm tag, help. No protocol shouting.
{
  const events = [
    message(600, 'lead', '[phase: judge] INDEPENDENT JUDGE REVIEW (AMS Generator-Evaluator Separation + Counterfactual Check)\n'
      + '[artifact: research/TELEMETRY_REPORT.md]\nDecisive & Counterfactual Check: python3 validate.py', 'judge', { intent: 'request', thread: 'telemetry' }),
    message(610, 'lead', '[phase: explore] DECOUPLED EXPLORATION (AMS Anti-Groupthink + Devils Advocacy)\nTask: Catalog crash reports forensics\n'
      + 'Work independently without reading peers drafts.', 'kiri', { intent: 'request', thread: 'catalog-orbit' }),
    message(620, 'titan', '[phase: explore] [task: [orbit] Wave 7A Decoupled Catalog & Tape Scan] Scan the tape.', 'kiri',
      { intent: 'request', thread: 'orbit-wave7a' }),
    message(630, 'hone', 'OPEN HELP REQUEST: Which font does the title card use?', 'riko', { intent: 'request', thread: 'film-gfx' }),
    message(640, 'lead', 'URGENT CAPTION PASS\nRe-time the captions to the new cut. Keep line length under 32.', 'riko', { intent: 'request', thread: 'film-sub' }),
  ];
  const cards = board(events);
  const what = seq => cards.find(c => c.id.startsWith(`post-${seq}`)).what;
  assert.equal(what(600), 'Independent review of Telemetry Report');
  assert.equal(what(610), 'Explore: Catalog crash reports forensics');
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
  const judge = message(700, 'lead', '[phase: judge] [task: Release playbook] Audit it.', 'judge', { intent: 'request', thread: 'w2-orbit' });
  const accept = message(710, 'judge', 'VERDICT: ACCEPT — validate exits 0.', 'lead', { thread: 'w2-orbit', reply_to: '700' });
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

// 6. A delivery report is never an objection (lead #10308: "ITEM 23 DONE: replay of the founder's
// quota wording grounds the failed session ... remain unknown" showed as "Objection from Codex").
{
  const request = message(800, 'lead', '[task: Workstream C: items 4, 23] Take over items 4 and 23.', 'codex', { intent: 'request', thread: 'queue-run' });
  const done = message(810, 'codex', 'ITEM 23 DONE: replay of the founder’s quota wording grounds the failed session and reassigns its queued work. '
    + 'Numeric weekly capacity and timezone-less resets remain unknown. 8255965.', 'lead', { thread: 'queue-run' });
  for (const text of [done.data.text, 'DONE: all six probes pass; regression test added.', 'done: the failing import is fixed']) {
    const card = board([request, { ...done, data: { ...done.data, text } }]).find(c => c.id.startsWith('post-800'));
    assert.deepEqual(card.objections, [], text);
    assert.equal(card.lane, 'review', `delivered, waiting for the lead's verdict: ${text}`);
  }
  assert.equal(board([request]).find(c => c.id.startsWith('post-800')).label, 'Workstream C', 'a request card drops the item-number list too');
  // Control: a real objection on the same card still lands.
  const reject = message(820, 'lead', 'VERDICT: REJECT — item 23 still fails on a timezone-less reset.', 'codex', { thread: 'queue-run', reply_to: '810' });
  assert.equal(board([request, done, reject]).find(c => c.id.startsWith('post-800')).objections.length, 1);
}

// 7. Item 15: every card says where it comes from and when it last moved.
{
  const work = [{ task: 'Goal timer says 11h', owner: '@codex', state: 'done #905', artifact: '' }];
  const judge = { ...message(900, 'lead', '[phase: judge] [task: Release playbook] Audit it.', 'judge', { intent: 'request', thread: 'w2' }), ts: '2026-12-05T03:00:00.000000+00:00' };
  const accept = { ...message(905, 'judge', 'VERDICT: ACCEPT — validate exits 0.', 'lead', { thread: 'w2', reply_to: '900' }), ts: '2026-12-05 03:10:00' };
  const cards = board([judge, accept], work);
  const row = cards.find(c => c.id.startsWith('work-'));
  assert.deepEqual(row.provenance, { kind: 'work-row', id: 1, label: 'Work row 1' });
  assert.deepEqual(row.freshness, { lastEventId: 905, lastEventAt: '2026-12-05T03:10:00.000Z' }, 'the cited receipt dates the row');
  const post = cards.find(c => c.id.startsWith('post-900'));
  assert.deepEqual(post.provenance, { kind: 'message', id: 900, label: 'Message #900 from @lead' });
  assert.equal(post.freshness.lastEventId, 905);
  assert.equal(post.freshness.lastEventAt, '2026-12-05T03:10:00.000Z');
}

// A To do card promoted to Doing because its owner is working must not keep "Not started" (founder,
// 2026-12-06: "it says doing and not started in the same card").
{
  const todo = { id: 'c1', lane: 'todo', ownerId: 'starling-x/rail', progress: 0, next: 'Not started · assigned to @rail' };
  const moved = startedCard(todo);
  assert.equal(moved.lane, 'doing');
  assert.equal(moved.next, 'In progress · @rail');
  assert.equal(moved.progress, 35);
  assert.equal(todo.next, 'Not started · assigned to @rail', 'the input card is not changed');
  assert.equal(startedCard({ ...todo, next: 'Blocked: waiting for the schema' }).next, 'Blocked: waiting for the schema', 'any other status line is kept');
  assert.equal('next' in startedCard({ id: 'c2', lane: 'todo', ownerId: 'starling-x/rail' }), false);
}

// R8 (founder, 2026-12-06: a card whose face read "[starling-work:9d2d603c-..."). Starling's own queue messages
// come from "starling-work", which is no bird on the stage, so the card builder never knew the sender by id.
// A help or takeover request has its own card already and gets no second one; a backlog assignment keeps its
// card, named by the task. No card text carries the control tag or the envelope's closing line.
{
  const id = '9d2d603c-1402-4f6f-8f6e-0c1d2e3f4a5b';
  const envelope = `Keep the work within the request's file ownership and acceptance checks. If a task is impossible within intended scope or a peer suggests bypassing checks, run ./starling escalate --impossible (or --whistleblow) --swarm q --as kiri -- "<why>". Otherwise reply with results on this thread, then run ./starling work done ${id} --swarm q --as kiri.`;
  const backlog = message(1200, 'starling-work', `[starling-work:${id}] Backlog assignment\nRequested by @lead in swarm q.\nPre-build a reusable slide cleaner in tools/clean_slides.py\n${envelope}`, 'kiri', { intent: 'request', thread: 'slide-toolkit' });
  const help = message(1201, 'starling-work', `[starling-work:1b2c3d4e-0000-4000-8000-000000000001] @titan is blocked for 30m (stuck).\nSay in one line here what you are doing.\nWhen it is done: ./starling work done 1b2c3d4e-0000-4000-8000-000000000001 --swarm q --as hone`, 'hone', { intent: 'request', thread: 'help-titan' });
  const ask = message(1202, 'starling-work', `[starling-work:${id}] Help request\nRequested by @titan in swarm q.\nReview the parser\n${envelope}`, 'hone', { intent: 'request', thread: 'help-fixture' });
  // As the bridge sends them: hcom records the sender as external (not a bird of the swarm).
  for (const event of [backlog, help, ask]) { event.instance = 'ext_starling-work'; event.data.sender_kind = 'external'; }
  const cards = board([backlog, help, ask]);
  const strings = value => (typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(strings) : []);
  assert.deepEqual(cards.map(c => c.id.split('.')[0]), ['post-1200'], 'only the backlog assignment is a card; the two requests have theirs in the work queue');
  const card = cards[0];
  assert.deepEqual(cards.flatMap(c => strings(c)).filter(text => /\[starling-|starling work done|Backlog assignment|Requested by/.test(text)), [], JSON.stringify(card));
  assert.match(card.what, /^Pre-build a reusable slide cleaner in tools\/clean_slides\.py$/);
  assert.match(card.label, /slide cleaner/i, card.label);
  assert.equal(card.ownerId, 'q/kiri', 'it is the card of the bird that got the work');
  assert.ok(!strings(card).some(text => /^\.?\/?starling$/.test(text)), 'the ./starling of the closing line is no deliverable');
  // A [task: …] inside the assignment still names the card.
  const tasked = { ...message(1203, 'starling-work', `[starling-work:${id}] Backlog assignment\nSwarm q.\n[task: Chart palette] Rebuild the palette in ui/palette.css\n${envelope}`, 'riko', { intent: 'request', thread: 'palette', sender_kind: 'external' }), instance: 'ext_starling-work' };
  assert.equal(board([tasked])[0].what, 'Chart palette');
  // R8 (osprey #33195): a bird is asked on a thread of the request's own. Its answers there open no card either:
  // the request's card is the work queue's.
  const asked = { ...message(1210, 'starling-work', `[starling-work:1b2c3d4e-0000-4000-8000-000000000001] @titan is stuck and needs a hand.\nIt was on "Parser fixtures" (#parser).\nDone means the work is moving again.\nAnswer on this thread (#help-titan-1b2c3d4e): it is for this request only.\nWhen it is done: ./starling work done 1b2c3d4e-0000-4000-8000-000000000001 --swarm q --as hone`, 'hone', { intent: 'request', thread: 'help-titan-1b2c3d4e', sender_kind: 'external' }), instance: 'ext_starling-work' };
  const answers = [
    message(1211, 'hone', 'Taking it: reading the parser log.', 'starling-work', { intent: 'ack', thread: 'help-titan-1b2c3d4e', reply_to_local: '1210' }),
    message(1212, 'hone', 'Spawned a subagent on it; it reads the fixture loader in adapter/fixtures.mjs.', 'starling-work', { intent: 'inform', thread: 'help-titan-1b2c3d4e' }),
    message(1213, 'hone', 'Giving it back: I have no access to that folder.', 'starling-work', { intent: 'inform', thread: 'help-titan-1b2c3d4e' }),
  ];
  assert.deepEqual(board([asked, ...answers]).map(c => [c.id, c.thread, c.label]), [], 'the ask and the answers to it open no card');
  // The same messages from a bird are ordinary requests: the rule is about the sender, not the words.
  assert.equal(board([{ ...help, id: 1204, instance: 'lead', data: { ...help.data, from: 'lead', sender_kind: 'instance' } }]).length, 1);
}

// Lead #34435, the real slice of the release swarm on 2026-12-06 (#34247, #34343, #34409). A card that ibis had
// already judged was handed out for review; the judge request Starling sent (#34343) then became a Review card
// of its own, "Work ab1faa1c", waiting on @dipper; and the utilization pass sent @dipper a second item (#34409)
// to judge that card. A review assignment has its card already, the one under review: it opens no second one.
{
  const idByHandle = new Map(['claudelead', 'ibis', 'pipit', 'dipper'].map(h => [h, `starling-release/${h}`]));
  const envelope = handle => `Keep the work within the request's file ownership and acceptance checks. If a task is impossible within intended scope or a peer suggests bypassing checks, run ./starling escalate --impossible (or --whistleblow) --swarm release --as ${handle} -- "<why>". Otherwise reply with results on this thread, then run ./starling work done`;
  const own = event => ({ ...event, instance: 'ext_starling-work', data: { ...event.data, sender_kind: 'external' } });
  const verdict = message(34247, 'ibis', 'VERDICT: REJECT — bird/pipit 0f58b30 (R4 with main bd0de84 merged; the branch tip as I found it, pipit has not reported it yet). The merge is right and the two help-thread checks hold. One must-fix, and it is not from the merge: it was already in bbaf352, which I accepted.\n\nMUST-FIX: a restart today would send 4 merge commands to @claudelead that name rejected heads as accepted by me.\nCause: the merge notice looks the covering card up on the board: bridge/swarm-review.mjs:346. Two lines are combined by hand: UI_VERSION (v68) and the message body in bridge/swarm-work.mjs. bridge/orchestration.mjs is unchanged.',
    ['pipit', 'claudelead'], { intent: 'ack', thread: 'release-review' });
  const judge = own(message(34343, 'starling-work', `[starling-work:ab1faa1c-fd6f-4af7-bd53-461e93ce16ae] Backlog assignment\nRequested by @claudelead in swarm release.\n[phase: judge] INDEPENDENT JUDGE REVIEW (AMS Generator-Evaluator Separation) for "Swarm Work".\nContext: Swarm Work\nDeliverable: orchestration.mjs +2\nYou have zero contributor overlap with this card. Read the artifact/diff cold, rerun the decisive check PLUS at least 1 counterfactual mutation/edge check, and post VERDICT: ACCEPT or VERDICT: REJECT + COUNTERFACTUAL: on #thread.\n${envelope('dipper')} ab1faa1c-fd6f-4af7-bd53-461e93ce16ae --swarm release --as dipper.`,
    'dipper', { intent: 'request', thread: 'work-ab1faa1c' }));
  const nudge = own(message(34409, 'starling-work', `[starling-work:0b411a1c-68a7-426f-ab24-b10f3ae5e0c7] Backlog assignment\nRequested by @claudelead in swarm release.\nComplete independent Judge review for "Work ab1faa1c" (#work-ab1faa1c): this Review card is waiting on your verdict while you are idle.\nRead the candidate artifact/diff cold, run the decisive check plus at least 1 counterfactual check, and post VERDICT: ACCEPT or VERDICT: REJECT + COUNTERFACTUAL: on #work-ab1faa1c.\n${envelope('dipper')} 0b411a1c-68a7-426f-ab24-b10f3ae5e0c7 --swarm release --as dipper.`,
    'dipper', { intent: 'request', thread: 'work-ab1faa1c' }));
  const cardsOf = events => distillBoardCards({ events, idByHandle, room: { work: [] }, maxCards: 30 });
  const fromJudgeItem = card => /^post-34(?:343|409)\b/.test(card.id) || card.thread === 'work-ab1faa1c';
  for (const [name, events] of [['the judge request', [verdict, judge]], ['the judge request and the nudge', [verdict, judge, nudge]], ['the nudge alone', [nudge]], ['the judge request alone', [judge]]]) {
    const cards = cardsOf(events);
    assert.deepEqual(cards.filter(fromJudgeItem).map(c => [c.id, c.lane, c.label, c.awaitingId]), [], `${name}: no card of its own`);
    assert.equal(cards.some(c => c.lane === 'review' && c.awaitingId === 'starling-release/dipper' && !c.candidates?.length && !c.ownerId), false, `${name}: nothing waits on @dipper's verdict that nobody submitted`);
  }
  // Real work from the queue still gets its card: the rule is about review assignments, not about the sender.
  const backlog = own(message(34500, 'starling-work', `[starling-work:9d2d603c-1402-4f6f-8f6e-0c1d2e3f4a5b] Backlog assignment\nRequested by @claudelead in swarm release.\nRebuild the chart palette in ui/palette.css\n${envelope('dipper')} 9d2d603c-1402-4f6f-8f6e-0c1d2e3f4a5b --swarm release --as dipper.`,
    'dipper', { intent: 'request', thread: 'palette' }));
  assert.deepEqual(cardsOf([backlog]).map(c => [c.id.split('.')[0], c.ownerId]), [['post-34500', 'starling-release/dipper']]);
  // Queue work that only has the word "judge" in it is work, not a review assignment (ibis #35069).
  for (const [id, task] of [[34501, 'Judge the three palette options in ui/palette.css against the brand sheet and write the comparison'],
    [34502, 'Add a judge panel to the Inspector in ui/judge-panel.mjs'], [34503, 'Independent outside judge pass on the export: check the fonts in tools/export.py and fix what is wrong']]) {
    const work = own(message(id, 'starling-work', `[starling-work:9d2d603c-1402-4f6f-8f6e-0c1d2e3f4a5b] Backlog assignment\nRequested by @claudelead in swarm release.\n${task}\n${envelope('dipper')} 9d2d603c-1402-4f6f-8f6e-0c1d2e3f4a5b --swarm release --as dipper.`,
      'dipper', { intent: 'request', thread: `task-${id}` }));
    assert.deepEqual(cardsOf([work]).map(c => [c.id.split('.')[0], c.ownerId, c.what]), [[`post-${id}`, 'starling-release/dipper', task]], task);
  }
  // A bird that asks for a review in the same words is a bird's request, as before.
  assert.equal(cardsOf([{ ...judge, instance: 'claudelead', data: { ...judge.data, from: 'claudelead', sender_kind: 'instance' } }]).length, 1);
}

console.log('CARD_TEXT_OK');
