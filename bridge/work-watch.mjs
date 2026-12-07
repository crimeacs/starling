// R7 (founder, 2026-12-06, swarm bainintro: "why is this agent idling instead of working in parallel?").
// Three reasons a bird sat idle while the board said its work was assigned, and what Starling says now:
//
//   undelivered  the assignment has not reached the bird (bridge/agy-relay.mjs keeps the records): the card
//                and the bird say "Not delivered to @x · sending", "· retrying", then "Could not deliver to
//                @x", never "assigned"; the sender is told once, and the card is offered to the swarm.
//                When Starling cannot tell whether it arrived (the send got no answer and the conversation
//                was busy or unreadable) they say "May not have reached @x": the sender is told once, and
//                nothing is offered or requeued, because the bird may be about to start it;
//   approval     a bird waits on a permission prompt. It cannot answer it itself, and in a headless session
//                nobody is at its terminal. The lead is told with the tool and command asked for; after a
//                grace a headless bird counts as unable to work (a bird with a person at its terminal keeps
//                its cards). Starling never approves anything;
//   idle         cards wait in To do or Review, or queue items wait unclaimed, while a live bird with
//                capacity has nothing, and the lead has not dispatched for a while: the lead is told once.
//
// Everything here is a pure reading of one frame. The bridge sends the messages (bridge/orchestration.mjs).
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { handleOf } from './swarm-work.mjs';
import { IDLE_END_AFTER_MS } from './swarm-quiet.mjs';

// A prompt someone is answering clears within seconds. One that stands for 20 s is waiting for nobody.
export const APPROVAL_NOTICE_AFTER_MS = 20 * 1000;
// Two minutes, then the bird's cards are offered to its peers (R8, lead's decision 2026-12-06: the founder's
// rule is that a stuck bird is dealt with inside the swarm, and nobody can answer a headless bird's prompt,
// so there is little to wait for). An unclaimed offer is withdrawn when the bird works again.
export const APPROVAL_GRACE_MS = 2 * 60 * 1000;
// Measured on this machine's journal, 2026-12-06: 637 gaps between consecutive dispatches of 5 leads have
// median 0.7 min, p75 3.4 min, p90 9.7 min, p95 17 min. A lead silent for 10 minutes is outside nine in ten
// of its own gaps. It is also the goal clock's IDLE_CAP_MS, the point where a bird counts as silent.
export const IDLE_NUDGE_AFTER_MS = 10 * 60 * 1000;

const OPEN = new Set(['todo', 'doing', 'review']);
const RANK = { sending: 0, retrying: 1, failed: 2 };
const WORKING = new Set(['active', 'launching']);
const ms = raw => {
  if (typeof raw === 'number') return raw;
  const s = String(raw || '').trim();
  return Date.parse(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(s) ? s.replace(' ', 'T') + 'Z' : s);
};
const minutes = delta => `${Math.max(1, Math.round(delta / 60000))} min`;
const cardTitle = card => card.label || card.title || card.id;
const holds = (card, agentId) => card.awaitingId === agentId || card.reviewerId === agentId || (card.ownerId === agentId && card.lane !== 'review');
const clip = (text, max) => { const s = String(text || '').replace(/\s+/g, ' ').trim(); return s.length > max ? `${s.slice(0, max - 1)}…` : s; };

/**
 * Marks the cards and birds of one swarm whose message did not arrive. Changes entry.stage in place.
 * @param records  undelivered records (agy-relay list())
 * @returns Map agentId -> { cause: 'undelivered', cards: Set<cardId>, eventId, from, reason } for failed
 *          assignments of To do cards the bird owns: these the swarm may take over.
 */
export function applyUndelivered(entry, records = []) {
  const unable = new Map();
  const stage = entry?.stage;
  if (!stage || !records.length) return unable;
  const bySession = new Map((stage.agents || []).filter(agent => agent?.sessionId).map(agent => [agent.sessionId, agent]));
  const byHandle = new Map((stage.agents || []).filter(agent => agent?.id).map(agent => [handleOf(agent.id), agent]));
  const marks = new Map();
  const cards = new Map();
  // Cards with a message that may have arrived: whatever else failed on them, they stay with the bird.
  const doubted = new Set();
  for (const record of records) {
    const agent = bySession.get(record.conversationId) || byHandle.get(handleOf(record.recipient));
    if (!agent) continue;
    const handle = handleOf(agent.id);
    const failed = record.state === 'failed';
    // A failed record marked `uncertain` may have arrived: it is said as that, and nothing is taken from the bird.
    const uncertain = failed && record.uncertain === true;
    const state = failed ? 'failed' : record.state === 'retrying' ? 'retrying' : 'sending';
    const line = uncertain ? `May not have reached @${handle}` : failed ? `Could not deliver to @${handle}` : `Not delivered to @${handle} · ${state}`;
    // A failure outranks a retry, a retry a first attempt: the worst is what needs someone. Then the newest.
    const prior = marks.get(agent.id);
    // Among failures "may have arrived" is kept over "did not arrive": it is the one that forbids acting.
    const outranks = !prior || RANK[state] > RANK[prior.state]
      || (RANK[state] === RANK[prior.state] && (failed && uncertain !== Boolean(prior.uncertain) ? uncertain : record.eventId > prior.eventId));
    if (outranks) {
      marks.set(agent.id, { state, eventId: record.eventId, from: handleOf(record.from), reason: record.reason || '',
        text: line, count: (prior?.count || 0) + 1, ...(uncertain ? { uncertain: true } : {}) });
    } else prior.count++;
    for (const card of stage.board || []) {
      if (!card || card.workType || !OPEN.has(card.lane) || !holds(card, agent.id)) continue;
      const origin = Number(/^post-(\d+)/.exec(card.id || '')?.[1]);
      const sameThread = card.thread && card.thread === record.thread && record.intent === 'request';
      if (origin !== record.eventId && !sameThread) continue;
      if (uncertain) doubted.add(card.id);
      const before = cards.get(card.id);
      if (before && (RANK[before.delivery.state] > RANK[state] || (failed && before.delivery.uncertain && !uncertain))) continue;
      const assigned = card.lane === 'todo' && card.ownerId === agent.id;
      // A card not started says only this. A card further along keeps its line and adds what did not arrive.
      const next = assigned ? line
        : [card.next, uncertain ? `#${record.eventId} may not have reached @${handle}`
          : `#${record.eventId} ${failed ? 'could not be delivered' : 'not delivered'} to @${handle}`].filter(Boolean).join(' · ');
      cards.set(card.id, { next, delivery: { state, to: handle, eventId: record.eventId, reason: record.reason || '', ...(uncertain ? { uncertain: true } : {}) } });
      if (failed && assigned && !uncertain) {
        const entryFor = unable.get(agent.id) || { cause: 'undelivered', cards: new Set(), eventId: record.eventId, from: handleOf(record.from), reason: record.reason || '' };
        entryFor.cards.add(card.id);
        unable.set(agent.id, entryFor);
      }
    }
  }
  for (const [agentId, entryFor] of unable) {
    for (const id of doubted) entryFor.cards.delete(id);
    if (!entryFor.cards.size) unable.delete(agentId);
  }
  // New objects: a frame's cards and birds may be shared with the frame before it.
  if (cards.size) stage.board = stage.board.map(card => cards.has(card?.id) ? { ...card, ...cards.get(card.id) } : card);
  if (marks.size) {
    const mark = agent => marks.has(agent.id) ? { ...agent, undelivered: marks.get(agent.id) } : agent;
    stage.agents = stage.agents.map(mark);
    if (Array.isArray(entry.model?.agents)) entry.model.agents = entry.model.agents.map(mark);
  }
  return unable;
}

/**
 * Birds of one swarm that wait on a permission prompt, from the roster (the truth now) and the status
 * events in the window (what was asked, and since when). The lead is not listed: its session has a person.
 * The window is the bridge's last 2000 events (about an hour and a half on a busy day), and a prompt can
 * stand longer than that. `remembered(sessionId)` gives back what its status event said ({ eventId, since,
 * tool, detail }, kept by the caller from an earlier frame), so the prompt keeps its key and its text.
 * @returns [{ agentId, handle, target, sessionId, since, tool, detail, eventId, headless, key, noticeDue, unable }]
 */
export function approvalBlocks(entry, { roster = [], events = [], lead = '', now = Date.now(), remembered = () => null } = {}) {
  const out = [];
  const agents = new Map((entry?.stage?.agents || []).filter(agent => agent?.id).map(agent => [handleOf(agent.id), agent]));
  for (const row of roster) {
    if (row?.status !== 'blocked' || row.status_context !== 'approval' || row.parent_name) continue;
    const handle = handleOf(row.base_name || row.name);
    const agent = agents.get(handle);
    if (!agent || handle === lead || !row.session_id || row.session_id !== agent.sessionId) continue;
    const last = events.findLast(ev => ev?.type === 'status' && [row.name, row.base_name].includes(ev.instance));
    const asked = last?.data?.status === 'blocked' && last.data.context === 'approval' ? last : null;
    const fromAge = Number.isFinite(row.status_age_seconds) ? now - row.status_age_seconds * 1000 : NaN;
    // No status of this bird in the window at all: the prompt's own event has left it. What it said is this
    // prompt's if the roster row began when it did. (A newer status in the window that is not a prompt means
    // the row and the journal disagree: then nothing kept is trusted.)
    const prior = !last ? remembered(row.session_id) : null;
    const kept = prior && Number.isFinite(prior.since) && (!Number.isFinite(fromAge) || Math.abs(fromAge - prior.since) < 2 * 60 * 1000) ? prior : null;
    const since = [ms(asked?.ts || asked?.timestamp), kept?.since, fromAge, now].find(Number.isFinite);
    const eventId = asked?.id ?? kept?.eventId ?? null;
    const headless = row.headless === true;
    out.push({
      agentId: agent.id, handle, target: row.name, sessionId: row.session_id, since,
      tool: asked?.data?.tool_name || kept?.tool || '', detail: clip(asked?.data?.detail || kept?.detail || row.status_detail, 400),
      eventId, headless,
      // One notice per prompt: its status event names it, in the window or remembered. Otherwise one per session.
      key: `${row.session_id}:${eventId ?? 'prompt'}`,
      noticeDue: now - since >= APPROVAL_NOTICE_AFTER_MS,
      // Only a headless bird's cards are offered: nobody can answer its prompt. A bird with a terminal has a
      // person who may be away for longer than the grace; the lead is told, and its cards stay with it.
      unable: headless && now - since >= APPROVAL_GRACE_MS,
    });
  }
  return out;
}

/** What the lead reads about one waiting prompt. */
export function approvalNotice(block, entry, { now = Date.now() } = {}) {
  const cards = (entry?.stage?.board || []).filter(card => card && !card.workType && OPEN.has(card.lane) && holds(card, block.agentId));
  const asked = block.tool ? `${block.tool}${block.detail ? `: ${block.detail}` : ''}` : block.detail || 'the status row does not say what';
  const question = block.tool === 'AskUserQuestion';
  return [
    `@${block.handle} is waiting on ${question ? 'a question to the user' : 'a permission prompt'} and cannot go on by itself (${minutes(now - block.since)} so far${block.headless ? '; its session is headless, so nobody is at its terminal' : ''}).`,
    `Asked for: ${asked}${block.detail && /(?:\.\.\.|…)$/.test(block.detail) ? ' (hcom cuts the text here)' : ''}`,
    cards.length ? `It holds: ${cards.map(card => `"${cardTitle(card)}" [${card.lane}]`).join(', ')}.` : 'It holds no open card.',
    `Read the whole prompt with: hcom term ${block.target}. Answer it there or in the board's Inspector (native session), or tell @${block.handle} to do it another way. Starling never answers a prompt.`,
    block.headless ? `If it still waits ${minutes(APPROVAL_GRACE_MS)} after it was asked, Starling offers its open cards to the other birds.`
      : 'Its session has a terminal, so its cards stay with it: Starling offers them to nobody.',
  ].join('\n');
}

/**
 * R14 item 6: birds whose launch failed. hcom started a process for the name and it exited before it joined or
 * was ready; the adapter marks such a bird `rawState: 'launch_failed'` and puts hcom's reason in its detail.
 * A name no process is bound to (an Antigravity peer's inbox) is not one of them. The lead is not its own report.
 */
export function failedLaunches(entry, { lead = '' } = {}) {
  return (entry?.stage?.agents || []).filter(agent => agent?.id && agent.rawState === 'launch_failed' && handleOf(agent.id) !== lead)
    .map(agent => ({ agentId: agent.id, handle: handleOf(agent.id), provider: agent.provider || '',
      // One launch, one notice: the row's birth time is the launch; a new launch under the same name is a new row.
      key: `${entry.id}:${handleOf(agent.id)}:${agent.incarnation ?? 'row'}`,
      // The detail ends with the row's age, and for a spawned bird its model: neither is the reason.
      why: String(agent.stateDetail || '').replace(/^Launch failed:\s*/, '').replace(/ · status age \d+s(?: · .*)?$/, '') || 'no reason recorded' }));
}

/** What the lead is told, once, about a bird that never started. */
export function launchFailedNotice(failure, entry) {
  const cards = (entry?.stage?.board || []).filter(card => card && !card.workType && OPEN.has(card.lane) && holds(card, failure.agentId));
  return [
    `@${failure.handle}${failure.provider ? ` (${failure.provider})` : ''} did not start: its launch failed.`,
    `hcom says: ${failure.why}`,
    'It never ran: it has read nothing that was sent to it and it will not answer.',
    cards.length ? `It holds: ${cards.map(card => `"${cardTitle(card)}" [${card.lane}]`).join(', ')}. Give ${cards.length === 1 ? 'that card' : 'those cards'} to a bird that is running.` : 'It holds no open card.',
    `Start another bird with: ./starling spawn <claude|codex|antigravity> --swarm ${entry.id}`,
  ].join('\n');
}

/** approvalBlocks past the grace, as reconcileTakeovers' `unable` entries. */
export const approvalUnable = blocks => new Map(blocks.filter(block => block.unable).map(block => [block.agentId, {
  cause: 'approval', since: block.since, reason: `${block.tool || 'a prompt'}${block.detail ? `: ${clip(block.detail, 160)}` : ''}`,
}]));

/** The lead's latest request to one of its birds in the window: { id, at } (at in ms), or null. */
export function lastLeadDispatch(events = [], workers = [], lead = '') {
  const names = new Set(workers.flatMap(worker => [worker.handle, handleOf(worker.target)]));
  const found = events.findLast(ev => ev?.type === 'message' && ev.data?.intent === 'request' && handleOf(ev.data.from) === lead
    && (ev.data.delivered_to || []).some(name => names.has(handleOf(name))));
  return found ? { id: found.id, at: ms(found.ts || found.timestamp) } : null;
}

/**
 * Work that waits while a bird is free. Returns null unless the lead has been quiet for `after` and there is
 * something to say.
 * @param lastDispatch  the lead's latest dispatch as the caller knows it ({ id, at }, or null): from the window,
 *                  or remembered from an earlier frame once it has left the window. Left out: read from `events`.
 *                  The key and the quiet time come from it, so one quiet spell is one notice however long it
 *                  lasts. With none known, the spell began at the goal's start if the window reaches back
 *                  that far; otherwise all that is known is "at least since the window began" (`atLeast`).
 * @param workers   confirmedWorkers (the lead is not among them)
 * @param requests  the work journal
 * @param unable    agentId -> reason, for birds that cannot work (their cards wait whatever their state)
 * @returns { key, quietFor, atLeast, free: [handle], cards: [{ id, title, lane, thread, owner, why }], queue: [{ id, title, type, why }], unstarted: [{ handle, title, thread, quietFor }] } | null
 */
/** The part of the free-birds notice's key that names the lead's quiet spell: its last dispatch, or the goal's start. */
export function idleSpellKey(lastDispatch) {
  return String(lastDispatch && Number.isFinite(ms(lastDispatch.at)) ? lastDispatch.id ?? 'start' : 'start');
}

export function idleCapacity(entry, { workers = [], requests = [], events = [], lead = '', unable = new Map(), now = Date.now(), after = IDLE_NUDGE_AFTER_MS, lastDispatch } = {}) {
  const stage = entry?.stage;
  if (!stage) return null;
  const startedAt = entry.goal?.startedAt ?? null;
  const mine = requests.filter(item => item.swarm === entry.id && item.startedAt === startedAt);
  const known = lastDispatch === undefined ? lastLeadDispatch(events, workers, lead) : lastDispatch;
  const dispatch = known && Number.isFinite(ms(known.at)) ? known : null;
  const goalAt = ms(startedAt);
  const oldest = ms(events[0]?.ts || events[0]?.timestamp);
  // No dispatch known and a window that begins after the goal did: an earlier dispatch may have left it.
  const atLeast = !dispatch && Number.isFinite(oldest) && Number.isFinite(goalAt) && oldest > goalAt;
  const quietSince = dispatch ? Math.max(...[ms(dispatch.at), goalAt].filter(Number.isFinite)) : atLeast ? oldest : Number.isFinite(goalAt) ? goalAt : -Infinity;
  if (!(now - quietSince >= after)) return null;

  const board = (stage.board || []).filter(card => card && !card.workType && OPEN.has(card.lane));
  const agents = new Map((stage.agents || []).filter(agent => agent?.id).map(agent => [agent.id, agent]));
  const claimed = new Set(mine.filter(item => item.state === 'claimed' || item.state === 'dispatching').map(item => item.assignedTo));
  const still = at => !Number.isFinite(ms(at)) || now - ms(at) >= after;
  const idle = workers.filter(worker => worker.state === 'listening' && worker.agent.capacity?.state !== 'exhausted'
    && !unable.has(worker.agent.id) && !claimed.has(worker.handle) && still(worker.agent.lastStepAt)
    && !worker.agent.children?.some(child => ['active', 'launching', 'blocked'].includes(child.state)));
  const free = idle.filter(worker => !board.some(card => holds(card, worker.agent.id)));
  // An idle bird whose own To do card has not moved: assigned, received, and not started.
  const unstarted = idle.flatMap(worker => board.filter(card => card.lane === 'todo' && card.ownerId === worker.agent.id
    && !card.delivery && still(card.freshness?.lastEventAt))
    .map(card => ({ handle: worker.handle, title: cardTitle(card), thread: card.thread || '',
      quietFor: Number.isFinite(ms(card.freshness?.lastEventAt)) ? now - ms(card.freshness.lastEventAt) : null })));

  const offered = new Set(mine.filter(item => item.takeover && item.state !== 'done').map(item => item.takeover.cardId));
  const cards = [];
  for (const card of free.length ? board : []) {
    if (offered.has(card.id) || !still(card.freshness?.lastEventAt)) continue;
    const owner = agents.get(card.ownerId);
    const ownerName = card.ownerId ? `@${handleOf(card.ownerId)}` : '';
    let why = null;
    if (card.lane === 'todo') {
      if (!card.ownerId) why = card.outsideTo?.length ? null : 'nobody assigned';
      else if (card.delivery?.uncertain) why = `may not have reached ${ownerName}: ask it before you give the card to another bird`;
      else if (card.delivery?.state === 'failed') why = `could not be delivered to ${ownerName}`;
      else if (unable.has(card.ownerId)) why = `${ownerName} cannot work`;
      else if (!owner) why = `${ownerName} is not in the swarm now`;
      else if (owner.capacity?.state === 'exhausted') why = `${ownerName} is out of capacity`;
      else if (!WORKING.has(owner.state)) why = `${ownerName} is ${owner.state === 'listening' ? 'idle' : owner.state} and has not started it`;
    } else if (card.lane === 'review' && !card.reviewerId && !card.awaitingId && !card.outsideTo?.length) {
      why = 'delivered, no judge yet';
    }
    if (why) cards.push({ id: card.id, title: cardTitle(card), lane: card.lane, thread: card.thread || '', owner: handleOf(card.ownerId), why });
  }
  // The scheduler gives an open queue item to the first free bird it may go to. One still open after this
  // long has nobody it may go to (its poster, an excluded bird, an avoided harness): the lead decides.
  const queue = (free.length ? mine : []).filter(item => item.state === 'open' && !item.assignedTo
    && !['human', 'integration', 'integration-reminder'].includes(item.type) && still(item.createdAt))
    .map(item => ({ id: item.id, title: clip(item.title, 120), type: item.takeover ? 'takeover' : item.type,
      why: [item.excluded?.length ? `not for ${item.excluded.map(name => `@${name}`).join(', ')}` : '', item.avoidProvider ? `not for a ${item.avoidProvider} bird` : '']
        .filter(Boolean).join(', ') || 'no free bird fits it' }));

  if (!unstarted.length && !(free.length && (cards.length || queue.length))) return null;
  // No dispatch known and no event of this swarm in the window: how long the lead has been quiet is not known, and
  // the goal's age is not it. The nudge is still due; it gives no duration.
  const measured = Boolean(dispatch) || Number.isFinite(oldest);
  return { key: idleSpellKey(dispatch), quietFor: measured && Number.isFinite(quietSince) ? now - quietSince : null, atLeast,
    free: free.map(worker => worker.handle), cards, queue, unstarted };
}

/** What the lead reads when birds are free and work waits. */
export function idleNotice(idle, entry) {
  const quiet = idle.quietFor === null ? '' : ` You have not dispatched for ${idle.atLeast ? 'at least ' : ''}${minutes(idle.quietFor)}.`;
  const lines = [];
  if (idle.free.length && (idle.cards.length || idle.queue.length)) {
    lines.push(`Free now, with capacity and no card: ${idle.free.map(name => `@${name}`).join(', ')}.${quiet}`);
    if (idle.cards.length) lines.push('Waiting on the board:', ...idle.cards.slice(0, 8).map(card =>
      `- "${card.title}" [${card.lane === 'todo' ? 'To do' : 'Review'}]${card.thread ? ` #${card.thread}` : ''}: ${card.why}`));
    if (idle.cards.length > 8) lines.push(`- and ${idle.cards.length - 8} more`);
    if (idle.queue.length) lines.push('Waiting in the work queue:', ...idle.queue.slice(0, 5).map(item => `- ${item.type} ${item.id.slice(0, 8)} "${item.title}": ${item.why}`));
  }
  if (idle.unstarted.length) {
    lines.push(`Idle with their own card not started:${lines.length ? '' : quiet}`, ...idle.unstarted.slice(0, 8).map(item =>
      `- @${item.handle}: "${item.title}"${item.thread ? ` #${item.thread}` : ''}${item.quietFor === null ? '' : `, untouched for ${minutes(item.quietFor)}`}`));
  }
  lines.push(`Give the waiting work to a free bird, or say on this thread why it should wait. Starling says this once; it speaks again only after your next dispatch in swarm ${entry.id} is followed by another quiet spell.`);
  // R10: a lead that has told the rider the goal is done often forgets to end the swarm.
  lines.push(`If the goal is done, run ./starling end --swarm ${entry.id}. A swarm nobody works on reads "Finished?" on the board and ends by itself after ${minutes(IDLE_END_AFTER_MS)} of quiet.`);
  return lines.join('\n');
}

/**
 * Which notices were already sent, kept in runtime/work-watch-notices.json so a restarted bridge does not
 * say them again. claim(key) is true once: the key is written before the caller sends anything, so a crash
 * or an ambiguous delivery never tells twice.
 */
export function createNoticeLedger(runtimeDir, { now = Date.now, keepMs = 7 * 24 * 60 * 60 * 1000 } = {}) {
  const file = join(runtimeDir, 'work-watch-notices.json');
  let told = null;
  const load = (fresh = false) => {
    if (told && !fresh) return told;
    try { told = new Map(Object.entries(JSON.parse(readFileSync(file, 'utf8')) || {})); }
    catch (err) { if (err.code !== 'ENOENT') console.error('[starling-work] notice ledger unreadable, starting empty:', err.message); told = new Map(); }
    return told;
  };
  const save = map => {
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(Object.fromEntries(map), null, 2) + '\n', { mode: 0o600 });
    renameSync(tmp, file);
  };
  return {
    // Asked every frame, from memory. A claim reads the file again: the file, not this process, is the record.
    has: key => load().has(key),
    // When a key was written (ISO), or null.
    at: key => load().get(key) || null,
    claim(key) {
      const map = load(true);
      if (map.has(key)) return false;
      for (const [old, at] of map) if (now() - Date.parse(at) > keepMs) map.delete(old);
      map.set(key, new Date(now()).toISOString());
      save(map);
      return true;
    },
    // What became of a claimed notice (it was sent, it arrived, it failed): written when that is known, under
    // a key of its own. A claim says "do not send this again"; only a mark says "this was said".
    mark(key) {
      const map = load(true);
      map.set(key, new Date(now()).toISOString());
      save(map);
    },
  };
}

/**
 * What a frame must still know after its source has left the bridge's event window, kept in
 * runtime/work-watch-memory.json: what a standing prompt asked (`prompt:<session>`) and the lead's last
 * dispatch (`dispatch:<swarm>:<goal start>`). Written only when a value changes.
 */
export function createWatchMemory(runtimeDir) {
  const file = join(runtimeDir, 'work-watch-memory.json');
  let kept = null;
  const load = () => {
    if (kept) return kept;
    try { kept = new Map(Object.entries(JSON.parse(readFileSync(file, 'utf8')) || {})); }
    catch (err) { if (err.code !== 'ENOENT') console.error('[starling-work] watch memory unreadable, starting empty:', err.message); kept = new Map(); }
    return kept;
  };
  const save = () => {
    try {
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(Object.fromEntries(load()), null, 2) + '\n', { mode: 0o600 });
      renameSync(tmp, file);
    } catch (err) { console.error('[starling-work] could not save watch memory:', err.message); }
  };
  return {
    get: key => load().get(key) ?? null,
    keys: () => [...load().keys()],
    set(key, value) {
      if (JSON.stringify(load().get(key)) === JSON.stringify(value)) return false;
      load().set(key, value);
      save();
      return true;
    },
    delete(key) {
      if (!load().delete(key)) return false;
      save();
      return true;
    },
  };
}
