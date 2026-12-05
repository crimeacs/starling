import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createOrchestration } from '../bridge/orchestration.mjs';
import { createRequest, createWorkStore } from '../bridge/swarm-work.mjs';
import { codexWeeklyCapacity, modelTier, providerCapacityError } from '../bridge/swarm-capacity.mjs';

const source = fileURLToPath(new URL('..', import.meta.url));
const exec = promisify(execFile);
const swarm = 'orch-fixture';

// Only the hcom transport is doubled. Stop sends a real SIGTERM to the fixture's own child.
function hcomFixture() {
  const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
  const { join } = require('node:path');
  const [command, ...args] = process.argv.slice(2);
  const json = value => console.log(JSON.stringify(value));
  const rosterFile = join(process.env.HCOM_DIR, 'fixture-roster.json');
  const eventFile = join(process.env.HCOM_DIR, 'fixture-events.jsonl');
  const roster = () => JSON.parse(readFileSync(rosterFile));
  const events = () => readFileSync(eventFile, 'utf8').split('\n').filter(Boolean).map(JSON.parse);
  const value = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : null;
  function record(event) {
    const row = { id: (events().at(-1)?.id || 0) + 1, ts: new Date().toISOString(), ...event };
    appendFileSync(eventFile, JSON.stringify(row) + '\n');
    return row;
  }
  if (command === 'list') {
    json(roster());
  } else if (command === 'events') {
    let cursor = Number(value('--after-id')) || 0;
    const publish = () => {
      for (const event of events().filter(event => event.id > cursor)) {
        json(event);
        cursor = event.id;
      }
    };
    if (args.includes('--follow')) {
      publish();
      setInterval(publish, 35);
    } else {
      publish();
    }
  } else if (command === 'send') {
    const separator = args.indexOf('--');
    const from = value('--from') || 'operator';
    const delivered_to = args.slice(0, separator).filter(arg => arg.startsWith('@')).map(arg => arg.slice(1));
    const event = record({
      type: 'message', instance: from,
      data: {
        from, sender_kind: 'external', text: args[separator + 1], thread: value('--thread'),
        intent: value('--intent'), reply_to: value('--reply-to'), delivered_to,
      },
    });
    json({ ok: true, event_id: event.id, delivered_to });
  } else if (command === 'kill') {
    const candidate = roster().find(row => row.name === args[0]);
    if (!candidate?.fixturePid) throw new Error('Refused non-fixture PID');
    process.kill(candidate.fixturePid, 'SIGTERM');
    record({ type: 'life', instance: candidate.name, data: { action: 'stopped', snapshot: { session_id: candidate.session_id } } });
    // Keep the synthetic rows stable across parallel kill commands.
    json({ ok: true, results: [{ target: candidate.name, kind: 'agent', result: 'sent', pid: candidate.fixturePid }] });
  } else if (command !== 'start') {
    throw new Error(`Unexpected hcom command: ${command}`);
  }
}

async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function eventually(check) {
  const expires = Date.now() + 7000;
  while (Date.now() < expires) {
    const value = await check();
    if (value) return value;
    await delay(55);
  }
  assert.fail('Expected condition did not occur within 7 seconds');
}

async function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  await exited;
}

test('weekly capacity requires a current seven-day window; errors preserve unknown weekly data', () => {
  const now = Date.parse('2026-12-04T00:00:00Z');
  const weekly = { used_percent: 34, window_minutes: 10080, resets_at: now / 1000 + 600 };
  const limits = { limit_id: 'codex', primary: { window_minutes: 300, used_percent: 99 }, secondary: weekly };
  assert.equal(codexWeeklyCapacity(limits, now).weeklyRemainingPct, 66);
  assert.equal(codexWeeklyCapacity({ ...limits, secondary: undefined }, now).state, 'unknown');
  assert.equal(codexWeeklyCapacity(limits, now + 601000).state, 'unknown');
  assert.equal(codexWeeklyCapacity({ ...limits, limit_id: 'other' }, now).state, 'unknown');
  const nativeMessage = "Error Individual quota reached. Your plan's baseline quota will refresh on 12/8/2026, 1:08:02 AM.";
  const exhausted = providerCapacityError('antigravity', nativeMessage, now);
  assert.deepEqual(exhausted, {
    state: 'exhausted', weeklyRemainingPct: null, resetsAt: null, source: 'Antigravity quota error',
  });
  assert.equal(providerCapacityError('antigravity', 'Network timeout', now).state, 'unknown');
  assert.equal(providerCapacityError('antigravity', 'Individual quota reached. Resets 2026-12-08T01:08:02-05:00.', now).resetsAt, '2026-12-08T06:08:02.000Z');
  assert.deepEqual(['gpt-6.2-astra', 'gpt-6.2-sol', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5',
    'gemini-4-neon', 'gemini-4-hydrogen', 'unrecognized'].map(modelTier), [3, 2, 3, 2, 1, 2, 1, undefined]);
});

test('the Antigravity quota error grounds only the failed session and recovers the claim on another provider', async t => {
  const runtimeDir = mkdtempSync(join(tmpdir(), 'starling-quota-'));
  t.after(() => rmSync(runtimeDir, { recursive: true, force: true }));
  const sent = [];
  const orch = createOrchestration({
    runtimeDir, getRegistry: () => ({ swarms: {} }), getNativeStatus: () => null, refresh: () => {},
    dispatch: async message => {
      sent.push(message.target);
      return { event_id: sent.length, delivered_to: [message.target] };
    },
  });
  const entry = {
    id: swarm, goal: { startedAt: '2026-12-04T00:00:00Z' }, model: { agents: [] },
    stage: { agents: [
      { id: 'starling/agy', sessionId: 'native-peer', model: 'gemini-4-neon', state: 'listening' },
      { id: 'starling/tern', sessionId: 'codex-peer', model: 'gpt-6.2-sol', state: 'listening' },
    ] },
  };
  const descriptor = {
    id: swarm, events: [], sessions: { agy: { swarm, conversationId: 'native-peer', relayIncoming: true } },
    roster: [{ tag: swarm, base_name: 'tern', name: 'orch-fixture-tern', tool: 'codex', session_id: 'codex-peer', status: 'listening' }],
  };
  const store = createWorkStore(runtimeDir);
  const request = createRequest({
    swarm, startedAt: entry.goal.startedAt, requestedBy: 'lead', body: 'Recheck the parser fixture',
  });
  store.mutate(items => items.push(request));
  orch.project([entry], [descriptor], () => true);
  await eventually(() => store.load()[0]?.state === 'claimed');
  assert.deepEqual(sent, ['agy']);
  orch.observeQuotaFailure('native-peer', "Error Individual quota reached. Your plan's baseline quota will refresh on 12/8/2026, 1:08:02 AM.");
  orch.project([entry], [descriptor], () => true);
  assert.deepEqual(entry.stage.agents[0].capacity, {
    state: 'exhausted', weeklyRemainingPct: null, resetsAt: null, source: 'Antigravity quota error',
  });
  assert.equal(entry.stage.agents[1].capacity.state, 'unknown');
  assert.equal(entry.stage.work.utilization.blocked, 1);
  await eventually(() => store.load()[0]?.assignedTo === 'tern' && store.load()[0]?.state === 'claimed');
  orch.project([entry], [descriptor], () => true);
  await delay(20);
  assert.deepEqual(sent, ['agy', 'orch-fixture-tern'], 'quota reroute is sent once per eligible worker');
});

test('mounted work board schedules scoped workers and Stop kills the selected harnesses and reports to the origin thread', { timeout: 22000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'starling-orchestration-'));
  const worker = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const reviewer = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const unrelated = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  let bridge;
  t.after(async () => {
    await Promise.all([worker, reviewer, unrelated, bridge].map(stopChild));
    rmSync(root, { recursive: true, force: true });
  });
  for (const name of ['starling', 'adapter', 'bridge', 'ui', 'git']) cpSync(join(source, name), join(root, name), { recursive: true });
  const runtime = join(root, 'runtime');
  const hcomDir = join(runtime, 'hcom-state');
  const directory = join(root, swarm);
  const file = join(hcomDir, 'fixture-events.jsonl');
  mkdirSync(directory);
  mkdirSync(hcomDir, { recursive: true });
  mkdirSync(join(runtime, 'bin'));
  writeFileSync(join(runtime, 'bin/hcom'), `#!/usr/bin/env node\n(${hcomFixture})();\n`, { mode: 0o755 });
  writeFileSync(join(directory, 'PROJECT_ROOM.md'), '# Fixture\n\n## Goal\nVerify the orchestrator\n');
  const futureReset = Math.floor(Date.now() / 1000) + 600;
  const transcript = join(runtime, 'codex.jsonl');
  writeFileSync(transcript, [
    { type: 'session_meta', payload: { id: 'worker-session', model: 'gpt-6.2-sol' } },
    { type: 'event_msg', payload: { type: 'token_count', rate_limits: {
      secondary: { used_percent: 40, window_minutes: 10080, resets_at: futureReset },
    } } },
  ].map(record => JSON.stringify(record)).join('\n') + '\n');
  const row = (base_name, tag, tool, session_id, state, child) => ({
    name: `${tag}-${base_name}`, base_name, tag, tool, session_id, status: state,
    headless: Boolean(child), process_bound: Boolean(child), fixturePid: child?.pid,
    directory: tag === swarm ? directory : root, created_at: Math.floor(Date.now() / 1000),
    ...(base_name === 'kazu' ? { transcript_path: transcript } : {}),
  });
  const rows = [
    row('lead', swarm, 'claude', 'lead-session', 'listening'),
    row('kazu', swarm, 'codex', 'worker-session', 'listening', worker),
    row('tern', swarm, 'claude', 'reviewer-session', 'listening', reviewer),
    row('other', 'orbit-fixture', 'codex', 'other-session', 'listening', unrelated),
  ];
  writeFileSync(join(hcomDir, 'fixture-roster.json'), JSON.stringify(rows));
  const kickoff = { id: 1, ts: new Date().toISOString(), type: 'message', instance: 'lead', data: {
    from: 'lead', intent: 'request', thread: 'original-room', delivered_to: ['kazu'], text: 'Verify the orchestrator',
  } };
  writeFileSync(file, JSON.stringify(kickoff) + '\n');
  writeFileSync(join(runtime, 'swarms.json'), JSON.stringify({ swarms: { [swarm]: {
    id: swarm, directory, goal: 'Verify the orchestrator',
    handles: ['lead', 'kazu', 'tern'], lead: { handle: 'lead', provider: 'Claude Code', originThread: 'original-room', originReplyTo: '1' },
  } } }));
  const port = await freePort();
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('ANTIGRAVITY_')));
  env.STARLING_PORT = String(port);
  bridge = spawn(process.execPath, ['bridge/live-starling-server.mjs'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let bridgeErrors = '';
  bridge.stderr.setEncoding('utf8').on('data', chunk => { bridgeErrors += chunk; });
  const lines = createInterface({ input: bridge.stdout });
  for await (const line of lines) if (line.includes('"listening":')) break;
  bridge.stdout.resume();
  assert.equal(bridge.exitCode, null, bridgeErrors);

  const base = `http://127.0.0.1:${port}`;
  const token = readFileSync(join(runtime, 'bridge-ipc.token'), 'utf8').trim();
  const run = async (...args) => JSON.parse((await exec(process.execPath, ['starling', ...args], { cwd: root, env, timeout: 8000 })).stdout);
  async function post(action, body, suppliedToken = token) {
    const res = await fetch(`${base}/api/swarms/${swarm}/${action}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-starling-token': suppliedToken },
      body: JSON.stringify(body),
    });
    return [res.status, await res.json()];
  }
  async function snapshot() {
    const res = await fetch(`${base}/api/snapshot?swarm=${swarm}&refresh=1`);
    assert.equal(res.status, 200, bridgeErrors);
    return res.json();
  }
  const start = await snapshot();
  const agent = start.stage.agents.find(agent => agent.sessionId === 'worker-session');
  assert.equal(agent.capacity.weeklyRemainingPct, 60);
  assert.deepEqual(start.stage.work.utilization, { active: 0, available: 2, blocked: 0 });
  assert.equal((await post('stop', { confirm: true, goalStartedAt: start.goal.startedAt }, 'bad-token'))[0], 400);
  assert.equal((await post('stop', { confirm: true, goalStartedAt: 'stale' }))[0], 409);
  assert.equal((await post('work', { action: 'add', type: 'backlog', sender: 'other', body: 'Cross-swarm attempt' }))[0], 403);
  assert.equal(worker.exitCode, null);
  const ask = await run('ask', '--swarm', swarm, '--as', 'kazu', '--thread', 'help-fixture', '--', 'Review the parser');
  const assignedHelp = await eventually(async () => {
    const requests = (await snapshot()).stage.work.requests;
    return requests.find(item => item.id === ask.item.id && item.state === 'claimed');
  });
  assert.equal(assignedHelp.assignedTo, 'tern', 'requester cannot claim its own help request');
  const backlog = await run('work', 'add', '--swarm', swarm, '--as', 'lead', '--', 'Run the fixture');
  const assignedBacklog = await eventually(async () => {
    const requests = (await snapshot()).stage.work.requests;
    return requests.find(item => item.id === backlog.item.id && item.state === 'claimed');
  });
  assert.equal(assignedBacklog.assignedTo, 'kazu');
  assert.equal((await run('work', 'done', ask.item.id, '--swarm', swarm, '--as', 'tern')).item.state, 'done');
  assert.equal((await run('work', 'list', '--swarm', swarm)).requests.length, 2);
  const stopArgs = { confirm: true, goalStartedAt: (await snapshot()).goal.startedAt };
  const [status, stopped] = await post('stop', stopArgs);
  assert.equal(status, 200, JSON.stringify(stopped));
  assert.deepEqual(stopped.stopped.sort(), ['kazu', 'tern']);
  assert.equal(stopped.report.delivered, true);
  assert.equal(worker.signalCode, 'SIGTERM');
  assert.equal(reviewer.signalCode, 'SIGTERM');
  assert.equal(unrelated.exitCode, null);
  assert.deepEqual((await post('stop', stopArgs))[1].stopped.sort(), stopped.stopped.sort());
  const events = readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse);
  const reports = events.filter(event => event.data?.from === 'starling-stop');
  assert.equal(reports.length, 1);
  assert.equal(reports[0].data.thread, 'original-room');
  assert.equal(reports[0].data.reply_to, '1');
  assert.deepEqual(reports[0].data.delivered_to, ['lead']);
  assert.equal((await snapshot()).stage.lifecycle.state, 'ended');
});
