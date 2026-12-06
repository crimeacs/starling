import { closeSync, fstatSync, openSync, readSync } from 'node:fs';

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

export function createCodexCapacityReader() {
  const cache = new Map();
  return (transcriptPath, now = Date.now()) => {
    if (!transcriptPath) return UNKNOWN;
    let fd;
    try {
      fd = openSync(transcriptPath, 'r');
      const stat = fstatSync(fd);
      if (!stat.isFile()) return UNKNOWN;
      const { size, mtimeMs, ino } = stat;
      const prev = cache.get(transcriptPath);
      if (prev?.size === size && prev.mtimeMs === mtimeMs && prev.ino === ino) return codexWeeklyCapacity(prev.limits, now);
      const tailSize = Math.min(size, MAX_TAIL);
      const buf = Buffer.alloc(tailSize);
      const bytes = readSync(fd, buf, 0, tailSize, size - tailSize);
      const lines = buf.subarray(0, bytes).toString('utf8').split('\n');
      if (tailSize < size) lines.shift();
      let limits = (prev?.ino === ino && size >= prev.size) ? prev.limits : null;
      for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i];
        if (!line.includes('"token_count"') || !line.includes('"rate_limits"')) continue;
        try {
          const rec = JSON.parse(line);
          const candidate = rec.type === 'event_msg' && rec.payload?.type === 'token_count' ? rec.payload.rate_limits : null;
          if (candidate && (!candidate.limit_id || candidate.limit_id === 'codex')) {
            limits = candidate;
            break;
          }
        } catch { /* last line can be incomplete while the harness writes it */ }
      }
      if (cache.size >= 256 && !prev) cache.delete(cache.keys().next().value);
      cache.set(transcriptPath, { size, mtimeMs, ino, limits });
      return codexWeeklyCapacity(limits, now);
    } catch {
      return UNKNOWN;
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  };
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
