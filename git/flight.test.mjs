// Git-native flight (git/flight.mjs): bird worktrees, review, approved merges, conflicts, drop.
// Runs against a throwaway repo in the OS temp dir. Run: node git/flight.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const identity = {
  GIT_AUTHOR_NAME: 'Flight Fixture', GIT_AUTHOR_EMAIL: 'flight@example.invalid',
  GIT_COMMITTER_NAME: 'Flight Fixture', GIT_COMMITTER_EMAIL: 'flight@example.invalid',
};
Object.assign(process.env, identity);
const {
  applyCommitRequests, birdStatus, ownerCheckout, dropBird, ensureBirdWorktree, FlightError, mergeBird, requestCommit, reviewBird, runCli,
} = await import('./flight.mjs');

const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true' };
const g = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const refused = (fn, code) => assert.throws(fn, e => e instanceof FlightError && e.code === code, `expected refusal ${code}`);

const root = mkdtempSync(join(tmpdir(), 'flight-'));
let passed = 0;
const t = (name, fn) => { fn(); passed++; };
try {
  g(root, 'init', '-q', '-b', 'main');
  writeFileSync(join(root, 'shared.txt'), 'line1\nline2\nline3\n');
  writeFileSync(join(root, '.gitignore'), 'runtime/\n');
  g(root, 'add', '.');
  g(root, 'commit', '-q', '-m', 'base');

  t('start creates branch + worktree under .worktrees and ignores it', () => {
    const r = ensureBirdWorktree({ root, handle: '@Nova' });
    assert.equal(r.branch, 'bird/nova');
    assert.ok(r.created && existsSync(join(r.path, 'shared.txt')));
    assert.match(readFileSync(join(root, '.gitignore'), 'utf-8'), /^\/\.worktrees\/$/m);
    assert.equal(ensureBirdWorktree({ root, handle: 'nova' }).created, false, 'second start reuses the tree');
    g(root, 'add', '.gitignore');
    g(root, 'commit', '-q', '-m', 'ignore worktrees');
  });

  t('bad handles and a root off main are refused', () => {
    refused(() => ensureBirdWorktree({ root, handle: '../evil' }), 'handle');
    g(root, 'switch', '-q', '-c', 'side');
    refused(() => ensureBirdWorktree({ root, handle: 'luna' }), 'root-branch');
    g(root, 'switch', '-q', 'main');
  });

  const nova = join(root, '.worktrees', 'nova');
  const luna = ensureBirdWorktree({ root, handle: 'luna' }).path;

  t('status reports working -> ready as the bird edits and commits', () => {
    writeFileSync(join(nova, 'nova.txt'), 'hello\n');
    assert.equal(birdStatus({ root }).find(b => b.handle === 'nova').state, 'working');
    g(nova, 'merge', '-q', 'main');
    g(nova, 'add', 'nova.txt');
    g(nova, 'commit', '-q', '-m', 'item 1: nova file');
    const s = birdStatus({ root }).find(b => b.handle === 'nova');
    assert.equal(s.state, 'ready');
    assert.equal(s.ahead, 1);
    assert.equal(s.dirty, 0);
  });

  t('merge needs an approver who is not the bird, and the reviewed sha', () => {
    const r = reviewBird({ root, handle: 'nova' });
    assert.deepEqual(r.files, ['nova.txt']);
    refused(() => mergeBird({ root, handle: 'nova', sha: r.sha }), 'no-approval');
    refused(() => mergeBird({ root, handle: 'nova', approvedBy: '@nova', sha: r.sha }), 'self-approval');
    refused(() => mergeBird({ root, handle: 'nova', approvedBy: '@judge' }), 'no-sha');
  });

  t('a branch that moved after review is refused (approval pins bytes)', () => {
    const reviewed = reviewBird({ root, handle: 'nova' }).sha;
    writeFileSync(join(nova, 'nova.txt'), 'hello\nsneaky\n');
    g(nova, 'commit', '-q', '-am', 'post-review edit');
    refused(() => mergeBird({ root, handle: 'nova', approvedBy: 'judge', sha: reviewed }), 'moved');
  });

  t('uncommitted bird work blocks the merge', () => {
    writeFileSync(join(nova, 'scratch.txt'), 'x');
    const sha = reviewBird({ root, handle: 'nova' }).sha;
    refused(() => mergeBird({ root, handle: 'nova', approvedBy: 'judge', sha }), 'bird-dirty');
    rmSync(join(nova, 'scratch.txt'));
  });

  t('root edits overlapping the merge are refused, unrelated root edits are fine', () => {
    writeFileSync(join(root, 'nova.txt'), 'root wip\n');
    const sha = reviewBird({ root, handle: 'nova' }).sha;
    refused(() => mergeBird({ root, handle: 'nova', approvedBy: 'judge', sha }), 'root-dirty');
    rmSync(join(root, 'nova.txt'));
    writeFileSync(join(root, 'unrelated.txt'), 'root wip\n');
  });

  t('approved merge lands as --no-ff with Bird/Approved-by/Reviewed-sha trailers', () => {
    const sha = reviewBird({ root, handle: 'nova' }).sha;
    const m = mergeBird({ root, handle: 'nova', approvedBy: '@Judge', sha });
    assert.equal(g(root, 'rev-parse', 'HEAD'), m.mergeCommit);
    assert.equal(g(root, 'log', '-1', '--format=%P').split(' ').length, 2, 'merge commit has two parents');
    const body = g(root, 'log', '-1', '--format=%B');
    assert.match(body, /Bird: @nova/);
    assert.match(body, /Approved-by: @judge/);
    assert.match(body, new RegExp(`Reviewed-sha: ${sha}`));
    assert.equal(readFileSync(join(root, 'nova.txt'), 'utf-8'), 'hello\nsneaky\n');
    assert.ok(existsSync(join(root, 'unrelated.txt')), 'unrelated root wip untouched');
    rmSync(join(root, 'unrelated.txt'));
    refused(() => mergeBird({ root, handle: 'nova', approvedBy: 'judge', sha }), 'nothing');
  });

  t('conflicts are detected without touching main and resolved in the bird tree', () => {
    // main changes line2 (via an approved bird), luna changes line2 differently.
    const novaHead = () => reviewBird({ root, handle: 'nova' }).sha;
    writeFileSync(join(nova, 'shared.txt'), 'line1\nNOVA\nline3\n');
    g(nova, 'commit', '-q', '-am', 'nova line2');
    mergeBird({ root, handle: 'nova', approvedBy: 'judge', sha: novaHead() });
    writeFileSync(join(luna, 'shared.txt'), 'line1\nLUNA\nline3\n');
    g(luna, 'commit', '-q', '-am', 'luna line2');
    const s = birdStatus({ root }).find(b => b.handle === 'luna');
    assert.equal(s.state, 'conflict');
    assert.deepEqual(s.conflicts, ['shared.txt']);
    const mainBefore = g(root, 'rev-parse', 'main');
    refused(() => mergeBird({ root, handle: 'luna', approvedBy: 'judge', sha: reviewBird({ root, handle: 'luna' }).sha }), 'conflict');
    assert.equal(g(root, 'rev-parse', 'main'), mainBefore, 'main untouched by a refused merge');
    assert.equal(g(root, 'status', '--porcelain'), '', 'root tree clean after refusal');
    // Resolve inside luna's own tree.
    try { g(luna, 'merge', '-q', 'main'); } catch {}
    writeFileSync(join(luna, 'shared.txt'), 'line1\nNOVA+LUNA\nline3\n');
    g(luna, 'commit', '-q', '-am', 'resolve with main');
    assert.equal(birdStatus({ root }).find(b => b.handle === 'luna').state, 'ready');
    mergeBird({ root, handle: 'luna', approvedBy: 'judge', sha: reviewBird({ root, handle: 'luna' }).sha });
    assert.equal(readFileSync(join(root, 'shared.txt'), 'utf-8'), 'line1\nNOVA+LUNA\nline3\n');
  });

  t('a bird whose .git is read-only queues a commit request; the steward commits it as that bird', () => {
    const sky = ensureBirdWorktree({ root, handle: 'sky' }).path;
    writeFileSync(join(sky, 'a.txt'), 'a\n');
    writeFileSync(join(sky, 'b.txt'), 'not requested\n');
    const gitDir = join(root, '.git');
    execFileSync('chmod', ['-R', 'a-w', gitDir]); // the sandbox: nothing under .git writable for the bird
    let req;
    try {
      assert.throws(() => g(sky, 'add', 'a.txt'), 'bird cannot commit itself');
      req = requestCommit({ cwd: sky, paths: 'a.txt', message: 'item 7: add a', harness: 'Codex Sol' });
      assert.throws(() => requestCommit({ cwd: sky, paths: '../escape', message: 'x' }), e => e.code === 'paths');
      assert.throws(() => requestCommit({ cwd: root, paths: 'a.txt', message: 'x' }), e => e.code === 'not-bird');
    } finally {
      execFileSync('chmod', ['-R', 'u+w', gitDir]);
    }
    assert.ok(!birdStatus({ root }).find(b => b.handle === 'sky').dirtyPaths.some(p => p.startsWith('.flight')), '.flight/ never shows as a change');
    requestCommit({ cwd: sky, paths: ['missing.txt'], message: 'item 7: nothing there' });
    const receipts = applyCommitRequests({ root });
    const ok = receipts.find(r => r.id === req.id);
    assert.ok(ok.ok, JSON.stringify(ok));
    assert.equal(g(sky, 'log', '-1', '--format=%an|%s'), 'sky (Codex Sol)|item 7: add a');
    assert.deepEqual(g(sky, 'show', '--name-only', '--format=', 'HEAD').split('\n'), ['a.txt'], 'only the requested path');
    assert.equal(g(sky, 'status', '--porcelain'), '?? b.txt', 'unrequested edit left alone');
    const bad = receipts.find(r => !r.ok);
    assert.match(bad.error, /no changes at: missing.txt/);
    assert.ok(existsSync(req.receipt), 'receipt written where the bird can read it');
    assert.equal(applyCommitRequests({ root }).length, 0, 'requests consumed');
    rmSync(join(sky, 'b.txt'));
    dropBird({ root, handle: 'sky', force: true });
  });

  t('drop refuses unmerged work unless forced, then removes tree and branch', () => {
    dropBird({ root, handle: 'nova' });
    assert.ok(!existsSync(nova));
    assert.equal(g(root, 'branch', '--list', 'bird/nova'), '');
    const tmp = ensureBirdWorktree({ root, handle: 'temp' }).path;
    writeFileSync(join(tmp, 'x.txt'), 'x');
    g(tmp, 'add', 'x.txt');
    g(tmp, 'commit', '-q', '-m', 'unmerged');
    refused(() => dropBird({ root, handle: 'temp' }), 'unmerged');
    dropBird({ root, handle: 'temp', force: true });
    assert.ok(!existsSync(tmp));
  });

  t('CLI prints status and a ready-to-run approve line', () => {
    const lines = [];
    writeFileSync(join(luna, 'more.txt'), 'm\n');
    g(luna, 'add', 'more.txt');
    g(luna, 'commit', '-q', '-m', 'more');
    assert.equal(runCli(['status'], { root, log: l => lines.push(String(l)) }), 0);
    assert.match(lines.join('\n'), /@luna\s+ready\s+\+1\/-1/);
    lines.length = 0;
    runCli(['review', '@luna'], { root, log: l => lines.push(String(l)) });
    assert.match(lines.join('\n'), /approve with: merge @luna --approved-by @<you> --sha [0-9a-f]{12}/);
    assert.equal(runCli(['bogus'], { root, log: () => {} }), 2);
  });

  t('ownerCheckout maps a bird worktree (and paths inside it) back to its checkout', () => {
    assert.equal(ownerCheckout('/a/starling/.worktrees/nova'), '/a/starling');
    assert.equal(ownerCheckout('/a/starling/.worktrees/nova/ui/x.js'), '/a/starling');
    assert.equal(ownerCheckout('/a/starling/work/queue'), '/a/starling/work/queue');
    assert.equal(ownerCheckout(''), '');
  });

  console.log(`git/flight.test.mjs: ${passed} checks passed`);
} finally {
  rmSync(root, { recursive: true, force: true });
}
