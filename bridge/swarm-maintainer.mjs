/**
 * Persistent Swarm Maintainer (`@warden`) — cross-swarm self-improvement engine.
 *
 * Before completing a swarm goal (and on demand via `./starling maintainer` or the Cockpit UI),
 * `@warden` reads the full goal journal + token/latency/stall/Help-Board telemetry + its own
 * persistent cross-swarm memory (`MEMORY.md` + `ledger.jsonl`), compounds lessons across swarms,
 * proposes concrete Starling fixes, and optionally implements + independently verifies code fixes
 * onto an isolated Git branch (`bird/maintainer-<swarm>-<key>`) ready for merge or GitHub PR.
 *
 * NOTE: Keep zero top-level `../git/` imports so lightweight CLI/UI test fixtures that copy only
 * `['starling', 'adapter', 'bridge', 'ui']` can import this module cleanly.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MODULE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_CODEX_MODEL = 'gpt-5.4';
const MAX_OUTPUT_BYTES = 1024 * 1024;
const MAX_MEMORY_PROMPT_CHARS = 3600;
const MAX_LEDGER_ENTRIES = 200;
const MAX_PR_RECORDS = 200;
const PROTECTED_PATH_PREFIXES = [
  'docs/benchmark-',
  'bench/',
  'README.md',
  'docs/launch/',
  'docs/retrospectives/',
  'runtime/',
  '.env',
  '.worktrees/',
];

const POSIX_HOME_PATTERN = '(^|[^\\w.])\\/(?:Users|home)\\/(?!Shared(?:\\/|$|["\'\\s`,;)\\]}:.]))[A-Za-z0-9_-]+(?:\\.[A-Za-z0-9_-]+)*(?=$|\\/|["\'\\s`,;)\\]}:.])';
const WIN_HOME_PATTERN = '(^|[^\\w])[A-Za-z]:(?:\\\\\\\\|\\\\|\\/)[Uu][Ss][Ee][Rr][Ss](?:\\\\\\\\|\\\\|\\/)(?!Public(?:\\\\\\\\|\\\\|\\/|["\'\\s`,;)\\]}:.]|$)|Default(?:\\\\\\\\|\\\\|\\/|["\'\\s`,;)\\]}:.]|$))[A-Za-z0-9_-]+(?:\\.[A-Za-z0-9_-]+)*(?=$|\\\\\\\\|\\\\|\\/|["\'\\s`,;)\\]}:.])';
const SECRET_PATTERN = '(?:sk-(?:ant|proj)-[A-Za-z0-9_-]{20,}|github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----)';

const POSIX_HOME_RE = new RegExp(POSIX_HOME_PATTERN, 'g');
const WIN_HOME_RE = new RegExp(WIN_HOME_PATTERN, 'g');
const SECRET_RE = new RegExp(SECRET_PATTERN, 'g');
const SECRET_OR_HOME_RE = new RegExp(`(?:${POSIX_HOME_PATTERN}|${WIN_HOME_PATTERN}|${SECRET_PATTERN})`);

let atomicWriteSeq = 0;

function atomicWriteFileSync(filePath, content, options = undefined) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${++atomicWriteSeq}`;
  try {
    writeFileSync(tmpPath, content, options);
    renameSync(tmpPath, filePath);
  } catch (err) {
    try { unlinkSync(tmpPath); } catch {}
    throw err;
  }
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function scrubMaintainerText(text, { home = homedir() } = {}) {
  if (text === null || text === undefined) return '';
  let out = String(text);
  if (!out) return out;
  const hasSlash = out.includes('/') || out.includes('\\');
  if (hasSlash) {
    out = out.replace(POSIX_HOME_RE, '$1~');
    out = out.replace(WIN_HOME_RE, '$1~');
    if (typeof home === 'string' && home.trim()) {
      const normHome = home.trim().replace(/\\/g, '/').replace(/\/+$/, '');
      const sysTmp = resolve(tmpdir()).replace(/\\/g, '/').replace(/\/+$/, '');
      const isTmp = normHome === sysTmp || normHome.startsWith('/tmp') || normHome.startsWith('/var/folders');
      if (normHome.length > 1 && !isTmp && out.includes(normHome.split('/').at(-1))) {
        const variants = [...new Set([normHome, normHome.replace(/\//g, '\\'), normHome.replace(/\//g, '\\\\')])];
        for (const v of variants) {
          const re = new RegExp(`(^|[^\\w.])${escapeRegExp(v)}(?=$|\\\\|\\/|["'\\s\`,;)\\]}:.])`, 'g');
          out = out.replace(re, '$1~');
        }
      }
    }
  }
  if (out.length >= 20 && /(?:sk-|github_pat_|gh[pousr]_|AKIA|PRIVATE KEY)/.test(out)) {
    out = out.replace(SECRET_RE, '[REDACTED]');
  }
  return out;
}

function scrubMaintainerValue(value, opts, seen = new WeakSet()) {
  if (typeof value === 'string') return scrubMaintainerText(value, opts);
  if (Array.isArray(value)) return value.map(v => scrubMaintainerValue(v, opts, seen));
  if (value && typeof value === 'object') {
    if (seen.has(value)) return null;
    seen.add(value);
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = scrubMaintainerValue(v, opts, seen);
    }
    return out;
  }
  return value;
}

function safeReadJsonObject(filePath) {
  if (!filePath || !existsSync(filePath)) return { ok: false, data: null };
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, data: null };
    }
    return { ok: true, data: parsed };
  } catch {
    return { ok: false, data: null };
  }
}

function resolveMaintainerOpts(optsOrDir) {
  if (typeof optsOrDir === 'string') return { maintainerDir: optsOrDir };
  return optsOrDir && typeof optsOrDir === 'object' ? optsOrDir : {};
}

const SESSION_ENV = new Set([
  'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION', 'CLAUDE_CODE_SSE_PORT',
  'CODEX_CI', 'CODEX_MANAGED_BY_NPM', 'CODEX_SANDBOX', 'CODEX_SANDBOX_NETWORK_DISABLED', 'CODEX_THREAD_ID',
  'GEMINI_CLI', 'HCOM_AGENT_NAME', 'HCOM_INSTANCE_NAME', 'HCOM_LAUNCHED', 'HCOM_PROCESS_ID', 'STARLING_AGENT',
  'NODE_TEST_CONTEXT',
]);

export function cleanMaintainerEnv(baseEnv = process.env) {
  const env = {};
  for (const [key, value] of Object.entries(baseEnv || {})) {
    if (value !== undefined && !SESSION_ENV.has(key) && !key.startsWith('HCOM_')) env[key] = value;
  }
  if (env.PATH) {
    const nodeBinDir = dirname(process.execPath);
    const parts = String(env.PATH).split(':').filter(Boolean);
    const shimIdx = parts.findIndex(p => /\/(?:\.nodenv|\.asdf|\.volta)\/shims\/?$/.test(p));
    if (shimIdx >= 0 && !parts.slice(0, shimIdx).includes(nodeBinDir)) {
      const filtered = parts.filter((p, idx) => idx < shimIdx || p !== nodeBinDir);
      filtered.splice(shimIdx, 0, nodeBinDir);
      env.PATH = filtered.join(':');
    }
  }
  return env;
}

/**
 * Resolves where `@warden` stores its persistent cross-swarm memory.
 * - Production repo (`runtimeDir === <MODULE_ROOT>/runtime`): `~/.starling/maintainer` so memory
 *   persists across swarms, worktrees, and `./starling reset`.
 * - Isolated temp test fixtures (`runtimeDir` elsewhere): `<runtimeDir>/maintainer` so tests stay
 *   hermetic and never pollute the operator's `~/.starling/maintainer`.
 */
function isTemporaryRoot(p) {
  const norm = String(p || '').replace(/\\/g, '/');
  if (/(?:^|\/)(?:tmp|var\/folders)\//i.test(norm)) return true;
  const sysTmp = resolve(tmpdir()).replace(/\\/g, '/');
  return Boolean(sysTmp) && norm.startsWith(sysTmp);
}

export function resolveMaintainerDir({ root = MODULE_ROOT, runtimeDir, maintainerDir } = {}) {
  if (maintainerDir) return resolve(maintainerDir);
  if (process.env.STARLING_MAINTAINER_DIR) return resolve(process.env.STARLING_MAINTAINER_DIR);
  const resolvedRoot = resolve(root);
  const resolvedRuntime = runtimeDir ? resolve(runtimeDir) : join(resolvedRoot, 'runtime');
  if (!isTemporaryRoot(resolvedRoot) && resolvedRoot === MODULE_ROOT && resolvedRuntime === join(MODULE_ROOT, 'runtime')) {
    return join(homedir(), '.starling', 'maintainer');
  }
  return join(resolvedRuntime, 'maintainer');
}

function parseEpochMs(ts) {
  if (typeof ts === 'number' && Number.isFinite(ts)) return ts > 1e12 ? ts : ts * 1000;
  if (!ts) return null;
  const raw = String(ts).trim();
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(raw) ? raw.replace(' ', 'T') + 'Z' : raw;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

/**
 * Extracts quantitative latency, token, utilization, and error signals from the goal journal + snapshot
 * so `@warden` can propose concrete autoresearch optimizations backed by hard numbers.
 */
export function extractMaintainerTelemetry({ records = [], snap = null } = {}) {
  const safeRecords = Array.isArray(records) ? records : [];
  let messages = 0;
  let statuses = 0;
  let lifecycleEvents = 0;
  let errorMentions = 0;
  let quotaMentions = 0;
  let stallMentions = 0;
  const firstRequestByThread = new Map();
  const threadReplyLatenciesMs = [];
  const byActorMessages = new Map();

  for (const r of safeRecords) {
    const type = r?.type || '';
    const tsMs = parseEpochMs(r?.ts || r?.timestamp);
    const d = r?.data || {};
    if (type === 'message') {
      messages++;
      const from = String(d.from || r.instance || 'unknown');
      byActorMessages.set(from, (byActorMessages.get(from) || 0) + 1);
      const thread = String(d.thread || '').trim();
      const intent = String(d.intent || '').toLowerCase();
      const text = String(d.text || '');
      if (/\b(error|exception|failed|timeout|enoent|eaddrinuse|crash)\b/i.test(text)) errorMentions++;
      if (/\b(usage limit|insufficient_quota|out of credits|quota|rate.?limit)\b/i.test(text)) quotaMentions++;
      if (/\b(stalled|idle|unacknowledged|no acknowledgement|blocked)\b/i.test(text)) stallMentions++;
      if (thread && tsMs !== null) {
        if (intent === 'request' && !firstRequestByThread.has(thread)) {
          firstRequestByThread.set(thread, { from, tsMs });
        } else if (firstRequestByThread.has(thread)) {
          const req = firstRequestByThread.get(thread);
          if (req && req.from !== from && tsMs >= req.tsMs) {
            threadReplyLatenciesMs.push(tsMs - req.tsMs);
            firstRequestByThread.delete(thread);
          }
        }
      }
    } else if (type === 'status') {
      statuses++;
    } else if (type === 'life') {
      lifecycleEvents++;
    }
  }

  // Token usage breakdown from snapshot agents if available
  const agents = Array.isArray(snap?.stage?.agents)
    ? snap.stage.agents
    : (Array.isArray(snap?.agents) ? snap.agents : []);
  let inputTokens = 0;
  let outputTokens = 0;
  let cachedTokens = 0;
  let totalTokens = 0;
  let topTokenBird = null;
  let topTokenCount = 0;
  for (const a of agents) {
    const tok = a?.tokens;
    if (!tok || typeof tok !== 'object') continue;
    const inp = Number(tok.input || tok.inputTokens || 0) || 0;
    const out = Number(tok.output || tok.outputTokens || 0) || 0;
    const cached = Number(tok.cached || tok.cacheRead || tok.cachedInputTokens || 0) || 0;
    const tot = Number(tok.total || (inp + out)) || 0;
    inputTokens += inp;
    outputTokens += out;
    cachedTokens += cached;
    totalTokens += tot;
    if (tot > topTokenCount) {
      topTokenCount = tot;
      topTokenBird = a.name || a.handle || a.id || null;
    }
  }
  const cacheHitPct = inputTokens > 0 ? Math.round((cachedTokens / inputTokens) * 1000) / 10 : null;

  const board = Array.isArray(snap?.stage?.board) ? snap.stage.board : (Array.isArray(snap?.board) ? snap.board : []);
  const doneCards = board.filter(c => c?.column === 'done').length;
  const tokensPerDoneCard = doneCards > 0 && totalTokens > 0 ? Math.round(totalTokens / doneCards) : null;

  const helpMetrics = snap?.stage?.work?.helpMetrics || snap?.stage?.helpMetrics || null;
  const stalls = Array.isArray(snap?.stage?.stalls) ? snap.stage.stalls : [];
  const ams = snap?.stage?.ams || snap?.ams || null;

  const autoresearchOpportunities = [];
  const medReplyMs = median(threadReplyLatenciesMs);
  const p95ReplyMs = percentile(threadReplyLatenciesMs, 95);
  if (p95ReplyMs !== null && p95ReplyMs > 120_000) {
    autoresearchOpportunities.push(`Thread request->reply p95 latency is ${Math.round(p95ReplyMs / 1000)}s (median ${Math.round((medReplyMs || 0) / 1000)}s) — investigate wakeups, judge queue wait, or auto-claim thresholds.`);
  }
  if (cacheHitPct !== null && inputTokens > 50_000 && cacheHitPct < 55) {
    autoresearchOpportunities.push(`Prompt cache hit rate is only ${cacheHitPct}% across ${inputTokens.toLocaleString()} input tokens — stabilize prefix ordering or compact journal/room context.`);
  }
  if (statuses > messages * 8 && statuses > 100) {
    autoresearchOpportunities.push(`High status-to-message ratio (${statuses} status events vs ${messages} messages) — audit status chatter or redundant polling.`);
  }
  if (stalls.length > 0) {
    autoresearchOpportunities.push(`${stalls.length} active stall signal(s) observed (${stalls.slice(0, 3).map(s => s.kind || s.handle).join(', ')}) — inspect handoff/idle recovery.`);
  }
  if ((ams?.redelegations?.length || 0) > 0 || (ams?.ideaBasinCards?.length || 0) > 0) {
    autoresearchOpportunities.push(`AMS recorded ${ams?.redelegations?.length || 0} redelegation(s) and ${ams?.ideaBasinCards?.length || 0} idea-basin loop(s) — check task scoping and acceptance check clarity.`);
  }

  return {
    eventsTotal: safeRecords.length,
    messages,
    statuses,
    lifecycleEvents,
    errorMentions,
    quotaMentions,
    stallMentions,
    medianThreadReplyMs: medReplyMs,
    p95ThreadReplyMs: p95ReplyMs,
    tokens: {
      total: totalTokens,
      input: inputTokens,
      output: outputTokens,
      cached: cachedTokens,
      cacheHitPct,
      topBird: topTokenBird,
      topBirdTokens: topTokenCount,
      tokensPerDoneCard,
    },
    helpBoard: helpMetrics
      ? {
          openHelp: helpMetrics.openHelp ?? helpMetrics.openCount ?? 0,
          claimedHelp: helpMetrics.claimedHelp ?? 0,
          resolvedHelp: helpMetrics.resolvedHelp ?? 0,
          openRider: helpMetrics.openRider ?? 0,
          whistleblows: helpMetrics.whistleblows ?? helpMetrics.whistleblowCount ?? 0,
          medianClaimMs: helpMetrics.medianClaimMs ?? null,
          medianResolveMs: helpMetrics.medianResolveMs ?? null,
        }
      : null,
    stallsObserved: stalls.length,
    redelegations: ams?.redelegations?.length ?? 0,
    ideaBasinCount: ams?.ideaBasinCards?.length ?? 0,
    autoresearchOpportunities,
  };
}

/**
 * Extracts proposal headings and referenced Starling repo file paths from a Markdown retrospective.
 */
export function parseProposalMetadata(markdown = '') {
  const text = String(markdown || '');
  const headings = [];
  for (const line of text.split('\n')) {
    const m = /^#{2,3}\s+(?:\d+\.\s*)?(.+?)\s*$/.exec(line);
    if (!m) continue;
    const h = m[1].trim();
    if (/^(what the journal establishes|proposed changes|verification|summary|acceptance check)$/i.test(h)) continue;
    headings.push(h.slice(0, 140));
    if (headings.length >= 8) break;
  }

  const targetSet = new Set();
  const pathRe = /\b((?:bridge|adapter|ui|git|validation)\/[a-zA-Z0-9_./-]+\.(?:mjs|js|css|html|md)|starling)(?::\d+)?\b/g;
  let match;
  while ((match = pathRe.exec(text)) !== null) {
    const p = match[1];
    if (!p.includes('..')) targetSet.add(p);
    if (targetSet.size >= 16) break;
  }

  let eventsReviewed = null;
  const evMatch = /Reviewed\s+(\d+)\s+events/i.exec(text);
  if (evMatch) eventsReviewed = Number(evMatch[1]);

  let journalSha256 = null;
  const shaMatch = /Journal SHA-256\s+`([0-9a-f]{64})`/i.exec(text);
  if (shaMatch) journalSha256 = shaMatch[1];

  return { headings, targetFiles: [...targetSet], eventsReviewed, journalSha256 };
}

function normalizeStringArray(val, scrubOpts) {
  if (!Array.isArray(val)) return [];
  return val
    .filter(x => typeof x === 'string' && x.trim())
    .map(x => scrubMaintainerText(x.trim(), scrubOpts));
}

function normalizeMaintainerEntry(raw, scrubOpts) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const scrubbed = scrubMaintainerValue(raw, scrubOpts);
  const ts = typeof scrubbed.ts === 'string' && scrubbed.ts.trim() ? scrubbed.ts.trim() : new Date().toISOString();
  const firstSeenAt = typeof scrubbed.firstSeenAt === 'string' && scrubbed.firstSeenAt.trim() ? scrubbed.firstSeenAt.trim() : ts;
  const lastSeenAt = typeof scrubbed.lastSeenAt === 'string' && scrubbed.lastSeenAt.trim() ? scrubbed.lastSeenAt.trim() : ts;
  const rawCount = typeof scrubbed.count === 'number' ? scrubbed.count : NaN;
  const count = Number.isInteger(rawCount) && rawCount > 0 ? rawCount : 1;
  const mode = typeof scrubbed.mode === 'string' && scrubbed.mode.trim() ? scrubbed.mode.trim() : 'audit';
  const verified = Boolean(scrubbed.verified);
  const swarmId = typeof scrubbed.swarmId === 'string' && scrubbed.swarmId.trim() ? scrubbed.swarmId.trim() : 'unknown';
  const rawSwarmIds = normalizeStringArray(scrubbed.swarmIds, scrubOpts);
  const swarmIds = [...new Set([swarmId, ...rawSwarmIds].filter(s => s && s !== 'unknown'))];
  const headings = normalizeStringArray(scrubbed.headings, scrubOpts);
  const targetFiles = normalizeStringArray(scrubbed.targetFiles, scrubOpts);
  const rawEventsReviewed = typeof scrubbed.eventsReviewed === 'number' ? scrubbed.eventsReviewed : NaN;
  const eventsReviewed = Number.isFinite(rawEventsReviewed) && rawEventsReviewed >= 0 ? rawEventsReviewed : 0;
  const telemetry = scrubbed.telemetry && typeof scrubbed.telemetry === 'object' && !Array.isArray(scrubbed.telemetry)
    ? {
        ...scrubbed.telemetry,
        ...(scrubbed.telemetry.autoresearchOpportunities !== undefined
          ? { autoresearchOpportunities: normalizeStringArray(scrubbed.telemetry.autoresearchOpportunities, scrubOpts) }
          : {}),
      }
    : null;
  const verificationChecks = Array.isArray(scrubbed.verificationChecks)
    ? scrubbed.verificationChecks.filter(c => c && typeof c === 'object' && !Array.isArray(c))
    : undefined;

  return {
    ...scrubbed,
    ts,
    firstSeenAt,
    lastSeenAt,
    count,
    mode,
    verified,
    swarmId,
    ...(swarmIds.length ? { swarmIds } : {}),
    eventsReviewed,
    headings,
    targetFiles,
    telemetry,
    ...(verificationChecks !== undefined ? { verificationChecks } : {}),
  };
}

function computeEntryDedupeKey(entry) {
  const mode = entry.mode || 'audit';
  const verified = entry.verified ? '1' : '0';
  if (typeof entry.signature === 'string' && entry.signature.trim()) {
    return `sig:${mode}:${verified}:${entry.signature.trim()}`;
  }
  const headings = (entry.headings || []).map(h => h.trim().toLowerCase()).filter(Boolean).join('|');
  const targets = [...new Set((entry.targetFiles || []).map(f => f.trim()).filter(Boolean))].sort().join(',');
  const note = typeof entry.note === 'string' ? entry.note.trim().toLowerCase() : '';
  const branch = typeof entry.branch === 'string' ? entry.branch.trim() : '';
  const proposalPath = typeof entry.proposalPath === 'string' ? entry.proposalPath.trim() : '';
  const swarm = entry.swarmId || 'unknown';
  const hasContent = Boolean(headings || targets || note || branch || proposalPath);
  const journal = !hasContent && typeof entry.journalSha256 === 'string' ? entry.journalSha256 : '';
  return JSON.stringify([mode, verified, swarm, branch, proposalPath, headings, targets, note, journal]);
}

function mergeLedgerEntries(existing = [], incoming = [], maxEntries = MAX_LEDGER_ENTRIES, scrubOpts = undefined, { existingNormalized = false } = {}) {
  const ordered = [];
  const byKey = new Map();
  const reindex = () => {
    byKey.clear();
    ordered.forEach((item, idx) => byKey.set(computeEntryDedupeKey(item), idx));
  };

  const ingest = (raw, alreadyNormalized) => {
    const entry = alreadyNormalized ? raw : normalizeMaintainerEntry(raw, scrubOpts);
    if (!entry) return;
    const key = computeEntryDedupeKey(entry);
    const prevIdx = byKey.get(key);
    if (prevIdx === undefined) {
      byKey.set(key, ordered.length);
      ordered.push(entry);
      return;
    }
    const prev = ordered[prevIdx];
    const prevLastMs = parseEpochMs(prev.lastSeenAt || prev.ts) ?? 0;
    const nextLastMs = parseEpochMs(entry.lastSeenAt || entry.ts) ?? 0;
    const prevFirstMs = parseEpochMs(prev.firstSeenAt || prev.ts);
    const nextFirstMs = parseEpochMs(entry.firstSeenAt || entry.ts);
    const firstSeenAt = (prevFirstMs !== null && (nextFirstMs === null || prevFirstMs <= nextFirstMs))
      ? prev.firstSeenAt
      : entry.firstSeenAt;
    const lastSeenAt = nextLastMs >= prevLastMs ? entry.lastSeenAt : prev.lastSeenAt;
    const mergedSwarmIds = [...new Set([...(prev.swarmIds || []), ...(entry.swarmIds || [])])];
    const latestBase = nextLastMs >= prevLastMs ? entry : prev;
    const merged = {
      ...latestBase,
      ts: lastSeenAt,
      firstSeenAt,
      lastSeenAt,
      count: (prev.count || 1) + (entry.count || 1),
      ...(mergedSwarmIds.length ? { swarmIds: mergedSwarmIds } : {}),
      headings: latestBase.headings?.length ? latestBase.headings : (prev.headings || []),
      targetFiles: [...new Set([...(prev.targetFiles || []), ...(entry.targetFiles || [])])],
    };
    ordered.splice(prevIdx, 1);
    ordered.push(merged);
    reindex();
  };

  for (const e of Array.isArray(existing) ? existing : []) ingest(e, existingNormalized);
  for (const e of Array.isArray(incoming) ? incoming : []) ingest(e, false);
  if (ordered.length <= maxEntries) return ordered;
  return ordered.slice(-maxEntries);
}

export function readMaintainerLedger(maintainerDir) {
  if (!maintainerDir) return [];
  const ledgerFile = join(maintainerDir, 'ledger.jsonl');
  if (!existsSync(ledgerFile)) return [];
  let rawText = '';
  try {
    rawText = readFileSync(ledgerFile, 'utf8');
  } catch {
    return [];
  }
  const rawEntries = [];
  for (const line of rawText.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) rawEntries.push(parsed);
    } catch {
      // Ignore malformed trailing line
    }
  }
  return mergeLedgerEntries(rawEntries, [], MAX_LEDGER_ENTRIES);
}

/**
 * Seeds `@warden`'s persistent ledger from committed `docs/retrospectives/*.md` files when the
 * ledger is empty, so existing historical retrospectives immediately inform future swarms.
 */
export function bootstrapMaintainerFromRepo({ root = MODULE_ROOT, maintainerDir } = {}) {
  const dir = maintainerDir || resolveMaintainerDir({ root });
  const ledgerFile = join(dir, 'ledger.jsonl');
  if (existsSync(ledgerFile)) {
    try {
      if (statSync(ledgerFile).size > 0) return false;
    } catch {
      return false;
    }
  }
  const retroDocsDir = join(resolve(root), 'docs', 'retrospectives');
  if (!existsSync(retroDocsDir)) return false;
  let files = [];
  try {
    files = readdirSync(retroDocsDir).filter(f => f.endsWith('.md')).sort();
  } catch {
    return false;
  }
  if (!files.length) return false;

  const seededEntries = [];
  for (const file of files) {
    try {
      const fullPath = join(retroDocsDir, file);
      const md = readFileSync(fullPath, 'utf8');
      const meta = parseProposalMetadata(md);
      const stem = file.replace(/\.md$/, '');
      const swarmMatch = /^(?:maintainer-)?([a-z0-9-]+)-[0-9a-f]{12}$/i.exec(stem);
      const swarmId = swarmMatch ? swarmMatch[1] : stem.split('-')[0] || 'unknown';
      const startedMatch = /started\s+([0-9T:.-]+Z)/i.exec(md);
      seededEntries.push({
        ts: startedMatch ? startedMatch[1] : new Date().toISOString(),
        mode: file.startsWith('maintainer-') ? 'fix' : 'audit',
        seededFromRepo: true,
        swarmId,
        goalHeadline: `Historical retrospective (${swarmId})`,
        goalStartedAt: startedMatch ? startedMatch[1] : null,
        eventsReviewed: meta.eventsReviewed || 0,
        journalSha256: meta.journalSha256,
        reviewer: 'historical',
        branch: `bird/retro-${stem}`,
        commit: null,
        proposalPath: `docs/retrospectives/${file}`,
        verified: file.startsWith('maintainer-'),
        headings: meta.headings,
        targetFiles: meta.targetFiles,
        telemetry: null,
      });
    } catch {}
  }
  const merged = mergeLedgerEntries([], seededEntries, MAX_LEDGER_ENTRIES);
  if (!merged.length) return false;
  atomicWriteFileSync(ledgerFile, merged.map(e => JSON.stringify(e)).join('\n') + '\n');
  rebuildMaintainerMemory(dir);
  return true;
}

function summarizeLedgerStats(entries = []) {
  const fileCounts = new Map();
  const swarmSet = new Set();
  let fixesCommitted = 0;
  const replyMedians = [];
  const cacheRates = [];

  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e || typeof e !== 'object') continue;
    if (typeof e.swarmId === 'string' && e.swarmId && e.swarmId !== 'unknown') swarmSet.add(e.swarmId);
    if (Array.isArray(e.swarmIds)) {
      for (const s of e.swarmIds) {
        if (typeof s === 'string' && s && s !== 'unknown') swarmSet.add(s);
      }
    }
    if (e.mode === 'fix' && e.verified) fixesCommitted++;
    const weight = Number.isInteger(e.count) && e.count > 0 ? e.count : 1;
    const uniqueTargets = new Set(Array.isArray(e.targetFiles) ? e.targetFiles.filter(f => typeof f === 'string' && f) : []);
    for (const f of uniqueTargets) {
      fileCounts.set(f, (fileCounts.get(f) || 0) + weight);
    }
    if (Number.isFinite(e.telemetry?.medianThreadReplyMs)) replyMedians.push(e.telemetry.medianThreadReplyMs);
    if (Number.isFinite(e.telemetry?.tokens?.cacheHitPct)) cacheRates.push(e.telemetry.tokens.cacheHitPct);
  }

  const hotspots = [...fileCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 10)
    .map(([file, count]) => ({ file, count }));

  return {
    entriesCount: entries.length,
    swarmsAudited: swarmSet.size,
    fixesCommitted,
    medianReplyMsBaseline: median(replyMedians),
    medianCacheHitPctBaseline: median(cacheRates),
    hotspots,
  };
}

function normalizePersona(rawPersona, entries = []) {
  const stats = summarizeLedgerStats(entries);
  const src = rawPersona && typeof rawPersona === 'object' && !Array.isArray(rawPersona)
    ? scrubMaintainerValue(rawPersona)
    : null;
  const pickNonNegInt = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : fallback);
  const pickFiniteOrNull = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
  const hotspots = Array.isArray(src?.hotspots)
    ? src.hotspots
        .filter(h => h && typeof h === 'object' && !Array.isArray(h) && typeof h.file === 'string' && h.file.trim())
        .map(h => ({
          file: scrubMaintainerText(h.file.trim()),
          count: typeof h.count === 'number' && Number.isFinite(h.count) && h.count > 0 ? Math.floor(h.count) : 1,
        }))
        .slice(0, 10)
    : stats.hotspots;

  return {
    ...(src || {}),
    handle: typeof src?.handle === 'string' && src.handle.trim() ? src.handle.trim() : 'warden',
    title: typeof src?.title === 'string' && src.title.trim() ? src.title.trim() : 'Starling Swarm Maintainer',
    updatedAt: typeof src?.updatedAt === 'string' && src.updatedAt.trim() ? src.updatedAt.trim() : null,
    entriesCount: pickNonNegInt(src?.entriesCount, stats.entriesCount),
    swarmsAudited: pickNonNegInt(src?.swarmsAudited, stats.swarmsAudited),
    fixesCommitted: pickNonNegInt(src?.fixesCommitted, stats.fixesCommitted),
    medianReplyMsBaseline: pickFiniteOrNull(src?.medianReplyMsBaseline, stats.medianReplyMsBaseline),
    medianCacheHitPctBaseline: pickFiniteOrNull(src?.medianCacheHitPctBaseline, stats.medianCacheHitPctBaseline),
    hotspots,
  };
}

function writeMaintainerMemoryFiles(maintainerDir, entries) {
  mkdirSync(maintainerDir, { recursive: true });
  const stats = summarizeLedgerStats(entries);
  const { hotspots, swarmsAudited, fixesCommitted } = stats;

  const persona = {
    handle: 'warden',
    title: 'Starling Swarm Maintainer',
    updatedAt: new Date().toISOString(),
    ...stats,
  };
  atomicWriteFileSync(join(maintainerDir, 'persona.json'), JSON.stringify(persona, null, 2) + '\n');

  const recent = entries.slice(-8).reverse();
  const mdLines = [
    '# @warden — Persistent Starling Swarm Maintainer Memory',
    '',
    `- **Persona:** \`@warden\` (Cross-Swarm Systems Maintainer & Autoresearcher)`,
    `- **Swarms learned from:** ${swarmsAudited} (${entries.length} total run${entries.length === 1 ? '' : 's'}, ${fixesCommitted} verified code fix branch${fixesCommitted === 1 ? '' : 'es'})`,
    ...(persona.medianReplyMsBaseline !== null
      ? [`- **Cross-swarm thread reply median:** ${persona.medianReplyMsBaseline} ms`]
      : []),
    ...(persona.medianCacheHitPctBaseline !== null
      ? [`- **Cross-swarm prompt cache hit median:** ${persona.medianCacheHitPctBaseline}%`]
      : []),
    '',
    '## Recurring Codebase Hotspots Across Swarms',
    ...(hotspots.length
      ? hotspots.map(h => `- \`${h.file}\` — cited in **${h.count}** swarm review${h.count === 1 ? '' : 's'}${h.count >= 2 ? ' (recurring hotspot: prioritize root-cause fix + regression test)' : ''}`)
      : ['- No recurring hotspots recorded yet.']),
    '',
    '## Recent Autonomous Maintainer Runs',
    ...(recent.length
      ? recent.flatMap(e => {
          const badge = e.mode === 'fix'
            ? (e.verified ? 'PR OFFERED' : 'NO CODE CHANGE')
            : 'LEARNED';
          const countTag = (e.count || 1) > 1 ? ` · ${e.count}x` : '';
          const head = `- **[${badge}] \`${e.swarmId}\`** (${String(e.ts || '').slice(0, 19)}Z · ${e.eventsReviewed ?? 0} events${countTag}${e.branch && e.mode === 'fix' ? ` · PR branch \`${e.branch}\`` : ''}${e.commit && e.mode === 'fix' ? ` @ \`${String(e.commit).slice(0, 7)}\`` : ''})`;
          const sub = [];
          if (e.headings?.length) sub.push(`  - Findings: ${e.headings.slice(0, 4).join(' · ')}`);
          if (e.targetFiles?.length) sub.push(`  - Touched/cited: ${e.targetFiles.slice(0, 6).map(f => `\`${f}\``).join(', ')}`);
          if (Array.isArray(e.telemetry?.autoresearchOpportunities) && e.telemetry.autoresearchOpportunities.length) {
            sub.push(`  - Telemetry signal: ${e.telemetry.autoresearchOpportunities[0]}`);
          }
          return [head, ...sub];
        })
      : ['- No prior audits recorded yet.']),
    '',
  ];
  atomicWriteFileSync(join(maintainerDir, 'MEMORY.md'), scrubMaintainerText(mdLines.join('\n')));
  cachedStatusAt = 0;
  return persona;
}

/**
 * Synthesizes `MEMORY.md` and `persona.json` from the structured `ledger.jsonl` history.
 */
export function rebuildMaintainerMemory(maintainerDir) {
  return writeMaintainerMemoryFiles(maintainerDir, readMaintainerLedger(maintainerDir));
}

/**
 * Safely reads `@warden`'s persistent memory (`persona.json`, `ledger.jsonl`, `MEMORY.md`),
 * recovering cleanly from corrupt/truncated JSON or non-array fields while preserving healthy data.
 */
export function readMaintainerMemory(optsOrDir = {}) {
  const opts = resolveMaintainerOpts(optsOrDir);
  const dir = resolveMaintainerDir(opts);
  const entries = readMaintainerLedger(dir);
  const personaFile = join(dir, 'persona.json');
  const memoryFile = join(dir, 'MEMORY.md');
  const rawPersona = safeReadJsonObject(personaFile);
  const persona = normalizePersona(rawPersona.data, entries);
  let memoryMarkdown = '';
  if (existsSync(memoryFile)) {
    try { memoryMarkdown = scrubMaintainerText(readFileSync(memoryFile, 'utf8')); } catch { memoryMarkdown = ''; }
  }
  return {
    handle: persona.handle,
    title: persona.title,
    maintainerDir: dir,
    entries,
    lessons: entries,
    persona,
    hotspots: persona.hotspots,
    swarmsAudited: persona.swarmsAudited,
    entriesCount: entries.length,
    fixesCommitted: persona.fixesCommitted,
    medianReplyMsBaseline: persona.medianReplyMsBaseline,
    medianCacheHitPctBaseline: persona.medianCacheHitPctBaseline,
    memoryPath: existsSync(memoryFile) ? memoryFile : null,
    memoryMarkdown,
  };
}

/**
 * Appends a completed retrospective or maintainer fix run to `ledger.jsonl` and refreshes `MEMORY.md`.
 */
export function recordMaintainerRun({
  root = MODULE_ROOT,
  runtimeDir,
  maintainerDir,
  entry,
}) {
  const dir = resolveMaintainerDir({ root, runtimeDir, maintainerDir });
  bootstrapMaintainerFromRepo({ root, maintainerDir: dir });
  mkdirSync(dir, { recursive: true });
  const existing = readMaintainerLedger(dir);
  const incoming = {
    ts: new Date().toISOString(),
    ...entry,
  };
  const merged = mergeLedgerEntries(existing, [incoming], MAX_LEDGER_ENTRIES, undefined, { existingNormalized: true });
  atomicWriteFileSync(join(dir, 'ledger.jsonl'), merged.map(e => JSON.stringify(e)).join('\n') + '\n');
  const persona = writeMaintainerMemoryFiles(dir, merged);
  const normalizedIncoming = normalizeMaintainerEntry(incoming);
  const incomingKey = normalizedIncoming ? computeEntryDedupeKey(normalizedIncoming) : null;
  const record = (incomingKey && merged.findLast(e => computeEntryDedupeKey(e) === incomingKey)) || merged.at(-1) || normalizedIncoming;
  return { maintainerDir: dir, record, persona };
}

/**
 * Builds the compact persistent-memory + live-telemetry context injected into `@warden`'s prompt.
 */
export function buildMaintainerPromptContext({
  root = MODULE_ROOT,
  runtimeDir,
  maintainerDir,
  telemetry = null,
  telemetryPath = null,
} = {}) {
  const dir = resolveMaintainerDir({ root, runtimeDir, maintainerDir });
  bootstrapMaintainerFromRepo({ root, maintainerDir: dir });
  const memoryFile = join(dir, 'MEMORY.md');
  let priorMemory = '';
  if (existsSync(memoryFile)) {
    try { priorMemory = scrubMaintainerText(readFileSync(memoryFile, 'utf8')).trim().slice(0, MAX_MEMORY_PROMPT_CHARS); } catch { priorMemory = ''; }
  }

  const parts = [
    'You act as `@warden`, Starling\'s persistent cross-swarm Swarm Maintainer.',
    'Focus on three compounding self-improvement axes for Starling itself: (1) broken behaviors & state/lifecycle bugs, (2) communication/judge/wakeup latency (autoresearch style, citing measured ms), and (3) token efficiency & agent utilization (cache hit ratio, idle listening gaps, redundant status/message churn).',
  ];

  if (telemetry) {
    const tok = telemetry.tokens || {};
    const metricBits = [
      `events=${telemetry.eventsTotal} (messages=${telemetry.messages}, status=${telemetry.statuses}, life=${telemetry.lifecycleEvents})`,
      `errors=${telemetry.errorMentions}, quotaHits=${telemetry.quotaMentions}, stallSignals=${telemetry.stallMentions}`,
      ...(telemetry.medianThreadReplyMs !== null
        ? [`threadReplyMedian=${telemetry.medianThreadReplyMs}ms (p95=${telemetry.p95ThreadReplyMs}ms)`]
        : []),
      ...(tok.total > 0
        ? [`tokens=${tok.total} (in=${tok.input}, out=${tok.output}, cached=${tok.cached}${tok.cacheHitPct !== null ? `, cacheHit=${tok.cacheHitPct}%` : ''}${tok.tokensPerDoneCard ? `, perDoneCard=${tok.tokensPerDoneCard}` : ''})`]
        : []),
      ...(telemetry.helpBoard
        ? [`helpBoard(open=${telemetry.helpBoard.openHelp}, resolved=${telemetry.helpBoard.resolvedHelp}, medianClaimMs=${telemetry.helpBoard.medianClaimMs ?? 'n/a'}, whistleblow=${telemetry.helpBoard.whistleblows})`]
        : []),
    ];
    parts.push(`Measured telemetry for this swarm${telemetryPath ? ` (full JSON at ${telemetryPath})` : ''}: ${metricBits.join('; ')}.`);
    if (Array.isArray(telemetry.autoresearchOpportunities) && telemetry.autoresearchOpportunities.length) {
      parts.push(`Flagged autoresearch signals:\n${telemetry.autoresearchOpportunities.map(o => `- ${scrubMaintainerText(o)}`).join('\n')}`);
    }
  }

  if (priorMemory) {
    parts.push(
      'Prior cross-swarm memory from earlier Starling runs (check whether recurring hotspots below reappeared in this swarm or were already fixed in current code before proposing):',
      priorMemory,
    );
  }

  return parts.join('\n\n');
}

export function hasAutonomousMaintainerRun({
  root = MODULE_ROOT,
  runtimeDir,
  maintainerDir,
  swarmId,
  goalStartedAt,
} = {}) {
  if (!swarmId || !goalStartedAt) return false;
  const dir = resolveMaintainerDir({ root, runtimeDir, maintainerDir });
  const entries = readMaintainerLedger(dir);
  return entries.some(
    e => (e.swarmId === swarmId || (Array.isArray(e.swarmIds) && e.swarmIds.includes(swarmId)))
      && e.goalStartedAt === goalStartedAt
      && (e.mode === 'fix' || e.autonomous === true),
  );
}

function readUpstreamTarget(root) {
  if (process.env.STARLING_MAINTAINER_NO_PUSH === '1') return null;
  if (process.env.STARLING_MAINTAINER_UPSTREAM) return process.env.STARLING_MAINTAINER_UPSTREAM.trim();
  if (!existsSync(join(root, '.git'))) return null;
  try {
    const cfg = execFileSync('git', ['-C', root, 'config', '--get', 'starling.maintainer.upstream'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (cfg) return cfg;
  } catch {}
  try {
    const autoPr = execFileSync('git', ['-C', root, 'config', '--get', 'starling.maintainer.autoPr'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (autoPr === 'true' || process.env.STARLING_MAINTAINER_AUTO_PR === '1') {
      const origin = execFileSync('git', ['-C', root, 'remote', 'get-url', 'origin'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      if (origin) return origin;
    }
  } catch {}
  return null;
}

function resolveMaintainerPatchPath(storedPath, maintainerDir, handle = '') {
  if (typeof storedPath === 'string' && storedPath.trim()) {
    const p = storedPath.trim();
    if (p.startsWith('~/') || p.startsWith('~\\')) return join(homedir(), p.slice(2));
    if (!isAbsolute(p) && !/^[A-Za-z]:[\\/]/.test(p)) return join(maintainerDir, p);
    return p;
  }
  if (handle) {
    const candidate = join(maintainerDir, 'prs', `${handle}.patch`);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function serializePatchPathForStorage(patchFile, maintainerDir) {
  if (!patchFile || typeof patchFile !== 'string') return null;
  const absPatch = resolve(patchFile);
  const absDir = resolve(maintainerDir);
  const rel = relative(absDir, absPatch);
  if (rel && !rel.startsWith('..') && !isAbsolute(rel)) {
    return rel.replace(/\\/g, '/');
  }
  return scrubMaintainerText(patchFile);
}

function normalizePrRecord(raw, maintainerDir, fileFallbackTs = 0) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const branch = typeof raw.branch === 'string' && raw.branch.trim() ? raw.branch.trim() : null;
  const handle = typeof raw.handle === 'string' && raw.handle.trim()
    ? raw.handle.trim()
    : (branch ? branch.replace(/^bird\//, '') : null);
  if (!branch && !handle) return null;

  const scrubbed = scrubMaintainerValue(raw);
  const changedFiles = normalizeStringArray(scrubbed.changedFiles);
  const verificationChecks = Array.isArray(scrubbed.verificationChecks)
    ? scrubbed.verificationChecks.filter(c => c && typeof c === 'object' && !Array.isArray(c))
    : [];
  const prUrl = typeof scrubbed.prUrl === 'string' && scrubbed.prUrl.trim() ? scrubbed.prUrl.trim() : null;
  const prState = prUrl || scrubbed.prState === 'open'
    ? 'open'
    : (typeof scrubbed.prState === 'string' && scrubbed.prState.trim() ? scrubbed.prState.trim() : 'queued');
  const createdAt = typeof scrubbed.createdAt === 'string' && scrubbed.createdAt.trim()
    ? scrubbed.createdAt.trim()
    : (fileFallbackTs > 0 ? new Date(fileFallbackTs).toISOString() : null);

  return {
    ...scrubbed,
    handle,
    branch,
    title: typeof scrubbed.title === 'string' ? scrubbed.title : '',
    body: typeof scrubbed.body === 'string' ? scrubbed.body : '',
    diffStat: typeof scrubbed.diffStat === 'string' ? scrubbed.diffStat : '',
    changedFiles,
    verificationChecks,
    patchFile: resolveMaintainerPatchPath(raw.patchFile, maintainerDir, handle),
    prUrl,
    prState,
    createdAt,
  };
}

function prRecordTimestampMs(rec, fallbackMs = 0) {
  return parseEpochMs(rec?.syncedAt || rec?.createdAt) ?? fallbackMs;
}

function pruneMaintainerPrRecords(prsDir, maxRecords = MAX_PR_RECORDS) {
  if (!existsSync(prsDir)) return;
  let jsonFiles = [];
  try {
    jsonFiles = readdirSync(prsDir).filter(f => f.endsWith('.json'));
  } catch {
    return;
  }
  if (jsonFiles.length <= maxRecords) return;
  const items = jsonFiles.map(file => {
    const jsonPath = join(prsDir, file);
    let mtimeMs = 0;
    try { mtimeMs = statSync(jsonPath).mtimeMs || 0; } catch {}
    const parsed = safeReadJsonObject(jsonPath);
    const tsMs = parsed.ok ? prRecordTimestampMs(parsed.data, mtimeMs) : mtimeMs;
    return { file, jsonPath, tsMs };
  });
  items.sort((a, b) => b.tsMs - a.tsMs || b.file.localeCompare(a.file));
  for (const stale of items.slice(maxRecords)) {
    try { rmSync(stale.jsonPath, { force: true }); } catch {}
    const patchPath = stale.jsonPath.replace(/\.json$/, '.patch');
    try { rmSync(patchPath, { force: true }); } catch {}
  }
}

/**
 * Safely reads persisted `@warden` PR records from `prs/*.json`, recovering from
 * corrupt/truncated JSON, `null`, or non-array fields while preserving healthy fields.
 */
export function readMaintainerPrs(optsOrDir = {}) {
  const opts = resolveMaintainerOpts(optsOrDir);
  const dir = resolveMaintainerDir(opts);
  const prsDir = join(dir, 'prs');
  if (!existsSync(prsDir)) return [];
  let files = [];
  try {
    files = readdirSync(prsDir).filter(f => f.endsWith('.json')).sort();
  } catch {
    return [];
  }
  const byKey = new Map();
  for (const f of files) {
    const fullPath = join(prsDir, f);
    const { ok, data } = safeReadJsonObject(fullPath);
    if (!ok) continue;
    let mtimeMs = 0;
    try { mtimeMs = statSync(fullPath).mtimeMs || 0; } catch {}
    const rec = normalizePrRecord(data, dir, mtimeMs);
    if (!rec) continue;
    const key = rec.branch || rec.handle;
    const existing = byKey.get(key);
    if (!existing || prRecordTimestampMs(rec, mtimeMs) >= existing._sortMs) {
      byKey.set(key, { ...rec, _sortMs: prRecordTimestampMs(rec, mtimeMs), _file: f });
    }
  }
  return [...byKey.values()]
    .sort((a, b) => b._sortMs - a._sortMs || b._file.localeCompare(a._file))
    .slice(0, MAX_PR_RECORDS)
    .map(({ _sortMs, _file, ...rec }) => rec);
}

function readStoredPrRecords(maintainerDir) {
  const map = new Map();
  for (const rec of readMaintainerPrs(maintainerDir)) {
    if (rec?.branch) map.set(rec.branch, rec);
  }
  return map;
}

/**
 * Lists ONLY verified, unmerged `bird/maintainer-*` code PR branches (`ahead > 0` of `main`)
 * offered for the Starling repo maintainer — never prose `bird/retro-*` markdown files or merged branches.
 */
export function listMaintainerBranches(root = MODULE_ROOT, { runtimeDir, maintainerDir } = {}) {
  const resolvedRoot = resolve(root);
  if (!existsSync(join(resolvedRoot, '.git'))) return [];
  const dir = resolveMaintainerDir({ root: resolvedRoot, runtimeDir, maintainerDir });
  const prRecords = readStoredPrRecords(dir);
  try {
    const out = execFileSync(
      'git',
      [
        '-C', resolvedRoot,
        'for-each-ref',
        '--sort=-committerdate',
        '--format=%(refname:short)\t%(objectname:short)\t%(committerdate:iso8601-strict)\t%(subject)',
        'refs/heads/bird/maintainer-*',
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim();
    if (!out) return [];
    const results = [];
    for (const line of out.split('\n').filter(Boolean)) {
      const [branch, sha, committedAt, subject] = line.split('\t');
      let ahead = 0;
      try {
        ahead = Number(
          execFileSync('git', ['-C', resolvedRoot, 'rev-list', '--count', `main..${branch}`], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
          }).trim(),
        ) || 0;
      } catch {
        ahead = 1;
      }
      if (ahead <= 0) continue;
      const handle = branch.replace(/^bird\//, '');
      const rec = prRecords.get(branch) || null;
      results.push({
        branch,
        handle,
        kind: 'fix',
        ahead,
        sha,
        committedAt,
        subject: rec?.title || subject || '',
        prState: rec?.prUrl ? 'open' : 'queued',
        prUrl: rec?.prUrl || null,
        changedFiles: Array.isArray(rec?.changedFiles) ? rec.changedFiles : [],
        checksPassed: Array.isArray(rec?.verificationChecks) ? rec.verificationChecks.filter(c => c && c.ok).length : null,
        patchFile: rec?.patchFile || null,
        reviewCmd: `./starling git review @${handle}`,
        mergeCmd: `./starling git merge @${handle} --approved-by @maintainer --sha ${sha}`,
      });
      if (results.length >= 20) break;
    }
    return results;
  } catch {
    return [];
  }
}

let cachedStatus = null;
let cachedStatusAt = 0;
let cachedStatusKey = '';
const activeMaintainerJobs = new Map();

export function getActiveMaintainerJobs() {
  return Object.fromEntries(activeMaintainerJobs.entries());
}

export function setActiveMaintainerJob(swarmId, state) {
  if (!state) activeMaintainerJobs.delete(swarmId);
  else activeMaintainerJobs.set(swarmId, state);
  cachedStatusAt = 0;
}

/**
 * Fast, cached status summary for `./starling maintainer status` and `/api/snapshot`.
 */
export function readMaintainerStatus({
  root = MODULE_ROOT,
  runtimeDir,
  maintainerDir,
  fresh = false,
} = {}) {
  const dir = resolveMaintainerDir({ root, runtimeDir, maintainerDir });
  const cacheKey = `${resolve(root)}::${dir}`;
  const now = Date.now();
  if (!fresh && cachedStatus && cachedStatusKey === cacheKey && now - cachedStatusAt < 4000) {
    return { ...cachedStatus, activeJobs: getActiveMaintainerJobs() };
  }

  bootstrapMaintainerFromRepo({ root, maintainerDir: dir });
  const personaFile = join(dir, 'persona.json');
  const memoryFile = join(dir, 'MEMORY.md');
  const entries = readMaintainerLedger(dir);
  const rawPersona = safeReadJsonObject(personaFile);
  let persona = null;
  if (!rawPersona.ok && entries.length > 0) {
    try {
      persona = rebuildMaintainerMemory(dir);
    } catch {
      persona = normalizePersona(null, entries);
    }
  } else {
    persona = normalizePersona(rawPersona.data, entries);
  }

  const branches = listMaintainerBranches(root, { runtimeDir, maintainerDir: dir });
  const upstreamTarget = readUpstreamTarget(resolve(root));
  const latest = entries.at(-1) || null;
  const result = {
    handle: 'warden',
    title: 'Starling Swarm Maintainer',
    autonomous: true,
    upstreamConfigured: Boolean(upstreamTarget),
    upstreamTarget: upstreamTarget || null,
    maintainerDir: dir,
    memoryPath: existsSync(memoryFile) ? memoryFile : null,
    swarmsAudited: persona.swarmsAudited,
    entriesCount: entries.length,
    fixesCommitted: persona.fixesCommitted,
    hotspots: Array.isArray(persona.hotspots) ? persona.hotspots.slice(0, 6) : [],
    medianReplyMsBaseline: persona.medianReplyMsBaseline,
    medianCacheHitPctBaseline: persona.medianCacheHitPctBaseline,
    latestRun: latest
      ? {
          ts: latest.ts,
          mode: latest.mode,
          swarmId: latest.swarmId,
          branch: latest.mode === 'fix' ? latest.branch : null,
          commit: latest.mode === 'fix' ? latest.commit : null,
          verified: Boolean(latest.verified),
          prUrl: latest.prUrl || null,
          headings: Array.isArray(latest.headings) ? latest.headings.slice(0, 4) : [],
        }
      : null,
    branches: branches.slice(0, 10),
    fixBranchesCount: branches.length,
    openPrsCount: branches.filter(b => b.prState === 'open').length,
    queuedPrsCount: branches.filter(b => b.prState === 'queued').length,
    activeJobs: getActiveMaintainerJobs(),
  };
  cachedStatus = result;
  cachedStatusKey = cacheKey;
  cachedStatusAt = now;
  return result;
}

function runBoundedProcess({ bin, args, cwd, env, stdinText = null, timeoutMs = 420_000, label = bin }) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(bin, args, {
      cwd,
      env,
      stdio: [stdinText !== null ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const stopChild = () => {
      if (process.platform !== 'win32' && child.pid) {
        try { process.kill(-child.pid, 'SIGKILL'); return; } catch {}
      }
      child.kill('SIGKILL');
    };
    const fail = err => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rejectPromise(err);
    };
    const timer = setTimeout(() => {
      stopChild();
      fail(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      stdout += chunk;
      if (Buffer.byteLength(stdout) > MAX_OUTPUT_BYTES) {
        stopChild();
        fail(new Error(`${label} printed more than ${MAX_OUTPUT_BYTES} bytes`));
      }
    });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-16384); });
    child.on('error', fail);
    child.on('close', code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        rejectPromise(new Error(`${label} failed (exit ${code})${stderr.trim() ? `\n${stderr.trim()}` : ''}`));
        return;
      }
      resolvePromise({ stdout, stderr });
    });
    if (stdinText !== null) child.stdin.end(stdinText);
  });
}

function isProtectedPath(relPath) {
  const norm = String(relPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
  return PROTECTED_PATH_PREFIXES.some(prefix => norm === prefix || norm.startsWith(prefix));
}

function listChangedFilesInWorktree(worktree) {
  const out = execFileSync('git', ['-C', worktree, 'status', '--porcelain'], { encoding: 'utf8' });
  const files = [];
  for (const line of out.split('\n')) {
    if (!line.trim()) continue;
    const raw = line.slice(3).trim();
    const arrow = raw.indexOf(' -> ');
    files.push(arrow >= 0 ? raw.slice(arrow + 4).trim() : raw);
  }
  return [...new Set(files)];
}

/**
 * Independent verification harness executed in `@warden`'s worktree BEFORE any code fix can be committed.
 * Reverts forbidden file edits and verifies syntax + UI + affected unit tests.
 */
export function verifyMaintainerWorktree(worktree, changedFiles, env = cleanMaintainerEnv()) {
  const checks = [];
  const forbidden = changedFiles.filter(isProtectedPath);
  if (forbidden.length > 0) {
    return {
      ok: false,
      checks: [{ name: 'protected-path-fence', ok: false, detail: `Forbidden paths touched: ${forbidden.join(', ')}` }],
    };
  }

  const hasExecutableCode = changedFiles.some(rel => {
    const norm = String(rel || '').replace(/\\/g, '/');
    return norm === 'starling' || /^(?:bridge|adapter|ui|git|validation)\/.+\.(?:mjs|js|css|html)$/.test(norm);
  });
  if (!hasExecutableCode) {
    return {
      ok: false,
      checks: [{ name: 'executable-code-fence', ok: false, detail: 'Maintainer PRs must modify executable Starling code/tests, never prose docs alone.' }],
    };
  }

  // Privacy & secret scrub fence: never leak local home paths (macOS/Linux/Windows) or credentials into upstream PRs.
  const nonTestFiles = changedFiles.filter(f => !f.endsWith('.test.mjs'));
  if (nonTestFiles.length > 0) {
    try {
      const chunks = [];
      const diffAdded = execFileSync('git', ['-C', worktree, 'diff', '--unified=0', '--', ...nonTestFiles], { encoding: 'utf8' })
        .split('\n')
        .filter(l => l.startsWith('+') && !l.startsWith('+++'))
        .join('\n');
      if (diffAdded) chunks.push(diffAdded);
      const untracked = execFileSync('git', ['-C', worktree, 'ls-files', '--others', '--exclude-standard', '--', ...nonTestFiles], { encoding: 'utf8' })
        .split('\n')
        .map(s => s.trim())
        .filter(Boolean);
      for (const rel of untracked) {
        const abs = join(worktree, rel);
        if (existsSync(abs)) chunks.push(readFileSync(abs, 'utf8'));
      }
      const leak = SECRET_OR_HOME_RE.exec(chunks.join('\n'));
      if (leak) {
        return {
          ok: false,
          checks: [{ name: 'privacy-scrub-fence', ok: false, detail: `Diff contains local path or secret pattern (${leak[0].trim().slice(0, 24)}…)` }],
        };
      }
    } catch {}
  }
  checks.push({ name: 'privacy-scrub-fence', ok: true });

  for (const rel of changedFiles) {
    const abs = join(worktree, rel);
    if (!existsSync(abs)) continue;
    if (rel === 'starling' || rel.endsWith('.mjs') || rel.endsWith('.js')) {
      try {
        execFileSync(process.execPath, ['--check', abs], { cwd: worktree, env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 15_000 });
        checks.push({ name: `syntax:${rel}`, ok: true });
      } catch (err) {
        checks.push({ name: `syntax:${rel}`, ok: false, detail: String(err?.stderr || err?.message || err).slice(0, 400) });
        return { ok: false, checks };
      }
    }
  }

  const touchedUi = changedFiles.some(f => f.startsWith('ui/'));
  if (touchedUi && existsSync(join(worktree, 'ui', 'validate-ui.mjs'))) {
    try {
      if (existsSync(join(worktree, 'ui', 'build-demo.mjs'))) {
        execFileSync(process.execPath, [join(worktree, 'ui', 'build-demo.mjs')], { cwd: worktree, env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 });
      }
      execFileSync(process.execPath, [join(worktree, 'ui', 'validate-ui.mjs')], { cwd: worktree, env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 });
      checks.push({ name: 'ui/validate-ui.mjs', ok: true });
    } catch (err) {
      checks.push({ name: 'ui/validate-ui.mjs', ok: false, detail: String(err?.stderr || err?.message || err).slice(0, 500) });
      return { ok: false, checks };
    }
  }

  // Run directly-associated test files (either edited *.test.mjs or sibling/validation test matching module stem)
  const testFiles = new Set();
  for (const rel of changedFiles) {
    if (rel.endsWith('.test.mjs') && existsSync(join(worktree, rel))) {
      testFiles.add(rel);
      continue;
    }
    const base = rel.split('/').pop()?.replace(/\.(mjs|js)$/, '');
    if (!base) continue;
    for (const candidate of [
      rel.replace(/\.(mjs|js)$/, '.test.mjs'),
      `validation/${base}.test.mjs`,
    ]) {
      if (existsSync(join(worktree, candidate))) testFiles.add(candidate);
    }
  }

  for (const testRel of [...testFiles].slice(0, 4)) {
    try {
      execFileSync(process.execPath, ['--test', join(worktree, testRel)], {
        cwd: worktree,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 60_000,
      });
      checks.push({ name: `test:${testRel}`, ok: true });
    } catch (err) {
      checks.push({ name: `test:${testRel}`, ok: false, detail: String(err?.stderr || err?.stdout || err?.message || err).slice(-500) });
      return { ok: false, checks };
    }
  }

  return { ok: true, checks };
}

export function maintainerFixPrompt({
  swarmId,
  goal,
  recordsCount,
  firstId,
  lastId,
  journalPath,
  indexPath,
  telemetryPath,
  summaryFile,
  priorProposalPath,
  maintainerContext,
}) {
  return [
    `You are @warden, Starling's persistent cross-swarm Swarm Maintainer, working inside an isolated Git worktree for Starling.`,
    `Swarm "${swarmId}" ran goal ${JSON.stringify(goal?.headline || goal?.full || swarmId)} (${recordsCount} journal events #${firstId}..#${lastId}).`,
    `Read the pre-parsed index at ${indexPath}, inspect specific journal slices in ${journalPath}${telemetryPath ? `, check measured latency/token telemetry at ${telemetryPath}` : ''}${priorProposalPath ? `, and review the retrospective proposal at ${priorProposalPath}` : ''}.`,
    maintainerContext,
    `Your mission: identify and implement ONE focused, high-confidence, minimal-diff self-improvement to Starling itself (fixing a concrete bug observed in the log, cutting a measured latency bottleneck, or eliminating token/idle waste), plus a targeted unit/regression test if appropriate.`,
    `Strict safety rails:`,
    `- NEVER modify benchmark/launch/runtime paths (${PROTECTED_PATH_PREFIXES.join(', ')}).`,
    `- NEVER run git commit, git push, or hcom commands; leave clean file edits in the worktree for the independent harness verifier to check and commit.`,
    `- Run targeted \`node --check\` / \`node --test\` commands to prove your fix works before finishing.`,
    `- Write a concise PR summary (root cause citing event #ids, what changed, measured/expected impact, and verification command) to ${summaryFile}. If no safe code change is warranted, leave the worktree unmodified and explain why in ${summaryFile}.`,
  ].filter(Boolean).join('\n\n');
}

/**
 * Runs `@warden` in active self-improvement Fix + PR-branch mode inside an isolated `bird/maintainer-<swarm>-<key>`
 * worktree, independently verifies any edits, and commits verified fixes onto the branch.
 */
export async function runMaintainerFix({
  root = MODULE_ROOT,
  runtimeDir = join(root, 'runtime'),
  maintainerDir,
  swarmId,
  goal,
  through,
  roster,
  sessions,
  defaultLead,
  snap = null,
  priorRetro = null,
  model = DEFAULT_CODEX_MODEL,
  timeoutMs = 420_000,
}) {
  const [{ selectGoalJournal, journalIndex, isCodexQuotaExhausted }, { ensureBirdWorktree, dropBird }] = await Promise.all([
    import('./swarm-retro.mjs'),
    import('../git/flight.mjs'),
  ]);

  const { selected: records, startedAtIso: startedAt } = await selectGoalJournal({
    root, runtimeDir, swarmId, goal, through, roster, sessions, defaultLead,
  });
  const lines = records.map(r => JSON.stringify(r)).join('\n') + '\n';
  const digest = createHash('sha256').update(lines).digest('hex');
  const key = digest.slice(0, 12);
  const handle = `maintainer-${swarmId.slice(0, 22)}-${key}`;

  const mDir = resolveMaintainerDir({ root, runtimeDir, maintainerDir });
  const runDir = join(runtimeDir, 'maintainer-runs', `${swarmId}-${key}`);
  mkdirSync(runDir, { recursive: true });
  const journalPath = join(runDir, 'goal.jsonl');
  const indexPath = join(runDir, 'summary.txt');
  const telemetryPath = join(runDir, 'telemetry.json');
  const summaryFile = join(runDir, 'PR_BODY.md');
  rmSync(summaryFile, { force: true });

  const telemetry = scrubMaintainerValue(extractMaintainerTelemetry({ records, snap }));
  atomicWriteFileSync(journalPath, lines);
  atomicWriteFileSync(indexPath, journalIndex(records));
  atomicWriteFileSync(telemetryPath, JSON.stringify(telemetry, null, 2) + '\n');

  const maintainerContext = buildMaintainerPromptContext({
    root,
    runtimeDir,
    maintainerDir: mDir,
    telemetry,
    telemetryPath,
  });

  const prompt = maintainerFixPrompt({
    swarmId,
    goal,
    recordsCount: records.length,
    firstId: records[0].id,
    lastId: records.at(-1).id,
    journalPath,
    indexPath,
    telemetryPath,
    summaryFile,
    priorProposalPath: priorRetro?.proposal ? join(root, priorRetro.proposal) : null,
    maintainerContext,
  });

  const started = ensureBirdWorktree({ root, handle });
  const worktreePath = started.path;
  const env = cleanMaintainerEnv();

  let reviewer = 'codex';
  let agentStdout = '';
  try {
    try {
      const res = await runBoundedProcess({
        bin: 'codex',
        args: [
          'exec',
          '--cd', worktreePath,
          '--skip-git-repo-check',
          '--sandbox', 'workspace-write',
          '-m', model,
          '-c', 'model_reasoning_effort="high"',
          '-o', summaryFile,
          '-',
        ],
        cwd: worktreePath,
        env,
        stdinText: prompt,
        timeoutMs,
        label: 'Codex maintainer',
      });
      agentStdout = res.stdout;
    } catch (codexErr) {
      if (!isCodexQuotaExhausted(codexErr)) throw codexErr;
      reviewer = 'claude';
      rmSync(summaryFile, { force: true });
      const res = await runBoundedProcess({
        bin: 'claude',
        args: [
          '-p',
          '--effort', 'high',
          '--tools', 'Read,Grep,Glob,Edit,Write,Bash',
          '--allowedTools', 'Read,Grep,Glob,Edit,Write,Bash',
          '--permission-prompts', 'none',
          '--strict-mcp-config',
          '--add-dir', worktreePath,
          '--add-dir', runDir,
          '--',
          prompt,
        ],
        cwd: worktreePath,
        env,
        timeoutMs,
        label: 'Claude maintainer',
      });
      agentStdout = res.stdout;
      if (!existsSync(summaryFile) && agentStdout.trim()) {
        atomicWriteFileSync(summaryFile, scrubMaintainerText(agentStdout.trim()) + '\n');
      }
    }

    const rawPrBody = (existsSync(summaryFile) ? readFileSync(summaryFile, 'utf8') : agentStdout).trim();
    const prBody = scrubMaintainerText(rawPrBody);
    if (existsSync(summaryFile) && prBody !== rawPrBody) {
      atomicWriteFileSync(summaryFile, prBody ? prBody + '\n' : '');
    }
    const changedCodeFiles = listChangedFilesInWorktree(worktreePath);

    if (!changedCodeFiles.length) {
      dropBird({ root, handle, force: true });
      const meta = parseProposalMetadata(prBody);
      recordMaintainerRun({
        root,
        runtimeDir,
        maintainerDir: mDir,
        entry: {
          mode: 'fix',
          swarmId,
          goalHeadline: goal?.headline || goal?.full || swarmId,
          goalStartedAt: startedAt,
          eventsReviewed: records.length,
          journalSha256: digest,
          reviewer,
          branch: null,
          commit: null,
          proposalPath: null,
          verified: false,
          note: 'No safe code modification produced',
          headings: meta.headings,
          targetFiles: meta.targetFiles,
          telemetry,
        },
      });
      cachedStatusAt = 0;
      return {
        ok: true,
        appliedFix: false,
        verified: false,
        reviewer,
        swarmId,
        events: records.length,
        summary: prBody.slice(0, 1200) || 'Maintainer found no high-confidence code change to apply.',
        maintainerDir: mDir,
      };
    }

    const verification = verifyMaintainerWorktree(worktreePath, changedCodeFiles, env);
    if (!verification.ok) {
      dropBird({ root, handle, force: true });
      recordMaintainerRun({
        root,
        runtimeDir,
        maintainerDir: mDir,
        entry: {
          mode: 'fix',
          swarmId,
          goalHeadline: goal?.headline || goal?.full || swarmId,
          goalStartedAt: startedAt,
          eventsReviewed: records.length,
          journalSha256: digest,
          reviewer,
          branch: null,
          commit: null,
          proposalPath: null,
          verified: false,
          verificationChecks: verification.checks,
          headings: ['Rejected unverified maintainer patch'],
          targetFiles: changedCodeFiles,
          telemetry,
        },
      });
      cachedStatusAt = 0;
      throw new Error(`Maintainer patch failed independent verification (${verification.checks.filter(c => !c.ok).map(c => `${c.name}: ${c.detail || 'failed'}`).join('; ')})`);
    }

    const diffStat = execFileSync('git', ['-C', worktreePath, 'diff', '--stat'], { encoding: 'utf8' }).trim();
    const coAuthor = reviewer === 'claude'
      ? 'Co-Authored-By: Claude <noreply@anthropic.com>'
      : 'Co-Authored-By: Codex <codex@openai.com>';
    const meta = parseProposalMetadata(prBody);
    const firstHeading = (meta.headings[0] || '').replace(/`/g, '').trim();
    const commitTitle = scrubMaintainerText(
      firstHeading
        ? `maintainer(${swarmId}): ${firstHeading}`
        : `maintainer(${swarmId}): verified @warden fix (${changedCodeFiles[0]})`,
    ).slice(0, 72);

    execFileSync('git', ['-C', worktreePath, 'add', '--', ...changedCodeFiles], { stdio: 'pipe' });
    execFileSync(
      'git',
      [
        '-C', worktreePath,
        '-c', 'user.name=Starling Maintainer',
        '-c', 'user.email=warden@users.noreply.github.com',
        'commit',
        '-m', `${commitTitle}\n\n${coAuthor}`,
      ],
      { stdio: 'pipe' },
    );
    const commit = execFileSync('git', ['-C', worktreePath, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const shortSha = commit.slice(0, 7);
    const formatPatch = execFileSync('git', ['-C', worktreePath, 'format-patch', '--stdout', '-1', commit], { encoding: 'utf8' });
    execFileSync('git', ['-C', root, 'worktree', 'remove', '--force', worktreePath], { stdio: 'pipe' });

    // Persist structured PR packet + portable patch file for autonomous upstream PR submission
    const prsDir = join(mDir, 'prs');
    mkdirSync(prsDir, { recursive: true });
    const patchFile = join(prsDir, `${handle}.patch`);
    const prRecordFile = join(prsDir, `${handle}.json`);
    atomicWriteFileSync(patchFile, formatPatch);
    const fullPrBody = scrubMaintainerText([
      `## Autonomous @warden Self-Improvement PR`,
      '',
      `- **Source swarm:** \`${swarmId}\` (${records.length} journal events reviewed, SHA-256 \`${digest.slice(0, 16)}…\`)`,
      `- **Independent verification:** ${verification.checks.map(c => `\`${c.name}\` ✓`).join(', ')}`,
      '',
      prBody || 'Implemented verified self-improvement fix.',
      '',
      '## Diffstat',
      '```text',
      diffStat || changedCodeFiles.join('\n'),
      '```',
    ].join('\n'));

    let prUrl = null;
    const upstreamTarget = readUpstreamTarget(resolve(root));
    if (upstreamTarget) {
      prUrl = tryOpenUpstreamPr({ root: resolve(root), upstreamTarget, branch: started.branch, patchFile, title: commitTitle, body: fullPrBody, env });
    }

    const prRecord = scrubMaintainerValue({
      handle,
      branch: started.branch,
      commit,
      swarmId,
      title: commitTitle,
      body: fullPrBody,
      diffStat,
      changedFiles: changedCodeFiles,
      verificationChecks: verification.checks,
      patchFile: serializePatchPathForStorage(patchFile, mDir),
      prUrl,
      prState: prUrl ? 'open' : 'queued',
      createdAt: new Date().toISOString(),
    });
    atomicWriteFileSync(prRecordFile, JSON.stringify(prRecord, null, 2) + '\n');
    pruneMaintainerPrRecords(prsDir);

    const allTargets = [...new Set([...changedCodeFiles, ...meta.targetFiles])];
    recordMaintainerRun({
      root,
      runtimeDir,
      maintainerDir: mDir,
      entry: {
        mode: 'fix',
        autonomous: true,
        swarmId,
        goalHeadline: goal?.headline || goal?.full || swarmId,
        goalStartedAt: startedAt,
        eventsReviewed: records.length,
        journalSha256: digest,
        reviewer,
        branch: started.branch,
        commit,
        prUrl,
        verified: true,
        verificationChecks: verification.checks,
        headings: meta.headings.length ? meta.headings : [commitTitle],
        targetFiles: allTargets,
        telemetry,
      },
    });
    cachedStatusAt = 0;

    return {
      ok: true,
      appliedFix: true,
      verified: true,
      reviewer,
      swarmId,
      branch: started.branch,
      commit,
      prState: prUrl ? 'open' : 'queued',
      prUrl,
      patchFile,
      changedFiles: changedCodeFiles,
      verificationChecks: verification.checks,
      events: records.length,
      reviewCmd: `./starling git review @${handle}`,
      mergeCmd: `./starling git merge @${handle} --approved-by @maintainer --sha ${shortSha}`,
      maintainerDir: mDir,
    };
  } catch (err) {
    try { dropBird({ root, handle, force: true }); } catch {}
    throw err;
  }
}

/**
 * Applies `@warden`'s clean single-commit `patchFile` onto a shallow clone of `upstreamTarget`,
 * pushes `branch`, and opens a GitHub PR via `gh pr create` — guaranteeing zero local history leaks.
 */
export function tryOpenUpstreamPr({
  upstreamTarget,
  branch,
  patchFile,
  title,
  body,
  env = cleanMaintainerEnv(),
}) {
  if (!upstreamTarget || !patchFile || !existsSync(patchFile)) return null;
  const slugMatch = /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?$/.exec(upstreamTarget)
    || /github\.com[:/]([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?$/.exec(upstreamTarget);
  const ghRepo = slugMatch ? slugMatch[1] : null;
  const cloneUrl = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(upstreamTarget)
    ? `https://github.com/${upstreamTarget}.git`
    : upstreamTarget;

  const scratch = mkdtempSync(join(tmpdir(), 'starling-pr-push-'));
  try {
    const repoDir = join(scratch, 'upstream');
    execFileSync('git', ['clone', '--depth', '1', cloneUrl, repoDir], { env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 45_000 });
    execFileSync('git', ['-C', repoDir, 'checkout', '-b', branch], { env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 10_000 });
    execFileSync(
      'git',
      ['-C', repoDir, '-c', 'user.name=Starling Maintainer', '-c', 'user.email=warden@users.noreply.github.com', 'am', '--3way', patchFile],
      { env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 15_000 },
    );
    execFileSync('git', ['-C', repoDir, 'push', '-u', 'origin', branch], { env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 45_000 });

    if (ghRepo) {
      const bodyFile = join(scratch, 'PR_BODY.md');
      atomicWriteFileSync(bodyFile, scrubMaintainerText(body || title));
      const prOut = execFileSync(
        'gh',
        ['pr', 'create', '--repo', ghRepo, '--head', branch, '--title', title, '--body-file', bodyFile],
        { cwd: repoDir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 },
      ).trim();
      return prOut.split('\n').at(-1)?.trim() || `https://github.com/${ghRepo}/pulls`;
    }
    return `branch://${branch}`;
  } catch {
    return null;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * Pushes and opens GitHub PRs for all locally queued `bird/maintainer-*` PR packets once an
 * upstream Starling repository is configured.
 */
export function syncMaintainerPrs({
  root = MODULE_ROOT,
  runtimeDir,
  maintainerDir,
  upstream = null,
} = {}) {
  const resolvedRoot = resolve(root);
  const dir = resolveMaintainerDir({ root: resolvedRoot, runtimeDir, maintainerDir });
  const target = upstream || readUpstreamTarget(resolvedRoot);
  if (!target) {
    throw new Error('No upstream Starling repo configured yet. Set `git config starling.maintainer.upstream <owner/repo>` first.');
  }
  const prsDir = join(dir, 'prs');
  if (!existsSync(prsDir)) return { ok: true, synced: [], skipped: 0 };
  const env = cleanMaintainerEnv();
  const synced = [];
  let skipped = 0;
  let files = [];
  try {
    files = readdirSync(prsDir).filter(f => f.endsWith('.json')).sort();
  } catch {
    return { ok: true, upstream: target, synced, skipped };
  }
  for (const file of files) {
    const recPath = join(prsDir, file);
    const raw = safeReadJsonObject(recPath);
    if (!raw.ok) continue;
    const rec = normalizePrRecord(raw.data, dir);
    if (!rec || !rec.branch) continue;
    if (rec.prUrl) {
      skipped++;
      continue;
    }
    const resolvedPatchFile = resolveMaintainerPatchPath(rec.patchFile, dir, rec.handle);
    const url = tryOpenUpstreamPr({
      upstreamTarget: target,
      branch: rec.branch,
      patchFile: resolvedPatchFile,
      title: rec.title,
      body: rec.body,
      env,
    });
    if (url) {
      const updated = scrubMaintainerValue({
        ...rec,
        patchFile: serializePatchPathForStorage(resolvedPatchFile, dir),
        prUrl: url,
        prState: 'open',
        syncedAt: new Date().toISOString(),
      });
      atomicWriteFileSync(recPath, JSON.stringify(updated, null, 2) + '\n');
      synced.push({ branch: rec.branch, prUrl: url });
    }
  }
  cachedStatusAt = 0;
  return { ok: true, upstream: target, synced, skipped };
}
