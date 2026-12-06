#!/usr/bin/env bash
# Run from the Starling checkout after the room move command is available.
set -euo pipefail
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES
exec node --input-type=module - "$@" <<'NODE'
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readlinkSync,
  readSync, readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

// Paths from work/release/classify.md. Film caches are omitted from both snapshot and patches.
const move = [
  'PROJECT_ROOM.md', 'HANDOVER.md', 'START_HERE.md', 'ANTIGRAVITY_PROMPT.txt', 'FIRST_MILESTONE.md',
  'CHANGES_AND_EVIDENCE.md', 'COLLABORATION_LESSONS.md', 'SOURCES.md', 'MANIFEST.json', 'UI_INTEGRATION.md',
  'background', 'film', 'work', 'research', 'adapter/PROJECT_ROOM.md',
  'validation/messaging', 'validation/native_children', 'validation/preflight', 'validation/BUILD_PROVENANCE.json',
  'validation/README.md', 'validation/hcom-fixes.patch',
];
const discard = ['start-swarm.sh', 'ui/validation-results.json'];
const edits = ['.gitignore', 'install.sh', 'docs/benchmark-plan.md', 'bridge/spawn-official-antigravity.mjs',
  'validation/v2-acceptance.test.mjs', 'validation/cli-regressions.test.mjs', 'validation/global-install.test.mjs'];
const archive = '.starling-history';
const liveStates = new Set(['active', 'listening', 'launching', 'blocked']);
const usage = 'Usage: work/release/b2-move.sh <lab-dir> [--dry-run]';

const git = (dir, args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trimEnd();
const paths = output => output.split('\0').filter(Boolean);
const excludedFilm = path => path.startsWith('film/') && path.split('/').includes('__pycache__');

function runToFile(file, command, args, cwd) {
  const fd = openSync(file, 'wx', 0o600);
  try { execFileSync(command, args, { cwd, stdio: ['ignore', fd, 'inherit'] }); }
  finally { closeSync(fd); }
}

function within(parent, path) {
  const rel = relative(parent, path);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`));
}

function canonical(path) {
  try { return realpathSync(path); } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    return join(canonical(dirname(path)), basename(path));
  }
}

function stat(path) {
  try { return lstatSync(path); } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    return null;
  }
}

function loadJson(path, fallback) {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fallback;
}

function findRoster(runtime) {
  const path = join(runtime, 'hcom-state', 'hcom.db');
  if (!existsSync(path)) return [];
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db.prepare('SELECT * FROM instances ORDER BY created_at DESC').all().map(row => ({
      ...row, name: row.tag ? `${row.tag}-${row.name}` : row.name, base_name: row.name,
    }));
  } finally { db.close(); }
}

async function checkRooms(root) {
  const runtime = join(root, 'runtime');
  if (existsSync(join(runtime, 'swarm-move.lock'))) throw new Error('A B1 room move is in progress. Retry after it completes.');
  const { partitionSwarmSessions } = await import(pathToFileURL(join(root, 'bridge/multi-swarm.mjs')).href);
  loadJson(join(runtime, 'swarms.json'), {}); // Fail closed if the room registry cannot be parsed.
  const sessions = loadJson(join(runtime, 'antigravity-sessions.json'), {});
  const remembered = loadJson(join(runtime, 'swarm-members.json'), {}).swarms || {};
  const defaultLead = loadJson(join(runtime, 'swarm-lead.json'), null);
  const roster = findRoster(runtime);
  const { descriptors, allRoomFilesBySwarm } = partitionSwarmSessions({
    rootDir: root, runtimeDir: runtime, roster, sessions, remembered, defaultLead,
  });
  const affects = path => path && move.some(item => within(join(root, item), resolve(path)));
  const affected = new Set([...allRoomFilesBySwarm].filter(([, file]) => affects(file)).map(([id]) => id));
  const birds = new Map();
  const official = new Map();
  for (const swarm of descriptors) {
    if (!affected.has(swarm.id)) continue;
    for (const row of swarm.roster) {
      if (liveStates.has(row.status) && !(row.tool === 'adhoc' && sessions[row.base_name]?.conversationId)) {
        birds.set(row.name, `${swarm.id}: ${row.name} (${row.status})`);
      }
    }
    for (const [handle, binding] of Object.entries(swarm.sessions)) {
      if (binding?.conversationId && (!binding.swarm || binding.swarm === swarm.id)) {
        official.set(binding.conversationId, `${swarm.id}: ${handle}`);
      }
    }
  }
  // Direct path or tag also covers a child or launch row the board could not assign.
  for (const row of roster) {
    if (liveStates.has(row.status) && (affects(row.directory) || affected.has(row.tag))
      && !(row.tool === 'adhoc' && sessions[row.base_name]?.conversationId)) {
      birds.set(row.name, `${row.name} (${row.status})`);
    }
  }
  for (const [handle, binding] of Object.entries(sessions)) {
    if (binding?.conversationId && (affected.has(binding.swarm) || affects(binding.directory) || affects(binding.artifact))) {
      official.set(binding.conversationId, `${binding.swarm || 'unassigned'}: ${handle}`);
    }
  }
  if (birds.size) throw new Error(`Stop live birds in rooms being archived: ${[...birds.values()].join(', ')}`);
  if (!official.size) return;

  const base = `http://127.0.0.1:${process.env.STARLING_PORT || 4399}`;
  const get = async path => {
    const response = await fetch(base + path, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`Bridge HTTP ${response.status}`);
    return response.json();
  };
  let agents = [];
  try {
    if ((await get('/api/health')).root === root) {
      const snapshot = await get('/api/snapshot?refresh=1');
      agents = snapshot.swarms.flatMap(swarm => swarm.model?.agents || []);
    }
  } catch {} // Unknown official conversations block removal until verified or moved out of scope.
  for (const [id, label] of official) {
    const agent = agents.find(row => row.sessionId === id);
    if (agent?.state === 'inactive' && /Antigravity session parked/.test(agent.stateDetail || '')
      && !agent.children?.some(child => liveStates.has(child.state))) continue;
    birds.set(id, `${label} (${agent?.state || 'unverified'})`);
  }
  if (birds.size) throw new Error(`Stop or move Antigravity birds before archiving their rooms: ${[...birds.values()].join(', ')}`);
}

function dependencyEdits(root) {
  const changes = new Map(edits.map(path => [path, readFileSync(join(root, path), 'utf8')]));
  const apply = (path, change) => changes.set(path, change(changes.get(path)));
  apply('install.sh', text => text.replace(/ "\$ROOT\/start-swarm\.sh"/g, ''));
  // start-swarm.sh is discarded above, so test fixtures must stop copying it.
  apply('validation/cli-regressions.test.mjs', text => text.replace("['install.sh', 'start-swarm.sh', 'install']", "['install.sh', 'install']"));
  apply('validation/global-install.test.mjs', text => text.replace("'starling', 'start-swarm.sh', 'install.sh'", "'starling', 'install.sh'"));
  apply('docs/benchmark-plan.md', text => text
    .replace(/> Founder, .*?\n(?:> .*\n)*\n/, '')
    .replace(/This repo's own\nresearch note already makes that point \(`COLLABORATION_LESSONS\.md`:[\s\S]*?\)\./,
      'Compare independent attempts with similar total budgets.')
    .replace('the founder or lead allows it', 'the benchmark owner authorizes it')
    .replace("subscription only; lead's ledger check first", 'subscription only')
    .replace('founder approves the number before it starts', 'approve the run budget before starting')
    .replace('API-billed runs go through `mledger.py check` before starting. Nothing runs past stage 1 without the founder\nseeing the stage-1 cost per run.',
      'Review the stage-1 cost per run before approving later API-billed stages.'));
  apply('bridge/spawn-official-antigravity.mjs', text => {
    if (!text.includes('${ROOT}/PROJECT_ROOM.md')) return text;
    return text.replace("import { fileURLToPath } from 'node:url';", "import { fileURLToPath } from 'node:url';\nimport { homeRoomFile } from './multi-swarm.mjs';")
      .replace('${ROOT}/PROJECT_ROOM.md', "${homeRoomFile(ROOT, join(ROOT, 'runtime'))}");
  });
  apply('validation/v2-acceptance.test.mjs', text => {
    const from = text.indexOf('  // Verify ./starling ams judge refuses declared room owner (@orion on #ams-cli) without sending');
    if (from < 0) return text;
    const to = text.indexOf('  // 9. Goal Epoch scoping:', from);
    if (to < 0) throw new Error('Could not locate the end of the checkout-room dependency in v2 acceptance');
    const replacement = String.raw`  // An isolated external room declares the owner so this check never depends on the checkout's own room.
  {
    const fixture = mkdtempSync(join(tmpdir(), 'starling-ams-owner-'));
    try {
      const checkout = join(fixture, 'checkout');
      const room = join(fixture, 'room');
      mkdirSync(join(checkout, 'runtime'), { recursive: true });
      mkdirSync(room);
      for (const path of ['starling', 'bridge', 'adapter', 'ui']) {
        cpSync(join(ROOT, path), join(checkout, path), { recursive: true });
      }
      writeFileSync(join(checkout, 'runtime', 'swarms.json'), JSON.stringify({ swarms: {
        starling: { directory: room },
      } }));
      writeFileSync(join(room, 'PROJECT_ROOM.md'), [
        '# Test room', '', '## Work', '', '| Task | Owner | State | Artifact |', '|---|---|---|---|',
        '| Judge separation probe | @orion | To do #ams-cli | |', '',
      ].join('\n'));
      assert.throws(
        () => execFileSync(process.execPath, ['starling', 'ams', 'judge', '@orion', '--thread', 'ams-cli', '--', 'probe'], {
          cwd: checkout, env: { PATH: process.env.PATH, HOME: fixture, STARLING_PORT: '1' },
          encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 8000,
        }),
        err => String(err.stderr || err.message).includes('AMS Judge Separation Error'),
        './starling ams judge must refuse declared slice owner @orion on #ams-cli',
      );
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  }

`;
    return `${text.slice(0, from).replace('import { existsSync, mkdirSync,', 'import { cpSync, existsSync, mkdirSync,')}${replacement}${text.slice(to)}`;
  });
  apply('.gitignore', text => {
    const movedLines = new Set(['# stray empty files from shell redirects', '/0', '/10',
      'film/**/out/', 'film/**/gen/', 'film/**/captures/', 'work/**/evidence/', 'research/top100-traders/']);
    const block = ['# Private room and production paths', '/PROJECT_ROOM.md', '/adapter/PROJECT_ROOM.md',
      '/background/', '/film/', '/work/', '/research/'];
    const lines = text.trimEnd().split('\n').filter(line => !movedLines.has(line) && !block.includes(line));
    return [...lines, '', ...block, ''].join('\n');
  });
  return new Map([...changes].filter(([path, updated]) => updated !== readFileSync(join(root, path), 'utf8')));
}

function historyMode(root) {
  const version = spawnSync('git', ['filter-repo', '--version'], { cwd: root, encoding: 'utf8' });
  if (version.status === 0) return 'filtered Git history';
  if (/not a git command/.test(version.stderr || '')) return 'per-file git log --follow --binary patches';
  throw version.error || new Error(version.stderr?.trim() || 'Could not check git filter-repo');
}

function createHistory(root, stage, history, revision, mode) {
  mkdirSync(history, { recursive: true });
  if (mode === 'filtered Git history') {
    const repo = join(stage, 'filtered');
    const ref = `refs/heads/archive/starling/${revision.slice(0, 12)}`;
    mkdirSync(repo);
    git(repo, ['init', '--bare', '-q']);
    git(repo, ['fetch', '-q', '--no-tags', root, `${revision}:${ref}`]);
    git(repo, ['symbolic-ref', 'HEAD', ref]);
    git(repo, ['filter-repo', '--force', ...move.flatMap(path => ['--path', path]), '--filename-callback',
      "return None if filename and filename.startswith(b'film/') and b'__pycache__' in filename.split(b'/') else filename"]);
    const tip = git(repo, ['rev-parse', ref]);
    writeFileSync(join(history, 'manifest.json'), JSON.stringify({ revision, mode, ref, tip }, null, 2) + '\n');
    return { repo, ref };
  }

  const historicalPaths = [...new Set(paths(git(root, ['log', '--full-history', '-m', '--format=', '--name-only', '-z', revision, '--', ...move])))]
    .filter(path => !excludedFilm(path)).sort();
  const patches = [];
  for (const path of historicalPaths) {
    const file = `${createHash('sha256').update(path).digest('hex')}.patch`;
    runToFile(join(history, file), 'git', ['log', '--follow', '--binary', '--full-index', '--format=fuller', '-p', revision, '--', path], root);
    patches.push({ path, file });
  }
  writeFileSync(join(history, 'manifest.json'), JSON.stringify({ revision, mode, patches }, null, 2) + '\n');
  return null;
}

function createSnapshot(root, stage, revision) {
  const snapshot = join(stage, 'files');
  const tar = join(stage, 'snapshot.tar');
  mkdirSync(snapshot);
  const tracked = move.filter(path => paths(git(root, ['ls-tree', '-rz', '--name-only', revision, '--', path])).length);
  if (tracked.length) {
    runToFile(tar, 'git', ['archive', '--format=tar', revision, '--', ...tracked], root);
    execFileSync('tar', ['-xf', tar, '-C', snapshot]);
    rmSync(tar);
  }
  for (const path of move) {
    const file = join(root, path);
    if (!stat(file)) continue; // A room already moved by B1 still has its tracked snapshot in git.
    const target = join(snapshot, path);
    mkdirSync(dirname(target), { recursive: true });
    copyTree(file, target, {
      replace: true, include: source => basename(source) !== '.git' && !excludedFilm(relative(root, source)),
    });
  }
  // A cache tracked in the old tree must be omitted too.
  if (existsSync(join(snapshot, 'film'))) {
    const prune = directory => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.name === '__pycache__') rmSync(path, { recursive: true, force: true });
        else if (entry.isDirectory()) prune(path);
      }
    };
    prune(join(snapshot, 'film'));
  }

  return snapshot;
}

function sameFile(source, destination, from, to) {
  if (from.isSymbolicLink() && to.isSymbolicLink()) return readlinkSync(source) === readlinkSync(destination);
  if (!from.isFile() || !to.isFile() || from.size !== to.size || (from.mode & 0o777) !== (to.mode & 0o777)) return false;
  const left = openSync(source, 'r');
  try {
    const right = openSync(destination, 'r');
    try {
      const a = Buffer.alloc(65536);
      const b = Buffer.alloc(a.length);
      for (let length = readSync(left, a); length > 0; length = readSync(left, a)) {
        if (length !== readSync(right, b) || !a.subarray(0, length).equals(b.subarray(0, length))) return false;
      }
      return true;
    } finally { closeSync(right); }
  } finally { closeSync(left); }
}

function copyTree(source, destination, options = {}) {
  if (options.include && !options.include(source)) return;
  const from = stat(source);
  let to = stat(destination);
  if (to && options.replace && !(from.isDirectory() && to.isDirectory())) {
    rmSync(destination, { recursive: true, force: true });
    to = null;
  }
  if (to && from.isDirectory() !== to.isDirectory()) throw new Error(`Archive path conflicts with existing lab content: ${destination}`);
  if (from.isDirectory()) {
    if (!to) mkdirSync(destination, { mode: from.mode & 0o777 });
    for (const name of readdirSync(source)) copyTree(join(source, name), join(destination, name), options);
  } else if (!to) {
    if (from.isSymbolicLink()) symlinkSync(readlinkSync(source), destination);
    else if (from.isFile()) {
      copyFileSync(source, destination);
      utimesSync(destination, from.atime, from.mtime);
    } else throw new Error(`Unsupported archive file type: ${source}`);
  } else if (options.saveConflict && !sameFile(source, destination, from, to)) {
    options.saveConflict(source, destination);
  }
}

function archiveInLab(root, lab, snapshot, revision, history) {
  if (!existsSync(join(lab, '.git'))) {
    mkdirSync(lab, { recursive: true, mode: 0o700 });
    git(lab, ['init', '-q']);
    for (const key of ['user.name', 'user.email']) {
      const value = spawnSync('git', ['config', '--get', key], { cwd: root, encoding: 'utf8' });
      if (value.status === 0) git(lab, ['config', '--local', key, value.stdout.trimEnd()]);
    }
  }
  if (git(lab, ['rev-parse', '--show-toplevel']) !== lab) throw new Error('The lab must be its own Git repository');
  if (git(lab, ['diff', '--cached', '--name-only'])) throw new Error('The lab has staged changes. Commit them before archiving.');
  const archivedPaths = [archive, ...move].filter(path => stat(join(snapshot, path)));
  for (const path of archivedPaths) {
    // Keep newer versions where B1 left them, and save different checkout copies alongside history.
    for (let parent = dirname(join(lab, path)); parent !== lab; parent = dirname(parent)) {
      const info = stat(parent);
      if (info && !info.isDirectory()) throw new Error(`Archive parent is not a directory: ${parent}`);
    }
    mkdirSync(dirname(join(lab, path)), { recursive: true });
    const saveConflict = path === archive ? undefined : (source, destination) => {
      const conflict = join(lab, archive, revision.slice(0, 12), 'checkout-conflicts', relative(lab, destination));
      mkdirSync(dirname(conflict), { recursive: true });
      copyTree(source, conflict, { replace: true });
    };
    copyTree(join(snapshot, path), join(lab, path), { saveConflict });
  }
  const collect = path => {
    if (excludedFilm(path) || basename(path) === '.git') return [];
    const file = join(lab, path);
    return stat(file).isDirectory() ? readdirSync(file).flatMap(name => collect(join(path, name))) : [path];
  };
  execFileSync('git', ['--literal-pathspecs', 'add', '-f', '--pathspec-from-file=-', '--pathspec-file-nul'], {
    cwd: lab, input: archivedPaths.flatMap(collect).join('\0') + '\0',
  });
  if (git(lab, ['diff', '--cached', '--name-only'])) git(lab, ['commit', '-m', `Archive Starling internal files from ${revision.slice(0, 12)}`]);
  if (history) git(lab, ['fetch', '-q', '--no-tags', history.repo, `${history.ref}:${history.ref}`]);
  return git(lab, ['rev-parse', 'HEAD']);
}

async function main() {
  const flags = process.argv.slice(2);
  if (flags.includes('--help') || flags.includes('-h')) { console.log(usage); return; }
  const positional = flags.filter(arg => arg !== '--dry-run');
  if (positional.length !== 1 || positional[0].startsWith('-')) throw new Error(usage);
  const dryRun = flags.includes('--dry-run');
  const root = canonical(git(process.cwd(), ['rev-parse', '--show-toplevel']));
  const lab = canonical(resolve(positional[0]));
  if (within(root, lab) || within(lab, root)) throw new Error('Choose a lab directory separate from the Starling checkout');
  if (!existsSync(join(root, 'bridge', 'swarm-move.mjs'))) throw new Error('Integrate B1 before archiving the internal release files');
  if (git(root, ['diff', '--cached', '--name-only']) || git(root, ['diff', '--name-only', '--', ...edits])) {
    throw new Error('Commit or clear staged changes and changes to the files this migration edits');
  }
  const revision = git(root, ['rev-parse', 'HEAD']);
  const mode = historyMode(root);
  const removal = [...move, ...discard].filter(path => paths(git(root, ['ls-files', '-z', '--', path])).length);
  const changes = dependencyEdits(root);
  const stray = ['0', '10'].filter(path => {
    const info = stat(join(root, path));
    return info?.isFile() && info.size === 0 && !paths(git(root, ['ls-files', '-z', '--', path])).length;
  });
  console.log(JSON.stringify({ dryRun, source: root, lab, copy: move, history: mode,
    removeFromStarling: removal, deleteEmptyRedirects: stray, edit: [...changes.keys()] }, null, 2));
  await checkRooms(root);
  if (dryRun || (!removal.length && !changes.size)) return;

  const stage = mkdtempSync(join(tmpdir(), 'starling-lab-archive-'));
  try {
    const snapshot = createSnapshot(root, stage, revision);
    const history = createHistory(root, stage, join(snapshot, archive, revision.slice(0, 12)), revision, mode);
    const labCommit = archiveInLab(root, lab, snapshot, revision, history);
    console.log(`Lab archive committed at ${labCommit}`);
    await checkRooms(root);
    if (git(root, ['rev-parse', 'HEAD']) !== revision || git(root, ['diff', '--cached', '--name-only'])
      || git(root, ['diff', '--name-only', '--', ...edits])) throw new Error('The public checkout changed during archival. Retry before removing files.');
    if (removal.length) git(root, ['rm', '-r', '-f', '--', ...removal]);
    for (const [path, contents] of changes) writeFileSync(join(root, path), contents);
    if (changes.size) git(root, ['add', '--', ...changes.keys()]);
    const result = spawnSync('git', ['commit', '-m', 'B2: archive internal files outside the product checkout'], { cwd: root, stdio: 'inherit' });
    if (result.error || result.status !== 0) throw result.error || new Error('The Starling commit failed. The archive is committed in the lab.');
    for (const path of stray) {
      const info = stat(join(root, path));
      if (info?.isFile() && info.size === 0) rmSync(join(root, path));
    }
    console.log(`Starling cleanup committed at ${git(root, ['rev-parse', 'HEAD'])}`);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

try { await main(); } catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
NODE
