import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluate, paired, usage } from './score.mjs';

const checks = (...values) => values.map((passed, i) => ({ id: 'case/' + i, passed }));
const before = { checks: checks(true, false, false), passed: 1 };
const grade = values => ({ sha256: 'test', checks: checks(...values) });

test('a higher score with a regression stays ineligible', () => {
  const report = evaluate(before, grade([false, true, true]), 'test');
  assert.equal(report.status, 'regressed');
  assert.equal(report.gained, 2);
  assert.equal(report.lost, 1);
  assert.equal(report.passed, 2);
  assert.equal(evaluate(before, grade([true, true, false]), 'test').status, 'improved');
  assert.equal(evaluate(before, grade([true, true, true]), 'test').status, 'solved');
});

test('missing, invalid and truncated evaluations do not count as solves or leak verifier errors', () => {
  assert.equal(evaluate(before, null).status, 'invalid');
  assert.equal(evaluate(before, null, 'test').reason, 'missing_grade');
  assert.equal(evaluate(before, grade([true]), 'test').reason, 'incomparable_checks');
  assert.equal(evaluate(before, grade([]), 'test').reason, 'malformed_checks');
  const error = { sha256: 'test', checks: [], error: 'private data, exit -24' };
  assert.deepEqual(evaluate(before, error, 'test'), { sha256: 'test', status: 'invalid', reason: 'timeout' });
  assert.throws(() => evaluate(before, grade([true, true, true]), 'stale'), /hash mismatch/);
  assert.throws(() => evaluate(before, grade([true, true, true])), /unsubmitted/);
});

test('paired comparison keeps invalid submissions in the denominator and identifies the overlap', () => {
  const solved = { status: 'solved' }, missed = { status: 'improved' }, invalid = { status: 'invalid' };
  const { pairs, venn } = paired([
    { id: 1, continue: solved, fresh: solved, switch: invalid },
    { id: 2, continue: missed, fresh: missed, switch: solved },
    { id: 3, continue: solved, fresh: solved, switch: solved },
    { id: 4, continue: invalid, fresh: missed, switch: missed },
  ]);
  assert.deepEqual(venn, { 'continue+fresh': [1], switch: [2], 'continue+fresh+switch': [3], none: [4] });
  assert.deepEqual(pairs.fresh_switch, { left: 'fresh', right: 'switch', both: [3],
    leftOnly: [1], rightOnly: [2], neither: [4], rightMinusLeft: 0, invalidEither: [1] });
  assert.equal(pairs.continue_fresh.rightMinusLeft, 0);
});

test('unavailable cost or token data stays unknown, not zero', () => {
  const result = usage([
    { elapsedMs: 300, costUsd: 0, tokens: { input: 0, output: 50 } },
    { elapsedMs: 100, costUsd: null, tokens: { input: null, output: 75 } },
  ]);
  assert.equal(result.costUsd, null);
  assert.deepEqual(result.tokens, { input: null, output: 125 });
  assert.equal(result.elapsedMs, 400);
});
