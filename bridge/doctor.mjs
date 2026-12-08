// Release A1 (6): `./starling doctor` checks what a first spawn needs (node, git, hcom, a harness, its login,
// Claude Code's folder trust) and gives the fix for each problem. It reads only; it changes nothing.
import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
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

const HARNESSES = {
  claude: { label: 'Claude Code', pkg: '@anthropic-ai/claude-code' },
  codex: { label: 'Codex', pkg: '@openai/codex' },
};

function inspectLogin(harness, { root, exec, exists }) {
  const { label, pkg } = HARNESSES[harness];
  const linked = join(root, 'runtime', 'bin', harness);
  const cmd = exists(linked) ? linked : harness;
  const version = run(exec, cmd, ['--version']);
  const installation = version.ok
    ? { name: label, level: 'ok', detail: `${version.out.trim().split('\n')[0]} (${cmd})` }
    : { name: label, level: 'warn', detail: 'not found', fix: `npm i -g ${pkg}, then rerun ./install.sh` };
  const name = `${label} login`;
  if (!version.ok) return { installation };
  if (harness === 'claude') {
    const result = run(exec, cmd, ['auth', 'status']);
    let status = null;
    try { status = JSON.parse(result.out); } catch {}
    if (status?.loggedIn === true) return { installation, login: { name, level: 'ok', detail: `logged in (${status.authMethod || 'unknown method'})` } };
    const fix = 'run claude and log in (/login), then spawn again.';
    return { installation, login: status?.loggedIn === false
      ? { name, level: 'fail', detail: 'not logged in', fix }
      : { name, level: 'warn', detail: 'could not read `claude auth status`', fix } };
  }
  const result = run(exec, cmd, ['login', 'status']);
  const status = `${result.out}\n${result.err}`;
  return { installation, login: result.ok && /logged in/i.test(status) && !/not logged in/i.test(status)
    ? { name, level: 'ok', detail: status.trim().split('\n')[0] }
    : { name, level: 'fail', detail: 'not logged in', fix: 'run codex login, then spawn again.' } };
}

export function harnessLaunchProblem(harness, { root, exec = spawnSync, exists = existsSync } = {}) {
  const { installation, login } = inspectLogin(harness, { root, exec, exists });
  if (!login) return `${installation.name} is not installed: ${installation.fix}`;
  if (login.level === 'ok') return '';
  const issue = login.level === 'fail' ? `${installation.name} is ${login.detail}` : `Could not verify ${installation.name} login`;
  return `${issue}: ${login.fix}`;
}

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
  redact = false,
} = {}) {
  const checks = [];
  const add = (name, level, detail, fix) => checks.push({ name, level, detail, ...(fix ? { fix } : {}) });
  const hcomEnv = join(root, 'runtime', 'hcom-env.sh');

  const nodeOk = versionAtLeast(nodeVersion, NODE_MIN) && hasSqlite;
  add('node', nodeOk ? 'ok' : 'fail', `node ${nodeVersion}${nodeOk || !versionAtLeast(nodeVersion, NODE_MIN) ? '' : ' (no built-in node:sqlite)'}`,
    nodeOk ? '' : `Starling needs Node >= ${NODE_MIN} (22 LTS or 24+), which has node:sqlite built in: https://nodejs.org or 'nvm install 22'`);

  const git = run(exec, 'git', ['--version']);
  const gitV = (git.out.match(/(\d+\.\d+(?:\.\d+)?)/) || [])[1] || '';
  if (!git.ok) add('git', 'fail', 'git not found', 'Install git >= 2.38.');
  else add('git', versionAtLeast(gitV, GIT_MIN) ? 'ok' : 'fail', `git ${gitV}`,
    versionAtLeast(gitV, GIT_MIN) ? '' : `Bird worktree merges need git >= ${GIT_MIN} (merge-tree --write-tree); upgrade git.`);
  if (git.ok) {
    const hasIdentity = ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT'].every(name =>
      run(exec, 'git', ['-C', root, 'var', name]).ok);
    if (hasIdentity) add('git identity', 'ok', 'Git author and committer identities are available');
    else add('git identity', 'warn', 'Git author or committer identity is incomplete',
      'Set `git config --global user.name "Your Name"` and `git config --global user.email "you@example.com"`.');
  }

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
  const claude = inspectLogin('claude', { root, exec, exists });
  const codex = inspectLogin('codex', { root, exec, exists });
  checks.push(claude.installation, codex.installation);
  if (!claude.login && !codex.login) {
    add('harness', 'fail', 'neither Claude Code nor Codex is installed; no bird can be spawned', 'Install at least one harness, log in to it, then rerun ./install.sh');
  }
  const agentapi = process.env.ANTIGRAVITY_AGENTAPI_EXE || join(home, '.gemini', 'antigravity', 'bin', 'agentapi');
  add('Antigravity', 'ok', exists(agentapi) ? 'agentapi found (runs only inside the official app)' : 'not installed (optional)');

  // Logins. Only the login state and method are shown: never the account's e-mail or organisation.
  for (const harness of [claude, codex]) if (harness.login) checks.push(harness.login);

  // Claude Code folder trust: the Starling folder and every registered swarm's directory.
  if (claude.login) {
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
  return redact ? redactDoctorChecks(checks, { root, home, swarms }) : checks;
}

const stripTrailingSlash = p => (p && p.length > 1 ? p.replace(/\/+$/, '') : p);
const escapeRegExp = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function pathVariants(dir) {
  const clean = stripTrailingSlash(String(dir || ''));
  if (!clean || clean === '/') return [];
  const out = [clean];
  try {
    const resolved = stripTrailingSlash(resolve(clean));
    if (resolved && resolved !== '/' && !out.includes(resolved)) out.push(resolved);
  } catch {}
  try {
    const real = stripTrailingSlash(realpathSync(clean));
    if (real && real !== '/' && !out.includes(real)) out.push(real);
  } catch {}
  return out;
}

function replacePathToken(text, target, token) {
  const re = new RegExp(`(^|[^A-Za-z0-9_./~-])${escapeRegExp(target)}(?=$|[^A-Za-z0-9_.-]|\\.(?![A-Za-z0-9_.-]))`, 'g');
  return text.replace(re, (_, before) => `${before}${token}`);
}

/**
 * Redact local checkout, home, registered swarm, and Claude parent-trust paths from doctor checks
 * while keeping every check's `name` and `level` intact.
 */
export function redactDoctorChecks(checks, { root = '', home = homedir(), swarms = {} } = {}) {
  const byPath = new Map();
  const register = (dir, token, overwrite = false) => {
    for (const variant of pathVariants(dir)) {
      if (overwrite || !byPath.has(variant)) byPath.set(variant, token);
    }
  };
  if (root) register(root, '<starling-root>', true);
  for (const [id, sw] of Object.entries(swarms || {})) {
    if (typeof sw?.directory === 'string' && sw.directory) {
      register(sw.directory, `<swarm:${id}>`, false);
    }
  }
  if (home) register(home, '~', false);

  const replacements = [...byPath.entries()].sort((a, b) => b[0].length - a[0].length);
  const applyReplacements = value => {
    let out = String(value);
    for (const [target, token] of replacements) out = replacePathToken(out, target, token);
    return out;
  };
  const lookupToken = key => {
    for (const variant of pathVariants(key)) {
      const hit = byPath.get(variant);
      if (hit && hit !== '~') return hit;
    }
    return '<parent-trust>';
  };
  const redactDetail = (detail, name) => {
    if (typeof detail !== 'string') return detail;
    if (typeof name === 'string' && name.startsWith('trust ')) {
      const id = name.slice('trust '.length);
      const via = /^(.*) \(via (.+)\)$/.exec(detail);
      let head = via ? via[1] : detail;
      head = applyReplacements(head);
      if (/^(?:\/|~\/)/.test(head) || /^[A-Za-z]:[\\/]/.test(head)) {
        const suffix = head.match(/(: not trusted;.*)$/)?.[1] || '';
        head = `${id === 'starling' ? '<starling-root>' : `<swarm:${id}>`}${suffix}`;
      }
      return via ? `${head} (via ${lookupToken(via[2])})` : head;
    }
    return applyReplacements(detail);
  };

  return checks.map(c => ({
    ...c,
    detail: redactDetail(c.detail, c.name),
    ...(c.fix !== undefined ? { fix: applyReplacements(c.fix) } : {}),
  }));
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
