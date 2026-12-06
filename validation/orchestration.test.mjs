import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createOrchestration } from '../bridge/orchestration.mjs';
import { changeRequest, createRequest, createWorkStore, reconcileStallHelp } from '../bridge/swarm-work.mjs';
import { antigravityTrajectoryCapacity, codexWeeklyCapacity, modelTier, providerCapacityError } from '../bridge/swarm-capacity.mjs';
import { readAntigravityTrajectoryCapacity } from '../bridge/agy-trajectory.mjs';
import { findStalls } from '../bridge/stalls.mjs';

const source = fileURLToPath(new URL('..', import.meta.url));
const exec = promisify(execFile);
const swarm = 'orch-fixture';

function quotaUpdate(conversationId, resetsAt) {
  const error = {
    errorCode: 429,
    modelErrorMessage: 'RESOURCE_EXHAUSTED (code 429): Individual quota reached. Resets in 59h.',
    details: JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', details: [
      { metadata: { quotaResetTimeStamp: resetsAt } },
    ] } }),
  };
  return {
    conversationId, status: 'CASCADE_RUN_STATUS_IDLE',
    mainTrajectoryUpdate: { stepsUpdate: { steps: [
      { type: 'CORTEX_STEP_TYPE_ERROR_MESSAGE', errorMessage: { error } },
    ] } },
  };
}

function connectFrame(value) {
  const message = Buffer.from(JSON.stringify(value));
  const prefix = Buffer.alloc(5);
  prefix.writeUInt32BE(message.length, 1);
  return Buffer.concat([prefix, message]);
}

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

test('verified cards wait for the assigned integrator and a check is scoped to the goal and verdicts', async t => {
  const runtimeDir = mkdtempSync(join(tmpdir(), 'starling-integrator-'));
  t.after(() => rmSync(runtimeDir, { recursive: true, force: true }));
  const entry = {
    id: swarm,
    goal: { full: 'Reconnect and verify delivery', startedAt: '2026-12-05T02:00:00Z', finishedMeans: ['No duplicate events'] },
    model: { room: { integrator: 'reviewer' } },
    stage: { lifecycle: { state: 'live', cardsReady: false }, board: [
      { id: 'reconnect', title: 'Reconnect', lane: 'done', verifiedBy: 'judge', updatedSeq: 9 },
    ] },
  };
  const descriptors = [{ id: swarm, explicitLead: { handle: 'lead' } }];
  const orch = createOrchestration({
    runtimeDir, getRegistry: () => ({ swarms: {} }), getNativeStatus: () => null, refresh: () => {},
    getSnapshot: async () => ({ swarms: [entry], descriptors }),
  });
  const project = () => orch.project([entry], descriptors, () => true);
  const recordCheck = async sender => {
    let reply;
    const res = { writeHead(status) { reply = { status }; }, end(body) { reply.body = JSON.parse(body); } };
    await orch.route({ method: 'POST' }, res, new URL(`http://localhost/api/swarms/${swarm}/work`),
      async () => ({ action: 'integrate', sender, body: 'Ran reconnect + retry end to end. No duplicate events.' }));
    return reply;
  };
  project();
  assert.equal(entry.stage.integrator.handle, 'reviewer');
  assert.equal((await recordCheck('reviewer')).status, 409, 'checks cannot be recorded early');
  entry.stage.lifecycle.cardsReady = true;
  project();
  assert.equal(entry.stage.lifecycle.awaitingIntegration, true);
  assert.equal(entry.stage.lifecycle.complete, false, 'all Done without a check cannot finish the swarm');
  assert.match(entry.stage.lifecycle.hint, /Ask @reviewer.*combined acceptance check/);
  assert.equal((await recordCheck('lead')).status, 403, 'the lead cannot sign for an explicitly named integrator');
  assert.equal((await recordCheck('reviewer')).status, 200);
  project();
  assert.equal(entry.stage.lifecycle.complete, true);
  assert.deepEqual(entry.stage.work.requests, []);
  assert.equal(entry.stage.integrator.check.by, 'reviewer');
  entry.stage.board[0].updatedSeq = 10;
  project();
  assert.equal(entry.stage.lifecycle.complete, false, 'a new verdict requires a new combined check');
  delete entry.model.room.integrator;
  project();
  assert.equal(entry.stage.integrator.handle, 'lead');
});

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

test('native trajectory quota requires the latest provider error and an unexpired reset', () => {
  const now = Date.parse('2026-12-05T00:00:00Z');
  const resetsAt = '2026-12-08T06:08:02.000Z';
  const update = quotaUpdate('native-peer', resetsAt);
  assert.deepEqual(antigravityTrajectoryCapacity(update, now), {
    state: 'exhausted', weeklyRemainingPct: null, resetsAt, source: 'Antigravity quota error',
  });
  assert.equal(antigravityTrajectoryCapacity(update, Date.parse(resetsAt)).state, 'unknown');
  assert.equal(antigravityTrajectoryCapacity({ ...update, status: 'CASCADE_RUN_STATUS_RUNNING' }, now).state, 'unknown');
  update.mainTrajectoryUpdate.stepsUpdate.steps.push({
    type: 'CORTEX_STEP_TYPE_USER_INPUT', text: 'Example only: RESOURCE_EXHAUSTED (code 429), Individual quota reached.',
  });
  assert.equal(antigravityTrajectoryCapacity(update, now).state, 'unknown', 'older quota and prompt text cannot ground a bird');
});

test('quota reader uses the native framed stream and falls back to a live local hub', async t => {
  const hubDir = mkdtempSync(join(tmpdir(), 'starling-agy-quota-'));
  t.after(() => rmSync(hubDir, { recursive: true, force: true }));
  const resetsAt = new Date(Date.now() + 3600000).toISOString();
  const calls = [];
  const server = createHttpServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    calls.push({ path: req.url, header: req.headers['x-codeium-csrf-token'], body });
    res.writeHead(200, { 'content-type': 'application/connect+json' });
    res.write(connectFrame({ update: { conversationId: 'native-peer' } }));
    const frame = connectFrame({ update: quotaUpdate('native-peer', resetsAt) });
    res.write(frame.subarray(0, 3));
    res.end(frame.subarray(3));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const { port } = server.address();
  writeFileSync(join(hubDir, `hub_${port}.json`), JSON.stringify({ httpPort: port, pid: process.pid, csrfToken: 'fixture-csrf' }));
  const stale = await freePort();
  const result = await readAntigravityTrajectoryCapacity('native-peer', { lsAddress: `127.0.0.1:${stale}`, csrfToken: 'stale-fixture' }, { hubDir });
  assert.equal(result?.resetsAt, resetsAt);
  assert.equal(result?.state, 'exhausted');
  assert.deepEqual(calls.map(call => [call.path, call.header, call.body]), [
    ['/exa.language_server_pb.LanguageServerService/StreamAgentStateUpdates', 'fixture-csrf', connectFrame({ conversationId: 'native-peer' })],
  ]);
});

test('a silent or stuck bird gets one scoped help card until movement, and a fledgling gets none', async t => {
  const runtimeDir = mkdtempSync(join(tmpdir(), 'starling-stall-help-'));
  t.after(() => rmSync(runtimeDir, { recursive: true, force: true }));
  const store = createWorkStore(runtimeDir);
  const now = Date.now();
  const quietSince = now - 41 * 60_000;
  const bird = { id: 'starling/kazu', sessionId: 'kazu-session', state: 'active', children: [
    { id: 'child', state: 'active', lastActiveAt: quietSince },
  ] };
  const helper = { id: 'starling/tern', sessionId: 'tern-session', state: 'listening' };
  const card = { id: 'card', lane: 'doing', ownerId: bird.id, title: 'Parser fixtures', thread: 'parser' };
  const entry = {
    id: swarm, goal: { startedAt: '2026-12-04T00:00:00Z' }, model: { agents: [] },
    stage: { agents: [bird, helper], board: [card] },
  };
  function detect(state, last) {
    entry.stage.agents[0].state = state;
    entry.stage.stalls = findStalls({ agents: entry.stage.agents, board: [card], now,
      lastStatusAt: id => id === bird.id ? last : now,
      workingSince: id => id === bird.id && state === 'active' ? last : null });
  }
  const sent = [];
  const orchestration = () => createOrchestration({
    runtimeDir, getRegistry: () => ({ swarms: {} }), getNativeStatus: () => null, refresh: () => {},
    dispatch: async message => {
      sent.push(message);
      return { event_id: sent.length, delivered_to: [message.target] };
    },
  });
  const desc = { id: swarm, events: [], roster: [
    { tag: swarm, base_name: 'tern', name: 'tern', tool: 'codex', session_id: helper.sessionId, status: 'listening' },
  ] };
  const orch = orchestration();
  detect('active', now);
  assert.deepEqual(entry.stage.stalls.map(stall => stall.kind), ['fledgling']);
  orch.project([entry], [desc], () => true);
  assert.deepEqual(store.load(), []);

  detect('active', quietSince);
  orch.project([entry], [desc], () => true);
  const opened = store.load()[0];
  assert.equal(opened.type, 'help');
  assert.equal(opened.requestedBy, 'kazu');
  assert.equal(opened.thread, 'parser');
  assert.match(opened.body, /@kazu.*41m.*silent[\s\S]*Open card: Parser fixtures/);
  assert.equal(entry.stage.board[0].label, 'Help · @kazu');
  await eventually(() => store.load()[0].state === 'claimed');
  assert.equal(sent[0].target, 'tern');

  detect('blocked', quietSince);
  orchestration().project([entry], [desc], () => true);
  assert.deepEqual(store.load().map(item => item.id), [opened.id], 'a new stall reason and bridge instance keep the same episode');
  detect('active', now);
  orch.project([entry], [desc], () => true);
  assert.equal(store.load()[0].state, 'done');
  assert.equal(entry.stage.board.some(item => item.id === `work-${opened.id}`), false);
  // The helper's own 'work done' after the card closed itself succeeds without changing it.
  const closedAt = store.load()[0].completedAt;
  const noop = await changeRequest(store, entry, { action: 'done', id: opened.id, sender: 'tern', lead: 'lead' });
  assert.deepEqual([noop.alreadyDone, store.load()[0].completedAt, store.load()[0].state], [true, closedAt, 'done']);

  detect('blocked', quietSince);
  reconcileStallHelp(store, entry, store.load());
  assert.equal(store.load().length, 2);
  assert.match(store.load()[1].body, /@kazu is blocked for 41m \(stuck\)/);
});

test('confirmed exhaustion prompts one structured handoff and requeues the claim on another provider', async t => {
  const runtimeDir = mkdtempSync(join(tmpdir(), 'starling-quota-'));
  t.after(() => rmSync(runtimeDir, { recursive: true, force: true }));
  const sent = [];
  const orch = createOrchestration({
    runtimeDir, getRegistry: () => ({ swarms: {} }), getNativeStatus: () => null, refresh: () => {},
    dispatch: async message => {
      sent.push(message);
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
  assert.deepEqual(sent.map(message => message.target), ['agy']);
  orch.observeQuotaFailure('native-peer', 'Network timeout');
  orch.project([entry], [descriptor], () => true);
  await delay(20);
  assert.equal(sent.length, 1, 'a non-quota provider error leaves the original claim alone');
  assert.equal(store.load()[0].assignedTo, 'agy');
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
  const handoffs = sent.filter(message => message.kind === 'handoff');
  assert.equal(handoffs.length, 1);
  assert.equal(handoffs[0].target, 'agy');
  assert.equal(handoffs[0].thread, request.thread);
  assert.match(handoffs[0].body, /HANDOFF REQUEST:[\s\S]*Recheck the parser fixture[\s\S]*\[facts:[\s\S]*\[artifact:[\s\S]*\[next:/);
  assert.deepEqual(sent.filter(message => !message.kind).map(message => message.target), ['agy', 'orch-fixture-tern']);
});

test('trajectory exhaustion grounds a parked Antigravity worker and reroutes its claim instead of opening stall help', async t => {
  const runtimeDir = mkdtempSync(join(tmpdir(), 'starling-trajectory-handoff-'));
  t.after(() => rmSync(runtimeDir, { recursive: true, force: true }));
  const resetsAt = new Date(Date.now() + 3600000).toISOString();
  const sent = [];
  const orch = createOrchestration({
    runtimeDir, getRegistry: () => ({ swarms: {} }), refresh: () => {},
    getNativeStatus: id => ({ trajectoryCapacity: antigravityTrajectoryCapacity(quotaUpdate(id, resetsAt)) }),
    dispatch: async message => {
      sent.push(message);
      return { event_id: sent.length, delivered_to: [message.target] };
    },
  });
  const agents = [
    { id: 'starling/agy', sessionId: 'native-peer', state: 'inactive' },
    { id: 'starling/tern', sessionId: 'codex-peer', state: 'listening' },
  ];
  const entry = {
    id: swarm, goal: { startedAt: '2026-12-04T00:00:00Z' }, model: { agents },
    stage: { agents, stalls: [{ agentId: agents[0].id, kind: 'bird', reason: 'silent', text: '@agy is silent' }] },
  };
  const descriptor = {
    id: swarm, events: [], sessions: { agy: { swarm, conversationId: 'native-peer', relayIncoming: true } },
    roster: [{ tag: swarm, name: 'tern', tool: 'codex', session_id: 'codex-peer', status: 'listening' }],
  };
  const store = createWorkStore(runtimeDir);
  const item = createRequest({ swarm, startedAt: entry.goal.startedAt, requestedBy: 'operator', body: 'Run the release check' });
  store.mutate(items => items.push({ ...item, state: 'claimed', assignedTo: 'agy', assignedSessionId: 'native-peer' }));
  orch.project([entry], [descriptor], () => true);
  assert.equal(entry.stage.agents[0].state, 'blocked');
  assert.equal(entry.model.agents[0].capacity.resetsAt, resetsAt);
  assert.deepEqual(entry.stage.stalls, []);
  await eventually(() => store.load()[0]?.assignedTo === 'tern' && store.load()[0]?.state === 'claimed');
  assert.deepEqual(store.load().map(record => record.id), [item.id], 'no automatic silent help card was opened');
  assert.deepEqual(sent.filter(message => message.kind === 'handoff').map(message => message.target), ['agy']);
});

test('mounted work board requires a combined check, schedules scoped workers, and reports Stop to the origin thread', { timeout: 25000 }, async t => {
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
  writeFileSync(join(directory, 'PROJECT_ROOM.md'), '# Fixture\n\n## Goal\nVerify the orchestrator\n\n## Finished means\n- Reconnect delivers no duplicate events.\n\n## Participants\nIntegrator: @lead (QA)\n');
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
  const taskEvents = [
    { from: 'lead', intent: 'request', delivered_to: ['kazu'], text: '[task: Reconnect dedupe] Make reconnect idempotent so no event is delivered twice' },
    { from: 'kazu', intent: 'inform', delivered_to: ['lead'], reply_to: '1', text: 'CANDIDATE: reconnect dedupe in bridge/reconnect.mjs, test/reconnect.test.mjs passes' },
    { from: 'tern', intent: 'inform', delivered_to: ['lead', 'kazu'], reply_to: '1', text: 'VERDICT: ACCEPT — reran test/reconnect.test.mjs, 0 duplicates' },
  ].map((data, index) => ({
    id: index + 1, ts: new Date().toISOString(), type: 'message', instance: data.from,
    data: { thread: 'original-room', ...data },
  }));
  writeFileSync(file, taskEvents.map(event => JSON.stringify(event)).join('\n') + '\n');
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
  const start = await eventually(async () => {
    const snap = await snapshot();
    return snap.stage.board.some(card => card.lane === 'done' && /reconnect/i.test(card.label)) ? snap : null;
  });
  assert.equal(start.stage.lifecycle.cardsReady, true, 'the mounted bridge must mark verified Done cards ready');
  assert.equal(start.stage.lifecycle.awaitingIntegration, true);
  assert.equal(start.stage.lifecycle.complete, false);
  assert.match(start.stage.lifecycle.hint, /Ask @lead to run the combined acceptance check/);
  assert.match(start.stage.integrator.warning, /Use Integrator: @handle/);
  const readEvents = () => readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse);
  const reminder = await eventually(() => readEvents().find(event => event.data?.from === 'starling-integration'));
  assert.deepEqual(reminder.data.delivered_to, [`${swarm}-lead`]);
  assert.match(reminder.data.text, /Run the combined acceptance check/);
  assert.equal((await snapshot()).stage.lifecycle.awaitingIntegration, true);
  await run('work', 'integrate', '--swarm', swarm, '--as', 'lead', '--', 'Reran the combined reconnect and scoped delivery checks. No duplicate events.');
  assert.equal((await snapshot()).stage.lifecycle.complete, true);
  // M1: the Inspector's "Whom to ask" is built on the bridge from what birds did (here: lead's kickoff).
  let who = [];
  for (const until = Date.now() + 8000; Date.now() < until;) {
    who = (await snapshot()).swarms.find(entry => entry.id === swarm)?.model?.who || [];
    if (who.length) break;
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  assert.ok(who.some(r => r.handle === 'lead' && r.threads.some(t => t.thread === 'original-room')), JSON.stringify(who));
  const agent = start.stage.agents.find(agent => agent.sessionId === 'worker-session');
  assert.equal(agent.capacity.weeklyRemainingPct, 60);
  assert.deepEqual(start.stage.work.utilization, { active: 0, available: 2, blocked: 0 });
  assert.equal((await post('stop', { confirm: true, goalStartedAt: start.goal.startedAt }, 'bad-token'))[0], 400);
  assert.equal((await post('stop', { confirm: true, goalStartedAt: 'stale' }))[0], 409);
  assert.equal((await post('work', { action: 'add', type: 'backlog', sender: 'other', body: 'Cross-swarm attempt' }))[0], 403);
  assert.equal(worker.exitCode, null);
  const alert = await run('ask', '--human', '--as', `${swarm}-kazu`, '--thread', 'rider-fixture', '--', 'Confirm the release decision');
  assert.equal(alert.item.type, 'human');
  assert.equal(alert.item.requestedBy, 'kazu');
  assert.equal(alert.item.swarm, swarm);
  const alias = await run('escalate', '--swarm', swarm, '--as', 'tern', '--', 'Check the evidence\nSecond line');
  const riderStage = (await snapshot()).stage;
  assert.equal(riderStage.board.find(card => card.id === `work-${alert.item.id}`).label, 'Confirm the release decision', 'a rider card says what is asked, not who asked');
  assert.equal(riderStage.board.find(card => card.id === `work-${alias.item.id}`).detail, 'Check the evidence\nSecond line');
  const { stdout: statusText } = await exec(process.execPath, ['starling', 'status', '--swarm', swarm], { cwd: root, env });
  assert.match(statusText, /Rider alerts \(2\):[\s\S]*@kazu · #rider-fixture · Confirm the release decision/);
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
  const finished = (await run('work', 'done', ask.item.id, '--swarm', swarm, '--as', 'tern')).item;
  assert.equal(finished.state, 'done');
  // Done twice (or after a stall card closed itself) is a no-op success that keeps the first completion.
  const again = (await run('work', 'done', ask.item.id, '--swarm', swarm, '--as', 'tern')).item;
  assert.deepEqual([again.state, again.alreadyDone, again.completedAt], ['done', true, finished.completedAt]);
  const requests = (await run('work', 'list', '--swarm', swarm)).requests;
  assert.equal(requests.length, 4);
  assert.deepEqual(requests.filter(item => item.type === 'human').map(item => [item.state, item.assignedTo]), [['open', null], ['open', null]]);
  assert.equal((await post('work', { action: 'done', id: alert.item.id, sender: 'kazu' }))[0], 400);
  assert.equal((await run('work', 'done', alert.item.id, '--swarm', swarm, '--as', 'lead')).item.state, 'done');
  const stopArgs = { confirm: true, goalStartedAt: (await snapshot()).goal.startedAt };
  const [status, stopped] = await post('stop', stopArgs);
  assert.equal(status, 200, JSON.stringify(stopped));
  assert.deepEqual(stopped.stopped.sort(), ['kazu', 'tern']);
  assert.equal(stopped.report.delivered, true);
  assert.equal(worker.signalCode, 'SIGTERM');
  assert.equal(reviewer.signalCode, 'SIGTERM');
  assert.equal(unrelated.exitCode, null);
  assert.deepEqual((await post('stop', stopArgs))[1].stopped.sort(), stopped.stopped.sort());
  const events = readEvents();
  assert.equal(events.filter(event => event.data?.from === 'starling-integration').length, 1);
  assert.ok(!events.some(event => [alert.item.thread, alias.item.thread].includes(event.data?.thread)), 'rider alerts never enter bird inboxes');
  const reports = events.filter(event => event.data?.from === 'starling-stop');
  assert.equal(reports.length, 1);
  assert.equal(reports[0].data.thread, 'original-room');
  assert.equal(reports[0].data.reply_to, '1');
  assert.deepEqual(reports[0].data.delivered_to, ['lead']);
  assert.equal((await snapshot()).stage.lifecycle.state, 'ended');
});
