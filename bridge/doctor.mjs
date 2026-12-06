// Release A1 (6): `./starling doctor` checks what a first spawn needs (node, git, hcom, a harness, its login,
// Claude Code's folder trust) and gives the fix for each problem. It reads only; it changes nothing.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { claudeTrustedKey, gitMainTop, readClaudeConfig } from './spawn-launch.mjs';

// node:sqlite loads without --experimental-sqlite from 22.13 (22.12 and 23.0-23.3 lack it), so doctor also
// asks the running Node for it instead of trusting the version alone.
export const NODE_MIN = '22.13';
const builtinSqlite = () => {
  try { return Boolean(process.getBuiltinModule?.('node:sqlite')?.DatabaseSync); } catch { return false; }
};
export const GIT_MIN = '2.38';

export function versionAtLeast(have, min) {
  const a = String(have || '').split('.').map(n => parseInt(n, 10) || 0);
  const b = String(min).split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return true;
}

// exec has spawnSync's shape: (cmd, args, opts) -> { status, stdout, stderr, error }.
const run = (exec, cmd, args) => {
  const r = exec(cmd, args, { encoding: 'utf-8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }) || {};
  return { ok: !r.error && r.status === 0, out: String(r.stdout || ''), err: String(r.stderr || r.error?.message || ''), code: r.error?.code };
};
const gitTopVia = exec => dir => {
  const r = run(exec, 'git', ['-C', dir, 'rev-parse', '--path-format=absolute', '--git-common-dir']);
  return r.ok && r.out.trim() ? dirname(r.out.trim()) : null;
};

/**
 * @returns {{ name: string, level: 'ok'|'warn'|'fail', detail: string, fix?: string }[]}
 * level 'fail' means a spawn cannot work; 'warn' means part of Starling will not (e.g. one harness missing).
 */
export function runDoctor({
  root,
  exec = spawnSync,
  nodeVersion = process.versions.node,
  hasSqlite = nodeVersion === process.versions.node ? builtinSqlite() : versionAtLeast(nodeVersion, NODE_MIN),
  home = homedir(),
  swarms = {},
  readConfig = () => readClaudeConfig(join(home, '.claude.json')),
  gitTop = exec === spawnSync ? gitMainTop : gitTopVia(exec),
  exists = existsSync,
} = {}) {
  const checks = [];
  const add = (name, level, detail, fix) => checks.push({ name, level, detail, ...(fix ? { fix } : {}) });
  const hcomEnv = join(root, 'runtime', 'hcom-env.sh');
  const bin = name => join(root, 'runtime', 'bin', name);

  const nodeOk = versionAtLeast(nodeVersion, NODE_MIN) && hasSqlite;
  add('node', nodeOk ? 'ok' : 'fail', `node ${nodeVersion}${nodeOk || !versionAtLeast(nodeVersion, NODE_MIN) ? '' : ' (no built-in node:sqlite)'}`,
    nodeOk ? '' : `Starling needs Node >= ${NODE_MIN} (22 LTS or 24+), which has node:sqlite built in: https://nodejs.org or 'nvm install 22'`);

  const git = run(exec, 'git', ['--version']);
  const gitV = (git.out.match(/(\d+\.\d+(?:\.\d+)?)/) || [])[1] || '';
  if (!git.ok) add('git', 'fail', 'git not found', 'Install git >= 2.38.');
  else add('git', versionAtLeast(gitV, GIT_MIN) ? 'ok' : 'fail', `git ${gitV}`,
    versionAtLeast(gitV, GIT_MIN) ? '' : `Bird worktree merges need git >= ${GIT_MIN} (merge-tree --write-tree); upgrade git.`);

  if (!exists(hcomEnv)) {
    add('hcom', 'fail', 'runtime/hcom-env.sh is missing (Starling is not installed in this checkout)', 'Run ./install.sh');
  } else {
    const v = run(exec, hcomEnv, ['hcom', '--version']);
    if (!v.ok) add('hcom', 'fail', `hcom does not run: ${(v.err || v.out).trim().split('\n').pop() || v.code || 'error'}`, 'Run ./install.sh (it builds hcom and links it into runtime/bin).');
    else {
      const help = run(exec, hcomEnv, ['hcom', 'claude', '--help']);
      const named = help.ok && help.out.includes('--instance-name');
      add('hcom', named ? 'ok' : 'warn', `${v.out.trim()}${named ? '' : '; built before this Starling (cannot name a new bird)'}`,
        named ? '' : 'Rebuild it: ./install.sh --rebuild-hcom   (needed for spawn --name)');
    }
  }

  // Harnesses: the links install.sh made, else the user's PATH.
  const found = {};
  for (const [key, label, fix] of [
    ['claude', 'Claude Code', 'npm i -g @anthropic-ai/claude-code, then rerun ./install.sh'],
    ['codex', 'Codex', 'npm i -g @openai/codex, then rerun ./install.sh'],
  ]) {
    const cmd = exists(bin(key)) ? bin(key) : key;
    const r = run(exec, cmd, ['--version']);
    found[key] = r.ok ? cmd : null;
    add(label, r.ok ? 'ok' : 'warn', r.ok ? `${r.out.trim().split('\n')[0]} (${cmd})` : 'not found', r.ok ? '' : fix);
  }
  if (!found.claude && !found.codex) {
    add('harness', 'fail', 'neither Claude Code nor Codex is installed; no bird can be spawned', 'Install at least one harness, log in to it, then rerun ./install.sh');
  }
  const agentapi = process.env.ANTIGRAVITY_AGENTAPI_EXE || join(home, '.gemini', 'antigravity', 'bin', 'agentapi');
  add('Antigravity', 'ok', exists(agentapi) ? 'agentapi found (runs only inside the official app)' : 'not installed (optional)');

  // Logins. Only the login state and method are shown: never the account's e-mail or organisation.
  if (found.claude) {
    const r = run(exec, found.claude, ['auth', 'status']);
    let status = null;
    try { status = JSON.parse(r.out); } catch {}
    if (status?.loggedIn === true) add('Claude Code login', 'ok', `logged in (${status.authMethod || 'unknown method'})`);
    else if (status) add('Claude Code login', 'fail', 'not logged in', 'Run `claude` once and log in (/login), then spawn again.');
    else add('Claude Code login', 'warn', 'could not read `claude auth status`', 'Run `claude` once and check that it starts without asking you to log in.');
  }
  if (found.codex) {
    const r = run(exec, found.codex, ['login', 'status']);
    const text = `${r.out}\n${r.err || ''}`;
    if (r.ok && /logged in/i.test(text) && !/not logged in/i.test(text)) add('Codex login', 'ok', text.trim().split('\n')[0]);
    else add('Codex login', 'fail', 'not logged in', 'Run `codex login`, then spawn again.');
  }

  // Claude Code folder trust: the Starling folder and every registered swarm's directory.
  if (found.claude) {
    const config = readConfig();
    if (config === null) add('Claude Code trust', 'warn', '~/.claude.json is not valid JSON', 'Run `claude` once; it rewrites the file.');
    else {
      const dirs = [['starling', root], ...Object.entries(swarms).map(([id, sw]) => [id, sw?.directory]).filter(([, d]) => d && exists(d))];
      for (const [id, dir] of dirs) {
        const key = claudeTrustedKey(config || {}, dir, { repoTop: gitTop(dir) });
        if (key) add(`trust ${id}`, 'ok', `${dir}${key !== dir ? ` (via ${key})` : ''}`);
        else add(`trust ${id}`, 'warn', `${dir}: not trusted; a headless Claude bird would stop at the trust question`,
          `./starling spawn claude${id === 'starling' ? '' : ` --swarm ${id}`} --trust   (records trust for that folder only), or run \`claude\` there once and answer Yes`);
      }
    }
  }
  return checks;
}

export function formatDoctor(checks) {
  const mark = { ok: 'ok  ', warn: 'warn', fail: 'FAIL' };
  const lines = [];
  for (const c of checks) {
    lines.push(`  ${mark[c.level]}  ${c.name}: ${c.detail}`);
    if (c.fix) lines.push(`        fix: ${c.fix}`);
  }
  const fails = checks.filter(c => c.level === 'fail').length;
  const warns = checks.filter(c => c.level === 'warn').length;
  lines.push(fails ? `${fails} problem(s) stop a spawn; fix them first.` : warns ? `Ready to spawn (${warns} warning(s)).` : 'Ready to spawn.');
  return lines.join('\n');
}
