// Swarm end: settleBoard, the settled summary, AMS phase 'ended', member detection and the
// durable lifecycle record (bridge/swarm-end.mjs). Run: node adapter/swarm-end.test.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { distillBoardCards, settleBoard, summarizeBoardProgress } from './visual-beats.mjs';
import { summarizeAmsHealth } from './ams.mjs';
import {
  createSwarmEndsReader,
  freezeCandidate,
  journalLifecycle,
  journalStoppedMembers,
  loadSwarmEnds,
  memberTerminalState,
  reopenSwarmEnd,
  resolveSwarmLifecycle,
  saveSwarmEnd,
  vanishedSwarmEndRecord,
} from '../bridge/swarm-end.mjs';
import { partitionSwarmSessions } from '../bridge/multi-swarm.mjs';

const card = (id, lane, extra = {}) => ({
  id, title: id, lane, badge: null, ownerId: 'm/a', reviewerId: null, waitingOn: null, awaitingId: null,
  progress: undefined, objections: [], candidates: [], ...extra,
});

// An orbit board as an operator saw it (2026-12-04): 2 done, 6 review (4 flagged, 2 handoffs), 2 todo.
const orbit = [
  card('api-bls', 'done', { badge: '✓', progress: 100, verifiedBy: 'm/sora' }),
  card('wave7a-judge', 'review', { badge: '!', progress: 75, waitingOn: 'review' }),
  card('wave7b-judge', 'done', { badge: '✓', progress: 100 }),
  card('cache', 'review', { badge: '!', progress: 75 }),
  card('wave7b-fix', 'todo', { progress: 10 }),
  card('planner-intl', 'review', { badge: '!', progress: 75, ideaBasinRisk: true }),
  card('wave7a-build', 'todo', { progress: 10 }),
  card('catalog', 'review', { badge: '⇄', progress: 85 }),
  card('exec', 'review', { badge: '⇄', progress: 85 }),
  card('econ', 'review', { badge: '!', progress: 75, ideaBasinRisk: true }),
];

// 1. Live: the stuck-at-69% arithmetic is reproduced, unchanged.
{
  const s = summarizeBoardProgress(orbit);
  // R4: 'wave7a-judge' waits for its verdict (waitingOn: 'review'); that is the review queue, not a block.
  assert.deepEqual(s, { total: 10, todo: 2, doing: 0, review: 6, done: 2, blocked: 3, pct: 69 });
  assert.equal(summarizeAmsHealth({ board: orbit }).phase, 'backtrack');
}

// 2. Settle: done stays done, nothing becomes done, every open card closes visibly.
{
  const before = structuredClone(orbit);
  const settled = settleBoard(orbit);
  assert.deepEqual(orbit, before, 'settleBoard does not mutate its input');
  assert.equal(settled.filter(c => c.lane === 'done').length, 2);
  for (const [i, c] of settled.entries()) {
    assert.equal(c.settled, true);
    if (orbit[i].lane === 'done') assert.equal(c.lane, 'done');
    else {
      assert.equal(c.lane, 'closed');
      assert.equal(c.closedFrom, orbit[i].lane);
      assert.equal(c.closedAs, orbit[i].lane === 'todo' ? 'not-started' : 'unverified');
      assert.equal(c.waitingOn, null);
    }
  }
  const s = summarizeBoardProgress(settled);
  assert.deepEqual(s, { total: 10, todo: 0, doing: 0, review: 0, done: 2, blocked: 0, pct: 20, settled: true, closed: 8, unverified: 6, notStarted: 2 });
  assert.deepEqual(settleBoard(settled), settled, 'settling twice changes nothing');
  const ams = summarizeAmsHealth({ board: settled, ended: true });
  assert.equal(ams.phase, 'ended');
  assert.deepEqual(ams.ideaBasinCards, []);
  // Without the end flag a closed card is still not open work: no backtrack from closed cards.
  assert.notEqual(summarizeAmsHealth({ board: settled }).phase, 'backtrack');
  // Cancelled cards stay retired and out of the totals.
  const withCancelled = settleBoard([card('x', 'cancelled'), card('y', 'doing')]);
  assert.equal(withCancelled[0].lane, 'cancelled');
  assert.equal(summarizeBoardProgress(withCancelled).total, 1);
}

// 3. A SWARM-END journal marker is bookkeeping: no card, and a later card still forms normally.
{
  const ids = new Map([['lead', 'r/lead'], ['moth', 'r/moth']]);
  const agents = [{ id: 'r/lead', isLead: true }, { id: 'r/moth' }];
  const events = [
    { id: 1, type: 'message', ts: '2026-12-01T00:00:01Z', data: { from: 'lead', intent: 'inform', delivered_to: ['moth'], text: 'SWARM-END: research done, see docs/report.md [swarm: r]' } },
  ];
  assert.deepEqual(distillBoardCards({ agents, events, idByHandle: ids, maxCards: 6 }), []);
  assert.deepEqual(journalLifecycle(events), { kind: 'end', eventId: 1, from: 'lead', reason: 'research done, see docs/report.md', ts: '2026-12-01T00:00:01Z' });
  const quoted = [{ id: 2, type: 'message', data: { from: 'lead', text: 'Plan: the CLI journals\nSWARM-END: x' } }];
  assert.equal(journalLifecycle(quoted), null, 'a marker that is not the first line is not a lifecycle event');
}

// 4. Members: only an incarnation-matched stop (projected `disconnected`) or a failed launch ends a member.
{
  const listening = memberTerminalState([{ id: 's/kiri', state: 'listening' }, { id: 's/sora', state: 'disconnected' }], []);
  assert.equal(listening.allStopped, false);
  assert.deepEqual(listening.stillRunning.map(m => m.handle), ['kiri']);
  // An Antigravity lead that is IDLE is projected as listening: never terminal.
  assert.equal(memberTerminalState([{ id: 's/titan', state: 'listening', provider: 'Antigravity' }]).allStopped, false);
  // An `inactive` row whose latest life event is a stop is NOT proof (the stop may belong to an older generation).
  const staleStop = [{ id: 5, type: 'life', instance: 'tern', data: { action: 'stopped' } }];
  assert.equal(memberTerminalState([{ id: 's/tern', state: 'inactive' }], staleStop).allStopped, false);
  const failed = [{ id: 6, type: 'life', instance: 'tern', data: { action: 'launch_failed' } }];
  assert.equal(memberTerminalState([{ id: 's/tern', state: 'inactive' }], failed).allStopped, true);
  // A live child keeps its parent running.
  assert.equal(memberTerminalState([{ id: 's/a', state: 'disconnected', children: [{ state: 'active' }] }]).allStopped, false);
  // A handle seen in the journal without a visible row is enrolled: it is stopped only on a stop with nothing after it.
  const vanished = [{ id: 7, type: 'life', instance: 'gone', data: { action: 'stopped' } }, { id: 8, type: 'status', instance: 'gone', data: { status: 'listening' } }];
  const v = memberTerminalState([{ id: 's/a', state: 'disconnected' }], vanished);
  assert.equal(v.allStopped, false);
  assert.deepEqual(v.stillRunning.map(m => m.handle), ['gone']);
  assert.equal(memberTerminalState([], []).allStopped, false, 'no members is not "all stopped"');
}

// 5. Lifecycle record: operator end, idempotent, frozen board, goal change, reopen marker, auto end and revert.
{
  const dir = mkdtempSync(join(tmpdir(), 'swarm-end-unit-'));
  try {
    const base = { runtimeDir: dir, swarmId: 'orbit', goal: 'Ship the orbit planner', settleBoard, persist: true };
    const live = resolveSwarmLifecycle({ ...base, agents: [{ id: 's/kiri', state: 'listening' }], board: orbit });
    assert.equal(live.ended, false);
    assert.equal(live.lifecycle.state, 'live');
    assert.deepEqual(live.lifecycle.stillRunning, ['s/kiri']);
    assert.deepEqual(loadSwarmEnds(dir).swarms, {}, 'a live swarm with a listening member is never ended by detection');

    saveSwarmEnd(dir, { swarm: 'orbit', goalKey: 'ship the orbit planner', endedAt: '2026-12-04T14:00:00Z', endedBy: 'claudelead', reason: 'stood down', source: 'operator', eventId: null, eventFence: 10, board: null });
    const ended = resolveSwarmLifecycle({ ...base, agents: [{ id: 's/kiri', state: 'listening' }], board: orbit });
    assert.equal(ended.ended, true);
    assert.equal(ended.lifecycle.source, 'operator');
    assert.deepEqual(ended.lifecycle.stillRunning, ['s/kiri'], 'the receipt still names running members');
    assert.equal(summarizeBoardProgress(ended.board).pct, 20);
    assert.ok(Array.isArray(loadSwarmEnds(dir).swarms.orbit.board), 'the final board is captured once');
    // Later activity cannot rewrite the frozen board.
    const later = resolveSwarmLifecycle({ ...base, agents: [], board: [card('new', 'done', { badge: '✓' })] });
    assert.deepEqual(later.board.map(c => c.id), orbit.map(c => c.id));
    // An explicitly stored empty board stays empty.
    saveSwarmEnd(dir, { ...loadSwarmEnds(dir).swarms.orbit, board: [] });
    assert.deepEqual(resolveSwarmLifecycle({ ...base, board: orbit }).board, []);

    // A SWARM-REOPEN after the end reopens it; the record moves to history, never deleted.
    const reopenEv = [{ id: 20, type: 'message', data: { from: 'lead', text: 'SWARM-REOPEN: more work' } }];
    const reopened = resolveSwarmLifecycle({ ...base, events: reopenEv, board: orbit });
    assert.equal(reopened.ended, false);
    const file = loadSwarmEnds(dir);
    assert.equal(file.swarms.orbit, undefined);
    assert.ok(file.history.some(h => h.swarm === 'orbit' && h.reopenedAt && h.reopenReason === 'more work'));

    // A new goal makes an old end history.
    saveSwarmEnd(dir, { swarm: 'orbit', goalKey: 'ship the orbit planner', endedAt: '2026-12-04T14:00:00Z', source: 'operator', board: [] });
    const newGoal = resolveSwarmLifecycle({ ...base, goal: 'Ship the orbit simulator', board: orbit });
    assert.equal(newGoal.ended, false);
    assert.equal(loadSwarmEnds(dir).swarms.orbit, undefined);

    // The journal alone rebuilds a lost record.
    const endEv = [{ id: 30, type: 'message', ts: '2026-12-04T15:00:00Z', data: { from: 'lead', text: 'SWARM-END: wrapped up [swarm: orbit]' } }];
    const rebuilt = resolveSwarmLifecycle({ ...base, events: endEv, agents: [{ id: 's/kiri', state: 'listening' }], board: orbit });
    assert.equal(rebuilt.ended, true);
    assert.equal(rebuilt.lifecycle.reason, 'wrapped up');
    assert.equal(rebuilt.lifecycle.eventId, 30);

    // Auto end only when every member is proven stopped; never for the default swarm.
    const stopped = [{ id: 's/a', state: 'disconnected' }, { id: 's/b', state: 'disconnected' }];
    const autoBase = { ...base, swarmId: 'demo', goal: 'Demo goal' };
    assert.equal(resolveSwarmLifecycle({ ...autoBase, swarmId: 'starling', isDefault: true, agents: stopped, board: orbit }).ended, false);
    const auto = resolveSwarmLifecycle({ ...autoBase, agents: stopped, events: [{ id: 40, type: 'status', instance: 'a', data: {} }], board: orbit });
    assert.equal(auto.ended, true);
    assert.equal(auto.lifecycle.source, 'auto');
    // Still ended after the roster disappears (no agents, no events).
    assert.equal(resolveSwarmLifecycle({ ...autoBase, agents: [], events: [], board: [] }).ended, true);
    // A member running again with newer activity reopens an automatic end.
    const back = resolveSwarmLifecycle({ ...autoBase, agents: [{ id: 's/a', state: 'active' }], events: [{ id: 41, type: 'status', instance: 'a', data: {} }], board: orbit });
    assert.equal(back.ended, false);
    assert.ok(loadSwarmEnds(dir).history.some(h => h.swarm === 'demo' && h.reopenReason === 'a member is running again'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Cross-swarm thread ownership is needed exactly once, when a final board gets its goal birds.
{
  const runtimeDir = mkdtempSync(join(tmpdir(), 'swarm-end-lazy-'));
  try {
    let reads = 0;
    const goalStartedAt = '2026-12-04T14:00:00Z';
    const messages = [{ id: 1, type: 'message', ts: goalStartedAt,
      data: { from: 'finch', thread: 'docs', delivered_to: ['wren'] } }];
    const options = {
      runtimeDir, swarmId: 'orbit', persist: true, members: ['kiri'], settleBoard,
      journalMessages: () => messages,
      otherSwarms: () => { reads++; return { grove: ['finch', 'wren'] }; },
    };
    assert.equal(resolveSwarmLifecycle(options).ended, false);
    assert.equal(reads, 0, 'a live swarm does not read every room');
    saveSwarmEnd(runtimeDir, { swarm: 'orbit', goalStartedAt, endedAt: '2026-12-04T14:01:00Z',
      source: 'operator', board: [card('docs', 'todo', { thread: 'docs' })] });
    resolveSwarmLifecycle({ ...options, journalMessages: () => [] });
    assert.equal(reads, 0, 'the journal does not yet cover the goal');
    const first = resolveSwarmLifecycle(options);
    assert.deepEqual(first.record.goalBirds.map(b => b.handle), ['kiri'], 'another swarm used the same thread');
    assert.equal(reads, 1);
    assert.deepEqual(resolveSwarmLifecycle(options).record.goalBirds, first.record.goalBirds);
    assert.equal(reads, 1, 'a settled swarm already has its goal birds');
  } finally {
    rmSync(runtimeDir, { recursive: true, force: true });
  }
}

// A single snapshot shares one parse across swarms. A write during the build is visible immediately.
{
  const runtimeDir = mkdtempSync(join(tmpdir(), 'swarm-end-read-'));
  const file = join(runtimeDir, 'swarm-ends.json');
  try {
    const readEnds = createSwarmEndsReader(runtimeDir);
    assert.deepEqual(readEnds(), { swarms: {}, history: [] });
    const end = { swarm: 'orbit', source: 'operator', board: [], reason: 'done' };
    saveSwarmEnd(runtimeDir, end);
    const first = readEnds();
    for (let i = 0; i < 40; i++) assert.equal(readEnds(), first);
    const result = resolveSwarmLifecycle({ runtimeDir, swarmId: 'orbit', ends: readEnds() });
    assert.equal(result.record, first.swarms.orbit, 'a lifecycle resolution reuses the snapshot records');
    assert.notEqual(createSwarmEndsReader(runtimeDir)(), first, 'snapshots have separate lifetimes');
    saveSwarmEnd(runtimeDir, { ...end, swarm: 'grove' });
    assert.deepEqual(Object.keys(readEnds().swarms), ['orbit', 'grove']);
    assert.deepEqual(Object.keys(first.swarms), ['orbit'], 'a write never mutates the published frame');
    reopenSwarmEnd(runtimeDir, 'grove');
    assert.equal(readEnds().swarms.grove, undefined);
    assert.equal(readEnds().history.length, 1);
    const stamp = new Date('2026-12-04T14:00:00Z');
    utimesSync(file, stamp, stamp);
    assert.equal(readEnds().swarms.orbit.reason, 'done');
    writeFileSync(file + '.new', readFileSync(file, 'utf8').replace('done', 'stop'));
    utimesSync(file + '.new', stamp, stamp);
    renameSync(file + '.new', file);
    assert.equal(readEnds().swarms.orbit.reason, 'stop', 'detect a same-size replacement with the same mtime');
    rmSync(file);
    assert.deepEqual(readEnds(), { swarms: {}, history: [] });
    writeFileSync(file, 'broken');
    assert.deepEqual(readEnds(), { swarms: {}, history: [] });
    assert.throws(() => loadSwarmEnds(runtimeDir), SyntaxError, 'loadSwarmEnds fails closed on corrupt JSON');
    assert.throws(() => saveSwarmEnd(runtimeDir, end), SyntaxError, 'saveSwarmEnd refuses to overwrite corrupt JSON');
    assert.equal(readFileSync(file, 'utf8'), 'broken', 'corrupt file is preserved untouched');
    rmSync(file);
    saveSwarmEnd(runtimeDir, end);
    assert.deepEqual(readEnds().swarms.orbit, end, 'a recovered file is visible');
  } finally {
    rmSync(runtimeDir, { recursive: true, force: true });
  }
}

// 6. Partition: an ended tag-only swarm whose roster rows vanished is still listed.
{
  const root = mkdtempSync(join(tmpdir(), 'swarm-end-part-'));
  const runtime = join(root, 'runtime');
  mkdirSync(runtime);
  const prev = process.env.STARLING_SWARM_ENDS_FILE;
  delete process.env.STARLING_SWARM_ENDS_FILE;
  try {
    const ids = r => partitionSwarmSessions({ rootDir: root, runtimeDir: runtime, roster: r, sessions: {}, events: [] }).descriptors.map(d => d.id).sort();
    const rows = [{ name: 'gone-kiri', base_name: 'kiri', tag: 'gone', directory: join(root, 'proj') }];
    assert.deepEqual(ids(rows), ['gone', 'starling']);
    assert.deepEqual(ids([]), ['starling'], 'without an end record a swarm with no rows disappears (unchanged)');
    writeFileSync(join(runtime, 'swarm-ends.json'), JSON.stringify({ swarms: { gone: { swarm: 'gone', label: 'Gone swarm', goal: 'Old goal', directory: join(root, 'proj'), board: [] } }, history: [] }));
    const part = partitionSwarmSessions({ rootDir: root, runtimeDir: runtime, roster: [], sessions: {}, events: [] });
    const gone = part.descriptors.find(d => d.id === 'gone');
    assert.ok(gone, 'an ended swarm stays listed');
    assert.equal(gone.explicitLabel, 'Gone swarm');
    assert.equal(gone.explicitGoal, 'Old goal');
    assert.equal(JSON.parse(readFileSync(join(runtime, 'swarm-ends.json'), 'utf8')).swarms.gone.label, 'Gone swarm');
  } finally {
    if (prev !== undefined) process.env.STARLING_SWARM_ENDS_FILE = prev;
    rmSync(root, { recursive: true, force: true });
  }
}

// 7. Rows removed by `hcom kill`: the journal decides. Every remembered member's latest life
// event must be `stopped` with nothing after it (as recorded live: events #9110/#9111, 2026-12-05).
{
  const killed = [
    { id: 9098, type: 'life', instance: 'levi', data: { action: 'launch_blocked' } },
    { id: 9110, type: 'life', instance: 'levi', data: { action: 'stopped', by: 'cli', reason: 'killed' } },
    { id: 9111, type: 'life', instance: 'hazu', data: { action: 'stopped', by: 'system', reason: 'process_exit' } },
  ];
  assert.deepEqual(journalStoppedMembers(['levi', 'hazu'], killed), { allStopped: true, stops: [{ handle: 'levi', eventId: 9110 }, { handle: 'hazu', eventId: 9111 }] });
  // One member without a stop keeps the swarm open (it may only have lost its row).
  assert.equal(journalStoppedMembers(['levi', 'hazu', 'kiri'], killed).allStopped, false);
  // A status report after the stop, or a relaunch, means it is running again.
  assert.equal(journalStoppedMembers(['levi'], [...killed, { id: 9200, type: 'status', instance: 'levi', data: { status: 'listening' } }]).allStopped, false);
  assert.equal(journalStoppedMembers(['levi'], [...killed, { id: 9201, type: 'life', instance: 'levi', data: { action: 'created' } }]).allStopped, false);
  assert.equal(journalStoppedMembers([], killed).allStopped, false);
  const rec = vanishedSwarmEndRecord({ swarmId: 'sedemo', seen: { handles: ['levi', 'hazu'], label: 'Demo', goal: 'Demo goal', board: orbit }, stops: [{ handle: 'levi', eventId: 9110 }], settleBoard });
  assert.equal(rec.source, 'auto');
  assert.equal(rec.eventFence, 9110);
  assert.equal(rec.goalKey, 'demo goal');
  assert.equal(summarizeBoardProgress(rec.board).pct, 20);
  assert.ok(rec.board.every(c => c.lane === 'done' || c.lane === 'closed'));
}

// Terminated Antigravity lead (founder, 2026-12-05): an official conversation never exits, it sits
// IDLE. The bridge marks one idle past its threshold `inactive` + `parked`; that is terminal, a
// fresh IDLE (`listening`) is not, and a parked session counts as stopped even when its hcom row
// was last re-created rather than stopped.
{
  const parkedLead = { id: 'r/lead', _rawName: 'lead', state: 'inactive', parked: true, children: [] };
  const freshIdle = { id: 'r/lead', _rawName: 'lead', state: 'listening', children: [] };
  const inactiveUnproven = { id: 'r/lead', _rawName: 'lead', state: 'inactive', children: [] };
  assert.equal(memberTerminalState([parkedLead], []).allStopped, true, 'a parked Antigravity lead is terminal');
  assert.equal(memberTerminalState([freshIdle], []).allStopped, false, 'a freshly idle Antigravity lead keeps the swarm open');
  assert.equal(memberTerminalState([inactiveUnproven], []).allStopped, false, 'inactive without parked or launch_failed stays unproven');
  assert.equal(memberTerminalState([{ ...parkedLead, children: [{ name: 'k', state: 'active' }] }], []).allStopped, false, 'a running child keeps a parked parent open');

  const lifeEv = (id, instance, action) => ({ id, type: 'life', instance, data: { action } });
  const events = [lifeEv(1, 'kiri', 'stopped'), lifeEv(2, 'sora', 'stopped'), lifeEv(3, 'titan', 'stopped'), lifeEv(4, 'titan', 'created')];
  assert.equal(journalStoppedMembers(['kiri', 'sora', 'titan'], events).allStopped, false, 're-created row alone is not a stop');
  const parkedStops = journalStoppedMembers(['kiri', 'sora', 'titan'], events, { parked: new Set(['titan']) });
  assert.equal(parkedStops.allStopped, true, 'a parked Antigravity member counts as stopped');
  assert.ok(parkedStops.stops.some(s => s.handle === 'titan' && s.parked));
}

// A tag swarm whose tagged rows were terminated keeps its identity: the remembered directory still
// maps to it, so its surviving Antigravity lead (bound only by its session artifact) stays in
// `arborx` instead of re-forming as a directory-named swarm, and the remembered absent members'
// journal stays with it.
{
  const root = mkdtempSync(join(tmpdir(), 'starling-remember-'));
  const proj = mkdtempSync(join(tmpdir(), 'starling-proj-'));
  try {
    mkdirSync(join(root, 'runtime'), { recursive: true });
    const sessions = { birch: { conversationId: 'c-1', artifact: join(proj, 'AGENT_COORDINATION.md') } };
    const events = [{ id: 5, type: 'message', instance: 'cedar', data: { from: 'cedar', intent: 'inform', delivered_to: ['birch'], text: 'done' } }];
    const without = partitionSwarmSessions({ rootDir: root, runtimeDir: join(root, 'runtime'), roster: [], sessions, events });
    assert.ok(!without.descriptors.some(d => d.id === 'arborx'), 'control: without memory the lead re-forms under its directory name');
    const withMemory = partitionSwarmSessions({
      rootDir: root, runtimeDir: join(root, 'runtime'), roster: [], sessions, events,
      remembered: { arborx: { handles: ['cedar', 'rowan', 'birch'], directory: proj } },
    });
    const mm = withMemory.descriptors.find(d => d.id === 'arborx');
    assert.ok(mm, 'remembered tag swarm keeps its id');
    assert.ok(Object.keys(mm.sessions).includes('birch'));
    assert.equal(withMemory.handleToSwarm.get('cedar'), 'arborx', 'a remembered terminated member stays with its swarm');
    assert.ok(mm.events.some(e => e.id === 5), 'its journal stays with the swarm');
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(proj, { recursive: true, force: true });
  }
}

// The end freezes the richer board: a rebuild from a bounded journal window can lose early verdicts.
{
  const live = [card('a', 'done', { badge: '✓' }), card('b', 'done', { badge: '✓' }), card('c', 'review')];
  const rebuilt = [card('a', 'review'), card('b', 'todo'), card('c', 'todo')];
  assert.equal(freezeCandidate(rebuilt, live), live, 'the last live board with more Done cards wins');
  assert.equal(freezeCandidate(live, rebuilt), live, 'the current board wins when it holds more');
  assert.equal(freezeCandidate(rebuilt, null), rebuilt, 'no remembered board: the current one');
  assert.equal(freezeCandidate(rebuilt, [card('x', 'todo')]), rebuilt, 'a tie keeps the current board');
}

console.log('SWARM_END_UNIT_OK');
