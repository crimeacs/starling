// Antigravity's language server (LS) moves to a new port whenever the app restarts. Starling caches its
// address in runtime/agy-ls-env.json, so that file went stale (2026-12-05: it named :49284 for hours after the
// LS restarted on :50728, #14466). Antigravity's own daemon files ~/.gemini/antigravity/daemon/hub_<port>.json
// name each LS's pid, httpPort and csrfToken. A cached address whose LS is gone is replaced by a live one.
import { chmodSync, existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const pidAlive = pid => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; }
};

const LANGUAGE_SERVER_EXE_RE = /(^|[\\/])language_server(?:_[\w.-]+)?(?:\.exe)?$/i;
const BAT_TARGET_RE = /(?:"([^"\r\n]*language_server[^"\r\n]*\.exe)"|([^\s"\r\n]*language_server[^\s"\r\n]*\.exe))\s+agentapi/i;

function readAgentApiFromBat(batPath, readFile) {
  try {
    const match = String(readFile(batPath, 'utf-8')).match(BAT_TARGET_RE);
    return match?.[1] || match?.[2] || '';
  } catch {
    return '';
  }
}

/**
 * Antigravity's `agentapi` command. On macOS and Linux the app installs it as ~/.gemini/antigravity/bin/agentapi.
 * On Windows it installs agentapi.bat, one line that runs `"<app>\language_server.exe" agentapi %*`; a .bat cannot
 * be run without a shell, so the language server it names is returned and callers add the `agentapi` word.
 */
export function defaultAgentApi({
  home = homedir(),
  env = process.env,
  platform = process.platform,
  readFile = readFileSync,
  exists = existsSync,
} = {}) {
  const override = env.ANTIGRAVITY_AGENTAPI_EXE;
  if (override) {
    if (/\.bat$/i.test(override)) {
      const resolved = readAgentApiFromBat(override, readFile);
      if (resolved) return resolved;
    }
    return override;
  }
  const bin = join(home, '.gemini', 'antigravity', 'bin');
  if (platform === 'win32') {
    const bat = join(bin, 'agentapi.bat');
    const exe = readAgentApiFromBat(bat, readFile);
    if (exe) return exe;
    const standalone = join(bin, 'agentapi.exe');
    if (exists(standalone)) return standalone;
    return bat;
  }
  return join(bin, 'agentapi');
}

/** The words to put before an agentapi subcommand: `agentapi` when the command is the language server itself. */
export const agentApiPrefix = agentApi => (LANGUAGE_SERVER_EXE_RE.test(String(agentApi || '').trim()) ? ['agentapi'] : []);

/** Live language servers, newest daemon file first. */
export function liveHubs({ home = homedir(), alive = pidAlive } = {}) {
  const dir = join(home, '.gemini', 'antigravity', 'daemon');
  let names = [];
  try { names = readdirSync(dir).filter(name => /^hub_\d+\.json$/.test(name)); } catch { return []; }
  const hubs = [];
  for (const name of names) {
    try {
      const file = join(dir, name);
      const hub = JSON.parse(readFileSync(file, 'utf-8'));
      if (!Number.isInteger(hub?.httpPort) || !hub.csrfToken || !alive(hub.pid)) continue;
      hubs.push({ pid: hub.pid, httpPort: hub.httpPort, csrfToken: hub.csrfToken, file: name, mtimeMs: statSync(file).mtimeMs });
    } catch {}
  }
  return hubs.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

const portOf = address => Number(String(address || '').match(/:(\d+)$/)?.[1]) || null;

/**
 * Returns creds whose lsAddress names a live LS when one is known. When the cached one is dead (its daemon file
 * names a dead pid, or no live daemon file names its port), switches to the newest live LS and rewrites envFile.
 * With no live LS at all the creds are returned unchanged: Antigravity is simply not running.
 */
export function refreshLsCredentials(creds, { envFile = null, home = homedir(), alive = pidAlive, now = () => new Date() } = {}) {
  const hubs = liveHubs({ home, alive });
  if (!hubs.length) return creds;
  const port = portOf(creds?.lsAddress);
  const current = hubs.find(hub => hub.httpPort === port);
  if (current) {
    if (current.csrfToken === creds.csrfToken) return creds;
    // Same port, new LS process (new token): take its token.
  }
  const hub = current || hubs[0];
  const next = { ...creds, lsAddress: `localhost:${hub.httpPort}`, csrfToken: hub.csrfToken };
  if (envFile) {
    try {
      const tmp = `${envFile}.tmp.${process.pid}`;
      writeFileSync(tmp, JSON.stringify({ ...next, source: hub.file, updatedAt: now().toISOString() }, null, 2) + '\n', { mode: 0o600 });
      try { chmodSync(tmp, 0o600); } catch {}
      renameSync(tmp, envFile);
    } catch (err) {
      console.error('[starling-agy] could not refresh', envFile, err.message);
    }
  }
  return next;
}
