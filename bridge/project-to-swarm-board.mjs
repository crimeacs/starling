#!/usr/bin/env node
/**
 * Projects unbound hcom roster + event journal + PROJECT_ROOM.md + Codex/Antigravity
 * native child metadata into an isolated appData directory compatible with the
 * installed Antigravity `swarm_board` sidecar (`main.mjs`), WITHOUT touching
 * `~/.gemini/antigravity/brain/` or modifying builtin assets.
 */
import { execFileSync } from 'node:child_process';
import { hcomEnvSync } from './hcom-fast.mjs';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JournalAccumulator, projectHcomState } from '../adapter/project-hcom.mjs';
import { normalizeModel } from '../ui/swarm-ui.mjs';
import { readCodexNativeChildren } from './codex-children.mjs';
import { homeRoomFile } from './multi-swarm.mjs';
import { createFilePublisher } from './resilient-io.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HCOM_ENV = join(ROOT, 'runtime', 'hcom-env.sh');
const JOURNAL_FILE = join(ROOT, 'runtime', 'journal-stream.jsonl');
const AGY_SESSIONS_FILE = join(ROOT, 'runtime', 'antigravity-sessions.json');
const SWARM_CONV_ID = '00000000-0000-4000-8000-000073746172';
const APPDATA_ROOT = join(ROOT, 'runtime', 'projected-swarm-appdata');
const SWARM_DIR = join(APPDATA_ROOT, 'brain', SWARM_CONV_ID, '.system_generated', 'swarm');
const projectionPublisher = createFilePublisher('board projection');

let roomBriefMod = null;
async function loadRoomBriefMod() {
  if (roomBriefMod) return roomBriefMod;
  try {
    roomBriefMod = await import('../adapter/room-brief.mjs');
  } catch {
    roomBriefMod = null;
  }
  return roomBriefMod;
}

function readLiveRoster(rosterFile) {
  let rows;
  if (rosterFile && existsSync(rosterFile)) {
    rows = JSON.parse(readFileSync(rosterFile, 'utf-8'));
  } else {
    const out = hcomEnvSync(['hcom', 'list', '--json'], { encoding: 'utf-8', timeout: 8000 });
    rows = JSON.parse(out);
  }
  return rows.filter(r => r.tool !== 'antigravity');
}

function readJournalEvents(preloadedAcc = null) {
  if (preloadedAcc) return preloadedAcc;
  const acc = new JournalAccumulator({ maxEvents: 2000 });
  if (existsSync(JOURNAL_FILE)) {
    for (const line of readFileSync(JOURNAL_FILE, 'utf-8').split('\n')) {
      if (line.trim()) acc.ingestLine(line);
    }
  }
  return acc;
}

function fmtLocalBoardTime(iso) {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return '2026-12-03 19:00:00';
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function convUuidFor(index) {
  return `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`;
}

export async function writeSwarmBoardProjection({
  rosterFile = null,
  roster: providedRoster = null,
  accumulator = null,
  prebuiltModel = null,
  cursor: prebuiltCursor = null,
  events: prebuiltEvents = null,
} = {}) {
  if (!projectionPublisher.ready()) return { skipped: 'ENOSPC' };

  const observedAt = new Date().toISOString();
  let model;
  let cursorVal;
  let eventsList;

  if (prebuiltModel && Number.isInteger(prebuiltCursor) && Array.isArray(prebuiltEvents)) {
    model = prebuiltModel;
    cursorVal = prebuiltCursor;
    eventsList = prebuiltEvents;
  } else {
    const roster = providedRoster || readLiveRoster(rosterFile);
    const acc = readJournalEvents(accumulator);
    cursorVal = acc.cursor;
    eventsList = acc.events;
    let projected = projectHcomState({
      room: 'starling-room',
      title: 'Starling Cross-Harness Collaboration',
      roster,
      events: acc.events,
      observedAt,
    });

    const rb = await loadRoomBriefMod();
    if (rb?.parseProjectRoom && rb?.summarizeCollaboration && rb?.enrichProjectedWithRoom) {
      const roomFile = homeRoomFile(ROOT, join(ROOT, 'runtime'));
      const roomMd = existsSync(roomFile) ? readFileSync(roomFile, 'utf-8') : '';
      const roomBrief = rb.parseProjectRoom(roomMd);
      const collaboration = rb.summarizeCollaboration({ events: acc.events, roster, roomBrief });
      projected = rb.enrichProjectedWithRoom(projected, { roomBrief, collaboration });
    }

    const codexRowByBase = new Map(
      roster
        .filter(r => r.tool === 'codex' && !r.parent_name && r.transcript_path)
        .map(r => [r.base_name || r.name, r]),
    );
    projected.agents = projected.agents.map(a => {
      const base = String(a.id).split('/').pop();
      const row = codexRowByBase.get(base);
      if (!row?.transcript_path || a.children !== null) return a;
      const codexKids = readCodexNativeChildren(row.transcript_path, row.session_id || null);
      return codexKids !== null ? { ...a, children: codexKids } : a;
    });

    if (existsSync(AGY_SESSIONS_FILE)) {
      const agySessions = JSON.parse(readFileSync(AGY_SESSIONS_FILE, 'utf-8'));
      projected.agents = projected.agents.map(a => {
        const base = String(a.id).split('/').pop();
        const b = agySessions[base] || agySessions[a.name];
        if (!b?.conversationId) return a;
        if (b.incarnation !== undefined && a.incarnation !== null && b.incarnation !== a.incarnation) return a;
        return {
          ...a,
          provider: b.label || 'Antigravity',
          sessionId: b.conversationId,
          // Preserve observed state truthfully unless ConversationService runState was queried
          stateDetail: a.stateDetail || `Official Antigravity harness · conv ${b.conversationId.slice(0, 8)}`,
          task: a.task || b.task || '',
          artifact: a.artifact || b.artifact || '',
        };
      });
    }

    const rankOf = p => (p === 'Antigravity' ? 0 : p === 'Codex' ? 1 : p === 'Claude Code' ? 2 : 3);
    projected.agents.sort((a, b) => {
      const rDiff = rankOf(a.provider) - rankOf(b.provider);
      if (rDiff !== 0) return rDiff;
      const incA = typeof a.incarnation === 'number' ? a.incarnation : Number.MAX_SAFE_INTEGER;
      const incB = typeof b.incarnation === 'number' ? b.incarnation : Number.MAX_SAFE_INTEGER;
      if (incA !== incB) return incA - incB;
      return String(a.id).localeCompare(String(b.id));
    });
    const counts = new Map();
    for (const a of projected.agents) counts.set(a.provider, (counts.get(a.provider) || 0) + 1);
    const seqs = new Map();
    projected.agents = projected.agents.map(a => {
      const base = String(a.id).split('/').pop();
      const total = counts.get(a.provider) || 1;
      const idx = (seqs.get(a.provider) || 0) + 1;
      seqs.set(a.provider, idx);
      const displayName = total > 1 ? `${a.provider} #${idx} (${base})` : `${a.provider} (${base})`;
      return { ...a, name: displayName };
    });
    model = normalizeModel(projected);
  }

  // 1. Build board.jsonl from real message events in journal-stream.jsonl
  const msgEvents = eventsList.filter(e => e?.type === 'message' && e?.data && typeof e.data.text === 'string');
  const boardLines = [];
  let seq = 0;
  for (const ev of msgEvents) {
    seq += 1;
    const d = ev.data;
    const mentions = Array.isArray(d.mentions) ? d.mentions : [];
    const delivered = Array.isArray(d.delivered_to) ? d.delivered_to : [];
    const prefix = delivered.length && !mentions.length ? delivered.map(n => `@${n}`).join(' ') + ' ' : '';
    const tag = `[hcom #${ev.id}${d.thread ? ` · ${d.thread}` : ''}${d.reply_to ? ` · reply_to:${d.reply_to}` : ''}] `;
    boardLines.push(JSON.stringify({
      seq,
      agent: String(d.from || ev.instance || 'system'),
      text: `${tag}${prefix}${d.text}`,
      time: fmtLocalBoardTime(ev.ts || ev.timestamp),
    }));
  }

  // 2. Build members.json preserving real provider/model labels and honest wake/working mapping
  const membersObj = {
    narrator: {
      conversation_id: '00000000-0000-4000-8000-000000000999',
      model: 'unbound-hcom-journal-observer',
      role: 'narrator',
      wake_mode: 'mentions',
      last_read_seq: seq,
      killed: false,
    },
  };
  model.agents.forEach((a, idx) => {
    const isWorking = a.state === 'active' || a.state === 'launching';
    membersObj[a.name] = {
      conversation_id: convUuidFor(idx),
      model: `${a.provider} (${a.state}${a.sessionId ? ' · bound' : ' · unbound'})`,
      role: idx === 0 ? 'coordinator' : 'worker',
      wake_mode: isWorking ? 'working' : 'mentions',
      last_read_seq: seq,
      killed: a.state === 'disconnected',
    };
  });

  // 3. Build validated view.json (< 64 KB)
  const attention = [];
  for (const a of model.agents) {
    if (a.state === 'blocked') {
      attention.push({
        id: `blocked-${a.id}`.replace(/[^a-z0-9-]/gi, '-').slice(0, 40),
        kind: 'stuck',
        severity: 'high',
        title: `${a.name}: Blocked (${a.stateDetail || 'approval/input needed'})`,
        why: 'Inspect session in Starling Live Cockpit or native harness.',
        refs: [{ member: a.name }],
        actions: [{ type: 'open_conv', target: a.name, label: 'Inspect member' }],
      });
    }
  }
  const openReqs = model.room?.openRequests?.filter(q => q.status === 'open') || [];
  for (const q of openReqs.slice(0, 3)) {
    attention.push({
      id: `open-req-${q.eventId || 0}`.slice(0, 40),
      kind: 'question',
      severity: 'medium',
      title: `Unclaimed Open Help Request (#${q.eventId || '?'}) from ${q.from}`,
      why: q.body.slice(0, 180),
      refs: seq > 0 ? [{ seq }] : [],
      actions: seq > 0 ? [{ type: 'board_post', target: String(seq), label: 'View board' }] : [],
    });
  }

  const workstreams = model.agents.map(a => ({
    id: `agent-${a.id}`.replace(/[^a-z0-9-]/gi, '-').toLowerCase().slice(0, 40),
    title: `${a.name} · ${a.state.toUpperCase()}${a.task ? ` — ${a.task.slice(0, 60)}` : ''}`,
    owners: [a.name],
    state: a.state === 'blocked' || a.state === 'error' ? 'blocked' : a.state === 'active' || a.state === 'launching' ? 'active' : 'queued',
    note: `${a.stateDetail || 'Observed via hcom'} | children: ${a.children === null ? 'unknown (null)' : `${a.children.length} reported`}`,
    refs: [{ member: a.name }],
    actions: seq > 0 ? [{ type: 'board_post', target: String(seq), label: 'Latest post' }] : [],
  }));

  const viewJson = {
    version: 1,
    as_of_seq: seq,
    updated_at: observedAt,
    headline: model.room?.goal
      ? `${model.agents.length} harnesses · ${model.room.goal.slice(0, 110)}`
      : `${model.agents.length} outer harnesses observed via unbound hcom journal (cursor #${cursorVal})`,
    phase: { label: 'Starling v2 Real-Time Collaboration', index: 2, total: 2 },
    attention,
    workstreams,
    milestones: (model.room?.finishedMeans || []).slice(0, 5).map((m, idx) => ({
      id: `m-${idx + 1}`,
      text: m.slice(0, 160),
      refs: seq > 0 ? [{ seq }] : [],
    })),
    risks: [
      { id: 'r1-readonly-pane', text: 'Builtin swarm_board is read-only; open http://127.0.0.1:4399/ for real-time SSE & live controls', refs: [] },
    ],
  };
  let viewJsonStr = JSON.stringify(viewJson, null, 2) + '\n';
  if (Buffer.byteLength(viewJsonStr) >= 64000) {
    viewJson.workstreams = viewJson.workstreams.slice(0, 25);
    viewJson.attention = viewJson.attention.slice(0, 5);
    viewJsonStr = JSON.stringify(viewJson) + '\n';
  }

  // 4. Build view.html (strictly enforced < 64 KB cap for swarm_board NarratorFrameHost)
  const starlingSrc = readFileSync(join(ROOT, 'ui', 'starling.mjs'), 'utf-8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/^export /gm, '')
    .replace(/^\s+/gm, '')
    .replace(/\n{2,}/g, '\n')
    .trim();
  const swarmUiCss = readFileSync(join(ROOT, 'ui', 'swarm-ui.css'), 'utf-8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s+/gm, '')
    .replace(/\n{2,}/g, '\n')
    .trim();
  const buildViewHtml = (maxAgents, maxThread, maxBodyLen) => {
    const compactModel = {
      title: model.title,
      demo: model.demo,
      agents: model.agents.slice(0, maxAgents).map(a => ({
        ...a,
        thread: a.thread.slice(-maxThread).map(m => ({
          ...m,
          body: m.body.length > maxBodyLen ? m.body.slice(0, maxBodyLen - 1) + '…' : m.body,
        })),
      })),
    };
    return `<style>
${swarmUiCss}
body { margin: 0; padding: 8px; background: transparent; color: var(--foreground, #1d1f21); font: 13px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; }
.ro-banner { font-size: 11px; padding: 6px 10px; margin-bottom: 8px; border: 1px solid rgba(127,127,127,0.3); border-radius: 6px; }
</style>
<div class="ro-banner">
  <strong>Read-only Swarm Overview frame</strong> · Auto-synced from unbound <code>hcom events</code> journal (cursor #${cursorVal}). Open <code>http://127.0.0.1:4399/</code> for live SSE, reply/broadcast composer, fleet scaling, and PTY controls.
</div>
<div id="starling-root"></div>
<script type="application/json" id="starling-snapshot">${JSON.stringify(compactModel).replace(/</g, '\\u003c')}</script>
<script>
${starlingSrc}
const STATE_LABELS = { launching:'Starting', active:'Working', listening:'Listening', blocked:'Blocked', inactive:'Inactive', error:'Error', disconnected:'Disconnected', unknown:'Unknown' };
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const expressionFor = s => ({active:'focused',listening:'waiting',blocked:'asking',error:'error',inactive:'waiting'}[s] || 'idle');
const model = JSON.parse(document.getElementById('starling-snapshot').textContent);
let selectedId = model.agents[0]?.id || null;
const expanded = new Set();

function render() {
  const root = document.getElementById('starling-root');
  root.className = 'swarm-ui';
  const theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  const selected = model.agents.find(a => a.id === selectedId) || model.agents[0];
  const rows = model.agents.map(a => \`<button type="button" class="sb-row" data-variant="\${esc(a.variant || variantForProvider(a.provider, a.id))}" data-id="\${esc(a.id)}" aria-pressed="\${a.id === selected?.id}">
    <span class="sb-avatar">\${renderStarlingSvg({ variant: a.variant || variantForProvider(a.provider, a.id), size: 28, expression: expressionFor(a.state), decorative: true, theme })}</span>
    <span class="sb-person"><span class="sb-name">\${esc(a.name)}</span></span>
    <span class="sb-state">\${esc(STATE_LABELS[a.state] || 'Unknown')}</span>
  </button>\`).join('');
  let detail = '<div class="sb-empty">Select an agent.</div>';
  if (selected) {
    const isExp = expanded.has(selected.id);
    const kids = selected.children === null
      ? '<p class="sb-caption">Native children are not exposed by this snapshot (null = unknown, not zero).</p>'
      : \`<button type="button" data-toggle-kids="\${esc(selected.id)}" aria-expanded="\${isExp}">\${selected.children.length} reported native children</button>\${isExp ? '<ul>' + selected.children.map(c => \`<li>\${esc(c.name)} · \${esc(STATE_LABELS[c.state] || 'Unknown')}</li>\`).join('') + '</ul>' : ''}\`;
    const thread = selected.thread.length
      ? '<ul class="sb-thread">' + selected.thread.map(m => \`<li><div class="sb-thread-head">\${esc(m.from)} · \${esc(m.kind)} · \${esc(m.evidence)}</div><p>\${esc(m.body)}</p></li>\`).join('') + '</ul>'
      : '<p class="sb-caption">No observed conversation yet.</p>';
    detail = \`<section class="sb-detail">
      <h3>\${esc(selected.name)} · \${esc(STATE_LABELS[selected.state] || 'Unknown')}</h3>
      <p>\${esc(selected.stateDetail || 'No further status evidence.')}</p>
      \${selected.task ? \`<p><strong>Task:</strong> \${esc(selected.task)}</p>\` : ''}
      <h4>Native children</h4>\${kids}
      <h4>Observed journal thread (latest \${selected.thread.length})</h4>\${thread}
    </section>\`;
  }
  root.innerHTML = \`<header class="sb-head"><strong>\${esc(model.title)}</strong><span class="sb-caption">\${model.agents.length} outer agents · cursor #${cursorVal}</span></header>
    <div class="sb-columns"><section class="sb-roster"><div class="sb-list">\${rows}</div></section><div>\${detail}</div></div>\`;
  if (window.narrator) {
    const h = Math.max(260, document.documentElement.scrollHeight + 12);
    window.parent.postMessage({ type: 'RENDERED', as_of_seq: ${seq}, height: h }, '*');
  }
}
document.addEventListener('click', e => {
  const row = e.target.closest('button[data-id]');
  if (row) { selectedId = row.dataset.id; render(); return; }
  const kidsBtn = e.target.closest('button[data-toggle-kids]');
  if (kidsBtn) { expanded.has(kidsBtn.dataset.toggleKids) ? expanded.delete(kidsBtn.dataset.toggleKids) : expanded.add(kidsBtn.dataset.toggleKids); render(); }
});
render();
if (window.narrator?.onData) window.narrator.onData(() => render());
</script>`;
  };

  let viewHtml = buildViewHtml(50, 8, 280);
  for (const [aCap, tCap, bCap] of [[50, 4, 180], [35, 2, 120], [25, 1, 80], [15, 0, 0]]) {
    if (Buffer.byteLength(viewHtml) < 64000) break;
    viewHtml = buildViewHtml(aCap, tCap, bCap);
  }
  const published = projectionPublisher.publish([
    [join(SWARM_DIR, 'members.json'), JSON.stringify({ title: model.title, members: membersObj }, null, 2) + '\n'],
    [join(SWARM_DIR, 'view.json'), viewJsonStr],
    [join(SWARM_DIR, 'view.html'), viewHtml],
    [join(SWARM_DIR, 'board.jsonl'), boardLines.join('\n') + (boardLines.length ? '\n' : '')],
  ], [SWARM_DIR, join(APPDATA_ROOT, 'sidecar_data', 'swarm', 'swarm_board', 'data')]);
  if (!published) return { skipped: 'ENOSPC' };

  return {
    swarmConvId: SWARM_CONV_ID,
    appDataRoot: APPDATA_ROOT,
    swarmDir: SWARM_DIR,
    outerAgents: model.agents.length,
    boardPosts: seq,
    journalCursor: cursorVal,
    viewHtmlBytes: Buffer.byteLength(viewHtml),
    viewJsonBytes: Buffer.byteLength(viewJsonStr),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const rosterArg = process.argv[2] || null;
  console.log(JSON.stringify(await writeSwarmBoardProjection({ rosterFile: rosterArg }), null, 2));
}
