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
