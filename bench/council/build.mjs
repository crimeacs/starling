#!/usr/bin/env node
// Builds the planted-mistake benchmark from spec.mjs: one patch per variant (clean + 2 plants per case),
// opaque variant ids, the public case list, and the answer key. Deterministic: rerunning gives the same bytes.
// Each patch is scrubbed of text that names one machine or an internal project (scrubPatch) before it is
// hashed; bench/council/key.test.mjs checks the files against the key and that scrubbing changed no result.
// Usage: node bench/council/build.mjs [--repo <starling checkout with full history>]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CASES } from './spec.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const argRepo = process.argv.indexOf('--repo');
const repo = argRepo > 0 ? process.argv[argRepo + 1] : join(here, '..', '..');
const SALT = 'council-bench-2026-12-05';
const git = (args, opts = {}) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', maxBuffer: 64 << 20, ...opts });

export const variantId = (caseId, kind, index) =>
  'v' + createHash('sha256').update(`${SALT}:${caseId}:${kind}:${index}`).digest('hex').slice(0, 6);
// Split by case (the grouping unit), fixed before any run: odd-numbered cases are dev, even are test.
export const splitOf = caseId => (Number(caseId.slice(1)) % 2 ? 'dev' : 'test');

// Text a public tree must not carry: a home folder, an internal project name, a per-user session temp folder.
// The name is assembled here so this file does not carry it either.
export const PRIVATE = [
  /\/(?:Users|home)\/(?!Shared\/)[A-Za-z0-9._-]+\//,
  new RegExp(['Fore', 'syn'].join(''), 'i'),
  /\/private\/tmp\/claude-\d+\//,
];
const isPrivate = line => PRIVATE.some(re => re.test(line));

/**
 * Remove private text from a unified diff without changing what it does when applied.
 * - Text after a hunk header's second "@@" (the enclosing section, ignored by git apply) is dropped.
 * - A private context line in a hunk's leading context is cut together with the context before it, and one in
 *   the trailing context with the context after it; the header's line numbers and counts are corrected.
 * A private added or removed line, a private line between two changes, or a cut that would leave a hunk with
 * no context on that side cannot be scrubbed safely: that throws, and the case needs another commit.
 */
export function scrubPatch(patch) {
  const lines = patch.split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const head = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/.exec(lines[i]);
    if (!head) {
      if (isPrivate(lines[i])) throw new Error(`private text outside a hunk: ${lines[i].slice(0, 80)}`);
      out.push(lines[i]);
      continue;
    }
    let [, oldStart, oldCount = '1', newStart, newCount = '1', section] = head;
    [oldStart, oldCount, newStart, newCount] = [oldStart, oldCount, newStart, newCount].map(Number);
    let body = [];
    let seenOld = 0, seenNew = 0, j = i + 1;
    // A hunk's body is exactly the lines its counts announce ("\ No newline" markers ride along).
    for (; j < lines.length && (seenOld < oldCount || seenNew < newCount || lines[j].startsWith('\\')); j++) {
      const c = lines[j][0];
      if (c === ' ' || lines[j] === '') { seenOld++; seenNew++; }
      else if (c === '-') seenOld++;
      else if (c === '+') seenNew++;
      else if (c !== '\\') throw new Error(`unexpected line in hunk: ${lines[j].slice(0, 80)}`);
      body.push(lines[j]);
    }
    const changed = body.map((l, k) => (l[0] === '+' || l[0] === '-' ? k : -1)).filter(k => k >= 0);
    const first = changed[0], last = changed.at(-1);
    const bad = body.map((l, k) => (isPrivate(l) ? k : -1)).filter(k => k >= 0);
    for (const k of bad) if (k >= first && k <= last) throw new Error(`private text in or between changed lines: ${body[k].slice(0, 80)}`);
    const cutHead = Math.max(-1, ...bad.filter(k => k < first)) + 1;        // lines to drop from the top
    const tailFrom = Math.min(body.length, ...bad.filter(k => k > last));   // first line to drop at the bottom
    if (cutHead && cutHead >= first) throw new Error('scrubbing would leave no leading context');
    if (tailFrom < body.length && tailFrom <= last + 1) throw new Error('scrubbing would leave no trailing context');
    const dropped = body.length - tailFrom;
    // An untouched hunk keeps its header byte for byte.
    if (!cutHead && !dropped && !isPrivate(section)) { out.push(lines[i], ...body); i = j - 1; continue; }
    body = body.slice(cutHead, tailFrom);
    oldStart += cutHead; newStart += cutHead;
    oldCount -= cutHead + dropped; newCount -= cutHead + dropped;
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@${isPrivate(section) ? '' : section}`, ...body);
    i = j - 1;
  }
  return out.join('\n');
}

function plantedPatch(c, base, plant) {
  const post = git(['show', `${c.commit}:${plant.file}`]);
  const at = post.indexOf(plant.find);
  if (at < 0 || post.indexOf(plant.find, at + 1) >= 0) throw new Error(`${c.id}: plant find must occur exactly once in ${plant.file}`);
  const mutated = post.slice(0, at) + plant.replace + post.slice(at + plant.find.length);
  const line = post.slice(0, at).split('\n').length;
  const blob = git(['hash-object', '-w', '--stdin'], { input: mutated }).trim();
  const tmp = mkdtempSync(join(tmpdir(), 'council-idx-'));
  const env = { ...process.env, GIT_INDEX_FILE: join(tmp, 'index') };
  try {
    git(['read-tree', c.commit], { env });
    git(['update-index', '--cacheinfo', `100644,${blob},${plant.file}`], { env });
    const tree = git(['write-tree'], { env }).trim();
    return { patch: git(['diff', '--no-color', '--full-index', base, tree]), line };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** Everything the bench is made of, from git history: nothing is written. `raw` is the patch before scrubbing. */
export function generate() {
  const key = [], cases = [], patches = new Map(), raw = new Map();
  for (const c of CASES) {
    const base = git(['rev-parse', `${c.commit}^`]).trim();
    const commit = git(['rev-parse', c.commit]).trim();
    const files = git(['show', '--name-only', '--format=', c.commit]).trim().split('\n').filter(Boolean);
    cases.push({ id: c.id, bug: c.bug, base, task: c.task, author: c.author, tests: c.tests, split: splitOf(c.id) });
    const clean = git(['diff', '--no-color', '--full-index', base, commit]);
    const variants = [{ kind: 'clean', index: 0, patch: clean }];
    c.plants.forEach((plant, i) => {
      const { patch, line } = plantedPatch(c, base, plant);
      if (patch === clean) throw new Error(`${c.id} plant ${i + 1} changed nothing`);
      variants.push({ kind: 'plant', index: i + 1, patch, defect: { file: plant.file, line, what: plant.defect } });
    });
    for (const v of variants) {
      const id = variantId(c.id, v.kind, v.index);
      const patch = scrubPatch(v.patch);
      raw.set(id, v.patch);
      patches.set(id, patch);
      key.push({
        id, case: c.id, bug: c.bug, kind: v.kind, plant_index: v.index || null, defect: v.defect || null,
        source_commit: commit, base_commit: base, files, split: splitOf(c.id),
        patch_sha256: createHash('sha256').update(patch).digest('hex'),
      });
    }
  }
  const answerKey = {
    built_from: 'bench/council/spec.mjs', salt: SALT,
    note: 'Ground truth by construction: clean = the real commit diff as shipped; plant = the same diff with exactly one planted defect. Clean variants are shipped code, not proven bug-free: a clean variant judged REJECT is adjudicated by hand. Patches are scrubbed of machine-specific text in context lines and hunk headers only (build.mjs scrubPatch); no added or removed line differs from the commit.',
    variants: key,
  };
  return { cases, answerKey, patches, raw };
}

export function build() {
  const { cases, answerKey, patches } = generate();
  const outDir = join(here, 'variants');
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  for (const [id, patch] of patches) writeFileSync(join(outDir, `${id}.patch`), patch);
  writeFileSync(join(here, 'cases.json'), JSON.stringify(cases, null, 2) + '\n');
  writeFileSync(join(here, 'answer-key.json'), JSON.stringify(answerKey, null, 2) + '\n');
  return { cases: cases.length, variants: answerKey.variants.length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(JSON.stringify(build()));
