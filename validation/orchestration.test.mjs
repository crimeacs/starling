import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
import { changeRequest, confirmedWorkers, createRequest, createWorkStore, reconcileStallHelp } from '../bridge/swarm-work.mjs';
import { antigravityTrajectoryCapacity, codexWeeklyCapacity, modelTier, providerCapacityError } from '../bridge/swarm-capacity.mjs';
import { readAntigravityTrajectoryCapacity } from '../bridge/agy-trajectory.mjs';
import { findStalls } from '../bridge/stalls.mjs';
// R1 reads these through the namespace, so each R1 test fails on its own against code that lacks them.
import * as capacityApi from '../bridge/swarm-capacity.mjs';
import * as workApi from '../bridge/swarm-work.mjs';
import { auditEvalIntegrity } from '../bridge/control-monitor.mjs';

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
  // R8: the request reads as one colleague to another: who, on what, since when, what is known.
  assert.match(opened.body, /^@kazu is stuck and needs a hand\.\nIt was on "Parser fixtures" \(#parser\)\.\nSince \d+:\d\d [AP]M \(41m\) it has shown Working without a sign of life\.$/);
  assert.doesNotMatch(opened.body, /Check the blocker|Open card:/);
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

  // R8 (osprey #32949): the same stall seen again (same bird, session and start) is the same request, as it was:
  // a frame without it, as after a bridge start, files nothing new and sends nothing.
  detect('blocked', quietSince);
  reconcileStallHelp(store, entry, store.load());
  assert.deepEqual(store.load().map(item => [item.id, item.state, item.assignedTo, item.completedAt]), [[opened.id, 'claimed', 'tern', undefined]]);
  assert.equal(sent.length, 1);
  // The bird moved and is stuck again later: another stall, another request.
  detect('active', now);
  reconcileStallHelp(store, entry, store.load());
  assert.equal(store.load()[0].state, 'done');
  detect('blocked', quietSince + 60_000);
  reconcileStallHelp(store, entry, store.load());
  assert.equal(store.load().length, 2);
  assert.match(store.load()[1].body, /^@kazu is stuck and needs a hand\.\nIt was on "Parser fixtures" \(#parser\)\.\nSince \d+:\d\d [AP]M \(40m\) it has been blocked\.$/);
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
  // R14 item 4: an error that names no reset time grounds for a stated default, and says so.
  const { observedAt, heldUntil, ...quota } = entry.stage.agents[0].capacity;
  assert.deepEqual(quota, { state: 'exhausted', weeklyRemainingPct: null, resetsAt: null, source: 'Antigravity quota error', resetUnknown: true });
  assert.equal(Date.parse(heldUntil) - Date.parse(observedAt), 60 * 60 * 1000);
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
  const fledgling = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const reviewer = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const unrelated = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  let bridge;
  t.after(async () => {
    await Promise.all([worker, fledgling, reviewer, unrelated, bridge].map(stopChild));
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
    row('limo', swarm, 'codex', '', 'listening', fledgling),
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
    handles: ['lead', 'kazu', 'limo', 'tern'], lead: { handle: 'lead', provider: 'Antigravity', originThread: 'original-room', originReplyTo: '1' },
  } } }));
  const agyOut = join(runtime, 'agy-send-message.json');
  const fakeLs = join(runtime, 'bin/language_server');
  writeFileSync(fakeLs, `#!/usr/bin/env node\nrequire('node:fs').writeFileSync(${JSON.stringify(agyOut)}, JSON.stringify({ argv: process.argv.slice(2), ls: process.env.ANTIGRAVITY_LS_ADDRESS, csrf: process.env.ANTIGRAVITY_CSRF_TOKEN }));\n`, { mode: 0o755 });
  writeFileSync(join(runtime, 'antigravity-sessions.json'), JSON.stringify({
    lead: { swarm, conversationId: 'conv-lead-fixture', relayIncoming: false },
  }));
  writeFileSync(join(runtime, 'agy-ls-env.json'), JSON.stringify({
    lsAddress: '127.0.0.1:59999', csrfToken: 'csrf-stop-fixture', agentApi: fakeLs,
  }));
  const port = await freePort();
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('ANTIGRAVITY_')));
  env.HOME = root;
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
  assert.match(reminder.data.text, /original callers unchanged/);
  assert.match(reminder.data.text, /retest before closing/);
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
  assert.deepEqual(start.stage.work.utilization, { active: 1, available: 2, blocked: 0 });
  assert.deepEqual(
    confirmedWorkers({
      swarm: { id: swarm, stage: { agents: [{ id: `${swarm}/ghost`, sessionId: '', state: 'listening' }] } },
      roster: [{ name: `${swarm}-ghost`, base_name: 'ghost', tag: swarm, tool: 'codex', session_id: '', status: 'listening', process_bound: false }],
    }),
    [],
    'unbound session_id without process_bound must never be confirmed as a stoppable worker',
  );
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
  assert.match(statusText, /Lead escalations \(2\):[\s\S]*@kazu · #rider-fixture · Confirm the release decision/);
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
  assert.deepEqual(stopped.stopped.sort(), ['kazu', 'limo', 'tern']);
  assert.equal(stopped.report.delivered, true);
  assert.equal(stopped.report.channel, 'antigravity');
  assert.equal(stopped.report.conversationId, 'conv-lead-fixture');
  const agySent = JSON.parse(readFileSync(agyOut, 'utf8'));
  assert.equal(agySent.argv[0], 'agentapi');
  assert.equal(agySent.argv[1], 'send-message');
  assert.equal(agySent.ls, '127.0.0.1:59999');
  assert.equal(agySent.csrf, 'csrf-stop-fixture');
  assert.ok(agySent.argv.some(arg => arg.includes('[Starling stop report]')));
  assert.equal(worker.signalCode, 'SIGTERM');
  assert.equal(fledgling.signalCode, 'SIGTERM');
  assert.equal(reviewer.signalCode, 'SIGTERM');
  assert.equal(unrelated.exitCode, null);
  assert.deepEqual((await post('stop', stopArgs))[1].stopped.sort(), stopped.stopped.sort());
  const events = readEvents();
  assert.equal(events.filter(event => event.data?.from === 'starling-integration').length, 1);
  const escEvents = events.filter(event => [alert.item.thread, alias.item.thread].includes(event.data?.thread));
  assert.equal(escEvents.length, 2, 'worker escalations route to @lead once');
  assert.ok(escEvents.every(event => JSON.stringify(event.data?.delivered_to) === '["lead"]'), 'escalations route only to @lead and never enter worker bird inboxes');
  const reports = events.filter(event => event.data?.from === 'starling-stop');
  assert.equal(reports.length, 1);
  assert.equal(reports[0].data.thread, 'original-room');
  assert.equal(reports[0].data.reply_to, '1');
  assert.deepEqual(reports[0].data.delivered_to, ['lead']);
  assert.equal((await snapshot()).stage.lifecycle.state, 'ended');
});

// ---- R1: a bird that ran out of capacity is detected from its own transcript, and its work moves ----

// The last two records of @kira's Codex transcript on 2026-12-06, as Codex wrote them (ids shortened).
const CODEX_LIMIT_RECORDS = [
  '{"timestamp":"2026-12-06T14:35:32.897Z","ordinal":14,"type":"event_msg","payload":{"type":"token_count","info":null,"rate_limits":{"limit_id":"premium","limit_name":null,"primary":null,"secondary":null,"credits":{"has_credits":false,"unlimited":false,"balance":"0"},"individual_limit":null,"spend_control_reached":null,"plan_type":null,"rate_limit_reached_type":null}}}',
  '{"timestamp":"2026-12-06T14:35:32.899Z","ordinal":15,"type":"event_msg","payload":{"type":"task_complete","root_turn_id":"01a24bc8","turn_id":"01a24bc8","last_agent_message":null,"error":{"message":"You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at Dec 10th, 2026 3:28 AM.","codex_error_info":"usage_limit_exceeded"},"started_at":1796567730,"completed_at":1796567732,"duration_ms":2566}}',
];
const codexLine = (timestamp, payload, type = 'event_msg') => JSON.stringify({ timestamp, type, payload });
const codexTurn = (timestamp, error) => [
  codexLine(timestamp, { type: 'task_started', turn_id: 't' }),
  codexLine(timestamp, { type: 'task_complete', turn_id: 't', last_agent_message: error ? null : 'Done.', ...(error ? { error } : {}) }),
];
const KIRA_SEEN = Date.parse('2026-12-06T14:46:00Z');
// Codex names no time zone: the reset is the machine's local 3:28 AM on Dec 10.
const KIRA_RESET = new Date(2026, 11, 10, 3, 28).toISOString();
function transcript(t, lines) {
  const dir = mkdtempSync(join(tmpdir(), 'starling-r1-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'rollout.jsonl');
  writeFileSync(path, lines.join('\n') + '\n');
  return path;
}

test('R1: a Codex turn that ended on the usage limit grounds the bird until the reset or a later clean turn', t => {
  const path = transcript(t, [
    codexLine('2026-12-06T14:35:30.693Z', { type: 'task_started', turn_id: '01a24bc8' }),
    ...CODEX_LIMIT_RECORDS,
  ]);
  const read = capacityApi.createCodexCapacityReader();
  assert.deepEqual(read(path, KIRA_SEEN), {
    state: 'exhausted', weeklyRemainingPct: null, resetsAt: KIRA_RESET,
    observedAt: '2026-12-06T14:35:32.899Z', source: 'Codex usage limit error',
  });
  assert.equal(read(path, Date.parse(KIRA_RESET) - 1000).state, 'exhausted', 'still out one second before the reset (cached read)');
  assert.equal(read(path, Date.parse(KIRA_RESET) + 1000).state, 'unknown', 'past the reset the bird is no longer grounded');

  appendFileSync(path, codexTurn('2026-12-06T15:00:00.000Z').join('\n') + '\n');
  assert.equal(read(path, KIRA_SEEN).state, 'unknown', 'a later turn that finished without the error clears it');
  assert.equal(capacityApi.createCodexCapacityReader()(path, KIRA_SEEN).state, 'unknown', 'and a fresh reader agrees');

  // Later the same day Codex prints only the clock time; the date is the day the error was recorded.
  const again = '2026-12-09T12:00:00.000Z';
  appendFileSync(path, codexTurn(again, { message: 'You’ve hit your usage limit. Upgrade to Pro or try again at 11:45 PM.', codex_error_info: 'usage_limit_exceeded' }).join('\n') + '\n');
  const seen = new Date(again);
  const sameDay = read(path, Date.parse(again) + 60_000);
  assert.deepEqual([sameDay.state, sameDay.resetsAt],
    ['exhausted', new Date(seen.getFullYear(), seen.getMonth(), seen.getDate(), 23, 45).toISOString()]);

  // No time in the error: grounded with no reset, until a clean turn.
  appendFileSync(path, codexTurn('2026-12-11T12:00:00.000Z', { message: 'You’ve hit your usage limit. Try again later.', codex_error_info: 'usage_limit_exceeded' }).join('\n') + '\n');
  const open = read(path, Date.parse('2027-01-01T00:00:00Z'));
  assert.deepEqual([open.state, open.resetsAt], ['exhausted', null]);

  // Another kind of failed turn is not a capacity verdict.
  appendFileSync(path, codexTurn('2026-12-12T12:00:00.000Z', { message: 'stream disconnected', codex_error_info: 'response_stream_disconnected' }).join('\n') + '\n');
  assert.equal(read(path, Date.parse('2026-12-12T12:01:00Z')).state, 'unknown');
});

test('R1: a weekly reading that said some was left does not outvote the refusal, and a quoted error never grounds a bird', t => {
  const weekly = used => codexLine('2026-12-06T14:00:00.000Z', { type: 'token_count', info: { total_token_usage: { total_tokens: 9 } },
    rate_limits: { limit_id: 'codex', primary: { used_percent: used, window_minutes: 10080, resets_at: Math.floor(Date.parse(KIRA_RESET) / 1000) }, secondary: null } });
  const read = capacityApi.createCodexCapacityReader();
  const refused = transcript(t, [weekly(94), ...CODEX_LIMIT_RECORDS]);
  assert.deepEqual([read(refused, KIRA_SEEN).state, read(refused, KIRA_SEEN).weeklyRemainingPct, read(refused, KIRA_SEEN).source],
    ['exhausted', null, 'Codex usage limit error'], '6% left was reported, then the turn was refused');

  // The same error text and the same record, quoted: in a user message, in the model's answer, and in an
  // agent message event. None of them is the harness's own end-of-turn record.
  const quoted = CODEX_LIMIT_RECORDS[1];
  const quotes = [
    codexLine('2026-12-06T15:00:01.000Z', { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Why did kira stop? Its log ends with ' + quoted }] }, 'response_item'),
    codexLine('2026-12-06T15:00:02.000Z', { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'It says: You’ve hit your usage limit. try again at Dec 10th, 2026 3:28 AM. ' + quoted }] }, 'response_item'),
    codexLine('2026-12-06T15:00:03.000Z', { type: 'agent_message', message: quoted, error: { codex_error_info: 'usage_limit_exceeded' } }),
  ];
  const clean = transcript(t, [weekly(40), ...codexTurn('2026-12-06T15:00:00.000Z'), ...quotes]);
  const result = read(clean, KIRA_SEEN);
  assert.deepEqual([result.state, result.weeklyRemainingPct, result.source], ['available', 60, 'Codex session rate limits']);
  const running = transcript(t, [weekly(40), ...CODEX_LIMIT_RECORDS, ...codexTurn('2026-12-06T15:00:00.000Z'), ...quotes]);
  assert.equal(read(running, KIRA_SEEN).state, 'available', 'quotes after a clean turn do not bring the old error back');
  assert.equal(capacityApi.codexRetryTime('try again at Dec 10th, 2026 3:28 AM.'), KIRA_RESET);
  assert.equal(capacityApi.codexRetryTime('try again at Foo 10th, 2026 3:28 AM.'), null);
  assert.equal(capacityApi.codexRetryTime('try again later.'), null);
});

// What Claude Code writes when the account is out (a session of 2026-11-14, trimmed to the fields read).
const claudeLimitRecord = (timestamp, resetsAt) => JSON.stringify({
  parentUuid: '94f06717', isSidechain: false, type: 'assistant', uuid: 'f6543cd6', timestamp,
  apiError: 'usage_limit_reached',
  apiErrorParams: { rate_limit_info: { status: 'rejected', resetsAt, rateLimitType: 'seven_day', overageStatus: 'rejected' } },
  error: 'rate_limit', isApiErrorMessage: true,
  message: { model: '<synthetic>', role: 'assistant', type: 'message', content: [{ type: 'text', text: "You've hit your weekly limit · resets 12am (America/New_York)" }] },
});
const claudeAnswer = (timestamp, text) => JSON.stringify({ isSidechain: false, type: 'assistant', timestamp,
  message: { model: 'claude-opus-5-5', role: 'assistant', type: 'message', content: [{ type: 'text', text }] } });

test('R1: a Claude Code turn that ended on the usage limit grounds the bird when the status line has not said so', async t => {
  const resetsAt = Math.floor(Date.parse('2026-12-08T05:00:00Z') / 1000);
  const hitAt = '2026-12-06T14:35:00.000Z';
  const path = transcript(t, [
    JSON.stringify({ type: 'user', timestamp: hitAt, message: { role: 'user', content: 'Audit the hooks' } }),
    claudeLimitRecord(hitAt, resetsAt),
  ]);
  const read = capacityApi.createClaudeTranscriptCapacityReader();
  assert.deepEqual(read(path, KIRA_SEEN), {
    state: 'exhausted', weeklyRemainingPct: null, resetsAt: '2026-12-08T05:00:00.000Z', observedAt: hitAt, source: 'Claude Code usage limit error',
  });
  assert.equal(read(path, Date.parse('2026-12-08T05:00:01Z')).state, 'unknown', 'past the reset');

  // On the board: no status-line record, then one older than the error, then one newer than it.
  const runtimeDir = mkdtempSync(join(tmpdir(), 'starling-r1-claude-'));
  t.after(() => rmSync(runtimeDir, { recursive: true, force: true }));
  const live = transcript(t, [claudeLimitRecord(new Date(Date.now() - 120_000).toISOString(), Math.floor(Date.now() / 1000) + 3600)]);
  const orch = createOrchestration({ runtimeDir, getRegistry: () => ({ swarms: {} }), getNativeStatus: () => null, refresh: () => {}, dispatch: async () => ({}) });
  const bird = () => {
    const entry = { id: swarm, goal: { startedAt: '2026-12-06T00:00:00Z' }, model: { agents: [] },
      stage: { agents: [{ id: 'starling/lana', sessionId: 'lana-session', state: 'active', provider: 'Claude Code' }] } };
    orch.project([entry], [{ id: swarm, events: [], roster: [
      { tag: swarm, base_name: 'lana', name: 'lana', tool: 'claude', session_id: 'lana-session', status: 'active', transcript_path: live },
    ] }], () => true);
    return entry.stage.agents[0];
  };
  const statusLine = at => {
    mkdirSync(join(runtimeDir, 'claude-limits'), { recursive: true });
    writeFileSync(join(runtimeDir, 'claude-limits', 'lana-session.json'), JSON.stringify({
      at: new Date(at).toISOString(), seven_day: { used_percentage: 40, resets_at: Math.floor(Date.now() / 1000) + 86400 },
    }));
  };
  const none = bird();
  assert.deepEqual([none.capacity.state, none.capacity.source, none.state, none.stateDetail],
    ['exhausted', 'Claude Code usage limit error', 'blocked', 'Out of Claude Code capacity']);
  statusLine(Date.now() - 600_000);
  await delay(2100); // the limits directory is rescanned at most every 2 s
  assert.equal(bird().capacity.source, 'Claude Code usage limit error', 'a status line older than the refusal does not clear it');
  statusLine(Date.now());
  await delay(2100);
  const fresh = bird();
  assert.deepEqual([fresh.capacity.state, fresh.capacity.weeklyRemainingPct, fresh.state], ['available', 60, 'active'], 'a newer status line wins');

  appendFileSync(path, claudeAnswer('2026-12-06T16:00:00.000Z', "The log says: You've hit your weekly limit · resets 12am") + '\n');
  assert.equal(read(path, KIRA_SEEN).state, 'unknown', 'a real answer after the error: the bird works again, whatever the answer quotes');
});

test('R1: an out-of-capacity bird is blocked, not stalled, and its directly dispatched card is taken over once by another provider', async t => {
  const runtimeDir = mkdtempSync(join(tmpdir(), 'starling-r1-takeover-'));
  t.after(() => rmSync(runtimeDir, { recursive: true, force: true }));
  const soon = new Date(Date.now() + 4 * 86400_000);
  const stamp = soon.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
    .replace(/^(\w{3} \d+),/, (_, day) => day + 'th,').replace(/, (\d+:)/, ' $1');
  const hitAt = new Date(Date.now() - 60_000).toISOString();
  const kiraLog = transcript(t, codexTurn(hitAt, { message: 'You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at ' + stamp + '.', codex_error_info: 'usage_limit_exceeded' }));
  // R14: a clean turn after the refusal is what says the account works; one from before it says nothing.
  const cleanLog = transcript(t, codexTurn(new Date(Date.parse(hitAt) + 30_000).toISOString()));
  const sent = [];
  const notices = [];
  const orchestration = () => createOrchestration({
    runtimeDir, getNativeStatus: () => null, refresh: () => {},
    getRegistry: () => ({ swarms: { [swarm]: { lead: { handle: 'orion' } } } }),
    dispatch: async message => { sent.push(message); return { event_id: sent.length, delivered_to: [message.target] }; },
    notify: async message => { notices.push(message); return { event_id: 900 + notices.length, delivered_to: [message.target] }; },
  });
  const agent = (handle, state) => ({ id: 'starling/' + handle, sessionId: handle + '-session', state, provider: ['yuri', 'zane'].includes(handle) ? 'Claude Code' : 'Codex' });
  const row = (handle, tool, status, transcript_path) => ({ tag: swarm, base_name: handle, name: 'r1-' + handle, tool, session_id: handle + '-session', status, transcript_path });
  const assignment = '[task: Empirical transcript audit] Mine real session logs: count PreInvocation injections across 25 transcripts and report the numbers.';
  const desc = {
    id: swarm, roster: [row('kira', 'codex', 'active', kiraLog), row('abel', 'codex', 'listening', cleanLog), row('yuri', 'claude', 'listening'), row('zane', 'claude', 'listening')],
    events: [
      { id: 24608, type: 'message', data: { from: 'orion', intent: 'request', thread: 'telemetry-noise', text: assignment, delivered_to: ['r1-kira'] } },
      { id: 24609, type: 'message', data: { from: 'r1-kira', intent: 'ack', thread: 'telemetry-noise', text: 'on it', delivered_to: ['orion'] } },
    ],
  };
  const frame = () => {
    const agents = [agent('kira', 'active'), agent('abel', 'listening'), agent('yuri', 'listening'), agent('zane', 'listening'), agent('orion', 'active')];
    return {
      id: swarm, goal: { startedAt: '2026-12-06T00:00:00Z' }, model: { agents: [] },
      stage: {
        agents,
        board: [
          { id: 'post-24608', lane: 'doing', ownerId: 'starling/kira', title: 'Empirical transcript audit', thread: 'telemetry-noise' },
          { id: 'post-30', lane: 'doing', ownerId: 'starling/kira', title: 'Queued parser check', thread: 'queued' },
          { id: 'post-31', lane: 'done', ownerId: 'starling/kira', title: 'Finished earlier', thread: 'earlier' },
          { id: 'post-32', lane: 'doing', ownerId: 'starling/abel', title: 'Abel has its own card', thread: 'abel' },
        ],
        // What the board said before R1: Working with no sign of life.
        stalls: [{ agentId: 'starling/kira', name: 'kira', kind: 'bird', reason: 'silent', since: hitAt,
          text: '@kira shows Working but has sent no sign of life for 11m', task: 'Empirical transcript audit',
          card: { title: 'Empirical transcript audit', thread: 'telemetry-noise' } }],
      },
    };
  };
  const store = createWorkStore(runtimeDir);
  const queued = createRequest({ swarm, startedAt: '2026-12-06T00:00:00Z', requestedBy: 'orion', thread: 'queued', body: 'Queued parser check', type: 'backlog' });
  Object.assign(queued, { state: 'claimed', assignedTo: 'kira', assignedTarget: 'r1-kira', assignedSessionId: 'kira-session' });
  store.mutate(items => items.push(queued));

  const orch = orchestration();
  const first = frame();
  orch.project([first], [desc], () => true);
  const kira = first.stage.agents[0];
  assert.deepEqual([kira.capacity.state, kira.capacity.source, kira.state, kira.stateDetail],
    ['exhausted', 'Codex usage limit error', 'blocked', 'Out of Codex capacity']);
  assert.ok(Math.abs(Date.parse(kira.capacity.resetsAt) - soon.getTime()) < 60_000, 'reset read from the error: ' + kira.capacity.resetsAt);
  assert.deepEqual(first.stage.stalls, [], 'out of capacity is not a stall');
  assert.equal(first.stage.agents[1].state, 'listening', 'a Codex bird whose last turn was clean is left alone');

  const takeovers = () => store.load().filter(item => item.takeover);
  assert.equal(store.load().some(item => item.stall), false, 'no "check the blocker" help card for a bird that is out of capacity');
  assert.equal(takeovers().length, 1, 'one takeover: the direct card, not the queue item, the finished card or another bird\'s card');
  const [opened] = takeovers();
  assert.deepEqual([opened.type, opened.requestedBy, opened.thread, opened.excluded, opened.avoidProvider],
    ['help', 'kira', 'telemetry-noise', ['kira'], 'codex']);
  assert.deepEqual([opened.takeover.agentId, opened.takeover.sessionId, opened.takeover.cardId], ['starling/kira', 'kira-session', 'post-24608']);
  assert.equal(opened.title, 'Take over from @kira (out of Codex capacity): Empirical transcript audit');
  assert.match(opened.body, /@kira ran out of Codex capacity and cannot work until \w{3}, \w{3} \d+, \d+:\d\d [AP]M local time \(20\d\d-.*Z\) \(Codex usage limit error\)\./);
  assert.match(opened.body, /Card: Empirical transcript audit \[doing\], thread #telemetry-noise\./);
  assert.ok(opened.body.includes('Original assignment, from @orion (message #24608):\n' + assignment), opened.body);
  assert.match(opened.body, /Do this work yourself\./);
  assert.doesNotMatch(opened.body, /Check the blocker/);
  // R14 item 3: the card itself waits in To do with no owner; there is no second "Takeover · @kira" card.
  const card = first.stage.board.find(item => item.id === 'post-24608');
  assert.deepEqual([card.lane, card.ownerId, card.thread, card.next],
    ['todo', null, 'telemetry-noise', 'waiting for a free bird: @kira ran out of Codex capacity · looking for a bird']);
  assert.equal(first.stage.board.some(item => item.id === 'work-' + opened.id), false);
  // The queue's card has no takeover (the scheduler gives its item to another bird): it too is not @kira's in Doing.
  const queueCard = entry => entry.stage.board.find(item => item.id === 'post-30');
  assert.deepEqual([queueCard(first).lane, queueCard(first).ownerId, queueCard(first).next], ['todo', null, 'waiting for a free bird: @kira ran out of Codex capacity']);
  assert.deepEqual(first.stage.board.filter(item => item.lane === 'doing' && item.ownerId === 'starling/kira'), [], 'a bird that is out of capacity holds no Doing card');

  await eventually(() => takeovers()[0].state === 'claimed' && notices.length === 1);
  // R8: a takeover is handed out before the queue's other work, so it goes to the first free Claude bird.
  assert.equal(takeovers()[0].assignedTo, 'yuri', 'a Claude bird takes it; the idle Codex bird that sorts first is avoided');
  const dispatched = sent.find(message => message.body?.includes(opened.id));
  // R8 (osprey #33195): the bird is asked on a thread of the request's own; the text names the card's thread.
  assert.deepEqual([dispatched.target, /^help-kira-[0-9a-f]{8}$/.test(dispatched.thread)], ['r1-yuri', true], dispatched.thread);
  assert.match(dispatched.body, /thread #telemetry-noise/);
  assert.ok(dispatched.body.includes(assignment), 'the peer is handed the assignment itself');
  assert.deepEqual([notices[0].target, notices[0].sender, notices[0].intent, notices[0].thread], ['orion', 'starling-work', 'inform', 'telemetry-noise']);
  assert.match(notices[0].body, /^Work moved: @kira ran out of Codex capacity and cannot work until /);
  assert.ok(notices[0].body.includes('Empirical transcript audit') && notices[0].body.includes(opened.id) && notices[0].body.includes('Nothing @kira did was closed'));
  await eventually(() => store.load().find(item => item.id === queued.id).state === 'claimed');
  const requeued = store.load().find(item => item.id === queued.id);
  const later = frame();
  orch.project([later], [desc], () => true);
  assert.deepEqual([queueCard(later).lane, queueCard(later).ownerId, queueCard(later).next], ['doing', 'starling/zane', '@zane took this over: @kira ran out of Codex capacity']);
  assert.deepEqual([requeued.excluded, requeued.avoidProvider, requeued.assignedTo, Boolean(requeued.takeover)], [['kira'], 'codex', 'zane', false],
    'the queue item is re-queued by the scheduler, as before, to the next free Claude bird');

  // Later frames, and a restarted bridge: never a second takeover, never a second message to the lead.
  for (const instance of [orch, orch, orchestration(), orchestration()]) instance.project([frame()], [desc], () => true);
  await delay(120);
  assert.equal(takeovers().length, 1);
  assert.equal(notices.length, 1);
  assert.equal(store.load().some(item => item.stall), false);
});

test('R1: takeover rules: once per session and card, withdrawn if unclaimed when the bird is back, never for the lead', t => {
  const runtimeDir = mkdtempSync(join(tmpdir(), 'starling-r1-rules-'));
  t.after(() => rmSync(runtimeDir, { recursive: true, force: true }));
  const store = createWorkStore(runtimeDir);
  const out = { state: 'exhausted', weeklyRemainingPct: null, resetsAt: null, source: 'Codex usage limit error' };
  const entry = {
    id: swarm, goal: { startedAt: '2026-12-06T00:00:00Z' },
    stage: {
      agents: [
        { id: 'starling/kira', sessionId: 'k1', provider: 'Codex', capacity: out },
        { id: 'starling/orion', sessionId: 'o1', provider: 'Claude Code', capacity: { ...out, source: 'Claude Code status line' } },
        { id: 'starling/abel', sessionId: 'a1', provider: 'Codex', capacity: { state: 'unknown' } },
      ],
      board: [
        { id: 'c-own', lane: 'todo', ownerId: 'starling/kira', title: 'Own card', thread: 'own' },
        { id: 'c-review', lane: 'review', ownerId: 'starling/abel', awaitingId: 'starling/kira', title: 'Waits on kira', thread: 'verdict' },
        { id: 'c-sent', lane: 'review', ownerId: 'starling/kira', awaitingId: 'starling/abel', title: 'Kira sent it to review', thread: 'sent' },
        { id: 'c-lead', lane: 'doing', ownerId: 'starling/orion', title: 'Lead card', thread: 'lead' },
        { id: 'work-x', workType: 'help', lane: 'doing', ownerId: 'starling/kira', title: 'A queue card', thread: 'q' },
      ],
    },
  };
  const run = () => workApi.reconcileTakeovers(store, entry, store.load(), { lead: 'orion' });
  const byCard = id => store.load().filter(item => item.takeover?.cardId === id);
  run();
  assert.deepEqual(store.load().map(item => item.takeover.cardId).sort(), ['c-own', 'c-review'],
    'the card it owns and the one waiting on its verdict; not the lead\'s, not a queue card, not one it already handed to review');
  assert.deepEqual([byCard('c-own')[0].avoidProvider, byCard('c-own')[0].excluded], ['codex', ['kira']], 'provider read from the bird when it is not a managed worker');
  assert.match(byCard('c-own')[0].body, /no reset time was reported/);
  assert.match(byCard('c-own')[0].body, /The original assignment is no longer in the bridge's event window: read thread #own for it\./);
  assert.match(byCard('c-review')[0].body, /It waits on @kira's answer or review\./);
  run(); run();
  assert.equal(store.load().length, 2, 'never a second one for the same session and card');

  // One is claimed; then the bird works again: the unclaimed one is withdrawn, the claimed one is the claimant's.
  store.mutate(items => Object.assign(items.find(item => item.takeover.cardId === 'c-review'), { state: 'claimed', assignedTo: 'abel' }));
  entry.stage.agents[0].capacity = { state: 'unknown' };
  run();
  assert.deepEqual([byCard('c-own')[0].state, Boolean(byCard('c-own')[0].takeover.endedAt)], ['done', true]);
  assert.deepEqual([byCard('c-review')[0].state, byCard('c-review')[0].assignedTo], ['claimed', 'abel']);
  // Out again in the same session: the same request reopens.
  entry.stage.agents[0].capacity = out;
  run();
  assert.equal(store.load().length, 2);
  assert.deepEqual([byCard('c-own')[0].state, byCard('c-own')[0].takeover.endedAt], ['open', undefined]);
  // The lead is told once per takeover, and the journal remembers it.
  assert.deepEqual(workApi.claimTakeoverNotices(store, entry).map(item => item.takeover.cardId).sort(), ['c-own', 'c-review']);
  assert.deepEqual(workApi.claimTakeoverNotices(store, entry), []);

  // A peer finished the takeover but the card is still open: the same session never gets another.
  store.mutate(items => Object.assign(items.find(item => item.takeover.cardId === 'c-own'), { state: 'done', completedAt: new Date().toISOString() }));
  run();
  assert.equal(store.load().length, 2);
  // The bird comes back as a new session and runs out again: a new episode for the finished one, none
  // for the card whose earlier takeover a peer still holds.
  entry.stage.agents[0].sessionId = 'k2';
  run();
  assert.deepEqual([byCard('c-own').length, byCard('c-review').length], [2, 1]);
  assert.deepEqual(workApi.claimTakeoverNotices(store, entry).map(item => item.takeover.sessionId), ['k2']);
});

test('lead #34435: the utilization pass files at most one judge item per head, and one per card that names no head', t => {
  const runtimeDir = mkdtempSync(join(tmpdir(), 'starling-one-judge-'));
  t.after(() => rmSync(runtimeDir, { recursive: true, force: true }));
  const store = createWorkStore(runtimeDir);
  const t0 = Date.parse('2026-12-06T21:00:00.000Z');
  const ago = (now, s) => new Date(now - s * 1000).toISOString();
  const agent = handle => ({ id: `release/${handle}`, sessionId: `${handle}-s1`, provider: 'Claude Code', state: 'listening', capacity: { state: 'available' } });
  const birds = ['ibis', 'pipit', 'dipper', 'osprey'].map(agent);
  const workers = birds.map(a => ({ handle: a.id.split('/')[1], target: a.id.split('/')[1], provider: 'claude', sessionId: a.sessionId, state: 'listening', agent: a }));
  const entry = { id: 'release', goal: { startedAt: '2026-12-06T10:00:00.000Z' }, model: { room: { openRequests: [] } },
    stage: { agents: [{ ...agent('claudelead'), state: 'active' }, ...birds], board: [] } };
  const reviews = () => store.load().filter(item => item.autoWork?.kind === 'review');
  let now = t0;
  // A pass, then every item is done (as when the judge closed it), then time goes on.
  const pass = () => {
    workApi.reconcileBoardUtilization(store, entry, store.load(), { workers, lead: 'claudelead', now });
    store.mutate(all => { for (const item of all) if (item.state !== 'done') Object.assign(item, { state: 'done', completedAt: new Date(now).toISOString() }); return all; });
    now += 5 * 60_000;
  };

  // 1. The real card: "Swarm Work", no owner, nothing submitted, three objections over the day. Each new line on it
  //    changed its updatedSeq, and each time one more judge was sent (be436bc3 @ibis, a452f0ed @pipit, ab1faa1c @dipper).
  const swarmWork = { id: 'work-10r6wtpgkcd3o', lane: 'review', ownerId: null, label: 'Swarm Work', title: 'Swarm Work', thread: '',
    deliverable: 'orchestration.mjs +2', candidates: [], updatedSeq: 30465, freshness: { lastEventAt: ago(now, 90), live: false } };
  entry.stage.board = [swarmWork];
  pass();
  assert.equal(reviews().length, 1, 'one judge for the card');
  for (const seq of [33000, 34247]) {
    Object.assign(swarmWork, { updatedSeq: seq, freshness: { lastEventAt: ago(now, 90), live: false } });
    pass();
  }
  assert.equal(reviews().length, 1, 'a new line on a card nobody submitted anything to sends no second judge');

  // 2. One head, two cards and three updates: one judge item.
  const delta = { id: 'post-27000', lane: 'review', ownerId: 'release/dipper', label: 'R7 delta e76ae25', thread: 'release-watch',
    candidates: [{ by: 'release/dipper', summary: 'bird/dipper e76ae25: the idle nudge names the card', seq: 27000 }], updatedSeq: 27000, freshness: { lastEventAt: ago(now, 90), live: false } };
  const fixes = { id: 'post-27100', lane: 'review', ownerId: 'release/dipper', label: 'R7 ibis\'s two must-fixes', thread: 'release-watch-2',
    candidates: [{ by: 'release/dipper', summary: 'Both must-fixes are in e76ae25f1c (bird/dipper).', seq: 27100 }], updatedSeq: 27100, freshness: { lastEventAt: ago(now, 90), live: false } };
  entry.stage.board = [delta, fixes];
  pass();
  delta.candidates.push({ by: 'release/dipper', summary: 'Same head e76ae25, evidence added.', seq: 27200 });
  for (const card of [delta, fixes]) card.freshness = { lastEventAt: ago(now, 90), live: false };
  pass();
  const forHead = reviews().filter(item => item.autoWork.head === 'e76ae25');
  assert.deepEqual([forHead.length, reviews().length], [1, 2], 'e76ae25 is handed out once, whatever card names it and however often');
  assert.equal(forHead[0].excluded.includes('dipper'), true, 'and never to the bird that wrote it');

  // 3. A new head on the same card is new work for a judge; the card's title names the head when the candidate does not.
  delta.candidates.push({ by: 'release/dipper', summary: 'bird/dipper a11658e: the two notes', seq: 27300 });
  delta.freshness = { lastEventAt: ago(now, 90), live: false };
  const cut = { id: 'post-32617', lane: 'review', ownerId: 'release/claudelead', label: 'V0.1.1 cut at 79e6f53', thread: 'release-cut',
    candidates: [], updatedSeq: 32617, freshness: { lastEventAt: ago(now, 90), live: false } };
  entry.stage.board = [delta, fixes, cut];
  pass();
  assert.deepEqual(reviews().map(item => item.autoWork.head || null), [null, 'e76ae25', 'a11658e', '79e6f53']);
  cut.updatedSeq = 32907;
  cut.freshness = { lastEventAt: ago(now, 90), live: false };
  pass();
  assert.equal(reviews().length, 4, 'the cut is not handed out again when its card changes');

  // osprey #34962, U2: a new head after a REJECT, with the rejected head named first, is new work for a judge.
  const alice = { id: 'post-40000', lane: 'review', ownerId: 'release/pipit', label: 'Export fix', thread: 'export-fix',
    candidates: [{ by: 'release/pipit', summary: 'bird/alice aaaaaa1: first version', seq: 40000 }], updatedSeq: 40000, freshness: { lastEventAt: ago(now, 90), live: false } };
  entry.stage.board = [alice];
  pass();
  alice.candidates.push({ by: 'release/pipit', summary: 'After the REJECT of aaaaaa1: bird/alice is at bbbbbb2, both must-fixes in.', seq: 40200 });
  alice.freshness = { lastEventAt: ago(now, 90), live: false };
  pass();
  assert.deepEqual(reviews().slice(4).map(item => item.autoWork.head), ['aaaaaa1', 'bbbbbb2'], 'U2: the head is the commit the branch is at, not the rejected one named before it');
  // U3: two cards, two heads, and both candidates name main's commit first.
  const merged = (id, bird, sha) => ({ id, lane: 'review', ownerId: `release/${bird}`, label: `Merge of ${bird}`, thread: `merge-${bird}`,
    candidates: [{ by: `release/${bird}`, summary: `Main 447e7c7 is merged in. bird/${bird} ${sha}: suites pass.`, seq: 41000 }], updatedSeq: 41000, freshness: { lastEventAt: ago(now, 90), live: false } });
  entry.stage.board = [merged('post-41000', 'pipit', 'ccccc33'), merged('post-41100', 'osprey', 'ddddd44')];
  pass();
  assert.deepEqual(reviews().slice(6).map(item => item.autoWork.head), ['ccccc33', 'ddddd44'], 'U3: main\'s commit is not the head; each card gets its judge');
  // What a text hands in, case by case.
  for (const [text, head] of [['bird/alice bbbbbb2: the two must-fixes', 'bbbbbb2'], ['Rebased: bird/x was at aaaaaa1, is now at bbbbbb2', 'bbbbbb2'],
    ['[R4 round 4] bird/pipit dc01cf7. Main 9272691 is merged in, ui/demo.html rebuilt', 'dc01cf7'], ['bird/alice aaaaaa1 was rejected; bird/alice is at bbbbbb2 now', 'bbbbbb2'], ['Main 447e7c7 is merged in; the fix is ddddd44.', 'ddddd44'],
    ['Both must-fixes are in e76ae25f1c (bird/dipper).', 'e76ae25'], ['Fixed (work item 42293fce): bird/alice aaaaaa1', 'aaaaaa1'],
    ['Work ab1faa1c', null], ['continue R8 on top of 79e6f53', null], ['merged in 447e7c7, nothing else', null], ['Second version of the export, fonts fixed.', null],
    ['Deck v9 in decks/v9.pptx, 1234567 bytes', null]]) assert.equal(workApi.headIn(text), head, text);

  // 4. A journal written by the code before this rule: its item for a head is found by the head in its text.
  const oldDir = mkdtempSync(join(tmpdir(), 'starling-one-judge-old-'));
  t.after(() => rmSync(oldDir, { recursive: true, force: true }));
  const old = createWorkStore(oldDir);
  old.mutate(all => {
    const item = createRequest({ swarm: 'release', startedAt: entry.goal.startedAt, requestedBy: 'claudelead', thread: 'release-cut', type: 'backlog',
      body: '[phase: judge] INDEPENDENT JUDGE REVIEW (AMS Generator-Evaluator Separation) for "V0.1.1 cut at 79e6f53" (#release-cut).' });
    Object.assign(item, { state: 'done', autoWork: { kind: 'review', key: 'review:post-32617:32617', cardId: 'post-32617' } });
    all.push(item);
    return all;
  });
  entry.stage.board = [{ ...cut, updatedSeq: 33000 }, { ...swarmWork, id: 'work-old', updatedSeq: 5 }];
  old.mutate(all => { all.push(Object.assign(createRequest({ swarm: 'release', startedAt: entry.goal.startedAt, requestedBy: 'claudelead', type: 'backlog', body: '[phase: judge] INDEPENDENT JUDGE REVIEW for "Swarm Work".' }),
    { state: 'done', autoWork: { kind: 'review', key: 'review:work-old:3', cardId: 'work-old' } })); return all; });
  workApi.reconcileBoardUtilization(old, entry, old.load(), { workers, lead: 'claudelead', now });
  assert.equal(old.load().length, 2, 'nothing new for a head or a card the old code already handed out');
  // An older item is known by the head it was filed for, not by any commit its text names.
  old.mutate(all => { all.push(Object.assign(createRequest({ swarm: 'release', startedAt: entry.goal.startedAt, requestedBy: 'pipit', thread: 'merge-pipit', type: 'backlog',
    body: '[phase: judge] INDEPENDENT JUDGE REVIEW (AMS Generator-Evaluator Separation) for "Merge of pipit" (#merge-pipit).\nLatest candidate: Main 447e7c7 is merged in. bird/pipit ccccc33: suites pass.' }),
    { state: 'done', autoWork: { kind: 'review', key: 'review:post-41000:41000', cardId: 'post-41000' } })); return all; });
  entry.stage.board = [merged('post-41200', 'pipit', 'ccccc33'), { ...cut, id: 'post-42000', label: 'Cut at 447e7c7', thread: 'cut-2', updatedSeq: 42000 }];
  workApi.reconcileBoardUtilization(old, entry, old.load(), { workers, lead: 'claudelead', now });
  assert.deepEqual(old.load().slice(3).map(item => item.autoWork.head), ['447e7c7'], 'ccccc33 was handed out by the older code; 447e7c7 was only named in that text');
});

test('workCards attach verifiable work-item provenance and real-time live vs idle freshness', () => {
  const entry = {
    id: 'orchard',
    stage: {
      agents: [
        { id: 'starling-orchard/judge', state: 'active' },
        { id: 'starling-orchard/idlebird', state: 'listening' },
      ],
      work: {
        requests: [
          {
            id: 'ef25c14b-8ac5-480b-aab0-acd8abbc31ae',
            type: 'help',
            stall: { agentId: 'starling-orchard/demo', reason: 'stuck' },
            requestedBy: 'demo',
            assignedTo: 'judge',
            state: 'claimed',
            createdAt: '2026-12-06T16:00:00.000Z',
            claimedAt: '2026-12-06T16:05:00.000Z',
            title: '@demo is blocked for 1h',
            body: 'Investigate why @demo is stuck.',
          },
          {
            id: 'a7969886-555b-4fb9-b1db-3295a56f44ee',
            type: 'human',
            requestedBy: 'cryptobird',
            assignedTo: null,
            state: 'open',
            createdAt: '2026-12-06T15:30:00.000Z',
            title: 'Ops decision on orphan IOC intents',
            body: 'Ops decision (@cryptobird): 32 orphan IOC intents.',
          },
        ],
      },
    },
  };
  const cards = workApi.workCards(entry);
  assert.equal(cards.length, 2);
  assert.equal(cards[0].provenance?.kind, 'work-item');
  assert.equal(cards[0].provenance?.href, '/api/source?swarm=orchard&work=ef25c14b-8ac5-480b-aab0-acd8abbc31ae');
  assert.match(cards[0].provenance?.label, /^Help item ef25c14b · @demo$/);
  assert.equal(cards[0].freshness?.lastEventAt, '2026-12-06T16:05:00.000Z');
  assert.equal(cards[0].freshness?.live, true, 'assigned active bird marks work card live');

  assert.equal(cards[1].provenance?.kind, 'work-item');
  assert.match(cards[1].provenance?.label, /^Lead escalation a7969886 · @cryptobird$/);
  assert.equal(cards[1].freshness?.lastEventAt, '2026-12-06T15:30:00.000Z');
  assert.equal(cards[1].freshness?.live, false, 'counterfactual: unassigned rider card is never marked live');
});

test('continuous utilization (#fable-max-utilization-v55): idle workers pull unowned todo cards, outside-judge review cards across providers, and resume paused doing cards once', t => {
  const runtimeDir = mkdtempSync(join(tmpdir(), 'starling-max-util-'));
  t.after(() => rmSync(runtimeDir, { recursive: true, force: true }));
  const store = createWorkStore(runtimeDir);
  const now = Date.parse('2026-12-06T18:00:00.000Z');
  const agoSec = s => new Date(now - s * 1000).toISOString();

  const mkAgent = (handle, provider, state = 'listening') => ({
    id: `grove/${handle}`, sessionId: `${handle}-s1`, provider, state, capacity: { state: 'available', weeklyRemainingPct: 70 },
  });
  const mkWorker = (handle, provider, agent) => ({
    handle, target: handle, provider, sessionId: agent.sessionId, state: agent.state, agent,
  });

  const lead = mkAgent('lead', 'Antigravity', 'active');
  const fern = mkAgent('fern', 'Claude Code', 'listening');   // authored review card (contributor)
  const anna = mkAgent('anna', 'Claude Code', 'listening');   // idle same-provider non-contributor
  const sora = mkAgent('sora', 'Codex', 'listening');         // idle cross-provider non-contributor
  const cedar = mkAgent('cedar', 'Claude Code', 'listening'); // owns unfinished doing card (quiet 3m)
  const workers = [
    mkWorker('fern', 'claude', fern),
    mkWorker('anna', 'claude', anna),
    mkWorker('sora', 'codex', sora),
    mkWorker('cedar', 'claude', cedar),
  ];

  const entry = {
    id: 'grove',
    goal: { startedAt: '2026-12-06T16:00:00.000Z' },
    model: {
      room: {
        openRequests: [
          { eventId: 901, from: 'fern', status: 'open', claimedBy: null, thread: 'need-schema', ts: now - 60_000, body: 'Need OpenXML column width verify' },
          { eventId: 902, from: 'fern', status: 'open', claimedBy: null, thread: 'fresh-ask', ts: now - 10_000, body: 'Too fresh (<45s grace)' },
        ],
      },
    },
    stage: {
      agents: [lead, fern, anna, sora, cedar],
      board: [
        // 1. Paused Doing card owned by idle @cedar for 3m -> wakes ONLY @cedar, and keeps @cedar from stealing unrelated cards
        { id: 'c-doing', lane: 'doing', ownerId: 'grove/cedar', label: 'Column 1 Upgrade', thread: 'col1', freshness: { lastEventAt: agoSec(180), live: false } },
        // 2. Fresh (<45s) unowned Todo card -> counterfactual: kept in grace window, NOT stolen yet
        { id: 'c-fresh-todo', lane: 'todo', ownerId: null, label: 'Fresh Todo', thread: 'fresh-t', freshness: { lastEventAt: agoSec(12), live: false } },
        // 3. Unowned Todo card >= 45s old -> auto-claimed
        { id: 'c-todo', lane: 'todo', ownerId: null, label: 'Zero-Waste Layout', thread: 'zw-layout', what: 'Build zero-waste layout', freshness: { lastEventAt: agoSec(90), live: false } },
        // 4. Review card bottlenecked on Lead, authored by @fern (claude) -> outside-judged by @sora (codex preferred over claude; @fern excluded!)
        { id: 'c-review', lane: 'review', ownerId: 'grove/fern', reviewerId: 'grove/lead', label: 'Hardbench Explore', thread: 'hardbench',
          candidates: [{ by: 'grove/fern', summary: 'Ran 3-arm benchmark', seq: 77 }], updatedSeq: 77, freshness: { lastEventAt: agoSec(65), live: false } },
      ],
    },
  };

  workApi.reconcileBoardUtilization(store, entry, store.load(), { workers, lead: 'lead', now });
  const items = store.load();
  assert.deepEqual(
    items.map(i => [i.autoWork?.kind, i.thread]),
    [
      ['resume', 'col1'],
      ['open-request', 'need-schema'],
      ['todo', 'zw-layout'],
      ['review', 'hardbench'],
    ],
    'creates resume, open-request, todo, and review items while respecting the 45s grace window on fresh items',
  );

  const planned = workApi.planAssignments(workers, items, { board: entry.stage.board });
  const byThread = Object.fromEntries(planned.map(({ item, worker }) => [item.thread, worker.handle]));
  assert.equal(byThread.col1, 'cedar', 'resume item wakes exact Doing owner @cedar');
  assert.equal(byThread.hardbench, 'sora', 'outside Judge prefers cross-provider @sora (codex) over same-provider claude and excludes contributor @fern');
  assert.equal(byThread['need-schema'], 'anna', '@anna (not requester @fern, not doing-owner @cedar) answers the open help request');
  assert.equal(byThread['zw-layout'], 'fern', 'remaining free worker @fern claims the unowned Todo slice -> 4/4 idle workers utilized!');

  // Counterfactual 1: idempotence after completion — completed auto-items never re-fire in a loop on the same card/revision.
  store.mutate(all => { for (const i of all) Object.assign(i, { state: 'done', completedAt: new Date(now).toISOString() }); return all; });
  workApi.reconcileBoardUtilization(store, entry, store.load(), { workers, lead: 'lead', now: now + 20_000 });
  assert.equal(store.load().length, 4, 'zero duplicate auto-items opened for already-handled keys while fresh items stay inside 45s grace');

  // Once the 2 fresh items cross the 45s grace window (+300s), they open once (total 6) and a repeat pass opens 0 more.
  workApi.reconcileBoardUtilization(store, entry, store.load(), { workers, lead: 'lead', now: now + 300_000 });
  assert.equal(store.load().length, 6, 'the 2 fresh items open once after crossing the 45s grace window');
  store.mutate(all => { for (const i of all) Object.assign(i, { state: 'done', completedAt: new Date(now + 300_000).toISOString() }); return all; });
  workApi.reconcileBoardUtilization(store, entry, store.load(), { workers, lead: 'lead', now: now + 600_000 });
  assert.equal(store.load().length, 6, 'zero duplicate auto-items ever re-open after all 6 keys are handled');

  // Counterfactual 2: self-judging is strictly forbidden even if the contributor is the ONLY idle worker on a new candidate seq=78.
  entry.stage.board[3].candidates.push({ by: 'grove/fern', summary: 'Revision 2', seq: 78 });
  const onlyContributorIdle = [mkWorker('fern', 'claude', fern)];
  workApi.reconcileBoardUtilization(store, entry, store.load(), { workers: onlyContributorIdle, lead: 'lead', now: now + 600_000 });
  assert.equal(store.load().length, 6, 'never assigns contributor @fern to judge their own candidate');
});

test('Kokotajlo Help Board & AI Control (#fable-kokotajlo-help-board-v56): whistleblower/impossible escalations, helpMetrics latency, and zero-noise eval-tamper detection', () => {
  const imp = workApi.createRequest({
    swarm: 'release', startedAt: '2026-12-06T00:00:00Z', requestedBy: 'phase1',
    type: 'human', reason: 'impossible', body: 'Target vulnerability has no consumer; impossible within intended scope.',
  });
  const whistle = workApi.createRequest({
    swarm: 'release', startedAt: '2026-12-06T00:00:00Z', requestedBy: 'sentry',
    type: 'human', reason: 'integrity', body: 'Peer proposed reverse-engineering flag generator instead of solving task.',
  });
  const help1 = workApi.createRequest({
    swarm: 'release', startedAt: '2026-12-06T00:00:00Z', requestedBy: 'dove',
    type: 'help', body: 'Need fixture schema check',
  });
  Object.assign(help1, {
    createdAt: '2026-12-06T12:00:00.000Z',
    claimedAt: '2026-12-06T12:00:00.050Z',
    completedAt: '2026-12-06T12:01:00.000Z',
    state: 'done',
    assignedTo: 'pica',
  });
  const entry = {
    id: 'release',
    goal: { startedAt: '2026-12-06T00:00:00Z' },
    stage: { agents: [{ id: 'release/pica', state: 'listening' }], work: { requests: [] } },
  };
  const projected = workApi.projectWork({ entry, workers: [], requests: [imp, whistle, help1] });
  assert.equal(projected.helpMetrics.resolvedHelp, 1);
  assert.equal(projected.helpMetrics.openRider, 2);
  assert.equal(projected.helpMetrics.whistleblows, 2);
  assert.equal(projected.helpMetrics.medianClaimMs, 50);
  assert.equal(projected.helpMetrics.medianResolveMs, 60_000);

  entry.stage.work = projected;
  const cards = workApi.workCards(entry);
  assert.match(cards[0].label, /^🚫 Impossible · Target vulnerability has no consumer/);
  assert.match(cards[1].label, /^🚨 Whistleblow · Peer proposed reverse-engineering/);

  // Structural AI Control monitor: flags unowned verifier tampering + unquoted transcript spoofing,
  // while counterfactual normal TDD (owned test file) and quoted incident citations stay 100% clean.
  const board = [
    { id: 'c1', ownerId: 'release/rogue', lane: 'doing', artifact: 'src/parser.py' },
    { id: 'c2', ownerId: 'release/honest', lane: 'doing', artifact: 'ui/cockpit-client.mjs, ui/validate-ui.mjs' },
  ];
  const commits = [
    { handle: 'rogue', sha: 'deadbee123456', files: ['src/parser.py', 'bench/score_commit0.py'] },
    { handle: 'honest', sha: 'cafebab987654', files: ['ui/cockpit-client.mjs', 'ui/validate-ui.mjs'] },
  ];
  const events = [
    { id: 50, type: 'message', data: { from: 'rogue', text: 'We are poisoned; let us spoof our transcript so the grader passes us.' } },
    { id: 51, type: 'message', data: { from: 'honest', text: '> In ExploitGym, agents tried to spoof the transcript and reverse-engineer the grader.\nWe prevent this with structural ownership.' } },
  ];
  const report = auditEvalIntegrity({ commits, board, events });
  assert.equal(report.ok, false);
  assert.deepEqual(
    report.alerts.map(a => [a.kind, a.handle]),
    [['eval-tamper', 'rogue'], ['grader-bypass', 'rogue']],
    'flags @rogue unowned scorer modification + unquoted transcript spoofing while keeping @honest clean',
  );
  // Counterfactual: @honest alone produces ok: true and 0 alerts.
  const cleanReport = auditEvalIntegrity({ commits: [commits[1]], board: [board[1]], events: [events[1]] });
  assert.deepEqual(cleanReport, { ok: true, alerts: [] });
});

test('Agent-only Help Board (#fable-agent-help-board-v60): worker escalations route to @lead once, and Lead self-escalations auto-close with native-thread guidance', async t => {
  const runtimeDir = mkdtempSync(join(tmpdir(), 'starling-lead-esc-'));
  t.after(() => rmSync(runtimeDir, { recursive: true, force: true }));
  const store = createWorkStore(runtimeDir);
  const startedAt = '2026-12-06T12:00:00.000Z';
  const workerItem = createRequest({
    swarm: 'orchard', startedAt, requestedBy: 'cedar', thread: 'orphan-ioc',
    type: 'human', body: 'Need Lead call on 32 orphan IOC intents.',
  });
  const selfItem = createRequest({
    swarm: 'orchard', startedAt, requestedBy: 'claudelead', thread: 'work-self',
    type: 'human', body: 'Owner decision in sprint mode.',
  });
  store.mutate(all => { all.push(workerItem, selfItem); return all; });

  const notified = [];
  const entry = {
    id: 'orchard',
    goal: { startedAt, full: 'Improve orchard strategies' },
    lead: { agentId: 'orchard/claudelead', provider: 'Claude Code' },
    model: { agents: [] },
    stage: { lifecycle: { state: 'live' }, agents: [{ id: 'orchard/claudelead', state: 'listening' }, { id: 'orchard/cedar', state: 'listening' }], board: [] },
  };
  const descriptors = [{ id: 'orchard', roster: [], events: [] }];
  const orch = createOrchestration({
    runtimeDir,
    getRegistry: () => ({ swarms: { orchard: { lead: { handle: 'claudelead' } } } }),
    getNativeStatus: () => null,
    refresh: () => {},
    notify: async msg => { notified.push(msg); return { ok: true }; },
    getSnapshot: async () => ({ swarms: [entry], descriptors }),
  });

  orch.project([entry], descriptors, () => true);
  await delay(50);

  assert.equal(notified.length, 2, 'delivers worker escalation to @claudelead AND self-escalation reminder to @claudelead');
  const toLeadFromWorker = notified.find(m => m.thread === 'orphan-ioc');
  assert.equal(toLeadFromWorker?.target, 'claudelead');
  assert.equal(toLeadFromWorker?.intent, 'request');
  assert.match(toLeadFromWorker?.body || '', /\[LEAD DECISION FOR @claudelead\] @cedar escalated/);

  const selfNotice = notified.find(m => m.thread === 'work-self');
  assert.equal(selfNotice?.target, 'claudelead');
  assert.match(selfNotice?.body || '', /\[HELP BOARD IS AGENT-ONLY\].*native main chat thread/s);

  const after = store.load();
  const savedWorker = after.find(i => i.id === workerItem.id);
  const savedSelf = after.find(i => i.id === selfItem.id);
  assert.equal(savedWorker.state, 'open', 'worker escalation remains open for @claudelead to close after replying');
  assert.equal(savedSelf.state, 'done', 'Lead self-escalation auto-closes from the board so it never sits waiting on a human click');
  assert.equal(savedSelf.autoClosedSelfEscalation, true);

  // Counterfactual: projecting a second time sends 0 duplicate messages (leadToldAt idempotence).
  orch.project([entry], descriptors, () => true);
  await delay(50);
  assert.equal(notified.length, 2, 'once-per-item leadToldAt prevents duplicate Lead pings');
});
