// A command Starling shows somebody must run where that somebody is. `./starling`, `./runtime/hcom-env.sh` and
// `./install.sh` exist only in the Starling folder; a lead or a bird working in the user's own repo, and a user
// who typed `starling up` there, cannot run them as written (judge merlin, R17 round 1, fact 7; lead #41730).
//
// Every text of Starling's is still written with `./starling` (the form the docs and the tests use). It is
// changed in two places only, as it leaves:
//   - a message the bridge sends (bridge/live-starling-server.mjs, the one send function) and a request the CLI
//     sends for the end summary: always, because Starling does not know which folder the reader is in;
//   - what the CLI prints, when it was not run from the Starling folder.
// It becomes `starling` when that name on the PATH is this checkout, and the full path when it is not.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const real = path => { try { return realpathSync(path); } catch { return null; } };
const WINDOWS = process.platform === 'win32';
// Forward slashes on Windows: Git Bash eats a backslash, and PowerShell takes either.
const quoted = (raw, platform = process.platform) => {
  const path = platform === 'win32' ? String(raw).replaceAll('\\', '/') : String(raw);
  return /\s/.test(path) ? `"${path}"` : path;
};

const normalizeWinPath = p => String(p || '').replaceAll('\\', '/').replace(/\/+\.\//g, '/').replace(/\/+$/, '').toLowerCase();

function parseCmdTarget(content) {
  const match = String(content || '').match(/^\s*(?:call\s+)?node(?:\.exe)?\s+(?:"([^"\r\n]+)"|([^\s"\r\n]+))/im);
  return match?.[1] || match?.[2] || '';
}

function sameCliTarget(target, own) {
  const normTarget = normalizeWinPath(target);
  const normOwn = normalizeWinPath(own);
  if (normTarget === normOwn) return true;
  return basename(normTarget) === basename(normOwn) && sameFolder(dirname(target), dirname(own));
}

function readPathEnv(env) {
  for (const [k, v] of Object.entries(env || {})) {
    if (k.toUpperCase() === 'PATH' && v) return String(v);
  }
  return '';
}

/** True when the two folders are the same one (links resolved). */
export function sameFolder(a, b) {
  const [x, y] = [real(a), real(b)];
  return Boolean(x && y && x === y);
}

/**
 * How to call this checkout's CLI from any folder: `starling` when the first `starling` on the PATH is this
 * checkout's (the link install.sh makes), else the full path of the file. STARLING_CLI_NAME, when set, is used
 * as it is: for a shell alias, and for a test that pins a text.
 */
export function starlingCommand({
  root,
  env = process.env,
  platform = process.platform,
  exists = existsSync,
  readFile = readFileSync,
} = {}) {
  if (env.STARLING_CLI_NAME) return env.STARLING_CLI_NAME;
  const isWin = platform === 'win32';
  const sep = isWin ? ';' : ':';
  const own = join(root, 'starling');
  for (const dir of readPathEnv(env).split(sep).filter(Boolean)) {
    const candidate = join(dir, 'starling');
    // The first one the shell would find decides: another checkout earlier on the PATH is not this one.
    // Windows: install.ps1 writes a starling.cmd shim that names this checkout, not a link.
    if (isWin) {
      const shim = join(dir, 'starling.cmd');
      if (exists(shim)) {
        try {
          const target = parseCmdTarget(readFile(shim, 'utf-8'));
          if (target && sameCliTarget(target, own)) return 'starling';
        } catch {}
        return `node ${quoted(own, platform)}`;
      }
      continue;
    }
    if (exists(candidate)) return real(candidate) === real(own) ? 'starling' : quoted(own, platform);
  }
  return isWin ? `node ${quoted(own, platform)}` : quoted(own, platform);
}

// Not after a word, a dot, a slash, a tilde or a dash: `bird/./starling` and `../starling` are other things.
const BEFORE = '(^|[^\\w./~-])';
const CLI = new RegExp(`${BEFORE}\\.\\/starling(?![\\w/-]|\\.\\w)`, 'g');
const FILE = new RegExp(`${BEFORE}\\.\\/(runtime\\/[\\w.-]*\\w|install\\.sh)(?![\\w/-]|\\.\\w)`, 'g');

/** The text with every `./starling`, `./runtime/<file>` and `./install.sh` in a form that runs from any folder. */
export function runnableText(text, { root, cli, platform = process.platform }) {
  if (typeof text !== 'string' || !text.includes('./')) return text;
  const isWin = platform === 'win32';
  let out = text
    .replace(FILE, (_, before, file) => `${before}${isWin && file === 'runtime/hcom-env.sh'
      ? `node ${quoted(join(root, 'bridge', 'hcom-env.mjs'), platform)}`
      : isWin && file === 'install.sh' ? `powershell -ExecutionPolicy Bypass -File ${quoted(join(root, 'install.ps1'), platform)}` : quoted(join(root, file), platform)}`)
    .replace(CLI, (_, before) => `${before}${cli}`);
  if (isWin) {
    out = out.replace(/(powershell -ExecutionPolicy Bypass -File (?:"[^"\n]+install\.ps1"|[^\s\n]+install\.ps1)) --rebuild-hcom\b/g, '$1 -RebuildHcom');
  }
  return out;
}

/** A send function whose message bodies are runnable from any folder. */
export function runnableSender(send, options) {
  return message => send(message && typeof message.body === 'string' ? { ...message, body: runnableText(message.body, options) } : message);
}

function isJsonText(text) {
  const trimmed = typeof text === 'string' ? text.trimStart() : '';
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return false;
  try { JSON.parse(trimmed); return true; } catch { return false; }
}

/** Makes what a process prints runnable from any folder (the CLI, when it was not run from the Starling folder). */
export function runnableOutput(streams, options) {
  for (const stream of streams) {
    const write = stream.write.bind(stream);
    // Never inject shell-quoted paths into valid JSON output chunks.
    stream.write = (chunk, ...rest) => write(typeof chunk === 'string' && !isJsonText(chunk) ? runnableText(chunk, options) : chunk, ...rest);
  }
}
