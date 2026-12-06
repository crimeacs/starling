import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../..', import.meta.url));
const repo = process.env.STARLING_B2_TEST_SOURCE || source;
const branch = process.env.STARLING_B2_TEST_BRANCH || 'main';
const hcom = process.env.STARLING_B2_TEST_HCOM;
const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
const temp = realpathSync(mkdtempSync(join(tmpdir(), 'starling-b2-test-')));
const root = join(temp, 'starling');
const lab = join(temp, 'lab');
const home = join(temp, 'home');
mkdirSync(home);
const env = {
  HOME: home, PATH: process.env.PATH, STARLING_PORT: '1', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Migration Fixture', GIT_AUTHOR_EMAIL: 'migration@example.invalid',
  GIT_COMMITTER_NAME: 'Migration Fixture', GIT_COMMITTER_EMAIL: 'migration@example.invalid',
};
const run = (cwd, command, args, opts = {}) => execFileSync(command, args, {
  cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000, ...opts,
}).trimEnd();
const git = (cwd, ...args) => run(cwd, 'git', args);
const script = join(root, 'work', 'release', 'b2-move.sh');
const migrate = (...args) => run(root, 'bash', [script, lab, ...args], { timeout: 300000 });
const pattern = 'anovosel|foresyn|sweat|novoselov';
const way = path => resolve(root, path);

try {
  git(temp, 'clone', '--quiet', '--shared', '--single-branch', '--branch', branch, repo, root);
  git(root, 'config', 'user.name', 'Migration Fixture');
  git(root, 'config', 'user.email', 'migration@example.invalid');
  for (const file of ['b2-move.sh', 'b2-move.test.mjs']) {
    const path = join('work', 'release', file);
    copyFileSync(join(source, path), way(path));
    git(root, 'add', '--', path);
  }
  git(root, 'commit', '-qm', 'Fixture: include the release migration');
  const before = git(root, 'rev-parse', 'HEAD');

  mkdirSync(way('research/subdir'), { recursive: true });
  writeFileSync(way('research/subdir/notes.txt'), 'Untracked research');
  mkdirSync(way('film/tools/__pycache__'), { recursive: true });
  writeFileSync(way('film/tools/__pycache__/stale.pyc'), 'Remove this cache');
  writeFileSync(way('0'), '');
  writeFileSync(way('10'), '');

  const firstDry = JSON.parse(migrate('--dry-run'));
  assert.equal(firstDry.dryRun, true);
  assert.ok(firstDry.copy.includes('work'));
  assert.ok(firstDry.removeFromStarling.includes('ui/validation-results.json'));
  assert.equal(git(root, 'rev-parse', 'HEAD'), before);
  assert.equal(existsSync(lab), false);

  const release = way('work/release');
  mkdirSync(way('runtime/hcom-state'), { recursive: true });
  writeFileSync(way('runtime/swarms.json'), JSON.stringify({ swarms: {
    release: { directory: release, roomFile: join(release, 'PROJECT_ROOM.md') },
  } }));
  const db = new DatabaseSync(way('runtime/hcom-state/hcom.db'));
  db.exec(`CREATE TABLE instances (name TEXT, tag TEXT, status TEXT, tool TEXT, directory TEXT, created_at REAL);`);
  db.prepare('INSERT INTO instances VALUES (?, ?, ?, ?, ?, ?)').run('moth', 'release', 'active', 'codex', release, 1);
  assert.throws(() => migrate(), err => err.status === 1 && /live birds.*release-moth/.test(err.stderr));
  assert.equal(existsSync(lab), false);
  assert.equal(git(root, 'rev-parse', 'HEAD'), before);

  const movedRoom = join(lab, 'work', 'release');
  mkdirSync(movedRoom, { recursive: true });
  writeFileSync(join(movedRoom, 'PROJECT_ROOM.md'), 'Room already moved by B1');
  db.prepare('UPDATE instances SET directory = ?').run(movedRoom);
  db.close();
  writeFileSync(way('runtime/swarms.json'), JSON.stringify({ swarms: {
    release: { directory: movedRoom, roomFile: join(movedRoom, 'PROJECT_ROOM.md') },
  } }));

  const migrated = migrate();
  assert.match(migrated, /Lab archive committed at [a-f0-9]+/);
  assert.match(migrated, /Starling cleanup committed at [a-f0-9]+/);
  assert.equal(git(root, 'rev-parse', 'HEAD^'), before);
  assert.equal(git(root, 'status', '--short'), '');
  assert.equal(existsSync(way('0')), false);
  assert.equal(existsSync(way('10')), false);
  assert.equal(readFileSync(join(movedRoom, 'PROJECT_ROOM.md'), 'utf8'), 'Room already moved by B1');
  assert.equal(readFileSync(join(lab, 'research/subdir/notes.txt'), 'utf8'), 'Untracked research');
  assert.equal(existsSync(join(lab, 'film/tools/__pycache__/stale.pyc')), false);
  for (const path of ['README.md', 'templates/PROJECT_ROOM.md', 'validation/HCOM_LICENSE.txt', 'validation/swarm-move.test.mjs']) {
    assert.ok(git(root, 'ls-files', '--error-unmatch', path));
  }
  for (const path of ['ui/validation-results.json', 'start-swarm.sh']) assert.equal(existsSync(join(lab, path)), false);
  assert.doesNotMatch(readFileSync(way('install.sh'), 'utf8'), /start-swarm\.sh/);
  assert.doesNotMatch(readFileSync(way('docs/benchmark-plan.md'), 'utf8'), /COLLABORATION_LESSONS\.md|mledger\.py/);
  assert.match(readFileSync(way('bridge/spawn-official-antigravity.mjs'), 'utf8'), /Read \$\{homeRoomFile\(/);
  assert.match(readFileSync(way('validation/v2-acceptance.test.mjs'), 'utf8'), /starling-ams-owner-/);

  const manifestPath = join('.starling-history', before.slice(0, 12), 'manifest.json');
  assert.notEqual(git(lab, 'show', `HEAD:${dirname(manifestPath)}/checkout-conflicts/work/release/PROJECT_ROOM.md`),
    'Room already moved by B1');
  const history = JSON.parse(git(lab, 'show', `HEAD:${manifestPath}`));
  if (history.ref) {
    assert.equal(git(lab, 'rev-parse', history.ref), history.tip);
    assert.ok(git(lab, 'log', '--oneline', history.ref, '--', 'HANDOVER.md').length);
    assert.doesNotMatch(git(lab, 'ls-tree', '-r', '--name-only', history.ref), /(?:^|\n)(?:README\.md|ui\/validation-results\.json|film\/.*__pycache__\/)/);
  } else {
    const item = history.patches.find(patch => patch.path === 'HANDOVER.md');
    assert.match(git(lab, 'show', `HEAD:${dirname(manifestPath)}/${item.file}`), /diff --git a\/HANDOVER\.md/);
  }

  const grep = (...args) => spawnSync('git', ['grep', '-inE', pattern, ...args], { cwd: root, env, encoding: 'utf8' });
  const cleaned = grep('HEAD');
  assert.equal(cleaned.status, 1, cleaned.stdout || cleaned.stderr);
  const keep = way('docs/benchmark-plan.md');
  const contents = readFileSync(keep, 'utf8');
  writeFileSync(keep, `${contents}\nFixture path ${join('/Users', 'anovosel', 'Documents', 'starling')}\n`);
  const planted = grep('--', 'docs/benchmark-plan.md');
  assert.equal(planted.status, 0);
  assert.match(planted.stdout, /docs\/benchmark-plan\.md:.*Fixture path/);
  writeFileSync(keep, contents);
  console.log(`B2 archive, live-bird refusal, and planted privacy check passed (${history.mode}).`);

  if (hcom) {
    rmSync(way('runtime/hcom-state'), { recursive: true, force: true });
    mkdirSync(way('runtime/bin'), { recursive: true });
    copyFileSync(resolve(hcom), way('runtime/bin/hcom'));
    const verification = spawnSync(process.execPath, ['./starling', 'verify', '--json'], {
      cwd: root, env, encoding: 'utf8', timeout: 240000, maxBuffer: 4 * 1024 * 1024,
    });
    if (verification.error) throw verification.error;
    const result = JSON.parse(verification.stdout);
    console.log(`Starling verify passed ${result.passed}/${result.total} in the cleaned clone.`);
    assert.ok(result.ok, JSON.stringify(result.suites.filter(suite => !suite.ok)));
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
