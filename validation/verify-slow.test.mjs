// `./starling verify` on a busy machine: a suite that only timed out passes on one longer rerun (SLOW);
// a suite that fails, or times out again, is still a FAIL.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = fileURLToPath(new URL('..', import.meta.url));
const exec = promisify(execFile);

test('verify reruns a suite that only timed out and marks it slow; real failures stay FAIL', async t => {
  const fixture = realpathSync(mkdtempSync(join(tmpdir(), 'starling-verify-slow-')));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  for (const path of ['starling', 'bridge/hcom-fast.mjs', 'bridge/model-catalog.mjs', 'bridge/multi-swarm.mjs',
    'bridge/spawn-launch.mjs', 'bridge/doctor.mjs', 'bridge/agy-ls.mjs', 'bridge/harness-capacity.mjs', 'bridge/runnable.mjs']) {
    mkdirSync(join(fixture, dirname(path)), { recursive: true });
    copyFileSync(join(root, path), join(fixture, path));
  }
  mkdirSync(join(fixture, 'adapter'), { recursive: true });
  mkdirSync(join(fixture, 'validation'), { recursive: true });
  // Caps are 25 s x 0.02 = 500 ms; the rerun gets 1500 ms.
  writeFileSync(join(fixture, 'adapter/review-probes.test.mjs'),
    "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 900); console.log('SLOW_BUT_OK');\n");
  writeFileSync(join(fixture, 'adapter/live-room-check.mjs'), "console.error('a real failure'); process.exit(1);\n");
  writeFileSync(join(fixture, 'validation/lead-inbox.test.mjs'), 'setInterval(() => {}, 1000);\n');
  const env = { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: join(fixture, 'home'), STARLING_VERIFY_TIMEOUT_SCALE: '0.02' };
  const { stdout } = await exec(process.execPath, ['starling', 'verify', '--json'], { cwd: fixture, env, timeout: 120000 })
    .catch(error => error); // other suites are absent from the fixture, so verify exits 1
  const report = JSON.parse(stdout);
  const suite = name => report.suites.find(s => s.name === name);
  const slow = suite('adapter/review-probes.test.mjs');
  assert.equal(slow.ok, true, `a suite that only timed out passes on its rerun: ${JSON.stringify(slow)}`);
  assert.equal(slow.slow, true);
  assert.match(slow.tail, /slow: passed on a rerun after timing out at 500 ms/);
  const failed = suite('adapter/live-room-check.mjs');
  assert.equal(failed.ok, false, 'a real failure is not rerun into a pass');
  assert.equal(failed.slow, undefined);
  const hung = suite('validation/lead-inbox.test.mjs');
  assert.equal(hung.ok, false, 'a suite that times out again is a FAIL');
  assert.match(hung.error, /timed out after 500 ms, and again after 1500 ms when rerun alone/);
});
