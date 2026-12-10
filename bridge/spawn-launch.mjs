// Release A1: a new user's `./starling spawn` either works or says exactly what stopped it.
//
// What went wrong on 2026-12-05: once the Starling folder became a git repository, Claude Code asked
// every new headless bird "Yes, I trust this folder and its repository" before it would start. Nobody
// can answer a prompt in a headless bird, hcom recorded "launch blocked: ... plugin never connected" plus
// the prompt text, and `./starling spawn` printed only "starling error: Command failed: <argv>".
//
// This module holds the pieces `./starling spawn`, `./starling up` and `./starling doctor` share:
//  - Claude Code's folder trust: read it, and record it for one directory, only when the user passes
//    --trust (never silently: trusting a folder lets its settings and hooks run commands).
//  - hcom's launch result: its JSON (also on a non-zero exit), and the launch's life events, read until the
//    bird is ready, blocked or failed. hcom only waits by itself when it runs inside an AI tool.
//  - one message per outcome that names the bird, the folder and the fix.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, win32 } from 'node:path';
import { homeRoomFile } from './multi-swarm.mjs';

// An estimate can open real harness sessions. Only count work the brief describes
// as parallel, or the lead has actually made runnable. Dates, row counts, and
// dependency-ordered checklists are poor proxies for the number of workers.
const AUTO_WORKER_LIMIT = 24;
const smallCounts = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const quantity = `(\\d{1,3}(?:,\\d{3})+|\\d+|${smallCounts.join('|')})`;
const workUnit = '(?:tasks?|slices?|workstreams?|tracks?|checks?|reviews?|modules?|files?|reports?|analys(?:is|es)|datasets?|variants?|shards?)';
const qualifiedWidth = new RegExp(`\\b${quantity}\\s+(?:(?:independent|parallel|concurrent)\\s+${workUnit}|${workUnit}\\s+(?:in parallel|concurrently))\\b`, 'gi');
const workerLimit = new RegExp(`\\b(?:at most|no more than|up to|only|maximum(?: of)?|limit(?:ed)? to)\\s+${quantity}\\s+(?:workers?|birds?|agents?)\\b`, 'gi');
const concurrencyLimit = new RegExp(`\\b(?:concurrency limit (?:of |is )?|limit concurrency to )${quantity}\\b`, 'gi');
const requestedWorkers = new RegExp(`\\b(?:use|start|launch|spawn) (?:exactly )?${quantity} (?:workers?|birds?)\\b(?!\\s+(?:per|for each|on each)\\b)`, 'i');

function countValue(text) {
  const word = smallCounts.indexOf(text.toLowerCase());
  return word >= 0 ? word : Number(text.replaceAll(',', ''));
}

export function estimateStaffing({ goal = '', ready } = {}) {
  const text = String(goal);
  const limits = [...text.matchAll(workerLimit), ...text.matchAll(concurrencyLimit)].map(match => countValue(match[1]));
  const serial = /\bone at a time\b|\b(?:run|process|work) (?:them |these )?(?:sequentially|serially)\b/i;
  const singleWorker = /\b(?:use|using|with|only|just) (?:a single|one|1) (?:worker|bird|agent)\b(?!\s+(?:per|for each|on each)\b)/i;
  const noParallel = /\b(?:do not|don't|never) (?:run|work|execute|process)(?:\s+[^.!?;:\n]{1,80}?)?\s+in parallel\b/i;
  if (serial.test(text) || singleWorker.test(text) || noParallel.test(text)) limits.push(1);
  const requested = requestedWorkers.exec(text);
  const fixed = requested && !/\b(?:not|never|don't)\s*$/i.test(text.slice(0, requested.index)) ? countValue(requested[1]) : null;
  if (fixed != null) limits.push(fixed);
  const ceiling = Math.min(AUTO_WORKER_LIMIT, ...limits);
  const plan = (width, reason) => ({
    target: Math.min(width, ceiling),
    reason: width > ceiling ? `${reason} (limit ${ceiling})` : reason,
  });
  if (ready != null) {
    if (!Number.isSafeInteger(ready) || ready < 0) throw new Error('Ready work must be a nonnegative integer.');
    return plan(ready, `${ready} ready slices`);
  }
  if (fixed != null) return plan(fixed, 'worker count in the goal');

  let widest = 0;
  for (const match of text.matchAll(qualifiedWidth)) {
    const clause = text.slice(0, match.index).split(/[.!?;\n]/).at(-1);
    if (!/\b(?:not|never|avoid|don't)\b/i.test(clause)) widest = Math.max(widest, countValue(match[1]));
  }
  // Count siblings in a marked list. A nested bullet is part of its parent's
  // assignment. Separate waves use the largest width, never their sum.
  let listIndent = null;
  let listWidth = 0;
  let inList = false;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const item = /^(\s*)(?:[-*+] |\d+[.)] )\S/.exec(line);
    if (inList && item) {
      listIndent ??= item[1].length;
      if (item[1].length === listIndent) widest = Math.max(widest, ++listWidth);
    } else {
      inList = !/\b(?:not|never|avoid|don't)\b/i.test(line) && /\b(?:in parallel|independent (?:tasks|slices|checks|reviews|workstreams)|parallel (?:tasks|slices|checks|reviews|workstreams)|workstreams):\s*$/i.test(line);
      listIndent = null;
      listWidth = 0;
    }
  }
  return widest > 0 ? plan(widest, `${widest} parallel slices in the goal`) : plan(2, 'initial pair until the work is split');
}

// projectWork supplies every request for the current epoch. The display board
// has a ten-card window. Count each occupied worker once during handoffs.
export function queueStaffing(work) {
  if (!Array.isArray(work?.requests)) throw new Error('The live work queue is unavailable.');
  const owners = new Set();
  let open = 0;
  for (const item of work.requests) {
    if (item.type !== 'backlog') continue;
    if (item.state === 'open') open++;
    if (item.assignedTo && ['claimed', 'dispatching'].includes(item.state)) owners.add(item.assignedTo);
  }
  // A pre-upgrade bridge exposes claims but has no count of directly assigned workers.
  return open + (work.occupiedWorkers ?? owners.size);
}

// Allocate only the deficit. Existing workers on a harness still count if that
// harness cannot launch more. Ties give Claude and Codex one seat apiece.
export function allocateStaffing({ target, have = {}, available }) {
  const counts = { claude: have.claude || 0, codex: have.codex || 0 };
  const providers = ['claude', 'codex'].filter(provider => available[provider]);
  if (providers.length === 0) return counts;
  while (counts.claude + counts.codex < target) {
    const next = providers.length === 2 && counts.codex < counts.claude ? 'codex' : providers[0];
    counts[next]++;
  }
  return counts;
}

/**
 * R15: what every new bird starts with. The numbered lines under "## How a bird works" in
 * templates/COLLABORATOR_BRIEF.md, read at launch so the template is the only copy. '' when the template or the
 * section is missing: a bird then starts as it did before, and the launch is never stopped for it.
 */
export function birdNotes(root, { read = readFileSync } = {}) {
  let text = '';
  try { text = String(read(join(root, 'templates', 'COLLABORATOR_BRIEF.md'), 'utf-8')); } catch { return ''; }
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex(line => /^## How a bird works\s*$/.test(line));
  if (start < 0) return '';
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (/^## /.test(line)) break;
    if (/^\d+\. /.test(line)) body.push(line);
  }
  return body.length ? `How a bird works in a Starling swarm:\n${body.join('\n')}` : '';
}

/**
 * The environment of an hcom launch. hcom appends HCOM_NOTES once to the context a new Claude Code or Codex
 * session starts with (its documented per-launch form); notes the caller already set are kept, ours go after.
 */
export function launchEnv(root, env = process.env) {
  const notes = [env.HCOM_NOTES, birdNotes(root)].filter(Boolean).join('\n\n');
  return notes ? { ...env, HCOM_NOTES: notes } : { ...env };
}

/** The first prompt of an Antigravity bird: who it is, where the room is, how to send, and how a bird works. */
export function antigravityBootstrapPrompt({ name, root, hcomEnv, room = null }) {
  // A swarm with its own folder has its own room file there; in a public clone with no root PROJECT_ROOM.md,
  // the home swarm resolves via homeRoomFile(root, join(root, 'runtime')).
  const roomPath = room && existsSync(join(room, 'PROJECT_ROOM.md'))
    ? join(room, 'PROJECT_ROOM.md')
    : existsSync(join(root, 'PROJECT_ROOM.md'))
      ? join(root, 'PROJECT_ROOM.md')
      : homeRoomFile(root, join(root, 'runtime'));
  return [
    `You are '${name}', an official Google Antigravity collaborator in workspace ${root}.`,
    `Read ${roomPath} first for the shared goal, file ownership, and acceptance check.`,
    `When you receive a room message, reply or send requests to peers using:`,
    `${hcomEnv} hcom send --name ${name} --json --thread <thread> --reply-to <event_id> --intent <request|inform|ack> @<peer> -- "<message>"`,
    `Never wrap Antigravity in third-party harnesses and never run 'hcom listen' on another peer's inbox; use your native Antigravity tools and invoke_subagent freely.`,
    ...[birdNotes(root)].filter(Boolean),
  ].join('\n');
}

/**
 * What `bridge/spawn-official-antigravity.mjs` is run with, and how that script reads it. One pair, used by the
 * three places that start an Antigravity bird (`up`, `spawn`, the board's "add a bird"), so each hands on the
 * folder of the swarm the bird joins: its PROJECT_ROOM.md is the room the first prompt names.
 */
export function antigravitySpawnArgv({ root, name, model, room = null }) {
  return [join(root, 'bridge', 'spawn-official-antigravity.mjs'), name, model, ...(room ? [room] : [])];
}

export function antigravitySpawnInput(argv) {
  return { name: (argv[2] || '').trim().toLowerCase(), model: (argv[3] || 'flash').trim(), room: argv[4] ? resolve(argv[4]) : null };
}

/** Claude Code's trust question (old and new wording) and Codex's. */
export const TRUST_PROMPT_RE = /Do you trust the (?:files|contents) (?:in|of) this (?:folder|directory)|trust this folder and its repository|Yes, I trust this folder/i;

export const claudeConfigPath = (home = homedir()) => join(home, '.claude.json');

function realOrResolved(dir) {
  const r = resolve(dir);
  try { return realpathSync(r); } catch { return r; }
}

/** The main checkout's top of the git repository holding `dir` (a worktree maps to its main checkout), or null. */
export function gitMainTop(dir, { exec = execFileSync } = {}) {
  try {
    const common = exec('git', ['-C', dir, 'rev-parse', '--path-format=absolute', '--git-common-dir'], {
      encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    }).trim();
    return common ? realOrResolved(dirname(common)) : null;
  } catch {
    return null;
  }
}

/**
 * Is `dir` trusted by Claude Code? Claude reads ~/.claude.json projects[<path>].hasTrustDialogAccepted for the
 * folder and its parents up to the repository's top. Returns the trusted key, or null.
 * This is a pre-check: hcom's launch_blocked event (with the prompt text) stays the authority.
 */
/** A folder as Claude Code names it in ~/.claude.json; `fold` also lowers the case, for comparing on Windows. */
function claudeProjectKey(path, fold = false, platform = process.platform) {
  if (platform !== 'win32' && !/^[A-Za-z]:[\\/]/.test(String(path || ''))) return path;
  const key = String(path).replaceAll('\\', '/');
  return fold ? key.toLowerCase() : key;
}

export function claudeTrustedKey(config, dir, { repoTop = null, platform = process.platform } = {}) {
  const projects = config?.projects || {};
  const isWin = platform === 'win32' || /^[A-Za-z]:[\\/]/.test(String(dir || ''));
  const dirOf = isWin ? win32.dirname : dirname;
  // Windows: Claude Code writes the key with forward slashes (D:/code/app), and older entries differ in slashes
  // and in the drive letter's case, so keys are compared in one form there.
  const trusted = new Map(Object.entries(projects).filter(([, v]) => v?.hasTrustDialogAccepted === true).map(([k]) => [claudeProjectKey(k, true, platform), k]));
  const starts = isWin ? [String(dir), realOrResolved(dir)] : [resolve(dir), realOrResolved(dir)];
  const repoFold = repoTop ? claudeProjectKey(repoTop, true, platform) : null;
  const repoRealFold = repoTop && !isWin ? claudeProjectKey(realOrResolved(repoTop), true, platform) : repoFold;
  for (const start of [...new Set(starts)]) {
    let cur = start;
    for (;;) {
      const folded = claudeProjectKey(cur, true, platform);
      if (trusted.has(folded)) return trusted.get(folded);
      if (repoTop && (folded === repoFold || folded === repoRealFold)) break;
      const up = dirOf(cur);
      if (up === cur) break;
      cur = up;
    }
  }
  return null;
}

export function readClaudeConfig(path = claudeConfigPath()) {
  if (!existsSync(path)) return {};
  try { return JSON.parse(readFileSync(path, 'utf-8')) || {}; } catch { return null; }
}

/**
 * Record Claude Code trust for exactly this directory (the user passed --trust). Keeps every other key;
 * writes through a temp file and a rename so a reader never sees half a file.
 */
export function recordClaudeTrust(dir, { path = claudeConfigPath(), platform = process.platform } = {}) {
  const key = claudeProjectKey(platform === 'win32' && /^[A-Za-z]:[\\/]/.test(String(dir || '')) ? dir : realOrResolved(dir), false, platform);
  const config = readClaudeConfig(path);
  if (config === null) throw new Error(`${path} is not valid JSON; not touching it. Fix or move it, then retry.`);
  const projects = config.projects || (config.projects = {});
  if (projects[key]?.hasTrustDialogAccepted === true) return { key, changed: false };
  projects[key] = { ...(projects[key] || {}), hasTrustDialogAccepted: true };
  const tmp = `${path}.starling-${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(config, null, 2), { mode: 0o600 });
  renameSync(tmp, path);
  return { key, changed: true };
}

/** hcom's `--json` result: the last JSON object line on stdout (also present when hcom exits non-zero). */
export function parseLaunchJson(stdout) {
  const lines = String(stdout || '').split('\n').map(l => l.trim()).filter(l => l.startsWith('{'));
  for (let i = lines.length - 1; i >= 0; i--) {
    try { return JSON.parse(lines[i]); } catch {}
  }
  return null;
}

/** Where hcom left the launch: from its readiness block, or from the batch's life events. */
export function launchState({ result = null, events = [] } = {}) {
  const r = result?.readiness;
  if (r?.status === 'blocked' || (r?.blocked ?? 0) > 0) return { state: 'blocked', details: r.blockers || [] };
  if (r?.status === 'failed' || (r?.failed ?? 0) > 0) return { state: 'failed', details: r.failures || [] };
  if (Array.isArray(result?.errors) && result.errors.length && !(result.launched > 0)) {
    return { state: 'failed', details: result.errors.map(e => e?.error || JSON.stringify(e)) };
  }
  const names = new Set(result?.names || []);
  const batch = result?.batch_id || null;
  const mine = events.filter(ev => (batch && ev.data?.batch_id === batch) || names.has(ev.instance));
  const blocked = mine.filter(ev => ev.data?.action === 'launch_blocked');
  if (blocked.length) return { state: 'blocked', details: blocked.map(ev => `${ev.instance}: ${ev.data.detail || 'launch blocked'}`) };
  const failed = mine.filter(ev => ev.data?.action === 'launch_failed');
  if (failed.length) return { state: 'failed', details: failed.map(ev => `${ev.instance}: ${ev.data.detail || ev.data.reason || 'launch failed'}`) };
  const expected = names.size || Number(result?.launched) || 1;
  const ready = new Set(mine.filter(ev => ev.data?.action === 'ready').map(ev => ev.instance));
  if (r?.status === 'ready' || ready.size >= expected) return { state: 'ready', details: [] };
  return { state: 'pending', details: [] };
}

/** The newest event id in hcom's database (0 if unreadable): life events after it belong to this launch. */
export function lastEventId(dbPath, { DatabaseSync } = {}) {
  if (!DatabaseSync || !existsSync(dbPath)) return 0;
  let db = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    return Number(db.prepare('SELECT coalesce(max(id), 0) AS m FROM events').get()?.m) || 0;
  } catch {
    return 0;
  } finally {
    try { db?.close(); } catch {}
  }
}

/** Life events of hcom's database after `afterId`, oldest first, read-only. */
export function readLifeEvents(dbPath, afterId = 0, { DatabaseSync } = {}) {
  if (!DatabaseSync || !existsSync(dbPath)) return [];
  let db = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    return db.prepare("SELECT id, instance, data FROM events WHERE type = 'life' AND id > ? ORDER BY id").all(afterId)
      .map(row => ({ id: Number(row.id), instance: row.instance, data: (() => { try { return JSON.parse(row.data); } catch { return {}; } })() }));
  } catch {
    return [];
  } finally {
    try { db?.close(); } catch {}
  }
}

/** Poll until the launch is ready, blocked or failed, or `timeoutMs` passes (state 'pending'). */
export function waitForLaunch({ result, readEvents, timeoutMs = 45000, pollMs = 500, now = Date.now, sleep }) {
  const end = now() + timeoutMs;
  for (;;) {
    const st = launchState({ result, events: readEvents() });
    if (st.state !== 'pending' || now() >= end) return st;
    sleep(pollMs);
  }
}

export const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

const harnessLabel = h => (h === 'codex' ? 'Codex' : 'Claude Code');

/** The message for a launch that did not come up. `stopped` lists birds Starling stopped. */
export function explainLaunch({ state, details = [], harness = 'claude', dir, names = [], spawnArgs = '', stopped = [], prelaunch = false, command = 'spawn' }) {
  const who = names.length ? names.map(n => `@${n}`).join(', ') : 'the new bird';
  const text = details.join('\n');
  if (state === 'blocked' && TRUST_PROMPT_RE.test(text)) {
    const lines = [
      prelaunch
        ? `Not launched: a new ${harnessLabel(harness)} bird would stop at the "trust this folder" question for`
        : `${who} (${harnessLabel(harness)}) stopped at the "trust this folder" question for`,
      `  ${dir}`,
      `${harnessLabel(harness)} asks once per folder (or its git repository) before it lets that folder's settings and hooks run; a headless bird cannot answer it.`,
      'Fix, either:',
    ];
    if (harness === 'claude') {
      lines.push(`  1. ./starling ${command}${spawnArgs ? ` ${spawnArgs}` : command === 'spawn' ? ' claude' : ''} --trust`);
      lines.push(`     records trust for ${dir} only (in ~/.claude.json), then launches. Pass it only for a folder you trust.`);
      lines.push(`  2. or run \`claude\` once in ${dir}, choose "Yes, I trust this folder", quit, and spawn again.`);
    } else {
      lines.push(`  run \`codex\` once in ${dir}, answer that you trust it, quit, and spawn again.`);
    }
    if (stopped.length) lines.push(`Starling stopped the waiting bird${stopped.length > 1 ? 's' : ''} (${stopped.map(n => `@${n}`).join(', ')}).`);
    return lines.join('\n');
  }
  if (state === 'blocked') {
    return [
      `${who} (${harnessLabel(harness)}) started but is waiting on its screen; hcom says:`,
      indent(text || 'launch blocked'),
      `Look at it with: ./runtime/hcom-env.sh hcom term ${names[0] || '<name>'}   (stop it: ./runtime/hcom-env.sh hcom kill ${names[0] || '<name>'})`,
    ].join('\n');
  }
  if (state === 'failed') {
    return [`${harnessLabel(harness)} bird did not start; hcom says:`, indent(text || 'launch failed'), 'Run ./starling doctor to check the harness, its login and hcom.'].join('\n');
  }
  if (state === 'pending') {
    return `${who} launched but is not ready yet (no ready event in time). Watch it: ./runtime/hcom-env.sh hcom term ${names[0] || '<name>'}`;
  }
  return '';
}

/** A failed hcom call (execFileSync error): hcom's own words, never just "Command failed: <argv>". */
export function describeHcomError(err) {
  const result = parseLaunchJson(err?.stdout);
  const stderr = String(err?.stderr || '').trim();
  if (err?.code === 'ETIMEDOUT' || err?.signal === 'SIGTERM') return { result, text: 'hcom did not answer in time (timed out).' };
  if (err?.code === 'ENOENT' || err?.code === 'EACCES') return { result, text: `cannot run hcom (${err.code}); run ./install.sh (or ./starling doctor).` };
  const fromJson = Array.isArray(result?.errors) ? result.errors.map(e => e?.error || '').filter(Boolean).join('\n') : '';
  const lines = stderr.split('\n').filter(l => l.trim() && !/^\s*at\s/.test(l));
  return { result, text: fromJson || lines.slice(-6).join('\n') || `hcom exited with status ${err?.status ?? '?'}` };
}

const indent = s => String(s).split('\n').map(l => `  ${l}`).join('\n');

/** The bird's hcom base name from a --name value ("council-cona" in swarm council -> "cona"). */
export function birdBaseName(name, swarmId = '') {
  let n = String(name || '').trim().replace(/^@/, '').toLowerCase();
  if (swarmId && n.startsWith(`${swarmId}-`)) n = n.slice(swarmId.length + 1);
  if (!/^[a-z][a-z0-9_]{0,23}$/.test(n)) {
    throw new Error(`--name "${name}" cannot be a bird name: use a lowercase letter, then letters, digits or _ (at most 24). The swarm tag is added for you (${swarmId || '<swarm>'}-<name>).`);
  }
  return n;
}

/**
 * --settings for a Starling Claude bird: its status line is bridge/claude-statusline.mjs, which records the
 * account's 5-hour and weekly limits for the board and then runs the user's own status line. Passed per
 * launch (hcom merges a caller's --settings into its own), so ~/.claude/settings.json is never edited.
 * No refreshInterval: the limits come from the last API response, so a timer would only rewrite old
 * numbers with a new time.
 */
export function claudeStatusLineSettings(root, nodePath = process.execPath, { platform = process.platform } = {}) {
  if (platform === 'win32') {
    const qWin = value => `"${String(value).replaceAll('\\', '/').replace(/"/g, '\\"')}"`;
    return JSON.stringify({ statusLine: { type: 'command', command: `${qWin(nodePath)} ${qWin(join(root, 'bridge', 'claude-statusline.mjs'))}` } });
  }
  const q = value => `'${String(value).replace(/'/g, `'\\''`)}'`;
  return JSON.stringify({ statusLine: { type: 'command', command: `${q(nodePath)} ${q(join(root, 'bridge', 'claude-statusline.mjs'))}` } });
}

/** hcom argv for the board's "add a Claude bird" (POST /api/scale): headless, with Starling's status line. */
export function scaleClaudeArgv({ root, dir, tagArgs = [], extra = [], nodePath = process.execPath }) {
  return [
    'hcom', '1', 'claude', '--headless', ...tagArgs, '--dir', dir, '--json',
    ...extra,
    '--allowedTools', claudeAllowedTools(nodePath),
    '--settings', claudeStatusLineSettings(root, nodePath),
  ];
}

/** Claude Code tools a headless bird may use without asking; node is whichever node runs Starling. */
export function claudeAllowedTools(nodePath = process.execPath) {
  const nodes = [...new Set(['node', nodePath].filter(Boolean))].map(n => `Bash(${n} *)`);
  return ['Read Edit Write Glob Grep Agent Task', ...nodes, 'Bash(starling *) Bash(python3 *) Bash(pytest *) Bash(cargo *) Bash(git *) Bash(hcom *)'].join(' ');
}

/**
 * --worktree: where the bird's branch and tree go. The tree belongs to the code checkout, never inside a
 * room: a room inside a repository -> that repository's main checkout; a room outside any repository
 * (rooms live outside the code by design) -> the Starling checkout. The bird runs in its tree and gets the
 * room as an extra directory.
 */
export function planWorktree({ swarmDir, codeRoot, gitTop = gitMainTop }) {
  const repo = gitTop(swarmDir) || gitTop(codeRoot);
  if (!repo) throw new Error(`--worktree needs a git checkout: neither ${swarmDir} nor ${codeRoot} is in a git repository.`);
  const room = realOrResolved(swarmDir);
  return { repo, room: room === repo ? null : room };
}

/**
 * What `up` prints before it opens an Antigravity conversation (R17). A peer nobody asked for is a new
 * conversation in the rider's own Antigravity app: `up` starts one by default once the bridge knows the app,
 * so a swarm's first `up` starts none and its second one does. The line says why, what it makes, how to start
 * without it and how to take it out again. `asked`: the rider passed --antigravity N.
 */
export function antigravityPeerNotice({ name, model = 'flash', asked = false, swarm = '' } = {}) {
  const what = `@${name}, a new conversation in your Antigravity app (model ${model})`;
  if (asked) return `Starting the Antigravity peer you asked for: ${what}.`;
  const stop = `./starling stop @${name}${swarm ? ` --swarm ${swarm}` : ''}`;
  return `Antigravity is open on this machine, so this swarm gets one Antigravity peer by default: ${what}.\n`
    + `  Start without it: add --antigravity 0. Take it out again: ${stop} (the conversation stays in the app).`;
}

/** `up` without --dir keeps a registered swarm's directory; only a new swarm defaults to the root. */
export function upDirectory({ explicitDir = '', swarmId = '', swarms = {}, root, slugify = s => s }) {
  if (explicitDir) return resolve(explicitDir);
  const id = swarmId ? slugify(swarmId) : '';
  const known = id && Object.hasOwn(swarms, id) ? swarms[id]?.directory : '';
  return known ? resolve(known) : root;
}
