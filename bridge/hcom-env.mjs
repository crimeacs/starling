#!/usr/bin/env node
// What runtime/hcom-env.sh is, for a shell that cannot run bash (PowerShell, cmd): `node bridge/hcom-env.mjs hcom <args>`.
// Same Antigravity guard and clean environment; the child keeps this terminal.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { buildCleanHcomEnv, assertAntigravityTosSafe, HCOM_BIN } from './hcom-fast.mjs';

const argv = process.argv.slice(2);
const head = String(argv[0] || '');
if (head !== 'hcom' && !/(?:^|[\\/])hcom(?:\.exe)?$/i.test(head)) {
  console.error('Usage: node bridge/hcom-env.mjs hcom <args>');
  process.exit(2);
}
try { assertAntigravityTosSafe(argv.slice(1)); } catch (err) {
  console.error(err.message);
  console.error('Run Antigravity sessions exclusively inside the official Google Antigravity harness.');
  process.exit(2);
}
const bin = process.env.STARLING_HCOM_BIN || HCOM_BIN;
if (!existsSync(bin)) {
  const hint = process.platform === 'win32'
    ? 'powershell -ExecutionPolicy Bypass -File install.ps1'
    : './install.sh';
  console.error(`${bin} is missing. Run ${hint} first.`);
  process.exit(1);
}
const result = spawnSync(bin, argv.slice(1), {
  stdio: 'inherit',
  env: buildCleanHcomEnv(),
});
if (result.error) { console.error(result.error.message); process.exit(1); }
process.exit(result.status ?? 1);
