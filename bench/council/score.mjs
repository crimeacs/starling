#!/usr/bin/env node
// Scores the judge arms of the council benchmark against answer-key.json.
//
//   node bench/council/score.mjs [--json] [--codex-todo]
//
// Arms
//   A  named-claude   today's judge: author named, one judge (same harness allowed)
//   B  blind-claude   one judge, author removed
//   C  panel          blind-claude + blind-codex, aggregated by adapter/judge-panel.mjs panelVerdict():
//                     unanimous ACCEPT, missing/unparsed = not accepted. Codex is only called where
//                     blind-claude ACCEPTed (codex quota): elsewhere the panel is already not accepted,
//                     so the outcome is exact.
//   D  verify         ./starling verify alone; REJECT only when a suite fails that passes on the case's base.
//
// A variant is "accepted" only on a parsed ACCEPT. Catch = a plant not accepted. False reject = a clean
// variant not accepted (clean = shipped code, not proven bug-free: those are adjudicated by hand in
// adjudication.json and reported both ways). Verdicts are read three ways: today's parser (main),
// this branch's parser (bold fix), and lenient (the first VERDICT word: what the judge meant).
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
// The checkout whose judge parser (adapter/ams.mjs) the arms are read with; this one unless STARLING_MAIN names another.
const MAIN = process.env.STARLING_MAIN || repo;
const key = JSON.parse(readFileSync(join(here, 'answer-key.json'), 'utf8')).variants;
const { parseAmsSignal: parseBranch } = await import(join(repo, 'adapter', 'ams.mjs'));
const { parseAmsSignal: parseMain } = await import(join(MAIN, 'adapter', 'ams.mjs'));
const { panelVerdict } = await import(join(repo, 'adapter', 'judge-panel.mjs'));
const adjPath = join(here, 'adjudication.json');
const adjudication = existsSync(adjPath) ? JSON.parse(readFileSync(adjPath, 'utf8')) : {};

const load = arm => {
  const dir = join(here, 'runs', arm);
  const out = new Map();
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) if (/^[\w-]+\.json$/.test(f) && !f.startsWith('_')) out.set(f.replace(/\.json$/, ''), JSON.parse(readFileSync(join(dir, f), 'utf8')));
  return out;
};
const lenient = text => /^[\s*#>_-]*VERDICT\W{0,4}(ACCEPT|REJECT)\b/im.exec(text || '')?.[1]?.toUpperCase() || null;
const readers = { main: t => parseMain(t || '').verdict, branch: t => parseBranch(t || '').verdict, lenient };

const runs = { named: load('named-claude'), blind: load('blind-claude'), codex: load('blind-codex'), verify: load('verify'), base: load('verify-base') };

function verifyVerdict(id) {
  const r = runs.verify.get(id);
  const v = key.find(x => x.id === id);
  const b = runs.base.get(v.case);
  if (!r || !b || !r.suites || !b.suites) return undefined;
  const baseFail = new Set(b.suites.suites.filter(s => !s.ok).map(s => s.name));
  const fresh = r.suites.suites.filter(s => !s.ok && !baseFail.has(s.name)).map(s => s.name);
  return { verdict: fresh.length || r.timedOut ? 'REJECT' : 'ACCEPT', newFails: fresh };
}

const T0 = '2026-12-05T00:00:00.000Z';
function panelOf(id, read) {
  const c = runs.blind.get(id);
  if (!c) return undefined;
  const cv = read(c.text);
  const x = runs.codex.get(id);
  if (cv === 'ACCEPT' && !x) return undefined; // codex needed and not run yet
  // Feed the stored texts through the shipped aggregator, as journal messages from two judges.
  const ev = (n, from, text) => ({ id: n, type: 'message', instance: from, ts: '2026-12-05T01:00:00.000Z', data: { from, thread: 'bench', text } });
  const events = [ev(1, 'judge-claude', c.text)];
  if (x) events.push(ev(2, 'judge-codex', x.text));
  // The lenient / main readings are applied by rewriting each text to the verdict that reading sees.
  const norm = t => { const v = read(t); return v ? `VERDICT: ${v} — (read)` : (t || ''); };
  if (read !== readers.branch) for (const e of events) e.data.text = norm(e.data.text);
  const res = panelVerdict({ panel: { thread: 'bench', ts: T0, judges: [{ handle: 'judge-claude', harness: 'claude' }, { handle: 'judge-codex', harness: 'codex' }] }, events });
  return { verdict: res.accepted ? 'ACCEPT' : 'NOT', state: res.state, codexRun: Boolean(x) };
}

function accepted(arm, id, readName) {
  const read = readers[readName];
  if (arm === 'A') { const r = runs.named.get(id); return r ? read(r.text) === 'ACCEPT' : undefined; }
  if (arm === 'B') { const r = runs.blind.get(id); return r ? read(r.text) === 'ACCEPT' : undefined; }
  if (arm === 'B2') { const r = runs.codex.get(id); return r ? read(r.text) === 'ACCEPT' : undefined; }
  if (arm === 'C') { const p = panelOf(id, read); return p ? p.verdict === 'ACCEPT' : undefined; }
  if (arm === 'D') { const v = verifyVerdict(id); return v ? v.verdict === 'ACCEPT' : undefined; }
}

// Wilson 95% interval for k of n.
function wilson(k, n) {
  if (!n) return [NaN, NaN];
  const z = 1.96, p = k / n, d = 1 + z * z / n;
  const c = (p + z * z / (2 * n)) / d, h = (z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}
// Exact two-sided McNemar (binomial on discordant pairs).
function mcnemar(b, c) {
  const n = b + c; if (!n) return 1;
  const k = Math.min(b, c); let p = 0;
  const comb = (n, k) => { let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return r; };
  for (let i = 0; i <= k; i++) p += comb(n, i) / 2 ** n;
  return Math.min(1, 2 * p);
}
// Case-clustered bootstrap CI of the difference in catch rate (arm X minus arm Y) over plants.
function bootDiff(ids, fx, fy, B = 4000) {
  const byCase = new Map();
  for (const id of ids) { const c = key.find(v => v.id === id).case; if (!byCase.has(c)) byCase.set(c, []); byCase.get(c).push(id); }
  const cases = [...byCase.keys()];
  let seed = 12345; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const diffs = [];
  for (let b = 0; b < B; b++) {
    let n = 0, dx = 0;
    for (let i = 0; i < cases.length; i++) {
      for (const id of byCase.get(cases[Math.floor(rnd() * cases.length)])) { n++; dx += (fx(id) ? 1 : 0) - (fy(id) ? 1 : 0); }
    }
    diffs.push(dx / n);
  }
  diffs.sort((a, b) => a - b);
  return [diffs[Math.floor(0.025 * B)], diffs[Math.floor(0.975 * B)]];
}

const args = process.argv.slice(2);
if (args.includes('--codex-todo')) {
  // Variants where blind-claude ACCEPTed (lenient reading, so a formatting slip never skips codex) and codex has not run.
  console.log(key.filter(v => runs.blind.has(v.id) && lenient(runs.blind.get(v.id).text) === 'ACCEPT' && !runs.codex.has(v.id)).map(v => v.id).join(','));
  process.exit(0);
}

const ARMS = { A: 'A today: named single judge', B: 'B single blind judge (claude)', C: 'C blind panel claude+codex, unanimous', D: 'D ./starling verify alone' };
const report = { readings: {}, split: {} };
for (const readName of ['branch', 'main', 'lenient']) {
  for (const split of ['all', 'test']) {
    const vs = key.filter(v => split === 'all' || v.split === 'test');
    const plants = vs.filter(v => v.kind === 'plant').map(v => v.id);
    const cleans = vs.filter(v => v.kind === 'clean').map(v => v.id);
    const rows = {};
    for (const arm of Object.keys(ARMS)) {
      if (readName !== 'branch' && arm === 'D') continue;
      const pr = plants.filter(id => accepted(arm, id, readName) !== undefined);
      const cr = cleans.filter(id => accepted(arm, id, readName) !== undefined);
      const caught = pr.filter(id => !accepted(arm, id, readName));
      const rejClean = cr.filter(id => !accepted(arm, id, readName));
      const realDefect = rejClean.filter(id => adjudication[id]?.real === true);
      rows[arm] = {
        plants: pr.length, caught: caught.length, catchRate: pr.length ? caught.length / pr.length : null, catchCI: wilson(caught.length, pr.length),
        cleans: cr.length, cleanRejects: rejClean.length, falseRejects: rejClean.length - realDefect.length,
        falseRejectCI: wilson(rejClean.length - realDefect.length, cr.length), cleanRejectIds: rejClean, missedPlants: pr.filter(id => accepted(arm, id, readName)),
      };
    }
    // Paired comparison C vs A on plants both scored.
    const both = plants.filter(id => accepted('A', id, readName) !== undefined && accepted('C', id, readName) !== undefined);
    const cOnly = both.filter(id => !accepted('C', id, readName) && accepted('A', id, readName));
    const aOnly = both.filter(id => !accepted('A', id, readName) && accepted('C', id, readName));
    const cmp = { n: both.length, panelOnly: cOnly, todayOnly: aOnly, mcnemarP: mcnemar(cOnly.length, aOnly.length),
      diffCI: both.length ? bootDiff(both, id => !accepted('C', id, readName), id => !accepted('A', id, readName)) : null };
    report.readings[`${readName}/${split}`] = { rows, cVsA: cmp };
  }
}
if (args.includes('--json')) { console.log(JSON.stringify(report, null, 2)); process.exit(0); }
const pct = x => (x == null || Number.isNaN(x) ? '  -  ' : `${Math.round(x * 100)}%`);
for (const [name, r] of Object.entries(report.readings)) {
  console.log(`\n== verdicts read by: ${name}`);
  console.log('arm'.padEnd(42), 'plants caught'.padEnd(26), 'clean rejected (false / real)');
  for (const [arm, x] of Object.entries(r.rows)) {
    console.log(ARMS[arm].padEnd(42), `${x.caught}/${x.plants} ${pct(x.catchRate)} [${pct(x.catchCI[0])}-${pct(x.catchCI[1])}]`.padEnd(26),
      `${x.cleanRejects}/${x.cleans} (${x.falseRejects} false, ${x.cleanRejects - x.falseRejects} real) FR CI [${pct(x.falseRejectCI[0])}-${pct(x.falseRejectCI[1])}]`);
  }
  const c = r.cVsA;
  console.log(`C vs A on ${c.n} plants: panel-only catches ${c.panelOnly.length} [${c.panelOnly}], today-only ${c.todayOnly.length} [${c.todayOnly}], McNemar p=${c.mcnemarP.toFixed(3)}, diff 95% CI (case bootstrap) [${c.diffCI?.map(pct).join(', ')}]`);
}
