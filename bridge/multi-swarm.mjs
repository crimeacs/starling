/**
 * Multi-Swarm Session Discovery, Registry & Isolation Engine (`bridge/multi-swarm.mjs`).
 *
 * Allows multiple independent swarms (e.g. one in `~/code/app` and another in `~/code/site`,
 * or multiple `--swarm <id>` sessions in the same workspace) to run concurrently on one Starling bus without mixing
 * leads, goals, Kanban boards, flocks, or broadcasts.
 */
import { existsSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, parse, resolve, win32 } from 'node:path';
import { createRequire } from 'node:module';
import { execHcomFastAsync, execHcomFastSync } from './hcom-fast.mjs';

// A bird spawned with --worktree runs in "<checkout>/.worktrees/<handle>": it belongs to the
// swarm of <checkout>, never to a new swarm named after its worktree (lana #9886). Same rule as
// git/flight.mjs ownerCheckout(), kept here so the bridge stays self-contained (test fixtures
// copy only adapter/, bridge/, ui/); bridge/worktree-partition.test.mjs pins the two together.
export function ownerCheckout(dir) {
  const s = String(dir || '');
  const m = s.match(/^(.*?)[\\/]\.worktrees[\\/][^\\/]+(?:[\\/].*)?$/);
  return m && m[1] ? m[1] : s;
}
const rosterDir = r => (r?.directory ? resolve(ownerCheckout(String(r.directory))) : null);

function canonPath(p) {
  if (!p) return null;
  const abs = resolve(p);
  try {
    return realpathSync(abs);
  } catch {
    try {
      return join(realpathSync(dirname(abs)), basename(abs));
    } catch {
      return abs;
    }
  }
}

export function slugifySwarmId(raw, fallback = 'default') {
  const s = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return s || fallback;
}

// Active swarm-end records (bridge/swarm-end.mjs owns the format; read here without importing it).
function loadSwarmEnds(runtimeDir) {
  const file = process.env.STARLING_SWARM_ENDS_FILE || join(runtimeDir, 'swarm-ends.json');
  if (!existsSync(file)) return { swarms: {} };
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf-8'));
    return { swarms: parsed?.swarms && typeof parsed.swarms === 'object' && !Array.isArray(parsed.swarms) ? parsed.swarms : {} };
  } catch {
    return { swarms: {} };
  }
}

export function loadSwarmsRegistry(runtimeDir) {
  const file = join(runtimeDir, 'swarms.json');
  if (!existsSync(file)) {
    return { defaultSwarmId: 'starling', swarms: {} };
  }
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf-8'));
    return {
      defaultSwarmId: parsed?.defaultSwarmId || 'starling',
      swarms: parsed?.swarms && typeof parsed.swarms === 'object' ? parsed.swarms : {},
    };
  } catch {
    return { defaultSwarmId: 'starling', swarms: {} };
  }
}

export function homeRoomFile(rootDir, runtimeDir) {
  const home = runtimeDir ? loadSwarmsRegistry(runtimeDir).swarms.starling : null;
  return resolve(home?.roomFile || join(home?.directory || rootDir, 'PROJECT_ROOM.md'));
}

/**
 * hcom lets a name be claimed again only from the folder that made it, and says which folder that is:
 * "Refusing to reclaim 'plover': latest identity used directory '<folder>' but current session is '<here>'".
 * A bird of a swarm with its own folder was named from that folder (`./starling spawn --swarm x` runs there),
 * while Starling claims from wherever the CLI or the bridge runs. Returns that folder when hcom's refusal names
 * one that exists, else null.
 */
export function reclaimFolder(err) {
  const folder = /Refusing to reclaim '[^'\n]*': latest identity used directory '([^'\n]+)' but current session is/
    .exec(`${err?.stderr ?? ''}\n${err?.stdout ?? ''}\n${err?.message ?? ''}`)?.[1];
  if (!folder) return null;
  try { return statSync(folder).isDirectory() ? folder : null; } catch { return null; }
}

export function claimLeadInbox(runtimeDir, handle) {
  // A claim needs piped stdin and must not inherit the invoking harness's tag or session.
  const claim = folder => execHcomFastSync(['start', '--as', handle], {
    env: { PATH: process.env.PATH, HCOM_DIR: join(runtimeDir, 'hcom-state') },
    input: '',
    stdio: 'pipe',
    timeout: 2000,
    ...(folder ? { cwd: folder } : {}),
  });
  try {
    claim();
  } catch (err) {
    const folder = reclaimFolder(err);
    if (!folder) throw err;
    claim(folder);
  }
}

/** The same claim without blocking, for the bridge's re-join of a bound name that is gone from the roster. */
export async function claimInboxAsync(handle, opts = {}) {
  try {
    return await execHcomFastAsync(['start', '--as', handle], opts);
  } catch (err) {
    const folder = reclaimFolder(err);
    if (!folder) throw err;
    return execHcomFastAsync(['start', '--as', handle], { ...opts, cwd: folder });
  }
}

export async function sendWithLeadInbox(runtimeDir, args, { env } = {}) {
  try {
    return await execHcomFastAsync(args, { env });
  } catch (err) {
    // hcom rejects unknown targets before writing the message. All other errors
    // propagate because the journal write may already have happened.
    const missing = /^Error: No active agent for (@[\w-]+(?:, @[\w-]+)*)\r?$/m.exec(err.stderr);
    if (err.code !== 1 || !missing) throw err;
    // Ad-hoc identities lapse between commands: a swarm's recorded lead, and any Antigravity peer
    // registered in antigravity-sessions.json (it joins hcom ad hoc too), is re-claimed and the send retried.
    let agy = {};
    try { agy = JSON.parse(readFileSync(join(runtimeDir, 'antigravity-sessions.json'), 'utf-8')) || {}; } catch {}
    const leads = new Map([...Object.values(loadSwarmsRegistry(runtimeDir).swarms).map(entry => entry?.lead?.handle), ...Object.keys(agy)]
      .filter(handle => typeof handle === 'string' && /^[\w-]{1,32}$/.test(handle))
      .map(handle => [handle.toLowerCase(), handle]));
    const handles = missing[1].split(', ').map(target => leads.get(target.slice(1).toLowerCase()));
    if (handles.some(handle => !handle)) throw err;

    for (const handle of new Set(handles)) {
      try {
        claimLeadInbox(runtimeDir, handle);
      } catch (claimErr) {
        // Say what happened, not hcom's line alone: the lead sent a task and reads a refusal about a folder.
        const said = String(claimErr.stderr || claimErr.stdout || claimErr.message || '').split('\n').map(line => line.trim()).filter(Boolean).at(-1) || 'no reason given';
        const failure = new Error(`@${handle}'s hcom inbox has lapsed and could not be claimed again: ${said.replace(/^Error:\s*/, '').replace(/\.$/, '')}. Nothing was sent.`);
        failure.code = 1; // as a failed hcom command reads to the callers of this function
        failure.stderr = `Error: ${failure.message}\n`;
        throw failure;
      }
    }
    return execHcomFastAsync(args, { env });
  }
}

export function saveSwarmsRegistry(runtimeDir, registry) {
  const file = join(runtimeDir, 'swarms.json');
  const tmp = `${file}.tmp.${process.pid}`;
  writeFileSync(tmp, JSON.stringify(registry, null, 2) + '\n');
  renameSync(tmp, file);
}

/**
 * Cold v40 upgrade helper (#6291.2): the roster as recorded in `<runtimeDir>/hcom-state/hcom.db`
 * (`instances`), shaped like the bridge's `getRoster` rows (inactive rows kept, Antigravity rows
 * dropped, tagged names prefixed with their tag) so `partitionSwarmSessions` assigns them as the
 * bridge does. Null when the database or
 * node:sqlite is unavailable.
 */
function liveRosterFromHcomDb(runtimeDir) {
  const dbPath = join(runtimeDir, 'hcom-state', 'hcom.db');
  if (!existsSync(dbPath) || typeof process.getBuiltinModule !== 'function') return null;
  const origEmit = process.emitWarning;
  let db = null;
  try {
    process.emitWarning = (warning, ...rest) => {
      const msg = typeof warning === 'string' ? warning : warning?.message || '';
      if (msg.includes('SQLite is an experimental feature')) return;
      return origEmit.call(process, warning, ...rest);
    };
    const DatabaseSync = process.getBuiltinModule('node:sqlite')?.DatabaseSync;
    if (!DatabaseSync) return null;
    db = new DatabaseSync(dbPath, { readOnly: true });
    return db
      // Same row order as `hcom list` (hcom-swarm/src/db/instances.rs iter_instances_full): newest
      // first. The partition binds a tagged swarm's room from its first row, so order matters.
      .prepare('SELECT * FROM instances ORDER BY created_at DESC')
      .all()
      // The bridge's getRoster drops Antigravity rows (relayed via sessions, not the roster); do the same.
      .filter(r => r.tool !== 'antigravity')
      .map(r => ({
        name: r.tag ? `${r.tag}-${r.name}` : String(r.name || ''),
        base_name: String(r.name || ''),
        ...(r.parent_name ? { parent_name: String(r.parent_name) } : {}),
        ...(r.tag ? { tag: String(r.tag) } : {}),
        status: String(r.status || ''),
        tool: String(r.tool || ''),
        ...(r.directory ? { directory: String(r.directory) } : {}),
        created_at: r.created_at,
      }));
  } catch {
    return null;
  } finally {
    try { db?.close(); } catch {}
    process.emitWarning = origEmit;
  }
}

/**
 * The other project-binding inputs the bridge's snapshot partition reads (#6521): the official
 * Antigravity sessions (`antigravity-sessions.json`, as loadAgySessions reads it) and the journal
 * window (`journal-stream.jsonl` through a 2000-event JournalAccumulator, as the bridge keeps it).
 */
function liveBindingInputs(runtimeDir) {
  let sessions = {};
  try {
    const f = join(runtimeDir, 'antigravity-sessions.json');
    if (existsSync(f)) sessions = JSON.parse(readFileSync(f, 'utf-8')) || {};
  } catch {
    sessions = {};
  }
  let events = [];
  try {
    const f = join(runtimeDir, 'journal-stream.jsonl');
    // Loaded lazily (synchronous require of ESM) so this module still loads where the adapter is absent;
    // without it the journal input is empty, as for a bridge with no journal.
    const JournalAccumulator = existsSync(f)
      ? createRequire(import.meta.url)('../adapter/project-hcom.mjs')?.JournalAccumulator
      : null;
    if (typeof JournalAccumulator === 'function') {
      const acc = new JournalAccumulator({ maxEvents: 2000 });
      for (const line of readFileSync(f, 'utf-8').split('\n')) {
        if (line.trim()) acc.ingestLine(line);
      }
      events = acc.events;
    }
  } catch {
    events = [];
  }
  return { sessions, events };
}

export function upsertSwarmSession(runtimeDir, spec = {}) {
  const reg = loadSwarmsRegistry(runtimeDir);
  const id = slugifySwarmId(spec.id || spec.swarmId || 'starling');
  if (spec.clearIfUnregistered && !reg.swarms[id]) return null;
  const prev = reg.swarms[id] || { id };
  const mergedHandles = Array.from(
    new Set([...(Array.isArray(prev.handles) ? prev.handles : []), ...(Array.isArray(spec.handles) ? spec.handles : [])].filter(Boolean)),
  );
  const next = {
    ...prev,
    id,
    ...(spec.label ? { label: String(spec.label).trim() } : {}),
    ...(spec.directory ? { directory: resolve(spec.directory) } : {}),
    ...(spec.roomFile ? { roomFile: resolve(spec.roomFile) } : {}),
    ...(spec.integrator ? { integrator: spec.integrator } : {}),
    ...(spec.lead ? { lead: { ...(prev.lead || {}), ...spec.lead } } : {}),
    handles: mergedHandles,
    updatedAt: new Date().toISOString(),
    createdAt: prev.createdAt || (reg.swarms[id] ? undefined : new Date().toISOString()),
  };
  const keyOf = s => String(s || '').trim().split(/\r?\n/)[0].trim().replace(/^[-*#>\s]+/, '').replace(/\s+/g, ' ').toLowerCase();
  // Cold v40 roster-only record: a legacy blank-room acceptance with no registered location. Which room
  // it accepted is whatever the production partition selects for this swarm right now, before this
  // registration, from the live hcom roster (same ownership precedence as the bridge). Registering that
  // same directory (aliases included) and room converts the acceptance into a scope bound to that room;
  // any other location, or a room that cannot be confirmed, clears it as before.
  const coldLegacy =
    prev.acceptBlankRoomGoal === true && !prev.directory && !prev.roomFile && !prev.blankRoomScope && prev.goal;
  if (coldLegacy && spec.directory) {
    const liveRoster = liveRosterFromHcomDb(runtimeDir);
    let current = null;
    if (liveRoster) {
      try {
        const { sessions, events } = liveBindingInputs(runtimeDir);
        current =
          partitionSwarmSessions({
            rootDir: spec.rootDir || dirname(resolve(runtimeDir)),
            runtimeDir,
            roster: liveRoster,
            sessions,
            events,
          }).descriptors.find(d => d.id === id) || null;
      } catch {
        current = null;
      }
    }
    const nextRoom = canonPath(spec.roomFile ? resolve(spec.roomFile) : join(resolve(spec.directory), 'PROJECT_ROOM.md'));
    // The swarm's own outer workers must agree on one directory; otherwise the partition's choice
    // depends on roster order and is not a confirmed location.
    const ownDirs = new Set(
      (current?.roster || [])
        .filter(r => r && (!r.parent_name || r.parent_name === (r.base_name || r.name)) && r.directory)
        .map(r => canonPath(r.directory)),
    );
    if (
      current?.roomFile &&
      current.acceptBlankRoomGoal === true &&
      ownDirs.size <= 1 &&
      canonPath(current.directory) === canonPath(spec.directory) &&
      canonPath(current.roomFile) === nextRoom
    ) {
      next.blankRoomScope = { roomFile: nextRoom, goalKey: keyOf(prev.goal) };
    }
  }
  if (spec.directory && (!prev.directory || canonPath(spec.directory) !== canonPath(prev.directory))) {
    delete next.acceptBlankRoomGoal;
  }
  if (spec.roomFile && (!prev.roomFile || canonPath(spec.roomFile) !== canonPath(prev.roomFile))) {
    delete next.acceptBlankRoomGoal;
  }
  if (spec.goal === null || spec.clearGoal === true) {
    delete next.goal;
    delete next.blankRoomScope;
    delete next.acceptBlankRoomGoal;
  } else if (typeof spec.goal === 'string') {
    const g = spec.goal.trim();
    if (g) {
      if (next.blankRoomScope && next.blankRoomScope.goalKey !== keyOf(g)) {
        delete next.blankRoomScope;
      }
      if (prev.goal && keyOf(prev.goal) !== keyOf(g)) {
        delete next.acceptBlankRoomGoal;
      }
      next.goal = g;
    }
  }
  if (Object.hasOwn(spec, 'blankRoomScope')) {
    delete next.acceptBlankRoomGoal;
    if (
      spec.blankRoomScope &&
      typeof spec.blankRoomScope === 'object' &&
      spec.blankRoomScope.roomFile &&
      spec.blankRoomScope.goalKey
    ) {
      next.blankRoomScope = {
        roomFile: canonPath(spec.blankRoomScope.roomFile),
        goalKey: String(spec.blankRoomScope.goalKey),
      };
    } else {
      delete next.blankRoomScope;
    }
  }
  reg.swarms[id] = next;
  if (spec.makeDefault) {
    reg.defaultSwarmId = id;
  }
  saveSwarmsRegistry(runtimeDir, reg);
  return reg.swarms[id];
}

const threadKey = event => String(event?.data?.thread || '').trim().toLowerCase().replace(/^#/, '');

function threadNamespace(thread, knownSwarmIds, aliases) {
  let prefix = thread;
  while (prefix) {
    if (knownSwarmIds.has(prefix)) return prefix;
    const owner = aliases?.get(prefix);
    if (owner) return owner;
    const dash = prefix.lastIndexOf('-');
    if (dash < 0) break;
    prefix = prefix.slice(0, dash);
  }
  return null;
}

function threadParties(ev, handleToSwarm, ambiguousHandles) {
  const d = ev?.data || {};
  const owner = h => {
    const key = String(h || '').toLowerCase();
    return ambiguousHandles?.has(key) ? null : handleToSwarm.get(key) || null;
  };
  const recipients = Array.isArray(d.delivered_to) ? d.delivered_to : [];
  return {
    fromSwarm: owner(d.from || ev?.instance),
    toSwarms: new Set(recipients.map(owner).filter(Boolean)),
  };
}

/** Remember the first message's sole non-default swarm for an unqualified thread.
 * A null entry retains an ambiguous opener so an invited peer cannot claim the thread later. */
export function rememberThreadOrigin(ev, routing, handleToSwarm, defaultId = 'starling') {
  if (!routing || ev?.type !== 'message') return;
  const thread = threadKey(ev);
  if (!thread || routing.origins.has(thread)) return;
  const { fromSwarm, toSwarms } = threadParties(ev, handleToSwarm, routing.ambiguousHandles);
  const members = new Set(toSwarms);
  if (fromSwarm) members.add(fromSwarm);
  members.delete(defaultId);
  routing.origins.set(thread, members.size === 1 ? [...members][0] : null);
}

function buildThreadRouting(swarmMeta, events, handleToSwarm, dirToSwarmId, defaultId) {
  const aliases = new Map();
  const declaredHandles = new Map();
  const ambiguousHandles = new Set();
  for (const [id, sw] of swarmMeta) {
    for (const handle of sw.handles) {
      if (declaredHandles.has(handle) && declaredHandles.get(handle) !== id) ambiguousHandles.add(handle);
      declaredHandles.set(handle, id);
    }
  }
  // Shared root rooms already have an explicit ID. Distinct workspace names can be aliases.
  for (const [directory, id] of dirToSwarmId) {
    if (id === defaultId) continue;
    const alias = slugifySwarmId(basename(directory), '');
    if (alias) aliases.set(alias, aliases.has(alias) && aliases.get(alias) !== id ? null : id);
  }
  const routing = { aliases, origins: new Map(), ambiguousHandles };
  // Journal IDs establish the opener, independent of the order a batch was supplied in.
  const openers = new Map();
  for (const ev of events) {
    if (ev?.type !== 'message') continue;
    const thread = threadKey(ev);
    if (!thread) continue;
    const previous = openers.get(thread);
    if (!previous || (Number.isInteger(ev.id) && (!Number.isInteger(previous.id) || ev.id < previous.id))) {
      openers.set(thread, ev);
    }
  }
  for (const ev of openers.values()) rememberThreadOrigin(ev, routing, handleToSwarm, defaultId);
  return routing;
}

/** Canonical router shared by snapshots, CLI and fast-beat SSE. An owned thread
 * stays in its swarm even if a different swarm provides an outside judge. */
export function swarmsForMessageEvent(ev, handleToSwarm, knownSwarmIds, defaultId = 'starling', threadRouting = null) {
  const thread = threadKey(ev);
  const threadSwarm = threadNamespace(thread, knownSwarmIds, threadRouting?.aliases) || threadRouting?.origins.get(thread);
  if (threadSwarm) return [threadSwarm];

  const { fromSwarm, toSwarms } = threadParties(ev, handleToSwarm);
  if (!fromSwarm && !toSwarms.size) return knownSwarmIds.has(defaultId) ? [defaultId] : [];
  return [...knownSwarmIds].filter(id => toSwarms.has(id) || (fromSwarm === id && !toSwarms.size));
}

const isWinAbsPath = p => /^[A-Za-z]:[\\/]/.test(p) || /^\\\\[^\\]/.test(p);
const nativePathApi = { resolve, dirname, join, parse };

/** Infer the external project root from a session directory or artifact path (POSIX or Windows). */
export function inferProjectRootFromPath(rawPath, rootDir, { exists = existsSync } = {}) {
  if (!rawPath || typeof rawPath !== 'string') return null;
  const trimmed = rawPath.trim();
  const winPath = isWinAbsPath(trimmed);
  if (!winPath && !isAbsolute(trimmed)) return null;
  const useWin = winPath || isWinAbsPath(String(rootDir || ''));
  const pathApi = useWin ? win32 : nativePathApi;
  const abs = pathApi.resolve(trimmed);
  const normRoot = pathApi.resolve(rootDir);
  const normCmp = p => {
    const clean = p.replaceAll('\\', '/').replace(/\/+$/, '');
    return useWin ? clean.toLowerCase() : clean;
  };
  const absCmp = normCmp(abs);
  const rootCmp = normCmp(normRoot);
  if (absCmp === rootCmp || (rootCmp && absCmp.startsWith(`${rootCmp}/`))) return normRoot;
  if (normRoot === '/' && abs.startsWith('/')) return normRoot;

  // Walk up looking for .git or Documents/<repo> boundary
  let cur = exists(abs) ? abs : pathApi.dirname(abs);
  const parsedRoot = pathApi.parse(abs).root;
  const parts = abs.slice(parsedRoot.length).split(/[\\/]+/).filter(Boolean);
  const docsIdx = parts.findIndex(part => (useWin ? part.toLowerCase() === 'documents' : part === 'Documents'));
  if (docsIdx >= 0 && parts.length > docsIdx + 1) {
    return pathApi.join(parsedRoot, ...parts.slice(0, docsIdx + 2));
  }
  while (cur && cur !== parsedRoot && cur !== pathApi.dirname(cur)) {
    if (exists(pathApi.join(cur, '.git')) || exists(pathApi.join(cur, 'PROJECT_ROOM.md'))) {
      return cur;
    }
    cur = pathApi.dirname(cur);
  }
  return pathApi.dirname(abs);
}

/**
 * Distill a crisp 2-4 word subtab title from a full swarm goal or workspace slug.
 */
export function distillSwarmTabLabel(goalText = '', swarmId = '', directory = '') {
  const clean = String(goalText || '').replace(/\s+/g, ' ').trim();
  if (clean) {
    // Strip generic filler verbs cleanly if long, keeping crisp leading noun/verb phrase (max ~26 chars)
    const firstClause = clean.split(/[—–:;.\n(]/)[0].trim();
    const words = firstClause.split(/\s+/).filter(Boolean);
    if (words.length <= 4 && firstClause.length <= 28) return firstClause;
    return words.slice(0, 3).join(' ').slice(0, 26);
  }
  if (directory) {
    const base = basename(directory);
    return base.replace(/[_-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()).slice(0, 26);
  }
  return String(swarmId || 'Swarm').replace(/[_-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

function inferGoalFromEventsAndSessions(handlesSet, sessions, events, directory) {
  // 1. Scan root `intent === 'request'` messages from members of this swarm for explicit campaign/goal statement
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (ev?.type !== 'message') continue;
    const d = ev.data || {};
    if (d.intent !== 'request' || d.reply_to || d.reply_to_local) continue;
    const from = String(d.from || ev.instance || '').toLowerCase();
    if (!handlesSet.has(from)) continue;
    const txt = String(d.text || '');
    const campaign = /\b(?:campaign\s+to|swarm\s+goal\s*:)\s+((?:[^\n.]|\.(?=\d)){12,120})/i.exec(txt);
    if (campaign) {
      const phrase = campaign[1].trim();
      const cap = phrase.charAt(0).toUpperCase() + phrase.slice(1);
      return { headline: cap, full: cap };
    }
  }
  // 2. Fall back to Lead's `task` description in antigravity-sessions.json
  for (const h of handlesSet) {
    const sess = sessions?.[h];
    if (sess?.task && !/^swarm lead/i.test(sess.task) && !/^official antigravity/i.test(sess.task)) {
      const t = String(sess.task).replace(/\s*\(antigravity\)\s*$/i, '').trim();
      if (t) return { headline: t, full: t };
    }
  }
  const fallback = directory ? `Swarm in ${basename(directory)}` : 'Active Starling Swarm';
  return { headline: fallback, full: fallback };
}

/**
 * Partition a shared `hcom` roster + `antigravity-sessions.json` + event journal into
 * isolated parallel swarm descriptors.
 */
export function partitionSwarmSessions({
  rootDir,
  runtimeDir,
  roster = [],
  sessions = {},
  events = [],
  defaultLead = null,
  remembered = {},
}) {
  const localCanonMemo = new Map();
  const canon = p => {
    if (!p) return null;
    if (localCanonMemo.has(p)) return localCanonMemo.get(p);
    const res = canonPath(p);
    localCanonMemo.set(p, res);
    return res;
  };
  const normRoot = resolve(rootDir);
  const canonRoot = canon(normRoot);
  const defaultId = 'starling';
  const registry = runtimeDir ? loadSwarmsRegistry(runtimeDir) : { defaultSwarmId: defaultId, swarms: {} };

  const outerRoster = (roster || []).filter(r => !r.parent_name || r.parent_name === (r.base_name || r.name));
  const childRoster = (roster || []).filter(r => r.parent_name && r.parent_name !== (r.base_name || r.name));

  // Map external project directory -> canonical swarmId so `directory: /.../orbit_planner`
  // and `tag: "orbit"` unify into one single swarm (`"orbit"`).
  const dirToSwarmId = new Map([[canonRoot, defaultId]]);
  const home = registry.swarms.starling;
  const swarmMeta = new Map();

  const ensureSwarm = (id, patch = {}) => {
    const cleanId = slugifySwarmId(id, defaultId);
    const cur = swarmMeta.get(cleanId) || {
      id: cleanId,
      directory: cleanId === defaultId ? normRoot : null,
      roomFile: cleanId === defaultId ? join(normRoot, 'PROJECT_ROOM.md') : null,
      explicitLabel: null,
      explicitGoal: null,
      blankRoomScope: null,
      legacyAcceptBlank: false,
      explicitLead: null,
      handles: new Set(),
    };
    if (patch.directory && !cur.directory) cur.directory = patch.directory;
    if (patch.roomFile && !cur.roomFile) cur.roomFile = patch.roomFile;
    if (patch.explicitLabel) cur.explicitLabel = patch.explicitLabel;
    if (patch.explicitGoal) cur.explicitGoal = patch.explicitGoal;
    if (patch.blankRoomScope) cur.blankRoomScope = patch.blankRoomScope;
    if (patch.legacyAcceptBlank) cur.legacyAcceptBlank = true;
    if (patch.explicitLead) cur.explicitLead = patch.explicitLead;
    if (patch.createdAt) cur.createdAt = patch.createdAt;
    swarmMeta.set(cleanId, cur);
    return cur;
  };

  Object.assign(ensureSwarm(defaultId, {
    explicitLead: defaultLead,
  }), {
    directory: home?.directory ? resolve(home.directory) : normRoot,
    roomFile: resolve(home?.roomFile || join(home?.directory || normRoot, 'PROJECT_ROOM.md')),
  });

  // Seed from explicit `runtime/swarms.json`
  for (const [rawId, entry] of Object.entries(registry.swarms || {})) {
    if (!entry || typeof entry !== 'object') continue;
    const cleanRawId = slugifySwarmId(rawId, defaultId);
    const entryDir = entry.directory ? resolve(entry.directory) : null;
    const canonEntryDir = entryDir ? canon(entryDir) : null;
    // Do NOT inherit normRoot's PROJECT_ROOM.md for secondary named swarms sharing normRoot (#2079.3)
    const defaultEntryRoom = entry.roomFile
      ? resolve(entry.roomFile)
      : entryDir && (cleanRawId === defaultId || canonEntryDir !== canonRoot)
        ? join(entryDir, 'PROJECT_ROOM.md')
        : null;
    const sw = ensureSwarm(cleanRawId, {
      directory: entryDir,
      roomFile: defaultEntryRoom,
      explicitLabel: entry.label || null,
      explicitGoal: entry.goal || null,
      blankRoomScope:
        entry.blankRoomScope &&
        typeof entry.blankRoomScope === 'object' &&
        entry.blankRoomScope.roomFile &&
        entry.blankRoomScope.goalKey
          ? entry.blankRoomScope
          : null,
      legacyAcceptBlank: !entry.blankRoomScope && entry.acceptBlankRoomGoal === true,
      explicitLead: entry.lead || null,
      createdAt: entry.createdAt || null,
    });
    if (canonEntryDir && canonEntryDir !== canonRoot) dirToSwarmId.set(canonEntryDir, sw.id);
    for (const h of entry.handles || []) {
      if (h) sw.handles.add(String(h).toLowerCase());
    }
    if (entry.lead?.handle) sw.handles.add(String(entry.lead.handle).toLowerCase());
  }

  // Pass 1: Bind tagged roster rows (`tag: "orbit"`) and external `directory` rows
  for (const r of outerRoster) {
    const rDir = rosterDir(r) || normRoot;
    const canonRDir = canon(rDir);
    const rTag = r.tag ? slugifySwarmId(r.tag, '') : '';
    if (rTag && rTag !== defaultId) {
      const sw = ensureSwarm(rTag, {
        directory: canonRDir !== canonRoot ? rDir : null,
        roomFile: canonRDir !== canonRoot ? join(rDir, 'PROJECT_ROOM.md') : null,
      });
      if (canonRDir !== canonRoot) dirToSwarmId.set(canonRDir, sw.id);
    } else if (canonRDir !== canonRoot && !dirToSwarmId.has(canonRDir)) {
      const dirId = slugifySwarmId(basename(rDir), 'swarm');
      const sw = ensureSwarm(dirId, {
        directory: rDir,
        roomFile: join(rDir, 'PROJECT_ROOM.md'),
      });
      dirToSwarmId.set(canonRDir, sw.id);
    }
  }

  const handleToSwarm = new Map();

  // Remembered swarms (runtime/swarm-members.json) keep their identity when their tagged rows go
  // away: a terminated tag swarm's project directory still maps to it, so a surviving member (an
  // Antigravity lead bound only by its session artifact) stays in that swarm instead of
  // reappearing as a new directory-named swarm with a fresh, half-empty board.
  const rememberedEntries = Object.entries(remembered || {})
    .filter(([id, info]) => id !== defaultId && info && typeof info === 'object');
  for (const [id, info] of rememberedEntries) {
    if (!info.directory) continue;
    const canonDir = canon(resolve(info.directory));
    if (!canonDir || canonDir === canonRoot || dirToSwarmId.has(canonDir)) continue;
    dirToSwarmId.set(canonDir, slugifySwarmId(id, defaultId));
  }

  // Pass 2: Assign every outer roster row & antigravity session handle
  for (const [id, sw] of swarmMeta.entries()) {
    for (const h of sw.handles) handleToSwarm.set(h, id);
  }

  for (const r of outerRoster) {
    const base = String(r.base_name || r.name || '').toLowerCase();
    const full = String(r.name || '').toLowerCase();
    if (!base) continue;
    let assigned = handleToSwarm.get(base) || handleToSwarm.get(full) || null;
    if (!assigned && r.tag) {
      assigned = slugifySwarmId(r.tag, defaultId);
    }
    if (!assigned && r.directory) {
      const canonRDir = canon(rosterDir(r));
      // Only eagerly assign non-root external directories in Pass 2 so untagged adhoc rows
      // executed from `rootDir` (like `titan` running `./starling dispatch`) can still match
      // their `antigravity-sessions.json` external artifact or Pass 3 `request` graph!
      if (canonRDir !== canonRoot && dirToSwarmId.has(canonRDir)) assigned = dirToSwarmId.get(canonRDir);
    }
    if (!assigned && full.includes('-')) {
      const prefix = full.split('-')[0];
      if (swarmMeta.has(prefix)) assigned = prefix;
    }
    if (assigned) {
      const sw = ensureSwarm(assigned);
      sw.handles.add(base);
      if (full) sw.handles.add(full);
      handleToSwarm.set(base, sw.id);
      if (full) handleToSwarm.set(full, sw.id);
    }
  }

  for (const [rawHandle, sess] of Object.entries(sessions || {})) {
    const h = String(rawHandle || '').toLowerCase();
    if (!h || handleToSwarm.has(h)) continue;
    let assigned = sess?.swarm ? slugifySwarmId(sess.swarm, '') : '';
    if (!assigned) {
      const extRoot = inferProjectRootFromPath(sess?.directory || sess?.artifact || '', normRoot);
      const canonExt = extRoot ? canon(extRoot) : null;
      if (extRoot && canonExt && canonExt !== canonRoot) {
        assigned = dirToSwarmId.get(canonExt) || slugifySwarmId(basename(extRoot), 'swarm');
        const sw = ensureSwarm(assigned, {
          directory: extRoot,
          roomFile: join(extRoot, 'PROJECT_ROOM.md'),
        });
        dirToSwarmId.set(canonExt, sw.id);
      }
    }
    if (assigned) {
      const sw = ensureSwarm(assigned);
      sw.handles.add(h);
      handleToSwarm.set(h, sw.id);
    }
  }

  // Pass 3: Communication graph propagation for untagged handles that ONLY send/receive
  // `request` dispatches with a single non-default swarm.
  const allKnownHandles = new Set([
    ...outerRoster.map(r => String(r.base_name || r.name || '').toLowerCase()).filter(Boolean),
    ...Object.keys(sessions || {}).map(k => k.toLowerCase()),
  ]);
  for (const h of allKnownHandles) {
    if (handleToSwarm.has(h)) continue;
    const touchedSwarms = new Set();
    for (const ev of events) {
      if (ev?.type !== 'message') continue;
      const d = ev.data || {};
      if (d.intent !== 'request') continue;
      const from = String(d.from || ev.instance || '').toLowerCase();
      const tos = (Array.isArray(d.delivered_to) ? d.delivered_to : []).map(x => String(x).toLowerCase());
      if (from === h) {
        for (const t of tos) {
          const ts = handleToSwarm.get(t);
          if (ts) touchedSwarms.add(ts);
        }
      } else if (tos.includes(h)) {
        const fs = handleToSwarm.get(from);
        if (fs) touchedSwarms.add(fs);
      }
    }
    const targetSwarm = touchedSwarms.size === 1 ? [...touchedSwarms][0] : defaultId;
    const sw = ensureSwarm(targetSwarm);
    sw.handles.add(h);
    handleToSwarm.set(h, sw.id);
  }

  // Remembered members whose rows are gone (terminated birds) still belong to their swarm, so its
  // journal (their messages and their `stopped` life events) stays with it.
  const outerHandles = new Set(outerRoster.map(r => String(r.base_name || r.name || '').toLowerCase()));
  for (const [id, info] of rememberedEntries) {
    const sid = slugifySwarmId(id, defaultId);
    if (!swarmMeta.has(sid)) continue;
    for (const raw of Array.isArray(info.handles) ? info.handles : []) {
      const h = String(raw || '').toLowerCase();
      if (!h || handleToSwarm.has(h) || outerHandles.has(h)) continue;
      handleToSwarm.set(h, sid);
      swarmMeta.get(sid).handles.add(h);
    }
  }

  // Map native child handles to their parent's swarm
  for (const c of childRoster) {
    const parent = String(c.parent_name || '').toLowerCase();
    const pSwarm = handleToSwarm.get(parent) || (c.tag ? slugifySwarmId(c.tag, defaultId) : defaultId);
    const cBase = String(c.base_name || c.name || '').toLowerCase();
    const cFull = String(c.name || '').toLowerCase();
    if (cBase) handleToSwarm.set(cBase, pSwarm);
    if (cFull) handleToSwarm.set(cFull, pSwarm);
  }

  // An ended swarm stays listed even after hcom cleans its roster rows away: its durable end
  // record (runtime/swarm-ends.json) carries its directory, label, goal and final board.
  const endedSwarmIds = new Set();
  if (runtimeDir) {
    for (const [rawId, rec] of Object.entries(loadSwarmEnds(runtimeDir).swarms || {})) {
      if (!rec || typeof rec !== 'object') continue;
      const endId = slugifySwarmId(rawId, defaultId);
      if (endId === defaultId) continue;
      endedSwarmIds.add(endId);
      if (swarmMeta.has(endId)) continue; // live sources (registry, roster) keep their own goal
      const recDir = typeof rec.directory === 'string' && rec.directory ? resolve(rec.directory) : null;
      ensureSwarm(endId, {
        directory: recDir && canon(recDir) !== canonRoot ? recDir : null,
        roomFile: recDir && canon(recDir) !== canonRoot ? join(recDir, 'PROJECT_ROOM.md') : null,
        explicitLabel: rec.label || null,
        explicitGoal: rec.goal || null,
      });
    }
  }

  // Build partitioned descriptors (skip empty non-default registry shells, while recording every
  // swarm's configured roomFile — including dormant shells and not-yet-created paths — so writers
  // share identical ownership rules even before creating a file on disk)
  const allRoomFilesBySwarm = new Map();
  for (const [id, sw] of swarmMeta.entries()) {
    allRoomFilesBySwarm.set(id, sw.roomFile || null);
  }
  const knownSwarmIds = new Set(swarmMeta.keys());
  const threadRouting = buildThreadRouting(swarmMeta, events, handleToSwarm, dirToSwarmId, defaultId);
  const descriptors = [];
  for (const [id, sw] of swarmMeta.entries()) {
    const swRoster = (roster || []).filter(r => {
      const parent = r.parent_name && r.parent_name !== (r.base_name || r.name) ? String(r.parent_name).toLowerCase() : null;
      const key = parent || String(r.base_name || r.name || '').toLowerCase();
      return (handleToSwarm.get(key) || defaultId) === id;
    });
    const swSessions = {};
    for (const [rawH, sess] of Object.entries(sessions || {})) {
      if ((handleToSwarm.get(rawH.toLowerCase()) || defaultId) === id) {
        swSessions[rawH] = sess;
      }
    }
    const outerCount = new Set([
      ...swRoster.filter(r => !r.parent_name || r.parent_name === (r.base_name || r.name)).map(r => (r.base_name || r.name).toLowerCase()),
      ...Object.keys(swSessions).map(k => k.toLowerCase()),
    ]).size;
    const hasOwnRoomFile = Boolean(sw.roomFile && existsSync(sw.roomFile));
    if (outerCount === 0 && id !== defaultId && !endedSwarmIds.has(id) && !hasOwnRoomFile) continue;

    // Partition events truthfully to this swarm via canonical shared router
    const swEvents = events.filter(ev => {
      if (!ev) return false;
      if (ev.type !== 'message') {
        const inst = String(ev.instance || '').toLowerCase();
        if (!inst) return id === defaultId;
        const mapped = handleToSwarm.get(inst);
        if (mapped) return mapped === id;
        const prefix = inst.includes('-') ? inst.split('-')[0] : '';
        if (prefix && knownSwarmIds.has(prefix)) return prefix === id;
        return id === defaultId;
      }
      return swarmsForMessageEvent(ev, handleToSwarm, knownSwarmIds, defaultId, threadRouting).includes(id);
    });

    const roomMd = hasOwnRoomFile ? readFileSync(sw.roomFile, 'utf-8') : '';
    const inferredGoal = inferGoalFromEventsAndSessions(sw.handles, swSessions, swEvents, sw.directory);
    const keyOfGoal = s =>
      String(s || '').trim().split(/\r?\n/)[0].trim().replace(/^[-*#>\s]+/, '').replace(/\s+/g, ' ').toLowerCase();
    const acceptBlankRoomGoal = Boolean(
      hasOwnRoomFile &&
        sw.explicitGoal &&
        (sw.legacyAcceptBlank === true ||
          (sw.blankRoomScope &&
            canon(sw.roomFile) === canon(sw.blankRoomScope.roomFile) &&
            keyOfGoal(sw.explicitGoal) === sw.blankRoomScope.goalKey)),
    );

    descriptors.push({
      id,
      directory: sw.directory || normRoot,
      roomFile: hasOwnRoomFile ? sw.roomFile : null,
      roomMd,
      explicitLabel: sw.explicitLabel,
      explicitGoal: sw.explicitGoal,
      createdAt: sw.createdAt || null,
      acceptBlankRoomGoal,
      explicitLead: sw.explicitLead,
      inferredGoal,
      roster: swRoster,
      sessions: swSessions,
      events: swEvents,
    });
  }

  // Order defaultSwarmId first, then by most recent event id desc
  const prefDefault = registry.defaultSwarmId && descriptors.some(d => d.id === registry.defaultSwarmId)
    ? registry.defaultSwarmId
    : defaultId;
  descriptors.sort((a, b) => {
    if (a.id === prefDefault) return -1;
    if (b.id === prefDefault) return 1;
    const lastA = a.events.length ? a.events[a.events.length - 1].id : 0;
    const lastB = b.events.length ? b.events[b.events.length - 1].id : 0;
    return lastB - lastA;
  });

  return {
    defaultSwarmId: descriptors[0]?.id || defaultId,
    handleToSwarm,
    threadRouting,
    knownSwarmIds,
    descriptors,
    allRoomFilesBySwarm,
  };
}
