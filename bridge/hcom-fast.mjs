/**
 * High-speed direct hcom execution & read-only SQLite WAL event tailer.
 *
 * Eliminates `/bin/bash runtime/hcom-env.sh` + `/usr/bin/env` fork overhead on every
 * bridge & CLI invocation while enforcing the exact same case-insensitive Antigravity
 * ToS guard (`agy` / `antigravity` blocked with exit status 2) and clean environment
 * sanitization. Also provides sub-millisecond read-only SQLite event tailing via
 * Node's built-in `node:sqlite` (`DatabaseSync`) with graceful fallback when unavailable.
 */
import { execFile, execFileSync, spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const WINDOWS = process.platform === 'win32';
export const HCOM_BIN = join(ROOT, 'runtime', 'bin', WINDOWS ? 'hcom.exe' : 'hcom');
export const HCOM_ENV_SH = join(ROOT, 'runtime', 'hcom-env.sh');
// What a person or a bird types to reach hcom: the bash wrapper, or on Windows a form that PowerShell and Git Bash
// both run (forward slashes survive both).
export function hcomEnvShown({ root = ROOT, platform = process.platform } = {}) {
  if (platform !== 'win32') return join(root, 'runtime', 'hcom-env.sh');
  return `node "${join(root, 'bridge', 'hcom-env.mjs').replaceAll('\\', '/')}"`;
}
export const HCOM_ENV_SHOWN = hcomEnvShown();
export const HCOM_STATE_DIR = join(ROOT, 'runtime', 'hcom-state');
export const HCOM_DB_PATH = join(HCOM_STATE_DIR, 'hcom.db');

const ALLOWED_PREV_FLAGS = new Set(['--name', '--as', '--tag', '--thread']);
const TARGET_VALUE_FLAGS = new Set(['--as', '--name', '--tag', '--dir', '--instance-name']);

/**
 * hcom treats normalized `all` as a global fleet selector in `stop`/`kill`.
 */
export function isReservedBirdName(name) {
  return String(name ?? '').trim().replace(/^@/, '').toLowerCase() === 'all';
}

export function assertNotGlobalSelector(name, action = 'target') {
  if (isReservedBirdName(name)) {
    const err = new Error(
      `Refusing to ${action} reserved hcom global selector '${String(name).trim()}' as a single bird target.`,
    );
    err.status = 2;
    err.code = 'RESERVED_GLOBAL_SELECTOR';
    throw err;
  }
}

/**
 * Prevent single-target hcom commands (`stop`, `kill`, or `--instance-name`) from expanding
 * to hcom's global `all` selector unless the caller explicitly requests bulk operation.
 */
export function assertSafeHcomTarget(hcomArgs = [], { allowBulk = false } = {}) {
  const args = hcomArgs.map(raw => String(raw ?? ''));
  let cmd = '';
  let cmdIdx = -1;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') break;
    if (TARGET_VALUE_FLAGS.has(arg)) {
      const val = args[i + 1];
      if (arg === '--instance-name' && isReservedBirdName(val)) {
        assertNotGlobalSelector(val, 'name');
      }
      i++;
      continue;
    }
    if (arg.startsWith('--instance-name=')) {
      const val = arg.slice('--instance-name='.length);
      if (isReservedBirdName(val)) assertNotGlobalSelector(val, 'name');
      continue;
    }
    if (arg.startsWith('-')) continue;
    cmd = arg.toLowerCase();
    cmdIdx = i;
    break;
  }
  if (cmd !== 'stop' && cmd !== 'kill') {
    for (let i = Math.max(0, cmdIdx + 1); i < args.length; i++) {
      const arg = args[i];
      if (arg === '--') break;
      if (arg === '--instance-name') {
        const val = args[i + 1];
        if (isReservedBirdName(val)) assertNotGlobalSelector(val, 'name');
        i++;
      } else if (arg.startsWith('--instance-name=')) {
        const val = arg.slice('--instance-name='.length);
        if (isReservedBirdName(val)) assertNotGlobalSelector(val, 'name');
      }
    }
    return;
  }
  if (allowBulk) return;
  for (let i = cmdIdx + 1; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') continue;
    if (TARGET_VALUE_FLAGS.has(arg)) {
      i++;
      continue;
    }
    if (arg.startsWith('-')) continue;
    if (isReservedBirdName(arg)) assertNotGlobalSelector(arg, cmd);
  }
}
const STRIP_ENV_KEYS = [
  'ANTIGRAVITY_AGENT',
  'ANTIGRAVITY_AGENTAPI_EXE',
  'ANTIGRAVITY_APP_DATA_DIR',
  'ANTIGRAVITY_CONVERSATION_ID',
  'ANTIGRAVITY_CSRF_TOKEN',
  'ANTIGRAVITY_LS_ADDRESS',
  'ANTIGRAVITY_LS_VERSION',
  'ANTIGRAVITY_PROJECT_ID',
  'ANTIGRAVITY_SOURCE_METADATA',
  'ANTIGRAVITY_TRAJECTORY_ID',
  'HCOM_PROCESS_ID',
  'HCOM_INSTANCE_NAME',
  'HCOM_LAUNCHED',
  'HCOM_PTY_MODE',
];
const STRIP_ENV_SET = new Set(STRIP_ENV_KEYS);

/**
 * Exact parity with `runtime/hcom-env.sh` case-insensitive Antigravity ToS rail.
 */
export function assertAntigravityTosSafe(hcomArgs = []) {
  let prev = '';
  for (const raw of hcomArgs) {
    const arg = String(raw ?? '');
    if (arg === '--') break;
    if (/^(?:agy|antigravity)$/i.test(arg) && !ALLOWED_PREV_FLAGS.has(prev)) {
      const err = new Error(
        `ERROR [ToS Guard]: Refusing to wrap or hook Antigravity ('${arg}') via third-party hcom launcher/hooks.`,
      );
      err.status = 2;
      err.code = 'ANTIGRAVITY_TOS_GUARD';
      throw err;
    }
    prev = arg;
  }
}

let cachedSanitizedEnv = null;
let cachedEnvSourceRef = null;

export function buildCleanHcomEnv(baseEnv = process.env, { root = ROOT, platform = process.platform } = {}) {
  const defaultCache = baseEnv === process.env && root === ROOT && platform === process.platform;
  const hostPath = process.env.PATH ?? process.env.Path;
  if (defaultCache && cachedSanitizedEnv && cachedEnvSourceRef === hostPath) {
    return { ...cachedSanitizedEnv };
  }
  const env = { ...baseEnv };
  const isWin = platform === 'win32';
  for (const k of Object.keys(env)) {
    if (STRIP_ENV_SET.has(isWin ? k.toUpperCase() : k)) delete env[k];
  }
  const binDir = join(root, 'runtime', 'bin');
  const nodeBinDir = !isWin ? dirname(process.execPath) : '';
  const sep = isWin ? ';' : ':';
  // Windows names the variable `Path`; a second `PATH` key would shadow it for the child.
  const pathKey = Object.keys(env).find(k => k.toUpperCase() === 'PATH') || 'PATH';
  // On POSIX, put runtime/bin and the active real `node` directory ahead of version-manager shims
  // (e.g. nodenv/nvm) so child hooks using `#!/usr/bin/env node` never spin in shim loops.
  const existingParts = env[pathKey] ? String(env[pathKey]).split(sep).filter(Boolean) : [];
  const headParts = [binDir, ...(nodeBinDir && nodeBinDir !== binDir ? [nodeBinDir] : [])];
  const merged = [...headParts, ...existingParts.filter(p => !headParts.includes(p))];
  env[pathKey] = merged.join(sep);
  // Claude Code on Windows does not find a hook command by bare name; with HCOM_DEV_ROOT set, hcom writes
  // its own full path into the hooks it installs for a bird.
  if (isWin) env.HCOM_DEV_ROOT = join(root, 'runtime');
  env.TERM = 'xterm-256color';
  const stateDir = root === ROOT ? HCOM_STATE_DIR : join(root, 'runtime', 'hcom-state');
  const explicitHcomDir = isWin
    ? Object.entries(baseEnv).find(([k]) => k.toUpperCase() === 'HCOM_DIR')?.[1]
    : baseEnv.HCOM_DIR;
  // Keep an explicit caller/test HCOM_DIR override, while overriding inherited process.env.HCOM_DIR (e.g. launchEnv).
  const keepCustom = baseEnv !== process.env && explicitHcomDir && explicitHcomDir !== process.env.HCOM_DIR;
  if (isWin) {
    for (const k of Object.keys(env)) {
      if (k.toUpperCase() === 'HCOM_DIR' && k !== 'HCOM_DIR') delete env[k];
    }
  }
  env.HCOM_DIR = keepCustom ? explicitHcomDir : stateDir;
  env.HCOM_UPDATE_VERIFY = '0';
  if (defaultCache) {
    cachedSanitizedEnv = env;
    cachedEnvSourceRef = hostPath;
    return { ...env };
  }
  return env;
}

function stripLeadingHcom(argv = []) {
  const first = String(argv[0] ?? '');
  return first === 'hcom' || /(?:^|[\\/])hcom(?:\.exe)?$/i.test(first) ? argv.slice(1) : [...argv];
}

/**
 * The call `runtime/hcom-env.sh hcom <args>` makes, for execFile/execFileSync: `argv` starts with 'hcom'.
 * Windows cannot run the bash wrapper, so there the same guard and the same clean environment are applied here
 * and hcom.exe is run directly.
 */
export function hcomEnvCall(argv = [], opts = {}, {
  root = ROOT,
  platform = process.platform,
  hcomBin = join(root, 'runtime', 'bin', platform === 'win32' ? 'hcom.exe' : 'hcom'),
  hcomEnvSh = join(root, 'runtime', 'hcom-env.sh'),
} = {}) {
  const { allowBulk = false, ...execOpts } = opts;
  const hcomArgs = stripLeadingHcom(argv);
  assertSafeHcomTarget(hcomArgs, { allowBulk });
  if (platform !== 'win32') return [hcomEnvSh, argv, execOpts];
  assertAntigravityTosSafe(hcomArgs);
  return [hcomBin, hcomArgs, {
    windowsHide: true,
    ...execOpts,
    env: buildCleanHcomEnv(execOpts.env || process.env, { root, platform }),
  }];
}
export const hcomEnvSync = (argv, opts) => execFileSync(...hcomEnvCall(argv, opts));
export const hcomEnvAsync = (argv, opts) => execFileAsync(...hcomEnvCall(argv, opts));

function resolveFastHcomTarget(hcomArgs, opts) {
  const { allowBulk = false, ...execOpts } = opts;
  assertAntigravityTosSafe(hcomArgs);
  assertSafeHcomTarget(hcomArgs, { allowBulk });
  if (WINDOWS) {
    return {
      bin: HCOM_BIN,
      argv: hcomArgs,
      callOpts: { encoding: 'utf-8', timeout: 10000, windowsHide: true, ...execOpts, env: buildCleanHcomEnv(execOpts.env || process.env) },
    };
  }
  const bin = existsSync(HCOM_BIN) ? HCOM_BIN : HCOM_ENV_SH;
  return {
    bin,
    argv: bin === HCOM_BIN ? hcomArgs : ['hcom', ...hcomArgs],
    callOpts: { encoding: 'utf-8', timeout: 10000, ...execOpts, env: buildCleanHcomEnv(execOpts.env || process.env) },
  };
}

export function execHcomFastSync(hcomArgs = [], opts = {}) {
  const { bin, argv, callOpts } = resolveFastHcomTarget(hcomArgs, opts);
  return execFileSync(bin, argv, callOpts);
}

export async function execHcomFastAsync(hcomArgs = [], opts = {}) {
  const { bin, argv, callOpts } = resolveFastHcomTarget(hcomArgs, opts);
  return execFileAsync(bin, argv, callOpts);
}

export function spawnHcomFast(hcomArgs = [], opts = {}) {
  const { allowBulk = false, ...spawnOpts } = opts;
  assertAntigravityTosSafe(hcomArgs);
  assertSafeHcomTarget(hcomArgs, { allowBulk });
  if (WINDOWS) {
    return spawn(HCOM_BIN, hcomArgs, { windowsHide: true, ...spawnOpts, env: buildCleanHcomEnv(spawnOpts.env || process.env) });
  }
  const bin = existsSync(HCOM_BIN) ? HCOM_BIN : HCOM_ENV_SH;
  const argv = bin === HCOM_BIN ? hcomArgs : ['hcom', ...hcomArgs];
  return spawn(bin, argv, {
    ...spawnOpts,
    env: buildCleanHcomEnv(spawnOpts.env || process.env),
  });
}

// ── Optional sub-millisecond read-only SQLite WAL event tailer ─────────────
let sqliteLoaded = false;
let DatabaseSyncCtor = null;
let roDb = null;
let roDbIno = null;
let selectAfterStmt = null;
let selectMaxIdStmt = null;

async function ensureSqliteLoaded() {
  if (sqliteLoaded) return Boolean(DatabaseSyncCtor);
  sqliteLoaded = true;
  try {
    // Suppress one-time ExperimentalWarning on stderr if possible
    const origEmit = process.emitWarning;
    process.emitWarning = (warning, ...rest) => {
      const msg = typeof warning === 'string' ? warning : warning?.message || '';
      if (msg.includes('SQLite is an experimental feature')) return;
      return origEmit.call(process, warning, ...rest);
    };
    try {
      const mod = await import('node:sqlite');
      DatabaseSyncCtor = mod?.DatabaseSync || null;
    } finally {
      process.emitWarning = origEmit;
    }
  } catch {
    DatabaseSyncCtor = null;
  }
  return Boolean(DatabaseSyncCtor);
}

function closeRoDb() {
  selectAfterStmt = null;
  selectMaxIdStmt = null;
  roDbIno = null;
  if (roDb) {
    try { roDb.close(); } catch {}
    roDb = null;
  }
}

function openRoDbIfCurrent() {
  if (!DatabaseSyncCtor || !existsSync(HCOM_DB_PATH)) {
    closeRoDb();
    return null;
  }
  let ino = null;
  try {
    ino = statSync(HCOM_DB_PATH).ino;
  } catch {
    closeRoDb();
    return null;
  }
  if (roDb && roDbIno !== ino) {
    closeRoDb();
    return { resetDetected: true };
  }
  if (!roDb) {
    try {
      roDb = new DatabaseSyncCtor(HCOM_DB_PATH, { readOnly: true });
      roDbIno = ino;
      selectMaxIdStmt = roDb.prepare('SELECT COALESCE(MAX(id), 0) AS max_id FROM events');
      selectAfterStmt = roDb.prepare(
        'SELECT id, timestamp, type, instance, data FROM events WHERE id > ? ORDER BY id ASC LIMIT ?',
      );
    } catch {
      closeRoDb();
      return null;
    }
  }
  return { db: roDb };
}

/**
 * Prime `node:sqlite` asynchronously at server startup so subsequent WAL reads are synchronous (~0.15ms).
 */
export async function initFastSqliteTailer() {
  const ok = await ensureSqliteLoaded();
  if (ok) openRoDbIfCurrent();
  return ok;
}

/**
 * Synchronously read newly committed events with `id > afterId` directly from `hcom.db` WAL in ~0.15ms.
 * Returns `{ status: 'ok', events: [...] }` | `{ status: 'reset' }` | `{ status: 'unavailable' }`.
 */
export function tailEventsFromSqliteSync(afterId = 0, limit = 500) {
  if (!DatabaseSyncCtor) return { status: 'unavailable', events: [] };
  const handle = openRoDbIfCurrent();
  if (!handle) return { status: 'unavailable', events: [] };
  if (handle.resetDetected) return { status: 'reset', events: [] };
  try {
    const maxRow = selectMaxIdStmt.get();
    const maxId = Number(maxRow?.max_id || 0);
    if (afterId > 0 && maxId < afterId) {
      closeRoDb();
      return { status: 'reset', events: [] };
    }
    if (maxId <= afterId) return { status: 'ok', events: [] };
    const rawRows = selectAfterStmt.all(afterId, limit);
    const events = [];
    for (const r of rawRows) {
      let parsedData = {};
      try {
        parsedData = typeof r.data === 'string' ? JSON.parse(r.data) : (r.data || {});
      } catch {
        continue;
      }
      events.push({
        id: Number(r.id),
        ts: r.timestamp,
        type: r.type,
        instance: r.instance,
        data: parsedData,
      });
    }
    return { status: 'ok', events };
  } catch {
    closeRoDb();
    return { status: 'unavailable', events: [] };
  }
}

export function closeFastSqliteTailer() {
  closeRoDb();
}

/**
 * Read events > afterId from an arbitrary SQLite DB path (used for isolated benchmarks/tests).
 */
export function readSqliteEventsFromPathSync(dbPath, afterId = 0, limit = 500) {
  if (!DatabaseSyncCtor || !existsSync(dbPath)) return { status: 'unavailable', events: [] };
  let db = null;
  try {
    db = new DatabaseSyncCtor(dbPath, { readOnly: true });
    const rawRows = db
      .prepare('SELECT id, timestamp, type, instance, data FROM events WHERE id > ? ORDER BY id ASC LIMIT ?')
      .all(afterId, limit);
    const events = rawRows.map(r => ({
      id: Number(r.id),
      ts: r.timestamp,
      type: r.type,
      instance: r.instance,
      data: typeof r.data === 'string' ? JSON.parse(r.data) : (r.data || {}),
    }));
    return { status: 'ok', events };
  } catch {
    return { status: 'unavailable', events: [] };
  } finally {
    if (db) {
      try { db.close(); } catch {}
    }
  }
}
