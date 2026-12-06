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
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const HCOM_BIN = join(ROOT, 'runtime', 'bin', 'hcom');
export const HCOM_ENV_SH = join(ROOT, 'runtime', 'hcom-env.sh');
export const HCOM_STATE_DIR = join(ROOT, 'runtime', 'hcom-state');
export const HCOM_DB_PATH = join(HCOM_STATE_DIR, 'hcom.db');

const ALLOWED_PREV_FLAGS = new Set(['--name', '--as', '--tag', '--thread']);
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

export function buildCleanHcomEnv(baseEnv = process.env) {
  if (baseEnv === process.env && cachedSanitizedEnv && cachedEnvSourceRef === process.env.PATH) {
    return cachedSanitizedEnv;
  }
  const env = { ...baseEnv };
  for (const k of STRIP_ENV_KEYS) delete env[k];
  const binDir = join(ROOT, 'runtime', 'bin');
  env.PATH = env.PATH ? `${binDir}:${env.PATH}` : binDir;
  env.TERM = 'xterm-256color';
  env.HCOM_DIR = baseEnv !== process.env && baseEnv.HCOM_DIR ? baseEnv.HCOM_DIR : HCOM_STATE_DIR;
  env.HCOM_UPDATE_VERIFY = '0';
  if (baseEnv === process.env) {
    cachedSanitizedEnv = env;
    cachedEnvSourceRef = process.env.PATH;
  }
  return env;
}

export function execHcomFastSync(hcomArgs = [], opts = {}) {
  assertAntigravityTosSafe(hcomArgs);
  const bin = existsSync(HCOM_BIN) ? HCOM_BIN : HCOM_ENV_SH;
  const argv = bin === HCOM_BIN ? hcomArgs : ['hcom', ...hcomArgs];
  return execFileSync(bin, argv, {
    encoding: 'utf-8',
    timeout: 10000,
    ...opts,
    env: buildCleanHcomEnv(opts.env || process.env),
  });
}

export async function execHcomFastAsync(hcomArgs = [], opts = {}) {
  assertAntigravityTosSafe(hcomArgs);
  const bin = existsSync(HCOM_BIN) ? HCOM_BIN : HCOM_ENV_SH;
  const argv = bin === HCOM_BIN ? hcomArgs : ['hcom', ...hcomArgs];
  return execFileAsync(bin, argv, {
    encoding: 'utf-8',
    timeout: 10000,
    ...opts,
    env: buildCleanHcomEnv(opts.env || process.env),
  });
}

export function spawnHcomFast(hcomArgs = [], opts = {}) {
  assertAntigravityTosSafe(hcomArgs);
  const bin = existsSync(HCOM_BIN) ? HCOM_BIN : HCOM_ENV_SH;
  const argv = bin === HCOM_BIN ? hcomArgs : ['hcom', ...hcomArgs];
  return spawn(bin, argv, {
    ...opts,
    env: buildCleanHcomEnv(opts.env || process.env),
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
