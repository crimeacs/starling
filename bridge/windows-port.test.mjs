// Cross-platform tests for Starling's Windows port (runs deterministically on macOS, Linux, and Windows).
// Run: node bridge/windows-port.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { agentApiPrefix, defaultAgentApi } from './agy-ls.mjs';
import { describeFailure } from './agy-relay.mjs';
import { harnessLaunchProblem, redactDoctorChecks, runDoctor } from './doctor.mjs';
import { assertAntigravityTosSafe, buildCleanHcomEnv, hcomEnvCall, hcomEnvShown } from './hcom-fast.mjs';
import { runnableText, starlingCommand } from './runnable.mjs';
import { claudeAllowedTools, claudeStatusLineSettings, claudeTrustedKey } from './spawn-launch.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const posixUsers = (...parts) => ['', 'Users', ...parts].join('/');
const winUsers = (drive, ...parts) => [drive, 'Users', ...parts].join('/');

function scratch(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'starling-winport-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('agy-ls: agentApiPrefix and defaultAgentApi handle Windows backslashes, suffixed exes, and .bat shims', t => {
  for (const path of [
    'C:\\Users\\alice\\AppData\\Local\\Programs\\Antigravity\\resources\\app\\extensions\\antigravity\\bin\\language_server.exe',
    'C:\\Users\\alice\\Antigravity\\language_server_windows_x64.exe',
    'D:/app/language_server.exe',
    '/Applications/Antigravity.app/Contents/Resources/bin/language_server',
    'language_server.exe',
    'language_server',
  ]) {
    assert.deepEqual(agentApiPrefix(path), ['agentapi'], path);
  }
  for (const nonServer of [
    '',
    'C:\\Users\\alice\\.gemini\\antigravity\\bin\\agentapi.exe',
    'C:\\Users\\alice\\.gemini\\antigravity\\bin\\agentapi.bat',
    posixUsers('alice', '.gemini', 'antigravity', 'bin', 'agentapi'),
    'C:\\app\\my_language_server.exe',
  ]) {
    assert.deepEqual(agentApiPrefix(nonServer), [], nonServer);
  }

  const home = scratch(t);
  const bin = join(home, '.gemini', 'antigravity', 'bin');
  mkdirSync(bin, { recursive: true });
  const bat = join(bin, 'agentapi.bat');
  writeFileSync(bat, '@echo off\r\n"C:\\Program Files\\Antigravity\\language_server.exe" agentapi %*\r\n');
  assert.equal(defaultAgentApi({ home, env: {}, platform: 'win32' }), 'C:\\Program Files\\Antigravity\\language_server.exe');

  writeFileSync(bat, '@echo off\r\nC:\\Antigravity\\language_server_windows_x64.exe agentapi %*\r\n');
  assert.equal(defaultAgentApi({ home, env: {}, platform: 'win32' }), 'C:\\Antigravity\\language_server_windows_x64.exe');
  assert.equal(defaultAgentApi({ home, env: { ANTIGRAVITY_AGENTAPI_EXE: bat }, platform: 'win32' }), 'C:\\Antigravity\\language_server_windows_x64.exe');

  // Counterfactual: no agentapi.bat, agentapi.exe present vs absent.
  rmSync(bat);
  const exe = join(bin, 'agentapi.exe');
  assert.equal(defaultAgentApi({ home, env: {}, platform: 'win32' }), bat);
  writeFileSync(exe, 'mz');
  assert.equal(defaultAgentApi({ home, env: {}, platform: 'win32' }), exe);
  assert.equal(defaultAgentApi({ home, env: {}, platform: 'darwin' }), join(bin, 'agentapi'));
});

test('agy-relay: EINVAL from spawning a .bat directly is treated as not started', () => {
  const seen = describeFailure({ code: 'EINVAL' });
  assert.equal(seen.ambiguous, false);
  assert.equal(seen.gone, false);
  assert.equal(seen.reason, 'the agentapi command could not be started (EINVAL)');
});

test('hcom-fast & hcom-env: Windows env sanitization, HCOM_DIR precedence, ToS guard, and missing binary hint', t => {
  const root = 'C:\\my tools\\starling';
  assert.equal(hcomEnvShown({ root, platform: 'win32' }), 'node "C:/my tools/starling/bridge/hcom-env.mjs"');
  assert.equal(hcomEnvShown({ root: '/opt/starling', platform: 'darwin' }), '/opt/starling/runtime/hcom-env.sh');

  const clean = buildCleanHcomEnv({
    Path: 'C:\\Windows\\System32',
    hcom_process_id: 'proc-1',
    ANTIGRAVITY_CONVERSATION_ID: 'conv-1',
    HCOM_DIR: 'C:\\custom-hcom',
  }, { root, platform: 'win32' });
  assert.equal(Object.hasOwn(clean, 'PATH'), false, 'must keep Windows Path key without adding shadowing PATH');
  assert.match(clean.Path, /^C:[\\/]my tools[\\/]starling[\\/]runtime[\\/]bin;C:\\Windows\\System32$/);
  assert.match(clean.HCOM_DEV_ROOT, /^C:[\\/]my tools[\\/]starling[\\/]runtime$/);
  assert.equal(clean.hcom_process_id, undefined);
  assert.equal(clean.ANTIGRAVITY_CONVERSATION_ID, undefined);
  assert.equal(clean.HCOM_DIR, 'C:\\custom-hcom', 'explicit custom HCOM_DIR is preserved');
  assert.equal(clean.HCOM_UPDATE_VERIFY, '0');

  // Counterfactual: inherited process.env.HCOM_DIR (e.g. launchEnv copy) must be overridden by HCOM_STATE_DIR.
  const prevHcomDir = process.env.HCOM_DIR;
  process.env.HCOM_DIR = '/tmp/outer-hcom';
  try {
    const cloned = { ...process.env, HCOM_NOTES: 'notes' };
    const [bin, args, callOpts] = hcomEnvCall(['hcom', '1', 'claude'], { env: cloned }, { root, platform: 'win32', hcomBin: 'C:\\my tools\\starling\\runtime\\bin\\hcom.exe' });
    assert.equal(bin, 'C:\\my tools\\starling\\runtime\\bin\\hcom.exe');
    assert.deepEqual(args, ['1', 'claude']);
    assert.equal(callOpts.windowsHide, true);
    assert.match(callOpts.env.HCOM_DIR, /^C:[\\/]my tools[\\/]starling[\\/]runtime[\\/]hcom-state$/);
  } finally {
    if (prevHcomDir === undefined) delete process.env.HCOM_DIR;
    else process.env.HCOM_DIR = prevHcomDir;
  }

  assert.throws(() => hcomEnvCall(['hcom', '1', 'agy'], {}, { root, platform: 'win32' }), err => err.status === 2);
  assert.throws(() => assertAntigravityTosSafe(['1', 'ANTIGRAVITY']), err => err.status === 2);
  assert.doesNotThrow(() => hcomEnvCall(['hcom', 'send', '--name', 'agy', '--', 'hi'], {}, { root, platform: 'win32' }));

  // Subprocess checks on bridge/hcom-env.mjs
  const badArg = spawnSync(process.execPath, [join(REPO, 'bridge', 'hcom-env.mjs'), 'claude'], { encoding: 'utf8' });
  assert.equal(badArg.status, 2);
  const tosBlocked = spawnSync(process.execPath, [join(REPO, 'bridge', 'hcom-env.mjs'), 'hcom', '1', 'antigravity'], { encoding: 'utf8' });
  assert.equal(tosBlocked.status, 2);
  assert.match(tosBlocked.stderr, /ToS Guard/);
  const dir = scratch(t);
  const missingBin = spawnSync(process.execPath, [join(REPO, 'bridge', 'hcom-env.mjs'), 'hcom', '--version'], {
    encoding: 'utf8',
    env: { ...process.env, STARLING_HCOM_BIN: join(dir, 'nope-hcom') },
  });
  assert.equal(missingBin.status, 1);
  assert.match(missingBin.stderr, /is missing\. Run /);
});

test('runnable: Windows starlingCommand Path lookup, starling.cmd matching, and runnableText rewrites', t => {
  const dir = scratch(t);
  const checkout = join(dir, 'my tools', 'starling');
  const other = join(dir, 'my tools', 'starling-v2');
  const binA = join(dir, 'bin-a');
  const binB = join(dir, 'bin-b');
  for (const d of [checkout, other, binA, binB]) mkdirSync(d, { recursive: true });
  writeFileSync(join(checkout, 'starling'), '#!/usr/bin/env node\n');
  writeFileSync(join(other, 'starling'), '#!/usr/bin/env node\n');

  const ownCmd = join(binA, 'starling.cmd');
  const otherCmd = join(binB, 'starling.cmd');
  writeFileSync(ownCmd, `@echo off\r\nnode "${join(checkout, 'starling').replaceAll('\\', '/')}" %*\r\n`);
  writeFileSync(otherCmd, `@echo off\r\nnode "${join(other, 'starling').replaceAll('\\', '/')}" %*\r\n`);

  // Case-insensitive Path key & forward slashes match our shim.
  assert.equal(starlingCommand({ root: checkout, env: { Path: binA }, platform: 'win32' }), 'starling');
  // Another checkout earlier on Path must NOT return 'starling'.
  assert.equal(
    starlingCommand({ root: checkout, env: { Path: `${binB};${binA}` }, platform: 'win32' }),
    `node "${join(checkout, 'starling').replaceAll('\\', '/')}"`,
  );
  // Virtual Windows drive-letter case & prefix-collision counterfactuals.
  const vfs = {
    'C:\\bin\\starling.cmd': '@echo off\r\nnode "d:/proj/starling-v2/starling" %*\r\n',
    'C:\\own\\starling.cmd': '@echo off\r\nnode "d:/proj/starling/starling" %*\r\n',
  };
  assert.equal(starlingCommand({
    root: 'D:\\proj\\starling',
    env: { Path: 'C:\\bin' },
    platform: 'win32',
    exists: p => Object.hasOwn(vfs, p.replaceAll('/', '\\')),
    readFile: p => vfs[p.replaceAll('/', '\\')],
  }), 'node D:/proj/starling/starling', 'must not prefix-match starling-v2');
  assert.equal(starlingCommand({
    root: 'D:\\proj\\starling',
    env: { Path: 'C:\\own' },
    platform: 'win32',
    exists: p => Object.hasOwn(vfs, p.replaceAll('/', '\\')),
    readFile: p => vfs[p.replaceAll('/', '\\')],
  }), 'starling', 'matches case-insensitive drive letter');

  const rewritten = runnableText(
    'Run ./runtime/hcom-env.sh hcom list, ./install.sh --rebuild-hcom, or ./starling doctor (keep bird/./starling).',
    { root: 'C:\\my tools\\starling', cli: 'node "C:/my tools/starling/starling"', platform: 'win32' },
  );
  assert.equal(
    rewritten,
    'Run node "C:/my tools/starling/bridge/hcom-env.mjs" hcom list, powershell -ExecutionPolicy Bypass -File "C:/my tools/starling/install.ps1" -RebuildHcom, or node "C:/my tools/starling/starling" doctor (keep bird/./starling).',
  );
});

test('spawn-launch: Windows double-quoted statusLine settings and repoTop trust boundary', () => {
  const winCmd = JSON.parse(claudeStatusLineSettings('D:\\my tools\\starling', 'C:\\Program Files\\nodejs\\node.exe', { platform: 'win32' })).statusLine.command;
  assert.equal(winCmd, '"C:/Program Files/nodejs/node.exe" "D:/my tools/starling/bridge/claude-statusline.mjs"');
  assert.doesNotMatch(winCmd, /'/, 'Windows cmd.exe must not receive POSIX single quotes');

  const macCmd = JSON.parse(claudeStatusLineSettings("/srv/it's here", '/usr/bin/node', { platform: 'darwin' })).statusLine.command;
  assert.equal(macCmd, `'/usr/bin/node' '/srv/it'\\''s here/bridge/claude-statusline.mjs'`);

  const winAlice = winUsers('C:', 'Alice');
  const winApp = winUsers('C:', 'Alice', 'Repos', 'app');
  const winUntrusted = winUsers('C:', 'Alice', 'Repos', 'untrusted');
  const cfg = {
    projects: {
      [['c:', 'users', 'alice'].join('/')]: { hasTrustDialogAccepted: true },
      [winApp]: { hasTrustDialogAccepted: true },
    },
  };
  assert.equal(
    claudeTrustedKey(cfg, 'C:\\Users\\Alice\\Repos\\app\\sub', { repoTop: winApp, platform: 'win32' }),
    winApp,
  );
  // Counterfactual: parent directory is trusted, repoTop is NOT trusted (and uses forward slashes while dir uses backslashes).
  const untrustedRepoCfg = { projects: { [winAlice]: { hasTrustDialogAccepted: true } } };
  assert.equal(
    claudeTrustedKey(untrustedRepoCfg, 'C:\\Users\\Alice\\Repos\\untrusted\\sub', { repoTop: winUntrusted, platform: 'win32' }),
    null,
    'must stop at repoTop even when git uses forward slashes and dir uses backslashes',
  );
  const tools = claudeAllowedTools('C:\\Program Files\\nodejs\\node.exe');
  assert.ok(tools.includes('Bash(starling *)'), tools);
  assert.ok(tools.includes('Bash(node *)'), tools);
});

test('doctor: Windows diagnostics, install.ps1 fixes, agentapi.bat probe, and --redact path hygiene', () => {
  const root = 'D:\\Users\\alice\\starling';
  const home = 'C:\\Users\\alice';
  const swarmDir = 'C:\\Users\\alice\\rooms\\myapp';
  const batPath = `${home}\\.gemini\\antigravity\\bin\\agentapi.bat`;
  const lsExe = 'C:\\Users\\alice\\AppData\\Local\\Antigravity\\language_server.exe';
  const fakeExec = (cmd, args) => {
    const normCmd = String(cmd).replaceAll('\\', '/');
    const key = [normCmd, ...args].join(' ');
    if (key === 'git --version') return { status: 0, stdout: 'git version 2.45.0.windows.1\r\n', stderr: '' };
    if (key.includes('GIT_AUTHOR_IDENT') || key.includes('GIT_COMMITTER_IDENT')) return { status: 0, stdout: 'Alice <alice@example.invalid>\r\n', stderr: '' };
    if (key.includes('hcom.exe') && args[0] === '--version') return { status: 0, stdout: 'hcom 0.7.31\r\n', stderr: '' };
    if (key.includes('hcom.exe') && args[0] === 'claude') return { status: 0, stdout: 'old help without instance flag\r\n', stderr: '' };
    if (normCmd.includes('claude.cmd --version') || normCmd === 'claude --version') return { status: 0, stdout: '2.1.0\r\n', stderr: '' };
    if (normCmd.includes('auth status')) return { status: 0, stdout: '{"loggedIn":true,"authMethod":"claude.ai"}', stderr: '' };
    if (normCmd.startsWith('codex --version')) return { status: 1, stdout: '', stderr: 'not found' };
    return { status: 1, stdout: '', stderr: '' };
  };
  const exists = p => [
    `${root}\\runtime\\bin\\hcom.exe`,
    `${root}\\runtime\\bin\\claude.cmd`,
    lsExe,
    swarmDir,
  ].map(s => s.replaceAll('\\', '/')).includes(String(p).replaceAll('\\', '/'));
  const readFile = p => (String(p).replaceAll('\\', '/').endsWith('agentapi.bat') ? `"${lsExe}" agentapi %*\r\n` : '{}');
  const checks = runDoctor({
    root,
    exec: fakeExec,
    nodeVersion: '24.4.1',
    hasSqlite: true,
    home,
    swarms: { myapp: { directory: swarmDir } },
    readConfig: () => ({ projects: { [['c:', 'users', 'alice', 'rooms', 'myapp'].join('/')]: { hasTrustDialogAccepted: true } } }),
    gitTop: () => null,
    exists,
    readFile,
    alive: () => false,
    platform: 'win32',
    env: {},
  });
  const by = name => checks.find(c => c.name === name);
  assert.equal(by('hcom').level, 'warn');
  assert.doesNotMatch(by('hcom').detail, /\r/);
  assert.match(by('hcom').fix, /install\.ps1" -RebuildHcom|install\.ps1 -RebuildHcom/);
  assert.doesNotMatch(by('hcom').fix, /\.\/install\.sh/);
  assert.equal(by('Antigravity').detail, 'agentapi found (runs only inside the official app)');
  assert.equal(by('trust starling').level, 'warn');
  assert.doesNotMatch(by('trust starling').fix, /\.\/starling/);
  assert.equal(by('trust myapp').level, 'ok');

  const redacted = redactDoctorChecks([
    ...checks,
    { name: 'trust myapp', level: 'ok', detail: `${swarmDir} (via ${['c:', 'users', 'alice', 'rooms', 'myapp'].join('/')})` },
    {
      name: 'leak',
      level: 'warn',
      detail: `err at ${winUsers('d:', 'alice', 'starling', 'runtime')} and ~\\rooms\\x plus ${winUsers('C:', 'stranger', 'tools', 'cli')} and d:\\Profiles\\alice\\proj`,
      fix: `run powershell -ExecutionPolicy Bypass -File "${winUsers('C:', 'alice', 'rooms', 'myapp', 'sub')}" and ${winUsers('C:', 'alice', 'other')}`,
    },
  ], { root, home, swarms: { myapp: { directory: swarmDir } }, username: 'Alice', platform: 'win32' });
  const json = JSON.stringify(redacted);
  for (const secret of [root, home, swarmDir, 'alice', 'stranger', ['d:', 'Users'].join('/'), ['C:', 'Users', 'alice'].join('/'), ['C:', 'Users', 'stranger'].join('/')]) {
    assert.equal(json.toLowerCase().includes(secret.toLowerCase()), false, `redacted must hide ${secret}: ${json}`);
  }
  assert.equal(redacted.findLast(c => c.name === 'trust myapp').detail, '<swarm:myapp> (via <swarm:myapp>)');
  assert.match(redacted.find(c => c.name === 'leak').detail, /<starling-root>\/runtime/);
  assert.match(redacted.find(c => c.name === 'leak').detail, /d:\\Profiles\\<user>\\proj/);

  // Counterfactual PROBE_W1: harnessLaunchProblem passed through runnableText must emit the quoted install.ps1 path from root.
  const spacedRoot = 'D:\\my tools\\starling';
  const problem = runnableText(
    harnessLaunchProblem('claude', { root: spacedRoot, exec: () => ({ status: 1, stdout: '', stderr: '' }), exists: () => false, platform: 'win32' }),
    { root: spacedRoot, cli: 'starling', platform: 'win32' },
  );
  assert.match(problem, /powershell -ExecutionPolicy Bypass -File "D:\/my tools\/starling\/install\.ps1"/);
  assert.doesNotMatch(problem, /-File install\.ps1\b/);
  const plainProblem = runnableText(
    harnessLaunchProblem('codex', { root: 'D:\\tools\\starling', exec: () => ({ status: 1, stdout: '', stderr: '' }), exists: () => false, platform: 'win32' }),
    { root: 'D:\\tools\\starling', cli: 'starling', platform: 'win32' },
  );
  assert.match(plainProblem, /powershell -ExecutionPolicy Bypass -File D:\/tools\/starling\/install\.ps1\b/);

  // Counterfactual PROBE_W2: runDoctor passes env into starlingCommand on win32 (STARLING_CLI_NAME override respected).
  const spacedWinRoot = winUsers('D:', 'Alice Smith', 'starling').replaceAll('/', '\\');
  const envChecks = runDoctor({
    root: spacedWinRoot,
    exec: fakeExec,
    nodeVersion: '24.4.1',
    hasSqlite: true,
    home,
    swarms: {},
    readConfig: () => ({ projects: {} }),
    gitTop: () => null,
    exists: p => [`${spacedWinRoot}\\runtime\\bin\\hcom.exe`, `${spacedWinRoot}\\runtime\\bin\\claude.cmd`].includes(String(p)),
    readFile: () => '{}',
    alive: () => false,
    platform: 'win32',
    env: { STARLING_CLI_NAME: 'my-custom-starling' },
  });
  assert.match(envChecks.find(c => c.name === 'trust starling').fix, /^my-custom-starling spawn claude --trust\b/);
});

test('static contracts: install.ps1, live-room-check.mjs, project-to-swarm-board.mjs, and README.md', () => {
  const ps1 = readFileSync(join(REPO, 'install.ps1'), 'utf8');
  assert.match(ps1, /merge-tree --write-tree/);
  assert.match(ps1, /-replace "`r`n", "`n"/);
  assert.match(ps1, /--instance-name/);
  assert.match(ps1, /leaving existing entry at \$Path/);
  assert.match(ps1, /CLAUDE_CONFIG_DIR/);
  assert.match(ps1, /CODEX_HOME/);
  assert.match(ps1, /Join-Path \$codexDir 'skills\\starling-swarm'/);
  assert.match(ps1, /Get-Item -LiteralPath \$dest -Force/);

  const liveRoom = readFileSync(join(REPO, 'adapter', 'live-room-check.mjs'), 'utf8');
  assert.match(liveRoom, /WINDOWS \? HCOM_BIN : HCOM_ENV_SH/);
  assert.doesNotMatch(liveRoom, /\bexecFileSync\b/);

  const boardProj = readFileSync(join(REPO, 'bridge', 'project-to-swarm-board.mjs'), 'utf8');
  assert.doesNotMatch(boardProj, /\bHCOM_ENV\b/);

  const readme = readFileSync(join(REPO, 'README.md'), 'utf8');
  assert.doesNotMatch(readme, /windows-port|this fork/i);
});
