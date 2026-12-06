import { renderStarlingSvg } from './starling.mjs';
import { mountFlockStage } from './flock-stage.mjs';
import { mountSwarm } from './swarm-ui.mjs';

/**
 * Visual-first offline demo. Everything here is SIMULATED: no provider calls, no hcom events.
 * The story only ever ends in `listening` (waiting for work), never in an inferred "done".
 */
const HARNESSES = [
  { provider: 'Antigravity', variant: 'cobalt' },
  { provider: 'Claude Code', variant: 'copper' },
  { provider: 'Codex', variant: 'jade' },
];
const C = 'bdfgklmnprstvz', V = 'aeiou';
const birdName = i => i === 0 ? 'orion' : C[(i * 5) % C.length] + V[i % V.length] + C[(i * 3 + 7) % C.length] + V[(i * 2 + 1) % V.length];

const svg = body => `<svg class="ico" viewBox="0 0 16 16" aria-hidden="true">${body}</svg>`;
// Same line icons as the stage's message chips, so a step and its beats read as one thing.
const ICONS = {
  card: svg('<rect x="2.4" y="3.6" width="11.2" height="8.8" rx="2"/><path d="M5.2 6.8h5.6M5.2 9.4h3.4"/>'),
  egg: svg('<path d="M8 2.2c2.5 0 4.6 3.6 4.6 6.6A4.6 4.6 0 0 1 8 13.6a4.6 4.6 0 0 1-4.6-4.8C3.4 5.8 5.5 2.2 8 2.2Z"/><path d="m4.4 8.6 1.8 1.5 1.8-1.7 1.8 1.7 1.8-1.5"/>'),
  help: svg('<path d="M5.7 6a2.4 2.4 0 1 1 3.6 2.1c-.8.5-1.3 1-1.3 2"/><circle cx="8" cy="12.6" r=".9" fill="currentColor" stroke="none"/>'),
  search: svg('<circle cx="7" cy="7" r="4"/><path d="m10.1 10.1 3.3 3.3"/>'),
  check: svg('<path d="m3.4 8.5 3 3 6.2-6.8"/>'),
  play: svg('<path d="M5.4 3.2v9.6L13 8Z" fill="currentColor"/>'),
  stop: svg('<rect x="4.2" y="4.2" width="7.6" height="7.6" rx="1.6" fill="currentColor"/>'),
  replay: svg('<path d="M3.2 8a4.8 4.8 0 1 0 1.5-3.5"/><path d="M3.2 2.9v2.9h2.9"/>'),
  // A flock wheeling: three birds on the turn, the nearest largest, each banked round the same middle.
  flock: svg('<path d="M1.6 8q2.3 0 3.6 3.2q1.3-3.2 3.6-3.2" transform="rotate(-5 5.2 9.6)"/><path d="M8.2 3.4q1.8 0 2.8 2.5q1-2.5 2.8-2.5" transform="rotate(6 11 4.65)"/><path d="M10 10q1.35 0 2.1 1.9q.75-1.9 2.1-1.9" transform="rotate(14 12.1 10.95)"/><path class="ico-strike" d="M2.6 13.4 13.4 2.6"/>'),
};

const STEPS = [ // icon + short label; the label is a tooltip/aria name, never on-screen prose
  { icon: 'card', label: 'Split the goal', hint: 'Lead hands out slices' },
  { icon: 'egg', label: 'Hatch helpers', hint: 'Birds spawn subagents' },
  { icon: 'help', label: 'Ask for help', hint: 'Open help request' },
  { icon: 'search', label: 'Find the bug, fix it', hint: 'A peer claims and reviews' },
  { icon: 'check', label: 'Verify', hint: 'Every harness checks' },
];

const canvas = document.getElementById('stage');
const stepsEl = document.getElementById('steps');
const captionEl = document.getElementById('caption');
const playBtn = document.getElementById('play');
const drawer = document.getElementById('inspector');
const inspectBtn = document.getElementById('inspect');
const prevBtn = document.getElementById('step-prev');
const nextBtn = document.getElementById('step-next');
const pillEl = document.getElementById('progress');
const reduceMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');

// Shared Swarm Board: 4 cards (<=16 chars) that glide todo -> doing -> review -> done.
// A card reaches "done" only on an explicit Verified beat, never by timeout or silence.
const CARD_TITLES = ['Message Router', 'Swarm Stage', 'Hook Guard', 'Live Audit'];
let birds = [], board = [], seq = 0, timers = [], current = -1, log = [];
let quiet = false, finished = false, autoplay = false;

function makeFlock(n) {
  birds = Array.from({ length: n }, (_, i) => {
    const h = HARNESSES[i % 3], name = birdName(i);
    return { id: 'demo/' + name, name, provider: h.provider, variant: h.variant, state: 'listening', isLead: i === 0, children: null, liveActivity: '', task: '' };
  });
  resetWorld();
}

function resetWorld() {
  for (const b of birds) Object.assign(b, { state: 'listening', children: null, liveActivity: '', task: '' });
  log = [];
  const peers = birds.slice(1);
  board = CARD_TITLES.map((title, k) => ({ id: 'card-' + (k + 1), title, lane: 'todo', ownerId: peers.length ? peers[k % peers.length].id : null, reviewerId: null, badge: null, dispatched: false }));
}
const card = id => board.find(c => c.id === id);

// Progress is DERIVED from card state, so it can never disagree with the lane/badge on screen:
// 0 queued -> 15 dispatched -> 50 doing -> 75 finding '!' -> 85 review '⇄' -> 100 verified '✓'.
function progressOf(c) {
  if (c.lane === 'done') return 100;
  if (c.lane === 'review') return 85;
  if (c.badge === '!') return 75;
  if (c.lane === 'doing') return 50;
  return c.dispatched ? 15 : 0;
}
function summarize() {
  const n = lane => board.filter(c => c.lane === lane).length;
  const total = board.length;
  const pct = total ? Math.round(board.reduce((a, c) => a + progressOf(c), 0) / total) : 0;
  return { total, todo: n('todo'), doing: n('doing'), review: n('review'), done: n('done'), blocked: board.filter(c => c.badge === '?').length, pct };
}

const stageModel = () => ({
  agents: birds.map(b => ({ ...b, children: b.children && b.children.map(c => ({ ...c })) })),
  board: board.map(({ dispatched, ...c }) => ({ ...c, progress: progressOf({ dispatched, ...c }) })),
  summary: summarize(),
  room: {
    openRequests: board
      .filter(c => c.badge === '?')
      .map(c => {
        const b = birds.find(x => x.id === c.ownerId);
        return b ? { from: b.name, status: 'open', claimedBy: null, thread: 'story', body: `Need peer eyes on "${c.title}" before moving to review.` } : null;
      })
      .filter(Boolean),
  },
});

function inspectorModel() {
  const thread = name => log.filter(m => m.from === name || m.to.includes(name)).slice(-50)
    .map(m => ({ id: String(m.seq), replyId: null, thread: 'story', from: m.from, kind: m.kind, body: m.text, evidence: 'simulated' }));
  return {
    title: 'Starling Swarm', demo: true,
    room: { goal: 'Simulated story: split a goal, help each other, verify together.', threads: [{ name: 'story', messageCount: log.length }] },
    agents: birds.map(b => ({ id: b.id, name: b.name, provider: b.provider, variant: b.variant, state: b.state, incarnation: 1, sessionId: 'demo-' + b.name, task: b.task, children: b.children, thread: thread(b.name) })),
  };
}

// The legend's birds are filters: a click narrows the board to that harness, a second click or Esc lets go.
const legendBirds = [...document.querySelectorAll('.legend .hb')]
  .map(el => ({ el, variant: el.querySelector('[data-bird]')?.dataset.bird }))
  .filter(l => l.variant);
function paintLegendFocus(focus) {
  for (const { el, variant } of legendBirds) {
    el.setAttribute('aria-pressed', String(focus?.variant === variant));
    el.style.opacity = focus?.variant && focus.variant !== variant ? '0.45' : '';
  }
}
for (const { el, variant } of legendBirds) {
  const toggle = () => stage.focus({ variant }, { toggle: true });
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  el.setAttribute('aria-pressed', 'false');
  el.title = `Show ${el.textContent.trim()} cards`;
  Object.assign(el.style, { cursor: 'pointer', borderRadius: '8px', outlineOffset: '4px' });
  el.addEventListener('click', toggle);
  el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
}

// A bird or a card opens the inspector; a card also opens on its own stage strip there.
// A click on the empty stage, or Esc, only lets go of the board's focus.
let focusedCardId = null;
const stage = mountFlockStage(canvas, {
  onSelect(id, meta) {
    if (!id && !meta?.cardId) return;
    const cid = meta?.cardId || (meta?.openInspector && meta?.activeCardId) || null;
    const c = cid && (meta?.card || (card(cid) && { ...card(cid), progress: progressOf(card(cid)) }));
    const wantsComposer = Boolean(meta?.openInspector && meta?.badge !== 'reviewing');
    if (cid && c) {
      openInspector(null);
      focusedCardId = cid;
      inspector.focusCard?.({ agentId: id, cardId: cid, thread: meta?.thread || meta?.openThread || 'story', card: c, preferComposer: wantsComposer });
    } else {
      focusedCardId = null;
      openInspector(null);
      if (id) inspector.select(id, meta?.openInspector ? { clearFocus: true, thread: meta.openThread || '', focusComposer: wantsComposer } : undefined);
    }
  },
  onFocus: paintLegendFocus,
  onMurmurationSwitch: on => paintMurmurationSwitch(on),
});

// The murmuration switch, an icon button beside the inspector's: off means no figures and no faint
// flock in the sky. The stage remembers the choice in the browser; M toggles it too.
const murmurBtn = Object.assign(document.createElement('button'), { type: 'button', id: 'murmurate', className: 'panel hud-btn', innerHTML: ICONS.flock });
murmurBtn.setAttribute('aria-label', 'Murmuration');
function paintMurmurationSwitch(on) {
  murmurBtn.setAttribute('aria-pressed', String(Boolean(on)));
  murmurBtn.title = on ? 'Murmuration on. Click to turn off (M)' : 'Murmuration off. Click to turn on (M)';
}
const toggleMurmuration = () => paintMurmurationSwitch(stage.murmuration(!stage.murmuration()));
paintMurmurationSwitch(stage.murmuration());
murmurBtn.addEventListener('click', toggleMurmuration);
inspectBtn.before(murmurBtn);
const inspector = mountSwarm(document.getElementById('swarm-root'), inspectorModel(), {});

// While replaying earlier steps silently (`quiet`), nothing is painted and no flights fire.
function render(timelineEvent = null, resetEdges = false) {
  if (quiet) return;
  stage.update(stageModel(), { timelineEvent, resetEdges });
  renderPill();
  if (drawer.dataset.open === 'true') {
    inspector.update(inspectorModel());
    // The card open in the inspector follows the story: same card, its state as of this frame.
    const c = focusedCardId && card(focusedCardId);
    if (c) inspector.focusCard?.({ cardId: c.id, card: { ...c, progress: progressOf(c) }, refresh: true });
  }
}

// beatKind drives flock-stage's message icons; label/text only ever reach the inspector thread.
// Optional { cardId, targetLane, ...cardPatch }: card state changes first, so the stage glides it.
function say(from, to, beatKind, label, { cardId = null, targetLane = null, ...patch } = {}) {
  seq++;
  const c = cardId && card(cardId);
  if (c) Object.assign(c, targetLane ? { lane: targetLane } : {}, patch);
  const text = String(label).trim();
  log.push({ seq, from: from.name, to: to.map(t => t.name), text, kind: beatKind });
  const ev = { seq, fromId: from.id, toIds: to.map(t => t.id), text, kind: beatKind, beatKind, label };
  if (cardId) Object.assign(ev, { cardId }, targetLane ? { targetLane } : {});
  render(ev);
}

// Dock: transport, five clickable stops on a line, and a numeric pill. Figures and icons only.
function setStep(i) {
  current = i;
  stepsEl.innerHTML = STEPS.map((s, k) => `<li data-reached="${k <= i}"><button type="button" data-step="${k}" title="${s.label}" aria-label="Step ${k + 1}: ${s.label}" data-done="${k < i}"${k === i ? ' aria-current="step"' : ''}>${ICONS[s.icon]}</button></li>`).join('');
  if (captionEl) captionEl.textContent = '';
  if (prevBtn) prevBtn.disabled = i <= 0;
  if (nextBtn) nextBtn.disabled = i >= STEPS.length - 1;
  renderPill();
}
function renderPill() {
  if (!pillEl) return;
  const s = summarize();
  const complete = finished && s.pct === 100;
  const step = Math.max(current, 0) + (current < 0 ? 0 : 1);
  // Step | overall % | done/total | stuck. Same order and marks as the board header.
  pillEl.innerHTML =
    (complete ? '' : `<span class="tp-step">${step}/${STEPS.length}</span>`) +
    `<span class="tp-pct">${s.pct}<i>%</i></span>` +
    `<span class="tp-done">${ICONS.check}${s.done}/${s.total}</span>` +
    (s.blocked ? `<span class="tp-stuck" title="${s.blocked} waiting on reply"><b>💬</b>${s.blocked}</span>` : '');
  pillEl.setAttribute('aria-label', `${complete ? '' : `Step ${step} of ${STEPS.length}, `}${s.pct}%, ${s.done} of ${s.total} done${s.blocked ? `, ${s.blocked} asking for help` : ''}`);
  pillEl.dataset.complete = String(complete);
}

function setPlay(glyph, label) {
  playBtn.dataset.mode = glyph;
  playBtn.setAttribute('aria-label', label);
  playBtn.title = label;
  playBtn.innerHTML = ICONS[glyph] || ICONS.play;
}
function stopStory() { timers.forEach(clearTimeout); timers = []; }

/**
 * The story as a deterministic timeline: [{ t, step, run }]. Times are ms from story start.
 * Jumping to step i = reset, run every action of steps < i silently, then animate step i.
 */
function buildStory() {
  const [lead, ...peers] = birds;
  const claude = peers.filter(b => b.provider === 'Claude Code');
  const helper = peers.find(b => b.provider === 'Codex') || peers[0] || lead;
  const reviewer = claude[0] || peers.find(b => b !== helper) || lead;
  const stuck = (board.find(c => c.ownerId === helper.id) || board[0]).id;
  const others = board.filter(c => c.id !== stuck).map(c => c.id);
  const owner = id => birds.find(b => b.id === card(id).ownerId) || lead;
  const A = [];
  const add = (t, step, run) => A.push({ t, step, run });

  // 1. Lead dispatches slices; owners pick up their cards: todo -> doing.
  add(300, 0, () => {
    lead.state = 'active'; lead.task = 'Split the goal';
    board.forEach(c => { c.dispatched = true; });
    say(lead, peers, 'dispatch', 'Split goal');
  });
  add(1400, 0, () => {
    // Large flocks skip the per-bird activity line so the picture stays readable.
    peers.forEach((b, k) => Object.assign(b, { state: 'active', liveActivity: birds.length > 12 ? '' : `slice ${k + 1}`, task: `Slice ${k + 1}` }));
    lead.state = 'listening';
    render();
  });
  board.forEach((c, k) => add(1700 + k * 300, 0, () => say(owner(c.id), [lead], 'claim', 'On it!', { cardId: c.id, targetLane: 'doing' })));
  // 2. Birds hatch native subagents (Claude birds only; others stay null = unknown, never zero).
  add(3200, 1, () => {
    const kids = birds.length > 12 ? 1 : 2;
    (claude.length ? claude : peers).forEach(b => {
      b.children = Array.from({ length: kids }, (_, k) => ({ name: `helper ${k + 1}`, state: 'active' }));
    });
    render();
  });
  // 3. One bird gets stuck and broadcasts an open help request.
  add(6200, 2, () => {
    Object.assign(helper, { state: 'blocked', liveActivity: '' });
    say(helper, birds.filter(b => b !== helper), 'help', 'Need help?', { cardId: stuck, badge: '?' });
  });
  // 4. A peer claims it and finds the bug; the fix goes to review; other cards are handed off.
  add(9200, 3, () => {
    Object.assign(reviewer, { state: 'active', liveActivity: 'reviewing' });
    say(reviewer, [helper], 'claim', 'On it!', { cardId: stuck, reviewerId: reviewer.id, badge: null });
  });
  add(10500, 3, () => say(reviewer, [helper], 'finding', 'Found bug!', { cardId: stuck, badge: '!' }));
  add(12000, 3, () => {
    Object.assign(helper, { state: 'active', liveActivity: 'fixing' });
    say(helper, [reviewer], 'fix', 'Fixed!', { cardId: stuck, targetLane: 'review', badge: '⇄' });
  });
  others.forEach((id, k) => add(12600 + k * 350, 3, () => {
    const o = owner(id);
    const rev = peers.find(b => b !== o && b.provider !== o.provider) || lead;
    say(o, [rev], 'handoff', 'Review?', { cardId: id, targetLane: 'review', reviewerId: rev.id, badge: '⇄' });
  }));
  // 5. One verifier per harness, cycling over cards: each Verified beat moves one card to done.
  const verifiers = HARNESSES.map(h => peers.find(b => b.provider === h.provider)).filter(Boolean);
  board.forEach((c, k) => add(14400 + k * 600, 4, () => say(verifiers[k % verifiers.length] || lead, [lead], 'verified', 'Verified', { cardId: c.id, targetLane: 'done', badge: '✓' })));
  // Rest: everyone waits for the next job. Listening, not "done".
  add(17000, 4, () => {
    for (const b of birds) {
      Object.assign(b, { state: 'listening', liveActivity: '' });
      if (b.children) b.children = b.children.map(c => ({ ...c, state: 'listening' }));
    }
    render();
  });
  return A;
}

/** Jump to step i (0..4) and animate it; with `through`, keep playing to the end. */
function goTo(i, { through = false } = {}) {
  stopStory();
  i = Math.max(0, Math.min(STEPS.length - 1, i));
  finished = false;
  resetWorld();
  const story = buildStory();
  quiet = true;
  for (const a of story) if (a.step < i) a.run();
  quiet = false;
  setStep(i);
  render(null, true);
  const t0 = story.find(a => a.step === i).t;
  const live = story.filter(a => (through ? a.step >= i : a.step === i));
  for (const a of live) {
    timers.push(setTimeout(() => {
      if (a.step !== current) setStep(a.step);
      a.run();
    }, a.t - t0 + 250));
  }
  const endAt = live[live.length - 1].t - t0 + 400;
  timers.push(setTimeout(() => {
    timers = [];
    finished = current === STEPS.length - 1;
    renderPill();
    setPlay(finished ? 'replay' : 'play', finished ? 'Replay story' : 'Play story');
  }, endAt));
  setPlay(through ? 'stop' : 'play', through ? 'Stop' : 'Play story');
  if (!through) playBtn.dataset.mode = 'play';
}

function playStory() {
  // Continue from the next step after a paused jump; otherwise start over.
  // Mid-step: replay that step onwards. Paused between steps: continue with the next one.
  if (finished || current < 0) return goTo(0, { through: true });
  goTo(timers.length ? current : current + 1, { through: true });
}

function setScale(n) {
  stopStory();
  for (const btn of document.querySelectorAll('[data-scale]')) btn.setAttribute('aria-pressed', String(Number(btn.dataset.scale) === n));
  makeFlock(n);
  finished = false;
  setStep(-1);
  setPlay('play', 'Play story');
  render(null, true);
  if (!reduceMotion?.matches) goTo(0, { through: true });
}

function openInspector(id) {
  drawer.dataset.open = 'true'; drawer.setAttribute('aria-hidden', 'false'); inspectBtn.setAttribute('aria-expanded', 'true');
  inspector.update(inspectorModel());
  if (id) inspector.select(id);
}
function closeInspector() {
  drawer.dataset.open = 'false'; drawer.setAttribute('aria-hidden', 'true'); inspectBtn.setAttribute('aria-expanded', 'false');
  inspectBtn.focus();
}

document.querySelectorAll('[data-scale]').forEach(btn => btn.addEventListener('click', () => setScale(Number(btn.dataset.scale))));
playBtn.addEventListener('click', () => (timers.length && playBtn.dataset.mode === 'stop' ? (stopStory(), setPlay('play', 'Play story')) : playStory()));
stepsEl.addEventListener('click', e => { const b = e.target.closest?.('[data-step]'); if (b) goTo(Number(b.dataset.step)); });
prevBtn?.addEventListener('click', () => goTo(current - 1));
nextBtn?.addEventListener('click', () => goTo(current + 1));
document.addEventListener('keydown', e => {
  if (drawer.dataset.open === 'true' || e.target.closest?.('input,textarea,select')) return;
  if (e.key === 'ArrowLeft') goTo(current - 1);
  if (e.key === 'ArrowRight') goTo(current + 1);
  if (!e.repeat && (e.key === 'm' || e.key === 'M') && !e.metaKey && !e.ctrlKey && !e.altKey) toggleMurmuration();
});
inspectBtn.addEventListener('click', () => (drawer.dataset.open === 'true' ? closeInspector() : openInspector()));
document.getElementById('inspect-close').addEventListener('click', closeInspector);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && drawer.dataset.open === 'true') closeInspector(); });

const dark = globalThis.matchMedia?.('(prefers-color-scheme: dark)')?.matches ? 'dark' : 'light';
for (const [sel, variant] of [['[data-bird="cobalt"]', 'cobalt'], ['[data-bird="jade"]', 'jade'], ['[data-bird="copper"]', 'copper']]) {
  const el = document.querySelector(sel);
  if (el) el.innerHTML = renderStarlingSvg({ variant, size: 22, expression: 'idle', decorative: true, theme: dark });
}
setScale(3);
