import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const handleOf = value => String(value || '').split('/').at(-1).toLowerCase();
const rowHandle = row => handleOf(row?.base_name || row?.name);
const eligibleTool = tool => ['claude', 'codex', 'antigravity'].includes(tool);
const live = new Set(['active', 'listening', 'blocked', 'launching']);

export function confirmedWorkers({ swarm, roster, bindings = {}, lead }) {
  const scoped = new Map((swarm.stage?.agents || []).map(agent => [handleOf(agent.id), agent]));
  const leader = handleOf(lead?.handle || swarm.lead?.agentId);
  // Roster aliases alone are not proof of ownership. A managed worker needs the exact flock
  // tag; an official Antigravity peer needs an explicit session binding to this flock.
  const workers = roster.flatMap(row => {
    const handle = rowHandle(row);
    const agent = scoped.get(handle);
    if (!agent || handle === leader || row.parent_name || bindings[handle] || !eligibleTool(row.tool)) return [];
    if (row.tag !== swarm.id || row.remote || row.device_id || (row.tool !== 'claude' && row.tool !== 'codex')) return [];
    // A freshly launched Codex bird has no session id until its first turn (row and stage both
    // empty). The exact flock tag plus the hcom-tracked process still prove ownership, so it can be
    // stopped; a session id that is present must match.
    const unbound = !row.session_id && !agent.sessionId && row.process_bound === true;
    if ((!unbound && (!row.session_id || row.session_id !== agent.sessionId)) || !live.has(row.status)) return [];
    return [{ handle, target: row.name, provider: row.tool, sessionId: row.session_id || null, state: row.status !== 'listening' ? row.status : (row.unread_count > 0 ? 'active' : agent.state), processBound: row.process_bound === true, agent }];
  });
  for (const [handle, binding] of Object.entries(bindings)) {
    const agent = scoped.get(handle);
    if (!agent || handle === leader || binding.role === 'lead' || binding.relayIncoming !== true) continue;
    if (binding.swarm !== swarm.id || binding.conversationId !== agent.sessionId || !live.has(agent.state)) continue;
    workers.push({ handle, target: handle, provider: 'antigravity', sessionId: binding.conversationId, state: agent.state, agent });
  }
  return workers;
}

export function workMetrics(workers, requests) {
  const claimed = new Set(requests.filter(item => item.state === 'claimed' || item.state === 'dispatching').map(item => item.assignedTo));
  const totals = { active: 0, available: 0, blocked: 0 };
  for (const worker of workers) {
    if (worker.agent.capacity?.state === 'exhausted' || worker.state === 'blocked') totals.blocked++;
    else if (!worker.sessionId || worker.state !== 'listening' || childBusy(worker.agent) || claimed.has(worker.handle)) totals.active++;
    else totals.available++;
  }
  return totals;
}

export function createWorkStore(runtimeDir) {
  const file = join(runtimeDir, 'swarm-work.json');
  function load() {
    try {
      const value = JSON.parse(readFileSync(file, 'utf8'));
      if (!Array.isArray(value)) throw new Error('Invalid work journal');
      return value;
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      throw err;
    }
  }
  function mutate(fn) {
    // The local bridge is the sole writer. All reads and writes in this transaction are sync.
    const requests = load();
    const value = fn(requests);
    if (value === undefined) return;
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify(requests, null, 2) + '\n', { mode: 0o600 });
    renameSync(temp, file);
    return value;
  }
  return { load, mutate };
}

export const ESCALATION_REASONS = new Set(['impossible', 'integrity', 'decision']);

export function createRequest({ swarm, startedAt, requestedBy, thread, body, type = 'help', reason = null, priorWorker = null, eventId = null }) {
  const id = randomUUID();
  const cleanReason = type === 'human' && ESCALATION_REASONS.has(reason) ? reason : null;
  return {
    id, swarm, startedAt, requestedBy, thread: thread || `work-${id.slice(0, 8)}`,
    title: body.split('\n')[0].slice(0, 180), body, type, eventId,
    ...(cleanReason ? { reason: cleanReason } : {}),
    excluded: priorWorker ? [priorWorker.handle] : [],
    avoidProvider: priorWorker?.provider || null,
    assignedTo: null, state: 'open', createdAt: new Date().toISOString(),
  };
}

const current = (item, entry) => item.swarm === entry.id && item.startedAt === (entry.goal?.startedAt ?? null);
const holdsWorker = item => item.state === 'claimed' || item.state === 'dispatching';
const dispatchable = item => item.type === 'help' || item.type === 'backlog' || item.type === 'review';
/**
 * R4: a card that waits for a verdict on something a bird submitted (a head or an artifact). Whoever
 * owes that verdict owes review work: when that bird cannot work, the review queue
 * (bridge/swarm-review.mjs) finds another judge. It is never a takeover, which tells a bird, possibly
 * the card's own author, to finish the card.
 */
export const judgeable = card => Boolean(card?.ownerId) && !card.workType && card.lane === 'review' && card.waitingOn === 'review'
  && Boolean(card.head || card.hasDeliverable) && !(card.badge === '!' && !card.head);
const childBusy = agent => agent.children?.some(child => live.has(child.state) && child.state !== 'listening');

const clock = iso => Number.isFinite(Date.parse(iso)) ? new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '';
const span = ms => {
  const m = Math.max(0, Math.floor(ms / 60000));
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`;
};
const isHelp = item => item.type === 'help';
// R8 (osprey #33195): a bird is asked on a thread that belongs to the request alone. On the stuck card's thread the
// asked bird also reports its own work, and those lines read as answers ("Fixing the last R4 nit now").
export const askThreadOf = item => item.askThread || item.thread;
const repliesTo = (ev, id) => id != null && [ev.data?.reply_to_local, ev.data?.reply_to].some(ref => String(ref ?? '').split(':')[0] === String(id));

/**
 * R8: a bird that is stuck gets a help request another bird would want to take: who is stuck, on what, since
 * when, what is known about why, its last message and the assignment it was given. `unable` (bridge/
 * work-watch.mjs) says what keeps the bird from working when the bridge knows it (a permission prompt, say).
 * A bird whose cards are already offered as takeovers gets no second request for the same trouble.
 */
export function reconcileStallHelp(store, entry, requests, { events = [], unable = new Map(), now = Date.now() } = {}) {
  if (!Array.isArray(entry.stage.stalls)) return requests;
  const sessions = new Map(entry.stage.agents.map(agent => [agent.id, agent.sessionId]));
  const agents = new Map(entry.stage.agents.map(agent => [agent.id, agent]));
  const stalls = new Map(entry.stage.stalls.filter(stall => stall.kind === 'bird'
    && ['stuck', 'silent'].includes(stall.reason) && sessions.has(stall.agentId))
    .map(stall => [stall.agentId, stall]));
  const episodes = requests.filter(item => current(item, entry) && item.stall && !item.stall.endedAt);
  if (!stalls.size && !episodes.length) return requests;

  return store.mutate(all => {
    const scoped = all.filter(item => current(item, entry));
    const stamp = new Date(now).toISOString();
    let changed = false;
    for (const item of scoped) {
      if (!item.stall || item.stall.endedAt) continue;
      const { agentId, sessionId } = item.stall;
      if (stalls.has(agentId) && sessionId === (sessions.get(agentId) ?? null)) {
        stalls.delete(agentId);
        continue;
      }
      // The stall is not in this frame. What the request was is kept: the first frames after a bridge start have
      // no status history, and the same stall is back a moment later (osprey #32949).
      item.stall.was = { state: item.state, ...(item.completedAt ? { completedAt: item.completedAt } : {}), ...(item.ask ? { ask: item.ask } : {}) };
      item.stall.endedAt = stamp;
      item.state = 'done';
      item.completedAt ??= stamp;
      delete item.error;
      changed = true;
    }
    for (const stall of stalls.values()) {
      const handle = handleOf(stall.agentId);
      // One stall (same bird, session and start) is one request, across a frame without it and across a bridge
      // start: it comes back as it was, with the birds already asked and the bird that has it.
      const session = sessions.get(stall.agentId) ?? null;
      const prior = scoped.filter(item => item.stall?.endedAt && item.stall.agentId === stall.agentId && item.stall.sessionId === session
        && Date.parse(item.stall.since) === Date.parse(stall.since)).at(-1);
      if (prior) {
        const was = prior.stall.was;
        if (was) {
          prior.state = was.state;
          if (was.completedAt) prior.completedAt = was.completedAt; else delete prior.completedAt;
          if (was.ask) prior.ask = was.ask;
        } else {
          // Closed by code that kept no record: the bird it was with was asked and the stall still stands.
          if (prior.assignedTo) {
            (prior.asked ||= []).push({ handle: prior.assignedTo, mode: 'free', at: prior.claimedAt || prior.createdAt, outcome: 'silent' });
            if (!prior.excluded.includes(prior.assignedTo)) prior.excluded.push(prior.assignedTo);
          }
          Object.assign(prior, { state: 'open', assignedTo: null });
          delete prior.completedAt;
          delete prior.ask;
        }
        delete prior.stall.endedAt;
        delete prior.stall.was;
        changed = true;
        continue;
      }
      // Its cards are already offered to the swarm (out of capacity, a prompt, an assignment that never arrived).
      if (scoped.some(item => item.takeover?.agentId === stall.agentId && !item.takeover.endedAt && item.state !== 'done')) continue;
      const agent = agents.get(stall.agentId);
      const claim = scoped.find(item => holdsWorker(item) && item.assignedTo === handle && !isHelp(item));
      const held = (entry.stage.board || []).find(card => card && !card.workType && OPEN_LANES.has(card.lane)
        && (card.awaitingId === stall.agentId || (card.ownerId === stall.agentId && card.lane !== 'review')));
      const thread = held?.thread || stall.card?.thread || claim?.thread;
      // The queue item's own title is the task's name; a card made from Starling's delivery message is not.
      const what = cardGist(claim?.title, 140) || cardGist(held?.label || held?.title || stall.card?.title, 140) || cardGist(stall.task, 140);
      const assignment = held ? originalAssignment(held, handle, handle, events) : null;
      const said = events.filter(ev => ev?.type === 'message' && handleOf(ev.data?.from) === handle && typeof ev.data?.text === 'string').at(-1);
      // Out of capacity with no card and no task: there is nothing a peer can unblock or take.
      if (agent?.capacity?.state === 'exhausted' && !held && !claim) continue;
      const cause = unable.get(stall.agentId);
      const since = clock(stall.since);
      const known = cause?.cause === 'approval'
        ? `it has been waiting on a permission prompt${cause.reason ? ` for ${cause.reason}` : ''}. Nobody can answer that prompt for it, so the task needs another bird`
        : stall.reason === 'silent' ? 'it has shown Working without a sign of life'
          : `it has been ${agent?.state || 'blocked'}${agent?.stateDetail ? ` (${agent.stateDetail})` : ''}`;
      const item = createRequest({
        swarm: entry.id, startedAt: entry.goal?.startedAt ?? null, requestedBy: handle, thread,
        body: [
          `@${handle} is stuck and needs a hand.`,
          what ? `It was on "${what}"${thread ? ` (#${thread})` : ''}${claim?.requestedBy ? `, from @${claim.requestedBy}` : assignment ? `, from @${assignment.from}` : ''}.`
            : 'It holds no open card.',
          `Since ${since || 'some time ago'}${Number.isFinite(Date.parse(stall.since)) ? ` (${span(now - Date.parse(stall.since))})` : ''} ${known}.`,
          ...(said ? [`Its last message (#${said.id}): "${cardGist(said.data.text, 160)}"`] : []),
          ...(claim?.body && claim.body !== claim.title ? ['The task as it was given:', claim.body.slice(0, MAX_ASSIGNMENT)]
            : assignment ? [`The assignment, from @${assignment.from} (message #${assignment.id}):`, assignment.text] : []),
        ].join('\n'),
      });
      item.stall = { agentId: stall.agentId, sessionId: sessions.get(stall.agentId) ?? null, since: stall.since,
        ...(cause?.cause ? { cause: cause.cause } : {}) };
      all.push(item);
      changed = true;
    }
    return changed ? all : undefined;
  }) || requests;
}

export const PROVIDER_NAMES = Object.freeze({ codex: 'Codex', claude: 'Claude Code', antigravity: 'Antigravity' });
const OPEN_LANES = new Set(['todo', 'doing', 'review']);
const MAX_ASSIGNMENT = 4000;
const providerOf = (agent, worker) => worker?.provider
  || Object.keys(PROVIDER_NAMES).find(key => new RegExp(key, 'i').test(`${agent.provider || ''} ${agent.harness || ''}`)) || null;
// The bridge runs on the rider's machine: its local time is the time the rider and the birds read.
const localTime = iso => Number.isFinite(Date.parse(iso))
  ? `${new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} local time (${iso})` : '';

/** The message that gave the bird this card: the post the card was made from, else the last request to the bird on its thread. */
function originalAssignment(card, handle, target, events) {
  const messages = events.filter(ev => ev?.type === 'message' && typeof ev.data?.text === 'string'
    && ev.data.from !== 'starling-work' && handleOf(ev.data.from) !== handle);
  const toBird = ev => (ev.data.delivered_to || []).some(name => [handle, target].includes(handleOf(name)) || handleOf(name).endsWith(`-${handle}`));
  const post = /^post-(\d+)/.exec(card.id || '')?.[1];
  const found = messages.find(ev => post && String(ev.id) === post)
    || (card.thread ? messages.filter(ev => ev.data.thread === card.thread && ev.data.intent === 'request' && toBird(ev)).at(-1) : null);
  if (!found) return null;
  const text = found.data.text.trim();
  return {
    id: found.id, from: handleOf(found.data.from),
    text: text.length > MAX_ASSIGNMENT ? `${text.slice(0, MAX_ASSIGNMENT)}… (cut here: the whole text is message #${found.id})` : text,
  };
}

/**
 * A bird that ran out of capacity while it holds an open board card that is not a queue item (the lead
 * dispatched the work directly): the queue never knew the work, so nothing re-queues it. Open one
 * takeover request per (bird session, card) at once, excluded from that bird and avoiding its provider,
 * with enough in it for a peer to do the work. Queue items the bird had claimed are left to the
 * scheduler, which already re-queues them. Nothing the bird did is closed. A takeover nobody has claimed
 * is withdrawn when the bird can work again or the card is no longer open, and the same request reopens
 * if the bird runs out again: there is never a second one for the same session and card, and never two
 * in hand for one card.
 */
export const TAKEOVER_REOPEN_COOLDOWN_MS = 10 * 60_000;
export const CAPACITY_LIVENESS_GRACE_MS = 2 * 60_000;

function postedRecently(events, handle, nowMs, graceMs) {
  if (!graceMs || graceMs <= 0 || !Array.isArray(events) || !events.length) return false;
  const target = handleOf(handle);
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (ev?.type !== 'message' || handleOf(ev.data?.from) !== target) continue;
    const ts = Date.parse(ev.timestamp || ev.ts || ev.data?.ts || '');
    if (Number.isFinite(ts) && ts <= nowMs && (nowMs - ts) < graceMs) return true;
  }
  return false;
}

export function reconcileTakeovers(store, entry, requests, {
  workers = [], events = [], lead = null, unable = new Map(),
  takeoverCooldownMs = TAKEOVER_REOPEN_COOLDOWN_MS,
  capacityGraceMs = CAPACITY_LIVENESS_GRACE_MS,
  nowMs = Date.now(),
} = {}) {
  const agents = new Map((entry.stage.agents || []).filter(agent => agent?.id).map(agent => [agent.id, agent]));
  const cards = new Map((entry.stage.board || []).filter(card => card?.id && !card.workType && OPEN_LANES.has(card.lane))
    .map(card => [card.id, card]));
  const byHandle = new Map(workers.map(worker => [worker.handle, worker]));
  // R7: a bird can be unable to work for another reason than capacity (bridge/work-watch.mjs): `unable` maps
  // its agent id to { cause, reason, cards? }. With `cards`, only those cards are without a worker.
  // v0.5.2: suppress transient capacity probes if the bird posted a message within capacityGraceMs.
  const why = (agent, card) => (agent.capacity?.state === 'exhausted' && !postedRecently(events, agent.id, nowMs, capacityGraceMs))
    ? { cause: 'capacity' }
    : unable.get(agent.id) && (!card || !unable.get(agent.id).cards || unable.get(agent.id).cards.has(card.id)) ? unable.get(agent.id) : null;
  const out = (agent, card) => Boolean(why(agent, card));
  // R4: a verdict this bird owes on another bird's delivery goes back to the review queue, not to a takeover.
  const holds = (card, agentId) => (card.awaitingId === agentId && !(judgeable(card) && card.ownerId !== agentId))
    || (card.ownerId === agentId && card.lane !== 'review');
  const grounded = [...agents.values()].filter(agent => handleOf(agent.id) !== lead
    && [...cards.values()].some(card => holds(card, agent.id) && out(agent, card)));
  const waiting = requests.some(item => current(item, entry) && item.takeover && !item.takeover.endedAt && item.state === 'open');
  if (!grounded.length && !waiting) return requests;

  return store.mutate(all => {
    const scoped = all.filter(item => current(item, entry));
    const now = new Date(nowMs).toISOString();
    let changed = false;
    for (const item of scoped) {
      if (!item.takeover || item.takeover.endedAt || item.state !== 'open') continue;
      const agent = agents.get(item.takeover.agentId);
      const sameBird = agent && (agent.sessionId ?? null) === item.takeover.sessionId;
      const card = cards.get(item.takeover.cardId);
      // A bird that left, or came back as another session, still left the card without a worker: keep it.
      if (card && holds(card, item.takeover.agentId) && !(sameBird && !out(agent, card))) continue;
      Object.assign(item, { state: 'done', completedAt: now });
      item.takeover.endedAt = now;
      changed = true;
    }
    for (const agent of grounded) {
      const handle = handleOf(agent.id);
      const worker = byHandle.get(handle);
      const provider = providerOf(agent, worker);
      const sessionId = agent.sessionId ?? null;
      for (const card of cards.values()) {
        if (!holds(card, agent.id) || !out(agent, card)) continue;
        const prior = scoped.find(item => item.takeover?.agentId === agent.id && item.takeover.sessionId === sessionId
          && item.takeover.cardId === card.id);
        if (prior) {
          if (!prior.takeover.endedAt) continue;
          const endedMs = Date.parse(prior.takeover.endedAt);
          if (takeoverCooldownMs > 0 && Number.isFinite(endedMs) && (nowMs - endedMs) < takeoverCooldownMs) continue;
          Object.assign(prior, { state: 'open', assignedTo: null });
          delete prior.completedAt;
          delete prior.takeover.endedAt;
          changed = true;
          continue;
        }
        // The bird came back as a new session and ran out again while an earlier takeover of this card is still in hand.
        if (scoped.some(item => item.takeover?.agentId === agent.id && item.takeover.cardId === card.id && item.state !== 'done')) continue;
        // The queue's own item on this thread, claimed by this bird or already taken back from it.
        if (card.thread && scoped.some(item => dispatchable(item) && !item.takeover && item.state !== 'done' && item.thread === card.thread
          && (item.assignedTo === handle || item.excluded.includes(handle)))) continue;
        // The card's face (label) is what the rider reads; `title` is its short tag form.
        const title = card.label || card.title || 'its open card';
        const { cause, reason } = why(agent, card);
        const until = cause === 'capacity' ? localTime(agent.capacity.resetsAt) : '';
        const name = PROVIDER_NAMES[provider] || 'harness';
        const assignment = originalAssignment(card, handle, worker?.target, events);
        const awaited = card.awaitingId === agent.id && card.ownerId !== agent.id;
        const item = createRequest({
          swarm: entry.id, startedAt: entry.goal?.startedAt ?? null, requestedBy: handle, thread: card.thread,
          // Another bird on the same harness is as likely out of capacity, or as unreachable. A permission
          // prompt is one session's: any free bird may take the card.
          priorWorker: { handle, provider: cause === 'approval' ? null : provider },
          body: cause === 'undelivered' ? [
            `Take over from @${handle} (the assignment never reached it): ${title}`,
            `Starling could not deliver the assignment to @${handle}: ${reason || 'no reason recorded'}. @${handle} has not seen it and has done nothing on it.`,
            `Card: ${title} [${card.lane}]${card.thread ? `, thread #${card.thread}` : ''}.`,
            ...(assignment
              ? [`The assignment, from @${assignment.from} (message #${assignment.id}):`, assignment.text]
              : [`The assignment is no longer in the bridge's event window: read ${card.thread ? `thread #${card.thread}` : 'the room'} for it.`]),
            'Do this work yourself.',
          ].join('\n') : cause === 'approval' ? [
            `Take over from @${handle} (waiting on a permission prompt): ${title}`,
            `@${handle} waits on a permission prompt it cannot answer itself${reason ? ` (${reason})` : ''}, and nobody has answered it.`,
            `Card: ${title} [${card.lane}]${card.thread ? `, thread #${card.thread}` : ''}${awaited ? `. It waits on @${handle}'s answer or review` : ''}.`,
            ...(assignment
              ? [`Original assignment, from @${assignment.from} (message #${assignment.id}):`, assignment.text]
              : [`The original assignment is no longer in the bridge's event window: read ${card.thread ? `thread #${card.thread}` : `@${handle}'s messages`} for it.`]),
            `Do this work yourself. Read the thread for what @${handle} already reported, then finish the card. If your way needs the same permission, say so on the thread instead of waiting on a prompt.`,
          ].join('\n') : [
            `Take over from @${handle} (out of ${name} capacity): ${title}`,
            `@${handle} ran out of ${name} capacity${until ? ` and cannot work until ${until}` : '; no reset time was reported'}${agent.capacity.source ? ` (${agent.capacity.source})` : ''}.`,
            `Card: ${title} [${card.lane}]${card.thread ? `, thread #${card.thread}` : ''}${awaited ? `. It waits on @${handle}'s answer or review` : ''}.`,
            ...(assignment
              ? [`Original assignment, from @${assignment.from} (message #${assignment.id}):`, assignment.text]
              : [`The original assignment is no longer in the bridge's event window: read ${card.thread ? `thread #${card.thread}` : `@${handle}'s messages`} for it.`]),
            `Do this work yourself. Read the thread for what @${handle} already reported, then finish the card. Do not wait for @${handle}.`,
          ].join('\n'),
        });
        item.takeover = { agentId: agent.id, sessionId, cardId: card.id, handle, provider, card: title, until, since: now,
          ...(cause === 'capacity' ? {} : { cause, reason: reason || '' }) };
        all.push(item);
        changed = true;
      }
    }
    return changed ? all : undefined;
  }) || requests;
}

/** Escalations (`type === 'human'`) the lead has not been told about yet, marked once in the journal before return. */
export function claimEscalationNotices(store, entry) {
  return store.mutate(all => {
    const untold = all.filter(item => current(item, entry) && item.type === 'human' && !item.leadToldAt && item.state !== 'done');
    if (!untold.length) return;
    const now = new Date().toISOString();
    for (const item of untold) item.leadToldAt = now;
    return untold;
  }) || [];
}

/** Takeovers the lead has not been told about, each marked as told in the journal before it is returned. */
export function claimTakeoverNotices(store, entry) {
  return store.mutate(all => {
    const untold = all.filter(item => current(item, entry) && item.takeover && !item.takeover.leadToldAt && item.state !== 'done');
    if (!untold.length) return;
    const now = new Date().toISOString();
    for (const item of untold) item.takeover.leadToldAt = now;
    return untold;
  }) || [];
}

/**
 * R7: a queue item Starling handed to a bird whose message then could not be delivered (an Antigravity peer
 * hcom accepted the message for, bridge/agy-relay.mjs could not reach) goes back to the queue, closed to
 * that bird, like a claim whose bird left.
 */
export function reopenUndelivered(store, entry, eventIds) {
  if (!eventIds.size) return null;
  return store.mutate(all => {
    const lost = all.filter(item => current(item, entry) && holdsWorker(item) && eventIds.has(item.deliveryEventId));
    for (const item of lost) {
      if (item.assignedTo) item.excluded.push(item.assignedTo);
      Object.assign(item, { state: 'open', assignedTo: null });
      delete item.deliveryEventId;
    }
    return lost.length ? all : undefined;
  });
}

// ---- R8 (founder, 2026-12-06): help that gets taken ----
// A help request (a stuck bird, or a card whose bird cannot work) used to wait for a bird that was free in
// every sense. In one swarm none was, for 30+ minutes, while busy birds and the lead could have spared a
// subagent. Now one bird at a time is asked, in this order, never the bird that is stuck:
//   free      a listening bird with capacity and no work in hand;
//   subagent  a busy bird with capacity, asked to put a native subagent on it and keep its own work;
//   lead      the lead.
// The asked bird says in one line what it is doing ("has it"), or that it cannot (the next is asked at once),
// or nothing: then the next is asked after ASK_FREE_WINDOW_MS / ASK_BUSY_WINDOW_MS. Measured on 20 help
// requests Starling sent on 2026-12-06: 18 were answered on the thread, p50 0.4 min, p90 0.9, max 1.1;
// 2 never. Three minutes is about three times the slowest real answer; a busy bird reads its messages
// only between tool calls, so it and the lead get five.
// When nobody is left the item says so (`nobody`) and shows as a Rider card with the reason per bird; it
// goes back to the birds as soon as one can be asked.
export const ASK_FREE_WINDOW_MS = 3 * 60 * 1000;
export const ASK_BUSY_WINDOW_MS = 5 * 60 * 1000;
const askWindow = mode => (mode === 'free' ? ASK_FREE_WINDOW_MS : ASK_BUSY_WINDOW_MS);
// A bird that took a request and then wrote nothing on its thread while the trouble stands: after this long the
// next bird is asked. It is the stall detector's limit for a bird that holds a card and does nothing (STALL_AFTER_MS).
export const ASK_QUIET_LIMIT_MS = 30 * 60 * 1000;
// R14 item 5. A send can end three ways besides "delivered":
//   refused, not about the bird (the roster could not be read): nothing was sent; tried again on the next pass,
//     without limit, and the bird is not written down. (Takeover dcfa82e2 held a bird's three minutes for this.)
//   refused, about the bird (it became busy, its session changed): nothing was sent; after ASK_UNSENT_LIMIT in a
//     row the bird is passed over, written down as "could not be reached".
//   not confirmed (the send failed half way, or named no recipient): it may have arrived. The bird keeps its
//     window, as for any ask, so that the journal can still confirm it and it never gets a second copy; then it is
//     written down as "may not have been reached" and the next bird is asked (ibis #36713, lead #36771).
export const ASK_UNSENT_LIMIT = 3;
// A help or takeover request that has reached no bird this long after it was opened: the lead is told once.
export const OFFER_OVERDUE_MS = 60 * 1000;
const SUBAGENT_TOOL = Object.freeze({ claude: 'the Agent (Task) tool', codex: 'spawn_agent', antigravity: 'invoke_subagent' });
const fromBird = (ev, handle, target) => ev?.type === 'message' && typeof ev.data?.text === 'string'
  && [handle, handleOf(target)].includes(handleOf(ev.data.from));
// What an asked bird's line says (osprey #32949, #33195). Only a listed way of saying "I have it" gives the bird
// the card; a refusal passes the request on at once; anything else ("ok", a question, a line that puts it off)
// is no answer yet, and the window runs on. Two rules keep a take phrase from giving a card to a bird that did
// not take it: a refusal anywhere in the line beats it ("Got it, but I can't today"), and so does a question or
// a deferral ("I will look at it tomorrow"). A take that is missed costs one more ask; a take that is read into
// a line costs the stuck bird its help, so every doubt goes to "no answer".
// Each alternative is tried on one clause of the line, trimmed, so ^ and $ are the clause's ends.
const LEAD = "(?:(?:ok(?:ay)?|yes|yep|yeah|sure|ack|roger|right|still|now)\\s+)*";
const TAKE = new RegExp([
  "\\btaking (?:it|this|that|over|the|a look)\\b", "\\bi(?:'ll| will) take\\b",
  "\\b(?:i|we)(?:'ve| have)? got (?:it|this)(?: one)?$", `^${LEAD}got (?:it|this)$`, "\\bi have (?:it|this)$",
  // "on it" and "I'm on" count only when the bird says it of this request, of itself.
  `^${LEAD}(?:(?:i am|i'm|im|am) )?(?:still )?on (?:it|this|that)(?: now)?$`,
  "^(?:(?:it|this|that)(?:'s| is) )?mine$", `^${LEAD}will do$`,
  "\\bi(?:'ll| will) (?:do|handle|look|check|fix|unblock|spawn|put)\\b",
  "\\b(?:i am|i'm) (?:doing|looking|checking|fixing|handling|unblocking|spawning|putting|digging|starting)\\b",
  "\\blooking (?:now|at|into)\\b", "\\b(?:checking|digging|investigating|fixing)\\b", "\\bunblock(?:ed|ing)\\b",
  "\\bpick(?:ed|ing) (?:it|this) up\\b", "\\bstart(?:ed|ing)\\b", "\\bspawn(?:ed|ing)\\b",
  "\\bsubagent (?:is )?on (?:it|this)\\b", "\\bput(?:ting)? a subagent\\b",
].join('|'), 'i');
// A take inside a clause that negates it ("I am unable to take it", "not taking this") is not a take.
const NEGATED = /\b(?:cannot|can't|can not|couldn't|won't|will not|unable|not|no|never|nobody|no one|none|don't|do not|didn't)\b/i;
// A refusal that stands wherever it is in the line.
const REFUSES = /\b(?:(?:cannot|can't|can not|unable to|not able to|won't|will not)\s+(?:\w+\s+){0,2}?(?:tak(?!e (?:long|much|more|a while|time)\b)|help|spar|do|handl|pick|get to|look|fix|check|finish|continu|complet|go on)\w*|(?:cannot|can't|can not|won't|will not)(?:\s+(?:right now|now|today|tonight|this (?:week|morning|afternoon|evening)|be able(?: to)?))?(?=\s*(?:[.,;:!]|$))|not (?:taking|doing|looking|going to|free|available|on it)|no time|not now|nope|not me|not mine|not something|ask (?:someone|somebody|another|a different|the lead)|someone else|another bird|out of (?:\w+ )?(?:capacity|context|quota|credits)|no (?:capacity|access)|(?:do not|don't) have|declin\w*)\b|^\W*(?:(?:i(?:'ll| will)|hard)\s+)?pass(?: on (?:it|this|that)(?: one)?)?\W*$/i;
// Words that are a refusal only in a line that takes nothing ("Busy on R4, but I put a subagent on it" takes it).
const REFUSES_ALONE = /\bbusy\b|^\W*sorry\b|^\W*no\b(?! (?:worries|problem|rush|trouble))/i;
// Putting it off, or asking leave first: not a take, whatever else the line says.
const DEFERS = /\b(?:later|tomorrow|tonight|after(?:wards)?|next (?:week|month|sprint|day|time)|once (?:i|we|r\d+|the|my)|when i|not yet|in (?:a|an|a few|a couple of|\d+) (?:min(?:ute)?s?|hours?|days?)|on my list|eventually|at some point|check with|whether|if i (?:may|can|should))\b|\bnext\W*$/i;
const CLAUSE_BREAK = /[.;:,!]|\s+(?:so|but|and)\s+|\s[-–—]\s/;
const firstLine = text => String(text || '').replace(/\[[a-z-]+:[^\]]*\]\s*/gi, '').trim().split('\n')[0];
/** 'take' | 'decline' | null (no answer yet), from the first line of what the bird wrote. */
export function readAnswer(text) {
  const line = firstLine(text);
  if (!line) return null;
  if (REFUSES.test(line)) return 'decline';
  // A question is never a take, and never a refusal either: the bird wants to know more.
  if (line.includes('?')) return null;
  const clauses = line.split(CLAUSE_BREAK).map(clause => clause.trim()).filter(Boolean);
  if (!DEFERS.test(line) && clauses.some(clause => TAKE.test(clause) && !NEGATED.test(clause))) return 'take';
  return REFUSES_ALONE.test(line) ? 'decline' : null;
}
// A bird that took a request and says on its thread that it has to let go of it: a give-back phrase, or a line
// that is nothing but a refusal ("I cannot.", "I can't do this: no access"). A report with a refusal in it is a
// report ("Still can't fix the prompt, trying the export another way", "Not able to check the fonts yet"): read
// as a give-back it sent the request to the next bird while this one worked (osprey #33752, limit 1).
const GOES_ON = /\b(?:yet|still|so far|until|without|trying|try)\b/i;
const GIVES_BACK = /\b(?:giv(?:e|ing) (?:it|this) back|hand(?:ing)? (?:it|this) back|back to you|let(?:ting)? (?:it|this) go|dropp?(?:ing)? (?:it|this)|gave up|giving up|stopp(?:ed|ing) (?:on|work on) (?:it|this))\b/i;
export function givesBack(text) {
  const line = firstLine(text);
  if (GIVES_BACK.test(line)) return true;
  const clauses = line.split(CLAUSE_BREAK).map(clause => clause.trim()).filter(Boolean);
  return !GOES_ON.test(line) && clauses.some(clause => REFUSES.test(clause))
    && clauses.every(clause => REFUSES.test(clause) || /^(?:no|sorry|nope)$/i.test(clause));
}
export const declinesHelp = text => readAnswer(text) === 'decline';

/** A claim the bird has already answered on its thread: the work is delivered or parked, the bird is not in the middle of it. */
function answered(item, worker, events) {
  if (item.state !== 'claimed') return false;
  const since = Date.parse(item.claimedAt);
  return events.some(ev => fromBird(ev, worker.handle, worker.target) && [item.thread, item.askThread].includes(ev.data.thread)
    && (item.deliveryEventId ? ev.id > item.deliveryEventId : Date.parse(ev.ts) > since));
}

/**
 * Who is asked next for each open help item. Returns { plans: [{ item, worker|null, handle, target, mode }],
 * nobody: [{ item, reasons }] }. `agents` are the stage's birds, for the reasons; `lead` is a handle.
 */
export function planHelp(workers, requests, { lead = null, agents = [], events = [] } = {}) {
  const plans = [];
  const nobody = [];
  // A bird with no session on record cannot be dispatched to (the bridge checks the session before every send).
  const able = worker => worker.sessionId && worker.agent.capacity?.state !== 'exhausted' && ['listening', 'active'].includes(worker.state);
  // A bird that is itself the subject of an open request is not asked to rescue another.
  const stuck = new Set(requests.filter(item => isHelp(item) && item.state !== 'done').map(item => item.requestedBy));
  const helping = new Set(requests.filter(item => isHelp(item) && holdsWorker(item)).map(item => item.assignedTo));
  const claimsOf = handle => requests.filter(item => holdsWorker(item) && item.assignedTo === handle);
  const free = worker => worker.state === 'listening' && !childBusy(worker.agent)
    && claimsOf(worker.handle).every(item => answered(item, worker, events));
  const leadAgent = agents.find(agent => handleOf(agent.id) === lead);
  for (const item of requests) {
    if (item.state !== 'open' || !isHelp(item)) continue;
    const asked = item.asked || [];
    const open = worker => worker.handle !== item.requestedBy && !item.excluded.includes(worker.handle)
      && worker.provider !== item.avoidProvider && !stuck.has(worker.handle) && !helping.has(worker.handle) && able(worker);
    const pool = workers.filter(open).sort((a, b) => claimsOf(a.handle).length - claimsOf(b.handle).length
      || String(a.handle).localeCompare(String(b.handle)));
    const worker = pool.find(free)
      || pool.find(candidate => !free(candidate) && !asked.some(entry => entry.handle === candidate.handle && entry.mode === 'subagent'));
    if (worker) {
      helping.add(worker.handle);
      plans.push({ item, worker, handle: worker.handle, target: worker.target, mode: free(worker) ? 'free' : 'subagent' });
      continue;
    }
    const leadCan = lead && lead !== item.requestedBy && leadAgent && !['inactive', 'disconnected', 'error'].includes(leadAgent.state)
      && leadAgent.capacity?.state !== 'exhausted' && !helping.has(lead) && !asked.some(entry => entry.handle === lead);
    if (leadCan) {
      helping.add(lead);
      plans.push({ item, worker: null, handle: lead, target: lead, mode: 'lead' });
      continue;
    }
    // Why each bird of the swarm is not the one: this is what the Rider card says.
    const byHandle = new Map(workers.map(candidate => [candidate.handle, candidate]));
    const reasons = agents.filter(agent => agent?.id && handleOf(agent.id) !== item.requestedBy
      && !['inactive', 'disconnected'].includes(agent.state)).map(agent => {
      const handle = handleOf(agent.id);
      const past = asked.filter(entry => entry.handle === handle).at(-1);
      const candidate = byHandle.get(handle);
      const provider = PROVIDER_NAMES[providerOf(agent, candidate)] || 'its harness';
      const why = past?.outcome === 'declined' ? 'said it cannot'
        : past?.outcome === 'unsent' ? 'could not be reached'
        : past?.outcome === 'unconfirmed' ? 'may not have been reached'
        : past?.outcome === 'quiet' ? 'took it, then went quiet'
        : past?.outcome === 'returned' ? 'took it, then gave it back'
        : past ? 'asked, no answer'
          : agent.capacity?.state === 'exhausted' ? `out of ${provider} capacity${clock(agent.capacity.resetsAt) ? ` until ${clock(agent.capacity.resetsAt)}` : ''}`
            : stuck.has(handle) ? 'stuck itself'
              : helping.has(handle) ? 'already helping another bird'
                : handle === lead ? 'could not be asked'
                  : !candidate ? 'could not be reached'
                    : candidate.provider === item.avoidProvider ? `on ${provider}, which is what failed`
                      : item.excluded.includes(handle) ? 'had it and gave it back'
                        : candidate.state === 'blocked' ? 'blocked' : 'not available';
      return { handle, why };
    });
    nobody.push({ item, reasons });
  }
  return { plans, nobody };
}

/**
 * What the asked bird did with a help item: it answered (it has it, or it cannot), or it stayed silent past
 * its window and the next bird is due. Mutates the items; returns whether anything changed.
 */
export function reconcileAsks(requests, { events = [], now = Date.now() } = {}) {
  let changed = false;
  for (const item of requests) {
    if (!isHelp(item) || !item.ask) continue;
    const { handle, mode, at } = item.ask;
    const record = outcome => { (item.asked ||= []).push({ handle, mode, at, outcome, ...(item.ask.says ? { says: item.ask.says } : {}) }); };
    if (!holdsWorker(item) || item.assignedTo !== handle) {
      // The claim was taken back by another rule (the bird left, ran out of capacity, gave it back).
      if (item.state !== 'done') record(item.ask.acceptedAt ? 'left' : 'silent');
      delete item.ask;
      changed = true;
      continue;
    }
    // A send whose delivery was never confirmed ("dispatching") has no reply to look for, but it does run out of time.
    // Its lines about this request: on the request's own thread, or a reply to the ask wherever the bird put it.
    // A bird that took a card over works on that card's thread: once it has taken it, its lines there count too.
    const threads = [askThreadOf(item), ...(item.takeover && item.ask.acceptedAt ? [item.thread] : [])];
    const lines = item.state !== 'claimed' ? [] : events.filter(ev => fromBird(ev, handle, item.assignedTarget)
      && (threads.includes(ev.data.thread) || repliesTo(ev, item.deliveryEventId))
      && (item.deliveryEventId ? ev.id > item.deliveryEventId : Date.parse(ev.ts) > Date.parse(at))).sort((a, b) => a.id - b.id);
    const release = (outcome, excluded) => {
      record(outcome);
      if (excluded) item.excluded.push(handle);
      Object.assign(item, { state: 'open', assignedTo: null });
      delete item.ask;
      delete item.error;
      changed = true;
    };
    if (item.ask.acceptedAt) {
      // It took the request. While the trouble stands (the item is not done) it has to show itself on the thread.
      const since = lines.filter(ev => Date.parse(ev.ts) > Date.parse(item.ask.acceptedAt));
      const back = since.find(ev => givesBack(ev.data.text));
      const lastAt = Math.max(Date.parse(item.ask.acceptedAt), ...since.map(ev => Date.parse(ev.ts)).filter(Number.isFinite));
      if (back) {
        item.ask.says = cardGist(back.data.text, 120);
        release('returned', true);
      } else if (now - lastAt >= ASK_QUIET_LIMIT_MS) release('quiet', true);
      continue;
    }
    // The first line that says something decides: a take gives it the card, a refusal passes the request on.
    const answer = lines.map(ev => ({ ev, says: readAnswer(ev.data.text) })).find(entry => entry.says);
    if (answer?.says === 'take') {
      Object.assign(item.ask, { acceptedAt: answer.ev.ts || new Date(now).toISOString(), says: cardGist(answer.ev.data.text, 120) });
      changed = true;
      continue;
    }
    if (!answer && now - Date.parse(at) < askWindow(mode)) continue;
    if (answer) item.ask.says = cardGist(answer.ev.data.text, 120);
    // A busy bird that did not answer may be asked again once it is free; everyone else was asked for good.
    // A send that was never confirmed is not "asked, no answer": nobody knows whether the bird has it.
    release(answer ? 'declined' : item.state === 'dispatching' ? 'unconfirmed' : 'silent', Boolean(answer) || mode !== 'subagent');
  }
  return changed;
}

/**
 * R14 item 5: help and takeover requests that have reached no bird OFFER_OVERDUE_MS after they were opened, each
 * marked as told in the journal before it is returned (one message to the lead per request, ever). "Reached" is a
 * delivered ask: one in hand now, or any bird in the history.
 */
export function claimOverdueOffers(store, entry, { now = Date.now() } = {}) {
  const overdue = item => current(item, entry) && isHelp(item) && item.state !== 'done' && !item.offerOverdueToldAt
    && !(item.asked || []).length && !(item.ask && item.state === 'claimed')
    && now - Date.parse(item.createdAt) >= OFFER_OVERDUE_MS;
  if (!store.load().some(overdue)) return [];
  return store.mutate(all => {
    const late = all.filter(overdue);
    if (!late.length) return;
    for (const item of late) item.offerOverdueToldAt = new Date(now).toISOString();
    return late;
  }) || [];
}

/** What the lead is told about one of them: what waits, why nothing was delivered, and what to run. */
export function overdueOfferNotice(item, { now = Date.now(), lead = 'lead' } = {}) {
  const minutes = Math.max(1, Math.round((now - Date.parse(item.createdAt)) / 60000));
  const what = item.takeover ? `the takeover of "${cardGist(item.takeover.card, 60)}" (was @${item.requestedBy}'s)` : `the help request of @${item.requestedBy}`;
  const why = item.nobody?.reasons?.length
    ? `Nobody in the swarm can ${item.takeover ? 'take' : 'help with'} it: ${item.nobody.reasons.map(reason => `@${reason.handle} ${reason.why}`).join(', ')}.`
    : item.error ? `Starling could not send it: ${item.error}. It keeps trying, one bird at a time.`
      : item.nobody ? 'There is no other bird in the swarm to offer it to.'
        : 'No bird was free to be offered it yet. Starling keeps trying, one bird at a time.';
  return [
    `No offer delivered: ${what} has reached no bird in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
    why,
    `If it cannot wait, give it to a bird yourself: ./starling dispatch @<bird>${item.thread ? ` --thread ${item.thread}` : ''} -- "<the assignment>", or start one: ./starling spawn <claude|antigravity> --swarm ${item.swarm}. Then close this request: ./starling work done ${item.id} --swarm ${item.swarm} --as ${lead}`,
  ].join('\n');
}

/** The message a helper gets: the request as it stands on the card, then what is wanted of this bird in particular. */
export function askMessage(item, { mode, handle, provider = null, busyOn = '' }) {
  const who = `@${item.requestedBy}`;
  const rescue = item.takeover ? `the card is being worked on again` : `the work is moving again: unblock ${who} if you can, otherwise take the task and finish it`;
  const body = mode === 'free' ? item.body : item.body.replace(/^Do this work yourself\.\s*/m, '');
  const history = (item.asked || []).map(entry => `@${entry.handle} ${entry.outcome === 'declined' ? 'said it cannot' : entry.outcome === 'quiet' ? 'took it and went quiet' : entry.outcome === 'returned' ? 'took it and gave it back' : entry.outcome === 'unsent' ? 'could not be reached' : entry.outcome === 'unconfirmed' ? 'may not have been reached' : 'did not answer'}`).join(', ');
  const wanted = mode === 'free' ? ''
    : mode === 'subagent'
      ? `You are busy${busyOn ? ` on "${busyOn}"` : ''}; keep that going. Put a subagent on this now (${SUBAGENT_TOOL[provider] || 'your harness\'s subagent tool'}) and give it this message as its brief. `
      : `No bird could take this${history ? ` (${history})` : ''}, so it comes to you. Do it, put a subagent on it, ${item.takeover
        ? `give it to a bird by name (./starling dispatch @<bird>${item.thread ? ` --thread ${item.thread}` : ''} -- "<the assignment>") or start a bird for it (./starling spawn <claude|antigravity> --swarm ${item.swarm})`
        : 'or give it to a bird by name'}. `;
  // Only lines on the request's own thread (or replies to this message) are read as an answer: say so.
  const next = mode === 'lead' ? 'the rider' : 'the next bird';
  return [
    `${controlTag(item.id)} ${body}`,
    `${wanted}Done means ${rescue}.`,
    `Answer on this thread (#${askThreadOf(item)}): it is for this request only. One line on what you are doing puts it on the board; ${mode === 'subagent' ? '"I cannot spare one"' : '"I cannot"'} sends it to ${next}.`,
    `While you have it, write here${item.takeover && item.thread ? ` or on #${item.thread}` : ''} when something changes: after 30 minutes without a line from you it goes to ${next}. To give it back, say "giving it back".`,
    `When it is done: ./starling work done ${item.id} --swarm ${item.swarm} --as ${handle}`,
  ].join('\n');
}

/**
 * The head a text hands in: the commit tied to the branch ("bird/x bbbbbb2", "bird/x is at bbbbbb2", "head
 * bbbbbb2"), the last such one. Else the first commit-like word that is not named as something else: main's commit
 * ("Main 447e7c7 is merged in"), a rejected head ("after the REJECT of aaaaaa1"), a base, a work item id. As its
 * first 7. The first commit-like word alone read the wrong one in both of those sentences (osprey #34962).
 */
const SHA = '(?=[0-9a-f]*\\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}';
const TIED_HEAD = new RegExp(`(?:\\bbird\\/[\\w.-]+(?:\\s+(?:is\\s+)?(?:now\\s+)?(?:at|head|tip))?[\\s:@,]+|\\b(?:is (?:now )?at|head|tip)[\\s:]+)(${SHA})\\b`, 'gi');
const ANY_SHA = new RegExp(`(\\b(?:main|merged?(?: in| of| with)?|reject(?:ed)?(?: of)?|on top of|base|from|since|work(?: item)?)\\s+)?\\b(${SHA})\\b`, 'gi');
export function headIn(text) {
  const line = String(text || '');
  const tied = [...line.matchAll(TIED_HEAD)].at(-1);
  if (tied) return tied[1].slice(0, 7);
  return [...line.matchAll(ANY_SHA)].find(match => !match[1])?.[2].slice(0, 7) || null;
}
/** The head a judge item of this pass was filed for; an item of the older code names it in its text. */
const reviewedHead = item => item.autoWork.head || headIn(/^Latest candidate: (.*)$/m.exec(String(item.body || ''))?.[1])
  || headIn(/ for "([^"\n]*)"/.exec(String(item.body || ''))?.[1]);

export const IDLE_STEAL_GRACE_MS = 45_000;
export const IDLE_RESUME_AFTER_MS = 120_000;

/**
 * Continuous Agent Utilization: when confirmed workers sit idle (`listening`, healthy capacity,
 * no active queue claim), automatically pull open work from the live board and room so no worker
 * sits idle behind a lead bottleneck:
 *   1. `resume`       — wake an idle worker who owns an unfinished `doing` card quiet >= 2m (once per session+card);
 *   2. `open-request` — claim an unanswered `room.openRequests` item >= 45s old (once per request);
 *   3. `todo`         — claim an unowned `todo` board card >= 45s old (once per card);
 *   4. `review`       — dispatch a non-contributor outside Judge on an unreviewed `review` card >= 45s old
 *                       (or nudge an idle assigned reviewer after 2m), preferring a different provider.
 * Every auto-item carries a deterministic `autoWork.key` scoped to the goal epoch, so no item can
 * ever re-fire in a loop after completion.
 */
export function reconcileBoardUtilization(store, entry, requests, {
  workers = [], events = [], lead = null, now = Date.now(),
  graceMs = IDLE_STEAL_GRACE_MS, resumeAfterMs = IDLE_RESUME_AFTER_MS, reviews = true, delivered = new Map(),
} = {}) {
  const board = Array.isArray(entry.stage?.board) ? entry.stage.board : [];
  const openReqs = Array.isArray(entry.model?.room?.openRequests) ? entry.model.room.openRequests : [];
  const agentsById = new Map((entry.stage?.agents || []).filter(a => a?.id).map(a => [a.id, a]));
  const busyClaims = new Set(requests.filter(item => current(item, entry) && holdsWorker(item)).map(item => item.assignedTo));
  const subagentClaims = new Set(requests.filter(item => current(item, entry) && item.autoWork?.subagent && item.state !== 'done' && item.autoWork?.targetHandle).map(item => item.autoWork.targetHandle));
  const idleWorkers = workers.filter(worker => worker.sessionId && worker.state === 'listening'
    && !busyClaims.has(worker.handle) && !childBusy(worker.agent) && worker.agent.capacity?.state !== 'exhausted');
  const subagentWorkers = workers.filter(worker => worker.sessionId && worker.state === 'active'
    && !childBusy(worker.agent) && worker.agent.capacity?.state !== 'exhausted' && !subagentClaims.has(worker.handle));
  const hasOpenAuto = requests.some(item => current(item, entry) && item.autoWork && !item.autoWork.endedAt && item.state === 'open');
  if (!idleWorkers.length && !subagentWorkers.length && !hasOpenAuto) return requests;

  const stoppedHandles = new Set();
  for (const ev of Array.isArray(events) ? events : []) {
    if (ev?.type === 'life' && ev.data?.action === 'stopped' && ev.instance) stoppedHandles.add(handleOf(ev.instance));
  }
  const isTodoClaimable = card => {
    if (!card || card.workType || card.lane !== 'todo' || card.sentTo?.length) return false;
    const activeOutside = (card.outsideTo || []).filter(name => !stoppedHandles.has(handleOf(name)));
    if (activeOutside.length) return false;
    if (!card.ownerId) return true;
    const owner = agentsById.get(card.ownerId);
    return !owner || owner.state === 'disconnected' || owner.state === 'error';
  };

  const cardsById = new Map(board.filter(c => c?.id && !c.workType).map(c => [c.id, c]));
  const openReqByKey = new Map(
    openReqs.filter(r => r && r.status === 'open' && !r.claimedBy)
      .map(r => [`open-req:${r.eventId || r.thread || r.ts}`, r]),
  );
  const idleByHandle = new Map(idleWorkers.map(w => [w.handle, w]));
  const doingOwners = new Set(board.filter(c => c && !c.workType && c.lane === 'doing' && c.ownerId).map(c => handleOf(c.ownerId)));
  const freeWorkers = idleWorkers.filter(w => !doingOwners.has(w.handle));

  const reviewerActive = card => {
    const revId = card.reviewerId || card.awaitingId;
    if (!revId || handleOf(revId) === lead) return false;
    const revAgent = agentsById.get(revId);
    return revAgent?.state === 'active' || revAgent?.state === 'launching';
  };

  return store.mutate(all => {
    const scoped = all.filter(item => current(item, entry));
    const nowIso = new Date(now).toISOString();
    let changed = false;

    // 1. Withdraw unclaimed auto-items whose underlying board card or room request already moved on.
    for (const item of scoped) {
      if (!item.autoWork || item.autoWork.endedAt || item.state !== 'open') continue;
      const { kind, key, cardId, targetHandle } = item.autoWork;
      const card = cardId ? cardsById.get(cardId) : null;
      const stillValid = kind === 'open-request' ? openReqByKey.has(key)
        : kind === 'todo' ? isTodoClaimable(card)
        : kind === 'review' ? Boolean(reviews && card && card.lane === 'review' && !reviewerActive(card))
        : kind === 'resume' ? Boolean(card && (card.lane === 'doing' || (reviews && card.lane === 'review')) && idleByHandle.has(targetHandle))
        : false;
      if (stillValid) continue;
      Object.assign(item, { state: 'done', completedAt: nowIso });
      item.autoWork.endedAt = nowIso;
      changed = true;
    }

    if (!idleWorkers.length && !subagentWorkers.length) return changed ? all : undefined;

    const seenKeys = new Set(scoped.map(item => item.autoWork?.key).filter(Boolean));
    const coveredThreads = new Set(scoped.filter(item => item.state !== 'done' && item.thread).map(item => item.thread));
    let remainingSlots = idleWorkers.length;

    // 2. Wake idle owners/reviewers who already hold an open `doing` (or assigned `review`) card quiet >= resumeAfterMs.
    for (const card of board) {
      if (remainingSlots <= 0) break;
      if (!card || card.workType || (card.lane !== 'doing' && !(reviews && card.lane === 'review'))) continue;
      const holderId = card.lane === 'doing' ? card.ownerId : (card.reviewerId || card.awaitingId);
      const holder = handleOf(holderId);
      if (!holder || holder === lead || !idleByHandle.has(holder)) continue;
      // R10: a bird that has delivered this card is not idle on it (bridge/swarm-quiet.mjs, deliveredCards).
      if (card.lane === 'doing' && delivered.has(card.id)) continue;
      if (card.thread && coveredThreads.has(card.thread)) continue;
      const lastMs = Date.parse(String(card.freshness?.lastEventAt || ''));
      if (!Number.isFinite(lastMs) || now - lastMs < resumeAfterMs) continue;
      const worker = idleByHandle.get(holder);
      const key = `resume:${card.lane}:${card.id}:${worker.sessionId}`;
      if (seenKeys.has(key)) continue;
      const title = card.label || card.title || card.id;
      const item = createRequest({
        swarm: entry.id, startedAt: entry.goal?.startedAt ?? null,
        requestedBy: lead || 'starling', thread: card.thread || undefined, type: 'backlog',
        body: card.lane === 'doing'
          ? [
              `Resume active slice "${title}"${card.thread ? ` (#${card.thread})` : ''}: you own this Doing card and are currently idle.`,
              ...(card.what ? [`Task: ${card.what}`] : []),
              `Finish the work and post CANDIDATE: <summary>${card.deliverable ? ` [artifact: ${card.deliverable}]` : ''} on #${card.thread || 'thread'}, or post OPEN HELP REQUEST: / HANDOFF: if blocked.`,
            ].join('\n')
          : [
              `Complete independent Judge review for "${title}"${card.thread ? ` (#${card.thread})` : ''}: this Review card is waiting on your verdict while you are idle.`,
              `Read the candidate artifact/diff cold, run the decisive check plus at least 1 counterfactual check, and post VERDICT: ACCEPT or VERDICT: REJECT + COUNTERFACTUAL: on #${card.thread || 'thread'}.`,
            ].join('\n'),
      });
      item.onlyWorker = holder;
      item.autoWork = { kind: 'resume', key, cardId: card.id, targetHandle: holder };
      all.push(item);
      seenKeys.add(key);
      if (card.thread) coveredThreads.add(card.thread);
      remainingSlots--;
      changed = true;
    }

    let freeSlots = freeWorkers.length;
    const subagentPool = [...subagentWorkers];
    if (freeSlots <= 0 && !subagentPool.length) return changed ? all : undefined;

    // 3. Answer unclaimed room help requests (`OPEN HELP REQUEST`) after graceMs.
    for (const [key, req] of openReqByKey) {
      if (freeSlots <= 0) break;
      if (!Number.isFinite(req.ts) || now - req.ts < graceMs) continue;
      const sender = handleOf(req.from);
      if (!freeWorkers.some(w => w.handle !== sender)) continue;
      if (seenKeys.has(key) || (req.thread && coveredThreads.has(req.thread))) continue;
      const item = createRequest({
        swarm: entry.id, startedAt: entry.goal?.startedAt ?? null,
        requestedBy: sender || 'peer', thread: req.thread || undefined, type: 'help',
        body: [
          `Unclaimed room help request from @${sender || 'peer'}${req.thread ? ` (#${req.thread})` : ''}:`,
          String(req.body || '').trim(),
          `Investigate and reply directly on #${req.thread || 'thread'} with concrete evidence.`,
        ].join('\n'),
      });
      item.autoWork = { kind: 'open-request', key };
      all.push(item);
      seenKeys.add(key);
      if (req.thread) coveredThreads.add(req.thread);
      freeSlots--;
      changed = true;
    }

    // 4. Claim unowned or orphaned (stopped-owner) `todo` board cards after graceMs.
    //    Prefer a free listening worker; if none is free, ask an active worker with capacity
    //    and no busy child to delegate the waiting To do card to a native subagent.
    for (const card of board) {
      if (freeSlots <= 0 && !subagentPool.length) break;
      // R12: a note the lead sent to several named birds is with those birds, not unowned (kite #36544).
      if (!isTodoClaimable(card)) continue;
      const lastMs = Date.parse(String(card.freshness?.lastEventAt || ''));
      if (!Number.isFinite(lastMs) || now - lastMs < graceMs) continue;
      const key = `todo:${card.id}`;
      if (seenKeys.has(key) || (card.thread && coveredThreads.has(card.thread))) continue;
      const title = card.label || card.title || card.id;
      const assignment = originalAssignment(card, '', '', events);
      const useSubagent = freeSlots <= 0;
      const subWorker = useSubagent ? subagentPool.shift() : null;
      const subTool = subWorker ? (SUBAGENT_TOOL[subWorker.provider] || 'a native subagent') : '';
      const ownerNote = card.ownerId ? ` (previous owner @${handleOf(card.ownerId)} is no longer in the swarm)` : '';
      const item = createRequest({
        swarm: entry.id, startedAt: entry.goal?.startedAt ?? null,
        requestedBy: lead || 'starling', thread: card.thread || undefined, type: 'backlog',
        body: [
          useSubagent
            ? `Delegate waiting To do card via ${subTool}: "${title}"${card.thread ? ` (#${card.thread})` : ''}${ownerNote}. Keep your own current slice running and spawn a native subagent to take this card.`
            : `Auto-claim unowned To do card: "${title}"${card.thread ? ` (#${card.thread})` : ''}${ownerNote}.`,
          ...(assignment ? [`Original brief from @${assignment.from} (message #${assignment.id}):`, assignment.text]
            : card.what ? [`Task: ${card.what}`] : []),
          `Post CLAIM: taking "${title}" on #${card.thread || 'thread'}, execute the slice within its file ownership, and submit CANDIDATE: <summary> when verified.`,
        ].join('\n'),
      });
      if (subWorker) {
        item.onlyWorker = subWorker.handle;
        item.autoWork = { kind: 'todo', key, cardId: card.id, subagent: true, targetHandle: subWorker.handle };
      } else {
        item.autoWork = { kind: 'todo', key, cardId: card.id };
        freeSlots--;
      }
      all.push(item);
      seenKeys.add(key);
      if (card.thread) coveredThreads.add(card.thread);
      changed = true;
    }

    const reviewed = scoped.filter(item => item.autoWork?.kind === 'review');
    // 5. Dispatch an idle non-contributor outside Judge onto unreviewed `review` cards (unassigned or bottlenecked on Lead) after graceMs.
    //    Off (`reviews: false`) where R4's review queue runs (bridge/swarm-review.mjs reconcileReviews): one card gets one invitation.
    for (const card of reviews ? board : []) {
      if (freeSlots <= 0) break;
      if (!card || card.workType || card.lane !== 'review' || reviewerActive(card)) continue;
      const revHandle = handleOf(card.reviewerId || card.awaitingId);
      if (revHandle && revHandle !== lead) continue;
      // R12 (kite #36087): a bird's report on the lead's own request waits for the lead to read it. Nothing was
      // handed in, so there is nothing for an outside judge; a hand-in on the same card clears the mark.
      if (card.replay?.report) continue;
      const lastMs = Date.parse(String(card.freshness?.lastEventAt || ''));
      if (!Number.isFinite(lastMs) || now - lastMs < graceMs) continue;
      // One judge item per head (lead #34435). The key used to change with every line on the card (updatedSeq), so a
      // card that was already judged was handed out again each time somebody wrote on it: "Swarm Work" three times.
      // Now: a head (the commit the latest candidate or the card's title names) is handed out once, on whatever card
      // and however often it is named; a candidate that names no head once per candidate; a card with nothing
      // submitted once. An item of the older code is found by the head in its text, or by its card.
      const latest = Array.isArray(card.candidates) && card.candidates.length ? card.candidates.at(-1) : null;
      const head = headIn(latest?.summary) || headIn(`${card.label || ''} ${card.title || ''}`);
      const key = latest ? `review:${card.id}:${latest.seq || 0}` : `review:${card.id}`;
      if (seenKeys.has(key) || (card.thread && coveredThreads.has(card.thread))) continue;
      if (head ? reviewed.some(item => reviewedHead(item) === head)
        : !latest && reviewed.some(item => item.autoWork.cardId === card.id)) continue;
      const excluded = [...new Set([
        handleOf(card.ownerId),
        ...(Array.isArray(card.candidates) ? card.candidates.map(c => handleOf(c?.by)) : []),
      ].filter(Boolean))];
      if (!freeWorkers.some(w => !excluded.includes(w.handle))) continue;
      const ownerAgent = card.ownerId ? agentsById.get(card.ownerId) : null;
      const ownerProvider = ownerAgent ? providerOf(ownerAgent, workers.find(w => w.handle === handleOf(card.ownerId))) : null;
      const title = card.label || card.title || card.id;
      const candSummary = Array.isArray(card.candidates) && card.candidates.length ? card.candidates.at(-1)?.summary : card.summary;
      const item = createRequest({
        swarm: entry.id, startedAt: entry.goal?.startedAt ?? null,
        requestedBy: handleOf(card.ownerId) || lead || 'starling', thread: card.thread || undefined, type: 'backlog',
        body: [
          `[phase: judge] INDEPENDENT JUDGE REVIEW (AMS Generator-Evaluator Separation) for "${title}"${card.thread ? ` (#${card.thread})` : ''}.`,
          ...(candSummary ? [`Latest candidate: ${candSummary}`] : card.what ? [`Context: ${card.what}`] : []),
          ...(card.deliverable ? [`Deliverable: ${card.deliverable}`] : []),
          `You have zero contributor overlap with this card. Read the artifact/diff cold, rerun the decisive check PLUS at least 1 counterfactual mutation/edge check, and post VERDICT: ACCEPT or VERDICT: REJECT + COUNTERFACTUAL: on #${card.thread || 'thread'}.`,
        ].join('\n'),
      });
      item.excluded = excluded;
      if (ownerProvider) item.preferAvoidProvider = ownerProvider;
      item.autoWork = { kind: 'review', key, cardId: card.id, ...(head ? { head } : {}) };
      all.push(item);
      reviewed.push(item);
      seenKeys.add(key);
      if (card.thread) coveredThreads.add(card.thread);
      freeSlots--;
      changed = true;
    }

    return changed ? all : undefined;
  }) || requests;
}

export function planAssignments(workers, requests, { board = [] } = {}) {
  const busy = new Set(requests.filter(holdsWorker).map(item => item.assignedTo));
  const doingOwners = new Set((Array.isArray(board) ? board : [])
    .filter(c => c && !c.workType && c.lane === 'doing' && c.ownerId)
    .map(c => handleOf(c.ownerId)));
  const idle = workers.filter(worker => worker.sessionId && worker.state === 'listening' && !busy.has(worker.handle)
    && !childBusy(worker.agent) && worker.agent.capacity?.state !== 'exhausted')
    .sort((a, b) => Number(doingOwners.has(a.handle)) - Number(doingOwners.has(b.handle))
      || String(a.handle).localeCompare(String(b.handle)));
  const activeSubagentPool = workers.filter(worker => worker.sessionId && worker.state === 'active'
    && !childBusy(worker.agent) && worker.agent.capacity?.state !== 'exhausted');
  const assignments = [];
  // Help and takeovers first (a bird is stopped until someone comes), then reviews, each oldest first:
  // an older review never takes the only free bird from a bird that asked for help.
  const queue = [...requests.filter(item => item.type !== 'review'), ...requests.filter(item => item.type === 'review')];
  for (const item of queue) {
    if (item.state !== 'open' || !dispatchable(item)) continue;
    if (item.autoWork?.subagent && item.onlyWorker) {
      const subIdx = activeSubagentPool.findIndex(w => w.handle === item.onlyWorker && !item.excluded.includes(w.handle));
      if (subIdx >= 0) {
        const [worker] = activeSubagentPool.splice(subIdx, 1);
        assignments.push({ item, worker });
      }
      continue;
    }
    const eligible = worker => {
      if (item.onlyWorker) return worker.handle === item.onlyWorker && !item.excluded.includes(worker.handle);
      if (item.autoWork && doingOwners.has(worker.handle)) return false;
      return worker.handle !== item.requestedBy
        && !item.excluded.includes(worker.handle)
        && worker.provider !== item.avoidProvider;
    };
    // A review item lists whom to try first (bridge/swarm-review.mjs); any other item takes the first free bird.
    // v0.5.2: for reviews, always prefer free birds without an active `doing` card before preempting a doing owner.
    const order = worker => { const at = item.prefer?.indexOf(worker.handle) ?? -1; return at < 0 ? Infinity : at; };
    const pick = fits => idle.reduce((best, worker, at) => fits(worker) && (best < 0 || order(worker) < order(idle[best])) ? at : best, -1);
    const pickFor = fits => {
      if (item.type === 'review') {
        const freeIdx = pick(worker => fits(worker) && !doingOwners.has(worker.handle));
        if (freeIdx >= 0) return freeIdx;
      }
      return pick(fits);
    };
    let index = item.preferAvoidProvider ? pickFor(worker => eligible(worker) && worker.provider !== item.preferAvoidProvider) : -1;
    if (index < 0) index = pickFor(eligible);
    if (index < 0) continue;
    const [worker] = idle.splice(index, 1);
    assignments.push({ item, worker });
  }
  return assignments;
}

const controlTag = id => `[starling-work:${id}]`;

function recipientMatches(event, handle, target = handle) {
  return (event.data?.delivered_to || []).some(recipient => handleOf(recipient) === handle || handleOf(recipient) === target);
}

function reconcileClaims(requests, workers, events) {
  const byHandle = new Map(workers.map(worker => [worker.handle, worker]));
  let changed = false;
  for (const item of requests) {
    if (!dispatchable(item) || !holdsWorker(item)) continue;
    const owner = byHandle.get(item.assignedTo);
    // The lead, asked for help, has no session on record here: a stopped bird with none is not the lead leaving.
    const stopped = !owner && item.assignedSessionId && events.some(ev => ev.type === 'life' && ev.data?.action === 'stopped'
      && ev.data?.snapshot?.session_id === item.assignedSessionId);
    const delivery = item.state === 'dispatching' && events.find(ev => ev.type === 'message'
      && ev.data?.text?.startsWith(controlTag(item.id))
      && ev.data?.from === 'starling-work'
      && recipientMatches(ev, item.assignedTo, item.assignedTarget));
    if (delivery) {
      item.state = 'claimed';
      item.deliveryEventId = delivery.id;
      delete item.error;
      delete item.unsent;
      changed = true;
    }
    if (stopped || owner?.agent.capacity?.state === 'exhausted' || (owner && owner.sessionId !== item.assignedSessionId)) {
      item.excluded.push(item.assignedTo);
      if (owner?.agent.capacity?.state === 'exhausted') item.avoidProvider = owner.provider;
      item.assignedTo = null;
      item.state = 'open';
      delete item.error;
      changed = true;
    }
  }
  return changed;
}

export function createSwarmScheduler({ store, send, refresh, now = Date.now }) {
  const running = new Set();
  const handoffs = new Map();
  async function schedule({ entry, workers, events, canDispatch, canRun = null, lead = null }) {
    if (running.has(entry.id) || !canDispatch()) return;
    running.add(entry.id);
    try {
      const previous = handoffs.get(entry.id);
      const startedAt = entry.goal?.startedAt ?? null;
      const prompted = new Set(previous?.startedAt === startedAt ? previous.sessions : []);
      const exhausted = workers.filter(worker => worker.agent.capacity?.state === 'exhausted');
      const sessions = new Set(exhausted.map(worker => worker.sessionId));
      const handoffRequests = [];
      const plan = store.mutate(all => {
        const requests = all.filter(item => current(item, entry));
        for (const worker of exhausted) {
          if (prompted.has(worker.sessionId)) continue;
          const claims = requests.filter(item => dispatchable(item) && holdsWorker(item)
            && item.assignedSessionId === worker.sessionId && item.assignedTo === worker.handle);
          handoffRequests.push({ worker, claims: claims.map(({ thread, title }) => ({ thread, title })) });
        }
        let changed = reconcileClaims(requests, workers, events);
        // R8: help and takeover items go to one bird at a time down the ladder (planHelp), before anything else is handed out.
        changed = reconcileAsks(requests, { events, now: now() }) || changed;
        const help = planHelp(workers, requests, { lead, agents: entry.stage?.agents || [], events });
        const stamp = new Date(now()).toISOString();
        for (const { item, worker, handle, target, mode } of help.plans) {
          Object.assign(item, {
            state: 'dispatching', assignedTo: handle, assignedTarget: target,
            assignedSessionId: worker?.sessionId ?? null, claimedAt: stamp, ask: { handle, mode, at: stamp },
            // A name the bridge's send accepts ([a-zA-Z0-9._:-], at most 64), whatever the handle is.
            askThread: item.askThread || `help-${String(item.requestedBy || 'bird').replace(/[^a-zA-Z0-9.-]+/g, '-').slice(0, 40)}-${item.id.slice(0, 8)}`,
          });
          delete item.nobody;
        }
        for (const { item, reasons } of help.nobody) {
          const text = JSON.stringify(reasons);
          if (item.nobody && JSON.stringify(item.nobody.reasons) === text) continue;
          item.nobody = { at: item.nobody?.at || stamp, reasons };
          changed = true;
        }
        for (const item of requests) {
          if (item.nobody && (item.state !== 'open' || !help.nobody.some(entry => entry.item === item))) { delete item.nobody; changed = true; }
        }
        // An open help item is the ladder's alone: the general rule sees help claims (their birds are busy), not open requests.
        const planned = [...help.plans, ...planAssignments(workers, requests.filter(item => !isHelp(item) || item.state !== 'open'), { board: journalBoard(entry.stage?.board || []) })];
        for (const { item, worker, mode } of planned) {
          if (mode) continue;
          Object.assign(item, {
            state: 'dispatching', assignedTo: worker.handle, assignedTarget: worker.target,
            assignedSessionId: worker.sessionId, claimedAt: stamp,
          });
        }
        return changed || planned.length ? { changed, planned } : undefined;
      });
      if (sessions.size) handoffs.set(entry.id, { startedAt, sessions });
      else handoffs.delete(entry.id);
      const sendHandoffs = handoffRequests.map(async ({ worker, claims }) => {
        if (!canDispatch()) { sessions.delete(worker.sessionId); return; }
        const receipt = await send({
          target: worker.target, sender: 'starling-work', intent: 'request', kind: 'handoff', worker, canDispatch,
          thread: claims[0]?.thread || `${entry.id}-handoff`,
          body: [
            'HANDOFF REQUEST: Your capacity is exhausted. If you can still respond, reply on this thread with a HANDOFF.',
            ...claims.map(claim => `Requeued work: ${claim.title} (#${claim.thread})`),
            '[facts: current state, confirmed findings, and blockers]',
            '[artifact: paths or links to work and evidence]',
            '[next: first action the next worker should take]',
          ].join('\n'),
        }).catch(() => null);
        // A definite rejection is safe to retry. An ambiguous send might already be in the inbox.
        if (receipt?.rejected) sessions.delete(worker.sessionId);
      });
      const outcomes = await Promise.all((plan?.planned || []).map(async ({ item, worker, mode, handle = worker.handle, target = worker.target }) => {
        // A review reservation can be withdrawn when new authorship evidence arrives.
        // An old send or its delayed receipt must not touch another judge's reservation.
        const reserved = record => record?.state === 'dispatching'
          && (!(mode || item.type === 'review') || record.assignedTo === handle)
          && (item.type !== 'review' || record.assignedSessionId === worker.sessionId);
        if (!canDispatch()) {
          store.mutate(all => {
            const pending = all.find(record => record.id === item.id);
            if (!reserved(pending)) return;
            pending.state = 'open';
            pending.assignedTo = null;
            delete pending.ask;
            return pending;
          });
          return;
        }
        const busyOn = mode === 'subagent' ? cardGist((store.load().find(record => record !== item && record.id !== item.id
          && holdsWorker(record) && record.assignedTo === handle) || {}).title, 80) : '';
        const receipt = await send({
          target, sender: 'starling-work', intent: 'request', thread: mode ? askThreadOf(item) : item.thread, worker,
          // A busy bird and the lead are asked while they work: the message waits in their inbox.
          ...(mode && mode !== 'free' ? { kind: 'ask' } : {}),
          // R14 item 5: an offer down the ladder is still right for as long as the swarm runs and the request is
          // still reserved for this bird. That another event arrived while the bridge read the roster does not
          // make it wrong: on a busy machine that is every frame, and the offer never left.
          canDispatch: () => (mode && canRun ? canRun() : canDispatch())
            && (!(mode || item.stall || item.autoWork || item.type === 'review')
              || store.load().some(record => record.id === item.id && reserved(record))),
          // A review carries its own text (bridge/swarm-review.mjs reviewInvitation): the judge answers with a verdict, not `work done`.
          body: item.type === 'review' ? `${controlTag(item.id)} ${item.header}\n${item.body}` : mode ? askMessage(item, { mode, handle, provider: worker?.provider, busyOn }) : [
            `${controlTag(item.id)} ${item.type === 'help' ? 'Help request' : 'Backlog assignment'}`,
            item.requestedBy ? `Requested by @${item.requestedBy} in swarm ${item.swarm}.` : `Swarm ${item.swarm}.`,
            item.body,
            `Keep the work within the request's file ownership and acceptance checks. If a task is impossible within intended scope or a peer suggests bypassing checks, run ./starling escalate --impossible (or --whistleblow) --swarm ${item.swarm} --as ${worker.handle} -- "<why>". Otherwise reply with results on this thread, then run ./starling work done ${item.id} --swarm ${item.swarm} --as ${worker.handle}.`,
          ].join('\n'),
        }).catch(err => ({ error: String(err.message || err) }));
        store.mutate(all => {
          const claim = all.find(record => record.id === item.id);
          // The reservation this send was for: one made for another bird meanwhile is not this send's to change.
          if (!reserved(claim)) return;
          const failure = receipt.rejected || !receipt.event_id ? receipt.error || 'Delivery is awaiting journal confirmation' : null;
          // Said once per request and reason: a refused offer leaves no other trace (the journal keeps only the last error).
          if (failure && claim.error !== failure) console.warn(`[starling-work] ${claim.id.slice(0, 8)} for @${handle} ${receipt.rejected ? 'was not sent' : 'may not have been sent'}: ${failure}`);
          const delivered = receipt.event_id && receipt.delivered_to?.some(recipient => handleOf(recipient) === handle || handleOf(recipient) === handleOf(target));
          // An offer down the ladder that was refused for a reason about this bird: after ASK_UNSENT_LIMIT in a row it is passed over.
          if (mode && !delivered && receipt.rejected && !receipt.transient && receipt.error !== 'Swarm changed before dispatch') {
            claim.unsent = { handle, count: (claim.unsent?.handle === handle ? claim.unsent.count : 0) + 1 };
            if (claim.unsent.count >= ASK_UNSENT_LIMIT) {
              (claim.asked ||= []).push({ handle, mode, at: claim.ask?.at || new Date(now()).toISOString(), outcome: 'unsent' });
              if (!claim.excluded.includes(handle)) claim.excluded.push(handle);
              Object.assign(claim, { state: 'open', assignedTo: null, error: failure });
              delete claim.ask;
              delete claim.unsent;
              return claim;
            }
          }
          if (delivered) {
            claim.state = 'claimed';
            claim.deliveryEventId = receipt.event_id;
            delete claim.error;
            delete claim.unsent;
          } else if (receipt.rejected) {
            claim.state = 'open';
            claim.assignedTo = null;
            claim.error = receipt.error;
            delete claim.ask;
          } else {
            // Preserve the reservation on ambiguous transport failure. The event journal proves
            // delivery after recovery, and the poster can explicitly reopen an undelivered claim.
            claim.error = receipt.error || 'Delivery is awaiting journal confirmation';
          }
          return claim;
        });
        return !receipt.rejected;
      }));
      if (plan?.changed || outcomes.some(Boolean)) refresh();
      await Promise.all(sendHandoffs);
    } finally {
      running.delete(entry.id);
    }
  }
  schedule.hasHandoffs = id => handoffs.has(id);
  return schedule;
}

export function helpBoardMetrics(requests) {
  const medianMs = xs => {
    const sorted = xs.filter(v => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
    return sorted.length ? Math.round(sorted[Math.floor((sorted.length - 1) / 2)]) : null;
  };
  const helpItems = requests.filter(r => r.type === 'help' || r.takeover || r.stall || r.autoWork?.kind === 'open-request');
  const riderItems = requests.filter(r => r.type === 'human');
  const claimLatencies = helpItems.map(r => Date.parse(r.claimedAt || '') - Date.parse(r.createdAt || ''));
  const resolveLatencies = helpItems.filter(r => r.state === 'done')
    .map(r => Date.parse(r.completedAt || '') - Date.parse(r.createdAt || ''));
  return {
    openHelp: helpItems.filter(r => r.state === 'open').length,
    claimedHelp: helpItems.filter(r => r.state === 'claimed' || r.state === 'dispatching').length,
    resolvedHelp: helpItems.filter(r => r.state === 'done').length,
    openRider: riderItems.filter(r => r.state !== 'done').length,
    whistleblows: riderItems.filter(r => r.reason === 'impossible' || r.reason === 'integrity').length,
    takeovers: requests.filter(r => r.takeover).length,
    medianClaimMs: medianMs(claimLatencies),
    medianResolveMs: medianMs(resolveLatencies),
  };
}

export function projectWork({ entry, workers, requests }) {
  const scoped = requests.filter(item => current(item, entry) && !['integration', 'integration-reminder'].includes(item.type));
  const backlogOwners = new Set(scoped.filter(item => item.type === 'backlog' && holdsWorker(item)).map(item => item.assignedTo));
  const doingOwners = new Set((entry.stage?.board || []).filter(card => !card.workType && card.lane === 'doing' && card.ownerId).map(card => handleOf(card.ownerId)));
  const occupiedWorkers = workers.filter(worker => ['claude', 'codex'].includes(worker.provider)
    && worker.sessionId && (backlogOwners.has(worker.handle)
      || (worker.state === 'active' && doingOwners.has(worker.handle)))).length;
  return {
    occupiedWorkers,
    requests: scoped.map(({ id, thread, title, body, requestedBy, assignedTo, state, createdAt, claimedAt, completedAt, error, type, reason, stall, takeover, autoWork, ask, asked, nobody }) => ({
      id, thread, title, requestedBy, assignedTo, state, createdAt, claimedAt,
      ...(completedAt ? { completedAt } : {}),
      error, type,
      ...(reason ? { reason } : {}),
      stall,
      ...(takeover ? { takeover } : {}),
      ...(autoWork ? { autoWork: { kind: autoWork.kind } } : {}),
      ...(ask ? { ask } : {}), ...(asked?.length ? { asked } : {}), ...(nobody ? { nobody } : {}),
      ...(stall || takeover || type === 'human' || type === 'help' ? { body } : {}),
    })),
    utilization: workMetrics(workers, scoped),
    helpMetrics: helpBoardMetrics(scoped),
  };
}

/** What a card face can say in two short lines: the request's first sentence, without machine tags. */
export function cardGist(text, max = 72) {
  let s = String(text || '').replace(/\[[a-z-]+:[^\]]*\]\s*/gi, '').replace(/\[starling-[a-z-]+:[^\]]*$/i, '').replace(/\s+/g, ' ').trim();
  const sentence = /^(.+?[.!?])(\s|$)/.exec(s);
  if (sentence && sentence[1].length >= 20) s = sentence[1].replace(/[.]$/, '');
  if (s.length <= max) return s;
  const cut = s.slice(0, max + 1);
  const space = cut.lastIndexOf(' ');
  return `${cut.slice(0, space > max * 0.6 ? space : max).replace(/[,:;(\s]+$/, '')}…`;
}

/** Who has a help item, in a few words: the card's status line. */
export function helpStatus(item, now = Date.now()) {
  if (item.nobody) return 'Nobody in the swarm can take this';
  if (item.ask?.acceptedAt) return `@${item.ask.handle} is on it${item.ask.mode === 'subagent' ? ' · subagent' : ''}`;
  if (item.ask) return `asked @${item.ask.handle}${item.ask.mode === 'subagent' ? ' for a subagent' : ''} · ${span(now - Date.parse(item.ask.at))}`;
  if (item.assignedTo) return `@${item.assignedTo} is on it`;
  return item.asked?.length ? `asked ${item.asked.map(entry => `@${entry.handle}`).filter((name, i, all) => all.indexOf(name) === i).join(', ')}; looking for the next bird` : 'looking for a bird';
}

export function workCards(entry, { now = Date.now() } = {}) {
  const agents = new Map(entry.stage.agents.map(agent => [handleOf(agent.id), agent.id]));
  const working = new Set(entry.stage.agents.filter(a => a.state === 'active' || a.state === 'launching').map(a => a.id));
  const q = encodeURIComponent(entry.id || 'starling');
  // A plain ./starling ask has no card while birds are being asked; when nobody can take it, the rider has to see it.
  return entry.stage.work.requests.filter(item => item.state !== 'done' && (item.stall || item.takeover || item.type === 'human' || item.nobody))
    .map(item => {
      const help = item.type !== 'human';
      const shortId = String(item.id || '').slice(0, 8);
      const source = kind => ({
        provenance: {
          kind: 'work-item',
          id: item.id,
          label: `${kind} ${shortId}${item.requestedBy ? ` · @${item.requestedBy}` : ''}`,
          href: `/api/source?swarm=${q}&work=${encodeURIComponent(item.id)}`,
        },
      });
      // R8: nobody in the swarm can take it. It is the rider's now, and the card says why, bird by bird.
      if (help && item.nobody) {
        const subject = item.takeover ? `"${cardGist(item.takeover.card, 60)}" (was @${item.requestedBy}'s)` : `@${item.requestedBy}`;
        const why = `Nobody in the swarm can ${item.takeover ? 'take' : 'help'} ${subject}: ${item.nobody.reasons.map(reason => `@${reason.handle} ${reason.why}`).join('; ') || 'there is no other live bird'}.`;
        return {
          id: `work-${item.id}`, workType: 'human', thread: item.thread, requestedBy: item.requestedBy, lane: 'todo', badge: '?', ownerId: null,
          title: `Nobody can ${item.takeover ? 'take' : 'help'} ${subject}`, label: `Nobody can ${item.takeover ? 'take over from' : 'help'} @${item.requestedBy}`,
          detail: [why, cardText(item.body)].join('\n'), what: why,
          next: helpStatus(item, now),
          ...source(item.takeover ? 'Takeover' : 'Help item'),
          freshness: { lastEventId: null, lastEventAt: item.nobody.at || item.createdAt || null, live: false },
        };
      }
      // R8: a help card is somebody's only once that bird has said so; until then it waits on the bird that was asked.
      const taken = help ? (item.ask ? Boolean(item.ask.acceptedAt) : Boolean(item.assignedTo)) : Boolean(item.assignedTo);
      const ownerId = taken ? agents.get(item.assignedTo) || null : null;
      const reasonPrefix = item.reason === 'impossible' ? '🚫 Impossible · '
        : item.reason === 'integrity' ? '🚨 Whistleblow · '
        : '';
      const kindLabel = item.reason === 'impossible' ? 'Impossible-task report'
        : item.reason === 'integrity' ? 'Integrity whistleblow'
        : item.type === 'human' ? 'Lead escalation'
        : item.takeover ? 'Takeover' : 'Help item';
      return {
        id: `work-${item.id}`, workType: item.type, ...(item.reason ? { reason: item.reason } : {}),
        thread: item.thread, title: cardText(item.title),
        // What the bird that has it said, in its own words, under the request.
        detail: [cardText(item.body), ...(help && item.ask?.acceptedAt && item.ask.says ? [`@${item.ask.handle}: "${cardText(item.ask.says)}"`] : [])].join('\n'),
        what: cardText(item.body || item.title || ''),
        // The face says what is asked; who asked is in the card's detail and its amber edge says it waits on you.
        label: item.type === 'human'
          ? `${reasonPrefix}${cardGist(item.title || item.body, reasonPrefix ? 56 : 72) || `Rider · @${item.requestedBy}`}`
          : `${item.takeover ? 'Takeover' : 'Help'} · @${item.requestedBy}`,
        requestedBy: item.requestedBy, lane: taken ? 'doing' : 'todo',
        badge: taken ? null : '?', ownerId,
        // The words of the bird that has it, for the card's status line.
        ...(help && item.ask?.acceptedAt && item.ask.says ? { said: `"${cardText(item.ask.says)}"` } : {}),
        // Who was asked and has not answered yet: the card waits on that bird, by name.
        ...(help ? { next: helpStatus(item, now), ...(item.ask && !taken ? { awaitingId: agents.get(item.ask.handle) || null, askedHandle: item.ask.handle } : {}) } : {}),
        ...source(kindLabel),
        freshness: {
          lastEventId: null,
          lastEventAt: item.claimedAt || item.createdAt || null,
          live: Boolean(ownerId && working.has(ownerId)),
        },
      };
    });
}

// The card `takeoverBoard` put in a moved card's place, and the journal's card it stands for; the same for the
// whole board it returned, which also lacks the takeover cards that were folded into the moved ones.
const journalCards = new WeakMap();
const journalBoards = new WeakMap();

/**
 * R14 item 3: a bird that is out of capacity holds no Doing card. While its takeover waits for a bird, the card
 * it held is shown in To do with no owner and says what it waits for; once a bird has taken the takeover, the
 * card is that bird's. It is one card, not two: the separate "Takeover · @x" card is left out while the card
 * itself is on the board (the Rider card of a takeover nobody can take stays: it is the rider's to answer).
 *
 * The same holds for a Doing card with no takeover of its own (the queue's item, which the scheduler gives to
 * another bird; a swarm that hands out no work just now): it is not drawn under a bird that cannot work.
 * The lead's cards are the lead's: nobody takes over from a lead.
 *
 * `board` is the frame's board with the work cards already in it; `requests` are the work store's items.
 * Cards are copied, never changed in place;
 * `journalBoard` gives back the cards as they came in, for the rules that open and close takeovers.
 */
export function takeoverBoard(board, requests, { agents = [], lead = null, entry = null } = {}) {
  // The store's own items (the frame's copies lack `excluded`), of this swarm and goal when `entry` says which.
  requests = (requests || []).filter(item => !entry || current(item, entry));
  const byId = new Map(board.map(card => [card.id, card]));
  const birds = new Map(agents.filter(agent => agent?.id).map(agent => [agent.id, agent]));
  const moved = new Map();
  const hidden = new Set();
  for (const item of requests || []) {
    // Only capacity: a card whose assignment never arrived, or whose bird waits on a prompt, says so itself.
    if (!item.takeover || item.takeover.cause || item.takeover.endedAt || item.state === 'done') continue;
    const card = byId.get(item.takeover.cardId);
    const work = byId.get(`work-${item.id}`);
    if (!card || card.workType || !work || moved.has(card.id)) continue;
    const { agentId, handle, provider } = item.takeover;
    const owned = card.ownerId === agentId;
    const waits = card.awaitingId === agentId;
    if (!owned && !waits) continue;
    const rider = work.workType === 'human';
    const taker = !rider && work.lane === 'doing' && work.ownerId ? work.ownerId : null;
    // The same bird, with capacity again, before anyone said yes: the card is its own (a takeover that is only
    // on offer to a bird is withdrawn or answered by the rules that own it; both cards are shown as they are).
    const bird = birds.get(agentId);
    if (!taker && bird && (bird.sessionId ?? null) === (item.takeover.sessionId ?? null) && bird.capacity?.state !== 'exhausted') continue;
    const why = `@${handle} ran out of ${PROVIDER_NAMES[provider] || 'harness'} capacity`;
    const next = taker ? `@${handleOf(taker)} took this over: ${why}`
      : `waiting for a free bird: ${why}${rider ? ' · nobody in the swarm can take it' : work.next ? ` · ${work.next}` : ''}`;
    const { badge: _badge, askedHandle: _asked, ...rest } = card;
    const shown = {
      ...rest,
      // The owner's card: To do with no owner until a bird has it, then that bird's, in Doing.
      ...(owned ? { lane: taker ? 'doing' : 'todo', ownerId: taker, ...(taker ? {} : { badge: '?' }) } : card.badge ? { badge: card.badge } : {}),
      // Whom it waits on: the bird that was asked; nobody once a bird owns it. A card that only waited on the
      // grounded bird (its review, its answer) keeps its owner and waits on the taker instead.
      awaitingId: owned ? (taker ? (waits ? null : card.awaitingId ?? null) : work.awaitingId || null) : taker || work.awaitingId || null,
      ...(!taker && work.askedHandle ? { askedHandle: work.askedHandle } : {}),
      next,
      ...(work.said ? { said: work.said } : {}),
      takeover: { workId: item.id, from: agentId },
      ...(card.freshness ? { freshness: { ...card.freshness, live: Boolean(taker && work.freshness?.live) } } : {}),
    };
    journalCards.set(shown, card);
    moved.set(card.id, shown);
    if (!rider) hidden.add(work.id);
  }
  const ids = new Map(agents.filter(agent => agent?.id).map(agent => [handleOf(agent.id), agent.id]));
  const grounded = new Map(agents.filter(agent => agent?.id && agent.capacity?.state === 'exhausted' && handleOf(agent.id) !== lead).map(agent => [agent.id, agent]));
  for (const card of grounded.size ? board : []) {
    if (card.workType || moved.has(card.id) || card.lane !== 'doing' || !grounded.has(card.ownerId)) continue;
    const agent = grounded.get(card.ownerId);
    const handle = handleOf(agent.id);
    const why = `@${handle} ran out of ${PROVIDER_NAMES[providerOf(agent)] || 'harness'} capacity`;
    // Who has it now: the bird that took the takeover and closed it, or the bird the queue gave its item to.
    const closed = (requests || []).filter(item => item.takeover?.cardId === card.id && item.takeover.agentId === agent.id && !item.takeover.cause
      && !item.takeover.endedAt && item.state === 'done' && item.ask?.acceptedAt).at(-1);
    const queued = card.thread ? (requests || []).find(item => dispatchable(item) && !item.takeover && item.state === 'claimed'
      && item.thread === card.thread && item.excluded?.includes(handle) && item.assignedTo && item.assignedTo !== handle) : null;
    const taker = ids.get(closed?.ask.handle || queued?.assignedTo) || null;
    const { badge: _badge, ...rest } = card;
    const shown = {
      ...rest, lane: taker ? 'doing' : 'todo', ownerId: taker, ...(taker ? {} : { badge: '?' }),
      next: taker ? `@${handleOf(taker)} took this over: ${why}` : `waiting for a free bird: ${why}`,
      takeover: { workId: closed?.id || queued?.id || null, from: agent.id },
      ...(card.freshness ? { freshness: { ...card.freshness, live: false } } : {}),
    };
    journalCards.set(shown, card);
    moved.set(card.id, shown);
  }
  if (!moved.size) return board;
  const shown = board.filter(card => !hidden.has(card.id)).map(card => moved.get(card.id) || card);
  journalBoards.set(shown, board);
  return shown;
}

/**
 * The board as the journal has it: what `takeoverBoard` was given. Every rule that decides something (who holds
 * a card, who is busy, what the end record keeps) reads this one; only the page reads the board with cards moved.
 */
export function journalBoard(board) {
  if (!Array.isArray(board)) return board;
  if (journalBoards.has(board)) return journalBoards.get(board);
  return board.some(card => journalCards.has(card)) ? board.map(card => journalCards.get(card) || card) : board;
}

/** Card text never shows a machine tag such as [starling-work:<id>], whole or cut off. */
export const cardText = text => String(text || '').replace(/\[starling-[a-z-]+:[^\]\n]*(?:\]|$)[ \t]*/gim, '');

/**
 * v0.5.3: Detect pure low-signal `ack` chatter that carries no actionable payload,
 * so relays can record it silently without waking peer LLM turns.
 * Never suppresses substantive replies sent with intent="ack" (e.g. CANDIDATE:, VERDICT:, FINDING).
 */
const ACTIONABLE_ACK_RE = /\b(CANDIDATE|VERDICT|COUNTERFACTUAL|FINDING|CLAIM|HANDOFF|OPEN HELP REQUEST|SWARM-END|SWARM-REOPEN|BLOCKED|REJECT|ACCEPT|NEXT)\s*:|\[(artifact|card|head|task|phase|starling-[a-z-]+)\s*:/i;
const PURE_ACK_RE = /^(?:(?:ack(?:nowledged)?|got\s+it|copy(?:\s+that)?|roger|understood|noted|on\s+it|will\s+do|received|standing\s+by|ok(?:ay)?|thanks?(?:\s+you)?|sounds\s+good|makes\s+sense|confirmed|sure|yep|yes)\b[\s.!,:;—-]*)+$/i;

export function isBareAckMessage(ev) {
  const d = ev?.data || ev || {};
  if (d.intent !== 'ack') return false;
  const text = String(d.text ?? d.body ?? '').trim();
  if (!text) return true;
  if (text.length > 120 || text.includes('\n')) return false;
  if (ACTIONABLE_ACK_RE.test(text)) return false;
  return PURE_ACK_RE.test(text);
}

const VALID_THREAD_RE = /^[a-zA-Z0-9._:-]{1,64}$/;

/**
 * v0.5.3: Infer parent thread from a replyTo token ("12345" or foreign "42:ABCD") when --thread was omitted.
 * Foreign tokens ("<id>:<SHORT>") NEVER fall back to local numeric ID lookup so they cannot collide with local events.
 * Accepts either a Map<string|number, string> or an array of journal event objects.
 */
export function inferThreadFromReply(eventsOrMap, replyTo) {
  const token = String(replyTo || '').trim();
  const match = /^(\d+)(?::([A-Z0-9]{4}))?$/.exec(token);
  if (!match) return '';
  const targetId = Number(match[1]);
  const foreignShort = match[2] || '';
  if (!Number.isSafeInteger(targetId)) return '';
  let thread = '';
  if (eventsOrMap instanceof Map) {
    const raw = foreignShort
      ? eventsOrMap.get(token)
      : (eventsOrMap.get(token) ?? eventsOrMap.get(targetId));
    thread = String(raw || '').trim().replace(/^#/, '');
  } else if (Array.isArray(eventsOrMap)) {
    for (let i = eventsOrMap.length - 1; i >= 0; i--) {
      const ev = eventsOrMap[i];
      if (ev?.type !== 'message') continue;
      if (foreignShort) {
        const r = ev.data?._relay;
        if (r && r.id === targetId && r.short === foreignShort) {
          thread = String(ev.data?.thread || '').trim().replace(/^#/, '');
          break;
        }
      } else if (!Object.hasOwn(ev.data || {}, '_relay') && ev.id === targetId) {
        thread = String(ev.data?.thread || '').trim().replace(/^#/, '');
        break;
      }
    }
  }
  return VALID_THREAD_RE.test(thread) ? thread : '';
}

function findWorkItem(items, entry, id) {
  const cleanId = String(id || '').trim();
  if (!cleanId) return null;
  const scoped = items.filter(row => current(row, entry));
  const exact = scoped.find(row => row.id === cleanId);
  if (exact) return exact;
  if (cleanId.length >= 6) {
    const prefixed = scoped.filter(row => String(row.id || '').startsWith(cleanId));
    if (prefixed.length === 1) return prefixed[0];
    if (prefixed.length > 1) throw new Error(`Ambiguous work item prefix "${cleanId}" (${prefixed.length} matches)`);
  }
  return null;
}

export function changeRequest(store, entry, { action, id, sender, lead }) {
  return store.mutate(items => {
    const item = findWorkItem(items, entry, id);
    if (!item) throw new Error('Unknown work item for this goal');
    if (action === 'done') {
      // Already done (a stall card closes itself when the bird speaks again): a no-op success, not a claim error.
      if (item.state === 'done') return { ...item, alreadyDone: true };
      if (item.type === 'human') {
        if (sender !== 'operator' && sender !== lead) throw new Error('Only the swarm lead can close a lead escalation');
      } else if (!holdsWorker(item) || item.assignedTo !== sender) {
        throw new Error('Only the current claimant can mark this work done');
      }
      item.state = 'done';
      item.completedAt = new Date().toISOString();
    } else {
      // v0.5.3: idempotent reopen when already open (including retries by the former claimant now in excluded).
      if (item.state === 'open' && sender && ['operator', lead, item.requestedBy, ...(item.excluded || [])].includes(sender)) {
        return { ...item, alreadyOpen: true };
      }
      if (!['operator', lead, item.requestedBy, item.assignedTo].includes(sender) || !sender) throw new Error('Only the poster, lead or claimant can reopen this work');
      if (!holdsWorker(item)) throw new Error('Only a claimed item can be reopened');
      if (item.assignedTo && !item.excluded.includes(item.assignedTo)) item.excluded.push(item.assignedTo);
      item.state = 'open';
      item.assignedTo = null;
      delete item.assignedTarget;
      delete item.assignedSessionId;
      delete item.claimedAt;
      delete item.deliveryEventId;
      delete item.completedAt;
      delete item.error;
    }
    return item;
  });
}
