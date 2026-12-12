import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareChecks, parseChecks, rankModels, shouldSwitch } from './recovery-policy.mjs';

const check = (id, passed) => ({ id, passed });
const baseline = [check('preserve', true), check('fix', false), check('other', false)];

test('the verifier can return either a JSON string or the equivalent object', () => {
  const checks = [check('__proto__', true), { ...check('fixture [Δ]', false), detail: 'got 2\nexpected 3' }];
  const rows = parseChecks({ checks });
  assert.deepEqual(rows, checks);
  assert.deepEqual(parseChecks(JSON.stringify({ checks })), checks);
  checks[0].passed = false;
  assert.equal(rows[0].passed, true, 'a retained baseline is independent of its verifier');
});

test('bad verifier reports fail closed, including partial or ambiguous evidence', () => {
  for (const input of [
    '', 'not json', null, 7, [], {}, { checks: [] }, { checks: baseline, stale: true },
    { checks: 'ok' }, { checks: new Array(1) }, { checks: [null] },
    { checks: [check('', false)] }, { checks: [check('   ', false)] },
    { checks: [check('a ', false)] }, { checks: [check('a\nb', false)] },
    { checks: [check('a', true), check('a', false)] },
    { checks: [{ id: 'a' }] }, { checks: [check('a', 1)] }, { checks: [check('a', 'false')] },
    { checks: [{ ...check('a', false), detail: 0 }] },
    { checks: [{ ...check('a', true), skipped: true }] },
    { checks: [Object.create(check('inherited', true))] },
  ]) {
    assert.throws(() => parseChecks(input), /verifier/i);
  }
  assert.throws(() => compareChecks(baseline, []), /verifier/i);
  assert.throws(() => compareChecks(baseline, baseline.concat(baseline)), /duplicate/i);
});

test('size bounds apply to UTF-8 text and direct objects', () => {
  const report = checks => ({ checks });
  const large = 'é'.repeat(8192);
  assert.equal(parseChecks(report([{ ...check('é'.repeat(256), true), detail: large }])).length, 1);
  assert.throws(() => parseChecks(report([check('é'.repeat(257), true)])), /id/i);
  assert.throws(() => parseChecks(report([{ ...check('a', true), detail: large + '!' }])), /detail/i);
  assert.throws(() => parseChecks(report(Array(10_001).fill(check('a', true)))), /10,?000/);
  assert.throws(() => parseChecks(' '.repeat(4 * 1024 * 1024) + JSON.stringify(report(baseline))), /size|large/i);
  assert.throws(() => parseChecks(report(Array.from({ length: 256 }, (_, i) =>
    ({ ...check(String(i), true), detail: large })))), /size|large/i);
});

test('check identities determine progress irrespective of ordering and details', () => {
  assert.equal(compareChecks(baseline, baseline.toReversed().map(c => ({ ...c, detail: 'new' }))).status, 'stalled');
  assert.deepEqual(compareChecks(baseline, [baseline[2], check('fix', true), baseline[0]]),
    { status: 'improved', gained: ['fix'], lost: [], missing: [], added: [] });
  const all = baseline.map(c => check(c.id, true));
  assert.equal(compareChecks(baseline, all).status, 'solved');
  assert.equal(compareChecks(all, all).status, 'solved');
});

test('a single lost check outweighs every gain even if the pass total rises', () => {
  const changed = baseline.map(c => check(c.id, !c.passed));
  assert.deepEqual(compareChecks(baseline, changed),
    { status: 'regressed', gained: ['fix', 'other'], lost: ['preserve'], missing: [], added: [] });
});

test('any change of check set blocks promotion, including an all-green replacement', () => {
  assert.equal(compareChecks(baseline, [baseline[0]]).status, 'incomparable');
  assert.equal(compareChecks(baseline, [...baseline, check('extra', true)]).status, 'incomparable');
  assert.deepEqual(compareChecks(baseline, [check('fix', true), baseline[0], check('new', true)]),
    { status: 'incomparable', gained: ['fix'], lost: [], missing: ['other'], added: ['new'] });
});

test('only consecutive, comparable failed attempts count toward switching', () => {
  assert.equal(shouldSwitch([]), false);
  assert.equal(shouldSwitch(new Array(2), 2), false);
  assert.equal(shouldSwitch(['regressed']), true);
  assert.equal(shouldSwitch(['stalled', 'regressed'], 2), true);
  for (const other of ['improved', 'solved', 'incomparable', 'error', undefined]) {
    assert.equal(shouldSwitch(['stalled', other]), false);
    assert.equal(shouldSwitch(['stalled', other, 'stalled'], 2), false);
  }
  for (const n of [0, -1, 1.5, NaN, '2']) assert.throws(() => shouldSwitch([], n), /patience/i);
});

const models = Object.freeze(['a', 'b', 'c']);
const result = (model, status, elapsedMs = 10) => ({ model, category: 'cli', status, elapsedMs });

test('ranking preserves the supplied model order without valid comparable evidence', () => {
  const solved = result('b', 'solved');
  const noise = [
    null, {}, result('d', 'solved'), result('a', 'timeout'), result('a', 'incomparable'),
    { ...solved, category: 'other' }, { ...solved, costUsd: -1 }, { ...solved, costUsd: Infinity },
    ...['10', Infinity, -1, undefined].map(elapsedMs => ({ ...solved, elapsedMs })),
  ];
  assert.deepEqual(rankModels(models, noise, 'cli'), models);
  assert.deepEqual(rankModels(models, [], 'cli'), models);
  assert.deepEqual(rankModels(models, null, 'cli'), models);
  assert.deepEqual(rankModels(models, [{ model: 'b', elapsedMs: 20, status: 'solved' }]), models);
  assert.deepEqual(rankModels([], [solved], 'cli'), []);
});

test('category ranking learns from full solves and discounts tiny samples', () => {
  const history = [result('a', 'improved'), result('b', 'solved', 100)];
  assert.deepEqual(rankModels(models, history, 'cli'), ['b', 'c', 'a']);
  assert.deepEqual(rankModels(models, history, 'other'), models);
  history.push(result('a', 'solved'), result('a', 'solved'), result('a', 'solved'), result('a', 'solved'));
  assert.deepEqual(rankModels(models, history, 'cli'), models);
  assert.deepEqual(rankModels(models, [result('a', 'regressed'), result('b', 'stalled')], 'cli'), ['c', 'a', 'b']);
});

test('ties use mean time to solve and finally the original order', () => {
  const history = [result('a', 'solved', 40), result('a', 'solved', 1), result('b', 'solved', 10),
    result('b', 'solved', 30), result('c', 'solved', 20), result('c', 'solved', 20)];
  assert.deepEqual(rankModels(models, history, 'cli'), ['b', 'c', 'a']);
});
