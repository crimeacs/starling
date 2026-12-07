#!/usr/bin/env node
/**
 * Spawns a 100% ToS-compliant, first-party Antigravity collaborator conversation
 * inside the official Antigravity Desktop harness via `ConversationService/CreateConversation`,
 * registers its hcom room name via `hcom start --as <name>`, and records its conversationId
 * in `runtime/antigravity-sessions.json` so `bridge/live-starling-server.mjs` observes its
 * official `runState` + native children and relays `@<name>` messages via official `agentapi`.
 *
 * Never wraps Antigravity in a third-party PTY or modifies `~/.gemini/config/hooks.json`.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { refreshLsCredentials } from './agy-ls.mjs';
import { runnableText, starlingCommand } from './runnable.mjs';
import { antigravityBootstrapPrompt } from './spawn-launch.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HCOM_ENV = join(ROOT, 'runtime', 'hcom-env.sh');
const SESSIONS_FILE = join(ROOT, 'runtime', 'antigravity-sessions.json');
const LS_ENV_FILE = join(ROOT, 'runtime', 'agy-ls-env.json');

const name = (process.argv[2] || '').trim().toLowerCase();
const model = (process.argv[3] || 'flash').trim();
// The folder of the swarm the bird joins, when it has one of its own: its PROJECT_ROOM.md is the room to read.
const room = process.argv[4] ? resolve(process.argv[4]) : null;
if (!/^[a-z][a-z0-9_-]{1,23}$/.test(name)) {
  console.error('Usage: node bridge/spawn-official-antigravity.mjs <agent-name> [flash|pro|flash_lite]');
  process.exit(2);
}

function resolveLsCredentials() {
  if (process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN) {
    const creds = {
      lsAddress: process.env.ANTIGRAVITY_LS_ADDRESS,
      csrfToken: process.env.ANTIGRAVITY_CSRF_TOKEN,
      projectId: process.env.ANTIGRAVITY_PROJECT_ID || '',
      agentApi: process.env.ANTIGRAVITY_AGENTAPI_EXE || join(homedir(), '.gemini', 'antigravity', 'bin', 'agentapi'),
      updatedAt: new Date().toISOString(),
    };
    writeFileSync(LS_ENV_FILE, JSON.stringify(creds, null, 2) + '\n', { mode: 0o600 });
    try { chmodSync(LS_ENV_FILE, 0o600); } catch {}
    return creds;
  }
  // The LS moves when Antigravity restarts: a cached address whose LS is gone is replaced by a live one.
  let cached = {};
  if (existsSync(LS_ENV_FILE)) {
    try { cached = JSON.parse(readFileSync(LS_ENV_FILE, 'utf-8')) || {}; } catch {}
  }
  return refreshLsCredentials(cached, { envFile: LS_ENV_FILE });
}

const { lsAddress, csrfToken, projectId } = resolveLsCredentials();
if (!lsAddress || !csrfToken) {
  console.error('Missing ANTIGRAVITY_LS_ADDRESS or ANTIGRAVITY_CSRF_TOKEN (run once from inside Antigravity to cache LS endpoint).');
  process.exit(2);
}

// 1. Register identity in shared hcom room (plain CLI data command, no hooks/PTY)
execFileSync(HCOM_ENV, ['hcom', 'start', '--as', name], { stdio: 'inherit' });

// 2. Create official first-party Antigravity conversation via ConversationService
// The prompt ends with "How a bird works" from templates/COLLABORATOR_BRIEF.md (R15), as an hcom bird's notes do.
const bootstrapPrompt = antigravityBootstrapPrompt({ name, root: ROOT, hcomEnv: HCOM_ENV, room });
// Its commands are named so that they run from the folder the bird works in (bridge/runnable.mjs).
const firstPrompt = runnableText(bootstrapPrompt, { root: ROOT, cli: starlingCommand({ root: ROOT }) });

const res = await fetch(`http://${lsAddress}/product.v1.ConversationService/CreateConversation`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'Connect-Protocol-Version': '1',
    'x-antigravity-csrf-token': csrfToken,
  },
  body: JSON.stringify({
    ...(projectId ? { projectId } : {}),
    title: `Starling Collaborator (${name})`,
    model,
    tags: ['starling-swarm', `hcom:${name}`],
    prompt: [{ text: firstPrompt }],
  }),
});
if (!res.ok) {
  throw new Error(`ConversationService/CreateConversation HTTP ${res.status}: ${await res.text()}`);
}
const created = await res.json();
const convId = created?.conversation?.id;
if (!convId) throw new Error('CreateConversation returned no conversation.id');

const sessions = existsSync(SESSIONS_FILE) ? JSON.parse(readFileSync(SESSIONS_FILE, 'utf-8')) : {};
sessions[name] = {
  conversationId: convId,
  label: 'Antigravity',
  model,
  role: 'peer',
  relayIncoming: true,
  task: `Official Antigravity collaborator (${model})`,
  artifact: '',
};
writeFileSync(SESSIONS_FILE, JSON.stringify(sessions, null, 2) + '\n');
console.log(JSON.stringify({ ok: true, name, conversationId: convId, model }, null, 2));
