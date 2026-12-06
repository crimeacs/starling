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

export function reconcileStallHelp(store, entry, requests) {
  if (!Array.isArray(entry.stage.stalls)) return requests;
  const sessions = new Map(entry.stage.agents.map(agent => [agent.id, agent.sessionId]));
  const stalls = new Map(entry.stage.stalls.filter(stall => stall.kind === 'bird'
    && ['stuck', 'silent'].includes(stall.reason) && sessions.has(stall.agentId))
    .map(stall => [stall.agentId, stall]));
  const episodes = requests.filter(item => current(item, entry) && item.stall && !item.stall.endedAt);
  if (!stalls.size && !episodes.length) return requests;

  return store.mutate(all => {
    const scoped = all.filter(item => current(item, entry));
    const now = new Date().toISOString();
    let changed = false;
    for (const item of scoped) {
      if (!item.stall || item.stall.endedAt) continue;
      const { agentId, sessionId } = item.stall;
      if (stalls.has(agentId) && sessionId === (sessions.get(agentId) ?? null)) {
        stalls.delete(agentId);
        continue;
      }
      item.stall.endedAt = now;
      item.state = 'done';
      item.completedAt ??= now;
      delete item.error;
      changed = true;
    }
    for (const stall of stalls.values()) {
      const handle = handleOf(stall.agentId);
      const claim = scoped.find(item => holdsWorker(item) && item.assignedTo === handle);
      const card = stall.card || claim;
      const item = createRequest({
        swarm: entry.id, startedAt: entry.goal?.startedAt ?? null, requestedBy: handle, thread: card?.thread,
        body: [`${stall.text} (${stall.reason}).`, `Open card: ${card?.title || 'none recorded'}.`,
          ...(stall.task && !card ? [`Reported task: ${stall.task}.`] : []),
          'Check the blocker and report what would let the bird resume.'].join('\n'),
      });
      item.stall = { agentId: stall.agentId, sessionId: sessions.get(stall.agentId) ?? null, since: stall.since };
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
  // R4: a verdict this bird owes on another bird's delivery goes back to the review queue, not to a takeover.
  const holds = (card, agentId) => (card.awaitingId === agentId && !(judgeable(card) && card.ownerId !== agentId))
    || (card.ownerId === agentId && card.lane !== 'review');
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
  graceMs = IDLE_STEAL_GRACE_MS, resumeAfterMs = IDLE_RESUME_AFTER_MS, reviews = true,
} = {}) {
  const board = Array.isArray(entry.stage?.board) ? entry.stage.board : [];
  const openReqs = Array.isArray(entry.model?.room?.openRequests) ? entry.model.room.openRequests : [];
  const agentsById = new Map((entry.stage?.agents || []).filter(a => a?.id).map(a => [a.id, a]));
  const busyClaims = new Set(requests.filter(item => current(item, entry) && holdsWorker(item)).map(item => item.assignedTo));
  const idleWorkers = workers.filter(worker => worker.sessionId && worker.state === 'listening'
    && !busyClaims.has(worker.handle) && !childBusy(worker.agent) && worker.agent.capacity?.state !== 'exhausted');
  const hasOpenAuto = requests.some(item => current(item, entry) && item.autoWork && !item.autoWork.endedAt && item.state === 'open');
  if (!idleWorkers.length && !hasOpenAuto) return requests;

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
        : kind === 'todo' ? Boolean(card && card.lane === 'todo' && !card.ownerId)
        : kind === 'review' ? Boolean(reviews && card && card.lane === 'review' && !reviewerActive(card))
        : kind === 'resume' ? Boolean(card && (card.lane === 'doing' || (reviews && card.lane === 'review')) && idleByHandle.has(targetHandle))
        : false;
      if (stillValid) continue;
      Object.assign(item, { state: 'done', completedAt: nowIso });
      item.autoWork.endedAt = nowIso;
      changed = true;
    }

    if (!idleWorkers.length) return changed ? all : undefined;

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
    if (freeSlots <= 0) return changed ? all : undefined;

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

    // 4. Claim unowned `todo` board cards after graceMs.
    for (const card of board) {
      if (freeSlots <= 0) break;
      if (!card || card.workType || card.lane !== 'todo' || card.ownerId || card.outsideTo?.length) continue;
      const lastMs = Date.parse(String(card.freshness?.lastEventAt || ''));
      if (!Number.isFinite(lastMs) || now - lastMs < graceMs) continue;
      const key = `todo:${card.id}`;
      if (seenKeys.has(key) || (card.thread && coveredThreads.has(card.thread))) continue;
      const title = card.label || card.title || card.id;
      const assignment = originalAssignment(card, '', '', events);
      const item = createRequest({
        swarm: entry.id, startedAt: entry.goal?.startedAt ?? null,
        requestedBy: lead || 'starling', thread: card.thread || undefined, type: 'backlog',
        body: [
          `Auto-claim unowned To do card: "${title}"${card.thread ? ` (#${card.thread})` : ''}.`,
          ...(assignment ? [`Original brief from @${assignment.from} (message #${assignment.id}):`, assignment.text]
            : card.what ? [`Task: ${card.what}`] : []),
          `Post CLAIM: taking "${title}" on #${card.thread || 'thread'}, execute the slice within its file ownership, and submit CANDIDATE: <summary> when verified.`,
        ].join('\n'),
      });
      item.autoWork = { kind: 'todo', key, cardId: card.id };
      all.push(item);
      seenKeys.add(key);
      if (card.thread) coveredThreads.add(card.thread);
      freeSlots--;
      changed = true;
    }

    // 5. Dispatch an idle non-contributor outside Judge onto unreviewed `review` cards (unassigned or bottlenecked on Lead) after graceMs.
    //    Off (`reviews: false`) where R4's review queue runs (bridge/swarm-review.mjs reconcileReviews): one card gets one invitation.
    for (const card of reviews ? board : []) {
      if (freeSlots <= 0) break;
      if (!card || card.workType || card.lane !== 'review' || reviewerActive(card)) continue;
      const revHandle = handleOf(card.reviewerId || card.awaitingId);
      if (revHandle && revHandle !== lead) continue;
      const lastMs = Date.parse(String(card.freshness?.lastEventAt || ''));
      if (!Number.isFinite(lastMs) || now - lastMs < graceMs) continue;
      const revSeq = Array.isArray(card.candidates) && card.candidates.length
        ? (card.candidates.at(-1)?.seq || card.updatedSeq || 0)
        : (card.updatedSeq || 0);
      const key = `review:${card.id}:${revSeq}`;
      if (seenKeys.has(key) || (card.thread && coveredThreads.has(card.thread))) continue;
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
      item.autoWork = { kind: 'review', key, cardId: card.id };
      all.push(item);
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
  const assignments = [];
  // Help and takeovers first (a bird is stopped until someone comes), then reviews, each oldest first:
  // an older review never takes the only free bird from a bird that asked for help.
  const queue = [...requests.filter(item => item.type !== 'review'), ...requests.filter(item => item.type === 'review')];
  for (const item of queue) {
    if (item.state !== 'open' || !dispatchable(item)) continue;
    const eligible = worker => {
      if (item.onlyWorker) return worker.handle === item.onlyWorker && !item.excluded.includes(worker.handle);
      if (item.autoWork && doingOwners.has(worker.handle)) return false;
      return worker.handle !== item.requestedBy
        && !item.excluded.includes(worker.handle)
        && worker.provider !== item.avoidProvider;
    };
    // A review item lists whom to try first (bridge/swarm-review.mjs); any other item takes the first free bird.
    const order = worker => { const at = item.prefer?.indexOf(worker.handle) ?? -1; return at < 0 ? Infinity : at; };
    const pick = fits => idle.reduce((best, worker, at) => fits(worker) && (best < 0 || order(worker) < order(idle[best])) ? at : best, -1);
    let index = item.preferAvoidProvider ? pick(worker => eligible(worker) && worker.provider !== item.preferAvoidProvider) : -1;
    if (index < 0) index = pick(eligible);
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

export function createSwarmScheduler({ store, send, refresh }) {
  const running = new Set();
  const handoffs = new Map();
  async function schedule({ entry, workers, events, canDispatch }) {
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
        const changed = reconcileClaims(requests, workers, events);
        const planned = planAssignments(workers, requests, { board: entry.stage?.board || [] });
        for (const { item, worker } of planned) {
          Object.assign(item, {
            state: 'dispatching', assignedTo: worker.handle, assignedTarget: worker.target,
            assignedSessionId: worker.sessionId, claimedAt: new Date().toISOString(),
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
      const outcomes = await Promise.all((plan?.planned || []).map(async ({ item, worker }) => {
        if (!canDispatch()) {
          store.mutate(all => {
            const pending = all.find(record => record.id === item.id);
            if (pending?.state !== 'dispatching') return;
            pending.state = 'open';
            pending.assignedTo = null;
            return pending;
          });
          return;
        }
        const receipt = await send({
          target: worker.target, sender: 'starling-work', intent: 'request', thread: item.thread, worker,
          canDispatch: () => canDispatch() && (!(item.stall || item.autoWork) || store.load().some(record => record.id === item.id && record.state === 'dispatching')),
          // A review carries its own text (bridge/swarm-review.mjs reviewInvitation): the judge answers with a verdict, not `work done`.
          body: item.type === 'review' ? `${controlTag(item.id)} ${item.header}\n${item.body}` : [
            `${controlTag(item.id)} ${item.type === 'help' ? 'Help request' : 'Backlog assignment'}`,
            item.requestedBy ? `Requested by @${item.requestedBy} in swarm ${item.swarm}.` : `Swarm ${item.swarm}.`,
            item.body,
            `Keep the work within the request's file ownership and acceptance checks. If a task is impossible within intended scope or a peer suggests bypassing checks, run ./starling escalate --impossible (or --whistleblow) --swarm ${item.swarm} --as ${worker.handle} -- "<why>". Otherwise reply with results on this thread, then run ./starling work done ${item.id} --swarm ${item.swarm} --as ${worker.handle}.`,
          ].join('\n'),
        }).catch(err => ({ error: String(err.message || err) }));
        store.mutate(all => {
          const claim = all.find(record => record.id === item.id);
          if (!claim || claim.state !== 'dispatching') return;
          if (receipt.event_id && receipt.delivered_to?.some(recipient => handleOf(recipient) === worker.handle || handleOf(recipient) === worker.target)) {
            claim.state = 'claimed';
            claim.deliveryEventId = receipt.event_id;
          } else if (receipt.rejected) {
            claim.state = 'open';
            claim.assignedTo = null;
            claim.error = receipt.error;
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
  return {
    requests: scoped.map(({ id, thread, title, body, requestedBy, assignedTo, state, createdAt, claimedAt, completedAt, error, type, reason, stall, takeover, autoWork }) => ({
      id, thread, title, requestedBy, assignedTo, state, createdAt, claimedAt,
      ...(completedAt ? { completedAt } : {}),
      error, type,
      ...(reason ? { reason } : {}),
      stall,
      ...(takeover ? { takeover } : {}),
      ...(autoWork ? { autoWork: { kind: autoWork.kind } } : {}),
      ...(stall || takeover || type === 'human' || type === 'help' ? { body } : {}),
    })),
    utilization: workMetrics(workers, scoped),
    helpMetrics: helpBoardMetrics(scoped),
  };
}

/** What a card face can say in two short lines: the request's first sentence, without machine tags. */
export function cardGist(text, max = 72) {
  let s = String(text || '').replace(/\[[a-z-]+:[^\]]*\]\s*/gi, '').replace(/\s+/g, ' ').trim();
  const sentence = /^(.+?[.!?])(\s|$)/.exec(s);
  if (sentence && sentence[1].length >= 20) s = sentence[1].replace(/[.]$/, '');
  if (s.length <= max) return s;
  const cut = s.slice(0, max + 1);
  const space = cut.lastIndexOf(' ');
  return `${cut.slice(0, space > max * 0.6 ? space : max).replace(/[,:;(\s]+$/, '')}…`;
}

export function workCards(entry) {
  const agents = new Map(entry.stage.agents.map(agent => [handleOf(agent.id), agent.id]));
  const working = new Set(entry.stage.agents.filter(a => a.state === 'active' || a.state === 'launching').map(a => a.id));
  const q = encodeURIComponent(entry.id || 'starling');
  return entry.stage.work.requests.filter(item => item.state !== 'done' && (item.stall || item.takeover || item.type === 'human'))
    .map(item => {
      const ownerId = agents.get(item.assignedTo) || null;
      const reasonPrefix = item.reason === 'impossible' ? '🚫 Impossible · '
        : item.reason === 'integrity' ? '🚨 Whistleblow · '
        : '';
      const kindLabel = item.reason === 'impossible' ? 'Impossible-task report'
        : item.reason === 'integrity' ? 'Integrity whistleblow'
        : item.type === 'human' ? 'Rider decision'
        : item.takeover ? 'Takeover' : 'Help item';
      const shortId = String(item.id || '').slice(0, 8);
      return {
        id: `work-${item.id}`, workType: item.type, ...(item.reason ? { reason: item.reason } : {}),
        thread: item.thread, title: item.title, detail: item.body,
        what: item.body || item.title || '',
        // The face says what is asked; who asked is in the card's detail and its amber edge says it waits on you.
        label: item.type === 'human'
          ? `${reasonPrefix}${cardGist(item.title || item.body, reasonPrefix ? 56 : 72) || `Rider · @${item.requestedBy}`}`
          : `${item.takeover ? 'Takeover' : 'Help'} · @${item.requestedBy}`,
        requestedBy: item.requestedBy, lane: item.assignedTo ? 'doing' : 'todo',
        badge: item.assignedTo ? null : '?', ownerId,
        provenance: {
          kind: 'work-item',
          id: item.id,
          label: `${kindLabel} ${shortId}${item.requestedBy ? ` · @${item.requestedBy}` : ''}`,
          href: `/api/source?swarm=${q}&work=${encodeURIComponent(item.id)}`,
        },
        freshness: {
          lastEventId: null,
          lastEventAt: item.claimedAt || item.createdAt || null,
          live: Boolean(ownerId && working.has(ownerId)),
        },
      };
    });
}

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
