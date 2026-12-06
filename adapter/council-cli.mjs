// `./starling ams review` — CLI side of the blind cross-review (logic in adapter/council.mjs).
//
//   ./starling ams review @r1 @r2 [@r3] --thread <explore-thread> [--check "<finished means>"]
//                         [--quorum N] [--swarm id] [--force] [--seed N] [--as handle]
//   ./starling ams review status --thread <explore-thread> [--swarm id] [--json]
//   ./starling ams review decide --thread <explore-thread> [--swarm id] [--as handle] -- "CHOSEN: B [OVERRIDE: why]"
//
// The record lives in runtime/council/<swarm>--<thread>.json and is the only place the
// label -> author mapping is kept. `status` prints labels only until `decide` has been recorded.

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { randomInt } from 'node:crypto';
import { isAbsolute, join, relative, resolve } from 'node:path';
import {
  buildReviewPrompt, collectCandidates, collectReplies, createReview, decide, revealMap, seededRng, stageView, tally,
} from './council.mjs';
import { harnessKind } from './judge-panel.mjs';

const threadPattern = /^[\w.:-]{1,64}$/;
const cryptoRng = () => randomInt(0, 2 ** 32) / 2 ** 32;
const MAX_ARTIFACT_CHARS = 20000;

export function councilDir(runtimeDir) { return join(runtimeDir, 'council'); }
export function recordPath(runtimeDir, swarm, thread) {
  return join(councilDir(runtimeDir), `${swarm || 'starling'}--${thread}.json`);
}

export function readRecord(runtimeDir, swarm, thread) {
  const p = recordPath(runtimeDir, swarm, thread);
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
}

export function writeRecord(runtimeDir, record) {
  mkdirSync(councilDir(runtimeDir), { recursive: true });
  const p = recordPath(runtimeDir, record.swarm, record.thread);
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(record, null, 2) + '\n', { mode: 0o600 });
  renameSync(tmp, p);
  return p;
}

/** Every review record of one swarm with its board view, for the bridge snapshot (`stage.council`). */
export function councilViews(runtimeDir, swarm, events = []) {
  const dir = councilDir(runtimeDir);
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir)) {
    if (!name.startsWith(`${swarm}--`) || !name.endsWith('.json')) continue;
    try {
      const record = JSON.parse(readFileSync(join(dir, name), 'utf8'));
      out.push(stageView(record, tally(record, collectReplies(record, events))));
    } catch {}
  }
  return out;
}

/** Append the candidate's artifact file when it sits inside the repo. */
function withArtifact(root, cand) {
  if (!cand.artifact) return cand.text;
  const p = isAbsolute(cand.artifact) ? cand.artifact : resolve(root, cand.artifact);
  const rel = relative(root, p);
  if (rel.startsWith('..') || isAbsolute(rel) || !existsSync(p)) return cand.text;
  try {
    const body = readFileSync(p, 'utf8');
    const cut = body.length > MAX_ARTIFACT_CHARS ? body.slice(0, MAX_ARTIFACT_CHARS) + '\n[… truncated]' : body;
    return `${cand.text}\n\n--- attached document ---\n${cut}`;
  } catch {
    return cand.text;
  }
}

function parseArgs(args) {
  const out = { targets: [], thread: '', check: '', quorum: 0, swarm: '', force: false, seed: null, as: '', json: false, body: '' };
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const t = args[i];
    if (t === '--') { out.body = args.slice(i + 1).join(' ').trim(); break; }
    if (t.startsWith('@')) out.targets.push(...t.slice(1).split(',').map(s => s.trim().toLowerCase()).filter(Boolean));
    else if (t === '--thread') out.thread = String(args[++i] || '').replace(/^#/, '');
    else if (t === '--check') out.check = args[++i] || '';
    else if (t === '--quorum') out.quorum = Number(args[++i] || 0);
    else if (t === '--swarm') out.swarm = args[++i] || '';
    else if (t === '--seed') out.seed = Number(args[++i]);
    else if (t === '--as' || t === '--from') out.as = String(args[++i] || '').replace(/^@/, '');
    else if (t === '--force') out.force = true;
    else if (t === '--json') out.json = true;
    else rest.push(t);
  }
  out.sub = rest[0] || '';
  return out;
}

function printTally(record, result) {
  const reveal = revealMap(record);
  console.log(`=== Blind review #${record.thread} (replies on #${record.reviewThread}) ===`);
  console.log(`  Reviews: ${result.parsedCount}/${record.reviewers.length} readable, quorum ${record.quorum} ${result.quorumMet ? 'met' : 'NOT met'}`
    + (result.missing.length ? ` · missing: ${result.missing.map(h => '@' + h).join(', ')}` : '')
    + (result.unparsed.length ? ` · UNPARSED: ${result.unparsed.map(h => '@' + h).join(', ')}` : ''));
  for (const a of result.aggregate) {
    const who = reveal ? ` (@${reveal[a.id]})` : '';
    console.log(`  ${a.id}${who}: mean rank ${a.meanRank ?? '—'} (${a.votes} votes, ex-self ${a.meanRankExSelf ?? '—'}) · claims ${a.falseClaims} FALSE / ${a.holdsClaims} HOLDS`);
  }
  for (const r of result.reviews) {
    const parsed = r.parsed ? r.parsed.join(' > ') : r.state === 'missing' ? 'no reply yet' : `UNPARSED (${r.error})`;
    const self = 'selfRank' in r && r.selfRank != null ? ` · ranked own candidate #${r.selfRank}` : '';
    console.log(`  @${r.reviewer}: parsed as ${parsed}${self}`);
  }
  if (record.decision) {
    console.log(`  Decision: CHOSEN ${record.decision.chosen}${record.decision.override ? ` · OVERRIDE: ${record.decision.override}` : ' · with the panel'} (by @${record.decision.by || '?'})`);
  } else {
    console.log(`  Next: ./starling ams review decide --thread ${record.thread}${record.swarm && record.swarm !== 'starling' ? ` --swarm ${record.swarm}` : ''} -- "CHOSEN: ${result.leaders[0] || '<id>'}"`);
  }
}

/**
 * deps: { ROOT, RUNTIME_DIR, runFastSend, loadScopedSwarmAmsContext, resolveSenderIdentity }
 */
export async function cmdReview(args, deps) {
  const a = parseArgs(args);
  if (!a.thread || !threadPattern.test(a.thread)) {
    throw new Error('Usage: ./starling ams review @r1 @r2 --thread <explore-thread> [--check "..."] [--quorum N] | status --thread <t> | decide --thread <t> -- "CHOSEN: <id>"');
  }
  const ctx = await deps.loadScopedSwarmAmsContext(a.swarm);
  const swarm = ctx.effectiveSwarmId || 'starling';
  const events = ctx.scopedEvents || [];

  if (a.sub === 'status' || a.sub === 'decide') {
    const record = readRecord(deps.RUNTIME_DIR, swarm, a.thread);
    if (!record) throw new Error(`No blind review for #${a.thread} in swarm '${swarm}'. Start one with ./starling ams review @r1 @r2 --thread ${a.thread}`);
    const result = tally(record, collectReplies(record, events));
    if (a.sub === 'status') {
      if (a.json) console.log(JSON.stringify({ ok: true, view: stageView(record, result) }, null, 2));
      else printTally(record, result);
      return;
    }
    const by = deps.resolveSenderIdentity(a.as) || 'operator';
    const d = decide(record, result, a.body, { by });
    if (!d.ok) throw new Error(`AMS Review Decision Error: ${d.error}`);
    writeRecord(deps.RUNTIME_DIR, d.record);
    console.log(JSON.stringify({ ok: true, amsPhase: 'review', action: 'decide', thread: a.thread, decision: d.record.decision, reveal: d.reveal }, null, 2));
    return;
  }

  if (a.sub) throw new Error(`Unknown ams review subcommand: ${a.sub} (expected status | decide, or @reviewers to start)`);
  if (!a.targets.length) throw new Error('Name the reviewers: ./starling ams review @r1 @r2 --thread <t>');
  const existing = readRecord(deps.RUNTIME_DIR, swarm, a.thread);
  if (existing && !a.force) throw new Error(`A blind review for #${a.thread} already exists (${existing.createdAt}). Pass --force to start a new one.`);

  const found = collectCandidates(events, a.thread);
  if (found.length < 2) throw new Error(`Blind review needs at least 2 CANDIDATE: replies on #${a.thread}; found ${found.length}.`);
  // The harness a handle runs on, or null when its roster row names none (ad-hoc session, colour variant):
  // unknown is never "another harness".
  const toolOf = h => { const row = ctx.outerByHandle?.get(h); return harnessKind(row?.tool) || harnessKind(row?.provider); };
  const candidates = found.map(c => ({ ...c, tool: toolOf(c.author), body: withArtifact(deps.ROOT, c) }));

  // Every candidate needs at least one reviewer from another harness than its author (when known).
  const sameHarnessOnly = candidates.filter(c => c.tool && !a.targets.some(r => toolOf(r) && toolOf(r) !== c.tool)).map(c => c.author);
  if (sameHarnessOnly.length && !a.force) {
    throw new Error(`AMS Review Error: no reviewer from another harness for the candidate(s) of ${sameHarnessOnly.map(h => '@' + h).join(', ')}. Add one, or pass --force.`);
  }
  const reviewThread = `${a.thread}-review`.slice(0, 64);
  const record = createReview({
    thread: a.thread, reviewThread, candidates, reviewers: a.targets, check: a.check, swarm,
    quorum: a.quorum, rng: Number.isFinite(a.seed) && a.seed !== null ? seededRng(a.seed) : cryptoRng,
  });
  // Each reviewer is dispatched alone with its own order; the record is saved after every send
  // so a failed send leaves an accurate record of who was asked.
  const dispatches = [];
  for (const r of record.reviewers) {
    const receipt = await deps.runFastSend({
      targets: [r.handle], thread: reviewThread, intent: 'request', body: buildReviewPrompt(record, r.handle), explicitAs: a.as,
    });
    const id = Number(receipt?.event_id ?? receipt?.eventId);
    r.dispatchId = Number.isFinite(id) ? id : null;
    dispatches.push({ reviewer: r.handle, eventId: r.dispatchId });
    writeRecord(deps.RUNTIME_DIR, record);
  }
  console.log(JSON.stringify({
    ok: true, amsPhase: 'review', topology: 'blind', thread: a.thread, reviewThread, swarm,
    candidates: record.candidates.map(c => c.id), quorum: record.quorum, dispatches,
    record: relative(deps.ROOT, recordPath(deps.RUNTIME_DIR, swarm, a.thread)),
  }));
}
