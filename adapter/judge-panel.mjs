// Judge panel for `./starling ams judge --panel` (work/council, from llm-council Stage 2).
//
// Several judges review the same submission apart: each gets its own dispatch, and none is told who wrote
// it. At least one judge runs on a harness the authors do not use. The panel accepts only when EVERY judge
// returns a parsed ACCEPT; a missing reply or one the verdict parser refuses counts as not accepted (the
// opposite of llm-council, which drops a failed model and carries on). Each judge's raw text is kept next to
// the verdict read from it, so a human can see what the parser did.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseAmsSignal } from './ams.mjs';
import { mapProse } from './code-runs.mjs';

export const PANEL_MIN_JUDGES = 2;

const norm = h => String(h || '').trim().replace(/^@/, '').split('/').pop().toLowerCase();

// Harnesses hcom can launch, by the name its roster gives them.
const OTHER_HARNESSES = new Set(['opencode', 'kilo', 'pi', 'omp', 'hermes', 'cursor', 'kimi', 'copilot', 'qoder', 'grok']);

/**
 * The harness a roster tool or provider string names: 'claude' | 'codex' | 'antigravity' | 'gemini' | another
 * hcom harness | null. A string that names no harness is null (unknown), never a harness of its own: an ad-hoc
 * session is whatever its owner runs (a Claude Code lead is listed as "adhoc"), and a bird that left the roster
 * may be known only by its colour variant. Unknown never counts as "another harness" (checkPanel refuses it).
 */
export function harnessKind(tool) {
  const raw = String(tool || '').trim().toLowerCase();
  if (!raw) return null;
  if (raw.includes('claude')) return 'claude';
  if (raw.includes('codex')) return 'codex';
  if (raw.includes('antigravity') || raw === 'agy') return 'antigravity';
  if (raw.includes('gemini')) return 'gemini';
  return OTHER_HARNESSES.has(raw) ? raw : null;
}

/**
 * Check a panel before dispatch. judges/authors: [{ handle, harness }].
 * Returns { ok, errors[], crossHarness[] } where crossHarness lists judges whose harness no author uses.
 */
export function checkPanel({ judges = [], authors = [] } = {}) {
  const errors = [];
  const js = judges.map(j => ({ handle: norm(j.handle), harness: harnessKind(j.harness) }));
  const handles = js.map(j => j.handle);
  if (new Set(handles).size !== handles.length) errors.push('a judge is listed twice');
  if (new Set(handles).size < PANEL_MIN_JUDGES) errors.push(`a panel needs at least ${PANEL_MIN_JUDGES} distinct judges`);
  const authorHandles = new Set(authors.map(a => norm(a.handle)));
  for (const h of handles) if (authorHandles.has(h)) errors.push(`@${h} contributed to the submission`);
  const authorHarnesses = new Set(authors.map(a => harnessKind(a.harness)).filter(Boolean));
  let crossHarness = [];
  if (authorHarnesses.size) {
    crossHarness = js.filter(j => j.harness && !authorHarnesses.has(j.harness)).map(j => j.handle);
    if (!crossHarness.length) {
      errors.push(`no judge runs on a harness other than the author's (${[...authorHarnesses].join(', ')})`);
    }
  } else {
    // Authors unknown: the most we can require is that the judges themselves differ.
    const kinds = new Set(js.map(j => j.harness).filter(Boolean));
    if (kinds.size < 2) errors.push('the author is unknown and the judges all run on one harness');
  }
  for (const j of js) if (!j.harness) errors.push(`@${j.handle}: harness unknown`);
  return { ok: errors.length === 0, errors, crossHarness };
}

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Remove author names from the prose of a submission. Code stays byte for byte: fenced blocks, `inline code`
 * and diffs, pasted with or without a fence (adapter/code-runs.mjs). A handle inside a path or a diff is
 * evidence the judge has to be able to open, so it can still give the author away.
 */
export function blindSubmission(text, authors = []) {
  const names = [...new Set(authors.map(norm).filter(h => h.length >= 2))];
  if (!names.length || typeof text !== 'string') return text;
  const re = new RegExp(`@?\\b(?:${names.map(escapeRe).join('|')})\\b`, 'gi');
  return mapProse(text, prose => prose.replace(re, 'the author'));
}

/** The prompt one panel judge receives. It never names the author or the other judges. */
export function panelJudgePrompt({ submission, thread, artifact = '', digestTag = '', check = '', size = PANEL_MIN_JUDGES }) {
  return [
    `[phase: judge] INDEPENDENT JUDGE REVIEW (AMS Generator-Evaluator Separation + Counterfactual Check)`,
    artifact ? `[artifact: ${artifact}]` : '',
    digestTag,
    check ? `Decisive & Counterfactual Check: ${check}` : '',
    `You are one of ${size} judges on a blind panel for #${thread}. The others review apart; do not read or wait for their verdicts. The author is not named on purpose: judge the work, not who made it. Read the artifact/diff cold, rerun the decisive check PLUS at least 1 counterfactual probe ('COUNTERFACTUAL: <probe & outcome>'), and return an explicit verdict on a line of its own, plain text, no bold or list marker:`,
    `- 'VERDICT: ACCEPT — <verified evidence>' (if sound), OR`,
    `- 'VERDICT: REJECT — <concrete objection for archive & backtracking>' (if flawed).`,
    `The panel accepts only if every judge ACCEPTs; a reply the parser cannot read counts as not accepted.`,
    ``,
    submission,
  ].filter(Boolean).join('\n');
}

const tsOf = ev => {
  const t = Date.parse(ev?.ts || ev?.data?.ts || '');
  return Number.isFinite(t) ? t : null;
};

/**
 * Aggregate a panel from journal events.
 * panel: { thread, judges: [{ handle, harness }], ts (ISO, when the panel was dispatched) }
 * Returns { state: 'accepted'|'rejected'|'split'|'incomplete', accepted, forced, problems, judges: [...], objections: [...] }.
 * forced/problems repeat what the record says about a panel sent with --force against the composition rule.
 * Per judge: state 'accept'|'reject'|'unparsed'|'missing', parsed (what the parser read) and raw (the text).
 */
export function panelVerdict({ panel, events = [] }) {
  const thread = String(panel?.thread || '').replace(/^#/, '').toLowerCase();
  const since = Date.parse(panel?.ts || '');
  const judges = (panel?.judges || []).map(j => {
    const handle = norm(j.handle);
    const msgs = events.filter(ev => {
      if (ev?.type !== 'message' || !ev.data) return false;
      const from = norm(ev.data.from || ev.instance);
      const th = String(ev.data.thread || '').replace(/^#/, '').toLowerCase();
      if (from !== handle || th !== thread) return false;
      // A verdict counts only when it is known to come after the panel was sent: no timestamp, no count.
      const t = tsOf(ev);
      return !Number.isFinite(since) || (t != null && t >= since);
    });
    let pick = null;
    for (const ev of msgs) {
      const text = String(ev.data.text || '');
      const s = parseAmsSignal(text);
      if (s.verdict) pick = { ev, text, s };
    }
    const base = { handle, harness: harnessKind(j.harness) };
    if (pick) {
      return { ...base, state: pick.s.verdict === 'ACCEPT' ? 'accept' : 'reject', id: pick.ev.id ?? null, ts: pick.ev.ts ?? null,
        parsed: { verdict: pick.s.verdict, reason: pick.s.reason, counterfactual: pick.s.counterfactual }, raw: pick.text };
    }
    const tried = [...msgs].reverse().find(ev => /\bVERDICT\b/i.test(String(ev.data.text || '')));
    if (tried) return { ...base, state: 'unparsed', id: tried.id ?? null, ts: tried.ts ?? null, parsed: null, raw: String(tried.data.text) };
    return { ...base, state: 'missing', id: null, ts: null, parsed: null, raw: msgs.length ? String(msgs.at(-1).data.text || '') : '' };
  });
  const n = s => judges.filter(j => j.state === s).length;
  // One judge named twice is one judge: the minimum counts distinct handles.
  const distinct = new Set(judges.map(j => j.handle)).size;
  const accepted = distinct >= PANEL_MIN_JUDGES && n('accept') === judges.length;
  const state = accepted ? 'accepted' : n('reject') && n('accept') ? 'split' : n('reject') ? 'rejected' : 'incomplete';
  const objections = judges.filter(j => j.state === 'reject').map(j => ({ handle: j.handle, reason: j.parsed.reason, counterfactual: j.parsed.counterfactual }));
  const forced = panel?.forced === true;
  const problems = Array.isArray(panel?.problems) ? panel.problems.map(String) : [];
  return { thread, state, accepted, forced, problems, judges, objections };
}

/**
 * Send the panel's requests one judge at a time and save the record after every send, so a send that fails
 * leaves a record of who was asked: the judges never reached then read as missing, which is not accepted.
 * send(judge) -> receipt; save(record) persists it (the latest record of a thread is the one that counts).
 * Returns [{ judge, ...receipt }]; a failed send throws after the earlier ones were saved.
 */
export async function sendPanel({ record, send, save }) {
  record.dispatched = [];
  const receipts = [];
  for (const judge of record.judges) {
    const receipt = await send(judge);
    record.dispatched.push(judge.handle);
    receipts.push({ judge: judge.handle, ...receipt });
    save(record);
  }
  return receipts;
}

/** Panel records written by `ams judge --panel` (runtime/ams-panels.jsonl), oldest first. */
export function readPanels(runtimeDir) {
  const file = join(runtimeDir, 'ams-panels.jsonl');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean)
    .map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(p => p && p.thread && Array.isArray(p.judges));
}

/** The latest panel per thread of one swarm, aggregated from its events, for the Inspector. */
export function panelViews(runtimeDir, swarmId, events, { max = 8 } = {}) {
  const latest = new Map();
  for (const p of readPanels(runtimeDir)) {
    if ((p.swarm || 'starling') !== (swarmId || 'starling')) continue;
    latest.set(p.thread, p);
  }
  return [...latest.values()].slice(-max).reverse().map(p => {
    const r = panelVerdict({ panel: p, events });
    return { thread: r.thread, ts: p.ts, state: r.state, accepted: r.accepted, forced: p.forced === true, crossHarness: p.crossHarness || [],
      judges: r.judges.map(j => ({ handle: j.handle, harness: j.harness, state: j.state, parsed: j.parsed, raw: j.raw.slice(0, 4000) })) };
  });
}

/** Plain-text report: each judge's raw text beside the verdict parsed from it. */
export function formatPanel(result, { rawChars = 600 } = {}) {
  const label = { accept: 'ACCEPT', reject: 'REJECT', unparsed: 'UNPARSED (counts as not accepted)', missing: 'MISSING (counts as not accepted)' };
  // A forced panel says so on the first line: this text is what other agents read.
  const forced = result.forced ? ` · FORCED (composition rule not met${result.problems?.length ? `: ${result.problems.join('; ')}` : ''})` : '';
  const lines = [`Panel #${result.thread}: ${result.state.toUpperCase()}${result.accepted ? '' : ' (not accepted)'}${forced}`];
  for (const j of result.judges) {
    lines.push(`  @${j.handle} (${j.harness || 'harness?'}): ${label[j.state]}`);
    lines.push(`    parsed as: ${j.parsed ? `${j.parsed.verdict}${j.parsed.reason ? ` — ${j.parsed.reason}` : ''}` : '(nothing)'}`);
    if (j.parsed?.counterfactual) lines.push(`    counterfactual: ${j.parsed.counterfactual}`);
    if (j.raw) {
      const raw = j.raw.length > rawChars ? `${j.raw.slice(0, rawChars)}…` : j.raw;
      lines.push(`    raw: ${raw.replace(/\n/g, '\n         ')}`);
    }
  }
  return lines.join('\n');
}
