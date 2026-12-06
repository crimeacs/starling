// Item 14: stalls are surfaced on the stage, in plain words, oldest first.
// Run: node bridge/stalls.test.mjs
import assert from 'node:assert/strict';
import { findStalls, STALL_AFTER_MS, ageText } from './stalls.mjs';
import { noteWorkingStatus } from './goal-clock.mjs';

const NOW = Date.parse('2026-12-05T04:00:00Z');
const ago = min => new Date(NOW - min * 60000).toISOString();
// Live birds carry their provider as display name ("Codex"); stalls name them by handle.
const bird = (id, state, extra = {}) => ({ id: `q/${id}`, name: 'Codex', state, task: '', children: [], ...extra });
const key = id => id.split('/').pop();
const run = (agents, board, last, worked = last) => findStalls({ agents, board, now: NOW,
  lastStatusAt: id => last[key(id)] ?? null, lastActiveAt: id => worked[key(id)] ?? null,
  workingSince: id => worked[key(id)] ?? null });

// 1. A bird holding open work that has not moved for 30+ minutes; a fresh one and an idle one
//    with nothing to do are not stalls.
{
  const board = [
    { id: 'c1', lane: 'doing', ownerId: 'q/kazu', label: 'Workstream C' },
    { id: 'c2', lane: 'todo', ownerId: 'q/kazu', label: 'Spawn writable dir' },
    { id: 'c3', lane: 'doing', ownerId: 'q/lana', label: 'Weekly limit' },
    { id: 'c4', lane: 'review', ownerId: 'q/movu', awaitingId: 'q/lead', label: 'Faces' },
    { id: 'c5', lane: 'done', ownerId: 'q/zeno', label: 'Shipped' },
  ];
  const stalls = run([bird('kazu', 'listening'), bird('lana', 'listening'), bird('lead', 'inactive'), bird('zeno', 'listening'), bird('movu', 'listening')],
    board, { kazu: ago(42), lana: ago(12), lead: ago(95), zeno: ago(300), movu: ago(200) });
  assert.deepEqual(stalls.map(s => [s.name, s.reason]), [['lead', 'idle-work'], ['kazu', 'idle-work']], 'oldest first; lana fresh; zeno and movu hold nothing open');
  assert.equal(stalls[1].text, '@kazu holds "Workstream C" (+1 more) and has not worked on anything for 42m');
  assert.equal(stalls[0].text, '@lead holds "Faces" and has not worked on anything for 1h 35m', 'a verdict owed is held work');
  // hcom's hourly "inactive" heartbeat (orbit @titan) is not movement: the last active status counts.
  const titan = run([bird('titan', 'listening')], [{ id: 'm', lane: 'review', ownerId: 'q/kiri', awaitingId: 'q/titan', label: 'Wave 7A Catalog' }],
    { titan: ago(15) }, { titan: ago(17 * 60) });
  assert.equal(titan[0]?.since, ago(17 * 60));
  assert.equal(titan[0].text, '@titan holds "Wave 7A Catalog" and has not worked on anything for 17h');
  assert.equal(stalls[1].since, ago(42));
  assert.equal(stalls[1].kind, 'bird');
}

// 2. "Working" with no sign of life past the idle cap; blocked for 3+ minutes (R8: a blocked bird does not
//    get better by waiting); errored or disconnected for 30+.
{
  const stalls = run([bird('movu', 'active'), bird('riko', 'active'), bird('hone', 'blocked'), bird('kiri', 'blocked'), bird('sora', 'blocked'),
    bird('jade', 'error'), bird('opal', 'disconnected'), bird('onyx', 'disconnected')], [],
    { movu: ago(14), riko: ago(3), hone: ago(31), kiri: ago(5), sora: ago(2), jade: ago(5), opal: ago(29), onyx: ago(31) });
  assert.deepEqual(stalls.map(s => [s.name, s.reason]), [['hone', 'stuck'], ['onyx', 'stuck'], ['movu', 'silent'], ['kiri', 'stuck']]);
  assert.equal(stalls.at(-1).text, '@kiri is blocked for 5m');
  assert.equal(stalls[2].text, '@movu shows Working but has sent no sign of life for 14m');
  // A card made from Starling's own delivery message never lends its control tag to the stall's text.
  const tagged = run([bird('hone', 'blocked')], [{ id: 'post-9', lane: 'todo', ownerId: 'q/hone', title: 'Starling Work', label: '[starling-work:9d2d603c-1402-4f6f…' }], { hone: ago(31) });
  assert.equal(tagged[0].task, 'Starling Work');
  assert.ok(!JSON.stringify(tagged).includes('[starling-work'));
  // An unknown last status is never a stall: no evidence, no claim.
  assert.deepEqual(run([bird('movu', 'active', { children: [] })], [{ id: 'x', lane: 'doing', ownerId: 'q/movu' }], {}), []);
}

// A delivery wakes a listening bird. Silence starts when it became Working.
{
  const starts = new Map();
  const at = minutes => NOW + minutes * 60000;
  const notify = minutes => noteWorkingStatus(starts, {
    instance: 'tern', ms: at(minutes), data: { status: 'active', context: 'deliver:lead' },
  });
  noteWorkingStatus(starts, { instance: 'tern', ms: at(0), data: { status: 'listening' } });
  notify(40);
  const check = (minutes, last = 0) => findStalls({
    agents: [bird('tern', 'active')], lastStatusAt: () => at(last), workingSince: id => starts.get(key(id)),
    now: at(minutes),
  });
  assert.deepEqual(check(41), [], 'a bird woken by delivery one minute ago is not silent');
  const silent = ['silent', new Date(at(40)).toISOString(), '@tern shows Working but has sent no sign of life for 11m'];
  const result = () => check(51).map(stall => [stall.reason, stall.since, stall.text]);
  assert.deepEqual(result(), [silent], '11 minutes Working without another status is silent');
  notify(50);
  assert.deepEqual(result(), [silent], 'a second delivery does not reset silence in the same Working period');
  assert.deepEqual(check(51, 50), [], 'activity from the bird itself resets silence');

  const delivery = at(51);
  const grace = now => findStalls({ agents: [bird('tern', 'active')], workingSince: () => at(40),
    lastStatusAt: () => at(40), workDeliveryAt: () => delivery, now });
  assert.deepEqual(grace(delivery + 1000), [], 'a fresh work card does not immediately open another help card');
  assert.equal(grace(delivery + 31000)[0]?.reason, 'silent', 'grace expires without masking a true stall');
}

// 3. Fledglings (the Inspector's "stale 1h / 16h"): still listed as running, quiet 30+ minutes.
{
  const parent = bird('titan', 'listening', { children: [
    { id: 'k1', name: 'Starling v2 Cockpit Visual', state: 'listening', lastActiveAt: ago(60), summary: 'Reported the verification results' },
    { id: 'k2', name: 'Bridge & SSE Security', state: 'listening', lastActiveAt: ago(16 * 60) },
    { id: 'k3', name: 'Fresh child', state: 'active', lastActiveAt: ago(2) },
    { id: 'k4', name: 'Finished child', state: 'inactive', lastActiveAt: ago(600) },
  ] });
  const stalls = run([parent], [], { titan: ago(1) });
  assert.deepEqual(stalls.map(s => [s.name, s.kind, s.parentId]), [['Bridge & SSE Security', 'fledgling', 'q/titan'], ['Starling v2 Cockpit Visual', 'fledgling', 'q/titan']]);
  assert.equal(stalls[1].text, '@titan\'s fledgling "Starling v2 Cockpit Visual" is still listed as listening but quiet for 1h');
  assert.equal(stalls[1].task, 'Reported the verification results');
}

// 4. Stale sidecar room items (unacknowledged handoffs + open/claimed help requests >= 30m)
//    surface on the stage too, strip [starling-work:...] prefixes, and dedupe bird-covered threads.
{
  const agents = [
    bird('orion', 'listening', { name: 'Antigravity', task: '[starling-work:9d2d603c-1234] Clean task label' }),
    bird('sora', 'blocked', { name: 'Codex', task: '[starling-work:abcd-9999] Blocked slice' }),
  ];
  const board = [
    { id: 'b1', lane: 'doing', ownerId: 'q/sora', label: '[starling-work:abcd-9999] Covered card', thread: 'covered-thread' },
  ];
  const room = {
    openRequests: [
      { eventId: 10, from: 'orion', status: 'open', thread: 'help-me', ts: ago(45), body: '[starling-work:1111] Need API schema check' },
      { eventId: 11, from: 'orion', status: 'open', thread: 'fresh-help', ts: ago(12), body: 'Fresh question' },
      { eventId: 12, from: 'orion', status: 'answered', thread: 'done-help', ts: ago(90), body: 'Already answered' },
      { eventId: 13, from: 'sora', status: 'open', thread: 'covered-thread', ts: ago(50), body: 'Already covered by bird stall' },
    ],
    handoffs: [
      { eventId: 20, from: 'Codex', to: ['Claude Code', 'Antigravity'], acknowledgedBy: ['Claude Code'], thread: 'ams-kernel', ts: ago(9 * 60), nextAction: '[starling-work:2222] Audit goal-epoch diff' },
      { eventId: 21, from: 'Codex', to: ['Antigravity'], acknowledgedBy: ['Antigravity'], thread: 'acked', ts: ago(8 * 60), nextAction: 'Fully acked' },
      { eventId: 22, from: 'Codex', to: ['Antigravity'], awaitingReply: false, thread: 'closed-h', ts: ago(7 * 60), nextAction: 'Explicitly not awaiting' },
      { eventId: 23, from: 'Codex', to: ['Antigravity'], acknowledgedBy: [], thread: 'fresh-h', ts: ago(15), nextAction: 'Recent handoff' },
      { eventId: 24, from: 'sora', to: ['orion'], acknowledgedBy: [], thread: 'covered-thread', ts: ago(60), nextAction: 'Same thread as bird stall' },
    ],
  };
  const stalls = findStalls({
    agents,
    board,
    room,
    now: NOW,
    lastStatusAt: id => ({ orion: ago(5), sora: ago(54) }[key(id)] ?? null),
    lastActiveAt: id => ({ orion: ago(5), sora: ago(54) }[key(id)] ?? null),
  });
  assert.deepEqual(
    stalls.map(s => [s.kind, s.reason, s.agentId, s.task]),
    [
      ['handoff', 'stale-handoff', 'q/orion', 'Audit goal-epoch diff'],
      ['bird', 'stuck', 'q/sora', 'Covered card'],
      ['request', 'stale-request', 'q/orion', 'Need API schema check'],
    ],
    'oldest-first across handoff (9h), stuck bird (54m), and open request (45m); fresh/acked/covered omitted'
  );
  assert.equal(stalls[0].text, 'Handoff from Codex → Antigravity (#ams-kernel) is unacknowledged for 9h');
  assert.equal(stalls[1].card?.title, 'Covered card', '[starling-work:...] stripped from held card title too');
  assert.equal(stalls[2].text, 'Help request from @orion (#help-me) has waited 45m');
}

assert.equal(STALL_AFTER_MS, 30 * 60000, 'the Inspector calls an item stale after 30 minutes');
assert.equal(ageText(16 * 3600000), '16h');
assert.equal(ageText(3 * 86400000), '3d');
console.log('STALLS_OK');
