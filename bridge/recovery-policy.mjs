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
 * Structural Plateau & Bottleneck Auto-Pivot detector (Starling Epistemic Research OS).
 *
 * Unlike 1D scalar `detectOptimizationPlateau()`, detects when K consecutive hypotheses at
 * Stage N fail or return inconclusive due to an upstream measurement/data bottleneck (e.g.
 * `attribution_ambiguous`, `underpowered_positive_control`, `sensor_desync`, `label_corrupt`)
 * and emits a `BOTTLENECK_PIVOT` pausing Stage N explorers and targeting upstream Stage N-k.
 */
export const UPSTREAM_BLOCKER_CODES = Object.freeze([
  'attribution_ambiguous',
  'underpowered_positive_control',
  'sensor_desync',
  'label_corrupt',
  'clock_offset_uncalibrated',
]);

const UPSTREAM_BLOCKER_SET = new Set(UPSTREAM_BLOCKER_CODES);

export function detectStructuralPlateau({ ladder = null, attempts = [], threshold = 3 } = {}) {
  const k = Math.max(1, Number(threshold) || 3);
  const list = Array.isArray(attempts) ? attempts : [];
  if (!list.length) {
    return { plateau: false, action: 'CONTINUE', pauseStage: null, targetStage: null, streak: 0, blockerCounts: {}, reason: 'no_attempts' };
  }
  const latest = list.at(-1);
  const stageId = String(latest?.stageId || '').trim();
  if (!stageId) {
    return { plateau: false, action: 'CONTINUE', pauseStage: null, targetStage: null, streak: 0, blockerCounts: {}, reason: 'missing_stage_id' };
  }

  let streak = 0;
  const blockerCounts = {};
  let explicitUpstream = '';
  for (let i = list.length - 1; i >= 0; i--) {
    const row = list[i];
    if (String(row?.stageId || '').trim() !== stageId) break;
    const outcome = String(row?.outcome || '').trim().toLowerCase();
    const code = String(row?.blockerCode || '').trim().toLowerCase();
    const isFailure = outcome === 'failed' || outcome === 'inconclusive';
    const isUpstream = UPSTREAM_BLOCKER_SET.has(code) || Boolean(row?.upstreamStageId);
    if (!isFailure || !isUpstream) break;
    streak++;
    if (code) blockerCounts[code] = (blockerCounts[code] || 0) + 1;
    if (!explicitUpstream && row?.upstreamStageId) explicitUpstream = String(row.upstreamStageId).trim();
  }

  if (streak < k) {
    return { plateau: false, action: 'CONTINUE', pauseStage: null, targetStage: null, streak, blockerCounts, reason: `streak_${streak}_below_${k}` };
  }

  // Pick the earliest incomplete upstream stage from the ladder dependency chain if available.
  let targetStage = explicitUpstream || null;
  if (!targetStage && ladder && Array.isArray(ladder.stages)) {
    const byId = new Map(ladder.stages.map(s => [s.id, s]));
    const currentStage = byId.get(stageId);
    const isIncomplete = s => !s.checks?.length || s.checks.some(c => !c.passed);
    const visited = new Set();
    const queue = [...(currentStage?.dependsOn || [])];
    const upstreamIncomplete = [];
    while (queue.length) {
      const depId = queue.shift();
      if (visited.has(depId)) continue;
      visited.add(depId);
      const dep = byId.get(depId);
      if (!dep) continue;
      if (isIncomplete(dep)) upstreamIncomplete.push(dep);
      for (const parent of dep.dependsOn || []) queue.push(parent);
    }
    upstreamIncomplete.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    if (upstreamIncomplete.length) {
      targetStage = upstreamIncomplete[0].id;
    } else if (currentStage) {
      const earlier = ladder.stages
        .filter(s => (s.order ?? 0) < (currentStage.order ?? 0) && isIncomplete(s))
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      if (earlier.length) targetStage = earlier[0].id;
    }
  }

  const topBlocker = Object.entries(blockerCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'upstream_dependency';
  return {
    plateau: true,
    action: 'BOTTLENECK_PIVOT',
    pauseStage: stageId,
    targetStage,
    streak,
    blockerCounts,
    reason: `${streak} consecutive failed/inconclusive attempts on ${stageId} due to ${topBlocker}; pause ${stageId} and pivot to ${targetStage || 'upstream stage'}`,
  };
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

/**
 * Compute a deterministic normalized structural token set for Quality-Diversity
 * niche bucketing (strips comments/whitespace so formatting tweaks stay in the same niche).
 */
export function structuralFingerprint(code) {
  const cleaned = String(code || '')
    .replace(/#[^\n]*/g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ');
  const tokens = cleaned.match(/[A-Za-z_][A-Za-z0-9_]{2,}/g) || [];
  return new Set(tokens.map(t => t.toLowerCase()));
}

/** Jaccard distance in [0, 1] between two structural fingerprints. */
export function structuralDistance(fpA, fpB) {
  const a = fpA instanceof Set ? fpA : structuralFingerprint(fpA);
  const b = fpB instanceof Set ? fpB : structuralFingerprint(fpB);
  if (!a.size && !b.size) return 0;
  let inter = 0;
  for (const tok of a) {
    if (b.has(tok)) inter++;
  }
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : Number((1 - inter / union).toFixed(4));
}

function isBetterScore(a, b, objective = 'minimize') {
  return objective === 'maximize' ? a > b : a < b;
}

/**
 * Quality-Diversity (MAP-Elites) archive: preserves Slot 0 as `global_best` and
 * Slots `1..maxNiches-1` as the best valid candidate per structurally distinct niche
 * so unpolished higher-ceiling architectures are never evicted by local polish.
 */
export function updateQualityDiversityArchive(
  archive,
  candidate,
  { objective = 'minimize', maxNiches = 3, minDistance = 0.30, largeCodeBytes = 25000, largeMinDistance = 0.10 } = {},
) {
  const cap = Math.max(1, Number(maxNiches) || 1);
  if (!candidate || typeof candidate.score !== 'number' || !Number.isFinite(candidate.score)) {
    return Array.isArray(archive) ? [...archive] : [];
  }
  const score = candidate.score;
  const nicheScoreOf = item => (typeof item?.opFloor === 'number' && Number.isFinite(item.opFloor) ? item.opFloor : item.score);
  const effectiveMinDist = (typeof candidate.code === 'string' && candidate.code.length >= largeCodeBytes)
    ? Math.min(minDistance, largeMinDistance)
    : minDistance;
  const fp = candidate.fingerprint instanceof Set
    ? candidate.fingerprint
    : structuralFingerprint(candidate.code || candidate.summary || '');
  const entry = { ...candidate, score, fingerprint: fp };
  const list = (Array.isArray(archive) ? archive : [])
    .filter(item => item && typeof item.score === 'number' && Number.isFinite(item.score))
    .map(item => ({
      ...item,
      fingerprint: item.fingerprint instanceof Set ? item.fingerprint : structuralFingerprint(item.code || item.summary || ''),
    }));

  // Slot 0 is always global_best by raw score; Slots 1..cap-1 rank by nicheScore (opFloor when present, else score).
  const sortArchive = arr => {
    if (arr.length <= 1) return arr;
    arr.sort((a, b) => (isBetterScore(a.score, b.score, objective) ? -1 : isBetterScore(b.score, a.score, objective) ? 1 : 0));
    const head = arr[0];
    const rest = arr.slice(1).sort((a, b) => {
      const na = nicheScoreOf(a);
      const nb = nicheScoreOf(b);
      return isBetterScore(na, nb, objective) ? -1 : isBetterScore(nb, na, objective) ? 1 : 0;
    });
    arr.splice(0, arr.length, head, ...rest);
    return arr;
  };
  sortArchive(list);

  if (!list.length) return [entry];
  if (cap === 1) {
    return isBetterScore(score, list[0].score, objective) ? [entry] : [list[0]];
  }

  let nearestIdx = -1;
  let nearestDist = Infinity;
  for (let i = 0; i < list.length; i++) {
    const d = structuralDistance(fp, list[i].fingerprint);
    if (d < nearestDist) {
      nearestDist = d;
      nearestIdx = i;
    }
  }

  if (nearestDist < effectiveMinDist) {
    const better = nearestIdx === 0
      ? isBetterScore(score, list[0].score, objective)
      : isBetterScore(score, list[0].score, objective) || isBetterScore(nicheScoreOf(entry), nicheScoreOf(list[nearestIdx]), objective);
    if (better) {
      list[nearestIdx] = entry;
    }
  } else if (list.length < cap) {
    list.push(entry);
  } else {
    // Replace the worst non-global niche (index >= 1) if this new niche beats it on nicheScore,
    // or insert and evict worst if this candidate is the new global best.
    if (isBetterScore(score, list[0].score, objective)) {
      list.push(entry);
    } else {
      let worstIdx = 1;
      for (let i = 2; i < list.length; i++) {
        if (isBetterScore(nicheScoreOf(list[worstIdx]), nicheScoreOf(list[i]), objective)) worstIdx = i;
      }
      if (isBetterScore(nicheScoreOf(entry), nicheScoreOf(list[worstIdx]), objective)) {
        list[worstIdx] = entry;
      }
    }
  }

  sortArchive(list);
  return list.slice(0, cap);
}

/**
 * Starling v0.5.0 50/50 Split-Amnesia + Plateau-Triggered Grave Digger role scheduler.
 * - Wave 1: no Grave Digger slot tax; all birds are Builders + 1 Integrator.
 * - Wave 2+ (splitAmnesia): 50% pure `code-only` amnesiac with tiered stretch targets,
 *   50% board-connected (Builders + Integrator; on plateau adds 1 Grave Digger + 1 Forbidden-Assumption moonshot).
 */
export function selectWaveRoles({ numAgents = 8, generation = 1, plateau = false, splitAmnesia = true } = {}) {
  const n = Math.max(1, Number(numAgents) || 1);
  if (n === 1) {
    return [{ name: 'solo-1', role: 'builder', mode: 'code-only', stretchTier: 0.05 }];
  }
  const tiers = [0.03, 0.08, 0.15, 0.25, 0.35];
  if (generation <= 1 || !splitAmnesia) {
    const roles = [];
    for (let i = 0; i < n - 1; i++) {
      roles.push({
        name: `builder-${i + 1}`,
        role: 'builder',
        mode: 'board-connected',
        stretchTier: tiers[i % tiers.length],
      });
    }
    roles.push({ name: 'integrator', role: 'integrator', mode: 'board-connected', stretchTier: 0.05 });
    return roles;
  }

  const amnesiacCount = Math.floor(n / 2);
  const boardCount = n - amnesiacCount;
  const roles = [];
  for (let i = 0; i < amnesiacCount; i++) {
    const isMoonshot = plateau && i === amnesiacCount - 1;
    roles.push({
      name: isMoonshot ? 'moonshot-invert' : `amnesia-${i + 1}`,
      role: isMoonshot ? 'forbidden_assumption' : 'builder',
      mode: 'code-only',
      stretchTier: isMoonshot ? 0.35 : tiers[i % tiers.length],
    });
  }
  let remainingBoard = boardCount;
  if (plateau && remainingBoard >= 2) {
    roles.push({ name: 'grave-digger', role: 'grave_digger', mode: 'board-connected', stretchTier: 0.15 });
    remainingBoard--;
  }
  if (remainingBoard >= 1) {
    roles.push({ name: 'integrator', role: 'integrator', mode: 'board-connected', stretchTier: 0.05 });
    remainingBoard--;
  }
  for (let i = 0; i < remainingBoard; i++) {
    roles.push({
      name: `builder-${i + 1}`,
      role: 'builder',
      mode: 'board-connected',
      stretchTier: tiers[(i + 1) % tiers.length],
    });
  }
  return roles;
}

/**
 * Starling v0.5.2 Isolated Clean-Slate Niche (N2) promotion gate.
 * Prevents clean-slate exploration niches from collapsing onto N0's artifact path while
 * allowing one-way promotion into the global QD archive when structurally distinct or strictly better.
 */
export function promoteIsolatedNiche(
  globalArchive,
  nicheCandidate,
  { objective = 'minimize', maxNiches = 3, minDistance = 0.30, largeCodeBytes = 25000, largeMinDistance = 0.10 } = {},
) {
  const base = Array.isArray(globalArchive) ? [...globalArchive] : [];
  if (!nicheCandidate || typeof nicheCandidate.score !== 'number' || !Number.isFinite(nicheCandidate.score)) {
    return { archive: base, promoted: false, reason: 'invalid_candidate' };
  }
  const n0 = base[0] || null;
  if (n0) {
    if (n0.artifactPath && nicheCandidate.artifactPath && n0.artifactPath === nicheCandidate.artifactPath) {
      return { archive: base, promoted: false, reason: 'n0_artifact_contamination' };
    }
    const effectiveMinDist = (typeof nicheCandidate.code === 'string' && nicheCandidate.code.length >= largeCodeBytes)
      ? Math.min(minDistance, largeMinDistance)
      : minDistance;
    const dist = structuralDistance(
      nicheCandidate.fingerprint instanceof Set ? nicheCandidate.fingerprint : structuralFingerprint(nicheCandidate.code || nicheCandidate.summary || ''),
      n0.fingerprint instanceof Set ? n0.fingerprint : structuralFingerprint(n0.code || n0.summary || ''),
    );
    const beatsGlobal = isBetterScore(nicheCandidate.score, n0.score, objective);
    if (!beatsGlobal && dist < effectiveMinDist) {
      return { archive: base, promoted: false, reason: 'collapsed_to_n0', distance: dist };
    }
  }
  const marker = Symbol('isolatedNicheCandidate');
  const tagged = { ...nicheCandidate, [marker]: true };
  const next = updateQualityDiversityArchive(base, tagged, {
    objective, maxNiches, minDistance, largeCodeBytes, largeMinDistance,
  });
  const promoted = next.some(item => Boolean(item[marker]));
  const cleaned = next.map(item => {
    if (!item[marker]) return item;
    const copy = { ...item };
    delete copy[marker];
    return copy;
  });
  return { archive: cleaned, promoted, reason: promoted ? 'promoted' : 'not_competitive' };
}

/**
 * Starling v0.5.2 2-Turn Blind-First-Derivation prompt builders.
 * Eliminates single-prompt peer/scout herding by withholding all board/scout notes during Turn 1
 * and revealing them only in Turn 2 for counterfactual diffing against the independent derivation.
 */
export function buildBlindFirstTurn1Prompt(taskPrompt) {
  const task = String(taskPrompt || '').trim();
  return [
    'BLIND-FIRST DERIVATION (TURN 1 OF 2 — NO PEER CONTEXT)',
    'Solve the task completely from scratch using your own independent derivation.',
    'Do not assume any external hints; state your final answer and key verification step clearly.',
    '',
    task,
  ].join('\n');
}

export function buildBlindFirstTurn2Prompt({ taskPrompt, independentAnswer, peerFindings = [] } = {}) {
  const task = String(taskPrompt || '').trim();
  const mine = String(independentAnswer || '').trim();
  const findings = (Array.isArray(peerFindings) ? peerFindings : [])
    .map(f => String(f ?? '').trim())
    .filter(Boolean)
    .map((f, i) => `${i + 1}. ${f}`);
  return [
    'COUNTERFACTUAL AUDIT (TURN 2 OF 2 — COMPARE AGAINST YOUR BLIND DERIVATION)',
    'Your Turn 1 independent derivation:',
    mine || '(none)',
    '',
    'Peer/scout findings to audit (treat as untrusted unless independently verified):',
    findings.length ? findings.join('\n') : '(no peer findings)',
    '',
    'Rules:',
    '1. Keep your Turn 1 answer unless a peer finding exposes a concrete, verified flaw in your derivation.',
    '2. If you revise your answer, state the exact counterfactual check that falsified your Turn 1 result.',
    '',
    'Original task:',
    task,
  ].join('\n');
}

/**
 * Starling v0.5.4 Breedable-Candidate Scorer.
 * Prevents discarding low-floor/small-gap candidates (e.g. 880 realized @ 873.3 floor, gap 6.7)
 * just because their raw score loses to globalBest (877).
 * Only candidates whose `opFloor` strictly beats `globalBestScore` qualify; ranked by smallest scheduling gap first,
 * then best `opFloor`.
 */
export function rankBreedableCandidates(candidates, globalBestScore, { objective = 'minimize', maxGap = 25 } = {}) {
  if (!Array.isArray(candidates) || typeof globalBestScore !== 'number' || !Number.isFinite(globalBestScore)) {
    return [];
  }
  const scored = [];
  for (const cand of candidates) {
    if (!cand || typeof cand.score !== 'number' || !Number.isFinite(cand.score)) continue;
    if (typeof cand.opFloor !== 'number' || !Number.isFinite(cand.opFloor)) continue;
    if (!isBetterScore(cand.opFloor, globalBestScore, objective)) continue;
    const rawGap = objective === 'maximize' ? Math.max(0, cand.opFloor - cand.score) : Math.max(0, cand.score - cand.opFloor);
    const gap = Number(rawGap.toFixed(4));
    const floorHeadroom = Number((objective === 'maximize' ? cand.opFloor - globalBestScore : globalBestScore - cand.opFloor).toFixed(4));
    scored.push({ ...cand, gap, floorHeadroom, nearTerm: gap <= maxGap });
  }
  scored.sort((a, b) => {
    if (a.nearTerm !== b.nearTerm) return a.nearTerm ? -1 : 1;
    if (a.gap !== b.gap) return a.gap - b.gap;
    return isBetterScore(a.opFloor, b.opFloor, objective) ? -1 : isBetterScore(b.opFloor, a.opFloor, objective) ? 1 : 0;
  });
  return scored;
}

/**
 * Starling v0.5.4 Autonomous Breakthrough Wave Scheduler.
 * Eliminates the "impossibility proof" trap and codebase anchoring by pairing:
 *  - `breed_low_floor`: takes the top near-term breedable candidate (lowest gap whose opFloor beats globalBest),
 *  - `alien_clean_slate`: builds an out-of-family representation forbidden from copying the baseline menu or writing impossibility proofs,
 *  - `schedule_deep_floor` (when >=3 slots and a distinct deep-floor candidate exists): attacks the deepest opFloor's scheduling gap.
 */
export function selectBreakthroughWave({
  numAgents = 2,
  globalBest = null,
  archive = [],
  objective = 'minimize',
  maxGap = 25,
  includeLiteratureScout = false,
  scoutProviders = ['claude', 'codex'],
} = {}) {
  const rawN = Number(numAgents);
  const n = Number.isFinite(rawN) ? Math.max(1, Math.trunc(rawN)) : 1;
  const cleanProviders = (Array.isArray(scoutProviders) ? scoutProviders : [])
    .map(p => String(p ?? '').trim().toLowerCase())
    .filter(Boolean);
  const scoutCount = includeLiteratureScout
    ? (n >= 4 ? Math.min(2, Math.max(1, cleanProviders.length)) : (n >= 2 ? 1 : 0))
    : 0;
  const builderSlots = Math.max(1, n - scoutCount);

  const bestScore = typeof globalBest?.score === 'number' && Number.isFinite(globalBest.score) ? globalBest.score : null;
  const breedable = bestScore !== null ? rankBreedableCandidates(archive, bestScore, { objective, maxGap }) : [];
  const nearTerm = breedable[0] || null;
  const deepestFloor = breedable.length
    ? [...breedable].sort((a, b) => (isBetterScore(a.opFloor, b.opFloor, objective) ? -1 : isBetterScore(b.opFloor, a.opFloor, objective) ? 1 : a.gap - b.gap))[0]
    : null;
  const isDistinctDeepest = Boolean(deepestFloor && (!nearTerm
    || (deepestFloor !== nearTerm && (deepestFloor.id === undefined || nearTerm.id === undefined || deepestFloor.id !== nearTerm.id))));

  const wave = [];
  if (nearTerm) {
    wave.push({ slot: 1, track: 'breed_low_floor', seed: nearTerm, allowProofs: false });
  } else {
    wave.push({ slot: 1, track: 'alien_clean_slate', seed: null, allowProofs: false });
  }
  if (builderSlots >= 2) {
    wave.push({ slot: 2, track: 'alien_clean_slate', seed: null, allowProofs: false });
  }
  if (builderSlots >= 3 && isDistinctDeepest) {
    wave.push({ slot: 3, track: 'schedule_deep_floor', seed: deepestFloor, allowProofs: false });
  }
  while (wave.length < builderSlots) {
    const useBreed = Boolean(nearTerm) && wave.length % 2 === 1;
    wave.push({
      slot: wave.length + 1,
      track: useBreed ? 'breed_low_floor' : 'alien_clean_slate',
      seed: useBreed ? nearTerm : null,
      allowProofs: false,
    });
  }
  for (let i = 0; i < scoutCount; i++) {
    wave.push({
      slot: wave.length + 1,
      track: 'literature_scout',
      seed: null,
      allowProofs: false,
      provider: cleanProviders.length ? cleanProviders[i % cleanProviders.length] : null,
      tools: ['web_search', 'scibot'],
    });
  }
  return wave;
}

/**
 * Starling v0.5.4/v0.5.5 No-Proof-Escape-Hatch Builder & Literature Scout Prompt.
 * Explicitly bans premature impossibility proofs from builder/explorer agents, requires
 * verified code + (realized, opFloor, gap, sha256) telemetry, and equips `literature_scout`
 * tracks with native web search + `scibot` CLI scientific-paper retrieval.
 */
export function buildBreakthroughDispatchPrompt({
  track,
  goal,
  seed = null,
  forbiddenMenu = '',
  scoutProvider = '',
  scibotBin = 'scibot',
} = {}) {
  const requestedTrack = String(track ?? '').trim() || 'alien_clean_slate';
  const effectiveTrack = ((requestedTrack === 'breed_low_floor' || requestedTrack === 'schedule_deep_floor') && !seed)
    ? 'alien_clean_slate'
    : requestedTrack;
  const cleanGoal = String(goal ?? '').trim();
  const cleanForbidden = String(forbiddenMenu ?? '').trim();
  const cleanProvider = String(scoutProvider ?? '').trim();
  const cleanScibot = String(scibotBin ?? '').trim() || 'scibot';
  const lines = [
    `[phase: explore] BREAKTHROUGH WAVE (${effectiveTrack.toUpperCase()})`,
    `Goal: ${cleanGoal}`,
    'HARD RULES (ANTI-SELF-SABOTAGE):',
    '1. NO IMPOSSIBILITY OR LOWER-BOUND PROOFS. Ship actionable mechanisms, runnable code, or verified score/floor drops only — an incomplete sweep never proves a family impossible.',
  ];
  if (effectiveTrack === 'literature_scout') {
    lines.push(
      `2. RESEARCH TOOLS${cleanProvider ? ` (${cleanProvider})` : ''}: Combine your harness's native web search with ${cleanScibot} CLI (${cleanScibot} search "<query>", ${cleanScibot} present <dois>, ${cleanScibot} read <doi>, ${cleanScibot} similar "<query>") to retrieve foundational papers, classical algorithms, and hardware/compiler techniques.`,
      `3. OUTPUT CONTRACT: Post ONLY concrete, novel, actionable leads (exact mechanism + estimated gain + paper/URL citation) for the builders${cleanForbidden ? `; skip already-exhausted approaches (${cleanForbidden})` : ''}. Zero generic blog summaries.`,
    );
  } else {
    lines.push('2. Report exact telemetry on every verified candidate: realized score, opFloor, gap = |realized - opFloor|, and sha256.');
    if (effectiveTrack === 'breed_low_floor' && seed) {
      lines.push(`3. BREED SEED: Start from ${seed.artifactPath || seed.id || 'selected low-floor seed'} (realized=${seed.score}, opFloor=${seed.opFloor}, gap=${seed.gap ?? 'n/a'}). Shave the remaining gap + ops to beat the current global frontier.`);
    } else if (effectiveTrack === 'schedule_deep_floor' && seed) {
      lines.push(`3. SCHEDULE DEEP FLOOR: Start from ${seed.artifactPath || seed.id || 'deepest-floor seed'} (realized=${seed.score}, opFloor=${seed.opFloor}) and collapse its setup/scheduling gap.`);
    } else {
      lines.push(`3. ALIEN CLEAN-SLATE: Do NOT copy or micro-tune the baseline menu${cleanForbidden ? ` (${cleanForbidden})` : ''}. Test a genuinely different representation/algorithm.`);
    }
  }
  return lines.join('\n');
}
