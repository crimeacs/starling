#!/usr/bin/env node
// Claude Code status-line command for Starling's Claude birds (launched with --settings, so the user's own
// settings files stay untouched). Claude Code pipes a JSON object to it after each assistant message; for
// claude.ai Pro/Max/Ultra logins that object carries rate_limits.five_hour and rate_limits.seven_day
// ({used_percentage 0-100, resets_at epoch seconds}). This records only those windows, per session, in
// runtime/claude-limits/<session_id>.json, then hands the same input to the user's own statusLine command
// (if any) so their status line looks as it always did.
//
// It never throws and never writes to stderr: a status line that errors is noise in the bird's terminal.
// Every wait has a wall-clock deadline (stdin, the user's command, the whole run).
//
// Each record also carries an account key: a sha256 of the Claude Code config folder the bird runs under
// (CLAUDE_CONFIG_DIR, else ~/.claude). Two claude.ai logins on one machine need two config folders, so the
// key tells their limits apart; the reader lends a fresher record only within one key. The path itself and
// any token are never written.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { claudeTrustedKey } from './spawn-launch.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_LIMITS_DIR = join(HERE, '..', 'runtime', 'claude-limits');
const CHAIN_MS = 2000;
const STDIN_MS = 1500;
const SELF = 'claude-statusline.mjs';

const isWindow = w => w && typeof w === 'object' && Number.isFinite(w.used_percentage)
  && w.used_percentage >= 0 && w.used_percentage <= 100;
const window = w => (isWindow(w)
  ? { used_percentage: w.used_percentage, resets_at: Number.isFinite(w.resets_at) ? w.resets_at : null }
  : null);
/** The Claude Code config folder for `env`: CLAUDE_CONFIG_DIR, else ~/.claude, symlinks resolved. */
export function claudeConfigDir(env = process.env) {
  const dir = resolve(env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'));
  try { return realpathSync(dir); } catch { return dir; }
}

/** sha256 hex of the config folder: which claude.ai account a record belongs to, without naming it. */
export function accountKey(env = process.env) {
  return createHash('sha256').update(claudeConfigDir(env)).digest('hex');
}

const spend = s => (s && typeof s === 'object' && Number.isFinite(s.used_percentage) ? { used_percentage: s.used_percentage } : null);

/**
 * What to record from one status-line input, or null to record nothing. Only the limit windows and a
 * timestamp: no prompt, cwd, transcript path or model. A session with an API response but no
 * rate_limits is recorded with null windows, which is how an API-key login looks (subscription limits
 * are only sent to claude.ai logins).
 */
export function limitsRecord(input, now = Date.now(), { account = null } = {}) {
  if (!input || typeof input !== 'object') return null;
  const sessionId = String(input.session_id || '');
  if (!/^[\w-]{1,128}$/.test(sessionId)) return null;
  const rl = input.rate_limits;
  const record = {
    five_hour: window(rl?.five_hour),
    seven_day: window(rl?.seven_day),
    spend_limit: spend(rl?.spend_limit),
    at: new Date(now).toISOString(),
    ...(typeof account === 'string' && /^[0-9a-f]{64}$/.test(account) ? { account } : {}),
  };
  const anyWindow = record.five_hour || record.seven_day || record.spend_limit;
  const answered = Number(input.cost?.total_api_duration_ms) > 0;
  if (!anyWindow && !answered) return null; // before the first API response nothing is known yet
  return { sessionId, record };
}

/** Write <dir>/<session>.json atomically (temp file + rename). Keeps a known window rather than
 * overwriting it with nothing: Claude drops a window from its input once resets_at passes. */
export function writeLimits(dir, sessionId, record) {
  const file = join(dir, `${sessionId}.json`);
  if (!record.five_hour && !record.seven_day && !record.spend_limit && existsSync(file)) {
    try {
      const prev = JSON.parse(readFileSync(file, 'utf8'));
      if (prev?.five_hour || prev?.seven_day || prev?.spend_limit) return file;
    } catch {}
  }
  mkdirSync(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
  return file;
}

/** The status-line command in one Claude Code settings file, unless it is this script. */
export function userStatusLineCommand(settingsPath = join(claudeConfigDir(), 'settings.json'), { readFile = readFileSync } = {}) {
  try {
    const cmd = JSON.parse(readFile(settingsPath, 'utf8'))?.statusLine;
    const command = cmd?.type === 'command' && typeof cmd.command === 'string' ? cmd.command.trim() : '';
    return command && !command.includes(SELF) ? command : '';
  } catch {
    return '';
  }
}

/** True when `dir` is an absolute POSIX, Windows drive (`C:\...` / `C:/...`), or UNC path. */
export function isAbsoluteProjectPath(dir) {
  return typeof dir === 'string' && (isAbsolute(dir) || /^[A-Za-z]:[\\/]/.test(dir) || /^\\\\[^\\]/.test(dir));
}

/**
 * The status line the bird would have had without Starling's --settings, which overrides every settings
 * file: Claude Code's order is the project's .claude/settings.local.json, then its .claude/settings.json,
 * then the user's settings.json. The project files are read only when Claude Code trusts that folder
 * (~/.claude.json, or .claude.json in CLAUDE_CONFIG_DIR): Claude does not apply an untrusted folder's
 * settings, so neither does this, and a cloned repository cannot run a command through it.
 */
export function ownStatusLineCommand(projectDir, {
  env = process.env,
  claudeJson = null,
  platform = process.platform,
  readFile = readFileSync,
  trustedKey = claudeTrustedKey,
} = {}) {
  const configDir = claudeConfigDir(env);
  if (isAbsoluteProjectPath(projectDir)) {
    let config = null;
    try {
      const file = claudeJson || (env.CLAUDE_CONFIG_DIR ? join(configDir, '.claude.json') : join(homedir(), '.claude.json'));
      config = JSON.parse(readFile(file, 'utf8'));
    } catch {}
    if (config && trustedKey(config, projectDir, { platform })) {
      const isWinPath = platform === 'win32' || /^[A-Za-z]:[\\/]/.test(projectDir) || projectDir.startsWith('\\\\');
      const joinPath = isWinPath ? win32.join : join;
      for (const name of ['settings.local.json', 'settings.json']) {
        const command = userStatusLineCommand(joinPath(projectDir, '.claude', name), { readFile });
        if (command) return command;
      }
    }
  }
  return userStatusLineCommand(join(configDir, 'settings.json'), { readFile });
}

/** Run `command` in a shell with `stdin`, resolve its stdout; kill child tree / process group at deadline. */
export function runChained(command, stdin, {
  timeoutMs = CHAIN_MS,
  env = process.env,
  platform = process.platform,
  spawnFn = spawn,
  killFn = process.kill,
} = {}) {
  return new Promise(done => {
    let out = '';
    let child;
    let settled = false;
    const isWin = platform === 'win32';
    const finish = (timedOut = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (child?.pid) {
        if (isWin) {
          if (timedOut) {
            try {
              const killer = spawnFn('taskkill', ['/T', '/F', '/PID', String(child.pid)], { stdio: 'ignore', windowsHide: true });
              killer?.on?.('error', () => {});
              killer?.unref?.();
            } catch {}
            try { child.kill?.(); } catch {}
          }
        } else {
          // Always the whole group, even when the shell itself has exited: a background child
          // (`cmd &`, `(cmd &)`) keeps running in it otherwise. ESRCH (group already gone) is caught.
          try { killFn(-child.pid, 'SIGKILL'); } catch {}
        }
      }
      done(out);
    };
    const timer = setTimeout(() => finish(true), timeoutMs);
    try {
      child = isWin
        // Wrap command with windowsVerbatimArguments so cmd.exe /s strips outer quotes and keeps inner quotes intact.
        ? spawnFn('cmd.exe', ['/d', '/s', '/c', `"${command}"`], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, windowsVerbatimArguments: true, env })
        : spawnFn('/bin/sh', ['-c', command], { stdio: ['pipe', 'pipe', 'ignore'], detached: true, env });
      child.stdout.on('data', chunk => { if (out.length < 64 * 1024) out += chunk; });
      child.on('error', () => finish(false));
      child.on('close', () => finish(false));
      child.stdin.on('error', () => {});
      child.stdin.end(stdin);
    } catch {
      finish(false);
    }
  });
}

function readStdin(timeoutMs = STDIN_MS) {
  return new Promise(done => {
    let raw = '';
    const timer = setTimeout(() => done(raw), timeoutMs);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', chunk => { if (raw.length < 1024 * 1024) raw += chunk; });
    process.stdin.on('end', () => { clearTimeout(timer); done(raw); });
    process.stdin.on('error', () => { clearTimeout(timer); done(raw); });
  });
}

/** A short line for a bird with no status line of its own. */
export function defaultLine(input) {
  const model = input?.model?.display_name || input?.model?.id || 'Claude';
  const pct = w => (isWindow(w) ? `${Math.round(100 - w.used_percentage)}%` : '');
  const parts = [pct(input?.rate_limits?.five_hour) && `5h ${pct(input.rate_limits.five_hour)} left`,
    pct(input?.rate_limits?.seven_day) && `week ${pct(input.rate_limits.seven_day)} left`].filter(Boolean);
  return `[${model}]${parts.length ? ` ${parts.join(' · ')}` : ''}`;
}

export async function main({ dir = process.env.STARLING_CLAUDE_LIMITS_DIR || DEFAULT_LIMITS_DIR } = {}) {
  const raw = await readStdin();
  let input = null;
  try { input = JSON.parse(raw); } catch {}
  try {
    const rec = limitsRecord(input, Date.now(), { account: accountKey() });
    if (rec) writeLimits(dir, rec.sessionId, rec.record);
  } catch {}
  const command = ownStatusLineCommand(input?.workspace?.project_dir || input?.cwd);
  const line = command ? await runChained(command, raw) : `${defaultLine(input)}\n`;
  // Pipes are asynchronous on macOS: let the line drain before the process exits.
  await new Promise(done => { try { process.stdout.write(line, () => done()); } catch { done(); } });
}

const isEntryScript = (selfPath, argv1) => {
  if (!argv1) return false;
  const a = resolve(selfPath);
  const b = resolve(argv1);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
};

if (process.argv[1] && isEntryScript(fileURLToPath(import.meta.url), process.argv[1])) {
  process.on('uncaughtException', () => process.exit(0));
  process.on('unhandledRejection', () => process.exit(0));
  const hard = setTimeout(() => process.exit(0), STDIN_MS + CHAIN_MS + 1000);
  main().catch(() => {}).finally(() => { clearTimeout(hard); process.exit(0); });
}
