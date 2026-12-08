// R6 end to end: the real CLI and bridge in a temporary checkout, with a transport double for hcom.
// Each rule is followed by its COUNTERFACTUAL.
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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
  const { appendFileSync, existsSync, mkdirSync, readFileSync, rmdirSync } = require('node:fs');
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
    // Hangs far past any deadline under test, then goes away by itself: no double is left behind.
    if (mode('hang-send') && text.includes(mode('hang-send'))) { setTimeout(() => process.exit(0), 120000); return; }
    const from = value('--name') || value('--from') || 'operator';
    const delivered = args.slice(0, separator).filter(arg => arg.startsWith('@')).map(arg => arg.slice(1));
    // Two sends at once (the author and the judge are asked together) must not share an id.
    const lock = file + '.lock';
    for (;;) { try { mkdirSync(lock); break; } catch { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); } }
    let event;
    try {
      event = {
        id: (events().at(-1)?.id || 0) + 1, type: 'message', instance: from, ts: new Date().toISOString(),
        data: { from, sender_kind: value('--name') ? 'instance' : 'external', scope: 'mentions',
          text, thread: value('--thread'), intent: value('--intent'), delivered_to: delivered },
      };
      appendFileSync(file, JSON.stringify(event) + '\n');
    } finally { rmdirSync(lock); }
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
  const startupTimer = setTimeout(() => child.kill('SIGTERM'), 30000);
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
// `branch`: a bird whose branch bird/<name> has a commit that is not on main. `orphan`: a slice whose
// row names no owner. `elsewhere`: birds running in another swarm (Starling knows them; they are not
// members of this one). `outsideWork`: the parser card has a thread (its Work row names it), and birds
// of the other swarm wrote in the goal's window: [{ from, to, thread, text }] become events 6, 7, ... of the journal.
// `goal`: the swarm's goal, for one that names a file.
async function fixture(t, swarm, { allStopped = false, alive = ['tern'], outside = [], elsewhere = [], branch = '', orphan = '', outsideWork = null, goal = 'Validate the research board', askMs = 20000, cliMs = 120000 } = {}) {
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
    goal, handles: ['moth', 'rook', 'tern', ...outside], lead: { handle: 'tern', provider: 'Codex' },
  } } }));
  writeFileSync(join(directory, 'PROJECT_ROOM.md'), [
    '# Summary fixture', '## Goal', goal, '## Work',
    '| Task | Owner | State | Artifact |', '|---|---|---|---|',
    `| Parser slice | @moth | Verified #1${outsideWork ? ' #parser' : ''} | parser.mjs |`,
    '| Receipt slice | @rook | Verified #2 | receipts.mjs |',
    '| Budget slice | @moth | Blocked | budget.mjs |',
    '| Rules slice | @moth | Blocked | rules.mjs |',
    '| Network slice | @rook | Blocked | network.mjs |',
    '| Market slice | @rook | Blocked | market.mjs |',
    '| Catalog slice | @tern | Review | catalog.mjs |',
    '| Export slice | @tern | Review | export.mjs |',
    '| Queued report | @tern | To do | report.mjs |',
    '| Queued index | @tern | To do | index.mjs |',
  ].map(row => (orphan && row.startsWith(`| ${orphan} |`) ? row.replace(/\| @\w+ \|/, '|  |') : row)).join('\n'));
  const member = (name, index) => ({
    name: `${swarm}-${name}`, base_name: name, directory, tag: swarm, tool: index === 0 ? 'claude' : 'codex',
    created_at: 100 + index, status: 'listening', session_id: `session-${name}`, status_age_seconds: 0,
  });
  const roster = ['moth', 'rook', 'tern'].map(member);
  // `outside`: birds of the swarm that own no card and have no stop event, so they are running.
  mkdirSync(join(root, 'elsewhere'));
  const stranger = (name, i) => ({ ...member(name, 20 + i), name: `elsewhere-${name}`, directory: join(root, 'elsewhere'), tag: 'elsewhere' });
  writeFileSync(join(hcomDir, 'fixture-roster.json'), JSON.stringify([...roster, ...outside.map((name, i) => member(name, 3 + i)), ...elsewhere.map(stranger)]));
  const journal = [
    { id: 1, type: 'message', instance: 'rook', data: { from: 'rook', intent: 'inform', text: 'VERDICT: ACCEPT. The parser slice handles empty input; node --test parser: 12/12 passed.', delivered_to: ['moth'] } },
    { id: 2, type: 'message', instance: 'moth', data: { from: 'moth', intent: 'inform', text: 'Independent receipt validation', delivered_to: ['rook'] } },
    ...roster.map((member, i) => ({ id: i + 3, type: 'life', instance: member.base_name,
      // A stop event of an older session (created_at 99) leaves the bird running.
      data: { action: 'stopped', snapshot: { created_at: !allStopped && alive.includes(member.base_name) ? 99 : member.created_at, session_id: member.session_id } } })),
    ...(outsideWork || []).map((work, i) => ({ id: 6 + i, type: 'message', instance: work.from, data: { from: work.from, intent: 'inform', thread: work.thread, text: work.text, delivered_to: work.to || ['tern'] } })),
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
  if (branch) {
    git('checkout', '-q', '-b', `bird/${branch}`);
    writeFileSync(join(root, 'side.mjs'), 'export const side = 1;\n');
    git('add', 'side.mjs');
    git('commit', '-q', '-m', `item 9: ${branch}'s unmerged work`);
    git('checkout', '-q', 'main');
  }

  const port = String(await freePort());
  const env = { PATH: process.env.PATH, STARLING_PORT: port, STARLING_SWARM_ENDS_FILE: join(runtime, 'swarm-ends.json'), STARLING_SUMMARY_ASK_MS: String(askMs), STARLING_SUMMARY_GIT_MS: '20000' };
  const cli = (...args) => exec(process.execPath, ['starling', ...args], { cwd: root, env, timeout: cliMs });
  return {
    root, runtime, hcomDir, eventsFile, env, sha, state, swarm, directory,
    // A text that is stored or sent names the CLI so that it runs from any folder (bridge/runnable.mjs). This
    // fixture has no `starling` on its PATH, so that is the file itself.
    name: join(realpathSync(root), 'starling'),
    cli,
    run: async (...args) => JSON.parse((await cli(...args)).stdout),
    fails: async (...args) => { try { await cli(...args); } catch (err) { return String(err.stderr); } throw new Error(`expected ./starling ${args.join(' ')} to fail`); },
    snapshot: async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/snapshot?swarm=${swarm}&refresh=1`, { signal: AbortSignal.timeout(30000) });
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

test('ending a swarm writes the board summary at once, asks the lead, and a bird\'s checked summary replaces it', { timeout: 300000 }, async t => {
  const fx = await fixture(t, 'fixture-sum', { elsewhere: ['hobo'] });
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
  // R11: the badge says who is writing the real one.
  assert.equal(own.statusLabel, 'From the board · @tern was asked to write it');
  // The 20%-verified case reads as such: nothing is rounded up or left out. The goal is short
  // enough to restate whole; a longer one is never quoted cut off (bridge/end-summary.test.mjs).
  // R11, the answer first: line one says the state of the goal, never a count of cards.
  assert.equal(own.parts.conclusion, 'Not finished, and only partly verified: "Validate the research board".');
  assert.equal(own.parts.means, 'Do not rely on it yet: 6 cards delivered without a verdict, 2 cards never started.');
  assert.equal(own.parts.why, '2 were signed off without a judge; 8 cards have no verdict.');
  assert.deepEqual(own.parts.next, ['Decide whether the 6 unjudged cards matter for your use; recommended: get a verdict before you rely on them.',
    'Decide whether the 2 cards that never started are still wanted; recommended: drop them unless the goal needs them.']);
  // The goal names no file and the journal holds no candidate: no file is put on the card.
  assert.equal(own.deliverable, null);
  assert.match(own.notVerified, /^Not verified, 8 of 10 cards: .*\(closed unverified\); .*\(never started\)\.$/);
  // R11: whole sentences a person can read in one look: no line over 140 characters, none cut
  // off, nothing counted as left out, and no card id or hash in the conclusion.
  for (const line of [own.parts.conclusion, own.parts.means, own.parts.why, ...own.parts.next, own.notVerified]) {
    assert.ok(line.length <= 140 || line === own.notVerified, `${line.length} characters: ${line}`);
    assert.doesNotMatch(line, /…|\.\.\.|\band \d+ more\b/, line);
    assert.match(line, /[.!?]$/, line);
  }
  assert.doesNotMatch(own.parts.conclusion, /work-[a-z0-9]{6,}|\b[0-9a-f]{7,40}\b|#\d+/);
  assert.deepEqual(own.facts.cards, { total: 10, verified: 2, unverified: 6, notStarted: 2, cancelled: 0, pct: 20 });
  assert.equal(own.request.to, 'tern');
  assert.equal(own.request.via, 'hcom');
  assert.equal(receipt.endSummaryRequest, undefined, 'the rider ended it, so the request went to the lead by message, not into this output');
  assert.ok(own.request.eventId > 5);
  assert.match(own.note, /^@tern was asked to write it \(#\d+\); until then this is Starling's own, from the board\.$/);
  // No bird outside the goal is running here, so nobody is asked to check (the test below has one).
  assert.equal(own.checkRequest, null);
  assert.ok(!fx.sent().some(ev => /End summary check wanted/.test(ev.data.text)));
  const asked = fx.sent().find(ev => ev.id === own.request.eventId);
  assert.deepEqual(asked.data.delivered_to, ['tern']);
  assert.equal(asked.data.intent, 'request');
  assert.match(asked.data.text, /^End summary wanted: swarm "fixture-sum" has ended\./);
  assert.match(asked.data.text, /2 of 10 cards verified \(20%\), 6 closed unverified, 2 never started/);
  // R11: the request gives the structure (answer first, so what, support, decisions), a good answer and a bad one.
  for (const rule of [/--conclusion {2}The answer to the goal, in the rider's words: what was delivered, its state, where it is\. Never a count of cards\./, /--means {7}So what: /, /--why {9}The support, at most three findings/, /--next {8}Decisions for the rider/, /\nGood:\n/, /\nBad \(a tally of cards, a cut-off quote of the goal, an inventory of evidence, a chore named after a card\):\n/]) assert.match(asked.data.text, rule);
  // The goal is given whole, for the bird to work from; the verified card's file is named.
  assert.match(asked.data.text, /Board facts for the goal "Validate the research board":/);
  assert.match(asked.data.text, /Parser slice \[card:[^\]]+\] #1 · parser\.mjs/);

  // It is on the ended board, in `status`, and on the end record.
  const ended = await fx.snapshot();
  assert.equal(ended.stage.lifecycle.state, 'ended');
  assert.deepEqual(ended.stage.endSummary.parts, own.parts);
  const human = (await fx.cli('status', '--swarm', fx.swarm)).stdout;
  assert.match(human, /End summary \(From the board · @tern was asked to write it\)\n {2}Conclusion: {4}Not finished, and only partly verified: "Validate the research board"\./);
  assert.match(human, /\n {2}What it means: Do not rely on it yet: 6 cards delivered without a verdict, 2 cards never started\./);
  assert.match(human, /\n {2}Why it holds: {2}2 were signed off without a judge; 8 cards have no verdict\.\n/);
  assert.match(human, /\n {2}Do next: {7}1\. Decide whether the 6 unjudged cards matter for your use; /);
  // Starling's own list of what is open is a line of its own, after the evidence.
  assert.match(human, /\n {2}Not verified, 8 of 10 cards: /);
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
  // R11: as line one, a count of cards is refused outright and replaces nothing.
  assert.match(await fx.fails('summary', '--swarm', fx.swarm, '--as', 'tern', ...goodParts.slice(2), '--conclusion', 'All 10 cards are done and the board is validated.', '--evidence', 'verdict:#1'),
    /"Conclusion" is a count of cards \("All 10 cards"\)\. Line one answers the goal/);
  assert.equal(fx.ends().swarms[fx.swarm].endSummary.statusLabel, 'Unverified', 'the summary before it stays');
  const rosy = await fx.run('summary', '--swarm', fx.swarm, '--as', 'tern', '--json', ...goodParts.slice(0, 2), ...goodParts.slice(4),
    '--means', 'All 10 cards are done and the board is validated.', '--evidence', 'verdict:#1');
  assert.equal(rosy.endSummary.status, 'unverified');
  assert.deepEqual(rosy.endSummary.flags[0], { claim: 'All 10 cards are done', board: '2 of 10 verified' });
  assert.match(rosy.endSummary.notVerified, /^Not verified, 8 of 10 cards/, 'what was not verified stays, whatever the author wrote');

  // COUNTERFACTUAL: the same four parts with citations that resolve.
  const good = await fx.run('summary', '--swarm', fx.swarm, '--as', 'tern', '--json', ...goodParts,
    '--evidence', 'verdict:#1', '--evidence', 'test:#1', '--evidence', `commit:${fx.sha.slice(0, 10)}`);
  assert.equal(good.endSummary.status, 'cited', JSON.stringify([good.endSummary.evidence.filter(e => !e.ok), good.endSummary.flags]));
  assert.equal(good.endSummary.statusLabel, 'Citations check out');
  assert.equal(good.endSummary.author, 'tern');
  assert.deepEqual(good.endSummary.evidence.map(e => e.ok), [true, true, true]);
  assert.match(good.endSummary.evidence[0].text, /^@rook accepted/);
  assert.equal(good.endSummary.evidence[1].text, '@rook reported: "node --test parser: 12/12 passed."');
  assert.match(good.endSummary.evidence[2].text, /item 1: parser slice · on main$/);
  assert.equal(good.endSummary.request.to, 'tern', 'the request it answers is kept');
  assert.equal((await fx.snapshot()).stage.endSummary.statusLabel, 'Citations check out');

  // R11: a bird's text is held to the same reading: the refusal says which rule, and changes nothing.
  const unreadable = [
    [['--conclusion', 'Card work-1r5afzj1wucww is done and its commit 5257b35a9ff is on main.'], /"Conclusion" names a card id, a hash or an event number \("work-1r5afzj1wucww"\)/],
    [['--means', 'The parser, the receipts and 7 more are usable.'], /"What it means" counts what it leaves out \("and 7 more"\)/],
    [['--why', 'An independent bird accepted the parser after its tests passed, and the commit is on main, and then...'], /"Why it holds" is cut off with an ellipsis/],
  ];
  for (const [part, refusal] of unreadable) {
    const args = goodParts.map((value, i) => (goodParts[i - 1] === part[0] ? part[1] : value));
    assert.match(await fx.fails('summary', '--swarm', fx.swarm, '--as', 'tern', ...args, '--evidence', 'verdict:#1'), refusal);
  }
  // A refusal for length lists the sentences it counted, so the author sees what to cut.
  assert.match(await fx.fails('summary', '--swarm', fx.swarm, '--as', 'tern', ...goodParts.slice(0, 4), '--why', 'One. Two. Three.', '--next', 'x'), /it has 3 sentences and \d+ characters: "One\.", "Two\.", "Three\."/);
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

test('a swarm whose birds have all stopped gets the board summary, labelled, and nobody is asked', { timeout: 300000 }, async t => {
  const fx = await fixture(t, 'fixture-gone', { allStopped: true });
  await fx.start();
  const snap = await fx.snapshot();
  assert.equal(snap.stage.lifecycle.state, 'ended');
  assert.equal(snap.stage.lifecycle.source, 'auto');
  const s = snap.stage.endSummary;
  assert.equal(s.source, 'board');
  assert.equal(s.statusLabel, 'From the board · no bird wrote this');
  // R11: a swarm ended by the bridge has nobody to ask. The note says so, and how a bird still writes it.
  assert.equal(s.note, 'Every bird had stopped when this swarm ended, so nobody was asked to write it. A bird of the swarm still can: ' + fx.name + ' summary --swarm fixture-gone --template');
  assert.equal(s.request ?? null, null);
  assert.equal(s.parts.conclusion, 'Not finished, and only partly verified: "Validate the research board".');
  assert.match(s.notVerified, /^Not verified, 8 of 10 cards/);
  assert.deepEqual(fx.sent(), [], 'no request was journaled');
  // Reading it from the CLI gives the same four parts and stores them on the record.
  const shown = await fx.run('summary', '--swarm', fx.swarm, '--json');
  assert.deepEqual(shown.endSummary.parts, s.parts);
  assert.deepEqual(fx.ends().swarms[fx.swarm].endSummary.parts, s.parts);
  // The command the note names prints the request with the four questions, for a bird that comes back.
  const template = (await fx.cli('summary', '--swarm', fx.swarm, '--template', '--as', 'moth')).stdout;
  assert.match(template, /^End summary wanted: swarm "fixture-gone" has ended\./);
  assert.match(template, /--conclusion {2}The answer to the goal, in the rider's words/);
  assert.match(template, /\.\/starling summary --swarm fixture-gone --as moth \\\n/);
  // ...and that bird's summary replaces Starling's on the board the bridge serves.
  const written = await fx.run('summary', '--swarm', fx.swarm, '--as', 'moth', '--json', ...goodParts, '--evidence', 'verdict:#1');
  assert.equal(written.endSummary.source, 'bird');
  assert.equal(written.endSummary.author, 'moth');
  assert.equal((await fx.snapshot()).stage.endSummary.author, 'moth');
});

test('R11: who is asked to write it: the lead that ends its own swarm, in that command\'s output; else a listening bird with verified work', { timeout: 600000 }, async t => {
  // --- The lead ends its own swarm. This is how an Antigravity lead is asked: `end` never wakes an
  // Antigravity conversation, but the lead that typed the command reads its output.
  const fx = await fixture(t, 'fixture-own');
  await fx.start();
  const wanted = () => fx.sent().filter(ev => /^End summary wanted/.test(ev.data.text));
  const own = await fx.cli('end', '--swarm', fx.swarm, '--as', 'tern', '--reason', 'done');
  const receipt = JSON.parse(own.stdout);
  assert.equal(receipt.ended, true);
  assert.deepEqual({ ...receipt.endSummary.request, at: null }, { to: 'tern', via: 'output', eventId: null, at: null });
  assert.equal(receipt.endSummary.statusLabel, 'From the board · @tern was asked to write it');
  assert.equal(receipt.endSummary.note, "@tern ended the swarm and was asked in that command's output to write it; until then this is Starling's own, from the board.");
  assert.match(receipt.endSummaryRequest, /^End summary wanted: swarm "fixture-own" has ended\./);
  assert.match(receipt.endSummaryRequest, /\.\/starling summary --swarm fixture-own --as tern \\\n/);
  // A person at a terminal sees the same request under the summary.
  assert.match(own.stderr, /\nEnd summary wanted: swarm "fixture-own" has ended\./);
  assert.equal(wanted().length, 0, 'no message was sent to a bird that is already reading the output');
  assert.equal((await fx.snapshot()).stage.endSummary.statusLabel, 'From the board · @tern was asked to write it');
  // The lead answers; the board shows its summary, and which request it answers.
  const good = await fx.run('summary', '--swarm', fx.swarm, '--as', 'tern', '--json', ...goodParts, '--evidence', 'verdict:#1');
  assert.equal(good.endSummary.statusLabel, 'Citations check out');
  assert.equal(good.endSummary.request.via, 'output');

  // COUNTERFACTUAL: the same swarm ended by somebody else asks the lead by message.
  await fx.run('end', '--swarm', fx.swarm, '--undo');
  const other = await fx.run('end', '--swarm', fx.swarm, '--reason', 'the rider ends it');
  assert.equal(other.endSummary.request.via, 'hcom');
  assert.equal(other.endSummaryRequest, undefined);
  assert.equal(wanted().length, 1);
  assert.deepEqual(wanted()[0].data.delivered_to, ['tern']);

  // --- The lead is not listening (parked, or an Antigravity conversation somebody else ended):
  // the listening bird with the most verified cards is asked. moth and rook each have one; rook has stopped.
  const parked = await fixture(t, 'fixture-parked', { alive: ['moth'] });
  await parked.start();
  const byWorker = (await parked.run('end', '--swarm', parked.swarm, '--reason', 'lead is away')).endSummary;
  assert.equal(byWorker.request?.to, 'moth', byWorker.note);
  assert.equal(byWorker.request.via, 'hcom');
  assert.equal(byWorker.statusLabel, 'From the board · @moth was asked to write it');
  assert.deepEqual(parked.sent().filter(ev => /^End summary wanted/.test(ev.data.text)).map(ev => ev.data.delivered_to), [['moth']]);
  await parked.stop();

  // COUNTERFACTUAL: the only bird listening has no verified card, so it is not asked to speak for the goal.
  const idle = await fixture(t, 'fixture-idle', { alive: [], outside: ['wren'] });
  await idle.start();
  const nobody = (await idle.run('end', '--swarm', idle.swarm, '--reason', 'lead is away')).endSummary;
  assert.equal(nobody.request, null);
  assert.equal(nobody.statusLabel, 'From the board · no bird wrote this');
  assert.equal(nobody.note, 'No lead, integrator or bird with verified work was listening when this swarm ended, so nobody was asked to write it. A bird of the swarm still can: ' + idle.name + ' summary --swarm fixture-idle --template');
  assert.equal(idle.sent().filter(ev => /^End summary/.test(ev.data.text)).length, 0);
});

// The case of swarm `edit`: its end read "no verdict or merge for this goal" and every citation of
// its lead failed with "not in this swarm", because the work was done by birds of another swarm.
test('R11: a bird the swarm does not list is tied to the goal by writing on a thread of one of its cards (bridge/goal-ties.mjs)', { timeout: 600000 }, async t => {
  // hobo, kiwi and pipit run in another swarm. hobo and pipit wrote on the parser card's thread
  // (pipit did nothing else: no card, no branch); kiwi wrote on a thread of its own.
  const fx = await fixture(t, 'fixture-tie', { elsewhere: ['hobo', 'kiwi', 'pipit'], outsideWork: [
    // Between two birds of the other swarm, on a thread one of them opened: the router files these
    // messages in the other swarm's journal, so only the goal-tie rule places them in this goal.
    { from: 'elsewhere-hobo', to: ['elsewhere-pipit'], thread: 'parser', text: 'parser.mjs: node --test parser: 14/14 passed on a clean checkout.' },
    { from: 'elsewhere-kiwi', thread: 'elsewhere-chat', text: 'node --test other: 3/3 passed.' },
    { from: 'elsewhere-pipit', to: ['elsewhere-hobo'], thread: 'parser', text: 'I read parser.mjs against the brief; the empty-input case is handled.' },
  ] });
  // Both merged a branch into main; `at` is the merge's date.
  const merge = (bird, file, at) => {
    const git = (...args) => execFileSync('git', args, { cwd: fx.root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid', GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } }).trim();
    git('checkout', '-q', '-B', `bird/${bird}`, 'main');
    writeFileSync(join(fx.root, file), 'export const x = 1;\n');
    git('add', file);
    git('commit', '-q', '-m', `item 3: ${file}`);
    git('checkout', '-q', 'main');
    git('merge', '-q', '--no-ff', '-m', `merge bird/${bird}: 1 commit(s) from @${bird}`, `bird/${bird}`);
    return git('rev-parse', 'HEAD');
  };
  const hoboMerge = merge('hobo', 'hobo-1.mjs', '2026-12-02T00:00:00Z');
  merge('kiwi', 'kiwi-1.mjs', '2026-12-02T00:10:00Z');
  await fx.start();
  const receipt = await fx.run('end', '--swarm', fx.swarm, '--reason', 'done');

  // The end record holds the list, written once: who is tied, how, and on which threads. One spelling
  // per bird: the bridge, which writes the list first, knows a bird of another swarm by its hcom name
  // ("elsewhere-hobo"); `./starling end` reads the roster and stores the name its branch carries.
  const record = fx.ends().swarms[fx.swarm];
  assert.deepEqual(record.goalBirds, [
    { handle: 'hobo', tie: 'thread', threads: ['parser'] },
    { handle: 'moth', tie: 'member', threads: [] },
    { handle: 'pipit', tie: 'thread', threads: ['parser'] },
    { handle: 'rook', tie: 'member', threads: [] },
    { handle: 'tern', tie: 'member', threads: [] },
  ]);
  // hobo's merge is part of the goal. COUNTERFACTUAL in the same repository: kiwi's is not.
  assert.equal(receipt.endSummary.facts.merges, 1);
  assert.match(receipt.endSummary.parts.why, /1 merge into main/);
  assert.deepEqual(record.endFacts.merges.map(m => [m.bird, m.sha]), [['hobo', hoboMerge]]);
  // The bird asked to write it is told whose work it may cite.
  const asked = fx.sent().find(ev => /^End summary wanted/.test(ev.data.text));
  assert.match(asked.data.text, /\nNot in this swarm, but tied to the goal \(wrote on a thread of one of its cards\), so you may cite their verdicts, reports and commits: @hobo, @pipit\.\n/);

  // The lead cites hobo's report and hobo's merge: both resolve.
  const good = await fx.run('summary', '--swarm', fx.swarm, '--as', 'tern', '--json', ...goodParts,
    '--evidence', 'verdict:#1', '--evidence', 'test:#6', '--evidence', `commit:${hoboMerge.slice(0, 10)}`);
  assert.deepEqual(good.endSummary.evidence.map(e => [e.kind, e.ok]), [['verdict', true], ['test', true], ['commit', true]], JSON.stringify(good.endSummary.evidence));
  assert.equal(good.endSummary.evidence[1].text, '@hobo reported: "parser.mjs: node --test parser: 14/14 passed on a clean checkout."');
  assert.equal(good.endSummary.statusLabel, 'Citations check out');
  // A tied bird worked on the goal, so it is not its outside check. pipit has no card and no
  // branch: its message on the card's thread is all that ties it.
  assert.match(await fx.fails('summary', '--swarm', fx.swarm, '--as', 'pipit', '--verdict', 'accept'), /@pipit worked on this goal and cannot check its summary/);
  // COUNTERFACTUAL: kiwi wrote in the same hours, on no thread of this goal's cards. Its report is not this goal's.
  const stray = await fx.run('summary', '--swarm', fx.swarm, '--as', 'tern', '--json', ...goodParts, '--evidence', 'verdict:#1', '--evidence', 'test:#7');
  assert.equal(stray.endSummary.status, 'unverified');
  assert.equal(stray.endSummary.evidence[1].ok, false);
  assert.match(stray.endSummary.evidence[1].reason, /#7 is (?:not in this swarm's journal for this goal|from @kiwi, who is not in this swarm and wrote on none of its cards' threads)/);

  // A tied bird may write the summary; a bird tied by nothing may not.
  assert.match(await fx.fails('summary', '--swarm', fx.swarm, '--as', 'kiwi', ...goodParts), /@kiwi is not a bird of swarm "fixture-tie" and wrote on none of its cards' threads/);
  const byPipit = await fx.run('summary', '--swarm', fx.swarm, '--as', 'pipit', '--json', ...goodParts, '--evidence', 'verdict:#1');
  assert.equal(byPipit.endSummary.author, 'pipit');
  assert.equal(byPipit.endSummary.statusLabel, 'Citations check out');
  // COUNTERFACTUAL: kiwi, tied by nothing, is the outside check.
  assert.equal((await fx.run('summary', '--swarm', fx.swarm, '--as', 'kiwi', '--verdict', 'accept', '--json', '--', 'Opened #1.')).endSummary.statusLabel, 'Checked by @kiwi');
  assert.deepEqual(fx.ends().swarms[fx.swarm].goalBirds, record.goalBirds, 'the list is written once and kept');

  // --- A record frozen before the rule (the real `edit` record): no list, and facts that hold
  // only the member list. hobo merges again after the end; that merge is not this goal's.
  merge('hobo', 'hobo-2.mjs', new Date(Date.now() + 3600000).toISOString());
  const data = fx.ends();
  const old = data.swarms[fx.swarm];
  delete old.goalBirds;
  delete old.endFacts.tied;
  old.endFacts = { ...old.endFacts, members: ['moth', 'rook', 'tern'], merges: [] };
  old.endSummary = receipt.endSummary;
  writeFileSync(join(fx.runtime, 'swarm-ends.json'), JSON.stringify(data));
  assert.doesNotMatch((await fx.run('status', '--swarm', fx.swarm, '--json')).endSummary.parts.why, /merge/, 'as frozen, the old record shows no merge');
  // COUNTERFACTUAL: the bridge fills the list when it next resolves the swarm, under the names hcom shows.
  await fx.snapshot();
  assert.deepEqual(fx.ends().swarms[fx.swarm].goalBirds.filter(bird => bird.tie === 'thread').map(bird => bird.handle), ['elsewhere-hobo', 'elsewhere-pipit']);
  // Reading its summary completes it once: the list, and the tied bird's merge inside the goal's window.
  const completed = await fx.run('summary', '--swarm', fx.swarm, '--json');
  assert.equal(completed.endSummary.facts.merges, 1);
  assert.match(completed.endSummary.parts.why, /1 merge into main/);
  const after = fx.ends().swarms[fx.swarm];
  assert.deepEqual(after.goalBirds, record.goalBirds);
  assert.equal(after.endFacts.tied, true);
  assert.deepEqual(after.endFacts.merges.map(m => m.sha), [hoboMerge]);
  assert.match((await fx.snapshot()).stage.endSummary.parts.why, /1 merge into main/, 'the board reads the same facts');
});

test('R11: the ended card answers the goal first: the delivered file, its accepted version and its path, read from the journal', { timeout: 600000 }, async t => {
  // A goal that names a file. moth posts the third version of it; rook, another bird, accepts it.
  const goal = 'Write the research report report-final.pdf';
  const work = [
    { from: 'moth', thread: 'report', text: 'CANDIDATE: v2 of the report. report-final.pdf' },
    { from: 'moth', thread: 'report', text: 'CANDIDATE: v3 of the report, with the budget table. report-final.pdf' },
    { from: 'rook', thread: 'report', text: 'VERDICT: ACCEPT. v3 reads well and every number is in the sources.' },
  ];
  const fx = await fixture(t, 'fixture-answer', { goal, outsideWork: work });
  const onDisk = join(fx.directory, 'report-final.pdf');
  writeFileSync(onDisk, '%PDF-1.4\n');
  await fx.start();
  const receipt = await fx.run('end', '--swarm', fx.swarm, '--reason', 'done');
  const own = receipt.endSummary;
  assert.equal(own.source, 'board');
  // THE RULE: line one names the file and its accepted version, and holds no count of cards.
  assert.equal(own.parts.conclusion, 'Finished: the research report (report-final.pdf, version 3), accepted by @rook.');
  assert.doesNotMatch(own.parts.conclusion, /\bcards?\b/);
  assert.equal(own.parts.means, 'Ready to use.');
  // Accepted and nothing worked on after: the board is headed "Finished", and the open cards are earlier work.
  assert.equal(own.finished, true);
  assert.match(own.notVerified, /^Earlier work not verified, \d+ cards? from before the accepted version: /);
  assert.match(own.parts.why, /^@rook accepted version 3 \(#8\); 1 earlier version was superseded; \d+ cards? never got a verdict\.$/);
  assert.deepEqual(own.parts.next, ['Nothing: it is done.']);
  // The path the rider opens is the file found in the swarm's folder, with the verdict behind it.
  assert.deepEqual(own.deliverable, { path: onDisk, eventId: 8 });
  // It is frozen on the end record, and the ended board and `status` show the same.
  const record = fx.ends().swarms[fx.swarm];
  assert.deepEqual({ ...record.endFacts.delivery, accepts: undefined, covered: undefined }, { file: 'report-final.pdf', version: '3', candidate: { eventId: 7, by: 'moth' }, verdict: { eventId: 8, by: 'rook', accept: true }, earlier: 1, later: 0, covered: undefined, accepts: undefined, path: onDisk });
  // The candidate's own card (closed with no verdict of its own on the board) is the one that accept judged:
  // the summary does not list the accepted version among the unverified, and the board's count is not rewritten.
  const judged = record.board.find(c => c.thread === 'report');
  assert.deepEqual([judged.lane, record.endFacts.delivery.covered], ['closed', [judged.id]]);
  assert.deepEqual([own.facts.cards.total - own.facts.cards.verified, own.facts.open], [8, 7]);
  assert.match(own.notVerified, /^Earlier work not verified, 7 cards from before the accepted version: /);
  assert.match(own.parts.why, /; 7 cards never got a verdict\.$/);
  const board = (await fx.snapshot()).stage.endSummary;
  assert.deepEqual(board.parts, own.parts);
  assert.deepEqual(board.deliverable, own.deliverable);
  assert.match((await fx.cli('status', '--swarm', fx.swarm)).stdout, /\n {2}Conclusion: {4}Finished: the research report \(report-final\.pdf, version 3\), accepted by @rook\.\n/);
  // The lead is told what the journal shows delivered, and where it is.
  const asked = fx.sent().find(ev => /^End summary wanted/.test(ev.data.text));
  assert.ok(asked.data.text.includes(`\nDelivered, as the journal shows it: report-final.pdf, version 3 (candidate #7 by @moth); accepted by @rook (#8); 1 earlier version before it. On disk: ${onDisk}\n`), asked.data.text);

  // A bird's summary is held to the same line one: a count of cards and an answer that names no file are refused.
  const parts = conclusion => ['--conclusion', conclusion, '--means', 'Ready to send to the board.', '--why', 'Another bird accepted the third version after reading it against the sources.', '--next', 'Nothing: it is done.'];
  assert.match(await fx.fails('summary', '--swarm', fx.swarm, '--as', 'tern', ...parts('2 of 10 cards are verified and the report is written.'), '--evidence', 'verdict:#1'), /"Conclusion" is a count of cards \("2 of 10 cards"\)/);
  assert.match(await fx.fails('summary', '--swarm', fx.swarm, '--as', 'tern', ...parts('The research report is finished and accepted by another bird.'), '--evidence', 'verdict:#1'), /"Conclusion" does not name what was delivered\. Line one answers the goal: name report-final\.pdf/);
  assert.equal(fx.ends().swarms[fx.swarm].endSummary.source, 'board', 'a refused summary replaces nothing');
  // COUNTERFACTUAL: the same answer with the file in it is taken, and the card keeps the path.
  const written = await fx.run('summary', '--swarm', fx.swarm, '--as', 'tern', '--json', ...parts('The research report is finished: report-final.pdf, version 3, accepted by another bird.'), '--evidence', 'verdict:#1');
  assert.equal(written.endSummary.source, 'bird');
  assert.deepEqual(written.endSummary.deliverable, own.deliverable);
  assert.deepEqual((await fx.snapshot()).stage.endSummary.deliverable, own.deliverable);

  // --- A record frozen before this (a real record of another swarm): no delivery in its facts, Starling's own summary.
  const data = fx.ends();
  delete data.swarms[fx.swarm].endFacts.delivery;
  data.swarms[fx.swarm].endSummary = receipt.endSummary;
  writeFileSync(join(fx.runtime, 'swarm-ends.json'), JSON.stringify(data));
  // The bridge reads the journal for it; reading the summary from the CLI completes the record once.
  assert.equal((await fx.snapshot()).stage.endSummary.parts.conclusion, own.parts.conclusion, 'the board reads the delivery from the journal');
  const completed = await fx.run('summary', '--swarm', fx.swarm, '--json');
  assert.equal(completed.endSummary.parts.conclusion, own.parts.conclusion);
  assert.equal(fx.ends().swarms[fx.swarm].endFacts.delivery.path, onDisk);
});

test('R11: a swarm the bridge ended, with nobody to ask, still answers the goal first; without the verdict it says so', { timeout: 600000 }, async t => {
  const goal = 'Write the research report report-final.pdf';
  const candidate = { from: 'moth', thread: 'report', text: 'CANDIDATE: v3 of the report, with the budget table. report-final.pdf' };
  const fx = await fixture(t, 'fixture-auto', { allStopped: true, goal, outsideWork: [candidate, { from: 'rook', thread: 'report', text: 'VERDICT: ACCEPT. v3 reads well.' }] });
  writeFileSync(join(fx.directory, 'report-final.pdf'), '%PDF-1.4\n');
  await fx.start();
  const s = (await fx.snapshot()).stage.endSummary;
  assert.equal(s.statusLabel, 'From the board · no bird wrote this');
  assert.equal(s.parts.conclusion, 'Finished: the research report (report-final.pdf, version 3), accepted by @rook.');
  assert.deepEqual(s.deliverable, { path: join(fx.directory, 'report-final.pdf'), eventId: 7 });
  assert.deepEqual(fx.sent().filter(ev => /End summary wanted/.test(ev.data.text)), [], 'nobody was asked');

  // COUNTERFACTUAL: the same swarm with no verdict on the file. The file is named, and nothing is called finished.
  const bare = await fixture(t, 'fixture-draft', { allStopped: true, goal, outsideWork: [candidate] });
  await bare.start();
  const draft = (await bare.snapshot()).stage.endSummary;
  assert.equal(draft.parts.conclusion, 'Not finished: the research report (report-final.pdf, version 3) exists, but nobody judged it.');
  assert.equal(draft.parts.means, 'Treat it as a draft: no other bird has checked the last version.');
  assert.equal(draft.finished, false);
  assert.equal(s.finished, true);
  assert.deepEqual(draft.parts.next, ['Decide whether to use it unjudged; recommended: have another bird judge it first (a dispatch reopens the swarm).']);
  // The file is not in that swarm's folder: the card shows its name as posted.
  assert.deepEqual(draft.deliverable, { path: 'report-final.pdf', eventId: 6 });
});

test('a failed or hanging request never blocks the end: the swarm ends with the board summary, which says so', { timeout: 300000 }, async t => {
  const fx = await fixture(t, 'fixture-fail');
  writeFileSync(join(fx.hcomDir, 'fail-send'), 'End summary wanted');
  await fx.start();
  const receipt = await fx.run('end', '--swarm', fx.swarm, '--reason', 'done');
  assert.equal(receipt.ended, true);
  assert.equal(receipt.endSummary.source, 'board');
  assert.equal(receipt.endSummary.request, null);
  // The reason is what the transport said, not the failed command line with its path and whole message.
  assert.equal(receipt.endSummary.note, '@tern could not be asked (transport refused the message). A bird of the swarm still can: ' + fx.name + ' summary --swarm fixture-fail --template');
  assert.equal(receipt.endSummary.statusLabel, 'From the board · no bird wrote this');
  assert.match(receipt.endSummary.parts.conclusion, /^Not finished, and only partly verified: /);
  assert.equal((await fx.snapshot()).stage.lifecycle.state, 'ended');
  assert.ok(!fx.sent().some(ev => /End summary wanted/.test(ev.data.text)));

  // A transport that never answers (the double hangs for 120 s): the end returns inside its
  // deadline (20 s here, plus process starts on a loaded machine) all the same.
  await fx.run('end', '--swarm', fx.swarm, '--undo');
  rmSync(join(fx.hcomDir, 'fail-send'));
  writeFileSync(join(fx.hcomDir, 'hang-send'), 'End summary wanted');
  const started = Date.now();
  const hung = await fx.run('end', '--swarm', fx.swarm, '--reason', 'done again');
  assert.equal(hung.ended, true);
  assert.equal(hung.endSummary.source, 'board');
  assert.match(hung.endSummary.note, /^@tern could not be asked/);
  assert.ok(Date.now() - started < 90000, `end took ${Date.now() - started} ms; the send hangs for 120 s`);

  // COUNTERFACTUAL: with a working transport the same end asks the lead.
  await fx.run('end', '--swarm', fx.swarm, '--undo');
  rmSync(join(fx.hcomDir, 'hang-send'));
  const asked = await fx.run('end', '--swarm', fx.swarm, '--reason', 'third time');
  assert.equal(asked.endSummary.request.to, 'tern');
});

test('at the end a running bird that did not work on the goal is asked to check, in the same bounded step', { timeout: 600000 }, async t => {
  // tern leads and is asked to write; moth owns cards and is running; wren is running and owns nothing.
  // Generous budgets: every CLI call and every send is a fresh node process, slow on a loaded machine.
  const fx = await fixture(t, 'fixture-out', { alive: ['tern', 'moth'], outside: ['wren'], askMs: 20000, cliMs: 120000 });
  await fx.start();
  const checkAsks = () => fx.sent().filter(ev => /^End summary check wanted/.test(ev.data.text));
  const toWren = () => fx.sent().filter(ev => ev.data.delivered_to.includes('wren'));

  const receipt = await fx.run('end', '--swarm', fx.swarm, '--reason', 'Research session ended');
  const own = receipt.endSummary;
  assert.equal(own.source, 'board');
  assert.equal(own.request?.to, 'tern', own.note);
  assert.equal(own.checkRequest?.to, 'wren', own.note);
  assert.ok(own.checkRequest.eventId > 5 && own.checkRequest.eventId !== own.request.eventId);
  assert.equal(own.note, `@tern was asked to write it (#${own.request.eventId}) and @wren to check it (#${own.checkRequest.eventId}); until then this is Starling's own, from the board.`);
  const ask = fx.sent().find(ev => ev.id === own.checkRequest.eventId);
  assert.deepEqual(ask.data.delivered_to, ['wren']);
  assert.equal(ask.data.intent, 'request');
  assert.equal(ask.data.thread, `${fx.swarm}-end`);
  assert.match(ask.data.text, /^End summary check wanted: swarm "fixture-out" has ended and @tern has been asked to write its summary\./);
  assert.ok(ask.data.text.includes(`\n${fx.name} summary --swarm fixture-out --as wren --verdict accept -- "`), ask.data.text);
  assert.doesNotMatch(ask.data.text, /\.\/starling/);
  // Exactly one bird is asked to check, and it is not the author or a bird that worked on the goal.
  assert.equal(checkAsks().length, 1);
  assert.ok(!fx.sent().some(ev => /^End summary/.test(ev.data.text) && ev.data.delivered_to.includes('moth')), 'moth is running but owns cards: never asked');
  assert.equal((await fx.snapshot()).stage.endSummary.checkRequest.to, 'wren');

  // A summary whose citations do not resolve cannot be accepted, so wren is not called for it...
  const before = toWren().length;
  const bad = await fx.run('summary', '--swarm', fx.swarm, '--as', 'tern', '--json', ...goodParts, '--evidence', 'verdict:#2');
  assert.equal(bad.endSummary.status, 'unverified');
  assert.equal(bad.endSummary.checkRequest.to, 'wren', 'the request is kept across rewrites');
  assert.equal(toWren().length, before);
  // ...and is told the moment one lands that it can check.
  const good = await fx.run('summary', '--swarm', fx.swarm, '--as', 'tern', '--json', ...goodParts, '--evidence', 'verdict:#1');
  assert.equal(good.endSummary.status, 'cited');
  assert.equal(good.endSummary.note, `@wren was asked to check it (#${own.checkRequest.eventId}); no check yet.`);
  assert.equal(toWren().length, before + 1);
  assert.match(toWren().at(-1).data.text, /^End summary written by @tern: Citations check out\. You were asked to check it\..*--as wren --verdict accept\|reject/);
  assert.equal(toWren().at(-1).data.intent, 'request');
  assert.match((await fx.cli('status', '--swarm', fx.swarm)).stdout, /@wren was asked to check it \(#\d+\); no check yet\./);

  // wren answers; moth, asked or not, still cannot.
  assert.match(await fx.fails('summary', '--swarm', fx.swarm, '--as', 'moth', '--verdict', 'accept'), /@moth worked on this goal and cannot check its summary/);
  const checked = await fx.run('summary', '--swarm', fx.swarm, '--as', 'wren', '--verdict', 'accept', '--json', '--', 'Opened #1; the parser verdict supports the conclusion.');
  assert.equal(checked.endSummary.statusLabel, 'Checked by @wren');
  assert.equal(checked.endSummary.note, '');
  assert.equal((await fx.snapshot()).stage.endSummary.statusLabel, 'Checked by @wren');

  // --- The ask for the check can fail or hang without touching the end or the ask for the summary.
  await fx.run('end', '--swarm', fx.swarm, '--undo');
  writeFileSync(join(fx.hcomDir, 'fail-send'), 'End summary check wanted');
  const refused = await fx.run('end', '--swarm', fx.swarm, '--reason', 'again');
  assert.equal(refused.ended, true);
  assert.equal(refused.endSummary.request?.to, 'tern', refused.endSummary.note);
  assert.equal(refused.endSummary.checkRequest, null);
  assert.match(refused.endSummary.note, /^@tern was asked to write it \(#\d+\); @wren could not be asked to check it \(.+\); until then this is Starling's own, from the board\.$/);
  rmSync(join(fx.hcomDir, 'fail-send'));

  await fx.run('end', '--swarm', fx.swarm, '--undo');
  writeFileSync(join(fx.hcomDir, 'hang-send'), 'End summary check wanted');
  const started = Date.now();
  const hung = await fx.run('end', '--swarm', fx.swarm, '--reason', 'and again');
  assert.ok(Date.now() - started < 90000, `end took ${Date.now() - started} ms with a 20 s bound on the asks`);
  assert.equal(hung.ended, true);
  assert.equal(hung.endSummary.request?.to, 'tern', hung.endSummary.note);
  assert.equal(hung.endSummary.checkRequest, null);
  // Which bound cuts it first (the CLI's deadline or the bridge dropping the hung send) is not the point: it is cut, and said.
  assert.match(hung.endSummary.note, /^@tern was asked to write it \(#\d+\); @wren could not be asked to check it \(.+\); until then this is Starling's own, from the board\.$/);
  rmSync(join(fx.hcomDir, 'hang-send'));

  // --- No author to ask means nothing to check: wren is left alone.
  await fx.run('end', '--swarm', fx.swarm, '--undo');
  writeFileSync(join(fx.hcomDir, 'fail-send'), 'End summary wanted');
  const asksBefore = checkAsks().length;
  const noAuthor = await fx.run('end', '--swarm', fx.swarm, '--reason', 'author unreachable');
  assert.equal(noAuthor.endSummary.request, null);
  assert.equal(noAuthor.endSummary.note, '@tern could not be asked (transport refused the message). A bird of the swarm still can: ' + fx.name + ' summary --swarm fixture-out --template');
  assert.equal(noAuthor.endSummary.checkRequest, null);
  assert.equal(checkAsks().length, asksBefore, 'the author is asked first; without one, the judge hears nothing');
});

// Judge @merl's three holes in 1a7bd8c (event #28521), through the real CLI, bridge and journal.
test('MERL: self-accepts, other swarms\' events, hcom\'s tagged names and mixed counts do not get through', { timeout: 300000 }, async t => {
  const fx = await fixture(t, 'fixture-merl', { elsewhere: ['hobo'] });
  await fx.start();
  const say = (from, text) => JSON.parse(execFileSync(join(fx.runtime, 'bin/hcom'), ['send', '--name', from, '@tern', '--thread', 'work', '--intent', 'inform', '--', text],
    { env: { PATH: process.env.PATH, HCOM_DIR: fx.hcomDir }, encoding: 'utf8' })).event_id;
  // While the goal runs: an owner accepts its own unverified slice, and a bird of another swarm
  // (not in this roster) posts an ACCEPT and a test report.
  const selfAccept = say('moth', 'VERDICT: ACCEPT. Budget slice is done; I checked it myself.');
  const foreignVerdict = say('zeta', 'VERDICT: ACCEPT. The parser slice handles empty input.');
  const foreignTest = say('zeta', 'node --test parser: 12/12 passed.');
  const journal = join(fx.runtime, 'journal-stream.jsonl');
  for (let i = 0; i < 100 && !readFileSync(journal, 'utf8').includes(`"id":${foreignTest},`); i++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(readFileSync(journal, 'utf8').includes(`"id":${foreignTest},`), 'the bridge journaled the three messages');
  const receipt = await fx.run('end', '--swarm', fx.swarm, '--reason', 'Research session ended');
  assert.deepEqual(receipt.endSummary.facts.cards.verified, 2, 'the self-accept verified nothing');
  const write = async (parts, ...evidence) => (await fx.run('summary', '--swarm', fx.swarm, '--as', 'tern', '--json', ...parts, ...evidence.flatMap(e => ['--evidence', e]))).endSummary;

  // 1a. An ACCEPT that did not verify a card on this board is not evidence, least of all an owner's own.
  const self = await write(goodParts, `verdict:#${selfAccept}`);
  assert.equal(self.evidence[0].ok, false, JSON.stringify(self.evidence[0]));
  assert.match(self.evidence[0].reason, /accepting its own work|did not verify a card|not the acceptance of any card on this board/);
  assert.equal(self.status, 'unverified');
  // 1b. Another swarm's events, with the roster still there...
  const foreign = await write(goodParts, `verdict:#${foreignVerdict}`, `test:#${foreignTest}`);
  assert.deepEqual(foreign.evidence.map(e => e.ok), [false, false], JSON.stringify(foreign.evidence));
  // ...and once this swarm's birds have left hcom, which used to open every swarm's journal.
  await fx.stop();
  const rosterFile = join(fx.hcomDir, 'fixture-roster.json');
  const running = JSON.parse(readFileSync(rosterFile, 'utf8'));
  writeFileSync(rosterFile, '[]');
  const leaked = await write(goodParts, `verdict:#${foreignVerdict}`, `test:#${foreignTest}`);
  assert.deepEqual(leaked.evidence.map(e => e.ok), [false, false], JSON.stringify(leaked.evidence));
  for (const row of leaked.evidence) assert.match(row.reason, /is not in this swarm's journal for this goal|who is not in this swarm/);
  assert.equal(leaked.status, 'unverified');
  // COUNTERFACTUAL: in the same state this swarm's own verdict and test report still resolve.
  const good = await write(goodParts, 'verdict:#1', 'test:#1');
  assert.equal(good.status, 'cited', JSON.stringify([good.evidence.filter(e => !e.ok), good.flags]));

  // 2. hcom shows a bird as "<swarm>-<handle>": the same bird, so the same refusals.
  const tagged = name => `${fx.swarm}-${name}`;
  // (With nobody running, a name that is on no list signs nothing; then hobo, a bird of another swarm, is running again.)
  assert.match(await fx.fails('summary', '--swarm', fx.swarm, '--as', 'hobo', '--verdict', 'accept'), /@hobo is not a bird Starling knows/);
  writeFileSync(rosterFile, JSON.stringify(running.filter(row => row.tag === 'elsewhere')));
  assert.match(await fx.fails('summary', '--swarm', fx.swarm, '--as', tagged('tern'), '--verdict', 'accept'), /@tern wrote this summary and cannot check it/);
  assert.match(await fx.fails('summary', '--swarm', fx.swarm, '--as', tagged('moth'), '--verdict', 'accept'), /@moth worked on this goal and cannot check its summary/);
  assert.match(await fx.fails('summary', '--swarm', fx.swarm, '--as', 'orbit-moth', '--verdict', 'accept'), /worked on this goal and cannot check its summary/);
  assert.match(await fx.fails('summary', '--swarm', fx.swarm, '--as', tagged('hobo'), ...goodParts), /@hobo is not a bird of swarm/);
  const byTagged = (await fx.run('summary', '--swarm', fx.swarm, '--as', tagged('tern'), '--json', ...goodParts, '--evidence', 'verdict:#1')).endSummary;
  assert.equal(byTagged.author, 'tern', 'a tagged name writes as the bird it is');
  // COUNTERFACTUAL: a bird outside the goal, under its tagged name, is recorded once, under its handle.
  const checked = (await fx.run('summary', '--swarm', fx.swarm, '--as', tagged('hobo'), '--verdict', 'accept', '--json', '--', 'Opened #1.')).endSummary;
  assert.equal(checked.statusLabel, 'Checked by @hobo');

  // 3. A count next to "tests" is still a count Starling must be able to see; Do next is read too.
  const [conclusion, means, why] = [goodParts.slice(0, 2), goodParts.slice(2, 4), goodParts.slice(4, 6)];
  const inNext = await write([...conclusion, ...means, ...why, '--next', 'Ship 10/10 done.'], 'verdict:#1');
  assert.deepEqual([inNext.status, inNext.flags.map(f => f.claim)], ['unverified', ['10/10']]);
  // As line one such a count is not flagged but refused outright (R11: a count is not the answer), in figures as in words.
  const refused = line => fx.fails('summary', '--swarm', fx.swarm, '--as', 'tern', ...means, ...why, '--next', 'Get verdicts.', '--conclusion', line, '--evidence', 'verdict:#1');
  assert.match(await refused('Tests 10/10 done.'), /"Conclusion" is a count \("Tests 10\/10 done"\)\. Line one answers the goal/);
  assert.match(await refused('10/10 verified, all tests passed.'), /"Conclusion" is a count \("10\/10 verified"\)\. Line one answers the goal/);
  // COUNTERFACTUAL: the same count in the support is taken and flagged, as before.
  const mixed = await write([...conclusion, ...means, '--next', 'Get verdicts.', '--why', 'An independent bird accepted the parser; tests 10/10 done.'], 'verdict:#1');
  assert.deepEqual([mixed.status, mixed.flags.map(f => f.claim)], ['unverified', ['10/10']]);
  const unseen = await write([...conclusion, ...means, '--next', 'Get verdicts.', '--why', 'An independent bird accepted the parser after 13/13 tests passed.'], 'verdict:#1');
  assert.deepEqual(unseen.flags, [{ claim: '13/13', board: '2 of 10 verified', note: 'no cited report says 13/13' }]);
  // COUNTERFACTUAL: the count the cited verdict itself reports (#1 says 12/12 passed).
  const seen = await write([...conclusion, ...means, '--next', 'Get verdicts.', '--why', 'An independent bird accepted the parser after 12/12 tests passed.'], 'verdict:#1');
  assert.deepEqual([seen.status, seen.flags], ['cited', []]);
});

// ---- The three holes judge @osprey found in 717d897 (event #30247), through the real CLI. ----

test('OSPREY: an invented judge, a bird with its own branch, a card citation alone and a failing report do not get through', { timeout: 600000 }, async t => {
  // auk and wren own no card. auk's branch bird/auk has a commit that is not on main.
  const fx = await fixture(t, 'fixture-osp', { alive: ['tern', 'moth'], outside: ['auk', 'wren'], branch: 'auk' });
  await fx.start();
  const say = (from, text) => JSON.parse(execFileSync(join(fx.runtime, 'bin/hcom'), ['send', '--name', from, '@tern', '--thread', 'work', '--intent', 'inform', '--', text],
    { env: { PATH: process.env.PATH, HCOM_DIR: fx.hcomDir }, encoding: 'utf8' })).event_id;
  const redReport = say('rook', 'node --test budget: 3/14 failing, the suite is red.');
  const notRun = say('rook', 'I did not run the tests. They should pass.');
  const journal = join(fx.runtime, 'journal-stream.jsonl');
  for (let i = 0; i < 300 && !readFileSync(journal, 'utf8').includes(`"id":${notRun},`); i++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(readFileSync(journal, 'utf8').includes(`"id":${notRun},`), 'the bridge journaled the reports');

  // 2. "Did not work on this goal" is false for a bird with unmerged work: wren is asked, not auk
  //    (auk comes first by name, so without the rule it is the one picked).
  const ended = (await fx.run('end', '--swarm', fx.swarm, '--reason', 'Research session ended')).endSummary;
  assert.equal(ended.request?.to, 'tern', ended.note);
  assert.equal(ended.checkRequest?.to, 'wren', ended.note);
  const checkAsks = fx.sent().filter(ev => /^End summary check wanted/.test(ev.data.text));
  assert.deepEqual(checkAsks.map(ev => ev.data.delivered_to), [['wren']]);

  const write = async (...evidence) => (await fx.run('summary', '--swarm', fx.swarm, '--as', 'tern', '--json', ...goodParts, ...evidence.flatMap(e => ['--evidence', e]))).endSummary;
  // 3. A card that exists, or a report that says the tests fail, does not make "Citations check out".
  const cardOnly = await write('card:Budget slice');
  assert.equal(cardOnly.evidence[0].ok, true);
  assert.deepEqual([cardOnly.status, cardOnly.statusLabel], ['unverified', 'Unverified']);
  assert.match(cardOnly.note, /^Nothing cited here shows the work was accepted, passed its tests or was committed/);
  const red = await write(`test:#${redReport}`);
  assert.equal(red.evidence[0].text, '@rook reported: "node --test budget: 3/14 failing, the suite is red."');
  assert.deepEqual([red.evidence[0].outcome, red.status], ['fail', 'unverified']);
  // Nor does a report that says the tests were not run (judge osprey's second round, #32277).
  const unrun = await write(`test:#${notRun}`);
  assert.equal(unrun.evidence[0].text, '@rook reported: "I did not run the tests."');
  assert.deepEqual([unrun.evidence[0].outcome, unrun.status, unrun.statusLabel], ['unclear', 'unverified', 'Unverified']);
  assert.match(await fx.fails('summary', '--swarm', fx.swarm, '--as', 'wren', '--verdict', 'accept'), /cites nothing that shows the work was accepted, passed its tests or was committed/);
  // COUNTERFACTUAL: the same text behind an acceptance and a commit is cited, and the failing report is still quoted.
  const good = await write('verdict:#1', `commit:${fx.sha}`, `test:#${redReport}`);
  assert.equal(good.status, 'cited', JSON.stringify(good.evidence));
  assert.match(good.evidence[2].text, /3\/14 failing/);

  // 1. A check is signed by a bird Starling knows. A made-up name, or a real name plus a digit, signs nothing.
  const sentBefore = fx.sent().length;
  for (const name of ['ghost', 'tern2', 'wren2']) {
    assert.match(await fx.fails('summary', '--swarm', fx.swarm, '--as', name, '--verdict', 'accept'), new RegExp(`@${name} is not a bird Starling knows`));
  }
  assert.match(await fx.fails('summary', '--swarm', fx.swarm, '--as', 'auk', '--verdict', 'accept'), /@auk worked on this goal and cannot check its summary/);
  assert.equal(fx.ends().swarms[fx.swarm].endSummary.check, null);
  assert.equal(fx.sent().length, sentBefore, 'a refused check tells nobody');
  // COUNTERFACTUAL: the bird that was asked is known, did not work on the goal, and its check is recorded.
  const checked = (await fx.run('summary', '--swarm', fx.swarm, '--as', 'wren', '--verdict', 'accept', '--json', '--', 'Opened #1 and the commit.')).endSummary;
  assert.equal(checked.statusLabel, 'Checked by @wren');
});

test('OSPREY: while a worked card names no owner nobody is asked to check, and no check is taken', { timeout: 600000 }, async t => {
  // The same swarm as the test "at the end a running bird ... is asked to check" (where wren is
  // asked), except that the Market slice names no owner.
  const fx = await fixture(t, 'fixture-orph', { alive: ['tern', 'moth'], outside: ['wren'], orphan: 'Market slice' });
  await fx.start();
  const ended = (await fx.run('end', '--swarm', fx.swarm, '--reason', 'Research session ended')).endSummary;
  assert.equal(ended.request?.to, 'tern', ended.note);
  assert.equal(ended.checkRequest, null);
  assert.match(ended.note, /^@tern was asked to write it \(#\d+\); nobody was asked to check it, because 1 card has no owner and Starling cannot tell who worked on the goal; until then/);
  assert.ok(!fx.sent().some(ev => /^End summary check wanted/.test(ev.data.text)), 'nobody is told "you did not work on this goal"');
  const good = (await fx.run('summary', '--swarm', fx.swarm, '--as', 'tern', '--json', ...goodParts, '--evidence', 'verdict:#1')).endSummary;
  assert.equal(good.status, 'cited');
  assert.match(await fx.fails('summary', '--swarm', fx.swarm, '--as', 'wren', '--verdict', 'accept'), /1 card on this board has no owner, so Starling cannot tell who worked on this goal/);
  assert.equal(fx.ends().swarms[fx.swarm].endSummary.check, null);
});

test('the ask survives a git read that outlasts the bridge\'s idle connections (the cause of "fetch failed ECONNRESET")', { timeout: 300000 }, async t => {
  // The bridge closes a connection that has been idle for 5 s. `./starling end` talks to the bridge,
  // then reads git synchronously, then sends the ask. When git takes longer than 5 s the ask used to
  // go out on the closed connection and fail; that is what a loaded machine did to these tests.
  const fx = await fixture(t, 'fixture-slow');
  await fx.start();
  const slow = join(fx.root, 'slowbin');
  mkdirSync(slow);
  const mark = join(slow, 'once');
  const realGit = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  // The first read of merges or branches takes 6 s, once.
  writeFileSync(join(slow, 'git'), `#!/bin/sh\ncase "$*" in *--merges*|*for-each-ref*) if [ -f "${mark}" ]; then rm -f "${mark}"; sleep 6; fi;; esac\nexec "${realGit}" "$@"\n`, { mode: 0o755 });
  writeFileSync(mark, '');
  const { stdout } = await exec(process.execPath, ['starling', 'end', '--swarm', fx.swarm, '--reason', 'done'],
    { cwd: fx.root, env: { ...fx.env, PATH: `${slow}:${fx.env.PATH}` }, timeout: 120000 });
  const summary = JSON.parse(stdout).endSummary;
  assert.ok(!existsSync(mark), 'the slow git read happened');
  assert.equal(summary.request?.to, 'tern', summary.note);
  assert.ok(fx.sent().some(ev => /^End summary wanted/.test(ev.data.text)));
});

test('two concurrent swarms sharing #readme stay isolated in end summary and merges unless one dispatches the other bird', { timeout: 600000 }, async t => {
  const setupConcurrent = async (swarmName, extraWork = []) => {
    const fx = await fixture(t, swarmName, {
      elsewhere: ['hobo', 'kiwi', 'pipit'],
      outsideWork: [
        { from: 'elsewhere-hobo', to: ['elsewhere-pipit'], thread: 'readme', text: 'README.md: node --test readme: 5/5 passed.' },
        { from: 'elsewhere-pipit', to: ['elsewhere-hobo'], thread: 'readme', text: 'Checked elsewhere README.md.' },
        ...extraWork,
      ],
    });
    // Both swarms carry a #readme card on their boards in the same hour.
    const room = readFileSync(join(fx.directory, 'PROJECT_ROOM.md'), 'utf8');
    writeFileSync(join(fx.directory, 'PROJECT_ROOM.md'), `${room}\n| Readme slice | @moth | To do #readme | README.md |\n`);
    const elsewhereDir = join(fx.root, 'elsewhere');
    const elsewhereRoom = join(elsewhereDir, 'PROJECT_ROOM.md');
    writeFileSync(elsewhereRoom, [
      '# Elsewhere', '## Goal', 'Document elsewhere', '## Work',
      '| Task | Owner | State | Artifact |', '|---|---|---|---|',
      '| Elsewhere readme | @hobo | Doing #readme | README.md |',
    ].join('\n'));
    const regFile = join(fx.runtime, 'swarms.json');
    const reg = JSON.parse(readFileSync(regFile, 'utf8'));
    reg.swarms.elsewhere = {
      id: 'elsewhere', directory: elsewhereDir, roomFile: elsewhereRoom,
      label: 'Elsewhere', goal: 'Document elsewhere', handles: ['hobo', 'kiwi', 'pipit'],
    };
    writeFileSync(regFile, JSON.stringify(reg));

    // elsewhere-hobo merges its own branch in the same window.
    const git = (...args) => execFileSync('git', args, { cwd: fx.root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid', GIT_AUTHOR_DATE: '2026-12-02T00:00:00Z', GIT_COMMITTER_DATE: '2026-12-02T00:00:00Z' } }).trim();
    git('checkout', '-q', '-B', 'bird/hobo', 'main');
    writeFileSync(join(fx.root, 'hobo-readme.mjs'), 'export const r = 1;\n');
    git('add', 'hobo-readme.mjs');
    git('commit', '-q', '-m', 'item 4: elsewhere readme');
    git('checkout', '-q', 'main');
    git('merge', '-q', '--no-ff', '-m', 'merge bird/hobo: 1 commit(s) from @hobo', 'bird/hobo');
    const hoboMerge = git('rev-parse', 'HEAD');
    return { fx, hoboMerge };
  };

  // Happy path: both swarms have #readme; elsewhere's #readme messages & merge do NOT leak into fixture-iso.
  const { fx } = await setupConcurrent('fixture-iso');
  await fx.start();
  await fx.snapshot();
  const receipt = await fx.run('end', '--swarm', fx.swarm, '--reason', 'done');
  const record = fx.ends().swarms[fx.swarm];
  assert.deepEqual(record.goalBirds, [
    { handle: 'moth', tie: 'member', threads: [] },
    { handle: 'rook', tie: 'member', threads: [] },
    { handle: 'tern', tie: 'member', threads: [] },
  ]);
  assert.equal(receipt.endSummary.facts.merges, 0);
  assert.deepEqual(record.endFacts.merges, []);
  const readmeCard = record.board.find(c => c.thread === 'readme');
  assert.equal(readmeCard?.closedAs, 'not-started');

  // Re-test the bridge's own goalBirds computation when goalBirds is absent on the end record.
  const endsData = fx.ends();
  delete endsData.swarms[fx.swarm].goalBirds;
  writeFileSync(join(fx.runtime, 'swarm-ends.json'), JSON.stringify(endsData));
  await fx.snapshot();
  assert.deepEqual(fx.ends().swarms[fx.swarm].goalBirds.filter(b => b.tie === 'thread'), []);
  await fx.stop();

  // Counterfactual: fixture-iso-cf's lead @tern explicitly dispatches @elsewhere-hobo on #readme, and @hobo replies;
  // @hobo's work and merge ARE tied to fixture-iso-cf, while @pipit (who stayed inside elsewhere) is still isolated.
  const { fx: cf, hoboMerge } = await setupConcurrent('fixture-iso-cf', [
    { from: 'tern', to: ['elsewhere-hobo'], thread: 'readme', text: 'Please update README.md for this goal.' },
    { from: 'elsewhere-hobo', to: ['tern'], thread: 'readme', text: 'Updated README.md; node --test readme: 5/5 passed.' },
  ]);
  await cf.start();
  await cf.snapshot();
  const cfReceipt = await cf.run('end', '--swarm', cf.swarm, '--reason', 'done');
  const cfRecord = cf.ends().swarms[cf.swarm];
  assert.deepEqual(cfRecord.goalBirds, [
    { handle: 'hobo', tie: 'thread', threads: ['readme'] },
    { handle: 'moth', tie: 'member', threads: [] },
    { handle: 'rook', tie: 'member', threads: [] },
    { handle: 'tern', tie: 'member', threads: ['readme'] },
  ]);
  assert.equal(cfReceipt.endSummary.facts.merges, 1);
  assert.deepEqual(cfRecord.endFacts.merges.map(m => [m.bird, m.sha]), [['hobo', hoboMerge]]);
});
