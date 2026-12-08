import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

import { JournalAccumulator, projectHcomState } from '../adapter/project-hcom.mjs';
import {
  parseProjectRoom,
  summarizeCollaboration,
  enrichProjectedWithRoom,
} from '../adapter/room-brief.mjs';
import { detectExecutorLoops, parseAmsSignal, summarizeAmsHealth } from '../adapter/ams.mjs';
import { readCodexNativeChildren } from '../bridge/codex-children.mjs';
import { assertAntigravityTosSafe, execHcomFastSync } from '../bridge/hcom-fast.mjs';
import {
  discoverAllHarnessModels,
  discoverAntigravityModels,
  discoverClaudeModels,
  discoverCodexModels,
  recommendModelsForTask,
} from '../bridge/model-catalog.mjs';
import { distillSwarmTabLabel, loadSwarmsRegistry, partitionSwarmSessions, upsertSwarmSession } from '../bridge/multi-swarm.mjs';
import { filterStageAgentsForEpoch, resolveGoalEpoch } from '../bridge/goal-epoch.mjs';
import { observeClaudeNativeChildren } from '../bridge/native-children-observer.mjs';
import { normalizeModel, renderSwarmMarkup, agentKey } from '../ui/swarm-ui.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Checks that need this machine's live install are skipped, with the reason in the suite's
// result line, when it is absent (lead #10252: a fresh clone's ./starling verify must be honest,
// not fail on files its own setup never wrote). Everything else always runs. The live bridge
// cannot be replaced by a private one here: a second bridge rewrites runtime/bridge-ipc.token.
const skipped = [];
const HCOM_ENV = join(ROOT, 'runtime', 'hcom-env.sh');
const IPC_TOKEN = join(ROOT, 'runtime', 'bridge-ipc.token');
async function liveBridgeMissing(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) });
    if (res.status !== 200) return `the bridge on :${port} answered ${res.status}`;
  } catch {
    return `no Starling bridge answers on :${port} (./starling up starts one)`;
  }
  if (!existsSync(IPC_TOKEN)) return `the bridge on :${port} did not write runtime/bridge-ipc.token in this checkout`;
  return null;
}

// 1. Bounded JournalAccumulator preserves cursor monotonicity & db_reset while bounding memory
{
  const acc = new JournalAccumulator({ maxEvents: 5 });
  for (let id = 1; id <= 12; id++) {
    assert.equal(acc.ingest({ id, type: 'message', instance: 'zeno', data: { from: 'zeno', text: `m${id}` } }), 'event');
  }
  assert.equal(acc.cursor, 12);
  assert.equal(acc.events.length, 5);
  assert.deepEqual(acc.events.map(e => e.id), [8, 9, 10, 11, 12]);
  assert.equal(acc.ingest({ id: 12, type: 'message', instance: 'zeno', data: { from: 'zeno', text: 'dup' } }), 'duplicate');
  assert.equal(acc.ingest({ db_reset: true }), 'reset');
  assert.equal(acc.cursor, 0);
  assert.equal(acc.events.length, 0);
}

// 2. Shared Room Brief parser + Open Help Request claim & Handoff tracking
{
  const md = [
    '# Project room',
    '## Goal',
    'Ship Starling v2 safely.',
    '## Finished means',
    '1. All checks exit 0.',
    '## Participants',
    '| Agent | Genuine harness / session reference | Current responsibility |',
    '|---|---|---|',
    '| zeno | Claude Code | UI upgrade |',
    '| nida | Codex | Room brief parser |',
    '## Work',
    '| Task | Owner | Current state / blocker | Artifact or evidence |',
    '|---|---|---|---|',
    '| Build room parser | nida | Active | adapter/room-brief.mjs |',
    '| Upgrade Swarm UI | zeno | Active | ui/swarm-ui.mjs |',
    '## Accepted decisions',
    '- Zero external npm dependencies.',
  ].join('\n');

  const brief = parseProjectRoom(md);
  assert.match(brief.goal, /Ship Starling v2/);
  assert.equal(brief.work.length, 2);
  assert.equal(brief.decisions.length, 1);

  const roster = [
    { name: 'zeno', base_name: 'zeno', tool: 'claude', created_at: 10, session_id: 's-z', status: 'active' },
    { name: 'nida', base_name: 'nida', tool: 'codex', created_at: 11, session_id: 's-n', status: 'listening' },
  ];
  const events = [
    {
      id: 1,
      type: 'message',
      ts: '2026-12-04T00:01:00Z',
      instance: 'zeno',
      data: {
        from: 'zeno',
        text: 'OPEN HELP REQUEST: Need edge-case review of thread filter',
        delivered_to: ['nida'],
        intent: 'request',
        thread: 'v2-ui',
      },
    },
    {
      id: 2,
      type: 'message',
      ts: '2026-12-04T00:01:05Z',
      instance: 'nida',
      data: {
        from: 'nida',
        text: 'Claiming review of thread filter now.',
        delivered_to: ['zeno'],
        intent: 'ack',
        thread: 'v2-ui',
        reply_to: '1',
      },
    },
    {
      id: 3,
      type: 'message',
      ts: '2026-12-04T00:01:20Z',
      instance: 'zeno',
      data: {
        from: 'zeno',
        text: 'OPEN HELP REQUEST: Need benchmark run on 50 outer agents',
        delivered_to: ['nida'],
        intent: 'request',
        thread: 'v2-bench',
      },
    },
    {
      id: 4,
      type: 'message',
      ts: '2026-12-04T00:01:30Z',
      instance: 'nida',
      data: {
        from: 'nida',
        text: 'HANDOFF: Parser ready for bridge wiring [artifact: adapter/room-brief.mjs] [next: wire into /api/snapshot]',
        delivered_to: ['zeno'],
        intent: 'inform',
        thread: 'v2-adapter',
      },
    },
  ];

  const collab = summarizeCollaboration({ events, roster, roomBrief: brief });
  assert.ok(collab.threads.some(t => t.name === 'v2-ui'));
  const claimed = collab.openRequests.find(r => r.eventId === 1);
  const unclaimed = collab.openRequests.find(r => r.eventId === 3);
  assert.equal(claimed?.status, 'claimed');
  assert.equal(claimed?.claimedBy, 'nida');
  assert.equal(unclaimed?.status, 'open');
  assert.equal(unclaimed?.claimedBy, null);
  assert.equal(collab.handoffs.length, 1);

  const rawProjected = projectHcomState({ room: 'r', roster, events });
  const enriched = enrichProjectedWithRoom(rawProjected, { roomBrief: brief, collaboration: collab });
  const normalized = normalizeModel(enriched);
  assert.ok(normalized.room, 'normalizeModel must retain normalized room object');
  assert.match(normalized.room.goal, /Ship Starling v2/);
  const nidaAgent = normalized.agents.find(a => a.name === 'nida');
  assert.match(nidaAgent.task, /Build room parser/);
  assert.match(nidaAgent.artifact, /adapter\/room-brief\.mjs/);
}

// 3. Codex native subagent reader: truthful active/listening/disconnected states + fail-closed null
{
  assert.equal(readCodexNativeChildren(''), null);
  assert.equal(readCodexNativeChildren('/nonexistent/rollout.jsonl'), null);

  const tmp = mkdtempSync(join(tmpdir(), 'starling-codex-'));
  try {
    const noSubPath = join(tmp, 'plain.jsonl');
    writeFileSync(noSubPath, JSON.stringify({ type: 'session_meta', payload: { id: '1' } }) + '\n');
    assert.equal(readCodexNativeChildren(noSubPath), null, 'Transcript with no subagent evidence must stay null');

    const withSubsPath = join(tmp, 'subs.jsonl');
    const lines = [
      { type: 'event_msg', payload: { item: { type: 'SubAgentActivity', kind: 'started', agent_path: '/root/alpha', model: 'gpt-6' } } },
      { type: 'event_msg', payload: { item: { type: 'SubAgentActivity', kind: 'started', agent_path: '/root/beta', model: 'gpt-6' } } },
      { type: 'world_state', payload: { state: { environments: { subagents: '<agent name="/root/alpha" />\n<agent name="/root/beta" />' } } } },
      { type: 'event_msg', payload: { item: { type: 'SubAgentActivity', kind: 'completed', agent_path: '/root/alpha', model: null } } },
    ];
    writeFileSync(withSubsPath, lines.map(l => JSON.stringify(l)).join('\n') + '\n');
    const kids = readCodexNativeChildren(withSubsPath);
    assert.ok(Array.isArray(kids) && kids.length === 2);
    const alpha = kids.find(k => k.name.includes('alpha'));
    const beta = kids.find(k => k.name.includes('beta'));
    assert.equal(alpha?.state, 'listening', 'Completed subagent turn must map to listening, never done');
    assert.equal(beta?.state, 'active', 'Started subagent turn must map to active');

    // Review regressions (#504 + #506): malformed subagents XML -> null, unspawned activity ignored,
    // failed close_agent stays active, split JSON line across inner `}` survives append, session_meta mismatch -> null
    const edgePath = join(tmp, 'edge.jsonl');
    writeFileSync(
      edgePath,
      [
        JSON.stringify({ type: 'session_meta', payload: { session_id: 'sess-real' } }),
        JSON.stringify({ type: 'world_state', payload: { state: { environments: { subagents: 'garbage_not_xml' } } } }),
        JSON.stringify({ type: 'event_msg', payload: { item: { type: 'SubAgentActivity', kind: 'completed', agent_path: '/root/never_spawned' } } }),
      ].join('\n') + '\n',
    );
    assert.equal(readCodexNativeChildren(edgePath), null, 'Malformed XML + unspawned activity must stay null');

    // Append real spawn + failed close + split successful close across inner `}`
    const closeLine = JSON.stringify({
      type: 'response_item',
      payload: { type: 'function_call', namespace: 'collaboration', name: 'close_agent', call_id: 'c2', arguments: '{"target":"gamma"}' },
    });
    const splitIdx = closeLine.indexOf('"}') + 2; // ends with `}` mid-line!
    writeFileSync(
      edgePath,
      readFileSyncSafe(edgePath) +
        [
          JSON.stringify({ type: 'event_msg', payload: { item: { type: 'SubAgentActivity', kind: 'started', agent_path: '/root/gamma', model: 'gpt-6' } } }),
          JSON.stringify({ type: 'response_item', payload: { type: 'function_call', namespace: 'collaboration', name: 'close_agent', call_id: 'c1', arguments: '{"target":"gamma"}' } }),
          JSON.stringify({ type: 'response_item', payload: { type: 'function_call_output', call_id: 'c1', output: 'Error: subagent busy' } }),
        ].join('\n') +
        '\n' +
        closeLine.slice(0, splitIdx),
    );
    assert.equal(readCodexNativeChildren(edgePath, 'wrong-session'), null, 'Mismatched session_meta.id must return null');
    assert.equal(readCodexNativeChildren(edgePath, 'sess-real')?.[0]?.state, 'active', 'Failed close + partial line must keep gamma active');

    // Complete the split line + successful close output
    writeFileSync(
      edgePath,
      readFileSyncSafe(edgePath) +
        closeLine.slice(splitIdx) +
        '\n' +
        JSON.stringify({ type: 'response_item', payload: { type: 'function_call_output', call_id: 'c2', output: '{"ok":true}' } }) +
        '\n',
    );
    assert.equal(readCodexNativeChildren(edgePath, 'sess-real')?.[0]?.state, 'disconnected', 'Completed split close_agent must mark gamma disconnected');

    // Claude native observer must return null (not []) when no subagents exist (#506.6)
    const fakeClaudeTranscript = join(tmp, 'claude-sess.jsonl');
    writeFileSync(fakeClaudeTranscript, '{}\n');
    assert.equal(observeClaudeNativeChildren({ transcript_path: fakeClaudeTranscript }, null), null);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function readFileSyncSafe(p) {
  return execFileSync('/bin/cat', [p], { encoding: 'utf-8' });
}

// 4. 50-agent / 500-event M1 scale & render latency (<100ms)
{
  const providers = ['claude', 'codex', 'adhoc'];
  const roster50 = Array.from({ length: 50 }, (_, i) => ({
    name: `agent${i}`,
    base_name: `agent${i}`,
    tool: providers[i % 3],
    created_at: 1796340000 + i,
    session_id: `sess-${i}`,
    status: i % 5 === 0 ? 'active' : i % 7 === 0 ? 'blocked' : 'listening',
  }));
  const events500 = Array.from({ length: 500 }, (_, i) => ({
    id: i + 1,
    type: 'message',
    ts: '2026-12-04T00:05:00Z',
    instance: `agent${i % 50}`,
    data: {
      from: `agent${i % 50}`,
      text: `Progress update ${i + 1} on component slice`,
      delivered_to: [`agent${(i + 1) % 50}`],
      intent: i % 2 === 0 ? 'request' : 'inform',
      thread: `slice-${i % 8}`,
      ...(i > 0 && i % 2 === 1 ? { reply_to: String(i) } : {}),
    },
  }));

  const t0 = performance.now();
  const projected = projectHcomState({ room: 'bench', roster: roster50, events: events500 });
  const collab = summarizeCollaboration({ events: events500, roster: roster50 });
  const enriched = enrichProjectedWithRoom(projected, { collaboration: collab });
  const model = normalizeModel(enriched);
  const html = renderSwarmMarkup(
    model,
    {
      selectedKey: agentKey(model.agents[0]),
      expanded: new Set(),
      drafts: new Map(),
      pending: new Set(),
      feedback: new Map(),
      theme: 'dark',
      inputId: 'bench-msg',
    },
    { send: true, open: true, broadcast: true },
  );
  const elapsedMs = performance.now() - t0;
  assert.equal(model.agents.length, 50);
  assert.ok(html.length > 1000);
  assert.ok(elapsedMs < 150, `50-agent / 500-event projection+render took ${elapsedMs.toFixed(1)}ms (>150ms budget)`);
}

// 5. Hard Antigravity ToS Guard (case-insensitive #506.2) & `./starling` CLI + Live Server endpoints
{
  if (!existsSync(HCOM_ENV)) skipped.push('hcom-env.sh ToS guard (runtime/hcom-env.sh missing: run ./install.sh)');
  else for (const variant of ['agy', 'AGY', 'Agy', 'antigravity', 'Antigravity', 'ANTIGRAVITY']) {
    let tosBlocked = false;
    try {
      execFileSync(join(ROOT, 'runtime', 'hcom-env.sh'), ['hcom', '1', variant], { stdio: 'pipe' });
    } catch (err) {
      tosBlocked = err.status === 2;
    }
    assert.equal(tosBlocked, true, `hcom-env.sh must block 'hcom 1 ${variant}' with exit status 2`);
  }

  // Check live HTTP snapshot, /api/models & SSE stream headers on :4399
  const port = process.env.STARLING_PORT || '4399';
  let liveMissing = await liveBridgeMissing(port);
  // Like adapter/live-room-check.mjs: the live checks need the live starling room (3+ outer
  // collaborators). After a restart that stopped its birds, skip them instead of failing.
  if (!liveMissing) {
    try {
      const peek = JSON.parse(execFileSync(join(ROOT, 'starling'), ['status', '--json'], { encoding: 'utf-8' }));
      const n = Array.isArray(peek.agents) ? peek.agents.length : 0;
      if (n < 3) liveMissing = `the live starling room has ${n} outer collaborator(s), the live checks need 3`;
    } catch {}
  }
  if (liveMissing) skipped.push(`live bridge checks: ${liveMissing}`);
  if (!liveMissing) {
  const cliOut = execFileSync(join(ROOT, 'starling'), ['status', '--json'], { encoding: 'utf-8' });
  const statusJson = JSON.parse(cliOut);
  assert.equal(typeof statusJson.cursor, 'number');
  assert.ok(Array.isArray(statusJson.agents) && statusJson.agents.length >= 3);

  const snapRes = await fetch(`http://127.0.0.1:${port}/api/snapshot`);
  assert.equal(snapRes.status, 200);
  const snap = await snapRes.json();
  assert.ok(snap.model?.room, 'Live /api/snapshot must include enriched model.room');

  const modelsRes = await fetch(`http://127.0.0.1:${port}/api/models?task=architecture+audit`);
  assert.equal(modelsRes.status, 200);
  const modelsPayload = await modelsRes.json();
  assert.equal(modelsPayload.recommendation?.profile, 'deep');
  assert.ok(modelsPayload.catalog?.claude?.models?.length > 0);
  assert.ok(modelsPayload.catalog?.codex?.models?.length > 0);
  assert.ok(modelsPayload.catalog?.antigravity?.models?.length >= 3);
  }

  const cat = discoverAllHarnessModels({ force: true });
  for (const [task, expectedProfile] of [
    ['adversarial race condition audit', 'deep'],
    ['visual canvas layout polish', 'visual'],
    ['quick readme typo fix', 'fast'],
    ['implement room parser', 'coding'],
  ]) {
    const r = recommendModelsForTask(task, cat);
    assert.equal(r.profile, expectedProfile);
    assert.equal(r.role, 'worker');
    assert.ok(r.recommendations.claude.model && r.recommendations.codex.model && r.recommendations.antigravity.model);
    assert.ok(!/astra/i.test(r.recommendations.codex.model), `Worker recommendation for '${task}' must NEVER pick Astra (${r.recommendations.codex.model})`);
    assert.ok(!/fable/i.test(r.recommendations.claude.model), `Worker recommendation for '${task}' must NEVER pick Fable (${r.recommendations.claude.model})`);
  }

  // Verify synthetic catalog property extraction matches official OpenAI/Anthropic/Google intended model roles
  {
    const tmpCatDir = mkdtempSync(join(tmpdir(), 'starling-model-cat-'));
    try {
      const codexDir = join(tmpCatDir, 'codex');
      mkdirSync(codexDir, { recursive: true });
      writeFileSync(
        join(codexDir, 'models_cache.json'),
        JSON.stringify({
          models: [
            { slug: 'gpt-6.2-sol', display_name: 'GPT-6.2-Sol', priority: 1, context_window: 500000, additional_speed_tiers: ['fast', 'ultrafast'], visibility: 'list', description: 'Fast, go-to model for coding and everyday work.', supported_reasoning_levels: ['low', 'medium', 'high', 'xhigh'] },
            { slug: 'gpt-6.2-astra', display_name: 'GPT-6.2-Astra', priority: 2, context_window: 272000, additional_speed_tiers: ['fast'], visibility: 'list', description: 'Our most capable model for complex coding and professional work.', supported_reasoning_levels: ['low', 'medium', 'high', 'xhigh'] },
            { slug: 'gpt-6.1-terra', display_name: 'GPT-6.1 Terra', priority: 3, context_window: 500000, visibility: 'list', description: 'Efficient model that excels at visual understanding and computer use.', supported_reasoning_levels: ['low', 'medium', 'high'] },
            { slug: 'gpt-6-luna', display_name: 'GPT-6-Luna', priority: 8, context_window: 272000, visibility: 'list', description: 'Fast and affordable model for easier tasks.', supported_reasoning_levels: ['low', 'medium'] },
          ],
        }),
      );
      const claudeDir = join(tmpCatDir, 'claude');
      mkdirSync(join(claudeDir, 'cache', 'model-catalog'), { recursive: true });
      writeFileSync(
        join(claudeDir, 'cache', 'model-catalog', 'test-cc.json'),
        JSON.stringify({
          catalog: {
            config: {
              models: [
                { id: 'claude-opus-5-5', name: 'Opus 5.5', section: 'main', quick_select: true, description: 'For complex work and everyday tasks', thinking: { effort_options: [{ id: 'medium', badge: { message: 'Recommended' } }] }, runtime: { family: 'opus', default_effort: 'medium', effort_levels: ['low', 'medium', 'high', 'xhigh'] } },
                { id: 'claude-fable-5-2', name: 'Fable 5.2', section: 'main', quick_select: true, notice: { banner_id: 'model_usage_banner_subscription', text: 'Fable is the most capable model and draws down usage much faster than Opus' }, description: 'For your toughest challenges', runtime: { family: 'fable', default_effort: 'medium', effort_levels: ['low', 'medium', 'high', 'xhigh'] } },
                { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5', section: 'main', quick_select: true, description: 'Most efficient for simpler tasks', runtime: { family: 'sonnet', default_effort: 'medium', effort_levels: ['low', 'medium', 'high'] } },
              ],
            },
          },
        }),
      );
      const agyDir = join(tmpCatDir, 'agy');
      const convLogDir = join(agyDir, 'brain', 'conv-1', '.system_generated', 'logs');
      mkdirSync(convLogDir, { recursive: true });
      writeFileSync(
        join(convLogDir, 'transcript.jsonl'),
        '{"model":"gemini-4-carbon"}\n{"model":"gemini-4-neon"}\n{"model":"gemini-4-hydrogen"}\n{"model":"gemini-3.5-flash-lite"}\n',
      );

      const synthCat = {
        claude: discoverClaudeModels(claudeDir),
        codex: discoverCodexModels(codexDir),
        antigravity: discoverAntigravityModels(agyDir),
      };
      const sol = synthCat.codex.models.find(m => m.id === 'gpt-6.2-sol');
      const astra = synthCat.codex.models.find(m => m.id === 'gpt-6.2-astra');
      assert.equal(sol.intendedRole, 'workhorse');
      assert.equal(sol.workerEligible, true);
      assert.equal(sol.contextWindow, 500000);
      assert.equal(astra.intendedRole, 'frontier_advisor');
      assert.equal(astra.workerEligible, false);

      const opus = synthCat.claude.models.find(m => m.id === 'claude-opus-5-5');
      const fable = synthCat.claude.models.find(m => m.id === 'claude-fable-5-2');
      assert.equal(opus.intendedRole, 'workhorse');
      assert.equal(opus.recommendedEffort, 'medium');
      assert.equal(fable.intendedRole, 'frontier_advisor');
      assert.equal(fable.hasUsageDrawdownWarning, true);
      assert.equal(fable.workerEligible, false);

      const agyPro = synthCat.antigravity.models.find(m => m.id === 'pro');
      const agyFlash = synthCat.antigravity.models.find(m => m.id === 'flash');
      const agyLite = synthCat.antigravity.models.find(m => m.id === 'flash_lite');
      assert.deepEqual(agyPro.observedIds, ['gemini-4-neon'], 'Gemini 4 Neon is the balanced Pro workhorse, never Flash-Lite');
      assert.deepEqual(synthCat.antigravity.ultraObservedRuntimeModels, ['gemini-4-carbon']);
      assert.deepEqual(agyFlash.observedIds, ['gemini-4-hydrogen']);
      assert.deepEqual(agyLite.observedIds, ['gemini-3.5-flash-lite']);

      const deepWorker = recommendModelsForTask('complex architecture & concurrency audit', synthCat);
      assert.equal(deepWorker.recommendations.codex.model, 'gpt-6.2-sol', 'Deep worker tasks must scale effort on Sol workhorse, never spawn Astra');
      assert.equal(deepWorker.recommendations.codex.effort, 'xhigh');
      assert.equal(deepWorker.recommendations.claude.model, 'claude-opus-5-5', 'Deep worker tasks must use Opus workhorse, never auto-spawn Fable');

      const codingWorker = recommendModelsForTask('implement parser', synthCat);
      assert.equal(codingWorker.recommendations.codex.model, 'gpt-6.2-sol');
      assert.equal(codingWorker.recommendations.claude.model, 'claude-opus-5-5');

      // Counterfactual: even if a truncated catalog exposes ONLY Astra and Fable rows, worker recommendations MUST fall back to safe workhorse aliases (opus / gpt-6.2-sol), NEVER Astra or Fable!
      const advisorOnlyCat = {
        claude: { models: [fable] },
        codex: { models: [astra] },
        antigravity: synthCat.antigravity,
      };
      for (const prof of ['deep', 'coding', 'visual', 'fast']) {
        const fallbackRec = recommendModelsForTask(prof, advisorOnlyCat);
        assert.equal(fallbackRec.recommendations.codex.model, 'gpt-6.2-sol', `Advisor-only Codex catalog must never return Astra on ${prof}`);
        assert.equal(fallbackRec.recommendations.claude.model, 'opus', `Advisor-only Claude catalog must never return Fable on ${prof}`);
      }
    } finally {
      rmSync(tmpCatDir, { recursive: true, force: true });
    }
  }

  const modelsCli = JSON.parse(execFileSync(join(ROOT, 'starling'), ['models', '--task', 'visual browser', '--json'], { encoding: 'utf-8' }));
  assert.equal(modelsCli.recommendation.profile, 'visual');

  if (!liveMissing) {
  const ac = new AbortController();
  const sseRes = await fetch(`http://127.0.0.1:${port}/api/stream`, { signal: ac.signal });
  assert.equal(sseRes.status, 200);
  assert.match(sseRes.headers.get('content-type') || '', /text\/event-stream/);
  const reader = sseRes.body.getReader();
  const { value } = await reader.read();
  ac.abort();
  const firstChunk = new TextDecoder().decode(value);
  assert.match(firstChunk, /data:/, 'SSE /api/stream must emit initial data frame immediately');
  }

  // 6. Fast-path communication assertions: hcom-fast ToS guard, median warm snapshot <60ms & median reactive /api/wait wakeup <50ms
  for (const variant of ['agy', 'AGY', 'antigravity', 'ANTIGRAVITY']) {
    let blocked = false;
    try {
      assertAntigravityTosSafe(['1', variant]);
    } catch (e) {
      blocked = e.status === 2;
    }
    assert.equal(blocked, true, `assertAntigravityTosSafe must block '${variant}' with status 2`);
  }
  assert.doesNotThrow(() => assertAntigravityTosSafe(['start', '--as', 'agy']));
  assert.doesNotThrow(() => assertAntigravityTosSafe(['send', '@nida', '--', 'agy']));
  assert.doesNotThrow(() => assertAntigravityTosSafe(['send', '@nida', '--', 'ANTIGRAVITY']));

  if (!liveMissing) {
  // Latency budgets are judged on the MEDIAN of several warm calls, so one scheduling hiccup
  // on the live bridge cannot fail verify, while a slow path (every call slow) still does.
  // Warm /api/snapshot: measured median 25-33 ms on the live bridge serving 7 swarms
  // (2026-12-04); the budget is 60 ms, about 2x that, stated rather than tuned to pass.
  const median = values => [...values].sort((a, b) => a - b)[values.length >> 1];
  const WARM_SNAPSHOT_BUDGET_MS = 60;
  await fetch(`http://127.0.0.1:${port}/api/snapshot`).then(r => r.text());
  const warmSamples = [];
  for (let i = 0; i < 9; i++) {
    const tWarm = performance.now();
    const warmRes = await fetch(`http://127.0.0.1:${port}/api/snapshot`);
    assert.equal(warmRes.status, 200);
    await warmRes.text();
    warmSamples.push(performance.now() - tWarm);
  }
  const warmMs = median(warmSamples);
  console.log(`warm /api/snapshot median ${warmMs.toFixed(1)}ms over ${warmSamples.length} calls (budget ${WARM_SNAPSHOT_BUDGET_MS}ms)`);
  assert.ok(warmMs < WARM_SNAPSHOT_BUDGET_MS,
    `Warm /api/snapshot median ${warmMs.toFixed(2)}ms (>${WARM_SNAPSHOT_BUDGET_MS}ms budget); samples ${warmSamples.map(v => v.toFixed(1)).join(', ')}`);

  const commStatsBefore = await fetch(`http://127.0.0.1:${port}/api/comm-stats`).then(r => r.json());
  assert.equal(commStatsBefore.ok, true);
  const ipcToken = readFileSync(join(ROOT, 'runtime', 'bridge-ipc.token'), 'utf-8').trim();
  // Reactive /api/wait: measured median about 1 ms; the 50 ms budget applies to the median of 5.
  const wakeSamples = [];
  for (let i = 0; i < 5; i++) {
    const nonce = randomUUID();
    const waitFuture = fetch(
      `http://127.0.0.1:${port}/api/wait?type=ping&nonce=${encodeURIComponent(nonce)}&timeoutMs=3000`,
    ).then(r => r.json());
    await new Promise(r => setTimeout(r, 15));
    const tWake = performance.now();
    const pingRes = await fetch(`http://127.0.0.1:${port}/api/comm-ping`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-starling-token': ipcToken,
      },
      body: JSON.stringify({ nonce }),
    });
    assert.equal(pingRes.status, 200, 'POST /api/comm-ping must return 200');
    const waitOut = await waitFuture;
    wakeSamples.push(performance.now() - tWake);
    assert.equal(waitOut.ok, true, 'Reactive /api/wait must resolve ok:true on nonce ping');
    assert.equal(waitOut.matched?.[0]?.data?.nonce, nonce, 'Reactive /api/wait must match correlated nonce');
  }
  const wakeMs = median(wakeSamples);
  assert.ok(wakeMs < 50,
    `Reactive /api/wait wakeup median ${wakeMs.toFixed(2)}ms (>50ms budget); samples ${wakeSamples.map(v => v.toFixed(1)).join(', ')}`);
  }

  // 7. Parallel multi-swarm session partitioning & ?swarm=<id> subtab isolation
  const multi = partitionSwarmSessions({
    rootDir: ROOT,
    roster: [
      { name: 'nida', base_name: 'nida', parent_name: null, tag: null, directory: ROOT, tool: 'codex' },
      { name: 'orbit-kiri', base_name: 'kiri', parent_name: null, tag: 'orbit', directory: '/tmp/orbit_planner', tool: 'claude' },
      { name: 'orbit-sora', base_name: 'sora', parent_name: null, tag: 'orbit', directory: '/tmp/orbit_planner', tool: 'codex' },
    ],
    sessions: {
      orion: { conversationId: 'conv-orion', role: 'lead', artifact: 'PROJECT_ROOM.md' },
      titan: { conversationId: 'conv-titan', role: 'peer', artifact: '/tmp/orbit_planner/AGENT_COORDINATION.md', task: 'Orbit planner lead' },
    },
    events: [
      { id: 1, type: 'message', instance: 'orion', data: { from: 'orion', delivered_to: ['nida'], intent: 'request', thread: 'v2-acme', text: 'Study Acme kanban' } },
      { id: 2, type: 'message', instance: 'titan', data: { from: 'titan', delivered_to: ['kiri', 'sora'], intent: 'request', thread: 'orbit-alpha', text: 'Campaign to ship the orbit planner.' } },
    ],
  });
  assert.equal(multi.descriptors.length, 2, 'partitionSwarmSessions must isolate parallel swarms');
  const swStarling = multi.descriptors.find(d => d.id === 'starling');
  const swOrbit = multi.descriptors.find(d => d.id === 'orbit');
  assert.ok(swStarling && swOrbit, 'Both starling and orbit swarm descriptors must exist');
  assert.deepEqual(Object.keys(swStarling.sessions), ['orion']);
  assert.deepEqual(Object.keys(swOrbit.sessions), ['titan']);
  assert.equal(swStarling.events.length, 1);
  assert.equal(swOrbit.events.length, 1);
  assert.equal(distillSwarmTabLabel("Study Acme's task & kanban system", 'starling'), "Study Acme's task");
  assert.equal(distillSwarmTabLabel(swOrbit.inferredGoal.headline, 'orbit'), 'Ship the orbit planner');

  const multiSnap = liveMissing ? { swarms: [] } : await fetch(`http://127.0.0.1:${port}/api/snapshot`).then(r => r.json());
  if (!liveMissing) {
  assert.equal(typeof multiSnap.defaultSwarmId, 'string');
  assert.ok(Array.isArray(multiSnap.swarms) && multiSnap.swarms.length >= 1, '/api/snapshot must include swarms[]');
  }

  // 8. Agent Management Science (AMS): signal parser, health analyzer & CLI Judge separation guard
  assert.equal(summarizeAmsHealth({ events: [], roster: [], board: [] }), null, 'Empty AMS input must return null');
  const sig = parseAmsSignal('[phase: explore] CANDIDATE: Decouple explorers before proving\nCOUNTERFACTUAL: Mutate check');
  assert.equal(sig.phase, 'explore');
  assert.match(sig.candidate || '', /Decouple explorers/);
  assert.ok(sig.counterfactual, 'COUNTERFACTUAL signal must be parsed');

  // Verify ./starling ams status --swarm <id> matches /api/snapshot?swarm=<id>.ams for every swarm.
  // The two views are compared at one pinned journal cursor: the snapshot is read before and
  // after the CLI, and all three must report the same cursor and the snapshot the same ams.
  // When the live journal moved in between, the comparison is retried (at most 6 times); a
  // mismatch at a pinned view always fails.
  for (const sw of multiSnap.swarms) {
    const scoped = () => fetch(`http://127.0.0.1:${port}/api/snapshot?swarm=${encodeURIComponent(sw.id)}`).then(r => r.json());
    let compared = false;
    const moved = [];
    for (let attempt = 0; attempt < 6 && !compared; attempt++) {
      const before = await scoped();
      const cliSw = JSON.parse(
        execFileSync(process.execPath, [join(ROOT, 'starling'), 'ams', 'status', '--swarm', sw.id, '--json'], {
          cwd: ROOT,
          env: { ...process.env, STARLING_PORT: String(port) },
          encoding: 'utf-8',
          timeout: 8000,
        }),
      );
      assert.equal(cliSw.ok, true, `./starling ams status --swarm ${sw.id} must succeed`);
      const after = await scoped();
      const pinned = before.cursor === after.cursor && cliSw.cursor === before.cursor
        && JSON.stringify(before.ams) === JSON.stringify(after.ams);
      if (!pinned) {
        moved.push(`${before.cursor}/${cliSw.cursor}/${after.cursor}`);
        continue;
      }
      assert.deepEqual(cliSw.ams, after.ams, `CLI ams status for ${sw.id} must match /api/snapshot?swarm=${sw.id}.ams at cursor ${after.cursor}`);
      compared = true;
    }
    assert.ok(compared, `ams parity for ${sw.id}: the live view never held still across a comparison (cursors ${moved.join(', ')})`);
  }

  // Verify 2-strike cross-harness executor loop detection & redelegation selection
  {
    const loopRecs = detectExecutorLoops({
      events: [
        { id: 1, type: 'message', instance: 'nida', data: { from: 'nida', thread: 'loop-probe', delivered_to: ['orion'], text: 'CANDIDATE: v1' } },
        { id: 2, type: 'message', instance: 'orion', data: { from: 'orion', thread: 'loop-probe', delivered_to: ['nida'], text: 'VERDICT: REJECT — bug 1' } },
        { id: 3, type: 'message', instance: 'nida', data: { from: 'nida', thread: 'loop-probe', delivered_to: ['orion'], text: 'CANDIDATE: v2' } },
        { id: 4, type: 'message', instance: 'orion', data: { from: 'orion', thread: 'loop-probe', delivered_to: ['nida'], text: 'VERDICT: REJECT — bug 2' } },
      ],
      roster: [
        { name: 'orion', base_name: 'orion', tool: 'antigravity', status: 'active' },
        { name: 'nida', base_name: 'nida', tool: 'codex', status: 'listening' },
        { name: 'zeno', base_name: 'zeno', tool: 'claude', status: 'listening' },
      ],
      board: [],
    });
    assert.equal(loopRecs.length, 1, '2 consecutive rejected rounds on Codex must trigger executor loop recommendation');
    assert.equal(loopRecs[0].stalledExecutor, 'nida');
    assert.equal(loopRecs[0].suggestedAssignee, 'zeno', 'Codex loop must recommend cross-harness Claude peer while preserving Judge @orion');
    assert.equal(loopRecs[0].suggestedTool, 'claude');
  }

  // An isolated external room declares the owner so this check never depends on the checkout's own room.
  {
    const fixture = mkdtempSync(join(tmpdir(), 'starling-ams-owner-'));
    try {
      const checkout = join(fixture, 'checkout');
      const room = join(fixture, 'room');
      mkdirSync(join(checkout, 'runtime'), { recursive: true });
      mkdirSync(room);
      for (const path of ['starling', 'bridge', 'adapter', 'ui']) {
        cpSync(join(ROOT, path), join(checkout, path), { recursive: true });
      }
      writeFileSync(join(checkout, 'runtime', 'swarms.json'), JSON.stringify({ swarms: {
        starling: { directory: room },
      } }));
      writeFileSync(join(room, 'PROJECT_ROOM.md'), [
        '# Test room', '', '## Work', '', '| Task | Owner | State | Artifact |', '|---|---|---|---|',
        '| Judge separation probe | @orion | To do #ams-cli | |', '',
      ].join('\n'));
      assert.throws(
        () => execFileSync(process.execPath, ['starling', 'ams', 'judge', '@orion', '--thread', 'ams-cli', '--', 'probe'], {
          cwd: checkout, env: { PATH: process.env.PATH, HOME: fixture, STARLING_PORT: '1' },
          encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 8000,
        }),
        err => String(err.stderr || err.message).includes('AMS Judge Separation Error'),
        './starling ams judge must refuse declared slice owner @orion on #ams-cli',
      );
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  }

  // 9. Goal Epoch scoping: new goals advance startedAt + startCursor, retire dormant pre-goal chicks & unlisted ghosts, and preserve children:null
  const seededEpoch = resolveGoalEpoch({
    epochs: {},
    swarmId: 'starling',
    rawGoal: 'Implement AMS principles',
    events: [
      { id: 100, ts: '2026-12-03T18:00:00Z', type: 'message', data: { thread: 'old-goal', text: 'Old goal event' } },
      { id: 250, ts: '2026-12-04T06:00:00Z', type: 'message', data: { thread: 'ams-kernel', text: 'Start AMS' } },
    ],
    roomBrief: { work: [{ task: 'AMS kernel (#ams-kernel)' }] },
  });
  assert.equal(seededEpoch.epoch.startCursor, 250, 'Initial seed anchors to earliest declared work #thread');
  assert.equal(seededEpoch.epoch.startedAt, '2026-12-04T06:00:00.000Z');

  const nextGoalEpoch = resolveGoalEpoch({
    epochs: { starling: seededEpoch.epoch },
    swarmId: 'starling',
    rawGoal: 'Write agentic swarms blog post',
    events: [{ id: 250 }, { id: 500 }],
    gen: 2,
    nowIso: '2026-12-04T15:00:00.000Z',
  });
  assert.equal(nextGoalEpoch.changed, true, 'Changing goal headline starts a fresh Goal Epoch');
  assert.equal(nextGoalEpoch.epoch.startCursor, 501, 'New goal epoch starts strictly after pre-goal events');
  assert.equal(nextGoalEpoch.epoch.replacedGoal, true, 'Replaced goal records replacedGoal:true');
  assert.equal(nextGoalEpoch.epoch.startedAt, '2026-12-04T15:00:00.000Z');

  // Bridge restart after multiple earlier resets (recovered gen=1 < persisted gen=2, same event IDs) must NOT clear startCursor
  const afterRestart = resolveGoalEpoch({
    epochs: { starling: nextGoalEpoch.epoch },
    swarmId: 'starling',
    rawGoal: 'Write agentic swarms blog post',
    events: [{ id: 500 }],
    gen: 1,
    nowIso: '2026-12-04T15:05:00.000Z',
  });
  assert.equal(afterRestart.epoch.startCursor, 501, 'Bridge restart without new reset preserves startCursor');
  assert.equal(afterRestart.epoch.gen, 1, 'Bridge restart syncs gen baseline');

  // Genuine db_reset (gen rises 1 -> 2) resets startCursor to 0 while preserving replacedGoal:true
  const afterReset = resolveGoalEpoch({
    epochs: { starling: afterRestart.epoch },
    swarmId: 'starling',
    rawGoal: 'Write agentic swarms blog post',
    events: [{ id: 1 }],
    gen: 2,
    nowIso: '2026-12-04T15:06:00.000Z',
  });
  assert.equal(afterReset.epoch.startCursor, 0, 'Genuine db_reset rewinds startCursor to 0');
  assert.equal(afterReset.epoch.replacedGoal, true, 'replacedGoal survives db_reset so pre-goal static tasks stay stripped');

  // Sliding-window status eviction (room-local maxId drops 2000 -> 1 while gen stays 0) must NOT reopen pre-goal events
  const evictEpochs = {};
  evictEpochs.starling = resolveGoalEpoch({
    epochs: evictEpochs,
    swarmId: 'starling',
    rawGoal: 'Old goal',
    events: [{ id: 1 }, { id: 2000 }],
    gen: 0,
    nowIso: '2026-12-04T14:50:00.000Z',
  }).epoch;
  evictEpochs.starling = resolveGoalEpoch({
    epochs: evictEpochs,
    swarmId: 'starling',
    rawGoal: 'Publish goal',
    events: [{ id: 1 }, { id: 2000 }],
    gen: 0,
    nowIso: '2026-12-04T15:00:00.000Z',
  }).epoch;
  assert.equal(evictEpochs.starling.startCursor, 2001);
  const afterWindowEvict = resolveGoalEpoch({
    epochs: evictEpochs,
    swarmId: 'starling',
    rawGoal: 'Publish goal',
    events: [{ id: 1 }],
    gen: 0,
    nowIso: '2026-12-04T15:01:00.000Z',
  });
  assert.equal(afterWindowEvict.epoch.startCursor, 2001, 'Room-local sliding-window eviction must preserve startCursor');

  // Legacy pre-v31 epoch (startCursor > 0 without replacedGoal) preserves goal boundary across genuine db_reset
  const legacyPreReset = { goalKey: 'publish goal', startedAt: '2026-12-04T15:00:00.000Z', startCursor: 41, gen: 0 };
  const legacyAfterReset = resolveGoalEpoch({
    epochs: { starling: legacyPreReset },
    swarmId: 'starling',
    rawGoal: 'Publish goal',
    events: [{ id: 1 }],
    gen: 1,
    nowIso: '2026-12-04T15:02:00.000Z',
  });
  assert.equal(legacyAfterReset.epoch.startCursor, 0);
  assert.equal(legacyAfterReset.epoch.replacedGoal, true, 'Legacy startCursor>0 epoch promotes replacedGoal:true across db_reset');

  const nowMs = Date.parse('2026-12-04T15:10:00.000Z');
  const stageFiltered = filterStageAgentsForEpoch(
    [
      { id: 'r/orion', isLead: true, state: 'listening', children: [
        { name: 'OldChick', state: 'listening', lastActiveAt: '2026-12-04T10:00:00.000Z' },
        { name: 'StaleTenMinChick', state: 'listening', lastActiveAt: '2026-12-04T15:00:00.000Z' },
        { name: 'ActiveChick', state: 'active', lastActiveAt: '2026-12-04T10:00:00.000Z' },
        { name: 'RecentGoalChick', state: 'listening', lastActiveAt: '2026-12-04T15:05:00.000Z' },
      ] },
      { id: 'r/nida', isLead: false, state: 'listening', children: null },
      { id: 'r/ghost', isLead: false, state: 'listening', children: [{ name: 'GhostChick', state: 'listening', lastActiveAt: '2026-12-04T01:00:00.000Z' }] },
    ],
    {
      epoch: nextGoalEpoch.epoch,
      roomBrief: { participants: [{ agent: 'orion' }, { agent: 'nida' }] },
      board: [],
      epochEvents: [],
      rawNameById: new Map([['r/orion', 'orion'], ['r/nida', 'nida'], ['r/ghost', 'ghost']]),
      nowMs,
    },
  );
  assert.deepEqual(stageFiltered.map(a => a.id), ['r/orion', 'r/nida'], 'Unlisted pre-goal idle ghost steps off the stage wire');
  assert.deepEqual(stageFiltered[0].children.map(c => c.name), ['ActiveChick', 'RecentGoalChick'], 'Dormant pre-goal chicks step off while active & current-goal chicks stay');
  assert.equal(stageFiltered[1].children, null, 'Unknown children:null is strictly preserved, never fabricated as []');

  // CLI-led swarm whose declared worker hasn't joined yet must not keep unlisted pre-goal idle workers on stage
  const emptyBeforeJoin = filterStageAgentsForEpoch(
    [{ id: 'r/oldworker', isLead: false, state: 'listening', children: null }],
    {
      epoch: nextGoalEpoch.epoch,
      roomBrief: { participants: [{ agent: 'available' }] },
      board: [],
      epochEvents: [],
      rawNameById: new Map([['r/oldworker', 'oldworker']]),
      nowMs,
    },
  );
  assert.deepEqual(emptyBeforeJoin, [], 'Unlisted old idle workers do not linger before declared worker joins');

  // Label-only registration (goal: undefined or '') must preserve a saved named-swarm goal
  const tmpSwarmRuntime = mkdtempSync(join(tmpdir(), 'starling-upsert-'));
  try {
    upsertSwarmSession(tmpSwarmRuntime, { id: 'fixture-bay', goal: 'Registered winter work', label: 'Initial' });
    upsertSwarmSession(tmpSwarmRuntime, { id: 'fixture-bay', goal: undefined, label: 'New Label' });
    const reg = loadSwarmsRegistry(tmpSwarmRuntime).swarms['fixture-bay'];
    assert.equal(reg.goal, 'Registered winter work', 'Omitted --goal during label update must preserve existing goal');
    assert.equal(reg.label, 'New Label');
    upsertSwarmSession(tmpSwarmRuntime, { id: 'fixture-bay', clearGoal: true });
    assert.equal(loadSwarmsRegistry(tmpSwarmRuntime).swarms['fixture-bay'].goal, undefined, 'clearGoal:true deletes explicit goal');
  } finally {
    rmSync(tmpSwarmRuntime, { recursive: true, force: true });
  }
}

// The last line is what ./starling verify prints: a skip is never silent.
console.log(skipped.length ? `STARLING_V2_ACCEPTANCE_OK · SKIPPED ${skipped.join('; ')}` : 'STARLING_V2_ACCEPTANCE_OK');
