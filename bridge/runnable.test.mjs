// A command Starling shows somebody runs where that somebody is (judge merlin, R17 round 1, fact 7; lead #41730).
// `./starling` exists only in the Starling folder: a lead or a bird in the user's own repo cannot run it.
// Run: node --test bridge/runnable.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { boardFacts, summaryCheckRequest, summaryRequest } from './end-summary.mjs';
import { runnableOutput, runnableSender, runnableText, sameFolder, starlingCommand } from './runnable.mjs';
import { antigravityPeerNotice } from './spawn-launch.mjs';
import { leadNudge } from './swarm-quiet.mjs';
import { idleNotice } from './work-watch.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');

function scratch(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'starling-runnable-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('the name to call: `starling` when the PATH has this checkout, the full path when it has not', t => {
  const dir = scratch(t);
  const checkout = join(dir, 'starling-folder');
  const other = join(dir, 'other checkout');
  for (const folder of [checkout, other, join(dir, 'bin'), join(dir, 'otherbin'), join(dir, 'empty')]) mkdirSync(folder);
  for (const folder of [checkout, other]) writeFileSync(join(folder, 'starling'), '#!/bin/sh\n');
  symlinkSync(join(checkout, 'starling'), join(dir, 'bin', 'starling'));      // what install.sh makes
  symlinkSync(join(other, 'starling'), join(dir, 'otherbin', 'starling'));
  const name = (root, PATH, extra = {}) => starlingCommand({ root, env: { PATH, ...extra } });

  assert.equal(name(checkout, `${join(dir, 'empty')}:${join(dir, 'bin')}`), 'starling');
  // No `starling` on the PATH (an install with --no-link): the file itself.
  assert.equal(name(checkout, join(dir, 'empty')), join(checkout, 'starling'));
  assert.equal(name(checkout, ''), join(checkout, 'starling'));
  // Another checkout's `starling` comes first on the PATH: the shell would run that one, so the name is not used.
  assert.equal(name(checkout, `${join(dir, 'otherbin')}:${join(dir, 'bin')}`), join(checkout, 'starling'));
  // A folder with a space is quoted, so the line still runs when pasted.
  assert.equal(name(other, join(dir, 'empty')), `"${join(other, 'starling')}"`);
  assert.equal(name(other, join(dir, 'otherbin')), 'starling');
  assert.equal(name(checkout, join(dir, 'empty'), { STARLING_CLI_NAME: 'st' }), 'st');

  assert.equal(sameFolder(checkout, join(dir, 'starling-folder', '.')), true);
  assert.equal(sameFolder(checkout, other), false);
  assert.equal(sameFolder(join(dir, 'gone'), join(dir, 'gone')), false);
});

test('a text keeps its words and names what runs from any folder; code-shaped text that is something else stays', () => {
  const at = { root: '/opt/starling', cli: 'starling' };
  const full = { root: '/opt/my tools/starling', cli: '"/opt/my tools/starling/starling"' };
  const cases = [
    ['If the goal is done, run ./starling end --swarm myapp. A swarm', 'If the goal is done, run starling end --swarm myapp. A swarm'],
    ['./starling doctor', 'starling doctor'],
    ['run ./install.sh (or ./starling doctor).', 'run /opt/starling/install.sh (or starling doctor).'],
    ['Run ./starling.', 'Run starling.'],
    ['`./starling up` and "./starling down", then:./starling status', '`starling up` and "starling down", then:starling status'],
    ['Read them (./runtime/hcom-env.sh hcom events --full --last 20) and', 'Read them (/opt/starling/runtime/hcom-env.sh hcom events --full --last 20) and'],
    ['two\nlines: ./starling end\n./starling summary --swarm x \\', 'two\nlines: starling end\nstarling summary --swarm x \\'],
    // Not Starling's CLI, or not a file of the Starling folder: unchanged.
    ['bird/./starling and ../starling and ~/./starling', 'bird/./starling and ../starling and ~/./starling'],
    ['./starling.mjs, ./starlings, ./starling-next, ./starling/ui', './starling.mjs, ./starlings, ./starling-next, ./starling/ui'],
    ['./runtime is a folder; ./runtimes/x; ./install.sh.bak; x./install.sh', './runtime is a folder; ./runtimes/x; ./install.sh.bak; x./install.sh'],
    ['http://127.0.0.1:4399/./starling', 'http://127.0.0.1:4399/./starling'],
    ['no command here', 'no command here'],
  ];
  for (const [text, want] of cases) assert.equal(runnableText(text, at), want);
  // The full path, quoted because the folder has a space.
  assert.equal(runnableText('run ./starling end, then ./runtime/hcom-env.sh hcom list', full),
    'run "/opt/my tools/starling/starling" end, then "/opt/my tools/starling/runtime/hcom-env.sh" hcom list');
  // The lead's notice passes two places that both make it runnable: the second changes nothing.
  for (const [text] of cases) for (const how of [at, full]) assert.equal(runnableText(runnableText(text, how), how), runnableText(text, how));
  assert.equal(runnableText(undefined, at), undefined);
  assert.deepEqual(runnableText({ a: 1 }, at), { a: 1 });
});

test('the texts Starling really sends and prints name nothing that runs only in the Starling folder', () => {
  const at = { root: '/opt/starling', cli: 'starling' };
  const facts = boardFacts({ board: [], goal: 'Dark mode toggle' });
  const texts = {
    'the notice to a lead its birds wait for': leadNudge({ line: 'Waiting for lead · 2 reports', idleMs: 600000, endsInMs: 1000,
      lead: { reports: 2, newest: 6, oldest: { id: 5, from: 'soda', thread: 'toggle', at: Date.parse('2026-12-07T01:00:00Z'), text: 'Done.' } } }, { id: 'myapp' }),
    'the notice to a lead with idle birds': idleNotice({ quietFor: null, atLeast: false, free: [], cards: [], queue: [], unstarted: [] }, { id: 'myapp' }),
    'the request for the end summary': summaryRequest({ swarm: 'myapp', to: 'soda', facts }),
    'the request to check it': summaryCheckRequest({ swarm: 'myapp', to: 'finch', author: 'soda', facts }),
    'what up says before it opens an Antigravity conversation': antigravityPeerNotice({ name: 'myappagy1', swarm: 'myapp' }),
  };
  for (const [what, text] of Object.entries(texts)) {
    // The text as written does name one: otherwise this test would hold nothing.
    assert.match(text, /(^|[\s(`"'])\.\/(starling|runtime\/)/m, `${what}: written with ./starling or ./runtime/`);
    const out = runnableText(text, at);
    assert.doesNotMatch(out, /(^|[\s(`"'])\.\/(starling|runtime\/|install\.sh)/m, `${what}: ${out}`);
    assert.equal(out.split('\n').length, text.split('\n').length, `${what}: the same lines`);
  }
  assert.match(runnableText(texts['the notice to a lead its birds wait for'], at), /Read them \(\/opt\/starling\/runtime\/hcom-env\.sh hcom events --full --last 20\)/);
  assert.match(runnableText(texts['the notice to a lead with idle birds'], at), /If the goal is done, run starling end --swarm myapp\./);
  assert.match(runnableText(texts['the request for the end summary'], at), /^starling summary --swarm myapp --as soda \\$/m);
  assert.match(runnableText(texts['what up says before it opens an Antigravity conversation'], at), /Take it out again: starling stop @myappagy1 --swarm myapp /);
});

test('a send function and an output stream changed this way pass everything else through', async () => {
  const at = { root: '/opt/starling', cli: 'starling' };
  const sent = [];
  const send = runnableSender(async message => { sent.push(message); return { event_id: 7 }; }, at);
  assert.deepEqual(await send({ target: 'claudelead', thread: 'myapp-idle', intent: 'inform', body: 'run ./starling end --swarm myapp' }), { event_id: 7 });
  await send({ target: 'soda' });
  assert.deepEqual(sent, [{ target: 'claudelead', thread: 'myapp-idle', intent: 'inform', body: 'run starling end --swarm myapp' }, { target: 'soda' }]);

  const written = [];
  const stream = { write: (...args) => { written.push(args); return true; } };
  runnableOutput([stream], at);
  const bytes = Buffer.from('./starling');
  assert.equal(stream.write('Usage: ./starling up\n', 'utf8'), true);
  stream.write(bytes);
  assert.deepEqual(written, [['Usage: starling up\n', 'utf8'], [bytes]]);

  // Valid JSON chunks pass through untouched even when ROOT has spaces (`doctor --json` safety).
  const full = { root: '/opt/my tools/starling', cli: '"/opt/my tools/starling/starling"' };
  const spacedWritten = [];
  const spacedStream = { write: (...args) => { spacedWritten.push(args); return true; } };
  runnableOutput([spacedStream], full);
  const rawJson = `${JSON.stringify({ ok: false, checks: [{ name: 'hcom', level: 'fail', fix: 'Run ./install.sh' }] }, null, 2)}\n`;
  spacedStream.write(rawJson);
  assert.equal(spacedWritten[0][0], rawJson);
  assert.equal(JSON.parse(spacedWritten[0][0]).checks[0].fix, 'Run ./install.sh');
});

test('the CLI prints its own name as it runs from the folder it was called in', t => {
  const elsewhere = scratch(t);
  const run = (cwd, env = {}) => execFileSync(process.execPath, [join(root, 'starling'), 'work', '--help'],
    { cwd, encoding: 'utf-8', stdio: 'pipe', env: { PATH: '/usr/bin:/bin', HOME: elsewhere, STARLING_PORT: '1', ...env }, timeout: 20000 });
  // In the Starling folder `./starling` is right, and stays.
  assert.match(run(root), /^ {2}\.\/starling work list \[--swarm <id>\]$/m);
  // From a user's repo, with no `starling` on the PATH: the file itself. With the installer's link: `starling`.
  const far = run(elsewhere);
  assert.doesNotMatch(far, /\.\/starling/);
  assert.ok(far.includes(`  ${join(root, 'starling')} work list [--swarm <id>]\n`), far);
  mkdirSync(join(elsewhere, 'bin'));
  symlinkSync(join(root, 'starling'), join(elsewhere, 'bin', 'starling'));
  assert.match(run(elsewhere, { PATH: `${join(elsewhere, 'bin')}:/usr/bin:/bin` }), /^ {2}starling work list \[--swarm <id>\]$/m);
});

test('doctor --json emits valid JSON with properly escaped paths when ROOT has a space and cwd !== ROOT', t => {
  const dir = scratch(t);
  const spacedRoot = join(dir, 'co with space');
  const elsewhere = join(dir, 'elsewhere');
  mkdirSync(spacedRoot);
  mkdirSync(elsewhere);
  cpSync(join(root, 'starling'), join(spacedRoot, 'starling'));
  for (const part of ['adapter', 'bridge', 'git', 'ui']) cpSync(join(root, part), join(spacedRoot, part), { recursive: true });
  let out = '';
  try {
    out = execFileSync(process.execPath, [join(spacedRoot, 'starling'), 'doctor', '--json'],
      { cwd: elsewhere, encoding: 'utf-8', stdio: 'pipe', env: { PATH: '/usr/bin:/bin', HOME: elsewhere, STARLING_PORT: '1' }, timeout: 20000 });
  } catch (err) {
    out = err.stdout || '';
  }
  const parsed = JSON.parse(out);
  assert.equal(typeof parsed.ok, 'boolean');
  const hcomCheck = parsed.checks.find(c => c.name === 'hcom');
  assert.ok(hcomCheck?.fix, JSON.stringify(parsed.checks));
  assert.ok(hcomCheck.fix.includes(`"${join(spacedRoot, 'install.sh')}"`), hcomCheck.fix);
  assert.doesNotMatch(hcomCheck.fix, /\.\/install\.sh/);
});

test('the bridge sends every message of its own through the one function that makes it runnable', () => {
  // The seam is one line of wiring in a file that starts a server; this pins it, and the lead's notice, which
  // also goes to an Antigravity conversation with the same body after `forConversation`.
  const server = readFileSync(join(root, 'bridge', 'live-starling-server.mjs'), 'utf-8');
  assert.match(server, /^const sendOrchestrationMessage = runnableSender\(sendStarlingMessage, RUNNABLE\);$/m);
  assert.match(server, /^const nudgeLeadWhereItReads = createLeadNotice\(\{ send: sendOrchestrationMessage, .* formatPrompt: body => runnableText\(body, RUNNABLE\) \}\);$/m);
  assert.equal([...server.matchAll(/\bsendStarlingMessage\b/g)].length, 2, 'named where it is defined and where it is wrapped, nowhere else');
  const cli = readFileSync(join(root, 'starling'), 'utf-8');
  assert.match(cli, /^if \(!sameFolder\(process\.cwd\(\), ROOT\)\) runnableOutput\(jsonOutput \? \[process\.stderr\] : \[process\.stdout, process\.stderr\], RUNNABLE\);$/m);
  assert.match(cli, /const body = runnableText\(text, RUNNABLE\);/);
  // A text of Starling's own that the CLI sends or stores (not prints) is made runnable where it is written.
  // What a person typed into dispatch is theirs and goes as typed.
  assert.deepEqual(cli.split('\n').filter(line => /^\s*(body|note): `[^`]*\.\/(starling|runtime\/)/.test(line) || /\{ note: `[^`]*\.\/starling/.test(line)), []);
  assert.match(cli, /body: runnableText\(`End summary written by @\$\{by\}/);
  assert.match(cli, /\{ note: runnableText\(`No bird has written it\./);
  assert.match(cli, /runnableText\(`\\nRead the artifact and objection cold/);
  // A new bird's first text: the launch notes of a Claude Code or Codex bird, the first prompt of an Antigravity one.
  assert.match(cli, /env: runnableNotes\(launch\.launchEnv\(ROOT\)\),/);
  const agy = readFileSync(join(root, 'bridge', 'spawn-official-antigravity.mjs'), 'utf-8');
  assert.match(agy, /^const firstPrompt = runnableText\(bootstrapPrompt, \{ root: ROOT, cli: starlingCommand\(\{ root: ROOT \}\) \}\);$/m);
  assert.match(agy, /^ {4}prompt: \[\{ text: firstPrompt \}\],$/m);
});
