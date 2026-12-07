// Item 16 (founder, 2026-12-04): "its impossible that this goal was working for 11 hours ...
// good idea to keep track of sessions time". A goal's clock is the time its birds actually
// worked, not the wall time since the goal was set.
//
// hcom writes a `status` event every time a bird changes state and on every tool call while it
// works ({status: 'active', context: 'tool:Bash'}). Each `active` event counts from its own time
// until that bird's next status event, capped at IDLE_CAP_MS: a bird that went silent while
// "active" (crashed, or its harness stopped reporting) stops counting after the cap instead of
// running the clock forever. The union across birds is the goal's working time: two birds working
// at once count once.

export const IDLE_CAP_MS = 10 * 60 * 1000;

// A delivery can start a Working period. Further deliveries during that period do not
// move its start, and lastActiveAt still requires activity from the bird itself.
export function noteWorkingStatus(starts, event) {
  if (!['active', 'launching'].includes(event.data?.status)) {
    starts.delete(event.instance);
  } else if (!starts.has(event.instance)) {
    const at = event.ms ?? parseMs(event.ts || event.timestamp);
    if (Number.isFinite(at)) starts.set(event.instance, at);
  }
}

// The bridge's journal window evicts old status events, so a finished goal's clock would read
// 0. The hcom database keeps every status event (about 8k a day here); this history loads
// them once and then only the new rows, and starts over when hcom resets its database.
export function createStatusHistory(dbPath, { DatabaseSync = null } = {}) {
  // Rows are indexed by instance and carry their parsed time, so a snapshot build only walks
  // its own birds' rows (measured: 21 ms -> well under 1 ms for 7 swarms).
  let byInstance = new Map();
  const workingStarts = new Map();
  let lastId = 0;
  let coverFrom = null;
  const load = async () => DatabaseSync || (await import('node:sqlite')).DatabaseSync;
  let ctor = DatabaseSync;
  const ready = ctor ? Promise.resolve() : load().then(c => { ctor = c; }).catch(() => { ctor = null; });
  return {
    ready,
    /** Read new status rows; returns false when the database cannot be read. */
    refresh() {
      if (!ctor) return false;
      let db = null;
      try {
        db = new ctor(dbPath, { readOnly: true });
        const max = Number(db.prepare('SELECT max(id) AS m FROM events').get()?.m) || 0;
        if (max < lastId) { byInstance = new Map(); workingStarts.clear(); lastId = 0; coverFrom = null; }
        // context/detail feed the stage's step ticks (agent-steps.mjs); detail is clipped.
        const fresh = db.prepare("SELECT id, timestamp, instance, json_extract(data, '$.status') AS status, json_extract(data, '$.context') AS context, "
          + "substr(json_extract(data, '$.detail'), 1, 160) AS detail FROM events WHERE type = 'status' AND id > ? ORDER BY id")
          .all(lastId);
        for (const r of fresh) {
          const list = byInstance.get(r.instance) || [];
          const data = { status: r.status };
          if (r.context) data.context = r.context;
          if (r.detail) data.detail = r.detail;
          const event = { id: Number(r.id), type: 'status', ts: r.timestamp, ms: parseMs(r.timestamp), instance: r.instance, data };
          list.push(event);
          noteWorkingStatus(workingStarts, event);
          byInstance.set(r.instance, list);
        }
        if (fresh.length) lastId = Number(fresh.at(-1).id);
        if (!coverFrom) coverFrom = db.prepare('SELECT min(timestamp) AS t FROM events').get()?.t || null;
        return true;
      } catch {
        return false;
      } finally {
        try { db?.close(); } catch {}
      }
    },
    /** The newest status row read: unchanged means every clock is unchanged. */
    get lastId() { return lastId; },
    /** Time (ms) of this hcom instance's last status event, or NaN. */
    lastAt(instance, { skipDeliveries = false } = {}) {
      const list = byInstance.get(String(instance));
      const event = skipDeliveries ? list?.findLast(row => !/^deliver:/.test(row.data.context || '')) : list?.at(-1);
      return event?.ms ?? NaN;
    },
    /**
     * This instance's last status event: its time (ms), what it is (context) and its text (detail, the first 160
     * characters). The journal window drops status events first, so at a busy journal's size this is the only
     * record of what the bird's own last step was once a delivery has replaced it in the roster row.
     */
    last(instance, { skipDeliveries = false } = {}) {
      const list = byInstance.get(String(instance));
      const event = skipDeliveries ? list?.findLast(row => !/^deliver:/.test(row.data.context || '')) : list?.at(-1);
      return event ? { at: event.ms, context: event.data.context || '', detail: event.data.detail || '', clipped: true } : null;
    },
    workingSince(instance) { return workingStarts.get(String(instance)) ?? NaN; },
    /** Time (ms) this instance last reported working (status active), or NaN. "deliver:<peer>"
     * only says a message arrived for it: that is not work. */
    lastActiveAt(instance) {
      const list = byInstance.get(String(instance)) || [];
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].data.status === 'active' && !/^deliver:/.test(list[i].data.context || '')) return list[i].ms;
      }
      return NaN;
    },
    /** Status events of these hcom instances, plus the oldest time the database covers. */
    eventsFor(instances) {
      const events = [];
      for (const name of new Set([...instances].map(String))) events.push(...(byInstance.get(name) || []));
      return { events, coverFrom };
    },
  };
}

const parseMs = raw => {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw > 1e12 ? raw : raw * 1000;
  if (typeof raw !== 'string' || !raw.trim()) return NaN;
  const s = raw.trim();
  // hcom stamps "2026-12-05T03:22:58.123456+00:00"; a bare "2026-12-05 03:22:58" is UTC.
  return Date.parse(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(s) ? s.replace(' ', 'T') + 'Z' : s);
};

/**
 * @returns {null | { activeMs: number, activeNow: boolean, activeAsOf: string|null, activeFrom: string|null }}
 *   activeMs: worked time from startedAt up to activeAsOf (the latest status event seen).
 *   activeNow: a bird is working now; the UI adds (now - activeAsOf), at most IDLE_CAP_MS.
 *   activeFrom: set when the journal window starts after startedAt, so earlier work is not
 *   visible: the clock is a lower bound and the UI may show "≥".
 */
export function goalActiveTime(events = [], { startedAt = null, now = Date.now(), liveActive = null, windowFrom = null } = {}) {
  const startMs = parseMs(startedAt);
  if (!Number.isFinite(startMs)) return null;
  const byBird = new Map();
  let firstMs = Infinity;
  let lastMs = -Infinity;
  for (const ev of Array.isArray(events) ? events : []) {
    const ms = Number.isFinite(ev?.ms) ? ev.ms : parseMs(ev?.ts ?? ev?.timestamp);
    if (!Number.isFinite(ms) || ms > now) continue;
    // The window's oldest event of any kind tells whether earlier work fell out of it.
    if (ms < firstMs) firstMs = ms;
    if (ev?.type !== 'status' || !ev.instance) continue;
    const list = byBird.get(ev.instance) || [];
    list.push({ ms, active: ev.data?.status === 'active' });
    byBird.set(ev.instance, list);
    if (ms > lastMs) lastMs = ms;
  }
  // A caller reading the full database knows how far back it reaches.
  if (windowFrom !== null) firstMs = parseMs(windowFrom);
  if (!byBird.size) return { activeMs: 0, activeNow: false, activeAsOf: null, activeFrom: null };
  const asOf = lastMs;
  const spans = [];
  let openNow = false;
  for (const list of byBird.values()) {
    list.sort((a, b) => a.ms - b.ms);
    for (let i = 0; i < list.length; i++) {
      if (!list[i].active) continue;
      const next = i + 1 < list.length ? list[i + 1].ms : asOf;
      const end = Math.min(next, list[i].ms + IDLE_CAP_MS);
      const from = Math.max(list[i].ms, startMs);
      if (end > from) spans.push([from, end]);
      if (i === list.length - 1 && now - list[i].ms < IDLE_CAP_MS) openNow = true;
    }
  }
  spans.sort((a, b) => a[0] - b[0]);
  let activeMs = 0;
  let cur = null;
  for (const [a, b] of spans) {
    if (!cur || a > cur[1]) {
      if (cur) activeMs += cur[1] - cur[0];
      cur = [a, b];
    } else if (b > cur[1]) cur[1] = b;
  }
  if (cur) activeMs += cur[1] - cur[0];
  // The roster is the authority on "working now": a stale active status alone is not.
  const activeNow = openNow && (liveActive === null || liveActive > 0);
  return {
    activeMs: Math.round(activeMs),
    activeNow,
    activeAsOf: new Date(asOf).toISOString(),
    activeFrom: firstMs > startMs + 60000 ? new Date(firstMs).toISOString() : null,
  };
}
