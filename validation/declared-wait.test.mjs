// The stuck-bird check and a bird that waits as the brief tells it to (hcom listen N).
// Shape of a live case: a bird ran a long fetch in the background and waited for it inside listens of 595 and
// 598 seconds. A listen is one tool call, so it makes one status event, when it begins. The next event came 2 to
// 5 seconds past the ten-minute limit, three times, and each time a help card was opened on a healthy bird.
// The real bridge runs here in a temp root; hcom is a fake that serves a roster file and a status database.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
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
const LISTEN = name => `hcom listen 598 --name ${name} 2>&1 | tail -2 | cut -c1-300; tail -1 fetch.log`;
const FETCH = 'python3 -B fetch.py --stage candles';

test('a bird inside "hcom listen 598" is not stuck at ten minutes; one that hangs past its wait, or runs a command that names no wait, is', async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'starling-declared-wait-')));
  const runtime = join(root, 'runtime');
  const rosterFile = join(runtime, 'fixture-roster.json');
  mkdirSync(join(root, 'home'));
  mkdirSync(join(runtime, 'hcom-state'), { recursive: true });
  mkdirSync(join(runtime, 'bin'));
  for (const part of ['adapter', 'bridge', 'ui']) cpSync(join(source, part), join(root, part), { recursive: true });
  writeFileSync(join(root, 'PROJECT_ROOM.md'), '# Fixture\n\n## Goal\n\nFetch the candles.\n');
  writeFileSync(join(runtime, 'bin', 'hcom'), `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === 'list') console.log(require('node:fs').readFileSync(${JSON.stringify(rosterFile)}, 'utf8'));
else if (args[0] === 'events' && args.includes('--follow')) setInterval(() => {}, 1000);
else if (args[0] === 'send') console.log('{"ok":true,"event_id":7000}');
`, { mode: 0o755 });
  const db = new DatabaseSync(join(runtime, 'hcom-state', 'hcom.db'));
  db.exec('PRAGMA journal_mode = WAL; CREATE TABLE events (id INTEGER PRIMARY KEY, timestamp TEXT, type TEXT, instance TEXT, data TEXT)');
  const put = db.prepare('INSERT INTO events VALUES (?, ?, ?, ?, ?)');
  let bridge;
  t.after(async () => {
    if (bridge && bridge.exitCode === null && bridge.signalCode === null) { const exit = once(bridge, 'exit'); bridge.kill('SIGTERM'); await exit; }
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = String(socket.address().port);
  await new Promise(resolve => socket.close(resolve));

  // Each bird: Listening 40 minutes ago, at work since 30 minutes ago, then its latest call, `age` seconds old.
  const now = Date.now();
  const iso = seconds => new Date(now - seconds * 1000).toISOString();
  let id = 100;
  const birds = [
    // The live case: the second listen of 598 seconds began 10m02s ago.
    { name: 'neon', age: 602, stored: LISTEN('neon'), live: LISTEN('neon') },
    // The roster already shows the listen; the status events are one call behind.
    { name: 'rook', age: 602, stored: null, live: LISTEN('rook') },
    // The roster gives no command text; the status event has it.
    { name: 'wren', age: 602, stored: LISTEN('wren'), live: '' },
    // Counterfactual: the same age, a foreground command that names no wait.
    { name: 'jade', age: 602, stored: FETCH, live: FETCH },
    // Counterfactual: the listen should have ended 132 seconds ago and nothing followed.
    { name: 'opal', age: 730, stored: LISTEN('opal'), live: LISTEN('opal') },
  ];
  const status = (name, seconds, data) => put.run(id++, iso(seconds), 'status', name, JSON.stringify(data));
  for (const bird of birds) {
    status(bird.name, 2400, { status: 'listening' });
    status(bird.name, 1800, { status: 'active', context: 'tool:Bash', detail: FETCH });
    if (bird.stored) status(bird.name, bird.age, { status: 'active', context: 'tool:Bash', detail: bird.stored });
    // As in the live case: a peer's message was delivered to the bird half a minute ago. That is not a step of the bird's.
    status(bird.name, 30, { status: 'active', context: 'deliver:lead' });
  }
  writeFileSync(rosterFile, JSON.stringify(birds.map(bird => ({
    name: bird.name, base_name: bird.name, tool: 'claude', directory: root, status: 'active', status_context: 'tool:Bash', status_detail: bird.live,
    created_at: Math.floor((now - 3600000) / 1000), status_age_seconds: bird.age, session_id: `session-${bird.name}`,
  }))));

  bridge = spawn(process.execPath, ['bridge/live-starling-server.mjs'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
    env: { HOME: join(root, 'home'), PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, STARLING_PORT: port, GIT_CONFIG_NOSYSTEM: '1' } });
  let errors = '';
  bridge.stderr.on('data', data => { errors += data; });
  const lines = createInterface({ input: bridge.stdout });
  const timer = setTimeout(() => bridge.kill('SIGTERM'), 8000);
  let up = false;
  for await (const line of lines) if (line.includes('"listening":')) { up = true; break; }
  clearTimeout(timer);
  lines.close();
  bridge.stdout.resume();
  assert.ok(up, `the bridge starts: ${errors}`);

  const response = await fetch(`http://127.0.0.1:${port}/api/snapshot?refresh=1`, { signal: AbortSignal.timeout(6000) });
  assert.equal(response.status, 200);
  const { stage } = await response.json();
  assert.equal(stage.agents.filter(agent => agent.state === 'active').length, 5, 'all five birds show Working');
  assert.deepEqual(stage.stalls.map(stall => [stall.name, stall.reason]), [['opal', 'silent'], ['jade', 'silent']],
    'the three birds inside their listen are not stalls; the hang and the long command are, oldest first');
  assert.deepEqual(stage.work.requests.map(row => [row.requestedBy, row.type]).sort(), [['jade', 'help'], ['opal', 'help']],
    'a help card for each real stall and none for a bird that waits');
});
