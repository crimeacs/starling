// R10: the one notice to a lead whose birds all wait for it (bridge/orchestration.mjs decides when, once per
// spell). It goes to the lead's hcom inbox like every notice. A lead in an Antigravity conversation does not
// read that inbox by itself (`relayIncoming: false` keeps its birds' messages out of the rider's
// conversation), which is how twelve reports stayed unread for 35 minutes (another swarm, 2026-12-06).
//
// Writing the notice into that conversation as well is OFF unless the bridge is started with
// STARLING_LEAD_NUDGE_RELAY=1: it adds a step to a rider's conversation and wakes the lead agent with no rider
// there, and nobody has watched one real delivery yet. With it on, the relay engine sends it (retried, never
// twice, recorded while undelivered) and the receipt carries `relay`, a promise of how that ended
// ('delivered', 'failed' or 'skipped'). The board says "told in its conversation" only once it is 'delivered'.

/** The switch: on only when the variable is exactly "1". */
export function leadNudgeRelayOn(env = process.env) {
  return env?.STARLING_LEAD_NUDGE_RELAY === '1';
}

/**
 * @param send      async message -> hcom's receipt ({ event_id, … }); throws when the send fails
 * @param sessions  () -> the Antigravity bindings by handle ({ conversationId, role, incarnation })
 * @param relay     the relay engine (bridge/agy-relay.mjs): deliver(job) -> promise of its end state
 * @param relayOn   whether the notice is also written into an Antigravity lead's conversation
 * @returns async message -> the receipt, with `relay` when the conversation leg was started
 */
export function createLeadNotice({ send, sessions = () => ({}), relay = null, relayOn = false }) {
  return async function nudgeLeadWhereItReads(message) {
    const receipt = await send(message);
    if (!relayOn || !relay) return receipt;
    const binding = sessions()?.[message.target];
    // Only the lead's own conversation, and only for a message hcom has given an id: the id is the relay's key.
    if (!(binding?.conversationId && binding.role === 'lead' && Number.isInteger(receipt?.event_id))) return receipt;
    const header = `[Starling #${receipt.event_id} thread:${message.thread}] to the lead:`;
    return { ...receipt, relay: relay.deliver({
      key: `${receipt.event_id}:${message.target}`, eventId: receipt.event_id, recipient: message.target, from: message.sender,
      thread: message.thread, intent: message.intent, conversationId: binding.conversationId, incarnation: binding.incarnation,
      title: `Starling: your birds wait (#${receipt.event_id})`, prompt: `${header}\n${message.body}`, marker: header, asLead: true,
    }) };
  };
}
