// Item 16: a goal's clock is its birds' working time, and a new swarm's goal starts at its own
// first thread, not at the oldest event its shared birds brought along.
// Run: node bridge/goal-clock.test.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createStatusHistory, goalActiveTime, IDLE_CAP_MS } from './goal-clock.mjs';
import { resolveGoalEpoch } from './goal-epoch.mjs';

const T0 = Date.parse('2026-12-05T03:00:00Z');
const at = min => new Date(T0 + min * 60000).toISOString();
const status = (id, bird, min, state) => ({ id, type: 'status', instance: bird, ts: at(min), data: { status: state } });
const msg = (id, min, thread) => ({ id, type: 'message', instance: 'lead', ts: at(min), data: { from: 'lead', thread, text: 'go' } });

// 1. Union of working spans: overlapping birds count once, listening ends a span.
{
  const events = [
    msg(1, 0, 'queue-truth'),
    status(2, 'a', 1, 'active'), status(3, 'a', 6, 'active'), status(4, 'a', 11, 'listening'), // 10 min
    status(5, 'b', 8, 'active'), status(6, 'b', 15, 'listening'), // 8..15, overlaps a until 11 -> +4
    status(7, 'a', 30, 'listening'),
  ];
  const clock = goalActiveTime(events, { startedAt: at(0), now: T0 + 40 * 60000 });
  assert.equal(clock.activeMs, 14 * 60000, 'a 1..11 plus b 11..15');
  assert.equal(clock.activeNow, false);
  assert.equal(clock.activeAsOf, at(30));
  assert.equal(clock.activeFrom, null, 'the window covers the whole goal');
  // Wall time is 40 minutes; the clock is not.
}

// 2. A bird silent while "active" stops counting after the cap; the roster decides "now".
{
  const events = [msg(1, 0, 'q'), status(2, 'a', 0, 'active'), status(3, 'b', 120, 'listening')];
  const clock = goalActiveTime(events, { startedAt: at(0), now: T0 + 121 * 60000 });
  assert.equal(clock.activeMs, IDLE_CAP_MS, 'capped, not 120 minutes');
  assert.equal(clock.activeNow, false);
  const live = [msg(1, 0, 'q'), status(2, 'a', 0, 'active'), status(3, 'a', 4, 'active')];
  assert.equal(goalActiveTime(live, { startedAt: at(0), now: T0 + 5 * 60000, liveActive: 1 }).activeNow, true);
  assert.equal(goalActiveTime(live, { startedAt: at(0), now: T0 + 5 * 60000, liveActive: 0 }).activeNow, false, 'roster says nobody works');
}

// 3. Work before the goal started does not count; a window that starts late is flagged.
{
  const events = [status(1, 'a', -30, 'active'), status(2, 'a', -2, 'active'), status(3, 'a', 5, 'listening')];
  const clock = goalActiveTime(events, { startedAt: at(0), now: T0 + 10 * 60000 });
  assert.equal(clock.activeMs, 5 * 60000, 'the -2..5 span counts from 0; the -30 span ended (cap) before the start');
  const late = goalActiveTime([status(1, 'a', 60, 'active'), status(2, 'a', 70, 'listening')], { startedAt: at(0), now: T0 + 80 * 60000 });
  assert.equal(late.activeMs, 10 * 60000);
  assert.equal(late.activeFrom, at(60), 'earlier work is out of the window: a lower bound');
  assert.equal(goalActiveTime([], { startedAt: null }), null);
  // The caller's database coverage wins over the events it passed: older rows were lost there.
  const partial = goalActiveTime([msg(1, -10, 'q'), status(2, 'a', 40, 'active'), status(3, 'a', 45, 'listening')], { startedAt: at(0), now: T0 + 50 * 60000, windowFrom: at(30) });
  assert.equal(partial.activeFrom, at(30));
}

// 4. A new swarm's goal starts at its own first thread (swarm queue: queue-*).
{
  const events = [status(1, 'a', -360, 'active'), msg(2, -300, 'session-end'), msg(3, 22, 'queue-truth'), msg(4, 30, 'queue-contract')];
  const { epoch } = resolveGoalEpoch({ swarmId: 'queue', rawGoal: 'Resolve the queue', events, fallbackStartedAt: at(-360), nowIso: at(40) });
  assert.equal(epoch.startedAt, at(22));
  assert.equal(epoch.seed, 'owned-thread');
  // Control: the default swarm has no thread namespace and keeps the oldest event.
  const main = resolveGoalEpoch({ swarmId: 'starling', rawGoal: 'Main', events: [msg(1, -10, 'other'), msg(2, 5, 'starling-y')], fallbackStartedAt: at(-10), nowIso: at(40) });
  assert.equal(main.epoch.startedAt, at(-10));
  // Control: no thread of its own -> the earliest event, as before.
  const none = resolveGoalEpoch({ swarmId: 'queue', rawGoal: 'Resolve the queue', events: [msg(1, -10, 'other')], fallbackStartedAt: at(-10), nowIso: at(40) });
  assert.equal(none.epoch.startedAt, at(-10));
}

// 5. One-time repair of a stored first-boot seed; never earlier, never on a truncated window.
{
  const events = [msg(1, -360, 'session-end'), msg(3, 22, 'queue-truth')];
  const stored = { goalKey: 'resolve the queue', startedAt: at(-360), startCursor: 0 };
  const fixed = resolveGoalEpoch({ epochs: { queue: stored }, swarmId: 'queue', rawGoal: 'Resolve the queue', events, nowIso: at(40) });
  assert.equal(fixed.changed, true);
  assert.equal(fixed.epoch.startedAt, at(22));
  assert.equal(fixed.epoch.seed, 'owned-thread');
  // Repaired once: the next resolve keeps it.
  // (Even if a later window's first own message is later still.)
  const again = resolveGoalEpoch({ epochs: { queue: fixed.epoch }, swarmId: 'queue', rawGoal: 'Resolve the queue', events: [msg(1, -360, 'session-end'), msg(9, 50, 'queue-late')], nowIso: at(60) });
  assert.equal(again.epoch.startedAt, at(22));
  // The window no longer reaches the stored start: the first own message may be gone, keep it.
  const truncated = resolveGoalEpoch({ epochs: { queue: stored }, swarmId: 'queue', rawGoal: 'Resolve the queue', events: [msg(3, 22, 'queue-truth')], nowIso: at(40) });
  assert.equal(truncated.epoch.startedAt, at(-360));
  assert.equal(truncated.epoch.seed, 'kept');
  // A replaced goal (started later by design) is never moved.
  const replaced = { ...stored, startedAt: at(-5), replacedGoal: true };
  assert.equal(resolveGoalEpoch({ epochs: { queue: replaced }, swarmId: 'queue', rawGoal: 'Resolve the queue', events, nowIso: at(40) }).epoch.startedAt, at(-5));
}

// 6. The status history reads hcom's database: everything once, then only new rows; a reset
// database (ids start over) is read again; another bird's rows are not returned.
{
  const dir = mkdtempSync(join(tmpdir(), 'goal-clock-'));
  try {
    const path = join(dir, 'hcom.db');
    const db = new DatabaseSync(path);
    db.exec('CREATE TABLE events (id INTEGER PRIMARY KEY, timestamp TEXT, type TEXT, instance TEXT, data TEXT)');
    const add = (id, min, inst, state, type = 'status') => db.prepare('INSERT INTO events VALUES (?, ?, ?, ?, ?)')
      .run(id, at(min), type, inst, JSON.stringify(type === 'status' ? { status: state } : { text: 'hi' }));
    add(1, -5, 'lead', null, 'message'); add(2, 0, 'a', 'active'); add(3, 4, 'a', 'listening'); add(4, 1, 'z', 'active');
    const history = createStatusHistory(path, { DatabaseSync });
    assert.equal(history.refresh(), true);
    let got = history.eventsFor(['a']);
    assert.deepEqual(got.events.map(e => [e.id, e.data.status]), [[2, 'active'], [3, 'listening']]);
    assert.equal(got.coverFrom, at(-5));
    assert.equal(history.lastAt('a'), Date.parse(at(4)), 'item 14: last status of any kind');
    assert.equal(history.lastActiveAt('a'), Date.parse(at(0)), 'item 14: last time it worked');
    assert.ok(Number.isNaN(history.lastActiveAt('nobody')));
    assert.equal(goalActiveTime(got.events, { startedAt: at(0), now: T0 + 600000, windowFrom: got.coverFrom }).activeMs, 4 * 60000);
    add(5, 6, 'a', 'active'); add(6, 9, 'a', 'listening');
    history.refresh();
    got = history.eventsFor(['a']);
    assert.deepEqual(got.events.map(e => e.id), [2, 3, 5, 6], 'only the new rows were added');
    // A delivered message is not work; a tool call is, and keeps its context and detail.
    db.prepare('INSERT INTO events VALUES (?, ?, ?, ?, ?)').run(7, at(5), 'status', 'z', JSON.stringify({ status: 'active', context: 'tool:Bash', detail: 'git commit -m x' }));
    db.prepare('INSERT INTO events VALUES (?, ?, ?, ?, ?)').run(8, at(7), 'status', 'z', JSON.stringify({ status: 'active', context: 'deliver:lead' }));
    history.refresh();
    assert.equal(history.lastAt('z', { skipDeliveries: true }), Date.parse(at(5)), 'notification delivery cannot clear a stall');
    assert.deepEqual(history.last('z', { skipDeliveries: true }), { at: Date.parse(at(5)), context: 'tool:Bash', detail: 'git commit -m x', clipped: true },
      'the bird\'s own last step, with what it is and its text: a delivery after it does not hide it');
    assert.deepEqual(history.last('z'), { at: Date.parse(at(7)), context: 'deliver:lead', detail: '', clipped: true }, 'of any kind: the delivery');
    assert.equal(history.last('nobody', { skipDeliveries: true }), null);
    assert.equal(history.lastActiveAt('z'), Date.parse(at(5)), 'deliver:<peer> is not work');
    assert.equal(history.workingSince('z'), Date.parse(at(1)), 'the initial Working transition survives later activity and delivery');
    assert.deepEqual(history.eventsFor(['z']).events.at(-2).data, { status: 'active', context: 'tool:Bash', detail: 'git commit -m x' });
    add(9, 0, 'tern', 'listening');
    db.prepare('INSERT INTO events VALUES (?, ?, ?, ?, ?)').run(10, at(40), 'status', 'tern', JSON.stringify({ status: 'active', context: 'deliver:lead' }));
    history.refresh();
    assert.equal(history.workingSince('tern'), Date.parse(at(40)), 'delivery out of Listening starts a new Working period');
    assert.equal(history.lastAt('tern', { skipDeliveries: true }), Date.parse(at(0)));
    assert.deepEqual(history.last('tern', { skipDeliveries: true }), { at: Date.parse(at(0)), context: '', detail: '', clipped: true }, 'a status with no context or text');
    db.prepare('INSERT INTO events VALUES (?, ?, ?, ?, ?)').run(11, at(41), 'status', 'clip', JSON.stringify({ status: 'active', context: 'tool:Bash', detail: `${'x'.repeat(150)}; hcom listen 1500 --name clip` }));
    history.refresh();
    assert.equal(history.last('clip', { skipDeliveries: true }).detail, `${'x'.repeat(150)}; hcom lis`, 'the text is the first 160 characters');
    assert.ok(Number.isNaN(history.lastActiveAt('tern')), 'the newly Working bird has not actually worked yet');
    db.exec('DELETE FROM events'); add(1, 20, 'a', 'active'); add(2, 22, 'a', 'listening');
    history.refresh();
    assert.ok(Number.isNaN(history.workingSince('tern')), 'a database reset drops old Working periods');
    assert.deepEqual(history.eventsFor(['a']).events.map(e => e.ts), [at(20), at(22)], 'a reset database is read again');
    assert.equal(createStatusHistory(join(dir, 'missing', 'hcom.db'), { DatabaseSync }).refresh(), false, 'unreadable -> caller falls back');
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log('GOAL_CLOCK_OK');
