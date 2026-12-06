// R10 (founder, 2026-12-06, swarm bainintro: "bain swarm is clearly done (as indicated by lead chat) but
// board is alive and it looks like it isnt done"). The lead had given its last answer an hour before; two
// birds were still listening, so the swarm never ended, and the board said "Stalled".
//
// A swarm reads as finished when four things hold together (studied on this machine's journal; the replay
// is work/release/evidence/R10/quiet-replay.py):
//   1. no bird is working: no bird or native child is active or launching;
//   2. the lead's turn is over: the lead on this stage is not working, and an Antigravity lead's last step
//      is an answer, not a tool call, an error or a message nobody answered;
//   3. nothing is in flight: no card in Doing that someone can still work on, no Review card a judge
//      holds, no claimed work item;
//   4. nobody has posted in the swarm since (Starling's own messages do not count).
// None of them alone is enough. The bainintro lead ended 35 turns with an answer, two of them "waiting for
// the verdict"; mmofstrat was quiet for 20 minutes while a judge held a review.
//
// What the board then says:
//   under FINISHED_LABEL_AFTER_MS   "Idle 4m"
//   from FINISHED_LABEL_AFTER_MS    "Finished? idle 23m" and what is left
//   at IDLE_END_AFTER_MS            the swarm ends by itself (bridge/swarm-end.mjs, source `idle`)
// A decision the lead asked the rider for holds the swarm at "Waiting for you": it never ends by itself.
// A rider item a bird raised about a stuck bird is a leftover: it does not matter once nobody works.
//
// Everything here is a pure reading of one frame. The bridge keeps the time (bridge/orchestration.mjs).
import { goalTies } from './goal-ties.mjs';
import { handleOf } from './swarm-work.mjs';

const envMs = (name, fallback) => (Number(process.env[name]) > 0 ? Number(process.env[name]) : fallback);
// The lead-idle threshold of bridge/work-watch.mjs: nine in ten gaps between a lead's dispatches are shorter.
export const FINISHED_LABEL_AFTER_MS = envMs('STARLING_FINISHED_LABEL_MS', 10 * 60 * 1000);
// Measured 2026-12-06 over every swarm in the journal: 32 quiet stretches of 10 minutes or more resumed
// later; 18 lasted 33 minutes or less and 14 lasted 60 minutes or more, none in between.
export const IDLE_END_AFTER_MS = envMs('STARLING_IDLE_END_MS', 45 * 60 * 1000);

const WORKING = new Set(['active', 'launching']);
const SYSTEM_SENDER = /^(?:starling-|\[hcom-events\]$)/i;
const ms = raw => {
  if (typeof raw === 'number') return raw;
  const s = String(raw || '').trim();
  return Date.parse(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(s) ? s.replace(' ', 'T') + 'Z' : s);
};
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function quietAge(delta) {
  const m = Math.max(0, Math.floor(delta / 60000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h${m % 60 ? ` ${m % 60}m` : ''}` : `${Math.floor(h / 24)}d`;
}

/** Can this bird still do work? A bird that left, a parked conversation or one out of capacity cannot. */
function canWork(agent, unable) {
  if (!agent) return false;
  if (agent.state === 'disconnected' || agent.parked === true) return false;
  if (agent.capacity?.state === 'exhausted') return false;
  return !unable.has(agent.id);
}

/**
 * Whose work is in this swarm. The bridge gives a swarm every message its lead sends or receives, and a
 * lead can lead several swarms: a verdict another swarm's judge sends that lead is not work here.
 * `members` are the swarm's birds without the lead; `threads` are the threads of the board's cards.
 */
export function swarmScope({ agents = [], members = [], board = [], lead = '', swarm = '' } = {}) {
  const prefix = swarm ? `${String(swarm).toLowerCase()}-` : '';
  const name = raw => { const h = handleOf(raw); return prefix && h.startsWith(prefix) && h.length > prefix.length ? h.slice(prefix.length) : h; };
  const leadName = name(lead);
  const birds = new Set([...members, ...agents.filter(agent => !agent?.isLead).map(agent => agent?.id)].map(name).filter(h => h && h !== leadName));
  const threads = new Set(board.filter(card => card && !card.workType && card.thread).map(card => String(card.thread).trim().toLowerCase()));
  return { name, lead: leadName, birds, threads };
}

/**
 * Is this journal event work in the swarm? Returns what happened ("@x posted (#12)", "@x is working
 * again") or ''. A post counts when a bird of the swarm wrote it, when it is on a thread of one of the
 * board's cards (whoever wrote it), or when the lead sent it to a bird of the swarm. A bird's own working
 * status counts. Starling's own messages, an end or reopen marker, the delivery of a message, the lead's
 * status (it may work in another swarm) and anything sent to the lead from outside the swarm do not.
 */
export function workInSwarm(ev, scope) {
  if (ev?.type === 'message') {
    const raw = String(ev.data?.from || '');
    if (!raw || SYSTEM_SENDER.test(raw) || /^\s*SWARM-(?:END|REOPEN)\s*:/i.test(String(ev.data?.text || ''))) return '';
    const from = scope.name(raw);
    const onCard = scope.threads.has(String(ev.data?.thread || '').trim().toLowerCase());
    const mine = from === scope.lead
      ? onCard || [...(ev.data?.delivered_to || []), ...(ev.data?.mentions || [])].some(to => scope.birds.has(scope.name(to)))
      : onCard || scope.birds.has(from);
    return mine ? `@${from} posted (#${ev.id})` : '';
  }
  if (ev?.type === 'status' && ev.data?.status === 'active' && !/^deliver:/.test(ev.data?.context || '')) {
    const who = scope.name(ev.instance);
    return scope.birds.has(who) ? `@${who} is working again` : '';
  }
  return '';
}

/**
 * The newest sign of work in one swarm: a post or a working status that is this swarm's (workInSwarm),
 * the end of an Antigravity conversation's last turn, the newest change of a card. Returns ms, or null
 * when the frame holds no sign at all.
 */
export function lastSignOfWork({ events = [], board = [], agents = [], lead = '', members = [], swarm = '' } = {}) {
  let last = -Infinity;
  const note = raw => { const at = ms(raw); if (Number.isFinite(at) && at > last) last = at; };
  const scope = swarmScope({ agents, members, board, lead, swarm });
  for (const ev of events) if (workInSwarm(ev, scope)) note(ev.ts || ev.timestamp);
  for (const card of board) if (card && !card.workType) note(card.freshness?.lastEventAt);
  for (const agent of agents) if (agent?.turn?.lastStepAt) note(agent.turn.lastStepAt);
  return Number.isFinite(last) ? last : null;
}

/**
 * What is left on a board nobody works on. `outside` maps a card id to the handles, not members of this
 * swarm, that posted on its thread: their work happened, so the card is not "never started".
 */
export function leftovers({ board = [], riderItems = [], outside = new Map(), queued = [] } = {}) {
  const cards = board.filter(card => card && !card.workType);
  const todo = cards.filter(card => card.lane === 'todo');
  const elsewhere = todo.filter(card => outside.get(card.id)?.length);
  return {
    neverStarted: todo.length - elsewhere.length,
    outsideWork: elsewhere.length,
    neverJudged: cards.filter(card => card.lane === 'review').length,
    unfinished: cards.filter(card => card.lane === 'doing').length,
    decisions: riderItems.length,
    queued: queued.length,
  };
}

/** "2 cards never started, 1 never judged", or "" when nothing is left. */
export function leftoverLine(left) {
  if (!left) return '';
  const bits = [];
  if (left.neverStarted) bits.push(`${plural(left.neverStarted, 'card')} never started`);
  if (left.outsideWork) bits.push(`${plural(left.outsideWork, 'card')} that outside birds wrote on`);
  if (left.unfinished) bits.push(`${left.unfinished} left unfinished`);
  if (left.neverJudged) bits.push(`${left.neverJudged} never judged`);
  if (left.decisions) bits.push(`${plural(left.decisions, 'decision')} never answered`);
  if (left.queued) bits.push(`${plural(left.queued, 'queued item')} never taken`);
  return bits.join(', ');
}

/**
 * Read one swarm's frame.
 * @param entry     the swarm entry (stage.agents, stage.board without work cards, goal)
 * @param requests  the work journal (every swarm)
 * @param lead      the lead's handle
 * @param workers   confirmedWorkers: a bird with unread messages counts as working
 * @param unable    agentId -> reason, birds that cannot work
 * @param since     ms of the last sign of work (from lastSignOfWork and the bridge's memory), or null
 * @param outside   card id -> handles outside this swarm that posted on the card's thread
 * @returns null while the swarm works, stalls or has delivered nothing; otherwise
 *   { state: 'waiting' | 'idle' | 'finished', since, idleMs, left, line, text, endDue, endsInMs, asked }
 */
export function readQuiet({ entry, requests = [], lead = '', workers = [], unable = new Map(), since = null, outside = new Map(), now = Date.now(),
  labelAfter = FINISHED_LABEL_AFTER_MS, endAfter = IDLE_END_AFTER_MS } = {}) {
  const stage = entry?.stage;
  if (!stage || entry.ended || stage.lifecycle?.state === 'ended') return null;
  const agents = (stage.agents || []).filter(agent => agent?.id);
  const byId = new Map(agents.map(agent => [agent.id, agent]));
  const isLead = agent => agent.isLead === true || (lead && handleOf(agent.id) === lead);
  // hcom's own row for a bird (confirmedWorkers): working, or listening with messages it has not read yet.
  // It counts only for a bird that can work. A bird out of capacity stays "active" in hcom for hours, inside
  // the delivery of a message it never read (bainintro: `active`, `deliver:<lead>`, 16769 s old, 16 unread).
  const busyWorkers = new Set(workers.filter(worker => WORKING.has(worker.state) && canWork(worker.agent, unable)).map(worker => worker.agent?.id));

  // 1. Nobody works.
  for (const agent of agents) {
    if (isLead(agent)) continue;
    if (WORKING.has(agent.state) || busyWorkers.has(agent.id)) return null;
    if ((agent.children || []).some(child => child && WORKING.has(child.state))) return null;
  }
  // 2. The lead's turn is over. A lead whose state is not known is not known to have finished, and a turn
  // that waits at a permission prompt is not over.
  for (const agent of agents.filter(isLead)) {
    if (WORKING.has(agent.state) || agent.state === 'unknown') return null;
    if (agent.state === 'blocked' && agent.capacity?.state !== 'exhausted') return null;
    if ((agent.children || []).some(child => child && WORKING.has(child.state))) return null;
    if (agent.turn && agent.turn.lastStep !== 'answer') return null;
  }
  // 3. Nothing is in flight.
  const board = (stage.board || []).filter(card => card && !card.workType);
  for (const card of board) {
    if (card.lane === 'doing') {
      const holders = [card.ownerId, card.reviewerId, card.awaitingId].filter(Boolean);
      // A card in Doing with nobody named is still someone's work until the board says otherwise.
      if (!holders.length || holders.some(id => canWork(byId.get(id), unable))) return null;
    } else if (card.lane === 'review') {
      if (card.outsideTo?.length) return null;
      if ([card.reviewerId, card.awaitingId].filter(Boolean).some(id => canWork(byId.get(id), unable))) return null;
    }
  }
  const startedAt = entry.goal?.startedAt ?? null;
  const mine = requests.filter(item => item.swarm === entry.id && item.startedAt === startedAt);
  const byHandle = new Map(agents.map(agent => [handleOf(agent.id), agent]));
  if (mine.some(item => (item.state === 'claimed' || item.state === 'dispatching') && canWork(byHandle.get(handleOf(item.assignedTo)), unable))) return null;
  // A question, or a card offered for takeover, that birds are still being asked about is in flight:
  // bridge/swarm-work.mjs asks one bird at a time and marks the request `nobody` when none is left. Help for
  // a stuck bird is not: once nobody works it is help no one needs, and it closes with the stall.
  if (mine.some(item => item.type === 'help' && item.state === 'open' && !item.nobody && !item.stall)) return null;
  // A swarm that has delivered nothing has not finished: it has not started, or it is stuck.
  if (!board.some(card => card.lane === 'done' || card.lane === 'review')) return null;

  const stuckThreads = new Set(mine.filter(item => item.stall || item.takeover).map(item => item.thread));
  // What is the rider's: a decision someone asked for, and a help request nobody in the swarm can take
  // (bridge/swarm-work.mjs shows it as a Rider card).
  const open = mine.filter(item => item.state !== 'done' && (item.type === 'human' || item.nobody));
  // A question about a stuck bird, or its cards that nobody can take over, does not matter once nobody
  // works. Anything else waits for the rider.
  const moot = item => (item.type === 'human'
    ? handleOf(item.requestedBy) !== lead && !['impossible', 'integrity'].includes(item.reason) && stuckThreads.has(item.thread)
    : Boolean(item.stall || item.takeover));
  const asked = open.filter(item => !moot(item));
  const at = Number.isFinite(since) ? Math.min(since, now) : now;
  const idleMs = now - at;
  // What the lead or a bird put in the queue and no bird took: left like a card nobody started.
  const queued = mine.filter(item => item.type === 'backlog' && item.state === 'open' && !item.autoWork);
  const left = leftovers({ board, riderItems: open.filter(moot), outside, queued });
  const line = leftoverLine(left);
  const base = { since: new Date(at).toISOString(), idleMs, left, line, endDue: false, endsInMs: null };
  if (asked.length) {
    return { ...base, state: 'waiting', asked: asked.length, text: `Waiting for you · ${quietAge(idleMs)}` };
  }
  if (idleMs < labelAfter) return { ...base, state: 'idle', asked: 0, text: `Idle ${quietAge(idleMs)}` };
  return { ...base, state: 'finished', asked: 0, text: `Finished? idle ${quietAge(idleMs)}`,
    endDue: idleMs >= endAfter, endsInMs: Math.max(0, endAfter - idleMs) };
}

/**
 * Card threads that birds outside the member list wrote on, from a list of goal-tied birds
 * (bridge/goal-ties.mjs: tie "thread"): lower-cased thread -> handles, sorted.
 */
export function outsideByThread(goalBirds = []) {
  const out = new Map();
  for (const bird of Array.isArray(goalBirds) ? goalBirds : []) {
    if (bird?.tie !== 'thread') continue;
    for (const thread of bird.threads || []) out.set(thread, [...(out.get(thread) || []), bird.handle].sort());
  }
  return out;
}

/**
 * For each To do card of a quiet swarm: the birds tied to the goal by its thread that are not members of
 * this swarm. The rule is the one shared rule (bridge/goal-ties.mjs); `events` is every swarm's window,
 * because a bird spawned under another swarm's tag is in that swarm's.
 */
export function outsideWork({ board = [], members = [], lead = '', events = [], goalStartedAt = null, swarm = '' } = {}) {
  const todo = board.filter(card => card && !card.workType && card.lane === 'todo' && card.thread);
  const out = new Map();
  if (!todo.length) return out;
  const byThread = outsideByThread(goalTies({ board: todo, events, goalStartedAt, members: [...members, lead].filter(Boolean), swarm }).birds);
  for (const card of todo) {
    const who = byThread.get(String(card.thread).trim().toLowerCase());
    if (who?.length) out.set(card.id, who);
  }
  return out;
}

/** The reason line of an idle end record: how long, and what was left. */
export function idleEndReason(quiet) {
  return `Idle ${quietAge(quiet.idleMs)} after the last sign of work: no bird working, nothing in flight${quiet.line ? `. Left: ${quiet.line}` : ''}`;
}

/** The note under the end summary of a swarm that ended by itself. */
export const IDLE_END_NOTE = 'Nobody had worked or posted for the grace period, so the swarm ended by itself; Starling wrote this from the board. A new dispatch reopens it.';

/**
 * Does something after an idle end reopen it? A post by the lead or a bird, a bird working again, or (for
 * a lead bound to this swarm alone) its conversation running again. Heartbeats, deliveries of a message
 * and Starling's own messages do not.
 */
export function idleEndReopens(record, { events = [], agents = [], lead = '', members = [], board = [], swarm = '' } = {}) {
  const fence = Number(record?.eventFence) || 0;
  const scope = swarmScope({ agents, members, board: [...(Array.isArray(record?.board) ? record.board : []), ...board], lead, swarm });
  for (const ev of events) {
    const id = Number(ev?.id);
    if (!Number.isFinite(id) || id <= fence) continue;
    const why = workInSwarm(ev, scope);
    if (why) return why;
  }
  const endedAt = ms(record?.endedAt);
  for (const agent of agents) {
    // An Antigravity lead has no status events: its run state is what says it runs again.
    if (agent?.isLead && agent.turn && WORKING.has(agent.state)) return 'the lead is working again';
    if (!agent?.isLead && agent?.turn && WORKING.has(agent.state) && ms(agent.turn.lastStepAt) > endedAt) return `@${handleOf(agent.id)} is working again`;
  }
  return null;
}
