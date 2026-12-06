import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { isCodexQuotaExhausted, journalIndex, runClaude, runCodex, runSwarmRetro } from '../bridge/swarm-retro.mjs';

const swarmId = 'retro-fixture';
const goal = { full: 'Review the queue latency', startedAt: '2026-12-04T00:00:00Z' };

test('retro reads the full bounded goal, rejects failed review, and commits a proposal only on its branch', async t => {
  const root = mkdtempSync(join(tmpdir(), 'starling-retro-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-b', 'main');
  git('config', 'user.name', 'Starling Fixture');
  git('config', 'user.email', 'fixture@starling.local');
  writeFileSync(join(root, '.gitignore'), '/runtime/\n/.worktrees/\n');
  const room = join(root, 'PROJECT_ROOM.md');
  writeFileSync(room, `# Fixture\n\n## Goal\n${goal.full}\n`);
  git('add', '--', '.gitignore', 'PROJECT_ROOM.md');
  git('commit', '-m', 'Fixture baseline');
  const baseline = git('rev-parse', 'HEAD');
  const runtimeDir = join(root, 'runtime');
  mkdirSync(runtimeDir);
  writeFileSync(join(runtimeDir, 'swarms.json'), JSON.stringify({ defaultSwarmId: 'starling', swarms: { [swarmId]: {
    id: swarmId, goal: goal.full, directory: root, roomFile: room, handles: ['worker'],
  } } }));
  const activity = Array.from({ length: 2502 }, (_, i) => ({
    id: i + 2, type: 'status', instance: `${swarmId}-worker`, ts: '2026-12-04T00:01:00Z',
    data: { status: 'active', context: 'tool:fixture' },
  }));
  const events = [
    { ...activity[0], id: 1, ts: '2026-12-03T23:59:00Z' },
    ...activity,
    { ...activity[0], id: 2504, instance: 'other-foreign' },
    { ...activity[0], id: 2505 },
  ];
  writeFileSync(join(runtimeDir, 'journal-stream.jsonl'), events.map(value => JSON.stringify(value)).join('\n') + '\n');
  const params = {
    root, runtimeDir, swarmId, goal, through: 2504, model: 'fixture-model', sessions: {},
    roster: [
      { name: `${swarmId}-worker`, base_name: 'worker', tag: swarmId, directory: root, tool: 'claude', status: 'active' },
      { name: 'other-foreign', base_name: 'foreign', tag: 'other', tool: 'codex', status: 'active' },
    ],
  };
  await assert.rejects(runSwarmRetro({
    ...params,
    review: async () => { throw new Error('reviewer unavailable'); },
  }), /reviewer unavailable/);
  assert.equal(git('rev-parse', 'HEAD'), baseline);
  let calls = 0;
  const result = await runSwarmRetro({
    ...params,
    review: async ({ prompt, output, worktree, model }) => {
      calls++;
      assert.equal(model, 'fixture-model');
      assert.match(worktree, /\.worktrees\/retro-/);
      const path = /journal at ([^\n]+\.jsonl)\./.exec(prompt)?.[1];
      assert.ok(path);
      const rows = readFileSync(path, 'utf8').trim().split('\n').map(JSON.parse);
      assert.equal(rows.length, 2502);
      assert.equal(rows[0].id, 2);
      assert.equal(rows.at(-1).id, 2503);
      assert.ok(rows.every(row => row.instance === `${swarmId}-worker`));
      // The pre-parsed index: one line per record, in journal order, next to the journal.
      const summary = join(dirname(path), 'summary.txt');
      assert.equal(/index of all 2502 records is pre-parsed at ([^\n;]+summary\.txt);/.exec(prompt)?.[1], summary);
      assert.doesNotMatch(prompt, /Parse the journal locally/, 'a reviewer without a shell cannot parse the journal itself');
      assert.equal(statSync(summary).mode & 0o777, 0o600);
      const index = readFileSync(summary, 'utf8');
      assert.ok(index.endsWith('\n'));
      const lines = index.slice(0, -1).split('\n');
      assert.equal(lines.length, 2502);
      lines.forEach((line, i) => assert.ok(line.startsWith(`#${i + 2} 2026-12-04T00:01:00Z ${swarmId}-worker status tool:fixture `), line));
      assert.equal(lines[0], `#2 2026-12-04T00:01:00Z ${swarmId}-worker status tool:fixture active`);
      assert.match(lines.at(-1), /^#2503 /);
      writeFileSync(output, '## Change proposed\n\nCheck the first event at #2 and the final event at #2503.\n');
    },
  });
  assert.match(result.branch, /^bird\/retro-retro-fixture-/);
  assert.equal(result.events, 2502);
  assert.equal(result.through, 2504);
  assert.equal(git('rev-parse', result.branch), result.commit);
  assert.equal(git('rev-parse', 'HEAD'), baseline);
  const tracked = git('show', '--name-only', '--format=', result.commit).split('\n');
  assert.equal(tracked.length, 1);
  assert.match(tracked[0], /^docs\/retrospectives\/retro-fixture-.*\.md$/);
  assert.match(git('show', `${result.commit}:${tracked[0]}`), /first event at #2 and the final event at #2503/);
  assert.deepEqual(await runSwarmRetro({ ...params, review: async () => { calls++; } }), result);
  assert.equal(calls, 1);
});

test('CLI completion waits for the fresh reviewer and leaves the goal open if review fails', { timeout: 16000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'starling-retro-cli-'));
  const source = fileURLToPath(new URL('..', import.meta.url));
  const runtime = join(root, 'runtime');
  const binDir = join(runtime, 'bin');
  mkdirSync(binDir, { recursive: true });
  for (const path of ['starling', 'adapter', 'bridge', 'git']) cpSync(join(source, path), join(root, path), { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-b', 'main');
  git('config', 'user.name', 'Starling Fixture');
  git('config', 'user.email', 'fixture@starling.local');
  writeFileSync(join(root, '.gitignore'), '/runtime/\n/.worktrees/\n');
  const room = join(root, 'PROJECT_ROOM.md');
  writeFileSync(room, `# Fixture\n\n## Goal\n${goal.full}\n`);
  git('add', '--', '.gitignore', 'PROJECT_ROOM.md');
  git('commit', '-m', 'Fixture baseline');
  writeFileSync(join(runtime, 'goal-epochs.json'), JSON.stringify({ [swarmId]: { startedAt: goal.startedAt, gen: 1 } }));
  writeFileSync(join(runtime, 'swarms.json'), JSON.stringify({ swarms: { [swarmId]: {
    id: swarmId, directory: root, roomFile: room, goal: goal.full, handles: ['worker', 'helper'],
    lead: { handle: 'lead', provider: 'CLI' },
  } } }));
  // M1 (c): worker shares a FINDING (#2) and cites it itself (#3); helper builds on it (#4); the lead
  // routing it (#5) is not a bird building on it.
  const said = (id, instance, from, text) => ({ id, ts: `2026-12-04T00:0${id}:00Z`, type: 'message', instance,
    data: { from, text, thread: 'latency', intent: 'inform', delivered_to: ['lead'], mentions: ['lead'], sender_kind: 'instance' } });
  writeFileSync(join(runtime, 'journal-stream.jsonl'), [{
    id: 1, ts: '2026-12-04T00:01:00Z', type: 'status', instance: `${swarmId}-worker`,
    data: { status: 'active', context: 'tool:fixture' },
  },
  said(2, `${swarmId}-worker`, 'worker', 'FINDING: the queue waits 2 s per batch [evidence: bench/latency.log line 40]'),
  said(3, `${swarmId}-worker`, 'worker', 'Following up on my own #2.'),
  said(4, `${swarmId}-helper`, 'helper', 'Cut the batch wait, per #2.'),
  said(5, 'lead', 'lead', 'Routing #2 to everyone who batches.'),
  ].map(row => JSON.stringify(row)).join('\n') + '\n');
  writeFileSync(join(binDir, 'hcom'), `#!/usr/bin/env node
  console.log(${JSON.stringify(JSON.stringify([
    { name: `${swarmId}-worker`, base_name: 'worker', tag: swarmId, directory: root, tool: 'claude', status: 'listening' },
    { name: `${swarmId}-helper`, base_name: 'helper', tag: swarmId, directory: root, tool: 'codex', status: 'listening' },
  ]))});
  `, { mode: 0o755 });
  writeFileSync(join(binDir, 'codex'), `#!/usr/bin/env node
  const { writeFileSync, existsSync } = require('node:fs');
  if (existsSync(process.env.STARLING_RETRO_FIXTURE_FAIL)) process.exit(7);
  if (process.argv[2] !== 'exec' || process.argv[process.argv.indexOf('--sandbox') + 1] !== 'read-only') process.exit(8);
  process.stdin.on('data', () => process.exit(9));
  process.stdin.on('end', () => {
    writeFileSync(process.argv[process.argv.indexOf('-o') + 1], '## Fixture retrospective\\nReview event #1.\\n');
  });
  process.stdin.resume();
  `, { mode: 0o755 });
  const stage = { lifecycle: { state: 'live', complete: true }, board: [{ id: 'verified', lane: 'done' }], work: { requests: [] } };
  const bridge = createServer((_req, res) => res.end(JSON.stringify({
    cursor: 5, defaultSwarmId: swarmId, goal, stage, model: { agents: [] }, swarms: [{ id: swarmId, goal, stage }],
  })));
  bridge.listen(0, '127.0.0.1');
  await once(bridge, 'listening');
  t.after(async () => {
    await new Promise(resolve => bridge.close(resolve));
    rmSync(root, { recursive: true, force: true });
  });
  const failureFlag = join(runtime, 'reviewer-fails');
  writeFileSync(failureFlag, '');
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('ANTIGRAVITY_'))),
    STARLING_PORT: String(bridge.address().port),
    PATH: binDir + ':' + process.env.PATH,
    STARLING_RETRO_FIXTURE_FAIL: failureFlag,
  };
  const exec = promisify(execFile);
  const end = (...args) => exec(process.execPath, ['starling', 'end', '--swarm', swarmId, ...args], { cwd: root, env, timeout: 10000 });
  stage.lifecycle = { state: 'live', complete: false, awaitingIntegration: true, hint: 'Ask @worker to run the combined acceptance check.' };
  await assert.rejects(end(), /Ask @worker to run the combined acceptance check/);
  assert.equal(existsSync(join(runtime, 'swarm-ends.json')), false, 'Done cards alone cannot close the goal');
  stage.lifecycle = { state: 'live', complete: true };
  await assert.rejects(end());
  assert.equal(existsSync(join(runtime, 'swarm-ends.json')), false);
  rmSync(failureFlag);
  const receipt = JSON.parse((await end()).stdout);
  assert.equal(receipt.ended, true);
  assert.equal(receipt.retrospective.events, 5, 'the lead\'s citation is in the goal journal');
  assert.match(readFileSync(receipt.retrospective.proposal, 'utf8'), /Fixture retrospective/);
  // Discoveries that traveled: one finding, cited by another bird; the author's own citation and the lead's do not count.
  for (const d of [receipt.discoveries, receipt.retrospective.discoveries]) {
    assert.deepEqual([d.findings, d.traveled, d.guesses], [1, 1, 0]);
    assert.deepEqual(d.items[0].traveledTo, ['helper']);
    assert.deepEqual(d.items[0].references.map(r => r.via), ['message #4']);
  }
  assert.match(readFileSync(receipt.retrospective.proposal, 'utf8'), /Discoveries that traveled: 1 of 1 finding/);
  assert.equal(git('branch', '--show-current'), 'main');
  assert.ok(existsSync(join(runtime, 'swarm-ends.json')));

  await end('--undo');
  stage.lifecycle = { state: 'live', complete: false, awaitingIntegration: true, hint: 'Ask @worker to run the combined acceptance check.' };
  await assert.rejects(end('--reason', 'abandon', '--with-retro'), /Ask @worker to run the combined acceptance check/);
  await assert.rejects(exec(process.execPath, ['starling', 'retro', '--swarm', swarmId], { cwd: root, env, timeout: 10000 }),
    /Ask @worker to run the combined acceptance check/);
  const abandoned = JSON.parse((await end('--reason', 'abandon')).stdout);
  assert.equal(abandoned.ended, true);
  assert.equal(abandoned.record.reason, 'abandon · ended without the combined check');
  assert.equal(abandoned.retrospective, undefined);
});

// The fixture reviewer is two node processes started one after the other, and the deadline runs
// from the first spawn. On a loaded machine (load avg ~30) node alone can take most of 700 ms to
// start, so the reviewer was killed before it could install its SIGTERM handler or start its child.
// Budgets are scaled from node's measured start time here and now; the assertions are unchanged.
function nodeStartMs() {
  // The fixture's own shape: a node process that starts a second node process.
  const nested = "require('node:child_process').execFileSync(process.execPath, ['-e', 'process.on(\"SIGTERM\", () => {})'])";
  let worst = 0;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    execFileSync(process.execPath, ['-e', nested], { stdio: 'ignore' });
    worst = Math.max(worst, performance.now() - t0);
  }
  return Math.ceil(worst);
}
const START_MS = process.platform === 'win32' ? 0 : nodeStartMs(); // both starts, worst of 3
const DEADLINE_MS = Math.max(700, 3 * START_MS);
const GRACE_MS = Math.max(200, START_MS);
const CHILD_ALIVE_MS = Math.max(1400, DEADLINE_MS + GRACE_MS); // past SIGKILL, from the child's own start

test('the reviewer launcher enforces its deadline against a stubborn subprocess group', {
  skip: process.platform === 'win32', timeout: Math.max(6000, 3 * (DEADLINE_MS + GRACE_MS + CHILD_ALIVE_MS)),
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'starling-retro-deadline-'));
  const previousPath = process.env.PATH;
  process.env.PATH = root + ':' + previousPath;
  t.after(() => {
    process.env.PATH = previousPath;
    rmSync(root, { recursive: true, force: true });
  });
  const term = join(root, 'term-received');
  const childStarted = join(root, 'child-started');
  const survived = join(root, 'child-survived');
  writeFileSync(join(root, 'codex'), `#!/usr/bin/env node
  const { spawn } = require('node:child_process');
  const { writeFileSync } = require('node:fs');
  process.on('SIGTERM', () => writeFileSync(${JSON.stringify(term)}, 'term'));
  spawn(process.execPath, ['-e', ${JSON.stringify(`
    const { writeFileSync } = require('node:fs');
    process.on('SIGTERM', () => {});
    writeFileSync(${JSON.stringify(childStarted)}, 'started');
    setTimeout(() => writeFileSync(${JSON.stringify(survived)}, 'alive'), ${CHILD_ALIVE_MS});
  `)}], { stdio: 'ignore' });
  setInterval(() => {}, 1000);
  `, { mode: 0o755 });

  const startedAt = performance.now();
  await assert.rejects(runCodex({
    worktree: root, prompt: 'Fixture review', output: join(root, 'proposal.md'), model: 'fixture-model',
    timeoutMs: DEADLINE_MS, killGraceMs: GRACE_MS,
  }), new RegExp(`${DEADLINE_MS} ms wall-clock deadline`));
  assert.ok(performance.now() - startedAt < DEADLINE_MS + GRACE_MS + Math.max(1600, 4 * START_MS), 'launcher must return after the hard cutoff');
  assert.ok(existsSync(term), 'the reviewer should receive SIGTERM before escalation');
  assert.ok(existsSync(childStarted), 'the reviewer started its child process');
  // The child started before the deadline, so it would have written by DEADLINE_MS + CHILD_ALIVE_MS;
  // the launcher returned after DEADLINE_MS + GRACE_MS, so waiting CHILD_ALIVE_MS more covers it.
  await delay(CHILD_ALIVE_MS + Math.max(150, START_MS));
  assert.equal(existsSync(survived), false, 'SIGKILL must reach the child as well as the reviewer');
});

test('a Codex quota failure falls back to a read-only Claude review; any other Codex failure does not', {
  skip: process.platform === 'win32', timeout: 30000,
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'starling-retro-quota-'));
  const binDir = join(root, 'fixture-bin');
  mkdirSync(binDir);
  const previousPath = process.env.PATH;
  process.env.PATH = binDir + ':' + previousPath;
  t.after(() => {
    process.env.PATH = previousPath;
    rmSync(root, { recursive: true, force: true });
  });
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-b', 'main');
  git('config', 'user.name', 'Starling Fixture');
  git('config', 'user.email', 'fixture@starling.local');
  writeFileSync(join(root, '.gitignore'), '/runtime/\n/.worktrees/\n/fixture-bin/\n');
  const room = join(root, 'PROJECT_ROOM.md');
  writeFileSync(room, `# Fixture\n\n## Goal\n${goal.full}\n`);
  git('add', '--', '.gitignore', 'PROJECT_ROOM.md');
  git('commit', '-m', 'Fixture baseline');
  const baseline = git('rev-parse', 'HEAD');
  const runtimeDir = join(root, 'runtime');
  mkdirSync(runtimeDir);
  writeFileSync(join(runtimeDir, 'swarms.json'), JSON.stringify({ defaultSwarmId: 'starling', swarms: { [swarmId]: {
    id: swarmId, goal: goal.full, directory: root, roomFile: room, handles: ['worker'],
  } } }));
  writeFileSync(join(runtimeDir, 'journal-stream.jsonl'), [1, 2, 3].map(id => JSON.stringify({
    id, type: 'status', instance: `${swarmId}-worker`, ts: '2026-12-04T00:01:00Z', data: { status: 'active', context: 'tool:fixture' },
  })).join('\n') + '\n');
  const params = {
    root, runtimeDir, swarmId, goal, through: 3, model: 'fixture-model', sessions: {},
    roster: [{ name: `${swarmId}-worker`, base_name: 'worker', tag: swarmId, directory: root, tool: 'claude', status: 'active' }],
  };

  // The mock Codex always fails; what it prints on stderr comes from a file the test rewrites.
  const codexError = join(root, 'codex-error.txt');
  const codexCalls = join(root, 'codex-calls');
  writeFileSync(join(binDir, 'codex'), `#!/usr/bin/env node
  const { appendFileSync, readFileSync } = require('node:fs');
  appendFileSync(${JSON.stringify(codexCalls)}, 'x');
  process.stderr.write(readFileSync(${JSON.stringify(codexError)}, 'utf8') + '\\n', () => process.exit(1));
  `, { mode: 0o755 });
  // The mock Claude records how it was started, and prints the proposal only after stdin reports end.
  const claudeCall = join(root, 'claude-call.json');
  writeFileSync(join(binDir, 'claude'), `#!/usr/bin/env node
  const { writeFileSync } = require('node:fs');
  process.stdin.on('data', () => process.exit(9));
  process.stdin.on('end', () => {
    writeFileSync(${JSON.stringify(claudeCall)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(),
      leaked: Object.keys(process.env).filter(key => /^(?:CLAUDE|HCOM_|STARLING_PORT)/.test(key)) }));
    process.stdout.write('## Claude fallback proposal\\n\\nReview events #1 through #3.\\n');
  });
  process.stdin.resume();
  `, { mode: 0o755 });

  // Counterfactual: a Codex failure that is not a quota failure must not reach Claude.
  writeFileSync(codexError, 'ERROR: sandbox failure');
  await assert.rejects(runSwarmRetro(params), err => {
    assert.match(err.message, /Codex retrospective failed \(exit 1\)/);
    assert.match(err.message, /sandbox failure/);
    return true;
  });
  assert.equal(readFileSync(codexCalls, 'utf8'), 'x');
  assert.equal(existsSync(claudeCall), false, 'Claude must not be started for a non-quota Codex failure');
  assert.equal(git('rev-parse', 'HEAD'), baseline);

  // Counterfactual: the quota wording appears only in journal text that Codex echoed, in plain and JSON
  // form, and the error Codex stopped on is something else. That must not reach Claude either.
  writeFileSync(codexError, [
    'worker said: ERROR: You’ve hit your usage limit.',
    '{"id":7,"type":"message","data":{"text":"ERROR: You’ve hit your usage limit. usage_limit_exceeded"}}',
    'You’ve hit your usage limit.',
    'ERROR: sandbox failure',
  ].join('\n'));
  await assert.rejects(runSwarmRetro(params), /sandbox failure/);
  assert.equal(readFileSync(codexCalls, 'utf8'), 'xx');
  assert.equal(existsSync(claudeCall), false, 'echoed journal text must not start the Claude fallback');
  assert.equal(git('rev-parse', 'HEAD'), baseline);

  // Quota exhausted: the same call now completes through Claude.
  writeFileSync(codexError, 'ERROR: You’ve hit your usage limit. Upgrade to Pro or try again later.');
  const result = await runSwarmRetro(params);
  assert.equal(readFileSync(codexCalls, 'utf8'), 'xxx', 'Codex is tried first');
  const call = JSON.parse(readFileSync(claudeCall, 'utf8'));
  const arg = flag => call.argv[call.argv.indexOf(flag) + 1];
  assert.equal(call.argv[0], '-p');
  assert.equal(arg('--effort'), 'medium');
  assert.match(call.argv.at(-1), new RegExp(`index of all 3 records is pre-parsed at ${arg('--add-dir')}/summary\\.txt;`));
  assert.equal(readFileSync(join(arg('--add-dir'), 'summary.txt'), 'utf8').trim().split('\n').length, 3, 'the index is in the directory Claude may read');
  assert.equal(arg('--tools'), 'Read,Grep,Glob');
  assert.equal(arg('--allowedTools'), 'Read,Grep,Glob');
  assert.equal(arg('--permission-prompts'), 'none');
  assert.ok(call.argv.includes('--restricted'), 'user settings, hooks and reads outside the given directories are off');
  assert.ok(call.argv.includes('--strict-mcp-config'), 'no MCP servers are loaded');
  assert.ok(!call.argv.includes('--mcp-config'));
  assert.ok(call.argv.includes('--add-dir'));
  assert.equal(arg('--add-dir'), join(runtimeDir, 'retro', result.journal.split('/').at(-2)));
  assert.equal(result.journal, join(arg('--add-dir'), 'goal.jsonl'), 'the journal sits in the directory Claude was given');
  assert.ok(!call.argv.some(value => /Bash|Edit|Write|bypassPermissions|dangerously/.test(value) && !value.includes('\n')),
    'the fallback reviewer gets no write or shell access');
  assert.equal(call.argv.at(-2), '--');
  assert.match(call.argv.at(-1), /Independently review the Starling goal/);
  assert.match(call.cwd, /\.worktrees\/retro-/);
  assert.deepEqual(call.leaked, [], 'session variables are not passed to the reviewer');
  const tracked = git('show', '--name-only', '--format=', result.commit).split('\n');
  assert.equal(tracked.length, 1);
  assert.match(git('show', `${result.commit}:${tracked[0]}`), /Claude fallback proposal\n\nReview events #1 through #3\./);
  const message = git('log', '-1', '--format=%B', result.commit);
  assert.match(message, /^Co-Authored-By: Claude <noreply@anthropic\.com>$/m);
  assert.doesNotMatch(message, /Codex/);
  assert.equal(git('rev-parse', 'HEAD'), baseline);

  // Only the error Codex stopped on counts: an ERROR line, a codex_error_info line, or a JSON error record.
  for (const text of [
    'ERROR: You’ve hit your usage limit.',
    "Codex retrospective failed (exit 1)\nERROR: You've hit your usage limit. Upgrade to Pro.",
    'ERROR: insufficient_quota',
    'ERROR: out of credits',
    'codex_error_info: usage_limit_exceeded',
    '{"type":"error","message":"You’ve hit your usage limit."}',
    '{"error":{"code":"insufficient_quota","message":"quota"}}',
    '{"codex_error_info":"usage_limit_exceeded"}',
    'ERROR: sandbox warning\nERROR: You’ve hit your usage limit.',
  ]) {
    assert.equal(isCodexQuotaExhausted(new Error(text)), true, text);
    assert.equal(isCodexQuotaExhausted(text), true, text);
  }
  for (const value of [
    new Error('ERROR: sandbox failure'), new Error('exit 1'), 'rate limit', null, undefined,
    'You’ve hit your usage limit.',
    'worker said: ERROR: You’ve hit your usage limit.',
    'usage_limit_exceeded',
    '{"id":7,"type":"message","data":{"text":"ERROR: You’ve hit your usage limit."}}',
    'ERROR: You’ve hit your usage limit.\nERROR: sandbox failure',
  ]) {
    assert.equal(isCodexQuotaExhausted(value), false, String(value));
  }
});

test('the Claude reviewer is stopped when it prints more than 1 MiB', { skip: process.platform === 'win32', timeout: 20000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'starling-retro-cap-'));
  const previousPath = process.env.PATH;
  process.env.PATH = root + ':' + previousPath;
  t.after(() => {
    process.env.PATH = previousPath;
    rmSync(root, { recursive: true, force: true });
  });
  const size = join(root, 'size');
  const survived = join(root, 'survived');
  // Prints the requested number of bytes, then stays alive unless it is killed.
  writeFileSync(join(root, 'claude'), `#!/usr/bin/env node
  const { readFileSync, writeFileSync } = require('node:fs');
  process.stdout.write('x'.repeat(Number(readFileSync(${JSON.stringify(size)}, 'utf8'))));
  setTimeout(() => writeFileSync(${JSON.stringify(survived)}, 'alive'), 1500);
  setTimeout(() => {}, 600);
  `, { mode: 0o755 });
  const output = join(root, 'proposal.md');
  const review = () => runClaude({ worktree: root, runDir: root, prompt: 'Fixture review', output, timeoutMs: 15000 });

  writeFileSync(size, String(1024 * 1024 + 1));
  const startedAt = performance.now();
  await assert.rejects(review(), /Claude retrospective printed more than 1048576 bytes/);
  assert.ok(performance.now() - startedAt < 10000, 'the reviewer is stopped at the cap, not at its 15 s deadline');
  assert.equal(existsSync(output), false, 'an oversized answer is not written as the proposal');
  await delay(1700);
  assert.equal(existsSync(survived), false, 'the oversized reviewer was killed');

  // Exactly 1 MiB is still accepted, and written whole.
  writeFileSync(size, String(1024 * 1024));
  await review();
  assert.equal(readFileSync(output, 'utf8').length, 1024 * 1024);
});

test('the journal index is one bounded line per event, whatever the event holds', () => {
  const long = 'FINDING: the queue waits\n2 s per batch\t[evidence: bench/latency.log]\u0007 ' + 'x'.repeat(400);
  const index = journalIndex([
    { id: 7, ts: '2026-12-04 00:07:00', type: 'message', instance: 'worker',
      data: { from: 'worker', delivered_to: ['lead', 'helper'], intent: 'inform', thread: 'latency', text: long } },
    { id: 8, ts: '2026-12-04T00:08:00.123456+00:00', type: 'status', instance: 'helper', data: { status: 'active', context: 'tool:Bash', detail: 'node --test\nvalidation' } },
    { id: 9, ts: '2026-12-04T00:09:00Z', type: 'life', instance: 'helper', data: { action: 'stopped', by: 'cli', reason: 'killed', snapshot: { transcript_path: '/secret/path' } } },
    { id: 10, type: 'status', instance: 'ghost' },
  ]);
  const lines = index.slice(0, -1).split('\n');
  assert.equal(lines.length, 4, 'a newline inside an event never splits its line');
  assert.match(lines[0], /^#7 2026-12-04T00:07:00Z worker message #latency inform to lead,helper: FINDING: the queue waits 2 s per batch \[evidence: bench\/latency\.log\] x+…$/);
  assert.ok(lines[0].length <= '#7 2026-12-04T00:07:00Z worker message #latency '.length + 180);
  assert.equal(lines[1], '#8 2026-12-04T00:08:00Z helper status tool:Bash node --test validation');
  assert.equal(lines[2], '#9 2026-12-04T00:09:00Z helper life stopped killed');
  assert.equal(lines[3], '#10 - ghost status - -');
  assert.doesNotMatch(index, /secret/);
  assert.equal(journalIndex([]), '');
});
