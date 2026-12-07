// R14 (founder, 2026-12-06 22:13Z, bainbio board): "why are we assigning tasks to bird without credits". The lead
// spawned a Codex bird and dispatched to it at 22:11:36; 26 s later its first turn failed on a usage limit that
// other Codex birds on this machine had hit hours before (reset 2026-12-10 08:28Z). These drive the real
// orchestration (createOrchestration) over transcripts written the way the harnesses write them.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createOrchestration } from './orchestration.mjs';
import {
  borrowedCapacity, createHarnessCapacityStore, describeGrounded, groundedHarness, groundedUntil, harnessKey, readHarnessCapacity, refusal, UNKNOWN_RESET_MS,
} from './harness-capacity.mjs';

const MIN = 60 * 1000;
const STARTED = '2026-12-06T00:00:00Z';
const codexLine = (timestamp, payload) => JSON.stringify({ timestamp, type: 'event_msg', payload });
// A Codex turn as Codex writes its end: task_complete, with the structured error when it hit the limit.
const codexTurn = (timestamp, error) => [
  codexLine(timestamp, { type: 'task_started', turn_id: 't' }),
  codexLine(timestamp, { type: 'task_complete', turn_id: 't', last_agent_message: error ? null : 'Done.', ...(error ? { error } : {}) }),
];
// "try again at Dec 10th, 2026 3:28 AM." in the machine's local time, as Codex prints it.
const retryStamp = date => date.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
  .replace(/^(\w{3} \d+),/, (_, day) => `${day}th,`).replace(/, (\d+:)/, ' $1');
const limitError = reset => ({ codex_error_info: 'usage_limit_exceeded',
  message: `You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits${reset ? ` or try again at ${retryStamp(reset)}` : ''}.` });

function scratch(t, prefix = 'starling-r14-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function transcript(t, lines) {
  const path = join(scratch(t), 'rollout.jsonl');
  writeFileSync(path, lines.length ? `${lines.join('\n')}\n` : '');
  return path;
}

const agent = (swarm, handle, state, provider = 'Codex') => ({ id: `${swarm}/${handle}`, sessionId: `${handle}-session`, state, provider });
const row = (swarm, handle, tool, status, transcript_path = null) => ({ tag: swarm, base_name: handle, name: `${swarm}-${handle}`, tool, session_id: `${handle}-session`, status, transcript_path });
const frame = (swarm, agents, board = []) => ({ id: swarm, goal: { startedAt: STARTED }, model: { agents: [] }, stage: { agents, board, stalls: [] } });
const orchestrationIn = (runtimeDir, extra = {}) => createOrchestration({
  runtimeDir, getNativeStatus: () => null, refresh: () => {},
  getRegistry: () => ({ swarms: {} }),
  dispatch: async message => ({ event_id: 1, delivered_to: [message.target] }),
  notify: async message => ({ event_id: 2, delivered_to: [message.target] }),
  ...extra,
});
const bird = (entry, handle) => entry.stage.agents.find(a => a.id.endsWith(`/${handle}`));

test('R14: a new Codex bird in another swarm is out of capacity before its first turn, because another Codex bird on this machine hit the limit', t => {
  const runtimeDir = scratch(t);
  const reset = new Date(Date.now() + 4 * 86400_000);
  const hitAt = new Date(Date.now() - 3 * 60 * MIN).toISOString();
  // Earlier today, another swarm: @volt's Codex turn ended on the usage limit.
  const earlier = { id: 'release', roster: [row('release', 'volt', 'codex', 'active', transcript(t, codexTurn(hitAt, limitError(reset))))], events: [] };
  // Now: the lead of bainbio has just spawned @volu (Codex) and dispatched a card to it. It has finished no turn.
  const fresh = { id: 'bainbio', roster: [row('bainbio', 'volu', 'codex', 'active', transcript(t, [])), row('bainbio', 'kestrel', 'claude', 'listening')], events: [] };
  const board = () => [{ id: 'post-35902', lane: 'doing', ownerId: 'bainbio/volu', title: 'Dissect the slide template', thread: 'pptx-dissect' }];

  const orch = orchestrationIn(runtimeDir);
  const first = frame('release', [agent('release', 'volt', 'active')]);
  const second = frame('bainbio', [agent('bainbio', 'volu', 'active'), agent('bainbio', 'kestrel', 'listening', 'Claude Code')], board());
  orch.project([first, second], [earlier, fresh], () => true);

  const volt = bird(first, 'volt');
  assert.deepEqual([volt.capacity.state, volt.capacity.source, volt.state], ['exhausted', 'Codex usage limit error', 'blocked']);
  const volu = bird(second, 'volu');
  assert.deepEqual([volu.capacity.state, volu.state, volu.stateDetail, volu.capacity.source, volu.capacity.account],
    ['exhausted', 'blocked', 'Out of Codex capacity', 'Codex usage limit error on @volt', true],
    'the new bird is grounded by the account\'s record, and the hover says where that was read');
  assert.equal(volu.capacity.resetsAt, volt.capacity.resetsAt);
  assert.equal(bird(second, 'kestrel').capacity.state, 'unknown', 'a Claude bird is not a Codex account');

  // The record: one per harness account, with the reset, the source, and the bird and time it was read from.
  const file = JSON.parse(readFileSync(join(runtimeDir, 'harness-capacity.json'), 'utf8'));
  assert.deepEqual(Object.keys(file.accounts), ['codex']);
  const { readAt, ...record } = file.accounts.codex;
  assert.deepEqual(record, { harness: 'codex', state: 'exhausted', resetsAt: volt.capacity.resetsAt, source: 'Codex usage limit error', observedAt: hitAt, bird: 'volt', swarm: 'release' });
  assert.ok(Math.abs(Date.parse(readAt) - Date.now()) < 5000);

  // The card the lead dispatched to it is offered to the swarm as a takeover, as for any bird out of capacity.
  const takeover = JSON.parse(readFileSync(join(runtimeDir, 'swarm-work.json'), 'utf8')).find(item => item.takeover);
  assert.deepEqual([takeover.takeover.handle, takeover.takeover.cardId, takeover.avoidProvider], ['volu', 'post-35902', 'codex']);

  // A bridge start later, when @volt's swarm is gone: the record is on disk, so the new bird is still grounded.
  const restarted = orchestrationIn(runtimeDir);
  const again = frame('bainbio', [agent('bainbio', 'volu', 'listening')], board());
  restarted.project([again], [{ ...fresh, roster: [row('bainbio', 'volu', 'codex', 'listening', fresh.roster[0].transcript_path)] }], () => true);
  assert.deepEqual([bird(again, 'volu').capacity.state, bird(again, 'volu').state], ['exhausted', 'blocked']);
});

test('R14: the record is dropped by a Codex turn that ends without the error after it, not by one from before it; it does not come back from the old evidence', t => {
  const runtimeDir = scratch(t);
  const reset = new Date(Date.now() + 4 * 86400_000);
  const hitAt = new Date(Date.now() - 30 * MIN).toISOString();
  const before = new Date(Date.now() - 40 * MIN).toISOString();
  const after = new Date(Date.now() - 5 * MIN).toISOString();
  const voltLog = transcript(t, codexTurn(hitAt, limitError(reset)));
  const emptyLog = transcript(t, []);
  const roster = cleanAt => ({ id: 'release', events: [], roster: [
    row('release', 'volt', 'codex', 'active', voltLog), row('release', 'volu', 'codex', 'listening', emptyLog),
    row('release', 'abel', 'codex', 'listening', transcript(t, codexTurn(cleanAt))),
  ] });
  const agents = () => [agent('release', 'volt', 'active'), agent('release', 'volu', 'listening'), agent('release', 'abel', 'listening')];
  const orch = orchestrationIn(runtimeDir);

  const old = frame('release', agents());
  orch.project([old], [roster(before)], () => true);
  assert.deepEqual(['volt', 'volu', 'abel'].map(handle => bird(old, handle).capacity.state), ['exhausted', 'exhausted', 'exhausted'],
    'a clean turn ten minutes before the refusal says nothing about now');

  const next = frame('release', agents());
  orch.project([next], [roster(after)], () => true);
  assert.deepEqual(['volt', 'volu', 'abel'].map(handle => bird(next, handle).capacity.state), ['exhausted', 'unknown', 'unknown'],
    '@abel finished a turn after the refusal: the account works; @volt still has only its own refusal to show');
  assert.deepEqual(JSON.parse(readFileSync(join(runtimeDir, 'harness-capacity.json'), 'utf8')).accounts.codex, { harness: 'codex', clearedAt: after, clearedBy: 'abel' });
  assert.deepEqual(readHarnessCapacity(runtimeDir), {});

  const third = frame('release', agents());
  orch.project([third], [roster(after)], () => true);
  assert.equal(bird(third, 'volu').capacity.state, 'unknown', '@volt\'s old refusal does not ground the account again');
});

test('R14 item 4: an error that names no reset time grounds for one hour from the error, and says the reset time is unknown', t => {
  const hit = minutesAgo => new Date(Date.now() - minutesAgo * MIN).toISOString();
  const world = minutesAgo => {
    const runtimeDir = scratch(t);
    const desc = { id: 'release', events: [], roster: [
      row('release', 'volt', 'codex', 'active', transcript(t, codexTurn(hit(minutesAgo), limitError(null)))), row('release', 'volu', 'codex', 'listening', transcript(t, [])),
    ] };
    const entry = frame('release', [agent('release', 'volt', 'active'), agent('release', 'volu', 'listening')]);
    orchestrationIn(runtimeDir).project([entry], [desc], () => true);
    return { entry, runtimeDir };
  };
  const recent = world(10);
  const volt = bird(recent.entry, 'volt');
  assert.deepEqual([volt.capacity.state, volt.capacity.resetsAt, volt.capacity.resetUnknown, volt.state], ['exhausted', null, true, 'blocked']);
  assert.equal(Date.parse(volt.capacity.heldUntil) - Date.parse(volt.capacity.observedAt), UNKNOWN_RESET_MS);
  const volu = bird(recent.entry, 'volu');
  assert.deepEqual([volu.capacity.state, volu.capacity.resetUnknown, volu.capacity.heldUntil], ['exhausted', true, volt.capacity.heldUntil]);
  assert.equal(UNKNOWN_RESET_MS, 60 * MIN);
  const [record] = Object.values(readHarnessCapacity(recent.runtimeDir));
  assert.match(describeGrounded(record), /^Codex is out of capacity \(reset time unknown; held until \d+:\d\d [AP]M\) \(Codex usage limit error, seen on @volt in swarm release\)$/);

  // An hour after the error the bird may be tried again, and so may the account.
  const lapsed = world(61);
  assert.deepEqual(['volt', 'volu'].map(handle => [bird(lapsed.entry, handle).capacity.state, bird(lapsed.entry, handle).state]), [['unknown', 'active'], ['unknown', 'listening']]);
  assert.deepEqual(readHarnessCapacity(lapsed.runtimeDir), {});
});

test('R14: the record, case by case: what is news, what a clean turn clears, when it lapses', t => {
  const runtimeDir = scratch(t);
  const store = createHarnessCapacityStore(runtimeDir);
  const now = Date.parse('2026-12-06T22:12:00Z');
  const at = minutes => new Date(now + minutes * MIN).toISOString();
  const seen = (minutes, extra = {}) => ({ harness: 'codex', source: 'Codex usage limit error', observedAt: at(minutes), bird: 'volt', swarm: 'release', ...extra });

  assert.equal(store.get('codex', now), null);
  assert.equal(store.observe('codex', seen(-10, { resetsAt: at(-1) }), now), false, 'a reset that has already passed is no record');
  assert.equal(store.observe('codex', seen(-10), now), true);
  assert.deepEqual([store.get('codex', now).resetsAt, groundedUntil(store.get('codex', now))], [null, at(50)]);
  assert.equal(store.observe('codex', seen(-10), now), false, 'the same evidence again changes nothing');
  assert.equal(store.observe('codex', seen(-20, { bird: 'abel' }), now), false, 'older evidence changes nothing');
  assert.equal(store.observe('codex', seen(-10, { resetsAt: at(600), bird: 'abel' }), now), true, 'the same refusal with a reset time: now the record has one');
  assert.equal(store.get('codex', now).resetsAt, at(600));
  assert.equal(store.observe('codex', seen(-5, { resetsAt: at(700) }), now), true, 'a later refusal replaces it');
  assert.equal(store.observe('codex', seen(-2, { bird: 'abel' }), now), true, 'a later refusal that names no reset time is written down');
  assert.deepEqual([store.get('codex', now).bird, store.get('codex', now).resetsAt], ['abel', at(700)], 'and the reset time already known stays');
  assert.equal(store.get('codex', now + 699 * MIN).bird, 'abel');
  assert.equal(store.get('codex', now + 700 * MIN), null, 'it lapses at the reset time');

  assert.equal(store.succeeded('codex', { at: at(-3), bird: 'abel' }), false, 'a clean turn before the refusal clears nothing');
  assert.equal(store.succeeded('codex', { at: at(-1), bird: 'abel' }), true);
  assert.equal(store.get('codex', now), null);
  assert.equal(store.observe('codex', seen(-5, { resetsAt: at(700) }), now), false, 'the refusal that turn answered does not come back');
  assert.equal(store.observe('codex', seen(1, { resetsAt: at(700) }), now + 2 * MIN), true, 'a refusal after the clean turn does');
  assert.equal(store.observe(null, seen(2), now), false, 'a bird whose account is not known shares nothing');

  // Another bridge reads the same file.
  assert.equal(createHarnessCapacityStore(runtimeDir).get('codex', now + 2 * MIN).observedAt, at(1));
  assert.equal(existsSync(join(runtimeDir, 'harness-capacity.json')), true);

  // Keys: Claude limits are per login.
  const login = 'a'.repeat(64);
  assert.deepEqual([harnessKey('codex'), harnessKey('antigravity'), harnessKey('claude', login), harnessKey('claude'), harnessKey('claude', 'me@example.com'), harnessKey('cursor')],
    ['codex', 'antigravity', `claude:${login}`, null, null, null]);

  // The lines the CLI prints. A reset more than 20 hours away names the weekday.
  const record = { harness: 'codex', state: 'exhausted', resetsAt: new Date(2026, 11, 10, 3, 28).toISOString(), source: 'Codex usage limit error', observedAt: at(-10), bird: 'volt', swarm: 'release' };
  assert.equal(refusal(record, { now, others: ['claude', 'antigravity'] }), 'Codex is out of capacity until Thu 3:28 AM; spawn claude or antigravity, or --force');
  assert.equal(refusal(record, { now, others: [] }), 'Codex is out of capacity until Thu 3:28 AM; wait for the reset, or --force');
  assert.equal(refusal({ ...record, resetsAt: at(90) }, { now, instead: 'free now on other harnesses: @kestrel (Claude Code)' }),
    `Codex is out of capacity until ${new Date(now + 90 * MIN).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}; free now on other harnesses: @kestrel (Claude Code), or --force`);
  assert.equal(describeGrounded(record, now), 'Codex is out of capacity until Thu 3:28 AM (Codex usage limit error, seen on @volt in swarm release)');
  assert.deepEqual(borrowedCapacity(record), { state: 'exhausted', weeklyRemainingPct: null, resetsAt: record.resetsAt, observedAt: record.observedAt, source: 'Codex usage limit error on @volt', account: true });
});

test('R14: Claude Code limits are per login: a bird of the same login is grounded, a bird of another login is not', t => {
  const runtimeDir = scratch(t);
  const limits = join(runtimeDir, 'claude-limits');
  mkdirSync(limits, { recursive: true });
  const [mine, theirs] = ['a'.repeat(64), 'b'.repeat(64)];
  const statusLine = (session, account, minutesAgo) => writeFileSync(join(limits, `${session}.json`), JSON.stringify({
    at: new Date(Date.now() - minutesAgo * MIN).toISOString(), account,
    seven_day: { used_percentage: 40, resets_at: Math.floor(Date.now() / 1000) + 5 * 86400 }, five_hour: { used_percentage: 10, resets_at: Math.floor(Date.now() / 1000) + 3 * 3600 },
  }));
  statusLine('wren-session', mine, 30);
  statusLine('lark-session', mine, 30);
  statusLine('kite-session', theirs, 30);
  // An API-key session in the same login folder: a response, and no subscription windows.
  writeFileSync(join(limits, 'finch-session.json'), JSON.stringify({ at: new Date(Date.now() - 30 * MIN).toISOString(), account: mine }));
  const resetsAt = Math.floor(Date.now() / 1000) + 2 * 3600;
  const hitAt = new Date(Date.now() - 2 * MIN).toISOString();
  // Claude Code's own end-of-turn record when the login is out.
  const refused = JSON.stringify({ isSidechain: false, type: 'assistant', timestamp: hitAt, isApiErrorMessage: true, apiError: 'usage_limit_reached',
    apiErrorParams: { rate_limit_info: { resetsAt } }, message: { role: 'assistant', content: [{ type: 'text', text: "You've hit your limit" }] } });
  const desc = { id: 'release', events: [], roster: [
    row('release', 'wren', 'claude', 'active', transcript(t, [refused])), row('release', 'lark', 'claude', 'listening', transcript(t, [])), row('release', 'kite', 'claude', 'listening', transcript(t, [])),
    row('release', 'finch', 'claude', 'listening', transcript(t, [])),
  ] };
  const entry = frame('release', ['wren', 'lark', 'kite', 'finch'].map(handle => agent('release', handle, handle === 'wren' ? 'active' : 'listening', 'Claude Code')));
  orchestrationIn(runtimeDir).project([entry], [desc], () => true);
  assert.deepEqual(['wren', 'lark', 'kite'].map(handle => [bird(entry, handle).capacity.state, bird(entry, handle).state]),
    [['exhausted', 'blocked'], ['exhausted', 'blocked'], ['available', 'listening']]);
  assert.deepEqual([bird(entry, 'finch').capacity.state, bird(entry, 'finch').state, Boolean(bird(entry, 'finch').capacity.reason)], ['unknown', 'listening', true],
    'an API-key session has no subscription limit: the login\'s record does not ground it');
  assert.equal(bird(entry, 'lark').capacity.source, 'Claude Code usage limit error on @wren');
  assert.equal(bird(entry, 'lark').capacity.resetsAt, new Date(resetsAt * 1000).toISOString());
  assert.deepEqual(Object.keys(readHarnessCapacity(runtimeDir)), [`claude:${mine}`]);
  // The CLI's question, "may I start a Claude bird": by login; with no login known, only when one login is on record.
  assert.equal(groundedHarness(runtimeDir, 'claude', { account: mine }).bird, 'wren');
  assert.equal(groundedHarness(runtimeDir, 'claude', { account: theirs }), null);
  assert.equal(groundedHarness(runtimeDir, 'claude').bird, 'wren');
  assert.equal(groundedHarness(runtimeDir, 'codex'), null);
});

// osprey's surviving mutant on 69388ed (#38773): `all.length === 1` read as `>= 1`.
test('R14: with two Claude logins on record, a caller whose login is unknown is not refused on the first one\'s record', t => {
  const runtimeDir = scratch(t);
  const store = createHarnessCapacityStore(runtimeDir);
  const now = Date.now();
  const [first, second] = ['a'.repeat(64), 'b'.repeat(64)];
  const hit = (account, bird) => ({ harness: 'claude', account, resetsAt: new Date(now + 2 * 60 * MIN).toISOString(), source: 'Claude Code usage limit error',
    observedAt: new Date(now - 2 * MIN).toISOString(), bird, swarm: 'release' });
  assert.equal(store.observe(harnessKey('claude', first), hit(first, 'wren'), now), true);
  assert.equal(groundedHarness(runtimeDir, 'claude', { now }).bird, 'wren', 'one login on record: it is the only one this machine is known to use');
  assert.equal(store.observe(harnessKey('claude', second), hit(second, 'kite'), now), true);
  assert.equal(groundedHarness(runtimeDir, 'claude', { now }), null, 'two logins: which one a new bird gets is not known, so it is not refused');
  assert.deepEqual([first, second].map(account => groundedHarness(runtimeDir, 'claude', { account, now }).bird), ['wren', 'kite'], 'a known login still reads its own record');
});

test('R14: Antigravity: a quota error on one conversation grounds the account\'s other birds until a conversation runs again', t => {
  const runtimeDir = scratch(t);
  const native = new Map();
  const orch = orchestrationIn(runtimeDir, { getNativeStatus: id => native.get(id) || null });
  const desc = { id: 'release', events: [], roster: [], sessions: { falcon: { conversationId: 'conv-falcon' }, heron: { conversationId: 'conv-heron' } } };
  const agents = () => [{ id: 'release/falcon', sessionId: 'conv-falcon', state: 'listening', provider: 'Antigravity' }, { id: 'release/heron', sessionId: 'conv-heron', state: 'listening', provider: 'Antigravity' }];
  orch.observeQuotaFailure('conv-falcon', 'Error Individual quota reached. Your plan\'s baseline quota will refresh soon.');
  const entry = frame('release', agents());
  orch.project([entry], [desc], () => true);
  assert.deepEqual(['falcon', 'heron'].map(handle => [bird(entry, handle).capacity.state, bird(entry, handle).state, bird(entry, handle).capacity.resetUnknown]),
    [['exhausted', 'blocked', true], ['exhausted', 'blocked', true]]);
  assert.equal(bird(entry, 'heron').capacity.source, 'Antigravity quota error on @falcon');
  native.set('conv-heron', { conv: { state: { runState: 'RUN_STATE_RUNNING' } }, at: Date.now() + 1000 });
  const next = frame('release', agents());
  orch.project([next], [desc], () => true);
  assert.equal(bird(next, 'heron').capacity.state, 'unknown', 'a conversation that runs after the error: the account answers');
  assert.deepEqual(readHarnessCapacity(runtimeDir), {});
});
