import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  advanceLadder,
  initLadder,
  ladderStatus,
  loadLadder,
} from './evidence-ladder.mjs';
import { detectStructuralPlateau } from '../bridge/recovery-policy.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('initLadder, advanceLadder, and ladderStatus track multi-stage dependencies and frontier', () => {
  const dir = mkdtempSync(join(tmpdir(), 'starling-ladder-'));
  try {
    const file = join(dir, 'progress.json');
    const init = initLadder({ filePath: file });
    assert.equal(init.ok, true);
    assert.equal(init.status.frontierStage, 'stage-1-hear');
    assert.equal(init.status.stages[1].blocked, true);

    advanceLadder({ filePath: file, stageId: 'stage-1-hear', checkId: 'clock-sync', passed: true, evidence: 'sync.log' });
    const after1 = advanceLadder({ filePath: file, stageId: 'stage-1-hear', checkId: 'caller-attribution', passed: true, evidence: 'attr.log' });
    assert.equal(after1.status.stages[0].complete, true);
    assert.equal(after1.status.stages[1].blocked, false);
    assert.equal(after1.status.frontierStage, 'stage-2-positive-control');

    const loaded = loadLadder(file);
    assert.equal(ladderStatus(loaded).overallPassed, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('detectStructuralPlateau triggers BOTTLENECK_PIVOT to upstream incomplete stage after K failures', () => {
  const ladder = {
    version: 1,
    stages: [
      { id: 'stage-1-hear', name: 'Hear', order: 1, dependsOn: [], checks: [{ id: 'attr', passed: false }] },
      { id: 'stage-2-pc', name: 'PC', order: 2, dependsOn: ['stage-1-hear'], checks: [{ id: 'power', passed: true }] },
      { id: 'stage-4-listener', name: 'Listener', order: 4, dependsOn: ['stage-2-pc'], checks: [{ id: 'h1', passed: false }] },
    ],
  };

  // Below threshold -> CONTINUE
  const early = detectStructuralPlateau({
    ladder,
    threshold: 3,
    attempts: [
      { stageId: 'stage-4-listener', outcome: 'failed', blockerCode: 'attribution_ambiguous' },
      { stageId: 'stage-4-listener', outcome: 'inconclusive', blockerCode: 'attribution_ambiguous' },
    ],
  });
  assert.equal(early.plateau, false);
  assert.equal(early.action, 'CONTINUE');

  // At threshold -> BOTTLENECK_PIVOT pausing stage-4-listener and targeting stage-1-hear
  const pivot = detectStructuralPlateau({
    ladder,
    threshold: 3,
    attempts: [
      { stageId: 'stage-4-listener', outcome: 'failed', blockerCode: 'attribution_ambiguous' },
      { stageId: 'stage-4-listener', outcome: 'inconclusive', blockerCode: 'attribution_ambiguous' },
      { stageId: 'stage-4-listener', outcome: 'failed', blockerCode: 'underpowered_positive_control' },
    ],
  });
  assert.equal(pivot.plateau, true);
  assert.equal(pivot.action, 'BOTTLENECK_PIVOT');
  assert.equal(pivot.pauseStage, 'stage-4-listener');
  assert.equal(pivot.targetStage, 'stage-1-hear');
  assert.equal(pivot.streak, 3);
});

test('CLI ./starling ladder init|status|advance works end-to-end', () => {
  const dir = mkdtempSync(join(tmpdir(), 'starling-ladder-cli-'));
  try {
    const file = join(dir, 'progress.json');
    const init = JSON.parse(execFileSync(process.execPath, [
      join(ROOT, 'starling'), 'ladder', 'init', '--file', file, '--json',
    ], { encoding: 'utf-8', env: { ...process.env, STARLING_PORT: '1' } }));
    assert.equal(init.ok, true);

    const adv = JSON.parse(execFileSync(process.execPath, [
      join(ROOT, 'starling'), 'ladder', 'advance', '--file', file,
      '--stage', 'stage-1-hear', '--check', 'clock-sync', '--passed', '--evidence', 'sha=1234', '--json',
    ], { encoding: 'utf-8', env: { ...process.env, STARLING_PORT: '1' } }));
    assert.equal(adv.passed, true);

    const st = JSON.parse(execFileSync(process.execPath, [
      join(ROOT, 'starling'), 'ladder', 'status', '--file', file, '--json',
    ], { encoding: 'utf-8', env: { ...process.env, STARLING_PORT: '1' } }));
    assert.equal(st.overallPassed, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
