// The cached Antigravity LS address follows the live language server (#14466: :49284 was dead, :50728 live).
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { archiveConversation, liveHubs, refreshLsCredentials } from './agy-ls.mjs';

const execFileAsync = promisify(execFile);
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

const home = mkdtempSync(join(tmpdir(), 'agy-ls-'));
try {
  const daemon = join(home, '.gemini', 'antigravity', 'daemon');
  mkdirSync(daemon, { recursive: true });
  const live = new Set([77014]);
  const alive = pid => live.has(pid);
  const hub = (port, pid, token, ageSeconds, extra = {}) => {
    const file = join(daemon, `hub_${port}.json`);
    writeFileSync(file, JSON.stringify({ pid, httpsPort: port - 1, httpPort: port, lsVersion: '2.38.0', csrfToken: token, ...extra }));
    const t = Date.now() / 1000 - ageSeconds;
    utimesSync(file, t, t);
  };
  hub(49284, 1216, 'dead-token', 30000);
  hub(63716, 25007, 'dead-too', 10);  // newest file, but its pid is gone: never chosen
  hub(50728, 77014, 'live-token', 20000);
  writeFileSync(join(daemon, 'hub_bad.json'), '{');
  const envFile = join(home, 'agy-ls-env.json');
  const stale = { lsAddress: 'localhost:49284', csrfToken: 'dead-token', projectId: 'p1', agentApi: '/x/agentapi' };
  writeFileSync(envFile, JSON.stringify(stale));

  assert.deepEqual(liveHubs({ home, alive }).map(h => h.httpPort), [50728]);

  // 1. A dead cached LS is replaced by the live one; projectId and agentApi survive; the file is rewritten 0600.
  const fixed = refreshLsCredentials(stale, { envFile, home, alive, now: () => new Date('2026-12-06T01:00:00Z') });
  assert.deepEqual(fixed, { ...stale, lsAddress: 'localhost:50728', csrfToken: 'live-token' });
  const disk = JSON.parse(readFileSync(envFile, 'utf-8'));
  assert.deepEqual([disk.lsAddress, disk.csrfToken, disk.projectId, disk.source, disk.updatedAt],
    ['localhost:50728', 'live-token', 'p1', 'hub_50728.json', '2026-12-06T01:00:00.000Z']);
  assert.equal(statSync(envFile).mode & 0o777, 0o600);

  // 2. A live cached LS is kept as is and the file is not touched.
  const before = readFileSync(envFile, 'utf-8');
  assert.equal(refreshLsCredentials(fixed, { envFile, home, alive }), fixed);
  assert.equal(readFileSync(envFile, 'utf-8'), before);

  // 3. Same port, restarted LS with a new token: take the token.
  hub(50728, 77014, 'new-token', 5);
  assert.equal(refreshLsCredentials(fixed, { home, alive }).csrfToken, 'new-token');

  // 4. Antigravity not running at all: the cached creds come back unchanged (nothing better to offer).
  live.clear();
  assert.equal(refreshLsCredentials(stale, { envFile, home, alive }), stale);
  // 5. No daemon folder: unchanged.
  assert.equal(refreshLsCredentials(stale, { home: join(home, 'none'), alive }), stale);

  // 6. Multiple live hubs: prefer the hub matching requested projectId instead of blindly returning hubs[0].
  const multiHome = mkdtempSync(join(tmpdir(), 'agy-ls-multi-'));
  try {
    const multiDaemon = join(multiHome, '.gemini', 'antigravity', 'daemon');
    mkdirSync(multiDaemon, { recursive: true });
    const multiLive = new Set([1001, 1002, 1003, 1004]);
    const multiAlive = pid => multiLive.has(pid);
    const multiHub = (port, pid, token, ageSeconds, extra = {}) => {
      const file = join(multiDaemon, `hub_${port}.json`);
      writeFileSync(file, JSON.stringify({ pid, httpPort: port, csrfToken: token, ...extra }));
      const t = Date.now() / 1000 - ageSeconds;
      utimesSync(file, t, t);
    };
    multiHub(51001, 1001, 'tok-a', 5, { projectId: 'proj-a' });  // newest (hubs[0])
    multiHub(51002, 1002, 'tok-b', 20, { projectId: 'proj-b' }); // older, matches proj-b
    multiHub(99999, 1003, 'tok-bad-port', 1, { projectId: 'proj-b' }); // invalid port filtered out
    multiHub(51004, 1004, '', 1, { projectId: 'proj-b' }); // empty token filtered out
    assert.deepEqual(liveHubs({ home: multiHome, alive: multiAlive }).map(h => h.httpPort), [51001, 51002]);

    const deadForB = { lsAddress: 'localhost:40000', csrfToken: 'old', projectId: 'proj-b' };
    const pickedB = refreshLsCredentials(deadForB, { home: multiHome, alive: multiAlive });
    assert.deepEqual([pickedB.lsAddress, pickedB.csrfToken, pickedB.projectId], ['localhost:51002', 'tok-b', 'proj-b']);

    const wrongCurrent = { lsAddress: 'localhost:51001', csrfToken: 'tok-a', projectId: 'proj-a' };
    const switchedToB = refreshLsCredentials(wrongCurrent, { projectId: 'proj-b', home: multiHome, alive: multiAlive });
    assert.deepEqual([switchedToB.lsAddress, switchedToB.csrfToken, switchedToB.projectId], ['localhost:51002', 'tok-b', 'proj-b']);

    // Unlabelled newest hub + known-wrong older hub: prefer unlabelled hub for unknown target project.
    rmSync(join(multiDaemon, 'hub_51002.json'));
    multiHub(51005, 1002, 'tok-unlabelled', 2);
    const pickedUnlabelled = refreshLsCredentials({ lsAddress: 'localhost:40000', csrfToken: 'old', projectId: 'proj-c' },
      { home: multiHome, alive: multiAlive });
    assert.equal(pickedUnlabelled.lsAddress, 'localhost:51005');
  } finally {
    rmSync(multiHome, { recursive: true, force: true });
  }

  // 7. archiveConversation sends UpdateConversation with archived: true and tags, and refuses non-loopback hosts.
  {
    const calls = [];
    const okRes = await archiveConversation({
      lsAddress: '127.0.0.1:50728',
      csrfToken: 'csrf-123',
      conversationId: 'conv-abc',
      tags: ['starling-worker', 'swarm:demo'],
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
        return { ok: true, status: 200, json: async () => ({ id: 'conv-abc' }) };
      },
    });
    assert.equal(okRes.ok, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'http://127.0.0.1:50728/product.v1.ConversationService/UpdateConversation');
    assert.equal(calls[0].init.method, 'POST');
    assert.equal(calls[0].init.redirect, 'error');
    assert.equal(calls[0].init.headers['x-antigravity-csrf-token'], 'csrf-123');
    assert.equal(calls[0].init.headers['Connect-Protocol-Version'], '1');
    assert.deepEqual(JSON.parse(calls[0].init.body), {
      conversationId: 'conv-abc',
      annotations: { archived: true, tags: ['starling-worker', 'swarm:demo'] },
    });

    let remoteCalled = false;
    const blocked = await archiveConversation({
      lsAddress: 'example.com:8080',
      csrfToken: 'csrf-123',
      conversationId: 'conv-abc',
      fetchImpl: async () => { remoteCalled = true; return { ok: true, status: 200 }; },
    });
    assert.equal(blocked.ok, false);
    assert.equal(remoteCalled, false);
  }

  // 8. Concurrent locked atomic writes keep every key with zero leftover temp/lock files, and recover dead locks.
  {
    const lockDir = mkdtempSync(join(tmpdir(), 'agy-lock-'));
    try {
      const target = join(lockDir, 'antigravity-sessions.json');
      writeFileSync(`${target}.lock`, '999999:0\n'); // stale dead-PID lock
      const modUrl = new URL('./agy-ls.mjs', import.meta.url).href;
      await Promise.all(Array.from({ length: 8 }, (_, i) =>
        execFileAsync(process.execPath, ['--input-type=module', '-e',
          `import { updateJsonFileLocked } from ${JSON.stringify(modUrl)};
           updateJsonFileLocked(${JSON.stringify(target)}, cur => ({ ...cur, ['peer' + ${i}]: { conversationId: 'c' + ${i} } }), { mode: 0o644 });`,
        ])));
      const merged = JSON.parse(readFileSync(target, 'utf-8'));
      assert.deepEqual(Object.keys(merged).sort(), Array.from({ length: 8 }, (_, i) => `peer${i}`));
      assert.deepEqual(readdirSync(lockDir), ['antigravity-sessions.json'], 'no leftover .tmp or .lock files');
    } finally {
      rmSync(lockDir, { recursive: true, force: true });
    }
  }

  // 9. spawn-official-antigravity.mjs: auto-archives by default, honors --visible / STARLING_AGY_VISIBLE=1,
  //    survives UpdateConversation failure, persists projectId + lsAddress, and handles concurrent spawns safely.
  {
    const root = mkdtempSync(join(tmpdir(), 'agy-spawn-'));
    const spawnHome = join(root, 'home');
    mkdirSync(join(spawnHome, '.gemini', 'antigravity', 'daemon'), { recursive: true });
    cpSync(join(REPO, 'bridge'), join(root, 'bridge'), { recursive: true });
    mkdirSync(join(root, 'runtime', 'bin'), { recursive: true });
    writeFileSync(join(root, 'PROJECT_ROOM.md'), '# Room\n');
    writeFileSync(join(root, 'runtime', 'hcom-env.sh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    writeFileSync(join(root, 'runtime', 'bin', 'hcom'), `#!/usr/bin/env node\nprocess.exit(0);\n`, { mode: 0o755 });
    const requests = [];
    let archiveStatus = 200;
    let seq = 0;
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        const parsed = body ? JSON.parse(body) : {};
        requests.push({ url: req.url, token: req.headers['x-antigravity-csrf-token'], body: parsed });
        if (req.url.endsWith('/CreateConversation')) {
          seq++;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ conversation: { id: `conv-spawn-${seq}` } }));
          return;
        }
        if (req.url.endsWith('/UpdateConversation')) {
          res.writeHead(archiveStatus, { 'Content-Type': 'application/json' });
          res.end(archiveStatus === 200 ? JSON.stringify({ id: parsed.conversationId }) : 'archive boom');
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const lsAddress = `127.0.0.1:${server.address().port}`;
      const baseEnv = {
        ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ANTIGRAVITY_|STARLING_|HCOM_)/.test(k))),
        HOME: spawnHome,
        ANTIGRAVITY_LS_ADDRESS: lsAddress,
        ANTIGRAVITY_CSRF_TOKEN: 'spawn-tok',
        ANTIGRAVITY_PROJECT_ID: 'proj-spawn',
      };
      const script = join(root, 'bridge', 'spawn-official-antigravity.mjs');
      const runSpawn = (args, extraEnv = {}) => execFileAsync(process.execPath, [script, ...args], { cwd: root, env: { ...baseEnv, ...extraEnv } });

      // Default: auto-archives with starling-worker + swarm tag, writes 0600 agy-ls-env.json, persists projectId + lsAddress.
      const out1 = await runSpawn(['alpha', 'flash', root, '--swarm', 'myswarm']);
      const j1 = JSON.parse(out1.stdout);
      assert.deepEqual([j1.ok, j1.archived, j1.projectId, j1.lsAddress, j1.swarm], [true, true, 'proj-spawn', lsAddress, 'myswarm']);
      const update1 = requests.find(r => r.url.endsWith('/UpdateConversation') && r.body.conversationId === j1.conversationId);
      assert.ok(update1, 'UpdateConversation called on default spawn');
      assert.deepEqual(update1.body.annotations, { archived: true, tags: ['starling-worker', 'swarm:myswarm'] });
      assert.equal(statSync(join(root, 'runtime', 'agy-ls-env.json')).mode & 0o777, 0o600);

      // --visible skips UpdateConversation.
      const countBeforeVisible = requests.filter(r => r.url.endsWith('/UpdateConversation')).length;
      const out2 = await runSpawn(['beta', 'flash', '--visible']);
      const j2 = JSON.parse(out2.stdout);
      assert.equal(j2.archived, false);
      assert.equal(requests.filter(r => r.url.endsWith('/UpdateConversation')).length, countBeforeVisible);

      // STARLING_AGY_VISIBLE=1 skips UpdateConversation.
      const out3 = await runSpawn(['gamma', 'flash'], { STARLING_AGY_VISIBLE: '1' });
      const j3 = JSON.parse(out3.stdout);
      assert.equal(j3.archived, false);
      assert.equal(requests.filter(r => r.url.endsWith('/UpdateConversation')).length, countBeforeVisible);

      // UpdateConversation failure warns on stderr but does not fail spawn.
      archiveStatus = 500;
      const out4 = await runSpawn(['delta', 'flash', root, 'otherswarm']);
      const j4 = JSON.parse(out4.stdout);
      assert.deepEqual([j4.ok, j4.archived, j4.swarm], [true, false, 'otherswarm']);
      assert.match(out4.stderr, /warning: could not archive conversation/);

      // Concurrent spawns do not clobber each other.
      archiveStatus = 200;
      await Promise.all([
        runSpawn(['conc1', 'flash', root, 's1']),
        runSpawn(['conc2', 'flash', root, 's2']),
        runSpawn(['conc3', 'flash', root, 's3']),
      ]);
      const sessions = JSON.parse(readFileSync(join(root, 'runtime', 'antigravity-sessions.json'), 'utf-8'));
      for (const h of ['alpha', 'beta', 'gamma', 'delta', 'conc1', 'conc2', 'conc3']) {
        assert.equal(sessions[h]?.projectId, 'proj-spawn', `${h} projectId persisted`);
        assert.equal(sessions[h]?.lsAddress, lsAddress, `${h} lsAddress persisted`);
      }
      assert.equal(sessions.alpha.archived, true);
      assert.equal(sessions.beta.archived, false);
      assert.equal(sessions.gamma.archived, false);
      assert.equal(sessions.delta.archived, false);
      assert.equal(existsSync(join(root, 'runtime', 'antigravity-sessions.json.lock')), false);
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      rmSync(root, { recursive: true, force: true });
    }
  }

  console.log('AGY_LS_OK');
} finally {
  rmSync(home, { recursive: true, force: true });
}
