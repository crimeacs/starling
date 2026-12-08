#!/usr/bin/env node
// What runtime/hcom-env.sh is, for a shell that cannot run bash (PowerShell, cmd): `node bridge/hcom-env.mjs hcom <args>`.
// Same Antigravity guard and clean environment; the child keeps this terminal.
import { spawnSync } from 'node:child_process';
import { buildCleanHcomEnv, assertAntigravityTosSafe, HCOM_BIN, HCOM_STATE_DIR } from './hcom-fast.mjs';

const argv = process.argv.slice(2);
if (argv[0] !== 'hcom') {
  console.error('Usage: node bridge/hcom-env.mjs hcom <args>');
  process.exit(2);
}
try { assertAntigravityTosSafe(argv.slice(1)); } catch (err) {
  console.error(err.message);
  console.error('Run Antigravity sessions exclusively inside the official Google Antigravity harness.');
  process.exit(2);
}
const result = spawnSync(HCOM_BIN, argv.slice(1), {
  stdio: 'inherit',
  env: { ...buildCleanHcomEnv(), HCOM_DIR: HCOM_STATE_DIR },
});
if (result.error) { console.error(result.error.message); process.exit(1); }
process.exit(result.status ?? 1);
