import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('..', import.meta.url));
const conversationId = 'native-fixture-session';

async function waitFor(check) {
  const deadline = Date.now() + 9000;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await delay(80);
  }
  assert.fail('The fixture did not reach the expected state');
}

test('snapshots and work requests remain available while the Antigravity LS stalls after headers', { timeout: 22000 }, async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'starling-agy-snapshot-')));
  const runtime = join(root, 'runtime');
  mkdirSync(join(runtime, 'bin'), { recursive: true });
  mkdirSync(join(root, 'home'));
  for (const part of ['adapter', 'bridge', 'git', 'ui']) cpSync(join(source, part), join(root, part), { recursive: true });
  writeFileSync(join(runtime, 'bin/hcom'), `#!/usr/bin/env node
const owner = process.ppid;
if (process.argv[2] === 'list') console.log('[]');
else if (process.argv[2] === 'events' && process.argv.includes('--follow')) {
  setInterval(() => { if (owner === 1 || process.ppid !== owner) process.exit(0); }, 1000);
}
`, { mode: 0o755 });
  writeFileSync(join(root, 'PROJECT_ROOM.md'), '# Fixture\n\n## Goal\n\nKeep work available during LS timeouts.\n');
  writeFileSync(join(runtime, 'swarm-lead.json'), JSON.stringify({ provider: 'CLI', handle: 'operator' }));

  let stallBody = true;
  let runState = 'RUN_STATE_RUNNING';
  const resetsAt = new Date(Date.now() + 3600_000).toISOString();
  let stalledRequests = 0;
  let bridge;
  const ls = createServer((req, res) => {
    req.resume();
    const trajectory = req.url.endsWith('/StreamAgentStateUpdates');
    res.writeHead(200, { 'content-type': trajectory ? 'application/connect+json' : 'application/json' });
    res.flushHeaders();
    if (stallBody) { if (!trajectory) stalledRequests++; return; }
    if (trajectory) {
      const update = {
        conversationId,
        status: 'CASCADE_RUN_STATUS_IDLE',
        mainTrajectoryUpdate: {
          lastStepType: 'CORTEX_STEP_TYPE_ERROR_MESSAGE',
          lastStepError: {
            errorCode: 429,
            userErrorMessage: 'Individual quota limit reached',
            details: JSON.stringify({ error: { details: [{ metadata: { quotaResetTimeStamp: resetsAt } }] } }),
          },
        },
      };
      const json = Buffer.from(JSON.stringify({ update }));
      const header = Buffer.alloc(5);
      header.writeUInt32BE(json.length, 1);
      res.end(Buffer.concat([header, json]));
      return;
    }
    res.end(JSON.stringify(req.url.endsWith('/GetConversation')
      ? { id: conversationId, state: { runState } }
      : { conversations: [] }));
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
    lsAddress: `127.0.0.1:${ls.address().port}`, csrfToken: 'fixture',
  }));
  const reserve = createServer().listen(0, '127.0.0.1');
  await once(reserve, 'listening');
  const port = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  const env = { HOME: join(root, 'home'), PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, STARLING_PORT: String(port) };
  bridge = spawn(process.execPath, ['bridge/live-starling-server.mjs'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  bridge.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const lines = createInterface({ input: bridge.stdout });
  const startupTimer = setTimeout(() => bridge.kill('SIGTERM'), 6500);
  let listening = false;
  try {
    for await (const line of lines) {
      if (line.includes('"listening":')) { listening = true; break; }
    }
  } finally {
    clearTimeout(startupTimer);
    lines.close();
    bridge.stdout.resume();
  }
  assert.ok(listening, stderr);
  const base = `http://127.0.0.1:${port}`;
  const token = readFileSync(join(runtime, 'bridge-ipc.token'), 'utf8').trim();
  const request = async (path, init) => {
    const started = performance.now();
    const response = await fetch(base + path, { ...init, signal: AbortSignal.timeout(5000) });
    const body = await response.json();
    return { body, status: response.status, ms: performance.now() - started };
  };
  const snapshot = async (refresh = false) => {
    const result = await request(`/api/snapshot${refresh ? '?refresh=1' : ''}`);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return { ...result, agent: result.body.model.agents.find(agent => agent.sessionId === conversationId) };
  };
  // Warm the bridge's local projection before introducing the cold native session.
  await snapshot(true);
  writeFileSync(join(runtime, 'antigravity-sessions.json'), JSON.stringify({
    native: { conversationId, directory: root, swarm: 'starling', role: 'peer', relayIncoming: true },
  }));
  const first = await snapshot(true);
  assert.ok(first.ms < 500, `cold snapshot took ${Math.round(first.ms)} ms with a stalled LS body`);
  assert.equal(first.agent?.state, 'unknown');
  await waitFor(() => stalledRequests >= 2);
  const samples = [];
  for (let i = 0; i < 20; i++) samples.push((await snapshot(i % 5 === 0)).ms);
  samples.sort((a, b) => a - b);
  const p95 = samples[Math.ceil(samples.length * 0.95) - 1];
  assert.ok(p95 < 500, `snapshot p95 ${Math.round(p95)} ms with a stalled LS body`);
  t.diagnostic(`stalled LS: cold ${Math.round(first.ms)} ms, p95 ${Math.round(p95)} ms (${samples.length} snapshots)`);

  const work = await request('/api/swarms/starling/work', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-starling-token': token },
    body: JSON.stringify({ action: 'add', type: 'human', sender: 'operator', body: 'Fixture work' }),
  });
  assert.equal(work.status, 200, JSON.stringify(work.body));
  assert.ok(work.ms < 500, `work request took ${Math.round(work.ms)} ms`);
  assert.equal((await snapshot(true)).body.stage.work.requests.find(item => item.id === work.body.item.id)?.state, 'open');
  const done = await request('/api/swarms/starling/work', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-starling-token': token },
    body: JSON.stringify({ action: 'done', id: work.body.item.id, sender: 'operator' }),
  });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.item.state, 'done');

  stallBody = false;
  const recovered = await waitFor(async () => {
    const { agent } = await snapshot(true);
    return agent?.state === 'active' && agent;
  });
  assert.ok(Number.isFinite(Date.parse(recovered.observedAt)));
  assert.deepEqual(recovered.children, []);

  runState = 'RUN_STATE_IDLE';
  const grounded = await waitFor(async () => {
    const { agent } = await snapshot(true);
    return agent?.state === 'blocked' && agent;
  });
  assert.equal(grounded.capacity?.state, 'exhausted');
  assert.equal(grounded.capacity?.resetsAt, resetsAt);

  runState = 'RUN_STATE_RUNNING';
  const running = await waitFor(async () => {
    const { agent } = await snapshot(true);
    return agent?.state === 'active' && agent.capacity?.state !== 'exhausted' && agent;
  });
  stallBody = true;
  const aged = await waitFor(async () => {
    const { agent } = await snapshot(true);
    return agent?.state === 'unknown' && agent;
  });
  assert.equal(aged.observedAt, running.observedAt, 'keep the last successful observation when status becomes unknown');
  assert.equal(aged.children, null);

  const stop = await request('/api/swarms/starling/stop', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-starling-token': token },
    body: JSON.stringify({ confirm: true, goalStartedAt: first.body.goal.startedAt }),
  });
  assert.equal(stop.status, 409, JSON.stringify(stop.body));
  assert.ok(stop.body.remaining.some(worker => worker.handle === 'native'));
});
