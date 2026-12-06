// The cached Antigravity LS address follows the live language server (#14466: :49284 was dead, :50728 live).
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { liveHubs, refreshLsCredentials } from './agy-ls.mjs';

const home = mkdtempSync(join(tmpdir(), 'agy-ls-'));
try {
  const daemon = join(home, '.gemini', 'antigravity', 'daemon');
  mkdirSync(daemon, { recursive: true });
  const live = new Set([77014]);
  const alive = pid => live.has(pid);
  const hub = (port, pid, token, ageSeconds) => {
    const file = join(daemon, `hub_${port}.json`);
    writeFileSync(file, JSON.stringify({ pid, httpsPort: port - 1, httpPort: port, lsVersion: '2.38.0', csrfToken: token }));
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
  console.log('AGY_LS_OK');
} finally {
  rmSync(home, { recursive: true, force: true });
}
