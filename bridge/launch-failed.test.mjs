// R14 item 6: a bird whose launch failed is told to the lead once; a name with no process is nobody's failure.
// The adapter's side (which row is which) is adapter/launch-state.test.mjs.
// Run: node --test bridge/launch-failed.test.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { filterStageAgentsForEpoch } from './goal-epoch.mjs';
import { createOrchestration } from './orchestration.mjs';
import { failedLaunches, launchFailedNotice } from './work-watch.mjs';

const SWARM = 'bain';
const STARTED = '2026-12-06T00:00:00Z';
const id = handle => `${SWARM}/${handle}`;
function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'starling-r14-launch-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const bird = (handle, state, extra = {}) => ({ id: id(handle), sessionId: `${handle}-session`, incarnation: 1796000000, state, rawState: state, provider: 'Claude Code', stateDetail: '', ...extra });
// As the adapter leaves them: a launch that failed, and an Antigravity peer's inbox no process is bound to.
const smoke = (extra = {}) => bird('smoke', 'inactive', { sessionId: null, rawState: 'launch_failed', provider: 'Codex',
  stateDetail: 'Launch failed: exited 5s after spawn before ready (exit code 137) · status age 300s', ...extra });
const falcon = () => bird('falcon', 'inactive', { sessionId: null, provider: 'AD-HOC', stateDetail: 'Not connected yet: no process has joined hcom under this name · status age 300s' });
const bird2 = handle => bird(handle, 'active', { provider: 'Codex' });
const CARD = { id: 'post-1', lane: 'todo', ownerId: id('smoke'), title: 'Dissect the slide template', thread: 'pptx-dissect' };
const row = (handle, tool, status, transcript_path = null) => ({ tag: SWARM, base_name: handle, name: `${SWARM}-${handle}`, tool, session_id: `${handle}-session`, status, transcript_path });
// A Codex turn that ended on the usage limit, as in bridge/takeover-board.test.mjs.
const codexLine = (timestamp, payload) => JSON.stringify({ timestamp, type: 'event_msg', payload });
const retryStamp = date => date.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
  .replace(/^(\w{3} \d+),/, (_, day) => `${day}th,`).replace(/, (\d+:)/, ' $1');
const limitedTurn = () => { const at = new Date(Date.now() - 120_000).toISOString(); return [
  codexLine(at, { type: 'task_started', turn_id: 't' }),
  codexLine(at, { type: 'task_complete', turn_id: 't', last_agent_message: null, error: { codex_error_info: 'usage_limit_exceeded',
    message: `You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at ${retryStamp(new Date(Date.now() + 4 * 86400_000))}.` } }),
].join('\n') + '\n'; };

function swarm(t, { lead = 'lead', runtimeDir = scratch(t), leadSender = false } = {}) {
  const told = [];
  const make = () => createOrchestration({
    runtimeDir, getNativeStatus: () => null, refresh: () => {},
    getRegistry: () => ({ swarms: lead ? { [SWARM]: { lead: { handle: lead } } } : {} }),
    dispatch: async message => ({ event_id: 1, delivered_to: [message.target] }),
    notify: async message => { told.push(message); return { event_id: 2, delivered_to: [message.target] }; },
    // R10: a bridge hands over the lead's own sender (its inbox, and its conversation where that is switched on).
    ...(leadSender ? { nudgeLead: async message => { told.push({ ...message, toLead: true }); return { event_id: 3, delivered_to: [message.target] }; } } : {}),
  });
  let orch = make();
  return {
    runtimeDir, told,
    restart() { orch = make(); },
    async frame(agents, extra = {}) {
      const { board = [{ ...CARD }], roster = [], afterFrame = null, ...rest } = extra;
      const entry = { id: SWARM, goal: { startedAt: STARTED }, model: { agents: [] }, stage: { stalls: [], agents, board }, ...rest };
      orch.project([entry], [{ id: SWARM, events: [], roster: [row('kestrel', 'claude', 'listening'), ...roster] }], () => true);
      afterFrame?.(entry);
      await delay(40);
      return entry;
    },
    launches: () => told.filter(message => message.thread === `${SWARM}-launch`),
  };
}
const flock = (...more) => [bird('lead', 'active'), bird('kestrel', 'listening'), ...more];

test('R14 item 6: the lead is told once that a bird did not start, with hcom\'s reason and the cards it holds', async t => {
  const w = swarm(t);
  await w.frame(flock(smoke(), falcon()));
  assert.equal(w.launches().length, 1, 'one notice: for the failed launch, none for the name with no process');
  const [notice] = w.launches();
  assert.deepEqual([notice.target, notice.sender, notice.intent], ['lead', 'starling-work', 'inform']);
  assert.equal(notice.body, [
    '@smoke (Codex) did not start: its launch failed.',
    'hcom says: exited 5s after spawn before ready (exit code 137)',
    'It never ran: it has read nothing that was sent to it and it will not answer.',
    'It holds: "Dissect the slide template" [todo]. Give that card to a bird that is running.',
    'Start another bird with: ./starling spawn <claude|codex|antigravity> --swarm bain',
  ].join('\n'));
  // Later frames, and a bridge that was restarted: not again.
  await w.frame(flock(smoke(), falcon()));
  w.restart();
  await w.frame(flock(smoke({ stateDetail: 'Launch failed: exited 5s after spawn before ready (exit code 137) · status age 900s' }), falcon()));
  assert.equal(w.launches().length, 1);
  // The name is launched again and fails again: that is another launch.
  await w.frame(flock(smoke({ incarnation: 1796000900 })));
  assert.equal(w.launches().length, 2);
});

test('R10: that a bird did not start is told through the lead\'s own sender, like Starling\'s other notices to the lead', async t => {
  const w = swarm(t, { leadSender: true });
  await w.frame(flock(smoke(), falcon()));
  assert.deepEqual(w.launches().map(message => [message.target, message.toLead]), [['lead', true]]);
});

test('R14 item 6: a failed launch whose harness is out of capacity still says that it never started, and why', async t => {
  // The bird's harness is out of capacity as well: the page moves its Doing card to To do with no owner (item 3).
  // The lead still reads which card the bird holds. (Here the bird's own transcript says it is out; in life the
  // record of its harness does, for a bird that never ran.)
  const w = swarm(t);
  const transcript = join(w.runtimeDir, 'smoke.jsonl');
  writeFileSync(transcript, limitedTurn());
  const entry = await w.frame(flock(smoke({ sessionId: 'smoke-session' })), { board: [{ ...CARD, lane: 'doing' }], roster: [row('smoke', 'codex', 'inactive', transcript)] });
  const shown = entry.stage.board.find(card => card.id === CARD.id);
  assert.deepEqual([shown.lane, shown.ownerId], ['todo', null], 'the page shows the card waiting');
  // The bird is not rewritten to "blocked, Out of Codex capacity" (found by the restart simulation with an invented launch).
  const bird = entry.stage.agents.find(agent => agent.id === id('smoke'));
  assert.deepEqual([bird.state, bird.rawState, bird.capacity.state], ['inactive', 'launch_failed', 'exhausted']);
  assert.match(bird.stateDetail, /^Launch failed: exited 5s after spawn before ready \(exit code 137\)/);
  assert.match(w.launches()[0].body, /\nhcom says: exited 5s after spawn before ready \(exit code 137\)\n/);
  // A bird that did start and is out of capacity reads as before.
  const volu = join(w.runtimeDir, 'volu.jsonl');
  writeFileSync(volu, limitedTurn());
  const next = await w.frame(flock(bird2('volu')), { roster: [row('volu', 'codex', 'active', volu)] });
  const out = next.stage.agents.find(agent => agent.id === id('volu'));
  assert.deepEqual([out.state, out.stateDetail], ['blocked', 'Out of Codex capacity']);
  assert.match(w.launches()[0].body, /\nIt holds: "Dissect the slide template" \[doing\]\. Give that card to a bird that is running\.\n/);
});

test('R14 item 6: who is not told, and about whom', async t => {
  // No lead: nobody to tell, and the frame goes on.
  const alone = swarm(t, { lead: null });
  await alone.frame([bird('kestrel', 'listening'), smoke()]);
  assert.equal(alone.told.length, 0);
  // The lead's own row: a lead is not told about itself.
  const own = swarm(t, { lead: 'smoke' });
  await own.frame([smoke(), bird('kestrel', 'listening')]);
  assert.equal(own.launches().length, 0);
  // A swarm that has ended tells nobody.
  const ended = swarm(t);
  await ended.frame(flock(smoke()), { ended: true });
  assert.equal(ended.launches().length, 0);
  // A swarm that ends between the frame and the notice (the operator's Stop lands): nobody is told either.
  const stopped = swarm(t);
  await stopped.frame(flock(smoke()), { afterFrame: entry => { entry.ended = { endedAt: new Date().toISOString(), source: 'operator' }; } });
  assert.equal(stopped.launches().length, 0);
  // A bird that is only inactive, in error, or not connected yet is not a failed launch.
  const quiet = swarm(t);
  await quiet.frame(flock(falcon(), bird('milo', 'inactive'), bird('zane', 'error', { stateDetail: 'Launch failed: looks like one, is not marked as one' })));
  assert.equal(quiet.launches().length, 0);
});

test('R14 item 6: the list and the words, by themselves', () => {
  const entry = { id: SWARM, stage: { agents: flock(smoke(), falcon(), smoke({ id: id('lozu'), incarnation: null, stateDetail: 'Launch failed: ' })), board: [] } };
  assert.deepEqual(failedLaunches(entry, { lead: 'lead' }), [
    { agentId: id('smoke'), handle: 'smoke', provider: 'Codex', key: 'bain:smoke:1796000000', why: 'exited 5s after spawn before ready (exit code 137)' },
    { agentId: id('lozu'), handle: 'lozu', provider: 'Codex', key: 'bain:lozu:row', why: 'no reason recorded' },
  ]);
  assert.deepEqual(failedLaunches(entry, { lead: 'smoke' }).map(failure => failure.handle), ['lozu']);
  // A bird started with ./starling spawn has its model after the age: that is not the reason either.
  assert.equal(failedLaunches({ id: SWARM, stage: { agents: [smoke({ stateDetail: 'Launch failed: exited 5s after spawn before ready (exit code 137) · status age 300s · model gpt-5-codex' })] } })[0].why,
    'exited 5s after spawn before ready (exit code 137)');
  assert.deepEqual(failedLaunches({ id: SWARM }), []);
  const text = launchFailedNotice(failedLaunches(entry)[0], { ...entry, stage: { ...entry.stage, board: [
    { ...CARD }, { id: 'post-2', lane: 'review', awaitingId: id('smoke'), ownerId: id('kestrel'), title: 'Deck v2' },
    { id: 'post-3', lane: 'done', ownerId: id('smoke'), title: 'Finished long ago' }, { id: 'work-1', workType: 'help', lane: 'todo', ownerId: id('smoke'), title: 'Help' }] } });
  assert.match(text, /\nIt holds: "Dissect the slide template" \[todo\], "Deck v2" \[review\]\. Give those cards to a bird that is running\.\n/);
  assert.match(launchFailedNotice(failedLaunches(entry)[0], entry), /\nIt holds no open card\.\n/);
});

test('R14 item 6: a failed launch stays among the swarm\'s birds though it never spoke and is on no list', () => {
  const epoch = { startedAt: '2026-12-06T00:00:00.000Z' };
  const born = Date.parse(epoch.startedAt) / 1000;
  const keep = agents => filterStageAgentsForEpoch(agents, { epoch, roomBrief: { participants: [{ agent: 'kestrel' }] }, board: [], epochEvents: [],
    rawNameById: new Map(agents.map(agent => [agent.id, agent.id.split('/').pop()])) }).map(agent => agent.id);
  const kestrel = bird('kestrel', 'listening');
  assert.deepEqual(keep([kestrel, smoke({ incarnation: born + 60 }), falcon(), bird('milo', 'inactive')]), [id('kestrel'), id('smoke')]);
  // A launch that failed before this goal began is not this goal's bird.
  assert.deepEqual(keep([kestrel, smoke({ incarnation: born - 60 })]), [id('kestrel')]);
  // No birth time on the row: it is kept (the row is in this swarm's roster now).
  assert.deepEqual(keep([kestrel, smoke({ incarnation: null })]), [id('kestrel'), id('smoke')]);
});
