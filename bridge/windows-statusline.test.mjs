// Cross-platform tests for .gitattributes LF rules, bridge/claude-statusline.mjs Windows support,
// and bridge/multi-swarm.mjs inferProjectRootFromPath Windows paths (deterministic on macOS/Linux/Windows).
// Run: node --test bridge/windows-statusline.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isAbsoluteProjectPath, ownStatusLineCommand, runChained } from './claude-statusline.mjs';
import { inferProjectRootFromPath } from './multi-swarm.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');

function scratch(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'starling-win-sl-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeFakeChild({ pid = 4242, stdoutChunks = [], closeAfterMs = 10, onError = null } = {}) {
  const child = new EventEmitter();
  child.pid = pid;
  child.exitCode = null;
  child.signalCode = null;
  child.stdout = new EventEmitter();
  let written = '';
  const stdin = new EventEmitter();
  stdin.end = chunk => {
    if (chunk !== undefined) written += String(chunk);
    if (onError) {
      setTimeout(() => child.emit('error', onError), 5);
      return;
    }
    if (closeAfterMs !== null) {
      setTimeout(() => {
        for (const c of stdoutChunks) child.stdout.emit('data', c);
        child.exitCode = 0;
        child.emit('close', 0, null);
      }, closeAfterMs);
    }
  };
  child.stdin = stdin;
  child.killed = false;
  child.kill = () => { child.killed = true; };
  child.writtenStdin = () => written;
  return child;
}

test('.gitattributes enforces text eol=lf on patches, shell scripts, and starling CLI', () => {
  const attrs = readFileSync(join(REPO, '.gitattributes'), 'utf8');
  assert.match(attrs, /^\*\.patch\s+text\s+eol=lf$/m);
  assert.match(attrs, /^\*\.sh\s+text\s+eol=lf$/m);
  assert.match(attrs, /^starling\s+text\s+eol=lf$/m);

  const out = execFileSync(
    'git',
    ['-C', REPO, 'check-attr', 'text', 'eol', '--', 'install/hcom-starling.patch', 'install.sh', 'install/hcom-release.sh', 'starling', 'install.ps1'],
    { encoding: 'utf8' },
  );
  for (const lfFile of ['install/hcom-starling.patch', 'install.sh', 'install/hcom-release.sh', 'starling']) {
    assert.match(out, new RegExp(`${lfFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: text: set`));
    assert.match(out, new RegExp(`${lfFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: eol: lf`));
  }
  assert.match(out, /install\.ps1: eol: unspecified/);
  assert.equal(readFileSync(join(REPO, 'install/hcom-starling.patch'), 'utf8').includes('\r\n'), false);
});

test('claude-statusline: isAbsoluteProjectPath & ownStatusLineCommand recognize Windows drive and UNC paths', t => {
  for (const absPath of [
    '/opt/repos/myapp',
    'C:\\work\\myapp',
    'C:/work/myapp',
    'd:\\code\\nested',
    '\\\\fileserver\\share\\repo',
  ]) {
    assert.equal(isAbsoluteProjectPath(absPath), true, absPath);
  }
  for (const relPath of ['', null, undefined, 'work/myapp', './myapp', 'C:relative\\path', '\\\\']) {
    assert.equal(isAbsoluteProjectPath(relPath), false, String(relPath));
  }

  const root = scratch(t);
  const configDir = join(root, 'claude-config');
  mkdirSync(configDir, { recursive: true });
  writeFileSync(join(configDir, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'user-default' } }));
  const claudeJson = join(root, '.claude.json');
  writeFileSync(claudeJson, JSON.stringify({ projects: { 'C:/work/myapp': { hasTrustDialogAccepted: true } } }));

  const env = { CLAUDE_CONFIG_DIR: configDir };
  const files = {
    [claudeJson]: JSON.stringify({ projects: { 'C:/work/myapp': { hasTrustDialogAccepted: true } } }),
    [join(configDir, 'settings.json')]: JSON.stringify({ statusLine: { type: 'command', command: 'user-default' } }),
    'C:\\work\\myapp\\.claude\\settings.local.json': JSON.stringify({ statusLine: { type: 'command', command: 'win-local-line' } }),
    'C:\\work\\myapp\\.claude\\settings.json': JSON.stringify({ statusLine: { type: 'command', command: 'win-project-line' } }),
  };
  const readStub = path => {
    if (Object.hasOwn(files, path)) return files[path];
    throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' });
  };
  const trustStub = (cfg, dir) => {
    const key = String(dir).replaceAll('\\', '/').toLowerCase();
    return Object.keys(cfg?.projects || {}).find(k => k.replaceAll('\\', '/').toLowerCase() === key && cfg.projects[k]?.hasTrustDialogAccepted) || null;
  };

  assert.equal(
    ownStatusLineCommand('C:\\work\\myapp', { env, claudeJson, platform: 'win32', readFile: readStub, trustedKey: trustStub }),
    'win-local-line',
  );
  assert.equal(
    ownStatusLineCommand('C:/work/myapp', { env, claudeJson, platform: 'win32', readFile: readStub, trustedKey: trustStub }),
    'win-local-line',
  );
  delete files['C:\\work\\myapp\\.claude\\settings.local.json'];
  assert.equal(
    ownStatusLineCommand('C:\\work\\myapp', { env, claudeJson, platform: 'win32', readFile: readStub, trustedKey: trustStub }),
    'win-project-line',
  );
  // Counterfactuals: untrusted Windows folder and drive-relative path fall back to user settings.json.
  assert.equal(
    ownStatusLineCommand('C:\\work\\untrusted', { env, claudeJson, platform: 'win32', readFile: readStub, trustedKey: trustStub }),
    'user-default',
  );
  assert.equal(
    ownStatusLineCommand('C:work\\myapp', { env, claudeJson, platform: 'win32', readFile: readStub, trustedKey: trustStub }),
    'user-default',
  );
});

test('claude-statusline: runChained uses cmd.exe /d /s /c on win32 and terminates cleanly on timeout without negative-PID kill', async () => {
  const calls = [];
  const kills = [];
  const fakeChild = makeFakeChild({ pid: 5150, stdoutChunks: ['win-status\r\n'], closeAfterMs: 10 });
  const env = { PATH: 'C:\\Windows\\System32' };

  const out = await runChained('"C:/Program Files/tool.cmd" --json', '{"ok":true}', {
    platform: 'win32',
    env,
    spawnFn: (file, args, opts) => { calls.push({ file, args, opts }); return fakeChild; },
    killFn: (...args) => kills.push(args),
  });
  assert.equal(out, 'win-status\r\n');
  assert.equal(fakeChild.writtenStdin(), '{"ok":true}');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].file, 'cmd.exe');
  assert.deepEqual(calls[0].args, ['/d', '/s', '/c', '""C:/Program Files/tool.cmd" --json"']);
  assert.equal(calls[0].opts.windowsHide, true);
  assert.equal(calls[0].opts.windowsVerbatimArguments, true);
  assert.equal(calls[0].opts.detached, undefined);
  assert.deepEqual(kills, [], 'clean win32 exit must not spawn taskkill or call process.kill');

  // Timeout on win32: runs taskkill /T /F /PID and child.kill(), never negative-PID process.kill; ignores taskkill error.
  const timeoutCalls = [];
  const timeoutKills = [];
  const hungChild = makeFakeChild({ pid: 6262, stdoutChunks: [], closeAfterMs: null });
  const timedOut = await runChained('hung-line', '{}', {
    platform: 'win32',
    timeoutMs: 25,
    spawnFn: (file, args, opts) => {
      timeoutCalls.push({ file, args, opts });
      if (file === 'taskkill') {
        const tk = new EventEmitter();
        tk.unref = () => {};
        setTimeout(() => tk.emit('error', Object.assign(new Error('ENOENT'), { code: 'ENOENT' })), 0);
        return tk;
      }
      return hungChild;
    },
    killFn: (...args) => timeoutKills.push(args),
  });
  assert.equal(timedOut, '');
  assert.equal(hungChild.killed, true);
  assert.deepEqual(timeoutKills, [], 'must never call negative-PID process.kill on win32');
  assert.deepEqual(
    timeoutCalls.map(c => [c.file, c.args, c.opts.windowsHide]),
    [
      ['cmd.exe', ['/d', '/s', '/c', '"hung-line"'], true],
      ['taskkill', ['/T', '/F', '/PID', '6262'], true],
    ],
  );

  // POSIX still uses /bin/sh -c detached and negative-PID kill.
  const posixCalls = [];
  const posixKills = [];
  const posixChild = makeFakeChild({ pid: 7373, stdoutChunks: ['posix\n'], closeAfterMs: 10 });
  const posixOut = await runChained('my-line', '{}', {
    platform: 'darwin',
    spawnFn: (file, args, opts) => { posixCalls.push({ file, args, opts }); return posixChild; },
    killFn: (...args) => posixKills.push(args),
  });
  assert.equal(posixOut, 'posix\n');
  assert.equal(posixCalls[0].file, '/bin/sh');
  assert.deepEqual(posixCalls[0].args, ['-c', 'my-line']);
  assert.equal(posixCalls[0].opts.detached, true);
  assert.deepEqual(posixKills, [[-7373, 'SIGKILL']]);
});

test('multi-swarm: inferProjectRootFromPath handles Windows backslash, forward-slash, UNC, and POSIX paths', () => {
  // Invalid / non-absolute inputs stay null.
  for (const bad of ['', null, undefined, 'relative/path', 'relative\\path', 'C:drive-relative\\path']) {
    assert.equal(inferProjectRootFromPath(bad, 'C:\\work\\starling'), null, String(bad));
  }

  // Same-root & prefix-boundary checks with backslash, forward-slash, and case differences.
  assert.equal(
    inferProjectRootFromPath('C:\\work\\starling\\bridge\\doctor.mjs', 'C:\\work\\starling'),
    'C:\\work\\starling',
  );
  assert.equal(
    inferProjectRootFromPath('c:/work/starling/bridge/doctor.mjs', 'C:/work/starling/'),
    'C:\\work\\starling',
  );
  // Counterfactual: sibling folder sharing prefix must NOT collapse into starling root.
  assert.equal(
    inferProjectRootFromPath('D:\\work\\starling-v2\\src\\index.mjs', 'D:\\work\\starling', { exists: () => false }),
    'D:\\work\\starling-v2\\src',
  );
  assert.equal(
    inferProjectRootFromPath('/opt/starling/bridge/a.mjs', '/opt/starling'),
    '/opt/starling',
  );
  assert.equal(
    inferProjectRootFromPath('/opt/starling-v2/src/a.mjs', '/opt/starling', { exists: () => false }),
    '/opt/starling-v2/src',
  );

  // Documents/<repo> boundary across Windows backslashes, forward slashes, UNC paths, and POSIX.
  assert.equal(
    inferProjectRootFromPath('C:\\work\\alice\\Documents\\orbit\\src\\main.ts', 'C:\\work\\alice\\Documents\\starling'),
    'C:\\work\\alice\\Documents\\orbit',
  );
  assert.equal(
    inferProjectRootFromPath('C:/work/alice/documents/orbit/src/main.ts', 'C:\\work\\alice\\Documents\\starling'),
    'C:\\work\\alice\\documents\\orbit',
  );
  assert.equal(
    inferProjectRootFromPath('\\\\fileserver\\team\\Documents\\orbit\\src\\main.ts', 'C:\\starling'),
    '\\\\fileserver\\team\\Documents\\orbit',
  );
  assert.equal(
    inferProjectRootFromPath('/srv/alice/Documents/orbit/src/main.ts', '/srv/alice/Documents/starling'),
    '/srv/alice/Documents/orbit',
  );

  // .git and PROJECT_ROOM.md walk-up on Windows paths.
  const markerSet = new Set([
    'D:\\repos\\alpha\\.git',
    'D:\\repos\\beta\\PROJECT_ROOM.md',
  ]);
  assert.equal(
    inferProjectRootFromPath('D:\\repos\\alpha\\packages\\ui\\app.tsx', 'C:\\starling', { exists: p => markerSet.has(p) }),
    'D:\\repos\\alpha',
  );
  assert.equal(
    inferProjectRootFromPath('D:/repos/beta/notes/plan.md', 'C:\\starling', { exists: p => markerSet.has(p) }),
    'D:\\repos\\beta',
  );
  // Fallback terminates cleanly at drive root without infinite loop.
  assert.equal(
    inferProjectRootFromPath('E:\\solo\\file.txt', 'C:\\starling', { exists: () => false }),
    'E:\\solo',
  );
});
