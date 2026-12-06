import assert from 'node:assert/strict';
import { JournalAccumulator, projectHcomState } from './project-hcom.mjs';
import { enrichProjectedWithRoom, parseProjectRoom, summarizeCollaboration } from './room-brief.mjs';
import * as visualBeats from './visual-beats.mjs';

const { classifyMessageBeat, classifyToolGlyph, distillBoardCards, distillFastBeat, distillVisualBeats, summarizeBoardProgress } = visualBeats;

const markdown = [
  '# Project room',
  '## Goal',
  'Ship the room index.',
  '## Finished means',
  '1. Edge cases pass.',
  '## Constraints',
  '- Keep the existing identities.',
  '## Participants',
  '| Agent | Genuine harness / session reference | Current responsibility |',
  '|:---|:---|---:|',
  '| NIDA | Codex | Parser owner |',
  '| zeno | Claude Code | Review routing |',
  '## Work',
  '| Task | Owner | Current state / blocker | Artifact or evidence |',
  '|---|---|---|---|',
  '| Parse \\| route | NIDA | Verify `a|b` | parser.mjs |',
  '## Questions awaiting answers',
  '| Question | From → To / open help request | Why it matters | Conversation reference |',
  '|---|---|---|---|',
  '| Which source? | nida → zeno | Preserve provenance | #triage |',
  '## Accepted decisions',
  '- Keep the parser dependency-free.',
  '## Facts and working hypotheses',
  '- The roster uses base handles.',
  '## Review and result',
  'Awaiting the peer review.',
].join('\r\n');

const brief = parseProjectRoom(markdown);
assert.equal(brief.goal, 'Ship the room index.');
assert.equal(parseProjectRoom('## Participants\nIntegrator: @NIDA').integrator, 'nida');
assert.equal(parseProjectRoom('## Participants\nIntegrator: @handle (defaults to the lead)').integrator, undefined);
assert.equal(parseProjectRoom('## Participants\nIntegrator: @handle (defaults to the lead)').integratorWarning, undefined);
for (const declaration of ['@tern (QA)', 'tern']) {
  const room = parseProjectRoom(`## Participants\nIntegrator: ${declaration}`);
  assert.equal(room.integrator, undefined);
  assert.match(room.integratorWarning, /Use Integrator: @handle/);
}
assert.equal(brief.participants.length, 2);
assert.equal(brief.participants[0].agent.toLowerCase(), 'nida');
assert.equal(brief.participants[0].harness, 'Codex');
assert.equal(brief.participants[0].responsibility, 'Parser owner');
assert.equal(brief.work.length, 1);
assert.equal(brief.work[0].task, 'Parse | route');
assert.equal(brief.work[0].owner.toLowerCase(), 'nida');
assert.match(brief.work[0].state, /a\|b/);
assert.equal(brief.work[0].artifact, 'parser.mjs');
assert.deepEqual(brief.questions, [{
  question: 'Which source?', routing: 'nida → zeno', why: 'Preserve provenance', ref: '#triage',
}]);
for (const [field, needle] of Object.entries({
  finishedMeans: 'Edge cases pass.', constraints: 'Keep the existing identities.',
  decisions: 'Keep the parser dependency-free.', facts: 'The roster uses base handles.',
  review: 'Awaiting the peer review.',
})) assert.ok(brief[field].includes(needle), `Missing ${field}`);

const empty = parseProjectRoom('');
for (const input of [undefined, null, 42, 'Text without a section heading']) {
  assert.deepEqual(parseProjectRoom(input), empty);
}
const partial = parseProjectRoom('## Goal\nFirst goal\n## Notes\nDiscard unrelated content.');
assert.equal(partial.goal, 'First goal');
assert.deepEqual(partial.work, []);
assert.deepEqual(partial.questions, []);
const withExample = parseProjectRoom([
  '# Project room', '## Goal ##', 'Ignore the example below.',
  '~~~markdown', '## Work',
  '| Task | Owner | State | Artifact |', '|---|---|---|---|',
  '| Example task | nida | active | pretend.txt |', '~~~',
  '## Accepted decisions', '- Rely on real assignments.',
].join('\n'));
assert.equal(withExample.goal, 'Ignore the example below.');
assert.deepEqual(withExample.work, []);
assert.deepEqual(withExample.decisions, ['Rely on real assignments.']);

const roster = ['nida', 'zeno', 'vega', 'remote:BOXE'].map((name, index) => ({
  base_name: name, name: name === 'nida' ? 'review-nida' : name,
  tool: 'codex', status: 'listening', created_at: index + 1, session_id: `s-${index}`,
}));
function message(id, from, body, fields = {}) {
  return {
    id, type: 'message', instance: from, ts: new Date(1_700_000_000_000 + id * 1000).toISOString(),
    data: { from, text: body, intent: 'inform', thread: 'routing', ...fields },
  };
}
const request = message(10, 'nida', 'OPEN HELP REQUEST: Inspect the join.', {
  intent: 'request', delivered_to: ['zeno', 'vega'],
});
function claimFor(replies, options = {}) {
  const result = summarizeCollaboration({ roster, events: [request, ...replies], ...options });
  assert.equal(result.openRequests.length, 1);
  return result.openRequests[0];
}
const peerClaim = message(11, 'zeno', 'Claiming the join review.', {
  reply_to: '10', intent: 'ack', delivered_to: ['nida'],
});
for (const reply of [
  message(11, 'nida', 'Claiming my own request.', { reply_to: 10, intent: 'ack' }),
  message(11, 'zeno', 'Claiming by thread alone.', { intent: 'ack' }),
  message(11, 'vega', 'Claiming another message.', { reply_to: 991, intent: 'ack' }),
  message(11, 'ext_zeno', 'Claiming as the registered reviewer.', {
    from: 'zeno', sender_kind: 'external', reply_to: '10', intent: 'ack',
  }),
  message(11, 'remote:BOXE', 'Claiming with corrupt origin.', {
    reply_to: '10', _relay: { short: 'BOXE' }, intent: 'ack',
  }),
  message(11, 'remote:BOXE', 'Claiming with an unrelated local id.', {
    reply_to: '10', _relay: { id: 12, short: 'BOXE', device: 'remote-device' }, intent: 'ack',
  }),
]) {
  const unclaimed = claimFor([reply]);
  assert.equal(unclaimed.status, 'open', reply.data.text);
  assert.equal(unclaimed.claimedBy, null, reply.data.text);
}
const claimed = claimFor([peerClaim]);
assert.equal(claimed.eventId, 10);
assert.equal(claimed.from, 'nida');
assert.equal(claimed.thread, 'routing');
assert.match(claimed.body, /Inspect the join/);
assert.equal(claimed.status, 'claimed');
assert.equal(claimed.claimedBy, 'zeno');
const [awaitingReply] = summarizeCollaboration({ events: [request], roster }).threads;
assert.equal(awaitingReply.unacknowledgedCount, 1);

// An acknowledged receipt, decline or question can prove a response without assigning work.
for (const [intent, body] of [
  ['ack', 'Received.'],
  ['inform', 'Sorry, I cannot take this.'],
  ['ack', 'I cannot claim this review.'],
  ['request', 'Claiming the review?'],
  ['inform', '> Claiming the review.'],
]) {
  const reply = message(11, 'zeno', body, { intent, reply_to: '10' });
  const result = summarizeCollaboration({ events: [request, reply], roster });
  assert.equal(result.openRequests[0].status, 'open', body);
  assert.equal(result.openRequests[0].claimedBy, null, body);
  assert.deepEqual(result.openRequests[0].respondedBy, ['zeno'], body);
  // A linked question can itself require a reply.
  assert.equal(result.threads[0].unacknowledgedCount, intent === 'request' ? 2 : 1, body);
}
const declined = message(11, 'zeno', 'I am unavailable.', { intent: 'ack', reply_to: '10' });
for (const body of ['I claim the join review.', 'Claiming the join review.', 'CLAIM: I can take it.']) {
  const accepted = message(12, 'vega', body, { intent: 'inform', reply_to: '10' });
  assert.equal(claimFor([declined, accepted]).claimedBy, 'vega', body);
}

// Older help broadcasts declare their intended thread in the header before it exists in hcom.
const declared = message(25, 'nida', 'OPEN HELP REQUEST [thread: v2-verify]: Review the join.', {
  thread: null, intent: 'request', delivered_to: ['zeno'],
});
const withDeclared = summarizeCollaboration({ events: [declared], roster });
assert.equal(withDeclared.openRequests[0].thread, 'v2-verify');
assert.equal(withDeclared.openRequests[0].threadSource, 'declared');
assert.deepEqual(withDeclared.threads.map(t => [t.name, t.messageCount, t.unacknowledgedCount]), [['v2-verify', 1, 1]]);
const declaredCard = projectHcomState({ room: 'test', roster, events: [declared] }).agents.find(a => a.id.endsWith('/nida'));
assert.equal(declaredCard.thread[0].thread, 'v2-verify');
assert.equal(declaredCard.thread[0].threadSource, 'declared');
const native = { ...declared, data: { ...declared.data, thread: 'native' } };
assert.deepEqual(summarizeCollaboration({ events: [native] }).threads.map(t => t.name), ['native']);
const unrelatedTag = message(26, 'zeno', 'OPEN HELP REQUEST: Review the example [thread: sample].', { thread: '' });
assert.deepEqual(summarizeCollaboration({ events: [unrelatedTag] }).threads, []);

const imported = message(18, 'remote:BOXE', 'Claiming across devices.', {
  reply_to: '10:HOME', _relay: { id: 7, short: 'BOXE', device: 'remote-device' }, intent: 'ack',
});
assert.equal(claimFor([imported]).status, 'open');
assert.equal(claimFor([imported], { localDeviceShort: 'HOME' }).claimedBy, 'remote:BOXE');

const handoff = message(21, 'nida', 'HANDOFF: Ready [artifact: report.md] [next: run fixtures]', {
  thread: 'handover', delivered_to: ['zeno'],
});
const outsider = message(22, 'vega', 'I saw it.', { thread: 'handover', intent: 'ack', reply_to: '21' });
const recipient = message(23, 'zeno', 'I have the report.', {
  thread: 'handover', intent: 'ack', reply_to: 21, delivered_to: ['nida'],
});
const unconfirmed = summarizeCollaboration({ events: [handoff, outsider], roster }).handoffs;
assert.equal(unconfirmed.length, 1);
assert.deepEqual(unconfirmed[0].acknowledgedBy, []);
for (const body of ['I cannot verify the report.', 'Not verified.', 'Blocking finding: the report is empty.', 'Rework needed.']) {
  const refusal = message(22, 'zeno', body, { thread: 'handover', intent: 'ack', reply_to: 21 });
  const [summary] = summarizeCollaboration({ events: [handoff, refusal], roster }).handoffs;
  assert.deepEqual(summary.acknowledgedBy, [], body);
}
const observations = [
  request, peerClaim, handoff, outsider, recipient,
  message(40, 'nida', '[task: Run parser suite] [artifact: final.txt] [resolution: Fixtures passed.]'),
  message(39, 'nida', '[artifact: old.txt]'),
];
const collab = summarizeCollaboration({ events: observations, roster, roomBrief: brief });
const transfer = collab.handoffs.find(h => h.eventId === 21);
assert.equal(claimed.ts, request.ts);
assert.equal(transfer.ts, handoff.ts);
const withoutTimestamps = summarizeCollaboration({
  roster, events: [request, handoff].map(event => ({ ...event, ts: '' })),
});
for (const item of [...withoutTimestamps.openRequests, ...withoutTimestamps.handoffs]) assert.ok(!Object.hasOwn(item, 'ts'));
assert.equal(transfer.from, 'nida');
assert.equal(transfer.thread, 'handover');
assert.deepEqual(transfer.to, ['zeno']);
assert.equal(transfer.artifact, 'report.md');
assert.equal(transfer.nextAction, 'run fixtures');
assert.deepEqual(transfer.acknowledgedBy, ['zeno']);
const plainHandoff = message(24, 'nida', 'HANDOFF: Review the parser fixtures before merging.', {
  delivered_to: ['zeno'],
});
const [summaryOnly] = summarizeCollaboration({ events: [plainHandoff], roster }).handoffs;
assert.equal(summaryOnly.nextAction, 'Review the parser fixtures before merging.');
assert.ok(!summaryOnly.artifact, 'A tag-free handoff invented an artifact');
const thread = collab.threads.find(t => t.name === 'routing');
assert.equal(thread.messageCount, 4);
assert.equal(thread.lastEventId, 40);
assert.equal(thread.lastAt, observations.find(e => e.id === 40).ts);
assert.match(thread.latestPreview, /Run parser suite/);
assert.ok(thread.participants.includes('nida') && thread.participants.includes('zeno'));
assert.ok(Number.isInteger(thread.unacknowledgedCount));

const projected = projectHcomState({ room: 'test', roster, events: observations });
const before = structuredClone(projected);
const baseline = summarizeCollaboration({ roster, roomBrief: brief });
assert.equal(baseline.agentContext.nida.task, 'Parse | route');
assert.equal(baseline.agentContext.nida.artifact, 'parser.mjs');
assert.equal(baseline.agentContext.zeno.task, 'Review routing');
const enriched = enrichProjectedWithRoom(projected, { roomBrief: brief, collaboration: collab });
assert.notStrictEqual(enriched, projected);
assert.deepEqual(projected, before, 'Enrichment modified the original projection');
assert.equal(enriched.room.goal, brief.goal);
for (const field of ['work', 'finishedMeans', 'decisions']) assert.deepEqual(enriched.room[field], brief[field]);
for (const field of ['threads', 'openRequests', 'handoffs']) assert.deepEqual(enriched.room[field], collab[field]);
const nida = enriched.agents.find(a => a.name === 'review-nida');
assert.equal(nida.task, 'Run parser suite');
assert.equal(nida.artifact, 'final.txt');
assert.equal(nida.resolution, 'Fixtures passed.');
const savedContext = { task: 'Run parser suite', artifact: 'final.txt', resolution: 'Fixtures passed.' };
const examples = [
  ['Markdown code fence', 'Usage:\n```text\n[task: sample] [artifact: fake.md] [resolution: sample]\n```'],
  ['Markdown code span', 'Usage: `[task: sample] [artifact: fake.md] [resolution: sample]`'],
  ['ASCII placeholder', '[task: ...] [artifact: ...] [resolution: ...]'],
  ['Unicode placeholder', '[task: …] [artifact: …] [resolution: …]'],
];
for (const [description, example] of examples) {
  const withExample = summarizeCollaboration({
    roster, roomBrief: brief, events: [...observations, message(41, 'nida', example)],
  });
  assert.deepEqual(withExample.agentContext.nida, savedContext, description);
}
assert.equal(nida.children, null);
assert.equal(nida.state, 'listening');
const projectedRequest = nida.thread.find(m => m.body === request.data.text);
assert.equal(Number(projectedRequest.id ?? projectedRequest.eventId), 10);
assert.equal(projectedRequest.thread, 'routing');

const bounded = new JournalAccumulator({ maxEvents: 3 });
const unbounded = new JournalAccumulator();
for (const id of [10, 15, 20, 25]) {
  const observation = message(id, 'zeno', 'Progress');
  assert.equal(bounded.ingest(observation), 'event');
  assert.equal(unbounded.ingest(observation), 'event');
}
assert.deepEqual(unbounded.events.map(e => e.id), [10, 15, 20, 25]);
assert.deepEqual(bounded.events.map(e => e.id), [15, 20, 25]);
assert.equal(bounded.evicted, 1);
assert.equal(bounded.cursor, 25);
for (const id of [10, 20, 25]) assert.equal(bounded.ingest(message(id, 'zeno', 'Replay')), 'duplicate');
assert.equal(bounded.evicted, 1);
assert.equal(bounded.ingestLine('{"db_reset":true}'), 'reset');
assert.equal(bounded.cursor, 0);
assert.equal(bounded.evicted, 0);
assert.deepEqual(bounded.events, []);
assert.equal(bounded.ingest(message(10, 'zeno', 'New generation')), 'event');
assert.equal(bounded.cursor, 10);

const mixed = new JournalAccumulator({ maxEvents: 3 });
const stop = { id: 3, type: 'life', instance: 'nida', data: { action: 'stopped' } };
for (const event of [request, { id: 2, type: 'status' }, stop, handoff]) mixed.ingest(event);
assert.deepEqual(mixed.events, [request, stop, handoff]);
for (let id = 30; id < 130; id++) mixed.ingest({ id, type: 'status' });
assert.deepEqual(mixed.events, [request, stop, handoff]);
assert.equal(mixed.cursor, 129);
assert.equal(mixed.evicted, 101);
assert.equal(mixed.ingest({ id: 129, type: 'status' }), 'duplicate');
assert.equal(mixed.ingest(request), 'duplicate');
mixed.ingest({ id: 130, type: 'message' });
assert.deepEqual(mixed.events.map(e => e.id), [3, 21, 130]);
const onlyStatus = new JournalAccumulator({ maxEvents: 1 });
onlyStatus.ingest({ id: 42, type: 'status' });
onlyStatus.ingest({ id: 17, type: 'status' });
assert.deepEqual(onlyStatus.events.map(e => e.id), [17]);
assert.equal(onlyStatus.cursor, 42);

// A replay label must stand on its own, even when the source is a long technical update.
const idByHandle = new Map(['orion', 'nida', 'zeno', 'vega'].map(name => [name, `room/${name}`]));
const beatOptions = { idByHandle };
const story = [
  ['dispatch', message(1, 'orion', '[task: Review the parser] Please take this task.', { intent: 'request', delivered_to: ['nida'] })],
  ['help', message(3, 'nida', 'OPEN HELP REQUEST: Please verify the fixed parser.', { intent: 'request', delivered_to: ['zeno', 'vega'] })],
  ['claim', message(5, 'zeno', 'Claiming the open request. I will verify the fix.', { intent: 'ack', reply_to: '3', delivered_to: ['nida'] })],
  ['finding', message(7, 'zeno', 'Confirmed the parser still fails on an empty room. See #456 at adapter/room-brief.mjs.', { delivered_to: ['nida'] })],
  ['fix', message(9, 'nida', 'Applied a patch for the empty room.', { delivered_to: ['zeno'] })],
  ['verified', message(11, 'zeno', '6/6 passed. No remaining findings in adapter/room-brief.mjs.', { delivered_to: ['nida'] })],
  ['handoff', message(13, 'nida', 'HANDOFF: Verified the patch. [next: ship the room]', { delivered_to: ['orion'] })],
];
function checkBeatLabel(label, source) {
  assert.equal(typeof label, 'string');
  assert.ok(label.trim().length > 0 && label.length <= 20, `Oversized or empty beat label: ${label}`);
  assert.ok(label.trim().split(/\s+/).length <= 3, `Too many words in ${label}`);
  assert.doesNotMatch(label, /[#/\\]|\b[\da-f]{8,}\b/i);
  assert.notEqual(label, source, 'Raw message leaked into replay label');
}
const syncEvent = message(15, 'vega', 'I am looking through the latest room notes.', { delivered_to: ['orion'] });
for (const [kind, event] of [...story, ['sync', syncEvent]]) {
  const beat = classifyMessageBeat(event, beatOptions);
  assert.equal(beat.beatKind, kind, event.data.text);
  assert.equal(beat.seq, event.id);
  assert.equal(beat.fromRaw, event.data.from);
  assert.deepEqual(beat.toRaws, event.data.delivered_to);
  checkBeatLabel(beat.label, event.data.text);
}
for (const [body, kind] of [
  ['She wrote: “I verified the fix.”', 'sync'],
  ['Actual: FAIL\nExpected: PASS', 'finding'],
  ['Not all checks passed.', 'finding'],
  ['Do not claim PASS.', 'sync'],
  ['Applied both #42 changes.', 'fix'],
  ['All 2 findings were verified and fixed.', 'fix'],
]) assert.equal(classifyMessageBeat(message(121, 'zeno', body), beatOptions).beatKind, kind, body);

const chatter = Array.from({ length: 96 }, (_, index) => message(16 + index, 'vega', syncEvent.data.text, { delivered_to: ['orion'] }));
const observationsForReplay = [...story.map(([, event]) => event), ...chatter];
const originalSequence = observationsForReplay.map(event => event.id);
const replay = distillVisualBeats(observationsForReplay, { ...beatOptions, maxBeats: 8 });
assert.ok(replay.length <= 8);
for (const [kind, event] of story) {
  const milestone = replay.find(beat => beat.seq === event.id);
  assert.equal(milestone?.beatKind, kind, `Lost ${kind} amid routine updates`);
  assert.equal(milestone.fromId, idByHandle.get(event.data.from));
  assert.deepEqual(milestone.toIds, event.data.delivered_to.map(handle => idByHandle.get(handle)));
  checkBeatLabel(milestone.label, event.data.text);
}
assert.deepEqual(replay.map(b => b.seq), replay.map(b => b.seq).sort((a, b) => a - b));
assert.deepEqual(distillVisualBeats([...observationsForReplay, story[1][1]], { ...beatOptions, maxBeats: 8 }), replay, 'Replaying a duplicate changed the story');
assert.deepEqual(distillVisualBeats(observationsForReplay, { ...beatOptions, maxBeats: 8 }), replay);
assert.deepEqual(observationsForReplay.map(event => event.id), originalSequence);
assert.ok(distillVisualBeats(observationsForReplay, { ...beatOptions, maxBeats: 3 }).length <= 3);
const operatorDispatch = message(120, 'bigboss', '[task: Make the stage visual]', { sender_kind: 'external', intent: 'request', delivered_to: ['nida', 'unlisted'] });
operatorDispatch.instance = 'ext_bigboss';
const [dispatchFromOutside] = distillVisualBeats([operatorDispatch], beatOptions);
assert.equal(dispatchFromOutside.beatKind, 'dispatch');
assert.equal(dispatchFromOutside.fromId, null);
assert.deepEqual(dispatchFromOutside.toIds, ['room/nida']);
const recentChatter = chatter.slice(0, 8);
assert.ok(distillVisualBeats(recentChatter, beatOptions).length < recentChatter.length, 'Equivalent sync messages remained a wall of updates');
const busyRoom = Array.from({ length: 42 }, (_, index) => {
  const event = story[index % story.length][1];
  return { ...event, id: 200 + index, data: { ...event.data, thread: `review-${Math.floor(index / story.length)}` } };
});
assert.ok(distillVisualBeats(busyRoom, beatOptions).length <= 24, 'Default replay exceeded its beat budget');

for (const [detail, glyph] of [
  ['tool:Bash grep -n TODO adapter/room-brief.mjs', 'search'], ['tool:Read', 'search'],
  ['tool:Edit adapter/room-brief.mjs', 'code'], ['tool:apply_patch', 'code'],
  ['tool:Bash pytest -q', 'test'], ['node ui/validate-ui.mjs', 'test'],
  ['tool:Bash', 'run'], ['tool:send', 'chat'], ['', null],
]) assert.equal(classifyToolGlyph(detail), glyph, detail);

const boardAgents = [...idByHandle].map(([name, id]) => ({ id, name, state: 'listening' }));
const boardWork = [
  { task: 'Review the room parser for multiline values', owner: 'nida', state: 'Queued on #adapter', artifact: 'adapter/room-parser.mjs' },
  { task: 'Build a journal router for collaboration events', owner: 'nida', state: 'Queued on #adapter', artifact: 'adapter/journal-router.mjs' },
];
const boardFor = (work, events = [], extra = {}) => distillBoardCards({ room: { work }, agents: boardAgents, idByHandle, events, ...extra });
const initialCards = boardFor(boardWork);
assert.equal(initialCards.length, 2, 'Two assignments with one owner and thread need distinct cards');
const [parserId, routerId] = boardWork.map(row => boardFor([row])[0].id);
assert.notEqual(parserId, routerId);
assert.deepEqual(new Set(initialCards.map(card => card.id)), new Set([parserId, routerId]));
assert.deepEqual(new Set(boardFor([...boardWork].reverse()).map(card => card.id)), new Set([parserId, routerId]));
for (const card of initialCards) {
  assert.ok(typeof card.id === 'string' && card.id.length);
  assert.equal(card.lane, 'todo');
  assert.equal(card.ownerId, idByHandle.get('nida'));
  assert.equal(card.reviewerId, null);
  assert.ok(card.title.length <= 18 && card.title.trim().split(/\s+/).length >= 2 && card.title.trim().split(/\s+/).length <= 3, card.title);
  assert.doesNotMatch(card.title, /[/\\#]|\.mjs\b/);
  assert.ok([null, '?', '!', '✓', '⇄'].includes(card.badge));
  assert.deepEqual([card.waitingOn, card.awaitingId, card.reworkCount, card.hasDeliverable, card.verifiedBy],
    [null, null, 0, true, null]);
}
const topicWords = ['speed', 'murmuration', 'pelican', 'fable', 'kanban'];
const sameTitles = topicWords.map(word => ({ task: 'Flock Stage', thread: 'v2-' + word, state: 'Queued' }));
const topicCards = boardFor(sameTitles);
assert.equal(topicCards.length, topicWords.length);
for (const card of topicCards) {
  assert.equal(card.tag.toLowerCase(), card.thread.slice(3));
  assert.equal(card.hasDeliverable, false);
}
const manyTasks = Array.from({ length: 12 }, (_, n) => ({ ...boardWork[0], task: `Audit component ${n}`, artifact: `adapter/component-${n}.mjs` }));
assert.ok(boardFor(manyTasks).length <= 6);
assert.equal(boardFor(manyTasks, [], { maxCards: 2 }).length, 2);

const boardEvent = (id, from, body, to, data = {}) => message(id, from, body, { thread: 'adapter', delivered_to: [to], ...data });
const parserArtifact = '[artifact: adapter/room-parser.mjs]';

const projectWork = parseProjectRoom([
  '## Work',
  '| Task | Owner | Current state / blocker | Artifact or evidence |',
  '|---|---|---|---|',
  '| Studio inspector (#sidepanel-ux) | nida | Queued | `ui/swarm-ui.mjs`, `ui/panel.mjs` |',
  '| Review archive (`#ams-inspector`) | zeno | Queued | `ui/swarm-ui.mjs`, `ui/archive.mjs` |',
].join('\n')).work;
const inspectorFile = '[artifact: ui/swarm-ui.mjs]';
const panelEvents = [
  boardEvent(4101, 'orion', `[task: Redesign panel] ${inspectorFile}`, 'nida', { thread: 'sidepanel-ux', intent: 'request' }),
  boardEvent(4102, 'nida', `HANDOFF: Review the panel. ${inspectorFile}`, 'vega', { thread: 'sidepanel-ux' }),
  boardEvent(4103, 'vega', `VERDICT: ACCEPT — panel verified. ${inspectorFile}`, 'nida', { thread: 'sidepanel-ux' }),
];
const projectCards = boardFor(projectWork, panelEvents);
assert.deepEqual(projectCards.map(c => [c.thread, c.lane]).sort(), [['ams-inspector', 'todo'], ['sidepanel-ux', 'done']],
  'Dispatch, submission and verdict on the shared artifact should join the named project row');
const panelId = projectCards.find(c => c.thread === 'sidepanel-ux').id;
assert.equal(panelId, boardFor(projectWork).find(c => c.thread === 'sidepanel-ux').id);
const confirmedPanel = { ...projectWork[0], state: 'Verified by outside Judge vega (#4103)' };
const [attestedPanel] = boardFor([confirmedPanel], panelEvents);
assert.deepEqual([attestedPanel.lane, attestedPanel.judgedBy, attestedPanel.verifiedBy], ['done', idByHandle.get('vega'), idByHandle.get('vega')]);
const [roomOnlyPanel] = boardFor([confirmedPanel], panelEvents.slice(0, 2));
assert.deepEqual([roomOnlyPanel.lane, roomOnlyPanel.judgedBy, roomOnlyPanel.verifiedBy], ['done', null, 'room']);
for (const frame of distillVisualBeats(panelEvents, { idByHandle, boardCards: JSON.parse(JSON.stringify(projectCards)) })) {
  assert.equal(frame.cardId, panelId, 'A wire-round-tripped project row must keep its topic and file routing');
}
const panelSummary = { ...transfer, eventId: 4102, thread: 'sidepanel-ux', artifact: 'ui/swarm-ui.mjs' };
const summaryProject = boardFor([], [], { room: { work: projectWork, handoffs: [panelSummary] } });
assert.equal(summaryProject.length, 2, 'A summarized journal handoff should join the same project row');
assert.equal(summaryProject.find(c => c.id === panelId)?.lane, 'review');
const adjacentPanel = { ...projectWork[0], task: 'Export panel (#sidepanel-ux)', artifact: 'ui/export.mjs' };
const sharedTopic = [...projectWork, adjacentPanel];
for (const maxCards of [1, 3]) {
  const cards = boardFor(sharedTopic, panelEvents, { maxCards });
  assert.equal(cards.find(c => c.id === panelId)?.lane, 'done',
    'An independent row on the same thread must preserve its sibling’s (thread, artifact) match');
  for (const frame of distillVisualBeats(panelEvents, { idByHandle, boardCards: JSON.parse(JSON.stringify(cards)) })) {
    assert.equal(frame.cardId, panelId);
  }
}
for (const row of [
  { ...projectWork[0], state: 'Queued (#state-topic)' },
  { ...projectWork[0], state: 'Queued (`#state-topic`)' },
]) {
  assert.equal(boardFor([row])[0].thread, 'state-topic');
  assert.equal(boardFor([{ ...row, thread: 'explicit-topic' }])[0].thread, 'explicit-topic');
}
assert.equal(boardFor([{ ...projectWork[0], task: 'Review the panel (#4100)', state: 'Queued (#4101)' }])[0].thread, '');

// An independent report can close only work that reached review.
for (const [state, lane] of [['Queued', 'todo'], ['Doing (#4299)', 'doing']]) {
  const work = [{ ...boardWork[0], state }];
  const premature = boardEvent(4300, 'vega', `Verified the parser. ${parserArtifact}`, 'nida');
  const [live] = boardFor(work, [premature]);
  assert.deepEqual([live.lane, live.verifiedBy], [lane, null], `Peer closed ${lane} work`);
  const [frame] = distillVisualBeats([premature], { idByHandle, boardCards: [live] });
  assert.deepEqual([frame.boardAt[0].lane, frame.boardAt[0].verifiedBy], [lane, null]);
  const fast = distillFastBeat(premature, { idByHandle, boardCards: structuredClone(boardFor(work)) });
  assert.notEqual(fast.targetLane, 'done');
}

// The owner, an input helper, and a distinct fix author all worked on the same submission.
const contributionWork = [boardWork[0]];
const contributionEvents = [
  boardEvent(4301, 'nida', `OPEN HELP REQUEST: Supply the missing parser input. ${parserArtifact}`, 'vega', { intent: 'request' }),
  boardEvent(4302, 'vega', 'Claiming the parser input.', 'nida', { reply_to: 4301 }),
  boardEvent(4303, 'zeno', `Fixed the empty case. ${parserArtifact}`, 'nida'),
  boardEvent(4304, 'nida', `HANDOFF: Review the completed parser. ${parserArtifact}`, 'orion'),
];
for (const author of ['nida', 'vega', 'zeno', 'orion']) {
  const pass = boardEvent(4305, author, `Verified the parser. ${parserArtifact}`, author === 'nida' ? 'orion' : 'nida');
  const events = [...contributionEvents, pass];
  const cards = boardFor(contributionWork, events);
  const expected = author === 'orion' ? ['done', 'room/orion'] : ['review', null];
  assert.deepEqual([cards[0].lane, cards[0].verifiedBy], expected, `Eligibility of ${author}`);
  const [atPass] = distillVisualBeats(events, { idByHandle, boardCards: structuredClone(cards) }).at(-1).boardAt;
  assert.deepEqual([atPass.lane, atPass.verifiedBy], expected);
  const offered = boardFor(contributionWork, contributionEvents);
  for (const boardCards of [offered, JSON.parse(JSON.stringify(offered))]) {
    const beat = distillFastBeat(pass, { idByHandle, boardCards });
    assert.equal(beat?.targetLane === 'done', author === 'orion', `Stream eligibility of ${author}`);
  }
}

// Claiming only a review preserves independence. A combined review and implementation request does not.
for (const [requestText, eligible] of [
  ['Review the parser.', true],
  ['Review and fix the parser.', false],
  ['Review the parser and supply missing input.', false],
]) {
  const request = boardEvent(4320, 'nida', `OPEN HELP REQUEST: ${requestText} ${parserArtifact}`, 'zeno', { intent: 'request' });
  const claim = boardEvent(4321, 'zeno', 'Claiming the request.', 'nida', { reply_to: 4320 });
  const offer = boardEvent(4322, 'nida', `HANDOFF: Ready for review. ${parserArtifact}`, 'zeno');
  const pass = boardEvent(4323, 'zeno', `Verified the parser. ${parserArtifact}`, 'nida');
  const events = [request, claim, offer, pass];
  const [fromJournal] = boardFor(contributionWork, events);
  assert.equal(fromJournal.verifiedBy, eligible ? 'room/zeno' : null, requestText);
  const { openRequests } = summarizeCollaboration({ roster, events: [request, claim] });
  assert.equal(openRequests[0].claimedBy, 'zeno');
  const room = { work: contributionWork, openRequests };
  const [fromSummary] = boardFor([], [offer, pass], { room });
  assert.equal(fromSummary.verifiedBy, eligible ? 'room/zeno' : null, `Claim from room summary: ${requestText}`);
  const summarized = boardFor([], [offer], { room });
  const fast = distillFastBeat(pass, { idByHandle, boardCards: JSON.parse(JSON.stringify(summarized)) });
  assert.equal(fast?.targetLane === 'done', eligible, `Detached summary: ${requestText}`);
}

// A room's dated review checkpoint retains evidence of earlier contributions.
const roomReview = [{ ...boardWork[0], state: 'In review (#4304)' }];
const acceptanceAfterCheckpoint = boardEvent(4305, 'zeno', `All checks passed. ${parserArtifact}`, 'nida');
const checkpointEvents = [contributionEvents[2], acceptanceAfterCheckpoint];
const checkedCards = boardFor(roomReview, checkpointEvents);
assert.deepEqual([checkedCards[0].lane, checkedCards[0].verifiedBy], ['review', null]);
const [checkedFrame] = distillVisualBeats(checkpointEvents, { idByHandle, boardCards: structuredClone(checkedCards) }).at(-1).boardAt;
assert.deepEqual([checkedFrame.lane, checkedFrame.verifiedBy], ['review', null]);

// Reassigning a task keeps its prior owner in the set of contributors.
const transferredEvents = [
  boardEvent(4310, 'orion', `[task: ${boardWork[0].task}] ${parserArtifact}`, 'vega', { intent: 'request' }),
  boardEvent(4311, 'vega', `HANDOFF: Review the parser. ${parserArtifact}`, 'nida'),
  boardEvent(4312, 'nida', `Verified the parser. ${parserArtifact}`, 'vega', { reply_to: 4311 }),
];
const [transferred] = boardFor(contributionWork, transferredEvents);
assert.deepEqual([transferred.ownerId, transferred.lane, transferred.verifiedBy], ['room/vega', 'review', null]);

// A later fix by an earlier reviewer cannot change the evidence available at acceptance time.
const laterContribution = [
  boardEvent(4313, 'nida', `HANDOFF: Review the parser. ${parserArtifact}`, 'zeno'),
  boardEvent(4314, 'zeno', `Verified the parser. ${parserArtifact}`, 'nida', { reply_to: 4313 }),
  boardEvent(4315, 'zeno', `Fixed a new parser issue. ${parserArtifact}`, 'nida'),
];
const afterLaterFix = boardFor(contributionWork, laterContribution);
const priorAcceptanceFrame = distillVisualBeats(laterContribution, { idByHandle,
  boardCards: JSON.parse(JSON.stringify(afterLaterFix)) }).find(beat => beat.seq === 4314);
assert.deepEqual([priorAcceptanceFrame.boardAt[0].lane, priorAcceptanceFrame.boardAt[0].verifiedBy], ['done', 'room/zeno']);

// One deliverable goes through a self-report, two handoffs and a delayed acceptance of the first.
const reviewEvents = [
  boardEvent(4101, 'vega', `Fixed the parser fixture. ${parserArtifact}`, 'nida'),
  boardEvent(4102, 'nida', 'OPEN HELP REQUEST: Which input format?', 'vega', { intent: 'request', reply_to: 4101 }),
  boardEvent(4103, 'nida', `PARSER_OK. ${parserArtifact}`, 'zeno'),
  boardEvent(4104, 'nida', `HANDOFF: Review the parser. ${parserArtifact}`, 'zeno'),
  boardEvent(4105, 'zeno', 'Rework needed: the final row is missing.', 'nida', { reply_to: 4104 }),
  boardEvent(4106, 'nida', `HANDOFF: Review the revised parser. ${parserArtifact}`, 'zeno'),
  boardEvent(4107, 'zeno', 'Verified the parser.', 'nida', { reply_to: 4104 }),
  boardEvent(4108, 'zeno', 'Verified the revised parser.', 'nida', { reply_to: 4106 }),
];
const reviewStates = [
  ['doing', null, 0, null, 4101],
  ['doing', 'input', 0, null, 4102],
  ['review', 'review', 0, null, 4103],
  ['review', 'review', 0, null, 4104],
  ['doing', 'rework', 1, null, 4105],
  ['review', 'review', 1, null, 4106],
  ['review', 'review', 1, null, 4106],
  ['done', null, 1, 'room/zeno', 4108],
];
function assertReviewState(card, index) {
  const seq = reviewEvents[index].id;
  assert.deepEqual([card.lane, card.waitingOn, card.reworkCount, card.verifiedBy, card.updatedSeq], reviewStates[index], `Card at #${seq}`);
  assert.equal(card.ownerId, 'room/nida');
  assert.equal(card.hasDeliverable, true);
  if (seq === 4102) assert.deepEqual([card.awaitingId, card.badge], ['room/vega', '?']);
  if ([4104, 4106, 4107].includes(seq)) assert.equal(card.awaitingId, 'room/zeno');
  if (seq === 4105) assert.deepEqual([card.awaitingId, card.badge], ['room/nida', '!']);
  if (seq === 4101 || seq === 4108) assert.equal(card.awaitingId, null);
}
for (const [index] of reviewEvents.entries()) {
  const live = boardFor([boardWork[0]], reviewEvents.slice(0, index + 1));
  assert.equal(live.length, 1);
  assertReviewState(live[0], index);
}
const prematurePass = boardEvent(4106, 'zeno', `All checks passed. ${parserArtifact}`, 'nida');
const [stillInRework] = boardFor([boardWork[0]], [...reviewEvents.slice(0, 5), prematurePass]);
assertReviewState(stillInRework, 4);

const staleFinding = boardEvent(4107, 'zeno', 'Rework needed: missing column.', 'nida', { reply_to: 4104 });
const staleFindingEvents = [...reviewEvents.slice(0, 6), staleFinding];
const adjudicated = boardFor([boardWork[0]], staleFindingEvents);
assertReviewState(adjudicated[0], 5);
const staleFrame = distillVisualBeats(staleFindingEvents, { idByHandle, boardCards: structuredClone(adjudicated) }).at(-1);
assert.equal(staleFrame.seq, staleFinding.id);
assert.equal(staleFrame.targetLane, undefined);
assertReviewState(staleFrame.boardAt[0], 5);

// A new finding reopens completed work. Redelivery of acceptance for the earlier handoff cannot close it again.
const newFinding = boardEvent(4111, 'zeno', `Found a regression. ${parserArtifact}`, 'nida');
const oldAcceptance = boardEvent(4112, 'zeno', 'Verified the parser.', 'nida', { reply_to: 4106 });
const reopenedEvents = [...reviewEvents, newFinding, oldAcceptance];
const reopenedCards = boardFor([boardWork[0]], reopenedEvents);
assert.notEqual(reopenedCards[0].lane, 'done');
assert.equal(reopenedCards[0].verifiedBy, null);
assert.equal(reopenedCards[0].updatedSeq, newFinding.id);
const reopenedFrames = distillVisualBeats(reopenedEvents, { idByHandle, boardCards: structuredClone(reopenedCards) });
assert.equal(reopenedFrames.find(frame => frame.seq === 4108).boardAt[0].verifiedBy, 'room/zeno');
assert.equal(reopenedFrames.at(-1).targetLane, undefined);
assert.equal(reopenedFrames.at(-1).boardAt[0].verifiedBy, null);

// A passing self-report after rework still leaves a fresh handoff outstanding, including after a bridge round trip.
const selfPass = boardEvent(4113, 'nida', `All checks passed. ${parserArtifact}`, 'zeno');
const pendingRework = boardFor([boardWork[0]], [...reviewEvents.slice(0, 5), selfPass]);
const unlinkedPeerPass = boardEvent(4114, 'zeno', `All checks passed. ${parserArtifact}`, 'nida');
for (const boardCards of [pendingRework, JSON.parse(JSON.stringify(pendingRework))]) {
  assert.equal(boardCards[0].lane, 'review');
  assert.equal(distillFastBeat(unlinkedPeerPass, { idByHandle, boardCards })?.targetLane, undefined);
}
const reviewCards = JSON.parse(JSON.stringify(boardFor([boardWork[0]], reviewEvents)));
const receipt = boardEvent(4109, 'zeno', 'Confirmed receipt.', 'nida', { reply_to: 4106 });
assert.equal(boardFor([boardWork[0]], [...reviewEvents.slice(0, 6), receipt])[0].verifiedBy, null);
const assistingClaim = boardEvent(4103, 'vega', 'Claiming the question.', 'nida', { reply_to: 4102 });
const [awaitingHelp] = boardFor([boardWork[0]], [...reviewEvents.slice(0, 2), assistingClaim]);
assert.deepEqual([awaitingHelp.lane, awaitingHelp.ownerId, awaitingHelp.waitingOn, awaitingHelp.awaitingId],
  ['doing', 'room/nida', 'input', 'room/vega']);
const reviewFrames = distillVisualBeats(reviewEvents, { idByHandle, boardCards: reviewCards });
for (const seq of [4102, 4103, 4104, 4105, 4106, 4108]) {
  const frame = reviewFrames.find(beat => beat.seq === seq);
  assert.ok(frame, `Missing review evidence #${seq}`);
  assertReviewState(frame.boardAt[0], reviewEvents.findIndex(event => event.id === seq));
  assert.equal(frame.targetLane, frame.boardAt[0].lane);
}
const streamingReview = { idByHandle, boardCards: structuredClone(boardFor([boardWork[0]])) };
for (const [index, event] of reviewEvents.entries()) {
  const fast = distillFastBeat(event, streamingReview);
  assert.equal(fast?.targetLane, event.id === 4107 ? undefined : reviewStates[index][0], `Fast path at #${event.id}`);
}
for (const body of ['Verified.', 'All checks passed.', 'PARSER_OK']) {
  const ownerReport = boardEvent(4109, 'nida', `${body} ${parserArtifact}`, 'zeno');
  const [card] = boardFor([boardWork[0]], [ownerReport]);
  assert.deepEqual([card.lane, card.waitingOn, card.verifiedBy], ['review', 'review', null], body);
}
for (const body of ['[task: Work on notes]', 'HANDOFF: Ready.', 'OPEN HELP REQUEST: Inspect the notes.']) {
  const selfNote = boardEvent(4110, 'nida', `${body} ${parserArtifact}`, 'nida', { intent: 'request' });
  const events = [selfNote];
  const base = projectHcomState({ room: 'test', roster, events });
  const model = enrichProjectedWithRoom(base, { collaboration: summarizeCollaboration({ roster, events }) });
  assert.deepEqual(boardFor([], events, { room: model.room, agents: model.agents }), [], body);
}

const cardStory = [
  ['dispatch', 'todo', boardEvent(201, 'orion', `[task: Review the parser] ${parserArtifact}`, 'nida', { intent: 'request' })],
  ['help', 'todo', boardEvent(202, 'nida', `OPEN HELP REQUEST: Review the empty input case. ${parserArtifact}`, 'zeno', { intent: 'request' })],
  ['claim', 'doing', boardEvent(203, 'zeno', 'Claiming the open request.', 'nida', { intent: 'ack', reply_to: '202' })],
  ['finding', 'review', boardEvent(204, 'zeno', `Found a reproducible issue. ${parserArtifact}`, 'nida')],
  ['fix', 'doing', boardEvent(205, 'nida', `Fixed the empty input handling. ${parserArtifact}`, 'zeno')],
  ['handoff', 'review', boardEvent(206, 'nida', `HANDOFF: Ready for review. ${parserArtifact}`, 'zeno')],
  ['verified', 'done', boardEvent(207, 'zeno', `All checks passed. ${parserArtifact}`, 'nida', { reply_to: '206' })],
];
const boardEvents = cardStory.map(([, , event]) => event);
const routedCards = boardFor(boardWork, boardEvents);
const cardBeats = distillVisualBeats(boardEvents, { idByHandle, boardCards: routedCards });
for (const [kind, lane, event] of cardStory) {
  const beat = cardBeats.find(b => b.seq === event.id);
  assert.equal(beat?.beatKind, kind);
  assert.equal(beat.cardId, parserId, `Wrong card for ${kind}`);
  assert.equal(beat.targetLane, lane, `Wrong lane for ${kind}`);
}
assert.equal(routedCards.find(c => c.id === parserId)?.lane, 'done');
assert.equal(routedCards.find(c => c.id === routerId)?.lane, 'todo');

// A shared thread and generic success report cannot identify either task.
const ambiguous = boardEvent(210, 'vega', 'All checks passed.', 'orion');
const noMatch = boardFor(boardWork, [ambiguous]);
assert.ok(noMatch.every(card => card.lane === 'todo'));
const [unboundBeat] = distillVisualBeats([ambiguous], { idByHandle, boardCards: noMatch });
assert.equal(unboundBeat.beatKind, 'verified');
assert.equal(unboundBeat.cardId ?? null, null);
assert.equal(unboundBeat.targetLane ?? null, null);
const wrongClaim = boardEvent(211, 'zeno', 'Claiming the open request.', 'nida', { intent: 'ack', reply_to: '999' });
const unlinkedEvents = [boardEvents[1], wrongClaim];
const unlinkedCards = boardFor(boardWork, unlinkedEvents);
assert.ok(unlinkedCards.every(card => card.lane === 'todo'));
const unlinkedClaim = distillVisualBeats(unlinkedEvents, { idByHandle, boardCards: unlinkedCards }).find(beat => beat.seq === 211);
assert.equal(unlinkedClaim?.targetLane ?? null, null, 'Unlinked claim moved a card');

// Hiding one candidate is a display decision. It cannot disambiguate an event.
const cappedCards = JSON.parse(JSON.stringify(boardFor(boardWork, [ambiguous], { maxCards: 1 })));
assert.equal(cappedCards.length, 1);
assert.equal(cappedCards[0].lane, 'todo');
const [cappedBeat] = distillVisualBeats([ambiguous], { idByHandle, boardCards: cappedCards });
assert.equal(cappedBeat.cardId ?? null, null);
assert.equal(cappedBeat.targetLane ?? null, null);

const canvasWork = [{ task: 'Work stage-canvas', owner: 'nida', state: 'Queued', thread: 't1', artifact: 'adapter/stage-canvas.mjs' }];
const competingPosts = [
  boardEvent(3, 'vega', 'HANDOFF: Review this. [artifact: adapter/json-reader.mjs]', 'nida', { thread: 't1' }),
  boardEvent(16, 'orion', 'HANDOFF: Review this.', 'zeno', { thread: 't1' }),
  boardEvent(20, 'nida', '[task: Fix signal]', 'orion', { thread: 't4', intent: 'request' }),
];
const visiblePosts = boardFor(canvasWork, competingPosts, { maxCards: 2 });
assert.equal(visiblePosts.length, 2);
const replayPosts = boardCards => distillVisualBeats(competingPosts, { idByHandle, boardCards });
assert.deepEqual(replayPosts(visiblePosts), replayPosts(JSON.parse(JSON.stringify(visiblePosts))),
  'Serializing a capped board changed its historical routing');

for (const [artifact, body] of [['', 'All checks passed.'], ['adapter/common.mjs', 'Verified. [artifact: adapter/common.mjs]']]) {
  const overlapping = boardWork.map(row => ({ ...row, artifact, thread: 'adapter', state: 'doing' }));
  const report = boardEvent(213, 'vega', body, 'orion');
  for (const maxCards of [1, 2]) {
    const visible = JSON.parse(JSON.stringify(boardFor(overlapping, [report], { maxCards })));
    assert.ok(visible.every(card => card.lane === 'doing'));
    const [beat] = distillVisualBeats([report], { idByHandle, boardCards: visible });
    assert.equal(beat.cardId ?? null, null, 'A capped shared definition must retain its original ambiguity');
  }
}
const scoped = [{ ...boardWork[0], thread: 'room-parser', state: 'In review (#213)' }];
const scopedReport = boardEvent(214, 'vega', 'All checks passed.', 'nida', { thread: 'room-parser' });
const scopedCards = boardFor(scoped, [scopedReport]);
assert.equal(scopedCards[0].lane, 'done');
assert.equal(distillVisualBeats([scopedReport], { idByHandle, boardCards: scopedCards })[0].cardId, scopedCards[0].id);

const fallbackAgents = [
  { id: 'room/nida', name: 'nida', task: 'Review server queues', artifact: 'server/queue-parser.mjs', state: 'listening' },
  { id: 'room/zeno', name: 'zeno', task: 'Port the mobile queue parser', artifact: 'mobile/queue-parser.mjs', state: 'active' },
];
const fallbackCards = distillBoardCards({ agents: fallbackAgents, idByHandle });
assert.equal(new Set(fallbackCards.map(card => card.id)).size, 2);
assert.deepEqual(new Set(fallbackCards.map(card => card.ownerId)), new Set(['room/nida', 'room/zeno']));
const distinctReports = fallbackAgents.map((a, index) => boardEvent(215 + index, a.name, `Fixed the issue. [artifact: ${a.artifact}]`, 'orion'));
const distinctBeats = distillVisualBeats(distinctReports, { idByHandle, boardCards: fallbackCards });
assert.equal(distinctBeats.length, 2);
for (const beat of distinctBeats) {
  assert.equal(fallbackCards.find(c => c.id === beat.cardId)?.ownerId, beat.fromId);
  assert.equal(beat.targetLane, 'doing');
}

const filesTogether = boardEvent(217, 'vega', `Verified both. ${parserArtifact} [artifact: adapter/journal-router.mjs]`, 'orion');
const twoCandidates = boardFor(boardWork, [filesTogether]);
assert.ok(twoCandidates.every(card => card.lane === 'todo'));
const [combinedReport] = distillVisualBeats([filesTogether], { idByHandle, boardCards: twoCandidates });
assert.equal(combinedReport.targetLane ?? null, null);

const directHandoff = boardEvent(220, 'nida', `HANDOFF: Please review. ${parserArtifact}`, 'zeno');
for (const [author, ref] of [['zeno', '220:INVALID'], ['nida', '220'], ['vega', '220']]) {
  const reply = boardEvent(221, author, `All checks passed. ${parserArtifact}`, 'nida', { reply_to: ref });
  const events = [directHandoff, reply];
  const cards = boardFor(boardWork, events);
  assert.equal(cards.find(c => c.id === parserId).lane, 'review', `Unverified handoff acceptance from ${author} (${ref})`);
  const beat = distillVisualBeats(events, { idByHandle, boardCards: cards }).find(b => b.seq === reply.id);
  assert.equal(beat?.targetLane ?? null, null);
}

for (const [body, subject] of [
  ['Can you review queue latency?', /queue|latency/i],
  ['I believe duplicate deliveries need investigation.', /duplicat|deliver/i],
]) {
  const event = boardEvent(225, 'orion', `OPEN HELP REQUEST: ${body}`, 'nida', { intent: 'request' });
  const [card] = boardFor([], [event]);
  assert.match(card.title, subject);
  assert.doesNotMatch(card.title, /\b(?:can you|i believe)\b/i);
  assert.ok(card.title.length <= 18);
}

assert.deepEqual(summarizeBoardProgress(), { total: 0, todo: 0, doing: 0, review: 0, done: 0, blocked: 0, pct: 0 });
const progressExamples = [
  ['todo', 0], ['todo', 10], ['todo', 15, '?'], ['doing', 50], ['doing', 65],
  ['review', 75, '!'], ['review', 85, '⇄'], ['done', 100, '✓'],
].map(([lane, progress, badge = null]) => ({ lane, progress, badge }));
assert.deepEqual(summarizeBoardProgress(progressExamples), { total: 8, todo: 3, doing: 2, review: 2, done: 1, blocked: 2, pct: 50 });
assert.equal(summarizeBoardProgress(progressExamples.slice(1, 3)).pct, 13);

const progressStory = [
  ['sync', 'todo', 0, boardEvent(301, 'orion', 'Room opened.', 'nida', { thread: 'lobby' })],
  ['help', 'todo', 15, boardEvent(302, 'nida', `OPEN HELP REQUEST: Review the empty case. ${parserArtifact}`, 'zeno', { intent: 'request' })],
  ['claim', 'doing', 50, boardEvent(303, 'zeno', 'Claiming the open request.', 'nida', { intent: 'ack', reply_to: '302' })],
  ['finding', 'review', 75, boardEvent(304, 'vega', `Found a reproducible issue. ${parserArtifact}`, 'zeno')],
  ['fix', 'doing', 65, boardEvent(305, 'zeno', `Fixed the empty input handling. ${parserArtifact}`, 'nida')],
  ['handoff', 'review', 85, boardEvent(306, 'zeno', `HANDOFF: Ready for review. ${parserArtifact}`, 'vega')],
  ['verified', 'done', 100, boardEvent(307, 'vega', `All checks passed. ${parserArtifact}`, 'zeno', { reply_to: '306' })],
  ['finding', 'review', 75, boardEvent(308, 'vega', `Found a regression after verification. ${parserArtifact}`, 'zeno')],
];
const progressEvents = progressStory.map(([, , , event]) => event);
const progressCards = JSON.parse(JSON.stringify(boardFor([], progressEvents)));
assert.equal(progressCards.length, 1);
assert.equal(progressCards[0].progress, 75);
const originalProgressCards = structuredClone(progressCards);
const progressBeats = distillVisualBeats(progressEvents, { idByHandle, boardCards: progressCards });
assert.deepEqual(progressCards, originalProgressCards, 'Replay mutated the supplied final board');
assert.deepEqual(progressBeats.map(b => b.seq), progressEvents.map(e => e.id));
for (const [index, [kind, lane, progress, event]] of progressStory.entries()) {
  const beat = progressBeats[index];
  assert.equal(beat.beatKind, kind);
  assert.deepEqual(beat.boardAt.map(c => c.id), [progressCards[0].id]);
  const [card] = beat.boardAt;
  assert.deepEqual([card.lane, card.progress], [lane, progress], `Board at #${event.id}`);
  assert.equal(card.ownerId, event.id < 303 ? null : idByHandle.get('zeno'));
  if (event.id < 304) assert.equal(card.reviewerId, null, 'Future reviewer leaked into a historical frame');
  if (event.id === 301) assert.equal(card.badge, null);
  assert.deepEqual(beat.summary, summarizeBoardProgress(beat.boardAt));
  assert.equal(beat.summary.pct, progress);
  const speaker = beat.agentsAt.find(a => a.id === beat.fromId);
  assert.equal(speaker?.state, kind === 'help' ? 'blocked' : 'active', `Speaker at #${event.id}`);
  if (event.id < 303) assert.deepEqual(beat.agentsAt.map(a => a.id), [beat.fromId]);
  for (const agent of beat.agentsAt) {
    assert.ok(Object.hasOwn(agent, 'glyph') && Object.hasOwn(agent, 'activeCardId'));
    assert.equal(typeof agent.progress, 'number');
    assert.notEqual(agent.state, 'done');
  }
  if (kind === 'handoff') {
    const reviewer = beat.agentsAt.find(a => a.id === idByHandle.get('vega'));
    assert.deepEqual([reviewer?.state, reviewer?.glyph, reviewer?.activeCardId, reviewer?.progress], ['active', 'search', card.id, 85]);
  }
}
assert.notStrictEqual(progressBeats[0].boardAt, progressBeats.at(-1).boardAt);
for (const [index, [, lane, progress]] of progressStory.entries()) {
  if (index === 0) continue; // The help post introduces this card.
  const [current] = boardFor([], progressEvents.slice(0, index + 1));
  assert.deepEqual([current.lane, current.progress], [lane, progress], `Live card at #${progressEvents[index].id}`);
}
const workingEvents = [...progressEvents.slice(0, 3), boardEvent(309, 'orion', 'Room update.', 'nida', { thread: 'lobby' })];
const workingBeat = distillVisualBeats(workingEvents, { idByHandle, boardCards: boardFor([], workingEvents) }).at(-1);
const workingOwner = workingBeat.agentsAt.find(a => a.id === idByHandle.get('zeno'));
assert.deepEqual([workingOwner?.state, workingOwner?.activeCardId, workingOwner?.progress], ['active', progressCards[0].id, 50]);

// A later room brief may declare both rows done. Only an explicit sequence can date that fact.
const datedWork = boardWork.map((row, i) => ({ ...row, state: i ? 'Done' : 'Done (#307)' }));
const datedCards = JSON.parse(JSON.stringify(boardFor(datedWork)));
const [datedParserId, undatedRouterId] = datedWork.map(row => boardFor([row])[0].id);
const datedParser = datedCards.find(card => card.id === datedParserId);
const undatedRouter = datedCards.find(card => card.id === undatedRouterId);
assert.deepEqual([datedParser.lane, datedParser.verifiedBy, datedParser.updatedSeq], ['done', 'room', 307]);
assert.deepEqual([undatedRouter.lane, undatedRouter.waitingOn, undatedRouter.verifiedBy], ['review', 'review', null]);
const datedBeats = distillVisualBeats([
  boardEvent(306, 'vega', 'Opening the room.', 'orion', { thread: 'morning' }),
  boardEvent(308, 'orion', 'Room update.', 'nida', { thread: 'evening' }),
], { idByHandle, boardCards: datedCards });
assert.deepEqual(datedBeats.map(b => b.seq), [306, 308]);
for (const beat of datedBeats) {
  assert.equal(beat.boardAt.length, 2);
  const dated = beat.boardAt.find(c => c.id === datedParserId);
  const undated = beat.boardAt.find(c => c.id === undatedRouterId);
  assert.deepEqual([dated.lane, dated.progress], beat.seq < 307 ? ['todo', 10] : ['done', 100]);
  assert.equal(dated.verifiedBy, beat.seq < 307 ? null : 'room');
  assert.deepEqual([undated.lane, undated.progress], ['todo', 10]);
  assert.equal(beat.summary.pct, beat.seq < 307 ? 10 : 55);
}

const checkpointWork = [{ ...boardWork[0], state: 'Verified (#4200)' }];
const findingAfterCheckpoint = boardEvent(4201, 'zeno', `Found a regression. ${parserArtifact}`, 'nida');
const [reopened] = boardFor(checkpointWork, [findingAfterCheckpoint]);
assert.notEqual(reopened.lane, 'done');
assert.equal(reopened.verifiedBy, null);
assert.equal(reopened.updatedSeq, 4201);

const topicWork = [{ task: 'Review parser', owner: 'nida', thread: 'adapter', state: 'Queued' }];
const beforeRetirement = boardEvent(4210, 'nida', 'Fixed the empty input case.', 'zeno');
const afterRetirement = boardEvent(4212, 'zeno', 'Verified the parser.', 'nida');
for (const [state, marker] of [
  ['Cancelled (#4211)', null], ['Superseded (#4211)', null],
  ['Queued', 'CANCELLED: Replaced by the shared parser.'], ['Queued', '[cancelled] Replaced by the shared parser.'],
]) {
  const events = [beforeRetirement];
  if (marker) events.push(boardEvent(4211, 'nida', marker, 'orion'));
  events.push(afterRetirement);
  const retired = boardFor([{ ...topicWork[0], state }], events);
  assert.equal(retired[0].lane, 'cancelled', marker || state);
  assert.deepEqual([retired[0].waitingOn, retired[0].awaitingId, retired[0].verifiedBy, retired[0].updatedSeq], [null, null, null, 4211]);
  assert.deepEqual(summarizeBoardProgress(retired), summarizeBoardProgress([]));
  const frames = distillVisualBeats(events, { idByHandle, boardCards: structuredClone(retired) });
  const before = frames.find(beat => beat.seq === beforeRetirement.id);
  assert.equal(before?.boardAt[0].lane, 'doing');
  assert.equal(before.summary.total, 1);
  const after = frames.find(beat => beat.seq === afterRetirement.id);
  assert.equal(after?.boardAt[0].lane, 'cancelled');
  assert.equal(after.summary.total, 0);
}

// With one visible slot, retiring the featured card frees the slot only from the retirement event onward.
const rotationWork = boardWork.map((row, i) => ({ ...row, thread: i ? 'router' : 'parser', state: 'Queued' }));
const rotationEvents = [
  boardEvent(1, 'nida', `HANDOFF: Review the parser. ${parserArtifact}`, 'zeno', { thread: 'parser' }),
  boardEvent(2, 'nida', 'CANCELLED: The parser was superseded.', 'orion', { thread: 'parser' }),
];
const [rotatingParserId, rotatingRouterId] = rotationWork.map(row => boardFor([row])[0].id);
const rotated = boardFor(rotationWork, rotationEvents, { maxCards: 1 });
assert.deepEqual(rotated.map(card => card.id), [rotatingRouterId]);
for (const boardCards of [rotated, JSON.parse(JSON.stringify(rotated))]) {
  const frames = distillVisualBeats(rotationEvents, { idByHandle, boardCards });
  assert.deepEqual(frames.map(frame => [frame.seq, frame.boardAt.map(card => [card.id, card.lane])]), [
    [1, [[rotatingParserId, 'review']]], [2, [[rotatingRouterId, 'todo']]],
  ]);
}

// The replacement path in a retirement explanation is not its target. A new
// assignment may reuse the retired deliverable without reviving the old card.
const retiredWithPath = boardEvent(2, 'nida', 'CANCELLED: Replaced by adapter/journal-router.mjs.', 'orion', { thread: 'parser' });
const newAssignment = boardEvent(3, 'orion', `[task: Replacement implementation] ${parserArtifact}`, 'nida', { intent: 'request', thread: 'parser' });
const replacement = boardFor(rotationWork, [rotationEvents[0], retiredWithPath, newAssignment]);
assert.equal(replacement.find(c => c.id === rotatingParserId).lane, 'cancelled');
assert.equal(replacement.find(c => c.id === rotatingRouterId).lane, 'todo');
assert.equal(replacement.find(c => c.id.startsWith('post-3.')).lane, 'todo');

// The room certifies the outstanding handoff. A later finding on that handoff reopens it.
const attested = [{ ...rotationWork[0], state: 'Verified (#2)' }];
const lateFinding = boardEvent(3, 'zeno', 'Rework needed: missing row.', 'nida', { thread: 'parser', reply_to: 1 });
assert.equal(boardFor(attested, [rotationEvents[0]])[0].verifiedBy, 'room');
assert.equal(boardFor(attested, [rotationEvents[0], lateFinding])[0].verifiedBy, null);

// The summary dates the original request and handoff, but gives no sequence for the later claim.
const summaryCards = boardFor([], [], { room: { openRequests: [claimed], handoffs: [transfer] } });
assert.equal(summaryCards.length, 2);
const liveRequest = summaryCards.find(c => c.lane === 'doing');
const liveHandoff = summaryCards.find(c => c.lane === 'review');
assert.deepEqual([liveRequest?.ownerId, liveRequest?.progress], ['room/zeno', 50]);
assert.deepEqual([liveHandoff?.ownerId, liveHandoff?.reviewerId], ['room/nida', 'room/zeno']);
const [namedDeliverable] = boardFor([], [], { room: { handoffs: [{ ...summaryOnly, artifact: 'review transcript' }] } });
assert.deepEqual([namedDeliverable.hasDeliverable, namedDeliverable.waitingOn, namedDeliverable.awaitingId], [true, 'review', 'room/zeno']);
const summaryEvents = [9, 15, 25].map(seq => boardEvent(seq, 'orion', 'Room update.', 'vega', { thread: `lobby-${seq}` }));
const summaryBeats = distillVisualBeats(summaryEvents, { idByHandle, boardCards: JSON.parse(JSON.stringify(summaryCards)) });
assert.deepEqual(summaryBeats.map(b => b.seq), [9, 15, 25]);
for (const beat of summaryBeats) {
  const requestAt = beat.boardAt.find(c => c.id === liveRequest.id);
  const handoffAt = beat.boardAt.find(c => c.id === liveHandoff.id);
  assert.deepEqual([requestAt.lane, requestAt.badge, requestAt.ownerId, requestAt.progress],
    beat.seq < claimed.eventId ? ['todo', null, null, 0] : ['todo', '?', null, 15]);
  assert.deepEqual([handoffAt.lane, handoffAt.ownerId, handoffAt.reviewerId, handoffAt.progress],
    beat.seq < transfer.eventId ? ['todo', null, null, 0] : ['review', 'room/nida', 'room/zeno', 85]);
}

// A replay budget hides the first fix, while the board on the retained fix must include it.
const pairedFixes = boardWork.map((row, i) => boardEvent(320 + i, 'nida', `Fixed the issue. [artifact: ${row.artifact}]`, 'orion'));
const fixedCards = boardFor(boardWork, pairedFixes);
assert.ok(fixedCards.every(c => c.lane === 'doing' && c.progress === 65));
const compactFixes = distillVisualBeats(pairedFixes, { idByHandle, boardCards: fixedCards, maxBeats: 1 });
assert.deepEqual(compactFixes.map(b => b.seq), [321]);
assert.deepEqual(compactFixes[0].boardAt.map(c => c.progress), [65, 65]);
assert.deepEqual(compactFixes[0].summary, { total: 2, todo: 0, doing: 2, review: 0, done: 0, blocked: 0, pct: 65 });

assert.equal(typeof distillFastBeat, 'function', 'The bridge requires a single-event distillFastBeat export');

// A live board may carry the originating request, even when the instant update contains only its reply.
const fastHelp = progressEvents[1];
const fastClaim = progressEvents[2];
const openHelpCards = boardFor([], [fastHelp]);
const claimedBeat = distillFastBeat(fastClaim, { idByHandle, boardCards: openHelpCards });
assert.deepEqual([claimedBeat?.beatKind, claimedBeat?.cardId, claimedBeat?.targetLane],
  ['claim', openHelpCards[0].id, 'doing']);
const unrelatedClaim = { ...fastClaim, id: 310, data: { ...fastClaim.data, reply_to: '9999' } };
const unlinkedFastClaim = distillFastBeat(unrelatedClaim, { idByHandle, boardCards: openHelpCards });
assert.deepEqual([unlinkedFastClaim?.beatKind, unlinkedFastClaim?.cardId, unlinkedFastClaim?.targetLane], ['sync', undefined, undefined]);
const detachedCards = JSON.parse(JSON.stringify(openHelpCards));
assert.equal(distillFastBeat(fastClaim, { idByHandle, boardCards: detachedCards })?.cardId, undefined);
const liveOptions = { idByHandle, boardCards: JSON.parse(JSON.stringify(openHelpCards)) };
assert.equal(distillFastBeat(fastHelp, liveOptions)?.beatKind, 'help');
const liveClaim = distillFastBeat(fastClaim, liveOptions);
assert.deepEqual([liveClaim?.beatKind, liveClaim?.cardId], ['claim', openHelpCards[0].id]);
const conflictingHelp = { ...fastHelp, data: { ...fastHelp.data, text: 'Room notes only.' } };
assert.equal(distillFastBeat(conflictingHelp, liveOptions), null);
assert.equal(distillFastBeat(fastHelp, liveOptions), null, 'Redelivery restored a contradictory parent');
const disputedClaim = distillFastBeat(fastClaim, liveOptions);
assert.deepEqual([disputedClaim?.beatKind, disputedClaim?.cardId], ['sync', undefined]);
assert.equal(distillFastBeat({ db_reset: true }, liveOptions), null);
assert.equal(distillFastBeat(fastHelp, liveOptions)?.beatKind, 'help');
assert.equal(distillFastBeat(fastClaim, liveOptions)?.beatKind, 'claim');
distillFastBeat({ db_reset: true }, liveOptions);
assert.equal(distillFastBeat(fastClaim, liveOptions)?.beatKind, 'sync', 'Claim crossed a database reset');

// The source board still carries the request when the first streamed claim ages out of the event window.
for (let id = 500; id < 2501; id++) distillFastBeat({ ...syncEvent, id }, { idByHandle, boardCards: openHelpCards });
const lateClaim = distillFastBeat({ ...fastClaim, id: 2501 }, { idByHandle, boardCards: openHelpCards });
assert.deepEqual([lateClaim?.beatKind, lateClaim?.targetLane], ['sync', undefined]);

const handoffStream = { idByHandle, boardCards: structuredClone(initialCards) };
assert.equal(distillFastBeat(directHandoff, handoffStream)?.targetLane, 'review');
for (const [id, author, lane] of [[221, 'vega', undefined], [222, 'zeno', 'done']]) {
  const reply = boardEvent(id, author, `All checks passed. ${parserArtifact}`, 'nida', { reply_to: '220' });
  const { cardId, targetLane } = distillFastBeat(reply, handoffStream);
  assert.deepEqual([cardId, targetLane], [lane ? parserId : undefined, lane]);
}
const laterHelp = distillFastBeat({ ...boardEvents[1], id: 223 }, handoffStream);
assert.deepEqual([laterHelp?.beatKind, laterHelp?.targetLane], ['help', undefined], 'Help moved a verified card back to todo');

const offeredCards = boardFor(boardWork, [directHandoff]);
for (const [id, author, expected] of [[221, 'zeno', parserId], [222, 'vega', undefined]]) {
  const reply = boardEvent(id, author, `All checks passed. ${parserArtifact}`, 'nida', { reply_to: '220' });
  const instant = distillFastBeat(reply, { idByHandle, boardCards: offeredCards });
  assert.deepEqual([instant?.beatKind, instant?.cardId, instant?.targetLane], ['verified', expected, expected ? 'done' : undefined]);
}

for (const [kind, lane, event] of cardStory.filter(([kind]) => kind !== 'claim' && kind !== 'verified')) {
  const fast = distillFastBeat(event, { idByHandle, boardCards: initialCards });
  const [full] = distillVisualBeats([event], { idByHandle, boardCards: initialCards });
  assert.deepEqual([fast?.seq, fast?.fromId, fast?.toIds, fast?.beatKind, fast?.label, fast?.ts],
    [event.id, full.fromId, full.toIds, kind, full.label, event.ts]);
  assert.deepEqual([fast.cardId, fast.targetLane], [parserId, lane]);
}
const fastVerified = boardEvent(401, 'zeno', `All checks passed. ${parserArtifact}`, 'nida');
const timestamped = { ...fastVerified, ts: undefined, timestamp: fastVerified.ts };
const reviewReady = boardFor([{ ...boardWork[0], state: 'In review (#220) on #adapter' }, boardWork[1]]);
const verifiedBeat = distillFastBeat(timestamped, { idByHandle, boardCards: reviewReady });
assert.deepEqual([verifiedBeat?.beatKind, verifiedBeat?.cardId, verifiedBeat?.targetLane, verifiedBeat?.ts],
  ['verified', parserId, 'done', timestamped.timestamp]);
const fastUnbound = distillFastBeat(ambiguous, { idByHandle, boardCards: initialCards });
assert.deepEqual([fastUnbound?.beatKind, fastUnbound?.cardId, fastUnbound?.targetLane], ['verified', undefined, undefined]);

// A hidden assignment on the same thread still competes with the visible work row for a later generic report.
const currentTopic = { task: 'Track current topic', thread: 'work', artifact: 'bridge/current.mjs', owner: 'nida', state: 'Queued (#50)' };
const otherJob = boardEvent(1, 'orion', '[task: Other job] [artifact: adapter/other.mjs]', 'zeno', { thread: 'work', intent: 'request' });
const genericVerification = boardEvent(52, 'zeno', 'Verified the result.', 'nida', { thread: 'work' });
const fixedBoard = boardFor([currentTopic], [otherJob], { maxCards: 1 });
assert.deepEqual(fixedBoard.map(c => c.id), boardFor([currentTopic]).map(c => c.id));
const fixedOptions = { idByHandle, boardCards: fixedBoard };
const arrival = distillFastBeat(genericVerification, fixedOptions);
const replayedArrival = distillVisualBeats([otherJob, genericVerification], fixedOptions).find(b => b.seq === 52);
for (const beat of [arrival, replayedArrival]) {
  assert.deepEqual([beat?.beatKind, beat?.cardId, beat?.targetLane], ['verified', undefined, undefined]);
}

const fastSync = distillFastBeat(syncEvent);
assert.deepEqual([fastSync?.beatKind, fastSync?.fromId, fastSync?.toIds, fastSync?.cardId], ['sync', 'vega', ['orion'], undefined]);
const fastExternal = distillFastBeat(operatorDispatch, beatOptions);
assert.deepEqual([fastExternal?.beatKind, fastExternal?.fromId, fastExternal?.toIds], ['dispatch', null, ['room/nida']]);
for (const invalid of [
  null, { ...fastVerified, type: 'status' }, { ...fastVerified, id: 0 },
  { ...fastVerified, data: { ...fastVerified.data, from: 'zeno', delivered_to: ['zeno'] } },
  { ...fastVerified, instance: 'sys_zeno', data: { ...fastVerified.data, sender_kind: 'system' } },
]) assert.equal(distillFastBeat(invalid, beatOptions), null);

// A cached parse must not retain board-specific annotations or expose mutable arrays to callers.
const cacheInput = [structuredClone(fastVerified)];
const cacheRoster = new Map(idByHandle);
const annotateCached = () => distillVisualBeats(cacheInput, { idByHandle: cacheRoster, boardCards: reviewReady });
const [firstCached] = annotateCached();
assert.equal(firstCached.cardId, parserId);
firstCached.toIds.length = 0;
firstCached.boardAt[0].title = 'Changed by caller';
const [cachedAgain] = annotateCached();
assert.deepEqual(cachedAgain.toIds, ['room/nida']);
assert.ok(cachedAgain.boardAt.every(c => c.title !== 'Changed by caller'));
const [bareAgain] = distillVisualBeats(cacheInput, { idByHandle: cacheRoster });
assert.deepEqual([bareAgain.cardId, bareAgain.targetLane, bareAgain.boardAt], [undefined, undefined, undefined]);
cacheRoster.set('zeno', 'replacement/zeno');
assert.equal(annotateCached()[0].fromId, 'replacement/zeno');
cacheInput[0] = { ...cacheInput[0], data: { ...cacheInput[0].data, text: `Fixed the case. ${parserArtifact}` } };
assert.equal(annotateCached()[0].beatKind, 'fix');
cacheInput[0].data.text = `Found a reproducible issue. ${parserArtifact}`;
assert.equal(annotateCached()[0].beatKind, 'finding');
cacheInput.push({ db_reset: true }, syncEvent);
assert.deepEqual(annotateCached().map(b => [b.seq, b.beatKind]), [[syncEvent.id, 'sync']]);

// Promoting the speaker to lead changes an ordinary status question into a dispatch.
const promotionRoster = new Map(idByHandle);
const statusQuestion = boardEvent(404, 'zeno', 'Any news?', 'nida', { intent: 'request' });
const promotionBoard = boardFor(boardWork, [statusQuestion], { idByHandle: promotionRoster });
const promotionOptions = { idByHandle: promotionRoster, boardCards: promotionBoard };
assert.equal(distillFastBeat(statusQuestion, promotionOptions).beatKind, 'sync');
promotionRoster.set('lead', promotionRoster.get('zeno'));
assert.equal(distillVisualBeats([statusQuestion], promotionOptions)[0].beatKind, 'dispatch');
assert.equal(distillFastBeat(statusQuestion, promotionOptions).beatKind, 'dispatch');

// Each 40-message sprint has 7 linked milestones and 33 conversational updates across four speakers.
// Alternate between two artifacts on the same thread to exercise real card attribution.
const speedWindow = Array.from({ length: 2000 }, (_, i) => {
  const id = 1000 + i;
  const phase = i % 40;
  const artifact = boardWork[Math.floor(i / 40) % 2].artifact;
  if (phase < cardStory.length) {
    const template = cardStory[phase][2];
    const fields = { ...template.data, text: template.data.text.replace('adapter/room-parser.mjs', artifact) };
    if (fields.reply_to) fields.reply_to = String(id - 1);
    return message(id, fields.from, fields.text, fields);
  }
  const speakers = ['nida', 'orion', 'zeno', 'vega'];
  return boardEvent(id, speakers[i % 4], `Reading the room notes for observation ${id}.`, speakers[(i + 1) % 4]);
});

function benchmarkSamples(sample) {
  for (let warm = 0; warm < 3; warm++) sample();
  return Array.from({ length: 7 }, sample);
}
function percentile(values, fraction) {
  return values.sort((left, right) => left - right)[Math.ceil(values.length * fraction) - 1];
}
const pairMs = percentile(benchmarkSamples(() => {
  const events = structuredClone(speedWindow);
  const start = performance.now();
  const cards = boardFor(boardWork, events);
  const beats = distillVisualBeats(events, { idByHandle, boardCards: cards, maxBeats: 28 });
  const elapsed = performance.now() - start;
  assert.equal(cards.length, 2);
  assert.ok(beats.some(beat => beat.beatKind === 'verified' && beat.boardAt.length === 2));
  return elapsed;
}), 0.5);
const fastSamples = benchmarkSamples(() => {
  const events = structuredClone(speedWindow);
  // Start with an empty journal on a new board so every message takes the first-arrival path.
  const options = { idByHandle, boardCards: boardFor(boardWork) };
  const perCallMs = new Array(events.length);
  const start = performance.now();
  let emitted = 0;
  for (let i = 0; i < events.length; i++) {
    const arrival = performance.now();
    const beat = distillFastBeat(events[i], options);
    perCallMs[i] = performance.now() - arrival;
    if (beat) emitted++;
  }
  const elapsed = performance.now() - start;
  assert.equal(emitted, events.length);
  return { meanMs: elapsed / events.length, perCallMs };
});
const fastMs = percentile(fastSamples.map(sample => sample.meanMs), 0.5);
const fastP95 = percentile(fastSamples.flatMap(sample => sample.perCallMs), 0.95);
console.log(`First-seen beat: batch mean (median) ${fastMs.toFixed(4)} ms, per-call p95 ${fastP95.toFixed(4)} ms. 2,000-message board + replay (median): ${pairMs.toFixed(2)} ms`);
assert.ok(fastMs < 1.0, `Single-event path took ${fastMs.toFixed(4)} ms`);
assert.ok(fastP95 < 1.5, `Single-event p95 took ${fastP95.toFixed(4)} ms`);
assert.ok(pairMs < 150, `Board and replay took ${pairMs.toFixed(2)} ms for 2,000 messages`);

console.log('ROOM_BRIEF_OK');
