// F3: `./starling stop @bird` retires one bird: hcom stop for hcom birds; an official Antigravity peer is
// unbound (so the bridge stops re-joining it every hour), its conversation untouched.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { liveSwarmIds, planBirdStop, stopBird } from './bird-stop.mjs';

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
  assert.throws(() => plan({ handle: 'claudelead', swarm: 'release' }), /@claudelead leads swarm release/);
  assert.throws(() => planBirdStop({ handle: 'claudelead', swarm: 'release', roster: [{ name: 'claudelead', base_name: 'claudelead', status: 'listening' }], sessions, swarms, members }),
    /leads swarm release: stopping it would disconnect that lead too\. End the swarm with/);
  assert.throws(() => plan({ handle: 'tula', swarm: 'council' }), /not in swarm council \(it is in release\)/);
  assert.throws(() => plan({ handle: 'nobody' }), /not a bird/);
  assert.throws(() => plan({ handle: '../x' }), /Not a bird handle/);
  assert.deepEqual(plan({ handle: '@Tula' }).rows, ['release-tula']);
  assert.deepEqual(plan({ handle: 'kavi' }).rows, [], 'an hcom row already stopped is not stopped again');
}

// lark #16095: a release bird that leads ANOTHER swarm is refused. hcom stop disconnects its row
// everywhere, so './starling stop @orion --swarm release' would take agentswarms' lead down with it.
{
  const leadSwarms = { ...swarms, agentswarms: { id: 'agentswarms', goal: 'Ship the agent swarms post', lead: { handle: 'orion', provider: 'Antigravity' } } };
  const orionRoster = [...roster, { name: 'release-orion', base_name: 'orion', tag: 'release', tool: 'claude', status: 'listening' }];
  const orionMembers = { ...members, release: { handles: [...members.release.handles, 'orion'] } };
  const plan = args => planBirdStop({ roster: orionRoster, sessions: {}, swarms: leadSwarms, members: orionMembers, ...args });
  assert.throws(() => plan({ handle: '@orion', swarm: 'release' }),
    /@orion leads swarm agentswarms: stopping it would disconnect that lead too\. End the swarm with \.\/starling end --swarm agentswarms/);
  assert.throws(() => plan({ handle: 'orion' }), /leads swarm agentswarms/, 'no --swarm: refused the same way');
  // Once agentswarms has ended, orion is an ordinary release bird again.
  const ends = { agentswarms: { swarm: 'agentswarms', goalKey: '', endedAt: '2026-12-06T02:02:38.375Z' } };
  assert.deepEqual(liveSwarmIds(leadSwarms, ends, {}), ['release']);
  assert.deepEqual(plan({ handle: 'orion', swarm: 'release', live: liveSwarmIds(leadSwarms, ends, {}) }).rows, ['release-orion']);
  // A goal restarted after that end makes the swarm live again, and its lead is refused again.
  assert.deepEqual(liveSwarmIds(leadSwarms, ends, { agentswarms: { startedAt: '2026-12-06T04:00:00Z' } }), ['release', 'agentswarms']);
  // A registry swarm with no goal field, restarted after its end with a real epoch (it carries a goalKey): live again.
  const noGoal = { ...swarms, stoptest: { id: 'stoptest', lead: { handle: 'orion', provider: 'Antigravity' } } };
  const noGoalEnds = { stoptest: { swarm: 'stoptest', goalKey: 'first goal', endedAt: '2026-12-06T02:00:00Z' } };
  assert.deepEqual(liveSwarmIds(noGoal, noGoalEnds, {}), ['release'], 'ended, nothing since');
  assert.deepEqual(liveSwarmIds(noGoal, noGoalEnds, { stoptest: { goalKey: 'second goal', startedAt: '2026-12-06T04:00:00Z' } }), ['release', 'stoptest'],
    'a goal-less registry swarm restarted after its end is live');
  assert.throws(() => planBirdStop({ handle: 'orion', swarm: 'release', roster: orionRoster, sessions: {}, swarms: noGoal, members: orionMembers,
    live: liveSwarmIds(noGoal, noGoalEnds, { stoptest: { goalKey: 'second goal', startedAt: '2026-12-06T04:00:00Z' } }) }), /@orion leads swarm stoptest/);

  // Through stopBird: the refusal happens before anything changes.
  const dir = mkdtempSync(join(tmpdir(), 'bird-stop-lead-'));
  try {
    writeFileSync(join(dir, 'swarms.json'), JSON.stringify({ swarms: leadSwarms }));
    writeFileSync(join(dir, 'swarm-members.json'), JSON.stringify({ swarms: orionMembers }));
    writeFileSync(join(dir, 'antigravity-sessions.json'), JSON.stringify(sessions));
    const stopped = [];
    assert.throws(() => stopBird({ runtimeDir: dir, handle: 'orion', swarm: 'release', roster: orionRoster, hcomStop: name => stopped.push(name) }),
      /leads swarm agentswarms/);
    assert.deepEqual([stopped, existsSync(join(dir, 'retired-birds.json'))], [[], false], 'nothing stopped, nothing unbound');
    writeFileSync(join(dir, 'swarm-ends.json'), JSON.stringify({ swarms: ends, history: [] }));
    const receipt = stopBird({ runtimeDir: dir, handle: 'orion', swarm: 'release', roster: orionRoster, hcomStop: name => stopped.push(name) });
    assert.deepEqual([receipt.hcom, stopped], [[{ name: 'release-orion', stopped: true }], ['release-orion']], 'agentswarms ended: orion stops as a release bird');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// An Antigravity peer: unbound, recorded, its hcom row stopped; nothing else changes.
{
  const dir = runtime();
  try {
    const stopped = [];
    const dry = stopBird({ runtimeDir: dir, handle: 'releaseagy1', swarm: 'release', roster, dryRun: true, env: {}, hcomStop: name => stopped.push(name) });
    assert.deepEqual([dry.dryRun, stopped, existsSync(join(dir, 'retired-birds.json'))], [true, [], false], 'a dry run changes nothing');
    // Counterfactual: while bound, the bridge re-joins it whenever hcom drops its row (the hourly cards).
    assert.deepEqual(rejoined(dir, []), ['releaseagy1', 'orion']);
    const receipt = stopBird({ runtimeDir: dir, handle: 'releaseagy1', swarm: 'release', by: 'claudelead', roster, env: {},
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

// lark #19775: the HOME swarm's lead lives in runtime/swarm-lead.json (./starling up, ./starling lead),
// not swarms.json. On a fresh install the registry is empty, so a lead check that reads only swarms.json
// would let 'stop @claudelead' disconnect the lead.
{
  const fresh = (files = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'bird-stop-home-'));
    writeFileSync(join(dir, 'swarm-lead.json'), JSON.stringify({ handle: 'claudelead', provider: 'Claude Code' }));
    writeFileSync(join(dir, 'swarms.json'), JSON.stringify({ swarms: {} }));
    for (const [name, value] of Object.entries(files)) writeFileSync(join(dir, name), JSON.stringify(value));
    return dir;
  };
  const leadRoster = [{ name: 'claudelead', base_name: 'claudelead', tag: null, tool: 'claude', status: 'listening' }];
  const dirs = [];
  try {
    const stopped = [];
    const dir = fresh();
    dirs.push(dir);
    assert.throws(() => stopBird({ runtimeDir: dir, handle: '@claudelead', roster: leadRoster, hcomStop: name => stopped.push(name) }),
      /@claudelead leads swarm starling: stopping it would disconnect that lead too\. End the swarm with \.\/starling end --swarm starling/,
      'fresh install: the home lead is refused, naming the home swarm');
    assert.throws(() => stopBird({ runtimeDir: dir, handle: 'claudelead', roster: leadRoster, dryRun: true, hcomStop: name => stopped.push(name) }),
      /leads swarm starling/, 'a dry run is refused the same way');
    assert.deepEqual(stopped, [], 'nothing was stopped');

    // The registry names another home swarm: the refusal names that one.
    const named = fresh({ 'swarms.json': { defaultSwarmId: 'Release', swarms: {} } });
    dirs.push(named);
    assert.throws(() => stopBird({ runtimeDir: named, handle: 'claudelead', roster: leadRoster, hcomStop: () => {} }), /@claudelead leads swarm release:/);

    // Once the home swarm has ended, its lead is an ordinary bird; a goal begun after the end makes it the lead again.
    const ended = fresh({ 'swarm-ends.json': { swarms: { starling: { swarm: 'starling', goalKey: 'make the notes app work offline', endedAt: '2026-12-06T02:00:00Z' } }, history: [] } });
    dirs.push(ended);
    const receipt = stopBird({ runtimeDir: ended, handle: 'claudelead', roster: leadRoster, hcomStop: name => stopped.push(name) });
    assert.deepEqual([receipt.hcom, stopped], [[{ name: 'claudelead', stopped: true }], ['claudelead']]);
    // The shape runtime/goal-epochs.json really has: every epoch carries the goal it began (lark #20066).
    writeFileSync(join(ended, 'goal-epochs.json'), JSON.stringify({ starling: {
      goalKey: 'ship the sync queue', startedAt: '2026-12-06T03:00:00Z', startCursor: 0, gen: 2, anchor: null,
    } }));
    assert.throws(() => stopBird({ runtimeDir: ended, handle: 'claudelead', roster: leadRoster, dryRun: true, hcomStop: () => {} }),
      /leads swarm starling/, 'a home swarm restarted with a new goal after its end: its lead is refused again');
    // An epoch from before the end does not reopen it.
    writeFileSync(join(ended, 'goal-epochs.json'), JSON.stringify({ starling: { goalKey: 'make the notes app work offline', startedAt: '2026-12-05T20:00:00Z' } }));
    assert.equal(stopBird({ runtimeDir: ended, handle: 'claudelead', roster: leadRoster, dryRun: true, hcomStop: () => {} }).hcom[0].name, 'claudelead');
    writeFileSync(join(ended, 'goal-epochs.json'), JSON.stringify({ starling: { startedAt: '2026-12-06T03:00:00Z' } }));
    assert.throws(() => stopBird({ runtimeDir: ended, handle: 'claudelead', roster: leadRoster, dryRun: true, hcomStop: () => {} }), /leads swarm starling/, 'an epoch without goalKey too');

    // Another bird on the same fresh install is not affected.
    const peer = stopBird({ runtimeDir: dir, handle: 'tula', roster, dryRun: true, hcomStop: () => {} });
    assert.deepEqual([peer.swarm, peer.hcom.map(row => row.name)], ['release', ['release-tula']]);
  } finally {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  }
}

// lark's nit: hcom stop and the unbind are global, so the plan and receipt name every swarm the bird leaves.
{
  const dir = runtime();
  try {
    // One untagged row and one binding, in release and council: stopping it "in release" takes it out of both.
    const shared = stopBird({ runtimeDir: dir, handle: 'releaseagy1', swarm: 'release', roster, dryRun: true, hcomStop: () => {} });
    assert.deepEqual([shared.swarm, shared.leaves, shared.stays], ['release', ['council', 'release'], []]);
    // A separate row per swarm: only the named swarm's row stops, and the other swarm keeps the bird.
    const twoRows = [...roster, { name: 'release-mira', base_name: 'mira', tag: 'release', tool: 'claude', status: 'listening' }];
    const own = planBirdStop({ handle: 'mira', swarm: 'council', roster: twoRows, sessions, swarms, members });
    assert.deepEqual([own.rows, own.leaves, own.stays], [['council-mira'], ['council'], ['release']]);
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
      err => /@claudelead leads swarm release/.test(String(err.stderr)));
    // The home lead, known only from runtime/swarm-lead.json, is refused through the CLI too, and hcom is not asked to stop it.
    writeFileSync(join(run, 'swarm-lead.json'), JSON.stringify({ handle: 'orion' }));
    assert.throws(() => execFileSync(process.execPath, ['starling', 'stop', '@orion'], { cwd: root, env, encoding: 'utf8', stdio: 'pipe', timeout: 20000 }),
      err => /@orion leads swarm starling/.test(String(err.stderr)));
    assert.equal(readFileSync(calls, 'utf8').includes('"orion"'), false, 'no hcom stop for the home lead');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
// Archiving on stop: skipped on dryRun, best-effort when credentials exist (hook and real HTTP path).
{
  const dir = runtime();
  try {
    const seen = [];
    const dry = stopBird({
      runtimeDir: dir, handle: 'releaseagy1', swarm: 'release', roster, dryRun: true, env: {},
      hcomStop: () => {},
      archiveConversation: args => { seen.push(args); return { ok: true }; },
    });
    assert.equal(dry.dryRun, true);
    assert.equal(seen.length, 0, 'dryRun never archives');

    const ok = stopBird({
      runtimeDir: dir, handle: 'releaseagy1', swarm: 'release', roster, env: {},
      hcomStop: () => {},
      archiveConversation: args => { seen.push(args); return { ok: true }; },
    });
    assert.equal(seen.length, 1);
    assert.deepEqual(seen[0].conversationId, '53d8e9c9-conv');
    assert.deepEqual(seen[0].tags, ['starling-worker', 'swarm:release']);
    assert.deepEqual(ok.antigravity, { conversationId: '53d8e9c9-conv', unbound: true, conversationTouched: true, archived: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // Failure in archiveConversation is best-effort: still unbinds cleanly.
  const failDir = runtime();
  try {
    const bad = stopBird({
      runtimeDir: failDir, handle: 'releaseagy1', swarm: 'release', roster, env: {},
      hcomStop: () => {},
      archiveConversation: () => ({ ok: false, error: 'HTTP 500' }),
    });
    assert.deepEqual(bad.antigravity, { conversationId: '53d8e9c9-conv', unbound: true, conversationTouched: false, archived: false, archiveError: 'HTTP 500' });
    assert.equal(Object.keys(JSON.parse(readFileSync(join(failDir, 'antigravity-sessions.json'), 'utf8'))).includes('releaseagy1'), false);
  } finally {
    rmSync(failDir, { recursive: true, force: true });
  }

  // End-to-end synchronous UpdateConversation POST via runtime/agy-ls-env.json against a separate-process stub LS.
  const liveDir = runtime();
  const fakeHome = mkdtempSync(join(tmpdir(), 'bird-stop-home-ls-'));
  const reqLog = join(liveDir, 'reqs.jsonl');
  const stub = execFile(process.execPath, ['-e', `
    const { appendFileSync } = require('node:fs');
    const { createServer } = require('node:http');
    const s = createServer((req, res) => {
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', () => {
        appendFileSync(${JSON.stringify(reqLog)}, JSON.stringify({ url: req.url, token: req.headers['x-antigravity-csrf-token'], body: JSON.parse(body) }) + '\\n');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: '53d8e9c9-conv' }));
      });
    });
    s.listen(0, '127.0.0.1', () => console.log(s.address().port));
  `]);
  const [portChunk] = await once(stub.stdout, 'data');
  const port = Number(String(portChunk).trim());
  try {
    writeFileSync(join(liveDir, 'agy-ls-env.json'), JSON.stringify({
      lsAddress: `127.0.0.1:${port}`,
      csrfToken: 'stop-tok',
      projectId: 'proj-stop',
    }));
    const receipt = stopBird({
      runtimeDir: liveDir, handle: 'releaseagy1', swarm: 'release', roster, env: {}, home: fakeHome,
      hcomStop: () => {},
    });
    assert.deepEqual(receipt.antigravity, { conversationId: '53d8e9c9-conv', unbound: true, conversationTouched: true, archived: true });
    const reqs = readFileSync(reqLog, 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(reqs.length, 1);
    assert.equal(reqs[0].url, '/product.v1.ConversationService/UpdateConversation');
    assert.equal(reqs[0].token, 'stop-tok');
    assert.deepEqual(reqs[0].body, {
      conversationId: '53d8e9c9-conv',
      annotations: { archived: true, tags: ['starling-worker', 'swarm:release'] },
    });
  } finally {
    stub.kill('SIGKILL');
    rmSync(liveDir, { recursive: true, force: true });
    rmSync(fakeHome, { recursive: true, force: true });
  }
}

console.log('BIRD_STOP_OK');
