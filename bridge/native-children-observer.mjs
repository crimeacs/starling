/**
 * Read-only observer for genuine Claude Code subagent metadata and Antigravity planner step activity:
 * 1. Claude Code (`~/.claude/projects/<slug>/<sessionId>/subagents/agent-*.meta.json` + live hcom child rows)
 * 2. Antigravity (`~/.gemini/antigravity/brain/<convId>/.system_generated/logs/transcript.jsonl` live step activity)
 *
 * Strictly read-only. Never fabricates `[]` when no subagent evidence exists: returns `null`.
 */
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const fileMemo = new Map();
const parsedMemo = new Map();

function cleanSnippet(raw, maxLen = 160) {
  const s = String(raw || '').replace(/^"|"$/g, '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return s.length > maxLen ? s.slice(0, maxLen - 1).trimEnd() + '…' : s;
}

function unquoteArg(val) {
  if (typeof val !== 'string') return '';
  const t = val.trim();
  if (t.startsWith('"') && t.endsWith('"')) {
    try { return JSON.parse(t); } catch {}
  }
  return t.replace(/^['"`]|['"`]$/g, '').trim();
}

function readBoundedCached(path, maxBytes = 4 * 1024 * 1024) {
  try {
    const st = statSync(path);
    const key = `${st.ino}:${st.dev}:${st.mtimeMs}:${st.size}`;
    const hit = fileMemo.get(path);
    if (hit && hit.key === key) return hit.text;
    if (st.size > maxBytes) return null;
    const text = readFileSync(path, 'utf-8');
    if (fileMemo.size > 128) fileMemo.delete(fileMemo.keys().next().value);
    fileMemo.set(path, { key, text });
    return text;
  } catch {
    return null;
  }
}

function readJsonlTailStats(path, tailBytes = 24576) {
  let st;
  try {
    st = statSync(path);
    if (!st.isFile() || st.size <= 0) return null;
  } catch {
    return null;
  }
  const key = `tail:${st.ino}:${st.dev}:${st.mtimeMs}:${st.size}`;
  const hit = parsedMemo.get(path);
  if (hit && hit.key === key) return hit.val;

  let fd;
  try {
    fd = openSync(path, 'r');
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
    const readLen = Math.min(st.size, tailBytes);
    const tailBuf = Buffer.allocUnsafe(readLen);
    const got = readSync(fd, tailBuf, 0, readLen, st.size - readLen);
    const tailLines = tailBuf.subarray(0, got).toString('utf-8').trim().split('\n');
    if (st.size > readLen) tailLines.shift();
    const val = { linesCount, tailLines, mtimeMs: st.mtimeMs };
    if (parsedMemo.size > 192) parsedMemo.delete(parsedMemo.keys().next().value);
    parsedMemo.set(path, { key, val });
    return val;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch {}
    }
  }
}

function summarizeClaudeSubagentJsonl(jsonlPath) {
  const tail = readJsonlTailStats(jsonlPath, 24576);
  if (!tail) return null;
  let summary = '';
  let lastTs = new Date(tail.mtimeMs).toISOString();
  for (let i = tail.tailLines.length - 1; i >= 0; i--) {
    try {
      const rec = JSON.parse(tail.tailLines[i]);
      if (rec.timestamp && lastTs === new Date(tail.mtimeMs).toISOString()) lastTs = rec.timestamp;
      const content = rec?.message?.content;
      if (!summary && rec?.message?.role === 'assistant') {
        if (typeof content === 'string') summary = cleanSnippet(content);
        else if (Array.isArray(content)) {
          const txt = content.filter(b => b?.type === 'text' && b.text).map(b => b.text).join(' ');
          if (txt) summary = cleanSnippet(txt);
          else {
            const tu = content.find(b => b?.type === 'tool_use' && b.name);
            if (tu) {
              const handback = tu.name === 'SubagentHandback'
                ? (tu.input?.message || tu.input?.result || tu.input?.summary || '')
                : '';
              summary = cleanSnippet(handback || `Tool: ${tu.name}`);
            }
          }
        }
      }
      if (summary) break;
    } catch {}
  }
  return { steps: tail.linesCount, summary, lastActiveAt: lastTs };
}

/**
 * Discover Claude Code native subagents from hcom active child rows + `.meta.json` records.
 * Truthfulness: returns `null` (unknown) when neither hcom child rows nor `.meta.json` subagent
 * records exist; marks exited `.meta.json` subagents that are no longer live in hcom as `disconnected`.
 */
export function observeClaudeNativeChildren(rawRosterRow, liveHcomChildren) {
  const byId = new Map();
  if (Array.isArray(liveHcomChildren)) {
    for (const c of liveHcomChildren) {
      byId.set(c.name, {
        id: c.name,
        _hcomChildName: c._hcomChildName || c.name,
        name: c.name.replace(/^.*_general_purpose_/, 'Claude Subagent #'),
        state: c.state || 'unknown',
        spawnedAt: null,
      });
    }
  }
  const transcriptPath = rawRosterRow?.transcript_path;
  if (!transcriptPath || !existsSync(transcriptPath)) {
    return byId.size ? [...byId.values()] : null;
  }
  const sessionDir = transcriptPath.replace(/\.jsonl$/, '');
  const subDir = join(sessionDir, 'subagents');
  if (!existsSync(subDir)) {
    return byId.size ? [...byId.values()] : null;
  }
  try {
    for (const fname of readdirSync(subDir).sort()) {
      if (!fname.endsWith('.meta.json')) continue;
      const metaPath = join(subDir, fname);
      const raw = readBoundedCached(metaPath, 65536);
      if (!raw) continue;
      const meta = JSON.parse(raw);
      const st = statSync(metaPath);
      const baseStem = fname.replace(/\.meta\.json$/, '');
      const shortId = baseStem.replace(/^agent-/, '').slice(0, 8);
      const label = meta.description || meta.agentType || `Claude Subagent ${shortId}`;
      const jsonlInfo = summarizeClaudeSubagentJsonl(join(subDir, `${baseStem}.jsonl`));
      const model = meta.pickedEffortModel || meta.model || '';
      const kind = meta.agentType || 'subagent';
      const liveKey = [...byId.keys()].find(k => k.includes(shortId));
      if (liveKey) {
        const cur = byId.get(liveKey);
        byId.set(liveKey, {
          ...cur,
          name: label,
          role: label,
          kind,
          ...(model ? { model } : {}),
          ...(jsonlInfo?.steps ? { steps: jsonlInfo.steps } : {}),
          ...(jsonlInfo?.summary ? { summary: jsonlInfo.summary } : {}),
          lastActiveAt: jsonlInfo?.lastActiveAt || new Date(st.mtimeMs).toISOString(),
        });
      } else {
        byId.set(shortId, {
          id: shortId,
          name: `${label}`,
          role: label,
          kind,
          ...(model ? { model } : {}),
          ...(jsonlInfo?.steps ? { steps: jsonlInfo.steps } : {}),
          ...(jsonlInfo?.summary ? { summary: jsonlInfo.summary } : {}),
          // If no longer present in live hcom child rows, its SubagentStop fired -> disconnected (unless actively starting)
          state: meta.finished === false ? 'launching' : 'disconnected',
          spawnedAt: new Date(st.birthtimeMs || st.mtimeMs).toISOString(),
          lastActiveAt: jsonlInfo?.lastActiveAt || new Date(st.mtimeMs).toISOString(),
        });
      }
    }
  } catch {
    // ignore transient read errors
  }
  return byId.size ? [...byId.values()] : null;
}

const AGY_CONV_ID_RE = /^[a-z0-9][a-z0-9_-]{2,}$/i;

function resolveAntigravityTranscriptPath(convId, brainDir) {
  if (!convId || !AGY_CONV_ID_RE.test(convId)) return null;
  const baseBrainDir = brainDir || join(homedir(), '.gemini', 'antigravity', 'brain');
  return join(baseBrainDir, convId, '.system_generated', 'logs', 'transcript.jsonl');
}

const agyParentSpecMemo = new Map();
/**
 * Read spawned Antigravity subagent specs and kill states from a parent conversation's transcript.jsonl.
 * Memoized by file stat `(ino, dev, mtimeMs, size)`.
 */
export function readAntigravitySubagentSpecs(parentConvId, { brainDir } = {}) {
  const p = resolveAntigravityTranscriptPath(parentConvId, brainDir);
  if (!p) return new Map();
  let st;
  try {
    st = statSync(p);
    if (!st.isFile()) return new Map();
  } catch {
    return new Map();
  }
  const key = `${st.ino}:${st.dev}:${st.mtimeMs}:${st.size}`;
  const hit = agyParentSpecMemo.get(p);
  if (hit && hit.key === key) return hit.specs;

  const text = readBoundedCached(p, 16 * 1024 * 1024);
  const specs = new Map();
  const killedIds = new Set();
  if (text) {
    const lines = text.trim().split('\n');
    const pendingQueue = [];
    for (const line of lines) {
      if (
        !line.includes('invoke_subagent') &&
        !line.includes('Created the following subagent:') &&
        !line.includes('manage_subagents')
      ) continue;
      try {
        const rec = JSON.parse(line);
        if (rec?.type === 'PLANNER_RESPONSE' && Array.isArray(rec.tool_calls)) {
          for (const tc of rec.tool_calls) {
            if (tc?.name === 'invoke_subagent') {
              const args = tc.args || {};
              pendingQueue.push({
                role: unquoteArg(args.Role || args.role || ''),
                kind: unquoteArg(args.TypeName || args.typeName || ''),
                model: unquoteArg(args.Model || args.model || ''),
                prompt: cleanSnippet(unquoteArg(args.Prompt || args.prompt || ''), 140),
                killed: false,
              });
            } else if (tc?.name === 'manage_subagents') {
              const args = tc.args || {};
              const action = unquoteArg(args.Action || args.action || '').toLowerCase();
              if (action === 'kill_all') {
                for (const spec of specs.values()) spec.killed = true;
              } else if (action === 'kill') {
                let ids = args.ConversationIds ?? args.conversationIds ?? [];
                if (typeof ids === 'string') {
                  try { ids = JSON.parse(ids); } catch { ids = []; }
                }
                if (Array.isArray(ids)) {
                  for (const rawId of ids) {
                    const cid = unquoteArg(String(rawId || ''));
                    if (!cid) continue;
                    killedIds.add(cid);
                    if (specs.has(cid)) specs.get(cid).killed = true;
                  }
                }
              }
            }
          }
        } else if (
          rec?.type === 'GENERIC' &&
          typeof rec.content === 'string' &&
          rec.content.includes('Created the following subagent:') &&
          !/\nCommand exited with code \d+/m.test(rec.content)
        ) {
          for (const m of rec.content.matchAll(/Created the following subagent:\s*\{[\s\S]*?"conversationId"\s*:\s*"([0-9a-f-]{8,})"/gi)) {
            const cid = m[1];
            const spec = pendingQueue.shift() || { role: '', kind: '', model: '', prompt: '', killed: false };
            if (killedIds.has(cid)) spec.killed = true;
            if (!specs.has(cid)) specs.set(cid, spec);
          }
        }
      } catch {}
    }
  }
  if (agyParentSpecMemo.size > 64) agyParentSpecMemo.delete(agyParentSpecMemo.keys().next().value);
  agyParentSpecMemo.set(p, { key, specs });
  return specs;
}

export function summarizeAntigravityChildTranscript(childConvId, { brainDir } = {}) {
  const p = resolveAntigravityTranscriptPath(childConvId, brainDir);
  if (!p) return null;
  const tail = readJsonlTailStats(p, 32768);
  if (!tail) return null;
  let model = '';
  let summary = '';
  let lastStep = null;
  let lastActiveAt = new Date(tail.mtimeMs).toISOString();
  for (let i = tail.tailLines.length - 1; i >= 0; i--) {
    try {
      const rec = JSON.parse(tail.tailLines[i]);
      if (rec.created_at && lastActiveAt === new Date(tail.mtimeMs).toISOString()) lastActiveAt = rec.created_at;
      if (lastStep === null) {
        lastStep = rec?.type === 'PLANNER_RESPONSE'
          ? (Array.isArray(rec.tool_calls) && rec.tool_calls.length ? 'tool' : rec.content ? 'answer' : 'other')
          : rec?.type === 'ERROR_MESSAGE' ? 'error'
          : rec?.type === 'USER_INPUT' || rec?.type === 'SYSTEM_MESSAGE' ? 'input'
          : rec?.type === 'GENERIC' ? 'tool' : 'other';
      }
      if (!model && typeof rec.model === 'string' && rec.model) model = rec.model;
      if (!summary && rec.type === 'PLANNER_RESPONSE') {
        if (typeof rec.content === 'string' && rec.content.trim()) {
          summary = cleanSnippet(rec.content.replace(/^#+\s*/gm, ''));
        } else if (Array.isArray(rec.tool_calls) && rec.tool_calls.length) {
          const tc = rec.tool_calls[rec.tool_calls.length - 1];
          const a = tc?.args || {};
          const act = unquoteArg(a.toolSummary || a.focus || '') || tc?.name || '';
          if (act) summary = cleanSnippet(`Tool: ${act}`);
        }
      }
      if (model && summary && lastStep !== null) break;
    } catch {}
  }
  return { steps: tail.linesCount, model, summary, lastActiveAt, lastStep, mtimeMs: tail.mtimeMs };
}

/**
 * Enrich genuine Antigravity child conversations (`ConversationService`) with their spawned Role,
 * subagent TypeName (`browser` / `research` / `self`), step count, model, latest output summary, and age.
 */
export function observeAntigravityNativeChildren(parentConvId, childConvs, mapRunStateFn, { brainDir } = {}) {
  if (!Array.isArray(childConvs)) return null;
  const specs = readAntigravitySubagentSpecs(parentConvId, { brainDir });
  return childConvs.map(c => {
    const cid = String(c?.id || '');
    const spec = specs.get(cid) || {};
    const tr = summarizeAntigravityChildTranscript(cid, { brainDir });
    const role = spec.role || c?.annotations?.title || c?.state?.summary || '';
    const kind = spec.kind || '';
    const shortId = cid.slice(0, 8);
    const displayBase = role || 'Antigravity Subagent';
    const kindTag = kind ? `${kind} · ${shortId}` : shortId;
    let state;
    if (spec.killed) {
      state = 'disconnected';
    } else if (c?._fromTranscript) {
      const isWorkingStep = tr?.lastStep === 'tool' || tr?.lastStep === 'active';
      const recent = Number.isFinite(tr?.mtimeMs) && (Date.now() - tr.mtimeMs) < 180000;
      state = isWorkingStep && recent ? 'active' : 'listening';
    } else {
      state = typeof mapRunStateFn === 'function' ? mapRunStateFn(c?.state?.runState) : 'listening';
    }
    const out = {
      id: cid,
      name: `${displayBase} (${kindTag})`,
      state,
    };
    if (role) out.role = role;
    if (kind) out.kind = kind;
    const model = tr?.model || (spec.model && spec.model !== 'inherit' ? spec.model : '');
    if (model) out.model = model;
    if (typeof tr?.steps === 'number' && tr.steps > 0) out.steps = tr.steps;
    const summary = tr?.summary || spec.prompt || '';
    if (summary) out.summary = summary;
    if (tr?.lastActiveAt) out.lastActiveAt = tr.lastActiveAt;
    return out;
  });
}

// Starling's own notice to a lead, as bridge/lead-notice.mjs heads it when it is written into the lead's
// conversation. It is not a step of the lead's and not the rider's input.
const STARLING_LEAD_NOTICE = /\[Starling #\d+ thread:[^\]\n]*\] to the lead:/;

/**
 * Read latest planner activity from an Antigravity conversation transcript.jsonl.
 * `lastStep` / `lastStepAt` say how the conversation's last turn ended and when. A notice Starling itself
 * wrote into the conversation after that is passed over: a lead that had finished and does not answer the
 * notice has still finished, and the notice is no sign of work. However many notices follow one another.
 */
export function readAntigravityTranscriptActivity(convId, { brainDir } = {}) {
  const p = resolveAntigravityTranscriptPath(convId, brainDir);
  if (!p) return { activity: '', subagentCalls: 0, lastStepMs: null, lastStep: null, lastStepAt: null };
  let lastStepMs = null;
  try { lastStepMs = statSync(p).mtimeMs; } catch {}
  const text = readBoundedCached(p, 8 * 1024 * 1024);
  if (!text) return { activity: '', subagentCalls: 0, lastStepMs, lastStep: null, lastStepAt: null };
  const lines = text.trim().split('\n');
  let activity = '';
  let subagentCalls = 0;
  // R10: how the conversation's last turn ended. Only an answer (text, no tool call) is a finished turn;
  // a tool call or its result is a turn cut short, and a message after the last answer was not read yet.
  let lastStep = null;
  let lastStepAt = null;
  const timeOf = step => typeof step?.created_at === 'string' && Number.isFinite(Date.parse(step.created_at)) ? step.created_at : null;
  try {
    for (let i = lines.length - 1; i >= 0; i--) {
      const step = JSON.parse(lines[i]);
      if (step?.type === 'SYSTEM_MESSAGE' && typeof step.content === 'string' && STARLING_LEAD_NOTICE.test(step.content)) continue;
      lastStep = step?.type === 'PLANNER_RESPONSE'
        ? (Array.isArray(step.tool_calls) && step.tool_calls.length ? 'tool' : step.content ? 'answer' : 'other')
        : step?.type === 'ERROR_MESSAGE' ? 'error'
        : step?.type === 'USER_INPUT' || step?.type === 'SYSTEM_MESSAGE' ? 'input'
        : step?.type === 'GENERIC' ? 'tool' : 'other';
      lastStepAt = timeOf(step);
      break;
    }
  } catch {}
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 40); i--) {
    try {
      const step = JSON.parse(lines[i]);
      if (step?.type === 'PLANNER_RESPONSE' && Array.isArray(step.tool_calls)) {
        for (const tc of step.tool_calls) {
          if (tc?.name === 'invoke_subagent') subagentCalls++;
        }
        if (!activity && step.tool_calls.length) {
          const lastTc = step.tool_calls[step.tool_calls.length - 1];
          const args = lastTc.args || {};
          activity = args.toolSummary || args.focus || args.Role || lastTc.name || '';
          if (typeof activity === 'string') activity = activity.replace(/^"|"$/g, '');
        }
      }
    } catch {}
  }
  return { activity, subagentCalls, lastStepMs, lastStep, lastStepAt };
}
