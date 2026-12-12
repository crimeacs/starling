// Check the additional guard's output on the exact held-out cohort.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseVrp } from './verify.mjs';
import { check } from './holdout.mjs';
import { compare } from './stats.mjs';

const [data, original, alternative] = process.argv.slice(2);
if (!alternative) throw new Error('Usage: node counterfactual.mjs DATA FOLLOWUP ABLATION');
const read = p => JSON.parse(readFileSync(p,'utf8'));
const frozen = read(join(import.meta.dirname,'heldout.json'));
const trials = Object.keys(frozen).flatMap(name=>{
  const raw=readFileSync(join(data,name+'.vrp'));
  assert.equal(createHash('sha256').update(raw).digest('hex'),frozen[name].sha256);
  const input=parseVrp(raw.toString());
  return [17,43,97].map(seed=>{
    const file=name+'-'+seed+'.json';
    const trial=read(join(original,file)), filtered=read(join(alternative,file));
    assert.equal(trial.seed,seed);
    assert.equal(filtered.seed,seed);
    assert.equal(filtered.instance,name);
    assert.equal(filtered.optimum,trial.optimum);
    check(input,trial);
    check(input,{...trial, arms:{...trial.arms, merge:filtered.arm}});
    assert.equal(filtered.arm.losingSplices,0);
    trial.arms.filtered=filtered.arm;
    return trial;
  });
});
const tally = fn=>trials.filter(t=>fn(t.arms.merge,t.arms.filtered)).length;
console.log(JSON.stringify({
  ...compare(trials,'merge','filtered'),
  trialWins:tally((a,b)=>a.cost<b.cost), trialTies:tally((a,b)=>a.cost===b.cost),
  trialLosses:tally((a,b)=>a.cost>b.cost),
  lostPlanWitnesses:tally(a=>a.witness?.components.some(c=>c.parentCost>a.witness.original)),
  totalFilteredCpuMs:trials.reduce((sum,t)=>sum+t.arms.filtered.cpuMs,0),
},null,2));
