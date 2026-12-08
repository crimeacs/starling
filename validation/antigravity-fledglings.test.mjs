// Slice F1 validation: Antigravity Native Fledglings, 30s status freshness, and Token Telemetry.
// Run: TMPDIR=/tmp node --test validation/antigravity-fledglings.test.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  observeAntigravityNativeChildren,
  readAntigravitySubagentSpecs,
  summarizeAntigravityChildTranscript,
} from '../bridge/native-children-observer.mjs';
import { createTokenLedger, readAntigravityTranscriptTokens } from '../bridge/token-usage.mjs';
import { normalizeTokens, swarmTokens, TOKEN_CATEGORIES, tokenHover, tokenMix } from '../ui/swarm-ui.mjs';

const SOURCE_ROOT = fileURLToPath(new URL('..', import.meta.url));
const line = obj => JSON.stringify(obj) + '\n';

function writeTranscript(brainDir, convId, records) {
  const dir = join(brainDir, convId, '.system_generated', 'logs');
  mkdirSync(dir, { recursive: true });
  const p = join(dir, 'transcript.jsonl');
  writeFileSync(p, records.map(r => JSON.stringify(r)).join('\n') + '\n');
  return p;
}

async function waitFor(check, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await check();
    if (val) return val;
    await delay(80);
  }
  assert.fail('Timed out waiting for expected state');
}

test('multi-invoke_subagent in one GENERIC step, _fromTranscript states, and manage_subagents kill/kill_all', () => {
  const brainDir = mkdtempSync(join(tmpdir(), 'starling-fledglings-unit-'));
  try {
    const parentId = 'aaaa0001-1111-4000-8000-000000000000';
    const c1 = 'bbbb0001-1111-4000-8000-000000000001';
    const c2 = 'bbbb0002-1111-4000-8000-000000000002';
    const c3 = 'bbbb0003-1111-4000-8000-000000000003';
    const c4 = 'bbbb0004-1111-4000-8000-000000000004';

    const parentPath = writeTranscript(brainDir, parentId, [
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-08T01:00:00Z',
        model: 'gemini-4-hydrogen-tiered-xhigh',
        tool_calls: [
          { name: 'invoke_subagent', args: { Role: '"Codebase Researcher"', TypeName: '"research"', Model: '"flash"', Prompt: '"Inspect bridge observers"' } },
          { name: 'invoke_subagent', args: { Role: '"Browser Verifier"', TypeName: '"browser"', Model: '"flash"', Prompt: '"Verify Inspector DOM"' } },
          { name: 'invoke_subagent', args: { Role: '"Patch Author"', TypeName: '"self"', Model: '"pro"', Prompt: '"Patch token rollup"' } },
        ],
      },
      {
        step_index: 2,
        type: 'GENERIC',
        created_at: '2026-12-08T01:00:02Z',
        content: [
          'Created At: 2026-12-08T01:00:01Z',
          'Created the following subagent:',
          JSON.stringify({ conversationId: c1, workspaceUris: ['file:///workspace'] }, null, 2),
          'The subagent will send you a message.',
          'Created the following subagent:',
          JSON.stringify({ conversationId: c2, workspaceUris: ['file:///workspace'] }, null, 2),
          'The subagent will send you a message.',
          'Created the following subagent:',
          JSON.stringify({ conversationId: c3, workspaceUris: ['file:///workspace'] }, null, 2),
        ].join('\n'),
      },
      // False-positive guard: a run_command GENERIC output quoting Created the following subagent must be ignored.
      {
        step_index: 3,
        type: 'GENERIC',
        created_at: '2026-12-08T01:00:03Z',
        content: 'Created At: 2026-12-08T01:00:03Z\nCommand exited with code 0.\n\nCommand output:\nCreated the following subagent:\n{\n  "conversationId": "deadbeef-0000-4000-8000-000000000999"\n}',
      },
      {
        step_index: 4,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-08T01:01:00Z',
        tool_calls: [
          { name: 'manage_subagents', args: { Action: '"kill"', ConversationIds: JSON.stringify([c2]) } },
        ],
      },
    ]);

    // Child 1: recent tool step -> active via _fromTranscript
    writeTranscript(brainDir, c1, [
      { step_index: 0, type: 'SYSTEM_MESSAGE', created_at: '2026-12-08T01:00:02Z', content: 'Inspect bridge observers' },
      { step_index: 1, type: 'PLANNER_RESPONSE', created_at: '2026-12-08T01:00:10Z', model: 'gemini-4-hydrogen-tiered-flash', tool_calls: [{ name: 'read_file', args: { Path: '"bridge/token-usage.mjs"' } }] },
    ]);
    // Child 2: killed via manage_subagents -> must become disconnected even if LS returns RUN_STATE_RUNNING
    writeTranscript(brainDir, c2, [
      { step_index: 1, type: 'PLANNER_RESPONSE', created_at: '2026-12-08T01:00:20Z', model: 'gemini-4-hydrogen-tiered-flash', content: 'Checked DOM.' },
    ]);
    // Child 3: tool step, but stale mtime (> 180s ago) -> listening via _fromTranscript
    const c3Path = writeTranscript(brainDir, c3, [
      { step_index: 1, type: 'PLANNER_RESPONSE', created_at: '2026-12-08T00:50:00Z', model: 'gemini-4-hydrogen-tiered-pro', tool_calls: [{ name: 'edit_file', args: { Path: '"bridge/token-usage.mjs"' } }] },
    ]);
    const staleDate = new Date(Date.now() - 240_000);
    utimesSync(c3Path, staleDate, staleDate);

    const specs = readAntigravitySubagentSpecs(parentId, { brainDir });
    assert.equal(specs.size, 3, 'extracts all 3 parallel subagents and ignores run_command output');
    assert.equal(specs.get(c1)?.role, 'Codebase Researcher');
    assert.equal(specs.get(c1)?.kind, 'research');
    assert.equal(specs.get(c1)?.killed, false);
    assert.equal(specs.get(c2)?.role, 'Browser Verifier');
    assert.equal(specs.get(c2)?.killed, true);
    assert.equal(specs.get(c3)?.role, 'Patch Author');
    assert.equal(specs.get(c3)?.killed, false);

    const observed = observeAntigravityNativeChildren(
      parentId,
      [
        { id: c1, _fromTranscript: true },
        { id: c2, state: { runState: 'RUN_STATE_RUNNING' } },
        { id: c3, _fromTranscript: true },
      ],
      rs => (rs === 'RUN_STATE_RUNNING' ? 'active' : 'listening'),
      { brainDir },
    );

    assert.deepEqual(observed.map(c => [c.id, c.state, c.role, c.kind, c.model, c.steps]), [
      [c1, 'active', 'Codebase Researcher', 'research', 'gemini-4-hydrogen-tiered-flash', 2],
      [c2, 'disconnected', 'Browser Verifier', 'browser', 'gemini-4-hydrogen-tiered-flash', 1],
      [c3, 'listening', 'Patch Author', 'self', 'gemini-4-hydrogen-tiered-pro', 1],
    ]);
    assert.match(observed[0].summary, /Tool:/);
    assert.equal(observed[1].summary, 'Checked DOM.');
    assert.equal(summarizeAntigravityChildTranscript(c1, { brainDir })?.lastStep, 'tool');

    // Now test kill_all followed by a freshly spawned 4th subagent (c4 must stay alive while c1..c3 are disconnected).
    appendFileSync(parentPath, line({
      step_index: 5,
      type: 'PLANNER_RESPONSE',
      created_at: '2026-12-08T01:02:00Z',
      tool_calls: [
        { name: 'manage_subagents', args: { Action: '"kill_all"' } },
        { name: 'invoke_subagent', args: { Role: '"Post-Kill Verifier"', TypeName: '"research"', Prompt: '"Check final diff"' } },
      ],
    }) + line({
      step_index: 6,
      type: 'GENERIC',
      created_at: '2026-12-08T01:02:02Z',
      content: `Created the following subagent:\n${JSON.stringify({ conversationId: c4 })}`,
    }));
    writeTranscript(brainDir, c4, [
      { step_index: 1, type: 'PLANNER_RESPONSE', created_at: new Date().toISOString(), model: 'gemini-4-hydrogen-tiered-flash', tool_calls: [{ name: 'run_command', args: { CommandLine: '"node --test"' } }] },
    ]);

    const afterKillAll = observeAntigravityNativeChildren(
      parentId,
      [
        { id: c1, state: { runState: 'RUN_STATE_RUNNING' } },
        { id: c2, state: { runState: 'RUN_STATE_IDLE' } },
        { id: c3, _fromTranscript: true },
        { id: c4, _fromTranscript: true },
      ],
      rs => (rs === 'RUN_STATE_RUNNING' ? 'active' : 'listening'),
      { brainDir },
    );
    assert.deepEqual(afterKillAll.map(c => [c.id, c.state]), [
      [c1, 'disconnected'],
      [c2, 'disconnected'],
      [c3, 'disconnected'],
      [c4, 'active'],
    ]);
  } finally {
    rmSync(brainDir, { recursive: true, force: true });
  }
});

test('live bridge surfaces 3 Antigravity Fledglings via GetConversation when ListConversations hangs >5s, without 3.5s status flicker, with real tokens', { timeout: 25000 }, async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'starling-fledglings-live-')));
  const runtime = join(root, 'runtime');
  const home = join(root, 'home');
  const brainDir = join(home, '.gemini', 'antigravity', 'brain');
  mkdirSync(join(runtime, 'bin'), { recursive: true });
  mkdirSync(brainDir, { recursive: true });
  for (const part of ['adapter', 'bridge', 'git', 'ui']) cpSync(join(SOURCE_ROOT, part), join(root, part), { recursive: true });

  const parentId = '11111111-1111-4111-8111-111111111111';
  const k1 = '22222222-2222-4222-8222-222222222221';
  const k2 = '22222222-2222-4222-8222-222222222222';
  const k3 = '22222222-2222-4222-8222-222222222223';

  // Mock hcom with an adhoc row for the bound Antigravity agent (`orion`) to prove real transcript tokens override
  // the `"joined hcom ad hoc: hcom holds no transcript for it"` fallback.
  const hcomRows = [{
    name: 'orion',
    base_name: 'orion',
    tool: 'adhoc',
    status: 'active',
    status_context: 'tool:run_command',
    status_detail: 'working',
    created_at: Math.floor(Date.now() / 1000) - 30,
    directory: root,
    session_id: parentId,
  }];
  writeFileSync(join(runtime, 'bin/hcom'), `#!/usr/bin/env node
const owner = process.ppid;
if (process.argv[2] === 'list') console.log(${JSON.stringify(JSON.stringify(hcomRows))});
else if (process.argv[2] === 'events' && process.argv.includes('--follow')) {
  setInterval(() => { if (owner === 1 || process.ppid !== owner) process.exit(0); }, 1000);
}
`, { mode: 0o755 });
  writeFileSync(join(root, 'PROJECT_ROOM.md'), '# Live Fledglings\n\n## Goal\n\nSurface Antigravity Fledglings without ListConversations.\n');
  writeFileSync(join(runtime, 'swarm-lead.json'), JSON.stringify({ provider: 'CLI', handle: 'operator' }));

  // Write real parent + 3 child transcripts.
  writeTranscript(brainDir, parentId, [
    {
      step_index: 1,
      type: 'PLANNER_RESPONSE',
      created_at: new Date().toISOString(),
      model: 'gemini-4-hydrogen-tiered-xhigh',
      input_tokens: 1000,
      cache_read_tokens: 4000,
      output_tokens: 200,
      tool_calls: [
        { name: 'invoke_subagent', args: { Role: '"Repo Explorer"', TypeName: '"research"', Prompt: '"Map bridge files"' } },
        { name: 'invoke_subagent', args: { Role: '"UI Inspector"', TypeName: '"browser"', Prompt: '"Check Inspector panel"' } },
        { name: 'invoke_subagent', args: { Role: '"Test Runner"', TypeName: '"self"', Prompt: '"Run node tests"' } },
      ],
    },
    {
      step_index: 2,
      type: 'GENERIC',
      created_at: new Date().toISOString(),
      content: [
        `Created the following subagent:\n${JSON.stringify({ conversationId: k1 })}`,
        `Created the following subagent:\n${JSON.stringify({ conversationId: k2 })}`,
        `Created the following subagent:\n${JSON.stringify({ conversationId: k3 })}`,
      ].join('\n'),
    },
    {
      step_index: 3,
      type: 'PLANNER_RESPONSE',
      created_at: new Date().toISOString(),
      model: 'gemini-4-hydrogen-tiered-xhigh',
      input_tokens: 500,
      cache_read_tokens: 5000,
      output_tokens: 150,
      tool_calls: [{ name: 'edit_file', args: { Path: '"bridge/live-starling-server.mjs"' } }],
    },
  ]);
  writeTranscript(brainDir, k1, [
    { step_index: 1, type: 'PLANNER_RESPONSE', created_at: new Date().toISOString(), model: 'gemini-4-hydrogen-tiered-flash', input_tokens: 300, cache_read_tokens: 0, output_tokens: 80, tool_calls: [{ name: 'read_file', args: { Path: '"bridge/native-children-observer.mjs"' } }] },
    { step_index: 2, type: 'PLANNER_RESPONSE', created_at: new Date().toISOString(), model: 'gemini-4-hydrogen-tiered-flash', input_tokens: 400, cache_read_tokens: 300, output_tokens: 120, content: 'Mapped all observer entry points.' },
  ]);
  writeTranscript(brainDir, k2, [
    { step_index: 1, type: 'PLANNER_RESPONSE', created_at: new Date().toISOString(), model: 'gemini-4-hydrogen-tiered-flash', input_tokens: 250, cache_read_tokens: 100, output_tokens: 60, tool_calls: [{ name: 'webview_browser', args: { intention: '"Check Fledglings"', toolSummary: '"Inspecting UI"' } }] },
  ]);
  writeTranscript(brainDir, k3, [
    { step_index: 1, type: 'PLANNER_RESPONSE', created_at: new Date().toISOString(), model: 'gemini-4-hydrogen-tiered-pro', input_tokens: 600, cache_read_tokens: 200, output_tokens: 110, tool_calls: [{ name: 'run_command', args: { CommandLine: '"node --test validation/antigravity-fledglings.test.mjs"', toolSummary: '"Running fledgling tests"' } }] },
  ]);

  let listConversationsCalls = 0;
  const getConvCalls = new Map();
  let bridge;
  const ls = createServer(async (req, res) => {
    let rawBody = '';
    req.setEncoding('utf8');
    for await (const chunk of req) rawBody += chunk;
    if (req.url.endsWith('/ListConversations')) {
      listConversationsCalls++;
      // Intentionally hang > 5s (well past the 2500ms CallConversationService timeout).
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ conversations: [] }));
        }
      }, 6500).unref();
      return;
    }
    if (req.url.endsWith('/StreamAgentStateUpdates')) {
      res.writeHead(200, { 'content-type': 'application/connect+json' });
      const json = Buffer.from(JSON.stringify({ update: { conversationId: parentId, mainTrajectoryUpdate: { lastStepType: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' } } }));
      const header = Buffer.alloc(5);
      header.writeUInt32BE(json.length, 1);
      res.end(Buffer.concat([header, json]));
      return;
    }
    if (req.url.endsWith('/GetConversation')) {
      await delay(5);
      let cid = '';
      try { cid = JSON.parse(rawBody)?.conversationId || ''; } catch {}
      getConvCalls.set(cid, (getConvCalls.get(cid) || 0) + 1);
      if (cid === k3) {
        // Simulate k3 not having an LS state yet to test live `_fromTranscript: true` fallback.
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ code: 'not_found' }));
        return;
      }
      const runState = cid === k1 ? 'RUN_STATE_IDLE' : 'RUN_STATE_RUNNING';
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: cid, state: { runState } }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  }).listen(0, '127.0.0.1');

  t.after(async () => {
    if (bridge && bridge.exitCode === null && bridge.signalCode === null) {
      const exited = once(bridge, 'exit');
      bridge.kill('SIGTERM');
      await exited;
    }
    ls.closeAllConnections();
    await new Promise(resolve => ls.close(resolve));
    rmSync(root, { recursive: true, force: true });
  });
  await once(ls, 'listening');

  writeFileSync(join(runtime, 'agy-ls-env.json'), JSON.stringify({
    lsAddress: `127.0.0.1:${ls.address().port}`,
    csrfToken: 'fixture',
  }));
  writeFileSync(join(runtime, 'antigravity-sessions.json'), JSON.stringify({
    orion: { conversationId: parentId, directory: root, swarm: 'starling', role: 'peer', relayIncoming: true },
  }));

  const reserve = createServer().listen(0, '127.0.0.1');
  await once(reserve, 'listening');
  const port = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));

  const env = { HOME: home, PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, STARLING_PORT: String(port) };
  bridge = spawn(process.execPath, ['bridge/live-starling-server.mjs'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  bridge.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const lines = createInterface({ input: bridge.stdout });
  const startupTimer = setTimeout(() => bridge.kill('SIGTERM'), 7000);
  let listening = false;
  try {
    for await (const l of lines) {
      if (l.includes('"listening":')) { listening = true; break; }
    }
  } finally {
    clearTimeout(startupTimer);
    lines.close();
    bridge.stdout.resume();
  }
  assert.ok(listening, stderr);

  const base = `http://127.0.0.1:${port}`;
  const getSnap = async (refresh = false) => {
    const t0 = performance.now();
    const res = await fetch(`${base}/api/snapshot${refresh ? '?refresh=1' : ''}`, { signal: AbortSignal.timeout(5000) });
    assert.equal(res.status, 200);
    const body = await res.json();
    return {
      ms: performance.now() - t0,
      body,
      modelAgent: body.model.agents.find(a => a.sessionId === parentId),
      stageAgent: body.stage.agents.find(a => a.sessionId === parentId),
    };
  };

  // Warm and wait for GetConversation on parent + children to settle.
  const ready = await waitFor(async () => {
    const s = await getSnap(true);
    return s.modelAgent?.state === 'active' && Array.isArray(s.modelAgent?.children) && s.modelAgent.children.length === 3 && s;
  });

  assert.equal(listConversationsCalls, 0, 'ListConversations must not be called when transcript names spawned subagents');
  assert.ok(ready.ms < 500, `snapshot took ${Math.round(ready.ms)} ms`);
  assert.ok((getConvCalls.get(parentId) || 0) >= 1);
  assert.ok((getConvCalls.get(k1) || 0) >= 1);
  assert.ok((getConvCalls.get(k2) || 0) >= 1);

  // Verify all 3 Fledglings have roles, steps, models, summaries, and expected states.
  const kidsByRole = new Map(ready.modelAgent.children.map(c => [c.role, c]));
  assert.equal(kidsByRole.size, 3);
  assert.deepEqual(
    [kidsByRole.get('Repo Explorer').state, kidsByRole.get('Repo Explorer').kind, kidsByRole.get('Repo Explorer').model, kidsByRole.get('Repo Explorer').steps],
    ['listening', 'research', 'gemini-4-hydrogen-tiered-flash', 2],
  );
  assert.equal(kidsByRole.get('Repo Explorer').summary, 'Mapped all observer entry points.');
  assert.deepEqual(
    [kidsByRole.get('UI Inspector').state, kidsByRole.get('UI Inspector').kind, kidsByRole.get('UI Inspector').model, kidsByRole.get('UI Inspector').steps],
    ['active', 'browser', 'gemini-4-hydrogen-tiered-flash', 1],
  );
  assert.match(kidsByRole.get('UI Inspector').summary, /Inspecting UI/);
  assert.deepEqual(
    [kidsByRole.get('Test Runner').state, kidsByRole.get('Test Runner').kind, kidsByRole.get('Test Runner').model, kidsByRole.get('Test Runner').steps],
    ['active', 'self', 'gemini-4-hydrogen-tiered-pro', 1],
  );
  assert.match(kidsByRole.get('Test Runner').summary, /Running fledgling tests/);

  // Verify genuine Antigravity token telemetry on both stage.agents and model.agents (not adhoc unknown).
  for (const ag of [ready.stageAgent, ready.modelAgent]) {
    assert.ok(ag?.tokens, 'agent.tokens is populated');
    assert.equal(ag.tokens.unknown, false);
    assert.equal(ag.tokens.source, 'antigravity-transcript');
    assert.equal(ag.tokens.total, (1000 + 4000 + 200) + (500 + 5000 + 150));
    assert.equal(ag.tokens.children.length, 3);
    assert.notEqual(ag.tokens.reason, 'joined hcom ad hoc: hcom holds no transcript for it');
  }

  // Verify AGY_CONV_STALE_MS = 30000 prevents the 3.5s "Antigravity status unavailable" flicker
  // during >4.5s of regular /api/snapshot polling (without ?refresh=1).
  const flickerWindowStart = Date.now();
  while (Date.now() - flickerWindowStart < 4500) {
    const snap = await getSnap(false);
    assert.equal(snap.modelAgent?.state, 'active', `unexpected flicker to ${snap.modelAgent?.state}: ${snap.modelAgent?.stateDetail}`);
    assert.equal(snap.modelAgent?.children?.length, 3);
    await delay(250);
  }
});

test('parent + 3-child Antigravity token rollup matches ui/demo.html byCategory contract and preserves unknown counterfactual', () => {
  const brainDir = mkdtempSync(join(tmpdir(), 'starling-agy-tokens-'));
  try {
    const parentId = '33333333-3333-4333-8333-333333333330';
    const c1 = '33333333-3333-4333-8333-333333333331';
    const c2 = '33333333-3333-4333-8333-333333333332';
    const c3 = '33333333-3333-4333-8333-333333333333';

    const parentPath = writeTranscript(brainDir, parentId, [
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-08T02:00:00Z',
        model: 'gemini-4-hydrogen-tiered-xhigh',
        input_tokens: 100,
        cache_read_tokens: 200,
        cache_creation_tokens: 50,
        output_tokens: 30,
        thinking_tokens: 20, // total = 400 -> planning
        tool_calls: [
          { name: 'invoke_subagent', args: { Role: '"Scout"', TypeName: '"research"', Prompt: '"Read files"' } },
          { name: 'invoke_subagent', args: { Role: '"Checker"', TypeName: '"browser"', Prompt: '"Check UI"' } },
          { name: 'invoke_subagent', args: { Role: '"Coder"', TypeName: '"self"', Prompt: '"Write fix"' } },
        ],
      },
      {
        step_index: 2,
        type: 'GENERIC',
        created_at: '2026-12-08T02:00:01Z',
        content: [
          `Created the following subagent:\n${JSON.stringify({ conversationId: c1 })}`,
          `Created the following subagent:\n${JSON.stringify({ conversationId: c2 })}`,
          `Created the following subagent:\n${JSON.stringify({ conversationId: c3 })}`,
        ].join('\n'),
      },
      {
        step_index: 3,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-08T02:00:10Z',
        input_tokens: 200,
        cache_read_tokens: 300,
        output_tokens: 50, // total = 550 -> coding
        tool_calls: [
          { name: 'update_focus', args: { focus: '"Patching code"' } },
          { name: 'edit_file', args: { Path: '"bridge/token-usage.mjs"' } },
        ],
      },
      {
        step_index: 4,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-08T02:00:20Z',
        input_tokens: 150,
        cache_read_tokens: 400,
        output_tokens: 50, // total = 600 -> testing
        tool_calls: [
          { name: 'run_command', args: { CommandLine: '"node --test bridge/token-usage.test.mjs"' } },
        ],
      },
      {
        step_index: 5,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-08T02:00:30Z',
        input_tokens: 100,
        cache_read_tokens: 500,
        output_tokens: 40, // total = 640 -> reading
        tool_calls: [
          { name: 'read_file', args: { Path: '"ui/demo.html"' } },
        ],
      },
      {
        step_index: 6,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-08T02:00:40Z',
        input_tokens: 80,
        cache_read_tokens: 600,
        output_tokens: 20, // total = 700 -> review
        tool_calls: [
          { name: 'run_command', args: { CommandLine: '"./runtime/hcom-env.sh hcom send @lead -- VERDICT: ACCEPT"' } },
        ],
      },
      {
        step_index: 7,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-08T02:00:50Z',
        input_tokens: 50,
        cache_read_tokens: 700,
        output_tokens: 50, // total = 800 -> communication
        content: 'All checks passed.',
      },
    ]);

    writeTranscript(brainDir, c1, [
      { step_index: 1, type: 'PLANNER_RESPONSE', created_at: '2026-12-08T02:00:05Z', input_tokens: 90, cache_read_tokens: 10, output_tokens: 25, tool_calls: [{ name: 'search_web', args: { query: '"starling"' } }] },
    ]);
    writeTranscript(brainDir, c2, [
      { step_index: 1, type: 'PLANNER_RESPONSE', created_at: '2026-12-08T02:00:06Z', input_tokens: 110, cache_read_tokens: 20, output_tokens: 30, tool_calls: [{ name: 'webview_browser', args: { script: '"ok"' } }] },
    ]);
    writeTranscript(brainDir, c3, [
      { step_index: 1, type: 'PLANNER_RESPONSE', created_at: '2026-12-08T02:00:07Z', input_tokens: 130, cache_read_tokens: 30, output_tokens: 40, tool_calls: [{ name: 'write_file', args: { Path: '"out.mjs"' } }] },
    ]);

    const t = readAntigravityTranscriptTokens(parentId, { brainDir, now: () => Date.parse('2026-12-08T02:01:00Z') });
    assert.ok(t);
    assert.equal(t.unknown, false);
    assert.equal(t.source, 'antigravity-transcript');
    assert.equal(t.turns, 6);
    assert.equal(t.total, 400 + 550 + 600 + 640 + 700 + 800);
    assert.deepEqual(t.parts, {
      input: 100 + 200 + 150 + 100 + 80 + 50,
      cacheRead: 200 + 300 + 400 + 500 + 600 + 700,
      cacheWrite: 50,
      output: (30 + 20) + 50 + 50 + 40 + 20 + 50,
    });
    for (const k of TOKEN_CATEGORIES) assert.equal(typeof t.byCategory[k], 'number');
    assert.equal(Object.values(t.byCategory).reduce((a, b) => a + b, 0), t.total);
    assert.equal(Object.values(t.outputByCategory).reduce((a, b) => a + b, 0), t.parts.output);
    assert.deepEqual(t.byCategory, {
      coding: 550,
      review: 700,
      reading: 640,
      testing: 600,
      communication: 800,
      planning: 400,
      other: 0,
    });

    assert.equal(t.children.length, 3);
    assert.deepEqual(t.children.map(c => [c.name, c.kind, c.total]), [
      ['Scout', 'research', 125],
      ['Checker', 'browser', 160],
      ['Coder', 'self', 200],
    ]);
    assert.equal(t.children[0].byCategory.reading, 125);
    assert.equal(t.children[1].byCategory.testing, 160);
    assert.equal(t.children[2].byCategory.coding, 200);

    // Contract check against ui/demo.html / ui/swarm-ui.mjs token normalizer + Inspector Token Mix helpers.
    const normalized = normalizeTokens(t);
    assert.equal(normalized.known, true);
    assert.equal(normalized.total, t.total);
    assert.equal(normalized.children.length, 3);
    const mix = tokenMix(normalized.total, normalized.byCategory);
    assert.ok(mix.every(seg => seg.key !== 'uncategorised'), 'every token belongs to a known ui/demo.html category');
    const hover = tokenHover({ provider: 'Antigravity', variant: 'cobalt', tokens: t });
    assert.ok(hover && hover.segs.length === 6);
    const swarmRollup = swarmTokens([{ provider: 'Antigravity', variant: 'cobalt', tokens: t }]);
    assert.equal(swarmRollup.known, 1);
    assert.equal(swarmRollup.total, t.total + 125 + 160 + 200);

    // Incremental append + memoization check.
    const cachedHit = readAntigravityTranscriptTokens(parentId, { brainDir });
    assert.equal(cachedHit.total, t.total);
    appendFileSync(parentPath, line({
      step_index: 8,
      type: 'PLANNER_RESPONSE',
      created_at: '2026-12-08T02:01:10Z',
      input_tokens: 10,
      cache_read_tokens: 0,
      output_tokens: 5,
      tool_calls: [{ name: 'command_status', args: { TaskId: '"x"' } }],
    }));
    const updated = readAntigravityTranscriptTokens(parentId, { brainDir });
    assert.equal(updated.turns, 7);
    assert.equal(updated.total, t.total + 15);
    assert.equal(updated.byCategory.other, 15);

    // Counterfactual: missing transcript returns null directly and preserves unknown:true on ledger.
    const missingId = '44444444-4444-4444-8444-444444444444';
    assert.equal(readAntigravityTranscriptTokens(missingId, { brainDir }), null);

    const ledger = createTokenLedger({ antigravityBrainDir: brainDir, now: () => Date.parse('2026-12-08T02:02:00Z') });
    const adhocRow = { name: 'orion-adhoc', tool: 'adhoc' };
    const missingAgyRow = { name: 'orion-missing', tool: 'antigravity', session_id: missingId };
    const boundAgyRow = { name: 'orion-bound', tool: 'adhoc', session_id: parentId };
    ledger.refresh([adhocRow, missingAgyRow, boundAgyRow]);

    const uAdhoc = ledger.usageFor(adhocRow);
    assert.equal(uAdhoc.unknown, true);
    assert.equal(uAdhoc.total, null);
    assert.equal(uAdhoc.reason, 'joined hcom ad hoc: hcom holds no transcript for it');

    const uMissing = ledger.usageFor(missingAgyRow);
    assert.equal(uMissing.unknown, true);
    assert.equal(uMissing.total, null);
    assert.equal(uMissing.reason, 'transcript file not found');

    const uBound = ledger.usageFor(boundAgyRow);
    assert.equal(uBound.unknown, false);
    assert.equal(uBound.source, 'antigravity-transcript');
    assert.equal(uBound.total, updated.total);
    assert.equal(uBound.children.length, 3);
  } finally {
    rmSync(brainDir, { recursive: true, force: true });
  }
});
