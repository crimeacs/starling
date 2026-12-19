// Recovery decisions depend only on the trusted verifier's named checks. A higher total
// cannot compensate for a regression or a change in which cases the verifier ran.
const MAX_REPORT_BYTES = 4 * 1024 * 1024;
const MAX_CHECKS = 10_000;

function record(value) {
  return value !== null && typeof value === 'object' &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function invalid(reason) {
  throw new TypeError('Invalid verifier report: ' + reason);
}

function checkSize(bytes) {
  if (bytes > MAX_REPORT_BYTES) invalid('too large (maximum 4 MiB)');
}

export function parseChecks(input) {
  let report = input;
  if (typeof input === 'string') {
    checkSize(Buffer.byteLength(input));
    try { report = JSON.parse(input); } catch { invalid('expected JSON'); }
  }
  if (!record(report) || !Object.hasOwn(report, 'checks') || Object.keys(report).length !== 1 ||
      !Array.isArray(report.checks) || !report.checks.length || report.checks.length > MAX_CHECKS) {
    invalid('expected an object with only a checks array containing 1–10000 results');
  }

  const results = [];
  const seen = new Set();
  let bytes = Buffer.byteLength('{"checks":[]}');
  for (const row of report.checks) {
    if (!record(row) || !Object.hasOwn(row, 'id') || !Object.hasOwn(row, 'passed') ||
        Object.keys(row).some(k => k !== 'id' && k !== 'passed' && k !== 'detail')) {
      invalid('each check needs id, passed and optionally detail');
    }
    const { id, passed } = row;
    if (typeof id !== 'string' || !id || id.trim() !== id || /\p{Cc}/u.test(id) || Buffer.byteLength(id) > 512) {
      invalid('id must be a nonempty trimmed string of at most 512 bytes without control characters');
    }
    if (seen.has(id)) invalid('duplicate check id');
    seen.add(id);
    if (typeof passed !== 'boolean') invalid('passed must be a boolean');
    const result = { id, passed };
    if (Object.hasOwn(row, 'detail')) {
      if (typeof row.detail !== 'string' || Buffer.byteLength(row.detail) > 16384) {
        invalid('detail must be a string of at most 16 KiB');
      }
      result.detail = row.detail;
    }
    // Bound an object input incrementally too, even when many rows reuse the same string.
    bytes += Buffer.byteLength(JSON.stringify(result)) + (results.length ? 1 : 0);
    checkSize(bytes);
    results.push(result);
  }
  return results;
}

export function parseReport(input, { requireScore = false } = {}) {
  let report = input;
  if (typeof input === 'string') {
    checkSize(Buffer.byteLength(input));
    try { report = JSON.parse(input); } catch { invalid('expected JSON'); }
  }
  if (!record(report) || !Object.hasOwn(report, 'checks') ||
      Object.keys(report).some(k => k !== 'checks' && k !== 'score')) {
    invalid('expected an object with checks and optional finite numeric score');
  }
  const hasScore = Object.hasOwn(report, 'score');
  if (hasScore && (typeof report.score !== 'number' || !Number.isFinite(report.score))) {
    invalid('score must be a finite number');
  }
  if (requireScore && !hasScore) invalid('expected a finite numeric score alongside checks');
  const checks = parseChecks({ checks: report.checks });
  return { checks, score: hasScore ? report.score : null };
}

export function compareChecks(before, after) {
  const index = checks => new Map(parseChecks({ checks }).map(c => [c.id, c.passed]));
  const original = index(before);
  const candidate = index(after);
  const gained = [], lost = [], missing = [], added = [];
  for (const [id, passed] of original) {
    if (!candidate.has(id)) missing.push(id);
    else if (passed !== candidate.get(id)) (passed ? lost : gained).push(id);
  }
  for (const id of candidate.keys()) if (!original.has(id)) added.push(id);

  let status;
  if (missing.length || added.length) status = 'incomparable';
  else if (lost.length) status = 'regressed';
  else if (after.every(c => c.passed)) status = 'solved';
  else status = gained.length ? 'improved' : 'stalled';
  return { status, gained, lost, missing, added };
}

export function compareScalar(before, after, objective, targetScore = null) {
  if (objective !== 'minimize' && objective !== 'maximize') {
    throw new RangeError('objective must be minimize or maximize');
  }
  if (targetScore !== null && (typeof targetScore !== 'number' || !Number.isFinite(targetScore))) {
    throw new RangeError('targetScore must be a finite number or null');
  }
  if (typeof before?.score !== 'number' || !Number.isFinite(before.score) ||
      typeof after?.score !== 'number' || !Number.isFinite(after.score)) {
    throw new TypeError('Both reports must include a finite numeric score');
  }
  const base = compareChecks(before.checks, after.checks);
  if (base.status === 'incomparable' || base.status === 'regressed') {
    return { ...base, scoreBefore: before.score, scoreAfter: after.score, scoreDelta: null };
  }
  const allBefore = before.checks.every(c => c.passed);
  const allAfter = after.checks.every(c => c.passed);
  if (!allAfter) {
    return { ...base, scoreBefore: before.score, scoreAfter: after.score, scoreDelta: null };
  }
  const better = objective === 'minimize' ? after.score < before.score : after.score > before.score;
  const worse = objective === 'minimize' ? after.score > before.score : after.score < before.score;
  const hitTarget = targetScore !== null && (objective === 'minimize' ? after.score <= targetScore : after.score >= targetScore);
  let status;
  if (!allBefore) status = hitTarget ? 'solved' : 'improved';
  else if (better) status = hitTarget ? 'solved' : 'improved';
  else if (worse) status = 'regressed';
  else status = 'stalled';
  return { ...base, status, scoreBefore: before.score, scoreAfter: after.score, scoreDelta: after.score - before.score };
}

export function computeStretchTarget(score, objective, tier) {
  if (typeof score !== 'number' || !Number.isFinite(score)) throw new RangeError('score must be finite');
  if (objective !== 'minimize' && objective !== 'maximize') throw new RangeError('objective must be minimize or maximize');
  if (typeof tier !== 'number' || !Number.isFinite(tier) || tier <= 0 || tier >= 1) {
    throw new RangeError('stretch tier must be between 0 and 1');
  }
  if (score === 0) return objective === 'minimize' ? -tier : tier;
  const raw = objective === 'minimize' ? score - Math.abs(score) * tier : score + Math.abs(score) * tier;
  return Number(raw.toPrecision(6));
}

export function parsePlateauReferee(text) {
  const trimmed = String(text ?? '').trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/, '$1');
  const parsed = JSON.parse(trimmed);
  if (!record(parsed) || typeof parsed.calibrated !== 'boolean' || typeof parsed.lockedIn !== 'boolean' ||
      (parsed.decision !== 'CONTINUE' && parsed.decision !== 'RESET') ||
      typeof parsed.plateauScore !== 'number' || !Number.isFinite(parsed.plateauScore) ||
      parsed.plateauScore < 0 || parsed.plateauScore > 100) {
    throw new TypeError('Invalid plateau referee verdict');
  }
  const shouldReset = parsed.decision === 'RESET' && parsed.calibrated && parsed.lockedIn && parsed.plateauScore >= 80;
  return {
    calibrated: parsed.calibrated,
    lockedIn: parsed.lockedIn,
    decision: parsed.decision,
    plateauScore: parsed.plateauScore,
    reason: typeof parsed.reason === 'string' ? parsed.reason.slice(0, 500) : '',
    shouldReset,
  };
}

export function shouldSwitch(history, patience = 1) {
  if (!Number.isSafeInteger(patience) || patience < 1) throw new RangeError('patience must be a positive integer');
  if (!Array.isArray(history) || history.length < patience) return false;
  for (let i = history.length - patience; i < history.length; i++) {
    if (history[i] !== 'stalled' && history[i] !== 'regressed') return false;
  }
  return true;
}

const comparable = new Set(['solved', 'stalled', 'regressed', 'improved']);
const validMeasure = value => Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;

// One virtual win and one loss give unseen models a neutral prior. Ignore unavailable
// providers and invalid observations rather than treating outages as failed repairs.
export function rankModels(models, history, category) {
  if (!Array.isArray(history) || typeof category !== 'string' || !category.trim()) return [...models];
  const stats = new Map(models.map(name => [name, { name, trials: 0, solved: 0, time: 0 }]));
  for (const row of history) {
    if (!record(row) || row.category !== category || !comparable.has(row.status) ||
        !validMeasure(row.elapsedMs) || (row.costUsd !== undefined && !validMeasure(row.costUsd))) continue;
    const model = stats.get(row.model);
    if (!model) continue;
    model.trials++;
    if (row.status === 'solved') {
      model.solved++;
      model.time += row.elapsedMs;
    }
  }
  const rate = model => (model.solved + 1) / (model.trials + 2);
  const mean = model => model.solved ? model.time / model.solved : Number.MAX_VALUE;
  return [...stats.values()].sort((a, b) => rate(b) - rate(a) || mean(a) - mean(b)).map(m => m.name);
}

/**
 * Autonomous local-minima / plasticity-cliff detector for quantitative optimization swarms.
 * When recent verified milestones stall (< minImprovementPct over `window` evaluations) while
 * `targetScore` remains unmet, recommends an automatic switch from chat-coupled polishing to
 * a clean-reset `code-only` amnesia relay + forced architectural backtrack (zero prose history).
 */
export function detectOptimizationPlateau(scores, {
  objective = 'minimize',
  targetScore = null,
  window = 5,
  minImprovementPct = 0.5,
} = {}) {
  if (objective !== 'minimize' && objective !== 'maximize') {
    throw new RangeError('objective must be minimize or maximize');
  }
  if (!Number.isSafeInteger(window) || window < 2) {
    throw new RangeError('window must be an integer >= 2');
  }
  const vals = (Array.isArray(scores) ? scores : []).filter(v => typeof v === 'number' && Number.isFinite(v));
  if (!vals.length) {
    return { plateau: false, best: null, targetScore, recentGainPct: 0, action: 'continue', reason: 'no scores yet', stretchTargets: [] };
  }
  const better = (a, b) => (objective === 'minimize' ? a < b : a > b);
  const bestOf = arr => arr.reduce((b, v) => (better(v, b) ? v : b), arr[0]);
  const best = bestOf(vals);
  const targetMet = targetScore !== null && (objective === 'minimize' ? best <= targetScore : best >= targetScore);
  if (targetMet) {
    return { plateau: false, best, targetScore, recentGainPct: 0, action: 'done', reason: 'target score reached', stretchTargets: [] };
  }
  if (vals.length <= window) {
    return { plateau: false, best, targetScore, recentGainPct: 0, action: 'continue', reason: 'insufficient history for plateau check', stretchTargets: [] };
  }
  const priorBest = bestOf(vals.slice(0, vals.length - window));
  const denom = Math.max(Math.abs(priorBest), 1e-9);
  const improvement = objective === 'minimize' ? (priorBest - best) : (best - priorBest);
  const recentGainPct = (improvement / denom) * 100;
  const plateau = recentGainPct < minImprovementPct;
  const stretchTargets = plateau
    ? [0.02, 0.05, 0.10].map(tier => computeStretchTarget(best, objective, tier))
    : [];
  return {
    plateau,
    best,
    targetScore,
    recentGainPct: Number(recentGainPct.toFixed(3)),
    action: plateau ? 'clean-reset-amnesia' : 'continue',
    reason: plateau
      ? `Recent ${window}-step gain (${recentGainPct.toFixed(2)}%) < ${minImprovementPct}% while target ${targetScore ?? 'unbounded'} is unmet; escalate to clean-reset code-only amnesia relay + backtrack.`
      : `Climbing (${recentGainPct.toFixed(2)}% over last ${window} steps).`,
    stretchTargets,
  };
}
