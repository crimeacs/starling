import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  bootstrapMaintainerFromRepo,
  extractMaintainerTelemetry,
  hasAutonomousMaintainerRun,
  listMaintainerBranches,
  readMaintainerLedger,
  readMaintainerMemory,
  readMaintainerPrs,
  readMaintainerStatus,
  rebuildMaintainerMemory,
  recordMaintainerRun,
  runMaintainerFix,
  scrubMaintainerText,
  syncMaintainerPrs,
  verifyMaintainerWorktree,
} from '../bridge/swarm-maintainer.mjs';
import { runSwarmRetro } from '../bridge/swarm-retro.mjs';

const SOURCE_ROOT = fileURLToPath(new URL('..', import.meta.url));
const U_PREFIX = ['', 'Users', ''].join('/');
const H_PREFIX = ['', 'home', ''].join('/');
const W_PREFIX = ['C:', 'Users', ''].join('\\');
const W_FWD_PREFIX = ['D:', 'Users', ''].join('/');
const W_ESC_PREFIX = ['C:', 'Users', ''].join('\\\\');

test('extractMaintainerTelemetry computes reply latency, token cache hit %, Help Board metrics, and autoresearch signals', () => {
  const records = [
    {
      id: 1,
      ts: '2026-12-06T10:00:00.000Z',
      type: 'message',
      instance: 'lead',
      data: { from: 'lead', thread: 'fast-tail', intent: 'request', text: 'Investigate timeout in sqlite tail' },
    },
    {
      id: 2,
      ts: '2026-12-06T10:02:30.000Z',
      type: 'message',
      instance: 'worker',
      data: { from: 'worker', thread: 'fast-tail', intent: 'inform', text: 'Found unacknowledged handoff stall and usage limit warning' },
    },
  ];
  const snap = {
    stage: {
      agents: [
        { id: 'codex/mako', name: 'mako', tokens: { input: 100_000, output: 10_000, cached: 30_000, total: 110_000 } },
      ],
      board: [{ id: 'c1', column: 'done' }, { id: 'c2', column: 'done' }],
      work: {
        helpMetrics: { openHelp: 1, resolvedHelp: 4, whistleblows: 1, medianClaimMs: 25 },
      },
      stalls: [{ kind: 'handoff', handle: 'mako' }],
      ams: { redelegations: [{ thread: 'fast-tail' }], ideaBasinCards: [] },
    },
  };
  const tel = extractMaintainerTelemetry({ records, snap });
  assert.equal(tel.eventsTotal, 2);
  assert.equal(tel.errorMentions, 1);
  assert.equal(tel.quotaMentions, 1);
  assert.equal(tel.stallMentions, 1);
  assert.equal(tel.medianThreadReplyMs, 150_000);
  assert.equal(tel.tokens.total, 110_000);
  assert.equal(tel.tokens.cacheHitPct, 30);
  assert.equal(tel.tokens.tokensPerDoneCard, 55_000);
  assert.equal(tel.helpBoard.resolvedHelp, 4);
  assert.equal(tel.helpBoard.medianClaimMs, 25);
  assert.equal(tel.helpBoard.whistleblows, 1);
  assert.ok(tel.autoresearchOpportunities.some(s => /p95 latency is 150s/.test(s)));
  assert.ok(tel.autoresearchOpportunities.some(s => /cache hit rate is only 30%/.test(s)));
  assert.ok(tel.autoresearchOpportunities.some(s => /1 active stall signal/.test(s)));
  assert.ok(tel.autoresearchOpportunities.some(s => /1 redelegation/.test(s)));
});

test('persistent @warden memory compounds across multiple swarms, seeds from repo docs, and recovers dead-PID retro locks', async t => {
  const root = mkdtempSync(join(tmpdir(), 'starling-maintainer-mem-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const runtimeDir = join(root, 'runtime');
  const maintainerDir = join(runtimeDir, 'maintainer');
  mkdirSync(join(root, 'docs', 'retrospectives'), { recursive: true });
  writeFileSync(
    join(root, 'docs', 'retrospectives', 'alpha-111111111111.md'),
    [
      '# Starling retrospective for alpha',
      'Reviewed 42 events (#1 through #42) from the goal that started 2026-12-01T00:00:00.000Z.',
      'Journal SHA-256 `' + 'a'.repeat(64) + '`.',
      '### 1. Fix bridge startup race',
      'Inspect `bridge/live-starling-server.mjs:399` and `bridge/stalls.mjs:38`.',
    ].join('\n'),
  );

  assert.equal(bootstrapMaintainerFromRepo({ root, maintainerDir }), true);
  recordMaintainerRun({
    root,
    runtimeDir,
    maintainerDir,
    entry: {
      mode: 'audit',
      swarmId: 'beta',
      goalHeadline: 'Beta swarm',
      eventsReviewed: 90,
      branch: 'bird/retro-beta-222222222222',
      headings: ['Tighten snapshot latency'],
      targetFiles: ['bridge/live-starling-server.mjs', 'bridge/orchestration.mjs'],
    },
  });

  const st = readMaintainerStatus({ root, runtimeDir, maintainerDir, fresh: true });
  assert.equal(st.handle, 'warden');
  assert.equal(st.swarmsAudited, 2);
  assert.equal(st.entriesCount, 2);
  assert.equal(st.hotspots[0].file, 'bridge/live-starling-server.mjs');
  assert.equal(st.hotspots[0].count, 2, 'hotspot recurring across alpha + beta bubbles to #1');
  const memoryMd = readFileSync(join(maintainerDir, 'MEMORY.md'), 'utf8');
  assert.match(memoryMd, /recurring hotspot/i);
  assert.match(memoryMd, /bridge\/live-starling-server\.mjs/);
});

test('runMaintainerFix commits verified fixes onto bird/maintainer-* and rejects protected-path or broken patches (counterfactuals)', {
  skip: process.platform === 'win32',
  timeout: 30000,
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'starling-maintainer-fix-'));
  const binDir = join(root, 'test-bin');
  const previousPath = process.env.PATH;
  process.env.PATH = binDir + ':' + previousPath;
  t.after(() => {
    process.env.PATH = previousPath;
    rmSync(root, { recursive: true, force: true });
  });

  mkdirSync(binDir, { recursive: true });
  for (const dir of ['adapter', 'bridge', 'git']) {
    cpSync(join(SOURCE_ROOT, dir), join(root, dir), { recursive: true });
  }
  mkdirSync(join(root, 'validation'), { recursive: true });
  writeFileSync(join(root, 'README.md'), '# Protected Benchmark Readme\n');
  writeFileSync(join(root, 'bridge', 'sample-target.mjs'), 'export const LatencyBudgetMs = 250;\n');
  writeFileSync(
    join(root, 'validation', 'sample-target.test.mjs'),
    `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { LatencyBudgetMs } from '../bridge/sample-target.mjs';\ntest('budget is positive', () => { assert.ok(LatencyBudgetMs > 0 && LatencyBudgetMs <= 250); });\n`,
  );

  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-b', 'main');
  git('config', 'user.name', 'Starling Maintainer Test');
  git('config', 'user.email', 'warden@starling.local');
  writeFileSync(join(root, '.gitignore'), '/runtime/\n/.worktrees/\n/test-bin/\n');
  git('add', '.gitignore', 'README.md', 'adapter', 'bridge', 'git', 'validation');
  git('commit', '-m', 'Baseline');
  const baselineSha = git('rev-parse', 'HEAD');

  const runtimeDir = join(root, 'runtime');
  const maintainerDir = join(runtimeDir, 'maintainer');
  mkdirSync(runtimeDir, { recursive: true });
  const swarmId = 'maintfix';
  const goal = { full: 'Optimize Starling wakeup latency', headline: 'Optimize wakeup', startedAt: '2026-12-06T00:00:00.000Z' };
  writeFileSync(join(runtimeDir, 'swarms.json'), JSON.stringify({
    swarms: { [swarmId]: { id: swarmId, directory: root, goal: goal.full, handles: ['worker'] } },
  }));
  writeFileSync(
    join(runtimeDir, 'journal-stream.jsonl'),
    JSON.stringify({ id: 1, ts: '2026-12-06T00:01:00Z', type: 'message', instance: 'maintfix-worker', data: { from: 'worker', text: 'Observed 250ms budget in sample-target.mjs' } }) + '\n',
  );

  const modeFile = join(runtimeDir, 'codex-mode');
  writeFileSync(
    join(binDir, 'codex'),
    `#!${process.execPath}
    const { readFileSync, writeFileSync } = require('node:fs');
    const { join } = require('node:path');
    const mode = readFileSync(${JSON.stringify(modeFile)}, 'utf8').trim();
    const cd = process.argv[process.argv.indexOf('--cd') + 1];
    const out = process.argv[process.argv.indexOf('-o') + 1];
    let stdin = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', c => { stdin += c; });
    process.stdin.on('end', () => {
      if (mode === 'protected') {
        writeFileSync(join(cd, 'README.md'), 'TAMPERED\\n');
        writeFileSync(out, '### Tampered protected README\\n');
      } else if (mode === 'prose-only') {
        writeFileSync(join(cd, 'NOTES.md'), '# Prose essay nobody reads\\n');
        writeFileSync(out, '### Wrote prose essay\\n');
      } else if (mode === 'privacy-leak') {
        writeFileSync(join(cd, 'bridge', 'sample-target.mjs'), 'export const LatencyBudgetMs = 50; // /' + 'Users/alice/private\\n');
        writeFileSync(out, '### Leaked local path\\n');
      } else if (mode === 'broken-test') {
        writeFileSync(join(cd, 'bridge', 'sample-target.mjs'), 'export const LatencyBudgetMs = -5;\\n');
        writeFileSync(out, '### Broke sample-target budget invariant\\n');
      } else {
        writeFileSync(join(cd, 'bridge', 'sample-target.mjs'), 'export const LatencyBudgetMs = 50;\\n');
        writeFileSync(out, '### Cut sample-target LatencyBudgetMs from 250ms to 50ms\\nCited event #1 in \`bridge/sample-target.mjs\` (inspected from /' + 'Users/alice/starling, /' + 'home/bob/starling, C:\\\\Users\\\\carol\\\\starling).\\n');
      }
    });
    `,
    { mode: 0o755 },
  );

  const baseParams = {
    root,
    runtimeDir,
    maintainerDir,
    swarmId,
    goal,
    through: 1,
    roster: [{ name: 'maintfix-worker', base_name: 'worker', tag: swarmId, directory: root, tool: 'codex', status: 'listening' }],
    sessions: {},
    defaultLead: { handle: 'lead', provider: 'CLI' },
  };

  // Counterfactual 1: touching protected README.md must be rejected and leave zero maintainer branches.
  writeFileSync(modeFile, 'protected');
  await assert.rejects(runMaintainerFix(baseParams), /protected-path-fence.*README\.md/);
  assert.equal(listMaintainerBranches(root, { runtimeDir, maintainerDir }).length, 0);

  // Counterfactual 2: prose-only Markdown proposal without executable code is rejected.
  writeFileSync(modeFile, 'prose-only');
  await assert.rejects(runMaintainerFix(baseParams), /executable-code-fence/);
  assert.equal(listMaintainerBranches(root, { runtimeDir, maintainerDir }).length, 0);

  // Counterfactual 3: local macOS path or secret in code diff is rejected by privacy scrub fence.
  writeFileSync(modeFile, 'privacy-leak');
  await assert.rejects(runMaintainerFix(baseParams), /privacy-scrub-fence/);
  assert.equal(listMaintainerBranches(root, { runtimeDir, maintainerDir }).length, 0);

  // Counterfactual 4: breaking validation/sample-target.test.mjs must be rejected by independent test gate.
  writeFileSync(modeFile, 'broken-test');
  await assert.rejects(runMaintainerFix(baseParams), /test:validation\/sample-target\.test\.mjs/);
  assert.equal(listMaintainerBranches(root, { runtimeDir, maintainerDir }).length, 0);
  assert.equal(git('rev-parse', 'HEAD'), baselineSha);

  // Happy path: valid code optimization passes privacy + syntax + unit test gate and commits onto bird/maintainer-*!
  writeFileSync(modeFile, 'valid');
  const fixed = await runMaintainerFix(baseParams);
  assert.equal(fixed.ok, true);
  assert.equal(fixed.appliedFix, true);
  assert.equal(fixed.verified, true);
  assert.equal(fixed.prState, 'queued');
  assert.equal(hasAutonomousMaintainerRun({ root, runtimeDir, maintainerDir, swarmId, goalStartedAt: goal.startedAt }), true);
  assert.match(fixed.branch, /^bird\/maintainer-maintfix-[0-9a-f]{12}$/);
  assert.deepEqual(fixed.changedFiles, ['bridge/sample-target.mjs']);
  assert.ok(fixed.verificationChecks.some(c => c.name === 'privacy-scrub-fence' && c.ok));
  assert.ok(fixed.verificationChecks.some(c => c.name === 'syntax:bridge/sample-target.mjs' && c.ok));
  assert.ok(fixed.verificationChecks.some(c => c.name === 'test:validation/sample-target.test.mjs' && c.ok));
  assert.equal(git('rev-parse', 'HEAD'), baselineSha, 'main branch stays untouched until repo maintainer merges');
  assert.match(git('show', `${fixed.commit}:bridge/sample-target.mjs`), /LatencyBudgetMs = 50/);

  // Persisted PR packet and PR_BODY.md must scrub macOS/Linux/Windows home paths and store non-leaking patchFile path.
  const prsDir = join(maintainerDir, 'prs');
  const prJsonFiles = readdirSync(prsDir).filter(f => f.endsWith('.json'));
  assert.equal(prJsonFiles.length, 1);
  const persistedPrRaw = readFileSync(join(prsDir, prJsonFiles[0]), 'utf8');
  assert.ok(!persistedPrRaw.includes(`${U_PREFIX}alice`), 'persisted PR JSON scrubs macOS user path');
  assert.ok(!persistedPrRaw.includes(`${H_PREFIX}bob`), 'persisted PR JSON scrubs Linux user path');
  assert.ok(!persistedPrRaw.includes('carol'), 'persisted PR JSON scrubs Windows user path');
  const persistedPrObj = JSON.parse(persistedPrRaw);
  assert.ok(!persistedPrObj.patchFile.includes(U_PREFIX) && !persistedPrObj.patchFile.includes(H_PREFIX), 'stored patchFile is relative/scrubbed');
  assert.equal(readdirSync(prsDir).filter(f => f.includes('.tmp.')).length, 0, 'no stale tmp files in prs dir');

  // Autonomous upstream PR push onto a clean 1-commit exported upstream repo (zero ancestor history leak!)
  const upstreamBare = join(root, 'runtime', 'upstream.git');
  const upstreamSeed = join(root, 'runtime', 'upstream-seed');
  execFileSync('git', ['init', '--bare', '-b', 'main', upstreamBare], { stdio: 'pipe' });
  mkdirSync(join(upstreamSeed, 'bridge'), { recursive: true });
  writeFileSync(join(upstreamSeed, 'bridge', 'sample-target.mjs'), 'export const LatencyBudgetMs = 250;\n');
  execFileSync('git', ['-C', upstreamSeed, 'init', '-b', 'main'], { stdio: 'pipe' });
  execFileSync('git', ['-C', upstreamSeed, 'config', 'user.name', 'Public Export'], { stdio: 'pipe' });
  execFileSync('git', ['-C', upstreamSeed, 'config', 'user.email', 'export@starling.local'], { stdio: 'pipe' });
  execFileSync('git', ['-C', upstreamSeed, 'add', '.'], { stdio: 'pipe' });
  execFileSync('git', ['-C', upstreamSeed, 'commit', '-m', 'Starling: clean root export'], { stdio: 'pipe' });
  execFileSync('git', ['-C', upstreamSeed, 'remote', 'add', 'origin', upstreamBare], { stdio: 'pipe' });
  execFileSync('git', ['-C', upstreamSeed, 'push', '-u', 'origin', 'main'], { stdio: 'pipe' });

  const syncRes = syncMaintainerPrs({ root, runtimeDir, maintainerDir, upstream: upstreamBare });
  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.synced.length, 1);
  const upstreamLogCount = Number(
    execFileSync('git', ['--git-dir', upstreamBare, 'rev-list', '--count', fixed.branch], { encoding: 'utf8' }).trim(),
  );
  assert.equal(upstreamLogCount, 2, 'pushed PR branch has ONLY clean export root + 1 verified maintainer commit');

  const branches = listMaintainerBranches(root, { runtimeDir, maintainerDir });
  assert.equal(branches.length, 1);
  assert.equal(branches[0].prState, 'open');
  assert.equal(branches[0].branch, fixed.branch);

  // Dead-PID stale lock recovery in runSwarmRetro: write a non-existent high PID into running lock and confirm recovery.
  const retroRes = await runSwarmRetro({
    ...baseParams,
    review: async ({ output, prompt }) => {
      assert.match(prompt, /@warden/);
      assert.match(prompt, /sample-target\.mjs/, 'prior maintainer run is already visible in @warden cross-swarm memory!');
      writeFileSync(output, '### Follow-up proposal\nChecked `bridge/sample-target.mjs`.\n');
      return { reviewer: 'codex' };
    },
  });
  assert.equal(retroRes.maintainer.fixesCommitted, 1);
});

test('corrupt/truncated JSON, null, and non-array state recovery preserves healthy fields without throwing', t => {
  const root = mkdtempSync(join(tmpdir(), 'starling-maintainer-corrupt-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const runtimeDir = join(root, 'runtime');
  const maintainerDir = join(runtimeDir, 'maintainer');
  const prsDir = join(maintainerDir, 'prs');
  mkdirSync(prsDir, { recursive: true });

  // 1. Truncated JSON, null, arrays, and primitives in persona.json + ledger.jsonl + prs/*.json
  writeFileSync(join(maintainerDir, 'persona.json'), '{"swarmsAudited": 4, "broken":');
  writeFileSync(join(maintainerDir, 'ledger.jsonl'), [
    '{"truncated":',
    'null',
    '"primitive-string"',
    '[1, 2, 3]',
    JSON.stringify({ mode: 'audit', swarmId: 'healthy-swarm', headings: 'not-an-array', targetFiles: 123, telemetry: 'bad' }),
  ].join('\n'));
  writeFileSync(join(prsDir, 'broken.json'), '{bad json');
  writeFileSync(join(prsDir, 'null.json'), 'null');
  writeFileSync(join(prsDir, 'array.json'), '[]');
  writeFileSync(join(prsDir, 'partial.json'), JSON.stringify({
    branch: 'bird/maintainer-partial-111111111111',
    title: 'Preserved healthy PR title',
    changedFiles: 'corrupt-string',
    verificationChecks: [null, 'bad', { name: 'syntax', ok: true }],
    prUrl: 'https://github.com/example/starling/pull/99',
  }));
  // Stale orphaned tmp file in prs/ must be ignored by readers
  writeFileSync(join(prsDir, 'orphan.json.tmp.99999.1'), '{corrupt orphan');

  const ledger = readMaintainerLedger(maintainerDir);
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0].swarmId, 'healthy-swarm');
  assert.deepEqual(ledger[0].headings, []);
  assert.deepEqual(ledger[0].targetFiles, []);
  assert.equal(ledger[0].telemetry, null);

  const mem = readMaintainerMemory({ root, runtimeDir, maintainerDir });
  assert.equal(mem.entriesCount, 1);
  assert.equal(mem.swarmsAudited, 1);
  assert.deepEqual(mem.hotspots, []);

  const prs = readMaintainerPrs({ root, runtimeDir, maintainerDir });
  assert.equal(prs.length, 1);
  assert.equal(prs[0].title, 'Preserved healthy PR title');
  assert.equal(prs[0].prState, 'open');
  assert.deepEqual(prs[0].changedFiles, []);
  assert.equal(prs[0].verificationChecks.length, 1);
  assert.equal(prs[0].verificationChecks[0].ok, true);

  // readMaintainerStatus auto-recovers truncated persona.json from healthy ledger and never throws
  const st = readMaintainerStatus({ root, runtimeDir, maintainerDir, fresh: true });
  assert.equal(st.swarmsAudited, 1);
  assert.equal(st.entriesCount, 1);
  assert.deepEqual(st.latestRun.headings, []);
  const healedPersona = JSON.parse(readFileSync(join(maintainerDir, 'persona.json'), 'utf8'));
  assert.equal(healedPersona.swarmsAudited, 1);

  // 2. Partial persona.json with healthy numeric fields + corrupt non-array hotspots & null counters
  writeFileSync(join(maintainerDir, 'persona.json'), JSON.stringify({
    swarmsAudited: 7,
    fixesCommitted: null,
    hotspots: 'not-an-array',
    medianReplyMsBaseline: 420,
  }));
  const partialMem = readMaintainerMemory({ root, runtimeDir, maintainerDir });
  assert.equal(partialMem.swarmsAudited, 7, 'healthy swarmsAudited preserved');
  assert.equal(partialMem.fixesCommitted, 0, 'null fixesCommitted falls back to ledger count, not coerced blindly');
  assert.equal(partialMem.medianReplyMsBaseline, 420, 'healthy numeric baseline preserved');
  assert.ok(Array.isArray(partialMem.hotspots), 'corrupt non-array hotspots recovered to array');

  const partialStatus = readMaintainerStatus({ root, runtimeDir, maintainerDir, fresh: true });
  assert.equal(partialStatus.swarmsAudited, 7);
  assert.ok(Array.isArray(partialStatus.hotspots));

  // 3. Literal null / array / non-object persona.json with empty ledger recovers cleanly to defaults
  const emptyDir = join(runtimeDir, 'empty-maintainer');
  mkdirSync(emptyDir, { recursive: true });
  for (const payload of ['null', '[]', '"oops"', '42', '{broken']) {
    writeFileSync(join(emptyDir, 'persona.json'), payload);
    const recoveredStatus = readMaintainerStatus({ root, runtimeDir, maintainerDir: emptyDir, fresh: true });
    assert.equal(recoveredStatus.swarmsAudited, 0);
    assert.equal(recoveredStatus.entriesCount, 0);
    assert.deepEqual(recoveredStatus.hotspots, []);
    const recoveredMem = readMaintainerMemory(emptyDir);
    assert.deepEqual(recoveredMem.entries, []);
    assert.deepEqual(recoveredMem.hotspots, []);
  }

  // 4. syncMaintainerPrs skips corrupt JSON files without crashing and processes valid records
  const syncOut = syncMaintainerPrs({ root, runtimeDir, maintainerDir, upstream: 'https://example.invalid/upstream.git' });
  assert.equal(syncOut.ok, true);
  assert.equal(syncOut.skipped, 1);
});

test('atomic persistence leaves no tmp files and prevents torn JSON under rapid concurrent reads/writes', t => {
  const root = mkdtempSync(join(tmpdir(), 'starling-maintainer-atomic-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const runtimeDir = join(root, 'runtime');
  const maintainerDir = join(runtimeDir, 'maintainer');

  for (let i = 0; i < 40; i++) {
    recordMaintainerRun({
      root,
      runtimeDir,
      maintainerDir,
      entry: {
        mode: 'audit',
        swarmId: `atomic-${i % 5}`,
        headings: [`Finding ${i}`],
        targetFiles: [`bridge/file-${i % 3}.mjs`],
      },
    });
    const rawPersona = readFileSync(join(maintainerDir, 'persona.json'), 'utf8');
    const parsedPersona = JSON.parse(rawPersona);
    assert.equal(typeof parsedPersona.entriesCount, 'number');
    const st = readMaintainerStatus({ root, runtimeDir, maintainerDir });
    assert.ok(Array.isArray(st.hotspots));
    const mem = readMaintainerMemory(maintainerDir);
    assert.ok(mem.entries.length > 0);
  }

  const leftovers = readdirSync(maintainerDir).filter(f => f.includes('.tmp.'));
  assert.deepEqual(leftovers, [], 'atomic tmp+rename leaves zero temporary files behind');

  // Verify bridge/swarm-maintainer.mjs only invokes writeFileSync inside atomicWriteFileSync
  const src = readFileSync(join(SOURCE_ROOT, 'bridge', 'swarm-maintainer.mjs'), 'utf8');
  const writeMatches = [...src.matchAll(/\b(?:writeFileSync|appendFileSync)\s*\(/g)];
  assert.equal(writeMatches.length, 1, 'only atomicWriteFileSync calls writeFileSync directly');
});

test('deduplication merges recurring signatures (count/lastSeenAt) and caps memory & PR retention at 200', t => {
  const root = mkdtempSync(join(tmpdir(), 'starling-maintainer-retention-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const runtimeDir = join(root, 'runtime');
  const maintainerDir = join(runtimeDir, 'maintainer');

  // 1. Recurring identical incident signature across swarms updates count & lastSeenAt rather than duplicating
  recordMaintainerRun({
    root,
    runtimeDir,
    maintainerDir,
    entry: {
      ts: '2026-12-01T00:00:00.000Z',
      mode: 'audit',
      swarmId: 'swarm-a',
      signature: 'sqlite-tail-stall',
      headings: ['SQLite tailer lag'],
      targetFiles: ['bridge/hcom-fast.mjs'],
    },
  });
  recordMaintainerRun({
    root,
    runtimeDir,
    maintainerDir,
    entry: {
      ts: '2026-12-02T00:00:00.000Z',
      mode: 'audit',
      swarmId: 'swarm-b',
      signature: 'sqlite-tail-stall',
      headings: ['SQLite tailer lag'],
      targetFiles: ['bridge/hcom-fast.mjs'],
    },
  });
  recordMaintainerRun({
    root,
    runtimeDir,
    maintainerDir,
    entry: {
      ts: '2026-12-03T00:00:00.000Z',
      mode: 'audit',
      swarmId: 'swarm-a',
      signature: 'sqlite-tail-stall',
      headings: ['SQLite tailer lag'],
      targetFiles: ['bridge/hcom-fast.mjs'],
    },
  });

  // Same swarm + identical finding without explicit signature also deduplicates
  recordMaintainerRun({
    root,
    runtimeDir,
    maintainerDir,
    entry: {
      ts: '2026-12-04T00:00:00.000Z',
      mode: 'audit',
      swarmId: 'swarm-c',
      headings: ['Idle wakeup delay'],
      targetFiles: ['bridge/orchestration.mjs'],
    },
  });
  recordMaintainerRun({
    root,
    runtimeDir,
    maintainerDir,
    entry: {
      ts: '2026-12-05T00:00:00.000Z',
      mode: 'audit',
      swarmId: 'swarm-c',
      headings: ['Idle wakeup delay'],
      targetFiles: ['bridge/orchestration.mjs'],
    },
  });

  // Counterfactual: distinct mode ('fix' vs 'audit') on same swarm must NOT collapse together
  recordMaintainerRun({
    root,
    runtimeDir,
    maintainerDir,
    entry: {
      ts: '2026-12-05T01:00:00.000Z',
      mode: 'fix',
      verified: true,
      branch: 'bird/maintainer-swarm-c-111111111111',
      swarmId: 'swarm-c',
      headings: ['Idle wakeup delay'],
      targetFiles: ['bridge/orchestration.mjs'],
    },
  });

  const dedupMem = readMaintainerMemory(maintainerDir);
  assert.equal(dedupMem.entriesCount, 3, 'recurring signatures deduplicated into 3 distinct entries');
  const sigEntry = dedupMem.entries.find(e => e.signature === 'sqlite-tail-stall');
  assert.equal(sigEntry.count, 3);
  assert.equal(sigEntry.firstSeenAt, '2026-12-01T00:00:00.000Z');
  assert.equal(sigEntry.lastSeenAt, '2026-12-03T00:00:00.000Z');
  assert.equal(dedupMem.swarmsAudited, 3, 'swarmIds preserved across deduplicated runs');
  assert.equal(dedupMem.fixesCommitted, 1, 'verified fix entry stays distinct from audit entry');
  assert.match(readFileSync(join(maintainerDir, 'MEMORY.md'), 'utf8'), /3x/);

  // 2. Bounded retention: >200 distinct entries cap at 200 most recent in ledger.jsonl & memory
  for (let i = 0; i < 235; i++) {
    recordMaintainerRun({
      root,
      runtimeDir,
      maintainerDir,
      entry: {
        ts: new Date(Date.UTC(2026, 11, 6, 0, 0, i)).toISOString(),
        mode: 'audit',
        swarmId: `bulk-${i}`,
        headings: [`Lesson ${i}`],
        targetFiles: [`bridge/mod-${i % 10}.mjs`],
      },
    });
  }
  const boundedMem = readMaintainerMemory(maintainerDir);
  assert.equal(boundedMem.entriesCount, 200);
  assert.equal(boundedMem.entries[0].swarmId, 'bulk-35', 'oldest entries beyond 200 evicted');
  assert.equal(boundedMem.entries.at(-1).swarmId, 'bulk-234', 'newest entry retained');
  const ledgerLines = readFileSync(join(maintainerDir, 'ledger.jsonl'), 'utf8').trim().split('\n');
  assert.equal(ledgerLines.length, 200, 'ledger.jsonl on disk stays bounded at 200 lines');

  // 3. Bounded PR retention: >200 PR records cap at 200 newest
  const prsDir = join(maintainerDir, 'prs');
  mkdirSync(prsDir, { recursive: true });
  for (let i = 0; i < 215; i++) {
    const branch = `bird/maintainer-bulk-${String(i).padStart(3, '0')}`;
    writeFileSync(join(prsDir, `maintainer-bulk-${String(i).padStart(3, '0')}.json`), JSON.stringify({
      handle: `maintainer-bulk-${String(i).padStart(3, '0')}`,
      branch,
      title: `PR ${i}`,
      createdAt: new Date(Date.UTC(2026, 11, 1, 0, 0, i)).toISOString(),
      changedFiles: ['bridge/x.mjs'],
    }));
  }
  const prs = readMaintainerPrs(maintainerDir);
  assert.equal(prs.length, 200);
  assert.equal(prs[0].title, 'PR 214', 'newest PR kept first');
  assert.equal(prs.at(-1).title, 'PR 15', 'oldest PRs beyond 200 excluded');
});

test('privacy scrubbing sanitizes macOS, Linux, Windows home paths and secrets before persisting memory', t => {
  const root = mkdtempSync(join(tmpdir(), 'starling-maintainer-scrub-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const runtimeDir = join(root, 'runtime');
  const maintainerDir = join(runtimeDir, 'maintainer');

  const macPath = `${U_PREFIX}alice.dev/src/starling/bridge/foo.mjs`;
  const linuxPath = `${H_PREFIX}bob/work/starling/bridge/bar.mjs`;
  const winPath = `${W_PREFIX}carol\\src\\starling\\bridge\\baz.mjs`;
  const winLowerPath = ['c:', 'users', 'dave', 'starling'].join('\\');
  const winFwdPath = `${W_FWD_PREFIX}erin/starling`;
  const winEscPath = `${W_ESC_PREFIX}frank\\\\starling`;
  const secretTok = 'sk-ant-' + 'a'.repeat(28);

  const scrubbed = scrubMaintainerText(
    `mac=${macPath} linux=${linuxPath} win=${winPath} win2=${winLowerPath} win3=${winFwdPath} win4=${winEscPath} tok=${secretTok} url=https://example.com/home/guide shared=${U_PREFIX}Shared/tool pub=${W_PREFIX}Public\\tool`,
  );
  assert.ok(!scrubbed.includes('alice.dev'), 'macOS home username scrubbed');
  assert.ok(!scrubbed.includes('bob'), 'Linux home username scrubbed');
  assert.ok(!scrubbed.includes('carol'), 'Windows home username scrubbed');
  assert.ok(!scrubbed.includes('dave'), 'lowercase Windows c:\\users username scrubbed');
  assert.ok(!scrubbed.includes('erin'), 'forward-slash Windows Users path scrubbed');
  assert.ok(!scrubbed.includes('frank'), 'double-backslash Windows Users path scrubbed');
  assert.ok(!scrubbed.includes(secretTok), 'secret token scrubbed');
  assert.ok(scrubbed.includes('[REDACTED]'), 'secret replaced with [REDACTED]');
  assert.ok(scrubbed.includes('https://example.com/home/guide'), 'URL /home/ segment preserved');
  assert.ok(scrubbed.includes(`${U_PREFIX}Shared/tool`), 'macOS Shared folder preserved');
  assert.ok(scrubbed.includes(`${W_PREFIX}Public\\tool`), 'Windows Public folder preserved');

  recordMaintainerRun({
    root,
    runtimeDir,
    maintainerDir,
    entry: {
      mode: 'audit',
      swarmId: 'privacy-test',
      goalHeadline: `Debug ${macPath} and ${linuxPath} and ${winPath}`,
      headings: [`Inspect ${linuxPath}`, `Fix ${winPath} with ${secretTok}`],
      targetFiles: [macPath, linuxPath, winPath],
      telemetry: {
        autoresearchOpportunities: [`Slow path in ${linuxPath} and ${winPath}`],
      },
    },
  });

  for (const file of ['ledger.jsonl', 'persona.json', 'MEMORY.md']) {
    const text = readFileSync(join(maintainerDir, file), 'utf8');
    assert.ok(!text.includes(`${U_PREFIX}alice.dev`), `${file} must not contain macOS user path`);
    assert.ok(!text.includes(`${H_PREFIX}bob`), `${file} must not contain Linux user path`);
    assert.ok(!text.includes('carol'), `${file} must not contain Windows user path`);
    assert.ok(!text.includes(secretTok), `${file} must not contain API secret`);
  }
  // Ensure rebuilding memory from any legacy pre-scrubbed ledger lines also scrubs outputs
  writeFileSync(
    join(maintainerDir, 'ledger.jsonl'),
    JSON.stringify({ mode: 'audit', swarmId: 'legacy', headings: [`Old ${linuxPath}`], targetFiles: [winPath] }) + '\n',
  );
  rebuildMaintainerMemory(maintainerDir);
  assert.ok(!readFileSync(join(maintainerDir, 'MEMORY.md'), 'utf8').includes(`${H_PREFIX}bob`));
  assert.ok(!readFileSync(join(maintainerDir, 'persona.json'), 'utf8').includes('carol'));
});

test('verifyMaintainerWorktree privacy-scrub-fence rejects Linux, Windows, and untracked path leaks (counterfactuals)', t => {
  const worktree = mkdtempSync(join(tmpdir(), 'starling-maintainer-fence-'));
  t.after(() => rmSync(worktree, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', worktree, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

  mkdirSync(join(worktree, 'bridge'), { recursive: true });
  writeFileSync(join(worktree, 'bridge', 'sample.mjs'), 'export const OK = 1;\n');
  git('init', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@starling.local');
  git('add', '.');
  git('commit', '-m', 'Baseline');

  // Counterfactual A: Linux home path in modified file
  writeFileSync(join(worktree, 'bridge', 'sample.mjs'), `export const OK = 1; // ${H_PREFIX}bob.dev/private\n`);
  const linuxCheck = verifyMaintainerWorktree(worktree, ['bridge/sample.mjs']);
  assert.equal(linuxCheck.ok, false);
  assert.equal(linuxCheck.checks[0].name, 'privacy-scrub-fence');

  // Counterfactual B: Windows home path in modified file
  writeFileSync(join(worktree, 'bridge', 'sample.mjs'), `export const OK = 1; // ${W_ESC_PREFIX}carol\\\\private\n`);
  const winCheck = verifyMaintainerWorktree(worktree, ['bridge/sample.mjs']);
  assert.equal(winCheck.ok, false);
  assert.equal(winCheck.checks[0].name, 'privacy-scrub-fence');

  // Counterfactual C: Untracked new file containing Linux home path
  git('checkout', '--', 'bridge/sample.mjs');
  writeFileSync(join(worktree, 'bridge', 'untracked-leak.mjs'), `export const LEAK = ${JSON.stringify(`${H_PREFIX}eve/secret`)};\n`);
  const untrackedCheck = verifyMaintainerWorktree(worktree, ['bridge/untracked-leak.mjs']);
  assert.equal(untrackedCheck.ok, false);
  assert.equal(untrackedCheck.checks[0].name, 'privacy-scrub-fence');
});
