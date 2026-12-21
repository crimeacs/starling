import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectRuntimeNodeLink } from '../bridge/doctor.mjs';
import { validateVerdictSha } from '../bridge/swarm-review.mjs';
import { upstreamDrift } from '../git/flight.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

test('install.sh resolves node via process.execPath and blocks version-manager shims', () => {
  const src = readFileSync(join(ROOT, 'install.sh'), 'utf-8');
  assert.match(src, /process\.execPath/);
  assert.match(src, /\.nodenv\/shims/);
  assert.match(src, /\.asdf\/shims/);
  assert.match(src, /\.volta\/bin/);
});

test('inspectRuntimeNodeLink flags nodenv shims and runtime/bin symlink loops, passes real node binary', () => {
  const dir = makeTempDir('starling-node-link-');
  try {
    const binDir = join(dir, 'runtime', 'bin');
    mkdirSync(binDir, { recursive: true });
    const nodeLink = join(binDir, 'node');

    // 1. Missing runtime/bin/node -> null (uninstalled checkout)
    assert.equal(inspectRuntimeNodeLink({ root: dir, platform: 'darwin' }), null);

    // 2. Symlink to a fake nodenv shim -> fail
    const shimDir = join(dir, '.nodenv', 'shims');
    mkdirSync(shimDir, { recursive: true });
    const fakeShim = join(shimDir, 'node');
    writeFileSync(fakeShim, '#!/bin/sh\nexec nodenv exec node "$@"\n');
    symlinkSync(fakeShim, nodeLink);
    const shimRes = inspectRuntimeNodeLink({ root: dir, platform: 'darwin' });
    assert.equal(shimRes.level, 'fail');
    assert.match(shimRes.detail, /version-manager shim/);

    // 3. Real node executable -> ok
    rmSync(nodeLink, { force: true });
    symlinkSync(process.execPath, nodeLink);
    const okRes = inspectRuntimeNodeLink({ root: dir, platform: 'darwin' });
    assert.equal(okRes.level, 'ok');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('validateVerdictSha accepts matching head/artifact SHA and rejects stale SHA verdicts', () => {
  const card = {
    head: 'a1b2c3d4e5f6',
    artifactShas: ['99887766554433221100aabbccddeeff00112233445566778899aabbccddeeff'],
  };
  const matchHead = validateVerdictSha({
    card,
    verdictText: 'VERDICT: ACCEPT — a1b2c3d verified clean\nCOUNTERFACTUAL: tested edge case',
  });
  assert.equal(matchHead.ok, true);
  assert.equal(matchHead.reason, 'sha_matched');

  const matchArtifact = validateVerdictSha({
    card,
    verdictText: 'VERDICT: ACCEPT — 998877665544 verified artifact digest',
  });
  assert.equal(matchArtifact.ok, true);
  assert.equal(matchArtifact.reason, 'sha_matched');

  const stale = validateVerdictSha({
    card,
    verdictText: 'VERDICT: ACCEPT — deadbeef1234 old commit looks fine',
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.reason, 'stale_verdict_sha');
  assert.match(stale.summary, /Rejected stale VERDICT/);

  const missingStrict = validateVerdictSha({
    card,
    verdictText: 'VERDICT: ACCEPT — looks good',
    requireSha: true,
  });
  assert.equal(missingStrict.ok, false);
  assert.equal(missingStrict.reason, 'missing_verdict_sha');
});

test('upstreamDrift reports stale when behind origin/main by > threshold and no-ops without remote', () => {
  const remoteDir = makeTempDir('starling-drift-remote-');
  const localDir = makeTempDir('starling-drift-local-');
  const noRemoteDir = makeTempDir('starling-drift-noremote-');
  const gitEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  };
  try {
    execFileSync('git', ['init', '-b', 'main', '-q'], { cwd: noRemoteDir, env: gitEnv });
    writeFileSync(join(noRemoteDir, 'a.txt'), 'init\n');
    execFileSync('git', ['add', 'a.txt'], { cwd: noRemoteDir, env: gitEnv });
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: noRemoteDir, env: gitEnv });
    const none = upstreamDrift({ root: noRemoteDir });
    assert.equal(none.available, false);
    assert.equal(none.stale, false);

    execFileSync('git', ['init', '--bare', '-b', 'main', '-q'], { cwd: remoteDir, env: gitEnv });
    execFileSync('git', ['clone', '-q', remoteDir, localDir], { env: gitEnv });
    execFileSync('git', ['checkout', '-b', 'main'], { cwd: localDir, env: gitEnv });
    writeFileSync(join(localDir, 'f.txt'), '0\n');
    execFileSync('git', ['add', 'f.txt'], { cwd: localDir, env: gitEnv });
    execFileSync('git', ['commit', '-q', '-m', 'c0'], { cwd: localDir, env: gitEnv });
    execFileSync('git', ['push', '-q', '-u', 'origin', 'main'], { cwd: localDir, env: gitEnv });

    // Create 4 more commits on origin/main while local stays at c0
    const pusher = makeTempDir('starling-drift-push-');
    try {
      execFileSync('git', ['clone', '-q', remoteDir, pusher], { env: gitEnv });
      for (let i = 1; i <= 4; i++) {
        writeFileSync(join(pusher, 'f.txt'), `${i}\n`);
        execFileSync('git', ['add', 'f.txt'], { cwd: pusher, env: gitEnv });
        execFileSync('git', ['commit', '-q', '-m', `c${i}`], { cwd: pusher, env: gitEnv });
      }
      execFileSync('git', ['push', '-q', 'origin', 'main'], { cwd: pusher, env: gitEnv });
    } finally {
      rmSync(pusher, { recursive: true, force: true });
    }
    execFileSync('git', ['fetch', '-q', 'origin'], { cwd: localDir, env: gitEnv });

    const staleRes = upstreamDrift({ root: localDir, threshold: 3 });
    assert.equal(staleRes.available, true);
    assert.equal(staleRes.behind, 4);
    assert.equal(staleRes.stale, true);
    assert.match(staleRes.summary, /Behind origin\/main by 4 commits/);

    const okRes = upstreamDrift({ root: localDir, threshold: 50 });
    assert.equal(okRes.stale, false);
  } finally {
    rmSync(remoteDir, { recursive: true, force: true });
    rmSync(localDir, { recursive: true, force: true });
    rmSync(noRemoteDir, { recursive: true, force: true });
  }
});
