// R7: a message to an Antigravity peer that fails once must be tried again, must never be sent twice,
// and must be on record as undelivered until it arrives. The agentapi here is a real executable that
// fails a set number of times and then succeeds.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createAgyRelay, describeFailure, outputTail, RELAY_DEADLINE_MS, RELAY_RETRY_DELAYS_MS } from './agy-relay.mjs';

const SECRET = 'PROMPT-TEXT-THAT-MUST-NOT-BE-LOGGED';

/**
 * A fake agentapi. `plan` is a JSON file: { fail: N, mode } where mode is how a failing call fails:
 *   'exit'   exit 1 with a reason on stderr (the default);
 *   'gone'   exit 1 saying the conversation is not found;
 *   'hang'   never answer;
 *   'stale'  fail only while ANTIGRAVITY_LS_ADDRESS is the stale address.
 * Every call is appended to `calls` with its arguments and the LS address it was given.
 */
function fixture(t, plan = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'starling-agy-relay-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const planFile = join(dir, 'plan.json');
  const callsFile = join(dir, 'calls.jsonl');
  writeFileSync(planFile, JSON.stringify({ fail: 0, mode: 'exit', ...plan }));
  const agentApi = join(dir, 'agentapi');
  writeFileSync(agentApi, `#!${process.execPath}
const fs = require('node:fs');
const plan = JSON.parse(fs.readFileSync(${JSON.stringify(planFile)}, 'utf8'));
const args = process.argv.slice(2);
const address = process.env.ANTIGRAVITY_LS_ADDRESS;
const failing = plan.mode === 'stale' ? address === 'localhost:1' : plan.fail > 0;
fs.appendFileSync(${JSON.stringify(callsFile)}, JSON.stringify({ args, address, token: process.env.ANTIGRAVITY_CSRF_TOKEN, ok: !failing }) + '\\n');
if (!failing) { console.log('sent'); process.exit(0); }
if (plan.mode !== 'stale') fs.writeFileSync(${JSON.stringify(planFile)}, JSON.stringify({ ...plan, fail: plan.fail - 1 }));
if (plan.mode === 'hang') setInterval(() => {}, 1000);
else {
  console.error(plan.mode === 'gone' ? 'rpc error: code = NotFound desc = conversation not found' : 'rpc error: connect ECONNREFUSED ' + address + ' ' + args.at(-1));
  process.exit(1);
}
`);
  chmodSync(agentApi, 0o755);
  const calls = () => existsSync(callsFile) ? readFileSync(callsFile, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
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
    delays: [30, 60, 90, 120], attemptTimeoutMs: 3000, ...options,
  });
  const job = (eventId, extra = {}) => ({
    key: `${eventId}:neon`, eventId, recipient: 'neon', from: 'lead', thread: 'slide-toolkit', intent: 'request',
    conversationId: 'conv-1', incarnation: 1, title: `hcom #${eventId} from lead`, prompt: `${SECRET} ${eventId}`, ...extra,
  });
  return { dir, file, calls, delivered, added, logs, forced, make, job,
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
  assert.deepEqual(relay.claimNotices(), [], 'told once');
  // A restarted bridge reads the same record and does not tell again.
  assert.deepEqual(f.make().claimNotices(), []);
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
