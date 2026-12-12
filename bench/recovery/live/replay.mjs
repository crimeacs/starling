// Public replay of selection, using observed grades indexed by exact file hashes.
// No model calls, benchmark solutions or execution of untrusted code.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const here = import.meta.dirname;
const {protocol, order, counts, files, runs} = JSON.parse(readFileSync(join(here,'grades.json')));
assert.equal(createHash('sha256').update(readFileSync(join(here,'PROTOCOL.md'))).digest('hex'),protocol);
const root = mkdtempSync(join(tmpdir(),'starling-replay-'));
function snapshot(dir, rows) {
  mkdirSync(dir,{recursive:true});
  for (const name of order) writeFileSync(join(dir,name),rows[name]);
}
try {
  const baseline = runs.codex.snapshots.baseline;
  snapshot(root,baseline);
  for (const name of ['codex','claude']) {
    const r = runs[name];
    assert.deepEqual(r.snapshots.baseline,baseline);
    assert.equal(r.attempts.at(-1).candidate,r.retained);
    snapshot(join(root,name),r.snapshots['attempt-2']);
  }
  const visible = order.map(name=>({
    name, grades:files[name],
    ids:Object.entries(counts[name]).flatMap(([phase,n])=>Array.from({length:n},(_,i)=>phase+'/'+i))
  }));
  writeFileSync(join(root,'visible.json'),JSON.stringify(visible));
  writeFileSync(join(root,'spec.txt'),'Recover all six files from the archived grades.');
  const cli = resolve(here,'../../../starling');
  for (const first of ['codex','claude']) for (const combine of [false,true]) {
    const label = first+(combine?'-combine':'-gate');
    const r = runs[label];
    const plan = join(root,'plan.json');
    writeFileSync(plan,JSON.stringify({
      files:order, spec:'spec.txt', proposals:[first,first==='codex'?'claude':'codex'],
      salvageFiles:combine, verify:[process.execPath,resolve(here,'../composition/verify.mjs'),'hash']
    }));
    const child = spawnSync(process.execPath,[cli,'recover',plan,'--json'],{encoding:'utf8'});
    assert.equal(child.status,combine?0:1,child.stderr);
    const actual = JSON.parse(child.stdout);
    assert.deepEqual([actual.initialPassed,actual.passed,actual.total],[5296,r.passed,5483]);
    assert.equal(actual.attempts.length,2);
    assert.equal(actual.costUsd,0);
    for (const [i,a] of actual.attempts.entries()) {
      const want = r.attempts[i];
      const key = 'attempt-'+(i+1);
      assert.deepEqual(r.snapshots[key],runs[a.directory].snapshots['attempt-2']);
      assert.equal(a.status,want.status);
      assert.equal(a.gained.length,want.gained);
      assert.equal(a.lost.length,want.lost);
      assert.deepEqual(a.salvage?.files,want.salvage?.files);
      assert.equal(a.salvage?.status,want.salvage?.status);
    }
    const result = r.snapshots[combine?'salvage-2':'attempt-1'];
    for (const name of order) assert.equal(readFileSync(join(actual.best,name),'utf8'),result[name]);
    console.log(label,actual.passed+'/'+actual.total,'· added',actual.attempts[1].salvage?.files.join(', ') || 'nothing');
  }
} finally {
  rmSync(root,{recursive:true,force:true});
}
