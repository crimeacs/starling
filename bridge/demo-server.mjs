#!/usr/bin/env node
/**
 * `./starling demo`: the real Flock Stage board replaying a scripted (synthetic) demo swarm.
 *
 * Needs only Node: no hcom, no harness, no login, no install.sh. It serves the same page and client
 * modules as the live bridge (the page is read out of bridge/live-starling-server.mjs, the modules
 * from ui/), and builds every snapshot with the same adapter the bridge uses (project-hcom,
 * room-brief, visual-beats, ams) from the hcom-shaped events in bridge/demo-fixture.json. So the
 * board, the cards, the judge verdicts and the help requests are the real projection of those
 * events, not a drawing of them. The help board (bridge/stalls.mjs, bridge/swarm-work.mjs: stall
 * help cards, the queue's assignment, rider alerts) runs on an in-memory work store.
 *
 * It reads nothing under runtime/, writes nothing anywhere, and listens on its own port: --port, else
 * STARLING_DEMO_PORT, else STARLING_PORT - 2 (default 4397), never the live bridge's STARLING_PORT (4399).
 * Every POST answers 403: a replay cannot be steered.
 */
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectHcomState } from '../adapter/project-hcom.mjs';
import { enrichProjectedWithRoom, parseProjectRoom, summarizeCollaboration } from '../adapter/room-brief.mjs';
import {
  boardCompletion,
  distillBoardCards,
  distillFastBeat,
  distillVisualBeats,
  settleBoard,
  summarizeBoardProgress, startedCard,
} from '../adapter/visual-beats.mjs';
import { summarizeAmsHealth } from '../adapter/ams.mjs';
import { variantForProvider } from '../ui/starling.mjs';
import { normalizeModel } from '../ui/swarm-ui.mjs';
import { agentSteps } from './agent-steps.mjs';
import { findStalls } from './stalls.mjs';
import { birdSummary, boardFacts, mechanicalSummary, parseEvidence } from './end-summary.mjs';
import { whoKnows } from '../adapter/findings.mjs';
import { changeRequest, createRequest, planAssignments, projectWork, reconcileStallHelp, workCards } from './swarm-work.mjs';
import { callsRider, projectReviews } from './swarm-review.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_FIXTURE = join(ROOT, 'bridge', 'demo-fixture.json');
export const DEFAULT_PORT = 4397;
const LIVE_BRIDGE_PORT = 4399;
const validPort = value => {
  const n = Number(value);
  return Number.isInteger(n) && n >= 3 && n <= 65535 ? n : null;
};
/**
 * The demo's port and the live bridge's port from the environment (P1 #15751: a stranger who set
 * STARLING_PORT still got :4397). STARLING_DEMO_PORT is used exactly; otherwise the demo sits two below
 * the bridge (STARLING_PORT - 2, so the defaults stay 4397 and 4399). The demo never takes the bridge's port.
 */
export function demoPorts(env = process.env) {
  const live = validPort(env.STARLING_PORT) ?? LIVE_BRIDGE_PORT;
  const exact = validPort(env.STARLING_DEMO_PORT);
  if (exact) return { port: exact, strict: true, live, source: 'STARLING_DEMO_PORT' };
  if (validPort(env.STARLING_PORT)) return { port: live - 2, strict: false, live, source: 'STARLING_PORT - 2' };
  return { port: DEFAULT_PORT, strict: false, live, source: 'default' };
}

// ---------------------------------------------------------------------------------------------
// The page: the live bridge's own HTML, so the demo can never drift into a fork of the UI.
// ---------------------------------------------------------------------------------------------

/** Pull `const CLIENT_HTML = \`...\`;` and `UI_VERSION` out of the bridge source. */
export function extractClientHtml(source, token) {
  const start = source.indexOf('const CLIENT_HTML = `');
  const end = source.indexOf('</body></html>`;', start);
  const version = /const UI_VERSION = '([^']+)'/.exec(source)?.[1];
  if (start < 0 || end < 0 || !version) throw new Error('demo: cannot find CLIENT_HTML / UI_VERSION in bridge/live-starling-server.mjs');
  let html = source.slice(start + 'const CLIENT_HTML = `'.length, end + '</body></html>'.length);
  html = html.replaceAll('${CSRF_TOKEN}', token).replaceAll('${UI_VERSION}', version);
  if (html.includes('${')) throw new Error('demo: CLIENT_HTML gained an interpolation the demo does not fill');
  // A template literal's escapes, undone the way the bridge's own evaluation would.
  html = html.replace(/\\(`|\$|\\)/g, '$1');
  // The label matches the README and the social preview ("scripted demo replay"). It sits in the free
  // top-left corner of the HUD row: left of the goal pill on wide screens, left of the action buttons on
  // phones, and below the row where the centred pill comes too close (P1 #15751: it covered the goal pill
  // at 1280 px and the buttons at 390 px). bridge/demo.test.mjs and a browser check measure the overlap.
  const badge = '<style id="starling-demo-badge-style">'
    + '#starling-demo-badge{position:fixed;left:16px;top:14px;z-index:2147483647;max-width:210px;box-sizing:border-box;'
    + 'padding:5px 12px 6px;border-radius:12px;background:rgba(20,22,28,.84);color:#f4f1ea;pointer-events:none;'
    + 'font:600 12px/1.25 system-ui,sans-serif;letter-spacing:.01em}'
    + '#starling-demo-badge span{display:block;font-weight:400;font-size:11px;opacity:.8}'
    + '@media (max-width:1100px) and (min-width:901px){#starling-demo-badge{top:62px}}'
    + '@media (max-width:620px){#starling-demo-badge{left:10px;top:10px;max-width:min(232px,calc(100vw - 158px))}}'
    + '@media (max-width:379px){#starling-demo-badge span{display:none}}'
    + '</style>'
    + '<div id="starling-demo-badge" role="status">Scripted demo replay<span>Nothing is running · ./starling up</span></div>';
  const meta = '<meta name="starling-demo" content="recorded">';
  html = html.replace('<meta name="starling-token"', `${meta}\n<meta name="starling-token"`);
  if (!html.includes(meta)) throw new Error('demo: cannot mark the page as a recording');
  return { html: html.replace('</body></html>', `${badge}\n</body></html>`), version };
}

const STATIC = new Map([
  ['/favicon.ico', ['ui/assets/favicon.svg', 'image/svg+xml; charset=utf-8']],
  ['/favicon.svg', ['ui/assets/favicon.svg', 'image/svg+xml; charset=utf-8']],
  ['/ui/cockpit-client.mjs', ['ui/cockpit-client.mjs', 'application/javascript; charset=utf-8']],
  ['/ui/i18n.mjs', ['ui/i18n.mjs', 'application/javascript; charset=utf-8']],
  ['/ui/starling.mjs', ['ui/starling.mjs', 'application/javascript; charset=utf-8']],
  ['/ui/flock-stage.mjs', ['ui/flock-stage.mjs', 'application/javascript; charset=utf-8']],
  ['/ui/end-summary.mjs', ['ui/end-summary.mjs', 'application/javascript; charset=utf-8']],
  ['/ui/swarm-ui.mjs', ['ui/swarm-ui.mjs', 'application/javascript; charset=utf-8']],
  ['/ui/swarm-ui.css', ['ui/swarm-ui.css', 'text/css; charset=utf-8']],
]);

// ---------------------------------------------------------------------------------------------
// The recording: script lines -> hcom-shaped events and roster rows at time t.
// ---------------------------------------------------------------------------------------------

export function loadFixture(path = DEFAULT_FIXTURE) {
  const fx = JSON.parse(readFileSync(path, 'utf8'));
  if (fx?.schema !== 'starling-demo/1' || !Array.isArray(fx.script) || !Array.isArray(fx.roster)) {
    throw new Error(`demo: ${path} is not a starling-demo/1 fixture`);
  }
  return fx;
}

/**
 * Turn the script into a timeline of hcom events (ids in time order, ts from `startMs`).
 * Each entry also says how it changes the roster, so the roster at t is a pure fold.
 */
export function compileFixture(fx, startMs, speed = 1) {
  const born = Math.floor(startMs / 1000) - 120;
  const wall = at => startMs + (at * 1000) / speed; // story seconds -> wall clock at this speed
  const session = name => `demo-${name}`;
  const lines = [...fx.script].sort((a, b) => a.at - b.at);
  const refs = new Map();
  let id = 100;
  const timeline = lines.map(line => {
    const ts = new Date(wall(line.at)).toISOString();
    // Help-board lines change the work store (and a bird's quiet time), not the hcom journal.
    if (line.rider) return { at: line.at, work: { rider: line.rider } };
    if (line.riderDone) return { at: line.at, work: { riderDone: line.riderDone } };
    if (line.quiet) return { at: line.at, quiet: line.quiet };
    id += 1;
    if (line.msg) {
      const m = line.msg;
      if (m.ref) refs.set(m.ref, id);
      const replyTo = m.replyTo ? refs.get(m.replyTo) : undefined;
      if (m.replyTo && !replyTo) throw new Error(`demo: reply to unknown ref ${m.replyTo}`);
      // `{#ref}` in a message cites an earlier message by its event id, as a bird would write #123.
      const text = m.text.replace(/\{#([\w-]+)\}/g, (_, ref) => {
        if (!refs.has(ref)) throw new Error(`demo: ${m.ref || line.at} cites unknown ref ${ref}`);
        return `#${refs.get(ref)}`;
      });
      return { at: line.at, event: { id, type: 'message', instance: m.from, ts, data: {
        from: m.from, text, thread: m.thread || '', intent: m.intent || 'inform',
        delivered_to: m.to, mentions: m.to, sender_kind: 'instance',
        ...(replyTo ? { reply_to: String(replyTo) } : {}),
      } } };
    }
    if (line.status) {
      const s = line.status;
      return { at: line.at, row: { who: s.who, status: s.status, context: s.context || '', detail: s.detail || '' },
        event: { id, type: 'status', instance: s.who, ts, data: { status: s.status, context: s.context || '', detail: s.detail || '', session: session(s.who) } } };
    }
    if (line.spawn) {
      const s = line.spawn;
      return { at: line.at, spawn: { ...s, created_at: Math.floor(wall(line.at) / 1000) },
        event: { id, type: 'life', instance: s.who, ts, data: { action: 'created', parent_name: s.parent, is_subagent: true } } };
    }
    if (line.despawn) {
      return { at: line.at, despawn: line.despawn.who,
        event: { id, type: 'life', instance: line.despawn.who, ts, data: { action: 'stopped', reason: 'subagent finished' } } };
    }
    throw new Error(`demo: script line at ${line.at}s has no msg, status, spawn, despawn, quiet, rider or riderDone`);
  });
  const baseRoster = fx.roster.map(r => ({
    name: r.name, base_name: r.name, tool: r.tool, status: 'listening', status_context: '', status_detail: '',
    created_at: born, session_id: session(r.name), parent_name: null, directory: '/demo/offline-notes',
  }));
  return { fx, startMs, speed, wall, timeline, baseRoster, refs, memo: { base: [], work: [] },
    end: Math.max(fx.duration || 0, ...timeline.map(e => e.at)) };
}

/** How many timeline lines have played by `t` seconds into the recording. */
const playedAt = (compiled, t) => {
  let k = 0;
  while (k < compiled.timeline.length && compiled.timeline[k].at <= t) k++;
  return k;
};

/** Events and roster as they stood `t` seconds into the recording. */
export function stateAt(compiled, t) {
  return stateAfter(compiled, playedAt(compiled, t));
}

function stateAfter(compiled, k) {
  const roster = new Map(compiled.baseRoster.map(r => [r.base_name, { ...r }]));
  const events = [];
  for (const item of compiled.timeline.slice(0, k)) {
    if (item.event) events.push(item.event);
    if (item.row) Object.assign(roster.get(item.row.who) || {}, { status: item.row.status, status_context: item.row.context, status_detail: item.row.detail });
    if (item.spawn) {
      roster.set(item.spawn.who, {
        name: `subagent (${item.spawn.who.split('-').pop()})`, base_name: item.spawn.who, tool: item.spawn.tool,
        status: item.spawn.status || 'active', status_context: '', status_detail: '', created_at: item.spawn.created_at,
        session_id: `demo-${item.spawn.who}`, parent_name: item.spawn.parent,
      });
    }
    if (item.despawn) roster.delete(item.despawn);
  }
  return { events, roster: [...roster.values()] };
}

// ---------------------------------------------------------------------------------------------
// The snapshot: the bridge's projection, minus everything that reads a live machine.
// ---------------------------------------------------------------------------------------------

const cleanProvider = p => (/^Antigravity/.test(p) ? 'Antigravity' : p);

/** The bridge's applyCleanProviderNames, for a recording: lead first, birds named by harness. */
function cleanNames(projected, leadHandle) {
  const leadId = projected.agents.find(a => a.id.endsWith(`/${leadHandle}`))?.id || null;
  const rank = p => (p === 'Antigravity' ? 0 : p === 'Codex' ? 1 : p === 'Claude Code' ? 2 : 3);
  const agents = projected.agents.map(a => ({ ...a, provider: cleanProvider(a.provider) }))
    .sort((a, b) => (b.id === leadId) - (a.id === leadId) || rank(a.provider) - rank(b.provider) || a.id.localeCompare(b.id));
  const counts = new Map();
  for (const a of agents) counts.set(a.provider, (counts.get(a.provider) || 0) + 1);
  const seqs = new Map();
  const alias = new Map();
  const renamed = agents.map(a => {
    const base = a.id.split('/').pop();
    const idx = (seqs.get(a.provider) || 0) + 1;
    seqs.set(a.provider, idx);
    const isLead = a.id === leadId;
    const name = counts.get(a.provider) > 1 && !isLead ? `${a.provider} #${idx}` : a.provider;
    alias.set(base, name);
    return { ...a, _rawName: base, _isLead: isLead, name, variant: variantForProvider(a.provider, a.id) };
  });
  const keys = [...alias.keys()].sort((a, b) => b.length - a.length).map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const word = keys.length ? new RegExp(`\\b(${keys.join('|')})\\b`, 'gi') : null;
  const label = text => (word ? String(text || '').replace(word, k => alias.get(k.toLowerCase()) || k) : String(text || ''));
  const room = projected.room && {
    ...projected.room,
    openRequests: (projected.room.openRequests || []).map(q => ({ ...q, from: label(q.from), claimedBy: q.claimedBy ? label(q.claimedBy) : null,
      respondedBy: (q.respondedBy || []).map(label), body: label(q.body) })),
    threads: (projected.room.threads || []).map(t => ({ ...t, participants: (t.participants || []).map(label) })),
    handoffs: (projected.room.handoffs || []).map(h => ({ ...h, from: label(h.from), to: (h.to || []).map(label),
      acknowledgedBy: (h.acknowledgedBy || []).map(label),
      awaitingReply: !(h.to || []).length || (h.to || []).some(r => !(h.acknowledgedBy || []).includes(r)) })),
  };
  return {
    ...projected,
    ...(room ? { room } : {}),
    lead: { provider: renamed.find(a => a._isLead)?.provider || 'Auto', agentId: leadId, source: 'explicit', displayName: renamed.find(a => a._isLead)?.name || 'Auto' },
    agents: renamed.map(a => ({
      ...a,
      children: Array.isArray(a.children)
        ? a.children.map(c => ({ ...c, name: c.name.startsWith('subagent (') ? `${a.provider} Subagent ${c.name.slice('subagent '.length)}` : c.name }))
        : a.children,
      thread: (a.thread || []).map(m => ({ ...m, from: label(m.from), evidence: label(m.evidence), body: label(m.body) })),
    })),
  };
}

const headline = goal => {
  const first = String(goal || '').split(/\r?\n/)[0].trim();
  return first.length > 72 ? `${first.slice(0, 71).trimEnd()}…` : first;
};

/** One snapshot in the shape of GET /api/snapshot on the live bridge. */
export function buildDemoSnapshot(compiled, t, { gen = 0, version = 'demo', ended = false } = {}) {
  if (ended) return endedDemoSnapshot(compiled, buildDemoSnapshot(compiled, compiled.end, { gen, version }));
  const k = playedAt(compiled, t);
  const base = baseSnapshot(compiled, k);
  const { items, stalls, workers, entry } = workAfter(compiled, k);
  // As orchestration.mjs does: the work projection joins the stage after the board is settled,
  // and stall help and rider alerts lead the board.
  const stage = { ...base.stage, stalls, work: projectWork({ entry, workers, requests: items }) };
  stage.board = [...workCards({ stage }), ...base.stage.board];
  // As orchestration.mjs does (R4): each waiting card says where its review stands, and the queue is
  // counted. The recording names its own judges, so nothing here is invited by Starling.
  const reviews = projectReviews({ ...entry, stage }, items);
  stage.board = reviews.board;
  stage.reviews = reviews.queue;
  const swarm = { ...base.swarms[0], stage, hasAttention: base.swarms[0].hasAttention || stalls.length > 0 || callsRider(stage.board) };
  return { ...base, uiVersion: version, gen, swarms: [swarm], stage };
}

/**
 * `--ended`: the recording's last frame after its lead ran `./starling end`. The board is settled
 * as the bridge settles it, and the end summary is built by the code the CLI uses
 * (bridge/end-summary.mjs): the fixture supplies the four parts and what they cite (`{#ref}` names
 * a message of the script), and each citation is checked against the recording's own journal.
 */
export function endedDemoSnapshot(compiled, snap) {
  const { fx } = compiled;
  const { events, roster } = stateAfter(compiled, compiled.timeline.length);
  const board = settleBoard(snap.stage.board.filter(card => !card.workType));
  const endedAt = new Date(compiled.wall(compiled.end)).toISOString();
  const facts = boardFacts({ board, goal: snap.goal?.full || '' });
  const written = fx.endSummary;
  const cite = raw => parseEvidence(String(raw).replace(/\{#([\w-]+)\}/g, (_, ref) => {
    if (!compiled.refs.has(ref)) throw new Error(`demo: the end summary cites unknown ref ${ref}`);
    return `#${compiled.refs.get(ref)}`;
  }));
  const endSummary = written
    ? birdSummary({
      author: written.author || fx.lead, parts: written, evidence: (written.evidence || []).map(cite), facts,
      ctx: { board, events, goalStartedAt: snap.goal?.startedAt, members: new Set(roster.map(row => row.base_name)), git: { commit: () => null } },
      swarm: fx.swarm.id, endedAt, now: () => endedAt,
    })
    : mechanicalSummary(facts, { swarm: fx.swarm.id, endedAt, now: () => endedAt });
  const ams = summarizeAmsHealth({ events, roster, board, ended: true }) || snap.ams;
  const stage = {
    ...snap.stage, board, summary: summarizeBoardProgress(board), stalls: [], endSummary, ...(ams ? { ams } : {}),
    lifecycle: { state: 'ended', endedAt, endedBy: fx.lead, reason: written?.reason || 'Goal met', source: 'operator', eventId: null, goalGen: 0, stillRunning: [] },
  };
  // A recording has no /api/source to open: a chip shows its card instead.
  endSummary.evidence = endSummary.evidence.map(({ href, ...item }) => item);
  const swarm = { ...snap.swarms[0], stage, ended: true, ams: ams || null, activeCount: 0, hasAttention: false };
  return { ...snap, ams: swarm.ams, swarms: [swarm], stage };
}

// ---- The help board (H1), as the bridge runs it, on an in-memory work store. ----

function memoryStore(items) {
  return { load: () => items, mutate: fn => fn(items) };
}

const lastAtOf = (compiled, k, who, active = false) => {
  for (let i = k - 1; i >= 0; i--) {
    const item = compiled.timeline[i];
    // A quiet line is a cut in the recording: that bird's last sign of life was that long before.
    if (item.quiet?.who === who) return compiled.wall(item.at) - item.quiet.minutes * 60000;
    const ev = item.event;
    if (ev?.type === 'status' && ev.instance === who && (!active || ev.data.status === 'active')) return Date.parse(ev.ts);
  }
  return null;
};

/** The work store after `k` timeline lines: stall help reconciled, the queue's assignments made. */
function workAfter(compiled, k) {
  const memo = compiled.memo.work;
  if (memo[k]) return memo[k];
  const prev = k === 0 ? { items: [], seq: 0 } : workAfter(compiled, k - 1);
  const items = structuredClone(prev.items);
  const wasDone = new Set(prev.items.filter(item => item.state === 'done').map(item => item.id));
  let seq = prev.seq;
  const base = baseSnapshot(compiled, k);
  const { fx } = compiled;
  const at = k ? compiled.timeline[k - 1].at : 0;
  const now = compiled.wall(at);
  const lead = fx.lead;
  const entry = { id: fx.swarm.id, goal: { startedAt: base.goal.startedAt }, ended: false, stage: { agents: base.stage.agents, board: base.stage.board } };
  const store = memoryStore(items);
  const line = k ? compiled.timeline[k - 1].work : null;
  if (line?.rider) {
    // `./starling ask --human`: POST /api/work {action:add, type:human} (orchestration.mjs).
    const r = line.rider;
    store.mutate(all => { all.push(createRequest({ swarm: entry.id, startedAt: entry.goal.startedAt, requestedBy: r.who, thread: r.thread, body: r.text, type: 'human' })); return all; });
  }
  if (line?.riderDone) {
    // `./starling work done <id>` by the lead once the rider has answered.
    const open = items.find(item => item.type === 'human' && item.requestedBy === line.riderDone.who && item.state !== 'done');
    if (open) changeRequest(store, entry, { action: 'done', id: open.id, sender: line.riderDone.by, lead });
  }
  const handle = id => id.split('/').pop();
  const stalls = findStalls({
    agents: base.stage.agents, board: base.stage.board, now,
    lastStatusAt: id => lastAtOf(compiled, k, handle(id)),
    lastActiveAt: id => lastAtOf(compiled, k, handle(id), true),
    workingSince: id => lastAtOf(compiled, k, handle(id), true),
  });
  entry.stage.stalls = stalls;
  reconcileStallHelp(store, entry, items);
  // The queue (createSwarmScheduler) hands open help to an idle peer; the recording shows it claimed.
  const tools = new Map(fx.roster.map(r => [r.name, r.tool]));
  const workers = base.stage.agents.filter(a => !a.isLead).map(agent => ({
    handle: handle(agent.id), target: handle(agent.id), provider: tools.get(handle(agent.id)), sessionId: agent.sessionId, state: agent.state, agent,
  }));
  for (const { item, worker } of planAssignments(workers, items)) {
    Object.assign(item, { state: 'claimed', assignedTo: worker.handle, assignedTarget: worker.target, assignedSessionId: worker.sessionId });
  }
  // Same recording, same ids and times: no random UUIDs or wall-clock stamps in a replay.
  const stamp = new Date(now).toISOString();
  for (const item of items) {
    if (!item.id.startsWith('demo-')) {
      seq += 1;
      const id = `demo-${seq}`;
      if (item.thread === `work-${item.id.slice(0, 8)}`) item.thread = `work-${id}`;
      item.id = id;
      item.createdAt = stamp;
    }
    if (item.state === 'claimed' && !item.claimedAt) item.claimedAt = stamp;
    if (item.state === 'done' && !wasDone.has(item.id)) {
      item.completedAt = stamp;
      if (item.stall) item.stall.endedAt = stamp;
    }
  }
  memo[k] = { items, seq, stalls, workers, entry };
  return memo[k];
}

/** The bridge's projection of the journal after `k` timeline lines (memoized per recording). */
function baseSnapshot(compiled, k) {
  if (compiled.memo.base[k]) return compiled.memo.base[k];
  const { fx, startMs } = compiled;
  const { events, roster } = stateAfter(compiled, k);
  const t = k ? compiled.timeline[k - 1].at : 0;
  const room = `starling-${fx.swarm.id}`;
  const brief = parseProjectRoom(fx.room);
  const projected = projectHcomState({ room, title: 'Starling Live Swarm', roster, events, observedAt: new Date(compiled.wall(t)).toISOString() });
  const withRoom = enrichProjectedWithRoom(projected, {
    roomBrief: brief,
    collaboration: summarizeCollaboration({ events, roster, roomBrief: brief }),
  });
  const cleaned = cleanNames(withRoom, fx.lead);
  const model = normalizeModel(cleaned);

  const idByHandle = new Map();
  for (const a of cleaned.agents) {
    for (const k of [a._rawName, a._rawName.toLowerCase(), a.name, a.name.toLowerCase()]) idByHandle.set(k, a.id);
  }
  const edgeCount = new Map();
  for (const ev of events) {
    if (ev.type !== 'message') continue;
    const fromId = idByHandle.get(ev.data.from);
    for (const to of ev.data.delivered_to || []) {
      const toId = idByHandle.get(to);
      if (fromId && toId && toId !== fromId) edgeCount.set(`${fromId}->${toId}`, (edgeCount.get(`${fromId}->${toId}`) || 0) + 1);
    }
  }
  const edges = [...edgeCount].map(([k, count]) => { const [fromId, toId] = k.split('->'); return { fromId, toId, count }; });
  const settled = distillBoardCards({ room: withRoom.room || model.room, agents: model.agents, events, idByHandle, maxCards: 10 });
  const timeline = distillVisualBeats(events, { idByHandle, maxBeats: 28, boardCards: settled });
  // The bridge's live execution projection (buildStageData): a bird that is working moves its one
  // assigned, unblocked To do card to Doing on the stage, so working birds never show Doing = 0.
  const executing = new Set(cleaned.agents.filter(a => a.state === 'active' || a.state === 'launching'
    || (a.children || []).some(c => c?.state === 'active' || c?.state === 'launching')).map(a => a.id));
  const busy = new Set(settled.flatMap(c => [c.lane === 'doing' && c.ownerId, c.lane === 'review' && c.reviewerId]).filter(Boolean));
  const activeCardByAgent = new Map();
  const board = settled.map(c => {
    if (c.lane !== 'todo' || !c.ownerId || c.waitingOn || c.badge === '?' || !executing.has(c.ownerId)
      || busy.has(c.ownerId) || activeCardByAgent.has(c.ownerId)) return c;
    activeCardByAgent.set(c.ownerId, c.id);
    return startedCard(c);
  });
  const summary = summarizeBoardProgress(board);
  const startedAt = new Date(startMs).toISOString();
  const lastMsg = [...events].reverse().find(e => e.type === 'message');
  const statusesBy = new Map();
  for (const ev of events) if (ev.type === 'status') statusesBy.set(ev.instance, [...(statusesBy.get(ev.instance) || []), ev]);

  const agents = model.agents.map(a => {
    const raw = cleaned.agents.find(c => c.id === a.id);
    const row = roster.find(r => r.base_name === raw?._rawName);
    const working = a.state === 'active' || a.state === 'launching';
    const activity = [row?.status_context, row?.status_detail].filter(Boolean).join(' · ');
    const steps = agentSteps(statusesBy.get(raw?._rawName) || [], { startedAt });
    return {
      ...a,
      isLead: Boolean(raw?._isLead),
      glyph: working ? 'run' : null,
      ...(working && activity ? { liveActivity: activity } : {}),
      ...(activeCardByAgent.has(a.id) ? { activeCardId: activeCardByAgent.get(a.id) } : {}),
      ...steps,
    };
  });
  const completion = boardCompletion({ room: { work: (withRoom.room || model.room)?.work, openRequests: model.room?.openRequests }, board, agents });
  const ams = summarizeAmsHealth({ events, roster, board });
  const stage = {
    agents,
    board,
    summary,
    ...(model.room ? { room: model.room } : {}),
    ...(lastMsg ? { lastBeatAt: lastMsg.ts } : {}),
    edges,
    timeline,
    lifecycle: { state: 'live', endedAt: null, endedBy: null, reason: '', source: null, eventId: null, goalGen: null,
      stillRunning: agents.map(a => a.id), complete: completion.complete,
      ...(completion.complete ? { hint: `All work done · ./starling end --swarm ${fx.swarm.id}` } : {}) },
    ...(ams ? { ams } : {}),
    stalls: [],
  };
  if (ams) model.ams = ams;
  // The Inspector's "Whom to ask", as orchestration.mjs adds it on the bridge (a recording has no git).
  model.who = whoKnows({ events }).slice(0, 12);
  const goal = { headline: headline(brief.goal), full: brief.goal, finishedMeans: brief.finishedMeans, startedAt };
  const swarm = {
    id: fx.swarm.id, label: fx.swarm.label, directory: '/demo/offline-notes', roomFile: null, goal, lead: cleaned.lead,
    ams: ams || null, model, stage, ended: false,
    subagentCount: agents.reduce((n, a) => n + (Array.isArray(a.children) ? a.children.length : 0), 0),
    activeCount: agents.filter(a => a.state === 'active').length,
    // As on the bridge (R4): a card that waits on a bird does not light the tab; buildDemoSnapshot adds what calls the rider.
    hasAttention: false,
  };
  const cursor = events.at(-1)?.id || 0;
  compiled.memo.base[k] = {
    uiVersion: 'demo', swarmTabs: { hidden: [], order: [], revision: 0 }, defaultSwarmId: swarm.id, swarms: [swarm],
    goal, ams: swarm.ams, model, stage, lead: swarm.lead, gen: 0, cursor, evicted: 0,
    subagentCount: swarm.subagentCount, rssMb: null, verification: null, commStats: null, demo: true,
  };
  return compiled.memo.base[k];
}

/** The fast `beat` frame the bridge sends the moment a message lands, for one event. */
export function beatFor(event, snapshot, gen) {
  if (event?.type !== 'message') return null; // help-board lines carry no hcom event
  const idByHandle = new Map();
  for (const a of snapshot.stage.agents) {
    const raw = a.id.split('/').pop();
    idByHandle.set(raw, a.id);
    idByHandle.set(a.name, a.id);
  }
  const beat = distillFastBeat(event, { idByHandle, boardCards: snapshot.stage.board });
  return beat ? { ...beat, swarmId: snapshot.defaultSwarmId, gen, ts: Date.parse(event.ts), ingestMs: 0 } : null;
}

// ---------------------------------------------------------------------------------------------
// The server.
// ---------------------------------------------------------------------------------------------

/**
 * Serve the board and play the recording. `speed` scales time (2 = twice as fast); `loop` replays
 * after the hold. Resolves once listening, with { url, port, close }.
 */
export async function startDemo({ port = DEFAULT_PORT, speed = 1, loop = true, ended = false, fixture = DEFAULT_FIXTURE, strictPort = false, livePort = demoPorts().live, log = () => {} } = {}) {
  if (!(speed > 0 && speed <= 50)) throw new Error('--speed must be a number between 0 and 50 (1 = real time)');
  if (Number(port) === Number(livePort)) throw new Error(`port ${livePort} belongs to the live bridge (STARLING_PORT); the demo will not take it. Pick another --port.`);
  const fx = loadFixture(fixture);
  const token = randomBytes(16).toString('hex');
  const { html, version } = extractClientHtml(readFileSync(join(ROOT, 'bridge', 'live-starling-server.mjs'), 'utf8'), token);
  const clients = new Set();
  let gen = 0;
  let compiled = compileFixture(fx, Date.now(), speed);
  let shown = 0; // timeline entries already played
  let endShown = false; // --ended: the ended board has been served
  let snap = buildDemoSnapshot(compiled, 0, { gen, version });
  const dropClient = res => {
    clients.delete(res);
  };
  const writeRaw = (res, chunk) => {
    if (res.writableEnded || res.destroyed) {
      dropClient(res);
      return false;
    }
    if (res.writableLength > 512 * 1024) {
      try { res.end(); } catch {}
      dropClient(res);
      return false;
    }
    try {
      res.write(chunk);
      return true;
    } catch {
      dropClient(res);
      try { res.destroy(); } catch {}
      return false;
    }
  };
  const send = (res, name, payload) => {
    if (res.writableEnded || res.destroyed) { dropClient(res); return; }
    if (res.writableLength > 512 * 1024) { try { res.end(); } catch {} dropClient(res); return; }
    writeRaw(res, `event: ${name}\ndata: ${JSON.stringify(payload)}\n\n`);
  };
  const broadcast = (name, payload) => {
    const chunk = `event: ${name}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of clients) writeRaw(res, chunk);
  };

  const clock = () => ((Date.now() - compiled.startMs) / 1000) * speed;
  const tick = () => {
    const t = clock();
    // --ended: shortly after the last line the lead ends the swarm, and the board stays there.
    if (ended && !endShown && shown === compiled.timeline.length && t > compiled.end + 1.5) {
      endShown = true;
      snap = buildDemoSnapshot(compiled, compiled.end, { gen, version, ended: true });
      broadcast('snapshot', snap);
      log('demo: the swarm has ended; the board shows its end summary');
      return;
    }
    if (loop && !ended && t > compiled.end + (fx.hold ?? 8)) {
      gen += 1;
      compiled = compileFixture(fx, Date.now(), speed);
      shown = 0;
      snap = buildDemoSnapshot(compiled, 0, { gen, version });
      broadcast('snapshot', snap);
      log(`demo: replaying from the start (pass ${gen + 1})`);
      return;
    }
    let due = shown;
    while (due < compiled.timeline.length && compiled.timeline[due].at <= t) due++;
    if (due === shown) return;
    const fresh = compiled.timeline.slice(shown, due);
    shown = due;
    snap = buildDemoSnapshot(compiled, compiled.timeline[due - 1].at, { gen, version });
    for (const item of fresh) {
      const beat = beatFor(item.event, snap, gen);
      if (beat) broadcast('beat', beat);
    }
    broadcast('snapshot', snap);
  };
  const timer = setInterval(tick, 100);
  timer.unref?.();
  const ping = setInterval(() => {
    for (const res of clients) writeRaw(res, 'event: ping\ndata: {}\n\n');
  }, 15000);
  ping.unref?.();

  const server = createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const json = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    if (req.method !== 'GET') return json(403, { ok: false, error: 'This is a scripted demo replay: nothing here can be sent or changed. Run ./starling up to lead a real swarm.' });
    if (url.pathname === '/') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'",
      });
      return res.end(html);
    }
    if (url.pathname === '/new') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'",
      });
      return res.end('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Starling: new swarm</title>'
        + '<style>body{margin:0;padding:48px 24px;font:14px/1.5 system-ui,sans-serif;background:#f7f5f0;color:#1d1f24}main{max-width:520px;margin:0 auto;padding:24px;border:1px solid #ddd6c9;border-radius:14px;background:#fff}a{color:#1b6b5a;font-weight:600;text-decoration:none}code{padding:1px 5px;border-radius:4px;background:#f0ece3}</style></head>'
        + '<body><main><h1>Scripted demo replay</h1><p>This is a recorded replay of <code>./starling demo</code>: nothing runs and no new swarm can be launched here. Run <code>./starling new</code> or <code>./starling up</code> in a project folder to start a real swarm.</p>'
        + '<p><a href="/">← To the board</a> <span data-lang-switch></span></p></main><script type="module" src="/ui/i18n.mjs"></script></body></html>');
    }
    if (STATIC.has(url.pathname)) {
      const [file, mime] = STATIC.get(url.pathname);
      res.writeHead(200, { 'content-type': mime, 'cache-control': 'no-store' });
      return res.end(readFileSync(join(ROOT, file)));
    }
    if (url.pathname === '/api/health') return json(200, { ok: true, demo: true, pid: process.pid, cursor: snap.cursor });
    if (url.pathname === '/api/snapshot') {
      const want = (url.searchParams.get('swarm') || '').trim().toLowerCase();
      if (want && want !== snap.defaultSwarmId) return json(404, { ok: false, error: `Unknown swarm id: ${want}` });
      return json(200, snap);
    }
    if (url.pathname === '/api/models') return json(200, { demo: true, catalog: null });
    if (url.pathname === '/api/swarm-tabs') return json(200, { ok: true, swarmTabs: snap.swarmTabs, swarms: [{ id: snap.defaultSwarmId, label: fx.swarm.label, ended: snap.swarms[0].ended === true }] });
    if (url.pathname === '/api/stream') {
      req.setTimeout(0);
      req.socket?.setNoDelay?.(true);
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive' });
      clients.add(res);
      const onDrop = () => dropClient(res);
      req.on('close', onDrop);
      req.on('error', onDrop);
      res.on('close', onDrop);
      res.on('error', onDrop);
      return send(res, 'snapshot', snap);
    }
    return json(404, { ok: false, error: 'Not in the demo' });
  });

  const listen = p => new Promise((ok, fail) => {
    const onError = err => { server.off('listening', onListening); fail(err); };
    const onListening = () => { server.off('error', onError); ok(server.address().port); };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(p, '127.0.0.1');
  });
  let bound = null;
  for (let p = Number(port), tries = 0; bound === null; p++, tries++) {
    if (p === Number(livePort)) continue;
    try { bound = await listen(p); }
    catch (err) {
      if (err.code !== 'EADDRINUSE' || strictPort || tries >= 20 || Number(port) === 0) {
        clearInterval(timer); clearInterval(ping);
        throw err.code === 'EADDRINUSE' ? new Error(`port ${p} is in use; pass --port <free port>`) : err;
      }
    }
  }
  // The recording starts when someone can watch it.
  compiled = compileFixture(fx, Date.now(), speed);
  snap = buildDemoSnapshot(compiled, 0, { gen, version });
  const url = `http://127.0.0.1:${bound}/`;
  return {
    url,
    port: bound,
    close: () => new Promise(done => {
      clearInterval(timer); clearInterval(ping);
      for (const res of clients) { try { res.end(); } catch {} }
      clients.clear();
      server.closeAllConnections?.();
      server.close(() => done());
    }),
  };
}

function openBrowser(url) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
      : ['xdg-open', [url]];
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.on('error', () => console.log(`Open ${url} in your browser.`));
    child.unref();
  } catch {
    console.log(`Open ${url} in your browser.`);
  }
}

export const DEMO_USAGE = 'Usage: ./starling demo [--port <n>] [--speed <x>] [--no-open] [--once] [--ended]\n'
  + '  Port: --port, else STARLING_DEMO_PORT, else STARLING_PORT - 2 (default 4397); never the bridge\'s STARLING_PORT.';

/** `./starling demo [--port N] [--speed X] [--no-open] [--once] [--ended]` */
export async function runDemoCli(args = [], env = process.env) {
  const ports = demoPorts(env);
  let port = ports.port;
  let strictPort = ports.strict;
  let speed = 1;
  let open = true;
  let loop = true;
  let ended = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const value = () => {
      const v = a.includes('=') ? a.slice(a.indexOf('=') + 1) : args[++i];
      if (v === undefined || v === '') throw new Error(`${a.split('=')[0]} needs a value. ${DEMO_USAGE}`);
      return v;
    };
    if (a === '--no-open') open = false;
    else if (a === '--once') loop = false;
    else if (a === '--ended') ended = true;
    else if (a === '--port' || a.startsWith('--port=')) {
      port = Number(value());
      strictPort = true;
      if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`--port must be 0-65535. ${DEMO_USAGE}`);
    } else if (a === '--speed' || a.startsWith('--speed=')) speed = Number(value());
    else if (a === '-h' || a === '--help') { console.log(DEMO_USAGE); return; }
    else throw new Error(`Unknown demo option ${a}. ${DEMO_USAGE}`);
  }
  const demo = await startDemo({ port, speed, loop, ended, strictPort, livePort: ports.live, log: m => console.log(m) });
  console.log(`Starling demo: ${demo.url}${demo.port !== port ? ` (port ${port} was busy)` : ''}`);
  console.log(`A scripted demo replay (synthetic swarm, ~${Math.round(loadFixture().duration / speed)} s${ended ? ', then the swarm ends and shows its summary' : loop ? ', loops' : ''}). Nothing runs and nothing is sent. Ctrl-C to stop.`);
  if (open) openBrowser(demo.url);
  const stop = () => demo.close().then(() => process.exit(0));
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return demo;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runDemoCli(process.argv.slice(2)).catch(err => {
    console.error(`starling demo: ${err?.message || err}`);
    process.exit(1);
  });
}
