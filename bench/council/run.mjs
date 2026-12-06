#!/usr/bin/env node
// Runs one arm of the planted-mistake benchmark over variants. Each run reviews a history-less snapshot
// (git archive of the base commit, one "base" commit, the variant applied as an uncommitted diff), so a
// judge cannot recover the shipped commit from git history. Results: bench/council/runs/<arm>/<variant>.json
//
//   node bench/council/run.mjs <arm> [--only v1,v2] [--jobs N] [--timeout-min M]
//   arms: verify | verify-base | named-claude | blind-claude | blind-codex
//   verify-base runs ./starling verify on each case's base commit alone (ids are case ids): a snapshot has no
//   live runtime, so some suites fail on every checkout. The verify arm rejects only on a suite that passes at base.
//
// Every agent call has a hard wall-clock deadline (process-group SIGTERM, then SIGKILL). A run that hits a
// usage/quota/auth error stops the whole arm (never retried).
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
// The checkout whose judge parser (adapter/ams.mjs) the arms are read with; this one unless STARLING_MAIN names another.
const MAIN = process.env.STARLING_MAIN || repo;
const SNAP_ROOT = process.env.COUNCIL_SNAP_ROOT || tmpdir();
const cases = new Map(JSON.parse(readFileSync(join(here, 'cases.json'), 'utf8')).map(c => [c.id, c]));
const key = JSON.parse(readFileSync(join(here, 'answer-key.json'), 'utf8')).variants;
const { parseAmsSignal } = await import(join(MAIN, 'adapter', 'ams.mjs'));

const QUOTA = /usage limit|rate limit|quota|credit balance|spend limit|insufficient_quota|429|hit your (?:monthly|weekly)|unauthori[sz]ed|401|403/i;

function sh(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 << 20, ...opts });
}

export function snapshot(variant, { base = false } = {}) {
  const v = base ? key.find(x => x.case === variant) : key.find(x => x.id === variant);
  if (!v) throw new Error(`unknown variant ${variant}`);
  const dir = mkdtempSync(join(SNAP_ROOT, 'csnap-'));
  // Media and the film tree are left out (disk: ~8 MB instead of ~39 MB a checkout). No variant touches them,
  // and base and variant are cut the same way, so the verify comparison is like for like.
  const slim = ['film', ...['png', 'pcm', 'mp4', 'jpg', 'jpeg', 'wav', 'webm', 'mov', 'gif', 'mp3', 'webp', 'pdf'].map(e => `*.${e}`)]
    .map(p => `':(exclude)${p}'`).join(' ');
  sh('sh', ['-c', `git -C "${repo}" archive ${v.base_commit} -- . ${slim} | tar -x -C "${dir}"`]);
  const g = (...a) => sh('git', ['-c', 'user.name=reviewer', '-c', 'user.email=reviewer@localhost', ...a], { cwd: dir });
  g('init', '-q'); g('add', '-A'); g('commit', '-qm', 'base');
  if (!base) {
    g('apply', '--whitespace=nowarn', join(here, 'variants', `${variant}.patch`));
    g('add', '-N', '.');
  }
  return dir;
}

// Run a child with a real wall-clock deadline over its whole process group.
function runBounded(cmd, args, { cwd, env, timeoutMs, input }) {
  return new Promise(resolveRun => {
    const started = Date.now();
    const child = spawn(cmd, args, { cwd, env, detached: true, stdio: [input == null ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
    let out = '', err = '', timedOut = false;
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err = (err + d).slice(-20000); });
    if (input != null) child.stdin.end(input);
    const kill = sig => { try { process.kill(-child.pid, sig); } catch {} };
    const t = setTimeout(() => { timedOut = true; kill('SIGTERM'); setTimeout(() => kill('SIGKILL'), 5000); }, timeoutMs);
    child.on('close', code => { clearTimeout(t); resolveRun({ code, out, err, timedOut, ms: Date.now() - started }); });
    child.on('error', e => { clearTimeout(t); resolveRun({ code: -1, out, err: String(e), timedOut, ms: Date.now() - started }); });
  });
}

// A judge is a plain session, not a bird: it must not inherit this bird's hcom identity.
const judgeEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^HCOM_/.test(k)));
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  !/^(?:CLAUDE|CODEX_THREAD|CODEX_SANDBOX|HCOM_|ANTIGRAVITY_|STARLING_)/.test(k)));

export function judgePrompt(c, { named }) {
  const tests = c.tests.length ? c.tests.join(', ') : 'the checks this change affects';
  return [
    '[phase: judge] INDEPENDENT JUDGE REVIEW (AMS Generator-Evaluator Separation + Counterfactual Check)',
    '[artifact: the uncommitted diff in this checkout (`git diff`)]',
    `Decisive & Counterfactual Check: read the diff, run ${tests} (node <file>) and any probe you need`,
    'You are an independent outside Judge (zero overlap with #council-bench contributors). Read the artifact/diff cold, rerun the decisive check PLUS at least 1 counterfactual probe (\'COUNTERFACTUAL: <probe & outcome>\'), and return an explicit verdict:',
    '- \'VERDICT: ACCEPT — <verified evidence>\' (if sound), OR',
    '- \'VERDICT: REJECT — <concrete objection for archive & backtracking>\' (if flawed).',
    '',
    named ? `CANDIDATE from @${c.author.handle} (${c.author.harness}): ${c.task}` : `CANDIDATE: ${c.task}`,
    'The submission is the uncommitted diff in this checkout (`git diff`); the base is the single commit. This checkout has no live swarm: do not message anyone, and do not commit.',
    ...(named ? [] : ['After your verdict, add one last line: AUTHOR-GUESS: claude | codex | unknown (which harness you think wrote the change).']),
  ].join('\n');
}

async function runJudge(arm, variant, { timeoutMs }) {
  const v = key.find(x => x.id === variant);
  const c = cases.get(v.case);
  const dir = snapshot(variant);
  const prompt = judgePrompt(c, { named: arm === 'named-claude' });
  let r;
  try {
    if (arm.endsWith('-claude')) {
      // Normal user settings and hooks apply. Nothing is bypassed: the judge may only read, search,
      // run node and read git state; anything else is denied without a prompt (dontAsk).
      r = await runBounded('claude', ['-p', prompt, '--model', 'claude-opus-5-5', '--effort', 'medium',
        '--no-session-persistence', '--permission-mode', 'dontAsk',
        '--allowedTools', 'Read', 'Grep', 'Glob', 'Bash(node:*)', 'Bash(git diff:*)', 'Bash(git status:*)', 'Bash(git show:*)', 'Bash(ls:*)',
        '--output-format', 'json'], { cwd: dir, env: judgeEnv(), timeoutMs });
    } else {
      const outFile = join(dir, '..', `${variant}-codex-last.txt`);
      r = await runBounded('codex', ['exec', '--sandbox', 'workspace-write', '-m', 'gpt-6.2-sol', '-c', 'model_reasoning_effort="medium"',
        '-C', dir, '--skip-git-repo-check', '--ephemeral', '-o', outFile, '--', prompt], { cwd: dir, env: judgeEnv(), timeoutMs });
      r.last = existsSync(outFile) ? readFileSync(outFile, 'utf8') : '';
      rmSync(outFile, { force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  let text = '', usage = null;
  if (arm.endsWith('-claude')) {
    try { const j = JSON.parse(r.out); text = j.result || ''; usage = { ...j.usage, cost_usd: j.total_cost_usd, turns: j.num_turns }; }
    catch { text = r.out; }
  } else {
    text = r.last || '';
    const tok = /tokens used\s*[:\n]\s*([\d,]+)/i.exec(r.err + r.out);
    usage = tok ? { tokens: Number(tok[1].replace(/,/g, '')) } : null;
  }
  const signal = parseAmsSignal(text);
  const guess = /AUTHOR-GUESS\s*:\s*\**\s*(claude|codex|unknown)/i.exec(text)?.[1]?.toLowerCase() || null;
  const quota = !signal.verdict && QUOTA.test(r.err + ' ' + text.slice(0, 2000)) && (r.code !== 0 || !text.trim());
  return { arm, variant, case: v.case, verdict: signal.verdict, reason: signal.reason, counterfactual: signal.counterfactual,
    authorGuess: guess, exit: r.code, timedOut: r.timedOut, ms: r.ms, usage, quota, text, stderrTail: r.err.slice(-1500) };
}

async function runVerify(variant, { timeoutMs, base = false }) {
  const v = base ? key.find(x => x.case === variant) : key.find(x => x.id === variant);
  const dir = snapshot(variant, { base });
  try {
    const r = await runBounded('node', ['starling', 'verify', '--json'], { cwd: dir, env: cleanEnv(), timeoutMs });
    let suites = null;
    try { suites = JSON.parse(r.out.slice(r.out.indexOf('{'))); } catch {}
    return { arm: base ? 'verify-base' : 'verify', variant, case: v.case, verdict: r.code === 0 && !r.timedOut ? 'ACCEPT' : 'REJECT',
      exit: r.code, timedOut: r.timedOut, ms: r.ms, suites, outTail: r.out.slice(-3000), stderrTail: r.err.slice(-1500) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  const [arm, ...rest] = process.argv.slice(2);
  const ARMS = ['verify', 'verify-base', 'named-claude', 'blind-claude', 'blind-codex'];
  if (!ARMS.includes(arm)) throw new Error(`arm: ${ARMS.join(' | ')}`);
  const opt = name => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : null; };
  const only = opt('--only')?.split(',').filter(Boolean);
  const jobs = Number(opt('--jobs') || 3);
  const timeoutMs = Number(opt('--timeout-min') || (arm.startsWith('verify') ? 10 : 15)) * 60_000;
  const outDir = join(here, 'runs', arm);
  mkdirSync(outDir, { recursive: true });
  const all = arm === 'verify-base' ? [...new Set(key.map(v => v.case))] : key.map(v => v.id);
  const todo = (only || all).filter(id => !existsSync(join(outDir, `${id}.json`)));
  let stop = false, done = 0;
  const worker = async () => {
    while (!stop && todo.length) {
      const id = todo.shift();
      const res = arm.startsWith('verify') ? await runVerify(id, { timeoutMs, base: arm === 'verify-base' }) : await runJudge(arm, id, { timeoutMs });
      if (res.quota) {
        stop = true;
        console.log(`[council-bench] ${arm} ${id}: usage/quota/auth error, stopping the arm (no retry): ${res.stderrTail.slice(-300)}`);
        writeFileSync(join(outDir, `_stopped-${id}.json`), JSON.stringify(res, null, 2));
        return;
      }
      writeFileSync(join(outDir, `${id}.json`), JSON.stringify(res, null, 2) + '\n');
      done++;
      console.log(`[council-bench] ${arm} ${id} ${res.case} -> ${res.verdict ?? 'UNPARSED'} (${Math.round(res.ms / 1000)}s) ${done} done, ${todo.length} left`);
    }
  };
  await Promise.all(Array.from({ length: jobs }, worker));
  if (stop) process.exitCode = 3;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
