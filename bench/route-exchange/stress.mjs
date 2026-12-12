// Extra private-search proposals. The shared treatment is unchanged.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { audit, parseVrp, verify } from './verify.mjs';
import { compare, checkTrial } from './stats.mjs';

const [data, results, extra] = process.argv.slice(2);
if (!extra) throw new Error('Usage: node stress.mjs DATA RESULTS EXTRA');
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const frozen = read(join(import.meta.dirname, 'instances.json'));
audit(data, results, frozen);
const trials = Object.keys(frozen).flatMap(name => {
  const instance = parseVrp(readFileSync(join(data,name+'.vrp'),'utf8'));
  return [17,43,97].map(seed => {
    const file = name+'-'+seed+'.json';
    const record = read(join(results,file));
    checkTrial(record);
    const extended = read(join(extra,file));
    assert.equal(extended.instance,name);
    assert.equal(extended.seed,seed);
    assert.equal(extended.optimum,frozen[name].optimum);
    const arm = extended.arms.independent;
    assert.equal(arm.proposals,768);
    assert.equal(arm.cost,verify(instance,arm.routes));
    assert(arm.cost >= extended.optimum && arm.cost <= arm.bestProposal);
    assert.equal(arm.laneCosts.length,4);
    assert.equal(arm.cost,Math.min(...arm.laneCosts));
    assert(Number.isFinite(arm.cpuMs) && arm.cpuMs>0);
    record.arms.doubled=arm;
    return record;
  });
});
const sum = key => trials.reduce((s,t)=>s+t.arms[key].cpuMs,0);
console.log(JSON.stringify({
  exchangeVsDoubled:compare(trials,'exchange','doubled'),
  doubledVsPrivate:compare(trials,'doubled','independent'),
  totalCpuMs:{exchange:sum('exchange'),independent:sum('independent'),doubled:sum('doubled')},
},null,2));
