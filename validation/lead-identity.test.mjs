import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const source = process.env.STARLING_LEAD_TEST_SOURCE || fileURLToPath(new URL('..', import.meta.url));
const exec = promisify(execFile);

test('up --lead resolves the caller even when the swarm has other birds of the same harness', async t => {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'starling-lead-identity-')));
  const root = join(temp, 'checkout');
  const room = join(temp, 'room');
  const runtime = join(root, 'runtime');
  const home = join(temp, 'home');
  const registry = join(runtime, 'swarms.json');
  const rosterFile = join(runtime, 'test-roster.json');
  const pidFile = join(runtime, 'live-starling-bridge.pid');
  t.after(() => {
    if (existsSync(pidFile)) {
      const { pid } = JSON.parse(readFileSync(pidFile, 'utf8'));
      try { process.kill(pid, 'SIGTERM'); } catch (err) { if (err.code !== 'ESRCH') throw err; }
    }
    rmSync(temp, { recursive: true, force: true });
  });
  mkdirSync(room);
  mkdirSync(home);
  mkdirSync(join(runtime, 'bin'), { recursive: true });
  for (const file of ['starling', 'adapter', 'bridge', 'ui', 'templates']) {
    cpSync(join(source, file), join(root, file), { recursive: true });
  }
  writeFileSync(join(room, 'PROJECT_ROOM.md'), '# Fixture\n\n## Goal\n\nKeep the caller as lead\n');
  const swarm = 'lead-fixture';
  const roster = ['lark', 'rook'].map((base_name, idx) => ({
    name: `${swarm}-${base_name}`, base_name, tag: swarm, tool: 'claude', status: 'listening',
    session_id: `session-${base_name}`, directory: room, created_at: idx + 1,
  }));
  roster.push({ name: `${swarm}-wren`, base_name: 'wren', tool: 'codex', tag: swarm, status: 'listening',
    session_id: 'session-wren', directory: room, created_at: 3 });
  writeFileSync(rosterFile, JSON.stringify(roster));
  writeFileSync(join(runtime, 'bin', 'hcom'), `#!/usr/bin/env node
const command = process.argv[2];
if (command === 'list') console.log(require('node:fs').readFileSync(${JSON.stringify(rosterFile)}, 'utf8'));
else if (command === 'events' && process.argv.includes('--follow')) setInterval(() => {}, 1000);
else if (command !== 'events' && command !== 'start') throw new Error('Unexpected hcom command: ' + command);
`, { mode: 0o755 });
  writeFileSync(registry, JSON.stringify({ swarms: {
    [swarm]: { id: swarm, directory: room, lead: { handle: 'lark', provider: 'Claude Code' } },
  } }));

  const reservation = createServer().listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const { port } = reservation.address();
  await new Promise(resolve => reservation.close(resolve));
  const run = (callerEnv, ...args) => exec(process.execPath, ['starling', ...args], {
    cwd: root, timeout: 12000,
    env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: home, STARLING_PORT: String(port), ...callerEnv },
  });
  const up = (callerEnv, lead) => run(callerEnv, 'up', '--swarm', swarm, '--lead', lead, '--claude', '0', '--codex', '0', '--antigravity', '0');
  const snapshot = async () => {
    const response = await fetch(`http://127.0.0.1:${port}/api/snapshot?swarm=${swarm}&refresh=1`);
    assert.equal(response.status, 200);
    return response.json();
  };

  const original = readFileSync(registry, 'utf8');
  await assert.rejects(up({}, 'claude'), error => /Cannot identify the calling Claude Code session.*@handle/.test(error.stderr));
  assert.equal(readFileSync(registry, 'utf8'), original, 'a plain terminal caller cannot crown either bird');
  assert.equal(existsSync(pidFile), false, 'an unresolved lead is rejected before booting the bridge');

  const caller = { CLAUDECODE: '1', CLAUDE_SESSION_ID: 'interactive-without-roster-row' };
  await up(caller, 'claude');
  const record = JSON.parse(readFileSync(registry, 'utf8')).swarms[swarm].lead;
  assert.equal(record.handle, 'claudelead');
  assert.equal(record.provider, 'Claude Code');
  assert.match((await snapshot()).lead.agentId, /\/claudelead$/);

  const help = JSON.parse((await run(caller, 'ask', '--human', '--swarm', swarm, '--', 'Please resolve the fixture question')).stdout);
  assert.equal(help.item.requestedBy, 'claudelead', 'the actual caller can ask for help');

  await up({ CLAUDE_SESSION_ID: 'session-rook' }, 'claude');
  assert.match((await snapshot()).lead.agentId, /\/rook$/, 'an exact session outranks the first Claude row');

  roster.push({ name: 'claudelead', base_name: 'claudelead', tool: 'adhoc', status: 'listening', directory: room, created_at: 4 });
  writeFileSync(rosterFile, JSON.stringify(roster));
  await up({}, '@claudelead');
  const selected = (await snapshot()).lead;
  assert.equal(selected.provider, 'Claude Code');
  assert.match(selected.agentId, /\/claudelead$/, 'the named interactive inbox is still a Claude Code lead');

  await assert.rejects(up({}, 'codex'), error => /Cannot identify the calling Codex session/.test(error.stderr));
  await up({ CODEX_THREAD_ID: 'session-wren', CLAUDECODE: '1' }, 'codex');
  assert.match((await snapshot()).lead.agentId, /\/wren$/, 'a Codex session match outranks an inherited Claude flag');

  await up({ ANTIGRAVITY_CONVERSATION_ID: 'fixture-native-conversation' }, 'antigravity');
  const nativeLead = JSON.parse(readFileSync(registry, 'utf8')).swarms[swarm].lead;
  const nativeSessions = JSON.parse(readFileSync(join(runtime, 'antigravity-sessions.json'), 'utf8'));
  assert.equal(nativeLead.conversationId, 'fixture-native-conversation');
  assert.equal(nativeSessions[nativeLead.handle].swarm, swarm);
});
