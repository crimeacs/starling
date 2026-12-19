// Item 14: stalls are surfaced on the stage, in plain words, oldest first.
// Run: node bridge/stalls.test.mjs
import assert from 'node:assert/strict';
import { declaredWaitMs, findStalls, newestStatus, waitOfStatus, STALL_AFTER_MS, ageText } from './stalls.mjs';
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

// 5. A bird that waits inside "hcom listen N" makes one status event, when the wait begins. The live case
//    (three help cards on a bird whose fetch ran fine): listens of 595 and 598 seconds, the next status 2 to 5
//    seconds past the ten-minute limit. A call that says how long it waits is silent only two minutes after
//    that wait should have ended; everything else keeps the ten minutes.
{
  const listen = 'hcom listen 598 --name neon 2>&1 | tail -2 | cut -c1-300; tail -1 fetch.log';
  const sec = s => NOW - s * 1000;
  const check = (age, detail, extra = {}) => findStalls({ agents: [bird('neon', 'active')], now: NOW, lastStatusAt: () => sec(age),
    workingSince: () => sec(3000), declaredWaitMs: () => declaredWaitMs(detail), ...extra }).map(stall => [stall.reason, stall.text]);
  assert.deepEqual(check(602, listen), [], 'ten minutes and two seconds into a 598-second listen: the bird waits, as it said');
  assert.deepEqual(check(605, listen), []);
  assert.deepEqual(check(717, listen), [], 'up to two minutes after the wait should have ended');
  assert.deepEqual(check(719, listen), [['silent', '@neon shows Working but has sent no sign of life for 11m']], 'a bird that hangs in its listen is still caught');
  // Counterfactuals: the same age with a command that names no wait, and with no command known.
  assert.equal(check(602, 'python3 -B fetch.py --stage candles')[0]?.[0], 'silent');
  assert.equal(check(602, '')[0]?.[0], 'silent');
  assert.equal(findStalls({ agents: [bird('neon', 'active')], now: NOW, lastStatusAt: () => sec(602), workingSince: () => sec(3000) })[0]?.reason, 'silent', 'no reader of waits: as before');
  // Never earlier than the ten minutes: a short listen followed by a long turn is not silent at 60 s + 2 min.
  assert.deepEqual(check(599, 'hcom listen 60 --name neon'), []);
  assert.equal(check(601, 'hcom listen 60 --name neon')[0]?.[0], 'silent');
  // A wait of a day does not hide a bird for a day: at most 30 minutes are believed.
  assert.deepEqual(check(32 * 60 - 1, 'hcom listen 86400 --name neon'), []);
  assert.equal(check(32 * 60 + 1, 'hcom listen 86400 --name neon')[0]?.[0], 'silent');
  // A delivery that woke the bird after that call began ended the listen: the wait no longer counts.
  assert.equal(check(700, listen, { workingSince: () => sec(601) })[0]?.[0], 'silent');
  assert.deepEqual(check(700, listen, { workingSince: () => sec(599) }), []);

  const wait = text => declaredWaitMs(text) / 1000;
  assert.deepEqual([listen, 'hcom listen 595', './runtime/hcom-env.sh hcom listen 300 --name neon', 'cd repo && hcom listen --name neon --timeout 420',
    'hcom listen --timeout=90', 'hcom listen 120; hcom listen 240'].map(wait), [598, 595, 300, 420, 90, 360]);
  assert.deepEqual(['hcom listen', 'hcom listen --name neon', 'hcom send @lead -- listen 598', 'hcom events --last 598', 'echo hcom listening 598',
    'python3 fetch.py 598', 'hcom listen --last 5 --name neon', '', null, undefined].map(wait), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 'only a listen with a stated length');
  // Only a listen the shell would run (ibis #42499): a command that mentions one in a message, an echo, a commit
  // subject or a file it writes says nothing of how long the bird waits. Such a bird, hung, was found at 27 minutes.
  assert.deepEqual(['echo hcom listen 1500', 'hcom send @lead --intent inform -- "wait inside hcom listen 1500; then go on"',
    "hcom send @lead -- 'first x; hcom listen 1500'", 'hcom send @lead -- wait with hcom listen 1500 --name neon', 'git commit -m "docs: hcom listen 1500"',
    "cat > notes.md <<'EOF'\nhcom listen 1500 --name neon\nEOF", 'cat <<EOF > notes.md\nwait; hcom listen 1500\nEOF',
    'hcom send @lead -- "a text cut off before its end; hcom listen 1500', 'timeout 900 hcom listen 1500'].map(wait), [0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(['echo start; hcom listen 300', 'tail -1 fetch.log | head -1; (hcom listen 240 --name neon)', 'last=$(hcom listen 300 --name neon)',
    'cd repo\nhcom listen 300', 'echo "waiting"; hcom listen 300 --name neon 2>&1 | tail -2', 'true || hcom listen 120'].map(wait), [300, 240, 300, 300, 300, 120]);

  // One shell command is one status event too, and Claude Code ends a foreground command at ten minutes: two
  // more live cards were opened 2 and 8 seconds past the limit on birds that ran their suites in one command.
  const call = (age, status) => findStalls({ agents: [bird('neon', 'active')], now: NOW, lastStatusAt: () => sec(age),
    workingSince: () => sec(3000), declaredWaitMs: () => waitOfStatus(status) }).map(stall => stall.reason);
  const suites = { context: 'tool:Bash', detail: 'for f in a.test.mjs b.test.mjs; do node --test "$f"; done' };
  assert.deepEqual([call(602, suites), call(608, suites), call(719, suites), call(721, suites)], [[], [], [], ['silent']]);
  // Counterfactuals: a bird that took a prompt and made no call, an edit, an unknown status: ten minutes, as before.
  for (const status of [{ context: 'prompt' }, { context: 'tool:Write', detail: 'notes.md' }, { context: 'tool:Agent' }, { context: '' }, {}, null])
    assert.deepEqual(call(602, status), ['silent'], JSON.stringify(status));
  assert.deepEqual([suites, { context: 'tool:Bash', detail: 'hcom listen 900 --name neon' }, { context: 'tool:Bash', detail: 'hcom listen 60' },
    { context: 'prompt', detail: 'hcom listen 900' }, { context: 'tool_failed:Bash', detail: 'node x.mjs' }].map(status => waitOfStatus(status) / 1000), [600, 900, 600, 900, 0]);

  // Which status is the bird's latest: the newest of what the database, the journal window and the roster say.
  // Readers lag one another by a few seconds; within five seconds they speak of one status, and a reader
  // that knows the command lends it to one that does not.
  const bash = 'tool:Bash';
  assert.deepEqual(newestStatus({ at: 1000, context: bash, detail: 'python3 a.py' }, { at: 90000, context: bash, detail: listen }, null), { at: 90000, context: bash, detail: listen });
  assert.deepEqual(newestStatus({ at: 88000, context: bash, detail: listen }, { at: 90000 }), { at: 90000, context: bash, detail: listen }, 'the database is two seconds ahead and has no text');
  // The roster's time is the moment the list came back less a whole number of seconds: up to the list's five-second
  // limit and a second of rounding later than the event's own time.
  assert.deepEqual(newestStatus({ at: 83500, context: bash, detail: listen }, { at: 90000 }), { at: 90000, context: bash, detail: listen }, 'six and a half seconds apart: still one status');
  assert.deepEqual(newestStatus({ at: 80000, context: bash, detail: listen }, { at: 90000, context: 'prompt', detail: '' }), { at: 90000, context: 'prompt', detail: '' }, 'ten seconds apart: another status, whose text is not known');
  assert.deepEqual(newestStatus({ at: 80000, context: bash, detail: listen }, { at: 90000 }), { at: 90000, context: '', detail: '' });
  assert.deepEqual(newestStatus({ at: 89000, context: bash, detail: listen }, { at: 90000, context: 'tool:Write', detail: 'a.md' }), { at: 90000, context: 'tool:Write', detail: 'a.md' }, 'the newest wins');
  assert.deepEqual(newestStatus(null, { at: NaN, detail: listen }, { at: undefined }), { at: -Infinity, context: '', detail: '' }, 'nothing known: no time, as before');
  // The status database keeps the first 160 characters of a command. Where another reader has the whole text, that one counts.
  const long = `${'x'.repeat(144)}; hcom listen 1500 --name pica`;
  assert.deepEqual(newestStatus({ at: 90000, context: bash, detail: long.slice(0, 160), clipped: true }, { at: 90000, context: bash, detail: long }),
    { at: 90000, context: bash, detail: long }, 'the whole text, not the clipped one that comes first');
  assert.equal(waitOfStatus(newestStatus({ at: 90000, context: bash, detail: long.slice(0, 160), clipped: true }, { at: 89000, context: bash, detail: long })), 1500000);
  assert.deepEqual(newestStatus({ at: 90000, context: bash, detail: listen, clipped: true }, { at: 90000 }, null), { at: 90000, context: bash, detail: listen },
    'the database alone knows the status: its kind and its text are taken');
  assert.equal(long.slice(0, 160).endsWith('hcom listen 15'), true);
  assert.equal(waitOfStatus(newestStatus({ at: 90000, context: bash, detail: long.slice(0, 160), clipped: true })), 600000,
    'a number cut by the clip can only read shorter: the shell command\'s ten minutes remain');
}

// 7. Reused handle in a new swarm must not inherit a multi-day idle-work age from an older swarm.
{
  const board = [{ id: 'c-new', lane: 'todo', ownerId: 'q/kestrel', label: 'Arch A Floor' }];
  const fresh = findStalls({
    agents: [bird('kestrel', 'listening')],
    board,
    now: NOW,
    lastStatusAt: () => ago(12 * 24 * 60),
    lastActiveAt: () => ago(12 * 24 * 60),
    floorAt: () => ago(5),
  });
  assert.deepEqual(fresh, [], 'newly spawned bird reusing a 12d-old handle is not stalled at 5m');
  const aged = findStalls({
    agents: [bird('kestrel', 'listening')],
    board,
    now: NOW,
    lastStatusAt: () => ago(12 * 24 * 60),
    lastActiveAt: () => ago(12 * 24 * 60),
    floorAt: () => ago(35),
  });
  assert.equal(aged.length, 1);
  assert.equal(aged[0].reason, 'idle-work');
  assert.equal(aged[0].text, '@kestrel holds "Arch A Floor" and has not worked on anything for 35m');
}

assert.equal(STALL_AFTER_MS, 30 * 60000, 'the Inspector calls an item stale after 30 minutes');
assert.equal(ageText(16 * 3600000), '16h');
assert.equal(ageText(3 * 86400000), '3d');
console.log('STALLS_OK');
