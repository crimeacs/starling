// Semantic token tracking (swarm `tokens`): real token counts per bird and native subagent,
// each model call put in one category by the documented rule in token-usage.mjs.
// Run: node bridge/token-usage.test.mjs
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { categorizeCommand, categorizeTool, categorizeTurn, createTokenLedger } from './token-usage.mjs';

const cat = cmd => categorizeCommand(cmd).category;

// 1. The shell rule, clause by clause, and its priority.
assert.equal(cat(`./runtime/hcom-env.sh hcom send @lead --intent inform --name guru -- "VERDICT: ACCEPT — tests pass"`), 'review');
assert.equal(cat('hcom transcript queue-kazu --last 20 --full'), 'review');
assert.equal(cat(`hcom send @lead --intent inform --name guru -- "ITEM 4 DONE: node a.test.mjs passes"`), 'communication', 'a report that mentions a test is communication');
assert.equal(cat('cd /x && timeout 900 ./starling verify > out.txt 2>&1; echo $?'), 'testing');
assert.equal(cat('node adapter/outside-recipients.test.mjs 2>&1 | head'), 'testing');
assert.equal(cat('node --check bridge/live-starling-server.mjs'), 'testing');
assert.equal(cat('python3 -m pytest -q tests/'), 'testing');
assert.equal(cat("git add bridge/x.mjs && git commit -q -m 'item 15: x'"), 'coding');
assert.equal(cat("sed -i '' 's/a/b/' f.txt"), 'coding');
assert.equal(cat("cat > adapter/x.test.mjs <<'EOF'\nimport x from 'y';\nEOF"), 'coding');
assert.equal(cat("python3 - <<'EOF'\np='a.mjs'; s=open(p).read()\nopen(p,'w').write(s)\nEOF"), 'coding', 'a script that writes a file');
assert.equal(cat("python3 - <<'EOF'\nimport json\nprint(json.load(open('a.json')))\nEOF"), 'reading', 'an inline script that writes nothing');
assert.equal(cat("sed -n '1,80p' bridge/x.mjs; grep -n foo bridge/*.mjs"), 'reading');
assert.equal(cat('git log --oneline -5'), 'reading');
assert.equal(cat('./runtime/hcom-env.sh hcom events --sql "id=1" --last 1'), 'reading');
assert.equal(cat('kill 4242'), 'other');
// A heredoc body is file content: its words never make the command a review or a send.
assert.equal(cat("cat > fixture.test.mjs <<'EOF'\nconst m = 'hcom send @x -- VERDICT: ACCEPT';\nEOF"), 'coding');
assert.equal(categorizeCommand('git log').rule, 'shell:read', 'each turn says which clause fired');
// Rule v2 (lana's blind labels, #11107).
// (a) A call that patches a project file and then runs the tests is coding.
assert.equal(cat("python3 - <<'EOF'\np='a.mjs'; open(p,'w').write('x')\nEOF\nnode adapter/a.test.mjs"), 'coding');
assert.equal(cat("sed -i '' 's/a/b/' bridge/x.mjs && node bridge/x.test.mjs"), 'coding');
assert.equal(cat('./starling verify && git commit -m "item 15: x"'), 'coding');
//     ... but a harness under a temp folder or scratchpad is not project code.
assert.equal(cat("sed -i '' 's/a/b/' /private/tmp/s/h/shot.cjs && node /private/tmp/s/h/shot.cjs"), 'testing');
assert.equal(cat("cat > /private/tmp/claude-503/s/1/scratchpad/h/x.mjs <<'EOF'\nx\nEOF\nnode /private/tmp/claude-503/s/1/scratchpad/h/x.mjs"), 'testing');
// (c) Test files run from a loop.
assert.equal(cat('for t in adapter/a.test.mjs ui/b.test.mjs; do node $t >/dev/null 2>&1; echo "$t $?"; done'), 'testing');
// A script that writes only files it names under a temp folder is a harness (lana #11207, v2.1):
// the same temp test as for sed -i and cat >, applied to the script's write targets.
assert.equal(cat("python3 - <<'PY'\nfrom pathlib import Path\nbase=Path('/private/tmp/n-feed.mjs').read_text()\nPath('/private/tmp/n-swarm.mjs').write_text(base)\nPY\nnode /private/tmp/n-swarm.mjs"), 'testing');
assert.equal(cat("python3 - <<'PY'\nout='/private/tmp/s/scratchpad/r.json'\nopen(out,'w').write('x')\nPY"), 'reading', 'writes only a named temp file');
assert.equal(cat("node -e \"require('fs').writeFileSync('/tmp/x.json','1')\""), 'reading');
//     A target the call does not name is not assumed to be temp.
assert.equal(cat("python3 - <<'PY'\nd=Path('${d}')\n(d/'probe.py').write_text('x')\nPY\npython3 ${d}/probe.py"), 'coding');
assert.equal(cat("python3 - <<'PY'\nopen(sys.argv[1],'w').write('x')\nPY"), 'coding');
//     One project target among temp ones is coding.
assert.equal(cat("python3 - <<'PY'\nPath('/tmp/a.txt').write_text('1')\np='bridge/x.mjs'\nopen(p,'w').write('2')\nPY"), 'coding');
// Redirecting output to an evidence file is not coding.
assert.equal(cat('timeout 900 ./starling verify > work/x/verify.txt 2>&1'), 'testing');

// 2. Tool calls (Claude tools, Codex scripts and function calls).
const tool = (name, input = {}) => categorizeTool({ name, input }).category;
assert.equal(tool('Edit'), 'coding');
assert.equal(tool('Write'), 'coding');
assert.equal(tool('Read'), 'reading');
assert.equal(tool('WebFetch'), 'reading');
assert.equal(tool('Agent'), 'planning');
assert.equal(tool('TodoWrite'), 'planning');
assert.equal(tool('SendMessage'), 'communication');
assert.equal(tool('mcp__qmd__query'), 'reading');
assert.equal(tool('mcp__claude-in-chrome__computer'), 'testing');
assert.equal(tool('Bash', { command: 'node a.test.mjs' }), 'testing');
assert.equal(tool('exec', 'text(await tools.apply_patch(`*** Begin Patch\n*** Update File: a.mjs\n*** End Patch`))'), 'coding');
assert.equal(tool('exec', 'text(await tools.exec_command({cmd:"hcom send @guru --intent inform --name movu -- \'ok\'"}))'), 'communication');
assert.equal(tool('exec', 'const cmds=["sed -n \'1,9p\' a.mjs"];await Promise.allSettled(cmds.map(cmd=>tools.exec_command({cmd})))'), 'reading', 'cmd passed as a variable: the script is read whole');
assert.equal(tool('exec', 'const r=await tools.write_stdin({session_id:1,chars:"",max_output_tokens:900});text(r)'), 'other', 'polling a running command');
assert.equal(tool('spawn_agent', '{"task":"x"}'), 'planning');
assert.equal(tool('send_message', '{"to":"x"}'), 'communication');
assert.equal(tool('SomethingNew'), 'other');
// (b) Looking at an image is a visual check.
assert.equal(tool('Read', { file_path: '/x/runtime/validation/after/01-agents-dark.png' }), 'testing');
assert.equal(tool('Read', { file_path: '/x/bridge/a.mjs' }), 'reading');
assert.equal(tool('exec', 'const r=await tools.view_image({path:"/x/a.png"});'), 'testing');
// Several tools in one call: the first category in the priority order.
assert.equal(categorizeTurn({ calls: [{ name: 'Read', input: {} }, { name: 'Bash', input: { command: './starling verify' } }] }).category, 'testing');
assert.equal(categorizeTurn({ calls: [{ name: 'Read', input: {} }, { name: 'Bash', input: { command: 'hcom send @a --name g -- "done"' } }] }).category, 'communication');
assert.equal(categorizeTurn({ calls: [{ name: 'Edit', input: {} }, { name: 'Bash', input: { command: 'hcom send @a --name g -- "VERDICT: REJECT — no"' } }] }).category, 'review');
assert.equal(categorizeTurn({ calls: [], hasText: true, hasThinking: true }).category, 'communication', 'a reply');
assert.equal(categorizeTurn({ calls: [], hasText: false, hasThinking: true }).category, 'planning', 'thinking only');
// (d) A reply that opens with a judgement is review; a test report is not.
assert.equal(categorizeTurn({ calls: [], hasText: true, textHead: 'VERDICT: ACCEPT — the receipt is cited' }).category, 'review');
assert.equal(categorizeTurn({ calls: [], hasText: true, textHead: '**REJECT** — item 23 still fails' }).category, 'review');
assert.equal(categorizeTurn({ calls: [], hasText: true, textHead: 'PASS: 22/22 suites passed' }).category, 'communication');
// Coding outranks testing across tools too.
assert.equal(categorizeTurn({ calls: [{ name: 'Edit', input: {} }, { name: 'Bash', input: { command: './starling verify' } }] }).category, 'coding');

// 3-7. The ledger over real-shaped files.
const dir = mkdtempSync(join(tmpdir(), 'token-usage-'));
try {
  const line = obj => JSON.stringify(obj) + '\n';
  const usage = (i, o, cr = 0, cw = 0) => ({ input_tokens: i, output_tokens: o, cache_read_input_tokens: cr, cache_creation_input_tokens: cw });
  const asst = (id, content, u, extra = {}) => line({ type: 'assistant', timestamp: '2026-12-05T04:00:00Z', requestId: 'req_' + id,
    message: { id, model: 'claude-opus-5-5', content, usage: u }, ...extra });

  // 3. Claude: one API call is several lines with one message.id, counted once.
  const claudePath = join(dir, 'claude', 'sess-1.jsonl');
  mkdirSync(join(dir, 'claude', 'sess-1', 'subagents'), { recursive: true });
  writeFileSync(claudePath,
    asst('msg_a', [{ type: 'thinking', thinking: 'plan' }], usage(2, 50, 1000, 100))
    + asst('msg_a', [{ type: 'tool_use', name: 'Bash', input: { command: 'node x.test.mjs' } }], usage(2, 50, 1000, 100))
    + asst('msg_a', [{ type: 'text', text: 'Tests are running.' }], usage(2, 50, 1000, 100))
    + line({ type: 'user', message: { content: [{ type: 'tool_result', content: '"type":"assistant" in a tool result is not a call' }] } })
    + asst('msg_b', [{ type: 'tool_use', name: 'Edit', input: {} }], usage(1, 20, 2000, 0))
    + asst('msg_c', [{ type: 'text', text: 'Done.' }], usage(1, 9, 3000, 0))
    + asst('msg_s', [{ type: 'text', text: 'API error' }], usage(0, 0), { message: { id: 'msg_s', model: '<synthetic>', content: [], usage: usage(0, 0) } }));
  const sub = join(dir, 'claude', 'sess-1', 'subagents', 'agent-abc.jsonl');
  writeFileSync(sub, asst('msg_k', [{ type: 'tool_use', name: 'WebFetch', input: {} }], usage(5, 100, 0, 400), { isSidechain: true }));
  writeFileSync(sub.replace('.jsonl', '.meta.json'), JSON.stringify({ agentType: 'web-fetch', description: 'Extract METR swarm facts' }));
  const lana = { name: 'lana', tool: 'claude', session_id: 'sess-1', transcript_path: claudePath };

  const ledger = createTokenLedger({ codexSessionsDir: join(dir, 'codex'), now: () => Date.parse('2026-12-05T05:00:00Z') });
  ledger.refresh([lana]);
  let u = ledger.usageFor(lana);
  assert.equal(u.unknown, false);
  assert.equal(u.source, 'claude-transcript');
  assert.equal(u.turns, 3, 'msg_a counted once; the synthetic error line is no call');
  assert.equal(u.total, 1152 + 2021 + 3010);
  assert.deepEqual(u.parts, { input: 4, cacheRead: 6000, cacheWrite: 100, output: 79 });
  assert.equal(u.byCategory.testing, 1152, 'thinking before the test run is part of that call');
  assert.equal(u.byCategory.coding, 2021);
  assert.equal(u.byCategory.communication, 3010);
  assert.equal(u.outputByCategory.testing, 50);
  assert.equal(Object.values(u.byCategory).reduce((a, b) => a + b, 0), u.total, 'every token in exactly one category');
  assert.deepEqual(u.children.map(c => [c.name, c.kind, c.total, c.byCategory.reading]), [['Extract METR swarm facts', 'web-fetch', 505, 505]]);
  assert.ok(u.total < u.total + u.children[0].total, 'children are not inside the bird total');
  const ids = ledger.turnsFor(lana).map(t => t.turnId);
  assert.deepEqual(ids, ['claude:sess-1:msg_a', 'claude:sess-1:msg_b', 'claude:sess-1:msg_c', 'claude:sess-1/abc:msg_k']);

  // 4. Incremental: only appended bytes are read; a rewritten file is read again.
  appendFileSync(claudePath, asst('msg_d', [{ type: 'tool_use', name: 'Read', input: {} }], usage(1, 1, 10, 0)));
  ledger.refresh([lana]);
  u = ledger.usageFor(lana);
  assert.equal(u.turns, 4);
  assert.equal(u.byCategory.reading, 12);
  writeFileSync(claudePath, asst('msg_z', [{ type: 'text', text: 'hi' }], usage(1, 1)));
  ledger.refresh([lana]);
  assert.equal(ledger.usageFor(lana).turns, 1, 'truncated transcript: read from the start');

  // 5. Codex: one call per token_usage_record, its tool items before it; children by parent id;
  //    a compaction call is other; another thread's record is not this bird's.
  const day = join(dir, 'codex', '2026', '12', '05');
  mkdirSync(day, { recursive: true });
  const meta = (id, parent = null, nick = null) => line({ type: 'session_meta', payload: { id, ...(parent ? { source: { subagent: { thread_spawn: { parent_thread_id: parent, depth: 1, agent_path: '/root/' + nick, agent_nickname: nick } } } } : { source: 'cli' }) } });
  const item = payload => line({ type: 'response_item', payload });
  const rec = (thread, resp, total, cached = 0, out = 10) => line({ type: 'token_usage_record', timestamp: '2026-12-05T04:10:00Z',
    payload: { thread_id: thread, response_id: resp, usage: { input_tokens: total - out, cached_input_tokens: cached, cache_write_input_tokens: 0, output_tokens: out, total_tokens: total } } });
  const kazuPath = join(day, 'rollout-2026-12-05T04-00-00-K1.jsonl');
  writeFileSync(kazuPath, meta('K1')
    + item({ type: 'reasoning' })
    + item({ type: 'custom_tool_call', name: 'exec', input: 'text(await tools.exec_command({cmd:"./starling verify"}))' })
    + item({ type: 'custom_tool_call_output', output: 'x'.repeat(5000) })
    + rec('K1', 'resp_1', 1000, 900)
    + line({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { total_tokens: 1000 } } } })
    + item({ type: 'custom_tool_call', name: 'exec', input: 'text(await tools.apply_patch(`*** Begin Patch`))' })
    + rec('K1', 'resp_2', 2000, 1500)
    + rec('K1', 'resp_3', 5000, 0)
    + line({ type: 'compacted', payload: { message: '', replacement_history: [] } })
    + rec('OTHER', 'resp_x', 777)
    + item({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Delivered in 6b07bd5.' }] })
    + rec('K1', 'resp_4', 300, 0));
  writeFileSync(join(day, 'rollout-2026-12-05T04-01-00-C1.jsonl'), meta('C1', 'K1', 'Raman') + item({ type: 'function_call', name: 'spawn_agent', arguments: '{}' }) + rec('C1', 'resp_c1', 400));
  writeFileSync(join(day, 'rollout-2026-12-05T04-02-00-G1.jsonl'), meta('G1', 'C1', 'Hume') + rec('G1', 'resp_g1', 50));
  writeFileSync(join(day, 'rollout-2026-12-05T04-03-00-Z9.jsonl'), meta('Z9', 'SOMEONE-ELSE', 'Stray') + rec('Z9', 'resp_z', 9999));
  const kazu = { name: 'kazu', tool: 'codex', session_id: 'K1', transcript_path: kazuPath };
  ledger.refresh([kazu]);
  u = ledger.usageFor(kazu);
  assert.equal(u.source, 'codex-rollout');
  assert.equal(u.turns, 4, "the record of another thread is not kazu's");
  assert.equal(u.total, 8300);
  assert.deepEqual([u.byCategory.testing, u.byCategory.coding, u.byCategory.other, u.byCategory.communication], [1000, 2000, 5000, 300]);
  assert.equal(ledger.turnsFor(kazu).find(t => t.turnId === 'codex:K1:resp_3').rule, 'codex:compaction');
  assert.deepEqual(u.parts, { input: 8300 - 40 - 2400, cacheRead: 2400, cacheWrite: 0, output: 40 }, 'Codex input includes its cached part');
  assert.deepEqual(u.children.map(c => [c.name, c.total, c.depth ?? 1]), [['Raman', 400, 1], ['Hume', 50, 2]], 'children at any depth; a stranger is not one');
  assert.equal(u.children[0].byCategory.planning, 400);

  // 6. Older rollouts without records: calls from the growth of token_count totals.
  const oldPath = join(day, 'rollout-2026-12-05T04-05-00-O1.jsonl');
  const tc = total => line({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: total - 5, cached_input_tokens: 0, output_tokens: 5, total_tokens: total } } } });
  writeFileSync(oldPath, meta('O1') + item({ type: 'custom_tool_call', name: 'exec', input: 'text(await tools.exec_command({cmd:"git status"}))' }) + tc(100) + tc(100) + tc(250));
  const old = { name: 'old', tool: 'codex', session_id: 'O1', transcript_path: oldPath };
  ledger.refresh([old]);
  u = ledger.usageFor(old);
  assert.equal(u.total, 250, 'a repeated token_count adds nothing');
  assert.equal(u.turns, 2);
  assert.equal(u.byCategory.reading, 100);

  // 7. Unknown is shown as unknown, never as 0; a first read over budget is not published half-read.
  ledger.refresh([{ name: 'claudelead', tool: 'adhoc' }, { name: 'ghost', tool: 'claude', transcript_path: join(dir, 'missing.jsonl') }]);
  const lead = ledger.usageFor({ name: 'claudelead', tool: 'adhoc' });
  assert.equal(lead.unknown, true);
  assert.equal(lead.total, null);
  assert.equal(lead.reason, 'joined hcom ad hoc: hcom holds no transcript for it');
  assert.equal(ledger.usageFor({ name: 'ghost', tool: 'claude', transcript_path: join(dir, 'missing.jsonl') }).reason, 'transcript file not found');
  const slow = createTokenLedger({ codexSessionsDir: join(dir, 'codex') });
  const big = { name: 'big', tool: 'claude', session_id: 'b', transcript_path: join(dir, 'big.jsonl') };
  writeFileSync(big.transcript_path, Array.from({ length: 200 }, (_, i) => asst('m' + i, [{ type: 'tool_use', name: 'Read', input: {} }], usage(1, 1))).join(''));
  slow.refresh([big], { budgetBytes: 4096 });
  assert.equal(slow.usageFor(big), null, 'part-read: not published');
  for (let i = 0; i < 100 && !slow.usageFor(big); i++) slow.refresh([big], { budgetBytes: 4096 });
  assert.equal(slow.usageFor(big).turns, 200, 'published once read to the end');
  assert.equal(slow.usageFor(big).total, 400);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log('TOKEN_USAGE_OK');
