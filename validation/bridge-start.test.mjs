// `./starling up` on a busy machine: a bridge that takes several seconds to answer is waited for,
// and one that exits is reported at once.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = fileURLToPath(new URL('..', import.meta.url));
const exec = promisify(execFile);

async function fixture(t, bridgeSource) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'starling-bridge-start-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  copyFileSync(join(root, 'starling'), join(dir, 'starling'));
  for (const part of ['adapter', 'bridge', 'git', 'ui', 'templates']) cpSync(join(root, part), join(dir, part), { recursive: true });
  mkdirSync(join(dir, 'runtime/bin'), { recursive: true });
  mkdirSync(join(dir, 'home'));
  writeFileSync(join(dir, 'runtime/bin/hcom'), '#!/bin/sh\necho "[]"\n', { mode: 0o755 });
  writeFileSync(join(dir, 'bridge/live-starling-server.mjs'), bridgeSource);
  const reserve = createServer().listen(0, '127.0.0.1');
  await new Promise(r => reserve.once('listening', r));
  const port = reserve.address().port;
  await new Promise(r => reserve.close(r));
  const env = { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: join(dir, 'home'), STARLING_PORT: String(port) };
  t.after(() => exec(process.execPath, ['starling', 'down'], { cwd: dir, env, timeout: 15000 }).catch(() => {}));
  return { dir, env };
}

const slowBridge = `import { createServer } from 'node:http';
setTimeout(() => createServer((req, res) => {
  if (req.url.startsWith('/api/health')) return res.end(JSON.stringify({ ok: true, root: process.cwd(), pid: process.pid }));
  res.statusCode = 404; res.end('{}');
}).listen(Number(process.env.STARLING_PORT), '127.0.0.1'), 4500);
`;

test('up waits for a bridge that takes 4.5 s to start', { timeout: 60000 }, async t => {
  const { dir, env } = await fixture(t, slowBridge);
  const result = await exec(process.execPath, ['starling', 'up', '--claude', '0', '--codex', '0', '--antigravity', '0'], { cwd: dir, env, timeout: 40000 })
    .then(r => ({ code: 0, ...r }), e => e);
  assert.equal(result.code, 0, `up failed: ${result.stderr}`);
  const health = await (await fetch(`http://127.0.0.1:${env.STARLING_PORT}/api/health`)).json();
  assert.equal(health.root, dir);
});

test('up reports a bridge that exits at once instead of waiting out the deadline', { timeout: 60000 }, async t => {
  const { dir, env } = await fixture(t, "console.error('boom'); process.exit(3);\n");
  const started = Date.now();
  const error = await exec(process.execPath, ['starling', 'up', '--claude', '0', '--codex', '0', '--antigravity', '0'], { cwd: dir, env, timeout: 40000 }).catch(e => e);
  assert.match(String(error.stderr), /exited \(3\) before answering/);
  assert.ok(Date.now() - started < 15000, 'reported well before the 20 s deadline');
});
