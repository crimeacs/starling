// R14 (founder, 2026-12-06 22:13Z: "why are we assigning tasks to bird without credits"). Capacity is a fact about
// a harness account on this machine, not about one bird. A Codex bird was spawned and given work 26 seconds before
// its first turn failed on a usage limit that other Codex birds on this machine had hit hours earlier: Starling
// knew it per bird (each bird's own transcript, bridge/swarm-capacity.mjs) and nowhere else.
//
// This file keeps what those same readers found, per harness account, in runtime/harness-capacity.json, so that
// a bird with no evidence of its own, the CLI and the next bridge start can all see it. It detects nothing itself.
//
//   { version: 1, accounts: { "<key>": { harness, account?, state: "exhausted", resetsAt|null, source,
//       observedAt, readAt, bird, swarm } | { harness, clearedAt, clearedBy } } }
//
// Key: "codex", "antigravity", "claude:<account hash>" (Claude limits are per login; a Claude bird whose login is
// not known is never spread to others). A record holds until its reset time, or, when the error gave none,
// for UNKNOWN_RESET_MS after it was seen. It is cleared earlier by a turn on that account that ended without the
// error after it. A cleared key remembers when, so the evidence it was made from cannot bring it back.
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const UNKNOWN_RESET_MS = 60 * 60 * 1000;
export const HARNESS_NAMES = { codex: 'Codex', claude: 'Claude Code', antigravity: 'Antigravity' };
export const HARNESS_CAPACITY_FILE = 'harness-capacity.json';

const ms = value => { const t = Date.parse(value); return Number.isFinite(t) ? t : NaN; };
const iso = t => new Date(t).toISOString();

/** The key a bird's capacity is kept under, or null when it must not be shared (a Claude bird of an unknown login). */
export function harnessKey(harness, account = null) {
  if (harness === 'codex' || harness === 'antigravity') return harness;
  if (harness === 'claude') return typeof account === 'string' && /^[0-9a-f]{64}$/.test(account) ? `claude:${account}` : null;
  return null;
}

/** When a record stops holding: its reset time, or the stated default after it was seen when the error gave none. */
export function groundedUntil(record) {
  if (!record || record.state !== 'exhausted') return null;
  if (Number.isFinite(ms(record.resetsAt))) return iso(ms(record.resetsAt));
  return Number.isFinite(ms(record.observedAt)) ? iso(ms(record.observedAt) + UNKNOWN_RESET_MS) : null;
}

export const holds = (record, now = Date.now()) => Number.isFinite(ms(groundedUntil(record))) && ms(groundedUntil(record)) > now;

function load(file) {
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    return data && typeof data.accounts === 'object' && data.accounts && !Array.isArray(data.accounts) ? data.accounts : {};
  } catch { return {}; }
}

/** The records that hold now, by key. Read-only: for the CLI and for anything outside the bridge. */
export function readHarnessCapacity(runtimeDir, now = Date.now()) {
  const out = {};
  for (const [key, record] of Object.entries(load(join(runtimeDir, HARNESS_CAPACITY_FILE)))) {
    if (holds(record, now)) out[key] = record;
  }
  return out;
}

/** The record that grounds a harness now. For Claude: the given login's, or the only login on record when none is given. */
export function groundedHarness(runtimeDir, harness, { account = null, now = Date.now() } = {}) {
  const records = readHarnessCapacity(runtimeDir, now);
  if (harness !== 'claude') return records[harness] || null;
  const key = harnessKey('claude', account);
  if (key) return records[key] || null;
  const all = Object.entries(load(join(runtimeDir, HARNESS_CAPACITY_FILE))).filter(([name]) => name.startsWith('claude:'));
  return all.length === 1 && holds(all[0][1], now) ? all[0][1] : null;
}

/** The bridge's copy: cached by the file's mtime and size, written whole through a temporary file. */
export function createHarnessCapacityStore(runtimeDir) {
  const file = join(runtimeDir, HARNESS_CAPACITY_FILE);
  let cache = null;
  const read = () => {
    let stamp = null;
    try { const stat = statSync(file); stamp = `${stat.mtimeMs}:${stat.size}`; } catch { stamp = 'none'; }
    if (!cache || cache.stamp !== stamp) cache = { stamp, accounts: stamp === 'none' ? {} : load(file) };
    return cache.accounts;
  };
  const write = accounts => {
    try {
      mkdirSync(runtimeDir, { recursive: true });
      const temporary = `${file}.${process.pid}.tmp`;
      writeFileSync(temporary, `${JSON.stringify({ version: 1, accounts }, null, 2)}\n`);
      renameSync(temporary, file);
      cache = null;
    } catch (err) {
      // The fact still holds for this bridge; only the CLI and the next start miss it.
      cache = { stamp: cache?.stamp ?? 'none', accounts };
      console.error('[starling-capacity] could not write harness capacity:', err.message);
    }
  };
  return {
    /** The record that holds for this key now, or null. */
    get(key, now = Date.now()) {
      const record = key ? read()[key] : null;
      return holds(record, now) ? record : null;
    },
    all(now = Date.now()) { return Object.fromEntries(Object.entries(read()).filter(([, record]) => holds(record, now))); },
    /**
     * A reader found a bird of this account out of capacity. Kept when it is news: no record holds, or this was
     * seen later than the one on record, or it brings the reset time the record lacks. Evidence no later than the
     * last clean turn is the evidence that turn already answered. Returns whether the file changed.
     */
    observe(key, { harness, account = null, resetsAt = null, source = null, observedAt = null, bird = null, swarm = null }, now = Date.now()) {
      if (!key) return false;
      const accounts = read();
      const prior = accounts[key];
      const seen = Number.isFinite(ms(observedAt)) ? ms(observedAt) : null;
      if (prior?.clearedAt && (seen === null || seen <= ms(prior.clearedAt))) return false;
      const reset = Number.isFinite(ms(resetsAt)) ? iso(ms(resetsAt)) : null;
      if (reset && ms(reset) <= now) return false;
      if (holds(prior, now)) {
        const newer = seen !== null && seen > ms(prior.observedAt);
        const bringsReset = reset && !prior.resetsAt;
        if (!newer && !bringsReset) return false;
      } else if (seen !== null && !reset && seen + UNKNOWN_RESET_MS <= now) {
        return false; // an old error with no reset time: its hour is over
      }
      // A later refusal that names no reset time does not take away the one already known.
      const record = { harness, ...(account ? { account } : {}), state: 'exhausted', resetsAt: reset || (holds(prior, now) ? prior.resetsAt : null) || null,
        source: source || `${HARNESS_NAMES[harness] || harness} limit`,
        observedAt: iso(seen ?? now), readAt: iso(now), bird, swarm };
      write({ ...accounts, [key]: record });
      return true;
    },
    /** A turn on this account ended without the error at `at`: a record seen before that no longer holds. */
    succeeded(key, { at, bird = null, harness = null } = {}) {
      const when = ms(at);
      if (!key || !Number.isFinite(when)) return false;
      const accounts = read();
      const prior = accounts[key];
      if (!prior || prior.state !== 'exhausted' || !(when > ms(prior.observedAt))) return false;
      write({ ...accounts, [key]: { harness: prior.harness || harness, ...(prior.account ? { account: prior.account } : {}), clearedAt: iso(when), clearedBy: bird } });
      return true;
    },
  };
}

const clockOf = (value, now) => {
  const t = ms(value);
  if (!Number.isFinite(t)) return '';
  const date = new Date(t);
  const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  // Within a day the clock is enough; further out the weekday says which.
  return t - now < 20 * 60 * 60 * 1000 ? time : `${date.toLocaleDateString('en-US', { weekday: 'short' })} ${time}`;
};

/** "until Thu 3:28 AM", or for an error that gave no reset time "(reset time unknown; held until 4:12 PM)". */
export function untilText(record, now = Date.now()) {
  return record.resetsAt ? `until ${clockOf(record.resetsAt, now)}` : `(reset time unknown; held until ${clockOf(groundedUntil(record), now)})`;
}

/** One line for status, models and doctor. */
export function describeGrounded(record, now = Date.now()) {
  const name = HARNESS_NAMES[record.harness] || record.harness;
  const seen = record.bird ? `, seen on @${record.bird}${record.swarm ? ` in swarm ${record.swarm}` : ''}` : '';
  return `${name} is out of capacity ${untilText(record, now)} (${record.source}${seen})`;
}

/** The one line a refused spawn, up or dispatch prints. `others` are harness ids that are not grounded. */
export function refusal(record, { now = Date.now(), others = [], instead = '' } = {}) {
  const name = HARNESS_NAMES[record.harness] || record.harness;
  const alternative = instead || (others.length ? `spawn ${others.join(' or ')}` : 'wait for the reset');
  return `${name} is out of capacity ${untilText(record, now)}; ${alternative}, or --force`;
}

/** The capacity a bird with no later evidence of its own gets from its account's record. */
export function borrowedCapacity(record) {
  return {
    state: 'exhausted', weeklyRemainingPct: null, resetsAt: record.resetsAt || null, observedAt: record.observedAt,
    source: record.bird ? `${record.source} on @${record.bird}` : record.source,
    account: true, ...(record.resetsAt ? {} : { resetUnknown: true, heldUntil: groundedUntil(record) }),
  };
}

const HARNESSES = ['claude', 'codex', 'antigravity'];
const liveStates = new Set(['active', 'listening', 'launching', 'blocked']);
const bare = handle => String(handle || '').replace(/^@/, '').toLowerCase();

/** The login a Claude session's own status-line record names (runtime/claude-limits/<session>.json); null when
 * it is not known, false for an API-key session. */
export function claudeAccountOfSession(runtimeDir, sessionId) {
  if (!/^[\w-]{1,128}$/.test(String(sessionId || ''))) return null;
  try {
    const record = JSON.parse(readFileSync(join(runtimeDir, 'claude-limits', `${sessionId}.json`), 'utf8'));
    // A response with no limit windows is an API-key session: no subscription limit applies to it (false).
    if (record && !record.seven_day && !record.five_hour && !record.spend_limit) return false;
    return typeof record?.account === 'string' && /^[0-9a-f]{64}$/.test(record.account) ? record.account : null;
  } catch { return null; }
}

/**
 * The one line that refuses `./starling spawn <harness>` and `./starling up --<harness> N`, or null when the
 * harness may be started. `account` is the caller's Claude login, where it is known.
 */
export function spawnRefusal(runtimeDir, harness, { account = null, now = Date.now() } = {}) {
  const record = groundedHarness(runtimeDir, harness, { account: harness === 'claude' ? account : null, now });
  if (!record) return null;
  const others = HARNESSES.filter(other => other !== harness
    && !groundedHarness(runtimeDir, other, { account: other === 'claude' ? account : null, now }));
  return refusal(record, { now, others });
}

/**
 * The one line that refuses `./starling dispatch @bird` when the bird's harness account is out of capacity, with
 * the birds of its swarm that are free on other harnesses, or null. `roster` is hcom's list; `nativeSessions` the
 * Antigravity bindings by handle. A bird that is not on the roster is not refused: nothing is known about it.
 */
export function dispatchRefusal(runtimeDir, targets, { roster = [], nativeSessions = {}, now = Date.now() } = {}) {
  const rows = roster.filter(row => row && liveStates.has(row.status));
  // The record that grounds a bird on the roster, or null.
  const groundedBy = bird => {
    const account = bird.tool === 'claude' ? claudeAccountOfSession(runtimeDir, bird.session_id) : null;
    return account === false ? null : groundedHarness(runtimeDir, bird.tool, { account, now });
  };
  for (const target of targets.map(bare)) {
    const row = rows.find(candidate => bare(candidate.name) === target || bare(candidate.base_name) === target);
    const native = !row && nativeSessions[target]?.conversationId ? nativeSessions[target] : null;
    const harness = row ? row.tool : native ? 'antigravity' : null;
    if (!HARNESSES.includes(harness)) continue;
    // A Claude bird whose login is not on record is refused only when this machine has shown one login.
    const record = row ? groundedBy(row) : groundedHarness(runtimeDir, harness, { now });
    if (!record) continue;
    const swarm = row ? row.tag || null : native.swarm || null;
    const free = rows.filter(candidate => candidate !== row && (candidate.tag || null) === swarm && candidate.status === 'listening'
      && HARNESSES.includes(candidate.tool) && candidate.tool !== harness && !groundedBy(candidate))
      .map(candidate => `@${candidate.base_name || candidate.name} (${HARNESS_NAMES[candidate.tool]})`);
    const others = HARNESSES.filter(other => other !== harness && !groundedHarness(runtimeDir, other, { now }));
    const instead = free.length ? `@${target} cannot take work; free on other harnesses: ${free.join(', ')}`
      : `@${target} cannot take work and no bird on another harness is free${others.length ? `: spawn ${others.join(' or ')}` : ''}`;
    return refusal(record, { now, instead });
  }
  return null;
}

/** One line per harness account that is out of capacity now, for status, models and doctor. Empty when none is. */
export function groundedLines(runtimeDir, now = Date.now()) {
  return Object.values(readHarnessCapacity(runtimeDir, now)).sort((a, b) => String(a.harness).localeCompare(String(b.harness)))
    .map(record => describeGrounded(record, now));
}
