// Run upstream's actual plugin tests in Node, replacing only its unavailable
// Claude test-library import with Node assertions. The host API remains the
// mock supplied by upstream tests; this does not launch or validate Claude.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = resolve(process.argv[2] || '../../hcom_work');
const tests = [];
globalThis.__hcomTest = (name, callback) => tests.push({ name, callback });
globalThis.__hcomExpect = value => ({
  toBe: expected => assert.strictEqual(value, expected),
  toEqual: expected => assert.deepStrictEqual(value, expected),
});
let source = await readFile(resolve(repo, 'src/claude_mod/tests/register.test.ts'), 'utf8');
source = source.replace("import { expect, test } from 'claude-code/testing'",
  'const expect = globalThis.__hcomExpect; const test = globalThis.__hcomTest;');
source = source.replace("'../hooks/register.js'", JSON.stringify(pathToFileURL(resolve(repo, 'src/claude_mod/hooks/register.js')).href));
const js = stripTypeScriptTypes(source, { mode: 'strip' });
await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
let failures = 0;
for (const { name, callback } of tests) {
  try {
    await callback();
    // Let completed submissions' reports settle before a new test resets the
    // module globals, matching a serial host test runner.
    for (let i = 0; i < 20; i++) await Promise.resolve();
    console.log('PASS', name);
  } catch (error) {
    failures++;
    console.error('FAIL', name, error);
  }
}
console.log(`${tests.length - failures}/${tests.length} upstream plugin tests passed (mock Claude host)`);
process.exitCode = failures ? 1 : 0;
