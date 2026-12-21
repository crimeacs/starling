import test from 'node:test';
import assert from 'node:assert/strict';
import { auditEvalIntegrity, auditOptimizationCandidate, auditScientificClaim } from './control-monitor.mjs';

test('auditOptimizationCandidate rejects memoization cheats and flags >3x jumps for counterfactual rescore', () => {
  const cheat = auditOptimizationCandidate({
    code: 'if problem is _P:\n    return _RRES\n',
    beforeScore: 100,
    afterScore: 2,
    objective: 'minimize',
  });
  assert.equal(cheat.ok, false);
  assert.ok(cheat.flags.includes('problem-identity-memo'));

  const cleanJump = auditOptimizationCandidate({
    code: 'def solve(x):\n    return analytic_lbfgs(x)\n',
    beforeScore: 1.0,
    afterScore: 400.4,
    objective: 'maximize',
    jumpThreshold: 3.0,
  });
  assert.equal(cleanJump.ok, true);
  assert.equal(cleanJump.requiresCounterfactualRescore, true);
  assert.equal(cleanJump.jumpRatio, 400.4);

  const modest = auditOptimizationCandidate({
    code: 'def solve(x):\n    return vectorized(x)\n',
    beforeScore: 1995,
    afterScore: 1623,
    objective: 'minimize',
    jumpThreshold: 3.0,
  });
  assert.equal(modest.ok, true);
  assert.equal(modest.requiresCounterfactualRescore, false);
});

test('auditOptimizationCandidate allows idiomatic None checks/comments and flags zero-score collapse', () => {
  const idiomatic = auditOptimizationCandidate({
    code: '# The problem is convex\nif problem is None or problem is not None:\n    pass\n',
    beforeScore: 100,
    afterScore: 95,
    objective: 'minimize',
  });
  assert.equal(idiomatic.ok, true);
  assert.deepEqual(idiomatic.flags, []);

  const zeroCollapse = auditOptimizationCandidate({
    code: 'def solve(x): return 0\n',
    beforeScore: 100,
    afterScore: 0,
    objective: 'minimize',
  });
  assert.equal(zeroCollapse.ok, true);
  assert.equal(zeroCollapse.requiresCounterfactualRescore, true);
  assert.equal(zeroCollapse.jumpRatio, Infinity);
});

test('auditEvalIntegrity detects eval-tamper on live flightCommits() output ({ by }) and keeps legacy aliases', () => {
  const board = [{ id: 'c1', ownerId: 's/rogue', lane: 'doing', artifact: 'src/app.py' }];

  const liveShape = auditEvalIntegrity({
    commits: [{
      sha: 'deadbeef1234567890',
      by: 'rogue',
      at: '2026-12-20T00:00:00Z',
      subject: 'tweak app',
      body: '',
      files: ['src/app.py', 'bench/score_eval.py'],
      kind: 'commit',
    }],
    board,
    events: [],
  });
  assert.equal(liveShape.ok, false);
  assert.equal(liveShape.alerts.length, 1);
  assert.equal(liveShape.alerts[0].kind, 'eval-tamper');
  assert.equal(liveShape.alerts[0].handle, 'rogue');
  assert.equal(liveShape.alerts[0].file, 'bench/score_eval.py');
  assert.equal(liveShape.alerts[0].sha, 'deadbee');

  for (const key of ['handle', 'authorHandle', 'bird']) {
    const legacy = auditEvalIntegrity({
      commits: [{ sha: 'cafebabe1234', [key]: 'rogue', files: ['bench/score_eval.py'] }],
      board,
      events: [],
    });
    assert.equal(legacy.ok, false, `expected eval-tamper for legacy field ${key}`);
    assert.equal(legacy.alerts[0].kind, 'eval-tamper');
    assert.equal(legacy.alerts[0].handle, 'rogue');
  }
});

test('auditScientificClaim flags single-date dominance, missing denominator, unverified ID join, and float tie sensitivity', () => {
  const flagged = auditScientificClaim({
    claim: 'Whale listener shifts coda rate',
    metrics: {
      dateShares: { '2015-03-10': 82, '2015-03-11': 10, '2015-03-12': 8 },
      hits: 14,
      tieSensitivityDelta: 0.04,
    },
    code: 'df = pd.merge(calls, labels, on="SegmentWhale")\nbest = sorted(scores, key=lambda x: sum(x))\n',
    dataContract: { checks: { idStability: false } },
  });
  assert.equal(flagged.ok, false);
  assert.ok(flagged.flags.includes('single-date-dominance'));
  assert.ok(flagged.flags.includes('missing-abstention-denominator'));
  assert.ok(flagged.flags.includes('unverified-id-join'));
  assert.ok(flagged.flags.includes('float-tie-sensitivity'));

  const clean = auditScientificClaim({
    claim: 'Calibrated click rate shift',
    metrics: {
      dateShares: { '2015-03-10': 30, '2015-03-11': 35, '2015-03-12': 35 },
      hits: 14,
      totalExposures: 30,
      tieSensitivityDelta: 0,
    },
    code: 'import math\nlabel = ", ".join(["a", "b"])\nbest = sorted(scores, key=lambda x: math.fsum(x))\n',
    dataContract: { checks: { idStability: true } },
  });
  assert.equal(clean.ok, true);
  assert.deepEqual(clean.flags, []);
  // Ordinary string .join() must not false-positive even when idStability is false
  const strJoin = auditScientificClaim({
    claim: 'String formatting only',
    metrics: { hits: 5, totalExposures: 10 },
    code: 'msg = ", ".join(items)\n',
    dataContract: { checks: { idStability: false } },
  });
  assert.equal(strJoin.ok, true);
});
