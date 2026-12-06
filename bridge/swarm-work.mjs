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
    if (!row.session_id || row.session_id !== agent.sessionId || !live.has(row.status)) return [];
    return [{ handle, target: row.name, provider: row.tool, sessionId: row.session_id, state: row.status !== 'listening' ? row.status : (row.unread_count > 0 ? 'active' : agent.state), processBound: row.process_bound === true, agent }];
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
    else if (worker.state !== 'listening' || childBusy(worker.agent) || claimed.has(worker.handle)) totals.active++;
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

export function createRequest({ swarm, startedAt, requestedBy, thread, body, type = 'help', priorWorker = null, eventId = null }) {
  const id = randomUUID();
  return {
    id, swarm, startedAt, requestedBy, thread: thread || `work-${id.slice(0, 8)}`,
    title: body.split('\n')[0].slice(0, 180), body, type, eventId,
    excluded: priorWorker ? [priorWorker.handle] : [],
    avoidProvider: priorWorker?.provider || null,
    assignedTo: null, state: 'open', createdAt: new Date().toISOString(),
  };
}

const current = (item, entry) => item.swarm === entry.id && item.startedAt === (entry.goal?.startedAt ?? null);
const holdsWorker = item => item.state === 'claimed' || item.state === 'dispatching';
const dispatchable = item => item.type === 'help' || item.type === 'backlog';
const childBusy = agent => agent.children?.some(child => live.has(child.state) && child.state !== 'listening');

const clock = iso => Number.isFinite(Date.parse(iso)) ? new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '';
const span = ms => {
  const m = Math.max(0, Math.floor(ms / 60000));
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`;
};
const isHelp = item => item.type === 'help';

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
      item.stall.endedAt = stamp;
      item.state = 'done';
      item.completedAt ??= stamp;
      delete item.error;
      changed = true;
    }
    for (const stall of stalls.values()) {
      const handle = handleOf(stall.agentId);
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
export function reconcileTakeovers(store, entry, requests, { workers = [], events = [], lead = null, unable = new Map() } = {}) {
  const agents = new Map((entry.stage.agents || []).filter(agent => agent?.id).map(agent => [agent.id, agent]));
  const cards = new Map((entry.stage.board || []).filter(card => card?.id && !card.workType && OPEN_LANES.has(card.lane))
    .map(card => [card.id, card]));
  const byHandle = new Map(workers.map(worker => [worker.handle, worker]));
  // R7: a bird can be unable to work for another reason than capacity (bridge/work-watch.mjs): `unable` maps
  // its agent id to { cause, reason, cards? }. With `cards`, only those cards are without a worker.
  const why = (agent, card) => agent.capacity?.state === 'exhausted' ? { cause: 'capacity' }
    : unable.get(agent.id) && (!card || !unable.get(agent.id).cards || unable.get(agent.id).cards.has(card.id)) ? unable.get(agent.id) : null;
  const out = (agent, card) => Boolean(why(agent, card));
  const holds = (card, agentId) => card.awaitingId === agentId || (card.ownerId === agentId && card.lane !== 'review');
  const grounded = [...agents.values()].filter(agent => handleOf(agent.id) !== lead
    && [...cards.values()].some(card => holds(card, agent.id) && out(agent, card)));
  const waiting = requests.some(item => current(item, entry) && item.takeover && !item.takeover.endedAt && item.state === 'open');
  if (!grounded.length && !waiting) return requests;

  return store.mutate(all => {
    const scoped = all.filter(item => current(item, entry));
    const now = new Date().toISOString();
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
// every sense. In bainintro none was, for 30+ minutes, while busy birds and the lead could have spared a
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
const SUBAGENT_TOOL = Object.freeze({ claude: 'the Agent (Task) tool', codex: 'spawn_agent', antigravity: 'invoke_subagent' });
const fromBird = (ev, handle, target) => ev?.type === 'message' && typeof ev.data?.text === 'string'
  && [handle, handleOf(target)].includes(handleOf(ev.data.from));
// "I cannot", unless the same line says the bird is doing it some other way.
const DECLINES = /^\W*(?:pass\b|no\b|sorry\b|(?:i\s+)?(?:cannot|can't|can not|am unable|am not able|won't|will not)\b|unable\b|not able\b|declin)|\b(?:cannot|can't|can not|unable to|not able to)\s+(?:take|help|spare|do)\b|\bout of (?:\w+ )?capacity\b/i;
const TAKES = /\b(?:taking|took|i have it|have it|on it|i will|i'll|i am|i'm|starting|started|spawn(?:ed|ing)?|subagent|doing|picked up|unblock(?:ed|ing))\b/i;
export const declinesHelp = text => {
  const line = String(text || '').replace(/\[[a-z-]+:[^\]]*\]\s*/gi, '').trim().split('\n')[0];
  return DECLINES.test(line) && !TAKES.test(line);
};

/** A claim the bird has already answered on its thread: the work is delivered or parked, the bird is not in the middle of it. */
function answered(item, worker, events) {
  if (item.state !== 'claimed') return false;
  const since = Date.parse(item.claimedAt);
  return events.some(ev => fromBird(ev, worker.handle, worker.target) && ev.data.thread === item.thread
    && (item.deliveryEventId ? ev.id > item.deliveryEventId : Date.parse(ev.ts) > since));
}

/**
 * Who is asked next for each open help item. Returns { plans: [{ item, worker|null, handle, target, mode }],
 * nobody: [{ item, reasons }] }. `agents` are the stage's birds, for the reasons; `lead` is a handle.
 */
export function planHelp(workers, requests, { lead = null, agents = [], events = [] } = {}) {
  const plans = [];
  const nobody = [];
  const able = worker => worker.agent.capacity?.state !== 'exhausted' && ['listening', 'active'].includes(worker.state);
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
    if (item.ask.acceptedAt) continue;
    // A send whose delivery was never confirmed ("dispatching") has no reply to look for, but it does run out of time.
    const reply = item.state !== 'claimed' ? null : events.find(ev => fromBird(ev, handle, item.assignedTarget) && ev.data.thread === item.thread
      && (item.deliveryEventId ? ev.id > item.deliveryEventId : Date.parse(ev.ts) > Date.parse(at)));
    if (reply && !declinesHelp(reply.data.text)) {
      Object.assign(item.ask, { acceptedAt: reply.ts || new Date(now).toISOString(), says: cardGist(reply.data.text, 120) });
      changed = true;
      continue;
    }
    if (!reply && now - Date.parse(at) < askWindow(mode)) continue;
    if (reply) item.ask.says = cardGist(reply.data.text, 120);
    record(reply ? 'declined' : 'silent');
    // A busy bird that did not answer may be asked again once it is free; everyone else was asked for good.
    if (reply || mode !== 'subagent') item.excluded.push(handle);
    Object.assign(item, { state: 'open', assignedTo: null });
    delete item.ask;
    delete item.error;
    changed = true;
  }
  return changed;
}

/** The message a helper gets: the request as it stands on the card, then what is wanted of this bird in particular. */
export function askMessage(item, { mode, handle, provider = null, busyOn = '' }) {
  const who = `@${item.requestedBy}`;
  const tell = 'Say in one line here what you are doing, so the board shows it.';
  const rescue = item.takeover ? `the card is being worked on again` : `the work is moving again: unblock ${who} if you can, otherwise take the task and finish it`;
  const body = mode === 'free' ? item.body : item.body.replace(/^Do this work yourself\.\s*/m, '');
  const history = (item.asked || []).map(entry => `@${entry.handle} ${entry.outcome === 'declined' ? 'said it cannot' : 'did not answer'}`).join(', ');
  const ending = mode === 'free'
    ? `Done means ${rescue}. ${tell} If you cannot, say so here and the next bird is asked.`
    : mode === 'subagent'
      ? `You are busy${busyOn ? ` on "${busyOn}"` : ''}; keep that going. Put a subagent on this now (${SUBAGENT_TOOL[provider] || 'your harness\'s subagent tool'}) and give it this message as its brief. Done means ${rescue}. ${tell} If you cannot spare one, say so here and the next bird is asked.`
      : `No bird could take this${history ? ` (${history})` : ''}, so it comes to you. Do it, put a subagent on it, or give it to a bird by name. Done means ${rescue}. ${tell}`;
  return [
    `${controlTag(item.id)} ${body}`,
    ending,
    `When it is done: ./starling work done ${item.id} --swarm ${item.swarm} --as ${handle}`,
  ].join('\n');
}

export function planAssignments(workers, requests) {
  const busy = new Set(requests.filter(holdsWorker).map(item => item.assignedTo));
  const idle = workers.filter(worker => worker.state === 'listening' && !busy.has(worker.handle)
    && !childBusy(worker.agent) && worker.agent.capacity?.state !== 'exhausted')
    .sort((a, b) => String(a.handle).localeCompare(String(b.handle)));
  const assignments = [];
  for (const item of requests) {
    if (item.state !== 'open' || !dispatchable(item)) continue;
    const index = idle.findIndex(worker => worker.handle !== item.requestedBy
      && !item.excluded.includes(worker.handle) && worker.provider !== item.avoidProvider);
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
    const stopped = !owner && events.some(ev => ev.type === 'life' && ev.data?.action === 'stopped'
      && ev.data?.snapshot?.session_id === item.assignedSessionId);
    const delivery = item.state === 'dispatching' && events.find(ev => ev.type === 'message'
      && ev.data?.text?.startsWith(controlTag(item.id))
      && ev.data?.from === 'starling-work'
      && recipientMatches(ev, item.assignedTo, item.assignedTarget));
    if (delivery) {
      item.state = 'claimed';
      item.deliveryEventId = delivery.id;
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
  async function schedule({ entry, workers, events, canDispatch, lead = null }) {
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
        const planned = [...help.plans, ...planAssignments(workers, requests.filter(item => !isHelp(item) || item.state !== 'open'))];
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
        if (!canDispatch()) {
          store.mutate(all => {
            const pending = all.find(record => record.id === item.id);
            if (pending?.state !== 'dispatching') return;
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
          target, sender: 'starling-work', intent: 'request', thread: item.thread, worker,
          // A busy bird and the lead are asked while they work: the message waits in their inbox.
          ...(mode && mode !== 'free' ? { kind: 'ask' } : {}),
          canDispatch: () => canDispatch() && (!item.stall || store.load().some(record => record.id === item.id && record.state === 'dispatching')),
          body: mode ? askMessage(item, { mode, handle, provider: worker?.provider, busyOn }) : [
            `${controlTag(item.id)} ${item.type === 'help' ? 'Help request' : 'Backlog assignment'}`,
            item.requestedBy ? `Requested by @${item.requestedBy} in swarm ${item.swarm}.` : `Swarm ${item.swarm}.`,
            item.body,
            `Keep the work within the request's file ownership and acceptance checks. Reply with results on this thread, then run ./starling work done ${item.id} --swarm ${item.swarm} --as ${worker.handle}.`,
          ].join('\n'),
        }).catch(err => ({ error: String(err.message || err) }));
        store.mutate(all => {
          const claim = all.find(record => record.id === item.id);
          if (!claim || claim.state !== 'dispatching') return;
          if (receipt.event_id && receipt.delivered_to?.some(recipient => handleOf(recipient) === handle || handleOf(recipient) === handleOf(target))) {
            claim.state = 'claimed';
            claim.deliveryEventId = receipt.event_id;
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

export function projectWork({ entry, workers, requests }) {
  const scoped = requests.filter(item => current(item, entry) && !['integration', 'integration-reminder'].includes(item.type));
  return {
    requests: scoped.map(({ id, thread, title, body, requestedBy, assignedTo, state, createdAt, claimedAt, error, type, stall, takeover, ask, asked, nobody }) => ({
      id, thread, title, requestedBy, assignedTo, state, createdAt, claimedAt, error, type, stall,
      ...(takeover ? { takeover } : {}),
      ...(ask ? { ask } : {}), ...(asked?.length ? { asked } : {}), ...(nobody ? { nobody } : {}),
      ...(stall || takeover || type === 'human' ? { body } : {}),
    })),
    utilization: workMetrics(workers, scoped),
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
  return entry.stage.work.requests.filter(item => item.state !== 'done' && (item.stall || item.takeover || item.type === 'human'))
    .map(item => {
      const help = item.type !== 'human';
      // Nobody in the swarm can take it: it is the rider's now, and the card says why, bird by bird.
      if (help && item.nobody) {
        const subject = item.takeover ? `"${cardGist(item.takeover.card, 60)}" (was @${item.requestedBy}'s)` : `@${item.requestedBy}`;
        return {
          id: `work-${item.id}`, workType: 'human', thread: item.thread, requestedBy: item.requestedBy, lane: 'todo', badge: '?', ownerId: null,
          title: `Nobody can ${item.takeover ? 'take' : 'help'} ${subject}`, label: `Nobody can ${item.takeover ? 'take over from' : 'help'} @${item.requestedBy}`,
          detail: [`Nobody in the swarm can ${item.takeover ? 'take' : 'help'} ${subject}: ${item.nobody.reasons.map(reason => `@${reason.handle} ${reason.why}`).join('; ') || 'there is no other live bird'}.`,
            cardText(item.body)].join('\n'),
          next: helpStatus(item, now),
        };
      }
      const taken = help && (item.ask ? Boolean(item.ask.acceptedAt) : Boolean(item.assignedTo));
      return {
        id: `work-${item.id}`, workType: item.type, thread: item.thread, title: cardText(item.title), detail: cardText(item.body),
        // The face says what is asked; who asked is in the card's detail and its amber edge says it waits on you.
        label: item.type === 'human' ? (cardGist(item.title || item.body) || `Rider · @${item.requestedBy}`)
          : `${item.takeover ? 'Takeover' : 'Help'} · @${item.requestedBy}`,
        requestedBy: item.requestedBy, lane: (help ? taken : item.assignedTo) ? 'doing' : 'todo',
        badge: (help ? taken : item.assignedTo) ? null : '?',
        ownerId: (!help || taken) ? agents.get(item.assignedTo) || null : null,
        // Who was asked and has not answered yet: the card waits on that bird, by name.
        ...(help ? { next: helpStatus(item, now), ...(item.ask && !taken ? { awaitingId: agents.get(item.ask.handle) || null, askedHandle: item.ask.handle } : {}) } : {}),
      };
    });
}

/** Card text never shows a machine tag such as [starling-work:<id>], whole or cut off. */
export const cardText = text => String(text || '').replace(/\[starling-[a-z-]+:[^\]\n]*(?:\]|$)[ \t]*/gim, '');

export function changeRequest(store, entry, { action, id, sender, lead }) {
  return store.mutate(items => {
    const item = items.find(row => row.id === id && current(row, entry));
    if (!item) throw new Error('Unknown work item for this goal');
    if (action === 'done') {
      // Already done (a stall card closes itself when the bird speaks again): a no-op success, not a claim error.
      if (item.state === 'done') return { ...item, alreadyDone: true };
      if (item.type === 'human') {
        if (sender !== 'operator' && sender !== lead) throw new Error('Only the operator or lead can close a rider alert');
      } else if (!holdsWorker(item) || item.assignedTo !== sender) {
        throw new Error('Only the current claimant can mark this work done');
      }
      item.state = 'done';
      item.completedAt = new Date().toISOString();
    } else {
      if (![lead, item.requestedBy, item.assignedTo].includes(sender) || !sender) throw new Error('Only the poster, lead or claimant can reopen this work');
      if (!holdsWorker(item)) throw new Error('Only a claimed item can be reopened');
      if (item.assignedTo) item.excluded.push(item.assignedTo);
      item.state = 'open';
      item.assignedTo = null;
      delete item.error;
    }
    return item;
  });
}
