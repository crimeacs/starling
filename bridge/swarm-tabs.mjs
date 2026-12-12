import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const idPattern = /^[a-z0-9][a-z0-9-]{0,31}$/;
const idsFrom = values => Array.isArray(values) ? [...new Set(values.filter(id => typeof id === 'string' && idPattern.test(id)))] : [];

export function loadSwarmTabs(file) {
  let value;
  try { value = JSON.parse(readFileSync(file, 'utf8')); }
  catch (err) { if (err.code !== 'ENOENT') throw err; }
  return {
    hidden: idsFrom(value?.hidden),
    order: idsFrom(value?.order),
    revision: Number.isSafeInteger(value?.revision) && value.revision >= 0 ? value.revision : 0,
    auto: stamps(value?.auto),
    kept: stamps(value?.kept),
  };
}

// { id: ISO time } maps: `auto` = tabs Starling archived itself (and when), `kept` = tabs the rider restored.
function stamps(value) {
  const out = {};
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [id, at] of Object.entries(value)) if (idPattern.test(id) && Number.isFinite(Date.parse(at))) out[id] = at;
  }
  return out;
}

function save(file, next) {
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(next) + '\n', { mode: 0o600 });
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
  return next;
}

export const AUTO_ARCHIVE_ENDED_MS = 60 * 60 * 1000;
export const AUTO_ARCHIVE_IDLE_MS = 12 * 60 * 60 * 1000;

// The same signal drives the directory, terminal and idle-tab policy. Review queues and
// help requests handled by the birds are ordinary work. A quiet goal is never proof of success.
export function swarmOverview(sw) {
  const stage = sw.stage;
  if (sw.ended || stage?.lifecycle?.state === 'ended') {
    return { state: stage?.endSummary?.finished === true ? 'finished' : 'ended', attention: false };
  }
  const quiet = stage?.quiet?.state;
  if (quiet === 'waiting' || quiet === 'lead') return { state: quiet, attention: true };
  if (stage?.stalls?.length) return { state: 'stalled', attention: true };
  if (stage?.lifecycle?.awaitingIntegration) return { state: 'integration', attention: true };
  if (sw.hasAttention) return { state: 'attention', attention: true };
  if (Number(sw.activeCount) > 0) return { state: 'working', attention: false };
  return { state: quiet === 'finished' ? 'quiet' : 'idle', attention: false };
}

// A board can switch instantly between open tabs. Only a deliberate deep link needs the
// full contents of a hidden room. The CLI already has its selected room at the top level.
export function snapshotView(payload, view, preview = '') {
  if (!['board', 'status'].includes(view) || !payload.swarms?.length) return payload;
  const hidden = new Set(payload.swarmTabs?.hidden);
  const swarms = payload.swarms.map(sw => {
    const overview = swarmOverview(sw);
    if (view === 'board' && (!hidden.has(sw.id) || sw.id === preview)) return { ...sw, overview };
    const { stage = {}, goal = {} } = sw;
    const entry = {
      id: sw.id, label: sw.label, agentCount: sw.model?.agents?.length || 0,
      activeCount: sw.activeCount, subagentCount: sw.subagentCount, hasAttention: sw.hasAttention,
      lead: sw.lead, overview, ended: sw.ended, homeUntouched: sw.homeUntouched,
      goal: { headline: goal.headline, startedAt: goal.startedAt },
      stage: { summary: stage.summary, lifecycle: stage.lifecycle, lastBeatAt: stage.lastBeatAt },
    };
    if (view === 'status') {
      entry.ams = sw.ams ?? stage.ams ?? sw.model?.ams ?? null;
    } else {
      entry.compact = true;
      entry.goal.full = goal.full;
      entry.stage.endSummary = stage.endSummary && {
        finished: stage.endSummary.finished, deliverable: { path: stage.endSummary.deliverable?.path },
        parts: { conclusion: stage.endSummary.parts?.conclusion },
      };
    }
    return entry;
  });
  if (view === 'status') return { ...payload, swarms };
  const { model, stage, goal, lead, ams, ...shared } = payload;
  return { ...shared, swarms };
}

/**
 * Arc-style tidying: archive a tab an hour after its swarm ended, or after 12 h with no beat and no active
 * bird. A tab Starling archived comes back when its swarm is active again; a tab the rider closed is
 * never reopened, and one the rider restored gets a fresh idle period. At least one tab stays open.
 * `swarms` are snapshot swarms. Returns the new state, or null when nothing changed.
 */
export function autoArchiveSwarmTabs(file, swarms, now = Date.now()) {
  const state = loadSwarmTabs(file);
  const hidden = new Set(state.hidden);
  const auto = { ...state.auto };
  const kept = state.kept;
  const ms = value => { const t = Date.parse(value); return Number.isFinite(t) ? t : 0; };
  const ended = sw => sw.ended || sw.stage?.lifecycle?.state === 'ended';
  const lastActive = sw => Math.max(ms(sw.stage?.lastBeatAt), ms(sw.goal?.startedAt), ms(kept[sw.id]));
  let changed = false;
  for (const sw of swarms) {
    if (!idPattern.test(sw.id || '') || !Object.hasOwn(auto, sw.id) || !hidden.has(sw.id) || ended(sw)) continue;
    if (lastActive(sw) > ms(auto[sw.id]) || Number(sw.activeCount) > 0 || swarmOverview(sw).attention) {
      hidden.delete(sw.id);
      delete auto[sw.id];
      changed = true;
    }
  }
  const open = swarms.filter(sw => idPattern.test(sw.id || '') && !hidden.has(sw.id));
  const stale = open.filter(sw => (ended(sw)
    ? now - Math.max(ms(sw.stage?.lifecycle?.endedAt), ms(kept[sw.id])) >= AUTO_ARCHIVE_ENDED_MS
    : !(Number(sw.activeCount) > 0) && !swarmOverview(sw).attention && now - lastActive(sw) >= AUTO_ARCHIVE_IDLE_MS));
  if (stale.length && stale.length === open.length) {
    stale.splice(stale.indexOf(stale.reduce((best, sw) => (lastActive(sw) > lastActive(best) ? sw : best))), 1);
  }
  for (const sw of stale) {
    hidden.add(sw.id);
    auto[sw.id] = new Date(now).toISOString();
    changed = true;
  }
  if (!changed) return null;
  return save(file, { hidden: [...hidden], order: state.order, revision: state.revision + 1, auto, kept });
}

export function updateSwarmTabs(file, { action, id, direction }, knownIds) {
  if (!['hide', 'show', 'move'].includes(action) || typeof id !== 'string' || !idPattern.test(id)) {
    throw new Error('Invalid swarm tab action');
  }
  const state = loadSwarmTabs(file);
  const hidden = new Set(state.hidden);
  const known = new Set(knownIds);
  if (!known.has(id) && !(action === 'show' && hidden.has(id))) throw new Error(`Unknown swarm id: ${id}`);

  let order = state.order;
  if (action === 'move') {
    if (!['earlier', 'later'].includes(direction) || hidden.has(id)) throw new Error('Supply an open tab and move direction');
    const complete = [...new Set([...state.order, ...knownIds])];
    const open = complete.filter(item => known.has(item) && !hidden.has(item));
    const next = open[open.indexOf(id) + (direction === 'earlier' ? -1 : 1)];
    if (!next) return state;
    order = complete.map(item => item === id ? next : item === next ? id : item);
  } else if (action === 'hide') {
    if (hidden.has(id)) return state;
    hidden.add(id);
  } else if (!hidden.delete(id)) {
    return state;
  }

  // A rider's hide is theirs to undo; a rider's restore starts a fresh idle period before tidying again.
  const auto = { ...state.auto };
  const kept = { ...state.kept };
  if (action === 'hide') delete auto[id];
  if (action === 'show') { delete auto[id]; kept[id] = new Date().toISOString(); }
  return save(file, { hidden: [...hidden], order, revision: state.revision + 1, auto, kept });
}
