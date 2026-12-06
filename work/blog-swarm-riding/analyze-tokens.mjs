#!/usr/bin/env node
// Token spend of every Starling hcom bird, read from the harnesses' own records.
//
//   node work/blog-swarm-riding/analyze-tokens.mjs [--until <ISO time>] [--out <token-stats.json>]
//
// WHAT IT COUNTS
//   Birds:  every Claude Code or Codex session that the Starling hcom database knows as a bird,
//           with its native subagents. Sources, all read-only:
//             1. runtime/hcom-state/hcom.db `instances` (birds alive now)
//             2. `events` of type life/stopped: each carries a snapshot of the stopped bird
//                (name, tag, tool, session_id, transcript_path)
//             3. `events` of type status with a `session` id, session_bindings, process_bindings:
//                a bird's earlier sessions, looked up on disk by session id
//             4. transcripts on disk that open with the hcom marker "Your name: <tag>-<name>" for a
//                bird this database launched (a bird that stopped before hcom bound its transcript)
//   Leads:  Claude Code sessions that are not on the roster but ran Starling lead commands
//           (./starling up|dispatch|ams|work|end|spawn in at least MIN_LEAD_COMMANDS shell calls).
//           Reported apart from the birds: the session may also hold other work.
//   Retro:  Codex sessions started by `./starling end` to review a goal (cwd .worktrees/retro-*).
//
// WHAT IT DOES NOT COUNT
//   Antigravity sessions (no readable usage), ad hoc hcom identities (no transcript), birds whose
//   transcript is not on disk, and any session that is not a bird, a lead or a retro reviewer.
//
// NO DOUBLE COUNTING
//   A transcript is read once (rows are keyed by transcript path; hcom rows for native subagents
//   are dropped because the ledger reads them as children of their bird). Model calls are then
//   de-duplicated across ALL files by their API id (Claude message id, Codex response id), so a
//   resumed or forked session that copied earlier calls into a new file adds nothing.
//
// Tokens and categories come from bridge/token-usage.mjs (createTokenLedger), unchanged.

import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATEGORIES, createTokenLedger } from '../../bridge/token-usage.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const opt = name => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : null; };
const until = opt('--until') ? Date.parse(opt('--until')) : Date.now();
if (!Number.isFinite(until)) throw new Error('--until needs an ISO time');
const outPath = opt('--out') || join(here, 'token-stats.json');
const MIN_LEAD_COMMANDS = 3;
const LEAD_COMMAND = /(?:^|[\s;&|(])(?:\.\/|[^\s;&|]*\/)?starling\s+(?:up|dispatch|ams|work|end|spawn)\b/;
const claudeProjects = join(homedir(), '.claude', 'projects');
const codexSessions = join(homedir(), '.codex', 'sessions');

// What each swarm was for, from its goal in runtime/swarms.json and swarm-ends.json.
const KIND = {
  '(untagged)': 'Starling code', queue: 'Starling code', swarmend: 'Starling code', release: 'Starling code',
  manage: 'Starling code', tokens: 'Starling code', nida: 'Starling code', fable: 'Starling code', pelican: 'Starling code',
  swarmfilm: 'Film', 'swarmfilm-mend': 'Starling code', // the -mend bird fixed two Starling bugs during the film run
  council: 'Research and study', claudenote: 'Research and study', top100: 'Research and study',
  swarmblog: 'Writing', agentswarms: 'Writing', edit: 'Writing',
  mmof: 'Trading code (other repo)', mmofstrat: 'Trading code (other repo)',
  sedemo: 'Throwaway tests', sedemotwo: 'Throwaway tests', judgetmp: 'Throwaway tests', stoptest: 'Throwaway tests', captest: 'Throwaway tests',
};

// ---- 1. Recover the birds.

const db = new DatabaseSync(join(root, 'runtime', 'hcom-state', 'hcom.db'), { readOnly: true });
const events = { first: null, last: null };
{
  const r = db.prepare('select min(timestamp) a, max(timestamp) b, count(*) n from events').get();
  Object.assign(events, { first: r.a, last: r.b, count: r.n });
}
const windowStart = Date.parse(events.first);

const candidates = []; // { name, tag, tool, session_id, transcript_path, parent_name, source }
for (const r of db.prepare('select name, tool, tag, session_id, transcript_path, parent_name from instances').all()) {
  candidates.push({ ...r, tag: r.tag || '', source: 'instances' });
}
const launched = new Map(); // full name -> { tag, name, tool }
for (const e of db.prepare("select data from events where type = 'life'").all()) {
  const d = JSON.parse(e.data);
  if (d.action === 'batch_launched') {
    for (const name of d.instances || []) launched.set(d.tag ? `${d.tag}-${name}` : name, { tag: d.tag || '', name, tool: d.tool });
  }
}
const stopReasons = new Map();
for (const e of db.prepare("select instance, timestamp, data from events where type = 'life' and json_extract(data, '$.action') = 'stopped'").all()) {
  const d = JSON.parse(e.data);
  const s = d.snapshot || {};
  const row = { name: s.name || e.instance, tool: s.tool || 'claude', tag: s.tag || '', session_id: s.session_id || '',
    transcript_path: s.transcript_path || '', parent_name: s.parent_name || '', source: 'stopped-snapshot' };
  candidates.push(row);
  stopReasons.set(`${row.tag}|${row.name}`, `${d.by || '?'}: ${d.reason || '?'}`);
}
const tagOf = new Map(); // base name -> [{ tag, tool }]
for (const c of candidates) if (!c.parent_name) tagOf.set(c.name, [...(tagOf.get(c.name) || []), { tag: c.tag, tool: c.tool }]);
for (const l of launched.values()) tagOf.set(l.name, [...(tagOf.get(l.name) || []), { tag: l.tag, tool: l.tool }]);

// Session ids the database tied to a bird name (a bird keeps its name across sessions).
const sessionName = new Map();
for (const e of db.prepare("select instance, json_extract(data, '$.session') sid from events where type = 'status' and json_extract(data, '$.session') is not null").all()) {
  if (e.sid) sessionName.set(e.sid, e.instance);
}
for (const b of db.prepare('select session_id, instance_name from session_bindings').all()) sessionName.set(b.session_id, b.instance_name);
for (const b of db.prepare('select session_id, instance_name from process_bindings').all()) if (b.session_id) sessionName.set(b.session_id, b.instance_name);

// Messages, for roles: which bird was asked to do what.
const messages = db.prepare("select id, timestamp, data from events where type = 'message'").all().map(e => {
  const d = JSON.parse(e.data);
  return { id: e.id, ts: Date.parse(e.timestamp), from: d.from, to: d.delivered_to || [], intent: d.intent, text: String(d.text || '') };
});
const antigravityBirds = new Set(candidates.filter(c => c.tool === 'antigravity').map(c => `${c.tag}|${c.name}`));
const adhocIdentities = new Set(candidates.filter(c => c.tool === 'adhoc').map(c => c.name));
db.close();

const swarmsRegistry = (() => { try { return JSON.parse(readFileSync(join(root, 'runtime', 'swarms.json'), 'utf8')).swarms || {}; } catch { return {}; } })();

// Every transcript on disk that could belong to the window.
const head = (path, bytes) => {
  let fd;
  try { fd = openSync(path, 'r'); const b = Buffer.alloc(bytes); return b.toString('utf8', 0, readSync(fd, b, 0, bytes, 0)); } catch { return ''; } finally { if (fd !== undefined) closeSync(fd); }
};
const claudeFiles = new Map(); // session id -> path
for (const project of existsSync(claudeProjects) ? readdirSync(claudeProjects) : []) {
  let names;
  try { names = readdirSync(join(claudeProjects, project)); } catch { continue; }
  for (const n of names) {
    if (!n.endsWith('.jsonl')) continue;
    const path = join(claudeProjects, project, n);
    try { if (statSync(path).mtimeMs >= windowStart) claudeFiles.set(n.slice(0, -6), path); } catch {}
  }
}
const codexFiles = []; // { path, id, parent, cwd, marker }
{
  const walk = dir => {
    let names;
    try { names = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const n of names) {
      const path = join(dir, n.name);
      if (n.isDirectory()) walk(path);
      else if (n.name.endsWith('.jsonl')) {
        try { if (statSync(path).mtimeMs < windowStart) continue; } catch { continue; }
        const text = head(path, 600_000);
        let meta = {};
        try { meta = JSON.parse(text.split('\n')[0]).payload || {}; } catch {}
        codexFiles.push({ path, id: meta.id || meta.session_id || null, parent: meta.source?.subagent?.thread_spawn?.parent_thread_id || null,
          cwd: meta.cwd || '', marker: /Your name: ([A-Za-z0-9_-]+)/.exec(text)?.[1] || null });
      }
    }
  };
  walk(codexSessions);
}

const birds = new Map(); // transcript path -> row
const unknown = []; // birds that cannot be read
const addBird = (row, how) => {
  if (!row.transcript_path || birds.has(row.transcript_path)) return false;
  birds.set(row.transcript_path, { name: row.name, tool: row.tool, tag: row.tag || '', session_id: row.session_id || null,
    transcript_path: row.transcript_path, recovered: how });
  return true;
};
let droppedSubagentRows = 0;
for (const c of candidates) {
  if (c.tool !== 'claude' && c.tool !== 'codex') continue;
  if (c.parent_name || /\/subagents\//.test(c.transcript_path)) { droppedSubagentRows++; continue; }
  if (!c.transcript_path) continue;
  if (!existsSync(c.transcript_path)) {
    if (!unknown.some(u => u.transcript_path === c.transcript_path)) {
      unknown.push({ swarm: c.tag || '(untagged)', name: c.name, tool: c.tool, transcript_path: c.transcript_path,
        reason: 'transcript file not on disk', stopped: stopReasons.get(`${c.tag}|${c.name}`) || null });
    }
    continue;
  }
  addBird(c, c.source);
}
const pickTag = (name, tool) => {
  const options = (tagOf.get(name) || []).filter(o => !tool || o.tool === tool);
  const tags = [...new Set(options.map(o => o.tag))];
  return tags.length === 1 ? tags[0] : null;
};
// Earlier sessions of a bird, by session id.
for (const [sid, name] of sessionName) {
  const claudePath = claudeFiles.get(sid);
  const codex = codexFiles.find(f => f.id === sid && !f.parent);
  const path = claudePath || codex?.path;
  if (!path || birds.has(path)) continue;
  const tool = claudePath ? 'claude' : 'codex';
  const tag = pickTag(name, tool);
  if (tag === null) continue; // the name was used in more than one swarm: the marker pass below decides
  addBird({ name, tool, tag, session_id: sid, transcript_path: path }, 'session-id');
}
// Transcripts that open with this database's bird name.
const byMarker = (path, tool, sid, marker) => {
  if (!marker || birds.has(path)) return;
  const known = launched.get(marker);
  if (!known || known.tool !== tool) return;
  addBird({ name: known.name, tool, tag: known.tag, session_id: sid, transcript_path: path }, 'hcom-marker');
};
for (const [sid, path] of claudeFiles) {
  if (birds.has(path)) continue;
  const text = head(path, 400_000);
  if (/HCOM SESSION/.test(text)) byMarker(path, 'claude', sid, /Your name: ([A-Za-z0-9_-]+)/.exec(text)?.[1]);
}
for (const f of codexFiles) if (!f.parent) byMarker(f.path, 'codex', f.id, f.marker);

// A Codex bird whose rollout is a native child of another bird would be read twice: drop it.
const birdCodexIds = new Set([...birds.values()].filter(b => b.tool === 'codex').map(b => codexFiles.find(f => f.path === b.transcript_path)?.id).filter(Boolean));
for (const [path, b] of birds) {
  const f = b.tool === 'codex' && codexFiles.find(x => x.path === path);
  if (f?.parent && birdCodexIds.has(f.parent)) birds.delete(path);
}

// ---- 2. Leads and retro reviewers (reported apart).

const birdPaths = new Set(birds.keys());
const leads = [];
for (const [sid, path] of claudeFiles) {
  if (birdPaths.has(path)) continue;
  let commands = 0;
  let text;
  try { text = readFileSync(path, 'utf8'); } catch { continue; }
  if (!text.includes('starling')) continue;
  for (const line of text.split('\n')) {
    if (!line.includes('"type":"assistant"') || !line.includes('"Bash"') || !line.includes('starling')) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    for (const c of entry.message?.content || []) {
      if (c?.type === 'tool_use' && c.name === 'Bash' && LEAD_COMMAND.test(String(c.input?.command || ''))) commands++;
    }
  }
  if (commands >= MIN_LEAD_COMMANDS) leads.push({ name: `lead-${sid.slice(0, 8)}`, tool: 'claude', tag: '', session_id: sid, transcript_path: path, leadCommands: commands });
}
const retro = codexFiles.filter(f => !f.parent && !birdPaths.has(f.path) && /\/\.worktrees\/retro-/.test(f.cwd))
  .map(f => ({ name: `retro-${/retro-([a-z0-9-]+?)-[0-9a-f]{12}/.exec(f.cwd)?.[1] || 'review'}-${String(f.id).slice(-6)}`, tool: 'codex', tag: '', session_id: f.id, transcript_path: f.path }));
const otherCodex = codexFiles.filter(f => !f.parent && !birdPaths.has(f.path) && !retro.some(r => r.transcript_path === f.path));

// ---- 3. Read usage.

const ledger = createTokenLedger({ now: () => Date.now() });
const allRows = [...birds.values(), ...leads, ...retro];
ledger.refresh(allRows);

const seen = new Set();
let duplicateCalls = 0;
let afterCutoff = 0;
const zero = () => Object.fromEntries(CATEGORIES.map(c => [c, 0]));
const blank = () => ({ calls: 0, tokens: 0, parts: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }, tokensByCategory: zero(), outputByCategory: zero(), callsByCategory: zero() });
const add = (agg, t) => {
  agg.calls++;
  agg.tokens += t.tokens;
  for (const k of Object.keys(agg.parts)) agg.parts[k] += t.parts[k];
  agg.tokensByCategory[t.category] += t.tokens;
  agg.outputByCategory[t.category] += t.parts.output;
  agg.callsByCategory[t.category]++;
};
// De-duplicate by API id across every file; calls with no API id (old Codex rollouts) stay per session.
const collect = (row, { from = -Infinity } = {}) => {
  const turns = [];
  for (const t of ledger.turnsFor(row)) {
    const [harness, , ...rest] = t.turnId.split(':');
    const id = rest.join(':');
    const key = /^L\d+$/.test(id) ? t.turnId : `${harness}:${id}`;
    if (seen.has(key)) { duplicateCalls++; continue; }
    const ts = t.ts ? Date.parse(t.ts) : NaN;
    if (Number.isFinite(ts) && (ts > until || ts < from)) { if (ts > until) afterCutoff++; continue; }
    seen.add(key);
    turns.push({ ...t, ms: ts });
  }
  return turns;
};

const birdStats = [];
for (const row of birds.values()) {
  const usage = ledger.usageFor(row);
  if (!usage || usage.unknown) {
    unknown.push({ swarm: row.tag || '(untagged)', name: row.name, tool: row.tool, transcript_path: row.transcript_path, reason: usage?.reason || 'not read' });
    continue;
  }
  const turns = collect(row);
  const own = blank();
  const sub = blank();
  const children = new Map();
  for (const t of turns) {
    add(t.child ? sub : own, t);
    if (t.child) {
      if (!children.has(t.sessionId)) children.set(t.sessionId, { name: t.child, ...blank() });
      add(children.get(t.sessionId), t);
    }
  }
  const times = turns.map(t => t.ms).filter(Number.isFinite);
  birdStats.push({ swarm: row.tag || '(untagged)', kind: KIND[row.tag || '(untagged)'] || 'Other', name: row.name, harness: row.tool,
    sessionId: row.session_id, recovered: row.recovered, first: times.length ? new Date(Math.min(...times)).toISOString() : null,
    last: times.length ? new Date(Math.max(...times)).toISOString() : null, own, subagents: sub, subagentCount: children.size,
    subagentList: [...children.values()].map(c => ({ name: c.name, calls: c.calls, tokens: c.tokens, output: c.parts.output })), turns });
}

// ---- 4. Roles, from the journal: what each bird was asked to do and what it sent back.
// outside judge: sent at least 3 VERDICT/OBJECTION messages, and at least one for every two requests it got.
// judged and built: sent a verdict or got a [phase: judge] request, but mostly did other work.
// explorer: got [phase: explore] requests and no [phase: prove] one.  builder: every other bird that got requests.
// no requests: nothing was addressed to it in its lifetime.
for (const b of birdStats) {
  const from = b.first ? Date.parse(b.first) - 600_000 : -Infinity;
  const to = b.last ? Date.parse(b.last) + 600_000 : Infinity;
  const mine = messages.filter(m => m.ts >= from && m.ts <= to);
  const got = mine.filter(m => m.to.includes(b.name) && m.intent === 'request');
  const n = re => got.filter(m => re.test(m.text)).length;
  const judge = n(/\[phase:\s*judge\]/i);
  const explore = n(/\[phase:\s*explore\]/i);
  const prove = n(/\[phase:\s*(?:prove|build)\]/i);
  const plain = got.length - judge - explore - prove;
  b.requests = { total: got.length, judge, explore, prove, plain };
  b.verdictsSent = mine.filter(m => m.from === b.name && /(?:^|\n)\s*(?:VERDICT|OBJECTION)\s*:/.test(m.text)).length;
  b.role = !got.length ? 'no requests'
    : b.verdictsSent >= 3 && b.verdictsSent * 2 >= got.length ? 'outside judge'
      : b.verdictsSent || judge ? 'judged and built'
        : explore && !prove ? 'explorer'
          : 'builder';
}

// ---- 5. Aggregate.

const group = (items, keyOf, pick) => {
  const out = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (!out.has(key)) out.set(key, { key, birds: 0, subagents: 0, ...blank() });
    const g = out.get(key);
    g.birds++;
    g.subagents += item.subagentCount;
    for (const t of item.turns) if (!pick || pick(t)) add(g, t);
  }
  return [...out.values()].sort((a, b) => b.tokens - a.tokens);
};
const allTurns = birdStats.flatMap(b => b.turns);
const total = blank();
for (const t of allTurns) add(total, t);
const outer = blank();
const subagent = blank();
for (const t of allTurns) add(t.child ? subagent : outer, t);
const byHarness = group(birdStats, b => b.harness);
const bySwarm = group(birdStats, b => b.swarm).map(g => ({ ...g, kind: KIND[g.key] || 'Other',
  first: birdStats.filter(b => b.swarm === g.key && b.first).map(b => b.first).sort()[0] || null,
  last: birdStats.filter(b => b.swarm === g.key && b.last).map(b => b.last).sort().at(-1) || null }));
const byKind = group(birdStats, b => b.kind);
const byRole = group(birdStats, b => b.role);
const byDay = new Map();
for (const t of allTurns) {
  const day = Number.isFinite(t.ms) ? new Date(t.ms).toISOString().slice(0, 10) : 'no timestamp';
  if (!byDay.has(day)) byDay.set(day, blank());
  add(byDay.get(day), t);
}
const times = allTurns.map(t => t.ms).filter(Number.isFinite);

// Harness x level (outer bird or native subagent).
const byHarnessLevel = {};
for (const t of allTurns) {
  const key = `${t.harness} ${t.child ? 'native subagent' : 'outer bird'}`;
  add(byHarnessLevel[key] ||= blank(), t);
}
// Which clause of the rule fired, so "communication" and "other" can be opened up.
const byRule = {};
for (const t of allTurns) {
  const r = byRule[t.rule] ||= { category: t.category, calls: 0, tokens: 0, output: 0 };
  r.calls++; r.tokens += t.tokens; r.output += t.parts.output;
}
// How the context grows over a bird's life: its own calls in time order, cut into four equal parts.
const growth = [0, 1, 2, 3].map(() => ({ calls: 0, tokens: 0, output: 0 }));
for (const b of birdStats) {
  const own = b.turns.filter(t => !t.child && Number.isFinite(t.ms)).sort((x, y) => x.ms - y.ms);
  if (own.length < 40) continue; // short-lived birds have no life to cut into quarters
  own.forEach((t, i) => { const q = growth[Math.min(3, Math.floor(4 * i / own.length))]; q.calls++; q.tokens += t.tokens; q.output += t.parts.output; });
}
const contextGrowth = { birdsWithAtLeast40Calls: birdStats.filter(b => b.turns.filter(t => !t.child && Number.isFinite(t.ms)).length >= 40).length,
  quarters: growth.map((q, i) => ({ quarter: i + 1, calls: q.calls, meanTokensPerCall: Math.round(q.tokens / q.calls), meanOutputPerCall: Math.round(q.output / q.calls) })) };
// How concentrated the spend is.
const birdTotals = birdStats.map(b => ({ swarm: b.swarm, name: b.name, tokens: b.turns.reduce((n, t) => n + t.tokens, 0), calls: b.turns.length })).sort((a, b) => b.tokens - a.tokens);
const share = n => birdTotals.slice(0, n).reduce((x, b) => x + b.tokens, 0) / total.tokens;
const concentration = { top5Share: share(5), top10Share: share(10), top20Share: share(20), medianBirdTokens: birdTotals[Math.floor(birdTotals.length / 2)]?.tokens || 0,
  birdsUnder1M: birdTotals.filter(b => b.tokens < 1e6).length, birdsOver50M: birdTotals.filter(b => b.tokens > 50e6).length };
// The ledger's own totals for the same rows, before de-duplication and the cutoff.
let ledgerTotal = 0;
for (const row of birds.values()) { const u = ledger.usageFor(row); if (u && !u.unknown) ledgerTotal += u.total + u.children.reduce((n, c) => n + c.total, 0); }

const side = (rows, from) => rows.map(row => {
  const usage = ledger.usageFor(row);
  const agg = blank();
  const turns = usage && !usage.unknown ? collect(row, { from }) : [];
  for (const t of turns) add(agg, t);
  const ms = turns.map(t => t.ms).filter(Number.isFinite);
  return { name: row.name, sessionId: row.session_id, ...(row.leadCommands ? { leadCommands: row.leadCommands } : {}),
    first: ms.length ? new Date(Math.min(...ms)).toISOString() : null, last: ms.length ? new Date(Math.max(...ms)).toISOString() : null, ...agg };
});
const leadStats = side(leads, windowStart);
const retroStats = side(retro, windowStart);
const sum = list => { const agg = blank(); for (const x of list) { agg.calls += x.calls; agg.tokens += x.tokens; for (const k of Object.keys(agg.parts)) agg.parts[k] += x.parts[k]; for (const c of CATEGORIES) { agg.tokensByCategory[c] += x.tokensByCategory[c]; agg.outputByCategory[c] += x.outputByCategory[c]; agg.callsByCategory[c] += x.callsByCategory[c]; } } return agg; };

// Self-check: the pieces add up to the whole.
const check = total.parts.input + total.parts.cacheRead + total.parts.cacheWrite + total.parts.output;
const codexTotal = byHarness.find(h => h.key === 'codex');
if (bySwarm.reduce((n, s) => n + s.tokens, 0) !== total.tokens || outer.tokens + subagent.tokens !== total.tokens) throw new Error('aggregates do not add up');

const slim = b => { const { turns, ...rest } = b; return rest; };
const stats = {
  generatedAt: new Date().toISOString(),
  cutoff: new Date(until).toISOString(),
  method: 'bridge/token-usage.mjs createTokenLedger; see the header of analyze-tokens.mjs',
  ledgerSha256: createHash('sha256').update(readFileSync(join(root, 'bridge', 'token-usage.mjs'))).digest('hex'),
  scope: {
    hcomEvents: { first: events.first, last: events.last, count: events.count },
    firstCall: times.length ? new Date(Math.min(...times)).toISOString() : null,
    lastCall: times.length ? new Date(Math.max(...times)).toISOString() : null,
    swarms: bySwarm.length,
    birds: birdStats.length,
    birdsByHarness: Object.fromEntries(byHarness.map(h => [h.key, h.birds])),
    nativeSubagents: birdStats.reduce((n, b) => n + b.subagentCount, 0),
    nativeSubagentsByHarness: Object.fromEntries(byHarness.map(h => [h.key, h.subagents])),
    recoveredBy: birdStats.reduce((m, b) => ({ ...m, [b.recovered]: (m[b.recovered] || 0) + 1 }), {}),
    notCounted: {
      antigravityBirds: [...antigravityBirds],
      antigravityLeads: Object.entries(swarmsRegistry).filter(([, s]) => s.lead?.provider === 'Antigravity').map(([id, s]) => `${id}: ${s.lead.handle}`),
      adhocIdentities: adhocIdentities.size,
      birdsWithoutReadableTranscript: unknown,
      otherCodexSessionsInWindow: otherCodex.map(f => ({ cwd: f.cwd, file: f.path.split('/sessions/')[1] })),
      hcomSubagentRowsFoldedIntoTheirBird: droppedSubagentRows,
    },
    dedup: { duplicateCallsDropped: duplicateCalls, callsAfterCutoffDropped: afterCutoff, distinctCalls: seen.size },
    checks: { sumOfParts: check, total: total.tokens, ledgerTotalBeforeDedupAndCutoff: ledgerTotal, removedByDedupAndCutoff: ledgerTotal - total.tokens, codexTokens: codexTotal?.tokens || 0 },
  },
  total,
  outerBirds: outer,
  nativeSubagents: subagent,
  byHarness,
  byHarnessLevel,
  byRule: Object.fromEntries(Object.entries(byRule).sort((a, b) => b[1].tokens - a[1].tokens)),
  contextGrowth,
  concentration,
  perCall: { meanTokens: Math.round(total.tokens / total.calls), meanOutput: Math.round(total.parts.output / total.calls), tokensReadPerTokenGenerated: Math.round((total.tokens - total.parts.output) / total.parts.output) },
  byKind,
  bySwarm,
  byRole,
  byDay: Object.fromEntries([...byDay].sort()),
  birds: birdStats.map(slim).sort((a, b) => (b.own.tokens + b.subagents.tokens) - (a.own.tokens + a.subagents.tokens)),
  swarmblog: birdStats.filter(b => b.swarm === 'swarmblog').map(slim),
  leadSessions: { rule: `Claude Code session not on the roster with >= ${MIN_LEAD_COMMANDS} ./starling up|dispatch|ams|work|end|spawn shell calls; calls from ${events.first} on`, total: sum(leadStats), sessions: leadStats },
  retroReviewers: { rule: 'Codex session whose cwd is a .worktrees/retro-* tree', total: sum(retroStats), sessions: retroStats },
};
writeFileSync(outPath, JSON.stringify(stats, null, 2) + '\n');

// ---- 6. A readable summary on stdout.

const M = n => (n / 1e6).toFixed(2) + 'M';
const pct = (n, d) => d ? (100 * n / d).toFixed(1) + '%' : '-';
const line = (label, a) => `${label.padEnd(30)} ${String(a.calls).padStart(7)} calls ${M(a.tokens).padStart(10)} total ${M(a.parts.output).padStart(8)} out  cacheRead ${pct(a.parts.cacheRead, a.tokens).padStart(6)}`;
const cats = a => CATEGORIES.map(c => `${c} ${pct(a.tokensByCategory[c], a.tokens)}/${pct(a.outputByCategory[c], a.parts.output)}/${pct(a.callsByCategory[c], a.calls)}`).join('  ');
console.log(`cutoff ${stats.cutoff}  calls ${stats.scope.firstCall} .. ${stats.scope.lastCall}`);
console.log(`swarms ${stats.scope.swarms}  birds ${stats.scope.birds} ${JSON.stringify(stats.scope.birdsByHarness)}  native subagents ${stats.scope.nativeSubagents} ${JSON.stringify(stats.scope.nativeSubagentsByHarness)}`);
console.log(`recovered by ${JSON.stringify(stats.scope.recoveredBy)}  duplicates dropped ${duplicateCalls}  unreadable ${unknown.length}`);
console.log(line('ALL BIRDS', total));
console.log(`  parts: fresh input ${M(total.parts.input)} (${pct(total.parts.input, total.tokens)})  cache write ${M(total.parts.cacheWrite)} (${pct(total.parts.cacheWrite, total.tokens)})  cache read ${M(total.parts.cacheRead)} (${pct(total.parts.cacheRead, total.tokens)})  output ${M(total.parts.output)} (${pct(total.parts.output, total.tokens)})`);
console.log(`  categories (share of total / of output / of calls): ${cats(total)}`);
console.log(line('outer birds', outer)); console.log(`  ${cats(outer)}`);
console.log(line('native subagents', subagent)); console.log(`  ${cats(subagent)}`);
for (const [title, list] of [['BY HARNESS', byHarness], ['BY KIND', byKind], ['BY SWARM', bySwarm], ['BY ROLE', byRole]]) {
  console.log(`\n${title}`);
  for (const g of list) { console.log(line(`${g.key} (${g.birds}b+${g.subagents}s)`, g)); console.log(`  ${cats(g)}`); }
}
console.log('\nHARNESS x LEVEL'); for (const [k, a] of Object.entries(byHarnessLevel)) console.log(line(k, a), ` mean/call ${Math.round(a.tokens / a.calls)} out/call ${Math.round(a.parts.output / a.calls)}`);
console.log('\nRULES (top 14)'); for (const [k, r] of Object.entries(stats.byRule).slice(0, 14)) console.log(`${k.padEnd(26)} ${r.category.padEnd(14)} ${String(r.calls).padStart(6)} calls ${pct(r.tokens, total.tokens).padStart(6)} of total ${pct(r.output, total.parts.output).padStart(6)} of output`);
console.log('\nCONTEXT GROWTH', JSON.stringify(contextGrowth));
console.log('CONCENTRATION', JSON.stringify(concentration), 'PER CALL', JSON.stringify(stats.perCall));
console.log('CHECKS', JSON.stringify(stats.scope.checks));
console.log('\nSWARMBLOG');
for (const b of stats.swarmblog) console.log(line(`${b.name} ${b.harness} ${b.role}`, sum([b.own, b.subagents])), `subagents ${b.subagentCount}`);
console.log('\nLEADS (apart)'); console.log(line('lead sessions', stats.leadSessions.total)); for (const l of leadStats) console.log(line(`  ${l.name} (${l.leadCommands} cmds)`, l));
console.log('\nRETRO (apart)'); console.log(line('retro reviewers', stats.retroReviewers.total));
console.log(`\nwrote ${outPath}`);
