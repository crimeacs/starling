import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildBlindFirstTurn1Prompt, buildBlindFirstTurn2Prompt, buildBreakthroughDispatchPrompt, compareChecks, compareScalar, computeStretchTarget, detectOptimizationPlateau, parseChecks, parsePlateauReferee, parseReport, promoteIsolatedNiche, rankBreedableCandidates, rankModels, selectBreakthroughWave, selectWaveRoles, shouldSwitch, structuralDistance, updateQualityDiversityArchive } from './recovery-policy.mjs';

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

test('parseReport validates optional finite score while preserving strict check parsing', () => {
  const ok = parseReport({ checks: [check('v', true)], score: 1200.5 }, { requireScore: true });
  assert.equal(ok.score, 1200.5);
  assert.equal(ok.checks.length, 1);
  assert.equal(parseReport({ checks: [check('v', true)] }).score, null);
  assert.throws(() => parseReport({ checks: [check('v', true)] }, { requireScore: true }), /score/i);
  assert.throws(() => parseReport({ checks: [check('v', true)], score: NaN }, { requireScore: true }), /score/i);
  assert.throws(() => parseReport({ checks: [check('v', true)], score: 10, extra: 1 }), /verifier/i);
});

test('compareScalar enforces hard check validity before ranking scalar scores', () => {
  const valid = score => ({ checks: [check('a', true), check('b', true)], score });
  const broken = score => ({ checks: [check('a', true), check('b', false)], score });
  assert.equal(compareScalar(valid(1000), valid(900), 'minimize').status, 'improved');
  assert.equal(compareScalar(valid(1000), valid(900), 'minimize', 920).status, 'solved');
  assert.equal(compareScalar(valid(1000), valid(1000), 'minimize').status, 'stalled');
  assert.equal(compareScalar(valid(1000), valid(1050), 'minimize').status, 'regressed');
  assert.equal(compareScalar(valid(1000), broken(100), 'minimize').status, 'regressed');
  assert.equal(compareScalar(broken(1000), valid(1500), 'minimize').status, 'improved');
  assert.equal(compareScalar(valid(10), valid(12), 'maximize', 12).status, 'solved');
});

test('computeStretchTarget computes stateless numeric stretch targets', () => {
  assert.equal(computeStretchTarget(1000, 'minimize', 0.05), 950);
  assert.equal(computeStretchTarget(1000, 'maximize', 0.1), 1100);
  assert.equal(computeStretchTarget(0, 'minimize', 0.05), -0.05);
  assert.throws(() => computeStretchTarget(1000, 'minimize', 0), /tier/i);
  assert.throws(() => computeStretchTarget(1000, 'minimize', 1), /tier/i);
});

test('parsePlateauReferee enforces Two-Gate qualitative reset bar (>= 80)', () => {
  const reset = parsePlateauReferee('```json\n{"calibrated":true,"lockedIn":true,"decision":"RESET","plateauScore":85,"reason":"local sweep"}\n```');
  assert.equal(reset.shouldReset, true);
  assert.equal(parsePlateauReferee('{"calibrated":true,"lockedIn":true,"decision":"RESET","plateauScore":79}').shouldReset, false);
  assert.equal(parsePlateauReferee('{"calibrated":false,"lockedIn":true,"decision":"RESET","plateauScore":95}').shouldReset, false);
  assert.equal(parsePlateauReferee('{"calibrated":true,"lockedIn":false,"decision":"CONTINUE","plateauScore":20}').shouldReset, false);
  assert.throws(() => parsePlateauReferee('{"decision":"RESET"}'), /referee/i);
});

test('detectOptimizationPlateau triggers clean-reset-amnesia on local ceiling while target unmet', () => {
  const stalled = detectOptimizationPlateau([964, 908, 900, 888, 887, 886, 885, 885, 884, 885], {
    objective: 'minimize', targetScore: 854, window: 5, minImprovementPct: 0.5,
  });
  assert.equal(stalled.plateau, true);
  assert.equal(stalled.action, 'clean-reset-amnesia');
  assert.equal(stalled.best, 884);
  assert.equal(stalled.stretchTargets.length, 3);
  assert.ok(stalled.stretchTargets[0] < 884);

  const climbing = detectOptimizationPlateau([964, 938, 908, 900, 891, 885], {
    objective: 'minimize', targetScore: 854, window: 5, minImprovementPct: 0.5,
  });
  assert.equal(climbing.plateau, false);
  assert.equal(climbing.action, 'continue');

  const done = detectOptimizationPlateau([964, 900, 885, 854, 854, 854, 854, 854], {
    objective: 'minimize', targetScore: 854, window: 5,
  });
  assert.equal(done.plateau, false);
  assert.equal(done.action, 'done');
});

test('updateQualityDiversityArchive preserves distinct structural niches alongside global best', () => {
  const gatherCode = 'def kernel():\n  for r in range(16):\n    load_offset(addr, idx)\n    valu_hash(val)\n';
  const gatherPolish = 'def kernel():\n  for r in range(16):\n    load_offset(addr, idx)\n    valu_hash(val)\n    pack_bundle()\n';
  const muxCode = 'def mux_kernel():\n  binary_tree_vselect(root, left_child, right_child, parity_mask)\n  software_pipeline_interleave(stage_a, stage_b)\n';

  assert.ok(structuralDistance(gatherCode, muxCode) >= 0.30);
  let arch = updateQualityDiversityArchive([], { id: 'a', score: 1995, code: gatherCode }, { objective: 'minimize', maxNiches: 3 });
  arch = updateQualityDiversityArchive(arch, { id: 'b', score: 1771, code: gatherPolish }, { objective: 'minimize', maxNiches: 3 });
  // Unpolished mux tree (2100 > 1771) is structurally distinct -> protected in Niche 1!
  arch = updateQualityDiversityArchive(arch, { id: 'c', score: 2100, code: muxCode }, { objective: 'minimize', maxNiches: 3 });
  assert.equal(arch.length, 2);
  assert.equal(arch[0].id, 'b');
  assert.equal(arch[1].id, 'c');

  // Counterfactual: null/"" scores are ignored; maxNiches=1 never crashes.
  const same = updateQualityDiversityArchive(arch, { id: 'bad1', score: null, code: 'x' });
  assert.equal(same.length, 2);
  const same2 = updateQualityDiversityArchive(arch, { id: 'bad2', score: '', code: 'x' });
  assert.equal(same2.length, 2);
  const one = updateQualityDiversityArchive([{ id: 'b', score: 1771, code: gatherPolish }], { id: 'better', score: 1500, code: muxCode }, { maxNiches: 1 });
  assert.equal(one.length, 1);
  assert.equal(one[0].id, 'better');
});

test('selectWaveRoles splits Gen 2+ 50/50 and triggers Grave Digger + Forbidden-Assumption only on plateau', () => {
  const gen1 = selectWaveRoles({ numAgents: 8, generation: 1, plateau: false, splitAmnesia: true });
  assert.equal(gen1.some(r => r.role === 'grave_digger'), false);

  const gen2Plateau = selectWaveRoles({ numAgents: 8, generation: 2, plateau: true, splitAmnesia: true });
  assert.equal(gen2Plateau.filter(r => r.mode === 'code-only').length, 4);
  assert.equal(gen2Plateau.filter(r => r.mode === 'board-connected').length, 4);
  assert.equal(gen2Plateau.some(r => r.role === 'grave_digger'), true);
  assert.equal(gen2Plateau.some(r => r.role === 'forbidden_assumption'), true);
});

test('updateQualityDiversityArchive ranks non-global niches by opFloor and lowers distance threshold for >25KB kernels', () => {
  const basePad = 'x = 1\n'.repeat(4500); // >25KB
  const seed = basePad + 'def kernel_a():\n  gather_load()\n  hash_stage_old()\n';
  const polish = basePad + 'def kernel_a():\n  gather_load()\n  hash_stage_old()\n  tweak()\n';
  const lowFloorMutant = basePad + 'def kernel_b():\n  binary_mux_vselect()\n  algebraic_hash_fusion()\n  unroll_4x()\n';
  const highFloorMutant = basePad + 'def kernel_c():\n  different_loop_tile()\n  prefetch_buffer()\n  scalar_fallback()\n';

  let arch = updateQualityDiversityArchive([], { id: 'seed', score: 882, opFloor: 876, code: seed }, { objective: 'minimize', maxNiches: 2 });
  // Lower raw cycles (920) but worse opFloor (890) vs higher raw cycles (960) with breakthrough opFloor (840)!
  arch = updateQualityDiversityArchive(arch, { id: 'high-floor', score: 920, opFloor: 890, code: highFloorMutant }, { objective: 'minimize', maxNiches: 2, largeMinDistance: 0.01 });
  arch = updateQualityDiversityArchive(arch, { id: 'low-floor', score: 960, opFloor: 840, code: lowFloorMutant }, { objective: 'minimize', maxNiches: 2, largeMinDistance: 0.01 });
  assert.equal(arch.length, 2);
  assert.equal(arch[0].id, 'seed'); // Slot 0 stays global best by raw score (882)
  assert.equal(arch[1].id, 'low-floor'); // Slot 1 keeps opFloor=840 over opFloor=890 despite 960 > 920 cycles!
  // Polishing Niche 1 into a new global best (850 < 882) must promote to Slot 0 even if opFloor (845) > 840!
  arch = updateQualityDiversityArchive(arch, { id: 'n1-breakthrough', score: 850, opFloor: 845, code: lowFloorMutant }, { objective: 'minimize', maxNiches: 2, largeMinDistance: 0.01 });
  assert.equal(arch[0].id, 'n1-breakthrough');
  assert.equal(arch[0].score, 850);
  // Identical/near-identical polish does not displace seed unless score improves
  arch = updateQualityDiversityArchive(arch, { id: 'polish', score: 890, opFloor: 876, code: polish }, { objective: 'minimize', maxNiches: 2 });
  assert.equal(arch[0].id, 'n1-breakthrough');
});

test('promoteIsolatedNiche blocks N0 artifact contamination and collapse while allowing one-way distinct or superior promotion', () => {
  const n0Code = 'def kernel_n0():\n  gather_table()\n  hash_ten_ops()\n';
  const distinctCode = 'def kernel_n2():\n  simd_lut_fusion()\n  cross_round_carry()\n';
  const base = updateQualityDiversityArchive([], { id: 'n0', score: 882, artifactPath: '/tmp/best_882.py', code: n0Code }, { objective: 'minimize', maxNiches: 3 });

  // Contamination: copying N0's artifactPath must be rejected even with same score.
  const contam = promoteIsolatedNiche(base, { id: 'n2-copy', score: 882, artifactPath: '/tmp/best_882.py', code: n0Code }, { objective: 'minimize' });
  assert.equal(contam.promoted, false);
  assert.equal(contam.reason, 'n0_artifact_contamination');

  // Collapse: near-identical code with worse score must be rejected.
  const collapsed = promoteIsolatedNiche(base, { id: 'n2-tweak', score: 890, artifactPath: '/tmp/n2_tweak.py', code: n0Code + '  x = 1\n' }, { objective: 'minimize' });
  assert.equal(collapsed.promoted, false);
  assert.equal(collapsed.reason, 'collapsed_to_n0');

  // Distinct clean-slate niche promotes into Slot 1.
  const distinct = promoteIsolatedNiche(base, { id: 'n2-fresh', score: 1647, artifactPath: '/tmp/n2_fresh.py', code: distinctCode }, { objective: 'minimize' });
  assert.equal(distinct.promoted, true);
  assert.equal(distinct.archive.length, 2);
  assert.equal(distinct.archive[1].id, 'n2-fresh');

  // Strictly better score promotes to Slot 0 regardless of structural distance.
  const win = promoteIsolatedNiche(distinct.archive, { id: 'n2-win', score: 850, artifactPath: '/tmp/n2_win.py', code: n0Code }, { objective: 'minimize' });
  assert.equal(win.promoted, true);
  assert.equal(win.archive[0].id, 'n2-win');

  // Non-competitive tied score without summary/artifactPath must NOT report false-positive promoted: true.
  const tiedBase = updateQualityDiversityArchive(
    updateQualityDiversityArchive([], { id: 'a0', score: 800, code: n0Code }, { objective: 'minimize', maxNiches: 2 }),
    { id: 'a1', score: 1000, code: distinctCode },
    { objective: 'minimize', maxNiches: 2 },
  );
  const tied = promoteIsolatedNiche(tiedBase, { id: 'a2', score: 1000, code: 'def kernel_other():\n  bar_baz_qux()\n' }, { objective: 'minimize', maxNiches: 2 });
  assert.equal(tied.promoted, false);
  assert.equal(tied.reason, 'not_competitive');
});

test('buildBlindFirstTurn1Prompt and buildBlindFirstTurn2Prompt enforce 2-turn anti-herding separation', () => {
  const t1 = buildBlindFirstTurn1Prompt('Find the minimum value of x^2 + 2x + 5.');
  assert.match(t1, /TURN 1 OF 2/);
  assert.match(t1, /Find the minimum value/);
  assert.doesNotMatch(t1, /6561/);

  const t2 = buildBlindFirstTurn2Prompt({
    taskPrompt: 'Find the minimum value of x^2 + 2x + 5.',
    independentAnswer: '4 at x = -1',
    peerFindings: ['', '  ', 'Scout claims answer is 6561', ...Array(10).fill('')],
  });
  assert.match(t2, /TURN 2 OF 2/);
  assert.match(t2, /4 at x = -1/);
  assert.match(t2, /1\. Scout claims answer is 6561/);
  assert.doesNotMatch(t2.split('Rules:')[0], /(^|\n)(2|3|10)\./);
  assert.match(t2, /Keep your Turn 1 answer unless/);
});

test('v0.5.4: rankBreedableCandidates prioritizes sub-frontier opFloor with smallest scheduling gap over raw runner-ups', () => {
  const cands = [
    { id: 'polish-878', score: 878, opFloor: 877.5 }, // opFloor does NOT beat 877 -> excluded
    { id: 'deep-864', score: 1030, opFloor: 864.0 },  // beats 877 floor, large gap 166
    { id: 'late-880', score: 880, opFloor: 873.33 },  // beats 877 floor, small gap 6.67 -> #1!
  ];
  const ranked = rankBreedableCandidates(cands, 877, { objective: 'minimize', maxGap: 25 });
  assert.deepEqual(ranked.map(c => c.id), ['late-880', 'deep-864']);
  assert.equal(ranked[0].nearTerm, true);
  assert.equal(ranked[0].gap, 6.67);
  assert.equal(ranked[1].nearTerm, false);
});

test('v0.5.4: selectBreakthroughWave pairs breed_low_floor + alien_clean_slate + schedule_deep_floor with proofs disabled', () => {
  const archive = [
    { id: 'late-880', score: 880, opFloor: 873.33, artifactPath: '/tmp/late_880.py' },
    { id: 'deep-864', score: 1030, opFloor: 864.0, artifactPath: '/tmp/deep_864.py' },
  ];
  const wave2 = selectBreakthroughWave({ numAgents: 2, globalBest: { score: 877 }, archive });
  assert.deepEqual(wave2.map(w => w.track), ['breed_low_floor', 'alien_clean_slate']);
  assert.equal(wave2[0].seed.id, 'late-880');
  assert.equal(wave2.every(w => w.allowProofs === false), true);

  const wave3 = selectBreakthroughWave({ numAgents: 3, globalBest: { score: 877 }, archive });
  assert.deepEqual(wave3.map(w => w.track), ['breed_low_floor', 'alien_clean_slate', 'schedule_deep_floor']);
  assert.equal(wave3[2].seed.id, 'deep-864');

  const pBreed = buildBreakthroughDispatchPrompt({ track: 'breed_low_floor', goal: 'Break <855', seed: wave2[0].seed });
  assert.match(pBreed, /NO IMPOSSIBILITY OR LOWER-BOUND PROOFS/);
  assert.match(pBreed, /\/tmp\/late_880\.py/);

  const pAlien = buildBreakthroughDispatchPrompt({ track: 'alien_clean_slate', goal: 'Break <855', forbiddenMenu: 'static {T,G,b,B}' });
  assert.match(pAlien, /ALIEN CLEAN-SLATE/);
  assert.match(pAlien, /static \{T,G,b,B\}/);

  // schedule_deep_floor prompt + fallback when seed is missing or track is whitespace
  const pDeep = buildBreakthroughDispatchPrompt({ track: 'schedule_deep_floor', goal: 'Break <855', seed: wave3[2].seed });
  assert.match(pDeep, /BREAKTHROUGH WAVE \(SCHEDULE_DEEP_FLOOR\)/);
  assert.match(pDeep, /\/tmp\/deep_864\.py/);
  const pFallback = buildBreakthroughDispatchPrompt({ track: 'breed_low_floor', goal: 'Break <855', seed: null });
  assert.match(pFallback, /BREAKTHROUGH WAVE \(ALIEN_CLEAN_SLATE\)/);
  const pBlankTrack = buildBreakthroughDispatchPrompt({ track: '   ', goal: 'Break <855' });
  assert.match(pBlankTrack, /BREAKTHROUGH WAVE \(ALIEN_CLEAN_SLATE\)/);

  // objective: 'maximize' + rounding boundary + empty/invalid inputs
  const maxRanked = rankBreedableCandidates([
    { id: 'low', score: 95, opFloor: 98 },
    { id: 'near', score: 90, opFloor: 105 },
    { id: 'deep', score: 60, opFloor: 120 },
    { id: 'bad', score: NaN, opFloor: 130 },
  ], 100, { objective: 'maximize', maxGap: 25 });
  assert.deepEqual(maxRanked.map(c => c.id), ['near', 'deep']);
  assert.deepEqual(rankBreedableCandidates(null, 100), []);
  assert.deepEqual(rankBreedableCandidates([{ score: 80, opFloor: 90 }], NaN), []);

  // Distinct deepestFloor when id is undefined + numAgents >= 4 with and without breedable candidates
  const noIdWave = selectBreakthroughWave({
    numAgents: 5,
    globalBest: { score: 877 },
    archive: [
      { score: 880, opFloor: 873.33, artifactPath: '/tmp/late_880.py' },
      { score: 1030, opFloor: 864.0, artifactPath: '/tmp/deep_864.py' },
    ],
  });
  assert.equal(noIdWave[2].track, 'schedule_deep_floor');
  assert.equal(noIdWave[2].seed.artifactPath, '/tmp/deep_864.py');
  assert.equal(noIdWave.filter(w => w.track === 'alien_clean_slate').every(w => w.seed === null), true);

  const emptyWave = selectBreakthroughWave({ numAgents: 4, globalBest: { score: 877 }, archive: [] });
  assert.equal(emptyWave.length, 4);
  assert.equal(emptyWave.every(w => w.track === 'alien_clean_slate' && w.seed === null), true);

  // Non-finite numAgents safely clamps to 1 (no infinite loop)
  assert.equal(selectBreakthroughWave({ numAgents: Infinity, globalBest: null, archive: [] }).length, 1);
});

test('v0.5.5: selectBreakthroughWave allocates cross-provider literature_scout tracks with web + scibot tools without starving builders', () => {
  const archive = [
    { id: 'late-880', score: 880, opFloor: 873.33, artifactPath: '/tmp/late_880.py' },
    { id: 'deep-864', score: 1030, opFloor: 864.0, artifactPath: '/tmp/deep_864.py' },
  ];
  // n=1: never starves the sole builder slot
  const w1 = selectBreakthroughWave({ numAgents: 1, globalBest: { score: 877 }, archive, includeLiteratureScout: true });
  assert.deepEqual(w1.map(w => w.track), ['breed_low_floor']);

  // n=4: 2 builders + 2 cross-provider literature scouts (claude + codex)
  const w4 = selectBreakthroughWave({ numAgents: 4, globalBest: { score: 877 }, archive, includeLiteratureScout: true });
  assert.deepEqual(w4.map(w => w.track), ['breed_low_floor', 'alien_clean_slate', 'literature_scout', 'literature_scout']);
  assert.deepEqual(w4.slice(2).map(w => w.provider), ['claude', 'codex']);
  assert.equal(w4.slice(2).every(w => w.seed === null && w.allowProofs === false && w.tools.includes('scibot') && w.tools.includes('web_search')), true);

  // n=5: includes schedule_deep_floor + 2 cross-provider scouts
  const w5 = selectBreakthroughWave({ numAgents: 5, globalBest: { score: 877 }, archive, includeLiteratureScout: true });
  assert.deepEqual(w5.map(w => w.track), ['breed_low_floor', 'alien_clean_slate', 'schedule_deep_floor', 'literature_scout', 'literature_scout']);

  // Literature scout prompt wires native web search + scibot CLI
  const pScout = buildBreakthroughDispatchPrompt({
    track: 'literature_scout',
    goal: 'Break <855',
    scoutProvider: 'claude',
    forbiddenMenu: 'generic 1000-cyc blogs',
  });
  assert.match(pScout, /BREAKTHROUGH WAVE \(LITERATURE_SCOUT\)/);
  assert.match(pScout, /scibot search/);
  assert.match(pScout, /native web search/);
  assert.match(pScout, /generic 1000-cyc blogs/);
});
