import { readFileSync, readdirSync } from 'node:fs';
import { globSync } from 'node:fs';
import { createTokenLedger } from '/Users/anovosel/Documents/starling/bridge/token-usage.mjs';
const labels = readFileSync('/Users/anovosel/Documents/starling/work/tokens/labels/hand-labels.jsonl', 'utf8').trim().split('\n').map(JSON.parse);
const home = process.env.HOME;
const claudeFiles = globSync(`${home}/.claude/projects/-Users-anovosel-Documents-starling*/*.jsonl`);
const codexFiles = globSync(`${home}/.codex/sessions/2026/12/*/*.jsonl`);
const ledger = createTokenLedger();
const out = [];
for (const l of labels) {
  const [h, file, key] = l.turnId.split(':');
  const path = h === 'claude' ? claudeFiles.find(f => f.split('/').pop().startsWith(file)) : codexFiles.find(f => f.endsWith(file + '.jsonl'));
  const row = { name: 'x' + l.i, tool: h, transcript_path: path };
  ledger.refresh([row]);
  const turns = ledger.turnsFor(row);
  let hit;
  if (h === 'claude') hit = turns.find(t => t.turnId.endsWith(':' + key));
  else { const ts = Date.parse(l.ts); hit = turns.map(t => [Math.abs(Date.parse(t.ts) - ts), t]).sort((a, b) => a[0] - b[0])[0]; hit = hit && hit[0] < 3000 ? hit[1] : null; }
  out.push({ i: l.i, harness: h, hand: l.label, rule: hit?.category ?? null, clause: hit?.rule ?? null, ruleTurn: hit?.turnId ?? null, tools: hit?.tools, summary: l.summary.slice(0, 110) });
}
console.log(JSON.stringify(out));
