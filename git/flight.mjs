#!/usr/bin/env node
/**
 * Git-native flight: every bird works on its own branch in its own worktree, commits there, and reaches
 * main only through an approved merge. The root checkout stays on main and is what the bridge runs from.
 *
 *   bird branch   bird/<handle>
 *   bird worktree <root>/.worktrees/<handle>   (ignored by the root checkout)
 *
 * Rules the module enforces (each refusal names the fix):
 *  - The root checkout must be on main, so the stage and bridge always run merged code.
 *  - A merge needs an approver who is not the bird itself, and pins the exact commit that was reviewed:
 *    if the branch moved after review, the merge is refused.
 *  - Conflicts are never resolved on main. A conflicting bird merges main into its own branch inside its
 *    own worktree, resolves, commits, and asks for review again.
 *  - A bird with uncommitted work cannot be merged or dropped (unless dropped with force).
 *  - One merge at a time (lock file in the git dir).
 *
 * Library: ensureBirdWorktree, birdStatus, reviewBird, mergeBird, dropBird, requestCommit, applyCommitRequests.
 * CLI:     node git/flight.mjs <start|status|review|merge|drop|request-commit|apply> ...   (./starling git ... wraps these)
 */
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileLedgers, declaredLedgerTargets, LEDGER_DIR } from './ledger.mjs';

export const WORKTREE_DIR = '.worktrees';
export const BRANCH_PREFIX = 'bird/';
const GIT_TIMEOUT_MS = 20000;

// Never let git block on a prompt or an editor when a bird runs it unattended.
const GIT_ENV = {
  ...process.env,
  GIT_TERMINAL_PROMPT: '0',
  GIT_EDITOR: 'true',
  GIT_MERGE_AUTOEDIT: 'no',
  GIT_PAGER: 'cat',
  LC_ALL: 'C',
};

export class FlightError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function git(cwd, args, { allowFail = false, maxBuffer = 64 * 1024 * 1024 } = {}) {
  try {
    return execFileSync('git', args, {
      cwd, env: GIT_ENV, encoding: 'utf-8', timeout: GIT_TIMEOUT_MS, maxBuffer, stdio: ['ignore', 'pipe', 'pipe'],
    }).replace(/\n$/, '');
  } catch (err) {
    if (allowFail) return { failed: true, status: err.status, stdout: String(err.stdout || ''), stderr: String(err.stderr || '') };
    throw new FlightError('git', `git ${args.join(' ')} failed: ${String(err.stderr || err.message).trim()}`);
  }
}

export function normalizeHandle(handle) {
  const h = String(handle || '').trim().replace(/^@/, '').toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(h)) throw new FlightError('handle', `Bad bird handle: "${handle}" (use letters, digits, - or _)`);
  return h;
}

// git reports real paths (macOS /var -> /private/var), so compare and build paths from the real root.
function realRoot(root) {
  const r = resolve(root);
  try { return realpathSync(r); } catch { return r; }
}

/**
 * The checkout a directory belongs to: <X>/.worktrees/<h>[/...] -> <X>; anything else unchanged.
 * Swarm partitioning uses this so a bird working in its worktree still counts as a member of the swarm
 * whose directory is <X>, instead of founding a new swarm named after its worktree.
 */
export function ownerCheckout(dir) {
  const s = String(dir || '');
  const m = s.match(/^(.*?)[\\/]\.worktrees[\\/][^\\/]+(?:[\\/].*)?$/);
  return m && m[1] ? m[1] : s;
}

export function birdPaths(root, handle) {
  const h = normalizeHandle(handle);
  return { handle: h, branch: `${BRANCH_PREFIX}${h}`, path: join(realRoot(root), WORKTREE_DIR, h) };
}

function branchExists(root, branch) {
  return !git(root, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], { allowFail: true })?.failed;
}

function currentBranch(cwd) {
  const out = git(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD'], { allowFail: true });
  return typeof out === 'string' ? out : null;
}

function assertRootOnBase(root, base) {
  const b = currentBranch(root);
  if (b !== base) {
    throw new FlightError('root-branch', `The root checkout is on "${b || 'detached HEAD'}", not "${base}". The bridge runs from ${base}: switch the root back with \`git -C ${root} switch ${base}\` before starting or merging birds.`);
  }
}

function dirtyPaths(cwd) {
  const out = git(cwd, ['status', '--porcelain=v1', '--untracked-files=all']);
  return out ? out.split('\n').map(l => l.slice(3)) : [];
}

function listWorktrees(root) {
  const out = git(root, ['worktree', 'list', '--porcelain']);
  const items = [];
  let cur = null;
  for (const line of out.split('\n')) {
    if (line.startsWith('worktree ')) { cur = { path: line.slice(9) }; items.push(cur); }
    else if (cur && line.startsWith('branch ')) cur.branch = line.slice(7).replace(/^refs\/heads\//, '');
    else if (cur && line === 'prunable') cur.prunable = true;
  }
  return items;
}

/** Make sure `.worktrees/` is ignored by the root checkout, so bird trees never show up as root changes. */
export function ensureIgnored(root) {
  const file = join(root, '.gitignore');
  const text = existsSync(file) ? readFileSync(file, 'utf-8') : '';
  if (text.split(/\r?\n/).some(l => l.trim() === `${WORKTREE_DIR}/` || l.trim() === `/${WORKTREE_DIR}/`)) return false;
  writeFileSync(file, `${text}${text && !text.endsWith('\n') ? '\n' : ''}# Bird worktrees (git/flight.mjs)\n/${WORKTREE_DIR}/\n`);
  return true;
}

/**
 * Create (or reuse) the bird's branch and worktree. Idempotent: a bird that restarts gets its tree back.
 * Returns { handle, branch, path, created, base, head }.
 */
export function ensureBirdWorktree({ root, handle, base = 'main' }) {
  root = realRoot(root);
  const p = birdPaths(root, handle);
  assertRootOnBase(root, base);
  ensureIgnored(root);
  ensureFlightExcluded(root);
  git(root, ['worktree', 'prune']);
  const existing = listWorktrees(root).find(w => resolve(w.path) === p.path);
  if (existing) {
    if (existing.branch !== p.branch) {
      throw new FlightError('worktree-branch', `${p.path} is checked out on "${existing.branch}", expected "${p.branch}".`);
    }
    return { ...p, created: false, base, head: git(p.path, ['rev-parse', 'HEAD']) };
  }
  if (existsSync(p.path)) {
    throw new FlightError('path-taken', `${p.path} exists but is not a git worktree; move it aside first.`);
  }
  const args = branchExists(root, p.branch)
    ? ['worktree', 'add', p.path, p.branch]
    : ['worktree', 'add', '-b', p.branch, p.path, base];
  git(root, args);
  return { ...p, created: true, base, head: git(p.path, ['rev-parse', 'HEAD']) };
}

/** Would merging `branch` into `base` conflict? Uses merge-tree, touches no working tree. */
export function conflictsWithBase(root, branch, base = 'main') {
  const out = git(root, ['merge-tree', '--write-tree', '--name-only', '--no-messages', base, branch], { allowFail: true });
  if (typeof out === 'string') return [];
  if (out.status === 1) {
    // First line is the tree id; the rest are conflicted paths.
    return out.stdout.trim().split('\n').slice(1).filter(Boolean);
  }
  throw new FlightError('git', `merge-tree failed: ${out.stderr.trim()}`);
}

function birdRecord(root, wt, base) {
  const handle = wt.branch.slice(BRANCH_PREFIX.length);
  const [behind, ahead] = git(root, ['rev-list', '--left-right', '--count', `${base}...${wt.branch}`]).split(/\s+/).map(Number);
  const dirty = existsSync(wt.path) ? dirtyPaths(wt.path) : [];
  const head = git(root, ['rev-parse', '--short', wt.branch]);
  const lastSubject = git(root, ['log', '-1', '--format=%s', wt.branch]);
  const lastAt = git(root, ['log', '-1', '--format=%cI', wt.branch]);
  const conflicts = ahead > 0 ? conflictsWithBase(root, wt.branch, base) : [];
  let state = 'idle';
  if (conflicts.length) state = 'conflict';
  else if (dirty.length) state = 'working';
  else if (ahead > 0) state = 'ready';
  return { handle, branch: wt.branch, path: wt.path, head, ahead, behind, dirty: dirty.length, dirtyPaths: dirty.slice(0, 20), conflicts, lastSubject, lastAt, state };
}

/** Every bird worktree with ahead/behind main, uncommitted count, conflicts and a one-word state. */
export function birdStatus({ root, base = 'main' }) {
  root = realRoot(root);
  return listWorktrees(root)
    .filter(w => w.branch?.startsWith(BRANCH_PREFIX) && !w.prunable)
    .map(w => birdRecord(root, w, base));
}

/**
 * Measure how many commits `HEAD` is behind `remote/base` (e.g. `origin/main`).
 * Returns `{ available: false }` gracefully when no remote tracking ref exists.
 */
export function upstreamDrift({ root, base = 'main', remote = 'origin', threshold = 50 } = {}) {
  root = realRoot(root || process.cwd());
  const ref = `refs/remotes/${remote}/${base}`;
  const exists = git(root, ['rev-parse', '--verify', '--quiet', ref], { allowFail: true });
  if (typeof exists !== 'string' || !exists) {
    return { available: false, remote, base, ahead: 0, behind: 0, stale: false, threshold, summary: `No remote tracking ref ${remote}/${base}` };
  }
  const counts = git(root, ['rev-list', '--left-right', '--count', `HEAD...${remote}/${base}`], { allowFail: true });
  if (typeof counts !== 'string' || !counts) {
    return { available: false, remote, base, ahead: 0, behind: 0, stale: false, threshold, summary: `Could not compare HEAD against ${remote}/${base}` };
  }
  const [ahead, behind] = counts.trim().split(/\s+/).map(n => Number(n) || 0);
  const stale = behind > threshold;
  const summary = stale
    ? `Behind ${remote}/${base} by ${behind} commits (threshold >${threshold})`
    : `Up to date with ${remote}/${base} (${behind} behind, ${ahead} ahead)`;
  return { available: true, remote, base, ahead, behind, stale, threshold, summary };
}

/** What a reviewer needs: commits, diffstat against the merge base, conflicts, and the sha to approve. */
export function reviewBird({ root, handle, base = 'main' }) {
  root = realRoot(root);
  const p = birdPaths(root, handle);
  if (!branchExists(root, p.branch)) throw new FlightError('no-branch', `No branch ${p.branch}. Start the bird with --worktree first.`);
  const mergeBase = git(root, ['merge-base', base, p.branch]);
  const sha = git(root, ['rev-parse', p.branch]);
  const commits = git(root, ['log', '--format=%h %s', `${base}..${p.branch}`]).split('\n').filter(Boolean);
  const diffstat = git(root, ['diff', '--stat', mergeBase, p.branch]);
  const files = git(root, ['diff', '--name-only', mergeBase, p.branch]).split('\n').filter(Boolean);
  const conflicts = commits.length ? conflictsWithBase(root, p.branch, base) : [];
  const dirty = existsSync(p.path) ? dirtyPaths(p.path) : [];
  return { ...p, sha, mergeBase, commits, files, diffstat, conflicts, dirty, base };
}

function withMergeLock(root, fn) {
  const gitDir = git(root, ['rev-parse', '--absolute-git-dir']);
  const lock = join(gitDir, 'starling-merge.lock');
  let fd;
  try {
    fd = openSync(lock, 'wx');
  } catch {
    const ageS = existsSync(lock) ? Math.round((Date.now() - statSync(lock).mtimeMs) / 1000) : 0;
    if (ageS > 600) { rmSync(lock, { force: true }); fd = openSync(lock, 'wx'); }
    else throw new FlightError('locked', `Another merge holds ${lock} (${ageS}s old). Retry when it finishes.`);
  }
  try {
    writeFileSync(lock, String(process.pid));
    return fn();
  } finally {
    closeSync(fd);
    rmSync(lock, { force: true });
  }
}

/**
 * Merge an approved bird into base with --no-ff. Required: approvedBy (not the bird), sha (the commit the
 * approver reviewed; must equal the branch head). Refuses on conflicts, uncommitted bird work, nothing to
 * merge, or a root checkout whose local edits overlap the merge. Returns { mergeCommit, files }.
 */
function blobOidOrNull(root, commit, relPath) {
  const out = git(root, ['rev-parse', '--verify', '--quiet', `${commit}:${relPath}`], { allowFail: true });
  return typeof out === 'string' && out ? out : null;
}

/**
 * Cryptographically verify from git history & tree blobs (never trusting commit trailers alone)
 * that `headSha` is a ledger-only reconciliation merge of `approvedSha` onto an ancestor of `base`,
 * with byte-for-byte identical non-ledger blobs.
 */
function verifyLedgerReconciliation({ root, headSha, approvedSha, base }) {
  const parentsLine = git(root, ['rev-list', '--parents', '-n', '1', headSha], { allowFail: true });
  if (typeof parentsLine !== 'string') return false;
  const parts = parentsLine.trim().split(/\s+/);
  if (parts.length !== 3 || parts[0] !== headSha || parts[1] !== approvedSha) return false;
  const p2 = parts[2];
  const isBaseAnc = git(root, ['merge-base', '--is-ancestor', p2, base], { allowFail: true });
  if (typeof isBaseAnc !== 'string') return false;

  const allowed = new Set(declaredLedgerTargets({ root }));
  if (!allowed.size) return false;
  // Every file differing between p2 (base) and headSha outside declared ledger targets must have
  // the exact same blob OID as in approvedSha (proving zero unreviewed non-ledger changes).
  const changedVsBase = git(root, ['diff', '--name-only', p2, headSha], { allowFail: true });
  if (typeof changedVsBase !== 'string') return false;
  for (const rel of changedVsBase.split('\n').filter(Boolean)) {
    if (allowed.has(rel)) continue;
    if (blobOidOrNull(root, headSha, rel) !== blobOidOrNull(root, approvedSha, rel)) return false;
  }
  // And every non-ledger file modified by approvedSha relative to its merge-base with p2 must
  // still have the exact same blob OID in headSha.
  const mb = git(root, ['merge-base', p2, approvedSha], { allowFail: true });
  if (typeof mb !== 'string' || !mb) return false;
  const birdFiles = git(root, ['diff', '--name-only', mb, approvedSha], { allowFail: true });
  if (typeof birdFiles !== 'string') return false;
  for (const rel of birdFiles.split('\n').filter(Boolean)) {
    if (allowed.has(rel)) continue;
    if (blobOidOrNull(root, headSha, rel) !== blobOidOrNull(root, approvedSha, rel)) return false;
  }
  return true;
}

export function mergeBird({ root, handle, approvedBy, sha, base = 'main', note = '', reconciledFrom = '' }) {
  root = realRoot(root);
  const p = birdPaths(root, handle);
  const approver = String(approvedBy || '').trim().replace(/^@/, '').toLowerCase();
  if (!approver) throw new FlightError('no-approval', `Merging ${p.branch} needs --approved-by @<lead-or-judge>.`);
  if (approver === p.handle) throw new FlightError('self-approval', `@${p.handle} cannot approve its own merge; ask the lead or an outside judge.`);
  const shaPin = sha == null ? '' : String(sha).trim();
  if (!shaPin) throw new FlightError('no-sha', `Pass --sha <commit the approver reviewed> (see review: ${p.branch} head).`);
  if (!/^[0-9a-f]{7,40}$/i.test(shaPin)) {
    throw new FlightError('bad-sha', `Approval --sha must be a 7-40 character hex commit SHA, not "${shaPin}".`);
  }
  assertRootOnBase(root, base);
  return withMergeLock(root, () => {
    const r = reviewBird({ root, handle: p.handle, base });
    const approvedSha = git(root, ['rev-parse', '--verify', '--quiet', `${shaPin}^{commit}`], { allowFail: true });
    let approvalMatches = typeof approvedSha === 'string' && approvedSha === r.sha && r.sha.startsWith(shaPin.toLowerCase());
    let reconciledApproval = false;
    if (!approvalMatches && reconciledFrom) {
      const reconPin = String(reconciledFrom).trim();
      if (!/^[0-9a-f]{7,40}$/i.test(reconPin)) {
        throw new FlightError('bad-sha', `--reconciled-from must be a 7-40 character hex commit SHA, not "${reconPin}".`);
      }
      const reconSha = git(root, ['rev-parse', '--verify', '--quiet', `${reconPin}^{commit}`], { allowFail: true });
      if (typeof approvedSha === 'string' && typeof reconSha === 'string' && reconSha === approvedSha
        && verifyLedgerReconciliation({ root, headSha: r.sha, approvedSha, base })) {
        approvalMatches = true;
        reconciledApproval = true;
      }
    }
    if (!approvalMatches) {
      throw new FlightError('moved', `${p.branch} is at ${r.sha.slice(0, 9)} but the approval was for ${shaPin.slice(0, 9)}. Review the new head and approve again.`);
    }
    if (r.dirty.length) throw new FlightError('bird-dirty', `@${p.handle} has ${r.dirty.length} uncommitted change(s) in ${p.path}; commit or discard them first.`);
    if (!r.commits.length) throw new FlightError('nothing', `${p.branch} has no commits beyond ${base}.`);
    if (r.conflicts.length) {
      throw new FlightError('conflict', `${p.branch} conflicts with ${base} in: ${r.conflicts.join(', ')}. In the bird's worktree run \`git merge ${base}\`, resolve, commit, then get the new head approved.`);
    }
    const rootDirty = new Set(dirtyPaths(root));
    const overlap = r.files.filter(f => rootDirty.has(f));
    if (overlap.length) {
      throw new FlightError('root-dirty', `The root checkout has uncommitted edits to ${overlap.join(', ')}, which this merge changes. Commit or move those edits first.`);
    }
    const msg = [
      `merge ${p.branch}: ${r.commits.length} commit(s) from @${p.handle}`,
      '',
      ...(note ? [note, ''] : []),
      `Bird: @${p.handle}`,
      `Approved-by: @${approver}`,
      `Reviewed-sha: ${reconciledApproval && typeof approvedSha === 'string' ? approvedSha : r.sha}`,
      ...(reconciledApproval ? [`Reconciled-head: ${r.sha}`] : []),
    ].join('\n');
    const res = git(root, ['merge', '--no-ff', '--no-edit', '-m', msg, p.branch], { allowFail: true });
    if (typeof res !== 'string') {
      git(root, ['merge', '--abort'], { allowFail: true });
      throw new FlightError('merge-failed', `git merge refused and was aborted: ${(res.stderr || res.stdout).trim()}`);
    }
    // Deterministically compile append-only ledger fragments when touched by the merged branch.
    let compiledLedgers = [];
    if (r.files.some(f => f.startsWith(`${LEDGER_DIR}/`))) {
      const comp = compileLedgers({ root });
      const updatedTargets = comp.compiled.filter(c => c.updated).map(c => c.targetFile);
      if (updatedTargets.length) {
        git(root, ['add', '--', ...updatedTargets]);
        git(root, ['commit', '--amend', '--no-edit']);
      }
      compiledLedgers = comp.compiled;
    }
    return {
      ...p,
      mergeCommit: git(root, ['rev-parse', 'HEAD']),
      files: r.files,
      commits: r.commits,
      approvedBy: approver,
      ...(compiledLedgers.length ? { compiledLedgers } : {}),
    };
  });
}

function fileSha256OrNull(absPath) {
  if (!existsSync(absPath)) return null;
  const st = lstatSync(absPath);
  if (!st.isFile()) return null;
  return createHash('sha256').update(readFileSync(absPath)).digest('hex');
}

/**
 * Auto-reconcile a bird branch whose conflicts with `base` are strictly inside declared ledger
 * target files. Replays fragments cleanly onto `base`, verifies exact SHA-256 invariance of all
 * non-ledger files modified by the branch, and emits trailers allowing `mergeBird` to skip
 * redundant judge re-review.
 */
export function autoReconcileBird({ root, handle, base = 'main', ledgerPaths = null } = {}) {
  root = realRoot(root);
  const p = birdPaths(root, handle);
  if (!branchExists(root, p.branch)) throw new FlightError('no-branch', `No branch ${p.branch}.`);
  if (!existsSync(p.path)) throw new FlightError('no-worktree', `No worktree at ${p.path}.`);
  const dirty = dirtyPaths(p.path);
  if (dirty.length) {
    throw new FlightError('bird-dirty', `@${p.handle} has ${dirty.length} uncommitted change(s) in ${p.path}; commit or discard them first.`);
  }
  const r = reviewBird({ root, handle: p.handle, base });
  if (!r.conflicts.length) {
    return { reconciled: false, reason: 'no_conflicts', handle: p.handle, branch: p.branch, sha: r.sha, nonLedgerInvariant: true, skipReReview: false };
  }
  const allowed = new Set([
    ...declaredLedgerTargets({ root }),
    ...(Array.isArray(ledgerPaths) ? ledgerPaths.map(s => String(s).trim().replace(/\\/g, '/')).filter(Boolean) : []),
  ]);
  const nonLedgerConflicts = r.conflicts.filter(f => !allowed.has(f));
  if (nonLedgerConflicts.length) {
    throw new FlightError(
      'non-ledger-conflict',
      `Cannot auto-reconcile ${p.branch}: conflicts include non-ledger file(s): ${nonLedgerConflicts.join(', ')}`,
    );
  }
  if (r.files.includes('.starling/ledger/config.json')) {
    throw new FlightError('ledger-config-changed', `Cannot auto-reconcile ${p.branch}: branch modifies .starling/ledger/config.json; review manually.`);
  }
  // Snapshot SHA-256 of every non-ledger file touched by this bird branch before merge.
  const nonLedgerFiles = r.files.filter(f => !allowed.has(f));
  const beforeShas = new Map(nonLedgerFiles.map(f => [f, fileSha256OrNull(join(p.path, f))]));
  const oldSha = r.sha;

  git(p.path, ['merge', '--no-commit', '--no-ff', base], { allowFail: true });
  try {
    // Verify actual unmerged paths in the worktree are strictly inside declared ledger targets.
    const unmergedOut = git(p.path, ['diff', '--name-only', '--diff-filter=U'], { allowFail: true });
    const unmerged = typeof unmergedOut === 'string' ? unmergedOut.split('\n').filter(Boolean) : [];
    const badUnmerged = unmerged.filter(f => !allowed.has(f));
    if (badUnmerged.length) {
      throw new FlightError('non-ledger-conflict', `Auto-reconcile aborted: unmerged non-ledger file(s): ${badUnmerged.join(', ')}`);
    }
    // Take base's version of conflicted ledger targets, then recompile fragments deterministically.
    for (const f of unmerged) {
      git(p.path, ['checkout', '--theirs', '--', f]);
    }
    const comp = compileLedgers({ root: p.path });
    const compiledTargets = comp.compiled.map(c => c.targetFile).filter(t => allowed.has(t));
    const stageTargets = [...new Set([...unmerged, ...compiledTargets])];
    if (stageTargets.length) git(p.path, ['add', '--', ...stageTargets]);

    // Verify exact byte-for-byte SHA-256 invariance of every non-ledger file modified by this branch.
    for (const [rel, expectedSha] of beforeShas.entries()) {
      const afterSha = fileSha256OrNull(join(p.path, rel));
      if (afterSha !== expectedSha) {
        git(p.path, ['merge', '--abort'], { allowFail: true });
        throw new FlightError('non-ledger-changed', `Auto-reconcile aborted: non-ledger file "${rel}" changed during merge.`);
      }
    }
    const msg = [
      `reconcile ${p.branch} onto ${base} (ledger-only)`,
      '',
      `Reconciled-from: ${oldSha}`,
      `Non-ledger-invariant: true`,
      `Reconciled-files: ${r.conflicts.join(', ')}`,
    ].join('\n');
    git(p.path, ['commit', '-m', msg]);
    const newSha = git(p.path, ['rev-parse', 'HEAD']);
    return {
      reconciled: true,
      handle: p.handle,
      branch: p.branch,
      oldSha,
      newSha,
      reconciledFiles: r.conflicts,
      nonLedgerInvariant: true,
      skipReReview: true,
    };
  } catch (err) {
    git(p.path, ['merge', '--abort'], { allowFail: true });
    throw err;
  }
}

// ---------- Commit requests (for sandboxed birds) ----------
// Codex's workspace-write sandbox keeps .git read-only, even in a bird's own worktree, so a Codex bird
// cannot run `git commit`. It writes a request file inside its worktree instead; a steward that runs
// outside any sandbox (the lead, or `./starling git apply` on a timer) commits it as that bird and
// leaves a receipt next to it. Birds that can write .git (Claude Code, the CLI) just commit directly.

export const REQUEST_DIR = '.flight';

/** Keep .flight/ out of every worktree's status via the shared info/exclude (no committed change). */
function ensureFlightExcluded(root) {
  const common = git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  const file = join(common, 'info', 'exclude');
  const text = existsSync(file) ? readFileSync(file, 'utf-8') : '';
  if (text.split(/\r?\n/).some(l => l.trim() === `/${REQUEST_DIR}/`)) return;
  mkdirSync(join(common, 'info'), { recursive: true });
  writeFileSync(file, `${text}${text && !text.endsWith('\n') ? '\n' : ''}/${REQUEST_DIR}/\n`);
}

function safeRelPath(p) {
  if (typeof p !== 'string') return null;
  const s = p.trim();
  if (!s || isAbsolute(s) || s.includes('\0') || s.split(/[\\/]/).some(seg => seg === '..' || seg === '.git' || seg === REQUEST_DIR)) return null;
  return s.replace(/^\.\//, '');
}

const REQUEST_ID_RE = /^[A-Za-z0-9._-]{1,120}$/;

function isSafeRequestId(id) {
  return typeof id === 'string' && REQUEST_ID_RE.test(id) && !id.includes('..') && id !== '.';
}

function safeFallbackId(file) {
  const stem = basename(file, '.json');
  return isSafeRequestId(stem) ? stem : `invalid-${randomBytes(3).toString('hex')}`;
}

function lstatOrNull(p) {
  try { return lstatSync(p); } catch (err) { if (err.code === 'ENOENT') return null; throw err; }
}

/**
 * Called by the bird from inside its worktree (works in a read-only-.git sandbox: it writes only
 * <worktree>/.flight/requests/<id>.json). Returns { id, file, receipt }.
 */
export function requestCommit({ cwd = process.cwd(), paths, message, harness = '' }) {
  const top = git(cwd, ['rev-parse', '--show-toplevel']);
  const parent = basename(dirname(top));
  if (parent !== WORKTREE_DIR) throw new FlightError('not-bird', `${top} is not a bird worktree (.worktrees/<handle>); commit requests come from a bird's own tree.`);
  const handle = normalizeHandle(basename(top));
  const list = (Array.isArray(paths) ? paths : String(paths || '').split(',')).map(safeRelPath);
  if (!list.length || list.some(p => !p)) throw new FlightError('paths', 'List the exact paths to commit (relative to the worktree, no .., no .git); never "all".');
  const msg = String(message || '').trim();
  if (!msg) throw new FlightError('message', 'A commit message is required (start it with the item number).');
  const id = `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
  const dir = join(top, REQUEST_DIR, 'requests');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${id}.json`);
  writeFileSync(file, `${JSON.stringify({ id, handle, harness, paths: list, message: msg, createdAt: new Date().toISOString() }, null, 2)}\n`);
  return { id, handle, file, receipt: join(top, REQUEST_DIR, 'receipts', `${id}.json`) };
}

function applyOne(root, bird, file) {
  const fallbackId = safeFallbackId(file);
  const failWith = (id, error) => ({ id, handle: bird.handle, ok: false, error });
  try {
    const st = lstatOrNull(file);
    if (!st || st.isSymbolicLink() || !st.isFile()) return failWith(fallbackId, 'request file must be a regular file');
    let req;
    try {
      req = JSON.parse(readFileSync(file, 'utf-8'));
    } catch (e) {
      return failWith(fallbackId, `unreadable request: ${e.message}`);
    }
    if (!req || typeof req !== 'object' || Array.isArray(req)) {
      return failWith(fallbackId, 'request must be a JSON object');
    }
    const stem = basename(file, '.json');
    const id = req.id === undefined || req.id === null ? stem : req.id;
    if (!isSafeRequestId(id)) return failWith(fallbackId, 'invalid request id');
    const fail = error => failWith(id, error);
    if (typeof req.handle !== 'string') return fail('bad or missing handle');
    let reqHandle;
    try {
      reqHandle = normalizeHandle(req.handle);
    } catch {
      return fail(`bad or missing handle: ${req.handle}`);
    }
    if (reqHandle !== bird.handle) return fail(`request names @${reqHandle} but sits in @${bird.handle}'s tree`);
    if (!Array.isArray(req.paths)) return fail('bad or missing paths');
    const paths = req.paths.map(safeRelPath);
    if (!paths.length || paths.some(p => !p)) return fail('bad or missing paths');
    if (typeof req.message !== 'string' || !req.message.trim()) return fail('missing message');
    const msg = req.message.trim();
    const changed = new Set(dirtyPaths(bird.path));
    const unchanged = paths.filter(p => !changed.has(p) && ![...changed].some(c => c.startsWith(`${p.replace(/\/$/, '')}/`)));
    if (unchanged.length) return fail(`no changes at: ${unchanged.join(', ')}`);
    const add = git(bird.path, ['add', '--', ...paths], { allowFail: true });
    if (typeof add !== 'string') return fail(`git add: ${add.stderr.trim()}`);
    const harness = typeof req.harness === 'string' ? req.harness.replace(/[<>\n]/g, '') : '';
    const who = `${bird.handle}${harness ? ` (${harness})` : ''} <${bird.handle}@starling.local>`;
    const body = `${msg}\n\nCommitted-for: @${bird.handle} by the flight steward (request ${id})`;
    const res = git(bird.path, ['commit', '--only', '--author', who, '-m', body, '--', ...paths], { allowFail: true });
    if (typeof res !== 'string') return fail(`git commit: ${(res.stderr || res.stdout).trim()}`);
    return { id, handle: bird.handle, ok: true, sha: git(bird.path, ['rev-parse', 'HEAD']), paths };
  } catch (e) {
    return failWith(fallbackId, `invalid request: ${e.message}`);
  }
}

/**
 * Steward: commit every pending request in every bird worktree, write a receipt for each, remove the
 * request. Must run outside a sandbox that blocks .git. Returns the receipts.
 */
export function applyCommitRequests({ root }) {
  root = realRoot(root);
  ensureFlightExcluded(root);
  const receipts = [];
  const birds = listWorktrees(root).filter(w => w.branch?.startsWith(BRANCH_PREFIX) && !w.prunable)
    .map(w => ({ handle: w.branch.slice(BRANCH_PREFIX.length), path: w.path }));
  for (const bird of birds) {
    const fdir = join(bird.path, REQUEST_DIR);
    const fst = lstatOrNull(fdir);
    if (!fst || fst.isSymbolicLink() || !fst.isDirectory()) continue;
    const dir = join(fdir, 'requests');
    const dst = lstatOrNull(dir);
    if (!dst || dst.isSymbolicLink() || !dst.isDirectory()) continue;
    const rdir = join(fdir, 'receipts');
    for (const name of readdirSync(dir).filter(n => n.endsWith('.json')).sort()) {
      const file = join(dir, name);
      const receipt = { ...applyOne(root, bird, file), appliedAt: new Date().toISOString() };
      const safeId = isSafeRequestId(receipt.id) ? receipt.id : safeFallbackId(file);
      if (safeId !== receipt.id) {
        receipt.id = safeId;
        receipt.ok = false;
        receipt.error = 'invalid request id';
      }
      try {
        const rst = lstatOrNull(rdir);
        if (rst) {
          if (rst.isSymbolicLink() || !rst.isDirectory()) throw new Error('receipts directory is not a regular directory');
        } else {
          mkdirSync(rdir, { recursive: true });
        }
        const realRdir = realpathSync(rdir);
        const receiptPath = resolve(realRdir, `${safeId}.json`);
        if (dirname(receiptPath) !== realRdir || !receiptPath.startsWith(`${realRdir}${sep}`)) {
          throw new Error('receipt path escaped receipts directory');
        }
        const existingReceipt = lstatOrNull(receiptPath);
        if (existingReceipt?.isSymbolicLink()) {
          throw new Error('receipt path is a symbolic link');
        }
        const tmpReceipt = resolve(realRdir, `.${safeId}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
        let wroteTmp = false;
        try {
          writeFileSync(tmpReceipt, `${JSON.stringify(receipt, null, 2)}\n`, { flag: 'wx' });
          wroteTmp = true;
          renameSync(tmpReceipt, receiptPath);
          wroteTmp = false;
        } finally {
          if (wroteTmp) {
            try { unlinkSync(tmpReceipt); } catch {}
          }
        }
      } catch (e) {
        receipt.ok = false;
        receipt.error = `receipt write refused: ${e.message}`;
      }
      try { rmSync(file, { force: true }); } catch {}
      receipts.push(receipt);
    }
  }
  return receipts;
}

/** Remove the bird's worktree and branch. Refuses unmerged or uncommitted work unless force. */
export function dropBird({ root, handle, base = 'main', force = false }) {
  root = realRoot(root);
  const p = birdPaths(root, handle);
  const wt = listWorktrees(root).find(w => resolve(w.path) === p.path);
  if (wt && !force) {
    const dirty = dirtyPaths(p.path);
    if (dirty.length) throw new FlightError('bird-dirty', `@${p.handle} has uncommitted work (${dirty.slice(0, 5).join(', ')}); commit it or drop with --force.`);
  }
  if (branchExists(root, p.branch) && !force) {
    const unmerged = git(root, ['rev-list', '--count', `${base}..${p.branch}`]);
    if (Number(unmerged) > 0) throw new FlightError('unmerged', `${p.branch} has ${unmerged} commit(s) not in ${base}; merge them or drop with --force.`);
  }
  if (wt) git(root, ['worktree', 'remove', ...(force ? ['--force'] : []), p.path]);
  if (branchExists(root, p.branch)) git(root, ['branch', force ? '-D' : '-d', p.branch]);
  git(root, ['worktree', 'prune']);
  return { ...p, dropped: true };
}

// ---------- CLI ----------
function parseFlags(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json' || a === '--force' || a === '--compact' || a === '--no-body' || a === '--with-body') out[a.slice(2)] = true;
    else if (a === '-m') out.m = argv[++i];
    else if (a.startsWith('--')) out[a.slice(2)] = argv[++i];
    else out._.push(a);
  }
  return out;
}

// ---------- Who committed what (M1: "whom do I ask?") ----------
// A file counts for a bird only through a commit git flight can tie to it:
//   - a steward-applied commit: author <handle>@starling.local (applyOne also writes a Committed-for
//     trailer; a trailer in any other commit is ignored, since anyone can type one);
//   - a commit on the first-parent line of its own branch bird/<handle>, down to where that line meets
//     <base>'s own first-parent line: what it made in its worktree, before or after the branch merged;
//   - a commit on the first-parent line that a merge of bird/<handle> brought in, wherever that merge is
//     (git flight's `merge bird/<handle>` on <base>, or `Merge branch 'bird/<handle>'` in another bird's
//     branch). This keeps credit with the author after its branch is merged elsewhere or deleted.
// A merge commit itself credits nobody: its diff is everything the merged branch brought, much of it by
// other birds (lark #15217: bird B merging bird/A must not take A's files). A commit by a person, a
// co-author line or a path named in a message never credits a bird.

const FIELD = '\x1f';
const RECORD = '\x1e';
const flightEmail = email => /^([a-z0-9][a-z0-9_-]*)@starling\.local$/i.exec(String(email || '').trim())?.[1]?.toLowerCase() || null;
const MERGED_BIRD = /^(?:merge bird\/([a-z0-9][a-z0-9_-]*)\b|Merge (?:remote-tracking )?branch '?bird\/([a-z0-9][a-z0-9_-]*)'?)/;
const isBird = handle => /^[a-z0-9][a-z0-9_-]*$/.test(handle) && !handle.startsWith('retro-');

function logRecords(root, args, { includeBody = true } = {}) {
  const out = git(root, ['log', ...args, `--format=${RECORD}%H${FIELD}%ae${FIELD}%aI${FIELD}%s${FIELD}${includeBody ? '%b' : ''}${FIELD}`], { allowFail: true });
  if (typeof out !== 'string') return [];
  return out.split(RECORD).filter(Boolean).map(chunk => {
    const [sha, email, at, subject, body = '', names = ''] = chunk.split(FIELD);
    return { sha, email, at, subject, body: includeBody ? body.trim() : '', files: names.split('\n').map(l => l.trim()).filter(Boolean) };
  });
}

function parseParentGraph(out) {
  const nodes = [];
  const idxBySha = new Map();
  if (typeof out !== 'string' || !out) return { nodes, idxBySha };
  for (const chunk of out.split(RECORD)) {
    if (!chunk) continue;
    const [sha, parentsRaw = '', ctRaw = '0', subject = ''] = chunk.split(FIELD);
    if (!sha) continue;
    idxBySha.set(sha, nodes.length);
    nodes.push({
      sha,
      parentShas: parentsRaw ? parentsRaw.split(' ').filter(Boolean) : [],
      parents: [],
      ct: Number(ctRaw) || 0,
      subject,
    });
  }
  for (const node of nodes) {
    node.parents = node.parentShas.map(p => idxBySha.get(p) ?? -1);
  }
  return { nodes, idxBySha };
}

function resolveCommitBaseAndBirds(root, base) {
  const refsOut = git(root, [
    'for-each-ref',
    '--format=%(refname)%00%(objectname)%00%(*objectname)',
    `refs/heads/${BRANCH_PREFIX}`,
    `refs/heads/${base}`,
    `refs/tags/${base}`,
    `refs/remotes/${base}`,
  ], { allowFail: true });
  const birdRefs = [];
  const seenBranches = new Set();
  let baseSha = null;
  if (typeof refsOut === 'string' && refsOut) {
    for (const line of refsOut.split('\n')) {
      if (!line) continue;
      const [ref, sha, peeled] = line.split('\0');
      if (ref === `refs/heads/${base}`) baseSha = sha;
      else if (!baseSha && ref === `refs/tags/${base}`) baseSha = peeled || sha;
      else if (!baseSha && ref === `refs/remotes/${base}`) baseSha = sha;
      if (ref.startsWith(`refs/heads/${BRANCH_PREFIX}`)) {
        const branch = ref.slice('refs/heads/'.length);
        if (!seenBranches.has(branch)) {
          seenBranches.add(branch);
          const handle = branch.slice(BRANCH_PREFIX.length).toLowerCase();
          // runSwarmRetro's reviewer trees (bird/retro-<swarm>-<key>) are not birds.
          if (isBird(handle)) birdRefs.push({ handle, sha });
        }
      }
    }
  }
  if (!baseSha) {
    if (/^[0-9a-f]{40}$/i.test(base)) baseSha = base.toLowerCase();
    else if (base === 'HEAD' || /[~^:]/.test(base) || (/^[0-9a-f]{4,39}$/i.test(base))) {
      const resolved = git(root, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`], { allowFail: true });
      if (typeof resolved === 'string' && resolved) baseSha = resolved;
    }
  }
  return { baseSha, birdRefs };
}

/**
 * Commits git flight attributes to birds: [{ sha, by, at, subject, body, files, kind: 'commit' }].
 * `since` (ISO or ms) limits by author date; `limit` caps the history read.
 */
export function flightCommits({ root, base = 'main', since = null, limit = 3000, includeBody = true } = {}) {
  if (!(limit > 0)) return [];
  root = realRoot(root);
  const sinceIso = since ? new Date(since).toISOString() : null;
  const sinceSec = sinceIso ? Math.floor(Date.parse(sinceIso) / 1000) : null;
  const window = [`-n${limit}`, ...(sinceIso ? [`--since=${sinceIso}`] : [])];

  // 1. Bird branch tips and base tip in one for-each-ref call.
  const { baseSha, birdRefs } = resolveCommitBaseAndBirds(root, base);

  // 2. Load the commit parent graph + merge subjects in one git log call.
  const graphLimit = Math.max(limit * 4, 12000);
  const graphOut = git(root, [
    'log', '--all', ...(baseSha ? [baseSha] : []), '--parents', `-n${graphLimit}`,
    `--format=${RECORD}%H${FIELD}%P${FIELD}%ct${FIELD}%s`,
  ], { allowFail: true });
  const { nodes, idxBySha } = parseParentGraph(graphOut);

  // <base>'s own line: its direct commits and its merge commits. A bird's line stops where it meets it.
  const baseLine = new Set();
  let cur = baseSha ? (idxBySha.get(baseSha) ?? -1) : -1;
  for (let steps = 0; cur !== -1 && steps < limit * 4; steps++) {
    baseLine.add(nodes[cur].sha);
    cur = nodes[cur].parents[0] ?? -1;
  }

  const owner = new Map();
  for (const { handle, sha } of birdRefs) {
    let c = idxBySha.get(sha) ?? -1;
    for (let steps = 0; c !== -1 && steps < limit; steps++) {
      const cSha = nodes[c].sha;
      if (baseLine.has(cSha)) break;
      if (!owner.has(cSha)) owner.set(cSha, handle);
      c = nodes[c].parents[0] ?? -1;
    }
  }

  // Merges of bird/<h> anywhere: their first-parent range belongs to <h> unless its own branch says otherwise.
  // In `git rev-list --first-parent A..B`, git excludes ALL ancestors reachable from A via any parent link.
  const seen = new Int32Array(nodes.length);
  const stack = new Int32Array(nodes.length);
  let stamp = 0;
  let mergesSeen = 0;
  for (let i = 0; i < nodes.length && mergesSeen < limit; i++) {
    const m = nodes[i];
    if (m.parents.length < 2) continue;
    if (sinceSec !== null && m.ct < sinceSec) continue;
    mergesSeen++;
    const match = MERGED_BIRD.exec(m.subject);
    const handle = (match?.[1] || match?.[2] || '').toLowerCase();
    if (!isBird(handle)) continue;
    const p1 = m.parents[0];
    const p2 = m.parents[1];
    if (p1 === -1 || p2 === -1) continue;
    stamp++;
    let sp = 0;
    seen[p1] = stamp;
    stack[sp++] = p1;
    while (sp > 0) {
      const u = stack[--sp];
      for (const p of nodes[u].parents) {
        if (p !== -1 && seen[p] !== stamp) {
          seen[p] = stamp;
          stack[sp++] = p;
        }
      }
    }
    let c = p2;
    for (let count = 0; c !== -1 && count < limit; count++) {
      if (seen[c] === stamp) break;
      const cSha = nodes[c].sha;
      if (!owner.has(cSha)) owner.set(cSha, handle);
      c = nodes[c].parents[0] ?? -1;
    }
  }

  // 3. Final attributed non-merge commits with touched file paths.
  const out = [];
  for (const c of logRecords(root, ['--all', '--no-merges', '--name-only', ...window], { includeBody })) {
    const by = flightEmail(c.email) || owner.get(c.sha) || null;
    if (by && isBird(by)) {
      const rec = { sha: c.sha, by, at: c.at, subject: c.subject, files: c.files, kind: 'commit' };
      if (includeBody) rec.body = c.body;
      out.push(rec);
    }
  }
  return out;
}

const USAGE = `Usage (run from the Starling root, or pass --root <dir>):
  start  @<bird> [--base main]                          create/reuse bird/<bird> in .worktrees/<bird>
  status [--json]                                       every bird: state, ahead/behind, dirty, conflicts
  review @<bird> [--json]                               commits, diffstat, conflicts, sha to approve
  merge  @<bird> --approved-by @<judge> --sha <sha> [--note "..."]   --no-ff merge into main
  drop   @<bird> [--force]                              remove worktree and branch
  request-commit --paths a,b -m "item N: ..." [--harness codex]   (from inside a bird tree; sandbox-safe)
  apply  [--json]                                       steward: commit all pending requests, write receipts
  commits [--since <iso>] [--json] [--compact] [--with-body|--no-body]  files git flight attributes to each bird (whom to ask)`;

export function runCli(argv, { root = process.cwd(), log = console.log } = {}) {
  const f = parseFlags(argv);
  const [sub, who] = f._;
  root = realRoot(f.root || root);
  const base = f.base || 'main';
  const print = obj => log(f.json ? (f.compact ? JSON.stringify(obj) : JSON.stringify(obj, null, 2)) : obj);
  if (sub === 'start') {
    const r = ensureBirdWorktree({ root, handle: who, base });
    print(f.json ? r : `${r.created ? 'created' : 'reusing'} ${r.branch} at ${r.path} (head ${r.head.slice(0, 9)})`);
  } else if (sub === 'status') {
    const birds = birdStatus({ root, base });
    if (f.json) return print({ base, birds });
    if (!birds.length) return log('no bird worktrees');
    for (const b of birds) {
      log(`@${b.handle.padEnd(12)} ${b.state.padEnd(8)} +${b.ahead}/-${b.behind} dirty:${b.dirty} ${b.head} ${b.lastSubject}${b.conflicts.length ? `  CONFLICTS: ${b.conflicts.join(', ')}` : ''}`);
    }
  } else if (sub === 'review') {
    const r = reviewBird({ root, handle: who, base });
    if (f.json) return print(r);
    log(`${r.branch} head ${r.sha} (${r.commits.length} commit(s) over ${base})`);
    for (const c of r.commits) log(`  ${c}`);
    if (r.diffstat) log(r.diffstat);
    if (r.dirty.length) log(`uncommitted: ${r.dirty.join(', ')}`);
    log(r.conflicts.length ? `CONFLICTS with ${base}: ${r.conflicts.join(', ')}` : `merges cleanly into ${base}`);
    log(`approve with: merge @${r.handle} --approved-by @<you> --sha ${r.sha.slice(0, 12)}`);
  } else if (sub === 'merge') {
    const r = mergeBird({ root, handle: who, approvedBy: f['approved-by'], sha: f.sha, base, note: f.note || '', reconciledFrom: f['reconciled-from'] || '' });
    print(f.json ? r : `merged ${r.branch} into ${base} as ${r.mergeCommit.slice(0, 9)} (${r.files.length} file(s), approved by @${r.approvedBy})`);
  } else if (sub === 'auto-reconcile') {
    const ledgerPaths = f['ledger-paths'] ? String(f['ledger-paths']).split(',').map(s => s.trim()).filter(Boolean) : null;
    const r = autoReconcileBird({ root, handle: who, base, ledgerPaths });
    print(f.json ? r : (r.reconciled
      ? `reconciled ${r.branch} onto ${base} (${r.oldSha.slice(0, 9)} -> ${r.newSha.slice(0, 9)}, non-ledger invariant, skip re-review)`
      : `${r.branch} has no conflicts with ${base}`));
  } else if (sub === 'request-commit') {
    const r = requestCommit({ cwd: f.cwd || process.cwd(), paths: f.paths, message: f.m || f.message, harness: f.harness || '' });
    print(f.json ? r : `queued commit request ${r.id} for @${r.handle}; receipt will appear at ${r.receipt}`);
  } else if (sub === 'apply') {
    const receipts = applyCommitRequests({ root });
    if (f.json) return print({ receipts });
    if (!receipts.length) log('no pending commit requests');
    for (const r of receipts) log(r.ok ? `@${r.handle} ${r.id}: committed ${r.sha.slice(0, 9)} (${r.paths.join(', ')})` : `@${r.handle} ${r.id}: REFUSED ${r.error}`);
  } else if (sub === 'commits') {
    const includeBody = f.json ? (!!f['with-body'] && !f['no-body']) : true;
    const commits = flightCommits({ root, base, since: f.since || null, includeBody });
    if (f.json) { log(JSON.stringify({ commits })); return 0; }
    for (const c of commits) log(`@${c.by.padEnd(12)} ${c.kind.padEnd(6)} ${c.sha.slice(0, 9)} ${c.files.length} file(s)  ${c.subject}`);
  } else if (sub === 'drop') {
    const r = dropBird({ root, handle: who, base, force: !!f.force });
    print(f.json ? r : `dropped ${r.branch} and ${r.path}`);
  } else {
    log(USAGE);
    return 2;
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = runCli(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof FlightError ? `refused (${err.code}): ${err.message}` : String(err.stack || err));
    process.exitCode = 1;
  }
}
