// Usage: node exhaustive.test.mjs DATA_DIR
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseVrp, verify } from './verify.mjs';

const dir = process.argv[2];
assert(dir, 'Usage: node exhaustive.test.mjs DATA_DIR');
const result = JSON.parse(execFileSync(process.execPath, [join(import.meta.dirname, 'exhaustive.mjs'), dir]));
const raw = JSON.parse(readFileSync(new URL('./evidence/example.json', import.meta.url)));
const input = parseVrp(readFileSync(join(dir, raw.instance + '.vrp'), 'utf8'));
const plans = Object.fromEntries(raw.proposals.map((plan, i) => ['ABCD'[Math.floor(i / 8)] + (i % 8 + 1), plan]));
assert.equal(result.start, verify(input, raw.original));
for (const [name, plan] of Object.entries(plans)) assert.equal(result.scores[name], verify(input, plan));
assert.equal(result.bestComplete, 96068);
assert.equal(result.subsets, 512);
assert.equal(result.feasible.length, 28);
const seen = new Set();
for (const { ids, cost } of result.feasible) {
  const selected = ids.map(id => result.components.find(c => c.id === id));
  const removed = selected.flatMap(c => c.from);
  const plan = raw.original.filter((_, i) => !removed.includes(i + 1));
  for (const c of selected) plan.push(...c.to.map(i => plans[c.parent][i - 1]));
  assert.equal(verify(input, plan), cost);
  seen.add(JSON.stringify(plan.map(r => r[0] < r.at(-1) ? r : r.toReversed()).sort()));
}
assert.equal(seen.size, 28);
assert.deepEqual(result.optima, {
  all: { cost: 95884, ids: ['B8', 'C2'] },
  withoutB8: { cost: 95890, ids: ['B5', 'C2'] },
  withoutC2: { cost: 95914, ids: ['B4', 'B8'] },
  withoutLosing: { cost: 95920, ids: ['B4', 'B5'] },
  codexOnly: { cost: 95914, ids: ['B4', 'B8'] },
  claudeOnly: { cost: 95949, ids: ['C2'] },
});
console.log('Verified 32 proposals, 28 distinct feasible plans and 6 restricted or unrestricted optima.');
