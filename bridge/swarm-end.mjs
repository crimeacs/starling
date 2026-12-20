// Swarm lifecycle: how a Starling swarm ends, and the durable record that keeps it ended.
//
// A swarm ends in one of two ways:
//   - operator: `./starling end --swarm <id>` journals a `SWARM-END:` message and writes the record;
//   - auto: every enrolled member's CURRENT incarnation has a matching terminal event (hcom
//     `life stopped` for that created_at generation, or a failed launch). A member that is
//     listening, active, blocked, launching or unknown keeps the swarm open.
//   - idle (R10): nobody has worked or posted for the grace period and nothing is in flight, though
//     birds may still listen (bridge/swarm-quiet.mjs decides; bridge/orchestration.mjs writes the
//     record). It sends nothing and reopens when the lead or a bird posts or a bird works again.
// The record (runtime/swarm-ends.json) is tied to the swarm's goal and carries the final settled
// board, so a bridge restart or hcom roster cleanup shows the same Ended stage. Records are never
// deleted: a reopen (`--undo`, a `SWARM-REOPEN:` marker, a new goal, or an auto-ended member
// coming back) moves the record into `history`.
import { randomBytes } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { normalizeGoalKey, parseUtcMs } from './goal-epoch.mjs';
import { idleEndReopens, outsideByThread } from './swarm-quiet.mjs';
import { goalTies } from './goal-ties.mjs';

export const SWARM_END_MARKER = /^\s*SWARM-END\s*:\s*(.*)$/im;
export const SWARM_REOPEN_MARKER = /^\s*SWARM-REOPEN\s*:\s*(.*)$/im;

const isRecord = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const text = v => (typeof v === 'string' ? v.trim() : '');
const LOCK_SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));
const LOCK_STALE_MS = 10_000;
const LOCK_WAIT_MS = 5_000;

export function swarmEndsFile(runtimeDir) {
  return process.env.STARLING_SWARM_ENDS_FILE || join(runtimeDir, 'swarm-ends.json');
}

function readSwarmEnds(file) {
  let raw;
  try {
    raw = readFileSync(file, 'utf-8');
  } catch (err) {
    if (err?.code === 'ENOENT') return null;
    throw err;
  }
  const parsed = JSON.parse(raw);
  if (!isRecord(parsed)) {
    throw new SyntaxError(`Invalid swarm-ends store in ${file}: expected JSON object`);
  }
  return {
    swarms: isRecord(parsed.swarms) ? parsed.swarms : {},
    history: Array.isArray(parsed.history) ? parsed.history : [],
  };
}

export function loadSwarmEnds(runtimeDir) {
  return readSwarmEnds(swarmEndsFile(runtimeDir)) ?? { swarms: {}, history: [] };
}

// Share a read-only parse within one snapshot. Per-swarm builds can await other work, and a
// lifecycle transition can replace the file while a frame is being built. Check the identity
// on every lookup. Writers always use loadSwarmEnds to get their own fresh, mutable copy.
export function createSwarmEndsReader(runtimeDir) {
  let stamp;
  let badStamp;
  let cached;
  return () => {
    const file = swarmEndsFile(runtimeDir);
    let next;
    try {
      const stat = statSync(file, { bigint: true, throwIfNoEntry: false });
      if (!stat) {
        stamp = undefined;
        badStamp = undefined;
        cached = null;
        return { swarms: {}, history: [] };
      }
      next = [file, stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
    } catch (err) {
      stamp = undefined;
      badStamp = undefined;
      cached = null;
      if (err?.code === 'ENOENT') return { swarms: {}, history: [] };
      console.error('[swarm-end] could not stat swarm-ends store:', err?.message || err);
      return { swarms: {}, history: [] };
    }
    if (cached && next === stamp) return cached;
    try {
      const parsed = readSwarmEnds(file);
      if (!parsed) {
        stamp = undefined;
        badStamp = undefined;
        cached = null;
        return { swarms: {}, history: [] };
      }
      stamp = next;
      badStamp = undefined;
      cached = parsed;
      return cached;
    } catch (err) {
      if (badStamp !== next) {
        badStamp = next;
        console.error('[swarm-end] unreadable swarm-ends store; keeping file untouched:', err?.message || err);
      }
      return cached ?? { swarms: {}, history: [] };
    }
  };
}

function withSwarmEndsLock(file, fn) {
  mkdirSync(dirname(file), { recursive: true });
  const lockPath = `${file}.lock`;
  const deadline = Date.now() + LOCK_WAIT_MS;
  let fd = null;
  while (fd === null) {
    try {
      fd = openSync(lockPath, 'wx', 0o600);
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      try {
        if (Date.now() - statSync(lockPath).mtimeMs > LOCK_STALE_MS) {
          rmSync(lockPath, { force: true });
          continue;
        }
      } catch { /* lock released concurrently */ }
      if (Date.now() >= deadline) throw new Error(`Timed out waiting for swarm-ends lock: ${lockPath}`);
      Atomics.wait(LOCK_SLEEP_BUF, 0, 0, 10);
    }
  }
  try {
    return fn();
  } finally {
    try { closeSync(fd); } catch {}
    try { rmSync(lockPath, { force: true }); } catch {}
  }
}

function writeSwarmEnds(runtimeDir, data) {
  const file = swarmEndsFile(runtimeDir);
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
    renameSync(tmp, file);
  } catch (err) {
    try { rmSync(tmp, { force: true }); } catch {}
    throw err;
  }
}

/** Store `record` as the swarm's current end. A different earlier record moves to history. */
export function saveSwarmEnd(runtimeDir, record) {
  return withSwarmEndsLock(swarmEndsFile(runtimeDir), () => {
    const data = loadSwarmEnds(runtimeDir);
    const prev = data.swarms[record.swarm];
    if (prev && prev !== record && prev.endedAt !== record.endedAt) {
      data.history.push({ ...prev, supersededAt: new Date().toISOString() });
    }
    data.swarms[record.swarm] = record;
    writeSwarmEnds(runtimeDir, data);
    return record;
  });
}

/** Reopen: the current record moves to history with when/why. Returns the archived record or null. */
export function reopenSwarmEnd(runtimeDir, swarmId, { reason = '', by = null, eventId = null } = {}) {
  return withSwarmEndsLock(swarmEndsFile(runtimeDir), () => {
    const data = loadSwarmEnds(runtimeDir);
    const prev = data.swarms[swarmId];
    if (!prev) return null;
    const archived = { ...prev, reopenedAt: new Date().toISOString(), reopenedBy: by, reopenReason: reason, reopenEventId: eventId };
    data.history.push(archived);
    delete data.swarms[swarmId];
    writeSwarmEnds(runtimeDir, data);
    return archived;
  });
}

/**
 * The message events of the whole journal file, for the goal-tie rule (bridge/goal-ties.mjs): the bridge's
 * own window holds the last 2000 events, and a swarm's events are cut by its roster. Only who wrote on
 * which thread and when is kept. Read at most once in `freshMs`: it is needed when a swarm ends, and for
 * every old end record on the first frame after a restart. An unreadable file gives [].
 */
export function createJournalMessages(file, { freshMs = 60_000, now = Date.now } = {}) {
  let cache = { at: -Infinity, messages: [] };
  return () => {
    if (now() - cache.at < freshMs) return cache.messages;
    const messages = [];
    try {
      if (statSync(file).size > 0) {
        for (const line of readFileSync(file, 'utf8').split('\n')) {
          if (!line.includes('"type":"message"')) continue;
          try {
            const ev = JSON.parse(line);
            if (ev?.type === 'message') {
              const d = ev.data || {};
              messages.push({
                id: ev.id,
                type: 'message',
                ts: ev.ts ?? ev.timestamp,
                instance: ev.instance,
                data: {
                  from: d.from,
                  thread: d.thread,
                  ...(Array.isArray(d.delivered_to) ? { delivered_to: d.delivered_to } : {}),
                  ...(Array.isArray(d.mentions) ? { mentions: d.mentions } : {}),
                  ...(d.intent !== undefined ? { intent: d.intent } : {}),
                  ...(typeof d.text === 'string' && /^\s*(?:DISPATCH|TASK)\b/i.test(d.text) ? { text: d.text.slice(0, 32) } : {}),
                  ...(d.reply_to !== undefined ? { reply_to: d.reply_to } : {}),
                  ...(d.reply_to_local !== undefined ? { reply_to_local: d.reply_to_local } : {}),
                },
              });
            }
          } catch { /* a line being written */ }
        }
      }
    } catch (err) {
      if (err.code !== 'ENOENT') console.error('[swarm-end] journal unreadable for goal ties:', err.message);
    }
    cache = { at: now(), messages };
    return messages;
  };
}

/**
 * A card that closed as "never started" although a bird outside the member list wrote on its thread may
 * have been worked on: it closes as not verified, and says who wrote. Nothing is promoted to done.
 */
export function closeOutsideWork(board = [], goalBirds = []) {
  const outside = outsideByThread(goalBirds);
  if (!outside.size) return board;
  return board.map(card => {
    const who = card && !card.workType && card.lane === 'closed' && card.closedAs === 'not-started'
      ? outside.get(String(card.thread ?? '').trim().toLowerCase()) : null;
    if (!who) return card;
    const names = who.map(name => `@${name}`).join(', ');
    return { ...card, closedAs: 'unverified', outsideWork: who,
      next: `Closed when the swarm ended · not verified here: ${names} wrote on its thread and ${who.length === 1 ? 'is' : 'are'} not in this swarm's member list` };
  });
}

/** Does `record` describe the swarm's current goal epoch? A new goal (different key, or an epoch
 * that started after the end) makes an old end history, not the current state. */
export function endRecordApplies(record, { goalKey = '', startedAt = null } = {}) {
  if (!isRecord(record)) return false;
  if (record.goalKey && goalKey && record.goalKey !== goalKey) return false;
  const startMs = parseUtcMs(startedAt);
  const endMs = parseUtcMs(record.endedAt);
  if (Number.isFinite(startMs) && Number.isFinite(endMs) && startMs > endMs) return false;
  return true;
}

/** The latest lifecycle marker message in `events`: { kind: 'end'|'reopen', eventId, from, reason, ts } or null. */
export function journalLifecycle(events = []) {
  let latest = null;
  for (const ev of events || []) {
    if (ev?.type !== 'message') continue;
    const body = String(ev.data?.text || '');
    // Only the first non-empty line decides: a quoted marker deeper in a message is not a lifecycle event.
    const first = body.split(/\r?\n/).find(line => line.trim()) || '';
    const end = SWARM_END_MARKER.exec(first);
    const reopen = end ? null : SWARM_REOPEN_MARKER.exec(first);
    if (!end && !reopen) continue;
    const hasId = ev.id !== undefined && ev.id !== null && ev.id !== '';
    const id = hasId ? Number(ev.id) : NaN;
    const validId = Number.isFinite(id);
    if (latest && latest.eventId !== null && (!validId || id < latest.eventId)) continue;
    latest = {
      kind: end ? 'end' : 'reopen',
      eventId: validId ? id : null,
      from: text(ev.data?.from) || text(ev.instance) || null,
      reason: text((end || reopen)[1]).replace(/\s*\[swarm:[^\]]*\]\s*$/i, ''),
      ts: ev.ts || ev.timestamp || null,
    };
  }
  return latest;
}

const LIVE_STATES = new Set(['active', 'listening', 'blocked', 'launching']);

function lifeByHandle(events) {
  const latest = new Map();
  for (const ev of events || []) {
    if (ev?.type !== 'life' && ev?.type !== 'status') continue;
    const h = String(ev.instance || '').toLowerCase();
    if (!h) continue;
    const prev = latest.get(h) || { life: null, status: null };
    if (ev.type === 'life') latest.set(h, { ...prev, life: ev.data?.action || null, status: null });
    else latest.set(h, { ...prev, status: ev.data?.status || null });
  }
  return latest;
}

/**
 * Which enrolled members are still running? `agents` are projected outer agents (adapter
 * project-hcom: `disconnected` means hcom recorded a `stopped` life event whose snapshot matches
 * this row's created_at generation). That is the only stop evidence accepted for a visible row,
 * apart from a failed launch as the row's latest life event. A handle that appears in the
 * swarm's journal but has no visible row is enrolled too; it counts as stopped only when its
 * latest life event is a stop with no later status report. A fresh Antigravity IDLE maps to
 * `listening`: not terminal. One idle past the bridge's parked threshold (no running child)
 * arrives as `inactive` with `parked: true`: the session finished or was terminated, so it is
 * terminal; it reopens the swarm as soon as it runs again. Anything unproven keeps it open.
 */
export function memberTerminalState(agents = [], events = []) {
  const members = [];
  const life = lifeByHandle(events);
  const seen = new Set();
  for (const a of agents || []) {
    if (!a?.id) continue;
    const handle = String(a._rawName || a.id).split('/').pop();
    seen.add(handle.toLowerCase());
    const kidsLive = Array.isArray(a.children) && a.children.some(c => c && LIVE_STATES.has(c.state));
    let terminal = false;
    if (!kidsLive) {
      if (a.state === 'disconnected') terminal = true;
      else if (a.state === 'inactive' && a.parked === true) terminal = true;
      else if (a.state === 'inactive' || a.state === 'error') terminal = life.get(handle.toLowerCase())?.life === 'launch_failed';
    }
    members.push({ id: a.id, handle, state: a.state || 'unknown', terminal });
  }
  for (const [handle, rec] of life) {
    if (seen.has(handle)) continue;
    // A row that vanished: stopped only on a stop with nothing reported after it.
    const terminal = (rec.life === 'stopped' && !rec.status) || rec.life === 'launch_failed';
    members.push({ id: handle, handle, state: terminal ? 'disconnected' : 'unknown', terminal });
  }
  const stillRunning = members.filter(m => !m.terminal);
  return { members, stillRunning, allStopped: members.length > 0 && stillRunning.length === 0 };
}

/**
 * Which board to freeze at the end: the board rebuilt now, or the last board seen while the swarm
 * was live (runtime/swarm-members.json). The rebuild reads a bounded journal window, so a swarm
 * that ends hours after its work loses its early verdicts; the live board keeps them. The board
 * with more verified (Done) cards wins; a tie keeps the current board.
 */
export function freezeCandidate(board = [], lastLiveBoard = null) {
  const cur = Array.isArray(board) ? board : [];
  const prev = Array.isArray(lastLiveBoard) ? lastLiveBoard : [];
  const done = cards => cards.filter(c => c && c.lane === 'done').length;
  return prev.length && done(prev) > done(cur) ? prev : cur;
}

function lastEventId(events = []) {
  let max = 0;
  for (const ev of events || []) {
    const id = Number(ev?.id);
    if (Number.isFinite(id) && id > max) max = id;
  }
  return max;
}

export function liveLifecycle(stillRunning = []) {
  return {
    state: 'live', endedAt: null, endedBy: null, reason: '', source: null, eventId: null, goalGen: null,
    stillRunning: stillRunning.map(m => m.id),
  };
}

/**
 * Resolve a swarm's lifecycle and, when ended, its settled final board.
 * Pure apart from optional persistence (`persist: true` writes/archives records).
 * `ends` can be the snapshot's current read-only records. `otherSwarms` accepts a map or a
 * function that builds one only when a complete journal can establish the goal's participants.
 * @returns {{ lifecycle, record, board, ended, changed }}
 */
export function resolveSwarmLifecycle({
  runtimeDir, swarmId, isDefault = false, goal = '', epoch = {}, events = [], agents = [], board = [],
  settleBoard, label = '', directory = null, persist = false, now = () => new Date().toISOString(),
  lastLiveBoard = null, lead = '', members = [], journalMessages = null, otherSwarms = null,
  ends = loadSwarmEnds(runtimeDir),
}) {
  const goalKey = epoch.goalKey || normalizeGoalKey(goal);
  const goalStartedAt = epoch.startedAt || null;
  const goalGen = Number.isInteger(epoch.gen) ? epoch.gen : 0;
  let record = ends.swarms[swarmId] || null;
  let changed = false;
  const terminal = memberTerminalState(agents, events);
  const journal = journalLifecycle(events);

  if (record && !endRecordApplies(record, { goalKey, startedAt: goalStartedAt })) {
    if (persist) reopenSwarmEnd(runtimeDir, swarmId, { reason: 'new goal epoch' });
    record = null;
    changed = true;
  }
  // A reopen marker after the end (journaled by `./starling end --undo`) reopens it.
  if (record && journal?.kind === 'reopen' && journal.eventId && journal.eventId > (record.eventId || record.eventFence || 0)) {
    if (persist) reopenSwarmEnd(runtimeDir, swarmId, { reason: journal.reason || 'reopened', by: journal.from, eventId: journal.eventId });
    record = null;
    changed = true;
  }
  // An automatic end lasts only while nobody comes back: a member running again with newer
  // journal activity than the end reopens it. An operator end stays until `--undo` or a new goal.
  if (record?.source === 'auto' && terminal.stillRunning.length && lastEventId(events) > (record.eventFence || 0)) {
    if (persist) reopenSwarmEnd(runtimeDir, swarmId, { reason: 'a member is running again' });
    record = null;
    changed = true;
  }
  // An idle end lasts until someone works or posts again. Listening birds and heartbeats do not reopen it.
  if (record?.source === 'idle') {
    const why = idleEndReopens(record, { events, agents, lead, members, board, swarm: swarmId });
    if (why) {
      if (persist) reopenSwarmEnd(runtimeDir, swarmId, { reason: why });
      record = null;
      changed = true;
    }
  }
  // The journal is evidence on its own: a SWARM-END with no record (lost runtime file) is rebuilt.
  if (!record && journal?.kind === 'end') {
    const archived = ends.history.some(h => h.swarm === swarmId && h.eventId === journal.eventId && h.reopenedAt);
    if (!archived) {
      record = {
        swarm: swarmId, goalKey, goalStartedAt, goalGen, endedAt: journal.ts || now(), endedBy: journal.from,
        reason: journal.reason || 'ended', source: 'operator', eventId: journal.eventId,
        eventFence: lastEventId(events), label, directory, goal, board: null,
      };
      changed = true;
    }
  }
  if (!record && !isDefault && terminal.allStopped) {
    record = {
      swarm: swarmId, goalKey, goalStartedAt, goalGen, endedAt: now(), endedBy: null,
      reason: 'every member stopped', source: 'auto', eventId: null, eventFence: lastEventId(events),
      label, directory, goal, board: null,
    };
    changed = true;
  }
  if (!record) {
    return { lifecycle: liveLifecycle(terminal.stillRunning), record: null, board, ended: false, changed };
  }
  const settle = typeof settleBoard === 'function' ? settleBoard : b => b;
  // The final board is frozen at the end. Later journal or roster changes cannot rewrite it.
  // `board: null` means "not captured yet"; an explicitly stored array (even empty) is final.
  const frozen = Array.isArray(record.board) ? record.board : settle(freezeCandidate(board, lastLiveBoard));
  let finalBoard = settle(frozen);
  if (!Array.isArray(record.board)) {
    record = { ...record, board: finalBoard };
    changed = true;
  }
  // R10/R11: who is tied to the goal, written once on the record for every kind of end (the rule is in
  // bridge/goal-ties.mjs; the end summary reads the list from here). Absent means not computed.
  if (!Array.isArray(record.goalBirds) && typeof journalMessages === 'function') {
    try {
      const listed = [...(members || []), lead, ...(agents || []).map(a => a?._rawName || a?.id)].filter(Boolean);
      const messages = journalMessages();
      const from = Date.parse(record.goalStartedAt || goalStartedAt || '');
      // A journal that begins after the goal did cannot say who wrote before it began: the list would be
      // short for ever. It stays absent (not computed).
      const covered = !Number.isFinite(from) || (messages.length > 0 && Date.parse(messages[0].ts) <= from);
      if (covered) {
        const { birds } = goalTies({ board: finalBoard, events: messages, goalStartedAt: record.goalStartedAt || goalStartedAt,
          endedAt: record.endedAt, members: listed, swarm: swarmId,
          otherSwarms: typeof otherSwarms === 'function' ? otherSwarms() : otherSwarms });
        finalBoard = closeOutsideWork(finalBoard, birds);
        record = { ...record, goalBirds: birds, board: finalBoard };
        changed = true;
      }
    } catch (err) {
      console.error('[swarm-end] could not list the birds tied to the goal:', err?.message || err);
    }
  }
  if (persist && changed) saveSwarmEnd(runtimeDir, record);
  const lifecycle = {
    state: 'ended',
    endedAt: record.endedAt,
    endedBy: record.endedBy || null,
    reason: record.reason || '',
    source: record.source,
    eventId: record.eventId ?? null,
    goalGen: record.goalGen ?? goalGen,
    stillRunning: terminal.stillRunning.map(m => m.id),
  };
  return { lifecycle, record, board: finalBoard, ended: true, changed };
}

/**
 * Members whose roster rows hcom has already removed (`hcom kill` deletes the row at once, and
 * its `stopped` life event carries no incarnation snapshot). Each enrolled handle counts as
 * stopped only when its latest life event in the journal is `stopped` and nothing (a status
 * report or a new launch) follows it. Returns { allStopped, stops: [{handle, eventId}] }.
 */
export function journalStoppedMembers(handles = [], events = [], { parked = new Set() } = {}) {
  const wanted = new Set([...handles].map(h => String(h || '').toLowerCase()).filter(Boolean));
  // A parked Antigravity conversation counts as stopped whatever its hcom row last logged.
  const parkedSet = new Set([...(parked || [])].map(h => String(h || '').toLowerCase()));
  const latest = new Map();
  for (const ev of events || []) {
    const h = String(ev?.instance || '').toLowerCase();
    if (!wanted.has(h)) continue;
    if (ev.type === 'life') latest.set(h, { action: ev.data?.action || null, eventId: Number(ev.id) || null });
    else if (ev.type === 'status' && latest.get(h)?.action === 'stopped') latest.set(h, { action: 'status-after-stop', eventId: Number(ev.id) || null });
  }
  const stops = [];
  for (const h of wanted) {
    const rec = latest.get(h);
    if (parkedSet.has(h)) {
      stops.push({ handle: h, eventId: rec?.eventId ?? null, parked: true });
      continue;
    }
    if (rec?.action !== 'stopped') return { allStopped: false, stops: [] };
    stops.push({ handle: h, eventId: rec.eventId });
  }
  return { allStopped: stops.length > 0, stops };
}

/** Build the automatic end record for a swarm whose members all stopped and whose rows vanished. */
export function vanishedSwarmEndRecord({ swarmId, seen, stops, settleBoard, now = () => new Date().toISOString() }) {
  const settle = typeof settleBoard === 'function' ? settleBoard : b => b;
  const fence = Math.max(0, ...stops.map(s => s.eventId || 0));
  return {
    swarm: swarmId,
    goalKey: seen.goalKey || normalizeGoalKey(seen.goal || ''),
    goalStartedAt: seen.goalStartedAt || null,
    goalGen: Number.isInteger(seen.goalGen) ? seen.goalGen : 0,
    endedAt: now(),
    endedBy: null,
    reason: 'every member stopped',
    source: 'auto',
    eventId: null,
    eventFence: fence,
    stops,
    label: seen.label || swarmId,
    directory: seen.directory || null,
    goal: seen.goal || '',
    board: settle(Array.isArray(seen.board) ? seen.board : []),
  };
}
