import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { recover, parseProposal, readPlan } from '../bridge/recovery.mjs';
import { parseWorkerResult, runBounded } from '../bridge/recovery-worker.mjs';

const cli = fileURLToPath(new URL('../starling', import.meta.url));
function fixture(t, extra = {}) {
  const root = mkdtempSync(join(tmpdir(), 'recovery-test-'));
  const runtime = join(root, 'runtime');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'task.txt'), 'Program must accept zero, preserve one, and accept two.');
  writeFileSync(join(root, 'logic.txt'), '1');
  writeFileSync(join(root, 'verify.mjs'), `
    import { readFileSync, writeFileSync } from 'node:fs';
    const file = process.argv[2] + '/logic.txt', value = readFileSync(file, 'utf8');
    if (value === 'edit') writeFileSync(file, '012');
    if (value === 'fail') process.exit(3);
    const cases = value === 'drop' ? ['1'] : ['0','1','2'];
    console.log(JSON.stringify({ checks: cases.map(id => ({id, passed:value.includes(id),detail:'reproduce-' + id})) }));
  `);
  const plan = join(root, 'plan.json');
  writeFileSync(plan, JSON.stringify({ files: ['logic.txt'], spec: 'task.txt', category: 'numeric', verify: [process.execPath, 'verify.mjs'], ...extra }));
  return { plan, root, runtime };
}
const answer = content => ({ text: JSON.stringify({ replacements: [{index: 0, content}] }),
  tokens: {input: 100, cacheRead: 12, cacheWrite: 0, output: 20}, costUsd: null });

test('CLI baseline check runs only the verifier and names the retained files', t => {
  const {plan, root} = fixture(t);
  const report = JSON.parse(execFileSync(process.execPath, [cli, 'recover', plan, '--check', '--json'], { cwd: root, encoding: 'utf8' }));
  t.after(() => rmSync(report.run, { recursive: true, force: true }));
  assert.deepEqual(report.attempts, []);
  assert.equal(report.passed, 1);
  assert.equal(report.total, 3);
  assert.equal(readFileSync(join(report.best, 'logic.txt'), 'utf8'), '1');
});

test('net gains cannot mask regressions, and an alternate gets the original, reproducer and loss', async t => {
  const {plan, root, runtime} = fixture(t);
  const seen = [];
  const r = await recover(plan, {runtime, worker: async ({provider,prompt}) => {
    seen.push(provider);
    if (provider === 'codex') return answer('02');
    assert.match(prompt, /"content":"1"/);
    assert.match(prompt, /"regressions":\["1"\]/);
    assert.match(prompt, /preserve one/);
    assert.match(prompt, /reproduce-0/);
    return answer('012');
  }});
  assert.deepEqual(seen, ['codex', 'claude']);
  assert.equal(r.attempts[0].status, 'regressed');
  assert.deepEqual(r.attempts[0].lost, ['1']);
  assert.equal(r.attempts[0].retained, r.initial);
  assert.equal(r.attempts[1].from, r.initial);
  assert.equal(r.solved, true);
  assert.equal(readFileSync(join(root,'logic.txt'),'utf8'), '1');
  assert.equal(readFileSync(join(r.best,'logic.txt'),'utf8'), '012');
  assert.equal(r.costUsd, null);
  assert.deepEqual(JSON.parse(readFileSync(join(r.run,'report.json'))), r);
  const next = await recover(plan, {runtime, worker: async () => answer('012')});
  assert.equal(next.attempts[0].provider, 'claude');
});

test('progress resets patience, retained candidates propagate, and limits are exact', async t => {
  const {plan,runtime} = fixture(t,{patience:2,attempts:5});
  const seen = [];
  const r = await recover(plan,{runtime,worker:async ({provider,prompt}) => {
    seen.push(provider);
    if (seen.length >= 3) assert.match(prompt, /"content":"01"/);
    return answer(seen.length === 1 ? '1' : '01');
  }});
  assert.deepEqual(seen,['codex','codex','codex','codex','claude']);
  assert.equal(r.passed,2);
  assert.equal(r.solved,false);
});

test('missing case stops recovery and preserves prior submission', async t => {
  const {plan,runtime} = fixture(t);
  const r = await recover(plan,{runtime,worker:async () => answer('drop')});
  assert.equal(r.attempts.length,1);
  assert.equal(r.attempts[0].status,'incomparable');
  assert.equal(r.retained,r.initial);
});

test('no workers on a green baseline, unavailable or invalid workers get no credit', async t => {
  const {plan,root,runtime} = fixture(t);
  const r = await recover(plan,{runtime,capacity:async p => p === 'codex', worker:async () => ({text: 'secret bad JSON'})});
  assert.deepEqual(r.attempts.map(x=>x.status),['unavailable','invalid']);
  assert.doesNotMatch(JSON.stringify(r), /secret/);
  assert.equal(r.retained,r.initial);
  writeFileSync(join(root,'logic.txt'),'012');
  const green = await recover(plan,{runtime,worker:async () => {throw new Error('unexpected worker');}});
  assert.equal(green.attempts.length,0);
  assert.equal(green.solved,true);
  assert.ok(!readdirSync(join(runtime,'recovery')).includes('history.jsonl'));
});

test('nonzero or mutating verifier fails closed', async t => {
  const {plan,runtime}=fixture(t);
  for (const value of ['edit','fail']) {
    let n = 0;
    const report = await recover(plan,{runtime,worker:async () => ({...answer(++n === 1 ? '01' : value),costUsd:0.1})});
    assert.deepEqual(report.attempts.map(a=>a.status),['improved','verification-error']);
    assert.equal(report.costUsd,0.2);
    assert.equal(report.timeToVerifiedMs,null);
    assert.equal(readFileSync(join(report.best,'logic.txt'),'utf8'),'01');
  }
  const dir = join(runtime,'recovery');
  assert.equal(readFileSync(join(dir,'history.jsonl'),'utf8').trim().split('\n').length,2);
});

test('no change cannot get credit from a flaky verifier', async t => {
  const {plan,runtime,root} = fixture(t);
  writeFileSync(join(root,'verify.mjs'),`
    console.log(JSON.stringify({checks:[{id:'original',passed:!process.argv[2].endsWith('baseline')}]}));
  `);
  const r = await recover(plan,{runtime,worker:async ({provider}) =>
    provider === 'codex' ? {text:'{"replacements":[]}'} : answer('1')});
  assert.deepEqual(r.attempts.map(a=>a.status),['stalled','stalled','stalled']);
  assert.equal(r.retained,r.initial);
  assert.equal(r.solved,false);
});

test('returning to a known red submission cannot displace an improvement', async t => {
  const {plan,runtime,root} = fixture(t,{attempts:2});
  writeFileSync(join(root,'verify.mjs'),`
    const success = process.argv[2].endsWith('attempt-2');
    const improved = !process.argv[2].endsWith('baseline');
    console.log(JSON.stringify({checks:[{id:'first',passed:improved},{id:'second',passed:success}]}));
  `);
  let n = 0;
  const r = await recover(plan,{runtime,worker:async ()=>answer(++n === 1 ? '01' : '1')});
  assert.deepEqual(r.attempts.map(a=>a.status),['improved','regressed']);
  assert.equal(r.passed,1);
  assert.notEqual(r.initial,r.retained);
});

test('capacity skips cost nothing and cancellation retains the last known result', async t => {
  const {plan,runtime} = fixture(t);
  const r = await recover(plan,{runtime,capacity:async p=>p==='codex',worker:async ()=>({...answer('012'),costUsd:0.15})});
  assert.equal(r.costPerSolveUsd,0.15);
  assert.ok(r.timeToVerifiedMs > 0);
  const ctrl = new AbortController();
  const abort = await recover(plan,{runtime,signal:ctrl.signal,worker:async ()=>{ctrl.abort();throw new Error('private output');}});
  assert.equal(abort.attempts[0].status,'interrupted');
  assert.equal(abort.initial,abort.retained);
  assert.doesNotMatch(JSON.stringify(abort),/private output/);
});

test('pricing uses explicit per-million rates and charges rejected attempts', async t => {
  const rate = { input:2, cacheRead:1, cacheWrite:4, output:5 };
  const {plan,runtime}=fixture(t,{rates:{codex: rate},attempts:2});
  const r = await recover(plan,{runtime,worker:async ({provider}) => provider==='codex' ? answer('02') : {...answer('012'),costUsd:0.25}});
  assert.equal(r.costUsd,0.25+312/1e6);
});

test('reject paths outside the plan, links and invalid replacement instructions', t => {
  for(const files of [['../x'],['/tmp/x'],['x\\y'],['logic.txt','logic.txt']]){
    assert.throws(()=>readPlan(fixture(t,{files}).plan));
  }
  const {plan,root}=fixture(t,{files:['link']});
  if(process.platform!=='win32'){
    symlinkSync('logic.txt',join(root,'link'));
    assert.throws(()=>readPlan(plan));
  }
  for(const replacements of [[{index:2,content:'x'}],[{index:0,content:'a',path:'../x'}],
    [{index:0,content:'a'},{index:0,content:'b'}]]) {
    assert.throws(()=>parseProposal(JSON.stringify({replacements}),[{name:'a',content:'old'}]));
  }
});

test('worker receipts require completion, and process bounds include output and time', async () => {
  assert.throws(()=>parseWorkerResult('codex',{code:0,stdout:'{"type":"turn.started"}'}));
  assert.throws(()=>parseWorkerResult('claude',{code:0,stdout:'{"type":"result","is_error":true}'}));
  const claude = parseWorkerResult('claude',{code:0,stdout:'{"type":"result","result":"body","total_cost_usd":0.2}'});
  assert.equal(claude.costUsd,0.2);
  const codex = parseWorkerResult('codex',{code:0,stdout:'{"type":"item.completed","item":{"type":"agent_message","text":"body"}}\n{"type":"turn.completed","usage":{"input_tokens":10,"cached_input_tokens":4}}'});
  assert.equal(codex.tokens.input,6);
  const written = parseWorkerResult('codex',{code:0,stdout:[
    {type:'item.completed',item:{type:'agent_message',text:'body'}},
    {type:'turn.completed',usage:{input_tokens:100,cached_input_tokens:20,cache_write_input_tokens:10,output_tokens:8}},
  ].map(item=>JSON.stringify(item)).join('\n')});
  assert.deepEqual(written.tokens,{input:70,cacheRead:20,cacheWrite:10,output:8});
  assert.throws(()=>parseWorkerResult('codex',{code:0,stdout:'{"item":{"type":"command_execution"}}'}),/tool call/);
  const controller = new AbortController();
  const pending = runBounded(process.execPath,['-e','setInterval(()=>{},5000)'],{timeoutMs:5000,signal:controller.signal});
  controller.abort();
  await assert.rejects(pending,/interrupted/);
  await assert.rejects(runBounded(process.execPath,['-e','setInterval(()=>{},5000)'],{timeoutMs:60}),/timed out/);
  await assert.rejects(runBounded(process.execPath,['-e','process.stdout.write("x".repeat(9000000))'],{timeoutMs:8000}),/exceeded/);
});
