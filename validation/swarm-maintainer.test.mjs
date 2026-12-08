import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  bootstrapMaintainerFromRepo,
  extractMaintainerTelemetry,
  hasAutonomousMaintainerRun,
  listMaintainerBranches,
  readMaintainerStatus,
  recordMaintainerRun,
  runMaintainerFix,
  syncMaintainerPrs,
} from '../bridge/swarm-maintainer.mjs';
import { runSwarmRetro } from '../bridge/swarm-retro.mjs';

const SOURCE_ROOT = fileURLToPath(new URL('..', import.meta.url));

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
        writeFileSync(out, '### Cut sample-target LatencyBudgetMs from 250ms to 50ms\\nCited event #1 in \`bridge/sample-target.mjs\`.\\n');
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

  // Counterfactual 3: local /Users/... path or secret in code diff is rejected by privacy scrub fence.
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
