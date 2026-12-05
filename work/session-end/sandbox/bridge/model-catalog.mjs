/**
 * Live Harness Model Discovery, Task-Aware Selector & Active Agent Model Detector.
 *
 * Principle: NEVER rely on stale hardcoded model names from training data.
 * Always inspect each harness's live local model catalog & config on disk:
 *   1. Claude Code:  `~/.claude/cache/model-catalog/*-cc.json` + `~/.claude/settings.json`
 *   2. Codex:        `~/.codex/models_cache.json` + `~/.codex/config.toml`
 *   3. Antigravity:  Official `pro` | `flash` | `flash_lite` | `inherit` tiers + recent
 *                    `~/.gemini/antigravity/brain/<id>/.system_generated/logs/transcript.jsonl`
 *                    observed underlying model IDs (`gemini-4-*`).
 *
 * Also reads each active session's real transcript (`transcript_path` or Antigravity `brain` log)
 * with `(path, mtimeMs, size)` caching to report truthful active `(model, effort)` per agent.
 */
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const HOME = homedir();

function readHeadBytes(filePath, maxBytes = 24576) {
  let fd = null;
  try {
    const st = statSync(filePath);
    if (!st.isFile() || st.size === 0) return '';
    const len = Math.min(st.size, maxBytes);
    const buf = Buffer.allocUnsafe(len);
    fd = openSync(filePath, 'r');
    const n = readSync(fd, buf, 0, len, 0);
    return buf.subarray(0, n).toString('utf-8');
  } catch {
    return '';
  } finally {
    if (fd !== null) {
      try { closeSync(fd); } catch {}
    }
  }
}

function readTailBytes(filePath, maxBytes = 32768) {
  let fd = null;
  try {
    const st = statSync(filePath);
    if (!st.isFile() || st.size === 0) return '';
    const len = Math.min(st.size, maxBytes);
    const offset = Math.max(0, st.size - len);
    const buf = Buffer.allocUnsafe(len);
    fd = openSync(filePath, 'r');
    const n = readSync(fd, buf, 0, len, offset);
    return buf.subarray(0, n).toString('utf-8');
  } catch {
    return '';
  } finally {
    if (fd !== null) {
      try { closeSync(fd); } catch {}
    }
  }
}

function classifyClaudeRole(m) {
  const fam = String(m?.runtime?.family || m?.short_name || m?.id || '').toLowerCase();
  const hasUsageDrawdownWarning =
    m?.notice?.banner_id === 'model_usage_banner_subscription' ||
    /draws down usage much faster/i.test(String(m?.notice?.text || ''));
  if (hasUsageDrawdownWarning || fam.includes('fable')) return 'frontier_advisor';
  if (fam.includes('opus')) return 'workhorse';
  if (fam.includes('sonnet')) return 'balanced_fast';
  if (fam.includes('haiku')) return 'fast';
  return 'workhorse';
}

function extractClaudeRecommendedEffort(m) {
  const opts = m?.thinking?.effort_options;
  if (Array.isArray(opts)) {
    const rec = opts.find(o => /recommended/i.test(String(o?.badge?.message || '')));
    if (rec?.id) return rec.id;
  }
  return m?.runtime?.default_effort || 'medium';
}

export function discoverClaudeModels(claudeDir = join(HOME, '.claude')) {
  const catalogDir = join(claudeDir, 'cache', 'model-catalog');
  const settingsFile = join(claudeDir, 'settings.json');
  let defaultEffort = null;
  let configuredModel = null;

  if (existsSync(settingsFile)) {
    try {
      const s = JSON.parse(readFileSync(settingsFile, 'utf-8')) || {};
      if (typeof s.model === 'string') configuredModel = s.model;
      if (typeof s.effortLevel === 'string') defaultEffort = s.effortLevel;
    } catch {}
  }

  const models = [];
  let source = 'cli-aliases';
  if (existsSync(catalogDir)) {
    try {
      const candidates = readdirSync(catalogDir)
        .filter(f => f.endsWith('.json') && !f.endsWith('.badges.json') && f !== 'published-floor.json')
        .map(f => {
          const full = join(catalogDir, f);
          return { full, mtime: statSync(full).mtimeMs };
        })
        .sort((a, b) => b.mtime - a.mtime);

      for (const c of candidates) {
        const parsed = JSON.parse(readFileSync(c.full, 'utf-8'));
        const rawList = parsed?.catalog?.config?.models;
        if (Array.isArray(rawList) && rawList.length) {
          source = c.full;
          for (const m of rawList) {
            if (!m?.id) continue;
            const hasUsageDrawdownWarning =
              m?.notice?.banner_id === 'model_usage_banner_subscription' ||
              /draws down usage much faster/i.test(String(m?.notice?.text || ''));
            const deprecationNotice = m?.selector_badge?.message || m?.badge?.message || null;
            models.push({
              id: m.id,
              name: m.name || m.id,
              family: m.runtime?.family || m.short_name?.toLowerCase() || '',
              section: m.section || 'main',
              intendedRole: classifyClaudeRole(m),
              workerEligible: !hasUsageDrawdownWarning && !deprecationNotice,
              hasUsageDrawdownWarning,
              usageNotice: m?.notice?.text || null,
              deprecationNotice,
              quickSelect: m.quick_select === true,
              description: m.description || m.notice?.text || '',
              efforts: Array.isArray(m.runtime?.effort_levels) ? m.runtime.effort_levels : ['low', 'medium', 'high', 'xhigh', 'max'],
              defaultEffort: m.runtime?.default_effort || 'medium',
              recommendedEffort: extractClaudeRecommendedEffort(m),
              maxInputTokens: m.runtime?.max_input_tokens || null,
            });
          }
          break;
        }
      }
    } catch {}
  }

  if (!models.length) {
    for (const [id, family, intendedRole, desc] of [
      ['opus', 'opus', 'workhorse', 'Primary Claude daily-driver workhorse for coding & complex projects'],
      ['sonnet', 'sonnet', 'balanced_fast', 'Balanced speed & intelligence for well-scoped coding'],
      ['haiku', 'haiku', 'fast', 'High-volume low-latency micro-agent alias'],
    ]) {
      models.push({
        id,
        name: id,
        family,
        section: 'alias',
        intendedRole,
        workerEligible: true,
        hasUsageDrawdownWarning: false,
        usageNotice: null,
        deprecationNotice: null,
        quickSelect: true,
        description: desc,
        efforts: ['low', 'medium', 'high'],
        defaultEffort: 'medium',
        recommendedEffort: 'medium',
      });
    }
  }

  return {
    harness: 'Claude Code',
    cliFlag: '--model <id> --effort <level>',
    subagentParam: 'Agent/Task({ model: "<opus|sonnet|haiku|id>" })',
    configuredModel,
    defaultEffort,
    source,
    models,
  };
}

function classifyCodexRole(m) {
  const id = String(m?.slug || m?.id || m?.name || '').toLowerCase();
  const desc = String(m?.description || '').toLowerCase();
  // Official OpenAI Codex tier taxonomy:
  // - Sol (priority 1, 500k context, fast/ultrafast tiers): Everyday Coding & Execution Workhorse
  // - Astra (priority 2, 272k context): Frontier Flagship / Advisor (never auto-spawned as a worker)
  // - Terra: Visual Understanding & Computer-Use Specialist
  // - Luna: High-Volume Efficiency Tier for simpler repeatable tasks
  if (id.includes('astra')) return 'frontier_advisor';
  if (id.includes('terra') || /visual understanding|computer use/.test(desc)) return 'visual';
  if (id.includes('luna') || /fast and affordable|easier tasks|simpler tasks/.test(desc)) return 'fast';
  if (id.includes('sol') || m?.priority === 1 || /go-to model for coding/.test(desc)) return 'workhorse';
  if (/most capable/.test(desc)) return 'frontier_advisor';
  return 'workhorse';
}

export function discoverCodexModels(codexDir = join(HOME, '.codex')) {
  const cacheFile = join(codexDir, 'models_cache.json');
  const configFile = join(codexDir, 'config.toml');
  let configuredModel = null;
  let defaultEffort = null;

  if (existsSync(configFile)) {
    try {
      const toml = readFileSync(configFile, 'utf-8');
      configuredModel = /^\s*model\s*=\s*"([^"]+)"/m.exec(toml)?.[1] || null;
      defaultEffort = /^\s*model_reasoning_effort\s*=\s*"([^"]+)"/m.exec(toml)?.[1] || null;
    } catch {}
  }

  const models = [];
  let source = 'config-only';
  if (existsSync(cacheFile)) {
    try {
      const parsed = JSON.parse(readFileSync(cacheFile, 'utf-8'));
      const rawList = Array.isArray(parsed?.models) ? parsed.models : [];
      if (rawList.length) {
        source = cacheFile;
        for (const m of rawList) {
          const id = m.slug || m.id || m.name;
          if (!id || m.visibility === 'hide') continue;
          const efforts = Array.isArray(m.supported_reasoning_levels)
            ? m.supported_reasoning_levels.map(x => (typeof x === 'string' ? x : x?.effort)).filter(Boolean)
            : [];
          const intendedRole = classifyCodexRole(m);
          const isLegacy = /\b(previous generation|legacy)\b/i.test(String(m.description || ''));
          const speedTiers = Array.isArray(m.additional_speed_tiers) ? m.additional_speed_tiers : [];
          models.push({
            id,
            name: m.display_name || id,
            section: isLegacy ? 'legacy' : 'main',
            priority: Number.isFinite(m.priority) ? m.priority : null,
            intendedRole,
            isLegacy,
            workerEligible: intendedRole !== 'frontier_advisor' && !isLegacy,
            contextWindow: Number.isFinite(m.context_window) ? m.context_window : null,
            maxContextWindow: Number.isFinite(m.max_context_window) ? m.max_context_window : null,
            speedTiers,
            description: m.description || '',
            efforts,
            defaultEffort: m.default_reasoning_level || 'medium',
          });
        }
        models.sort((a, b) => (a.priority ?? 999) - (b.priority ?? 999));
      }
    } catch {}
  }

  if (!models.length) {
    const fallbackId = configuredModel && !/astra/i.test(configuredModel) ? configuredModel : 'gpt-6.2-sol';
    models.push({
      id: fallbackId,
      name: fallbackId,
      section: 'configured',
      priority: 1,
      intendedRole: 'workhorse',
      isLegacy: false,
      workerEligible: true,
      contextWindow: 500000,
      maxContextWindow: 872000,
      speedTiers: ['fast', 'ultrafast'],
      description: 'Everyday coding & execution workhorse',
      efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
      defaultEffort: 'high',
    });
  }

  return {
    harness: 'Codex',
    cliFlag: '-m <slug> -c model_reasoning_effort="<effort>"',
    subagentParam: 'spawn_agent({ model: "<slug>", reasoning_effort: "<effort>" })',
    configuredModel,
    defaultEffort,
    source,
    models,
  };
}

export function discoverAntigravityModels(agyDir = join(HOME, '.gemini', 'antigravity')) {
  const brainDir = join(agyDir, 'brain');
  const observedIds = new Set();

  if (existsSync(brainDir)) {
    try {
      const dirs = readdirSync(brainDir)
        .map(d => {
          const p = join(brainDir, d);
          try { return { d, p, mtime: statSync(p).mtimeMs }; } catch { return null; }
        })
        .filter(Boolean)
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, 14);

      for (const entry of dirs) {
        const logFile = join(entry.p, '.system_generated', 'logs', 'transcript.jsonl');
        if (!existsSync(logFile)) continue;
        const head = readHeadBytes(logFile, 12288);
        for (const m of head.matchAll(/"model"\s*:\s*"([^"]+)"/g)) {
          if (m[1]) observedIds.add(m[1]);
        }
      }
    } catch {}
  }

  // Official Google Gemini 4 elemental tier alignment:
  // - Carbon (`gemini-4-carbon`): Ultra / Frontier deliberate deep reasoning & master orchestration
  // - Neon   (`gemini-4-neon`):   Pro / Balanced Frontier Workhorse for complex engineering & refactoring
  // - Hydrogen (`gemini-4-hydrogen`): Flash / Everyday Rapid Workhorse for subagents, UI/browser & fast execution
  // - Flash-Lite (`gemini-3.5-flash-lite`): High-volume low-latency background tier
  const observed = [...observedIds].sort();
  const ultraObserved = observed.filter(id => /carbon|ultra/i.test(id));
  const proObserved = observed.filter(id => /neon|(?:^|[-_])pro\b/i.test(id));
  const flashObserved = observed.filter(id => /hydrogen|flash(?!.*lite)/i.test(id));
  const liteObserved = observed.filter(id => /flash[-_]?lite|(?:^|[-_])lite\b/i.test(id));

  const models = [
    {
      id: 'pro',
      name: proObserved.length ? `pro (${proObserved.join(', ')})` : 'pro (gemini-4-neon workhorse)',
      observedIds: proObserved,
      intendedRole: 'workhorse',
      workerEligible: true,
      section: 'main',
      description: 'Balanced Pro workhorse (Gemini 4 Neon) for complex software engineering & refactoring',
    },
    {
      id: 'flash',
      name: flashObserved[0] ? `flash (${flashObserved.join(', ')})` : 'flash (gemini-4-hydrogen)',
      observedIds: flashObserved,
      intendedRole: 'workhorse_fast',
      workerEligible: true,
      section: 'main',
      description: 'Everyday Flash workhorse (Gemini 4 Hydrogen) for rapid execution, subagents & browser verification',
    },
    {
      id: 'flash_lite',
      name: liteObserved[0] ? `flash_lite (${liteObserved.join(', ')})` : 'flash_lite',
      observedIds: liteObserved,
      intendedRole: 'fast',
      workerEligible: true,
      section: 'main',
      description: 'High-volume low-latency tier (Gemini Flash-Lite) for lightweight lookups & routing',
    },
  ];

  return {
    harness: 'Antigravity',
    cliFlag: 'node bridge/spawn-official-antigravity.mjs <name> <pro|flash|flash_lite|model_id>',
    subagentParam: 'invoke_subagent({ Model: "pro" | "flash" | "flash_lite" | "inherit" })',
    observedRuntimeModels: observed,
    ultraObservedRuntimeModels: ultraObserved,
    source: existsSync(brainDir) ? brainDir : 'official-aliases',
    models,
  };
}

let cachedCatalog = null;
let cachedCatalogAt = 0;

export function discoverAllHarnessModels({ force = false } = {}) {
  if (!force && cachedCatalog && Date.now() - cachedCatalogAt < 15000) return cachedCatalog;
  cachedCatalog = {
    discoveredAt: new Date().toISOString(),
    claude: discoverClaudeModels(),
    codex: discoverCodexModels(),
    antigravity: discoverAntigravityModels(),
  };
  cachedCatalogAt = Date.now();
  return cachedCatalog;
}

/**
 * Classify a task description or profile into a capability tier:
 *   'deep'   -> architecture, security/correctness audit, subtle concurrency/state bugs, toughest challenges
 *   'visual' -> UI/UX, canvas, browser verification, layout, visual understanding
 *   'fast'   -> quick triage, docs, simple formatting, high-volume subagent fan-out
 *   'coding' -> general implementation, tests, adapters, CLI features (default)
 */
export function classifyTaskProfile(taskInput = '') {
  const s = String(taskInput || '').trim().toLowerCase();
  if (s === 'deep' || s === 'visual' || s === 'fast' || s === 'coding') return s;
  if (/\b(architect\w*|security|audit|race|concurren\w*|invariant|hardest|toughest|root[- ]cause|formal|proof|complex bug|adversarial)\b/.test(s)) {
    return 'deep';
  }
  if (/\b(visual\w*|browser|canvas|screenshot|computer[- ]use|layout|design|css|animation|svg|ui polish)\b/.test(s)) {
    return 'visual';
  }
  if (/\b(quick|trivial|triage|rename|typo|format|docs?|readme|summary|smoke|lightweight|fast)\b/.test(s)) {
    return 'fast';
  }
  return 'coding';
}

/**
 * Select the right model & reasoning effort per harness based on official model roles & catalog properties:
 * - Workers (`options.role !== 'frontier_advisor'`, the default for all spawns):
 *   * Codex: ALWAYS uses `Sol` (`intendedRole === 'workhorse'`, priority 1, 500k context, fast/ultrafast) for
 *     `'coding'` and `'deep'` work (scaling reasoning effort to `'high'`/`'xhigh'` on Sol rather than spawning
 *     frontier flagship `Astra`, which has a 272k window and heavy credit draw); `Terra` for `'visual'`; `Luna` for `'fast'`.
 *   * Claude Code: ALWAYS uses `Opus` (`intendedRole === 'workhorse'`, zero subscription drawdown warning) for
 *     `'coding'` and `'deep'` work (scaling effort `'medium'` -> `'high'`), and `Sonnet`/`Haiku` for `'fast'`;
 *     never auto-spawns `Fable` (`model_usage_banner_subscription`) as a swarm worker.
 *   * Antigravity: `pro` (`gemini-4-neon` workhorse) for `'deep'`/`'coding'` and `flash` (`gemini-4-hydrogen`) for `'visual'`/rapid peers.
 */
export function recommendModelsForTask(taskInput = '', catalog = discoverAllHarnessModels(), options = {}) {
  const allowFrontierAdvisor = options?.role === 'frontier_advisor';
  const profile = classifyTaskProfile(taskInput);
  const isClaudeWorkerAllowed = m =>
    allowFrontierAdvisor || (m.intendedRole !== 'frontier_advisor' && !m.hasUsageDrawdownWarning && !/fable/i.test(String(m.id || '')));
  const isCodexWorkerAllowed = m =>
    allowFrontierAdvisor || (m.intendedRole !== 'frontier_advisor' && !/astra/i.test(String(m.id || '')));

  const claudeEligibleAll = (catalog.claude?.models || []).filter(isClaudeWorkerAllowed);
  const claudeMain = claudeEligibleAll.filter(m => m.section === 'main' || m.section === 'alias');
  const codexEligibleAll = (catalog.codex?.models || []).filter(isCodexWorkerAllowed);
  const codexActive = codexEligibleAll.filter(m => !m.isLegacy);
  const codexPool = codexActive.length ? codexActive : codexEligibleAll;

  const findClaude = (...predicates) => {
    for (const pred of predicates) {
      const hit = claudeMain.find(pred) || claudeEligibleAll.find(pred);
      if (hit) return hit;
    }
    return (
      claudeMain.find(m => m.intendedRole === 'workhorse') ||
      claudeMain[0] ||
      claudeEligibleAll[0] || {
        id: 'opus',
        defaultEffort: 'medium',
        recommendedEffort: 'medium',
        intendedRole: 'workhorse',
        efforts: ['low', 'medium', 'high', 'xhigh'],
      }
    );
  };

  const findCodex = (...predicates) => {
    for (const pred of predicates) {
      const hit = codexPool.find(pred) || codexEligibleAll.find(pred);
      if (hit) return hit;
    }
    return (
      codexPool.find(m => m.intendedRole === 'workhorse') ||
      codexPool[0] ||
      codexEligibleAll[0] || {
        id: 'gpt-6.2-sol',
        defaultEffort: 'high',
        intendedRole: 'workhorse',
        efforts: ['low', 'medium', 'high', 'xhigh'],
      }
    );
  };

  let claudeRec, codexRec, agyRec;

  if (profile === 'deep') {
    const cm = allowFrontierAdvisor
      ? findClaude(m => m.intendedRole === 'frontier_advisor', m => m.intendedRole === 'workhorse')
      : findClaude(
          m => m.intendedRole === 'workhorse' && !m.hasUsageDrawdownWarning,
          m => m.family === 'opus' || /opus/i.test(m.id),
        );
    const xm = allowFrontierAdvisor
      ? findCodex(m => m.intendedRole === 'frontier_advisor', m => m.intendedRole === 'workhorse')
      : findCodex(
          m => m.intendedRole === 'workhorse',
          m => /sol\b/i.test(m.id) && !m.isLegacy,
          m => m.priority === 1 && m.intendedRole !== 'frontier_advisor',
        );
    claudeRec = {
      model: cm.id,
      effort: cm.efforts?.includes('high') ? 'high' : (cm.recommendedEffort || cm.defaultEffort || 'high'),
      intendedRole: cm.intendedRole || 'workhorse',
      reason: allowFrontierAdvisor
        ? (cm.description || 'Frontier advisor tier')
        : 'Daily-driver coding workhorse (Opus) at high effort — avoids Fable subscription drawdown on workers',
    };
    codexRec = {
      model: xm.id,
      effort: xm.efforts?.includes('xhigh') ? 'xhigh' : 'high',
      intendedRole: xm.intendedRole || 'workhorse',
      reason: allowFrontierAdvisor
        ? (xm.description || 'Frontier advisor tier')
        : 'Primary Codex workhorse (Sol, priority 1, 500k ctx) at xhigh reasoning — never spawns Astra as a worker',
    };
    agyRec = {
      model: 'pro',
      intendedRole: 'workhorse',
      reason: 'Balanced Pro workhorse (Gemini 4 Neon) for deep engineering & verification',
    };
  } else if (profile === 'visual') {
    const cm = findClaude(
      m => m.intendedRole === 'workhorse' && !m.hasUsageDrawdownWarning,
      m => m.family === 'opus' || /opus/i.test(m.id),
    );
    const xm = findCodex(
      m => m.intendedRole === 'visual',
      m => m.intendedRole === 'workhorse',
    );
    claudeRec = {
      model: cm.id,
      effort: cm.recommendedEffort || 'medium',
      intendedRole: cm.intendedRole || 'workhorse',
      reason: 'Primary Claude workhorse (Opus) for UI & visual implementation without Fable quota burn',
    };
    codexRec = {
      model: xm.id,
      effort: 'high',
      intendedRole: xm.intendedRole || 'visual',
      reason: xm.description || 'Visual understanding & computer-use specialist (Terra / Sol workhorse)',
    };
    agyRec = {
      model: 'flash',
      intendedRole: 'workhorse_fast',
      reason: 'Everyday Flash workhorse (Gemini 4 Hydrogen) for live browser & visual verification',
    };
  } else if (profile === 'fast') {
    const cm = findClaude(
      m => m.intendedRole === 'balanced_fast' && !m.deprecationNotice,
      m => m.intendedRole === 'fast',
    );
    const xm = findCodex(
      m => m.intendedRole === 'fast',
      m => m.intendedRole === 'workhorse',
    );
    claudeRec = {
      model: cm.id,
      effort: 'low',
      intendedRole: cm.intendedRole || 'balanced_fast',
      reason: cm.description || 'Efficient fast tier (Sonnet / Haiku) for well-scoped tasks',
    };
    codexRec = {
      model: xm.id,
      effort: 'medium',
      intendedRole: xm.intendedRole || 'fast',
      reason: xm.description || 'High-volume efficiency tier (Luna) for simpler repeatable tasks',
    };
    agyRec = {
      model: 'flash_lite',
      intendedRole: 'fast',
      reason: 'Lowest-latency lightweight tier (Flash-Lite)',
    };
  } else {
    // 'coding' (standard swarm worker default)
    const cm = findClaude(
      m => m.intendedRole === 'workhorse' && !m.hasUsageDrawdownWarning,
      m => m.family === 'opus' || /opus/i.test(m.id),
    );
    const xm = findCodex(
      m => m.intendedRole === 'workhorse',
      m => /sol\b/i.test(m.id) && !m.isLegacy,
    );
    claudeRec = {
      model: cm.id,
      effort: cm.recommendedEffort || 'medium',
      intendedRole: cm.intendedRole || 'workhorse',
      reason: `${cm.description || 'Primary Claude coding workhorse'} (recommended effort: ${cm.recommendedEffort || 'medium'})`,
    };
    codexRec = {
      model: xm.id,
      effort: 'high',
      intendedRole: xm.intendedRole || 'workhorse',
      reason: `${xm.description || 'Fast, go-to Codex coding workhorse'} (Sol · priority 1 · 500k context)`,
    };
    agyRec = {
      model: 'flash',
      intendedRole: 'workhorse_fast',
      reason: 'Everyday Flash workhorse (Gemini 4 Hydrogen) for rapid parallel agentic execution',
    };
  }

  return {
    profile,
    role: allowFrontierAdvisor ? 'frontier_advisor' : 'worker',
    task: String(taskInput || ''),
    recommendations: {
      claude: claudeRec,
      codex: codexRec,
      antigravity: agyRec,
    },
  };
}

// ── Live Transcript Model + Effort Detection (cached by path + mtimeMs + size) ──
const transcriptModelCache = new Map();

export function detectTranscriptModel(transcriptPath) {
  if (!transcriptPath || !existsSync(transcriptPath)) return null;
  try {
    const st = statSync(transcriptPath);
    const prev = transcriptModelCache.get(transcriptPath);
    if (prev && prev.mtimeMs === st.mtimeMs && prev.size === st.size) return prev.val;

    const extractFromChunk = chunk => {
      let foundModel = null;
      let foundEffort = null;
      for (const line of chunk.split('\n')) {
        if (!line || !line.includes('"model')) continue;
        try {
          const rec = JSON.parse(line);
          const m =
            rec?.payload?.model ||
            rec?.payload?.thread_settings?.model ||
            rec?.payload?.collaboration_mode?.settings?.model ||
            rec?.message?.model ||
            (typeof rec?.model === 'string' ? rec.model : null);
          if (m && m !== 'synthetic' && !m.startsWith('<')) foundModel = m;
          const eff =
            rec?.payload?.reasoning_effort ||
            rec?.payload?.effort ||
            rec?.payload?.collaboration_mode?.settings?.reasoning_effort ||
            rec?.effort ||
            rec?.effortLevel;
          if (eff) foundEffort = eff;
        } catch {}
      }
      return { foundModel, foundEffort };
    };

    // Fast incremental append path: only scan newly appended bytes when a live session grows
    if (prev?.val?.model && st.size > prev.size && st.size - prev.size <= 65536) {
      const delta = readTailBytes(transcriptPath, Math.min(st.size, st.size - prev.size + 1024));
      const { foundModel, foundEffort } = extractFromChunk(delta);
      const val = {
        model: foundModel || prev.val.model,
        effort: foundEffort || (foundModel && foundModel !== prev.val.model ? null : prev.val.effort),
      };
      transcriptModelCache.set(transcriptPath, { mtimeMs: st.mtimeMs, size: st.size, val });
      return val;
    }

    // Walk backwards from EOF in 256KB chunks (up to 4MB) until we hit the most recent model record,
    // so mid-session `/model` switches never revert to `head` after >256KB of tool output!
    let model = null;
    let effort = null;
    const chunkSize = 262144;
    const maxScanBytes = Math.min(st.size, 4 * 1024 * 1024);
    const fd = openSync(transcriptPath, 'r');
    try {
      let endPos = st.size;
      const minPos = Math.max(0, st.size - maxScanBytes);
      while (endPos > minPos && !model) {
        const startPos = Math.max(minPos, endPos - chunkSize);
        const len = endPos - startPos + (endPos < st.size ? 512 : 0); // overlap 512B across chunk seams
        const readLen = Math.min(len, st.size - startPos);
        const buf = Buffer.allocUnsafe(readLen);
        const bytes = readSync(fd, buf, 0, readLen, startPos);
        const textChunk = buf.subarray(0, bytes).toString('utf-8');
        const hit = extractFromChunk(textChunk);
        if (hit.foundModel) {
          model = hit.foundModel;
          if (!effort && hit.foundEffort) effort = hit.foundEffort;
          break;
        }
        if (!effort && hit.foundEffort) effort = hit.foundEffort;
        endPos = startPos;
      }
    } finally {
      closeSync(fd);
    }
    const head = !model && st.size > maxScanBytes ? readHeadBytes(transcriptPath, 65536) : '';
    if (head && !model) {
      const h = extractFromChunk(head);
      if (h.foundModel) model = h.foundModel;
      if (!effort && h.foundEffort) effort = h.foundEffort;
    }
    if (!model) {
      const sample = (head || readHeadBytes(transcriptPath, 65536)) + '\n' + readTailBytes(transcriptPath, 262144);
      for (const m of sample.matchAll(/"model"\s*:\s*"([^"]+)"/g)) {
        if (m[1] && m[1] !== 'synthetic' && !m[1].startsWith('<')) model = m[1];
      }
      for (const e of sample.matchAll(/"(?:effort|reasoning_effort|effortLevel)"\s*:\s*"([^"]+)"/g)) {
        if (e[1]) effort = e[1];
      }
    }
    const val = model ? { model, effort } : null;
    transcriptModelCache.set(transcriptPath, { mtimeMs: st.mtimeMs, size: st.size, val });
    return val;
  } catch {
    return null;
  }
}

export function detectAntigravityConversationModel(conversationId, fallbackModel = null) {
  if (!conversationId) return fallbackModel ? { model: fallbackModel, effort: null } : null;
  const logPath = join(HOME, '.gemini', 'antigravity', 'brain', conversationId, '.system_generated', 'logs', 'transcript.jsonl');
  const detected = detectTranscriptModel(logPath);
  if (detected?.model) return detected;
  return fallbackModel ? { model: fallbackModel, effort: null } : null;
}

export function formatShortModelBadge(info) {
  if (!info?.model) return '';
  const m = String(info.model)
    .replace(/^claude-/, '')
    .replace(/^gemini-4-/, 'g4-');
  return info.effort ? `${m} (${info.effort})` : m;
}
