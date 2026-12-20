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
import { HCOM_ENV_SHOWN, hcomEnvSync } from './hcom-fast.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { archiveConversation, defaultAgentApi, refreshLsCredentials, updateJsonFileLocked, writeJsonAtomic } from './agy-ls.mjs';
import { runnableText, starlingCommand } from './runnable.mjs';
import { antigravityBootstrapPrompt, antigravitySpawnInput } from './spawn-launch.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HCOM_ENV = HCOM_ENV_SHOWN; // what the bird types: the bash wrapper, or its Node form on Windows
const SESSIONS_FILE = join(ROOT, 'runtime', 'antigravity-sessions.json');
const LS_ENV_FILE = join(ROOT, 'runtime', 'agy-ls-env.json');

// Strip CLI flags (--visible, --swarm <id>) before antigravitySpawnInput reads positional args.
let visibleFlag = false;
let swarmFlag = '';
const positional = [];
for (let i = 2; i < process.argv.length; i++) {
  const tok = process.argv[i];
  if (tok === '--visible') { visibleFlag = true; continue; }
  if (tok === '--swarm') { swarmFlag = String(process.argv[++i] || '').trim().toLowerCase(); continue; }
  if (tok.startsWith('--swarm=')) { swarmFlag = tok.slice('--swarm='.length).trim().toLowerCase(); continue; }
  positional.push(tok);
}
process.argv.splice(2, process.argv.length - 2, ...positional);

// `room` is the folder of the swarm the bird joins: its PROJECT_ROOM.md is the room to read.
const { name, model, room } = antigravitySpawnInput(process.argv);
const swarm = (swarmFlag || process.argv[5] || process.env.STARLING_SWARM || '').trim().toLowerCase();
const keepVisible = visibleFlag || process.env.STARLING_AGY_VISIBLE === '1';
if (!/^[a-z][a-z0-9_-]{1,23}$/.test(name)) {
  console.error('Usage: node bridge/spawn-official-antigravity.mjs <agent-name> [flash|pro|flash_lite] [room] [swarm] [--visible]');
  process.exit(2);
}

function resolveLsCredentials() {
  if (process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN) {
    const creds = {
      lsAddress: process.env.ANTIGRAVITY_LS_ADDRESS,
      csrfToken: process.env.ANTIGRAVITY_CSRF_TOKEN,
      projectId: process.env.ANTIGRAVITY_PROJECT_ID || '',
      agentApi: defaultAgentApi(),
      updatedAt: new Date().toISOString(),
    };
    writeJsonAtomic(LS_ENV_FILE, creds, 0o600);
    return creds;
  }
  // The LS moves when Antigravity restarts: a cached address whose LS is gone is replaced by a live one.
  let cached = {};
  if (existsSync(LS_ENV_FILE)) {
    try { cached = JSON.parse(readFileSync(LS_ENV_FILE, 'utf-8')) || {}; } catch {}
  }
  return refreshLsCredentials(cached, { envFile: LS_ENV_FILE, projectId: process.env.ANTIGRAVITY_PROJECT_ID || cached.projectId || '' });
}

const { lsAddress, csrfToken, projectId } = resolveLsCredentials();
if (!lsAddress || !csrfToken) {
  console.error('Missing ANTIGRAVITY_LS_ADDRESS or ANTIGRAVITY_CSRF_TOKEN (run once from inside Antigravity to cache LS endpoint).');
  process.exit(2);
}

// 1. Register identity in shared hcom room (plain CLI data command, no hooks/PTY)
hcomEnvSync(['hcom', 'start', '--as', name], { stdio: 'inherit' });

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
    tags: ['starling-swarm', ...(swarm ? [`swarm:${swarm}`] : []), `hcom:${name}`],
    prompt: [{ text: firstPrompt }],
  }),
  signal: AbortSignal.timeout(10000),
});
if (!res.ok) {
  throw new Error(`ConversationService/CreateConversation HTTP ${res.status}: ${await res.text()}`);
}
const created = await res.json();
const convId = created?.conversation?.id;
if (!convId) throw new Error('CreateConversation returned no conversation.id');

// Auto-archive worker chats so they do not pollute the user's Antigravity sidebar (opt out via --visible / STARLING_AGY_VISIBLE=1).
let archived = false;
if (!keepVisible) {
  const tags = ['starling-worker', ...(swarm ? [`swarm:${swarm}`] : [])];
  const arch = await archiveConversation({ lsAddress, csrfToken, conversationId: convId, tags });
  if (arch.ok) archived = true;
  else console.error(`[spawn-official-antigravity] warning: could not archive conversation ${convId}: ${arch.error || `HTTP ${arch.status}`}`);
}

updateJsonFileLocked(SESSIONS_FILE, current => {
  const next = current && typeof current === 'object' && !Array.isArray(current) ? { ...current } : {};
  next[name] = {
    conversationId: convId,
    label: 'Antigravity',
    model,
    role: 'peer',
    relayIncoming: true,
    projectId: projectId || '',
    lsAddress,
    ...(swarm ? { swarm } : {}),
    archived,
    task: `Official Antigravity collaborator (${model})`,
    artifact: '',
  };
  return next;
}, { mode: 0o644 });
console.log(JSON.stringify({ ok: true, name, conversationId: convId, model, archived, projectId: projectId || '', lsAddress, ...(swarm ? { swarm } : {}) }, null, 2));
