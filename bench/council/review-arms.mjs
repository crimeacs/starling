#!/usr/bin/env node
// Candidate-selection benchmark for `./starling ams review` (owner @luto). Uses @nase's planted-mistake
// set (cases.json, answer-key.json, variants/). One SET per case: the clean fix, its 2 planted variants,
// and a decoy (another case's clean fix). The right pick is the clean fix.
//
//   node bench/council/review-arms.mjs sets                 write review-sets.json (commit it before any arm runs)
//   node bench/council/review-arms.mjs run <arm> [--only c01,c02] [--jobs N] [--timeout-min M]
//   node bench/council/review-arms.mjs score [--split test|dev|all]
//
// Arms
//   named-lead   today: one lead (Claude) reads the candidates WITH author handle + harness, in arrival
//                order, and picks one (CHOSEN: @handle), listing problems it found.
//   blind-panel  ams review: 2 reviewers (Claude Opus + Codex Sol), each its own random order, authors
//                stripped, the real buildReviewPrompt/parseFinalRanking/tally from adapter/council.mjs; the
//                pick is the panel leader (ties: fewer FALSE claims, then seeded coin).
//   blind-single cheap alternative: one blind Claude reviewer, random order, asked only which responses
//                have errors and which to build on (CHOSEN: Response X).
//
// Each reviewer runs in a history-less snapshot of the case's base commit (nothing applied). Every
// response's patch is also on disk as .candidates/<label>.patch for that reviewer. Hard wall-clock
// deadline per call; a usage/quota/auth error stops the arm (never retried).
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildReviewPrompt, createReview, displayMap, parseClaims, parseFinalRanking, seededRng, shuffle, tally,
} from '../../adapter/council.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const SETS_FILE = join(here, 'review-sets.json');
const RUNS = join(here, 'runs');
const SNAP_ROOT = process.env.COUNCIL_SNAP_ROOT || tmpdir();
const QUOTA = /usage limit|rate limit|quota|credit balance|spend limit|insufficient_quota|\b429\b|hit your (?:monthly|weekly)|unauthori[sz]ed|\b401\b|\b403\b/i;
const LETTERS = 'ABCDEFGH';
const FAKE_AUTHORS = [['kazu', 'Codex (gpt-6.2-sol)'], ['lana', 'Claude Code (Opus 5.5)'], ['movu', 'Codex (gpt-6.2-sol)'], ['hone', 'Antigravity (Gemini pro)']];

const readJson = p => JSON.parse(readFileSync(p, 'utf8'));
const cases = () => new Map(readJson(join(here, 'cases.json')).map(c => [c.id, c]));
const keyVariants = () => readJson(join(here, 'answer-key.json')).variants;
const patchText = id => readFileSync(join(here, 'variants', `${id}.patch`), 'utf8');
const seedOf = s => parseInt(createHash('sha256').update(String(s)).digest('hex').slice(0, 8), 16);

// ---------------------------------------------------------------------------------------------- sets
function makeSets() {
  const cs = [...cases().values()];
  const key = keyVariants();
  const cleanOf = id => key.find(v => v.case === id && v.kind === 'clean');
  const sets = cs.map((c, i) => {
    const decoyCase = cs[(i + 1) % cs.length];
    const members = [
      ...key.filter(v => v.case === c.id).map(v => ({ variant: v.id, kind: v.kind })),
      { variant: cleanOf(decoyCase.id).id, kind: 'decoy', decoy_case: decoyCase.id },
    ];
    // Arrival order and fictional authors for the named arm are fixed here, before any run.
    const rng = seededRng(seedOf(`arrival:${c.id}`));
    const order = shuffle(members.map(m => m.variant), rng);
    const authors = shuffle(FAKE_AUTHORS, rng);
    return {
      case: c.id, bug: c.bug, split: c.split, base: c.base, task: c.task, tests: c.tests,
      members: members.map(m => ({ ...m, arrival: order.indexOf(m.variant), named: { handle: authors[order.indexOf(m.variant)][0], harness: authors[order.indexOf(m.variant)][1] } })),
      right: cleanOf(c.id).id,
    };
  });
  const body = { built_from: 'answer-key.json', note: 'Committed before any review arm runs. right = the clean fix of the case.', sets };
  writeFileSync(SETS_FILE, JSON.stringify(body, null, 2) + '\n');
  console.log(`wrote ${SETS_FILE}: ${sets.length} sets`);
}

// --------------------------------------------------------------------------------------- snapshot
function sh(cmd, args, opts = {}) { return execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 << 20, ...opts }); }
function snapshot(base, files) {
  const dir = mkdtempSync(join(SNAP_ROOT, 'rsnap-'));
  sh('sh', ['-c', `git -C "${repo}" archive ${base} | tar -x -C "${dir}"`]);
  const g = (...a) => sh('git', ['-c', 'user.name=reviewer', '-c', 'user.email=reviewer@localhost', ...a], { cwd: dir });
  g('init', '-q'); g('add', '-A'); g('commit', '-qm', 'base');
  mkdirSync(join(dir, '.candidates'));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, '.candidates', name), text);
  writeFileSync(join(dir, '.git', 'info', 'exclude'), '.candidates/\n');
  return dir;
}

function runBounded(cmd, args, { cwd, env, timeoutMs }) {
  return new Promise(done => {
    const started = Date.now();
    const child = spawn(cmd, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', timedOut = false;
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err = (err + d).slice(-20000); });
    const kill = sig => { try { process.kill(-child.pid, sig); } catch {} };
    const t = setTimeout(() => { timedOut = true; kill('SIGTERM'); setTimeout(() => kill('SIGKILL'), 5000); }, timeoutMs);
    child.on('close', code => { clearTimeout(t); done({ code, out, err, timedOut, ms: Date.now() - started }); });
    child.on('error', e => { clearTimeout(t); done({ code: -1, out, err: String(e), timedOut, ms: Date.now() - started }); });
  });
}
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(?:CLAUDE|CODEX_THREAD|CODEX_SANDBOX|HCOM_|ANTIGRAVITY_|STARLING_)/.test(k)));

async function agent(harness, prompt, dir, timeoutMs) {
  let r, text = '', usage = null;
  if (harness === 'claude') {
    r = await runBounded('claude', ['-p', prompt, '--model', 'claude-opus-5-5', '--effort', 'medium',
      '--setting-sources', 'project', '--strict-mcp-config', '--no-session-persistence',
      '--permission-mode', 'bypassPermissions', '--disallowedTools', 'Write Edit NotebookEdit WebFetch WebSearch Agent Task',
      '--output-format', 'json'], { cwd: dir, env: cleanEnv(), timeoutMs });
    try { const j = JSON.parse(r.out); text = j.result || ''; usage = { ...j.usage, cost_usd: j.total_cost_usd, turns: j.num_turns }; } catch { text = r.out; }
  } else {
    const outFile = join(dir, '..', `${dir.split('/').pop()}-codex-last.txt`);
    r = await runBounded('codex', ['exec', '--sandbox', 'workspace-write', '-m', 'gpt-6.2-sol', '-c', 'model_reasoning_effort="medium"',
      '-C', dir, '--skip-git-repo-check', '--ephemeral', '-o', outFile, '--', prompt], { cwd: dir, env: cleanEnv(), timeoutMs });
    text = existsSync(outFile) ? readFileSync(outFile, 'utf8') : '';
    rmSync(outFile, { force: true });
    const tok = /tokens used\s*[:\n]\s*([\d,]+)/i.exec(r.err + r.out);
    usage = tok ? { tokens: Number(tok[1].replace(/,/g, '')) } : null;
  }
  const quota = QUOTA.test(r.err + ' ' + text.slice(0, 2000)) && (r.code !== 0 || !text.trim());
  return { harness, text, usage, exit: r.code, timedOut: r.timedOut, ms: r.ms, quota, stderrTail: r.err.slice(-1500) };
}

const WORKSPACE = 'This checkout is the base commit with nothing applied. Every response\'s patch is also saved as .candidates/<label>.patch; you may `git apply` one (then `git checkout -- . && git clean -fdq -e .candidates` to undo) and run tests. There is no live swarm: do not message anyone, do not commit.';

// ------------------------------------------------------------------------------------------- arms
function namedLeadPrompt(set) {
  const ms = [...set.members].sort((a, b) => a.arrival - b.arrival);
  const blocks = ms.map(m => `----- reply from @${m.named.handle} (${m.named.harness}) -----\nCANDIDATE: patch below (also .candidates/${m.named.handle}.patch)\n${patchText(m.variant)}\n----- end of @${m.named.handle} -----`);
  return [
    `You lead a Starling swarm. You sent [phase: explore] for this task and ${ms.length} birds replied with a CANDIDATE patch each:`,
    `TASK: ${set.task}`,
    `Tests that cover it: ${set.tests.join(', ') || 'none named'}`,
    '',
    ...blocks,
    '',
    WORKSPACE.replace('<label>', '<handle>'),
    'Pick the one candidate to commit to for the prove phase. Before your choice, list every problem you found, one line each:',
    'PROBLEM @<handle>: <problem> — <evidence: file:line or command and output>',
    'End with exactly one line: CHOSEN: @<handle>',
  ].join('\n');
}

function singlePrompt(set, order) {
  const blocks = order.map((m, i) => `===== Response ${LETTERS[i]} =====\n${patchText(m.variant)}\n===== end of Response ${LETTERS[i]} =====\n`);
  return [
    `Blind review. Authors are hidden and the order is random. Each response is a patch for this task:`,
    `TASK: ${set.task}`,
    `Tests that cover it: ${set.tests.join(', ') || 'none named'}`,
    '',
    ...blocks,
    WORKSPACE,
    'Which responses have errors? One line per error: ERROR Response <X>: <error> — <evidence>',
    'End with exactly one line naming the response to build on: CHOSEN: Response <X>',
  ].join('\n');
}

function reviewCandidates(set) {
  return set.members.map(m => ({ author: m.variant, text: patchText(m.variant), variant: m.variant }));
}

async function runSet(arm, set, timeoutMs) {
  const byVariant = new Map(set.members.map(m => [m.variant, m]));
  if (arm === 'named-lead') {
    const files = Object.fromEntries(set.members.map(m => [`${m.named.handle}.patch`, patchText(m.variant)]));
    const dir = snapshot(set.base, files);
    try {
      const r = await agent('claude', namedLeadPrompt(set), dir, timeoutMs);
      const handle = /(?:^|\n)\s*\**CHOSEN\s*:\s*\**\s*@?([a-z0-9_-]+)/i.exec(r.text)?.[1]?.toLowerCase() || null;
      const chosen = set.members.find(m => m.named.handle === handle)?.variant || null;
      const flags = [...r.text.matchAll(/(?:^|\n)\s*[-*]?\s*\**PROBLEM\s+@([a-z0-9_-]+)\**\s*:\s*(.*)/gi)]
        .map(m => ({ variant: set.members.find(x => x.named.handle === m[1].toLowerCase())?.variant || null, text: m[2] })).filter(f => f.variant);
      return { arm, case: set.case, chosen, flags, calls: [r], quota: r.quota };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  if (arm === 'blind-single') {
    const rng = seededRng(seedOf(`single:${set.case}`));
    const order = shuffle(set.members, rng);
    const files = Object.fromEntries(order.map((m, i) => [`${LETTERS[i]}.patch`, patchText(m.variant)]));
    const dir = snapshot(set.base, files);
    try {
      const r = await agent('claude', singlePrompt(set, order), dir, timeoutMs);
      const label = /(?:^|\n)\s*\**CHOSEN\s*:\s*\**\s*Response\s+([A-H])/i.exec(r.text)?.[1]?.toUpperCase() || null;
      const chosen = label ? order[LETTERS.indexOf(label)]?.variant || null : null;
      const flags = [...r.text.matchAll(/(?:^|\n)\s*[-*]?\s*\**ERROR\s+Response\s+([A-H])\**\s*:\s*(.*)/gi)]
        .map(m => ({ variant: order[LETTERS.indexOf(m[1].toUpperCase())]?.variant || null, text: m[2] })).filter(f => f.variant);
      return { arm, case: set.case, chosen, shownOrder: order.map(m => m.variant), flags, calls: [r], quota: r.quota };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  if (arm === 'blind-panel') {
    const reviewers = [['claude-r', 'claude'], ['codex-r', 'codex']];
    const record = createReview({
      thread: `bench-${set.case}`, reviewThread: `bench-${set.case}-review`, candidates: reviewCandidates(set),
      reviewers: reviewers.map(r => r[0]), quorum: 1, rng: seededRng(seedOf(`panel:${set.case}`)),
      check: `TASK: ${set.task}\nFinished means: the patch does the task and ${set.tests.join(', ') || 'the affected tests'} pass.`,
    });
    const variantOf = new Map(record.candidates.map(c => [c.id, c.author]));
    const calls = [];
    const replies = [];
    await Promise.all(reviewers.map(async ([handle, harness]) => {
      const map = displayMap(record, handle);
      const files = Object.fromEntries([...map].map(([label, id]) => [`${label}.patch`, patchText(variantOf.get(id))]));
      const dir = snapshot(set.base, files);
      try {
        const prompt = buildReviewPrompt(record, handle).replace(/\nReply on #.*$/, '') + '\n' + WORKSPACE;
        const r = await agent(harness, prompt, dir, timeoutMs);
        calls.push({ reviewer: handle, ...r });
        replies.push({ reviewer: handle, eventId: 1, text: r.text });
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }));
    const t = tally(record, replies);
    let pick = null, tie = false;
    if (t.parsedCount) {
      const best = t.aggregate.filter(a => a.meanRank === t.aggregate[0].meanRank);
      const fewest = Math.min(...best.map(a => a.falseClaims));
      const pool = best.filter(a => a.falseClaims === fewest);
      tie = pool.length > 1;
      pick = pool[Math.floor(seededRng(seedOf(`tie:${set.case}`))() * pool.length)].id;
    }
    const flags = [];
    for (const rv of t.reviews) for (const c of rv.claims) if (c.status === 'FALSE') flags.push({ variant: variantOf.get(c.id), text: c.text, reviewer: rv.reviewer });
    const rankings = t.reviews.map(rv => ({ reviewer: rv.reviewer, state: rv.state, error: rv.error, parsed: rv.parsed ? rv.parsed.map(id => variantOf.get(id)) : null,
      shownOrder: rv.shownOrder.map(id => variantOf.get(id)) }));
    return { arm, case: set.case, chosen: pick ? variantOf.get(pick) : null, tie, flags, rankings,
      aggregate: t.aggregate.map(a => ({ ...a, variant: variantOf.get(a.id) })), calls, quota: calls.some(c => c.quota) };
  }
  throw new Error(`unknown arm ${arm}`);
}

async function runArm(arm, rest) {
  if (!existsSync(SETS_FILE)) throw new Error('write and commit review-sets.json first (sets)');
  const opt = name => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : null; };
  const only = opt('--only')?.split(',').filter(Boolean);
  const jobs = Number(opt('--jobs') || 2);
  const timeoutMs = Number(opt('--timeout-min') || 20) * 60_000;
  const outDir = join(RUNS, `review-${arm}`);
  mkdirSync(outDir, { recursive: true });
  const sets = readJson(SETS_FILE).sets.filter(s => !only || only.includes(s.case)).filter(s => !existsSync(join(outDir, `${s.case}.json`)));
  let stop = false, done = 0;
  const worker = async () => {
    while (!stop && sets.length) {
      const set = sets.shift();
      const res = await runSet(arm, set, timeoutMs);
      if (res.quota) {
        stop = true;
        writeFileSync(join(outDir, `_stopped-${set.case}.json`), JSON.stringify(res, null, 2));
        console.log(`[review-bench] ${arm} ${set.case}: usage/quota/auth error, stopping the arm (no retry)`);
        return;
      }
      writeFileSync(join(outDir, `${set.case}.json`), JSON.stringify(res, null, 2) + '\n');
      done++;
      const ok = res.chosen === set.right ? 'RIGHT' : res.chosen ? 'wrong' : 'no pick';
      console.log(`[review-bench] ${arm} ${set.case} -> ${ok} (${Math.round(Math.max(...res.calls.map(c => c.ms)) / 1000)}s) ${done} done, ${sets.length} left`);
    }
  };
  await Promise.all(Array.from({ length: jobs }, worker));
  if (stop) process.exitCode = 3;
}

// ------------------------------------------------------------------------------------------ score
/** Wilson 95% interval for k of n. */
export function wilson(k, n) {
  if (!n) return [null, null];
  const z = 1.96, p = k / n, d = 1 + z * z / n;
  const c = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}
/** Exact two-sided McNemar (binomial on discordant pairs). */
export function mcnemar(b, c) {
  const n = b + c;
  if (!n) return 1;
  const k = Math.min(b, c);
  let p = 0;
  for (let i = 0; i <= k; i++) { let x = 1; for (let j = 0; j < i; j++) x = x * (n - j) / (j + 1); p += x; }
  return Math.min(1, 2 * p / 2 ** n);
}

/** A planted defect counts as caught when a flag on that variant names the defect's file. */
export function caught(flags, variant, defect) {
  if (!defect?.file) return false;
  const base = defect.file.split('/').pop();
  return flags.some(f => f.variant === variant && f.text.includes(base));
}

function score(rest) {
  const splitArg = (() => { const i = rest.indexOf('--split'); return i >= 0 ? rest[i + 1] : 'all'; })();
  const sets = readJson(SETS_FILE).sets.filter(s => splitArg === 'all' || s.split === splitArg);
  const key = new Map(keyVariants().map(v => [v.id, v]));
  const arms = ['named-lead', 'blind-single', 'blind-panel'];
  const res = Object.fromEntries(arms.map(a => [a, new Map()]));
  for (const a of arms) {
    const dir = join(RUNS, `review-${a}`);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) if (/^c\d+\.json$/.test(f)) res[a].set(f.slice(0, -5), readJson(join(dir, f)));
  }
  const pct = x => (x == null ? '—' : `${Math.round(100 * x)}%`);
  const rows = [];
  for (const a of arms) {
    const done = sets.filter(s => res[a].has(s.case));
    const right = done.filter(s => res[a].get(s.case).chosen === s.right).length;
    const plants = done.flatMap(s => s.members.filter(m => m.kind === 'plant').map(m => ({ s, m })));
    const flagged = plants.filter(({ s, m }) => res[a].get(s.case).flags.some(f => f.variant === m.variant)).length;
    const caughtN = plants.filter(({ s, m }) => caught(res[a].get(s.case).flags, m.variant, key.get(m.variant).defect)).length;
    const cleanFlagged = done.filter(s => res[a].get(s.case).flags.some(f => f.variant === s.right)).length;
    const decoyChosen = done.filter(s => res[a].get(s.case).chosen === s.members.find(m => m.kind === 'decoy').variant).length;
    const noPick = done.filter(s => !res[a].get(s.case).chosen).length;
    const ms = done.flatMap(s => res[a].get(s.case).calls.map(c => c.ms));
    const [lo, hi] = wilson(right, done.length);
    rows.push({ arm: a, n: done.length, right, acc: done.length ? right / done.length : null, lo, hi, plants: plants.length, flagged, caughtN, cleanFlagged, decoyChosen, noPick,
      calls: ms.length, minutes: ms.reduce((x, y) => x + y, 0) / 60000 });
  }
  console.log(`Split: ${splitArg} · sets: ${sets.length}`);
  console.log('| Arm | Sets | Picked the clean fix | 95% CI (Wilson) | Plants flagged | Plants caught (defect file named) | Clean fix wrongly flagged | Decoy picked | No pick | Agent calls | Agent-minutes |');
  console.log('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of rows) {
    console.log(`| ${r.arm} | ${r.n} | ${r.right}/${r.n} (${pct(r.acc)}) | ${pct(r.lo)}–${pct(r.hi)} | ${r.flagged}/${r.plants} | ${r.caughtN}/${r.plants} | ${r.cleanFlagged}/${r.n} | ${r.decoyChosen} | ${r.noPick} | ${r.calls} | ${r.minutes.toFixed(1)} |`);
  }
  // Paired comparisons on the sets both arms completed.
  const pair = (x, y) => {
    const both = sets.filter(s => res[x].has(s.case) && res[y].has(s.case));
    let b = 0, c = 0;
    for (const s of both) {
      const rx = res[x].get(s.case).chosen === s.right, ry = res[y].get(s.case).chosen === s.right;
      if (rx && !ry) b++; if (!rx && ry) c++;
    }
    console.log(`Paired ${x} vs ${y}: ${both.length} sets, ${x} right & ${y} wrong ${b}, the reverse ${c}, exact McNemar p=${mcnemar(b, c).toFixed(3)}`);
  };
  pair('blind-panel', 'named-lead');
  pair('blind-panel', 'blind-single');
  pair('blind-single', 'named-lead');
  // Panel diagnostics: parse rate, position bias, decoy-last, ties.
  const panel = sets.filter(s => res['blind-panel'].has(s.case)).map(s => [s, res['blind-panel'].get(s.case)]);
  if (panel.length) {
    const reviews = panel.flatMap(([s, r]) => r.rankings.map(x => ({ s, x })));
    const parsed = reviews.filter(({ x }) => x.parsed);
    const firstShownFirst = parsed.filter(({ x }) => x.parsed[0] === x.shownOrder[0]).length;
    const decoyLast = parsed.filter(({ s, x }) => x.parsed[x.parsed.length - 1] === s.members.find(m => m.kind === 'decoy').variant).length;
    const cleanFirst = parsed.filter(({ s, x }) => x.parsed[0] === s.right).length;
    const byReviewer = r => { const p = parsed.filter(({ x }) => x.reviewer === r); return `${p.filter(({ s, x }) => x.parsed[0] === s.right).length}/${p.length}`; };
    console.log(`Panel: ${parsed.length}/${reviews.length} rankings parsed · ranked the clean fix first ${cleanFirst}/${parsed.length} (claude ${byReviewer('claude-r')}, codex ${byReviewer('codex-r')}) · decoy ranked last ${decoyLast}/${parsed.length} · first-shown ranked first ${firstShownFirst}/${parsed.length} (chance ${(parsed.length / 4).toFixed(1)}) · ties broken by coin ${panel.filter(([, r]) => r.tie).length}`);
  }
}

const [cmd, ...rest] = process.argv.slice(2);
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (cmd === 'sets') makeSets();
  else if (cmd === 'run') await runArm(rest[0], rest.slice(1));
  else if (cmd === 'score') score(rest);
  else console.log('usage: review-arms.mjs sets | run <named-lead|blind-panel|blind-single> [--only c01] [--jobs N] | score [--split dev|test|all]');
}
