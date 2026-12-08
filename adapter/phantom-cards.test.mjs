// Phantom message cards (founder report, swarmfilm 2026-12-04): each class below once
// kept a delivered swarm at 80% with To do 2 / Review 2. Run: node adapter/phantom-cards.test.mjs
import assert from 'node:assert/strict';
import { boardCompletion, distillBoardCards, distillVisualBeats, summarizeBoardProgress } from './visual-beats.mjs';
import { optionOnlyHelp } from './project-hcom.mjs';
import { parseAmsSignal } from './ams.mjs';
import { parseProjectRoom, summarizeCollaboration } from './room-brief.mjs';

const ids = new Map(['lead', 'hone', 'riko', 'judge', 'kiri', 'titan', 'sora', 'starling-work'].map(h => [h, `film/${h}`]));
function message(id, from, text, to, fields = {}) {
  return { id, type: 'message', instance: from,
    data: { from, text, thread: 'film', intent: 'inform', delivered_to: Array.isArray(to) ? to : [to], ...fields } };
}
const board = (events, work = [], extra = {}) => distillBoardCards({ events, idByHandle: ids, room: { work, ...extra }, maxCards: 20 });
const lanes = cards => cards.map(c => [c.id.replace(/\..*/, ''), c.lane]);
const open = cards => cards.filter(c => /^post-/.test(c.id) && ['todo', 'doing', 'review'].includes(c.lane));
// A replay of the JSON-published board reaches the same final lanes as the live projection.
function sameReplay(events, cards) {
  const last = distillVisualBeats(events, { idByHandle: ids, boardCards: JSON.parse(JSON.stringify(cards)) }).at(-1);
  const final = new Map(last.boardAt.map(c => [c.id, c.lane]));
  for (const c of cards) if (final.has(c.id)) assert.equal(final.get(c.id), c.lane, `replay lane of ${c.id}`);
}

// 1. A dispatch tagged with a Work row's task is that row, whatever path it names (#8588).
{
  const work = [{ task: 'Pick best sky take per shot', owner: '@hone', state: 'done #8706', artifact: 'gen/chosen.json' }];
  const events = [
    message(8588, 'lead', '[task: Pick best sky take per shot] [artifact: film/swarm-riding/gen/chosen.json] Pick the takes.', 'hone',
      { intent: 'request', thread: 'film-gfx-v3' }),
    message(8706, 'lead', 'VERDICT: ACCEPT for the sky picks.', 'hone', { thread: 'film-gfx-v3' }),
  ];
  const cards = board(events, work);
  assert.deepEqual(open(cards), [], 'no second card for the tagged row');
  assert.equal(cards.filter(c => c.lane === 'done').length, 1);
  // Control: a different task on the same thread keeps its own card.
  const other = board([...events, message(8710, 'lead', '[task: Re-grade shot 4] Grade it.', 'hone', { intent: 'request', thread: 'film-gfx-v3' })], work);
  assert.equal(open(other).length, 1, 'an untagged-row task is still open work');
}

// 1b. An agent context that only lists its Work rows is not a second card (filmjudge, 2026-12-04).
{
  const work = [{ task: 'Script cold read', owner: '@judge', state: 'done #1' }, { task: 'Outside judge: blind A/B', owner: '@judge', state: 'done #2' }];
  const agents = [{ id: 'film/judge', task: 'Script cold read · Outside judge: blind A/B', artifact: 'film/swarm-riding/out/final.mp4' }];
  const cards = distillBoardCards({ events: [], agents, idByHandle: ids, room: { work }, maxCards: 20 });
  assert.deepEqual(cards.filter(c => c.id.startsWith('agent-')), []);
  // Control: an agent working on something the table does not list keeps its card.
  const own = distillBoardCards({ events: [], agents: [{ ...agents[0], task: 'Grade the trailer' }], idByHandle: ids, room: { work }, maxCards: 20 });
  assert.equal(own.filter(c => c.id.startsWith('agent-')).length, 1);
}

// 2. An answered request merges into the Work row whose State cites the answer (#8703 -> #8841).
{
  const work = [
    { task: 'Outside judge: blind A/B', owner: '@judge', state: 'done #8841: planted 87% caught', artifact: '' },
    { task: 'Final assembly', owner: 'lead', state: 'done #8841', artifact: 'out/final.mp4' },
  ];
  const request = message(8703, 'lead', '[phase: judge] INDEPENDENT JUDGE REVIEW [artifact: review/judge-cut/] Watch both cuts.', 'judge',
    { intent: 'request', thread: 'film-cut-v2' });
  const reply = message(8710, 'judge', 'COUNTERFACTUAL: cut A, 45.07 s shows 87%.', 'lead', { thread: 'film-cut-v2', reply_to: '8703' });
  const accept = message(8841, 'judge', '[artifact: out/final.mp4] VERDICT: ACCEPT — re-verified frame by frame.', 'lead', { thread: 'film-cut-v2' });
  const events = [request, reply, accept];
  const cards = board(events, work);
  const post = cards.find(c => c.id.startsWith('post-8703'));
  assert.equal(post.lane, 'cancelled');
  assert.equal(post.retiredAs, 'merged');
  assert.equal(post.mergedInto, cards.find(c => c.title === 'Outside Judge').id, 'the row owned by the request recipient');
  assert.deepEqual(open(cards), []);
  sameReplay(events, cards);
  // Before the answer the request is open review work.
  assert.equal(open(board([request], work)).length, 1);
}

// 3. Without a row, only an independent VERDICT: ACCEPT closes a review request as Done.
{
  const request = message(9136, 'lead', '[phase: judge] INDEPENDENT JUDGE REVIEW [artifact: work/report.md] Check it.', 'judge',
    { intent: 'request', thread: 'session-end' });
  const verdict = (id, from, text, fields = {}) => message(id, from, text, 'lead', { thread: 'session-end', reply_to: '9136', ...fields });
  const accepted = board([request, verdict(9140, 'judge', 'VERDICT: ACCEPT — 12/12 verified.')]);
  const card = accepted.find(c => c.id.startsWith('post-9136'));
  assert.deepEqual([card.lane, card.badge, card.verifiedBy], ['done', '✓', 'film/judge']);
  sameReplay([request, verdict(9140, 'judge', 'VERDICT: ACCEPT — 12/12 verified.')], accepted);
  // A REJECT, an interim reply or the requester's own ACCEPT leave it open.
  assert.equal(open(board([request, verdict(9140, 'judge', 'VERDICT: REJECT — the report is missing the demo.')])).length, 1);
  assert.equal(open(board([request, verdict(9140, 'judge', 'Running ./starling verify now.')])).length, 1);
  const interim = verdict(9139, 'judge', 'Running ./starling verify now.');
  assert.equal(open(board([request, interim, message(9140, 'lead', 'VERDICT: ACCEPT — looks fine to me.', 'judge',
    { thread: 'session-end', reply_to: '9139' })])).length, 1, 'the requester cannot accept its own review request');
  // A stale ACCEPT on another thread, without a reply link, is not an answer.
  assert.equal(open(board([request, message(9140, 'judge', 'VERDICT: ACCEPT — other work.', 'lead', { thread: 'film-cut-v2' })])).length, 1);
}

// 3b. A verdict the replay placed on another card does not close this request (ams.test fixture shape).
{
  const work = [{ task: 'Roughcut Hone', owner: 'hone', state: 'In review #7987', artifact: 'review/roughcut-hone.md' }];
  const film = (id, from, text, to, fields) => message(id, from, text, to, { thread: 'film-cut', ...fields });
  const events = [
    film(7987, 'hone', 'Rough-cut review done: review/roughcut-hone.md.\nPASS: audio levels.', 'riko'),
    film(8008, 'lead', '[task: info only] FYI only, no action.', 'hone', { intent: 'request' }),
    film(8011, 'hone', 'Rough-cut review done: review/roughcut-hone.md.\nPASS: audio levels.', 'lead', { intent: 'ack', reply_to: '8008' }),
    film(8116, 'lead', 'VERDICT: ACCEPT', 'hone', { reply_to: '8011' }),
  ];
  const cards = board(events, work);
  assert.equal(cards.find(c => c.title === 'Roughcut Hone').lane, 'done');
  assert.notEqual(cards.find(c => c.id.startsWith('post-8008')).lane, 'done', 'the ACCEPT belongs to the rough-cut card');
}

// 4. A plain request is retired (not Done) once every recipient answered without delivering work.
{
  const ask = message(7820, 'lead', '[task: Founder change: no subtitles] No captions in this film.', ['hone', 'riko'], { intent: 'request', thread: 'film-build' });
  const ack = (id, from, text) => message(id, from, text, 'lead', { intent: 'ack', thread: 'film-build', reply_to: '7820' });
  const both = board([ask, ack(7825, 'hone', 'Noted; the shot list keeps the sky graphics.'), ack(7832, 'riko', 'Noted; capture framing leaves room for graphics.')]);
  const card = both.find(c => c.id.startsWith('post-7820'));
  assert.deepEqual([card.lane, card.retiredAs, card.verifiedBy], ['cancelled', 'answered', null]);
  assert.equal(summarizeBoardProgress(both).done, 0, 'a retired request verifies nothing');
  // One recipient still silent, an objection, or delivered work (a fix) keeps it open.
  assert.equal(open(board([ask, ack(7825, 'hone', 'Noted.')])).length, 1);
  assert.equal(open(board([ask, ack(7825, 'hone', 'Noted.'), ack(7832, 'riko', 'Found a regression: captions are still burned into shot 3.')])).length, 1);
  assert.equal(open(board([ask, ack(7825, 'hone', 'Noted.'), ack(7832, 'riko', 'Fixed shots.md for no subtitles.')])).length, 1,
    'delivered work waits for a verdict');
}

// 5. A help request whose body is only CLI flags is a misparse, not a card (#8090).
{
  assert.equal(optionOnlyHelp('OPEN HELP REQUEST: --help'), true);
  assert.equal(optionOnlyHelp('OPEN HELP REQUEST: --json -v'), true);
  assert.equal(optionOnlyHelp('OPEN HELP REQUEST: how do I pass --help to the bridge?'), false);
  const junk = message(8090, 'hone', 'OPEN HELP REQUEST: --help', ['riko', 'judge'], { intent: 'request', thread: '' });
  assert.deepEqual(board([junk]), []);
  assert.deepEqual(summarizeCollaboration({ events: [junk] }).openRequests, []);
  // An older room summary that still lists it cannot bring the card back.
  assert.deepEqual(board([], [], { openRequests: [{ eventId: '8090', from: 'hone', body: 'OPEN HELP REQUEST: --help', status: 'open' }] }), []);
  const real = message(8091, 'hone', 'OPEN HELP REQUEST: how do I pass --help to the bridge?', 'riko', { intent: 'request', thread: '' });
  assert.equal(board([real]).length, 1, 'a genuine question is still a card');
}

// 6. Root cause 6: a status report's zero counts are neither a finding nor verification.
{
  const report = text => distillVisualBeats([message(4303, 'lead', text, 'kiri', { thread: 'orbit-wave6' })], { idByHandle: ids }).at(-1)?.beatKind;
  assert.equal(report('Wave 6 is LIVE on orbit-staging (18 active / 0 failed).'), 'sync');
  assert.equal(report('Post-release telemetry: 0 errors, 0 HALTs, both canaries failed closed cleanly.'), 'sync');
  assert.equal(report('Full suite: 363 passed, 2 failed.'), 'finding', 'a real failure count is still a finding');
}

// 7. Completion is offered when every Work row is finished and nothing is open; never otherwise.
{
  const done = [{ task: 'Cut', state: 'done #1' }, { task: 'Old cut', state: 'superseded' }];
  assert.equal(boardCompletion({ room: { work: done }, board: [] }).complete, true);
  assert.equal(boardCompletion({ room: { work: [] }, board: [] }).complete, false, 'no Work table, no completion');
  const blocked = boardCompletion({ room: { work: [...done, { task: 'Final captures b09', state: 'blocked: waits for judge' }] } });
  assert.deepEqual([blocked.complete, blocked.unfinished], [false, ['Final captures b09']]);
  const help = { eventId: '1', body: 'OPEN HELP REQUEST: which take?', status: 'open' };
  assert.equal(boardCompletion({ room: { work: done, openRequests: [help] } }).complete, false);
  assert.equal(boardCompletion({ room: { work: done, openRequests: [{ ...help, body: 'OPEN HELP REQUEST: --help' }] } }).complete, true);
  assert.equal(boardCompletion({ room: { work: done }, board: [{ id: 'post-5', lane: 'review' }] }).complete, false);
  // An open message card past the visible cap still counts.
  const many = Array.from({ length: 4 }, (_, i) => message(100 + i, 'lead', `[task: Item ${i}] Do item ${i}.`, 'hone',
    { intent: 'request', thread: `t${i}` }));
  const capped = distillBoardCards({ events: many, idByHandle: ids, room: {}, maxCards: 2 });
  assert.ok(open(capped).length < 4, 'the cap hides some open cards');
  assert.equal(open(capped).length + capped.openBeyondCap, 4);
  const offer = boardCompletion({ room: { work: done }, board: capped });
  assert.deepEqual([offer.complete, offer.openCards], [false, 4]);
}

// 8. Markdown tables: a row without its trailing Artifact cell is still a row (GFM).
{
  const room = parseProjectRoom('## Work\n| Task | Owner | State | Artifact |\n|---|---|---|---|\n| Cut | lead | done #1 | out/a.mp4 |\n| Judge | @judge | done #2 |\n');
  assert.deepEqual(room.work.map(r => [r.task, r.state, r.artifact]), [['Cut', 'done #1', 'out/a.mp4'], ['Judge', 'done #2', '']]);
}

// 9. Class 5: an explore request or candidate that only mentions a CLI path (./starling)
// is not work on the Work row whose artifact is that file (#8083/#8139 -> "Live Bridge").
{
  const work = [{ task: 'Fix Starling: lead identity', owner: 'lead', state: 'done', artifact: 'starling, bridge/live-starling-server.mjs' }];
  const explore = message(8083, 'lead', '[phase: explore] DECOUPLED EXPLORATION. Show how ./starling dispatch and ./starling judge look on stage.', 'riko',
    { intent: 'request', thread: 'film-script-v2' });
  const candidate = message(8139, 'riko', 'CANDIDATE: Pair each ./starling command with the stage state it produces.', [],
    { intent: 'ack', thread: 'film-script-v2', reply_to: '8083' });
  const cards = board([explore, candidate], work);
  const row = cards.find(c => c.id.startsWith('work-'));
  assert.equal(row.updatedSeq, 0, 'the row is not moved by a proposal that names ./starling');
  assert.ok(cards.some(c => c.id.startsWith('post-8083')), 'the exploration has its own card');
}

// 10. Class 5: an independent ACCEPT closes its AMS round. Round cards on that round
// (prove dispatches, candidates, superseded review requests) merge into the accepted card.
{
  const prove = message(4720, 'titan', '[phase: prove] [task: Close cache cancel checks] Two tweaks. [artifact: cache.py]', 'kiri',
    { intent: 'request', thread: 'wave7b-prove' });
  const report = message(4757, 'kiri', 'RE-FROZEN for review. Found a regression in the old hash; fixed. [artifact: cache.py]', 'titan', { thread: 'wave7b-prove', reply_to: '4720' });
  const judge = message(4760, 'titan', '[phase: judge] INDEPENDENT JUDGE REVIEW [artifact: review/wave7b.md] Review wave 7B.', 'sora',
    { intent: 'request', thread: 'wave7b-judge' });
  const accept = message(4773, 'sora', 'VERDICT: ACCEPT — Wave 7B passes independent review.', 'titan', { thread: 'wave7b-judge', reply_to: '4760' });
  const note = message(4740, 'titan', '[task: Release note] The release window opens at 13:30Z.', 'kiri', { intent: 'request', thread: 'wave7b-prove' });
  const events = [prove, note, report, judge, accept];
  const cards = board(events);
  const proveCard = cards.find(c => c.id.startsWith('post-4720'));
  const judgeCard = cards.find(c => c.id.startsWith('post-4760'));
  assert.equal(judgeCard.lane, 'done');
  assert.deepEqual([proveCard.lane, proveCard.retiredAs, proveCard.mergedInto, proveCard.verifiedBy], ['cancelled', 'merged', judgeCard.id, null]);
  sameReplay(events, cards);
  assert.notEqual(cards.find(c => c.id.startsWith('post-4740')).lane, 'cancelled', 'an ordinary request is not part of the round');
  // Before the ACCEPT the prove card is open; work after the ACCEPT keeps it open.
  assert.equal(board([prove, report, judge]).find(c => c.id.startsWith('post-4720')).lane !== 'cancelled', true);
  const later = message(4780, 'kiri', 'Found a regression after the review: cancel retries still refund. [artifact: cache.py]', 'titan', { thread: 'wave7b-prove' });
  assert.notEqual(board([...events, later]).find(c => c.id.startsWith('post-4720')).lane, 'cancelled', 'activity after the ACCEPT keeps the card open');
  // A REJECT closes nothing, and another round's ACCEPT does not reach this one.
  const reject = message(4773, 'sora', 'VERDICT: REJECT — refunds without a terminal GET.', 'titan', { thread: 'wave7b-judge', reply_to: '4760' });
  assert.notEqual(board([prove, report, judge, reject]).find(c => c.id.startsWith('post-4720')).lane, 'cancelled');
  // Lipe's counterfactual: two slices of one round. A second review invitation on another
  // artifact, and a work slice with another [task:], are not covered by this ACCEPT.
  const judgeB = message(4765, 'titan', '[phase: judge] INDEPENDENT JUDGE REVIEW [artifact: review/weather.md] Review the weather slice.', 'sora',
    { intent: 'request', thread: 'wave7b-judge' });
  const sliceB = message(4722, 'titan', '[phase: prove] [task: EU weather tail] Build it. [artifact: weather.py]', 'kiri', { intent: 'request', thread: 'wave7b-prove' });
  const judgeA = message(4760, 'titan', '[phase: judge] [task: Close cache cancel checks] INDEPENDENT JUDGE REVIEW [artifact: review/wave7b.md] Review.', 'sora',
    { intent: 'request', thread: 'wave7b-judge' });
  const slices = board([prove, sliceB, report, judgeA, judgeB, accept]);
  assert.equal(slices.find(c => c.id.startsWith('post-4720')).lane, 'cancelled', 'the accepted slice closes');
  assert.notEqual(slices.find(c => c.id.startsWith('post-4722')).lane, 'cancelled', 'another task is another slice');
  assert.notEqual(slices.find(c => c.id.startsWith('post-4765')).lane, 'cancelled', 'another review invitation on another artifact');
  const otherRound = [prove, report, { ...judge, data: { ...judge.data, thread: 'wave8-judge' } }, { ...accept, data: { ...accept.data, thread: 'wave8-judge' } }];
  assert.notEqual(board(otherRound).find(c => c.id.startsWith('post-4720')).lane, 'cancelled');
}

// 11. Class 5: a superseded review request closes with the round whose reissue was merged (#7850 -> #7868 -> #7881).
{
  const work = [{ task: 'Script cold read (outside judge)', owner: '@judge', state: 'done #7881: ACCEPT 9/8' }];
  const review = (id, v) => message(id, 'lead', `[phase: judge] INDEPENDENT JUDGE REVIEW [artifact: script/narration-${v}.txt] Cold read.`, 'judge',
    { intent: 'request', thread: 'film-script' });
  const events = [review(7850, 'v2'), message(7862, 'judge', 'Cold read notes: the retell drifts at line 3.', 'lead', { intent: 'ack', thread: 'film-script', reply_to: '7850' }),
    review(7868, 'v3'), message(7881, 'judge', 'Cold read of v3: 9/8, approved.', 'lead', { thread: 'film-script', reply_to: '7868' })];
  const cards = board(events, work);
  assert.deepEqual(open(cards), []);
  assert.ok(cards.filter(c => c.id.startsWith('post-')).every(c => c.mergedInto === cards.find(r => r.id.startsWith('work-')).id));
  // The requester reissued the review on the same card (#7879) and the judge answered that reissue.
  const reissued = [...events.slice(0, 3), review(7879, 'v3'), message(7881, 'judge', 'Cold read of v3: 9/8, approved.', 'lead', { thread: 'film-script', reply_to: '7879' })];
  assert.deepEqual(open(board(reissued, work)), []);
}

// 12. A HANDOFF is accepted by its reviewer (the recipient), not by a bystander.
{
  const handoff = message(2294, 'titan', 'HANDOFF: Review the AAA tape discovery. [artifact: aaa.md]', 'kiri', { intent: 'request', thread: 'wave2-exec' });
  const byReviewer = board([handoff, message(2307, 'kiri', 'VERDICT: ACCEPT — tape replayed, 0 blockers.', 'titan', { thread: 'wave2-exec', reply_to: '2294' })]);
  assert.equal(byReviewer.find(c => c.id.startsWith('post-2294')).lane, 'done');
  const byBystander = board([handoff, message(2307, 'sora', 'VERDICT: ACCEPT — looks fine.', 'titan', { thread: 'wave2-exec', reply_to: '2294' })]);
  assert.notEqual(byBystander.find(c => c.id.startsWith('post-2294')).lane, 'done', 'a bystander cannot accept a handoff');
}

// 13. Rounds close only by a round's own ACCEPT; an explore request is not "answered" by a
// candidate; a replay-accepted card that a Work row cites merges into that row.
{
  // #7780 (v1 prove) must not close because the lead accepted an ordinary request (#7820 -> #9330).
  const prove = message(7780, 'lead', '[phase: prove] COUPLED EXECUTION [artifact: script/final.md] Build v1.', ['hone', 'riko'], { intent: 'request', thread: 'film-build' });
  const change = message(7820, 'lead', '[task: Founder change: no subtitles] No captions.', ['hone'], { intent: 'request', thread: 'film-build' });
  const done = message(7825, 'hone', 'Fixed shots.md for no subtitles.', 'lead', { thread: 'film-build', reply_to: '7820' });
  const ok = message(9330, 'lead', 'VERDICT: ACCEPT — no-subtitles change verified.', 'hone', { thread: 'film-build', reply_to: '7825' });
  const cards = board([prove, change, done, ok]);
  assert.notEqual(cards.find(c => c.id.startsWith('post-7780')).lane, 'cancelled', 'an ordinary ACCEPT does not close the round');
  // An explore request answered by a candidate stays open until its round closes.
  const explore = message(8080, 'lead', '[phase: explore] DECOUPLED EXPLORATION. Draft the script.', 'riko', { intent: 'request', thread: 'film-script-v2' });
  const cand = message(8139, 'riko', 'CANDIDATE: Match every command to its stage result.', 'lead', { intent: 'ack', thread: 'film-script-v2', reply_to: '8080' });
  assert.equal(open(board([explore, cand])).length, 1);
  // Its round's judge ACCEPT, cited by the Work row, closes both into the row.
  const work = [{ task: 'Script v2 outside judge', owner: '@judge', state: 'done #8375', artifact: 'review/judge-script-v2.md' }];
  const judge = message(8365, 'lead', '[phase: judge] INDEPENDENT JUDGE REVIEW [artifact: script/final-v2.md] Read it.', 'judge', { intent: 'request', thread: 'film-script-v2' });
  const accept = message(8375, 'judge', 'VERDICT: ACCEPT — both drafts integrated.', 'lead', { thread: 'film-script-v2', reply_to: '8365' });
  const closed = board([explore, cand, judge, accept], work);
  const row = closed.find(c => c.id.startsWith('work-'));
  assert.deepEqual(open(closed), []);
  const posts = closed.filter(c => c.id.startsWith('post-'));
  assert.ok(posts.length >= 1 && posts.every(c => c.lane === 'cancelled' && c.mergedInto === row.id), JSON.stringify(posts.map(c => [c.id, c.lane, c.mergedInto])));
  assert.ok(posts.some(c => c.candidates?.some(item => item.seq === 8139)), 'the candidate is kept on the merged card');
  assert.equal(summarizeBoardProgress(closed).done, 1, 'the Work row is the single completed card');
}

// 14. A numbered review's "(4) VERDICT: ACCEPT — …" line is a verdict (#7862, #7881).
assert.equal(parseAmsSignal('(1) Retell: fine.\n(4) VERDICT: ACCEPT — Cold read of narration-v2.txt passes.').verdict, 'ACCEPT');

// 15. The requester can retire their own request with "SUPERSEDED: …" as a reply to it
// (#9484 -> #7780). hcom does not count a self-reply as a response, so this was ignored.
{
  const prove = message(7780, 'lead', '[phase: prove] COUPLED EXECUTION [artifact: script/final.md] Build v1.', ['hone', 'riko'],
    { intent: 'request', thread: 'film-build' });
  const report = message(7809, 'hone', 'shots.md done (film/swarm-riding/shots.md).', 'lead', { thread: 'film-build', reply_to: '7780' });
  const retire = (fields) => message(9484, 'lead', 'SUPERSEDED: v1 prove (script/final.md) replaced by v2, judge ACCEPT #8375.', ['hone', 'riko'],
    { thread: 'film-build', reply_to: '7780', ...fields });
  const before = board([prove, report]);
  assert.equal(open(before).length, 1);
  const after = board([prove, report, retire()]);
  assert.deepEqual(open(after), []);
  assert.equal(after.find(c => c.id.startsWith('post-7780')).lane, 'cancelled');
  assert.equal(summarizeBoardProgress(after).done, 0, 'retired, not verified');
  sameReplay([prove, report, retire()], after);
  // Control: the same self-reply posted on another thread does not retire this request.
  const other = retire({ thread: 'film-cut' });
  assert.equal(open(board([prove, report, other])).length, 1);
}

// 16. Parallel explorations are one round (item 9, catalog 2026-12-04). The lead fans an
// explore out to two birds in the same second on sibling threads; the judge runs on one of
// them. Its ACCEPT closes the other slice too, merged (never Done). Controls stay open.
{
  const at = sec => `2026-12-04T16:${String(16 + Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}.000000+00:00`;
  // hcom stamps the event itself (event.ts), not its data.
  const timed = (event, sec) => ({ ...event, ts: at(sec) });
  const ex = (id, to, thread, sec, from = 'titan') => timed(message(id, from, '[phase: explore] DECOUPLED EXPLORATION. CANDIDATE: <your strongest thesis>', to,
    { intent: 'request', thread }), sec);
  const cand = (id, from, thread, rt, sec) => timed(message(id, from, 'CANDIDATE: the edge is pre-event modelling.', 'titan', { thread, reply_to: String(rt) }), sec);
  const judge = timed(message(5903, 'titan', '[phase: judge] INDEPENDENT JUDGE REVIEW [artifact: research/RELEASE7_PLAYBOOK.md] Audit it.', 'judge',
    { intent: 'request', thread: 'catalog-w2-orbit' }), 700);
  const accept = timed(message(5995, 'judge', 'VERDICT: ACCEPT — validate exits 0.', 'titan', { thread: 'catalog-w2-orbit', reply_to: '5903' }), 900);
  const wave = (simThread, simSec, from) => [
    ex(5766, 'kiri', 'catalog-w2-orbit', 0), ex(5769, 'sora', simThread, simSec, from),
    cand(5800, 'kiri', 'catalog-w2-orbit', 5766, 300), cand(5872, 'sora', simThread, 5769, 400), judge, accept];
  const cards = board(wave('catalog-w2-sim', 0));
  assert.deepEqual(open(cards), [], 'both slices of the fan-out close with the round');
  const sim = cards.find(c => c.id.startsWith('post-5769'));
  assert.equal(sim.lane, 'cancelled');
  assert.equal(sim.mergedInto, cards.find(c => c.lane === 'done').id, 'merged into the accepted card');
  assert.ok(sim.candidates.some(item => item.seq === 5872), 'the candidate stays on the merged card');
  assert.equal(summarizeBoardProgress(cards).done, 1, 'only the judged card is Done');
  sameReplay(wave('catalog-w2-sim', 0), cards);
  // Controls: sent 5 minutes apart, by another author, or on a non-sibling thread: not one round.
  assert.equal(open(board(wave('catalog-w2-sim', 300))).length, 1, 'not a fan-out: 5 minutes apart');
  assert.equal(open(board(wave('catalog-w2-sim', 0, 'lead'))).length, 1, 'not a fan-out: another requester');
  assert.equal(open(board(wave('catalog-w9-sim', 0))).length, 1, 'not a fan-out: threads differ in two segments');
}

// 17. Completion of a swarm led without a Work table (item 9): every card settled, none open,
// no bird working. A working bird, an open card or unknown agents keep it incomplete.
{
  const settled = [{ id: 'post-1', lane: 'done' }, { id: 'post-2', lane: 'cancelled' }];
  const idle = [{ id: 'a', state: 'listening' }, { id: 'b', state: 'inactive' }];
  assert.equal(boardCompletion({ room: {}, board: settled, agents: idle }).complete, true);
  assert.equal(boardCompletion({ room: {}, board: settled, agents: [...idle, { id: 'c', state: 'active' }] }).complete, false, 'a bird is working');
  assert.equal(boardCompletion({ room: {}, board: [...settled, { id: 'post-3', lane: 'review' }], agents: idle }).complete, false, 'open card');
  assert.equal(boardCompletion({ room: {}, board: settled }).complete, false, 'agents unknown');
  assert.equal(boardCompletion({ room: {}, board: [{ id: 'post-2', lane: 'cancelled' }], agents: idle }).complete, false, 'nothing verified');
  assert.equal(boardCompletion({ room: { openRequests: [{ body: 'Need the API key' }] }, board: settled, agents: idle }).complete, false, 'open request');
  const capped = Object.defineProperty([...settled], 'openBeyondCap', { value: 1 });
  assert.equal(boardCompletion({ room: {}, board: capped, agents: idle }).complete, false, 'open card past the cap');
}

// 13. A help request that was claimed and answered does not hold completion open (release V1b).
// Only an unclaimed request blocks by itself; a claimed one blocks while its card is open.
{
  const idle = [...ids.values()].map(id => ({ id, state: 'listening' }));
  const ask = message(9301, 'hone', 'OPEN HELP REQUEST: Safari evicts the cache after 7 days. Who knows a storage API that persists?',
    ['riko', 'kiri', 'lead'], { intent: 'request', thread: 'storage' });
  const claim = message(9302, 'riko', 'CLAIM: I will take this.', 'hone', { intent: 'ack', thread: 'storage', reply_to: '9301' });
  const handoff = message(9303, 'riko', 'HANDOFF: persist() works in 3 browsers. [facts: granted once installed] [next: call it on boot]',
    'hone', { intent: 'request', thread: 'storage', reply_to: '9301' });
  const accept = message(9304, 'hone', 'VERDICT: ACCEPT - persist() is granted on boot here too.', 'riko', { thread: 'storage', reply_to: '9303' });
  const completion = events => {
    const { openRequests } = summarizeCollaboration({ events });
    const cards = distillBoardCards({ events, idByHandle: ids, room: { openRequests }, maxCards: 20 });
    return { ...boardCompletion({ room: { openRequests }, board: cards, agents: idle }), requests: openRequests, cards };
  };
  const answered = completion([ask, claim, handoff, accept]);
  assert.equal(answered.requests[0].status, 'claimed');
  assert.deepEqual(answered.cards.map(c => c.lane), ['done']);
  assert.deepEqual([answered.complete, answered.requests[0].claimedBy], [true, 'riko']);
  // Counterfactuals: the same request still blocks while nobody claimed it, and while its claimed card is open.
  const unclaimed = completion([ask]);
  assert.deepEqual([unclaimed.complete, unclaimed.requests[0].status], [false, 'open']);
  const stillOpen = boardCompletion({ room: { openRequests: unclaimed.requests }, board: answered.cards, agents: idle });
  assert.equal(stillOpen.complete, false, 'an OPEN request blocks even when every card is done');
  const working = completion([ask, claim]);
  assert.deepEqual([working.complete, working.cards[0].lane], [false, 'doing'], 'a claimed request whose card is open still blocks');
}

console.log('PHANTOM_CARDS_OK');

// Starling's own help request (sender starling-work) already has its work card; the message is not a second
// card showing '[starling-work:<id>] Help request ...' (founder report, 2026-12-06).
{
  const text = '[starling-work:6c67ec54-4ddb-49ff-808b-3adf3f4a3587] Help request Requested by @hone in swarm film. @hone shows Working but has sent nothing for 20 min. Open help request: check on @hone.';
  const cards = board([message(23661, 'starling-work', text, 'judge', { intent: 'request', thread: 'work-6c67ec54' })]);
  assert.deepEqual(open(cards), [], 'no card from a starling-work control message');
  // Control: the same help request from a bird is a card.
  const fromBird = board([message(23662, 'lead', 'Open help request: check on @hone, who has sent nothing for 20 min.', 'judge', { intent: 'request', thread: 'work-6c67ec54' })]);
  assert.equal(open(fromBird).length, 1, 'a bird\'s help request still gets its card');
}
console.log('phantom-cards: starling-work control message ok');
