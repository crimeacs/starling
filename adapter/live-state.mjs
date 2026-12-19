// R12: a swarm that is working looks like it is working. Two facts the stage shows, each from one
// swarm's own journal and roster: is a bird on this card now, and what is the lead waiting for.

const rows = value => Array.isArray(value) ? value : [];
const handleOf = id => String(id || '').split('/').pop();
const timeOf = event => event?.ts || event?.timestamp || null;

function resolver(idByHandle) {
  const ids = new Map();
  for (const [handle, id] of idByHandle || []) if (typeof handle === 'string' && id) ids.set(handle.toLowerCase(), id);
  return handle => ids.get(String(handle || '').toLowerCase().replace(/^@/, '')) || null;
}

/** For each bird, the thread of the last message it sent in this swarm's journal. */
export function lastThreadByAgent(events = [], idByHandle = new Map()) {
  const resolve = resolver(idByHandle);
  const last = new Map();
  for (const event of rows(events)) {
    if (event?.type !== 'message') continue;
    const id = resolve(event.data?.from);
    const thread = typeof event.data?.thread === 'string' ? event.data.thread.replace(/^#/, '') : '';
    if (id && thread) last.set(id, thread);
  }
  return last;
}

/**
 * Is a bird on this card now? Its owner, or its reviewer while it is in Review, is working. Or (the card
 * of the founder's screenshot: no owner, "Idle now (no agent active)", while its author ran a replay) a
 * bird that took part in the card is working and its last message is on the card's thread.
 * `by` is that bird's id.
 */
export function cardIsLive(card, { working = new Set(), lastThread = new Map(), ended = false } = {}) {
  if (ended || !card || !['todo', 'doing', 'review'].includes(card.lane)) return { live: false, by: null };
  const holders = [card.ownerId, card.lane === 'review' ? card.reviewerId || card.awaitingId : null, ...rows(card.sentTo)];
  let by = holders.find(id => id && working.has(id)) || null;
  if (!by && card.thread) {
    const thread = String(card.thread).replace(/^#/, '');
    by = rows(card.replay?.contributors ?? card.contributors).find(id => working.has(id) && lastThread.get(id) === thread) || null;
  }
  return { live: Boolean(by), by };
}

/**
 * What a swarm's lead is waiting for, from that swarm's journal alone. All Claude leads share one hcom
 * name, so the hcom row (its status, its age, its unread count) says nothing about one swarm's lead. The
 * journal does: a message from the lead to a bird of this swarm is this swarm's.
 *   waitingOn     birds whose latest request from the lead has no message back to the lead yet, or that
 *                 answered and are working now (the lead asked, the bird is still on it);
 *   lastSentAt    when the lead last wrote to a bird of this swarm;
 *   reportsSince  messages birds of this swarm sent the lead after that.
 * Not known from here: whether the lead's session is alive or busy at this moment.
 */
export function leadWaiting({ events = [], leadId = null, idByHandle = new Map(), working = new Set() } = {}) {
  const resolve = resolver(idByHandle);
  const asked = new Map();
  let lastSentId = null, lastSentAt = null, reportsSince = 0;
  const messages = rows(events).filter(event => event?.type === 'message' && Number.isSafeInteger(event.id)).sort((a, b) => a.id - b.id);
  for (const event of messages) {
    const data = event.data || {};
    const from = resolve(data.from);
    const to = [...new Set(rows(data.delivered_to).map(resolve).filter(Boolean))];
    if (leadId && from === leadId) {
      const birds = to.filter(id => id !== leadId);
      if (!birds.length) continue;
      lastSentId = event.id;
      lastSentAt = timeOf(event);
      reportsSince = 0;
      if (data.intent === 'request') for (const id of birds) asked.set(id, { requestId: event.id, since: timeOf(event), answered: false });
    } else if (from && leadId && to.includes(leadId)) {
      if (lastSentId !== null) reportsSince++;
      const open = asked.get(from);
      if (open) open.answered = true;
    }
  }
  const waitingOn = [...asked].filter(([id, ask]) => !ask.answered || working.has(id))
    .map(([id, ask]) => ({ id, handle: handleOf(id), requestId: ask.requestId, since: ask.since, answered: ask.answered }))
    .sort((a, b) => a.requestId - b.requestId);
  return { waitingOn, lastSentId, lastSentAt, reportsSince };
}

function age(ms) {
  const minutes = Math.round(Math.max(0, ms) / 60000);
  if (minutes < 1) return '<1m';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
}

/** The lead's line on the stage: "waiting on @aldo · 27m", or "last message 27m ago · 6 reports since". */
export function leadLine(state, now = Date.now()) {
  if (!state?.lastSentAt) return '';
  const since = iso => { const ms = Date.parse(iso || ''); return Number.isFinite(ms) ? age(now - ms) : ''; };
  if (state.waitingOn?.length) {
    const names = state.waitingOn.slice(0, 2).map(wait => `@${wait.handle}`).join(', ');
    const more = state.waitingOn.length > 2 ? ` +${state.waitingOn.length - 2}` : '';
    const oldest = since(state.waitingOn[0].since);
    return `waiting on ${names}${more}${oldest ? ` · ${oldest}` : ''}`;
  }
  const reports = state.reportsSince ? ` · ${state.reportsSince} report${state.reportsSince === 1 ? '' : 's'} since` : '';
  const last = since(state.lastSentAt);
  return last ? `last message ${last} ago${reports}` : '';
}
