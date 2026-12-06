import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const idPattern = /^[a-z0-9][a-z0-9-]{0,31}$/;
const idsFrom = values => Array.isArray(values) ? [...new Set(values.filter(id => typeof id === 'string' && idPattern.test(id)))] : [];

export function loadSwarmTabs(file) {
  let value;
  try { value = JSON.parse(readFileSync(file, 'utf8')); }
  catch (err) { if (err.code !== 'ENOENT') throw err; }
  return {
    hidden: idsFrom(value?.hidden),
    order: idsFrom(value?.order),
    revision: Number.isSafeInteger(value?.revision) && value.revision >= 0 ? value.revision : 0,
  };
}

export function updateSwarmTabs(file, { action, id, direction }, knownIds) {
  if (!['hide', 'show', 'move'].includes(action) || typeof id !== 'string' || !idPattern.test(id)) {
    throw new Error('Invalid swarm tab action');
  }
  const state = loadSwarmTabs(file);
  const hidden = new Set(state.hidden);
  const known = new Set(knownIds);
  if (!known.has(id) && !(action === 'show' && hidden.has(id))) throw new Error(`Unknown swarm id: ${id}`);

  let order = state.order;
  if (action === 'move') {
    if (!['earlier', 'later'].includes(direction) || hidden.has(id)) throw new Error('Supply an open tab and move direction');
    const complete = [...new Set([...state.order, ...knownIds])];
    const open = complete.filter(item => known.has(item) && !hidden.has(item));
    const next = open[open.indexOf(id) + (direction === 'earlier' ? -1 : 1)];
    if (!next) return state;
    order = complete.map(item => item === id ? next : item === next ? id : item);
  } else if (action === 'hide') {
    if (hidden.has(id)) return state;
    hidden.add(id);
  } else if (!hidden.delete(id)) {
    return state;
  }

  const next = { hidden: [...hidden], order, revision: state.revision + 1 };
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(next) + '\n', { mode: 0o600 });
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
  return next;
}
