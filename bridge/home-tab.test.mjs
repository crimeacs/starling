// Release, heron #40302 item 5: on a fresh clone the first tab of the board was Starling's own finished swarm
// ("Implement Agent Management Science…", 10/10), read from the room file that ships with Starling, and plain
// "starling board" opened that tab and not the swarm the newcomer had just started.
// Run: node --test bridge/home-tab.test.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { openingSwarm, untouchedHome } from './home-tab.mjs';

const message = id => ({ id, type: 'message', data: { from: 'kelp', text: 'x' } });
const status = id => ({ id, type: 'status', data: {} });

test('a home swarm nobody has worked in: no bird, no Antigravity peer, no message of its own', () => {
  assert.equal(untouchedHome({ id: 'starling', roster: [], sessions: {}, events: [] }), true);
  assert.equal(untouchedHome({ id: 'starling', roster: [], sessions: {}, events: [status(1)] }), true, 'a status row is not work');
  assert.equal(untouchedHome({ id: 'starling' }), true, 'a descriptor with nothing in it');
  assert.equal(untouchedHome({ id: 'starling', roster: [{ name: 'kelp' }], sessions: {}, events: [] }), false, 'a bird');
  assert.equal(untouchedHome({ id: 'starling', roster: [], sessions: { tern: { conversationId: 'c' } }, events: [] }), false, 'an Antigravity peer');
  assert.equal(untouchedHome({ id: 'starling', roster: [], sessions: {}, events: [status(1), message(2)] }), false, 'a message');
  assert.equal(untouchedHome(null), false, 'no home swarm at all is not an untouched one');
});

test('what a page or a command opens when no swarm is named', () => {
  const home = { id: 'starling', homeUntouched: true };
  const used = { id: 'starling' };
  const repo = { id: 'myapp' };
  const lib = { id: 'lib' };
  // A new install with the newcomer's swarm: that swarm, not the home tab.
  assert.equal(openingSwarm([home, repo, lib], 'starling'), 'myapp');
  // The home swarm has been worked in (the machine that builds Starling): the home swarm, as before.
  assert.equal(openingSwarm([used, repo, lib], 'starling'), 'starling');
  assert.equal(openingSwarm([used, repo, lib], 'starling', { hidden: ['starling'], order: ['lib'] }), 'lib');
  assert.equal(openingSwarm([used], 'starling', { hidden: ['starling'] }), null);
  // Nothing but the home swarm: it is all there is.
  assert.equal(openingSwarm([home], 'starling'), 'starling');
  // The rider closed the other tabs: a closed tab is not opened in its place.
  assert.equal(openingSwarm([home, repo, lib], 'starling', { hidden: ['myapp'] }), 'lib');
  assert.equal(openingSwarm([home, repo], 'starling', { hidden: ['myapp'] }), 'starling');
  // Rider-ordered tabs: the first running tab in the rider's order opens, even if the home tab was listed first.
  assert.equal(openingSwarm([home, repo, lib], 'starling', { order: ['lib', 'myapp'] }), 'lib');
  assert.equal(openingSwarm([home, repo, lib], 'starling', { order: ['starling', 'lib', 'myapp'] }), 'lib');
  // A swarm that has ended is passed over for one that runs; with only ended ones, the first of them.
  assert.equal(openingSwarm([home, { ...repo, ended: { endedAt: 'x' } }, lib], 'starling'), 'lib');
  assert.equal(openingSwarm([home, { ...repo, stage: { lifecycle: { state: 'ended' } } }, lib], 'starling'), 'lib');
  assert.equal(openingSwarm([home, { ...repo, ended: { endedAt: 'x' } }], 'starling'), 'myapp');
  // The flag on any other swarm means nothing; no default on record falls back to the first.
  assert.equal(openingSwarm([used, { ...repo, homeUntouched: true }], 'starling'), 'starling');
  assert.equal(openingSwarm([{ ...used, ended: { endedAt: 'x' } }, { ...repo, homeUntouched: true }, lib], 'starling'), 'starling', 'the home swarm is the default one, not the marked one');
  assert.equal(openingSwarm([repo, lib], 'missing'), 'myapp');
  assert.equal(openingSwarm([], 'starling'), 'starling');
});

// The bridge itself, on a temporary folder where everything it talks to is fake: a newcomer's machine after
// "starling up" in their own repo. The home swarm has the room file that ships with Starling and nothing else.
test('a real bridge: the newcomer\'s swarm is the tab that opens until somebody works in the home swarm', async t => {
  const source = fileURLToPath(new URL('..', import.meta.url));
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'starling-hometab-')));
  const runtime = join(root, 'runtime');
  const repo = join(root, 'home', 'code', 'myapp');
  const libRepo = join(root, 'home', 'code', 'lib');
  mkdirSync(join(runtime, 'bin'), { recursive: true });
  mkdirSync(repo, { recursive: true });
  mkdirSync(libRepo, { recursive: true });
  for (const part of ['adapter', 'bridge', 'git', 'ui']) cpSync(join(source, part), join(root, part), { recursive: true });
  writeFileSync(join(root, 'PROJECT_ROOM.md'), '# Project room\n\n## Goal\n\nBuild Starling.\n');
  writeFileSync(join(repo, 'PROJECT_ROOM.md'), '# Project room\n\n## Goal\n\nAdd a subtract function with a test.\n');
  writeFileSync(join(libRepo, 'PROJECT_ROOM.md'), '# Project room\n\n## Goal\n\nAdd a multiply helper.\n');
  writeFileSync(join(runtime, 'swarms.json'), JSON.stringify({
    swarms: {
      myapp: { id: 'myapp', directory: repo },
      lib: { id: 'lib', directory: libRepo },
    },
  }));
  const eventFile = join(runtime, 'fixture-events.jsonl');
  const rosterFile = join(runtime, 'fixture-roster.json');
  const at = ms => new Date(Date.now() - ms).toISOString();
  const bird = { name: 'myapp-kelp', base_name: 'kelp', tag: 'myapp', tool: 'claude', status: 'active', status_at: at(20000), session_id: 's1', directory: repo };
  const libBird = { name: 'lib-wren', base_name: 'wren', tag: 'lib', tool: 'claude', status: 'active', status_at: at(15000), session_id: 's3', directory: libRepo };
  writeFileSync(rosterFile, JSON.stringify([bird, libBird]));
  writeFileSync(eventFile, [
    JSON.stringify({ id: 1, ts: at(70000), type: 'message', instance: 'lib-wren',
      data: { from: 'lib-wren', sender_kind: 'instance', intent: 'inform', thread: 'multiply', text: 'CLAIM: multiply in mul.mjs', delivered_to: [] } }),
    JSON.stringify({ id: 2, ts: at(60000), type: 'message', instance: 'myapp-kelp',
      data: { from: 'myapp-kelp', sender_kind: 'instance', intent: 'inform', thread: 'subtract', text: 'CLAIM: subtract in add.mjs', delivered_to: [] } }),
  ].join('\n') + '\n');
  writeFileSync(join(runtime, 'bin/hcom'), `#!${process.execPath}
const fs = require('node:fs');
const [command, ...args] = process.argv.slice(2);
const owner = process.ppid;
const events = () => fs.readFileSync(${JSON.stringify(eventFile)}, 'utf8').split('\\n').filter(Boolean).map(line => JSON.parse(line));
if (command === 'list') console.log(fs.readFileSync(${JSON.stringify(rosterFile)}, 'utf8'));
else if (command === 'events') {
  let cursor = args.includes('--after-id') ? Number(args[args.indexOf('--after-id') + 1]) || 0 : 0;
  const publish = () => { for (const ev of events().filter(ev => ev.id > cursor)) { console.log(JSON.stringify(ev)); cursor = ev.id; } };
  publish();
  if (args.includes('--follow')) setInterval(() => { if (owner === 1 || process.ppid !== owner) process.exit(0); publish(); }, 40);
}
`, { mode: 0o755 });
  const reserve = createServer().listen(0, '127.0.0.1');
  await once(reserve, 'listening');
  const port = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  // HOME is inside the fixture: nothing of this machine's is read.
  const bridge = spawn(process.execPath, ['bridge/live-starling-server.mjs'],
    { cwd: root, env: { HOME: join(root, 'home'), PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, STARLING_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  bridge.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  t.after(async () => {
    if (bridge.exitCode === null && bridge.signalCode === null) { const exited = once(bridge, 'exit'); bridge.kill('SIGTERM'); await exited; }
    rmSync(root, { recursive: true, force: true });
  });
  const lines = createInterface({ input: bridge.stdout });
  let listening = false;
  for await (const line of lines) if (line.includes('"listening":')) { listening = true; break; }
  lines.close();
  bridge.stdout.resume();
  assert.ok(listening, stderr);
  const get = async path => (await fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(20000) })).json();
  const state = async () => {
    const snap = await get('/api/snapshot?refresh=1');
    return { open: (await get('/api/swarm-tabs')).open, home: snap.defaultSwarmId, marked: snap.swarms.filter(sw => sw.homeUntouched).map(sw => sw.id) };
  };
  const eventually = async (want, label) => {
    let last;
    for (const until = Date.now() + 15000; Date.now() < until; await delay(200)) {
      last = await state();
      try { assert.deepEqual(last, want); return; } catch {}
    }
    assert.deepEqual(last, want, label);
  };
  await eventually({ open: 'myapp', home: 'starling', marked: ['starling'] }, 'nobody has worked in the home swarm');
  // The rider ordered lib first: /api/swarm-tabs follows the rider's tab order.
  writeFileSync(join(runtime, 'swarm-tabs.json'), JSON.stringify({ hidden: [], order: ['lib', 'myapp'], revision: 1 }));
  await eventually({ open: 'lib', home: 'starling', marked: ['starling'] }, 'the rider put lib first');
  // The rider closed both newcomer tabs: closed tabs are not opened in place of the home swarm.
  writeFileSync(join(runtime, 'swarm-tabs.json'), JSON.stringify({ hidden: ['myapp', 'lib'], order: [], revision: 2 }));
  await eventually({ open: 'starling', home: 'starling', marked: ['starling'] }, 'all other tabs are closed');
  writeFileSync(join(runtime, 'swarm-tabs.json'), JSON.stringify({ hidden: [], order: [], revision: 3 }));
  await eventually({ open: 'myapp', home: 'starling', marked: ['starling'] }, 'the tabs are open again');
  // An Antigravity peer joins the home swarm: it is in use, and opens as before.
  writeFileSync(join(runtime, 'antigravity-sessions.json'), JSON.stringify({ tern: { conversationId: 'conv-home', directory: root } }));
  await eventually({ open: 'starling', home: 'starling', marked: [] }, 'the home swarm has an Antigravity peer');
  writeFileSync(join(runtime, 'antigravity-sessions.json'), JSON.stringify({}));
  await eventually({ open: 'myapp', home: 'starling', marked: ['starling'] }, 'the home swarm is untouched again');
  // A bird joins the home swarm: it is in use, and it opens as it always did.
  writeFileSync(rosterFile, JSON.stringify([bird, libBird, { name: 'fern', base_name: 'fern', tool: 'claude', status: 'listening', status_at: at(1000), session_id: 's2', directory: root }]));
  await eventually({ open: 'starling', home: 'starling', marked: [] }, 'the home swarm has a bird');
  // Even after that bird leaves the roster, a message of its own keeps the home swarm in use.
  writeFileSync(rosterFile, JSON.stringify([bird, libBird]));
  writeFileSync(eventFile, [
    JSON.stringify({ id: 1, ts: at(70000), type: 'message', instance: 'lib-wren',
      data: { from: 'lib-wren', sender_kind: 'instance', intent: 'inform', thread: 'multiply', text: 'CLAIM: multiply in mul.mjs', delivered_to: [] } }),
    JSON.stringify({ id: 2, ts: at(60000), type: 'message', instance: 'myapp-kelp',
      data: { from: 'myapp-kelp', sender_kind: 'instance', intent: 'inform', thread: 'subtract', text: 'CLAIM: subtract in add.mjs', delivered_to: [] } }),
    JSON.stringify({ id: 3, ts: at(500), type: 'message', instance: 'fern',
      data: { from: 'fern', sender_kind: 'instance', intent: 'inform', thread: 'home-work', text: 'check home', delivered_to: [] } }),
  ].join('\n') + '\n');
  await eventually({ open: 'starling', home: 'starling', marked: [] }, 'the home swarm has a message of its own');
});
