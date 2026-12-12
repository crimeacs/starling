import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { renderStarlingSvg } from '../ui/starling.mjs';

const source = fileURLToPath(new URL('..', import.meta.url));
const exec = promisify(execFile);

function fixture(t, { board = false } = {}) {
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
  if (existsSync(join(source, 'bridge/runnable.mjs'))) paths.push('bridge/runnable.mjs');
  for (const path of paths) {
    const target = join(checkout, path);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(source, path), target);
  }
  // The smoke check serves the demo board, so those tests get the board's own code.
  if (board) for (const dir of ['adapter', 'bridge', 'ui']) cpSync(join(source, dir), join(checkout, dir), { recursive: true });
  else writeFileSync(join(checkout, 'bridge/project-to-swarm-board.mjs'), 'export async function writeSwarmBoardProjection() {}\n');
  for (const path of [home, project, bin]) mkdirSync(path);
  writeFileSync(hcom, '#!/bin/sh\ncase "$1" in --version) echo "hcom fixture";; list) echo "[]";; esac\n', { mode: 0o755 });
  // With the board the fixture is a complete install, so its Codex is logged in and doctor ends Ready.
  writeFileSync(join(bin, 'codex'), board
    ? '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "Codex fixture"; else echo "Logged in using fixture"; fi\n'
    : '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const env = { HOME: home, PATH: [dirname(process.execPath), bin, '/usr/bin', '/bin'].join(delimiter) };
  const install = (...args) => execFileSync('bash', ['install.sh', '--hcom-bin', hcom, '--no-verify', ...args], {
    cwd: checkout, env, encoding: 'utf-8',
  });
  const cli = join(home, '.local/bin/starling');
  // Claude Code reads ~/.claude/skills; Codex reads ~/.codex/skills ($CODEX_HOME/skills) and ~/.agents/skills; Antigravity reads ~/.agents/skills.
  const skills = ['.claude/skills', '.codex/skills', '.agents/skills'].map(path => join(home, path, 'starling-swarm'));
  // Where installs up to v0.1.1 also linked the skill; Antigravity does not read it.
  const oldSkill = join(home, '.gemini/config/skills/starling-swarm');
  // The installer as a newcomer runs it: no --no-verify. Resolves with its exit code, its output, and when each
  // chunk of it arrived (ms before the installer exited).
  const installAsTyped = (...args) => new Promise((resolve, reject) => {
    const child = spawn('bash', ['install.sh', '--hcom-bin', hcom, ...args], {
      cwd: checkout, env: { ...env, STARLING_PORT: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const chunks = [];
    const timer = setTimeout(() => child.kill('SIGKILL'), 90000);
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', text => chunks.push({ text, at: Date.now() }));
    child.on('error', reject);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const end = Date.now();
      const output = chunks.map(chunk => chunk.text).join('');
      const msBeforeExit = pattern => { const hit = chunks.find(chunk => pattern.test(chunk.text)); return hit ? end - hit.at : null; };
      resolve({ code, signal, output, msBeforeExit });
    });
  });
  // Replace every suite ./starling verify would run with a stub that records that it ran.
  const ranLog = join(root, 'suites-ran.log');
  const stubSuites = (bodies = {}) => {
    const names = Array.from(readFileSync(join(checkout, 'starling'), 'utf8')
      .matchAll(/\['((?:ui|adapter|bridge|validation|bench|git)\/[\w./-]+\.mjs)', join\(ROOT,/g), match => match[1]);
    assert.ok(names.length > 20, `found the suite list in ./starling (${names.length} names)`);
    for (const name of names) {
      mkdirSync(dirname(join(checkout, name)), { recursive: true });
      writeFileSync(join(checkout, name), `import { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(ranLog)}, ${JSON.stringify(name + '\n')});\n${bodies[name] || "console.log('STUB_OK');"}\n`);
    }
    return names;
  };
  const suitesRan = () => (existsSync(ranLog) ? readFileSync(ranLog, 'utf8').trim().split('\n') : []);
  return { root, checkout, home, project, env, install, installAsTyped, stubSuites, suitesRan, cli, skills, oldSkill };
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

  // CLAUDE_CONFIG_DIR and CODEX_HOME overrides redirect their respective per-harness skill links.
  const customClaude = join(f.home, 'custom-claude');
  const customCodex = join(f.home, 'custom-codex');
  execFileSync('bash', ['install.sh', '--hcom-bin', join(f.root, 'tools/hcom'), '--no-verify'], {
    cwd: f.checkout,
    env: { ...f.env, CLAUDE_CONFIG_DIR: customClaude, CODEX_HOME: customCodex },
    encoding: 'utf-8',
  });
  assert.equal(realpathSync(join(customClaude, 'skills/starling-swarm')), join(f.checkout, '.agents/skills/starling-swarm'));
  assert.equal(realpathSync(join(customCodex, 'skills/starling-swarm')), join(f.checkout, '.agents/skills/starling-swarm'));
});

test('install makes no link in ~/.gemini/config/skills, and removes an older install\'s link there only when it is its own', t => {
  const f = fixture(t);
  const ours = join(f.checkout, '.agents/skills/starling-swarm');
  const lstat = path => { try { return lstatSync(path); } catch { return null; } };
  // TMPDIR itself may contain ".gemini" (e.g. an Antigravity scratch dir); strip f.root so only HOME entries match.
  const stripRoot = s => s.replaceAll(f.root, '<tmp>');

  // A fresh install: three skill links, and nothing under ~/.gemini.
  const fresh = f.install();
  for (const path of f.skills) assert.equal(realpathSync(path), ours);
  assert.equal(existsSync(join(f.home, '.gemini')), false, 'no folder is made for a link nothing reads');
  assert.doesNotMatch(stripRoot(fresh), /\.gemini/);

  // An older install's link, pointing at this checkout: --dry-run says so and leaves it; an install removes it.
  mkdirSync(dirname(f.oldSkill), { recursive: true });
  symlinkSync(ours, f.oldSkill);
  assert.match(stripRoot(f.install('--dry-run')), /would remove .*\.gemini\/config\/skills\/starling-swarm/);
  assert.equal(readlinkSync(f.oldSkill), ours);
  // --no-skill touches no skill link, this one included.
  f.install('--no-skill');
  assert.equal(readlinkSync(f.oldSkill), ours);
  assert.match(stripRoot(f.install()), /removed .*\.gemini\/config\/skills\/starling-swarm \(an older install's link that nothing reads\)/);
  assert.equal(lstat(f.oldSkill), null);
  assert.equal(existsSync(dirname(f.oldSkill)), true, 'the folder may hold other skills: it stays');
  assert.equal(existsSync(join(ours, 'SKILL.md')), true, 'only the link went, not what it pointed at');
  assert.doesNotMatch(stripRoot(f.install()), /\.gemini/, 'nothing to say the next time');

  // Somebody else's: a link to another checkout (even a broken one), a real folder, a file. All stay, unmentioned.
  const elsewhere = join(f.home, 'other-checkout/.agents/skills/starling-swarm');
  symlinkSync(elsewhere, f.oldSkill);
  assert.doesNotMatch(stripRoot(f.install()), /\.gemini/);
  assert.equal(readlinkSync(f.oldSkill), elsewhere);
  unlinkSync(f.oldSkill);
  mkdirSync(f.oldSkill);
  writeFileSync(join(f.oldSkill, 'SKILL.md'), 'mine\n');
  assert.doesNotMatch(stripRoot(f.install()), /\.gemini/);
  assert.equal(readFileSync(join(f.oldSkill, 'SKILL.md'), 'utf8'), 'mine\n');
  rmSync(f.oldSkill, { recursive: true });
  writeFileSync(f.oldSkill, 'a file\n');
  assert.doesNotMatch(stripRoot(f.install()), /\.gemini/);
  assert.equal(readFileSync(f.oldSkill, 'utf8'), 'a file\n');
});

// R13 B3: a first ./install.sh once sat silent for 16 minutes in the full suite and ended red on a timing failure.
test('a plain install runs a short smoke check, not the test suite, and ends Ready', async t => {
  const f = fixture(t, { board: true });
  f.stubSuites();
  const plain = await f.installAsTyped();
  assert.equal(plain.code, 0, plain.output);
  assert.deepEqual(f.suitesRan(), [], 'a plain install starts no test suite');
  assert.match(plain.output, /\[PASS\] hcom answers through runtime\/hcom-env\.sh/);
  assert.match(plain.output, /\[PASS\] the board serves the demo swarm \(\d+ birds\)/);
  assert.match(plain.output, /smoke check passed[^\n]*\n[\s\S]*Ready\. Next:/, 'the smoke check comes before Ready');
  assert.match(plain.output, /\.\/install\.sh --verify/, 'the output says how to run the full suite');
  assert.equal(existsSync(join(f.checkout, 'runtime/install-verify.log')), false);

  // --no-verify still works and now skips the smoke check as well.
  const skipped = f.install();
  assert.doesNotMatch(skipped, /smoke check|\[PASS\]/);
  assert.match(skipped, /Ready\. Next:/);
  assert.deepEqual(f.suitesRan(), []);

  // A smoke check that cannot pass stops the install with the reason, and never says Ready.
  rmSync(join(f.checkout, 'bridge/demo-fixture.json'));
  const broken = await f.installAsTyped();
  assert.equal(broken.code, 1, broken.output);
  assert.match(broken.output, /\[FAIL\] the board serves the demo swarm/);
  assert.match(broken.output, /smoke check failed/);
  assert.doesNotMatch(broken.output, /Ready\. Next:/);
});

test('install --verify runs the full suite and prints each suite as it finishes', async t => {
  const f = fixture(t, { board: true });
  const names = f.stubSuites();
  const last = names.at(-1);
  // The last suite takes 1.5 s. If output were held to the end, the first suite's line would arrive with the last
  // suite's. (Measured against the installer's exit this proved nothing: doctor runs for seconds after the suite.)
  const slowLast = "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500); console.log('STUB_OK');";
  f.stubSuites({ [last]: slowLast });
  rmSync(join(f.root, 'suites-ran.log'), { force: true });
  const passed = await f.installAsTyped('--verify');
  assert.equal(passed.code, 0, passed.output);
  assert.deepEqual(f.suitesRan(), names, 'every suite ran once, in order');
  for (const name of names) assert.match(passed.output, new RegExp(`\\[PASS\\] ${name.replace(/[.\/]/g, '\\$&')}\\b`), name);
  const firstLine = passed.msBeforeExit(new RegExp(`\\[PASS\\] ${names[0].replace(/[.\/]/g, '\\$&')}`));
  const lastLine = passed.msBeforeExit(new RegExp(`\\[PASS\\] ${last.replace(/[.\/]/g, '\\$&')}`));
  assert.ok(firstLine - lastLine >= 1000, `the first suite's line arrived ${firstLine - lastLine} ms before the last suite's, not with it`);
  assert.match(passed.output, /smoke check passed/, 'the smoke check still runs first');
  assert.match(passed.output, /Ready\. Next:/);
  assert.match(readFileSync(join(f.checkout, 'runtime/install-verify.log'), 'utf8'), /PASS: All \d+\/\d+ Starling verification suites passed/);

  // One failing suite: the installer names it, says what is and is not wrong, exits 1, and does not say Ready.
  f.stubSuites({ [last]: slowLast, [names[1]]: "console.error('planted failure'); process.exit(1);" });
  const failed = await f.installAsTyped('--verify');
  assert.equal(failed.code, 1, failed.output);
  assert.match(failed.output, new RegExp(`\\[FAIL\\] ${names[1].replace(/[.\/]/g, '\\$&')}`));
  assert.match(failed.output, /planted failure/);
  assert.match(failed.output, new RegExp(`1 test suite failed: ${names[1].replace(/[.\/]/g, '\\$&')}`));
  assert.match(failed.output, /Starling is installed and its smoke check passed/);
  assert.match(failed.output, /runtime\/install-verify\.log/);
  assert.doesNotMatch(failed.output, /Ready\. Next:/);

  // The flags stay independent: the last of --verify and --no-verify wins.
  assert.doesNotMatch(f.install('--verify', '--no-verify'), /smoke check|\[PASS\]/);
});

test('the installer help names the smoke check and both verify flags', t => {
  const f = fixture(t);
  const help = execFileSync('bash', ['install.sh', '--help'], { cwd: f.checkout, env: f.env, encoding: 'utf8' });
  assert.match(help, /^\s*\.\/install\.sh {2,}check tools[^\n]*\n\s+smoke check \(a few seconds\)/m, 'the plain form ends with a smoke check');
  assert.match(help, /\.\/install\.sh --verify {2,}[^\n]*full test suite/);
  assert.match(help, /\.\/install\.sh --no-verify {2,}[^\n]*smoke check/);
  assert.doesNotMatch(help, /set -euo pipefail/);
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
  // This fixture is a fresh offline install. A real bridge on 4399 may have archived
  // its own home tab and would make the assertion depend on another checkout's state.
  const env = { ...f.env, STARLING_PORT: '1', PATH: `${dirname(f.cli)}${delimiter}${f.env.PATH}` };
  const board = execFileSync('starling', ['board', '--url'], { cwd: f.project, env, encoding: 'utf8' });
  assert.equal(board.trim(), 'http://127.0.0.1:1/?swarm=starling');
  assert.equal(existsSync(runtime), true);
  assert.equal(existsSync(join(f.project, 'runtime')), false);
  assert.equal(existsSync(join(dirname(f.cli), 'runtime')), false);
});

test('the installed skill carries its bird icon and Codex UI metadata for Antigravity and Codex', t => {
  const f = fixture(t);
  f.install();
  const [, codex, antigravity] = f.skills;

  // Antigravity reads metadata.logo from the SKILL.md frontmatter: a path inside the skill folder, never absolute.
  const frontmatter = readFileSync(join(antigravity, 'SKILL.md'), 'utf8').match(/^---\n([\s\S]*?)\n---\n/)[1];
  const logo = frontmatter.match(/^metadata:\n(?:  .*\n)*?  logo: (\S+)$/m)?.[1];
  assert.equal(logo, 'assets/starling.svg');
  assert.deepEqual(frontmatter.match(/^[a-z_-]+(?=:)/gm), ['name', 'description', 'metadata'], 'only metadata is added to the frontmatter');

  // Codex reads interface metadata and relative icon paths under assets/ from agents/openai.yaml.
  const openai = readFileSync(join(codex, 'agents/openai.yaml'), 'utf8');
  assert.match(openai, /^interface:\n/);
  const displayName = openai.match(/^  display_name: "([^"]+)"$/m)?.[1];
  const shortDescription = openai.match(/^  short_description: "([^"]+)"$/m)?.[1];
  const defaultPrompt = openai.match(/^  default_prompt: "([^"]+)"$/m)?.[1];
  assert.equal(displayName, 'Starling Swarm');
  assert.ok(shortDescription && shortDescription.length >= 25 && shortDescription.length <= 64, `short_description must be 25-64 chars: ${shortDescription}`);
  assert.ok(defaultPrompt && defaultPrompt.includes('$starling-swarm'), `default_prompt must reference $starling-swarm: ${defaultPrompt}`);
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
