import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { fixtureOf, root, row } from './harness-fixture.mjs';

const exec = promisify(execFile);

test('up sizes the real launch from ready work, eligible workers, and available harnesses', async t => {
  const { fixture, env, calls, capacity, roster, claudeLogin } = fixtureOf(t);
  for (const path of ['adapter', 'bridge', 'ui']) cpSync(join(root, path), join(fixture, path), { recursive: true });
  const work = { requests: [], utilization: { active: 0, available: 0, blocked: 0 } };
  const stage = { work, lifecycle: { state: 'running' } };
  const snapshot = { stage, swarms: [{ id: 'reports', stage }], lead: { provider: 'CLI' } };
  const server = createServer((req, res) => {
    res.setHeader('connection', 'close');
    res.end(JSON.stringify(req.url === '/api/health' ? { ok: true, root: fixture } : snapshot));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const up = (...flags) => exec(process.execPath, ['starling', 'up', '--swarm', 'reports', '--dir', fixture,
    '--lead', '@chief', '--antigravity', '0', ...flags], { cwd: fixture,
    env: { ...env, PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, STARLING_PORT: String(server.address().port) } });
  const launches = () => calls().filter(args => Number(args[1]) > 0)
    .map(args => [args[2], Number(args[1]), args[args.indexOf('--tag') + 1]]);
  const bird = (handle, tool = 'codex', state = 'listening') => row(handle, tool, state, 'reports');
  const existing = [bird('chief'), bird('claudia', 'claude'), bird('kestrel'), bird('lark', 'codex', 'launching'),
    bird('blocked', 'claude', 'blocked'), { ...bird('child'), parent_name: 'kestrel' },
    { ...bird('foreign'), tag: 'other', directory: fixture }, { ...bird('otherhost'), remote: true }];
  roster(existing);
  const initial = await up('--goal', 'Produce 7 independent reports.');
  assert.match(initial.stdout, /7 workers.*7 parallel slices/);
  assert.deepEqual(launches(), [['claude', 3, 'reports'], ['codex', 1, 'reports']]);
  roster([...existing, bird('ash', 'claude'), bird('elm', 'claude'), bird('fir', 'claude'), bird('pine')]);
  await up('--ready', '7');
  assert.equal(launches().length, 2, 'the same target reuses the running flock');

  capacity({ codex: { harness: 'codex', state: 'exhausted', resetsAt: new Date(Date.now() + 3600000).toISOString() } });
  await up('--ready', '8');
  assert.deepEqual(launches().at(-1), ['claude', 4, 'reports'], 'the healthy harness covers all eight slots');
  const reset = new Date(Date.now() + 3600000).toISOString();
  capacity({ [`claude:${claudeLogin}`]: { harness: 'claude', account: claudeLogin, state: 'exhausted', resetsAt: reset } });
  roster([bird('chief')]);
  await up('--ready', '17');
  assert.deepEqual(launches().slice(-2), [['codex', 10, 'reports'], ['codex', 7, 'reports']]);
  roster([bird('chief'), ...Array.from({ length: 17 }, (_, i) => bird(`peer${i}`))]);
  const afterBatches = launches().length;
  await up('--ready', '17');
  assert.equal(launches().length, afterBatches, 'completed batches count toward a repeated request');
  capacity({});
  roster([bird('chief')]);
  work.requests = Array.from({ length: 5 }, (_, i) => ({ id: String(i), type: 'backlog', state: 'open' }));
  const queued = await up('--ready', 'queue');
  assert.match(queued.stdout, /5 workers.*live work queue/);
  assert.deepEqual(launches().slice(-2), [['claude', 3, 'reports'], ['codex', 2, 'reports']]);
  const afterQueue = launches().length;
  work.requests = [];
  await up('--ready', 'queue');
  assert.equal(launches().length, afterQueue, 'an empty queue launches nothing');
  snapshot.snapshotStale = true;
  await assert.rejects(up('--ready', 'queue'), /current board/);
  snapshot.snapshotStale = false;
  stage.lifecycle.state = 'ended';
  await assert.rejects(up('--ready', 'queue'), /current board/);
  await assert.rejects(up('--ready', '2', '--codex', '0'), /Choose --ready or explicit/);
  await assert.rejects(up('--ready', '0'), /positive integer or queue/);
  await assert.rejects(up('--codex', '9007199254740992'), /non-negative integer/);
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const lock = new DatabaseSync(join(fixture, 'runtime', 'staffing-reports.sqlite'));
  try {
    lock.exec('BEGIN IMMEDIATE');
    await assert.rejects(up('--ready', '5'), /already staffing swarm/);
  } finally {
    lock.close();
  }
  writeFileSync(join(fixture, 'roster.json'), 'unreadable');
  await assert.rejects(up('--ready', '5'), /readable roster/);
  assert.equal(launches().length, afterQueue);
});

test('replanning from the project or a subdirectory keeps its registered swarm and staffing limit', async t => {
  const { fixture, env, roster, calls } = fixtureOf(t);
  for (const path of ['adapter', 'bridge', 'ui', 'templates']) cpSync(join(root, path), join(fixture, path), { recursive: true });
  const project = mkdtempSync(join(dirname(fixture), 'report-builder-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const subdir = join(project, 'src');
  mkdirSync(subdir);
  const swarm = 'reports-2';
  const registration = { id: swarm, directory: project, goal: 'Run at most two workers.', lead: { provider: 'Codex', handle: 'chief' } };
  const registryFile = join(fixture, 'runtime', 'swarms.json');
  const register = swarms => writeFileSync(registryFile, JSON.stringify({ swarms }));
  const registry = () => JSON.parse(readFileSync(registryFile, 'utf8')).swarms;
  register({ [swarm]: registration });
  roster([row('chief', 'codex', 'active', swarm)]);
  const stage = { lifecycle: { state: 'running' }, work: { utilization: { active: 0 },
    requests: Array.from({ length: 5 }, () => ({ type: 'backlog', state: 'open' })) } };
  const server = createServer((req, res) => {
    res.setHeader('connection', 'close');
    res.end(JSON.stringify(req.url === '/api/health' ? { ok: true, root: fixture } : { stage, swarms: [{ id: swarm, stage }] }));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const up = (cwd, ...flags) => exec(process.execPath, [join(fixture, 'starling'), 'up', '--antigravity', '0', ...flags],
    { cwd, env: { ...env, PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, STARLING_PORT: String(server.address().port) } });
  for (const [cwd, width] of [[project, 'queue'], [subdir, '8']]) {
    const { stdout } = await up(cwd, '--ready', width, '--task', 'Build eight independent reports.');
    assert.match(stdout, /Staffing reports-2: 2 workers/);
    assert.deepEqual(Object.keys(registry()), [swarm]);
    assert.equal(registry()[swarm].directory, project);
    assert.equal(registry()[swarm].lead.handle, 'chief');
  }
  assert.ok(calls().filter(args => Number(args[1]) > 0).every(args => args[args.indexOf('--tag') + 1] === swarm));
  register({ [swarm]: registration, another: { ...registration, id: 'another' } });
  await assert.rejects(up(subdir, '--ready', '2'), /2 swarms use.*--swarm/);

  register({});
  const fresh = await up(project, '--ready', '1');
  assert.match(fresh.stdout, /1 worker\b/);
  assert.equal(Object.values(registry())[0].directory, project, 'a fresh project can still start with a known width');
});
