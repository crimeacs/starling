// The stuck-bird check and a bird that is inside one long call.
// Shape of the live cases. (1) A bird ran a long fetch in the background and waited for it inside listens of 595
// and 598 seconds. (2) Two birds ran their test suites in one foreground command, which Claude Code ends at ten
// minutes. A call is one status event, when it begins. The next event came 2 to 8 seconds past the ten-minute
// limit, five times, and each time a help card was opened on a healthy bird.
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
const LISTEN = (name, seconds = 598) => `hcom listen ${seconds} --name ${name} 2>&1 | tail -2 | cut -c1-300; tail -1 fetch.log`;
const FETCH = 'python3 -B fetch.py --stage candles';
const MENTION = 'hcom send @lead --intent inform -- "the fetch runs; hcom listen 1500 is how I wait; then the tape"';
const SUITES = 'for f in validation/a.test.mjs validation/b.test.mjs; do node --test "$f" | tail -3; done';

/**
 * The real bridge on a temp root with these birds. Each bird: Listening 40 minutes ago, at work since 30 minutes
 * ago, then its latest call, `age` seconds old. `later`: that many events of other kinds follow in the journal.
 */
async function fixture(t, birds, { later = 0 } = {}) {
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
// As hcom does: a row's status age is counted when the list is asked for, so the status keeps its time.
if (args[0] === 'list') console.log(JSON.stringify(JSON.parse(require('node:fs').readFileSync(${JSON.stringify(rosterFile)}, 'utf8'))
  .map(({ status_at, ...row }) => ({ ...row, status_age_seconds: Math.floor((Date.now() - status_at) / 1000) }))));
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

  const now = Date.now();
  const iso = seconds => new Date(now - seconds * 1000).toISOString();
  let id = 100;
  const status = (name, seconds, data) => put.run(id++, iso(seconds), 'status', name, JSON.stringify(data));
  for (const bird of birds) {
    status(bird.name, 2400, { status: 'listening' });
    status(bird.name, 1800, { status: 'active', context: 'tool:Bash', detail: FETCH });
    if (bird.stored !== null) status(bird.name, bird.age, { status: 'active', context: bird.context || 'tool:Bash', ...(bird.stored ? { detail: bird.stored } : {}) });
    // As in the live case: a peer's message was delivered to the bird half a minute ago. That is not a step of the bird's.
    status(bird.name, 30, { status: 'active', context: 'deliver:lead' });
  }
  // A journal as large as a live one: the bridge's window keeps 2000 events and drops status events first.
  for (let n = 0; n < later; n++) put.run(id++, iso(20), 'life', 'elsewhere', JSON.stringify({ action: 'ready' }));
  writeFileSync(rosterFile, JSON.stringify(birds.map(bird => ({
    name: bird.name, base_name: bird.name, tool: 'claude', directory: root, status: 'active', status_context: bird.rosterContext || bird.context || 'tool:Bash', status_detail: bird.live,
    created_at: Math.floor((now - 3600000) / 1000), status_at: now - (bird.rosterAge ?? bird.age) * 1000, session_id: `session-${bird.name}`,
  }))));

  bridge = spawn(process.execPath, ['bridge/live-starling-server.mjs'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
    env: { HOME: join(root, 'home'), PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, STARLING_PORT: port, GIT_CONFIG_NOSYSTEM: '1' } });
  let errors = '';
  bridge.stderr.on('data', data => { errors += data; });
  const lines = createInterface({ input: bridge.stdout });
  const timer = setTimeout(() => bridge.kill('SIGTERM'), 20000);
  let up = false;
  for await (const line of lines) if (line.includes('"listening":')) { up = true; break; }
  clearTimeout(timer);
  lines.close();
  bridge.stdout.resume();
  assert.ok(up, `the bridge starts: ${errors}`);

  const snapshot = async () => {
    const response = await fetch(`http://127.0.0.1:${port}/api/snapshot?refresh=1`, { signal: AbortSignal.timeout(6000) });
    assert.equal(response.status, 200);
    return response.json();
  };
  return { snapshot, frame: async () => (await snapshot()).stage, lastId: id - 1, statusEvents: id - 100 - later };
}

test('a bird inside a listen or one shell command is not stuck at ten minutes; one that hangs past its wait, or makes no call at all, is', async t => {
  const { frame } = await fixture(t, [
    // Live case 1: the second listen of 598 seconds began 10m02s ago.
    { name: 'pica', age: 602, stored: LISTEN('pica'), live: LISTEN('pica') },
    // Live case 2: one foreground command (a loop of suites) began 10m02s ago.
    { name: 'kite', age: 602, stored: SUITES, live: SUITES },
    // A listen of 15 minutes, 13m20s in: past the twelve minutes any shell command gets, inside its stated wait.
    { name: 'neon', age: 800, stored: LISTEN('neon', 900), live: LISTEN('neon', 900) },
    // The same, and the roster already shows the listen while the status events are one call behind.
    { name: 'rook', age: 800, stored: null, live: LISTEN('rook', 900) },
    // The same, and the roster gives no command text; the status event has it.
    { name: 'wren', age: 800, stored: LISTEN('wren', 900), live: '' },
    // Counterfactual: one shell command that names no wait, 13m20s old. The harness would have ended it at ten minutes.
    { name: 'jade', age: 800, stored: SUITES, live: SUITES },
    // Counterfactual: the listen of 598 seconds should have ended 132 seconds ago and nothing followed.
    { name: 'opal', age: 730, stored: LISTEN('opal'), live: LISTEN('opal') },
    // Counterfactual: the bird took a prompt 10m02s ago and has made no call since.
    { name: 'moth', age: 602, stored: '', live: '', context: 'prompt' },
    // Counterfactual (ibis #42499): the command only mentions a wait, in a message. 12m05s old, and nothing followed.
    { name: 'tern', age: 725, stored: MENTION, live: MENTION },
    // Counterfactual: the roster row shows a message delivered half a minute ago; the bird's own last call is 13m10s old.
    { name: 'lynx', age: 790, stored: SUITES, live: '', rosterContext: 'deliver:lead', rosterAge: 30 },
  ]);
  const check = (stage, when) => {
    assert.equal(stage.agents.filter(agent => agent.state === 'active').length, 10, 'all ten birds show Working');
    assert.deepEqual(stage.stalls.map(stall => [stall.name, stall.reason]),
      [['jade', 'silent'], ['lynx', 'silent'], ['opal', 'silent'], ['tern', 'silent'], ['moth', 'silent']],
      `${when}: the five birds inside their call are not stalls; the over-long command, the delivery, the hang, the mention and the bird that makes no call are, oldest first`);
  };
  const first = await frame();
  check(first, 'first frame');
  assert.deepEqual(first.work.requests.map(row => [row.requestedBy, row.type]).sort(),
    [['jade', 'help'], ['lynx', 'help'], ['moth', 'help'], ['opal', 'help'], ['tern', 'help']], 'a help card for each real stall and none for a bird that waits');
  // The first frame is built before the status database is read; later frames read it too. The same holds then.
  await new Promise(resolve => setTimeout(resolve, 1500));
  check(await frame(), 'with the status database');
});

// The live case of 2026-12-07 (ibis #44142). A bird ran its suites in one command; 603 seconds in, a message was
// delivered to it; seven seconds later it had a help card. The bridge's window of the journal drops status events
// first and held none of them, the roster row showed the delivery, and the status database was read for a time only.
test('at a live journal\'s size the status database alone says what a bird\'s last step was, and a delivery during the command changes nothing', async t => {
  const { snapshot, frame, lastId, statusEvents } = await fixture(t, [
    // One foreground command began 10m40s ago; a message was delivered half a minute ago.
    { name: 'fawn', age: 640, stored: SUITES, live: '', rosterContext: 'deliver:lead', rosterAge: 30 },
    // A listen of 15 minutes, 13m20s in; the roster row gives no command text.
    { name: 'ibex', age: 800, stored: LISTEN('ibex', 900), live: '' },
    // Counterfactual: the same command as fawn's, 13m10s old. Past the twelve minutes.
    { name: 'hart', age: 790, stored: SUITES, live: '', rosterContext: 'deliver:lead', rosterAge: 30 },
    // Counterfactual: the command only mentions a wait. 12m05s old.
    { name: 'orca', age: 725, stored: MENTION, live: '', rosterContext: 'deliver:lead', rosterAge: 30 },
    // Counterfactual: the bird took a prompt 10m02s ago and has made no call since.
    { name: 'newt', age: 602, stored: '', live: '', context: 'prompt' },
  ], { later: 2000 });
  // Until the bridge has read the whole journal: 2000 later events push every status event out of its window.
  let seen = null;
  for (let tries = 0; tries < 30 && !(seen?.cursor >= lastId); tries++) seen = await snapshot();
  assert.equal(seen.cursor, lastId, 'the bridge has read the whole journal');
  assert.equal(seen.evicted, statusEvents, 'and its window holds none of the status events');
  await new Promise(resolve => setTimeout(resolve, 1500));
  const stage = await frame();
  if (process.env.DEBUG_STALLS) console.log(JSON.stringify(stage.stalls.map(stall => [stall.name, stall.reason, stall.detail || stall.text])));
  assert.equal(stage.agents.filter(agent => agent.state === 'active').length, 5, 'all five birds show Working');
  assert.deepEqual(stage.stalls.map(stall => [stall.name, stall.reason]), [['hart', 'silent'], ['orca', 'silent'], ['newt', 'silent']],
    'the bird inside its command and the bird inside its listen are not stalls; the over-long command, the mention and the bird that makes no call are');
});
