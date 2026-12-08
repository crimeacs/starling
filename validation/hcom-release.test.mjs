import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const exec = promisify(execFile);

function bashReleaseBase(rootDir, env = {}) {
  return execFileSync(
    'bash',
    ['--norc', '--noprofile', '-euo', 'pipefail', '-c', 'source "$1" && hcom_release_base', '--', join(ROOT, 'install/hcom-release.sh')],
    {
      encoding: 'utf8',
      env: {
        HOME: rootDir,
        PATH: process.env.PATH,
        ROOT: rootDir,
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  ).trim();
}

function makeFixture(t, { withGit = false, origin = null, tag = null } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'starling-hcom-release-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const checkout = join(base, 'checkout');
  const home = join(base, 'home');
  const bin = join(base, 'bin');
  mkdirSync(checkout, { recursive: true });
  mkdirSync(home, { recursive: true });
  mkdirSync(bin, { recursive: true });

  const files = [
    'starling',
    'install.sh',
    'install/hcom-release.sh',
    'install/hcom-starling.patch',
    '.agents/skills/starling-swarm/SKILL.md',
    'templates/PROJECT_ROOM.md',
  ];
  cpSync(join(ROOT, 'bridge'), join(checkout, 'bridge'), { recursive: true });
  for (const rel of files) {
    const src = join(ROOT, rel);
    if (!existsSync(src)) continue;
    const dst = join(checkout, rel);
    mkdirSync(dirname(dst), { recursive: true });
    copyFileSync(src, dst);
  }
  chmodSync(join(checkout, 'install.sh'), 0o755);
  chmodSync(join(checkout, 'starling'), 0o755);

  writeFileSync(
    join(bin, 'codex'),
    '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "Codex fixture"; else echo "Logged in using fixture"; fi\n',
    { mode: 0o755 },
  );

  if (withGit) {
    const gitEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@starling.local',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@starling.local',
    };
    execFileSync('git', ['init', '-q', checkout], { env: gitEnv });
    if (origin !== null) {
      execFileSync('git', ['-C', checkout, 'remote', 'add', 'origin', origin], { env: gitEnv });
    }
    if (tag !== null) {
      execFileSync('git', ['-C', checkout, 'add', 'install.sh'], { env: gitEnv });
      execFileSync('git', ['-C', checkout, 'commit', '-q', '-m', 'init'], { env: gitEnv });
      execFileSync('git', ['-C', checkout, 'tag', tag], { env: gitEnv });
    }
  }

  return {
    base,
    checkout,
    home,
    bin,
    env: {
      HOME: home,
      PATH: [dirname(process.execPath), bin, '/usr/bin', '/bin'].join(delimiter),
    },
  };
}

test('hcom_release_base resolves GitHub origins, tags, overrides, and rejects non-GitHub origins', t => {
  const f = makeFixture(t);

  // Override wins unconditionally
  assert.equal(
    bashReleaseBase(f.checkout, { STARLING_RELEASE_URL: 'https://mirror.example.com/starling/' }),
    'https://mirror.example.com/starling',
  );

  // Tarball (no .git): falls back to crimeacs/starling/releases/latest/download
  assert.equal(
    bashReleaseBase(f.checkout),
    'https://github.com/crimeacs/starling/releases/latest/download',
  );

  // Even when a tarball lives inside a parent git repo, do not inherit the parent repo's origin
  const parentRepo = join(f.base, 'parent-repo');
  mkdirSync(parentRepo);
  execFileSync('git', ['init', '-q', parentRepo]);
  execFileSync('git', ['-C', parentRepo, 'remote', 'add', 'origin', 'https://gitlab.com/other/parent.git']);
  const nestedTarball = join(parentRepo, 'vendor', 'starling');
  mkdirSync(nestedTarball, { recursive: true });
  assert.equal(
    bashReleaseBase(nestedTarball),
    'https://github.com/crimeacs/starling/releases/latest/download',
  );

  // Custom STARLING_DEFAULT_REPO and explicit empty opt-out
  assert.equal(
    bashReleaseBase(f.checkout, { STARLING_DEFAULT_REPO: 'fork-owner/starling' }),
    'https://github.com/fork-owner/starling/releases/latest/download',
  );
  assert.throws(() => bashReleaseBase(f.checkout, { STARLING_DEFAULT_REPO: '' }));

  // Git repo with no origin (unborn HEAD) and with tagged HEAD
  const noOrigin = makeFixture(t, { withGit: true });
  assert.equal(
    bashReleaseBase(noOrigin.checkout),
    'https://github.com/crimeacs/starling/releases/latest/download',
  );
  const noOriginTagged = makeFixture(t, { withGit: true, tag: 'v0.2.0' });
  assert.equal(
    bashReleaseBase(noOriginTagged.checkout),
    'https://github.com/crimeacs/starling/releases/download/v0.2.0',
  );

  // GitHub origin formats + tag at HEAD
  for (const remote of [
    'https://github.com/acme/starling.git',
    'https://github.com/acme/starling/',
    'git@github.com:acme/starling.git',
    'ssh://git@github.com/acme/starling.git',
  ]) {
    const gh = makeFixture(t, { withGit: true, origin: remote });
    assert.equal(bashReleaseBase(gh.checkout), 'https://github.com/acme/starling/releases/latest/download', remote);
  }
  const ghTagged = makeFixture(t, { withGit: true, origin: 'git@github.com:acme/starling.git', tag: 'v0.2.0' });
  assert.equal(bashReleaseBase(ghTagged.checkout), 'https://github.com/acme/starling/releases/download/v0.2.0');

  // Non-GitHub / local origins MUST still fail
  for (const badRemote of [
    'https://gitlab.com/foo/bar.git',
    '/tmp/local-starling',
    'file:///tmp/local-starling',
    'https://github.com/acme',
    'https://github.com/acme/starling/extra',
  ]) {
    const bad = makeFixture(t, { withGit: true, origin: badRemote });
    assert.throws(() => bashReleaseBase(bad.checkout), `expected non-GitHub/invalid origin to fail: ${badRemote}`);
  }
});

test('origin-less tarball install.sh --dry-run resolves default GitHub release URL without touching HOME', t => {
  const f = makeFixture(t);
  const out = execFileSync('bash', ['install.sh', '--dry-run'], {
    cwd: f.checkout,
    env: f.env,
    encoding: 'utf8',
  });
  assert.match(out, /would download and verify https:\/\/github\.com\/crimeacs\/starling\/releases\/latest\/download\/hcom-/);
  assert.doesNotMatch(out, /no GitHub release source for origin/);
  assert.doesNotMatch(out, /falling back to the hcom source build/);
  assert.equal(existsSync(join(f.home, '.hcom')), false);
  assert.equal(existsSync(join(f.checkout, 'runtime')), false);
});

test('install.sh rejects unconfigured rustup cargo shim before cloning hcom-swarm', async t => {
  // Non-GitHub origin forces source fallback even without STARLING_DEFAULT_REPO=""
  const f = makeFixture(t, { withGit: true, origin: 'https://gitlab.com/acme/starling.git' });
  const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
  const cloneMarker = join(f.base, 'git-clone-called');

  // Wrap git only to detect if install.sh attempts to clone hcom-swarm
  writeFileSync(
    join(f.bin, 'git'),
    `#!/bin/sh
if [ "$1" = "clone" ]; then
  echo "$*" > ${JSON.stringify(cloneMarker)}
fi
exec ${JSON.stringify(realGit)} "$@"
`,
    { mode: 0o755 },
  );
  // Simulate unconfigured rustup shim: `command -v cargo` succeeds, `cargo --version` fails
  writeFileSync(
    join(f.bin, 'cargo'),
    `#!/bin/sh
echo "error: rustup could not choose a version of cargo to run, because it wasn't told which to use" >&2
exit 1
`,
    { mode: 0o755 },
  );

  await assert.rejects(
    exec('bash', ['install.sh', '--no-verify'], { cwd: f.checkout, env: f.env }),
    err => {
      assert.equal(err.code, 1);
      assert.match(err.stderr, /no Rust toolchain is configured.*rustup default stable/i);
      assert.equal(existsSync(cloneMarker), false, 'must not clone hcom-swarm when cargo shim cannot run');
      assert.equal(existsSync(join(f.checkout, 'hcom-swarm')), false);
      return true;
    },
  );
});

test('install.sh gives actionable hint when cargo build fails on freshly cloned hcom-swarm', async t => {
  const f = makeFixture(t, { withGit: true, origin: 'https://gitlab.com/acme/starling.git' });
  const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
  const hcomSrc = join(f.checkout, 'hcom-swarm');

  // Intercept only git operations targeting hcom-swarm so we exercise the fresh-clone -> cargo build failure path offline
  writeFileSync(
    join(f.bin, 'git'),
    `#!/bin/sh
case "$*" in
  *"clone "*"$HCOM_REPO"*|*"clone "*"https://github.com/aannoo/hcom.git"*)
    mkdir -p ${JSON.stringify(join(hcomSrc, '.git'))}
    printf '[package]\nname = "hcom"\nversion = "0.7.31"\n' > ${JSON.stringify(join(hcomSrc, 'Cargo.toml'))}
    exit 0
    ;;
esac
if [ "$1" = "-C" ] && [ "$2" = ${JSON.stringify(hcomSrc)} ]; then
  exit 0
fi
exec ${JSON.stringify(realGit)} "$@"
`,
    { mode: 0o755 },
  );
  writeFileSync(
    join(f.bin, 'cargo'),
    `#!/bin/sh
if [ "$1" = "--version" ]; then
  echo "cargo 1.85.0"
  exit 0
fi
echo "error: simulated cargo build failure" >&2
exit 101
`,
    { mode: 0o755 },
  );

  await assert.rejects(
    exec('bash', ['install.sh', '--no-verify'], { cwd: f.checkout, env: f.env }),
    err => {
      assert.equal(err.code, 1);
      assert.match(err.stderr, /cargo build failed on freshly cloned .*hcom-swarm/);
      assert.match(err.stderr, /--hcom-bin PATH/);
      return true;
    },
  );
});

test('fetch_prebuilt_hcom and cached/built hcom checks never write outside runtime/hcom-state to HOME/.hcom', async t => {
  const f = makeFixture(t);
  const asset = execFileSync(
    'bash',
    ['--norc', '--noprofile', '-euo', 'pipefail', '-c', 'source "$1" && hcom_asset_name', '--', join(ROOT, 'install/hcom-release.sh')],
    { encoding: 'utf8', env: { HOME: f.home, PATH: process.env.PATH, ROOT: f.checkout }, stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim();

  // Package a fake hcom binary that mimics upstream hcom writing update_check.attempt when HCOM_DIR/HCOM_UPDATE_VERIFY are missing
  const stage = join(f.base, 'stage');
  mkdirSync(stage);
  const probeLog = join(f.base, 'probe.log');
  writeFileSync(
    join(stage, 'hcom'),
    `#!/bin/sh
target="\${HCOM_DIR:-\$HOME/.hcom}/.tmp/flags"
if [ "\${HCOM_UPDATE_VERIFY:-1}" != "0" ] || [ -z "\${HCOM_DIR:-}" ]; then
  mkdir -p "$target"
  touch "$target/update_check.attempt"
fi
echo "HCOM_DIR=\${HCOM_DIR:-} HCOM_UPDATE_VERIFY=\${HCOM_UPDATE_VERIFY:-} args=$*" >> ${JSON.stringify(probeLog)}
case "$1" in
  --version) echo "hcom 0.7.31-fixture" ;;
  claude) echo "usage: hcom claude [--instance-name NAME]" ;;
esac
`,
    { mode: 0o755 },
  );
  const tarPath = join(f.base, asset);
  execFileSync('tar', ['-czf', tarPath, '-C', stage, 'hcom']);
  const tarBytes = readFileSync(tarPath);
  const sha = createHash('sha256').update(tarBytes).digest('hex');
  const sums = `${sha}  ${asset}\n`;

  const server = createServer((req, res) => {
    if (req.url === '/SHA256SUMS') {
      res.writeHead(200, { 'content-type': 'text/plain' }).end(sums);
      return;
    }
    if (req.url === `/${asset}`) {
      res.writeHead(200, { 'content-type': 'application/gzip' }).end(tarBytes);
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  t.after(() => {
    server.closeAllConnections?.();
    return new Promise(resolveClose => server.close(resolveClose));
  });
  const releaseUrl = `http://127.0.0.1:${server.address().port}`;

  // 1. Fresh download via STARLING_RELEASE_URL (async so event loop serves HTTP requests)
  const { stdout: out1 } = await exec('bash', ['install.sh', '--no-link', '--no-skill', '--no-verify'], {
    cwd: f.checkout,
    env: { ...f.env, STARLING_RELEASE_URL: releaseUrl },
    encoding: 'utf8',
  });
  assert.match(out1, new RegExp(`downloaded and verified prebuilt hcom: ${asset.replaceAll('.', '\\.')}`));
  assert.equal(existsSync(join(f.home, '.hcom')), false, 'HOME/.hcom must never be created during prebuilt verify');

  // 2. Second run uses cached prebuilt hcom and still keeps HOME/.hcom untouched
  const { stdout: out2 } = await exec('bash', ['install.sh', '--no-link', '--no-skill', '--no-verify'], {
    cwd: f.checkout,
    env: f.env,
    encoding: 'utf8',
  });
  assert.match(out2, new RegExp(`using cached prebuilt hcom: ${asset.replaceAll('.', '\\.')}`));
  assert.equal(existsSync(join(f.home, '.hcom')), false, 'HOME/.hcom must remain absent on cached prebuilt check');

  // 3. Existing source-built hcom-swarm/target/release/hcom check also keeps HOME/.hcom untouched
  const builtDir = join(f.checkout, 'hcom-swarm/target/release');
  mkdirSync(builtDir, { recursive: true });
  copyFileSync(join(stage, 'hcom'), join(builtDir, 'hcom'));
  chmodSync(join(builtDir, 'hcom'), 0o755);
  const { stdout: out3 } = await exec('bash', ['install.sh', '--no-link', '--no-skill', '--no-verify'], {
    cwd: f.checkout,
    env: f.env,
    encoding: 'utf8',
  });
  assert.match(out3, /hcom already built:/);
  assert.equal(existsSync(join(f.home, '.hcom')), false, 'HOME/.hcom must remain absent on built hcom probe');

  const logs = readFileSync(probeLog, 'utf8').trim().split('\n');
  assert.ok(logs.length >= 4, `expected at least 4 hcom probes, got ${logs.length}`);
  for (const line of logs) {
    assert.match(line, /HCOM_DIR=\S+ HCOM_UPDATE_VERIFY=0/, `unhermetic probe: ${line}`);
    assert.equal(line.includes(join(f.home, '.hcom')), false, `probe pointed at HOME/.hcom: ${line}`);
  }
});

test('docs/benchmark-results.md contains no private work/ links and all relative repo links resolve', () => {
  const mdPath = join(ROOT, 'docs/benchmark-results.md');
  const md = readFileSync(mdPath, 'utf8');
  assert.doesNotMatch(md, /\]\([^)]*work\/hardbench\//);
  assert.doesNotMatch(md, /\]\([^)]*(?:STAGE2-REPORT|PROTOCOL|audit)\.md/);

  for (const match of md.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
    const target = match[1];
    if (/^https?:\/\//.test(target) || target.startsWith('#')) continue;
    const cleanTarget = target.split('#')[0];
    const resolved = resolve(dirname(mdPath), cleanTarget);
    assert.equal(existsSync(resolved), true, `broken link in docs/benchmark-results.md: ${target}`);
  }
});
