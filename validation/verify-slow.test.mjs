// Exercise the verify runner without a live install. Quick checks must fail on missing
// suites. Only timeouts qualify for a longer retry.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = fileURLToPath(new URL('..', import.meta.url));
const exec = promisify(execFile);

function verifyFixture(t) {
  const fixture = realpathSync(mkdtempSync(join(tmpdir(), 'starling-verify-slow-')));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  for (const path of ['starling', 'bridge/hcom-fast.mjs', 'bridge/model-catalog.mjs', 'bridge/multi-swarm.mjs',
    'bridge/spawn-launch.mjs', 'bridge/doctor.mjs', 'bridge/agy-ls.mjs', 'bridge/harness-capacity.mjs', 'bridge/runnable.mjs']) {
    mkdirSync(join(fixture, dirname(path)), { recursive: true });
    copyFileSync(join(root, path), join(fixture, path));
  }
  mkdirSync(join(fixture, 'adapter'), { recursive: true });
  mkdirSync(join(fixture, 'validation'), { recursive: true });
  return fixture;
}

test('verify --quick works without an install, excludes live checks and reports missing or failing suites', async t => {
  const cwd = verifyFixture(t);
  const env = { PATH: dirname(process.execPath), HOME: cwd };
  const run = (...args) => exec(process.execPath, ['starling', 'verify', '--quick', ...args], { cwd, env });
  const checks = [
    'ui/validate-ui.mjs', 'ui/flock-stage.test.mjs', 'adapter/acceptance.test.mjs', 'adapter/ams.test.mjs',
    'bridge/assignment.test.mjs', 'bridge/goal-ties.test.mjs', 'bridge/recovery-policy.test.mjs',
    'validation/docs-commands.test.mjs',
  ];
  mkdirSync(join(cwd, 'ui'));
  for (const file of checks) writeFileSync(join(cwd, file), "console.log('ok');\n");
  writeFileSync(join(cwd, 'adapter/live-room-check.mjs'), "throw new Error('live suite ran');\n");
  const report = JSON.parse((await run('--json')).stdout);
  assert.equal(report.quick, true);
  assert.equal(report.ok, true);
  assert.deepEqual(report.suites.map(s => s.name).sort(), checks.sort());
  assert.match(report.summary, /quick/i);
  await assert.rejects(run('--smoke'), /--quick.*--smoke/);
  rmSync(join(cwd, 'ui/flock-stage.test.mjs'));
  writeFileSync(join(cwd, 'adapter/ams.test.mjs'), `
    import { test } from 'node:test';
    test('earlier success '.repeat(40), () => {});
    test('projection regression', () => { throw new Error('bad projection'); });
  `);
  writeFileSync(join(cwd, 'bridge/assignment.test.mjs'),
    "console.log('ok 1 - a'.repeat(60) + '\\nnot ok 2 - missing assignment\\n  ---\\n  message: missing outcome'); process.exit(1);\n");
  await assert.rejects(run('--json'), err => {
    assert.equal(err.code, 1);
    const failed = JSON.parse(err.stdout).suites.filter(s => !s.ok);
    assert.deepEqual(failed.map(s => s.name).sort(),
      ['adapter/ams.test.mjs', 'bridge/assignment.test.mjs', 'ui/flock-stage.test.mjs']);
    assert.match(failed.find(s => s.name === 'adapter/ams.test.mjs').error, /bad projection/);
    assert.match(failed.find(s => s.name === 'bridge/assignment.test.mjs').error, /missing outcome/);
    return true;
  });
  await assert.rejects(run(), err => {
    assert.match(err.stderr, /bad projection/);
    assert.match(err.stderr, /Rerun: node adapter\/ams\.test\.mjs/);
    assert.match(err.stdout, /FAIL: .* quick suites/);
    return true;
  });
  assert.equal(existsSync(join(cwd, 'runtime')), false);
});

test('verify reruns a suite that only timed out and marks it slow; real failures stay FAIL', async t => {
  const fixture = verifyFixture(t);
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
