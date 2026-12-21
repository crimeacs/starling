/**
 * Append-Only Fragment Ledgers & Deterministic Compiler (Starling Epistemic Research OS).
 *
 * Eliminates shared-index merge conflicts (LOG.md, SOURCES.md, README.md, CHANGELOG.md):
 * birds drop immutable fragments under `.starling/ledger/<kind>/<id>.(json|md)` instead of
 * editing root tables directly; `compileLedgers()` deterministically compiles them on merge.
 */
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';

export const LEDGER_DIR = '.starling/ledger';
export const LEDGER_CONFIG = '.starling/ledger/config.json';

const KIND_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

function assertKind(kind) {
  const k = String(kind || '').trim().toLowerCase();
  if (!KIND_RE.test(k)) throw new RangeError(`Invalid ledger kind "${kind}" (use lowercase a-z, 0-9, -, _)`);
  return k;
}

function assertId(id) {
  const s = String(id || '').trim();
  if (!ID_RE.test(s) || s.includes('..')) throw new RangeError(`Invalid ledger fragment id "${id}"`);
  return s;
}

function realPathOrResolve(p) {
  try { return realpathSync(p); } catch { return resolve(p); }
}

function assertNoSymlinkEscape(absRoot, fullPath) {
  const realRoot = realPathOrResolve(absRoot);
  const relBack = relative(absRoot, fullPath);
  const segments = relBack.split(/[\\/]/).filter(Boolean);
  let cur = absRoot;
  for (const seg of segments) {
    cur = join(cur, seg);
    if (!existsSync(cur)) break;
    const st = lstatSync(cur);
    if (st.isSymbolicLink()) {
      throw new RangeError(`Ledger path must not traverse or target a symlink: "${relBack}"`);
    }
    const realCur = realPathOrResolve(cur);
    if (realCur !== realRoot && !realCur.startsWith(`${realRoot}/`) && !realCur.startsWith(`${realRoot}\\`)) {
      throw new RangeError(`Ledger path escapes repo root via symlink: "${relBack}"`);
    }
  }
}

function safeTargetPath(root, rel) {
  const clean = String(rel || '').trim();
  if (!clean || isAbsolute(clean) || clean.includes('\0')) {
    throw new RangeError(`Unsafe ledger target path: "${rel}"`);
  }
  const absRoot = resolve(root);
  const full = resolve(absRoot, clean);
  const relBack = relative(absRoot, full);
  if (!relBack || relBack.startsWith('..') || isAbsolute(relBack)) {
    throw new RangeError(`Ledger target escapes repo root: "${rel}"`);
  }
  const normRel = relBack.replace(/\\/g, '/');
  if (normRel.split('/').some(seg => seg === '.git' || seg === '.flight')) {
    throw new RangeError(`Ledger target cannot write inside protected directory: "${rel}"`);
  }
  assertNoSymlinkEscape(absRoot, full);
  return { rel: normRel, full };
}

export function loadLedgerConfig(root = process.cwd()) {
  const file = join(resolve(root), LEDGER_CONFIG);
  if (!existsSync(file)) return { version: 1, ledgers: {} };
  const parsed = JSON.parse(readFileSync(file, 'utf-8'));
  if (!parsed || typeof parsed !== 'object' || typeof parsed.ledgers !== 'object') {
    throw new Error(`Invalid ledger config at ${file}`);
  }
  return parsed;
}

/** Return the list of relative target file paths declared in `.starling/ledger/config.json`. */
export function declaredLedgerTargets({ root = process.cwd() } = {}) {
  const cfg = loadLedgerConfig(root);
  const targets = [];
  for (const spec of Object.values(cfg.ledgers || {})) {
    if (spec?.targetFile) {
      targets.push(safeTargetPath(root, spec.targetFile).rel);
    }
  }
  return [...new Set(targets)].sort();
}

/**
 * Add an immutable fragment file under `.starling/ledger/<kind>/<id>.(json|md)`.
 * Refuses to overwrite an existing fragment id.
 */
export function addLedgerFragment({ root = process.cwd(), kind, filePath, id = '' } = {}) {
  const repoRoot = resolve(root);
  const k = assertKind(kind);
  const srcRaw = String(filePath || '').trim();
  if (!srcRaw) throw new Error('addLedgerFragment requires --file <fragment.json|md>');
  const src = isAbsolute(srcRaw) ? resolve(srcRaw) : resolve(repoRoot, srcRaw);
  if (!existsSync(src) || !statSync(src).isFile()) {
    throw new Error(`Fragment file not found: ${srcRaw}`);
  }
  const ext = extname(src).toLowerCase();
  if (ext !== '.json' && ext !== '.md') {
    throw new Error(`Unsupported fragment extension "${ext}" (expected .json or .md)`);
  }
  const raw = readFileSync(src, 'utf-8');
  let normalized = raw;
  if (ext === '.json') {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('JSON ledger fragment must be a JSON object');
    }
    normalized = JSON.stringify(parsed, null, 2) + '\n';
  } else if (!normalized.endsWith('\n')) {
    normalized += '\n';
  }
  const fragId = assertId(id || basename(src, ext));
  const destDir = join(repoRoot, LEDGER_DIR, k);
  const dest = join(destDir, `${fragId}${ext}`);
  assertNoSymlinkEscape(repoRoot, dest);
  if (existsSync(dest)) {
    throw new Error(`Ledger fragment already exists (immutable): ${relative(repoRoot, dest)}`);
  }
  mkdirSync(destDir, { recursive: true });
  writeFileSync(dest, normalized, 'utf-8');
  const sha256 = createHash('sha256').update(normalized).digest('hex');
  return {
    ok: true,
    kind: k,
    id: fragId,
    fragmentPath: relative(repoRoot, dest).replace(/\\/g, '/'),
    sha256,
  };
}

function readFragmentsForKind(root, kind) {
  const absRoot = resolve(root);
  const dir = join(absRoot, LEDGER_DIR, kind);
  if (!existsSync(dir)) return [];
  assertNoSymlinkEscape(absRoot, dir);
  const entries = readdirSync(dir)
    .filter(name => (name.endsWith('.json') || name.endsWith('.md')) && !name.startsWith('.'))
    .sort();
  return entries.map(name => {
    const full = join(dir, name);
    const st = lstatSync(full);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new RangeError(`Ledger fragment must be a regular non-symlink file: ${name}`);
    }
    assertNoSymlinkEscape(absRoot, full);
    const ext = extname(name).toLowerCase();
    const id = basename(name, ext);
    const raw = readFileSync(full, 'utf-8');
    const data = ext === '.json' ? JSON.parse(raw) : { id, text: raw.trim() };
    return { id, file: name, ext, data, raw };
  });
}

function escapeCell(v) {
  return String(v ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

function renderFragments(kind, fragments, spec = {}) {
  const sortBy = spec.sortBy || 'id';
  const sorted = [...fragments].sort((a, b) => {
    const av = String(a.data?.[sortBy] ?? a.id);
    const bv = String(b.data?.[sortBy] ?? b.id);
    return av.localeCompare(bv) || a.file.localeCompare(b.file);
  });
  const format = spec.format || (Array.isArray(spec.columns) && spec.columns.length ? 'markdown-table' : 'markdown-list');
  if (format === 'markdown-table') {
    const cols = Array.isArray(spec.columns) && spec.columns.length
      ? spec.columns
      : [...new Set(sorted.flatMap(f => Object.keys(f.data || {})))];
    const header = `| ${cols.join(' | ')} |`;
    const sep = `| ${cols.map(() => '---').join(' | ')} |`;
    const rows = sorted.map(f => `| ${cols.map(c => escapeCell(f.data?.[c] ?? (c === 'id' ? f.id : ''))).join(' | ')} |`);
    return [header, sep, ...rows].join('\n');
  }
  return sorted.map(f => {
    if (f.ext === '.md') return `- **${f.id}**: ${f.raw.trim().replace(/\r?\n/g, ' ')}`;
    const summary = f.data.summary || f.data.title || f.data.claim || JSON.stringify(f.data);
    return `- **${f.id}**: ${String(summary).replace(/\r?\n/g, ' ').trim()}`;
  }).join('\n');
}

function spliceMarkerBlock(existing, kind, rendered) {
  const start = `<!-- starling:ledger:${kind}:start -->`;
  const end = `<!-- starling:ledger:${kind}:end -->`;
  const block = `${start}\n${rendered}\n${end}`;
  const sIdx = existing.indexOf(start);
  const eIdx = existing.indexOf(end);
  if (sIdx >= 0 && eIdx > sIdx) {
    return existing.slice(0, sIdx) + block + existing.slice(eIdx + end.length);
  }
  if (!existing.trim()) return `${block}\n`;
  return `${existing.trimEnd()}\n\n${block}\n`;
}

/**
 * Deterministically compile all (or selected) fragment ledgers into their configured target files.
 */
export function compileLedgers({ root = process.cwd(), kinds = null } = {}) {
  const repoRoot = resolve(root);
  const cfg = loadLedgerConfig(repoRoot);
  const ledgerRoot = join(repoRoot, LEDGER_DIR);
  const discovered = new Set(Object.keys(cfg.ledgers || {}));
  if (existsSync(ledgerRoot)) {
    for (const entry of readdirSync(ledgerRoot, { withFileTypes: true })) {
      if (entry.isDirectory() && KIND_RE.test(entry.name)) discovered.add(entry.name);
    }
  }
  const selected = Array.isArray(kinds) && kinds.length
    ? kinds.map(assertKind)
    : [...discovered].sort();

  const compiled = [];
  for (const kind of selected) {
    const spec = cfg.ledgers?.[kind] || { targetFile: `${kind.toUpperCase()}.md`, format: 'markdown-list' };
    const { rel, full } = safeTargetPath(repoRoot, spec.targetFile);
    const fragments = readFragmentsForKind(repoRoot, kind);
    const rendered = renderFragments(kind, fragments, spec);
    const prev = existsSync(full) ? readFileSync(full, 'utf-8') : '';
    const next = spliceMarkerBlock(prev, kind, rendered);
    const updated = next !== prev;
    if (updated) {
      mkdirSync(dirname(full), { recursive: true });
      const tmp = `${full}.${process.pid}.${Date.now()}.tmp`;
      writeFileSync(tmp, next, 'utf-8');
      renameSync(tmp, full);
    }
    compiled.push({
      kind,
      targetFile: rel,
      count: fragments.length,
      updated,
      sha256: createHash('sha256').update(next).digest('hex'),
    });
  }
  return { ok: true, compiled };
}

/** Inspect fragment counts and whether compiled target files match deterministic output. */
export function ledgerStatus({ root = process.cwd() } = {}) {
  const repoRoot = resolve(root);
  const cfg = loadLedgerConfig(repoRoot);
  const ledgerRoot = join(repoRoot, LEDGER_DIR);
  const kinds = new Set(Object.keys(cfg.ledgers || {}));
  if (existsSync(ledgerRoot)) {
    for (const entry of readdirSync(ledgerRoot, { withFileTypes: true })) {
      if (entry.isDirectory() && KIND_RE.test(entry.name)) kinds.add(entry.name);
    }
  }
  const items = [...kinds].sort().map(kind => {
    const spec = cfg.ledgers?.[kind] || { targetFile: `${kind.toUpperCase()}.md`, format: 'markdown-list' };
    const { rel, full } = safeTargetPath(repoRoot, spec.targetFile);
    const fragments = readFragmentsForKind(repoRoot, kind);
    const rendered = renderFragments(kind, fragments, spec);
    const prev = existsSync(full) ? readFileSync(full, 'utf-8') : '';
    const expected = spliceMarkerBlock(prev, kind, rendered);
    return {
      kind,
      targetFile: rel,
      fragments: fragments.length,
      inSync: existsSync(full) && prev === expected,
    };
  });
  return { ok: true, ledgers: items };
}
