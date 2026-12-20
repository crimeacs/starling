// R7: a message to an Antigravity peer that fails once must be tried again, must never be sent twice,
// and must be on record as undelivered until it arrives. The agentapi here is a real executable that
// fails a set number of times and then succeeds.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createAgyRelay, describeFailure, outputTail, RELAY_ATTEMPT_TIMEOUT_MS, RELAY_DEADLINE_MS, RELAY_RETRY_DELAYS_MS } from './agy-relay.mjs';
import { findRelayedMessage } from './agy-trajectory.mjs';

const SECRET = 'PROMPT-TEXT-THAT-MUST-NOT-BE-LOGGED';

/**
 * A fake agentapi. `plan` is a JSON file: { fail: N, mode } where mode is how a failing call fails:
 *   'exit'   exit 1 with a reason on stderr (the default);
 *   'gone'   exit 1 saying the conversation is not found;
 *   'hang'   never answer, and deliver nothing;
 *   'hang-delivered'  deliver the message, then never answer;
 *   'hang-last-delivered'  never answer; the last failing call also delivers the message;
 *   'exit-delivered'  deliver the message, then exit 1;
 *   plan.says / plan.code  what a failing call prints and its exit code;
 *   'stale'  fail only while ANTIGRAVITY_LS_ADDRESS is the stale address.
 * Every call is appended to `calls` with its arguments and the LS address it was given. What a call
 * delivers (its last argument, the prompt) is appended to `conversation`, which the fake language
 * server (`languageServer`) serves the way Antigravity does.
 */
function fixture(t, plan = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'starling-agy-relay-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const planFile = join(dir, 'plan.json');
  const callsFile = join(dir, 'calls.jsonl');
  const conversationFile = join(dir, 'conversation.jsonl');
  writeFileSync(planFile, JSON.stringify({ fail: 0, mode: 'exit', ...plan }));
  const agentApi = join(dir, 'agentapi');
  writeFileSync(agentApi, `#!${process.execPath}
const fs = require('node:fs');
const plan = JSON.parse(fs.readFileSync(${JSON.stringify(planFile)}, 'utf8'));
const args = process.argv.slice(2);
const address = process.env.ANTIGRAVITY_LS_ADDRESS;
const failing = plan.mode === 'stale' ? address === 'localhost:1' : plan.fail > 0;
fs.appendFileSync(${JSON.stringify(callsFile)}, JSON.stringify({ args, address, token: process.env.ANTIGRAVITY_CSRF_TOKEN, ok: !failing }) + '\\n');
const deliver = () => fs.appendFileSync(${JSON.stringify(conversationFile)}, JSON.stringify(args.at(-1)) + '\\n');
if (!failing) { deliver(); console.log('sent'); process.exit(0); }
if (plan.mode !== 'stale') fs.writeFileSync(${JSON.stringify(planFile)}, JSON.stringify({ ...plan, fail: plan.fail - 1 }));
if (plan.mode === 'hang-delivered' || plan.mode === 'exit-delivered' || (plan.mode === 'hang-last-delivered' && plan.fail === 1)) deliver();
if (plan.mode === 'hang' || plan.mode === 'hang-delivered' || plan.mode === 'hang-last-delivered') setInterval(() => {}, 1000);
else {
  console.error(plan.says || (plan.mode === 'gone' ? 'rpc error: code = NotFound desc = conversation not found' : 'rpc error: connect ECONNREFUSED ' + address + ' ' + args.at(-1)));
  process.exit(plan.code || 1);
}
`);
  chmodSync(agentApi, 0o755);
  const lines = file => existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
  const calls = () => lines(callsFile);
  const conversation = () => lines(conversationFile);
  const delivered = new Set();
  const added = [];
  const logs = [];
  const forced = [];
  let creds = { agentApi, lsAddress: 'localhost:2', csrfToken: 'fixture' };
  let fresh = null;
  let bindings = { neon: { conversationId: 'conv-1', relayIncoming: true, incarnation: 1 } };
  const file = join(dir, 'agy-undelivered.json');
  const make = (options = {}) => createAgyRelay({
    file,
    credentials: force => { forced.push(force); if (force && fresh) creds = fresh; return creds; },
    binding: name => bindings[name] || null,
    delivered: { has: key => delivered.has(key), add: key => { delivered.add(key); added.push(key); } },
    log: (...args) => logs.push(args.join(' ')),
    // The limit is far above what the fake needs, so a slow start under a loaded test run is not read as a hang.
    delays: [30, 60, 90, 120], attemptTimeoutMs: 15000, ...options,
  });
  const job = (eventId, extra = {}) => ({
    key: `${eventId}:neon`, eventId, recipient: 'neon', from: 'lead', thread: 'slide-toolkit', intent: 'request',
    conversationId: 'conv-1', incarnation: 1, title: `hcom #${eventId} from lead`, prompt: `${SECRET} ${eventId}`, ...extra,
  });
  // The job the bridge builds: the prompt starts with the relay's header, and the header is the marker.
  const headed = (eventId, extra = {}) => {
    const marker = `[hcom #${eventId} thread:slide-toolkit intent:request] from lead:`;
    return job(eventId, { marker, prompt: `${marker}\n${SECRET} ${eventId}`, ...extra });
  };
  return { dir, file, calls, conversation, delivered, added, logs, forced, make, job, headed,
    setCreds: value => { creds = value; }, setFresh: value => { fresh = value; }, setBindings: value => { bindings = value; },
    stored: () => JSON.parse(readFileSync(file, 'utf8')), agentApi };
}

test('the schedule is the one the brief names, inside a wall-clock limit', () => {
  assert.deepEqual([...RELAY_RETRY_DELAYS_MS], [2000, 5000, 15000, 45000]);
  assert.ok(RELAY_DEADLINE_MS >= 2000 + 5000 + 15000 + 45000 + 5 * 10000, 'the limit leaves room for every attempt');
});

test('a relay that fails twice is retried and delivered once; the credentials are read again; the prompt is never logged', async t => {
  const f = fixture(t, { fail: 2 });
  const changes = [];
  const relay = f.make({ onChange: () => changes.push(relay.list().map(record => record.state).join()) });
  const outcome = await relay.deliver(f.job(27039));
  assert.equal(outcome, 'delivered');
  assert.equal(f.calls().length, 3, 'two failures, then the one that arrives');
  assert.deepEqual(f.calls().map(call => call.ok), [false, false, true]);
  assert.deepEqual(f.calls()[2].args, ['send-message', '--title=hcom #27039 from lead', '--', 'conv-1', `${SECRET} 27039`]);
  assert.deepEqual(f.added, ['27039:neon'], 'the dedup key is written once, when it arrives');
  // First attempt with the cached credentials; every retry reads them from their source.
  assert.equal(f.forced[0], false);
  assert.ok(f.forced.slice(1).every(Boolean), `retries force a credential refresh (${f.forced})`);
  // From the moment it is queued the board can read that it has not arrived; once delivered there is no record.
  assert.deepEqual(changes.slice(0, 3), ['sending', 'retrying', 'retrying']);
  assert.deepEqual(relay.list(), []);
  assert.deepEqual(f.stored(), []);
  const text = f.logs.join('\n');
  assert.match(text, /attempt 1\/5 failed for neon \(#27039\): agentapi exit 1: rpc error: connect ECONNREFUSED localhost:2/);
  assert.match(text, /delivered to neon \(#27039\) on attempt 3/);
  assert.ok(!text.includes(SECRET), 'the log has the command\'s output, not the message');
});

test('a delivered message is never sent again', async t => {
  const f = fixture(t);
  const relay = f.make();
  assert.equal(await relay.deliver(f.job(1)), 'delivered');
  assert.equal(await relay.deliver(f.job(1)), 'delivered');
  assert.equal(f.calls().length, 1);
});

test('after the last retry it is a failure on record, the sender is told once, and the reason is the command\'s output', async t => {
  const f = fixture(t, { fail: 99 });
  const relay = f.make();
  assert.equal(await relay.deliver(f.job(27039)), 'failed');
  assert.equal(f.calls().length, 5, 'one attempt and four retries, no more');
  assert.ok(!f.delivered.has('27039:neon'));
  const [record] = relay.list();
  assert.equal(record.state, 'failed');
  assert.equal(record.attempts, 5);
  assert.match(record.reason, /^agentapi exit 1: rpc error: connect ECONNREFUSED localhost:2 \[message\] \(5 attempts in \d+ s\)$/);
  assert.ok(!JSON.stringify(f.stored()).includes(SECRET), 'the record on disk does not hold the message');
  const notices = relay.claimNotices();
  assert.deepEqual(notices.map(notice => [notice.eventId, notice.recipient, notice.from, notice.thread]), [[27039, 'neon', 'lead', 'slide-toolkit']]);
  assert.deepEqual(relay.claimNotices(), [], 'leased while delivery is in flight');
  // Before ackNotice(), toldAt is NOT persisted: a restarted bridge can still notify instead of losing it.
  assert.equal(f.stored()[0].toldAt, undefined, 'toldAt is not stamped before notify succeeds');
  assert.deepEqual(f.make().claimNotices().map(n => n.eventId), [27039], 'unacked notice survives restart');
  // Releasing after a failed notify makes it immediately claimable again.
  assert.equal(relay.releaseNotice(notices[0].key), true);
  assert.deepEqual(relay.claimNotices().map(n => n.eventId), [27039]);
  // After ackNotice(), toldAt is stamped on disk and neither this instance nor a restart tells again.
  assert.equal(relay.ackNotice(notices[0].key), true);
  assert.ok(f.stored()[0].toldAt, 'toldAt persisted after ack');
  assert.deepEqual(relay.claimNotices(), [], 'told once after ack');
  assert.deepEqual(f.make().claimNotices(), [], 'restarted bridge skips acked notice');
  assert.equal(f.make().list()[0].state, 'failed');
});

test('stale credentials: the retry uses the refreshed address at once and arrives', async t => {
  const f = fixture(t, { mode: 'stale' });
  f.setCreds({ agentApi: f.agentApi, lsAddress: 'localhost:1', csrfToken: 'old' });
  f.setFresh({ agentApi: f.agentApi, lsAddress: 'localhost:2', csrfToken: 'new' });
  const relay = f.make({ delays: [30, 60000, 60000, 60000], holdOffMs: () => 60000 });
  const started = Date.now();
  assert.equal(await relay.deliver(f.job(27039)), 'delivered');
  assert.deepEqual(f.calls().map(call => [call.address, call.token, call.ok]), [['localhost:1', 'old', false], ['localhost:2', 'new', true]]);
  assert.ok(Date.now() - started < 5000, 'a language server that moved is not waited on');
});

test('a language server that did not move is asked no sooner than the reader\'s own backoff', async t => {
  const f = fixture(t, { fail: 1 });
  const relay = f.make({ delays: [20, 20, 20, 20], holdOffMs: () => 400 });
  const started = Date.now();
  assert.equal(await relay.deliver(f.job(5)), 'delivered');
  assert.ok(Date.now() - started >= 380, `the retry waited for the backoff (${Date.now() - started} ms)`);
});

test('an attempt killed at its deadline may have arrived: it is not sent again', async t => {
  const f = fixture(t, { fail: 99, mode: 'hang' });
  // Long enough for the fake to start under a loaded test run, short enough to show the bound.
  const relay = f.make({ attemptTimeoutMs: 2000 });
  const started = Date.now();
  assert.equal(await relay.deliver(f.job(7)), 'failed');
  assert.ok(Date.now() - started < 6000, 'the attempt is bounded by the wall clock');
  assert.equal(f.calls().length, 1, 'no second send after an attempt that may have arrived');
  assert.match(relay.list()[0].reason, /did not answer within 2 s, so Starling cannot tell whether the message arrived and did not send it again/);
});

test('a conversation that is gone stops the retries', async t => {
  const f = fixture(t, { fail: 99, mode: 'gone' });
  const relay = f.make();
  assert.equal(await relay.deliver(f.job(8)), 'failed');
  assert.equal(f.calls().length, 1);
  assert.match(relay.list()[0].reason, /^the Antigravity conversation is gone \(rpc error: code = NotFound desc = conversation not found\)$/);
});

test('a bird rebound to another conversation is not this message\'s: no send, no record', async t => {
  const f = fixture(t, { fail: 1 });
  const relay = f.make({ sleep: async () => { f.setBindings({ neon: { conversationId: 'conv-2', relayIncoming: true } }); } });
  assert.equal(await relay.deliver(f.job(9)), 'skipped');
  assert.equal(f.calls().length, 1);
  assert.deepEqual(relay.list(), []);
});

test('R10: a lead\'s conversation takes no peer message, and takes Starling\'s own notice to the lead once', async t => {
  const f = fixture(t);
  f.setBindings({ lead9: { conversationId: 'conv-1', relayIncoming: false, role: 'lead' } });
  const relay = f.make();
  const peer = f.job(11, { key: '11:lead9', recipient: 'lead9', incarnation: undefined });
  assert.equal(await relay.deliver(peer), 'skipped', 'a bird\'s message stays out of the rider\'s conversation');
  assert.equal(f.calls().length, 0);
  const notice = f.job(12, { key: '12:lead9', recipient: 'lead9', incarnation: undefined, asLead: true });
  assert.equal(await relay.deliver(notice), 'delivered');
  assert.equal(await relay.deliver(notice), 'delivered', 'handed in again: not sent again');
  assert.equal(f.calls().length, 1);
  assert.equal(f.conversation().length, 1);
  assert.deepEqual(relay.list(), []);
});

test('messages to one conversation keep their order while the first is retried', async t => {
  const f = fixture(t, { fail: 2 });
  const relay = f.make();
  const outcomes = await Promise.all([relay.deliver(f.job(1)), relay.deliver(f.job(2)), relay.deliver(f.job(3))]);
  assert.deepEqual(outcomes, ['delivered', 'delivered', 'delivered']);
  assert.deepEqual(f.calls().filter(call => call.ok).map(call => call.args.at(-1)), [`${SECRET} 1`, `${SECRET} 2`, `${SECRET} 3`]);
  assert.deepEqual(f.added, ['1:neon', '2:neon', '3:neon']);
});

test('a conversation that just failed a whole schedule is not hammered: one retry per message until one arrives', async t => {
  const f = fixture(t, { fail: 99 });
  const relay = f.make();
  assert.equal(await relay.deliver(f.job(1)), 'failed');
  assert.equal(f.calls().length, 5);
  assert.equal(await relay.deliver(f.job(2)), 'failed');
  assert.equal(f.calls().length, 7, 'the next message gets one attempt and one retry');
  writeFileSync(join(f.dir, 'plan.json'), JSON.stringify({ fail: 3, mode: 'exit' }));
  assert.equal(await relay.deliver(f.job(3)), 'failed');
  writeFileSync(join(f.dir, 'plan.json'), JSON.stringify({ fail: 0, mode: 'exit' }));
  assert.equal(await relay.deliver(f.job(4)), 'delivered');
  // Delivered on the same thread: the earlier failures there are settled (the work was sent again).
  assert.deepEqual(relay.list(), []);
  writeFileSync(join(f.dir, 'plan.json'), JSON.stringify({ fail: 3, mode: 'exit' }));
  assert.equal(await relay.deliver(f.job(5)), 'delivered', 'after one arrives the full schedule is back');
});

test('the wall-clock limit ends the retries even when the schedule has not', async t => {
  const f = fixture(t, { fail: 99 });
  const relay = f.make({ delays: [50, 50, 50, 50], deadlineMs: 120 });
  assert.equal(await relay.deliver(f.job(1)), 'failed');
  assert.ok(f.calls().length < 5, `stopped at the limit after ${f.calls().length} attempts`);
});

test('a failed message is settled when its bird answers on the thread, not by other traffic', async t => {
  const f = fixture(t, { fail: 99 });
  const relay = f.make();
  await relay.deliver(f.job(10));
  relay.noteMessage({ id: 11, type: 'message', data: { from: 'other', thread: 'slide-toolkit' } });
  relay.noteMessage({ id: 12, type: 'message', data: { from: 'neon', thread: 'elsewhere' } });
  relay.noteMessage({ id: 9, type: 'message', data: { from: 'neon', thread: 'slide-toolkit' } });
  assert.equal(relay.list().length, 1);
  relay.noteMessage({ id: 13, type: 'message', data: { from: 'neon', thread: 'slide-toolkit' } });
  assert.deepEqual(relay.list(), []);
});

test('a bridge restart: a fresh retrying message is resumed, an old one is reported', async t => {
  const f = fixture(t);
  const at = ms => new Date(Date.now() - ms).toISOString();
  const record = (eventId, age, extra = {}) => ({ key: `${eventId}:neon`, eventId, recipient: 'neon', from: 'lead', thread: 'x', intent: 'request',
    conversationId: 'conv-1', state: 'retrying', attempts: 2, reason: 'agentapi exit 1', firstAt: at(age), lastAt: at(age), ...extra });
  writeFileSync(f.file, JSON.stringify([
    record(1, 30_000), record(2, 3_600_000), record(3, 30_000),
    record(4, 30_000, { state: 'sending', attempts: 0, reason: '' }),
    record(5, 30_000, { state: 'sending', attempts: 0, reason: '', inFlight: true }),
    record(6, 30_000, { inFlight: true }),
  ]));
  const changes = [];
  const relay = f.make({ onChange: () => changes.push(1) });
  const events = [1, 2, 4, 5, 6].map(id => ({ id, type: 'message', data: { delivered_to: ['neon'] } }));
  const resume = relay.pendingAfterRestart(events);
  assert.deepEqual(resume.map(item => [item.key, item.event.id]), [['1:neon', 1], ['4:neon', 4]], 'fresh, waiting, and its event at hand');
  assert.deepEqual(relay.list().map(item => [item.eventId, item.state]), [[1, 'retrying'], [2, 'failed'], [3, 'failed'], [4, 'sending'], [5, 'failed'], [6, 'failed']]);
  assert.match(relay.list()[1].reason, /the bridge restarted before another attempt/);
  assert.match(relay.list()[4].reason, /^the bridge restarted while it was being sent, so Starling cannot tell whether the message arrived and did not send it again$/);
  assert.match(relay.list()[5].reason, /^the bridge restarted while it was being sent/, 'an attempt that was running may have arrived: never sent again');
  assert.deepEqual(changes, [], 'nothing is drawn during startup');
  assert.deepEqual(relay.claimNotices().map(item => item.eventId), [2, 3, 5, 6]);
});

test('the record says an attempt is running before the command runs, and is gone when it arrives', async t => {
  const f = fixture(t, { fail: 1 });
  const seen = [];
  const relay = f.make({ run: async (file, args, options) => {
    seen.push(f.stored().map(record => [record.state, record.inFlight, record.attempts]));
    if (seen.length === 1) throw Object.assign(new Error('Command failed'), { code: 1, stderr: 'no' });
    return { stdout: '', stderr: '' };
  } });
  const first = relay.deliver(f.job(1));
  const second = relay.deliver(f.job(2));
  assert.deepEqual(relay.list().map(record => [record.eventId, record.state, record.inFlight]), [[1, 'sending', true], [2, 'sending', false]],
    'both are "not delivered" at once; only the one whose attempt starts now is marked as running');
  assert.deepEqual(await Promise.all([first, second]), ['delivered', 'delivered']);
  assert.deepEqual(seen, [
    [['sending', true, 0], ['sending', false, 0]],
    [['retrying', true, 1], ['sending', false, 0]],
    [['sending', true, 0]],
  ]);
  assert.deepEqual(f.stored(), []);
});

test('the failure text: output tail without the prompt, and what each kind of failure means', () => {
  assert.equal(outputTail({ stderr: `boom ${SECRET}\n`, stdout: '' }, SECRET), 'boom [message]');
  assert.equal(outputTail({ stderr: 'x'.repeat(500) }).length, 301);
  assert.deepEqual([describeFailure({ code: 1, stderr: 'no' }).ambiguous, describeFailure({ code: 1, stderr: 'no' }).gone], [false, false]);
  assert.equal(describeFailure({ code: 'ENOENT' }).reason, 'the agentapi command could not be started (ENOENT)');
  assert.equal(describeFailure({ code: 'ENOENT' }).ambiguous, false);
  assert.equal(describeFailure({ killed: true, signal: 'SIGKILL', code: null }).ambiguous, true);
  assert.equal(describeFailure({ code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }).ambiguous, true);
  assert.equal(describeFailure({ code: 5, stderr: 'recipient 9a26 does not exist' }).gone, true);
  assert.equal(describeFailure({ code: 1, stderr: '' }).reason, 'agentapi exit 1 with no output');
});

// ---- A send that got no answer: the conversation is read before anything is sent again. ----

const connectFrame = value => {
  const json = Buffer.from(JSON.stringify(value));
  const head = Buffer.alloc(5);
  head.writeUInt32BE(json.length, 1);
  return Buffer.concat([head, json]);
};

/** The state a conversation answers with, in the shape Antigravity sends (read from a real conversation, 2026-12-06). */
function stateOf(messages, { conversationId = 'conv-1', queued = false, status = queued ? 'CASCADE_RUN_STATUS_RUNNING' : 'CASCADE_RUN_STATUS_IDLE' } = {}) {
  const step = (text, index) => ({ type: 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE', status: 'CORTEX_STEP_STATUS_DONE',
    metadata: { createdAt: new Date().toISOString(), source: 'CORTEX_STEP_SOURCE_SYSTEM' },
    systemMessage: { message: `[Message] timestamp=2026-12-06T16:04:10Z sender=hcom\n${text}`, renderInfo: { contentBlocks: [{ markdown: text }] },
      agentMessage: { id: `m${index}`, recipient: conversationId, sender: 'hcom', content: text } } });
  const first = { type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { items: [{ text: 'You are a peer in a Starling swarm.' }] } };
  return { update: {
    conversationId, trajectoryId: 't1', status,
    mainTrajectoryUpdate: { stepsUpdate: { indices: [0], steps: [first, ...(queued ? [] : messages.map(step))], totalLength: 1 }, lastStepType: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' },
    // A queued message is a protobuf step: field 19 { 2: text }, base64 in JSON.
    ...(queued && messages.length ? { pendingAgentMessagesUpdate: { pendingAgentMessages: messages.map((text, index) => ({ id: `q${index}`, recipient: conversationId,
      timestamp: new Date().toISOString(), stepPayload: Buffer.concat([Buffer.from([0x9a, 0x01, 0x7f, 0x12, 0x7f]), Buffer.from(text)]).toString('base64') })) } } : {}),
  } };
}

/** A fake language server: StreamAgentStateUpdates answers with `answer()` and, like the real one, never ends the stream. */
async function languageServer(t, answer) {
  const reads = [];
  const server = createServer((req, res) => {
    req.resume();
    reads.push({ url: req.url, token: req.headers['x-codeium-csrf-token'] });
    const reply = answer(reads.length);
    if (reply === 'refuse') { res.writeHead(503); res.end(); return; }
    if (reply === 'silent') return;
    res.writeHead(200, { 'content-type': 'application/connect+json' });
    res.write(Buffer.isBuffer(reply) ? reply : connectFrame(reply));
  }).listen(0, '127.0.0.1');
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  await once(server, 'listening');
  return { address: `127.0.0.1:${server.address().port}`, reads };
}

/** The relay with the real reader, pointed at the fake language server only (no daemon files are read). */
async function withReader(t, plan, answer, options = {}) {
  const f = fixture(t, plan);
  const ls = await languageServer(t, n => answer(f, n));
  f.setCreds({ agentApi: f.agentApi, lsAddress: ls.address, csrfToken: 'fixture' });
  const relay = f.make({ attemptTimeoutMs: 3000,
    // The read of a local fake takes milliseconds; the limit is high so that a stalled test process is not read as "cannot tell".
    confirm: (job, creds) => findRelayedMessage(job.conversationId, creds, job.marker, { hubDir: join(f.dir, 'no-daemon'), timeoutMs: 10000, settleMs: 60 }),
    ...options });
  return { f, ls, relay };
}

test('the attempt limit is 20 s and the wall-clock limit has room for the schedule and an attempt at every step', () => {
  assert.equal(RELAY_ATTEMPT_TIMEOUT_MS, 20000);
  // The whole schedule of waits, a first attempt, and after it either a read or a send at every step.
  assert.ok(RELAY_DEADLINE_MS >= 2000 + 5000 + 15000 + 45000 + 5 * (RELAY_ATTEMPT_TIMEOUT_MS + 2000));
});

test('a send that hangs without delivering is found missing, sent again, and arrives exactly once', async t => {
  const { f, ls, relay } = await withReader(t, { fail: 1, mode: 'hang' }, f => stateOf(f.conversation()));
  assert.equal(await relay.deliver(f.headed(27039)), 'delivered');
  assert.deepEqual(f.calls().map(call => call.ok), [false, true], 'the hung attempt, then the one that arrives');
  assert.equal(f.conversation().length, 1, 'exactly one copy in the conversation');
  assert.ok(f.conversation()[0].startsWith('[hcom #27039 thread:slide-toolkit intent:request] from lead:'));
  assert.deepEqual(f.added, ['27039:neon']);
  assert.equal(ls.reads.length, 1, 'the conversation was read once, between the two sends');
  assert.match(ls.reads[0].url, /StreamAgentStateUpdates$/);
  assert.deepEqual(relay.list(), []);
  const text = f.logs.join('\n');
  assert.match(text, /attempt 1\/5 failed for neon \(#27039\): no answer from the Antigravity language server within 3 s; reading its conversation before anything is sent again/);
  assert.match(text, /#27039 is not in neon's conversation \(no answer from the Antigravity language server within 3 s\): sending it again/);
  assert.ok(!text.includes(SECRET));
});

test('a send that hangs after delivering is found in the conversation: no second copy', async t => {
  const { f, ls, relay } = await withReader(t, { fail: 1, mode: 'hang-delivered' }, f => stateOf(f.conversation()));
  assert.equal(await relay.deliver(f.headed(27039)), 'delivered');
  assert.equal(f.calls().length, 1, 'never sent again');
  assert.equal(f.conversation().length, 1);
  assert.deepEqual(f.added, ['27039:neon'], 'marked relayed');
  assert.equal(ls.reads.length, 1);
  assert.deepEqual(relay.list(), [], 'no undelivered record is left');
  assert.match(f.logs.join('\n'), /#27039 is in neon's conversation: delivered \(no answer from the Antigravity language server within 3 s\)/);
});

test('a message waiting in a busy conversation\'s queue counts as delivered', async t => {
  const { f, relay } = await withReader(t, { fail: 1, mode: 'hang-delivered' }, f => stateOf(f.conversation(), { queued: true }));
  assert.equal(await relay.deliver(f.headed(8)), 'delivered');
  assert.equal(f.calls().length, 1, 'a queued message is not sent a second time');
});

const RUNNING = 'CASCADE_RUN_STATUS_RUNNING';

test('a busy conversation that does not show the message: nothing is sent again, because it may be waiting where the reader cannot see it', async t => {
  // The send did arrive (the fake agentapi recorded it), but the conversation is mid-turn and its state shows
  // the message neither as a step nor in a queue this reader can open.
  const { f, ls, relay } = await withReader(t, { fail: 99, mode: 'hang-delivered' }, () => stateOf([], { status: RUNNING }));
  assert.equal(await relay.deliver(f.headed(27133)), 'failed');
  assert.equal(f.calls().length, 1, 'one send');
  assert.equal(f.conversation().length, 1, 'exactly one copy reached the conversation');
  assert.equal(ls.reads.length, 4, 'looked for at each step of the schedule');
  assert.deepEqual(f.added, [], 'not marked relayed: Starling does not know');
  assert.match(relay.list()[0].reason, /^no answer from the Antigravity language server within 3 s and its conversation was busy each time Starling looked \(4 times\), so the message may be waiting there: Starling cannot tell whether it arrived and did not send it again$/);
  assert.match(f.logs.join('\n'), /neon's conversation is busy and does not show #27133 \(no answer from the Antigravity language server within 3 s\): nothing is sent while it may be waiting there/);
  assert.equal(relay.claimNotices().length, 1, 'the sender is told');
});

test('busy at first, idle later: the message that is still missing is then sent again, once', async t => {
  const { f, ls, relay } = await withReader(t, { fail: 1, mode: 'hang' }, (f, n) => stateOf(f.conversation(), n <= 2 ? { status: RUNNING } : {}));
  assert.equal(await relay.deliver(f.headed(12)), 'delivered');
  assert.equal(ls.reads.length, 3, 'two looks at a busy conversation, one at an idle one');
  assert.deepEqual(f.calls().map(call => call.ok), [false, true]);
  assert.equal(f.conversation().length, 1);
});

test('busy at first, idle later: a message that arrived meanwhile is found, with no second send', async t => {
  const { f, relay } = await withReader(t, { fail: 1, mode: 'hang-delivered' }, (f, n) => n <= 2 ? stateOf([], { status: RUNNING }) : stateOf(f.conversation()));
  assert.equal(await relay.deliver(f.headed(13)), 'delivered');
  assert.equal(f.calls().length, 1);
  assert.deepEqual(f.added, ['13:neon']);
});

test('while the record waits for the read it says the attempt may have arrived', async t => {
  const { f, relay } = await withReader(t, { fail: 1, mode: 'hang' }, f => stateOf(f.conversation()), { delays: [400, 60, 90, 120] });
  const done = relay.deliver(f.headed(3));
  let between = null;
  for (let i = 0; i < 80 && !between; i++) {
    await new Promise(resolve => setTimeout(resolve, 50));
    between = relay.list().find(record => record.state === 'retrying') || null;
  }
  assert.ok(between, 'the board can read that it is being retried');
  assert.equal(between.inFlight, true, 'a restart now must look before it sends');
  assert.equal(between.reason, 'no answer from the Antigravity language server within 3 s');
  assert.equal(await done, 'delivered');
});

test('a conversation that cannot be read: looked for at every step, never sent again, reported as "cannot tell"', async t => {
  const { f, ls, relay } = await withReader(t, { fail: 99, mode: 'hang' }, () => 'refuse');
  assert.equal(await relay.deliver(f.headed(9)), 'failed');
  assert.equal(f.calls().length, 1, 'one send; nothing is sent while the conversation cannot be read');
  assert.equal(ls.reads.length, 4, 'one read at each step of the schedule');
  assert.match(relay.list()[0].reason, /^no answer from the Antigravity language server within 3 s and its conversation could not be read \(4 times\), so Starling cannot tell whether the message arrived and did not send it again$/);
  assert.equal(relay.claimNotices().length, 1, 'the sender is told');
});

test('a conversation that cannot be read at first is read later: then the message is sent again, once', async t => {
  const { f, ls, relay } = await withReader(t, { fail: 1, mode: 'hang' }, (f, n) => n <= 2 ? 'refuse' : stateOf(f.conversation()));
  assert.equal(await relay.deliver(f.headed(10)), 'delivered');
  assert.equal(ls.reads.length, 3);
  assert.deepEqual(f.calls().map(call => call.ok), [false, true]);
  assert.equal(f.conversation().length, 1);
});

test('two hung sends in a row: each is checked, and one copy arrives', async t => {
  const { f, ls, relay } = await withReader(t, { fail: 2, mode: 'hang' }, f => stateOf(f.conversation()));
  assert.equal(await relay.deliver(f.headed(11)), 'delivered');
  assert.deepEqual(f.calls().map(call => call.ok), [false, false, true]);
  assert.equal(ls.reads.length, 2);
  assert.equal(f.conversation().length, 1);
});

test('a bridge restart during a send: the conversation is read first; present is delivered with no send, absent is sent once', async t => {
  const { f, ls, relay } = await withReader(t, {}, f => stateOf([...f.conversation(), '[hcom #5 thread:slide-toolkit intent:request] from lead:\nwas already there']));
  const at = new Date(Date.now() - 30_000).toISOString();
  const record = eventId => ({ key: `${eventId}:neon`, eventId, recipient: 'neon', from: 'lead', thread: 'slide-toolkit', intent: 'request',
    conversationId: 'conv-1', state: 'sending', attempts: 0, reason: '', inFlight: true, firstAt: at, lastAt: at });
  writeFileSync(f.file, JSON.stringify([record(5), record(6)]));
  const restarted = f.make({ confirm: (job, creds) => findRelayedMessage(job.conversationId, creds, job.marker, { hubDir: join(f.dir, 'no-daemon'), timeoutMs: 3000, settleMs: 60 }) });
  const resume = restarted.pendingAfterRestart([5, 6].map(id => ({ id, type: 'message', data: { delivered_to: ['neon'] } })));
  assert.deepEqual(resume.map(item => [item.key, item.unsure]), [['5:neon', true], ['6:neon', true]], 'both come back to be looked for, not reported');
  assert.equal(await restarted.deliver(f.headed(5, { unsure: true })), 'delivered');
  assert.equal(f.calls().length, 0, '#5 was in the conversation: nothing is sent');
  assert.equal(await restarted.deliver(f.headed(6, { unsure: true })), 'delivered');
  assert.deepEqual(f.calls().map(call => call.args.at(-1).split('\n')[0]), ['[hcom #6 thread:slide-toolkit intent:request] from lead:'], '#6 was not: it is sent once');
  assert.deepEqual(f.added, ['5:neon', '6:neon']);
  assert.match(f.logs.join('\n'), /#5 is in neon's conversation: delivered \(the bridge restarted while it was being sent\)/);
  assert.ok(ls.reads.length >= 2);
  void relay;
});

test('the reader: present, absent, busy and unknown are told apart, by the exact header, inside its time limit', async t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'starling-agy-reader-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const hubDir = join(dir, 'no-daemon');
  let reply;
  const ls = await languageServer(t, () => reply);
  const creds = { lsAddress: ls.address, csrfToken: 'fixture' };
  const find = (marker, options = {}) => findRelayedMessage('conv-1', creds, marker, { hubDir, timeoutMs: 2000, settleMs: 60, ...options });
  const header = id => `[hcom #${id} thread:slide-toolkit intent:request] from lead:`;

  reply = stateOf([`${header(270)}\nten times the number`, `${header('28:AB1C')}\nrelayed from another machine`]);
  assert.equal(await find(header(270)), 'present');
  assert.equal(await find(header(27)), 'absent', '#27 is not #270');
  assert.equal(await find(header('28:AB1C')), 'present');
  assert.equal(ls.reads.at(-1).token, 'fixture');

  // A header with characters JSON escapes is found as it stands inside the JSON string.
  reply = stateOf(['[hcom #4 thread:a intent:request] from "quoted" \\ name:\nbody']);
  assert.equal(await find('[hcom #4 thread:a intent:request] from "quoted" \\ name:'), 'present');

  // The state frame may come after other frames; it is the one with the trajectory of this conversation.
  reply = Buffer.concat([connectFrame({ update: { conversationId: 'conv-1', status: 'CASCADE_RUN_STATUS_IDLE' } }), connectFrame(stateOf([`${header(5)}\nx`]))]);
  assert.equal(await find(header(5)), 'present');
  assert.equal(await find(header(6)), 'absent');

  reply = stateOf([`${header(5)}\nx`], { queued: true });
  assert.equal(await find(header(5)), 'present', 'found in the queue of a busy conversation');
  assert.equal(await find(header(6)), 'busy', 'not in the queue it can see, but a turn is running');

  // "Absent" is said only of a conversation that states it is idle.
  reply = stateOf([`${header(5)}\nx`], { status: RUNNING });
  assert.equal(await find(header(5)), 'present', 'a step of a running conversation');
  assert.equal(await find(header(6)), 'busy');
  for (const status of ['CASCADE_RUN_STATUS_CANCELLING', 'CASCADE_RUN_STATUS_UNSPECIFIED', 'CASCADE_RUN_STATUS_IDLE_SOON']) {
    reply = stateOf([`${header(5)}\nx`], { status });
    assert.equal(await find(header(6)), 'busy', status);
  }
  const unstated = stateOf([`${header(5)}\nx`]);
  delete unstated.update.status;
  reply = unstated;
  assert.equal(await find(header(6)), 'busy', 'a state that does not say whether a turn is running');
  // A status frame that follows the state says a turn has started.
  reply = Buffer.concat([connectFrame(stateOf([`${header(5)}\nx`])), connectFrame({ update: { conversationId: 'conv-1', status: RUNNING } })]);
  assert.equal(await find(header(6)), 'busy');
  // The status of another conversation, and a status quoted inside a message, are not this conversation's.
  reply = Buffer.concat([connectFrame(stateOf([`${header(5)}\nx`])), connectFrame({ update: { conversationId: 'another', status: RUNNING } })]);
  assert.equal(await find(header(6)), 'absent');
  reply = stateOf([`${header(5)}\nthe log said {"status":"CASCADE_RUN_STATUS_RUNNING"}`]);
  assert.equal(await find(header(6)), 'absent', 'text inside a message is escaped in the frame');
  reply = stateOf([`${header(5)}\nthe log said {"status":"CASCADE_RUN_STATUS_IDLE"}`], { status: RUNNING });
  assert.equal(await find(header(6)), 'busy', 'a quoted IDLE does not make a running conversation idle');

  // What cannot be read proves nothing.
  reply = stateOf([`${header(5)}\nx`], { conversationId: 'another' });
  assert.equal(await find(header(6)), 'unknown', 'the state of another conversation');
  const closed = stateOf([]);
  closed.update.pendingAgentMessagesUpdate = { pendingAgentMessages: [{ id: 'q', recipient: 'conv-1', payload: 'in-a-field-this-reader-does-not-know' }] };
  reply = closed;
  assert.equal(await find(header(6)), 'unknown', 'a queue it cannot open');
  reply = connectFrame(stateOf([]));
  reply[0] = 1;
  assert.equal(await find(header(6)), 'unknown', 'a compressed frame');
  reply = stateOf([]);
  assert.equal(await find(header(6), { maxBytes: 64 }), 'unknown', 'a frame past the size limit');
  reply = 'refuse';
  assert.equal(await find(header(6)), 'unknown');
  reply = 'silent';
  const started = Date.now();
  assert.equal(await find(header(6), { timeoutMs: 700 }), 'unknown');
  assert.ok(Date.now() - started < 2500, `a language server that never answers is left at the limit (${Date.now() - started} ms)`);
  // A frame that starts and never finishes is also left at the limit.
  reply = connectFrame(stateOf([`${header(5)}\nx`])).subarray(0, 40);
  const again = Date.now();
  assert.equal(await find(header(6), { timeoutMs: 700 }), 'unknown');
  assert.ok(Date.now() - again < 2500);
  assert.equal(await findRelayedMessage('conv-1', { lsAddress: 'localhost:1', csrfToken: 'x' }, header(6), { hubDir, timeoutMs: 1500 }), 'unknown', 'no language server');
  assert.equal(await find(''), 'unknown');
});

test('a large state frame (25 MB) is searched inside the limit', async t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'starling-agy-reader-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const filler = 'x'.repeat(1024 * 1024);
  const big = connectFrame(stateOf([...Array.from({ length: 8 }, (_, i) => `step ${i} ${filler}`), '[hcom #77 thread:t intent:request] from lead:\nlast']));
  assert.ok(big.length > 24 * 1024 * 1024, `${big.length} bytes`);
  const ls = await languageServer(t, () => big);
  const find = marker => findRelayedMessage('conv-1', { lsAddress: ls.address, csrfToken: 'fixture' }, marker, { hubDir: join(dir, 'no-daemon'), timeoutMs: 8000, settleMs: 60 });
  assert.equal(await find('[hcom #77 thread:t intent:request] from lead:'), 'present');
  assert.equal(await find('[hcom #78 thread:t intent:request] from lead:'), 'absent');
});

// ---- Must-fixes from the judges of e76ae25 (ibis #29814, osprey #29770) ----

test('osprey 1: a message handed in twice while it is queued is one job, so a restart cannot send what the first job would not', async t => {
  // The bridge after a restart: the conversation is busy and does not show the message, so nothing may be sent.
  // The server handed the same message in a second time without `unsure` (once per resume record).
  const { f, relay } = await withReader(t, {}, () => stateOf([], { status: RUNNING }));
  const first = relay.deliver(f.headed(5, { unsure: true }));
  const second = relay.deliver(f.headed(5));
  assert.equal(first, second, 'the same job');
  assert.deepEqual([await first, await second], ['failed', 'failed']);
  assert.equal(f.calls().length, 0, 'nothing was sent');
  assert.equal(relay.list().length, 1);
  // Once it has ended, handing it in again is a new job (a re-send someone asked for).
  const { f: g, relay: again } = await withReader(t, { fail: 99 }, f => stateOf(f.conversation()));
  assert.equal(await again.deliver(g.job(6)), 'failed');
  const calls = g.calls().length;
  assert.equal(await again.deliver(g.job(6)), 'failed');
  assert.ok(g.calls().length > calls);
});

test('osprey 4: a failed message with no thread is settled when a later message reaches that bird', async t => {
  // Five attempts for the first message, two for the second (the conversation is down: one retry), then it answers.
  const f = fixture(t, { fail: 7 });
  const relay = f.make();
  assert.equal(await relay.deliver(f.job(1, { thread: '' })), 'failed');
  assert.equal(await relay.deliver(f.job(2, { thread: 'slide-toolkit' })), 'failed', 'the conversation is down: one retry');
  assert.deepEqual(relay.list().map(record => [record.eventId, record.thread]), [[1, ''], [2, 'slide-toolkit']]);
  // A later message on another thread arrives: the bird is reachable again. The one with no thread goes; the one
  // on its own thread stays until that thread is delivered to or answered.
  assert.equal(await relay.deliver(f.job(3, { thread: 'another' })), 'delivered');
  assert.deepEqual(relay.list().map(record => record.eventId), [2]);
  // The bird's own message: a reply by id settles the message it answers; with no thread on either side it settles too.
  relay.noteMessage({ id: 9, type: 'message', data: { from: 'neon', thread: 'elsewhere', reply_to: '2' } });
  assert.deepEqual(relay.list(), []);
  const g = fixture(t, { fail: 5 });
  const other = g.make();
  await other.deliver(g.job(1, { thread: '' }));
  other.noteMessage({ id: 4, type: 'message', data: { from: 'neon', thread: 'elsewhere' } });
  assert.equal(other.list().length, 1, 'a message on some thread says nothing about one that had none');
  other.noteMessage({ id: 5, type: 'message', data: { from: 'neon' } });
  assert.deepEqual(other.list(), []);
});

test('ibis 2: only output that names the conversation means "gone"; a 404, a missing command and a missing token file are retried', async t => {
  const failure = (stderr, code = 1) => describeFailure(Object.assign(new Error('failed'), { code, stderr, stdout: '' }));
  for (const [text, code] of [
    ['/bin/sh: language_server: command not found', 127],
    ['unexpected status 404 Not Found from http://127.0.0.1:51234', 1],
    ['csrf token file not found', 1],
    ['rpc error: code = NOT_FOUND', 1],
    ['send to conversation 53d8: sh: agentapi: command not found', 127],
  ]) {
    const seen = failure(text, code);
    assert.deepEqual([seen.gone, seen.ambiguous, seen.reason], [false, false, `agentapi exit ${code}: ${text}`], text);
  }
  for (const text of ['rpc error: code = NotFound desc = conversation not found', 'conversation 9a264d47 does not exist', 'no such conversation', 'unknown conversation 9a264d47', 'trajectory for cascade 9a264d47 no longer exists']) {
    assert.equal(failure(text).gone, true, text);
  }
  // The engine: a language server that moved answers 404 once; the credentials are read again and the message arrives.
  const f = fixture(t, { fail: 1, says: 'unexpected status 404 Not Found from http://127.0.0.1:51234' });
  const relay = f.make();
  assert.equal(await relay.deliver(f.job(7)), 'delivered');
  assert.deepEqual(f.calls().map(call => call.ok), [false, true]);
  assert.ok(f.forced.slice(1).every(Boolean), 'the retry reads the credentials from their source');
  // A missing command on every attempt: all five attempts, and the sender is not told the conversation is gone.
  const g = fixture(t, { fail: 99, says: '/bin/sh: language_server: command not found', code: 127 });
  const missing = g.make();
  assert.equal(await missing.deliver(g.job(8)), 'failed');
  assert.equal(g.calls().length, 5);
  assert.match(missing.list()[0].reason, /^agentapi exit 127: \/bin\/sh: language_server: command not found \(5 attempts in \d+ s\)$/);
});

test('ibis nit: the last send allowed is looked for too: it arrived (delivered), or it did not (a definite failure)', { timeout: 120000 }, async t => {
  // Five sends, none answered; the fifth arrived.
  const { f, ls, relay } = await withReader(t, { fail: 5, mode: 'hang-last-delivered' }, f => stateOf(f.conversation()));
  assert.equal(await relay.deliver(f.headed(21)), 'delivered', `calls ${f.calls().length}, reads ${ls.reads.length}, copies ${f.conversation().length}\n${f.logs.join('\n')}`);
  assert.equal(f.calls().length, 5);
  assert.equal(f.conversation().length, 1, 'one copy');
  assert.equal(ls.reads.length, 5, 'one read after each send, the last one included');
  assert.deepEqual(f.added, ['21:neon']);
  assert.deepEqual(relay.list(), []);
});

test('ibis nit and ibis 1: a last send that is not in an idle conversation is a definite failure; one that cannot be told is marked uncertain', { timeout: 120000 }, async t => {
  const { f, ls, relay } = await withReader(t, { fail: 99, mode: 'hang' }, f => stateOf(f.conversation()));
  assert.equal(await relay.deliver(f.headed(22)), 'failed');
  assert.deepEqual([f.calls().length, ls.reads.length], [5, 5]);
  const [record] = relay.list();
  assert.equal(record.uncertain, undefined, 'the conversation was read after the last send and does not hold it');
  assert.match(record.reason, /^no answer from the Antigravity language server within 3 s, and the message is not in its conversation \(5 attempts in \d+ s\)$/);

  // Cannot tell: busy, unreadable, a bridge restart without a reader.
  const busy = await withReader(t, { fail: 99, mode: 'hang-delivered' }, () => stateOf([], { status: RUNNING }));
  await busy.relay.deliver(busy.f.headed(23));
  const unread = await withReader(t, { fail: 99, mode: 'hang' }, () => 'refuse');
  await unread.relay.deliver(unread.f.headed(24));
  assert.deepEqual([busy.relay.list()[0].uncertain, unread.relay.list()[0].uncertain], [true, true]);
  assert.equal(busy.relay.claimNotices()[0].uncertain, true, 'the notice to the sender knows it too');
  // A definite failure (the command says so) is not uncertain.
  const refused = fixture(t, { fail: 99 });
  const plain = refused.make();
  await plain.deliver(refused.job(25));
  assert.equal(plain.list()[0].uncertain, undefined);
});

test('osprey note: a command that delivers and then exits non-zero is found before it is sent again', async t => {
  const { f, ls, relay } = await withReader(t, { fail: 1, mode: 'exit-delivered' }, f => stateOf(f.conversation()));
  assert.equal(await relay.deliver(f.headed(31)), 'delivered');
  assert.equal(f.calls().length, 1, 'not sent a second time');
  assert.equal(f.conversation().length, 1);
  assert.equal(ls.reads.length, 1, 'one read before the re-send');
  assert.match(f.logs.join('\n'), /#31 is in neon's conversation: delivered \(the command had reported a failure\)/);
  // A failure that delivered nothing is sent again after that one read, whatever the read says.
  for (const answer of [f => stateOf(f.conversation()), () => stateOf([], { status: RUNNING }), () => 'refuse']) {
    const next = await withReader(t, { fail: 1 }, answer);
    assert.equal(await next.relay.deliver(next.f.headed(32)), 'delivered');
    assert.deepEqual(next.f.calls().map(call => call.ok), [false, true]);
    assert.equal(next.f.conversation().length, 1);
  }
});

test('permission denied and project_id mismatch are not classified as "conversation is gone"', async t => {
  const escaped = '{ "response": {}, "error": "rpc error: code = PermissionDenied desc = permission_denied: source project_id \\"b81311ce-aaaa\\" does not match target project_id \\"79811972-bbbb\\"" }';
  const unescaped = 'rpc error: code = PermissionDenied desc = permission_denied: source project_id "0b517d29-1111" does not match target project_id "0d25f11d-2222"';
  for (const stderr of [escaped, unescaped]) {
    const seen = describeFailure(Object.assign(new Error('failed'), { code: 1, stderr, stdout: '' }));
    assert.equal(seen.gone, false, stderr);
    assert.equal(seen.ambiguous, false, stderr);
    assert.equal(seen.projectMismatch, true, stderr);
    assert.match(seen.reason, /project_id routing mismatch/i);
    assert.doesNotMatch(seen.reason, /conversation is gone/i);
  }
  const generic = describeFailure(Object.assign(new Error('failed'), { code: 1, stderr: 'rpc error: code = PermissionDenied desc = permission_denied', stdout: '' }));
  assert.equal(generic.gone, false);
  assert.equal(generic.projectMismatch, false);
  assert.equal(generic.permissionDenied, true);
  assert.doesNotMatch(generic.reason, /conversation is gone/i);

  // Unchanged creds on project_id mismatch: stops immediately with projectMismatch (never "gone").
  const f = fixture(t, { fail: 99, says: escaped });
  const relay = f.make();
  assert.equal(await relay.deliver(f.job(41, { projectId: '79811972-bbbb' })), 'failed');
  assert.equal(f.calls().length, 1);
  assert.equal(relay.list()[0].projectMismatch, true);
  assert.doesNotMatch(relay.list()[0].reason, /conversation is gone/i);

  // Moved creds on retry: tries the matching hub once and succeeds.
  const g = fixture(t, { mode: 'stale' });
  const seenProjects = [];
  g.setCreds({ agentApi: g.agentApi, lsAddress: 'localhost:1', csrfToken: 'wrong-hub' });
  const moving = g.make({
    credentials: (force, projectId) => {
      seenProjects.push([force, projectId]);
      if (force) return { agentApi: g.agentApi, lsAddress: 'localhost:2', csrfToken: 'right-hub' };
      return { agentApi: g.agentApi, lsAddress: 'localhost:1', csrfToken: 'wrong-hub' };
    },
    run: async (_file, _args, { env }) => {
      if (env.ANTIGRAVITY_LS_ADDRESS === 'localhost:1') {
        throw Object.assign(new Error('failed'), { code: 1, stderr: unescaped, stdout: '' });
      }
      return { stdout: 'sent', stderr: '' };
    },
  });
  assert.equal(await moving.deliver(g.job(42, { projectId: '0d25f11d-2222' })), 'delivered');
  assert.ok(seenProjects.some(([force, pid]) => force && pid === '0d25f11d-2222'), 'refresh passed target projectId');
});

test('claimNotices lease expires without ack so failed deliveries are retried after a timeout', async t => {
  const f = fixture(t, { fail: 99 });
  let clock = 1_700_000_000_000;
  const relay = f.make({ now: () => clock, noticeLeaseMs: 1000 });
  assert.equal(await relay.deliver(f.job(99)), 'failed');
  const first = relay.claimNotices();
  assert.equal(first.length, 1);
  assert.deepEqual(relay.claimNotices(), []);
  clock += 1001;
  const second = relay.claimNotices();
  assert.equal(second.length, 1, 'expired unacked lease becomes claimable again');
  assert.equal(relay.ackNotice(second[0].key), true);
  clock += 10_000;
  assert.deepEqual(relay.claimNotices(), [], 'acked notice never re-claims');
});

