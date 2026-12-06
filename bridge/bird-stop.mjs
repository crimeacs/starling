// F3: `./starling stop @bird [--swarm <id>]` retires one bird cleanly, so a dead bird stops producing
// help cards (@releaseagy1: Antigravity quota until Dec 8, #14466, an hourly stall card since).
//   - an hcom bird (Claude Code, Codex, ...): `hcom stop <row>` disconnects it;
//   - an official Antigravity peer: its binding leaves runtime/antigravity-sessions.json, so the bridge
//     no longer relays to it or re-joins it (getRoster re-ran `hcom start --as <h>` for every bound
//     handle missing from hcom list: the hourly "created by unknown" rows). Its conversation in
//     Google's app is not touched. The binding is kept in runtime/retired-birds.json.
// The lead is not stopped this way: `./starling end` ends a swarm.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const HANDLE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const readJson = (file, fallback) => {
  if (!existsSync(file)) return fallback;
  try { return JSON.parse(readFileSync(file, 'utf-8')) ?? fallback; } catch { throw new Error(`Cannot read ${file}`); }
};
function writeJsonAtomic(file, value, mode = 0o600) {
  const tmp = `${file}.tmp.${process.pid}`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode });
  renameSync(tmp, file);
}
const baseOf = row => String(row?.base_name || row?.name || '').toLowerCase();
const LIVE = new Set(['active', 'listening', 'launching', 'blocked', 'inactive']);

/**
 * What stopping @handle would do, without doing it.
 * @returns {{ handle, swarm, rows: string[], binding: object|null }}
 */
export function planBirdStop({ handle, swarm = null, roster = [], sessions = {}, swarms = {}, members = {} }) {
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
  if (!rows.length && !binding) throw new Error(`@${h} is not a bird hcom or Antigravity knows about`);
  let id = swarm;
  if (!id) {
    if (homes.size > 1) throw new Error(`@${h} is in swarms ${[...homes].sort().join(', ')}: name one with --swarm`);
    id = [...homes][0] || null;
  } else if (homes.size && !homes.has(id)) {
    throw new Error(`@${h} is not in swarm ${id} (it is in ${[...homes].sort().join(', ')})`);
  }
  const lead = id ? String(swarms?.[id]?.lead?.handle || '').toLowerCase() : '';
  if (lead && lead === h) throw new Error(`@${h} leads swarm ${id}: end the swarm with ./starling end --swarm ${id}`);
  return {
    handle: h,
    swarm: id,
    rows: rows.filter(row => (!id || !row.tag || row.tag === id) && LIVE.has(String(row.status || 'active'))).map(row => row.name),
    binding: binding ? { key: bindingKey, ...binding } : null,
  };
}

/**
 * Stop @handle. `hcomStop(name)` disconnects one hcom row (the CLI passes `hcom stop <name>`).
 * Returns the receipt; with dryRun nothing changes.
 */
export function stopBird({ runtimeDir, handle, swarm = null, by = 'operator', roster = [], hcomStop, dryRun = false, now = () => new Date() }) {
  const sessionsFile = join(runtimeDir, 'antigravity-sessions.json');
  const sessions = readJson(sessionsFile, {});
  const swarms = readJson(join(runtimeDir, 'swarms.json'), {})?.swarms || {};
  const members = readJson(join(runtimeDir, 'swarm-members.json'), {})?.swarms || {};
  const plan = planBirdStop({ handle, swarm, roster, sessions, swarms, members });
  const receipt = {
    stopped: plan.handle, swarm: plan.swarm, by, at: now().toISOString(), dryRun: Boolean(dryRun),
    hcom: plan.rows.map(name => ({ name, stopped: false })),
    antigravity: plan.binding ? { conversationId: plan.binding.conversationId || null, unbound: false, conversationTouched: false } : null,
  };
  if (dryRun) return receipt;
  if (plan.binding) {
    // Record first: if the unbind write fails, the record still says what was bound.
    const retiredFile = join(runtimeDir, 'retired-birds.json');
    const retired = readJson(retiredFile, {});
    const birds = retired.birds && typeof retired.birds === 'object' ? retired.birds : {};
    birds[plan.handle] = { swarm: plan.swarm, by, at: receipt.at, antigravity: sessions[plan.binding.key] };
    writeJsonAtomic(retiredFile, { ...retired, birds });
    delete sessions[plan.binding.key];
    writeJsonAtomic(sessionsFile, sessions, 0o644);
    receipt.antigravity.unbound = true;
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
