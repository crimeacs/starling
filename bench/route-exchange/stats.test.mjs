import test from 'node:test';
import assert from 'node:assert/strict';
import { checkTrial, compare } from './stats.mjs';

function group(instance, optimum, reference, costs) {
  return costs.map(cost => ({
    instance, optimum, arms: { exchange: { cost }, independent: { cost: reference } },
  }));
}

test('paired bootstrap keeps all three seeds together and weights each instance equally', () => {
  const trials = [
    ...group('a', 100, 110, [100, 100, 115]),
    ...group('b', 200, 220, [200, 200, 290]),
  ];
  const result = compare(trials, 'exchange', 'independent');
  // Individual seeds have much wider extremes. The two instance closures are 50 and -50.
  assert.deepEqual(result.ci, [-50, 50]);
  assert.equal(result.closed, 0);
  assert.equal(result.wins, 1);
  assert.equal(result.losses, 1);
  assert.equal(result.totalDistanceSaved, -15);
  assert(Math.abs(result.meanCostSaving) < 1e-10);
  assert.deepEqual(compare(trials, 'exchange', 'independent'), result);
});

test('use ratio of mean gaps and a two-sided exact sign test excluding ties', () => {
  const trials = [
    ...group('a', 100, 120, [110, 110, 110]),
    ...group('b', 100, 110, [100, 100, 100]),
    ...group('c', 100, 110, [100, 100, 100]),
    ...group('d', 100, 110, [100, 110, 120]),
  ];
  const result = compare(trials, 'exchange', 'independent');
  assert.equal(result.closed, 60);
  assert.equal(result.ties, 1);
  assert.equal(result.wins, 3);
  assert.equal(result.signTestP, 0.25);
  assert(Math.abs(result.meanCostSaving - 25 * (10 / 120 + 20 / 110)) < 1e-10);
});

test('no closure estimate when the baseline already meets the optimum', () => {
  const result = compare(group('a', 100, 100, [100, 100, 100]), 'exchange', 'independent');
  assert.equal(result.closed, null);
  assert.deepEqual(result.ci, [null, null]);
  assert.equal(result.signTestP, 1);
});

test('reject inconsistent proposal metadata, time and costs below the optimum', () => {
  const names = ['solo', 'independent', 'exchange', 'homogeneous', 'pooled'];
  const arms = Object.fromEntries(names.map(k => [k, {
    cost: 100, bestProposal: 110, cpuMs: 5, wallMs: 6, firstRoundSha256: 'a'.repeat(64),
    proposals: 384, proposalsSha256: 'e'.repeat(64), origins: ['A+B', 'D'],
  }]));
  arms.independent.laneCosts = [111, 109, 100, 101];
  const t = { instance: 'test', seed: 17, optimum: 100, arms };
  checkTrial(t);
  for (const change of [{ cost: 99 }, { bestProposal: 111 }, { cpuMs: -1 }, { wallMs: NaN },
    { firstRoundSha256: 'b'.repeat(64) }, { proposalsSha256: 'c'.repeat(64) },
    { proposals: 383 }, { origins: ['X'] }]) {
    const pooled = { ...arms.pooled, ...change };
    assert.throws(() => checkTrial({ ...t, arms: { ...arms, pooled } }));
  }
  arms.independent.laneCosts = [110, 107, 101, 103];
  assert.throws(() => checkTrial(t), /best private lane/);
});
