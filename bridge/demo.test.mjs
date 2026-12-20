// `./starling demo` (release V1): the real board plays a recorded swarm on a machine with only Node.
// Run: node bridge/demo.test.mjs
//   DEMO_FIXTURE_SCAN=<file> node bridge/demo.test.mjs   scans one fixture only; exit 1 when it leaks.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = join(ROOT, 'bridge', 'demo-fixture.json');
const SELF = fileURLToPath(import.meta.url);

// ---- The scrub check. Every private word is assembled at run time, so this file names none itself.
const j = (...parts) => parts.join('');
const PRIVATE_WORDS = [
  j('ano', 'vosel'), j('novo', 'selov'), j('fore', 'syn'), j('swe', 'at'), j('ar', 'sh'),
  // Swarm ids and bird handles of real swarms run on the machine this was built on.
  j('agent', 'swarms'), j('swarm', 'film'), j('swarm', 'blog'), j('top', '100'), j('mm', 'of'), j('judge', 'tmp'),
  j('sedemo', 'two'), j('swarm', 'end'), j('coun', 'cil'), j('claude', 'lead'), j('codex', 'lead'), j('big', 'boss'),
  ...'mi.ko hu.la do.ve pi.ca na.se lu.to la.na gu.ru la.be ni.da ze.no ve.ga ori.on ho.ne ri.ko ru.mi lo.zi'.split(' ').map(w => w.replace('.', '')),
];
const LEAKS = [
  ['home path', /(?:^|[^\w.])\/(?:Users|home)\/(?!Shared\/)[A-Za-z0-9._-]+/],
  ['home shorthand', /(?:^|[\s"'`(])~\/[A-Za-z0-9._-]/],
  ['email address', /[\w.+-]+@[\w-]+\.[a-z]{2,}/i],
  ['provider key', /\b(?:sk-(?:ant-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})/],
  ['bearer token', /\bBearer\s+[A-Za-z0-9._~+/-]{16,}/i],
  ['long hex secret', /\b[a-f0-9]{32,}\b/i],
  ['long opaque token', /\b[A-Za-z0-9+/_-]{40,}={0,2}/],
  ['session id', /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i],
  ['private word', new RegExp(`\\b(?:${PRIVATE_WORDS.join('|')})\\b`, 'i')],
];

export function fixtureLeaks(text) {
  const hits = [];
  String(text).split('\n').forEach((line, i) => {
    for (const [kind, re] of LEAKS) {
      const m = re.exec(line);
      if (m) hits.push(`line ${i + 1}: ${kind}: ${m[0].trim().slice(0, 60)}`);
    }
  });
  return hits;
}

if (process.env.DEMO_FIXTURE_SCAN) {
  const hits = fixtureLeaks(readFileSync(process.env.DEMO_FIXTURE_SCAN, 'utf8'));
  if (hits.length) {
    console.error(`DEMO_FIXTURE_LEAKS ${hits.length}\n${hits.join('\n')}`);
    process.exit(1);
  }
  console.log('DEMO_FIXTURE_CLEAN');
  process.exit(0);
}

const { buildDemoSnapshot, compileFixture, demoPorts, extractClientHtml, loadFixture, runDemoCli, startDemo, stateAt } = await import('./demo-server.mjs');
const { traveledDiscoveries } = await import('../adapter/findings.mjs');

// 1. The fixture is clean, and the check is not blind: a planted copy fails it (counterfactual).
{
  assert.deepEqual(fixtureLeaks(readFileSync(FIXTURE, 'utf8')), [], 'demo fixture leaks private material');
  const dir = mkdtempSync(join(tmpdir(), 'starling-demo-scrub-'));
  try {
    const original = readFileSync(FIXTURE, 'utf8');
    const home = ['', 'Users', 'someone', 'notes'].join('/');
    const planted = {
      'home path': original.replace('src/sync/queue.ts', `${home}/src/sync/queue.ts`),
      'provider key': original.replace('18 tests pass', `18 tests pass ${j('sk', '-ant-')}${'Q7x'.repeat(10)}`),
      'private word': original.replace('"kavi"', `"${PRIVATE_WORDS[0]}"`),
    };
    const clean = spawnSync(process.execPath, [SELF], { env: { ...process.env, DEMO_FIXTURE_SCAN: FIXTURE }, encoding: 'utf8' });
    assert.equal(clean.status, 0, clean.stderr);
    for (const [kind, text] of Object.entries(planted)) {
      assert.notEqual(text, original, `planting a ${kind} changed nothing`);
      const file = join(dir, `planted-${kind.replace(/\s/g, '-')}.json`);
      writeFileSync(file, text);
      const run = spawnSync(process.execPath, [SELF], { env: { ...process.env, DEMO_FIXTURE_SCAN: file }, encoding: 'utf8' });
      assert.equal(run.status, 1, `the scrub check passed a fixture with a planted ${kind}`);
      assert.match(run.stderr, new RegExp(kind), run.stderr);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// 1b. The port follows the environment (P1 #15751), and never takes the bridge's.
{
  assert.deepEqual(demoPorts({}), { port: 4397, strict: false, live: 4399, source: 'default' });
  assert.deepEqual(demoPorts({ STARLING_PORT: '4561' }), { port: 4559, strict: false, live: 4561, source: 'STARLING_PORT - 2' });
  assert.deepEqual(demoPorts({ STARLING_PORT: '4561', STARLING_DEMO_PORT: '5050' }), { port: 5050, strict: true, live: 4561, source: 'STARLING_DEMO_PORT' });
  assert.deepEqual(demoPorts({ STARLING_PORT: 'abc', STARLING_DEMO_PORT: '99999' }), { port: 4397, strict: false, live: 4399, source: 'default' });
  await assert.rejects(startDemo({ port: 4561, livePort: 4561, strictPort: true }), /belongs to the live bridge \(STARLING_PORT\)/);
  // In process: with only STARLING_PORT set, the demo serves at STARLING_PORT - 2 and prints that URL.
  const { createServer } = await import('node:net');
  const free = await new Promise(ok => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const lines = [];
  const log = console.log;
  console.log = (...a) => lines.push(a.join(' '));
  let demo;
  try { demo = await runDemoCli(['--no-open', '--once', '--speed', '50'], { STARLING_PORT: String(free + 2) }); }
  finally { console.log = log; }
  try {
    assert.equal(demo.port, free, lines.join('\n'));
    assert.ok(lines.some(l => l === `Starling demo: http://127.0.0.1:${free}/`), lines.join('\n'));
    assert.ok(lines.some(l => /scripted demo replay/.test(l)), lines.join('\n'));
  } finally {
    process.removeAllListeners('SIGINT');
    process.removeAllListeners('SIGTERM');
    await demo.close();
  }
}

// 2. The page is the live bridge's page, filled in, never a fork.
{
  const source = readFileSync(join(ROOT, 'bridge', 'live-starling-server.mjs'), 'utf8');
  const { html, version } = extractClientHtml(source, 'tok123');
  assert.match(html, /<meta name="starling-token" content="tok123">/);
  assert.ok(html.includes(`content="${version}"`) && source.includes(`const UI_VERSION = '${version}'`));
  assert.match(html, /<script type="module" src="\/ui\/cockpit-client\.mjs"><\/script>/);
  assert.ok(!html.includes('${'), 'unfilled interpolation in the demo page');
  // P1 #15751: the label matches the README and preview ("scripted demo replay"), and the badge sits in
  // the free top-left of the HUD row: below it at 901-1100 px, where the centred goal pill comes close;
  // one line under 380 px. (A browser check measured no overlap from 320 to 1440 px.)
  assert.match(html, /<div id="starling-demo-badge" role="status">Scripted demo replay<span>Nothing is running · \.\/starling up<\/span><\/div>/);
  assert.ok(!/Recorded demo/.test(html));
  assert.match(html, /@media \(max-width:1100px\) and \(min-width:901px\)\{#starling-demo-badge\{top:62px\}\}/);
  assert.match(html, /@media \(max-width:379px\)\{#starling-demo-badge span\{display:none\}\}/);
  assert.match(html, /<meta name="starling-demo" content="recorded">/, 'the client reads this to say Replay, not Live');
  const client = readFileSync(join(ROOT, 'ui', 'cockpit-client.mjs'), 'utf8');
  assert.match(client, /meta\[name="starling-demo"\]/, 'the client no longer looks for the demo marker');
}

// 3. The recording tells the whole loop through the real adapter: explore apart, a claimed help
//    request, a handoff with facts, a judge REJECT then ACCEPT with a counterfactual, a rider alert,
//    an automatic help card for a silent bird, a merge to main.
{
  const compiled = compileFixture(loadFixture(), Date.parse('2026-01-01T00:00:00Z'));
  const atStart = buildDemoSnapshot(compiled, 0);
  assert.equal(atStart.stage.board.length, 0, 'the board starts empty: the lead has not split the goal yet');
  const exploring = buildDemoSnapshot(compiled, 8);
  assert.ok(exploring.stage.agents.filter(a => a.state === 'active').length >= 3, 'birds explore apart');
  assert.ok(exploring.stage.agents.some(a => (a.children || []).length >= 2), 'a bird hatches native subagents');
  const asked = buildDemoSnapshot(compiled, 12);
  assert.equal(asked.stage.room.openRequests[0]?.status, 'open');
  assert.ok(asked.stage.agents.some(a => a.state === 'blocked'), 'the asker waits, visibly');
  // The help board (H1) through the bridge's own stalls.mjs / swarm-work.mjs: a bird escalates to
  // the rider; a bird that shows Working but goes silent gets a help card the queue gives a peer.
  const lineAt = pick => loadFixture().script.find(pick).at;
  const rider = buildDemoSnapshot(compiled, lineAt(l => l.rider));
  const riderCard = rider.stage.board.find(c => c.workType === 'human');
  assert.equal(riderCard?.label, 'Product call for the rider: when one device deletes a paragraph that…');
  assert.equal(rider.stage.work.requests.find(r => r.type === 'human').state, 'open');
  const stalled = buildDemoSnapshot(compiled, lineAt(l => l.quiet) + 0.5);
  assert.match(stalled.stage.stalls[0]?.text || '', /@remo shows Working but has sent no sign of life for 12m/);
  const stallHelp = stalled.stage.work.requests.find(r => r.stall);
  assert.deepEqual([stallHelp.requestedBy, stallHelp.state, stallHelp.assignedTo], ['remo', 'claimed', 'kavi'], 'the queue gives the stall help to an idle peer');
  assert.deepEqual(stalled.stage.board.filter(c => c.workType).map(c => [c.label, c.lane]), [['Product call for the rider: when one device deletes a paragraph that…', 'todo'], ['Help · @remo', 'doing']]);
  assert.equal(buildDemoSnapshot(compileFixture(loadFixture(), Date.parse('2026-02-01T00:00:00Z')), lineAt(l => l.quiet) + 1).stage.work.requests.find(r => r.stall).id, stallHelp.id, 'work ids are the same in every replay, never random');
  const resumed = buildDemoSnapshot(compiled, lineAt(l => l.riderDone));
  assert.deepEqual(resumed.stage.stalls, [], 'the stall clears when the bird reports again');
  assert.deepEqual(resumed.stage.work.requests.map(r => r.state), ['done', 'done']);
  assert.equal(resumed.stage.board.filter(c => c.workType).length, 0, 'answered help and the acknowledged rider alert leave the board');
  // M1: birds share what they found. remo's GUESS rides on the Merge conflicts card and does not
  // retire it; kavi's FINDING carries evidence and a doubt on the storage card, and tula's later
  // handoff cites it by event id, so that discovery traveled. "Whom to ask" comes from what birds did.
  const guessAt = lineAt(l => /^GUESS:/.test(l.msg?.text || ''));
  const guessed = buildDemoSnapshot(compiled, guessAt).stage.board.find(c => c.thread === 'conflicts');
  assert.equal(guessed.lane, 'doing', 'a shared guess does not answer or retire the card');
  assert.deepEqual(guessed.findings.map(f => [f.kind, f.by]), [['guess', 'remo']]);
  const foundAt = lineAt(l => /^FINDING:/.test(l.msg?.text || ''));
  const storage = buildDemoSnapshot(compiled, foundAt).stage.board.find(c => c.thread === 'storage');
  assert.equal(storage.findings[0].kind, 'finding');
  assert.match(storage.findings[0].evidence, /test\/storage\.spec\.ts/);
  assert.match(storage.findings[0].doubt, /never installed/);
  const story = stateAt(compiled, compiled.end).events;
  const traveled = traveledDiscoveries(story);
  assert.deepEqual([traveled.findings, traveled.traveled, traveled.guesses], [1, 1, 1]);
  assert.deepEqual(traveled.items.find(i => i.kind === 'finding').traveledTo, ['tula']);
  const whoRows = buildDemoSnapshot(compiled, compiled.end).model.who;
  assert.ok(whoRows.find(r => r.handle === 'kavi').findings.some(f => f.kind === 'finding'));
  assert.ok(whoRows.find(r => r.handle === 'jori').verdicts.some(v => v.verdict === 'REJECT'));
  assert.ok(whoRows.every(r => r.files.length === 0), 'a recording has no git: nobody is credited a file');
  const end = buildDemoSnapshot(compiled, compiled.end);
  const { board, room, timeline, agents } = end.stage;
  assert.equal(agents.length, 5);
  assert.equal(agents.filter(a => a.isLead).length, 1);
  assert.deepEqual(new Set(agents.map(a => a.provider)), new Set(['Claude Code', 'Codex', 'Antigravity']));
  assert.ok(board.length >= 4 && board.every(c => c.lane === 'done'), `every card ends Done: ${board.map(c => `${c.title}:${c.lane}`)}`);
  assert.equal(end.stage.summary.pct, 100);
  assert.equal(end.stage.lifecycle.complete, true, 'a settled board with a claimed, answered help request is complete');
  const help = room.openRequests[0];
  assert.ok(help.claimedBy && help.claimedBy !== help.from, 'the help request is claimed by a peer');
  assert.match(room.handoffs[0].nextAction, /persist/);
  const judged = board.find(c => c.objections?.length && c.counterfactuals);
  assert.ok(judged, 'a card carries the judge REJECT and the counterfactual');
  assert.match(judged.objections[0].reason, /REJECT|drops the edit/);
  assert.equal(judged.verifiedBy, agents.find(a => a.id.endsWith('/jori')).id, 'the outside judge accepted it');
  const kinds = new Set(timeline.map(b => b.beatKind));
  for (const k of ['help', 'claim', 'handoff', 'finding', 'counterfactual', 'verified']) assert.ok(kinds.has(k), `beat ${k} missing: ${[...kinds]}`);
  const merged = loadFixture().script.find(l => l.msg?.ref === 'merged');
  assert.match(merged.msg.text, /into main/);
  assert.ok(end.stage.agents.every(a => a.state === 'listening'), 'the story ends with birds waiting for work, never an inferred "done"');
}

// 4. Acceptance: a fresh machine. PATH has no hcom, claude or codex; HOME is empty and stays empty;
//    the CLI serves birds and cards from /api/snapshot within 30 s, never on the live bridge's port.
//    It runs from a copy of the code it needs (a fresh clone: no runtime/), so "the demo wrote
//    nothing" is proved on files only the demo could touch, even while a live bridge rewrites
//    this checkout's runtime/.
const get = (port, path) => new Promise((ok, fail) => {
  const req = request({ host: '127.0.0.1', port, path, method: 'GET' }, res => {
    let body = '';
    res.on('data', d => { body += d; });
    res.on('end', () => ok({ status: res.statusCode, body, type: res.headers['content-type'] }));
  });
  req.on('error', fail);
  req.setTimeout(3000, () => req.destroy(new Error('timeout')));
  req.end();
});
const post = (port, path) => new Promise((ok, fail) => {
  const req = request({ host: '127.0.0.1', port, path, method: 'POST', headers: { 'content-type': 'application/json' } }, res => {
    res.resume();
    res.on('end', () => ok(res.statusCode));
  });
  req.on('error', fail);
  req.end('{"target":"x","body":"hi"}');
});
function listing(dir) {
  if (!existsSync(dir)) return null;
  const out = [];
  const walk = d => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p); else out.push(`${p}:${st.size}:${st.mtimeMs}`);
    }
  };
  walk(dir);
  return out.sort().join('\n');
}
{
  const home = mkdtempSync(join(tmpdir(), 'starling-demo-home-'));
  const env = { PATH: '/usr/bin:/bin', HOME: home, TMPDIR: tmpdir() };
  for (const tool of ['hcom', 'claude', 'codex']) {
    const found = spawnSync('/bin/sh', ['-c', `command -v ${tool}`], { env, encoding: 'utf8' });
    assert.notEqual(found.status, 0, `${tool} is still on the stripped PATH: ${found.stdout}`);
  }
  const clone = mkdtempSync(join(tmpdir(), 'starling-demo-clone-'));
  for (const part of ['starling', 'package.json', 'bridge', 'adapter', 'ui']) {
    if (existsSync(join(ROOT, part))) cpSync(join(ROOT, part), join(clone, part), { recursive: true });
  }
  assert.ok(!existsSync(join(clone, 'runtime')), 'the copy starts like a fresh clone');
  const cloneBefore = listing(clone);
  const child = spawn(process.execPath, [join(clone, 'starling'), 'demo', '--no-open', '--port', '0', '--speed', '10'], {
    cwd: home, env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  try {
    const t0 = Date.now();
    let port = null;
    let snap = null;
    while (Date.now() - t0 < 30000) {
      port ??= Number(/http:\/\/127\.0\.0\.1:(\d+)\//.exec(out)?.[1]) || null;
      if (child.exitCode !== null) assert.fail(`demo exited ${child.exitCode}: ${out}`);
      if (port) {
        const res = await get(port, '/api/snapshot').catch(() => null);
        if (res?.status === 200) {
          snap = JSON.parse(res.body);
          if (snap.stage?.agents?.length >= 4 && snap.stage?.board?.length >= 1) break;
        }
      }
      await new Promise(r => setTimeout(r, 200));
    }
    assert.ok(port && port !== 4399, `demo port ${port}`);
    assert.ok(snap?.stage?.agents?.length >= 4, `no birds within 30 s: ${out}`);
    assert.ok(snap.stage.board.length >= 1, 'no cards within 30 s');
    assert.ok(snap.swarms[0].stage.agents.length >= 4, 'the swarm tab carries its stage');
    const page = await get(port, '/');
    assert.equal(page.status, 200);
    assert.match(page.body, /cockpit-client\.mjs/);
    for (const asset of ['/ui/cockpit-client.mjs', '/ui/i18n.mjs', '/ui/flock-stage.mjs', '/ui/swarm-ui.mjs', '/ui/starling.mjs', '/ui/swarm-ui.css']) {
      const res = await get(port, asset);
      assert.equal(res.status, 200, asset);
      if (asset === '/ui/i18n.mjs') assert.match(res.type || '', /application\/javascript/);
    }
    const demoNew = await get(port, '/new');
    assert.equal(demoNew.status, 200, '/new in demo should not 404');
    assert.match(demoNew.type || '', /text\/html/);
    assert.match(demoNew.body, /href="\/"/);
    assert.equal(await post(port, '/api/send'), 403, 'a recording accepts no sends');
    // The live stream sends a snapshot frame first, as the bridge does.
    const frame = await new Promise((ok, fail) => {
      const req = request({ host: '127.0.0.1', port, path: '/api/stream' }, res => {
        let buf = '';
        res.on('data', d => {
          buf += d;
          if (buf.includes('\n\n')) { req.destroy(); ok(buf); }
        });
      });
      req.on('error', err => (err.code === 'ECONNRESET' ? null : fail(err)));
      req.end();
    });
    assert.match(frame, /^event: snapshot\ndata: \{/);
    // The server itself plays the whole recording (stall help, rider alert, merge) without dying.
    let last = null;
    for (const t1 = Date.now(); Date.now() - t1 < 30000;) {
      if (child.exitCode !== null) assert.fail(`demo exited ${child.exitCode} mid-recording: ${out}`);
      const res = await get(port, '/api/snapshot').catch(() => null);
      if (res?.status === 200) last = JSON.parse(res.body);
      if (last?.stage?.lifecycle?.complete && last.stage.work?.requests?.length === 2) break;
      await new Promise(r => setTimeout(r, 200));
    }
    assert.ok(last?.stage?.lifecycle?.complete, `the served recording never completed: ${out}`);
    assert.deepEqual(last.stage.work.requests.map(r => [r.type, r.state]), [['human', 'done'], ['help', 'done']]);
    assert.deepEqual(readdirSync(home), [], 'the demo wrote into HOME');
  } finally {
    child.kill('SIGTERM');
    await new Promise(r => (child.exitCode !== null ? r() : child.once('exit', r)));
  }
  try {
    assert.ok(!existsSync(join(clone, 'runtime')), 'the demo created runtime/');
    assert.equal(listing(clone), cloneBefore, 'the demo wrote into its checkout');
    assert.deepEqual(readdirSync(home), [], 'the demo wrote into HOME (by exit)');
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(clone, { recursive: true, force: true });
  }
}

// 5. The live bridge's port is never taken.
// The live port is passed explicitly: the default comes from STARLING_PORT, which a user may have set.
await assert.rejects(startDemo({ port: 4399, livePort: 4399 }), /live bridge/);
await assert.rejects(startDemo({ port: 4519, livePort: 4519 }), /live bridge/);

// 6. SSE error safety: abrupt TCP socket destruction must not crash the demo server.
{
  const demo = await startDemo({ port: 0, speed: 50, loop: true });
  try {
    const port = demo.port;
    const rawReq = request({ host: '127.0.0.1', port, path: '/api/stream' });
    await new Promise(ok => {
      rawReq.on('response', res => {
        res.once('data', () => {
          rawReq.socket?.destroy(new Error('ECONNRESET'));
          setTimeout(ok, 150);
        });
      });
      rawReq.on('error', () => {});
      rawReq.end();
    });
    // Wait past several 100ms broadcast ticks with the dead socket gone
    await new Promise(r => setTimeout(r, 350));
    const health = await get(port, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(JSON.parse(health.body).ok, true);
  } finally {
    await demo.close();
  }
}

console.log('DEMO_OK');
