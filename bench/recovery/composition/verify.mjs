// This verifier is only for replaying the finite ledger of independently graded submissions.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [mode, candidate] = process.argv.slice(2);
const block = JSON.parse(readFileSync('visible.json'));
const checks = [];
for (const { name, ids, grades } of block) {
  const bytes = readFileSync(join(candidate, name));
  const sha = mode === 'source' ? createHash('sha256').update(bytes).digest('hex') : bytes.toString();
  assert(Object.hasOwn(grades, sha));
  const failed = new Set(grades[sha]);
  for (const [i, id] of ids.entries()) checks.push({ id: name + '/' + id, passed: !failed.has(i) });
}
process.stdout.write(JSON.stringify({ checks }));
