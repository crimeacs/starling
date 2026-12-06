import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { antigravityTrajectoryCapacity } from './swarm-capacity.mjs';

const rpc = '/exa.language_server_pb.LanguageServerService/StreamAgentStateUpdates';
const maxBytes = 2 * 1024 * 1024;
const validPort = port => Number.isInteger(port) && port > 0 && port <= 65535;

function* localEndpoints({ lsAddress, csrfToken }, hubDir) {
  const configured = /^(?:localhost|127\.0\.0\.1|\[::1\]):(\d+)$/.exec(lsAddress || '');
  const port = Number(configured?.[1]);
  if (validPort(port) && csrfToken) yield { address: lsAddress, csrfToken };

  // The exported language server address can go stale when the native app restarts.
  let files;
  try { files = readdirSync(hubDir); } catch { return; }
  for (const file of files.filter(name => /^hub_\d+\.json$/.test(name))) {
    try {
      const hub = JSON.parse(readFileSync(join(hubDir, file), 'utf8'));
      if (!validPort(hub.httpPort) || !Number.isInteger(hub.pid) || hub.pid <= 1 || !hub.csrfToken) continue;
      if (hub.httpPort === port && hub.csrfToken === csrfToken) continue;
      try { process.kill(hub.pid, 0); } catch (error) { if (error.code !== 'EPERM') continue; }
      yield { address: `127.0.0.1:${hub.httpPort}`, csrfToken: hub.csrfToken };
    } catch { /* The daemon can rewrite or remove its descriptor during a restart. */ }
  }
}

async function readTrajectory(response) {
  const reader = response.body?.getReader();
  if (!reader) return null;
  let buffer = Buffer.alloc(0);
  let bytes = 0;
  try {
    if (!response.ok) return null;
    while (bytes < maxBytes) {
      const { value, done } = await reader.read();
      if (done || (bytes += value.length) > maxBytes) return null;
      buffer = Buffer.concat([buffer, value]);
      while (buffer.length >= 5) {
        const end = 5 + buffer.readUInt32BE(1);
        // The provider returns an uncompressed Connect message followed by stream updates.
        if (buffer[0] !== 0 || end > maxBytes) return null;
        if (buffer.length < end) break;
        const { update } = JSON.parse(buffer.toString('utf8', 5, end));
        if (update?.mainTrajectoryUpdate) return update;
        buffer = buffer.subarray(end);
      }
    }
    return null;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export async function readAntigravityTrajectoryCapacity(conversationId, credentials, {
  hubDir = join(homedir(), '.gemini', 'antigravity', 'daemon'),
} = {}) {
  const json = Buffer.from(JSON.stringify({ conversationId }));
  const body = Buffer.alloc(5 + json.length);
  body.writeUInt32BE(json.length, 1);
  json.copy(body, 5);
  const signal = AbortSignal.timeout(1400);
  for (const { address, csrfToken } of localEndpoints(credentials, hubDir)) {
    if (signal.aborted) break;
    try {
      const response = await fetch(`http://${address}${rpc}`, {
        method: 'POST', signal, redirect: 'error', body,
        headers: { 'Content-Type': 'application/connect+json', 'x-codeium-csrf-token': csrfToken },
      });
      const update = await readTrajectory(response);
      if (update?.conversationId === conversationId) return antigravityTrajectoryCapacity(update);
    } catch { /* Try the next live local endpoint within the same deadline. */ }
  }
  return null;
}

// R7: did a relayed message reach the conversation? A message sent with `agentapi send-message` becomes a
// system-message step whose text starts with the relay's header ("[hcom #27039 thread:… intent:…] from x:"),
// or, while the conversation is busy, an entry of pendingAgentMessages whose stepPayload (base64 protobuf)
// carries the same text. The state frame of a long conversation is tens of megabytes (20 MB for 206 steps:
// under 1 s at a load average of 35, over 10 s when the machine was saturated), so it is searched as bytes,
// never parsed, and given 20 s.
const scanMaxBytes = 96 * 1024 * 1024;
const payloadKey = Buffer.from('"stepPayload":"');
// "The message is not there" is only said of a conversation that states it is idle. While a turn runs, a
// message that did arrive waits in a queue, and the shape of that queue was never observed on a real
// conversation (it is taken from a note of 2026-12-04): a queued message this reader fails to recognise
// would be sent a second time. So a busy conversation, or one that states no run status, answers 'busy'
// and nothing is sent. Read from two real conversations on 2026-12-06: the state frame states its status
// once, unescaped, 123 bytes in ("status":"CASCADE_RUN_STATUS_IDLE"); text inside a message is escaped.
const statusKey = Buffer.from('"status":"CASCADE_RUN_STATUS_');
const idleValue = Buffer.from('IDLE"');

/** 'idle' when every run status the frame states is IDLE, 'busy' when one is anything else, null when it states none. */
function runStatus(body) {
  let seen = null;
  for (let at = body.indexOf(statusKey); at !== -1; at = body.indexOf(statusKey, at + 1)) {
    const from = at + statusKey.length;
    if (body.compare(idleValue, 0, idleValue.length, from, from + idleValue.length) !== 0) return 'busy';
    seen = 'idle';
  }
  return seen;
}

function frameHolds(body, needle, plain) {
  if (body.includes(needle)) return true;
  for (let at = body.indexOf(payloadKey); at !== -1; at = body.indexOf(payloadKey, at + 1)) {
    const end = body.indexOf(0x22, at + payloadKey.length);
    if (end === -1) break;
    if (Buffer.from(body.toString('latin1', at + payloadKey.length, end), 'base64').includes(plain)) return true;
  }
  return false;
}

async function scanForMessage(reader, { conversationId, needle, plain, settleMs, maxBytes }) {
  const idField = Buffer.from(`"conversationId":${JSON.stringify(conversationId)}`);
  let pending = [];
  let size = 0;
  let settled = null;
  let sawState = false;
  let status = null;
  // Its whole state was read and the message is not in it: 'absent' if the conversation is idle, 'busy' if not.
  const missing = () => (status === 'idle' ? 'absent' : 'busy');
  for (;;) {
    let step;
    if (sawState) {
      // The state frame is in: what is queued behind a running turn comes with it or right after it.
      let timer;
      step = await Promise.race([reader.read(), new Promise(resolve => { timer = setTimeout(() => resolve({ quiet: true }), Math.max(0, settled - Date.now())); })]);
      clearTimeout(timer);
      if (step.quiet) return missing();
    } else step = await reader.read();
    if (step.done) return sawState ? missing() : 'unknown';
    pending.push(Buffer.from(step.value));
    size += step.value.length;
    for (;;) {
      if (size < 5) break;
      if (pending[0].length < 5) pending = [Buffer.concat(pending)];
      const end = 5 + pending[0].readUInt32BE(1);
      // A compressed frame or one past the limit cannot be searched; an end-of-stream frame has no state.
      if (pending[0][0] !== 0 || end > maxBytes) return sawState ? missing() : 'unknown';
      if (size < end) break;
      const buffer = pending.length > 1 ? Buffer.concat(pending) : pending[0];
      const body = buffer.subarray(5, end);
      if (frameHolds(body, needle, plain)) return 'present';
      // Any frame of this conversation may state its run status; once it is busy it stays busy for this read.
      if (status !== 'busy' && body.includes(idField)) status = runStatus(body) || status;
      if (body.includes('"mainTrajectoryUpdate"') && body.includes(idField)) {
        // A queue this reader cannot open proves nothing about what is in it.
        if (body.includes('"pendingAgentMessages":[{') && !body.includes(payloadKey)) return 'unknown';
        sawState = true;
        settled = Date.now() + settleMs;
      }
      pending = buffer.length > end ? [buffer.subarray(end)] : [];
      size = buffer.length - end;
    }
  }
}

/**
 * Read-only. 'present': the conversation holds a message starting with `marker`. 'absent': its whole state
 * was read, it is idle and it does not. 'busy': its state was read and does not hold the message, but a turn
 * is running (or the state does not say), so the message may be waiting where this reader cannot see it.
 * 'unknown': the conversation could not be read inside `timeoutMs`.
 */
export async function findRelayedMessage(conversationId, credentials, marker, {
  hubDir = join(homedir(), '.gemini', 'antigravity', 'daemon'), timeoutMs = 20000, settleMs = 300, maxBytes = scanMaxBytes,
} = {}) {
  if (!conversationId || !marker) return 'unknown';
  const plain = Buffer.from(marker);
  const needle = Buffer.from(JSON.stringify(marker).slice(1, -1));
  const json = Buffer.from(JSON.stringify({ conversationId }));
  const body = Buffer.alloc(5 + json.length);
  body.writeUInt32BE(json.length, 1);
  json.copy(body, 5);
  const signal = AbortSignal.timeout(timeoutMs);
  for (const { address, csrfToken } of localEndpoints(credentials || {}, hubDir)) {
    if (signal.aborted) break;
    let reader;
    try {
      const response = await fetch(`http://${address}${rpc}`, {
        method: 'POST', signal, redirect: 'error', body,
        headers: { 'Content-Type': 'application/connect+json', 'x-codeium-csrf-token': csrfToken },
      });
      reader = response.body?.getReader();
      if (!response.ok || !reader) continue;
      const answer = await scanForMessage(reader, { conversationId, needle, plain, settleMs, maxBytes });
      if (answer !== 'unknown') return answer;
    } catch { /* Try the next live local endpoint within the same deadline. */ } finally {
      await reader?.cancel().catch(() => {});
    }
  }
  return 'unknown';
}
