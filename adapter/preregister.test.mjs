import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkHoldoutStatus,
  holdoutLedgerPath,
  preregisterPlan,
  spendHoldout,
} from './preregister.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('preregisterPlan hashes plan, first matching spend is confirmatory, second spend is permanently exploratory', () => {
  const dir = mkdtempSync(join(tmpdir(), 'starling-prereg-'));
  try {
    const plan = join(dir, 'plan.md');
    writeFileSync(plan, '# Frozen Hypothesis\nThreshold: p < 0.01 on post-2015-04-01 Dominica dates.\n', 'utf-8');

    const reg = preregisterPlan({
      root: dir,
      thread: '#dominica-h1',
      planPath: plan,
      holdoutId: 'dominica-post-2015-04-01',
      swarmId: 'whales2human',
      by: '@owl',
    });
    assert.equal(reg.ok, true);
    assert.equal(reg.status, 'REGISTERED');
    assert.match(reg.planSha256, /^[0-9a-f]{64}$/);
    assert.equal(reg.file, holdoutLedgerPath(dir));

    const before = checkHoldoutStatus({ root: dir, holdoutId: 'dominica-post-2015-04-01', thread: 'dominica-h1' });
    assert.equal(before.confirmatoryEligible, true);
    assert.equal(before.label, 'confirmatory');

    // Wrong thread is exploratory on read-only check
    const wrongThread = checkHoldoutStatus({ root: dir, holdoutId: 'dominica-post-2015-04-01', thread: 'other-thread' });
    assert.equal(wrongThread.confirmatoryEligible, false);
    assert.equal(wrongThread.label, 'exploratory');

    // First matching spend -> confirmatory + permanently SPENT
    const first = spendHoldout({ root: dir, holdoutId: 'dominica-post-2015-04-01', thread: 'dominica-h1', planSha256: reg.planSha256, by: 'judge' });
    assert.equal(first.status, 'SPENT');
    assert.equal(first.confirmatory, true);
    assert.equal(first.label, 'confirmatory');

    // Second spend -> permanently exploratory
    const second = spendHoldout({ root: dir, holdoutId: 'dominica-post-2015-04-01', thread: 'dominica-h1', by: 'judge2' });
    assert.equal(second.status, 'SPENT');
    assert.equal(second.confirmatory, false);
    assert.equal(second.label, 'exploratory');
    assert.equal(second.reason, 'holdout_already_spent');

    // Re-registering a spent holdout is refused
    assert.throws(() => preregisterPlan({
      root: dir,
      thread: 'dominica-h2',
      planPath: plan,
      holdoutId: 'dominica-post-2015-04-01',
    }), /already SPENT/);

    const raw = JSON.parse(readFileSync(holdoutLedgerPath(dir), 'utf-8'));
    assert.equal(raw.holdouts['dominica-post-2015-04-01'].spends.length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('unregistered holdout spend is marked SPENT and labeled exploratory', () => {
  const dir = mkdtempSync(join(tmpdir(), 'starling-prereg-unreg-'));
  try {
    const res = spendHoldout({ root: dir, holdoutId: 'unreg-split', thread: 't1', by: 'jay' });
    assert.equal(res.status, 'SPENT');
    assert.equal(res.confirmatory, false);
    assert.equal(res.label, 'exploratory');
    assert.equal(res.reason, 'unregistered_holdout');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI ./starling ams preregister writes .starling/holdouts.json and outputs JSON', () => {
  const dir = mkdtempSync(join(tmpdir(), 'starling-prereg-cli-'));
  try {
    const plan = join(dir, 'plan.md');
    writeFileSync(plan, 'Frozen plan v1\n', 'utf-8');
    const out = execFileSync(process.execPath, [
      join(ROOT, 'starling'),
      'ams', 'preregister',
      '--thread', 'cli-t1',
      '--plan', plan,
      '--holdout', 'split-2026',
      '--root', dir,
      '--json',
    ], { encoding: 'utf-8', env: { ...process.env, STARLING_PORT: '1' } });
    const parsed = JSON.parse(out);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.holdoutId, 'split-2026');
    assert.equal(parsed.status, 'REGISTERED');
    assert.match(parsed.planSha256, /^[0-9a-f]{64}$/);
    // Prototype keys must be rejected
    assert.throws(() => checkHoldoutStatus({ root: dir, holdoutId: 'toString' }), /Invalid holdout split id/);
    assert.throws(() => spendHoldout({ root: dir, holdoutId: 'constructor' }), /Invalid holdout split id/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
