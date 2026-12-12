// R14 item 2: the CLI does not start a bird on, or hand new work to, a harness account that is out of capacity.
// Run: node --test validation/capacity-cli.test.mjs
//
// Everything here is a fixture: a copy of ./starling with a fake hcom that records its calls, fake `claude` and
// `codex` binaries, and a runtime/harness-capacity.json written by the test. No bird is started.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';

import { untilText } from '../bridge/harness-capacity.mjs';
import { antigravityBootstrapPrompt, antigravityPeerNotice, antigravitySpawnInput } from '../bridge/spawn-launch.mjs';

import { fixtureOf, root, row } from './harness-fixture.mjs';

const exec = promisify(execFile);
const HOUR = 60 * 60 * 1000;
const at = offset => new Date(Date.now() + offset).toISOString();

// The shape of the founder's case (lead #35902, #35922): a Codex bird's usage-limit error gave a reset time.
const codexOut = (extra = {}) => ({ harness: 'codex', state: 'exhausted', resetsAt: at(30 * HOUR), observedAt: at(-60 * 1000),
  source: 'Codex usage limit error', bird: 'vale', swarm: 'grove', ...extra });

test('R14: spawn refuses a harness whose account is out of capacity, in one line, and starts nothing; --force, another harness and a passed reset do start', t => {
  const { run, refused, launches, capacity, claudeLogin } = fixtureOf(t);
  const record = codexOut();
  capacity({ codex: record });
  const line = `Codex is out of capacity ${untilText(record)}; spawn claude or antigravity, or --force`;
  assert.match(line, /^Codex is out of capacity until (Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2}:\d{2} [AP]M; spawn claude or antigravity, or --force$/, 'the brief\'s line');
  assert.deepEqual(refused('spawn', 'codex', '--name', 'mend'), [1, `starling error: ${line}\n`]);
  assert.deepEqual(launches(), [], 'nothing was started');

  run('spawn', 'claude', '--name', 'wren');
  assert.deepEqual(launches(), ['claude'], 'another harness is not refused');
  run('spawn', 'codex', '--name', 'mend', '--force');
  assert.deepEqual(launches(), ['claude', 'codex'], '--force starts it');

  // The reset time has passed: the record no longer holds.
  capacity({ codex: codexOut({ resetsAt: at(-60 * 1000), observedAt: at(-5 * HOUR) }) });
  run('spawn', 'codex', '--name', 'dove');
  assert.deepEqual(launches(), ['claude', 'codex', 'codex']);
  // A Codex turn succeeded after the error (what the bridge writes then).
  capacity({ codex: { harness: 'codex', clearedAt: at(-1000), clearedBy: 'vale' } });
  run('spawn', 'codex', '--name', 'lark');
  assert.equal(launches().length, 4);

  // Item 4: the error gave no reset time. Held for the stated hour, and the line says the time is not known.
  const unknown = codexOut({ resetsAt: null, observedAt: at(-10 * 60 * 1000) });
  capacity({ codex: unknown });
  const [code, stderr] = refused('spawn', 'codex', '--name', 'pipit');
  assert.equal(code, 1);
  assert.match(stderr, /^starling error: Codex is out of capacity \(reset time unknown; held until \d{1,2}:\d{2} [AP]M\); spawn claude or antigravity, or --force\n$/);
  capacity({ codex: codexOut({ resetsAt: null, observedAt: at(-61 * 60 * 1000) }) });
  run('spawn', 'codex', '--name', 'pipit');
  assert.equal(launches().length, 5, 'an hour after an error with no reset time the harness may be started again');

  // Claude is kept per login. This shell's login is out: refused. Another login's record does not refuse it.
  // Reuse the asserted reset instant even when the launches above cross a minute boundary.
  capacity({ [`claude:${claudeLogin}`]: { ...record, harness: 'claude', account: claudeLogin, source: 'Claude Code usage limit error' }, codex: record });
  assert.deepEqual(refused('spawn', 'claude', '--name', 'heron'),
    [1, `starling error: Claude Code is out of capacity ${untilText(record)}; spawn antigravity, or --force\n`], 'only the harness that is not out is offered');
  const other = 'f'.repeat(64);
  capacity({ [`claude:${other}`]: { ...codexOut(), harness: 'claude', account: other } });
  run('spawn', 'claude', '--name', 'heron');
  assert.equal(launches().length, 6, 'the one login on record that is out is not this shell\'s');
  // Every harness is out: nothing to spawn instead.
  capacity({ codex: record, antigravity: { ...record, harness: 'antigravity' }, [`claude:${claudeLogin}`]: { ...record, harness: 'claude', account: claudeLogin } });
  assert.deepEqual(refused('spawn', 'antigravity')[1], `starling error: Antigravity is out of capacity ${untilText(record)}; wait for the reset, or --force\n`);
  assert.equal(launches().length, 6);
});

test('R14: dispatch refuses new work for a bird whose harness is out of capacity and names the free birds on other harnesses; --force and anything that is not a new request go through', t => {
  const { fixture, run, refused, sends, capacity, roster } = fixtureOf(t);
  const record = codexOut();
  capacity({ codex: record });
  roster([row('vale', 'codex', 'active'), row('kelp', 'claude', 'listening'), row('milo', 'claude', 'active'),
    row('finch', 'codex', 'listening'), row('rook', 'claude', 'listening', 'other'), row('gone', 'claude', 'inactive')]);
  const until = untilText(record);
  assert.deepEqual(refused('dispatch', '@vale', '--thread', 'deck', '--', 'Index the report template.'),
    [1, `starling error: Codex is out of capacity ${until}; @vale cannot take work; free on other harnesses: @kelp (Claude Code), or --force\n`],
    'free = listening, in the bird\'s swarm, on a harness that is not out: not the busy bird, the Codex bird, another swarm\'s bird or a stopped one');
  assert.deepEqual(sends(), [], 'nothing was sent');

  // Not a new request: a reply, a note and an ack reach the bird, to be read when it is back.
  run('dispatch', '@vale', '--thread', 'deck', '--reply-to', '12', '--', 'Yes, the second file.');
  run('dispatch', '@vale', '--thread', 'deck', '--intent', 'inform', '--', 'kelp has the card now.');
  run('dispatch', '@vale', '--thread', 'deck', '--intent', 'ack', '--', 'ok');
  assert.equal(sends().length, 3);
  run('dispatch', '@vale', '--thread', 'deck', '--force', '--', 'Index the report template.');
  assert.equal(sends().length, 4, '--force sends it');
  run('dispatch', '@kelp', '--thread', 'deck', '--', 'Index the report template.');
  assert.equal(sends().length, 5, 'a bird on another harness is not refused');

  // Several targets: refused if one of them cannot take it, and nothing goes to the other either.
  assert.match(refused('dispatch', '@kelp', '@vale', '--thread', 'deck', '--', 'Both of you.')[1], /; @vale cannot take work; free on other harnesses: @kelp \(Claude Code\), or --force\n$/);
  assert.equal(sends().length, 5);

  // Nobody is free on another harness: the line says what to start.
  roster([row('vale', 'codex', 'blocked'), row('milo', 'claude', 'active')]);
  assert.deepEqual(refused('dispatch', '@vale', '--', 'Index the report template.'),
    [1, `starling error: Codex is out of capacity ${until}; @vale cannot take work and no bird on another harness is free: spawn claude or antigravity, or --force\n`]);
  // Claude is per login. @heron's login is out; @wren is a Claude bird on another login, @finch a Codex bird.
  // "Other harnesses" means that: the line names @finch, and sends the lead nowhere near another Claude bird.
  const [out, fine] = ['a'.repeat(64), 'b'.repeat(64)];
  mkdirSync(join(fixture, 'runtime', 'claude-limits'));
  const week = { used_percentage: 40, resets_at: Math.floor(Date.now() / 1000) + 5 * 86400 };
  for (const [session, account, windows] of [['heron-session', out, { seven_day: week }], ['wren-session', fine, { seven_day: week }], ['pipit-session', out, {}]]) {
    writeFileSync(join(fixture, 'runtime', 'claude-limits', `${session}.json`), JSON.stringify({ at: at(0), account, ...windows }));
  }
  const claudeOut = { ...codexOut(), harness: 'claude', account: out, source: 'Claude Code usage limit error', bird: 'heron' };
  capacity({ [`claude:${out}`]: claudeOut });
  roster([row('heron', 'claude', 'blocked'), row('wren', 'claude', 'listening'), row('finch', 'codex', 'listening'), row('pipit', 'claude', 'listening')]);
  assert.deepEqual(refused('dispatch', '@heron', '--', 'Review the deck.'),
    [1, `starling error: Claude Code is out of capacity ${untilText(claudeOut)}; @heron cannot take work; free on other harnesses: @finch (Codex), or --force\n`]);
  const before = sends().length;
  run('dispatch', '@wren', '--', 'Review the deck.');
  assert.equal(sends().length, before + 1, 'a Claude bird on a login that is not out gets work');
  // @pipit runs in the login folder that is out, on an API key (its record has no limit windows): no subscription limit applies.
  run('dispatch', '@pipit', '--', 'Review the deck.');
  assert.equal(sends().length, before + 2);
  capacity({ codex: record });
  assert.match(refused('dispatch', '@finch', '--', 'Build it.')[1], /; @finch cannot take work; free on other harnesses: @wren \(Claude Code\), @pipit \(Claude Code\), or --force\n$/);
  // A name hcom does not list: nothing is known about it, so it is not refused here.
  run('dispatch', '@stranger', '--', 'Hello.');
  assert.equal(sends().length, before + 3);
  // The record no longer holds: the Codex bird gets work again.
  capacity({ codex: codexOut({ resetsAt: at(-1000), observedAt: at(-5 * HOUR) }) });
  run('dispatch', '@vale', '--', 'Index the report template.');
  assert.equal(sends().length, before + 4);
});

// Simulate the bridge connection in the CLI process. No network, sandbox permissions or real hcom needed.
function dispatchFixture(t) {
  const harness = fixtureOf(t);
  const { fixture, env } = harness;
  writeFileSync(join(fixture, 'runtime/bridge-ipc.token'), 'fixture-token');
  writeFileSync(join(fixture, 'bridge-stub.cjs'), `
    delete process.env.NODE_OPTIONS;
    globalThis.fetch = async (url, options) => {
      require('node:fs').appendFileSync('posts.jsonl', options.body + '\\n');
      if (process.env.FAILURE) {
        const cause = Object.assign(new Error('fixture'), JSON.parse(process.env.FAILURE));
        throw new TypeError('fetch failed', { cause });
      }
      if (process.env.DENIED) return Response.json({ error: 'bridge denied' }, { status: 403 });
      if (process.env.TRUNCATED) return new Response('{');
      return Response.json({ ok: true, event_id: 22, via: 'bridge-fast-send' });
    };
  `);
  env.NODE_OPTIONS = '--require=./bridge-stub.cjs';
  env.STARLING_PORT = '43970';
  const posts = () => readFileSync(join(fixture, 'posts.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  return { ...harness, posts };
}

test('dispatch --local checks every recipient, uses the sender from one roster, and records one hcom receipt', t => {
  const { fixture, env, run, refused, calls, sends, roster, capacity } = dispatchFixture(t);
  env.HCOM_PROCESS_ID = 'sender-pid';
  roster([{ ...row('pipit', 'claude', 'active'), launch_context: { process_id: env.HCOM_PROCESS_ID } },
    row('vale', 'codex', 'listening'), row('wren', 'claude', 'listening'), row('rook', 'claude', 'listening', 'other')]);
  writeFileSync(join(fixture, 'runtime/swarms.json'), JSON.stringify({ swarms: { grove: { id: 'grove', directory: fixture } } }));
  const dispatch = ['dispatch', '--local', '--swarm', 'grove', '@wren'];
  const receipt = JSON.parse(run(...dispatch, '@grove-wren', '--thread', 'stage', '--wait', '--timeout', '2', '--', 'Review.'));
  assert.equal(calls().filter(args => args[1] === 'list').length, 1);
  assert.deepEqual(sends(), [['hcom', 'send', '--name', 'pipit', '--json', '--intent', 'request', '--thread', 'stage', '@grove-wren', '--', 'Review.']]);
  assert.deepEqual(calls().at(-1).slice(1, 4), ['events', '--wait', '2']);
  assert.equal(receipt.event_id, 21);
  assert.equal(receipt.via, 'local-hcom');
  assert.ok(receipt.sendElapsedMs >= 0);
  const saved = JSON.parse(readFileSync(join(fixture, 'runtime/send-receipts.jsonl'), 'utf8'));
  assert.equal(saved.sender, 'pipit');
  assert.deepEqual(saved.receipt, receipt);
  assert.ok(!existsSync(join(fixture, 'runtime/swarm-lead.json')), 'a worker cannot take the home lead');

  capacity({ codex: codexOut() });
  assert.match(refused(...dispatch, '@vale', '--', 'Both.')[1], /Codex is out of capacity/);
  assert.match(refused(...dispatch, '@rook', '--force', '--', 'Both.')[1], /not a bird of swarm "grove"/);
  writeFileSync(join(fixture, 'runtime/antigravity-sessions.json'), JSON.stringify({ tern: { conversationId: 'c1', swarm: 'grove' } }));
  capacity({ antigravity: codexOut({ harness: 'antigravity', bird: 'tern' }) });
  assert.match(refused(...dispatch, '@tern', '--', 'Both.')[1], /Antigravity is out of capacity/);
  assert.equal(sends().length, 1, 'no partial delivery');
  assert.ok(calls().every(args => ['send', 'events', 'list'].includes(args[1])), 'no launcher or hook');
  assert.ok(!existsSync(join(fixture, 'posts.jsonl')), 'even a healthy bridge is skipped');
});

test('dispatch --local enforces bridge input checks before direct delivery', t => {
  const { refused, sends } = dispatchFixture(t);
  for (const [args, reason] of [
    [['@bad/name'], /Invalid target/], [['--as', 'bad/name'], /Invalid sender/],
    [['--thread', 'bad name'], /Invalid thread/], [['--reply-to', 'invalid'], /Invalid replyTo/],
    [['--intent', 'mistyped'], /Invalid intent/],
  ]) assert.match(refused('dispatch', '--local', '@vale', ...args, '--', 'Read.')[1], reason);
  assert.deepEqual(sends(), []);
});

test('dispatch uses direct hcom only on a confirmed local connect failure, never retries an ambiguous POST', t => {
  const { env, run, refused, sends, posts } = dispatchFixture(t);
  const dispatch = ['dispatch', '@vale', '--intent', 'inform', '--', '--local'];
  assert.equal(JSON.parse(run(...dispatch)).via, 'bridge-fast-send');
  assert.equal(posts()[0].body, '--local', 'after -- the switch is literal message text');
  assert.equal(sends().length, 0);
  const connect = { syscall: 'connect', address: '127.0.0.1', port: Number(env.STARLING_PORT) };
  for (const code of ['EPERM', 'EACCES', 'ECONNREFUSED']) {
    env.FAILURE = JSON.stringify({ ...connect, code });
    const local = JSON.parse(run(...dispatch));
    assert.equal(local.via, 'local-hcom');
    assert.equal(local.event_id, 21);
  }
  assert.equal(sends().length, 3);
  for (const cause of [
    {}, { code: 'EPERM' }, { ...connect, code: 'EPERM', syscall: 'write' },
    { ...connect, code: 'EACCES', address: '192.0.2.1' }, { ...connect, code: 'EPERM', port: 1234 },
    { code: 'ECONNRESET' }, { code: 'ETIMEDOUT' }, { code: 'ENOENT', syscall: 'open' },
  ]) {
    env.FAILURE = JSON.stringify(cause);
    assert.match(refused(...dispatch)[1], /delivery unconfirmed .*Check the thread before resending/, JSON.stringify(cause));
  }
  delete env.FAILURE;
  env.TRUNCATED = '1';
  assert.match(refused(...dispatch)[1], /No dispatch receipt/);
  delete env.TRUNCATED;
  env.DENIED = '1';
  assert.match(refused(...dispatch)[1], /bridge denied/);
  assert.equal(sends().length, 3, 'no retry after an HTTP error or ambiguous failure');
});

test('R14: doctor, models and status show a harness that is out of capacity, and say so when none is', async t => {
  const { fixture, env, run, capacity } = fixtureOf(t);
  const record = codexOut();
  const shown = `Codex is out of capacity ${untilText(record)} (Codex usage limit error, seen on @vale in swarm grove)`;
  const doctor = () => JSON.parse(run('doctor', '--json')).checks.filter(check => check.name === 'capacity');
  assert.deepEqual(doctor(), [], 'no record: doctor has no capacity line');
  capacity({ codex: record });
  assert.deepEqual(doctor(), [{ name: 'capacity', level: 'warn', detail: shown,
    fix: 'spawn a bird on another harness, wait for the reset, or pass --force to spawn and dispatch' }]);

  const models = JSON.parse(run('models', '--json'));
  assert.deepEqual(models.capacity.map(entry => [entry.harness, entry.state, entry.bird]), [['codex', 'exhausted', 'vale']]);
  assert.ok(run('models').includes(`\n=== Capacity on this machine ===\n   ! ${shown}\n`));

  const server = createServer((_req, response) => {
    response.end(JSON.stringify({ lead: { provider: 'CLI', displayName: 'CLI (Terminal)' }, cursor: 7 }));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const status = async (...args) => (await exec(process.execPath, ['starling', 'status', ...args], { cwd: fixture, env: { ...env, STARLING_PORT: String(server.address().port) } })).stdout;
  assert.ok((await status()).includes(`\nCapacity: ${shown}. No bird is started on it or given new work (--force overrides).\n`));
  assert.deepEqual(JSON.parse(await status('--json')).harnessCapacity.map(entry => [entry.harness, entry.resetsAt]), [['codex', record.resetsAt]]);
  // The reset has passed: nothing is shown as out.
  capacity({ codex: codexOut({ resetsAt: at(-1000), observedAt: at(-5 * HOUR) }) });
  assert.ok((await status()).includes('\nCapacity: no harness account is known to be out of capacity.\n'));
  assert.deepEqual(JSON.parse(await status('--json')).harnessCapacity, []);
  assert.equal(JSON.parse(run('models', '--json')).capacity.length, 0);
  assert.ok(!run('models').includes('=== Capacity on this machine ==='));
});

test('R14: up refuses a bird count asked for on a harness that is out of capacity; its default bird is left out with one line', async t => {
  const { fixture, env, capacity, launches } = fixtureOf(t);
  for (const path of ['adapter', 'bridge', 'ui']) cpSync(join(root, path), join(fixture, path), { recursive: true });
  const directory = join(fixture, 'project');
  mkdirSync(directory);
  const record = codexOut();
  capacity({ codex: record });
  const server = createServer((req, response) => {
    if (req.url === '/api/health') response.end(JSON.stringify({ ok: true, root: fixture }));
    else { response.statusCode = 404; response.end('{}'); }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const up = (...args) => exec(process.execPath, ['starling', 'up', '--swarm', 'darkmode', '--dir', directory, '--goal', 'Support dark mode', ...args],
    { cwd: fixture, env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: env.HOME, STARLING_PORT: String(server.address().port) }, timeout: 20000 });

  await assert.rejects(up('--claude', '1', '--codex', '2', '--antigravity', '0'), error => {
    assert.equal(error.code, 1);
    assert.equal(error.stderr, `starling error: Codex is out of capacity ${untilText(record)}; spawn claude or antigravity, or --force\n`);
    return true;
  });
  assert.deepEqual(launches(), [], 'no bird of any harness was started by the refused command');

  // No --codex: the default Codex bird is left out, the command goes on and says so in one line.
  // (The fixture bridge answers only /api/health, so `up` fails later, after its launches; what it printed and
  // launched until then is what this rule is about.)
  const { stdout } = await up('--claude', '1', '--antigravity', '0').catch(error => error);
  assert.ok(stdout.includes(`Codex is out of capacity ${untilText(record)}: starting no codex bird (--force starts one anyway).\nLaunching 1 Claude Code worker(s)`), stdout);
  assert.deepEqual(launches(), ['claude']);
  // --force with a count: started.
  const forced = await up('--claude', '0', '--codex', '1', '--antigravity', '0', '--force').catch(error => error);
  assert.match(forced.stdout, /^Launching 1 Codex worker\(s\)/m);
  assert.deepEqual(launches(), ['claude', 'codex']);
  // No record: the default Codex bird is started as before.
  capacity({});
  const plain = await up('--claude', '0', '--antigravity', '0').catch(error => error);
  assert.doesNotMatch(plain.stdout, /out of capacity/);
  assert.equal(launches().at(-1), 'codex');
});

test('R17: up says what it is about to open before it starts an Antigravity peer nobody asked for', async t => {
  const { fixture, env } = fixtureOf(t);
  for (const path of ['adapter', 'bridge', 'ui']) cpSync(join(root, path), join(fixture, path), { recursive: true });
  // The real script opens a conversation in the rider's own Antigravity app. The fixture's copy is replaced
  // before any `up` runs: this one only writes down that it was called, with what, and what `up` had printed
  // by then.
  const called = join(fixture, 'agy-called.jsonl');
  const printed = join(fixture, 'up-stdout.txt');
  writeFileSync(join(fixture, 'bridge/spawn-official-antigravity.mjs'), `import { appendFileSync, readFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(called)}, JSON.stringify({ args: process.argv.slice(2), printedBefore: readFileSync(${JSON.stringify(printed)}, 'utf8') }) + '\\n');
`);
  const calls = () => (existsSync(called) ? readFileSync(called, 'utf-8').trim().split('\n').map(line => JSON.parse(line)) : []);
  const directory = join(fixture, 'project');
  mkdirSync(directory);
  const server = createServer((req, response) => {
    if (req.url === '/api/health') response.end(JSON.stringify({ ok: true, root: fixture }));
    else { response.statusCode = 404; response.end('{}'); }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  // stdout goes to a file, so the stand-in script can read what was printed before it was started. (The
  // fixture bridge answers only /api/health, so `up` fails after its launches; that is not what is tested.)
  const up = async (...args) => {
    const out = openSync(printed, 'w');
    const child = spawn(process.execPath, ['starling', 'up', '--swarm', 'darkmode', '--dir', directory, '--goal', 'Support dark mode', '--claude', '0', '--codex', '0', ...args],
      { cwd: fixture, env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: env.HOME, STARLING_PORT: String(server.address().port) }, stdio: ['ignore', out, 'ignore'], timeout: 20000 });
    await once(child, 'close');
    closeSync(out);
    return readFileSync(printed, 'utf-8');
  };
  const appKnown = () => writeFileSync(join(fixture, 'runtime', 'agy-ls-env.json'), JSON.stringify({ lsAddress: '127.0.0.1:1', csrfToken: 'fixture' }));

  // The first `up` after a fresh install: the bridge has not found the app yet (no runtime/agy-ls-env.json), so no
  // peer is started and nothing is said. The record belongs to the install, not to a swarm: once it is there,
  // every `up` starts a default peer, a new swarm's first one too.
  assert.doesNotMatch(await up(), /Antigravity/);
  assert.deepEqual(calls(), []);

  // The app is known and nobody passed --antigravity: one peer by default, and the line comes first.
  appKnown();
  const said = await up();
  const [first] = calls();
  assert.equal(calls().length, 1);
  assert.equal(first.args[0], 'darkmodeagy1');
  const notice = antigravityPeerNotice({ name: 'darkmodeagy1', model: first.args[1], swarm: 'darkmode' });
  assert.equal(notice, `Antigravity is open on this machine, so this swarm gets one Antigravity peer by default: @darkmodeagy1, a new conversation in your Antigravity app (model ${first.args[1]}).\n`
    + '  Start without it: add --antigravity 0. Take it out again: ./starling stop @darkmodeagy1 --swarm darkmode (the conversation stays in the app).');
  assert.ok(said.includes(`${notice}\n`), said);
  assert.ok(first.printedBefore.includes(`${notice}\n`), `the line was printed before the conversation was opened, not after: ${JSON.stringify(first.printedBefore)}`);

  // COUNTERFACTUAL: the same machine with --antigravity 0 starts no peer and says nothing about one.
  appKnown();
  assert.doesNotMatch(await up('--antigravity', '0'), /Antigravity/);
  assert.equal(calls().length, 1);

  // A peer the rider asked for is announced too, in one line, without the "by default" advice.
  appKnown();
  const asked = await up('--antigravity', '1');
  assert.equal(calls().length, 2);
  assert.ok(asked.includes(`Starting the Antigravity peer you asked for: @darkmodeagy1, a new conversation in your Antigravity app (model ${calls()[1].args[1]}).\n`), asked);
  assert.doesNotMatch(asked, /by default|--antigravity 0/);
  // The home swarm's stop command names no swarm.
  assert.ok(antigravityPeerNotice({ name: 'agypeer1' }).endsWith('Take it out again: ./starling stop @agypeer1 (the conversation stays in the app).'));
});

// Not a capacity rule. It is here because this file has the fixture that runs the real `up` and `spawn`.
// merlin (#42605): `up` handed the Antigravity script the name and the model only, so a bird of a swarm with
// its own folder was told to read the checkout's PROJECT_ROOM.md.
test('up and spawn hand an Antigravity bird the folder of its swarm, and its first prompt names that folder\'s room', async t => {
  const { fixture, env, capacity } = fixtureOf(t);
  for (const path of ['adapter', 'bridge', 'ui']) cpSync(join(root, path), join(fixture, path), { recursive: true });
  const directory = join(fixture, 'project');
  mkdirSync(directory);
  writeFileSync(join(directory, 'PROJECT_ROOM.md'), '# the room of the swarm\n');
  writeFileSync(join(fixture, 'PROJECT_ROOM.md'), '# the room of the checkout\n');
  // A stand-in for the script that creates the conversation: it writes down what it was run with and where.
  // Nothing reaches the Antigravity app.
  const callsFile = join(fixture, 'agy-calls.jsonl');
  writeFileSync(join(fixture, 'bridge/spawn-official-antigravity.mjs'),
    `import { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(callsFile)}, JSON.stringify({ argv: process.argv, cwd: process.cwd() }) + '\\n');\n`);
  capacity({});
  const server = createServer((req, response) => {
    if (req.url === '/api/health') response.end(JSON.stringify({ ok: true, root: fixture }));
    else { response.statusCode = 404; response.end('{}'); }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const starling = (...args) => exec(process.execPath, ['starling', ...args],
    { cwd: fixture, env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: env.HOME, STARLING_PORT: String(server.address().port) }, timeout: 30000 }).catch(error => error);
  const calls = () => (existsSync(callsFile) ? readFileSync(callsFile, 'utf-8').trim().split('\n').map(line => JSON.parse(line)) : []);
  const roomLine = input => antigravityBootstrapPrompt({ name: input.name, root: fixture, hcomEnv: '/h', room: input.room }).split('\n')[1];

  const up = await starling('up', '--swarm', 'darkmode', '--dir', directory, '--goal', 'Support dark mode', '--claude', '0', '--codex', '0', '--antigravity', '1');
  assert.equal(calls().length, 1, `up ran the script once\n${up.stdout}\n${up.stderr}`);
  const byUp = antigravitySpawnInput(calls()[0].argv);
  assert.deepEqual([byUp.name, byUp.room], ['darkmodeagy1', directory]);
  assert.equal(roomLine(byUp), `Read ${directory}/PROJECT_ROOM.md first for the shared goal, file ownership, and acceptance check.`);

  const spawn = await starling('spawn', 'antigravity', '--swarm', 'darkmode', '--name', 'ploverb');
  assert.equal(calls().length, 2, `spawn ran the script once\n${spawn.stdout}\n${spawn.stderr}`);
  const bySpawn = antigravitySpawnInput(calls()[1].argv);
  assert.deepEqual([bySpawn.name, bySpawn.room, calls()[1].cwd], ['ploverb', directory, directory]);

  // COUNTERFACTUAL: a bird of the home swarm is handed the checkout, and reads the checkout's room as before.
  const home = await starling('spawn', 'antigravity', '--name', 'agyz');
  assert.equal(calls().length, 3, `${home.stdout}\n${home.stderr}`);
  const atHome = antigravitySpawnInput(calls()[2].argv);
  assert.deepEqual([atHome.name, atHome.room], ['agyz', fixture]);
  assert.equal(roomLine(atHome), `Read ${fixture}/PROJECT_ROOM.md first for the shared goal, file ownership, and acceptance check.`);
});
