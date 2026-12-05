// Release A1 (5): no tracked code names one machine's home folder (/Users/<name>/..., /home/<name>/...).
// Code finds home with os.homedir() and the checkout from its own location. Markdown is prose (docs and
// rooms: release A2 and B handle those), and work/, film/ and research/ move out of this repository in B.
// Run: node validation/home-paths.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HOME_PATH = /(?:^|[^\w.])\/(?:Users|home)\/(?!Shared\/)[A-Za-z0-9._-]+\//;
const SKIP = /^(?:work|film|research)\/|\.md$|\.(?:png|jpe?g|gif|webp|mp4|mov|zip|ico|woff2?|pdf)$/i;

export function homePathHits(files, read) {
  const hits = [];
  for (const file of files) {
    if (SKIP.test(file)) continue;
    let text = '';
    try { text = read(file); } catch { continue; }
    text.split('\n').forEach((line, i) => { if (HOME_PATH.test(line)) hits.push(`${file}:${i + 1}: ${line.trim().slice(0, 140)}`); });
  }
  return hits;
}

// The scanner catches a planted path and leaves the rest alone.
// The planted paths are assembled at run time, so this file never names a home folder itself.
const U = ['', 'Users', ''].join('/');
const H = ['', 'home', ''].join('/');
const planted = { 'bridge/x.mjs': `const exe = '${U}' + 'x';\nconst api = '${U}someone/.gemini/bin/agentapi';\n`, 'docs/a.md': `${U}someone/x`, 'install.sh': `X=${H}dev/bin\n`, 'ok.mjs': `join(homedir(), '.gemini')\n/opt/x${U}y/` };
assert.deepEqual(homePathHits(Object.keys(planted), f => planted[f]).map(h => h.split(':').slice(0, 2).join(':')), ['bridge/x.mjs:2', 'install.sh:1']);

const files = execFileSync('git', ['-C', ROOT, 'ls-files'], { encoding: 'utf-8' }).split('\n').filter(Boolean);
const hits = homePathHits(files, f => readFileSync(join(ROOT, f), 'utf-8'));
assert.deepEqual(hits, [], `home-folder paths in tracked code (use os.homedir() or a path relative to the checkout):\n${hits.join('\n')}`);
console.log('HOME_PATHS_OK');
