import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDiscoveryFlock, checkLibrarianNovelty } from './discover.mjs';

test('buildDiscoveryFlock includes Librarian, Red Team, Re-measurer, Anomaly Hunter, and Grave Digger', () => {
  const flock = buildDiscoveryFlock({ numAgents: 8, includeGraveDigger: true });
  assert.equal(flock.length, 8);
  const names = new Set(flock.map(r => r.name));
  for (const req of ['librarian', 'red-team', 're-measurer', 'anomaly-hunter', 'grave-digger', 'mock-grader', 'explorer']) {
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
