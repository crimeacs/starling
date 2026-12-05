// A bird's step ticks, firsts and last step (stage.agents[i].ticks / firsts / lastStepAt).
// Run: node bridge/agent-steps.test.mjs
import assert from 'node:assert/strict';
import { agentSteps, beatFirsts, spawnFirsts, stepOf, swarmFirsts, TICKS_KEPT } from './agent-steps.mjs';

const T0 = Date.parse('2026-12-05T03:00:00Z');
const at = min => new Date(T0 + min * 60000).toISOString();
const st = (id, min, context, detail, status = 'active') => ({ id, ts: at(min), data: { status, context, ...(detail ? { detail } : {}) } });

// 1. Kinds from hcom's tool context (and the command for Bash).
{
  const kind = (context, detail) => stepOf({ status: 'active', context, detail })?.kind;
  assert.equal(kind('tool:Edit'), 'edit');
  assert.equal(kind('tool:apply_patch'), 'edit');
  assert.equal(kind('tool:Grep'), 'search');
  assert.equal(kind('tool:Bash', './starling verify > out.txt'), 'test');
  assert.equal(kind('tool:Bash', 'cd x && node adapter/card-text.test.mjs'), 'test');
  assert.equal(kind('tool:Bash', 'git add a && git commit -q -F -'), 'commit');
  assert.equal(kind('tool:Bash', './runtime/hcom-env.sh hcom send @lead -- hi'), 'post');
  assert.equal(kind('tool:send'), 'post');
  assert.equal(stepOf({ status: 'active', context: 'tool:send' }).label, 'sent a message');
  assert.equal(kind('tool:Bash', 'ls -la'), 'tool');
  assert.equal(stepOf({ status: 'active', context: 'tool_failed:Bash', detail: 'npm test' }).label, 'failed · Bash: npm test');
  // Not the bird's own step: a delivered message, a prompt, an idle status.
  assert.equal(stepOf({ status: 'active', context: 'deliver:lead' }), null);
  assert.equal(stepOf({ status: 'active', context: 'prompt' }), null);
  assert.equal(stepOf({ status: 'listening', context: '' }), null);
}

// 2. Ticks newest first with hcom ids; firsts count from the goal start; lastStepAt.
{
  const statuses = [
    st(10, -5, 'tool:Edit', 'old.mjs'), st(11, 1, 'deliver:lead'), st(12, 2, 'tool:Grep', 'needle'),
    st(13, 3, 'tool:Edit', 'a.mjs'), st(14, 4, 'tool:Bash', 'node x.test.mjs'), st(15, 5, 'tool:Edit', 'b.mjs'),
    st(16, 6, '', '', 'listening'), st(17, 7, 'tool:Bash', 'git commit -m y'),
  ];
  const steps = agentSteps(statuses, { startedAt: at(0) });
  assert.deepEqual(steps.ticks.map(t => [t.id, t.kind]), [[17, 'commit'], [15, 'edit'], [14, 'test'], [13, 'edit'], [12, 'search'], [10, 'edit']]);
  assert.deepEqual(steps.ticks[1], { id: 15, at: at(5), kind: 'edit', label: 'Edit: b.mjs' });
  assert.deepEqual(steps.firsts, [{ id: 12, at: at(2), kind: 'tool:search' }, { id: 13, at: at(3), kind: 'tool:edit' },
    { id: 14, at: at(4), kind: 'tool:test' }, { id: 17, at: at(7), kind: 'commit' }], 'the pre-goal edit #10 is not this goal\'s first edit');
  assert.equal(steps.lastStepAt, at(7));
}

// 3. Only the last 20 ticks; a bird with no tool statuses steps by posting; none at all -> null.
{
  const many = Array.from({ length: 30 }, (_, i) => st(100 + i, i, 'tool:Bash', `step ${i}`));
  const steps = agentSteps(many, { startedAt: at(0) });
  assert.equal(TICKS_KEPT, 20);
  assert.equal(steps.ticks.length, 20);
  assert.equal(steps.ticks[0].id, 129);
  assert.deepEqual(steps.firsts, [], 'a generic tool call is not a first moment');
  const agy = agentSteps([st(1, 0, 'deliver:lead')], { messages: [{ id: 5, ts: at(1) }, { id: 9, ts: at(3) }], startedAt: at(0) });
  assert.deepEqual(agy.ticks.map(t => [t.id, t.kind]), [[9, 'post'], [5, 'post']]);
  assert.equal(agy.lastStepAt, at(3));
  assert.equal(agentSteps([st(1, 0, 'deliver:lead')]), null);
}

// 4. Swarm-scoped firsts (visual-language.md §8): each kind once in the swarm, on the bird that
//    did it first; message kinds come from the board's beats; spawn only with a named launcher.
{
  const times = new Map([[40, at(4)], [41, at(5)], [42, at(6)], [43, at(7)], [44, at(8)], [45, at(9)]]);
  const beats = [
    { seq: 40, fromId: 'q/kazu', beatKind: 'handoff' }, { seq: 41, fromId: 'q/movu', beatKind: 'handoff' },
    { seq: 42, fromId: 'q/lead', beatKind: 'verified' }, { seq: 43, fromId: 'q/lana', beatKind: 'help' },
    { seq: 44, fromId: 'q/lead', beatKind: 'dispatch' }, { seq: 45, fromId: 'q/lead', beatKind: 'sync' },
  ];
  const fromBeats = beatFirsts(beats, { atOf: seq => times.get(seq), textOf: seq => seq === 44 ? 'REDELEGATE: @kazu -> @movu\nretry' : '' });
  assert.deepEqual(fromBeats.map(c => [c.agentId, c.kind]),
    [['q/kazu', 'handoff'], ['q/movu', 'handoff'], ['q/lead', 'judge'], ['q/lana', 'ask'], ['q/lead', 'redelegate']], 'a plain dispatch or sync is no first');
  const ids = new Map([['lead', 'q/lead'], ['movu', 'q/movu']]);
  const life = [
    { id: 30, ts: at(1), data: { action: 'batch_launched', by: 'user', launched: 1, instances: ['kazu'] } },
    { id: 31, ts: at(2), data: { action: 'batch_launched', by: 'lead', launched: 1, instances: ['movu'] } },
    { id: 32, ts: at(3), data: { action: 'created', is_subagent: true, parent_name: 'movu' } },
    { id: 33, ts: at(3), data: { action: 'batch_launched', by: 'lead', launched: 0, failed: 1 } },
  ];
  assert.deepEqual(spawnFirsts(life, ids).map(c => [c.agentId, c.id]), [['q/lead', 31], ['q/movu', 32]], '"user" names no bird: not guessed');
  const steps = [{ agentId: 'q/movu', id: 20, at: at(-1), kind: 'tool:edit' }, { agentId: 'q/kazu', id: 25, at: at(1), kind: 'tool:edit' },
    { agentId: 'q/movu', id: 26, at: at(2), kind: 'tool:test' }];
  const firsts = swarmFirsts([...steps, ...fromBeats, ...spawnFirsts(life, ids)], { startedAt: at(0) });
  assert.deepEqual(Object.fromEntries([...firsts].map(([id, list]) => [id, list.map(f => f.kind)])), {
    'q/kazu': ['tool:edit', 'handoff'], 'q/lead': ['spawn', 'judge', 'redelegate'], 'q/movu': ['tool:test'], 'q/lana': ['ask'],
  }, 'one of each kind in the swarm; movu\'s pre-goal edit and second handoff and second spawn are not firsts');
  assert.deepEqual(firsts.get('q/kazu')[0], { id: 25, at: at(1), kind: 'tool:edit' });
}

console.log('AGENT_STEPS_OK');
