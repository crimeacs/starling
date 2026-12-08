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
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MODULE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_CODEX_MODEL = 'gpt-5.4';
const MAX_OUTPUT_BYTES = 1024 * 1024;
const MAX_MEMORY_PROMPT_CHARS = 3600;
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

const SECRET_OR_HOME_RE = /(?:\/Users\/[A-Za-z0-9._-]+\/|\/home\/[a-z][a-z0-9_-]+\/|sk-(?:ant|proj)-[A-Za-z0-9_-]{20,}|github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;

const SESSION_ENV = new Set([
  'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION', 'CLAUDE_CODE_SSE_PORT',
  'CODEX_CI', 'CODEX_MANAGED_BY_NPM', 'CODEX_SANDBOX', 'CODEX_SANDBOX_NETWORK_DISABLED', 'CODEX_THREAD_ID',
  'GEMINI_CLI', 'HCOM_AGENT_NAME', 'HCOM_INSTANCE_NAME', 'HCOM_LAUNCHED', 'HCOM_PROCESS_ID', 'STARLING_AGENT',
  'NODE_TEST_CONTEXT',
]);

export function cleanMaintainerEnv(baseEnv = process.env) {
  const env = {};
  for (const [key, value] of Object.entries(baseEnv)) {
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
  let messages = 0;
  let statuses = 0;
  let lifecycleEvents = 0;
  let errorMentions = 0;
  let quotaMentions = 0;
  let stallMentions = 0;
  const firstRequestByThread = new Map();
  const threadReplyLatenciesMs = [];
  const byActorMessages = new Map();

  for (const r of records) {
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
    eventsTotal: records.length,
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

export function readMaintainerLedger(maintainerDir) {
  const ledgerFile = join(maintainerDir, 'ledger.jsonl');
  if (!existsSync(ledgerFile)) return [];
  const entries = [];
  for (const line of readFileSync(ledgerFile, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object') entries.push(parsed);
    } catch {
      // Ignore malformed trailing line
    }
  }
  return entries;
}

/**
 * Seeds `@warden`'s persistent ledger from committed `docs/retrospectives/*.md` files when the
 * ledger is empty, so existing historical retrospectives immediately inform future swarms.
 */
export function bootstrapMaintainerFromRepo({ root = MODULE_ROOT, maintainerDir } = {}) {
  const dir = maintainerDir || resolveMaintainerDir({ root });
  const ledgerFile = join(dir, 'ledger.jsonl');
  if (existsSync(ledgerFile) && statSync(ledgerFile).size > 0) return false;
  const retroDocsDir = join(resolve(root), 'docs', 'retrospectives');
  if (!existsSync(retroDocsDir)) return false;
  const files = readdirSync(retroDocsDir).filter(f => f.endsWith('.md')).sort();
  if (!files.length) return false;

  mkdirSync(dir, { recursive: true });
  let seeded = 0;
  for (const file of files) {
    const fullPath = join(retroDocsDir, file);
    const md = readFileSync(fullPath, 'utf8');
    const meta = parseProposalMetadata(md);
    const stem = file.replace(/\.md$/, '');
    const swarmMatch = /^(?:maintainer-)?([a-z0-9-]+)-[0-9a-f]{12}$/i.exec(stem);
    const swarmId = swarmMatch ? swarmMatch[1] : stem.split('-')[0] || 'unknown';
    const startedMatch = /started\s+([0-9T:.-]+Z)/i.exec(md);
    const entry = {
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
    };
    appendFileSync(ledgerFile, JSON.stringify(entry) + '\n');
    seeded++;
  }
  if (seeded > 0) rebuildMaintainerMemory(dir);
  return seeded > 0;
}

/**
 * Synthesizes `MEMORY.md` and `persona.json` from the structured `ledger.jsonl` history.
 */
export function rebuildMaintainerMemory(maintainerDir) {
  mkdirSync(maintainerDir, { recursive: true });
  const entries = readMaintainerLedger(maintainerDir);
  const fileCounts = new Map();
  const swarmSet = new Set();
  let fixesCommitted = 0;
  const replyMedians = [];
  const cacheRates = [];

  for (const e of entries) {
    if (e.swarmId) swarmSet.add(e.swarmId);
    if (e.mode === 'fix' && e.verified) fixesCommitted++;
    for (const f of e.targetFiles || []) {
      fileCounts.set(f, (fileCounts.get(f) || 0) + 1);
    }
    if (Number.isFinite(e.telemetry?.medianThreadReplyMs)) replyMedians.push(e.telemetry.medianThreadReplyMs);
    if (Number.isFinite(e.telemetry?.tokens?.cacheHitPct)) cacheRates.push(e.telemetry.tokens.cacheHitPct);
  }

  const hotspots = [...fileCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 10)
    .map(([file, count]) => ({ file, count }));

  const persona = {
    handle: 'warden',
    title: 'Starling Swarm Maintainer',
    updatedAt: new Date().toISOString(),
    entriesCount: entries.length,
    swarmsAudited: swarmSet.size,
    fixesCommitted,
    medianReplyMsBaseline: median(replyMedians),
    medianCacheHitPctBaseline: median(cacheRates),
    hotspots,
  };
  writeFileSync(join(maintainerDir, 'persona.json'), JSON.stringify(persona, null, 2) + '\n');

  const recent = entries.slice(-8).reverse();
  const mdLines = [
    '# @warden — Persistent Starling Swarm Maintainer Memory',
    '',
    `- **Persona:** \`@warden\` (Cross-Swarm Systems Maintainer & Autoresearcher)`,
    `- **Swarms learned from:** ${swarmSet.size} (${entries.length} total run${entries.length === 1 ? '' : 's'}, ${fixesCommitted} verified code fix branch${fixesCommitted === 1 ? '' : 'es'})`,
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
          const head = `- **[${badge}] \`${e.swarmId}\`** (${String(e.ts || '').slice(0, 19)}Z · ${e.eventsReviewed ?? 0} events${e.branch && e.mode === 'fix' ? ` · PR branch \`${e.branch}\`` : ''}${e.commit && e.mode === 'fix' ? ` @ \`${String(e.commit).slice(0, 7)}\`` : ''})`;
          const sub = [];
          if (e.headings?.length) sub.push(`  - Findings: ${e.headings.slice(0, 4).join(' · ')}`);
          if (e.targetFiles?.length) sub.push(`  - Touched/cited: ${e.targetFiles.slice(0, 6).map(f => `\`${f}\``).join(', ')}`);
          if (e.telemetry?.autoresearchOpportunities?.length) {
            sub.push(`  - Telemetry signal: ${e.telemetry.autoresearchOpportunities[0]}`);
          }
          return [head, ...sub];
        })
      : ['- No prior audits recorded yet.']),
    '',
  ];
  writeFileSync(join(maintainerDir, 'MEMORY.md'), mdLines.join('\n'));
  return persona;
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
  const record = {
    ts: new Date().toISOString(),
    ...entry,
  };
  appendFileSync(join(dir, 'ledger.jsonl'), JSON.stringify(record) + '\n');
  const persona = rebuildMaintainerMemory(dir);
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
  const priorMemory = existsSync(memoryFile)
    ? readFileSync(memoryFile, 'utf8').trim().slice(0, MAX_MEMORY_PROMPT_CHARS)
    : '';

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
    if (telemetry.autoresearchOpportunities?.length) {
      parts.push(`Flagged autoresearch signals:\n${telemetry.autoresearchOpportunities.map(o => `- ${o}`).join('\n')}`);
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
    e => e.swarmId === swarmId && e.goalStartedAt === goalStartedAt && (e.mode === 'fix' || e.autonomous === true),
  );
}

function readUpstreamTarget(root) {
  if (process.env.STARLING_MAINTAINER_NO_PUSH === '1') return null;
  if (process.env.STARLING_MAINTAINER_UPSTREAM) return process.env.STARLING_MAINTAINER_UPSTREAM.trim();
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

function readStoredPrRecords(maintainerDir) {
  const prsDir = join(maintainerDir, 'prs');
  if (!existsSync(prsDir)) return new Map();
  const map = new Map();
  for (const f of readdirSync(prsDir)) {
    if (!f.endsWith('.json')) continue;
    try {
      const rec = JSON.parse(readFileSync(join(prsDir, f), 'utf8'));
      if (rec?.branch) map.set(rec.branch, rec);
    } catch {}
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
        changedFiles: rec?.changedFiles || [],
        checksPassed: Array.isArray(rec?.verificationChecks) ? rec.verificationChecks.filter(c => c.ok).length : null,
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
  let persona = null;
  if (existsSync(personaFile)) {
    try { persona = JSON.parse(readFileSync(personaFile, 'utf8')); } catch { persona = null; }
  }
  if (!persona && entries.length > 0) {
    persona = rebuildMaintainerMemory(dir);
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
    swarmsAudited: persona?.swarmsAudited ?? new Set(entries.map(e => e.swarmId).filter(Boolean)).size,
    entriesCount: entries.length,
    fixesCommitted: persona?.fixesCommitted ?? entries.filter(e => e.mode === 'fix' && e.verified).length,
    hotspots: persona?.hotspots?.slice(0, 6) || [],
    medianReplyMsBaseline: persona?.medianReplyMsBaseline ?? null,
    medianCacheHitPctBaseline: persona?.medianCacheHitPctBaseline ?? null,
    latestRun: latest
      ? {
          ts: latest.ts,
          mode: latest.mode,
          swarmId: latest.swarmId,
          branch: latest.mode === 'fix' ? latest.branch : null,
          commit: latest.mode === 'fix' ? latest.commit : null,
          verified: Boolean(latest.verified),
          prUrl: latest.prUrl || null,
          headings: (latest.headings || []).slice(0, 4),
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

  // Privacy & secret scrub fence: never leak local /Users/<name>/ paths or credentials into upstream PRs.
  const nonTestFiles = changedFiles.filter(f => !f.endsWith('.test.mjs'));
  if (nonTestFiles.length > 0) {
    try {
      const addedLines = execFileSync('git', ['-C', worktree, 'diff', '--unified=0', '--', ...nonTestFiles], { encoding: 'utf8' })
        .split('\n')
        .filter(l => l.startsWith('+') && !l.startsWith('+++'))
        .join('\n');
      const leak = SECRET_OR_HOME_RE.exec(addedLines);
      if (leak) {
        return {
          ok: false,
          checks: [{ name: 'privacy-scrub-fence', ok: false, detail: `Diff contains local path or secret pattern (${leak[0].slice(0, 24)}…)` }],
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

  const telemetry = extractMaintainerTelemetry({ records, snap });
  writeFileSync(journalPath, lines);
  writeFileSync(indexPath, journalIndex(records));
  writeFileSync(telemetryPath, JSON.stringify(telemetry, null, 2) + '\n');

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
        writeFileSync(summaryFile, agentStdout.trim() + '\n');
      }
    }

    const prBody = (existsSync(summaryFile) ? readFileSync(summaryFile, 'utf8') : agentStdout).trim();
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
    const commitTitle = (firstHeading
      ? `maintainer(${swarmId}): ${firstHeading}`
      : `maintainer(${swarmId}): verified @warden fix (${changedCodeFiles[0]})`).slice(0, 72);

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
    writeFileSync(patchFile, formatPatch);
    const fullPrBody = [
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
    ].join('\n');

    let prUrl = null;
    const upstreamTarget = readUpstreamTarget(resolve(root));
    if (upstreamTarget) {
      prUrl = tryOpenUpstreamPr({ root: resolve(root), upstreamTarget, branch: started.branch, patchFile, title: commitTitle, body: fullPrBody, env });
    }

    const prRecord = {
      handle,
      branch: started.branch,
      commit,
      swarmId,
      title: commitTitle,
      body: fullPrBody,
      diffStat,
      changedFiles: changedCodeFiles,
      verificationChecks: verification.checks,
      patchFile,
      prUrl,
      prState: prUrl ? 'open' : 'queued',
      createdAt: new Date().toISOString(),
    };
    writeFileSync(prRecordFile, JSON.stringify(prRecord, null, 2) + '\n');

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
      writeFileSync(bodyFile, body || title);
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
  for (const file of readdirSync(prsDir).filter(f => f.endsWith('.json')).sort()) {
    const recPath = join(prsDir, file);
    const rec = JSON.parse(readFileSync(recPath, 'utf8'));
    if (rec.prUrl) {
      skipped++;
      continue;
    }
    const url = tryOpenUpstreamPr({
      upstreamTarget: target,
      branch: rec.branch,
      patchFile: rec.patchFile,
      title: rec.title,
      body: rec.body,
      env,
    });
    if (url) {
      rec.prUrl = url;
      rec.prState = 'open';
      rec.syncedAt = new Date().toISOString();
      writeFileSync(recPath, JSON.stringify(rec, null, 2) + '\n');
      synced.push({ branch: rec.branch, prUrl: url });
    }
  }
  cachedStatusAt = 0;
  return { ok: true, upstream: target, synced, skipped };
}
