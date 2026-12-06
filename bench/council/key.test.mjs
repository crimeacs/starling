// The council bench's answer key matches its patch files, the bench carries no machine-specific or internal
// text, and scrubbing that text out (build.mjs scrubPatch) changed nothing a patch does when applied.
// Run: node bench/council/key.test.mjs            (fast: key against files, private text, scrubPatch rules)
//      node bench/council/key.test.mjs --history  (also rebuilds the bench from git history: a few hundred git
//                                                  calls, minutes on a loaded machine, so not part of verify)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRIVATE, generate, scrubPatch } from './build.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const sha256 = text => createHash('sha256').update(text).digest('hex');
const read = name => readFileSync(join(here, name), 'utf8');

// 1. Key and files agree, both ways.
const key = JSON.parse(read('answer-key.json'));
const onDisk = readdirSync(join(here, 'variants')).filter(f => f.endsWith('.patch')).map(f => f.slice(0, -6)).sort();
assert.deepEqual(key.variants.map(v => v.id).sort(), onDisk, 'every patch file has one key entry and every key entry a file');
for (const v of key.variants) {
  assert.equal(sha256(read(`variants/${v.id}.patch`)), v.patch_sha256, `${v.id}: patch_sha256 in answer-key.json does not match the file`);
}
assert.equal(key.variants.length, 42);
assert.equal(key.variants.filter(v => v.kind === 'clean').length, 14);
assert.equal(key.variants.filter(v => v.kind === 'plant' && v.defect?.file && v.defect.line > 0).length, 28);

// 2. No file of the bench names a home folder, the internal project, or a per-user session temp folder.
function walk(dir) {
  return readdirSync(dir).flatMap(name => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === 'runs' ? [] : walk(p);
    return [p];
  });
}
const hits = [];
for (const file of walk(here)) {
  readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    if (PRIVATE.some(re => re.test(line))) hits.push(`${relative(repo, file)}:${i + 1}: ${line.trim().slice(0, 100)}`);
  });
}
assert.deepEqual(hits, [], `private text in the bench:\n${hits.join('\n')}`);

// 3. scrubPatch: what it cuts, what it keeps, what it refuses. Private text is assembled here, never written out.
const HOME = ['', 'Users', 'someone', 'proj'].join('/');
const hunk = (header, body) => ['diff --git a/f b/f', '--- a/f', '+++ b/f', header, ...body, ''].join('\n');
const ctx = n => Array.from({ length: n }, (_, i) => ` line ${i + 1}`);
// Leading context: the private line and the context before it go; the start moves down, the counts shrink.
assert.equal(
  scrubPatch(hunk('@@ -10,7 +10,7 @@ fn()', [' a', ` see ${HOME}/x`, ' b', '-old', '+new', ' c', ' d', ' e'])),
  hunk('@@ -12,5 +12,5 @@ fn()', [' b', '-old', '+new', ' c', ' d', ' e']),
);
// Trailing context: the private line and the context after it go; the start stays.
assert.equal(
  scrubPatch(hunk('@@ -10,7 +10,7 @@', [' a', ' b', ' c', '-old', '+new', ' d', ` see ${HOME}/x`, ' e'])),
  hunk('@@ -10,5 +10,5 @@', [' a', ' b', ' c', '-old', '+new', ' d']),
);
// The section text after the second @@ is dropped when private; the lines are untouched.
assert.equal(
  scrubPatch(hunk(`@@ -1,3 +1,3 @@ Run from ${HOME}:`, [' a', '-old', '+new', ' b'])),
  hunk('@@ -1,3 +1,3 @@', [' a', '-old', '+new', ' b']),
);
// A patch with nothing private comes back byte for byte, a count-less header included.
const plain = hunk('@@ -1 +1 @@', ['-old', '+new']) + hunk('@@ -3,7 +3,8 @@ keep me', [...ctx(3), '+added', ...ctx(4)]);
assert.equal(scrubPatch(plain), plain);
// Refused: a private changed line, one between two changes, and a cut that leaves no context on that side.
assert.throws(() => scrubPatch(hunk('@@ -1,3 +1,3 @@', [' a', '-old', `+new ${HOME}/x`, ' b'])), /changed lines/);
assert.throws(() => scrubPatch(hunk('@@ -1,5 +1,5 @@', [' a', '-o1', '+n1', ` ${HOME}/x`, '-o2', '+n2', ' b'])), /changed lines/);
assert.throws(() => scrubPatch(hunk('@@ -1,3 +1,3 @@', [` ${HOME}/x`, '-old', '+new', ' b'])), /no leading context/);
assert.throws(() => scrubPatch(hunk('@@ -1,3 +1,3 @@', [' a', '-old', '+new', ` ${HOME}/x`])), /no trailing context/);

// 4. --history, with the history the bench was cut from: rebuilding gives the committed bytes, and every
//    scrubbed patch yields the same tree as the unscrubbed one (a clean variant: the shipped commit's tree).
const git = (args, opts = {}) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['pipe', 'pipe', 'pipe'], ...opts });
const commits = [...new Set(key.variants.flatMap(v => [v.base_commit, v.source_commit]))];
const wantHistory = process.argv.includes('--history');
const haveHistory = wantHistory && commits.every(c => { try { git(['cat-file', '-e', `${c}^{commit}`]); return true; } catch { return false; } });
let historyNote = wantHistory
  ? 'history checks SKIPPED (this checkout does not have the commits the bench was cut from)'
  : 'history checks not asked for: run with --history';
if (haveHistory) {
  const built = generate();
  assert.equal(JSON.stringify(built.answerKey, null, 2) + '\n', read('answer-key.json'), 'answer-key.json is what build.mjs builds');
  assert.equal(JSON.stringify(built.cases, null, 2) + '\n', read('cases.json'), 'cases.json is what build.mjs builds');
  for (const [id, patch] of built.patches) assert.equal(patch, read(`variants/${id}.patch`), `${id}.patch is what build.mjs builds`);

  const tmp = mkdtempSync(join(tmpdir(), 'council-key-'));
  const treeOf = (base, patch) => {
    const env = { ...process.env, GIT_INDEX_FILE: join(tmp, 'index') };
    git(['read-tree', base], { env });
    git(['apply', '--cached', '--whitespace=nowarn', '-'], { env, input: patch });
    return git(['write-tree'], { env }).trim();
  };
  let scrubbed = 0;
  try {
    for (const v of key.variants) {
      const raw = built.raw.get(v.id), patch = built.patches.get(v.id);
      if (raw === patch) continue;
      scrubbed++;
      const tree = treeOf(v.base_commit, patch);
      assert.equal(tree, treeOf(v.base_commit, raw), `${v.id}: the scrubbed patch gives another tree than the unscrubbed one`);
      if (v.kind === 'clean') assert.equal(tree, git(['rev-parse', `${v.source_commit}^{tree}`]).trim(), `${v.id}: clean variant is not the shipped commit`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  historyNote = `rebuilt byte for byte; ${scrubbed} scrubbed patches give the same tree as unscrubbed`;
}
console.log(`COUNCIL_BENCH_KEY_OK (${key.variants.length} patches match the key; ${historyNote})`);
