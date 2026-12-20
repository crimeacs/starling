// R7 (founder, 2026-12-06, a deck swarm): the lead's dispatch to an Antigravity peer failed once, was
// never tried again, and the board said "Not started · assigned to @<swarm>-neon" while the bird sat idle.
// A second bird sat on a permission prompt in a headless session; a third was out of capacity.
//
// The first two tests run the real bridge against a fake agentapi executable that fails N times and then
// succeeds, a fake language server and a fake hcom. Nothing here reaches a real Antigravity or a real room.
// The rest drive createOrchestration with a recorded frame.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createAgyRelay } from '../bridge/agy-relay.mjs';
import { createOrchestration } from '../bridge/orchestration.mjs';
import { createRequest, createWorkStore } from '../bridge/swarm-work.mjs';

const source = fileURLToPath(new URL('..', import.meta.url));
const SECRET = 'the-assignment-text-must-not-be-in-the-log';
const ASSIGNMENT = `[task: Pre-build Reusable PPTX Cleaning] Build the reusable PPTX cleaner and report. ${SECRET}`;

async function eventually(check, label, ms = 15000, detail = () => '') {
  const expires = Date.now() + ms;
  let last;
  while (Date.now() < expires) {
    last = await check();
    if (last) return last;
    await delay(60);
  }
  assert.fail(`${label} did not happen within ${ms} ms${detail()}`);
}

/**
 * A real bridge in a temp root: fake hcom (a journal file), a fake LS, a fake agentapi that fails `fail` times.
 * `mode` is how it fails: 'exit' (refused), 'hang' (never answers, delivers nothing), 'hang-delivered'
 * (delivers, then never answers). What it delivers is the conversation the fake LS serves.
 */
async function startBridge(t, { fail, mode = 'exit' }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'starling-r7-')));
  const runtime = join(root, 'runtime');
  mkdirSync(join(runtime, 'bin'), { recursive: true });
  mkdirSync(join(root, 'home'));
  for (const part of ['adapter', 'bridge', 'git', 'ui']) cpSync(join(source, part), join(root, part), { recursive: true });
  const eventFile = join(runtime, 'fixture-events.jsonl');
  writeFileSync(eventFile, '');
  writeFileSync(join(runtime, 'bin/hcom'), `#!${process.execPath}
const fs = require('node:fs');
const file = ${JSON.stringify(eventFile)};
const [command, ...args] = process.argv.slice(2);
const owner = process.ppid;
const events = () => fs.readFileSync(file, 'utf8').split('\\n').filter(Boolean).map(line => JSON.parse(line));
const value = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : null;
if (command === 'list') console.log('[]');
else if (command === 'events') {
  let cursor = Number(value('--after-id')) || 0;
  const publish = () => { for (const ev of events().filter(ev => ev.id > cursor)) { console.log(JSON.stringify(ev)); cursor = ev.id; } };
  publish();
  if (args.includes('--follow')) setInterval(() => { if (owner === 1 || process.ppid !== owner) process.exit(0); publish(); }, 40);
} else if (command === 'send') {
  const separator = args.indexOf('--');
  const from = value('--from') || 'operator';
  const delivered_to = args.slice(0, separator).filter(arg => arg.startsWith('@')).map(arg => arg.slice(1));
  const ev = { id: (events().at(-1)?.id || 0) + 1, ts: new Date().toISOString(), type: 'message', instance: from,
    data: { from, sender_kind: 'external', text: args[separator + 1], thread: value('--thread'), intent: value('--intent'), reply_to: value('--reply-to'), delivered_to } };
  fs.appendFileSync(file, JSON.stringify(ev) + '\\n');
  console.log(JSON.stringify({ ok: true, event_id: ev.id, delivered_to }));
}
`, { mode: 0o755 });
  const planFile = join(runtime, 'agentapi-plan.json');
  const callsFile = join(runtime, 'agentapi-calls.jsonl');
  const conversationFile = join(runtime, 'conversation.jsonl');
  writeFileSync(conversationFile, '');
  writeFileSync(planFile, JSON.stringify({ fail, mode }));
  const agentApi = join(runtime, 'bin/agentapi');
  writeFileSync(agentApi, `#!${process.execPath}
const fs = require('node:fs');
const plan = JSON.parse(fs.readFileSync(${JSON.stringify(planFile)}, 'utf8'));
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(callsFile)}, JSON.stringify({ args, address: process.env.ANTIGRAVITY_LS_ADDRESS, ok: plan.fail <= 0 }) + '\\n');
const deliver = () => fs.appendFileSync(${JSON.stringify(conversationFile)}, JSON.stringify(args.at(-1)) + '\\n');
if (plan.fail <= 0) { deliver(); process.exit(0); }
fs.writeFileSync(${JSON.stringify(planFile)}, JSON.stringify({ ...plan, fail: plan.fail - 1 }));
if (plan.mode === 'hang-delivered') deliver();
if (plan.mode !== 'exit') return void setInterval(() => {}, 1000);
console.error('rpc error: dial tcp ' + process.env.ANTIGRAVITY_LS_ADDRESS + ': connect: connection refused');
process.exit(1);
`);
  chmodSync(agentApi, 0o755);
  writeFileSync(join(root, 'PROJECT_ROOM.md'), '# Fixture\n\n## Goal\n\nClean the deck.\n');
  // The lead is an interactive Claude session: on the stage, with no roster row of its own (as in the incident).
  writeFileSync(join(runtime, 'swarm-lead.json'), JSON.stringify({ provider: 'Claude Code', handle: 'lead' }));
  const conversation = () => readFileSync(conversationFile, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
  const stateReads = [];
  const ls = createServer((req, res) => {
    req.resume();
    if (req.url.endsWith('/StreamAgentStateUpdates')) {
      // The conversation's state as Antigravity streams it: one Connect frame, then the stream stays open.
      const messages = conversation();
      stateReads.push(messages.length);
      const json = Buffer.from(JSON.stringify({ update: { conversationId: 'conv-neon', status: 'CASCADE_RUN_STATUS_IDLE',
        mainTrajectoryUpdate: { lastStepType: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', stepsUpdate: { steps: messages.map(text => ({ type: 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE',
          systemMessage: { message: `[Message] sender=hcom\n${text}`, agentMessage: { recipient: 'conv-neon', content: text } } })) } } } }));
      const head = Buffer.alloc(5);
      head.writeUInt32BE(json.length, 1);
      res.writeHead(200, { 'content-type': 'application/connect+json' });
      res.write(Buffer.concat([head, json]));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(req.url.endsWith('/GetConversation')
      ? { id: 'conv-neon', state: { runState: 'RUN_STATE_IDLE', updateTime: new Date().toISOString() } } : { conversations: [] }));
  }).listen(0, '127.0.0.1');
  let bridge;
  let stderr = '';
  t.after(async () => {
    if (bridge && bridge.exitCode === null && bridge.signalCode === null) { const exited = once(bridge, 'exit'); bridge.kill('SIGTERM'); await exited; }
    ls.closeAllConnections();
    await new Promise(resolve => ls.close(resolve));
    rmSync(root, { recursive: true, force: true });
  });
  await once(ls, 'listening');
  writeFileSync(join(runtime, 'agy-ls-env.json'), JSON.stringify({ lsAddress: `127.0.0.1:${ls.address().port}`, csrfToken: 'fixture', agentApi }));
  writeFileSync(join(runtime, 'antigravity-sessions.json'), JSON.stringify({
    neon: { conversationId: 'conv-neon', directory: root, swarm: 'starling', role: 'peer', relayIncoming: true },
  }));
  const reserve = createServer().listen(0, '127.0.0.1');
  await once(reserve, 'listening');
  const port = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  // HOME is empty: no ~/.gemini daemon files, so the credentials can only be the fixture's.
  const env = { HOME: join(root, 'home'), PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, STARLING_PORT: String(port), STARLING_AGY_RELAY_DELAYS_MS: '500,500,500,500',
    // Only the hanging fixtures get a short limit: a fake that is merely slow to start must not look hung.
    ...(mode === 'exit' ? {} : { STARLING_AGY_RELAY_ATTEMPT_MS: '4000' }) };
  bridge = spawn(process.execPath, ['bridge/live-starling-server.mjs'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  bridge.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const lines = createInterface({ input: bridge.stdout });
  let listening = false;
  for await (const line of lines) if (line.includes('"listening":')) { listening = true; break; }
  lines.close();
  bridge.stdout.resume();
  assert.ok(listening, stderr);
  const base = `http://127.0.0.1:${port}`;
  const journal = () => readFileSync(eventFile, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
  return {
    runtime, journal, conversation, stateReads,
    log: () => stderr,
    calls: () => existsSync(callsFile) ? readFileSync(callsFile, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : [],
    stage: async () => (await (await fetch(`${base}/api/snapshot`, { signal: AbortSignal.timeout(5000) })).json()).stage,
    // The lead's dispatch, as hcom records it: accepted for @neon. Whether it reaches Antigravity is the relay's job.
    dispatch: () => {
      const id = (journal().at(-1)?.id || 0) + 1;
      const ev = { id, ts: new Date().toISOString(), type: 'message', instance: 'lead',
        data: { from: 'lead', sender_kind: 'instance', intent: 'request', thread: 'slide-toolkit', text: ASSIGNMENT, delivered_to: ['neon'] } };
      writeFileSync(eventFile, readFileSync(eventFile, 'utf8') + JSON.stringify(ev) + '\n');
      return id;
    },
  };
}

const cardOf = (stage, id) => stage.board.find(card => card.id.startsWith(`post-${id}`));
const neonOf = stage => stage.agents.find(agent => agent.sessionId === 'conv-neon');

test('R7 incident: a dispatch whose relay fails is retried and arrives once; meanwhile the board says "Not delivered", never "assigned"', { timeout: 60000 }, async t => {
  const bridge = await startBridge(t, { fail: 2 });
  await eventually(async () => neonOf(await bridge.stage())?.state === 'listening', 'the Antigravity peer is on the stage');
  const id = bridge.dispatch();

  const seen = [];
  const settled = await eventually(async () => {
    const stage = await bridge.stage();
    const card = cardOf(stage, id);
    if (card && seen.at(-1) !== card.next) seen.push(card.next);
    if (card?.next === 'Not delivered to @neon · retrying') {
      assert.equal(neonOf(stage).undelivered.state, 'retrying');
      assert.equal(neonOf(stage).undelivered.eventId, id);
      assert.deepEqual([card.delivery.state, card.delivery.to], ['retrying', 'neon']);
    }
    return bridge.calls().some(call => call.ok) && card?.next === 'Not started · assigned to @neon' ? stage : null;
  }, 'the dispatch is delivered and the card says assigned', 15000, () => `: card lines ${JSON.stringify(seen)}, agentapi calls ${JSON.stringify(bridge.calls().map(call => call.ok))}\n${bridge.log().slice(-1500)}`);
  assert.ok(seen.includes('Not delivered to @neon · retrying'), `while the relay failed the card said so (${JSON.stringify(seen)})`);
  assert.equal(seen.indexOf('Not started · assigned to @neon'), seen.length - 1, `"assigned" only once it arrived (${JSON.stringify(seen)})`);
  assert.ok(seen.slice(0, -1).every(line => /^Not delivered to @neon · (sending|retrying)$/.test(line)), JSON.stringify(seen));
  assert.equal(neonOf(settled).undelivered, undefined);

  await delay(1500);
  const calls = bridge.calls();
  assert.deepEqual(calls.map(call => call.ok), [false, false, true], 'two failures, one delivery, nothing after it');
  assert.equal(calls[2].args.at(-2), 'conv-neon');
  assert.ok(calls[2].args.at(-1).includes(ASSIGNMENT), 'the bird got the assignment itself');
  assert.match(bridge.log(), /\[agy-relay\] attempt 1\/5 failed for neon \(#1\): agentapi exit 1: rpc error: dial tcp 127\.0\.0\.1:\d+: connect: connection refused/);
  assert.match(bridge.log(), /\[agy-relay\] delivered to neon \(#1\) on attempt 3/);
  assert.ok(!bridge.log().includes(SECRET), 'the bridge log has the command\'s output, not the prompt');
  assert.deepEqual(JSON.parse(readFileSync(join(bridge.runtime, 'agy-undelivered.json'), 'utf8')), []);
  assert.deepEqual(bridge.journal().filter(ev => ev.data.from === 'starling-work'), [], 'a delivered dispatch tells nobody anything');
});

for (const [mode, sends, line] of [
  ['hang', [false, true], /#1 is not in neon's conversation \(no answer from the Antigravity language server within 4 s\): sending it again/],
  ['hang-delivered', [false], /#1 is in neon's conversation: delivered \(no answer from the Antigravity language server within 4 s\)/],
]) {
  test(`R7 incident: a send that gets no answer (${mode}) is looked for in the conversation; the bird gets exactly one copy`, { timeout: 60000 }, async t => {
    const bridge = await startBridge(t, { fail: 1, mode });
    await eventually(async () => neonOf(await bridge.stage())?.state === 'listening', 'the Antigravity peer is on the stage');
    const id = bridge.dispatch();
    const seen = [];
    await eventually(async () => {
      const card = cardOf(await bridge.stage(), id);
      if (card && seen.at(-1) !== card.next) seen.push(card.next);
      return card?.next === 'Not started · assigned to @neon';
    }, 'the card says assigned', 25000, () => `: card lines ${JSON.stringify(seen)}, agentapi calls ${JSON.stringify(bridge.calls().map(call => call.ok))}\n${bridge.log().slice(-1500)}`);
    assert.ok(seen.slice(0, -1).every(text => /^Not delivered to @neon · (sending|retrying)$/.test(text)), JSON.stringify(seen));
    assert.ok(seen.includes('Not delivered to @neon · retrying'), `while nobody knew, the card said so (${JSON.stringify(seen)})`);
    await delay(1500);
    assert.deepEqual(bridge.calls().map(call => call.ok), sends);
    assert.equal(bridge.conversation().length, 1, 'one copy in the conversation');
    assert.ok(bridge.conversation()[0].startsWith('[hcom #1 thread:slide-toolkit intent:request] from lead:'));
    assert.ok(bridge.conversation()[0].includes(ASSIGNMENT));
    assert.match(bridge.log(), /\[agy-relay\] attempt 1\/5 failed for neon \(#1\): no answer from the Antigravity language server within 4 s; reading its conversation before anything is sent again/);
    assert.match(bridge.log(), line);
    assert.ok(bridge.stateReads.includes(mode === 'hang' ? 0 : 1), `the relay read the conversation (${bridge.stateReads})`);
    assert.ok(!bridge.log().includes(SECRET));
    assert.deepEqual(JSON.parse(readFileSync(join(bridge.runtime, 'agy-undelivered.json'), 'utf8')), []);
    assert.deepEqual(JSON.parse(readFileSync(join(bridge.runtime, 'agy-relayed-ids.json'), 'utf8')).filter(key => key === '1:neon'), ['1:neon'], 'marked relayed');
    assert.deepEqual(bridge.journal().filter(ev => ev.data.from === 'starling-work'), [], 'nobody is told about a message that arrived');
  });
}

test('R7 incident: a dispatch that never arrives says "Could not deliver", the sender is told once, and the card is offered to the swarm', { timeout: 60000 }, async t => {
  const bridge = await startBridge(t, { fail: 99 });
  await eventually(async () => neonOf(await bridge.stage())?.state === 'listening', 'the Antigravity peer is on the stage');
  const id = bridge.dispatch();

  const stage = await eventually(async () => {
    const now = await bridge.stage();
    return cardOf(now, id)?.next === 'Could not deliver to @neon' ? now : null;
  }, 'the card says it could not be delivered');
  assert.equal(bridge.calls().length, 5, 'one attempt and four retries');
  assert.equal(bridge.calls().every(call => !call.ok), true);
  const neon = neonOf(stage);
  assert.deepEqual([neon.undelivered.state, neon.undelivered.text, neon.undelivered.from], ['failed', 'Could not deliver to @neon', 'lead']);
  assert.match(neon.undelivered.reason, /^agentapi exit 1: rpc error: dial tcp .* connection refused \(5 attempts in \d+ s\)$/);

  // The sender hears it once, as a reply on the thread it used.
  const told = await eventually(() => {
    const notices = bridge.journal().filter(ev => ev.data.from === 'starling-work' && /did not reach/.test(ev.data.text));
    return notices.length ? notices : null;
  }, 'the sender is told');
  assert.deepEqual([told[0].data.delivered_to, told[0].data.thread, told[0].data.reply_to, told[0].data.intent], [['lead'], 'slide-toolkit', String(id), 'inform']);
  assert.match(told[0].data.text, new RegExp(`^#${id} did not reach @neon: agentapi exit 1: rpc error: dial tcp .* connection refused \\(5 attempts in \\d+ s\\)\\. Re-send or assign another bird\\.$`));

  // The card is offered to the swarm the way a capacity takeover is, and the lead is told.
  const takeover = await eventually(() => {
    try { return JSON.parse(readFileSync(join(bridge.runtime, 'swarm-work.json'), 'utf8')).find(item => item.takeover); } catch { return null; }
  }, 'a takeover request is opened');
  assert.deepEqual([takeover.takeover.cause, takeover.takeover.handle, takeover.excluded, takeover.avoidProvider],
    ['undelivered', 'neon', ['neon'], 'antigravity']);
  assert.ok(takeover.body.includes(ASSIGNMENT), 'the takeover carries the assignment that never arrived');
  // R8: there is no other bird in this swarm, so the takeover comes to the lead, with the assignment in it.
  const asked = await eventually(() => bridge.journal().find(ev => ev.data.from === 'starling-work' && ev.data.text.startsWith(`[starling-work:${takeover.id}]`)), 'the lead is asked to take it');
  // R8 (osprey #33195): asked on a thread of the request's own; the text names the card's thread.
  assert.deepEqual([asked.data.delivered_to, /^help-neon-[0-9a-f]{8}$/.test(asked.data.thread), asked.data.intent], [['lead'], true, 'request'], asked.data.thread);
  assert.match(asked.data.text, /thread #slide-toolkit/);
  // R14 item 5: for a takeover the lead is given the commands.
  // The lead may be in the swarm's own repo: the commands name the CLI by its file, not `./starling`
  // (bridge/runnable.mjs; this fixture has no `starling` on its PATH).
  assert.match(asked.data.text, /No bird could take this, so it comes to you\. Do it, put a subagent on it, give it to a bird by name \(\S+\/starling dispatch @<bird> --thread [\w.:-]+ -- "<the assignment>"\) or start a bird for it \(\S+\/starling spawn <claude\|antigravity> --swarm [a-z0-9-]+\)\./);
  assert.doesNotMatch(asked.data.text, /(^|[\s(`])\.\/starling/);
  assert.ok(asked.data.text.includes(ASSIGNMENT));
  await eventually(() => bridge.journal().some(ev => ev.data.from === 'starling-work' && /^Work offered: the assignment for .* never reached @neon/.test(ev.data.text)), 'the lead is told the card is offered');
  await delay(1500);
  assert.equal(bridge.journal().filter(ev => /did not reach/.test(ev.data.text)).length, 1, 'told once');
  assert.equal(bridge.journal().filter(ev => /^Work offered/.test(ev.data.text)).length, 1);
  assert.equal(bridge.calls().length, 5, 'Starling\'s own notices are not relayed into the conversation that is down');
  assert.ok(!bridge.log().includes(SECRET));
});

const swarm = 'r7-fixture';
const startedAt = new Date(Date.now() - 2 * 3600_000).toISOString();
const agent = (handle, state = 'listening', extra = {}) => ({ id: `starling/${handle}`, sessionId: `${handle}-session`, state, provider: 'Claude Code', ...extra });
const row = (handle, extra = {}) => ({ tag: swarm, base_name: handle, name: `r7-${handle}`, tool: 'claude', session_id: `${handle}-session`, status: 'listening', ...extra });
const ago = minutes => new Date(Date.now() - minutes * 60000).toISOString();
function harness(t, extra = {}) {
  const runtimeDir = mkdtempSync(join(tmpdir(), 'starling-r7-orch-'));
  t.after(() => rmSync(runtimeDir, { recursive: true, force: true }));
  const sent = [];
  const notices = [];
  const make = () => createOrchestration({
    runtimeDir, getNativeStatus: () => null, refresh: () => {},
    getRegistry: () => ({ swarms: { [swarm]: { lead: { handle: 'orion' } } } }),
    dispatch: async message => { sent.push(message); return { event_id: 500 + sent.length, delivered_to: [message.target] }; },
    notify: async message => { notices.push(message); return { event_id: 900 + notices.length, delivered_to: [message.target] }; },
    ...extra,
  });
  return { runtimeDir, sent, notices, make, store: createWorkStore(runtimeDir) };
}

test('R7: a headless bird on a permission prompt: the lead is told the command once, then its card is offered; Starling answers nothing', { timeout: 30000 }, async t => {
  const h = harness(t);
  const frame = () => ({ id: swarm, goal: { startedAt }, model: { agents: [] }, stage: {
    agents: [agent('demo', 'blocked'), agent('zane'), agent('orion', 'active')],
    board: [{ id: 'post-41', lane: 'doing', ownerId: 'starling/demo', title: 'Slide anatomy', thread: 'pptx-anatomy', freshness: { lastEventAt: ago(1) } }],
  } });
  const prompt = minutes => ({ id: 27006, type: 'status', instance: 'demo', ts: ago(minutes),
    data: { status: 'blocked', context: 'approval', tool_name: 'Bash', detail: 'cd /private/tmp/final && node build.mjs --all' } });
  const desc = minutes => ({ id: swarm, events: [
    { id: 27000, type: 'message', ts: ago(2), data: { from: 'orion', intent: 'request', thread: 'pptx-anatomy', text: 'Map the slide anatomy.', delivered_to: ['r7-demo'] } },
    prompt(minutes),
  ], roster: [row('demo', { status: 'blocked', status_context: 'approval', status_detail: '', headless: true, status_age_seconds: minutes * 60 }), row('zane')] });

  const orch = h.make();
  orch.project([frame()], [desc(0.1)], () => true);
  await delay(80);
  assert.deepEqual(h.notices, [], 'a prompt six seconds old may be being answered');

  for (const instance of [orch, orch, h.make()]) instance.project([frame()], [desc(1)], () => true);
  await eventually(() => h.notices.length, 'the lead is told', 3000);
  await delay(120);
  assert.equal(h.notices.length, 1, 'once per prompt, also from a restarted bridge');
  const [notice] = h.notices;
  assert.deepEqual([notice.target, notice.sender, notice.intent, notice.thread], ['orion', 'starling-work', 'inform', 'pptx-anatomy']);
  assert.match(notice.body, /^@demo is waiting on a permission prompt and cannot go on by itself \(1 min so far; its session is headless, so nobody is at its terminal\)\./);
  assert.match(notice.body, /\nAsked for: Bash: cd \/private\/tmp\/final && node build\.mjs --all\n/);
  assert.match(notice.body, /"Slide anatomy" \[doing\]/);
  assert.match(notice.body, /hcom term r7-demo/);
  assert.equal(h.store.load().filter(item => item.takeover).length, 0, 'inside the grace the card stays with the bird');
  assert.deepEqual(h.sent, [], 'nothing is sent to the bird: Starling does not answer the prompt');

  // Five minutes on, still nobody answered.
  h.make().project([frame()], [desc(6)], () => true);
  const takeover = await eventually(() => h.store.load().find(item => item.takeover?.cause === 'approval' && item.state === 'claimed'), 'the card is taken over', 3000);
  assert.deepEqual([takeover.assignedTo, takeover.excluded, takeover.avoidProvider, takeover.takeover.cardId], ['zane', ['demo'], null, 'post-41']);
  const handed = h.sent.find(message => message.body.includes(takeover.id));
  assert.equal(handed.target, 'r7-zane');
  assert.ok(handed.body.includes('Map the slide anatomy.'), 'the peer gets the original assignment');
  await eventually(() => h.notices.length === 2, 'the lead is told the card is offered', 3000);
  assert.match(h.notices[1].body, /^Work offered: @demo still waits on a permission prompt nobody answered \(Bash: cd \/private\/tmp\/final/);
  assert.equal(h.sent.some(message => message.target === 'r7-demo'), false, 'still nothing sent to the waiting bird');

  // A second prompt later is a new notice.
  const next = { ...desc(1), events: [...desc(1).events, { ...prompt(1), id: 27900, data: { status: 'blocked', context: 'approval', tool_name: 'AskUserQuestion' } }] };
  h.make().project([frame()], [next], () => true);
  await eventually(() => h.notices.length === 3, 'a new prompt is a new notice', 3000);
  assert.match(h.notices[2].body, /^@demo is waiting on a question to the user/);
});

test('R7: free birds while cards wait and the lead is quiet: one nudge per quiet spell, with the birds and the cards', { timeout: 30000 }, async t => {
  const h = harness(t);
  const frame = () => ({ id: swarm, goal: { startedAt }, model: { agents: [] }, stage: {
    agents: [agent('kite'), agent('zane', 'active'), agent('neon'), agent('orion', 'active')],
    board: [
      { id: 'post-50', lane: 'todo', ownerId: null, title: 'Chart palette', thread: 'palette', freshness: { lastEventAt: ago(25) } },
      { id: 'post-51', lane: 'todo', ownerId: 'starling/neon', title: 'Pre-build Reusable PPTX Cleaning', thread: 'slide-toolkit', freshness: { lastEventAt: ago(20) } },
      { id: 'post-52', lane: 'doing', ownerId: 'starling/zane', title: 'Zane is on this', thread: 'zane', freshness: { lastEventAt: ago(1) } },
    ],
  } });
  const dispatch = (id, minutes) => ({ id, type: 'message', ts: ago(minutes), data: { from: 'orion', intent: 'request', thread: 'slide-toolkit', text: 'Build it.', delivered_to: ['r7-neon'] } });
  const desc = events => ({ id: swarm, events, roster: [row('kite'), row('zane', { status: 'active' }), row('neon')] });

  const orch = h.make();
  orch.project([frame()], [desc([dispatch(100, 4)])], () => true);
  await delay(80);
  assert.deepEqual(h.notices, [], 'four minutes after a dispatch the lead is left alone');

  for (const instance of [orch, orch, h.make()]) instance.project([frame()], [desc([dispatch(100, 12)])], () => true);
  await eventually(() => h.notices.length, 'the lead is nudged', 3000);
  await delay(120);
  assert.equal(h.notices.length, 1, 'once, also from a restarted bridge');
  const [nudge] = h.notices;
  assert.deepEqual([nudge.target, nudge.sender, nudge.intent, nudge.thread], ['orion', 'starling-work', 'inform', `${swarm}-idle`]);
  // Main's board utilization (reconcileBoardUtilization) gives the unowned To do card to the free bird by itself,
  // so @kite is no longer free and that card is not the lead's to hand out. What is left for the lead is the card
  // a bird has and has not started. (The free-bird wording is covered in bridge/work-watch.test.mjs.)
  const auto = await eventually(() => h.sent.find(message => message.target === 'r7-kite' && /Chart palette/.test(message.body)), 'the unowned card goes to the free bird', 3000);
  assert.equal(auto.thread, 'palette');
  assert.match(nudge.body, /^Idle with their own card not started: You have not dispatched for 12 min\.\n- @neon: "Pre-build Reusable PPTX Cleaning" #slide-toolkit, untouched for 20 min\n/);
  assert.doesNotMatch(nudge.body, /Zane is on this|Chart palette|@kite/);

  // The lead dispatches again; ten quiet minutes later the same situation is said once more.
  h.make().project([frame()], [desc([dispatch(100, 30), dispatch(140, 3)])], () => true);
  await delay(80);
  assert.equal(h.notices.length, 1);
  h.make().project([frame()], [desc([dispatch(100, 40), dispatch(140, 13)])], () => true);
  await eventually(() => h.notices.length === 2, 'a new quiet spell is a new nudge', 3000);
  // A swarm with nothing waiting says nothing.
  const quiet = { ...frame(), stage: { ...frame().stage, board: frame().stage.board.slice(2) } };
  h.make().project([quiet], [desc([dispatch(200, 15)])], () => true);
  await delay(80);
  assert.equal(h.notices.length, 2);
});

test('R7: a queue item handed to a bird that never got it returns to the queue; a system sender\'s failure goes to the lead', { timeout: 30000 }, async t => {
  let records = [{ key: '700:neon', eventId: 700, recipient: 'neon', from: 'starling-work', thread: 'help-1', intent: 'request',
    conversationId: 'neon-session', state: 'failed', attempts: 5, reason: 'agentapi exit 1: connection refused (5 attempts in 67 s)', firstAt: ago(2), lastAt: ago(1) }];
  const h = harness(t, { deliveries: () => records.map(record => ({ ...record })),
    claimDeliveryNotices: () => { const untold = records.filter(record => !record.toldAt); for (const record of untold) record.toldAt = ago(0); return untold.map(record => ({ ...record })); } });
  const item = Object.assign(createRequest({ swarm, startedAt, requestedBy: 'zane', thread: 'help-1', body: 'Check the parser.' }),
    { state: 'claimed', assignedTo: 'neon', assignedTarget: 'neon', assignedSessionId: 'neon-session', deliveryEventId: 700 });
  h.store.mutate(all => { all.push(item); return all; });
  const frame = () => ({ id: swarm, goal: { startedAt }, model: { agents: [] }, stage: {
    agents: [agent('neon', 'listening', { provider: 'Antigravity' }), agent('zane', 'active'), agent('kite'), agent('orion', 'active')], board: [] } });
  const desc = { id: swarm, events: [], roster: [row('zane', { status: 'active' }), row('kite')],
    sessions: { neon: { conversationId: 'neon-session', swarm, relayIncoming: true, role: 'peer' } } };
  const orch = h.make();
  const first = frame();
  orch.project([first], [desc], () => true);
  assert.equal(first.stage.agents[0].undelivered.text, 'Could not deliver to @neon', 'the bird says a message did not reach it');
  const back = await eventually(() => h.store.load().find(row => row.id === item.id && row.assignedTo === 'kite'), 'the item goes to another bird', 3000);
  assert.deepEqual([back.excluded, back.state], [['neon'], 'claimed']);
  await eventually(() => h.notices.length, 'the lead hears of the failed delivery', 3000);
  assert.deepEqual([h.notices[0].target, h.notices[0].thread, h.notices[0].replyTo], ['orion', 'help-1', 700]);
  assert.match(h.notices[0].body, /^#700 did not reach @neon: agentapi exit 1: connection refused \(5 attempts in 67 s\)\. Re-send or assign another bird\. \(It was sent by starling-work\.\)$/);
  orch.project([frame()], [desc], () => true);
  await delay(120);
  assert.equal(h.notices.length, 1, 'told once');
  records = [];
});

// ---- Must-fixes from the judges of e76ae25 (ibis #29814, osprey #29770) ----

for (const [name, reason] of [
  ['busy', 'no answer from the Antigravity language server within 20 s and its conversation was busy each time Starling looked (4 times), so the message may be waiting there: Starling cannot tell whether it arrived and did not send it again'],
  ['unreadable', 'no answer from the Antigravity language server within 20 s and its conversation could not be read (4 times), so Starling cannot tell whether the message arrived and did not send it again'],
]) {
  test(`ibis 1 (${name}): a message that may have arrived tells the sender once and marks the card; no takeover, no requeue, nobody is told the bird has not seen it`, { timeout: 30000 }, async t => {
    const failed = (eventId, from, thread) => ({ key: `${eventId}:neon`, eventId, recipient: 'neon', from, thread, intent: 'request',
      conversationId: 'neon-session', state: 'failed', uncertain: true, attempts: 1, reason, firstAt: ago(2), lastAt: ago(1) });
    const records = [failed(800, 'orion', 'deck'), failed(801, 'starling-work', 'help-1')];
    const h = harness(t, { deliveries: () => records.map(record => ({ ...record })),
      claimDeliveryNotices: () => { const untold = records.filter(record => !record.toldAt); for (const record of untold) record.toldAt = ago(0); return untold.map(record => ({ ...record })); } });
    const item = Object.assign(createRequest({ swarm, startedAt, requestedBy: 'zane', thread: 'help-1', body: 'Check the parser.' }),
      { state: 'claimed', assignedTo: 'neon', assignedTarget: 'neon', assignedSessionId: 'neon-session', deliveryEventId: 801 });
    h.store.mutate(all => { all.push(item); return all; });
    const frame = () => ({ id: swarm, goal: { startedAt }, model: { agents: [] }, stage: {
      agents: [agent('neon', 'listening', { provider: 'Antigravity' }), agent('zane', 'active'), agent('kite'), agent('orion', 'active')],
      board: [{ id: 'post-800', lane: 'todo', ownerId: 'starling/neon', title: 'Build the deck', thread: 'deck', next: 'Not started · assigned to @neon', freshness: { lastEventAt: ago(2) } }] } });
    const desc = { id: swarm, events: [
      { id: 800, type: 'message', ts: ago(2), data: { from: 'orion', intent: 'request', thread: 'deck', text: '[task: Build the deck] Build it.', delivered_to: ['neon'] } },
    ], roster: [row('zane', { status: 'active' }), row('kite')],
      sessions: { neon: { conversationId: 'neon-session', swarm, relayIncoming: true, role: 'peer' } } };
    const orch = h.make();
    const first = frame();
    orch.project([first], [desc], () => true);
    const card = first.stage.board.find(row => row.id === 'post-800');
    assert.equal(card.next, 'May not have reached @neon');
    assert.equal(first.stage.agents[0].undelivered.text, 'May not have reached @neon');
    await eventually(() => h.notices.length === 2, 'both senders are told', 3000);
    for (const instance of [orch, h.make()]) instance.project([frame()], [desc], () => true);
    await delay(200);
    assert.equal(h.notices.length, 2, 'once each, also from a restarted bridge');
    const told = h.notices.find(notice => notice.replyTo === 800);
    assert.deepEqual([told.target, told.thread], ['orion', 'deck']);
    assert.equal(told.body, `#800 may not have reached @neon: ${reason}. Ask @neon whether it has it before you send it again or assign another bird.`);
    assert.equal(h.notices.find(notice => notice.replyTo === 801).body,
      `#801 may not have reached @neon: ${reason}. Ask @neon whether it has it before you send it again or assign another bird. (It was sent by starling-work.)`);
    // Nothing is taken from the bird: it may be about to start.
    const work = h.store.load();
    assert.deepEqual(work.filter(row => row.takeover), [], 'no takeover request');
    assert.deepEqual(work.map(row => [row.id, row.state, row.assignedTo, row.excluded]), [[item.id, 'claimed', 'neon', []]], 'the queue item stays with the bird');
    assert.deepEqual(h.sent, [], 'no bird is handed the work');
    const said = JSON.stringify([h.notices, h.sent, work, first.stage.board]);
    assert.doesNotMatch(said, /has not seen it|never reached|did not reach|Could not deliver|Work offered/);
  });
}

test('osprey 2: a prompt that stands longer than the event window is told once, with what was asked', { timeout: 30000 }, async t => {
  const h = harness(t);
  const frame = () => ({ id: swarm, goal: { startedAt }, model: { agents: [] }, stage: {
    agents: [agent('demo', 'blocked'), agent('orion', 'active')], board: [] } });
  const prompt = { id: 27148, type: 'status', instance: 'demo', ts: ago(95), data: { status: 'blocked', context: 'approval', tool_name: 'AskUserQuestion', detail: 'Which palette?' } };
  const roster = [row('demo', { status: 'blocked', status_context: 'approval', status_detail: '', headless: true, status_age_seconds: 95 * 60 })];
  const inWindow = { id: swarm, events: [prompt], roster };
  // 2000 events later the status event is gone from the window; the roster still says blocked.
  const outOfWindow = { id: swarm, events: [{ id: 29500, type: 'status', instance: 'orion', ts: ago(1), data: { status: 'active' } }], roster };

  h.make().project([frame()], [inWindow], () => true);
  await eventually(() => h.notices.length, 'the lead is told', 3000);
  assert.match(h.notices[0].body, /^@demo is waiting on a question to the user .*\nAsked for: AskUserQuestion: Which palette\?\n/);
  for (const instance of [h.make(), h.make()]) instance.project([frame()], [outOfWindow], () => true);
  await delay(250);
  assert.equal(h.notices.length, 1, 'the same prompt is not told again when its event leaves the window, nor after a restart');
  // The bird works again, then waits on a new prompt whose event is in the window: that one is told.
  h.make().project([{ ...frame(), stage: { agents: [agent('demo', 'active'), agent('orion', 'active')], board: [] } }], [{ id: swarm, events: [], roster: [row('demo', { status: 'active' })] }], () => true);
  const next = { ...prompt, id: 29900, ts: ago(1), data: { ...prompt.data, tool_name: 'Bash', detail: 'rm -rf build' } };
  h.make().project([frame()], [{ id: swarm, events: [next], roster: [row('demo', { status: 'blocked', status_context: 'approval', status_detail: '', headless: true, status_age_seconds: 60 })] }], () => true);
  await eventually(() => h.notices.length === 2, 'a new prompt is a new notice', 3000);
  assert.match(h.notices[1].body, /\nAsked for: Bash: rm -rf build\n/);
});

test('osprey 3: a quiet spell is told once however long it lasts, and its length is counted from the dispatch', { timeout: 30000 }, async t => {
  const h = harness(t);
  const long = ago(3060);
  const frame = () => ({ id: swarm, goal: { startedAt: long }, model: { agents: [] }, stage: {
    agents: [agent('kite'), agent('orion', 'active')],
    board: [{ id: 'post-50', lane: 'todo', ownerId: null, title: 'Chart palette', thread: 'palette', freshness: { lastEventAt: ago(200) } }] } });
  const dispatch = { id: 100, type: 'message', ts: ago(175), data: { from: 'orion', intent: 'request', thread: 'palette', text: 'Build it.', delivered_to: ['r7-kite'] } };
  const roster = [row('kite')];
  h.make().project([frame()], [{ id: swarm, events: [dispatch], roster }], () => true);
  await eventually(() => h.notices.length, 'the lead is nudged', 3000);
  assert.match(h.notices[0].body, /You have not dispatched for 175 min\./);
  // The dispatch leaves the window. Same spell: nothing more is said, by this bridge or a restarted one.
  const later = { id: swarm, events: [{ id: 5000, type: 'status', instance: 'kite', ts: ago(90), data: { status: 'listening' } }], roster };
  for (const instance of [h.make(), h.make()]) instance.project([frame()], [later], () => true);
  await delay(250);
  assert.equal(h.notices.length, 1, 'one nudge for one quiet spell');
  assert.doesNotMatch(JSON.stringify(h.notices), /3060/);
});

// ---- R10 third commit: which sender a notice goes through ----

test('what Starling tells the lead goes through the lead\'s own sender; "did not reach" stays on the plain one, so a failed notice cannot make the next', { timeout: 30000 }, async t => {
  const toLead = [];
  const h = harness(t, { nudgeLead: async message => { toLead.push(message); return { event_id: 950 + toLead.length, delivered_to: [message.target] }; },
    // Starling's own notice to the lead (#951) could not be written into the lead's conversation.
    deliveries: () => failures.map(record => ({ ...record })),
    claimDeliveryNotices: () => { const untold = failures.filter(record => !record.toldAt); for (const record of untold) record.toldAt = ago(0); return untold.map(record => ({ ...record })); } });
  const failures = [];
  // A bird on a permission prompt (as in the R7 test above): the lead is told through its own sender.
  const frame = () => ({ id: swarm, goal: { startedAt }, model: { agents: [] }, stage: {
    agents: [agent('demo', 'blocked'), agent('zane'), agent('orion', 'active', { provider: 'Antigravity', sessionId: 'orion-conversation' })],
    board: [{ id: 'post-41', lane: 'doing', ownerId: 'starling/demo', title: 'Slide anatomy', thread: 'pptx-anatomy', freshness: { lastEventAt: ago(1) } }],
  } });
  const desc = { id: swarm, events: [
    { id: 27000, type: 'message', ts: ago(2), data: { from: 'orion', intent: 'request', thread: 'pptx-anatomy', text: 'Map the slide anatomy.', delivered_to: ['r7-demo'] } },
    { id: 27006, type: 'status', instance: 'demo', ts: ago(1), data: { status: 'blocked', context: 'approval', tool_name: 'Bash', detail: 'node build.mjs --all' } },
  ], roster: [row('demo', { status: 'blocked', status_context: 'approval', status_detail: '', headless: true, status_age_seconds: 60 }), row('zane')] };
  const orch = h.make();
  orch.project([frame()], [desc], () => true);
  await eventually(() => toLead.length, 'the lead is told of the prompt', 3000);
  assert.deepEqual([toLead[0].target, toLead[0].thread], ['orion', 'pptx-anatomy']);
  assert.match(toLead[0].body, /^@demo is waiting on a permission prompt/);
  assert.deepEqual(h.notices, [], 'not on the plain sender as well');

  // That notice did not reach the lead's conversation. Saying so goes to the lead's hcom inbox on the plain
  // sender, never back through the conversation that just failed.
  failures.push({ key: '951:orion', eventId: 951, recipient: 'orion', from: 'starling-work', thread: 'pptx-anatomy', intent: 'inform',
    conversationId: 'orion-conversation', state: 'failed', attempts: 5, reason: 'agentapi exit 1: connection refused (5 attempts in 67 s)', firstAt: ago(2), lastAt: ago(1) });
  orch.project([frame()], [desc], () => true);
  await eventually(() => h.notices.length, 'the lead hears that the notice did not arrive', 3000);
  await delay(120);
  assert.deepEqual(h.notices.map(n => [n.target, n.replyTo, n.thread]), [['orion', 951, 'pptx-anatomy']]);
  assert.equal(h.notices[0].body, 'Starling\'s notice #951 could not be written into your conversation: agentapi exit 1: connection refused (5 attempts in 67 s). It is in this inbox, on #pptx-anatomy.');
  assert.equal(toLead.length, 1, 'nothing more through the lead\'s conversation: the failure does not make another notice there');

  // Five minutes on the card is offered to another bird: that notice is the lead's too.
  const late = { ...desc, events: desc.events.map(ev => ev.type === 'status' ? { ...ev, ts: ago(6) } : ev),
    roster: [row('demo', { status: 'blocked', status_context: 'approval', status_detail: '', headless: true, status_age_seconds: 360 }), row('zane')] };
  orch.project([frame()], [late], () => true);
  await eventually(() => toLead.length === 2, 'the lead is told the card is offered', 3000);
  assert.match(toLead[1].body, /^Work offered: @demo still waits on a permission prompt nobody answered/);
  assert.equal(h.notices.length, 1, 'and not on the plain sender');
});

test('the wording of "not written into your conversation" is for Starling\'s own notice alone; an uncertain one is said as uncertain; with no sender of the lead\'s the plain one is used (osprey #42739)', { timeout: 30000 }, async t => {
  const failures = [];
  const h = harness(t, { nudgeLead: null,
    deliveries: () => failures.map(record => ({ ...record })),
    claimDeliveryNotices: () => { const untold = failures.filter(record => !record.toldAt); for (const record of untold) record.toldAt = ago(0); return untold.map(record => ({ ...record })); } });
  const frame = () => ({ id: swarm, goal: { startedAt }, model: { agents: [] }, stage: {
    agents: [agent('demo', 'blocked'), agent('zane'), agent('orion', 'active', { provider: 'Antigravity', sessionId: 'orion-conversation' })],
    board: [{ id: 'post-41', lane: 'doing', ownerId: 'starling/demo', title: 'Slide anatomy', thread: 'pptx-anatomy', freshness: { lastEventAt: ago(1) } }],
  } });
  const desc = { id: swarm, events: [
    { id: 27000, type: 'message', ts: ago(2), data: { from: 'orion', intent: 'request', thread: 'pptx-anatomy', text: 'Map the slide anatomy.', delivered_to: ['r7-demo'] } },
    { id: 27006, type: 'status', instance: 'demo', ts: ago(1), data: { status: 'blocked', context: 'approval', tool_name: 'Bash', detail: 'node build.mjs --all' } },
  ], roster: [row('demo', { status: 'blocked', status_context: 'approval', status_detail: '', headless: true, status_age_seconds: 60 }), row('zane')] };
  const orch = h.make();
  // A caller that hands over no sender of the lead's (null, not left out): the notice goes out on the plain one.
  orch.project([frame()], [desc], () => true);
  await eventually(() => h.notices.length === 1, 'the lead is told of the prompt on the plain sender', 3000);
  assert.match(h.notices[0].body, /^@demo is waiting on a permission prompt/);

  const failed = { recipient: 'orion', thread: 'pptx-anatomy', intent: 'inform', conversationId: 'orion-conversation', state: 'failed', attempts: 5,
    reason: 'agentapi exit 1: connection refused (5 attempts in 67 s)', firstAt: ago(2), lastAt: ago(1) };
  // Starling's own notice whose send got no answer: it may be there.
  failures.push({ ...failed, key: '952:orion', eventId: 952, from: 'starling-work', uncertain: true });
  // A message to the lead from a sender no roster knows: not Starling's notice, and it says who sent it.
  failures.push({ ...failed, key: '953:orion', eventId: 953, from: 'operator' });
  orch.project([frame()], [desc], () => true);
  await eventually(() => h.notices.length === 3, 'the lead hears of both', 3000);
  assert.deepEqual(h.notices.slice(1).map(notice => [notice.target, notice.replyTo, notice.body]), [
    ['orion', 952, 'Starling\'s notice #952 may not have been written into your conversation: agentapi exit 1: connection refused (5 attempts in 67 s). It is in this inbox, on #pptx-anatomy.'],
    ['orion', 953, '#953 did not reach @orion: agentapi exit 1: connection refused (5 attempts in 67 s). Re-send or assign another bird. (It was sent by operator.)'],
  ]);
});

test('R7: orchestration wires ackNotice and releaseNotice to agy-relay (failure retries immediately, success persists across restart, expiry re-claims unacked)', { timeout: 30000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'starling-r7-ack-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const relayFile = join(dir, 'agy-undelivered.json');
  let clock = Date.parse('2026-12-20T12:00:00Z');
  const makeRelay = () => createAgyRelay({
    file: relayFile,
    credentials: () => ({ agentApi: '/bin/false', lsAddress: 'localhost:1', csrfToken: 'tok' }),
    binding: () => ({ conversationId: 'neon-session' }),
    delivered: new Set(),
    attempt: async () => { throw new Error('connect ECONNREFUSED'); },
    delays: [],
    now: () => clock,
    log: () => {},
  });
  const relay = makeRelay();
  const outcome = await relay.deliver({
    key: '960:neon', eventId: 960, recipient: 'neon', from: 'orion', thread: 'ack-test',
    intent: 'request', conversationId: 'neon-session', title: 't', prompt: 'p',
  });
  assert.equal(outcome, 'failed');

  let notifyCalls = 0;
  let shouldFail = true;
  const acked = [];
  const released = [];
  const h = harness(t, {
    deliveries: () => relay.list(),
    claimDeliveryNotices: () => relay.claimNotices({ leaseMs: 1000 }),
    ackNotice: key => { acked.push(key); return relay.ackNotice(key); },
    releaseNotice: key => { released.push(key); return relay.releaseNotice(key); },
    notify: async () => {
      notifyCalls++;
      if (shouldFail) throw new Error('transient hcom failure');
      return { event_id: 961, delivered_to: ['orion'] };
    },
  });
  const frame = () => ({ id: swarm, goal: { startedAt }, model: { agents: [] }, stage: {
    agents: [agent('neon', 'listening', { provider: 'Antigravity' }), agent('orion', 'active')],
    board: [],
  } });
  const desc = { id: swarm, events: [], roster: [row('orion', { status: 'active' })],
    sessions: { neon: { conversationId: 'neon-session', swarm, relayIncoming: true, role: 'peer' } } };
  const orch = h.make();

  // Attempt 1 fails -> releaseNotice called, toldAt NOT persisted, next tick retries immediately.
  orch.project([frame()], [desc], () => true);
  await eventually(() => released.length === 1, 'releaseNotice called on failed notify', 3000);
  assert.equal(notifyCalls, 1);
  assert.deepEqual(released, ['960:neon']);
  assert.deepEqual(acked, []);
  assert.equal(JSON.parse(readFileSync(relayFile, 'utf8'))[0].toldAt, undefined);

  // Also verify an unacked lease becomes claimable again after lease expiry.
  const leased = relay.claimNotices({ leaseMs: 1000 });
  assert.equal(leased.length, 1);
  assert.equal(relay.claimNotices({ leaseMs: 1000 }).length, 0);
  clock += 1001;

  // Attempt 2 succeeds -> ackNotice called, toldAt persisted across restart, never notifies again.
  shouldFail = false;
  orch.project([frame()], [desc], () => true);
  await eventually(() => acked.length === 1, 'ackNotice called on successful notify', 3000);
  assert.equal(notifyCalls, 2);
  assert.deepEqual(acked, ['960:neon']);
  assert.ok(JSON.parse(readFileSync(relayFile, 'utf8'))[0].toldAt, 'toldAt persisted on disk');
  assert.deepEqual(makeRelay().claimNotices(), [], 'restarted relay skips acked notice');

  orch.project([frame()], [desc], () => true);
  await delay(100);
  assert.equal(notifyCalls, 2, 'no duplicate notify after ack');
});
