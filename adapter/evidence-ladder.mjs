/**
 * Stage-Gate Evidence Ladder (Starling Epistemic Research OS).
 *
 * First-class `progress.json` primitive (multi-stage × multi-check gates with explicit
 * upstream dependencies) so swarms track structural progress instead of a 1D scalar.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export const DEFAULT_LADDER_PATH = 'assets/progress.json';

function validateStage(stage, idx) {
  if (!stage || typeof stage !== 'object') throw new TypeError(`Invalid stage at index ${idx}`);
  const id = String(stage.id || '').trim();
  if (!id) throw new TypeError(`Stage at index ${idx} requires a non-empty id`);
  const checks = Array.isArray(stage.checks) ? stage.checks : [];
  return {
    id,
    name: String(stage.name || id).trim(),
    order: Number.isFinite(Number(stage.order)) ? Number(stage.order) : idx + 1,
    dependsOn: Array.isArray(stage.dependsOn) ? stage.dependsOn.map(d => String(d).trim()).filter(Boolean) : [],
    checks: checks.map((c, cIdx) => {
      if (!c || typeof c !== 'object' || !String(c.id || '').trim()) {
        throw new TypeError(`Invalid check at ${id}[${cIdx}]`);
      }
      return {
        id: String(c.id).trim(),
        label: String(c.label || c.id).trim(),
        passed: Boolean(c.passed),
        evidence: String(c.evidence || '').trim(),
        updatedAt: c.updatedAt || null,
      };
    }),
  };
}

export function defaultStages() {
  return [
    {
      id: 'stage-1-hear',
      name: 'Hear & Sensor Calibration',
      order: 1,
      dependsOn: [],
      checks: [
        { id: 'clock-sync', label: 'Cross-sensor clock alignment verified', passed: false, evidence: '' },
        { id: 'caller-attribution', label: 'Caller/tag-wearer attribution verified', passed: false, evidence: '' },
      ],
    },
    {
      id: 'stage-2-positive-control',
      name: 'Positive-Control Power',
      order: 2,
      dependsOn: ['stage-1-hear'],
      checks: [
        { id: 'scorable-rate', label: 'Positive control >=80% scorable', passed: false, evidence: '' },
      ],
    },
    {
      id: 'stage-3-hypothesis',
      name: 'Hypothesis & Confirmatory Test',
      order: 3,
      dependsOn: ['stage-2-positive-control'],
      checks: [
        { id: 'preregistered-test', label: 'Pre-registered holdout scored', passed: false, evidence: '' },
      ],
    },
  ];
}

export function resolveLadderPath(filePath, root = process.cwd()) {
  return filePath ? resolve(root, filePath) : join(resolve(root), DEFAULT_LADDER_PATH);
}

/** Initialize a new `progress.json` evidence ladder file. */
export function initLadder({ filePath = '', root = process.cwd(), stages = defaultStages(), overwrite = false } = {}) {
  const full = resolveLadderPath(filePath, root);
  if (existsSync(full) && !overwrite) {
    throw new Error(`Evidence ladder already exists at ${full} (pass --force to overwrite)`);
  }
  const ladder = { version: 1, stages: stages.map(validateStage) };
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, JSON.stringify(ladder, null, 2) + '\n', 'utf-8');
  return { ok: true, file: full, status: ladderStatus(ladder) };
}

/** Load and validate a `progress.json` evidence ladder. */
export function loadLadder(filePath, { root = process.cwd() } = {}) {
  const full = resolveLadderPath(filePath, root);
  if (!existsSync(full)) throw new Error(`Evidence ladder not found: ${full}`);
  const parsed = JSON.parse(readFileSync(full, 'utf-8'));
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.stages) || !parsed.stages.length) {
    throw new TypeError(`Invalid evidence ladder at ${full}: expected { stages: [...] }`);
  }
  return { version: parsed.version || 1, stages: parsed.stages.map(validateStage) };
}

/** Compute per-stage progress, blocked downstream stages, and active frontier stage. */
export function ladderStatus(ladder) {
  const stages = [...(ladder?.stages || [])].sort((a, b) => a.order - b.order);
  const completeById = new Map();
  for (const s of stages) {
    completeById.set(s.id, s.checks.length > 0 && s.checks.every(c => c.passed));
  }
  let overallPassed = 0;
  let overallTotal = 0;
  const rows = stages.map(s => {
    const passed = s.checks.filter(c => c.passed).length;
    const total = s.checks.length;
    overallPassed += passed;
    overallTotal += total;
    const complete = total > 0 && passed === total;
    const unmetDependencies = s.dependsOn.filter(dep => !completeById.get(dep));
    return {
      id: s.id,
      name: s.name,
      order: s.order,
      passed,
      total,
      complete,
      dependsOn: s.dependsOn,
      unmetDependencies,
      blocked: unmetDependencies.length > 0,
    };
  });
  const frontierStage = rows.find(r => !r.complete && !r.blocked)?.id || rows.find(r => !r.complete)?.id || null;
  return {
    overallPassed,
    overallTotal,
    complete: overallTotal > 0 && overallPassed === overallTotal,
    frontierStage,
    stages: rows,
  };
}

/** Update a single check on a stage and write atomically. */
export function advanceLadder({ filePath = '', root = process.cwd(), stageId, checkId, passed = true, evidence = '' } = {}) {
  const full = resolveLadderPath(filePath, root);
  const ladder = loadLadder(full);
  const stage = ladder.stages.find(s => s.id === stageId);
  if (!stage) throw new Error(`Unknown stage "${stageId}" in ${full}`);
  const check = stage.checks.find(c => c.id === checkId);
  if (!check) throw new Error(`Unknown check "${checkId}" on stage "${stageId}"`);
  check.passed = Boolean(passed);
  check.evidence = String(evidence || '').trim();
  check.updatedAt = new Date().toISOString();
  const tmp = `${full}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(ladder, null, 2) + '\n', 'utf-8');
  renameSync(tmp, full);
  return {
    ok: true,
    file: full,
    stageId,
    checkId,
    passed: check.passed,
    evidence: check.evidence,
    status: ladderStatus(ladder),
  };
}
