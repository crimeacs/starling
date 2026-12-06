import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { moveSwarmRoom } from '../bridge/swarm-move.mjs';

const source = fileURLToPath(new URL('..', import.meta.url));
const exec = promisify(execFile);
const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
const roomText = '# Test room\n\n## Goal\n\nTrack room-based work\n\n## Work\n\n| Task | Owner | State | Artifact |\n|---|---|---|---|\n| Review notes | @moth | To do | notes.txt |\n';

function hcomFixture() {
  const { join } = require('node:path');
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const [command, ...args] = process.argv.slice(2);
  if (command === 'list') {
    const db = new DatabaseSync(join(process.env.HCOM_DIR, 'hcom.db'), { readOnly: true });
    const roster = db.prepare('SELECT * FROM instances').all().map(row => ({
      ...row, name: row.tag ? `${row.tag}-${row.name}` : row.name, base_name: row.name, status_age_seconds: 0,
    }));
    console.log(JSON.stringify(roster));
    db.close();
  } else if (command === 'events') {
    if (args.includes('--follow')) setInterval(() => {}, 1000);
  } else {
    throw new Error(`Unexpected HCOM command in move fixture: ${command}`);
  }
}

async function fixture(t) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'starling-swarm-move-')));
  const rootDir = join(tmp, 'code');
  const home = join(tmp, 'home');
  const runtimeDir = join(rootDir, 'runtime');
  const dbPath = join(runtimeDir, 'hcom-state', 'hcom.db');
  mkdirSync(join(runtimeDir, 'hcom-state'), { recursive: true });
  mkdirSync(join(runtimeDir, 'bin'));
  mkdirSync(home);
  for (const file of ['starling', 'adapter', 'bridge', 'ui', 'templates']) {
    cpSync(join(source, file), join(rootDir, file), { recursive: true });
  }
  writeFileSync(join(runtimeDir, 'bin', 'hcom'), `#!/usr/bin/env node\n(${hcomFixture})();\n`, { mode: 0o755 });
  writeFileSync(join(runtimeDir, 'hcom-env.sh'), '#!/bin/sh\nexport HCOM_DIR="${0%/*}/hcom-state"\nshift\nexec "${0%/*}/bin/hcom" "$@"\n', { mode: 0o755 });
  const db = new DatabaseSync(dbPath);
  db.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE instances (name TEXT PRIMARY KEY, tag TEXT, status TEXT, tool TEXT, directory TEXT,
      transcript_path TEXT, session_id TEXT, parent_name TEXT, created_at REAL);
    CREATE TABLE events (id INTEGER PRIMARY KEY, timestamp TEXT, type TEXT, instance TEXT, data TEXT);`);
  const reservation = createServer().listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  const env = { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: home, STARLING_PORT: String(port) };
  const cli = (...args) => exec(process.execPath, ['starling', ...args], { cwd: rootDir, env, timeout: 12000 });
  const url = `http://127.0.0.1:${port}`;
  t.after(() => {
    db.close();
    const pidFile = join(runtimeDir, 'live-starling-bridge.pid');
    if (existsSync(pidFile)) {
      const { pid } = JSON.parse(readFileSync(pidFile, 'utf8'));
      try { process.kill(pid, 'SIGTERM'); } catch (err) { if (err.code !== 'ESRCH') throw err; }
    }
    rmSync(tmp, { recursive: true, force: true });
  });
  const startBridge = async () => {
    const child = spawn(process.execPath, ['bridge/live-starling-server.mjs'], { cwd: rootDir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let errors = '';
    child.stderr.setEncoding('utf8').on('data', chunk => { errors += chunk; });
    const lines = createInterface({ input: child.stdout });
    const timer = setTimeout(() => child.kill('SIGTERM'), 8000);
    try {
      for await (const line of lines) if (line.includes('"listening":')) return;
    } finally {
      clearTimeout(timer);
      lines.close();
      child.stdout.resume();
    }
    throw new Error(`Fixture bridge failed to start: ${errors}`);
  };
  return { tmp, home, rootDir, runtimeDir, db, cli, url, startBridge };
}

const json = (fixture, file) => JSON.parse(readFileSync(join(fixture.runtimeDir, file), 'utf8'));
const put = (fixture, file, value) => writeFileSync(join(fixture.runtimeDir, file), JSON.stringify(value));

function setUpRoom(f) {
  const from = join(f.rootDir, 'work', 'orbit');
  const to = join(f.home, 'library', 'renamed-room');
  const room = join(from, 'PROJECT_ROOM.md');
  mkdirSync(join(from, 'archive'), { recursive: true });
  writeFileSync(room, roomText);
  writeFileSync(join(from, 'archive', 'notes.txt'), 'Room artifact');
  put(f, 'swarms.json', { defaultSwarmId: 'starling', swarms: {
    orbit: { directory: from, roomFile: room, blankRoomScope: { roomFile: room, goalKey: 'track room-based work' } },
  } });
  put(f, 'antigravity-sessions.json', { lark: { swarm: 'orbit', directory: from, artifact: join(from, 'archive', 'notes.txt') } });
  put(f, 'swarm-members.json', { swarms: { orbit: { directory: from, handles: ['moth'] } } });
  put(f, 'swarm-ends.json', { swarms: {}, history: [{ swarm: 'orbit', directory: from }] });
  put(f, 'goal-epochs.json', { orbit: { goalKey: 'track room-based work', startedAt: '2026-01-01T00:00:00Z', startCursor: 4 } });
  f.db.prepare('INSERT INTO instances VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    'moth', 'orbit', 'inactive', 'codex', from, join(from, 'archive', 'notes.txt'), 'session-moth', null, 1);
  f.db.prepare('INSERT INTO instances VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    'rook', 'elsewhere', 'active', 'codex', f.tmp, '', 'session-rook', null, 2);
  return { from, to, room };
}

test('dry run, rollback after reference replacement, move, and repeat through the isolated CLI', async t => {
  const f = await fixture(t);
  const { from, to, room } = setUpRoom(f);
  const stateNames = ['swarms.json', 'antigravity-sessions.json', 'swarm-members.json', 'swarm-ends.json', 'goal-epochs.json'];
  const state = () => stateNames.map(name => readFileSync(join(f.runtimeDir, name), 'utf8'));
  const initialState = state();
  const roster = () => f.db.prepare('SELECT directory, transcript_path FROM instances WHERE name = ?').get('moth');
  const originalRow = roster();
  const move = (...flags) => f.cli('swarm', 'move', 'orbit', '--to', to, ...flags);
  const dry = JSON.parse((await move('--dry-run')).stdout);
  assert.equal(dry.dryRun, true);
  assert.equal(dry.changed, true);
  assert.equal(dry.roomFile, join(to, 'PROJECT_ROOM.md'));
  assert.deepEqual(state(), initialState);
  assert.deepEqual(readdirSync(f.home), []);

  assert.throws(() => moveSwarmRoom({ ...f, id: 'orbit', to, checkpoint(step) {
    if (step === 'before-commit') {
      assert.equal(existsSync(from), false);
      assert.equal(json(f, 'swarms.json').swarms.orbit.directory, to);
      throw new Error('injected failure at commit boundary');
    }
  } }), /injected failure at commit boundary/);
  assert.deepEqual(state(), initialState);
  assert.deepEqual(roster(), originalRow);
  assert.equal(readFileSync(room, 'utf8'), roomText);
  assert.equal(readFileSync(join(from, 'archive', 'notes.txt'), 'utf8'), 'Room artifact');
  assert.deepEqual(readdirSync(f.home), []);
  assert.equal(existsSync(join(f.runtimeDir, 'swarm-move.lock')), false);

  const moved = JSON.parse((await move()).stdout);
  assert.deepEqual(moved.rosterRows, ['orbit-moth']);
  assert.equal(existsSync(from), false);
  assert.equal(readFileSync(moved.roomFile, 'utf8'), roomText);
  assert.equal(readFileSync(join(to, 'archive', 'notes.txt'), 'utf8'), 'Room artifact');
  assert.equal(roster().directory, to);
  assert.equal(roster().transcript_path, join(to, 'archive', 'notes.txt'));
  assert.equal(json(f, 'swarms.json').swarms.orbit.blankRoomScope.roomFile, moved.roomFile);
  assert.equal(json(f, 'antigravity-sessions.json').lark.artifact, join(to, 'archive', 'notes.txt'));
  assert.equal(json(f, 'swarm-members.json').swarms.orbit.directory, to);
  assert.equal(json(f, 'swarm-ends.json').history[0].directory, to);
  assert.equal(state().at(-1), initialState.at(-1));
  assert.equal(JSON.parse((await move()).stdout).changed, false);
  f.db.prepare('DELETE FROM instances WHERE name = ?').run('moth');
  put(f, 'antigravity-sessions.json', {});
  assert.equal(JSON.parse((await f.cli('status', '--swarm', 'orbit', '--json')).stdout).room.goal, 'Track room-based work');

  await f.startBridge();
  const response = await fetch(`${f.url}/api/snapshot?swarm=orbit&refresh=1`);
  assert.equal(response.status, 200);
  const snapshot = await response.json();
  assert.equal(snapshot.swarms.find(s => s.id === 'orbit').roomFile, moved.roomFile);
  assert.ok(snapshot.stage.board.some(card => card.detail === 'Review notes'), JSON.stringify(snapshot.stage.board));
});

test('all live states block the move, including with --force-stopped', async t => {
  const f = await fixture(t);
  const { from, to } = setUpRoom(f);
  const mark = f.db.prepare('UPDATE instances SET status = ? WHERE name = ?');
  for (const state of ['active', 'listening', 'launching', 'blocked']) {
    mark.run(state, 'moth');
    await assert.rejects(f.cli('swarm', 'move', 'orbit', '--to', to, '--force-stopped'),
      err => err.stderr.includes(`orbit-moth (${state})`));
    assert.equal(existsSync(to), false);
    assert.equal(json(f, 'swarms.json').swarms.orbit.directory, from);
  }
});

test('a late write at the old location fails the move and preserves both copies', async t => {
  const f = await fixture(t);
  const { from, to, room } = setUpRoom(f);
  const before = statSync(from).ino;
  assert.throws(() => moveSwarmRoom({ ...f, id: 'orbit', to, checkpoint(step) {
    if (step !== 'destination-published') return;
    // P5: a writer recreates the old path while the move is between publish and commit.
    mkdirSync(from, { recursive: true });
    writeFileSync(join(from, 'late.txt'), 'Late room edit');
  } }), /old room path was recreated.*Concurrent writes preserved/);
  const recovery = readdirSync(dirname(from)).find(name => name.startsWith('.starling-room-concurrent-'));
  assert.equal(readFileSync(join(dirname(from), recovery, 'late.txt'), 'utf8'), 'Late room edit');
  assert.equal(readFileSync(room, 'utf8'), roomText);
  assert.equal(statSync(from).ino, before);
  assert.equal(existsSync(to), false);
  assert.equal(json(f, 'swarms.json').swarms.orbit.directory, from);

  const moved = moveSwarmRoom({ ...f, id: 'orbit', to, checkpoint(step) {
    if (step === 'destination-published') writeFileSync(join(to, 'late.txt'), 'Edit in the renamed room');
  } });
  assert.equal(moved.changed, true);
  assert.equal(statSync(to).ino, before);
  assert.equal(readFileSync(join(to, 'late.txt'), 'utf8'), 'Edit in the renamed room');
});

test('a competing empty destination is never replaced', async t => {
  const f = await fixture(t);
  const { from, to, room } = setUpRoom(f);
  let competingInode;
  assert.throws(() => moveSwarmRoom({ ...f, id: 'orbit', to, checkpoint(step) {
    if (step !== 'before-destination-reservation') return;
    mkdirSync(to);
    competingInode = statSync(to).ino;
  } }), /Destination already exists/);
  assert.equal(statSync(to).ino, competingInode);
  assert.equal(readFileSync(room, 'utf8'), roomText);
  assert.equal(json(f, 'swarms.json').swarms.orbit.directory, from);
});

test('cross-volume fallback rolls back changes to the held source and published copy', async t => {
  const f = await fixture(t);
  const { from, to } = setUpRoom(f);
  const renameRoom = () => { throw Object.assign(new Error('different volume'), { code: 'EXDEV' }); };
  assert.throws(() => moveSwarmRoom({ ...f, id: 'orbit', to, renameRoom, checkpoint(step) {
    if (step !== 'destination-published') return;
    const held = readdirSync(dirname(from)).find(name => name.startsWith('.starling-room-held-'));
    assert.equal(existsSync(from), false);
    writeFileSync(join(dirname(from), held, 'late.txt'), 'Late write to held room');
    writeFileSync(join(to, 'late.txt'), 'Late write to published room');
  } }), /source room changed.*Concurrent writes preserved/);
  const recovery = readdirSync(dirname(to)).find(name => name.endsWith('-destination'));
  assert.equal(readFileSync(join(dirname(to), recovery, 'late.txt'), 'utf8'), 'Late write to published room');
  assert.equal(readFileSync(join(from, 'late.txt'), 'utf8'), 'Late write to held room');
  assert.equal(existsSync(to), false);
  assert.equal(json(f, 'swarms.json').swarms.orbit.directory, from);
  assert.equal(moveSwarmRoom({ ...f, id: 'orbit', to, renameRoom }).changed, true);
  assert.equal(readFileSync(join(to, 'late.txt'), 'utf8'), 'Late write to held room');
});

test('force is a stopped assertion for unobservable Antigravity bindings only', async t => {
  const f = await fixture(t);
  const { from, to } = setUpRoom(f);
  put(f, 'antigravity-sessions.json', { lark: { swarm: 'orbit', directory: from, conversationId: 'peer-conversation' } });
  const args = { ...f, id: 'orbit', to, dryRun: true };
  assert.throws(() => moveSwarmRoom(args), /Cannot verify.*lark/);
  assert.throws(() => moveSwarmRoom({ ...args, forceStopped: true, agyAgents: [{
    sessionId: 'peer-conversation', state: 'listening', stateDetail: 'RUN_STATE_IDLE',
  }] }), /Stop live birds.*lark/);
  assert.equal(moveSwarmRoom({ ...args, forceStopped: true }).changed, true);
});

test('first up creates an external home room and later up preserves it', async t => {
  const f = await fixture(t);
  const up = () => f.cli('up', '--lead', 'cli', '--claude', '0', '--codex', '0', '--antigravity', '0');
  const roomPath = join(f.home, '.starling', 'rooms', 'starling', 'PROJECT_ROOM.md');
  await up();
  assert.equal(readFileSync(roomPath, 'utf8'), readFileSync(join(f.rootDir, 'templates', 'PROJECT_ROOM.md'), 'utf8'));
  assert.equal(existsSync(join(f.rootDir, 'PROJECT_ROOM.md')), false);
  writeFileSync(roomPath, roomText);
  await up();
  assert.equal(readFileSync(roomPath, 'utf8'), roomText);
  assert.equal(JSON.parse((await f.cli('status', '--json', '--refresh')).stdout).room.goal, 'Track room-based work');
  const projected = JSON.parse((await f.cli('board-sync')).stdout);
  const view = JSON.parse(readFileSync(join(projected.swarmDir, 'view.json'), 'utf8'));
  assert.match(view.headline, /Track room-based work/);
});

test('an existing implicit home keeps its checkout room until it is explicitly moved', async t => {
  const f = await fixture(t);
  const checkoutRoom = join(f.rootDir, 'PROJECT_ROOM.md');
  const destination = join(f.home, 'moved-home');
  writeFileSync(checkoutRoom, roomText);
  put(f, 'swarm-lead.json', { provider: 'CLI' });
  const up = () => f.cli('up', '--lead', 'cli', '--claude', '0', '--codex', '0', '--antigravity', '0');
  await up();
  assert.equal(existsSync(join(f.home, '.starling')), false);
  const moved = JSON.parse((await f.cli('swarm', 'move', 'starling', '--to', destination)).stdout);
  assert.equal(moved.checkoutRoom, true);
  assert.equal(existsSync(checkoutRoom), false);
  assert.equal(existsSync(join(f.rootDir, 'starling')), true);
  const snapshot = await (await fetch(`${f.url}/api/snapshot?swarm=starling&refresh=1`)).json();
  assert.equal(snapshot.swarms.find(s => s.id === 'starling').roomFile, join(destination, 'PROJECT_ROOM.md'));
  assert.equal(snapshot.model.room.goal, 'Track room-based work');
  await f.cli('goal', 'Goal written after move');
  assert.match(readFileSync(moved.roomFile, 'utf8'), /Goal written after move/);
  assert.equal(existsSync(checkoutRoom), false);
});
