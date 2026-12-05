// A bird's real steps for the stage (contract on #queue-contract, ACK to hone #9744/#9773):
//   ticks      the last 20 steps [{id, at, kind, label}], newest first; id is the hcom event id,
//              so the UI dedupes across polls and replays by cursor;
//   firsts     swarm-scoped first occurrences since the goal started [{id, at, kind}]
//              (work/queue/visual-language.md §8): each kind appears once in the swarm, on the
//              bird that did it first. Kinds: tool:edit|tool:search|tool:test and commit from
//              steps; handoff|ask|judge|redelegate from the board's classified beats; spawn when
//              a life event names this bird as the launcher or parent. agentSteps gives one
//              bird's candidates, swarmFirsts keeps the earliest of each kind;
//   lastStepAt the newest step's time.
// A step is a status event the bird made itself: hcom writes {status:'active', context:'tool:X',
// detail} on every tool call. "deliver:<peer>" only says a message arrived, so it is not a step.
// Birds whose harness reports no tool statuses (Antigravity) step by posting messages.

export const TICKS_KEPT = 20;
// A generic tool call or a post is not a "first" moment; a message's meaning comes from its beat.
const FIRST_OF_STEP = { edit: 'tool:edit', search: 'tool:search', test: 'tool:test', commit: 'commit' };
const FIRST_OF_BEAT = { handoff: 'handoff', help: 'ask', verified: 'judge', finding: 'judge' };
const EDIT = /^(?:edit|write|multiedit|apply_patch|notebookedit|str_replace\w*)$/i;
const SEARCH = /^(?:grep|glob|read|search|websearch|webfetch|ls|find)$/i;
const TEST = /(?:^|[\s;&|(])(?:\.\/starling verify|npm (?:run )?test|pnpm test|yarn test|pytest|vitest|jest|mocha|go test|cargo test|node --test|node \S+\.test\.m?[jt]s)\b/;
const COMMIT = /(?:^|[\s;&|(])git commit\b/;
const POST = /(?:^|[\s;&|(/])hcom(?:-env\.sh hcom)? send\b/;

const ms = raw => {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const s = String(raw || '').trim();
  return Date.parse(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(s) ? s.replace(' ', 'T') + 'Z' : s);
};
const clip = (text, max) => { const t = String(text || '').replace(/\s+/g, ' ').trim(); return t.length > max ? t.slice(0, max - 1) + '…' : t; };

/** One status event -> a step {kind, label}, or null when it is not the bird's own step. */
export function stepOf(data) {
  const context = String(data?.context || '');
  const m = /^(tool|tool_failed):(.+)$/.exec(context);
  if (!m || data?.status === 'listening') return null;
  const tool = m[2].trim();
  const detail = String(data?.detail || '');
  const failed = m[1] === 'tool_failed' ? 'failed · ' : '';
  let kind = 'tool';
  if (/^send$/i.test(tool) || (/^bash$/i.test(tool) && POST.test(detail))) kind = 'post';
  else if (EDIT.test(tool)) kind = 'edit';
  else if (SEARCH.test(tool)) kind = 'search';
  else if (/^bash$/i.test(tool) && COMMIT.test(detail)) kind = 'commit';
  else if (/^bash$/i.test(tool) && TEST.test(detail)) kind = 'test';
  const what = detail ? `${tool}: ${detail}` : /^send$/i.test(tool) ? 'sent a message' : tool;
  return { kind, label: clip(failed + what, 80) };
}

/**
 * @param statuses  this bird's status events [{id, ts|ms, data:{status, context, detail}}], any order
 * @param messages  this bird's own messages [{id, ts}] (used only when it has no tool steps)
 * @param startedAt the goal's start: firsts count from here
 */
export function agentSteps(statuses = [], { messages = [], startedAt = null, kept = TICKS_KEPT } = {}) {
  const steps = [];
  for (const ev of statuses) {
    const step = stepOf(ev?.data);
    const at = Number.isFinite(ev?.ms) ? ev.ms : ms(ev?.ts ?? ev?.timestamp);
    if (step && Number.isFinite(at) && Number.isSafeInteger(Number(ev.id))) steps.push({ id: Number(ev.id), at, ...step });
  }
  if (!steps.length) {
    for (const msg of messages) {
      const at = ms(msg?.ts ?? msg?.timestamp);
      if (Number.isFinite(at) && Number.isSafeInteger(Number(msg.id))) steps.push({ id: Number(msg.id), at, kind: 'post', label: clip(msg.label || `posted #${msg.id}`, 80) });
    }
  }
  if (!steps.length) return null;
  steps.sort((a, b) => a.id - b.id);
  const start = ms(startedAt);
  const firsts = [];
  const seen = new Set();
  for (const s of steps) {
    const kind = FIRST_OF_STEP[s.kind];
    if (!kind || (Number.isFinite(start) && s.at < start) || seen.has(kind)) continue;
    seen.add(kind);
    firsts.push({ id: s.id, at: new Date(s.at).toISOString(), kind });
  }
  const iso = s => ({ id: s.id, at: new Date(s.at).toISOString(), kind: s.kind, label: s.label });
  return {
    lastStepAt: new Date(Math.max(...steps.map(s => s.at))).toISOString(),
    ticks: steps.slice(-kept).reverse().map(iso),
    firsts,
  };
}

/**
 * Swarm-scoped firsts: the earliest occurrence of each kind across the swarm's birds.
 * @param candidates [{agentId, id, at, kind}] from every bird (agentSteps firsts, beatFirsts, spawnFirsts)
 * @returns Map agentId -> [{id, at, kind}] oldest first
 */
export function swarmFirsts(candidates = [], { startedAt = null } = {}) {
  const start = ms(startedAt);
  const best = new Map();
  for (const c of candidates) {
    const at = ms(c?.at);
    if (!c?.agentId || !c.kind || !Number.isFinite(at) || !Number.isSafeInteger(Number(c.id))) continue;
    if (Number.isFinite(start) && at < start) continue;
    const prior = best.get(c.kind);
    if (!prior || Number(c.id) < Number(prior.id)) best.set(c.kind, c);
  }
  const out = new Map();
  for (const c of [...best.values()].sort((a, b) => Number(a.id) - Number(b.id))) {
    const list = out.get(c.agentId) || [];
    list.push({ id: Number(c.id), at: new Date(ms(c.at)).toISOString(), kind: c.kind });
    out.set(c.agentId, list);
  }
  return out;
}

/** Firsts from the board's classified beats ({seq, fromId, beatKind}); REDELEGATE: lines from the
 * message text (textOf(seq)). atOf(seq) gives the beat's time. */
export function beatFirsts(beats = [], { atOf = () => null, textOf = () => '' } = {}) {
  const out = [];
  for (const b of Array.isArray(beats) ? beats : []) {
    if (!b?.fromId || !Number.isSafeInteger(Number(b.seq))) continue;
    const at = atOf(b.seq);
    const text = String(textOf(b.seq) || '');
    if (/^\s*(?:[-*+]\s+)?REDELEGATE\s*:/im.test(text)) out.push({ agentId: b.fromId, id: Number(b.seq), at, kind: 'redelegate' });
    const kind = FIRST_OF_BEAT[b.beatKind];
    if (kind) out.push({ agentId: b.fromId, id: Number(b.seq), at, kind });
  }
  return out;
}

/** Spawn firsts from hcom life events: a launch whose launcher (`by`) or parent names a bird. */
export function spawnFirsts(lifeEvents = [], idByRawName = new Map()) {
  const out = [];
  for (const ev of Array.isArray(lifeEvents) ? lifeEvents : []) {
    const d = ev?.data || {};
    const launched = d.action === 'batch_launched' ? (d.launched || 0) > 0 : d.action === 'created' && (d.is_subagent || d.parent_name);
    const by = d.action === 'batch_launched' ? d.by : d.parent_name;
    const agentId = launched && by ? idByRawName.get(String(by)) : null;
    if (agentId) out.push({ agentId, id: Number(ev.id), at: ev.ts || ev.timestamp, kind: 'spawn' });
  }
  return out;
}
