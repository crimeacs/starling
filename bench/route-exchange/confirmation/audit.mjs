// Additional cross-check, separate from the frozen Python analysis.
// Reuse only the case generator and the existing independent CVRP scorer.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { verify } from '../verify.mjs';

const dir = resolve(process.argv[2] || import.meta.dirname);
const records = name => readFileSync(join(dir, name), 'utf8').trim().split('\n').map(line=>JSON.parse(line));
const trials = records('trials.jsonl');
const summary = JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf8'));
const data = JSON.parse(execFileSync('python3', ['-B', '-c',
  'import study; print(study.compact([[name,q,pts] for name,_,q,pts in study.cases()]))'],
  {cwd:import.meta.dirname, encoding:'utf8'}));
const arms = ['filtered','merge','serial','solo','winner'];
assert.equal(data.length, 120);
assert.equal(trials.length, 360);
let plans = 0;
for (const [i,[name, capacity, pts]] of data.entries()) {
  const instance = {capacity, coordinates:pts.map(([x,y])=>[x,y]), demands:pts.map(p=>p[2])};
  for (const [j,seed] of [11,47,83].entries()) {
    const row = trials[i*3+j];
    assert.equal(row.case, name);
    assert.equal(row.seed, seed);
    assert.deepEqual(Object.keys(row.arms).sort(), arms);
    for (const key of arms) {
      const r = row.arms[key];
      assert.equal(r.proposals,384);
      assert.equal(verify(instance, r.routes),r.cost);
      plans++;
    }
  }
}
assert.equal(plans, summary.verifiedPlans);
const sum = xs=>xs.reduce((a,b)=>a+b,0);
const mean = xs=>sum(xs)/xs.length;
// Obtain the exact resampling indices from Python's standard PRNG. Derive
// the studentized pivots in JS via sums of squares rather than centered sums.
const draws = 50000;
assert.equal(summary.draws, draws);
const indices = execFileSync('python3', ['-B', '-c',
  'import sys,random; g=random.Random(2026121201); sys.stdout.buffer.write(bytes(int(g.random()*10) for _ in range(6000000)))'],
  {maxBuffer:7000000});
assert.equal(indices.length, draws*120);
function checkBootstrap(savings, result) {
  const cells = data.map((_,i)=>mean(savings.slice(3*i,3*i+3)));
  function estimate(start) {
    let total = 0, variance = 0;
    for (let offset = 0; offset < 120; offset += 10) {
      let s = 0, squares = 0;
      for (let j = 0; j < 10; j++) {
        const x = cells[offset+(start < 0 ? j : indices[start+offset+j])];
        s += x;
        squares += x*x;
      }
      total += s;
      variance += (squares-s*s/10)/90;
    }
    return [total/120, Math.sqrt(variance)/12];
  }
  const [m,se] = estimate(-1);
  const pivots = new Float64Array(draws);
  let left = 0, right = 0;
  for (let i=0; i<draws; i++) {
    const [value,s] = estimate(120*i);
    const z = (value-m)/s;
    pivots[i] = z;
    if (z<=m/se) left++;
    if (z>=m/se) right++;
  }
  pivots.sort();
  assert(Math.abs(result.ci95Pct[0]-(m-se*pivots[48750])) < 1e-10);
  assert(Math.abs(result.ci95Pct[1]-(m-se*pivots[1249])) < 1e-10);
  assert.equal(result.bootstrapP, Math.min(1, 2*(1+Math.min(left,right))/(draws+1)));
}
for (const base of arms) {
  const rows = trials.map(t=>t.arms[base]);
  for (const [k,v] of Object.entries(summary.totals[base])) {
    assert(Math.abs(v-sum(rows.map(r=>r[k])))<1e-6);
  }
  if (base === 'merge') continue;
  const diff = rows.map((r,i)=>r.cost-trials[i].arms.merge.cost);
  const means = data.map((_,i)=>sum(diff.slice(3*i,3*i+3)));
  const result = summary.mergeVs[base];
  assert.equal(result.wins,means.filter(d=>d>0).length);
  assert.equal(result.losses,means.filter(d=>d<0).length);
  assert.equal(result.ties,means.filter(d=>d===0).length);
  const savings = diff.map((d,i)=>100*d/rows[i].cost);
  assert(Math.abs(result.meanSavingPct-mean(savings))<1e-12);
  checkBootstrap(savings, result);
}
console.log('Independently checked',plans,'final route plans, paired means, case counts, totals, bootstrap intervals and p-values.');
