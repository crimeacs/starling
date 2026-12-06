#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));

function validate({ decisionText, archMetrics, telemetryMetrics, rootExists = existsSync }) {
  assert.ok(decisionText && decisionText.length >= 2500, 'DECISION.md must be substantive (>= 2500 chars)');

  // 1. Must explicitly distinguish claude-notes (vault) vs claude-note (engine)
  assert.match(decisionText, /\/Users\/anovosel\/Documents\/claude-notes\b/, 'Must explicitly evaluate /Users/anovosel/Documents/claude-notes');
  assert.match(decisionText, /\/Users\/anovosel\/Documents\/claude-note\b(?!s)/, 'Must explicitly evaluate /Users/anovosel/Documents/claude-note');
  assert.match(decisionText, /Verdict\s*\(`claude-notes`|\bclaude-notes\b[^\n]{0,80}\bNO\b/i, 'Must state explicit verdict on claude-notes vault');
  assert.match(decisionText, /Verdict\s*\(`claude-note`|\bclaude-note\b[^\n]{0,120}\b(NO|OPT-IN|OPTIONAL|SEPARATE)\b/i, 'Must state explicit verdict on claude-note engine');

  // 2. Every absolute /Users/anovosel/... file path cited in DECISION.md (excluding glob wildcards) must exist on disk
  const citedPaths = [...decisionText.matchAll(/\/Users\/anovosel\/[A-Za-z0-9._/-]+/g)]
    .map(m => m[0].replace(/[.,;:)`]+$/, ''))
    .filter(p => !p.includes('*'));
  assert.ok(citedPaths.length >= 8, `Expected >= 8 concrete /Users/anovosel/... paths cited, got ${citedPaths.length}`);
  for (const p of new Set(citedPaths)) {
    assert.ok(rootExists(p), `Cited path does not exist on disk: ${p}`);
  }

  // 3. Architecture metrics must match ground-truth vault & engine properties
  assert.equal(typeof archMetrics.vaultRootNoteCount, 'number', 'archMetrics.vaultRootNoteCount required');
  assert.ok(archMetrics.vaultRootNoteCount > 50, 'vaultRootNoteCount must reflect real vault (>50 notes)');
  assert.ok(Array.isArray(archMetrics.externalRuntimeDeps) && archMetrics.externalRuntimeDeps.length >= 2, 'externalRuntimeDeps required');
  assert.equal(typeof archMetrics.privateOrProjectSpecificLeakRisk, 'boolean', 'privateOrProjectSpecificLeakRisk boolean required');
  assert.equal(archMetrics.privateOrProjectSpecificLeakRisk, true, 'Vault contains private/company-specific notes that cannot ship in Starling');

  // 4. Telemetry metrics must come from >= 20 real sampled sessions/events
  assert.equal(typeof telemetryMetrics.transcriptsInspected, 'number', 'telemetryMetrics.transcriptsInspected required');
  assert.ok(telemetryMetrics.transcriptsInspected >= 20, `Expected >= 20 transcripts inspected, got ${telemetryMetrics.transcriptsInspected}`);
  assert.equal(typeof telemetryMetrics.preInvocationInjectionsCount, 'number', 'preInvocationInjectionsCount required');
  assert.equal(typeof telemetryMetrics.postInvocationSentinelCount, 'number', 'postInvocationSentinelCount required');
  assert.ok(telemetryMetrics.preInvocationInjectionsCount > 0, 'Must measure real PreInvocation hook injections');
  assert.ok(telemetryMetrics.postInvocationSentinelCount > 0, 'Must measure real PostInvocation sentinel injections');

  // 5. Required trade-off dimensions covered in DECISION.md
  for (const topic of ['install.sh', 'PreInvocation', 'PostInvocation', 'qmd', 'AMS', 'groupthink', 'new device']) {
    assert.ok(decisionText.toLowerCase().includes(topic.toLowerCase()), `DECISION.md missing required analysis dimension: ${topic}`);
  }
}

if (process.argv.includes('--counterfactual')) {
  const validDecision = [
    '# Decision',
    'Verdict (`claude-notes`): NO — `/Users/anovosel/Documents/claude-notes` is a private vault.',
    'Verdict (`claude-note`): OPT-IN SEPARATE — `/Users/anovosel/Documents/claude-note` is not bundled in `/Users/anovosel/Documents/starling/install.sh`.',
    'Refs: `/Users/anovosel/Documents/starling/starling`, `/Users/anovosel/Documents/starling/README.md`,',
    '`/Users/anovosel/Documents/claude-note/pyproject.toml`, `/Users/anovosel/Documents/claude-notes`,',
    '`/Users/anovosel/.gemini/config/plugins/claude-note/rules/AGENTS.md`, `/Users/anovosel/Documents/starling/work/claude-note-study/PROJECT_ROOM.md`.',
    'Covers install.sh, PreInvocation, PostInvocation, qmd, AMS groupthink, and new device setup. '.repeat(45),
  ].join('\n');
  const validArch = { vaultRootNoteCount: 200, externalRuntimeDeps: ['uv', 'qmd'], privateOrProjectSpecificLeakRisk: true };
  const validTel = { transcriptsInspected: 30, preInvocationInjectionsCount: 50, postInvocationSentinelCount: 15 };

  // Sanity: valid mock passes
  validate({ decisionText: validDecision, archMetrics: validArch, telemetryMetrics: validTel });

  // Counterfactual 1: fabricated file path MUST fail
  assert.throws(
    () => validate({
      decisionText: validDecision + '\nSee `/Users/anovosel/Documents/claude-note/DOES_NOT_EXIST_FAKE.py`.',
      archMetrics: validArch,
      telemetryMetrics: validTel,
    }),
    /Cited path does not exist/,
    'Counterfactual 1 failed: fabricated path was not caught',
  );

  // Counterfactual 2: tiny unmeasured telemetry sample MUST fail
  assert.throws(
    () => validate({
      decisionText: validDecision,
      archMetrics: validArch,
      telemetryMetrics: { ...validTel, transcriptsInspected: 3 },
    }),
    /Expected >= 20 transcripts inspected/,
    'Counterfactual 2 failed: tiny transcript sample was not caught',
  );

  // Counterfactual 3: conflating claude-note and claude-notes (omitting claude-notes) MUST fail
  assert.throws(
    () => validate({
      decisionText: validDecision.replaceAll('claude-notes', 'claude-note'),
      archMetrics: validArch,
      telemetryMetrics: validTel,
    }),
    /claude-notes/,
    'Counterfactual 3 failed: missing claude-notes distinction was not caught',
  );

  console.log('COUNTERFACTUAL CHECKS PASSED (3/3 negative probes rejected as expected).');
  process.exit(0);
}

const decisionPath = join(dir, 'DECISION.md');
const archPath = join(dir, 'metrics-architecture.json');
const telPath = join(dir, 'metrics-telemetry.json');

for (const p of [decisionPath, archPath, telPath]) {
  assert.ok(existsSync(p), `Missing required artifact: ${p}`);
}

const decisionText = readFileSync(decisionPath, 'utf8');
const archMetrics = JSON.parse(readFileSync(archPath, 'utf8'));
const telemetryMetrics = JSON.parse(readFileSync(telPath, 'utf8'));

// Cross-check vaultRootNoteCount against actual filesystem count in /Users/anovosel/Documents/claude-notes
const actualRootMd = readdirSync('/Users/anovosel/Documents/claude-notes').filter(f => f.endsWith('.md')).length;
assert.ok(
  Math.abs(archMetrics.vaultRootNoteCount - actualRootMd) <= 25,
  `archMetrics.vaultRootNoteCount (${archMetrics.vaultRootNoteCount}) diverges from live /Users/anovosel/Documents/claude-notes/*.md count (${actualRootMd})`,
);

validate({ decisionText, archMetrics, telemetryMetrics });
console.log(`ALL CHECKS PASSED: live vault root md=${actualRootMd}, transcripts=${telemetryMetrics.transcriptsInspected}, pre=${telemetryMetrics.preInvocationInjectionsCount}, post=${telemetryMetrics.postInvocationSentinelCount}`);
