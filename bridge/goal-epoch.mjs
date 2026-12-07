/**
 * Goal Epoch scoping (`bridge/goal-epoch.mjs`):
 * Ensures that starting a new goal resets the goal elapsed timer to the new goal's start,
 * scopes task/help-request/board projection to the current goal epoch, and retires dormant
 * pre-goal subagent chicks and unlisted historical ad-hoc ghosts from the live stage wire
 * without fabricating `[]` when `children === null` or mutating Inspector full-history telemetry.
 */

const SUBAGENT_IDLE_STAGE_TTL_MS = 6 * 60 * 1000; // 6m max idle perch on stage wire so finished one-shot chicks step off promptly
const inProcessEpochs = new WeakSet();
const stampInProcess = ep => {
  if (ep && typeof ep === 'object') inProcessEpochs.add(ep);
  return ep;
};

export function parseUtcMs(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw > 1e12 ? raw : raw * 1000;
  if (typeof raw !== 'string') return NaN;
  const s = raw.trim();
  if (!s) return NaN;
  const norm = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(s) ? `${s.replace(' ', 'T')}Z` : s;
  return Date.parse(norm);
}

export function normalizeGoalKey(rawGoal = '') {
  const clean = String(rawGoal || '').trim();
  if (!clean) return '';
  const firstLine = clean.split(/\r?\n/)[0].trim().replace(/^[-*#>\s]+/, '').replace(/\s+/g, ' ').toLowerCase();
  return firstLine;
}

function extractBriefWorkThreads(roomBrief) {
  const out = new Set();
  const rows = Array.isArray(roomBrief?.work) ? roomBrief.work : [];
  for (const row of rows) {
    const text = `${row?.task || ''} ${row?.state || ''}`;
    for (const m of text.matchAll(/#([a-z0-9][a-z0-9_-]*)/gi)) {
      out.add(m[1].toLowerCase());
    }
  }
  return out;
}

// Item 16: a swarm's own threads ("queue-truth", "queue-contract" for swarm `queue`) begin when
// its goal begins. Shared birds bring older history into a new swarm's partition, so "the
// earliest event" can predate the goal by hours (queue: 21:15Z for a room made at 03:20Z).
// The default swarm has no thread namespace of its own.
function ownedThreadAnchor(events, swarmId) {
  const id = String(swarmId || '').toLowerCase();
  if (!id || id === 'starling' || !Array.isArray(events)) return null;
  for (const ev of events) {
    if (ev?.type !== 'message') continue;
    const th = String(ev?.data?.thread || '').trim().replace(/^#/, '').toLowerCase();
    if (th !== id && !th.startsWith(id + '-')) continue;
    const ms = parseUtcMs(ev?.ts ?? ev?.timestamp);
    if (Number.isFinite(ms)) return { ms, id: Number(ev?.id) || 0 };
  }
  return null;
}

/**
 * Resolve or advance the Goal Epoch `{ goalKey, startedAt, startCursor }` for `swarmId`.
 * - Same `goalKey`: preserves `{ startedAt, startCursor }`.
 * - Changed `goalKey` (a new goal started!): starts a new epoch at `nowIso` and `maxEventId + 1`
 *   (unless events matching `roomBrief.work` threads already exist after the previous cursor).
 * - First boot (no stored epoch for `swarmId`): seeds from the earliest event matching
 *   `roomBrief.work` `#thread` tags, falling back to the earliest event timestamp.
 */
export function resolveGoalEpoch({
  epochs = {},
  swarmId = 'starling',
  rawGoal = '',
  events = [],
  roomBrief = null,
  fallbackStartedAt = null,
  gen = undefined,
  cursor = undefined,
  createdAt = null,
  nowIso = new Date().toISOString(),
} = {}) {
  const goalKey = normalizeGoalKey(rawGoal);
  const existing = epochs && typeof epochs === 'object' ? epochs[swarmId] : null;
  const fbMs = parseUtcMs(fallbackStartedAt);
  const normFallback = Number.isFinite(fbMs) ? new Date(fbMs).toISOString() : null;
  const normGen = Number.isInteger(gen) ? gen : undefined;
  if (!goalKey) {
    return {
      epoch: stampInProcess(existing || { goalKey: '', startedAt: normFallback, startCursor: 0, ...(normGen !== undefined ? { gen: normGen } : {}) }),
      changed: false,
    };
  }

  const latestAnchor = Array.isArray(events) && events.length
    ? (() => {
        const last = events[events.length - 1];
        return Number.isInteger(last?.id) && last.id > 0
          ? { id: last.id, ts: last.ts ?? last.timestamp ?? null, thread: last.data?.thread ?? null }
          : null;
      })()
    : null;

  if (existing && existing.goalKey === goalKey && existing.startedAt) {
    const exMs = parseUtcMs(existing.startedAt);
    const normStartedAt = Number.isFinite(exMs) ? new Date(exMs).toISOString() : (normFallback || nowIso);
    // Distinguish a genuine `db_reset` from an idle gap, sliding-window eviction, or bridge restart:
    // - Within a running process (`inProcessEpochs.has(existing)`), every `db_reset` increments `gen`
    //   (`normGen > existing.gen`), whereas sliding-window status eviction never changes `gen`.
    // - Across a cold restart or legacy disk store (`!inProcessEpochs.has(existing)`), an offline/legacy
    //   reset requires at least one reset marker (`normGen !== 0`) and either event IDs dropping below
    //   `startCursor - 1` or the anchor event at `existing.anchor.id` belonging to a new generation.
    const localMaxId = events.length ? (events[events.length - 1]?.id ?? 0) : 0;
    const maxId = Number.isInteger(cursor) && cursor > localMaxId ? cursor : localMaxId;
    const trustedSameProcessGen = inProcessEpochs.has(existing) && normGen !== undefined && Number.isInteger(existing.gen);
    const matchingAnchorEv =
      !trustedSameProcessGen && normGen !== 0 && existing.anchor?.id && Array.isArray(events)
        ? events.find(e => e?.id === existing.anchor.id)
        : null;
    const anchorChangedOnReset = Boolean(
      matchingAnchorEv &&
        ((matchingAnchorEv.ts ?? matchingAnchorEv.timestamp ?? null) !== (existing.anchor.ts ?? null) ||
          (matchingAnchorEv.data?.thread ?? null) !== (existing.anchor.thread ?? null)),
    );
    const idDroppedOnReset =
      !trustedSameProcessGen &&
      normGen !== 0 &&
      existing.startCursor > 1 &&
      maxId < existing.startCursor - 1;
    const genRoseOnReset = normGen !== undefined && Number.isInteger(existing.gen) && normGen > existing.gen;
    if (genRoseOnReset || idDroppedOnReset || anchorChangedOnReset) {
      const resetEpoch = {
        goalKey,
        startedAt: normStartedAt,
        startCursor: 0,
        ...((existing.replacedGoal || existing.startCursor > 0) ? { replacedGoal: true } : {}),
        ...(normGen !== undefined ? { gen: normGen } : {}),
        ...(latestAnchor ? { anchor: latestAnchor } : {}),
      };
      return { epoch: stampInProcess(resetEpoch), changed: true };
    }
    const anchorNeedsUpdate = Boolean(
      latestAnchor &&
        (!existing.anchor ||
          existing.anchor.id !== latestAnchor.id ||
          existing.anchor.ts !== latestAnchor.ts ||
          existing.anchor.thread !== latestAnchor.thread),
    );
    // One-time repair of a first-boot seed taken from the earliest event (no `seed` recorded):
    // when the swarm's own threads start later, the goal started there. Never moves a replaced
    // goal, a reset, or a seed already reviewed; never moves the start earlier.
    if (!existing.seed && !existing.replacedGoal && !(existing.startCursor > 0)) {
      const owned = ownedThreadAnchor(events, swarmId);
      const exMsNow = parseUtcMs(normStartedAt);
      // Only when the window reaches back to the stored start: otherwise the swarm's first own
      // message may have been evicted, and the one in view is not the first.
      const oldestMs = events.reduce((min, ev) => {
        const ms = parseUtcMs(ev?.ts ?? ev?.timestamp);
        return Number.isFinite(ms) && ms < min ? ms : min;
      }, Infinity);
      const repaired = owned && Number.isFinite(exMsNow) && owned.ms > exMsNow && oldestMs <= exMsNow;
      return {
        epoch: stampInProcess({
          ...existing,
          startedAt: repaired ? new Date(owned.ms).toISOString() : normStartedAt,
          seed: repaired ? 'owned-thread' : 'kept',
          ...(normGen !== undefined ? { gen: normGen } : {}),
          ...(latestAnchor ? { anchor: latestAnchor } : {}),
        }),
        changed: true,
      };
    }
    const needsSync =
      normStartedAt !== existing.startedAt ||
      (normGen !== undefined && existing.gen !== normGen) ||
      anchorNeedsUpdate;
    if (needsSync) {
      return {
        epoch: stampInProcess({
          ...existing,
          startedAt: normStartedAt,
          ...(normGen !== undefined ? { gen: normGen } : {}),
          ...(latestAnchor ? { anchor: latestAnchor } : {}),
        }),
        changed: true,
      };
    }
    return { epoch: stampInProcess(existing), changed: false };
  }

  const workThreads = extractBriefWorkThreads(roomBrief);

  // Brand-new goal replacing a previously recorded goal: start fresh right after the last pre-goal event!
  if (existing && existing.goalKey && existing.goalKey !== goalKey) {
    const localLastId = events.length ? (events[events.length - 1]?.id ?? 0) : 0;
    const lastId = Number.isInteger(cursor) && cursor > localLastId ? cursor : localLastId;
    const freshEpoch = {
      goalKey,
      startedAt: nowIso,
      startCursor: lastId > 0 ? lastId + 1 : 0,
      replacedGoal: true,
      ...(normGen !== undefined ? { gen: normGen } : {}),
      ...(latestAnchor ? { anchor: latestAnchor } : {}),
    };
    return { epoch: stampInProcess(freshEpoch), changed: true };
  }

  // A swarm registered with a creation time (`./starling up --swarm`) starts at its creation: the
  // lead's earlier journal (other swarms' threads and cards) is not this goal's history.
  const createdMs = parseUtcMs(createdAt);
  if (Number.isFinite(createdMs) && Array.isArray(events)) {
    const first = events.find(ev => parseUtcMs(ev?.ts ?? ev?.timestamp) >= createdMs);
    const localLastId = events.length ? (events[events.length - 1]?.id ?? 0) : 0;
    const lastId = Number.isInteger(cursor) && cursor > localLastId ? cursor : localLastId;
    return {
      epoch: stampInProcess({
        goalKey,
        startedAt: new Date(createdMs).toISOString(),
        startCursor: first && Number.isInteger(first.id) ? first.id : lastId + 1,
        seed: 'created',
        ...(normGen !== undefined ? { gen: normGen } : {}),
      }),
      changed: true,
    };
  }

  // Initial seed for an already-running goal: anchor to the earliest event on this goal's declared #threads.
  if (workThreads.size > 0 && Array.isArray(events)) {
    for (const ev of events) {
      const th = String(ev?.data?.thread || '').trim().replace(/^#/, '').toLowerCase();
      if (th && workThreads.has(th)) {
        const ms = parseUtcMs(ev?.ts ?? ev?.timestamp);
        return {
          epoch: stampInProcess({
            goalKey,
            startedAt: Number.isFinite(ms) ? new Date(ms).toISOString() : (normFallback || nowIso),
            startCursor: Math.max(0, Number(ev?.id) || 0),
            ...(normGen !== undefined ? { gen: normGen } : {}),
          }),
          changed: true,
        };
      }
    }
  }

  const owned = ownedThreadAnchor(events, swarmId);
  if (owned) {
    return {
      epoch: stampInProcess({
        goalKey,
        startedAt: new Date(owned.ms).toISOString(),
        startCursor: 0,
        seed: 'owned-thread',
        ...(normGen !== undefined ? { gen: normGen } : {}),
      }),
      changed: true,
    };
  }

  let earliestIso = normFallback;
  if (!earliestIso && Array.isArray(events)) {
    for (const ev of events) {
      const ms = parseUtcMs(ev?.ts ?? ev?.timestamp);
      if (Number.isFinite(ms)) {
        earliestIso = new Date(ms).toISOString();
        break;
      }
    }
  }
  return {
    epoch: stampInProcess({
      goalKey,
      startedAt: earliestIso || nowIso,
      startCursor: 0,
      ...(normGen !== undefined ? { gen: normGen } : {}),
    }),
    changed: true,
  };
}

/**
 * Filter dormant pre-goal subagent chicks and unlisted historical ad-hoc outer ghosts
 * from `stageAgents` (the live visual wire), keeping `children: null` untouched when unknown.
 */
export function filterStageAgentsForEpoch(stageAgents, {
  epoch = null,
  roomBrief = null,
  board = [],
  epochEvents = [],
  rawNameById = new Map(),
  nowMs = Date.now(),
} = {}) {
  if (!Array.isArray(stageAgents)) return [];
  const epochStartMs = parseUtcMs(epoch?.startedAt);
  const declaredParticipants = new Set(
    (Array.isArray(roomBrief?.participants) ? roomBrief.participants : [])
      .map(p => String(p?.agent || '').trim().replace(/^@/, '').toLowerCase())
      .filter(Boolean),
  );
  const boardAgentIds = new Set();
  for (const c of Array.isArray(board) ? board : []) {
    if (!c || c.lane === 'cancelled') continue;
    if (c.ownerId) boardAgentIds.add(c.ownerId);
    if (c.reviewerId) boardAgentIds.add(c.reviewerId);
    if (c.awaitingId) boardAgentIds.add(c.awaitingId);
  }
  const activeEpochHandles = new Set();
  for (const ev of Array.isArray(epochEvents) ? epochEvents : []) {
    if (ev?.type !== 'message') continue;
    const from = String(ev?.data?.from || ev?.instance || '').trim().replace(/^@/, '').toLowerCase();
    if (from) activeEpochHandles.add(from);
    for (const to of Array.isArray(ev?.data?.delivered_to) ? ev.data.delivered_to : []) {
      const h = String(to || '').trim().replace(/^@/, '').toLowerCase();
      if (h) activeEpochHandles.add(h);
    }
  }

  let filteredOuter = stageAgents;
  if (declaredParticipants.size > 0) {
    filteredOuter = stageAgents.filter(a => {
      if (a.isLead) return true;
      if (a.state === 'active' || a.state === 'launching' || a.state === 'blocked') return true;
      // R14 item 6: a bird whose launch failed never spoke and may be on no list. It stays, so that it is shown
      // as failed and the lead hears of it; a launch that failed before this goal began is not this goal's.
      if (a.rawState === 'launch_failed' && !(Number.isFinite(epochStartMs) && Number.isFinite(a.incarnation) && a.incarnation * 1000 < epochStartMs)) return true;
      if (Array.isArray(a.children) && a.children.some(c => c && (c.state === 'active' || c.state === 'launching'))) return true;
      if (boardAgentIds.has(a.id)) return true;
      const raw = (rawNameById.get(a.id) || String(a.id || '').split('/').pop() || '').toLowerCase();
      if (raw && (declaredParticipants.has(raw) || activeEpochHandles.has(raw))) return true;
      return false;
    });
  }

  return filteredOuter.map(a => {
    if (!Array.isArray(a.children)) return a; // preserve `children: null` when unknown!
    const parentRunning = a.state === 'active' || a.state === 'launching';
    const liveKids = a.children.filter(c => {
      if (!c || c.state === 'disconnected') return false;
      if (c.state === 'active' || c.state === 'launching') return true;
      const lastMs = parseUtcMs(c.lastActiveAt);
      if (Number.isFinite(lastMs)) {
        if (Number.isFinite(epochStartMs) && lastMs < epochStartMs) return false;
        return nowMs - lastMs <= SUBAGENT_IDLE_STAGE_TTL_MS;
      }
      return parentRunning;
    });
    return liveKids.length === a.children.length ? a : { ...a, children: liveKids };
  });
}
