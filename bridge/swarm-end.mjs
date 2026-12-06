// Swarm lifecycle: how a Starling swarm ends, and the durable record that keeps it ended.
//
// A swarm ends in one of two ways:
//   - operator: `./starling end --swarm <id>` journals a `SWARM-END:` message and writes the record;
//   - auto: every enrolled member's CURRENT incarnation has a matching terminal event (hcom
//     `life stopped` for that created_at generation, or a failed launch). A member that is
//     listening, active, blocked, launching or unknown keeps the swarm open.
// The record (runtime/swarm-ends.json) is tied to the swarm's goal and carries the final settled
// board, so a bridge restart or hcom roster cleanup shows the same Ended stage. Records are never
// deleted: a reopen (`--undo`, a `SWARM-REOPEN:` marker, a new goal, or an auto-ended member
// coming back) moves the record into `history`.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { normalizeGoalKey, parseUtcMs } from './goal-epoch.mjs';

export const SWARM_END_MARKER = /^\s*SWARM-END\s*:\s*(.*)$/im;
export const SWARM_REOPEN_MARKER = /^\s*SWARM-REOPEN\s*:\s*(.*)$/im;

const isRecord = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const text = v => (typeof v === 'string' ? v.trim() : '');

export function swarmEndsFile(runtimeDir) {
  return process.env.STARLING_SWARM_ENDS_FILE || join(runtimeDir, 'swarm-ends.json');
}

export function loadSwarmEnds(runtimeDir) {
  const file = swarmEndsFile(runtimeDir);
  if (!existsSync(file)) return { swarms: {}, history: [] };
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf-8'));
    return {
      swarms: isRecord(parsed?.swarms) ? parsed.swarms : {},
      history: Array.isArray(parsed?.history) ? parsed.history : [],
    };
  } catch {
    return { swarms: {}, history: [] };
  }
}

function writeSwarmEnds(runtimeDir, data) {
  const file = swarmEndsFile(runtimeDir);
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  renameSync(tmp, file);
}

/** Store `record` as the swarm's current end. A different earlier record moves to history. */
export function saveSwarmEnd(runtimeDir, record) {
  const data = loadSwarmEnds(runtimeDir);
  const prev = data.swarms[record.swarm];
  if (prev && prev !== record && prev.endedAt !== record.endedAt) {
    data.history.push({ ...prev, supersededAt: new Date().toISOString() });
  }
  data.swarms[record.swarm] = record;
  writeSwarmEnds(runtimeDir, data);
  return record;
}

/** Reopen: the current record moves to history with when/why. Returns the archived record or null. */
export function reopenSwarmEnd(runtimeDir, swarmId, { reason = '', by = null, eventId = null } = {}) {
  const data = loadSwarmEnds(runtimeDir);
  const prev = data.swarms[swarmId];
  if (!prev) return null;
  const archived = { ...prev, reopenedAt: new Date().toISOString(), reopenedBy: by, reopenReason: reason, reopenEventId: eventId };
  data.history.push(archived);
  delete data.swarms[swarmId];
  writeSwarmEnds(runtimeDir, data);
  return archived;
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
    const end = SWARM_END_MARKER.exec(body);
    const reopen = end ? null : SWARM_REOPEN_MARKER.exec(body);
    if (!end && !reopen) continue;
    // Only the first line decides: a quoted marker deeper in a message is not a lifecycle event.
    const first = body.split('\n').find(line => line.trim()) || '';
    if (!/^\s*SWARM-(?:END|REOPEN)\s*:/i.test(first)) continue;
    const id = Number(ev.id);
    if (latest && Number.isFinite(id) && id < latest.eventId) continue;
    latest = {
      kind: end ? 'end' : 'reopen',
      eventId: Number.isFinite(id) ? id : null,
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
 * @returns {{ lifecycle, record, board, ended, changed }}
 */
export function resolveSwarmLifecycle({
  runtimeDir, swarmId, isDefault = false, goal = '', epoch = {}, events = [], agents = [], board = [],
  settleBoard, label = '', directory = null, persist = false, now = () => new Date().toISOString(),
  lastLiveBoard = null,
}) {
  const goalKey = epoch.goalKey || normalizeGoalKey(goal);
  const goalStartedAt = epoch.startedAt || null;
  const goalGen = Number.isInteger(epoch.gen) ? epoch.gen : 0;
  const ends = loadSwarmEnds(runtimeDir);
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
  const finalBoard = settle(frozen);
  if (!Array.isArray(record.board)) {
    record = { ...record, board: finalBoard };
    changed = true;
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
