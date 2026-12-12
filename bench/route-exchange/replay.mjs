// Recompute tables and render both offline reports from the published raw evidence.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const [source, dest] = process.argv.slice(2);
if (!source || !dest) throw new Error('Usage: node replay.mjs DATA NEW_OUTPUT_DIRECTORY');
const base = import.meta.dirname;
const dir = resolve(dest), data = resolve(source);
mkdirSync(dir);
for (const [kind,n] of Object.entries({results:63,extra:63,followup:96,ablation:96})) {
  mkdirSync(join(dir,kind));
  const lines=readFileSync(join(base,'evidence',kind+'.jsonl'),'utf8').trim().split('\n');
  assert.equal(lines.length,n);
  for (const line of lines) {
    const {instance,seed}=JSON.parse(line);
    assert(/^X-n\d+-k\d+$/.test(instance) && [17,43,97].includes(seed));
    writeFileSync(join(dir,kind,instance+'-'+seed+'.json'),line+'\n',{flag:'wx'});
  }
}
const study = join(dir,'results'), follow = join(dir,'followup');
function node(script,...args) {
  return execFileSync(process.execPath,[join(base,script+'.mjs'),data,...args],{encoding:'utf8'});
}
const report = {
  example:JSON.parse(node('example',follow)),
  study:JSON.parse(node('stats',study)),
  stress:JSON.parse(node('stress',study,join(dir,'extra'))),
  followup:JSON.parse(node('holdout',follow)),
  ablation:JSON.parse(node('counterfactual',follow,join(dir,'ablation'))),
};
writeFileSync(join(dir,'summary.json'), JSON.stringify(report,null,2)+'\n');
node('visualize',study,join(dir,'routes.html'));
node('splices',follow,join(dir,'components.html'));
console.log('Verified and rendered both reports in',dir);
