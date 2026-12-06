import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { renderStarlingSvg } from '../ui/starling.mjs';

const source = fileURLToPath(new URL('..', import.meta.url));
const exec = promisify(execFile);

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
    '.agents/skills/starling-swarm/SKILL.md', '.agents/skills/starling-swarm/agents/openai.yaml',
    '.agents/skills/starling-swarm/assets/starling.svg', 'templates/PROJECT_ROOM.md',
    'bridge/doctor.mjs', 'bridge/hcom-fast.mjs', 'bridge/model-catalog.mjs', 'bridge/multi-swarm.mjs', 'bridge/spawn-launch.mjs',
    'bridge/harness-capacity.mjs',
  ];
  if (existsSync(join(source, 'bridge/agy-ls.mjs'))) paths.push('bridge/agy-ls.mjs');
  for (const path of paths) {
    const target = join(checkout, path);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(source, path), target);
  }
  writeFileSync(join(checkout, 'bridge/project-to-swarm-board.mjs'), 'export async function writeSwarmBoardProjection() {}\n');
  for (const path of [home, project, bin]) mkdirSync(path);
  writeFileSync(hcom, '#!/bin/sh\ncase "$1" in --version) echo "hcom fixture";; list) echo "[]";; esac\n', { mode: 0o755 });
  writeFileSync(join(bin, 'codex'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const env = { HOME: home, PATH: [dirname(process.execPath), bin, '/usr/bin', '/bin'].join(delimiter) };
  const install = (...args) => execFileSync('bash', ['install.sh', '--hcom-bin', hcom, '--no-verify', ...args], {
    cwd: checkout, env, encoding: 'utf-8',
  });
  const cli = join(home, '.local/bin/starling');
  const skills = ['.claude/skills', '.agents/skills', '.gemini/config/skills'].map(path => join(home, path, 'starling-swarm'));
  return { root, checkout, home, project, env, install, cli, skills };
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

test('the installed skill carries its bird icon for Antigravity and Codex', t => {
  const f = fixture(t);
  f.install();
  const [, codex, antigravity] = f.skills;

  // Antigravity reads metadata.logo from the SKILL.md frontmatter: a path inside the skill folder, never absolute.
  const frontmatter = readFileSync(join(antigravity, 'SKILL.md'), 'utf8').match(/^---\n([\s\S]*?)\n---\n/)[1];
  const logo = frontmatter.match(/^metadata:\n(?:  .*\n)*?  logo: (\S+)$/m)?.[1];
  assert.equal(logo, 'assets/starling.svg');
  assert.deepEqual(frontmatter.match(/^[a-z_-]+(?=:)/gm), ['name', 'description', 'metadata'], 'only metadata is added to the frontmatter');

  // Codex reads interface.icon_small and icon_large from agents/openai.yaml: relative paths under assets/.
  const openai = readFileSync(join(codex, 'agents/openai.yaml'), 'utf8');
  assert.match(openai, /^interface:\n/);
  for (const field of ['icon_small', 'icon_large']) {
    const icon = openai.match(new RegExp(`^  ${field}: "\\./(assets/[^"]+)"$`, 'm'))?.[1];
    assert.equal(icon, logo, `${field} is the same file Antigravity draws`);
  }

  // The file is linked with the folder, so every harness finds it, and it is the bird as the UI draws it now.
  const bird = renderStarlingSvg({ variant: 'cobalt', size: 128, detail: 'mini', theme: 'dark', label: 'Starling', idPrefix: 'skill-' }) + '\n';
  for (const skill of f.skills) {
    assert.equal(readFileSync(join(skill, logo), 'utf8'), bird, 'the skill icon is stale: run node ui/export-characters.mjs');
  }
  assert.equal(/<defs|Gradient|<script|href=/.test(bird), false, 'the icon is flat, self-contained art that survives 14 pixels');
});

test('up from another project infers its room while explicit flags keep precedence', async t => {
  const f = fixture(t);
  f.install();
  const snapshots = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    res.setHeader('content-type', 'application/json');
    if (url.pathname === '/api/health') return res.end(JSON.stringify({ ok: true, root: f.checkout }));
    if (url.pathname === '/api/snapshot') {
      snapshots.push(url.searchParams.get('swarm') || 'starling');
      return res.end(JSON.stringify({ model: { agents: [] } }));
    }
    res.writeHead(404).end('{}');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const env = { ...f.env, PATH: `${dirname(f.cli)}${delimiter}${f.env.PATH}`, STARLING_PORT: String(server.address().port) };
  const flags = ['up', '--lead', 'cli', '--claude', '0', '--codex', '0', '--antigravity', '0'];
  const up = (cwd, ...args) => exec('starling', [...flags, ...args], { cwd, env, timeout: 8000 });
  const registryPath = join(f.checkout, 'runtime/swarms.json');
  const swarms = () => JSON.parse(readFileSync(registryPath, 'utf8')).swarms;
  const room = join(f.project, 'PROJECT_ROOM.md');
  const { stdout } = await up(f.project);
  assert.match(stdout, /orbit-tools/);
  assert.ok(stdout.includes(f.project));
  assert.equal(swarms()['orbit-tools'].directory, f.project);
  assert.equal(snapshots.at(-1), 'orbit-tools');
  assert.equal(existsSync(join(f.project, 'runtime')), false);
  assert.equal(readFileSync(room, 'utf8'), readFileSync(join(source, 'templates/PROJECT_ROOM.md'), 'utf8'));
  writeFileSync(room, '# Preserve this room\n');
  await up(f.project);
  assert.equal(readFileSync(room, 'utf8'), '# Preserve this room\n');

  const other = join(f.root, 'other', 'Orbit Tools');
  mkdirSync(other, { recursive: true });
  await assert.rejects(up(other), /already uses .*Orbit Tools.*--swarm/);
  assert.equal(existsSync(join(other, 'PROJECT_ROOM.md')), false);
  await up(other, '--swarm', 'orbit-tools');
  assert.equal(swarms()['orbit-tools'].directory, f.project);
  await up(other, '--dir', f.project, '--swarm', 'explicit', '--integrator', '@tern');
  assert.equal(swarms().explicit.directory, f.project);
  assert.equal(swarms().explicit.integrator, 'tern');

  const reserved = join(f.root, 'starling');
  mkdirSync(reserved);
  await up(f.checkout);
  const home = swarms().starling;
  assert.equal(home.directory, join(f.home, '.starling', 'rooms', 'starling'));
  const homeRoom = join(home.directory, 'PROJECT_ROOM.md');
  const homeBytes = readFileSync(homeRoom, 'utf8');

  await up(f.checkout, '--dir', '.');
  assert.equal(snapshots.at(-1), 'starling', '--dir . from the checkout must select the home swarm');
  assert.equal(swarms()['starling-project'], undefined);
  assert.deepEqual(swarms().starling, home);

  // Kite's counterfactual: --dir alone must not repoint the registered home.
  await up(f.checkout, '--dir', reserved);
  assert.deepEqual(swarms().starling, home);
  assert.equal(readFileSync(homeRoom, 'utf8'), homeBytes);
  assert.equal(swarms()['starling-project'].directory, reserved);
  assert.equal(snapshots.at(-1), 'starling-project');

  await up(reserved);
  assert.equal(swarms()['starling-project'].directory, reserved);
  await up(f.checkout, '--dir', reserved, '--swarm', 'named-project');
  assert.equal(swarms()['named-project'].directory, reserved);
  assert.deepEqual(swarms().starling, home);
});
