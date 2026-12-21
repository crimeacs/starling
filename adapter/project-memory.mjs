/**
 * Cross-Swarm Domain Memory Fabric (Starling Epistemic Research OS).
 *
 * Persists verified project-scoped facts (DATA_GOTCHA, NULL_RESULT, POSITIVE_CONTROL,
 * FINDING, GRAVEYARD) in `~/.starling/projects/<repo-hash>/facts.jsonl` (overridable
 * via `STARLING_PROJECT_MEMORY_DIR`) so new swarms on the same repository inherit
 * empirical dataset traps and vetted discoveries automatically.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

export const FACT_KINDS = Object.freeze([
  'DATA_GOTCHA',
  'NULL_RESULT',
  'POSITIVE_CONTROL',
  'FINDING',
  'GRAVEYARD',
]);

const VALID_KINDS = new Set(FACT_KINDS);
const MEMORY_START = '<!-- starling:project-memory:start -->';
const MEMORY_END = '<!-- starling:project-memory:end -->';

const cleanOneLine = value => String(value ?? '').replace(/\s+/g, ' ').trim();

function normalizeKind(kind) {
  const upper = cleanOneLine(kind || 'FINDING').toUpperCase().replace(/[\s-]+/g, '_');
  if (!VALID_KINDS.has(upper)) {
    throw new RangeError(`Invalid project memory kind "${kind}". Expected one of: ${FACT_KINDS.join(', ')}`);
  }
  return upper;
}

function normalizedClaimKey(kind, claim) {
  const norm = cleanOneLine(claim).toLowerCase();
  return createHash('sha256').update(`${kind}\0${norm}`).digest('hex').slice(0, 16);
}

function readOriginUrlFast(dir) {
  try {
    let cur = dir;
    for (let depth = 0; depth < 8; depth++) {
      const dotGit = join(cur, '.git');
      if (existsSync(dotGit)) {
        const cfg = join(dotGit, 'config');
        if (existsSync(cfg)) {
          const text = readFileSync(cfg, 'utf-8');
          const m = /\[remote\s+"origin"\][^\[]*?\burl\s*=\s*([^\r\n]+)/i.exec(text);
          if (m && m[1].trim()) return m[1].trim();
        }
        break;
      }
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  } catch {}
  return '';
}

/**
 * Deterministic 16-hex identifier for a repository, derived from its git origin URL
 * when available or the realpath of its git common-dir / target directory.
 */
export function projectRepoHash(repoDir) {
  const abs = resolve(String(repoDir || process.cwd()));
  let real = abs;
  try { real = realpathSync(abs); } catch {}
  let identity = real;
  const fastOrigin = readOriginUrlFast(real);
  if (fastOrigin) {
    identity = fastOrigin.replace(/\.git$/i, '').toLowerCase();
  } else {
    try {
      const remote = execFileSync('git', ['-C', real, 'config', '--get', 'remote.origin.url'], {
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 15000,
      }).trim();
      if (remote) {
        identity = remote.replace(/\.git$/i, '').toLowerCase();
      } else {
        const common = execFileSync('git', ['-C', real, 'rev-parse', '--path-format=absolute', '--git-common-dir'], {
          encoding: 'utf-8',
          stdio: ['ignore', 'pipe', 'ignore'],
          timeout: 15000,
        }).trim();
        if (common) identity = common;
      }
    } catch {}
  }
  return createHash('sha256').update(identity).digest('hex').slice(0, 16);
}

/** Path to a repository's `facts.jsonl` store. */
export function projectMemoryPath(repoDir, { baseDir = '' } = {}) {
  const root = baseDir || process.env.STARLING_PROJECT_MEMORY_DIR || join(homedir(), '.starling', 'projects');
  return join(root, projectRepoHash(repoDir), 'facts.jsonl');
}

/** Load project-scoped verified facts from `facts.jsonl`, optionally filtered by kind. */
export function loadProjectFacts(repoDir, { kinds = null, max = 50, baseDir = '' } = {}) {
  const file = projectMemoryPath(repoDir, { baseDir });
  if (!existsSync(file)) return [];
  const allowed = Array.isArray(kinds) && kinds.length
    ? new Set(kinds.map(normalizeKind))
    : null;
  const rows = [];
  const raw = readFileSync(file, 'utf-8');
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line);
      if (!parsed || typeof parsed !== 'object' || !parsed.claim) continue;
      if (allowed && !allowed.has(parsed.kind)) continue;
      rows.push(parsed);
    } catch {
      // Ignore malformed trailing lines rather than breaking startup.
    }
  }
  return max > 0 ? rows.slice(-max) : rows;
}

/**
 * Promote a verified fact into the repository's cross-swarm memory store.
 * Deduplicates by `(kind, normalizedClaim)` and writes atomically via temp+rename.
 */
export function promoteFact(repoDir, fact = {}, { baseDir = '' } = {}) {
  const kind = normalizeKind(fact.kind || 'FINDING');
  const claim = cleanOneLine(fact.claim);
  if (!claim) throw new Error('promoteFact requires a non-empty claim');
  const evidence = cleanOneLine(fact.evidence);
  if (kind !== 'GRAVEYARD' && !evidence) {
    throw new Error(`promoteFact(${kind}) requires evidence (path, test, log, or sha)`);
  }
  const file = projectMemoryPath(repoDir, { baseDir });
  const existing = loadProjectFacts(repoDir, { max: 0, baseDir });
  const dedupKey = normalizedClaimKey(kind, claim);
  const prior = existing.find(item => item.dedupKey === dedupKey);
  if (prior) {
    return { promoted: false, duplicate: true, record: prior, file };
  }
  const record = {
    id: `fact-${dedupKey}`,
    dedupKey,
    kind,
    claim,
    evidence,
    doubt: cleanOneLine(fact.doubt),
    sourceSwarm: cleanOneLine(fact.sourceSwarm),
    sourceThread: cleanOneLine(fact.sourceThread).replace(/^#/, ''),
    verdictRef: cleanOneLine(fact.verdictRef),
    sha: cleanOneLine(fact.sha),
    createdAt: fact.createdAt || new Date().toISOString(),
  };
  mkdirSync(dirname(file), { recursive: true });
  const nextText = [...existing, record].map(r => JSON.stringify(r)).join('\n') + '\n';
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, nextText, 'utf-8');
  renameSync(tmp, file);
  return { promoted: true, duplicate: false, record, file };
}

/** Format project memory facts as a compact epistemic context packet for `--with-library`. */
export function formatProjectMemoryPacket(facts, { max = 20 } = {}) {
  const list = Array.isArray(facts) ? facts.slice(-max) : [];
  if (!list.length) {
    return '[project-domain-memory: 0 cross-swarm verified facts]';
  }
  const header = `[project-domain-memory: ${list.length} cross-swarm verified fact${list.length === 1 ? '' : 's'}]`;
  const lines = list.map(f => [
    `- [${f.kind}]`,
    f.claim,
    f.evidence ? `| Evidence: ${f.evidence}` : '',
    f.doubt ? `| Doubt: ${f.doubt}` : '',
  ].filter(Boolean).join(' '));
  return [header, ...lines].join('\n');
}

/**
 * Idempotently inject or refresh the cross-swarm domain memory section inside `PROJECT_ROOM.md`.
 * Prioritizes DATA_GOTCHA, POSITIVE_CONTROL, NULL_RESULT, and GRAVEYARD entries.
 */
export function seedProjectRoom(roomFile, facts, { max = 15 } = {}) {
  const list = Array.isArray(facts) ? facts : [];
  if (!list.length || !existsSync(roomFile)) return { updated: false, count: 0 };
  const priority = { DATA_GOTCHA: 0, POSITIVE_CONTROL: 1, NULL_RESULT: 2, GRAVEYARD: 3, FINDING: 4 };
  const sorted = [...list]
    .sort((a, b) => (priority[a.kind] ?? 9) - (priority[b.kind] ?? 9))
    .slice(0, max);
  const blockLines = [
    MEMORY_START,
    '## Cross-Swarm Verified Domain Memory (Auto-Seeded)',
    '',
    ...sorted.map(f => `- **[${f.kind}]** ${f.claim}${f.evidence ? ` *(evidence: ${f.evidence})*` : ''}`),
    MEMORY_END,
  ];
  const block = blockLines.join('\n');
  const current = readFileSync(roomFile, 'utf-8');
  let next;
  const startIdx = current.indexOf(MEMORY_START);
  const endIdx = current.indexOf(MEMORY_END);
  if (startIdx >= 0 && endIdx > startIdx) {
    next = current.slice(0, startIdx) + block + current.slice(endIdx + MEMORY_END.length);
  } else {
    next = `${current.trimEnd()}\n\n${block}\n`;
  }
  if (next === current) return { updated: false, count: sorted.length };
  writeFileSync(roomFile, next, 'utf-8');
  return { updated: true, count: sorted.length };
}
