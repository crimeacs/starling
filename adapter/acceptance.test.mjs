import assert from 'node:assert/strict';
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
