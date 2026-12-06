import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('..', import.meta.url));

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'starling-global-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const checkout = join(root, 'checkout');
  const home = join(root, 'fixture-home');
  const project = join(root, 'Orbit Tools');
  const bin = join(root, 'tools');
  const hcom = join(bin, 'hcom');
  const paths = [
    'starling', 'start-swarm.sh', 'install.sh', 'install/hcom-release.sh', 'install/hcom-starling.patch',
    '.agents/skills/starling-swarm/SKILL.md', 'bridge/hcom-fast.mjs', 'bridge/multi-swarm.mjs',
  ];
  for (const path of paths) {
    const target = join(checkout, path);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(source, path), target);
  }
  for (const path of [home, project, bin]) mkdirSync(path);
  writeFileSync(hcom, '#!/bin/sh\ncase "$1" in --version) echo "hcom fixture";; list) echo "[]";; esac\n', { mode: 0o755 });
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const env = { HOME: home, PATH: [dirname(process.execPath), bin, '/usr/bin', '/bin'].join(delimiter) };
  const install = (...args) => execFileSync('bash', ['install.sh', '--hcom-bin', hcom, '--no-verify', ...args], {
    cwd: checkout, env, encoding: 'utf-8',
  });
  const cli = join(home, '.local/bin/starling');
  const skills = ['.claude/skills', '.agents/skills', '.gemini/config/skills'].map(path => join(home, path, 'starling-swarm'));
  return { checkout, home, project, env, install, cli, skills };
}

test('install offers independent opt-outs and preserves a foreign command and skill', t => {
  const f = fixture(t);
  f.install('--no-link', '--no-skill');
  assert.equal(existsSync(dirname(f.cli)), false);
  for (const path of f.skills) assert.equal(existsSync(dirname(path)), false);

  mkdirSync(dirname(f.cli), { recursive: true });
  writeFileSync(f.cli, 'foreign command\n', { mode: 0o751 });
  const foreignSkill = join(f.home, 'moved-skill');
  mkdirSync(dirname(f.skills[0]), { recursive: true });
  symlinkSync(foreignSkill, f.skills[0]); // Even a broken link is already claimed.
  const output = f.install();
  assert.match(output, /leaving existing entry .*\.local\/bin\/starling/);
  assert.equal(readFileSync(f.cli, 'utf8'), 'foreign command\n');
  assert.equal(readlinkSync(f.skills[0]), foreignSkill);
  for (const path of f.skills.slice(1)) assert.equal(realpathSync(path), join(f.checkout, '.agents/skills/starling-swarm'));
});

test('the installed command resolves its checkout when called from another directory', t => {
  const f = fixture(t);
  const first = f.install('--dry-run');
  assert.match(first, /would link .*\.local\/bin\/starling/);
  assert.equal(existsSync(join(f.checkout, 'runtime')), false);
  assert.equal(existsSync(f.cli), false);
  assert.match(f.install(), /export PATH="\$HOME\/\.local\/bin:\$PATH"/);
  assert.equal(readlinkSync(f.cli), join(f.checkout, 'starling'));
  for (const path of f.skills) assert.equal(realpathSync(path), join(f.checkout, '.agents/skills/starling-swarm'));
  assert.match(f.install(), /already linked: .*\.local\/bin\/starling/);

  const runtime = join(f.checkout, 'runtime/hcom-state');
  rmSync(runtime, { recursive: true });
  const env = { ...f.env, PATH: `${dirname(f.cli)}${delimiter}${f.env.PATH}` };
  const board = execFileSync('starling', ['board', '--url'], { cwd: f.project, env, encoding: 'utf8' });
  assert.match(board, /127\.0\.0\.1:4399.*swarm=starling/);
  assert.equal(existsSync(runtime), true);
  assert.equal(existsSync(join(f.project, 'runtime')), false);
  assert.equal(existsSync(join(dirname(f.cli), 'runtime')), false);
});
