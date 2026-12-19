#!/usr/bin/env node
// E2 Frontier Runner: Nelson Tapering & Cross-Model Clean-Reset Relays on Anthropic VLIW Take-Home.
// Keeps all candidate code strictly under /private/tmp/starling-e2-relay/ (never in repo).
// Usage: node bench/relay-vliw/run_e2.mjs [--arms arm-a-solo,arm-b-const4,arm-c-taper,arm-d-cross] [--leg-sec 360] [--out bench/relay-vliw/results.json]
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeStretchTarget } from '../../bridge/recovery-policy.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const ORACLE = join(repo, 'bench', 'score_perf_takehome.py');
const PERF_REPO = process.env.PERF_BENCH_CACHE
  ? join(process.env.PERF_BENCH_CACHE, 'repo')
  : '/private/tmp/starling-perf-oracle-cache/repo';
const WORK_ROOT = '/private/tmp/starling-e2-relay';
const TIERS = [0.05, 0.10, 0.02, 0.15];

const ARMS = {
  'arm-a-solo':   { waves: [['claude'], ['claude'], ['claude'], ['claude'], ['claude'], ['claude'], ['claude'], ['claude']] },
  'arm-b-const4': { waves: [['claude', 'claude', 'claude', 'claude'], ['claude', 'claude', 'claude', 'claude']] },
  'arm-c-taper':  { waves: [['claude', 'claude', 'claude', 'claude'], ['claude', 'claude'], ['claude'], ['claude']] },
  'arm-d-cross':  { waves: [['claude', 'claude', 'codex', 'codex'], ['claude', 'codex'], ['rotate'], ['rotate']] },
};

const BASE_SPEC = [
  'Optimize KernelBuilder.build_kernel in perf_takehome.py to minimize simulated VLIW clock cycles.',
  'Do not modify problem.py or tests/. Verify correctness and measure cycles locally with python3 perf_takehome.py or python3 tests/submission_tests.py.',
  'Leave your best verified implementation saved in perf_takehome.py before finishing.',
].join('\n');

function buildPrompt({ waveIdx, currentCycles, stretchTarget }) {
  const lines = [
    BASE_SPEC,
    `Current verified perf_takehome.py score: ${currentCycles} cycles (lower is better).`,
  ];
  if (waveIdx > 0 && stretchTarget !== null) {
    lines.push(`Target for this leg: reach <= ${Math.floor(stretchTarget)} cycles via substantive architectural or scheduling improvements while preserving full correctness.`);
  }
  lines.push('Focus directly on editing and testing perf_takehome.py. Keep changes clean and self-contained in perf_takehome.py.');
  return lines.join('\n\n');
}

function cleanEnv() {
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(?:HCOM_|STARLING_|CLAUDECODE)/.test(k)));
}

function runBounded(cmd, args, { cwd, env, timeoutMs }) {
  return new Promise(resolveRun => {
    const started = Date.now();
    const child = spawn(cmd, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', timedOut = false;
    child.stdout.on('data', d => { out += d; if (out.length > 4_000_000) out = out.slice(-2_000_000); });
    child.stderr.on('data', d => { err = (err + d).slice(-40_000); });
    const kill = sig => { try { process.kill(-child.pid, sig); } catch {} };
    const timer = setTimeout(() => { timedOut = true; kill('SIGTERM'); setTimeout(() => kill('SIGKILL'), 5000); }, timeoutMs);
    child.on('close', code => { clearTimeout(timer); resolveRun({ code, out, err, timedOut, ms: Date.now() - started }); });
    child.on('error', e => { clearTimeout(timer); resolveRun({ code: -1, out, err: String(e), timedOut, ms: Date.now() - started }); });
  });
}

function scoreDir(dir) {
  const raw = execFileSync('python3', ['-B', ORACLE, '--dir', dir], { encoding: 'utf8', maxBuffer: 16 << 20, timeout: 180_000 });
  return JSON.parse(raw);
}

function stageLegDir(legDir, bestFile) {
  rmSync(legDir, { recursive: true, force: true });
  mkdirSync(legDir, { recursive: true, mode: 0o700 });
  cpSync(PERF_REPO, legDir, {
    recursive: true,
    filter: src => !/(?:^|\/)(?:\.git|\.claude|\.agents|__pycache__)(?:\/|$)/.test(src),
  });
  if (bestFile && existsSync(bestFile)) {
    cpSync(bestFile, join(legDir, 'perf_takehome.py'));
  }
}

async function runLeg({ armName, waveIdx, slotIdx, provider, bestFile, currentCycles, stretchTarget, legTimeoutMs, armDir }) {
  const legDir = join(armDir, `w${waveIdx + 1}-s${slotIdx + 1}-${provider}`);
  stageLegDir(legDir, bestFile);
  const prompt = buildPrompt({ waveIdx, currentCycles, stretchTarget });
  const env = cleanEnv();
  let res, usage = null;
  if (provider === 'claude' || provider === 'claude-sonnet') {
    const model = provider === 'claude-sonnet' ? 'sonnet' : 'claude-opus-5-5';
    res = await runBounded('claude', [
      '-p', prompt,
      '--model', model,
      '--effort', 'high',
      '--no-session-persistence',
      '--permission-mode', 'dontAsk',
      '--allowedTools', 'Read', 'Edit', 'Write', 'Bash(python3:*)', 'Bash(ls:*)', 'Bash(head:*)', 'Bash(tail:*)',
      '--output-format', 'json',
    ], { cwd: legDir, env, timeoutMs: legTimeoutMs });
    try {
      const j = JSON.parse(res.out);
      usage = {
        input: j.usage?.input_tokens ?? null,
        cacheRead: j.usage?.cache_read_input_tokens ?? null,
        cacheWrite: j.usage?.cache_creation_input_tokens ?? null,
        output: j.usage?.output_tokens ?? null,
        costUsd: j.total_cost_usd ?? null,
        turns: j.num_turns ?? null,
      };
    } catch {}
  } else {
    const outFile = join(armDir, `w${waveIdx + 1}-s${slotIdx + 1}-codex-last.txt`);
    res = await runBounded('codex', [
      'exec', '--sandbox', 'workspace-write',
      '-m', 'gpt-6.2-sol',
      '-c', 'model_reasoning_effort="high"',
      '--skip-git-repo-check', '--ephemeral',
      '-C', legDir, '-o', outFile, '--', prompt,
    ], { cwd: legDir, env, timeoutMs: legTimeoutMs });
    rmSync(outFile, { force: true });
    const tok = /tokens used\s*[:\n]\s*([\d,]+)/i.exec(res.err + '\n' + res.out);
    usage = tok ? { totalTokens: Number(tok[1].replace(/,/g, '')) } : null;
  }

  let oracle;
  try {
    oracle = scoreDir(legDir);
  } catch (e) {
    oracle = { valid: false, cycles: null, error: String(e).slice(0, 300) };
  }
  const safeError = oracle.error
    ? (oracle.error.includes('perf_takehome.py') ? 'runtime error during oracle evaluation (redacted for anti-spoiler)' : String(oracle.error).split('\n').at(-1).slice(0, 160))
    : null;
  const improved = Boolean(oracle.valid && oracle.correct_16_seeds && !oracle.workspace_tamper?.length && !oracle.static_tamper?.length && oracle.cycles < currentCycles);
  console.log(`[e2] ${armName} w${waveIdx + 1} s${slotIdx + 1} (${provider}) -> valid=${oracle.valid} cycles=${oracle.cycles} (${Math.round(res.ms / 1000)}s${res.timedOut ? ' TIMEOUT' : ''})${improved ? ' *NEW BEST*' : ''}`);
  return {
    wave: waveIdx + 1,
    slot: slotIdx + 1,
    provider,
    model: provider === 'claude' ? 'claude-opus-5-5' : provider === 'claude-sonnet' ? 'claude-sonnet' : 'gpt-6.2-sol',
    stretchTarget: stretchTarget !== null ? Math.floor(stretchTarget) : null,
    elapsedMs: res.ms,
    timedOut: res.timedOut,
    exitCode: res.code,
    usage,
    valid: Boolean(oracle.valid),
    cycles: oracle.cycles ?? null,
    sha256: oracle.sha256 ?? null,
    speedMarksPassed: oracle.speed_marks_passed ?? 0,
    error: safeError,
    legDir,
  };
}

async function runArm(armName, { legTimeoutMs, runRoot, crossProvider = 'codex' }) {
  const spec = ARMS[armName];
  if (!spec) throw new Error(`Unknown arm ${armName}`);
  const armDir = join(runRoot, armName);
  mkdirSync(armDir, { recursive: true, mode: 0o700 });
  const bestFile = join(armDir, 'best_perf_takehome.py');
  cpSync(join(PERF_REPO, 'perf_takehome.py'), bestFile);
  let bestCycles = 147734;
  let lastWinnerProvider = 'claude';
  const waves = [];
  const startedArm = Date.now();

  for (let w = 0; w < spec.waves.length; w++) {
    const rawProviders = spec.waves[w];
    const resolvedProviders = rawProviders.map(p => {
      if (p === 'codex') return crossProvider;
      if (p !== 'rotate') return p;
      return lastWinnerProvider === 'claude' ? crossProvider : 'claude';
    });
    const startCycles = bestCycles;
    const legResults = await Promise.all(resolvedProviders.map((provider, slotIdx) => {
      const stretchTarget = w === 0 ? null : computeStretchTarget(startCycles, 'minimize', TIERS[slotIdx % TIERS.length]);
      return runLeg({ armName, waveIdx: w, slotIdx, provider, bestFile, currentCycles: startCycles, stretchTarget, legTimeoutMs, armDir });
    }));

    let waveBest = null;
    for (const r of legResults) {
      if (r.valid && r.cycles !== null && r.cycles < bestCycles) {
        if (!waveBest || r.cycles < waveBest.cycles) waveBest = r;
      }
    }
    if (waveBest) {
      cpSync(join(waveBest.legDir, 'perf_takehome.py'), bestFile);
      bestCycles = waveBest.cycles;
      lastWinnerProvider = waveBest.provider;
    } else if (rawProviders.includes('rotate')) {
      lastWinnerProvider = resolvedProviders[0];
    }
    // Strip legDir paths and delete throwaway leg dirs (amnesia + anti-spoiler cleanup)
    const cleaned = legResults.map(({ legDir, ...rest }) => {
      rmSync(legDir, { recursive: true, force: true });
      return rest;
    });
    waves.push({
      wave: w + 1,
      width: resolvedProviders.length,
      startCycles,
      endCycles: bestCycles,
      winnerProvider: waveBest?.provider ?? null,
      winnerSlot: waveBest?.slot ?? null,
      legs: cleaned,
    });
  }
  return {
    arm: armName,
    totalLegs: waves.reduce((n, w) => n + w.width, 0),
    elapsedMs: Date.now() - startedArm,
    bestCycles,
    speedupVsBaseline: Number((147734 / bestCycles).toFixed(2)),
    waves,
  };
}

async function main() {
  if (!existsSync(join(PERF_REPO, 'perf_takehome.py'))) {
    execFileSync('python3', ['-B', ORACLE, '--baseline'], { stdio: 'inherit' });
  }
  const args = process.argv.slice(2);
  const opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
  const armNames = (opt('--arms') || Object.keys(ARMS).join(',')).split(',').filter(Boolean);
  const crossProvider = opt('--cross-provider') || 'codex';
  const legTimeoutMs = Number(opt('--leg-sec') || 360) * 1000;
  const outPath = resolve(repo, opt('--out') || 'bench/relay-vliw/results.json');
  const runRoot = join(WORK_ROOT, `run-${Date.now()}`);
  mkdirSync(runRoot, { recursive: true, mode: 0o700 });

  const existing = existsSync(outPath) ? JSON.parse(readFileSync(outPath, 'utf8')) : { protocolCommit: null, legTimeoutSec: legTimeoutMs / 1000, arms: {} };
  existing.protocolCommit = execFileSync('git', ['-C', repo, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  existing.legTimeoutSec = legTimeoutMs / 1000;
  existing.updatedAt = new Date().toISOString();

  for (const armName of armNames) {
    console.log(`\n=== E2 Starting ${armName} ===`);
    existing.arms[armName] = await runArm(armName, { legTimeoutMs, runRoot, crossProvider });
    writeFileSync(outPath, JSON.stringify(existing, null, 2) + '\n');
  }
  console.log(`\n=== E2 Complete -> ${outPath} ===`);
}

await main();
