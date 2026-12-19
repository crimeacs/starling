// Item 14 (founder, 2026-12-04): stalled agents were tucked away in the Inspector sidecar
// (fledglings "stale 1h / 16h"). The stage lists every stall itself, in plain words.
//
// A stall is one of:
//   silent     a bird has been "working" with no activity for IDLE_CAP_MS (10 min):
//              its harness stopped reporting, or it hangs. A bird whose latest call says how long
//              it waits (hcom listen N) is silent only WAIT_MARGIN_MS after that wait should have ended,
//              and a bird inside one shell command WAIT_MARGIN_MS after FOREGROUND_CALL_MS;
//   stuck      a bird is errored or disconnected for STALL_AFTER_MS, or blocked for BLOCKED_AFTER_MS:
//              a blocked bird (a prompt nobody answers, a harness that refuses) does not get better by
//              waiting, so its peers hear of it after three minutes, not thirty (R8);
//   idle-work  a bird holds open work (a card it owns, or one waiting on its verdict) and has
//              not worked (status active) for STALL_AFTER_MS; hcom's periodic "inactive"
//              heartbeats are not movement;
//   fledgling  a native child still listed as running whose last activity is STALL_AFTER_MS old.
// STALL_AFTER_MS matches the Inspector's "stale" tone (ui STALE_AFTER_MS, 30 min).
import { IDLE_CAP_MS } from './goal-clock.mjs';

export const STALL_AFTER_MS = 30 * 60 * 1000;
export const BLOCKED_AFTER_MS = 3 * 60 * 1000;
const WORK_DELIVERY_GRACE_MS = 30_000;
// A wait is one tool call: one status event, when it begins. After it ends the bird needs a turn to make the next.
const WAIT_MARGIN_MS = 2 * 60 * 1000;
// A stated wait is believed up to this long: "hcom listen 86400" must not hide a bird for a day.
const WAIT_BELIEVED_MS = 30 * 60 * 1000;
// One shell command is one status event, however long it runs. Claude Code ends a foreground command at ten
// minutes, which is the silent limit itself: the bird's next step then comes seconds after the limit.
const FOREGROUND_CALL_MS = 10 * 60 * 1000;
// Status readers (database, journal window, roster) lag one another by seconds: this close, they speak of one status.
// The roster's time is the moment "hcom list" came back less a whole number of seconds, so it can be later than
// the event's own time by the list's five-second limit and a second of rounding.
const SAME_STATUS_MS = 10000;
const OPEN = new Set(['todo', 'doing', 'review']);
const RUNNING_CHILD = new Set(['launching', 'active', 'listening', 'blocked']);

const ms = raw => {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const s = String(raw || '').trim();
  return Date.parse(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(s) ? s.replace(' ', 'T') + 'Z' : s);
};
export function ageText(delta) {
  const m = Math.max(0, Math.floor(delta / 60000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h${m % 60 ? ` ${m % 60}m` : ''}` : `${Math.floor(h / 24)}d`;
}

// A card made from one of Starling's own messages can carry its control tag, whole or cut off by the label.
const cleanTask = raw => String(raw || '').replace(/\[starling-[a-z-]+:[^\]\n]*(?:\]|$)\s*/gi, '').replace(/\s+/g, ' ').trim();

// The open cards a bird is answerable for: its own (not once they are in Review) and those that wait on its verdict.
const heldBy = (board, agentId) => (Array.isArray(board) ? board : []).filter(c => c && OPEN.has(c.lane)
  && (c.awaitingId === agentId || (c.ownerId === agentId && c.lane !== 'review')));
const cardName = c => cleanTask(c.label) || cleanTask(c.title) || c.id;
const holdsText = (who, held, still) => `${who} holds "${cardName(held[0])}"${held.length > 1 ? ` (+${held.length - 1} more)` : ''} and has not worked on anything for ${ageText(still)}`;

/**
 * R10 (founder, 2026-12-06, another swarm: the banner said '@gorse holds "Sync the archive" and
 * has not worked on anything for 35m' of a bird that had delivered the card 35 minutes before and whose work
 * a judge had accepted). A bird is not blamed for a card it has delivered: the card waits for whoever closes
 * it. `delivered` holds the ids of such cards (bridge/swarm-quiet.mjs, deliveredCards). A bird that also holds
 * a card it has not delivered keeps its stall, on that card.
 */
export function withoutDelivered(stalls, { board = [], delivered = new Set(), now = Date.now() } = {}) {
  const has = id => (typeof delivered.has === 'function' ? delivered.has(id) : false);
  return (Array.isArray(stalls) ? stalls : []).flatMap(stall => {
    if (stall?.kind !== 'bird' || stall.reason !== 'idle-work') return [stall];
    const held = heldBy(board, stall.agentId);
    const rest = held.filter(card => !(card.ownerId === stall.agentId && has(card.id)));
    if (rest.length === held.length) return [stall];
    if (!rest.length) return [];
    const task = cardName(rest[0]);
    return [{ ...stall, task, card: { title: task, thread: rest[0].thread },
      text: holdsText(`@${stall.name}`, rest, now - Date.parse(stall.since)) }];
  });
}

function handoffAwaiting(h) {
  if (!h || typeof h !== 'object') return false;
  if (typeof h.awaitingReply === 'boolean') return h.awaitingReply;
  const to = new Set(Array.isArray(h.to) ? h.to.filter(Boolean) : []);
  if (!to.size) return true;
  const acked = new Set((Array.isArray(h.acknowledgedBy) ? h.acknowledgedBy : []).filter(a => to.has(a)));
  return acked.size < to.size;
}

/**
 * How long a command says it waits, in ms: the stated lengths of its "hcom listen" calls (hcom listen 595,
 * hcom listen --timeout 595), added up. 0 when it names no wait: a listen without a length waits for a day
 * by default and says nothing about when the bird will be back.
 * Only a listen the shell would run counts: at the start of a command (after ; & | ( or a new line, with or
 * without Starling's hcom wrapper). Quoted text and everything from a here-document on are words about a wait:
 * a message, an echo or a file that mentions one must not give a hung bird half an hour.
 */
export function declaredWaitMs(detail) {
  const run = String(detail ?? '').replace(/<<[\s\S]*$/, '').replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, ' ').replace(/['"][\s\S]*$/, '');
  let seconds = 0;
  for (const [, rest] of run.matchAll(/(?:^|[;&|(\n])\s*(?:\S*hcom-env\.sh\s+)?hcom\s+listen(?=\s|$)([^;&|)\n]*)/g)) {
    const stated = /(?:^|\s)--timeout(?:=|\s+)(\d{1,6})(?=\s|$)/.exec(rest) || /^\s+(\d{1,6})(?=\s|$)/.exec(rest);
    if (stated) seconds += Number(stated[1]);
  }
  return seconds * 1000;
}

/**
 * How long the call of a status may run before the bird's next step, in ms: what the command states, and for
 * any shell command the ten minutes at which the harness ends it. 0 for everything else (a prompt, an edit).
 */
export function waitOfStatus(status) {
  return Math.max(declaredWaitMs(status?.detail), status?.context === 'tool:Bash' ? FOREGROUND_CALL_MS : 0);
}

/**
 * A bird's latest own status, from several readers of it ({ at: ms, context, detail: its command text }, or
 * null). The newest time wins. Its context and text are the newest known among the readers that speak of
 * that same status; a reader that holds only the beginning of the text (clipped: true) gives it when no other does.
 */
export function newestStatus(...sources) {
  const known = sources.filter(source => Number.isFinite(source?.at)).sort((a, b) => b.at - a.at);
  if (!known.length) return { at: -Infinity, context: '', detail: '' };
  const same = known.filter(source => known[0].at - source.at < SAME_STATUS_MS);
  return { at: known[0].at, context: String(same.find(source => source.context)?.context || ''),
    detail: String((same.find(source => source.detail && !source.clipped) || same.find(source => source.detail))?.detail || '') };
}

/**
 * @param agents  stage.agents (id, name, state, task, children[])
 * @param board   stage.board cards (lane, ownerId, awaitingId, label|title)
 * @param room    optional model.room (openRequests[], handoffs[]) so stale sidecar items show on stage too
 * @param lastStatusAt  agent id -> time of its last hcom status event (ms or ISO), or null
 * @param lastActiveAt  agent id -> time it last reported working (status active), or null
 * @param workingSince  agent id -> start of its current Working period, or null
 * @param workDeliveryAt  agent id -> time of its latest live Starling work delivery, or null
 * @param declaredWaitMs  agent id -> how long the call of its last status says it waits (ms), or 0
 * @returns Stall records, oldest first. Bird stalls include the open card when available.
 */
export function findStalls({ agents = [], board = [], room = null, lastStatusAt = () => null, lastActiveAt = () => null, workingSince = () => null, now = Date.now(),
  workDeliveryAt = () => null, declaredWaitMs = () => 0, floorAt = () => null, stallAfterMs = STALL_AFTER_MS, silentAfterMs = IDLE_CAP_MS, blockedAfterMs = Math.min(BLOCKED_AFTER_MS, stallAfterMs) } = {}) {
  const out = [];
  // The handle ("sora"), not the display name ("Codex"): several birds share a provider name.
  const name = a => String(a?.id || '').split('/').pop() || a?.name || 'a bird';
  const agentList = Array.isArray(agents) ? agents : [];
  for (const agent of agentList) {
    if (!agent?.id) continue;
    const last = ms(lastStatusAt(agent.id));
    const quiet = Number.isFinite(last) ? now - last : NaN;
    const rawWorked = ms(lastActiveAt(agent.id));
    const floor = ms(floorAt(agent.id));
    // A reused handle in a new swarm must not inherit an idle-work age from an older swarm's history.
    const worked = Number.isFinite(floor) && (!Number.isFinite(rawWorked) || rawWorked < floor) ? floor : rawWorked;
    const still = Number.isFinite(worked) ? now - worked : NaN;
    const working = agent.state === 'active' || agent.state === 'launching';
    const held = heldBy(board, agent.id);
    const task = held.length ? cardName(held[0]) : cleanTask(agent.task).slice(0, 120);
    const who = '@' + name(agent);
    let reason = null;
    let since = last;
    let text = '';
    if (working) {
      const started = ms(workingSince(agent.id));
      const delivered = ms(workDeliveryAt(agent.id));
      // The roster may switch to Working before either history reader sees the status row.
      // Until the transition is known, this frame has no evidence of silence while Working.
      since = Number.isFinite(started) ? Math.max(started, Number.isFinite(last) ? last : -Infinity) : now;
      // The stated wait belongs to the call of the last status. A Working period that began after it (a delivery
      // woke the bird) ended that wait. Never sooner than the plain limit: a short listen may precede a long turn.
      const wait = since === last ? Number(declaredWaitMs(agent.id)) || 0 : 0;
      const silentAfter = wait > 0 ? Math.max(silentAfterMs, Math.min(wait, WAIT_BELIEVED_MS) + WAIT_MARGIN_MS) : silentAfterMs;
      if (now - since >= silentAfter && !(now - delivered < WORK_DELIVERY_GRACE_MS)) {
        reason = 'silent';
        text = `${who} shows Working but has sent no sign of life for ${ageText(now - since)}`;
      }
    } else if (['blocked', 'error', 'disconnected'].includes(agent.state) && quiet >= (agent.state === 'blocked' ? blockedAfterMs : stallAfterMs)) {
      reason = 'stuck';
      text = `${who} is ${agent.state} for ${ageText(quiet)}`;
    } else if (held.length && still >= stallAfterMs) {
      reason = 'idle-work';
      since = worked;
      text = holdsText(who, held, still);
    }
    if (reason) out.push({ agentId: agent.id, name: name(agent), parentId: null, kind: 'bird', reason,
      since: new Date(since).toISOString(), task, text,
      card: held[0] ? { title: task, thread: held[0].thread } : null });
    for (const child of Array.isArray(agent.children) ? agent.children : []) {
      const at = ms(child?.lastActiveAt);
      if (!child || !RUNNING_CHILD.has(child.state) || !Number.isFinite(at) || now - at < stallAfterMs) continue;
      const childName = child.name || child.id || 'a fledgling';
      out.push({ agentId: child.id || `${agent.id}#${childName}`, name: childName, parentId: agent.id, kind: 'fledgling',
        reason: 'fledgling', since: new Date(at).toISOString(), task: cleanTask(child.summary || child.task).slice(0, 120),
        text: `${who}'s fledgling "${childName}" is still listed as ${child.state} but quiet for ${ageText(now - at)}` });
    }
  }
  if (room && typeof room === 'object') {
    const matchAgentId = label => {
      const target = String(label || '').trim().replace(/^@/, '').toLowerCase();
      if (!target) return null;
      const found = agentList.find(a => name(a).toLowerCase() === target || String(a?.name || '').toLowerCase() === target);
      return found?.id || null;
    };
    const fmtWho = w => {
      const s = String(w || '').trim().replace(/^@/, '');
      return !s ? 'a bird' : /^[a-z0-9_-]+$/.test(s) ? `@${s}` : s;
    };
    const coveredThreads = new Set(out.map(s => s.card?.thread).filter(Boolean));
    for (const req of Array.isArray(room.openRequests) ? room.openRequests : []) {
      if (!req || (req.status !== 'open' && req.status !== 'claimed')) continue;
      const at = ms(req.ts);
      if (!Number.isFinite(at) || now - at < stallAfterMs) continue;
      const thread = String(req.thread || '').replace(/^#/, '').trim();
      if (thread && coveredThreads.has(thread)) continue;
      const sender = String(req.from || 'a bird').replace(/^@/, '');
      const agentId = matchAgentId(req.claimedBy || req.from) || `request:${req.eventId ?? sender}`;
      const threadNote = thread ? ` (#${thread})` : '';
      const claimNote = req.status === 'claimed' && req.claimedBy ? ` · claimed by ${fmtWho(req.claimedBy)}` : '';
      out.push({
        agentId, name: sender, parentId: null, kind: 'request', reason: 'stale-request', thread,
        since: new Date(at).toISOString(), task: cleanTask(req.body).slice(0, 120),
        text: `Help request from ${fmtWho(sender)}${threadNote}${claimNote} has waited ${ageText(now - at)}`,
      });
    }
    for (const h of Array.isArray(room.handoffs) ? room.handoffs : []) {
      if (!handoffAwaiting(h)) continue;
      const at = ms(h.ts);
      if (!Number.isFinite(at) || now - at < stallAfterMs) continue;
      const thread = String(h.thread || '').replace(/^#/, '').trim();
      if (thread && coveredThreads.has(thread)) continue;
      const acked = new Set(Array.isArray(h.acknowledgedBy) ? h.acknowledgedBy : []);
      const waitingTo = (Array.isArray(h.to) ? h.to : []).filter(Boolean);
      const unacked = waitingTo.filter(t => !acked.has(t));
      const recipients = (unacked.length ? unacked : waitingTo).map(fmtWho).join(', ') || 'peers';
      const sender = String(h.from || 'a bird').replace(/^@/, '');
      const agentId = matchAgentId(unacked[0] || waitingTo[0] || h.from) || `handoff:${h.eventId ?? sender}`;
      const threadNote = thread ? ` (#${thread})` : '';
      out.push({
        agentId, name: sender, parentId: null, kind: 'handoff', reason: 'stale-handoff', thread,
        since: new Date(at).toISOString(), task: cleanTask(h.nextAction || h.artifact).slice(0, 120),
        text: `Handoff from ${fmtWho(sender)} → ${recipients}${threadNote} is unacknowledged for ${ageText(now - at)}`,
      });
    }
  }
  return out.sort((a, b) => Date.parse(a.since) - Date.parse(b.since));
}
