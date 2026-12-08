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
import { parseUtcMs } from './goal-epoch.mjs';

const rows = v => (Array.isArray(v) ? v : []);
const bare = v => String(v || '').split('/').at(-1).trim().replace(/^@/, '').toLowerCase();
const threadOf = v => String(v ?? '').trim().toLowerCase();
// Starling's own senders and the rider at a terminal are not birds.
const NOT_A_BIRD = /^(?:starling-.*|bigboss|room|operator|cli|\[.*\])$/;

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

/**
 * Build an `otherSwarms` map ({ [otherSwarmId]: string[] }) from known swarm registries
 * (`swarms.json` and `swarm-members.json`) and optional live descriptors, excluding `swarm`.
 */
export function otherSwarmsOf({ swarm = '', registry = null, remembered = null, descriptors = null } = {}) {
  const self = String(swarm || '').trim().toLowerCase();
  const bySwarm = new Map();
  const add = (rawId, handles) => {
    const id = String(rawId || '').trim().toLowerCase();
    if (!id || id === self) return;
    let set = bySwarm.get(id);
    if (!set) { set = new Set(); bySwarm.set(id, set); }
    for (const raw of iterableOf(handles)) {
      const h = bare(raw);
      if (h && !NOT_A_BIRD.test(h)) set.add(h);
    }
  };
  const regSwarms = registry?.swarms && typeof registry.swarms === 'object' && !Array.isArray(registry.swarms) ? registry.swarms : registry;
  if (regSwarms && typeof regSwarms === 'object') {
    const entries = regSwarms instanceof Map ? regSwarms.entries() : Object.entries(regSwarms);
    for (const [id, info] of entries) add(id, [...rows(info?.handles), info?.lead?.handle]);
  }
  const remSwarms = remembered?.swarms && typeof remembered.swarms === 'object' && !Array.isArray(remembered.swarms) ? remembered.swarms : remembered;
  if (remSwarms && typeof remSwarms === 'object') {
    const entries = remSwarms instanceof Map ? remSwarms.entries() : Object.entries(remSwarms);
    for (const [id, info] of entries) add(id, Array.isArray(info) || info instanceof Set ? info : info?.handles);
  }
  if (descriptors) {
    for (const d of descriptors) {
      if (!d?.id) continue;
      add(d.id, [
        ...rows(d.roster).map(r => r?.base_name || r?.name),
        d.explicitLead?.handle,
        ...Object.keys(d.sessions || {}),
      ]);
    }
  }
  if (!bySwarm.size) return null;
  const out = {};
  for (const [id, set] of bySwarm) out[id] = [...set].sort();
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

  const otherIds = new Set();
  const otherMembers = new Set();
  if (otherSwarms) {
    const entries = otherSwarms instanceof Map ? otherSwarms.entries() : Object.entries(otherSwarms);
    for (const [rawId, rawHandles] of entries) {
      const id = String(rawId || '').trim().toLowerCase();
      if (!id || id === swarmLower) continue;
      otherIds.add(id);
      const idPrefix = `${id}-`;
      for (const item of iterableOf(rawHandles)) {
        const b = bare(item);
        if (!b) continue;
        const stripped = b.startsWith(idPrefix) && b.length > idPrefix.length ? b.slice(idPrefix.length) : b;
        if (!listed.has(stripped)) otherMembers.add(stripped);
        if (!listed.has(b)) otherMembers.add(b);
        const spelled = who(item);
        if (spelled && !listed.has(spelled)) otherMembers.add(spelled);
      }
    }
  }
  const hasOtherPrefix = raw => {
    const b = bare(raw);
    if (!b || (prefix && b.startsWith(prefix) && b.length > prefix.length)) return false;
    for (const id of otherIds) {
      const p = `${id}-`;
      if (b.startsWith(p) && b.length > p.length) return true;
    }
    return false;
  };
  const ownedByOther = (ev, by) => {
    if (!otherIds.size) return false;
    if (otherMembers.has(by) && !listed.has(by)) return true;
    return hasOtherPrefix(ev.data?.from) || hasOtherPrefix(ev.instance);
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
    for (const { ev, thread, id } of matching) {
      const by = who(ev.data?.from || ev.instance);
      if (!by) continue;
      const recipients = [...rows(ev.data?.delivered_to), ...rows(ev.data?.mentions)].map(who).filter(Boolean);
      const replyId = replyIdOf(ev);
      const touchesThisSwarm = !listed.size
        || listed.has(by)
        || invited.has(by)
        || recipients.some(r => listed.has(r) || invited.has(r))
        || (replyId > 0 && goalEventIds.has(replyId));
      if (!touchesThisSwarm && ownedByOther(ev, by)) continue;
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
