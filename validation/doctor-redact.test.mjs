import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { hostname as osHostname, tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { redactDoctorChecks, runDoctor } from '../bridge/doctor.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const U = ['', 'Users', ''].join('/');
const H = ['', 'home', ''].join('/');

function deadPid() {
  const child = spawnSync(process.execPath, ['-e', ''], { stdio: 'ignore' });
  return child.pid;
}

function doctorFixture(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'starling-doctor-redact-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const checkout = join(base, 'checkout');
  const home = join(base, 'home');
  const outside = join(base, 'outside');
  mkdirSync(join(checkout, 'bridge'), { recursive: true });
  mkdirSync(join(checkout, 'runtime', 'bin'), { recursive: true });
  mkdirSync(home, { recursive: true });
  mkdirSync(outside, { recursive: true });
  for (const path of [
    'starling', 'bridge/hcom-fast.mjs', 'bridge/model-catalog.mjs', 'bridge/multi-swarm.mjs',
    'bridge/spawn-launch.mjs', 'bridge/doctor.mjs', 'bridge/agy-ls.mjs',
    'bridge/harness-capacity.mjs', 'bridge/claude-statusline.mjs', 'bridge/assignment.mjs', 'bridge/runnable.mjs',
  ]) {
    copyFileSync(join(ROOT, path), join(checkout, path));
  }
  writeFileSync(join(checkout, 'runtime/bin/claude'), `#!/bin/sh
case "$1" in
  --version) echo 'Claude Code fixture';;
  auth) echo '{"loggedIn":true,"authMethod":"fixture"}';;
  *) exit 1;;
esac
`, { mode: 0o755 });
  writeFileSync(join(checkout, 'runtime/bin/codex'), `#!/bin/sh
case "$1" in
  --version) echo 'Codex fixture';;
  login) echo 'Logged in using fixture' >&2;;
  *) exit 1;;
esac
`, { mode: 0o755 });
  writeFileSync(join(checkout, 'runtime/hcom-env.sh'), `#!/bin/sh
case "$2" in
  --version) echo 'hcom fixture';;
  claude) echo '--instance-name <name>';;
  list) echo '[]';;
  *) echo '{}';;
esac
`, { mode: 0o755 });
  const env = { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: home, GIT_CONFIG_NOSYSTEM: '1', STARLING_PORT: '1' };
  const git = (...args) => execFileSync('git', args, { cwd: checkout, env, stdio: 'pipe' });
  git('init', '-q');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  writeFileSync(join(home, '.claude.json'), JSON.stringify({
    projects: { [checkout]: { hasTrustDialogAccepted: true } },
  }));

  const run = (cwd, ...args) => {
    const r = spawnSync(process.execPath, [join(checkout, 'starling'), ...args], {
      cwd, env, encoding: 'utf8', timeout: 20000,
    });
    return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
  };
  const writeHub = (port, pid, csrfToken, ageMs = 0) => {
    const dir = join(home, '.gemini', 'antigravity', 'daemon');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `hub_${port}.json`);
    writeFileSync(file, JSON.stringify({
      pid, httpsPort: port - 1, httpPort: port, lsVersion: '2.38.0', csrfToken,
    }));
    if (ageMs) {
      const t = (Date.now() - ageMs) / 1000;
      utimesSync(file, t, t);
    }
  };
  return { base, checkout, home, outside, run, writeHub };
}

test('clean machine with no Antigravity files keeps doctor ok: true unchanged', t => {
  const f = doctorFixture(t);
  const plainRes = f.run(f.checkout, 'doctor', '--json');
  assert.equal(plainRes.status, 0, plainRes.stderr);
  const plain = JSON.parse(plainRes.stdout);
  assert.equal(plain.ok, true);
  assert.equal(plain.checks.find(c => c.name === 'Antigravity')?.level, 'ok');
  assert.equal(plain.checks.find(c => c.name === 'Antigravity LS'), undefined);
  assert.equal(plain.checks.find(c => c.name === 'Antigravity sessions'), undefined);

  const redactRes = f.run(f.checkout, 'doctor', '--json', '--redact');
  assert.equal(redactRes.status, 0, redactRes.stderr);
  const redacted = JSON.parse(redactRes.stdout);
  assert.equal(redacted.ok, true);
  assert.deepEqual(redacted.checks.map(c => [c.name, c.level]), plain.checks.map(c => [c.name, c.level]));
  assert.equal(redactRes.stdout.includes(f.checkout), false);
  assert.equal(redactRes.stdout.includes(f.home), false);
});

test('healthy live Antigravity hub matching agy-ls-env.json passes and never leaks csrfToken', t => {
  const f = doctorFixture(t);
  const liveToken = 'secret-csrf-live-token-xyz-50728';
  const projectSecret = 'secret-project-id-internal';
  f.writeHub(50728, process.pid, liveToken);
  writeFileSync(join(f.checkout, 'runtime', 'agy-ls-env.json'), JSON.stringify({
    lsAddress: 'localhost:50728',
    csrfToken: liveToken,
    projectId: projectSecret,
    agentApi: join(f.home, '.gemini', 'antigravity', 'bin', 'agentapi'),
    source: 'hub_50728.json',
  }));
  writeFileSync(join(f.checkout, 'runtime', 'antigravity-sessions.json'), JSON.stringify({
    orion: { conversationId: 'conv-orion-1', swarm: 'starling', role: 'peer' },
    vega: { conversationId: 'conv-vega-2', swarm: 'starling', role: 'peer' },
  }));

  const plainJsonRes = f.run(f.checkout, 'doctor', '--json');
  assert.equal(plainJsonRes.status, 0, plainJsonRes.stderr);
  const plain = JSON.parse(plainJsonRes.stdout);
  assert.equal(plain.ok, true);
  const lsCheck = plain.checks.find(c => c.name === 'Antigravity LS');
  assert.equal(lsCheck?.level, 'ok');
  assert.match(lsCheck.detail, /:50728/);
  assert.match(lsCheck.detail, /hub_50728\.json/);
  const sessCheck = plain.checks.find(c => c.name === 'Antigravity sessions');
  assert.equal(sessCheck?.level, 'ok');
  assert.match(sessCheck.detail, /^2 bound session\(s\)/);

  const plainTextRes = f.run(f.checkout, 'doctor');
  assert.equal(plainTextRes.status, 0, plainTextRes.stderr);
  for (const out of [plainJsonRes.stdout, plainTextRes.stdout]) {
    assert.equal(out.includes(liveToken), false, 'csrfToken must never appear in unredacted doctor output');
    assert.equal(out.includes(projectSecret), false, 'projectId must never appear in doctor output');
  }

  const redJsonRes = f.run(f.checkout, 'doctor', '--json', '--redact');
  assert.equal(redJsonRes.status, 0, redJsonRes.stderr);
  const red = JSON.parse(redJsonRes.stdout);
  assert.equal(red.ok, true);
  assert.deepEqual(red.checks.map(c => [c.name, c.level]), plain.checks.map(c => [c.name, c.level]));
  const redTextRes = f.run(f.checkout, 'doctor', '--redact');
  assert.equal(redTextRes.status, 0, redTextRes.stderr);
  assert.match(redTextRes.stdout, /^Starling doctor \(<starling-root>\)\n/);

  for (const out of [redJsonRes.stdout, redTextRes.stdout]) {
    for (const secret of [liveToken, projectSecret, f.checkout, f.home, 'hub_50728.json']) {
      assert.equal(out.includes(secret), false, `redacted output must omit ${secret}`);
    }
  }
  const redLs = red.checks.find(c => c.name === 'Antigravity LS');
  assert.match(redLs.detail, /~\/\.gemini\/antigravity\/daemon\/<hub-file>/);
  assert.match(redLs.detail, /<starling-root>\/runtime\/agy-ls-env\.json/);
});

test('stale agy-ls-env.json dead port vs live hub reports warning and redacts host, paths, and hub files', t => {
  const f = doctorFixture(t);
  const deadToken = 'secret-csrf-dead-token-49284';
  const liveToken = 'secret-csrf-live-token-50728';
  f.writeHub(49284, deadPid(), deadToken, 60000);
  f.writeHub(50728, process.pid, liveToken);
  writeFileSync(join(f.checkout, 'runtime', 'agy-ls-env.json'), JSON.stringify({
    lsAddress: 'workstation-bob.local:49284',
    csrfToken: deadToken,
    source: 'hub_49284.json',
  }));

  const plainJsonRes = f.run(f.checkout, 'doctor', '--json');
  assert.equal(plainJsonRes.status, 0, plainJsonRes.stderr);
  const plain = JSON.parse(plainJsonRes.stdout);
  assert.equal(plain.ok, true);
  const ls = plain.checks.find(c => c.name === 'Antigravity LS');
  assert.equal(ls?.level, 'warn');
  assert.match(ls.detail, /:49284/);
  assert.match(ls.detail, /:50728/);
  assert.match(ls.fix, /starling up/i);
  assert.match(ls.fix, /auto-refresh/i);

  const plainTextRes = f.run(f.checkout, 'doctor');
  assert.equal(plainTextRes.status, 0, plainTextRes.stderr);
  assert.match(plainTextRes.stdout, /Ready to spawn \(1 warning\(s\)\)/);
  for (const out of [plainJsonRes.stdout, plainTextRes.stdout]) {
    assert.equal(out.includes(deadToken), false, 'dead csrfToken must never leak');
    assert.equal(out.includes(liveToken), false, 'live csrfToken must never leak');
  }

  for (const cwd of [f.checkout, f.outside]) {
    const redJsonRes = f.run(cwd, 'doctor', '--json', '--redact');
    assert.equal(redJsonRes.status, 0, redJsonRes.stderr);
    const red = JSON.parse(redJsonRes.stdout);
    assert.equal(red.ok, true);
    assert.deepEqual(red.checks.map(c => [c.name, c.level]), plain.checks.map(c => [c.name, c.level]));
    const redTextRes = f.run(cwd, 'doctor', '--redact');
    assert.equal(redTextRes.status, 0, redTextRes.stderr);
    assert.match(redTextRes.stdout, /^Starling doctor \(<starling-root>\)\n/);

    for (const out of [redJsonRes.stdout, redTextRes.stdout]) {
      for (const secret of [deadToken, liveToken, f.checkout, f.home, 'workstation-bob.local', 'hub_50728.json', 'hub_49284.json']) {
        assert.equal(out.includes(secret), false, `redacted output (cwd=${cwd}) must omit ${secret}`);
      }
      assert.match(out, /<host>:49284/);
      assert.match(out, /<hub-file>/);
      assert.match(out, /<starling-root>/);
    }
  }
});

test('unit checks cover same-port token mismatch, corrupt JSON, session states, and full redaction', t => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'starling-doctor-unit-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'starling');
  const home = join(base, 'home');
  const daemon = join(home, '.gemini', 'antigravity', 'daemon');
  mkdirSync(join(root, 'runtime'), { recursive: true });
  mkdirSync(daemon, { recursive: true });

  const goodExec = (cmd, args) => {
    const key = [cmd.split('/').pop(), ...args].join(' ');
    const table = {
      'git --version': { stdout: 'git version 2.40.0\n' },
      [`git -C ${root} var GIT_AUTHOR_IDENT`]: { stdout: 'A <a@example.invalid> 0 +0000\n' },
      [`git -C ${root} var GIT_COMMITTER_IDENT`]: { stdout: 'A <a@example.invalid> 0 +0000\n' },
      [`git -C ${root} rev-parse --path-format=absolute --git-common-dir`]: { stdout: `${root}/.git\n` },
      'hcom-env.sh hcom --version': { stdout: 'hcom 0.7.31\n' },
      'hcom-env.sh hcom claude --help': { stdout: '--instance-name\n' },
      'claude --version': { stdout: '2.1.0\n' },
      'claude auth status': { stdout: '{"loggedIn":true,"authMethod":"claude.ai"}' },
      'codex --version': { stdout: '0.1.0\n' },
      'codex login status': { stderr: 'Logged in\n' },
    };
    return table[key] ? { status: 0, stdout: '', stderr: '', ...table[key] } : { status: 1, stdout: '', stderr: '' };
  };
  writeFileSync(join(root, 'runtime', 'hcom-env.sh'), '#!/bin/sh\n', { mode: 0o755 });
  const readConfig = () => ({ projects: { [root]: { hasTrustDialogAccepted: true } } });

  // 1. Only dead daemon hub files and no agy-ls-env.json / sessions -> ok (optional).
  writeFileSync(join(daemon, 'hub_49001.json'), JSON.stringify({ pid: 9001, httpPort: 49001, csrfToken: 'tok-dead-1' }));
  let checks = runDoctor({ root, exec: goodExec, nodeVersion: '24.4.1', home, readConfig, alive: () => false });
  assert.equal(checks.find(c => c.name === 'Antigravity LS')?.level, 'ok');
  assert.ok(!JSON.stringify(checks).includes('tok-dead-1'));

  // 2. Same port, mismatched CSRF token -> warn, neither token leaked.
  writeFileSync(join(daemon, 'hub_51234.json'), JSON.stringify({ pid: 4242, httpPort: 51234, csrfToken: 'tok-live-51234' }));
  writeFileSync(join(root, 'runtime', 'agy-ls-env.json'), JSON.stringify({ lsAddress: 'localhost:51234', csrfToken: 'tok-old-51234' }));
  checks = runDoctor({ root, exec: goodExec, nodeVersion: '24.4.1', home, readConfig, alive: pid => pid === 4242 });
  let ls = checks.find(c => c.name === 'Antigravity LS');
  assert.equal(ls?.level, 'warn');
  assert.match(ls.detail, /stale CSRF token/i);
  assert.ok(!JSON.stringify(checks).includes('tok-live-51234'));
  assert.ok(!JSON.stringify(checks).includes('tok-old-51234'));

  // 3. Bound session missing conversationId and corrupt agy-ls-env.json -> warn, never fail.
  writeFileSync(join(root, 'runtime', 'agy-ls-env.json'), '{broken');
  writeFileSync(join(root, 'runtime', 'antigravity-sessions.json'), JSON.stringify({
    orion: { conversationId: 'c1' },
    brokenpeer: { role: 'peer' },
  }));
  checks = runDoctor({ root, exec: goodExec, nodeVersion: '24.4.1', home, readConfig, alive: pid => pid === 4242 });
  assert.equal(checks.some(c => c.level === 'fail'), false);
  assert.equal(checks.find(c => c.name === 'Antigravity LS')?.level, 'warn');
  assert.match(checks.find(c => c.name === 'Antigravity LS')?.detail, /not valid JSON/);
  const sess = checks.find(c => c.name === 'Antigravity sessions');
  assert.equal(sess?.level, 'warn');
  assert.match(sess.detail, /missing conversationId \(brokenpeer\)/);

  // 4. Bound sessions with no live LS hub -> warn on both LS and sessions.
  writeFileSync(join(root, 'runtime', 'agy-ls-env.json'), JSON.stringify({ lsAddress: '127.0.0.1:51234', csrfToken: 'tok-live-51234' }));
  writeFileSync(join(root, 'runtime', 'antigravity-sessions.json'), JSON.stringify({ orion: { conversationId: 'c1' } }));
  checks = runDoctor({ root, exec: goodExec, nodeVersion: '24.4.1', home, readConfig, alive: () => false });
  assert.equal(checks.find(c => c.name === 'Antigravity LS')?.level, 'warn');
  assert.equal(checks.find(c => c.name === 'Antigravity sessions')?.level, 'warn');
  assert.equal(checks.some(c => c.level === 'fail'), false);

  // 5. Direct redactDoctorChecks coverage for usernames, hostnames, paths, hub filenames, and swarm token preservation.
  const synthHome = `${U}alice99`;
  const synthRoot = `${synthHome}/code/starling`;
  const otherUserPath = `${H}bob42/.gemini/antigravity/daemon/hub_55555.json`;
  const currentHost = osHostname();
  const currentUser = userInfo().username;
  const sample = [
    {
      name: 'Antigravity LS',
      level: 'warn',
      detail: `stale ${synthRoot}/runtime/agy-ls-env.json (alice99-mbp.local:49284) vs live ${otherUserPath} (devbox.internal:55555, 10.20.30.40:55555, localhost:55555, 127.0.0.1:55555, host=${currentHost}, user=alice99, os=${currentUser})`,
      fix: `run ${synthRoot}/starling up for ${synthHome}/.gemini/antigravity/daemon/hub_55555.json (<swarm:alice99>)`,
    },
  ];
  const out = redactDoctorChecks(sample, {
    root: synthRoot,
    home: synthHome,
    swarms: { alice99: { directory: `${synthHome}/rooms/alice99` } },
    username: 'alice99',
    hostname: 'custom-host-77.corp',
  });
  const serialized = JSON.stringify(out);
  for (const forbidden of [synthRoot, synthHome, 'alice99-mbp.local', 'devbox.internal', '10.20.30.40', 'bob42', 'hub_55555.json']) {
    assert.equal(serialized.includes(forbidden), false, `must redact ${forbidden}: ${serialized}`);
  }
  assert.match(out[0].detail, /<starling-root>\/runtime\/agy-ls-env\.json/);
  assert.match(out[0].detail, /<host>:49284/);
  assert.match(out[0].detail, /\/home\/<user>\/\.gemini\/antigravity\/daemon\/<hub-file>/);
  assert.match(out[0].detail, /localhost:55555/);
  assert.match(out[0].detail, /127\.0\.0\.1:55555/);
  assert.match(out[0].detail, /user=<user>/);
  assert.match(out[0].fix, /~\/\.gemini\/antigravity\/daemon\/<hub-file>/);
  assert.match(out[0].fix, /<swarm:alice99>/, 'swarm token containing username must remain intact');
});
