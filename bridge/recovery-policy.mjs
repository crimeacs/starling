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
