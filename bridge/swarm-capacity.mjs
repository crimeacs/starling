import { closeSync, fstatSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';

const WEEK_MINUTES = 7 * 24 * 60;
const MAX_TAIL = 512 * 1024;
const UNKNOWN = Object.freeze({ state: 'unknown', weeklyRemainingPct: null, resetsAt: null, source: null });

export function codexWeeklyCapacity(limits, now = Date.now()) {
  if (!limits || (limits.limit_id && limits.limit_id !== 'codex') || limits.limit_reached_type === 'spend_limit_reached') return UNKNOWN;
  const week = [limits.primary, limits.secondary].find(window => window?.window_minutes === WEEK_MINUTES);
  const used = week?.used_percent;
  if (!Number.isFinite(used) || used < 0 || used > 100) return UNKNOWN;
  const resetMs = Number.isFinite(week.resets_at) && week.resets_at > 0 ? week.resets_at * 1000 : null;
  if (resetMs && (!Number.isFinite(new Date(resetMs).getTime()) || resetMs <= now)) return UNKNOWN;
  return {
    state: used === 100 ? 'exhausted' : 'available',
    weeklyRemainingPct: 100 - used,
    resetsAt: resetMs ? new Date(resetMs).toISOString() : null,
    source: 'Codex session rate limits',
  };
}

/**
 * Reads the end of a transcript (at most MAX_TAIL bytes), newest line first, and keeps what `scan` found,
 * cached by size, mtime and inode. When the file only grew, `scan` gets the previous result to fall back on
 * for evidence that has scrolled out of the tail. Returns null when the file cannot be read.
 */
function createTailReader(scan) {
  const cache = new Map();
  return transcriptPath => {
    if (!transcriptPath) return null;
    let fd;
    try {
      fd = openSync(transcriptPath, 'r');
      const stat = fstatSync(fd);
      if (!stat.isFile()) return null;
      const { size, mtimeMs, ino } = stat;
      const prev = cache.get(transcriptPath);
      if (prev?.size === size && prev.mtimeMs === mtimeMs && prev.ino === ino) return prev.found;
      const tailSize = Math.min(size, MAX_TAIL);
      const buf = Buffer.alloc(tailSize);
      const bytes = readSync(fd, buf, 0, tailSize, size - tailSize);
      const lines = buf.subarray(0, bytes).toString('utf8').split('\n');
      if (tailSize < size) lines.shift();
      const found = scan(lines.reverse(), prev?.ino === ino && size >= prev.size ? prev.found : null);
      if (cache.size >= 256 && !prev) cache.delete(cache.keys().next().value);
      cache.set(transcriptPath, { size, mtimeMs, ino, found });
      return found;
    } catch {
      return null;
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  };
}

const parseLine = line => {
  try { return JSON.parse(line); } catch { return null; } // the last line can be incomplete while the harness writes it
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * The reset in Codex's usage-limit error, as an ISO time, or null. Codex prints it in the machine's LOCAL
 * time zone without naming the zone ("try again at Dec 10th, 2026 3:28 AM."), and prints only the clock
 * time when the reset is later the same day ("try again at 3:28 AM."). The bridge runs on the bird's
 * machine, so the text is read as this process's local time; `at` (when the error was recorded) supplies
 * the date for the short form.
 */
export function codexRetryTime(message, at) {
  const m = /\btry again at (?:([A-Za-z]{3})[a-z]* (\d{1,2})(?:st|nd|rd|th)?,? (\d{4}),? )?(\d{1,2}):(\d{2})\s?([AP]M)\b/.exec(String(message || ''));
  if (!m) return null;
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  if (hour < 1 || hour > 12 || minute > 59) return null;
  const hour24 = (hour % 12) + (m[6] === 'PM' ? 12 : 0);
  let year, month, day;
  if (m[1]) {
    [year, month, day] = [Number(m[3]), MONTHS.indexOf(m[1].toLowerCase()), Number(m[2])];
    if (month < 0 || day < 1 || day > 31) return null;
  } else {
    const seen = new Date(at);
    if (!Number.isFinite(seen.getTime())) return null;
    [year, month, day] = [seen.getFullYear(), seen.getMonth(), seen.getDate()];
  }
  const reset = new Date(year, month, day, hour24, minute);
  return Number.isFinite(reset.getTime()) && reset.getDate() === day ? reset.toISOString() : null;
}

const CODEX_ERROR_SOURCE = 'Codex usage limit error';

/**
 * Capacity from what a Codex transcript's tail holds: the last weekly-percentage record, and how the
 * latest finished turn ended. A turn that ended on the usage limit grounds the bird until the reset the
 * error named, or until a later turn finishes without that error.
 */
function codexCapacity(found, now) {
  const weekly = codexWeeklyCapacity(found?.limits, now);
  const outcome = found?.outcome;
  if (!outcome?.limited || (outcome.resetsAt && Date.parse(outcome.resetsAt) <= now)) return weekly;
  return {
    state: 'exhausted',
    // A weekly reading that still showed some left is contradicted by the refusal: report none rather than it.
    weeklyRemainingPct: weekly.weeklyRemainingPct === 0 ? 0 : null,
    resetsAt: outcome.resetsAt || (weekly.state === 'exhausted' ? weekly.resetsAt : null),
    observedAt: outcome.at,
    source: CODEX_ERROR_SOURCE,
  };
}

export function createCodexCapacityReader() {
  const tail = createTailReader((lines, carried) => {
    let limits = null;
    let outcome = null;
    for (const line of lines) {
      if (limits && outcome) break;
      if (!limits && line.includes('"token_count"') && line.includes('"rate_limits"')) {
        const rec = parseLine(line);
        const candidate = rec?.type === 'event_msg' && rec.payload?.type === 'token_count' ? rec.payload.rate_limits : null;
        if (candidate && (!candidate.limit_id || candidate.limit_id === 'codex')) limits = candidate;
      } else if (!outcome && line.includes('"task_complete"')) {
        // Only the harness's own end-of-turn record counts, and only its structured error code: a model
        // message or a quoted example that mentions the limit is a response_item, never this record.
        const rec = parseLine(line);
        if (rec?.type !== 'event_msg' || rec.payload?.type !== 'task_complete') continue;
        const error = rec.payload.error;
        const limited = error?.codex_error_info === 'usage_limit_exceeded';
        const at = Number.isFinite(Date.parse(rec.timestamp)) ? new Date(rec.timestamp).toISOString() : null;
        outcome = { limited, at, resetsAt: limited ? codexRetryTime(error.message, at) : null };
      }
    }
    return { limits: limits || carried?.limits || null, outcome: outcome || carried?.outcome || null };
  });
  const read = (transcriptPath, now = Date.now()) => {
    const found = tail(transcriptPath);
    return found ? codexCapacity(found, now) : UNKNOWN;
  };
  // R14: how this bird's latest finished turn ended, { limited, at }, or null when it has finished none. A turn
  // that ended without the limit error is what says the account works again (bridge/harness-capacity.mjs).
  read.lastTurn = transcriptPath => tail(transcriptPath)?.outcome || null;
  return read;
}

const CLAUDE_ERROR_SOURCE = 'Claude Code usage limit error';

/**
 * The same evidence for a Claude Code bird, from its transcript: when the account is out, Claude Code
 * ends the turn with a synthetic assistant record marked isApiErrorMessage, apiError
 * 'usage_limit_reached', and the reset as epoch seconds in apiErrorParams.rate_limit_info.resetsAt.
 * The latest assistant record decides: a real answer after the error means the bird works again.
 * The status line (createClaudeCapacityReader) stays the main source; this covers a bird whose status
 * line has no record, or an older one than the error.
 */
export function createClaudeTranscriptCapacityReader() {
  const tail = createTailReader((lines, carried) => {
    for (const line of lines) {
      if (!line.includes('"type":"assistant"')) continue;
      const rec = parseLine(line);
      if (rec?.type !== 'assistant' || rec.isSidechain === true) continue;
      const limited = rec.isApiErrorMessage === true && rec.apiError === 'usage_limit_reached';
      const reset = limited ? rec.apiErrorParams?.rate_limit_info?.resetsAt ?? rec.quotaLimits?.resetsAt : null;
      return {
        limited,
        at: Number.isFinite(Date.parse(rec.timestamp)) ? new Date(rec.timestamp).toISOString() : null,
        resetsAt: Number.isFinite(reset) && reset > 0 ? new Date(reset * 1000).toISOString() : null,
      };
    }
    return carried || null;
  });
  const read = (transcriptPath, now = Date.now()) => {
    const outcome = tail(transcriptPath);
    if (!outcome?.limited || (outcome.resetsAt && Date.parse(outcome.resetsAt) <= now)) return UNKNOWN;
    return { state: 'exhausted', weeklyRemainingPct: null, resetsAt: outcome.resetsAt, observedAt: outcome.at, source: CLAUDE_ERROR_SOURCE };
  };
  // R14: the latest assistant record, { limited, at }, or null.
  read.lastTurn = transcriptPath => tail(transcriptPath) || null;
  return read;
}

export const CLAUDE_NO_SUBSCRIPTION = 'Claude Code reports limits only for claude.ai subscription logins';
const CLAUDE_SOURCE = 'Claude Code status line';
const SCAN_MS = 2000;
const SOLE_ACCOUNT_MS = 24 * 60 * 60 * 1000;

/** One window from bridge/claude-statusline.mjs, or null when it is malformed or already past its reset. */
function claudeWindow(w, now) {
  const used = w?.used_percentage;
  if (!Number.isFinite(used) || used < 0 || used > 100) return null;
  const resetMs = Number.isFinite(w.resets_at) && w.resets_at > 0 ? w.resets_at * 1000 : null;
  if (resetMs && resetMs <= now) return null;
  return { remaining: Math.round(100 - used), resetsAt: resetMs ? new Date(resetMs).toISOString() : null };
}

/**
 * Capacity from a runtime/claude-limits/<session>.json record. The weekly window is the account's; the
 * 5-hour window rides along. Either at 100% used means the bird cannot work until that window resets.
 * A record with an API response but no windows is an API-key (non-subscription) session.
 */
export function claudeLimitsCapacity(record, now = Date.now(), { otherSession = false } = {}) {
  if (!record || typeof record !== 'object') return UNKNOWN;
  const week = claudeWindow(record.seven_day, now);
  const five = claudeWindow(record.five_hour, now);
  const at = Date.parse(record.at);
  const observedAt = Number.isFinite(at) ? new Date(at).toISOString() : null;
  const source = otherSession ? `${CLAUDE_SOURCE} (another session)` : CLAUDE_SOURCE;
  if (!week && !five) {
    const noWindows = !record.seven_day && !record.five_hour && !record.spend_limit;
    return noWindows ? { ...UNKNOWN, reason: CLAUDE_NO_SUBSCRIPTION, observedAt } : UNKNOWN;
  }
  const blocking = [week, five].filter(w => w && w.remaining === 0);
  return {
    state: blocking.length ? 'exhausted' : 'available',
    weeklyRemainingPct: week ? week.remaining : null,
    resetsAt: (blocking.length ? blocking.map(w => w.resetsAt).filter(Boolean).sort().at(-1) : week?.resetsAt) || null,
    ...(five ? { fiveHourRemainingPct: five.remaining, fiveHourResetsAt: five.resetsAt } : {}),
    observedAt,
    source,
  };
}

/**
 * Reads runtime/claude-limits/. A bird's own session file comes first. The limits are per account, so a
 * fresher file from another session of the SAME account (same `account` key, more than 10 minutes newer)
 * is used instead, and the source says so. Only a keyed record of the bird's own can borrow, and only a
 * keyed record lends: two logins on one machine must never read each other's limits, because an
 * 'exhausted' bird is routed around (swarm-work planAssignments, avoidProvider) and asked to hand off.
 * A bird with no file of its own yet is unknown. The directory is scanned at most every 2 s.
 */
export function createClaudeCapacityReader(dir) {
  let scannedAt = -Infinity;
  let records = new Map();
  const scan = now => {
    if (now - scannedAt < SCAN_MS) return;
    scannedAt = now;
    const next = new Map();
    let names = [];
    try { names = readdirSync(dir).filter(name => /^[\w-]{1,128}\.json$/.test(name)); } catch { names = []; }
    for (const name of names) {
      const file = join(dir, name);
      try {
        const { mtimeMs, size } = statSync(file);
        const sessionId = name.slice(0, -5);
        const prev = records.get(sessionId);
        if (prev && prev.mtimeMs === mtimeMs && prev.size === size) { next.set(sessionId, prev); continue; }
        if (size > 16 * 1024) continue;
        const record = JSON.parse(readFileSync(file, 'utf8'));
        const at = Date.parse(record?.at);
        next.set(sessionId, { record, at: Number.isFinite(at) ? at : mtimeMs, mtimeMs, size });
      } catch { /* a file mid-rename or malformed: skip it this scan */ }
    }
    records = next;
  };
  const read = (sessionId, now = Date.now()) => {
    scan(now);
    const own = sessionId ? records.get(String(sessionId)) : null;
    if (!own) return UNKNOWN;
    const ownCapacity = claudeLimitsCapacity(own.record, now);
    if (ownCapacity.reason) return ownCapacity; // an API-key session has no subscription limit to borrow
    const account = typeof own.record?.account === 'string' && own.record.account ? own.record.account : null;
    if (!account) return ownCapacity; // no key: no way to tell this account's records from another's
    let freshest = null;
    for (const entry of records.values()) {
      if (entry === own || entry.record?.account !== account) continue;
      if (!entry.record?.seven_day && !entry.record?.five_hour) continue;
      if (!freshest || entry.at > freshest.at) freshest = entry;
    }
    const useOther = freshest
      && (ownCapacity.weeklyRemainingPct == null || freshest.at - own.at > 10 * 60 * 1000);
    if (!useOther) return ownCapacity;
    const other = claudeLimitsCapacity(freshest.record, now, { otherSession: true });
    return other.state === 'unknown' ? ownCapacity : other;
  };
  // R14: the login a session's own record names, or null. Limits are kept per login (bridge/harness-capacity.mjs).
  read.accountOf = (sessionId, now = Date.now()) => {
    scan(now);
    const account = sessionId ? records.get(String(sessionId))?.record?.account : null;
    return typeof account === 'string' && /^[0-9a-f]{64}$/.test(account) ? account : null;
  };
  // A session with no record of its own (a lead Starling did not launch), whose account key was recorded
  // in its own environment: the freshest record of that same account, marked as another session's.
  read.forAccount = (account, now = Date.now()) => {
    if (typeof account !== 'string' || !/^[0-9a-f]{64}$/.test(account)) return UNKNOWN;
    scan(now);
    let freshest = null;
    for (const entry of records.values()) {
      if (entry.record?.account !== account || (!entry.record?.seven_day && !entry.record?.five_hour)) continue;
      if (!freshest || entry.at > freshest.at) freshest = entry;
    }
    return freshest ? claudeLimitsCapacity(freshest.record, now, { otherSession: true }) : UNKNOWN;
  };
  // The one account every recent record belongs to, or null when there are none or more than one.
  // A Claude bird started before Starling recorded limits has no record and no key of its own; on a
  // machine that has only ever shown one account in the last day, that account is the bird's.
  read.soleAccount = (now = Date.now()) => {
    scan(now);
    let only = null;
    for (const entry of records.values()) {
      const account = entry.record?.account;
      if (now - entry.at > SOLE_ACCOUNT_MS || (!entry.record?.seven_day && !entry.record?.five_hour)) continue;
      if (typeof account !== 'string' || !/^[0-9a-f]{64}$/.test(account)) return null; // a record without a key could be anyone's
      if (only && only !== account) return null;
      only = account;
    }
    return only;
  };
  return read;
}

// Read a provider error, never a task, model message, or quoted example. A reset is displayed
// only when the provider gives an unambiguous time, with a year and timezone where necessary.
export function providerCapacityError(tool, message, now = Date.now()) {
  if (typeof message !== 'string') return UNKNOWN;
  const provider = String(tool || '').toLowerCase();
  const matched = provider === 'antigravity' ? /\bindividual quota (?:limit )?reached\b/i.test(message)
    : provider === 'claude' ? /\b(?:you've hit your limit|usage limit (?:reached|exceeded))\b/i.test(message)
    : provider === 'codex' ? /\b(?:usage_limit_reached|you(?:'ve| have) hit your usage limit)\b/i.test(message)
    : false;
  if (!matched) return UNKNOWN;
  const reset = /\b20\d\d-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)\b/.exec(message);
  const resetMs = reset ? Date.parse(reset[0]) : NaN;
  if (Number.isFinite(resetMs) && resetMs <= now) return UNKNOWN;
  return {
    state: 'exhausted', weeklyRemainingPct: null,
    resetsAt: Number.isFinite(resetMs) ? new Date(resetMs).toISOString() : null,
    source: `${provider === 'antigravity' ? 'Antigravity' : provider === 'claude' ? 'Claude Code' : 'Codex'} quota error`,
  };
}

export function antigravityCapacityError(conv) {
  const error = conv?.state?.lastError ?? conv?.state?.error ?? conv?.lastError ?? conv?.error;
  const message = typeof error === 'string' ? error : error?.message;
  return providerCapacityError('antigravity', message);
}

export function antigravityTrajectoryCapacity(update, now = Date.now()) {
  if (update?.status && update.status !== 'CASCADE_RUN_STATUS_IDLE') return UNKNOWN;
  const trajectory = update?.mainTrajectoryUpdate;
  const step = (trajectory?.stepsUpdate?.steps ?? trajectory?.steps)?.at?.(-1);
  if ((trajectory?.lastStepType ?? step?.type) !== 'CORTEX_STEP_TYPE_ERROR_MESSAGE') return UNKNOWN;
  const error = trajectory.lastStepError ?? step?.errorMessage?.error;
  let rpcError;
  try { rpcError = JSON.parse(error?.details)?.error; } catch {}
  if (error?.errorCode !== 429 && rpcError?.code !== 429) return UNKNOWN;
  const reset = Array.isArray(rpcError?.details)
    ? rpcError.details.find(detail => typeof detail?.metadata?.quotaResetTimeStamp === 'string')?.metadata.quotaResetTimeStamp
    : null;
  const message = [error?.userErrorMessage, error?.modelErrorMessage, reset].filter(value => typeof value === 'string').join(' ');
  return providerCapacityError('antigravity', message, now);
}

// Display tiers are directional model-family groupings, with no estimate of parameter count.
export function modelTier(model) {
  const id = String(model || '').toLowerCase().replace(/_/g, '-');
  if (/^(?:gpt-[\d.]+-)?astra(?:-|$)|^(?:claude-)?(?:opus|fable)(?:-|$)|^gemini-[\d.]+-(?:carbon|ultra)(?:-|$)/.test(id)) return 3;
  if (/^(?:gpt-[\d.]+-)?(?:sol|terra)(?:-|$)|^(?:claude-)?sonnet(?:-|$)|^(?:gemini-[\d.]+-)?(?:pro|neon)(?:-|$)/.test(id)) return 2;
  if (/^(?:gpt-[\d.]+-)?luna(?:-|$)|^(?:claude-)?haiku(?:-|$)|^(?:gemini-[\d.]+-)?(?:flash|hydrogen)(?:-|$)/.test(id)) return 1;
  return undefined;
}

export { UNKNOWN as UNKNOWN_CAPACITY };

/** Capacity from the Antigravity account's live model quota ({ remainingFraction, resetTime, at }). */
export function antigravityAccountCapacity(quota) {
  if (!quota || !Number.isFinite(quota.remainingFraction)) return UNKNOWN;
  const pct = Math.max(0, Math.min(100, Math.round(quota.remainingFraction * 100)));
  const reset = Date.parse(quota.resetTime);
  return {
    state: quota.remainingFraction <= 0 ? 'exhausted' : 'available',
    weeklyRemainingPct: pct,
    resetsAt: Number.isFinite(reset) ? new Date(reset).toISOString() : null,
    observedAt: Number.isFinite(quota.at) ? new Date(quota.at).toISOString() : null,
    source: 'Antigravity quota',
  };
}
