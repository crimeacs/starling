import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { audit, parseVrp, verify } from './verify.mjs';

const raw = `NAME : X-n4-k2
TYPE : CVRP
DIMENSION : 4
CAPACITY : 4
EDGE_WEIGHT_TYPE : EUC_2D
NODE_COORD_SECTION
1 0 0
3 2 2
2 1 1
4 3 4
DEMAND_SECTION
4 3
1 0
2 2
3 2
DEPOT_SECTION
1
-1
EOF`;
const data = parseVrp(raw);

test('round each edge before summing, include depot legs and permit more than k trucks', () => {
  assert.equal(verify(data, [[1, 2], [3]]), 15);
  assert.equal(verify(data, [[1], [2], [3]]), 18);
});

test('reject broken coverage, capacity and route formats', () => {
  for (const routes of [[], [[1, 2]], [[1, 2], [3], [1]], [[1, 2, 3]], [[], [1, 2], [3]],
    [[0, 1, 2], [3]], [[1, 2], [4]], [[1.5, 2], [3]], [[1, 2], ['3']], null]) {
    assert.throws(() => verify(data, routes));
  }
});

test('validate the raw node IDs, declared counts, demands, metric and depot', () => {
  for (const [before, after] of [['4 3 4', '1 3 4'], ['2 1 1', '2 1.5 1'], ['DIMENSION : 4', 'DIMENSION : 3'],
    ['3 2\nDEPOT', '4 2\nDEPOT'], ['4 3\n1', '4 5\n1'], ['EUC_2D', 'CEIL_2D'], ['1\n-1', '2\n-1']]) {
    assert.throws(() => parseVrp(raw.replace(before, after)));
  }
});

test('trial records must agree with raw bytes, metadata, arm set, route origins and recomputed cost', t => {
  const dir = mkdtempSync(join(tmpdir(), 'verify-cvrp-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { instance } = data;
  const optimum = 15;
  const frozen = { [instance]: { optimum, sha256: createHash('sha256').update(raw).digest('hex') } };
  const routes = [[1, 2], [3]];
  const arms = Object.fromEntries(['solo', 'independent', 'pooled', 'exchange', 'homogeneous']
    .map(name => [name, { cost: 15, routes }]));
  const trial = { instance, seed: 1, optimum, arms };
  const run = () => audit(dir, dir, frozen);
  const save = (obj, suffix = '1') => writeFileSync(join(dir, instance + '-' + suffix + '.json'), JSON.stringify(obj));
  writeFileSync(join(dir, 'summary.json'), '{}');
  writeFileSync(join(dir, instance + '.vrp'), raw);
  assert.throws(run, /No X-/);
  save({ ...trial, seed: 2 }, '2');
  save(trial);
  assert.deepEqual(run(), { instances: 1, trials: 2, solutions: 10, routesChecked: 20 });
  for (const changes of [{ optimum: 10 }, { seed: -1 }, { seed: 3 }, { arms: { ...arms, pooled: undefined } },
    { arms: { ...arms, solo: { routes, cost: 14 } } },
    { arms: { ...arms, exchange: { routes, cost: 15, origins: ['one'] } } }]) {
    save({ ...trial, ...changes });
    assert.throws(run);
  }
  save(trial);
  save(trial, '2');
  assert.throws(run, /Duplicate trial/);
  writeFileSync(join(dir, instance + '.vrp'), raw + '\n');
  assert.throws(run, /digest mismatch/);
});
