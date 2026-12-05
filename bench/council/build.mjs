#!/usr/bin/env node
// Builds the planted-mistake benchmark from spec.mjs: one patch per variant (clean + 2 plants per case),
// opaque variant ids, the public case list, and the answer key. Deterministic: rerunning gives the same bytes.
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

export function build() {
  const outDir = join(here, 'variants');
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const key = [], cases = [];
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
      writeFileSync(join(outDir, `${id}.patch`), v.patch);
      key.push({
        id, case: c.id, bug: c.bug, kind: v.kind, plant_index: v.index || null, defect: v.defect || null,
        source_commit: commit, base_commit: base, files, split: splitOf(c.id),
        patch_sha256: createHash('sha256').update(v.patch).digest('hex'),
      });
    }
  }
  writeFileSync(join(here, 'cases.json'), JSON.stringify(cases, null, 2) + '\n');
  writeFileSync(join(here, 'answer-key.json'), JSON.stringify({
    built_from: 'bench/council/spec.mjs', salt: SALT,
    note: 'Ground truth by construction: clean = the real commit diff as shipped; plant = the same diff with exactly one planted defect. Clean variants are shipped code, not proven bug-free: a clean variant judged REJECT is adjudicated by hand.',
    variants: key,
  }, null, 2) + '\n');
  return { cases: cases.length, variants: key.length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(JSON.stringify(build()));
