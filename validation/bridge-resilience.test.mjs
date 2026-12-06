import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs, { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const source = fileURLToPath(new URL('..', import.meta.url));

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'starling-bridge-resilience-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of ['adapter', 'bridge', 'git', 'ui']) cpSync(join(source, folder), join(root, folder), { recursive: true });
  return { root, runtime: join(root, 'runtime') };
}

async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function readFrame(reader, check) {
  const decoder = new TextDecoder();
  let received = '';
  for (;;) {
    const { value, done } = await reader.read();
    assert.equal(done, false, 'the SSE stream must stay open');
    received += decoder.decode(value, { stream: true });
    let boundary;
    while ((boundary = received.indexOf('\n\n')) !== -1) {
      const frame = received.slice(0, boundary);
      received = received.slice(boundary + 2);
      if (!frame.startsWith('event: snapshot\n')) continue;
      const snapshot = JSON.parse(frame.split('\ndata: ')[1]);
      if (check(snapshot)) return snapshot;
    }
  }
}

test('mounted snapshot and SSE keep the last good roster when hcom list fails', { timeout: 20000 }, async t => {
  const { root, runtime } = fixture(t);
  const port = await freePort();
  const hcomDir = join(runtime, 'hcom-state');
  const swarm = 'resilience-fixture';
  const row = name => ({
    name, base_name: name, tag: swarm, tool: 'claude', status: 'listening', directory: root,
    session_id: name, created_at: Math.floor(Date.now() / 1000),
  });
  const roster = join(hcomDir, 'roster.json');
  const fail = join(hcomDir, 'fail-list');
  mkdirSync(hcomDir, { recursive: true });
  mkdirSync(join(runtime, 'bin'));
  const membership = join(runtime, 'swarm-members.json');
  const membershipAttempts = join(runtime, 'membership-attempts');
  const priorMembership = JSON.stringify({ swarms: { [swarm]: { handles: ['old'], directory: root } } });
  writeFileSync(membership, priorMembership);
  writeFileSync(join(root, 'fail-membership.mjs'), `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const original = fs.writeFileSync;
let attempts = 0;
fs.writeFileSync = (file, data, ...args) => {
  if (String(file) === ${JSON.stringify(membership)} || String(file).startsWith(${JSON.stringify(membership + '.')})) {
    original(${JSON.stringify(membershipAttempts)}, String(++attempts));
    original(file, 'only the first bytes fit');
    throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
  }
  return original(file, data, ...args);
};
syncBuiltinESMExports();
`);
  writeFileSync(roster, JSON.stringify([row('pico')]));
  writeFileSync(join(runtime, 'bin/hcom'), `#!/usr/bin/env node
const { existsSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const command = process.argv[2];
if (command === 'list') {
  if (existsSync(join(process.env.HCOM_DIR, 'fail-list'))) {
    console.error('SECRET-HCOM-FIXTURE');
    process.exit(17);
  }
  console.log(readFileSync(join(process.env.HCOM_DIR, 'roster.json'), 'utf8'));
} else if (command === 'events' && process.argv.includes('--follow')) {
  setInterval(() => {}, 1000);
}
`, { mode: 0o755 });
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('ANTIGRAVITY_')));
  const bridge = spawn(process.execPath, ['--import', './fail-membership.mjs', 'bridge/live-starling-server.mjs'], {
    cwd: root, env: { ...env, STARLING_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const streamAbort = new AbortController();
  t.after(async () => {
    streamAbort.abort();
    if (bridge.exitCode !== null || bridge.signalCode !== null) return;
    const exited = once(bridge, 'exit');
    bridge.kill('SIGTERM');
    await exited;
  });
  let errors = '';
  bridge.stderr.setEncoding('utf8').on('data', chunk => { errors += chunk; });
  const lines = createInterface({ input: bridge.stdout });
  for await (const line of lines) if (line.includes('"listening":')) break;
  bridge.stdout.resume();
  assert.equal(bridge.exitCode, null, errors);

  const base = `http://127.0.0.1:${port}`;
  const handles = payload => (payload.swarms.find(entry => entry.id === swarm)?.model.agents || [])
    .map(agent => agent.id.split('/').at(-1));
  const request = () => fetch(`${base}/api/snapshot?refresh=1`, { signal: AbortSignal.timeout(7000) });
  const warm = await request();
  assert.equal(warm.status, 200);
  assert.deepEqual(handles(await warm.json()), ['pico']);
  assert.equal(readFileSync(membership, 'utf8'), priorMembership);
  assert.equal(readFileSync(membershipAttempts, 'utf8'), '1');
  const stream = await fetch(`${base}/api/stream`, { signal: streamAbort.signal });
  const frames = stream.body.getReader();
  assert.deepEqual(handles(await readFrame(frames, () => true)), ['pico']);

  writeFileSync(fail, '');
  writeFileSync(join(runtime, 'swarm-lead.json'), '{}');
  const stale = await request();
  assert.equal(stale.status, 200, 'a transient roster failure must leave the last good snapshot available');
  const stalePayload = await stale.json();
  assert.deepEqual(handles(stalePayload), ['pico']);
  assert.equal(stalePayload.snapshotStale, true);
  assert.ok(stalePayload.rosterAgeMs > 0);
  const staleFrame = await readFrame(frames, frame => frame.snapshotStale);
  assert.deepEqual(handles(staleFrame), ['pico']);
  assert.ok(staleFrame.rosterAgeMs > 0);

  const repeated = await request();
  assert.equal(repeated.status, 200);
  const repeatedPayload = await repeated.json();
  assert.equal(repeatedPayload.snapshotStale, true);
  assert.ok(repeatedPayload.rosterAgeMs >= stalePayload.rosterAgeMs);
  const warnings = errors.split('\n').filter(line => /hcom list --json/.test(line));
  assert.equal(warnings.length, 1, errors);
  assert.match(warnings[0], /exit 17/);
  assert.doesNotMatch(errors, /SECRET-HCOM-FIXTURE/);
  assert.equal(errors.split('\n').filter(line => /swarm membership snapshot: ENOSPC/.test(line)).length, 1);
  assert.equal(readFileSync(membershipAttempts, 'utf8'), '1');
  assert.equal(readFileSync(membership, 'utf8'), priorMembership);

  writeFileSync(roster, JSON.stringify([row('tern')]));
  rmSync(fail);
  let recovered;
  for (const until = Date.now() + 6000; Date.now() < until;) {
    const response = await request();
    assert.equal(response.status, 200);
    const current = await response.json();
    if (!current.snapshotStale) {
      recovered = current;
      break;
    }
    await delay(100);
  }
  assert.ok(recovered, 'a good roster refresh clears the stale snapshot');
  assert.deepEqual(handles(recovered), ['tern']);
  assert.deepEqual(handles(await readFrame(frames, frame => !frame.snapshotStale && handles(frame).includes('tern'))), ['tern']);
});

test('the board projection preserves the complete previous files during ENOSPC and retries once per minute', async t => {
  const { root } = fixture(t);
  const projection = pathToFileURL(join(root, 'bridge/project-to-swarm-board.mjs'));
  const originalWrite = fs.writeFileSync;
  const originalClock = Date.now;
  const originalWarn = console.warn;
  const warnings = [];
  let time = Date.now();
  let full = false;
  let attempts = 0;
  const originalBoardPaths = [];
  try {
    Date.now = () => time;
    console.warn = (...args) => { warnings.push(args.join(' ')); };
    fs.writeFileSync = (file, bytes, ...options) => {
      if (full && /members\.json(?:\..*\.tmp)?$/.test(String(file))) {
        attempts++;
        originalWrite(file, 'partial write');
        throw Object.assign(new Error('disk full at /sensitive/path'), { code: 'ENOSPC' });
      }
      return originalWrite(file, bytes, ...options);
    };
    syncBuiltinESMExports();
    const { writeSwarmBoardProjection } = await import(projection.href);
    const write = body => writeSwarmBoardProjection({
      prebuiltModel: { title: 'Fixture', agents: [] }, cursor: 1,
      events: [{ id: 1, type: 'message', ts: new Date(time).toISOString(), data: { from: 'pico', text: body } }],
    });
    const initial = await write('old board contents');
    for (const name of readdirSync(initial.swarmDir)) {
      const path = join(initial.swarmDir, name);
      originalBoardPaths.push([path, readFileSync(path, 'utf8')]);
    }
    assert.equal(originalBoardPaths.length, 4);
    full = true;
    await assert.doesNotReject(write('new contents'));
    for (const [path, original] of originalBoardPaths) assert.equal(readFileSync(path, 'utf8'), original);
    assert.equal(readdirSync(initial.swarmDir).length, 4, 'failed temp files must be removed');
    time += 59_999;
    await write('still too full');
    assert.equal(attempts, 1);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /board.*ENOSPC/i);
    assert.doesNotMatch(warnings[0], /sensitive/);
    time += 1;
    await write('retry while still full');
    assert.equal(attempts, 2);
    assert.equal(warnings.length, 2);
    full = false;
    time += 60_000;
    await write('recovered board contents');
    const board = join(initial.swarmDir, 'board.jsonl');
    assert.equal(existsSync(board), true);
    assert.match(readFileSync(board, 'utf8'), /recovered board contents/);
  } finally {
    fs.writeFileSync = originalWrite;
    syncBuiltinESMExports();
    Date.now = originalClock;
    console.warn = originalWarn;
  }
});
