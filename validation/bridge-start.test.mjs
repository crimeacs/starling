// `./starling up` on a busy machine: a bridge that takes several seconds to answer is waited for,
// one that exits is reported at once, and fixture teardown leaves zero orphan bridge processes.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = fileURLToPath(new URL('..', import.meta.url));
const exec = promisify(execFile);

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  try { process.kill(pid, 0); return true; } catch (err) {
    return err.code !== 'ESRCH';
  }
}

/** Return live bridge PIDs belonging strictly to this temp fixture directory (never other runs). */
function fixtureBridgePids(dir) {
  const pids = new Set();
  const pidFile = join(dir, 'runtime', 'live-starling-bridge.pid');
  if (existsSync(pidFile)) {
    try {
      const record = JSON.parse(readFileSync(pidFile, 'utf-8'));
      if (isPidAlive(record?.pid)) pids.add(record.pid);
    } catch {}
  }
  const bridgePath = join(dir, 'bridge', 'live-starling-server.mjs');
  try {
    const psOut = execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf-8', timeout: 5000 });
    for (const line of psOut.split('\n')) {
      const match = /^\s*(\d+)\s+(.*)$/.exec(line);
      if (!match) continue;
      const pid = Number(match[1]);
      if (pid === process.pid || pid <= 1) continue;
      if (match[2].split(/\s+/).includes(bridgePath) && isPidAlive(pid)) pids.add(pid);
    }
  } catch {}
  return [...pids];
}

async function assertPortFree(port) {
  const probe = createServer().listen(port, '127.0.0.1');
  await new Promise(r => probe.once('listening', r));
  await new Promise(r => probe.close(r));
}

async function freePort() {
  const reserve = createServer().listen(0, '127.0.0.1');
  await new Promise(r => reserve.once('listening', r));
  const port = reserve.address().port;
  await new Promise(r => reserve.close(r));
  return port;
}

async function waitForFile(path, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(path)) return true;
    await new Promise(r => setTimeout(r, 50));
  }
  return false;
}

/**
 * Isolated `./starling` fixture. Registers a single teardown hook so `starling down` and any
 * per-fixture fallback kill always finish BEFORE `rmSync(dir)` deletes the temp working directory
 * (`node:test` runs separate `t.after` hooks FIFO).
 */
async function fixture(t, bridgeSource) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'starling-bridge-start-')));
  copyFileSync(join(root, 'starling'), join(dir, 'starling'));
  for (const part of ['adapter', 'bridge', 'git', 'ui', 'templates']) cpSync(join(root, part), join(dir, part), { recursive: true });
  mkdirSync(join(dir, 'runtime/bin'), { recursive: true });
  mkdirSync(join(dir, 'home'));
  writeFileSync(join(dir, 'runtime/bin/hcom'), '#!/bin/sh\necho "[]"\n', { mode: 0o755 });
  writeFileSync(join(dir, 'bridge/live-starling-server.mjs'), bridgeSource);
  const port = await freePort();
  const env = { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: join(dir, 'home'), STARLING_PORT: String(port) };
  t.after(async () => {
    try {
      await exec(process.execPath, ['starling', 'down'], { cwd: dir, env, timeout: 30000 }).catch(() => {});
      for (const pid of fixtureBridgePids(dir)) {
        try { process.kill(pid, 'SIGKILL'); } catch {}
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  return { dir, env, port };
}

// Writes its PID immediately so `down` owns and stops it even during the 4.5s startup wait,
// closes the socket cleanly on SIGTERM, and removes its own PID record.
const slowBridge = `import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

const port = Number(process.env.STARLING_PORT);
const pidFile = join(process.cwd(), 'runtime', 'live-starling-bridge.pid');
mkdirSync(join(process.cwd(), 'runtime'), { recursive: true });
writeFileSync(pidFile, JSON.stringify({ pid: process.pid, port, root: process.cwd() }));

let server = null;
let exiting = false;
function cleanupPid() {
  try {
    if (JSON.parse(readFileSync(pidFile, 'utf8')).pid === process.pid) rmSync(pidFile, { force: true });
  } catch {}
}
const timer = setTimeout(() => {
  if (exiting) return;
  server = createServer((req, res) => {
    if (req.url.startsWith('/api/health')) return res.end(JSON.stringify({ ok: true, root: process.cwd(), pid: process.pid }));
    res.statusCode = 404; res.end('{}');
  }).listen(port, '127.0.0.1');
}, 4500);

function shutdown() {
  if (exiting) return;
  exiting = true;
  clearTimeout(timer);
  cleanupPid();
  if (server) {
    server.closeAllConnections?.();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000).unref();
  } else {
    process.exit(0);
  }
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
`;

test('up waits for a bridge that takes 4.5 s to start and teardown kills it before removing dir', { timeout: 60000 }, async t => {
  let bridgePid = null;
  let bridgeDir = '';
  let bridgePort = 0;

  await t.test('start and verify slow bridge via up', async innerT => {
    const { dir, env, port } = await fixture(innerT, slowBridge);
    bridgeDir = dir;
    bridgePort = port;
    const result = await exec(process.execPath, ['starling', 'up', '--claude', '0', '--codex', '0', '--antigravity', '0'], { cwd: dir, env, timeout: 40000 })
      .then(r => ({ code: 0, ...r }), e => e);
    assert.equal(result.code, 0, `up failed: ${result.stderr}`);
    const health = await (await fetch(`http://127.0.0.1:${env.STARLING_PORT}/api/health`)).json();
    assert.equal(health.root, dir);
    bridgePid = health.pid;
    assert.equal(isPidAlive(bridgePid), true);
  });

  // Inner `t.after` runs FIFO (`down` -> kill fallback -> `rmSync(dir)`) before returning here.
  assert.equal(existsSync(bridgeDir), false, 'fixture dir removed on teardown');
  assert.equal(isPidAlive(bridgePid), false, 'slowBridge process must not survive fixture teardown');
  await assertPortFree(bridgePort);
});

test('slowBridge stops on SIGTERM via starling down even during its initial 4.5 s startup delay', { timeout: 60000 }, async t => {
  const { dir, env, port } = await fixture(t, slowBridge);
  const upPromise = exec(process.execPath, ['starling', 'up', '--claude', '0', '--codex', '0', '--antigravity', '0'], { cwd: dir, env, timeout: 40000 }).catch(e => e);
  const pidFile = join(dir, 'runtime', 'live-starling-bridge.pid');
  assert.equal(await waitForFile(pidFile), true, 'slowBridge wrote PID file before listen');
  const { pid } = JSON.parse(readFileSync(pidFile, 'utf-8'));
  assert.equal(isPidAlive(pid), true);

  await exec(process.execPath, ['starling', 'down'], { cwd: dir, env, timeout: 30000 });
  assert.equal(isPidAlive(pid), false, 'down stopped slowBridge before listen timer elapsed');
  assert.equal(existsSync(pidFile), false, 'PID file removed on SIGTERM cleanup');
  await upPromise;

  await assertPortFree(port);
});

test('up reports a bridge that exits at once instead of waiting out the deadline', { timeout: 60000 }, async t => {
  const { dir, env } = await fixture(t, "console.error('boom'); process.exit(3);\n");
  const started = Date.now();
  const error = await exec(process.execPath, ['starling', 'up', '--claude', '0', '--codex', '0', '--antigravity', '0'], { cwd: dir, env, timeout: 40000 }).catch(e => e);
  assert.match(String(error.stderr), /exited \(3\) before answering/);
  assert.ok(Date.now() - started < 15000, 'reported well before the 20 s deadline');
});
