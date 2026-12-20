// F3: `./starling stop @bird [--swarm <id>]` retires one bird cleanly, so a dead bird stops producing
// help cards (@releaseagy1: Antigravity quota until Dec 8, #14466, an hourly stall card since).
//   - an hcom bird (Claude Code, Codex, ...): `hcom stop <row>` disconnects it;
//   - an official Antigravity peer: its binding leaves runtime/antigravity-sessions.json, so the bridge
//     no longer relays to it or re-joins it (getRoster re-ran `hcom start --as <h>` for every bound
//     handle missing from hcom list: the hourly "created by unknown" rows). Its conversation in
//     Google's app is not touched. The binding is kept in runtime/retired-birds.json.
// A lead is not stopped this way, in any swarm: `hcom stop <row>` disconnects that row everywhere, so
// stopping @orion as a release bird would also take the lead out of agentswarms. That includes the home
// swarm's lead, which lives in runtime/swarm-lead.json, not swarms.json. `./starling end` ends a swarm.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isLoopbackAddress, refreshLsCredentials, updateJsonFileLocked } from './agy-ls.mjs';
import { normalizeGoalKey, parseUtcMs } from './goal-epoch.mjs';
import { endRecordApplies, loadSwarmEnds } from './swarm-end.mjs';

const HANDLE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const readJson = (file, fallback) => {
  if (!existsSync(file)) return fallback;
  try { return JSON.parse(readFileSync(file, 'utf-8')) ?? fallback; } catch { throw new Error(`Cannot read ${file}`); }
};

const ARCHIVE_SUBPROCESS = `
const { readFileSync } = require('node:fs');
(async () => {
  const { lsAddress, csrfToken, conversationId, tags, timeoutMs } = JSON.parse(readFileSync(0, 'utf8'));
  const annotations = { archived: true, ...(Array.isArray(tags) && tags.length ? { tags } : {}) };
  const res = await fetch(\`http://\${lsAddress}/product.v1.ConversationService/UpdateConversation\`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', 'x-antigravity-csrf-token': csrfToken },
    body: JSON.stringify({ conversationId, annotations }),
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    console.log(JSON.stringify({ ok: false, status: res.status, error: text.slice(0, 200) || \`HTTP \${res.status}\` }));
    return;
  }
  console.log(JSON.stringify({ ok: true, status: res.status }));
})().catch(err => console.log(JSON.stringify({ ok: false, status: 0, error: String(err?.message || err).slice(0, 200) })));
`;

function resolveArchiveCredentials({ runtimeDir, binding, home = homedir(), env = process.env, alive }) {
  const envFile = join(runtimeDir, 'agy-ls-env.json');
  let disk = null;
  if (existsSync(envFile)) {
    try { disk = JSON.parse(readFileSync(envFile, 'utf-8')) || null; } catch {}
  }
  const hasDisk = Boolean(disk?.lsAddress && disk?.csrfToken);
  const hasEnv = Boolean(env?.ANTIGRAVITY_LS_ADDRESS && env?.ANTIGRAVITY_CSRF_TOKEN);
  if (!hasDisk && !hasEnv) return null;
  const base = {
    lsAddress: binding?.lsAddress || disk?.lsAddress || env?.ANTIGRAVITY_LS_ADDRESS || '',
    csrfToken: disk?.csrfToken || env?.ANTIGRAVITY_CSRF_TOKEN || '',
    projectId: binding?.projectId || disk?.projectId || env?.ANTIGRAVITY_PROJECT_ID || '',
  };
  const refreshed = refreshLsCredentials(base, {
    envFile: hasDisk ? envFile : null,
    projectId: base.projectId,
    home,
    ...(alive ? { alive } : {}),
  });
  if (!refreshed?.lsAddress || !refreshed?.csrfToken || !isLoopbackAddress(refreshed.lsAddress)) return null;
  return refreshed;
}

function archiveConversationSync({ lsAddress, csrfToken, conversationId, tags = [], timeoutMs = 2500 }) {
  try {
    const opts = {
      input: JSON.stringify({ lsAddress, csrfToken, conversationId, tags, timeoutMs }),
      timeout: timeoutMs + 1000,
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
    };
    if (process.platform === 'win32') opts.windowsHide = true;
    const out = execFileSync(process.execPath, ['-e', ARCHIVE_SUBPROCESS], opts);
    return JSON.parse(String(out || '').trim() || '{"ok":false,"error":"empty response"}');
  } catch (err) {
    return { ok: false, error: String(err?.stderr || err?.message || err).trim().slice(0, 200) };
  }
}
const baseOf = row => String(row?.base_name || row?.name || '').toLowerCase();
const LIVE = new Set(['active', 'listening', 'launching', 'blocked', 'inactive']);

/**
 * Swarms that have not ended: no end record, or one an epoch begun since has superseded (a new goal,
 * or a goal restarted after the end). `ends` is swarm-end.mjs loadSwarmEnds().swarms, `epochs` is
 * runtime/goal-epochs.json.
 */
export function liveSwarmIds(swarms = {}, ends = {}, epochs = {}) {
  return Object.keys(swarms || {}).filter(id => {
    const record = ends?.[id];
    if (!record) return true;
    const goalKey = normalizeGoalKey(swarms[id]?.goal || '');
    const epoch = epochs?.[id];
    // A swarm with no goal on record (the home swarm, or a registry entry without one) cannot tell an
    // epoch's goal apart, so any epoch begun after the end counts (lark #20066: real epochs carry a goalKey).
    const startedAt = epoch && (!epoch.goalKey || !goalKey || epoch.goalKey === goalKey) && Number.isFinite(parseUtcMs(epoch.startedAt)) ? epoch.startedAt : null;
    return !endRecordApplies(record, { goalKey, startedAt });
  });
}

/**
 * What stopping @handle would do, without doing it.
 * `live` lists the swarms not ended (default: every swarm in `swarms`): their leads are never stopped.
 * `homeLead` is the home swarm's lead ({ swarm, handle }, from runtime/swarm-lead.json); it counts when
 * its swarm is in `live`.
 * `leaves` is every swarm the bird drops out of: hcom stop and the unbind are global, so that is more
 * than `swarm` whenever the stopped row or binding is shared. `stays` lists swarms where another live
 * row of the same handle keeps running (a separate row per hcom tag).
 * @returns {{ handle, swarm, leaves: string[], stays: string[], rows: string[], binding: object|null }}
 */
export function planBirdStop({ handle, swarm = null, roster = [], sessions = {}, swarms = {}, members = {}, live = Object.keys(swarms || {}), homeLead = null }) {
  const h = String(handle || '').replace(/^@/, '').trim().toLowerCase();
  if (!HANDLE.test(h)) throw new Error(`Not a bird handle: ${handle}`);
  const rows = roster.filter(row => row && !row.parent_name && baseOf(row) === h);
  const bindingKey = Object.keys(sessions || {}).find(key => key.toLowerCase() === h) || null;
  const binding = bindingKey ? sessions[bindingKey] : null;
  // Where the bird belongs: its hcom tag, its Antigravity binding, the registry, or the bridge's memory.
  const homes = new Set([
    ...rows.map(row => row.tag).filter(Boolean),
    ...(binding?.swarm ? [binding.swarm] : []),
    ...Object.entries(swarms || {}).filter(([, s]) => (s?.handles || []).map(x => String(x).toLowerCase()).includes(h)).map(([id]) => id),
    ...Object.entries(members || {}).filter(([, s]) => (s?.handles || []).map(x => String(x).toLowerCase()).includes(h)).map(([id]) => id),
  ]);
  // Any swarm still running whose lead this is, not only the swarm named: hcom stop is not per swarm.
  const leadOf = id => [swarms?.[id]?.lead?.handle, homeLead?.swarm === id ? homeLead.handle : '']
    .some(lead => String(lead || '').replace(/^@/, '').trim().toLowerCase() === h);
  const leads = [...new Set(live)].filter(leadOf).sort();
  if (leads.length) {
    const end = leads.length === 1 ? `End the swarm with ./starling end --swarm ${leads[0]}` : 'End those swarms with ./starling end --swarm <id>';
    throw new Error(`@${h} leads swarm ${leads.join(', ')}: stopping it would disconnect that lead too. ${end}`);
  }
  if (!rows.length && !binding) throw new Error(`@${h} is not a bird hcom or Antigravity knows about`);
  let id = swarm;
  if (!id) {
    if (homes.size > 1) throw new Error(`@${h} is in swarms ${[...homes].sort().join(', ')}: name one with --swarm`);
    id = [...homes][0] || null;
  } else if (homes.size && !homes.has(id)) {
    throw new Error(`@${h} is not in swarm ${id} (it is in ${[...homes].sort().join(', ')})`);
  }
  const running = row => LIVE.has(String(row.status || 'active'));
  const stopping = rows.filter(row => (!id || !row.tag || row.tag === id) && running(row));
  const stays = [...new Set(rows.filter(row => running(row) && !stopping.includes(row) && row.tag).map(row => row.tag))].sort();
  return {
    handle: h,
    swarm: id,
    leaves: [...new Set([...homes, ...(id ? [id] : [])])].filter(sw => !stays.includes(sw)).sort(),
    stays,
    rows: stopping.map(row => row.name),
    binding: binding ? { key: bindingKey, ...binding } : null,
  };
}

/**
 * Stop @handle. `hcomStop(name)` disconnects one hcom row (the CLI passes `hcom stop <name>`).
 * Returns the receipt; with dryRun nothing changes.
 */
export function stopBird({
  runtimeDir, handle, swarm = null, by = 'operator', roster = [], hcomStop, dryRun = false, now = () => new Date(),
  env = process.env, home = homedir(), alive, archiveConversation,
}) {
  const sessionsFile = join(runtimeDir, 'antigravity-sessions.json');
  const sessions = readJson(sessionsFile, {});
  const registry = readJson(join(runtimeDir, 'swarms.json'), {});
  const swarms = registry?.swarms || {};
  const members = readJson(join(runtimeDir, 'swarm-members.json'), {})?.swarms || {};
  // The home swarm's lead (./starling up, ./starling lead) is kept apart from the registry.
  const homeId = String(registry?.defaultSwarmId || '').trim().toLowerCase() || 'starling';
  const homeHandle = String(readJson(join(runtimeDir, 'swarm-lead.json'), {})?.handle || '').trim();
  const homeLead = homeHandle ? { swarm: homeId, handle: homeHandle } : null;
  const live = liveSwarmIds({ [homeId]: {}, ...swarms }, loadSwarmEnds(runtimeDir).swarms, readJson(join(runtimeDir, 'goal-epochs.json'), {}));
  const plan = planBirdStop({ handle, swarm, roster, sessions, swarms, members, live, homeLead });
  const receipt = {
    stopped: plan.handle, swarm: plan.swarm, leaves: plan.leaves, stays: plan.stays, by, at: now().toISOString(), dryRun: Boolean(dryRun),
    hcom: plan.rows.map(name => ({ name, stopped: false })),
    antigravity: plan.binding ? { conversationId: plan.binding.conversationId || null, unbound: false, conversationTouched: false } : null,
  };
  if (dryRun) return receipt;
  if (plan.binding) {
    // Record first: if the unbind write fails, the record still says what was bound.
    const retiredFile = join(runtimeDir, 'retired-birds.json');
    updateJsonFileLocked(retiredFile, current => {
      const retired = current && typeof current === 'object' ? current : {};
      const birds = retired.birds && typeof retired.birds === 'object' ? { ...retired.birds } : {};
      birds[plan.handle] = { swarm: plan.swarm, by, at: receipt.at, antigravity: sessions[plan.binding.key] };
      return { ...retired, birds };
    }, { mode: 0o600 });
    updateJsonFileLocked(sessionsFile, current => {
      const next = current && typeof current === 'object' ? { ...current } : {};
      delete next[plan.binding.key];
      return next;
    }, { mode: 0o644 });
    receipt.antigravity.unbound = true;
    if (plan.binding.conversationId && archiveConversation !== null) {
      const tags = ['starling-worker', ...(plan.swarm ? [`swarm:${plan.swarm}`] : [])];
      const creds = resolveArchiveCredentials({ runtimeDir, binding: plan.binding, home, env, alive });
      if (typeof archiveConversation === 'function' || creds) {
        try {
          const arch = typeof archiveConversation === 'function'
            ? archiveConversation({ conversationId: plan.binding.conversationId, binding: plan.binding, credentials: creds, tags })
            : archiveConversationSync({ lsAddress: creds.lsAddress, csrfToken: creds.csrfToken, conversationId: plan.binding.conversationId, tags });
          if (arch?.ok) {
            receipt.antigravity.conversationTouched = true;
            receipt.antigravity.archived = true;
          } else {
            receipt.antigravity.archived = false;
            receipt.antigravity.archiveError = String(arch?.error || 'archive failed').slice(0, 200);
          }
        } catch (err) {
          receipt.antigravity.archived = false;
          receipt.antigravity.archiveError = String(err?.message || err).slice(0, 200);
        }
      }
    }
  }
  for (const row of receipt.hcom) {
    try {
      hcomStop(row.name);
      row.stopped = true;
    } catch (err) {
      row.error = String(err?.stderr || err?.message || err).trim().split('\n').pop().slice(0, 200);
    }
  }
  return receipt;
}
