/**
 * Cryptographic Pre-Registration & Holdout-Budget Vault (Starling Epistemic Research OS).
 *
 * Hashes frozen hypothesis/threshold plans (`sha256`) into `.starling/holdouts.json` before
 * granting access to a holdout split. Once a holdout split is scored (`SPENT`), any later
 * run/judge touching it is permanently labeled `exploratory` (never `confirmatory`).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

const HOLDOUT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype', 'toString', 'valueOf']);

function assertValidHoldoutId(holdoutId) {
  const id = String(holdoutId || '').trim();
  if (!HOLDOUT_ID_RE.test(id) || id.includes('..') || RESERVED_KEYS.has(id)) {
    throw new RangeError(`Invalid holdout split id "${holdoutId}" (use 1-80 chars of A-Za-z0-9._-)`);
  }
  return id;
}

function normThread(thread) {
  return String(thread || '').trim().replace(/^#/, '').toLowerCase();
}

export function holdoutLedgerPath(root) {
  return join(resolve(root || process.cwd()), '.starling', 'holdouts.json');
}

function readLedger(root) {
  const file = holdoutLedgerPath(root);
  if (!existsSync(file)) return { version: 1, holdouts: {} };
  const parsed = JSON.parse(readFileSync(file, 'utf-8'));
  if (!parsed || typeof parsed !== 'object' || typeof parsed.holdouts !== 'object') {
    throw new Error(`Corrupt holdout ledger at ${file}`);
  }
  return parsed;
}

function writeLedger(root, ledger) {
  const file = holdoutLedgerPath(root);
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(ledger, null, 2) + '\n', 'utf-8');
  renameSync(tmp, file);
  return file;
}

/**
 * Cryptographically pre-register a frozen plan file against a holdout split.
 * Refuses if the holdout split is already SPENT.
 */
export function preregisterPlan({
  root = process.cwd(),
  thread,
  planPath,
  holdoutId,
  swarmId = '',
  by = '',
} = {}) {
  const repoRoot = resolve(root);
  const id = assertValidHoldoutId(holdoutId);
  const t = normThread(thread);
  if (!t) throw new Error('preregisterPlan requires --thread <t>');
  const rawPlan = String(planPath || '').trim();
  if (!rawPlan) throw new Error('preregisterPlan requires --plan <plan.md>');
  const fullPlan = isAbsolute(rawPlan) ? resolve(rawPlan) : resolve(repoRoot, rawPlan);
  if (!existsSync(fullPlan) || !statSync(fullPlan).isFile()) {
    throw new Error(`Pre-registration plan file not found: ${rawPlan}`);
  }
  const planSha256 = createHash('sha256').update(readFileSync(fullPlan)).digest('hex');
  const ledger = readLedger(repoRoot);
  const existing = Object.hasOwn(ledger.holdouts, id) ? ledger.holdouts[id] : null;
  if (existing?.status === 'SPENT') {
    throw new Error(`Holdout "${id}" is already SPENT (spent at ${existing.spentAt || 'unknown'}). Cannot re-register as confirmatory.`);
  }
  const relPlan = relative(repoRoot, fullPlan).startsWith('..') ? fullPlan : relative(repoRoot, fullPlan);
  const entry = {
    holdoutId: id,
    status: 'REGISTERED',
    planPath: relPlan,
    planSha256,
    thread: t,
    swarmId: String(swarmId || '').trim(),
    by: String(by || '').trim().replace(/^@/, ''),
    registeredAt: new Date().toISOString(),
    spends: existing?.spends || [],
  };
  ledger.holdouts[id] = entry;
  const file = writeLedger(repoRoot, ledger);
  return {
    ok: true,
    holdoutId: id,
    status: 'REGISTERED',
    thread: t,
    planPath: relPlan,
    planSha256,
    file,
    tag: `[preregister: ${id} sha256=${planSha256}]`,
  };
}

/** Read-only check of a holdout split's status for `ams judge`. */
export function checkHoldoutStatus({ root = process.cwd(), holdoutId, thread = '' } = {}) {
  const id = assertValidHoldoutId(holdoutId);
  const ledger = readLedger(resolve(root));
  const entry = Object.hasOwn(ledger.holdouts, id) ? ledger.holdouts[id] : null;
  if (!entry) {
    return {
      exists: false,
      holdoutId: id,
      status: 'UNREGISTERED',
      confirmatoryEligible: false,
      label: 'exploratory',
      reason: 'unregistered_holdout',
      entry: null,
    };
  }
  const t = normThread(thread);
  const threadOk = !t || entry.thread === t;
  const eligible = entry.status === 'REGISTERED' && threadOk;
  return {
    exists: true,
    holdoutId: id,
    status: entry.status,
    confirmatoryEligible: eligible,
    label: eligible ? 'confirmatory' : 'exploratory',
    reason: entry.status === 'SPENT'
      ? 'holdout_already_spent'
      : threadOk
        ? 'preregistered_ready'
        : 'thread_mismatch',
    entry,
  };
}

/**
 * Mark a holdout split as permanently SPENT when scored/judged.
 * Only the first spend matching the registered thread (and optional planSha256) earns `confirmatory`;
 * every subsequent access or unregistered access is permanently labeled `exploratory`.
 */
export function spendHoldout({
  root = process.cwd(),
  holdoutId,
  thread = '',
  planSha256 = '',
  artifactSha256 = '',
  by = '',
} = {}) {
  const repoRoot = resolve(root);
  const id = assertValidHoldoutId(holdoutId);
  const t = normThread(thread);
  const ledger = readLedger(repoRoot);
  const now = new Date().toISOString();
  const spendRecord = {
    at: now,
    thread: t,
    by: String(by || '').trim().replace(/^@/, ''),
    artifactSha256: String(artifactSha256 || '').trim(),
  };

  const existing = Object.hasOwn(ledger.holdouts, id) ? ledger.holdouts[id] : null;
  if (!existing) {
    ledger.holdouts[id] = {
      holdoutId: id,
      status: 'SPENT',
      planPath: null,
      planSha256: null,
      thread: t,
      registeredAt: null,
      spentAt: now,
      spends: [{ ...spendRecord, label: 'exploratory', reason: 'unregistered_holdout' }],
    };
    const file = writeLedger(repoRoot, ledger);
    return {
      holdoutId: id,
      status: 'SPENT',
      confirmatory: false,
      label: 'exploratory',
      reason: 'unregistered_holdout',
      file,
    };
  }

  if (existing.status === 'SPENT') {
    existing.spends = [...(existing.spends || []), { ...spendRecord, label: 'exploratory', reason: 'holdout_already_spent' }];
    const file = writeLedger(repoRoot, ledger);
    return {
      holdoutId: id,
      status: 'SPENT',
      confirmatory: false,
      label: 'exploratory',
      reason: 'holdout_already_spent',
      planSha256: existing.planSha256,
      file,
    };
  }

  const threadOk = !t || existing.thread === t;
  const planOk = !planSha256 || existing.planSha256 === String(planSha256).trim().toLowerCase();
  const confirmatory = threadOk && planOk;
  const label = confirmatory ? 'confirmatory' : 'exploratory';
  const reason = confirmatory ? 'preregistered_first_spend' : (!threadOk ? 'thread_mismatch' : 'plan_sha_mismatch');

  existing.status = 'SPENT';
  existing.spentAt = now;
  existing.spends = [...(existing.spends || []), { ...spendRecord, label, reason }];
  const file = writeLedger(repoRoot, ledger);
  return {
    holdoutId: id,
    status: 'SPENT',
    confirmatory,
    label,
    reason,
    planSha256: existing.planSha256,
    file,
  };
}
