import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { autoArchiveSwarmTabs, loadSwarmTabs, snapshotView, swarmOverview, updateSwarmTabs } from '../bridge/swarm-tabs.mjs';
import { saveSwarmEnd } from '../bridge/swarm-end.mjs';

const rootSource = fileURLToPath(new URL('..', import.meta.url));
const exec = promisify(execFile);
const goalStartedAt = '2026-12-04T21:00:00.000Z';
const retired = ['qa-done1', 'qa-done2', 'qa-done3', 'qa-done4', 'qa-done5'];

async function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exit = once(child, 'exit');
  child.kill('SIGTERM');
  await exit;
}
function hcomFixture() {
  const { appendFileSync, readFileSync } = require('node:fs');
  const { join } = require('node:path');
  const [command, ...args] = process.argv.slice(2);
  const read = name => JSON.parse(readFileSync(join(process.env.HCOM_DIR, name), 'utf8'));
  if (command === 'list') console.log(JSON.stringify(read('roster.json')));
  if (command === 'events' && args.includes('--follow')) {
    const owner = process.ppid;
    setInterval(() => { if (owner === 1 || process.ppid !== owner) process.exit(0); }, 1000);
  }
  if (command === 'kill') {
    const row = read('roster.json').find(agent => agent.name === args[0]);
    if (!row?.fixturePid) process.exit(2);
    process.kill(row.fixturePid, 'SIGTERM');
    appendFileSync(join(process.env.HCOM_DIR, 'kills'), row.name + '\n');
    console.log(JSON.stringify({ ok: true, results: [{ result: 'sent', pid: row.fixturePid }] }));
  }
}

async function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'starling-tab-test-'));
  const runtime = join(root, 'runtime');
  const worker = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  let bridge;
  t.after(async () => {
    await Promise.all([stopChild(bridge), stopChild(worker)]);
    rmSync(root, { recursive: true, force: true });
  });
  for (const name of ['starling', 'ui', 'bridge', 'adapter', 'git']) cpSync(join(rootSource, name), join(root, name), { recursive: true });
  const hcomDir = join(runtime, 'hcom-state');
  mkdirSync(hcomDir, { recursive: true });
  mkdirSync(join(runtime, 'bin'));
  writeFileSync(join(runtime, 'bin/hcom'), `#!/usr/bin/env node\n(${hcomFixture})();\n`, { mode: 0o755 });
  const labels = {
    'qa-live': 'Live workshop',
    'qa-end': 'Endable field test',
    'qa-other': 'Separate active swarm',
    ...Object.fromEntries(retired.map((id, index) => [id, `Completed study ${index + 1}`])),
  };
  const swarms = Object.fromEntries(Object.entries(labels).map(([id, label]) => {
    const directory = join(root, id);
    mkdirSync(directory);
    writeFileSync(join(directory, 'PROJECT_ROOM.md'), `# ${label}\n\n## Goal\nVerify ${label}\n`);
    return [id, { id, label, directory, goal: `Verify ${label}`, handles: ['worker'], lead: { provider: 'CLI', handle: 'rider' } }];
  }));
  writeFileSync(join(runtime, 'swarms.json'), JSON.stringify({ defaultSwarmId: 'qa-live', swarms }));
  writeFileSync(join(runtime, 'goal-epochs.json'), JSON.stringify(Object.fromEntries(Object.values(swarms).map(sw => [
    sw.id, { goalKey: sw.goal.toLowerCase(), startedAt: goalStartedAt, gen: 1 },
  ]))));
  writeFileSync(join(hcomDir, 'roster.json'), JSON.stringify(['qa-live', 'qa-end', 'qa-other'].map(id => {
    const base_name = id.slice(3);
    return { base_name, tag: id, name: `${id}-${base_name}`, directory: swarms[id].directory, tool: 'codex',
      status: 'listening', session_id: `session-${id}`, process_bound: id === 'qa-end', ...(id === 'qa-end' ? { fixturePid: worker.pid } : {}),
      created_at: Date.now() / 1000 };
  })));
  for (const swarm of retired) {
    saveSwarmEnd(runtime, {
      swarm, label: labels[swarm], directory: swarms[swarm].directory, goal: swarms[swarm].goal,
      goalKey: swarms[swarm].goal.toLowerCase(), goalStartedAt, goalGen: 1, endedAt: '2026-12-04T21:10:00.000Z',
      endedBy: 'rider', reason: 'Fixture concluded', source: 'operator', eventId: null, eventFence: 0, board: [],
    });
  }
  const listener = createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise(resolve => listener.close(resolve));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('ANTIGRAVITY_')));
  env.STARLING_PORT = String(port);
  const base = `http://127.0.0.1:${port}`;
  let token;
  async function start() {
    bridge = spawn(process.execPath, ['bridge/live-starling-server.mjs'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    bridge.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    const ready = createInterface({ input: bridge.stdout });
    const timer = setTimeout(() => bridge.kill('SIGTERM'), 6000);
    let started = false;
    try {
      for await (const line of ready) {
        if (line.includes('"listening":')) { started = true; break; }
      }
    } finally {
      clearTimeout(timer);
      ready.close();
      bridge.stdout.resume();
    }
    assert.ok(started, stderr);
    token = readFileSync(join(runtime, 'bridge-ipc.token'), 'utf8').trim();
  }
  await start();
  async function post(path, body, useToken = true) {
    const res = await fetch(base + path, { method: 'POST', headers: {
      'content-type': 'application/json', ...(useToken ? { 'x-starling-token': token } : {}),
    }, body: JSON.stringify(body) });
    return [res.status, await res.json()];
  }
  const get = async path => {
    const res = await fetch(base + path);
    assert.equal(res.status, 200);
    return res.json();
  };
  const cli = async (...args) => JSON.parse((await exec(process.execPath, ['starling', 'swarm', ...args], {
    cwd: root, env, timeout: 8500,
  })).stdout);
  const duplicate = () => exec(process.execPath, ['bridge/live-starling-server.mjs'], { cwd: root, env, timeout: 8500 });
  return { root, runtime, worker, base, get, post, cli, duplicate, restart: async () => { await stopChild(bridge); await start(); } };
}

test('tab preferences are durable, move past hidden tabs, and allow restoration of absent archived ids', t => {
  const directory = mkdtempSync(join(tmpdir(), 'starling-tabs-store-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'swarm-tabs.json');
  const known = ['qa-first', 'qa-retired', 'qa-last'];
  assert.deepEqual(loadSwarmTabs(path), { hidden: [], order: [], revision: 0, auto: {}, kept: {} });
  updateSwarmTabs(path, { action: 'hide', id: 'qa-retired' }, known);
  updateSwarmTabs(path, { action: 'move', id: 'qa-last', direction: 'earlier' }, known);
  assert.deepEqual(loadSwarmTabs(path), { hidden: ['qa-retired'], order: ['qa-last', 'qa-retired', 'qa-first'], revision: 2, auto: {}, kept: {} });
  assert.equal(updateSwarmTabs(path, { action: 'show', id: 'qa-retired' }, []).hidden.length, 0);
  assert.throws(() => updateSwarmTabs(path, { action: 'hide', id: 'foreign' }, known), /Unknown swarm/);
});

test('tab API and CLI keep archived goals alive and persist across a bridge restart', { timeout: 20000 }, async t => {
  const fixture = await setup(t);
  const before = await fixture.get('/api/snapshot');
  assert.ok(before.swarms.some(sw => sw.id === retired[0] && sw.stage.lifecycle.state === 'ended'));
  assert.equal((await fixture.post('/api/swarm-tabs', { action: 'hide', id: 'qa-live' }, false))[0], 400);
  assert.equal((await fixture.post('/api/swarm-tabs', { action: 'hide', id: 'qa-live', endedGoalStartedAt: goalStartedAt }))[0], 409);
  assert.equal((await fixture.post('/api/swarm-tabs', { action: 'hide', id: retired[0], endedGoalStartedAt: 'old-goal' }))[0], 409);
  assert.deepEqual((await fixture.cli('hide', 'qa-end')).swarmTabs.hidden, ['qa-end']);
  assert.equal(fixture.worker.exitCode, null);
  assert.equal((await fixture.get('/api/snapshot?swarm=qa-end')).stage.lifecycle.state, 'live');
  const sse = await fetch(fixture.base + '/api/stream');
  const reader = sse.body.getReader();
  const first = new TextDecoder().decode((await reader.read()).value);
  await reader.cancel();
  assert.match(first, /"swarmTabs":\{"hidden":\["qa-end"\]/);
  await fixture.restart();
  assert.deepEqual((await fixture.cli('list')).swarmTabs.hidden, ['qa-end']);
  assert.deepEqual((await fixture.cli('show', 'qa-end')).swarmTabs.hidden, []);
  assert.equal((await fixture.get('/api/snapshot')).swarms.find(sw => sw.id === 'qa-other').stage.lifecycle.state, 'live');
});

test('the directory distinguishes an ended goal from success, and ordinary review from an alert', () => {
  for (const [swarm, state, attention] of [
    [{ activeCount: 2, stage: { summary: { review: 2 } } }, 'working', false],
    [{ stage: { quiet: { state: 'finished' } } }, 'quiet', false],
    [{ stage: { quiet: { state: 'lead' } } }, 'lead', true],
    [{ stage: { quiet: { state: 'waiting' } } }, 'waiting', true],
    [{ hasAttention: true, activeCount: 2 }, 'attention', true],
    [{ stage: { lifecycle: { awaitingIntegration: true } } }, 'integration', true],
    [{ stage: { stalls: [{}] } }, 'stalled', true],
    [{ ended: true, hasAttention: true, stage: { stalls: [{}] } }, 'ended', false],
    [{ ended: true, stage: { endSummary: { finished: true } } }, 'finished', false],
  ]) assert.deepEqual(swarmOverview(swarm), { state, attention });
});

test('board payload stays small with large archived rooms and still indexes the deliverable', () => {
  const swarms = Array.from({ length: 40 }, (_, i) => ({
    id: 'room-' + i, ended: i !== 0, goal: { headline: 'Planner', full: 'Build a planner' },
    model: { agents: [{ thread: ['x'.repeat(50000)] }] },
    stage: { board: [], endSummary: { deliverable: { path: 'planner.mjs' }, parts: { conclusion: 'Planner ready' } } },
  }));
  const full = { swarms, swarmTabs: { hidden: swarms.slice(1).map(sw => sw.id) } };
  const compact = snapshotView(full, 'board');
  assert.ok(JSON.stringify(compact).length < JSON.stringify(full).length / 10);
  assert.deepEqual(compact.swarms[1].stage.endSummary.deliverable, { path: 'planner.mjs' });
  assert.equal(snapshotView(full, null), full);
  assert.equal(full.swarms[1].overview, undefined);
});

test('compact board and status snapshots keep open, previewed and scoped details separate from the archive', { timeout: 20000 }, async t => {
  const fixture = await setup(t);
  for (const id of retired) await fixture.post('/api/swarm-tabs', { action: 'hide', id });
  const get = fixture.get;
  const original = await get('/api/snapshot');
  const board = await get('/api/snapshot?view=board');
  const archived = snap => snap.swarms.find(sw => sw.id === retired[0]);
  const live = snap => snap.swarms.find(sw => sw.id === 'qa-live');
  assert.ok(live(board).model.agents.length);
  assert.equal(board.model, undefined, 'no duplicate of the home room');
  assert.equal(archived(board).model, undefined);
  assert.equal(archived(board).stage.board, undefined);
  assert.equal(archived(board).overview.state, 'ended');
  assert.equal(archived(board).overview.attention, false);
  assert.deepEqual(archived(board).stage.summary, archived(original).stage.summary);
  const preview = await get('/api/snapshot?view=board&preview=' + retired[0]);
  assert.ok(archived(preview).stage.board);
  assert.equal(preview.swarms.find(sw => sw.id === retired[1]).model, undefined);
  assert.deepEqual(preview.swarmTabs.hidden, retired);
  const status = await get('/api/snapshot?view=status&swarm=' + retired[0]);
  assert.equal(status.stage.lifecycle.state, 'ended');
  assert.equal(live(status).agentCount, live(original).model.agents.length);
  assert.equal(live(status).model, undefined);
  assert.ok(archived(await get('/api/snapshot')).model, 'compact views cannot poison the legacy cache');
  const sse = await fetch(fixture.base + '/api/stream?view=board');
  const reader = sse.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  async function frame() {
    while (!pending.includes('\n\n')) {
      const { done, value } = await reader.read();
      assert.equal(done, false);
      pending += value;
    }
    const [event, ...rest] = pending.split('\n\n');
    pending = rest.join('\n\n');
    return JSON.parse(event.split('\ndata: ')[1]);
  }
  try {
    assert.equal(archived(await frame()).model, undefined);
    const [, response] = await fixture.post('/api/swarm-tabs', { action: 'show', id: retired[0], includeSwarm: true });
    assert.ok(response.restored.stage.board);
    let next;
    do { next = await frame(); } while (next.swarmTabs.revision < response.swarmTabs.revision);
    assert.ok(archived(next).model);
    assert.equal(next.swarms.find(sw => sw.id === retired[1]).model, undefined);
  } finally { await reader.cancel(); }
});

test('a duplicate bind preserves the running bridge token and CLI access', { timeout: 20000 }, async t => {
  const fixture = await setup(t);
  const readToken = () => readFileSync(join(fixture.runtime, 'bridge-ipc.token'), 'utf8');
  const readPid = () => readFileSync(join(fixture.runtime, 'live-starling-bridge.pid'), 'utf8');
  const token = readToken();
  const pidRecord = readPid();
  const { pid } = await fixture.get('/api/health');
  let error;
  await assert.rejects(fixture.duplicate(), err => {
    error = err;
    return err.code === 1;
  });

  assert.equal(readPid(), pidRecord);
  assert.ok(readToken() === token, 'the duplicate bind changed the running bridge token');
  assert.equal((await fixture.get('/api/health')).pid, pid);
  assert.deepEqual((await fixture.cli('hide', 'qa-end')).swarmTabs.hidden, ['qa-end']);
  assert.equal(error.stdout, '');
  assert.equal(error.stderr, `Port ${new URL(fixture.base).port} already serves a Starling bridge (pid ${pid}). Use ./starling down or set STARLING_PORT.\n`);
});

test('Chrome tab management and counterfactual capture', { skip: !process.env.STARLING_PLAYWRIGHT_MODULE, timeout: 45000 }, async t => {
  const fixture = await setup(t);
  const { chromium } = await import(pathToFileURL(process.env.STARLING_PLAYWRIGHT_MODULE).href);
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const evidence = resolve(rootSource, 'runtime/tab-evidence');
  mkdirSync(evidence, { recursive: true });
  const page = await browser.newPage({ viewport: { width: 1100, height: 760 } });
  page.setDefaultTimeout(8500);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const archive = () => page.getByRole('button', { name: /^Archived \(/ });
  const close = label => page.getByRole('button', { name: `Close ${label} tab`, exact: true });
  const waitVisible = selector => page.locator(selector).waitFor({ state: 'visible' });
  const shot = filename => page.screenshot({ path: join(evidence, filename), animations: 'disabled' });
  const stopCalls = [];
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/stop')) stopCalls.push(request.url());
  });
  await page.goto(fixture.base + '/?swarm=qa-live', { waitUntil: 'load' });
  await waitVisible('.swarm-tab.is-active');
  await page.getByRole('tab', { name: /Live workshop/ }).hover();
  await shot('01-tab-strip.png');
  await close('Live workshop').click();
  await page.getByRole('heading', { name: 'Close Live workshop?' }).waitFor();
  await shot('02-live-close.png');
  await page.getByRole('button', { name: 'Hide tab', exact: true }).click();
  await page.getByText(/Tab hidden · workers keep running/).waitFor();
  assert.equal(stopCalls.length, 0);
  await shot('03-hide-undo.png');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.getByRole('tab', { name: /Live workshop/ }).waitFor();

  await archive().click();
  await page.getByText('No archived tabs').waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Find and reorder swarms' }).click();
  await page.getByRole('searchbox', { name: 'Search swarms' }).fill('Separate');
  await page.getByRole('button', { name: 'Move Separate active swarm earlier' }).click();
  await page.keyboard.press('Escape');
  const previousOrder = (await fixture.get('/api/swarm-tabs')).swarmTabs.order;
  assert.ok(previousOrder.length);

  const endedTab = page.getByRole('tab', { name: /Completed study/ }).first();
  await endedTab.waitFor();
  const endedLabel = await endedTab.locator('.swarm-tab-label').innerText();
  await endedTab.focus();
  await endedTab.press('Delete');
  await page.getByText(`${endedLabel} · Archived`, { exact: true }).waitFor();
  assert.equal(stopCalls.length, 0);
  await page.reload({ waitUntil: 'load' });
  await page.getByRole('button', { name: 'Archived (1)', exact: true }).waitFor();
  const prefs = (await fixture.get('/api/swarm-tabs')).swarmTabs;
  // history.replaceState changes the URL on a switch. A new document would lose drafts.
  const openedAt = await page.evaluate(() => performance.timeOrigin);
  await page.keyboard.press('Control+k');
  const search = page.getByRole('searchbox', { name: 'Search swarms' });
  await search.fill('no match anywhere');
  await page.getByText('No matching swarms').waitFor();
  await search.fill('verify ' + endedLabel);
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.locator(':focus').getAttribute('data-tab-action'), 'preview');
  await page.keyboard.press('Enter');
  await waitVisible('[data-preview] [aria-selected=true]');
  assert.equal(await page.evaluate(() => performance.timeOrigin), openedAt, 'preview preserves the page and its drafts');
  const previewId = new URL(page.url()).searchParams.get('swarm');
  assert.equal(previewId, prefs.hidden[0]);
  assert.equal(await page.locator('[data-preview] .swarm-tab-label').innerText(), endedLabel);
  await page.reload({ waitUntil: 'load' });
  await waitVisible('[data-preview] [aria-selected=true]');
  assert.deepEqual((await fixture.get('/api/swarm-tabs')).swarmTabs, prefs, 'preview writes no preference');
  await archive().click();
  await page.getByRole('button', { name: `Restore ${endedLabel} tab` }).waitFor();
  await shot('04-archived-restore.png');
  await page.getByRole('button', { name: `Restore ${endedLabel} tab` }).click();
  await page.locator('[data-preview]').waitFor({ state: 'detached' });
  await page.getByRole('tab', { name: new RegExp(endedLabel) }).waitFor();
  assert.deepEqual((await fixture.get('/api/swarm-tabs')).swarmTabs.hidden, []);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.keyboard.press('Control+k');
  await search.waitFor();
  await shot('06-directory-dark.png');
  await page.keyboard.press('Escape');
  await page.emulateMedia({ colorScheme: 'light' });

  await page.getByRole('button', { name: 'Find and reorder swarms' }).click();
  await page.getByRole('dialog', { name: 'Find swarms' }).locator('[data-tab-action=select][data-tab-target=qa-end]').click();
  await close('Endable field test').click();
  await page.getByRole('button', { name: 'End swarm', exact: true }).click();
  await page.getByText(/Endable field test · Ended and archived/).waitFor();
  assert.equal(fixture.worker.signalCode, 'SIGTERM');
  assert.equal(stopCalls.length, 1);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.getByRole('tab', { name: /Endable field test.*Ended/ }).waitFor();

  await page.setViewportSize({ width: 390, height: 710 });
  await page.getByRole('button', { name: 'Find and reorder swarms' }).waitFor();
  const bounds = await page.locator('#swarm-tabs').boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390);
  await page.getByRole('button', { name: 'Find and reorder swarms' }).click();
  await page.getByText(/In overflow/).first().waitFor();
  await shot('05-narrow-overflow.png');
  assert.equal((await fixture.get('/api/snapshot?swarm=qa-other')).stage.lifecycle.state, 'live');
  assert.deepEqual(errors, []);
});

test('open alerts survive tidying, wake automatic archives, and respect a manual hide', t => {
  const dir = mkdtempSync(join(tmpdir(), 'starling-tab-alert-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'swarm-tabs.json');
  const swarms = [{ id: 'live', activeCount: 1 }, { id: 'decision', stage: { quiet: { state: 'waiting' } } },
    { id: 'review', hasAttention: true }, { id: 'reports', stage: { quiet: { state: 'lead' } } },
    { id: 'manual' }, { id: 'integrate' }, { id: 'old', ended: true, hasAttention: true }];
  updateSwarmTabs(path, { action: 'hide', id: 'manual' }, swarms.map(sw => sw.id));
  assert.deepEqual(autoArchiveSwarmTabs(path, swarms).hidden, ['manual', 'integrate', 'old']);
  swarms[4].hasAttention = true;
  swarms[5].stage = { lifecycle: { awaitingIntegration: true } };
  assert.deepEqual(autoArchiveSwarmTabs(path, swarms).hidden, ['manual', 'old']);
});

test('stale tabs tidy themselves away (Arc-style) and come back when their swarm is active again', t => {
  const dir = mkdtempSync(join(tmpdir(), 'starling-tab-tidy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'swarm-tabs.json');
  const now = Date.parse('2026-12-06T12:00:00Z');
  const ago = h => new Date(now - h * 3600_000).toISOString();
  const live = (id, beatHoursAgo, activeCount = 0) => ({ id, activeCount, goal: { startedAt: ago(48) }, stage: { lastBeatAt: ago(beatHoursAgo) } });
  const done = (id, endedHoursAgo) => ({ id, ended: true, goal: { startedAt: ago(48) }, stage: { lastBeatAt: ago(endedHoursAgo), lifecycle: { state: 'ended', endedAt: ago(endedHoursAgo) } } });
  let swarms = [live('busy', 0.1, 2), live('quiet', 13), live('recent', 2), done('shipped', 2), done('justdone', 0.5), live('closed', 30)];
  updateSwarmTabs(path, { action: 'hide', id: 'closed' }, swarms.map(s => s.id)); // the rider's own close
  const tidy = autoArchiveSwarmTabs(path, swarms, now);
  assert.deepEqual(tidy.hidden.sort(), ['closed', 'quiet', 'shipped'], 'idle 12 h and ended 1 h go; active, recent and just-ended stay');
  assert.deepEqual(Object.keys(tidy.auto).sort(), ['quiet', 'shipped'], 'the rider\'s own close is not Starling\'s');
  assert.equal(autoArchiveSwarmTabs(path, swarms, now), null, 'nothing more to tidy');
  // 'quiet' wakes up: its tab comes back. 'closed' wakes up too, but the rider closed it: it stays closed.
  swarms = swarms.map(s => (s.id === 'quiet' || s.id === 'closed') ? live(s.id, 0, 1) : s);
  const woke = autoArchiveSwarmTabs(path, swarms, now + 60_000);
  assert.ok(!woke.hidden.includes('quiet'), 'an auto-archived swarm that is active again is back');
  assert.ok(woke.hidden.includes('closed'), 'a tab the rider closed is never reopened by Starling');
  // A tab the rider restores gets a fresh idle period, then is tidied again.
  updateSwarmTabs(path, { action: 'show', id: 'shipped' }, swarms.map(s => s.id));
  assert.equal(autoArchiveSwarmTabs(path, swarms, Date.now() + 30 * 60_000)?.hidden?.includes('shipped') ?? false, false, 'restored: left alone for an hour');
  assert.ok(autoArchiveSwarmTabs(path, swarms, Date.now() + 61 * 60_000).hidden.includes('shipped'), 'then tidied again');
  // Never an empty strip: when every open tab is stale, the most recently active one stays.
  const lonely = join(dir, 'lonely.json');
  const allStale = [live('old', 40), live('older', 50), done('gone', 5)];
  assert.deepEqual(autoArchiveSwarmTabs(lonely, allStale, now).hidden.sort(), ['old', 'older'], 'gone (ended 5 h ago) is the most recent and stays');
});
