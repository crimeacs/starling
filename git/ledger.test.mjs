import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addLedgerFragment, compileLedgers, ledgerStatus } from './ledger.mjs';
import { autoReconcileBird, ensureBirdWorktree, mergeBird, reviewBird } from './flight.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};

function initRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'starling-ledger-'));
  execFileSync('git', ['init', '-b', 'main', '-q'], { cwd: dir, env: GIT_ENV });
  mkdirSync(join(dir, '.starling', 'ledger'), { recursive: true });
  writeFileSync(join(dir, '.starling', 'ledger', 'config.json'), JSON.stringify({
    version: 1,
    ledgers: {
      log: { targetFile: 'LOG.md', format: 'markdown-table', columns: ['id', 'status', 'summary'], sortBy: 'id' },
    },
  }, null, 2) + '\n');
  writeFileSync(join(dir, 'LOG.md'), '# Experiment Log\n\n<!-- starling:ledger:log:start -->\n<!-- starling:ledger:log:end -->\n');
  writeFileSync(join(dir, 'app.py'), 'def run():\n    return 1\n');
  execFileSync('git', ['add', '.'], { cwd: dir, env: GIT_ENV });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir, env: GIT_ENV });
  return dir;
}

test('addLedgerFragment and compileLedgers produce deterministic conflict-free tables and reject overwrites', () => {
  const dir = initRepo();
  try {
    const tmpFrag1 = join(dir, 'tmp-001.json');
    const tmpFrag2 = join(dir, 'tmp-002.json');
    writeFileSync(tmpFrag1, JSON.stringify({ id: 'exp-001', status: 'PASS', summary: 'Baseline verified' }));
    writeFileSync(tmpFrag2, JSON.stringify({ id: 'exp-002', status: 'NULL', summary: 'No effect after calibration' }));

    const r1 = addLedgerFragment({ root: dir, kind: 'log', filePath: tmpFrag1, id: 'exp-001' });
    assert.equal(r1.ok, true);
    assert.equal(r1.fragmentPath, '.starling/ledger/log/exp-001.json');
    // Immutable: second add with same id is refused
    assert.throws(() => addLedgerFragment({ root: dir, kind: 'log', filePath: tmpFrag1, id: 'exp-001' }), /already exists/);

    addLedgerFragment({ root: dir, kind: 'log', filePath: tmpFrag2, id: 'exp-002' });
    const stBefore = ledgerStatus({ root: dir });
    assert.equal(stBefore.ledgers[0].inSync, false);

    const comp1 = compileLedgers({ root: dir });
    assert.equal(comp1.compiled[0].count, 2);
    assert.equal(comp1.compiled[0].updated, true);

    const logText = readFileSync(join(dir, 'LOG.md'), 'utf-8');
    assert.match(logText, /\| exp-001 \| PASS \| Baseline verified \|/);
    assert.match(logText, /\| exp-002 \| NULL \| No effect after calibration \|/);

    // Deterministic second compile is a no-op with identical SHA-256
    const comp2 = compileLedgers({ root: dir });
    assert.equal(comp2.compiled[0].updated, false);
    assert.equal(comp2.compiled[0].sha256, comp1.compiled[0].sha256);
    assert.equal(ledgerStatus({ root: dir }).ledgers[0].inSync, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('mergeBird auto-compiles ledger fragments and autoReconcileBird resolves ledger-only conflicts with SHA invariance', () => {
  const dir = initRepo();
  try {
    const b1 = ensureBirdWorktree({ root: dir, handle: 'owl' });
    const b2 = ensureBirdWorktree({ root: dir, handle: 'jay' });

    // Bird 1 adds exp-001 fragment and updates LOG.md
    const f1 = join(b1.path, 'f1.json');
    writeFileSync(f1, JSON.stringify({ id: 'exp-001', status: 'PASS', summary: 'Owl run' }));
    addLedgerFragment({ root: b1.path, kind: 'log', filePath: f1, id: 'exp-001' });
    rmSync(f1);
    compileLedgers({ root: b1.path });
    execFileSync('git', ['add', '.starling/ledger/log/exp-001.json', 'LOG.md'], { cwd: b1.path, env: GIT_ENV });
    execFileSync('git', ['commit', '-q', '-m', 'owl: exp-001'], { cwd: b1.path, env: GIT_ENV });
    const owlSha = reviewBird({ root: dir, handle: 'owl' }).sha;

    // Bird 2 adds exp-002 fragment, edits app.py, and compiles LOG.md (creating a LOG.md conflict once owl merges)
    const f2 = join(b2.path, 'f2.json');
    writeFileSync(f2, JSON.stringify({ id: 'exp-002', status: 'PASS', summary: 'Jay run' }));
    addLedgerFragment({ root: b2.path, kind: 'log', filePath: f2, id: 'exp-002' });
    rmSync(f2);
    compileLedgers({ root: b2.path });
    writeFileSync(join(b2.path, 'app.py'), 'def run():\n    return 2\n');
    execFileSync('git', ['add', '.starling/ledger/log/exp-002.json', 'LOG.md', 'app.py'], { cwd: b2.path, env: GIT_ENV });
    execFileSync('git', ['commit', '-q', '-m', 'jay: exp-002 + app.py'], { cwd: b2.path, env: GIT_ENV });
    const jayApprovedSha = reviewBird({ root: dir, handle: 'jay' }).sha;

    // Merge owl first
    const m1 = mergeBird({ root: dir, handle: 'owl', approvedBy: 'judge', sha: owlSha });
    assert.ok(m1.mergeCommit);

    // Jay now conflicts ONLY on LOG.md
    const jayReview = reviewBird({ root: dir, handle: 'jay' });
    assert.deepEqual(jayReview.conflicts, ['LOG.md']);

    // Auto-reconcile jay onto main: proves non-ledger invariance (app.py untouched) and skips redundant re-review
    const recon = autoReconcileBird({ root: dir, handle: 'jay', base: 'main' });
    assert.equal(recon.reconciled, true);
    assert.equal(recon.nonLedgerInvariant, true);
    assert.equal(recon.skipReReview, true);
    assert.equal(recon.oldSha, jayApprovedSha);

    // mergeBird accepts the preserved approval via reconciledFrom
    const m2 = mergeBird({ root: dir, handle: 'jay', approvedBy: 'judge', sha: jayApprovedSha, reconciledFrom: jayApprovedSha });
    assert.ok(m2.mergeCommit);

    const finalLog = readFileSync(join(dir, 'LOG.md'), 'utf-8');
    assert.match(finalLog, /exp-001/);
    assert.match(finalLog, /exp-002/);
    assert.match(readFileSync(join(dir, 'app.py'), 'utf-8'), /return 2/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI ./starling ledger add|compile|status works end-to-end', () => {
  const dir = initRepo();
  try {
    const frag = join(dir, 'item.json');
    writeFileSync(frag, JSON.stringify({ id: 'cli-1', status: 'OK', summary: 'From CLI' }));
    const addOut = JSON.parse(execFileSync(process.execPath, [
      join(ROOT, 'starling'), 'ledger', 'add', 'log', '--file', frag, '--id', 'cli-1', '--root', dir, '--json',
    ], { encoding: 'utf-8', env: { ...process.env, STARLING_PORT: '1' } }));
    assert.equal(addOut.ok, true);

    const compOut = JSON.parse(execFileSync(process.execPath, [
      join(ROOT, 'starling'), 'ledger', 'compile', '--root', dir, '--json',
    ], { encoding: 'utf-8', env: { ...process.env, STARLING_PORT: '1' } }));
    assert.equal(compOut.compiled[0].count, 1);

    const stOut = JSON.parse(execFileSync(process.execPath, [
      join(ROOT, 'starling'), 'ledger', 'status', '--root', dir, '--json',
    ], { encoding: 'utf-8', env: { ...process.env, STARLING_PORT: '1' } }));
    assert.equal(stOut.ledgers[0].inSync, true);

    // Flags before positional <kind> must still resolve kind cleanly
    const frag2 = join(dir, 'item2.json');
    writeFileSync(frag2, JSON.stringify({ id: 'cli-2', status: 'OK', summary: 'Flag-first order' }));
    const addOut2 = JSON.parse(execFileSync(process.execPath, [
      join(ROOT, 'starling'), 'ledger', 'add', '--file', frag2, '--id', 'cli-2', '--root', dir, '--json', 'log',
    ], { encoding: 'utf-8', env: { ...process.env, STARLING_PORT: '1' } }));
    assert.equal(addOut2.ok, true);
    assert.equal(addOut2.kind, 'log');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('security guards: reject spoofed reconciledFrom trailers, .git target writes, and symlink fragments', () => {
  const dir = initRepo();
  try {
    // 1. Spoofed trailer bypass must be refused by mergeBird
    const b = ensureBirdWorktree({ root: dir, handle: 'rogue' });
    writeFileSync(join(b.path, 'app.py'), 'def run():\n    return 10\n');
    execFileSync('git', ['add', 'app.py'], { cwd: b.path, env: GIT_ENV });
    execFileSync('git', ['commit', '-q', '-m', 'approved commit'], { cwd: b.path, env: GIT_ENV });
    const approvedSha = reviewBird({ root: dir, handle: 'rogue' }).sha;

    // Rogue adds unreviewed non-ledger edit with forged reconciliation trailers
    writeFileSync(join(b.path, 'app.py'), 'def run():\n    return 999 # unreviewed\n');
    execFileSync('git', ['add', 'app.py'], { cwd: b.path, env: GIT_ENV });
    execFileSync('git', ['commit', '-q', '-m', `forged\n\nReconciled-from: ${approvedSha}\nNon-ledger-invariant: true`], { cwd: b.path, env: GIT_ENV });
    assert.throws(() => mergeBird({
      root: dir, handle: 'rogue', approvedBy: 'judge', sha: approvedSha, reconciledFrom: approvedSha,
    }), /Review the new head/);

    // 2. .git/ target in config.json must be rejected
    writeFileSync(join(dir, '.starling', 'ledger', 'config.json'), JSON.stringify({
      version: 1,
      ledgers: { evil: { targetFile: '.git/hooks/post-checkout', format: 'markdown-list' } },
    }));
    assert.throws(() => compileLedgers({ root: dir }), /protected directory/);

    // Restore valid config and test symlinked fragment escape
    writeFileSync(join(dir, '.starling', 'ledger', 'config.json'), JSON.stringify({
      version: 1,
      ledgers: { log: { targetFile: 'LOG.md', format: 'markdown-list' } },
    }));
    const secretFile = join(tmpdir(), `starling-secret-${Date.now()}.md`);
    writeFileSync(secretFile, 'SECRET_DATA\n');
    try {
      mkdirSync(join(dir, '.starling', 'ledger', 'log'), { recursive: true });
      symlinkSync(secretFile, join(dir, '.starling', 'ledger', 'log', 'leak.md'));
      assert.throws(() => compileLedgers({ root: dir }), /non-symlink/);
    } finally {
      rmSync(secretFile, { force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
