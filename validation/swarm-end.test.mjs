import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { partitionSwarmSessions, rememberThreadOrigin, swarmsForMessageEvent } from '../bridge/multi-swarm.mjs';
import { journalLifecycle, loadSwarmEnds, reopenSwarmEnd, saveSwarmEnd } from '../bridge/swarm-end.mjs';
import { distillBoardCards, distillVisualBeats } from '../adapter/visual-beats.mjs';

const source = fileURLToPath(new URL('..', import.meta.url));
const exec = promisify(execFile);
const swarm = 'fixture-end';

// The bridge and CLI run unchanged in a temporary checkout. This double owns only
// transport and the roster; the real adapters and board projection decide outcomes.
function hcomFixture() {
  const { appendFileSync, readFileSync } = require('node:fs');
  const { join } = require('node:path');
  const [command, ...args] = process.argv.slice(2);
  const json = value => console.log(JSON.stringify(value));
  const file = join(process.env.HCOM_DIR, 'fixture-events.jsonl');
  const events = () => readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
  const value = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : null;
  if (command === 'list') {
    process.stdout.write(readFileSync(join(process.env.HCOM_DIR, 'fixture-roster.json'), 'utf8'));
  } else if (command === 'events') {
    if (args.includes('--follow')) {
      let cursor = Number(value('--after-id')) || 0;
      const publish = () => {
        for (const event of events().filter(event => event.id > cursor)) {
          json(event);
          cursor = event.id;
        }
      };
      publish();
      setInterval(publish, 40);
    } else {
      const id = Number(/^id\s*=\s*(\d+)$/i.exec(value('--sql') || '')?.[1]);
      events().filter(event => !id || event.id === id).slice(-(Number(value('--last')) || 300)).forEach(json);
    }
  } else if (command === 'send') {
    const separator = args.indexOf('--');
    const from = value('--name') || value('--from') || 'operator';
    const delivered = args.slice(0, separator).filter(arg => arg.startsWith('@')).map(arg => arg.slice(1));
    const event = {
      id: (events().at(-1)?.id || 0) + 1, type: 'message', instance: from, ts: new Date().toISOString(),
      data: { from, sender_kind: value('--name') ? 'instance' : 'external', scope: 'mentions',
        text: args[separator + 1], thread: value('--thread'), intent: value('--intent'), delivered_to: delivered },
    };
    appendFileSync(file, JSON.stringify(event) + '\n');
    json({ ok: true, event_id: event.id, delivered_to: delivered });
  } else {
    process.stderr.write(`Unexpected HCOM command in closure fixture: ${command}\n`);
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
    for await (const line of lines) {
      if (line.includes('"listening":')) return child;
    }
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

test('a listening member keeps an orbit-shaped board live; explicit closure survives restart and roster loss', { timeout: 20000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'starling-swarm-end-'));
  let bridge;
  t.after(async () => { await stopBridge(bridge); rmSync(root, { recursive: true, force: true }); });
  for (const file of ['starling', 'adapter', 'bridge', 'ui', 'git']) cpSync(join(source, file), join(root, file), { recursive: true });
  const runtime = join(root, 'runtime');
  const hcomDir = join(runtime, 'hcom-state');
  const rosterFile = join(hcomDir, 'fixture-roster.json');
  const eventsFile = join(hcomDir, 'fixture-events.jsonl');
  const directory = join(root, swarm);
  mkdirSync(directory);
  mkdirSync(hcomDir, { recursive: true });
  mkdirSync(join(runtime, 'bin'), { recursive: true });
  writeFileSync(join(runtime, 'bin/hcom'), `#!/usr/bin/env node\n(${hcomFixture})();\n`, { mode: 0o755 });
  writeFileSync(join(runtime, 'swarms.json'), JSON.stringify({ swarms: { [swarm]: {
    id: swarm, directory, roomFile: join(directory, 'PROJECT_ROOM.md'), label: 'Closure fixture',
    goal: 'Validate the research board', handles: ['moth', 'rook', 'tern'],
  } } }));
  const room = [
    '# Closure fixture', '## Goal', 'Validate the research board', '## Work',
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
  ].join('\n');
  writeFileSync(join(directory, 'PROJECT_ROOM.md'), room);
  const roster = ['moth', 'rook', 'tern'].map((name, index) => ({
    name: `${swarm}-${name}`, base_name: name, directory, tag: swarm, tool: index === 0 ? 'claude' : 'codex',
    created_at: 100 + index, status: 'listening', session_id: `session-${name}`, status_age_seconds: 0,
  }));
  writeFileSync(rosterFile, JSON.stringify(roster));
  const journal = [
    { id: 1, type: 'message', instance: 'rook', data: { from: 'rook', intent: 'inform', text: 'Independent parser receipt', delivered_to: ['moth'] } },
    { id: 2, type: 'message', instance: 'moth', data: { from: 'moth', intent: 'inform', text: 'Independent receipt validation', delivered_to: ['rook'] } },
    ...roster.map((member, i) => ({ id: i + 3, type: 'life', instance: member.base_name,
      data: { action: 'stopped', snapshot: { created_at: i === 2 ? 99 : member.created_at, session_id: member.session_id } } })),
  ].map(event => ({ ...event, ts: `2026-12-01T00:00:0${event.id}Z` }));
  const journalText = journal.map(event => JSON.stringify(event)).join('\n') + '\n';
  writeFileSync(eventsFile, journalText);
  writeFileSync(join(runtime, 'journal-stream.jsonl'), journalText);

  const port = String(await freePort());
  const env = { PATH: process.env.PATH, STARLING_PORT: port, STARLING_SWARM_ENDS_FILE: join(runtime, 'swarm-ends.json') };
  const get = path => fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(5000) });
  const snapshot = async () => {
    const res = await get(`/api/snapshot?swarm=${swarm}&refresh=1`);
    assert.equal(res.status, 200);
    return res.json();
  };
  const run = async (...args) => JSON.parse((await exec(process.execPath, ['starling', ...args], { cwd: root, env, timeout: 8000 })).stdout);
  bridge = await startBridge(root, env);
  const before = await snapshot();
  assert.equal(before.stage.lifecycle?.state, 'live');
  assert.deepEqual(before.stage.agents.map(a => a.state).sort(), ['disconnected', 'disconnected', 'listening']);
  const summary = before.stage.summary;
  assert.deepEqual([summary.total, summary.done, summary.review, summary.todo, summary.pct], [10, 2, 6, 2, 69]);

  const receipt = await run('end', '--swarm', swarm, '--reason', 'Research session ended');
  assert.equal(receipt.ended, true);
  assert.ok(Number(receipt.journal.eventId) > 5);
  assert.ok(receipt.stillRunning.some(member => member.handle === 'tern' && member.state === 'listening'));
  const after = await snapshot();
  assert.equal(after.stage.lifecycle.state, 'ended');
  assert.equal(after.stage.ams.phase, 'ended');
  const final = after.stage.summary;
  assert.deepEqual([final.total, final.done, final.closed, final.unverified, final.notStarted, final.pct], [10, 2, 8, 6, 2, 20]);
  assert.equal(final.settled, true);
  const settled = new Map(after.stage.board.map(card => [card.id, card]));
  for (const card of before.stage.board) {
    const result = settled.get(card.id);
    if (card.lane === 'done') {
      assert.equal(result.lane, 'done');
      assert.equal(result.verifiedBy, card.verifiedBy);
    } else {
      assert.equal(result.lane, 'closed');
      assert.equal(result.closedAs, card.lane === 'todo' ? 'not-started' : 'unverified');
      assert.equal(result.closedFrom, card.lane);
      assert.equal(result.verifiedBy, null);
    }
  }
  assert.ok(after.stage.timeline.every(beat => (beat.boardAt || []).every(card => card.lane !== 'closed')));
  const duplicate = await run('end', '--swarm', swarm, '--reason', 'Duplicate close');
  assert.equal(duplicate.alreadyEnded, true);
  assert.equal(readFileSync(eventsFile, 'utf8').split('SWARM-END:').length - 1, 1);

  await stopBridge(bridge);
  writeFileSync(rosterFile, '[]');
  const offline = await run('status', '--swarm', swarm, '--json');
  assert.deepEqual(offline.board, after.stage.board);
  bridge = await startBridge(root, env);
  const restarted = await snapshot();
  assert.deepEqual(restarted.stage.agents, []);
  assert.equal(restarted.stage.lifecycle.state, 'ended');
  assert.deepEqual(restarted.stage.summary, after.stage.summary);
  assert.deepEqual(restarted.stage.board, after.stage.board);

  // The initial stream snapshot must serialize the same archived state as HTTP and offline status.
  const stream = await get('/api/stream');
  assert.equal(stream.status, 200);
  const reader = stream.body.getReader();
  const decoder = new TextDecoder();
  try {
    let buffer = '';
    let payload;
    while (!payload) {
      const chunk = await reader.read();
      assert.equal(chunk.done, false);
      buffer += decoder.decode(chunk.value, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop();
      for (const frame of frames) {
        if (frame.startsWith('event: snapshot\n')) payload = /^data: (.*)$/m.exec(frame)?.[1];
      }
    }
    const frame = JSON.parse(payload);
    const streamed = frame.swarms.find(entry => entry.id === swarm).stage;
    assert.equal(streamed.lifecycle.state, 'ended');
    assert.deepEqual(streamed.board, after.stage.board);
  } finally {
    await reader.cancel();
  }
});


test('owned threads stay on the originating swarm when an outside judge enters', t => {
  const root = mkdtempSync(join(tmpdir(), 'starling-thread-owner-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const runtimeDir = join(root, 'runtime');
  mkdirSync(runtimeDir);
  const projects = { swarmend: 'work/session-end', swarmfilm: 'film/swarm-riding', orbit: 'orbit_planner' };
  const dirs = Object.fromEntries(Object.entries(projects).map(([id, folder]) => [id, join(root, folder)]));
  for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true });
  writeFileSync(join(runtimeDir, 'swarms.json'), JSON.stringify({ swarms: Object.fromEntries(
    Object.entries(dirs).map(([id, directory]) => [id, { directory }]),
  ) }));
  const bird = (name, tag) => ({ name, base_name: name, directory: dirs[tag] || root, tag, tool: 'claude' });
  const roster = [bird('lead', 'starling'), bird('worker', 'swarmend'), bird('judge', 'swarmfilm'), bird('kiri', 'orbit')];
  const message = (id, from, recipients, thread) => ({
    id, instance: from, type: 'message', data: { from, delivered_to: recipients, thread, intent: 'request', text: 'Review requested' },
  });
  // This is the reported shape: the delivery target belongs to the film roster,
  // but both the judge request and any return message belong to session-end.
  const outsideJudge = message(6, 'lead', ['judge'], 'session-end');
  const outsideVerdict = message(7, 'judge', ['lead'], 'session-end-phantom');
  outsideVerdict.data.intent = 'inform';
  const filmOpener = message(1, 'lead', ['judge'], 'film-cut-v2');
  const filmFollowup = message(5, 'lead', ['worker'], 'film-cut-v2');
  const orbit = message(4, 'kiri', [], 'orbit-wave7b');
  const ambiguous = message(2, 'lead', ['worker', 'judge'], 'shared-room');
  const sharedFollowup = message(3, 'lead', ['judge'], 'shared-room');
  const result = partitionSwarmSessions({
    rootDir: root, runtimeDir, roster,
    events: [outsideVerdict, outsideJudge, filmFollowup, filmOpener, orbit, ambiguous, sharedFollowup],
  });
  const scopedIds = Object.fromEntries(result.descriptors.map(d => [d.id, d.events.map(event => event.id).sort((a, b) => a - b)]));
  assert.deepEqual(scopedIds, { starling: [], swarmend: [2, 6, 7], swarmfilm: [1, 2, 3, 5], orbit: [4] });

  // Fast SSE uses the same map and can learn a new thread before the next snapshot.
  const route = event => swarmsForMessageEvent(event, result.handleToSwarm, result.knownSwarmIds, 'starling', result.threadRouting);
  assert.deepEqual(route(outsideJudge), ['swarmend']);
  assert.deepEqual(route(filmFollowup), ['swarmfilm']);
  assert.deepEqual(route(message(8, 'lead', ['judge'], 'orbit-wave')), ['orbit']);
  assert.deepEqual(route(message(9, 'worker', ['judge'], null)), ['swarmfilm']);
  const liveOpener = message(10, 'lead', ['worker'], 'new-review-thread');
  rememberThreadOrigin(liveOpener, result.threadRouting, result.handleToSwarm);
  const liveFollowup = message(11, 'lead', ['judge'], 'new-review-thread');
  rememberThreadOrigin(liveFollowup, result.threadRouting, result.handleToSwarm);
  assert.deepEqual(route(liveFollowup), ['swarmend']);

  const known = new Set(['starling', 'work', 'work-beta']);
  assert.deepEqual(swarmsForMessageEvent(message(12, 'lead', ['judge'], 'work-beta-proof'), result.handleToSwarm, known), ['work-beta']);
});


test('a committed script round archives candidates without reassigning a CLI Work row or closing a later revision', () => {
  const thread = 'film-script-v2';
  const idByHandle = new Map(['lead', 'hone', 'riko', 'judge'].map(name => [name, `film/${name}`]));
  const message = (id, from, to, text, meta = {}) => ({
    id, instance: from, type: 'message', data: { from, delivered_to: to, text, thread, intent: 'inform', ...meta },
  });
  const work = [
    { task: 'Fix Starling: lead identity, sender, labels and card owners', owner: 'lead', state: 'done', artifact: 'starling, bridge/live-starling-server.mjs' },
    { task: 'Script v2: practical how-to, drafted apart', owner: '@hone, @riko', state: 'done #6', artifact: 'script/v2-candidate-hone.md, script/v2-candidate-riko.md' },
    { task: 'Script v2 outside judge', owner: '@judge', state: 'done #6', artifact: 'review/judge-script-v2.md' },
  ];
  const events = [
    message(1, 'lead', ['hone'], '[phase: explore] DECOUPLED EXPLORATION. Draft the practical script.', { intent: 'request' }),
    message(2, 'lead', ['riko'], '[phase: explore] DECOUPLED EXPLORATION. Draft the film script with examples such as ./starling up --task and ./starling ask.', { intent: 'request' }),
    message(3, 'hone', ['lead'], 'CANDIDATE: Explain each step with a real example. Draft: film/swarm-riding/script/v2-candidate-hone.md.'),
    message(4, 'riko', ['lead'], 'CANDIDATE: Match every command to its Flock Stage result. Draft: film/swarm-riding/script/v2-candidate-riko.md.', { intent: 'ack', reply_to: '2' }),
    message(5, 'lead', ['judge'], '[phase: judge] INDEPENDENT JUDGE REVIEW\n[artifact: film/swarm-riding/script/final-v2.md]\nRead the merged script and check the examples.', { intent: 'request' }),
    message(6, 'judge', ['lead'], '[artifact: film/swarm-riding/script/final-v2.md]\nVERDICT: ACCEPT — verified both drafts were integrated and the commands parse.', { reply_to: '5' }),
    message(7, 'lead', ['hone', 'riko'], '[phase: prove] COUPLED EXECUTION\nCommitted Candidate: script/final-v2.md (r2, judge ACCEPT #6)', { intent: 'request' }),
  ];
  const project = (journal, rows = work) => distillBoardCards({ events: journal, idByHandle, room: { work: rows }, maxCards: Number.MAX_SAFE_INTEGER });
  const current = project(events);
  const bridge = current.find(card => card.title === 'Live Bridge');
  assert.ok(bridge);
  assert.equal(bridge.lane, 'review', 'the unrelated CLI row still lacks a receipt');
  assert.equal(bridge.ownerId, 'film/lead', 'the candidate cannot replace ownership of the CLI row');
  assert.deepEqual(bridge.candidates, [], 'command examples cannot put film candidates on the CLI work');

  const script = current.find(card => card.lane === 'done' && card.ownerId === 'film/hone');
  assert.ok(script, 'the accepted script has one verified Work row');
  for (const seq of [3, 4]) {
    const candidate = current.find(card => card.candidates?.some(item => item.seq === seq));
    assert.ok(candidate, `preserve candidate #${seq}`);
    assert.ok(candidate.id === script.id || (candidate.lane === 'cancelled' && candidate.mergedInto === script.id),
      `candidate #${seq} belongs to the accepted script or a card merged into it`);
  }
  const past = distillVisualBeats(events, { idByHandle, boardCards: JSON.parse(JSON.stringify(current)), maxBeats: 30 });
  for (const seq of [3, 4]) {
    const frame = past.find(beat => beat.seq === seq);
    assert.ok(frame?.boardAt.some(card => card.candidates?.some(item => item.seq === seq) && card.lane === 'review'),
      `the pre-acceptance replay still shows candidate #${seq} in review`);
  }

  const next = [message(8, 'lead', ['riko'], '[phase: explore] [task: Mobile tutorial] [artifact: film/swarm-riding/script/mobile.md] Draft a separate tutorial.', { intent: 'request' }),
    message(9, 'riko', ['lead'], 'CANDIDATE: A mobile-first sequence. Draft: film/swarm-riding/script/mobile.md.', { reply_to: '8' })];
  const twoRounds = project([...events, ...next]);
  assert.ok(twoRounds.some(card => card.lane === 'review' && card.candidates?.some(item => item.seq === 9)),
    'the closed desktop round cannot retire a candidate from a newer round');
});

test('an accepted deliverable cannot close a different AMS slice that shares its thread', () => {
  const idByHandle = new Map(['lead', 'writer', 'editor', 'judge'].map(name => [name, `film/${name}`]));
  const event = (id, from, to, text, extra = {}) => ({ id, type: 'message', instance: from,
    data: { from, delivered_to: [to], text, thread: 'film-build', intent: 'request', ...extra } });
  const events = [
    event(31, 'lead', 'writer', '[phase: prove] [task: Write shot outline] [artifact: script/outline.md]\nCommitted Candidate: outline.md'),
    event(32, 'lead', 'editor', '[phase: prove] [task: Remove captions] [artifact: out/clip.mp4]\nCommitted Candidate: clip.mp4'),
    event(33, 'lead', 'judge', '[phase: judge] INDEPENDENT JUDGE REVIEW\n[artifact: out/clip.mp4]\nCheck caption removal.'),
    event(34, 'judge', 'lead', '[artifact: out/clip.mp4]\nVERDICT: ACCEPT — the delivered clip has no captions.', { intent: 'inform', reply_to: '33' }),
  ];
  const current = distillBoardCards({ events, idByHandle, maxCards: Number.MAX_SAFE_INTEGER });
  const outline = current.find(card => card.id.startsWith('post-31.'));
  assert.ok(['todo', 'doing', 'review'].includes(outline?.lane), 'the outline still awaits its own evidence');
  assert.ok(current.some(card => card.lane === 'done' && card.verifiedBy === 'film/judge'), 'the independently reviewed clip still reaches Done');
});

test('swarm-end refuses to wipe corrupt swarm-ends.json, locks concurrent writes, and writes mode 0600', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'starling-swarm-end-corrupt-'));
  const endsFile = join(dir, 'swarm-ends.json');
  const prev = process.env.STARLING_SWARM_ENDS_FILE;
  process.env.STARLING_SWARM_ENDS_FILE = endsFile;
  t.after(() => {
    if (prev === undefined) delete process.env.STARLING_SWARM_ENDS_FILE;
    else process.env.STARLING_SWARM_ENDS_FILE = prev;
    rmSync(dir, { recursive: true, force: true });
  });

  // Corrupt JSON must throw on load, save, and reopen without touching the file on disk.
  const corrupt = '{"swarms":{"keep":{"swarm":"keep","endedAt":"2026-12-01T00:00:00Z"}';
  writeFileSync(endsFile, corrupt);
  assert.throws(() => loadSwarmEnds(dir), SyntaxError);
  assert.throws(() => saveSwarmEnd(dir, { swarm: 'new-one', endedAt: '2026-12-02T00:00:00Z', board: [] }), SyntaxError);
  assert.throws(() => reopenSwarmEnd(dir, 'keep', { reason: 'undo' }), SyntaxError);
  assert.equal(readFileSync(endsFile, 'utf8'), corrupt, 'corrupt swarm-ends.json bytes are preserved');

  // Non-object JSON must also fail closed.
  writeFileSync(endsFile, '["not-an-object"]');
  assert.throws(() => loadSwarmEnds(dir), SyntaxError);
  assert.throws(() => saveSwarmEnd(dir, { swarm: 'new-one', endedAt: '2026-12-02T00:00:00Z', board: [] }), SyntaxError);
  assert.equal(readFileSync(endsFile, 'utf8'), '["not-an-object"]');

  // Clean start + concurrent child writers must preserve both records under the lockfile.
  rmSync(endsFile);
  assert.deepEqual(loadSwarmEnds(dir), { swarms: {}, history: [] });
  const moduleUrl = new URL('../bridge/swarm-end.mjs', import.meta.url).href;
  const writeChild = id => exec(process.execPath, [
    '--input-type=module', '-e',
    `import { saveSwarmEnd } from ${JSON.stringify(moduleUrl)}; saveSwarmEnd(${JSON.stringify(dir)}, { swarm: ${JSON.stringify(id)}, endedAt: '2026-12-02T00:00:00Z', board: [] });`,
  ], { env: { ...process.env, STARLING_SWARM_ENDS_FILE: endsFile } });
  await Promise.all([writeChild('alpha'), writeChild('beta')]);
  const stored = loadSwarmEnds(dir);
  assert.deepEqual(Object.keys(stored.swarms).sort(), ['alpha', 'beta']);
  assert.equal(statSync(endsFile).mode & 0o777, 0o600);
});

test('journalLifecycle classifies only the first non-empty line, never quoted SWARM-END or SWARM-REOPEN', () => {
  const reopenQuotingEnd = [{
    id: 10, type: 'message', ts: '2026-12-01T00:00:10Z',
    data: { from: 'lead', text: 'SWARM-REOPEN: resuming work\nQuoted:\nSWARM-END: paused earlier' },
  }];
  assert.deepEqual(journalLifecycle(reopenQuotingEnd), {
    kind: 'reopen', eventId: 10, from: 'lead', reason: 'resuming work', ts: '2026-12-01T00:00:10Z',
  });

  const endQuotingReopen = [{
    id: 11, type: 'message', ts: '2026-12-01T00:00:11Z',
    data: { from: 'lead', text: '\nSWARM-END: complete [swarm: demo]\r\nPrior:\r\nSWARM-REOPEN: old' },
  }];
  assert.deepEqual(journalLifecycle(endQuotingReopen), {
    kind: 'end', eventId: 11, from: 'lead', reason: 'complete', ts: '2026-12-01T00:00:11Z',
  });

  assert.equal(journalLifecycle([{ id: 12, type: 'message', data: { from: 'lead', text: 'Note:\nSWARM-END: quoted' } }]), null);

  // An id-less trailing message must not overwrite a valid eventId.
  const trailingNoId = [
    { id: 15, type: 'message', ts: '2026-12-01T00:00:15Z', data: { from: 'lead', text: 'SWARM-END: done' } },
    { type: 'message', ts: '2026-12-01T00:00:16Z', data: { from: 'lead', text: 'SWARM-REOPEN: missing id' } },
  ];
  assert.deepEqual(journalLifecycle(trailingNoId), {
    kind: 'end', eventId: 15, from: 'lead', reason: 'done', ts: '2026-12-01T00:00:15Z',
  });
});
