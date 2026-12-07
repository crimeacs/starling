// R10: where the one notice to a waiting lead goes. Run: node --test bridge/lead-notice.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createLeadNotice, leadNudgeRelayOn } from './lead-notice.mjs';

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
  assert.match(server, /createLeadNotice\(\{ send: sendOrchestrationMessage, sessions: \(\) => loadAgySessions\(\), relay: agyRelay, relayOn: leadNudgeRelayOn\(process\.env\) \}\)/);
  assert.match(server, /nudgeLead: nudgeLeadWhereItReads,/);
  assert.doesNotMatch(server.replace(/^\s*\/\/.*$/gm, ''), /STARLING_LEAD_NUDGE_RELAY/, 'no second reading of the switch in the server');
});

test('switched on: the notice is also written into the lead\'s own conversation, once, as Starling\'s notice to a lead', async () => {
  const { notice, sent, jobs } = parts({ relayOn: true });
  const receipt = await notice(MESSAGE);
  assert.equal(sent.length, 1, 'the hcom inbox gets it either way');
  assert.equal(jobs.length, 1);
  assert.deepEqual(jobs[0], { key: '4711:lead', eventId: 4711, recipient: 'lead', from: 'starling-work', thread: 'essay-lead', intent: 'inform',
    conversationId: 'conv-lead', incarnation: 'i1', title: 'Starling: your birds wait (#4711)',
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
