// Item 14 (founder, 2026-12-04): stalled agents were tucked away in the Inspector sidecar
// (fledglings "stale 1h / 16h"). The stage lists every stall itself, in plain words.
//
// A stall is one of:
//   silent     a bird has been "working" with no activity for IDLE_CAP_MS (10 min):
//              its harness stopped reporting, or it hangs;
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
// A card made from one of Starling's own messages can carry its control tag, whole or cut off by the label.
const untagged = text => String(text || '').replace(/\[starling-[a-z-]+:[^\]\n]*(?:\]|$)\s*/gi, '').trim();
const WORK_DELIVERY_GRACE_MS = 30_000;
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

/**
 * @param agents  stage.agents (id, name, state, task, children[])
 * @param board   stage.board cards (lane, ownerId, awaitingId, label|title)
 * @param lastStatusAt  agent id -> time of its last hcom status event (ms or ISO), or null
 * @param lastActiveAt  agent id -> time it last reported working (status active), or null
 * @param workingSince  agent id -> start of its current Working period, or null
 * @param workDeliveryAt  agent id -> time of its latest live Starling work delivery, or null
 * @returns Stall records, oldest first. Bird stalls include the open card when available.
 */
export function findStalls({ agents = [], board = [], lastStatusAt = () => null, lastActiveAt = () => null, workingSince = () => null, now = Date.now(),
  workDeliveryAt = () => null, stallAfterMs = STALL_AFTER_MS, silentAfterMs = IDLE_CAP_MS, blockedAfterMs = Math.min(BLOCKED_AFTER_MS, stallAfterMs) } = {}) {
  const out = [];
  // The handle ("sora"), not the display name ("Codex"): several birds share a provider name.
  const name = a => String(a?.id || '').split('/').pop() || a?.name || 'a bird';
  const cardName = c => untagged(c.label) || untagged(c.title) || c.id;
  for (const agent of Array.isArray(agents) ? agents : []) {
    if (!agent?.id) continue;
    const last = ms(lastStatusAt(agent.id));
    const quiet = Number.isFinite(last) ? now - last : NaN;
    const worked = ms(lastActiveAt(agent.id));
    const still = Number.isFinite(worked) ? now - worked : NaN;
    const working = agent.state === 'active' || agent.state === 'launching';
    const held = (Array.isArray(board) ? board : []).filter(c => c && OPEN.has(c.lane)
      && (c.awaitingId === agent.id || (c.ownerId === agent.id && c.lane !== 'review')));
    const task = held.length ? cardName(held[0]) : String(agent.task || '').slice(0, 120);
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
      if (now - since >= silentAfterMs && !(now - delivered < WORK_DELIVERY_GRACE_MS)) {
        reason = 'silent';
        text = `${who} shows Working but has sent no sign of life for ${ageText(now - since)}`;
      }
    } else if (['blocked', 'error', 'disconnected'].includes(agent.state) && quiet >= (agent.state === 'blocked' ? blockedAfterMs : stallAfterMs)) {
      reason = 'stuck';
      text = `${who} is ${agent.state} for ${ageText(quiet)}`;
    } else if (held.length && still >= stallAfterMs) {
      reason = 'idle-work';
      since = worked;
      const more = held.length > 1 ? ` (+${held.length - 1} more)` : '';
      text = `${who} holds "${task}"${more} and has not worked on anything for ${ageText(still)}`;
    }
    if (reason) out.push({ agentId: agent.id, name: name(agent), parentId: null, kind: 'bird', reason,
      since: new Date(since).toISOString(), task, text,
      card: held[0] ? { title: task, thread: held[0].thread } : null });
    for (const child of Array.isArray(agent.children) ? agent.children : []) {
      const at = ms(child?.lastActiveAt);
      if (!child || !RUNNING_CHILD.has(child.state) || !Number.isFinite(at) || now - at < stallAfterMs) continue;
      const childName = child.name || child.id || 'a fledgling';
      out.push({ agentId: child.id || `${agent.id}#${childName}`, name: childName, parentId: agent.id, kind: 'fledgling',
        reason: 'fledgling', since: new Date(at).toISOString(), task: String(child.summary || child.task || '').slice(0, 120),
        text: `${who}'s fledgling "${childName}" is still listed as ${child.state} but quiet for ${ageText(now - at)}` });
    }
  }
  return out.sort((a, b) => Date.parse(a.since) - Date.parse(b.since));
}
