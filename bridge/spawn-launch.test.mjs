// Release A1: a new user's first `./starling spawn` works or says exactly what stopped it.
// The CLI cases run a copy of Starling against a fake hcom and a fake HOME: they never launch a real bird,
// never touch the live hcom database, and never read or write the real ~/.claude.json.
// Run: node bridge/spawn-launch.test.mjs
//      STARLING_SRC=<another checkout> node bridge/spawn-launch.test.mjs   (the CLI cases against that tree)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  antigravityBootstrapPrompt, antigravitySpawnArgv, antigravitySpawnInput, birdBaseName, birdNotes, claudeAllowedTools, claudeStatusLineSettings, claudeTrustedKey, describeHcomError, explainLaunch,
  allocateStaffing, estimateStaffing, queueStaffing, launchEnv, launchState, parseLaunchJson,
  planWorktree, recordClaudeTrust, TRUST_PROMPT_RE, upDirectory, waitForLaunch,
} from './spawn-launch.mjs';
import { formatDoctor, redactDoctorChecks, runDoctor, versionAtLeast } from './doctor.mjs';
import { projectWork } from './swarm-work.mjs';
import { homeRoomFile } from './multi-swarm.mjs';

// Worker targets describe independent work in one wave, excluding the lead.
{
  const target = goal => estimateStaffing({ goal }).target;
  assert.equal(target('Review 17 independent modules.'), 17);
  assert.equal(target('Run 5 checks in parallel, then write the report.'), 5);
  assert.equal(target('Check 9000 records, then publish version 17.'), 2);
  assert.equal(target('Run these in parallel:\n- West report\n  - Footnotes\n- East report\n- South report'), 3);
  assert.equal(target('Run in order:\n1. Read\n2. Write\n3. Publish'), 2);
  assert.equal(target('Review 100 independent modules.'), 24);
  assert.equal(estimateStaffing({ goal: 'Review 8 independent modules.', ready: 1 }).target, 1);
  assert.equal(estimateStaffing({ ready: 0 }).target, 0);
  assert.equal(target('Review 5,000 datasets in parallel.'), 24);
  assert.equal(target('Run six checks in parallel.'), 6);
  assert.equal(target('Test 12 modules in parallel with at most 2 workers.'), 2);
  assert.equal(target('Do not process 20 datasets in parallel. Run them one at a time.'), 1);
  assert.equal(target('Set a concurrency limit of 4 to process 16 independent shards.'), 4);
  assert.equal(target('Please use 17 birds.'), 17);
  assert.equal(target('Review 12 independent reports. Use one worker per report.'), 12);
  assert.equal(target('Use 1 worker for each of 8 independent checks.'), 8);
  assert.equal(target('Review 18 independent reports using a single worker.'), 1);
  assert.equal(target('Do not run in parallel:\n- A\n- B\n- C\n- D'), 1);
  assert.equal(estimateStaffing({ goal: 'Use only three workers.', ready: 8 }).target, 3);
  const available = { claude: true, codex: true };
  assert.deepEqual(allocateStaffing({ target: 5, available }), { claude: 3, codex: 2 });
  assert.deepEqual(allocateStaffing({ target: 4, available, have: { claude: 0, codex: 3 } }), { claude: 1, codex: 3 });
  assert.deepEqual(allocateStaffing({ target: 3, have: { codex: 5 }, available }), { claude: 0, codex: 5 });
  assert.deepEqual(allocateStaffing({ target: 17, available: { codex: true } }), { claude: 0, codex: 17 });
  assert.deepEqual(allocateStaffing({ target: 5, available: {} }), { claude: 0, codex: 0 });
  const requests = Array.from({ length: 15 }, () => ({ type: 'backlog', state: 'open' }));
  for (const state of ['dispatching', 'claimed']) requests.push({ type: 'backlog', state, assignedTo: 'tern' });
  requests.push({ type: 'backlog', state: 'done' }, { type: 'human', state: 'open' }, { type: 'help', state: 'open' });
  assert.equal(queueStaffing({ requests }), 16);
  assert.equal(queueStaffing({ requests, occupiedWorkers: 3 }), 18);
  assert.equal(queueStaffing({ requests: [] }), 0);
  assert.throws(() => queueStaffing({}), /queue/i);
  const entry = { id: 'orbit', goal: { startedAt: 'wave' }, stage: {
    board: ['busy', 'claimed', 'booting', 'extra'].map(id => ({ ownerId: `orbit/${id}`, lane: 'doing' })),
  } };
  const workers = ['busy', 'claimed', 'booting', 'extra'].map(handle => ({
    handle, agent: {}, provider: handle === 'extra' ? 'antigravity' : 'codex',
    state: handle === 'booting' ? 'launching' : 'active', sessionId: handle === 'booting' ? null : handle,
  }));
  const wave = ['open', 'open', 'claimed'].map(state => ({ type: 'backlog', swarm: 'orbit', startedAt: 'wave',
    state, assignedTo: state === 'claimed' ? 'claimed' : null }));
  const projected = projectWork({ entry, workers, requests: wave });
  assert.equal(projected.occupiedWorkers, 2);
  assert.equal(queueStaffing(projected), 4, 'two open slices, one queue owner and one directly assigned worker');

}

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const SRC = resolve(process.env.STARLING_SRC || REPO);

// The screen hcom recorded for @romi at 2026-12-05 05:06:55 (event 11236), verbatim.
const ROMI_BLOCKED = 'launch blocked: screen settled but the hcom plugin never connected; run `hcom term romi`\n'
  + 'Saying yes trusts that whole repository, including anything added there later,\nand its settings can run commands.\n'
  + '❯ No, exit\nYes, I trust this folder and its repository\nEnter to confirm · Esc to cancel';

// ---------------------------------------------------------------------------------------------------------
// Unit: the pieces.
{
  assert.ok(TRUST_PROMPT_RE.test(ROMI_BLOCKED), 'the new wording');
  assert.ok(TRUST_PROMPT_RE.test('Do you trust the files in this folder?'), 'the old wording');
  assert.ok(!TRUST_PROMPT_RE.test('launch blocked: screen settled before readiness\nPress Enter to continue'));

  // hcom's own inline wait (inside an AI tool) reports blocked in its JSON and exits 2.
  const inline = { names: ['romi'], batch_id: 'af2eb736', launched: 1, readiness: { status: 'blocked', blocked: 1, blockers: [`romi: ${ROMI_BLOCKED}`] } };
  assert.deepEqual(launchState({ result: inline }), { state: 'blocked', details: inline.readiness.blockers });
  // Outside an AI tool hcom does not wait: the batch's life events say it.
  const quiet = { names: ['romi'], batch_id: 'af2eb736', launched: 1, readiness: null };
  assert.equal(launchState({ result: quiet, events: [] }).state, 'pending');
  const blockedEv = { id: 11236, instance: 'romi', data: { action: 'launch_blocked', batch_id: 'af2eb736', detail: ROMI_BLOCKED } };
  assert.equal(launchState({ result: quiet, events: [blockedEv] }).state, 'blocked');
  assert.equal(launchState({ result: quiet, events: [{ ...blockedEv, instance: 'nugo', data: { ...blockedEv.data, batch_id: 'other' } }] }).state, 'pending', "another launch's block is not ours");
  assert.equal(launchState({ result: quiet, events: [{ id: 2, instance: 'romi', data: { action: 'ready', batch_id: 'af2eb736' } }] }).state, 'ready');
  assert.equal(launchState({ result: quiet, events: [{ id: 2, instance: 'romi', data: { action: 'launch_failed', batch_id: 'af2eb736', detail: 'tool startup failed' } }] }).state, 'failed');

  // The wait polls until an outcome, and gives up as 'pending'.
  let t = 0;
  let reads = 0;
  const st = waitForLaunch({ result: quiet, readEvents: () => (++reads >= 3 ? [blockedEv] : []), now: () => t, sleep: ms => { t += ms; } });
  assert.equal(st.state, 'blocked');
  assert.equal(reads, 3);
  t = 0;
  assert.equal(waitForLaunch({ result: quiet, readEvents: () => [], timeoutMs: 2000, now: () => t, sleep: ms => { t += ms; } }).state, 'pending');

  // The message: the bird, the folder, and the exact fixes; never just "Command failed".
  const msg = explainLaunch({ state: 'blocked', details: [ROMI_BLOCKED], harness: 'claude', dir: '/x/rooms/council', names: ['romi'], spawnArgs: 'claude --swarm council', stopped: ['romi'] });
  assert.match(msg, /@romi \(Claude Code\) stopped at the "trust this folder" question/);
  assert.match(msg, /\n {2}\/x\/rooms\/council\n/);
  assert.match(msg, /\.\/starling spawn claude --swarm council --trust/);
  assert.match(msg, /records trust for \/x\/rooms\/council only/);
  assert.match(msg, /Yes, I trust this folder/);
  assert.match(msg, /stopped the waiting bird \(@romi\)/);
  assert.match(explainLaunch({ state: 'blocked', details: ['Do you trust the files in this folder?'], harness: 'claude', dir: '/r', spawnArgs: '--swarm m', command: 'up', prelaunch: true }),
    /^Not launched: [\s\S]*\.\/starling up --swarm m --trust/);
  const other = explainLaunch({ state: 'blocked', details: ['mari: launch blocked: screen settled before readiness\nChoose a theme'], harness: 'claude', dir: '/r', names: ['mari'] });
  assert.match(other, /Choose a theme/);
  assert.match(other, /hcom term mari/);
  assert.doesNotMatch(other, /--trust/, 'only the trust question gets the trust fix');

  // A failed hcom call is described by hcom's own words.
  const err = Object.assign(new Error('Command failed: /x/hcom-env.sh hcom 1 claude ...'), {
    status: 1, stdout: '', stderr: 'Error: --dir path does not exist or is not a directory: /nope\n',
  });
  assert.equal(describeHcomError(err).text, 'Error: --dir path does not exist or is not a directory: /nope');
  const err2 = Object.assign(new Error('Command failed'), { status: 2, stdout: `noise\n${JSON.stringify(inline)}\n`, stderr: '' });
  assert.deepEqual(describeHcomError(err2).result, inline);
  assert.equal(parseLaunchJson('not json'), null);

  // Names: the swarm tag is hcom's, the base name is the bird's.
  assert.equal(birdBaseName('cona', 'council'), 'cona');
  assert.equal(birdBaseName('@council-cona', 'council'), 'cona');
  assert.throws(() => birdBaseName('my-bird', ''), /cannot be a bird name/);
  assert.throws(() => birdBaseName('9lives', 'x'), /cannot be a bird name/);

  // Allowed tools follow the node that runs Starling, not one machine's Homebrew path.
  assert.equal(claudeAllowedTools('/usr/local/bin/node').includes('Bash(/usr/local/bin/node *)'), true);
  assert.equal(claudeAllowedTools('/usr/local/bin/node').includes('/opt/homebrew'), false);

  // `up` without --dir keeps a registered swarm's directory.
  const swarms = { manage: { id: 'manage', directory: '/x/rooms/manage' } };
  assert.equal(upDirectory({ swarmId: 'manage', swarms, root: '/x/starling' }), '/x/rooms/manage');
  assert.equal(upDirectory({ swarmId: 'Manage', swarms, root: '/x/starling', slugify: s => s.toLowerCase() }), '/x/rooms/manage');
  assert.equal(upDirectory({ swarmId: 'newone', swarms, root: '/x/starling' }), '/x/starling', 'a new swarm starts at the root');
  assert.equal(upDirectory({ explicitDir: '/y', swarmId: 'manage', swarms, root: '/x/starling' }), '/y', '--dir still wins');

  // --worktree: the tree belongs to the code checkout, never inside a room.
  const tops = { '/x/starling/work/council': '/x/starling', '/x/starling': '/x/starling' };
  assert.deepEqual(planWorktree({ swarmDir: '/x/starling/work/council', codeRoot: '/x/starling', gitTop: d => tops[d] || null }),
    { repo: '/x/starling', room: '/x/starling/work/council' });
  assert.deepEqual(planWorktree({ swarmDir: '/x/rooms/council', codeRoot: '/x/starling', gitTop: d => tops[d] || null }),
    { repo: '/x/starling', room: '/x/rooms/council' }, 'a room outside any repository uses the Starling checkout');
  assert.deepEqual(planWorktree({ swarmDir: '/x/starling', codeRoot: '/x/starling', gitTop: d => tops[d] || null }), { repo: '/x/starling', room: null });
  assert.throws(() => planWorktree({ swarmDir: '/a', codeRoot: '/b', gitTop: () => null }), /needs a git checkout/);

  // Claude Code trust: the folder or a parent up to the repository's top.
  const cfg = { projects: { '/x/starling': { hasTrustDialogAccepted: true }, '/x': { hasTrustDialogAccepted: true }, '/y/no': { hasTrustDialogAccepted: false } } };
  assert.equal(claudeTrustedKey(cfg, '/x/starling/work/council', { repoTop: '/x/starling' }), '/x/starling');
  assert.equal(claudeTrustedKey({ projects: { '/x': { hasTrustDialogAccepted: true } } }, '/x/starling/a', { repoTop: '/x/starling' }), null, 'not above the repository');
  assert.equal(claudeTrustedKey(cfg, '/y/no/room', { repoTop: null }), null);
  assert.equal(claudeTrustedKey({}, '/y', {}), null);
}

// recordClaudeTrust: exactly one key, everything else kept, an unreadable file left alone.
{
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'a1-trust-')));
  try {
    const path = join(dir, '.claude.json');
    writeFileSync(path, JSON.stringify({ userID: 'u', projects: { '/other': { hasTrustDialogAccepted: false, allowedTools: ['x'] } } }));
    const room = join(dir, 'room');
    mkdirSync(room);
    assert.deepEqual(recordClaudeTrust(room, { path }), { key: room, changed: true });
    const after = JSON.parse(readFileSync(path, 'utf-8'));
    assert.equal(after.userID, 'u');
    assert.deepEqual(after.projects['/other'], { hasTrustDialogAccepted: false, allowedTools: ['x'] });
    assert.deepEqual(Object.keys(after.projects).sort(), ['/other', room].sort(), 'only that directory');
    assert.equal(recordClaudeTrust(room, { path }).changed, false, 'idempotent');
    const other = join(dir, 'other');
    mkdirSync(other);
    writeFileSync(path, JSON.stringify({ projects: { [other]: { hasTrustDialogAccepted: false, allowedTools: ['Bash(x)'] } } }));
    recordClaudeTrust(other, { path });
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf-8')).projects[other], { hasTrustDialogAccepted: true, allowedTools: ['Bash(x)'] }, "the folder's own settings are kept");
    writeFileSync(path, '{ broken');
    assert.throws(() => recordClaudeTrust(room, { path }), /not valid JSON/);
    assert.equal(readFileSync(path, 'utf-8'), '{ broken');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Doctor: each problem with its fix; it never prints the account's e-mail.
{
  const fake = table => (cmd, args) => {
    const key = [cmd.split('/').pop(), ...args].join(' ');
    const hit = Object.entries(table).find(([k]) => key === k);
    return hit ? { status: 0, stdout: '', stderr: '', ...hit[1] } : { status: 1, stdout: '', stderr: `${key}: not found`, error: cmd.includes('nope') ? Object.assign(new Error('ENOENT'), { code: 'ENOENT' }) : undefined };
  };
  const root = '/x/starling';
  const exists = p => p.endsWith('hcom-env.sh') || p === '/x/rooms/council';
  const good = {
    'git --version': { stdout: 'git version 2.39.5\n' },
    'git -C /x/starling var GIT_AUTHOR_IDENT': { stdout: 'Configured <configured@example.invalid> 0 +0000\n' },
    'git -C /x/starling var GIT_COMMITTER_IDENT': { stdout: 'Configured <configured@example.invalid> 0 +0000\n' },
    'hcom-env.sh hcom --version': { stdout: 'hcom 0.7.31\n' },
    'hcom-env.sh hcom claude --help': { stdout: '--instance-name <name>  Name the new agent\n' },
    'claude --version': { stdout: '2.1.337 (Claude Code)\n' },
    'claude auth status': { stdout: JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'someone@example.com', orgName: 'Org' }) },
    'codex --version': { stdout: 'codex-cli 0.1\n' },
    'codex login status': { stderr: 'Logged in using ChatGPT\n' },
    'git -C /x/starling rev-parse --path-format=absolute --git-common-dir': { stdout: '/x/starling/.git\n' },
  };
  const swarms = { council: { directory: '/x/rooms/council' } };
  const trusted = { projects: { '/x/starling': { hasTrustDialogAccepted: true } } };
  let checks = runDoctor({ root, exec: fake(good), nodeVersion: '24.4.1', home: '/h', swarms, readConfig: () => trusted, exists });
  const by = name => checks.find(c => c.name === name);
  assert.equal(by('node').level, 'ok');
  assert.equal(by('git identity').level, 'ok');
  assert.ok(!JSON.stringify(checks).includes('configured@example.invalid'));
  assert.equal(by('hcom').level, 'ok');
  assert.equal(by('Claude Code login').detail, 'logged in (claude.ai)');
  assert.ok(!JSON.stringify(checks).includes('someone@example.com'), 'no e-mail in the report');
  assert.equal(by('Codex login').level, 'ok', 'codex prints its login state on stderr');
  assert.equal(by('trust starling').level, 'ok');
  assert.equal(by('trust council').level, 'warn');
  assert.match(by('trust council').fix, /\.\/starling spawn claude --swarm council --trust/);
  assert.match(formatDoctor(checks), /Ready to spawn \(1 warning/);

  const bad = { ...good, 'claude auth status': { stdout: JSON.stringify({ loggedIn: false }) }, 'hcom-env.sh hcom claude --help': { stdout: 'old help\n' } };
  delete bad['codex --version'];
  bad['git -C /x/starling var GIT_COMMITTER_IDENT'] = { status: 128, stderr: 'Author identity unknown' };
  checks = runDoctor({ root, exec: fake(bad), nodeVersion: '20.11.0', home: '/h', swarms: {}, readConfig: () => trusted, exists });
  assert.equal(by('node').level, 'fail');
  assert.match(by('git identity').fix, /git config --global user.email/);
  assert.match(by('node').fix, /Node >= 22\.13/);
  // 22.12 has node:sqlite only behind a flag; 23.3 is new enough by number but still lacks it unflagged.
  for (const [nodeVersion, hasSqlite] of [['22.12.0', false], ['23.3.0', false], ['22.13.0', true]]) {
    checks = runDoctor({ root, exec: fake(good), nodeVersion, hasSqlite, home: '/h', swarms: {}, readConfig: () => trusted, exists });
    assert.equal(by('node').level, hasSqlite ? 'ok' : 'fail', nodeVersion);
  }
  checks = runDoctor({ root, exec: fake(good), nodeVersion: '22.13.0', hasSqlite: false, home: '/h', swarms: {}, readConfig: () => trusted, exists });
  assert.match(by('node').detail, /no built-in node:sqlite/);
  checks = runDoctor({ root, exec: fake(bad), nodeVersion: '20.11.0', home: '/h', swarms: {}, readConfig: () => trusted, exists });
  assert.equal(by('hcom').level, 'warn');
  assert.match(by('hcom').fix, /--rebuild-hcom/);
  assert.equal(by('Claude Code login').level, 'fail');
  assert.equal(by('Codex').level, 'warn');
  assert.equal(by('Codex login'), undefined, 'no login check for a harness that is not installed');
  assert.match(formatDoctor(checks), /problem\(s\) stop a spawn/);
  checks = runDoctor({ root, exec: fake(good), nodeVersion: '24.4.1', home: '/h', exists: () => false, readConfig: () => trusted });
  assert.equal(by('hcom').level, 'fail');
  assert.match(by('hcom').fix, /\.\/install\.sh/);
  assert.ok(versionAtLeast('2.39.5', '2.38') && !versionAtLeast('2.37.9', '2.38') && versionAtLeast('22.5.0', '22.5'));

  // Issue #2: opt-in redaction strips checkout, home, swarm, and parent trust paths while keeping check names and levels.
  const redactRoot = '/srv/starling-checkout';
  const redactHome = '/var/tmp/example-home';
  const orbitDir = '/workspace/corp/apps/orbit';
  const councilDir = `${redactHome}/rooms/council`;
  const redactSwarms = { orbit: { directory: orbitDir }, council: { directory: councilDir } };
  const redactTrusted = { projects: { [redactRoot]: { hasTrustDialogAccepted: true }, '/workspace/corp': { hasTrustDialogAccepted: true } } };
  const redactTable = {
    ...good,
    [`git -C ${redactRoot} var GIT_AUTHOR_IDENT`]: { stdout: 'Configured <configured@example.invalid> 0 +0000\n' },
    [`git -C ${redactRoot} var GIT_COMMITTER_IDENT`]: { stdout: 'Configured <configured@example.invalid> 0 +0000\n' },
    [`git -C ${redactRoot} rev-parse --path-format=absolute --git-common-dir`]: { stdout: `${redactRoot}/.git\n` },
    'git -C /workspace/corp/apps/orbit rev-parse --path-format=absolute --git-common-dir': { stdout: '/workspace/corp/.git\n' },
  };
  const redactExists = p => p.endsWith('hcom-env.sh') || p.endsWith('/runtime/bin/codex') || p === orbitDir || p === councilDir;
  const unredacted = runDoctor({
    root: redactRoot, exec: fake(redactTable), nodeVersion: '24.4.1', home: redactHome, swarms: redactSwarms,
    readConfig: () => redactTrusted, exists: redactExists,
  });
  const unredactedJson = JSON.stringify(unredacted);
  for (const exposed of [redactRoot, orbitDir, councilDir, '/workspace/corp']) {
    assert.ok(unredactedJson.includes(exposed), `default report keeps ${exposed}`);
  }
  const redacted = runDoctor({
    root: redactRoot, exec: fake(redactTable), nodeVersion: '24.4.1', home: redactHome, swarms: redactSwarms,
    readConfig: () => redactTrusted, exists: redactExists, redact: true,
  });
  assert.deepEqual(redacted, redactDoctorChecks(unredacted, { root: redactRoot, home: redactHome, swarms: redactSwarms }));
  assert.deepEqual(redacted.map(c => [c.name, c.level]), unredacted.map(c => [c.name, c.level]));
  const redactedJson = JSON.stringify(redacted);
  for (const secret of [redactRoot, redactHome, orbitDir, councilDir, '/workspace/corp']) {
    assert.ok(!redactedJson.includes(secret), `redacted report must omit ${secret}: ${redactedJson}`);
  }
  const rBy = name => redacted.find(c => c.name === name);
  assert.equal(rBy('Codex').detail, 'codex-cli 0.1 (<starling-root>/runtime/bin/codex)');
  assert.equal(rBy('trust starling').detail, '<starling-root>');
  assert.equal(rBy('trust orbit').detail, '<swarm:orbit> (via <parent-trust>)');
  assert.match(rBy('trust council').detail, /^<swarm:council>: not trusted;/);

  // Symlinked root and paths inside home (while leaving normal words like "hcom" and "auth/helper" intact).
  const symBase = realpathSync(mkdtempSync(join(tmpdir(), 'doctor-redact-sym-')));
  try {
    const realRoot = join(symBase, 'real-starling');
    const linkRoot = join(symBase, 'link-starling');
    mkdirSync(realRoot);
    symlinkSync(realRoot, linkRoot);
    const edgeChecks = [
      { name: 'hcom', level: 'fail', detail: `exec failed at ${realRoot}/runtime/hcom-env.sh`, fix: `Run ${linkRoot}/install.sh` },
      { name: 'Claude Code', level: 'ok', detail: '2.1 (/h/bin/claude) auth/helper' },
      { name: 'trust starling', level: 'ok', detail: `${linkRoot} (via ${realRoot})` },
    ];
    const out = redactDoctorChecks(edgeChecks, { root: linkRoot, home: '/h', swarms: {} });
    assert.equal(out[0].detail, 'exec failed at <starling-root>/runtime/hcom-env.sh');
    assert.equal(out[0].fix, 'Run <starling-root>/install.sh');
    assert.equal(out[1].detail, '2.1 (~/bin/claude) auth/helper');
    assert.equal(out[2].detail, '<starling-root> (via <starling-root>)');
  } finally {
    rmSync(symBase, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------------------------------------
// R15: what every new bird starts with ("How a bird works" in templates/COLLABORATOR_BRIEF.md).
{
  const notes = birdNotes(REPO);
  const [head, ...numbered] = notes.split('\n');
  assert.equal(head, 'How a bird works in a Starling swarm:');
  assert.ok(numbered.length >= 8 && numbered.length <= 12, `8 to 12 lines, found ${numbered.length}`);
  numbered.forEach((line, i) => assert.match(line, new RegExp(`^${i + 1}\\. \\S`), `line ${i + 1} is numbered: ${line}`));
  assert.ok(notes.length <= 1300, `short enough to read at a glance: ${notes.length} characters`);
  // Every command it names is one the CLI has, and every marker is one Starling reads or the brief defines.
  const help = spawnSync(process.execPath, [join(REPO, 'starling'), '--help'], {
    encoding: 'utf-8', env: { PATH: process.env.PATH, HOME: tmpdir(), STARLING_PORT: '1' },
  }).stdout;
  const named = [...notes.matchAll(/`\.\/starling ([a-z-]+)(?: ([a-z-]+))?/g)].map(m => [m[1], m[2]]);
  assert.deepEqual(named.map(n => n[0]).sort(), ['ask', 'cases', 'dispatch', 'finding', 'who', 'work']);
  for (const [command, action] of named) {
    const usage = help.split('\n').find(line => line.trim().startsWith(`./starling ${command} `));
    assert.ok(usage, `./starling ${command} is in --help`);
    if (action) assert.match(usage, new RegExp(`[<|]${action}[|>]`), `./starling ${command} ${action} is an action`);
  }
  for (const marker of ['`CANDIDATE:`', '`VERDICT: REJECT`', '`HANDOFF`', '`NEXT:`', '`NEXT: free`']) assert.ok(notes.includes(marker), marker);
  // R16: what a bird does when its task leaves something out, when it is free, and when it holds too much.
  assert.match(notes, /\n\d+\. If the task leaves out the outcome, your role or what comes first, ask once, with your proposal, then start on it\.\n/);
  assert.match(notes, /\n\d+\. When free, say so and what you could take: /);
  assert.match(notes, /With too much, say what you hold and ask what comes first\./);
  // Only the numbered lines travel, and a checkout without the brief or the section gives nothing, never an error.
  assert.equal(birdNotes('/x', { read: () => '# Brief\n\n## How a bird works\n\n1. A.\n2. B.\n\nProse stays behind.\n\n## Start\n3. Not this.\n' }),
    'How a bird works in a Starling swarm:\n1. A.\n2. B.');
  assert.equal(birdNotes('/x', { read: () => '# Brief\n\n## Start\n1. Not a bird line.\n' }), '');
  assert.equal(birdNotes(join(tmpdir(), 'no-such-starling-checkout')), '');

  // Claude Code and Codex: hcom appends HCOM_NOTES once to a new session's context. A caller's own notes are kept.
  assert.equal(launchEnv(REPO, { PATH: '/bin' }).HCOM_NOTES, notes);
  assert.equal(launchEnv(REPO, { PATH: '/bin', HCOM_NOTES: 'mine' }).HCOM_NOTES, `mine\n\n${notes}`);
  assert.deepEqual(launchEnv(join(tmpdir(), 'no-such-starling-checkout'), { PATH: '/bin' }), { PATH: '/bin' });

  // Antigravity: the conversation's first prompt ends with the same lines.
  const prompt = antigravityBootstrapPrompt({ name: 'agyx', root: REPO, hcomEnv: '/r/runtime/hcom-env.sh' });
  assert.match(prompt, /^You are 'agyx', an official Google Antigravity collaborator in workspace /);
  assert.match(prompt, /PROJECT_ROOM\.md first/);
  assert.match(prompt, /\/r\/runtime\/hcom-env\.sh hcom send --name agyx /);
  assert.ok(prompt.endsWith(`\n${notes}`), 'the prompt ends with How a bird works');
  assert.equal(antigravityBootstrapPrompt({ name: 'agyx', root: join(tmpdir(), 'no-such-starling-checkout'), hcomEnv: '/h' }).split('\n').length, 5);
  // A bird of a swarm with its own folder is told to read that swarm's room, not the checkout's (plover, #41532).
  const ownRoom = realpathSync(mkdtempSync(join(tmpdir(), 'starling-agy-room-')));
  process.on('exit', () => rmSync(ownRoom, { recursive: true, force: true }));
  writeFileSync(join(ownRoom, 'PROJECT_ROOM.md'), '# room\n');
  const inRoom = antigravityBootstrapPrompt({ name: 'agyx', root: REPO, hcomEnv: '/h', room: ownRoom });
  assert.equal(inRoom.split('\n')[1], `Read ${ownRoom}/PROJECT_ROOM.md first for the shared goal, file ownership, and acceptance check.`);
  assert.match(inRoom.split('\n')[0], new RegExp(`in workspace ${REPO.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.$`), 'the workspace is still the checkout');
  // COUNTERFACTUAL: no room given, or a folder with no room file in it: the checkout's room (or homeRoomFile when root has no PROJECT_ROOM.md).
  const expectedRepoRoom = existsSync(join(REPO, 'PROJECT_ROOM.md')) ? join(REPO, 'PROJECT_ROOM.md') : homeRoomFile(REPO, join(REPO, 'runtime'));
  assert.equal(prompt.split('\n')[1], `Read ${expectedRepoRoom} first for the shared goal, file ownership, and acceptance check.`);
  assert.equal(antigravityBootstrapPrompt({ name: 'agyx', root: REPO, hcomEnv: '/h', room: join(ownRoom, 'no-room-here') }).split('\n')[1], prompt.split('\n')[1]);
  const bare = join(ownRoom, 'bare');
  mkdirSync(bare);
  assert.equal(antigravityBootstrapPrompt({ name: 'agyx', root: REPO, hcomEnv: '/h', room: bare }).split('\n')[1], prompt.split('\n')[1], 'a folder that is there, with no room file in it');
  // Isolated roots verify both cases independent of whether REPO/PROJECT_ROOM.md exists:
  const withRoom = join(ownRoom, 'with-room');
  mkdirSync(join(withRoom, 'runtime'), { recursive: true });
  writeFileSync(join(withRoom, 'PROJECT_ROOM.md'), '# home\n');
  writeFileSync(join(withRoom, 'runtime', 'swarms.json'), JSON.stringify({ swarms: { starling: { roomFile: join(ownRoom, 'ignored', 'PROJECT_ROOM.md') } } }));
  assert.equal(antigravityBootstrapPrompt({ name: 'agyx', root: withRoom, hcomEnv: '/h' }).split('\n')[1], `Read ${join(withRoom, 'PROJECT_ROOM.md')} first for the shared goal, file ownership, and acceptance check.`);
  const publicClone = join(ownRoom, 'public-clone');
  const homeRoom = join(ownRoom, 'starling-home', 'rooms', 'starling', 'PROJECT_ROOM.md');
  mkdirSync(join(publicClone, 'runtime'), { recursive: true });
  writeFileSync(join(publicClone, 'runtime', 'swarms.json'), JSON.stringify({ swarms: { starling: { roomFile: homeRoom } } }));
  assert.equal(antigravityBootstrapPrompt({ name: 'agyx', root: publicClone, hcomEnv: '/h' }).split('\n')[1], `Read ${homeRoom} first for the shared goal, file ownership, and acceptance check.`);

  // What the script is run with and how it reads it are one pair, so the room cannot land in another argument.
  const argv = antigravitySpawnArgv({ root: '/x/starling', name: 'Plover', model: 'flash', room: ownRoom });
  assert.deepEqual(argv, ['/x/starling/bridge/spawn-official-antigravity.mjs', 'Plover', 'flash', ownRoom]);
  assert.deepEqual(antigravitySpawnInput(['node', ...argv]), { name: 'plover', model: 'flash', room: ownRoom });
  assert.deepEqual(antigravitySpawnInput(['node', ...antigravitySpawnArgv({ root: '/x/starling', name: 'plover', model: 'pro' })]), { name: 'plover', model: 'pro', room: null });
  assert.deepEqual(antigravitySpawnInput(['node', '/x/s.mjs', ' Plover ']), { name: 'plover', model: 'flash', room: null }, 'the name alone, as before');

  // Every place that starts a bird uses these: the script that creates the Antigravity conversation, the one
  // hcom launch `up` and `spawn` share, and the board's two "add a bird" launches in the bridge.
  const source = path => readFileSync(join(REPO, path), 'utf-8');
  assert.match(source('bridge/spawn-official-antigravity.mjs'), /const bootstrapPrompt = antigravityBootstrapPrompt\(\{ name, root: ROOT, hcomEnv: HCOM_ENV, room \}\);/);
  assert.match(source('bridge/spawn-official-antigravity.mjs'), /^const \{ name, model, room \} = antigravitySpawnInput\(process\.argv\);$/m, 'the script reads its arguments through the pair');
  const cli = source('starling');
  // The three places that start an Antigravity bird hand the swarm's folder on: spawn, up, and the board's
  // "add a bird" (merlin #42605: up and the board passed the name and the model only). up and spawn are also
  // run in validation/capacity-cli.test.mjs; the board's launch is held by this line.
  assert.match(cli, /launch\.antigravitySpawnArgv\(\{ root: ROOT, name: peerName, model: chosenModel, room: roomDir \|\| swarmDir \}\)/, 'spawn passes the swarm\'s room');
  assert.match(cli, /antigravitySpawnArgv\(\{ root: ROOT, name, model: chosenAgy, room: targetDir \}\)/, 'up passes the swarm\'s folder');
  assert.match(source('bridge/live-starling-server.mjs'), /antigravitySpawnArgv\(\{ root: ROOT, name: peerName, model: chosenModel, room: scaleDir \}\)/, 'the board passes the swarm\'s folder');
  for (const file of ['starling', 'bridge/live-starling-server.mjs']) {
    assert.doesNotMatch(source(file), /'spawn-official-antigravity\.mjs'\)/, `${file} builds the script's arguments nowhere else`);
  }
  assert.equal(cli.split("hcomEnvSync(['hcom', ...argv], {").length - 1, 1, 'one hcom launch in ./starling');
  assert.match(cli, /hcomEnvSync\(\['hcom', \.\.\.argv\], \{\n[^\n]*env: runnableNotes\(launch\.launchEnv\(ROOT\)\),/);
  const bridge = source('bridge/live-starling-server.mjs');
  const launches = bridge.split(/\n\s+await hcomEnvAsync\((?=scaleClaudeArgv\(|\['hcom', '1', 'codex')/).slice(1).map(rest => rest.split(');')[0]);
  assert.equal(launches.length, 2, 'the bridge launches a Claude Code bird and a Codex bird');
  for (const launch of launches) assert.match(launch, /env: launchEnv\(ROOT\)/);
}

// ---------------------------------------------------------------------------------------------------------
// CLI: `./starling spawn` in a throwaway copy of Starling, with a fake hcom and a fake HOME.
const FAKE_HCOM = String.raw`
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
const rt = process.env.FAKE_RT;
const args = process.argv.slice(2);
appendFileSync(join(rt, 'fake-hcom.log'), JSON.stringify(args) + '\n');
const scenario = process.env.FAKE_HCOM_SCENARIO || 'ready';
if (args[0] !== 'hcom') process.exit(9);
const a = args.slice(1);
if (a[1] === '--help') { console.log(scenario === 'old-hcom' ? 'hcom Flags:\n  --tag <name>' : 'hcom Flags:\n  --instance-name <name>  Name the new agent'); process.exit(0); }
if (a[0] === 'kill') process.exit(0);
if (a[0] === '1' && (a[1] === 'claude' || a[1] === 'codex')) {
  appendFileSync(join(rt, 'fake-notes.log'), JSON.stringify(process.env.HCOM_NOTES ?? null) + '\n');
  if (scenario === 'error') { console.error('Error: --dir path does not exist or is not a directory: /nope'); process.exit(1); }
  const i = a.indexOf('--instance-name');
  const name = scenario === 'rename' ? 'luto' : (i >= 0 ? a[i + 1] : 'romi');
  mkdirSync(join(rt, 'hcom-state'), { recursive: true });
  const db = new DatabaseSync(join(rt, 'hcom-state', 'hcom.db'));
  db.exec('CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, timestamp TEXT, type TEXT, instance TEXT, data TEXT)');
  const add = (inst, data) => db.prepare("INSERT INTO events (timestamp, type, instance, data) VALUES (datetime('now'), 'life', ?, ?)").run(inst, JSON.stringify(data));
  const batch = 'b' + Date.now();
  add('user', { action: 'batch_launched', batch_id: batch, instances: [name], launched: 1 });
  const blocked = process.env.FAKE_BLOCKED_TEXT;
  if (scenario === 'trust-blocked') add(name, { action: 'launch_blocked', batch_id: batch, detail: blocked });
  else if (scenario !== 'inline-blocked') add(name, { action: 'ready', batch_id: batch, status: 'listening' });
  db.close();
  const out = { action: 'launch', tool: a[1], requested: 1, launched: 1, failed: 0, names: [name], batch_id: batch, errors: [], readiness: null };
  if (scenario === 'inline-blocked') {
    console.log(JSON.stringify({ ...out, readiness: { status: 'blocked', blocked: 1, blockers: [name + ': ' + blocked] } }));
    process.exit(2);
  }
  console.log(JSON.stringify(out));
  process.exit(0);
}
process.exit(0);
`;

const cliFailures = [];
function cliCase(title, fn) {
  try { fn(); } catch (err) { cliFailures.push(`${title}: ${err.message.trim().split('\n').slice(0, 3).join(' | ')}`); }
}

const base = realpathSync(mkdtempSync(join(tmpdir(), 'a1-cli-')));
try {
  const root = join(base, 'starling');
  mkdirSync(root);
  for (const d of ['bridge', 'adapter', 'git', 'ui']) cpSync(join(SRC, d), join(root, d), { recursive: true });
  cpSync(join(SRC, 'starling'), join(root, 'starling'));
  if (existsSync(join(SRC, 'templates'))) cpSync(join(SRC, 'templates'), join(root, 'templates'), { recursive: true });
  const rt = join(root, 'runtime');
  mkdirSync(join(rt, 'hcom-state'), { recursive: true });
  mkdirSync(join(rt, 'bin'));
  writeFileSync(join(rt, 'bin', 'claude'), `#!/bin/sh
if [ "$1" = "--version" ]; then echo 'Claude Code fixture'; exit 0; fi
if [ "$FAKE_HARNESS_LOGGED_OUT" = "claude" ]; then echo '{"loggedIn":false}'; exit 1; fi
echo '{"loggedIn":true,"authMethod":"fixture"}'
`, { mode: 0o755 });
  writeFileSync(join(rt, 'bin', 'codex'), `#!/bin/sh
if [ "$1" = "--version" ]; then echo 'Codex fixture'; exit 0; fi
if [ "$FAKE_HARNESS_LOGGED_OUT" = "codex" ]; then echo 'Not logged in' >&2; exit 1; fi
echo 'Logged in using fixture' >&2
`, { mode: 0o755 });
  writeFileSync(join(rt, 'fake-hcom.mjs'), FAKE_HCOM);
  writeFileSync(join(rt, 'hcom-env.sh'), `#!/usr/bin/env bash\nexec "${process.execPath}" "${join(rt, 'fake-hcom.mjs')}" "$@"\n`, { mode: 0o755 });
  const roomOut = join(base, 'rooms', 'council');
  mkdirSync(roomOut, { recursive: true });
  const roomIn = join(root, 'work', 'inroom');
  mkdirSync(roomIn, { recursive: true });
  writeFileSync(join(rt, 'swarms.json'), JSON.stringify({ defaultSwarmId: 'starling', swarms: {
    council: { id: 'council', directory: roomOut, handles: [] },
    inroom: { id: 'inroom', directory: roomIn, handles: [] },
  } }));
  const git = (...args) => spawnSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf-8' });
  git('init', '-q', '-b', 'main');
  writeFileSync(join(root, '.gitignore'), 'runtime/\n');
  writeFileSync(join(roomIn, 'PROJECT_ROOM.md'), '# room\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'fixture');
  const home = join(base, 'home');
  mkdirSync(home);
  const claudeJson = join(home, '.claude.json');
  const setTrust = projects => writeFileSync(claudeJson, JSON.stringify({ userID: 'u', projects }));
  const env = { ...process.env, HOME: home, FAKE_RT: rt, FAKE_BLOCKED_TEXT: ROMI_BLOCKED };
  for (const k of Object.keys(env)) if (/^(HCOM_|CLAUDECODE|CLAUDE_CODE_|ANTIGRAVITY_)/.test(k)) delete env[k];
  const logFile = join(rt, 'fake-hcom.log');
  const notesFile = join(rt, 'fake-notes.log');
  const starling = (args, scenario = 'ready', loggedOut = '') => {
    writeFileSync(logFile, '');
    writeFileSync(notesFile, '');
    const r = spawnSync(process.execPath, [join(root, 'starling'), ...args], {
      env: { ...env, FAKE_HCOM_SCENARIO: scenario, FAKE_HARNESS_LOGGED_OUT: loggedOut }, encoding: 'utf-8', timeout: 60000,
    });
    const calls = readFileSync(logFile, 'utf-8').split('\n').filter(Boolean).map(l => JSON.parse(l));
    // What each launch got as HCOM_NOTES (null when unset): the text hcom gives the new session at its start.
    const notes = readFileSync(notesFile, 'utf-8').split('\n').filter(Boolean).map(l => JSON.parse(l));
    return { ...r, out: `${r.stdout}\n${r.stderr}`, calls, notes, launch: calls.find(c => c[1] === '1') || null, kills: calls.filter(c => c[1] === 'kill') };
  };
  const argAfter = (argv, flag) => (argv && argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);

  cliCase('launch refuses a logged-out harness before HCOM and allows the same harness after login', () => {
    const denied = starling(['spawn', 'codex', '--model', 'x', '--swarm', 'council'], 'ready', 'codex');
    assert.equal(denied.status, 1, denied.out);
    assert.match(denied.stderr, /Codex is not logged in: run codex login, then spawn again/);
    assert.deepEqual(denied.calls, []);
    const accepted = starling(['spawn', 'codex', '--model', 'x', '--swarm', 'council']);
    assert.equal(accepted.status, 0, accepted.out);
    assert.ok(accepted.launch);
    assert.doesNotMatch(accepted.stderr, /SQLite is an experimental feature/);

    const claude = starling(['spawn', 'claude', '--trust', '--swarm', 'council'], 'ready', 'claude');
    assert.equal(claude.status, 1, claude.out);
    assert.match(claude.stderr, /Claude Code is not logged in/);
    assert.deepEqual(claude.calls, []);
    assert.equal(existsSync(claudeJson), false, 'login refusal happens before recording trust');
  });

  cliCase('(1) untrusted folder without --trust: not launched, says what to do, trusts nothing', () => {
    setTrust({});
    const before = readFileSync(claudeJson, 'utf-8');
    const r = starling(['spawn', 'claude', '--model', 'opus', '--swarm', 'council']);
    assert.equal(r.status, 1, r.out);
    assert.equal(r.launch, null, 'no bird launched');
    assert.match(r.out, /trust this folder/);
    assert.match(r.out, new RegExp(roomOut.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    // Run from another folder than the copy, with no `starling` on the PATH: the fix names the file, not
    // `./starling`, which is not in the reader's folder (bridge/runnable.mjs).
    assert.ok(r.out.includes(`  1. ${join(root, 'starling')} spawn claude --model opus --swarm council --trust\n`), r.out);
    assert.doesNotMatch(r.out, /\.\/starling/);
    assert.doesNotMatch(r.out, /Command failed/);
    assert.equal(readFileSync(claudeJson, 'utf-8'), before, '~/.claude.json untouched');
  });
  cliCase('(1) --trust records trust for that folder only, then launches', () => {
    setTrust({ '/somewhere/else': { hasTrustDialogAccepted: true } });
    const r = starling(['spawn', 'claude', '--model', 'opus', '--swarm', 'council', '--trust']);
    assert.equal(r.status, 0, r.out);
    const projects = JSON.parse(readFileSync(claudeJson, 'utf-8')).projects;
    assert.deepEqual(Object.keys(projects).sort(), ['/somewhere/else', roomOut].sort());
    assert.equal(projects[roomOut].hasTrustDialogAccepted, true);
    assert.equal(argAfter(r.launch, '--dir'), roomOut);
    assert.match(r.stderr, /Recorded Claude Code trust for .*you passed --trust/);
  });
  cliCase('(1) trusted folder but the bird still stops at the trust question (hcom not waiting): clear message, bird stopped', () => {
    setTrust({ [root]: { hasTrustDialogAccepted: true }, [roomOut]: { hasTrustDialogAccepted: true } });
    const r = starling(['spawn', 'claude', '--model', 'opus', '--swarm', 'council'], 'trust-blocked');
    assert.equal(r.status, 1, r.out);
    assert.doesNotMatch(r.out, /Command failed/);
    assert.match(r.out, /@romi \(Claude Code\) stopped at the "trust this folder" question/);
    assert.match(r.out, /--trust/);
    assert.deepEqual(r.kills.map(c => c[2]), ['romi'], 'the stuck bird is stopped');
  });
  cliCase("(1) hcom's inline wait reports the block with exit 2: same message, not 'Command failed'", () => {
    const r = starling(['spawn', 'claude', '--model', 'opus', '--swarm', 'council'], 'inline-blocked');
    assert.equal(r.status, 1, r.out);
    assert.doesNotMatch(r.out, /Command failed/);
    assert.match(r.out, /stopped at the "trust this folder" question/);
  });
  cliCase("(1) an hcom error is shown in hcom's words", () => {
    const r = starling(['spawn', 'codex', '--model', 'x', '--swarm', 'council'], 'error');
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /--dir path does not exist or is not a directory: \/nope/);
    assert.doesNotMatch(r.out, /Command failed/);
  });
  cliCase('(2) --name is the bird\'s hcom name', () => {
    const r = starling(['spawn', 'claude', '--model', 'opus', '--swarm', 'council', '--name', 'cona']);
    assert.equal(r.status, 0, r.out);
    assert.equal(argAfter(r.launch, '--instance-name'), 'cona');
    assert.equal(argAfter(r.launch, '--tag'), 'council');
    assert.equal(JSON.parse(r.stdout).name, 'cona');
    const tagged = starling(['spawn', 'codex', '--model', 'x', '--name', 'council-cobi']);
    assert.equal(tagged.status, 0, tagged.out);
    assert.equal(argAfter(tagged.launch, '--instance-name'), 'cobi', 'swarm inferred from the name, tag not doubled');
    assert.equal(argAfter(tagged.launch, '--tag'), 'council');
  });
  cliCase('(2) a name hcom did not honour, or an hcom that cannot name, is an error, never silent', () => {
    const r = starling(['spawn', 'claude', '--model', 'opus', '--swarm', 'council', '--name', 'cona'], 'rename');
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /named the bird @luto, not @cona/);
    const old = starling(['spawn', 'claude', '--model', 'opus', '--swarm', 'council', '--name', 'cona'], 'old-hcom');
    assert.equal(old.status, 1, old.out);
    assert.match(old.out, /--rebuild-hcom/);
    assert.equal(old.launch, null);
  });
  cliCase('(3) --worktree from a room outside the repository: tree in the Starling checkout, room as an extra dir', () => {
    const r = starling(['spawn', 'claude', '--model', 'opus', '--swarm', 'council', '--name', 'cona', '--worktree']);
    assert.equal(r.status, 0, r.out);
    assert.equal(argAfter(r.launch, '--dir'), join(root, '.worktrees', 'cona'));
    assert.equal(argAfter(r.launch, '--add-dir'), roomOut);
    assert.ok(existsSync(join(root, '.worktrees', 'cona', 'starling')), 'a checkout of the code');
  });
  cliCase('(3) --worktree from a room inside the repository: no tree nested in the room, room not dirtied', () => {
    setTrust({ [root]: { hasTrustDialogAccepted: true } });
    const r = starling(['spawn', 'codex', '--model', 'x', '--swarm', 'inroom', '--name', 'cobi', '--worktree']);
    assert.equal(r.status, 0, r.out);
    assert.equal(argAfter(r.launch, '--dir'), join(root, '.worktrees', 'cobi'));
    assert.equal(argAfter(r.launch, '--add-dir'), roomIn);
    assert.ok(!existsSync(join(roomIn, '.worktrees')), 'nothing nested in the room');
    assert.ok(!existsSync(join(roomIn, '.gitignore')), 'the room gets no .gitignore');
  });
  cliCase('(5) the launch allows the node that runs Starling, not a Homebrew path', () => {
    setTrust({ [root]: { hasTrustDialogAccepted: true }, [roomOut]: { hasTrustDialogAccepted: true } });
    const r = starling(['spawn', 'claude', '--model', 'opus', '--swarm', 'council']);
    assert.equal(r.status, 0, r.out);
    const tools = argAfter(r.launch, '--allowedTools');
    assert.ok(tools.includes(`Bash(${process.execPath} *)`), tools);
    assert.ok(process.execPath.startsWith('/opt/homebrew') || !tools.includes('/opt/homebrew'), tools);
  });
  cliCase('(C1) spawn gives a Claude bird the status line that records its limits; a Codex bird gets none', () => {
    setTrust({ [root]: { hasTrustDialogAccepted: true }, [roomOut]: { hasTrustDialogAccepted: true } });
    const r = starling(['spawn', 'claude', '--model', 'opus', '--swarm', 'council']);
    assert.equal(r.status, 0, r.out);
    assert.equal(r.launch.filter(a => a === '--settings').length, 1, `one --settings: ${JSON.stringify(r.launch)}`);
    assert.equal(argAfter(r.launch, '--settings'), claudeStatusLineSettings(root, process.execPath));
    assert.match(JSON.parse(argAfter(r.launch, '--settings')).statusLine.command, /bridge[\\/]claude-statusline\.mjs['"]$/);
    const codex = starling(['spawn', 'codex', '--model', 'x', '--swarm', 'council']);
    assert.equal(codex.status, 0, codex.out);
    assert.equal(argAfter(codex.launch, '--settings'), undefined, 'Codex has no Claude settings');
  });

  cliCase('(R15) a spawned Claude Code or Codex bird starts with "How a bird works"; a checkout without the brief still launches', () => {
    setTrust({ [root]: { hasTrustDialogAccepted: true }, [roomOut]: { hasTrustDialogAccepted: true } });
    const want = readFileSync(join(root, 'templates', 'COLLABORATOR_BRIEF.md'), 'utf-8').split('\n').filter(line => /^\d+\. /.test(line)).slice(0, 12);
    assert.ok(want.length >= 8 && /^1\. Ask before you guess/.test(want[0]), `the brief has the section: ${want[0]}`);
    for (const [harness, model] of [['claude', 'opus'], ['codex', 'x']]) {
      const r = starling(['spawn', harness, '--model', model, '--swarm', 'council']);
      assert.equal(r.status, 0, r.out);
      assert.equal(r.notes.length, 1, `one ${harness} launch`);
      // The bird works in the swarm's folder, where `./starling` is not: its notes name the CLI by its file
      // (bridge/runnable.mjs; this copy has no `starling` on its PATH).
      assert.ok(want.some(line => line.includes('`./starling ')), 'the brief is written with ./starling');
      assert.equal(r.notes[0], `How a bird works in a Starling swarm:\n${want.join('\n').replaceAll('./starling', join(root, 'starling'))}`, harness);
    }
    const brief = join(root, 'templates', 'COLLABORATOR_BRIEF.md');
    renameSync(brief, `${brief}.away`);
    try {
      const r = starling(['spawn', 'codex', '--model', 'x', '--swarm', 'council']);
      assert.equal(r.status, 0, r.out);
      assert.deepEqual(r.notes, [null], 'no brief, no notes, and the bird still starts');
    } finally {
      renameSync(`${brief}.away`, brief);
    }
  });
} finally {
  rmSync(base, { recursive: true, force: true });
}

if (cliFailures.length) {
  console.error(`${cliFailures.length} CLI case(s) failed against ${SRC}:\n  - ${cliFailures.join('\n  - ')}`);
  process.exit(1);
}
console.log('SPAWN_LAUNCH_OK');
