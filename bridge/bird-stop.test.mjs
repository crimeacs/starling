// F3: `./starling stop @bird` retires one bird: hcom stop for hcom birds; an official Antigravity peer is
// unbound (so the bridge stops re-joining it every hour), its conversation untouched.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { planBirdStop, stopBird } from './bird-stop.mjs';

const source = join(dirname(fileURLToPath(import.meta.url)), '..');
const roster = [
  { name: 'releaseagy1', base_name: 'releaseagy1', tag: null, tool: 'adhoc', status: 'inactive' },
  { name: 'release-tula', base_name: 'tula', tag: 'release', tool: 'claude', status: 'listening' },
  { name: 'release-kavi', base_name: 'kavi', tag: 'release', tool: 'codex', status: 'stopped' },
  { name: 'council-mira', base_name: 'mira', tag: 'council', tool: 'claude', status: 'listening' },
];
const sessions = {
  releaseagy1: { conversationId: '53d8e9c9-conv', label: 'Antigravity', role: 'peer', relayIncoming: true },
  orion: { conversationId: 'orion-conv', label: 'Antigravity', role: 'lead', swarm: 'starling' },
};
const swarms = { release: { id: 'release', lead: { handle: 'claudelead', provider: 'CLI' } } };
const members = { release: { handles: ['claudelead', 'kavi', 'releaseagy1', 'tula'] }, council: { handles: ['mira', 'releaseagy1'] } };

function runtime() {
  const dir = mkdtempSync(join(tmpdir(), 'bird-stop-'));
  writeFileSync(join(dir, 'antigravity-sessions.json'), JSON.stringify(sessions, null, 2));
  writeFileSync(join(dir, 'swarms.json'), JSON.stringify({ swarms }));
  writeFileSync(join(dir, 'swarm-members.json'), JSON.stringify({ swarms: members }));
  return dir;
}
// The bridge's re-join rule (live-starling-server getRoster): every bound handle missing from hcom list.
const rejoined = (dir, present) => Object.keys(JSON.parse(readFileSync(join(dir, 'antigravity-sessions.json'), 'utf8')))
  .filter(h => !present.includes(h));

// Planning: refusals and ambiguity.
{
  const plan = args => planBirdStop({ roster, sessions, swarms, members, ...args });
  assert.throws(() => plan({ handle: 'releaseagy1' }), /in swarms council, release: name one with --swarm/);
  assert.throws(() => plan({ handle: 'claudelead', swarm: 'release' }), /not a bird hcom or Antigravity knows/);
  assert.throws(() => planBirdStop({ handle: 'claudelead', swarm: 'release', roster: [{ name: 'claudelead', base_name: 'claudelead', status: 'listening' }], sessions, swarms, members }),
    /leads swarm release: end the swarm/);
  assert.throws(() => plan({ handle: 'tula', swarm: 'council' }), /not in swarm council \(it is in release\)/);
  assert.throws(() => plan({ handle: 'nobody' }), /not a bird/);
  assert.throws(() => plan({ handle: '../x' }), /Not a bird handle/);
  assert.deepEqual(plan({ handle: '@Tula' }).rows, ['release-tula']);
  assert.deepEqual(plan({ handle: 'kavi' }).rows, [], 'an hcom row already stopped is not stopped again');
}

// An Antigravity peer: unbound, recorded, its hcom row stopped; nothing else changes.
{
  const dir = runtime();
  try {
    const stopped = [];
    const dry = stopBird({ runtimeDir: dir, handle: 'releaseagy1', swarm: 'release', roster, dryRun: true, hcomStop: name => stopped.push(name) });
    assert.deepEqual([dry.dryRun, stopped, existsSync(join(dir, 'retired-birds.json'))], [true, [], false], 'a dry run changes nothing');
    // Counterfactual: while bound, the bridge re-joins it whenever hcom drops its row (the hourly cards).
    assert.deepEqual(rejoined(dir, []), ['releaseagy1', 'orion']);
    const receipt = stopBird({ runtimeDir: dir, handle: 'releaseagy1', swarm: 'release', by: 'claudelead', roster,
      hcomStop: name => stopped.push(name), now: () => new Date('2026-12-06T02:00:00Z') });
    assert.deepEqual(stopped, ['releaseagy1']);
    assert.deepEqual(receipt.antigravity, { conversationId: '53d8e9c9-conv', unbound: true, conversationTouched: false });
    assert.deepEqual(rejoined(dir, []), ['orion'], 'no longer re-joined; the other peer keeps its binding');
    const retired = JSON.parse(readFileSync(join(dir, 'retired-birds.json'), 'utf8')).birds.releaseagy1;
    assert.deepEqual(retired, { swarm: 'release', by: 'claudelead', at: '2026-12-06T02:00:00.000Z', antigravity: sessions.releaseagy1 });
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'swarm-members.json'), 'utf8')).swarms, members, 'membership is the bridge\'s to recompute');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// An hcom bird: hcom stop, no Antigravity change; a failing hcom stop is reported, not hidden.
{
  const dir = runtime();
  try {
    const ok = stopBird({ runtimeDir: dir, handle: 'tula', roster, hcomStop: () => {} });
    assert.deepEqual([ok.swarm, ok.hcom, ok.antigravity], ['release', [{ name: 'release-tula', stopped: true }], null]);
    const bad = stopBird({ runtimeDir: dir, handle: 'tula', roster, hcomStop: () => { throw Object.assign(new Error('x'), { stderr: 'hcom: no such agent\n' }); } });
    assert.deepEqual(bad.hcom, [{ name: 'release-tula', stopped: false, error: 'hcom: no such agent' }]);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'antigravity-sessions.json'), 'utf8')), sessions);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// End to end through ./starling stop, with a fake hcom.
{
  const root = mkdtempSync(join(tmpdir(), 'bird-stop-cli-'));
  try {
    for (const name of ['starling', 'adapter', 'bridge', 'ui', 'git']) cpSync(join(source, name), join(root, name), { recursive: true });
    const run = join(root, 'runtime');
    mkdirSync(join(run, 'bin'), { recursive: true });
    for (const [file, value] of [['antigravity-sessions.json', sessions], ['swarms.json', { swarms }], ['swarm-members.json', { swarms: members }]]) {
      writeFileSync(join(run, file), JSON.stringify(value));
    }
    const calls = join(run, 'hcom-calls.log');
    writeFileSync(join(run, 'bin', 'hcom'), `#!/usr/bin/env node
const { appendFileSync } = require('node:fs');
appendFileSync(${JSON.stringify(calls)}, JSON.stringify(process.argv.slice(2)) + '\\n');
if (process.argv[2] === 'list') console.log(${JSON.stringify(JSON.stringify(roster))});
`, { mode: 0o755 });
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(ANTIGRAVITY_|HCOM_)/.test(key)));
    const out = JSON.parse(execFileSync(process.execPath, ['starling', 'stop', '@releaseagy1', '--swarm', 'release', '--as', 'claudelead'],
      { cwd: root, env, encoding: 'utf8', timeout: 20000 }));
    assert.deepEqual([out.stopped, out.swarm, out.by, out.hcom, out.antigravity.unbound], ['releaseagy1', 'release', 'claudelead', [{ name: 'releaseagy1', stopped: true }], true]);
    assert.deepEqual(readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse), [['list', '--json'], ['stop', 'releaseagy1']]);
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(run, 'antigravity-sessions.json'), 'utf8'))), ['orion']);
    assert.throws(() => execFileSync(process.execPath, ['starling', 'stop', '@claudelead'], { cwd: root, env, encoding: 'utf8', stdio: 'pipe', timeout: 20000 }),
      err => /not a bird hcom or Antigravity knows/.test(String(err.stderr)));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
console.log('BIRD_STOP_OK');
