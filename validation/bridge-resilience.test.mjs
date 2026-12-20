import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs, { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { createServer } from 'node:net';
import { request as httpRequest } from 'node:http';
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

test('bridge uses 4KB head read, bounded tail replay, idle board-sync skip, timing-safe CSRF, and SSE error safety', { timeout: 25000 }, async t => {
  const { root, runtime } = fixture(t);
  const port = await freePort();
  const hcomDir = join(runtime, 'hcom-state');
  mkdirSync(hcomDir, { recursive: true });
  mkdirSync(join(runtime, 'bin'));
  const journalFile = join(runtime, 'journal-stream.jsonl');
  const spyLog = join(runtime, 'fs-spy.jsonl');
  const resetTrigger = join(hcomDir, 'emit-reset');
  const roster = join(hcomDir, 'roster.json');
  writeFileSync(roster, JSON.stringify([{
    name: 'pico', base_name: 'pico', tag: 'starling', tool: 'claude', status: 'listening',
    directory: root, session_id: 'pico-s1', created_at: Math.floor(Date.now() / 1000),
  }]));

  // Write a >10 MB journal with a valid timestamp in bytes 0..400.
  const firstTs = '2026-01-02T03:04:05.000Z';
  const pad = 'x'.repeat(260);
  const lines = [`{"id":1,"type":"message","ts":"${firstTs}","instance":"pico","data":{"from":"pico","text":"head"}}\n`];
  for (let i = 2; i <= 36_000; i++) {
    lines.push(`{"id":${i},"type":"status","pad":"${pad}"}\n`);
  }
  const journalBytes = Buffer.from(lines.join(''), 'utf-8');
  assert.ok(journalBytes.length > 10 * 1024 * 1024);
  writeFileSync(journalFile, journalBytes);

  writeFileSync(join(root, 'spy-journal.mjs'), `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const target = ${JSON.stringify(journalFile)};
const spyLog = ${JSON.stringify(spyLog)};
const origReadFileSync = fs.readFileSync;
const origOpenSync = fs.openSync;
const origReadSync = fs.readSync;
const origCloseSync = fs.closeSync;
const fds = new Map();
const log = obj => fs.appendFileSync(spyLog, JSON.stringify(obj) + '\\n');
fs.readFileSync = (file, ...args) => {
  if (String(file) === target) log({ op: 'readFileSync', file: String(file) });
  return origReadFileSync(file, ...args);
};
fs.openSync = (file, ...args) => {
  const fd = origOpenSync(file, ...args);
  if (String(file) === target) fds.set(fd, true);
  return fd;
};
fs.readSync = (fd, buf, off, len, pos) => {
  const n = origReadSync(fd, buf, off, len, pos);
  if (fds.has(fd)) log({ op: 'readSync', pos, reqLen: len, bytes: n });
  return n;
};
fs.closeSync = fd => {
  fds.delete(fd);
  return origCloseSync(fd);
};
syncBuiltinESMExports();
`);

  writeFileSync(join(runtime, 'bin/hcom'), `#!/usr/bin/env node
const { existsSync, readFileSync, unlinkSync } = require('node:fs');
const { join } = require('node:path');
const command = process.argv[2];
if (command === 'list') {
  console.log(readFileSync(join(process.env.HCOM_DIR, 'roster.json'), 'utf8'));
} else if (command === 'events' && process.argv.includes('--follow')) {
  const trigger = ${JSON.stringify(resetTrigger)};
  const timer = setInterval(() => {
    if (existsSync(trigger)) {
      try { unlinkSync(trigger); } catch {}
      process.stdout.write(JSON.stringify({ db_reset: true }) + '\\n');
      process.stdout.write(JSON.stringify({ id: 1, type: 'message', ts: '2026-12-20T12:34:56.000Z', instance: 'pico', data: { from: 'pico', text: 'post-reset' } }) + '\\n');
    }
  }, 50);
  timer.unref();
  setInterval(() => {}, 1000);
}
`, { mode: 0o755 });

  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('ANTIGRAVITY_')));
  const bridge = spawn(process.execPath, ['--import', './spy-journal.mjs', 'bridge/live-starling-server.mjs'], {
    cwd: root, env: { ...env, STARLING_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    if (bridge.exitCode !== null || bridge.signalCode !== null) return;
    const exited = once(bridge, 'exit');
    bridge.kill('SIGTERM');
    await exited;
  });

  let errors = '';
  bridge.stderr.setEncoding('utf8').on('data', chunk => { errors += chunk; });
  const outLines = createInterface({ input: bridge.stdout });
  let listenInfo = null;
  for await (const line of outLines) {
    if (line.includes('"listening":')) { listenInfo = JSON.parse(line); break; }
  }
  bridge.stdout.resume();
  assert.equal(bridge.exitCode, null, errors);
  assert.equal(listenInfo.initialCursor, 36_000);

  const base = `http://127.0.0.1:${port}`;
  const initialSnap = await fetch(`${base}/api/snapshot?refresh=1`, { signal: AbortSignal.timeout(7000) });
  assert.equal(initialSnap.status, 200);
  const initialBody = await initialSnap.json();
  assert.equal(initialBody.swarms[0].goal.startedAt, firstTs);

  const readSpy = () => readFileSync(spyLog, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
  const spyAfterBoot = readSpy();
  assert.equal(spyAfterBoot.filter(e => e.op === 'readFileSync').length, 0, 'journal-stream.jsonl must never use readFileSync');
  const headReadsBeforeReset = spyAfterBoot.filter(e => e.op === 'readSync' && e.pos === 0);
  assert.ok(headReadsBeforeReset.length >= 1, 'resolveSwarmStartedAt must read journal head via readSync');
  assert.ok(headReadsBeforeReset.every(e => e.reqLen <= 4096 && e.bytes <= 4096), `head read exceeded 4KB: ${JSON.stringify(headReadsBeforeReset)}`);
  const totalTailReadBytes = spyAfterBoot.filter(e => e.op === 'readSync').reduce((sum, e) => sum + e.bytes, 0);
  assert.ok(totalTailReadBytes < journalBytes.length, `expected bounded tail + head read < ${journalBytes.length}, got ${totalTailReadBytes}`);

  // db_reset must clear cachedEarliestJournalTs and re-read the new head (<= 4KB)
  writeFileSync(resetTrigger, '');
  let postResetSawHead = false;
  for (const until = Date.now() + 5000; Date.now() < until;) {
    const r = await fetch(`${base}/api/snapshot?refresh=1`, { signal: AbortSignal.timeout(5000) });
    assert.equal(r.status, 200);
    const body = await r.json();
    const headCount = readSpy().filter(e => e.op === 'readSync' && e.pos === 0).length;
    if (body.cursor === 1 && headCount > headReadsBeforeReset.length) {
      postResetSawHead = true;
      break;
    }
    await delay(100);
  }
  assert.ok(postResetSawHead, 'db_reset must invalidate cached head timestamp and re-read the first 4KB');
  assert.equal(readSpy().filter(e => e.op === 'readFileSync').length, 0);

  // CSRF timing-safe check: reject missing, wrong same-length, and multi-byte same-.length token without crashing
  const token = readFileSync(join(runtime, 'bridge-ipc.token'), 'utf8').trim();
  const multiByteSameLen = 'é'.repeat(token.length);
  for (const badToken of ['', '0'.repeat(token.length), multiByteSameLen]) {
    const resp = await fetch(`${base}/api/goal`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(badToken ? { 'x-starling-token': badToken } : {}) },
      body: JSON.stringify({ goal: 'should fail' }),
    });
    assert.equal(resp.status, 400, `bad token length=${badToken.length} must be rejected cleanly`);
  }

  // Idle SSE client must not cause board projection files to be rewritten every 2.5s
  const membersFile = join(runtime, 'projected-swarm-appdata', 'brain', '00000000-0000-4000-8000-000073746172', '.system_generated', 'swarm', 'members.json');
  for (const until = Date.now() + 4000; Date.now() < until && !existsSync(membersFile);) await delay(100);
  assert.ok(existsSync(membersFile), 'initial board projection should exist');
  const streamAbort = new AbortController();
  const sseRes = await fetch(`${base}/api/stream`, { signal: streamAbort.signal });
  const reader = sseRes.body.getReader();
  await readFrame(reader, () => true);
  // Wait for startup/post-reset debounced board sync (1.5s) to settle before measuring the idle window.
  let mtimeBeforeIdle = fs.statSync(membersFile).mtimeMs;
  let settledAt = Date.now();
  for (const until = Date.now() + 6000; Date.now() < until && Date.now() - settledAt < 2000;) {
    await delay(200);
    const cur = fs.statSync(membersFile).mtimeMs;
    if (cur !== mtimeBeforeIdle) { mtimeBeforeIdle = cur; settledAt = Date.now(); }
  }
  await delay(4600); // span at least one 2.5s poll tick + 1.5s boardSyncTimer debounce
  assert.equal(fs.statSync(membersFile).mtimeMs, mtimeBeforeIdle, 'idle poll ticks must not rewrite projected board files');
  streamAbort.abort();

  // Abrupt TCP RST on an SSE connection must not crash the bridge
  await new Promise(ok => {
    const req = httpRequest({ host: '127.0.0.1', port, path: '/api/stream' }, res => {
      res.once('data', () => {
        req.socket?.destroy(new Error('ECONNRESET'));
        setTimeout(ok, 150);
      });
    });
    req.on('error', () => {});
    req.end();
  });
  const health = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(5000) });
  assert.equal(health.status, 200);
  assert.equal((await health.json()).ok, true);
  assert.equal(bridge.exitCode, null, errors);
});

test('project-to-swarm-board uses bounded tail replay without readFileSync on journal-stream.jsonl', async t => {
  const { root, runtime } = fixture(t);
  mkdirSync(runtime, { recursive: true });
  const journalFile = join(runtime, 'journal-stream.jsonl');
  const pad = 'z'.repeat(260);
  const chunks = [];
  for (let i = 1; i <= 36_000; i++) chunks.push(`{"id":${i},"type":"status","pad":"${pad}"}\n`);
  chunks.push('{"id":36001,"type":"message","ts":"2026-12-20T00:00:00Z","data":{"from":"pico","text":"tail-msg"}}\n');
  writeFileSync(journalFile, chunks.join(''));

  const origReadFileSync = fs.readFileSync;
  const origOpenSync = fs.openSync;
  const origReadSync = fs.readSync;
  const origCloseSync = fs.closeSync;
  const journalFds = new Set();
  let fullReads = 0;
  let totalReadSync = 0;
  try {
    fs.readFileSync = (file, ...args) => {
      if (String(file) === journalFile) fullReads++;
      return origReadFileSync(file, ...args);
    };
    fs.openSync = (file, ...args) => {
      const fd = origOpenSync(file, ...args);
      if (String(file) === journalFile) journalFds.add(fd);
      return fd;
    };
    fs.readSync = (fd, buf, off, len, pos) => {
      const n = origReadSync(fd, buf, off, len, pos);
      if (journalFds.has(fd)) totalReadSync += n;
      return n;
    };
    fs.closeSync = fd => {
      journalFds.delete(fd);
      return origCloseSync(fd);
    };
    syncBuiltinESMExports();
    const { writeSwarmBoardProjection } = await import(pathToFileURL(join(root, 'bridge/project-to-swarm-board.mjs')).href);
    const result = await writeSwarmBoardProjection({ roster: [] });
    assert.equal(fullReads, 0, 'project-to-swarm-board must not call readFileSync on journal-stream.jsonl');
    assert.equal(result.journalCursor, 36_001);
    assert.equal(result.boardPosts, 1);
    assert.ok(totalReadSync <= 8 * 1024 * 1024, `expected bounded tail read <= 8 MiB, got ${totalReadSync}`);
  } finally {
    fs.readFileSync = origReadFileSync;
    fs.openSync = origOpenSync;
    fs.readSync = origReadSync;
    fs.closeSync = origCloseSync;
    syncBuiltinESMExports();
  }
});
