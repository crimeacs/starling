// C1: Claude Code birds' weekly and 5-hour limits, from the status-line command Starling gives them.
// Run: node --test validation/claude-limits.test.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { accountKey, limitsRecord, ownStatusLineCommand, runChained, userStatusLineCommand, writeLimits } from '../bridge/claude-statusline.mjs';
import { CLAUDE_NO_SUBSCRIPTION, claudeLimitsCapacity, createClaudeCapacityReader } from '../bridge/swarm-capacity.mjs';
import { claudeStatusLineSettings, scaleClaudeArgv } from '../bridge/spawn-launch.mjs';
import { createOrchestration } from '../bridge/orchestration.mjs';
import { weeklyCapacityLabel } from '../ui/swarm-ui.mjs';

const SCRIPT = fileURLToPath(new URL('../bridge/claude-statusline.mjs', import.meta.url));
const NOW = Date.parse('2026-12-06T12:00:00Z');
const KEY_A = 'a'.repeat(64);
const KEY_B = 'b'.repeat(64);
const inHours = h => Math.floor((NOW + h * 3600_000) / 1000);
const tmp = t => { const dir = mkdtempSync(join(tmpdir(), 'starling-claude-limits-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };
const statusInput = (over = {}) => ({
  session_id: 'a1b2c3d4-0000-4000-8000-000000000001',
  transcript_path: '/work/someone/.claude/projects/x/a1b2.jsonl',
  cwd: '/work/someone/secret-project',
  model: { id: 'claude-opus-5-5', display_name: 'Opus' },
  cost: { total_api_duration_ms: 2300 },
  rate_limits: { five_hour: { used_percentage: 12.5, resets_at: inHours(3) }, seven_day: { used_percentage: 31, resets_at: inHours(90) } },
  ...over,
});

function runScript(input, env) {
  return new Promise(done => {
    const child = spawn(process.execPath, [SCRIPT], { env: { PATH: process.env.PATH, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', c => { out += c; });
    child.stderr.on('data', c => { err += c; });
    child.on('close', code => done({ code, out, err }));
    child.stdin.end(typeof input === 'string' ? input : JSON.stringify(input));
  });
}

test('parse: only the limit windows and a time are recorded, never the prompt context', () => {
  const rec = limitsRecord(statusInput(), NOW);
  assert.equal(rec.sessionId, 'a1b2c3d4-0000-4000-8000-000000000001');
  assert.deepEqual(rec.record, {
    five_hour: { used_percentage: 12.5, resets_at: inHours(3) },
    seven_day: { used_percentage: 31, resets_at: inHours(90) },
    spend_limit: null,
    at: '2026-12-06T12:00:00.000Z',
  });
  assert.doesNotMatch(JSON.stringify(rec.record), /someone|transcript|cwd|secret/);
  assert.equal(limitsRecord(statusInput({ session_id: '../../etc/passwd' }), NOW), null, 'a session id is a file name: anything else is refused');
  assert.equal(limitsRecord(statusInput({ rate_limits: undefined, cost: { total_api_duration_ms: 0 } }), NOW), null, 'before the first API response nothing is known');
  const apiKey = limitsRecord(statusInput({ rate_limits: undefined }), NOW);
  assert.deepEqual([apiKey.record.five_hour, apiKey.record.seven_day, apiKey.record.spend_limit], [null, null, null], 'an answered session with no rate_limits is recorded as such');
  assert.equal(limitsRecord(statusInput({ rate_limits: { seven_day: { used_percentage: 140 } } }), NOW).record.seven_day, null, 'an out-of-range window is dropped');
  assert.equal(limitsRecord('not json', NOW), null);
});

test('atomic write: temp file then rename, no leftovers; a known window is not erased by an empty render', t => {
  const dir = join(tmp(t), 'claude-limits');
  const { sessionId, record } = limitsRecord(statusInput(), NOW);
  const file = writeLimits(dir, sessionId, record);
  assert.deepEqual(readdirSync(dir), [`${sessionId}.json`]);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), record);
  writeLimits(dir, sessionId, { five_hour: null, seven_day: null, spend_limit: null, at: new Date(NOW + 60_000).toISOString() });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), record, 'Claude drops a window after resets_at; the reader handles that, the file keeps it');
  writeLimits(dir, sessionId, { ...record, seven_day: { used_percentage: 40, resets_at: inHours(80) } });
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).seven_day.used_percentage, 40);
  assert.deepEqual(readdirSync(dir), [`${sessionId}.json`], 'no .tmp file is left behind');
});

test('chain: the user\'s status line gets the same input; a hung one is killed at the 2 s deadline', async t => {
  assert.equal(await runChained('cat', '{"x":1}'), '{"x":1}');
  const started = Date.now();
  const out = await runChained('echo early; sleep 30 & sleep 30', '{}', { timeoutMs: 400 });
  assert.equal(out, 'early\n');
  assert.ok(Date.now() - started < 1500, `deadline is wall-clock, background children included (${Date.now() - started} ms)`);
  // The shell has already exited in both of these; only its background child holds the pipe open.
  const orphans = () => { try { return execFileSync('pgrep', ['-f', 'sleep 37.5'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean); } catch { return []; } };
  assert.deepEqual(orphans(), [], 'no stray sleep 37.5 before the probe');
  for (const command of ['echo early; sleep 37.5 &', '(sleep 37.5 &)']) {
    await runChained(command, '{}', { timeoutMs: 300 });
    await new Promise(done => setTimeout(done, 150));
    const left = orphans();
    for (const pid of left) try { process.kill(Number(pid), 'SIGKILL'); } catch {}
    assert.deepEqual(left, [], `no orphan after ${JSON.stringify(command)}: the process group is killed even though the shell exited`);
  }

  const home = tmp(t);
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'my-line --fancy' } }));
  assert.equal(userStatusLineCommand(join(home, 'settings.json')), 'my-line --fancy');
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: "node '/x/bridge/claude-statusline.mjs'" } }));
  assert.equal(userStatusLineCommand(join(home, 'settings.json')), '', 'never chains to itself');
  assert.equal(userStatusLineCommand(join(home, 'missing.json')), '');
});

test('chain: a trusted project\'s local, then shared, status line comes before the user\'s; an untrusted one never runs', t => {
  const root = realpathSync(tmp(t));
  const config = join(root, 'config');
  const project = join(root, 'project');
  mkdirSync(config);
  mkdirSync(join(project, '.claude'), { recursive: true });
  const line = (file, command) => writeFileSync(file, JSON.stringify({ statusLine: { type: 'command', command } }));
  line(join(config, 'settings.json'), 'user-line');
  line(join(project, '.claude', 'settings.json'), 'project-line');
  line(join(project, '.claude', 'settings.local.json'), 'local-line');
  const env = { CLAUDE_CONFIG_DIR: config };
  const trust = trusted => writeFileSync(join(config, '.claude.json'), JSON.stringify({ projects: { [project]: { hasTrustDialogAccepted: trusted } } }));
  trust(true);
  assert.equal(ownStatusLineCommand(project, { env }), 'local-line');
  rmSync(join(project, '.claude', 'settings.local.json'));
  assert.equal(ownStatusLineCommand(project, { env }), 'project-line');
  trust(false);
  assert.equal(ownStatusLineCommand(project, { env }), 'user-line', 'an untrusted folder\'s settings are not Claude\'s, so not chained');
  rmSync(join(config, '.claude.json'));
  assert.equal(ownStatusLineCommand(project, { env }), 'user-line', 'no trust record at all: the user\'s line');
  assert.equal(ownStatusLineCommand(undefined, { env }), 'user-line');
});

test('script: records the file, prints the user\'s own line, never writes stderr', async t => {
  const root = tmp(t);
  const limits = join(root, 'runtime', 'claude-limits');
  const config = join(root, 'claude');
  mkdirSync(config);
  writeFileSync(join(config, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: "sed 's/.*/mine/'" } }));
  const env = { STARLING_CLAUDE_LIMITS_DIR: limits, CLAUDE_CONFIG_DIR: config };
  const chained = await runScript(statusInput(), env);
  assert.deepEqual([chained.code, chained.out, chained.err], [0, 'mine', '']);
  const saved = JSON.parse(readFileSync(join(limits, 'a1b2c3d4-0000-4000-8000-000000000001.json'), 'utf8'));
  assert.equal(saved.seven_day.used_percentage, 31);
  assert.equal(saved.account, createHash('sha256').update(realpathSync(config)).digest('hex'), 'the account key is the sha256 of the config folder');
  assert.equal(saved.account, accountKey({ CLAUDE_CONFIG_DIR: config }));
  assert.ok(!JSON.stringify(saved).includes(config) && !JSON.stringify(saved).includes(root), 'the path itself is never written');
  assert.notEqual(accountKey({ CLAUDE_CONFIG_DIR: join(root, 'other') }), saved.account, 'another config folder is another account');

  rmSync(join(config, 'settings.json'));
  const plain = await runScript(statusInput(), env);
  assert.deepEqual([plain.code, plain.err], [0, '']);
  assert.match(plain.out, /^\[Opus\] 5h 88% left · week 69% left\n$/);
  const garbage = await runScript('{"session_id":', env);
  assert.deepEqual([garbage.code, garbage.err], [0, ''], 'malformed input: still exit 0 and silent');
});

test('reader: weekly limit, 5-hour window, exhaustion, reset and API-key sessions', () => {
  const record = limitsRecord(statusInput(), NOW).record;
  assert.deepEqual(claudeLimitsCapacity(record, NOW), {
    state: 'available', weeklyRemainingPct: 69, resetsAt: new Date(inHours(90) * 1000).toISOString(),
    fiveHourRemainingPct: 88, fiveHourResetsAt: new Date(inHours(3) * 1000).toISOString(),
    observedAt: '2026-12-06T12:00:00.000Z', source: 'Claude Code status line',
  });
  const fiveFull = claudeLimitsCapacity({ ...record, five_hour: { used_percentage: 100, resets_at: inHours(2) } }, NOW);
  assert.equal(fiveFull.state, 'exhausted', 'a full 5-hour window stops the bird too');
  assert.equal(fiveFull.resetsAt, new Date(inHours(2) * 1000).toISOString(), 'and the reset shown is the window that blocks');
  const afterReset = claudeLimitsCapacity(record, NOW + 4 * 3600_000);
  assert.equal(afterReset.fiveHourRemainingPct, undefined, 'a window past resets_at is dropped');
  assert.equal(afterReset.weeklyRemainingPct, 69);
  assert.equal(claudeLimitsCapacity(record, NOW + 91 * 3600_000).state, 'unknown', 'both windows past their reset: unknown, never a stale number');
  const apiKey = claudeLimitsCapacity({ five_hour: null, seven_day: null, spend_limit: null, at: record.at }, NOW);
  assert.equal(apiKey.state, 'unknown');
  assert.equal(apiKey.reason, CLAUDE_NO_SUBSCRIPTION);
});

test('reader: own session first; a fresher session of the account wins the weekly number and says so', t => {
  const dir = tmp(t);
  const write = (id, used, minutesAgo) => writeFileSync(join(dir, `${id}.json`), JSON.stringify({
    five_hour: null, seven_day: { used_percentage: used, resets_at: inHours(90) }, spend_limit: null,
    at: new Date(NOW - minutesAgo * 60_000).toISOString(), account: KEY_A,
  }));
  write('own', 30, 5);
  write('other', 33, 1);
  const read = createClaudeCapacityReader(dir);
  assert.deepEqual([read('own', NOW).weeklyRemainingPct, read('own', NOW).source], [70, 'Claude Code status line'], 'own file within 10 minutes of the freshest: own');
  write('other', 45, 0);
  write('own', 30, 120);
  const later = createClaudeCapacityReader(dir)('own', NOW);
  assert.deepEqual([later.weeklyRemainingPct, later.source], [55, 'Claude Code status line (another session)']);
  assert.equal(createClaudeCapacityReader(dir)('no-file-yet', NOW).state, 'unknown', 'a bird with no file yet has no account key, so it borrows nothing');
  writeFileSync(join(dir, 'apikey.json'), JSON.stringify({ five_hour: null, seven_day: null, spend_limit: null, at: new Date(NOW).toISOString() }));
  assert.equal(createClaudeCapacityReader(dir)('apikey', NOW).reason, CLAUDE_NO_SUBSCRIPTION, 'an API-key session does not borrow a subscription number');
  assert.equal(createClaudeCapacityReader(join(dir, 'missing'))('own', NOW).state, 'unknown');
});

test('reader: two accounts never lend to each other; keyless records never lend (wren #19888)', t => {
  const dir = tmp(t);
  const put = (id, record) => writeFileSync(join(dir, `${id}.json`), JSON.stringify({ five_hour: null, seven_day: null, spend_limit: null, ...record }));
  // wren's probe: account A's bird a1 last rendered 20 min ago with 70% of the week left; account B's bird b1
  // rendered just now with its 5-hour window full.
  put('a1', { seven_day: { used_percentage: 30, resets_at: inHours(90) }, at: new Date(NOW - 20 * 60_000).toISOString(), account: KEY_A });
  put('b1', { five_hour: { used_percentage: 100, resets_at: inHours(2) }, seven_day: { used_percentage: 80, resets_at: inHours(90) }, at: new Date(NOW).toISOString(), account: KEY_B });
  const a1 = createClaudeCapacityReader(dir)('a1', NOW);
  assert.deepEqual([a1.state, a1.weeklyRemainingPct, a1.source], ['available', 70, 'Claude Code status line'],
    `account A must not read account B's exhausted 5-hour window: ${JSON.stringify(a1)}`);
  assert.equal(createClaudeCapacityReader(dir)('b1', NOW).state, 'exhausted', 'B itself is exhausted');
  // The same account still lends, as before.
  put('a2', { seven_day: { used_percentage: 50, resets_at: inHours(90) }, at: new Date(NOW).toISOString(), account: KEY_A });
  const borrowed = createClaudeCapacityReader(dir)('a1', NOW);
  assert.deepEqual([borrowed.weeklyRemainingPct, borrowed.source], [50, 'Claude Code status line (another session)']);
  // A keyless record (written before this change, or by anything else) neither lends nor borrows.
  put('old', { seven_day: { used_percentage: 99, resets_at: inHours(90) }, at: new Date(NOW + 60_000).toISOString() });
  assert.equal(createClaudeCapacityReader(dir)('a1', NOW).weeklyRemainingPct, 50, 'a keyless record never lends');
  put('k0', { seven_day: { used_percentage: 10, resets_at: inHours(90) }, at: new Date(NOW - 60 * 60_000).toISOString() });
  const keyless = createClaudeCapacityReader(dir)('k0', NOW);
  assert.deepEqual([keyless.weeklyRemainingPct, keyless.source], [90, 'Claude Code status line'], 'a keyless bird reads only its own file');
});

test('label: 5-hour window, "as of" when older than 6 h, API-key text', () => {
  const record = limitsRecord(statusInput(), NOW).record;
  const label = (capacity, now = NOW) => weeklyCapacityLabel({ capacity, provider: 'Claude Code' }, now);
  const fresh = label(claudeLimitsCapacity(record, NOW), NOW + 60_000);
  assert.match(fresh, /^69% of weekly limit left · 5-hour window 88% left · Resets .+ · From Claude Code status line · 1m ago$/);
  const stale = label(claudeLimitsCapacity(record, NOW + 7 * 3600_000), NOW + 7 * 3600_000);
  assert.match(stale, /^69% of weekly limit left as of 7h ago · Resets /);
  assert.doesNotMatch(stale, /· 7h ago/, 'the age is said once');
  assert.equal(label(claudeLimitsCapacity({ five_hour: null, seven_day: null, spend_limit: null, at: record.at }, NOW)), CLAUDE_NO_SUBSCRIPTION);
  assert.equal(label({ state: 'unknown', weeklyRemainingPct: null }), 'Weekly limit unreported by Claude Code', 'no file: today\'s text');
});

test('launch: one --settings JSON whose status line is this script, shell-quoted', () => {
  const settings = JSON.parse(claudeStatusLineSettings("/srv/it's here", '/usr/bin/node'));
  assert.deepEqual(Object.keys(settings), ['statusLine']);
  assert.equal(settings.statusLine.type, 'command');
  assert.equal(settings.statusLine.command, `'/usr/bin/node' '/srv/it'\\''s here/bridge/claude-statusline.mjs'`);
  assert.equal(settings.statusLine.refreshInterval, undefined);
});

test('scale-up: the board\'s "add a Claude bird" argv carries the status-line --settings', () => {
  const argv = scaleClaudeArgv({ root: '/srv/starling', dir: '/work/app', tagArgs: ['--tag', 'captest'], extra: ['--model', 'claude-haiku-5-5'], nodePath: '/usr/bin/node' });
  assert.deepEqual(argv.slice(0, 9), ['hcom', '1', 'claude', '--headless', '--tag', 'captest', '--dir', '/work/app', '--json']);
  assert.deepEqual(argv.slice(9, 11), ['--model', 'claude-haiku-5-5']);
  const at = argv.indexOf('--settings');
  assert.ok(at > 0, `scale-up argv has --settings: ${JSON.stringify(argv)}`);
  assert.equal(argv[at + 1], claudeStatusLineSettings('/srv/starling', '/usr/bin/node'));
  assert.equal(argv.filter(a => a === '--settings').length, 1);
});

test('weekly limit from status line reaches a Claude bird on the board', t => {
  const runtimeDir = tmp(t);
  mkdirSync(join(runtimeDir, 'claude-limits'));
  const at = new Date(Date.now() - 60_000).toISOString();
  writeFileSync(join(runtimeDir, 'claude-limits', 'claude-peer.json'), JSON.stringify({
    five_hour: { used_percentage: 20, resets_at: Math.floor(Date.now() / 1000) + 3600 },
    seven_day: { used_percentage: 31, resets_at: Math.floor(Date.now() / 1000) + 86400 }, spend_limit: null, at,
  }));
  const orch = createOrchestration({
    runtimeDir, getRegistry: () => ({ swarms: {} }), getNativeStatus: () => null, refresh: () => {},
    dispatch: async () => ({ event_id: 1, delivered_to: [] }),
  });
  const swarm = 'claude-limits-fixture';
  const entry = {
    id: swarm, goal: { startedAt: new Date().toISOString() }, model: { agents: [{ id: 'starling/remo' }] },
    stage: { agents: [{ id: 'starling/remo', sessionId: 'claude-peer', model: 'claude-opus-5-5', state: 'listening' }] },
  };
  const descriptor = {
    id: swarm, events: [], sessions: {},
    roster: [{ tag: swarm, base_name: 'remo', name: `${swarm}-remo`, tool: 'claude', session_id: 'claude-peer', status: 'listening' }],
  };
  orch.project([entry], [descriptor], () => true);
  const capacity = entry.stage.agents[0].capacity;
  assert.equal(capacity.weeklyRemainingPct, 69, `weekly limit from status line: ${JSON.stringify(capacity)}`);
  assert.equal(capacity.fiveHourRemainingPct, 80);
  assert.equal(capacity.source, 'Claude Code status line');
  assert.equal(entry.model.agents[0].capacity.weeklyRemainingPct, 69, 'the model the Inspector reads agrees');
});

test('scale-up: the server launches board-added Claude birds through scaleClaudeArgv', () => {
  const server = readFileSync(fileURLToPath(new URL('../bridge/live-starling-server.mjs', import.meta.url)), 'utf8');
  const scale = server.slice(server.indexOf("url.pathname === '/api/scale'"));
  const claudeBranch = scale.slice(0, scale.indexOf("provider === 'codex'"));
  assert.match(claudeBranch, /execFileAsync\(\s*HCOM_ENV,\s*scaleClaudeArgv\(\{ root: ROOT, dir: scaleDir, tagArgs: scaleTagArgs, extra \}\)/,
    'the /api/scale Claude launch passes scaleClaudeArgv(...) as its argv');
  assert.doesNotMatch(claudeBranch, /'hcom', '1', 'claude'/, 'no second, hand-built Claude argv that could miss the status line');
});
