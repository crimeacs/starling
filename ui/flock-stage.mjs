/**
 * Starling flock stage (Canvas 2D): a shared board at the centre and the flock around it.
 *
 * Reading rules, so progress is legible at any point in time without prose:
 * - Hue means WHO: coral = Claude, jade = Codex, cobalt = Antigravity. Nothing else uses those hues.
 * - Ink means HOW FAR: the board header shows the overall % and done/total, and one cell per card
 *   that darkens through queued -> doing -> review -> done. Lane headers repeat the same four
 *   stages as a filling disc with a count.
 * - Amber means NEEDS ATTENTION: an open help request (?) or a review finding (!).
 * - Each card carries its owner's bird, a one-word tag, its % and a bar in the owner's hue.
 * - Each bird has one state mark. The board retains card progress and acceptance.
 */
import { VARIANTS, STARLING_GRID, STARLING_PERCH, STARLING_ART, starlingShapes, starlingDetail, setStarlingPlumage, paintStarling, starlingPalette } from './starling.mjs';
import { cardEvidence, TOKEN_COLORS, tokenHover, weeklyCapacity, weeklyCapacityLabel } from './swarm-ui.mjs';

const TAU = Math.PI * 2;
const FONT_NUM = '"DIN Alternate", "Avenir Next Condensed", "SF Pro Display", system-ui, sans-serif';
const FONT_UI = '"Avenir Next", "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif';

const THEMES = {
  dark: {
    sky: ['#1d1a29', '#121019'],
    board: '#211e2e', boardEdge: 'rgba(255,255,255,0.09)', boardShadow: 'rgba(4,2,10,0.6)',
    well: 'rgba(9,7,17,0.36)',
    card: '#2d293c', cardHi: '#383349', cardEdge: 'rgba(255,255,255,0.10)', cardShadow: 'rgba(0,0,0,0)',
    ink: '#f4f0ea', ink2: '#aca6bc', ink3: '#6f6981', track: 'rgba(244,240,234,0.11)',
    inkRgb: '244,240,234', amber: '#f6bb42', amberInk: '#f6bb42', amberRgb: '246,187,66', onAmber: '#2b1d00',
    error: '#ef827b', wire: 'rgba(244,240,234,0.20)', flock: 0.9,
  },
  light: {
    sky: ['#fcfbfd', '#eae8f0'],
    board: '#ffffff', boardEdge: 'rgba(29,26,38,0.10)', boardShadow: 'rgba(58,48,92,0.17)',
    well: 'rgba(29,26,38,0.04)',
    card: '#ffffff', cardHi: '#f8f7fb', cardEdge: 'rgba(29,26,38,0.12)', cardShadow: 'rgba(29,26,38,0.10)',
    ink: '#1d1a26', ink2: '#696379', ink3: '#a7a2b5', track: 'rgba(29,26,38,0.09)',
    inkRgb: '29,26,38', amber: '#e59c0e', amberInk: '#945d00', amberRgb: '229,156,14', onAmber: '#2b1d00',
    error: '#a93138', wire: 'rgba(29,26,38,0.26)', flock: 1,
  },
};

const LANES = [
  { id: 'todo', label: 'To do', tone: 0, desc: 'Queued tasks waiting to be claimed or started' },
  { id: 'doing', label: 'Doing', tone: 0.30, desc: 'Tasks actively being built or reworked by an agent' },
  { id: 'review', label: 'Review', tone: 0.58, desc: 'Submitted work awaiting independent peer verification' },
  { id: 'done', label: 'Done', tone: 1, desc: 'Tasks independently verified complete' },
];
const CLOSED_LANE = { id: 'closed', label: 'Closed', tone: 0, desc: 'Tasks closed without verification when the swarm ended' };
const SETTLED_LANES = [CLOSED_LANE, LANES.at(-1)];
const closedLabel = card => card.closedAs === 'not-started' ? 'Closed · not started' : 'Closed · unverified';

// tone: who = the sender's harness hue, amber = needs attention, ink = neutral.
const BEAT_STYLE = {
  dispatch: { tone: 'who', icon: 'card', targetLane: 'todo' },
  help:     { tone: 'amber', icon: '?', emoji: '💬', targetLane: 'todo' },
  claim:    { tone: 'who', icon: 'flag', targetLane: 'doing' },
  finding:  { tone: 'amber', icon: '!', emoji: '⚠️', targetLane: 'review' },
  fix:      { tone: 'who', icon: 'code', targetLane: 'doing' },
  verified: { tone: 'ink', icon: 'check', targetLane: 'done' },
  handoff:  { tone: 'who', icon: 'swap', targetLane: 'review' },
  sync:     { tone: 'ink', icon: 'dot', targetLane: null },
};

// One small emoji per state, always on a calm disc and always explained in words on hover.
const FONT_EMOJI = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
const CUE = { asking: '💬', reviewing: '👀', attention: '⚠️' };
const TICK_LIFETIME_MS = 6000;
const FIRST_LIFETIME_MS = 3000;
const FIRST_DELIVERY_WINDOW_MS = 15000;

function readActivity(records) {
  const seen = new Set();
  return (Array.isArray(records) ? records : []).flatMap(record => {
    if (record?.id == null || typeof record.kind !== 'string' || seen.has(record.id)) return [];
    const time = Date.parse(record.at);
    if (!Number.isFinite(time)) return [];
    seen.add(record.id);
    return [{ ...record, time }];
  }).sort((a, b) => b.time - a.time);
}

const activityTime = timestamp => new Date(timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
const firstLabel = kind => `First ${kind.replace(/^tool:/, 'tool · ')}`;
const ageText = ms => ms < 60000 ? '<1m' : ms < 3600000 ? `${Math.floor(ms / 60000)}m` : `${Math.floor(ms / 3600000)}h`;
// What a working bird's badge says, by the tool inferToolGlyph reads from its activity.
const TOOL_CUES = {
  code: { emoji: '🛠️', title: 'Editing Code' },
  search: { emoji: '🔎', title: 'Exploring Codebase' },
  check: { emoji: '🧪', title: 'Running Checks' },
  bolt: { emoji: '⚡', title: 'Working Now' },
};
const toolCue = agent => { const glyph = inferToolGlyph(agent); return Object.hasOwn(TOOL_CUES, glyph) ? TOOL_CUES[glyph] : TOOL_CUES.bolt; };

/** Text only when the value already is text (or a finite number): a record, a list or a hostile toString reads as ''. */
const plainText = v => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, Number.isFinite(Number(n)) ? Number(n) : lo));
}

function easeOutCubic(t) {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

function easeInOut(t) {
  const u = clamp(t, 0, 1);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(2 - 2 * u, 3) / 2;
}

function smooth(t) {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

const frac = x => x - Math.floor(x);

function hexAlpha(hex, alpha) {
  const n = parseInt(String(hex).slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

function distillBeatKind(ev = {}) {
  if (ev.beatKind && BEAT_STYLE[ev.beatKind]) return ev.beatKind;
  const rawText = String(ev.label || ev.text || '').trim();
  const kindStr = String(ev.kind || '').toLowerCase();
  if (/^OPEN HELP REQUEST/i.test(rawText) || /\bneed help\b/i.test(rawText)) return 'help';
  if (/^HANDOFF:/i.test(rawText) || /\bhandoff\b/i.test(rawText)) return 'handoff';
  if (/^\s*(claim|claiming|on it)\b/i.test(rawText)) return 'claim';
  if (/\b(pass|passed|6\/6|19\/19|acceptance_ok|confirmed|verified|no remaining finding)/i.test(rawText)) return 'verified';
  if (/\b(fixed|resolved|applied|patched)\b/i.test(rawText)) return 'fix';
  if (/\b(finding|findings|bug|bugs|blocker|repro|reproduced|issue|mismatch)\b/i.test(rawText)) return 'finding';
  if (kindStr.includes('request')) return 'dispatch';
  return 'sync';
}

function inferToolGlyph(agent) {
  if (agent?.glyph) {
    if (agent.glyph === 'test') return 'check';
    if (agent.glyph === 'run' || agent.glyph === 'chat') return 'bolt';
    return agent.glyph;
  }
  const s = `${plainText(agent?.liveActivity)} ${plainText(agent?.stateDetail)}`.trim().toLowerCase();
  if (!s) return 'bolt';
  if (/^(rg|grep|read|cat|ls|sed|search|inspect|find|glob)\b/.test(s)) return 'search';
  if (/^(edit|editing|write|writing|patch|patching|create|creating)\b/.test(s)) return 'code';
  if (/\b(verify|pytest|validate|acceptance|check|test|tests|testing)\b/.test(s)) return 'check';
  if (/\b(edit|editing|write|writing|patch|patching|create|creating)\b/.test(s)) return 'code';
  if (/\b(read|reading|grep|rg|search|searching|inspect|inspecting|cat|ls|sed)\b/.test(s)) return 'search';
  return 'bolt';
}

function shortCardTitle(raw, fallback = 'Task') {
  let s = String(raw || '').trim();
  if (!s) return fallback;
  const fileMatch = /([a-z0-9_-]+)\.(mjs|js|ts|rs|py|css|html|md)\b/i.exec(s);
  if (fileMatch && s.length > 20) s = fileMatch[1].replace(/[-_]+/g, ' ');
  const words = s.replace(/^\[[^\]]+\]\s*/g, '').split(/\s+/).filter(Boolean).slice(0, 2).join(' ');
  return (words || fallback).slice(0, 18);
}

const GENERIC_TAG_WORDS = new Set(['work', 'item', 'task', 'live', 'swarm', 'shared', 'open', 'stage']);
const TAG_MAX = 12; // one word; the card shrinks the type before it clips a letter

const titleWords = title => String(title || '').replace(/[^a-zA-Z0-9 ]+/g, ' ').trim().split(/\s+/).filter(Boolean);

function microCardTag(title, index = 0) {
  const words = titleWords(title);
  if (!words.length) return `#${index + 1}`;
  const specific = words.find(w => !GENERIC_TAG_WORDS.has(w.toLowerCase())) || words[0];
  return specific.slice(0, TAG_MAX);
}

/** The words of a thread slug that can name a card: "v2-pelican-art" gives Pelican, Art. */
function threadTagWords(thread) {
  return String(thread || '')
    .replace(/^#/, '')
    .replace(/^v\d+[-_.]/i, '')
    .split(/[^a-zA-Z0-9]+/)
    .filter(w => w.length > 1 && !/^\d+$/.test(w) && !GENERIC_TAG_WORDS.has(w.toLowerCase()))
    .map(w => (w[0].toUpperCase() + w.slice(1)).slice(0, TAG_MAX));
}

/**
 * One word per card, no two alike. A card keeps its own tag (or the telling word of its title)
 * while that is unique; cards whose words collide are told apart by their thread first
 * ("Flock Stage" x3 reads Murmuration / Pelican / Fable), then by another title word.
 */
function assignCardTags(cards, titles) {
  const base = cards.map((c, i) => (c?.tag ? String(c.tag).slice(0, TAG_MAX) : microCardTag(titles[i], i)));
  const seen = new Map();
  for (const tag of base) seen.set(tag.toLowerCase(), (seen.get(tag.toLowerCase()) || 0) + 1);
  const used = new Set(base.filter(tag => seen.get(tag.toLowerCase()) === 1).map(tag => tag.toLowerCase()));
  return base.map((tag, i) => {
    if (seen.get(tag.toLowerCase()) === 1) return tag;
    const options = [...threadTagWords(cards[i]?.thread), ...titleWords(titles[i]).map(w => w.slice(0, TAG_MAX)), tag];
    const pick = options.find(w => !used.has(w.toLowerCase())) || `${tag.slice(0, TAG_MAX - 2)}${i + 1}`;
    used.add(pick.toLowerCase());
    return pick;
  });
}

/** R14 item 6: hcom started a process for this bird and it exited before it joined (the adapter's mark). */
export const launchFailed = agent => agent?.rawState === 'launch_failed';

/**
 * What a card is waiting on: 'input' (a reply is owed), 'rework' (sent back with a finding),
 * 'review', or null. Reads the card's `waitingOn`; boards without it are read from the badge.
 */
function cardWait(card) {
  if (!card || card.lane === 'done' || card.lane === 'closed') return null;
  if (card.waitingOn === 'input' || card.badge === '?') return 'input';
  // A card the board says waits for a verdict or for its merge does so even under a "!" its owner raised.
  if (card.waitingOn === 'review' || card.waitingOn === 'merge') return card.waitingOn;
  if (card.waitingOn === 'rework' || card.badge === '!') return 'rework';
  return null;
}

/**
 * R4: the rider decides two things only: a Rider card (`ask --human`, `escalate`) and a review that
 * no bird of the swarm can take. Every other waiting card waits on a bird.
 */
function cardNeedsRider(card) {
  if (!card || card.lane === 'done' || card.lane === 'closed' || card.lane === 'cancelled') return false;
  const source = card.source || card;
  return source.workType === 'human' || source.review?.state === 'stuck';
}

/** How a card waits inside the swarm: 'reply', 'fix', 'merge' or 'review'; null when it does not, or waits on the rider. */
function swarmWait(card) {
  if (!card || cardNeedsRider(card)) return null;
  const wait = cardWait(card);
  if (wait === 'input') return 'reply';
  if (wait === 'rework') return 'fix';
  if (wait === 'merge') return 'merge';
  return wait === 'review' || card.lane === 'review' ? 'review' : null;
}

/** A card named in a sentence: its own title (the face label, else what it asks), never its one-word tag. */
function cardSentenceTitle(card) {
  const source = card?.source || card || {};
  const full = plainText(card?.label || source.label || source.what || source.detail || source.title || card?.title || 'Task').replace(/\s+/g, ' ').trim();
  return full.length > 46 ? `${full.slice(0, 45).trimEnd()}…` : full;
}

/** The swarm's own queue in one line: "9 in review · 3 with @vire · 6 unassigned · 1 waiting for a reply". */
function swarmQueueLine(cards) {
  const count = { review: 0, merge: 0, reply: 0, fix: 0 };
  const withBird = new Map();
  let unassigned = 0;
  for (const card of cards) {
    const kind = swarmWait(card);
    if (!kind) continue;
    count[kind]++;
    if (kind !== 'review') continue;
    const review = (card.source || card).review;
    const bird = review?.state === 'queued' ? '' : plainText(review?.reviewer || String(card.reviewerId || card.awaitingId || '').split('/').pop());
    if (bird) withBird.set(bird, (withBird.get(bird) || 0) + 1);
    else unassigned++;
  }
  const parts = [];
  if (count.review + count.merge) parts.push(`${count.review + count.merge} in review`);
  for (const [bird, n] of [...withBird].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) parts.push(`${n} with @${bird}`);
  if (unassigned) parts.push(`${unassigned} unassigned`);
  if (count.merge) parts.push(`${count.merge} accepted, waiting for the merge`);
  if (count.reply) parts.push(`${count.reply} waiting for a reply`);
  if (count.fix) parts.push(`${count.fix} being fixed`);
  return parts.join(' · ');
}

/** Amber: somebody has to act before this card moves again. */
const AMS_PHASES = { explore: 'Explore', prove: 'Prove', build: 'Prove', judge: 'Judge', backtrack: 'Backtrack' };
const AMS_BODY = {
  explore: 'Decoupled exploration: agents develop candidates on their own before reading each other.',
  prove: 'Coupled execution: agents build and prove the chosen candidate on shared context.',
  judge: 'Independent outside Judge: only an agent who did not contribute can accept the work.',
  backtrack: 'Backtrack: the rejected attempt is archived and work returns to a fresh candidate.',
};

/** A measurement is taken only as a finite number: a string, a boolean or a record stays unknown (null). */
const finiteNumber = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** A count is taken only as a whole number above zero; anything else reads as not reported (0). */
const wholeCount = v => (Number.isSafeInteger(v) && v > 0 ? v : 0);
const isRecord = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const hasText = v => typeof v === 'string' && v.trim() !== '';

/**
 * The room's AMS record as the board header reads it, or null when the snapshot carries none (or a
 * phase this stage does not know). Nothing is filled in and nothing is converted: a count must be
 * a number, a card id a string and a risk exactly true, or it reads as not reported.
 */
function readAms(ams) {
  if (!isRecord(ams) || typeof ams.phase !== 'string') return null;
  const key = ams.phase.trim().toLowerCase();
  if (!Object.hasOwn(AMS_PHASES, key)) return null;
  const phase = key === 'build' ? 'prove' : key;
  const ratio = finiteNumber(ams.couplingRatio);
  const basin = Array.isArray(ams.ideaBasinCards) ? ams.ideaBasinCards.filter(hasText) : [];
  const loops = Array.isArray(ams.redelegations)
    ? ams.redelegations
        .filter(r => isRecord(r) && hasText(r.thread) && hasText(r.stalledExecutor) && Number.isSafeInteger(r.rejectStreak) && r.rejectStreak >= 2)
        .map(r => ({
          thread: plainText(r.thread).trim().replace(/^#/, '').slice(0, 48),
          stalledExecutor: plainText(r.stalledExecutor).trim().replace(/^@/, '').slice(0, 32),
          rejectStreak: r.rejectStreak,
          suggestedAssignee: hasText(r.suggestedAssignee) ? plainText(r.suggestedAssignee).trim().replace(/^@/, '').slice(0, 32) : '',
          suggestedTool: hasText(r.suggestedTool) ? plainText(r.suggestedTool).trim().slice(0, 20) : '',
        }))
    : [];
  const groupthink = ams.groupthinkRisk === true;
  return {
    phase,
    title: AMS_PHASES[phase],
    topology: typeof ams.topology === 'string' ? ams.topology.trim().slice(0, 24) : '',
    groupthink,
    basin,
    loops,
    risk: groupthink || basin.length > 0 || loops.length > 0 || phase === 'backtrack', // what turns the header capsule amber
    candidates: wholeCount(ams.candidateCount),
    judges: wholeCount(ams.independentJudges),
    counterfactuals: wholeCount(ams.counterfactualCount),
    coupling: ratio !== null && ratio >= 0 && ratio <= 1 ? Math.round(ratio * 100) : null,
  };
}

/**
 * A card's objections to its current candidate: those recorded at or after the latest CANDIDATE,
 * which is how the adapter decides idea-basin risk. With no dated candidate the whole archive is
 * current. Only real records count, by the rule the Inspector applies to the same archive: an
 * objection must give its reason and a candidate its summary. An entry that says neither (an
 * empty record, a list, a bare word) establishes nothing, and neither does an objection that
 * cannot be dated against a dated candidate. The archive itself stays on the card untouched.
 */
function currentObjections(card) {
  const list = Array.isArray(card?.objections) ? card.objections.filter(o => isRecord(o) && hasText(o.reason)) : [];
  const dated = (Array.isArray(card?.candidates) ? card.candidates : [])
    .filter(c => isRecord(c) && hasText(c.summary)).map(c => finiteNumber(c.seq)).filter(seq => seq !== null);
  if (!dated.length) return list;
  const since = Math.max(...dated);
  return list.filter(o => finiteNumber(o.seq) !== null && o.seq >= since);
}

/** A help request without its routing header ("OPEN HELP REQUEST [thread: x]:"), on one line. */
function questionText(body) {
  return plainText(body).replace(/\s+/g, ' ').trim().replace(/^OPEN HELP REQUEST(?:\s*\[thread:[^\]]*\])?\s*:\s*/i, '').trim();
}
/**
 * The room's help requests that still wait for an answer, as { from, thread, question }: open and
 * claimed by nobody. Read by type, like the AMS record: an entry that is not a record, has no
 * sender in text, or cannot say it is open is left out.
 */
function readOpenQuestions(room) {
  const list = isRecord(room) && Array.isArray(room.openRequests) ? room.openRequests : [];
  const open = [];
  for (const r of list) {
    if (!isRecord(r) || r.status !== 'open' || r.claimedBy) continue;
    const from = plainText(r.from).trim().replace(/^@/, '').toLowerCase();
    if (!from) continue;
    const thread = plainText(r.thread).trim().replace(/^#/, '');
    const question = questionText(r.body) || questionText(r.text);
    if (!question && !thread) continue;
    open.push({ from, thread, question, eventId: plainText(r.eventId) });
  }
  return open;
}

function cardNeedsAttention(card) {
  const wait = cardWait(card);
  return wait === 'input' || wait === 'rework' || cardNeedsRider(card);
}

function inferCardProgress(card) {
  if (Number.isFinite(Number(card?.progress))) {
    return clamp(Math.round(Number(card.progress)), 0, 100);
  }
  const lane = card?.lane || 'todo';
  if (lane === 'done') return 100;
  if (lane === 'review') return card?.badge === '!' ? 75 : 85;
  if (lane === 'doing') return card?.badge === '?' ? 35 : 55;
  if (card?.badge === '?') return 15;
  return card?.ownerId ? 10 : 0;
}

function computeSummaryFromCards(cardsList, settled = false) {
  // A cancelled card is retired: it is not on the board and not in the totals.
  const live = cardsList.filter(c => c && c.lane !== 'cancelled');
  const total = live.length;
  let todo = 0, doing = 0, review = 0, done = 0, blocked = 0, sumPct = 0, closed = 0, notStarted = 0;
  for (const c of live) {
    const lane = c.lane || 'todo';
    if (lane === 'done') done++;
    else if (lane === 'review') review++;
    else if (lane === 'doing') doing++;
    else if (lane === 'closed') {
      closed++;
      if (c.closedAs === 'not-started') notStarted++;
    } else todo++;
    if (cardNeedsAttention(c)) blocked++;
    sumPct += inferCardProgress(c);
  }
  const pct = total ? Math.round((settled ? 100 * done : sumPct) / total) : 0;
  return { total, todo, doing, review, done, blocked, pct, closed, notStarted, unverified: closed - notStarted };
}

function synthesizeFallbackBoard(agents, room) {
  const cards = [];
  const openReqs = readOpenQuestions(room);
  for (const q of openReqs.slice(0, 2)) {
    cards.push({
      id: `help-${q.eventId || cards.length}`,
      title: shortCardTitle(q.thread || q.question, 'Help'),
      thread: q.thread || '',
      lane: 'todo',
      progress: 15,
      ownerId: null,
      reviewerId: null,
      badge: '?',
      waitingOn: 'input',
    });
  }
  for (const a of agents) {
    if (cards.length >= 6 || !isRecord(a)) continue;
    const art = plainText(a.artifact);
    const tsk = plainText(a.task);
    if (!tsk && !art) continue;
    const lane = a.state === 'active' || a.state === 'launching' ? 'doing' : 'done';
    cards.push({
      id: `agent-card-${plainText(a.id) || cards.length}`,
      title: shortCardTitle(art || tsk, 'Task'),
      lane,
      progress: lane === 'done' ? 100 : 55,
      ownerId: plainText(a.id) || null,
      reviewerId: null,
      badge: lane === 'done' ? '✓' : null,
    });
  }
  if (!cards.length && agents.length) {
    agents.slice(0, 4).forEach((a, i) => {
      if (!isRecord(a)) return;
      const active = a.state === 'active';
      cards.push({
        id: `slot-${plainText(a.id) || i}`,
        title: `Slice ${i + 1}`,
        lane: active ? 'doing' : 'todo',
        progress: active ? 50 : 0,
        ownerId: plainText(a.id) || null,
        reviewerId: null,
        badge: null,
      });
    });
  }
  return cards.slice(0, 6);
}

function roundRect(ctx, x, y, w, h, r) {
  if (w <= 0 || h <= 0) return;
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function quadPoint(p0, p1, p2, t) {
  const u = 1 - t;
  return {
    x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
    y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
  };
}

/** One emoji, optically centred on (x, y) at `px` pixels. */
function drawEmoji(ctx, x, y, emoji, px) {
  ctx.save();
  ctx.font = `${px}px ${FONT_EMOJI}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#000000';
  ctx.fillText(emoji, x, y + px * 0.08);
  ctx.restore();
}

/**
 * A status cue: a calm disc (fill, optional tint over it, crisp rim, soft drop shadow) holding one
 * small emoji. The emoji is r * 1.12 pixels, so a 10-pixel disc carries an 11-pixel glyph.
 */
function drawGlyph(ctx, x, y, glyph, color, scale = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  if (glyph === 'bolt') {
    ctx.moveTo(1, -5.2); ctx.lineTo(-3.4, 0.7); ctx.lineTo(0, 0.7); ctx.lineTo(-1, 5.2); ctx.lineTo(3.4, -0.7); ctx.lineTo(0, -0.7);
    ctx.closePath();
    ctx.fill();
  } else if (glyph === 'search') {
    ctx.arc(-1, -1, 3.5, 0, TAU);
    ctx.moveTo(1.7, 1.7); ctx.lineTo(4.6, 4.6);
    ctx.stroke();
  } else if (glyph === 'check' || glyph === '✓' || glyph === 'test') {
    ctx.moveTo(-4, 0.3); ctx.lineTo(-1.2, 3.1); ctx.lineTo(4.2, -3);
    ctx.stroke();
  } else if (glyph === 'code') {
    ctx.moveTo(-2.6, -3); ctx.lineTo(-5.2, 0); ctx.lineTo(-2.6, 3);
    ctx.moveTo(2.6, -3); ctx.lineTo(5.2, 0); ctx.lineTo(2.6, 3);
    ctx.moveTo(1, -3.8); ctx.lineTo(-1, 3.8);
    ctx.stroke();
  } else if (glyph === 'card') {
    ctx.roundRect ? ctx.roundRect(-4.6, -3.6, 9.2, 7.2, 1.6) : ctx.rect(-4.6, -3.6, 9.2, 7.2);
    ctx.moveTo(-2.2, -0.9); ctx.lineTo(2.2, -0.9);
    ctx.moveTo(-2.2, 1.4); ctx.lineTo(0.6, 1.4);
    ctx.stroke();
  } else if (glyph === 'flag' || glyph === 'link') {
    ctx.moveTo(-3.2, 5); ctx.lineTo(-3.2, -4.6);
    ctx.lineTo(3.8, -2.6); ctx.lineTo(-3.2, -0.2);
    ctx.stroke();
  } else if (glyph === 'swap' || glyph === '⇄') {
    ctx.moveTo(-4.4, -1.9); ctx.lineTo(4.2, -1.9); ctx.lineTo(2, -4.1);
    ctx.moveTo(4.4, 1.9); ctx.lineTo(-4.2, 1.9); ctx.lineTo(-2, 4.1);
    ctx.stroke();
  } else if (glyph === '?') {
    ctx.arc(0, -2, 2.5, Math.PI * 0.95, Math.PI * 2.15);
    ctx.lineTo(0, 1.3);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 4.2, 1, 0, TAU);
    ctx.fill();
  } else if (glyph === '!') {
    ctx.moveTo(0, -4.4); ctx.lineTo(0, 1.2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 4.2, 1.05, 0, TAU);
    ctx.fill();
  } else {
    ctx.arc(0, 0, 1.9, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

/** Help sub-well glyph in the split To-do column: a 6px stage ring holding a miniature '?'. */
function drawHelpStageGlyph(ctx, x, y, r, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(x, y, r - 0.75, 0, TAU);
  ctx.stroke();
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.arc(x, y - 1.15, 1.45, Math.PI * 0.92, Math.PI * 2.15);
  ctx.lineTo(x, y + 0.65);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y + 2.45, 0.75, 0, TAU);
  ctx.fill();
  ctx.restore();
}

/** The four stages as one filling disc: ring, half, three-quarter, solid with a check. */
function drawStageGlyph(ctx, x, y, r, lane, color, knockout) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  if (lane === 'done') {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = knockout;
    ctx.lineWidth = Math.max(1.3, r * 0.24);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x - r * 0.44, y + r * 0.03);
    ctx.lineTo(x - r * 0.12, y + r * 0.35);
    ctx.lineTo(x + r * 0.46, y - r * 0.32);
    ctx.stroke();
  } else {
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x, y, r - 0.75, 0, TAU);
    ctx.stroke();
    const fill = lane === 'doing' ? 0.5 : lane === 'review' ? 0.75 : 0;
    if (fill) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.arc(x, y, r - 2.7, -Math.PI / 2, -Math.PI / 2 + fill * TAU);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}

/** Figures in fixed cells, so a number that animates never shifts its neighbours. */
function drawFigures(ctx, text, x, y, align = 'left') {
  const cell = ctx.measureText('0').width;
  const chars = [...String(text)];
  const widths = chars.map(ch => (ch >= '0' && ch <= '9' ? cell : ctx.measureText(ch).width));
  const total = widths.reduce((a, b) => a + b, 0);
  let cx = align === 'right' ? x - total : align === 'center' ? x - total / 2 : x;
  const prev = ctx.textAlign;
  ctx.textAlign = 'center';
  chars.forEach((ch, i) => {
    ctx.fillText(ch, cx + widths[i] / 2, y);
    cx += widths[i];
  });
  ctx.textAlign = prev;
  return total;
}

// ── Shaded plumage ──────────────────────────────────────────────────────────────────────────
// What a starling wears at detail 'full' (56 pixels and up): tonal gradients for volume and a few
// bold feathers, each shaded across its width so that it parts from its neighbour without an
// outline. Nothing here is fine enough to turn into static at stage sizes: no spangle dust,
// hackles, feather shafts or hairs. It is registered from here rather than drawn in starling.mjs
// because that file is inlined whole into size-capped frames that only ever show icons.
function starlingPlumage({ parsePath, mapPoints, mix, lin, rad, BODY, WING, CHICK, IVORY }) {
  const seq = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  /** One feather: a leaf from base to tip, `w` wide; a small `taper` rounds the tip. */
  const blade = (bx, by, tx, ty, w, taper = 0.14) => {
    const dx = tx - bx, dy = ty - by, L = Math.hypot(dx, dy) || 1, nx = -dy / L * w / 2, ny = dx / L * w / 2;
    const mx = bx + dx * 0.45, my = by + dy * 0.45, ex = tx - dx * taper, ey = ty - dy * taper;
    return [
      ['M', bx - nx * 0.5, by - ny * 0.5],
      ['C', mx - nx * 1.25, my - ny * 1.25, ex - nx * 0.9, ey - ny * 0.9, tx, ty],
      ['C', ex + nx * 0.9, ey + ny * 0.9, mx + nx * 1.25, my + ny * 1.25, bx + nx * 0.5, by + ny * 0.5],
      ['Z'],
    ];
  };
  /**
   * Feathers [bx, by, tx, ty, w, taper], painted in order. Each is shaded across its width, from
   * `from` on the side the next feather covers to `to` on its free margin, so a pale margin lies
   * against the dark of the feather below: the feathers part without a stroke between them.
   */
  const feathers = (fill, list, from, to, turn = 0.6) => {
    for (const [bx, by, tx, ty, w, taper] of list) {
      const L = Math.hypot(tx - bx, ty - by) || 1, nx = -(ty - by) / L * w * 0.55, ny = (tx - bx) / L * w * 0.55, mx = (bx + tx) / 2, my = (by + ty) / 2;
      fill(blade(bx, by, tx, ty, w, taper), lin(mx + nx, my + ny, mx - nx, my - ny, [0, from], [turn, mix(from, to, 0.3)], [1, to]));
    }
  };
  /** `n` pearl spots (small leaves, `r` across), evenly spaced along the quadratic (x0, y0) (cx, cy) (x1, y1) and lying along it. */
  const pearls = (x0, y0, cx, cy, x1, y1, n, r) => seq(n, i => {
    const t = i / (n - 1), u = 1 - t, x = u * u * x0 + 2 * u * t * cx + t * t * x1, y = u * u * y0 + 2 * u * t * cy + t * t * y1;
    const a = Math.atan2(u * (cy - y0) + t * (y1 - cy), u * (cx - x0) + t * (x1 - cx)), ax = Math.cos(a) * r * 1.5, ay = Math.sin(a) * r * 1.5, bx = -Math.sin(a) * r * 1.3, by = Math.cos(a) * r * 1.3;
    return [['M', x - ax, y - ay], ['Q', x + bx, y + by, x + ax, y + ay], ['Q', x - bx, y - by, x - ax, y - ay], ['Z']];
  }).flat();
  // Flight feathers are near black in daylight; at night they keep enough of the plumage's mid tone to stand off the sky.
  const flight = (P, dark) => (dark ? mix(P.f, P.m, 0.45) : P.f);

  const adult = {
    // Four stepped rectrices, the outer ones longer, so the tip is notched.
    tail({ fill, P, dark, tp }) {
      feathers(fill, seq(4, i => [...tp(-6, 2.4 - i * 1.5), ...tp(28.6 - [0, 0.7, 1.9, 3.6][i], 6.2 - i * 3.4), 8.4, 0.09]), flight(P, dark), mix(P.m, P.e, 0.55));
    },
    // One silhouette, glazed with gloss where the light catches it, and a single band of spangles.
    body({ fill, line, P, ink, dark, body: BODY }) {
      fill(blade(33, 80, 18.5, 94.5, 8), mix(P.m, P.d, 0.4));                                      // upper tail coverts
      fill(BODY, lin(74, 26, 60, 106, [0, P.m], [0.55, mix(P.m, P.d, 0.6)], [1, P.d]));
      fill(BODY, rad(95, 67, 30, [0, P.body, 0.9], [0.5, P.body, 0.5], [1, P.body, 0]));          // breast
      fill(BODY, rad(82, 29, 22, [0, P.h, 0.85], [0.35, P.body, 0.7], [1, P.body, 0]));           // crown and nape
      fill(BODY, rad(52, 54, 27, [0, P.v, 0.8], [0.6, P.c, 0.4], [1, P.c, 0]));                    // mantle
      fill(BODY, rad(62, 101, 30, [0, P.v, 0.5], [1, P.v, 0]));                                    // flank
      fill(BODY, lin(60, 90, 60, 106, [0, ink, 0], [1, ink, 0.5]));                                // belly shadow
      if (dark) line(BODY.slice(0, 6), P.h, 1.1, { opacity: 0.6 });                                 // rim light
      feathers(fill, [[43, 99.4, 22, 102, 6.4], [47, 101.6, 29, 106, 6]], mix(P.d, P.m, 0.3), mix(P.m, P.e, 0.45)); // under tail coverts
      // Spangles: seven pearl spots in two staggered rows across the lower breast, large enough to read as marks.
      fill([...pearls(95.6, 70.5, 92.6, 86.5, 77, 97.6, 4, 1.9), ...pearls(88.8, 77, 86.2, 87.4, 76.4, 92.4, 3, 1.9)], P.k, { opacity: 0.85 });
    },
    // Folded wing: five flight feathers, a bar of three greater coverts, one glossy shoulder cap.
    wing({ fill, P, ink, dark, wp }) {
      const W = (u0, v0, u1, v1, w, taper) => [...wp(u0, v0), ...wp(u1, v1), w, taper], dim = flight(P, dark), pale = mix(P.m, P.e, 0.6);
      fill(mapPoints(parsePath('M-2 9C12 12.2 40 12 78 4L79.1 2.6C56 9 20 10.6 -2 9Z'), wp), ink, { opacity: 0.35 }); // cast shadow
      fill(mapPoints(WING, wp), dim);
      // Outermost first, so the inner ones lie on top: three primaries, a secondary, a tertial.
      feathers(fill, [W(15, 6.4, 79.1, 2.6, 8.6, 0.1), W(15, 3.1, 71, 0.1, 8.6, 0.1), W(15, -0.2, 62, -2.7, 8.6, 0.1), W(14, -3.5, 51.5, -5.9, 9, 0.09), W(12, -6.8, 41, -9.2, 9, 0.08)], dim, pale);
      // The coverts' pale tips line up into the wing bar.
      const bar = lin(...wp(9, 0), ...wp(31, 0), [0, P.body], [0.7, P.c], [1, pale]);
      for (const f of [W(10.5, 5.2, 31, 5.6, 7.6, 0.05), W(10.5, -0.8, 31, -1.2, 7.6, 0.05), W(10, -6.8, 29.5, -7.6, 7.6, 0.05)]) fill(blade(...f), bar);
      fill(mapPoints(parsePath('M-5 -1C-5.4 -8 1 -13 8 -13.6C12.6 -13.6 15.6 -10 16 -4C16.4 2 15 7 12.6 10C7 10.2 2 9.6 -2 8.2C-4.4 6 -5 2 -5 -1Z'), wp),
        lin(...wp(-4, -13), ...wp(15, 10), [0, mix(P.body, P.h, 0.5)], [0.5, P.body], [1, P.c]));
    },
    // Bill: light along the culmen and the line where the mandibles meet. Then the brow.
    head({ line, o, ink, hm = p => p }) {
      line(hm(parsePath('M101.5 41.3Q111 41.8 119.4 45.5')), IVORY, 0.9, { opacity: 0.5 });
      line(hm(parsePath('M98.4 44.9Q110 46 122.8 46.9')), '#7a4a14', 0.6, { opacity: 0.7 });
      // Brow ridge: drawn down toward the bill when focused, tipped up when something is wrong.
      const t = o.expression === 'focused' ? 1 : o.expression === 'error' ? -1 : 0;
      if (t) line(hm([['M', 84.4, 34 - t * 0.9], ['L', 93.6, 34.4 + t * 1.3]]), ink, 1.8);
    },
    // The lead's crown (`cw` maps crown space onto the head): a pearl on each point, a gem in the harness hue.
    crown({ fill, dot, P }, cw) {
      for (const [x, y] of [[-10.8, -10.6], [-4.7, -12.2], [0, -14.8], [4.7, -12.2], [10.8, -10.6]]) dot(...cw(x, y), 1.5, IVORY);
      fill(mapPoints(parsePath('M0 -4.6L2 -1.4L0 1.3L-2 -1.4Z'), cw), P.body, { stroke: IVORY, width: 0.5 });
    },
  };

  const chick = {
    tail({ fill, P, deep, tp }) {
      feathers(fill, seq(3, i => [...tp(-5, 2.6 - i * 2.2), ...tp([17, 14.4, 16.2][i], 4.8 - i * 4.2), 8.6, 0.08]), mix(P.body, deep, 0.35), P.tint, 0.7);
    },
    // Plump down: one silhouette shaded from a pale crown and bib to a darker belly.
    body({ fill, line, P, dark }) {
      fill(CHICK, lin(72, 22, 60, 106, [0, mix(P.belly, P.tint, 0.3)], [0.5, P.belly], [1, mix(P.belly, P.shade, 0.55)]));
      fill(CHICK, rad(40, 72, 30, [0, P.shade, 0.4], [1, P.shade, 0]));              // soft shade along the back
      fill(CHICK, rad(84, 27, 20, [0, P.tint, 0.55], [1, P.tint, 0]));               // light on the crown
      fill(CHICK, rad(99, 68, 26, [0, P.tint, 0.95], [0.6, P.tint, 0.6], [1, P.tint, 0])); // pale throat and breast
      if (dark) line(CHICK.slice(0, 5), P.tint, 1.1, { opacity: 0.5 });
    },
    // Budding wing: three quills under one soft covert cap.
    wing({ fill, P, deep, wp }) {
      const W = (u0, v0, u1, v1, w) => [...wp(u0, v0), ...wp(u1, v1), w, 0.08];
      feathers(fill, [W(13, 5.4, 58, 2.4, 9), W(12, 0.6, 48, -1.7, 9), W(10, -4.4, 37, -6.2, 9)], mix(P.body, deep, 0.5), P.tint, 0.72);
      fill(mapPoints(parsePath('M-4 -1C-4 -8 3 -12 11 -12C16 -12 19.6 -8 20 -2C20.4 3.4 19 7.4 16.6 10C10 10.2 4 9.6 -1 8C-3.4 6 -4 2 -4 -1Z'), wp),
        lin(...wp(-4, -10), ...wp(20, 8), [0, mix(P.body, P.belly, 0.6)], [1, P.body]));
    },
    head({ line, hm = p => p }) {
      line(hm(parsePath('M102 41.3Q108.6 41.9 113.6 45.2')), IVORY, 0.8, { opacity: 0.45 });  // light along the culmen
    },
  };
  return { adult, chick };
}
/** The 'full' plumage this module registers on load; exported so a caller can put it back after replacing it. */
export const STARLING_PLUMAGE = starlingPlumage(STARLING_ART);
setStarlingPlumage(STARLING_PLUMAGE);

// The toes grip the perch this fraction of the bird's size below its centre.
const FEET = STARLING_PERCH / STARLING_GRID - 0.5;

// Presentation tiers for reported model families. Unknown IDs keep the base size.
const MODEL_SIZE = { astra: 1.2, sol: 1, opus: 1.2, sonnet: 1, haiku: 0.85, pro: 1.2, flash: 1 };

function modelSizeScale({ model, modelTier } = {}) {
  if ([1, 2, 3].includes(modelTier)) return [0.85, 1, 1.2][modelTier - 1];
  if (typeof model !== 'string') return 1;
  const id = model.trim().toLowerCase();
  const family = id.match(/^(?:gpt-[\d.]+-)?(astra|sol)(?:[-.:]|$)/)?.[1]
    ?? id.match(/^(?:claude-(?:[\d.]+-)*)?(opus|sonnet|haiku)(?:[-.:]|$)/)?.[1]
    ?? id.match(/^gemini-[\d.]+-(pro|flash)(?:[-.:]|$)/)?.[1];
  return MODEL_SIZE[family] ?? 1;
}

function drawBird(ctx, cx, cy, size, opts = {}) {
  const flip = opts.flip === -1 ? -1 : 1;
  // A perched bird tips about its toes; one on the wing banks about its own middle.
  const pivot = opts.airborne ? 0 : size * FEET;
  const breath = opts.airborne ? 0 : clamp(opts.breath || 0, -1, 1);
  ctx.save();
  ctx.translate(cx, cy + pivot);
  if (opts.tilt) ctx.rotate(opts.tilt * flip);
  if (breath) ctx.scale(1 + breath * 0.015, 1 + breath * 0.012);
  ctx.translate(0, -pivot);
  ctx.scale((size / STARLING_GRID) * flip, size / STARLING_GRID);
  ctx.translate(-STARLING_GRID / 2, -STARLING_GRID / 2);
  paintStarling(ctx, starlingShapes({
    variant: VARIANTS.includes(opts.variant) ? opts.variant : 'copper',
    theme: opts.theme,
    expression: opts.expression || 'idle',
    blink: opts.blink || 0,
    look: opts.look || 0,
    lookY: opts.lookY || 0,
    flap: opts.flap || 0,
    headPitch: opts.headPitch || 0,
    tailPitch: opts.tailPitch || 0,
    strong: Boolean(opts.strong),
    speaking: Boolean(opts.speaking),
    lead: Boolean(opts.lead),
    chick: Boolean(opts.chick),
    // Shaded plumage only where there are pixels to show it; a crowded stage stays on the flat art.
    detail: opts.dense && starlingDetail(size) === 'full' ? 'mid' : starlingDetail(size),
  }));
  ctx.restore();
}

const SKY_FLOCK = 170;   // wing marks of the resting ribbon
const SKY_RESERVE = 250; // more that only show while a figure is flown, as if joining from beyond the horizon

/**
 * A fixed murmuration: the same faint flock drifts behind every stage, so it never distracts.
 * The first `count` marks are the resting ribbon; the reserve is laid along it too but stays unseen at rest.
 */
function buildMurmuration(count = SKY_FLOCK, reserve = SKY_RESERVE) {
  let seed = 0x51a7e11;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const pts = [];
  for (let i = 0; i < count + reserve; i++) {
    pts.push({
      u: Math.pow(rnd(), 0.72),
      g: (rnd() + rnd() + rnd() - 1.5) / 1.5,
      j: rnd() - 0.5,
      size: 1.6 + rnd() * 2.6,
      bucket: Math.floor(rnd() * 3),
      reserve: i >= count,
    });
  }
  // Flight traits come from a second stream, so the resting ribbon above keeps its exact layout.
  let seed2 = 0x9e3779b1;
  const rnd2 = () => ((seed2 = (Math.imul(seed2, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (const p of pts) {
    p.ph = rnd2() * TAU;                                  // wingbeat phase
    p.lag = rnd2();                                       // how wide it swings on the way in
    p.lat = (rnd2() + rnd2() + rnd2() - 1.5) / 1.5;       // where across a figure's stroke it flies
  }
  [...pts].sort((a, b) => a.u - b.u).forEach((p, i, all) => { p.rank = i / (all.length - 1); }); // order along the ribbon
  return pts;
}

// ── Murmuration figures ─────────────────────────────────────────────────────────────────────
// Now and then a big enough flock leaves its perches and flies one figure together. A figure is
// a few strokes in a unit frame (x and y in -1..1, y down) stretched over the whole stage, so its
// middle lies behind the board and its telling parts (wing tips, tail, rays, crest, points) in
// the open sky around it. Wing marks only ever pass behind the board; the birds keep clear of it.
export const MURMURATION_FIGURES = Object.freeze(['starling', 'infinity', 'star', 'wave', 'crown']);

// One switch for the whole effect: the faint flock in the sky and every figure. It is kept in the
// browser, so it holds across reloads, tabs and swarms. Anything but "off" (nothing stored yet,
// storage blocked) is on.
export const MURMURATION_KEY = 'starling:murmuration';
function murmurationStore() {
  try { return globalThis.localStorage || null; } catch { return null; }
}
function readMurmurationOn() {
  try { return murmurationStore()?.getItem(MURMURATION_KEY) !== 'off'; } catch { return true; }
}

/** Catmull-Rom through `pts`, `n` samples a span: a smooth run from a handful of points. */
function spline(pts, n = 6) {
  const out = [], last = pts.length - 1, at = i => pts[Math.max(0, Math.min(last, i))];
  for (let i = 0; i < last; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    for (let j = 0; j < n; j++) {
      const t = j / n, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map(d => 0.5 * (2 * p1[d] + (p2[d] - p0[d]) * t + (2 * p0[d] - 5 * p1[d] + 4 * p2[d] - p3[d]) * t2 + (3 * p1[d] - p0[d] - 3 * p2[d] + p3[d]) * t3)));
    }
  }
  out.push(pts[last]);
  return out;
}
/** Smooth runs joined end to end; each joint stays a sharp corner (a wing tip, a point of a crown). */
const runs = (...parts) => parts.flatMap((part, i) => spline(part).slice(i ? 1 : 0));
const mirrored = pts => pts.map(([x, y]) => [-x, y]).reverse();
/** A closed outline from its right half (top to bottom, clockwise): the left half is its mirror image. */
const symmetric = half => [...half, ...mirrored(half).slice(half[half.length - 1][0] ? 0 : 1, half[0][0] ? undefined : -1)];

/**
 * Stroke: { pts, closed, inward (marks band inside a closed outline, not astride the line),
 * half (band half-width in units of the frame's short side; number or f(0..1 along)), flow (px/s
 * along, signed), share (mark density), perch (false: no bird takes a place on it) }.
 * `lead` is where the lead flies, `keys` the places birds take first, `tilt` banks the figure.
 */
const FIGURES = {
  // One great bird seen from below, banking up the sky: pointed starling wings and a notched tail.
  starling() {
    const body = symmetric(runs(
      [[0, -1], [0.035, -0.95], [0.1, -0.87], [0.115, -0.77], [0.095, -0.68], [0.17, -0.61]],               // bill, head, shoulder
      [[0.17, -0.61], [0.34, -0.75], [0.55, -0.84], [0.77, -0.73], [0.92, -0.49], [0.99, -0.19]],           // leading edge
      [[0.99, -0.19], [0.88, -0.26], [0.74, -0.16], [0.58, -0.08], [0.4, -0.01], [0.23, 0.05], [0.12, 0.15]], // trailing edge
      [[0.12, 0.15], [0.09, 0.3], [0.1, 0.46], [0.17, 0.7], [0.27, 0.97]],                                  // flank, outer tail feather
      [[0.27, 0.97], [0.16, 0.86], [0.07, 0.76], [0, 0.7]],                                                 // fork
    ));
    const quills = [
      [[0.3, -0.53], [0.55, -0.58], [0.78, -0.47], [0.93, -0.29]],
      [[0.28, -0.3], [0.48, -0.32], [0.66, -0.27], [0.82, -0.3]],
      [[0.07, 0.42], [0.12, 0.62], [0.2, 0.86]],
    ];
    return {
      tilt: -0.12,
      lead: [0, -0.84],
      keys: [[0.99, -0.19], [-0.99, -0.19], [0.27, 0.97], [-0.27, 0.97], [0.55, -0.84], [-0.55, -0.84], [0, 0.7], [0.58, -0.08], [-0.58, -0.08]],
      strokes: [
        { pts: body, closed: true, inward: true, half: 0.2, flow: 22 },
        ...quills.flatMap(q => [spline(q), spline(mirrored(q))]).map(pts => ({ pts, half: 0.05, flow: 34, share: 0.55, perch: false })),
      ],
    };
  },
  // A lemniscate ribbon banking across the sky; its crossing passes behind the board.
  infinity() {
    const pts = [];
    for (let i = 0; i < 132; i++) {
      const a = (i / 132) * TAU, d = 1 + Math.sin(a) ** 2;
      pts.push([(0.98 * Math.cos(a)) / d, (2.55 * Math.sin(a) * Math.cos(a)) / d]);
    }
    return {
      tilt: -0.09,
      lead: [0.34, -0.72],
      keys: [[0.6, -0.9], [-0.6, -0.9], [0.98, 0], [-0.98, 0], [0.6, 0.9], [-0.6, 0.9]],
      // The ribbon shows its broad side where it banks round the lobes and its edge where it crosses.
      strokes: [{ pts, closed: true, half: f => 0.05 + 0.07 * Math.cos(f * TAU) ** 2, flow: 120, wob: 7 }],
    };
  },
  // A compass star: eight rays from behind the board, the swarm's goal at its heart.
  star() {
    const tips = [[0, -1], [0.735, -0.735], [1, 0], [0.735, 0.735], [0, 1], [-0.735, 0.735], [-1, 0], [-0.735, -0.735]];
    const hub = [[0.17, -0.4], [0.42, -0.17], [0.42, 0.17], [0.17, 0.4], [-0.17, 0.4], [-0.42, 0.17], [-0.42, -0.17], [-0.17, -0.4]];
    return {
      lead: [0, -1],
      keys: tips,
      strokes: [{ pts: tips.flatMap((tip, i) => [tip, hub[i]]), closed: true, inward: true, half: 0.2, flow: 26 }],
    };
  },
  // A cresting wave: it rises on the left, arches over the board and curls down the right, over a rolling swell.
  wave() {
    const crest = spline([[-1.15, 0.55], [-0.96, 0.42], [-0.82, 0.08], [-0.72, -0.36], [-0.5, -0.74], [-0.12, -0.92], [0.32, -0.9], [0.66, -0.72],
      [0.88, -0.4], [0.92, -0.06], [0.8, 0.16], [0.66, 0.1], [0.62, -0.1], [0.7, -0.22], [0.78, -0.14]], 8);
    const swell = [];
    for (let i = 0; i <= 60; i++) { const x = -1.15 + (i / 60) * 2.3; swell.push([x, 0.76 + 0.07 * Math.sin(x * 5.2 + 1)]); }
    return {
      lead: [-0.12, -0.92],
      keys: [[0.92, -0.06], [0.7, -0.22], [-0.82, 0.08], [0.5, -0.83], [-0.62, -0.58], [0, 0.72], [-0.6, 0.8], [0.6, 0.76]],
      strokes: [
        { pts: crest, half: f => 0.03 + 0.14 * Math.pow(1 - f, 1.3), flow: 150, share: 1.25, wob: 6 },
        { pts: swell, half: 0.045, flow: 90, share: 0.7, wob: 4 },
        { pts: spline([[0.56, -0.83], [0.82, -0.9], [1.04, -0.72]]), half: 0.06, flow: 170, share: 0.45, perch: false },  // spray off the crest
      ],
    };
  },
  // A crown about the board: five points above, a jewelled band beneath.
  crown() {
    const rim = symmetric([[0, -1], [0.19, -0.56], [0.4, -0.9], [0.6, -0.42], [0.97, -0.66], [0.86, 0.08], [0.8, 0.5], [0.76, 0.9], [0.4, 0.96], [0, 0.98]]);
    const arc = (y, dip, reach) => Array.from({ length: 25 }, (_, i) => { const x = -reach + (i / 24) * 2 * reach; return [x, y + dip * (1 - (x / reach) ** 2)]; });
    return {
      lead: [0, -1],
      keys: [[0.97, -0.66], [-0.97, -0.66], [0.4, -0.9], [-0.4, -0.9], [0, 0.76], [0.42, 0.75], [-0.42, 0.75], [0.8, 0.5], [-0.8, 0.5], [0.6, -0.42], [-0.6, -0.42]],
      strokes: [
        { pts: rim, closed: true, inward: true, half: 0.13, flow: 24 },
        { pts: arc(0.5, 0.06, 0.8), half: 0.03, flow: 30, share: 0.8, perch: false },    // top of the band
        { pts: arc(0.73, 0.04, 0.7), half: 0.035, flow: -30, share: 0.5 },                // jewels along it
      ],
    };
  },
};

/** A figure's stroke laid out on the stage: points by distance along it, and where its marks can be seen. */
function layStroke(def, toPx, unit, hidden) {
  const P = def.pts.map(toPx);
  if (def.closed) P.push(P[0]);
  const L = [0];
  let area = 0;
  for (let i = 1; i < P.length; i++) {
    L.push(L[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
    area += P[i - 1][0] * P[i][1] - P[i][0] * P[i - 1][1];
  }
  const total = L[L.length - 1] || 1;
  /** Point and unit tangent `len` px along; a closed stroke wraps. */
  const at = len => {
    const d = def.closed ? ((len % total) + total) % total : Math.max(0, Math.min(total, len));
    let lo = 0, hi = L.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (L[mid] <= d) lo = mid; else hi = mid; }
    const seg = L[hi] - L[lo], f = seg ? (d - L[lo]) / seg : 0;
    return {
      x: P[lo][0] + (P[hi][0] - P[lo][0]) * f, y: P[lo][1] + (P[hi][1] - P[lo][1]) * f,
      tx: seg ? (P[hi][0] - P[lo][0]) / seg : 1, ty: seg ? (P[hi][1] - P[lo][1]) / seg : 0,
    };
  };
  // Marks are dealt out over the visible spans only: one that dives behind the board comes out the far side.
  const spans = [];
  const steps = Math.max(2, Math.ceil(total / 5)), stepLen = total / steps;
  let seen = 0, open = -1;
  for (let i = 0; i <= steps; i++) {
    const q = at(i * stepLen), vis = !hidden(q.x, q.y);
    if (vis && open < 0) open = i;
    if (open >= 0 && (!vis || i === steps)) {
      const a = open * stepLen, b = (vis ? i : i - 1) * stepLen;
      if (b > a) { spans.push({ a, b, v0: seen }); seen += b - a; }
      open = -1;
    }
  }
  const lenAt = v => {
    for (const s of spans) if (v <= s.v0 + s.b - s.a) return s.a + (v - s.v0);
    return spans.length ? spans[spans.length - 1].b : 0;
  };
  const inSign = def.inward ? (area > 0 ? 1 : -1) : 0; // which side of the line is inside the outline
  const wide = typeof def.half === 'function' ? f => def.half(f) * unit : () => (def.half ?? 0.08) * unit;
  // Inside an outline the band of marks reaches at most to the middle of the part it is in, so a
  // narrow ray or tail feather fills right across and a broad wing keeps a band along its edge.
  let room = null;
  if (inSign) {
    const n = Math.max(8, Math.ceil(total / 12));
    room = new Float32Array(n + 1);
    for (let i = 0; i <= n; i++) {
      const q = at((i / n) * total), dx = -q.ty * inSign, dy = q.tx * inSign, ox = q.x + dx * 1.5, oy = q.y + dy * 1.5;
      let near = Infinity;
      for (let j = 1; j < P.length; j++) {
        const ex = P[j][0] - P[j - 1][0], ey = P[j][1] - P[j - 1][1], den = dx * ey - dy * ex;
        if (Math.abs(den) < 1e-9) continue;
        const ax = P[j - 1][0] - ox, ay = P[j - 1][1] - oy;
        const t = (ax * ey - ay * ex) / den, w = (ax * dy - ay * dx) / den;
        if (t > 0 && w >= 0 && w <= 1 && t < near) near = t;
      }
      room[i] = near;
    }
    // At a tip the cast misses the edge it stands on; let each place take the tightest room nearby.
    const raw = Float32Array.from(room);
    for (let i = 0; i <= n; i++) for (let j = -2; j <= 2; j++) room[i] = Math.min(room[i], raw[(i + j + n + 1) % (n + 1)]);
  }
  const half = room
    ? f => Math.min(wide(f), 0.47 * room[Math.max(0, Math.min(room.length - 1, Math.round(f * (room.length - 1))))])
    : wide;
  const flow = def.flow ?? 24;
  return {
    at, lenAt, spans, total, seen, half, flow, dir: flow < 0 ? -1 : 1, inSign, open: !def.closed,
    share: def.share ?? 1, perch: def.perch !== false, wob: def.wob ?? 5,
  };
}

/** Does the straight line a -> b cross the rectangle? (Liang-Barsky) */
function chordCrosses(a, b, r) {
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x - r.x], [dx, r.x + r.w - a.x], [-dy, a.y - r.y], [dy, r.y + r.h - a.y]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return true;
}

const IDLE_GESTURES = [
  { kind: 'blink', min: 3000, max: 7000, duration: 160 },
  { kind: 'glance', min: 8000, max: 14000, duration: 600 },
  { kind: 'ruffle', min: 20000, max: 40000, duration: 300 },
];
const IDLE_FRAME_MS = 80;

function createMicroLife(now, seed) {
  const rng = makeRng(Math.imul(seed + 1, 0x9e3779b1));
  return {
    rng,
    phase: rng() * TAU,
    gestures: IDLE_GESTURES.map(gesture => ({
      ...gesture,
      next: now + gesture.min + rng() * (gesture.max - gesture.min),
    })),
    current: null,
    canBreathe: false,
  };
}

function makeRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function mountFlockStage(canvas, callbacks = {}) {
  const ctx = canvas.getContext('2d');
  const nodes = new Map();
  const childNodes = new Map();
  const cardStates = new Map();
  const pulses = [];
  const ripples = [];
  let stalls = new Map();
  let historyCursor = null;
  const seenFirsts = new Set();
  const sparks = new Map();
  let nextFlockGestureAt = 0;
  const murmuration = buildMurmuration();
  const cells = []; // master-bar cells: animated tone (0..1 ink) and amber (0..1)

  let agents = [];
  let rawBoardCards = [];
  let stageEnded = false;
  // R11: the goal's file was accepted and nothing was worked on after: the ended board says so, not a count.
  let stageFinished = false;
  let boardLanes = LANES;
  let explicitSummary = null;
  let hiddenCards = 0;
  let hiddenOpen = 0;       // of those, still To do, Doing or Review
  let explicitAms = null;   // the room's AMS record (phase, topology, risks) when the snapshot has one
  let explicitHelpMetrics = null;
  let lastTodoSplit = null; // { topY, topH, helpY, helpH, taskCount, helpCount } for the horizontally split To do column
  let animatedMasterPct = null;
  let masterPctFrom = 0;
  let masterPctTarget = 0;
  let masterPctAt = 0;

  let selectedId = null;
  let hoveredId = null;
  let hoveredCardId = null;
  let hoveredChildKey = null;
  let hoveredBadgeId = null; // the bird whose ring badge is under the pointer
  let openQuestions = [];    // the room's unanswered help requests (see readOpenQuestions)
  let hoveredZone = null;   // a header counter under the pointer: 'stuck' or 'lane:<id>'
  let pointerPt = null;     // quiet pointer cue for nearby saccades (no extra repaints on move)
  let lastSocial = null;    // recent speaking bird { x, y, id, until } for peer gaze cues
  // Focus narrows the board to one thing (a bird, a card, a lane, a harness, or what is stuck);
  // every other card and tether recedes to DIM. { kind, key } or null.
  let focus = null;
  let stuckZone = null;     // where the rider's counter (warning cue and count) was last painted, for the pointer
  let queueZone = null;     // where the swarm's own queue counter (plain colour) was last painted
  let takeovers = new Set(); // 'agentId\ncardId' of work a peer is asked to take over from a bird out of capacity (R1)
  let amsZone = null;       // AMS phase capsule hit box (null while it is not painted)
  let pctZone = null;       // overall "77%" header figure hit box
  let doneFracZone = null;  // "✓ 5/10" header counter hit box
  let doneMoreZone = null;  // "+N" overflow pill under Done
  let hiddenMoreZone = null; // "+N" pill for cards past the board's cap
  let cellZones = [];       // master progress bar segments [{ x0, x1, y0, y1, cardId }]
  // Lanes are as wide as their cards need (see planLanes); they glide between plans with the cards.
  let lanesFrom = null;
  let lanesTo = null;
  let lanesAt = 0;
  const donePill = { n: 0, y: 0, alpha: 0 }; // "+N" under the Done stack: finished cards not shown
  let laneClock = 0;        // counts lane changes, so Done can show its latest arrivals without a seq
  let alive = true;
  let initialLoadDone = false;
  let rafId = null;
  let idleWakeTimer = null;
  let seedCounter = 1;
  let width = 900;
  let height = 680;
  let seenTimelineSeq = -1;
  let wires = []; // the lead stands on the board; everyone else perches on wires strung below it
  const media = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
  const reducedMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');

  // Murmuration: purposeful only — never flies on a random timer, only on meaningful state transitions
  // (human input micronudge, supervision/loop risk, AMS phase shift, new goal kickoff, or 100% completion)
  // plus `stage.murmurate`. All of it, and the sky's faint flock, stops while the switch is off
  // (`stage.murmuration`).
  let murmOn = readMurmurationOn();
  const MURMUR_MS = 7200;
  const MEANINGFUL_MURMUR_COOLDOWN_MS = 45000;
  const SUPERVISION_NUDGE_MS = 180000; // 3m gentle micronudge ONLY while human input or supervision alert stays unresolved
  const LIFT = 0.24;        // by this share of the flight every bird has left its perch and joined the figure
  const PEEL = 0.74;        // from here they peel off and fly home
  let murm = null;
  let murmTimer = null;
  let figureCursor = 0;
  let murmBaseline = null;  // baseline swarm signals from latest snapshot (null before initial load or during replay)
  let lastAutoMurmAt = -Infinity;
  let currentGoalKey = '';
  let replayHold = false;   // a point-in-time replay is on screen: nothing may move on its own
  let murmSeed = 0x2f6e2b1;
  const murmRnd = () => ((murmSeed = (Math.imul(murmSeed, 1664525) + 1013904223) >>> 0) / 4294967296);

  const HEAD_H = 62;
  const LANE_H = 27;
  const CARD_H = 38;
  const CARD_STEP = 44;
  const MAX_CARDS = 10;     // cards the board holds at once
  const DONE_SHOWN = 3;     // finished cards on show; the rest fold into "+N"
  const PILL_H = 18;
  const RAIL_W = 40;        // an empty lane: its stage disc and a 0
  const LANE_MAX_W = 280;   // widest a one-column lane gets; beyond this a card is mostly air
  const COL_MIN_W = 78;     // narrowest column worth giving a lane a second one for
  const COL_GAP = 6;
  const DIM = 0.35;

  const isCompact = () => agents.length > 8;
  let peerSize = 64; // fitted in computeAnchors so a big flock on a small screen still perches without piling up
  // A small flock gets real presence. Apply its reported model tier within each role's size.
  const birdSize = a => {
    const base = a?.isLead ? (isCompact() ? 44 : width < 640 ? 60 : 76) : peerSize;
    return base * modelSizeScale(a);
  };
  const chickFor = size => clamp(Math.round(size * (isCompact() ? 0.52 : 0.58)), 12, 38);
  const chickSize = () => chickFor(peerSize);

  function computeBoardRect() {
    const compact = isCompact();
    const maxW = Math.max(300, width - 40);
    const bw = Math.min(maxW, clamp(width * (compact ? 0.55 : 0.62), 420, 780));
    const bh = clamp(height * (compact ? 0.34 : 0.37), 232, 300);
    const bx = (width - bw) / 2;
    const by = clamp(height * 0.45 - bh / 2, 150, Math.max(150, height - bh - 190));
    return { x: bx, y: by, w: bw, h: bh };
  }

  function boardGeometry(br = computeBoardRect()) {
    const narrow = br.w < 420;
    const gap = narrow ? 4 : 6;
    const pad = narrow ? 6 : 8;
    const wellY = br.y + HEAD_H + 2;
    const wellH = br.h - HEAD_H - 2 - pad - (hiddenCards ? 17 : 0);
    return {
      br, narrow, gap, pad, wellY, wellH,
      inner: br.w - pad * 2 - gap * (boardLanes.length - 1),
      inset: narrow ? 4 : 7,                             // card edge to well edge
      cardTop: wellY + LANE_H,
      cardAvail: wellH - LANE_H - 6,
    };
  }

  /**
   * Where each lane sits for the cards it shows ({ todo, doing, review, done } counts):
   * [{ x, w, cols, cardW }]. A lane with nothing in it narrows to a rail (its disc and a 0) and
   * lends its width to the busy ones. A lane holding more cards than fit in one column gets a
   * second column instead of a pile. A lane never grows past what a card can use, so when only
   * one lane is busy the empty ones keep the room it cannot fill.
   */
  const isHelpTodoCard = cs => !stageEnded && cs.lane === 'todo' && Boolean(
    cs.workType || cs.source?.workType || cs.source?.source?.workType || (!cs.ownerId && (cs.badge === '?' || cs.waitingOn === 'input'))
  );

  function computeTodoSplit(g, taskCount = 0, helpCount = 0) {
    const splitGap = 6;
    const availH = Math.max(72, g.wellH - splitGap);
    const emptySubH = Math.min(Math.floor(availH * 0.44), Math.max(34, LANE_H + 8));
    let topH;
    if (taskCount === 0 && helpCount === 0) {
      topH = Math.round(availH * 0.54);
    } else if (taskCount > 0 && helpCount === 0) {
      topH = availH - emptySubH;
    } else if (taskCount === 0 && helpCount > 0) {
      topH = emptySubH;
    } else {
      const minBothH = Math.min(Math.floor(availH / 2), LANE_H + CARD_H + 8);
      const rawTop = Math.round(availH * (taskCount / (taskCount + helpCount)));
      topH = clamp(rawTop, minBothH, availH - minBothH);
    }
    const helpH = availH - topH;
    return { topY: g.wellY, topH, helpY: g.wellY + topH + splitGap, helpH, taskCount, helpCount };
  }

  function planLanes(g, shown, todoSplit = null) {
    const rowsFit = Math.max(1, Math.floor((g.cardAvail + CARD_STEP - CARD_H) / CARD_STEP));
    const need = boardLanes.map(l => {
      if (l.id === 'todo' && !stageEnded && todoSplit) {
        const topAvail = Math.max(0, todoSplit.topH - LANE_H - 6);
        const helpAvail = Math.max(0, todoSplit.helpH - LANE_H - 6);
        const rowsTop = Math.max(1, Math.floor((topAvail + CARD_STEP - CARD_H) / CARD_STEP));
        const rowsHelp = Math.max(1, Math.floor((helpAvail + CARD_STEP - CARD_H) / CARD_STEP));
        const needTop = todoSplit.taskCount > 0 ? Math.ceil(todoSplit.taskCount / rowsTop) : 0;
        const needHelp = todoSplit.helpCount > 0 ? Math.ceil(todoSplit.helpCount / rowsHelp) : 0;
        return Math.max(needTop, needHelp);
      }
      return shown[l.id] > 0 ? Math.ceil(shown[l.id] / rowsFit) : 0;
    });
    const empties = need.filter(n => !n).length;
    const rail = g.narrow ? 34 : RAIL_W;
    const units = () => need.reduce((a, n) => a + n, 0);
    let unit = g.inner / boardLanes.length;
    if (empties < boardLanes.length) {
      // More columns than the board has room for: the fullest lane gives one up and stacks tighter.
      while ((g.inner - empties * rail) / units() < COL_MIN_W && Math.max(...need) > 1) need[need.indexOf(Math.max(...need))]--;
      const availableUnit = (g.inner - empties * rail) / units();
      unit = stageEnded ? availableUnit : Math.min(LANE_MAX_W, availableUnit);
    }
    const spare = empties && empties < boardLanes.length ? (g.inner - units() * unit) / empties : unit;
    let x = g.br.x + g.pad;
    return boardLanes.map((l, i) => {
      const cols = Math.max(1, need[i]);
      const w = need[i] ? need[i] * unit : spare;
      const lane = { x, w, cols, cardW: Math.max(24, (w - g.inset * 2 - COL_GAP * (cols - 1)) / cols) };
      x += w + g.gap;
      return lane;
    });
  }

  /** The lanes as they stand this instant, part-way between two plans while they glide. */
  function lanesNow(now) {
    if (!lanesTo) return planLanes(boardGeometry(), {});
    if (!lanesAt) return lanesTo;
    const t = (now - lanesAt) / 420;
    if (t >= 1) {
      lanesAt = 0;
      return lanesTo;
    }
    const k = easeOutCubic(t);
    return lanesTo.map((to, i) => {
      const from = lanesFrom[i];
      return { ...to, x: from.x + (to.x - from.x) * k, w: from.w + (to.w - from.w) * k };
    });
  }

  function wireY(x, row = 0) {
    const w = wires[row] || wires[0];
    if (!w) return height - 100;
    const u = clamp((x - width / 2) / (width / 2), -1, 1);
    return w.mid - w.sag * u * u;
  }

  /**
   * The lead stands on the board. Peers share wires below it that sag towards the middle:
   * one wire while they fit comfortably, more rows (staggered) as the flock grows.
   */
  function computeAnchors(list, boardRect) {
    const out = new Map();
    wires = [];
    if (!list.length) return out;
    const leadIdx = list.findIndex(a => a.isLead);
    const lead = leadIdx >= 0 ? list[leadIdx] : null;
    const peers = lead ? list.filter((_, i) => i !== leadIdx) : [...list];
    const cx = width * 0.5;
    if (lead) out.set(lead.id, { x: cx, y: boardRect.y - birdSize(lead) * FEET + 1.5, row: -1 });
    if (!peers.length) return out;

    const compact = isCompact();
    const margin = clamp(width * 0.06, compact ? 30 : 60, 84);
    const usable = Math.max(60, width - margin * 2);
    // Keep clear of the dock and, below 900 px wide, of the harness filters that sit above it
    // (ui/swarm-ui.css #flock-badges: bottom 72 px up to 900 px wide, 108 px up to 620).
    const floor = height - (width <= 620 ? 152 : width <= 900 ? 118 : 86);
    const kidsOf = a => (Array.isArray(a.children) ? a.children.filter(c => c.state !== 'disconnected').length : 0);
    const kidTotal = peers.reduce((sum, p) => sum + kidsOf(p), 0);
    const scales = peers.map(modelSizeScale);
    const totalScale = scales.reduce((sum, scale) => sum + scale, 0);
    const maxScale = Math.max(...scales);
    // Largest bird that still fits the flock into the rows available below the board.
    const fit = size => {
      const largest = size * maxScale;
      const rowGap = largest + (size < 30 ? 22 : compact ? 30 : 42);
      const firstMid = Math.min(floor, boardRect.y + boardRect.h + (compact ? 58 : 78) + largest * FEET);
      const maxRows = Math.max(1, 1 + Math.floor((floor - firstMid) / rowGap));
      const kidsW = kidTotal * chickFor(size) * 0.9;
      const birdsW = size * totalScale + peers.length * (compact ? 8 : 40);
      return { size, rowGap, firstMid, maxRows, need: Math.ceil((birdsW + kidsW) / usable) };
    };
    const tries = (compact ? [36, 30, 24, 20] : [64, 54, 44, 36]).map(fit);
    const pick = tries.find(f => f.need <= f.maxRows) || tries[tries.length - 1];
    peerSize = pick.size;
    const { size, rowGap, firstMid, maxRows } = pick;
    const breath = compact ? 26 : 64;
    const comfyW = size * totalScale + peers.length * breath;
    const rows = Math.min(maxRows, Math.max(pick.need, Math.ceil(comfyW / usable)));
    const perRow = Math.ceil(peers.length / rows);
    const sag = clamp(width * 0.024, 10, 30);
    for (let r = 0; r < rows; r++) wires.push({ mid: firstMid + r * rowGap, sag: sag * (1 - r * 0.18) });

    // Each bird gets a slot as wide as itself plus its fledglings, so families never sit on a neighbour.
    const cs = chickSize();
    for (let r = 0; r < rows; r++) {
      const row = peers.slice(r * perRow, (r + 1) * perRow);
      if (!row.length) continue;
      const slots = row.map(p => birdSize(p) + breath + (kidsOf(p) ? kidsOf(p) * cs * 0.9 + 8 : 0));
      const natural = slots.reduce((a, b) => a + b, 0);
      // Small flocks spread to roughly the board's width; crowded rows shrink their slots to fit.
      const k = Math.min(1, usable / natural);
      const centres = [];
      let acc = 0;
      for (const w of slots) { centres.push(acc + (w * k) / 2); acc += w * k; }
      let span = centres[centres.length - 1] - centres[0];
      const edge = ((slots[0] + slots[slots.length - 1]) * k) / 2;
      const target = rows === 1 && !compact ? Math.min(usable - edge, boardRect.w + 90) : 0;
      const extra = row.length > 1 && span < target ? (target - span) / (row.length - 1) : 0;
      span += extra * (row.length - 1);
      const stagger = r % 2 === 1 && rows > 1 ? Math.min(size * 0.5, Math.max(0, (usable - natural * k) / 2)) : 0;
      // Centred on the birds themselves, so the row sits square under the board whatever the families.
      row.forEach((p, i) => {
        const x = cx - span / 2 + (centres[i] - centres[0]) + extra * i + stagger;
        out.set(p.id, { x, y: wireY(x, r) - birdSize(p) * FEET, row: r });
      });
    }
    return out;
  }

  /** Fledglings line up beside their parent on the same perch. */
  function childPerch(parentNode, idx, total) {
    const cs = chickSize();
    const size = birdSize(parentNode.agent);
    // Normally clear of the progress ring; in a dense flock, tucked in against the parent.
    const reach = isCompact() ? size * 0.5 + cs * 0.5 + 1 : size * 0.7 + cs * 0.5 + 5;
    const step = cs * 0.9;
    const roomLeft = parentNode.x - reach - Math.ceil(total / 2) * step > 14;
    const roomRight = parentNode.x + reach + Math.ceil(total / 2) * step < width - 14;
    let side = idx % 2 === 0 ? -1 : 1;
    let rank = Math.floor(idx / 2);
    if (!roomLeft && roomRight) { side = 1; rank = idx; }
    else if (!roomRight && roomLeft) { side = -1; rank = idx; }
    const x = clamp(parentNode.x + side * (reach + rank * step), 14, width - 14);
    const onWire = parentNode.row >= 0 && wires.length > 0;
    const perchY = onWire ? wireY(x, parentNode.row) : parentNode.y + size * FEET;
    return { x, y: perchY - cs * FEET };
  }

  function currentCardPos(cs, now) {
    if (!cs.moveAt) return { x: cs.targetX ?? cs.x ?? 0, y: cs.targetY ?? cs.y ?? 0 };
    const t = (now - cs.moveAt) / 420;
    if (t >= 1) {
      cs.moveAt = 0;
      cs.x = cs.targetX;
      cs.y = cs.targetY;
      cs.w = cs.targetW ?? cs.w;
      return { x: cs.x, y: cs.y };
    }
    const k = easeOutCubic(t);
    cs.x = cs.fromX + (cs.targetX - cs.fromX) * k;
    cs.y = cs.fromY + (cs.targetY - cs.fromY) * k;
    // A card changes width with its lane, on the same glide.
    if (cs.targetW !== undefined) cs.w = cs.fromW + (cs.targetW - cs.fromW) * k;
    return { x: cs.x, y: cs.y };
  }

  function currentCardProgress(cs, now) {
    if (!cs.progAt) return cs.targetProg ?? cs.progress ?? 0;
    const t = (now - cs.progAt) / 420;
    if (t >= 1) {
      cs.progAt = 0;
      cs.dispProg = cs.targetProg;
      return cs.dispProg;
    }
    const k = easeOutCubic(t);
    cs.dispProg = cs.fromProg + (cs.targetProg - cs.fromProg) * k;
    return cs.dispProg;
  }

  function currentMasterPct(now) {
    if (!masterPctAt) return masterPctTarget;
    const t = (now - masterPctAt) / 420;
    if (t >= 1) {
      masterPctAt = 0;
      animatedMasterPct = masterPctTarget;
      return masterPctTarget;
    }
    animatedMasterPct = masterPctFrom + (masterPctTarget - masterPctFrom) * easeOutCubic(t);
    return animatedMasterPct;
  }

  function layoutBoardCards(now = performance.now(), animateMove = true) {
    const g = boardGeometry();
    const snap = !animateMove || reducedMotion?.matches;
    const byLane = new Map(boardLanes.map(l => [l.id, []]));
    for (const cs of cardStates.values()) byLane.get(cs.lane)?.push(cs);
    // Inside a lane: a reply owed first, then what was sent back, then the latest touched. Boards
    // without a seq keep their own order, and Done its latest arrivals on top.
    const rank = cs => { const wait = cardWait(cs); return wait === 'input' ? 0 : wait === 'rework' ? 1 : 2; };
    for (const [laneId, list] of byLane) {
      list.sort((a, b) => rank(a) - rank(b)
        || (b.updatedSeq ?? -Infinity) - (a.updatedSeq ?? -Infinity)
        || (laneId === 'done' ? (b.laneSeq || 0) - (a.laneSeq || 0) : (a.order || 0) - (b.order || 0)));
    }

    // Done keeps its latest few on show; older ones fold into the "+N" pill (fewer when the well is short).
    const doneList = byLane.get('done');
    const rowsWithPill = Math.max(1, Math.floor((g.cardAvail - PILL_H - 4 + CARD_STEP - CARD_H) / CARD_STEP));
    const doneTotal = Math.max(doneList.length, Number(explicitSummary?.done) || 0); // the board may hold fewer cards than the room has finished
    const doneShown = doneTotal > DONE_SHOWN ? Math.min(DONE_SHOWN, rowsWithPill, doneList.length) : doneList.length;
    const todoAll = byLane.get('todo') || [];
    const todoTasks = stageEnded ? todoAll : todoAll.filter(cs => !isHelpTodoCard(cs));
    const todoHelps = stageEnded ? [] : todoAll.filter(isHelpTodoCard);
    const todoSplit = stageEnded ? null : computeTodoSplit(g, todoTasks.length, todoHelps.length);
    lastTodoSplit = todoSplit;

    const shownByLane = Object.fromEntries([...byLane].map(([lane, list]) => [lane, list.length]));
    const plan = planLanes(g, { ...shownByLane, done: doneShown }, todoSplit);
    if (!lanesTo || snap || lanesTo.length !== plan.length) {
      lanesFrom = plan;
      lanesAt = 0;
    } else if (plan.some((l, i) => Math.abs(l.x - lanesTo[i].x) > 0.5 || Math.abs(l.w - lanesTo[i].w) > 0.5)) {
      lanesFrom = lanesNow(now);
      lanesAt = now;
    }
    lanesTo = plan;

    const placeCardStack = (list, at, shown, topEdge, availH, hideTargetY = 0) => {
      const rows = Math.ceil(shown / at.cols);
      const stepY = rows * CARD_STEP > availH + 6
        ? Math.max(14, (availH - CARD_H) / Math.max(1, rows - 1))
        : CARD_STEP;
      list.forEach((cs, k) => {
        cs.hidden = k >= shown; // folded into the pill: it glides there and fades out
        const tx = cs.hidden ? at.x + at.w / 2 : at.x + g.inset + (k % at.cols) * (at.cardW + COL_GAP) + at.cardW / 2;
        const ty = cs.hidden ? hideTargetY : topEdge + Math.floor(k / at.cols) * stepY + CARD_H / 2;
        const tw = at.cardW;
        if (cs.x === undefined || snap) {
          cs.x = tx; cs.y = ty; cs.fromX = tx; cs.fromY = ty; cs.targetX = tx; cs.targetY = ty; cs.moveAt = 0;
          cs.w = tw; cs.fromW = tw; cs.targetW = tw;
        } else if (Math.hypot(tx - cs.targetX, ty - cs.targetY) > 1 || Math.abs(tw - cs.targetW) > 0.5) {
          const cur = currentCardPos(cs, now);
          cs.fromX = cur.x;
          cs.fromY = cur.y;
          cs.fromW = cs.w;
          cs.targetX = tx;
          cs.targetY = ty;
          cs.targetW = tw;
          cs.moveAt = now;
        }
        cs.h = CARD_H;
      });
      return { rows, stepY };
    };

    boardLanes.forEach((lane, laneIdx) => {
      const list = byLane.get(lane.id) || [];
      const at = plan[laneIdx];
      if (lane.id === 'todo' && todoSplit) {
        placeCardStack(todoTasks, at, todoTasks.length, todoSplit.topY + LANE_H, Math.max(CARD_H, todoSplit.topH - LANE_H - 6));
        placeCardStack(todoHelps, at, todoHelps.length, todoSplit.helpY + LANE_H, Math.max(CARD_H, todoSplit.helpH - LANE_H - 6));
        return;
      }
      const shown = lane.id === 'done' ? doneShown : list.length;
      const rows = Math.ceil(shown / at.cols);
      const stepY = rows * CARD_STEP > g.cardAvail + 6
        ? Math.max(14, (g.cardAvail - CARD_H) / Math.max(1, rows - 1))
        : CARD_STEP;
      if (lane.id === 'done') {
        donePill.n = doneTotal - doneShown;
        donePill.y = g.cardTop + rows * stepY + PILL_H / 2 - 1;
      }
      placeCardStack(list, at, shown, g.cardTop, g.cardAvail, donePill.y);
    });

    // A counter's focus ends when nothing is left to show for it.
    if (['stuck', 'rider', 'queue', 'lane'].includes(focus?.kind) && ![...cardStates.values()].some(cardInFocus)) setFocus(null);

    const sum = explicitSummary || computeSummaryFromCards([...cardStates.values()], stageEnded);
    if (stageEnded || animatedMasterPct === null || !animateMove || reducedMotion?.matches) {
      animatedMasterPct = sum.pct;
      masterPctFrom = sum.pct;
      masterPctTarget = sum.pct;
      masterPctAt = 0;
    } else if (Math.abs(sum.pct - masterPctTarget) >= 0.5) {
      masterPctFrom = currentMasterPct(now);
      masterPctTarget = sum.pct;
      masterPctAt = now;
    }

    // One master-bar cell per card, sorted furthest-along first so the bar fills from the left.
    const order = { done: 0, review: 1, doing: 2, todo: 3, closed: 4 };
    const stuckFirst = c => (cardNeedsAttention(c) ? 0 : 1);
    const sorted = [...cardStates.values()].sort((a, b) =>
      (order[a.lane] ?? 3) - (order[b.lane] ?? 3) || stuckFirst(a) - stuckFirst(b));
    cells.length = sorted.length;
    sorted.forEach((cs, i) => {
      const tone = boardLanes.find(l => l.id === cs.lane)?.tone ?? 0;
      const amber = cardNeedsAttention(cs) ? 1 : 0;
      const cell = cells[i] || (cells[i] = { tone, amber });
      cell.cardId = cs.id;
      cell.toTone = tone;
      cell.toAmber = amber;
      if (stageEnded || !animateMove || reducedMotion?.matches) { cell.tone = tone; cell.amber = amber; }
    });
  }

  function cellsSettling() {
    return cells.some(c => Math.abs(c.toTone - c.tone) > 0.004 || Math.abs(c.toAmber - c.amber) > 0.004);
  }

  function sampleMicroLife(life, now, allowMotion, { x, y, flip, isWorking, gliding, focusPt, socialPt }) {
    const pose = { blink: 0, look: isWorking ? 0.42 : 0.12, lookY: 0, flap: 0, tilt: 0, headPitch: 0, tailPitch: 0, breath: 0, hop: 0 };
    life.canBreathe = allowMotion && !isWorking && !stageEnded && !replayHold;
    if (!life.canBreathe) {
      life.current = null;
      return pose;
    }
    pose.breath = Math.sin(now / 4000 * TAU + life.phase);
    if (!life.current || now >= life.current.end) {
      life.current = null;
      const next = life.gestures.filter(gesture => gesture.next <= now && (gliding || gesture.kind !== 'ruffle'))
        .sort((a, b) => a.next - b.next)[0];
      if (next && now >= nextFlockGestureAt) {
        const target = socialPt || focusPt;
        life.current = {
          kind: next.kind, start: now, end: now + next.duration,
          look: target ? clamp((target.x - x) * flip / 130, -0.52, 0.62) : -0.23,
          lookY: target ? clamp((target.y - y) / 170, -0.34, 0.34) : 0,
        };
        next.next = now + next.min + life.rng() * (next.max - next.min);
        nextFlockGestureAt = now + 1000;
      }
    }
    const gesture = life.current;
    if (!gesture) return pose;
    const progress = (now - gesture.start) / (gesture.end - gesture.start);
    const envelope = Math.sin(progress * Math.PI) ** 2;
    if (gesture.kind === 'blink') pose.blink = envelope;
    if (gesture.kind === 'glance') {
      pose.look += gesture.look * envelope;
      pose.lookY = gesture.lookY * envelope;
      pose.headPitch = gesture.lookY * envelope * 0.5;
    }
    if (gesture.kind === 'ruffle') {
      pose.flap = envelope * 0.14;
      pose.tailPitch = Math.sin(progress * TAU * 2) * envelope * 0.2;
    }
    return pose;
  }

  function needsContinuousAnimation(now) {
    if (murm) return true;
    if (reducedMotion?.matches) return false;
    if (pulses.length > 0 || ripples.length > 0) return true;
    if (masterPctAt && now - masterPctAt < 440) return true;
    if (cellsSettling()) return true;
    if (lanesAt && now - lanesAt < 440) return true;
    if (Math.abs((donePill.n > 0 ? 1 : 0) - donePill.alpha) > 0.01) return true;
    for (const cs of cardStates.values()) {
      if (cs.moveAt && now - cs.moveAt < 440) return true;
      if (cs.progAt && now - cs.progAt < 440) return true;
      if (cs.alpha !== undefined && Math.abs(cardAlphaTarget(cs) - cs.alpha) > 0.01) return true;
    }
    if (sparks.size && !replayHold) return true;
    for (const n of nodes.values()) {
      if (n.slideAt) return true;
      if (n.life.current && n.life.current.end > now) return true;
    }
    for (const cn of childNodes.values()) {
      if (cn.slideAt) return true;
      if (cn.animateSpawn && now - cn.born < 520) return true;
      if (cn.life.current && cn.life.current.end > now) return true;
    }
    return false;
  }

  function scheduleNextMicroWakeup(now) {
    if (idleWakeTimer !== null) {
      clearTimeout(idleWakeTimer);
      idleWakeTimer = null;
    }
    if (!alive) return;
    let earliest = Infinity;
    for (const b of sparks.values()) {
      if (b.until > now) earliest = Math.min(earliest, b.until + 8);
    }
    if (reducedMotion?.matches && !replayHold) {
      const wallTime = Date.now();
      for (const node of nodes.values()) {
        for (const tick of node.ticks || []) {
          if (tick.time <= wallTime && tick.time + TICK_LIFETIME_MS > wallTime) {
            earliest = Math.min(earliest, now + tick.time + TICK_LIFETIME_MS - wallTime);
          }
        }
      }
    }
    if (!reducedMotion?.matches) {
      for (const node of [...nodes.values(), ...childNodes.values()]) {
        if (node.animatesState) earliest = Math.min(earliest, now + 40);
        if (!node.life.canBreathe) continue;
        earliest = Math.min(earliest, now + IDLE_FRAME_MS,
          ...node.life.gestures.map(gesture => Math.max(gesture.next, nextFlockGestureAt)));
      }
    }
    if (!Number.isFinite(earliest)) return;
    idleWakeTimer = setTimeout(() => {
      idleWakeTimer = null;
      requestPaint();
    }, Math.max(32, Math.ceil(earliest - now) + 2));
  }

  function requestPaint() {
    if (!alive || rafId !== null) return;
    if (idleWakeTimer !== null) {
      clearTimeout(idleWakeTimer);
      idleWakeTimer = null;
    }
    rafId = requestAnimationFrame(frame);
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    width = rect.width;
    height = rect.height;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    relayoutPositions();
    if (murm) {
      // A figure in flight is laid over the new stage. Places on the old one mean nothing here (a spot
      // that was clear may now be behind the board), so marks and birds are seated again from scratch.
      const laid = layFigure(murm.figure);
      if (laid) {
        Object.assign(murm, laid);
        castMarks(murm, false);
        if (!murm.still) {
          murm.flights = new Map();
          castFlights(murm, flockNow(performance.now()).map(b => ({ ...b, x: b.home.x, y: b.home.y, flying: false })));
        }
      } else murm = null;
    }
    requestPaint();
  }

  function placeFlock(now, isNew) {
    const br = computeBoardRect();
    const anchors = computeAnchors(agents, br);
    const liveChildKeys = new Set();
    for (const a of agents) {
      const anchor = anchors.get(a.id) || { x: width / 2, y: height / 2 };
      let n = nodes.get(a.id);
      if (!n) {
        n = { x: anchor.x, y: anchor.y, row: anchor.row ?? 0, agent: a, facingX: br.x + br.w / 2, life: createMicroLife(now, seedCounter++) };
        nodes.set(a.id, n);
      } else {
        // On a model change the bird shuffles along the wire to its new spot; on resize it snaps.
        const moved = Math.hypot(anchor.x - (n.toX ?? n.x), anchor.y - (n.toY ?? n.y)) > 0.5;
        if (moved && isNew && initialLoadDone && !reducedMotion?.matches) {
          n.fromX = n.x; n.fromY = n.y; n.slideAt = now;
        } else if (moved || !n.slideAt) {
          n.x = anchor.x; n.y = anchor.y; n.slideAt = 0;
        }
        n.toX = anchor.x;
        n.toY = anchor.y;
        n.row = anchor.row ?? 0;
        n.agent = a;
      }
      n.ticks = readActivity(a.ticks);
    }
    for (const a of agents) {
      const n = nodes.get(a.id);
      if (!n || !Array.isArray(a.children)) continue;
      const visibleKids = a.children.filter(c => c.state !== 'disconnected');
      visibleKids.forEach((c, idx) => {
        const ck = `${a.id}::${c.name}`;
        liveChildKeys.add(ck);
        const perch = childPerch({ x: n.toX ?? n.x, y: n.toY ?? n.y, row: n.row, agent: a }, idx, visibleKids.length);
        let cn = childNodes.get(ck);
        if (!cn) {
          if (!isNew) return;
          cn = {
            originX: n.x,
            originY: n.y,
            targetX: perch.x,
            targetY: perch.y,
            born: now,
            animateSpawn: initialLoadDone && !reducedMotion?.matches,
            child: c,
            parentId: a.id,
            variant: a.variant,
            life: createMicroLife(now, seedCounter++),
          };
          childNodes.set(ck, cn);
        } else {
          if (n.slideAt === now && !cn.animateSpawn) { cn.fromX = cn.targetX; cn.fromY = cn.targetY; cn.slideAt = now; }
          else if (!n.slideAt) cn.slideAt = 0;
          cn.targetX = perch.x;
          cn.targetY = perch.y;
          if (isNew) { cn.child = c; cn.variant = a.variant; }
        }
      });
    }
    return liveChildKeys;
  }

  function relayoutPositions() {
    placeFlock(performance.now(), false);
    layoutBoardCards(performance.now(), false);
  }

  function matchBoardCardForBeat(rawEv, fromAgent, toAgents, hasAuthoritativeBoardAt = false) {
    if (rawEv?.cardId && cardStates.has(rawEv.cardId)) return cardStates.get(rawEv.cardId);
    if (hasAuthoritativeBoardAt) return null;
    for (const t of toAgents) {
      for (const cs of cardStates.values()) if (cs.ownerId === t.id) return cs;
    }
    if (fromAgent) {
      for (const cs of cardStates.values()) if (cs.ownerId === fromAgent.id) return cs;
    }
    return cardStates.values().next().value || null;
  }

  function triggerVisualBeat(fromAgent, toAgents, rawEv, hasAuthoritativeBoardAt) {
    const now = performance.now();
    const beatKind = distillBeatKind(rawEv);
    const style = BEAT_STYLE[beatKind] || BEAT_STYLE.sync;
    const card = matchBoardCardForBeat(rawEv, fromAgent, toAgents, hasAuthoritativeBoardAt);

    // Only mutate the card heuristically when the caller did not supply point-in-time board state.
    if (card && !hasAuthoritativeBoardAt) {
      const laneOrder = { todo: 0, doing: 1, review: 2, done: 3 };
      const laneBefore = card.lane;
      if (rawEv?.targetLane && LANES.some(l => l.id === rawEv.targetLane)) {
        card.lane = rawEv.targetLane;
      } else if (!rawEv?.cardId && style.targetLane && LANES.some(l => l.id === style.targetLane)) {
        if ((laneOrder[style.targetLane] ?? 0) >= (laneOrder[card.lane] ?? 0)) {
          card.lane = style.targetLane;
        }
      }
      if (beatKind === 'claim' && fromAgent) card.ownerId = fromAgent.id;
      else if (beatKind === 'dispatch' && toAgents[0] && !card.ownerId) card.ownerId = toAgents[0].id;
      if (beatKind === 'help') card.badge = '?';
      else if (beatKind === 'finding') { card.badge = '!'; if (fromAgent) card.reviewerId = fromAgent.id; }
      else if (beatKind === 'fix') card.badge = null;
      else if (beatKind === 'verified') card.badge = '✓';
      else if (beatKind === 'handoff') card.badge = '⇄';
      // A beat that answers the wait ends it here too; the next snapshot says what the card waits on now.
      if ((beatKind === 'fix' || beatKind === 'verified' || beatKind === 'handoff') && cardNeedsAttention({ ...card, badge: null })) {
        card.waitingOn = null;
        card.awaitingId = null;
      }
      if (card.lane !== laneBefore) card.laneSeq = ++laneClock;
      const nextProg = inferCardProgress(card);
      card.fromProg = currentCardProgress(card, now);
      card.targetProg = nextProg;
      card.progress = nextProg;
      card.progAt = now;
      layoutBoardCards(now, true);
    }

    const speaker = fromAgent || toAgents[0];
    if (speaker) {
      const spNode = nodes.get(speaker.id);
      if (spNode && !reducedMotion?.matches) {
        lastSocial = { x: spNode.drawX ?? spNode.x, y: spNode.drawY ?? spNode.y, id: speaker.id, until: now + 2600 };
      }
    }

    const senderNode = fromAgent ? nodes.get(fromAgent.id) : null;
    const cardPt = card ? currentCardPos(card, now) : null;
    if (senderNode && cardPt) senderNode.facingX = cardPt.x;

    if (!reducedMotion?.matches) {
      if (cardPt && senderNode) {
        pulses.push({ fromId: fromAgent.id, toCardId: card.id, beatKind, variant: fromAgent.variant, born: now, duration: 620 });
        if (toAgents.length && (beatKind === 'dispatch' || beatKind === 'help' || beatKind === 'finding' || beatKind === 'handoff')) {
          for (const target of toAgents) {
            if (!target || target.id === fromAgent.id) continue;
            const tn = nodes.get(target.id);
            if (tn) tn.facingX = cardPt.x;
            pulses.push({ fromCardId: card.id, toId: target.id, beatKind, variant: fromAgent.variant, born: now + 300, duration: 620 });
          }
        }
      } else if (senderNode && toAgents.length) {
        for (const target of toAgents) {
          if (!target || target.id === fromAgent.id) continue;
          pulses.push({ fromId: fromAgent.id, toId: target.id, beatKind, variant: fromAgent.variant, born: now, duration: 780 });
        }
      }
      if (beatKind === 'help' && cardPt) {
        ripples.push({ x: cardPt.x, y: cardPt.y, tone: 'amber', born: now + 360, duration: 960, maxR: 84 });
      }
    }
    requestPaint();
  }

  function syncBoardCards(incomingBoard, animate = true, now = performance.now()) {
    const cards = Array.isArray(incomingBoard)
      ? incomingBoard
      : synthesizeFallbackBoard(agents, null);

    // Over the limit, finished work gives way first: what is still moving stays, then the latest done.
    let held = cards.filter(c => c && c.lane !== 'cancelled'); // a retired card has no lane to sit in
    if (held.length > MAX_CARDS) {
      const seq = c => finiteNumber(c.updatedSeq) ?? -1;
      const open = held.filter(c => c.lane !== 'done');
      const closed = held.filter(c => c.lane === 'done').map((c, i) => ({ c, i })).sort((a, b) => seq(b.c) - seq(a.c) || a.i - b.i).map(e => e.c);
      const keep = new Set([...open, ...closed].slice(0, MAX_CARDS));
      held = held.filter(c => keep.has(c));
    }
    const titles = held.map((c, idx) => shortCardTitle(c.title, `Slice ${idx + 1}`));
    const tags = assignCardTags(held, titles);

    const liveCardIds = new Set();
    held.forEach((c, idx) => {
      const cid = String(c.id || c.title || idx);
      liveCardIds.add(cid);
      const lane = boardLanes.some(l => l.id === c.lane) ? c.lane : stageEnded ? 'closed' : 'todo';
      // A board that says nothing about badges has its Done cards read as accepted. One that says
      // `badge: null` means it: the card sits in Done with no acceptance on record (a replay frame
      // from before the verdict), so no ✓ is drawn, shown on hover or handed to the host.
      const badge = lane === 'closed' ? null : c.badge !== undefined ? (c.badge || null) : (lane === 'done' ? '✓' : null);
      const prog = inferCardProgress({ ...c, lane, badge });
      const title = titles[idx];
      const tag = tags[idx];
      // The shared card contract. Every field may be missing: the card is then read from its badge.
      const contract = {
        workType: hasText(c.workType) ? c.workType : null,
        label: plainText(c.label).replace(/\s+/g, ' ').trim(),
        thread: c.thread ? String(c.thread) : '',
        closedAs: lane === 'closed' ? c.closedAs : null,
        waitingOn: ['input', 'review', 'rework', 'merge'].includes(c.waitingOn) ? c.waitingOn : null,
        awaitingId: c.awaitingId || null,
        // R12: the card holds a report on a request, waiting to be read by the one who asked (no verdict is owed).
        reported: Boolean(c.replay?.report),
        // R12: the birds the lead sent a note to at once. Such a card has no single owner and is not unowned.
        sentTo: Array.isArray(c.sentTo) ? c.sentTo.filter(hasText) : [],
        reworkCount: wholeCount(c.reworkCount),
        hasDeliverable: Boolean(c.hasDeliverable),
        updatedSeq: finiteNumber(c.updatedSeq),
        // AMS proof record, all optional: who judged, what was tried and objected to, how it was
        // checked. Read by type, never converted: a malformed value is an unknown one.
        judgedBy: hasText(c.judgedBy) ? c.judgedBy : null,
        candidates: Array.isArray(c.candidates) ? c.candidates : null,
        objections: Array.isArray(c.objections) ? c.objections : null,
        counterfactuals: wholeCount(c.counterfactuals),
        ideaBasinRisk: c.ideaBasinRisk === true,
        order: idx,
        source: c,
      };

      let existing = cardStates.get(cid);
      if (!existing) {
        existing = {
          id: cid,
          title,
          tag,
          lane,
          progress: prog,
          dispProg: prog,
          fromProg: prog,
          targetProg: prog,
          progAt: 0,
          ownerId: c.ownerId || null,
          reviewerId: c.reviewerId || null,
          badge,
          laneSeq: ++laneClock,
          ...contract,
        };
        cardStates.set(cid, existing);
      } else {
        const curProg = currentCardProgress(existing, now);
        if (existing.lane !== lane) existing.laneSeq = ++laneClock;
        Object.assign(existing, contract);
        existing.title = title;
        existing.tag = tag;
        existing.lane = lane;
        existing.ownerId = c.ownerId !== undefined ? c.ownerId : existing.ownerId;
        existing.reviewerId = c.reviewerId !== undefined ? c.reviewerId : existing.reviewerId;
        existing.badge = badge;
        existing.progress = prog;
        if (!animate || reducedMotion?.matches) {
          existing.dispProg = prog;
          existing.fromProg = prog;
          existing.targetProg = prog;
          existing.progAt = 0;
        } else if (Math.abs(prog - existing.targetProg) >= 1) {
          existing.fromProg = curProg;
          existing.targetProg = prog;
          existing.progAt = now;
        }
      }
    });
    for (const k of [...cardStates.keys()]) {
      if (!liveCardIds.has(k)) cardStates.delete(k);
    }
    if (focus?.kind === 'card' && !cardStates.has(focus.key)) setFocus(null);
    layoutBoardCards(now, animate && initialLoadDone);
  }

  function setSnapshot(model, { timelineEvent = null, resetEdges = false, replay = false } = {}) {
    const now = performance.now();
    // R14 item 6: a bird whose launch failed is inactive and is still drawn: it is shown as failed, with why.
    agents = (Array.isArray(model?.agents) ? model.agents : [])
      .filter(agent => agent && (!['inactive', 'disconnected'].includes(agent.state) || (!replay && launchFailed(agent)) ||
        (Array.isArray(model?.stalls) && model.stalls.some(stall => !replay &&
          (stall?.agentId === agent.id || stall?.parentId === agent.id)))));
    historyCursor = replay ? Number(timelineEvent?.seq) : null;
    stalls = new Map((replay || !Array.isArray(model?.stalls) ? [] : model.stalls)
      .filter(stall => stall?.agentId != null).map(stall => [stall.agentId, stall]));
    if (resetEdges || replay) sparks.clear();
    if (resetEdges) seenFirsts.clear();
    for (const agent of agents) {
      for (const first of readActivity(agent.firsts).reverse()) {
        if (!replay && seenFirsts.has(first.id)) continue;
        if (!replay) seenFirsts.add(first.id);
        if ((!replay && !resetEdges && Math.abs(Date.now() - first.time) < FIRST_DELIVERY_WINDOW_MS) ||
          (replay && Number(first.id) > (timelineEvent.previousSeq ?? historyCursor - 1) && Number(first.id) <= historyCursor)) {
          sparks.set(agent.id, { label: firstLabel(first.kind), until: now + FIRST_LIFETIME_MS });
        }
      }
    }
    const wasEnded = stageEnded;
    stageEnded = !replay && model?.lifecycle?.state === 'ended';
    stageFinished = stageEnded && model?.endSummary?.finished === true;
    boardLanes = stageEnded ? SETTLED_LANES : LANES;

    const effectiveRoom = replay ? timelineEvent?.room : (timelineEvent?.room ?? model?.room);
    openQuestions = stageEnded ? [] : readOpenQuestions(effectiveRoom);
    currentGoalKey = isRecord(effectiveRoom)
      ? plainText(effectiveRoom.goal).trim().split(/\r?\n/)[0].trim().replace(/^[-*#>\s]+/, '').replace(/\s+/g, ' ').toLowerCase()
      : '';

    // Prefer authoritative point-in-time boardAt on the timeline event, otherwise model.board (including explicit []).
    const hasBoardAt = Array.isArray(timelineEvent?.boardAt);
    const hasExplicitBoard = hasBoardAt || Array.isArray(model?.board);
    rawBoardCards = hasBoardAt
      ? timelineEvent.boardAt
      : Array.isArray(model?.board)
        ? model.board
        : stageEnded ? [] : synthesizeFallbackBoard(agents, effectiveRoom);

    explicitSummary = timelineEvent?.summary || model?.summary || null;
    takeovers = new Set((replay || !Array.isArray(model?.work?.requests) ? [] : model.work.requests)
      .filter(item => isRecord(item) && isRecord(item.takeover) && !item.takeover.endedAt && item.state !== 'done')
      .map(item => `${item.takeover.agentId}\n${item.takeover.cardId}`));
    hiddenCards = replay ? 0 : wholeCount(model?.hidden?.count);
    hiddenOpen = replay ? 0 : Math.min(hiddenCards, wholeCount(model?.hidden?.open));
    explicitAms = stageEnded ? null : (timelineEvent?.ams ?? model?.ams ?? null);
    explicitHelpMetrics = stageEnded || replay ? null : (model?.work?.helpMetrics || null);

    // Unassigned open help items in model.work.requests also sit in the bottom Help half of To do.
    if (!stageEnded && !replay && !hasBoardAt && Array.isArray(model?.work?.requests)) {
      const existingIds = new Set(rawBoardCards.map(c => String(c?.id || '')));
      const openHelps = model.work.requests.filter(r =>
        r && r.type === 'help' && r.state !== 'done' && !r.assignedTo && !(r.ask && r.ask.acceptedAt) && !existingIds.has(`work-${r.id}`)
      );
      if (openHelps.length) {
        rawBoardCards = [
          ...openHelps.map(r => ({
            id: `work-${r.id}`,
            workType: 'help',
            lane: 'todo',
            badge: '?',
            ownerId: null,
            requestedBy: r.requestedBy || null,
            thread: r.thread || '',
            title: plainText(r.title || r.body || 'Help'),
            label: `Help · @${plainText(r.requestedBy || 'peer')}`,
          })),
          ...rawBoardCards,
        ];
      }
    }

    if (resetEdges || stageEnded) {
      pulses.length = 0;
      ripples.length = 0;
      seenTimelineSeq = -1;
    }

    syncBoardCards(rawBoardCards, !resetEdges && wasEnded === stageEnded, now);

    const liveIds = new Set(agents.map(a => a.id));
    for (const id of [...nodes.keys()]) if (!liveIds.has(id)) nodes.delete(id);
    const liveChildKeys = placeFlock(now, true);
    for (const ck of [...childNodes.keys()]) if (!liveChildKeys.has(ck)) childNodes.delete(ck);
    if (focus?.kind === 'agent' && !nodes.has(focus.key)) setFocus(null); // the bird it followed has left

    if (!stageEnded && timelineEvent && timelineEvent.seq !== seenTimelineSeq) {
      seenTimelineSeq = timelineEvent.seq;
      const sender = timelineEvent.fromId
        ? agents.find(a => a.id === timelineEvent.fromId || a.name === timelineEvent.fromName)
        : null;
      const hasExplicitTo = Array.isArray(timelineEvent.toIds);
      const recipients = (timelineEvent.toIds || [])
        .map(id => agents.find(a => a.id === id || a.name === id))
        .filter(Boolean);
      if (sender || recipients.length > 0) {
        triggerVisualBeat(
          sender,
          hasExplicitTo ? recipients : agents.filter(a => a.id !== sender?.id),
          timelineEvent,
          hasExplicitBoard,
        );
      }
    }

    syncMurmuration({ replay: replay === true || stageEnded, resetEdges: Boolean(resetEdges) });
    initialLoadDone = true;
    requestPaint();
  }

  const SLIDE_MS = 420;

  /** Advance birds that are shuffling to a new perch. */
  function settleNodes(now) {
    for (const n of nodes.values()) {
      if (!n.slideAt) continue;
      const u = (now - n.slideAt) / SLIDE_MS;
      if (u >= 1) { n.x = n.toX; n.y = n.toY; n.slideAt = 0; continue; }
      const k = easeOutCubic(Math.max(0, u));
      n.x = n.fromX + (n.toX - n.fromX) * k;
      n.y = n.fromY + (n.toY - n.fromY) * k - Math.sin(Math.max(0, u) * Math.PI) * 5;
    }
  }

  function childPosition(cn, now) {
    if (cn.slideAt && !cn.animateSpawn) {
      const u = (now - cn.slideAt) / SLIDE_MS;
      if (u >= 1) cn.slideAt = 0;
      else {
        const k = easeOutCubic(Math.max(0, u));
        return { x: cn.fromX + (cn.targetX - cn.fromX) * k, y: cn.fromY + (cn.targetY - cn.fromY) * k };
      }
    }
    if (!cn.animateSpawn) return { x: cn.targetX, y: cn.targetY };
    const t = (now - cn.born) / 520;
    if (t >= 1) {
      cn.animateSpawn = false;
      return { x: cn.targetX, y: cn.targetY };
    }
    const k = easeOutCubic(t);
    return {
      x: cn.originX + (cn.targetX - cn.originX) * k,
      y: cn.originY + (cn.targetY - cn.originY) * k - Math.sin(t * Math.PI) * 14,
    };
  }

  function findOpenQuestionForBird(id, agent, activeCard = null) {
    if (!openQuestions.length) return null;
    const keys = new Set(
      [
        plainText(id),
        plainText(id).split('/').pop(),
        plainText(agent?.name),
        agentCleanName(agent),
        plainText(agent?.handle),
      ]
        .map(v => v.trim().replace(/^@/, '').replace(/^room\//i, '').toLowerCase())
        .filter(Boolean),
    );
    if (!keys.size) return null;
    const matches = openQuestions.filter(q => keys.has(q.from) || keys.has(q.from.replace(/^room\//i, '')));
    if (!matches.length) return null;
    const cardThread = plainText(activeCard?.thread).trim().replace(/^#/, '').toLowerCase();
    if (cardThread) {
      const exactWithQuestion = matches.find(q => q.thread.toLowerCase() === cardThread && q.question);
      if (exactWithQuestion) return exactWithQuestion;
      const exact = matches.find(q => q.thread.toLowerCase() === cardThread);
      if (exact) return exact;
    }
    return matches.find(q => q.question) || matches[0];
  }

  // Errored, never started, stalled, or out of weekly quota: the bird sits grounded on its wire.
  function isGrounded(agent) {
    return agent.state === 'error' || launchFailed(agent) || stalls.has(agent.id) || (historyCursor === null && weeklyCapacity(agent.capacity).exhausted);
  }

  function birdState(id, agent, card) {
    if (isGrounded(agent)) return 'grounded';
    if (agent.state === 'blocked' || cardWait(card) === 'input') return 'asking';
    // R12: a report on a request waits to be read by the one who asked; no verdict is owed, so that bird is not reviewing.
    if (card?.lane === 'review' && card.reviewerId === id && !card.reported) return 'reviewing';
    const activeChild = Array.isArray(agent.children) && agent.children.some(child => child?.state === 'active' || child?.state === 'launching');
    if (!stageEnded && (agent.state === 'active' || agent.state === 'launching' || activeChild)) return 'working';
    if (cardWait(card) === 'rework') return 'rework';
    if (!card && [...cardStates.values()].some(done => done.lane === 'done' &&
      [done.ownerId, done.reviewerId, done.judgedBy].includes(id))) return 'done';
    return 'gliding';
  }

  function findChildStall(node) {
    const child = node.child;
    const direct = stalls.get(child?.id);
    if (direct) return direct;
    return [...stalls.values()].find(stall => stall.kind === 'fledgling' &&
      stall.parentId === node.parentId && stall.name === child?.name);
  }

  function computeBirdMark(id, node, now) {
    if (!node || (node.pose && node.pose.grounded < 0.2)) return null;
    const agent = node.agent;
    const card = findActiveCardForBird(id, agent);
    const state = birdState(id, agent, card);
    const x = node.drawX ?? node.x;
    const y = node.drawY ?? node.y;
    const size = birdSize(agent);
    const r = size * 0.61;
    if (state === 'asking') return { kind: state, x, y, r, ring: true, emoji: CUE.asking };
    if (state === 'grounded' && stalls.has(id) && agent.state !== 'error') return { kind: state, x, y, r, ring: true, stalled: true };
    if (state === 'reviewing') {
      const target = card.hidden ? null : currentCardPos(card, now);
      return { kind: state, x, y, r, target, emoji: CUE.reviewing };
    }
    // A bird in error and a bird that never started carry the red "×".
    if (state === 'rework' || state === 'done' || (state === 'grounded' && (agent.state === 'error' || launchFailed(agent)))) {
      return { kind: state, x: x + size * 0.44, y: y - size * 0.42, r: 9, emoji: state === 'rework' ? CUE.attention : '' };
    }
    if (state === 'working') return { kind: state, x, y, r, ...toolCue(agent) };
    if (state === 'grounded') return { kind: state, x, y, r, silent: true };
    return null;
  }

  function hitTest(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    const now = performance.now();

    // Give visible state marks priority over overlapping bird bodies.
    const nodeList = [...nodes.entries()];
    for (let i = nodeList.length - 1; i >= 0; i--) {
      const [id, n] = nodeList[i];
      const mark = computeBirdMark(id, n, now);
      if (!mark) continue;
      const distance = Math.hypot(mx - mark.x, my - mark.y);
      const hit = mark.ring ? Math.abs(distance - mark.r) <= 5
        : !mark.silent && (mark.kind === 'rework' || mark.kind === 'done' || mark.kind === 'grounded') && distance <= mark.r + 4;
      if (hit) return { agentId: id, cardId: null, childKey: null, badge: mark.kind, x: mark.x, y: mark.y };
    }
    // Pass 2: check adult bird bodies in reverse paint order.
    for (let i = nodeList.length - 1; i >= 0; i--) {
      const [id, n] = nodeList[i];
      const x = n.drawX ?? n.x, y = n.drawY ?? n.y;
      const radius = birdSize(n.agent) * 0.62;
      const seedHit = !replayHold && Math.abs(mx - x) <= 23 && Math.abs(my - foodY(n, y)) <= 6;
      if (Math.hypot(mx - x, my - y) <= radius || seedHit) {
        const mark = computeBirdMark(id, n, now);
        return { agentId: id, cardId: null, childKey: null, badge: mark?.kind ?? null, x, y, zone: seedHit && Math.hypot(mx - x, my - y) > radius ? 'seeds' : null };
      }
    }
    const childList = [...childNodes.entries()];
    for (let i = childList.length - 1; i >= 0; i--) {
      const [ck, cn] = childList[i];
      const pt = cn.drawX === undefined ? childPosition(cn, now) : { x: cn.drawX, y: cn.drawY };
      if (Math.hypot(mx - pt.x, my - pt.y) <= chickSize() * 0.62) return { agentId: cn.parentId, cardId: null, childKey: ck, x: pt.x, y: pt.y };
    }
    let hitCard = null;
    for (const [cid, cs] of cardStates.entries()) {
      if (cs.hidden) continue;
      const pt = currentCardPos(cs, now);
      const hw = (cs.w || 80) / 2;
      const hh = (cs.h || CARD_H) / 2;
      if (mx >= pt.x - hw && mx <= pt.x + hw && my >= pt.y - hh && my <= pt.y + hh) {
        // A card answers for its owner, or for its reviewer while nobody owns it.
        hitCard = { agentId: cs.ownerId || cs.reviewerId || null, cardId: cid, childKey: null, x: pt.x, y: pt.y }; // last drawn wins
      }
    }
    if (hitCard) return hitCard;
    // Board header & lane zones: every counter, bar segment, lane header (even empty!), and "+N" pill explains itself on hover.
    let zone = null;
    if (stuckZone && mx >= stuckZone.x0 && mx <= stuckZone.x1 && my >= stuckZone.y0 && my <= stuckZone.y1) zone = 'stuck';
    else if (queueZone && mx >= queueZone.x0 && mx <= queueZone.x1 && my >= queueZone.y0 && my <= queueZone.y1) zone = 'queue';
    else if (amsZone && mx >= amsZone.x0 && mx <= amsZone.x1 && my >= amsZone.y0 && my <= amsZone.y1) zone = 'ams';
    else if (pctZone && mx >= pctZone.x0 && mx <= pctZone.x1 && my >= pctZone.y0 && my <= pctZone.y1) zone = 'pct';
    else if (doneFracZone && mx >= doneFracZone.x0 && mx <= doneFracZone.x1 && my >= doneFracZone.y0 && my <= doneFracZone.y1) zone = 'done-frac';
    else if (doneMoreZone && mx >= doneMoreZone.x0 && mx <= doneMoreZone.x1 && my >= doneMoreZone.y0 && my <= doneMoreZone.y1) zone = 'done-more';
    else if (hiddenMoreZone && mx >= hiddenMoreZone.x0 && mx <= hiddenMoreZone.x1 && my >= hiddenMoreZone.y0 && my <= hiddenMoreZone.y1) zone = 'hidden-more';
    if (!zone && cellZones.length) {
      const cz = cellZones.find(c => mx >= c.x0 && mx <= c.x1 && my >= c.y0 && my <= c.y1);
      if (cz && cz.cardId) zone = `cell:${cz.cardId}`;
    }
    const g = boardGeometry();
    if (!zone) {
      const lanes = lanesNow(now);
      const li = lanes.findIndex(l => mx >= l.x && mx <= l.x + l.w);
      if (li === 0 && !stageEnded) {
        const split = lastTodoSplit || computeTodoSplit(g, 0, 0);
        if (my >= split.topY && my <= split.topY + LANE_H) zone = 'lane:todo';
        else if (my >= split.helpY && my <= split.helpY + LANE_H) zone = 'lane:help';
      } else if (li >= 0 && my >= g.wellY && my <= g.wellY + LANE_H) {
        zone = `lane:${boardLanes[li].id}`;
      }
    }
    return { agentId: null, cardId: null, childKey: null, x: mx, y: my, zone };
  }

  const sameFocus = (a, b) => (a && b ? a.kind === b.kind && a.key === b.key : !a && !b);
  const FOCUS_FIELD = { agent: 'agentId', card: 'cardId', lane: 'lane', variant: 'variant' };
  const describeFocus = f => (!f ? null : ['stuck', 'rider', 'queue'].includes(f.kind) ? { [f.kind]: true } : { [FOCUS_FIELD[f.kind]]: f.key });

  function parseFocus(what) {
    if (!what || typeof what !== 'object') return null;
    if (what.cardId != null && cardStates.has(String(what.cardId))) return { kind: 'card', key: String(what.cardId) };
    if (what.agentId != null && nodes.has(what.agentId)) return { kind: 'agent', key: what.agentId };
    if (what.lane === 'help' || boardLanes.some(l => l.id === what.lane)) return { kind: 'lane', key: what.lane };
    if (VARIANTS.includes(what.variant)) return { kind: 'variant', key: what.variant };
    if (what.stuck) return { kind: 'stuck', key: true };
    if (what.rider) return { kind: 'rider', key: true };
    if (what.queue) return { kind: 'queue', key: true };
    return null;
  }

  function setFocus(next) {
    if (sameFocus(focus, next)) return;
    focus = next;
    callbacks.onFocus?.(describeFocus(focus));
    requestPaint();
  }

  /** Whether a card belongs to what the board is narrowed to. With no focus, every card does. */
  function cardInFocus(cs) {
    if (!focus) return true;
    if (focus.kind === 'card') return cs.id === focus.key;
    if (focus.kind === 'lane') {
      if (focus.key === 'help') return isHelpTodoCard(cs);
      if (focus.key === 'todo' && !stageEnded) return cs.lane === 'todo' && !isHelpTodoCard(cs);
      return cs.lane === focus.key;
    }
    if (focus.kind === 'stuck') return cardNeedsAttention(cs);
    if (focus.kind === 'rider') return cardNeedsRider(cs);
    if (focus.kind === 'queue') return Boolean(swarmWait(cs));
    const birds = [cs.ownerId, cs.reviewerId, cs.awaitingId].filter(Boolean);
    if (focus.kind === 'agent') return birds.includes(focus.key);
    return birds.some(id => nodes.get(id)?.agent?.variant === focus.key);
  }

  function cardAlphaTarget(cs) {
    return cs.hidden ? 0 : cs.id === hoveredCardId || cardInFocus(cs) ? 1 : DIM;
  }

  /** What a card click hands the host: the card as the board shows it now, and its thread. */
  function cardMeta(cs, x, y) {
    const card = { ...cs.source, id: cs.id, lane: cs.lane, badge: cs.badge, ownerId: cs.ownerId, reviewerId: cs.reviewerId, progress: cs.progress };
    return { x, y, cardId: cs.id, thread: cs.thread || '', card };
  }

  const isInteractiveZone = z => {
    if (!z) return false;
    if (z === 'stuck' || z === 'queue' || z === 'done-more' || z.startsWith('cell:')) return true;
    if (z.startsWith('lane:')) {
      const lid = z.slice(5);
      if (lid === 'help') return [...cardStates.values()].some(isHelpTodoCard);
      if (lid === 'todo' && !stageEnded) return [...cardStates.values()].some(cs => cs.lane === 'todo' && !isHelpTodoCard(cs));
      return [...cardStates.values()].some(cs => cs.lane === lid);
    }
    return false;
  };

  const onMouseMove = e => {
    const hit = hitTest(e.clientX, e.clientY);
    const zone = hit.zone || null;
    const badgeHit = hit.badge ? hit.agentId : null;
    if (
      hit.agentId !== hoveredId ||
      hit.cardId !== hoveredCardId ||
      hit.childKey !== hoveredChildKey ||
      badgeHit !== hoveredBadgeId ||
      zone !== hoveredZone
    ) {
      hoveredId = hit.agentId;
      hoveredCardId = hit.cardId;
      hoveredChildKey = hit.childKey;
      hoveredBadgeId = badgeHit;
      hoveredZone = zone;
      canvas.style.cursor = (hit.agentId || hit.cardId || isInteractiveZone(zone)) ? 'pointer' : 'default';
      requestPaint();
    }
  };

  const onMouseLeave = () => {
    if (hoveredId || hoveredCardId || hoveredChildKey || hoveredBadgeId || hoveredZone) {
      hoveredId = null;
      hoveredCardId = null;
      hoveredChildKey = null;
      hoveredBadgeId = null;
      hoveredZone = null;
      requestPaint();
    }
  };

  const onClick = e => {
    const hit = hitTest(e.clientX, e.clientY);
    if (e.pointerType === 'touch') {
      hoveredId = hit.agentId;
      hoveredChildKey = hit.childKey;
      hoveredCardId = hit.cardId;
      hoveredBadgeId = hit.badge ? hit.agentId : null;
      hoveredZone = hit.zone || null;
    }
    if (hit.zone) {
      if (hit.zone.startsWith('cell:')) {
        const cid = hit.zone.slice(5);
        const cs = cardStates.get(cid);
        if (cs) {
          const aid = cs.ownerId || cs.reviewerId || null;
          selectedId = aid;
          setFocus({ kind: 'card', key: cs.id });
          callbacks.onSelect?.(aid, cardMeta(cs, hit.x, hit.y));
          requestPaint();
        }
        return;
      }
      if (hit.zone === 'done-more') {
        const next = { kind: 'lane', key: 'done' };
        setFocus(sameFocus(focus, next) ? null : next);
        return;
      }
      if (hit.zone === 'stuck' || hit.zone === 'queue') {
        const next = { kind: hit.zone === 'stuck' ? 'rider' : 'queue', key: true };
        setFocus(sameFocus(focus, next) ? null : next);
        return;
      }
      if (hit.zone.startsWith('lane:')) {
        const lid = hit.zone.slice(5);
        const hasCards = lid === 'help'
          ? [...cardStates.values()].some(isHelpTodoCard)
          : lid === 'todo' && !stageEnded
            ? [...cardStates.values()].some(cs => cs.lane === 'todo' && !isHelpTodoCard(cs))
            : [...cardStates.values()].some(cs => cs.lane === lid);
        if (hasCards) {
          const next = { kind: 'lane', key: lid };
          setFocus(sameFocus(focus, next) ? null : next);
        }
        return;
      }
      return;
    }
    const cs = hit.cardId ? cardStates.get(hit.cardId) : null;
    const hitChild = hit.childKey ? childNodes.get(hit.childKey) : null;
    selectedId = hit.agentId;
    setFocus(cs ? { kind: 'card', key: cs.id } : hit.agentId ? { kind: 'agent', key: hit.agentId } : null);
    let birdMeta = null;
    if (!cs) {
      const hitNode = hit.agentId ? nodes.get(hit.agentId) : null;
      const hitAgent = hitNode?.agent || null;
      const activeCard = hitAgent ? findActiveCardForBird(hit.agentId, hitAgent) : null;
      const hitHasActiveChild = Boolean(hitAgent && Array.isArray(hitAgent.children) && hitAgent.children.some(c => c && (c.state === 'active' || c.state === 'launching')));
      const isBlockedBird = Boolean(hitAgent && (hitAgent.state === 'blocked' || cardWait(activeCard) === 'input'));
      const isIdleReworkBird = Boolean(hitAgent && !isBlockedBird && hitAgent.state !== 'active' && hitAgent.state !== 'launching' && !hitHasActiveChild && cardWait(activeCard) === 'rework');
      const openReq = hitAgent ? findOpenQuestionForBird(hit.agentId, hitAgent, activeCard) : null;
      const wantsQuestion = hit.badge === 'asking' || (!hit.badge && isBlockedBird);
      const cardThread = plainText(activeCard?.thread).trim().replace(/^#/, '');
      const openThread = wantsQuestion
        ? (openReq?.thread || cardThread)
        : (cardThread || openReq?.thread || '');
      const keepActiveCard = Boolean(
        activeCard && (!wantsQuestion || !openReq?.thread || !cardThread || openReq.thread.toLowerCase() === cardThread.toLowerCase()),
      );
      birdMeta = {
        x: hit.x,
        y: hit.y,
        cardId: null,
        childKey: hit.childKey || null,
        child: hitChild?.child || null,
        badge: hit.badge || null,
        openInspector: Boolean(!hit.childKey && hit.agentId && (['asking', 'reviewing', 'rework', 'working'].includes(hit.badge) || isBlockedBird || isIdleReworkBird)),
        activeCardId: keepActiveCard ? activeCard.id : null,
        openThread,
      };
    }
    callbacks.onSelect?.(hit.agentId, cs ? cardMeta(cs, hit.x, hit.y) : birdMeta);
    requestPaint();
  };

  // Esc lets go of whatever the board is narrowed to, unless the key belongs to a field being typed in.
  const onKeyDown = e => {
    if (e.key !== 'Escape' || e.defaultPrevented || (!focus && !selectedId)) return;
    if (e.target?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return;
    const hadSelection = Boolean(selectedId);
    selectedId = null;
    setFocus(null);
    if (hadSelection) callbacks.onSelect?.(null, { cardId: null, reason: 'escape' });
    requestPaint();
  };

  canvas.addEventListener('mousemove', onMouseMove);
  canvas.addEventListener('mouseleave', onMouseLeave);
  canvas.addEventListener('click', onClick);
  globalThis.addEventListener?.('keydown', onKeyDown);
  // Another tab or window of this board flipped the switch: follow it.
  const onStorage = e => {
    if (e?.key === MURMURATION_KEY || e?.key === null) setMurmuration(readMurmurationOn(), { persist: false });
  };
  globalThis.addEventListener?.('storage', onStorage);

  const onReducedMotionChange = () => {
    if (reducedMotion?.matches) {
      if (murm && !murm.still) murm = null;
      if (murmTimer !== null) {
        clearTimeout(murmTimer);
        murmTimer = null;
      }
    } else if (!replayHold && initialLoadDone) {
      armSupervisionMicronudge();
    }
    requestPaint();
  };

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
  ro?.observe(canvas);
  media?.addEventListener?.('change', requestPaint);
  reducedMotion?.addEventListener?.('change', onReducedMotionChange);
  resize();

  function resolveEndpoint(id, cardId, now) {
    if (cardId && cardStates.has(cardId)) return currentCardPos(cardStates.get(cardId), now);
    if (id && nodes.has(id)) {
      const n = nodes.get(id);
      return { x: n.drawX ?? n.x, y: n.drawY ?? n.y };
    }
    return null;
  }

  function findActiveCardForBird(agentId, agentObj) {
    if (stageEnded) return null;
    if (agentObj?.activeCardId && cardStates.has(agentObj.activeCardId)) {
      return cardStates.get(agentObj.activeCardId);
    }
    for (const cs of cardStates.values()) {
      if (cs.lane === 'review' && cs.reviewerId === agentId) return cs;
    }
    for (const cs of cardStates.values()) {
      if ((cs.lane === 'doing' || cardWait(cs) === 'input') && cs.ownerId === agentId) return cs;
    }
    for (const cs of cardStates.values()) {
      if (cs.lane === 'todo' && cs.ownerId === agentId) return cs;
    }
    for (const cs of cardStates.values()) {
      if (cs.lane === 'review' && !cs.reviewerId && cs.ownerId === agentId) return cs;
    }
    return null;
  }

  // ── Murmuration ───────────────────────────────────────────────────────────────────────────

  /** Where a wing mark rests on the sky ribbon. */
  function restMark(p) {
    const swell = Math.pow(Math.sin(Math.PI * Math.min(1, p.u * 1.08)), 0.7);
    return {
      x: width * (0.97 - 0.9 * p.u) + p.j * 46,
      y: height * (0.115 + 0.06 * Math.sin(p.u * 4.4 + 0.5) + 0.6 * p.u * p.u * p.u) + p.g * (10 + height * 0.085 * swell),
    };
  }

  /** The named figure laid over the stage as it is now, or null when there is no room to fly one. */
  function layFigure(name) {
    const top = 66, bottom = height - 90; // clear of the top bar and the dock
    const rx = width / 2 - clamp(width * 0.03, 14, 40), ry = (bottom - top) / 2;
    if (rx < 110 || ry < 110) return null;
    const def = FIGURES[name]();
    const cx = width / 2, cy = (top + bottom) / 2;
    const cos = Math.cos(def.tilt || 0), sin = Math.sin(def.tilt || 0);
    const toPx = ([nx, ny]) => [cx + nx * rx * cos - ny * ry * sin, cy + nx * rx * sin + ny * ry * cos];
    const br = computeBoardRect();
    // A mark cannot be seen behind the board (it tucks a little under the edge) or off the stage.
    const hidden = (x, y) => (x > br.x + 6 && x < br.x + br.w - 6 && y > br.y + 6 && y < br.y + br.h - 6)
      || x < -20 || x > width + 20 || y < -20 || y > height + 20;
    const strokes = def.strokes.map(s => layStroke(s, toPx, Math.min(rx, ry), hidden)).filter(s => s.seen > 30);
    if (!strokes.length) return null;
    return { strokes, keys: (def.keys || []).map(toPx), lead: def.lead ? toPx(def.lead) : null, board: br };
  }

  /** Deal the sky's wing marks out along the figure, in ribbon order, so the ribbon unspools into it. */
  function castMarks(m, morph) {
    const weights = m.strokes.map(s => s.share * s.seen);
    const sum = weights.reduce((a, b) => a + b, 0) || 1;
    const order = [...murmuration].sort((a, b) => a.rank - b.rank);
    let k = 0, start = 0, quota = Math.max(1, Math.round((weights[0] / sum) * order.length));
    order.forEach((p, i) => {
      while (i >= start + quota && k < m.strokes.length - 1) {
        start += quota;
        k++;
        quota = Math.max(1, Math.round((weights[k] / sum) * order.length));
      }
      p.fk = k;
      p.fv = frac((i - start + 0.5 + (p.lag - 0.5) * 0.8) / quota);
      p.d0 = 0.03 + 0.11 * p.rank;             // leaves the ribbon
      p.d1 = PEEL - 0.02 + 0.08 * (1 - p.rank); // leaves the figure
      p.from = morph && Number.isFinite(p.px) ? { x: p.px, y: p.py } : null;
    });
  }

  /** A mark's place in the figure at `sec` seconds in: it drifts along its stroke and rides the stroke's ripple. */
  function figureMark(st, p, sec) {
    const len = st.lenAt(frac(p.fv + (st.flow * sec) / st.seen) * st.seen);
    const q = st.at(len);
    const ripple = Math.sin(len * 0.017 - sec * 2.1);
    // Astride a ribbon, densest along its middle; inside an outline, densest at the edge and thinning inwards.
    const across = (st.inSign ? Math.pow(Math.abs(p.lat), 0.7) * st.inSign : p.lat) * st.half(len / st.total) * (1 + 0.2 * ripple) + ripple * st.wob;
    return { x: q.x - q.ty * across, y: q.y + q.tx * across, hx: q.tx * st.dir, hy: q.ty * st.dir };
  }

  /** Where a mark is `u` of the way through the flight: k is 0 on the ribbon, 1 in the figure. */
  function markPose(p, m, u, sec) {
    const rest = restMark(p);
    const leaving = easeInOut((u - p.d1) / 0.19);
    const k = easeInOut((u - p.d0) / 0.19) * (1 - leaving);
    if (k <= 0) return { x: rest.x, y: rest.y, k: 0, hx: 1, hy: 0 };
    const fig = figureMark(m.strokes[p.fk] || m.strokes[0], p, sec);
    if (k >= 1) return { x: fig.x, y: fig.y, k: 1, hx: fig.hx, hy: fig.hy };
    // A swoop between ribbon and figure: out one way, home the other, so the round trip is a loop.
    const o = leaving > 0 ? rest : p.from || rest;
    const swing = (leaving > 0 ? -0.3 : 0.3) * (0.6 + 0.8 * p.lag);
    const cx = (o.x + fig.x) / 2 - (fig.y - o.y) * swing, cy = (o.y + fig.y) / 2 + (fig.x - o.x) * swing;
    const a = 1 - k, turn = leaving > 0 ? -1 : 1;
    return {
      x: a * a * o.x + 2 * a * k * cx + k * k * fig.x,
      y: a * a * o.y + 2 * a * k * cy + k * k * fig.y,
      k,
      hx: turn * (a * (cx - o.x) + k * (fig.x - cx)),
      hy: turn * (a * (cy - o.y) + k * (fig.y - cy)),
    };
  }

  /** Could a bird of radius `r` not be seen, or sit on something, at (x, y)? */
  function birdBlocked(x, y, r, br) {
    if (x > br.x - r && x < br.x + br.w + r && y > br.y - r && y < br.y + br.h + r) return true;  // over the board
    if (y < 60 + r * 0.55) return true;                                                          // under the top bar
    if (y > height - 84 - r * 0.5 && Math.abs(x - width / 2) < 310 + r) return true;             // under the dock
    return x < r + 2 || x > width - r - 2 || y > height - r - 2;
  }

  /** Every bird on the stage: where it is painted right now, and its perch. */
  function flockNow(now) {
    const out = [];
    for (const [id, n] of nodes.entries()) {
      out.push({ key: id, x: n.drawX ?? n.x, y: n.drawY ?? n.y, home: n, size: birdSize(n.agent), lead: Boolean(n.agent?.isLead), flying: Boolean(n.pose) });
    }
    for (const [ck, cn] of childNodes.entries()) {
      if (!nodes.has(cn.parentId)) continue;
      const home = childPosition(cn, now);
      out.push({ key: ck, x: cn.drawX ?? home.x, y: cn.drawY ?? home.y, home, size: chickSize(), lead: false, flying: Boolean(cn.pose) });
    }
    return out;
  }

  /**
   * Give each bird a place on the figure. Places are spread evenly over the visible contour, the
   * figure's key points first. Birds and places are then matched in order round the board, so the
   * birds at the ends of the wire fly furthest (up the sides to the top) and no two paths cross.
   */
  function castFlights(m, birds) {
    const br = m.board, bx = br.x + br.w / 2, by = br.y + br.h / 2;
    const reach = Math.max(...birds.map(b => b.size)) * 0.5 + 6;
    const spots = [];
    m.strokes.forEach((st, k) => {
      if (!st.perch) return;
      for (let len = 0; len < st.total; len += 10) {
        const q = st.at(len);
        if (!birdBlocked(q.x, q.y, reach, br)) spots.push({ k, len, x: q.x, y: q.y });
      }
    });
    if (spots.length < 2) return;
    const far = new Float64Array(spots.length).fill(Infinity);
    const taken = [];
    const take = i => {
      taken.push(spots[i]);
      for (let j = 0; j < spots.length; j++) far[j] = Math.min(far[j], Math.hypot(spots[j].x - spots[i].x, spots[j].y - spots[i].y));
    };
    const nearest = ([x, y]) => {
      let best = -1, bestD = Infinity;
      spots.forEach((s, i) => { const d = Math.hypot(s.x - x, s.y - y); if (d < bestD && far[i] > reach * 1.7) { bestD = d; best = i; } });
      return best;
    };
    const smallest = Math.min(...birds.map(b => b.size));
    for (const key of [m.lead, ...m.keys]) {
      if (!key || taken.length >= birds.length) continue;
      const i = nearest(key);
      if (i >= 0) take(i);
    }
    while (taken.length < birds.length) {
      let best = 0;
      for (let j = 1; j < far.length; j++) if (far[j] > far[best]) best = j;
      if (far[best] < smallest * 0.6) break; // no room left on the figure: the rest stay perched
      take(best);
    }
    const leadSpot = taken[0];
    const round = p => Math.atan2(p.x - bx, p.y - by); // 0 below the board, ±π above it, right-hand side positive
    // If the figure cannot seat everyone, the grown birds fly and fledglings stay behind first.
    const flyers = [...birds].sort((a, b) => b.size - a.size).slice(0, taken.length).sort((a, b) => round(a) - round(b));
    taken.sort((a, b) => round(a) - round(b));
    const leadAt = flyers.findIndex(b => b.lead), spotAt = taken.indexOf(leadSpot);
    if (m.lead && leadAt >= 0 && spotAt >= 0) [taken[leadAt], taken[spotAt]] = [taken[spotAt], taken[leadAt]];
    const trip = flyers.map((b, i) => Math.hypot(taken[i].x - b.x, taken[i].y - b.y));
    const longest = Math.max(1, ...trip);
    const clear = { x: br.x - 16, y: br.y - 16, w: br.w + 32, h: br.h + 32 };
    // The way between a point and a spot: round the board if the straight line crosses it, else a bow away from it.
    const lane = (o, spot) => {
      const dx = spot.x - o.x, dy = spot.y - o.y;
      const outward = -dy * ((o.x + spot.x) / 2 - bx) + dx * ((o.y + spot.y) / 2 - by) < 0 ? -1 : 1;
      return { around: chordCrosses(o, spot, clear), bow: outward * Math.min(90, Math.hypot(dx, dy) * 0.2) };
    };
    flyers.forEach((b, i) => {
      const spot = taken[i];
      const settle = 0.03 * murmRnd();
      m.flights.set(b.key, {
        k: spot.k, len: spot.len, ph: murmRnd() * TAU, beat: murmRnd() * TAU,
        from: b.flying ? { x: b.x, y: b.y } : null,               // already in the air: carry on from there
        l0: 0.06 * (1 - trip[i] / longest) + 0.012 * murmRnd(),   // the furthest to go leave first
        r0: PEEL + settle, r1: PEEL + settle + 0.195,
        out: lane(b, spot), back: lane(b.home, spot),
        side: Math.abs(spot.x - bx) > 30 ? Math.sign(spot.x - bx) : b.x < bx ? -1 : 1, // which side of the board it rounds
        flip: spot.x >= b.x ? 1 : -1,
      });
    });
  }

  /** The point `k` of the way from o to a along a lane (see castFlights). */
  function flightPath(o, a, f, lane, k) {
    const j = 1 - k;
    const edgeX = Math.max(16, width - 16);
    const edgeY = Math.max(16, height - 16);
    if (lane.around) {
      const br = murm.board;
      const pass = clamp(f.side < 0 ? br.x - 64 : br.x + br.w + 64, 18, edgeX);
      const sx = (8 * pass - o.x - a.x) / 6; // puts the middle of the flight level with `pass`
      return {
        x: clamp(j * j * j * o.x + 3 * j * k * (j + k) * sx + k * k * k * a.x, 16, edgeX),
        y: clamp(j * j * (j + 3 * k) * o.y + k * k * (k + 3 * j) * a.y, 16, edgeY),
      };
    }
    const len = Math.hypot(a.x - o.x, a.y - o.y) || 1;
    const cx = (o.x + a.x) / 2 - ((a.y - o.y) / len) * lane.bow, cy = (o.y + a.y) / 2 + ((a.x - o.x) / len) * lane.bow;
    return {
      x: clamp(j * j * o.x + 2 * j * k * cx + k * k * a.x, 16, edgeX),
      y: clamp(j * j * o.y + 2 * j * k * cy + k * k * a.y, 16, edgeY),
    };
  }

  /** A bird's place in the figure: its spot on the contour, riding the same ripple as the wing marks. */
  function figurePlace(f, sec) {
    const st = murm.strokes[f.k] || murm.strokes[0];
    const len = f.len + 9 * Math.sin(sec * 0.9 + f.ph);
    const q = st.at(len);
    const across = Math.sin(len * 0.017 - sec * 2.1) * st.wob;
    return {
      x: q.x - q.ty * across + 2.6 * Math.sin(sec * 1.3 + f.ph * 2),
      y: q.y + q.tx * across + 2.2 * Math.sin(sec * 1.7 + f.ph),
      tx: q.tx * st.dir, ty: q.ty * st.dir,
    };
  }

  /** Where a flying bird is at `now`: k is 0 on its perch and 1 in the figure; `settle` fades 1 -> 0 as it lands. */
  function flightPoint(f, home, now) {
    const u = (now - murm.t0) / murm.D;
    const place = figurePlace(f, (now - murm.t0) / 1000);
    if (u < LIFT) {
      const k = easeInOut((u - f.l0) / (LIFT - f.l0));
      const o = f.from || home;
      if (k <= 0) return { x: o.x, y: o.y, k: 0, settle: 0, place };
      const p = flightPath(o, place, f, f.out, k);
      return { x: p.x, y: p.y, k, settle: 0, place };
    }
    if (u < f.r0) return { x: place.x, y: place.y, k: 1, settle: 0, place };
    if (u < f.r1) {
      const k = 1 - easeInOut((u - f.r0) / (f.r1 - f.r0));
      const p = flightPath(home, place, f, f.back, k);
      return { x: p.x, y: p.y, k, settle: 0, place };
    }
    // Toes on the wire again: one small dip and a rebound.
    const s = clamp((u - f.r1) / 0.035, 0, 1);
    return { x: home.x, y: home.y + Math.sin(s * 8.5) * (1 - s) * (1 - s) * 3, k: 0, settle: 1 - s, place };
  }

  /** The whole pose of a flying bird: where it is, which way it faces, how it banks, where its wings are. */
  function airPose(f, home, now) {
    const p = flightPoint(f, home, now);
    const was = flightPoint(f, home, now - 40);
    // Heading: its own motion, or the figure's flow once it holds its place.
    const hold = p.k * p.k * p.k;
    const hx = p.x - was.x + p.place.tx * 3 * hold, hy = p.y - was.y + p.place.ty * 3 * hold;
    if (Math.abs(hx) > 0.3 + 0.9 * hold) f.flip = hx > 0 ? 1 : -1;
    const aloft = smooth(p.k * 5);
    const beat = 0.5 + 0.5 * Math.sin(now * 0.031 + f.beat);
    const glide = p.k >= 1 ? smooth(Math.sin(now * 0.0013 + f.beat * 1.7) * 2 - 0.9) : 0; // now and then, a moment on set wings
    return {
      x: p.x, y: p.y, k: p.k, flip: f.flip, aloft,
      tilt: clamp(Math.atan2(hy, Math.abs(hx) + 0.001), -0.5, 0.5) * clamp(Math.hypot(hx, hy) / 1.2, 0, 1) * aloft,
      flap: aloft * ((1 - glide) * (0.1 + 0.9 * beat) + glide * 0.62) + p.settle * 0.45,
      grounded: 1 - smooth(p.k * 6), // rings, badges and tethers are gone as soon as the bird has left its perch
    };
  }

  /** Before painting: where every bird is this frame. `drawX/drawY` is what hit-testing and tooltips use. */
  function poseFlock(now) {
    const flights = murm && !murm.still ? murm.flights : null;
    for (const [id, n] of nodes.entries()) {
      const f = flights?.get(id);
      n.pose = f ? airPose(f, n, now) : null;
      n.drawX = n.pose ? n.pose.x : n.x;
      n.drawY = n.pose ? n.pose.y : n.y;
    }
    for (const [ck, cn] of childNodes.entries()) {
      const home = childPosition(cn, now);
      const f = flights?.get(ck);
      cn.pose = f ? airPose(f, home, now) : null;
      cn.homeX = home.x;
      cn.drawX = cn.pose ? cn.pose.x : home.x;
      cn.drawY = cn.pose ? cn.pose.y : home.y;
    }
  }

  /**
   * Fly a figure now. Returns its name, or false if the stage cannot (fewer than two birds, no room,
   * a replay on screen, or the effect switched off). Called mid-flight it reshapes the flock into
   * the next figure from where every bird is. Under reduced motion nothing travels: the sky's marks fade into the figure and back.
   */
  function startMurmuration(name, now, reason = '') {
    if (!alive || replayHold || !murmOn) return false;
    const birds = flockNow(now);
    if (birds.length < 2) return false;
    const figure = MURMURATION_FIGURES.includes(name) ? name : MURMURATION_FIGURES[figureCursor % MURMURATION_FIGURES.length];
    const laid = layFigure(figure);
    if (!laid) return false;
    figureCursor = MURMURATION_FIGURES.indexOf(figure) + 1;
    const still = Boolean(reducedMotion?.matches);
    const next = { figure, reason: plainText(reason), t0: now, D: still ? 5200 : MURMUR_MS, still, flights: new Map(), ...laid };
    castMarks(next, Boolean(murm) && !still);
    if (!still) castFlights(next, birds);
    murm = next;
    callbacks.onMurmuration?.({ figure, reason: next.reason });
    requestPaint();
    return figure;
  }

  /**
   * R1/R4: a blocked bird that is out of capacity is the swarm's to handle when every open card it
   * holds has a takeover request and some other bird still has capacity. With no such bird, or a
   * held card nobody is asked to take, it still calls on the rider.
   */
  function coveredByTakeover(agent) {
    if (agent.capacity?.state !== 'exhausted') return false;
    const able = agents.some(other => isRecord(other) && other.id !== agent.id && other.capacity?.state !== 'exhausted'
      && !['inactive', 'disconnected', 'error'].includes(other.state));
    if (!able) return false;
    for (const cs of cardStates.values()) {
      if (cs.source?.workType || !['todo', 'doing', 'review'].includes(cs.lane)) continue;
      const held = cs.awaitingId === agent.id || (cs.ownerId === agent.id && cs.lane !== 'review');
      // A verdict this bird owed is back in the review queue (R4): another bird is, or will be, asked for it.
      const requeued = cs.lane === 'review' && cs.ownerId !== agent.id && ['queued', 'with'].includes(cs.source?.review?.state)
        && cs.source.review.reviewer !== plainText(agent.id).split('/').pop();
      if (held && !requeued && !takeovers.has(`${agent.id}\n${cs.id}`)) return false;
    }
    return true;
  }

  function captureMeaningfulSignals() {
    const inputKeys = new Set();
    for (const q of openQuestions) {
      inputKeys.add(`q:${q.eventId || `${q.from}:${q.thread}:${q.question}`}`);
    }
    for (const a of agents) {
      if (isRecord(a) && a.state === 'blocked') {
        const aid = plainText(a.id);
        // A bird out of capacity whose work a peer is asked to take over needs nothing from the rider.
        if (aid && !coveredByTakeover(a)) inputKeys.add(`b:${aid}`);
      }
    }
    for (const cs of cardStates.values()) {
      if (!cs.hidden && cardWait(cs) === 'input') inputKeys.add(`c:${cs.id}`);
    }
    const ams = readAms(explicitAms);
    const riskKeys = new Set();
    if (ams) {
      if (ams.groupthink) riskKeys.add('groupthink');
      if (ams.phase === 'backtrack') riskKeys.add('backtrack');
      for (const cid of ams.basin) riskKeys.add(`basin:${cid}`);
      for (const l of ams.loops) riskKeys.add(`loop:${l.thread}:${l.stalledExecutor}`);
    }
    const sum = explicitSummary || computeSummaryFromCards([...cardStates.values()], stageEnded);
    const liveCards = [...cardStates.values()].filter(cs => cs && cs.lane !== 'cancelled');
    const allCardsVerified = liveCards.length > 0 && liveCards.every(cs => cs.lane === 'done' && cs.badge === '✓');
    const allDone = Boolean(sum.total > 0 && sum.done === sum.total && allCardsVerified);
    return {
      inputKeys,
      riskKeys,
      allDone,
      phase: ams?.phase || null,
      goalKey: currentGoalKey,
    };
  }

  function clearSupervisionMicronudge() {
    if (murmTimer !== null) {
      clearTimeout(murmTimer);
      murmTimer = null;
    }
  }

  /**
   * Gentle supervision micronudge: ONLY armed when an unanswered human question, blocked bird,
   * or AMS governance risk is actively waiting on human attention. Preserves an already-armed
   * deadline across 8s snapshot polls so continuing snapshots never push the 3m reminder out.
   */
  function armSupervisionMicronudge(delay = SUPERVISION_NUDGE_MS, { reschedule = false } = {}) {
    if (!alive || replayHold || !murmOn || reducedMotion?.matches) {
      clearSupervisionMicronudge();
      return;
    }
    const sig = captureMeaningfulSignals();
    if (!sig.inputKeys.size && !sig.riskKeys.size) {
      clearSupervisionMicronudge();
      return;
    }
    if (murmTimer !== null && !reschedule) return;
    clearSupervisionMicronudge();
    murmTimer = setTimeout(() => {
      murmTimer = null;
      if (!alive || replayHold || reducedMotion?.matches) return;
      const latest = captureMeaningfulSignals();
      if (!latest.inputKeys.size && !latest.riskKeys.size) return;
      const now = performance.now();
      if (murm) {
        armSupervisionMicronudge(Math.max(5000, murm.t0 + murm.D - now + 15000), { reschedule: true });
        return;
      }
      if (globalThis.document?.hidden) {
        armSupervisionMicronudge(30000, { reschedule: true });
        return;
      }
      const figure = latest.inputKeys.size > 0 ? 'star' : 'wave';
      const reason = latest.inputKeys.size > 0
        ? 'Micronudge: waiting on human input or reply'
        : 'Micronudge: supervision needed on swarm alert';
      if (startMurmuration(figure, now, reason)) lastAutoMurmAt = now;
      armSupervisionMicronudge(SUPERVISION_NUDGE_MS, { reschedule: true });
    }, Math.max(1000, delay));
  }

  function endMurmuration() {
    murm = null;
    if (!replayHold) armSupervisionMicronudge();
  }

  /**
   * The switch. Off: a figure in flight ends now, no reminder stays armed, nothing starts and the
   * sky is drawn without its flock. The baseline in syncMurmuration keeps following the snapshots
   * meanwhile, so turning it back on does not fly a figure for something that happened while off.
   */
  function setMurmuration(on, { persist = true } = {}) {
    const next = Boolean(on);
    if (persist) {
      try { murmurationStore()?.setItem(MURMURATION_KEY, next ? 'on' : 'off'); } catch { /* this page only */ }
    }
    if (next === murmOn) return;
    murmOn = next;
    if (!murmOn) {
      murm = null;
      clearSupervisionMicronudge();
    } else if (alive && !replayHold && initialLoadDone) {
      armSupervisionMicronudge();
    }
    callbacks.onMurmurationSwitch?.(murmOn);
    requestPaint();
  }

  /**
   * Meaningful murmuration detector: never fires on initial page load, tab switch (`resetEdges`),
   * or random timers — only on genuine live transitions (human input needed, supervision/loop risk,
   * 100% verified goal completion, new goal launch, or AMS phase shift).
   */
  function syncMurmuration({ replay = false, resetEdges = false } = {}) {
    if (replay) {
      replayHold = true;
      murm = null;
      murmBaseline = null;
      clearSupervisionMicronudge();
      return;
    }
    const resumed = replayHold;
    replayHold = false;
    if (resetEdges) {
      murm = null;
      clearSupervisionMicronudge();
    }
    const sig = captureMeaningfulSignals();
    if (!initialLoadDone || resetEdges || resumed || !murmBaseline) {
      murmBaseline = sig;
      armSupervisionMicronudge(SUPERVISION_NUDGE_MS, { reschedule: true });
      return;
    }
    const prev = murmBaseline;
    murmBaseline = sig;

    const hasNewInput = [...sig.inputKeys].some(k => !prev.inputKeys.has(k));
    const hasNewRisk = [...sig.riskKeys].some(k => !prev.riskKeys.has(k));
    const justCompletedGoal = !prev.allDone && sig.allDone;
    const launchedNewGoal = Boolean(sig.goalKey && sig.goalKey !== prev.goalKey);
    const shiftedPhase = Boolean(prev.phase && sig.phase && sig.phase !== prev.phase && sig.phase !== 'backtrack');

    if (!reducedMotion?.matches && !globalThis.document?.hidden && !murm) {
      const now = performance.now();
      const cooledDown = now - lastAutoMurmAt >= MEANINGFUL_MURMUR_COOLDOWN_MS;
      let trigger = null;
      if (hasNewInput && cooledDown) {
        trigger = { figure: 'star', reason: 'Human input needed — open question or blocked agent' };
      } else if (hasNewRisk && cooledDown) {
        trigger = { figure: 'wave', reason: 'Supervision needed — governance or loop alert' };
      } else if (justCompletedGoal) {
        trigger = { figure: 'crown', reason: 'Goal complete — all tasks verified' };
      } else if (launchedNewGoal && cooledDown) {
        trigger = { figure: 'starling', reason: 'New swarm goal launched' };
      } else if (shiftedPhase && now - lastAutoMurmAt >= 60000) {
        trigger = { figure: 'infinity', reason: `AMS phase → ${AMS_PHASES[sig.phase] || sig.phase}` };
      }
      if (trigger && startMurmuration(trigger.figure, now, trigger.reason)) {
        lastAutoMurmAt = now;
        if (hasNewInput || hasNewRisk) {
          armSupervisionMicronudge(SUPERVISION_NUDGE_MS, { reschedule: true });
          return;
        }
      }
    }
    armSupervisionMicronudge();
  }

  // ── Painting ──────────────────────────────────────────────────────────────────────────────

  function drawSky(t, now) {
    const g = ctx.createRadialGradient(width * 0.5, height * 0.42, 30, width * 0.5, height * 0.5, Math.max(width, height) * 0.75);
    g.addColorStop(0, t.sky[0]);
    g.addColorStop(1, t.sky[1]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
    if (!murmOn) return; // switched off: a plain sky

    // Murmuration: three alpha buckets of tiny wing marks along one sweeping ribbon. While a figure
    // is flown they brighten, grow, beat their wings and stream into it, joined by the reserve.
    const m = murm;
    const u = m ? (now - m.t0) / m.D : 0;
    const sec = m ? (now - m.t0) / 1000 : 0;
    const lit = !m ? 0 : m.still
      ? smooth(u / 0.16) * (1 - smooth((u - 0.8) / 0.2))
      : smooth((u - 0.02) / 0.2) * (1 - smooth((u - 0.78) / 0.2));
    const small = width < 560 ? 0.75 : 1;
    // One mark: two strokes meeting at the body, wings raised by `up`, banked by `roll`.
    const mark = (x, y, s, up, roll) => {
      const c = Math.cos(roll) * s, n = Math.sin(roll) * s;
      ctx.moveTo(x - c + n * (up - 0.04), y - n - c * (up - 0.04));
      ctx.lineTo(x, y);
      ctx.lineTo(x + c + n * (up + 0.04), y + n - c * (up + 0.04));
    };
    const pass = (place, alpha, weight) => {
      for (let bucket = 0; bucket < 3; bucket++) {
        for (const reserve of [false, true]) {
          const a = alpha(bucket, reserve);
          if (a <= 0.004) continue;
          ctx.beginPath();
          for (const p of murmuration) if (p.bucket === bucket && p.reserve === reserve) place(p);
          ctx.strokeStyle = `rgba(${t.inkRgb},${a})`;
          ctx.lineWidth = 0.9 + bucket * 0.15 + weight;
          ctx.stroke();
        }
      }
    };
    const faint = bucket => (0.055 + bucket * 0.04) * t.flock, bright = bucket => 0.36 + bucket * 0.12;
    const atRest = p => { const r = restMark(p); mark(r.x, r.y, p.size * small, 0.46, 0); };
    // The body of the flock: where thousands fly too close to tell apart, a soft haze. An outline
    // is filled whole (the board covers its middle); a ribbon is densest along its middle. Layers
    // a few px apart stand in for a blur, and the haze ripples with the marks.
    const haze = (at, strength) => {
      if (strength <= 0.003) return;
      for (const st of m.strokes) {
        const shape = st.inSign !== 0;
        ctx.fillStyle = `rgba(${t.inkRgb},${strength * (shape ? 1.4 : 1)})`;
        for (const span of shape ? [{ a: 0, b: st.total }] : st.spans) {
          const n = Math.max(2, Math.ceil((span.b - span.a) / 12));
          const line = [];
          for (let i = 0; i <= n; i++) {
            const len = span.a + ((span.b - span.a) * i) / n, q = st.at(len);
            const taper = st.open ? smooth(Math.min(len, st.total - len) / 70) : 1; // an open ribbon thins to nothing at its ends
            line.push([q.x, q.y, -q.ty, q.tx, Math.sin(len * 0.017 - at * 2.1) * st.wob, st.half(len / st.total) * taper]);
          }
          for (const reach of shape ? [-1, 0, 1] : [1, 0.82, 0.64, 0.46, 0.28]) {
            ctx.beginPath();
            line.forEach(([x, y, nx, ny, shift, h], i) => {
              const d = shift + (shape ? reach * 5 * st.inSign : h * reach);
              if (i) ctx.lineTo(x + nx * d, y + ny * d);
              else ctx.moveTo(x + nx * d, y + ny * d);
            });
            if (!shape) {
              for (let i = line.length - 1; i >= 0; i--) {
                const [x, y, nx, ny, shift, h] = line[i];
                ctx.lineTo(x + nx * (shift - h * reach), y + ny * (shift - h * reach));
              }
            }
            ctx.closePath();
            ctx.fill();
          }
        }
      }
    };
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (!m) {
      pass(atRest, (bucket, reserve) => (reserve ? 0 : faint(bucket)), 0);
    } else if (m.still) {
      // Reduced motion: nothing travels. The ribbon dims while the figure fades in over it, then back.
      pass(atRest, (bucket, reserve) => (reserve ? 0 : faint(bucket) * (1 - 0.7 * lit)), 0);
      haze(0, 0.016 * lit);
      pass(p => {
        const f = figureMark(m.strokes[p.fk] || m.strokes[0], p, 0);
        mark(f.x, f.y, p.size * small * 2, 0.46, 0);
      }, bucket => bright(bucket) * lit, 0.7);
    } else {
      // The haze gathers once the marks have arrived and thins as they leave.
      haze(sec, 0.016 * smooth((u - 0.16) / 0.16) * (1 - smooth((u - 0.74) / 0.16)));
      pass(p => {
        const q = markPose(p, m, u, sec);
        p.px = q.x;
        p.py = q.y;
        const roll = q.k * clamp(Math.atan2(q.hy, Math.abs(q.hx) + 0.001), -0.38, 0.38) * (q.hx < 0 ? -1 : 1);
        mark(q.x, q.y, p.size * small * (1 + lit), 0.46 + 0.42 * q.k * Math.sin(now * 0.021 + p.ph), roll);
      }, (bucket, reserve) => (reserve ? bright(bucket) * lit : faint(bucket) + (bright(bucket) - faint(bucket)) * lit), 0.7 * lit);
    }
    ctx.restore();
  }

  function drawWires(t) {
    if (!wires.length) return;
    ctx.save();
    ctx.strokeStyle = t.wire;
    ctx.lineWidth = 1.25;
    wires.forEach((w, row) => {
      ctx.beginPath();
      ctx.moveTo(-10, wireY(-10, row));
      ctx.quadraticCurveTo(width / 2, w.mid + w.sag, width + 10, wireY(width + 10, row));
      ctx.stroke();
    });
    ctx.restore();
  }

  function drawBoardShell(g, t, sum, now, lanes) {
    const { br } = g;
    const dispPct = Math.round(currentMasterPct(now));
    const narrow = br.w < 420;
    const padX = narrow ? 14 : 20;

    ctx.save();
    ctx.shadowColor = t.boardShadow;
    ctx.shadowBlur = 44;
    ctx.shadowOffsetY = 18;
    ctx.fillStyle = t.board;
    roundRect(ctx, br.x, br.y, br.w, br.h, 18);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = t.boardEdge;
    ctx.lineWidth = 1;
    roundRect(ctx, br.x + 0.5, br.y + 0.5, br.w - 1, br.h - 1, 17.5);
    ctx.stroke();

    // Header: overall % as the one large figure; done/total (and anything stuck) on the right.
    const baseY = br.y + 35;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = t.ink;
    const headerX = br.x + padX;
    let headerWidth;
    if (stageEnded) {
      ctx.font = `700 24px ${FONT_UI}`;
      ctx.textAlign = 'left';
      const title = stageFinished ? 'Finished' : 'Ended';
      ctx.fillText(title, headerX, baseY);
      headerWidth = ctx.measureText(title).width;
      // A finished swarm is not "80% verified": what was left open is earlier work, under the summary's "More".
      if (sum.total > 0 && !stageFinished) {
        const share = `${dispPct}% verified`;
        ctx.font = `600 12px ${FONT_UI}`;
        ctx.fillStyle = t.ink2;
        ctx.fillText(share, headerX + headerWidth + 10, baseY - 1);
        headerWidth += 10 + ctx.measureText(share).width;
      }
    } else {
      ctx.font = `700 31px ${FONT_NUM}`;
      const numW = drawFigures(ctx, String(dispPct), headerX, baseY);
      ctx.font = `700 15px ${FONT_NUM}`;
      ctx.fillStyle = t.ink2;
      ctx.textAlign = 'left';
      ctx.fillText('%', headerX + numW + 3, baseY);
      headerWidth = numW + ctx.measureText('%').width;
    }
    pctZone = { x0: headerX - 4, x1: headerX + headerWidth + 8, y0: baseY - 28, y1: baseY + 6 };

    let rx = br.x + br.w - padX;
    const doneRightEdge = rx;
    ctx.font = `700 15px ${FONT_NUM}`;
    ctx.fillStyle = t.ink;
    if (stageFinished) {
      // The tick alone: the count of cards is under "Cards" and "More".
      drawStageGlyph(ctx, rx - 7, baseY - 6.5, 7, 'done', t.ink, t.board);
      doneFracZone = null;
      rx -= 14;
    } else {
      const fracW = drawFigures(ctx, `${sum.done}/${sum.total}`, rx, baseY - 1, 'right');
      rx -= fracW + 13;
      const allDone = sum.total > 0 && sum.done === sum.total;
      drawStageGlyph(ctx, rx, baseY - 6.5, 7, 'done', allDone || sum.done > 0 ? t.ink : t.ink3, t.board);
      doneFracZone = { x0: rx - 10, x1: doneRightEdge + 4, y0: baseY - 19, y1: baseY + 5 };
    }
    rx -= 22;
    stuckZone = null;
    queueZone = null;
    const headerCards = stageEnded ? [] : [...cardStates.values()];
    const riderCount = headerCards.filter(cardNeedsRider).length;
    if (riderCount > 0) {
      // The rider's counter + filter: amber and the warning cue, only for what the rider has to
      // decide (a Rider card, or a review no bird can take). Its hover says what the decision is.
      const bw = ctx.measureText('0').width * String(riderCount).length;
      const x1 = rx + 7, x0 = rx - bw - 13 - 8 - 6;
      stuckZone = { x0, x1, y0: baseY - 19, y1: baseY + 5 };
      const lit = focus?.kind === 'rider' ? 0.24 : hoveredZone === 'stuck' ? 0.13 : 0;
      if (lit) {
        ctx.fillStyle = `rgba(${t.amberRgb},${lit})`;
        roundRect(ctx, x0, baseY - 18, x1 - x0, 23, 11.5);
        ctx.fill();
      }
      ctx.fillStyle = t.amberInk || t.amber;
      drawFigures(ctx, String(riderCount), rx, baseY - 1, 'right');
      rx -= bw + 11;
      drawEmoji(ctx, rx, baseY - 6.5, CUE.attention, 12.5);
      rx -= 22;
    }
    const queueCards = headerCards.filter(swarmWait);
    if (queueCards.length > 0) {
      // The swarm's own queue + filter, in the board's plain ink: cards that wait on a bird (a
      // verdict, a merge, a reply, a fix). Nothing here asks for the rider.
      const bw = ctx.measureText('0').width * String(queueCards.length).length;
      const x1 = rx + 7, x0 = rx - bw - 13 - 8 - 6;
      queueZone = { x0, x1, y0: baseY - 19, y1: baseY + 5 };
      const lit = focus?.kind === 'queue' ? 0.16 : hoveredZone === 'queue' ? 0.09 : 0;
      if (lit) {
        ctx.fillStyle = `rgba(${t.inkRgb},${lit})`;
        roundRect(ctx, x0, baseY - 18, x1 - x0, 23, 11.5);
        ctx.fill();
      }
      ctx.fillStyle = t.ink2;
      drawFigures(ctx, String(queueCards.length), rx, baseY - 1, 'right');
      rx -= bw + 11;
      if (queueCards.every(c => swarmWait(c) === 'reply')) drawEmoji(ctx, rx, baseY - 6.5, CUE.asking, 12.5);
      else drawStageGlyph(ctx, rx, baseY - 6.5, 6.5, 'review', t.ink2, t.board);
    }

    // AMS phase: one quiet capsule left of the counters, painted only when the room reports a phase
    // and the header has room for it. Amber (dot and tint) only for a risk: groupthink, an idea
    // basin, or a backtrack.
    amsZone = null;
    const ams = br.w >= 380 ? readAms(explicitAms) : null;
    if (ams) {
      ctx.save();
      ctx.font = `600 11px ${FONT_UI}`;
      const dotW = ams.risk ? 10 : 0;
      const pw = Math.ceil(ctx.measureText(ams.title).width) + 20 + dotW;
      const x1 = (queueZone ? queueZone.x0 + 6 : stuckZone ? stuckZone.x0 + 6 : doneFracZone ? doneFracZone.x0 + 3 : rx + 22) - 12; // 12px clear of the next glyph
      const x0 = x1 - pw;
      if (x0 >= pctZone.x1 + 6) {
        const cy = baseY - 6.5;
        // It explains itself on hover but is not a control, so it does not light up like the counters.
        ctx.fillStyle = ams.risk ? `rgba(${t.amberRgb},0.14)` : t.track;
        roundRect(ctx, x0, cy - 10, pw, 20, 10);
        ctx.fill();
        let tx = x0 + 10;
        if (ams.risk) {
          ctx.fillStyle = t.amber;
          ctx.beginPath();
          ctx.arc(tx + 3, cy, 3, 0, TAU);
          ctx.fill();
          tx += dotW;
        }
        ctx.fillStyle = t.ink2;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(ams.title, tx, cy + 0.5);
        amsZone = { x0: x0 - 3, x1: x1 + 3, y0: baseY - 18, y1: baseY + 5 };
      }
      ctx.restore();
    }

    // Master bar: one cell per card, darkening as it moves through the stages.
    const barX = br.x + padX;
    const barW = br.w - padX * 2;
    const barY = br.y + 47;
    const barH = 6;
    const n = cells.length;
    cellZones = [];
    if (!n) {
      ctx.fillStyle = t.track;
      roundRect(ctx, barX, barY, barW, barH, 3);
      ctx.fill();
    } else {
      const gap = n > 6 ? 2.5 : 3.5;
      const cw = (barW - gap * (n - 1)) / n;
      cells.forEach((c, i) => {
        c.tone += (c.toTone - c.tone) * 0.16;
        c.amber += (c.toAmber - c.amber) * 0.16;
        const x = barX + i * (cw + gap);
        const isCellHovered = hoveredZone === `cell:${c.cardId}` || (c.cardId && hoveredCardId === c.cardId);
        const drawY = isCellHovered ? barY - 1 : barY;
        const drawH = isCellHovered ? barH + 2 : barH;
        cellZones.push({ x0: x, x1: x + cw, y0: barY - 4, y1: barY + barH + 4, cardId: c.cardId || null, cx: x + cw / 2, cy: barY });
        ctx.fillStyle = t.track;
        roundRect(ctx, x, drawY, cw, drawH, 3);
        ctx.fill();
        if (c.tone > 0.01) {
          ctx.fillStyle = `rgba(${t.inkRgb},${c.tone})`;
          roundRect(ctx, x, drawY, cw, drawH, 3);
          ctx.fill();
        }
        if (c.amber > 0.01) {
          ctx.fillStyle = `rgba(${t.amberRgb},${c.amber})`;
          roundRect(ctx, x, drawY, cw, drawH, 3);
          ctx.fill();
        }
      });
    }

    // Lanes: recessed wells, each headed by its stage disc, quiet label (when wide enough), and count.
    // The To do column splits horizontally into To do (top: queued tasks) and Help (bottom: unassigned cries for help).
    const waiting = new Set([...cardStates.values()].filter(cardNeedsAttention).map(cs => isHelpTodoCard(cs) ? 'help' : cs.lane));
    const onShow = {};
    let todoTasksShown = 0;
    let todoHelpsShown = 0;
    for (const cs of cardStates.values()) {
      if (cs.hidden) continue;
      onShow[cs.lane] = (onShow[cs.lane] || 0) + 1;
      if (cs.lane === 'todo') {
        if (isHelpTodoCard(cs)) todoHelpsShown++;
        else todoTasksShown++;
      }
    }
    lanes.forEach((at, i) => {
      const lane = boardLanes[i];
      if (lane.id === 'todo' && !stageEnded) {
        const split = lastTodoSplit || computeTodoSplit(g, todoTasksShown, todoHelpsShown);
        const showSubLabel = at.w >= 96;
        const hx = at.x + Math.min(narrow ? 12 : 16, at.w / 2 - 4);

        // 1. Top sub-well: To do (regular unassigned tasks)
        const todoZone = 'lane:todo';
        const todoInForce = focus?.kind === 'lane' && focus.key === 'todo';
        ctx.fillStyle = t.well;
        roundRect(ctx, at.x, split.topY, at.w, split.topH, 11);
        ctx.fill();
        const todoCnt = Math.max(sum.todo || 0, todoTasksShown);
        const topHy = split.topY + LANE_H / 2 + 1;
        ctx.font = `600 11.5px ${FONT_UI}`;
        const todoLabelW = showSubLabel ? ctx.measureText(lane.label).width + 6 : 0;
        ctx.font = `700 12.5px ${FONT_NUM}`;
        const todoCntW = ctx.measureText('0').width * String(todoCnt).length;
        if (todoInForce || hoveredZone === todoZone) {
          const pw = Math.min(at.w - 8, 24 + todoLabelW + todoCntW + 10);
          ctx.fillStyle = `rgba(${t.inkRgb},${todoInForce ? 0.13 : 0.07})`;
          roundRect(ctx, hx - 10, topHy - 10, pw, 20, 10);
          ctx.fill();
        }
        drawStageGlyph(ctx, hx, topHy, 6, 'todo', todoCnt > 0 ? t.ink2 : t.ink3, t.board);
        if (waiting.has('todo')) {
          ctx.fillStyle = t.amber;
          ctx.beginPath();
          ctx.arc(hx + 6.3, topHy - 6.3, 2.6, 0, TAU);
          ctx.fill();
        }
        ctx.textBaseline = 'middle';
        let topTx = hx + 12;
        if (showSubLabel) {
          ctx.font = `600 11.5px ${FONT_UI}`;
          ctx.fillStyle = todoCnt > 0 ? t.ink2 : t.ink3;
          ctx.textAlign = 'left';
          ctx.fillText(lane.label, topTx, topHy + 0.5);
          topTx += todoLabelW;
        }
        ctx.font = `700 12px ${FONT_NUM}`;
        ctx.fillStyle = todoCnt > 0 ? t.ink : t.ink3;
        drawFigures(ctx, String(todoCnt), topTx, topHy + 0.5);

        // 2. Bottom sub-well: Help (unassigned cries for help)
        const helpZone = 'lane:help';
        const helpInForce = focus?.kind === 'lane' && focus.key === 'help';
        ctx.fillStyle = todoHelpsShown > 0 ? `rgba(${t.amberRgb},0.06)` : t.well;
        roundRect(ctx, at.x, split.helpY, at.w, split.helpH, 11);
        ctx.fill();
        if (todoHelpsShown > 0) {
          ctx.strokeStyle = `rgba(${t.amberRgb},0.34)`;
          ctx.lineWidth = 1;
          roundRect(ctx, at.x + 0.5, split.helpY + 0.5, at.w - 1, split.helpH - 1, 10.5);
          ctx.stroke();
        }
        const helpHy = split.helpY + LANE_H / 2 + 1;
        const helpLabel = 'Help';
        ctx.font = `600 11.5px ${FONT_UI}`;
        const helpLabelW = showSubLabel ? ctx.measureText(helpLabel).width + 6 : 0;
        ctx.font = `700 12.5px ${FONT_NUM}`;
        const helpCntW = ctx.measureText('0').width * String(todoHelpsShown).length;
        if (helpInForce || hoveredZone === helpZone) {
          const pw = Math.min(at.w - 8, 24 + helpLabelW + helpCntW + 10);
          ctx.fillStyle = `rgba(${todoHelpsShown > 0 ? t.amberRgb : t.inkRgb},${helpInForce ? 0.16 : 0.08})`;
          roundRect(ctx, hx - 10, helpHy - 10, pw, 20, 10);
          ctx.fill();
        }
        drawHelpStageGlyph(ctx, hx, helpHy, 6, todoHelpsShown > 0 ? t.amber : t.ink3);
        ctx.textBaseline = 'middle';
        let helpTx = hx + 12;
        if (showSubLabel) {
          ctx.font = `600 11.5px ${FONT_UI}`;
          ctx.fillStyle = todoHelpsShown > 0 ? (t.amberInk || t.amber) : t.ink3;
          ctx.textAlign = 'left';
          ctx.fillText(helpLabel, helpTx, helpHy + 0.5);
          helpTx += helpLabelW;
        }
        ctx.font = `700 12px ${FONT_NUM}`;
        ctx.fillStyle = todoHelpsShown > 0 ? (t.amberInk || t.amber) : t.ink3;
        drawFigures(ctx, String(todoHelpsShown), helpTx, helpHy + 0.5);
        return;
      }

      const zone = `lane:${lane.id}`;
      const inForce = focus?.kind === 'lane' && focus.key === lane.id;
      ctx.fillStyle = t.well;
      roundRect(ctx, at.x, g.wellY, at.w, g.wellH, 11);
      ctx.fill();
      const cnt = Math.max(sum[lane.id] || 0, onShow[lane.id] || 0);
      const hy = g.wellY + LANE_H / 2 + 1;
      const hx = at.x + Math.min(narrow ? 12 : 16, at.w / 2 - 4);
      const showLaneLabel = at.w >= 96;
      ctx.font = `600 11.5px ${FONT_UI}`;
      const labelW = showLaneLabel ? ctx.measureText(lane.label).width + 6 : 0;
      ctx.font = `700 12.5px ${FONT_NUM}`;
      const cntW = ctx.measureText('0').width * String(cnt).length;
      if (inForce || hoveredZone === zone) {
        const pw = Math.min(at.w - 8, 12 + 12 + labelW + cntW + 10);
        ctx.fillStyle = `rgba(${t.inkRgb},${inForce ? 0.13 : 0.07})`;
        roundRect(ctx, hx - 10, hy - 10, pw, 20, 10);
        ctx.fill();
      }
      drawStageGlyph(ctx, hx, hy, 6, lane.id, cnt > 0 ? t.ink2 : t.ink3, t.board);
      if (waiting.has(lane.id)) {
        ctx.fillStyle = t.amber;
        ctx.beginPath();
        ctx.arc(hx + 6.3, hy - 6.3, 2.6, 0, TAU);
        ctx.fill();
      }
      ctx.textBaseline = 'middle';
      let tx = hx + 12;
      if (showLaneLabel) {
        ctx.font = `600 11.5px ${FONT_UI}`;
        ctx.fillStyle = cnt > 0 ? t.ink2 : t.ink3;
        ctx.textAlign = 'left';
        ctx.fillText(lane.label, tx, hy + 0.5);
        tx += labelW;
      }
      ctx.font = `700 12px ${FONT_NUM}`;
      ctx.fillStyle = cnt > 0 ? t.ink : t.ink3;
      drawFigures(ctx, String(cnt), tx, hy + 0.5);
    });

    // First run: an empty board says what will fill it instead of showing four blank wells.
    if (!stageEnded && cardStates.size === 0 && !(sum.total > 0)) {
      const cx = br.x + br.w / 2;
      const cy = g.wellY + g.wellH / 2;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const sub = ellipsizeSingleLine('The lead\'s first task appears in To do', `500 ${narrow ? 11.5 : 12.5}px ${FONT_UI}`, br.w - 64);
      const chipW = Math.min(br.w - 32, ctx.measureText(sub).width + 44);
      ctx.fillStyle = t.board;
      roundRect(ctx, cx - chipW / 2, cy - 30, chipW, 58, 14);
      ctx.fill();
      ctx.strokeStyle = t.boardEdge;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.font = `600 ${narrow ? 13 : 14}px ${FONT_UI}`;
      ctx.fillStyle = t.ink2;
      ctx.fillText('No tasks yet', cx, cy - 10);
      ctx.font = `500 ${narrow ? 11.5 : 12.5}px ${FONT_UI}`;
      ctx.fillStyle = t.ink3;
      ctx.fillText(sub, cx, cy + 12);
      ctx.restore();
    }

    // Finished cards not on show: a quiet "+N" under the Done stack.
    doneMoreZone = null;
    donePill.alpha += ((donePill.n > 0 ? 1 : 0) - donePill.alpha) * (reducedMotion?.matches ? 1 : 0.2);
    if (donePill.alpha > 0.02 && donePill.n > 0) {
      const at = lanes.at(-1);
      const dimmed = focus && focus.kind !== 'lane' ? DIM : focus && focus.key !== 'done' ? DIM : 1;
      const label = `+${donePill.n}`;
      ctx.save();
      ctx.globalAlpha = donePill.alpha * dimmed;
      ctx.font = `700 11px ${FONT_NUM}`;
      ctx.textBaseline = 'middle';
      const pw = Math.max(30, ctx.measureText(label).width + 16);
      const px = at.x + at.w / 2;
      const py0 = donePill.y - PILL_H / 2;
      doneMoreZone = { x0: px - pw / 2 - 3, x1: px + pw / 2 + 3, y0: py0 - 2, y1: py0 + PILL_H + 2, cx: px, cy: donePill.y };
      ctx.fillStyle = hoveredZone === 'done-more' ? `rgba(${t.inkRgb},0.16)` : t.track;
      roundRect(ctx, px - pw / 2, py0, pw, PILL_H, PILL_H / 2);
      ctx.fill();
      ctx.fillStyle = hoveredZone === 'done-more' ? t.ink : t.ink2;
      drawFigures(ctx, label, px, donePill.y + 0.5, 'center');
      ctx.restore();
    }
    // Cards past the board's cap: the same quiet "+N" pill as Done's, in the board's corner.
    hiddenMoreZone = null;
    if (hiddenCards > 0) {
      const label = `+${hiddenCards}`;
      ctx.save();
      ctx.font = `700 11px ${FONT_NUM}`;
      ctx.textBaseline = 'middle';
      const pw = Math.max(30, ctx.measureText(label).width + 16);
      const px = br.x + br.w - padX - pw / 2;
      const py = br.y + br.h - 11;
      hiddenMoreZone = { x0: px - pw / 2 - 3, x1: px + pw / 2 + 3, y0: py - PILL_H / 2 - 2, y1: py + PILL_H / 2 + 2, cx: px, cy: py };
      ctx.fillStyle = hoveredZone === 'hidden-more' ? `rgba(${t.inkRgb},0.16)` : t.track;
      roundRect(ctx, px - pw / 2, py - PILL_H / 2, pw, PILL_H, PILL_H / 2);
      ctx.fill();
      ctx.fillStyle = hoveredZone === 'hidden-more' ? t.ink : t.ink2;
      drawFigures(ctx, label, px, py + 0.5, 'center');
      ctx.restore();
    }
  }

  function tetherPath(n, cardPt, cs) {
    const size = birdSize(n.agent);
    const nx = n.drawX ?? n.x, ny = n.drawY ?? n.y;
    const above = ny < cardPt.y;
    // Leave the bird vertically, then run up the lane gutter and stop beside the card, where no
    // other card in that lane can hide the line.
    const sx = nx;
    const sy = above ? ny + size * FEET : ny - size * 0.7;
    const side = nx < cardPt.x ? -1 : 1;
    const ex = cardPt.x + side * ((cs.w || 120) / 2 + 3.5);
    const ey = cardPt.y;
    const dy = ey - sy;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.bezierCurveTo(sx, sy + dy * 0.45, ex, ey - dy * 0.55, ex, ey);
    return { ex, ey };
  }

  function drawTether(cs, t, hues, now, emphasised) {
    const actorId = cs.lane === 'review' && cs.reviewerId ? cs.reviewerId : cs.ownerId;
    const actor = actorId ? nodes.get(actorId) : null;
    if (!actor) return;
    const grounded = actor.pose ? actor.pose.grounded : 1; // a bird on the wing lets go of its card
    if (grounded < 0.02) return;
    // A reply owed stalls the line (amber, dashed). An assigned To do slice wears a quiet dashed tether in the owner's hue.
    const stuck = cardWait(cs) === 'input';
    const queued = !stuck && cs.lane === 'todo';
    const cardPt = currentCardPos(cs, now);
    const color = stuck ? t.amber : hues[actor.agent?.variant] || t.ink2;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.globalAlpha = (emphasised ? 0.95 : queued ? 0.34 : 0.5) * grounded * (cs.alpha ?? 1);
    ctx.lineWidth = emphasised ? 1.8 : queued ? 1.25 : 1.4;
    ctx.lineCap = 'round';
    if (stuck) ctx.setLineDash([2, 5]);
    else if (queued) ctx.setLineDash([3, 5]);
    const { ex, ey } = tetherPath(actor, cardPt, cs);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(ex, ey, emphasised ? 2.8 : queued ? 1.9 : 2.2, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function drawChip(x, y, r, variant, t, hues, flip = 1) {
    ctx.fillStyle = hexAlpha(hues[variant] || t.ink3, t === THEMES.dark ? 0.2 : 0.14);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
    drawBird(ctx, x + flip * 0.5, y, r * 1.7, { variant, theme: t === THEMES.dark ? 'dark' : 'light', flip });
  }

  /** The card's outline. With `fold`, the top-right corner is cut for a dog-ear. */
  function cardPath(x, y, w, h, r, fold = 0) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    if (fold) {
      ctx.lineTo(x + w - fold, y);
      ctx.lineTo(x + w, y + fold);
    } else {
      ctx.arcTo(x + w, y, x + w, y + r, r);
    }
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.arcTo(x, y + h, x, y + h - r, r);
    ctx.arcTo(x, y, x + r, y, r);
    ctx.closePath();
  }

  /** An empty seat: nobody sits here yet. */
  function drawSeat(x, y, r, color) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([2.4, 3]);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * A card says one thing, chosen by where it stands. Owner chip (or an empty seat) and task label
   * always; then: todo nothing more, doing a hairline in the owner's hue, review the reviewer's
   * chip, done a check on a card that recedes. Amber marks who must act: a left edge and the awaited
   * bird in an amber ring when a reply is owed, an amber pip on the reviewer when it was sent back.
   */
  function drawCard(cs, t, hues, now) {
    const pt = currentCardPos(cs, now);
    const A = cs.alpha ?? 1;
    if (A < 0.02) return;
    const dark = t === THEMES.dark;
    const cw = cs.w || 120;
    const ch = cs.h || CARD_H;
    const x0 = pt.x - cw / 2;
    const y0 = pt.y - ch / 2;
    const ownerNode = cs.ownerId ? nodes.get(cs.ownerId) : null;
    const reviewerNode = cs.reviewerId ? nodes.get(cs.reviewerId) : null;
    const awaitedNode = cs.awaitingId && cs.awaitingId !== cs.ownerId ? nodes.get(cs.awaitingId) : null;
    const ownerVariant = ownerNode?.agent?.variant;
    const hue = hues[ownerVariant] || t.ink3;
    const done = cs.lane === 'done';
    const wait = cardWait(cs);
    const tiny = cw < 104;
    const labelFirst = Boolean(cs.label && cw < 88);
    const isHi = cs.id === hoveredCardId || Boolean(cs.ownerId && cs.ownerId === hoveredId)
      || (focus?.kind === 'card' ? cs.id === focus.key : Boolean(cs.ownerId && cs.ownerId === selectedId));
    const fold = cs.hasDeliverable ? (tiny ? 7 : 8) : 0;
    const face = isHi ? t.cardHi : t.card;
    const recede = done && !isHi ? 0.55 : 1; // finished work steps back

    ctx.save();
    ctx.globalAlpha = A * (done && !isHi ? 0.5 : 1);
    if (!done) {
      ctx.shadowColor = t.cardShadow;
      ctx.shadowBlur = 5;
      ctx.shadowOffsetY = 1.5;
    }
    ctx.fillStyle = face;
    cardPath(x0, y0, cw, ch, 10, fold);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = A;
    if (wait === 'input') {
      // A reply is owed: the amber left edge, clipped to the card's own corners.
      ctx.save();
      cardPath(x0, y0, cw, ch, 10, fold);
      ctx.clip();
      ctx.fillStyle = t.amber;
      ctx.fillRect(x0, y0, 3, ch);
      ctx.restore();
    }
    const isCardLive = !done && cs.lane !== 'closed' && !replayHold && cs.source?.freshness?.live === true;
    const lastCardAtMs = Date.parse(String(cs.source?.freshness?.lastEventAt || ''));
    const isCardStale = !done && cs.lane !== 'closed' && !replayHold && !isCardLive
      && Number.isFinite(lastCardAtMs) && (Date.now() - lastCardAtMs >= 30 * 60 * 1000);
    const missingOnDisk = !replayHold && cs.source?.artifactCheck?.exists === false
      && (cs.lane === 'review' || cs.lane === 'done');
    ctx.strokeStyle = isHi ? hue : (isCardStale || missingOnDisk) ? `rgba(${t.amberRgb},0.46)` : t.cardEdge;
    ctx.lineWidth = isHi ? 1.4 : 1;
    cardPath(x0 + 0.5, y0 + 0.5, cw - 1, ch - 1, 9.5, fold);
    ctx.stroke();
    if (fold) {
      // A deliverable is attached: the corner is turned down (amber when an explicit path is missing on disk).
      const fx = x0 + cw - fold - 0.5, fy = y0 + fold + 0.5;
      ctx.fillStyle = missingOnDisk
        ? `rgba(${t.amberRgb},0.85)`
        : cs.source?.artifactCheck?.exists === true
          ? `rgba(${t.inkRgb},${dark ? 0.36 : 0.24})`
          : `rgba(${t.inkRgb},${dark ? 0.26 : 0.16})`;
      ctx.beginPath();
      ctx.moveTo(fx, y0 + 0.5);
      ctx.lineTo(x0 + cw - 0.5, fy);
      ctx.lineTo(fx + 2.2, fy);
      ctx.quadraticCurveTo(fx, fy, fx, fy - 2.2);
      ctx.closePath();
      ctx.fill();
    }

    // Owner: the bird itself, on a chip of its hue. No owner yet: an empty seat.
    const chipR = tiny ? 9 : 11;
    const chipX = x0 + (tiny ? 14 : 17);
    ctx.globalAlpha = A * recede;
    if (!labelFirst) {
      if (ownerNode) drawChip(chipX, pt.y, chipR, ownerVariant, t, hues);
      else drawSeat(chipX, pt.y, chipR - 2, t.ink3);
    }

    // The one slot on the right: who the card waits for, who is checking it, or that it is finished.
    const slotX = x0 + cw - (tiny ? 12 : 16);
    const slotR = tiny ? 7.5 : 9;
    const sender = reviewerNode && reviewerNode !== ownerNode ? reviewerNode : awaitedNode; // who sent it back
    let slot = done ? (cs.badge === '✓' ? 'check' : null) // the check is the acceptance, not the lane
      : wait === 'input' ? 'awaited'
        : wait === 'rework' ? (sender ? 'sender' : null)
          : cs.lane === 'review' ? 'reviewer' : null;
    const textX = labelFirst ? x0 + 7 : chipX + chipR + (tiny ? 5 : 7);
    const textEnd = withSlot => x0 + cw - (withSlot ? (tiny ? 23 : 31) : (tiny ? 8 : 11));
    if (labelFirst && slot !== 'check') slot = null;
    if (tiny && slot && !cs.label) {
      ctx.font = `600 9px ${FONT_UI}`;
      if (ctx.measureText(cs.tag || '').width > textEnd(true) - textX) slot = null;
    }
    // The amber pip sits in front of the beak of the bird that raised the finding (`side` -1: it faces left).
    const pip = (x, y, r, side) => {
      ctx.fillStyle = face;
      ctx.beginPath();
      ctx.arc(x + side * r * 0.72, y - r * 0.72, 4.3, 0, TAU);
      ctx.fill();
      ctx.fillStyle = t.amber;
      ctx.beginPath();
      ctx.arc(x + side * r * 0.72, y - r * 0.72, 3, 0, TAU);
      ctx.fill();
    };
    if (slot === 'check') {
      drawGlyph(ctx, slotX, pt.y, 'check', isHi ? t.ink : t.ink2, slotR / 8.2);
    } else if (slot === 'awaited') {
      const awaited = awaitedNode || (reviewerNode !== ownerNode ? reviewerNode : null);
      if (awaited) {
        drawChip(slotX, pt.y, slotR - 1.5, awaited.agent?.variant, t, hues, -1);
        ctx.strokeStyle = t.amber;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(slotX, pt.y, slotR + 1, 0, TAU);
        ctx.stroke();
      } else {
        drawSeat(slotX, pt.y, slotR - 1, t.amber); // asked, and nobody has picked it up
      }
    } else if (slot === 'sender') {
      drawChip(slotX, pt.y, slotR, sender.agent?.variant, t, hues, -1);
      pip(slotX, pt.y, slotR, -1);
    } else if (slot === 'reviewer') {
      const reviewer = reviewerNode || awaitedNode;
      if (reviewer) drawChip(slotX, pt.y, slotR, reviewer.agent?.variant, t, hues, -1);
      else drawSeat(slotX, pt.y, slotR - 2, t.ink3); // in review, no reviewer yet
    }
    if (wait === 'rework' && slot !== 'sender' && !labelFirst) pip(chipX, pt.y, chipR, 1);
    if (isCardLive) {
      // Real-time proof beacon: a crisp emerald pip on whichever bird is actively running right now.
      const liveCol = dark ? '#34d399' : '#10b981';
      const reviewerLive = slot === 'reviewer' && (reviewerNode?.agent?.state === 'active' || reviewerNode?.agent?.state === 'launching');
      const lx = labelFirst ? x0 + 6.5 : reviewerLive ? slotX - slotR * 0.72 : chipX + chipR * 0.72;
      const ly = labelFirst ? y0 + 6.5 : reviewerLive ? pt.y - slotR * 0.72 : pt.y + chipR * 0.68;
      if (!reducedMotion?.matches) {
        ctx.save();
        ctx.globalAlpha = A * (0.24 + 0.16 * Math.sin(now / 320));
        ctx.fillStyle = liveCol;
        ctx.beginPath();
        ctx.arc(lx, ly, 5.2, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = face;
      ctx.beginPath();
      ctx.arc(lx, ly, 3.9, 0, TAU);
      ctx.fill();
      ctx.fillStyle = liveCol;
      ctx.beginPath();
      ctx.arc(lx, ly, 2.7, 0, TAU);
      ctx.fill();
    }
    // Times it bounced back from review: a tally of up to three ink ticks in the corner under the slot.
    const bounces = done || cs.lane === 'closed' ? 0 : Math.min(3, cs.reworkCount || 0);
    if (bounces) {
      ctx.strokeStyle = t.ink2;
      ctx.lineWidth = 1.3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i < bounces; i++) {
        const bx = slotX + (i - (bounces - 1) / 2) * 3.6;
        ctx.moveTo(bx, y0 + ch - 6.7);
        ctx.lineTo(bx, y0 + ch - 3.2);
      }
      ctx.stroke();
    }

    // M1: a bird shared what it found on this card's thread. A filled diamond is a FINDING (it carries
    // evidence); an outline is a GUESS. Bottom-left corner, under the owner chip; the text is on hover.
    const shared = Array.isArray(cs.source?.findings) ? cs.source.findings : [];
    if (shared.length && cs.lane !== 'closed') {
      const proven = shared.some(f => f?.kind === 'finding');
      const mx = x0 + 6.5, my = y0 + ch - 6.5, r = tiny ? 2.6 : 3;
      ctx.beginPath();
      ctx.moveTo(mx, my - r); ctx.lineTo(mx + r, my); ctx.lineTo(mx, my + r); ctx.lineTo(mx - r, my); ctx.closePath();
      if (proven) { ctx.fillStyle = isHi ? t.ink : t.ink2; ctx.fill(); }
      else { ctx.strokeStyle = t.ink2; ctx.lineWidth = 1; ctx.stroke(); }
    }

    const textR = textEnd(Boolean(slot) || (bounces > 0 && !tiny));
    const textW = Math.max(10, textR - textX);
    const hairline = cs.lane === 'doing';

    ctx.globalAlpha = A;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = done && !isHi ? t.ink2 : t.ink;
    const closed = cs.lane === 'closed';
    const faceLabel = cs.label || cs.tag || '';
    const maxLines = cs.label && !closed ? 2 : 1;
    let lines = [];
    for (const px of tiny ? [10.5, 9.5, 9] : [11.5, 10.5, 9.5]) {
      const font = `600 ${px}px ${FONT_UI}`;
      lines = wrapTextLines(faceLabel, font, textW, maxLines)
        .map(line => ellipsizeSingleLine(line, font, textW));
      if (lines.every(line => !line.endsWith('…'))) break;
    }
    const textY = hairline || closed ? pt.y - (lines.length > 1 ? 8 : 6) : pt.y - (lines.length > 1 ? 5 : 0);
    lines.forEach((line, index) => ctx.fillText(line, textX, textY + index * 11));
    if (closed) {
      ctx.font = `500 9px ${FONT_UI}`;
      ctx.fillStyle = t.ink2;
      const label = closedLabel(cs);
      // The lane heading supplies the prefix on narrow cards. The tooltip keeps the full label.
      const compactLabel = cs.closedAs === 'not-started' ? 'Not started' : 'Unverified';
      ctx.fillText(ctx.measureText(label).width <= textW ? label : compactLabel, textX, pt.y + 7, textW);
    }

    if (hairline) {
      // Doing: the bar alone, in the hue of whoever is doing it. No figure.
      const prog = clamp(currentCardProgress(cs, now), 0, 100);
      const barY = pt.y + (lines.length > 1 ? 11 : 7);
      ctx.fillStyle = t.track;
      roundRect(ctx, textX, barY, textW, 2, 1);
      ctx.fill();
      if (prog > 0) {
        ctx.save();
        if (cs.source?.freshness && !isCardLive) ctx.globalAlpha = A * 0.38;
        ctx.fillStyle = hue;
        roundRect(ctx, textX, barY, Math.max(3, textW * (prog / 100)), 2, 1);
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.restore();
  }

  /** A message chip: calm amber-rimmed studio surface for emoji beats ('💬' / '⚠️'), neutral ink for routine strokes. */
  function drawMessageChip(x, y, r, beatKind, t, tail = false) {
    const style = BEAT_STYLE[beatKind] || BEAT_STYLE.sync;
    const hasEmoji = Boolean(style.emoji);
    const fill = hasEmoji ? t.board : style.tone === 'amber' ? t.amber : t.ink;
    const glyphColor = style.tone === 'amber' ? t.onAmber : t.board;
    ctx.save();
    ctx.shadowColor = t.boardShadow;
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = fill;
    ctx.beginPath();
    if (tail) {
      roundRect(ctx, x - r * 1.15, y - r, r * 2.3, r * 2, r * 0.72);
      ctx.fill();
      ctx.shadowColor = 'transparent';
      if (hasEmoji) {
        ctx.fillStyle = `rgba(${t.amberRgb},0.22)`;
        roundRect(ctx, x - r * 1.15, y - r, r * 2.3, r * 2, r * 0.72);
        ctx.fill();
        ctx.strokeStyle = t.amber;
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
      ctx.fillStyle = hasEmoji ? t.amber : fill;
      ctx.beginPath();
      ctx.moveTo(x - r * 0.34, y + r - 0.5);
      ctx.lineTo(x, y + r + r * 0.42);
      ctx.lineTo(x + r * 0.34, y + r - 0.5);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.arc(x, y, r, 0, TAU);
      ctx.fill();
      if (hasEmoji) {
        ctx.shadowColor = 'transparent';
        ctx.fillStyle = `rgba(${t.amberRgb},0.22)`;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = t.amber;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(x, y, r - 0.7, 0, TAU);
        ctx.stroke();
      }
    }
    ctx.restore();
    if (hasEmoji) drawEmoji(ctx, x, y, style.emoji, Math.round(r * 1.12));
    else drawGlyph(ctx, x, y, style.icon, glyphColor, r / 10.5);
  }

  function wrapTextLines(text, font, maxW, maxLines = 2) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return [];
    ctx.font = font;
    const words = clean.split(' ');
    const lines = [];
    let cur = '';
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const cand = cur ? `${cur} ${w}` : w;
      if (ctx.measureText(cand).width <= maxW || !cur) {
        cur = cand;
      } else {
        lines.push(cur);
        if (lines.length >= maxLines) {
          const prev = lines[lines.length - 1];
          let ell = prev;
          while (ell.length > 4 && ctx.measureText(`${ell}…`).width > maxW) ell = ell.slice(0, -1).trimEnd();
          lines[lines.length - 1] = `${ell}…`;
          return lines;
        }
        cur = w;
      }
    }
    if (cur) {
      if (ctx.measureText(cur).width > maxW) {
        let ell = cur;
        while (ell.length > 4 && ctx.measureText(`${ell}…`).width > maxW) ell = ell.slice(0, -1).trimEnd();
        cur = `${ell}…`;
      }
      lines.push(cur);
    }
    return lines.slice(0, maxLines);
  }

  function ellipsizeSingleLine(text, font, maxW) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return '';
    ctx.font = font;
    if (ctx.measureText(clean).width <= maxW) return clean;
    let ell = clean;
    while (ell.length > 4 && ctx.measureText(`${ell}…`).width > maxW) ell = ell.slice(0, -1).trimEnd();
    return `${ell}…`;
  }

  /** What birds and people type for a bird (@kavi); the display name is the harness's ("Codex #1"). */
  function birdHandle(id, a) {
    const handle = (plainText(a?.handle) || plainText(id).split('/').pop()).trim().replace(/^@/, '');
    return handle ? `@${handle}` : '';
  }

  /** The harness behind a bird ("Codex"), without the display name's running number ("Codex #1"). */
  function harnessLabel(a) {
    return (plainText(a?.provider) || agentCleanName(a)).replace(/\s*#\d+$/, '').trim();
  }

  function agentCleanName(a) {
    if (!a) return '';
    return (plainText(a.name) || plainText(a.provider) || plainText(a.id)).replace(/\s*\([^)]+\)\s*$/, '').trim();
  }

  /** R12: a bird on a card is named by the handle people type (@nettle), never "Claude Code #2". */
  function handleFor(id) {
    const key = plainText(id).trim();
    return key ? birdHandle(key, nodes.get(key)?.agent) : '';
  }

  /** R12: what the lead waits for, from its swarm's journal: "waiting on @aldo · 27m", else when it last wrote. */
  function leadWaitLine(a, wallTime) {
    const waiting = a?.isLead && isRecord(a.waiting) ? a.waiting : null;
    if (!waiting) return '';
    const age = iso => { const ms = Date.parse(String(iso || '')); return Number.isFinite(ms) ? ageText(Math.max(0, wallTime - ms)) : ''; };
    const on = Array.isArray(waiting.on) ? waiting.on.filter(w => hasText(w?.handle)) : [];
    if (on.length) {
      const since = age(on[0].since);
      return `waiting on ${on.slice(0, 2).map(w => `@${w.handle.replace(/^@/, '')}`).join(', ')}${on.length > 2 ? ` +${on.length - 2}` : ''}${since ? ` · ${since}` : ''}`;
    }
    const last = age(waiting.lastSentAt);
    const reports = Number(waiting.reportsSince) || 0;
    return last ? `last message ${last} ago${reports ? ` · ${reports} report${reports === 1 ? '' : 's'} since` : ''}` : '';
  }

  /** The display name behind an id on a card record; an id with no bird on stage keeps its last path part. */
  function resolveName(id) {
    const key = plainText(id);
    return agentCleanName(nodes.get(key)?.agent) || key.split('/').pop();
  }

  /** A meta row broken at its " · " separators into at most maxLines lines; what still overflows is cut. */
  function wrapMetaLines(text, font, maxW, maxLines = 2) {
    const parts = String(text || '').split(' · ').map(part => part.replace(/\s+/g, ' ').trim()).filter(Boolean);
    ctx.font = font;
    const lines = [];
    let cur = '';
    for (const part of parts) {
      const next = cur ? `${cur} · ${part}` : part;
      if (!cur || ctx.measureText(next).width <= maxW) { cur = next; continue; }
      lines.push(cur);
      cur = part;
    }
    if (cur) lines.push(cur);
    if (lines.length > maxLines) lines.splice(maxLines - 1, lines.length, lines.slice(maxLines - 1).join(' · '));
    return lines.map(line => ellipsizeSingleLine(line, font, maxW));
  }

  // M1: the newest FINDING or GUESS on the card's thread, its evidence and what would disprove it.
  function findingLine(list) {
    const shared = Array.isArray(list) ? list.filter(f => f && hasText(f.claim)) : [];
    if (!shared.length) return '';
    const f = shared[0];
    const by = hasText(f.by) ? ` @${String(f.by).trim()}` : '';
    const head = f.kind === 'finding' ? `◆ Finding${by}: ` : `◇ Guess${by} (no evidence): `;
    const parts = [head + plainText(f.claim).trim()];
    if (f.kind === 'finding' && hasText(f.evidence)) parts.push(`Evidence: ${plainText(f.evidence).trim()}`);
    if (hasText(f.doubt)) parts.push(`Could be wrong if: ${plainText(f.doubt).trim()}`);
    if (shared.length > 1) parts.push(`+${shared.length - 1} more on #thread`);
    return parts.join(' · ');
  }

  function cleanCardHoverProse(raw) {
    const str = plainText(raw);
    if (!str) return '';
    const taskTagMatch = /\[task\s*:\s*((?:\[[^\]\n]*\]|[^\]\n])+)\]/i.exec(str)?.[1];
    if (taskTagMatch) {
      const cleanedTag = taskTagMatch.replace(/^\s*\[[^\]]*\]\s*/, '').replace(/\s*\(#[\w-]+\)\s*$/, '').replace(/\s+/g, ' ').trim();
      if (cleanedTag) return cleanedTag;
    }
    const artifactTagMatch = /\[(?:artifact|deliverable)\s*:\s*([^\]\r\n]+)\]/i.exec(str)?.[1];
    if (/\bINDEPENDENT JUDGE REVIEW\b/i.test(str) && artifactTagMatch) {
      const base = artifactTagMatch.trim().split('/').pop();
      if (base) return `Independent review of ${base}`;
    }
    return str
      .replace(/\[(?:phase|artifact|deliverable|task|thread|files?)\s*:[^\]]*\]/gi, ' ')
      .replace(/<your\b[^>]*>/gi, ' ')
      .replace(/\((?:AMS|#|plus\s+\d+\s+distinct\s+fallback)[^)]*\)/gi, ' ')
      .replace(/\b(?:INDEPENDENT JUDGE REVIEW|DECOUPLED EXPLORATION|COUPLED EXECUTION|COMMIT\s*(?:&|AND)\s*PRUNE CONTEXT)\b[:\s-]*/gi, ' ')
      .replace(/^\s*(?:[-*>]\s*)?(?:open help request|handoff|candidate|committed candidate|task|request|fyi|note)\s*:\s*/i, '')
      .replace(/\b(?:round[- ]\d+\s+)?(?:[\w.-]+\s+){0,2}(?:v\d+\s+)?candidate\s+ready\s+for\s+(?:outside\s+)?(?:judge\s+)?(?:re-?)?(?:audit|review)\b[:.,\s-]*/gi, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[.,;:\s-]+|[.\s]+$/g, '')
      .trim();
  }

  function normHoverKey(text) {
    return String(text || '')
      .replace(/^(?:explore|proposal|independent review of|help needed)\s*:?\s*/i, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function buildCardHoverTooltip(cs, anchorX, aboveY, belowY, hues) {
    if (!cs) return null;
    const owner = cs.ownerId ? nodes.get(cs.ownerId) : null;
    const reviewer = cs.reviewerId ? nodes.get(cs.reviewerId) : null;
    const awaited = cs.awaitingId ? nodes.get(cs.awaitingId) : null;
    const hue = cardNeedsAttention(cs) ? THEMES.dark.amber : (owner ? hues[owner.agent?.variant] : null);
    const laneDef = boardLanes.find(l => l.id === cs.lane) || LANES[0];
    const pill = cs.lane === 'done' ? (cs.badge === '✓' ? 'Done ✓' : 'Done')
      : cs.lane === 'closed' ? closedLabel(cs) : laneDef.label;
    const pillTone = cardNeedsAttention(cs) ? 'amber' : 'neutral';

    const rawTask = cleanCardHoverProse(cs.source?.what || cs.source?.detail || cs.source?.title || cs.title || cs.tag || 'Task') || 'Task';
    const threadLabel = cs.thread
      ? String(cs.thread).replace(/^#/, '').replace(/[-_]+/g, ' ').trim().replace(/^./, c => c.toUpperCase())
      : '';
    const crypticTag = cs.tag && /\d/.test(cs.tag) && cs.tag.split(/\s+/).length === 1;
    const headTitle = cs.label
      || (crypticTag && threadLabel ? threadLabel : '')
      || cs.tag
      || shortCardTitle(rawTask, 'Task');

    const latestCandRaw = plainText(cs.source?.summary)
      || (Array.isArray(cs.candidates) && cs.candidates.length ? plainText(cs.candidates.at(-1)?.summary) : '');
    const cleanedCand = cleanCardHoverProse(latestCandRaw);
    const candSummary = cleanedCand.split(/\s+/).filter(Boolean).length >= 3 && cleanedCand.length >= 18
      && normHoverKey(cleanedCand) !== normHoverKey(headTitle)
      && normHoverKey(cleanedCand) !== normHoverKey(rawTask)
      ? cleanedCand
      : '';

    const headKey = normHoverKey(headTitle);
    const taskAddsDetail = Boolean(rawTask) && normHoverKey(rawTask) !== headKey;
    const body = taskAddsDetail && candSummary
      ? `${rawTask} — ${candSummary}`
      : taskAddsDetail
        ? rawTask
        : candSummary;
    // R8: a help card a bird took carries that bird's own line after the status ("@x is on it · "Reading the log"").
    const next = [plainText(cs.source?.next).trim(), plainText(cs.source?.said).trim()].filter(Boolean).join(' · ');

    const ownerLabel = handleFor(cs.ownerId) || 'Unclaimed';
    const verifiedByRaw = cs.source?.verifiedBy || '';
    const verifiedLabel = verifiedByRaw === 'room'
      ? 'Room receipt'
      : verifiedByRaw
        ? handleFor(verifiedByRaw)
        : '';
    const reviewerLabel = handleFor(cs.reviewerId);

    // AMS proof record: who judged from outside the contributors, and how many counterfactual checks
    // ran. The same bird is named once: a judge is not repeated as verifier or reviewer.
    const judgedLabel = !cs.judgedBy ? '' : cs.judgedBy === 'room' ? 'Room record' : handleFor(cs.judgedBy);

    const riderAlert = cs.source?.workType === 'human';
    // R8: a help card with no owner yet is not "Unclaimed" when a bird was asked for it. Its status line
    // ("asked @x · 2m") names that bird, so the owner part is left out instead of saying nobody has it.
    const asked = !owner && Boolean(cs.source?.askedHandle);
    // R12: nor is the lead's note to several birds. The hover names them where the owner would be, once: when
    // the status line already reads "Sent to @a, @b", the owner part is left out.
    const sentTo = !cs.ownerId && cs.sentTo?.length ? `Sent to ${cs.sentTo.map(handleFor).filter(Boolean).join(', ')}` : '';
    const metaParts = riderAlert ? [`From @${cs.source.requestedBy}`] : asked ? [] : sentTo ? (next.includes(sentTo) ? [] : [sentTo]) : [`Owner: ${ownerLabel}`];
    if (judgedLabel) metaParts.push(`Judged: ${judgedLabel}`);
    if (cs.lane === 'done' && verifiedLabel) {
      if (verifiedByRaw !== cs.judgedBy) metaParts.push(`Verified by: ${verifiedLabel}`);
    } else if (reviewerLabel && reviewerLabel !== ownerLabel && cs.reviewerId !== cs.judgedBy) {
      metaParts.push(`Reviewer: ${reviewerLabel}`);
    }
    if (cs.counterfactuals > 0) metaParts.push(`${cs.counterfactuals} counterfactual${cs.counterfactuals === 1 ? '' : 's'}`);
    if (cs.thread) metaParts.push(`#${cs.thread.replace(/^#/, '')}`);
    const rawDeliverable = plainText(
      cs.source?.deliverable
      || cs.source?.artifact
      || /\[(?:artifact|deliverable)\s*:\s*([^\]\r\n]+)\]/i.exec(String(cs.source?.detail || ''))?.[1]
      || '',
    ).replace(/\]$/, '').trim();
    const deliverableFile = rawDeliverable ? rawDeliverable.split('/').pop().trim() : '';
    if (deliverableFile) metaParts.push(`Deliverable: ${deliverableFile}`);
    const artCheck = isRecord(cs.source?.artifactCheck) ? cs.source.artifactCheck : null;
    if (artCheck) {
      if (artCheck.exists === true) {
        const modMs = Date.parse(String(artCheck.modifiedAt || ''));
        const modAge = Number.isFinite(modMs) ? ageText(Math.max(0, Date.now() - modMs)) : '';
        metaParts.push(`Disk ✓${modAge ? ` (${modAge === '<1m' ? 'just now' : `${modAge} ago`})` : ''}`);
      } else if (artCheck.exists === false) {
        metaParts.push('Missing on disk!');
      }
    }
    const evidence = cardEvidence(cs.source);
    metaParts.push(evidence.label, evidence.update);
    if (evidence.live && !replayHold) metaParts.push('Live');

    const hasExplicitEvidence = isRecord(cs.source?.provenance) || isRecord(cs.source?.freshness);
    let subtitle = '';
    if (hasExplicitEvidence && cs.lane !== 'closed') {
      if (evidence.live && !replayHold) {
        // R12: the bridge names the working bird it found on the card (its owner, its reviewer, or a bird
        // of the card whose last message is on the card's thread).
        const activeNode = [owner, cs.lane === 'review' ? (reviewer || awaited) : null, nodes.get(plainText(cs.source?.freshness?.liveBy))]
          .find(n => n?.agent?.state === 'active' || n?.agent?.state === 'launching');
        const handle = activeNode ? birdHandle(activeNode.agent?.id, activeNode.agent) : '';
        const stepCue = activeNode ? toolCue(activeNode.agent).title.toLowerCase() : '';
        subtitle = `🟢 Live now${handle ? ` (${handle}${stepCue ? ` · ${stepCue}` : ''})` : ''} · ${evidence.update} · ${evidence.label}`;
      } else if (!replayHold && ['todo', 'doing', 'review'].includes(cs.lane)) {
        const lastMs = Date.parse(String(cs.source?.freshness?.lastEventAt || ''));
        const idleMs = Number.isFinite(lastMs) ? Math.max(0, Date.now() - lastMs) : NaN;
        subtitle = Number.isFinite(idleMs) && idleMs >= 30 * 60 * 1000
          ? `⚠️ Stale (${ageText(idleMs)} idle · no agent active) · ${evidence.label}`
          : `⏸ Idle now (no agent active) · ${evidence.update} · ${evidence.label}`;
      } else if (cs.lane === 'done') {
        subtitle = `✓ Recorded · ${evidence.update} · ${evidence.label}`;
      }
    }
    const effectivePillTone = artCheck?.exists === false && (cs.lane === 'review' || cs.lane === 'done')
      ? 'amber'
      : pillTone;

    const waitKind = cardWait(cs);
    const awaitedLabel = handleFor(cs.awaitingId);
    let hint = 'Click to open #thread in Inspector';
    let hintTone = 'muted';
    if (riderAlert) {
      hint = 'Waiting for the human rider';
      hintTone = 'amber';
    } else if (waitKind === 'input') {
      hint = `Waiting on reply${awaitedLabel ? ` from ${awaitedLabel}` : ''} · Click to inspect`;
      hintTone = 'amber';
    } else if (waitKind === 'rework') {
      // R12: by whom, and who has to fix it (the owner), in the words the card's status line uses.
      const asker = reviewerLabel && reviewerLabel !== ownerLabel ? ` by ${reviewerLabel}` : '';
      hint = `Changes requested${asker}${cs.ownerId ? ` · ${ownerLabel} to fix` : ' · nobody assigned'}${cs.reworkCount > 0 ? ` (rework #${cs.reworkCount})` : ''} · Click to inspect`;
      hintTone = 'amber';
    } else if (cs.lane === 'review') {
      hint = `Awaiting independent verification${reviewerLabel ? ` by ${reviewerLabel}` : ''} · Click to inspect`;
    } else if (cs.reworkCount > 0 && cs.lane !== 'done' && cs.lane !== 'closed') {
      hint = `Rework #${cs.reworkCount} in progress · Click to inspect`;
    }
    // AMS: a card rejected again on the same candidate asks for a new one. Otherwise the latest
    // objection to that candidate says why it is where it is (an open question still comes first).
    // Only objections to the current candidate count: an objection answered by a newer CANDIDATE
    // is history, and stays in the archive the Inspector shows.
    const objections = cs.lane === 'closed' ? [] : currentObjections(cs);
    const lastObjection = objections.at(-1);
    if (cs.ideaBasinRisk && cs.lane !== 'done' && cs.lane !== 'closed') {
      hint = `Idea-basin risk${objections.length >= 2 ? ` (${objections.length} rejections)` : ''} · Propose a fresh CANDIDATE`;
      hintTone = 'amber';
    } else if (lastObjection && cs.lane !== 'done' && waitKind !== 'input') {
      // A current objection always has its reason (see currentObjections); a bare verdict reads "REJECT".
      const by = hasText(lastObjection.by) ? handleFor(lastObjection.by) : '';
      const reason = lastObjection.reason.replace(/\s+/g, ' ').trim();
      hint = reason.toUpperCase() !== 'REJECT'
        ? `Objection${by ? ` from ${by}` : ''}: ${reason}`
        : `Rejected${by ? ` by ${by}` : ''} · Click to inspect`;
      hintTone = waitKind === 'rework' ? 'amber' : 'muted';
    }

    return {
      x: anchorX,
      aboveY,
      belowY,
      hue,
      title: headTitle,
      subtitle,
      pill,
      pillTone: effectivePillTone,
      body,
      bodyLines: cs.label ? 4 : 2,
      meta: metaParts.join(' · '),
      metaLines: 4,
      hint: !next || lastObjection || cs.ideaBasinRisk ? hint : '',
      hintTone,
      extra: next,
      finding: findingLine(cs.source?.findings),
    };
  }

  /** The hover card for the AMS capsule: the phase, what it means or what is at risk, and the counts behind it. */
  function buildAmsHoverTooltip(t) {
    const ams = readAms(explicitAms);
    if (!ams || !amsZone) return null;
    const topLoop = ams.loops[0] || null;
    const flagged = ams.groupthink || ams.basin.length > 0 || Boolean(topLoop);
    const loopDest = topLoop
      ? (topLoop.suggestedAssignee
          ? `@${topLoop.suggestedAssignee}${topLoop.suggestedTool ? ` (${topLoop.suggestedTool})` : ''}`
          : topLoop.suggestedTool
            ? `a fresh ${topLoop.suggestedTool} peer`
            : 'another agent')
      : '';
    const shortLoopThread = topLoop && topLoop.thread.length > 26 ? `${topLoop.thread.slice(0, 25)}…` : topLoop?.thread || '';
    const body = ams.groupthink
      ? 'Heavy peer reading while exploring: agents may converge on one idea too early (groupthink).'
      : topLoop
        ? `Re-delegate @${topLoop.stalledExecutor} → ${loopDest} (${topLoop.rejectStreak} rejects on #${shortLoopThread}).`
        : ams.basin.length
          ? 'Repeated rejections of the same candidate. Archive the objection and backtrack to a fresh one.'
          : AMS_BODY[ams.phase];
    const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    const meta = [
      ams.candidates > 0 && plural(ams.candidates, 'candidate'),
      ams.judges > 0 && plural(ams.judges, 'outside judge'),
      ams.counterfactuals > 0 && plural(ams.counterfactuals, 'counterfactual'),
      // Coupling is the Explore reading, so it shows there even at 0%; elsewhere only when measured above 0.
      ams.coupling !== null && (ams.coupling > 0 || ams.phase === 'explore') && `Coupling ${ams.coupling}%`,
    ].filter(Boolean).join(' · ');
    const atRisk = [
      ...ams.basin.map(id => cardStates.get(id)?.tag).filter(Boolean),
      ...ams.loops.map(l => `#${l.thread}`),
    ];
    const pill = ams.topology || ams.title;
    return {
      x: (amsZone.x0 + amsZone.x1) / 2,
      aboveY: amsZone.y0 - 6,
      belowY: amsZone.y1 + 10,
      hue: ams.risk ? t.amber : null,
      title: `AMS · ${ams.title} Phase`,
      pill: pill[0].toUpperCase() + pill.slice(1),
      pillTone: flagged ? 'amber' : 'neutral',
      body,
      bodyLines: topLoop ? 3 : 2,
      meta,
      metaLines: 2,
      hint: atRisk.length ? `At risk: ${atRisk.join(' · ')}` : '',
      hintTone: atRisk.length ? 'amber' : 'muted',
    };
  }

  function drawTooltip(tip, t) {
    ctx.save();
    const dark = t === THEMES.dark;
    const padX = 12, padY = 9;
    const maxInnerW = Math.max(150, Math.min(316, width - 36));
    const titleFont = `600 12.5px ${FONT_UI}`;
    const pillFont = `600 10.5px ${FONT_UI}`;
    const bodyFont = `500 11.5px ${FONT_UI}`;
    const metaFont = `500 11px ${FONT_UI}`;
    const hintFont = `500 10.5px ${FONT_UI}`;

    // Legacy single-row fallback if `tip.parts` was supplied directly
    if (Array.isArray(tip.parts) && !tip.title) {
      const parts = tip.parts.filter(p => p.text);
      tip = {
        ...tip,
        title: parts[0]?.text || '',
        meta: parts.slice(1).map(p => p.text).join(' · '),
      };
    }

    ctx.font = pillFont;
    const pillText = String(tip.pill || '').trim();
    const pillW = pillText ? ctx.measureText(pillText).width + 14 : 0;
    const dotSpace = tip.hue ? 13 : 0;
    const headTitle = ellipsizeSingleLine(tip.title || '', titleFont, Math.max(80, maxInnerW - dotSpace - (pillW ? pillW + 10 : 0)));
    ctx.font = titleFont;
    const headRowW = dotSpace + ctx.measureText(headTitle).width + (pillW ? pillW + 12 : 0);

    const subLine = tip.subtitle ? ellipsizeSingleLine(tip.subtitle, metaFont, maxInnerW) : '';
    const bodyLines = tip.body ? wrapTextLines(tip.body, bodyFont, maxInnerW, tip.bodyLines || 2) : [];
    const metaLines = !tip.meta ? [] : tip.metaLines > 1
      ? wrapMetaLines(tip.meta, metaFont, maxInnerW, tip.metaLines)
      : [ellipsizeSingleLine(tip.meta, metaFont, maxInnerW)].filter(Boolean);
    const extraLines = tip.extra ? wrapTextLines(tip.extra, metaFont, maxInnerW, 3) : [];
    const findingLines = tip.finding ? wrapTextLines(tip.finding, metaFont, maxInnerW, 5) : [];
    const hintLine = tip.hint ? ellipsizeSingleLine(tip.hint, hintFont, maxInnerW) : '';
    const tokenLine = tip.tokens?.line ? ellipsizeSingleLine(tip.tokens.line, metaFont, maxInnerW) : '';
    const tokenSegs = tokenLine && Array.isArray(tip.tokens.segs) ? tip.tokens.segs : [];
    const tokenKey = tokenSegs.length && Array.isArray(tip.tokens.key) ? tip.tokens.key : [];

    let innerW = headRowW;
    ctx.font = bodyFont;
    for (const bl of bodyLines) innerW = Math.max(innerW, ctx.measureText(bl).width);
    ctx.font = metaFont;
    for (const ml of [subLine, ...metaLines, ...extraLines, ...findingLines, tokenLine].filter(Boolean)) innerW = Math.max(innerW, ctx.measureText(ml).width);
    if (hintLine) { ctx.font = hintFont; innerW = Math.max(innerW, ctx.measureText(hintLine).width); }
    innerW = clamp(Math.ceil(innerW), 120, maxInnerW);

    let innerH = 18; // header row
    if (subLine) innerH += 2 + 14;
    if (bodyLines.length) innerH += 5 + bodyLines.length * 15.5;
    if (metaLines.length) innerH += 5 + 14 * metaLines.length;
    if (extraLines.length) innerH += 5 + 14 * extraLines.length;
    if (findingLines.length) innerH += 5 + 14 * findingLines.length;
    // Key: a dot and "Label NN%" for every category in the bar, wrapped to the card width.
    const keyRows = [];
    if (tokenKey.length) {
      ctx.font = metaFont;
      let row = [], rowW = 0;
      for (const item of tokenKey) {
        const w = 10 + ctx.measureText(item.text).width;
        if (row.length && rowW + 12 + w > innerW) { keyRows.push(row); row = []; rowW = 0; }
        rowW += (row.length ? 12 : 0) + w;
        row.push({ ...item, w });
      }
      if (row.length) keyRows.push(row);
    }
    if (tokenLine) innerH += 5 + (tokenSegs.length ? 9 : 0) + 14 + keyRows.length * 14;
    if (hintLine) innerH += 4 + 13.5;

    const w = innerW + padX * 2;
    const h = Math.ceil(innerH + padY * 2);
    const x = clamp(tip.x - w / 2, 10, Math.max(10, width - w - 10));
    const wantAboveY = (tip.aboveY ?? (tip.y - h / 2)) - h;
    const wantBelowY = tip.belowY ?? ((tip.y ?? 0) + 16);
    let y = tip.preferBelow ? wantBelowY : wantAboveY;
    if (!tip.preferBelow && y < 12 && wantBelowY + h <= height - 10) {
      y = wantBelowY;
    } else if (tip.preferBelow && y + h > height - 12 && wantAboveY >= 10) {
      y = wantAboveY;
    }
    y = clamp(y, 10, Math.max(10, height - h - 10));

    ctx.shadowColor = dark ? 'rgba(4,2,10,0.68)' : 'rgba(38,30,66,0.22)';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = dark ? '#262235' : '#ffffff';
    roundRect(ctx, x, y, w, h, 11);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = tip.pillTone === 'amber' || tip.hintTone === 'amber'
      ? `rgba(${t.amberRgb},0.48)`
      : (dark ? 'rgba(255,255,255,0.14)' : 'rgba(29,26,38,0.14)');
    ctx.lineWidth = 1;
    roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 10.5);
    ctx.stroke();

    let cy = y + padY + 9;
    let hx = x + padX;
    if (tip.hue) {
      ctx.fillStyle = tip.hue;
      ctx.beginPath();
      ctx.arc(hx + 4, cy, 4, 0, TAU);
      ctx.fill();
      hx += 13;
    }
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = titleFont;
    ctx.fillStyle = t.ink;
    ctx.fillText(headTitle, hx, cy + 0.5);

    if (pillText) {
      const px0 = x + w - padX - pillW;
      const py0 = cy - 8.5;
      ctx.fillStyle = tip.pillTone === 'amber' ? `rgba(${t.amberRgb},0.18)` : t.track;
      roundRect(ctx, px0, py0, pillW, 17, 8.5);
      ctx.fill();
      ctx.font = pillFont;
      ctx.fillStyle = tip.pillTone === 'amber' ? (t.amberInk || t.amber) : t.ink2;
      ctx.textAlign = 'center';
      ctx.fillText(pillText, px0 + pillW / 2, cy + 0.5);
      ctx.textAlign = 'left';
    }

    cy += 9;
    if (subLine) {
      cy += 2 + 7;
      ctx.font = metaFont;
      ctx.fillStyle = t.ink2;
      ctx.fillText(subLine, x + padX, cy);
      cy += 7;
    }
    if (bodyLines.length) {
      cy += 5;
      ctx.font = bodyFont;
      ctx.fillStyle = dark ? 'rgba(244,240,234,0.92)' : 'rgba(29,26,38,0.88)';
      for (const bl of bodyLines) {
        cy += 7.5;
        ctx.fillText(bl, x + padX, cy);
        cy += 8;
      }
    }
    if (metaLines.length) {
      cy += 5;
      ctx.font = metaFont;
      ctx.fillStyle = t.ink2;
      for (const ml of metaLines) {
        cy += 7;
        ctx.fillText(ml, x + padX, cy);
        cy += 7;
      }
    }
    if (hintLine) {
      cy += 4 + 6.5;
      ctx.font = hintFont;
      ctx.fillStyle = tip.hintTone === 'amber' ? (t.amberInk || t.amber) : t.ink3;
      ctx.fillText(hintLine, x + padX, cy);
      cy += 7;
    }
    if (extraLines.length) {
      cy += 5;
      ctx.font = metaFont;
      ctx.fillStyle = t.ink2;
      for (const line of extraLines) {
        cy += 7;
        ctx.fillText(line, x + padX, cy);
        cy += 7;
      }
    }
    if (findingLines.length) {
      cy += 5;
      ctx.font = metaFont;
      ctx.fillStyle = dark ? 'rgba(244,240,234,0.86)' : 'rgba(29,26,38,0.8)';
      for (const line of findingLines) {
        cy += 7;
        ctx.fillText(line, x + padX, cy);
        cy += 7;
      }
    }
    if (tokenLine) {
      cy += 5;
      if (tokenSegs.length) {
        // Thin segmented bar: 5px, 2px surface gaps, rounded ends; uncategorised stays track.
        const colors = TOKEN_COLORS[dark ? 'dark' : 'light'];
        const gaps = 2 * (tokenSegs.length - 1);
        let sx = x + padX;
        ctx.save();
        roundRect(ctx, sx, cy, innerW, 5, 2.5);
        ctx.fillStyle = t.track;
        ctx.fill();
        ctx.clip();
        for (const seg of tokenSegs) {
          const sw = Math.max(1, seg.frac * (innerW - gaps));
          if (seg.key !== 'uncategorised') {
            ctx.fillStyle = colors[seg.key];
            ctx.fillRect(sx, cy, sw, 5);
          }
          sx += sw + 2;
        }
        ctx.restore();
        cy += 9;
      }
      ctx.font = metaFont;
      ctx.fillStyle = t.ink2;
      cy += 7;
      ctx.fillText(tokenLine, x + padX, cy);
      cy += 7;
      const colors = TOKEN_COLORS[dark ? 'dark' : 'light'];
      for (const row of keyRows) {
        cy += 7;
        let kx = x + padX;
        for (const item of row) {
          ctx.beginPath();
          ctx.arc(kx + 3.5, cy, 3.5, 0, TAU);
          if (item.key === 'uncategorised') { ctx.strokeStyle = t.ink3; ctx.lineWidth = 1; ctx.stroke(); }
          else { ctx.fillStyle = colors[item.key]; ctx.fill(); }
          ctx.fillStyle = t.ink2;
          ctx.fillText(item.text, kx + 10, cy);
          kx += item.w + 12;
        }
        cy += 7;
      }
    }

    ctx.restore();
  }

  function wingBeat(now, phase, animate) {
    return animate ? 0.35 + Math.sin(now / 420 * TAU + phase) * 0.45 : 0.52;
  }

  function foodY(node, y) {
    return y + birdSize(node.agent) * 0.63;
  }

  function drawFood(node, x, y, size, t) {
    const { pct } = weeklyCapacity(node.agent.capacity);
    const step = size < 36 ? 5.8 : 8;
    const radius = size < 36 ? 1.75 : 2.55;
    ctx.save();
    ctx.strokeStyle = t.ink3;
    ctx.fillStyle = pct > 0 && pct <= 20 ? t.amber : t.ink;
    ctx.lineWidth = 0.8;
    for (let index = 0; index < 5; index++) {
      const seedX = x + step * (index - 2);
      const portion = pct === null ? 0 : clamp(pct / 20 - index, 0, 1);
      ctx.beginPath();
      ctx.ellipse(seedX, y, radius, radius * 0.74, -0.56, 0, TAU);
      if (portion === 1) {
        ctx.fill();
        continue;
      }
      ctx.setLineDash(pct === null ? [1.25, 1.1] : []);
      ctx.stroke();
      if (portion > 0) {
        ctx.save();
        ctx.clip();
        ctx.fillRect(seedX - radius, y - radius, 2 * radius * portion, 2 * radius);
        ctx.restore();
      }
    }
    ctx.restore();
  }

  function drawStallMark(x, y, r, t) {
    ctx.save();
    ctx.strokeStyle = t.ink3;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.stroke();

    const badgeX = x + r * Math.SQRT1_2;
    const badgeY = y - r * Math.SQRT1_2;
    ctx.fillStyle = t.board;
    ctx.beginPath();
    ctx.arc(badgeX, badgeY, 6, 0, TAU);
    ctx.fill();
    ctx.fillStyle = t.ink2;
    ctx.fillRect(badgeX - 2.5, badgeY - 3, 1.5, 6);
    ctx.fillRect(badgeX + 1, badgeY - 3, 1.5, 6);
    ctx.restore();
  }

  function drawBirdMark(mark, ticks, wallTime, flip, size, t, now, animate) {
    if (mark.silent) return;
    if (mark.stalled) {
      drawStallMark(mark.x, mark.y, mark.r, t);
      return;
    }
    if (mark.kind === 'working') {
      const recent = ticks.filter(tick => wallTime - tick.time < TICK_LIFETIME_MS).slice(0, 10);
      ctx.save();
      ctx.strokeStyle = t.ink2;
      ctx.lineWidth = 1.6;
      ctx.lineCap = 'round';
      recent.forEach((tick, index) => {
        const age = (wallTime - tick.time) / TICK_LIFETIME_MS;
        const x = mark.x - flip * (size * 0.55 + index * 7 + (animate ? age * 12 : 0));
        ctx.globalAlpha = animate ? 0.8 * (1 - age) : 0.7;
        ctx.beginPath();
        ctx.moveTo(x, mark.y);
        ctx.lineTo(x - flip * 4, mark.y);
        ctx.stroke();
      });
      ctx.restore();
      return;
    }

    ctx.save();
    ctx.lineWidth = 1.4;
    ctx.lineCap = 'round';
    ctx.strokeStyle = mark.kind === 'asking' ? t.amber : t.ink3;
    if (mark.ring) {
      if (mark.kind === 'asking' && animate) ctx.globalAlpha = 0.82 + Math.sin(now / 3800 * TAU) * 0.15;
      ctx.beginPath();
      ctx.arc(mark.x, mark.y, mark.r, 0, TAU);
      ctx.stroke();
    } else if (mark.kind === 'reviewing' && mark.target) {
      ctx.setLineDash([1, 5]);
      ctx.beginPath();
      ctx.moveTo(mark.x, mark.y);
      ctx.lineTo(mark.target.x, mark.target.y);
      ctx.stroke();
    } else if (mark.kind !== 'reviewing') {
      ctx.font = `700 13px ${FONT_UI}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = mark.kind === 'grounded' ? t.error : t.ink2;
      ctx.fillText(mark.kind === 'done' ? '✓' : mark.kind === 'rework' ? '↺' : '×', mark.x, mark.y);
    }
    ctx.restore();
  }

  function drawFirstSpark(spark, node, size, t, now, animate) {
    const y = node.drawY - size * 0.59;
    ctx.save();
    ctx.font = `600 10px ${FONT_UI}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label = `NEW · ${spark.label.toLowerCase()}`;
    const w = ctx.measureText(label).width + 18;
    const x = clamp(node.drawX, w / 2 + 8, width - w / 2 - 8);
    ctx.globalAlpha = animate ? clamp((spark.until - now) / 400, 0, 1) : 1;
    if (animate) {
      ctx.strokeStyle = t.ink2;
      ctx.beginPath();
      ctx.moveTo(x - 12, y + 9);
      ctx.lineTo(x - 24, y + 15);
      ctx.stroke();
    }
    ctx.fillStyle = t.card;
    roundRect(ctx, x - w / 2, y - 9, w, 18, 9);
    ctx.fill();
    ctx.fillStyle = t.ink;
    ctx.fillText(label, x, y);
    ctx.restore();
  }

  function frame(now) {
    rafId = null;
    if (!alive) return;
    const dpr = window.devicePixelRatio || 1;
    const dark = media ? media.matches : true;
    const t = dark ? THEMES.dark : THEMES.light;
    const theme = dark ? 'dark' : 'light';
    const hues = Object.fromEntries(VARIANTS.map(v => [v, starlingPalette(v, theme).body]));
    const allowMotion = !reducedMotion?.matches;
    const compact = isCompact();
    settleNodes(now);
    if (murm && now - murm.t0 >= murm.D) endMurmuration();
    poseFlock(now);
    const g = boardGeometry();
    const { br } = g;
    const cardsArr = [...cardStates.values()];
    // A card that is changing lanes glides over the ones staying put; the latest mover on top.
    const cardsByDepth = [...cardsArr].sort((a, b) => (a.moveAt ? a.laneSeq || 0 : -1) - (b.moveAt ? b.laneSeq || 0 : -1));
    // The "! N" counter is also the stuck filter, so it never shows fewer than the board has in amber.
    const sum = { ...(explicitSummary || computeSummaryFromCards(cardsArr)) };
    sum.blocked = Math.max(Number(sum.blocked) || 0, cardsArr.filter(cardNeedsAttention).length);

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    drawSky(t, now);
    drawWires(t);
    drawBoardShell(g, t, sum, now, lanesNow(now));

    // Draw a work tether for the inspected card. Reviewers point to their exact card.
    // Cards ease toward full strength, the focus dim, or nothing (folded into Done's "+N").
    for (const cs of cardsArr) {
      const to = cardAlphaTarget(cs);
      cs.alpha = cs.alpha === undefined || !allowMotion ? to : Math.abs(to - cs.alpha) < 0.01 ? to : cs.alpha + (to - cs.alpha) * 0.22;
    }
    const tetherIsHot = cs => {
      if (focus?.kind === 'card') return cs.id === focus.key || cs.id === hoveredCardId;
      const actorId = cs.lane === 'review' && cs.reviewerId ? cs.reviewerId : cs.ownerId;
      return cs.id === hoveredCardId || (actorId && (actorId === hoveredId || actorId === selectedId));
    };
    for (const cs of cardsByDepth) drawCard(cs, t, hues, now);
    for (const cs of cardsArr) if (cs.lane !== 'review' && tetherIsHot(cs)) drawTether(cs, t, hues, now, true);

    // Ripples
    for (let i = ripples.length - 1; i >= 0; i--) {
      const rp = ripples[i];
      if (now < rp.born) continue;
      const k = (now - rp.born) / rp.duration;
      if (k >= 1) { ripples.splice(i, 1); continue; }
      ctx.save();
      ctx.strokeStyle = rp.tone === 'amber' ? t.amber : rp.color || t.ink;
      ctx.globalAlpha = (1 - k) * 0.5;
      ctx.lineWidth = 1.8 * (1 - k * 0.5);
      ctx.beginPath();
      ctx.arc(rp.x, rp.y, 12 + easeOutCubic(k) * rp.maxR, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    // Fledglings (native subagents)
    let hoverTooltip = null;
    const cSize = chickSize();
    for (const [ck, cn] of childNodes.entries()) {
      const parent = nodes.get(cn.parentId);
      if (!parent) continue;
      const pose = cn.pose;
      const pt = { x: cn.drawX, y: cn.drawY };
      const hue = hues[cn.variant] || t.ink2;
      const working = cn.child?.state === 'active' || cn.child?.state === 'launching';
      const isHoveredChild = ck === hoveredChildKey;
      const stall = findChildStall(cn);
      cn.animatesState = working && !stall && !stageEnded && !replayHold;
      const cFlip = pose && pose.k > 0.03 ? pose.flip : cn.homeX <= parent.x ? 1 : -1;
      const cGrounded = pose ? pose.grounded : 1;
      const lastMs = cn.child?.lastActiveAt ? (typeof cn.child.lastActiveAt === 'number' ? cn.child.lastActiveAt : Date.parse(cn.child.lastActiveAt)) : NaN;
      const idleAgeMs = Number.isFinite(lastMs) ? Math.max(0, Date.now() - lastMs) : NaN;
      const isParkedOld = !working && Number.isFinite(idleAgeMs) && idleAgeMs > 20 * 60 * 1000;
      const hasWorkEvidence = Boolean((cn.child?.steps && cn.child.steps > 0) || cn.child?.summary || cn.child?.turnsCompleted);

      if (cGrounded > 0.04) {
        ctx.save();
        ctx.globalAlpha = cGrounded;
        const px0 = parent.drawX ?? parent.x;
        const py0 = parent.drawY ?? parent.y;
        // Live tether between a working (or hovered) fledgling and its parent collaborator.
        ctx.strokeStyle = hue;
        ctx.globalAlpha = cGrounded * (working ? 0.46 : 0.28);
        ctx.lineWidth = working ? 1.3 : 1;
        if (!working) ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y);
        ctx.quadraticCurveTo((pt.x + px0) / 2, Math.min(pt.y, py0) - 10, px0, py0);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.restore();
      }

      const socialPt = lastSocial && lastSocial.until > now ? lastSocial : null;
      const micro = sampleMicroLife(cn.life, now, allowMotion, {
        x: pt.x,
        y: pt.y,
        flip: cFlip,
        isWorking: working || Boolean(stall),
        gliding: cn.child?.state === 'listening',
        focusPt: { x: parent.x, y: parent.y - 12 },
        socialPt,
      });
      ctx.save();
      if (stall) ctx.globalAlpha = 0.85;
      else if (isParkedOld && !isHoveredChild && cGrounded > 0.5) ctx.globalAlpha = 0.68;
      drawBird(ctx, pt.x, pt.y - micro.hop * cGrounded, cSize, {
        variant: cn.variant,
        theme,
        chick: true,
        blink: micro.blink,
        flap: pose ? pose.flap : cn.animatesState ? wingBeat(now, cn.life.phase, allowMotion) : micro.flap,
        look: micro.look,
        lookY: micro.lookY,
        headPitch: micro.headPitch * cGrounded,
        tailPitch: micro.tailPitch * cGrounded,
        breath: micro.breath * cGrounded,
        flip: cFlip,
        tilt: pose ? pose.tilt + micro.tilt * cGrounded : micro.tilt,
        airborne: Boolean(pose && pose.k > 0),
        dense: compact,
      });
      ctx.restore();
      if (stall) drawStallMark(pt.x, pt.y, cSize * 0.62, t);

      if (isHoveredChild) {
        const ch = cn.child || {};
        const rawChildTitle = String(ch.name || 'Native Subagent').trim();
        const roleTitle = ch.role
          ? (ch.role.startsWith('/') ? `Subagent ${ch.role}` : String(ch.role))
          : rawChildTitle.replace(/\s*\([^)]*\)\s*$/, '');
        const pName = agentCleanName(parent?.agent) || 'Parent agent';
        const ageMin = Number.isFinite(idleAgeMs) ? Math.floor(idleAgeMs / 60000) : null;
        const ageLabel = ageMin === null ? '' : ageMin < 1 ? '<1m ago' : ageMin < 60 ? `${ageMin}m ago` : `${Math.floor(ageMin / 60)}h ago`;
        const pill = stall ? 'Stalled' : working
          ? 'Working now'
          : hasWorkEvidence
            ? `Standby${ageLabel ? ' · ' + ageLabel : ''}`
            : 'Idle';
        const body = ch.summary
          ? String(ch.summary)
          : working
            ? `Actively executing delegated subagent work for ${pName}.`
            : `Standing by after initial spawn (${rawChildTitle}).`;
        const metaParts = [
          ch.steps ? `${ch.steps} steps` : '',
          ch.turnsCompleted ? `${ch.turnsCompleted} ${ch.turnsCompleted === 1 ? 'turn' : 'turns'} done` : '',
          ch.kind && ch.kind !== 'codex' ? ch.kind : '',
          ch.model ? `${ch.model}${ch.effort ? ` (${ch.effort})` : ''}` : '',
          Number.isFinite(Date.parse(stall?.since)) ? `No step for ${ageText(Math.max(0, Date.now() - Date.parse(stall.since)))}` : '',
          `Parent: ${pName}`,
        ].filter(Boolean);
        hoverTooltip = {
          x: pt.x,
          aboveY: pt.y - cSize * 0.65 - 8,
          belowY: pt.y + cSize * 0.65 + 8,
          hue,
          title: roleTitle || 'Native Subagent',
          pill,
          body,
          meta: metaParts.join(' · '),
          hint: 'Click to inspect subagent activity in drawer',
        };
      }
    }

    if (hoveredCardId && cardStates.has(hoveredCardId)) {
      const cs = cardStates.get(hoveredCardId);
      const pt = currentCardPos(cs, now);
      hoverTooltip = buildCardHoverTooltip(cs, pt.x, pt.y - CARD_H / 2 - 8, pt.y + CARD_H / 2 + 8, hues);
    } else if (hoveredZone && !hoveredId) {
      const curLanes = lanesNow(now);
      if (hoveredZone.startsWith('cell:')) {
        const cid = hoveredZone.slice(5);
        const cs = cardStates.get(cid);
        const cz = cellZones.find(z => z.cardId === cid);
        if (cs && cz) {
          hoverTooltip = buildCardHoverTooltip(cs, cz.cx, cz.y0 - 6, cz.y1 + 8, hues);
        }
      } else if (hoveredZone.startsWith('lane:')) {
        const lid = hoveredZone.slice(5);
        if (lid === 'help' && !stageEnded && curLanes[0]) {
          const at = curLanes[0];
          const split = lastTodoSplit || computeTodoSplit(g, 0, 0);
          const helpCnt = [...cardStates.values()].filter(cs => !cs.hidden && isHelpTodoCard(cs)).length;
          const inForce = focus?.kind === 'lane' && focus.key === 'help';
          const resolved = wholeCount(explicitHelpMetrics?.resolvedHelp);
          const medMs = finiteNumber(explicitHelpMetrics?.medianClaimMs);
          const speedLabel = medMs !== null && medMs >= 0
            ? (medMs < 1000 ? `${Math.round(medMs)}ms` : `${(medMs / 1000).toFixed(1)}s`)
            : '';
          hoverTooltip = {
            x: at.x + at.w / 2,
            aboveY: split.helpY - 6,
            belowY: split.helpY + LANE_H + 6,
            title: 'Help (Unassigned To do)',
            pill: `${helpCnt} open${resolved > 0 ? ` · ${resolved} ✓` : ''}`,
            body: 'Unassigned cries for help, stall checks, and takeovers waiting for a free peer to claim into Doing.',
            ...(resolved > 0 || speedLabel
              ? { meta: [resolved > 0 ? `${resolved} peer help items resolved` : '', speedLabel ? `${speedLabel} median claim` : ''].filter(Boolean).join(' · ') }
              : {}),
            hint: helpCnt > 0 ? (inForce ? 'Filtered to Help · Click to show all' : 'Click to filter board to Help cards') : 'No open cries for help right now',
          };
        } else {
          const li = boardLanes.findIndex(l => l.id === lid);
          const lane = boardLanes[li];
          const at = curLanes[li];
          if (lane && at) {
            const cnt = lid === 'todo' && !stageEnded
              ? Math.max(sum.todo || 0, [...cardStates.values()].filter(cs => !cs.hidden && cs.lane === 'todo' && !isHelpTodoCard(cs)).length)
              : (sum[lid] || 0);
            const inForce = focus?.kind === 'lane' && focus.key === lid;
            hoverTooltip = {
              x: at.x + at.w / 2,
              aboveY: g.wellY - 6,
              belowY: g.wellY + LANE_H + 6,
              title: `${lane.label} Column`,
              pill: `${cnt} ${cnt === 1 ? 'task' : 'tasks'}`,
              body: lane.desc,
              hint: cnt > 0 ? (inForce ? 'Filtered to this column · Click to show all' : 'Click to filter board to this column') : 'No tasks currently in this stage',
            };
          }
        }
      } else if (hoveredZone === 'pct' && pctZone) {
        hoverTooltip = {
          x: (pctZone.x0 + pctZone.x1) / 2,
          aboveY: pctZone.y0 - 6,
          belowY: pctZone.y1 + 10,
          title: stageEnded ? 'Final Verification' : 'Overall Swarm Progress',
          pill: sum.total > 0 || !stageEnded ? `${Math.round(currentMasterPct(now))}%` : '',
          body: stageEnded ? 'Share of board cards independently verified at closure.' : 'Aggregate progress across all active tasks on this board.',
          meta: stageEnded
            ? `${sum.done} verified · ${sum.unverified || 0} closed unverified · ${sum.notStarted || 0} closed unstarted`
            : `${sum.done} done · ${sum.review} review · ${sum.doing} doing · ${sum.todo} queued`,
        };
      } else if (hoveredZone === 'done-frac' && doneFracZone) {
        hoverTooltip = {
          x: (doneFracZone.x0 + doneFracZone.x1) / 2,
          aboveY: doneFracZone.y0 - 6,
          belowY: doneFracZone.y1 + 10,
          title: 'Verified Complete',
          pill: `${sum.done}/${sum.total} ✓`,
          body: 'Tasks only reach Done after independent peer acceptance or a room receipt (no self-certification).',
        };
      } else if (hoveredZone === 'stuck' && stuckZone) {
        // The rider's counter says what the rider has to decide, card by card, by the card's own title.
        const inForce = focus?.kind === 'rider';
        const riderCards = cardsArr.filter(cardNeedsRider);
        const decisions = riderCards.slice(0, 2).map(c => {
          const review = c.source?.review;
          if (review?.state === 'stuck') return [plainText(review.text), plainText(review.decide)].filter(Boolean).join(' ');
          // The question itself, whole: this is the one text the rider has to read.
          const from = plainText(c.source?.requestedBy);
          const asked = plainText(c.source?.detail || c.source?.title || '').replace(/\s+/g, ' ').trim() || cardSentenceTitle(c);
          return `${from ? `@${from} asks you: ` : ''}${asked.length > 260 ? `${asked.slice(0, 259).trimEnd()}…` : asked}`;
        });
        if (riderCards.length > 2) decisions.push(`+${riderCards.length - 2} more`);
        hoverTooltip = {
          x: (stuckZone.x0 + stuckZone.x1) / 2,
          aboveY: stuckZone.y0 - 6,
          belowY: stuckZone.y1 + 10,
          hue: t.amber,
          title: `${CUE.attention} Your decision`,
          pill: `${riderCards.length} for you`,
          pillTone: 'amber',
          body: decisions.join(' · '),
          bodyLines: 7,
          hint: inForce ? 'Showing only these cards · Click to clear filter' : 'Click to filter board to these cards',
          hintTone: 'amber',
        };
      } else if (hoveredZone === 'queue' && queueZone) {
        // The swarm's queue: who each waiting card is with, and (by title) what waits. Plain colour.
        const inForce = focus?.kind === 'queue';
        const queueCards = cardsArr.filter(swarmWait);
        const WAITS = { review: 'in review', merge: 'waiting for the merge', reply: 'needs reply', fix: 'changes requested' };
        const named = queueCards.slice(0, 3).map(c => `${cardSentenceTitle(c)} (${WAITS[swarmWait(c)]})`);
        if (queueCards.length > 3) named.push(`+${queueCards.length - 3} more`);
        hoverTooltip = {
          x: (queueZone.x0 + queueZone.x1) / 2,
          aboveY: queueZone.y0 - 6,
          belowY: queueZone.y1 + 10,
          title: 'Waiting in the swarm',
          pill: `${queueCards.length} waiting`,
          pillTone: 'neutral',
          body: swarmQueueLine(queueCards),
          bodyLines: 3,
          meta: named.join(' · '),
          metaLines: 3,
          hint: inForce ? 'Showing only these cards · Click to clear filter' : 'The birds handle these · Click to filter',
        };
      } else if (hoveredZone === 'ams' && amsZone) {
        hoverTooltip = buildAmsHoverTooltip(t);
      } else if (hoveredZone === 'hidden-more' && hiddenMoreZone) {
        hoverTooltip = {
          x: hiddenMoreZone.cx,
          aboveY: hiddenMoreZone.y0 - 6,
          belowY: hiddenMoreZone.y1 + 8,
          title: `+${hiddenCards} more ${hiddenCards === 1 ? 'card' : 'cards'} off the board`,
          pill: hiddenOpen ? `${hiddenOpen} open` : 'All settled',
          pillTone: hiddenOpen ? 'amber' : 'neutral',
          body: hiddenOpen
            ? `${hiddenOpen} of these ${hiddenOpen === 1 ? 'is still open and counts' : 'are still open and count'} against completion.`
            : 'All of these are finished or closed.',
          bodyLines: 3,
          hint: 'Use Find to look one up',
        };
      } else if (hoveredZone === 'done-more' && doneMoreZone) {
        const hiddenCards = [...cardStates.values()].filter(cs => cs.lane === 'done' && cs.hidden);
        const allAccepted = hiddenCards.every(cs => cs.badge === '✓');
        const hiddenDone = hiddenCards
          .map(cs => String(cs.source?.detail || cs.source?.title || cs.title || cs.tag).trim());
        hoverTooltip = {
          x: doneMoreZone.cx,
          aboveY: doneMoreZone.y0 - 6,
          belowY: doneMoreZone.y1 + 8,
          title: `+${donePill.n} Earlier ${allAccepted ? 'Verified ' : ''}${donePill.n === 1 ? 'Task' : 'Tasks'}`,
          pill: allAccepted ? 'Done ✓' : 'Done',
          body: hiddenDone.length ? hiddenDone.join(' · ') : 'Completed earlier in this swarm session.',
          hint: 'Click to focus Done column',
        };
      }
    }

    // In-flight messages: a tapering trail in the sender's hue, led by a message chip.
    const activeSenders = new Set();
    for (let i = pulses.length - 1; i >= 0; i--) {
      const p = pulses[i];
      if (now < p.born) continue;
      const k = (now - p.born) / p.duration;
      if (k >= 1) {
        const endPt = resolveEndpoint(p.toId, p.toCardId, now);
        if (endPt && (p.beatKind === 'finding' || p.beatKind === 'fix' || p.beatKind === 'verified' || p.beatKind === 'claim')) {
          ripples.push({ x: endPt.x, y: endPt.y, tone: p.beatKind === 'finding' ? 'amber' : 'ink', born: now, duration: 520, maxR: 34 });
        }
        pulses.splice(i, 1);
        continue;
      }
      if (p.fromId) activeSenders.add(p.fromId);
      const a = resolveEndpoint(p.fromId, p.fromCardId, now);
      const b = resolveEndpoint(p.toId, p.toCardId, now);
      if (!a || !b) { pulses.splice(i, 1); continue; }
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const bow = Math.min(46, len * 0.18);
      const ctrl = { x: (a.x + b.x) / 2 + (-dy / len) * bow, y: (a.y + b.y) / 2 + (dx / len) * bow };
      const eased = easeOutCubic(k);
      const pt = quadPoint(a, ctrl, b, eased);
      const style = BEAT_STYLE[p.beatKind] || BEAT_STYLE.sync;
      const trail = style.tone === 'amber' ? t.amber : style.tone === 'who' ? hues[p.variant] || t.ink : t.ink;

      ctx.save();
      ctx.strokeStyle = trail;
      ctx.lineCap = 'round';
      for (let step = 1; step <= 7; step++) {
        const tPrev = Math.max(0, eased - step * 0.03);
        const tCur = Math.max(0, eased - (step - 1) * 0.03);
        const p1 = quadPoint(a, ctrl, b, tPrev);
        const p2 = quadPoint(a, ctrl, b, tCur);
        ctx.globalAlpha = (1 - step / 8) * 0.6;
        ctx.lineWidth = (8 - step) * 0.62;
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      }
      ctx.restore();
      drawMessageChip(pt.x, pt.y, compact ? 8 : 9.5, p.beatKind, t);
    }

    // The flock, each bird wearing the progress of the card it is driving.
    for (const [id, n] of nodes.entries()) {
      const a = n.agent;
      const hue = hues[a.variant] || t.ink2;
      const size = birdSize(a);
      const isSelected = id === selectedId;
      const isHovered = id === hoveredId && !hoveredChildKey;
      const isLit = isHovered || (focus?.kind === 'variant' && focus.key === a.variant); // its harness is the focus
      const activeCard = findActiveCardForBird(id, a);

      const state = birdState(id, a, activeCard);
      const isBlocked = state === 'asking';
      const isRunning = state === 'working';
      const needsRework = state === 'rework';
      const isReviewerOnCard = state === 'reviewing';
      const ringR = size * 0.61;
      const pose = n.pose;
      const px = n.drawX, py = n.drawY;
      const grounded = pose ? pose.grounded : 1;
      const mark = computeBirdMark(id, n, now);
      const wallTime = Date.now();
      const ticks = n.ticks.filter(tick => replayHold ? Number(tick.id) <= historyCursor : tick.time <= wallTime);
      const spark = sparks.get(id);
      if (spark && spark.until <= now) sparks.delete(id);
      n.animatesState = !stageEnded && !replayHold && (isRunning || isBlocked);
      if ((isSelected || isLit) && !mark && grounded > 0.2) {
        ctx.save();
        ctx.strokeStyle = hexAlpha(hue, isSelected ? 0.75 : 0.4);
        ctx.beginPath();
        ctx.arc(px, py, ringR, 0, TAU);
        ctx.stroke();
        ctx.restore();
      }

      const cardFocusPt = activeCard ? currentCardPos(activeCard, now) : null;
      const lookX = isBlocked ? 0 : cardFocusPt ? cardFocusPt.x : (n.facingX ?? (br.x + br.w / 2));
      const perchFlip = Math.abs(lookX - n.x) < 14 ? 1 : (lookX >= n.x ? 1 : -1);
      const flip = pose && pose.k > 0.03 ? pose.flip : perchFlip;
      const socialPt = lastSocial && lastSocial.until > now && lastSocial.id !== id ? lastSocial : null;
      const micro = sampleMicroLife(n.life, now, allowMotion, {
        x: px,
        y: py,
        flip,
        isWorking: isRunning || state === 'grounded',
        gliding: state === 'gliding',
        focusPt: cardFocusPt || { x: br.x + br.w / 2, y: br.y + br.h * 0.45 },
        socialPt,
      });

      ctx.save();
      if (state === 'done') ctx.globalAlpha = 0.7;
      if (state === 'grounded') ctx.globalAlpha = 0.85;
      drawBird(ctx, px, py, size, {
        variant: a.variant,
        strong: modelSizeScale(a) === 1.2,
        theme,
        expression: isBlocked ? 'waiting' : state === 'grounded' ? 'error' : isRunning ? 'focused' : 'idle',
        flap: pose ? pose.flap : isRunning ? wingBeat(now, n.life.phase, allowMotion && !replayHold) : isBlocked ? 0.12 : micro.flap,
        blink: state === 'grounded' ? 0.55 : micro.blink,
        look: micro.look,
        lookY: isReviewerOnCard ? -0.35 : micro.lookY,
        headPitch: micro.headPitch * grounded + (isReviewerOnCard ? -0.37 : 0),
        tailPitch: micro.tailPitch * grounded,
        breath: micro.breath * grounded,
        tilt: pose ? pose.tilt + micro.tilt * grounded : needsRework ? 0.12 : micro.tilt,
        airborne: Boolean(pose && pose.k > 0),
        flip,
        speaking: allowMotion && activeSenders.has(id),
        lead: Boolean(a.isLead),
        dense: compact && !a.isLead,
      });
      ctx.restore();

      if (!replayHold && grounded > 0.2) drawFood(n, px, foodY(n, py), size, t);
      // Who is who: each bird's name, always on a wide screen with a small flock, otherwise when pointed at.
      if (grounded > 0.2 && (isHovered || isSelected || (width >= 1280 && !compact))) {
        // The handle is what birds and people type (@kavi); the display name is the harness's.
        const name = birdHandle(id, a) || agentCleanName(a);
        if (name) {
          ctx.save();
          ctx.font = `600 ${compact ? 10 : 11}px ${FONT_UI}`;
          ctx.textBaseline = 'middle';
          ctx.fillStyle = isHovered || isSelected ? t.ink : t.ink2;
          if (a.isLead) {
            // The lead perches on the board's edge: its name sits beside it, clear of the board header.
            ctx.textAlign = 'left';
            ctx.fillText(ellipsizeSingleLine(name, ctx.font, 140), px + size * 0.62, py - size * 0.18);
            // R12: a lead that asked a bird and waits says so ("waiting on @aldo · 27m"), under its name.
            const waitLine = replayHold ? '' : leadWaitLine(a, wallTime);
            if (waitLine) {
              ctx.font = `500 ${compact ? 9 : 10}px ${FONT_UI}`;
              ctx.fillStyle = t.ink2;
              ctx.fillText(ellipsizeSingleLine(waitLine, ctx.font, 260), px + size * 0.62, py - size * 0.18 + (compact ? 12 : 14));
            }
          } else {
            ctx.textAlign = 'center';
            const y = (replayHold ? py + size * 0.63 : foodY(n, py)) + 13;
            ctx.fillText(ellipsizeSingleLine(name, ctx.font, Math.max(60, size + 30)), px, y);
          }
          ctx.restore();
        }
      }
      if (mark && grounded > 0.2) {
        if (spark?.until > now && state !== 'asking' && state !== 'grounded') {
          drawFirstSpark(spark, n, size, t, now, allowMotion);
        } else {
          drawBirdMark(mark, replayHold ? [] : ticks, wallTime, flip, size, t, now, allowMotion && !replayHold);
        }
      } else if (spark?.until > now && grounded > 0.2) {
        drawFirstSpark(spark, n, size, t, now, allowMotion);
      }

      const badge = mark;
      if (badge && isHovered && !hoveredCardId) {
        const cleanName = birdHandle(id, a) || agentCleanName(a) || 'Collaborator';
        const openReq = findOpenQuestionForBird(id, a, activeCard);
        const rawTask = plainText(a.task).replace(/\s+/g, ' ').trim();
        const cardTitle = activeCard ? plainText(activeCard.source?.title || activeCard.title || activeCard.tag).trim() : '';
        const cardThreadStr = plainText(activeCard?.thread).trim().replace(/^#/, '');
        const threadTag = badge.kind === 'asking'
          ? (openReq?.thread ? `#${openReq.thread}` : (cardThreadStr ? `#${cardThreadStr}` : ''))
          : (cardThreadStr ? `#${cardThreadStr}` : (openReq?.thread ? `#${openReq.thread}` : ''));
        if (badge.kind === 'asking') {
          const questionBody = openReq?.question
            || (cardTitle ? `Waiting on an answer on "${cardTitle}" before continuing.` : '')
            || rawTask
            || 'Paused waiting on an answer from a teammate or operator.';
          hoverTooltip = {
            x: badge.x,
            aboveY: badge.y - badge.r - 8,
            belowY: badge.y + badge.r + 8,
            preferBelow: n.row < 0,
            hue: t.amber,
            title: `${badge.emoji} Asking for Input`,
            pill: 'Needs reply',
            pillTone: 'amber',
            body: questionBody,
            bodyLines: 6,
            meta: [activeCard ? `Card: ${activeCard.tag}` : '', threadTag].filter(Boolean).join(' · '),
            hint: 'Click bird to open question & reply in Inspector',
            hintTone: 'amber',
          };
        } else if (badge.kind === 'rework') {
          const lastObj = activeCard ? currentObjections(activeCard).at(-1) : null;
          const objReason = lastObj ? lastObj.reason.replace(/\s+/g, ' ').trim() : '';
          hoverTooltip = {
            x: badge.x,
            aboveY: badge.y - badge.r - 8,
            belowY: badge.y + badge.r + 8,
            preferBelow: n.row < 0,
            hue,
            title: 'Changes Requested',
            pill: 'Idle · Needs rework',
            body: objReason && objReason.toUpperCase() !== 'REJECT'
              ? objReason
              : (cardTitle ? `"${cardTitle}" returned from review, and ${cleanName} is currently idle.` : 'Returned from review and waiting to be picked up.'),
            meta: [activeCard ? `Card: ${activeCard.tag}` : '', threadTag].filter(Boolean).join(' · '),
            hint: 'Click bird to inspect the review objection',
          };
        } else if (badge.kind === 'reviewing') {
          hoverTooltip = {
            x: badge.x,
            aboveY: badge.y - badge.r - 8,
            belowY: badge.y + badge.r + 8,
            preferBelow: n.row < 0,
            hue,
            title: `${badge.emoji} Reviewing Candidate`,
            pill: 'Reviewing',
            body: cardTitle
              ? `Independently verifying "${cardTitle}" before it can advance to Done.`
              : (rawTask || 'Auditing a peer candidate on the shared board.'),
            meta: [activeCard ? `Card: ${activeCard.tag}` : '', threadTag].filter(Boolean).join(' · '),
            hint: 'Click bird to inspect review thread & proof',
          };
        } else if (state === 'grounded' || state === 'done') {
          const stall = stalls.get(id);
          const since = Date.parse(stall?.since);
          const completed = cardsArr.filter(card => card.lane === 'done' &&
            [card.ownerId, card.reviewerId, card.judgedBy].includes(id)).length;
          hoverTooltip = {
            x: px, aboveY: py - ringR - 10, belowY: py + ringR + 10,
            title: stall?.name ? `@${stall.name.replace(/^@/, '')}` : cleanName, hue,
            // Out of capacity outranks a stall: it is why the bird is quiet, and the line under it says until when.
            pill: state === 'done' ? `✓ ${completed} done · standing by`
              : launchFailed(a) ? 'Launch failed'
              : weeklyCapacity(a.capacity).exhausted && !replayHold ? 'Grounded' : stall ? 'Stalled' : 'Error',
            // A bird that never started has no task of its own to show: the line is hcom's reason (the pill has said "Launch failed").
            body: plainText((launchFailed(a) && String(a.stateDetail || '').replace(/ · status age \d+s(?: · .*)?$/, '').replace(/^Launch failed:\s*/, '').replace(/^./, first => first.toUpperCase())) || stall?.task || (weeklyCapacity(a.capacity).exhausted && a.task) || a.stateDetail || a.task),
            meta: Number.isFinite(since) ? `No step for ${ageText(Math.max(0, wallTime - since))}` : '',
          };
        } else {
          const liveAct = plainText(a.liveActivity || a.stateDetail).replace(/\s+/g, ' ').trim();
          hoverTooltip = {
            x: badge.x,
            aboveY: badge.y - badge.r - 8,
            belowY: badge.y + badge.r + 8,
            preferBelow: n.row < 0,
            hue,
            title: badge.title,
            pill: 'Working',
            metaLines: 7,
            body: liveAct || rawTask || cardTitle || 'Actively working on its assigned swarm slice.',
            meta: [!replayHold && Number.isFinite(Date.parse(a.lastStepAt)) && Date.parse(a.lastStepAt) <= wallTime
              ? `Last step ${ageText(wallTime - Date.parse(a.lastStepAt))} ago` : '',
              ...ticks.slice(0, 10).map(tick => `${activityTime(tick.time)} ${tick.kind}`)].filter(Boolean).join(' · '),
            hint: 'Click bird to open live workspace in Inspector',
          };
        }
      } else if (isHovered && !hoveredCardId) {
        const cleanName = birdHandle(id, a) || agentCleanName(a);
        const title = a.isLead ? `👑 ${cleanName}` : cleanName;
        const openReq = isBlocked ? findOpenQuestionForBird(id, a, activeCard) : null;
        const authoredReviewCard = !activeCard
          ? cardsArr.find(cs => cs.lane === 'review' && cs.ownerId === id) || null
          : (activeCard.lane === 'review' && activeCard.ownerId === id && !isReviewerOnCard ? activeCard : null);
        const doneOwned = cardsArr.filter(cs => cs.lane === 'done' && cs.ownerId === id).length;
        const doneJudged = cardsArr.filter(cs => cs.lane === 'done' && (cs.judgedBy === id || cs.reviewerId === id) && cs.ownerId !== id).length;
        const allBoardDone = sum.total > 0 && sum.done === sum.total;
        // R7: a message that did not reach this bird outranks "Assigned": it has not seen the work.
        const undelivered = !replayHold && a.undelivered ? a.undelivered : null;
        // R12: the lead that asked a bird and waits is not a bird doing nothing.
        const leadLine = replayHold ? '' : leadWaitLine(a, wallTime);
        const leadWaits = /^waiting on /.test(leadLine);
        const statePill = undelivered
          ? (undelivered.uncertain ? `${CUE.attention} May not have arrived` : undelivered.state === 'failed' ? `${CUE.attention} Could not deliver` : `Not delivered · ${undelivered.state === 'retrying' ? 'retrying' : 'sending'}`)
          : isBlocked
          ? `${CUE.asking} Needs input`
          : isReviewerOnCard
            ? `${CUE.reviewing} ${isRunning ? 'Reviewing' : 'Review queued'}`
            : needsRework && !isRunning
              ? `${CUE.attention} Needs rework`
              : isRunning
                ? `${toolCue(a).emoji} Working`
                : authoredReviewCard
                  ? 'Submitted · In Review'
                  : activeCard?.reported && activeCard.reviewerId === id
                    ? 'Report to read'
                  : activeCard?.lane === 'todo'
                    ? 'Assigned · Queued'
                    : activeCard
                      ? 'Assigned · Idle'
                      : (doneOwned > 0 || doneJudged > 0)
                        ? (allBoardDone ? '✓ Goal Complete' : `✓ ${doneOwned + doneJudged} Done · Standby`)
                        : leadWaits
                          ? 'Waiting on birds'
                          : a.state === 'listening'
                            ? 'Listening'
                            : 'Idle';
        const liveAct = isRunning ? plainText(a.liveActivity).replace(/\s+/g, ' ').trim() : '';
        const rawTask = plainText(a.task).replace(/\s+/g, ' ').trim();
        const refCard = activeCard || authoredReviewCard;
        const fallbackCardTask = refCard ? plainText(refCard.source?.title || refCard.title).trim() : '';
        const doneSummaryBody = !isRunning && !refCard && (doneOwned > 0 || doneJudged > 0)
          ? `${allBoardDone ? 'All board tasks verified complete.' : 'Assigned slices verified complete.'} Standing by for next dispatch.`
          : '';
        const body = (undelivered && `${plainText(undelivered.text)}: message #${undelivered.eventId}${undelivered.from ? ` from @${undelivered.from}` : ''}${undelivered.reason ? `. ${plainText(undelivered.reason)}` : ''}`)
          || (isBlocked && openReq?.question)
          || liveAct
          || (leadLine && `${leadLine.charAt(0).toUpperCase()}${leadLine.slice(1)}. From this swarm's messages; the lead's own session is not visible here.`)
          || doneSummaryBody
          || rawTask
          || fallbackCardTask
          || 'Listening on the live Starling bus for swarm dispatches.';
        const kidsCount = Array.isArray(a.children) ? a.children.filter(c => c && c.state !== 'disconnected').length : 0;
        const activeLaneLabel = refCard ? (LANES.find(l => l.id === refCard.lane)?.label || refCard.lane) : '';
        const tallyStr = (doneOwned > 0 || doneJudged > 0)
          ? [doneOwned ? `${doneOwned} delivered` : '', doneJudged ? `${doneJudged} judged` : ''].filter(Boolean).join(' · ')
          : '';
        const metaParts = [
          kidsCount > 0 ? `${kidsCount} ${kidsCount === 1 ? 'subagent' : 'subagents'}` : '',
          refCard ? `Card: ${refCard.tag} (${activeLaneLabel})` : (tallyStr || (openReq?.thread ? `#${openReq.thread}` : '')),
        ].filter(Boolean);
        hoverTooltip = {
          x: px,
          aboveY: py - ringR - 10,
          belowY: py + ringR + 10,
          preferBelow: n.row < 0,
          hue: isBlocked ? t.amber : hue,
          title,
          pill: statePill,
          pillTone: isBlocked ? 'amber' : 'neutral',
          body,
          meta: metaParts.join(' · '),
          hint: isBlocked
            ? 'Click to read question & reply in Inspector'
            : needsRework && !isRunning
              ? 'Click to inspect review objection & resume in Inspector'
              : 'Click to focus this agent’s cards on the board',
          hintTone: isBlocked || (needsRework && !isRunning) ? 'amber' : 'muted',
        };
      }
      if (isHovered && !hoveredCardId && hoverTooltip) {
        // Title: the handle people type (@remo). Subtitle: what runs it (Codex · gpt-6.2-sol).
        const model = plainText(a.model) || plainText(a.modelBadge);
        const handle = birdHandle(id, a);
        const harness = harnessLabel(a);
        hoverTooltip.subtitle = [
          handle && !String(hoverTooltip.title || '').includes(handle) ? handle : '',
          a.isLead ? 'Lead' : '',
          harness && `@${harness}` !== handle ? harness : '',
          model,
        ].filter(Boolean).join(' · ');
        if (!replayHold) {
          hoverTooltip.extra = weeklyCapacityLabel(a);
          // Token mix lives only in the hover card and the Inspector, never on the wire.
          const tokens = tokenHover(a);
          if (tokens) hoverTooltip.tokens = tokens;
        }
      }
    }

    // The five seeds under a bird are its harness's weekly quota: say so when they are the thing pointed at.
    if (hoveredZone === 'seeds' && hoveredId && nodes.has(hoveredId) && !hoveredCardId) {
      const n = nodes.get(hoveredId);
      const a = n.agent;
      const { pct } = weeklyCapacity(a.capacity);
      const y = foodY(n, n.drawY ?? n.y);
      hoverTooltip = {
        x: n.drawX ?? n.x,
        aboveY: y - 10,
        belowY: y + 10,
        preferBelow: n.row < 0,
        hue: hues[a.variant] || t.ink2,
        title: `${birdHandle(hoveredId, a) || agentCleanName(a) || 'Bird'} · weekly quota`,
        pill: pct === null ? 'Not reported' : `${pct}% left`,
        pillTone: pct !== null && pct <= 20 ? 'amber' : 'neutral',
        body: 'The five seeds show how much of the harness\'s weekly limit is left: each filled seed is a fifth. Dashed seeds: the harness has not reported it.',
        bodyLines: 4,
        meta: weeklyCapacityLabel(a),
      };
    }
    if (hoverTooltip) drawTooltip(hoverTooltip, t);

    ctx.restore();

    if (needsContinuousAnimation(now)) {
      rafId = requestAnimationFrame(frame);
    } else {
      scheduleNextMicroWakeup(now);
    }
  }

  return {
    update(model, opts = {}) {
      setSnapshot(model, opts);
    },
    /** The board's card well in the canvas's CSS pixels: { x, y, w, h }. A host lays its own view
     * of an ended board there (R6: the end summary, ui/end-summary.mjs). Reads the layout only. */
    boardBody() {
      const g = boardGeometry();
      return { x: g.br.x + g.pad, y: g.wellY, w: g.br.w - g.pad * 2, h: g.br.h - HEAD_H - 2 - g.pad };
    },
    select(agentId) {
      selectedId = agentId;
      // Selection carries the focus with it, but a card the host just opened stays the focus.
      const held = focus?.kind === 'card' ? cardStates.get(focus.key) : null;
      const keepCard = Boolean(agentId && held && (held.ownerId === agentId || held.reviewerId === agentId));
      if (!agentId) {
        if (focus?.kind === 'agent' || focus?.kind === 'card') setFocus(null);
      } else if (!keepCard) {
        setFocus(nodes.has(agentId) ? { kind: 'agent', key: agentId } : null);
      }
      requestPaint();
    },
    revealStall(agentId) {
      const stall = stalls.get(agentId);
      if (!stall) return;
      const parentId = stall.parentId || stall.agentId;
      if (!nodes.has(parentId)) return;
      const child = stall.parentId ? [...childNodes].find(([, node]) => findChildStall(node)?.agentId === agentId) : null;
      hoveredId = parentId;
      hoveredChildKey = child?.[0] ?? null;
      hoveredBadgeId = hoveredCardId = hoveredZone = null;
      selectedId = parentId;
      setFocus({ kind: 'agent', key: parentId });
      requestPaint();
    },
    /**
     * Narrow the board to one thing; cards and tethers that have nothing to do with it recede.
     * `what`: { agentId } | { cardId } | { lane } | { variant } | { stuck: true }, or null to clear.
     * With { toggle: true }, asking for the focus already in force clears it (a legend chip or a
     * counter). Called with no argument it only reports. Returns the focus in force, in the same
     * shape, or null. Esc and a click on the empty stage clear it; `onFocus(focus)` fires on change.
     */
    focus(what, { toggle = false } = {}) {
      if (what !== undefined) {
        const next = parseFocus(what);
        setFocus(toggle && sameFocus(focus, next) ? null : next);
      }
      return describeFocus(focus);
    },
    /**
     * Fly a murmuration figure now (one of MURMURATION_FIGURES; omitted: the next in turn). Works for
     * any flock of two or more; mid-flight it moves the flock on to the next figure. Returns the
     * figure's name, or false when nothing was started (see startMurmuration), as it is while the
     * effect is switched off.
     */
    murmurate(figureName, reason = 'Manual preview') {
      return startMurmuration(figureName, performance.now(), reason);
    },
    /**
     * The murmuration switch: `murmuration(false)` turns the whole effect off (no figures, no faint
     * flock in the sky; a figure in flight ends at once), `murmuration(true)` turns it back on, and
     * with no argument it only reports. The choice is remembered in the browser (localStorage,
     * MURMURATION_KEY), so every stage mounted later starts with it, and `onMurmurationSwitch(on)`
     * fires when it changes, here or in another tab. Returns whether the effect is on.
     */
    murmuration(on) {
      if (on !== undefined) setMurmuration(on);
      return murmOn;
    },
    destroy() {
      alive = false;
      murm = null;
      if (murmTimer !== null) clearTimeout(murmTimer);
      murmTimer = null;
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (idleWakeTimer !== null) clearTimeout(idleWakeTimer);
      canvas.removeEventListener('mousemove', onMouseMove);
      canvas.removeEventListener('mouseleave', onMouseLeave);
      canvas.removeEventListener('click', onClick);
      globalThis.removeEventListener?.('keydown', onKeyDown);
      globalThis.removeEventListener?.('storage', onStorage);
      ro?.disconnect();
      media?.removeEventListener?.('change', requestPaint);
      reducedMotion?.removeEventListener?.('change', onReducedMotionChange);
    },
  };
}
