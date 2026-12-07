import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const source = process.env.STARLING_STALL_TEST_SOURCE || fileURLToPath(new URL('..', import.meta.url));
const { DatabaseSync } = process.getBuiltinModule('node:sqlite');

test('a restart and delayed HCOM status rows cannot turn a wake into cascading help', async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'starling-stall-wake-')));
  const runtime = join(root, 'runtime');
  const home = join(root, 'home');
  const rosterFile = join(runtime, 'fixture-roster.json');
  mkdirSync(home);
  mkdirSync(join(runtime, 'hcom-state'), { recursive: true });
  mkdirSync(join(runtime, 'bin'));
  for (const part of ['adapter', 'bridge', 'ui']) cpSync(join(source, part), join(root, part), { recursive: true });
  writeFileSync(join(root, 'PROJECT_ROOM.md'), '# Fixture\n\n## Goal\n\nTrack wake-ups without stale alerts.\n');
  writeFileSync(join(runtime, 'bin', 'hcom'), `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === 'list') console.log(require('node:fs').readFileSync(${JSON.stringify(rosterFile)}, 'utf8'));
else if (args[0] === 'events' && args.includes('--follow')) setInterval(() => {}, 1000);
else if (args[0] === 'send') console.log('{"ok":true,"event_id":14900}');
`, { mode: 0o755 });
  const db = new DatabaseSync(join(runtime, 'hcom-state', 'hcom.db'));
  db.exec('PRAGMA journal_mode = WAL; CREATE TABLE events (id INTEGER PRIMARY KEY, timestamp TEXT, type TEXT, instance TEXT, data TEXT)');
  const put = db.prepare('INSERT INTO events VALUES (?, ?, ?, ?, ?)');
  let bridge;
  const stop = async () => {
    if (!bridge || bridge.exitCode !== null || bridge.signalCode !== null) return;
    const exit = once(bridge, 'exit');
    bridge.kill('SIGTERM');
    await exit;
  };
  t.after(async () => { await stop(); db.close(); rmSync(root, { recursive: true, force: true }); });
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = String(socket.address().port);
  await new Promise(resolve => socket.close(resolve));
  const env = { HOME: home, PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, STARLING_PORT: port, GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args], {
    cwd: root, env, encoding: 'utf8', stdio: 'pipe',
  }).trim();
  git('init', '-q');
  git('commit', '--allow-empty', '-qm', 'bridge startup revision');
  const revision = git('rev-parse', 'HEAD');

  async function start() {
    bridge = spawn(process.execPath, ['bridge/live-starling-server.mjs'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let errors = '';
    bridge.stderr.on('data', data => { errors += data; });
    const lines = createInterface({ input: bridge.stdout });
    const timer = setTimeout(() => bridge.kill('SIGTERM'), 8000);
    try {
      for await (const line of lines) if (line.includes('"listening":')) return;
    } finally {
      clearTimeout(timer);
      lines.close();
      bridge.stdout.resume();
    }
    throw new Error(`Bridge failed to start: ${errors}`);
  }
  const get = async path => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(6000) });
    assert.equal(response.status, 200);
    return response.json();
  };
  const snapshot = () => get('/api/snapshot?refresh=1');
  const roster = ['pica', 'kite', 'rook'].map((name, index) => ({
    name, base_name: name, tool: index ? 'codex' : 'claude', directory: root, status: 'listening',
    created_at: Math.floor((Date.now() - 3600000) / 1000), status_age_seconds: 737, session_id: `session-${name}`,
  }));
  const writeRoster = () => writeFileSync(rosterFile, JSON.stringify(roster));
  const wake = Date.now();
  // HCOM #14749 -> #14774 was Listening at 01:01:22 and active by delivery at 01:13:39.
  // Shift both timestamps together so the test never depends on today's wall clock.
  const listeningAt = new Date(wake - 737000).toISOString();
  for (const [index, row] of roster.entries()) {
    put.run(14749 + index, listeningAt, 'status', row.name, JSON.stringify({ status: 'listening' }));
  }
  writeRoster();
  await start();
  assert.deepEqual((await snapshot()).stage.stalls, []);
  await stop();
  await start();

  for (const [index, row] of roster.entries()) {
    Object.assign(row, { status: 'active', status_age_seconds: 0, status_context: index ? 'deliver:starling-work' : 'deliver:claudelead' });
    writeRoster();
    // The roster sees the delivery before its corresponding status row reaches either journal reader.
    const duringRace = await snapshot();
    const current = duringRace.stage.agents.find(agent => agent.sessionId === row.session_id);
    assert.equal(current.state, 'active');
    assert.deepEqual(duringRace.stage.stalls, [], `${row.name} has just woken`);
    assert.deepEqual(duringRace.stage.work.requests, [], 'a wake must not enqueue another help delivery');
    put.run(14774 + index, new Date(wake).toISOString(), 'status', row.name,
      JSON.stringify({ status: 'active', context: row.status_context }));
  }
  assert.deepEqual((await snapshot()).stage.work.requests, [], 'the persisted wakes still open zero cards');

  assert.equal((await get('/api/health')).revision, revision);
  git('commit', '--allow-empty', '-qm', 'checkout changed after bridge start');
  assert.equal((await get('/api/health')).revision, revision, 'health reports the revision from startup');

  roster.push({ ...roster[1], name: 'moth', base_name: 'moth', session_id: 'session-moth',
    status_context: 'tool:Bash', status_age_seconds: 780 });
  writeRoster();
  // Thirteen minutes inside one shell command: past the twelve minutes such a call gets (validation/declared-wait.test.mjs).
  const genuine = new Date(Date.now() - 780000).toISOString();
  put.run(14800, genuine, 'status', 'moth', JSON.stringify({ status: 'active', context: 'tool:Bash' }));
  await stop();
  await start();
  const counterfactual = await snapshot();
  assert.deepEqual(counterfactual.stage.stalls.map(s => [s.name, s.reason]), [['moth', 'silent']]);
  assert.deepEqual(counterfactual.stage.work.requests.map(row => [row.requestedBy, row.type]), [['moth', 'help']]);
});
