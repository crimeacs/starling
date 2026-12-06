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

/**
 * goalTies({ board, events, goalStartedAt, endedAt, members, swarm, handle }) ->
 *   { threads, birds, eventIds }
 *
 * `board` is the swarm's board (cards with `thread`); `events` is the WHOLE journal, not the
 * swarm's own (that one is cut by roster, which is what loses the outside birds); `members` is the
 * swarm's member list, the lead included. One spelling per bird: by default the last path segment,
 * without "@", lower case, and without the "<swarm>-" prefix hcom shows a bird of `swarm` under
 * ("bainintro-neon" is "neon"). `handle` replaces that rule with the caller's own.
 *
 * `threads`: the board's card threads, sorted.
 * `birds`: [{ handle, tie: 'member' | 'thread', threads }] sorted by handle. `threads` are the
 *   card threads the bird wrote on in the goal's window, sorted; a member that wrote on none has
 *   []. A member that also wrote keeps 'member'. This is the shape stored as `goalBirds` on an
 *   end record.
 * `eventIds`: a Set of the ids of every message that is part of the goal by the rule.
 */
export function goalTies({ board = [], events = [], goalStartedAt = null, endedAt = null, members = [], swarm = '', handle = null } = {}) {
  const prefix = swarm ? `${String(swarm).toLowerCase()}-` : '';
  const spell = handle || (v => { const h = bare(v); return prefix && h.startsWith(prefix) && h.length > prefix.length ? h.slice(prefix.length) : h; });
  const who = v => { const h = spell(v); return h && !NOT_A_BIRD.test(h) ? h : ''; };
  const threads = new Set();
  for (const card of rows(board)) {
    if (!card || card.workType) continue;
    const thread = threadOf(card.thread);
    if (thread) threads.add(thread);
  }
  const wrote = new Map();
  const eventIds = new Set();
  const from = parseUtcMs(goalStartedAt);
  const to = parseUtcMs(endedAt);
  if (threads.size && Number.isFinite(from)) {
    for (const ev of rows(events)) {
      if (ev?.type !== 'message') continue;
      const thread = threadOf(ev.data?.thread);
      if (!threads.has(thread)) continue;
      const at = parseUtcMs(ev.ts ?? ev.timestamp);
      if (!Number.isFinite(at) || at < from || (Number.isFinite(to) && at > to)) continue;
      const by = who(ev.data?.from || ev.instance);
      if (!by) continue;
      if (Number.isSafeInteger(Number(ev.id))) eventIds.add(Number(ev.id));
      if (!wrote.has(by)) wrote.set(by, new Set());
      wrote.get(by).add(thread);
    }
  }
  const listed = new Set([...(members instanceof Set ? members : rows(members))].map(who).filter(Boolean));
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
