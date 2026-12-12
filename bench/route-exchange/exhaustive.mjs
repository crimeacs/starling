// Usage: node exhaustive.mjs DATA_DIR > proof.json
// Exact for the improving connected components in this block, with the incumbent fixed.
// Route IDs are one-based positions in the original plan or the named proposal.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

assert.equal(process.argv.length, 3, 'Usage: node exhaustive.mjs DATA_DIR');
const raw = readFileSync(new URL('./evidence/example.json', import.meta.url), 'utf8');
const { instance, seed, block, original, proposals, merged } = JSON.parse(raw);
assert.deepEqual([instance, seed, block, proposals.length], ['X-n313-k71', 17, 3, 32]);
const input = readFileSync(join(process.argv[2], instance + '.vrp'));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
assert.equal(digest(input), 'a1aef78c8ea1c91b1145bc617c28e64ad4c09e6d5b9eae9450d0819caeffdc62',
  'Unexpected instance bytes');

// The pinned instance numbers its depot 1. The archive calls it 0.
const lines = input.toString().split('\n').map(s => s.trim());
const capacity = Number(lines.find(s => s.startsWith('CAPACITY')).split(':')[1]);
function section(name) {
  const start = lines.indexOf(name) + 1;
  return lines.slice(start, start + 313).map((line, i) => {
    const [id, ...values] = line.split(/\s+/).map(Number);
    assert.equal(id, i + 1);
    return values;
  });
}
const xy = section('NODE_COORD_SECTION'), demand = section('DEMAND_SECTION').flat();
const sum = values => values.reduce((a, b) => a + b, 0);
function price(routes) {
  return sum(routes.map(route => {
    let prev = 0, cost = 0;
    for (const v of [...route, 0]) {
      cost += Math.round(Math.hypot(xy[v][0] - xy[prev][0], xy[v][1] - xy[prev][1]));
      prev = v;
    }
    return cost;
  }));
}
function verify(routes) {
  const owner = new Map();
  routes.forEach((route, i) => {
    assert(route.length > 0, 'Empty route');
    for (const id of route) {
      assert(Number.isInteger(id) && id > 0 && id < xy.length, 'Invalid customer');
      assert(!owner.has(id), 'Duplicate customer');
      owner.set(id, i + 1);
    }
    assert(sum(route.map(id => demand[id])) <= capacity, 'Over capacity');
  });
  assert.equal(owner.size, xy.length - 1, 'Incomplete coverage');
  return owner;
}

const old = verify(original), start = price(original), scores = {}, components = [];
const sorted = ids => [...ids].sort((a, b) => a - b);
const pick = (routes, ids) => ids.map(id => routes[id - 1]);
const plans = new Map();
for (const [i, plan] of proposals.entries()) {
  const parent = 'ABCD'[i >> 3] + (i % 8 + 1), family = i < 16 ? 'Codex' : 'Claude';
  const next = verify(plan), visited = new Set(), gains = [];
  plans.set(parent, plan);
  scores[parent] = price(plan);
  let delta = 0;
  for (let route = 1; route <= original.length; route++) {
    if (visited.has(route)) continue;
    // Set iteration visits newly added routes, growing the group until it is closed.
    const before = new Set([route]), after = new Set();
    for (const id of before) {
      visited.add(id);
      for (const v of original[id - 1]) {
        const r = next.get(v);
        if (after.has(r)) continue;
        after.add(r);
        for (const u of plan[r - 1]) before.add(old.get(u));
      }
    }
    const from = sorted(before), to = sorted(after);
    const a = pick(original, from), b = pick(plan, to);
    assert.deepEqual(sorted(a.flat()), sorted(b.flat()));
    const beforeCost = price(a), afterCost = price(b), saving = beforeCost - afterCost;
    delta += saving;
    if (saving > 0) gains.push({ parent, family, from, to, customers: a.flat().length,
      beforeCost, afterCost, saving });
  }
  assert.equal(start - delta, scores[parent], parent);
  gains.forEach((c, j) => components.push({ id: parent + (gains.length > 1 ? 'ab'[j] : ''), ...c }));
}
assert.equal(components.length, 9);
const canonical = plan => plan.map(r => (r[0] > r.at(-1) ? [...r].reverse() : r).join(',')).sort();
const subsets = 2 ** components.length, feasible = [];
for (let mask = 0; mask < subsets; mask++) {
  const chosen = components.filter((_, i) => mask & (1 << i));
  const ids = chosen.flatMap(c => c.from), used = new Set(ids);
  if (used.size !== ids.length) continue;
  const plan = original.filter((_, i) => !used.has(i + 1))
    .concat(chosen.flatMap(c => pick(plans.get(c.parent), c.to)));
  verify(plan);
  const cost = price(plan);
  assert.equal(cost, start - sum(chosen.map(c => c.saving)));
  feasible.push({ cost, chosen, plan });
}
feasible.sort((a, b) => a.cost - b.cost);
assert.equal(feasible.length, 28);
const row = ({ cost, chosen }) => ({ cost, ids: chosen.map(c => c.id) });
function best(allow) {
  const valid = feasible.filter(x => x.chosen.every(allow));
  assert(valid[0].cost < valid[1]?.cost || valid.length === 1, 'Tied optimum');
  return row(valid[0]);
}
const optima = {
  all: best(() => true),
  withoutB8: best(c => c.parent !== 'B8'),
  withoutC2: best(c => c.parent !== 'C2'),
  withoutLosing: best(c => scores[c.parent] <= start),
  codexOnly: best(c => c.family === 'Codex'),
  claudeOnly: best(c => c.family === 'Claude'),
};
verify(merged);
assert.deepEqual(canonical(feasible[0].plan), canonical(merged));
assert.equal(optima.all.cost, price(merged));
assert.equal(digest(raw.replaceAll('\r\n', '\n')), '165b15a81750045d933d9cda78aadadda2e905d92268693341ccc58ed7ab32f2',
  'Unexpected proposal archive');
const bestComplete = Math.min(start, ...Object.values(scores));
console.log(JSON.stringify({ instance, seed, block, start, scores, bestComplete, components,
  subsets, compatible: feasible.length, optima, feasible: feasible.map(row) }, null, 2));
