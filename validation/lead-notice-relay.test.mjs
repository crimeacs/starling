// R10 addition, the leg nobody had run: Starling's one notice to a lead whose birds wait, through the real
// bridge. Off unless the bridge is started with STARLING_LEAD_NUDGE_RELAY=1; on, it is written once into the
// lead's own Antigravity conversation and nowhere else.
//
// The bridge is real (bridge/live-starling-server.mjs in a temp root). Everything it talks to is fake: hcom
// is a journal file, the language server and agentapi are fixtures, HOME is empty. Nothing here reaches a
// real Antigravity conversation or a real room. Run: node --test validation/lead-notice-relay.test.mjs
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

const source = fileURLToPath(new URL('..', import.meta.url));

async function eventually(check, label, ms = 20000, detail = () => '') {
  const expires = Date.now() + ms;
  while (Date.now() < expires) {
    const last = await check();
    if (last) return last;
    await delay(80);
  }
  assert.fail(`${label} did not happen within ${ms} ms${detail()}`);
}

/**
 * A swarm as swarmblog stood: an Antigravity lead in a conversation its birds' messages are kept out of, a bird
 * that delivered, a second bird that accepted it `quietMin` minutes ago, both reported to the lead, nothing since.
 */
async function startBridge(t, { relay, quietMin = 14 } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'starling-leadnotice-')));
  const runtime = join(root, 'runtime');
  mkdirSync(join(runtime, 'bin'), { recursive: true });
  mkdirSync(join(root, 'home'));
  for (const part of ['adapter', 'bridge', 'git', 'ui']) cpSync(join(source, part), join(root, part), { recursive: true });
  const eventFile = join(runtime, 'fixture-events.jsonl');
  const ago = min => new Date(Date.now() - min * 60000).toISOString();
  const message = (id, min, from, to, intent, thread, text) => ({ id, ts: ago(min), type: 'message', instance: from,
    data: { from, sender_kind: 'instance', intent, thread, text, delivered_to: to } });
  const history = [
    message(1, quietMin + 8, 'lead9', ['neon'], 'request', 'deck-clean', '[task: Clean the deck] Remove the empty slides and report.'),
    message(2, quietMin + 3, 'neon', ['lead9'], 'ack', 'deck-clean', 'CANDIDATE: bird/neon 3f2a91c: the empty slides are removed; 14 slides left; checked by opening out/deck.pptx.'),
    message(3, quietMin, 'jade', ['neon', 'lead9'], 'ack', 'deck-clean', 'VERDICT: ACCEPT — bird/neon 3f2a91c. I opened out/deck.pptx: 14 slides, none empty.'),
  ];
  writeFileSync(eventFile, history.map(ev => JSON.stringify(ev)).join('\n') + '\n');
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
  // agentapi: every call is recorded, and what it sends lands in that conversation's file (the fake LS serves it).
  const callsFile = join(runtime, 'agentapi-calls.jsonl');
  const conversationFile = id => join(runtime, `conversation-${id}.jsonl`);
  for (const id of ['conv-lead', 'conv-neon', 'conv-jade']) writeFileSync(conversationFile(id), '');
  const agentApi = join(runtime, 'bin/agentapi');
  writeFileSync(agentApi, `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(callsFile)}, JSON.stringify({ args }) + '\\n');
const id = args.find(arg => /^conv-/.test(arg));
if (id) fs.appendFileSync(${JSON.stringify(join(runtime, 'conversation-'))} + id + '.jsonl', JSON.stringify(args.at(-1)) + '\\n');
process.exit(0);
`);
  chmodSync(agentApi, 0o755);
  writeFileSync(join(root, 'PROJECT_ROOM.md'), '# Fixture\n\n## Goal\n\nClean the deck.\n');
  writeFileSync(join(runtime, 'swarm-lead.json'), JSON.stringify({ provider: 'Antigravity', handle: 'lead9' }));
  const conversation = id => readFileSync(conversationFile(id), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
  const ls = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const id = /conv-(lead|neon|jade)/.exec(body)?.[0] || 'conv-neon';
    if (req.url.endsWith('/StreamAgentStateUpdates')) {
      const json = Buffer.from(JSON.stringify({ update: { conversationId: id, status: 'CASCADE_RUN_STATUS_IDLE',
        mainTrajectoryUpdate: { lastStepType: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', stepsUpdate: { steps: conversation(id).map(text => ({ type: 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE',
          systemMessage: { message: `[Message] sender=hcom\n${text}`, agentMessage: { recipient: id, content: text } } })) } } } }));
      const head = Buffer.alloc(5);
      head.writeUInt32BE(json.length, 1);
      res.writeHead(200, { 'content-type': 'application/connect+json' });
      res.write(Buffer.concat([head, json]));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(req.url.endsWith('/GetConversation')
      ? { id, state: { runState: 'RUN_STATE_IDLE', updateTime: ago(quietMin) } } : { conversations: [] }));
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
    // The lead's conversation: its birds' messages are not relayed into it (the rider talks there).
    lead9: { conversationId: 'conv-lead', directory: root, swarm: 'starling', role: 'lead', relayIncoming: false },
    neon: { conversationId: 'conv-neon', directory: root, swarm: 'starling', role: 'peer', relayIncoming: true },
    jade: { conversationId: 'conv-jade', directory: root, swarm: 'starling', role: 'peer', relayIncoming: true },
  }));
  const reserve = createServer().listen(0, '127.0.0.1');
  await once(reserve, 'listening');
  const port = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  const env = { HOME: join(root, 'home'), PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, STARLING_PORT: String(port), STARLING_AGY_RELAY_DELAYS_MS: '500,500,500,500',
    ...(relay === undefined ? {} : { STARLING_LEAD_NUDGE_RELAY: relay }) };
  bridge = spawn(process.execPath, ['bridge/live-starling-server.mjs'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  bridge.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const lines = createInterface({ input: bridge.stdout });
  let listening = false;
  for await (const line of lines) if (line.includes('"listening":')) { listening = true; break; }
  lines.close();
  bridge.stdout.resume();
  assert.ok(listening, stderr);
  const base = `http://127.0.0.1:${port}`;
  return {
    runtime, conversation,
    log: () => stderr,
    journal: () => readFileSync(eventFile, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)),
    calls: () => existsSync(callsFile) ? readFileSync(callsFile, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : [],
    stage: async () => (await (await fetch(`${base}/api/snapshot`, { signal: AbortSignal.timeout(5000) })).json()).stage,
  };
}

const toLead = bridge => bridge.calls().filter(call => call.args.includes('conv-lead'));
const notices = bridge => bridge.journal().filter(ev => ev.data.from === 'starling-work' && ev.data.delivered_to.includes('lead9'));
const detail = bridge => () => `\ncalls ${JSON.stringify(bridge.calls().map(call => call.args.slice(0, 4)))}\n${bridge.log().slice(-1500)}`;

test('switched on: the notice is written into the lead\'s own conversation once, and the board says so only once it arrived', { timeout: 90000 }, async t => {
  const bridge = await startBridge(t, { relay: '1' });
  const quiet = await eventually(async () => {
    const q = (await bridge.stage()).quiet;
    return q?.lead?.nudgedWhere === 'conversation' ? q : null;
  }, 'the board says the lead was told in its conversation', 30000, detail(bridge));
  assert.equal(quiet.state, 'lead');
  assert.match(quiet.text, /^Waiting for lead \(@lead9\) · 1[45]m$/);
  assert.match(quiet.line, /^All 2 birds have reported · 2 reports not answered · @lead9 was told in its conversation at \d\d:\d\dZ$/);
  // The hcom inbox got it as every notice does: one message, from Starling, to the lead alone.
  const sent = notices(bridge);
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].data.thread, sent[0].data.intent, sent[0].data.delivered_to], ['starling-lead', 'inform', ['lead9']]);
  // The conversation got the same text under Starling's header, through agentapi, once.
  const calls = toLead(bridge);
  assert.equal(calls.length, 1, JSON.stringify(calls));
  assert.deepEqual(calls[0].args.slice(0, 4), ['send-message', `--title=Starling: your birds wait (#${sent[0].id})`, '--', 'conv-lead']);
  const prompt = calls[0].args.at(-1);
  assert.equal(prompt, `[Starling #${sent[0].id} thread:starling-lead] to the lead:\n${sent[0].data.text}`);
  assert.match(prompt, /\nAll 2 birds have reported in swarm starling and nobody is working: the swarm has waited for you for 1[45]m\.\n2 reports from your birds since your last message in the swarm are not answered \(#2 to #3\)\. The oldest is #2 from @neon on #deck-clean/);
  assert.match(prompt, /and dispatch the next work, or tell the rider\./);
  assert.doesNotMatch(prompt, /starling end/);
  assert.deepEqual(bridge.conversation('conv-lead'), [prompt], 'the lead\'s conversation holds the notice and nothing else');
  // Its birds' messages stayed out of the rider's conversation, as before: only the birds' own conversations got theirs.
  assert.ok(bridge.calls().filter(call => !call.args.includes('conv-lead')).every(call => /^--title=hcom #\d+ from (lead9|jade|neon)$/.test(call.args[1])));
  // Frames go on (the conversation now holds the notice): nothing is sent a second time, by hcom or by the relay.
  await delay(4000);
  assert.deepEqual([notices(bridge).length, toLead(bridge).length], [1, 1], 'once');
  const later = (await bridge.stage()).quiet;
  assert.deepEqual([later.state, later.lead.nudgedWhere], ['lead', 'conversation']);
});

test('not switched on: the same swarm, the notice goes to the lead\'s hcom inbox and the banner, and nothing enters its conversation', { timeout: 90000 }, async t => {
  const bridge = await startBridge(t, {});
  const quiet = await eventually(async () => {
    const q = (await bridge.stage()).quiet;
    return q?.lead?.nudgedAt ? q : null;
  }, 'the board says the lead was told', 30000, detail(bridge));
  assert.match(quiet.line, /^All 2 birds have reported · 2 reports not answered · @lead9 was told in its inbox at \d\d:\d\dZ$/);
  assert.equal(quiet.lead.nudgedWhere, 'inbox');
  await delay(4000);
  assert.equal(notices(bridge).length, 1, 'one message in the inbox');
  assert.deepEqual(toLead(bridge), [], 'agentapi was never called for the lead\'s conversation');
  assert.deepEqual(bridge.conversation('conv-lead'), []);
  assert.equal((await bridge.stage()).quiet.lead.nudgedWhere, 'inbox', 'and the board never says "in its conversation"');
});

test('switched on, under ten quiet minutes: the swarm already waits for its lead and nothing is sent anywhere', { timeout: 90000 }, async t => {
  const bridge = await startBridge(t, { relay: '1', quietMin: 4 });
  const quiet = await eventually(async () => {
    const q = (await bridge.stage()).quiet;
    return q?.state === 'lead' ? q : null;
  }, 'the board reads "Waiting for lead"', 30000, detail(bridge));
  assert.match(quiet.text, /^Waiting for lead \(@lead9\) · [45]m$/);
  await delay(4000);
  const now = (await bridge.stage()).quiet;
  assert.deepEqual([now.line, now.lead.nudgedAt, notices(bridge), toLead(bridge)], ['All 2 birds have reported · 2 reports not answered', null, [], []]);
});
