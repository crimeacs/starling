// Which birds are tied to a goal: each rule with its test and, beside it, the COUNTERFACTUAL that
// shows the rule is what decides the outcome.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractRoomWorkThreads, goalBirdHandles, goalTies, otherSwarmsOf } from './goal-ties.mjs';

const START = '2026-12-06T14:28:29.934Z';
const END = '2026-12-06T21:00:07.124Z';
const card = (id, thread, extra = {}) => ({ id, label: id, lane: 'todo', thread, ...extra });
// hcom writes event times without a zone; they are UTC.
const message = (id, from, thread, ts = '2026-12-06T15:00:00') => ({ id, type: 'message', instance: from, ts, data: { from, thread, text: 'x' } });

// The shape of swarm `edit` when it ended: one member on record besides the lead, five editors and
// an outside judge that belong to swarm `release` and did the work on edit's card threads.
const board = [card('b', 'edit-B'), card('c', 'edit-C'), card('j', 'edit-judge'), card('j2', 'edit-judge2'), card('loose', '')];
const journal = [
  message(24659, 'claudelead', 'edit-B', '2026-12-06T14:37:23'),
  message(24700, 'inka', 'edit-B'),
  message(24701, 'sable', 'edit-C'),
  message(24702, 'inka', 'edit-C'),
  message(25105, 'vire', 'edit-judge'),
  message(25200, 'wick', 'edit-judge'),
  message(26195, 'merl', 'edit-judge2'),
  message(26300, 'heron', 'release-summary'),
  message(26301, 'starling-work', 'edit-judge'),
];
const ties = (extra = {}) => goalTies({ board, events: journal, goalStartedAt: START, endedAt: END, members: ['claudelead', 'vire'], ...extra });
const names = result => result.birds.map(b => `${b.handle}:${b.tie}`);

test('a bird that wrote on a thread of one of the board\'s cards is tied to the goal; a member is tied anyway', () => {
  const result = ties();
  assert.deepEqual(result.threads, ['edit-b', 'edit-c', 'edit-judge', 'edit-judge2']);
  assert.deepEqual(result.birds, [
    { handle: 'claudelead', tie: 'member', threads: ['edit-b'] },
    { handle: 'inka', tie: 'thread', threads: ['edit-b', 'edit-c'] },
    { handle: 'merl', tie: 'thread', threads: ['edit-judge2'] },
    { handle: 'sable', tie: 'thread', threads: ['edit-c'] },
    { handle: 'vire', tie: 'member', threads: ['edit-judge'] },
    { handle: 'wick', tie: 'thread', threads: ['edit-judge'] },
  ]);
  // Every message on those threads is part of the goal, whoever wrote it; Starling's own is not a bird's.
  assert.deepEqual([...result.eventIds].sort(), [24659, 24700, 24701, 24702, 25105, 25200, 26195]);
  assert.deepEqual([...goalBirdHandles(result.birds)], ['claudelead', 'inka', 'merl', 'sable', 'vire', 'wick']);

  // COUNTERFACTUAL: the same journal with no board ties only the members.
  assert.deepEqual(names(ties({ board: [] })), ['claudelead:member', 'vire:member']);
  // COUNTERFACTUAL: a bird that wrote only on some other swarm's thread is not tied.
  assert.ok(!names(ties()).some(name => name.startsWith('heron')));
});

test('only messages inside the goal\'s window count', () => {
  const early = message(1, 'kite', 'edit-B', '2026-12-06T14:28:00');
  const late = message(2, 'rook', 'edit-B', '2026-12-06T21:00:08');
  const inside = message(3, 'tern', 'edit-B', '2026-12-06T21:00:07');
  const result = ties({ events: [early, late, inside] });
  assert.deepEqual(names(result), ['claudelead:member', 'tern:thread', 'vire:member']);
  assert.deepEqual([...result.eventIds], [3]);
  // A swarm that has not ended has no upper bound.
  assert.ok(names(ties({ events: [late], endedAt: null })).includes('rook:thread'));
  // COUNTERFACTUAL: with no known start of the goal a thread name would reach into earlier goals, so it ties nobody.
  assert.deepEqual(names(ties({ goalStartedAt: null })), ['claudelead:member', 'vire:member']);
  assert.equal(ties({ goalStartedAt: null }).eventIds.size, 0);
  // A message that cannot be dated is not placed.
  assert.deepEqual(names(ties({ events: [{ ...inside, ts: 'soon' }] })), ['claudelead:member', 'vire:member']);
});

test('a card with no thread ties nobody, and a work item is not a card', () => {
  const loose = message(5, 'finch', '');
  assert.ok(!names(ties({ events: [loose] })).includes('finch:thread'));
  const help = [card('h', 'work-9f3a', { workType: 'help' })];
  assert.deepEqual(names(ties({ board: help, events: [message(6, 'finch', 'work-9f3a')] })), ['claudelead:member', 'vire:member']);
  // COUNTERFACTUAL: the same message on a plain card's thread ties its author.
  assert.ok(names(ties({ board: [card('h', 'work-9f3a')], events: [message(6, 'finch', 'work-9f3a')] })).includes('finch:thread'));
});

test('one spelling per bird, and no sender that is not a bird', () => {
  const events = [message(7, 'starling-edit/Quill', 'EDIT-B'), message(8, '@quill', 'edit-c'), message(9, 'bigboss', 'edit-B'), message(10, '[hcom-events]', 'edit-B'), message(11, 'starling-work', 'edit-B')];
  assert.deepEqual(ties({ events, members: ['@Vire', 'starling-edit/vire'] }).birds, [
    { handle: 'quill', tie: 'thread', threads: ['edit-b', 'edit-c'] },
    { handle: 'vire', tie: 'member', threads: [] },
  ]);
  // hcom shows a bird of the swarm as "<swarm>-<handle>": with the swarm named, that is the same bird.
  const tagged = [message(12, 'edit-vire', 'edit-B'), message(13, 'release-quill', 'edit-B')];
  assert.deepEqual(names(ties({ events: tagged, members: ['vire'], swarm: 'edit' })), ['release-quill:thread', 'vire:member']);
  // COUNTERFACTUAL: with no swarm named it is read as another bird.
  assert.deepEqual(names(ties({ events: tagged, members: ['vire'] })), ['edit-vire:thread', 'release-quill:thread', 'vire:member']);
  // The caller's own spelling rule replaces the default.
  const handle = v => String(v).replace(/^release-/, '').toLowerCase();
  assert.deepEqual(names(ties({ events: tagged, members: [], handle })), ['edit-vire:thread', 'quill:thread']);
});

test('a stored list reads as handles; an absent one is "not computed", never "nobody"', () => {
  assert.equal(goalBirdHandles(undefined), null);
  assert.equal(goalBirdHandles(null), null);
  assert.deepEqual([...goalBirdHandles([])], []);
  assert.deepEqual([...goalBirdHandles([{ handle: 'Quill', tie: 'thread', threads: [] }, 'starling-edit/vire', { tie: 'member' }])], ['quill', 'vire']);
});

test('concurrent swarms sharing a generic thread like #readme stay isolated unless an outside bird is dispatched', () => {
  const readmeBoard = [card('r', 'readme')];
  const msg = (id, from, thread, to = [], extra = {}, ts = '2026-12-06T15:00:00') => ({
    id, type: 'message', instance: from, ts,
    data: { from, thread, delivered_to: to, text: 'x', ...extra },
  });
  const sharedEvents = [
    // Beta's own internal work on #readme in the same hour.
    msg(101, 'beta-vole', 'readme', ['beta-wren'], {}, '2026-12-06T15:01:00'),
    msg(102, 'beta-wren', 'readme', ['beta-vole'], { reply_to: '101' }, '2026-12-06T15:02:00'),
    // Alpha's own work on #readme.
    msg(103, 'alpha-lead', 'readme', ['alpha-cedar'], {}, '2026-12-06T15:03:00'),
    msg(104, 'alpha-cedar', 'readme', ['alpha-lead'], { reply_to: '103' }, '2026-12-06T15:04:00'),
  ];
  const otherSwarms = otherSwarmsOf({
    swarm: 'alpha',
    registry: { swarms: { alpha: { handles: ['lead', 'cedar'] }, beta: { handles: ['vole'], lead: { handle: 'wren' } } } },
    remembered: { swarms: { beta: { handles: ['vole', 'wren'] } } },
  });
  assert.deepEqual(otherSwarms, { beta: ['vole', 'wren'] });

  // Happy path: beta's birds and events on #readme do NOT leak into alpha's goalTies.
  const isolated = goalTies({
    board: readmeBoard, events: sharedEvents, goalStartedAt: START, endedAt: END,
    members: ['lead', 'cedar'], swarm: 'alpha', otherSwarms,
  });
  assert.deepEqual(isolated.birds, [
    { handle: 'cedar', tie: 'member', threads: ['readme'] },
    { handle: 'lead', tie: 'member', threads: ['readme'] },
  ]);
  assert.deepEqual([...isolated.eventIds], [103, 104]);

  // Same isolation works when otherSwarms is a Map and when beta's bird posts unprefixed.
  const unprefixed = [
    msg(105, 'vole', 'readme', ['wren'], {}, '2026-12-06T15:05:00'),
    ...sharedEvents,
  ];
  const viaMap = goalTies({
    board: readmeBoard, events: unprefixed, goalStartedAt: START, endedAt: END,
    members: ['lead', 'cedar'], swarm: 'alpha', otherSwarms: new Map([['beta', new Set(['vole', 'wren'])]]),
  });
  assert.deepEqual([...viaMap.eventIds], [103, 104]);

  // Counterfactual 1: when alpha's lead dispatches beta's bird @vole (beta-vole) on #readme,
  // @vole's work and reply (even out of input order) ARE tied to alpha.
  const dispatched = [
    msg(112, 'beta-vole', 'readme', ['beta-wren'], {}, '2026-12-06T15:07:00'),
    msg(113, 'beta-vole', 'readme', ['alpha-lead'], { reply_to: '110' }, '2026-12-06T15:08:00'),
    msg(110, 'alpha-lead', 'readme', ['beta-vole'], {}, '2026-12-06T15:06:00'),
    ...sharedEvents,
  ];
  const tied = goalTies({
    board: readmeBoard, events: dispatched, goalStartedAt: START, endedAt: END,
    members: ['lead', 'cedar'], swarm: 'alpha', otherSwarms,
  });
  assert.deepEqual(tied.birds, [
    { handle: 'beta-vole', tie: 'thread', threads: ['readme'] },
    { handle: 'cedar', tie: 'member', threads: ['readme'] },
    { handle: 'lead', tie: 'member', threads: ['readme'] },
  ]);
  assert.deepEqual([...tied.eventIds].sort((a, b) => a - b), [103, 104, 110, 112, 113]);

  // Counterfactual 2: omitting otherSwarms keeps full backward compatibility.
  const legacy = goalTies({
    board: readmeBoard, events: sharedEvents, goalStartedAt: START, endedAt: END,
    members: ['lead', 'cedar'], swarm: 'alpha',
  });
  assert.deepEqual([...legacy.eventIds].sort((a, b) => a - b), [101, 102, 103, 104]);
});

test('thread-scoped otherSwarms isolates shared #readme while preserving R11 ties on unshared threads', () => {
  const msg = (id, from, thread, to = [], extra = {}, ts = '2026-12-06T15:00:00') => ({
    id, type: 'message', instance: from, ts,
    data: { from, thread, delivered_to: to, intent: 'inform', text: 'x', ...extra },
  });

  // 1. Room markdown Work-table extraction ignores numbered refs (#1) and fenced code blocks.
  const md = [
    '# Beta',
    '## Work',
    '| Task | Owner | State | Artifact |',
    '|---|---|---|---|',
    '| Readme slice | @vole | Verified #1 #readme | README.md |',
    '```md',
    '| Fake row | @wren | Doing #fenced | fake.md |',
    '```',
  ].join('\n');
  assert.deepEqual(extractRoomWorkThreads(md), ['readme']);

  // 2. otherSwarmsOf with includeThreads: true collects handles + board/end/room threads,
  //    ignoring tie:'thread' birds from end records so outside collaborators are never misattributed.
  const scoped = otherSwarmsOf({
    swarm: 'alpha',
    registry: { swarms: { alpha: { handles: ['lead', 'cedar'] }, beta: { handles: ['vole'], lead: { handle: 'wren' } } } },
    remembered: { swarms: { beta: { handles: ['vole', 'wren'], board: [{ id: 'c1', thread: 'readme' }] } } },
    ends: {
      swarms: {
        gamma: {
          board: [{ id: 'c2', thread: 'gamma-ops' }],
          goalBirds: [{ handle: 'finch', tie: 'member' }, { handle: 'cedar', tie: 'thread' }],
        },
      },
    },
    roomThreads: { delta: ['#shared-doc'] },
    includeThreads: true,
  });
  assert.deepEqual(scoped, {
    beta: { handles: ['vole', 'wren'], threads: ['readme'] },
    gamma: { handles: ['finch'], threads: ['gamma-ops'] },
    delta: { handles: [], threads: ['shared-doc'] },
  });

  // 3. R11 preservation: elsewhere has no card/thread on #parser, so its inform messages on #parser still tie.
  const parserBoard = [card('p', 'parser')];
  const r11Events = [
    msg(201, 'elsewhere-hobo', 'parser', ['elsewhere-pipit']),
    msg(202, 'elsewhere-pipit', 'parser', ['elsewhere-hobo']),
  ];
  const r11 = goalTies({
    board: parserBoard, events: r11Events, goalStartedAt: START, endedAt: END,
    members: ['moth', 'rook', 'tern'], swarm: 'fixture-tie',
    otherSwarms: { elsewhere: { handles: ['hobo', 'kiwi', 'pipit'], threads: [] } },
  });
  assert.deepEqual(r11.birds.map(b => `${b.handle}:${b.tie}`), [
    'elsewhere-hobo:thread', 'elsewhere-pipit:thread', 'moth:member', 'rook:member', 'tern:member',
  ]);

  // 4. Collision isolation + dynamic request claiming: when beta uses #readme (via board OR via an uninvited request),
  //    beta's intra-swarm traffic on #readme does not leak into alpha, unless alpha dispatches beta-vole.
  const dynamic = [
    msg(301, 'beta-vole', 'readme', ['beta-wren'], { intent: 'inform', text: 'note before request' }, '2026-12-06T15:01:00'),
    msg(302, 'beta-wren', 'readme', ['beta-vole'], { intent: 'request', text: 'work on beta readme' }, '2026-12-06T15:02:00'),
    msg(303, 'alpha-lead', 'readme', ['alpha-cedar'], { intent: 'request', text: 'work on alpha readme' }, '2026-12-06T15:03:00'),
  ];
  const isolatedDynamic = goalTies({
    board: [card('r', 'readme')], events: dynamic, goalStartedAt: START, endedAt: END,
    members: ['lead', 'cedar'], swarm: 'alpha',
    otherSwarms: { beta: { handles: ['vole', 'wren'], threads: [] } },
  });
  assert.deepEqual([...isolatedDynamic.eventIds], [303]);

  // Counterfactual: alpha dispatches beta-vole on #readme -> beta-vole's reply ties to alpha even when beta also uses #readme.
  const cf = [
    ...dynamic,
    msg(304, 'alpha-lead', 'readme', ['beta-vole'], { intent: 'request', text: 'check alpha readme' }, '2026-12-06T15:04:00'),
    msg(305, 'beta-vole', 'readme', ['alpha-lead'], { reply_to: '304', text: 'done' }, '2026-12-06T15:05:00'),
  ];
  const tiedDynamic = goalTies({
    board: [card('r', 'readme')], events: cf, goalStartedAt: START, endedAt: END,
    members: ['lead', 'cedar'], swarm: 'alpha',
    otherSwarms: scoped,
  });
  assert.deepEqual([...tiedDynamic.eventIds].sort((a, b) => a - b), [303, 304, 305]);
  assert.ok(tiedDynamic.birds.some(b => b.handle === 'beta-vole' && b.tie === 'thread'));
});
