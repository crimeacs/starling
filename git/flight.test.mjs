// Git-native flight (git/flight.mjs): bird worktrees, review, approved merges, conflicts, drop.
// Runs against a throwaway repo in the OS temp dir. Run: node git/flight.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const identity = {
  GIT_AUTHOR_NAME: 'Flight Fixture', GIT_AUTHOR_EMAIL: 'flight@example.invalid',
  GIT_COMMITTER_NAME: 'Flight Fixture', GIT_COMMITTER_EMAIL: 'flight@example.invalid',
};
Object.assign(process.env, identity);
const {
  applyCommitRequests, birdStatus, ownerCheckout, dropBird, ensureBirdWorktree, flightCommits, FlightError, mergeBird, requestCommit, reviewBird, runCli,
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

  t('flightCommits attributes bird commits, steward commits, and keeps credit after bird-to-bird merge; merge commits credit nobody', () => {
    // 1. Cedar commits on bird/cedar and merges into main, then bird/cedar is dropped; credit remains with cedar.
    const cedar = ensureBirdWorktree({ root, handle: 'cedar' }).path;
    writeFileSync(join(cedar, 'cedar1.txt'), 'c1\n');
    g(cedar, 'add', 'cedar1.txt');
    g(cedar, 'commit', '-q', '-m', 'item 10: cedar part');
    const cedarSha = g(cedar, 'rev-parse', 'HEAD');
    const mainMerge = mergeBird({ root, handle: 'cedar', approvedBy: 'judge', sha: cedarSha }).mergeCommit;
    dropBird({ root, handle: 'cedar' });

    // 2. Wren branches from main (after cedar merged), commits, and merges bird/vole (who also committed).
    // Counterfactual: wren merging bird/vole keeps vole's commits credited to vole, never steals them for wren,
    // does not re-credit cedar's already-merged commit (reachable via M^1), and the merge commit credits nobody.
    const vole = ensureBirdWorktree({ root, handle: 'vole' }).path;
    writeFileSync(join(vole, 'vole1.txt'), 'v1\n');
    g(vole, 'add', 'vole1.txt');
    g(vole, 'commit', '-q', '-m', 'item 11: vole part');
    const voleSha = g(vole, 'rev-parse', 'HEAD');

    const wren = ensureBirdWorktree({ root, handle: 'wren' }).path;
    writeFileSync(join(wren, 'wren1.txt'), 'w1\n');
    g(wren, 'add', 'wren1.txt');
    g(wren, 'commit', '-q', '-m', 'item 12: wren part');
    const wrenSha = g(wren, 'rev-parse', 'HEAD');
    g(wren, 'merge', '--no-ff', '-q', 'bird/vole', '-m', "Merge branch 'bird/vole'");
    const birdMergeSha = g(wren, 'rev-parse', 'HEAD');
    dropBird({ root, handle: 'vole', force: true });

    // 2b. Counterfactual: M^1..M^2 excludes ancestors reachable via ANY parent of M^1 (not just M^1's first parent).
    // Suppose bird/kite branches from an unmerged commit `sharedParent` that wren ALREADY merged via an earlier non-bird merge.
    const shared = ensureBirdWorktree({ root, handle: 'shared' }).path;
    writeFileSync(join(shared, 'shared-base.txt'), 'sb\n');
    g(shared, 'add', 'shared-base.txt');
    g(shared, 'commit', '-q', '-m', 'shared base commit');
    const sharedSha = g(shared, 'rev-parse', 'HEAD');
    // Wren merges bird/shared with a non-matching message so sharedSha is not attributed to 'shared',
    // then drops bird/shared; sharedSha is ONLY reachable from wren via M1^2.
    g(wren, 'merge', '--no-ff', '-q', 'bird/shared', '-m', 'incorporate helper base');
    dropBird({ root, handle: 'shared', force: true });
    // Now kite branches from sharedSha, adds kite1.txt, and wren merges bird/kite.
    g(root, 'branch', 'bird/kite', sharedSha);
    const kite = ensureBirdWorktree({ root, handle: 'kite' }).path;
    writeFileSync(join(kite, 'kite1.txt'), 'k1\n');
    g(kite, 'add', 'kite1.txt');
    g(kite, 'commit', '-q', '-m', 'item 12b: kite part');
    const kiteSha = g(kite, 'rev-parse', 'HEAD');
    g(wren, 'merge', '--no-ff', '-q', 'bird/kite', '-m', "Merge branch 'bird/kite'");
    dropBird({ root, handle: 'kite', force: true });

    // 3. Steward-authored commit on main (via @starling.local author) credits that bird even on base.
    writeFileSync(join(root, 'steward.txt'), 's\n');
    g(root, 'add', 'steward.txt');
    execFileSync('git', ['commit', '-q', '--author', 'finch <finch@starling.local>', '-m', 'item 13: steward commit'], {
      cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'],
    });

    // 4. Direct human commit on main credits nobody.
    writeFileSync(join(root, 'human.txt'), 'h\n');
    g(root, 'add', 'human.txt');
    g(root, 'commit', '-q', '-m', 'human commit');
    const humanSha = g(root, 'rev-parse', 'HEAD');

    const commits = flightCommits({ root });
    const bySha = new Map(commits.map(c => [c.sha, c]));

    assert.equal(bySha.get(cedarSha)?.by, 'cedar');
    assert.equal(bySha.get(voleSha)?.by, 'vole', 'bird-to-bird merge keeps credit with original bird after branch drop');
    assert.equal(bySha.get(wrenSha)?.by, 'wren');
    assert.equal(bySha.get(kiteSha)?.by, 'kite');
    assert.equal(bySha.has(sharedSha), false, 'M^1..M^2 excludes commits reachable via M^1 second parent');
    assert.equal(commits.find(c => c.files.includes('steward.txt'))?.by, 'finch');
    assert.equal(bySha.has(mainMerge), false, 'merge commit into main credits nobody');
    assert.equal(bySha.has(birdMergeSha), false, 'bird-to-bird merge commit credits nobody');
    assert.equal(bySha.has(humanSha), false, 'human commit on main credits nobody');
    // Also verify CLI commits (plain & --json) works cleanly.
    const cliOut = [];
    assert.equal(runCli(['commits'], { root, log: l => cliOut.push(String(l)) }), 0);
    assert.ok(cliOut.length >= commits.length);
    cliOut.length = 0;
    runCli(['commits', '--json'], { root, log: l => cliOut.push(String(l)) });
    assert.equal(JSON.parse(cliOut[0]).commits.length, commits.length);
  });

  t('applyCommitRequests rejects req.id path traversal and symlinked request/receipts paths', () => {
    const trav = ensureBirdWorktree({ root, handle: 'trav' }).path;
    const reqDir = join(trav, '.flight', 'requests');
    const recDir = join(trav, '.flight', 'receipts');
    mkdirSync(reqDir, { recursive: true });
    writeFileSync(join(trav, 'x.txt'), 'x\n');
    const escapedTarget = join(trav, '.flight', 'escaped.json');
    const badIds = [
      ['evil-dots.json', '../../escaped'],
      ['evil-slash.json', 'a/b'],
      ['evil-backslash.json', 'a\\b'],
      ['evil-nul.json', 'a\u0000b'],
      ['evil-double.json', 'foo..bar'],
      ['evil-dot.json', '.'],
      ['evil-long.json', 'a'.repeat(121)],
    ];
    for (const [name, id] of badIds) {
      writeFileSync(join(reqDir, name), JSON.stringify({ id, handle: 'trav', paths: ['x.txt'], message: 'x' }));
    }
    const outsideReq = join(root, 'outside-req.json');
    writeFileSync(outsideReq, JSON.stringify({ id: 'sym-id', handle: 'trav', paths: ['x.txt'], message: 'x' }));
    symlinkSync(outsideReq, join(reqDir, 'evil-sym.json'));

    const receipts = applyCommitRequests({ root });
    assert.equal(receipts.length, badIds.length + 1);
    for (const r of receipts) {
      assert.equal(r.ok, false, JSON.stringify(r));
      assert.ok(existsSync(join(recDir, `${r.id}.json`)), `receipt ${r.id} stayed in receipts dir`);
    }
    assert.equal(existsSync(escapedTarget), false, 'no escaped.json written outside receipts');
    assert.equal(existsSync(join(trav, 'escaped.json')), false);
    assert.equal(existsSync(join(root, 'escaped.json')), false);
    assert.equal(existsSync(outsideReq), true, 'symlink target preserved');
    assert.equal(applyCommitRequests({ root }).length, 0, 'bad requests and symlink consumed');
    rmSync(outsideReq);
    rmSync(join(trav, 'x.txt'));
    dropBird({ root, handle: 'trav', force: true });

    // Symlinked receipts directory must not be written through.
    const symrec = ensureBirdWorktree({ root, handle: 'symrec' }).path;
    const symOutside = mkdtempSync(join(tmpdir(), 'flight-symrec-'));
    try {
      mkdirSync(join(symrec, '.flight', 'requests'), { recursive: true });
      symlinkSync(symOutside, join(symrec, '.flight', 'receipts'));
      writeFileSync(join(symrec, 's.txt'), 's\n');
      writeFileSync(join(symrec, '.flight', 'requests', 'sr1.json'), JSON.stringify({ id: 'sr1', handle: 'symrec', paths: ['s.txt'], message: 'item 1: s' }));
      const sr = applyCommitRequests({ root });
      assert.equal(sr.length, 1);
      assert.equal(sr[0].ok, false);
      assert.equal(existsSync(join(symOutside, 'sr1.json')), false, 'must not write receipt through symlinked dir');
    } finally {
      rmSync(symOutside, { recursive: true, force: true });
      dropBird({ root, handle: 'symrec', force: true });
    }

    // Pre-existing symlink at the final receipt filename must not overwrite its outside target.
    const symfile = ensureBirdWorktree({ root, handle: 'symfile' }).path;
    const fileOutsideDir = mkdtempSync(join(tmpdir(), 'flight-symfile-'));
    const outsideTarget = join(fileOutsideDir, 'victim.json');
    try {
      mkdirSync(join(symfile, '.flight', 'requests'), { recursive: true });
      mkdirSync(join(symfile, '.flight', 'receipts'), { recursive: true });
      writeFileSync(outsideTarget, 'ORIGINAL\n');
      symlinkSync(outsideTarget, join(symfile, '.flight', 'receipts', 'sf1.json'));
      writeFileSync(join(symfile, 'f.txt'), 'f\n');
      writeFileSync(join(symfile, '.flight', 'requests', 'sf1.json'), JSON.stringify({ id: 'sf1', handle: 'symfile', paths: ['f.txt'], message: 'item 2: f' }));
      const sfr = applyCommitRequests({ root });
      assert.equal(sfr.length, 1);
      assert.equal(sfr[0].ok, false);
      assert.match(sfr[0].error, /symbolic link/i);
      assert.equal(readFileSync(outsideTarget, 'utf8'), 'ORIGINAL\n', 'must not overwrite symlink target');
    } finally {
      rmSync(fileOutsideDir, { recursive: true, force: true });
      dropBird({ root, handle: 'symfile', force: true });
    }
  });

  t('mergeBird rejects symbolic refs and malformed --sha pins, allowing 7-40 hex prefixes', () => {
    const pin = ensureBirdWorktree({ root, handle: 'pin' }).path;
    writeFileSync(join(pin, 'pin.txt'), 'p\n');
    g(pin, 'add', 'pin.txt');
    g(pin, 'commit', '-q', '-m', 'item 50: pin commit');
    const fullSha = g(pin, 'rev-parse', 'HEAD');
    for (const badSha of ['bird/pin', 'HEAD', 'main', 'abc123', 'a'.repeat(41), 'zzzzzzz']) {
      refused(() => mergeBird({ root, handle: 'pin', approvedBy: 'judge', sha: badSha }), 'bad-sha');
    }
    refused(() => mergeBird({ root, handle: 'pin', approvedBy: 'judge', sha: '   ' }), 'no-sha');
    const merged = mergeBird({ root, handle: 'pin', approvedBy: 'judge', sha: fullSha.slice(0, 7).toUpperCase() });
    assert.ok(merged.mergeCommit);
    dropBird({ root, handle: 'pin' });
  });

  t('applyCommitRequests isolates corrupt JSON and bad field types without poison-pilling the queue', () => {
    const poison = ensureBirdWorktree({ root, handle: 'poison' }).path;
    const reqDir = join(poison, '.flight', 'requests');
    mkdirSync(reqDir, { recursive: true });
    writeFileSync(join(poison, 'poison.txt'), 'ok\n');
    const cases = [
      ['01-corrupt.json', '{not json'],
      ['02-null.json', 'null'],
      ['03-array.json', '[]'],
      ['04-string.json', '"hello"'],
      ['05-bad-handle.json', JSON.stringify({ handle: '../evil', paths: ['poison.txt'], message: 'x' })],
      ['06-num-handle.json', JSON.stringify({ handle: 42, paths: ['poison.txt'], message: 'x' })],
      ['07-str-paths.json', JSON.stringify({ handle: 'poison', paths: 'poison.txt', message: 'x' })],
      ['08-bad-path-type.json', JSON.stringify({ handle: 'poison', paths: [123], message: 'x' })],
      ['09-bad-msg-type.json', JSON.stringify({ handle: 'poison', paths: ['poison.txt'], message: { text: 'x' } })],
      ['z-valid.json', JSON.stringify({ id: 'z-valid', handle: 'poison', paths: ['poison.txt'], message: 'item 99: valid after poison' })],
    ];
    for (const [name, content] of cases) writeFileSync(join(reqDir, name), content);
    const receipts = applyCommitRequests({ root });
    assert.equal(receipts.length, cases.length);
    for (const r of receipts.filter(x => x.id !== 'z-valid')) assert.equal(r.ok, false, JSON.stringify(r));
    const good = receipts.find(x => x.id === 'z-valid');
    assert.ok(good?.ok, JSON.stringify(good));
    assert.deepEqual(g(poison, 'show', '--name-only', '--format=', 'HEAD').split('\n'), ['poison.txt']);
    assert.equal(applyCommitRequests({ root }).length, 0, 'all poison and valid files consumed');
    dropBird({ root, handle: 'poison', force: true });
  });

  t('commits --json emits compact JSON without body by default while library keeps body unless includeBody: false', () => {
    const compact = ensureBirdWorktree({ root, handle: 'compact' }).path;
    writeFileSync(join(compact, 'compact.txt'), 'c\n');
    g(compact, 'add', 'compact.txt');
    g(compact, 'commit', '-q', '-m', 'item 100: compact test', '-m', 'Detailed commit body line 1\nBody line 2');
    const sha = g(compact, 'rev-parse', 'HEAD');

    const libDefault = flightCommits({ root }).find(c => c.sha === sha);
    assert.match(libDefault.body, /Detailed commit body line 1/);

    const libNoBody = flightCommits({ root, includeBody: false }).find(c => c.sha === sha);
    assert.equal('body' in libNoBody, false);

    const out = [];
    assert.equal(runCli(['commits', '--json'], { root, log: l => out.push(String(l)) }), 0);
    assert.equal(out.length, 1);
    assert.equal(out[0].includes('\n'), false, 'CLI commits --json must be compact single-line JSON');
    const parsedDefault = JSON.parse(out[0]).commits.find(c => c.sha === sha);
    assert.ok(parsedDefault);
    assert.equal('body' in parsedDefault, false, 'CLI commits --json omits unused body by default');

    out.length = 0;
    assert.equal(runCli(['commits', '--json', '--compact'], { root, log: l => out.push(String(l)) }), 0);
    assert.equal(out[0].includes('\n'), false);
    assert.equal('body' in JSON.parse(out[0]).commits.find(c => c.sha === sha), false);

    out.length = 0;
    assert.equal(runCli(['commits', '--json', '--with-body'], { root, log: l => out.push(String(l)) }), 0);
    assert.equal(out[0].includes('\n'), false);
    assert.match(JSON.parse(out[0]).commits.find(c => c.sha === sha).body, /Detailed commit body line 1/);

    dropBird({ root, handle: 'compact', force: true });
  });

  console.log(`git/flight.test.mjs: ${passed} checks passed`);
} finally {
  rmSync(root, { recursive: true, force: true });
}
