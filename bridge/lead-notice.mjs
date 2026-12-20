// R10: what Starling tells a lead about its swarm: that its birds all wait for it, and R7's notices (free
// birds, a bird on a prompt, a takeover, an offer that reached nobody). bridge/orchestration.mjs decides when,
// each once. It goes to the lead's hcom inbox like every notice. A lead in an Antigravity conversation does not
// read that inbox by itself (`relayIncoming: false` keeps its birds' messages out of the rider's
// conversation), which is how twelve reports stayed unread for 35 minutes (another swarm, 2026-12-06).
//
// Writing the notice into that conversation as well is OFF unless the bridge is started with
// STARLING_LEAD_NUDGE_RELAY=1: it adds a step to a rider's conversation and wakes the lead agent with no rider
// there, and nobody has watched one real delivery yet. With it on, the relay engine sends it (retried, never
// twice, recorded while undelivered) and the receipt carries `relay`, a promise of how that ended
// ('delivered', 'failed' or 'skipped'). The board says "told in its conversation" only once it is 'delivered'.

/**
 * The text as it is written into a conversation. The free-birds notice (bridge/work-watch.mjs, idleNotice)
 * tells a lead to run `./starling end` when the goal is done. That is right in an inbox a lead reads with
 * its rider there; written into a conversation it would wake a lead agent with nobody there and tell it to
 * end the swarm. There it says to tell the rider.
 */
export function forConversation(body) {
  return String(body ?? '').replace(/If the goal is done, run \.\/starling end --swarm [\w.-]+\. /g, 'If the goal is done, tell the rider. ')
    .replace(/If the goal is done, run \.\/starling end --swarm [\w.-]+\.$/gm, 'If the goal is done, tell the rider.');
}

/** The switch: on only when the variable is exactly "1". */
export function leadNudgeRelayOn(env = process.env) {
  return env?.STARLING_LEAD_NUDGE_RELAY === '1';
}

/**
 * @param send         async message -> hcom's receipt ({ event_id, … }); throws when the send fails
 * @param sessions     () -> the Antigravity bindings by handle ({ conversationId, role, incarnation })
 * @param relay        the relay engine (bridge/agy-relay.mjs): deliver(job) -> promise of its end state
 * @param relayOn      whether the notice is also written into an Antigravity lead's conversation
 * @param formatPrompt optional transform applied to the conversation body after forConversation(body)
 * @returns async message -> the receipt, with `relay` when the conversation leg was started
 */
export function createLeadNotice({ send, sessions = () => ({}), relay = null, relayOn = false, formatPrompt = text => text }) {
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
      ...(binding.projectId ? { projectId: binding.projectId } : {}),
      title: `Starling to the lead (#${receipt.event_id})`, prompt: `${header}\n${formatPrompt(forConversation(message.body))}`, marker: header, asLead: true,
    }) };
  };
}
