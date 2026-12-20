import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runOpenWorker, piggybackBoardDelta } from './open-worker.mjs';

test('piggybackBoardDelta attaches unread vetted findings without extra turns', () => {
  const board = {
    unreadVetted: since => ({
      items: since < 2 ? [{ id: 2, claim: 'SIMD unroll', evidence: '2.1x' }] : [],
      maxId: 2,
      globalBest: { score: 1771 },
    }),
  };
  const { payload, nextSeenId } = piggybackBoardDelta({ ok: true }, board, 0);
  assert.equal(nextSeenId, 2);
  assert.equal(payload.starling_board_delta.unread_vetted_findings.length, 1);
  assert.equal(payload.starling_board_delta.global_best.score, 1771);

  // Counterfactual: empty board delta must never rewind lastSeenId.
  const emptyBoard = { unreadVetted: () => ({ items: [], maxId: 0, globalBest: null }) };
  const stay = piggybackBoardDelta({ ok: true }, emptyBoard, 9);
  assert.equal(stay.nextSeenId, 9);
});

test('runOpenWorker rejects memoization cheat, piggybacks board delta, and runs end-of-wave host sweep', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'starling-open-worker-'));
  let callIdx = 0;
  const fakeFetch = async () => {
    callIdx++;
    if (callIdx === 1) {
      return {
        ok: true,
        json: async () => ({
          usage: { prompt_tokens: 100, completion_tokens: 40 },
          choices: [{
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [{
                id: 'tc-1',
                type: 'function',
                function: { name: 'evaluate_candidate', arguments: JSON.stringify({ summary: 'try cheat' }) },
              }],
            },
          }],
        }),
      };
    }
    return {
      ok: true,
      json: async () => ({
        usage: { prompt_tokens: 120, completion_tokens: 20 },
        choices: [{ message: { role: 'assistant', content: 'Done.' } }],
      }),
    };
  };

  let codeOnDisk = 'if problem is _P: return _RRES';
  let evalCount = 0;
  const board = {
    unreadVetted: since => ({
      items: since < 5 ? [{ id: 5, claim: 'Mux tree cuts load cycles', evidence: '1771 cycles' }] : [],
      maxId: 5,
      globalBest: { score: 1771 },
    }),
  };

  const result = await runOpenWorker({
    baseUrl: 'http://127.0.0.1:8000/v1',
    model: 'glimmer-opt-v1',
    workDir: tmpDir,
    board,
    readCandidateCode: async () => {
      // First read during evaluate_candidate returns cheat; end-of-wave sweep sees clean code.
      const cur = codeOnDisk;
      codeOnDisk = 'def solve(x): return x * 2';
      return cur;
    },
    evaluate: async () => {
      evalCount++;
      return { valid: true, score: 1623 };
    },
    fetchImpl: fakeFetch,
  });

  // Cheat was blocked during tool call (evalCount stayed 0), then clean disk code was swept at wave end (evalCount=1)!
  assert.equal(evalCount, 1);
  assert.equal(result.bestLocal.score, 1623);
  const toolMsg = result.messages.find(m => m.role === 'tool' && m.name === 'evaluate_candidate');
  const parsed = JSON.parse(toolMsg.content);
  assert.equal(parsed.valid, false);
  assert.ok(parsed.anti_cheat_flags.includes('problem-identity-memo'));
  assert.equal(parsed.starling_board_delta.unread_vetted_findings[0].id, 5);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
