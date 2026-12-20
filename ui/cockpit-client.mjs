import { mountSwarm, goalWorkedLabel } from '/ui/swarm-ui.mjs';
import { renderStarlingSvg } from '/ui/starling.mjs';
import { mountFlockStage } from '/ui/flock-stage.mjs';
import { mountEndSummary } from '/ui/end-summary.mjs';

let TOKEN = document.querySelector('meta[name="starling-token"]')?.content || '';
// `./starling demo` serves this page over a recording: it says Replay, never Live.
const LIVE_WORD = document.querySelector('meta[name="starling-demo"]')?.content === 'recorded' ? 'Replay' : 'Live';
const PAGE_UI_VERSION = document.querySelector('meta[name="starling-ui-version"]')?.content || '';
// Beats that need attention are amber on the scrubber; every other beat is plain ink.
const ATTENTION_BEATS = new Set(['help', 'finding']);

// Track the untranslated source HTML written into live containers so in-place i18n text/attribute
// mutations do not cause `el.innerHTML !== html` to rebuild the DOM on every SSE snapshot.
const lastSourceHtml = new WeakMap();
function setHtmlIfChanged(el, html) {
  if (!el) return false;
  if (html === '') {
    lastSourceHtml.delete(el);
    if (el.innerHTML === '') return false;
    el.innerHTML = '';
    return true;
  }
  if (el.innerHTML !== '' && lastSourceHtml.get(el) === html) return false;
  lastSourceHtml.set(el, html);
  el.innerHTML = html;
  return true;
}

const svg = body => '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true">' + body + '</svg>';
const ICONS = {
  play: svg('<path d="M5.4 3.2v9.6L13 8Z" fill="currentColor"/>'),
  pause: svg('<path d="M5.6 3.6v8.8M10.4 3.6v8.8" stroke-width="2.4"/>'),
  replay: svg('<path d="M3.2 8a4.8 4.8 0 1 0 1.5-3.5"/><path d="M3.2 2.9v2.9h2.9"/>'),
  check: svg('<path d="m3.4 8.5 3 3 6.2-6.8"/>'),
};

const GLYPH_MAP = {
  dispatch: 'card',
  help: '?',
  claim: 'flag',
  finding: 'search',
  fix: 'code',
  verified: 'check',
  handoff: 'swap',
  sync: 'bolt',
};

const root = document.getElementById('swarm-root');
const canvas = document.getElementById('flock-canvas');
// Connection state lives on <body data-sse>; the dock's live dot turns amber while reconnecting.
const setSse = state => { document.body.dataset.sse = state; };
const flockBadges = document.getElementById('flock-badges');
const replayLive = document.getElementById('replay-live');
const verifyBtn = document.getElementById('run-verify');
const goalPill = document.getElementById('goal-pill');
const goalHeadlineEl = document.getElementById('goal-headline');
const goalHorizonEl = document.getElementById('goal-horizon');
const goalRolesEl = document.getElementById('goal-roles');
const goalPopover = document.getElementById('goal-popover');
const goalPopMeta = document.getElementById('goal-pop-meta');
const goalEditor = document.getElementById('goal-editor');
const goalCriteria = document.getElementById('goal-criteria');
const goalStatus = document.getElementById('goal-status');
const goalSaveBtn = document.getElementById('goal-save');
const stallStrip = document.createElement('section');
stallStrip.className = 'hud-panel stage-stalls';
stallStrip.setAttribute('aria-label', 'Stalled birds');
stallStrip.hidden = true;
document.body.append(stallStrip);
const helpBoardEl = document.createElement('section');
helpBoardEl.className = 'sb-help-board';
helpBoardEl.setAttribute('aria-label', 'Help Board and AI Control');
helpBoardEl.hidden = true;
root?.before?.(helpBoardEl);
const maintainerPanelEl = document.createElement('section');
maintainerPanelEl.className = 'sb-maintainer-panel';
maintainerPanelEl.setAttribute('aria-label', 'Swarm Maintainer (@warden)');
maintainerPanelEl.hidden = true;
root?.after?.(maintainerPanelEl);
const stopGoalBtn = document.createElement('button');
stopGoalBtn.type = 'button';
stopGoalBtn.className = 'chip-btn plain stop-goal';
stopGoalBtn.textContent = 'Stop goal';
stopGoalBtn.hidden = true;
goalSaveBtn?.before(stopGoalBtn);

const stepPrevBtn = document.getElementById('step-prev');
const stepPlayBtn = document.getElementById('step-play');
const stepNextBtn = document.getElementById('step-next');
const beatTrack = document.getElementById('beat-track');
const timePill = document.getElementById('time-pill');

const peekCard = document.getElementById('peek-card');
const peekAvatar = document.getElementById('peek-avatar');
const peekSubs = document.getElementById('peek-subs');

const inspectorDrawer = document.getElementById('inspector-drawer');
const ptyDrawer = document.getElementById('native-session-drawer');
const drawerTitle = document.getElementById('drawer-title');
const drawerSummary = document.getElementById('drawer-summary');
const ptyOut = document.getElementById('pty-output');

let activeTarget = null;
let selectedAgentId = null;
let view = null;
let latestSnap = null;      // the snapshot scoped to the active swarm: everything below reads this
let latestRawSnap = null;   // the full multi-swarm snapshot, for tabs and switching
let lastSeenGen = -1;
let lastSeenCursor = -1;
let lastSeenLiveSeq = -1;

function isStaleGenCursor(frame) {
  const hasGen = Number.isInteger(frame?.gen);
  const frameGen = hasGen ? frame.gen : (lastSeenGen >= 0 ? null : 0);
  if (frameGen !== null && lastSeenGen >= 0) {
    if (frameGen < lastSeenGen) return true;
    if (frameGen > lastSeenGen) return false;
  }
  if (Number.isInteger(frame?.cursor) && lastSeenCursor >= 0 && frame.cursor < lastSeenCursor) {
    return true;
  }
  return false;
}
let replayTimer = null;
let replayMode = false;
let replayIdx = 0;
let lastReplayTouchAt = 0;
let isDraggingTrack = false;

// ---- Speed telemetry: rolling window of the last 12 fast beats, surfaced only as a tooltip. ----
const BEAT_WINDOW = 12;
const fastBeats = [];          // [{ seq, ingestMs, deliveryMs }]
let lastFastBeatInfo = null;   // { seq, ingestMs, deliveryMs }
let lastCommStats = null;      // snap.commStats from the bridge, when present
const finiteMs = v => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null);
const median = xs => {
  const v = xs.filter(x => x !== null).sort((a, b) => a - b);
  return v.length ? v[Math.floor((v.length - 1) / 2)] : null;
};
const fmtMs = v => (v === null ? '–' : v < 10 ? v.toFixed(1) : String(Math.round(v)));
function renderSpeedTooltip() {
  const btn = document.getElementById('open-inspector');
  if (!btn) return;
  const parts = [];
  const stallCount = Number(btn.dataset?.stalls || 0);
  if (stallCount > 0) parts.push(`⚠️ ${stallCount} stalled item${stallCount === 1 ? '' : 's'} — click to inspect`);
  if (fastBeats.length) {
    parts.push(`⚡ beat ${fmtMs(median(fastBeats.map(b => b.deliveryMs)))}ms p50 · ingest ${fmtMs(median(fastBeats.map(b => b.ingestMs)))}ms (last ${fastBeats.length})`);
  }
  const cs = lastCommStats;
  if (cs && typeof cs === 'object') {
    const bits = [];
    if (finiteMs(cs.avgIngestMs) !== null) bits.push(`avg ingest ${fmtMs(finiteMs(cs.avgIngestMs))}ms`);
    if (Number.isFinite(cs.fastBeats)) bits.push(`${cs.fastBeats} fast`);
    if (Number.isFinite(cs.waitersWoken)) bits.push(`${cs.waitersWoken} woken`);
    if (typeof cs.rosterSource === 'string' && cs.rosterSource) bits.push(`roster ${cs.rosterSource}`);
    if (bits.length) parts.push(bits.join(' · '));
  }
  btn.title = parts.length ? `Inspector\n${parts.join('\n')}` : 'Inspector';
}

const HARNESS_LEGEND_MAP = [
  ['Antigravity', 'cobalt'],
  ['Codex', 'jade'],
  ['Claude Code', 'copper'],
];

function initBrandBirdIcons() {
  if (!flockBadges) return;
  document.querySelector('.dock')?.after(flockBadges);
  flockBadges.setAttribute('role', 'group');
  flockBadges.setAttribute('aria-label', 'Filter by harness');
  const dark = window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ? 'dark' : 'light';
  for (const [prov, variant] of HARNESS_LEGEND_MAP) {
    const original = flockBadges.querySelector('[data-prov="' + prov + '"]');
    if (!original) continue;
    const badge = document.createElement('button');
    badge.type = 'button';
    badge.className = 'hb';
    badge.dataset.prov = prov;
    badge.dataset.variant = variant;
    badge.setAttribute('aria-label', prov);
    badge.setAttribute('aria-pressed', 'false');
    const icon = document.createElement('span');
    icon.className = 'bird-ico';
    icon.innerHTML = renderStarlingSvg({ variant, size: 22, expression: 'idle', decorative: true, theme: dark });
    const label = document.createElement('span');
    label.className = 'hb-label';
    label.textContent = prov === 'Claude Code' ? 'Claude' : prov;
    badge.append(icon, label);
    original.replaceWith(badge);
  }
  const key = document.createElement('div');
  key.className = 'stage-state-key';
  key.innerHTML = `<ul aria-label="Bird states">
    <li><span>— —</span>Working</li><li><span class="asks-you">○</span>Asks you</li>
    <li><span>···</span>Reviewing</li><li><span>↺</span>Needs rework</li>
    <li><span>⌁</span>Listening</li><li><span>✓</span>Done</li><li><span>×</span>Grounded</li>
    <li><span>✦</span>First action</li>
    <li><span>●○</span>Weekly capacity</li>
  </ul>`;
  flockBadges.append(key);
}
initBrandBirdIcons();

function updateLegendTooltips(snap) {
  if (!flockBadges) return;
  const list = snap?.stage?.agents || snap?.model?.agents || [];
  for (const [prov, variant] of HARNESS_LEGEND_MAP) {
    const badge = flockBadges.querySelector('[data-prov="' + prov + '"]');
    if (!badge) continue;
    const matching = list.filter(a => a.variant === variant || a.provider === prov);
    const working = matching.filter(a => a.state === 'active' || a.state === 'launching').length;
    const subs = matching.reduce((s, a) => s + (Array.isArray(a.children) ? a.children.filter(c => c.state !== 'disconnected').length : 0), 0);
    const models = [...new Set(matching.map(a => a.modelBadge || a.model).filter(Boolean))];
    const summaryParts = [
      `${matching.length} ${matching.length === 1 ? 'collaborator' : 'collaborators'}${working ? ` (${working} working)` : ''}`,
      subs ? `${subs} native ${subs === 1 ? 'subagent' : 'subagents'}` : '',
      models.length ? `Model: ${models.join(', ')}` : '',
    ].filter(Boolean);
    badge.title = `${prov} — ${summaryParts.join(' · ')}\nClick to filter board & flock to ${prov}`;
  }
}

// The bridge makes a new token each time it starts, so a page left open across a restart holds an old
// one. The bridge refuses such a request before acting on it; the page then reads the current token
// from a fresh copy of itself (same origin only) and sends the request once more.
async function refreshToken() {
  try {
    const res = await fetch(location.pathname || '/', { cache: 'no-store' });
    const fresh = /<meta name="starling-token" content="([0-9a-f]+)">/.exec(await res.text())?.[1];
    if (!fresh || fresh === TOKEN) return false;
    TOKEN = fresh;
    return true;
  } catch { return false; }
}

async function postJson(path, payload) {
  const send = () => fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-starling-token': TOKEN },
    body: JSON.stringify(payload || {}),
  });
  let res = await send();
  let data = await res.json().catch(() => ({}));
  if (!res.ok && /X-Starling-Token/.test(data.error || '') && await refreshToken()) {
    res = await send();
    data = await res.json().catch(() => ({}));
  }
  return { res, data };
}

async function apiPost(path, payload) {
  const { res, data } = await postJson(path, payload);
  if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
  return data;
}

// The adapter owns card progress. A card without a finite progress is "unknown" and is left
// out of the average; the client never maps lanes to guessed percentages.
function cardProgressValue(c) {
  return Number.isFinite(Number(c?.progress)) ? Math.max(0, Math.min(100, Math.round(Number(c.progress)))) : null;
}

function summarizeCards(cards = []) {
  // Retired (cancelled) cards leave the totals, matching the adapter's summarizeBoardProgress.
  const live = cards.filter(c => c?.lane !== 'cancelled');
  const total = live.length;
  let todo = 0, doing = 0, review = 0, done = 0, blocked = 0, sum = 0, known = 0;
  for (const c of live) {
    const l = c.lane || 'todo';
    if (l === 'done') done++;
    else if (l === 'review') review++;
    else if (l === 'doing') doing++;
    else todo++;
    if (c.badge === '?' || c.badge === '!') blocked++;
    const p = cardProgressValue(c);
    if (p !== null) { sum += p; known++; }
  }
  return { total, todo, doing, review, done, blocked, pct: known ? Math.round(sum / known) : 0 };
}

/**
 * Point-in-time frame. Board state comes ONLY from the adapter (`beat.boardAt`/`beat.summary`).
 * A beat without its own frame shows the nearest earlier adapter frame, or the live board if
 * there is none. The client never re-derives lanes, badges or progress from beat kinds.
 */
const withoutAmsEvidence = card => {
  if (!card || typeof card !== 'object') return card;
  // Approval is AMS evidence too: verifiedBy names the same judge, and ✓ is its badge.
  const { judgedBy, verifiedBy, candidates, objections, counterfactuals, ideaBasinRisk, provenance, freshness, ...rest } = card;
  return rest.badge === '✓' ? { ...rest, badge: null } : rest;
};
function buildPointInTimeFrame(snap, clampedIdx) {
  const stg = snap.stage || snap.model;
  const tl = stg.timeline || [];
  const ev = tl[clampedIdx];
  const baseAgents = stg.agents || snap.model?.agents || [];

  let frameBeat = null;
  for (let i = clampedIdx; i >= 0; i--) {
    if (Array.isArray(tl[i]?.boardAt)) { frameBeat = tl[i]; break; }
  }
  // With no adapter frame yet, the open board can supply lanes without its later AMS evidence.
  // An ended board's closure belongs to the present, so it cannot supply a historical frame.
  const boardAt = frameBeat?.boardAt?.map(card => card?.freshness ? { ...card, freshness: { ...card.freshness, live: false } } : card)
    ?? (stg.lifecycle?.state === 'ended' ? [] : (stg.board || []).map(withoutAmsEvidence));
  const summary = (frameBeat && frameBeat.summary) || summarizeCards(boardAt);
  // AMS health as of this frame: the latest beat at or before it that carried one. Today's health
  // is never painted onto the past (same rule as native children); no beat with AMS shows none.
  let ams = null;
  for (let i = clampedIdx; i >= 0; i--) {
    const a = tl[i]?.ams;
    if (a && typeof a === 'object' && !Array.isArray(a)) { ams = a; break; }
  }
  const agentsAtMap = new Map(
    Array.isArray(ev?.agentsAt) ? ev.agentsAt.map(x => [x.id, x]) : [],
  );

  const agents = baseAgents.map(a => {
    const baseWithoutTodayKids = { ...a, children: null };
    const fromBeat = agentsAtMap.get(a.id);
    if (fromBeat) {
      return {
        ...baseWithoutTodayKids,
        children: Array.isArray(fromBeat.children) ? fromBeat.children : null,
        state: fromBeat.state || 'listening',
        glyph: fromBeat.glyph || null,
        activeCardId: fromBeat.activeCardId || null,
        progress: Number.isFinite(fromBeat.progress) ? fromBeat.progress : null,
      };
    }
    const ownedActive = boardAt.find(c => (c.lane === 'doing' || c.badge === '?') && c.ownerId === a.id);
    const reviewingActive = boardAt.find(c => c.lane === 'review' && c.reviewerId === a.id);
    const isSpeaker = a.id === ev?.fromId;
    if (isSpeaker && ev?.beatKind === 'help') {
      return { ...baseWithoutTodayKids, state: 'blocked', glyph: '?', activeCardId: ownedActive?.id || null, progress: cardProgressValue(ownedActive) };
    }
    if (reviewingActive) {
      return { ...baseWithoutTodayKids, state: 'active', glyph: 'search', activeCardId: reviewingActive.id, progress: cardProgressValue(reviewingActive) };
    }
    if (ownedActive) {
      const blocked = ownedActive.badge === '?';
      return {
        ...baseWithoutTodayKids,
        state: blocked ? 'blocked' : 'active',
        glyph: blocked ? '?' : isSpeaker ? GLYPH_MAP[ev?.beatKind] || 'bolt' : 'code',
        activeCardId: ownedActive.id,
        progress: cardProgressValue(ownedActive),
      };
    }
    if (isSpeaker) {
      return { ...baseWithoutTodayKids, state: 'active', glyph: GLYPH_MAP[ev?.beatKind] || 'bolt', activeCardId: null, progress: null };
    }
    return { ...baseWithoutTodayKids, state: 'listening', glyph: null, activeCardId: null, progress: null };
  });

  return { ev, boardAt, summary, agents, ams };
}

let replaySnap = null;
let displayedFrameAgents = null;
// Board of the frame on screen while replaying; null when live. Card focus reads from it.
let displayedFrameBoard = null;
let displayedFrameAms = null;
/** The inspector's agents stay live, but its AMS health follows the frame on screen in replay. */
const inspectorModel = model => (replayMode && displayedFrameBoard && model ? { ...model, ams: displayedFrameAms } : model);

function activeReplaySource() {
  return replayMode && replaySnap ? replaySnap : latestSnap;
}

function syncPlayButtons() {
  const src = activeReplaySource();
  const atEnd = replayMode && src?.stage?.timeline?.length && replayIdx >= src.stage.timeline.length - 1;
  const mode = replayTimer ? 'pause' : atEnd ? 'replay' : 'play';
  const label = mode === 'pause' ? 'Pause' : mode === 'replay' ? 'Replay from the start' : replayMode ? 'Play' : 'Replay';
  if (stepPlayBtn && stepPlayBtn.dataset.mode !== mode) {
    stepPlayBtn.dataset.mode = mode;
    stepPlayBtn.innerHTML = ICONS[mode];
  }
  if (stepPlayBtn) {
    stepPlayBtn.title = label + ' (Space)';
    stepPlayBtn.setAttribute('aria-label', label);
  }
  replayLive.hidden = !replayMode;
}

let activeStartedAt = null;

function formatHorizon(isoTs) {
  if (!isoTs) return '';
  const ms = Date.now() - Date.parse(isoTs);
  if (!Number.isFinite(ms) || ms < 0) return '';
  const totalMin = Math.max(1, Math.floor(ms / 60000));
  if (totalMin < 60) return `${totalMin}m`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h < 24) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  const d = Math.floor(h / 24);
  const rh = h % 24;
  return rh > 0 ? `${d}d ${rh}h` : `${d}d`;
}

function renderGoalClock(snap, rawGoal) {
  const elapsed = formatHorizon(activeStartedAt);
  const worked = goalWorkedLabel(snap.goal);
  const horizon = worked || elapsed;
  const details = worked || (elapsed ? `${elapsed} elapsed` : '');
  const setAgo = worked && elapsed ? ` · set ${elapsed} ago` : '';
  const integration = snap.stage?.integrator;
  let roles = '';
  if (integration?.handle) {
    roles = integration.handle === integration.leadHandle ? `Lead and integrator @${integration.handle}`
      : `Lead @${integration.leadHandle} · Integrator @${integration.handle}`;
  }
  if (goalPill) goalPill.title = [rawGoal || 'Click to set swarm goal', roles, details, integration?.warning].filter(Boolean).join(' · ') + setAgo;
  if (goalHorizonEl) goalHorizonEl.textContent = horizon;
  if (goalRolesEl) goalRolesEl.textContent = roles;
  if (goalPopMeta) goalPopMeta.textContent = ['Swarm Goal', roles, details, integration?.warning].filter(Boolean).join(' · ');
}

function renderGoalBanner(snap) {
  const g = snap.goal || {};
  const rawGoal = g.full || snap.model?.room?.goal || '';
  const headline = g.headline || (rawGoal.split(/\r?\n/)[0] || '').slice(0, 74) || 'Set swarm goal…';
  // With multiple swarms the elapsed time belongs to the active swarm's goal only: never carry
  // another swarm's start over. A legacy snapshot may omit startedAt between frames, so keep it there.
  activeStartedAt = g.startedAt || (snap.activeSwarmId ? null : activeStartedAt);
  renderGoalClock(snap, rawGoal);
  if (goalHeadlineEl) goalHeadlineEl.textContent = headline;
  stopGoalBtn.hidden = !snap.activeSwarmId || !rawGoal || snap.stage?.lifecycle?.state === 'ended';
  if (goalEditor && document.activeElement !== goalEditor) {
    goalEditor.value = rawGoal;
  }
  if (goalCriteria) {
    const criteria = Array.isArray(g.finishedMeans) ? g.finishedMeans : (snap.model?.room?.finishedMeans || []);
    goalCriteria.replaceChildren(
      ...criteria.slice(0, 6).map(item => {
        const li = document.createElement('li');
        li.textContent = String(item);
        return li;
      }),
    );
  }
}

setInterval(() => {
  if (!latestSnap) return;
  renderGoalClock(latestSnap, latestSnap.goal?.full || latestSnap.model?.room?.goal || '');
}, 30000);

function renderTopHud(snap) {
  if (snap.uiVersion && snap.uiVersion !== PAGE_UI_VERSION) {
    window.location.reload();
    return;
  }
  renderGoalBanner(snap);
  renderStageStalls(snap);
  renderHelpBoard(snap);
  renderMaintainerPanel(snap);
  updateLegendTooltips(snap);
  if (snap.verification) {
    verifyBtn.dataset.ok = String(Boolean(snap.verification.ok));
    if (snap.verification.summary) verifyBtn.title = snap.verification.summary;
  }
}

function renderStageStalls(snap) {
  const liveActive = !replayMode && snap?.stage?.lifecycle?.state !== 'ended';
  const reported = liveActive ? snap?.stage?.stalls : null;
  const stalls = Array.isArray(reported) ? reported.filter(stall => typeof stall?.agentId === 'string') : [];
  const controlAlerts = liveActive ? (snap?.stage?.control?.alerts || []).length : 0;
  const badgeTotal = stalls.length + controlAlerts;
  // R10: a swarm that waits for its lead says so where a stall would be said (the founder looked there), in a
  // calm line that is not a button: there is no blocker to inspect. The sentence is the bridge's.
  const waiting = liveActive && !stalls.length && snap?.stage?.quiet?.state === 'lead' ? snap.stage.quiet : null;
  stallStrip.hidden = stalls.length === 0 && !waiting;
  stallStrip.dataset.kind = waiting ? 'waiting' : 'stalls';
  stallStrip.setAttribute('aria-label', waiting ? 'Waiting for the lead' : 'Stalled birds');
  const inspectorBtn = document.getElementById('open-inspector');
  if (inspectorBtn) {
    const ds = inspectorBtn.dataset || (inspectorBtn.dataset = {});
    if (badgeTotal > 0) ds.stalls = String(badgeTotal);
    else delete ds.stalls;
    renderSpeedTooltip();
  }
  const html = waiting ? `<p data-waiting-lead="${escHtml(waiting.lead?.handle || '')}">${escHtml([waiting.text, waiting.line].filter(Boolean).join(' · '))}</p>` : stalls.map(stall => {
    const label = typeof stall.text === 'string' && stall.text
      ? stall.text : `${stall.name || stall.agentId} · Stalled`;
    const parentAttr = stall.parentId ? ` data-stall-parent="${escHtml(stall.parentId)}"` : '';
    const kindAttr = stall.kind ? ` data-stall-kind="${escHtml(stall.kind)}"` : '';
    const threadAttr = stall.thread || stall.card?.thread ? ` data-stall-thread="${escHtml(stall.thread || stall.card?.thread)}"` : '';
    return `<button type="button" data-stalled-bird="${escHtml(stall.agentId)}"${parentAttr}${kindAttr}${threadAttr} title="${escHtml(label)} · Click to inspect">${escHtml(label)}</button>`;
  }).join('');
  const focused = document.activeElement?.dataset?.stalledBird;
  if (setHtmlIfChanged(stallStrip, html) && focused) {
    [...stallStrip.querySelectorAll('button')].find(button => button.dataset.stalledBird === focused)?.focus();
  }
}

function fmtLatency(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)}s`;
  return `${Math.round(ms / 60000)}m`;
}

function cleanHelpText(raw) {
  return String(raw || '')
    .replace(/\[starling-work:[^\]]+\]\s*/gi, '')
    .replace(/\[phase:\s*[^\]]+\]\s*/gi, '')
    .replace(/^OPEN HELP REQUEST:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function renderHelpBoard(snap) {
  if (replayMode || !snap || snap?.stage?.lifecycle?.state === 'ended') {
    helpBoardEl.hidden = true;
    setHtmlIfChanged(helpBoardEl, '');
    return;
  }
  const reqs = Array.isArray(snap?.stage?.work?.requests) ? snap.stage.work.requests : [];
  const hm = snap?.stage?.work?.helpMetrics || null;
  const controlAlerts = Array.isArray(snap?.stage?.control?.alerts) ? snap.stage.control.alerts : [];
  const leadHandle = String(snap?.lead?.agentId || '').split('/').pop() || 'lead';
  const leadEscalations = reqs.filter(r => r && r.type === 'human' && r.state !== 'done');
  const activeHelps = reqs.filter(r => r && (r.type === 'help' || r.takeover || r.stall || r.autoWork) && r.state !== 'done');
  const recentResolved = reqs
    .filter(r => r && r.state === 'done' && r.assignedTo && (r.type === 'help' || r.takeover || r.stall || r.autoWork))
    .slice(-3)
    .reverse();

  const resolvedCount = hm?.resolvedHelp ?? recentResolved.length;
  const hasAny = controlAlerts.length > 0 || leadEscalations.length > 0 || activeHelps.length > 0 || resolvedCount > 0 || recentResolved.length > 0;
  if (!hasAny) {
    helpBoardEl.hidden = true;
    setHtmlIfChanged(helpBoardEl, '');
    return;
  }
  helpBoardEl.hidden = false;
  const statBits = ['Agent-to-agent'];
  if (hm) {
    if (hm.resolvedHelp > 0) statBits.push(`${hm.resolvedHelp} resolved`);
    if (hm.medianClaimMs !== null) statBits.push(`${fmtLatency(hm.medianClaimMs)} median claim`);
    if (hm.whistleblows > 0) statBits.push(`${hm.whistleblows} whistleblow${hm.whistleblows === 1 ? '' : 's'}`);
  }
  const buildItemLabel = r => r.takeover ? 'Takeover'
    : r.stall ? 'Stall check'
    : r.autoWork?.kind === 'review' ? 'Auto-judge'
    : r.autoWork?.kind === 'resume' ? 'Auto-resume'
    : 'Peer help';
  const controlHtml = controlAlerts.map(a =>
    `<div class="sb-hb-item sb-hb-alert"><strong>🚨 AI Control (${escHtml(a.kind)})</strong><span>${escHtml(a.summary || '')}</span></div>`
  ).join('');
  const leadHtml = leadEscalations.map(r => {
    const tag = r.reason === 'impossible' ? '🚫 Impossible → Lead'
      : r.reason === 'integrity' ? '🚨 Whistleblow → Lead'
      : 'Lead escalation';
    const who = r.requestedBy ? `@${escHtml(r.requestedBy)}` : 'worker';
    const th = r.thread ? ` · #${escHtml(r.thread)}` : '';
    return `<div class="sb-hb-item" data-work-id="${escHtml(r.id)}">`
      + `<div class="sb-hb-row"><span class="sb-hb-badge" data-reason="${escHtml(r.reason || 'decision')}">${tag}</span>`
      + `<span class="sb-hb-meta">${who} → @${escHtml(leadHandle)}${th}</span>`
      + `</div>`
      + `<p class="sb-hb-text">${escHtml(cleanHelpText(r.body || r.title))}</p></div>`;
  }).join('');
  const helpHtml = activeHelps.map(r => {
    const label = buildItemLabel(r);
    const who = r.requestedBy ? `@${escHtml(r.requestedBy)}` : 'peer';
    const claim = r.assignedTo ? `@${escHtml(r.assignedTo)}` : 'waiting for peer';
    return `<div class="sb-hb-item" data-work-id="${escHtml(r.id)}">`
      + `<div class="sb-hb-row"><span class="sb-hb-badge" data-live="true">${label}</span>`
      + `<span class="sb-hb-meta">${who} → ${claim}</span>`
      + `</div>`
      + `<p class="sb-hb-text">${escHtml(cleanHelpText(r.title || r.body))}</p></div>`;
  }).join('');
  const resolvedSlots = Math.max(0, 3 - (leadEscalations.length + activeHelps.length));
  const resolvedHtml = recentResolved.slice(0, resolvedSlots).map(r => {
    const label = buildItemLabel(r);
    const who = r.requestedBy ? `@${escHtml(r.requestedBy)}` : 'peer';
    const helper = r.assignedTo ? `@${escHtml(r.assignedTo)}` : 'peer';
    const claimMs = Date.parse(r.claimedAt || '') - Date.parse(r.createdAt || '');
    const speed = Number.isFinite(claimMs) && claimMs >= 0 ? ` · ${fmtLatency(claimMs)}` : '';
    return `<div class="sb-hb-item sb-hb-resolved" data-work-id="${escHtml(r.id)}">`
      + `<div class="sb-hb-row"><span class="sb-hb-badge" data-done="true">✓ ${label}</span>`
      + `<span class="sb-hb-meta">${who} → ${helper}${escHtml(speed)}</span></div>`
      + `<p class="sb-hb-text">${escHtml(cleanHelpText(r.title || r.body))}</p></div>`;
  }).join('');
  const html = `<header class="sb-hb-head"><strong>Agent Help Board</strong><span>${escHtml(statBits.join(' · '))}</span></header>`
    + controlHtml + leadHtml + helpHtml + resolvedHtml;
  setHtmlIfChanged(helpBoardEl, html);
}

function renderMaintainerPanel(snap) {
  const m = snap?.maintainer || latestRawSnap?.maintainer || null;
  if (replayMode || !m) {
    maintainerPanelEl.hidden = true;
    setHtmlIfChanged(maintainerPanelEl, '');
    return;
  }
  const activeJobs = Object.entries(m.activeJobs || {});
  const runningEntry = activeJobs.find(([, j]) => j?.status === 'running') || null;
  const failedEntry = activeJobs.find(([, j]) => j?.status === 'failed') || null;
  const isRunning = Boolean(runningEntry);
  const branches = Array.isArray(m.branches) ? m.branches.slice(0, 4) : [];
  const hotspots = Array.isArray(m.hotspots) ? m.hotspots.slice(0, 4) : [];
  const totalPrs = branches.length;
  maintainerPanelEl.hidden = false;
  maintainerPanelEl.dataset.running = String(isRunning);

  const badgeText = isRunning
    ? `⚡ Building PR from ${runningEntry[0]}…`
    : totalPrs > 0
      ? `${totalPrs} PR${totalPrs === 1 ? '' : 's'} offered`
      : 'Autonomous';

  const statsLine = [
    `${m.swarmsAudited || 0} swarm${m.swarmsAudited === 1 ? '' : 's'} learned`,
    `${m.openPrsCount || 0} open PR${m.openPrsCount === 1 ? '' : 's'}`,
    `${m.queuedPrsCount || 0} queued PR${m.queuedPrsCount === 1 ? '' : 's'}`,
    ...(m.medianReplyMsBaseline != null ? [`${fmtLatency(m.medianReplyMsBaseline)} reply baseline`] : []),
  ].join(' · ');

  const hotspotsHtml = hotspots.length
    ? `<div class="sb-mt-hotspots">Learned hotspots: ${hotspots.map(h => `<code>${escHtml(h.file)}</code> (${h.count}x)`).join(' · ')}</div>`
    : '';

  const jobErrorHtml = failedEntry
    ? `<div class="sb-mt-err">${escHtml(failedEntry[1]?.error || 'Autonomous PR build skipped (verification gate)')}</div>`
    : '';

  const branchesHtml = branches.length
    ? `<div class="sb-mt-branches">${branches.map(b => {
        const stateBadge = b.prState === 'open' ? 'OPEN PR' : 'QUEUED PR';
        const checks = Number.isInteger(b.checksPassed) && b.checksPassed > 0 ? ` · ✓ ${b.checksPassed} checks` : '';
        const prUrl = safeHttpUrl(b.prUrl);
        const titleEl = prUrl
          ? `<a class="sb-mt-link" href="${escHtml(prUrl)}" target="_blank" rel="noopener noreferrer">${escHtml(b.subject || b.branch)}</a>`
          : `<span class="sb-mt-subj">${escHtml(b.subject || b.branch)}</span>`;
        return `<div class="sb-mt-branch">`
          + `<span class="sb-mt-kind" data-kind="fix">${stateBadge}</span>`
          + `<code class="sb-mt-ref">${escHtml(b.branch)}</code>`
          + `<span class="sb-mt-sha">${escHtml((b.sha || '') + checks)}</span>`
          + titleEl
          + `</div>`;
      }).join('')}</div>`
    : `<div class="sb-mt-note">${m.upstreamConfigured
        ? 'Runs automatically before goal completion · opens verified code PRs directly on the Starling repo.'
        : 'Runs automatically before goal completion · verified code PRs queue locally until the Starling git remote is set.'}</div>`;

  const html = `<header class="sb-mt-head">`
    + `<div><strong>Swarm Maintainer · @warden</strong><span class="sb-mt-sub">${escHtml(statsLine)}</span></div>`
    + `<span class="sb-mt-pill" data-running="${String(isRunning)}">${escHtml(badgeText)}</span>`
    + `</header>`
    + jobErrorHtml
    + hotspotsHtml
    + branchesHtml;
  setHtmlIfChanged(maintainerPanelEl, html);
}

function renderTimelineScrubber(snap, activeIdx) {
  const stg = snap.stage || snap.model;
  const tl = stg.timeline || [];
  // R6: an ended board shows its four-part summary; a scrubbed (historical) frame does not.
  endSummaryView.update(stg, { replaying: replayMode && tl.length > 0, swarmId: snap.activeSwarmId || snap.defaultSwarmId || '' });
  const items = tl.slice(window.innerWidth < 620 ? -12 : -34);
  const offset = Math.max(0, tl.length - items.length);

  const liveSum = stg.summary || summarizeCards(stg.board || []);
  let shownPct = liveSum.pct;
  let shownDone = liveSum.done;
  let shownTotal = liveSum.total;

  if (replayMode && tl.length) {
    const frame = buildPointInTimeFrame(snap, activeIdx);
    shownPct = frame.summary.pct;
    shownDone = frame.summary.done;
    shownTotal = frame.summary.total;
  }

  const agentNameById = new Map((stg.agents || snap.model?.agents || []).map(a => [a.id, a.name || a.provider || a.id]));
  const firsts = new Map();
  for (const agent of stg.agents || []) {
    if (!Array.isArray(agent.firsts)) continue;
    for (const event of agent.firsts) {
      if (typeof event?.kind !== 'string' || !Number.isFinite(Number(event.id))) continue;
      firsts.set(Number(event.id), event.kind.replace(/^tool:/, 'tool · '));
    }
  }
  beatTrack.innerHTML = items
    .map((ev, i) => {
      const idx = offset + i;
      const frameSum = ev.summary || buildPointInTimeFrame(snap, idx).summary;
      const pct = frameSum.pct ?? 0;
      const h = Math.round(5 + (Math.max(0, Math.min(100, Number(pct) || 0)) / 100) * 21);
      const tone = ATTENTION_BEATS.has(ev.beatKind) ? 'amber' : 'ink';
      const isCurrent = replayMode ? idx === activeIdx : idx === tl.length - 1;
      const isPast = !replayMode || idx <= activeIdx;
      const padStep = String(idx + 1).padStart(2, '0');
      const fromName = ev.fromId ? (agentNameById.get(ev.fromId) || ev.fromName || ev.fromId.split('/').pop()) : '';
      const toNames = Array.isArray(ev.toIds) && ev.toIds.length
        ? ev.toIds.slice(0, 2).map(id => agentNameById.get(id) || String(id).split('/').pop()).join(', ')
        : '';
      const whoStr = fromName && toNames ? `${fromName} → ${toNames}` : fromName;
      const doneFrac = Number.isFinite(Number(frameSum.total)) && frameSum.total > 0 ? ` (${frameSum.done || 0}/${frameSum.total} ✓)` : '';
      const previous = Number(tl[idx - 1]?.seq ?? -1);
      const firstLabels = [...firsts].filter(([id]) => id > previous && id <= Number(ev.seq)).map(([, kind]) => `First ${kind}`);
      const title = [
        `Beat ${padStep}/${tl.length} · ${pct}%${doneFrac}`,
        whoStr,
        ev.label || ev.beatKind || '',
        ...firstLabels,
      ].filter(Boolean).join(' · ')
        .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return (
        '<button type="button" class="beat-bar" data-idx="' +
        idx +
        '" data-past="' +
        String(isPast) +
        '" aria-current="' +
        String(isCurrent) +
        '" data-first="' +
        String(firstLabels.length > 0) +
        '" data-tone="' +
        tone +
        '" title="' +
        title +
        '" aria-label="' +
        title +
        '"><span style="height:' +
        h +
        'px"></span></button>'
      );
    })
    .join('');

  if (timePill) {
    // Where the swarm stands, followed by overall progress and verified cards.
    const num = v => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : 0);
    const replaying = replayMode && tl.length > 0;
    const ended = !replaying && stg.lifecycle?.state === 'ended';
    // The board's head says "Finished" for an ended swarm whose delivery was accepted (endSummary.finished): so does this bar, without the count.
    const finished = ended && stg.endSummary?.finished === true;
    const complete = !replaying && !ended && stg.lifecycle?.complete === true;
    const awaitingIntegration = !replaying && !ended && stg.lifecycle?.awaitingIntegration === true;
    const integrationHandle = /^[a-z0-9][a-z0-9_-]{0,31}$/.test(stg.integrator?.handle || '') ? stg.integrator.handle : '';
    const pendingCheck = integrationHandle ? `Ask @${integrationHandle} for the combined check` : 'Combined check due';
    const completionHint = stg.lifecycle?.hint || (awaitingIntegration ? pendingCheck : 'All work done · ./starling end');
    const stepFrac = String(activeIdx + 1).padStart(2, '0') + '/' + String(tl.length).padStart(2, '0');
    const parseUtcBeatMs = raw => {
      if (typeof raw === 'number' && Number.isFinite(raw)) return raw > 1e12 ? raw : raw * 1000;
      if (typeof raw !== 'string') return NaN;
      const s = raw.trim();
      if (!s) return NaN;
      const norm = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(s) ? s.replace(' ', 'T') + 'Z' : s;
      return Date.parse(norm);
    };
    const agentsList = stg.agents || snap.model?.agents || [];
    const activeCount = agentsList.filter(a => a && (a.state === 'active' || a.state === 'launching')).length;
    const util = stg.work?.utilization;
    const idleWorkers = util && Number.isInteger(util.available) && util.available > 0 ? util.available : 0;
    const totalWorkers = util && Number.isInteger(util.active) && Number.isInteger(util.available) && Number.isInteger(util.blocked)
      ? util.active + util.available + util.blocked : 0;
    const utilSummary = totalWorkers > 0
      ? ` · workers ${util.active}/${totalWorkers} busy (${Math.round((100 * util.active) / totalWorkers)}%)${util.available > 0 ? `, ${util.available} idle` : ''}${util.blocked > 0 ? `, ${util.blocked} blocked` : ''}`
      : '';
    let lastMs = parseUtcBeatMs(stg.lastBeatAt);
    for (let i = 0; i < tl.length; i++) {
      const tMs = parseUtcBeatMs(tl[i]?.ts ?? tl[i]?.timestamp);
      if (Number.isFinite(tMs) && (!Number.isFinite(lastMs) || tMs > lastMs)) lastMs = tMs;
    }
    const beatAgeMs = Number.isFinite(lastMs) ? Math.max(0, Date.now() - lastMs) : null;
    const shortAge = ms => (ms === null ? '' : ms < 60000 ? 'now' : ms < 3600000 ? Math.floor(ms / 60000) + 'm' : Math.floor(ms / 3600000) + 'h');
    const ageLabel = shortAge(beatAgeMs);
    const unfinished = Math.max(0, num(shownTotal) - num(shownDone));
    // R10: a swarm nobody works on, with nothing in flight, is idle, "Finished?" or waiting for the rider
    // (bridge/swarm-quiet.mjs reads it). It is not stalled. The age counts on from the server's `since`.
    const quiet = !replaying && !ended && !complete && !awaitingIntegration && activeCount === 0
      && ['idle', 'finished', 'waiting', 'lead'].includes(stg.quiet?.state) ? stg.quiet : null;
    const quietMs = quiet && Number.isFinite(Date.parse(quiet.since)) ? Math.max(0, Date.now() - Date.parse(quiet.since)) : null;
    const quietAge = quietMs === null ? '' : quietMs < 3600000 ? Math.floor(quietMs / 60000) + 'm'
      : Math.floor(quietMs / 3600000) + 'h' + (Math.floor(quietMs / 60000) % 60 ? ' ' + (Math.floor(quietMs / 60000) % 60) + 'm' : '');
    const quietLeft = quiet?.line ? String(quiet.line) : '';
    // What the pill adds after the words: what is left, from "Finished?" on. "Waiting for lead" stays short:
    // who has reported and how much is unread is said in the banner above the board (renderStageStalls).
    const quietNote = quiet && quiet.state === 'finished' ? quietLeft : '';
    const quietWord = !quiet ? '' : quiet.state === 'waiting' ? 'Waiting for you · ' + quietAge
      : quiet.state === 'lead' ? 'Waiting for lead · ' + quietAge
      : quiet.state === 'finished' ? 'Finished? idle ' + quietAge : 'Idle ' + quietAge;
    const quietHint = !quiet ? '' : quiet.state === 'waiting'
      ? `Nobody is working and nothing is in flight. ${quiet.asked === 1 ? 'A decision waits' : (quiet.asked || 'Some') + ' decisions wait'} for you on the board. The swarm does not end by itself while it waits.`
      : quiet.state === 'lead'
        ? `Nobody is working and no bird has work in flight: the swarm waits for its lead.${quietLeft ? ` ${quietLeft}.` : ''} ${quiet.lead?.nudgedWhere === 'conversation' ? 'Starling has told the lead once, in its conversation.' : quiet.lead?.nudgedAt ? 'Starling has left the lead one notice in its hcom inbox.' : quiet.lead?.nudgeFailedAt ? 'Starling could not send the lead its notice.' : 'Starling tells the lead once, after 10 minutes.'} ${Number.isFinite(quiet.endsInMs) ? `If the lead does not act, the swarm ends by itself in ${Math.max(1, Math.ceil(quiet.endsInMs / 60000))} min.` : 'The swarm does not end by itself while the lead\'s turn is not known to be over.'}`
      : quiet.state === 'finished'
        ? `Nobody has worked or posted for ${quietAge} and nothing is in flight.${quietLeft ? ` Left: ${quietLeft}.` : ' Nothing is left open.'} ${Number.isFinite(quiet.endsInMs) && quiet.endsInMs > 0 ? `The swarm ends by itself in ${Math.max(1, Math.ceil(quiet.endsInMs / 60000))} min` : 'The swarm ends by itself shortly'}; a new dispatch keeps it open. To end it now: ./starling end --swarm ${snap.activeSwarmId || snap.defaultSwarmId || '<slug>'}`
        : `Nobody is working and nothing is in flight.${quietLeft ? ` Left: ${quietLeft}.` : ''}`;
    const isStalled = !quiet && !replaying && !ended && !complete && unfinished > 0 && activeCount === 0 && beatAgeMs !== null && beatAgeMs >= 180000;
    const returnLabel = stg.lifecycle?.state === 'ended' ? 'Ended board' : LIVE_WORD;
    const where = replaying
      ? (replayTimer ? 'Replay ' + stepFrac : `Paused ${stepFrac} · ${returnLabel} ↩`)
      : finished ? 'Finished'
      : ended ? 'Ended'
      : complete ? 'All work done · ./starling end'
      : awaitingIntegration ? pendingCheck
      : quiet
        ? '<span class="live-dot is-idle"></span>' + escHtml(quietWord) + (quietNote ? '<span class="tp-left"> · ' + escHtml(quietNote) + '</span>' : '')
      : isStalled
        ? '⚠️ Stalled · ' + ageLabel
        : activeCount > 0
          ? '<span class="live-dot"></span>' + LIVE_WORD + ' · ' + activeCount + ' active' + (idleWorkers > 0 && unfinished > 0 ? ' · ' + idleWorkers + ' idle' : '')
          : '<span class="live-dot is-idle"></span>' + (unfinished === 0 && num(shownTotal) > 0 ? 'Done' : 'Idle') + (idleWorkers > 0 && unfinished > 0 ? ' · ' + idleWorkers + ' free' : '') + (ageLabel && ageLabel !== 'now' ? ' · ' + ageLabel : '');
    timePill.dataset.live = String(!replaying);
    timePill.dataset.stalled = String(isStalled);
    timePill.dataset.quiet = quiet ? quiet.state : '';
    const finalResult = num(shownTotal) > 0
      ? `${num(shownDone)} of ${num(shownTotal)} verified (${num(shownPct)}%) · ${num(liveSum.unverified)} closed unverified · ${num(liveSum.notStarted)} closed unstarted`
      : 'No board cards';
    timePill.title = replaying
      ? `Replaying beat ${activeIdx + 1} of ${tl.length} (${num(shownPct)}%, ${num(shownDone)}/${num(shownTotal)} verified) · Return to ${returnLabel}`
      : ended ? `${finished ? 'Finished' : 'Ended'} · ${finalResult}`
      : complete || awaitingIntegration ? completionHint
      : quiet ? quietHint
      : isStalled
        ? `Stalled — 0 agents actively running, last swarm beat ${ageLabel} ago, ${unfinished} unfinished ${unfinished === 1 ? 'task' : 'tasks'}${utilSummary} — Click to inspect blockers`
        : `${LIVE_WORD === 'Live' ? 'Live stream' : 'Recorded replay'} — ${activeCount} active ${activeCount === 1 ? 'agent' : 'agents'}${utilSummary}${ageLabel ? ` · last beat ${ageLabel === 'now' ? 'just now' : ageLabel + ' ago'}` : ''} · ${num(shownPct)}% overall · ${num(shownDone)}/${num(shownTotal)} verified done · ${liveSum.review || 0} in review · ${liveSum.doing || 0} doing · ${liveSum.todo || 0} queued`;
    timePill.setAttribute('aria-label', replaying
      ? `Step ${activeIdx + 1} of ${tl.length}: ${num(shownPct)}%, ${num(shownDone)} of ${num(shownTotal)} done. Return to ${returnLabel}`
      : ended ? `${finished ? 'Finished' : 'Ended'} · ${finalResult}`
      : complete ? completionHint
      : quiet ? `${quietWord}${quietNote ? `. ${quiet.state === 'finished' ? 'Left: ' : ''}${quietNote}` : ''}. ${num(shownPct)}%, ${num(shownDone)} of ${num(shownTotal)} done`
      : isStalled
        ? `Stalled ${ageLabel}: 0 active agents, ${num(shownPct)}%, ${num(shownDone)} of ${num(shownTotal)} done. Inspect blockers`
        : `${LIVE_WORD}: ${activeCount} active, ${num(shownPct)}%, ${num(shownDone)} of ${num(shownTotal)} done`);
    const stats = finished || (ended && num(shownTotal) === 0) ? ''
      : '<span class="tp-pct">' + num(shownPct) + '<i>%</i></span>' +
        '<span class="tp-done">' + ICONS.check + num(shownDone) + '/' + num(shownTotal) + '</span>';
    timePill.innerHTML = '<span class="tp-step">' + where + '</span>' + stats;
  }
}

function updatePeekCard() {
  const src = activeReplaySource();
  if (!selectedAgentId || !src) {
    peekCard.hidden = true;
    return;
  }
  const list = (replayMode && displayedFrameAgents) || src.stage?.agents || src.model?.agents || [];
  const a = list.find(x => x.id === selectedAgentId);
  if (!a) {
    peekCard.hidden = true;
    return;
  }
  const dark = window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ? 'dark' : 'light';
  peekAvatar.innerHTML = renderStarlingSvg({
    variant: a.variant,
    size: 34,
    expression: a.state === 'blocked' ? 'asking' : a.state === 'error' ? 'error' : 'idle',
    decorative: true,
    theme: dark,
  });
  const modelNote = a.modelBadge || a.model ? ` · ${a.modelBadge || a.model}` : '';
  peekAvatar.title = `${a.isLead ? '👑 Lead · ' : ''}${a.name || a.provider || a.id} (${a.state || 'idle'}${modelNote})${a.task ? `\nTask: ${a.task}` : ''}`;
  const kids = Array.isArray(a.children) ? a.children.filter(c => c.state !== 'disconnected') : [];
  peekSubs.innerHTML = kids.length
    ? kids
        .map(c => {
          const tip = escHtml(c.name || 'Native subagent');
          return (
            '<span title="' + tip + ' (' + escHtml(c.state || 'active') + ')">' +
            renderStarlingSvg({
              variant: a.variant,
              size: 24,
              chick: true,
              decorative: true,
              theme: dark,
            }) +
            '</span>'
          );
        })
        .join('')
    : '';
  peekCard.hidden = false;
}

const inspectorBody = inspectorDrawer.querySelector?.('.inspector-body') || null;
// Opening the drawer, or sending it to a bird or a card, always lands on the top of the panel:
// the chosen agent's workspace is there, never below the fold.
const setInspectorOpen = (open, toTop = false) => {
  const wasHidden = inspectorDrawer.hidden;
  inspectorDrawer.hidden = !open;
  if (open && inspectorBody && (toTop || wasHidden)) inspectorBody.scrollTop = 0;
};
// Card currently focused in the inspector; its data is refreshed from each live snapshot.
let focusedCardId = null;
// The focused card always follows the board on screen: the frozen replay frame while replaying
// (live snapshots never overwrite it), else the live board.
const shownBoard = () => (replayMode && displayedFrameBoard) || latestSnap?.stage?.board || [];
const shownBoardCard = id => shownBoard().find(c => c?.id === id) || null;
function refreshFocusedCard() {
  if (!focusedCardId) return;
  const card = shownBoardCard(focusedCardId);
  // Scrubbed to before the card existed: say so instead of showing a stale lane.
  view?.focusCard?.(card ? { cardId: focusedCardId, card, refresh: true } : { cardId: focusedCardId, absent: true, refresh: true });
}

const stage = mountFlockStage(canvas, {
  onSelect(agentId, meta) {
    selectedAgentId = agentId;
    // A card selects its owner through focusCard, which remembers the agent and view on screen
    // before it, so clearing the card can put both back. Selecting here first would overwrite them.
    const activeBadgeCard = !meta?.childKey && meta?.openInspector && meta?.activeCardId ? shownBoardCard(meta.activeCardId) : null;
    const opensCard = !meta?.childKey && (Boolean(meta?.cardId || meta?.thread) || Boolean(activeBadgeCard));
    const wantsComposer = Boolean(meta?.openInspector && meta?.badge !== 'reviewing');
    // Un-hide the drawer BEFORE view.select / view.focusCard so focus() on the composer succeeds from a closed drawer.
    if (meta?.openInspector && agentId && !meta?.childKey) {
      setInspectorOpen(true, true);
    }
    if (agentId && !opensCard) {
      if (meta?.openInspector) {
        focusedCardId = null;
        view?.select?.(agentId, { clearFocus: true, thread: meta.openThread || '', focusComposer: wantsComposer });
      } else {
        view?.select?.(agentId);
      }
    }
    updatePeekCard();
    if (meta?.childKey && agentId) {
      view?.expandChildren?.(agentId);
      setInspectorOpen(true, true);
      return;
    }
    if (meta?.cardId || meta?.thread) {
      const card = meta.card || (meta.cardId ? shownBoardCard(meta.cardId) : null);
      focusedCardId = meta.cardId || card?.id || null;
      setInspectorOpen(true, true);
      view?.focusCard?.({ agentId, cardId: focusedCardId, thread: meta.thread || card?.thread || '', card });
      return;
    }
    if (meta?.openInspector && agentId && activeBadgeCard) {
      focusedCardId = activeBadgeCard.id;
      view?.focusCard?.({
        agentId,
        cardId: activeBadgeCard.id,
        thread: meta.openThread || activeBadgeCard.thread || '',
        card: activeBadgeCard,
        preferComposer: wantsComposer,
      });
    }
  },
  onFocus(f) {
    if (!flockBadges) return;
    for (const el of flockBadges.querySelectorAll('.hb[data-variant]')) {
      const focused = String(Boolean(f?.variant && el.dataset.variant === f.variant));
      el.dataset.focused = focused;
      el.setAttribute('aria-pressed', focused);
    }
  },
  onMurmurationSwitch: paintMurmurationSwitch,
});
const endSummaryView = mountEndSummary({ stage, canvas });

// The murmuration button is the effect's on/off switch (the stage remembers the choice in the
// browser). It shows its state and its title says what a click does; M does the same.
function paintMurmurationSwitch(on) {
  const btn = document.getElementById('trigger-murmuration');
  if (!btn) return;
  btn.setAttribute('aria-pressed', String(Boolean(on)));
  btn.title = on ? 'Murmuration on. Click to turn off (M)' : 'Murmuration off. Click to turn on (M)';
}
function toggleMurmuration() {
  if (!stage.murmuration) return;
  paintMurmurationSwitch(stage.murmuration(!stage.murmuration()));
}
paintMurmurationSwitch(stage.murmuration?.() ?? true);
stallStrip.addEventListener('click', event => {
  const btn = event.target?.closest('button[data-stalled-bird]');
  if (!btn) return;
  const bird = btn.dataset.stalledBird;
  const parentId = btn.dataset.stallParent || '';
  const kind = btn.dataset.stallKind || '';
  const thread = btn.dataset.stallThread || '';
  if (bird) stage.revealStall?.(bird);
  setInspectorOpen(true, true);
  if (kind === 'fledgling' && parentId) {
    selectedAgentId = parentId;
    view?.select?.(parentId);
    view?.expandChildren?.(parentId);
    updatePeekCard();
  } else if (bird && !bird.startsWith('handoff:') && !bird.startsWith('request:')) {
    selectedAgentId = bird;
    view?.select?.(bird, thread ? { clearFocus: true, thread } : undefined);
    updatePeekCard();
  } else if (thread) {
    view?.focusCard?.({ cardId: bird, thread, card: { id: bird, title: btn.textContent || 'Stalled item', lane: kind === 'request' ? 'todo' : 'review' } });
  }
});

flockBadges?.addEventListener?.('click', e => {
  const hb = e.target?.closest?.('.hb[data-variant]');
  if (hb?.dataset?.variant) {
    stage.focus?.({ variant: hb.dataset.variant }, { toggle: true });
  }
});

function syncStageLive(snap, isInitial = false) {
  if (!isInitial && isStaleGenCursor(snap)) return false;
  latestSnap = snap;
  const hasGen = Number.isInteger(snap?.gen);
  const snapGen = hasGen ? snap.gen : (lastSeenGen >= 0 ? lastSeenGen : 0);
  if (snapGen > lastSeenGen) {
    lastSeenGen = snapGen;
    lastSeenCursor = -1;
    lastSeenLiveSeq = -1;
  }
  if (Number.isInteger(snap?.cursor) && snap.cursor > lastSeenCursor) {
    lastSeenCursor = snap.cursor;
  }
  const tl = snap.stage?.timeline || [];
  const newestSeq = tl.length ? tl[tl.length - 1].seq : -1;
  if (isInitial) {
    lastSeenLiveSeq = newestSeq;
    replayIdx = Math.max(0, tl.length - 1);
    displayedFrameAgents = null;
    stage.update(snap.stage || snap.model, { resetEdges: true, replay: false });
    renderTimelineScrubber(snap, replayIdx);
    syncPlayButtons();
    return true;
  }
  // If timeline emptied (e.g. db_reset), exit any stale frozen replay cleanly
  if (replayMode && tl.length === 0) {
    stopReplayAndReturnLive();
    return true;
  }
  let liveEvent = null;
  if (newestSeq > lastSeenLiveSeq) {
    liveEvent = tl[tl.length - 1];
    lastSeenLiveSeq = newestSeq;
  }
  if (!replayMode) {
    replayIdx = Math.max(0, tl.length - 1);
    displayedFrameAgents = null;
    // Keep authoritative live board (`snap.stage.board`), not beat.boardAt override, when live!
    const livePulseOnly = liveEvent ? { ...liveEvent, boardAt: undefined, summary: undefined } : null;
    stage.update(snap.stage || snap.model, { timelineEvent: livePulseOnly, replay: false });
    renderTimelineScrubber(snap, replayIdx);
    updatePeekCard();
  }
  return true;
}

function stopReplayAndReturnLive() {
  if (replayTimer) {
    clearInterval(replayTimer);
    replayTimer = null;
  }
  replayMode = false;
  replaySnap = null;
  displayedFrameAgents = null;
  displayedFrameBoard = null;
  displayedFrameAms = null;
  syncPlayButtons();
  refreshFocusedCard();
  if (latestSnap) view?.update(latestSnap.model);
  if (latestSnap) {
    const tl = latestSnap.stage?.timeline || [];
    replayIdx = Math.max(0, tl.length - 1);
    stage.update(latestSnap.stage || latestSnap.model, { resetEdges: true, replay: false });
    renderStageStalls(latestSnap);
    renderHelpBoard(latestSnap);
    renderMaintainerPanel(latestSnap);
    renderTimelineScrubber(latestSnap, replayIdx);
    updatePeekCard();
  }
}

function stepReplayTo(index, resetFirst = false) {
  const src = activeReplaySource();
  if (!src) return;
  const tl = src.stage?.timeline || [];
  if (!tl.length) return;
  const clamped = Math.max(0, Math.min(tl.length - 1, index));
  replayIdx = clamped;
  const { ev, boardAt, summary, agents, ams } = buildPointInTimeFrame(src, clamped);
  displayedFrameAgents = agents;
  displayedFrameBoard = Array.isArray(boardAt) ? boardAt : [];
  displayedFrameAms = ams;
  const replayStageModel = {
    ...(src.stage || src.model),
    agents,
    board: boardAt,
    summary,
    room: ev?.room ?? null,
    lifecycle: null,
    edges: [],
    ams,
  };
  stage.update(replayStageModel, {
    timelineEvent: { ...ev, previousSeq: tl[clamped - 1]?.seq, boardAt, summary, ams },
    resetEdges: resetFirst,
    replay: true,
  });
  renderStageStalls(src);
  renderHelpBoard(src);
  renderMaintainerPanel(src);
  view?.update(inspectorModel(latestSnap?.model));
  renderTimelineScrubber(src, clamped);
  updatePeekCard();
  syncPlayButtons();
  refreshFocusedCard();
}

function togglePlayPause() {
  const src = replayMode && replaySnap ? replaySnap : latestSnap;
  const tl = src?.stage?.timeline || [];
  if (!tl.length) return;
  if (replayTimer) {
    clearInterval(replayTimer);
    replayTimer = null;
    syncPlayButtons();
    return;
  }
  if (!replayMode || replayIdx >= tl.length - 1) {
    replayMode = true;
    replaySnap = latestSnap;
    replayIdx = 0;
    stepReplayTo(0, true);
  } else {
    replayMode = true;
    replaySnap ||= latestSnap;
    stepReplayTo(replayIdx, false);
  }
  let holdingFinalFrame = false;
  replayTimer = setInterval(() => {
    const curTl = activeReplaySource()?.stage?.timeline || [];
    if (replayIdx + 1 >= curTl.length) {
      if (!holdingFinalFrame) {
        holdingFinalFrame = true;
        return;
      }
      stopReplayAndReturnLive();
      return;
    }
    stepReplayTo(replayIdx + 1, false);
  }, 980);
  syncPlayButtons();
  renderTimelineScrubber(activeReplaySource() || src, replayIdx);
}

function scrubByDelta(delta) {
  const src = replayMode && replaySnap ? replaySnap : latestSnap;
  const tl = src?.stage?.timeline || [];
  if (!tl.length) return;
  if (replayTimer) {
    clearInterval(replayTimer);
    replayTimer = null;
  }
  if (!replayMode) replaySnap = latestSnap;
  const startIdx = replayMode ? replayIdx : tl.length - 1;
  replayMode = true;
  lastReplayTouchAt = Date.now();
  const next = Math.max(0, Math.min(tl.length - 1, startIdx + delta));
  stepReplayTo(next, next === 0 && delta < 0);
}

stepPlayBtn?.addEventListener('click', togglePlayPause);
stepPrevBtn?.addEventListener('click', () => scrubByDelta(-1));
stepNextBtn?.addEventListener('click', () => scrubByDelta(1));

function scrubFromPointer(clientX) {
  const bars = [...beatTrack.querySelectorAll('button.beat-bar')];
  if (!bars.length) return;
  let best = bars[0];
  let bestDist = Infinity;
  for (const b of bars) {
    const r = b.getBoundingClientRect();
    const d = Math.abs(clientX - (r.left + r.width / 2));
    if (d < bestDist) {
      bestDist = d;
      best = b;
    }
  }
  const idx = Number(best.dataset.idx);
  if (!Number.isFinite(idx)) return;
  if (replayMode && idx === replayIdx) return;
  if (replayTimer) {
    clearInterval(replayTimer);
    replayTimer = null;
  }
  if (!replayMode) replaySnap = latestSnap;
  replayMode = true;
  lastReplayTouchAt = Date.now();
  stepReplayTo(idx, false);
}

beatTrack.addEventListener('pointerdown', e => {
  isDraggingTrack = true;
  beatTrack.setPointerCapture?.(e.pointerId);
  scrubFromPointer(e.clientX);
});
beatTrack.addEventListener('pointermove', e => {
  if (!isDraggingTrack) return;
  scrubFromPointer(e.clientX);
});
beatTrack.addEventListener('pointerup', () => {
  isDraggingTrack = false;
});
beatTrack.addEventListener('pointercancel', () => {
  isDraggingTrack = false;
});

timePill?.addEventListener('click', () => {
  if (replayMode) {
    stopReplayAndReturnLive();
    return;
  }
  if (timePill.dataset.stalled === 'true') {
    stage.focus?.({ stuck: true }, { toggle: false });
    setInspectorOpen(true, true);
  }
});
replayLive.addEventListener('click', stopReplayAndReturnLive);

function closeGoalPopover() {
  if (!goalPopover || goalPopover.hidden) return;
  goalPopover.hidden = true;
  goalPill?.setAttribute('aria-expanded', 'false');
}

goalPill?.addEventListener('click', () => {
  if (!goalPopover) return;
  const nextOpen = goalPopover.hidden;
  goalPopover.hidden = !nextOpen;
  goalPill.setAttribute('aria-expanded', String(nextOpen));
});
document.getElementById('goal-close')?.addEventListener('click', closeGoalPopover);

const stopDialog = document.createElement('dialog');
stopDialog.className = 'hud-panel stop-dialog';
stopDialog.setAttribute('aria-labelledby', 'stop-goal-title');
stopDialog.setAttribute('aria-describedby', 'stop-goal-caption');
stopDialog.innerHTML = `
  <h2 id="stop-goal-title">Stop goal?</h2>
  <p id="stop-goal-caption"></p>
  <p class="stop-goal-result" role="status" hidden></p>
  <div class="stop-goal-actions">
    <button type="button" class="chip-btn plain" data-stop-close autofocus>Cancel</button>
    <button type="button" class="chip-btn plain" data-stop-hide hidden>Hide tab</button>
    <button type="button" class="chip-btn plain stop-goal" data-stop-confirm>Stop goal</button>
  </div>`;
document.body.append(stopDialog);

const stopCaption = stopDialog.querySelector('#stop-goal-caption');
const stopResult = stopDialog.querySelector('.stop-goal-result');
const stopClose = stopDialog.querySelector('[data-stop-close]');
const stopConfirm = stopDialog.querySelector('[data-stop-confirm]');
const stopHide = stopDialog.querySelector('[data-stop-hide]');
let stopTarget = null;
let stopPending = false;

function openStopDialog(target) {
  if (stopPending || stopDialog.open) return;
  stopTarget = target;
  stopDialog.querySelector('h2').textContent = target.fromTab ? `Close ${target.label}?` : 'Stop goal?';
  stopCaption.textContent = target.fromTab
    ? 'Hide tab keeps workers running. End swarm stops its workers and reports back to the calling thread.'
    : `This ends the goal for ${target.id}, stops its worker sessions, and sends a report to the thread that started it. The lead stays available to receive the report.`;
  stopResult.hidden = true;
  stopHide.hidden = !target.fromTab;
  stopConfirm.hidden = false;
  stopConfirm.textContent = target.fromTab ? 'End swarm' : 'Stop goal';
  stopClose.textContent = 'Cancel';
  stopDialog.showModal();
}

stopGoalBtn.addEventListener('click', () => {
  const id = latestSnap?.activeSwarmId;
  if (!id || stopGoalBtn.hidden) return;
  openStopDialog({ id, goalStartedAt: latestSnap.goal?.startedAt ?? null });
});

stopClose.addEventListener('click', () => stopDialog.close());
stopDialog.addEventListener('cancel', event => {
  if (stopPending) event.preventDefault();
});

stopHide.addEventListener('click', async () => {
  if (!stopTarget?.fromTab || stopPending) return;
  const { id, label } = stopTarget;
  stopPending = true;
  stopConfirm.disabled = stopHide.disabled = stopClose.disabled = true;
  try {
    await hideSwarmTab(id, label, 'Tab hidden · workers keep running');
    stopDialog.close();
    focusVisibleTab();
  } catch (error) {
    stopResult.hidden = false;
    stopResult.textContent = error.message;
  } finally {
    stopPending = false;
    stopConfirm.disabled = stopHide.disabled = stopClose.disabled = false;
  }
});

stopConfirm.addEventListener('click', async () => {
  if (!stopTarget || stopPending) return;
  const { id, goalStartedAt, fromTab, label } = stopTarget;
  stopResult.hidden = false;
  stopConfirm.hidden = stopHide.hidden = true;
  stopClose.textContent = 'Close';
  const current = swarmList(latestRawSnap).find(sw => sw.id === id);
  const stale = fromTab ? !current || isEndedSwarm(current) || (current.goal?.startedAt ?? null) !== goalStartedAt
    : latestSnap?.activeSwarmId !== id || (latestSnap.goal?.startedAt ?? null) !== goalStartedAt || stopGoalBtn.hidden;
  if (stale) {
    stopResult.textContent = 'The goal changed. Close this dialog and review the current goal.';
    stopClose.focus();
    return;
  }

  stopPending = true;
  stopClose.disabled = true;
  stopResult.textContent = 'Stopping worker sessions…';
  try {
    const { res: response, data: result } = await postJson(`/api/swarms/${encodeURIComponent(id)}/stop`, { confirm: true, goalStartedAt });
    const stopped = response.ok && result.ok === true && !result.remaining?.length;
    const details = [stopped ? `Goal stopped for ${id}.` : result.error || `Stop failed (HTTP ${response.status}).`];
    if (result.stopped?.length) details.push(`Stopped ${result.stopped.join(', ')}.`);
    for (const remaining of result.remaining ?? []) details.push(`${remaining.handle} remains active (${remaining.reason}).`);
    if (result.report?.delivered === true) details.push('Report sent to the origin thread.');
    if (result.report?.delivered === false) details.push(`Report delivery failed${result.report.error ? ` (${result.report.error})` : ''}.`);
    stopResult.textContent = details.join(' ');
    if (fromTab && stopped) {
      try {
        const report = result.report?.delivered === false ? 'Ended and archived · report delivery failed' : 'Ended and archived';
        await hideSwarmTab(id, label, report, { endedGoalStartedAt: goalStartedAt });
        stopDialog.close();
        focusVisibleTab();
      } catch (error) {
        stopResult.textContent += ` Could not archive the tab (${error.message}).`;
      }
    }
  } catch (error) {
    stopResult.textContent = `Could not confirm the stop (${error.message}). Check the live swarm before trying again.`;
  } finally {
    stopPending = false;
    stopClose.disabled = false;
    if (stopDialog.open) stopClose.focus();
  }
});

goalSaveBtn?.addEventListener('click', async () => {
  const val = goalEditor?.value?.trim() || '';
  if (!val) return;
  goalSaveBtn.disabled = true;
  if (goalStatus) goalStatus.textContent = 'Saving…';
  const savingSwarmId = activeSwarmId;
  try {
    const res = await apiPost('/api/goal', { goal: val, ...(savingSwarmId ? { swarmId: savingSwarmId } : {}) });
    if (res?.goal) {
      if (latestRawSnap && Array.isArray(latestRawSnap.swarms) && savingSwarmId) {
        const sw = latestRawSnap.swarms.find(s => s.id === savingSwarmId);
        if (sw) sw.goal = res.goal;
        renderSwarmTabs(latestRawSnap);
      }
      if (latestSnap && (!savingSwarmId || activeSwarmId === savingSwarmId)) {
        latestSnap.goal = res.goal;
        renderGoalBanner(latestSnap);
      }
    }
    if (goalStatus) goalStatus.textContent = 'Goal saved';
    setTimeout(closeGoalPopover, 450);
  } catch (err) {
    if (goalStatus) goalStatus.textContent = err.message || 'Save failed';
  } finally {
    goalSaveBtn.disabled = false;
  }
});

document.addEventListener('pointerdown', e => {
  if (stopDialog.open) return;
  if (goalPopover && !goalPopover.hidden && !goalPopover.contains(e.target) && !goalPill?.contains(e.target)) {
    closeGoalPopover();
  }
});

window.addEventListener('keydown', e => {
  if (stopDialog.open || tabMenu.open) return;
  if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key?.toLowerCase() === 'k'
      && !e.target?.closest?.('input, textarea, select, [contenteditable]') && hasTabManagement(latestRawSnap)) {
    e.preventDefault();
    openTabMenu('all');
    return;
  }
  if (e.key === 'Escape' && goalPopover && !goalPopover.hidden) {
    closeGoalPopover();
    return;
  }
  if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
  if (e.target?.closest?.('#swarm-tabs')) return;
  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    scrubByDelta(-1);
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    scrubByDelta(1);
  } else if (e.key === ' ') {
    if (e.target?.closest?.('button, a, summary')) return;
    e.preventDefault();
    togglePlayPause();
  } else if (!e.repeat && (e.key === 'm' || e.key === 'M') && !e.metaKey && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    toggleMurmuration();
  }
});

document.getElementById('trigger-murmuration')?.addEventListener('click', toggleMurmuration);

document.getElementById('peek-close').addEventListener('click', () => {
  selectedAgentId = null;
  stage.select(null);
  peekCard.hidden = true;
});
document.getElementById('peek-inspect').addEventListener('click', () => setInspectorOpen(true, true));
document.getElementById('open-inspector').addEventListener('click', () => setInspectorOpen(inspectorDrawer.hidden));
document.getElementById('close-inspector').addEventListener('click', () => setInspectorOpen(false));

verifyBtn.addEventListener('click', async () => {
  verifyBtn.disabled = true;
  try {
    const res = await apiPost('/api/verify', {});
    verifyBtn.dataset.ok = String(Boolean(res.ok));
  } catch {
    verifyBtn.dataset.ok = 'false';
  } finally {
    verifyBtn.disabled = false;
  }
});

// Spawn controls stay tucked under "Add agent" until asked for; Escape folds them away again.
const scaleToggle = document.getElementById('toggle-scale-bar');
const scaleBar = document.getElementById('inspector-scale-bar');
function setScaleBarOpen(open) {
  if (!scaleToggle || !scaleBar) return;
  scaleBar.hidden = !open;
  scaleToggle.setAttribute('aria-expanded', String(open));
}
scaleToggle?.addEventListener('click', () => setScaleBarOpen(scaleBar?.hidden === true));
scaleBar?.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || scaleBar.hidden) return;
  event.stopPropagation();
  setScaleBarOpen(false);
  scaleToggle?.focus?.();
});

const scaleModelSelect = document.getElementById('scale-model');
fetch('/api/models')
  .then(r => (r.ok ? r.json() : null))
  .then(info => {
    if (!info?.catalog || !scaleModelSelect) return;
    const roleTag = r =>
      r === 'workhorse' ? ' · Workhorse'
      : r === 'workhorse_fast' ? ' · Flash Workhorse'
      : r === 'frontier_advisor' ? ' · Advisor (heavy quota)'
      : r === 'visual' ? ' · Visual'
      : r === 'balanced_fast' || r === 'fast' ? ' · Fast'
      : '';
    const groups = [
      ['Claude Code', 'claude', (info.catalog.claude?.models || []).filter(m => m.section === 'main' || m.section === 'alias')],
      ['Codex', 'codex', (info.catalog.codex?.models || []).filter(m => !m.isLegacy).slice(0, 6)],
      ['Antigravity', 'antigravity', info.catalog.antigravity?.models || []],
    ];
    scaleModelSelect.replaceChildren(new Option('Model: Auto (Workhorse)', 'auto'));
    for (const [label, provKey, list] of groups) {
      if (!list.length) continue;
      const og = document.createElement('optgroup');
      og.label = label;
      for (const m of list) {
        const id = String(m.id || '');
        if (id) {
          const opt = new Option(`${id}${roleTag(m.intendedRole)}`, id);
          opt.dataset.provider = provKey;
          og.appendChild(opt);
        }
      }
      scaleModelSelect.appendChild(og);
    }
  })
  .catch(() => {});

for (const btn of document.querySelectorAll('button[data-scale]')) {
  btn.addEventListener('click', async () => {
    const kind = btn.dataset.scale;
    const selectedOpt = scaleModelSelect?.selectedOptions?.[0];
    const optProv = selectedOpt?.dataset?.provider || '';
    const chosenModel = optProv && optProv !== kind ? 'auto' : (scaleModelSelect?.value || 'auto');
    btn.disabled = true;
    btn.dataset.busy = 'true';
    btn.title = '';
    try {
      await apiPost('/api/scale', {
        provider: kind,
        model: chosenModel,
        task: latestSnap?.model?.room?.goal || '',
        ...(activeSwarmId ? { swarmId: activeSwarmId } : {}),
      });
    } catch (err) {
      btn.title = err?.message || 'Scale failed';
      ptyDrawer.hidden = false;
      drawerTitle.textContent = 'Scale error (' + kind + ')';
      drawerSummary.textContent = err?.message || 'Failed to launch collaborator';
    } finally {
      btn.disabled = false;
      delete btn.dataset.busy;
    }
  });
}

let sessionReqSeq = 0;

async function openSessionInspector(target) {
  const reqId = ++sessionReqSeq;
  const data = await apiPost('/api/session', { target });
  if (reqId !== sessionReqSeq) return;
  activeTarget = target;
  inspectorDrawer.hidden = false;
  ptyDrawer.hidden = false;
  drawerTitle.textContent = 'Native session: ' + target.id;
  drawerSummary.textContent = data.summary;
  ptyOut.textContent = data.screen || '(no PTY screen output)';
}

for (const btn of document.querySelectorAll('button[data-pty]')) {
  btn.addEventListener('click', async () => {
    const pinnedTarget = activeTarget;
    if (!pinnedTarget) return;
    const action = btn.dataset.pty;
    if (action === 'refresh') {
      await openSessionInspector(pinnedTarget);
      return;
    }
    if ((action === 'stop' || action === 'kill') && !confirm('Confirm ' + action + '?')) return;
    const res = await apiPost('/api/pty-action', { target: pinnedTarget, action });
    if (activeTarget === pinnedTarget) {
      drawerSummary.textContent = res.summary || 'Done.';
      if (res.screen !== undefined) ptyOut.textContent = res.screen;
    }
  });
}

// ---- Multi-swarm tabs. The board gets open rooms and searchable summaries for the archive. ----
const SWARM_KEY = 'starling:swarm';
const SWARM_PULSE_MS = 2200;
const swarmTabsEl = document.getElementById('swarm-tabs');
let activeSwarmId = null;
// Only an explicit URL may preview a hidden tab. A stored selection must respect a later hide.
const linkedSwarm = new URLSearchParams(location.search).get('swarm');
let previewId = null;
function boardUrl(path, preview = previewId) {
  return path + '?view=board' + (preview ? '&preview=' + encodeURIComponent(preview) : '');
}
const backgroundPulseSwarms = new Map(); // swarmId -> expiry timer
const escHtml = v => String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
function safeHttpUrl(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return '';
  if (trimmed.startsWith('/')) {
    return trimmed.startsWith('//') || trimmed.startsWith('/\\') ? '' : trimmed;
  }
  if (!/^https?:\/\//i.test(trimmed)) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : '';
  } catch {
    return '';
  }
}
const swarmList = snap => (Array.isArray(snap?.swarms) ? snap.swarms : []).filter(sw => sw && typeof sw.id === 'string' && sw.id);
const isEndedSwarm = sw => Boolean(sw.ended || sw.stage?.lifecycle?.state === 'ended');
const hasTabManagement = snap => Number.isSafeInteger(snap?.swarmTabs?.revision);
const hiddenTabs = snap => new Set(snap?.swarmTabs?.hidden ?? []);
function openTabs(snap) {
  const hidden = hiddenTabs(snap);
  const order = new Map((snap?.swarmTabs?.order ?? []).map((id, index) => [id, index]));
  // A home swarm nobody has worked in comes after the others, unless the rider put the tabs in an order.
  return swarmList(snap).filter(sw => !hidden.has(sw.id))
    .sort((a, b) => ((order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity)) || (isUntouchedHome(snap, a) - isUntouchedHome(snap, b)));
}
function visibleTabs(snap) {
  const list = openTabs(snap);
  if (previewId && hiddenTabs(snap).has(previewId)) {
    const preview = swarmList(snap).find(sw => sw.id === previewId && !sw.compact);
    if (preview) list.unshift(preview);
  }
  if (!hasTabManagement(snap)) return list;
  const width = swarmTabsEl?.parentElement?.clientWidth;
  const toolsWidth = swarmList(snap).some(sw => tabOverview(sw).attention) ? 205 : 160;
  const count = width ? Math.max(1, Math.floor((Math.min(width, 1120) - toolsWidth) / 174)) : list.length;
  if (list.length <= count) return list;
  const selected = list.find(sw => sw.id === activeSwarmId);
  const priority = list.filter(sw => sw !== selected);
  const fitting = new Set([...(selected ? [selected] : []),
    ...priority.filter(sw => !isEndedSwarm(sw)), ...priority.filter(isEndedSwarm)].slice(0, count));
  return list.filter(sw => fitting.has(sw));
}

function readRequestedSwarm() {
  if (linkedSwarm) return linkedSwarm;
  try { return sessionStorage.getItem(SWARM_KEY) || null; } catch { return null; }
}
/**
 * A home swarm nobody has worked in (the bridge marks it: bridge/home-tab.mjs). On a new install its tab holds
 * only the room file that ships with Starling, so it is not the tab that opens and not the first tab.
 */
function isUntouchedHome(snap, sw) { return Boolean(sw?.homeUntouched) && sw.id === snap?.defaultSwarmId; }
/** The selected swarm if it is present, else the bridge default (or, when nobody has worked in it, the first
 * other swarm that runs), else the first one. */
function resolveSwarmId(snap, wanted) {
  if (previewId && wanted === previewId && swarmList(snap).some(sw => sw.id === previewId && !sw.compact)) return previewId;
  const list = openTabs(snap);
  if (!list.length) return null;
  if (wanted && list.some(sw => sw.id === wanted)) return wanted;
  const home = list.find(sw => sw.id === snap.defaultSwarmId);
  if (!home) return list[0].id;
  if (!isUntouchedHome(snap, home)) return home.id;
  const others = list.filter(sw => sw !== home);
  return (others.find(sw => !isEndedSwarm(sw)) || others[0] || home).id;
}
/** One swarm's view of a multi-swarm snapshot. Older single-swarm snapshots pass through unchanged.
 * A swarm with no model/stage shows as empty: another swarm's data is never borrowed. */
// The journal generation travels with the inspector's model. After a journal reset message ids start
// over, so the inspector must be able to tell #11 of this record from #11 of the one before it.
const journalGeneration = snap => (Number.isInteger(snap?.gen) ? { generation: snap.gen } : {});
// Token use is reported on stage.agents (#tokens-contract); the Inspector's model takes it from there by id.
function withStageTokens(model, stage) {
  const byId = new Map((stage?.agents || []).filter(a => a && a.tokens).map(a => [a.id, a.tokens]));
  if (!model || !Array.isArray(model.agents) || !byId.size) return model;
  return { ...model, agents: model.agents.map(a => (a && !a.tokens && byId.has(a.id) ? { ...a, tokens: byId.get(a.id) } : a)) };
}

function scopedSnap(snap) {
  const scoped = scopedSnapRaw(snap);
  const model = withStageTokens(scoped?.model, scoped?.stage);
  return model === scoped?.model ? scoped : { ...scoped, model };
}

function scopedSnapRaw(snap) {
  const list = swarmList(snap);
  if (!list.length) {
    // Single-swarm snapshot: unchanged, except the inspector model learns AMS health reported beside it
    // and the journal generation it was read from.
    const ams = snap?.model?.ams ?? snap?.ams ?? snap?.stage?.ams ?? null;
    const extra = { ...(ams && snap.model && snap.model.ams === undefined ? { ams } : {}), ...journalGeneration(snap) };
    return snap?.model && Object.keys(extra).length ? { ...snap, model: { ...snap.model, ...extra } } : snap;
  }
  const sw = list.find(x => x.id === resolveSwarmId(snap, activeSwarmId));
  if (!sw) return { ...snap, activeSwarmId: null, goal: { headline: 'All swarm tabs are hidden' }, lead: null, ams: null,
    model: { agents: [] }, stage: { agents: [], board: [], timeline: [] }, subagentCount: 0 };
  // AMS health belongs to this swarm only: never the top-level snapshot's or another tab's.
  const ams = sw.model?.ams ?? sw.ams ?? sw.stage?.ams ?? null;
  const stg = sw.stage || { agents: [], board: [], timeline: [] };
  return {
    ...snap, activeSwarmId: sw.id, goal: sw.goal, lead: sw.lead, ams,
    model: { ...(sw.model || { agents: [] }), ams, ...journalGeneration(snap) },
    stage: stg.ams == null ? { ...stg, ams } : stg,
    subagentCount: sw.subagentCount,
  };
}
function swarmTabMeta(sw) {
  const sum = sw.stage?.summary;
  const ended = sw.ended || sw.stage?.lifecycle?.state === 'ended';
  if (ended && sw.stage?.endSummary?.finished === true) return 'Finished';
  if (ended) return Number(sum?.total) > 0 ? `Ended · ${Number(sum.done) || 0}/${Number(sum.total)}` : 'Ended';
  if (Number(sum?.total) > 0) return `${Number(sum.done) || 0}/${Number(sum.total)}`;
  const n = sw.agentCount ?? (sw.model?.agents || sw.stage?.agents || []).length;
  return `${n} agent${n === 1 ? '' : 's'}`;
}
let tabPointerDown = false;
let tabsRenderPending = false;
function releaseTabPointer() {
  if (!tabPointerDown) return;
  tabPointerDown = false;
  // After the click event of this release has been delivered to the button that was pressed.
  setTimeout(() => { if (tabsRenderPending && !tabPointerDown) { tabsRenderPending = false; renderSwarmTabs(); } }, 0);
}
swarmTabsEl?.addEventListener?.('pointerdown', () => { tabPointerDown = true; });
for (const type of ['pointerup', 'pointercancel', 'blur']) window.addEventListener?.(type, releaseTabPointer);
function renderSwarmTabs(snap = latestRawSnap) {
  if (!swarmTabsEl) return;
  const list = visibleTabs(snap);
  const manage = hasTabManagement(snap);
  const archived = hiddenTabs(snap).size;
  const overflow = openTabs(snap).length - list.filter(sw => sw.id !== previewId).length;
  const alerts = swarmList(snap).filter(sw => tabOverview(sw).attention).length;
  swarmTabsEl.hidden = !list.length && !archived;
  const focused = document.activeElement?.closest?.('#swarm-tabs') && document.activeElement.dataset;
  const tabs = list.map(sw => {
    const active = sw.id === activeSwarmId;
    const ended = isEndedSwarm(sw);
    const label = sw.label || sw.id;
    const dot = ['swarm-tab-dot', !ended && Number(sw.activeCount) > 0 && 'is-working',
      tabOverview(sw).attention && 'is-attention', !ended && !active && backgroundPulseSwarms.has(sw.id) && 'is-pulse'].filter(Boolean).join(' ');
    const title = sw.goal?.headline || label;
    const tab = `<button type="button" role="tab" class="swarm-tab${active ? ' is-active' : ''}" aria-selected="${active}" tabindex="${active ? 0 : -1}" data-swarm-id="${escHtml(sw.id)}" title="${escHtml(title)}">`
      + `<span class="${dot}" aria-hidden="true"></span><span class="swarm-tab-label">${escHtml(label)}</span>`
      + `<span class="swarm-tab-meta">${sw.id === previewId ? 'Archived' : escHtml(swarmTabMeta(sw))}</span></button>`;
    if (!manage) return tab;
    if (sw.id === previewId) return `<div class="swarm-tab-slot" data-preview role="presentation">${tab}</div>`;
    return `<div class="swarm-tab-slot" role="presentation">${tab}`
      + `<button type="button" class="swarm-tab-close" data-close-swarm="${escHtml(sw.id)}" aria-label="Close ${escHtml(label)} tab" title="Close tab">×</button></div>`;
  }).join('');
  const markup = swarmTabsEl.hidden ? '' : !manage ? tabs : `<div role="tablist" aria-label="Open swarms" class="swarm-tab-list">${tabs}</div>`
    + '<div class="swarm-tab-tools">'
    + (alerts ? `<button type="button" data-tab-menu="attention" class="swarm-tab-tool" aria-haspopup="dialog" title="Needs attention" aria-label="Needs attention (${alerts})"><i aria-hidden="true"></i>${alerts}</button>` : '')
    + `<button type="button" data-tab-menu="all" class="swarm-tab-tool" aria-label="Find and reorder swarms" title="Find swarms (⌘/Ctrl K)" aria-keyshortcuts="Meta+k Control+k" aria-haspopup="dialog">${overflow ? `More (${overflow})` : 'Find'}</button>`
    + `<button type="button" data-tab-menu="archived" class="swarm-tab-tool" aria-haspopup="dialog">Archived (${archived})</button></div>`;
  // Replacing the bar while a button in it is held down removes that button, and the browser then drops the
  // click (press and release must land on the same element). The new markup waits for the release.
  if (tabPointerDown) { tabsRenderPending = true; return; }
  if (setHtmlIfChanged(swarmTabsEl, markup) && focused) {
    const key = ['swarmId', 'closeSwarm', 'tabMenu'].find(attr => focused[attr]);
    if (key) [...swarmTabsEl.querySelectorAll('button')].find(b => b.dataset[key] === focused[key])?.focus?.();
  }
  if (tabMenu.open === true) renderTabMenu();
}

const stateLabels = {
  waiting: 'Waiting for you', lead: 'Waiting for lead', stalled: 'Stalled', integration: 'Combined check due',
  attention: 'Needs attention', working: 'Working', quiet: 'Quiet', idle: 'Idle', finished: 'Finished', ended: 'Ended',
};
function tabOverview(sw) {
  if (sw.overview) return sw.overview;
  // Demo recordings and bridges from before the directory serve full entries only.
  if (isEndedSwarm(sw)) return { state: sw.stage?.endSummary?.finished ? 'finished' : 'ended' };
  if (sw.hasAttention) return { state: 'attention', attention: true };
  return { state: sw.activeCount > 0 ? 'working' : 'idle' };
}
const tabMenu = document.createElement('dialog');
tabMenu.className = 'hud-panel stop-dialog swarm-tab-menu';
tabMenu.setAttribute('aria-labelledby', 'swarm-tab-menu-title');
tabMenu.innerHTML = `<header><h2 id="swarm-tab-menu-title">Find swarms</h2>
  <button type="button" class="icon-btn" aria-label="Close swarm menu" data-close-tab-menu>×</button></header>
  <label class="swarm-menu-search">${svg('<circle cx="6.7" cy="6.7" r="4.7"/><path d="M10.2 10.2 14 14"/>')}
    <input type="search" aria-label="Search swarms" placeholder="Search by name, goal, lead or file" autofocus>
  </label>
  <div class="swarm-menu-filters" role="group" aria-label="Filter swarms"></div>
  <ul></ul><p class="swarm-menu-status" role="status" hidden></p>
  <footer><kbd>↑</kbd><kbd>↓</kbd><span>Navigate</span><kbd>↵</kbd><span>Open</span><kbd>Esc</kbd><span>Close</span></footer>`;
document.body.append(tabMenu);
const tabSearch = tabMenu.querySelector('input');
const tabFilters = tabMenu.querySelector('.swarm-menu-filters');
const tabMenuList = tabMenu.querySelector('ul');
const tabMenuStatus = tabMenu.querySelector('.swarm-menu-status');
let tabMenuMode = 'all';
let menuRequest = 0;

function renderTabMenu() {
  const words = tabSearch.value.trim().toLowerCase().split(/\s+/);
  const all = new Map(swarmList(latestRawSnap).map(sw => [sw.id, sw]));
  const hidden = hiddenTabs(latestRawSnap);
  const open = openTabs(latestRawSnap);
  const visible = new Set(visibleTabs(latestRawSnap).map(sw => sw.id));
  const recent = sw => Date.parse(sw.stage?.lifecycle?.endedAt || sw.stage?.lastBeatAt || sw.goal?.startedAt) || 0;
  const archived = [...hidden].map(id => all.get(id) || { id }).sort((a, b) => recent(b) - recent(a));
  const labels = { all: 'All', attention: 'Needs attention', open: 'Open', archived: 'Archived' };
  const rows = [...open, ...archived].map((sw, index) => {
    const label = sw.label || sw.id;
    const lead = String(sw.lead?.handle || sw.lead?.agentId || '').split('/').pop().replace(/^@/, '');
    const end = sw.stage?.endSummary;
    const file = end?.deliverable?.path;
    const heading = sw.goal?.headline;
    const details = [label, sw.id, heading, sw.goal?.full, lead && '@' + lead, sw.lead?.displayName, sw.lead?.provider,
      file, end?.parts?.conclusion].filter(Boolean).join(' ').toLowerCase();
    return { sw, index, label, lead, heading, file, archived: hidden.has(sw.id), ...tabOverview(sw), details };
  }).filter(row => words.every(word => row.details.includes(word)));
  const groups = { all: rows, attention: rows.filter(row => row.attention),
    open: rows.filter(row => !row.archived), archived: rows.filter(row => row.archived) };
  const previous = document.activeElement?.dataset;
  const filterBar = Object.entries(labels).map(([mode, label]) =>
    `<button type="button" data-filter="${mode}" aria-pressed="${mode === tabMenuMode}"><span>${label}</span><b>${groups[mode].length}</b></button>`).join('');
  if (setHtmlIfChanged(tabFilters, filterBar) && previous?.filter) {
    tabFilters.querySelector(`[data-filter="${previous.filter}"]`)?.focus();
  }
  const empty = { open: 'No open swarms', attention: 'No swarms need attention', archived: 'No archived tabs', all: 'No matching swarms' };
  const markup = groups[tabMenuMode].map(({ sw, index, label, lead, heading, file, archived, attention, state }) => {
    const id = escHtml(sw.id);
    const available = all.has(sw.id);
    const current = sw.id === activeSwarmId;
    const verb = archived ? 'preview' : 'select';
    const status = available ? stateLabels[state] : 'Unavailable';
    const sum = sw.stage?.summary;
    const progress = Number(sum?.total) > 0
      ? `<span class="swarm-menu-progress"><span>${Number(sum.done) || 0}/${Number(sum.total)}</span><span>verified</span></span>` : '';
    const sub = [label !== sw.id && sw.id, lead && '@' + lead, file || (heading !== label && heading)].filter(Boolean).join(' · ');
    const overflow = !archived && !visible.has(sw.id) ? '<small>In overflow</small>' : '';
    const actions = archived
      ? `<button type="button" class="swarm-restore" data-tab-action="show" data-tab-target="${id}" aria-label="Restore ${escHtml(label)} tab">Restore</button>`
      : `<button type="button" data-tab-action="earlier" data-tab-target="${id}" aria-label="Move ${escHtml(label)} earlier"${index === 0 ? ' disabled' : ''}>↑</button>`
        + `<button type="button" data-tab-action="later" data-tab-target="${id}" aria-label="Move ${escHtml(label)} later"${index === open.length - 1 ? ' disabled' : ''}>↓</button>`;
    return `<li data-state="${escHtml(state)}"${attention ? ' data-attention' : ''}>`
      + `<button type="button" data-tab-action="${verb}" data-tab-target="${id}"${current ? ' aria-current="true"' : ''}${available ? '' : ' disabled'}>`
      + `<span class="swarm-menu-name"><strong data-i18n-skip>${escHtml(label)}</strong>${current ? '<small>Current</small>' : overflow}</span>`
      + `<span class="swarm-menu-info" data-i18n-skip title="${escHtml(sub)}">${escHtml(sub)}</span>`
      + `<span class="swarm-menu-state">${escHtml(status)}</span>${progress}</button>`
      + `<div class="swarm-menu-actions">${actions}</div></li>`;
  }).join('') || `<li class="swarm-tab-empty">${words[0] ? 'No matching swarms' : empty[tabMenuMode]}</li>`;
  if (!setHtmlIfChanged(tabMenuList, markup)) return;
  if (previous?.tabTarget) {
    const buttons = [...tabMenuList.querySelectorAll('button')];
    (buttons.find(el => el.dataset.tabTarget === previous.tabTarget && el.dataset.tabAction === previous.tabAction && !el.disabled)
      || buttons.find(el => el.dataset.tabTarget === previous.tabTarget && !el.disabled) || tabSearch).focus();
  }
}

function filterTabMenu(mode) {
  menuRequest++;
  tabMenuMode = mode;
  tabMenu.querySelector('h2').textContent = mode === 'archived' ? 'Archived tabs' : 'Find swarms';
  tabMenuStatus.hidden = true;
  renderTabMenu();
  tabMenuList.scrollTop = 0;
}
function openTabMenu(mode) {
  tabSearch.value = '';
  filterTabMenu(mode);
  tabMenu.showModal();
  tabSearch.focus();
}

tabSearch.addEventListener('input', () => filterTabMenu(tabMenuMode));
tabMenu.addEventListener('keydown', ev => {
  if (ev.isComposing || ev.altKey || ev.ctrlKey || ev.metaKey) return;
  const search = ev.target === tabSearch;
  if (ev.key === 'Enter' && search) {
    ev.preventDefault();
    tabMenuList.querySelector('li > button:not(:disabled)')?.click();
  }
  if (!['ArrowUp', 'ArrowDown'].includes(ev.key) || (!search && !ev.target.closest('[data-tab-action]'))) return;
  const items = [...tabMenuList.querySelectorAll('li > button:not(:disabled)')];
  if (!items.length) return;
  ev.preventDefault();
  const i = items.indexOf(ev.target.closest('li')?.querySelector('button'));
  const next = i < 0 ? (ev.key === 'ArrowDown' ? 0 : items.length - 1) : i + (ev.key === 'ArrowDown' ? 1 : -1);
  (items[next] || tabSearch).focus();
});
tabMenu.addEventListener('click', async ev => {
  if (ev.target.closest('[data-close-tab-menu]')) return tabMenu.close();
  const filter = ev.target.closest('[data-filter]');
  if (filter) return filterTabMenu(filter.dataset.filter);
  const control = ev.target.closest('[data-tab-action]');
  if (!control || control.disabled) return;
  const { tabAction, tabTarget } = control.dataset;
  const request = ++menuRequest;
  if (tabAction === 'select' || (tabAction === 'preview' && tabTarget === previewId)) {
    tabMenu.close();
    switchSwarm(tabTarget);
    focusVisibleTab();
    return;
  }
  control.disabled = true;
  try {
    if (tabAction === 'preview') {
      // Switch in place so the Inspector keeps unsent drafts. A late response may supply
      // only the requested room, never roll other rooms back or undo a newer choice.
      const response = await fetch(boardUrl('/api/snapshot', tabTarget), { cache: 'no-store' });
      if (!response.ok) throw new Error('Could not load the archived swarm.');
      const snap = await response.json();
      if (request !== menuRequest || !tabMenu.open) return;
      const entry = swarmList(snap).find(sw => sw.id === tabTarget && !sw.compact);
      if (!entry || !swarmList(latestRawSnap).some(sw => sw.id === tabTarget)) throw new Error('Unavailable');
      tabMenu.close();
      switchSwarm(tabTarget, entry);
      focusVisibleTab();
      return;
    }
    await changeSwarmTabs(tabAction === 'show'
      ? { action: 'show', id: tabTarget } : { action: 'move', id: tabTarget, direction: tabAction });
    if (tabAction === 'show' && request === menuRequest && tabMenu.open) {
      tabMenu.close();
      switchSwarm(tabTarget);
      focusVisibleTab();
    }
  } catch (error) {
    if (request !== menuRequest || !tabMenu.open) return;
    tabMenuStatus.textContent = error.message;
    tabMenuStatus.hidden = false;
  } finally {
    control.disabled = false;
  }
});

const tabToast = document.createElement('div');
tabToast.className = 'hud-panel swarm-tab-toast';
tabToast.hidden = true;
tabToast.innerHTML = '<span role="status"></span><button type="button" class="chip-btn plain" data-tab-undo>Undo</button>'
  + '<button type="button" class="icon-btn" data-toast-dismiss aria-label="Dismiss tab notice">×</button>';
document.body.append(tabToast);
let toastTimer;
let undoSwarmId;
function showTabToast(message, id = null) {
  clearTimeout(toastTimer);
  undoSwarmId = id;
  tabToast.hidden = false;
  tabToast.querySelector('[role="status"]').textContent = message;
  tabToast.querySelector('[data-tab-undo]').hidden = !id;
  toastTimer = setTimeout(() => {
    if (!tabToast.contains(document.activeElement)) tabToast.hidden = true;
  }, 10000);
}
tabToast.addEventListener('click', async ev => {
  if (ev.target.closest('[data-toast-dismiss]')) tabToast.hidden = true;
  const control = ev.target.closest('[data-tab-undo]');
  if (!control || !undoSwarmId) return;
  const id = undoSwarmId;
  control.disabled = true;
  try {
    await changeSwarmTabs({ action: 'show', id });
    tabToast.hidden = true;
    switchSwarm(id);
    focusVisibleTab();
  } catch (error) {
    showTabToast(error.message, id);
  } finally {
    control.disabled = false;
  }
});

async function changeSwarmTabs(body) {
  const result = await apiPost('/api/swarm-tabs', body.action === 'show' ? { ...body, includeSwarm: true } : body);
  if (result.swarmTabs?.revision >= (latestRawSnap?.swarmTabs?.revision ?? 0)) {
    const swarms = swarmList(latestRawSnap).map(sw =>
      sw.compact && sw.id === result.restored?.id ? result.restored : sw);
    applySnapshot({ ...latestRawSnap, swarms, swarmTabs: result.swarmTabs });
  }
}
async function hideSwarmTab(id, label, message, extra = {}) {
  await changeSwarmTabs({ action: 'hide', id, ...extra });
  showTabToast(`${label} · ${message}`, id);
}
function focusVisibleTab() {
  const tab = [...swarmTabsEl.querySelectorAll('.swarm-tab')].find(el => el.dataset.swarmId === activeSwarmId);
  (tab || swarmTabsEl.querySelector?.('[data-tab-menu="archived"]'))?.focus();
}

/** Leave everything that belonged to the previous swarm: frozen replay, card focus, selected bird. */
function resetForSwarmChange() {
  if (replayTimer) { clearInterval(replayTimer); replayTimer = null; }
  replayMode = false;
  replaySnap = null;
  displayedFrameAgents = null;
  displayedFrameBoard = null;
  displayedFrameAms = null;
  focusedCardId = null;
  // A card, #thread filter, roster filter or search chosen in one swarm means nothing in the next.
  // resetRoom drops them and keeps the tab on screen; clearing the card first would hand the panel
  // back to the tab the card replaced. An inspector without resetRoom only clears its card.
  if (typeof view?.resetRoom === 'function') view.resetRoom();
  else view?.focusCard?.({});
  selectedAgentId = null;
  activeTarget = null;
  sessionReqSeq++;
  if (ptyDrawer) ptyDrawer.hidden = true;
  lastSeenLiveSeq = -1;
}
/** Paint the active swarm from a raw snapshot. A swarm change re-renders from scratch with no pulse. */
function applySnapshot(raw, { initial = false } = {}) {
  if (!initial && isStaleGenCursor(raw)) return false;
  if ((latestRawSnap?.swarmTabs?.revision ?? 0) > (raw.swarmTabs?.revision ?? 0)) {
    // An in-flight compact frame from before Restore can only supply a summary for that tab.
    if (swarmList(raw).some(sw => sw.compact && !hiddenTabs(latestRawSnap).has(sw.id))) return false;
    raw = { ...raw, swarmTabs: latestRawSnap.swarmTabs };
  }
  if (previewId && (!hiddenTabs(raw).has(previewId) || !swarmList(raw).some(sw => sw.id === previewId))) setPreview(null);
  latestRawSnap = raw;
  const before = activeSwarmId;
  activeSwarmId = resolveSwarmId(raw, activeSwarmId);
  const changed = before !== activeSwarmId;
  if (changed) {
    resetForSwarmChange();
    if (hiddenTabs(raw).has(before)) rememberActiveSwarm(activeSwarmId);
  }
  const scoped = scopedSnap(raw);
  renderSwarmTabs(raw);
  renderTopHud(scoped);
  syncStageLive(scoped, initial || changed);
  if (changed) stage.update(scoped.stage || scoped.model, { resetEdges: true, replay: false });
  if (changed) syncPlayButtons();
  view?.update(inspectorModel(scoped.model));
  if (changed) updatePeekCard();
  refreshFocusedCard();
  return true;
}
function rememberActiveSwarm(id) {
  try { if (id) sessionStorage.setItem(SWARM_KEY, id); else sessionStorage.removeItem(SWARM_KEY); } catch {}
  try {
    const url = new URL(location.href);
    if (id) url.searchParams.set('swarm', id); else url.searchParams.delete('swarm');
    history.replaceState(history.state, '', url);
  } catch {}
}
function switchSwarm(id, preview = null) {
  if (!latestRawSnap || id === activeSwarmId) return;
  if (preview?.id === id && hiddenTabs(latestRawSnap).has(id)) {
    latestRawSnap = { ...latestRawSnap, swarms: swarmList(latestRawSnap).map(sw => sw.id === id ? preview : sw) };
    setPreview(id);
  } else if (openTabs(latestRawSnap).some(sw => sw.id === id)) {
    setPreview(null);
  } else return;
  rememberActiveSwarm(id);
  clearTimeout(backgroundPulseSwarms.get(id));
  backgroundPulseSwarms.delete(id);
  const before = activeSwarmId;
  activeSwarmId = id;
  if (before) {
    // applySnapshot sees no change once activeSwarmId is set, so reset here first.
    resetForSwarmChange();
  }
  const scoped = scopedSnap(latestRawSnap);
  renderSwarmTabs(latestRawSnap);
  renderTopHud(scoped);
  syncStageLive(scoped, true);
  stage.update(scoped.stage || scoped.model, { resetEdges: true, replay: false });
  syncPlayButtons();
  view?.update(scoped.model);
  updatePeekCard();
}
function pulseBackgroundSwarm(id) {
  clearTimeout(backgroundPulseSwarms.get(id));
  backgroundPulseSwarms.set(id, setTimeout(() => { backgroundPulseSwarms.delete(id); renderSwarmTabs(); }, SWARM_PULSE_MS));
  renderSwarmTabs();
}
async function closeSwarmTab(id) {
  const sw = openTabs(latestRawSnap).find(item => item.id === id);
  if (!sw) return;
  const label = sw.label || sw.id;
  const goalStartedAt = sw.goal?.startedAt ?? null;
  if (!isEndedSwarm(sw)) {
    openStopDialog({ id, label, goalStartedAt, fromTab: true });
    return;
  }
  try {
    await hideSwarmTab(id, label, 'Archived', { endedGoalStartedAt: goalStartedAt });
    focusVisibleTab();
  } catch (error) {
    showTabToast(error.message);
  }
}
swarmTabsEl?.addEventListener?.('click', ev => {
  const close = ev.target?.closest?.('[data-close-swarm]')?.dataset.closeSwarm;
  if (close) return closeSwarmTab(close);
  const menu = ev.target?.closest?.('[data-tab-menu]')?.dataset.tabMenu;
  if (menu) return openTabMenu(menu);
  const tab = ev.target?.closest?.('.swarm-tab');
  if (tab?.dataset?.swarmId) switchSwarm(tab.dataset.swarmId);
});
swarmTabsEl?.addEventListener?.('keydown', ev => {
  if (ev.target && !ev.target.closest('.swarm-tab')) return;
  if (ev.key === 'Delete' && hasTabManagement(latestRawSnap) && ev.target?.dataset.swarmId) {
    ev.preventDefault();
    closeSwarmTab(ev.target.dataset.swarmId);
    return;
  }
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(ev.key)) return;
  const ids = visibleTabs(latestRawSnap).map(sw => sw.id);
  if (ids.length < 2) return;
  const at = Math.max(0, ids.indexOf(activeSwarmId));
  const next = ev.key === 'Home' ? 0 : ev.key === 'End' ? ids.length - 1 : (at + (ev.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length;
  ev.preventDefault?.();
  switchSwarm(ids[next]);
  focusVisibleTab();
});
if (swarmTabsEl?.parentElement && typeof ResizeObserver === 'function') {
  new ResizeObserver(() => renderSwarmTabs()).observe(swarmTabsEl.parentElement);
}

const first = await fetch(boardUrl('/api/snapshot', linkedSwarm)).then(r => r.json());
activeSwarmId = readRequestedSwarm();
latestRawSnap = first;
const requestedSwarm = activeSwarmId;
if (linkedSwarm && hiddenTabs(first).has(linkedSwarm) && swarmList(first).some(sw => sw.id === linkedSwarm && !sw.compact)) {
  previewId = linkedSwarm;
}
activeSwarmId = resolveSwarmId(first, activeSwarmId);
if (!previewId && hiddenTabs(first).has(requestedSwarm)) rememberActiveSwarm(activeSwarmId);
const firstScoped = scopedSnap(first);
renderSwarmTabs(first);
renderTopHud(firstScoped);
syncStageLive(firstScoped, true);

view = mountSwarm(root, firstScoped.model, {
  async onSend(target, body, meta = {}) {
    const data = await apiPost('/api/send', { target, body, meta });
    return data.receipt;
  },
  async onBroadcast(payload) {
    const body = typeof payload === 'string' ? payload : payload?.body;
    const rawMeta = typeof payload === 'object' && payload ? payload : {};
    const meta = activeSwarmId && !rawMeta.swarmId ? { ...rawMeta, swarmId: activeSwarmId } : rawMeta;
    const data = await apiPost('/api/send', { broadcast: true, body, meta });
    return data.receipt;
  },
  async onOpenSession(target) {
    await openSessionInspector(target);
  },
});

// Inline Source Proof viewer: clicking a card's provenance link in the Inspector fetches the
// exact underlying record (/api/source) and renders it inline instead of opening raw JSON in a tab.
root?.addEventListener?.('click', async ev => {
  if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button) return;
  const link = ev.target?.closest?.('a.sb-card-source');
  if (!link) return;
  const href = link.getAttribute?.('href') || link.href || '';
  if (!href.startsWith('/api/source?')) return;
  ev.preventDefault?.();
  const boxHost = link.closest?.('.sb-card-focus');
  if (!boxHost) return;
  const existing = boxHost.querySelector?.('.sb-source-proof');
  if (existing && existing.dataset?.href === href) {
    existing.remove();
    return;
  }
  existing?.remove?.();
  const box = document.createElement('div');
  box.className = 'sb-source-proof';
  box.dataset.href = href;
  box.textContent = 'Loading raw source proof…';
  link.closest('p')?.after(box);
  try {
    const res = await fetch(href);
    const data = await res.json();
    if (!res.ok || !data?.ok) {
      box.textContent = `Source check failed: ${data?.error || res.status}`;
      return;
    }
    if (data.kind === 'message') {
      const head = [`Journal message #${data.id}`, data.from && `from @${String(data.from).replace(/^@/, '')}`, Array.isArray(data.to) && data.to.length && `→ ${data.to.join(', ')}`, data.thread && `#${data.thread}`, data.at].filter(Boolean).join(' · ');
      box.innerHTML = `<div class="sb-sp-head">${escHtml(head)}</div><pre class="sb-sp-body">${escHtml(data.text || '')}</pre>`;
    } else if (data.kind === 'work-row') {
      const head = [`${data.path || 'PROJECT_ROOM.md'}${data.line ? `:${data.line}` : ''}`, `row ${data.id}`, data.editedAt && `edited ${data.editedAt}`].filter(Boolean).join(' · ');
      const body = [`Task:     ${data.task || '—'}`, `Owner:    ${data.owner || '—'}`, `State:    ${data.state || '—'}`, data.artifact && `Artifact: ${data.artifact}`].filter(Boolean).join('\n');
      box.innerHTML = `<div class="sb-sp-head">${escHtml(head)}</div><pre class="sb-sp-body">${escHtml(body)}</pre>`;
    } else if (data.kind === 'work-item') {
      const head = [`swarm-work.json · ${data.id}`, `state=${data.state}`, data.requestedBy && `by @${data.requestedBy}`, data.assignedTo && `assigned @${data.assignedTo}`, data.claimedAt || data.createdAt].filter(Boolean).join(' · ');
      box.innerHTML = `<div class="sb-sp-head">${escHtml(head)}</div><pre class="sb-sp-body">${escHtml(data.body || data.title || '')}</pre>`;
    } else {
      box.innerHTML = `<pre class="sb-sp-body">${escHtml(JSON.stringify(data, null, 2))}</pre>`;
    }
  } catch (err) {
    box.textContent = `Could not load source proof: ${err?.message || err}`;
  }
});

// Malformed frames are dropped, never thrown: one bad frame must not kill the live stream handler.
const parseFrame = data => { try { return JSON.parse(data); } catch { return null; } };

const SSE_STALE_MS = 35000;
let lastSseAt = Date.now();
let watchdogInFlight = false;
let es = null;

function setPreview(id) {
  if (id === previewId) return;
  previewId = id;
  // Only the archived room on screen needs a full stream.
  bindLiveStream();
}

let streamEpoch = 0;

function bindLiveStream() {
  try { es?.close?.(); } catch {}
  const stream = new EventSource(boardUrl('/api/stream'));
  es = stream;
  const onKeepalive = () => {
    if (stream !== es) return;
    lastSseAt = Date.now();
    setSse('connected');
  };
  stream.onopen = () => {
    if (stream !== es) return;
    streamEpoch += 1;
    lastSeenGen = -1;
    lastSeenCursor = -1;
    lastSseAt = Date.now();
    setSse('connected');
  };
  stream.addEventListener('ping', onKeepalive);
  stream.addEventListener('heartbeat', onKeepalive);
  stream.addEventListener('message', onKeepalive);
  stream.addEventListener('snapshot', ev => {
    if (stream !== es) return;
    lastSseAt = Date.now();
    setSse('connected');
    const snap = parseFrame(ev.data);
    if (!snap || typeof snap !== 'object') return;
    if (applySnapshot(snap) !== false && snap.commStats) { lastCommStats = snap.commStats; renderSpeedTooltip(); }
  });
  // Fast path: the bridge emits `event: beat` the moment a message lands in hcom, before the enriched
  // snapshot. We pulse the stage on the current (authoritative) board and advance lastSeenLiveSeq, so
  // the snapshot that follows sees newestSeq <= lastSeenLiveSeq and does not fire the pulse twice.
  // The beat never changes board/agent state itself: that still comes only from the snapshot.
  stream.addEventListener('beat', ev => {
    if (stream !== es) return;
    lastSseAt = Date.now();
    setSse('connected');
    const beat = parseFrame(ev.data);
    if (!beat || typeof beat !== 'object' || !Number.isInteger(beat.seq)) return;
    const tsMs = finiteMs(beat.ts);
    const entry = {
      seq: beat.seq,
      ingestMs: finiteMs(beat.ingestMs),
      // Client-observed delivery: wall clock now minus the bridge's ingest timestamp (same host).
      deliveryMs: tsMs !== null && tsMs > 1e12 ? finiteMs(Date.now() - tsMs) : null,
    };
    if (Number.isInteger(beat.gen) && lastSeenGen >= 0 && beat.gen < lastSeenGen) return;
    // A beat from a swarm in another tab never pulses this stage: its tab dot pulses instead.
    if (typeof beat.swarmId === 'string' && beat.swarmId && swarmList(latestRawSnap).length && beat.swarmId !== activeSwarmId) {
      pulseBackgroundSwarm(beat.swarmId);
      return;
    }
    if (Number.isInteger(beat.gen) && beat.gen > lastSeenGen) {
      lastSeenGen = beat.gen;
      lastSeenCursor = -1;
      lastSeenLiveSeq = -1;
    }
    if (replayMode || !latestSnap || latestSnap.stage?.lifecycle?.state === 'ended' || beat.seq <= lastSeenLiveSeq) return;
    // Require at least one known stage endpoint (sender OR recipient); if neither is on stage yet,
    // leave lastSeenLiveSeq untouched so the upcoming snapshot pulses once the new bird appears.
    const known = (latestSnap.stage?.agents || latestSnap.model?.agents || []);
    const knownIds = new Set(known.map(a => a.id));
    const hasSender = Boolean(beat.fromId && knownIds.has(beat.fromId));
    const hasRecipient = Array.isArray(beat.toIds) && beat.toIds.some(id => knownIds.has(id));
    if (!hasSender && !hasRecipient) return;
    lastSeenLiveSeq = beat.seq;
    // A fast beat is a pure visual pulse on the authoritative board: no lane, waitingOn or
    // board frame is synthesized (that suppressed Review->Doing and flickered waitingOn).
    // Every card change, including "done", waits for the next snapshot's board.
    const liveModel = latestSnap.stage || latestSnap.model;
    stage.update(liveModel, {
      timelineEvent: { ...beat, targetLane: undefined, text: beat.text ?? beat.label, boardAt: undefined, summary: undefined },
      replay: false,
    });
    lastFastBeatInfo = entry;
    fastBeats.push(entry);
    if (fastBeats.length > BEAT_WINDOW) fastBeats.shift();
    renderSpeedTooltip();
  });
  stream.onerror = () => {
    if (stream === es) setSse('reconnecting');
  };
}

async function pollLiveWatchdog(force = false) {
  if (watchdogInFlight) return;
  const now = Date.now();
  // Auto-return to Live if a manual scrub sat idle for 90s so the board never stays accidentally frozen.
  if (replayMode && !replayTimer && lastReplayTouchAt > 0 && now - lastReplayTouchAt > 90000) {
    stopReplayAndReturnLive();
  }
  const sseOpenState = typeof EventSource !== 'undefined' && typeof EventSource.OPEN === 'number' ? EventSource.OPEN : 1;
  const sseClosedState = typeof EventSource !== 'undefined' && typeof EventSource.CLOSED === 'number' ? EventSource.CLOSED : 2;
  const sseClosed = es && es.readyState === sseClosedState;
  if (sseClosed) bindLiveStream();
  if (!force && !sseClosed && now - lastSseAt < SSE_STALE_MS) return;
  watchdogInFlight = true;
  const stream = es;
  const reqEpoch = streamEpoch;
  try {
    const res = await fetch(boardUrl('/api/snapshot'), { cache: 'no-store' });
    if (res?.ok) {
      const snap = await res.json();
      if (stream === es && reqEpoch === streamEpoch && snap && typeof snap === 'object') {
        if (es?.readyState === sseOpenState) {
          lastSseAt = Date.now();
          setSse('connected');
        }
        if (applySnapshot(snap) !== false && snap.commStats) { lastCommStats = snap.commStats; renderSpeedTooltip(); }
      }
    }
  } catch {} finally {
    watchdogInFlight = false;
  }
}

bindLiveStream();
setInterval(() => { pollLiveWatchdog(false); }, 8000);
window.addEventListener?.('focus', () => { pollLiveWatchdog(true); });
document.addEventListener?.('visibilitychange', () => {
  if (!document.hidden) pollLiveWatchdog(true);
});
