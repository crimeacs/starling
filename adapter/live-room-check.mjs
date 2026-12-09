import assert from 'node:assert/strict';
import { HCOM_BIN, HCOM_ENV_SH, hcomEnvSync, WINDOWS } from '../bridge/hcom-fast.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { normalizeModel } from '../ui/swarm-ui.mjs';
import { JournalAccumulator, projectHcomState } from './project-hcom.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(here, '..');
const hcomEntry = WINDOWS ? HCOM_BIN : HCOM_ENV_SH;
const journalPath = resolve(rootDir, 'runtime/journal-stream.jsonl');

// This check reads THIS machine's live starling room (birds zeno, nida, vega) through hcom.
// Where that room is not running (a fresh clone, another machine) it skips with the reason as
// its result line, which ./starling verify prints (lead #10252); it never passes silently.
const LIVE_BIRDS = ['zeno', 'nida', 'vega'];
async function skip(reason) {
  await new Promise(done => process.stdout.write(`LIVE_ROOM_CHECK_SKIPPED: ${reason}\n`, done));
  process.exit(0);
}
if (!existsSync(hcomEntry)) {
  await skip(WINDOWS
    ? 'runtime/bin/hcom.exe is missing (install.ps1 writes it)'
    : 'runtime/hcom-env.sh is missing (./install.sh writes it)');
}
if (!existsSync(journalPath)) await skip('runtime/journal-stream.jsonl is missing (no live bridge has run in this checkout)');

// 1. Capture live unbound `hcom list --json` snapshot without touching any agent inbox.
let rawRosterJson = '';
try {
  rawRosterJson = hcomEnvSync(['hcom', 'list', '--json'], { cwd: rootDir, encoding: 'utf8', timeout: 20000 });
} catch (err) {
  await skip(`hcom list failed (${String(err.stderr || err.message || err).trim().split('\n')[0].slice(0, 120)})`);
}
const roster = JSON.parse(rawRosterJson);
const absent = LIVE_BIRDS.filter(name => !(Array.isArray(roster) && roster.some(row => row?.name === name)));
if (absent.length) await skip(`the live starling room is not here (no ${absent.join(', ')} in hcom list)`);
assert.ok(Array.isArray(roster) && roster.length >= 3, 'Expected at least 3 live hcom roster rows (zeno, nida, vega)');

// 2. Load actual live runtime/journal-stream.jsonl through JournalAccumulator.
const journalLines = readFileSync(journalPath, 'utf8').split('\n');
const acc = new JournalAccumulator();
for (const line of journalLines) {
  acc.ingestLine(line);
}
assert.equal(acc.rejected, 0, 'Live journal-stream.jsonl must have zero malformed lines');
assert.ok(acc.events.length > 0, 'Live journal-stream.jsonl must contain events');
assert.equal(acc.cursor, acc.events.at(-1).id, 'Cursor must track highest ingested event id');

// 3. Project and normalize through ui/swarm-ui.mjs.
const observedAt = new Date().toISOString();
const projected = projectHcomState({
  room: 'starling',
  title: 'Starling Live Room',
  roster,
  events: acc.events,
  observedAt,
});
const normalized = normalizeModel(projected);

assert.equal(normalized.demo, false, 'Live projection must never set demo:true');
assert.equal(projected.diagnostics.orphanChildren.length, 0, 'No orphan child rows expected in live room');

const byName = new Map(normalized.agents.map(a => [a.name, a]));
const zeno = byName.get('zeno');
const nida = byName.get('nida');
const vega = byName.get('vega');

assert.ok(zeno && nida && vega, 'All three live outer participants (zeno, nida, vega) must project');
assert.equal(byName.has('sake'), false, 'Killed historical launch_blocked row sake must not appear on live board');
assert.equal(byName.has('polo'), false, 'Removed third-party hcom-agy wrapper polo must not appear on live board (ToS rail)');

// zeno (Claude Code, session-bound, registered child rows grouped under parent if currently active)
assert.equal(zeno.id, 'starling/zeno');
assert.equal(zeno.provider, 'Claude Code');
assert.equal(typeof zeno.incarnation, 'number');
assert.ok(typeof zeno.sessionId === 'string' && zeno.sessionId.length > 0, 'zeno must retain Claude sessionId');
assert.ok(['active', 'listening'].includes(zeno.state), `Unexpected zeno state: ${zeno.state}`);
const expectedZenoKids = roster.filter(r => r.parent_name === 'zeno');
if (expectedZenoKids.length > 0) {
  assert.deepEqual(
    zeno.children.map(c => c.name),
    expectedZenoKids.map(c => c.name),
    'Active Claude subagent rows must attach under zeno and not become outer agents',
  );
  for (const kid of expectedZenoKids) {
    assert.equal(byName.has(kid.name), false, `Child ${kid.name} must not leak onto outer board`);
  }
} else {
  assert.equal(zeno.children, null, 'Without active parent_name rows, children must be null (unknown), never []');
}

// nida (Codex, session-bound, native Codex child stays unknown -> null)
assert.equal(nida.id, 'starling/nida');
assert.equal(nida.provider, 'Codex');
assert.equal(typeof nida.incarnation, 'number');
assert.ok(typeof nida.sessionId === 'string' && nida.sessionId.length > 0, 'nida must retain Codex sessionId');
assert.ok(['active', 'listening'].includes(nida.state), `Unexpected nida state: ${nida.state}`);
assert.equal(nida.children, null, 'Codex native spawn_agent child has no hcom row -> children must stay null');

// vega (authenticated Antigravity Desktop joined via `hcom start --as vega` -> raw hcom tool:"adhoc";
// enriched at UI runtime via official ConversationService in bridge/live-starling-server.mjs)
assert.equal(vega.id, 'starling/vega');
assert.equal(vega.provider, 'AD-HOC');
assert.equal(typeof vega.incarnation, 'number');
assert.equal(vega.sessionId, null, 'adhoc vega has empty session_id -> sessionId:null');
assert.ok(
  ['launching', 'inactive', 'listening', 'active'].includes(vega.state),
  `adhoc vega state must stay truthful (${vega.state}), never done`,
);
assert.equal(vega.children, null, 'Antigravity native research subagent has no hcom row -> children:null');

// 4. Verify live thread routing vs acknowledgement/reply evidence for #135 and #155.
const helpReq = vega.thread.find(m => m.body.includes('OPEN HELP REQUEST: Need an available collaborator'));
assert.ok(helpReq, 'Broadcast help request #135 must appear in vega thread');
assert.match(helpReq.evidence, /acknowledged by .*vega/, 'Event #135 must record vega acknowledgement (#155)');

const vegaClaim = vega.thread.find(m => m.body.includes('Claiming the open help request'));
assert.ok(vegaClaim, 'vega claim #155 must appear in vega thread');
assert.match(vegaClaim.evidence, /replied by zeno|routed to zeno/, 'Event #155 must carry truthful reply/routing evidence');

console.log(
  'LIVE_ROOM_CHECK_OK',
  JSON.stringify({
    eventsIngested: acc.events.length,
    cursor: acc.cursor,
    outerAgents: normalized.agents.map(a => ({
      id: a.id,
      provider: a.provider,
      state: a.state,
      sessionBound: a.sessionId !== null,
      children: a.children,
      threadLen: a.thread.length,
    })),
  }),
);
