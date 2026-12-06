// A bound Antigravity conversation the LS cannot return must not be asked about every 3.5 s forever:
// each abandoned request keeps the LS working (a stale session forced the LS to 25 GB).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('..', import.meta.url));

async function startFixture(t, { extraEnv = {}, handle } ) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'starling-agy-backoff-')));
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
  writeFileSync(join(root, 'PROJECT_ROOM.md'), '# Fixture\n\n## Goal\n\nBack off from the LS.\n');
  writeFileSync(join(runtime, 'swarm-lead.json'), JSON.stringify({ provider: 'CLI', handle: 'operator' }));
  const ls = createServer(handle).listen(0, '127.0.0.1');
  let bridge;
  t.after(async () => {
    if (bridge && bridge.exitCode === null && bridge.signalCode === null) { const exited = once(bridge, 'exit'); bridge.kill('SIGTERM'); await exited; }
    ls.closeAllConnections();
    await new Promise(resolve => ls.close(resolve));
    rmSync(root, { recursive: true, force: true });
  });
  await once(ls, 'listening');
  writeFileSync(join(runtime, 'agy-ls-env.json'), JSON.stringify({ lsAddress: `127.0.0.1:${ls.address().port}`, csrfToken: 'fixture' }));
  writeFileSync(join(runtime, 'antigravity-sessions.json'), JSON.stringify({
    native: { conversationId: 'idle-session', directory: root, swarm: 'starling', role: 'peer', relayIncoming: true },
  }));
  const reserve = createServer().listen(0, '127.0.0.1');
  await once(reserve, 'listening');
  const port = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  const env = { HOME: join(root, 'home'), PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, STARLING_PORT: String(port), ...extraEnv };
  bridge = spawn(process.execPath, ['bridge/live-starling-server.mjs'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  bridge.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const lines = createInterface({ input: bridge.stdout });
  let listening = false;
  for await (const line of lines) if (line.includes('"listening":')) { listening = true; break; }
  lines.close();
  bridge.stdout.resume();
  assert.ok(listening, stderr);
  return `http://127.0.0.1:${port}`;
}

test('an idle conversation\'s trajectory is read when it stops, then less and less often', { timeout: 60000 }, async t => {
  let runState = 'RUN_STATE_IDLE';
  const streams = [];
  const base = await startFixture(t, {
    extraEnv: { STARLING_AGY_QUOTA_PROBE_MS: '2000' },
    handle: (req, res) => {
      req.resume();
      if (req.url.endsWith('/StreamAgentStateUpdates')) {
        streams.push(Date.now());
        res.writeHead(200, { 'content-type': 'application/connect+json' });
        const json = Buffer.from(JSON.stringify({ update: { conversationId: 'idle-session', mainTrajectoryUpdate: { lastStepType: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' } } }));
        const header = Buffer.alloc(5); header.writeUInt32BE(json.length, 1);
        return res.end(Buffer.concat([header, json]));
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(req.url.endsWith('/GetConversation') ? { id: 'idle-session', state: { runState } } : { conversations: [] }));
    },
  });
  const snap = refresh => fetch(`${base}/api/snapshot${refresh ? '?refresh=1' : ''}`, { signal: AbortSignal.timeout(5000) }).then(r => r.json());
  const started = Date.now();
  while (Date.now() - started < 20000) { await snap(); await delay(300); }
  const idleReads = streams.filter(at => at - started <= 20000).length;
  t.diagnostic(`trajectory reads of an idle conversation in 20 s at a 2 s base: ${idleReads}`);
  assert.ok(idleReads >= 1, 'a stopped conversation is read once');
  assert.ok(idleReads <= 4, `an idle conversation's trajectory was read ${idleReads} times in 20 s; it should back off (2, 4, 8, 16 s)`);
  // Running again resets the count: the next stop is read straight away.
  runState = 'RUN_STATE_RUNNING';
  for (let i = 0; i < 10; i++) { await snap(true); await delay(500); }
  const before = streams.length;
  runState = 'RUN_STATE_IDLE';
  const deadline = Date.now() + 9000;
  while (Date.now() < deadline && streams.length === before) { await snap(true); await delay(300); }
  assert.ok(streams.length > before, 'a conversation that ran and stopped again is read at once');
});

test('background refreshes back off from a conversation the LS cannot return', { timeout: 40000 }, async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'starling-agy-backoff-')));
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
  writeFileSync(join(root, 'PROJECT_ROOM.md'), '# Fixture\n\n## Goal\n\nBack off from a gone session.\n');
  writeFileSync(join(runtime, 'swarm-lead.json'), JSON.stringify({ provider: 'CLI', handle: 'operator' }));
  let gone = true;
  const asked = [];
  const ls = createServer((req, res) => {
    req.resume();
    if (req.url.endsWith('/GetConversation')) asked.push(Date.now());
    if (gone) { res.writeHead(404, { 'content-type': 'application/json' }); return res.end('{"code":"not_found"}'); }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(req.url.endsWith('/GetConversation') ? { id: 'gone-session', state: { runState: 'RUN_STATE_RUNNING' } } : { conversations: [] }));
  }).listen(0, '127.0.0.1');
  let bridge;
  t.after(async () => {
    if (bridge && bridge.exitCode === null && bridge.signalCode === null) { const exited = once(bridge, 'exit'); bridge.kill('SIGTERM'); await exited; }
    ls.closeAllConnections();
    await new Promise(resolve => ls.close(resolve));
    rmSync(root, { recursive: true, force: true });
  });
  await once(ls, 'listening');
  writeFileSync(join(runtime, 'agy-ls-env.json'), JSON.stringify({ lsAddress: `127.0.0.1:${ls.address().port}`, csrfToken: 'fixture' }));
  writeFileSync(join(runtime, 'antigravity-sessions.json'), JSON.stringify({
    native: { conversationId: 'gone-session', directory: root, swarm: 'starling', role: 'peer', relayIncoming: true },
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
  let listening = false;
  for await (const line of lines) if (line.includes('"listening":')) { listening = true; break; }
  lines.close();
  bridge.stdout.resume();
  assert.ok(listening, stderr);
  const base = `http://127.0.0.1:${port}`;
  const agent = async (refresh = false) => {
    const body = await (await fetch(`${base}/api/snapshot${refresh ? '?refresh=1' : ''}`, { signal: AbortSignal.timeout(5000) })).json();
    return body.model.agents.find(a => a.sessionId === 'gone-session');
  };
  // The board's own refreshes: no ?refresh=1, a snapshot every 300 ms for 20 s.
  const started = Date.now();
  while (Date.now() - started < 20000) { await agent(); await delay(300); }
  const inWindow = asked.filter(at => at - started <= 20000).length;
  t.diagnostic(`GetConversation for a gone session in 20 s: ${inWindow}`);
  assert.ok(inWindow >= 1, 'the session is still checked');
  assert.ok(inWindow <= 3, `a gone session was asked about ${inWindow} times in 20 s; it should back off (3.5 s, 7 s, 14 s ...)`);
  // When it comes back, an explicit refresh sees it at once rather than after the backoff.
  gone = false;
  const deadline = Date.now() + 9000;
  let back;
  while (Date.now() < deadline && (back = await agent(true))?.state !== 'active') await delay(200);
  assert.equal(back?.state, 'active', 'an explicit refresh finds the session again');
});

test('a failing child listing backs off while the conversation itself is still checked', { timeout: 60000 }, async t => {
  const lists = [];
  const gets = [];
  const base = await startFixture(t, {
    handle: (req, res) => {
      req.resume();
      if (req.url.endsWith('/ListConversations')) { lists.push(Date.now()); res.writeHead(500, { 'content-type': 'application/json' }); return res.end('{"code":"internal"}'); }
      if (req.url.endsWith('/GetConversation')) gets.push(Date.now());
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: 'idle-session', state: { runState: 'RUN_STATE_RUNNING' } }));
    },
  });
  const started = Date.now();
  while (Date.now() - started < 20000) { await fetch(`${base}/api/snapshot`, { signal: AbortSignal.timeout(5000) }).then(r => r.json()); await delay(300); }
  const inWindow = at => at - started <= 20000;
  const listCount = lists.filter(inWindow).length;
  const getCount = gets.filter(inWindow).length;
  t.diagnostic(`in 20 s: ${getCount} GetConversation, ${listCount} failing ListConversations`);
  assert.ok(getCount >= 4, `the conversation itself is still checked at its normal cadence (${getCount})`);
  assert.ok(listCount <= 3, `a failing child listing was asked ${listCount} times in 20 s; it should back off (3.5 s, 7 s, 14 s ...)`);
});
