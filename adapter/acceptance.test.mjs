import assert from 'node:assert/strict';
import fs, { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { normalizeModel } from '../ui/swarm-ui.mjs';

// Pre-collaboration observable acceptance test for adapter/project-hcom.mjs.
// Verifies that raw `hcom list --json` and `hcom events` JSONL lines project cleanly
// into `ui/swarm-ui.mjs`'s `normalizeModel` without fabricating completion or child counts.

const mod = await import('./project-hcom.mjs');
assert.equal(typeof mod.projectHcomState, 'function', 'projectHcomState export required');
assert.equal(typeof mod.JournalAccumulator, 'function', 'JournalAccumulator export required');

// 1. Roster + child grouping + unknown children semantics
const roster = [
  {
    name: 'nova',
    base_name: 'nova',
    tool: 'claude',
    created_at: 1764800001.25,
    session_id: 'claude-sess-1',
    status: 'active',
    status_context: 'tool:Read',
    status_detail: 'ui/swarm-ui.mjs',
  },
  {
    name: 'nova-sub-1',
    base_name: 'nova-sub-1',
    tool: 'claude',
    parent_name: 'nova',
    created_at: 1764800005.0,
    session_id: 'claude-sess-1',
    status: 'listening',
  },
  {
    name: 'atlas',
    base_name: 'atlas',
    tool: 'codex',
    created_at: 1764800002.5,
    session_id: 'codex-sess-1',
    status: 'listening',
    status_context: 'idle',
  },
  {
    name: 'vega',
    base_name: 'vega',
    tool: 'antigravity',
    created_at: 1764800003.75,
    session_id: 'agy-conv-1',
    status: 'blocked',
    status_context: 'approval',
    status_detail: 'command approval',
  },
];

// 2. Journal accumulator with db_reset handling, deduplication, and delivery vs reply distinction
const acc = new mod.JournalAccumulator();
acc.ingestLine(JSON.stringify({ id: 10, type: 'message', timestamp: '2026-12-03T23:00:00Z', instance: 'nova', data: { from: 'nova', text: 'Old pre-reset message', delivered_to: ['atlas'], intent: 'request', thread: 'old' } }));
assert.equal(acc.cursor, 10);

// db_reset invalidates old cursor and clears pre-reset events
acc.ingestLine(JSON.stringify({ db_reset: true }));
assert.equal(acc.cursor, 0);
assert.equal(acc.events.length, 0);

// Post-reset open help request, claim reply, and duplicate reconnect line
const reqEvent = {
  id: 1,
  type: 'message',
  timestamp: '2026-12-03T23:01:00Z',
  instance: 'nova',
  data: {
    from: 'nova',
    text: 'HELP: Need verification of children:null vs [] for Codex/agy rows',
    delivered_to: ['atlas', 'vega'],
    intent: 'request',
    thread: 'adapter-spec',
  },
};
const replyEvent = {
  id: 2,
  type: 'message',
  timestamp: '2026-12-03T23:01:12Z',
  instance: 'atlas',
  data: {
    from: 'atlas',
    text: '@nova Claiming check: Codex/agy keep children:null unless child rows exist; never infer done from silence.',
    delivered_to: ['nova'],
    intent: 'inform',
    thread: 'adapter-spec',
    reply_to: 1,
  },
};

acc.ingestLine(JSON.stringify(reqEvent));
acc.ingestLine(JSON.stringify(reqEvent)); // duplicate after reconnect must be ignored
acc.ingestLine(JSON.stringify(replyEvent));
assert.equal(acc.cursor, 2);
assert.equal(acc.events.length, 2);

const projected = mod.projectHcomState({
  room: 'starling-room',
  title: 'Starling Milestone Swarm',
  roster,
  events: acc.events,
  observedAt: '2026-12-03T23:01:15Z',
});

// Must validate cleanly through ui/swarm-ui.mjs normalizeModel
const normalized = normalizeModel(projected);
assert.equal(normalized.demo, false);
assert.equal(normalized.agents.length, 3, 'Child rows must attach under parent, not become outer agents');

const byName = new Map(normalized.agents.map(a => [a.name, a]));
const nova = byName.get('nova');
const atlas = byName.get('atlas');
const vega = byName.get('vega');

assert.ok(nova && atlas && vega, 'All three outer harnesses must be present');
assert.equal(nova.id, 'starling-room/nova');
assert.equal(nova.incarnation, 1764800001.25);
assert.equal(nova.sessionId, 'claude-sess-1');
assert.equal(nova.state, 'active');
assert.ok(Array.isArray(nova.children) && nova.children.length === 1, 'Claude root with child row exposes 1 reported child');
assert.equal(nova.children[0].name, 'nova-sub-1');

assert.equal(atlas.children, null, 'Codex without hcom child rows must preserve children:null (unknown), not []');
assert.equal(vega.children, null, 'Antigravity without hcom child rows must preserve children:null (unknown), not []');
assert.equal(atlas.state, 'listening', 'Idle/listening must remain listening, never done');
assert.equal(vega.state, 'blocked');

// Thread evidence must distinguish routed delivery from peer reply/acknowledgement
const novaReqInThread = nova.thread.find(m => m.body.includes('HELP: Need verification'));
assert.ok(novaReqInThread, 'Request appears in participant thread');
assert.match(novaReqInThread.evidence, /acknowledged|replied/i, 'Event 1 has a reply_to=1 from atlas, so evidence reflects reply/acknowledgement');

const atlasReplyInThread = nova.thread.find(m => m.body.includes('Claiming check'));
assert.ok(atlasReplyInThread, 'Reply appears in recipient thread');
assert.match(atlasReplyInThread.evidence, /routed/i, 'Event 2 has no reply yet, so its evidence is routed only (not acknowledged)');

console.log('ACCEPTANCE_OK: all adapter projection checks passed');

// 3. JournalAccumulator O(N) eviction equivalence & 130k-line throughput
assert.equal(typeof mod.loadJournalTail, 'function', 'loadJournalTail export required');
{
  class ReferenceAccumulator {
    constructor(maxEvents) {
      this.maxEvents = maxEvents;
      this.reset();
      this.resets = 0;
    }
    reset() {
      this.cursor = 0;
      this.events = [];
      this.seen = new Set();
      this.recentlyEvicted = new Set();
      this.evicted = 0;
    }
    ingest(rec) {
      if (rec.db_reset === true) { this.reset(); this.resets++; return 'reset'; }
      if (this.seen.has(rec.id) || this.recentlyEvicted.has(rec.id)) return 'duplicate';
      this.seen.add(rec.id);
      this.events.push(rec);
      if (rec.id > this.cursor) this.cursor = rec.id;
      if (this.events.length > this.maxEvents) {
        const idx = this.events.findIndex(e => e.type === 'status');
        const [evicted] = this.events.splice(Math.max(0, idx), 1);
        this.seen.delete(evicted.id);
        this.recentlyEvicted.add(evicted.id);
        if (this.recentlyEvicted.size > this.maxEvents) {
          this.recentlyEvicted.delete(this.recentlyEvicted.values().next().value);
        }
        this.evicted++;
      }
      return 'event';
    }
  }

  const fast = new mod.JournalAccumulator({ maxEvents: 17 });
  const ref = new ReferenceAccumulator(17);
  const ops = [
    { id: 1, type: 'message' },
    { id: 2, type: 'status' },
    { id: 500, type: 'status' }, // out-of-order status ID
    { id: 3, type: 'life' },
    { id: 2, type: 'status' }, // active duplicate
    ...Array.from({ length: 40 }, (_, i) => ({ id: 10 + i, type: i % 3 === 0 ? 'message' : 'status' })),
    { id: 10, type: 'message' }, // evicted/active duplicate check
    { id: 2, type: 'status' },
    { id: 1000, type: 'status' },
    { db_reset: true },
    { id: 1, type: 'message' },
    { id: 2, type: 'status' },
    ...Array.from({ length: 60 }, (_, i) => ({ id: 5 + i, type: i % 10 === 0 ? 'message' : 'status' })),
  ];
  for (const rec of ops) {
    assert.equal(fast.ingest(rec), ref.ingest(rec));
  }
  assert.deepEqual(fast.events.map(e => e.id), ref.events.map(e => e.id));
  assert.equal(fast.cursor, ref.cursor);
  assert.equal(fast.evicted, ref.evicted);
  assert.equal(fast.resets, ref.resets);

  // 130k mixed JSONL lines (mimics live journal-stream.jsonl scale)
  const lines = new Array(130_000);
  for (let i = 0; i < 130_000; i++) {
    const type = i % 20 === 0 ? 'message' : 'status';
    lines[i] = `{"id":${i + 1},"type":"${type}","instance":"nova","data":{"text":"x"}}`;
  }
  const perfAcc = new mod.JournalAccumulator({ maxEvents: 2000 });
  const c0 = process.cpuUsage();
  const t0 = performance.now();
  for (let i = 0; i < lines.length; i++) perfAcc.ingestLine(lines[i]);
  const ingestMs = performance.now() - t0;
  const cpuDiff = process.cpuUsage(c0);
  const cpuMs = (cpuDiff.user + cpuDiff.system) / 1000;
  assert.equal(perfAcc.cursor, 130_000);
  assert.equal(perfAcc.events.length, 2000);
  assert.equal(perfAcc.evicted, 128_000);
  assert.ok(perfAcc.events.every(e => e.type === 'message'), 'non-status events must be preserved over status rows');
  assert.equal(perfAcc.events[0].id, 90_001);
  assert.equal(perfAcc.events[1999].id, 129_981);
  assert.ok(cpuMs < 1000 && ingestMs < 10_000, `130k ingestLine took wall=${ingestMs.toFixed(1)}ms cpu=${cpuMs.toFixed(1)}ms (expected O(N) << 40.7s)`);
  console.log(`PERF_OK: 130k ingestLine wall=${ingestMs.toFixed(1)}ms cpu=${cpuMs.toFixed(1)}ms`);
}

// 4. loadJournalTail bounded backward scan, db_reset, UTF-8 chunk boundary, torn lines
{
  const dir = mkdtempSync(join(tmpdir(), 'starling-journal-tail-'));
  try {
    // Missing file returns empty accumulator
    const missing = mod.loadJournalTail(join(dir, 'does-not-exist.jsonl'), { maxEvents: 50 });
    assert.equal(missing.cursor, 0);
    assert.deepEqual(missing.events, []);

    // Multi-byte UTF-8 across chunk boundary + CRLF + no trailing newline
    const utf8Path = join(dir, 'utf8.jsonl');
    const utf8Lines = [
      JSON.stringify({ id: 1, type: 'message', data: { text: 'alpha-' + '🚀'.repeat(12) } }),
      JSON.stringify({ id: 2, type: 'status', data: { text: 'beta-' + 'é'.repeat(20) } }),
      JSON.stringify({ id: 3, type: 'message', data: { text: 'gamma-' + '🧪'.repeat(12) } }),
    ];
    writeFileSync(utf8Path, utf8Lines.join('\r\n'));
    const utf8Acc = mod.loadJournalTail(utf8Path, { maxEvents: 10, chunkBytes: 40 });
    assert.equal(utf8Acc.cursor, 3);
    assert.deepEqual(utf8Acc.events.map(e => e.data.text), [
      'alpha-' + '🚀'.repeat(12),
      'beta-' + 'é'.repeat(20),
      'gamma-' + '🧪'.repeat(12),
    ]);

    // Trailing db_reset clears prior events
    const resetEndPath = join(dir, 'reset-end.jsonl');
    writeFileSync(resetEndPath, '{"id":99,"type":"message"}\n{"db_reset":true}\n');
    const resetEndAcc = mod.loadJournalTail(resetEndPath, { maxEvents: 100 });
    assert.equal(resetEndAcc.resets, 1);
    assert.equal(resetEndAcc.cursor, 0);
    assert.deepEqual(resetEndAcc.events, []);

    // Synthetic ~15 MB fixture with mid-file db_reset, status burst, non-status rows, torn tail line
    const bigPath = join(dir, 'big.jsonl');
    const pad = 'p'.repeat(240);
    const chunks = [];
    for (let i = 1; i <= 30_000; i++) {
      chunks.push(`{"id":${i},"type":"status","pad":"${pad}"}\n`);
    }
    chunks.push('{"db_reset":true}\n');
    for (let i = 1; i <= 20_000; i++) {
      const type = i % 25 === 0 ? 'message' : 'status';
      chunks.push(`{"id":${i},"type":"${type}","pad":"${pad}"}\n`);
    }
    chunks.push('{"id":20001,"type":"message","trun'); // torn last line
    const bigBuf = Buffer.from(chunks.join(''), 'utf-8');
    writeFileSync(bigPath, bigBuf);

    const origReadSync = fs.readSync;
    let bytesReadBig = 0;
    fs.readSync = (fd, buf, off, len, pos) => {
      const n = origReadSync(fd, buf, off, len, pos);
      bytesReadBig += n;
      return n;
    };
    syncBuiltinESMExports();
    let bigAcc;
    try {
      const t0 = performance.now();
      bigAcc = mod.loadJournalTail(bigPath, { maxEvents: 2000 });
      const loadMs = performance.now() - t0;
      assert.equal(bigAcc.resets, 1, 'mid-file db_reset within tail window must reset accumulator');
      assert.equal(bigAcc.cursor, 20_000, 'cursor must match last valid line after db_reset');
      assert.equal(bigAcc.events.length, 2000);
      assert.equal(bigAcc.events.filter(e => e.type === 'message').length, 800, 'all 800 post-reset messages must be preserved');
      assert.ok(bytesReadBig <= 8 * 1024 * 1024, `expected <= 8 MiB read, got ${bytesReadBig}`);
      assert.ok(bytesReadBig < bigBuf.length, `expected bounded read < ${bigBuf.length}, got ${bytesReadBig}`);
      assert.ok(loadMs < 5000, `bounded tail load took ${loadMs.toFixed(1)}ms`);
      console.log(`TAIL_OK: ${(bigBuf.length / 1e6).toFixed(1)}MB file, read ${(bytesReadBig / 1e6).toFixed(2)}MB in ${loadMs.toFixed(1)}ms`);

      // 12 MB status-only file with no db_reset must cap reads at maxBytes (8 MiB)
      const capPath = join(dir, 'cap.jsonl');
      const capChunks = [];
      for (let i = 1; i <= 44_000; i++) {
        capChunks.push(`{"id":${i},"type":"status","pad":"${pad}"}\n`);
      }
      const capBuf = Buffer.from(capChunks.join(''), 'utf-8');
      writeFileSync(capPath, capBuf);
      bytesReadBig = 0;
      const capAcc = mod.loadJournalTail(capPath, { maxEvents: 2000 });
      assert.equal(capAcc.cursor, 44_000);
      assert.equal(capAcc.events.length, 2000);
      assert.ok(bytesReadBig <= 8 * 1024 * 1024, `status-only tail exceeded 8 MiB cap: ${bytesReadBig}`);
    } finally {
      fs.readSync = origReadSync;
      syncBuiltinESMExports();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
