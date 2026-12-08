// Which birds are tied to a goal (R10, R11).
//
// A swarm's member list is who is in its roster. That is not everyone who worked on its goal: a
// lead can hand a card to a bird of another swarm, and a bird that stopped drops out of the roster.
// Swarm `edit` ended with one member on record and five editors and a judge that were not; its end
// read "no verdict or merge for this goal" while five slices were judged and merged.
//
// The rule: a message is part of a goal when it is on a thread of one of the board's cards,
// between the goal's start and the swarm's end, whoever wrote it. Its author is tied to the goal.
// A member is tied whether it wrote or not. Nothing else ties a bird: not a branch, not a mention.
//
// Known limit: two swarms that use the same thread name in the same hours see each other's
// messages on it. A card with no thread ties nobody, and with no known start of the goal no
// message does (an old thread name would reach back into earlier goals).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseUtcMs } from './goal-epoch.mjs';

const rows = v => (Array.isArray(v) ? v : []);
const bare = v => String(v || '').split('/').at(-1).trim().replace(/^@/, '').toLowerCase();
const threadOf = v => String(v ?? '').trim().toLowerCase();
// Starling's own senders and the rider at a terminal are not birds.
const NOT_A_BIRD = /^(?:starling-.*|bigboss|room|operator|cli|\[.*\])$/;
const WORK_THREAD = /(?:^|[\s(|`])#([a-z][a-z0-9_-]*)/gi;

function iterableOf(v) {
  if (!v) return [];
  if (Array.isArray(v) || v instanceof Set) return v;
  if (typeof v !== 'string' && typeof v[Symbol.iterator] === 'function') return v;
  return Array.isArray(v.handles) ? v.handles : [];
}

function replyIdOf(ev) {
  const local = Number(ev?.data?.reply_to_local);
  if (Number.isSafeInteger(local) && local > 0) return local;
  const raw = ev?.data?.reply_to;
  if (raw == null || raw === '') return 0;
  const id = Number(String(raw).split(':')[0].trim());
  return Number.isSafeInteger(id) && id > 0 ? id : 0;
}

const isRequestOrDispatch = ev =>
  String(ev?.data?.intent || '').trim().toLowerCase() === 'request'
  || /^\s*(?:DISPATCH|TASK)\b/i.test(String(ev?.data?.text || ''));

/** Extract `#thread` tags from `## Work` markdown table rows in a PROJECT_ROOM.md string. */
export function extractRoomWorkThreads(markdown) {
  if (typeof markdown !== 'string' || !markdown) return [];
  const threads = new Set();
  let fence = null;
  let inWork = false;
  let pastHeader = false;
  for (const line of markdown.split(/\r\n?|\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
      continue;
    }
    if (marker) { fence = marker[1]; continue; }
    const heading = /^ {0,3}(#{1,2})[ \t]+(.+?)\s*$/.exec(line);
    if (heading) {
      inWork = heading[1] === '##' && heading[2].replace(/\s+#+$/, '').trim().toLowerCase() === 'work';
      pastHeader = false;
      continue;
    }
    if (!inWork) continue;
    if (!line.trim()) { pastHeader = false; continue; }
    if (!line.includes('|')) continue;
    if (!pastHeader) {
      const cells = line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      if (cells.length && cells.every(c => /^:?-{3,}:?$/.test(c))) pastHeader = true;
      continue;
    }
    for (const m of line.matchAll(WORK_THREAD)) threads.add(m[1].toLowerCase());
  }
  return [...threads];
}

function readRoomThreads(roomFile) {
  if (!roomFile || !existsSync(roomFile)) return [];
  try { return extractRoomWorkThreads(readFileSync(roomFile, 'utf-8')); }
  catch { return []; }
}

/**
 * Build an `otherSwarms` map from known swarm registries (`swarms.json`, `swarm-members.json`,
 * `swarm-ends.json`), live descriptors/roster, and room threads, excluding `swarm`.
 * When `includeThreads` is true, returns `{ [otherSwarmId]: { handles: string[], threads: string[] } }`;
 * otherwise returns `{ [otherSwarmId]: string[] }`.
 */
export function otherSwarmsOf({
  swarm = '',
  registry = null,
  remembered = null,
  ends = null,
  descriptors = null,
  roomThreads = null,
  roster = null,
  includeThreads = false,
} = {}) {
  const self = String(swarm || '').trim().toLowerCase();
  const bySwarm = new Map();
  const ensure = rawId => {
    const id = String(rawId || '').trim().toLowerCase();
    if (!id || id === self) return null;
    let entry = bySwarm.get(id);
    if (!entry) { entry = { handles: new Set(), threads: new Set() }; bySwarm.set(id, entry); }
    return entry;
  };
  const addHandles = (rawId, handles) => {
    const entry = ensure(rawId);
    if (!entry) return;
    for (const raw of iterableOf(handles)) {
      const h = bare(raw);
      if (h && !NOT_A_BIRD.test(h)) entry.handles.add(h);
    }
  };
  const addThreads = (rawId, threads) => {
    const entry = ensure(rawId);
    if (!entry) return;
    for (const raw of iterableOf(threads)) {
      const th = threadOf(raw).replace(/^#/, '');
      if (th) entry.threads.add(th);
    }
  };
  const addBoard = (rawId, board) => {
    const threads = [];
    for (const card of rows(board)) {
      if (card && !card.workType && card.thread) threads.push(card.thread);
    }
    if (threads.length) addThreads(rawId, threads);
  };

  const regSwarms = registry?.swarms && typeof registry.swarms === 'object' && !Array.isArray(registry.swarms) ? registry.swarms : registry;
  if (regSwarms && typeof regSwarms === 'object') {
    const entries = regSwarms instanceof Map ? regSwarms.entries() : Object.entries(regSwarms);
    for (const [id, info] of entries) {
      addHandles(id, [...rows(info?.handles), info?.lead?.handle]);
      addThreads(id, info?.threads);
      if (includeThreads) {
        const rf = info?.roomFile || (info?.directory ? join(info.directory, 'PROJECT_ROOM.md') : '');
        if (rf) addThreads(id, readRoomThreads(rf));
      }
    }
  }
  const remSwarms = remembered?.swarms && typeof remembered.swarms === 'object' && !Array.isArray(remembered.swarms) ? remembered.swarms : remembered;
  if (remSwarms && typeof remSwarms === 'object') {
    const entries = remSwarms instanceof Map ? remSwarms.entries() : Object.entries(remSwarms);
    for (const [id, info] of entries) {
      addHandles(id, Array.isArray(info) || info instanceof Set ? info : info?.handles);
      addThreads(id, info?.threads);
      addBoard(id, info?.board);
    }
  }
  const endSwarms = ends?.swarms && typeof ends.swarms === 'object' && !Array.isArray(ends.swarms) ? ends.swarms : ends;
  if (endSwarms && typeof endSwarms === 'object') {
    const entries = endSwarms instanceof Map ? endSwarms.entries() : Object.entries(endSwarms);
    for (const [id, rec] of entries) {
      if (!rec) continue;
      if (Array.isArray(rec.goalBirds)) {
        addHandles(id, rec.goalBirds.filter(b => b?.tie === 'member').map(b => b.handle));
      } else if (!rec.endFacts?.tied) {
        addHandles(id, rec.endFacts?.members);
      }
      addBoard(id, rec.board);
    }
  }
  if (descriptors) {
    for (const d of descriptors) {
      if (!d?.id) continue;
      addHandles(d.id, [
        ...rows(d.roster).map(r => r?.base_name || r?.name),
        d.explicitLead?.handle,
        ...Object.keys(d.sessions || {}),
        ...rows(d.stage?.agents).map(a => a?._rawName || a?.id),
      ]);
      addBoard(d.id, d.board || d.stage?.board);
      for (const row of rows(d.room?.work)) {
        if (row?.thread) addThreads(d.id, [row.thread]);
        for (const cell of [row?.state, row?.task]) {
          if (typeof cell === 'string') {
            for (const m of cell.matchAll(WORK_THREAD)) addThreads(d.id, [m[1]]);
          }
        }
      }
      if (d.roomMd) addThreads(d.id, extractRoomWorkThreads(d.roomMd));
      else if (includeThreads && d.roomFile) addThreads(d.id, readRoomThreads(d.roomFile));
    }
  }
  if (roomThreads && typeof roomThreads === 'object') {
    const entries = roomThreads instanceof Map ? roomThreads.entries() : Object.entries(roomThreads);
    for (const [id, list] of entries) addThreads(id, list);
  }
  for (const row of rows(roster)) {
    if (row?.tag) addHandles(row.tag, [row.base_name, row.name]);
  }
  if (!bySwarm.size) return null;
  const out = {};
  for (const [id, entry] of bySwarm) {
    const handles = [...entry.handles].sort();
    out[id] = includeThreads ? { handles, threads: [...entry.threads].sort() } : handles;
  }
  return out;
}

/**
 * goalTies({ board, events, goalStartedAt, endedAt, members, swarm, handle, otherSwarms }) ->
 *   { threads, birds, eventIds }
 *
 * `board` is the swarm's board (cards with `thread`); `events` is the WHOLE journal, not the
 * swarm's own (that one is cut by roster, which is what loses the outside birds); `members` is the
 * swarm's member list, the lead included. One spelling per bird: by default the last path segment,
 * without "@", lower case, and without the "<swarm>-" prefix hcom shows a bird of `swarm` under
 * ("grove-neon" is "neon"). `handle` replaces that rule with the caller's own.
 *
 * When `otherSwarms` (a Map or `{ [otherSwarmId]: Iterable<handle> }`) is supplied, messages on
 * a matching thread between birds of other swarms that never touch this swarm (neither sender nor
 * recipient is a member or previously invited outside bird, nor a reply to a goal event) are
 * skipped so concurrent swarms sharing generic thread names like `#readme` stay isolated.
 *
 * `threads`: the board's card threads, sorted.
 * `birds`: [{ handle, tie: 'member' | 'thread', threads }] sorted by handle. `threads` are the
 *   card threads the bird wrote on in the goal's window, sorted; a member that wrote on none has
 *   []. A member that also wrote keeps 'member'. This is the shape stored as `goalBirds` on an
 *   end record.
 * `eventIds`: a Set of the ids of every message that is part of the goal by the rule.
 */
export function goalTies({ board = [], events = [], goalStartedAt = null, endedAt = null, members = [], swarm = '', handle = null, otherSwarms = null } = {}) {
  const swarmLower = String(swarm || '').trim().toLowerCase();
  const prefix = swarmLower ? `${swarmLower}-` : '';
  const spell = handle || (v => { const h = bare(v); return prefix && h.startsWith(prefix) && h.length > prefix.length ? h.slice(prefix.length) : h; });
  const who = v => { const h = spell(v); return h && !NOT_A_BIRD.test(h) ? h : ''; };
  const listed = new Set([...(members instanceof Set ? members : rows(members))].map(who).filter(Boolean));

  const others = [];
  if (otherSwarms) {
    const entries = otherSwarms instanceof Map ? otherSwarms.entries() : Object.entries(otherSwarms);
    for (const [rawId, rawSpec] of entries) {
      const id = String(rawId || '').trim().toLowerCase();
      if (!id || id === swarmLower) continue;
      const isScopedObj = Boolean(
        rawSpec && typeof rawSpec === 'object' && !Array.isArray(rawSpec) && !(rawSpec instanceof Set)
        && typeof rawSpec[Symbol.iterator] !== 'function' && ('handles' in rawSpec || 'threads' in rawSpec),
      );
      const rawHandles = isScopedObj ? rawSpec.handles : rawSpec;
      const rawThreads = isScopedObj && rawSpec.threads != null ? rawSpec.threads : null;
      const membersSet = new Set();
      const idPrefix = `${id}-`;
      for (const item of iterableOf(rawHandles)) {
        const b = bare(item);
        if (!b) continue;
        const stripped = b.startsWith(idPrefix) && b.length > idPrefix.length ? b.slice(idPrefix.length) : b;
        if (!listed.has(stripped)) membersSet.add(stripped);
        if (!listed.has(b)) membersSet.add(b);
        const spelled = who(item);
        if (spelled && !listed.has(spelled)) membersSet.add(spelled);
      }
      let threadsSet = null;
      if (rawThreads !== null) {
        threadsSet = new Set();
        for (const t of iterableOf(rawThreads)) {
          const th = threadOf(t).replace(/^#/, '');
          if (th) threadsSet.add(th);
        }
      }
      others.push({ id, prefix: idPrefix, members: membersSet, threads: threadsSet, claimedThreads: new Set() });
    }
  }
  const hasOtherPrefix = (raw, otherPrefix) => {
    const b = bare(raw);
    if (!b || (prefix && b.startsWith(prefix) && b.length > prefix.length)) return false;
    return b.startsWith(otherPrefix) && b.length > otherPrefix.length;
  };
  const owningSwarms = (ev, by) => {
    if (!others.length) return [];
    const matched = [];
    for (const o of others) {
      if ((o.members.has(by) && !listed.has(by)) || hasOtherPrefix(ev.data?.from, o.prefix) || hasOtherPrefix(ev.instance, o.prefix)) {
        matched.push(o);
      }
    }
    return matched;
  };
  const claimsThread = (other, thread) => {
    if (other.threads === null) return true;
    const norm = thread.replace(/^#/, '');
    return other.threads.has(thread) || other.threads.has(norm) || thread.startsWith(other.prefix) || other.claimedThreads.has(thread);
  };

  const threads = new Set();
  for (const card of rows(board)) {
    if (!card || card.workType) continue;
    const thread = threadOf(card.thread);
    if (thread) threads.add(thread);
  }
  const wrote = new Map();
  const eventIds = new Set();
  const goalEventIds = new Set();
  const invited = new Set();
  const from = parseUtcMs(goalStartedAt);
  const to = parseUtcMs(endedAt);
  if (threads.size && Number.isFinite(from)) {
    const matching = [];
    const list = rows(events);
    for (let idx = 0; idx < list.length; idx++) {
      const ev = list[idx];
      if (ev?.type !== 'message') continue;
      const thread = threadOf(ev.data?.thread);
      if (!threads.has(thread)) continue;
      const at = parseUtcMs(ev.ts ?? ev.timestamp);
      if (!Number.isFinite(at) || at < from || (Number.isFinite(to) && at > to)) continue;
      const id = Number(ev.id);
      matching.push({ ev, thread, at, id: Number.isSafeInteger(id) ? id : null, idx });
    }
    matching.sort((a, b) => (a.at - b.at) || (a.id !== null && b.id !== null ? a.id - b.id : 0) || (a.idx - b.idx));
    const parsed = [];
    for (const item of matching) {
      const by = who(item.ev.data?.from || item.ev.instance);
      if (!by) continue;
      parsed.push({
        ...item,
        by,
        recipients: [...rows(item.ev.data?.delivered_to), ...rows(item.ev.data?.mentions)].map(who).filter(Boolean),
        replyId: replyIdOf(item.ev),
        owners: owningSwarms(item.ev, by),
      });
    }
    // For thread-scoped other swarms, an uninvited request/DISPATCH/TASK from an other-swarm bird
    // on `#thread` also establishes that the other swarm uses `#thread`.
    if (others.some(o => o.threads !== null)) {
      const scanInvited = new Set();
      const scanIds = new Set();
      for (const { ev, thread, id, by, recipients, replyId, owners } of parsed) {
        const connected = !listed.size
          || listed.has(by)
          || scanInvited.has(by)
          || recipients.some(r => listed.has(r) || scanInvited.has(r))
          || (replyId > 0 && scanIds.has(replyId));
        if (!connected && owners.length && isRequestOrDispatch(ev)) {
          for (const o of owners) o.claimedThreads.add(thread);
        }
        if (connected || !owners.some(o => claimsThread(o, thread))) {
          if (id !== null) scanIds.add(id);
        }
        if (listed.has(by) || scanInvited.has(by)) {
          for (const r of recipients) scanInvited.add(r);
        }
      }
    }
    for (const { thread, id, by, recipients, replyId, owners } of parsed) {
      const touchesThisSwarm = !listed.size
        || listed.has(by)
        || invited.has(by)
        || recipients.some(r => listed.has(r) || invited.has(r))
        || (replyId > 0 && goalEventIds.has(replyId));
      if (!touchesThisSwarm && owners.some(o => claimsThread(o, thread))) continue;
      if (id !== null) {
        eventIds.add(id);
        goalEventIds.add(id);
      }
      if (listed.has(by) || invited.has(by)) {
        for (const r of recipients) invited.add(r);
      }
      if (!wrote.has(by)) wrote.set(by, new Set());
      wrote.get(by).add(thread);
    }
  }
  const birds = [...new Set([...listed, ...wrote.keys()])].sort().map(name => ({
    handle: name,
    tie: listed.has(name) ? 'member' : 'thread',
    threads: [...(wrote.get(name) || [])].sort(),
  }));
  return { threads: [...threads].sort(), birds, eventIds };
}

/** The handles of a stored `goalBirds` list (or of goalTies().birds), as a Set. An absent list is null: not computed. */
export function goalBirdHandles(goalBirds) {
  if (!Array.isArray(goalBirds)) return null;
  return new Set(goalBirds.map(bird => bare(typeof bird === 'string' ? bird : bird?.handle)).filter(Boolean));
}
