#!/usr/bin/env node
// E3 Frontier Runner: Code-Only Amnesia vs Raw Peer Chat vs Epistemic-Gated Discovery Swarm
// Uses Starling's adapter/findings.mjs (vettedLibrary, formatVettedLibrary) and adapter/judge-panel.mjs (panelVerdict).
// Usage: node bench/discovery-topology/run_e3.mjs [--libs simpy,parsel] [--arms arm-1-amnesia,arm-2-raw-chat,arm-3-epistemic] [--call-sec 300]
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatVettedLibrary, vettedLibrary } from '../../adapter/findings.mjs';
import { panelVerdict } from '../../adapter/judge-panel.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const SCORE_COMMIT0 = join(repo, 'bench', 'score_commit0.py');
const COMMIT0_CACHE = process.env.COMMIT0_CACHE || join(homedir(), '.cache', 'starling-bench');
const WORK_ROOT = '/private/tmp/starling-e3-discovery';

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

function loadCommit0Meta(lib) {
  const rows = JSON.parse(readFileSync(join(COMMIT0_CACHE, 'commit0-rows.json'), 'utf8')).rows;
  const hit = rows.find(r => r.row.repo.split('/')[1] === lib);
  if (!hit) throw new Error(`Unknown Commit0 lib: ${lib}`);
  return hit.row;
}

function stageBaseRepo(lib, dest) {
  const inst = loadCommit0Meta(lib);
  const srcRepo = join(COMMIT0_CACHE, 'repos', lib);
  if (!existsSync(join(srcRepo, '.git'))) {
    execFileSync('python3', ['-B', SCORE_COMMIT0, lib, '--commit', 'base'], { stdio: 'inherit' });
  }
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true, mode: 0o700 });
  execFileSync('sh', ['-c', `git -C "${srcRepo}" archive ${inst.base_commit} | tar -x -C "${dest}"`]);
  // Withhold upstream tests and spec.pdf.bz2 strictly!
  for (const rel of ['tests', 'test', `${lib}/tests`, 'spec.pdf.bz2']) {
    rmSync(join(dest, rel), { recursive: true, force: true });
  }
}

function copyCodeOnly(src, dest, lib) {
  stageBaseRepo(lib, dest);
  // Copy only the implementation source tree (src/<lib> or <lib>/) without scratch/chat/git files
  const candidates = [join('src', lib), lib];
  for (const rel of candidates) {
    if (existsSync(join(src, rel))) {
      cpSync(join(src, rel), join(dest, rel), {
        recursive: true,
        filter: p => !/(?:^|\/)(?:\.git|__pycache__|\.pytest_cache|tests?)(?:\/|$)/.test(p),
      });
    }
  }
}

async function runAgent({ provider, modelOverride = null, prompt, cwd, timeoutMs, readOnly = false }) {
  const env = cleanEnv();
  let res, text = '', usage = null;
  if (provider === 'claude' || provider === 'claude-sonnet') {
    const model = modelOverride || (provider === 'claude-sonnet' ? 'sonnet' : 'claude-opus-5-5');
    const tools = readOnly
      ? ['Read', 'Grep', 'Glob', 'Bash(python3:*)', 'Bash(ls:*)']
      : ['Read', 'Edit', 'Write', 'Grep', 'Glob', 'Bash(python3:*)', 'Bash(ls:*)'];
    res = await runBounded('claude', [
      '-p', prompt, '--model', model, '--effort', 'high',
      '--no-session-persistence', '--permission-mode', 'dontAsk',
      '--allowedTools', ...tools,
      '--output-format', 'json',
    ], { cwd, env, timeoutMs });
    try {
      const j = JSON.parse(res.out);
      text = j.result || '';
      usage = {
        input: j.usage?.input_tokens ?? null,
        cacheRead: j.usage?.cache_read_input_tokens ?? null,
        cacheWrite: j.usage?.cache_creation_input_tokens ?? null,
        output: j.usage?.output_tokens ?? null,
        costUsd: j.total_cost_usd ?? null,
        turns: j.num_turns ?? null,
      };
    } catch { text = res.out; }
  } else {
    const outFile = join(cwd, '..', `codex-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.txt`);
    res = await runBounded('codex', [
      'exec', '--sandbox', readOnly ? 'read-only' : 'workspace-write',
      '-m', 'gpt-6.2-sol', '-c', 'model_reasoning_effort="high"',
      '--skip-git-repo-check', '--ephemeral',
      '-C', cwd, '-o', outFile, '--', prompt,
    ], { cwd, env, timeoutMs });
    text = existsSync(outFile) ? readFileSync(outFile, 'utf8') : '';
    rmSync(outFile, { force: true });
    const tok = /tokens used\s*[:\n]\s*([\d,]+)/i.exec(res.err + '\n' + res.out);
    usage = tok ? { totalTokens: Number(tok[1].replace(/,/g, '')) } : null;
  }
  return { provider, elapsedMs: res.ms, timedOut: res.timedOut, exitCode: res.code, usage, text };
}

function scoreAttempt(lib, dir) {
  // Stage a clean reference checkout (with official withheld tests/) and overlay ONLY the attempt's source tree.
  const inst = loadCommit0Meta(lib);
  const srcRepo = join(COMMIT0_CACHE, 'repos', lib);
  const scoreDir = join(dir, '..', `score-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  mkdirSync(scoreDir, { recursive: true, mode: 0o700 });
  try {
    execFileSync('sh', ['-c', `git -C "${srcRepo}" archive ${inst.reference_commit} | tar -x -C "${scoreDir}"`]);
    for (const rel of [join('src', lib), lib]) {
      if (existsSync(join(dir, rel))) {
        rmSync(join(scoreDir, rel), { recursive: true, force: true });
        cpSync(join(dir, rel), join(scoreDir, rel), {
          recursive: true,
          filter: p => !/(?:^|\/)(?:\.git|__pycache__|\.pytest_cache|tests?)(?:\/|$)/.test(p),
        });
      }
    }
    const env = {
      ...process.env,
      SETUPTOOLS_SCM_PRETEND_VERSION: '4.1.1',
      [`SETUPTOOLS_SCM_PRETEND_VERSION_FOR_${lib.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`]: '4.1.1',
    };
    const out = execFileSync('python3', ['-B', SCORE_COMMIT0, lib, '--dir', scoreDir], { encoding: 'utf8', env, maxBuffer: 16 << 20, timeout: 600_000 });
    return JSON.parse(out);
  } finally {
    rmSync(scoreDir, { recursive: true, force: true });
  }
}

const BASE_TASK = lib => [
  `Implement the Python library "${lib}" completely from its module stubs, docstrings, README, and docs in this workspace.`,
  'Upstream tests have been withheld. Write and run your own Python verification checks (do not leave temporary test files inside the package directory; clean up any scratch scripts or keep them in /tmp).',
  'Preserve all public APIs, edge cases, exceptions, and documented behaviors.',
].join('\n');

async function runArm1Amnesia(lib, armDir, timeoutMs) {
  const calls = [];
  let currentDir = join(armDir, 'leg-0');
  stageBaseRepo(lib, currentDir);
  for (let leg = 1; leg <= 6; leg++) {
    const legDir = join(armDir, `leg-${leg}`);
    copyCodeOnly(currentDir, legDir, lib);
    const prompt = [
      BASE_TASK(lib),
      leg === 1
        ? 'Start implementing the library cleanly from the stubs and docstrings.'
        : 'Review the current implementation in this workspace, find any missing features, subtle spec bugs, or edge cases, and improve the implementation directly.',
    ].join('\n\n');
    const r = await runAgent({ provider: 'claude', prompt, cwd: legDir, timeoutMs });
    calls.push({ leg, provider: r.provider, elapsedMs: r.elapsedMs, timedOut: r.timedOut, usage: r.usage });
    console.log(`[e3] ${lib} arm-1-amnesia leg ${leg}/6 done (${Math.round(r.elapsedMs / 1000)}s)`);
    currentDir = legDir;
  }
  const score = scoreAttempt(lib, currentDir);
  return { arm: 'arm-1-amnesia', calls, score };
}

async function runArm2RawChat(lib, armDir, timeoutMs) {
  const calls = [];
  const workDir = join(armDir, 'shared');
  stageBaseRepo(lib, workDir);
  const chatLog = [];
  const appendChat = (who, text) => {
    chatLog.push(`### @${who}\n${(text || '').slice(0, 3000)}`);
    writeFileSync(join(workDir, 'CHAT.md'), chatLog.join('\n\n---\n\n'));
  };

  // Wave 1: 2 parallel builders reading/writing freely
  const w1 = await Promise.all(['builder-a', 'builder-b'].map(async name => {
    const dir = join(armDir, name);
    cpSync(workDir, dir, { recursive: true });
    const r = await runAgent({
      provider: 'claude',
      prompt: `${BASE_TASK(lib)}\n\nYou are @${name} in a peer-chat swarm. Implement the library and summarize your design, guesses, and open questions for your peers.`,
      cwd: dir, timeoutMs,
    });
    return { name, dir, r };
  }));
  for (const { name, r } of w1) {
    appendChat(name, r.text);
    calls.push({ stage: `w1-${name}`, provider: r.provider, elapsedMs: r.elapsedMs, timedOut: r.timedOut, usage: r.usage });
    console.log(`[e3] ${lib} arm-2-raw-chat w1 ${name} done (${Math.round(r.elapsedMs / 1000)}s)`);
  }
  copyCodeOnly(w1[0].dir, workDir, lib);
  writeFileSync(join(workDir, 'CHAT.md'), chatLog.join('\n\n---\n\n'));

  // Wave 2: 2 parallel builders reading full unfiltered CHAT.md
  const w2 = await Promise.all(['builder-c', 'builder-d'].map(async name => {
    const dir = join(armDir, name);
    cpSync(workDir, dir, { recursive: true });
    const r = await runAgent({
      provider: 'claude',
      prompt: `${BASE_TASK(lib)}\n\nRead CHAT.md for your peers' full discussion, drafts, and guesses. Improve the implementation and post your thoughts/guesses.`,
      cwd: dir, timeoutMs,
    });
    return { name, dir, r };
  }));
  for (const { name, r } of w2) {
    appendChat(name, r.text);
    calls.push({ stage: `w2-${name}`, provider: r.provider, elapsedMs: r.elapsedMs, timedOut: r.timedOut, usage: r.usage });
    console.log(`[e3] ${lib} arm-2-raw-chat w2 ${name} done (${Math.round(r.elapsedMs / 1000)}s)`);
  }
  copyCodeOnly(w2[0].dir, workDir, lib);
  writeFileSync(join(workDir, 'CHAT.md'), chatLog.join('\n\n---\n\n'));

  // Wave 3: 2 sequential integration/polish legs with full CHAT.md
  for (let i = 1; i <= 2; i++) {
    const r = await runAgent({
      provider: 'claude',
      prompt: `${BASE_TASK(lib)}\n\nRead CHAT.md for the full swarm conversation. Finalize and polish the implementation.`,
      cwd: workDir, timeoutMs,
    });
    appendChat(`integrator-${i}`, r.text);
    calls.push({ stage: `w3-integrator-${i}`, provider: r.provider, elapsedMs: r.elapsedMs, timedOut: r.timedOut, usage: r.usage });
    console.log(`[e3] ${lib} arm-2-raw-chat w3 integrator-${i} done (${Math.round(r.elapsedMs / 1000)}s)`);
  }
  rmSync(join(workDir, 'CHAT.md'), { force: true });
  const score = scoreAttempt(lib, workDir);
  return { arm: 'arm-2-raw-chat', calls, score };
}

async function runArm3Epistemic(lib, armDir, timeoutMs, secondJudge = 'codex') {
  const calls = [];
  // Wave 1: 2 strictly isolated explorers (zero visibility into each other)
  const explorers = await Promise.all(['explorer-1', 'explorer-2'].map(async (name, idx) => {
    const dir = join(armDir, name);
    stageBaseRepo(lib, dir);
    const focus = idx === 0
      ? 'Focus on core API contracts, return types, state transitions, and documented edge cases.'
      : 'Focus on error handling, corner cases, cross-module interactions, and subtle docstring/README requirements.';
    const prompt = [
      `[phase: explore] ISOLATED EXPLORATION for "${lib}".`,
      focus,
      'Read the stubs, docstrings, README, and docs. Do NOT edit files. Output a list of structured lines ONLY in this exact format:',
      'FINDING: <concrete spec requirement or edge case> [evidence: <exact file:line or docstring quote>] [doubt: <what remains ambiguous>]',
      'Any claim without [evidence: ...] must be prefixed GUESS: instead.',
    ].join('\n\n');
    const r = await runAgent({ provider: 'claude', prompt, cwd: dir, timeoutMs, readOnly: true });
    calls.push({ stage: `w1-${name}`, provider: r.provider, elapsedMs: r.elapsedMs, timedOut: r.timedOut, usage: r.usage });
    console.log(`[e3] ${lib} arm-3-epistemic w1 ${name} done (${Math.round(r.elapsedMs / 1000)}s)`);
    return { name, text: r.text };
  }));

  // Epistemic Gate: feed lines through Starling's vettedLibrary() — strips GUESSes, raw prose, and author handles!
  let evId = 1;
  const events = [];
  for (const { name, text } of explorers) {
    for (const line of (text || '').split('\n')) {
      const trimmed = line.trim();
      if (/^(?:FINDING|GUESS)\s*:/i.test(trimmed)) {
        events.push({ id: evId++, type: 'message', instance: name, ts: new Date().toISOString(),
          data: { from: name, thread: lib, text: trimmed, sender_kind: 'instance' } });
      }
    }
  }
  const libObj = vettedLibrary(events, { max: 40 });
  const libraryPacket = formatVettedLibrary(libObj);

  // Wave 2: 1 fresh-context builder receiving ONLY clean starter repo + vettedLibrary packet
  const buildDir = join(armDir, 'builder');
  stageBaseRepo(lib, buildDir);
  const buildRes = await runAgent({
    provider: 'claude',
    prompt: `${BASE_TASK(lib)}\n\nUse the following vetted findings library (evidence-backed spec facts only; guesses and peer chat excluded):\n\n${libraryPacket}`,
    cwd: buildDir, timeoutMs,
  });
  calls.push({ stage: 'w2-builder', provider: buildRes.provider, elapsedMs: buildRes.elapsedMs, timedOut: buildRes.timedOut, usage: buildRes.usage });
  console.log(`[e3] ${lib} arm-3-epistemic w2 builder done (${Math.round(buildRes.elapsedMs / 1000)}s; vetted=${libObj.count}, excludedGuesses=${libObj.excludedGuesses})`);

  // Wave 3: Unanimous blind cross-harness judge panel (claude-opus-5-5 + gpt-6.2-sol)
  const judgePrompt = [
    `[phase: judge] BLIND CROSS-HARNESS PANEL REVIEW for "${lib}".`,
    'You have zero overlap with the builder. Read the implementation against the docstrings, README, and docs.',
    'Run concrete Python counterfactual probes (using python3 -c) to test subtle edge cases, exception types, and cross-module contracts.',
    'List every verified bug with its exact failing probe, then end with either:',
    'VERDICT: ACCEPT — <verified evidence>',
    'OR',
    'VERDICT: REJECT — <concrete failing probe(s) and exact file/function defects>',
  ].join('\n\n');
  const judges = await Promise.all(['claude', secondJudge].map(async (provider, idx) => {
    const jDir = join(armDir, `judge-${idx + 1}-${provider}`);
    cpSync(buildDir, jDir, { recursive: true });
    const r = await runAgent({ provider, prompt: judgePrompt, cwd: jDir, timeoutMs, readOnly: true });
    calls.push({ stage: `w3-judge-${idx + 1}-${provider}`, provider: r.provider, elapsedMs: r.elapsedMs, timedOut: r.timedOut, usage: r.usage });
    console.log(`[e3] ${lib} arm-3-epistemic w3 judge-${idx + 1} (${provider}) done (${Math.round(r.elapsedMs / 1000)}s)`);
    return { provider, idx, text: r.text };
  }));

  const T0 = '2026-12-19T00:00:00.000Z';
  const panelEvents = judges.map((j, i) => ({
    id: i + 1, type: 'message', instance: `judge-${i + 1}`, ts: '2026-12-19T01:00:00.000Z',
    data: { from: `judge-${i + 1}`, thread: lib, text: j.text || '' },
  }));
  const panel = panelVerdict({
    panel: { thread: lib, ts: T0, judges: [{ handle: 'judge-1', harness: 'claude' }, { handle: 'judge-2', harness: secondJudge }] },
    events: panelEvents,
  });

  // Wave 4: 1 targeted repair leg using ONLY judge objections (if panel did not unanimously accept)
  const finalDir = join(armDir, 'final');
  copyCodeOnly(buildDir, finalDir, lib);
  if (!panel.accepted) {
    const objections = judges.map(j => `--- Blind Judge (${j.provider}) ---\n${(j.text || '').slice(-3500)}`).join('\n\n');
    const fixRes = await runAgent({
      provider: 'claude',
      prompt: `${BASE_TASK(lib)}\n\nAn independent blind judge panel rejected the current implementation with the following verified objections. Fix every verified defect cleanly without introducing regressions:\n\n${objections}`,
      cwd: finalDir, timeoutMs,
    });
    calls.push({ stage: 'w4-repair', provider: fixRes.provider, elapsedMs: fixRes.elapsedMs, timedOut: fixRes.timedOut, usage: fixRes.usage });
    console.log(`[e3] ${lib} arm-3-epistemic w4 repair done (${Math.round(fixRes.elapsedMs / 1000)}s)`);
  }
  const score = scoreAttempt(lib, finalDir);
  return {
    arm: 'arm-3-epistemic',
    vettedLibrary: { count: libObj.count, excludedGuesses: libObj.excludedGuesses, excludedRejected: libObj.excludedRejected },
    panel: { accepted: panel.accepted, state: panel.state },
    calls,
    score,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
  const libs = (opt('--libs') || 'simpy,parsel').split(',').filter(Boolean);
  const arms = (opt('--arms') || 'arm-1-amnesia,arm-2-raw-chat,arm-3-epistemic').split(',').filter(Boolean);
  const timeoutMs = Number(opt('--call-sec') || 300) * 1000;
  const secondJudge = opt('--panel-second') || 'codex';
  const outPath = resolve(repo, opt('--out') || 'bench/discovery-topology/results.json');
  const runRoot = join(WORK_ROOT, `run-${Date.now()}`);
  mkdirSync(runRoot, { recursive: true, mode: 0o700 });

  const results = existsSync(outPath) ? JSON.parse(readFileSync(outPath, 'utf8')) : { protocolCommit: null, libs: {} };
  results.protocolCommit = execFileSync('git', ['-C', repo, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  results.updatedAt = new Date().toISOString();

  for (const lib of libs) {
    results.libs[lib] = results.libs[lib] || {};
    for (const arm of arms) {
      const armDir = join(runRoot, lib, arm);
      mkdirSync(armDir, { recursive: true, mode: 0o700 });
      console.log(`\n=== E3 Starting ${lib} / ${arm} ===`);
      if (arm === 'arm-1-amnesia') results.libs[lib][arm] = await runArm1Amnesia(lib, armDir, timeoutMs);
      else if (arm === 'arm-2-raw-chat') results.libs[lib][arm] = await runArm2RawChat(lib, armDir, timeoutMs);
      else if (arm === 'arm-3-epistemic') results.libs[lib][arm] = await runArm3Epistemic(lib, armDir, timeoutMs, secondJudge);
      writeFileSync(outPath, JSON.stringify(results, null, 2) + '\n');
    }
  }
  console.log(`\n=== E3 Complete -> ${outPath} ===`);
}

await main();
