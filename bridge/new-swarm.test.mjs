import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  inspectLeadHarnesses,
  isWorkerEligibleModel,
  launchSwarm,
  leadBrief,
  leadModelOptions,
  newSwarmPage,
  pickFolder,
  route,
  swarmIdFor,
  unavailableLeadNotice,
} from './new-swarm.mjs';
import { planBirdStop } from './bird-stop.mjs';
import { accountKey } from './claude-statusline.mjs';
import { loadSwarmsRegistry, saveSwarmsRegistry } from './multi-swarm.mjs';

const execFileAsync = promisify(execFile);
const repoRoot = fileURLToPath(new URL('..', import.meta.url));

function makeTmp(t, prefix = 'starling-new-swarm-') {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function sampleCatalog({ mainClaude = true } = {}) {
  return {
    claude: {
      harness: 'Claude Code',
      models: mainClaude
        ? [
            { id: 'claude-fable-5-2', section: 'main', intendedRole: 'frontier_advisor', workerEligible: false, hasUsageDrawdownWarning: true },
            { id: 'claude-opus-4-6', section: 'main', intendedRole: 'workhorse', workerEligible: true, hasUsageDrawdownWarning: false, efforts: ['low', 'medium', 'high'], recommendedEffort: 'medium' },
            { id: 'claude-sonnet-4-6', section: 'main', intendedRole: 'balanced_fast', workerEligible: true, hasUsageDrawdownWarning: false, efforts: ['low', 'medium', 'high'], recommendedEffort: 'medium' },
            { id: 'claude-old-3-5', section: 'main', intendedRole: 'workhorse', workerEligible: false, deprecationNotice: 'Deprecated' },
          ]
        : [
            { id: 'opus', section: 'alias', intendedRole: 'workhorse', workerEligible: true, hasUsageDrawdownWarning: false, efforts: ['low', 'medium', 'high'], recommendedEffort: 'medium' },
            { id: 'sonnet', section: 'alias', intendedRole: 'balanced_fast', workerEligible: true, hasUsageDrawdownWarning: false, efforts: ['low', 'medium', 'high'], recommendedEffort: 'medium' },
          ],
    },
    codex: {
      harness: 'Codex',
      models: [
        { id: 'gpt-5-astra', section: 'main', intendedRole: 'frontier_advisor', workerEligible: false, isLegacy: false, priority: 2 },
        { id: 'gpt-6.2-sol', section: 'main', intendedRole: 'workhorse', workerEligible: true, isLegacy: false, priority: 1, efforts: ['medium', 'high', 'xhigh'] },
      ],
    },
    antigravity: {
      harness: 'Antigravity',
      models: [
        { id: 'pro', section: 'main', intendedRole: 'workhorse', workerEligible: true },
        { id: 'flash', section: 'main', intendedRole: 'workhorse_fast', workerEligible: true },
      ],
    },
  };
}

test('swarmIdFor generates safe unique slugs and avoids reserving starling', () => {
  assert.equal(swarmIdFor('/tmp/My App!'), 'my-app');
  assert.equal(swarmIdFor('/tmp/starling'), 's-starling');
  assert.equal(swarmIdFor('/tmp/my-app', ['my-app']), 'my-app-2');
  assert.equal(swarmIdFor('/tmp/my-app', ['my-app', 'my-app-2']), 'my-app-3');
  assert.equal(swarmIdFor('/tmp/---'), 'swarm');
  assert.ok(swarmIdFor('/tmp/' + 'a'.repeat(40)).length <= 24);
});

test('leadBrief avoids agent-only Help Board Rider contradiction and passes cli prefix to end and summary', () => {
  const brief = leadBrief({ root: '/srv/starling', swarm: 'app', dir: '/work/app', goal: 'Ship dark mode' });
  assert.match(brief, /node "\/srv\/starling\/starling" <command> --swarm app/);
  assert.match(brief, /node "\/srv\/starling\/starling" end --swarm app/);
  assert.match(brief, /node "\/srv\/starling\/starling" summary --swarm app/);
  assert.match(brief, /PROJECT_ROOM\.md/);
  assert.match(brief, /Do next/);
  assert.match(brief, /Help Board is agent-only/i);
  assert.doesNotMatch(brief, /Rider card|watches the board, and answers only there/i);
});

test('isWorkerEligibleModel and leadModelOptions filter advisor/deprecated models, support alias fallback, and respect capacity', t => {
  const catalog = sampleCatalog({ mainClaude: true });
  assert.equal(isWorkerEligibleModel(catalog.claude.models[0]), false);
  assert.equal(isWorkerEligibleModel(catalog.claude.models[1]), true);
  assert.equal(isWorkerEligibleModel(catalog.claude.models[3]), false);
  assert.equal(isWorkerEligibleModel(catalog.codex.models[0]), false);

  const opts = leadModelOptions({
    catalog,
    capacity: {},
    checkHarness: () => '',
    hasAgyHub: () => false,
  });
  const ids = opts.map(o => o.id);
  assert.deepEqual(ids, ['claude:claude-opus-4-6', 'claude:claude-sonnet-4-6', 'codex:gpt-6.2-sol']);
  assert.equal(opts.filter(o => o.selected).length, 1);
  assert.equal(opts.find(o => o.selected)?.id, 'claude:claude-opus-4-6');

  // Alias fallback when main cache is absent, and Codex exhausted.
  const futureReset = new Date(Date.now() + 3600_000).toISOString();
  const aliasOpts = leadModelOptions({
    catalog: sampleCatalog({ mainClaude: false }),
    capacity: { codex: { harness: 'codex', state: 'exhausted', resetsAt: futureReset, observedAt: new Date().toISOString() } },
    checkHarness: () => '',
    hasAgyHub: () => true,
  });
  assert.deepEqual(aliasOpts.map(o => o.id), ['claude:opus', 'claude:sonnet', 'antigravity:pro', 'antigravity:flash']);
  assert.equal(aliasOpts.filter(o => o.selected).length, 1);

  // When Claude + Codex are exhausted/missing, Antigravity remains selectable and selected.
  const agyOnly = leadModelOptions({
    catalog,
    capacity: {
      'claude:abc': { harness: 'claude', account: 'abc', state: 'exhausted', resetsAt: futureReset, observedAt: new Date().toISOString() },
      codex: { harness: 'codex', state: 'exhausted', resetsAt: futureReset, observedAt: new Date().toISOString() },
    },
    checkHarness: () => '',
    hasAgyHub: () => true,
  });
  assert.deepEqual(agyOnly.map(o => o.id), ['antigravity:pro', 'antigravity:flash']);
  assert.equal(agyOnly.find(o => o.selected)?.id, 'antigravity:flash');

  // All unavailable yields empty options and descriptive notice.
  const none = leadModelOptions({
    catalog,
    capacity: { codex: { harness: 'codex', state: 'exhausted', resetsAt: futureReset, observedAt: new Date().toISOString() } },
    checkHarness: h => (h === 'claude' ? 'Claude Code is not logged in' : ''),
    hasAgyHub: () => false,
  });
  assert.deepEqual(none, []);
  const notice = unavailableLeadNotice({
    catalog,
    capacity: { codex: { harness: 'codex', state: 'exhausted', resetsAt: futureReset, observedAt: new Date().toISOString() } },
    checkHarness: h => (h === 'claude' ? 'Claude Code is not logged in' : ''),
    hasAgyHub: () => false,
  });
  assert.match(notice, /Claude Code is not logged in/);
  assert.match(notice, /Codex is out of capacity/);
  assert.match(notice, /Antigravity desktop hub not detected/);

  // Stale runtime/agy-ls-env.json with no live hubs must NOT advertise Antigravity.
  const staleDir = makeTmp(t, 'starling-stale-agy-');
  writeFileSync(join(staleDir, 'agy-ls-env.json'), JSON.stringify({ lsAddress: '127.0.0.1:9999', csrfToken: 'stale' }));
  const staleOpts = leadModelOptions({
    runtimeDir: staleDir,
    catalog,
    capacity: {
      'claude:abc': { harness: 'claude', account: 'abc', state: 'exhausted', resetsAt: futureReset, observedAt: new Date().toISOString() },
      codex: { harness: 'codex', state: 'exhausted', resetsAt: futureReset, observedAt: new Date().toISOString() },
    },
    checkHarness: () => '',
    hubs: [],
    env: {},
  });
  assert.deepEqual(staleOpts, []);

  // Account-scoped Claude capacity: exhausted acctA in harness-capacity.json must NOT block healthy acctB.
  const capDir = makeTmp(t, 'starling-acct-cap-');
  const acctADir = join(capDir, 'claude-a');
  const acctBDir = join(capDir, 'claude-b');
  mkdirSync(acctADir, { recursive: true });
  mkdirSync(acctBDir, { recursive: true });
  const keyA = accountKey({ CLAUDE_CONFIG_DIR: acctADir });
  const keyB = accountKey({ CLAUDE_CONFIG_DIR: acctBDir });
  writeFileSync(join(capDir, 'harness-capacity.json'), JSON.stringify({
    version: 1,
    accounts: {
      [`claude:${keyA}`]: {
        harness: 'claude',
        account: keyA,
        state: 'exhausted',
        resetsAt: futureReset,
        observedAt: new Date().toISOString(),
        source: 'Claude Code status line',
      },
    },
  }));
  const acctAStatus = inspectLeadHarnesses({
    runtimeDir: capDir,
    catalog,
    checkHarness: () => '',
    hubs: [],
    env: { CLAUDE_CONFIG_DIR: acctADir },
  });
  assert.equal(acctAStatus.claude.available, false);
  const acctBStatus = inspectLeadHarnesses({
    runtimeDir: capDir,
    catalog,
    checkHarness: () => '',
    hubs: [],
    env: { CLAUDE_CONFIG_DIR: acctBDir },
  });
  assert.equal(acctBStatus.claude.available, true);
  assert.notEqual(keyA, keyB);
  const acctBOpts = leadModelOptions({
    runtimeDir: capDir,
    catalog,
    checkHarness: () => '',
    hubs: [],
    env: { CLAUDE_CONFIG_DIR: acctBDir },
  });
  assert.ok(acctBOpts.some(o => o.harness === 'claude'));
});

test('pickFolder handles Windows EnableVisualStyles, macOS cancel, and Linux error', async () => {
  const calls = [];
  const winOut = await pickFolder({
    platform: 'win32',
    exec: async (cmd, args, opts) => {
      calls.push({ cmd, args, opts });
      return { stdout: 'D:\\Projects\\Demo\r\n' };
    },
  });
  assert.equal(winOut, 'D:\\Projects\\Demo');
  assert.equal(calls[0].cmd, 'powershell.exe');
  assert.equal(calls[0].opts.windowsHide, true);
  assert.match(calls[0].args.join(' '), /EnableVisualStyles\(\)/);

  const macCanceled = await pickFolder({
    platform: 'darwin',
    exec: async () => { throw new Error('User canceled'); },
  });
  assert.equal(macCanceled, '');

  await assert.rejects(() => pickFolder({ platform: 'linux' }), /No folder window on this system/);
});

test('launchSwarm respects capacity, blocks advisor models, isolates existing/root swarms, and rolls back on failure', async t => {
  const base = makeTmp(t);
  const root = join(base, 'starling');
  const runtimeDir = join(root, 'runtime');
  const project = join(base, 'my-app');
  mkdirSync(join(root, 'templates'), { recursive: true });
  mkdirSync(runtimeDir, { recursive: true });
  mkdirSync(project, { recursive: true });
  writeFileSync(join(root, 'templates', 'PROJECT_ROOM.md'), '# Template Room\n');

  const catalog = sampleCatalog();
  const futureReset = new Date(Date.now() + 3600_000).toISOString();

  // Counterfactual 1: advisor models are rejected before any CLI command runs.
  let ran = 0;
  await assert.rejects(() => launchSwarm({
    root, runtimeDir, dir: project, goal: 'Build feature X',
    leadModel: 'claude-fable-5-2', catalog, capacity: {}, checkHarness: () => '', hasAgyHub: () => false,
    run: async () => { ran++; return ''; },
  }), /advisor\/heavy-quota/);
  await assert.rejects(() => launchSwarm({
    root, runtimeDir, dir: project, goal: 'Build feature X',
    leadModel: 'codex:gpt-5-astra', catalog, capacity: {}, checkHarness: () => '', hasAgyHub: () => false,
    run: async () => { ran++; return ''; },
  }), /advisor\/heavy-quota/);
  assert.equal(ran, 0);

  // Counterfactual 2: when Codex is exhausted, launchSwarm passes --codex 0 (not --codex 1).
  const calls = [];
  const res1 = await launchSwarm({
    root, runtimeDir, dir: project, goal: 'Implement dark mode with tests',
    trust: true, catalog,
    capacity: { codex: { harness: 'codex', state: 'exhausted', resetsAt: futureReset, observedAt: new Date().toISOString() } },
    checkHarness: () => '', hasAgyHub: () => false,
    run: async args => { calls.push(args); return ''; },
  });
  assert.equal(res1.swarm, 'my-app');
  assert.equal(res1.harness, 'claude');
  assert.equal(res1.model, 'claude-opus-4-6');
  assert.equal(existsSync(join(project, 'PROJECT_ROOM.md')), true);
  assert.equal(calls[1][0], 'spawn');
  assert.equal(calls[1][1], 'claude');
  assert.ok(calls[1].includes('--trust'));
  assert.equal(calls[2][calls[2].indexOf('--codex') + 1], '0');
  assert.equal(calls[2][calls[2].indexOf('--claude') + 1], '3', 'one lead and both fallback workers on Claude');
  assert.equal(res1.staffing.target, 2);
  assert.equal(res1.staffing.claude, 2);
  assert.equal(res1.staffing.codex, 0);
  assert.ok(calls[2].includes('--trust'));
  assert.equal(calls[3][calls[3].indexOf('--thread') + 1], 'my-app-lead');
  assert.ok(calls[3].at(-1).includes(`--lead @${res1.lead} --ready N --antigravity 0 --trust`));

  // Counterfactual 3: existing or ended swarm in registry for the same folder is never hijacked (and root never becomes 'starling').
  saveSwarmsRegistry(runtimeDir, {
    defaultSwarmId: 'starling',
    swarms: {
      starling: { id: 'starling', directory: root },
      'my-app': { id: 'my-app', directory: project, endedAt: '2026-12-01T00:00:00.000Z' },
    },
  });
  const calls2 = [];
  const res2 = await launchSwarm({
    root, runtimeDir, dir: project, goal: 'Second task in same folder',
    catalog,
    capacity: { 'claude:a': { harness: 'claude', account: 'a', state: 'exhausted', resetsAt: futureReset, observedAt: new Date().toISOString() } },
    checkHarness: () => '', hasAgyHub: () => false,
    run: async args => { calls2.push(args); return ''; },
  });
  assert.equal(res2.swarm, 'my-app-2');
  assert.equal(res2.harness, 'codex');
  assert.equal(res2.model, 'gpt-6.2-sol');
  assert.ok(!calls2[1].includes('--trust'), 'codex spawn must never pass --trust');
  assert.equal(calls2[2][calls2[2].indexOf('--claude') + 1], '0');
  assert.equal(calls2[2][calls2[2].indexOf('--codex') + 1], '3', 'one lead and both fallback workers on Codex');
  assert.doesNotMatch(calls2[3].at(-1), /--trust/);

  // Legacy bare leadModel resolves harness via catalog/prefix.
  const bareCodex = await launchSwarm({
    root, runtimeDir, dir: project, goal: 'Run with legacy bare codex model',
    leadModel: 'gpt-6.2-sol', catalog, capacity: {}, checkHarness: () => '', hasAgyHub: () => false,
    run: async () => '',
  });
  assert.equal(bareCodex.harness, 'codex');
  assert.equal(bareCodex.model, 'gpt-6.2-sol');

  const resRoot = await launchSwarm({
    root, runtimeDir, dir: root, goal: 'Work inside starling checkout',
    catalog, capacity: {}, checkHarness: () => '', hasAgyHub: () => false,
    run: async () => '',
  });
  assert.equal(resRoot.swarm, 's-starling');

  // Counterfactual 4a: zombie registry cleanup on step-2 (spawn) failure.
  const spawnFailDir = join(base, 'spawn-fail-proj');
  mkdirSync(spawnFailDir);
  const sfCalls = [];
  await assert.rejects(() => launchSwarm({
    root, runtimeDir, dir: spawnFailDir, goal: 'Fail during step 2 spawn',
    catalog, capacity: {}, checkHarness: () => '', hasAgyHub: () => false,
    run: async args => {
      sfCalls.push(args);
      if (args[0] === 'up') {
        const reg = loadSwarmsRegistry(runtimeDir);
        reg.swarms['spawn-fail-proj'] = { id: 'spawn-fail-proj', directory: spawnFailDir };
        saveSwarmsRegistry(runtimeDir, reg);
        return '';
      }
      if (args[0] === 'spawn') throw new Error('simulated spawn failure');
      return '';
    },
  }), /simulated spawn failure/);
  assert.equal(sfCalls.some(a => a[0] === 'stop'), false, 'never calls stop when spawn itself failed');
  assert.equal(Object.hasOwn(loadSwarmsRegistry(runtimeDir).swarms, 'spawn-fail-proj'), false);
  assert.equal(existsSync(join(spawnFailDir, 'PROJECT_ROOM.md')), false);

  // Counterfactual 4b: rollback cleans up spawned lead, registry entry, and newly created PROJECT_ROOM.md on step-3 failure.
  const freshDir = join(base, 'rollback-proj');
  mkdirSync(freshDir);
  const rbCalls = [];
  await assert.rejects(() => launchSwarm({
    root, runtimeDir, dir: freshDir, goal: 'Fail during step 3 up',
    catalog, capacity: {}, checkHarness: () => '', hasAgyHub: () => false,
    run: async args => {
      rbCalls.push(args);
      if (args[0] === 'up') {
        if (args.includes('--lead') && args[args.indexOf('--lead') + 1] === 'cli') {
          const reg = loadSwarmsRegistry(runtimeDir);
          reg.swarms['rollback-proj'] = { id: 'rollback-proj', directory: freshDir };
          saveSwarmsRegistry(runtimeDir, reg);
          return '';
        }
        throw new Error('simulated up failure');
      }
      return '';
    },
  }), /simulated up failure/);
  assert.equal(rbCalls.some(a => a[0] === 'stop' && /^@lead/.test(a[1]) && !a.includes('--swarm')), true);
  assert.equal(Object.hasOwn(loadSwarmsRegistry(runtimeDir).swarms, 'rollback-proj'), false);
  assert.equal(existsSync(join(freshDir, 'PROJECT_ROOM.md')), false);

  // Counterfactual 4c: dispatch failure removes swarms[swarm] BEFORE stopping lead & Step-3 workers,
  // so real planBirdStop allows stopping @lead and Step-3 workers without lead-protection refusal.
  const dispFailDir = join(base, 'disp-fail-proj');
  mkdirSync(dispFailDir);
  let leadStillInRegistryAtStop = null;
  let spawnedLeadHandle = '';
  const stoppedHandles = [];
  await assert.rejects(() => launchSwarm({
    root, runtimeDir, dir: dispFailDir, goal: 'Fail during step 4 dispatch',
    catalog, capacity: {}, checkHarness: () => '', hasAgyHub: () => false,
    run: async args => {
      if (args[0] === 'spawn') {
        spawnedLeadHandle = args[args.indexOf('--name') + 1];
        return '';
      }
      if (args[0] === 'up') {
        const reg = loadSwarmsRegistry(runtimeDir);
        const leadFlagIdx = args.indexOf('--lead');
        const leadVal = leadFlagIdx >= 0 ? args[leadFlagIdx + 1] : '';
        reg.swarms['disp-fail-proj'] = {
          id: 'disp-fail-proj',
          directory: dispFailDir,
          ...(leadVal.startsWith('@') ? { lead: { handle: leadVal.slice(1) }, handles: [leadVal.slice(1), 'worker1'] } : {}),
        };
        saveSwarmsRegistry(runtimeDir, reg);
        return '';
      }
      if (args[0] === 'dispatch') throw new Error('simulated dispatch failure');
      if (args[0] === 'stop') {
        const currentReg = loadSwarmsRegistry(runtimeDir);
        leadStillInRegistryAtStop = Object.hasOwn(currentReg.swarms, 'disp-fail-proj');
        assert.equal(args.includes('--swarm'), false, 'rollback stop must omit --swarm after deleting swarms[swarm]');
        // Verify real planBirdStop accepts the stop call without lead-protection error.
        planBirdStop({
          handle: args[1],
          swarms: currentReg.swarms,
          roster: [
            { name: `disp-fail-proj-${spawnedLeadHandle}`, base_name: spawnedLeadHandle, tag: 'disp-fail-proj', status: 'listening' },
            { name: 'disp-fail-proj-worker1', base_name: 'worker1', tag: 'disp-fail-proj', status: 'listening' },
          ],
        });
        stoppedHandles.push(args[1]);
        return '';
      }
      return '';
    },
  }), /simulated dispatch failure/);
  assert.equal(leadStillInRegistryAtStop, false, 'swarms[swarm] must be deleted before calling stop on @lead');
  assert.equal(stoppedHandles.includes('@worker1'), true, 'non-lead handles in swarm must also be stopped on rollback');
  assert.equal(stoppedHandles.some(h => h === `@${spawnedLeadHandle}`), true);

  // Counterfactual 5: per-folder launch lock blocks concurrent double-submits.
  const lockDir = join(base, 'lock-proj');
  mkdirSync(lockDir);
  let releaseFirst;
  const firstPending = new Promise(resolve => { releaseFirst = resolve; });
  const firstLaunch = launchSwarm({
    root, runtimeDir, dir: lockDir, goal: 'First concurrent launch',
    catalog, capacity: {}, checkHarness: () => '', hasAgyHub: () => false,
    run: async args => { if (args[0] === 'up') await firstPending; return ''; },
  });
  await assert.rejects(() => launchSwarm({
    root, runtimeDir, dir: lockDir, goal: 'Duplicate concurrent launch',
    catalog, capacity: {}, checkHarness: () => '', hasAgyHub: () => false,
    run: async () => '',
  }), /already in progress/);
  releaseFirst();
  await firstLaunch;
});

test('board estimates independent work and passes matching worker targets, lead and opt-in peer', async t => {
  const root = makeTmp(t);
  const dir = join(root, 'project');
  mkdirSync(dir);
  const calls = [];
  const started = await launchSwarm({
    root, runtimeDir: root, dir, goal: 'Review 17 independent workstreams',
    leadHarness: 'codex', antigravity: true, catalog: sampleCatalog(),
    capacity: {}, checkHarness: () => '', hasAgyHub: () => true,
    loadClaudeConfig: () => ({ projects: { [dir]: { hasTrustDialogAccepted: true } } }),
    run: async args => { calls.push(args); return ''; },
  });
  const { staffing, lead } = started;
  const registration = calls[0];
  const staffedUp = calls[2];
  const cliTarget = harness => Number(staffedUp[staffedUp.indexOf(`--${harness}`) + 1]);
  assert.equal(cliTarget('claude') + cliTarget('codex'), 18, '17 workers and a separate lead');
  assert.equal(staffing.target, 17);
  assert.equal(staffing.claude + staffing.codex, 17);
  assert.ok(staffing.claude > 0 && staffing.codex > 0);
  assert.equal(staffing.antigravity, 1);
  for (const harness of ['claude', 'codex', 'antigravity']) {
    const flag = `--${harness}`;
    assert.equal(registration[registration.indexOf(flag) + 1], '0');
    assert.equal(cliTarget(harness), staffing[harness] + (harness === 'codex' ? 1 : 0));
  }
  const brief = calls[3].at(-1);
  assert.ok(brief.includes(`${staffing.claude} Claude and ${staffing.codex} Codex workers`));
  assert.ok(brief.includes(staffing.reason));
  assert.ok(brief.includes(`up --swarm project --lead @${lead} --ready N --antigravity 0`));
  assert.match(brief, /fixed count or limit/);
  assert.doesNotMatch(brief, /--trust/);
});

test('board allocates around a Claude folder trust prompt and respects explicit consent', async t => {
  const root = makeTmp(t);
  const dir = join(root, 'project');
  mkdirSync(dir);
  const calls = [];
  const options = {
    root, runtimeDir: root, dir, goal: 'Review 8 independent reports',
    leadHarness: 'codex', catalog: sampleCatalog(),
    capacity: {}, checkHarness: () => '', hasAgyHub: () => false,
    loadClaudeConfig: () => ({ projects: {} }),
    run: async args => { calls.push(args); return ''; },
  };
  const { staffing } = await launchSwarm(options);
  assert.equal(staffing.claude, 0);
  assert.equal(staffing.codex, 8);
  assert.equal(calls[2][calls[2].indexOf('--claude') + 1], '0');
  assert.equal(calls[2][calls[2].indexOf('--codex') + 1], '9');
  assert.ok(calls.every(args => !args.includes('--trust')));
  calls.length = 0;
  const trusted = await launchSwarm({ ...options, trust: true });
  assert.equal(trusted.staffing.claude, 4);
  assert.equal(trusted.staffing.codex, 4);
  assert.ok(calls[2].includes('--trust'));
});

test('newSwarmPage and route handle GET/POST, escape token, avoid broadcast on GET, and strip bird env', async t => {
  const base = makeTmp(t);
  const root = join(base, 'checkout');
  const runtimeDir = join(root, 'runtime');
  const targetDir = join(base, 'proj');
  mkdirSync(join(root, 'ui'), { recursive: true });
  mkdirSync(runtimeDir, { recursive: true });
  mkdirSync(targetDir, { recursive: true });
  writeFileSync(join(root, 'ui', 'new-swarm.mjs'), '// client stub\n');
  // Fake starling CLI inside temp checkout to verify env stripping and error extraction end-to-end.
  writeFileSync(join(root, 'starling'), [
    'import { writeFileSync } from "node:fs";',
    'const args = process.argv.slice(2);',
    'if (args[0] === "dispatch") {',
    '  const envKeys = Object.keys(process.env).filter(k => /^(HCOM_|CLAUDE|CODEX_|ANTIGRAVITY_|STARLING_CLI_NAME)/.test(k));',
    '  writeFileSync(process.env.TEST_ENV_RECORD, JSON.stringify({ envKeys, claudeConfigDir: process.env.CLAUDE_CONFIG_DIR || null }));',
    '}',
    'if (args.includes("fail-cmd")) { console.error("starling error: Bad fixture failure"); process.exit(1); }',
  ].join('\n'));

  const html = newSwarmPage({
    token: 't"ok<en>',
    models: [],
    capacityNotice: 'Claude Code: out of capacity',
  });
  assert.match(html, /content="t&quot;ok&lt;en&gt;"/);
  assert.match(html, /select option \{ background: var\(--surface\)/);
  assert.match(html, /id="go" disabled/);
  assert.match(html, /Claude Code: out of capacity/);

  let broadcasts = 0;
  const readJsonBody = req => new Promise((res, rej) => {
    let buf = '';
    req.on('data', c => { buf += c; });
    req.on('end', () => { try { res(JSON.parse(buf)); } catch (e) { rej(e); } });
  });
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const handled = await route(req, res, url, readJsonBody, {
      root,
      runtimeDir,
      token: 'secret-token',
      models: () => [{ id: 'claude:opus', label: 'Claude Code · opus', selected: true }],
      onLaunched: () => { broadcasts++; },
      pick: async () => '/picked/path',
      launch: async opts => {
        if (opts.goal === 'trigger-env') {
          await opts.run(['dispatch']);
          return { swarm: 'proj', lead: 'leadabcd', directory: opts.dir };
        }
        if (opts.goal === 'trigger-cli-fail') {
          await opts.run(['fail-cmd']);
        }
        return { swarm: 'proj', lead: 'leadabcd', directory: opts.dir };
      },
    });
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const getNew = await fetch(`${baseUrl}/new`);
  assert.equal(getNew.status, 200);
  assert.match(getNew.headers.get('content-security-policy') || '', /script-src 'self'/);
  assert.match(await getNew.text(), /Claude Code · opus/);
  assert.equal(broadcasts, 0);

  const getJs = await fetch(`${baseUrl}/ui/new-swarm.mjs`);
  assert.equal(getJs.status, 200);
  assert.equal(broadcasts, 0);

  const pickRes = await fetch(`${baseUrl}/api/pick-folder`, { method: 'POST' });
  assert.equal(pickRes.status, 200);
  assert.deepEqual(await pickRes.json(), { ok: true, path: '/picked/path' });
  assert.equal(broadcasts, 0);

  // Invalid JSON returns 400 cleanly.
  const badJson = await fetch(`${baseUrl}/api/new-swarm`, { method: 'POST', body: '{not-json' });
  assert.equal(badJson.status, 400);
  assert.equal((await badJson.json()).ok, false);

  // Env stripping check (strip bird vars + STARLING_CLI_NAME while preserving CLAUDE_CONFIG_DIR).
  const envOut = join(base, 'env-record.json');
  const prev = {
    HCOM_DIR: process.env.HCOM_DIR,
    CLAUDECODE: process.env.CLAUDECODE,
    CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR,
    STARLING_CLI_NAME: process.env.STARLING_CLI_NAME,
    TEST_ENV_RECORD: process.env.TEST_ENV_RECORD,
  };
  process.env.HCOM_DIR = '/tmp/leak';
  process.env.CLAUDECODE = '1';
  process.env.CLAUDE_CONFIG_DIR = '/tmp/custom-claude';
  process.env.STARLING_CLI_NAME = 'bird-cli';
  process.env.TEST_ENV_RECORD = envOut;
  t.after(() => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  const okPost = await fetch(`${baseUrl}/api/new-swarm`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ dir: targetDir, goal: 'trigger-env' }),
  });
  assert.equal(okPost.status, 200);
  assert.equal(broadcasts, 1);
  assert.deepEqual(JSON.parse(readFileSync(envOut, 'utf8')), {
    envKeys: ['CLAUDE_CONFIG_DIR'],
    claudeConfigDir: '/tmp/custom-claude',
  });

  // CLI failure returns 400 with extracted starling error message.
  const failPost = await fetch(`${baseUrl}/api/new-swarm`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ dir: targetDir, goal: 'trigger-cli-fail' }),
  });
  assert.equal(failPost.status, 400);
  assert.deepEqual(await failPost.json(), { ok: false, error: 'Bad fixture failure' });
});

test('starling new --help, --url, and invalid flags behave consistently', async t => {
  const help = await execFileAsync(process.execPath, ['starling', 'new', '--help'], { cwd: repoRoot, encoding: 'utf8' });
  assert.match(help.stdout, /\.\/starling new \[--url\]/);

  await assert.rejects(
    () => execFileAsync(process.execPath, ['starling', 'new', '--bogus'], { cwd: repoRoot, encoding: 'utf8' }),
    err => /Unknown option "--bogus"/.test(err.stderr),
  );

  // Isolated fixture so ensureBridgeRunning() never touches repoRoot/runtime.
  const base = makeTmp(t, 'starling-cli-new-');
  const code = join(base, 'checkout');
  mkdirSync(join(code, 'bridge'), { recursive: true });
  for (const rel of ['starling', 'bridge/hcom-fast.mjs', 'bridge/multi-swarm.mjs', 'bridge/agy-ls.mjs', 'bridge/runnable.mjs']) {
    writeFileSync(join(code, rel), readFileSync(join(repoRoot, rel)));
  }
  const healthServer = createServer((req, res) => {
    if (req.url === '/api/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, root: code, pid: process.pid }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise(resolve => healthServer.listen(0, '127.0.0.1', resolve));
  t.after(() => healthServer.close());
  const port = healthServer.address().port;

  const urlRes = await execFileAsync(process.execPath, ['starling', 'new', '--url'], {
    cwd: code,
    env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: base, STARLING_PORT: String(port) },
    encoding: 'utf8',
  });
  assert.equal(urlRes.stdout.trim(), `http://127.0.0.1:${port}/new`);
});
