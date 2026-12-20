// Antigravity's language server (LS) moves to a new port whenever the app restarts. Starling caches its
// address in runtime/agy-ls-env.json, so that file went stale (2026-12-05: it named :49284 for hours after the
// LS restarted on :50728, #14466). Antigravity's own daemon files ~/.gemini/antigravity/daemon/hub_<port>.json
// name each LS's pid, httpPort and csrfToken. A cached address whose LS is gone is replaced by a live one.
import { randomUUID } from 'node:crypto';
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const pidAlive = pid => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; }
};

const SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));
const sleepSync = ms => { if (ms > 0) Atomics.wait(SLEEP_BUF, 0, 0, ms); };

/** Atomically writes JSON to `filePath` via a unique temp file + chmod before rename. */
export function writeJsonAtomic(filePath, value, mode = 0o600) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${randomUUID()}`;
  try {
    writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode });
    try { chmodSync(tmp, mode); } catch {}
    renameSync(tmp, filePath);
  } catch (err) {
    try { unlinkSync(tmp); } catch {}
    throw err;
  }
}

/**
 * Serializes a read-modify-write cycle on a JSON file with an O_CREAT|O_EXCL lockfile,
 * stale-lock recovery (dead PID or age > staleMs), and atomic temp+rename commit.
 */
export function updateJsonFileLocked(filePath, updater, { mode = 0o600, timeoutMs = 5000, staleMs = 15000 } = {}) {
  mkdirSync(dirname(filePath), { recursive: true });
  const lockFile = `${filePath}.lock`;
  const deadline = Date.now() + timeoutMs;
  let fd = null;
  while (fd === null) {
    try {
      fd = openSync(lockFile, 'wx', 0o600);
      writeFileSync(fd, `${process.pid}:${Date.now()}\n`);
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      let stale = false;
      try {
        const text = readFileSync(lockFile, 'utf-8').trim();
        const [pidStr, tsStr] = text.split(':');
        const lockPid = Number(pidStr);
        const lockTs = Number(tsStr) || statSync(lockFile).mtimeMs;
        stale = (Number.isInteger(lockPid) && lockPid > 0 && !pidAlive(lockPid)) || (Date.now() - lockTs > staleMs);
      } catch (statErr) {
        if (statErr?.code === 'ENOENT') continue;
      }
      if (stale) {
        try { unlinkSync(lockFile); } catch {}
        continue;
      }
      if (Date.now() >= deadline) throw new Error(`Timed out acquiring lock for ${filePath}`);
      sleepSync(Math.min(25, Math.max(5, deadline - Date.now())));
    }
  }
  try {
    let current = {};
    if (existsSync(filePath)) {
      current = JSON.parse(readFileSync(filePath, 'utf-8')) ?? {};
    }
    const next = updater(current);
    writeJsonAtomic(filePath, next, mode);
    return next;
  } finally {
    try { closeSync(fd); } catch {}
    try { unlinkSync(lockFile); } catch {}
  }
}

/** True only when `lsAddress` names a literal loopback host and valid TCP port. */
export function isLoopbackAddress(lsAddress) {
  const raw = String(lsAddress || '').trim();
  if (!raw || /[/?#@\s]/.test(raw)) return false;
  try {
    const parsed = new URL(`http://${raw}`);
    const host = parsed.hostname.toLowerCase();
    const port = Number(parsed.port);
    return (host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1')
      && Number.isInteger(port) && port >= 1 && port <= 65535;
  } catch {
    return false;
  }
}

/**
 * Best-effort archive of an Antigravity conversation via `ConversationService/UpdateConversation`.
 * Non-destructive: keeps the transcript readable while hiding it from the sidebar.
 */
export async function archiveConversation({ lsAddress, csrfToken, conversationId, tags = null, fetchImpl = fetch, timeoutMs = 2500 } = {}) {
  if (!lsAddress || !csrfToken || !conversationId) {
    return { ok: false, skipped: true, status: 0, error: 'missing credentials or conversationId' };
  }
  if (!isLoopbackAddress(lsAddress)) {
    return { ok: false, skipped: true, status: 0, error: `refusing non-loopback LS address: ${lsAddress}` };
  }
  const annotations = {
    archived: true,
    ...(Array.isArray(tags) && tags.length ? { tags } : {}),
  };
  try {
    const res = await fetchImpl(`http://${lsAddress}/product.v1.ConversationService/UpdateConversation`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrfToken,
      },
      body: JSON.stringify({ conversationId, annotations }),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return { ok: false, status: res.status, error: text.slice(0, 300) || `HTTP ${res.status}` };
    }
    const conversation = await res.json().catch(() => null);
    return { ok: true, status: res.status, conversation };
  } catch (err) {
    return { ok: false, status: 0, error: String(err?.message || err).slice(0, 300) };
  }
}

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

/** True when a daemon hub descriptor declares the requested `projectId`. */
export function hubMatchesProject(hub, projectId) {
  const target = String(projectId || '').trim();
  if (!target || !hub) return false;
  if (typeof hub.projectId === 'string' && hub.projectId.trim() === target) return true;
  return Array.isArray(hub.projectIds) && hub.projectIds.some(id => String(id || '').trim() === target);
}

function hubConflictsProject(hub, projectId) {
  const target = String(projectId || '').trim();
  if (!target || !hub) return false;
  const hasSingle = typeof hub.projectId === 'string' && hub.projectId.trim().length > 0;
  const hasList = Array.isArray(hub.projectIds) && hub.projectIds.some(id => String(id || '').trim().length > 0);
  if (!hasSingle && !hasList) return false;
  return !hubMatchesProject(hub, target);
}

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
      if (!Number.isInteger(hub?.httpPort) || hub.httpPort < 1 || hub.httpPort > 65535
        || typeof hub.csrfToken !== 'string' || !hub.csrfToken.length || !alive(hub.pid)) continue;
      const projectId = typeof hub.projectId === 'string' && hub.projectId.trim() ? hub.projectId.trim() : undefined;
      const projectIds = Array.isArray(hub.projectIds)
        ? hub.projectIds.map(id => String(id || '').trim()).filter(Boolean)
        : undefined;
      hubs.push({
        pid: hub.pid,
        httpPort: hub.httpPort,
        csrfToken: hub.csrfToken,
        file: name,
        mtimeMs: statSync(file).mtimeMs,
        ...(projectId ? { projectId } : {}),
        ...(projectIds?.length ? { projectIds } : {}),
      });
    } catch {}
  }
  return hubs.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

const portOf = address => Number(String(address || '').match(/:(\d+)$/)?.[1]) || null;

/**
 * Returns creds whose lsAddress names a live LS when one is known. When multiple live hubs exist and a
 * `projectId` is requested (via option or `creds.projectId`), prefers a hub matching that project instead of
 * blindly picking `hubs[0]`. When the cached one is dead (or mismatches the requested project), switches
 * to the chosen live LS and rewrites envFile atomically (mode 0600).
 * With no live LS at all the creds are returned unchanged: Antigravity is simply not running.
 */
export function refreshLsCredentials(creds, {
  envFile = null, projectId = '', home = homedir(), alive = pidAlive, now = () => new Date(), matchesProject = null,
} = {}) {
  const hubs = liveHubs({ home, alive });
  if (!hubs.length) return creds;
  const port = portOf(creds?.lsAddress);
  const current = hubs.find(hub => hub.httpPort === port);
  const targetProjectId = String(projectId || creds?.projectId || '').trim();
  const projectHub = targetProjectId
    ? hubs.find(hub => hubMatchesProject(hub, targetProjectId) || (typeof matchesProject === 'function' && Boolean(matchesProject(hub, targetProjectId))))
    : null;
  let hub;
  if (projectHub) {
    hub = projectHub;
  } else if (current && !hubConflictsProject(current, targetProjectId)) {
    hub = current;
  } else if (targetProjectId) {
    hub = hubs.find(item => !hubConflictsProject(item, targetProjectId)) || current || hubs[0];
  } else {
    hub = current || hubs[0];
  }
  if (hub === current && hub.csrfToken === creds.csrfToken && (!targetProjectId || creds.projectId === targetProjectId)) {
    return creds;
  }
  const next = {
    ...creds,
    ...(targetProjectId ? { projectId: targetProjectId } : {}),
    lsAddress: `localhost:${hub.httpPort}`,
    csrfToken: hub.csrfToken,
  };
  if (envFile) {
    try {
      writeJsonAtomic(envFile, { ...next, source: hub.file, updatedAt: now().toISOString() }, 0o600);
    } catch (err) {
      console.error('[starling-agy] could not refresh', envFile, err.message);
    }
  }
  return next;
}
