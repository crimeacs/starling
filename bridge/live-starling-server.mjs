#!/usr/bin/env node
/**
 * Starling v2 Real-Time Live Swarm Server & Multi-Harness Cockpit (`http://127.0.0.1:4399/`).
 *
 * Architecture & Safety Guarantees:
 * - Claude Code (`claude`) and Codex (`codex`) run in their genuine harnesses via `hcom`.
 * - Antigravity participants NEVER use `hcom agy` PTY/hook wrapping; they run 100% inside
 *   Google's official Antigravity harness (`Antigravity.app` / `ConversationService`),
 *   with live `runState` + native child conversations read from `ConversationService` and
 *   incoming messages relayed to autonomous peers via official first-party `agentapi send-message`.
 * - Single authoritative unbound event follower (`hcom events --follow --full --after-id <cursor>`)
 *   persisting validated JSONL lines to `runtime/journal-stream.jsonl`, handling `db_reset`,
 *   respawning with bounded backoff on unexpected exit, and pushing real-time SSE frames
 *   over `GET /api/stream` (<150ms coalesced latency).
 * - Enriches Codex native subagents via O(delta-bytes) rollout reading (`bridge/codex-children.mjs`)
 *   and enriches tasks, artifacts, threads, open help requests, and handoffs from `PROJECT_ROOM.md`
 *   + `adapter/room-brief.mjs`.
 * - Protects mutating localhost `POST` routes against cross-origin / DNS-rebinding attacks via
 *   `Host` + `Origin` + `X-Starling-Token` checks, and revalidates `(id, incarnation, sessionId)`
 *   before any session-targeted operation.
 */
import { createServer } from 'node:http';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  unwatchFile,
  watch,
  watchFile,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { loadJournalTail, projectHcomState } from '../adapter/project-hcom.mjs';
import * as visualBeatsMod from '../adapter/visual-beats.mjs';
import { cardIsLive, lastThreadByAgent, leadWaiting } from '../adapter/live-state.mjs';
import { variantForProvider } from '../ui/starling.mjs';
import { normalizeModel } from '../ui/swarm-ui.mjs';
import { readCodexNativeChildren } from './codex-children.mjs';
import { createLeadNotice, leadNudgeRelayOn } from './lead-notice.mjs';
import { runnableSender, runnableText, starlingCommand } from './runnable.mjs';
import { createWorkDispatch, createOrchestration, stopReportOrigin } from './orchestration.mjs';
import { createJournalMessages, createSwarmEndsReader, journalStoppedMembers, loadSwarmEnds, resolveSwarmLifecycle, saveSwarmEnd, vanishedSwarmEndRecord } from './swarm-end.mjs';
import { otherSwarmsOf } from './goal-ties.mjs';
import { IDLE_END_NOTE } from './swarm-quiet.mjs';
import { inferThreadFromReply, isBareAckMessage, journalBoard } from './swarm-work.mjs';
import { deliveryOf, summaryOfRecord } from './end-summary.mjs';
import {
  getActiveMaintainerJobs,
  hasAutonomousMaintainerRun,
  readMaintainerStatus,
  setActiveMaintainerJob,
} from './swarm-maintainer.mjs';
import {
  closeFastSqliteTailer,
  execHcomFastAsync,
  HCOM_STATE_DIR,
  initFastSqliteTailer,
  readSqliteEventsFromPathSync,
  spawnHcomFast,
  tailEventsFromSqliteSync,
  HCOM_ENV_SHOWN,
  hcomEnvAsync,
} from './hcom-fast.mjs';
import {
  observeAntigravityNativeChildren,
  observeClaudeNativeChildren,
  readAntigravitySubagentSpecs,
  readAntigravityTranscriptActivity,
} from './native-children-observer.mjs';
import {
  detectAntigravityConversationModel,
  detectTranscriptModel,
  discoverAllHarnessModels,
  formatShortModelBadge,
  recommendModelsForTask,
} from './model-catalog.mjs';
import {
  distillSwarmTabLabel,
  homeRoomFile,
  loadSwarmsRegistry,
  partitionSwarmSessions,
  slugifySwarmId,
  rememberThreadOrigin,
  sendWithLeadInbox,
  claimInboxAsync,
  swarmsForMessageEvent,
  upsertSwarmSession,
} from './multi-swarm.mjs';
import {
  filterStageAgentsForEpoch,
  normalizeGoalKey,
  parseUtcMs,
  resolveGoalEpoch,
} from './goal-epoch.mjs';
import { writeSwarmBoardProjection } from './project-to-swarm-board.mjs';
import { createFilePublisher, failureDetail, warnOperation } from './resilient-io.mjs';
import { createStatusHistory, goalActiveTime, noteWorkingStatus } from './goal-clock.mjs';
import { findStalls, newestStatus, waitOfStatus } from './stalls.mjs';
import { createMergeReceipts } from './swarm-review.mjs';
import { findRelayedMessage, readAntigravityTrajectoryCapacity } from './agy-trajectory.mjs';
import { verifiedCardsReady } from './integrator.mjs';
import { autoArchiveSwarmTabs, loadSwarmTabs, snapshotView, updateSwarmTabs } from './swarm-tabs.mjs';
import { openingSwarm, untouchedHome } from './home-tab.mjs';
import { agentSteps, beatFirsts, spawnFirsts, swarmFirsts } from './agent-steps.mjs';
import { createTokenLedger, readAntigravityTranscriptTokens } from './token-usage.mjs';
import { refreshLsCredentials, agentApiPrefix, defaultAgentApi } from './agy-ls.mjs';
import * as newSwarm from './new-swarm.mjs';
import { createAgyRelay, RELAY_RETRY_DELAYS_MS } from './agy-relay.mjs';
import { antigravitySpawnArgv, claudeTrustedKey, describeHcomError, explainLaunch, gitMainTop, launchEnv, readClaudeConfig, scaleClaudeArgv } from './spawn-launch.mjs';
// Per bird: the last computed steps and the inputs they were computed from.
const agentStepsMemo = new Map();

// Item 16: every status event since the goal began, read from hcom's database (the journal
// window evicts old ones). Refreshed at most once a second across all swarm builds.
let statusHistory = null;
let statusHistoryAt = 0;
let statusHistoryOk = false;
const goalClockMemo = new Map();
function goalStatusEvents(instances) {
  statusHistory ??= createStatusHistory(join(HCOM_STATE_DIR, 'hcom.db'));
  if (Date.now() - statusHistoryAt > 1000) {
    statusHistoryAt = Date.now();
    statusHistoryOk = statusHistory.refresh();
  }
  return statusHistoryOk ? statusHistory.eventsFor(instances) : null;
}

// Semantic token tracking (#tokens-contract): each bird's token use, read from its harness's own
// records by bridge/token-usage.mjs. Read in the background, at most 24 MB per pass, so a first
// read of a large transcript never stalls a snapshot; a snapshot only takes the cached result.
const tokenLedger = createTokenLedger();
const tokenRows = new Map();
const tokenInterval = setInterval(() => {
  if (!tokenRows.size) return;
  try {
    tokenLedger.refresh([...tokenRows.values()], { budgetBytes: 24 << 20 });
  } catch (err) {
    console.error('[tokens] warning:', err?.message || err);
  }
}, 3000);
tokenInterval.unref?.();

const execFileAsync = promisify(execFile);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RUNTIME_DIR = join(ROOT, 'runtime');
const HCOM_ENV = join(RUNTIME_DIR, 'hcom-env.sh');
const JOURNAL_FILE = join(RUNTIME_DIR, 'journal-stream.jsonl');
// R10/R11: the whole journal's messages, for the list of birds tied to a goal on an end record.
const wholeJournalMessages = createJournalMessages(JOURNAL_FILE);
const RECEIPTS_FILE = join(RUNTIME_DIR, 'ui-send-receipts.jsonl');
const AGY_SESSIONS_FILE = join(RUNTIME_DIR, 'antigravity-sessions.json');
const AGY_RELAYED_FILE = join(RUNTIME_DIR, 'agy-relayed-ids.json');
const AGY_LS_ENV_FILE = join(RUNTIME_DIR, 'agy-ls-env.json');
const SWARM_LEAD_FILE = join(RUNTIME_DIR, 'swarm-lead.json');
const SWARM_WORK_FILE = join(RUNTIME_DIR, 'swarm-work.json');
const GOAL_EPOCHS_FILE = join(RUNTIME_DIR, 'goal-epochs.json');
const SWARM_TABS_FILE = join(RUNTIME_DIR, 'swarm-tabs.json');
let lastSwarmTabs = { hidden: [], order: [], revision: 0 };
function swarmTabPreferences() {
  try { lastSwarmTabs = loadSwarmTabs(SWARM_TABS_FILE); }
  catch (err) { console.error('[swarm-tabs]', err.message); }
  return lastSwarmTabs;
}
const PID_FILE = join(RUNTIME_DIR, 'live-starling-bridge.pid');
const IPC_TOKEN_FILE = join(RUNTIME_DIR, 'bridge-ipc.token');
const ROOM_FILE = join(ROOT, 'PROJECT_ROOM.md');
const getHomeRoomFile = () => homeRoomFile(ROOT, RUNTIME_DIR);
const ROOM = 'starling-room';
const PORT = Number(process.env.STARLING_PORT || 4399);
const BRIDGE_STARTED_AT = new Date().toISOString();
// Capture once: the checkout's HEAD may change while this process still serves older code.
const BRIDGE_REVISION = (() => {
  try {
    return execFileSync('git', ['-C', ROOT, 'rev-parse', '--verify', 'HEAD'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000,
    }).trim() || null;
  } catch { return null; }
})();
const CSRF_TOKEN = randomBytes(24).toString('hex');
const UI_VERSION = 'fable-v020-v91';

const autoMaintainerEpochs = new Set();

function launchAutonomousMaintainerJob(targetSwarm, { action = 'fix', goalStartedAt = null } = {}) {
  const jobs = getActiveMaintainerJobs();
  if (jobs[targetSwarm]?.status === 'running') return false;
  if (Object.values(jobs).some(j => j?.status === 'running')) return false;
  if (goalStartedAt) autoMaintainerEpochs.add(`${targetSwarm}::${goalStartedAt}`);
  const startedAt = new Date().toISOString();
  setActiveMaintainerJob(targetSwarm, { action, status: 'running', startedAt, autonomous: true });
  scheduleBroadcast(true);
  const child = spawn(
    process.execPath,
    [join(ROOT, 'starling'), 'maintainer', 'fix', '--swarm', targetSwarm, '--json'],
    { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
  child.on('close', code => {
    if (code === 0) {
      setActiveMaintainerJob(targetSwarm, null);
    } else {
      setActiveMaintainerJob(targetSwarm, {
        action,
        status: 'failed',
        startedAt,
        error: stderr.trim().slice(0, 240) || `Maintainer exited with code ${code}`,
      });
      setTimeout(() => {
        if (getActiveMaintainerJobs()[targetSwarm]?.status === 'failed') {
          setActiveMaintainerJob(targetSwarm, null);
          scheduleBroadcast(true);
        }
      }, 25000);
    }
    readMaintainerStatus({ root: ROOT, runtimeDir: RUNTIME_DIR, fresh: true });
    lastBuiltSnapshot = null;
    scheduleBroadcast(true);
  });
  return true;
}

function maybeTriggerAutonomousMaintainer(swarms) {
  if (process.env.STARLING_DISABLE_AUTO_MAINTAINER === '1') return;
  if (/(?:^|\/)(?:tmp|var\/folders)\//i.test(String(ROOT).replace(/\\/g, '/'))) return;
  for (const sw of swarms || []) {
    if (!sw?.id || sw.stage?.lifecycle?.state === 'ended') continue;
    if (sw.stage?.lifecycle?.complete !== true) continue;
    if (sw.stage?.lifecycle?.awaitingIntegration) continue;
    const goalStartedAt = sw.goal?.startedAt || null;
    if (!goalStartedAt) continue;
    const epochKey = `${sw.id}::${goalStartedAt}`;
    if (autoMaintainerEpochs.has(epochKey)) continue;
    if (hasAutonomousMaintainerRun({ root: ROOT, runtimeDir: RUNTIME_DIR, swarmId: sw.id, goalStartedAt })) {
      autoMaintainerEpochs.add(epochKey);
      continue;
    }
    launchAutonomousMaintainerJob(sw.id, { action: 'fix', goalStartedAt });
    break;
  }
}

// Bounded cache of historical SQLite event metadata (`${gen}:${id}` -> { ts, from, text } | false)
// so cards whose lastEventId rolled past the 4,000-row RAM journal window still keep exact timestamps.
const sqliteEventMetaCache = new Map();
function lookupEventMeta(gen, eventId, ramById) {
  if (!Number.isSafeInteger(eventId) || eventId <= 0) return null;
  const inRam = ramById?.get(eventId);
  if (inRam) {
    const ms = parseUtcMs(inRam.ts || inRam.timestamp);
    return {
      ts: Number.isFinite(ms) ? new Date(ms).toISOString() : null,
      from: inRam.data?.from || inRam.instance || null,
      text: typeof inRam.data?.text === 'string' ? inRam.data.text : '',
    };
  }
  const cacheKey = `${gen}:${eventId}`;
  if (sqliteEventMetaCache.has(cacheKey)) return sqliteEventMetaCache.get(cacheKey) || null;
  let found = null;
  try {
    const dbPath = join(HCOM_STATE_DIR, 'hcom.db');
    const ev = existsSync(dbPath) ? readSqliteEventsFromPathSync(dbPath, eventId - 1, 1)?.events?.find(e => e?.id === eventId) : null;
    if (ev) {
      const ms = parseUtcMs(ev.ts || ev.timestamp);
      found = {
        ts: Number.isFinite(ms) ? new Date(ms).toISOString() : null,
        from: ev.data?.from || ev.instance || null,
        text: typeof ev.data?.text === 'string' ? ev.data.text : '',
      };
    }
  } catch {}
  if (sqliteEventMetaCache.size >= 4096) sqliteEventMetaCache.delete(sqliteEventMetaCache.keys().next().value);
  sqliteEventMetaCache.set(cacheKey, found || false);
  return found;
}

// R11: the delivery of an ended swarm (the last candidate that names the goal's file, and the
// verdict on it), read once per end from the swarm's journal. Null when the journal shows none.
const endDeliveries = new Map();
function endDelivery(desc, record, board, goal) {
  const key = `${desc.id}|${record?.endedAt || ''}`;
  if (endDeliveries.has(key)) return endDeliveries.get(key);
  let delivery = null;
  try {
    delivery = deliveryOf({ events: desc.events, goal: record?.goal || goal, board, goalStartedAt: record?.goalStartedAt, endedAt: record?.endedAt, swarm: desc.id });
    if (delivery?.file) {
      const found = [delivery.file, ...[desc.directory, ROOT].filter(Boolean).map(folder => join(folder, delivery.file))].find(path => isAbsolute(path) && existsSync(path));
      if (found) delivery = { ...delivery, path: found };
    }
  } catch (err) {
    console.error('[end-summary] delivery warning:', err?.message || err);
  }
  if (endDeliveries.size > 64) endDeliveries.clear();
  endDeliveries.set(key, delivery);
  return delivery;
}

function checkCardArtifactOnDisk(rawArtifact, swarmDir, extraDirs = []) {
  const first = String(rawArtifact || '')
    .replace(/^[`'"\s]+|[`'"\]\s]+$/g, '')
    .split(/\s*(?:[,;|]|\s+\+)\s*/)[0]
    .trim();
  if (!first || /^https?:\/\//i.test(first) || /[*?<>|]/.test(first)) return null;
  if (!(/[\\/]/.test(first) || /\.[a-z0-9]{1,8}$/i.test(first))) return null;
  const bases = [...new Set([swarmDir, ROOT, ...extraDirs].filter(Boolean).map(p => resolve(p)))];
  const within = (cand, base) => {
    const rel = relative(base, cand);
    return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
  };
  let hasAllowedCandidate = false;
  for (const base of bases) {
    const abs = resolve(base, first);
    if (!within(abs, base) && !within(abs, ROOT)) continue;
    hasAllowedCandidate = true;
    try {
      const st = statSync(abs);
      if (st.isFile() || st.isDirectory()) {
        const rel = relative(base, abs) || basename(abs);
        return {
          path: rel === '..' || rel.startsWith(`..${sep}`) ? (relative(ROOT, abs) || basename(abs)) : rel,
          exists: true,
          modifiedAt: st.mtime.toISOString(),
          sizeBytes: st.isFile() ? st.size : null,
        };
      }
    } catch {}
  }
  // Only flag missing when an explicit relative path (`dir/file.ext`) was claimed and not found.
  if (hasAllowedCandidate && /[\\/]/.test(first)) {
    return { path: first, exists: false, modifiedAt: null, sizeBytes: null };
  }
  return null;
}

let cachedEarliestJournalTs = null;
let cachedEarliestJournalKey = '';
function resolveSwarmStartedAt(eventsSnap = [], swarmId = 'starling') {
  const normIso = raw => {
    if (typeof raw !== 'string') return null;
    const s = raw.trim();
    if (!s) return null;
    const withZ = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(s) ? `${s.replace(' ', 'T')}Z` : s;
    const ms = Date.parse(withZ);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  };
  if (swarmId === 'starling') {
    if (existsSync(JOURNAL_FILE)) {
      const HEAD_BYTES = 4096;
      let fd;
      try {
        const st = statSync(JOURNAL_FILE);
        const cacheKey = st.size >= HEAD_BYTES ? `${st.ino}:full` : `${st.ino}:${st.size}:${st.mtimeMs}`;
        if (cachedEarliestJournalKey !== cacheKey) {
          let foundTs = null;
          if (st.size > 0) {
            fd = openSync(JOURNAL_FILE, 'r');
            const buf = Buffer.allocUnsafe(Math.min(HEAD_BYTES, st.size));
            let offset = 0;
            while (offset < buf.length) {
              const n = readSync(fd, buf, offset, buf.length - offset, offset);
              if (n <= 0) break;
              offset += n;
            }
            const truncated = st.size > HEAD_BYTES && offset === HEAD_BYTES;
            const lines = buf.subarray(0, offset).toString('utf-8').split('\n');
            // Drop the trailing line when the 4 KB cap cut mid-file.
            if (truncated && lines.length > 1) lines.pop();
            for (const l of lines) {
              if (!l.trim()) continue;
              let parsed;
              try { parsed = JSON.parse(l); } catch { continue; }
              if (parsed?.db_reset) { foundTs = null; continue; }
              const iso = normIso(parsed?.ts || parsed?.timestamp);
              if (iso) {
                foundTs = iso;
                break;
              }
            }
          }
          cachedEarliestJournalTs = foundTs;
          cachedEarliestJournalKey = cacheKey;
        }
      } catch {
        cachedEarliestJournalTs = null;
        cachedEarliestJournalKey = '';
      } finally {
        if (fd !== undefined) {
          try { closeSync(fd); } catch {}
        }
      }
    } else {
      cachedEarliestJournalTs = null;
      cachedEarliestJournalKey = '';
    }
    if (cachedEarliestJournalTs) return cachedEarliestJournalTs;
  }
  for (const ev of eventsSnap) {
    const iso = normIso(ev?.ts || ev?.timestamp);
    if (iso) return iso;
  }
  return null;
}

function distillGoalHeadline(rawGoal = '') {
  const clean = String(rawGoal || '').trim();
  if (!clean) return 'Set swarm goal…';
  const firstLine = clean.split(/\r?\n/)[0].trim().replace(/^[-*#>\s]+/, '');
  if (firstLine.length <= 74) return firstLine;
  const clause = firstLine.split(/\s+[—–]\s+|\.\s+/)[0].trim();
  if (clause.length <= 74) return clause;
  return clause.slice(0, 71).replace(/\s+\S*$/, '') + '…';
}

function updateGoalInProjectRoom(
  newGoalText,
  {
    keepWork = false,
    roomFile = ROOM_FILE,
    previousGoal = '',
    previousExplicitGoal = '',
    ownedBlankRoomBefore = false,
  } = {},
) {
  const trimmed = String(newGoalText || '').replace(/\r\n?/g, '\n').trim();
  if (!trimmed) throw new Error('Goal cannot be empty');
  if (trimmed.length > 4000) throw new Error('Goal exceeds 4000 characters');
  {
    const gLines = trimmed.split('\n');
    let fence = null;
    const kept = [];
    for (let i = 0; i < gLines.length; i++) {
      const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(gLines[i]);
      if (fence) {
        if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
        continue;
      }
      if (marker) {
        fence = marker[1];
        kept.push('');
        continue;
      }
      if (/^ {0,3}#{1,2}[ \t]+(.+?)\s*$/.test(gLines[i])) break;
      kept.push(gLines[i]);
    }
    if (kept.join('\n').trim() !== trimmed) {
      throw new Error('Goal cannot contain # / ## section headings or fenced code blocks');
    }
  }
  const existing = existsSync(roomFile) ? readFileSync(roomFile, 'utf-8') : '# Project room\n\n## Goal\n\n';
  const rawLines = existing.split(/\r\n?|\n/);

  // Mirror adapter/room-brief.mjs proseLines, roomSections, roomCells, and roomRows exactly so
  // code fences, 0..3-space indented headings, closing hashes, escaped/backtick pipes, and
  // multi-column participant tables match the reader 1-for-1 without touching unrelated prose.
  const computeSpans = lines => {
    const fenced = new Array(lines.length).fill(false);
    let fence = null;
    for (let i = 0; i < lines.length; i++) {
      const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(lines[i]);
      if (fence) {
        fenced[i] = true;
        if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) {
          fence = null;
        }
        continue;
      }
      if (marker) {
        fence = marker[1];
        fenced[i] = true;
      }
    }
    const spans = [];
    let cur = null;
    for (let i = 0; i < lines.length; i++) {
      if (fenced[i]) continue;
      const heading = /^ {0,3}(#{1,2})[ \t]+(.+?)\s*$/.exec(lines[i]);
      if (heading) {
        if (cur) cur.end = i;
        const name = heading[2].replace(/\s+#+$/, '').trim().toLowerCase();
        cur = heading[1] === '##' ? { name, headingIdx: i, start: i + 1, end: lines.length } : null;
        if (cur) spans.push(cur);
      }
    }
    return { fenced, spans };
  };

  const extractFencedBlocks = (lines, fenced, start, end) => {
    const blocks = [];
    let i = start;
    while (i < end) {
      if (!fenced[i]) {
        i++;
        continue;
      }
      const block = [];
      while (i < end && fenced[i]) {
        block.push(lines[i]);
        i++;
      }
      if (blocks.length > 0) blocks.push('');
      blocks.push(...block);
    }
    return blocks;
  };

  const parseRowTokens = line => {
    const cells = [''];
    const rawCells = [''];
    const tokens = line.trim().match(/\\[\\|`]|`+|\||[^\\`|]+|\\/g) ?? [];
    let delimiters = 0;
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (token === '|') {
        cells.push('');
        rawCells.push('');
        delimiters++;
        continue;
      }
      if (token.startsWith('`')) {
        const end = tokens.indexOf(token, i + 1);
        if (end !== -1) {
          cells[cells.length - 1] += tokens.slice(i + 1, end).join('').replace(/\\\|/g, '|');
          rawCells[rawCells.length - 1] += tokens.slice(i, end + 1).join('');
          i = end;
          continue;
        }
      }
      cells[cells.length - 1] += token.length === 2 && token[0] === '\\' ? token[1] : token;
      rawCells[rawCells.length - 1] += token;
    }
    if (!delimiters) return null;
    if (tokens[0] === '|') {
      cells.shift();
      rawCells.shift();
    }
    if (tokens.at(-1) === '|') {
      cells.pop();
      rawCells.pop();
    }
    return { cells: cells.map(c => c.trim()), rawCells: rawCells.map(c => c.trim()) };
  };

  let nextLines = rawLines.slice();
  const initialScan = computeSpans(nextLines);
  const goalSpans = initialScan.spans.filter(s => s.name === 'goal');
  let oldGoalSlice = '';
  if (goalSpans.length > 0) {
    const goalProse = [];
    for (const gs of goalSpans) {
      for (let i = gs.start; i < gs.end; i++) {
        goalProse.push(initialScan.fenced[i] ? '' : nextLines[i]);
      }
    }
    oldGoalSlice = goalProse.join('\n').trim();
    const trimmedLines = trimmed.split('\n');
    for (let g = goalSpans.length - 1; g >= 0; g--) {
      const gs = goalSpans[g];
      const preservedFences = extractFencedBlocks(nextLines, initialScan.fenced, gs.start, gs.end);
      const replacement = g === 0
        ? (preservedFences.length ? ['', ...trimmedLines, '', ...preservedFences, ''] : ['', ...trimmedLines, ''])
        : (preservedFences.length ? ['', ...preservedFences, ''] : ['']);
      nextLines.splice(gs.start, gs.end - gs.start, ...replacement);
    }
  } else {
    nextLines = `# Project room\n\n## Goal\n\n${trimmed}\n\n${existing}`.split(/\r\n?|\n/);
  }

  // When switching to a brand-new goal headline, start ## Work, ## Finished means, questions,
  // review, and participant responsibilities clean using the reader's exact grammar while
  // preserving excluded fenced blocks on disk.
  const explicitPrior = String(previousExplicitGoal || '').trim();
  const effectivePrior = String(previousGoal || '').trim() || oldGoalSlice;
  const priorOwnedDisk =
    !explicitPrior ||
    normalizeGoalKey(oldGoalSlice) === normalizeGoalKey(explicitPrior) ||
    (!oldGoalSlice && ownedBlankRoomBefore === true);
  const hadForeignDiskWork = !priorOwnedDisk;
  const headlineChanged = Boolean(effectivePrior) && normalizeGoalKey(effectivePrior) !== normalizeGoalKey(trimmed);
  const isNewGoal = hadForeignDiskWork || headlineChanged;
  if (isNewGoal && !keepWork) {
    const clearSectionByName = (secName, coreLines) => {
      const { fenced, spans } = computeSpans(nextLines);
      const matching = spans.filter(s => s.name === secName);
      for (let m = matching.length - 1; m >= 0; m--) {
        const sp = matching[m];
        const preservedFences = extractFencedBlocks(nextLines, fenced, sp.start, sp.end);
        const baseCore = m === 0 ? coreLines : [];
        const body = [];
        if (baseCore.length || preservedFences.length) body.push('');
        body.push(...baseCore);
        if (baseCore.length && preservedFences.length) body.push('');
        body.push(...preservedFences);
        body.push('');
        nextLines.splice(sp.start, sp.end - sp.start, ...body);
      }
    };
    clearSectionByName('work', [
      '| Task | Owner | Current state / blocker | Artifact or evidence |',
      '|---|---|---|---|',
    ]);
    clearSectionByName('finished means', []);
    clearSectionByName('questions awaiting answers', []);
    clearSectionByName('review and result', []);

    const { fenced, spans } = computeSpans(nextLines);
    const partCols = [/^agent$|^name$/i, /harness|session/i, /responsibility|^role$/i];
    for (const sp of spans.filter(s => s.name === 'participants')) {
      for (let i = sp.start; i + 1 < sp.end; i++) {
        if (fenced[i] || fenced[i + 1]) continue;
        const hdr = parseRowTokens(nextLines[i]);
        const div = parseRowTokens(nextLines[i + 1]);
        if (
          !hdr ||
          !div ||
          hdr.cells.length !== div.cells.length ||
          !div.cells.every(cell => /^:?-{3,}:?$/.test(cell))
        ) {
          continue;
        }
        const positions = partCols.map(re => hdr.cells.findIndex(h => re.test(h)));
        if (positions.includes(-1)) continue;
        const [agentPos, , respPos] = positions;
        i += 2;
        for (; i < sp.end; i++) {
          if (fenced[i]) break;
          const row = parseRowTokens(nextLines[i]);
          if (!row) break;
          if (row.cells.length !== hdr.cells.length || !row.cells[agentPos]) continue;
          row.rawCells[respPos] = '';
          nextLines[i] = `| ${row.rawCells.join(' | ')} |`;
        }
      }
    }
  }
  const nextMd = nextLines.join('\n');
  let writeTarget = roomFile;
  if (existsSync(roomFile) && typeof realpathSync === 'function') {
    try { writeTarget = realpathSync(roomFile); } catch {}
  }
  const tmp = `${writeTarget}.tmp.${process.pid}`;
  writeFileSync(tmp, nextMd);
  renameSync(tmp, writeTarget);
}

mkdirSync(RUNTIME_DIR, { recursive: true });
mkdirSync(HCOM_STATE_DIR, { recursive: true });
void initFastSqliteTailer();

function writeAtomic(filePath, content, mode) {
  const tmp = `${filePath}.tmp.${process.pid}`;
  try {
    writeFileSync(tmp, content, { mode });
    chmodSync(tmp, mode);
    renameSync(tmp, filePath);
  } catch (err) {
    try { unlinkSync(tmp); } catch {}
    throw err;
  }
}

function writeJsonAtomic(filePath, value, mode = 0o644) {
  writeAtomic(filePath, JSON.stringify(value, null, 2) + '\n', mode);
}

// Persist startup Antigravity LS credentials if launched from inside Antigravity
if (process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN) {
  writeJsonAtomic(
    AGY_LS_ENV_FILE,
    {
      lsAddress: process.env.ANTIGRAVITY_LS_ADDRESS,
      csrfToken: process.env.ANTIGRAVITY_CSRF_TOKEN,
      projectId: process.env.ANTIGRAVITY_PROJECT_ID || '',
      agentApi: defaultAgentApi(),
      updatedAt: new Date().toISOString(),
    },
    0o600,
  );
}

const cachedLsCredsByProject = new Map();
function getLsCredentials(force = false, projectId = '') {
  const targetProjectId = String(projectId || '').trim();
  const cacheKey = targetProjectId || 'default';
  const cached = cachedLsCredsByProject.get(cacheKey);
  if (!force && cached && Date.now() - cached.at < 10000) return cached.creds;
  let creds = {
    lsAddress: process.env.ANTIGRAVITY_LS_ADDRESS || '',
    csrfToken: process.env.ANTIGRAVITY_CSRF_TOKEN || '',
    projectId: process.env.ANTIGRAVITY_PROJECT_ID || '',
    agentApi: defaultAgentApi(),
  };
  if (existsSync(AGY_LS_ENV_FILE)) {
    try {
      const disk = JSON.parse(readFileSync(AGY_LS_ENV_FILE, 'utf-8')) || {};
      if (disk.lsAddress && disk.csrfToken) {
        creds = {
          lsAddress: disk.lsAddress,
          csrfToken: disk.csrfToken,
          projectId: disk.projectId || creds.projectId,
          agentApi: disk.agentApi || creds.agentApi,
        };
      }
    } catch {}
  }
  // The LS moves when Antigravity restarts: follow its daemon files instead of a dead cached port (#14466).
  // Keep per-project refreshes from clobbering the shared default env file.
  const refreshed = refreshLsCredentials(creds, {
    envFile: targetProjectId ? null : AGY_LS_ENV_FILE,
    ...(targetProjectId ? { projectId: targetProjectId } : {}),
  });
  cachedLsCredsByProject.set(cacheKey, { creds: refreshed, at: Date.now() });
  return refreshed;
}

function loadAgySessions() {
  if (!existsSync(AGY_SESSIONS_FILE)) return {};
  try { return JSON.parse(readFileSync(AGY_SESSIONS_FILE, 'utf-8')) || {}; } catch { return {}; }
}

const relayedKeys = new Set();
if (existsSync(AGY_RELAYED_FILE)) {
  try {
    for (const item of JSON.parse(readFileSync(AGY_RELAYED_FILE, 'utf-8')) || []) {
      relayedKeys.add(String(item));
    }
  } catch {}
}
function saveRelayedKeys() {
  writeJsonAtomic(AGY_RELAYED_FILE, [...relayedKeys].slice(-1000));
}

// Bounded in-memory event window for M1 efficiency (full log remains on disk in JOURNAL_FILE)
const acc = loadJournalTail(JOURNAL_FILE, { maxEvents: 2000 });
// R7: delivery to Antigravity peers (retries, the undelivered records the board reads): bridge/agy-relay.mjs.
const relayDelays = String(process.env.STARLING_AGY_RELAY_DELAYS_MS || '').split(',').map(Number).filter(ms => Number.isFinite(ms) && ms > 0);
const agyRelay = createAgyRelay({
  file: join(RUNTIME_DIR, 'agy-undelivered.json'),
  credentials: (force, projectId) => getLsCredentials(force, projectId),
  binding: recipient => loadAgySessions()[recipient] || null,
  delivered: { has: key => relayedKeys.has(key), add: key => { relayedKeys.add(key); saveRelayedKeys(); } },
  // Do not ask a language server the reader is already backing off from any sooner than the reader will.
  holdOffMs: convId => {
    const entry = agyConvCache.get(convId);
    if (!entry?.unavailable || !entry.failures) return 0;
    return Math.max(0, entry.checkedAt + Math.min(AGY_CONV_FRESH_MS * 2 ** (entry.failures - 1), AGY_CONV_BACKOFF_MAX_MS) - Date.now());
  },
  // After a send that got no answer: is its header in the conversation? Read-only, and it runs after the wait above.
  confirm: (job, creds) => findRelayedMessage(job.conversationId, creds, job.marker),
  onFailure: (convId, text) => orchestration.observeQuotaFailure(convId, text),
  onChange: () => scheduleBroadcast(true),
  delays: relayDelays.length ? relayDelays : RELAY_RETRY_DELAYS_MS,
  ...(Number(process.env.STARLING_AGY_RELAY_ATTEMPT_MS) > 0 ? { attemptTimeoutMs: Number(process.env.STARLING_AGY_RELAY_ATTEMPT_MS) } : {}),
});
// Seed pre-existing message events as already relayed so bridge restarts never double-prompt peers.
// The exception is a message that was still being retried when the bridge stopped: it never arrived, or
// (`unsure`) its last attempt got no answer and its conversation is read before anything is sent again.
const relayResume = agyRelay.pendingAfterRestart(acc.events);
const relayUnsure = new Set(relayResume.filter(item => item.unsure).map(item => item.key));
const relayResumeKeys = new Set(relayResume.flatMap(item => [item.key, String(item.event.id)]));
function canonicalReplyToken(ev) {
  const r = ev?.data?._relay;
  if (r && Number.isInteger(r.id) && typeof r.short === 'string' && /^[A-Z0-9]{4}$/.test(r.short)) {
    return `${r.id}:${r.short}`;
  }
  return typeof ev?.id === 'number' ? String(ev.id) : null;
}

const recentThreadByEventId = new Map();
function rememberEventThread(ev) {
  if (ev?.type !== 'message' || typeof ev.id !== 'number') return;
  const thread = String(ev.data?.thread || '').trim().replace(/^#/, '');
  if (!thread) return;
  const keys = [];
  const token = canonicalReplyToken(ev);
  if (token) keys.push(token);
  if (!Object.hasOwn(ev.data || {}, '_relay')) {
    const localKey = String(ev.id);
    if (!keys.includes(localKey)) keys.push(localKey);
  }
  for (const key of keys) {
    recentThreadByEventId.set(key, thread);
    if (recentThreadByEventId.size > 4000) {
      const oldest = recentThreadByEventId.keys().next().value;
      if (oldest !== undefined) recentThreadByEventId.delete(oldest);
    }
  }
}

for (const ev of acc.events) {
  if (ev?.type === 'message' && typeof ev.id === 'number') {
    rememberEventThread(ev);
    if (!relayResumeKeys.has(String(ev.id))) relayedKeys.add(String(ev.id));
    for (const r of Array.isArray(ev.data?.delivered_to) ? ev.data.delivered_to : []) {
      if (!relayResumeKeys.has(`${ev.id}:${r}`)) relayedKeys.add(`${ev.id}:${r}`);
    }
  }
}
saveRelayedKeys();

async function relayToOfficialAntigravity(ev) {
  if (ev?.type !== 'message' || typeof ev.id !== 'number' || relayedKeys.has(String(ev.id))) return;
  const d = ev.data || {};
  // Malformed foreign provenance cannot be safely replied to
  if (Object.hasOwn(d, '_relay') && !canonicalReplyToken(ev)?.includes(':')) return;
  const replyToken = canonicalReplyToken(ev);
  const delivered = Array.isArray(d.delivered_to) ? d.delivered_to : [];
  if (!delivered.length) return;
  // v0.5.3: suppress bare low-signal `ack` wake-ups without dropping substantive ack replies.
  if (isBareAckMessage(ev)) {
    for (const recipient of delivered) relayedKeys.add(`${ev.id}:${recipient}`);
    return;
  }
  const sessions = loadAgySessions();
  for (const recipient of delivered) {
    const dedupKey = `${ev.id}:${recipient}`;
    if (relayedKeys.has(dedupKey)) continue;
    const binding = sessions[recipient];
    // Never auto-inject prompts into the active human-led Antigravity coordinator (`relayIncoming: false`)
    if (!binding?.conversationId || binding.relayIncoming === false || d.from === recipient) continue;

    const header = `[hcom #${replyToken || ev.id}${d.thread ? ` thread:${d.thread}` : ''}${d.intent ? ` intent:${d.intent}` : ''}] from ${d.from || ev.instance}:`;
    const replyFlag = replyToken ? ` --reply-to ${replyToken}` : '';
    const prompt = `${header}\n${d.text || ''}\n\n(Reply in the shared room via: ${HCOM_ENV_SHOWN} hcom send --name ${recipient} --json${d.thread ? ` --thread ${d.thread}` : ''}${replyFlag} --intent inform @${d.from || 'orion'} -- "<your reply>")`;
    // Serialized per conversation, retried, and recorded while undelivered (bridge/agy-relay.mjs).
    void agyRelay.deliver({
      key: dedupKey, eventId: ev.id, recipient, from: d.from || ev.instance || '', thread: d.thread || '', intent: d.intent || '',
      conversationId: binding.conversationId, incarnation: binding.incarnation, projectId: binding.projectId || '',
      title: `hcom #${replyToken || ev.id} from ${d.from || 'peer'}`, prompt, marker: header, unsure: relayUnsure.delete(dedupKey),
    });
  }
}

// Single authoritative unbound follower + sub-ms SQLite WAL watcher + reactive waiter bus
let follower = null;
let walWatcher = null;
let shuttingDown = false;
let followerBackoffMs = 500;
let retainedStageLookup = { idByHandle: new Map(), boardCards: [] };
let retainedStageLookupBySwarm = new Map();
let retainedHandleToSwarm = new Map();
let retainedKnownSwarmIds = new Set(['starling']);
let retainedThreadRouting = null;
let retainedDefaultSwarmId = 'starling';
let cachedStageMemo = null;
let cachedStageMemoBySwarm = new Map();
let lastBuiltSnapshot = null;
let lastBuiltSnapshotAt = 0;
let lastGoodSnapshot = null;

const MAX_WAITERS = 64;
const eventWaiters = new Set();
let walResetHold = false;
const commStats = {
  startedAt: new Date().toISOString(),
  sqliteTailHits: 0,
  followerHits: 0,
  fastBeats: 0,
  waitersWoken: 0,
  fastSends: 0,
  recentIngestMs: [],
};

function summarizeCommStats() {
  const samples = commStats.recentIngestMs;
  const sorted = samples.length ? [...samples].sort((a, b) => a - b) : [];
  const avgIngestMs = samples.length
    ? Math.round((samples.reduce((s, x) => s + x, 0) / samples.length) * 100) / 100
    : 0;
  const p50IngestMs = sorted.length ? sorted[Math.floor((sorted.length - 1) * 0.5)] : 0;
  return {
    avgIngestMs,
    p50IngestMs,
    fastBeats: commStats.fastBeats,
    waitersWoken: commStats.waitersWoken,
    fastSends: commStats.fastSends,
    sqliteTailHits: commStats.sqliteTailHits,
    followerHits: commStats.followerHits,
    activeWaiters: eventWaiters.size,
    rosterSource: 'hcom-release+sqlite-wal',
  };
}

function matchesWaitFilter(ev, f) {
  if (!ev || typeof ev.id !== 'number' || ev.id <= f.after) return false;
  if (f.nonce && String(ev.data?.nonce || '') !== f.nonce) return false;
  if (f.types && f.types.size > 0 && !f.types.has(ev.type)) return false;
  const d = ev.data || {};
  const sender = String(d.from || ev.instance || '').toLowerCase();
  if (f.excludeFrom && f.excludeFrom.size > 0 && f.excludeFrom.has(sender)) return false;
  if (f.from && f.from.size > 0 && !f.from.has(sender)) return false;
  if (f.to && f.to.size > 0) {
    const delivered = Array.isArray(d.delivered_to) ? d.delivered_to.map(x => String(x || '').toLowerCase()) : [];
    if (!delivered.some(r => f.to.has(r))) return false;
  }
  if (f.thread && String(d.thread || '').toLowerCase() !== f.thread) return false;
  if (f.replyTo) {
    const rt = String(d.reply_to || '');
    const rtl = String(d.reply_to_local || '');
    if (rt !== f.replyTo && rtl !== f.replyTo && !rt.startsWith(`${f.replyTo}:`)) {
      return false;
    }
  }
  if (f.intents && f.intents.size > 0 && !f.intents.has(String(d.intent || 'request').toLowerCase())) {
    return false;
  }
  return true;
}

function notifyEventWaiters(ev) {
  if (!eventWaiters.size) return;
  for (const w of [...eventWaiters]) {
    if (matchesWaitFilter(ev, w.filter)) {
      eventWaiters.delete(w);
      clearTimeout(w.timer);
      commStats.waitersWoken++;
      w.resolve([ev]);
    }
  }
}

function emitFastBeatSse(ev, ingestMs) {
  if (!sseClients.size || ev?.type !== 'message') return;
  const d = ev.data || {};
  const fromRaw = String(d.from || ev.instance || '');
  const tosRaw = Array.isArray(d.delivered_to) ? d.delivered_to : [];
  rememberThreadOrigin(ev, retainedThreadRouting, retainedHandleToSwarm);
  const matchedSwarms = swarmsForMessageEvent(
    ev,
    retainedHandleToSwarm,
    retainedKnownSwarmIds,
    retainedDefaultSwarmId || 'starling',
    retainedThreadRouting,
  );
  if (!matchedSwarms.length) matchedSwarms.push(retainedDefaultSwarmId || 'starling');
  const tsEpoch = Date.parse(ev.ts || ev.timestamp || '') || Date.now();
  for (const swarmId of matchedSwarms) {
    const lookup = retainedStageLookupBySwarm.get(swarmId) || retainedStageLookup;
    if (!lookup?.idByHandle?.size) continue;
    let beat = null;
    if (typeof visualBeatsMod.distillFastBeat === 'function') {
      try {
        beat = visualBeatsMod.distillFastBeat(ev, lookup);
      } catch {
        beat = null;
      }
      if (!beat) continue;
    } else {
      const map = lookup.idByHandle;
      const fromId = map.get(fromRaw) || map.get(fromRaw.toLowerCase()) || null;
      const toIds = tosRaw
        .map(r => map.get(r) || map.get(String(r).toLowerCase()))
        .filter(id => id && id !== fromId);
      if (!fromId && !toIds.length) continue;
      const intent = d.intent || 'request';
      const beatKind = /^OPEN HELP REQUEST/i.test(d.text || '')
        ? 'help'
        : /^HANDOFF:/i.test(d.text || '')
          ? 'handoff'
          : intent === 'ack'
            ? 'claim'
            : intent === 'request' && !d.reply_to
              ? 'dispatch'
              : 'sync';
      beat = { seq: ev.id, fromId, toIds, beatKind, label: beatKind };
    }
    const payload = {
      ...beat,
      swarmId,
      gen: acc.resets || 0,
      ts: tsEpoch,
      ingestMs: typeof ingestMs === 'number' ? ingestMs : 0,
    };
    commStats.fastBeats++;
    for (const client of sseClients) {
      writeSseFrame(client, 'beat', payload);
    }
  }
}

function processJournalRecord(rec, rawLine = null, source = 'follower') {
  const nowMs = Date.now();
  const outcome = acc.ingest(rec);
  if (outcome === 'reset') {
    relayedKeys.clear();
    recentThreadByEventId.clear();
    cachedEarliestJournalTs = null;
    cachedEarliestJournalKey = '';
    saveRelayedKeys();
    try { writeFileSync(JOURNAL_FILE, (rawLine || JSON.stringify(rec)) + '\n'); } catch {}
    try {
      const epochs = loadGoalEpochs();
      let dirty = false;
      for (const [swId, ep] of Object.entries(epochs)) {
        if (!ep || typeof ep !== 'object') continue;
        if (ep.startCursor !== 0 || ep.gen !== acc.resets || (ep.startCursor > 0 && !ep.replacedGoal)) {
          epochs[swId] = {
            ...ep,
            startCursor: 0,
            ...((ep.replacedGoal || ep.startCursor > 0) ? { replacedGoal: true } : {}),
            gen: acc.resets,
          };
          dirty = true;
        }
      }
      if (dirty) writeJsonAtomic(GOAL_EPOCHS_FILE, epochs);
    } catch {}
    cachedRosterAt = 0;
    cachedStageMemo = null;
    cachedStageMemoBySwarm.clear();
    lastBuiltSnapshot = null;
    lastGoodSnapshot = null;
    retainedStageLookup = { idByHandle: new Map(), boardCards: [] };
    retainedStageLookupBySwarm.clear();
    retainedHandleToSwarm.clear();
    retainedThreadRouting = null;
    for (const w of [...eventWaiters]) {
      eventWaiters.delete(w);
      clearTimeout(w.timer);
      w.onReset?.();
    }
    scheduleBroadcast(true);
    return 'reset';
  }
  if (outcome === 'event') {
    lastBuiltSnapshot = null;
    try { appendFileSync(JOURNAL_FILE, (rawLine || JSON.stringify(rec)) + '\n'); } catch {}
    if (source === 'sqlite-wal') commStats.sqliteTailHits++;
    else commStats.followerHits++;
    const evMs = Date.parse(rec.ts || rec.timestamp || '');
    const ingestMs = Number.isFinite(evMs) ? Math.max(0, Math.round((nowMs - evMs) * 100) / 100) : null;
    // Only sample live arrivals (<=5s) so historical replay never skews rolling ingest stats
    if (ingestMs !== null && ingestMs <= 5000) {
      commStats.recentIngestMs.push(ingestMs);
      if (commStats.recentIngestMs.length > 40) commStats.recentIngestMs.shift();
    }
    rememberEventThread(rec);
    agyRelay.noteMessage(rec);
    void relayToOfficialAntigravity(rec);
    if (rec.type === 'life' || rec.type === 'status') cachedRosterAt = 0;
    if (rec.type === 'message') emitFastBeatSse(rec, ingestMs ?? 0);
    notifyEventWaiters(rec);
    scheduleBroadcast(false);
    return 'event';
  }
  return outcome;
}

let recoverPromise = null;
async function recoverIfDatabaseResetOffline() {
  if (acc.cursor <= 0) {
    walResetHold = false;
    return;
  }
  walResetHold = true;
  if (recoverPromise) return recoverPromise;
  recoverPromise = (async () => {
    try {
      const anchor = acc.events[0];
      const { stdout } = await execHcomFastAsync(['events', '--full', '--last', '1'], { timeout: 4000 });
      const trimmed = stdout.trim();
      let maxId = 0;
      if (trimmed) {
        const lastLine = trimmed.split('\n').pop();
        const parsed = JSON.parse(lastLine);
        if (typeof parsed?.id === 'number') maxId = parsed.id;
      }
      let anchorMismatch = false;
      if (maxId >= acc.cursor && anchor && Number.isInteger(anchor.id) && anchor.id > 0) {
        const { stdout: anchorOut } = await execHcomFastAsync(
          ['events', '--full', '--sql', `id = ${anchor.id}`, '--last', '1'],
          { timeout: 4000 },
        ).catch(() => ({ stdout: '' }));
        const aLine = anchorOut.trim().split('\n').pop();
        if (aLine) {
          const dbAnchor = JSON.parse(aLine);
          if ((dbAnchor?.ts || dbAnchor?.timestamp) !== (anchor.ts || anchor.timestamp) || dbAnchor?.instance !== anchor.instance) {
            anchorMismatch = true;
          }
        }
      }
      if (maxId < acc.cursor || anchorMismatch) {
        processJournalRecord({ db_reset: true }, '{"db_reset":true}', 'reset');
      }
    } catch {}
  })().finally(() => {
    recoverPromise = null;
    walResetHold = false;
    pollSqliteWalImmediate();
  });
  return recoverPromise;
}

function pollSqliteWalImmediate() {
  if (shuttingDown || walResetHold || recoverPromise) return 0;
  const res = tailEventsFromSqliteSync(acc.cursor, 500);
  if (res.status === 'reset') {
    walResetHold = true;
    void recoverIfDatabaseResetOffline();
    return 0;
  }
  let ingested = 0;
  for (const ev of res.events) {
    if (processJournalRecord(ev, null, 'sqlite-wal') === 'event') ingested++;
  }
  return ingested;
}

function startFollower() {
  if (shuttingDown) return;
  const child = spawnHcomFast(
    ['events', '--follow', '--full', '--after-id', String(acc.cursor)],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  follower = child;
  child.stderr?.resume?.();
  child.on('error', err => {
    console.error('[follower] spawn error:', err.message);
  });
  let lineBuf = '';
  child.stdout.setEncoding('utf-8');
  child.stdout.on('data', chunk => {
    followerBackoffMs = 200;
    lineBuf += chunk;
    let idx;
    while ((idx = lineBuf.indexOf('\n')) >= 0) {
      const line = lineBuf.slice(0, idx).trim();
      lineBuf = lineBuf.slice(idx + 1);
      if (!line) continue;
      let parsed = null;
      try { parsed = JSON.parse(line); } catch { continue; }
      processJournalRecord(parsed, line, 'follower');
    }
  });
  child.on('exit', () => {
    if (shuttingDown) return;
    const wait = followerBackoffMs;
    followerBackoffMs = Math.min(4000, followerBackoffMs * 2);
    setTimeout(async () => {
      await recoverIfDatabaseResetOffline();
      startFollower();
    }, wait);
  });
}
let walFileWatcher = null;
let dbFileWatcher = null;
function attachSqliteFileWatchers() {
  const walPath = join(HCOM_STATE_DIR, 'hcom.db-wal');
  const dbPath = join(HCOM_STATE_DIR, 'hcom.db');
  if (!walFileWatcher && existsSync(walPath)) {
    try {
      walFileWatcher = watch(walPath, evt => {
        if (evt === 'rename') {
          try { walFileWatcher?.close(); } catch {}
          walFileWatcher = null;
        }
        pollSqliteWalImmediate();
      });
      walFileWatcher.on('error', () => {
        try { walFileWatcher?.close(); } catch {}
        walFileWatcher = null;
      });
    } catch {}
  }
  if (!dbFileWatcher && existsSync(dbPath)) {
    try {
      dbFileWatcher = watch(dbPath, evt => {
        if (evt === 'rename') {
          try { dbFileWatcher?.close(); } catch {}
          dbFileWatcher = null;
        }
        pollSqliteWalImmediate();
      });
      dbFileWatcher.on('error', () => {
        try { dbFileWatcher?.close(); } catch {}
        dbFileWatcher = null;
      });
    } catch {}
  }
}
attachSqliteFileWatchers();
try {
  walWatcher = watch(HCOM_STATE_DIR, (_eventType, filename) => {
    if (!filename || filename.startsWith('hcom.db')) {
      attachSqliteFileWatchers();
      pollSqliteWalImmediate();
    }
  });
  walWatcher.on('error', () => {});
} catch {}

async function callConversationService(method, body, projectId = '') {
  const targetProjectId = String(projectId || '').trim();
  const cacheKey = targetProjectId || 'default';
  const { lsAddress, csrfToken } = getLsCredentials(false, targetProjectId);
  if (!lsAddress || !csrfToken) return null;
  try {
    const res = await fetch(`http://${lsAddress}/product.v1.ConversationService/${method}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrfToken,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) cachedLsCredsByProject.delete(cacheKey);
      return null;
    }
    return await res.json();
  } catch {
    cachedLsCredsByProject.delete(cacheKey);
    return null;
  }
}

// The Antigravity account's live model quota (GetUserStatus), read at most once a minute. Starling's
// birds run Gemini models, which share one pool: the lowest remaining fraction among them is the bird's.
const AGY_ACCOUNT_QUOTA_MS = 60000;
let agyAccountQuota = null;
let agyAccountQuotaAt = 0;
let agyAccountQuotaBusy = false;
function geminiQuota(userStatus) {
  const configs = userStatus?.userStatus?.cascadeModelConfigData?.clientModelConfigs;
  if (!Array.isArray(configs)) return null;
  let best = null;
  for (const c of configs) {
    const q = c?.quotaInfo;
    if (!/^(gemini|orchestrator)\b/i.test(String(c?.label || '')) || !Number.isFinite(q?.remainingFraction)) continue;
    if (!best || q.remainingFraction < best.remainingFraction) best = { remainingFraction: q.remainingFraction, resetTime: q.resetTime || null };
  }
  return best;
}
function refreshAgyAccountQuota() {
  if (agyAccountQuotaBusy || Date.now() - agyAccountQuotaAt < AGY_ACCOUNT_QUOTA_MS) return agyAccountQuota;
  const { lsAddress, csrfToken } = getLsCredentials();
  if (!lsAddress || !csrfToken) return agyAccountQuota;
  agyAccountQuotaBusy = true;
  agyAccountQuotaAt = Date.now();
  fetch(`http://${lsAddress}/exa.language_server_pb.LanguageServerService/GetUserStatus`, {
    method: 'POST', body: '{}', signal: AbortSignal.timeout(4000),
    headers: { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', 'x-codeium-csrf-token': csrfToken },
  }).then(res => (res.ok ? res.json() : null)).then(json => {
    const quota = geminiQuota(json);
    const changed = JSON.stringify(quota) !== JSON.stringify(agyAccountQuota && { remainingFraction: agyAccountQuota.remainingFraction, resetTime: agyAccountQuota.resetTime });
    agyAccountQuota = quota ? { ...quota, at: Date.now() } : agyAccountQuota;
    if (changed && quota) { lastBuiltSnapshot = null; scheduleBroadcast(false); }
  }).catch(() => {}).finally(() => { agyAccountQuotaBusy = false; });
  return agyAccountQuota;
}

function mapRunState(runState) {
  if (runState === 'RUN_STATE_RUNNING') return 'active';
  if (runState === 'RUN_STATE_IDLE') return 'listening';
  if (runState === 'RUN_STATE_CANCELLING') return 'inactive';
  return 'unknown';
}

const agyConvCache = new Map();
const AGY_CONV_FRESH_MS = 3500;
const AGY_CONV_STALE_MS = 30000;
const AGY_CONV_BURST_MS = 450;
const AGY_TRAJECTORY_QUOTA_FRESH_MS = Number(process.env.STARLING_AGY_QUOTA_PROBE_MS) > 0 ? Number(process.env.STARLING_AGY_QUOTA_PROBE_MS) : 15000;
const AGY_TRAJECTORY_QUOTA_MAX_MS = 600000;
// A conversation the LS cannot return (an old session it must load from disk, or one that is gone) is
// asked about less and less often, up to once a minute. Each abandoned request keeps the LS working
// after we stop waiting: at a 3.5 s cadence six stale sessions cost it ~350 connections a minute.
const AGY_CONV_BACKOFF_MAX_MS = 60000;
const AGY_KIDS_BACKOFF_MAX_MS = 600000;

function freshAgyStatus(entry) {
  return entry?.conv && !entry.unavailable && Date.now() - entry.at < AGY_CONV_STALE_MS ? entry : null;
}

async function refreshAgyConv(convId, entry) {
  if (shuttingDown || agyConvCache.get(convId) !== entry) return;
  const wasFresh = Boolean(freshAgyStatus(entry));
  const previousState = entry.unavailable ? null : entry.conv?.state?.runState;
  const specs = readAntigravitySubagentSpecs(convId);
  const childPairs = resp => (Array.isArray(resp?.conversations)
    ? resp.conversations.map(c => [c?.id || '', c?.state?.runState || '', Boolean(c?._fromTranscript), Boolean(specs.get(c?.id)?.killed)])
    : null);
  const previousChildren = entry.unavailable ? null : JSON.stringify(childPairs(entry.kidsResp));
  const previousQuota = entry.trajectoryCapacity;
  const now = Date.now();
  // The trajectory read makes the LS serialize the whole conversation (MBs, sometimes > 8 s). Read it as
  // soon as a conversation stops running, then less and less often while it stays stopped (15 s doubling
  // to 10 min); running again resets the count.
  const quotaInterval = Math.min(AGY_TRAJECTORY_QUOTA_FRESH_MS * 2 ** (entry.quotaProbes || 0), AGY_TRAJECTORY_QUOTA_MAX_MS);
  const probeQuota = (entry.unavailable || entry.conv?.state?.runState !== 'RUN_STATE_RUNNING')
    && now - (entry.trajectoryAt ?? 0) >= quotaInterval;
  const projectId = String(entry.projectId || '').trim();
  const quotaResult = probeQuota
    ? Promise.resolve().then(() => readAntigravityTrajectoryCapacity(convId, getLsCredentials(false, projectId))).catch(() => null)
    : null;
  // Listing a conversation's children can take the LS > 5 s (it times out for every session on a busy
  // LS). When parent transcript names spawned subagents, query each child directly via GetConversation (~40 ms);
  // fall back to ListConversations only when specs.size === 0 (with backoff on failures).
  const useSpecs = specs.size > 0;
  const askKids = useSpecs || now >= (entry.kidsRetryAt || 0);
  const fetchKids = async () => {
    if (useSpecs) {
      const cids = [...specs.keys()];
      const convs = await Promise.all(
        cids.map(async cid => {
          const child = await callConversationService('GetConversation', { conversationId: cid }, projectId);
          return child?.state?.runState ? child : { ...(child || {}), id: cid, _fromTranscript: true };
        }),
      );
      return { conversations: convs };
    }
    return callConversationService('ListConversations', { parentConversationId: convId, pageSize: 20 }, projectId);
  };
  const [conv, kidsAnswer, quota] = await Promise.all([
    callConversationService('GetConversation', { conversationId: convId }, projectId),
    askKids ? fetchKids() : undefined,
    quotaResult,
  ]).catch(() => [null, null, null]);
  if (shuttingDown || agyConvCache.get(convId) !== entry) return;
  if (useSpecs) {
    entry.kidsFailures = 0;
    entry.kidsRetryAt = 0;
  } else if (askKids) {
    entry.kidsFailures = kidsAnswer ? 0 : (entry.kidsFailures || 0) + 1;
    entry.kidsRetryAt = kidsAnswer ? 0 : Date.now() + Math.min(AGY_CONV_FRESH_MS * 2 ** (entry.kidsFailures - 1), AGY_KIDS_BACKOFF_MAX_MS);
  }
  const kidsResp = askKids ? kidsAnswer : entry.kidsResp;

  entry.checkedAt = Date.now();
  entry.refreshing = false;
  entry.unavailable = conv?.id !== convId;
  entry.failures = entry.unavailable ? (entry.failures || 0) + 1 : 0;
  if (!entry.unavailable) Object.assign(entry, { conv, kidsResp, at: entry.checkedAt });
  if (!entry.unavailable && conv.state?.runState === 'RUN_STATE_RUNNING') {
    entry.trajectoryCapacity = null;
    entry.trajectoryAt = 0;
    entry.quotaProbes = 0;
  } else if (probeQuota) {
    entry.trajectoryCapacity = quota ?? previousQuota;
    entry.trajectoryAt = now;
    entry.quotaProbes = (entry.quotaProbes || 0) + 1;
  }
  const isFresh = Boolean(freshAgyStatus(entry));
  const state = entry.unavailable ? null : conv.state?.runState;
  const children = entry.unavailable ? null : JSON.stringify(childPairs(kidsResp));
  lastBuiltSnapshot = null;
  if (isFresh !== wasFresh || state !== previousState || children !== previousChildren ||
      JSON.stringify(entry.trajectoryCapacity) !== JSON.stringify(previousQuota)) scheduleBroadcast(false);
}

function getAgyConvCached(convId, force = false, projectId = '') {
  let entry = agyConvCache.get(convId);
  if (!entry) {
    entry = { at: 0, checkedAt: 0, unavailable: true, refreshing: false, projectId: String(projectId || '').trim() };
    agyConvCache.set(convId, entry);
  } else if (projectId) {
    entry.projectId = String(projectId).trim();
  }
  // An explicit refresh asks at the normal cadence; background refreshes back off while it keeps failing.
  const backoff = entry.failures ? Math.min(AGY_CONV_FRESH_MS * 2 ** (entry.failures - 1), AGY_CONV_BACKOFF_MAX_MS) : 0;
  const interval = force ? (entry.unavailable ? AGY_CONV_FRESH_MS : AGY_CONV_BURST_MS) : Math.max(AGY_CONV_FRESH_MS, backoff);
  if (!entry.refreshing && Date.now() - entry.checkedAt >= interval) {
    entry.refreshing = true;
    setImmediate(() => { void refreshAgyConv(convId, entry); });
  }
  return entry;
}

// An official Antigravity conversation idle (RUN_STATE_IDLE, no running child) for this long is
// parked: the session finished or was terminated by the operator. It reopens on its own the
// moment the conversation runs again (runState RUNNING).
const AGY_PARKED_MS = Number(process.env.STARLING_AGY_PARKED_MS) || 30 * 60 * 1000;
function agyConversationParked(conv, children = null) {
  if (conv?.state?.runState !== 'RUN_STATE_IDLE') return null;
  if (Array.isArray(children) && children.some(c => c && (c.state === 'active' || c.state === 'launching'))) return null;
  const updatedMs = Date.parse(conv.state?.updateTime || '');
  if (!Number.isFinite(updatedMs)) return null;
  const idleMs = Date.now() - updatedMs;
  return idleMs >= AGY_PARKED_MS ? { idleMs } : null;
}
function formatIdleAge(ms) {
  const m = Math.floor(ms / 60000);
  return m < 60 ? `${m}m` : m < 48 * 60 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
}
/** Handles whose cached Antigravity conversation is parked (no network call). */
function parkedAgyHandles(sessions = loadAgySessions()) {
  const out = new Set();
  for (const [handle, binding] of Object.entries(sessions || {})) {
    const hit = freshAgyStatus(agyConvCache.get(binding?.conversationId));
    if (hit?.conv && agyConversationParked(hit.conv, null)) out.add(handle.toLowerCase());
  }
  return out;
}

function enrichOfficialAntigravityAgents(projected, force = false, sessionsOverride = null) {
  const sessions = sessionsOverride || loadAgySessions();
  if (!Object.keys(sessions).length) return projected;
  const presentIds = new Set((projected.agents || []).map(a => String(a.id).split('/').pop().toLowerCase()));
  const baseAgents = [...(projected.agents || [])];
  // Ensure Antigravity sessions assigned to this swarm appear even before their first adhoc hcom row
  for (const [handle, binding] of Object.entries(sessions)) {
    if (!binding?.conversationId || presentIds.has(handle.toLowerCase())) continue;
    presentIds.add(handle.toLowerCase());
    baseAgents.push({
      id: `starling/${handle}`,
      name: handle,
      provider: binding.label || 'Antigravity',
      state: 'listening',
      sessionId: binding.conversationId,
      task: binding.task || '',
      artifact: binding.artifact || '',
      children: null,
      thread: [],
    });
  }
  const agents = baseAgents.map(agent => {
    const base = String(agent.id).split('/').pop();
    const binding = sessions[base] || sessions[agent.name];
    if (!binding?.conversationId) return agent;
    const entry = getAgyConvCached(binding.conversationId, force, binding.projectId || '');
    const observedAt = entry.at ? new Date(entry.at).toISOString() : '';
    const boundAgent = {
      ...agent,
      provider: binding.label || 'Antigravity',
      sessionId: binding.conversationId,
      task: agent.task || binding.task || '',
      artifact: agent.artifact || binding.artifact || '',
      observedAt,
    };
    const fresh = freshAgyStatus(entry);
    if (!fresh) return {
      ...boundAgent,
      state: 'unknown',
      rawState: 'unknown',
      stateDetail: entry.at ? 'Antigravity status unavailable. Showing the last observation time.' : 'Waiting for Antigravity status.',
      children: null,
    };
    const { conv, kidsResp } = fresh;
    const runState = conv.state?.runState || '';
    const specs = readAntigravitySubagentSpecs(conv.id);
    const rawChildConvs = Array.isArray(kidsResp?.conversations) ? kidsResp.conversations : (specs.size > 0 ? [] : null);
    let mergedChildConvs = rawChildConvs;
    if (Array.isArray(rawChildConvs) && specs.size > 0) {
      const seenKids = new Set(rawChildConvs.map(c => String(c?.id || '')));
      const missing = [];
      for (const cid of specs.keys()) {
        if (!seenKids.has(cid)) missing.push({ id: cid, _fromTranscript: true });
      }
      if (missing.length) mergedChildConvs = [...rawChildConvs, ...missing];
    }
    const children = Array.isArray(mergedChildConvs)
      ? observeAntigravityNativeChildren(conv.id, mergedChildConvs, mapRunState)
      : null;
    const roleBadge = binding.role === 'lead' ? 'Lead · ' : '';
    const { activity, lastStepMs, lastStep, lastStepAt } = readAntigravityTranscriptActivity(conv.id);
    const hasActiveKid = Array.isArray(children) && children.some(c => c.state === 'active' || c.state === 'launching');
    const stepAgeMs = Number.isFinite(lastStepMs) ? Math.max(0, Date.now() - lastStepMs) : null;
    let mappedState = mapRunState(runState);
    let stateDetail = `${roleBadge}Official Antigravity harness · ${runState || 'RUN_STATE_UNKNOWN'} · conv ${conv.id.slice(0, 8)}`;
    if (mappedState === 'active' && stepAgeMs !== null && stepAgeMs > 180000 && !hasActiveKid) {
      mappedState = 'listening';
      stateDetail = `${roleBadge}Waiting on background task / idle (${Math.floor(stepAgeMs / 60000)}m since last step) · conv ${conv.id.slice(0, 8)}`;
    }
    // An Antigravity conversation never "exits": a terminated or finished session just sits IDLE.
    // Idle past AGY_PARKED_MS with no running child is parked: not a live member any more.
    const parked = agyConversationParked(conv, children);
    if (parked) {
      mappedState = 'inactive';
      stateDetail = `${roleBadge}Antigravity session parked · idle ${formatIdleAge(parked.idleMs)} · conv ${conv.id.slice(0, 8)}`;
    }
    return {
      ...boundAgent,
      state: mappedState,
      rawState: runState,
      stateDetail,
      ...(parked ? { agyParked: true } : {}),
      // R10: how its last turn ended (bridge/swarm-quiet.mjs). Absent when the transcript cannot be read.
      ...(lastStep ? { agyTurn: { lastStep, lastStepAt } } : {}),
      ...(mappedState === 'active' && activity ? { liveActivity: activity } : {}),
      children,
    };
  });
  return { ...projected, agents };
}

function enrichCodexNativeSubagents(projected, roster) {
  const rowByBase = new Map(
    (roster || [])
      .filter(r => r.tool === 'codex' && !r.parent_name && r.transcript_path)
      .map(r => [r.base_name || r.name, r]),
  );
  if (!rowByBase.size) return projected;
  return {
    ...projected,
    agents: (projected.agents || []).map(agent => {
      const base = String(agent.id).split('/').pop();
      const row = rowByBase.get(base);
      if (!row?.transcript_path || agent.children !== null) return agent;
      const kids = readCodexNativeChildren(row.transcript_path, row.session_id || null);
      return kids !== null ? { ...agent, children: kids } : agent;
    }),
  };
}

let roomBriefMod = null;
async function getRoomBriefMod() {
  if (roomBriefMod) return roomBriefMod;
  try {
    roomBriefMod = await import('../adapter/room-brief.mjs');
  } catch {
    roomBriefMod = null;
  }
  return roomBriefMod;
}

let amsMod = null;
let councilMod;
async function getCouncilMod() {
  if (councilMod !== undefined) return councilMod;
  try {
    councilMod = await import('../adapter/council-cli.mjs');
  } catch {
    councilMod = null;
  }
  return councilMod;
}

async function getAmsMod() {
  if (amsMod) return amsMod;
  try {
    amsMod = await import('../adapter/ams.mjs');
  } catch {
    amsMod = null;
  }
  return amsMod;
}

let cachedRoomMd = '';
let cachedRoomStamp = 0;
let cachedRoomBrief = null;
const roomBriefByMdCache = new Map();
let cachedGoalEpochs = null;
function loadGoalEpochs() {
  if (cachedGoalEpochs) return cachedGoalEpochs;
  if (existsSync(GOAL_EPOCHS_FILE)) {
    try {
      const parsed = JSON.parse(readFileSync(GOAL_EPOCHS_FILE, 'utf-8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        cachedGoalEpochs = parsed;
        return cachedGoalEpochs;
      }
    } catch {}
  }
  cachedGoalEpochs = {};
  return cachedGoalEpochs;
}
function saveGoalEpoch(swarmId, epoch) {
  const epochs = loadGoalEpochs();
  epochs[swarmId] = epoch;
  try { writeJsonAtomic(GOAL_EPOCHS_FILE, epochs); } catch {}
}

async function readEffectiveRoomBrief(
  roomMdOverride = null,
  fallbackGoal = '',
  explicitGoal = '',
  acceptBlankRoomGoal = false,
) {
  const rb = await getRoomBriefMod();
  if (!rb?.parseProjectRoom) return { rb, brief: null };
  let brief = null;
  if (roomMdOverride !== null) {
    if (roomBriefByMdCache.has(roomMdOverride)) {
      brief = roomBriefByMdCache.get(roomMdOverride);
    } else {
      brief = rb.parseProjectRoom(roomMdOverride);
      if (roomBriefByMdCache.size > 16) roomBriefByMdCache.clear();
      roomBriefByMdCache.set(roomMdOverride, brief);
    }
  } else {
    const roomFile = getHomeRoomFile();
    const md = existsSync(roomFile) ? readFileSync(roomFile, 'utf-8') : '';
    if (md !== cachedRoomMd || !cachedRoomBrief) {
      cachedRoomMd = md;
      cachedRoomStamp += 1;
      cachedRoomBrief = rb.parseProjectRoom(md);
      lastBuiltSnapshot = null;
    }
    brief = cachedRoomBrief;
  }
  const keyOf = g => String(g || '').trim().split(/\r?\n/)[0].trim().replace(/^[-*#>\s]+/, '').replace(/\s+/g, ' ').toLowerCase();
  const rawExplicit = String(explicitGoal || '').trim();
  let effectiveBrief = brief;
  if (rawExplicit) {
    const sameKey =
      (Boolean(brief?.goal) && keyOf(brief.goal) === keyOf(rawExplicit)) ||
      (!brief?.goal && acceptBlankRoomGoal === true);
    effectiveBrief = sameKey
      ? { ...(brief || {}), goal: rawExplicit }
      : {
          goal: rawExplicit,
          finishedMeans: [],
          constraints: [],
          participants: [],
          work: [],
          questions: [],
          decisions: [],
          facts: [],
          review: '',
        };
  } else if (fallbackGoal && !brief?.goal) {
    effectiveBrief = { ...(brief || {}), goal: fallbackGoal };
  }
  return { rb, brief: effectiveBrief };
}

async function enrichRoomMetadata(
  projected,
  roster,
  eventsList,
  roomMdOverride = null,
  fallbackGoal = '',
  explicitGoal = '',
  acceptBlankRoomGoal = false,
) {
  const { rb, brief: rawBrief } = await readEffectiveRoomBrief(
    roomMdOverride,
    fallbackGoal,
    explicitGoal,
    acceptBlankRoomGoal,
  );
  if (!rb?.parseProjectRoom || !rb?.summarizeCollaboration || !rb?.enrichProjectedWithRoom) {
    return projected;
  }
  const keyOf = g => String(g || '').trim().split(/\r?\n/)[0].trim().replace(/^[-*#>\s]+/, '').replace(/\s+/g, ' ').toLowerCase();
  const rawExplicit = String(explicitGoal || '').trim();
  let effectiveBrief = rawBrief;
  if (rawExplicit) {
    const sameKey =
      (Boolean(rawBrief?.goal) && keyOf(rawBrief.goal) === keyOf(rawExplicit)) ||
      (!rawBrief?.goal && acceptBlankRoomGoal === true);
    effectiveBrief = sameKey
      ? { ...(rawBrief || {}), goal: rawExplicit }
      : {
          goal: rawExplicit,
          finishedMeans: [],
          constraints: [],
          participants: [],
          work: [],
          questions: [],
          decisions: [],
          facts: [],
          review: '',
        };
  } else if (fallbackGoal && !rawBrief?.goal) {
    effectiveBrief = { ...(rawBrief || {}), goal: fallbackGoal };
  }
  const collaboration = rb.summarizeCollaboration({
    events: eventsList,
    roster,
    roomBrief: effectiveBrief,
  });
  return rb.enrichProjectedWithRoom(projected, {
    roomBrief: effectiveBrief,
    collaboration,
  });
}

let cachedRoster = [];
let cachedRosterAt = 0;
let rosterObservedAt = 0;
let rosterFailure = null;
let rosterReading = null;
const rosterStatusTimes = new WeakMap();
let lastAgyRejoinAt = 0;
let agyRejoinRunning = false;
async function refreshRoster() {
  let list;
  try {
    // Leave time to serve the last good frame within the CLI's 8 s snapshot deadline.
    const { stdout } = await execHcomFastAsync(['list', '--json'], { timeout: 5000 });
    list = JSON.parse(stdout).filter(r => r.tool !== 'antigravity');
  } catch (error) {
    const safeError = new Error(`hcom list --json failed: ${failureDetail(error)}`);
    rosterFailure = { error: safeError, retryAt: Date.now() + 2000 };
    warnOperation('hcom list --json', error);
    throw safeError;
  }
  rosterFailure = null;
  const observedAt = Date.now();
  for (const row of list) {
    if (Number.isFinite(row.status_age_seconds)) rosterStatusTimes.set(row, observedAt - row.status_age_seconds * 1000);
  }
  if (Date.now() - lastAgyRejoinAt > 15000) {
    const sessions = loadAgySessions();
    const endedSwarms = loadSwarmEnds(RUNTIME_DIR)?.swarms || {};
    const present = new Set(list.map(r => r.base_name || r.name));
    // A parked conversation or a handle belonging to an already-ended swarm is not re-joined:
    // re-creating ended-swarm rows every 15 s flooded the hcom journal with zombie life events.
    const parked = parkedAgyHandles(sessions);
    const missing = Object.keys(sessions).filter(h => {
      if (!/^[a-z0-9_-]{1,32}$/i.test(h) || present.has(h) || parked.has(h.toLowerCase())) return false;
      const sw = String(sessions[h]?.swarm || 'starling').trim() || 'starling';
      return !endedSwarms[sw]?.endedAt;
    });
    if (missing.length && !agyRejoinRunning) {
      // Re-join in the background: awaiting up to 5 s per missing peer inside the roster fetch made
      // /api/snapshot time out. Run with the harness session variables removed, or hcom binds the
      // peer to whatever Claude/Codex session launched the bridge (vega carried the lead's session id).
      lastAgyRejoinAt = Date.now();
      agyRejoinRunning = true;
      const env = { ...process.env };
      for (const k of Object.keys(env)) if (/^(CLAUDE|CLAUDECODE|CODEX_|ANTIGRAVITY_|HCOM_PROCESS_ID|HCOM_INSTANCE_NAME)/.test(k)) delete env[k];
      Promise.allSettled(missing.map(h => claimInboxAsync(h, { timeout: 5000, env })))
        .finally(() => { agyRejoinRunning = false; cachedRosterAt = 0; });
    }
  }
  cachedRoster = list;
  rosterObservedAt = observedAt;
  cachedRosterAt = observedAt;
  return cachedRoster;
}

async function getRoster(force = false) {
  if (rosterReading) return rosterReading;
  if (rosterFailure && Date.now() < rosterFailure.retryAt) throw rosterFailure.error;
  if (!force && !rosterFailure && Date.now() - cachedRosterAt < 12000 && cachedRoster.length) return cachedRoster;
  rosterReading = refreshRoster();
  try {
    return await rosterReading;
  } finally {
    rosterReading = null;
  }
}

function loadSwarmLead() {
  if (!existsSync(SWARM_LEAD_FILE)) return null;
  try { return JSON.parse(readFileSync(SWARM_LEAD_FILE, 'utf-8')) || null; } catch { return null; }
}

function resolveActiveLead(rawAgents, sessions = {}, eventsSnap = [], explicitLead = undefined) {
  const disk = explicitLead === undefined ? loadSwarmLead() : explicitLead;
  if (disk?.provider === 'CLI') {
    return { provider: 'CLI', agentId: null, displayName: 'CLI (Terminal)', source: disk.source || 'cli' };
  }
  if (disk) {
    const byHandle = disk.handle
      ? rawAgents.find(a => String(a.id).split('/').pop()?.toLowerCase() === String(disk.handle).toLowerCase())
      : null;
    if (byHandle) {
      return { provider: byHandle.provider, agentId: byHandle.id, source: disk.source || 'lead-file' };
    }
    if (disk.conversationId) {
      const byConv = rawAgents.find(a => a.sessionId === disk.conversationId);
      if (byConv) return { provider: byConv.provider, agentId: byConv.id, source: disk.source || 'lead-file' };
    }
    if (explicitLead === undefined && disk.provider) {
      const byProv = rawAgents.find(a => a.provider === disk.provider);
      if (byProv) return { provider: byProv.provider, agentId: byProv.id, source: disk.source || 'lead-file' };
    }
  }
  // Fallback 1: explicit `role: 'lead'` in antigravity-sessions.json
  for (const a of rawAgents) {
    const base = String(a.id).split('/').pop();
    if (sessions[base]?.role === 'lead') {
      return { provider: a.provider, agentId: a.id, source: 'agy-session' };
    }
  }
  // Fallback 2: whoever sent the most recent root `intent === 'request'` in the journal
  for (let i = eventsSnap.length - 1; i >= 0; i--) {
    const ev = eventsSnap[i];
    if (ev?.type !== 'message') continue;
    const d = ev.data || {};
    if (d.intent === 'request' && !d.reply_to && d.from) {
      if (d.from === 'bigboss') return { provider: 'CLI', agentId: null, displayName: 'CLI (Terminal)', source: 'journal' };
      const match = rawAgents.find(a => String(a.id).split('/').pop() === d.from);
      if (match) return { provider: match.provider, agentId: match.id, source: 'journal' };
    }
  }
  const first = rawAgents[0] || null;
  return first ? { provider: first.provider, agentId: first.id, source: 'default' } : { provider: 'Auto', agentId: null, source: 'none' };
}

// An interactive lead (Claude Code / Codex session that joined with `hcom start --as claudelead`)
// has no hcom row between its sends, so it vanished from the stage and the crown fell to whichever
// bird sorted first. The swarm's recorded lead is always shown: its own row when hcom has one,
// otherwise a bird built from swarms.json. R12: nothing here says that session is busy now (all Claude
// leads share one hcom name), so it is never drawn working from a timer. What this swarm's journal does
// say is shown: which birds it asked and waits for.

// R12: Starling's own judge items and resume nudges (the utilization pass sends an outside judge to a card in
// Review, and reminds the owner of a card left in Doing), per swarm, so what is answered on such an item
// lands on the card it is about. Read again only when the file changed.
let reviewItemsMemo = { mtimeMs: -1, bySwarm: new Map() };
function reviewWorkItems(swarmId) {
  try {
    const { mtimeMs } = statSync(SWARM_WORK_FILE);
    if (mtimeMs !== reviewItemsMemo.mtimeMs) {
      const bySwarm = new Map();
      for (const item of JSON.parse(readFileSync(SWARM_WORK_FILE, 'utf-8')) || []) {
        if (!['review', 'resume'].includes(item?.autoWork?.kind) || !item.autoWork.cardId || !Number.isSafeInteger(item.deliveryEventId)) continue;
        const list = bySwarm.get(item.swarm) || [];
        list.push({ id: item.id, thread: item.thread, deliveryEventId: item.deliveryEventId, assignedTo: item.assignedTo,
          autoWork: { kind: item.autoWork.kind, key: item.autoWork.key, cardId: item.autoWork.cardId } });
        bySwarm.set(item.swarm, list);
      }
      reviewItemsMemo = { mtimeMs, bySwarm };
    }
  } catch { reviewItemsMemo = { mtimeMs: -1, bySwarm: new Map() }; }
  return reviewItemsMemo.bySwarm.get(swarmId) || [];
}

function injectRecordedLead(projected, lead, events = []) {
  const handle = String(lead?.handle || '').toLowerCase();
  if (!handle || lead.provider === 'CLI' || lead.provider === 'Antigravity') return;
  const agents = projected.agents || (projected.agents = []);
  if (agents.some(a => String(a.id).split('/').pop()?.toLowerCase() === handle)) return;
  const sample = agents.find(a => String(a.id).includes('/'));
  const prefix = sample ? String(sample.id).split('/')[0] : 'starling';
  let last = null;
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (ev?.type === 'message' && String(ev.data?.from || '').toLowerCase() === handle) { last = ev; break; }
  }
  const lastMs = last ? Date.parse(last.timestamp || last.ts || '') : NaN;
  const id = `${prefix}/${handle}`;
  const waits = leadWaiting({ events, leadId: id,
    idByHandle: new Map([[handle, id], ...agents.map(a => [String(a.id).split('/').pop(), a.id])]),
    working: new Set(agents.filter(a => a.state === 'active' || a.state === 'launching').map(a => a.id)) }).waitingOn;
  const mine = (projected.room?.work || []).filter(w => /(^|[\s,;&+/@])(lead|claudelead|codexlead)\b/i.test(String(w?.owner || '')))
    .filter(w => !/^done\b/i.test(String(w?.state || '')));
  agents.push({
    id, incarnation: 1, sessionId: null, name: lead.provider, provider: lead.provider,
    state: 'listening', rawState: 'listening',
    stateDetail: `lead (interactive session)${waits.length ? ` · waiting on ${waits.map(w => `@${w.handle}`).join(', ')}` : ''}`, observedAt: new Date(Number.isFinite(lastMs) ? lastMs : Date.now()).toISOString(),
    task: mine.map(w => w.task).filter(Boolean).join(' · '), artifact: mine.map(w => w.artifact).filter(Boolean).join(' · '),
    resolution: '', children: null, thread: [],
  });
}

function applyCleanProviderNames(projected, sessions = {}, eventsSnap = [], explicitLead = undefined) {
  const rawAgents = [...(projected.agents || [])];
  const resolvedLead = resolveActiveLead(rawAgents, sessions, eventsSnap, explicitLead);
  const isLeadAgent = a => Boolean(resolvedLead.agentId && a.id === resolvedLead.agentId);

  // Sort deterministically: active Lead ALWAYS #0 (top apex), then remaining providers in stable order
  const rankOf = p => (p === 'Antigravity' ? 0 : p === 'Codex' ? 1 : p === 'Claude Code' ? 2 : 3);
  rawAgents.sort((a, b) => {
    const leadDiff = (isLeadAgent(b) ? 1 : 0) - (isLeadAgent(a) ? 1 : 0);
    if (leadDiff !== 0) return leadDiff;
    const rDiff = rankOf(a.provider) - rankOf(b.provider);
    if (rDiff !== 0) return rDiff;
    const incA = typeof a.incarnation === 'number' ? a.incarnation : Number.MAX_SAFE_INTEGER;
    const incB = typeof b.incarnation === 'number' ? b.incarnation : Number.MAX_SAFE_INTEGER;
    if (incA !== incB) return incA - incB;
    return String(a.id).localeCompare(String(b.id));
  });

  const counts = new Map();
  for (const a of rawAgents) counts.set(a.provider, (counts.get(a.provider) || 0) + 1);
  const seqs = new Map();
  const aliasMap = new Map([['bigboss', 'Operator'], ['bigboss (external)', 'Operator (external)']]);

  let leadDisplayName = resolvedLead.displayName || resolvedLead.provider || 'Auto';
  const renamed = rawAgents.map(a => {
    const base = String(a.id).split('/').pop() || a.name;
    const total = counts.get(a.provider) || 1;
    const idx = (seqs.get(a.provider) || 0) + 1;
    seqs.set(a.provider, idx);
    const isLead = isLeadAgent(a);
    const displayName = total > 1
      ? (isLead ? `${a.provider}` : `${a.provider} #${idx}`)
      : `${a.provider}`;
    if (isLead) leadDisplayName = displayName;
    aliasMap.set(a.name, displayName);
    aliasMap.set(base, displayName);
    return {
      ...a,
      _rawName: base,
      _isLead: isLead,
      name: displayName,
      variant: variantForProvider(a.provider, a.id),
    };
  });

  const aliasLower = new Map([...aliasMap.entries()].map(([k, v]) => [String(k).toLowerCase(), v]));
  const lookupAlias = k => aliasMap.get(k) || aliasLower.get(String(k || '').toLowerCase()) || k;

  // Case-insensitive @mention and handle replacement so Vega/Orion/Nida/Zeno never leak
  const sortedKeys = [...aliasMap.keys()]
    .filter(k => k && lookupAlias(k) !== k)
    .sort((a, b) => b.length - a.length);
  const escapedAlternation = sortedKeys.map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const mentionRe = escapedAlternation ? new RegExp(`@(${escapedAlternation})\\b`, 'gi') : null;
  const wordRe = escapedAlternation ? new RegExp(`\\b(${escapedAlternation})\\b`, 'gi') : null;

  const replaceMentionsOnly = text =>
    mentionRe ? String(text || '').replace(mentionRe, (_, k) => `@${lookupAlias(k)}`) : String(text || '');
  const replaceIdentityLabel = text =>
    wordRe ? String(text || '').replace(wordRe, k => lookupAlias(k)) : String(text || '');

  const room = projected.room
    ? {
        ...projected.room,
        openRequests: (projected.room.openRequests || []).map(q => ({
          ...q,
          from: replaceIdentityLabel(q.from),
          claimedBy: q.claimedBy ? replaceIdentityLabel(q.claimedBy) : null,
          respondedBy: Array.isArray(q.respondedBy) ? q.respondedBy.map(replaceIdentityLabel) : [],
          body: replaceIdentityLabel(replaceMentionsOnly(q.body)),
        })),
        threads: (projected.room.threads || []).map(t => ({
          ...t,
          participants: (t.participants || []).map(replaceIdentityLabel),
        })),
        handoffs: (projected.room.handoffs || []).map(h => {
          const rawTo = Array.isArray(h.to) ? h.to : [];
          const rawAck = new Set((Array.isArray(h.acknowledgedBy) ? h.acknowledgedBy : []).map(x => String(x || '').toLowerCase()));
          const awaitingReply = rawTo.length === 0 || rawTo.some(r => !rawAck.has(String(r || '').toLowerCase()));
          return {
            ...h,
            awaitingReply,
            from: replaceIdentityLabel(h.from),
            to: rawTo.map(replaceIdentityLabel),
            acknowledgedBy: Array.isArray(h.acknowledgedBy) ? h.acknowledgedBy.map(replaceIdentityLabel) : [],
          };
        }),
      }
    : undefined;

  return {
    ...projected,
    ...(room ? { room } : {}),
    _replaceIdentity: replaceIdentityLabel,
    _lead: { ...resolvedLead, displayName: leadDisplayName },
    agents: renamed.map(a => ({
      ...a,
      children: Array.isArray(a.children)
        ? a.children.map((c, i) => ({
            ...c,
            name: c.name.startsWith('subagent (')
              ? `${a.provider} Subagent ${c.name.slice('subagent '.length)}`
              : c.name.replace(/^.*_general_purpose_(\d+)$/, `${a.provider} Subagent #$1`) || `${a.provider} Subagent #${i + 1}`,
          }))
        : a.children,
      thread: (a.thread || []).map(m => ({
        ...m,
        from: replaceIdentityLabel(m.from),
        evidence: replaceIdentityLabel(m.evidence),
        body: replaceIdentityLabel(replaceMentionsOnly(m.body)),
      })),
    })),
  };
}

function enrichClaudeNativeSubagents(projected, roster) {
  const byBase = new Map(
    (roster || [])
      .filter(r => r.tool === 'claude' && !r.parent_name)
      .map(r => [r.base_name || r.name, r]),
  );
  if (!byBase.size) return projected;
  return {
    ...projected,
    agents: (projected.agents || []).map(agent => {
      const base = String(agent.id).split('/').pop();
      const row = byBase.get(base);
      if (!row) return agent;
      const liveKids = Array.isArray(agent.children) ? agent.children : [];
      const kids = observeClaudeNativeChildren(row, liveKids);
      return kids !== null ? { ...agent, children: kids } : agent;
    }),
  };
}

// R4: a card accepted on a bird branch reads Done once its head is in main. One git reader per checkout
// a swarm works in; an answer that changes rebuilds the boards.
const mergeReceiptsByDir = new Map();
function mergeReceiptsFor(directory) {
  const dir = directory || ROOT;
  if (!mergeReceiptsByDir.has(dir)) mergeReceiptsByDir.set(dir, createMergeReceipts({ root: dir, onChange: () => scheduleBroadcast(true) }));
  return mergeReceiptsByDir.get(dir);
}

function buildStageData(model, cleanedAgents, roster, sessions, replaceIdentity, eventsList, rawRoom = null, snapFence = {}) {
  const { genSnap = 0, cursorSnap = 0, evictedSnap = 0, roomLenSnap = 0 } = snapFence;
  const idByHandle = new Map();
  const leadById = new Map();
  const glyphById = new Map();
  const liveActivityById = new Map();
  const executingNowIds = new Set();
  const modelInfoById = new Map();
  const rosterByBase = new Map(
    (roster || []).filter(r => !r.parent_name).map(r => [r.base_name || r.name, r]),
  );

  for (const ca of cleanedAgents) {
    idByHandle.set(ca._rawName, ca.id);
    idByHandle.set(ca._rawName?.toLowerCase(), ca.id);
    idByHandle.set(ca.name, ca.id);
    idByHandle.set(ca.name?.toLowerCase(), ca.id);
    leadById.set(ca.id, Boolean(ca._isLead));
    const agy = sessions[ca._rawName];
    const row = rosterByBase.get(ca._rawName);
    const liveMod = agy?.conversationId
      ? detectAntigravityConversationModel(agy.conversationId, agy.model || null)
      : row?.transcript_path
        ? detectTranscriptModel(row.transcript_path)
        : null;
    if (liveMod?.model) {
      modelInfoById.set(ca.id, { ...liveMod, modelBadge: formatShortModelBadge(liveMod) });
    }
    const hasActiveKid = Array.isArray(ca.children) && ca.children.some(c => c && (c.state === 'active' || c.state === 'launching'));
    const isExecuting = ca.state === 'active' || ca.state === 'launching' || hasActiveKid;
    if (isExecuting) executingNowIds.add(ca.id);
    if (ca.state === 'active' || ca.state === 'launching' || hasActiveKid) {
      if (agy?.conversationId) {
        const actText = String(
          ca.liveActivity !== undefined
            ? ca.liveActivity
            : (readAntigravityTranscriptActivity(agy.conversationId)?.activity || ''),
        ).trim();
        if (actText) liveActivityById.set(ca.id, actText);
        glyphById.set(ca.id, visualBeatsMod.classifyToolGlyph?.(actText) || 'run');
      } else {
        const rowAct = [row?.status_context, row?.status_detail]
          .map(v => (typeof v === 'string' ? v.trim() : ''))
          .filter(v => v && !/^tui:not-ready\b/i.test(v))
          .join(' · ');
        if (rowAct) liveActivityById.set(ca.id, rowAct);
        glyphById.set(ca.id, visualBeatsMod.classifyToolGlyph?.(row || '') || 'run');
      }
    }
  }

  const swarmKey = snapFence.swarmId || 'starling';
  const prevMemo = cachedStageMemoBySwarm.get(swarmKey) || (swarmKey === 'starling' ? cachedStageMemo : null);
  // R12: the lead by id (the normalised model drops the flag), and this swarm's judge items.
  const leadId = [...leadById].find(([, isLead]) => isLead)?.[0] || null;
  const workItems = reviewWorkItems(swarmKey);
  const mergeReceipts = mergeReceiptsFor(snapFence.directory);
  const memoKey = `${swarmKey}:${genSnap}:${cursorSnap}:${evictedSnap}:${roomLenSnap}:m${mergeReceipts.version()}:${workItems.length}:${workItems.at(-1)?.deliveryEventId || 0}:${cleanedAgents.map(a => `${a.id}:${a.name}:${a._isLead}:${a.task || ''}:${a.artifact || ''}`).join('|')}`;
  let edges, board, summary, timeline, nextMemo = null;
  if (prevMemo && prevMemo.key === memoKey) {
    ({ edges, board, summary, timeline } = prevMemo);
    nextMemo = prevMemo;
  } else {
    const edgeMap = new Map();
    for (const ev of eventsList) {
      if (ev?.type !== 'message') continue;
      const d = ev.data || {};
      const fromRaw = String(d.from || ev.instance || '');
      const fromId = idByHandle.get(fromRaw) || idByHandle.get(fromRaw.toLowerCase());
      if (!fromId) continue;
      const delivered = Array.isArray(d.delivered_to) ? d.delivered_to : [];
      const toIds = delivered
        .map(r => idByHandle.get(r) || idByHandle.get(String(r).toLowerCase()))
        .filter(id => id && id !== fromId);
      for (const toId of toIds) {
        const key = `${fromId}->${toId}`;
        edgeMap.set(key, (edgeMap.get(key) || 0) + 1);
      }
    }

    edges = [...edgeMap.entries()].map(([k, count]) => {
      const [fromId, toId] = k.split('->');
      return { fromId, toId, count };
    });

    board = typeof visualBeatsMod.distillBoardCards === 'function'
      ? visualBeatsMod.distillBoardCards({
          room: rawRoom || model.room,
          agents: model.agents,
          events: eventsList,
          idByHandle,
          maxCards: 10,
          mergedHeads: mergeReceipts.lookup, mergeApprover: mergeReceipts.approver,
          leadId,
          workItems,
        })
      : undefined;

    summary = board && typeof visualBeatsMod.summarizeBoardProgress === 'function'
      ? visualBeatsMod.summarizeBoardProgress(board)
      : undefined;

    timeline = visualBeatsMod.distillVisualBeats(eventsList, {
      idByHandle,
      maxBeats: 28,
      leadId,
      workItems,
      ...(board ? { boardCards: board } : {}),
    });

    nextMemo = { key: memoKey, edges, board, summary, timeline };
  }

  const nextLookup = { idByHandle, boardCards: board || [] };

  // Live execution stage projection: keep `board` untouched in `nextLookup` (preserving WeakMap
  // identity for `distillFastBeat` and pure journal replay), while reflecting active tool execution
  // on assigned unblocked `todo` slices in `stage.board` so working agents never leave `Doing = 0`.
  let liveBoard = board;
  let liveSummary = summary;
  // R12: what the lead waits for, from this swarm's own journal (see adapter/live-state.mjs for what
  // that can and cannot know about a lead name shared by every swarm).
  const leadWait = leadId ? leadWaiting({ events: eventsList, leadId, idByHandle,
    working: new Set(model.agents.filter(a => a.state === 'active' || a.state === 'launching').map(a => a.id)) }) : null;
  const activeCardByAgent = new Map();
  if (Array.isArray(board) && board.length > 0 && executingNowIds.size > 0) {
    const busyOnDoingOrReview = new Set();
    for (const c of board) {
      if (!c || c.lane === 'cancelled') continue;
      if (c.lane === 'doing' && c.ownerId) busyOnDoingOrReview.add(c.ownerId);
      if (c.lane === 'review' && c.reviewerId) busyOnDoingOrReview.add(c.reviewerId);
    }
    const promotedOwnerIds = new Set();
    let promotedAny = false;
    const mapped = board.map(c => {
      if (
        c &&
        c.lane === 'todo' &&
        c.ownerId &&
        !c.waitingOn &&
        c.badge !== '?' &&
        executingNowIds.has(c.ownerId) &&
        !busyOnDoingOrReview.has(c.ownerId) &&
        !promotedOwnerIds.has(c.ownerId)
      ) {
        promotedOwnerIds.add(c.ownerId);
        activeCardByAgent.set(c.ownerId, c.id);
        promotedAny = true;
        return visualBeatsMod.startedCard(c);
      }
      return c;
    });
    if (promotedAny) {
      liveBoard = mapped;
      if (typeof visualBeatsMod.summarizeBoardProgress === 'function') {
        liveSummary = visualBeatsMod.summarizeBoardProgress(liveBoard);
      }
    }
  }
  const parseUtcBeatMs = raw => {
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw > 1e12 ? raw : raw * 1000;
    if (typeof raw !== 'string') return NaN;
    const s = raw.trim();
    if (!s) return NaN;
    const norm = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(s) ? `${s.replace(' ', 'T')}Z` : s;
    return Date.parse(norm);
  };
  let newestBeatMs = -Infinity;
  if (Array.isArray(eventsList)) {
    for (let i = 0; i < eventsList.length; i++) {
      const ms = parseUtcBeatMs(eventsList[i]?.ts ?? eventsList[i]?.timestamp);
      if (Number.isFinite(ms) && ms > newestBeatMs) newestBeatMs = ms;
    }
  }
  const lastBeatAt = Number.isFinite(newestBeatMs) ? new Date(newestBeatMs).toISOString() : null;

  const hcomKidTsByParentAndName = new Map();
  for (const r of roster || []) {
    if (!r?.parent_name) continue;
    let lastMs = NaN;
    if (typeof r.status_age_seconds === 'number' && Number.isFinite(r.status_age_seconds)) {
      lastMs = Date.now() - Math.max(0, r.status_age_seconds) * 1000;
    } else if (typeof r.created_at === 'number' && Number.isFinite(r.created_at)) {
      lastMs = r.created_at > 1e12 ? r.created_at : r.created_at * 1000;
    }
    const iso = Number.isFinite(lastMs) ? new Date(lastMs).toISOString() : null;
    const primaryKey = String(r.name || r.base_name || '');
    if (primaryKey) hcomKidTsByParentAndName.set(`${r.parent_name}\0${primaryKey}`, iso);
    if (r.base_name && r.base_name !== primaryKey && !hcomKidTsByParentAndName.has(`${r.parent_name}\0${r.base_name}`)) {
      hcomKidTsByParentAndName.set(`${r.parent_name}\0${r.base_name}`, iso);
    }
  }
  const cleanedById = new Map(cleanedAgents.map(ca => [ca.id, ca]));

  return {
    stage: {
      agents: model.agents.map(a => {
        const mi = modelInfoById.get(a.id);
        const ca = cleanedById.get(a.id);
        const rawBase = ca?._rawName;
        const rawKids = Array.isArray(ca?.children) ? ca.children : null;
        const children = Array.isArray(a.children) && rawBase && rawKids
          ? a.children.map((c, idx) => {
              const hcomChildName = rawKids[idx]?._hcomChildName;
              const hcomIso = hcomChildName ? hcomKidTsByParentAndName.get(`${rawBase}\0${hcomChildName}`) : null;
              return c && !c.lastActiveAt && hcomIso ? { ...c, lastActiveAt: hcomIso } : c;
            })
          : a.children;
        const liveAct = liveActivityById.get(a.id);
        const promotedCardId = activeCardByAgent.get(a.id);
        return {
          ...a,
          children,
          isLead: Boolean(leadById.get(a.id)),
          ...(a.id === leadId && leadWait?.lastSentAt ? { waiting: {
            on: leadWait.waitingOn.map(({ handle, requestId, since }) => ({ handle, requestId, since })),
            lastSentAt: leadWait.lastSentAt, reportsSince: leadWait.reportsSince } } : {}),
          ...(ca?.agyParked ? { parked: true } : {}),
          ...(ca?.agyTurn ? { turn: ca.agyTurn } : {}),
          glyph: glyphById.get(a.id) || null,
          ...(liveAct ? { liveActivity: liveAct } : {}),
          ...(promotedCardId ? { activeCardId: promotedCardId } : {}),
          ...(mi ? { model: mi.model, effort: mi.effort, modelBadge: mi.modelBadge } : {}),
        };
      }),
      ...(liveBoard ? { board: liveBoard } : {}),
      ...(board?.hidden ? { hidden: board.hidden } : {}),
      ...(liveSummary ? { summary: liveSummary } : {}),
      ...(model.room ? { room: model.room } : {}),
      ...(lastBeatAt ? { lastBeatAt } : {}),
      edges,
      timeline,
    },
    nextMemo,
    nextLookup,
  };
}

let inFlightSnapshot = null;
let lastVerification = null;

async function buildSingleSwarmEntry(desc, { genSnap, cursorSnap, evictedSnap, forceRoster, descriptors = null, readEnds }) {
  const canonRoomPath = p => {
    if (!p) return '';
    const abs = typeof resolve === 'function' ? resolve(p) : String(p);
    if (typeof realpathSync === 'function') {
      try { return realpathSync(abs); } catch {}
    }
    return abs;
  };
  const isDefaultFile = desc.id === 'starling';
  if (
    desc.acceptBlankRoomGoal &&
    desc.roomFile &&
    desc.explicitGoal &&
    typeof loadSwarmsRegistry === 'function' &&
    typeof upsertSwarmSession === 'function' &&
    typeof RUNTIME_DIR === 'string'
  ) {
    const curReg = loadSwarmsRegistry(RUNTIME_DIR)?.swarms?.[desc.id];
    if (curReg?.acceptBlankRoomGoal === true && !curReg.blankRoomScope) {
      const gKey = String(desc.explicitGoal)
        .trim()
        .split(/\r?\n/)[0]
        .trim()
        .replace(/^[-*#>\s]+/, '')
        .replace(/\s+/g, ' ')
        .toLowerCase();
      upsertSwarmSession(RUNTIME_DIR, {
        id: desc.id,
        blankRoomScope: { roomFile: canonRoomPath(desc.roomFile), goalKey: gKey },
      });
    }
  }
  const fallbackGoal = desc.explicitGoal || desc.inferredGoal?.full || '';
  const { brief: preBrief } = await readEffectiveRoomBrief(
    isDefaultFile ? null : (desc.roomMd || ''),
    fallbackGoal,
    desc.explicitGoal || '',
    Boolean(desc.acceptBlankRoomGoal),
  );
  const rawGoalPre = desc.explicitGoal || preBrief?.goal || fallbackGoal;
  const { epoch, changed: epochChanged } = resolveGoalEpoch({
    epochs: loadGoalEpochs(),
    swarmId: desc.id,
    rawGoal: rawGoalPre,
    events: desc.events,
    roomBrief: preBrief,
    fallbackStartedAt: resolveSwarmStartedAt(desc.events, desc.id),
    createdAt: desc.createdAt || null,
    gen: typeof genSnap === 'number' ? genSnap : undefined,
    cursor: typeof cursorSnap === 'number' ? cursorSnap : undefined,
  });
  if (epochChanged) saveGoalEpoch(desc.id, epoch);
  const epochEvents = epoch.startCursor > 0
    ? desc.events.filter(e => (e?.id ?? 0) >= epoch.startCursor)
    : desc.events;

  const rawProjected = projectHcomState({
    room: desc.id === 'starling' ? ROOM : `starling-${desc.id}`,
    title: 'Starling Live Swarm',
    roster: desc.roster,
    events: desc.events,
    observedAt: new Date().toISOString(),
  });
  const hasGoalBoundary = epoch.startCursor > 0 || epoch.replacedGoal === true;
  const epochScopedRaw = {
    ...rawProjected,
    agents: (rawProjected.agents || []).map(a => ({
      ...a,
      ...(hasGoalBoundary ? { task: '', artifact: '' } : {}),
      ...(Array.isArray(a.children)
        ? { children: a.children.map(c => ({ ...c, _hcomChildName: c.name })) }
        : {}),
    })),
  };
  const withRoom = await enrichRoomMetadata(
    epochScopedRaw,
    desc.roster,
    epochEvents,
    isDefaultFile ? null : (desc.roomMd || ''),
    fallbackGoal,
    desc.explicitGoal || '',
    Boolean(desc.acceptBlankRoomGoal),
  );
  const effectiveRoomMd = isDefaultFile ? cachedRoomMd : (desc.roomMd || '');
  const roomLenSnap = `${isDefaultFile ? cachedRoomStamp : 0}:${effectiveRoomMd.length}:${fallbackGoal}:${desc.explicitGoal || ''}:${Boolean(desc.acceptBlankRoomGoal)}:${epoch.startCursor}:${Boolean(epoch.replacedGoal)}`;
  const withCodexKids = enrichCodexNativeSubagents(withRoom, desc.roster);
  const withClaudeKids = enrichClaudeNativeSubagents(withCodexKids, desc.roster);
  // Once a Goal Epoch boundary is active (or a goal was replaced, even across a subsequent db_reset),
  // static session registration fields from earlier goals never recreate pre-goal tasks or cards.
  const scopedSessions = hasGoalBoundary
    ? Object.fromEntries(
        Object.entries(desc.sessions || {}).map(([k, v]) => [k, { ...v, task: '', artifact: '' }]),
      )
    : desc.sessions;
  const withAgy = enrichOfficialAntigravityAgents(withClaudeKids, forceRoster, scopedSessions);
  injectRecordedLead(withAgy, desc.explicitLead, epochEvents.length ? epochEvents : desc.events);
  const cleaned = applyCleanProviderNames(withAgy, desc.sessions, epochEvents.length ? epochEvents : desc.events, desc.explicitLead);
  const model = normalizeModel(cleaned);
  const swCursor = desc.events.length ? desc.events[desc.events.length - 1].id : 0;
  const { stage, nextMemo, nextLookup } = buildStageData(
    model,
    cleaned.agents,
    desc.roster,
    desc.sessions,
    cleaned._replaceIdentity,
    epochEvents,
    withRoom.room,
    { swarmId: desc.id, genSnap, cursorSnap: swCursor, evictedSnap, roomLenSnap, directory: desc.directory },
  );
  const amsLib = await getAmsMod();
  const rawDescHandles = new Set(
    desc.roster
      .filter(r => r && (!r.parent_name || r.parent_name === (r.base_name || r.name)))
      .map(r => String(r.base_name || r.name || '').toLowerCase()),
  );
  const amsRoster = [
    ...desc.roster,
    ...cleaned.agents
      .filter(a => !rawDescHandles.has(String(a._rawName || String(a.id || '').split('/').pop()).toLowerCase()))
      .map(a => ({
        base_name: a._rawName || String(a.id || '').split('/').pop(),
        name: a._rawName || String(a.id || '').split('/').pop(),
        tool: a.variant || a.provider || '',
        status: a.state || 'listening',
      })),
  ];
  // Swarm lifecycle: an ended swarm shows its frozen, settled final board (never a stuck
  // mid-way bar). See bridge/swarm-end.mjs for how a swarm ends and reopens.
  const rawGoalForEnd = desc.explicitGoal || withRoom.room?.goal || model.room?.goal || fallbackGoal;
  let lifeRes = null;
  try {
    const ends = readEnds();
    lifeRes = resolveSwarmLifecycle({
      runtimeDir: RUNTIME_DIR,
      ends,
      swarmId: desc.id,
      isDefault: desc.id === 'starling',
      goal: rawGoalForEnd,
      epoch,
      events: epochEvents,
      agents: stage.agents,
      board: stage.board || [],
      settleBoard: visualBeatsMod.settleBoard,
      lastLiveBoard: desc.id === 'starling' ? null : (loadSeenSwarms().get(desc.id)?.board || null),
      label: desc.explicitLabel || distillSwarmTabLabel(rawGoalForEnd, desc.id, desc.directory),
      directory: desc.directory,
      persist: true,
      lead: String(cleaned._lead?.agentId || '').split('/').pop().toLowerCase(),
      members: loadSeenSwarms().get(desc.id)?.handles || [],
      otherSwarms: () => otherSwarmsFor(desc.id, descriptors, null, ends),
      journalMessages: wholeJournalMessages,
    });
  } catch (err) {
    console.error('[swarm-end] warning:', err?.message || err);
  }
  const swarmEnded = Boolean(lifeRes?.ended);
  if (swarmEnded) {
    stage.board = lifeRes.board;
    stage.summary = visualBeatsMod.summarizeBoardProgress(lifeRes.board);
    // R6: the four-part end summary. `./starling end` and `./starling summary` store a bird's on the
    // end record. Starling's own is built here from the frozen board (R11): for a swarm that ended by
    // itself (every bird stopped) nobody was there to ask, and the note says how a bird still can.
    try {
      // The note says why nobody was asked: the swarm ended by itself after its quiet period (R10), or
      // every bird had stopped. Either way a bird of the swarm can still write the summary.
      const template = runnableText(`./starling summary --swarm ${desc.id} --template`, RUNNABLE);
      stage.endSummary = summaryOfRecord({ ...lifeRes.record, swarm: desc.id, board: lifeRes.board }, {
        goal: rawGoalForEnd,
        // What was delivered, read from the swarm's journal, for a record whose facts do not hold
        // it (a swarm the bridge ended, or one ended before R11). `./starling end` keeps its own.
        delivery: lifeRes.record?.endFacts?.delivery === undefined ? endDelivery(desc, lifeRes.record, lifeRes.board, rawGoalForEnd) : undefined,
        note: lifeRes.record?.source === 'idle' ? `${IDLE_END_NOTE} A bird of the swarm can still write the summary: ${template}`
          : `Every bird had stopped when this swarm ended, so nobody was asked to write it. A bird of the swarm still can: ${template}`,
      });
    } catch (err) {
      console.error('[end-summary] warning:', err?.message || err);
    }
  }
  stage.lifecycle = lifeRes?.lifecycle || { state: 'live', endedAt: null, endedBy: null, reason: '', source: null, eventId: null, goalGen: null, stillRunning: [] };
  // Completion is an offer, never an action: the swarm stays live and its birds keep running.
  if (!swarmEnded && typeof visualBeatsMod.boardCompletion === 'function') {
    const cards = nextLookup?.boardCards || stage.board || [];
    const completion = visualBeatsMod.boardCompletion({
      room: { work: (withRoom.room || model.room)?.work, openRequests: model.room?.openRequests ?? withRoom.room?.openRequests },
      board: cards,
      agents: Array.isArray(stage.agents) ? stage.agents : null,
    });
    stage.lifecycle = { ...stage.lifecycle, cardsReady: verifiedCardsReady(completion, cards) };
  }
  const ams = amsLib?.summarizeAmsHealth
    ? amsLib.summarizeAmsHealth({
        events: epochEvents,
        roster: amsRoster,
        board: stage.board || [],
        ended: swarmEnded,
      }) || (swarmEnded ? { phase: 'ended', topology: 'phased', couplingRatio: 0, groupthinkRisk: false, candidateCount: 0, objectionCount: 0, counterfactualCount: 0, independentJudges: 0, ideaBasinCards: [], redelegations: [] } : null)
    : null;
  // Judge panels (`./starling ams judge --panel`): each judge's raw text beside the verdict parsed from it.
  if (ams) {
    try {
      const panels = (await import('../adapter/judge-panel.mjs')).panelViews(RUNTIME_DIR, desc.id, epochEvents);
      if (panels.length) ams.panels = panels;
    } catch (err) {
      console.error('[judge-panel] warning:', err?.message || err);
    }
  }
  if (ams) {
    stage.ams = ams;
    model.ams = ams;
  }
  // Blind reviews of this swarm (`./starling ams review`): Candidates / Reviews / Decision in the Inspector.
  const councilLib = await getCouncilMod();
  if (councilLib?.councilViews) {
    try {
      const council = councilLib.councilViews(RUNTIME_DIR, desc.id, epochEvents);
      if (council.length) {
        stage.council = council;
        model.council = council;
      }
    } catch (err) {
      console.error('[council] warning:', err?.message || err);
    }
  }
  const stageById = new Map(stage.agents.map(a => [a.id, a]));
  model.agents = model.agents.map(a => {
    const sa = stageById.get(a.id);
    if (!sa?.model) return a;
    return {
      ...a,
      model: sa.model,
      effort: sa.effort || null,
      modelBadge: sa.modelBadge || sa.model,
      stateDetail: a.stateDetail ? `${a.stateDetail} · model ${sa.modelBadge || sa.model}` : `model ${sa.modelBadge || sa.model}`,
    };
  });
  const rawNameById = new Map(cleaned.agents.map(a => [a.id, a._rawName]));
  stage.agents = filterStageAgentsForEpoch(stage.agents, {
    epoch,
    roomBrief: preBrief,
    board: stage.board || [],
    epochEvents,
    rawNameById,
  });
  const keptStageOuterIds = new Set(stage.agents.map(a => a.id));
  model.agents = model.agents.filter(a => keptStageOuterIds.has(a.id));
  const subagentCount = stage.agents.reduce(
    (sum, a) => sum + (Array.isArray(a.children) ? a.children.length : 0),
    0,
  );
  const activeCount = stage.agents.filter(a => a.state === 'active' || a.state === 'launching').length;
  // R4: a card that waits on a bird (a reply, a fix, a verdict, an open help request) is the swarm's
  // queue and does not light the tab. Rider cards and stuck reviews do: orchestration.mjs adds them
  // (callsRider). The swarm-health risks keep their own signal.
  const hasAttention =
    Boolean(ams?.groupthinkRisk) ||
    Boolean(ams?.ideaBasinCards?.length) ||
    Boolean(ams?.redelegations?.length);
  const rawGoal = desc.explicitGoal || withRoom.room?.goal || model.room?.goal || fallbackGoal;
  const goalInfo = {
    headline: distillGoalHeadline(rawGoal),
    full: rawGoal,
    finishedMeans: Array.isArray(model.room?.finishedMeans) ? model.room.finishedMeans : [],
    startedAt: epoch.startedAt || resolveSwarmStartedAt(desc.events, desc.id),
  };
  // Item 15: every card links to its exact source (/api/source), says whether a bird on it
  // is working right now, resolves SQLite timestamps past the RAM window, and checks claimed
  // deliverable paths on disk.
  if (Array.isArray(stage.board)) {
    const roomRel = desc.roomFile ? relative(ROOT, desc.roomFile) : null;
    let roomEditedAt = null;
    try { roomEditedAt = desc.roomFile ? statSync(desc.roomFile).mtime.toISOString() : null; } catch {}
    const working = new Set(stage.agents.filter(a => a.state === 'active' || a.state === 'launching').map(a => a.id));
    const lastThread = lastThreadByAgent(epochEvents, nextLookup.idByHandle);
    const q = encodeURIComponent(desc.id);
    const eventById = new Map();
    for (const ev of acc.events) if (ev && Number.isSafeInteger(ev.id)) eventById.set(ev.id, ev);
    const roomRows = Array.isArray((withRoom.room || model.room)?.work) ? (withRoom.room || model.room).work : [];
    const workerDirs = [
      ...(desc.roster || []).map(r => r?.directory).filter(Boolean),
      ...stage.agents.map(a => join(desc.directory || ROOT, '.worktrees', String(a.id).split('/').pop())),
    ];
    const normMatch = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    stage.board = stage.board.map(card => {
      let p = card?.provenance || null;
      const lastId = Number.isSafeInteger(card?.freshness?.lastEventId)
        ? card.freshness.lastEventId
        : (Number.isSafeInteger(card?.updatedSeq) && card.updatedSeq > 0 ? card.updatedSeq : null);
      const evMeta = lastId ? lookupEventMeta(genSnap, lastId, eventById) : null;
      let matchedRow = p?.kind === 'work-row' && Number.isSafeInteger(p.id) ? roomRows[p.id - 1] || null : null;
      if ((!p || p.kind === 'unknown') && roomRows.length) {
        const cLabel = normMatch(card?.label);
        const cTitle = normMatch(card?.title);
        const idx = roomRows.findIndex(r => {
          const rt = normMatch(r?.task);
          return rt && ((cLabel && (rt === cLabel || rt.startsWith(cLabel) || cLabel.startsWith(rt))) || (cTitle && rt === cTitle));
        });
        if (idx >= 0) {
          matchedRow = roomRows[idx];
          p = { kind: 'work-row', id: idx + 1, label: `Work row ${idx + 1}` };
        }
      }
      if ((!p || p.kind === 'unknown') && lastId && evMeta) {
        const who = evMeta.from ? ` from @${String(evMeta.from).replace(/^@/, '')}` : '';
        p = { kind: 'message', id: lastId, label: `Message #${lastId}${who}` };
      }
      if (!p) return card;
      const href = p.kind === 'message' ? `/api/source?swarm=${q}&event=${p.id}`
        : p.kind === 'work-row' ? `/api/source?swarm=${q}&row=${p.id}`
        : p.kind === 'work-item' && p.id ? `/api/source?swarm=${q}&work=${encodeURIComponent(p.id)}`
        : null;
      // Idempotent: a frozen or re-projected board may pass through here again.
      const base = p.kind === 'work-item' ? String(p.label || '') : String(p.label || '').split(' · ')[0];
      const label = p.kind === 'work-row' && roomRel ? `${base} · ${roomRel}` : base;
      // R12: also live when a working bird that took part in the card last wrote on the card's thread.
      const { live, by: liveBy } = cardIsLive(card, { working, lastThread, ended: swarmEnded });
      const freshness = { ...card.freshness, ...(lastId && !card.freshness?.lastEventId ? { lastEventId: lastId } : {}), live };
      if (liveBy) freshness.liveBy = liveBy; else delete freshness.liveBy;
      if (!freshness.lastEventAt && freshness.lastEventId) {
        const meta = freshness.lastEventId === lastId ? evMeta : lookupEventMeta(genSnap, freshness.lastEventId, eventById);
        if (meta?.ts) freshness.lastEventAt = meta.ts;
      }
      if (!freshness.lastEventAt && !freshness.lastEventId && p.kind === 'work-row' && roomEditedAt) {
        Object.assign(freshness, { lastEventAt: roomEditedAt, basis: 'room-edit' });
      }
      const explicitArtifact = card.artifact
        || matchedRow?.artifact
        || /\[(?:artifact|deliverable)\s*:\s*([^\]\r\n]+)\]/i.exec(`${card.detail || ''}\n${evMeta?.text || ''}`)?.[1]
        || (card.deliverable && /[\\/]/.test(card.deliverable) ? card.deliverable : '');
      const artifactCheck = explicitArtifact ? checkCardArtifactOnDisk(explicitArtifact, desc.directory, workerDirs) : null;
      return {
        ...card,
        provenance: { ...p, label, ...(href ? { href } : {}) },
        freshness,
        ...(artifactCheck ? { artifactCheck } : {}),
      };
    });
  }
  // Item 14: stalled birds and fledglings are listed on the stage itself, not only in the
  // Inspector. For a working bird, quiet time starts at its latest activity or when it
  // entered Working, whichever came later.
  try {
    const history = goalStatusEvents([]) !== null ? statusHistory : null;
    const lastInWindow = new Map();
    const lastDataInWindow = new Map();
    const lastActiveInWindow = new Map();
    const workingSinceInWindow = new Map();
    const replayed = new Set();
    for (const ev of desc.events) {
      if (ev?.type === 'message' && ev.instance) {
        const msgAt = parseUtcMs(ev.ts || ev.timestamp);
        if (Number.isFinite(msgAt)) lastActiveInWindow.set(ev.instance, Math.max(lastActiveInWindow.get(ev.instance) ?? -Infinity, msgAt));
      }
      if (ev?.type !== 'status' || !ev.instance) continue;
      // Replay only statuses that the database reader has not seen. A newer Listening row
      // clears an old Working period even if the database cache is still on the prior period.
      if (!history || ev.id > history.lastId) {
        if (history && !replayed.has(ev.instance)) {
          const started = history.workingSince(ev.instance);
          if (Number.isFinite(started)) workingSinceInWindow.set(ev.instance, started);
        }
        replayed.add(ev.instance);
        noteWorkingStatus(workingSinceInWindow, ev);
      }
      if (/^deliver:/.test(ev.data?.context || '')) continue;
      const at = parseUtcMs(ev.ts || ev.timestamp);
      if (!Number.isFinite(at)) continue;
      lastInWindow.set(ev.instance, at);
      lastDataInWindow.set(ev.instance, ev.data);
      if (ev.data?.status === 'active') lastActiveInWindow.set(ev.instance, at);
    }
    const liveByHandle = new Map(desc.roster.map(row => [row.base_name || row.name, row]));
    const latest = (...times) => Math.max(-Infinity, ...times.filter(Number.isFinite));
    // The bird's latest own status, from the status database, the journal window and the roster. The window drops
    // status events first and holds none once the journal is large, and the roster row shows the last delivery
    // instead of the bird's command as soon as a message reaches it: then only the database says what the bird's
    // own last step was. Its text is clipped, so the window's or the roster's full text is taken where there is one.
    const lastStatus = id => {
      const raw = rawNameById.get(id);
      const row = liveByHandle.get(raw);
      const seen = lastDataInWindow.get(raw);
      return newestStatus(history?.last(raw, { skipDeliveries: true }), { at: lastInWindow.get(raw), context: seen?.context, detail: seen?.detail },
        /^tool:/.test(row?.status_context || '') ? { at: rosterStatusTimes.get(row), context: row.status_context, detail: row.status_detail } : null);
    };
    // An ended swarm's birds may still listen with its frozen cards: that is not a stall.
    stage.stalls = stage.lifecycle?.state === 'ended' ? [] : findStalls({
      agents: stage.agents, board: stage.board, room: model?.room || null,
      workingSince: id => {
        const raw = rawNameById.get(id);
        return replayed.has(raw) ? workingSinceInWindow.get(raw) : history?.workingSince(raw);
      },
      lastStatusAt: id => lastStatus(id).at,
      // A bird inside one shell command, or waiting in "hcom listen N", makes no status event until it ends.
      declaredWaitMs: id => waitOfStatus(lastStatus(id)),
      lastActiveAt: id => {
        const raw = rawNameById.get(id);
        return latest(history?.lastActiveAt(raw), lastActiveInWindow.get(raw));
      },
      floorAt: id => {
        const raw = rawNameById.get(id);
        const row = liveByHandle.get(raw);
        const rawCreated = row?.created_at;
        const rowCreated = typeof rawCreated === 'number' && Number.isFinite(rawCreated)
          ? (rawCreated < 1e12 ? rawCreated * 1000 : rawCreated)
          : parseUtcMs(rawCreated);
        const floor = latest(parseUtcMs(desc.createdAt), parseUtcMs(epoch?.startedAt), rowCreated);
        return Number.isFinite(floor) ? floor : null;
      },
      workDeliveryAt: id => {
        const row = liveByHandle.get(rawNameById.get(id));
        if (row?.status_context === 'deliver:starling-work') return rosterStatusTimes.get(row);
      },
    });
  } catch (err) {
    console.error('[stalls] warning:', err?.message || err);
  }
  // Each bird's step ticks, its firsts this goal, and its last step (contract on #queue-contract).
  try {
    const historyOk = goalStatusEvents([]) !== null;
    // One pass over the window: each bird's own messages and window statuses.
    const own = new Map();
    for (const ev of desc.events) {
      const who = ev?.type === 'message' ? ev.data?.from : ev?.type === 'status' ? ev.instance : null;
      if (!who) continue;
      const slot = own.get(who) || { messages: [], statuses: [] };
      (ev.type === 'message' ? slot.messages : slot.statuses).push(ev);
      own.set(who, slot);
    }
    stage.agents = stage.agents.map(agent => {
      const raw = rawNameById.get(agent.id);
      if (!raw) return agent;
      const mine = own.get(raw) || { messages: [], statuses: [] };
      // Only this bird's own new rows change its steps.
      const key = [historyOk ? statusHistory.lastAt(raw) : mine.statuses.at(-1)?.id, mine.messages.at(-1)?.id, goalInfo.startedAt].join('|');
      let memo = agentStepsMemo.get(agent.id);
      if (memo?.key !== key) {
        const statuses = historyOk ? statusHistory.eventsFor([raw]).events : mine.statuses;
        const messages = mine.messages
          .map(ev => ({ id: ev.id, ts: ev.ts || ev.timestamp, label: `posted #${ev.id}${ev.data?.thread ? ` on #${ev.data.thread}` : ''}` }));
        memo = { key, steps: agentSteps(statuses, { messages, startedAt: goalInfo.startedAt }) };
        agentStepsMemo.set(agent.id, memo);
      }
      return memo.steps ? { ...agent, ...memo.steps } : agent;
    });
    // Firsts are swarm-scoped: each kind once, on the bird that did it first this goal.
    const messageById = new Map();
    for (const ev of desc.events) if (ev?.type === 'message' && Number.isSafeInteger(ev.id)) messageById.set(ev.id, ev);
    const idByRaw = new Map([...rawNameById].filter(([, raw]) => raw).map(([id, raw]) => [raw, id]));
    const firsts = swarmFirsts([
      ...stage.agents.flatMap(agent => (agent.firsts || []).map(f => ({ ...f, agentId: agent.id }))),
      ...beatFirsts(stage.timeline, {
        atOf: seq => { const ev = messageById.get(Number(seq)); return ev ? ev.ts || ev.timestamp : null; },
        textOf: seq => messageById.get(Number(seq))?.data?.text || '',
      }),
      ...spawnFirsts(acc.events.filter(ev => ev?.type === 'life'), idByRaw),
    ], { startedAt: goalInfo.startedAt });
    stage.agents = stage.agents.map(agent => agent.ticks || firsts.has(agent.id) ? { ...agent, firsts: firsts.get(agent.id) || [] } : agent);
  } catch (err) {
    console.error('[agent-steps] warning:', err?.message || err);
  }
  // Token use per bird and per native subagent (#tokens-contract). Absent until first read.
  try {
    const rowByName = new Map();
    // A swarm's own roster leaves out the lead; the whole roster has it.
    for (const row of [...(cachedRoster || []), ...(desc.roster || [])]) {
      if (row?.base_name) rowByName.set(row.base_name, row);
      if (row?.name) rowByName.set(row.name, row);
    }
    const tokensById = new Map();
    stage.agents = stage.agents.map(agent => {
      // The lead has no raw name in the stage: its handle is the end of its id.
      const rawName = rawNameById.get(agent.id) || String(agent.id).split('/').pop();
      const row = rowByName.get(rawName);
      const agyConvId = desc.sessions?.[rawName]?.conversationId
        || (agent.variant === 'cobalt' ? agent.sessionId : null);
      let tokens = agyConvId ? readAntigravityTranscriptTokens(agyConvId) : null;
      if (!tokens && row?.name) {
        tokenRows.set(row.name, row);
        tokens = tokenLedger.usageFor(row);
      } else if (tokens && row?.name) {
        tokenRows.set(row.name, { ...row, tool: 'antigravity', session_id: agyConvId });
      }
      if (tokens) tokensById.set(agent.id, tokens);
      return tokens ? { ...agent, tokens } : agent;
    });
    if (tokensById.size) {
      model.agents = model.agents.map(agent => {
        const tokens = tokensById.get(agent.id);
        return tokens ? { ...agent, tokens } : agent;
      });
    }
  } catch (err) {
    console.error('[tokens] warning:', err?.message || err);
  }
  // Item 16: the goal's working time (birds actually active), next to the wall clock.
  try {
    const instances = new Set([
      ...desc.events.filter(ev => ev && ev.type !== 'message' && ev.instance).map(ev => ev.instance),
      ...stage.agents.map(agent => rawNameById.get(agent.id)).filter(Boolean),
    ]);
    const history = goalStatusEvents(instances);
    // The minute is in the key: "working now" expires after the idle cap even with no new row.
    const memoKey = history && [goalInfo.startedAt, statusHistory.lastId, activeCount, Math.floor(Date.now() / 60000), [...instances].sort().join(',')].join('|');
    const memo = memoKey && goalClockMemo.get(desc.id);
    const clock = memo?.key === memoKey
      ? memo.clock
      : history
        ? goalActiveTime(history.events, { startedAt: goalInfo.startedAt, liveActive: activeCount, windowFrom: history.coverFrom })
        : goalActiveTime(desc.events, { startedAt: goalInfo.startedAt, liveActive: activeCount });
    if (memoKey && memo?.key !== memoKey) goalClockMemo.set(desc.id, { key: memoKey, clock });
    if (clock) Object.assign(goalInfo, clock);
  } catch (err) {
    console.error('[goal-clock] warning:', err?.message || err);
  }
  const label = desc.explicitLabel || distillSwarmTabLabel(rawGoal, desc.id, desc.directory);
  return {
    entry: {
      id: desc.id,
      label,
      directory: desc.directory,
      roomFile: desc.roomFile || null,
      goal: goalInfo,
      lead: cleaned._lead,
      ams: ams || null,
      model,
      stage,
      ended: swarmEnded ? { endedAt: stage.lifecycle.endedAt, source: stage.lifecycle.source } : null,
      subagentCount,
      activeCount,
      // A stall the board shows lights the tab too (main, 495e36d); an ended swarm never does.
      hasAttention: !swarmEnded && (hasAttention || Boolean(stage?.stalls?.length)),
      attentionSignals: !swarmEnded && (hasAttention || Boolean(stage?.stalls?.length)),
    },
    nextMemo,
    nextLookup,
  };
}

// Swarm membership memory (session end): hcom removes a killed bird's roster row at once, so a
// swarm whose birds were all terminated would vanish instead of ending. The bridge remembers each
// non-default swarm's members, goal and last board; when the whole swarm disappears and the
// journal shows every remembered member's latest life event is `stopped`, it records an
// automatic end with that last board settled (bridge/swarm-end.mjs).
const SWARM_MEMBERS_FILE = join(RUNTIME_DIR, 'swarm-members.json');
const membershipPublisher = createFilePublisher('swarm membership snapshot');
let seenSwarms = null;
let seenSwarmsWrittenAt = 0;
let seenSwarmsStamp = '';
function loadSeenSwarms() {
  if (seenSwarms) return seenSwarms;
  seenSwarms = new Map();
  try {
    const parsed = JSON.parse(readFileSync(SWARM_MEMBERS_FILE, 'utf-8'));
    for (const [id, v] of Object.entries(parsed?.swarms || {})) if (v && Array.isArray(v.handles)) seenSwarms.set(id, v);
  } catch {}
  pruneDirectoryAliases(seenSwarms);
  return seenSwarms;
}
/**
 * A swarm named after its own directory (`orchard-service`) that only exists because a
 * named swarm for the same directory (`orchard`) lost its tagged rows is an alias, not a swarm:
 * forget it, so it is neither re-formed nor auto-ended as a phantom tab.
 */
function pruneDirectoryAliases(seen) {
  const canonOf = p => { try { return realpathSync(resolve(p)); } catch { return resolve(p); } };
  const byDir = new Map();
  for (const [id, v] of seen) {
    if (!v?.directory) continue;
    const d = canonOf(v.directory);
    if (!byDir.has(d)) byDir.set(d, []);
    byDir.get(d).push(id);
  }
  for (const [dir, ids] of byDir) {
    if (ids.length < 2) continue;
    const alias = slugifySwarmId(basename(dir), 'swarm');
    if (ids.includes(alias) && ids.some(id => id !== alias)) seen.delete(alias);
  }
}
function rememberedSwarmsForPartition() {
  const out = {};
  for (const [id, v] of loadSeenSwarms()) out[id] = { handles: v.handles, directory: v.directory || null };
  return out;
}
function otherSwarmsFor(swarmId, descriptors = null, swarms = null, ends = loadSwarmEnds(RUNTIME_DIR)) {
  const roomThreads = {};
  for (const sw of swarms || lastBuiltSnapshot?.swarms || []) {
    if (!sw?.id || sw.id === swarmId) continue;
    const list = (sw.stage?.board || [])
      .filter(c => c && !c.workType && c.thread)
      .map(c => c.thread);
    if (list.length) roomThreads[sw.id] = list;
  }
  return otherSwarmsOf({
    swarm: swarmId,
    registry: loadSwarmsRegistry(RUNTIME_DIR),
    remembered: loadSeenSwarms(),
    ends,
    descriptors,
    roomThreads,
    includeThreads: true,
  });
}
function rememberSwarmMembers(entries, descriptors) {
  const seen = loadSeenSwarms();
  const { swarms } = loadSwarmsRegistry(RUNTIME_DIR);
  for (const [id, entry] of seen) {
    if (swarms[id]?.directory) entry.directory = swarms[id].directory;
  }
  const epochs = loadGoalEpochs();
  for (const entry of entries) {
    if (!entry || entry.id === 'starling' || entry.ended) continue;
    const desc = descriptors.find(d => d.id === entry.id);
    const handles = [...new Set((desc?.roster || [])
      .filter(r => r && (!r.parent_name || r.parent_name === (r.base_name || r.name)))
      .map(r => String(r.base_name || r.name || '').toLowerCase())
      .filter(Boolean))].sort();
    if (!handles.length) continue;
    const ep = epochs?.[entry.id] || {};
    seen.set(entry.id, {
      handles,
      label: entry.label || entry.id,
      goal: entry.goal?.full || '',
      goalKey: ep.goalKey || '',
      goalStartedAt: ep.startedAt || entry.goal?.startedAt || null,
      goalGen: Number.isInteger(ep.gen) ? ep.gen : 0,
      directory: entry.directory || null,
      // The journal's cards: what a swarm's end record is frozen from (the page's moved cards are for the page).
      board: Array.isArray(entry.stage?.board) ? journalBoard(entry.stage.board) : [],
    });
  }
  pruneDirectoryAliases(seen);
  const stamp = JSON.stringify([...seen]);
  if (stamp !== seenSwarmsStamp && Date.now() - seenSwarmsWrittenAt > 5000 && membershipPublisher.ready()) {
    try {
      if (membershipPublisher.publish([[SWARM_MEMBERS_FILE, JSON.stringify({ swarms: Object.fromEntries(seen) }) + '\n']])) {
        seenSwarmsStamp = stamp;
        seenSwarmsWrittenAt = Date.now();
      }
    } catch (err) {
      warnOperation('swarm membership snapshot', err);
    }
  }
}
function endVanishedSwarms(descriptors, events, ends) {
  const seen = loadSeenSwarms();
  const present = new Set(descriptors.filter(d => d.roster.length || Object.keys(d.sessions).length).map(d => d.id));
  const { swarms } = loadSwarmsRegistry(RUNTIME_DIR);
  let ended = 0;
  for (const [id, info] of seen) {
    if (id === 'starling' || present.has(id) || ends[id]) continue;
    const { allStopped, stops } = journalStoppedMembers(info.handles, events, { parked: parkedAgyHandles() });
    if (!allStopped) continue;
    try {
      const directory = swarms[id]?.directory || info.directory;
      saveSwarmEnd(RUNTIME_DIR, vanishedSwarmEndRecord({ swarmId: id, seen: { ...info, directory }, stops, settleBoard: visualBeatsMod.settleBoard }));
      ended++;
    } catch (err) {
      console.error('[swarm-end] auto-end warning:', err?.message || err);
    }
  }
  return ended;
}

async function buildSnapshot(forceRoster = false) {
  pollSqliteWalImmediate();
  if (
    !forceRoster &&
    lastBuiltSnapshot &&
    lastBuiltSnapshot.gen === (acc.resets || 0) &&
    lastBuiltSnapshot.cursor === acc.cursor &&
    !rosterFailure &&
    cachedRosterAt > 0 &&
    Date.now() - lastBuiltSnapshotAt < 1200
  ) {
    return lastBuiltSnapshot;
  }
  if (!forceRoster && inFlightSnapshot) return inFlightSnapshot;
  const task = (async () => {
    // Freeze journal generation, window copy & cursor synchronously together BEFORE any await
    const genSnap = acc.resets || 0;
    const eventsSnap = acc.events.slice();
    const cursorSnap = acc.cursor;
    const evictedSnap = acc.evicted || 0;
    const roster = await getRoster(forceRoster);
    const observedRosterAt = rosterObservedAt;
    const sessions = loadAgySessions();
    const sessionIds = new Set(Object.values(sessions).map(binding => binding?.conversationId));
    for (const id of agyConvCache.keys()) if (!sessionIds.has(id)) agyConvCache.delete(id);
    const partitionNow = () => partitionSwarmSessions({
      rootDir: ROOT,
      runtimeDir: RUNTIME_DIR,
      roster,
      sessions,
      events: eventsSnap,
      defaultLead: loadSwarmLead(),
      remembered: rememberedSwarmsForPartition(),
    });
    let partitioned = partitionNow();
    const readEnds = createSwarmEndsReader(RUNTIME_DIR);
    // A swarm whose terminated birds hcom already removed ends instead of vanishing.
    if (endVanishedSwarms(partitioned.descriptors, eventsSnap, readEnds().swarms)) partitioned = partitionNow();
    const builtSwarms = await Promise.all(
      partitioned.descriptors.map(desc =>
        buildSingleSwarmEntry(desc, { genSnap, cursorSnap, evictedSnap, forceRoster, descriptors: partitioned.descriptors, readEnds }),
      ),
    );
    const swarms = builtSwarms.map(b => b.entry);
    orchestration.project(swarms, partitioned.descriptors, () =>
      genSnap === (acc.resets || 0) && cursorSnap === acc.cursor);
    try { rememberSwarmMembers(swarms, partitioned.descriptors); } catch {}
    try { maybeTriggerAutonomousMaintainer(swarms); } catch {}
    const primary = swarms.find(s => s.id === partitioned.defaultSwarmId) || swarms[0];
    // A home swarm nobody has worked in is not the tab a new install opens, and not its first tab.
    if (primary?.id === partitioned.defaultSwarmId && untouchedHome(partitioned.descriptors.find(d => d.id === primary.id))) primary.homeUntouched = true;
    const totalSubagentCount = swarms.reduce((sum, s) => sum + (s.subagentCount || 0), 0);
    const built = {
      defaultSwarmId: primary?.id || 'starling',
      swarms,
      handleToSwarm: partitioned.handleToSwarm,
      goal: primary.goal,
      ams: primary.ams || null,
      model: primary.model,
      stage: primary.stage,
      lead: primary.lead,
      gen: genSnap,
      cursor: cursorSnap,
      evicted: evictedSnap,
      eventsSnap,
      subagentCount: totalSubagentCount,
      rssMb: Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10,
      verification: lastVerification,
      maintainer: readMaintainerStatus({ root: ROOT, runtimeDir: RUNTIME_DIR }),
      descriptors: partitioned.descriptors,
      rawRoster: roster,
      rosterObservedAt: observedRosterAt,
      rawSessions: sessions,
    };
    // Generation + cursor fence: never let a delayed pre-reset build overwrite post-reset caches!
    if (built.gen === (acc.resets || 0) && built.cursor === acc.cursor) {
      for (let i = 0; i < builtSwarms.length; i++) {
        const sid = builtSwarms[i].entry.id;
        cachedStageMemoBySwarm.set(sid, builtSwarms[i].nextMemo);
        retainedStageLookupBySwarm.set(sid, builtSwarms[i].nextLookup);
      }
      const primaryBuilt = builtSwarms.find(b => b.entry.id === built.defaultSwarmId) || builtSwarms[0];
      if (primaryBuilt) {
        cachedStageMemo = primaryBuilt.nextMemo;
        retainedStageLookup = primaryBuilt.nextLookup;
      }
      retainedHandleToSwarm = partitioned.handleToSwarm;
      retainedKnownSwarmIds = partitioned.knownSwarmIds;
      retainedThreadRouting = partitioned.threadRouting;
      retainedDefaultSwarmId = built.defaultSwarmId;
      lastBuiltSnapshot = built;
      lastGoodSnapshot = built;
      lastBuiltSnapshotAt = Date.now();
    }
    return built;
  })();
  if (!forceRoster) {
    inFlightSnapshot = task;
    const clearInFlight = () => {
      if (inFlightSnapshot === task) inFlightSnapshot = null;
    };
    task.then(clearInFlight, clearInFlight);
  }
  return task;
}

// Display endpoints can return a stale frame. Actions still require a successful snapshot.
async function buildDisplaySnapshot(forceRoster = false) {
  try {
    return await buildSnapshot(forceRoster);
  } catch (error) {
    if (error !== rosterFailure?.error) warnOperation('build snapshot', error);
    if (lastGoodSnapshot?.gen !== (acc.resets || 0)) throw error;
    return { ...lastGoodSnapshot, snapshotStale: true };
  }
}

function snapshotFreshness(snapshot) {
  return {
    snapshotStale: snapshot.snapshotStale === true,
    rosterAgeMs: Math.max(0, Date.now() - snapshot.rosterObservedAt),
  };
}

// SSE client management & serialized, generation-fenced publication + auto swarm_board projection sync
function displayPayload(snap, chosen = null, swarmTabs = swarmTabPreferences(),
  maintainerNow = readMaintainerStatus({ root: ROOT, runtimeDir: RUNTIME_DIR })) {
  return {
    uiVersion: UI_VERSION,
    swarmTabs,
    defaultSwarmId: snap.defaultSwarmId,
    swarms: snap.swarms,
    goal: chosen ? chosen.goal : snap.goal,
    ams: chosen ? (chosen.ams || null) : (snap.ams || null),
    model: chosen ? chosen.model : snap.model,
    stage: chosen ? chosen.stage : snap.stage,
    lead: chosen ? chosen.lead : snap.lead,
    gen: snap.gen,
    cursor: snap.cursor,
    evicted: snap.evicted,
    subagentCount: chosen ? chosen.subagentCount : snap.subagentCount,
    rssMb: snap.rssMb,
    ...snapshotFreshness(snap),
    verification: snap.verification,
    maintainer: maintainerNow,
    commStats: summarizeCommStats(),
  };
}

const sseClients = new Set();
// Browsers request a compact view. Existing stream subscribers still get the full wire format.
const boardPreviews = new WeakMap();
const MAX_SSE_CLIENTS = 32;
let broadcastTimer = null;
let broadcastRunning = false;
let broadcastQueued = false;
let pendingForceBroadcast = false;
let lastPublishedGen = -1;
let lastPublishedCursor = -1;
let boardSyncTimer = null;
let latestSnapForBoard = null;
let lastPushedFingerprint = '';

let boardSyncRunning = false;
let boardSyncPending = false;

function dropSseClient(res) {
  sseClients.delete(res);
  boardPreviews.delete(res);
}

function writeSseRaw(res, chunk) {
  if (res.writableEnded || res.destroyed) {
    dropSseClient(res);
    return false;
  }
  if (res.writableLength > 512 * 1024) {
    try { res.end(); } catch {}
    dropSseClient(res);
    return false;
  }
  try {
    res.write(chunk);
    return true;
  } catch {
    dropSseClient(res);
    try { res.destroy(); } catch {}
    return false;
  }
}

function writeSseFrame(res, eventName, payloadObj) {
  if (res.writableEnded || res.destroyed) {
    dropSseClient(res);
    return;
  }
  if (res.writableLength > 512 * 1024) {
    try { res.end(); } catch {}
    dropSseClient(res);
    return;
  }
  const json = typeof payloadObj === 'string' ? payloadObj : JSON.stringify(payloadObj);
  writeSseRaw(res, `event: ${eventName}\ndata: ${json}\n\n`);
}

function scheduleBoardSync(snap = null) {
  if (snap) latestSnapForBoard = snap;
  if (boardSyncTimer) return;
  boardSyncTimer = setTimeout(async () => {
    boardSyncTimer = null;
    if (boardSyncRunning) {
      boardSyncPending = true;
      return;
    }
    boardSyncRunning = true;
    const s = latestSnapForBoard;
    try {
      if (s?.model && Number.isInteger(s.cursor) && Array.isArray(s.eventsSnap)) {
        await writeSwarmBoardProjection({
          prebuiltModel: s.model,
          cursor: s.cursor,
          events: s.eventsSnap,
        });
      } else {
        await writeSwarmBoardProjection({ accumulator: acc });
      }
    } catch (err) {
      warnOperation('board projection', err);
    } finally {
      boardSyncRunning = false;
      if (boardSyncPending) {
        boardSyncPending = false;
        scheduleBoardSync(null);
      }
    }
  }, 1500);
}

let lastBroadcastDoneAt = 0;

async function runSerializedBroadcast() {
  if (broadcastRunning) {
    broadcastQueued = true;
    return;
  }
  broadcastRunning = true;
  try {
    do {
      broadcastQueued = false;
      const doForce = pendingForceBroadcast;
      pendingForceBroadcast = false;
      const snap = await buildDisplaySnapshot(doForce).catch(() => null);
      if (!snap) continue;
      // Monotonic generation + cursor fence: never regress published state to an older cursor in the same DB generation
      if (snap.gen > lastPublishedGen) {
        lastPublishedGen = snap.gen;
        lastPublishedCursor = snap.cursor;
      } else if (snap.gen === lastPublishedGen && snap.cursor >= lastPublishedCursor) {
        lastPublishedCursor = snap.cursor;
      } else {
        continue;
      }
      const payload = displayPayload(snap);
      const fp = JSON.stringify({
        g: snap.gen,
        c: snap.cursor,
        stale: snap.snapshotStale === true,
        v: snap.verification?.at,
        m: payload.maintainer?.entriesCount,
        mj: payload.maintainer?.activeJobs,
        tabs: payload.swarmTabs.revision,
        sw: (snap.swarms || []).map(s => [
          s.id,
          s.label,
          s.directory,
          s.lead?.agentId || s.lead?.provider,
          s.goal?.full,
          s.model.room?.openRequests,
          s.stage?.summary,
          s.stage?.lifecycle?.state,
          s.stage?.lifecycle?.endedAt,
          s.stage?.lifecycle?.awaitingIntegration,
          s.hasAttention, s.activeCount, s.stage?.lastBeatAt,
          s.stage?.quiet?.state, s.stage?.quiet?.line, s.stage?.quiet?.asked,
          s.stage?.endSummary?.finished, s.stage?.endSummary?.writtenAt,
          s.model.agents.map(x => [x.id, x.state, x.stateDetail, x.task, x.children, x.thread.length]),
          s.stage?.work,
          s.stage?.control,
          s.stage?.integrator,
          s.stage?.stalls,
          (s.stage?.board || []).map(c => [
            c.id, c.lane, c.badge, c.progress, c.ownerId, c.reviewerId, c.label,
            c.freshness?.live, c.freshness?.lastEventId, c.freshness?.lastEventAt,
            c.artifactCheck?.exists, c.artifactCheck?.modifiedAt,
          ]),
          (s.stage?.agents || []).map(x => [x.id, x.state, x.liveActivity, x.activeCardId, x.capacity, x.modelTier]),
        ]),
      });
      if (!doForce && fp === lastPushedFingerprint) continue;
      lastPushedFingerprint = fp;
      if (!snap.snapshotStale) scheduleBoardSync(snap);
      if (!sseClients.size) continue;
      const frames = new Map();
      const hidden = new Set(payload.swarmTabs.hidden);
      for (const client of sseClients) {
        const requested = boardPreviews.get(client);
        const key = requested === undefined ? null : hidden.has(requested) ? requested : '';
        if (!frames.has(key)) {
          const view = key === null ? payload : snapshotView(payload, 'board', key);
          frames.set(key, JSON.stringify(view));
        }
        writeSseFrame(client, 'snapshot', frames.get(key));
      }
    } while (broadcastQueued || pendingForceBroadcast);
  } catch (err) {
    warnOperation('publish SSE snapshot', err);
  } finally {
    lastBroadcastDoneAt = Date.now();
    broadcastRunning = false;
  }
}

function scheduleBroadcast(force = false) {
  if (force) {
    pendingForceBroadcast = true;
    lastBuiltSnapshot = null;
  }
  if (broadcastTimer) return;
  const sinceLast = Date.now() - lastBroadcastDoneAt;
  const delay = !broadcastRunning && sinceLast >= 30 ? 2 : 14;
  broadcastTimer = setTimeout(() => {
    broadcastTimer = null;
    void runSerializedBroadcast();
  }, delay);
}

// Rebind room watchers across home + all registered secondary swarms when swarms.json changes.
const roomWatchers = new Map();
function syncRoomWatchers() {
  const wanted = new Set([getHomeRoomFile()].filter(Boolean));
  try {
    const reg = loadSwarmsRegistry(RUNTIME_DIR)?.swarms || {};
    for (const sw of Object.values(reg)) {
      const rf = sw?.roomFile || (sw?.directory ? join(sw.directory, 'PROJECT_ROOM.md') : null);
      if (rf) wanted.add(resolve(rf));
    }
  } catch {}
  for (const [file, handle] of roomWatchers) {
    if (!wanted.has(file)) {
      handle?.close?.();
      unwatchFile(file);
      roomWatchers.delete(file);
    }
  }
  for (const file of wanted) {
    if (roomWatchers.has(file)) continue;
    let w = null;
    try { w = watch(file, () => scheduleBroadcast(true)).on('error', () => {}); } catch {}
    watchFile(file, { interval: 2000 }, () => scheduleBroadcast(true));
    roomWatchers.set(file, w);
  }
}
syncRoomWatchers();
try {
  watch(RUNTIME_DIR, (_evt, fname) => {
    if (fname === 'swarms.json') syncRoomWatchers();
    if (['swarms.json', 'antigravity-sessions.json', 'swarm-lead.json'].includes(fname)) scheduleBroadcast(true);
  }).on('error', () => {});
} catch {}
watchFile(AGY_SESSIONS_FILE, { interval: 2000 }, () => scheduleBroadcast(true));
watchFile(SWARM_LEAD_FILE, { interval: 2000 }, () => scheduleBroadcast(true));

// Periodic lightweight check for external ConversationService / Codex rollout updates when SSE clients exist
// Tidy the tab strip for the rider (Arc-style): stale swarm tabs go to Archived, and come back when active.
async function tidySwarmTabs() {
  if (shuttingDown) return;
  try {
    const snap = await buildSnapshot(false);
    if (autoArchiveSwarmTabs(SWARM_TABS_FILE, snap.swarms || [])) { swarmTabPreferences(); scheduleBroadcast(true); }
  } catch (err) { console.error(`[bridge] tab tidy: ${err.message}`); }
}
const tidyFirst = setTimeout(tidySwarmTabs, 30000);
const tidyInterval = setInterval(tidySwarmTabs, 5 * 60 * 1000);
tidyFirst.unref?.();
tidyInterval.unref?.();

const pollInterval = setInterval(() => {
  if (sseClients.size > 0 || orchestration.hasPendingWork()) scheduleBroadcast(false);
}, 2500);

// SSE keepalive ping every 15s
const pingInterval = setInterval(() => {
  for (const res of sseClients) {
    writeSseRaw(res, 'event: ping\ndata: {}\n\n');
  }
}, 15000);

function assertLocalSecurity(req, requireCsrf = false) {
  const host = String(req.headers.host || '').toLowerCase();
  const allowedHosts = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, '127.0.0.1', 'localhost']);
  if (host && !allowedHosts.has(host)) {
    throw new Error('Rejected Host header (DNS rebinding guard)');
  }
  if (requireCsrf) {
    const origin = String(req.headers.origin || '');
    if (origin && origin !== `http://127.0.0.1:${PORT}` && origin !== `http://localhost:${PORT}`) {
      throw new Error('Rejected cross-origin request');
    }
    const token = String(req.headers['x-starling-token'] || '');
    const tokenBuf = Buffer.from(token);
    const expectedBuf = Buffer.from(CSRF_TOKEN);
    if (tokenBuf.length !== expectedBuf.length || !timingSafeEqual(tokenBuf, expectedBuf)) {
      throw new Error('Missing or invalid X-Starling-Token');
    }
  }
}

function readJsonBody(req) {
  return new Promise((resolveBody, rejectBody) => {
    let settled = false;
    let data = '';
    req.setTimeout(5000, () => {
      if (!settled) {
        settled = true;
        req.destroy();
        rejectBody(new Error('Request body timeout'));
      }
    });
    req.setEncoding('utf-8');
    req.on('data', chunk => {
      if (settled) return;
      data += chunk;
      if (data.length > 32768) {
        settled = true;
        req.destroy();
        rejectBody(new Error('Body too large (>32 KB)'));
      }
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      try { resolveBody(JSON.parse(data || '{}')); } catch (e) { rejectBody(e); }
    });
    req.on('error', err => {
      if (!settled) {
        settled = true;
        rejectBody(err);
      }
    });
  });
}

async function revalidateTarget(target) {
  if (
    !target ||
    typeof target.id !== 'string' ||
    typeof target.incarnation !== 'number' ||
    !Number.isFinite(target.incarnation) ||
    target.incarnation <= 0 ||
    typeof target.sessionId !== 'string' ||
    !target.sessionId.trim()
  ) {
    throw new Error('Missing verified session binding (id, numeric incarnation, sessionId required)');
  }
  const snap = await buildSnapshot(true);
  const allAgents = Array.isArray(snap.swarms)
    ? snap.swarms.flatMap(s => s.model?.agents || [])
    : snap.model.agents;
  const current = allAgents.find(a => a.id === target.id) || snap.model.agents.find(a => a.id === target.id);
  if (!current) throw new Error(`Agent ${target.id} is no longer in the active roster`);
  if (current.incarnation !== target.incarnation || current.sessionId !== target.sessionId) {
    throw new Error(`Stale binding for ${target.id}: incarnation/session changed`);
  }
  const baseKey = String(target.id).split('/').pop();
  const raw = snap.rawRoster.find(r => (r.base_name || r.name) === baseKey && (!r.parent_name || r.parent_name === baseKey));
  const rawKey = raw?.base_name || raw?.name || baseKey;
  const agyBinding = loadAgySessions()[rawKey] || null;
  return { current, rawName: rawKey, headless: !!raw?.headless, agyBinding };
}

const CLIENT_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="starling-token" content="${CSRF_TOKEN}">
<meta name="starling-ui-version" content="${UI_VERSION}">
<title>Starling</title>
<link rel="icon" type="image/svg+xml" href="/favicon.ico">
<link rel="stylesheet" href="/ui/swarm-ui.css">
<style>
  /* Tokens mirror THEMES in ui/flock-stage.mjs: ink for progress, amber for attention, hue only on birds. */
  :root {
    color-scheme: light dark;
    --sky: light-dark(#eae8f0, #121019);
    --surface: light-dark(#ffffff, #211e2e);
    --raised: light-dark(#f4f3f8, #2d293c);
    --edge: light-dark(rgba(29,26,38,.11), rgba(255,255,255,.10));
    --ink: light-dark(#1d1a26, #f4f0ea);
    --ink2: light-dark(#696379, #aca6bc);
    --ink3: light-dark(#a7a2b5, #6f6981);
    --track: light-dark(rgba(29,26,38,.09), rgba(244,240,234,.11));
    --amber: light-dark(#e59c0e, #f6bb42);
    --bad: light-dark(#c8372d, #f0695c);
    --float: light-dark(0 12px 34px rgba(58,48,92,.16), 0 12px 34px rgba(4,2,10,.55));
    --font-ui: "Avenir Next", "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif;
    --font-num: "DIN Alternate", "Avenir Next Condensed", "SF Pro Display", system-ui, sans-serif;
    --font-mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace;
  }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: var(--sky); color: var(--ink); font: 500 13px/1.4 var(--font-ui); -webkit-font-smoothing: antialiased; }
  #stage-wrap { position: fixed; inset: 0; }
  canvas#flock-canvas { display: block; width: 100%; height: 100%; }
  button { font: inherit; color: inherit; }
  :focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
  svg.ico { width: 16px; height: 16px; display: block; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }

  .hud-panel { background: color-mix(in srgb, var(--surface) 88%, transparent); border: 1px solid var(--edge); border-radius: 14px; box-shadow: var(--float); -webkit-backdrop-filter: blur(16px) saturate(1.3); backdrop-filter: blur(16px) saturate(1.3); }

  /* Top: the three harnesses, the North-Star goal, and two actions. */
  .hud-top { position: fixed; top: 14px; left: 14px; right: 14px; display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 10px; pointer-events: none; z-index: 12; }
  .hud-top > * { pointer-events: auto; }
  .legend { justify-self: start; display: flex; align-items: center; gap: 10px; padding: 5px 10px 5px 8px; font-weight: 600; font-size: 13px; letter-spacing: .005em; }
  .hb { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; padding: 2px 7px 2px 4px; border-radius: 8px; cursor: pointer; transition: background-color .14s ease, color .14s ease; }
  .hb:hover { background: var(--track); }
  .hb[data-focused="true"] { background: var(--raised); box-shadow: inset 0 0 0 1px var(--edge); }
  .bird-ico { display: inline-flex; width: 22px; height: 22px; }
  .bird-ico svg { width: 100%; height: 100%; }
  .goal-pill { justify-self: center; display: inline-flex; align-items: center; gap: 9px; height: 38px; max-width: min(520px, 46vw); padding: 0 13px 0 11px; cursor: pointer; color: var(--ink); transition: background-color .14s ease, border-color .14s ease; }
  .goal-pill:hover, .goal-pill[aria-expanded="true"] { background: var(--surface); border-color: var(--ink3); }
  .goal-pill svg.ico { width: 15px; height: 15px; color: var(--ink2); flex: none; }
  .goal-text { font-weight: 600; font-size: 13px; letter-spacing: -.005em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .goal-horizon { font: 700 12px/1 var(--font-num); font-variant-numeric: tabular-nums; color: var(--ink2); padding-left: 9px; border-left: 1px solid var(--edge); white-space: nowrap; flex: none; }
  .goal-horizon:empty { display: none; }
  .goal-roles { color: var(--ink2); font-size: 11px; max-width: min(45%, 260px); flex: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .goal-roles:empty { display: none; }
  @media (max-width: 650px) { .goal-roles { display: none; } }
  .hud-actions { justify-self: end; display: flex; gap: 8px; }
  .swarm-tabs { grid-column: 1 / -1; justify-self: center; display: flex; align-items: center; gap: 4px; padding: 3px; border-radius: 12px; max-width: min(100%, 1120px); min-width: 0; }
  .swarm-tab-list { display: flex; gap: 4px; min-width: 0; }
  .swarm-tab-slot { position: relative; display: flex; flex: 0 1 170px; width: 170px; min-width: 0; border-radius: 8px; }
  .swarm-tab { display: inline-flex; align-items: center; width: 100%; min-width: 0; gap: 5px; height: 28px; padding: 0 26px 0 7px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--ink2); font: 600 12px/1 var(--font-ui); cursor: pointer; white-space: nowrap; transition: background-color .14s ease, color .14s ease, border-color .14s ease; }
  .swarm-tab:hover, .swarm-tab-slot:hover .swarm-tab { color: var(--ink); background: var(--track); }
  .swarm-tab.is-active, .swarm-tab[aria-selected="true"] { color: var(--ink); background: var(--raised); border-color: var(--edge); box-shadow: 0 1px 3px rgba(0,0,0,.12); }
  .swarm-tab-close { position: absolute; right: 2px; top: 3px; width: 22px; height: 22px; display: grid; place-items: center; border: 0; border-radius: 5px; background: transparent; color: var(--ink2); font: 16px/1 var(--font-ui); cursor: pointer; opacity: 0; }
  .swarm-tab-slot:is(:hover, :focus-within) .swarm-tab-close { opacity: 1; }
  .swarm-tab-close:hover { color: var(--ink); background: var(--track); }
  .swarm-tab-tools { display: flex; flex: none; gap: 3px; margin-left: 2px; padding-left: 4px; border-left: 1px solid var(--edge); }
  .swarm-tab-tool { background: transparent; color: var(--ink2); border: 0; border-radius: 7px; padding: 0 7px; min-height: 28px; font: 600 12px/1 var(--font-ui); cursor: pointer; white-space: nowrap; }
  .swarm-tab-tool:hover { color: var(--ink); background: var(--track); }
  .swarm-tabs button:focus-visible { outline: 2px solid var(--ink); outline-offset: -2px; }
  @media (hover: none) { .swarm-tab-close { opacity: 1; } }
  @media (max-width: 390px) { .swarm-tab-meta { display: none; } }
  .swarm-tab-dot { width: 6.5px; height: 6.5px; border-radius: 50%; background: var(--ink3); flex: none; transition: transform .18s ease, background-color .18s ease, box-shadow .18s ease; }
  .swarm-tab-dot.is-working { background: #3ecf8e; box-shadow: 0 0 0 2.5px rgba(62,207,142,.22); }
  .swarm-tab-dot.is-attention { background: var(--amber); box-shadow: 0 0 0 2.5px color-mix(in srgb, var(--amber) 26%, transparent); }
  .swarm-tab-dot.is-pulse { transform: scale(1.35); box-shadow: 0 0 0 4px color-mix(in srgb, var(--ink) 26%, transparent); }
  .swarm-tab-label { min-width: 0; flex: 1; text-align: left; overflow: hidden; text-overflow: ellipsis; }
  .swarm-tab-meta { flex: none; font: 700 11px/1 var(--font-num); font-variant-numeric: tabular-nums; color: var(--ink2); padding-left: 6px; border-left: 1px solid var(--edge); }
  .goal-popover { position: fixed; top: 96px; left: 50%; transform: translateX(-50%); width: min(520px, calc(100vw - 24px)); padding: 14px 16px; z-index: 25; display: flex; flex-direction: column; gap: 10px; }
  .goal-pop-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 11.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; color: var(--ink2); }
  .goal-editor { width: 100%; min-height: 66px; max-height: 160px; resize: vertical; padding: 9px 11px; border-radius: 10px; border: 1px solid var(--edge); background: var(--raised); color: var(--ink); font: 500 13px/1.45 var(--font-ui); }
  .goal-criteria { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; max-height: 140px; overflow: auto; color: var(--ink2); font-size: 12px; line-height: 1.38; }
  .goal-criteria:empty { display: none; }
  .goal-pop-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .hud-btn { width: 38px; height: 38px; padding: 0; border-radius: 12px; display: grid; place-items: center; cursor: pointer; color: var(--ink2); transition: color .14s ease, background-color .14s ease, border-color .14s ease; }
  .hud-btn:hover:not(:disabled) { color: var(--ink); background: var(--surface); }
  .hud-btn:disabled { opacity: .5; cursor: progress; }
  .hud-btn[data-ok="true"] { color: var(--ink); }
  .hud-btn .ico-strike { display: none; }
  .hud-btn[aria-pressed="false"] { color: var(--ink3); }
  .hud-btn[aria-pressed="false"] .ico-strike { display: inline; }
  .hud-btn[data-ok="false"] { color: var(--bad); border-color: color-mix(in srgb, var(--bad) 55%, transparent); }

  /* Bottom dock: transport, progress over time, and where "now" is. */
  .dock { position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%); display: flex; align-items: center; gap: 12px; padding: 8px 10px; z-index: 10; max-width: calc(100vw - 20px); user-select: none; -webkit-user-select: none; }
  .transport { display: flex; align-items: center; gap: 2px; }
  .icon-btn { width: 30px; height: 30px; padding: 0; border: 0; border-radius: 9px; background: transparent; color: var(--ink2); display: grid; place-items: center; cursor: pointer; transition: color .14s ease, background-color .14s ease; }
  .icon-btn:hover { color: var(--ink); background: var(--track); }
  .icon-btn.play { width: 34px; height: 34px; border-radius: 50%; background: var(--ink); color: var(--surface); margin: 0 3px; }
  .icon-btn.play:hover { background: var(--ink); color: var(--surface); transform: scale(1.05); }
  .beat-track { position: relative; display: flex; align-items: flex-end; height: 36px; padding: 0 2px 5px; cursor: ew-resize; touch-action: none; min-width: 0; }
  .beat-track::after { content: ""; position: absolute; left: 0; right: 0; bottom: 4px; height: 1px; background: var(--track); }
  .beat-bar { position: relative; width: 7px; height: 31px; border: 0; padding: 0; background: transparent; display: flex; align-items: flex-end; justify-content: center; cursor: pointer; flex: none; }
  .beat-bar > span { display: block; width: 4px; border-radius: 2px 2px 0 0; background: var(--ink3); opacity: .5; transition: width .12s ease, opacity .12s ease; }
  .beat-bar[data-past="true"] > span { background: var(--ink); opacity: .72; }
  .beat-bar[data-tone="amber"] > span { background: var(--amber); }
  .beat-bar:hover > span { opacity: 1; }
  .beat-bar[aria-current="true"] > span { opacity: 1; background: var(--ink); }
  .beat-bar[aria-current="true"][data-tone="amber"] > span { background: var(--amber); }
  .beat-bar[aria-current="true"]::after { content: ""; position: absolute; bottom: -6px; left: 50%; width: 5px; height: 5px; margin-left: -2.5px; border-radius: 50%; background: var(--ink); z-index: 1; }
  .time-pill { display: flex; align-items: center; gap: 10px; height: 34px; padding: 0 12px; border: 1px solid var(--edge); border-radius: 10px; background: var(--raised); font: 700 14px/1 var(--font-num); font-variant-numeric: tabular-nums; white-space: nowrap; cursor: default; }
  .time-pill[data-live="false"] { cursor: pointer; }
  .time-pill[data-live="false"]:hover { border-color: var(--ink2); }
  .time-pill > span { display: inline-flex; align-items: center; gap: 5px; }
  .time-pill > span + span { padding-left: 10px; border-left: 1px solid var(--edge); }
  .tp-step { color: var(--ink2); font-family: var(--font-ui); font-weight: 600; font-size: 12px; }
  .time-pill[data-live="false"] { border-color: color-mix(in srgb, var(--amber) 60%, var(--edge)); background: color-mix(in srgb, var(--amber) 10%, var(--surface)); }
  .time-pill[data-live="false"] .tp-step { font-family: var(--font-ui); font-weight: 650; color: var(--amber); }
  .time-pill[data-stalled="true"] { cursor: pointer; border-color: color-mix(in srgb, var(--amber) 65%, var(--edge)); background: color-mix(in srgb, var(--amber) 12%, var(--surface)); }
  .time-pill[data-stalled="true"]:hover { border-color: var(--amber); }
  .time-pill[data-stalled="true"] .tp-step { font-family: var(--font-ui); font-weight: 650; color: var(--amber); }
  /* R10: what is left on a board that reads "Finished?": quieter than the state itself. */
  .tp-left { color: var(--ink3); font-weight: 500; overflow: hidden; text-overflow: ellipsis; }
  .time-pill > .tp-pct { gap: 1px; }
  .tp-pct i { font-style: normal; font-size: 11px; color: var(--ink2); }
  .tp-done svg { width: 13px; height: 13px; }
  .live-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--ink); box-shadow: 0 0 0 3px var(--track); }
  .live-dot.is-idle { background: var(--ink3); box-shadow: none; opacity: 0.72; }
  body[data-sse="reconnecting"] .live-dot { background: var(--amber); box-shadow: 0 0 0 3px color-mix(in srgb, var(--amber) 28%, transparent); }
  body[data-sse="reconnecting"] #replay-live { color: var(--amber); }

  /* Peek: appears when a bird is picked. Its portrait, its fledglings, a way in. */
  .peek { position: fixed; left: 14px; bottom: 16px; display: flex; align-items: center; gap: 8px; padding: 7px 8px 7px 9px; z-index: 15; }
  .peek-avatar { display: grid; place-items: center; width: 38px; height: 38px; border-radius: 50%; background: var(--track); }
  .peek-subs { display: flex; align-items: center; gap: 2px; }
  .peek-subs:empty { display: none; }

  /* Inspector: the one place with words, off-stage until asked for. */
  .inspector-drawer { position: fixed; top: 0; right: 0; bottom: 0; width: min(620px, 95vw); background: var(--surface); border-left: 1px solid var(--edge); box-shadow: -24px 0 60px light-dark(rgba(58,48,92,.18), rgba(4,2,10,.6)); z-index: 30; display: flex; flex-direction: column; overflow: hidden; }
  .inspector-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 10px 12px 10px 16px; border-bottom: 1px solid var(--edge); }
  .inspector-head h2 { margin: 0; font: 600 14.5px/1.2 var(--font-ui); letter-spacing: -.01em; }
  .inspector-tools { display: flex; gap: 6px; align-items: center; justify-content: flex-end; }
  .inspector-scale-bar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 8px 14px; border-bottom: 1px solid var(--edge); background: var(--raised); }
  .inspector-scale-label { font: 600 11.5px/1 var(--font-ui); color: var(--ink2); margin-right: 2px; }
  .inspector-body { flex: 1; overflow: auto; padding: 10px 12px 14px; }
  .chip-btn { display: inline-flex; align-items: center; gap: 5px; height: 30px; padding: 0 10px 0 7px; border: 1px solid var(--edge); border-radius: 9px; background: transparent; font: 600 12px/1 var(--font-ui); cursor: pointer; white-space: nowrap; transition: background-color .14s ease, border-color .14s ease; }
  .chip-btn:hover:not(:disabled) { background: var(--raised); border-color: var(--ink3); }
  .chip-btn:disabled, .chip-btn[data-busy="true"] { opacity: .5; cursor: progress; }
  .chip-btn.plain { padding: 0 10px; }
  .chip-btn svg.ico { width: 13px; height: 13px; color: var(--ink2); }
  .model-select { height: 30px; max-width: 170px; padding: 0 8px; border: 1px solid var(--edge); border-radius: 9px; background: transparent; color: inherit; font: 600 12px/1 var(--font-ui); }
  .pty-panel { margin-top: 14px; padding: 12px; border-radius: 12px; border: 1px solid var(--edge); background: var(--raised); }
  .pty-panel strong { font: 600 13px/1.3 var(--font-ui); }
  .pty-btns { display: flex; gap: 6px; flex-wrap: wrap; margin: 10px 0; }
  .pty-summary { margin-bottom: 8px; color: var(--ink2); font-size: 12px; }
  pre.pty-box { margin: 0; max-height: 260px; overflow: auto; white-space: pre-wrap; padding: 10px; border-radius: 8px; background: light-dark(#1d1a26, #121019); color: #f4f0ea; font: 11.5px/1.45 var(--font-mono); }

  @media (max-width: 900px) {
    .hud-top { grid-template-columns: 1fr auto; gap: 6px; }
    .swarm-tabs { grid-column: 1 / -1; order: 3; justify-self: center; }
    .goal-pill { grid-column: 1 / -1; order: 4; justify-self: stretch; max-width: 100%; }
    .goal-popover { top: 132px; }
  }
  @media (max-width: 620px) {
    .hud-top { top: 10px; left: 10px; right: 10px; gap: 6px; }
    .legend { gap: 9px; padding: 6px 10px 6px 9px; font-size: 12px; }
    .bird-ico { width: 18px; height: 18px; }
    .goal-pill { height: 34px; padding: 0 10px; }
    .goal-text { font-size: 12px; }
    .dock { gap: 6px; padding: 6px; bottom: 10px; }
    .icon-btn { width: 24px; }
    .icon-btn.play { width: 30px; height: 30px; margin: 0 1px; }
    .time-pill { gap: 7px; padding: 0 8px; font-size: 13px; height: 30px; }
    .time-pill > span + span { padding-left: 7px; }
    .peek { bottom: 66px; left: 10px; }
  }
  @media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
</style></head><body>
  <div id="stage-wrap">
    <canvas id="flock-canvas" aria-label="Starling flock: each bird is an agent session, gathered around the shared board"></canvas>
  </div>

  <header class="hud-top">
    <div class="hud-panel legend" id="flock-badges">
      <span class="hb" data-prov="Antigravity"><span class="bird-ico"></span>Antigravity</span>
      <span class="hb" data-prov="Codex"><span class="bird-ico"></span>Codex</span>
      <span class="hb" data-prov="Claude Code"><span class="bird-ico"></span>Claude</span>
    </div>
    <button type="button" class="hud-panel goal-pill" id="goal-pill" aria-expanded="false" aria-controls="goal-popover" title="Swarm goal & long-horizon checklist">
      <svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><circle cx="8" cy="8" r="2.2" fill="currentColor" stroke="none"/></svg>
      <span class="goal-text" id="goal-headline">Loading goal…</span>
      <span class="goal-roles" id="goal-roles"></span>
      <span class="goal-horizon" id="goal-horizon"></span>
    </button>
    <div class="hud-actions">
      <a href="/new" class="hud-panel hud-btn" style="width:auto;padding:0 11px;font:600 12.5px/1 var(--font-ui);text-decoration:none;white-space:nowrap;display:inline-flex;align-items:center" title="Start a swarm: pick a folder and write the goal">＋ New swarm</a>
      <button type="button" class="hud-panel hud-btn" id="trigger-murmuration" aria-pressed="true" title="Murmuration on. Click to turn off (M)" aria-label="Murmuration"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.6 8q2.3 0 3.6 3.2q1.3-3.2 3.6-3.2" transform="rotate(-5 5.2 9.6)"/><path d="M8.2 3.4q1.8 0 2.8 2.5q1-2.5 2.8-2.5" transform="rotate(6 11 4.65)"/><path d="M10 10q1.35 0 2.1 1.9q.75-1.9 2.1-1.9" transform="rotate(14 12.1 10.95)"/><path class="ico-strike" d="M2.6 13.4 13.4 2.6"/></svg></button>
      <button type="button" class="hud-panel hud-btn" id="run-verify" title="Run verification suites" aria-label="Run verification suites"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.7 13 3.6v3.8c0 3.1-2 5.4-5 6.9-3-1.5-5-3.8-5-6.9V3.6Z"/><path d="m5.7 7.9 1.7 1.7 3-3.3"/></svg></button>
      <button type="button" class="hud-panel hud-btn" id="open-inspector" title="Inspector" aria-label="Open inspector"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.8" y="2.6" width="12.4" height="10.8" rx="2.4"/><path d="M10 2.6v10.8"/></svg></button>
    </div>
    <nav class="hud-panel swarm-tabs" id="swarm-tabs" aria-label="Swarm tabs" hidden></nav>
  </header>

  <section class="hud-panel goal-popover" id="goal-popover" aria-label="Swarm goal details" hidden>
    <div class="goal-pop-head">
      <span id="goal-pop-meta">Swarm Goal</span>
      <button type="button" class="icon-btn" id="goal-close" title="Close" aria-label="Close"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg></button>
    </div>
    <textarea class="goal-editor" id="goal-editor" rows="3" aria-label="Swarm goal"></textarea>
    <ol class="goal-criteria" id="goal-criteria"></ol>
    <div class="goal-pop-foot">
      <span id="goal-status" style="font-size:11.5px;color:var(--ink2);">Synced with PROJECT_ROOM.md</span>
      <button type="button" class="chip-btn plain" id="goal-save">Save goal</button>
    </div>
  </section>

  <aside class="hud-panel peek" id="peek-card" hidden>
    <span class="peek-avatar" id="peek-avatar"></span>
    <span class="peek-subs" id="peek-subs"></span>
    <button type="button" class="icon-btn" id="peek-inspect" title="Inspect this agent" aria-label="Inspect this agent"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.8" y="2.6" width="12.4" height="10.8" rx="2.4"/><path d="M10 2.6v10.8"/></svg></button>
    <button type="button" class="icon-btn" id="peek-close" title="Close" aria-label="Close"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg></button>
  </aside>

  <footer class="hud-panel dock">
    <div class="transport">
      <button type="button" class="icon-btn" id="step-prev" title="Step back (←)" aria-label="Step back"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 3.5v9"/><path d="M12 3.6 6.4 8l5.6 4.4Z" fill="currentColor"/></svg></button>
      <button type="button" class="icon-btn play" id="step-play" title="Replay (Space)" aria-label="Replay"></button>
      <button type="button" class="icon-btn" id="step-next" title="Step forward (→)" aria-label="Step forward"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M12 3.5v9"/><path d="M4 3.6 9.6 8 4 12.4Z" fill="currentColor"/></svg></button>
    </div>
    <div class="beat-track" id="beat-track" role="group" aria-label="Progress over time"></div>
    <button type="button" class="time-pill" id="time-pill" data-live="true" aria-live="off"></button>
    <button type="button" class="icon-btn" id="replay-live" title="Back to live" aria-label="Back to live" hidden><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="1.7" fill="currentColor"/><path d="M4.7 4.7a4.7 4.7 0 0 0 0 6.6M11.3 4.7a4.7 4.7 0 0 1 0 6.6"/></svg></button>
  </footer>

  <aside class="inspector-drawer" id="inspector-drawer" hidden>
    <div class="inspector-head">
      <h2>Inspector</h2>
      <div class="inspector-tools">
        <button type="button" class="chip-btn" id="toggle-scale-bar" aria-expanded="false" aria-controls="inspector-scale-bar" title="Spawn a new collaborator"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg>Add agent</button>
        <button type="button" class="icon-btn" id="close-inspector" title="Close inspector" aria-label="Close inspector"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg></button>
      </div>
    </div>
    <div class="inspector-scale-bar" id="inspector-scale-bar" hidden>
      <span class="inspector-scale-label">Spawn:</span>
      <select id="scale-model" class="model-select" title="Model for a new collaborator" aria-label="Model for a new collaborator">
        <option value="auto">Model: Auto (Workhorse)</option>
      </select>
      <button type="button" class="chip-btn" data-scale="claude" title="Add a Claude collaborator"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg>Claude</button>
      <button type="button" class="chip-btn" data-scale="codex" title="Add a Codex collaborator"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg>Codex</button>
      <button type="button" class="chip-btn" data-scale="antigravity" title="Add an Antigravity collaborator"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg>Antigravity</button>
    </div>
    <div class="inspector-body">
      <div id="swarm-root"></div>
      <div id="native-session-drawer" class="pty-panel" hidden>
        <strong id="drawer-title">Native session</strong>
        <div class="pty-btns">
          <button type="button" class="chip-btn plain" data-pty="refresh">Refresh</button>
          <button type="button" class="chip-btn plain" data-pty="enter">Enter</button>
          <button type="button" class="chip-btn plain" data-pty="approve_y">Approve (y)</button>
          <button type="button" class="chip-btn plain" data-pty="stop">Disconnect</button>
          <button type="button" class="chip-btn plain" data-pty="kill">Kill</button>
        </div>
        <div id="drawer-summary" class="pty-summary"></div>
        <pre class="pty-box" id="pty-output"></pre>
      </div>
    </div>
  </aside>

<script type="module" src="/ui/cockpit-client.mjs"></script>
<script type="module" src="/ui/i18n.mjs"></script>
</body></html>`;

const FAVICON_MINI = join(ROOT, 'ui', 'assets', 'favicon.svg');
const FAVICON_FALLBACK = join(ROOT, 'ui', 'assets', 'cobalt.svg');
const STATIC_FILES = new Map([
  ['/favicon.ico', [FAVICON_MINI, 'image/svg+xml; charset=utf-8']],
  ['/favicon.svg', [FAVICON_MINI, 'image/svg+xml; charset=utf-8']],
  ['/ui/cockpit-client.mjs', [join(ROOT, 'ui', 'cockpit-client.mjs'), 'application/javascript; charset=utf-8']],
  ['/ui/i18n.mjs', [join(ROOT, 'ui', 'i18n.mjs'), 'application/javascript; charset=utf-8']],
  ['/ui/starling.mjs', [join(ROOT, 'ui', 'starling.mjs'), 'application/javascript; charset=utf-8']],
  ['/ui/flock-stage.mjs', [join(ROOT, 'ui', 'flock-stage.mjs'), 'application/javascript; charset=utf-8']],
  ['/ui/end-summary.mjs', [join(ROOT, 'ui', 'end-summary.mjs'), 'application/javascript; charset=utf-8']],
  ['/ui/swarm-ui.mjs', [join(ROOT, 'ui', 'swarm-ui.mjs'), 'application/javascript; charset=utf-8']],
  ['/ui/swarm-ui.css', [join(ROOT, 'ui', 'swarm-ui.css'), 'text/css; charset=utf-8']],
]);

// Every message Starling itself sends goes through this one function. Its reader may be a lead or a bird in the
// swarm's own repo, where `./starling` does not exist: the body names what runs from any folder
// (bridge/runnable.mjs).
const RUNNABLE = { root: ROOT, cli: starlingCommand({ root: ROOT }) };
const sendOrchestrationMessage = runnableSender(sendStarlingMessage, RUNNABLE);
async function sendStarlingMessage({ target, sender, intent, thread, body, replyTo }) {
  const { stdout } = await sendWithLeadInbox(RUNTIME_DIR, [
    'send', '--from', sender, '--intent', intent, '--json', '--thread', thread,
    ...(replyTo ? ['--reply-to', String(replyTo)] : []),
    `@${target}`, '--', body,
  ]);
  pollSqliteWalImmediate();
  return JSON.parse(stdout);
}

// R10: the one notice to a lead whose birds all wait for it: its hcom inbox, and its Antigravity
// conversation only when the bridge was started with the switch that bridge/lead-notice.mjs names.
// `formatPrompt` runs AFTER `forConversation` inside `createLeadNotice`, so `runnableText` never rewrites `./starling end` before conversation wording swaps to "tell the rider."
const nudgeLeadWhereItReads = createLeadNotice({ send: sendOrchestrationMessage, sessions: () => loadAgySessions(), relay: agyRelay, relayOn: leadNudgeRelayOn(process.env), formatPrompt: body => runnableText(body, RUNNABLE) });

const orchestration = createOrchestration({
  runtimeDir: RUNTIME_DIR,
  getSnapshot: buildSnapshot,
  getRegistry: () => loadSwarmsRegistry(RUNTIME_DIR),
  getOtherSwarms: (swarmId, descriptors, swarms) => otherSwarmsFor(swarmId, descriptors, swarms),
  getNativeStatus: conversationId => {
    const entry = agyConvCache.get(conversationId);
    // Quota evidence can remain valid while the conversation state is unverified.
    const status = freshAgyStatus(entry) || (entry?.trajectoryCapacity ? { trajectoryCapacity: entry.trajectoryCapacity } : null);
    const accountQuota = refreshAgyAccountQuota();
    return accountQuota ? { ...(status || {}), accountQuota } : status;
  },
  remindIntegrator: sendOrchestrationMessage,
  nudgeLead: nudgeLeadWhereItReads,
  deliveries: () => agyRelay.list(),
  claimDeliveryNotices: () => agyRelay.claimNotices(),
  ackNotice: key => agyRelay.ackNotice(key),
  releaseNotice: key => agyRelay.releaseNotice(key),
  refresh: () => scheduleBroadcast(true),
  dispatch: createWorkDispatch({ getRoster: force => getRoster(force), loadNativeSessions: () => loadAgySessions(), send: message => sendOrchestrationMessage(message) }),
  kill: async worker => {
    const rows = await getRoster(true);
    const current = rows.find(row => row.name === worker.target);
    if ((current?.session_id || null) !== (worker.sessionId || null) || !current || current.process_bound !== true || current.parent_name) {
      return { stopped: false, error: 'Worker session changed before termination' };
    }
    const { stdout } = await execHcomFastAsync(['kill', worker.target, '--json'], { timeout: 8000 });
    const outcome = JSON.parse(stdout)?.results?.[0];
    if (outcome?.result === 'already_dead') return { stopped: true };
    if (outcome?.result !== 'sent' || !Number.isInteger(outcome.pid) || outcome.pid <= 1) {
      return { stopped: false, error: outcome?.error || 'Harness did not acknowledge process termination' };
    }
    for (let attempt = 0; attempt < 10; attempt++) {
      try { process.kill(outcome.pid, 0); } catch (err) {
        if (err.code === 'ESRCH') return { stopped: true };
        throw err;
      }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    return { stopped: false, error: 'Harness process still present after termination signal' };
  },
  report: async ({ entry, lead, events, summary, leadHandle }) => {
    // An Antigravity lead does not read its hcom inbox (relayIncoming: false keeps peers from
    // injecting into the human's conversation), so an hcom-only report reached `orion` on paper and
    // never appeared in the thread that started the swarm. The board operator explicitly asked for
    // this report, so it also goes into that conversation through the official agentapi.
    const binding = leadHandle ? loadAgySessions()[leadHandle] : null;
    let native = null;
    if (binding?.conversationId) {
      try {
        const { agentApi, lsAddress, csrfToken } = getLsCredentials(false, binding?.projectId || '');
        // Same invocation as relayToOfficialAntigravity: the app may name language_server itself.
        const prefix = agentApiPrefix(agentApi);
        await execFileAsync(agentApi, [
          ...prefix, 'send-message', `--title=Starling: swarm ${entry.label || entry.id} stopped`, '--', binding.conversationId,
          `[Starling stop report]\n${summary}\n\n(Sent because the swarm was stopped from the Starling board.)`,
        ], { timeout: 10000, env: { ...process.env, ANTIGRAVITY_LS_ADDRESS: lsAddress || '', ANTIGRAVITY_CSRF_TOKEN: csrfToken || '' } });
        native = { delivered: true, channel: 'antigravity', conversationId: binding.conversationId };
      } catch (err) {
        native = { delivered: false, channel: 'antigravity', error: String(err?.message || err).split('\n')[0] };
      }
    }
    const origin = stopReportOrigin(entry, lead, events, leadHandle);
    if (!origin) {
      return native?.delivered ? native : { delivered: false, error: native?.error || 'Calling inbox could not be verified. The stop report was saved locally.' };
    }
    const receipt = await sendOrchestrationMessage({ ...origin, sender: 'starling-stop', intent: 'inform', body: summary });
    const delivered = Boolean(receipt.event_id && receipt.delivered_to?.some(target => target === origin.target || target.endsWith(`-${origin.target}`)));
    // For an Antigravity lead only the native delivery proves the human's thread got it.
    if (native) return native.delivered ? { ...native, ...(delivered ? { eventId: receipt.event_id } : {}) } : native;
    return delivered ? { delivered, eventId: receipt.event_id } : { delivered, error: 'Calling inbox delivery could not be verified' };
  },
});

const server = createServer(async (req, res) => {
  try {
    assertLocalSecurity(req, req.method === 'POST');
    const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
    if (await orchestration.route(req, res, url, readJsonBody)) return;
    // The "New swarm" page: a folder, a goal and one button instead of the command line.
    if (await newSwarm.route(req, res, url, readJsonBody, {
      root: ROOT, runtimeDir: RUNTIME_DIR, token: CSRF_TOKEN,
      models: () => newSwarm.leadModelOptions({ root: ROOT, runtimeDir: RUNTIME_DIR, catalog: discoverAllHarnessModels() }),
      capacityNotice: () => newSwarm.unavailableLeadNotice({ root: ROOT, runtimeDir: RUNTIME_DIR, catalog: discoverAllHarnessModels() }),
      onLaunched: () => {
        cachedRosterAt = 0;
        scheduleBroadcast(true);
      },
    })) {
      return;
    }

    if (url.pathname === '/api/swarm-tabs' && ['GET', 'POST'].includes(req.method)) {
      const reply = (status, body) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify(body));
      };
      if (req.method === 'GET') {
        const snap = await buildSnapshot(false);
        const swarmTabs = swarmTabPreferences();
        return reply(200, { ok: true, swarmTabs, open: openingSwarm(snap.swarms, snap.defaultSwarmId, { hidden: swarmTabs.hidden, order: swarmTabs.order }), swarms: snap.swarms.map(sw => ({
          id: sw.id, label: sw.label, ended: sw.stage?.lifecycle?.state === 'ended',
        })) });
      }
      const body = await readJsonBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(400, { ok: false, error: 'Invalid tab request' });
      const snap = await buildSnapshot(Object.hasOwn(body, 'endedGoalStartedAt'));
      const entry = snap.swarms.find(sw => sw.id === body.id);
      if (Object.hasOwn(body, 'endedGoalStartedAt') && (body.action !== 'hide'
        || entry?.stage?.lifecycle?.state !== 'ended' || (entry.goal?.startedAt ?? null) !== body.endedGoalStartedAt)) {
        return reply(409, { ok: false, error: 'The goal changed. Review the current swarm before archiving it.' });
      }
      const swarmTabs = updateSwarmTabs(SWARM_TABS_FILE, body, snap.swarms.map(sw => sw.id));
      scheduleBroadcast(true);
      const restored = body.action === 'show' && body.includeSwarm === true ? entry : undefined;
      return reply(200, { ok: true, swarmTabs, restored });
    }

    if (req.method === 'GET' && url.pathname === '/api/health') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, root: ROOT, pid: process.pid, startedAt: BRIDGE_STARTED_AT, revision: BRIDGE_REVISION, cursor: acc.cursor }));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'",
      });
      res.end(CLIENT_HTML);
      return;
    }

    if (req.method === 'GET' && STATIC_FILES.has(url.pathname)) {
      const [filePath, mime] = STATIC_FILES.get(url.pathname);
      const resolvedPath = filePath === FAVICON_MINI && !existsSync(filePath) ? FAVICON_FALLBACK : filePath;
      res.writeHead(200, { 'content-type': mime, 'cache-control': 'no-store' });
      res.end(readFileSync(resolvedPath));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/snapshot') {
      const snap = await buildDisplaySnapshot(url.searchParams.get('refresh') === '1');
      const requestedSwarm = (url.searchParams.get('swarm') || '').trim().toLowerCase();
      let chosen = null;
      if (requestedSwarm) {
        chosen = snap.swarms.find(s => s.id === requestedSwarm) || null;
        if (!chosen) {
          res.writeHead(404, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          res.end(JSON.stringify({ ok: false, error: `Unknown swarm id: ${requestedSwarm}` }));
          return;
        }
      }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      const swarmTabs = swarmTabPreferences();
      const maintainerNow = readMaintainerStatus({ root: ROOT, runtimeDir: RUNTIME_DIR });
      const view = url.searchParams.get('view');
      const cacheKey = !view && !requestedSwarm && !snap.snapshotStale
        ? `${UI_VERSION}:${snap.verification?.at || ''}:${swarmTabs.revision}:${maintainerNow.entriesCount}:${Object.keys(maintainerNow.activeJobs || {}).length}`
        : '';
      if (cacheKey && snap._defaultSnapKey === cacheKey && typeof snap._defaultSnapJson === 'string') {
        res.end(snap._defaultSnapJson);
        return;
      }
      const payload = displayPayload(snap, chosen, swarmTabs, maintainerNow);
      const bodyJson = JSON.stringify(snapshotView(payload, view, url.searchParams.get('preview')));
      if (cacheKey) {
        snap._defaultSnapKey = cacheKey;
        snap._defaultSnapJson = bodyJson;
      }
      res.end(bodyJson);
      return;
    }

    // Item 15: open the exact source of a card, the journal message or the room's Work row.
    // Only sources of cards on that swarm's board are served, so no swarm reads another's.
    if (req.method === 'GET' && url.pathname === '/api/source') {
      const reply = (status, body) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify(body));
      };
      const snap = await buildSnapshot(false);
      const swarmId = (url.searchParams.get('swarm') || '').trim().toLowerCase();
      const chosen = snap.swarms.find(sw => sw.id === swarmId);
      if (!chosen) return reply(404, { ok: false, error: `Unknown swarm id: ${swarmId}` });
      const eventId = Number(url.searchParams.get('event'));
      const rowNumber = Number(url.searchParams.get('row'));
      const workId = (url.searchParams.get('work') || '').trim();
      const kind = Number.isSafeInteger(eventId) && eventId > 0 ? 'message'
        : Number.isSafeInteger(rowNumber) && rowNumber > 0 ? 'work-row'
        : workId ? 'work-item' : null;
      const id = kind === 'message' ? eventId : kind === 'work-row' ? rowNumber : workId;
      const card = (chosen.stage?.board || []).find(c => c?.provenance?.kind === kind && c.provenance.id === id);
      if (!kind || !card) return reply(404, { ok: false, error: 'No card on this board comes from that source' });
      if (kind === 'work-item') {
        let items = [];
        try { items = JSON.parse(readFileSync(join(RUNTIME_DIR, 'swarm-work.json'), 'utf-8')) || []; } catch {}
        const item = Array.isArray(items) ? items.find(r => r?.id === workId && r?.swarm === chosen.id) : null;
        if (!item) return reply(404, { ok: false, error: `Work item ${workId} is not in swarm-work.json` });
        return reply(200, {
          ok: true, kind, card: card.id, id: workId, swarm: item.swarm, type: item.type || 'work',
          state: item.state || 'open', requestedBy: item.requestedBy || null, assignedTo: item.assignedTo || null,
          thread: item.thread || null, createdAt: item.createdAt || null, claimedAt: item.claimedAt || null,
          title: item.title || '', body: item.body || '',
        });
      }
      if (kind === 'message') {
        let ev = acc.events.find(e => e?.id === eventId);
        if (!ev) ev = readSqliteEventsFromPathSync(join(HCOM_STATE_DIR, 'hcom.db'), eventId - 1, 1).events.find(e => e.id === eventId);
        if (!ev || ev.type !== 'message') return reply(404, { ok: false, error: `Message #${eventId} is not in the journal` });
        const d = ev.data || {};
        return reply(200, { ok: true, kind, card: card.id, id: eventId, from: d.from || ev.instance || null, to: d.delivered_to || [],
          thread: d.thread || null, intent: d.intent || null, replyTo: d.reply_to || null, at: ev.ts || ev.timestamp || null, text: String(d.text || '') });
      }
      const roomFile = chosen.roomFile;
      if (!roomFile || !existsSync(roomFile)) return reply(404, { ok: false, error: 'This swarm has no room file' });
      const md = readFileSync(roomFile, 'utf-8');
      const rb = await getRoomBriefMod();
      const parsedRows = rb?.parseProjectRoom ? rb.parseProjectRoom(md)?.work : null;
      const row = Array.isArray(parsedRows) ? parsedRows[rowNumber - 1] : null;
      if (!row) return reply(404, { ok: false, error: `Work row ${rowNumber} is not in ${relative(ROOT, roomFile)}` });
      const lineIndex = md.split(/\r?\n/).findIndex(line => line.trim().startsWith('|') && String(row.task || '').trim() && line.includes(String(row.task).trim()));
      return reply(200, { ok: true, kind, card: card.id, id: rowNumber, path: relative(ROOT, roomFile), line: lineIndex >= 0 ? lineIndex + 1 : null,
        task: row.task || '', owner: row.owner || '', state: row.state || '', artifact: row.artifact || '',
        editedAt: statSync(roomFile).mtime.toISOString() });
    }

    if (req.method === 'GET' && url.pathname === '/api/comm-stats') {
      pollSqliteWalImmediate();
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ ok: true, cursor: acc.cursor, ...summarizeCommStats() }));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/wait') {
      const tStart = Date.now();
      pollSqliteWalImmediate();
      const after = url.searchParams.has('after') ? Number(url.searchParams.get('after')) : acc.cursor;
      const timeoutMs = Math.max(50, Math.min(120000, Number(url.searchParams.get('timeoutMs') || 30000)));
      const csvSet = key => {
        const raw = (url.searchParams.get(key) || '').trim();
        if (!raw) return null;
        return new Set(raw.split(',').map(s => s.trim().replace(/^@/, '').toLowerCase()).filter(Boolean));
      };
      const typeParam = (url.searchParams.get('type') || 'message').trim().toLowerCase();
      const filter = {
        after: Number.isFinite(after) ? after : acc.cursor,
        nonce: (url.searchParams.get('nonce') || '').trim(),
        types: typeParam === 'any' || typeParam === '*' ? null : new Set(typeParam.split(',').map(s => s.trim()).filter(Boolean)),
        from: csvSet('from'),
        excludeFrom: csvSet('excludeFrom'),
        to: csvSet('to'),
        thread: (url.searchParams.get('thread') || '').trim().replace(/^#/, '').toLowerCase(),
        replyTo: (url.searchParams.get('replyTo') || '').trim(),
        intents: csvSet('intent'),
      };

      const immediateMatches = [];
      // If `after` precedes our bounded 2000-row RAM window, backfill directly from read-only SQLite
      if (filter.after >= 0 && acc.evicted > 0 && acc.events.length > 0 && filter.after < acc.events[0].id) {
        const backfilled = tailEventsFromSqliteSync(filter.after, 2000);
        if (backfilled.status === 'ok') {
          for (const ev of backfilled.events) {
            if (ev.id < acc.events[0].id && matchesWaitFilter(ev, filter)) immediateMatches.push(ev);
          }
        }
      }
      for (const ev of acc.events) {
        if (matchesWaitFilter(ev, filter)) immediateMatches.push(ev);
      }
      if (immediateMatches.length > 0) {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify({
          ok: true,
          timedOut: false,
          immediate: true,
          elapsedMs: Date.now() - tStart,
          gen: acc.resets || 0,
          cursor: acc.cursor,
          matched: immediateMatches,
        }));
        return;
      }

      if (eventWaiters.size >= MAX_WAITERS) {
        throw new Error(`Too many concurrent /api/wait listeners (max ${MAX_WAITERS})`);
      }

      req.setTimeout(0);
      await new Promise(resolveDone => {
        const waiter = {
          filter,
          timer: setTimeout(() => {
            eventWaiters.delete(waiter);
            if (!res.writableEnded) {
              res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
              res.end(JSON.stringify({
                ok: false,
                timedOut: true,
                elapsedMs: Date.now() - tStart,
                gen: acc.resets || 0,
                cursor: acc.cursor,
                matched: [],
              }));
            }
            resolveDone();
          }, timeoutMs),
          onReset() {
            if (!res.writableEnded) {
              res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
              res.end(JSON.stringify({
                ok: false,
                timedOut: false,
                dbReset: true,
                elapsedMs: Date.now() - tStart,
                gen: acc.resets || 0,
                cursor: acc.cursor,
                matched: [],
              }));
            }
            resolveDone();
          },
          resolve(matched) {
            if (!res.writableEnded) {
              res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
              res.end(JSON.stringify({
                ok: true,
                timedOut: false,
                immediate: false,
                elapsedMs: Date.now() - tStart,
                gen: acc.resets || 0,
                cursor: acc.cursor,
                matched,
              }));
            }
            resolveDone();
          },
        };
        eventWaiters.add(waiter);
        const cleanup = () => {
          if (eventWaiters.delete(waiter)) {
            clearTimeout(waiter.timer);
            resolveDone();
          }
        };
        req.on('close', cleanup);
        req.on('error', cleanup);
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/comm-ping') {
      const { nonce = '' } = await readJsonBody(req);
      const cleanNonce = String(nonce || '').trim();
      if (!cleanNonce || cleanNonce.length > 128) throw new Error('Invalid ping nonce');
      const synthetic = {
        id: acc.cursor + 1,
        ts: new Date().toISOString(),
        type: 'ping',
        instance: 'comm-probe',
        data: { nonce: cleanNonce, from: 'comm-probe' },
      };
      notifyEventWaiters(synthetic);
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, nonce: cleanNonce }));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/fast-send') {
      const t0 = Date.now();
      const {
        sender = '',
        targets = [],
        broadcast = false,
        thread: rawThread = '',
        intent: rawIntent = 'request',
        replyTo: rawReplyTo = '',
        body = '',
        swarmId: rawSwarmId = '',
        wait = false,
        waitTimeoutMs = 30000,
      } = await readJsonBody(req);
      const finalText = String(body || '').trim();
      if (!finalText) throw new Error('Empty message body');
      const cleanSender = String(sender || '').trim().replace(/^@/, '');
      if (cleanSender && !/^[a-zA-Z0-9_-]{1,32}$/.test(cleanSender)) {
        throw new Error('Invalid sender handle');
      }
      const intent = ['request', 'inform', 'ack'].includes(rawIntent) ? rawIntent : 'request';
      const replyTo = String(rawReplyTo || '').trim();
      if (replyTo && !/^\d+(:[A-Z0-9]{4})?$/.test(replyTo)) throw new Error('Invalid replyTo token');
      let thread = String(rawThread || '').trim().replace(/^#/, '');
      if (thread && !/^[a-zA-Z0-9._:-]{1,64}$/.test(thread)) throw new Error('Invalid thread name');
      if (!thread && replyTo) {
        thread = inferThreadFromReply(recentThreadByEventId, replyTo);
      }

      let recipientHandles = [];
      if (broadcast) {
        const snap = await buildSnapshot(false);
        const hMap = snap.handleToSwarm || retainedHandleToSwarm;
        const explicitSw = String(rawSwarmId || '').trim().toLowerCase();
        if (explicitSw && !snap.swarms.some(s => s.id === explicitSw)) {
          throw new Error(`Unknown swarm id: ${explicitSw}`);
        }
        const targetSwarm = explicitSw || hMap.get(cleanSender.toLowerCase()) || snap.defaultSwarmId;
        recipientHandles = snap.rawRoster
          .filter(r => r.tool !== 'antigravity' && (!r.parent_name || r.parent_name === (r.base_name || r.name)))
          .map(r => r.base_name || r.name)
          .filter(h => h && h !== cleanSender && (hMap.get(h.toLowerCase()) || snap.defaultSwarmId) === targetSwarm);
        if (!recipientHandles.length) throw new Error('No active outer collaborators available to receive broadcast');
      } else {
        recipientHandles = (Array.isArray(targets) ? targets : [targets])
          .map(t => String(t || '').trim().replace(/^@/, ''))
          .filter(Boolean);
        if (!recipientHandles.length) throw new Error('At least one @target handle is required');
        for (const h of recipientHandles) {
          if (!/^[a-zA-Z0-9_-]{1,32}$/.test(h)) throw new Error(`Invalid target handle: ${h}`);
        }
      }

      const hcomArgs = [
        'send',
        ...(cleanSender ? ['--name', cleanSender] : ['--from', 'operator']),
        '--json',
        '--intent',
        intent,
        ...(thread ? ['--thread', thread] : []),
        ...(replyTo ? ['--reply-to', replyTo] : []),
        ...recipientHandles.map(h => `@${h}`),
        '--',
        finalText,
      ];

      const { stdout } = await sendWithLeadInbox(RUNTIME_DIR, hcomArgs);
      const parsed = JSON.parse(stdout);
      commStats.fastSends++;
      // Immediately ingest from SQLite WAL so SSE clients & waiters see it in <1ms!
      pollSqliteWalImmediate();
      const sendElapsedMs = Date.now() - t0;

      if (!wait) {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ...parsed, sendElapsedMs, via: 'bridge-fast-send' }));
        return;
      }

      const afterId = Number(parsed?.event_id) || acc.cursor;
      const expectedSenders = new Set(
        (Array.isArray(parsed?.delivered_to) ? parsed.delivered_to : recipientHandles).map(s => String(s).toLowerCase()),
      );
      const wFilter = {
        after: afterId,
        types: new Set(['message']),
        from: expectedSenders.size ? expectedSenders : null,
        excludeFrom: cleanSender ? new Set([cleanSender.toLowerCase()]) : null,
        to: null,
        thread: thread ? thread.toLowerCase() : '',
        replyTo: !broadcast && Number.isInteger(parsed?.event_id) && parsed.event_id > 0 ? String(parsed.event_id) : '',
        intents: null,
      };
      if (eventWaiters.size >= MAX_WAITERS) {
        throw new Error(`Too many concurrent /api/wait listeners (max ${MAX_WAITERS})`);
      }
      const clampTimeout = Math.max(50, Math.min(120000, Number(waitTimeoutMs) || 30000));
      const already = acc.events.filter(ev => matchesWaitFilter(ev, wFilter));
      if (already.length > 0) {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({
          ...parsed,
          sendElapsedMs,
          via: 'bridge-fast-send',
          waitResult: { ok: true, timedOut: false, elapsedMs: Date.now() - t0, matched: already },
        }));
        return;
      }

      req.setTimeout(0);
      await new Promise(resolveDone => {
        const waiter = {
          filter: wFilter,
          timer: setTimeout(() => {
            eventWaiters.delete(waiter);
            if (!res.writableEnded) {
              res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({
                ...parsed,
                sendElapsedMs,
                via: 'bridge-fast-send',
                waitResult: { ok: false, timedOut: true, elapsedMs: Date.now() - t0, matched: [] },
              }));
            }
            resolveDone();
          }, clampTimeout),
          onReset() {
            if (!res.writableEnded) {
              res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({
                ...parsed,
                sendElapsedMs,
                via: 'bridge-fast-send',
                waitResult: { ok: false, timedOut: false, dbReset: true, elapsedMs: Date.now() - t0, matched: [] },
              }));
            }
            resolveDone();
          },
          resolve(matched) {
            if (!res.writableEnded) {
              res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({
                ...parsed,
                sendElapsedMs,
                via: 'bridge-fast-send',
                waitResult: { ok: true, timedOut: false, elapsedMs: Date.now() - t0, matched },
              }));
            }
            resolveDone();
          },
        };
        eventWaiters.add(waiter);
        const cleanup = () => {
          if (eventWaiters.delete(waiter)) {
            clearTimeout(waiter.timer);
            resolveDone();
          }
        };
        req.on('close', cleanup);
        req.on('error', cleanup);
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/goal') {
      const { goal, swarmId } = await readJsonBody(req);
      const rawGoalTrimmed = String(goal || '').replace(/\r\n?/g, '\n').trim();
      if (!rawGoalTrimmed) throw new Error('Goal cannot be empty');
      if (rawGoalTrimmed.length > 4000) throw new Error('Goal exceeds 4000 characters');
      {
        const gLines = rawGoalTrimmed.split('\n');
        let fence = null;
        const kept = [];
        for (let i = 0; i < gLines.length; i++) {
          const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(gLines[i]);
          if (fence) {
            if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
            continue;
          }
          if (marker) {
            fence = marker[1];
            kept.push('');
            continue;
          }
          if (/^ {0,3}#{1,2}[ \t]+(.+?)\s*$/.test(gLines[i])) break;
          kept.push(gLines[i]);
        }
        if (kept.join('\n').trim() !== rawGoalTrimmed) {
          throw new Error('Goal cannot contain # / ## section headings or fenced code blocks');
        }
      }
      lastBuiltSnapshot = null;
      const preSnap = await buildSnapshot(true);
      const explicitSw = String(swarmId || '').trim().toLowerCase();
      if (explicitSw && !preSnap.swarms.some(s => s.id === explicitSw)) {
        throw new Error(`Unknown swarm id: ${explicitSw}`);
      }
      const targetSwarm = explicitSw || preSnap.defaultSwarmId || 'starling';
      const canonFile = p => {
        if (!p) return null;
        const abs = resolve(p);
        if (typeof realpathSync === 'function') {
          try { return realpathSync(abs); } catch {}
          const parent = resolve(abs, '..');
          const leaf = abs.slice(parent.length).replace(/^[/\\]+/, '');
          try { return leaf ? resolve(realpathSync(parent), leaf) : abs; } catch {}
        }
        return abs;
      };
      const canonDir = p => {
        if (!p) return null;
        const abs = resolve(p);
        if (typeof realpathSync === 'function') {
          try { return realpathSync(abs); } catch {}
        }
        return abs;
      };
      const homeRoom = getHomeRoomFile();
      const canonRootFile = canonFile(homeRoom);
      const canonRootDir = canonDir(ROOT);
      // Loaded before the commit so the receipt below needs no await between commit and response.
      const receiptRb = await getRoomBriefMod();
      const freshRoster =
        typeof getRoster === 'function'
          ? await getRoster(true)
          : (Array.isArray(preSnap.rawRoster) ? preSnap.rawRoster : null);
      const regSwarmsNow =
        typeof loadSwarmsRegistry === 'function'
          ? (loadSwarmsRegistry(RUNTIME_DIR)?.swarms || {})
          : {};
      const snapById = new Map(preSnap.swarms.map(s => [s.id, s]));
      let liveRoomsBySwarm = new Map();
      let hasAuthoritativeLivePartition = false;
      let receiptPartitionInput = { rootDir: ROOT, runtimeDir: RUNTIME_DIR };
      let freshTargetDesc = null;
      if (typeof partitionSwarmSessions === 'function') {
        if (Array.isArray(freshRoster)) {
          const liveSessions =
            typeof loadAgySessions === 'function' ? loadAgySessions() : (preSnap.rawSessions || {});
          const liveEvents =
            typeof acc === 'object' && Array.isArray(acc?.events)
              ? acc.events
              : (preSnap.eventsSnap || []);
          receiptPartitionInput = {
            rootDir: ROOT,
            runtimeDir: RUNTIME_DIR,
            roster: freshRoster,
            sessions: liveSessions,
            events: liveEvents,
          };
          const freshPartition = partitionSwarmSessions(receiptPartitionInput);
          freshTargetDesc = freshPartition.descriptors.find(d => d.id === targetSwarm) || null;
          if (!freshTargetDesc) {
            throw new Error(`Unknown swarm id: ${targetSwarm}`);
          }
          liveRoomsBySwarm = freshPartition.allRoomFilesBySwarm || new Map();
          hasAuthoritativeLivePartition = true;
        } else {
          liveRoomsBySwarm =
            partitionSwarmSessions({
              rootDir: ROOT,
              runtimeDir: RUNTIME_DIR,
            }).allRoomFilesBySwarm || new Map();
          for (const s of preSnap.swarms) {
            if (s.roomFile && !liveRoomsBySwarm.get(s.id)) liveRoomsBySwarm.set(s.id, s.roomFile);
          }
        }
      } else {
        for (const s of preSnap.swarms) {
          if (s.roomFile) liveRoomsBySwarm.set(s.id, s.roomFile);
        }
      }
      const effectiveRoomOf = id => {
        if (liveRoomsBySwarm.has(id)) {
          const r = liveRoomsBySwarm.get(id);
          return r ? resolve(r) : null;
        }
        if (hasAuthoritativeLivePartition) return id === 'starling' ? homeRoom : null;
        const snapSw = snapById.get(id);
        return snapSw?.roomFile ? resolve(snapSw.roomFile) : (id === 'starling' ? homeRoom : null);
      };
      const isFileSharedByOther = (fileToCheck, selfId) => {
        if (!fileToCheck) return false;
        if (selfId !== 'starling' && fileToCheck === canonRootFile) return true;
        const allIds = hasAuthoritativeLivePartition
          ? new Set([...liveRoomsBySwarm.keys(), ...Object.keys(regSwarmsNow)])
          : new Set([...liveRoomsBySwarm.keys(), ...Object.keys(regSwarmsNow), ...snapById.keys()]);
        for (const otherId of allIds) {
          if (otherId === selfId) continue;
          const otherRoom = canonFile(effectiveRoomOf(otherId));
          if (otherRoom === fileToCheck) return true;
        }
        return false;
      };
      const swEntry = snapById.get(targetSwarm);
      const liveSelfReg = regSwarmsNow[targetSwarm] || null;
      // One goal derivation, used both for the pre-commit comparison and for the commit-time receipt.
      // It mirrors buildSingleSwarmEntry: explicit goal, same-key or blank-room acceptance, room goal,
      // then the inferred fallback.
      const goalKeyOf = g =>
        String(g || '').trim().split(/\r?\n/)[0].trim().replace(/^[-*#>\s]+/, '').replace(/\s+/g, ' ').toLowerCase();
      const deriveGoal = desc => {
        const events = Array.isArray(desc?.events) ? desc.events : [];
        const isRootFile = Boolean(desc?.roomFile && canonFile(desc.roomFile) === canonRootFile);
        const md = isRootFile ? (existsSync(homeRoom) ? readFileSync(homeRoom, 'utf-8') : '') : (desc?.roomMd || '');
        const fallback = desc?.explicitGoal || desc?.inferredGoal?.full || '';
        const explicit = String(desc?.explicitGoal || '').trim();
        let brief = receiptRb?.parseProjectRoom ? receiptRb.parseProjectRoom(md) : null;
        if (explicit) {
          const sameKey =
            (Boolean(brief?.goal) && goalKeyOf(brief.goal) === goalKeyOf(explicit)) ||
            (!brief?.goal && desc?.acceptBlankRoomGoal === true);
          brief = sameKey ? { ...(brief || {}), goal: explicit } : { goal: explicit, finishedMeans: [], work: [] };
        } else if (fallback && !brief?.goal) {
          brief = { ...(brief || {}), goal: fallback };
        }
        return { rawGoal: desc?.explicitGoal || brief?.goal || fallback, brief, events };
      };
      // #6383: compare the request with the goal of the room this request will actually write. The
      // fresh partition (taken after the last await) selected that room; preSnap may predate a move.
      const prevGoalText = (freshTargetDesc ? deriveGoal(freshTargetDesc).rawGoal : swEntry?.goal?.full) || '';
      const prevExplicitGoal = String(liveSelfReg?.goal || '').trim();
      const headlineChanged =
        Boolean(prevGoalText) && normalizeGoalKey(prevGoalText) !== normalizeGoalKey(rawGoalTrimmed);
      const targetGoalKey = normalizeGoalKey(rawGoalTrimmed);
      if (targetSwarm === 'starling') {
        const prevScope = liveSelfReg?.blankRoomScope;
        const ownedBlankBefore =
          !prevExplicitGoal ||
          liveSelfReg?.acceptBlankRoomGoal === true ||
          Boolean(
            prevScope &&
              canonFile(prevScope.roomFile) === canonRootFile &&
              prevScope.goalKey === normalizeGoalKey(prevExplicitGoal),
          );
        if (isFileSharedByOther(canonRootFile, 'starling')) {
          upsertSwarmSession(RUNTIME_DIR, {
            id: 'starling',
            directory: liveSelfReg?.directory || ROOT,
            goal: rawGoalTrimmed,
            blankRoomScope:
              !headlineChanged && ownedBlankBefore && canonRootFile
                ? { roomFile: canonRootFile, goalKey: targetGoalKey }
                : null,
          });
        } else {
          updateGoalInProjectRoom(rawGoalTrimmed, {
            roomFile: homeRoom,
            previousGoal: prevGoalText,
            previousExplicitGoal: prevExplicitGoal,
            ownedBlankRoomBefore: ownedBlankBefore,
          });
          upsertSwarmSession(RUNTIME_DIR, { id: 'starling', clearGoal: true, clearIfUnregistered: true });
        }
        cachedRoomMd = '';
        cachedRoomBrief = null;
        roomBriefByMdCache.clear();
      } else {
        const swRoomFile = effectiveRoomOf(targetSwarm);
        const canonSwRoom = canonFile(swRoomFile);
        const prevScope = liveSelfReg?.blankRoomScope;
        const ownedBlankBefore =
          !prevExplicitGoal ||
          liveSelfReg?.acceptBlankRoomGoal === true ||
          Boolean(
            prevScope &&
              canonSwRoom &&
              canonFile(prevScope.roomFile) === canonSwRoom &&
              prevScope.goalKey === normalizeGoalKey(prevExplicitGoal),
          );
        const shared = isFileSharedByOther(canonSwRoom, targetSwarm);
        if (swRoomFile && !shared && existsSync(swRoomFile)) {
          updateGoalInProjectRoom(rawGoalTrimmed, {
            roomFile: swRoomFile,
            previousGoal: prevGoalText,
            previousExplicitGoal: prevExplicitGoal,
            ownedBlankRoomBefore: ownedBlankBefore,
          });
        }
        roomBriefByMdCache.clear();
        upsertSwarmSession(RUNTIME_DIR, {
          id: targetSwarm,
          goal: rawGoalTrimmed,
          blankRoomScope:
            shared && !headlineChanged && ownedBlankBefore && canonSwRoom
              ? { roomFile: canonSwRoom, goalKey: targetGoalKey }
              : null,
        });
      }
      // Commit-time receipt (#6291). The response describes THIS request's committed write, derived
      // synchronously (no await) from the registry and room file just written and the roster captured
      // before the commit. A later snapshot is not consulted, so a worker leaving after the commit
      // cannot turn a committed save into a 400, and a concurrent POST cannot lend this response its goal.
      // The goal epoch is persisted here too, so later snapshots report the same startedAt.
      let receiptDesc = null;
      if (typeof partitionSwarmSessions === 'function') {
        try {
          receiptDesc =
            partitionSwarmSessions(receiptPartitionInput).descriptors.find(d => d.id === targetSwarm) || null;
        } catch {
          receiptDesc = null;
        }
      }
      if (!receiptDesc) {
        const regAfter =
          (typeof loadSwarmsRegistry === 'function' ? loadSwarmsRegistry(RUNTIME_DIR)?.swarms?.[targetSwarm] : null) || {};
        const fbRoom = effectiveRoomOf(targetSwarm);
        const fbHasRoom = Boolean(fbRoom && existsSync(fbRoom));
        const fbScope = regAfter.blankRoomScope;
        receiptDesc = {
          id: targetSwarm,
          roomFile: fbHasRoom ? fbRoom : null,
          roomMd: fbHasRoom ? readFileSync(fbRoom, 'utf-8') : '',
          explicitGoal: regAfter.goal || null,
          acceptBlankRoomGoal: Boolean(
            fbHasRoom &&
              regAfter.goal &&
              ((!fbScope && regAfter.acceptBlankRoomGoal === true) ||
                (fbScope &&
                  canonFile(fbScope.roomFile) === canonFile(fbRoom) &&
                  fbScope.goalKey === goalKeyOf(regAfter.goal))),
          ),
          inferredGoal: swEntry?.goal?.full ? { full: swEntry.goal.full } : null,
          events: [],
        };
      }
      const { rawGoal: receiptRawGoal, brief: receiptBrief, events: receiptEvents } = deriveGoal(receiptDesc);
      const receiptStartedAtFallback = resolveSwarmStartedAt(receiptEvents, targetSwarm);
      const { epoch: receiptEpoch, changed: receiptEpochChanged } = resolveGoalEpoch({
        epochs: loadGoalEpochs(),
        swarmId: targetSwarm,
        rawGoal: receiptRawGoal,
        events: receiptEvents,
        roomBrief: receiptBrief,
        fallbackStartedAt: receiptStartedAtFallback,
        createdAt: receiptDesc?.createdAt || loadSwarmsRegistry(RUNTIME_DIR)?.swarms?.[targetSwarm]?.createdAt || null,
        gen: typeof acc === 'object' && acc ? acc.resets || 0 : undefined,
        cursor: typeof acc === 'object' && acc && typeof acc.cursor === 'number' ? acc.cursor : undefined,
      });
      if (receiptEpochChanged) saveGoalEpoch(targetSwarm, receiptEpoch);
      const committedGoal = {
        headline: distillGoalHeadline(receiptRawGoal),
        full: receiptRawGoal,
        // Same normalization the snapshot applies to model.room (#6383: e.g. its 100-entry cap).
        finishedMeans:
          normalizeModel({
            agents: [],
            room: {
              goal: receiptRawGoal,
              finishedMeans: Array.isArray(receiptBrief?.finishedMeans) ? receiptBrief.finishedMeans : [],
            },
          })?.room?.finishedMeans || [],
        startedAt: receiptEpoch.startedAt || receiptStartedAtFallback,
      };
      lastBuiltSnapshot = null;
      scheduleBroadcast(true);
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, swarmId: targetSwarm, goal: committedGoal }));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/stream') {
      const snap = await buildDisplaySnapshot();
      if (sseClients.size >= MAX_SSE_CLIENTS) {
        const oldest = sseClients.values().next().value;
        if (oldest) {
          try { oldest.end(); } catch {}
          dropSseClient(oldest);
        }
      }
      req.setTimeout(0);
      req.socket?.setNoDelay?.(true);
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
      });
      sseClients.add(res);
      const onDrop = () => dropSseClient(res);
      req.on('close', onDrop);
      req.on('error', onDrop);
      res.on('close', onDrop);
      res.on('error', onDrop);

      const board = url.searchParams.get('view') === 'board';
      const preview = url.searchParams.get('preview') || '';
      if (board) boardPreviews.set(res, preview);
      const payload = displayPayload(snap);
      writeSseFrame(res, 'snapshot', board ? snapshotView(payload, 'board', preview) : payload);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/send') {
      const { target, body, meta = {}, broadcast = false } = await readJsonBody(req);
      const rawText = String(body || '').trim();
      if (!rawText) throw new Error('Empty message body');

      const thread = typeof meta?.thread === 'string' ? meta.thread.trim().replace(/^#/, '') : '';
      const intent = ['request', 'inform', 'ack'].includes(meta?.intent) ? meta.intent : 'request';
      const replyTo = typeof meta?.replyTo === 'string' || typeof meta?.replyTo === 'number'
        ? String(meta.replyTo).trim()
        : '';

      if (thread && !/^[a-zA-Z0-9._:-]{1,64}$/.test(thread)) {
        throw new Error('Invalid thread name');
      }
      if (replyTo && !/^\d+(:[A-Z0-9]{4})?$/.test(replyTo)) {
        throw new Error('Invalid replyTo token');
      }

      let rawName = null;
      let expectedRecipients = [];
      const args = ['hcom', 'send', '-b', '--json', '--intent', intent];
      let finalText = rawText;

      if (broadcast) {
        if (!/^OPEN HELP REQUEST/i.test(finalText)) {
          finalText = `OPEN HELP REQUEST: ${finalText}`;
        }
        const snap = await buildSnapshot(true);
        const hMap = snap.handleToSwarm || retainedHandleToSwarm;
        const explicitSw = String(meta?.swarmId || '').trim().toLowerCase();
        if (explicitSw && !snap.swarms.some(s => s.id === explicitSw)) {
          throw new Error(`Unknown swarm id: ${explicitSw}`);
        }
        const targetSwarm = explicitSw || snap.defaultSwarmId;
        const peerHandles = snap.rawRoster
          .filter(r => r.tool !== 'antigravity' && (!r.parent_name || r.parent_name === (r.base_name || r.name)))
          .map(r => r.base_name || r.name)
          .filter(h => h && (hMap.get(h.toLowerCase()) || snap.defaultSwarmId) === targetSwarm);
        if (peerHandles.length === 0) {
          throw new Error('No active outer collaborators available to receive broadcast');
        }
        expectedRecipients = peerHandles;
        if (thread) args.push('--thread', thread);
        args.push(...peerHandles.map(h => `@${h}`), '--', finalText);
      } else {
        ({ rawName } = await revalidateTarget(target));
        expectedRecipients = [rawName];
        if (thread) args.push('--thread', thread);
        if (replyTo) args.push('--reply-to', replyTo);
        args.push(`@${rawName}`, '--', finalText);
      }

      const cursorBefore = acc.cursor;
      try {
        const { stdout } = await sendWithLeadInbox(RUNTIME_DIR, args.slice(1));
        const parsed = JSON.parse(stdout);
        pollSqliteWalImmediate();
        const deliveredTo = Array.isArray(parsed?.delivered_to) ? parsed.delivered_to.filter(Boolean) : [];
        const hasValidId = Number.isInteger(parsed?.event_id) && parsed.event_id > 0;
        const record = { ts: new Date().toISOString(), target: broadcast ? 'broadcast' : target, rawName, receipt: parsed, reconciled: false };
        appendFileSync(RECEIPTS_FILE, JSON.stringify(record) + '\n');
        scheduleBroadcast(false);
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        if (hasValidId && deliveredTo.length > 0) {
          res.end(JSON.stringify({
            receipt: { kind: 'routed', eventId: String(parsed.event_id), deliveredTo },
          }));
        } else {
          res.end(JSON.stringify({
            receipt: { kind: 'unverified', deliveredTo },
          }));
        }
      } catch (sendErr) {
        const { stdout: recentLines } = await hcomEnvAsync(['hcom', 'events', '--type', 'message', '--full', '--last', '20'],
          { timeout: 5000 },
        ).catch(() => ({ stdout: '' }));
        const matches = [];
        for (const line of recentLines.split('\n')) {
          if (!line.trim()) continue;
          let ev;
          try { ev = JSON.parse(line); } catch { continue; }
          const d = ev?.data || {};
          const delivered = Array.isArray(d.delivered_to) ? d.delivered_to.filter(Boolean) : [];
          if (
            Number.isInteger(ev?.id) &&
            ev.id > cursorBefore &&
            d.from === 'bigboss' &&
            (d.intent || 'request') === intent &&
            (d.thread || '') === thread &&
            String(d.reply_to || '') === replyTo &&
            d.text === finalText &&
            delivered.length > 0 &&
            expectedRecipients.every(r => delivered.includes(r))
          ) {
            matches.push({ ev, delivered });
          }
        }
        if (matches.length === 1) {
          const { ev, delivered } = matches[0];
          appendFileSync(RECEIPTS_FILE, JSON.stringify({ ts: new Date().toISOString(), target: broadcast ? 'broadcast' : target, rawName, receipt: { event_id: ev.id, delivered_to: delivered }, reconciled: true }) + '\n');
          scheduleBroadcast(false);
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ receipt: { kind: 'routed', eventId: String(ev.id), deliveredTo: delivered, reconciled: true } }));
          return;
        }
        throw sendErr;
      }
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/models') {
      const catalog = discoverAllHarnessModels({ force: url.searchParams.get('refresh') === '1' });
      const taskQuery = url.searchParams.get('task') || '';
      const recommendation = recommendModelsForTask(taskQuery, catalog);
      const snap = await buildSnapshot(false);
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify({
        catalog,
        recommendation,
        activeAgents: snap.model.agents.map(a => ({
          id: a.id,
          name: a.name,
          provider: a.provider,
          model: a.model || null,
          effort: a.effort || null,
          modelBadge: a.modelBadge || null,
        })),
      }));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/scale') {
      const { provider, model: reqModel, effort: reqEffort, task: reqTask, swarmId: reqSwarmId } = await readJsonBody(req);
      const snap = await buildSnapshot(false);
      const explicitSw = String(reqSwarmId || '').trim().toLowerCase();
      if (explicitSw && !snap.swarms.some(s => s.id === explicitSw)) {
        throw new Error(`Unknown swarm id: ${explicitSw}`);
      }
      const targetSwarm = explicitSw || snap.defaultSwarmId || 'starling';
      const swObj = snap.swarms.find(s => s.id === targetSwarm);
      const scaleDir = swObj?.directory || ROOT;
      const scaleTagArgs = ['--tag', targetSwarm];
      const catalog = discoverAllHarnessModels();
      const rec = recommendModelsForTask(reqTask || '', catalog).recommendations;
      const safeToken = v => (typeof v === 'string' && /^[a-zA-Z0-9._:-]{1,64}$/.test(v.trim()) ? v.trim() : '');

      if (provider === 'claude') {
        const claudeAllowed = new Set(['opus', 'sonnet', 'haiku', 'fable', ...(catalog.claude?.models || []).map(m => m.id)]);
        const rawTok = safeToken(reqModel);
        if (rawTok && rawTok !== 'auto' && !claudeAllowed.has(rawTok)) {
          throw new Error(`Model '${rawTok}' is not in the Claude Code catalog`);
        }
        const chosenModel = !rawTok || rawTok === 'auto' ? rec.claude.model : rawTok;
        const chosenEffort = safeToken(reqEffort) || (!rawTok || rawTok === 'auto' || reqTask ? rec.claude.effort : '');
        const extra = [
          ...(chosenModel ? ['--model', chosenModel] : []),
          ...(chosenEffort ? ['--effort', chosenEffort] : []),
        ];
        // Release A1: never launch a headless Claude bird into a folder Claude Code would ask to trust.
        const claudeConfig = readClaudeConfig();
        if (claudeConfig && !claudeTrustedKey(claudeConfig, scaleDir, { repoTop: gitMainTop(scaleDir) })) {
          throw new Error(explainLaunch({
            state: 'blocked', details: ['Do you trust the files in this folder?'], harness: 'claude', dir: scaleDir, prelaunch: true,
            spawnArgs: `claude${targetSwarm !== 'starling' ? ` --swarm ${targetSwarm}` : ''}`,
          }));
        }
        // C1: through scaleClaudeArgv, so a board-added Claude bird gets the status line that reports its limits.
        await hcomEnvAsync(scaleClaudeArgv({ root: ROOT, dir: scaleDir, tagArgs: scaleTagArgs, extra }),
          { timeout: 25000, env: launchEnv(ROOT) }, // R15: a board-added bird starts with "How a bird works" too
        ).catch(err => { throw new Error(`hcom could not launch the Claude Code bird: ${describeHcomError(err).text}`); });
      } else if (provider === 'codex') {
        const codexAllowed = new Set((catalog.codex?.models || []).map(m => m.id));
        const rawTok = safeToken(reqModel);
        if (rawTok && rawTok !== 'auto' && codexAllowed.size > 0 && !codexAllowed.has(rawTok)) {
          throw new Error(`Model '${rawTok}' is not in the Codex catalog`);
        }
        const chosenModel = !rawTok || rawTok === 'auto' ? rec.codex.model : rawTok;
        const chosenEffort = safeToken(reqEffort) || (!rawTok || rawTok === 'auto' || reqTask ? rec.codex.effort : '');
        const extra = [
          ...(chosenModel ? ['-m', chosenModel] : []),
          ...(chosenEffort ? ['-c', `model_reasoning_effort="${chosenEffort}"`] : []),
        ];
        await hcomEnvAsync(['hcom', '1', 'codex', '--headless', ...scaleTagArgs, '--dir', scaleDir, '--json', '-s', 'workspace-write', '-a', 'never', '-c', 'check_for_update_on_startup=false', ...extra],
          { timeout: 25000, env: launchEnv(ROOT) },
        ).catch(err => { throw new Error(`hcom could not launch the Codex bird: ${describeHcomError(err).text}`); });
      } else if (provider === 'antigravity') {
        const agyTok = safeToken(reqModel);
        const chosenModel = (!agyTok || agyTok === 'auto' ? rec.antigravity.model : agyTok) || 'flash';
        const peerName = `${targetSwarm !== 'starling' ? targetSwarm.slice(0, 6) : 'agy'}${Math.random().toString(36).slice(2, 6)}`;
        await execFileAsync(
          process.execPath,
          antigravitySpawnArgv({ root: ROOT, name: peerName, model: chosenModel, room: scaleDir }),
          { timeout: 15000 },
        );
        if (targetSwarm !== 'starling') {
          upsertSwarmSession(RUNTIME_DIR, { id: targetSwarm, handles: [peerName] });
        }
      } else {
        throw new Error(`Unsupported scale provider: ${provider}`);
      }
      cachedRosterAt = 0;
      scheduleBroadcast(true);
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, swarmId: targetSwarm, message: `Scaled +1 ${provider} collaborator into ${targetSwarm}.` }));
      return;
    }

    if (url.pathname === '/api/maintainer' && ['GET', 'POST'].includes(req.method)) {
      if (req.method === 'GET') {
        const status = readMaintainerStatus({ root: ROOT, runtimeDir: RUNTIME_DIR, fresh: true });
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ ok: true, maintainer: status }));
        return;
      }
      const body = await readJsonBody(req);
      const action = body?.action === 'fix' ? 'fix' : 'run';
      const snap = await buildSnapshot(true);
      const targetSwarm = String(body?.swarmId || snap.defaultSwarmId || 'starling').trim().toLowerCase();
      const sw = snap.swarms.find(s => s.id === targetSwarm);
      if (!sw) {
        res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: `Unknown swarm: ${targetSwarm}` }));
        return;
      }
      if (sw.stage?.lifecycle?.awaitingIntegration) {
        res.writeHead(409, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: sw.stage.lifecycle.hint || 'Combined integration check required first.' }));
        return;
      }
      if (!launchAutonomousMaintainerJob(targetSwarm, { action: 'fix', goalStartedAt: sw.goal?.startedAt || null })) {
        res.writeHead(409, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: `@warden is already running an autonomous PR build.` }));
        return;
      }
      res.writeHead(202, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, started: true, swarmId: targetSwarm, action: 'fix', autonomous: true }));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/verify') {
      let stdout = '';
      try {
        ({ stdout } = await execFileAsync(
          process.execPath,
          [join(ROOT, 'starling'), 'verify', '--json'],
          { timeout: 45000 },
        ));
      } catch (verifyErr) {
        if (typeof verifyErr?.stdout === 'string' && verifyErr.stdout.trim().startsWith('{')) {
          stdout = verifyErr.stdout;
        } else {
          lastVerification = {
            ok: false,
            at: new Date().toISOString(),
            summary: `FAIL: Verification runner failed (${String(verifyErr?.message || verifyErr).slice(0, 180)})`,
            suites: [],
          };
          scheduleBroadcast(true);
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(lastVerification));
          return;
        }
      }
      const parsed = JSON.parse(stdout);
      lastVerification = {
        ok: Boolean(parsed.ok),
        at: new Date().toISOString(),
        summary: parsed.summary || (parsed.ok ? 'All verification suites passed.' : 'Verification failed.'),
        suites: parsed.suites || [],
      };
      scheduleBroadcast(true);
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(lastVerification));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/session') {
      const { target } = await readJsonBody(req);
      const { current, rawName, headless, agyBinding } = await revalidateTarget(target);
      if (agyBinding?.conversationId) {
        const [conv, kids] = await Promise.all([
          callConversationService('GetConversation', { conversationId: agyBinding.conversationId }, agyBinding.projectId || ''),
          callConversationService('ListConversations', { parentConversationId: agyBinding.conversationId, pageSize: 20 }, agyBinding.projectId || ''),
        ]);
        const summary = [
          `Agent: ${rawName} (Official Google Antigravity Harness) · conversation_id=${agyBinding.conversationId}`,
          `ToS Compliance: 100% native Antigravity runtime (no third-party PTY wrapper, no OAuth proxy, no custom hooks).`,
          `Open in Antigravity UI: conversation://${agyBinding.conversationId} (use native Stop / approval controls in Antigravity)`,
        ].join('\n');
        const screen = JSON.stringify({ conversation: conv, nativeChildren: kids?.conversations || [] }, null, 2);
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ summary, screen }));
        return;
      }
      const { stdout: screen } = await hcomEnvAsync(['hcom', 'term', '--', rawName],
        { timeout: 5000 },
      ).catch(e => ({ stdout: `PTY screen unavailable: ${e.message}` }));
      const controlGuide = [
        `Agent: ${rawName} (${current.provider}) · session_id=${current.sessionId} · incarnation=${current.incarnation}`,
        headless
          ? `Mode: headless PTY — WARNING: 'Disconnect Room (hcom stop)' terminates its owned process group.`
          : `Mode: interactive TUI — 'Disconnect Room (hcom stop)' leaves the interactive TUI running.`,
      ].join('\n');
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ summary: controlGuide, screen }));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/pty-action') {
      const { target, action } = await readJsonBody(req);
      const { rawName, headless, agyBinding } = await revalidateTarget(target);
      if (agyBinding?.conversationId && (action === 'enter' || action === 'approve_y')) {
        throw new Error('Antigravity runs natively in Antigravity.app; approve prompts in the Antigravity UI.');
      }
      let summary = '';
      if (action === 'enter') {
        await hcomEnvAsync(['hcom', 'term', 'inject', rawName, '--enter'], { timeout: 5000 });
        summary = `Injected Enter into ${rawName} PTY.`;
      } else if (action === 'approve_y') {
        await hcomEnvAsync(['hcom', 'term', 'inject', rawName, 'y', '--enter'], { timeout: 5000 });
        summary = `Injected 'y' + Enter into ${rawName} PTY.`;
      } else if (action === 'stop') {
        await hcomEnvAsync(['hcom', 'stop', rawName], { timeout: 8000 });
        summary = headless
          ? `Stopped headless participant ${rawName} (process group termination requested).`
          : `Disconnected room participation for ${rawName} (interactive TUI left running).`;
      } else if (action === 'kill') {
        await hcomEnvAsync(['hcom', 'kill', rawName, '--json'], { timeout: 8000 });
        summary = `Sent termination signal to ${rawName} via hcom kill.`;
      } else {
        throw new Error(`Unsupported PTY action: ${action}`);
      }
      cachedRosterAt = 0;
      scheduleBroadcast(true);
      const { stdout: screen } = agyBinding
        ? { stdout: '' }
        : await hcomEnvAsync(['hcom', 'term', '--', rawName], { timeout: 5000 }).catch(() => ({ stdout: '' }));
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, summary, screen }));
      return;
    }

    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  } catch (err) {
    if (res.headersSent) {
      try { res.end(); } catch {}
      return;
    }
    res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: String(err?.message || err) }));
  }
});

async function describeBindError(err) {
  if (err.code !== 'EADDRINUSE') return `Cannot listen on port ${PORT} (${err.code || 'listen error'}). Set STARLING_PORT to a free port.`;
  try {
    const response = await fetch(`http://127.0.0.1:${PORT}/api/health`, {
      signal: AbortSignal.timeout(800), redirect: 'error',
    });
    if (response.ok) {
      const health = await response.json();
      if (health?.ok && typeof health.root === 'string' && Number.isInteger(health.pid) && health.pid > 0) {
        return `Port ${PORT} already serves a Starling bridge (pid ${health.pid}). Use ./starling down or set STARLING_PORT.`;
      }
    }
  } catch {}
  return `Port ${PORT} is already in use. Set STARLING_PORT to a free port.`;
}

try {
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(PORT, '127.0.0.1', () => {
      server.off('error', rejectListen);
      resolveListen();
    });
  });
} catch (err) {
  shuttingDown = true;
  console.error(await describeBindError(err));
  process.exit(1);
}

function removeOwnedToken() {
  try {
    if (readFileSync(IPC_TOKEN_FILE, 'utf8').trim() === CSRF_TOKEN) unlinkSync(IPC_TOKEN_FILE);
  } catch {}
}

try {
  writeAtomic(IPC_TOKEN_FILE, CSRF_TOKEN + '\n', 0o600);
  let lstart = '';
  if (process.platform !== 'win32') {
    try {
      lstart = execFileSync('ps', ['-p', String(process.pid), '-o', 'lstart='], { stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf-8', timeout: 2000 }).trim();
    } catch {}
  }
  writeJsonAtomic(PID_FILE, { pid: process.pid, port: server.address().port, startedAt: BRIDGE_STARTED_AT, lstart, root: ROOT });
} catch (err) {
  removeOwnedToken();
  console.error(`Cannot publish bridge startup files (${err.code || 'write error'}). Check ${RUNTIME_DIR}.`);
  process.exit(1);
}

startFollower();
// Once per event, not once per record: relayToOfficialAntigravity goes over every recipient itself, so a message
// to two Antigravity birds that was in flight would otherwise be queued twice for each of them.
for (const event of new Set(relayResume.map(item => item.event))) void relayToOfficialAntigravity(event);
const { lsAddress } = getLsCredentials();
console.log(JSON.stringify({
  listening: `http://127.0.0.1:${PORT}`,
  pid: process.pid,
  revision: BRIDGE_REVISION,
  initialCursor: acc.cursor,
  agyLsConnected: Boolean(lsAddress),
}));
scheduleBoardSync(null);

function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(pollInterval);
  clearInterval(tidyInterval);
  clearTimeout(tidyFirst);
  clearInterval(pingInterval);
  for (const [f, h] of roomWatchers) {
    try { h?.close?.(); } catch {}
    try { unwatchFile(f); } catch {}
  }
  roomWatchers.clear();
  if (walWatcher) {
    try { walWatcher.close(); } catch {}
  }
  if (walFileWatcher) {
    try { walFileWatcher?.close(); } catch {}
  }
  if (dbFileWatcher) {
    try { dbFileWatcher?.close(); } catch {}
  }
  closeFastSqliteTailer();
  for (const w of eventWaiters) {
    clearTimeout(w.timer);
  }
  eventWaiters.clear();
  if (follower) {
    try { follower.kill(); } catch {}
  }
  for (const res of sseClients) {
    try { res.end(); } catch {}
  }
  sseClients.clear();
  removeOwnedToken();
  server.closeAllConnections?.();
  server.close(() => {
    try {
      const record = JSON.parse(readFileSync(PID_FILE, 'utf8'));
      if (record.pid === process.pid && record.startedAt === BRIDGE_STARTED_AT) unlinkSync(PID_FILE);
    } catch {}
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 1500).unref();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
