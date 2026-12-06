#!/usr/bin/env node
// Acceptance check for docs/blog/swarm-riding-for-dummies.md (swarm `swarmblog`).
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const file = process.argv[2] || join(ROOT, 'docs/blog/swarm-riding-for-dummies.md');
const fails = [];
if (!existsSync(file)) { console.error(`FAIL missing ${file}`); process.exit(1); }
const md = readFileSync(file, 'utf8');

if (md.split('\n')[0].trim() !== '# Swarm Riding for Dummies') fails.push('first line must be "# Swarm Riding for Dummies"');

const bodyOnly = md.split(/^## (?:Sources|References|Further reading)\b/m)[0];
const prose = bodyOnly.replace(/```[\s\S]*?```/g, ' ');
const words = prose.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
if (words < 2200 || words > 4700) fails.push(`word count ${words} outside 2200-4700`);
// v3 (founder 2026-12-05 22:50): core line verbatim, management science backbone, sources listed.
if (!md.includes('Let agents try things their own way. When one figures something out, help the others build on it.'))
  fails.push('core line missing (verbatim)');
if (!/^## (Sources|References|Further reading)\b/m.test(md)) fails.push('missing "## Sources" section');
for (const name of ['Lawrence', 'March', 'Galbraith', 'Carlile', 'Heath'])
  if (!md.includes(name)) fails.push(`management source not cited: ${name}`);

// v2 (founder 2026-12-05): standalone essay. No Q-numbers, no quoting/attributing reader comments,
// no coverage table in the post. Coverage lives in coverage.md and must point at real post headings.
if (/\bQ\d{1,2}\b/.test(md)) fails.push('post mentions Q-numbers');
if (/[\u0400-\u04FF]/.test(md)) fails.push('post contains Cyrillic (quoted comments?)');
for (const w of ['nn_for_science', 'commenter', 'comments came back', 'one reader', 'a reader', 'you asked', 'readers asked', 'we asked'])
  if (md.toLowerCase().includes(w)) fails.push(`post frames itself around the comment thread: "${w}"`);
if (/^#+ .*(coverage|what you asked)/im.test(md)) fails.push('coverage section must not be in the post');
const covFile = join(ROOT, 'work/blog-swarm-riding/coverage.md');
if (!existsSync(covFile)) fails.push('missing work/blog-swarm-riding/coverage.md');
else {
  const cov = readFileSync(covFile, 'utf8');
  const heads = new Set([...md.matchAll(/^#{2,3} (.+)$/gm)].map((m) => m[1].trim()));
  for (let i = 1; i <= 20; i++) {
    const line = cov.split('\n').find((l) => new RegExp(`^\\|\\s*Q${i}\\s*\\|`).test(l));
    if (!line) { fails.push(`coverage.md missing Q${i}`); continue; }
    if (/\bSKIPPED\b/.test(line)) continue;
    const cited = [...line.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    if (!cited.length || !cited.every((h) => heads.has(h))) fails.push(`coverage.md Q${i} must cite existing post headings in "double quotes" (or mark SKIPPED)`);
  }
}

const known = new Set(['models','spawn','up','lead','status','ams','dispatch','wait','ask','handoff','bench','verify','git','board','board-sync','swarm','work','end','retro','reset','doctor','demo','down','goal','escalate','finding','who','stop']);
const cmds = [...md.matchAll(/\.\/starling\s+([a-z][a-z-]*)/g)].map((m) => m[1]);
const bad = [...new Set(cmds.filter((c) => !known.has(c)))];
if (bad.length) fails.push(`unknown ./starling subcommands: ${bad.join(', ')}`);
if (!cmds.length) fails.push('no ./starling commands quoted');

for (const banned of ['hcom agy', 'hcom antigravity', 'listen --name', '<repo-url>', 'not public yet']) if (md.toLowerCase().includes(banned.toLowerCase())) fails.push(`banned/outdated string: ${banned}`);

console.log(JSON.stringify({ file, words, starling_cmds: [...new Set(cmds)], fails }, null, 1));
process.exit(fails.length ? 1 : 0);
