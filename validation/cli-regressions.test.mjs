import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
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
    'ask', 'escalate', 'handoff', 'finding', 'who', 'stop', 'bench', 'verify', 'git', 'board', 'board-sync', 'swarm', 'work', 'end', 'summary', 'retro', 'reset'];
  assert.deepEqual(commands.sort(), expected.sort());
  const probes = commands.map(command => async () => {
    const help = await cli(command, '--help');
    assert.equal(help.status, 0, command);
    assert.equal(help.stderr, '', command);
    assert.match(help.stdout, new RegExp(`\\./starling ${command}\\b`));
    await invalid([command, '--bad-flag'], /Unknown option "--bad-flag"/);
  });
  for (const command of ['spawn', 'dispatch', 'ask', 'escalate', 'handoff', 'finding', 'stop', 'git', 'swarm', 'work', 'end', 'retro']) {
    probes.push(() => invalid([command], /Missing/));
  }
  const valueCases = [
    ['models', '--task'], ['spawn', 'codex', '--model'], ['demo', '--port'], ['demo', '--speed='], ['up', '--lead'], ['up', '--integrator'],
    ['status', '--swarm'], ['ams', 'judge', '--thread'], ['dispatch', '--as'], ['wait', '--after'], ['ask', '--swarm'],
    ['escalate', '--thread'], ['handoff', '--artifact'], ['finding', '--thread'], ['who', '--swarm'], ['stop', '@bird', '--swarm'], ['stop', '@bird', '--as'],
    ['git', 'merge', '--sha'], ['git', 'commits', '--since'], ['git', '--root'], ['board', '--swarm'],
    ['swarm', 'move', 'orbit', '--to'], ['work', 'add', '--thread'], ['end', '--swarm'], ['retro', '--swarm'],
  ];
  for (const args of valueCases) probes.push(() => invalid(args, /Missing value/));
  probes.push(
    () => invalid(['status', '--swarm', '--json'], /Missing value for --swarm/),
    () => invalid(['git', 'merge', '@bird', '--approved-by', '@judge'], /Missing required option --sha/),
    () => invalid(['git', 'commits', '--bogus'], /Unknown option "--bogus"/),
    () => invalid(['work', 'add'], /Missing message/),
    () => invalid(['work', 'add', 'assignment'], /Missing message/),
    () => invalid(['work', 'integrate'], /Missing message/),
    () => invalid(['dispatch', '@bird', '--'], /Missing message/),
    () => invalid(['swarm', 'hide'], /Missing swarm id/),
    // Blind review and the judge panel (work/council): reachable, and their flags stay on their own actions.
    () => invalid(['ams', 'panel'], /Missing required option --thread/),
    () => invalid(['ams', 'review', 'status'], /Missing required option --thread/),
    () => invalid(['ams', 'review', '@a', '@b', '--thread'], /Missing value for --thread/),
    () => invalid(['ams', 'prove', '@a', '--from-review'], /Missing value for --from-review/),
    () => invalid(['ams', 'explore', '@a', '--panel', '--', 'x'], /Unknown option "--panel"/),
    () => invalid(['ams', 'judge', '@a', '--from-review', 'x', '--', 'x'], /Unknown option "--from-review"/),
    () => invalid(['made-up-command'], /Unknown command "made-up-command"/),
    () => invalid(['stauts'], /Did you mean "status"\?/),
  );
  const actionGroups = {
    git: ['start', 'status', 'review', 'merge', 'drop', 'request-commit', 'apply', 'commits'],
    ams: ['status', 'explore', 'review', 'prove', 'build', 'judge', 'panel', 'redelegate'],
    work: ['list', 'add', 'done', 'reopen', 'integrate'],
    swarm: ['list', 'hide', 'show', 'move'],
  };
  for (const [group, actions] of Object.entries(actionGroups)) {
    probes.push(async () => {
      const help = await cli(group, '--help');
      assert.equal(help.status, 0, group);
      const listed = [...help.stdout.matchAll(/^\s+\.\/starling \S+ ([\w-]+)/gm)].map(match => match[1]);
      assert.deepEqual(listed.sort(), [...actions].sort(), group);
    });
    for (const action of actions) probes.push(async () => {
      const help = await cli(group, action, '--help');
      assert.equal(help.status, 0, `${group} ${action}`);
      assert.match(help.stdout, new RegExp(`^Usage: \\./starling ${group} ${action}\\b`));
      await invalid([group, action, '--bad-flag'], /Unknown option "--bad-flag"/);
    });
  }
  probes.push(async () => {
    // `ams` alone is its usage. It used to print a telemetry panel about a swarm that a fresh clone does not have.
    const bare = await cli('ams');
    assert.equal(bare.status, 0, bare.stderr);
    assert.equal(bare.stderr, '');
    assert.equal(bare.stdout, (await cli('ams', '--help')).stdout);
    assert.doesNotMatch(bare.stdout, /Telemetry|Active phase/);
    await invalid(['ams', '--', 'stray words'], /Missing ams action/);
  });
  for (let i = 0; i < probes.length; i += 6) await Promise.all(probes.slice(i, i + 6).map(probe => probe()));
  assert.equal(existsSync(join(code, 'runtime')), false, 'help and invalid arguments never initialize a runtime');
});

test('git actions reach Git flight and commits filters attributed history by date', t => {
  const { fixture, run } = cliFixture(t);
  mkdirSync(join(fixture, 'git'));
  copyFileSync(join(root, 'git', 'flight.mjs'), join(fixture, 'git', 'flight.mjs'));
  const env = { PATH: process.env.PATH, HOME: join(fixture, 'home'), GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_DATE: '2026-12-01T12:00:00Z', GIT_COMMITTER_DATE: '2026-12-01T12:00:00Z' };
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args], {
    cwd: fixture, env, encoding: 'utf8', stdio: 'pipe',
  }).trim();
  git('init', '--quiet', '--initial-branch=main');
  git('commit', '--allow-empty', '--quiet', '--author=Fixture Bird <birdo@starling.local>', '-m', 'Fixture attribution');
  const sha = git('rev-parse', 'HEAD');
  const flight = (...args) => JSON.parse(run('git', ...args, '--json'));
  assert.deepEqual(flight('commits').commits.map(commit => [commit.sha, commit.by]), [[sha, 'birdo']]);
  assert.match(run('git', 'commits', '--since', '2026-11-01'), /^@birdo\s+commit\b/);
  assert.deepEqual(flight('commits', '--since', '2026-12-02').commits, []);

  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  const bird = flight('start', '@birdo');
  assert.equal(bird.created, true);
  assert.equal(flight('status').birds[0].handle, 'birdo');
  writeFileSync(join(bird.path, 'evidence.txt'), 'Fixture change\n');
  const request = flight('request-commit', '--cwd', bird.path, '--paths', 'evidence.txt', '-m', 'P2: fixture change');
  const [receipt] = flight('apply').receipts;
  assert.equal(receipt.id, request.id);
  assert.equal(receipt.ok, true, receipt.error);
  assert.equal(flight('review', '@birdo').sha, receipt.sha);
  const merge = flight('merge', '@birdo', '--approved-by', '@judge', '--sha', receipt.sha);
  assert.equal(git('rev-parse', 'HEAD'), merge.mergeCommit);
  assert.equal(readFileSync(join(fixture, 'evidence.txt'), 'utf8'), 'Fixture change\n');
  assert.equal(flight('drop', '@birdo').dropped, true);
});

test('each AMS, work, and swarm action reaches its normal handler', async t => {
  const { fixture } = cliFixture(t);
  cpSync(join(root, 'adapter'), join(fixture, 'adapter'), { recursive: true });
  copyFileSync(join(root, 'bridge/swarm-move.mjs'), join(fixture, 'bridge/swarm-move.mjs'));
  writeFileSync(join(fixture, 'runtime/bridge-ipc.token'), 'fixture-token\n');
  const rooms = realpathSync(mkdtempSync(join(tmpdir(), 'starling-cli-rooms-')));
  t.after(() => rmSync(rooms, { recursive: true, force: true }));
  const orbit = join(rooms, 'orbit');
  mkdirSync(orbit);
  writeFileSync(join(orbit, 'PROJECT_ROOM.md'), '# Orbit\n\n## Goal\n\nVerify the move plan.\n');
  writeFileSync(join(fixture, 'runtime/swarms.json'), JSON.stringify({ swarms: { orbit: { id: 'orbit', directory: orbit } } }));

  const requests = new Map();
  const hidden = new Set();
  const server = createHttpServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const payload = text ? JSON.parse(text) : {};
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    const json = body => res.end(JSON.stringify(body));
    if (path === '/api/snapshot') {
      return json({ cursor: 7, ams: { redelegations: [] }, stage: { work: { requests: [...requests.values()] } } });
    }
    if (req.method === 'POST' && req.headers['x-starling-token'] !== 'fixture-token') {
      res.statusCode = 403;
      return json({ error: 'Missing fixture token' });
    }
    if (path === '/api/fast-send') return json({ ok: true, event_id: 21, delivered_to: payload.targets });
    if (path === '/api/swarms/orbit/work') {
      if (payload.action === 'add') {
        const item = { id: 'task-orbit', state: 'open', body: payload.body };
        requests.set(item.id, item);
        return json({ ok: true, item });
      }
      if (payload.action === 'integrate') return json({ ok: true, integrated: payload.body });
      if (requests.has(payload.id)) {
        const item = requests.get(payload.id);
        item.state = payload.action === 'done' ? 'done' : 'open';
        return json({ ok: true, item });
      }
    }
    if (path === '/api/swarm-tabs') {
      if (payload.action === 'hide') hidden.add(payload.id);
      if (payload.action === 'show') hidden.delete(payload.id);
      return json({ ok: true, swarmTabs: { hidden: [...hidden] } });
    }
    res.statusCode = 404;
    return json({ error: 'Unexpected fixture request' });
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const env = { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: join(fixture, 'home'), STARLING_PORT: String(server.address().port) };
  const cli = async (...args) => JSON.parse((await exec(process.execPath, ['starling', ...args], { cwd: fixture, env, timeout: 8500 })).stdout);

  assert.equal((await cli('ams', 'status', '--json')).cursor, 7);
  const brief = ['@receiver', '--thread', 'fixture', '--', 'Review the evidence'];
  const explored = await cli('ams', 'explore', ...brief);
  assert.deepEqual(explored.dispatches.map(dispatch => dispatch.event_id), [21]);
  for (const action of ['prove', 'build', 'judge']) {
    const result = await cli('ams', action, ...brief);
    assert.equal(result.amsPhase, action === 'build' ? 'prove' : action);
    assert.equal(result.event_id, 21);
  }
  const redelegated = await cli('ams', 'redelegate', '@receiver', '--force', '--thread', 'fixture');
  assert.equal(redelegated.target, 'receiver');
  assert.equal(redelegated.event_id, 21);

  const { item } = await cli('work', 'add', '--swarm', 'orbit', '--', 'Review the evidence');
  assert.deepEqual((await cli('work', 'list', '--swarm', 'orbit')).requests, [item]);
  assert.equal((await cli('work', 'done', item.id, '--swarm', 'orbit')).item.state, 'done');
  assert.equal((await cli('work', 'reopen', item.id, '--swarm', 'orbit')).item.state, 'open');
  const integrated = await cli('work', 'integrate', '--swarm', 'orbit', '--', 'Combined checks passed');
  assert.equal(integrated.integrated, 'Combined checks passed');

  assert.deepEqual((await cli('swarm', 'list')).swarmTabs.hidden, []);
  assert.deepEqual((await cli('swarm', 'hide', 'orbit')).swarmTabs.hidden, ['orbit']);
  assert.deepEqual((await cli('swarm', 'show', 'orbit')).swarmTabs.hidden, []);
  const destination = join(rooms, 'moved');
  const plan = await cli('swarm', 'move', 'orbit', '--to', destination, '--dry-run');
  assert.equal(plan.dryRun, true);
  assert.equal(plan.to, destination);
  assert.equal(existsSync(destination), false);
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
    'bridge/spawn-launch.mjs', 'bridge/doctor.mjs', 'bridge/agy-ls.mjs', 'bridge/harness-capacity.mjs', 'bridge/claude-statusline.mjs', 'bridge/assignment.mjs']) {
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

test('dispatch with a task points the assignee at the assignment template', t => {
  const { fixture, run, calls } = cliFixture(t);
  run('dispatch', '@receiver', '--task', 'Reconnect events', '--', 'Find duplicate events.');
  const sent = calls().find(args => args[1] === 'send');
  assert.match(sent.at(-1), /\[task: Reconnect events\] Find duplicate events\./);
  assert.ok(sent.at(-1).includes(join(fixture, 'templates', 'ASSIGNMENT.md')));
});

test('(R16) a new task with no "Outcome:" line is sent as written and its lead reads one line of advice on stderr', t => {
  const { fixture, calls } = cliFixture(t);
  const go = (...args) => spawnSync(process.execPath, [join(fixture, 'starling'), 'dispatch', '@receiver', ...args], {
    cwd: fixture, encoding: 'utf-8', env: { PATH: process.env.PATH, HOME: join(fixture, 'home'), STARLING_PORT: '1' },
  });
  const sends = () => calls().filter(args => args[1] === 'send');
  const ADVICE = /^advice: this task has no "Outcome:" line \(what is true when the slice is done, and by when\); also missing: Role:, Report as:\. It was sent as written\. The six lines a bird needs: .*templates\/ASSIGNMENT\.md\n$/;

  const bare = go('--task', 'Reconnect events', '--', 'Find duplicate events.');
  assert.equal(bare.status, 0, bare.stderr);
  assert.equal(JSON.parse(bare.stdout).event_id, 21, 'stdout is still the receipt alone');
  assert.match(bare.stderr, ADVICE);
  assert.equal(sends().length, 1, 'advice, not a refusal: the task went out');
  assert.match(sends()[0].at(-1), /\[task: Reconnect events\] Find duplicate events\./);
  assert.doesNotMatch(sends()[0].at(-1), /advice:/, 'the bird is not sent the advice');
  // The template is named by its full path: the lead may run dispatch from any folder.
  assert.match(bare.stderr, new RegExp(`The six lines a bird needs: /.*${basename(fixture)}/templates/ASSIGNMENT\\.md\\n$`));
  // Only the message is read: a title that says "Outcome:" does not make the message say it.
  const titled = go('--task', 'Outcome: fewer duplicates', '--', 'Find duplicate events.');
  assert.match(titled.stderr, ADVICE);

  // COUNTERFACTUAL: the same task with an Outcome line gets no advice, whatever else it leaves out.
  const said = go('--task', 'Reconnect events', '--', 'Outcome: a test that reproduces the duplicate, today. Find duplicate events.');
  assert.equal(said.status, 0, said.stderr);
  assert.equal(said.stderr, '');
  // Only a new task is advised: a message without --task, a reply and a note are not assignments.
  for (const args of [['--', 'Find duplicate events.'], ['--task', 'Reconnect events', '--reply-to', '7', '--', 'Find duplicate events.'],
    ['--task', 'Reconnect events', '--intent', 'inform', '--', 'Find duplicate events.']]) {
    const quiet = go(...args);
    assert.equal(quiet.status, 0, quiet.stderr);
    assert.equal(quiet.stderr, '', args.join(' '));
  }
  assert.equal(sends().length, 6);

  // A checkout without the module (an older bridge folder) still sends, and says nothing.
  rmSync(join(fixture, 'bridge', 'assignment.mjs'));
  const old = go('--task', 'Reconnect events', '--', 'Find duplicate events.');
  assert.equal(old.status, 0, old.stderr);
  assert.equal(old.stderr, '');
  assert.equal(sends().length, 7);

  // `dispatch --help` names the six labels under the usage line.
  const help = spawnSync(process.execPath, [join(fixture, 'starling'), 'dispatch', '--help'], { cwd: fixture, encoding: 'utf-8', env: { PATH: process.env.PATH, HOME: join(fixture, 'home'), STARLING_PORT: '1' } });
  assert.match(help.stdout, /^Usage: \.\/starling dispatch .*\nA task \(--task\) says in its message, as labelled lines: Outcome: Role: First: Ask: Report as: Not yours: \(templates\/ASSIGNMENT\.md\)\n$/);
  // COUNTERFACTUAL: that line belongs to dispatch; another command's help does not carry it.
  const other = spawnSync(process.execPath, [join(fixture, 'starling'), 'handoff', '--help'], { cwd: fixture, encoding: 'utf-8', env: { PATH: process.env.PATH, HOME: join(fixture, 'home'), STARLING_PORT: '1' } });
  assert.match(other.stdout, /^Usage: \.\/starling handoff /);
  assert.doesNotMatch(other.stdout, /A task \(--task\) says/);
});

test('a bird\'s root request never makes it the home lead; a lead\'s own request still does (L1)', t => {
  const { fixture, run } = cliFixture(t);
  // hcom knows a release bird, @kite, besides the receiver.
  const hcom = join(fixture, 'runtime/hcom-env.sh');
  writeFileSync(hcom, readFileSync(hcom, 'utf-8').replace("[{ name: 'receiver', base_name: 'receiver', tool: 'codex' }]",
    "[{ name: 'receiver', base_name: 'receiver', tool: 'codex' }, { name: 'release-kite', base_name: 'kite', tool: 'claude', tag: 'release' }]"));
  const leadFile = join(fixture, 'runtime/swarm-lead.json');
  const home = JSON.stringify({ provider: 'Claude Code', handle: 'claudelead', conversationId: null, source: 'explicit', updatedAt: '2026-12-06T00:00:00.000Z' }, null, 2) + '\n';
  writeFileSync(leadFile, home);
  const lead = () => JSON.parse(readFileSync(leadFile, 'utf-8'));

  // lark #19775: '@dove' became the home lead the second dove sent a READY as a new request.
  run('dispatch', '@receiver', '--as', 'kite', '--', 'READY abc123: done');
  assert.equal(readFileSync(leadFile, 'utf-8'), home, 'a bird\'s dispatch leaves swarm-lead.json untouched');
  run('dispatch', '@receiver', '--as', '@kite', '--intent', 'request', '--', 'another new request');
  run('ask', '--as', 'kite', '--', 'Who owns the bridge?');
  run('ams', 'explore', '@receiver', '--as', 'kite', '--thread', 'l1', '--', 'look into it');
  assert.equal(readFileSync(leadFile, 'utf-8'), home, 'nor does its ask or ams request');

  // The lead's own root request still records it (and its provider), as F2 does.
  run('dispatch', '@receiver', '--as', 'claudelead', '--', 'new task');
  assert.deepEqual([lead().handle, lead().provider], ['claudelead', 'Claude Code']);
  assert.notEqual(lead().updatedAt, '2026-12-06T00:00:00.000Z');
  // A lead inbox may take the lead over ("whoever you request with leads").
  run('dispatch', '@receiver', '--as', 'codexlead', '--', 'new task');
  assert.deepEqual([lead().handle, lead().provider], ['codexlead', 'Codex']);
  // And the bird that is the explicitly chosen lead (./starling lead @kite) keeps it fresh.
  run('lead', '@kite');
  const chosen = lead().updatedAt;
  run('dispatch', '@receiver', '--as', 'kite', '--', 'new task');
  assert.equal(lead().handle, 'kite');
  assert.ok(lead().updatedAt >= chosen);
});

test('a bird process cannot move the home lead by claiming an inbox; no bird evidence keeps the caller rule (L1b)', t => {
  const { fixture } = cliFixture(t);
  const hcom = join(fixture, 'runtime/hcom-env.sh');
  writeFileSync(hcom, readFileSync(hcom, 'utf-8').replace("[{ name: 'receiver', base_name: 'receiver', tool: 'codex' }]",
    "[{ name: 'receiver', base_name: 'receiver', tool: 'codex' }, { name: 'release-kite', base_name: 'kite', tool: 'claude', tag: 'release', session_id: 'kite-session', launch_context: { process_id: 'kite-pid' } }]"));
  const leadFile = join(fixture, 'runtime/swarm-lead.json');
  const home = JSON.stringify({ provider: 'Codex', handle: 'codexlead', conversationId: null, source: 'explicit', updatedAt: '2026-12-06T00:00:00.000Z' }, null, 2) + '\n';
  const cli = (env, ...args) => execFileSync(process.execPath, [join(fixture, 'starling'), ...args], {
    cwd: fixture, encoding: 'utf-8', stdio: 'pipe', env: { PATH: process.env.PATH, HOME: join(fixture, 'home'), ...env },
  });
  const dispatch = (env, ...as) => cli(env, 'dispatch', '@receiver', ...as, '--', 'new request');
  const lead = () => JSON.parse(readFileSync(leadFile, 'utf-8'));
  // kite as hcom launched it: its process id is bound to its roster row.
  const kite = { HCOM_PROCESS_ID: 'kite-pid', HCOM_INSTANCE_NAME: 'release-kite', CLAUDECODE: '1', CLAUDE_SESSION_ID: 'kite-session' };

  for (const [probe, as] of [['P1', []], ['P2', ['--as', 'claudelead']], ['P3', ['--as', 'bigboss']], ['P3b', ['--as', 'operator']], ['P6', ['--as', 'kite']]]) {
    writeFileSync(leadFile, home);
    dispatch(kite, ...as);
    assert.equal(readFileSync(leadFile, 'utf-8'), home, `${probe}: kite's process ${as.join(' ') || 'with no --as'} leaves the home lead`);
  }
  // A bird that IS the lead (./starling lead @kite) keeps it fresh from its own process, as itself only.
  writeFileSync(leadFile, home);
  cli({}, 'lead', '@kite');
  dispatch(kite, '--as', 'claudelead');
  assert.equal(lead().handle, 'kite', 'the lead bird cannot hand the lead to an inbox by --as either');
  const chosen = lead().updatedAt;
  dispatch(kite);
  assert.deepEqual([lead().handle, lead().updatedAt >= chosen], ['kite', true]);

  // No bird evidence: unchanged. A script with no harness or hcom env is the operator (P4); Claude Code
  // without hcom vars is the claudelead inbox (P5).
  writeFileSync(leadFile, home);
  dispatch({});
  assert.deepEqual([lead().handle, lead().source], ['bigboss', 'cli-env'], 'P4');
  writeFileSync(leadFile, home);
  dispatch({ CLAUDECODE: '1' });
  assert.deepEqual([lead().handle, lead().source], ['claudelead', 'claude-env'], 'P5');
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
  writeFileSync(join(fixture, 'runtime/bin/claude'), `#!/bin/sh
case "$1" in
  --version) echo 'Claude Code fixture';;
  auth) echo '{"loggedIn":false}';;
  *) exit 1;;
esac
`, { mode: 0o755 });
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
    '--goal', 'Support dark mode', '--integrator', '@reviewer', '--claude', '1', '--codex', '1', '--antigravity', '0'], { cwd: fixture, env, timeout: 8500 }), error => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /^starling error: No bird could start: Claude Code is not logged in:[^\n]+\nCodex is not logged in: run codex login/m);
    assert.doesNotMatch(error.stderr, /Unknown swarm id/);
    return true;
  });
  const swarm = JSON.parse(readFileSync(probe, 'utf8')).swarms.darkmode;
  assert.equal(swarm.directory, directory);
  assert.equal(swarm.goal, 'Support dark mode');
  assert.equal(swarm.integrator, 'reviewer');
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

test('board says no board is running instead of opening a page that never loads', async t => {
  const { fixture } = cliFixture(t);
  const probe = createHttpServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve)); // nothing listens there now
  const env = { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: join(fixture, 'home'), STARLING_PORT: String(port) };
  const url = await exec(process.execPath, ['starling', 'board', '--url'], { cwd: fixture, env, timeout: 8500 });
  assert.equal(url.stdout.trim(), `http://127.0.0.1:${port}/?swarm=starling`);
  assert.match(url.stderr, /No board is running at http:\/\/127\.0\.0\.1:\d+\. Start one with \.\/starling up/);
  await assert.rejects(exec(process.execPath, ['starling', 'board'], { cwd: fixture, env, timeout: 8500 }), error => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /\.\/starling demo/);
    return true;
  });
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
