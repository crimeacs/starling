// R6 end to end: the real CLI and bridge in a temporary checkout, with a transport double for hcom.
// Each rule is followed by its COUNTERFACTUAL.
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const source = fileURLToPath(new URL('..', import.meta.url));
const exec = promisify(execFile);

// Transport and roster only: the real adapters, board projection, CLI and bridge decide outcomes.
// FIXTURE_FAIL_SEND / FIXTURE_HANG_SEND name a text; a send that carries it fails or never returns.
function hcomFixture() {
  const { appendFileSync, existsSync, readFileSync } = require('node:fs');
  const { join } = require('node:path');
  const [command, ...args] = process.argv.slice(2);
  const json = value => console.log(JSON.stringify(value));
  const file = join(process.env.HCOM_DIR, 'fixture-events.jsonl');
  const events = () => readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
  const value = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : null;
  const mode = name => { const f = join(process.env.HCOM_DIR, name); return existsSync(f) ? readFileSync(f, 'utf8').trim() : ''; };
  if (command === 'list') {
    process.stdout.write(readFileSync(join(process.env.HCOM_DIR, 'fixture-roster.json'), 'utf8'));
  } else if (command === 'events') {
    if (args.includes('--follow')) {
      let cursor = Number(value('--after-id')) || 0;
      const publish = () => {
        for (const event of events().filter(event => event.id > cursor)) { json(event); cursor = event.id; }
      };
      publish();
      setInterval(publish, 40);
    } else {
      const id = Number(/^id\s*=\s*(\d+)$/i.exec(value('--sql') || '')?.[1]);
      events().filter(event => !id || event.id === id).slice(-(Number(value('--last')) || 300)).forEach(json);
    }
  } else if (command === 'send') {
    const separator = args.indexOf('--');
    const text = args[separator + 1];
    if (mode('fail-send') && text.includes(mode('fail-send'))) { process.stderr.write('Error: transport refused the message\n'); process.exit(3); }
    if (mode('hang-send') && text.includes(mode('hang-send'))) { setInterval(() => {}, 1000); return; }
    const from = value('--name') || value('--from') || 'operator';
    const delivered = args.slice(0, separator).filter(arg => arg.startsWith('@')).map(arg => arg.slice(1));
    const event = {
      id: (events().at(-1)?.id || 0) + 1, type: 'message', instance: from, ts: new Date().toISOString(),
      data: { from, sender_kind: value('--name') ? 'instance' : 'external', scope: 'mentions',
        text, thread: value('--thread'), intent: value('--intent'), delivered_to: delivered },
    };
    appendFileSync(file, JSON.stringify(event) + '\n');
    json({ ok: true, event_id: event.id, delivered_to: delivered });
  } else if (command === 'start') {
    json({ ok: true });
  } else {
    process.stderr.write(`Unexpected HCOM command in summary fixture: ${command}\n`);
    process.exitCode = 2;
  }
}

async function freePort() {
  const handle = createServer();
  handle.listen(0, '127.0.0.1');
  await once(handle, 'listening');
  const port = handle.address().port;
  await new Promise((resolve, reject) => handle.close(err => err ? reject(err) : resolve()));
  return port;
}

async function startBridge(root, env) {
  const child = spawn(process.execPath, ['bridge/live-starling-server.mjs'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let errorLog = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { errorLog += chunk; });
  const lines = createInterface({ input: child.stdout });
  const startupTimer = setTimeout(() => child.kill('SIGTERM'), 5000);
  try {
    for await (const line of lines) if (line.includes('"listening":')) return child;
  } finally {
    clearTimeout(startupTimer);
    lines.close();
    child.stdout.resume();
  }
  throw new Error(`Fixture bridge failed to start: ${errorLog}`);
}

async function stopBridge(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  await exited;
}

// A swarm of three: moth and rook have stopped, tern (the lead) is listening unless `allStopped`.
// Its board is the shape the brief names: 10 cards, 2 verified, 6 delivered unverified, 2 never started.
async function fixture(t, swarm, { allStopped = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'starling-end-summary-'));
  const state = { bridge: null };
  t.after(async () => { await stopBridge(state.bridge); rmSync(root, { recursive: true, force: true }); });
  for (const file of ['starling', 'adapter', 'bridge', 'ui', 'git']) cpSync(join(source, file), join(root, file), { recursive: true });
  const runtime = join(root, 'runtime');
  const hcomDir = join(runtime, 'hcom-state');
  const eventsFile = join(hcomDir, 'fixture-events.jsonl');
  const directory = join(root, swarm);
  mkdirSync(directory);
  mkdirSync(hcomDir, { recursive: true });
  mkdirSync(join(runtime, 'bin'), { recursive: true });
  writeFileSync(join(runtime, 'bin/hcom'), `#!/usr/bin/env node\n(${hcomFixture})();\n`, { mode: 0o755 });
  writeFileSync(join(runtime, 'swarms.json'), JSON.stringify({ swarms: { [swarm]: {
    id: swarm, directory, roomFile: join(directory, 'PROJECT_ROOM.md'), label: 'Summary fixture',
    goal: 'Validate the research board', handles: ['moth', 'rook', 'tern'], lead: { handle: 'tern', provider: 'Codex' },
  } } }));
  writeFileSync(join(directory, 'PROJECT_ROOM.md'), [
    '# Summary fixture', '## Goal', 'Validate the research board', '## Work',
    '| Task | Owner | State | Artifact |', '|---|---|---|---|',
    '| Parser slice | @moth | Verified #1 | parser.mjs |',
    '| Receipt slice | @rook | Verified #2 | receipts.mjs |',
    '| Budget slice | @moth | Blocked | budget.mjs |',
    '| Rules slice | @moth | Blocked | rules.mjs |',
    '| Network slice | @rook | Blocked | network.mjs |',
    '| Market slice | @rook | Blocked | market.mjs |',
    '| Catalog slice | @tern | Review | catalog.mjs |',
    '| Export slice | @tern | Review | export.mjs |',
    '| Queued report | @tern | To do | report.mjs |',
    '| Queued index | @tern | To do | index.mjs |',
  ].join('\n'));
  const roster = ['moth', 'rook', 'tern'].map((name, index) => ({
    name: `${swarm}-${name}`, base_name: name, directory, tag: swarm, tool: index === 0 ? 'claude' : 'codex',
    created_at: 100 + index, status: 'listening', session_id: `session-${name}`, status_age_seconds: 0,
  }));
  writeFileSync(join(hcomDir, 'fixture-roster.json'), JSON.stringify(roster));
  const journal = [
    { id: 1, type: 'message', instance: 'rook', data: { from: 'rook', intent: 'inform', text: 'VERDICT: ACCEPT. The parser slice handles empty input; node --test parser: 12/12 passed.', delivered_to: ['moth'] } },
    { id: 2, type: 'message', instance: 'moth', data: { from: 'moth', intent: 'inform', text: 'Independent receipt validation', delivered_to: ['rook'] } },
    ...roster.map((member, i) => ({ id: i + 3, type: 'life', instance: member.base_name,
      data: { action: 'stopped', snapshot: { created_at: i === 2 && !allStopped ? 99 : member.created_at, session_id: member.session_id } } })),
  ].map(event => ({ ...event, ts: `2026-12-01T00:00:0${event.id}Z` }));
  const journalText = journal.map(event => JSON.stringify(event)).join('\n') + '\n';
  writeFileSync(eventsFile, journalText);
  writeFileSync(join(runtime, 'journal-stream.jsonl'), journalText);

  // A real repository, so a cited commit resolves.
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' } }).trim();
  git('init', '-q', '-b', 'main');
  writeFileSync(join(root, 'parser.mjs'), 'export const parse = () => [];\n');
  git('add', 'parser.mjs');
  git('commit', '-q', '-m', 'item 1: parser slice');
  const sha = git('rev-parse', 'HEAD');

  const port = String(await freePort());
  const env = { PATH: process.env.PATH, STARLING_PORT: port, STARLING_SWARM_ENDS_FILE: join(runtime, 'swarm-ends.json'), STARLING_SUMMARY_ASK_MS: '1500' };
  const cli = (...args) => exec(process.execPath, ['starling', ...args], { cwd: root, env, timeout: 15000 });
  return {
    root, runtime, hcomDir, eventsFile, env, sha, state, swarm,
    cli,
    run: async (...args) => JSON.parse((await cli(...args)).stdout),
    fails: async (...args) => { try { await cli(...args); } catch (err) { return String(err.stderr); } throw new Error(`expected ./starling ${args.join(' ')} to fail`); },
    snapshot: async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/snapshot?swarm=${swarm}&refresh=1`, { signal: AbortSignal.timeout(5000) });
      assert.equal(res.status, 200);
      return res.json();
    },
    ends: () => JSON.parse(readFileSync(join(runtime, 'swarm-ends.json'), 'utf8')),
    sent: () => readFileSync(eventsFile, 'utf8').trim().split('\n').map(JSON.parse).filter(ev => ev.type === 'message' && ev.id > 5),
    start: async () => { state.bridge = await startBridge(root, env); },
    stop: async () => { await stopBridge(state.bridge); state.bridge = null; },
  };
}

const goodParts = [
  '--conclusion', 'The parser slice works and is the only part with an accepted verdict besides the receipts.',
  '--means', 'The research board is not validated yet; two of its ten slices can be relied on.',
  '--why', 'An independent bird accepted the parser after its tests passed, and the commit is on main.',
  '--next', 'Get verdicts on the six delivered slices.', '--next', 'Decide whether the two queued reports are still wanted.',
];

test('ending a swarm writes the board summary at once, asks the lead, and a bird\'s checked summary replaces it', { timeout: 60000 }, async t => {
  const fx = await fixture(t, 'fixture-sum');
  await fx.start();
  const before = await fx.snapshot();
  assert.equal(before.stage.lifecycle.state, 'live');
  assert.equal(before.stage.endSummary, undefined, 'a live swarm has no end summary');

  // --- Ending: Starling's own summary is there at once, and the lead is asked for a better one.
  const receipt = await fx.run('end', '--swarm', fx.swarm, '--reason', 'Research session ended');
  assert.equal(receipt.ended, true);
  const own = receipt.endSummary;
  assert.equal(own.source, 'board');
  assert.equal(own.status, 'board');
  assert.match(own.statusLabel, /From the board · no bird wrote this/);
  // The 20%-verified case reads as such: nothing is rounded up or left out.
  assert.match(own.parts.conclusion, /^2 of 10 cards were verified .*; 6 closed unverified, 2 never started\.$/);
  assert.match(own.parts.means, /does not show it met: 8 of 10 cards have no accepted verdict/);
  assert.match(own.notVerified, /^Not verified, 8 of 10 cards: .*\(closed unverified\); .*\(never started\)\.$/);
  assert.deepEqual(own.facts.cards, { total: 10, verified: 2, unverified: 6, notStarted: 2, cancelled: 0, pct: 20 });
  assert.equal(own.request.to, 'tern');
  assert.ok(own.request.eventId > 5);
  assert.match(own.note, /^@tern was asked to write it \(#\d+\)/);
  const asked = fx.sent().find(ev => ev.id === own.request.eventId);
  assert.deepEqual(asked.data.delivered_to, ['tern']);
  assert.equal(asked.data.intent, 'request');
  assert.match(asked.data.text, /^End summary wanted: swarm "fixture-sum" has ended\./);
  assert.match(asked.data.text, /2 of 10 cards verified \(20%\), 6 closed unverified, 2 never started/);

  // It is on the ended board, in `status`, and on the end record.
  const ended = await fx.snapshot();
  assert.equal(ended.stage.lifecycle.state, 'ended');
  assert.deepEqual(ended.stage.endSummary.parts, own.parts);
  const human = (await fx.cli('status', '--swarm', fx.swarm)).stdout;
  assert.match(human, /End summary \(From the board · no bird wrote this\)\n {2}Conclusion: {4}2 of 10 cards were verified/);
  assert.match(human, /\n {2}What it means: Goal: "Validate the research board"\./);
  assert.match(human, /\n {2}Why it holds: {2}.*Not verified, 8 of 10 cards/);
  assert.match(human, /\n {2}Do next: {7}1\. Get an independent verdict on /);
  assert.deepEqual(fx.ends().swarms[fx.swarm].endSummary.parts, own.parts);
  // The asking message did not reopen the swarm or change its frozen board.
  assert.deepEqual(ended.stage.summary, (await fx.snapshot()).stage.summary);
  assert.equal((await fx.run('end', '--swarm', fx.swarm)).alreadyEnded, true);

  // --- A bird writes it. A citation that does not say what is claimed makes it Unverified...
  const bad = await fx.run('summary', '--swarm', fx.swarm, '--as', 'tern', '--json', ...goodParts,
    '--evidence', 'verdict:#2', '--evidence', `commit:${fx.sha.slice(0, 10)}`);
  assert.equal(bad.endSummary.status, 'unverified');
  assert.deepEqual(bad.endSummary.evidence.map(e => [e.kind, e.ok]), [['verdict', false], ['commit', true]]);
  assert.match(bad.endSummary.evidence[0].reason, /#2 is not a verdict/);
  assert.equal((await fx.snapshot()).stage.endSummary.statusLabel, 'Unverified');
  // ...as does a count the board contradicts, even with good evidence.
  const rosy = await fx.run('summary', '--swarm', fx.swarm, '--as', 'tern', '--json', ...goodParts.slice(2),
    '--conclusion', 'All 10 cards are done and the board is validated.', '--evidence', 'verdict:#1');
  assert.equal(rosy.endSummary.status, 'unverified');
  assert.deepEqual(rosy.endSummary.flags[0], { claim: 'All 10 cards are done', board: '2 of 10 verified' });
  assert.match(rosy.endSummary.notVerified, /^Not verified, 8 of 10 cards/, 'what was not verified stays, whatever the author wrote');

  // COUNTERFACTUAL: the same four parts with citations that resolve.
  const good = await fx.run('summary', '--swarm', fx.swarm, '--as', 'tern', '--json', ...goodParts,
    '--evidence', 'verdict:#1', '--evidence', 'test:#1', '--evidence', `commit:${fx.sha.slice(0, 10)}`);
  assert.equal(good.endSummary.status, 'cited');
  assert.equal(good.endSummary.statusLabel, 'Citations check out');
  assert.equal(good.endSummary.author, 'tern');
  assert.deepEqual(good.endSummary.evidence.map(e => e.ok), [true, true, true]);
  assert.match(good.endSummary.evidence[0].text, /^@rook accepted/);
  assert.equal(good.endSummary.evidence[1].text, '@rook reported a test run');
  assert.match(good.endSummary.evidence[2].text, /item 1: parser slice · on main$/);
  assert.equal(good.endSummary.request.to, 'tern', 'the request it answers is kept');
  assert.equal((await fx.snapshot()).stage.endSummary.statusLabel, 'Citations check out');

  // A bird that is not of this swarm does not write its summary; a part too long is refused.
  assert.match(await fx.fails('summary', '--swarm', fx.swarm, '--as', 'hobo', ...goodParts), /@hobo is not a bird of swarm "fixture-sum"/);
  assert.match(await fx.fails('summary', '--swarm', fx.swarm, '--as', 'tern', ...goodParts.slice(0, 4), '--why', 'One. Two. Three.', '--next', 'x'), /"Why it holds" must be one or two sentences/);
  assert.match(await fx.fails('summary', '--swarm', fx.swarm, '--as', 'tern', ...goodParts, '--evidence', 'event 1'), /must be verdict:#<event>/);
  assert.equal((await fx.snapshot()).stage.endSummary.statusLabel, 'Citations check out', 'a refused submission changes nothing');

  // --- The outside check: refused for the author and for a bird that worked on the goal.
  assert.match(await fx.fails('summary', '--swarm', fx.swarm, '--as', 'tern', '--verdict', 'accept'), /@tern wrote this summary and cannot check it/);
  assert.match(await fx.fails('summary', '--swarm', fx.swarm, '--as', 'moth', '--verdict', 'accept'), /@moth worked on this goal and cannot check its summary/);
  // COUNTERFACTUAL: a bird outside the goal.
  const checked = await fx.run('summary', '--swarm', fx.swarm, '--as', 'hobo', '--verdict', 'accept', '--json', '--', 'I opened #1 and the commit.');
  assert.equal(checked.endSummary.status, 'checked');
  assert.equal(checked.endSummary.statusLabel, 'Checked by @hobo');
  assert.equal(checked.endSummary.check.reason, 'I opened #1 and the commit.');
  const told = fx.sent().at(-1);
  assert.match(told.data.text, /^End summary check by @hobo: accept\. I opened #1 and the commit\./);
  assert.equal(checked.endSummary.check.eventId, told.id);

  // --- It survives a bridge restart, and a reopen keeps it with the archived end.
  await fx.stop();
  const offline = await fx.run('status', '--swarm', fx.swarm, '--json');
  assert.equal(offline.endSummary.statusLabel, 'Checked by @hobo');
  await fx.start();
  assert.deepEqual((await fx.snapshot()).stage.endSummary, checked.endSummary);
  const reopened = await fx.run('end', '--swarm', fx.swarm, '--undo', '--reason', 'more work');
  assert.equal(reopened.reopened, true);
  const data = fx.ends();
  assert.equal(data.swarms[fx.swarm], undefined);
  assert.equal(data.history.at(-1).endSummary.statusLabel, 'Checked by @hobo');
  const live = await fx.snapshot();
  assert.equal(live.stage.lifecycle.state, 'live');
  assert.equal(live.stage.endSummary, undefined, 'a reopened swarm shows no end summary');
  assert.match(await fx.fails('summary', '--swarm', fx.swarm), /has not ended\. Its summary is written when it ends/);
});

test('a swarm whose birds have all stopped gets the board summary, labelled, and nobody is asked', { timeout: 30000 }, async t => {
  const fx = await fixture(t, 'fixture-gone', { allStopped: true });
  await fx.start();
  const snap = await fx.snapshot();
  assert.equal(snap.stage.lifecycle.state, 'ended');
  assert.equal(snap.stage.lifecycle.source, 'auto');
  const s = snap.stage.endSummary;
  assert.equal(s.source, 'board');
  assert.match(s.statusLabel, /no bird wrote this/);
  assert.match(s.note, /^No bird was running when the swarm ended; Starling wrote this from the board\.$/);
  assert.match(s.parts.conclusion, /^2 of 10 cards were verified/);
  assert.match(s.notVerified, /^Not verified, 8 of 10 cards/);
  assert.deepEqual(fx.sent(), [], 'no request was journaled');
  // Reading it from the CLI gives the same four parts and stores them on the record.
  const shown = await fx.run('summary', '--swarm', fx.swarm, '--json');
  assert.deepEqual(shown.endSummary.parts, s.parts);
  assert.deepEqual(fx.ends().swarms[fx.swarm].endSummary.parts, s.parts);
});

test('a failed or hanging request never blocks the end: the swarm ends with the board summary, which says so', { timeout: 45000 }, async t => {
  const fx = await fixture(t, 'fixture-fail');
  writeFileSync(join(fx.hcomDir, 'fail-send'), 'End summary wanted');
  await fx.start();
  const receipt = await fx.run('end', '--swarm', fx.swarm, '--reason', 'done');
  assert.equal(receipt.ended, true);
  assert.equal(receipt.endSummary.source, 'board');
  assert.equal(receipt.endSummary.request, null);
  assert.match(receipt.endSummary.note, /^@tern could not be asked \(.+\); Starling wrote this from the board\.$/);
  assert.match(receipt.endSummary.parts.conclusion, /^2 of 10 cards were verified/);
  assert.equal((await fx.snapshot()).stage.lifecycle.state, 'ended');
  assert.ok(!fx.sent().some(ev => /End summary wanted/.test(ev.data.text)));

  // A transport that never answers: the end returns inside its deadline (1.5 s here) all the same.
  await fx.run('end', '--swarm', fx.swarm, '--undo');
  rmSync(join(fx.hcomDir, 'fail-send'));
  writeFileSync(join(fx.hcomDir, 'hang-send'), 'End summary wanted');
  const started = Date.now();
  const hung = await fx.run('end', '--swarm', fx.swarm, '--reason', 'done again');
  assert.equal(hung.ended, true);
  assert.equal(hung.endSummary.source, 'board');
  assert.match(hung.endSummary.note, /^@tern could not be asked/);
  assert.ok(Date.now() - started < 12000, `end took ${Date.now() - started} ms`);

  // COUNTERFACTUAL: with a working transport the same end asks the lead.
  await fx.run('end', '--swarm', fx.swarm, '--undo');
  rmSync(join(fx.hcomDir, 'hang-send'));
  const asked = await fx.run('end', '--swarm', fx.swarm, '--reason', 'third time');
  assert.equal(asked.endSummary.request.to, 'tern');
});
