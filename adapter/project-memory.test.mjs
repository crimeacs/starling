import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  FACT_KINDS,
  formatProjectMemoryPacket,
  loadProjectFacts,
  projectMemoryPath,
  projectRepoHash,
  promoteFact,
  seedProjectRoom,
} from './project-memory.mjs';
import { extractPromotableFacts } from './findings.mjs';

function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

test('projectRepoHash is deterministic and uses git origin URL when present', () => {
  const repoA = makeTempDir('starling-pm-a-');
  const repoB = makeTempDir('starling-pm-b-');
  try {
    for (const dir of [repoA, repoB]) {
      execFileSync('git', ['init', '-q'], { cwd: dir });
      execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/example/whales2human.git'], { cwd: dir });
    }
    const hA = projectRepoHash(repoA);
    const hB = projectRepoHash(repoB);
    assert.equal(hA, hB);
    assert.match(hA, /^[0-9a-f]{16}$/);
  } finally {
    rmSync(repoA, { recursive: true, force: true });
    rmSync(repoB, { recursive: true, force: true });
  }
});

test('promoteFact persists typed records, deduplicates, and enforces evidence for non-GRAVEYARD kinds', () => {
  const repo = makeTempDir('starling-pm-repo-');
  const store = makeTempDir('starling-pm-store-');
  try {
    assert.ok(FACT_KINDS.includes('DATA_GOTCHA'));
    assert.throws(() => promoteFact(repo, { kind: 'DATA_GOTCHA', claim: 'Missing evidence' }, { baseDir: store }), /requires evidence/);
    assert.throws(() => promoteFact(repo, { kind: 'INVALID', claim: 'Bad kind', evidence: 'x' }, { baseDir: store }), /Invalid project memory kind/);

    const first = promoteFact(repo, {
      kind: 'DATA_GOTCHA',
      claim: 'S05 SegmentWhale resets after 1s gaps',
      evidence: 'scripts/audit_s05.py sha=abc1234',
      sourceSwarm: 'whales2human',
      sourceThread: '#audit',
    }, { baseDir: store });
    assert.equal(first.promoted, true);
    assert.equal(first.duplicate, false);
    assert.equal(first.record.kind, 'DATA_GOTCHA');
    assert.equal(first.record.sourceThread, 'audit');

    const dup = promoteFact(repo, {
      kind: 'DATA_GOTCHA',
      claim: '  s05   segmentwhale resets after 1s gaps ',
      evidence: 'other',
    }, { baseDir: store });
    assert.equal(dup.promoted, false);
    assert.equal(dup.duplicate, true);

    const grave = promoteFact(repo, {
      kind: 'GRAVEYARD',
      claim: 'Listener theory #42 on uncalibrated tags',
      evidence: '',
    }, { baseDir: store });
    assert.equal(grave.promoted, true);

    const all = loadProjectFacts(repo, { baseDir: store });
    assert.equal(all.length, 2);
    const onlyGotchas = loadProjectFacts(repo, { kinds: ['DATA_GOTCHA'], baseDir: store });
    assert.equal(onlyGotchas.length, 1);
    assert.equal(projectMemoryPath(repo, { baseDir: store }), first.file);

    const packet = formatProjectMemoryPacket(all);
    assert.match(packet, /\[project-domain-memory: 2 cross-swarm verified facts\]/);
    assert.match(packet, /\[DATA_GOTCHA\] S05 SegmentWhale resets after 1s gaps/);
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(store, { recursive: true, force: true });
  }
});

test('seedProjectRoom idempotently injects and refreshes verified facts into PROJECT_ROOM.md', () => {
  const dir = makeTempDir('starling-pm-room-');
  try {
    const room = join(dir, 'PROJECT_ROOM.md');
    writeFileSync(room, '# Project Room\n\nExisting content.\n', 'utf-8');
    const facts = [
      { kind: 'GRAVEYARD', claim: 'Dead-end hypothesis', evidence: 'low power' },
      { kind: 'DATA_GOTCHA', claim: '2-hour clock offset on sensor B', evidence: 'audit.log' },
    ];
    const r1 = seedProjectRoom(room, facts);
    assert.equal(r1.updated, true);
    assert.equal(r1.count, 2);
    const body1 = readFileSync(room, 'utf-8');
    assert.match(body1, /<!-- starling:project-memory:start -->/);
    assert.ok(body1.indexOf('[DATA_GOTCHA]') < body1.indexOf('[GRAVEYARD]'), 'DATA_GOTCHA should sort ahead of GRAVEYARD');

    // Second call with identical facts is a no-op
    const r2 = seedProjectRoom(room, facts);
    assert.equal(r2.updated, false);
    assert.equal(readFileSync(room, 'utf-8'), body1);

    // Adding a new fact replaces the marker block in-place without duplicating
    const r3 = seedProjectRoom(room, [...facts, { kind: 'POSITIVE_CONTROL', claim: 'Sonar pings detected at 92%', evidence: 'pc.json' }]);
    assert.equal(r3.updated, true);
    const body3 = readFileSync(room, 'utf-8');
    assert.equal(body3.match(/<!-- starling:project-memory:start -->/g).length, 1);
    assert.match(body3, /\[POSITIVE_CONTROL\]/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('extractPromotableFacts extracts surviving vetted findings (with kind tags) and open graveyard entries', () => {
  const events = [
    { id: 1, type: 'message', data: { from: 'owl', thread: 'audit', text: 'FINDING: [kind: DATA_GOTCHA] Role 1 is not tag wearer [evidence: test_role.py]' } },
    { id: 2, type: 'message', data: { from: 'jay', thread: 'audit', text: 'FINDING: Rejected claim [evidence: bad.log]' } },
    { id: 3, type: 'message', data: { from: 'red', thread: 'audit', reply_to: 2, text: 'VERDICT: REJECT — confounded by date' } },
    { id: 4, type: 'message', data: { from: 'owl', thread: 'audit', text: 'GUESS: Maybe click rate shifts' } },
    { id: 5, type: 'message', data: { from: 'owl', thread: 'exp', text: 'GRAVEYARD: Uncalibrated IPI classifier\nReason: 1.37ms tag disagreement\nArtifact: ipi.py' } },
  ];
  const facts = extractPromotableFacts(events, { swarmId: 'whales2human' });
  assert.equal(facts.length, 2);
  assert.equal(facts[0].kind, 'DATA_GOTCHA');
  assert.equal(facts[0].claim, 'Role 1 is not tag wearer');
  assert.equal(facts[0].sourceSwarm, 'whales2human');
  assert.equal(facts[1].kind, 'GRAVEYARD');
  assert.equal(facts[1].claim, 'Uncalibrated IPI classifier');
});
