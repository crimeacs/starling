// Release A1 (6): `./starling doctor` checks what a first spawn needs (node, git, hcom, a harness, its login,
// Claude Code's folder trust) and gives the fix for each problem. It reads only; it changes nothing.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { homedir, hostname as osHostname, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { liveHubs, defaultAgentApi } from './agy-ls.mjs';
import { starlingCommand } from './runnable.mjs';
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
// On Windows npm installs a harness as a .cmd shim (codex.cmd), which only a shell can start. The arguments
// given to a harness here are fixed words, so the shell has nothing to misread.
const run = (exec, cmd, args, env = {}, platform = process.platform) => {
  const win = platform === 'win32';
  const viaShell = win && (/^(?:claude|codex)$/i.test(cmd) || /\.(?:cmd|bat)$/i.test(cmd));
  const shellCmd = viaShell ? `${/\s/.test(cmd) ? `"${cmd}"` : cmd} ${args.join(' ')}` : cmd;
  const r = exec(shellCmd, viaShell ? [] : args, { encoding: 'utf-8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, shell: viaShell, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env } }) || {};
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

const stripTrailingSlash = p => {
  if (!p || p === '/' || /^[A-Za-z]:[\\/]$/.test(p)) return p;
  return p.replace(/[\\/]+$/, '');
};

function installerCommand(root, platform = process.platform) {
  if (platform !== 'win32') return './install.sh';
  const ps1 = (root ? join(stripTrailingSlash(root), 'install.ps1') : 'install.ps1')
    .replaceAll('\\', '/')
    .replace(/([A-Za-z]:)\/+/g, '$1/');
  return `powershell -ExecutionPolicy Bypass -File ${/\s/.test(ps1) ? `"${ps1}"` : ps1}`;
}

function inspectLogin(harness, { root, exec, exists, platform = process.platform, installer = installerCommand(root, platform) }) {
  const { label, pkg } = HARNESSES[harness];
  const candidates = platform === 'win32'
    ? [`${harness}.cmd`, `${harness}.exe`, harness].map(n => join(root, 'runtime', 'bin', n))
    : [join(root, 'runtime', 'bin', harness)];
  const cmd = candidates.find(p => exists(p)) || harness;
  const version = run(exec, cmd, ['--version'], {}, platform);
  const installation = version.ok
    ? { name: label, level: 'ok', detail: `${version.out.trim().split(/\r?\n/)[0]} (${cmd})` }
    : { name: label, level: 'warn', detail: 'not found', fix: `npm i -g ${pkg}, then rerun ${installer}` };
  const name = `${label} login`;
  if (!version.ok) return { installation };
  if (harness === 'claude') {
    const result = run(exec, cmd, ['auth', 'status'], {}, platform);
    let status = null;
    try { status = JSON.parse(result.out); } catch {}
    if (status?.loggedIn === true) return { installation, login: { name, level: 'ok', detail: `logged in (${status.authMethod || 'unknown method'})` } };
    const fix = 'run claude and log in (/login), then spawn again.';
    return { installation, login: status?.loggedIn === false
      ? { name, level: 'fail', detail: 'not logged in', fix }
      : { name, level: 'warn', detail: 'could not read `claude auth status`', fix } };
  }
  const result = run(exec, cmd, ['login', 'status'], {}, platform);
  const status = `${result.out}\n${result.err}`;
  return { installation, login: result.ok && /logged in/i.test(status) && !/not logged in/i.test(status)
    ? { name, level: 'ok', detail: status.trim().split(/\r?\n/)[0] }
    : { name, level: 'fail', detail: 'not logged in', fix: 'run codex login, then spawn again.' } };
}

export function harnessLaunchProblem(harness, { root, exec = spawnSync, exists = existsSync, platform = process.platform } = {}) {
  const installer = installerCommand(root, platform);
  const { installation, login } = inspectLogin(harness, { root, exec, exists, platform, installer });
  if (!login) return `${installation.name} is not installed: ${installation.fix}`;
  if (login.level === 'ok') return '';
  const issue = login.level === 'fail' ? `${installation.name} is ${login.detail}` : `Could not verify ${installation.name} login`;
  return `${issue}: ${login.fix}`;
}

const portOf = address => Number(String(address || '').match(/:(\d+)$/)?.[1]) || null;

function readJsonObject(path, readFile) {
  try {
    const parsed = JSON.parse(readFile(path, 'utf-8'));
    return { ok: true, value: parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null };
  } catch {
    return { ok: false, value: null };
  }
}

function sanitizeLsAddress(raw, secrets) {
  const addr = typeof raw === 'string' ? raw.trim() : '';
  if (!addr) return '';
  for (const secret of secrets) {
    if (secret && addr.includes(secret)) return '<redacted>';
  }
  return addr;
}

/**
 * Inspect Antigravity daemon hub files, cached runtime/agy-ls-env.json, and runtime/antigravity-sessions.json.
 * Read-only: never writes files and never exposes csrfToken in any check output.
 */
function inspectAntigravity({ root, home, exists, readFile, alive }) {
  const daemonDir = join(home, '.gemini', 'antigravity', 'daemon');
  let daemonHubFiles = [];
  try {
    daemonHubFiles = readdirSync(daemonDir).filter(name => /^hub_\d+\.json$/.test(name));
  } catch {}
  const hubs = liveHubs({ home, ...(alive ? { alive } : {}) });
  const lsEnvFile = join(root, 'runtime', 'agy-ls-env.json');
  const sessionsFile = join(root, 'runtime', 'antigravity-sessions.json');
  const lsEnvExists = exists(lsEnvFile);
  const sessionsExists = exists(sessionsFile);
  if (!hubs.length && !daemonHubFiles.length && !lsEnvExists && !sessionsExists) return [];

  const secrets = new Set();
  for (const hub of hubs) {
    if (typeof hub?.csrfToken === 'string' && hub.csrfToken) secrets.add(hub.csrfToken);
  }
  for (const file of daemonHubFiles) {
    const hubParsed = readJsonObject(join(daemonDir, file), readFile);
    if (typeof hubParsed.value?.csrfToken === 'string' && hubParsed.value.csrfToken) secrets.add(hubParsed.value.csrfToken);
  }

  let sessionsState = { exists: sessionsExists, valid: false, bound: 0, missingConv: [] };
  if (sessionsExists) {
    const parsed = readJsonObject(sessionsFile, readFile);
    if (parsed.ok && parsed.value) {
      const active = Object.entries(parsed.value).filter(([, v]) => v && typeof v === 'object' && !v.retired);
      sessionsState = {
        exists: true,
        valid: true,
        bound: active.filter(([, v]) => Boolean(v.conversationId)).length,
        missingConv: active.filter(([, v]) => !v.conversationId).map(([handle]) => handle),
      };
    }
  }

  const out = [];
  const live = hubs[0] || null;
  const hubRef = h => `port :${h.httpPort} (pid ${h.pid}, ${join(daemonDir, h.file)})`;

  if (lsEnvExists) {
    const parsed = readJsonObject(lsEnvFile, readFile);
    const env = parsed.ok ? parsed.value : null;
    if (typeof env?.csrfToken === 'string' && env.csrfToken) secrets.add(env.csrfToken);
    if (!env) {
      out.push({
        name: 'Antigravity LS',
        level: 'warn',
        detail: live
          ? `${lsEnvFile} is not valid JSON; live Antigravity hub is on ${hubRef(live)}`
          : `${lsEnvFile} is not valid JSON`,
        fix: live
          ? `run ./starling up (or start the bridge); it auto-refreshes ${lsEnvFile} to live port :${live.httpPort}`
          : `open Antigravity and run ./starling up to regenerate ${lsEnvFile}`,
      });
    } else {
      const lsAddress = sanitizeLsAddress(env.lsAddress, secrets);
      const cachedPort = portOf(env.lsAddress);
      const matchedHub = cachedPort ? hubs.find(h => h.httpPort === cachedPort) || null : null;
      const hasToken = typeof env.csrfToken === 'string' && env.csrfToken.length > 0;
      if (matchedHub && hasToken && env.csrfToken === matchedHub.csrfToken) {
        out.push({
          name: 'Antigravity LS',
          level: 'ok',
          detail: `live hub on ${hubRef(matchedHub)} matches ${lsEnvFile} (${lsAddress})${hubs.length > 1 ? ` (${hubs.length} live hubs)` : ''}`,
        });
      } else if (matchedHub) {
        out.push({
          name: 'Antigravity LS',
          level: 'warn',
          detail: `${lsEnvFile} (${lsAddress || `port :${matchedHub.httpPort}`}) has a ${hasToken ? 'stale' : 'missing'} CSRF token for live hub on ${hubRef(matchedHub)}`,
          fix: `run ./starling up (or start the bridge); it auto-refreshes ${lsEnvFile} from live daemon hubs`,
        });
      } else if (live) {
        out.push({
          name: 'Antigravity LS',
          level: 'warn',
          detail: cachedPort
            ? `stale ${lsEnvFile} points to dead port :${cachedPort} (${lsAddress}), while live Antigravity hub is on ${hubRef(live)}`
            : `${lsEnvFile} ${lsAddress ? `has invalid lsAddress (${lsAddress})` : 'is missing lsAddress'}, while live Antigravity hub is on ${hubRef(live)}`,
          fix: `./starling up (or the running bridge) auto-refreshes ${lsEnvFile} to live port :${live.httpPort}`,
        });
      } else {
        const staleNote = daemonHubFiles.length ? ` (${daemonHubFiles.length} stale daemon hub file(s) in ${daemonDir})` : '';
        out.push({
          name: 'Antigravity LS',
          level: 'warn',
          detail: cachedPort
            ? `no live Antigravity hub running; ${lsEnvFile} points to dead port :${cachedPort} (${lsAddress})${staleNote}`
            : `no live Antigravity hub running; ${lsEnvFile} ${lsAddress ? `has invalid lsAddress (${lsAddress})` : 'has no lsAddress'}${staleNote}`,
          fix: `open Antigravity, then run ./starling up (or let the running bridge auto-refresh ${lsEnvFile})`,
        });
      }
    }
  } else if (live) {
    out.push({
      name: 'Antigravity LS',
      level: 'ok',
      detail: `live hub on ${hubRef(live)}; ${lsEnvFile} not cached yet (created on ./starling up or antigravity spawn)`,
    });
  } else if (sessionsState.bound > 0) {
    const staleNote = daemonHubFiles.length ? ` (${daemonHubFiles.length} stale daemon hub file(s) in ${daemonDir})` : '';
    out.push({
      name: 'Antigravity LS',
      level: 'warn',
      detail: `no live Antigravity hub running and ${lsEnvFile} is missing${staleNote}`,
      fix: `open Antigravity and run ./starling up so the bridge caches ${lsEnvFile}`,
    });
  } else {
    out.push({
      name: 'Antigravity LS',
      level: 'ok',
      detail: `no live hub running${daemonHubFiles.length ? ` (${daemonHubFiles.length} stale daemon file(s) in ${daemonDir})` : ''}; Antigravity is optional`,
    });
  }

  if (sessionsExists) {
    if (!sessionsState.valid) {
      out.push({
        name: 'Antigravity sessions',
        level: 'warn',
        detail: `${sessionsFile} is not valid JSON`,
        fix: `repair or remove invalid ${sessionsFile} before spawning Antigravity peers`,
      });
    } else if (sessionsState.missingConv.length > 0) {
      out.push({
        name: 'Antigravity sessions',
        level: 'warn',
        detail: `${sessionsState.bound} bound session(s), ${sessionsState.missingConv.length} missing conversationId (${sessionsState.missingConv.join(', ')}) in ${sessionsFile}`,
        fix: `stop or rebind broken session(s) with ./starling stop @<handle>`,
      });
    } else if (sessionsState.bound > 0 && !live) {
      out.push({
        name: 'Antigravity sessions',
        level: 'warn',
        detail: `${sessionsState.bound} bound session(s) in ${sessionsFile}, but no live Antigravity LS hub is running`,
        fix: `open Antigravity so the bridge can reach bound sessions (or retire stale peers with ./starling stop @<handle>)`,
      });
    } else {
      out.push({
        name: 'Antigravity sessions',
        level: 'ok',
        detail: `${sessionsState.bound} bound session(s) in ${sessionsFile}${live ? ` (LS port :${live.httpPort} reachable)` : ''}`,
      });
    }
  }
  return out;
}

/**
 * @returns {{ name: string, level: 'ok'|'warn'|'fail', detail: string, fix?: string }[]}
 * level 'fail' means a spawn cannot work; 'warn' means part of Starling will not (e.g. one harness missing).
 */
const SHIM_PATH_RE = /(?:^|[\\/])(?:\.nodenv[\\/]shims|\.asdf[\\/]shims|\.volta[\\/]bin)(?:[\\/]|$)/i;

/**
 * Verify runtime/bin/node does not point to a version-manager shim (nodenv/asdf/volta)
 * or recurse back into runtime/bin, which causes infinite `nodenv exec node` CPU loops.
 */
export function inspectRuntimeNodeLink({
  root,
  exists = existsSync,
  lstat = lstatSync,
  readlink = readlinkSync,
  realpath = realpathSync,
  platform = process.platform,
  installer = installerCommand(root, platform),
} = {}) {
  const binDir = join(root, 'runtime', 'bin');
  const nodeLink = join(binDir, platform === 'win32' ? 'node.exe' : 'node');
  if (!exists(nodeLink)) return null;
  let linkTarget = '';
  try {
    const st = lstat(nodeLink);
    if (st.isSymbolicLink()) linkTarget = readlink(nodeLink);
  } catch (err) {
    if (err?.code === 'ELOOP') {
      return {
        name: 'runtime/bin/node',
        level: 'fail',
        detail: `${nodeLink} has a symlink recursion loop (ELOOP)`,
        fix: `Re-run ${installer} with a real node binary on PATH (never a nodenv/asdf/volta shim).`,
      };
    }
    return null;
  }
  let resolved = '';
  try {
    resolved = realpath(nodeLink);
  } catch (err) {
    if (err?.code === 'ELOOP') {
      return {
        name: 'runtime/bin/node',
        level: 'fail',
        detail: `${nodeLink} has a symlink recursion loop (ELOOP)`,
        fix: `Re-run ${installer} with a real node binary on PATH (never a nodenv/asdf/volta shim).`,
      };
    }
    resolved = linkTarget || nodeLink;
  }
  if (SHIM_PATH_RE.test(linkTarget) || SHIM_PATH_RE.test(resolved)) {
    return {
      name: 'runtime/bin/node',
      level: 'fail',
      detail: `${nodeLink} points to a version-manager shim (${linkTarget || resolved}) — causes PATH recursion loops`,
      fix: `Pin ${nodeLink} to the real node executable (node -p 'process.execPath') or rerun ${installer}.`,
    };
  }
  const resolvedBinDir = (() => { try { return realpath(binDir); } catch { return resolve(binDir); } })();
  if (linkTarget && (resolve(binDir, linkTarget) === resolve(nodeLink) || resolved.startsWith(`${resolvedBinDir}/`) || resolved.startsWith(`${resolvedBinDir}\\`))) {
    return {
      name: 'runtime/bin/node',
      level: 'fail',
      detail: `${nodeLink} loops back into runtime/bin (${linkTarget})`,
      fix: `Re-run ${installer} to pin runtime/bin/node to a real node binary.`,
    };
  }
  return { name: 'runtime/bin/node', level: 'ok', detail: resolved || nodeLink };
}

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
  readFile = readFileSync,
  alive = undefined,
  redact = false,
  platform = process.platform,
  env = process.env,
} = {}) {
  const checks = [];
  const win = platform === 'win32';
  const add = (name, level, detail, fix) => checks.push({ name, level, detail, ...(fix ? { fix } : {}) });
  // Windows has no bash wrapper: hcom.exe is run directly, with its state kept inside this checkout.
  const hcomEnv = win ? join(root, 'runtime', 'bin', 'hcom.exe') : join(root, 'runtime', 'hcom-env.sh');
  const hcomArgs = (...args) => (win ? args : ['hcom', ...args]);
  const hcomVars = win ? { HCOM_DIR: join(root, 'runtime', 'hcom-state'), HCOM_UPDATE_VERIFY: '0' } : {};
  const installer = installerCommand(root, platform);
  const rebuildCmd = win ? `${installer} -RebuildHcom` : './install.sh --rebuild-hcom';

  const nodeOk = versionAtLeast(nodeVersion, NODE_MIN) && hasSqlite;
  add('node', nodeOk ? 'ok' : 'fail', `node ${nodeVersion}${nodeOk || !versionAtLeast(nodeVersion, NODE_MIN) ? '' : ' (no built-in node:sqlite)'}`,
    nodeOk ? '' : `Starling needs Node >= ${NODE_MIN} (22 LTS or 24+), which has node:sqlite built in: https://nodejs.org or 'nvm install 22'`);
  const runtimeNodeCheck = inspectRuntimeNodeLink({ root, exists, platform, installer });
  if (runtimeNodeCheck) checks.push(runtimeNodeCheck);

  const git = run(exec, 'git', ['--version'], {}, platform);
  const gitV = (git.out.match(/(\d+\.\d+(?:\.\d+)?)/) || [])[1] || '';
  if (!git.ok) add('git', 'fail', 'git not found', 'Install git >= 2.38.');
  else add('git', versionAtLeast(gitV, GIT_MIN) ? 'ok' : 'fail', `git ${gitV}`,
    versionAtLeast(gitV, GIT_MIN) ? '' : `Bird worktree merges need git >= ${GIT_MIN} (merge-tree --write-tree); upgrade git.`);
  if (git.ok) {
    const hasIdentity = ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT'].every(name =>
      run(exec, 'git', ['-C', root, 'var', name], {}, platform).ok);
    if (hasIdentity) add('git identity', 'ok', 'Git author and committer identities are available');
    else add('git identity', 'warn', 'Git author or committer identity is incomplete',
      'Set `git config --global user.name "Your Name"` and `git config --global user.email "you@example.com"`.');
  }

  if (!exists(hcomEnv)) {
    add('hcom', 'fail', `${win ? 'runtime/bin/hcom.exe' : 'runtime/hcom-env.sh'} is missing (Starling is not installed in this checkout)`, `Run ${installer}`);
  } else {
    const v = run(exec, hcomEnv, hcomArgs('--version'), hcomVars, platform);
    if (!v.ok) add('hcom', 'fail', `hcom does not run: ${(v.err || v.out).trim().split(/\r?\n/).pop() || v.code || 'error'}`, `Run ${installer} (it builds hcom and links it into runtime/bin).`);
    else {
      const help = run(exec, hcomEnv, hcomArgs('claude', '--help'), hcomVars, platform);
      const named = help.ok && help.out.includes('--instance-name');
      add('hcom', named ? 'ok' : 'warn', `${v.out.trim()}${named ? '' : '; built before this Starling (cannot name a new bird)'}`,
        named ? '' : `Rebuild it: ${rebuildCmd}   (needed for spawn --name)`);
    }
  }

  // Harnesses: the links install.sh made, else the user's PATH.
  const claude = inspectLogin('claude', { root, exec, exists, platform, installer });
  const codex = inspectLogin('codex', { root, exec, exists, platform, installer });
  checks.push(claude.installation, codex.installation);
  if (!claude.login && !codex.login) {
    add('harness', 'fail', 'neither Claude Code nor Codex is installed; no bird can be spawned', `Install at least one harness, log in to it, then rerun ${installer}`);
  }
  const agentapi = defaultAgentApi({ home, env, platform, readFile, exists });
  add('Antigravity', 'ok', exists(agentapi) ? 'agentapi found (runs only inside the official app)' : 'not installed (optional)');
  checks.push(...inspectAntigravity({ root, home, exists, readFile, alive }));

  // Logins. Only the login state and method are shown: never the account's e-mail or organisation.
  for (const harness of [claude, codex]) if (harness.login) checks.push(harness.login);

  // Claude Code folder trust: the Starling folder and every registered swarm's directory.
    if (claude.login) {
      const config = readConfig();
      if (config === null) add('Claude Code trust', 'warn', '~/.claude.json is not valid JSON', 'Run `claude` once; it rewrites the file.');
      else {
        const cliCmd = win ? starlingCommand({ root, env, platform, exists, readFile }) : './starling';
        const dirs = [['starling', root], ...Object.entries(swarms).map(([id, sw]) => [id, sw?.directory]).filter(([, d]) => d && exists(d))];
        for (const [id, dir] of dirs) {
          const key = claudeTrustedKey(config || {}, dir, { repoTop: gitTop(dir), platform });
          if (key) add(`trust ${id}`, 'ok', `${dir}${key !== dir ? ` (via ${key})` : ''}`);
          else add(`trust ${id}`, 'warn', `${dir}: not trusted; a headless Claude bird would stop at the trust question`,
            `${cliCmd} spawn claude${id === 'starling' ? '' : ` --swarm ${id}`} --trust   (records trust for that folder only), or run \`claude\` there once and answer Yes`);
        }
      }
    }
  return redact ? redactDoctorChecks(checks, { root, home, swarms }) : checks;
}

const escapeRegExp = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isWinDrivePath = p => /^[A-Za-z]:[\\/]/.test(String(p || ''));

function pathVariants(dir) {
  const clean = stripTrailingSlash(String(dir || ''));
  if (!clean || clean === '/') return [];
  const out = [];
  const push = p => {
    const trimmed = stripTrailingSlash(p);
    if (!trimmed || trimmed === '/') return;
    if (!out.includes(trimmed)) out.push(trimmed);
    if (trimmed.includes('\\') || isWinDrivePath(trimmed)) {
      const fwd = stripTrailingSlash(trimmed.replaceAll('\\', '/'));
      const bwd = stripTrailingSlash(trimmed.replaceAll('/', '\\'));
      if (fwd && !out.includes(fwd)) out.push(fwd);
      if (bwd && !out.includes(bwd)) out.push(bwd);
    }
  };
  push(clean);
  try { push(resolve(clean)); } catch {}
  try { push(realpathSync(clean)); } catch {}
  return out;
}

function replacePathToken(text, target, token) {
  const flags = isWinDrivePath(target) ? 'gi' : 'g';
  const re = new RegExp(`(^|[^A-Za-z0-9_./~-])${escapeRegExp(target)}(?=$|[^A-Za-z0-9_.-]|\\.(?![A-Za-z0-9_.-]))`, flags);
  return text.replace(re, (_, before) => `${before}${token}`);
}

const SAFE_REDACT_TOKENS = new Set([
  'node', 'git', 'hcom', 'claude', 'codex', 'starling', 'antigravity', 'agentapi',
  'local', 'localhost', 'home', 'root', 'user', 'users', 'host', 'hub-file',
  'starling-root', 'parent-trust', 'tmp', 'var', 'opt', 'bin', 'usr', 'etc', 'dev',
  'app', 'apps', 'corp', 'orbit', 'council', 'fixture', 'test', 'runner', 'admin', 'staff', 'shared',
  'live', 'dead', 'port', 'hub', 'pid', 'json', 'cli', 'ok', 'warn', 'fail', 'fix', 'http', 'https',
  'via', 'true', 'false', 'null', 'ready', 'spawn', 'trust', 'login', 'logged', 'optional', 'stale',
  'ubuntu', 'linux', 'darwin', 'macos', 'default', 'unknown', 'example',
]);

/**
 * Redact local checkout, home, registered swarm, parent-trust paths, usernames, hostnames, and hub filenames
 * from doctor checks while keeping every check's `name` and `level` intact.
 */
export function redactDoctorChecks(checks, {
  root = '',
  home = homedir(),
  swarms = {},
  username = '',
  hostname = osHostname(),
} = {}) {
  const byPath = new Map();
  const byPathFold = new Map();
  const register = (dir, token, overwrite = false) => {
    for (const variant of pathVariants(dir)) {
      if (overwrite || !byPath.has(variant)) byPath.set(variant, token);
      if (isWinDrivePath(variant)) {
        const folded = variant.toLowerCase();
        if (overwrite || !byPathFold.has(folded)) byPathFold.set(folded, token);
      }
    }
  };
  if (root) register(root, '<starling-root>', true);
  for (const [id, sw] of Object.entries(swarms || {})) {
    if (typeof sw?.directory === 'string' && sw.directory) {
      register(sw.directory, `<swarm:${id}>`, false);
    }
  }
  if (home) register(home, '~', false);

  const hostCandidates = [];
  const rawHost = String(hostname || '').trim();
  if (rawHost && !/^(?:localhost(?:\.localdomain)?|127\.0\.0\.1|::1)$/i.test(rawHost)) {
    hostCandidates.push(rawHost);
    const shortHost = rawHost.split('.')[0];
    if (shortHost && shortHost.length >= 4 && !SAFE_REDACT_TOKENS.has(shortHost.toLowerCase()) && !hostCandidates.includes(shortHost)) {
      hostCandidates.push(shortHost);
    }
  }
  hostCandidates.sort((a, b) => b.length - a.length);

  const userSet = new Set();
  const addUser = u => {
    const clean = String(u || '').trim();
    if (clean.length >= 3 && !SAFE_REDACT_TOKENS.has(clean.toLowerCase())) userSet.add(clean);
  };
  if (username) addUser(username);
  const homeMatch = String(home || '').match(/^\/(?:Users|home)\/([^/]+)/) || String(home || '').match(/^[A-Za-z]:[\\/]Users[\\/]([^\\/]+)/i);
  if (homeMatch && homeMatch[1] !== 'Shared' && homeMatch[1] !== 'Public') addUser(homeMatch[1]);
  try { addUser(userInfo().username); } catch {}
  addUser(process.env.USER);
  addUser(process.env.USERNAME);
  const userCandidates = [...userSet].sort((a, b) => b.length - a.length);

  const redactSegment = seg => {
    let s = seg
      .replace(/(^|[^<A-Za-z0-9_.-])hub_[A-Za-z0-9_.-]+\.json(?=$|[^A-Za-z0-9_.-])/g, '$1<hub-file>')
      .replace(/(^|[^A-Za-z0-9_.<:-])(?!localhost(?![A-Za-z0-9._-])|127\.0\.0\.1(?![A-Za-z0-9._-]))([A-Za-z][A-Za-z0-9._-]*|\d{1,3}(?:\.\d{1,3}){3})(?=:\d{2,5}(?=$|[^0-9]))/gi, '$1<host>')
      .replace(/\[(?!::1\])[0-9a-fA-F:]+\](?=:\d{2,5}(?=$|[^0-9]))/g, '<host>')
      .replace(/(^|[^<A-Za-z0-9_.-])(?!localhost\.)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:local|internal|lan|corp|home\.arpa)(?=$|[^A-Za-z0-9_.-])/gi, '$1<host>');
    for (const host of hostCandidates) {
      s = s.replace(new RegExp(`(^|[^<A-Za-z0-9_.-])${escapeRegExp(host)}(?=$|[^A-Za-z0-9_.-])`, 'gi'), '$1<host>');
    }
    s = s
      .replace(/(\/(?:Users|home)\/)(?!Shared(?=$|\/))[A-Za-z0-9._-]+(?=$|[^A-Za-z0-9._-])/g, '$1<user>')
      .replace(/([A-Za-z]:[\\/]Users[\\/])(?!Public(?=$|[\\/]))[A-Za-z0-9._-]+(?=$|[^A-Za-z0-9._-])/gi, '$1<user>');
    for (const user of userCandidates) {
      s = s.replace(new RegExp(`(^|[^<A-Za-z0-9_.-])${escapeRegExp(user)}(?=$|[^A-Za-z0-9_.-])`, 'gi'), '$1<user>');
    }
    return s;
  };

  const replacements = [...byPath.entries()].sort((a, b) => b[0].length - a[0].length);
  const applyReplacements = value => {
    let out = String(value);
    for (const [target, token] of replacements) out = replacePathToken(out, target, token);
    return out.split(/(<[^>\n]+>)/g).map((part, i) => (i % 2 === 1 ? part : redactSegment(part))).join('');
  };
  const lookupToken = key => {
    for (const variant of pathVariants(key)) {
      const hit = byPath.get(variant) || (isWinDrivePath(variant) ? byPathFold.get(variant.toLowerCase()) : undefined);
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
      if (/^(?:\/|~[\\/])/.test(head) || /^[A-Za-z]:[\\/]/.test(head)) {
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
