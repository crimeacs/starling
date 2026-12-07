// R14 item 6. The lead's reading of the founder's board (2026-12-06 22:15Z): "@falcon (Antigravity worker)
// launch_failed". @falcon's launch had not failed: it was an Antigravity peer, and hcom marks every name no
// process of its own is bound to "launch_failed, exited before binding" about 30 s after the name is created.
// A launch that did fail has a `life` event `launch_failed` with a reason. The two are told apart here.
// Shapes after journal events #35844, #35850 (the peer) and #9895, #29734 (failed launches); names changed.
// Run: node --test adapter/launch-state.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { projectHcomState } from './project-hcom.mjs';

const T0 = 1796000000; // seconds
const at = offset => new Date((T0 + offset) * 1000).toISOString();
const row = (name, tool, extra = {}) => ({ name, base_name: name, tool, created_at: T0, status: 'inactive', status_context: 'launch_failed',
  status_detail: 'exited before binding (observed after 34s)', status_age_seconds: 300, ...extra });
const life = (id, instance, offset, data) => ({ id, type: 'life', instance, ts: at(offset), data });
const status = (id, instance, offset, data) => ({ id, type: 'status', instance, ts: at(offset), data });
const project = (roster, events) => projectHcomState({ roster, events, room: 'bain', observedAt: at(400) }).agents;
const face = agent => [agent.state, agent.rawState, agent.stateDetail];

test('R14 item 6: a name no hcom process is bound to reads "not connected yet", never launch_failed', () => {
  // The Antigravity peer's inbox: created by hand, marked 34 s later by a status event, no life launch_failed.
  const [falcon] = project([row('falcon', 'adhoc')], [
    life(35844, 'falcon', 0, { action: 'created', is_hcom_launched: false, status: 'listening' }),
    status(35850, 'falcon', 34, { status: 'inactive', context: 'launch_failed', detail: 'exited before binding (observed after 34s)' }),
  ]);
  assert.deepEqual(face(falcon), ['inactive', 'inactive', 'Not connected yet: no process has joined hcom under this name · status age 300s']);
  assert.doesNotMatch(JSON.stringify(falcon), /launch_failed|exited before binding|Launch failed/i);
  // The same with no event of it left in the window.
  assert.deepEqual(face(project([row('falcon', 'adhoc')], [])[0]).slice(0, 2), ['inactive', 'inactive']);
});

test('R14 item 6: a launch that failed says so, with hcom\'s reason and what the process printed', () => {
  const events = [
    life(29730, 'lead', 0, { action: 'batch_launched', batch_id: '6ff78bc7', instances: ['smoke', 'lozu'] }),
    life(29734, 'smoke', 5, { action: 'launch_failed', batch_id: '6ff78bc7', by: 'user', context: 'launch_failed',
      detail: 'exited 5s after spawn before ready (exit code 137)', reason: 'exited_before_ready', status: 'inactive' }),
    life(29735, 'lozu', 1, { action: 'launch_failed', batch_id: '6ff78bc7', by: 'user', context: 'launch_failed',
      detail: 'exited 0s after spawn before binding (exit code 2)\nPTY output:\nerror: unexpected argument \'--fast\' found\n\nUsage: codex [OPTIONS]', reason: 'exited_before_bind', status: 'inactive' }),
  ];
  const [smoke, lozu] = project([row('smoke', 'claude', { status_detail: 'exited 5s after spawn before ready (exit code 137)' }), row('lozu', 'codex')], events);
  assert.deepEqual(face(smoke), ['inactive', 'launch_failed', 'Launch failed: exited 5s after spawn before ready (exit code 137) · status age 300s']);
  assert.deepEqual(face(lozu), ['inactive', 'launch_failed',
    'Launch failed: exited 0s after spawn before binding (exit code 2); it printed: error: unexpected argument \'--fast\' found Usage: codex [OPTIONS] · status age 300s']);
  // A long terminal dump is cut; the reason comes first.
  const long = project([row('lozu', 'codex')], [life(1, 'lozu', 1, { action: 'launch_failed', reason: 'exited_before_bind', detail: `exited 0s after spawn\nPTY output:\n${'x'.repeat(900)}` })])[0];
  assert.ok(long.stateDetail.length < 300 && long.stateDetail.startsWith('Launch failed: exited 0s after spawn; it printed: xxx'));
  // No detail on the event: hcom's reason word, in words.
  assert.match(project([row('lozu', 'codex', { status_detail: '' })], [life(1, 'lozu', 1, { action: 'launch_failed', reason: 'exited_before_bind' })])[0].stateDetail, /^Launch failed: exited before bind · /);
});

test('R14 item 6: which event counts: the newest life event of the row\'s own generation', () => {
  // The event has left the journal window: a row hcom launched is still a failed launch, and the row says why.
  assert.deepEqual(face(project([row('smoke', 'claude', { status_detail: 'exited 5s after spawn before ready (exit code 137)' })], [])[0]),
    ['inactive', 'launch_failed', 'Launch failed: exited 5s after spawn before ready (exit code 137) · status age 300s']);
  // An adhoc name that failed to launch once, long ago (an older generation of the name): not this row's failure.
  const old = life(100, 'falcon', -500, { action: 'launch_failed', reason: 'exited_before_ready', detail: 'exited 1s after spawn before ready (exit code 1)' });
  assert.deepEqual(face(project([row('falcon', 'adhoc')], [old])[0]).slice(0, 2), ['inactive', 'inactive']);
  // A failed launch and then the name created anew by hand: the newest life event is the creation.
  const again = [life(100, 'falcon', 1, { action: 'launch_failed', reason: 'exited_before_ready', detail: 'exited 1s' }), life(101, 'falcon', 60, { action: 'created', is_hcom_launched: false })];
  assert.deepEqual(face(project([row('falcon', 'adhoc')], again)[0]).slice(0, 2), ['inactive', 'inactive']);
  // A failed launch that was then stopped is a bird that left: it is not marked (and so is neither drawn nor reported).
  const stopped = project([row('smoke', 'claude')], [
    life(1, 'smoke', 5, { action: 'launch_failed', reason: 'exited_before_ready', detail: 'exited 5s after spawn before ready (exit code 137)' }),
    life(2, 'smoke', 90, { action: 'stopped', by: 'lead', snapshot: { created_at: T0 } }),
  ])[0];
  assert.deepEqual([stopped.state, stopped.rawState], ['disconnected', 'inactive']);
  // A row with another context is not touched: its raw words stay.
  const blocked = project([row('polo', 'antigravity', { status: 'blocked', status_context: 'launch_blocked', status_detail: '' })],
    [life(1, 'polo', 1, { action: 'launch_blocked', status: 'blocked', detail: 'needs OAuth\n login' })])[0];
  assert.deepEqual(face(blocked), ['blocked', 'blocked', 'launch_blocked · needs OAuth login · status age 300s']);
  const working = project([row('wren', 'claude', { status: 'active', status_context: 'tool:Bash', status_detail: 'npm test' })], [])[0];
  assert.deepEqual(face(working), ['active', 'active', 'tool:Bash · npm test · status age 300s']);
});
