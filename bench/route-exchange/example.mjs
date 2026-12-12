// Verify a block against all 32 raw submissions, without invoking the search engine.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { parseVrp, verify } from './verify.mjs';
import { check } from './holdout.mjs';
const read = p=>JSON.parse(readFileSync(p,'utf8'));
const [dir, follow]=process.argv.slice(2);
const raw=read(join(import.meta.dirname,'evidence/example.json'));
const {instance,seed,block}=raw;
const bytes=readFileSync(join(dir,instance+'.vrp'));
assert.equal(createHash('sha256').update(bytes).digest('hex'),
             read(join(import.meta.dirname,'heldout.json'))[instance].sha256);
const data=parseVrp(bytes.toString());
const trial=read(join(follow,instance+'-'+seed+'.json'));
check(data,trial);
const w=trial.arms.merge.witness;
assert.equal(w.block,block);
assert.equal(verify(data,raw.original),w.original);
assert.equal(verify(data,raw.merged),w.cost);
assert.equal(raw.proposals.length,32);
const scores=raw.proposals.map(p=>verify(data,p));
assert.equal(Math.min(w.original,...scores),w.bestComplete);
const key=r=>(r[0]>r.at(-1)?r.toReversed():r).join(',');
const keys=plan=>plan.map(key).sort();
const current=new Set(keys(raw.original));
const parents=w.components.map(c=>{
  const lane='ABCD'.indexOf(c.lane);
  const source=raw.proposals.findIndex((p,i)=>Math.floor(i/8)===lane &&
    scores[i]===c.parentCost && keys(c.after).every(r=>keys(p).includes(r)));
  assert(source>=0 && scores[source]>w.original);
  for (const r of keys(c.before)) assert(current.delete(r));
  for (const r of keys(c.after)) { assert(!current.has(r)); current.add(r); }
  return {lane:c.lane, proposal:source%8+1, cost:scores[source], saving:c.saving};
});
assert.deepEqual([...current].sort(),keys(raw.merged));
console.log(JSON.stringify({instance, seed, block, verifiedProposals:scores.length, original:w.original,
  bestComplete:w.bestComplete, parents, merged:w.cost, beatBestBy:w.bestComplete-w.cost}));
