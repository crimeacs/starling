import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = fileURLToPath(new URL('..', import.meta.url));
const exec = promisify(execFile);

function cliFixture(t) {
  const fixture = realpathSync(mkdtempSync(join(tmpdir(), 'starling-cli-')));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  mkdirSync(join(fixture, 'bridge'));
  mkdirSync(join(fixture, 'runtime', 'bin'), { recursive: true });
  for (const path of ['starling', 'bridge/hcom-fast.mjs', 'bridge/model-catalog.mjs', 'bridge/multi-swarm.mjs',
    'bridge/spawn-launch.mjs', 'bridge/doctor.mjs', 'bridge/agy-ls.mjs']) {
    copyFileSync(join(root, path), join(fixture, path));
  }
  writeFileSync(join(fixture, 'runtime/bin/claude'), `#!/bin/sh
case "$1" in
  --version) echo 'Claude Code fixture';;
  auth) echo '{"loggedIn":true}';;
  *) exit 1;;
esac
`, { mode: 0o755 });
  writeFileSync(join(fixture, 'runtime/bin/codex'), `#!/bin/sh
case "$1" in
  --version) echo 'Codex fixture';;
  login) echo 'Logged in using fixture' >&2;;
  *) exit 1;;
esac
`, { mode: 0o755 });
  const callsPath = join(fixture, 'hcom-calls.jsonl');
  writeFileSync(join(fixture, 'runtime/hcom-env.sh'), `#!/usr/bin/env node
const args = process.argv.slice(2);
require('node:fs').appendFileSync(${JSON.stringify(callsPath)}, JSON.stringify(args) + '\\n');
if (args[2] === '--help') { console.log('--instance-name <name>'); process.exit(0); }
const named = args.includes('--instance-name') ? args[args.indexOf('--instance-name') + 1] : 'romi';
console.log(JSON.stringify(args[1] === 'list'
  ? [{ name: 'receiver', base_name: 'receiver', tool: 'codex' }]
  : args[1] === '1'
    ? { action: 'launch', launched: 1, failed: 0, names: [named], batch_id: 'b1', errors: [], readiness: { status: 'ready', ready: 1 } }
    : { ok: true, delivered_to: ['receiver'], event_id: 21 }));
`, { mode: 0o755 });
  // A HOME of its own: Claude Code trusts the fixture (release A1 checks trust before a Claude launch).
  mkdirSync(join(fixture, 'home'));
  writeFileSync(join(fixture, 'home/.claude.json'), JSON.stringify({ projects: { [fixture]: { hasTrustDialogAccepted: true } } }));
  const run = (...args) => execFileSync(process.execPath, [join(fixture, 'starling'), ...args], {
    cwd: fixture, encoding: 'utf-8', env: { PATH: process.env.PATH, HOME: join(fixture, 'home') }, stdio: 'pipe',
  });
  const calls = () => existsSync(callsPath) ? readFileSync(callsPath, 'utf-8').trim().split('\n').map(JSON.parse) : [];
  return { fixture, run, calls };
}

test('ask help flags print usage without sending a message', t => {
  const { fixture, run, calls } = cliFixture(t);
  for (const flag of ['--help', '-h']) {
    assert.match(run('ask', flag), /^Usage: \.\/starling ask /);
  }
  assert.deepEqual(calls(), []);
  assert.equal(existsSync(join(fixture, 'runtime/swarm-lead.json')), false);

  assert.equal(JSON.parse(run('ask', '--', '--help')).event_id, 21);
  const sent = calls().find(args => args[1] === 'send');
  assert.equal(sent.at(-1), 'OPEN HELP REQUEST: --help');
});

test('dispatch with a task points the assignee at the assignment template', t => {
  const { fixture, run, calls } = cliFixture(t);
  run('dispatch', '@receiver', '--task', 'Reconnect events', '--', 'Find duplicate events.');
  const sent = calls().find(args => args[1] === 'send');
  assert.match(sent.at(-1), /\[task: Reconnect events\] Find duplicate events\./);
  assert.ok(sent.at(-1).includes(join(fixture, 'templates', 'ASSIGNMENT.md')));
});

test('spawn uses the selected swarm tag and project directory', t => {
  const { fixture, run, calls } = cliFixture(t);
  const film = join(fixture, 'film');
  const filmReview = join(fixture, 'film-review');
  const tools = join(fixture, 'tools');
  for (const path of [film, filmReview, tools]) mkdirSync(path);
  writeFileSync(join(fixture, 'runtime/swarms.json'), JSON.stringify({ swarms: {
    swarmfilm: { directory: film }, 'swarmfilm-review': { directory: filmReview }, tools: { directory: tools },
  } }));

  run('spawn', 'codex', '--name', 'swarmfilm-mend');
  run('spawn', 'claude', '--name', 'swarmfilm-review-handoff');
  run('spawn', 'codex', '--swarm', 'tools', '--name', 'mend');
  run('spawn', 'codex', '--name', 'independent');
  assert.throws(() => run('spawn', 'codex', '--swarm', 'missing'), err => /Unknown swarm id: missing/.test(err.stderr));
  // Release A1: the name is the bird's hcom name, so it must be one (another swarm's prefix is not).
  assert.throws(() => run('spawn', 'codex', '--swarm', 'tools', '--name', 'swarmfilm-mend'), err => /cannot be a bird name/.test(err.stderr));

  const launches = calls().filter(args => args[1] === '1');
  const valueAfter = (args, flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  assert.deepEqual(launches.map(args => [args[2], valueAfter(args, '--tag'), valueAfter(args, '--dir'), valueAfter(args, '--instance-name')]), [
    ['codex', 'swarmfilm', film, 'mend'],
    ['claude', 'swarmfilm-review', filmReview, 'handoff'],
    ['codex', 'tools', tools, 'mend'],
    ['codex', undefined, fixture, 'independent'],
  ]);

  writeFileSync(join(fixture, 'bridge/spawn-official-antigravity.mjs'),
    'console.log(JSON.stringify({ name: process.argv[2], directory: process.cwd() }));\n');
  const official = JSON.parse(run('spawn', 'antigravity', '--swarm', 'tools', '--name', 'scope-reviewer'));
  assert.deepEqual(official, { name: 'scope-reviewer', directory: tools });
  const registry = JSON.parse(readFileSync(join(fixture, 'runtime/swarms.json'), 'utf-8'));
  assert.deepEqual(registry.swarms.tools.handles, ['scope-reviewer']);
});

test('doctor checks the effective Git identity even when user.email is configured', t => {
  const { fixture, run } = cliFixture(t);
  const env = { PATH: process.env.PATH, HOME: join(fixture, 'home'), GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args) => execFileSync('git', args, { cwd: fixture, env, stdio: 'pipe' });
  git('init', '-q');
  git('config', 'user.useConfigOnly', 'true');
  git('config', 'user.email', 'fixture@example.invalid');
  const identity = () => JSON.parse(run('doctor', '--json')).checks.find(check => check.name === 'git identity');
  assert.throws(() => git('var', 'GIT_COMMITTER_IDENT'), error => error.status === 128);
  assert.equal(identity().level, 'warn');
  assert.match(identity().fix, /git config --global user.name/);
  git('config', 'user.name', 'Fixture');
  assert.equal(identity().level, 'ok');
});

test('down uses the recorded bridge endpoint and keeps its PID file on identity mismatch', async t => {
  const fixture = realpathSync(mkdtempSync(join(tmpdir(), 'starling-down-')));
  const runtime = join(fixture, 'runtime');
  const pidFile = join(runtime, 'live-starling-bridge.pid');
  const home = join(fixture, 'home');
  mkdirSync(home);
  mkdirSync(join(runtime, 'hcom-state'), { recursive: true });
  mkdirSync(join(runtime, 'bin'));
  for (const path of ['starling', 'adapter', 'bridge', 'ui']) cpSync(join(root, path), join(fixture, path), { recursive: true });
  writeFileSync(join(runtime, 'bin/hcom'), '#!/bin/sh\nif [ "$1" = list ]; then echo "[]"; fi\n', { mode: 0o755 });
  const port = async () => {
    const server = createServer().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    await new Promise(resolve => server.close(resolve));
    return String(address.port);
  };
  const bridgePort = await port();
  const shellPort = await port();
  assert.notEqual(bridgePort, shellPort);
  const env = { HOME: home, PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, STARLING_PORT: bridgePort };
  const child = spawn(process.execPath, ['bridge/live-starling-server.mjs'], { cwd: fixture, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = once(child, 'exit');
  let errorText = '';
  child.stderr.setEncoding('utf8').on('data', data => { errorText += data; });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await exited;
    rmSync(fixture, { recursive: true, force: true });
  });
  const lines = createInterface({ input: child.stdout });
  const startup = setTimeout(() => child.kill('SIGTERM'), 8000);
  try {
    for await (const line of lines) if (line.includes('"listening":')) break;
  } finally {
    clearTimeout(startup);
    lines.close();
    child.stdout.resume();
  }
  assert.equal(child.exitCode, null, errorText);
  const saved = readFileSync(pidFile, 'utf8');
  const record = JSON.parse(saved);
  assert.equal(record.port, Number(bridgePort));
  assert.equal(record.pid, child.pid);
  assert.ok(record.startedAt);
  const down = () => exec(process.execPath, ['starling', 'down'], {
    cwd: fixture, timeout: 8000, env: { ...env, STARLING_PORT: shellPort },
  });
  const ambiguous = JSON.stringify({ ...record, startedAt: 'a different bridge start' });
  writeFileSync(pidFile, ambiguous);
  await assert.rejects(down(), error => /verify.*bridge/i.test(error.stderr));
  assert.equal(readFileSync(pidFile, 'utf8'), ambiguous);
  const url = `http://127.0.0.1:${bridgePort}/api/health`;
  assert.equal((await fetch(url)).status, 200);

  writeFileSync(pidFile, saved);
  assert.match((await down()).stdout, /Starling bridge stopped/);
  await exited;
  assert.equal(existsSync(pidFile), false);
  await assert.rejects(fetch(url, { signal: AbortSignal.timeout(1000) }));
});
