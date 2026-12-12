// Separate, previously unseen instances. Single threaded within each trial.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseVrp, verify } from './verify.mjs';
import { compare } from './stats.mjs';

const json = file => JSON.parse(readFileSync(file,'utf8'));
const manifest = json(join(import.meta.dirname, 'heldout.json'));
const policies = json(join(import.meta.dirname, 'policies.json'));
const arms = ['private','serial','winner','merge'];
const seeds = [17,43,97];
const mean = a => a.reduce((s,v)=>s+v,0)/a.length;
const tasks = Object.keys(manifest).flatMap(name=>seeds.map(seed=>[name,seed]));
assert.equal(tasks.length, 96);

function dataFor(root, name) {
  const raw = readFileSync(join(root, name+'.vrp'));
  assert.equal(createHash('sha256').update(raw).digest('hex'), manifest[name].sha256);
  const data = parseVrp(raw.toString());
  assert.equal(data.instance, name);
  return data;
}

function problem(data, seed) {
  const rows = [data.coordinates.length, data.capacity];
  for (const [i, [x, y]] of data.coordinates.entries()) rows.push(x,y,data.demands[i]);
  rows.push(seed);
  for (let stage=0; stage<3; stage++) for (const key of 'ABCD') rows.push(...policies[key].lanes[0][stage]);
  return rows.join(' ')+'\n';
}

function run(bin, data, seed) {
  return new Promise((ok,fail)=>{
    const child = spawn(bin,[],{stdio:['pipe','pipe','inherit'],timeout:300000});
    let out = '';
    child.on('error',fail);
    child.stdout.on('data',s=>{out+=s;});
    child.stdin.on('error',fail);
    child.stdin.end(problem(data,seed));
    child.on('close',code=>{
      if (code !== 0) return fail(new Error('Solver failed on '+data.instance+' '+seed));
      try { ok(JSON.parse(out)); } catch (error) { fail(error); }
    });
  });
}

export function check(data, trial) {
  assert.equal(trial.instance,data.instance);
  assert.equal(trial.optimum,manifest[data.instance].optimum);
  assert(seeds.includes(trial.seed));
  assert.deepEqual(Object.keys(trial.arms).sort(),[...arms].sort());
  for (const key of arms) {
    const a=trial.arms[key];
    assert.equal(verify(data,a.routes),a.cost);
    assert(a.cost >= trial.optimum);
    assert.equal(a.proposals,384);
    assert(Number.isFinite(a.cpuMs) && a.cpuMs >= 0);
    assert.equal(a.firstCost,trial.arms.private.firstCost);
    assert.match(a.firstDigest,/^[a-f0-9]{16}$/);
    assert.equal(a.firstDigest,trial.arms.private.firstDigest);
    assert.equal(a.history.length,12);
    assert.equal(a.history[0],a.firstCost);
    assert.equal(a.history.at(-1),a.cost);
    assert(a.history.every((v,i,arr)=>Number.isSafeInteger(v) && (!i || v<=arr[i-1])));
    for (const n of [a.splices,a.mixedSplices,a.losingSplices]) assert(Number.isInteger(n) && n>=0);
    assert(a.mixedSplices<=a.splices && a.losingSplices<=a.splices);
    assert(a.splices <= (key==='merge'?11:0));
  }
  const m=trial.arms.merge;
  const w=m.witness;
  assert.equal(Boolean(w),m.splices>0);
  if (w) {
    assert(Number.isInteger(w.block) && w.block>1 && w.block<=12);
    assert.equal(w.original,m.history[w.block-2]);
    assert.equal(w.cost,m.history[w.block-1]);
    assert(w.cost<w.bestComplete && w.bestComplete<=w.original);
    const seen=new Set();
    let saving=0;
    for (const patch of w.components) {
      assert.match(patch.lane,/^[ABCD]$/);
      assert(Number.isInteger(patch.parentCost) && patch.parentCost>=w.bestComplete);
      const ids=patch.before.flat().sort((x,y)=>x-y);
      assert.deepEqual(ids,patch.after.flat().sort((x,y)=>x-y));
      for (const id of ids) { assert(!seen.has(id)); seen.add(id); }
      // Identical singleton routes outside this change cancel from the difference.
      const rest=data.coordinates.flatMap((_,id)=>id && !ids.includes(id)?[[id]]:[]);
      const delta=verify(data,patch.before.concat(rest))-verify(data,patch.after.concat(rest));
      assert(delta>0);
      assert.equal(patch.saving,delta);
      saving+=delta;
    }
    assert.equal(w.original-saving,w.cost);
    assert.equal(w.components.some(c=>c.parentCost>w.original),m.losingSplices>0);
  }
}

export function summarize(trials) {
  const totals={};
  for (const key of arms) {
    const rows=trials.map(t=>t.arms[key]);
    const sum=field=>rows.reduce((v,a)=>v+a[field],0);
    totals[key]={meanGap:mean(trials.map(t=>100*(t.arms[key].cost-t.optimum)/t.optimum)),
      totalCpuMs:sum('cpuMs'), totalProposals:sum('proposals'),
      exact:trials.filter(t=>t.arms[key].cost===t.optimum).length};
  }
  const merged=trials.map(t=>t.arms.merge);
  const mechanisms={};
  for (const name of ['splices','losingSplices','mixedSplices']) {
    mechanisms[name]={blocks:merged.reduce((s,a)=>s+a[name],0),
      trials:merged.filter(a=>a[name]>0).length, instances:new Set(trials.filter(t=>t.arms.merge[name]>0).map(t=>t.instance)).size};
  }
  return { primary:compare(trials,'merge','winner'), vsSerial:compare(trials,'merge','serial'),
    vsPrivate:compare(trials,'merge','private'), winnerVsPrivate:compare(trials,'winner','private'),
    winnerVsSerial:compare(trials,'winner','serial'), totals, mechanisms, verifiedSolutions:trials.length*arms.length };
}

if (process.argv[1] && resolve(process.argv[1])===import.meta.filename) {
  const [dataDir, out, bin, jobs='3']=process.argv.slice(2);
  if (!dataDir || !out) throw new Error('Usage: node holdout.mjs DATA OUT [SOLVER [JOBS]]');
  if (bin) {
    mkdirSync(out);
    let next=0;
    async function lane() {
      while(next<tasks.length) {
        const [instance,seed]=tasks[next++];
        const data=dataFor(dataDir,instance);
        const trial={instance,seed,optimum:manifest[instance].optimum,arms:await run(bin,data,seed)};
        check(data,trial);
        writeFileSync(join(out,instance+'-'+seed+'.json'),JSON.stringify(trial)+'\n',{flag:'wx'});
        console.error(instance,seed,'verified');
      }
    }
    await Promise.all(Array.from({length:Number(jobs)},lane));
  }
  const trials=tasks.map(([name,seed])=>{
    const trial=json(join(out,name+'-'+seed+'.json'));
    assert.equal(seed,trial.seed);
    check(dataFor(dataDir,name),trial);
    return trial;
  });
  console.log(JSON.stringify(summarize(trials),null,2));
}
