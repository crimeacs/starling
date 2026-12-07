// R10: where the one notice to a waiting lead goes. Run: node --test bridge/lead-notice.test.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createLeadNotice, forConversation, leadNudgeRelayOn } from './lead-notice.mjs';
import { runnableSender, runnableText } from './runnable.mjs';
import { leadNudge } from './swarm-quiet.mjs';
import { idleNotice } from './work-watch.mjs';
import { readAntigravityTranscriptActivity } from './native-children-observer.mjs';

const MESSAGE = { target: 'lead', sender: 'starling-work', intent: 'inform', thread: 'essay-lead', body: 'All 6 birds have reported.' };
const LEAD = { conversationId: 'conv-lead', role: 'lead', relayIncoming: false, incarnation: 'i1' };
function parts({ sessions = { lead: LEAD }, relayOn, receipt = { event_id: 4711, delivered_to: ['lead'] }, state = 'delivered' } = {}) {
  const sent = [], jobs = [];
  const notice = createLeadNotice({ send: async message => { sent.push(message); return receipt; }, sessions: () => sessions,
    relay: { deliver: job => { jobs.push(job); return Promise.resolve(state); } }, ...(relayOn === undefined ? {} : { relayOn }) });
  return { notice, sent, jobs };
}

test('the conversation leg is off unless the bridge was started with STARLING_LEAD_NUDGE_RELAY=1', async () => {
  assert.equal(leadNudgeRelayOn({}), false);
  for (const value of ['', '0', 'true', 'yes', ' 1']) assert.equal(leadNudgeRelayOn({ STARLING_LEAD_NUDGE_RELAY: value }), false, JSON.stringify(value));
  assert.equal(leadNudgeRelayOn({ STARLING_LEAD_NUDGE_RELAY: '1' }), true);
  // Off, by default and when said: the notice goes to the hcom inbox and nowhere else, even for a lead that is
  // bound to an Antigravity conversation. The receipt carries no `relay`, so nothing can say "in its conversation".
  for (const relayOn of [undefined, false]) {
    const { notice, sent, jobs } = parts({ relayOn });
    const receipt = await notice(MESSAGE);
    assert.deepEqual([sent, jobs, 'relay' in receipt, receipt.event_id], [[MESSAGE], [], false, 4711]);
  }
  // The live bridge takes the switch from its environment and nowhere else.
  const server = readFileSync(new URL('./live-starling-server.mjs', import.meta.url), 'utf8');
  assert.match(server, /createLeadNotice\(\{ send: sendOrchestrationMessage, sessions: \(\) => loadAgySessions\(\), relay: agyRelay, relayOn: leadNudgeRelayOn\(process\.env\), formatPrompt: body => runnableText\(body, RUNNABLE\) \}\)/);
  assert.match(server, /nudgeLead: nudgeLeadWhereItReads,/);
  assert.doesNotMatch(server.replace(/^\s*\/\/.*$/gm, ''), /STARLING_LEAD_NUDGE_RELAY/, 'no second reading of the switch in the server');
});

test('switched on: the notice is also written into the lead\'s own conversation, once, as Starling\'s notice to a lead', async () => {
  const { notice, sent, jobs } = parts({ relayOn: true });
  const receipt = await notice(MESSAGE);
  assert.equal(sent.length, 1, 'the hcom inbox gets it either way');
  assert.equal(jobs.length, 1);
  assert.deepEqual(jobs[0], { key: '4711:lead', eventId: 4711, recipient: 'lead', from: 'starling-work', thread: 'essay-lead', intent: 'inform',
    conversationId: 'conv-lead', incarnation: 'i1', title: 'Starling to the lead (#4711)',
    prompt: '[Starling #4711 thread:essay-lead] to the lead:\nAll 6 birds have reported.', marker: '[Starling #4711 thread:essay-lead] to the lead:', asLead: true });
  assert.equal(await receipt.relay, 'delivered');
  assert.equal(await (await parts({ relayOn: true, state: 'failed' }).notice(MESSAGE)).relay, 'failed', 'how the relay ended is handed on, not assumed');

  // Counterfactuals, each with the switch on: nothing goes into a conversation that is not the lead's own.
  const never = async (why, options) => {
    const { notice: n, sent: s, jobs: j } = parts({ relayOn: true, ...options });
    const r = await n(MESSAGE);
    assert.deepEqual([s.length, j.length, 'relay' in r], [1, 0, false], why);
  };
  await never('a bird\'s conversation', { sessions: { lead: { ...LEAD, role: 'peer' } } });
  await never('a binding with no role', { sessions: { lead: { conversationId: 'conv-lead' } } });
  await never('a lead with no conversation (Claude Code, Codex, the CLI)', { sessions: {} });
  await never('another handle\'s lead conversation', { sessions: { other: LEAD } });
  await never('a send hcom gave no id', { receipt: { delivered_to: ['lead'] } });
});

test('a failed send is the caller\'s to hear: nothing is relayed and the error is not swallowed', async () => {
  const jobs = [];
  const notice = createLeadNotice({ send: async () => { throw new Error('hcom send failed'); }, sessions: () => ({ lead: LEAD }),
    relay: { deliver: job => { jobs.push(job); return Promise.resolve('delivered'); } }, relayOn: true });
  await assert.rejects(notice(MESSAGE), /hcom send failed/);
  assert.deepEqual(jobs, []);
});

test('the notice in the lead\'s conversation is not a step of the lead\'s: its turn is read by the step before, and so is its last sign of work', async t => {
  const home = mkdtempSync(join(tmpdir(), 'starling-leadnotice-home-'));
  const before = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { process.env.HOME = before; rmSync(home, { recursive: true, force: true }); });
  let n = 0;
  const read = steps => {
    const id = `0000000${++n}-aaaa-bbbb-cccc-000000000000`;
    const dir = join(home, '.gemini', 'antigravity', 'brain', id, '.system_generated', 'logs');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'transcript.jsonl'), steps.map(step => JSON.stringify(step)).join('\n') + '\n');
    const { lastStep, lastStepAt } = readAntigravityTranscriptActivity(id);
    return { lastStep, lastStepAt };
  };
  const at = min => new Date(Date.UTC(2026, 11, 6, 22, min)).toISOString();
  const answer = min => ({ type: 'PLANNER_RESPONSE', content: 'Dispatched four cards.', created_at: at(min) });
  const tool = min => ({ type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command', args: {} }], created_at: at(min) });
  // What the relay writes, as the transcript wraps a system message; the header is the one createLeadNotice makes.
  const { notice, jobs } = parts({ relayOn: true });
  await notice(MESSAGE);
  const starling = min => ({ type: 'SYSTEM_MESSAGE', source: 'SYSTEM_SDK', created_at: at(min),
    content: `The following is a <SYSTEM_MESSAGE> not written by the user.\n${jobs[0].prompt}` });
  const fromBird = min => ({ type: 'SYSTEM_MESSAGE', source: 'SYSTEM_SDK', created_at: at(min), content: 'The following is a <SYSTEM_MESSAGE>.\n[hcom #77 thread:deck intent:ack] from neon:\nCANDIDATE: done.' });

  // The lead had answered and gone quiet; Starling's notice arrived 40 minutes later and nobody answered it.
  assert.deepEqual(read([tool(1), answer(2), starling(42)]), { lastStep: 'answer', lastStepAt: at(2) });
  // Two notices in a row (two spells): still the answer before them.
  assert.deepEqual(read([answer(2), starling(42), starling(55)]), { lastStep: 'answer', lastStepAt: at(2) });
  // A turn that was cut short before the notice is still cut short.
  assert.deepEqual(read([answer(2), tool(5), starling(42)]), { lastStep: 'tool', lastStepAt: at(5) });
  // The lead answered the notice: that is its last step, and a sign of work at that time.
  assert.deepEqual(read([answer(2), starling(42), answer(43)]), { lastStep: 'answer', lastStepAt: at(43) });
  // Counterfactuals: any other message that entered the conversation is input the lead has not read.
  assert.deepEqual(read([answer(2), fromBird(42)]), { lastStep: 'input', lastStepAt: at(42) });
  assert.deepEqual(read([answer(2), { type: 'USER_INPUT', content: 'what is the state?', created_at: at(42) }]), { lastStep: 'input', lastStepAt: at(42) });
  // The rider quoting the header is the rider's input, not Starling's notice.
  assert.deepEqual(read([answer(2), { type: 'USER_INPUT', content: jobs[0].prompt, created_at: at(42) }]).lastStep, 'input');
  // A conversation that holds nothing but the notice has no turn to read.
  assert.deepEqual(read([starling(42)]), { lastStep: null, lastStepAt: null });
  // A swarm left alone for hours with the switch on: more notices than any look-back (osprey #42739, limit 1).
  // The lead's answer before them is still its last step, so the swarm can still end by itself.
  assert.deepEqual(read([tool(1), answer(2), ...Array.from({ length: 60 }, (_, i) => starling(3 + i % 50))]), { lastStep: 'answer', lastStepAt: at(2) });
});

test('written into a conversation, the free-birds notice says "tell the rider", not "run ./starling end"; the inbox copy keeps its line', async () => {
  // The notice as bridge/work-watch.mjs words it today: the rule below must follow that wording.
  const body = idleNotice({ key: 'start', quietFor: 25 * 60000, atLeast: false, free: ['neon', 'jade'], unstarted: [], queue: [],
    cards: [{ id: 'c1', title: 'Speaker notes', lane: 'todo', thread: 'notes', owner: '', why: 'nobody assigned' }] }, { id: 'deck-9.b' });
  assert.match(body, /If the goal is done, run \.\/starling end --swarm deck-9\.b\. /, 'the inbox copy tells a lead how to end the swarm');
  const { notice, sent, jobs } = parts({ relayOn: true });
  await notice({ ...MESSAGE, thread: 'deck-9.b-idle', body });
  assert.equal(sent[0].body, body, 'hcom gets the notice as it is');
  const prompt = jobs[0].prompt;
  assert.doesNotMatch(prompt, /starling end/);
  assert.match(prompt, /If the goal is done, tell the rider\. A swarm nobody works on reads "Finished\?" on the board/);
  assert.equal(prompt, `[Starling #4711 thread:deck-9.b-idle] to the lead:\n${body.replace('run ./starling end --swarm deck-9.b.', 'tell the rider.')}`, 'nothing else changes');
  // A notice without that sentence is written as it is.
  assert.equal(forConversation('All 6 birds have reported.\nRead them and dispatch the next work, or tell the rider.'), 'All 6 birds have reported.\nRead them and dispatch the next work, or tell the rider.');
  assert.equal(forConversation('If the goal is done, run ./starling end --swarm x.'), 'If the goal is done, tell the rider.');

  // Live server composition: `runnableSender` wraps hcom send while `formatPrompt` runs AFTER `forConversation`,
  // so `idleNotice` tells the conversation rider (never `starling end`), and `./runtime/hcom-env.sh` still becomes runnable.
  const opts = { root: '/opt/my tools/starling', cli: '"/opt/my tools/starling/starling"' };
  const inbox = [], relayJobs = [];
  const wired = createLeadNotice({
    send: runnableSender(async message => { inbox.push(message); return { event_id: 4712, delivered_to: ['lead'] }; }, opts),
    sessions: () => ({ lead: LEAD }),
    relay: { deliver: job => { relayJobs.push(job); return Promise.resolve('delivered'); } },
    relayOn: true,
    formatPrompt: text => runnableText(text, opts),
  });
  await wired({ ...MESSAGE, thread: 'deck-9.b-idle', body });
  assert.match(inbox[0].body, /If the goal is done, run "\/opt\/my tools\/starling\/starling" end --swarm deck-9\.b\./);
  assert.doesNotMatch(relayJobs[0].prompt, /starling end/);
  assert.match(relayJobs[0].prompt, /If the goal is done, tell the rider\./);

  const quietBody = leadNudge({ line: 'Waiting for lead · 1 report', idleMs: 600000, endsInMs: 1000,
    lead: { reports: 1, newest: 6, oldest: { id: 5, from: 'soda', thread: 'toggle', at: Date.parse('2026-12-07T01:00:00Z'), text: 'Done.' } } }, { id: 'deck-9.b' });
  await wired({ ...MESSAGE, thread: 'deck-9.b-lead', body: quietBody });
  assert.ok(relayJobs[1].prompt.includes('"/opt/my tools/starling/runtime/hcom-env.sh" hcom events'), relayJobs[1].prompt);
  assert.doesNotMatch(relayJobs[1].prompt, /\.\/runtime\/hcom-env\.sh/);
});
