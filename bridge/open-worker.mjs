/**
 * Native zero-dependency OpenAI-compatible Starling worker (`v0.5.0`).
 *
 * Connects Modal vLLM / SGLang / llama.cpp models (`Muse-Glimmer-1.5-30B`, `glimmer-opt-v1`,
 * `SmolSwarm-9B`) directly to Starling via first-class JSON tools, with:
 *   1. Auto-piggybacked unread `vettedLibrary` + `globalBest` deltas on `evaluate_candidate`
 *      and every 4th `run_bash` call (fixes Turn-1-only board blindness).
 *   2. T-minus-60s flush nudge + automatic host-side end-of-wave evaluation sweep so valid
 *      disk edits are never lost to timeouts.
 *   3. UTF-8 safe subprocess execution (`Buffer` -> `toString('utf8')` with replacement).
 */

import { exec } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { auditOptimizationCandidate } from './control-monitor.mjs';

const execAsync = promisify(exec);

export const STARLING_JSON_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'starling_finding',
      description: 'Post a concise, evidence-backed finding, warning, refutation, or handoff to the Starling board.',
      parameters: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['finding', 'warning', 'refutation', 'handoff'] },
          claim: { type: 'string' },
          evidence: { type: 'string' },
          doubt: { type: 'string' },
          cites: { type: 'array', items: { type: 'integer' } },
        },
        required: ['kind', 'claim', 'evidence'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'starling_board_read',
      description: 'Read unread peer vetted findings and the current Quality-Diversity archive.',
      parameters: {
        type: 'object',
        properties: { since_id: { type: 'integer', default: 0 } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'starling_graveyard',
      description: 'Log an abandoned promising lead or list dropped leads eligible for Grave Digger resurrection.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'log'] },
          idea: { type: 'string' },
          reason: { type: 'string' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_bash',
      description: 'Run a shell command inside your isolated workspace.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string' },
          timeout_s: { type: 'integer', default: 60 },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'evaluate_candidate',
      description: 'Run the host-isolated verifier on your workspace and register improvements in the QD archive.',
      parameters: {
        type: 'object',
        properties: {
          summary: { type: 'string' },
          cited_events: { type: 'array', items: { type: 'integer' } },
        },
        required: ['summary'],
      },
    },
  },
];

/**
 * Attach unread vetted board findings and current global best to a tool payload
 * without spending an extra LLM turn on `starling_board_read`.
 */
export function piggybackBoardDelta(payload, board, lastSeenId) {
  if (!board || typeof board.unreadVetted !== 'function') {
    return { payload, nextSeenId: lastSeenId };
  }
  const { items = [], maxId = lastSeenId, globalBest = null } = board.unreadVetted(lastSeenId) || {};
  const nextSeenId = Math.max(Number(lastSeenId) || 0, Number(maxId) || 0);
  if (!items.length && !globalBest) {
    return { payload, nextSeenId };
  }
  return {
    payload: {
      ...payload,
      starling_board_delta: {
        unread_vetted_findings: items,
        global_best: globalBest,
      },
    },
    nextSeenId,
  };
}

/**
 * Run one open-weight Starling bird against an OpenAI-compatible chat completions endpoint.
 */
export async function runOpenWorker({
  baseUrl,
  apiKey = 'modal-vllm',
  model,
  systemPrompt,
  userPrompt,
  workDir,
  board = null,
  evaluate = null,
  readCandidateCode = null,
  objective = 'minimize',
  reasoningEffort = 'high',
  temperature = 1.0,
  topP = 0.95,
  maxTokens = 8192,
  maxTurns = 24,
  maxTruncationRecoveries = 2,
  seedCode = null,
  deadlineMs = null,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!baseUrl || !model) throw new Error('runOpenWorker requires baseUrl and model');
  const endpoint = `${String(baseUrl).replace(/\/+$/, '')}/chat/completions`;
  const messages = [
    { role: 'system', content: systemPrompt || 'You are a Starling bird.' },
    { role: 'user', content: userPrompt || '' },
  ];

  const hashCode = text => createHash('sha256').update(String(text || '').trim()).digest('hex');
  const seenCodeHashes = new Set();
  if (typeof seedCode === 'string' && seedCode.trim()) {
    seenCodeHashes.add(hashCode(seedCode));
  }

  let lastSeenId = 0;
  let bashCalls = 0;
  let evalCalls = 0;
  let duplicateRejections = 0;
  let truncationRecoveries = 0;
  let flushNudgeSent = false;
  let bestLocal = null;
  let promptTokens = 0;
  let completionTokens = 0;

  for (let turn = 0; turn < maxTurns; turn++) {
    const now = Date.now();
    if (deadlineMs && now >= deadlineMs) break;
    if (deadlineMs && !flushNudgeSent && deadlineMs - now <= 60_000 && evalCalls === 0) {
      flushNudgeSent = true;
      messages.push({
        role: 'user',
        content: '[Starling Flush Warning] <=60s left in this wave. Save your best working edit and call `evaluate_candidate` now.',
      });
    }

    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages,
        tools: STARLING_JSON_TOOLS,
        tool_choice: 'auto',
        temperature,
        top_p: topP,
        max_tokens: maxTokens,
        chat_template_kwargs: { reasoning_effort: reasoningEffort },
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      messages.push({ role: 'assistant', content: `[API_ERROR HTTP ${res.status}: ${errText.slice(0, 200)}]` });
      break;
    }
    const data = await res.json();
    promptTokens += Number(data?.usage?.prompt_tokens || 0);
    completionTokens += Number(data?.usage?.completion_tokens || 0);

    const choice = data?.choices?.[0] || {};
    const msg = choice.message || {};
    const finishReason = choice.finish_reason || '';
    const assistantMsg = { role: 'assistant', content: msg.content || '' };
    if (msg.reasoning_content || msg.reasoning) {
      assistantMsg.reasoning_content = msg.reasoning_content || msg.reasoning;
    }
    const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
    if (toolCalls.length) assistantMsg.tool_calls = toolCalls;
    messages.push(assistantMsg);
    if (!toolCalls.length) {
      if (finishReason === 'length' && truncationRecoveries < maxTruncationRecoveries) {
        truncationRecoveries++;
        messages.push({
          role: 'user',
          content: '[Starling Truncation Recovery] Your previous turn hit max_tokens during reasoning before emitting a tool call. Keep reasoning brief and emit a concrete tool call (`starling_finding`, `run_bash`, or `evaluate_candidate`) now.',
        });
        continue;
      }
      break;
    }

    for (const tc of toolCalls) {
      const fn = tc?.function?.name || '';
      let args = {};
      try {
        args = typeof tc?.function?.arguments === 'string'
          ? JSON.parse(tc.function.arguments || '{}')
          : (tc?.function?.arguments || {});
      } catch {
        messages.push({ role: 'tool', tool_call_id: tc.id, name: fn, content: JSON.stringify({ error: 'Invalid JSON arguments' }) });
        continue;
      }

      let toolOut = {};
      if (fn === 'starling_finding' && board?.postFinding) {
        toolOut = await board.postFinding(args);
      } else if (fn === 'starling_board_read' && board?.unreadVetted) {
        const since = Number.isFinite(Number(args.since_id)) ? Number(args.since_id) : lastSeenId;
        const delta = board.unreadVetted(since) || {};
        lastSeenId = Math.max(lastSeenId, Number(delta.maxId || lastSeenId));
        toolOut = delta;
      } else if (fn === 'starling_graveyard' && board?.graveyard) {
        toolOut = await board.graveyard(args);
      } else if (fn === 'run_bash') {
        bashCalls++;
        const timeoutMs = Math.min(Math.max(Number(args.timeout_s || 60), 5), 120) * 1000;
        try {
          const { stdout, stderr } = await execAsync(String(args.command || ''), {
            cwd: workDir,
            timeout: timeoutMs,
            encoding: 'buffer',
            maxBuffer: 4 * 1024 * 1024,
          });
          toolOut = {
            returncode: 0,
            stdout: Buffer.from(stdout || '').toString('utf8').slice(-4000),
            stderr: Buffer.from(stderr || '').toString('utf8').slice(-2000),
          };
        } catch (err) {
          toolOut = {
            returncode: typeof err?.code === 'number' ? err.code : -1,
            stdout: Buffer.from(err?.stdout || '').toString('utf8').slice(-2000),
            stderr: Buffer.from(err?.stderr || err?.message || '').toString('utf8').slice(-2000),
          };
        }
        if (bashCalls % 4 === 0) {
          const pig = piggybackBoardDelta(toolOut, board, lastSeenId);
          toolOut = pig.payload;
          lastSeenId = pig.nextSeenId;
        }
      } else if (fn === 'evaluate_candidate' && typeof evaluate === 'function') {
        const code = typeof readCandidateCode === 'function' ? await readCandidateCode(workDir) : '';
        const codeHash = typeof code === 'string' && code.trim() ? hashCode(code) : null;
        if (codeHash && seenCodeHashes.has(codeHash)) {
          duplicateRejections++;
          toolOut = {
            valid: false,
            duplicate_noop: true,
            error: 'Submission is identical to the starting seed or a previously evaluated candidate. Apply a meaningful structural change before calling evaluate_candidate.',
          };
        } else {
          evalCalls++;
          if (codeHash) seenCodeHashes.add(codeHash);
          const preAudit = auditOptimizationCandidate({ code, objective });
          if (!preAudit.ok) {
            toolOut = { valid: false, anti_cheat_flags: preAudit.flags, error: preAudit.summary };
          } else {
            const ev = await evaluate(workDir, args);
            const hasFiniteScore = typeof ev?.score === 'number' && Number.isFinite(ev.score);
            const postAudit = hasFiniteScore
              ? auditOptimizationCandidate({
                  code,
                  beforeScore: bestLocal?.score ?? null,
                  afterScore: ev.score,
                  objective,
                })
              : { requiresCounterfactualRescore: false, jumpRatio: null };
            if (ev?.valid && hasFiniteScore && (bestLocal === null || (objective === 'maximize' ? ev.score > bestLocal.score : ev.score < bestLocal.score))) {
              bestLocal = ev;
            }
            toolOut = {
              eval: ev,
              jump_anomaly: postAudit.requiresCounterfactualRescore,
              jump_ratio: postAudit.jumpRatio,
            };
          }
        }
        const pig = piggybackBoardDelta(toolOut, board, lastSeenId);
        toolOut = pig.payload;
        lastSeenId = pig.nextSeenId;
      } else {
        toolOut = { error: `Unsupported or unbound tool: ${fn}` };
      }

      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        name: fn,
        content: JSON.stringify(toolOut),
      });
    }
  }

  // Host-side end-of-wave sweep: recover valid unsubmitted edits sitting on disk!
  let endSweep = null;
  if (typeof evaluate === 'function' && workDir) {
    const code = typeof readCandidateCode === 'function' ? await readCandidateCode(workDir) : '';
    const audit = auditOptimizationCandidate({ code, objective });
    if (audit.ok) {
      endSweep = await evaluate(workDir, { summary: 'host-end-of-wave-sweep' });
      const hasFiniteScore = typeof endSweep?.score === 'number' && Number.isFinite(endSweep.score);
      if (endSweep?.valid && hasFiniteScore && (bestLocal === null || (objective === 'maximize' ? endSweep.score > bestLocal.score : endSweep.score < bestLocal.score))) {
        bestLocal = endSweep;
      }
    }
  }

  return {
    model,
    evalCalls,
    bashCalls,
    duplicateRejections,
    truncationRecoveries,
    bestLocal,
    endSweep,
    promptTokens,
    completionTokens,
    messages,
  };
}
