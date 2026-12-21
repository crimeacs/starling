import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDiscoveryFlock,
  canUnlockExplorers,
  checkLibrarianNovelty,
  validateDataContract,
} from './discover.mjs';

test('buildDiscoveryFlock includes Data Auditor, Librarian, Red Team, Re-measurer, Anomaly Hunter, and Grave Digger', () => {
  const flock = buildDiscoveryFlock({ numAgents: 8, includeGraveDigger: true });
  assert.equal(flock.length, 8);
  const names = new Set(flock.map(r => r.name));
  for (const req of ['data-auditor', 'librarian', 'red-team', 're-measurer', 'anomaly-hunter', 'grave-digger', 'mock-grader', 'explorer']) {
    assert.ok(names.has(req), `expected role ${req}`);
  }
});

test('checkLibrarianNovelty enforces external search and falsifiable prediction', () => {
  const unsearched = checkLibrarianNovelty({
    conjectureId: 'c-1',
    externalSearchPerformed: false,
    maxLiteratureSimilarity: 0.1,
    hasFalsifiablePrediction: true,
  });
  assert.equal(unsearched.novel, false);
  assert.ok(unsearched.reasons.includes('missing_external_librarian_search'));

  const known = checkLibrarianNovelty({
    conjectureId: 'c-2',
    externalSearchPerformed: true,
    maxLiteratureSimilarity: 0.85,
    hasFalsifiablePrediction: true,
  });
  assert.equal(known.novel, false);

  const genuine = checkLibrarianNovelty({
    conjectureId: 'c-3',
    externalSearchPerformed: true,
    maxLiteratureSimilarity: 0.18,
    hasFalsifiablePrediction: true,
  });
  assert.equal(genuine.novel, true);
  assert.equal(genuine.noveltyScore, 0.82);

  // Counterfactual: null/NaN similarity must fail closed.
  const nullSim = checkLibrarianNovelty({ conjectureId: 'c-4', externalSearchPerformed: true, maxLiteratureSimilarity: null, hasFalsifiablePrediction: true });
  assert.equal(nullSim.novel, false);
  const nanSim = checkLibrarianNovelty({ conjectureId: 'c-5', externalSearchPerformed: true, maxLiteratureSimilarity: Number.NaN, hasFalsifiablePrediction: true });
  assert.equal(nanSim.novel, false);
});

test('validateDataContract and canUnlockExplorers block underpowered positive controls and unverified checks', () => {
  const sha = 'a'.repeat(64);
  // Underpowered positive control (1/31 like whales2human sonar setup) -> blocked
  const underpowered = canUnlockExplorers({
    inputs: [{ path: 'data/coda.csv', sha256: sha }],
    checks: { idStability: true, clockOffsetChecked: true, crossSensorAgreement: true },
    positiveControl: { name: 'sonar-exposure', scorableCount: 1, totalExposures: 31, detectedCount: 1, passed: true },
  });
  assert.equal(underpowered.unlocked, false);
  assert.ok(underpowered.blockers.some(b => b.startsWith('underpowered_positive_control_')));

  // Missing checks -> blocked
  const badChecks = validateDataContract({
    inputs: [{ path: 'data/coda.csv', sha256: 'not-a-sha' }],
    checks: { idStability: false, clockOffsetChecked: true, crossSensorAgreement: false },
    positiveControl: { name: 'sonar', scorableCount: 28, totalExposures: 31, detectedCount: 26, passed: true },
  });
  assert.equal(badChecks.valid, false);
  assert.ok(badChecks.blockers.includes('failed_id_stability_check'));
  assert.ok(badChecks.blockers.includes('failed_cross_sensor_agreement'));

  // Passing Phase-0 Data Contract (>=80% scorable) -> explorers unlock
  const good = canUnlockExplorers({
    inputs: [{ path: 'data/coda.csv', sha256: sha }],
    checks: { idStability: true, clockOffsetChecked: true, crossSensorAgreement: true },
    positiveControl: { name: 'sonar-exposure', scorableCount: 27, totalExposures: 31, detectedCount: 25, passed: true },
  });
  assert.equal(good.unlocked, true);
  assert.deepEqual(good.blockers, []);
  assert.ok(good.scorableRate >= 0.80);

  // Raw boundary check: 0.79996 must NOT round up to pass >= 0.80
  const boundary = canUnlockExplorers({
    inputs: [{ path: 'data/coda.csv', sha256: sha }],
    checks: { idStability: true, clockOffsetChecked: true, crossSensorAgreement: true },
    positiveControl: { name: 'sonar-edge', scorableCount: 79996, totalExposures: 100000, detectedCount: 79996, passed: true },
  });
  assert.equal(boundary.unlocked, false);
});
