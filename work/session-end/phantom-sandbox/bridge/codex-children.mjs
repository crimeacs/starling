// Reads native Codex subagent state truthfully from a Codex rollout JSONL file
// (`transcript_path` on `tool === 'codex'` rows in `hcom list --json`).
//
// Truthfulness, security & M1 efficiency rules:
// - Never fabricate `[]` when subagent visibility is absent, unreadable, malformed, or belongs
//   to a different `session_meta.id`: return `null` (unknown).
// - Only track spawn-verified subagents (`spawn_agent` tool calls, `SubAgentActivity` `started`,
//   or authoritative `<agent name="...">` entries in valid `world_state` XML).
// - Correlate `close_agent` calls with their `function_call_output` (or authoritative `world_state`
//   omission) so failed close calls never falsely mark a running child `disconnected`.
// - Never infer `done`: a completed subagent turn (`kind === 'completed'`) stays `listening`
//   (waiting for `followup_task`), started/interacted turns map to `active`, and closed children
//   map to `disconnected` (reviving to `listening` if later re-listed in valid `world_state`).
// - Uses incremental byte-offset tailing (`openSync`/`readSync` keyed by `(ino, dev)`), resetting
//   cleanly on truncation, inode rotation, or same-size rewrite (`mtimeMs` change at equal size),
//   and never discards an unparsed partial trailing line.

import { closeSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

const CACHE = new Map();
const DIR_INDEX_CACHE = new Map();
const CHILD_ROLLOUT_CACHE = new Map();
const MAX_CACHE_ENTRIES = 64;
const AGENT_TAG_RE = /<agent\b[^>]*\bname=["']([^"']+)["'][^>]*>/g;
const VALID_SUBAGENTS_XML_RE = /^(?:\s*<agent\b[^>]*\bname=["'][^"']+["'][^>]*>\s*(?:<\/agent>\s*)?)*$/;

function canonicalAgentPath(raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return null;
  return s.startsWith('/') ? s : `/root/${s}`;
}

function cleanChildName(agentPath, model) {
  const short = String(agentPath || '').replace(/^\/root\//, '') || 'subagent';
  return model ? `Codex Subagent /${short} (${model})` : `Codex Subagent /${short}`;
}

function isErrorOutput(outputVal) {
  if (typeof outputVal === 'string') {
    const trimmed = outputVal.trim();
    if (/^(error|failed)\b/i.test(trimmed)) return true;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && (parsed.error || parsed.ok === false || parsed.status === 'error')) return true;
    } catch {}
    return false;
  }
  if (Array.isArray(outputVal)) {
    return outputVal.some(item => typeof item?.text === 'string' && /^(error|failed)\b/i.test(item.text.trim()));
  }
  return false;
}

function ingestRecord(rec, state) {
  if (!rec || typeof rec !== 'object') return;
  const payload = rec.payload;
  if (!payload || typeof payload !== 'object') return;

  // Verify transcript session_meta id when present
  if (rec.type === 'session_meta') {
    const sid = typeof payload.session_id === 'string' && payload.session_id.trim()
      ? payload.session_id.trim()
      : typeof payload.id === 'string' && payload.id.trim()
        ? payload.id.trim()
        : null;
    if (sid) state.transcriptSessionId = sid;
    return;
  }

  // 1. Explicit collaboration spawn_agent / close_agent calls & outputs
  if (rec.type === 'response_item' && payload.type === 'function_call' && payload.namespace === 'collaboration') {
    const callId = typeof payload.call_id === 'string' ? payload.call_id : typeof payload.id === 'string' ? payload.id : '';
    if (payload.name === 'spawn_agent') {
      try {
        const args = JSON.parse(payload.arguments || '{}');
        const p = canonicalAgentPath(args.task_name || args.agent_path);
        if (p) {
          state.hasEvidence = true;
          state.spawnedPaths.add(p);
          if (!state.byPath.has(p)) {
            state.byPath.set(p, { path: p, model: '', state: 'launching' });
          }
        }
      } catch {}
      return;
    }
    if (payload.name === 'close_agent' && callId) {
      try {
        const args = JSON.parse(payload.arguments || '{}');
        const target = canonicalAgentPath(args.target);
        if (target) state.pendingCloses.set(callId, target);
      } catch {}
      return;
    }
  }

  if (rec.type === 'response_item' && payload.type === 'function_call_output') {
    const callId = typeof payload.call_id === 'string' ? payload.call_id : '';
    if (callId && state.pendingCloses.has(callId)) {
      const target = state.pendingCloses.get(callId);
      state.pendingCloses.delete(callId);
      if (!isErrorOutput(payload.output) && state.byPath.has(target)) {
        const prev = state.byPath.get(target);
        state.byPath.set(target, { ...prev, state: 'disconnected' });
      }
    }
    return;
  }

  // 2. SubAgentActivity events (chronological; only `started` can introduce a new spawned path)
  if (rec.type === 'event_msg' && payload.item?.type === 'SubAgentActivity') {
    const item = payload.item;
    const path = canonicalAgentPath(item.agent_path);
    if (!path) return;
    if (item.kind === 'started') {
      state.hasEvidence = true;
      state.spawnedPaths.add(path);
    } else if (!state.spawnedPaths.has(path)) {
      return; // ignore stray activity for unspawned paths
    }
    const prev = state.byPath.get(path) || { path, model: '', effort: '', threadId: '', turnsCompleted: 0, lastTs: '', state: 'unknown' };
    const model = typeof item.model === 'string' && item.model.trim() ? item.model.trim() : prev.model;
    const effort = typeof item.reasoning_effort === 'string' && item.reasoning_effort.trim() ? item.reasoning_effort.trim() : (prev.effort || '');
    const threadId = typeof item.agent_thread_id === 'string' && item.agent_thread_id.trim() ? item.agent_thread_id.trim() : (prev.threadId || '');
    const lastTs = typeof rec.timestamp === 'string' && rec.timestamp.trim() ? rec.timestamp.trim() : (prev.lastTs || '');
    let turnsCompleted = prev.turnsCompleted || 0;
    let nextState = prev.state;
    if (item.kind === 'started' || item.kind === 'interacted') nextState = 'active';
    else if (item.kind === 'completed') { nextState = 'listening'; turnsCompleted += 1; }
    else if (item.kind === 'error' || item.kind === 'failed') nextState = 'error';
    state.byPath.set(path, { ...prev, path, model, effort, threadId, turnsCompleted, lastTs, state: nextState });
    return;
  }

  // 3. Inline chronological world_state.state.environments.subagents reconciliation
  const subXml = payload?.state?.environments?.subagents;
  if (rec.type === 'world_state' && typeof subXml === 'string') {
    if (!VALID_SUBAGENTS_XML_RE.test(subXml)) {
      return; // malformed XML is not authoritative evidence; fail closed without mutating children
    }
    const livePaths = new Set();
    for (const m of subXml.matchAll(AGENT_TAG_RE)) {
      const p = canonicalAgentPath(m[1]);
      if (!p) continue;
      livePaths.add(p);
      state.spawnedPaths.add(p);
      const existing = state.byPath.get(p);
      if (!existing) {
        state.byPath.set(p, { path: p, model: '', state: 'listening' });
      } else if (existing.state === 'disconnected') {
        existing.state = 'listening';
      }
    }
    if (livePaths.size > 0) {
      state.hasEvidence = true;
    }
    if (state.hasEvidence) {
      for (const [p, entry] of state.byPath.entries()) {
        if (!livePaths.has(p)) {
          entry.state = 'disconnected';
        }
      }
    }
  }
}

function tryIngestLine(line, state) {
  if (
    !line ||
    (!line.includes('SubAgentActivity') &&
      !line.includes('subagents') &&
      !line.includes('spawn_agent') &&
      !line.includes('close_agent') &&
      !line.includes('function_call_output') &&
      !line.includes('session_meta'))
  ) {
    // Still verify JSON completeness when checking a trailing remainder
    return true;
  }
  try {
    const rec = JSON.parse(line);
    ingestRecord(rec, state);
    return true;
  } catch {
    return false;
  }
}

function cleanSnippet(raw, maxLen = 160) {
  const s = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return s.length > maxLen ? s.slice(0, maxLen - 1).trimEnd() + '…' : s;
}

function findChildRolloutPath(parentTranscriptPath, threadId) {
  if (!parentTranscriptPath || !threadId || !/^[0-9a-f-]{12,}$/i.test(threadId)) return null;
  const dir = dirname(parentTranscriptPath);
  try {
    const st = statSync(dir);
    let cached = DIR_INDEX_CACHE.get(dir);
    if (!cached || cached.mtimeMs !== st.mtimeMs) {
      const files = readdirSync(dir).filter(f => f.endsWith('.jsonl'));
      if (DIR_INDEX_CACHE.size > 32) DIR_INDEX_CACHE.delete(DIR_INDEX_CACHE.keys().next().value);
      cached = { mtimeMs: st.mtimeMs, files };
      DIR_INDEX_CACHE.set(dir, cached);
    }
    const match = cached.files.find(f => f.includes(threadId));
    return match ? join(dir, match) : null;
  } catch {
    return null;
  }
}

function readChildRolloutInfo(parentTranscriptPath, threadId) {
  const childPath = findChildRolloutPath(parentTranscriptPath, threadId);
  if (!childPath) return null;
  let st;
  try {
    st = statSync(childPath);
    if (!st.isFile() || st.size <= 0) return null;
  } catch {
    return null;
  }
  const hit = CHILD_ROLLOUT_CACHE.get(childPath);
  if (hit && hit.ino === st.ino && hit.dev === st.dev && hit.size === st.size && hit.mtimeMs === st.mtimeMs) {
    return hit.info;
  }
  let fd;
  try {
    fd = openSync(childPath, 'r');
    // Count newlines in 64KB chunks (or single read for typical <256KB files) + inspect tail 24KB
    const chunkSize = 65536;
    const buf = Buffer.allocUnsafe(Math.min(st.size, chunkSize));
    let pos = 0;
    let linesCount = 0;
    while (pos < st.size) {
      const n = readSync(fd, buf, 0, Math.min(chunkSize, st.size - pos), pos);
      if (n <= 0) break;
      for (let i = 0; i < n; i++) if (buf[i] === 10) linesCount++;
      pos += n;
    }
    const tailLen = Math.min(st.size, 24576);
    const tailBuf = Buffer.allocUnsafe(tailLen);
    const readTail = readSync(fd, tailBuf, 0, tailLen, st.size - tailLen);
    const tailLines = tailBuf.subarray(0, readTail).toString('utf-8').trim().split('\n');
    if (st.size > tailLen) tailLines.shift(); // drop potentially partial leading line

    let summary = '';
    let lastTs = new Date(st.mtimeMs).toISOString();
    for (let i = tailLines.length - 1; i >= 0; i--) {
      const ln = tailLines[i];
      if (!ln) continue;
      try {
        const rec = JSON.parse(ln);
        if (rec.timestamp && lastTs === new Date(st.mtimeMs).toISOString()) lastTs = rec.timestamp;
        const p = rec.payload;
        if (!summary && rec.type === 'event_msg' && p?.type === 'task_complete' && p.last_agent_message) {
          summary = cleanSnippet(p.last_agent_message);
        } else if (!summary && rec.type === 'response_item' && p?.type === 'message' && p.role === 'assistant' && Array.isArray(p.content)) {
          const txt = p.content.map(x => x?.text || '').join(' ');
          summary = cleanSnippet(txt);
        } else if (!summary && rec.type === 'response_item' && (p?.type === 'function_call' || p?.type === 'custom_tool_call') && p.name) {
          summary = cleanSnippet(`Running ${p.name}`);
        }
        if (summary) break;
      } catch {}
    }
    const info = { steps: linesCount, summary, lastActiveAt: lastTs };
    if (CHILD_ROLLOUT_CACHE.size >= 128) CHILD_ROLLOUT_CACHE.delete(CHILD_ROLLOUT_CACHE.keys().next().value);
    CHILD_ROLLOUT_CACHE.set(childPath, { ino: st.ino, dev: st.dev, size: st.size, mtimeMs: st.mtimeMs, info });
    return info;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch {}
    }
  }
}

function buildResult(state, expectedSessionId, transcriptPath = null) {
  if (expectedSessionId && state.transcriptSessionId && state.transcriptSessionId !== expectedSessionId) {
    return null;
  }
  if (!state.hasEvidence || state.byPath.size === 0) return null;
  return [...state.byPath.values()].map(entry => {
    const short = String(entry.path || '').replace(/^\/root\//, '') || 'subagent';
    const rollout = entry.threadId ? readChildRolloutInfo(transcriptPath, entry.threadId) : null;
    const out = {
      name: cleanChildName(entry.path, entry.model),
      state: entry.state,
      role: `/${short}`,
      kind: 'codex',
    };
    if (entry.model) out.model = entry.model;
    if (entry.effort) out.effort = entry.effort;
    if (typeof rollout?.steps === 'number' && rollout.steps > 0) out.steps = rollout.steps;
    if (entry.turnsCompleted > 0) out.turnsCompleted = entry.turnsCompleted;
    if (rollout?.summary) out.summary = rollout.summary;
    const ts = rollout?.lastActiveAt || entry.lastTs || '';
    if (ts) out.lastActiveAt = ts;
    return out;
  });
}

/**
 * @param {string | null | undefined} transcriptPath
 * @param {string | null | undefined} [expectedSessionId]
 * @returns {Array<{ name: string, state: string }> | null}
 */
export function readCodexNativeChildren(transcriptPath, expectedSessionId = null) {
  if (typeof transcriptPath !== 'string' || !transcriptPath.trim()) return null;
  let st;
  try {
    st = statSync(transcriptPath);
    if (!st.isFile()) return null;
  } catch {
    return null;
  }

  let entry = CACHE.get(transcriptPath);
  if (entry && entry.ino === st.ino && entry.dev === st.dev && entry.size === st.size && entry.mtimeMs === st.mtimeMs) {
    const res = buildResult(entry, expectedSessionId, transcriptPath);
    return res ? res.map(c => ({ ...c })) : null;
  }

  // Reset incremental cursor if file rotated, truncated, or rewritten in-place with same size
  if (
    !entry ||
    entry.ino !== st.ino ||
    entry.dev !== st.dev ||
    st.size < entry.offset ||
    (st.size === entry.size && st.mtimeMs !== entry.mtimeMs)
  ) {
    entry = {
      ino: st.ino,
      dev: st.dev,
      offset: 0,
      mtimeMs: 0,
      size: 0,
      remainder: '',
      transcriptSessionId: null,
      hasEvidence: false,
      spawnedPaths: new Set(),
      pendingCloses: new Map(),
      byPath: new Map(),
    };
  }

  const toRead = st.size - entry.offset;
  if (toRead > 0) {
    let fd;
    try {
      fd = openSync(transcriptPath, 'r');
      const buf = Buffer.allocUnsafe(toRead);
      const bytesRead = readSync(fd, buf, 0, toRead, entry.offset);
      entry.offset += bytesRead;
      const textChunk = entry.remainder + buf.subarray(0, bytesRead).toString('utf-8');
      const lines = textChunk.split('\n');
      entry.remainder = lines.pop() ?? '';
      for (const line of lines) {
        tryIngestLine(line, entry);
      }
      // Only consume a trailing newline-less line if it parses as complete valid JSON
      if (entry.remainder.trim().endsWith('}')) {
        let parsed = null;
        try { parsed = JSON.parse(entry.remainder); } catch { parsed = null; }
        if (parsed !== null) {
          ingestRecord(parsed, entry);
          entry.remainder = '';
        }
      }
    } catch {
      const fallback = buildResult(entry, expectedSessionId, transcriptPath);
      return fallback ? fallback.map(c => ({ ...c })) : null;
    } finally {
      if (fd !== undefined) {
        try { closeSync(fd); } catch {}
      }
    }
  }

  entry.mtimeMs = st.mtimeMs;
  entry.size = st.size;

  if (!CACHE.has(transcriptPath) && CACHE.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = CACHE.keys().next().value;
    if (oldestKey) CACHE.delete(oldestKey);
  }
  CACHE.set(transcriptPath, entry);
  const out = buildResult(entry, expectedSessionId, transcriptPath);
  return out ? out.map(c => ({ ...c })) : null;
}

export function _clearCodexChildrenCache() {
  CACHE.clear();
  DIR_INDEX_CACHE.clear();
  CHILD_ROLLOUT_CACHE.clear();
}
