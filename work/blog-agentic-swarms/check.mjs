// Acceptance check for post.md. Run: node check.mjs  (exits 0 when the post meets the brief)
import { readFileSync, existsSync } from 'node:fs';

const fail = [];
if (!existsSync(new URL('./post.md', import.meta.url))) {
  console.error('FAIL: post.md is missing');
  process.exit(1);
}
const md = readFileSync(new URL('./post.md', import.meta.url), 'utf8');
const body = md.replace(/```[\s\S]*?```/g, ' ');

const words = body.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').split(/\s+/).filter(w => /[A-Za-z0-9]/.test(w)).length;
if (words < 1200 || words > 1800) fail.push(`word count ${words} (needs 1200-1800)`);

const headings = [...body.matchAll(/^#{2,3}\s+(.+)$/gm)].map(m => m[1].toLowerCase());
const need = [
  ['what', /what (is|are)\b.*swarm/],
  ['how', /how\b.*(work|run)/],
  ['benefit', /benefit|why|buys|gain/],
  ['limit', /limit|cost|catch|downside|trade-?off/],
];
for (const [name, re] of need) if (!headings.some(h => re.test(h))) fail.push(`no "${name}" heading`);

const links = [...new Set([...body.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map(m => m[1].replace(/#.*$/, '')))];
if (links.length < 5) fail.push(`only ${links.length} distinct source links (needs 5)`);

// Every percentage or "Nx" multiplier must sit in a sentence that also carries a link.
for (const sentence of body.split(/(?<=[.!?])\s+|\n{2,}/)) {
  if (/\b\d+(\.\d+)?\s?%|\b\d+(\.\d+)?×|\b\d+(\.\d+)?x\b/.test(sentence) && !/\]\(https?:\/\//.test(sentence)) {
    fail.push(`unlinked number: "${sentence.trim().slice(0, 90)}"`);
  }
}

const hype = body.match(/\b(revolutionary|game-?changing|groundbreaking|unleash|supercharge)\b/gi);
if (hype) fail.push(`hype words: ${[...new Set(hype.map(h => h.toLowerCase()))].join(', ')}`);

if (fail.length) {
  console.error('FAIL\n- ' + fail.join('\n- '));
  process.exit(1);
}
console.log(`CHECK_OK: ${words} words, ${links.length} sources`);
