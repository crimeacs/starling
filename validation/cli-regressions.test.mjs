import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

function cliFixture(t) {
  const fixture = realpathSync(mkdtempSync(join(tmpdir(), 'starling-cli-')));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  mkdirSync(join(fixture, 'bridge'));
  mkdirSync(join(fixture, 'runtime'));
  for (const path of ['starling', 'bridge/hcom-fast.mjs', 'bridge/model-catalog.mjs', 'bridge/multi-swarm.mjs', 'bridge/spawn-launch.mjs']) {
    copyFileSync(join(root, path), join(fixture, path));
  }
  const callsPath = join(fixture, 'hcom-calls.jsonl');
  writeFileSync(join(fixture, 'runtime/hcom-env.sh'), `#!/usr/bin/env node
const args = process.argv.slice(2);
require('node:fs').appendFileSync(${JSON.stringify(callsPath)}, JSON.stringify(args) + '\\n');
if (args[2] === '--help') { console.log('--instance-name <name>'); process.exit(0); }
const named = args.includes('--instance-name') ? args[args.indexOf('--instance-name') + 1] : 'romi';
console.log(JSON.stringify(args[1] === 'list'
  ? [{ name: 'receiver', base_name: 'receiver', tool: 'codex' }]
  : args[1] === '1'
    ? { action: 'launch', launched: 1, failed: 0, names: [named], batch_id: 'b1', errors: [], readiness: { status: 'ready', ready: 1 } }
    : { ok: true, delivered_to: ['receiver'], event_id: 21 }));
`, { mode: 0o755 });
  // A HOME of its own: Claude Code trusts the fixture (release A1 checks trust before a Claude launch).
  mkdirSync(join(fixture, 'home'));
  writeFileSync(join(fixture, 'home/.claude.json'), JSON.stringify({ projects: { [fixture]: { hasTrustDialogAccepted: true } } }));
  const run = (...args) => execFileSync(process.execPath, [join(fixture, 'starling'), ...args], {
    cwd: fixture, encoding: 'utf-8', env: { PATH: process.env.PATH, HOME: join(fixture, 'home') }, stdio: 'pipe',
  });
  const calls = () => existsSync(callsPath) ? readFileSync(callsPath, 'utf-8').trim().split('\n').map(JSON.parse) : [];
  return { fixture, run, calls };
}

test('ask help flags print usage without sending a message', t => {
  const { fixture, run, calls } = cliFixture(t);
  for (const flag of ['--help', '-h']) {
    assert.match(run('ask', flag), /^Usage: \.\/starling ask /);
  }
  assert.deepEqual(calls(), []);
  assert.equal(existsSync(join(fixture, 'runtime/swarm-lead.json')), false);

  assert.equal(JSON.parse(run('ask', '--', '--help')).event_id, 21);
  const sent = calls().find(args => args[1] === 'send');
  assert.equal(sent.at(-1), 'OPEN HELP REQUEST: --help');
});

test('dispatch with a task points the assignee at the assignment template', t => {
  const { fixture, run, calls } = cliFixture(t);
  run('dispatch', '@receiver', '--task', 'Reconnect events', '--', 'Find duplicate events.');
  const sent = calls().find(args => args[1] === 'send');
  assert.match(sent.at(-1), /\[task: Reconnect events\] Find duplicate events\./);
  assert.ok(sent.at(-1).includes(join(fixture, 'templates', 'ASSIGNMENT.md')));
});

test('spawn uses the selected swarm tag and project directory', t => {
  const { fixture, run, calls } = cliFixture(t);
  const film = join(fixture, 'film');
  const filmReview = join(fixture, 'film-review');
  const tools = join(fixture, 'tools');
  for (const path of [film, filmReview, tools]) mkdirSync(path);
  writeFileSync(join(fixture, 'runtime/swarms.json'), JSON.stringify({ swarms: {
    swarmfilm: { directory: film }, 'swarmfilm-review': { directory: filmReview }, tools: { directory: tools },
  } }));

  run('spawn', 'codex', '--name', 'swarmfilm-mend');
  run('spawn', 'claude', '--name', 'swarmfilm-review-handoff');
  run('spawn', 'codex', '--swarm', 'tools', '--name', 'mend');
  run('spawn', 'codex', '--name', 'independent');
  assert.throws(() => run('spawn', 'codex', '--swarm', 'missing'), err => /Unknown swarm id: missing/.test(err.stderr));
  // Release A1: the name is the bird's hcom name, so it must be one (another swarm's prefix is not).
  assert.throws(() => run('spawn', 'codex', '--swarm', 'tools', '--name', 'swarmfilm-mend'), err => /cannot be a bird name/.test(err.stderr));

  const launches = calls().filter(args => args[1] === '1');
  const valueAfter = (args, flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  assert.deepEqual(launches.map(args => [args[2], valueAfter(args, '--tag'), valueAfter(args, '--dir'), valueAfter(args, '--instance-name')]), [
    ['codex', 'swarmfilm', film, 'mend'],
    ['claude', 'swarmfilm-review', filmReview, 'handoff'],
    ['codex', 'tools', tools, 'mend'],
    ['codex', undefined, fixture, 'independent'],
  ]);

  writeFileSync(join(fixture, 'bridge/spawn-official-antigravity.mjs'),
    'console.log(JSON.stringify({ name: process.argv[2], directory: process.cwd() }));\n');
  const official = JSON.parse(run('spawn', 'antigravity', '--swarm', 'tools', '--name', 'scope-reviewer'));
  assert.deepEqual(official, { name: 'scope-reviewer', directory: tools });
  const registry = JSON.parse(readFileSync(join(fixture, 'runtime/swarms.json'), 'utf-8'));
  assert.deepEqual(registry.swarms.tools.handles, ['scope-reviewer']);
});
