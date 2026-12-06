import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = fileURLToPath(new URL('..', import.meta.url));
const exec = promisify(execFile);

test('CLI help, unknown flags, missing values, and typos fail safely or show valid usage', async t => {
  const fixture = mkdtempSync(join(tmpdir(), 'starling-cli-arguments-'));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  const code = join(fixture, 'checkout');
  mkdirSync(join(code, 'bridge'), { recursive: true });
  for (const path of ['starling', 'bridge/hcom-fast.mjs', 'bridge/multi-swarm.mjs', 'bridge/agy-ls.mjs']) {
    copyFileSync(join(root, path), join(code, path));
  }
  const cli = (...args) => exec(process.execPath, ['starling', ...args], {
    cwd: code, env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: fixture, STARLING_PORT: '1' },
    encoding: 'utf8', timeout: 8000,
  }).then(result => ({ ...result, status: 0 }), error => {
    assert.equal(typeof error.code, 'number', error.message);
    return { ...error, status: error.code };
  });
  async function invalid(args, detail) {
    const result = await cli(...args);
    assert.notEqual(result.status, 0, args.join(' '));
    assert.equal(result.stdout, '', args.join(' '));
    assert.match(result.stderr, /^starling error: [^\r\n]+\n$/, args.join(' '));
    assert.match(result.stderr, detail, args.join(' '));
    assert.match(result.stderr, /--help for usage/);
    assert.doesNotMatch(result.stderr, /ExperimentalWarning|Command failed/);
  }
  const mainHelp = await cli('--help');
  assert.equal(mainHelp.status, 0);
  const commands = Array.from(mainHelp.stdout.matchAll(/^\s+\.\/starling ([\w-]+)/gm), match => match[1]);
  const expected = ['models', 'spawn', 'demo', 'doctor', 'down', 'up', 'lead', 'status', 'goal', 'ams', 'dispatch', 'wait',
    'ask', 'escalate', 'handoff', 'finding', 'who', 'bench', 'verify', 'git', 'board', 'board-sync', 'swarm', 'work', 'end', 'retro', 'reset'];
  assert.deepEqual(commands.sort(), expected.sort());
  const probes = commands.map(command => async () => {
    const help = await cli(command, '--help');
    assert.equal(help.status, 0, command);
    assert.equal(help.stderr, '', command);
    assert.match(help.stdout, new RegExp(`\\./starling ${command}\\b`));
    await invalid([command, '--bad-flag'], /Unknown option "--bad-flag"/);
  });
  for (const command of ['spawn', 'dispatch', 'ask', 'escalate', 'handoff', 'finding', 'git', 'swarm', 'work', 'end', 'retro']) {
    probes.push(() => invalid([command], /Missing/));
  }
  const valueCases = [
    ['models', '--task'], ['spawn', 'codex', '--model'], ['demo', '--port'], ['demo', '--speed='], ['up', '--lead'],
    ['status', '--swarm'], ['ams', 'judge', '--thread'], ['dispatch', '--as'], ['wait', '--after'], ['ask', '--swarm'],
    ['escalate', '--thread'], ['handoff', '--artifact'], ['finding', '--thread'], ['who', '--swarm'],
    ['git', 'merge', '--sha'], ['git', '--root'], ['board', '--swarm'],
    ['swarm', 'move', 'orbit', '--to'], ['work', 'add', '--thread'], ['end', '--swarm'], ['retro', '--swarm'],
  ];
  for (const args of valueCases) probes.push(() => invalid(args, /Missing value/));
  probes.push(
    () => invalid(['status', '--swarm', '--json'], /Missing value for --swarm/),
    () => invalid(['git', 'merge', '@bird', '--approved-by', '@judge'], /Missing required option --sha/),
    () => invalid(['work', 'add'], /Missing message/),
    () => invalid(['work', 'add', 'assignment'], /Missing message/),
    () => invalid(['dispatch', '@bird', '--'], /Missing message/),
    () => invalid(['swarm', 'hide'], /Missing swarm id/),
    () => invalid(['made-up-command'], /Unknown command "made-up-command"/),
    () => invalid(['stauts'], /Did you mean "status"\?/),
  );
  for (const args of [['git', 'merge'], ['swarm', 'move'], ['ams', 'judge']]) {
    probes.push(async () => assert.equal((await cli(...args, '--help')).status, 0));
  }
  for (let i = 0; i < probes.length; i += 6) await Promise.all(probes.slice(i, i + 6).map(probe => probe()));
  assert.equal(existsSync(join(code, 'runtime')), false, 'help and invalid arguments never initialize a runtime');
});

test('bare status retains its default behavior and prints a single CLI lead label', async t => {
  const { fixture } = cliFixture(t);
  const server = createHttpServer((_req, response) => {
    response.end(JSON.stringify({ lead: { provider: 'CLI', displayName: 'CLI (Terminal)' }, cursor: 7 }));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const env = { PATH: process.env.PATH, HOME: join(fixture, 'home'), STARLING_PORT: String(server.address().port) };
  for (const args of [[], ['status']]) {
    const result = await exec(process.execPath, ['starling', ...args], { cwd: fixture, env });
    assert.match(result.stdout, /Lead: CLI\) ===/);
    assert.doesNotMatch(result.stdout, /Lead: CLI \(/);
    assert.equal(result.stderr, '');
  }
});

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
    cwd: fixture, encoding: 'utf-8', env: { PATH: process.env.PATH, HOME: join(fixture, 'home'), STARLING_PORT: '1' }, stdio: 'pipe',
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

test('up registers a new swarm and reports why its requested birds could not start', async t => {
  const { fixture } = cliFixture(t);
  for (const path of ['adapter', 'bridge', 'ui']) cpSync(join(root, path), join(fixture, path), { recursive: true });
  const directory = join(fixture, 'project');
  mkdirSync(directory);
  const registry = join(fixture, 'runtime', 'swarms.json');
  const probe = join(fixture, 'login-saw-swarm');
  writeFileSync(join(fixture, 'runtime/bin/codex'), `#!/usr/bin/env node
const fs = require('node:fs');
const command = process.argv[2];
if (command === '--version') console.log('Codex fixture');
else if (command === 'login') {
  if (fs.existsSync(${JSON.stringify(registry)})) fs.copyFileSync(${JSON.stringify(registry)}, ${JSON.stringify(probe)});
  console.error('Not logged in');
  process.exitCode = 1;
} else process.exitCode = 1;
`, { mode: 0o755 });
  const server = createHttpServer((req, response) => {
    if (req.url === '/api/health') response.end(JSON.stringify({ ok: true, root: fixture }));
    else { response.statusCode = 404; response.end('{}'); }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const env = { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: join(fixture, 'home'), STARLING_PORT: String(server.address().port) };
  await assert.rejects(exec(process.execPath, ['starling', 'up', '--swarm', 'darkmode', '--dir', directory,
    '--goal', 'Support dark mode', '--claude', '0', '--codex', '1', '--antigravity', '0'], { cwd: fixture, env, timeout: 8500 }), error => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /No bird could start: Codex is not logged in: run codex login/);
    assert.doesNotMatch(error.stderr, /Unknown swarm id/);
    return true;
  });
  const swarm = JSON.parse(readFileSync(probe, 'utf8')).swarms.darkmode;
  assert.equal(swarm.directory, directory);
  assert.equal(swarm.goal, 'Support dark mode');
});

test('board refuses an unknown swarm before printing or opening its URL', async t => {
  const { fixture } = cliFixture(t);
  const server = createHttpServer((_req, response) => {
    response.end(JSON.stringify({ ok: true, defaultSwarmId: 'starling', swarms: [{ id: 'starling' }, { id: 'darkmode' }] }));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const env = { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: join(fixture, 'home'), STARLING_PORT: String(server.address().port) };
  const board = swarm => exec(process.execPath, ['starling', 'board', '--swarm', swarm, '--url'], { cwd: fixture, env, timeout: 8500 });
  await assert.rejects(board('unknown'), error => {
    assert.equal(error.code, 1);
    assert.equal(error.stdout, '');
    assert.match(error.stderr, /Unknown swarm id: unknown\. Known swarms: darkmode, starling\./);
    return true;
  });
  assert.equal((await board('darkmode')).stdout.trim(), `http://127.0.0.1:${server.address().port}/?swarm=darkmode`);
});

test('install gives demo and repair guidance when doctor finds a spawn blocker', async t => {
  const { fixture } = cliFixture(t);
  for (const path of ['install.sh', 'start-swarm.sh', 'install']) cpSync(join(root, path), join(fixture, path), { recursive: true });
  const tools = join(fixture, 'tools');
  mkdirSync(tools);
  const codex = join(tools, 'codex');
  const hcom = join(tools, 'hcom');
  writeFileSync(codex, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "Codex fixture"; else echo "Not logged in" >&2; exit 1; fi\n', { mode: 0o755 });
  writeFileSync(hcom, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "hcom fixture"; else echo "--instance-name <name>"; fi\n', { mode: 0o755 });
  const env = { PATH: `${tools}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: join(fixture, 'home'), STARLING_PORT: '1' };
  const install = () => exec('/bin/bash', ['install.sh', '--hcom-bin', hcom, '--no-link', '--no-skill', '--no-verify'], { cwd: fixture, env, timeout: 8500 });
  const { stdout } = await install();
  assert.match(stdout, /1 problem\(s\) stop a spawn/);
  assert.match(stdout, /Installed\. Fix the 1 problem above before up\/spawn\. \.\/starling demo works now\./);
  assert.doesNotMatch(stdout, /Ready\. Next:/);
  writeFileSync(codex, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "Codex fixture"; else echo "Logged in using fixture"; fi\n');
  assert.match((await install()).stdout, /Ready\. Next:/);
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
