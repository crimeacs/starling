import { createHash, randomUUID } from 'node:crypto';
import {
  cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync,
  readdirSync, rmdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { JournalAccumulator } from '../adapter/project-hcom.mjs';
import { ownerCheckout, partitionSwarmSessions } from './multi-swarm.mjs';

const LIVE = new Set(['active', 'listening', 'launching', 'blocked']);

function info(path) {
  try { return lstatSync(path); } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    return null;
  }
}

// Resolve aliases even when the destination (or a child path recorded in state) is absent.
function canonical(path) {
  try { return realpathSync(path); } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    return join(canonical(dirname(path)), basename(path));
  }
}

function within(parent, path) {
  const rel = relative(parent, path);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`));
}

function readJson(file, fallback = {}) {
  const stat = info(file);
  if (!stat) return { file, before: null, value: fallback };
  if (!stat.isFile()) throw new Error(`Expected a regular state file at ${file}`);
  const before = readFileSync(file, 'utf8');
  const value = JSON.parse(before);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Invalid state file: ${file}`);
  return { file, before, value, mode: stat.mode & 0o777 };
}

function readJournal(runtimeDir) {
  const acc = new JournalAccumulator({ maxEvents: 2000 });
  const file = join(runtimeDir, 'journal-stream.jsonl');
  if (info(file)) for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (line.trim()) acc.ingestLine(line);
  }
  return acc.events;
}

function rosterFrom(db) {
  if (!db) return [];
  return db.prepare('SELECT * FROM instances ORDER BY created_at DESC').all().map(row => ({
    ...row,
    base_name: row.name,
    name: row.tag ? `${row.tag}-${row.name}` : row.name,
  }));
}

function checkStopped(rows, bindings, agyAgents, forceStopped) {
  const live = rows.filter(row => LIVE.has(row.status) && !(row.tool === 'adhoc' && bindings[row.base_name]?.conversationId))
    .map(row => `${row.name} (${row.status})`);
  const unknown = [];
  for (const [handle, binding] of Object.entries(bindings)) {
    if (!binding?.conversationId) continue;
    const agent = agyAgents.find(a => a.sessionId === binding.conversationId);
    if (agent?.children?.some(child => LIVE.has(child.state))) live.push(`${handle} (live child)`);
    if (agent?.state === 'inactive' && /Antigravity session parked/.test(agent.stateDetail || '')) continue;
    // The bridge projects a listening placeholder when ConversationService is unavailable.
    // A real run includes either a RUN_STATE value or a measured background-step age.
    const observed = /RUN_STATE_(?!UNKNOWN)\w+|since last step/.test(agent?.stateDetail || '');
    if (observed && LIVE.has(agent.state)) live.push(`${handle} (${agent.state})`);
    else if (!observed || !['disconnected', 'inactive'].includes(agent.state) || /RUN_STATE_CANCELLING/.test(agent.stateDetail)) unknown.push(handle);
  }
  if (live.length) throw new Error(`Stop live birds before moving this room: ${live.join(', ')}`);
  if (unknown.length && !forceStopped) {
    throw new Error(`Cannot verify these Antigravity birds are stopped: ${unknown.join(', ')}. Verify they have stopped before using --force-stopped.`);
  }
}

function planMove({ rootDir, runtimeDir, id, to, roster, forceStopped, agyAgents }) {
  const root = canonical(resolve(rootDir));
  const runtime = canonical(resolve(runtimeDir));
  const destination = canonical(resolve(to));
  const registry = readJson(join(runtime, 'swarms.json'), { defaultSwarmId: 'starling', swarms: {} });
  const entries = registry.value.swarms ??= {};
  const entry = Object.hasOwn(entries, id) ? entries[id] : null;
  const sessions = readJson(join(runtime, 'antigravity-sessions.json'));
  const members = readJson(join(runtime, 'swarm-members.json'));
  const remembered = members.value.swarms || {};
  const ends = readJson(resolve(process.env.STARLING_SWARM_ENDS_FILE || join(runtime, 'swarm-ends.json')));
  const lead = readJson(join(runtime, 'swarm-lead.json'));
  const { descriptors, allRoomFilesBySwarm } = partitionSwarmSessions({
    rootDir, runtimeDir, roster: roster.filter(row => row.tool !== 'antigravity'),
    sessions: sessions.value, events: readJournal(runtime), defaultLead: lead.value, remembered,
  });
  const desc = descriptors.find(swarm => swarm.id === id);
  const priorDirectory = Object.hasOwn(remembered, id) ? remembered[id]?.directory : null;
  const roomPath = allRoomFilesBySwarm.get(id) || (priorDirectory && join(priorDirectory, 'PROJECT_ROOM.md'));
  if (!roomPath) throw new Error(`No room is configured for swarm '${id}'`);
  if (!info(roomPath)) throw new Error(`Room file is missing: ${roomPath}`);
  const sourcePath = resolve(entry?.directory || (!entry?.roomFile && desc?.directory) || dirname(roomPath));
  const source = canonical(sourcePath);
  const room = canonical(resolve(roomPath));
  const checkoutRoom = source === root;
  const sourceItem = checkoutRoom ? room : source;
  const targetRoom = join(destination, checkoutRoom ? basename(roomPath) : relative(source, room));
  const receipt = { swarm: id, from: source, to: destination, roomFile: targetRoom };
  if (source === destination) return { receipt: { ...receipt, changed: false } };

  if (!within(source, room) || !within(source, canonical(resolve(dirname(roomPath))))) {
    throw new Error(`The room file must belong to the room directory: ${roomPath}`);
  }
  if (!info(roomPath).isFile() || !statSync(source).isDirectory()) throw new Error(`Expected a regular room file: ${roomPath}`);
  if (within(source, destination) || within(destination, source) || within(runtime, destination)
    || (!checkoutRoom && (within(source, root) || within(source, runtime)))) {
    throw new Error('Choose a destination separate from the room and Starling runtime');
  }
  if (info(resolve(to)) || info(destination)) throw new Error(`Destination already exists: ${to}`);

  const movesPath = checkoutRoom ? path => path === room : path => within(source, path);
  for (const [other, file] of allRoomFilesBySwarm) {
    if (other !== id && file && movesPath(canonical(resolve(file)))) throw new Error(`Swarm '${other}' shares the source room`);
  }
  for (const [other, record] of Object.entries(entries)) {
    if (other !== id && record.directory && !checkoutRoom && movesPath(canonical(resolve(record.directory)))) {
      throw new Error(`Swarm '${other}' shares the source directory`);
    }
  }

  const repoint = (value, { directory = false } = {}) => {
    if (typeof value !== 'string' || !isAbsolute(value)) return value;
    const absolute = resolve(value);
    if (checkoutRoom && directory && canonical(absolute) === source) return destination;
    // Preserve the location of an in-room symlink when the room directory moves.
    const path = within(sourcePath, absolute) ? join(source, relative(sourcePath, absolute)) : canonical(absolute);
    if (checkoutRoom) return canonical(path) === room ? targetRoom : value;
    return movesPath(path) ? join(destination, relative(source, path)) : value;
  };
  const repointRecord = record => {
    if (!record) return;
    for (const field of ['directory', 'roomFile', 'artifact', 'transcript_path']) {
      if (Object.hasOwn(record, field)) record[field] = repoint(record[field], { directory: field === 'directory' });
    }
  };

  const ownedNames = new Set(desc?.roster.map(row => row.base_name));
  const bound = Object.fromEntries(Object.entries(sessions.value).filter(([handle, binding]) =>
    binding && (binding.swarm === id || (!binding.swarm && Object.hasOwn(desc?.sessions || {}, handle)))));
  const ownedRows = roster.filter(row => ownedNames.has(row.base_name) || row.tag === id || Object.hasOwn(bound, row.base_name)
    || (!checkoutRoom && !row.tag && row.directory && movesPath(canonical(resolve(ownerCheckout(row.directory))))));
  checkStopped(ownedRows, bound, agyAgents, forceStopped);
  const updates = ownedRows.flatMap(row => {
    const next = { ...row };
    repointRecord(next);
    return next.directory !== row.directory || next.transcript_path !== row.transcript_path ? [next] : [];
  });

  const next = entries[id] = {
    ...entry, id, directory: destination, roomFile: targetRoom,
    ...(!entry && remembered[id]?.handles ? { handles: remembered[id].handles } : {}),
  };
  repointRecord(next.blankRoomScope);
  if (id === 'starling') repointRecord(lead.value);
  for (const binding of Object.values(bound)) repointRecord(binding);
  repointRecord(members.value.swarms?.[id]);
  repointRecord(ends.value.swarms?.[id]);
  for (const record of ends.value.history || []) if (record.swarm === id) repointRecord(record);
  // Goal epochs are keyed by swarm ID and contain no paths. The registry's blankRoomScope above
  // binds the goal to a path, so it moves with the room without starting a new epoch.

  const sameValue = state => state.before === null
    ? Object.keys(state.value).length === 0
    : JSON.stringify(JSON.parse(state.before)) === JSON.stringify(state.value);
  const states = [sessions, members, ends, lead, registry].filter(state => !sameValue(state));
  return {
    sourceItem, checkoutRoom, states, updates,
    receipt: { ...receipt, changed: true, checkoutRoom, stateFiles: states.map(state => state.file), rosterRows: updates.map(row => row.name) },
  };
}

function treeStamp(path) {
  const hash = createHash('sha256');
  function visit(file) {
    const st = lstatSync(file, { bigint: true });
    hash.update(JSON.stringify([file, st.ino, st.size, st.mtimeNs, st.ctimeNs].map(String)));
    if (st.isDirectory()) for (const name of readdirSync(file).sort()) visit(join(file, name));
  }
  visit(path);
  return hash.digest('hex');
}

// A same-volume rename carries the actual room, including writes to open files. For a
// cross-volume move, rename the source out of reach before copying it and check that open
// writers did not change the held source while the move was in progress.
function applyMove(plan, db, checkpoint, renameRoom) {
  const { sourceItem, checkoutRoom, states, updates, receipt } = plan;
  const clean = [];
  const undo = [];
  const warnings = [];
  const concurrentCopies = [];
  const token = randomUUID();
  const parent = dirname(receipt.to);
  const missingParents = [];
  for (let dir = parent; !info(dir); dir = dirname(dir)) missingParents.push(dir);
  const temporary = path => {
    clean.push(() => rmSync(path, { recursive: true, force: true }));
    return path;
  };
  const restoreRoom = (from, original) => {
    if (info(original)) {
      const concurrent = join(dirname(original), `.starling-room-concurrent-${token}`);
      renameSync(original, concurrent);
      concurrentCopies.push(concurrent);
    }
    renameSync(from, original);
  };
  let committed = false;
  try {
    mkdirSync(parent, { recursive: true });
    for (const state of states) {
      state.pending = temporary(`${state.file}.${token}.new`);
      state.backup = temporary(`${state.file}.${token}.old`);
      const options = { mode: state.mode ?? 0o600, flag: 'wx' };
      writeFileSync(state.pending, JSON.stringify(state.value, null, 2) + '\n', options);
      if (state.before !== null) writeFileSync(state.backup, state.before, options);
    }
    if (updates.length) {
      const update = db.prepare('UPDATE instances SET directory = ?, transcript_path = ? WHERE name = ?');
      for (const row of updates) update.run(row.directory, row.transcript_path, row.base_name);
    }

    // Claim the destination with exclusive mkdir. A pre-existing empty directory must survive
    // too: bare rename would replace one created by another process after a stat check.
    checkpoint('before-destination-reservation');
    try { mkdirSync(receipt.to, { mode: 0o700 }); } catch (err) {
      if (err.code === 'EEXIST') throw new Error(`Destination already exists: ${receipt.to}`);
      throw err;
    }
    const reservation = info(receipt.to);
    const stillReserved = () => {
      const current = info(receipt.to);
      return current?.dev === reservation.dev && current?.ino === reservation.ino;
    };
    undo.push(() => {
      if (stillReserved()) rmdirSync(receipt.to);
    });
    const target = checkoutRoom ? receipt.roomFile : receipt.to;
    const checkReservation = () => {
      if (!stillReserved() || readdirSync(receipt.to).length) throw new Error(`Destination changed during room move: ${receipt.to}`);
    };
    let held = null;
    let copiedStamp = null;
    checkReservation();
    try {
      renameRoom(sourceItem, target);
      undo.push(() => restoreRoom(target, sourceItem));
    } catch (err) {
      if (err.code !== 'EXDEV') throw err;
      held = join(dirname(sourceItem), `.starling-room-held-${token}`);
      renameSync(sourceItem, held);
      temporary(held);
      undo.push(() => restoreRoom(held, sourceItem));
      copiedStamp = treeStamp(held);
      const staging = temporary(mkdtempSync(join(parent, '.starling-room-')));
      const stagedRoom = join(staging, 'room');
      cpSync(held, stagedRoom, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
      checkReservation();
      renameSync(stagedRoom, target);
      let publishedStamp;
      undo.push(() => {
        if (!info(target)) return;
        let unchanged = false;
        try { unchanged = treeStamp(target) === publishedStamp; } catch (err) {
          if (err.code !== 'ENOENT') throw err;
        }
        if (unchanged) renameSync(target, stagedRoom);
        else {
          const concurrent = join(parent, `.starling-room-concurrent-${token}-destination`);
          renameSync(target, concurrent);
          concurrentCopies.push(concurrent);
        }
      });
      publishedStamp = treeStamp(target);
    }
    checkpoint('destination-published');

    for (const state of states) {
      const current = info(state.file) ? readFileSync(state.file, 'utf8') : null;
      if (current !== state.before) throw new Error(`State changed during room move: ${state.file}. Retry the move.`);
      renameSync(state.pending, state.file);
      undo.push(() => state.before === null ? rmSync(state.file) : renameSync(state.backup, state.file));
    }

    checkpoint('before-commit');
    if (info(sourceItem)) throw new Error(`The old room path was recreated during the move: ${sourceItem}`);
    if (held && treeStamp(held) !== copiedStamp) throw new Error(`The source room changed during the cross-volume move: ${sourceItem}`);
    db?.exec('COMMIT');
    committed = true;
  } catch (err) {
    const rollbackErrors = [];
    for (const revert of undo.reverse()) {
      try { revert(); } catch (failure) { rollbackErrors.push(failure); }
    }
    if (rollbackErrors.length) {
      clean.length = 0; // Keep all recovery copies if the filesystem itself prevents rollback.
      throw new AggregateError([err, ...rollbackErrors], `Move failed and rollback needs manual recovery: ${err.message}; ${rollbackErrors.map(e => e.message).join('; ')}`);
    }
    if (concurrentCopies.length) throw new Error(`${err.message}. Concurrent writes preserved at ${concurrentCopies.join(', ')}`, { cause: err });
    throw err;
  } finally {
    for (const remove of clean.reverse()) {
      try { remove(); } catch (err) { warnings.push(err.message); }
    }
    if (!committed) for (const dir of missingParents) {
      try { rmdirSync(dir); } catch {} // A concurrent creator may now be using this parent.
    }
  }
  return warnings.length ? { ...receipt, warnings } : receipt;
}

export function moveSwarmRoom({ rootDir, runtimeDir, id, to, dryRun = false, forceStopped = false,
  agyAgents = [], checkpoint = () => {}, renameRoom = renameSync }) {
  const lock = join(runtimeDir, 'swarm-move.lock');
  if (!dryRun) {
    try { mkdirSync(lock); } catch (err) {
      if (err.code === 'EEXIST') throw new Error('Another swarm move is in progress');
      throw err;
    }
  }
  let db;
  try {
    const dbPath = join(runtimeDir, 'hcom-state', 'hcom.db');
    if (info(dbPath)) {
      const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
      db = new DatabaseSync(dbPath, { readOnly: dryRun });
      if (!dryRun) db.exec('PRAGMA busy_timeout = 5000; BEGIN IMMEDIATE');
    }
    const plan = planMove({ rootDir, runtimeDir, id, to, roster: rosterFrom(db), forceStopped, agyAgents });
    if (dryRun || !plan.receipt.changed) return { ...plan.receipt, dryRun };
    return applyMove(plan, db, checkpoint, renameRoom);
  } finally {
    try { db?.close(); } finally { if (!dryRun) rmdirSync(lock); }
  }
}
