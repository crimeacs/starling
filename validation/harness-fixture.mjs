// Isolated CLI checkout with fake harnesses and a recorded hcom launch/dispatch log.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HARNESS_CAPACITY_FILE } from '../bridge/harness-capacity.mjs';

export const root = fileURLToPath(new URL('..', import.meta.url));

export function fixtureOf(t) {
  const fixture = realpathSync(mkdtempSync(join(tmpdir(), 'starling-capacity-cli-')));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  mkdirSync(join(fixture, 'bridge'));
  mkdirSync(join(fixture, 'runtime', 'bin'), { recursive: true });
  for (const path of ['starling', 'bridge/hcom-fast.mjs', 'bridge/model-catalog.mjs', 'bridge/multi-swarm.mjs',
    'bridge/spawn-launch.mjs', 'bridge/doctor.mjs', 'bridge/agy-ls.mjs', 'bridge/harness-capacity.mjs', 'bridge/claude-statusline.mjs', 'bridge/runnable.mjs']) {
    copyFileSync(join(root, path), join(fixture, path));
  }
  writeFileSync(join(fixture, 'runtime/bin/claude'), '#!/bin/sh\ncase "$1" in --version) echo "Claude Code fixture";; auth) echo \'{"loggedIn":true}\';; *) exit 1;; esac\n', { mode: 0o755 });
  writeFileSync(join(fixture, 'runtime/bin/codex'), '#!/bin/sh\ncase "$1" in --version) echo "Codex fixture";; login) echo "Logged in using fixture" >&2;; *) exit 1;; esac\n', { mode: 0o755 });
  const callsPath = join(fixture, 'hcom-calls.jsonl');
  const rosterPath = join(fixture, 'roster.json');
  writeFileSync(rosterPath, '[]');
  // The fake hcom: `list` answers with roster.json, a launch and a send succeed, every call is written down.
  writeFileSync(join(fixture, 'runtime/hcom-env.sh'), `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(callsPath)}, JSON.stringify(args) + '\\n');
if (args[2] === '--help') { console.log('--instance-name <name>'); process.exit(0); }
const named = args.includes('--instance-name') ? args[args.indexOf('--instance-name') + 1] : 'romi';
console.log(args[1] === 'list' ? fs.readFileSync(${JSON.stringify(rosterPath)}, 'utf8')
  : JSON.stringify(Number(args[1]) > 0
    ? { action: 'launch', launched: Number(args[1]), failed: 0, names: [named], batch_id: 'b1', errors: [], readiness: { status: 'ready', ready: Number(args[1]) } }
    : { ok: true, delivered_to: ['receiver'], event_id: 21 }));
`, { mode: 0o755 });
  mkdirSync(join(fixture, 'home'));
  writeFileSync(join(fixture, 'home/.claude.json'), JSON.stringify({ projects: { [fixture]: { hasTrustDialogAccepted: true } } }));
  const env = { PATH: process.env.PATH, HOME: join(fixture, 'home'), STARLING_PORT: '1' };
  const run = (...args) => execFileSync(process.execPath, [join(fixture, 'starling'), ...args], { cwd: fixture, encoding: 'utf-8', env, stdio: 'pipe' });
  // What a refused command leaves: [exit code, stderr], or the stdout of a command that was not refused.
  const refused = (...args) => { try { return run(...args); } catch (error) { return [error.status, error.stderr]; } };
  const calls = () => (existsSync(callsPath) ? readFileSync(callsPath, 'utf-8').trim().split('\n').map(JSON.parse) : []);
  const launches = () => calls().filter(args => args[1] === '1').map(args => args[2]);
  const sends = () => calls().filter(args => args[1] === 'send');
  const capacity = accounts => writeFileSync(join(fixture, 'runtime', HARNESS_CAPACITY_FILE), JSON.stringify({ version: 1, accounts }));
  const roster = rows => writeFileSync(rosterPath, JSON.stringify(rows));
  return { fixture, env, run, refused, calls, launches, sends, capacity, roster,
    // The key the CLI derives for this shell's Claude login: sha256 of its config folder (bridge/claude-statusline.mjs).
    claudeLogin: createHash('sha256').update(join(fixture, 'home', '.claude')).digest('hex') };
}

export const row = (handle, tool, status, tag = 'grove') => ({ name: `${tag}-${handle}`, base_name: handle, tag, tool, status, session_id: `${handle}-session` });
