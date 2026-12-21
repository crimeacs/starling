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
  for (const path of ['starling', 'bridge/hcom-fast.mjs', 'bridge/multi-swarm.mjs', 'bridge/agy-ls.mjs', 'bridge/runnable.mjs']) {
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
  const expected = ['models', 'spawn', 'demo', 'doctor', 'down', 'up', 'lead', 'status', 'goal', 'ams', 'cases', 'recover', 'dispatch', 'wait',
    'ask', 'escalate', 'handoff', 'finding', 'who', 'stop', 'bench', 'verify', 'git', 'ledger', 'ladder', 'board', 'new', 'board-sync', 'swarm', 'work', 'end', 'summary', 'retro', 'maintainer', 'reset'];
  assert.deepEqual(commands.sort(), expected.sort());
  const probes = commands.map(command => async () => {
    const help = await cli(command, '--help');
    assert.equal(help.status, 0, command);
    assert.equal(help.stderr, '', command);
    assert.match(help.stdout, new RegExp(`\\./starling ${command}\\b`));
    await invalid([command, '--bad-flag'], /Unknown option "--bad-flag"/);
  });
  for (const command of ['spawn', 'dispatch', 'cases', 'recover', 'ask', 'escalate', 'handoff', 'finding', 'stop', 'git', 'swarm', 'work', 'end', 'retro']) {
    probes.push(() => invalid([command], /Missing/));
  }
  const valueCases = [
    ['dispatch', '@bird', '--spec'], ['dispatch', '@bird', '--budget'],
    ['models', '--task'], ['spawn', 'codex', '--model'], ['demo', '--port'], ['demo', '--speed='], ['up', '--lead'], ['up', '--integrator'],
    ['status', '--swarm'], ['status', '--find'], ['ams', 'judge', '--thread'], ['dispatch', '--as'], ['wait', '--after'], ['ask', '--swarm'],
    ['escalate', '--thread'], ['handoff', '--artifact'], ['finding', '--thread'], ['who', '--swarm'], ['stop', '@bird', '--swarm'], ['stop', '@bird', '--as'],
    ['git', 'merge', '--sha'], ['git', 'commits', '--since'], ['git', '--root'], ['board', '--swarm'],
    ['swarm', 'move', 'orbit', '--to'], ['work', 'add', '--thread'], ['end', '--swarm'], ['retro', '--swarm'], ['maintainer', 'run', '--swarm'],
  ];
  for (const args of valueCases) probes.push(() => invalid(args, /Missing value/));
  probes.push(
    () => invalid(['status', '--swarm', '--json'], /Missing value for --swarm/),
    () => invalid(['status', '--swarm', 'orbit', '--all'], /--swarm/),
    () => invalid(['status', '--find', 'orbit', '--swarm', 'lib'], /--swarm/),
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
    git: ['start', 'status', 'review', 'merge', 'auto-reconcile', 'drop', 'request-commit', 'apply', 'commits'],
    ams: ['status', 'explore', 'review', 'prove', 'build', 'judge', 'panel', 'preregister', 'redelegate'],
    work: ['list', 'add', 'done', 'reopen', 'integrate'],
    swarm: ['list', 'hide', 'show', 'move'],
    maintainer: ['status', 'memory', 'prs', 'sync-prs', 'run', 'fix'],
    ledger: ['add', 'compile', 'status'],
    ladder: ['init', 'status', 'advance'],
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
  copyFileSync(join(root, 'git', 'ledger.mjs'), join(fixture, 'git', 'ledger.mjs'));
  const env = { PATH: process.env.PATH, HOME: join(fixture, 'home'), GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_DATE: '2026-12-01T12:00:00Z', GIT_COMMITTER_DATE: '2026-12-01T12:00:00Z' };
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args], {
    cwd: fixture, env, encoding: 'utf8', stdio: 'pipe',
  }).trim();
  git('init', '--quiet', '--initial-branch=main');
  git('commit', '--allow-empty', '--quiet', '--author=Fixture Bird <birdo@starling.local>', '-m', 'Fixture attribution', '-m', 'Body line for --with-body.');
  const sha = git('rev-parse', 'HEAD');
  const flight = (...args) => JSON.parse(run('git', ...args, '--json'));
  assert.deepEqual(flight('commits').commits.map(commit => [commit.sha, commit.by]), [[sha, 'birdo']]);
  assert.equal('body' in flight('commits').commits[0], false);
  assert.equal('body' in flight('commits', '--no-body').commits[0], false);
  assert.match(flight('commits', '--with-body').commits[0].body, /Body line for --with-body\./);
  const compactOut = run('git', 'commits', '--compact', '--json').trim();
  assert.equal(compactOut.includes('\n'), false, '--compact emits single-line JSON');
  assert.equal(JSON.parse(compactOut).commits[0].sha, sha);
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

// Release, heron #40302 item 3: status printed "Claude Code | copper" (the harness and the bird's colour). A lead
// that read it dispatched to @copper: "No active agent for @copper. Available: repo-soda". The line starts with
// the name a dispatch takes.
test('status prints each bird\'s @handle, the name dispatch takes', async t => {
  const { fixture } = cliFixture(t);
  const agents = [
    { id: 'starling-repo/soda', name: 'Claude Code', state: 'listening', variant: 'copper', children: [] },
    { id: 'starling-repo/kiva', name: 'Codex', state: 'active', variant: 'jade', children: null, modelBadge: 'gpt-5-codex', task: 'Write the parser' },
    { id: 'starling-repo/claudelead', name: 'Claude Code', state: 'active', variant: 'copper', children: [] },
  ];
  const server = createHttpServer((_req, response) => {
    response.end(JSON.stringify({ lead: { provider: 'CLI', displayName: 'CLI (Terminal)' }, cursor: 7, model: { agents } }));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const env = { PATH: process.env.PATH, HOME: join(fixture, 'home'), STARLING_PORT: String(server.address().port) };
  const { stdout } = await exec(process.execPath, ['starling', 'status'], { cwd: fixture, env });
  const birds = stdout.split('\n').filter(line => line.startsWith('  - '));
  assert.deepEqual(birds.map(line => line.split('|')[0].trim().split(/\s{2,}/)), [
    ['- @soda', 'Claude Code'], ['- @kiva', 'Codex'], ['- @claudelead', 'Claude Code'],
  ], stdout);
  // What the line said before is still there, after the handle.
  assert.match(birds[1], /^  - @kiva\s+Codex\s+\| state=active\s+\| jade\s+\| children:unknown\s+\| model=gpt-5-codex \| task: Write the parser$/);
  assert.match(birds[0], /\| state=listening \| copper \| 0 subagents\s*$/);
  // The columns line up: every handle column is as wide as the longest handle.
  assert.equal(new Set(birds.map(line => line.indexOf(line.split(/\s{2,}/)[1], 4))).size, 1, stdout);
  // A bird with no id (an older bridge) prints as before, with no "@undefined".
  assert.doesNotMatch(stdout, /undefined/);
});

test('status gives a scoped link and a short overview, with one ranked directory across bridge versions', async t => {
  const { fixture } = cliFixture(t);
  const old = { state: 'ended', endedAt: '2026-01-01T12:00:00Z' };
  const swarms = [
    { id: 'past', label: 'Old queue', stage: { lifecycle: old }, hasAttention: true },
    { id: 'starling', label: 'Home', lead: { agentId: 'starling-room/heron', displayName: 'Builder', provider: 'Codex' },
      stage: { lifecycle: { state: 'live' } } },
    { id: 'release', label: 'Ship', goal: { headline: 'Fix the queue' }, lead: { handle: 'tern' },
      model: { agents: [{}, {}] }, activeCount: 1, stage: { summary: { total: 4, done: 2 } } },
    { id: 'done', label: 'Recent', stage: { lifecycle: { ...old, endedAt: '2026-02-02T12:00:00Z' }, endSummary: { finished: true } } },
    { id: 'blocked', label: 'Paused\nwork', stage: { stalls: [{ text: 'Worker stuck' }] }, hasAttention: true },
  ];
  const seen = [];
  const reply = { swarms, swarmTabs: { hidden: ['past'] }, defaultSwarmId: 'starling', cursor: 7 };
  const server = createHttpServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    seen.push([url.pathname, ...['view', 'swarm', 'refresh'].map(key => url.searchParams.get(key))]);
    res.end(JSON.stringify(reply));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const port = server.address().port;
  const env = { PATH: process.env.PATH, HOME: join(fixture, 'home'), STARLING_PORT: String(port) };
  const status = async (...args) => (await exec(process.execPath, ['starling', 'status', ...args], { cwd: fixture, env })).stdout;
  const scoped = await status('--swarm', 'release', '--refresh');
  assert.deepEqual(seen, [['/api/snapshot', 'status', 'release', '1']]);
  assert.ok(scoped.includes(`http://127.0.0.1:${port}/?swarm=release`));
  assert.match(scoped, /3 live.*1 needs attention.*2 ended/);
  assert.match(scoped, /blocked.*Stalled/);
  assert.match(scoped, /\.\/starling status --all/);
  assert.doesNotMatch(scoped, /Old queue|Recent|Parallel swarms/);
  const list = await status('--all');
  assert.deepEqual([...list.matchAll(/\?swarm=([\w-]+)/g)].map(m => m[1]), ['blocked', 'release', 'starling', 'done', 'past']);
  assert.match(list, /Paused work/);
  assert.match(list, /2\/4/);
  assert.match(list, /Finished/);
  assert.match(list, /Archived/);
  assert.doesNotMatch(list, /Journal cursor/);
  assert.match(await status('--find', 'nothing-here'), /No swarms match/);
  const filtered = JSON.parse(await status('--find', 'QuEuE', '--json'));
  assert.deepEqual(filtered.swarms.map(s => [s.id, s.state, s.archived]), [['release', 'working', false], ['past', 'ended', true]]);
  assert.equal(filtered.swarms[0].url, `http://127.0.0.1:${port}/?swarm=release`);
  assert.equal(filtered.swarms[0].agentCount, 2);
  assert.deepEqual(JSON.parse(await status('--find', '@tern', '--json')).swarms.map(s => s.id), ['release']);
  assert.match(await status('-f', 'Codex @heron'), /@heron Builder/);
  assert.deepEqual(JSON.parse(await status('-f', 'live', '--json')).swarms.map(s => s.id), ['blocked', 'release', 'starling']);
  assert.deepEqual(JSON.parse(await status('-f', 'ended archived', '--json')).swarms.map(s => s.id), ['past']);
  assert.equal(await status('-a'), list);
  // Compact responses omit other boards, rosters and quiet/stall details. The bridge's state wins.
  reply.swarms = swarms.map(({ model, stage, ...sw }, i) => ({ ...sw, agentCount: model?.agents.length ?? 0,
    stage: { lifecycle: stage.lifecycle, summary: stage.summary },
    overview: { state: ['ended', 'idle', 'working', 'finished', 'stalled'][i], attention: sw.id === 'blocked' } }));
  assert.equal(await status('--all'), list);
  const json = JSON.parse(await status('--json'));
  assert.equal(json.url, `http://127.0.0.1:${port}/`);
  assert.deepEqual(json.swarms.map(s => s.id), swarms.map(s => s.id), 'default JSON keeps the bridge order');
  assert.deepEqual(json.swarms[2], { id: 'release', label: 'Ship', goal: 'Fix the queue', lead: { handle: 'tern' },
    agentCount: 2, subagentCount: 0, activeCount: 1, summary: { total: 4, done: 2 }, ams: null, lifecycle: null });
  assert.equal('directory' in json, false);
  assert.ok(seen.every(([path, view]) => path === '/api/snapshot' && view === 'status'));
});

test('offline directory searches local swarms without claiming live activity or offering a dead link', async t => {
  const { fixture, run } = cliFixture(t);
  for (const name of ['adapter', 'ui', 'bridge']) cpSync(join(root, name), join(fixture, name), { recursive: true });
  const directory = join(fixture, 'orbit');
  mkdirSync(directory);
  writeFileSync(join(directory, 'PROJECT_ROOM.md'), '# Index\n');
  writeFileSync(join(fixture, 'runtime/swarms.json'), JSON.stringify({ swarms: { orbit: {
    directory, label: 'Parser', goal: 'Adjust the parser\nPrivate follow-up',
    lead: { handle: 'tern', provider: 'Codex', conversationId: 'private-id', originThread: 'private-thread' },
  } } }));
  const offline = run('status', '--all', '--json');
  assert.doesNotMatch(offline, /private/i);
  assert.equal(JSON.parse(offline).swarms.find(sw => sw.id === 'orbit').goal, 'Adjust the parser');
  const result = run('status', '--find', 'parser');
  assert.match(result, /offline/i);
  assert.match(result, /orbit/);
  assert.doesNotMatch(result, /http:|Working|Idle|Ended|Finished/);
  assert.equal(JSON.parse(run('status', '--swarm', 'orbit', '--json')).serverUp, false);
});

// Release, heron #40302 item 2: only `up` knew the folder. From a user's repo, "starling board --url" and
// "starling ask --human" went to the home swarm, every later command needed --swarm, and dispatch had none.
// A command run from a swarm's folder, or from a folder inside it, means that swarm when --swarm is absent.
test('a command run from a swarm\'s folder uses that swarm; dispatch takes --swarm', async t => {
  const { fixture } = cliFixture(t);
  // `end` reads the swarm's state through the bridge's own modules.
  for (const folder of ['bridge', 'adapter', 'ui']) cpSync(join(root, folder), join(fixture, folder), { recursive: true, filter: source => !/\.(png|gif|html)$/.test(source) });
  writeFileSync(join(fixture, 'runtime/bridge-ipc.token'), 'fixture-token\n');
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'starling-user-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const repo = join(home, 'code', 'myapp');
  const deep = join(repo, 'src', 'ui');
  const twin = join(home, 'twin');
  const elsewhere = join(home, 'elsewhere');
  // Inside the Starling checkout: a swarm's folder, a folder inside it, and a folder that is no swarm's.
  const inside = join(fixture, 'work', 'notes');
  for (const path of [deep, twin, elsewhere, join(repo, 'vendor', 'lib'), join(inside, 'drafts'), join(fixture, 'work', 'other')]) mkdirSync(path, { recursive: true });
  writeFileSync(join(fixture, 'runtime/swarms.json'), JSON.stringify({ swarms: {
    myapp: { id: 'myapp', directory: repo, lead: { handle: 'atlas' } }, // a lead with no roster row and no inbox name
    lib: { id: 'lib', directory: join(repo, 'vendor', 'lib') },
    twina: { id: 'twina', directory: twin }, twinb: { id: 'twinb', directory: twin },
    // As on the machine that builds Starling: swarms started with no folder of their own sit on the checkout.
    manage: { id: 'manage', directory: fixture }, edit: { id: 'edit', directory: fixture },
    notes: { id: 'notes', directory: inside },
  } }));
  // An Antigravity peer of myapp: it has no roster row, the app's session record says whose it is.
  writeFileSync(join(fixture, 'runtime/antigravity-sessions.json'), JSON.stringify({ tern: { conversationId: 'c-tern', swarm: 'myapp' } }));
  // The roster: two birds of myapp, one of lib, a home bird, and nobody named @copper.
  const roster = [
    { name: 'myapp-soda', base_name: 'soda', tag: 'myapp', tool: 'claude', status: 'listening', session_id: 's1' },
    { name: 'myapp-kiva', base_name: 'kiva', tag: 'myapp', tool: 'codex', status: 'active', session_id: 's2' },
    { name: 'lib-rill', base_name: 'rill', tag: 'lib', tool: 'codex', status: 'listening', session_id: 's3' },
    { name: 'receiver', base_name: 'receiver', tool: 'codex', status: 'listening', session_id: 's4' },
  ];
  const callsPath = join(fixture, 'hcom-calls.jsonl');
  writeFileSync(join(fixture, 'runtime/hcom-env.sh'), `#!/usr/bin/env node
const args = process.argv.slice(2);
require('node:fs').appendFileSync(${JSON.stringify(callsPath)}, JSON.stringify(args) + '\\n');
if (args[2] === '--help') { console.log('--instance-name <name>'); process.exit(0); }
const named = args.includes('--instance-name') ? args[args.indexOf('--instance-name') + 1] : 'romi';
console.log(JSON.stringify(args[1] === 'list' ? ${JSON.stringify(roster)}
  : args[1] === '1' ? { action: 'launch', launched: 1, failed: 0, names: [named], batch_id: 'b1', errors: [], readiness: { status: 'ready', ready: 1 } }
    : { ok: true, delivered_to: ['receiver'], event_id: 21 }));
`, { mode: 0o755 });
  const seen = [];
  const server = createHttpServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const url = new URL(req.url, 'http://127.0.0.1');
    seen.push({ method: req.method, path: url.pathname, swarm: url.searchParams.get('swarm'), body: text ? JSON.parse(text) : null });
    if (url.pathname === '/api/swarm-tabs') return res.end(JSON.stringify({ ok: true, swarms: ['starling', 'myapp', 'lib', 'twina', 'twinb', 'notes'].map(id => ({ id })) }));
    if (url.pathname === '/api/snapshot') return res.end(JSON.stringify({ cursor: 7, lead: { provider: 'CLI' }, model: { agents: [] }, stage: { work: { requests: [] } } }));
    return res.end(JSON.stringify({ ok: true, event_id: 21, delivered_to: [] }));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const env = { PATH: process.env.PATH, HOME: join(fixture, 'home'), STARLING_PORT: String(server.address().port) };
  const cli = async (cwd, ...args) => {
    seen.length = 0;
    const result = await exec(process.execPath, [join(fixture, 'starling'), ...args], { cwd, env, encoding: 'utf8', timeout: 20000 })
      .then(ok => ({ ...ok, status: 0 }), error => ({ stdout: error.stdout || '', stderr: error.stderr || '', status: error.code }));
    return { ...result, seen: [...seen] };
  };
  const swarmOf = result => result.seen.find(request => request.path === '/api/snapshot')?.swarm ?? null;
  const posted = (result, path) => result.seen.filter(request => request.method === 'POST' && request.path === path).map(request => request.body);

  // board: the folder, a folder inside it, the nearest of two nested swarm folders, and --swarm over all of them.
  const board = async (cwd, ...args) => {
    const shown = await cli(cwd, 'board', '--url', ...args);
    assert.match(shown.stdout, /^http/, `board --url in ${cwd}: ${shown.stderr}`);
    return new URL(shown.stdout.trim().split('\n')[0]).searchParams.get('swarm') || 'starling';
  };
  assert.equal(await board(repo), 'myapp');
  // The folder decided, so the command says which swarm it took, once, where a wrong pick is seen.
  const said = result => result.stderr.split('\n').filter(line => /taken from the folder/.test(line));
  assert.deepEqual(said(await cli(deep, 'board', '--url')), [`Swarm "myapp": taken from the folder ${repo}. Pass --swarm <id> for another.`]);
  assert.deepEqual(said(await cli(deep, 'board', '--url', '--swarm', 'myapp')), [], 'nothing to say when --swarm said it');
  assert.equal(await board(deep), 'myapp', 'a folder inside the swarm\'s folder');
  assert.equal(await board(join(repo, 'vendor', 'lib')), 'lib', 'the nearest ancestor that is a swarm\'s folder');
  assert.equal(await board(repo, '--swarm', 'lib'), 'lib', '--swarm wins');
  assert.equal(await board(elsewhere), 'starling', 'a folder that is no swarm\'s: the home swarm, as before');
  // The checkout is the home swarm's folder, whatever else is registered on it: a bird in a worktree or in
  // any folder of the checkout that is no swarm's reads the home swarm, as before, and is not asked to choose.
  assert.equal(await board(fixture), 'starling', 'the Starling checkout: the home swarm, as before');
  assert.equal(await board(join(fixture, 'work', 'other')), 'starling');
  assert.equal(await board(join(fixture, 'bridge')), 'starling');
  assert.equal(await board(join(inside, 'drafts')), 'notes', 'a swarm\'s folder inside the checkout');
  assert.equal((await cli(fixture, 'work', 'list')).stderr, '', 'two swarms on the checkout: no question, no notice');
  // Two swarms registered on one folder: the command asks, it does not pick.
  const two = await cli(twin, 'board', '--url');
  assert.notEqual(two.status, 0);
  assert.match(two.stderr, /2 swarms use this folder \(twina, twinb\)\. Say which with --swarm <id>\./);
  assert.equal(two.stdout, '');
  assert.equal(await board(twin, '--swarm', 'twinb'), 'twinb');

  // status, bare starling, work.
  assert.equal(swarmOf(await cli(deep, 'status', '--json')), 'myapp');
  assert.equal(swarmOf(await cli(deep)), 'myapp');
  assert.equal(swarmOf(await cli(elsewhere, 'status', '--json')), null);
  assert.equal(swarmOf(await cli(deep, 'work', 'list')), 'myapp');
  assert.equal(swarmOf(await cli(elsewhere, 'work', 'list')), 'starling');
  assert.deepEqual(posted(await cli(deep, 'work', 'add', '--', 'Write the parser'), '/api/swarms/myapp/work').map(body => [body.action, body.type, body.body]), [['add', 'backlog', 'Write the parser']]);

  // ask: a rider alert and a help request go to the folder's swarm; from elsewhere a plain ask is the broadcast it was.
  assert.deepEqual(posted(await cli(deep, 'ask', '--human', '--', 'Which licence?'), '/api/swarms/myapp/work').map(body => [body.type, body.body]), [['human', 'Which licence?']]);
  assert.deepEqual(posted(await cli(deep, 'ask', '--', 'Who knows the build?'), '/api/swarms/myapp/work').map(body => [body.type, body.body]), [['help', 'Who knows the build?']]);
  const broadcast = await cli(elsewhere, 'ask', '--', 'Who knows the build?');
  assert.deepEqual(posted(broadcast, '/api/fast-send').map(body => [body.broadcast, body.body]), [[true, 'OPEN HELP REQUEST: Who knows the build?']]);
  assert.equal(broadcast.seen.some(request => /\/work$/.test(request.path)), false);

  // end: from the folder it needs no --swarm (it reads that swarm's state first); from elsewhere it still asks for one.
  const ended = await cli(deep, 'end', '--reason', 'done');
  assert.doesNotMatch(ended.stderr, /Missing swarm id|Usage: \S*starling end/);
  assert.equal(swarmOf(ended), 'myapp');
  assert.equal(said(ended).length, 1, 'said once, though the command asks the folder twice');
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(fixture, 'runtime/swarm-ends.json'), 'utf-8')).swarms || {}), ['myapp'], ended.stderr);
  const noSwarm = await cli(elsewhere, 'end', '--reason', 'done');
  assert.match(noSwarm.stderr, /Missing swarm id\. Pass --swarm <id>, or run it from the swarm's folder\./);
  assert.equal(noSwarm.seen.length, 0);

  // spawn: the folder's swarm gives the tag and the folder the bird works in.
  writeFileSync(callsPath, '');
  await cli(deep, 'spawn', 'codex', '--name', 'mend');
  const launch = readFileSync(callsPath, 'utf-8').trim().split('\n').map(JSON.parse).find(args => args[1] === '1');
  const valueAfter = flag => (launch.includes(flag) ? launch[launch.indexOf(flag) + 1] : undefined);
  assert.deepEqual([launch[2], valueAfter('--tag'), valueAfter('--dir'), valueAfter('--instance-name')], ['codex', 'myapp', repo, 'mend']);

  // dispatch: inside a swarm a handle means that swarm's bird, sent by its full hcom name.
  const sent = result => posted(result, '/api/fast-send').map(body => body.targets);
  assert.deepEqual(sent(await cli(deep, 'dispatch', '@soda', '--', 'Read the parser')), [['myapp-soda']]);
  assert.deepEqual(sent(await cli(elsewhere, 'dispatch', '--swarm', 'lib', '@rill', '--', 'Read the parser')), [['lib-rill']]);
  assert.deepEqual(sent(await cli(deep, 'dispatch', '--swarm', 'lib', '@rill', '@lib-rill', '--', 'Read the parser')), [['lib-rill']], '--swarm wins; a full name is the same bird');
  assert.deepEqual(sent(await cli(deep, 'dispatch', '@atlas', '--intent', 'inform', '--', 'Done')), [['atlas']], 'the swarm\'s lead is one of its own');
  assert.match((await cli(elsewhere, 'dispatch', '--swarm', 'lib', '@atlas', '--', 'x')).stderr, /@atlas is not a bird of swarm "lib"/, 'and nobody in another swarm');
  // A lead inbox is no swarm's bird and every bird may write to it: 19 birds on the building machine work in
  // their swarm's folder and report to @claudelead from there.
  assert.deepEqual(sent(await cli(join(inside, 'drafts'), 'dispatch', '@claudelead', '@codexlead', '--intent', 'inform', '--', 'Done')), [['claudelead', 'codexlead']]);
  assert.deepEqual(sent(await cli(deep, 'dispatch', '@tern', '--', 'Read the parser')), [['tern']], 'an Antigravity peer of the swarm');
  // What heron did: the colour read as a name. Refused with the swarm's own birds; nothing is sent.
  const copper = await cli(deep, 'dispatch', '@soda', '@copper', '--', 'Read the parser');
  assert.notEqual(copper.status, 0);
  assert.match(copper.stderr, /@copper is not a bird of swarm "myapp"\. Its birds: @kiva \(Codex\), @soda \(Claude Code\), @tern \(Antigravity\); its lead: @atlas\. For a bird of another swarm, name that swarm: --swarm <id>\./);
  assert.deepEqual(sent(copper), []);
  // Another swarm's bird is not this swarm's, by either name.
  assert.match((await cli(deep, 'dispatch', '@lib-rill', '--', 'x')).stderr, /@lib-rill is not a bird of swarm "myapp"/);
  assert.match((await cli(deep, 'dispatch', '@rill', '--', 'x')).stderr, /@rill is not a bird of swarm "myapp"/);
  assert.match((await cli(deep, 'dispatch', '@receiver', '--', 'x')).stderr, /@receiver is not a bird of swarm "myapp"/);
  // A swarm with no bird says how to start one. An unknown swarm is refused.
  assert.match((await cli(elsewhere, 'dispatch', '--swarm', 'twina', '@soda', '--', 'x')).stderr, /@soda is not a bird of swarm "twina"\. It has no birds yet: start one with \/\S+\/starling spawn <claude\|codex\|antigravity> --swarm twina\./,
    'the command is named so that it runs from the folder it was typed in (bridge/runnable.mjs)');
  assert.match((await cli(elsewhere, 'dispatch', '--swarm', 'nosuch', '@soda', '--', 'x')).stderr, /Unknown swarm id: nosuch/);
  // With no swarm (the checkout, or a folder that is no swarm's) dispatch sends the handle as typed, as before.
  assert.deepEqual(sent(await cli(elsewhere, 'dispatch', '@soda', '--', 'Read the parser')), [['soda']]);
  assert.deepEqual(sent(await cli(fixture, 'dispatch', '@receiver', '--', 'Read the parser')), [['receiver']]);
  assert.deepEqual(sent(await cli(join(fixture, 'bridge'), 'dispatch', '@soda', '@receiver', '--', 'Read the parser')), [['soda', 'receiver']]);
  // The home swarm can be named like any other.
  assert.deepEqual(sent(await cli(deep, 'dispatch', '--swarm', 'starling', '@receiver', '--', 'Read the parser')), [['receiver']]);
});

// Release, heron #40302 item 5: on a fresh clone plain "starling board" opened Starling's own finished swarm.
// With no swarm named and no swarm's folder, board opens the tab the page itself opens; the bridge says which.
test('plain board opens the tab the bridge names when nobody has worked in the home swarm', async t => {
  const { fixture } = cliFixture(t);
  let reply = { ok: true, open: 'myapp', swarms: [{ id: 'starling' }, { id: 'myapp' }] };
  const server = createHttpServer((req, res) => res.end(JSON.stringify(new URL(req.url, 'http://127.0.0.1').pathname === '/api/swarm-tabs' ? reply : { ok: true }))).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const board = async (port, ...args) => {
    const result = await exec(process.execPath, [join(fixture, 'starling'), 'board', '--url', ...args],
      { cwd: fixture, env: { PATH: process.env.PATH, HOME: join(fixture, 'home'), STARLING_PORT: String(port) }, encoding: 'utf8', timeout: 20000 });
    return [new URL(result.stdout.trim().split('\n')[0]).searchParams.get('swarm'), result.stderr.split('\n').filter(line => /home swarm/.test(line))];
  };
  const port = server.address().port;
  assert.deepEqual(await board(port), ['myapp', ['Swarm "myapp": nobody has worked in the home swarm yet, so the board opens here. Pass --swarm starling for the home swarm.']]);
  assert.deepEqual(await board(port, '--swarm', 'starling'), ['starling', []], 'asked for by name, the home swarm opens');
  reply.swarmTabs = { hidden: ['starling'] };
  assert.match((await board(port))[1][0], /home swarm is archived/);
  reply = { ...reply, open: null, swarmTabs: { hidden: ['starling', 'myapp'] } };
  assert.deepEqual(await board(port), [null, []], 'with all tabs archived, plain board lets the page show its empty state');
  assert.deepEqual(await board(port, '--swarm', 'starling'), ['starling', []]);
  // The home swarm is in use, an older bridge that names no tab, an id that is no swarm id, no bridge: the home swarm, as before.
  for (const next of [{ ...reply, open: 'starling' }, { ok: true, swarms: reply.swarms }, { ...reply, open: '../x' }, { ...reply, open: 7 }]) {
    reply = next;
    assert.deepEqual(await board(port), ['starling', []], JSON.stringify(next));
  }
  assert.deepEqual(await board(1), ['starling', []], 'no bridge');
});

function cliFixture(t) {
  const fixture = realpathSync(mkdtempSync(join(tmpdir(), 'starling-cli-')));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  mkdirSync(join(fixture, 'bridge'));
  mkdirSync(join(fixture, 'runtime', 'bin'), { recursive: true });
  for (const path of ['starling', 'bridge/hcom-fast.mjs', 'bridge/model-catalog.mjs', 'bridge/multi-swarm.mjs',
    'bridge/spawn-launch.mjs', 'bridge/doctor.mjs', 'bridge/agy-ls.mjs', 'bridge/harness-capacity.mjs', 'bridge/claude-statusline.mjs', 'bridge/assignment.mjs', 'bridge/runnable.mjs', 'bridge/swarm-tabs.mjs']) {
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
  const [usage, advice, ...options] = help.stdout.split('\n');
  assert.match(usage, /^Usage: \.\/starling dispatch /);
  assert.equal(advice, 'A task (--task) says in its message, as labelled lines: Outcome: Role: First: Ask: Report as: Not yours: (templates/ASSIGNMENT.md)');
  assert.deepEqual(options, [
    '  --spec <file>     Include the full UTF-8 file in the assignment and shared journal (up to 24,000 bytes).',
    '  --budget <sec>    Plan review at 70% and stop edits at 90%. Accepts a prior clock.deadline in UTC.',
    '  --local           Use the local hcom mailbox directly. Check the thread before retrying an uncertain send.',
    '',
  ]);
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

test('doctor --redact omits checkout, home, and registered swarm trust paths while keeping check names and levels', t => {
  const { fixture, run } = cliFixture(t);
  const home = join(fixture, 'home');
  const workspace = realpathSync(mkdtempSync(join(tmpdir(), 'starling-doctor-ws-')));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  const corp = join(workspace, 'corp');
  const orbitDir = join(corp, 'apps', 'orbit');
  const untrustedDir = join(workspace, 'untrusted-room');
  mkdirSync(orbitDir, { recursive: true });
  mkdirSync(untrustedDir, { recursive: true });
  const env = { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: '1' };
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, stdio: 'pipe' });
  git(fixture, 'init', '-q');
  git(fixture, 'config', 'user.name', 'Fixture');
  git(fixture, 'config', 'user.email', 'fixture@example.invalid');
  git(corp, 'init', '-q');
  writeFileSync(join(fixture, 'runtime/swarms.json'), JSON.stringify({
    swarms: { orbit: { directory: orbitDir }, untrusted: { directory: untrustedDir } },
  }));
  writeFileSync(join(home, '.claude.json'), JSON.stringify({
    projects: { [fixture]: { hasTrustDialogAccepted: true }, [corp]: { hasTrustDialogAccepted: true } },
  }));

  const plainJson = run('doctor', '--json');
  const plain = JSON.parse(plainJson);
  for (const exposed of [fixture, orbitDir, corp, untrustedDir]) {
    assert.ok(plainJson.includes(exposed), `default doctor --json includes ${exposed}`);
  }
  const redactedJson = run('doctor', '--json', '--redact');
  const redacted = JSON.parse(redactedJson);
  assert.equal(redacted.ok, plain.ok);
  assert.deepEqual(redacted.checks.map(c => [c.name, c.level]), plain.checks.map(c => [c.name, c.level]));
  for (const secret of [fixture, home, orbitDir, corp, untrustedDir]) {
    assert.ok(!redactedJson.includes(secret), `redacted JSON must omit ${secret}`);
  }
  const byName = name => redacted.checks.find(c => c.name === name);
  assert.equal(byName('Codex').detail, 'Codex fixture (<starling-root>/runtime/bin/codex)');
  assert.equal(byName('trust starling').detail, '<starling-root>');
  assert.equal(byName('trust orbit').detail, '<swarm:orbit> (via <parent-trust>)');
  assert.match(byName('trust untrusted').detail, /^<swarm:untrusted>: not trusted;/);

  const redactedText = run('doctor', '--redact');
  assert.match(redactedText, /^Starling doctor \(<starling-root>\)\n/);
  for (const secret of [fixture, home, orbitDir, corp, untrustedDir]) {
    assert.ok(!redactedText.includes(secret), `redacted text must omit ${secret}`);
  }

  // Also when invoked from outside the checkout (where runnableText turns ./starling into <ROOT>/starling).
  const runOutside = (...args) => execFileSync(process.execPath, [join(fixture, 'starling'), ...args], {
    cwd: workspace, encoding: 'utf-8', env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: home, STARLING_PORT: '1' }, stdio: 'pipe',
  });
  const outsideJson = runOutside('doctor', '--json', '--redact');
  const outsideParsed = JSON.parse(outsideJson);
  assert.deepEqual(outsideParsed.checks.map(c => [c.name, c.level]), plain.checks.map(c => [c.name, c.level]));
  for (const secret of [fixture, home, orbitDir, corp, untrustedDir]) {
    assert.ok(!outsideJson.includes(secret), `outside --json --redact must omit ${secret}`);
  }
  const outsideText = runOutside('doctor', '--redact');
  assert.match(outsideText, /^Starling doctor \(<starling-root>\)\n/);
  for (const secret of [fixture, home, orbitDir, corp, untrustedDir]) {
    assert.ok(!outsideText.includes(secret), `outside --redact text must omit ${secret}`);
  }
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

test('goal preserves indented headings, fenced examples, CRLF bytes, single Goal section, and rejects concurrent edits', async t => {
  const fixture = realpathSync(mkdtempSync(join(tmpdir(), 'starling-goal-')));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  mkdirSync(join(fixture, 'adapter'), { recursive: true });
  mkdirSync(join(fixture, 'bridge'), { recursive: true });
  for (const rel of [
    'starling',
    'adapter/room-brief.mjs',
    'adapter/project-hcom.mjs',
    'bridge/hcom-fast.mjs',
    'bridge/multi-swarm.mjs',
    'bridge/agy-ls.mjs',
    'bridge/runnable.mjs',
  ]) {
    copyFileSync(join(root, rel), join(fixture, rel));
  }
  const env = { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: join(fixture, 'home'), STARLING_PORT: '1' };
  mkdirSync(env.HOME, { recursive: true });
  const roomPath = join(fixture, 'PROJECT_ROOM.md');
  const { parseProjectRoom } = await import('../adapter/room-brief.mjs');
  const runGoal = (...args) => exec(process.execPath, ['starling', 'goal', ...args], { cwd: fixture, env, timeout: 8000 });
  const countRealGoalHeadings = md => {
    let fence = null;
    let count = 0;
    for (const line of md.split(/\r\n?|\n/)) {
      const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (fence) {
        if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()) fence = null;
        continue;
      }
      if (m) { fence = m[1]; continue; }
      const h = /^ {0,3}(#{1,2})[ \t]+(.+?)\s*$/.exec(line);
      if (h && h[1] === '##' && h[2].replace(/\s+#+$/, '').trim().toLowerCase() === 'goal') count++;
    }
    return count;
  };

  // 1. Indented headings (0-3 spaces) must end ## Goal without erasing Work or Notes.
  const indented = '## Goal\nold\n  ## Work\nKEEP\n  ## Notes\nALSO KEEP\n';
  writeFileSync(roomPath, indented);
  await runGoal('--', 'new');
  const afterIndented = readFileSync(roomPath, 'utf8');
  assert.equal(parseProjectRoom(afterIndented).goal, 'new');
  assert.equal(countRealGoalHeadings(afterIndented), 1);
  assert.ok(afterIndented.endsWith('  ## Work\nKEEP\n  ## Notes\nALSO KEEP\n'), `indented sections altered: ${JSON.stringify(afterIndented)}`);

  // 2. Fenced ## Goal followed by closing-hash ## Goal ## and CRLF non-goal bytes stay intact.
  const fencePrefix = '```md\r\n## Goal\r\nfake\r\n```\r\n';
  const crlfSuffix = '  ## Work\r\n| task | owner | state | artifact |\r\n| --- | --- | --- | --- |\r\n| KEEP | @tern | active | |\r\n  ## Notes\r\nALSO KEEP\r\n';
  writeFileSync(roomPath, `${fencePrefix}## Goal ##\r\nold\r\n${crlfSuffix}`);
  await runGoal('--', 'new');
  const afterCrlf = readFileSync(roomPath, 'utf8');
  assert.ok(afterCrlf.startsWith(fencePrefix), `fenced prefix altered: ${JSON.stringify(afterCrlf)}`);
  assert.ok(afterCrlf.endsWith(crlfSuffix), `CRLF non-goal bytes altered: ${JSON.stringify(afterCrlf)}`);
  assert.equal(parseProjectRoom(afterCrlf).goal, 'new');
  assert.equal(countRealGoalHeadings(afterCrlf), 1);

  // 3. Duplicate real Goal sections collapse to a single Goal while preserving Work and Notes.
  const dup = '## Goal\nold1\n  ## Work\nKEEP\n## Goal ##\nold2\n  ## Notes\nALSO KEEP\n';
  writeFileSync(roomPath, dup);
  await runGoal('--', 'new');
  const afterDup = readFileSync(roomPath, 'utf8');
  assert.equal(parseProjectRoom(afterDup).goal, 'new');
  assert.equal(countRealGoalHeadings(afterDup), 1);
  assert.ok(afterDup.includes('  ## Work\nKEEP\n'));
  assert.ok(afterDup.endsWith('  ## Notes\nALSO KEEP\n'));

  // 4. Reject heading injection inside newGoal without mutating the room file.
  await assert.rejects(runGoal('--', 'bad\n## Work\ninjected'), err => /headings|fenced/i.test(err.stderr));
  assert.equal(readFileSync(roomPath, 'utf8'), afterDup);

  // 5. Concurrent write between read and atomic rename refuses overwrite and keeps the new row.
  const preload = join(fixture, 'race-preload.mjs');
  writeFileSync(preload, `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const orig = fs.readFileSync;
    let raced = false;
    fs.readFileSync = function (p, ...rest) {
      const out = orig.call(this, p, ...rest);
      if (!raced && String(p).endsWith('PROJECT_ROOM.md')) {
        raced = true;
        fs.appendFileSync(p, '| CONCURRENT | @owl | active | |\\n');
      }
      return out;
    };
    syncBuiltinESMExports();
  `);
  await assert.rejects(
    exec(process.execPath, ['--import', preload, 'starling', 'goal', '--', 'stale'], { cwd: fixture, env, timeout: 8000 }),
    err => /changed concurrently/i.test(err.stderr),
  );
  const afterRace = readFileSync(roomPath, 'utf8');
  assert.ok(afterRace.includes('| CONCURRENT | @owl | active | |'), 'concurrent writer row must survive');
  assert.equal(parseProjectRoom(afterRace).goal, 'new', 'stale goal must not replace committed goal');
  const leftovers = (await import('node:fs')).readdirSync(fixture).filter(f => f.includes('.tmp.'));
  assert.deepEqual(leftovers, [], 'atomic temp files must be cleaned up');
});

test('verify guards adapter/review-within-swarm.test.mjs independently of bridge/swarm-review.test.mjs', async t => {
  const fixture = realpathSync(mkdtempSync(join(tmpdir(), 'starling-verify-guard-')));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  for (const rel of [
    'starling',
    'bridge/hcom-fast.mjs',
    'bridge/model-catalog.mjs',
    'bridge/multi-swarm.mjs',
    'bridge/spawn-launch.mjs',
    'bridge/doctor.mjs',
    'bridge/agy-ls.mjs',
    'bridge/harness-capacity.mjs',
    'bridge/runnable.mjs',
  ]) {
    mkdirSync(join(fixture, dirname(rel)), { recursive: true });
    copyFileSync(join(root, rel), join(fixture, rel));
  }
  mkdirSync(join(fixture, 'adapter'), { recursive: true });
  writeFileSync(join(fixture, 'adapter/review-within-swarm.test.mjs'), "console.log('REVIEW_WITHIN_SWARM_RAN');\n");
  // Deliberately omit bridge/swarm-review.test.mjs.
  const env = { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: join(fixture, 'home'), STARLING_PORT: '1' };
  const { stdout } = await exec(process.execPath, ['starling', 'verify', '--json'], { cwd: fixture, env, timeout: 60000 })
    .catch(err => err);
  const report = JSON.parse(stdout);
  const adapterSuite = report.suites.find(s => s.name === 'adapter/review-within-swarm.test.mjs');
  assert.ok(adapterSuite, 'adapter/review-within-swarm.test.mjs must run even when bridge/swarm-review.test.mjs is absent');
  assert.equal(adapterSuite.ok, true);
  assert.equal(report.suites.find(s => s.name === 'bridge/swarm-review.test.mjs'), undefined);
});

test('reserved hcom global selector "all" is blocked for single-bird names, stop, kill, and cleanup', async t => {
  const { assertSafeHcomTarget, execHcomFastSync, hcomEnvCall, isReservedBirdName, spawnHcomFast } = await import('../bridge/hcom-fast.mjs');
  for (const bad of ['all', 'All', 'ALL', '@all', '  @All  ']) {
    assert.equal(isReservedBirdName(bad), true, bad);
  }
  for (const ok of ['allen', 'all_1', 'tern', 'allbird', '']) {
    assert.equal(isReservedBirdName(ok), false, ok);
  }
  for (const argv of [
    ['stop', 'all'],
    ['stop', 'All'],
    ['stop', '@all'],
    ['stop', '--go', 'all'],
    ['kill', 'all', '--json'],
    ['kill', '--json', '@ALL'],
    ['kill', '--go', '--', 'all'],
    ['1', 'claude', '--instance-name', 'all'],
    ['1', 'claude', '--instance-name=All'],
  ]) {
    assert.throws(() => assertSafeHcomTarget(argv), err => err.code === 'RESERVED_GLOBAL_SELECTOR' && err.status === 2, argv.join(' '));
  }
  assert.doesNotThrow(() => assertSafeHcomTarget(['kill', 'all', '--json'], { allowBulk: true }));
  assert.doesNotThrow(() => assertSafeHcomTarget(['stop', '--as', 'all', 'tern']));
  assert.doesNotThrow(() => assertSafeHcomTarget(['send', '@tern', '--', 'stop all']));
  assert.doesNotThrow(() => assertSafeHcomTarget(['1', 'claude', '--', '--instance-name', 'all']));
  assert.doesNotThrow(() => assertSafeHcomTarget(['reset', 'all']));
  assert.doesNotThrow(() => assertSafeHcomTarget(['stop', 'allen']));

  assert.throws(() => hcomEnvCall(['hcom', 'kill', 'all', '--json']), err => err.code === 'RESERVED_GLOBAL_SELECTOR');
  const [, , bulkOpts] = hcomEnvCall(['hcom', 'kill', 'all', '--json'], { allowBulk: true });
  assert.equal('allowBulk' in bulkOpts, false, 'allowBulk must be stripped before execFile');
  assert.throws(() => execHcomFastSync(['stop', 'all']), err => err.code === 'RESERVED_GLOBAL_SELECTOR');
  assert.throws(() => spawnHcomFast(['kill', 'all']), err => err.code === 'RESERVED_GLOBAL_SELECTOR');

  // CLI subprocess checks with a recording hcom stub.
  const fixture = realpathSync(mkdtempSync(join(tmpdir(), 'starling-selector-all-')));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  copyFileSync(join(root, 'starling'), join(fixture, 'starling'));
  cpSync(join(root, 'bridge'), join(fixture, 'bridge'), { recursive: true });
  cpSync(join(root, 'adapter'), join(fixture, 'adapter'), { recursive: true });
  const runtime = join(fixture, 'runtime');
  mkdirSync(join(runtime, 'bin'), { recursive: true });
  mkdirSync(join(runtime, 'hcom-state'), { recursive: true });
  const callLog = join(fixture, 'hcom-calls.log');
  writeFileSync(join(runtime, 'swarms.json'), JSON.stringify({
    defaultSwarmId: 'starling',
    swarms: { swarm1: { id: 'swarm1', directory: fixture } },
  }));
  writeFileSync(join(runtime, 'bin/codex'), '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "codex"; else echo "Logged in"; fi\n', { mode: 0o755 });
  const hcomBin = join(runtime, 'bin/hcom');
  writeFileSync(hcomBin, `#!/bin/sh
echo "$@" >> ${JSON.stringify(callLog)}
if [ "$1" = "list" ]; then
  echo '[{"name":"all","base_name":"tern","status":"listening"},{"name":"sibling","base_name":"sibling","status":"listening"}]'
  exit 0
fi
if [ "$1" = "1" ]; then
  echo '{"names":["all","tern"],"readiness":{"status":"blocked","blocked":1,"blockers":["Do you trust the files in this folder?"]}}'
  exit 1
fi
exit 0
`, { mode: 0o755 });
  writeFileSync(join(runtime, 'hcom-env.sh'), `#!/bin/sh\nshift\nexec ${JSON.stringify(hcomBin)} "$@"\n`, { mode: 0o755 });
  const env = { PATH: `${join(runtime, 'bin')}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: join(fixture, 'home'), STARLING_PORT: '1' };
  mkdirSync(env.HOME, { recursive: true });
  const readCalls = () => (existsSync(callLog) ? readFileSync(callLog, 'utf8').trim().split('\n').filter(Boolean) : []);
  const cli = (...args) => exec(process.execPath, ['starling', ...args], { cwd: fixture, env, timeout: 8000 });

  for (const args of [
    ['stop', 'all'],
    ['stop', 'All'],
    ['stop', '@all'],
    ['stop', '@all', '--dry-run'],
    ['stop', 'swarm1-all', '--swarm', 'swarm1'],
    ['spawn', 'codex', '--name', 'all'],
    ['spawn', 'codex', '--name', 'All'],
    ['spawn', 'codex', '--name', '@all'],
    ['spawn', 'codex', '--swarm', 'swarm1', '--name', 'swarm1-all'],
  ]) {
    await assert.rejects(cli(...args), err => /reserved by hcom/i.test(err.stderr), args.join(' '));
  }
  assert.deepEqual(readCalls(), [], 'rejected global selector commands must not invoke hcom');

  // Even if an old roster row literally carries name "all", stop @tern must refuse to pass "all" to hcom stop.
  await assert.rejects(cli('stop', '@tern'), err => {
    assert.equal(err.code, 1);
    const receipt = JSON.parse(err.stdout);
    assert.match(receipt.hcom[0].error, /reserved hcom global selector/i);
    return true;
  });
  assert.equal(readCalls().some(line => /^stop\s+all\b/i.test(line)), false, 'hcom stop all must never be invoked');

  // Blocked-launch trust-prompt cleanup must skip "all" while still killing its real sibling "tern".
  await assert.rejects(cli('spawn', 'codex', '--no-wait'), err => /trust|blocked/i.test(err.stderr));
  const afterSpawn = readCalls();
  assert.equal(afterSpawn.some(line => /^kill\s+all\b/i.test(line)), false, 'trust-prompt cleanup must never kill all');
  assert.equal(afterSpawn.some(line => /^kill\s+tern\b/.test(line)), true, 'trust-prompt cleanup should still kill tern');
});
