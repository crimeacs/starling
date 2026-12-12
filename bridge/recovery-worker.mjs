// Bounded, noninteractive calls for independent repair proposals. Only the verifier
// decides what to keep. Provider output never becomes a shell command.
import { spawn } from 'node:child_process';

export const providers = Object.freeze({ codex: 'gpt-6.2-sol', claude: 'claude-opus-5-5' });

export function runBounded(command, args, { cwd, env = process.env, input = '', timeoutMs, signal }) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) throw new Error('Recovery deadline reached');
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const detached = process.platform !== 'win32';
    const child = spawn(command, args, { cwd, env, detached, windowsHide: true, stdio: 'pipe' });
    const out = [], err = [];
    let bytes = 0, settled = false;
    function cleanup() {
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    }
    function stop(reason) {
      if (settled) return;
      cleanup();
      if (child.pid) {
        try {
          if (detached) process.kill(-child.pid, 'SIGKILL');
          else child.kill('SIGKILL');
        } catch (error) {
          if (error.code !== 'ESRCH') child.kill('SIGKILL');
        }
      }
      // An escaped grandchild can hold inherited pipes open indefinitely.
      for (const stream of [child.stdin, child.stdout, child.stderr]) stream.destroy();
      child.unref();
      reject(reason);
    }
    const cancel = () => stop(new Error('Recovery interrupted'));
    const timer = setTimeout(() => stop(new Error('Recovery process timed out')), timeoutMs);
    signal?.addEventListener('abort', cancel, { once: true });
    child.on('error', stop);
    for (const [stream, chunks] of [[child.stdout, out], [child.stderr, err]]) {
      stream.on('error', stop);
      stream.on('data', data => {
        bytes += data.length;
        if (bytes > 8 * 1024 * 1024) stop(new Error('Recovery output exceeded 8 MiB'));
        else chunks.push(data);
      });
    }
    child.once('close', code => {
      if (settled) return;
      cleanup();
      resolve({ code, stdout: Buffer.concat(out).toString(), stderr: Buffer.concat(err).toString() });
    });
    child.stdin.on('error', e => { if (e.code !== 'EPIPE') stop(e); });
    child.stdin.end(input);
  });
}

function amount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function parseWorkerResult(provider, { code, stdout, stderr }) {
  if (code !== 0) {
    const limited = /429|usage limit|rate.limit|quota exceeded/i.test(stderr + stdout);
    throw new Error(provider + (limited ? ' capacity unavailable' : ' exited unsuccessfully (' + code + ')'));
  }
  if (provider === 'claude') {
    const response = JSON.parse(stdout);
    if (response.is_error || response.type !== 'result' || typeof response.result !== 'string') {
      throw new Error('Claude did not return a completed answer');
    }
    const usage = response.usage ?? {};
    return {
      text: response.result, sessionId: response.session_id,
      costUsd: Number.isFinite(response.total_cost_usd) && response.total_cost_usd >= 0 ? response.total_cost_usd : null,
      tokens: { input: amount(usage.input_tokens), cacheRead: amount(usage.cache_read_input_tokens),
        cacheWrite: amount(usage.cache_creation_input_tokens), output: amount(usage.output_tokens) },
    };
  }
  const events = stdout.trim().split('\n').map(line => JSON.parse(line));
  if (events.some(e => e.item && !['agent_message', 'reasoning'].includes(e.item.type))) {
    throw new Error('Codex reported a tool call or unsupported item');
  }
  const message = events.findLast(e => e.type === 'item.completed' && e.item?.type === 'agent_message');
  const completion = events.findLast(e => e.type === 'turn.completed');
  if (!message || !completion || events.some(e => e.type === 'turn.failed')) {
    throw new Error('Codex did not return a completed answer');
  }
  const usage = completion.usage ?? {};
  const input = amount(usage.input_tokens), cacheRead = amount(usage.cached_input_tokens);
  const cacheWrite = amount(usage.cache_write_input_tokens);
  return {
    text: message.item.text, sessionId: events.find(e => e.type === 'thread.started')?.thread_id,
    costUsd: null,
    tokens: { input: input === null || cacheRead === null ? null : Math.max(0, input - cacheRead - (cacheWrite ?? 0)),
      cacheRead, cacheWrite, output: amount(usage.output_tokens) },
  };
}

export async function propose({ provider, prompt, cwd, timeoutMs, env, signal, sessionId, persist = false }) {
  const model = providers[provider];
  if (!Object.hasOwn(providers, provider)) throw new Error('Unknown recovery provider');
  if (sessionId && (provider !== 'codex' || !/^[a-f0-9-]{36}$/i.test(sessionId))) {
    throw new Error('Invalid Codex session');
  }
  const args = provider === 'claude' ?
    ['-p', '--model', model, '--effort', 'high', '--no-session-persistence', '--permission-mode', 'dontAsk',
      '--tools', '', '--strict-mcp-config', '--output-format', 'json'] :
    ['exec', ...(sessionId ? ['resume'] : persist ? [] : ['--ephemeral']), '-m', model,
      '--json', '--skip-git-repo-check', '--ignore-user-config', '--ignore-rules', '-c', 'features.hooks=false', '-c', 'model_reasoning_effort="high"',
      '-c', 'features.shell_tool=false', '-c', 'agents.enabled=false', '-c', 'sandbox_mode="read-only"', '-c', 'approval_policy="never"',
      '-c', 'web_search="disabled"', '-c', 'features.apps=false', '-c', 'features.plugins=false',
      '-c', 'features.memories=false', '-c', 'check_for_update_on_startup=false',
      ...(sessionId ? [sessionId] : []), '-'];
  const res = await runBounded(provider, args, { cwd, env, input: prompt, timeoutMs, signal });
  return parseWorkerResult(provider, res);
}
