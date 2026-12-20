/**
 * Focused Node validation of the actual UI exports. No dependencies or network.
 * DOM checks use an explicit minimal mock host: this is NOT browser, CSS layout,
 * accessibility-tree, Canvas pixel, or live-provider integration testing.
 * Run: node ui/validate-ui.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeTokens, tokenMix, tokenSummary, tokenHover, swarmTokens, formatTokens } from './swarm-ui.mjs';
import { mountSwarm, normalizeModel, renderSwarmMarkup, agentKey, STATE_LABELS, evidenceTone, filterAgents, formatAge, nextAction, handoffPending, goalWorkedLabel, STALE_AFTER_MS, activityFeed, richText } from './swarm-ui.mjs';
import { createDemoModel } from './demo-model.mjs';
import { starlingShapes, renderStarlingSvg, drawStarling, starlingDetail, starlingPalette, setStarlingPlumage, resolveVariant, STARLING_ART, VARIANTS, EXPRESSIONS } from './starling.mjs';
import { renderEndSummary } from './end-summary.mjs';
import { toRussian, translateCanvasText, WORDS } from './i18n.mjs';

const tests = [];
const test = (name, run) => tests.push({ name, run });
const decode = value => String(value).replace(/&(amp|lt|gt|quot|#39|apos);/g,
  (_, entity) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'" }[entity]));

function attributes(source) {
  const attrs = {};
  for (const match of source.matchAll(/([^\s=]+)(?:\s*=\s*"([^"]*)")?/g)) attrs[match[1]] = decode(match[2] ?? '');
  return attrs;
}

class MockNode {
  constructor(root, tagName, attrs = {}, value = '') {
    this.root = root; this.tagName = tagName.toUpperCase(); this.attrs = attrs;
    this.dataset = Object.fromEntries(Object.entries(attrs).filter(([key]) => key.startsWith('data-')).map(([key, value]) => [key.slice(5), value]));
    this.disabled = Object.hasOwn(attrs, 'disabled'); this.readOnly = Object.hasOwn(attrs, 'readonly');
    this.value = value; this.selectionStart = 0; this.selectionEnd = 0; this.scrollTop = 0;
  }
  matches(selector) {
    if (selector.startsWith('.')) return (this.attrs.class || '').split(/\s+/).includes(selector.slice(1));
    if (selector === '[data-focus]') return Object.hasOwn(this.dataset, 'focus');
    if (selector === 'button[data-action]') return this.tagName === 'BUTTON' && Object.hasOwn(this.dataset, 'action');
    if (selector === 'textarea[name=message]') return this.tagName === 'TEXTAREA' && this.attrs.name === 'message';
    return this.tagName.toLowerCase() === selector;
  }
  closest(selector) { return this.matches(selector) ? this : null; }
  focus(options) {
    if (!this.disabled && this.root.contains(this) && !this.root.isHidden?.(this)) {
      this.root.ownerDocument.activeElement = this;
      this.focusOptions = options;
    }
  }
  setSelectionRange(start, end) { this.selectionStart = Math.min(start, this.value.length); this.selectionEnd = Math.min(end, this.value.length); }
}

/** Only models the APIs mountSwarm uses; no CSS, browser events or HTML engine. */
class MockRoot {
  constructor() {
    this.nodes = []; this.listeners = new Map(); this.html = '';
    this.ownerDocument = { activeElement: null };
    const classes = new Set();
    this.classList = { add: value => classes.add(value), remove: value => classes.delete(value) };
  }
  get innerHTML() { return this.html; }
  set innerHTML(value) {
    // DOM replacement discards old node focus/scroll. The controller must restore them.
    if (this.contains(this.ownerDocument.activeElement)) this.ownerDocument.activeElement = null;
    this.html = value; this.nodes = [];
    for (const match of value.matchAll(/<(button|textarea|form|input|select)\b([^>]*)>/g)) {
      const attrs = attributes(match[2]);
      const rest = value.slice(match.index + match[0].length);
      let body = '';
      if (match[1] === 'textarea') body = decode(rest.split('</textarea>')[0]);
      if (match[1] === 'input') body = attrs.value ?? '';
      if (match[1] === 'select') body = attributes((rest.split('</select>')[0].match(/<option\b([^>]*\bselected[^>]*)>/) || ['', ''])[1]).value ?? '';
      const node = new MockNode(this, match[1], attrs, body);
      node.index = match.index; // position in the markup, for hosts that model what is displayed
      this.nodes.push(node);
    }
    for (const className of ['sb-list', 'sb-thread']) {
      if (value.includes(`class="${className}"`)) this.nodes.push(new MockNode(this, 'div', { class: className }));
    }
  }
  contains(node) { return this.nodes.includes(node); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  querySelectorAll(selector) { return this.nodes.filter(node => node.matches(selector)); }
  addEventListener(type, callback) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(callback);
  }
  removeEventListener(type, callback) { this.listeners.get(type)?.delete(callback); }
  replaceChildren() { this.innerHTML = ''; }
  emit(type, target, extra = {}) {
    const event = { ...extra, target, preventDefault() { this.defaultPrevented = true; } };
    this.lastEvent = event;
    return [...(this.listeners.get(type) || [])].map(callback => callback(event)).at(-1);
  }
  byFocus(token) { return this.nodes.find(node => node.dataset.focus === token); }
}

function model(count = 3, session = 'session-1') {
  return { agents: Array.from({ length: count }, (_, i) => ({
    id: `agent-${i}`, name: `Agent ${i}`, incarnation: 1, sessionId: `${session}-${i}`,
    provider: 'Fixture harness', state: i ? 'listening' : 'active', children: null,
    thread: [{ from: 'Peer', kind: 'review', body: 'Fixture evidence', evidence: 'fixture' }],
  })) };
}
function render(modelValue, extra = {}) {
  const normalized = normalizeModel(modelValue);
  return renderSwarmMarkup(normalized, {
    selectedKey: normalized.agents[0] ? agentKey(normalized.agents[0]) : null,
    expanded: new Set(), drafts: new Map(), pending: new Set(), feedback: new Map(),
    theme: 'light', inputId: 'test-message', ...extra,
  }, { send: true, open: true });
}
function enter(root, value) {
  const input = root.byFocus('message'); input.value = value; root.emit('input', input); return input;
}
const flushMicrotasks = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

test('malformed records stay unknown or raise a deliberate identity error', () => {
  assert.throws(() => normalizeModel({ agents: [null] }), error => !(error instanceof TypeError) && /agent|stable id/i.test(error.message));
  assert.throws(() => normalizeModel({ agents: [{ id: 'a' }, { id: 'a' }] }), /unique/i);
  assert.throws(() => normalizeModel({ agents: [{ id: ' ' }] }), /nonempty|stable/i);
  const malformed = model(1); malformed.agents[0].children = [null]; malformed.agents[0].thread = [null, 4];
  assert.equal(normalizeModel(malformed).agents[0].children, null);
  assert.equal(normalizeModel(malformed).agents[0].thread.length, 0);
  assert.match(render(malformed), /children are not exposed/);
  malformed.agents[0].children = [];
  assert.match(render(malformed), /0 reported native children/);
  for (const state of ['done', 'toString', 'invented']) {
    malformed.agents[0].state = state;
    assert.equal(normalizeModel(malformed).agents[0].state, 'unknown');
  }
  for (const state of Object.keys(STATE_LABELS)) {
    malformed.agents[0].state = state;
    assert.equal(normalizeModel(malformed).agents[0].state, state);
  }
  assert.equal(Object.hasOwn(STATE_LABELS, 'done'), false, 'a cosmetic pose must not become completion evidence');
});

test('untrusted text and SVG labels cannot introduce markup', () => {
  const hostile = `</textarea><img src=x onerror="alert(1)"><script>oops</script>&'`;
  const value = model(1); Object.assign(value.agents[0], { name: hostile, task: hostile, stateDetail: hostile, artifact: hostile });
  value.agents[0].thread = [{ from: hostile, body: hostile, kind: hostile, evidence: hostile }];
  const key = agentKey(value.agents[0]);
  const markup = render(value, { drafts: new Map([[key, hostile]]), feedback: new Map([[key, hostile]]) });
  assert.equal(markup.includes('<script>'), false); assert.equal(markup.includes('<img'), false);
  assert.match(markup, /&lt;script&gt;/); assert.equal((markup.match(/<textarea\b/g) || []).length, 1);
  const svg = renderStarlingSvg({ label: hostile, size: 24 });
  assert.equal(svg.includes('<script>'), false); assert.match(svg, /aria-label="&lt;/);
});

test('edge gaze and intermediate blink keep pupils inside eyes; Canvas state restores', () => {
  for (const variant of ['copper', 'cobalt', 'jade']) for (const expression of ['idle', 'focused', 'asking', 'waiting', 'error']) {
    for (const blink of [0, 0.5, 0.87, 0.88]) for (const look of [-1, 0, 1]) {
      const shapes = starlingShapes({ variant, expression, blink, look });
      const taggedEyes = shapes.filter(s => s.role === 'eye');
      const taggedPupils = shapes.filter(s => s.role === 'pupil');
      const eyes = taggedEyes.length ? taggedEyes : shapes.filter(s => s.type === 'ellipse' && s.cx > 10 && s.rx > 2 && s.rx < 4.5);
      const pupils = taggedPupils.length ? taggedPupils : shapes.filter(s => s.type === 'ellipse' && s.rx < 2);
      assert.ok(eyes.length >= 1 && eyes.length <= 2, 'must expose 1 (profile) or 2 (3/4) avian eyes');
      assert.equal(pupils.length, eyes.length, 'each open avian eye must have a matching pupil');
      eyes.forEach((eye, i) => {
        const pupil = pupils[i];
        const erx = eye.rx ?? eye.r, ery = eye.ry ?? eye.r;
        const prx = pupil.rx ?? pupil.r, pry = pupil.ry ?? pupil.r;
        for (let step = 0; step < 48; step++) {
          const theta = step * Math.PI / 24;
          const x = pupil.cx + prx * Math.cos(theta), y = pupil.cy + pry * Math.sin(theta);
          const position = ((x - eye.cx) / erx) ** 2 + ((y - eye.cy) / ery) ** 2;
          assert.ok(Number.isFinite(position) && position <= 1.000001, `${variant}/${expression}/blink=${blink}/look=${look}: pupil overflow`);
        }
      });
    }
  }
  for (const size of [24, 32]) assert.match(renderStarlingSvg({ size }), new RegExp(`width="${size}" height="${size}"`));
  let saved = 0, restored = 0;
  const mockGrad = { addColorStop() {} };
  const context = {
    save() { saved++; }, restore() { restored++; }, translate() {}, scale() {},
    createLinearGradient() { return mockGrad; }, createRadialGradient() { return mockGrad; },
    beginPath() { throw new Error('drawing failed'); },
  };
  assert.throws(() => drawStarling(context, 0, 0, 24), /drawing failed/);
  assert.equal(saved, 1); assert.equal(restored, 1);
});

test('mock host: snapshot updates preserve selected identity, order, draft, focus and scroll', () => {
  const root = new MockRoot(), initial = model(50), view = mountSwarm(root, initial, { onSend() {} });
  root.querySelector('.sb-list').scrollTop = 900;
  const key = agentKey(initial.agents[40]), row = root.byFocus('row:' + key);
  row.focus(); root.emit('click', row);
  assert.equal(root.querySelector('.sb-list').scrollTop, 900);
  assert.equal(root.ownerDocument.activeElement.dataset.focus, 'row:' + key);
  root.querySelector('.sb-thread').scrollTop = 75;
  const input = enter(root, 'A draft survives updates'); input.focus(); input.setSelectionRange(2, 7);
  view.update({ agents: [...initial.agents].reverse() });
  assert.equal(root.nodes.find(node => node.attrs['aria-pressed'] === 'true')?.dataset.key, key);
  assert.equal(root.querySelector('.sb-row').dataset.key, agentKey(initial.agents[0]));
  assert.equal(root.querySelector('.sb-list').scrollTop, 900); assert.equal(root.querySelector('.sb-thread').scrollTop, 75);
  assert.equal(root.ownerDocument.activeElement, root.byFocus('message'));
  assert.equal(root.byFocus('message').value, 'A draft survives updates');
  assert.deepEqual([root.byFocus('message').selectionStart, root.byFocus('message').selectionEnd], [2, 7]);
  root.byFocus('send').focus(); view.update(initial);
  assert.equal(root.ownerDocument.activeElement, root.byFocus('send'));
  view.destroy();
});

test('mock host: pending send stays bound to its old session and cannot clear a new draft', async () => {
  const root = new MockRoot(), calls = []; let settle;
  const view = mountSwarm(root, model(1), { onSend(target, body) { calls.push({ target, body }); return new Promise(resolve => { settle = resolve; }); } });
  enter(root, 'old draft').focus();
  const pending = root.emit('submit', root.querySelector('.sb-form'));
  assert.equal(root.ownerDocument.activeElement, root.byFocus('message'));
  assert.equal(root.byFocus('message').readOnly, true);
  await root.emit('submit', root.querySelector('.sb-form'));
  assert.equal(calls.length, 1, 'pending activation must not send twice');
  assert.equal(calls[0].target.sessionId, 'session-1-0'); assert.ok(Object.isFrozen(calls[0].target));
  view.update(model(1, 'session-2'));
  assert.equal(root.querySelector('.sb-form'), null, 'a replaced session must require fresh selection');
  view.select('agent-0'); enter(root, 'new draft');
  settle({ kind: 'routed', eventId: 'receipt-for-old-session' }); await pending;
  assert.equal(root.byFocus('message').value, 'new draft');
  assert.equal(root.innerHTML.includes('receipt-for-old-session'), false);
  view.destroy();
});

test('mock host: deferred native open is cancelled by destroy or identity replacement', async () => {
  for (const action of ['destroy', 'replace', 'keep']) {
    const root = new MockRoot(), calls = [], view = mountSwarm(root, model(1), { onOpenSession: target => calls.push(target) });
    root.emit('click', root.byFocus('open'));
    if (action === 'destroy') view.destroy();
    if (action === 'replace') view.update(model(1, 'replacement'));
    await flushMicrotasks();
    assert.equal(calls.length, action === 'keep' ? 1 : 0, action);
    if (calls.length) assert.equal(calls[0].sessionId, 'session-1-0');
    view.destroy();
    assert.equal([...root.listeners.values()].reduce((count, listeners) => count + listeners.size, 0), 0);
  }
});

test('mock host: an unverified result retains the draft; a routed receipt is not an acknowledgement', async () => {
  const root = new MockRoot(); let receipt = {};
  const view = mountSwarm(root, model(1), { onSend: async () => receipt });
  enter(root, 'review this change'); await root.emit('submit', root.querySelector('.sb-form'));
  assert.equal(root.byFocus('message').value, 'review this change'); assert.match(root.innerHTML, /Outcome unverified/);
  receipt = { kind: 'routed', eventId: 'event-7' };
  await root.emit('submit', root.querySelector('.sb-form'));
  assert.equal(root.byFocus('message').value, ''); assert.match(root.innerHTML, /acknowledgement not yet observed/);
  view.destroy();
});

test('mock host: a receipt after destruction cannot recreate the renderer', async () => {
  const root = new MockRoot(); let settle;
  const view = mountSwarm(root, model(1), { onSend: () => new Promise(resolve => { settle = resolve; }) });
  enter(root, 'pending'); const pending = root.emit('submit', root.querySelector('.sb-form'));
  view.destroy(); settle({ kind: 'routed', eventId: 'late-event' }); await pending;
  assert.equal(root.innerHTML, ''); assert.equal(root.nodes.length, 0);
});

// ---------------- v2 groups ----------------
function roomFixture(extra = {}) {
  return {
    goal: 'Ship v2', finishedMeans: ['suite passes', 7, ''], decisions: ['keep 2-arg onSend'],
    openRequests: [
      { eventId: 3, from: 'orion', thread: 'v2-verify', body: 'OPEN HELP REQUEST: audit', claimedBy: null, status: 'open' },
      { eventId: '4', from: 'nida', thread: '#v2-ui', body: 'claimed one', claimedBy: 'vega', status: 'claimed' },
      { eventId: {}, from: 'x', body: 'odd', status: 'done' }, null,
    ],
    threads: [{ name: 'v2-ui', messageCount: 2, unacknowledgedCount: 1 }, { name: 'v2-verify', messageCount: -1 }, 'loose', { name: '' }, { name: 'v2-ui' }],
    handoffs: [{ eventId: 9, from: 'nida', to: ['zeno'], thread: 'v2-ui', artifact: 'adapter/room-brief.mjs', nextAction: 'render', acknowledgedBy: ['zeno'] }],
    ...extra,
  };
}
function richModel(count = 3) {
  const states = ['active', 'listening', 'blocked', 'disconnected', 'inactive'];
  return { room: roomFixture(), agents: Array.from({ length: count }, (_, i) => ({
    id: `agent-${i}`, name: `Agent ${i}`, incarnation: 1, sessionId: `session-${i}`, provider: i % 2 ? 'Codex' : 'Claude Code',
    state: states[i % states.length], task: i === 7 ? 'Render roster filters' : `Task ${i}`,
    children: i % 3 === 0 ? [{ name: 'child', state: 'active' }, { name: 'child 2', state: 'listening' }] : null,
    thread: [
      { id: `${i}01`, replyId: `${i}01`, thread: 'v2-ui', from: 'Peer', kind: 'request', body: 'ui message', evidence: 'replied by nida' },
      { id: `${i}02`, thread: 'v2-verify', from: 'Peer', kind: 'inform', body: 'verify message', evidence: 'routed to zeno (no acknowledgement observed)' },
      { id: 503, replyId: null, from: 'Relay', kind: 'inform', body: 'bad provenance', evidence: 'unverified' },
    ],
  })) };
}

test('v2: room normalization coerces strictly, keeps absent room null, and escapes hostile text', () => {
  assert.equal(normalizeModel(model(1)).room, null);
  for (const bad of [null, 'room', [], 7]) assert.equal(normalizeModel({ ...model(1), room: bad }).room, null);
  const room = normalizeModel(richModel(1)).room;
  assert.equal(room.goal, 'Ship v2');
  assert.deepEqual(room.finishedMeans, ['suite passes']);
  assert.deepEqual(room.openRequests.map(r => [r.eventId, r.status, r.claimedBy, r.thread]), [['3', 'open', null, 'v2-verify'], ['4', 'claimed', 'vega', 'v2-ui'], [null, 'unknown', null, '']]);
  assert.deepEqual(room.threads.map(t => [t.name, t.messageCount, t.unacknowledgedCount]), [['v2-ui', 2, 1], ['v2-verify', null, null], ['loose', null, null]]);
  assert.deepEqual(room.handoffs[0].to, ['zeno']);
  const item = normalizeModel(richModel(1)).agents[0].thread;
  assert.deepEqual(item.map(m => [m.id, m.thread, m.replyId]), [['001', 'v2-ui', '001'], ['002', 'v2-verify', '002'], ['503', null, null]]);
  const hostile = `"><img src=x onerror=alert(1)><script>x</script>`;
  const value = richModel(1);
  value.room = roomFixture({ goal: hostile, finishedMeans: [hostile], decisions: [hostile],
    openRequests: [{ eventId: hostile, from: hostile, thread: hostile, body: hostile, claimedBy: hostile, status: 'open' }],
    threads: [{ name: hostile, messageCount: 1 }], handoffs: [{ from: hostile, to: [hostile], artifact: hostile, nextAction: hostile }] });
  value.agents[0].thread = [{ id: hostile, replyId: hostile, thread: hostile, from: hostile, body: hostile, evidence: hostile }];
  const markup = render(value, { roomOpen: true, roomSections: new Set(['criteria', 'decisions', 'handoffs']) });
  assert.equal(markup.includes('<script>'), false); assert.equal(markup.includes('<img'), false);
  assert.match(markup, /&lt;script&gt;/);
});

test('v2: header badges, compact row task/child badge, evidence pills and help-request callout', () => {
  const markup = render(richModel(5));
  for (const label of ['Working 1', 'Listening 1', 'Blocked 1', 'Disconnected 1', 'Inactive 1']) assert.ok(markup.includes(label), label);
  assert.match(markup, /class="sb-row-task">Task 0</);
  assert.match(markup, /class="sb-sub"[^>]*>2 sub</);
  assert.equal((markup.match(/class="sb-sub"/g) || []).length, 2, 'only rows with known nonzero children get a badge');
  assert.deepEqual(['replied by x', 'acknowledged by y', 'routed to z (no acknowledgement observed)', 'unverified', 'simulated', 'not acknowledged'].map(evidenceTone),
    ['replied', 'acknowledged', 'routed', 'unverified', 'unverified', 'unverified']);
  assert.match(markup, /class="sb-pill" data-tone="replied"/); assert.match(markup, /class="sb-pill" data-tone="routed"/);
  assert.match(markup, /class="sb-help" data-open="true">1 open · 1 claimed</);
  assert.match(markup, /Reply unavailable: unverified provenance/);
  assert.equal(normalizeModel(richModel(1)).agents[0].state, 'active', 'no done state is ever introduced');
});

test('v2: 50-agent state and search filters keep selection, draft, focus and scroll across updates', () => {
  const root = new MockRoot(), initial = richModel(50), view = mountSwarm(root, initial, { onSend() {} });
  const key = agentKey(normalizeModel(initial).agents[7]);
  root.emit('click', root.byFocus('row:' + key));
  enter(root, 'draft for agent 7');
  root.querySelector('.sb-list').scrollTop = 120;
  root.emit('click', root.byFocus('filter:blocked'));
  const rows = () => root.nodes.filter(n => n.dataset.action === 'select');
  assert.equal(rows().length, 10);
  assert.ok(root.innerHTML.includes('10 of 50 shown'));
  assert.equal(root.byFocus('message').value, 'draft for agent 7', 'hidden selection keeps its detail and draft');
  assert.equal(root.querySelector('.sb-list').scrollTop, 120);
  root.emit('click', root.byFocus('filter:all'));
  const search = root.byFocus('search'); search.focus(); search.value = 'roster'; search.setSelectionRange(6, 6);
  root.emit('input', search);
  assert.deepEqual(rows().map(n => n.dataset.key), [key]);
  assert.equal(root.ownerDocument.activeElement, root.byFocus('search'), 'search keeps focus through repaint');
  assert.equal(root.byFocus('search').value, 'roster');
  assert.equal(root.byFocus('search').selectionStart, 6);
  view.update({ ...initial, agents: [...initial.agents].reverse() });
  assert.deepEqual(rows().map(n => n.dataset.key), [key]);
  assert.equal(rows()[0].attrs['aria-pressed'], 'true');
  assert.equal(root.byFocus('message').value, 'draft for agent 7');
  assert.equal(filterAgents(normalizeModel(initial), { stateFilter: 'listening', search: 'codex' }).length, 5);
  assert.equal(filterAgents(normalizeModel(initial), { stateFilter: 'bogus' }).length, 50);
  view.destroy();
});

test('v2: #thread chips filter the selected agent thread and the room banner toggles', () => {
  const root = new MockRoot(), view = mountSwarm(root, richModel(3), { onSend() {} });
  assert.equal(root.byFocus('chip-all').attrs['aria-checked'], 'true');
  assert.match(root.innerHTML, /ui message[\s\S]*verify message/);
  root.emit('click', root.byFocus('chip:v2-ui'));
  assert.equal(root.byFocus('chip:v2-ui').attrs['aria-checked'], 'true');
  assert.ok(root.innerHTML.includes('ui message')); assert.equal(root.innerHTML.includes('verify message'), false);
  assert.ok(root.innerHTML.includes('Showing #v2-ui: 1 of 3 messages'));
  root.emit('click', root.byFocus('clear-thread'));
  assert.ok(root.innerHTML.includes('verify message'));
  assert.equal(root.innerHTML.includes('Acceptance criteria'), false);
  root.emit('click', root.byFocus('room-toggle'));
  assert.equal(root.byFocus('room-toggle').attrs['aria-expanded'], 'true');
  root.emit('click', root.byFocus('room:criteria'));
  assert.ok(root.innerHTML.includes('<li>suite passes</li>'));
  assert.ok(root.innerHTML.includes('OPEN HELP REQUEST: audit'));
  view.destroy();
});

test('v2: Reply sets replyTo + thread; onSend gets (target, body, meta); ack without reply is refused', async () => {
  const root = new MockRoot(), calls = [];
  const view = mountSwarm(root, richModel(1), { onSend: async (...args) => { calls.push(args); return { kind: 'routed', eventId: 'e-9' }; } });
  assert.equal(root.byFocus('reply:503'), undefined, 'explicit null replyId disables Reply');
  root.emit('click', root.byFocus('reply:001'));
  assert.ok(root.innerHTML.includes('Replying to #001'));
  assert.equal(root.ownerDocument.activeElement, root.byFocus('message'));
  assert.equal(root.byFocus('thread').value, 'v2-ui');
  const intent = root.byFocus('intent'); intent.value = 'inform'; root.emit('input', intent);
  enter(root, 'answering'); await root.emit('submit', root.querySelector('.sb-form'));
  assert.equal(calls.length, 1); assert.equal(calls[0].length, 3);
  assert.equal(calls[0][1], 'answering');
  assert.deepEqual({ ...calls[0][2] }, { thread: 'v2-ui', intent: 'inform', replyTo: '001' });
  assert.ok(Object.isFrozen(calls[0][2]) && Object.isFrozen(calls[0][0]));
  assert.equal(root.innerHTML.includes('Replying to #'), false, 'a routed send clears replyTo');
  assert.equal(root.byFocus('thread').value, 'v2-ui', 'thread choice persists');
  const ack = root.byFocus('intent'); ack.value = 'ack'; root.emit('input', ack);
  enter(root, 'ok'); await root.emit('submit', root.querySelector('.sb-form'));
  assert.equal(calls.length, 1, 'ack without a reply target is not sent');
  assert.match(root.innerHTML, /An ack must answer a specific message/);
  root.emit('click', root.byFocus('reply:002')); root.emit('click', root.byFocus('clear-reply'));
  assert.equal(root.innerHTML.includes('Replying to #'), false);
  view.destroy();
  // Two-argument handlers remain compatible.
  const legacy = new MockRoot(), seen = [];
  const lv = mountSwarm(legacy, model(1), { onSend(target, body) { seen.push([target.id, body]); return { kind: 'routed', eventId: 'e1' }; } });
  enter(legacy, 'legacy'); await legacy.emit('submit', legacy.querySelector('.sb-form'));
  assert.deepEqual(seen, [['agent-0', 'legacy']]); lv.destroy();
});

test('v2: Broadcast open request exists only with onBroadcast and reports routing honestly', async () => {
  const none = new MockRoot(), v0 = mountSwarm(none, richModel(1), { onSend() {} });
  assert.equal(none.byFocus('broadcast'), undefined); v0.destroy();
  const root = new MockRoot(), calls = []; let receipt = {};
  const view = mountSwarm(root, richModel(1), { onSend() {}, onBroadcast: async payload => { calls.push(payload); return receipt; } });
  await root.emit('click', root.byFocus('broadcast'));
  assert.equal(calls.length, 0); assert.match(root.innerHTML, /Write the open request/);
  const thread = root.byFocus('thread'); thread.value = '#v2-verify'; root.emit('input', thread);
  enter(root, 'OPEN HELP REQUEST: claim me');
  await root.emit('click', root.byFocus('broadcast')); await flushMicrotasks();
  assert.deepEqual({ ...calls[0] }, { body: 'OPEN HELP REQUEST: claim me', thread: 'v2-verify', intent: 'request' });
  assert.match(root.innerHTML, /Broadcast outcome unverified/); assert.equal(root.byFocus('message').value, 'OPEN HELP REQUEST: claim me');
  receipt = { kind: 'routed', eventId: 'e-42' };
  await root.emit('click', root.byFocus('broadcast')); await flushMicrotasks();
  assert.match(root.innerHTML, /Broadcast routed as e-42; no claim observed yet/); assert.equal(root.byFocus('message').value, '');
  view.destroy();
  assert.equal([...root.listeners.values()].reduce((n, l) => n + l.size, 0), 0);
});

test('v2 review (nida #404): broadcast locks its composer and never erases a newer draft; tone reads only the leading verdict', async () => {
  const root = new MockRoot(), sends = []; let settle;
  const view = mountSwarm(root, richModel(1), { onSend: (...a) => { sends.push(a); return { kind: 'routed', eventId: 'x' }; }, onBroadcast: () => new Promise(r => { settle = r; }) });
  enter(root, 'request A'); root.emit('click', root.byFocus('broadcast')); await flushMicrotasks();
  assert.equal(root.byFocus('message').readOnly, true, 'composer is read-only while broadcasting');
  assert.match(root.innerHTML, /Broadcasting…/);
  await root.emit('submit', root.querySelector('.sb-form'));
  assert.equal(sends.length, 0, 'direct send is excluded while a broadcast is pending');
  root.emit('click', root.byFocus('broadcast')); await flushMicrotasks();
  const draft = root.byFocus('message'); draft.value = 'unsent draft B'; root.emit('input', draft); // bypassing readonly
  settle({ kind: 'routed', eventId: 'e-1' }); await flushMicrotasks();
  assert.equal(root.byFocus('message').value, 'unsent draft B', 'only the captured draft may be cleared');
  assert.equal(root.byFocus('message').readOnly, false);
  view.destroy();
  for (const [evidence, tone] of [['routed to replied (no acknowledgement observed)', 'routed'], ['routed to acknowledged-bot', 'routed'],
    ['replied by routed-agent', 'replied'], ['acknowledged by replied', 'acknowledged'], ['unverified (no named delivery)', 'unverified'],
    ['simulated · replied by Codex', 'replied'], ['fixture', 'unverified'], ['not acknowledged', 'unverified']]) assert.equal(evidenceTone(evidence), tone, evidence);
});

test('v2 review (nida #420): concurrent broadcasts on two cards keep accurate per-card labels', async () => {
  const root = new MockRoot(), settles = [];
  const view = mountSwarm(root, richModel(2), { onSend() {}, onBroadcast: () => new Promise(r => settles.push(r)) });
  const keys = normalizeModel(richModel(2)).agents.map(agentKey);
  enter(root, 'from A'); root.emit('click', root.byFocus('broadcast')); await flushMicrotasks();
  root.emit('click', root.byFocus('row:' + keys[1])); enter(root, 'from B'); root.emit('click', root.byFocus('broadcast')); await flushMicrotasks();
  root.emit('click', root.byFocus('row:' + keys[0]));
  assert.match(root.innerHTML, /Broadcasting…/); assert.equal(root.innerHTML.includes('Sending…'), false);
  settles[1]({ kind: 'routed', eventId: 'b' }); await flushMicrotasks();
  assert.match(root.innerHTML, /Broadcasting…/, 'A still broadcasting after B settles');
  settles[0]({ kind: 'routed', eventId: 'a' }); await flushMicrotasks();
  assert.equal(root.byFocus('message').readOnly, false); assert.match(root.innerHTML, /Broadcast routed as a/);
  view.destroy();
});

test('v2 (orion #440): bird variant follows the harness, falling back to a stable id hash', () => {
  const v = (provider, name, id = 'room/x') => normalizeModel({ agents: [{ id, provider, name }] }).agents[0].variant;
  assert.equal(v('Claude Code', 'nida'), 'copper'); assert.equal(v('Codex', 'zeno'), 'jade'); assert.equal(v('Antigravity (agy)', 'x'), 'cobalt');
  assert.equal(v('AD-HOC', 'x', 'room/a'), v('AD-HOC', 'y', 'room/a'), 'unknown harness uses a deterministic id hash');
  assert.equal(v('', 'claude-helper'), 'copper', 'name is consulted only when provider is absent');
  assert.equal(normalizeModel({ agents: [{ id: 'a', provider: 'Codex', variant: 'cobalt' }] }).agents[0].variant, 'cobalt', 'explicit variant wins');
});

test('v2 (nida #547): an open request with replies but no claim shows respondedBy, never as claimed', () => {
  const value = richModel(1);
  value.room.openRequests = [{ eventId: 1, from: 'orion', thread: 'v2-verify', body: 'OPEN HELP REQUEST: audit', status: 'open', claimedBy: null, respondedBy: ['zeno', 7, '<b>x</b>'] }];
  const room = normalizeModel(value).room;
  assert.deepEqual(room.openRequests[0].respondedBy, ['zeno', '<b>x</b>']);
  const markup = render(value, { roomOpen: true });
  assert.match(markup, /replies from zeno, &lt;b&gt;x&lt;\/b&gt;, no claim yet/);
  assert.match(markup, /data-status="open">Open</); assert.equal(markup.includes('claimed by'), false);
  value.room.openRequests[0] = { ...value.room.openRequests[0], status: 'claimed', claimedBy: 'nida' };
  assert.equal(render(value, { roomOpen: true }).includes('no claim yet'), false);
});

test('v2: demo models (3/24/50) normalize with a room, stay simulated, and render without done states', () => {
  for (const n of [3, 24, 50]) {
    const demo = normalizeModel(createDemoModel(n));
    assert.equal(demo.agents.length, n); assert.equal(demo.demo, true); assert.ok(demo.room?.goal.startsWith('Simulated'));
    assert.ok(demo.agents.every(a => Object.hasOwn(STATE_LABELS, a.state)));
    assert.ok(demo.agents[0].thread.every(m => /simulated/.test(m.evidence)));
    const markup = renderSwarmMarkup(demo, { selectedKey: agentKey(demo.agents[0]), expanded: new Set(), drafts: new Map(), pending: new Set(), feedback: new Map(), theme: 'dark', inputId: 'd' }, { send: true });
    assert.ok(markup.includes('Send demo message'));
    assert.equal(/\bDone\b/.test(markup), false);
  }
});

// ---------------- Earlier lessons: honest age, single Next, card focus ----------------
test('kanban: optional ts is kept, ages render honestly and stale never closes or hides an item', () => {
  const NOW = Date.parse('2026-12-04T12:00:00Z');
  assert.deepEqual(normalizeModel(richModel(1)).room.openRequests.map(r => r.ts), [null, null, null], 'fixtures without ts stay compatible');
  const value = richModel(1);
  value.room = roomFixture({
    openRequests: [
      { eventId: 1, from: 'orion', thread: 'v2-verify', body: 'old help', status: 'open', ts: '2026-12-04T07:00:00Z' },
      { eventId: 2, from: 'nida', thread: 'v2-ui', body: 'fresh help', status: 'open', ts: NOW - 2 * 60000 },
      { eventId: 3, from: 'vega', thread: 'v2-ui', body: 'old claim', status: 'claimed', claimedBy: 'zeno', ts: NOW - 45 * 60000 },
      { eventId: 4, from: 'x', body: 'bad ts', status: 'open', ts: 'not a date' },
      { eventId: 5, from: 'y', body: 'seconds are not ms', status: 'open', ts: 1764849600 },
    ],
    handoffs: [{ eventId: 9, from: 'nida', to: ['zeno'], thread: 'v2-ui', nextAction: 'render', ts: NOW - 14 * 60000 }],
  });
  const room = normalizeModel(value).room;
  assert.deepEqual(room.openRequests.map(r => r.ts), [Date.parse('2026-12-04T07:00:00Z'), NOW - 120000, NOW - 2700000, null, null]);
  assert.equal(room.handoffs[0].ts, NOW - 14 * 60000);
  assert.deepEqual([0, 59999, 120000, 14 * 60000, 5 * 3600000, 3 * 86400000, -1, NaN].map(formatAge), ['<1m', '<1m', '2m', '14m', '5h', '3d', null, null]);
  assert.equal(STALE_AFTER_MS, 30 * 60000);
  const markup = render(value, { now: () => NOW, roomOpen: true, roomSections: new Set(['handoffs']) });
  assert.match(markup, /data-tone="stale"[^>]*>stale · 5h</, 'a 5h-old open request is visibly stale');
  assert.match(markup, /data-tone="fresh"[^>]*>2m</);
  assert.match(markup, /data-tone="stale"[^>]*>stale · 45m</, 'an unresolved claim also ages');
  assert.match(markup, /data-tone="fresh"[^>]*>14m</, 'handoffs show their age');
  assert.match(markup, /data-stale="true">4 open · 1 claimed · 2 stale</);
  // Stale items are still listed with their status: nothing is closed or hidden by age.
  assert.equal((markup.match(/class="sb-req" data-status="open"/g) || []).length, 4);
  assert.match(markup, /old help/);
  // 3 timestamped requests + 1 handoff + the Next chip (which repeats the oldest request's age).
  assert.equal((markup.match(/class="sb-age"/g) || []).length, 5, 'no age is invented for missing or invalid ts');
  assert.match(markup, /class="sb-next-chip"[^]*?orion needs help[^]*?stale · 5h<\/span><\/button>/);
});

test('kanban: one Next chip picks the oldest unclaimed request, else the oldest unacknowledged handoff', () => {
  const base = roomFixture();
  const room = r => normalizeModel({ ...model(1), room: r }).room;
  assert.deepEqual(nextAction(room(base)), { kind: 'request', from: 'orion', thread: 'v2-verify', ts: null, eventId: '3' });
  const aged = room({ ...base, openRequests: [
    { eventId: 1, from: 'a', thread: 't1', status: 'open', ts: '2026-12-04T10:00:00Z' },
    { eventId: 2, from: 'b', thread: 't2', status: 'open', ts: '2026-12-04T08:00:00Z' },
    { eventId: 3, from: 'c', thread: 't3', status: 'open', claimedBy: 'zeno', ts: '2026-12-04T01:00:00Z' },
    { eventId: 4, from: 'd', thread: 't4', status: 'claimed', claimedBy: 'nida', ts: '2026-12-04T00:00:00Z' },
  ] });
  assert.equal(nextAction(aged).from, 'b', 'oldest unclaimed wins; claimed requests are not Next');
  const handoffOnly = room({ ...base, openRequests: [], handoffs: [
    { eventId: 7, from: 'nida', to: ['zeno'], thread: 'v2-ui', acknowledgedBy: ['zeno'] },
    { eventId: 8, from: 'orion', to: ['vega'], thread: 'v2-bridge', acknowledgedBy: [] },
  ] });
  assert.deepEqual(nextAction(handoffOnly), { kind: 'handoff', from: 'orion', to: ['vega'], thread: 'v2-bridge', ts: null, eventId: '8' });
  assert.equal(nextAction(room({ ...base, openRequests: [], handoffs: [] })), null);
  assert.equal(nextAction(null), null);
  const markup = render({ ...model(1), room: base });
  assert.equal((markup.match(/class="sb-next-chip"/g) || []).length, 1, 'exactly one Next chip');
  assert.equal(render({ ...model(1), room: { ...base, openRequests: [], handoffs: [] } }).includes('sb-next'), false);
  // Clicking Next filters to that #thread and opens the room so the item is visible.
  const root = new MockRoot();
  mountSwarm(root, { ...richModel(2), room: base });
  root.emit('click', root.byFocus('next'));
  assert.match(root.innerHTML, /data-thread="v2-verify" data-focus="chip:v2-verify"/);
  assert.equal(root.byFocus('chip:v2-verify').attrs['aria-checked'], 'true');
  assert.equal(root.byFocus('room-toggle').attrs['aria-expanded'], 'true');
});

test('kanban: focusCard shows a 4-stage strip, selects the agent, filters its #thread and clears cleanly', () => {
  const root = new MockRoot();
  const view = mountSwarm(root, richModel(3));
  view.focusCard({ agentId: 'agent-1', cardId: 'c1', thread: 'v2-ui', card: { id: 'c1', title: 'Hook <Guard>', lane: 'review', badge: '!', progress: 75.4, ownerId: 'agent-0', reviewerId: 'agent-2', artifact: 'ui/x.mjs' } });
  let html = root.innerHTML;
  assert.match(html, /class="sb-card-focus"/);
  assert.match(html, /<strong>Hook &lt;Guard&gt;<\/strong>/);
  assert.deepEqual([...html.matchAll(/data-stage="(\w+)"/g)].map(m => m[1]), ['past', 'past', 'current', 'future']);
  assert.match(html, /aria-current="step"><span class="sb-cf-disc" aria-hidden="true"><\/span>Review/);
  assert.match(html, /Reviewer Agent 2 · <code>ui\/x\.mjs<\/code>/);
  assert.match(html, />75%</);
  assert.equal(root.querySelectorAll('button').find(b => b.attrs['aria-pressed'] === 'true').dataset.key, agentKey({ id: 'agent-1', incarnation: 1, sessionId: 'session-1' }));
  assert.equal(root.byFocus('chip:v2-ui').attrs['aria-checked'], 'true');
  // Live refresh updates only the focused card, without touching selection or filter.
  root.emit('click', root.byFocus('chip-all'));
  view.focusCard({ cardId: 'c1', card: { id: 'c1', title: 'Hook Guard', lane: 'done', badge: '✓' }, refresh: true });
  html = root.innerHTML;
  assert.deepEqual([...html.matchAll(/data-stage="(\w+)"/g)].map(m => m[1]), ['past', 'past', 'past', 'current']);
  assert.equal(root.byFocus('chip-all').attrs['aria-checked'], 'true', 'refresh does not re-apply the thread filter');
  view.focusCard({ cardId: 'other', card: { id: 'other', title: 'Nope', lane: 'todo' }, refresh: true });
  assert.match(root.innerHTML, /Hook Guard/, 'refresh for another card is ignored');
  // Unknown lane is reported, never guessed.
  view.focusCard({ cardId: 'c2', thread: 'v2-verify', card: { id: 'c2', lane: 'shipped' } });
  assert.deepEqual([...root.innerHTML.matchAll(/data-stage="(\w+)"/g)].map(m => m[1]), ['unknown', 'unknown', 'unknown', 'unknown']);
  assert.match(root.innerHTML, /Lane not reported/);
  view.focusCard({ cardId: 'c3', card: { id: 'c3', lane: 'cancelled' } });
  assert.match(root.innerHTML, /Cancelled: retired from the board\./);
  view.focusCard({ cardId: 'c4', card: { id: 'c4', lane: 'doing', waitingOn: 'rework', awaitingId: 'agent-0' } });
  assert.match(root.innerHTML, /Waiting on rework from Agent 0/);
  view.focusCard({ cardId: 'c5', card: { id: 'c5', lane: 'done', verifiedBy: 'room' } });
  assert.match(root.innerHTML, /Verified by room record/);
  view.focusCard({ cardId: 'c2', thread: 'v2-verify', card: { id: 'c2', lane: 'shipped' } });
  // × clears the focus and the thread filter it set; a later refresh cannot revive it.
  root.emit('click', root.byFocus('clear-card'));
  assert.equal(root.innerHTML.includes('sb-card-focus'), false);
  assert.equal(root.byFocus('chip-all').attrs['aria-checked'], 'true');
  view.focusCard({ cardId: 'c2', card: { id: 'c2', lane: 'doing' }, refresh: true });
  assert.equal(root.innerHTML.includes('sb-card-focus'), false);
  view.focusCard({});
  assert.equal(root.innerHTML.includes('sb-card-focus'), false, 'no card id means no focus');
  view.destroy();
});

test('kanban #1529: multi-recipient handoffs wait for every recipient; acknowledged ones never go stale', () => {
  const NOW = Date.parse('2026-12-04T12:00:00Z');
  const old = NOW - 3 * 3600000;
  assert.equal(handoffPending({ to: ['zeno', 'vega'], acknowledgedBy: ['zeno'] }), true, '1 of 2 acks is still pending');
  assert.equal(handoffPending({ to: ['zeno', 'vega'], acknowledgedBy: ['vega', 'zeno'] }), false);
  assert.equal(handoffPending({ to: ['zeno'], acknowledgedBy: ['orion'] }), true, 'an ack from a non-recipient does not count');
  assert.equal(handoffPending({ to: [], acknowledgedBy: [] }), true, 'an unaddressed handoff awaits a reply');
  // Live bridge: to is display labels, acknowledgedBy raw handles; its canonical-id verdict wins.
  assert.equal(handoffPending({ to: ['Claude Code', 'Codex'], acknowledgedBy: ['mako', 'nida'], awaitingReply: false }), false);
  assert.equal(handoffPending({ to: ['Claude Code', 'Claude Code'], acknowledgedBy: ['Claude Code'], awaitingReply: true }), true, 'a shared label cannot fake a full ack');
  const live = normalizeModel({ ...richModel(1), room: roomFixture({ openRequests: [], handoffs: [
    { eventId: 31, from: 'orion', to: ['Claude Code', 'Codex'], acknowledgedBy: ['mako', 'nida'], awaitingReply: false, ts: Date.now() - 3 * 3600000 },
    { eventId: 32, from: 'orion', to: ['Codex'], acknowledgedBy: [], awaitingReply: 'yes' }] }) }).room;
  assert.equal(live.handoffs[0].awaitingReply, false);
  assert.equal(live.handoffs[1].awaitingReply, null, 'a non-boolean flag is ignored');
  assert.equal(nextAction(live).eventId, '32', 'the fully acknowledged live handoff is not Next');
  const value = richModel(1);
  value.room = roomFixture({ openRequests: [], handoffs: [
    { eventId: 21, from: 'nida', to: ['zeno', 'vega'], thread: 'v2-ui', nextAction: 'review', acknowledgedBy: ['zeno'], ts: old },
    { eventId: 22, from: 'orion', to: ['zeno'], thread: 'v2-bridge', nextAction: 'done', acknowledgedBy: ['zeno'], ts: old - 3600000 },
  ] });
  const room = normalizeModel(value).room;
  assert.deepEqual(nextAction(room), { kind: 'handoff', from: 'nida', to: ['zeno', 'vega'], thread: 'v2-ui', ts: old, eventId: '21' });
  const markup = render(value, { now: () => NOW, roomOpen: true, roomSections: new Set(['handoffs']) });
  const items = [...markup.matchAll(/<ul class="sb-room-list">([^]*?)<\/ul>/g)][0][1].split('</li>');
  assert.match(items[0], /data-tone="stale"[^>]*>stale · 3h</, 'the half-acknowledged handoff keeps its stale age');
  assert.doesNotMatch(items[1], /sb-age/, 'a fully acknowledged handoff shows no amber age');
  assert.match(items[1], /Acknowledged by zeno/);
});

test('kanban #1529: an unowned or threadless card releases the previous card\'s agent and #thread', () => {
  const root = new MockRoot();
  const view = mountSwarm(root, richModel(3));
  const pressed = () => root.querySelectorAll('button').find(b => b.attrs['aria-pressed'] === 'true').dataset.key;
  const k0 = agentKey({ id: 'agent-0', incarnation: 1, sessionId: 'session-0' });
  const k1 = agentKey({ id: 'agent-1', incarnation: 1, sessionId: 'session-1' });
  assert.equal(pressed(), k0);
  view.focusCard({ agentId: 'agent-1', cardId: 'a', thread: 'v2-ui', card: { id: 'a', title: 'Owned', lane: 'doing' } });
  assert.equal(pressed(), k1);
  assert.equal(root.byFocus('chip:v2-ui').attrs['aria-checked'], 'true');
  view.focusCard({ cardId: 'b', card: { id: 'b', title: 'Loose card', lane: 'todo' } });
  assert.match(root.innerHTML, /Loose card/);
  assert.equal(root.byFocus('chip-all').attrs['aria-checked'], 'true', 'threadless card does not inherit #v2-ui');
  assert.equal(pressed(), k0, 'unowned card does not inherit Agent 1');
  // A filter the user chose after focusing is the user's, not the card's: it survives the next focus.
  view.focusCard({ agentId: 'agent-1', cardId: 'c', thread: 'v2-ui', card: { id: 'c', lane: 'doing' } });
  root.emit('click', root.byFocus('chip:v2-verify'));
  view.focusCard({ cardId: 'd', card: { id: 'd', lane: 'todo' } });
  assert.equal(root.byFocus('chip:v2-verify').attrs['aria-checked'], 'true');
  // Replay scrubbed to before the card existed: title kept, lane state dropped, nothing guessed.
  view.focusCard({ cardId: 'e', thread: 'v2-ui', card: { id: 'e', title: 'Later card', lane: 'review', badge: '!', progress: 75, waitingOn: 'review', awaitingId: 'agent-2' } });
  view.focusCard({ cardId: 'e', absent: true, refresh: true });
  const html = root.innerHTML;
  assert.match(html, /<strong>Later card<\/strong>/);
  assert.match(html, /Not on the board at this point\./);
  assert.deepEqual([...html.matchAll(/data-stage="(\w+)"/g)].map(m => m[1]), ['unknown', 'unknown', 'unknown', 'unknown']);
  assert.doesNotMatch(html, /Waiting on|75%|sb-cf-badge/);
  view.focusCard({ cardId: 'e', card: { id: 'e', title: 'Later card', lane: 'todo' }, refresh: true });
  assert.doesNotMatch(root.innerHTML, /Not on the board/);
  view.destroy();
});

// ---------------- Multi-swarm tabs (#1747): the real cockpit-client.mjs in a stub page ----------------
/** Runs ui/cockpit-client.mjs unmodified except for its imports, with stub DOM/stage/view/timers
 * passed in as parameters (no globals touched, no timers left running). */
async function loadCockpit({ snapshot, search = '', stored = null, elements = {}, mount = null, stage = null, win = null, fetchImpl = null, eventSourceImpl = null }) {
  const source = readFileSync(new URL('./cockpit-client.mjs', import.meta.url), 'utf8').replace(/^import .*$/gm, '')
    + `\nreturn { get active() { return activeSwarmId; }, get latest() { return latestSnap; }, get selected() { return selectedAgentId; },
      get focused() { return focusedCardId; }, get replay() { return replayMode; }, get lastSeen() { return lastSeenLiveSeq; },
      get lastSeenGen() { return lastSeenGen; }, get lastSeenCursor() { return lastSeenCursor; },
      get lastSseAt() { return lastSseAt; }, set lastSseAt(v) { lastSseAt = v; },
      get sse() { return document.body.dataset.sse; }, get es() { return es; },
      pollLiveWatchdog(force = false) { return pollLiveWatchdog(force); },
      get stallStrip() { return stallStrip; }, get helpBoard() { return helpBoardEl; }, get maintainerPanel() { return maintainerPanelEl; },
      enterReplay(i) { replaySnap = latestSnap; replayMode = true; stepReplayTo(i, false); }, exitReplay() { stopReplayAndReturnLive(); } };`;
  const mk = () => new Proxy(function () {}, { get: (t, k) => k === 'dataset' || k === 'style' ? (t[k] ||= {}) : k in t ? t[k]
    : ['title', 'textContent', 'innerHTML', 'value'].includes(k) ? '' : k === 'children' || k === 'classList' ? mk()
    : k === Symbol.iterator ? [][Symbol.iterator] : k === Symbol.toPrimitive ? () => '' : k === 'length' ? 0 : k === 'then' ? undefined : mk(),
    set: (t, k, v) => { t[k] = v; return true; }, apply: () => mk() });
  const tabs = { hidden: true, innerHTML: '', listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn; },
    querySelectorAll() { return [...this.innerHTML.matchAll(/data-swarm-id="([^"]*)"/g)].map(m => ({ dataset: { swarmId: decode(m[1]) }, focus() {} })); } };
  const els = { 'swarm-tabs': tabs, ...elements };
  const body = { dataset: {}, append() {} };
  const document = new Proxy({}, { get: (_, k) => k === 'body' ? body : k === 'getElementById' ? id => (els[id] ||= mk()) : k === 'activeElement' ? null
    : k === 'createElement' ? tag => (tag === 'dialog' ? Object.assign(mk(), { open: false })
      : ['section', 'button', 'aside'].includes(tag) ? Object.assign(mk(), { listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn; } }) : mk()) : mk() }); // a dialog starts closed, as in a browser
  const store = new Map(stored ? [['starling:swarm', stored]] : []);
  const sessionStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  const location = { search, href: 'http://127.0.0.1:4399/' + search };
  const urls = [];
  const history = { state: null, replaceState(_s, _t, url) { urls.push(String(url)); } };
  const timers = new Map(); let nextTimer = 1;
  const setTimeout = fn => { timers.set(nextTimer, fn); return nextTimer++; };
  const clearTimeout = id => timers.delete(id);
  const listeners = {};
  class DefaultEventSource { addEventListener(type, fn) { listeners[type] = fn; } }
  const EventSource = eventSourceImpl ? eventSourceImpl(listeners) : DefaultEventSource;
  const stageUpdates = [], viewCalls = []; let onSelect;
  const mountFlockStage = (_canvas, callbacks) => { onSelect = callbacks.onSelect; return { update(model, opts = {}) { stageUpdates.push({ model, opts }); }, select() {}, ...stage }; };
  const mountSwarm = (_root, model) => { viewCalls.push(['mount', model]); if (mount) return mount(model); return { update(m) { viewCalls.push(['update', m]); }, select() {}, focusCard(o) { viewCalls.push(['focusCard', o]); } }; };
  const summaryUpdates = [];
  const mountEndSummary = () => ({ update(stageModel, opts = {}) { summaryUpdates.push({ stage: stageModel, opts }); }, state: () => ({}) });
  const posts = [];
  const fetch = fetchImpl || (async (url, init) => {
    if (init?.method === 'POST') {
      posts.push([String(url), JSON.parse(init.body || '{}')]);
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    return { ok: true, status: 200, json: async () => snapshot };
  });
  const AsyncFunction = (async () => {}).constructor;
  const names = ['mountEndSummary', 'mountSwarm', 'renderStarlingSvg', 'mountFlockStage', 'goalWorkedLabel', 'document', 'window', 'localStorage', 'sessionStorage', 'location', 'history',
    'fetch', 'EventSource', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame'];
  const api = await new AsyncFunction(...names, source)(mountEndSummary, mountSwarm, () => '', mountFlockStage, goalWorkedLabel, document, win || mk(), { getItem: () => null, setItem() {} },
    sessionStorage, location, history, fetch, EventSource, setTimeout, clearTimeout, () => 0, () => {}, () => 0);
  const send = (type, data) => listeners[type]({ data: JSON.stringify(data) });
  const fireTimers = () => { const due = [...timers.values()]; timers.clear(); due.forEach(fn => fn()); };
  return { api, tabs, els, store, urls, posts, stageUpdates, summaryUpdates, viewCalls, send, fireTimers, select: (...args) => onSelect(...args) };
}
const swarmSnapshot = () => ({
  defaultSwarmId: 'starling',
  swarms: [
    { id: 'starling', label: 'Study <Acme>', goal: { headline: 'Study Acme kanban' }, lead: null, subagentCount: 2, activeCount: 1, hasAttention: false,
      model: { agents: [{ id: 'a', name: 'A' }] },
      stage: { agents: [{ id: 'a' }], board: [{ id: 'c1', title: 'Router', lane: 'doing', thread: 'v2-x' }], summary: { total: 4, done: 1 },
        timeline: [{ seq: 5, fromId: 'a', beatKind: 'claim', boardAt: [{ id: 'c1', title: 'Router', lane: 'doing' }] }] } },
    { id: 'orbit', label: 'Ship Orbit · ORBIT', goal: { headline: 'Ship the orbit planner' }, lead: null, subagentCount: 0, activeCount: 0, hasAttention: true,
      model: { agents: [{ id: 'm1' }, { id: 'm2' }] },
      stage: { agents: [{ id: 'm1' }, { id: 'm2' }], board: [], timeline: [{ seq: 3, fromId: 'm1', beatKind: 'sync' }] } },
  ],
});
const tabIds = html => [...html.matchAll(/data-swarm-id="([^"]*)"/g)].map(m => m[1]);

test('archived links show the requested swarm locally, even with no open tabs, without restoring it for everyone', async () => {
  for (const hidden of [['orbit'], ['starling', 'orbit']]) {
    const snap = { ...swarmSnapshot(), swarmTabs: { hidden, revision: 2 } };
    const page = await loadCockpit({ snapshot: snap, search: '?swarm=orbit' });
    assert.equal(page.api.active, 'orbit');
    assert.equal(page.viewCalls[0][1].agents[0].id, 'm1');
    assert.match(page.tabs.innerHTML, /data-preview/);
    page.send('snapshot', snap);
    assert.equal(page.api.active, 'orbit');
    assert.deepEqual(page.posts, []);
    assert.deepEqual(page.urls, []);
    const plain = await loadCockpit({ snapshot: snap, stored: 'orbit' });
    assert.equal(plain.api.active, hidden.length === 1 ? 'starling' : null, 'a remembered selection respects a later hide');
  }
});

test('swarm tabs: active swarm comes from ?swarm=, then sessionStorage, then the default; unknown ids fall back', async () => {
  for (const [opts, want] of [
    [{}, 'starling'], [{ search: '?swarm=orbit' }, 'orbit'], [{ stored: 'orbit' }, 'orbit'],
    [{ search: '?swarm=starling', stored: 'orbit' }, 'starling'], [{ search: '?swarm=gone', stored: 'orbit' }, 'starling'], [{ stored: 'gone' }, 'starling'],
  ]) {
    const page = await loadCockpit({ snapshot: swarmSnapshot(), ...opts });
    assert.equal(page.api.active, want, JSON.stringify(opts));
    assert.equal(page.api.latest.activeSwarmId, want);
    assert.equal(page.stageUpdates[0].model, page.api.latest.stage, 'the stage draws only the active swarm');
    assert.equal(page.viewCalls[0][1], page.api.latest.model, 'the inspector mounts on the active swarm');
  }
  const noDefault = swarmSnapshot(); noDefault.defaultSwarmId = 'missing';
  assert.equal((await loadCockpit({ snapshot: noDefault })).api.active, 'starling', 'missing default falls back to the first swarm');
});

// Release, heron #40302 item 5: a fresh clone's first tab was Starling's own finished swarm, read from the room
// file that ships with Starling. The bridge marks a home swarm nobody has worked in (bridge/home-tab.mjs).
test('swarm tabs: a home swarm nobody has worked in is not the tab that opens, and its tab comes after the others', async () => {
  const fresh = () => { const snap = swarmSnapshot(); snap.swarms[0].homeUntouched = true; return snap; };
  const page = await loadCockpit({ snapshot: fresh() });
  assert.equal(page.api.active, 'orbit', 'the newcomer\'s swarm opens');
  assert.deepEqual(tabIds(page.tabs.innerHTML), ['orbit', 'starling'], 'the home tab is there, after it');
  // Asked for by name, the home swarm opens; so does a tab the rider put first.
  assert.equal((await loadCockpit({ snapshot: fresh(), search: '?swarm=starling' })).api.active, 'starling');
  const ordered = fresh(); ordered.swarmTabs = { hidden: [], order: ['starling', 'orbit'], revision: 1 };
  assert.deepEqual(tabIds((await loadCockpit({ snapshot: ordered })).tabs.innerHTML), ['starling', 'orbit'], 'the rider\'s own order stands');
  // A swarm that has ended is passed over for one that runs; nothing but the home swarm: it opens.
  const two = fresh();
  two.swarms.push({ ...two.swarms[1], id: 'lib', label: 'Lib' });
  two.swarms[1].ended = { endedAt: '2026-12-07T00:00:00Z' };
  assert.equal((await loadCockpit({ snapshot: two })).api.active, 'lib');
  const riderOrdered = fresh();
  riderOrdered.swarms.push({ ...riderOrdered.swarms[1], id: 'lib', label: 'Lib' });
  riderOrdered.swarmTabs = { hidden: [], order: ['lib', 'orbit'], revision: 1 };
  const riderPage = await loadCockpit({ snapshot: riderOrdered });
  assert.equal(riderPage.api.active, 'lib', 'rider-ordered tabs open the first running tab in that order');
  assert.deepEqual(tabIds(riderPage.tabs.innerHTML), ['lib', 'orbit', 'starling'], 'untouched home stays after ordered tabs');
  const alone = fresh(); alone.swarms.length = 1;
  assert.equal((await loadCockpit({ snapshot: alone })).api.active, 'starling');
  // The flag on another swarm means nothing, and a home swarm that has been worked in opens as before.
  const other = swarmSnapshot(); other.swarms[1].homeUntouched = true;
  const usual = await loadCockpit({ snapshot: other });
  assert.equal(usual.api.active, 'starling');
  assert.deepEqual(tabIds(usual.tabs.innerHTML), ['starling', 'orbit']);
  const notHome = swarmSnapshot(); notHome.swarms[0].homeUntouched = true; notHome.defaultSwarmId = 'orbit';
  assert.deepEqual(tabIds((await loadCockpit({ snapshot: notHome })).tabs.innerHTML), ['starling', 'orbit'], 'a marked swarm that is not the home swarm keeps its place');
});

test('murmuration button (R2): it is the on/off switch, shows its state, says what a click does, and M toggles; no preview', async () => {
  const button = () => ({ attrs: {}, title: '', listeners: {}, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(type, fn) { this.listeners[type] = fn; } });
  const keys = {};
  const win = new Proxy({ addEventListener(type, fn) { (keys[type] ||= []).push(fn); } }, { get: (t, k) => t[k] ?? (() => {}) });
  const press = key => keys.keydown.forEach(fn => fn({ key, target: { tagName: 'BODY', closest: () => null }, preventDefault() {} }));
  const calls = [];
  const stageWith = on => ({ murmuration(next) { if (next !== undefined) { on = Boolean(next); calls.push(on); } return on; }, murmurate() { calls.push('murmurate'); return 'star'; } });

  // A page that opens with the effect on.
  const btn = button();
  const page = await loadCockpit({ snapshot: swarmSnapshot(), elements: { 'trigger-murmuration': btn }, stage: stageWith(true), win });
  assert.equal(btn.attrs['aria-pressed'], 'true');
  assert.equal(btn.title, 'Murmuration on. Click to turn off (M)');
  btn.listeners.click();
  assert.deepEqual(calls, [false], 'a click turns the effect off; it does not fly a figure');
  assert.equal(btn.attrs['aria-pressed'], 'false');
  assert.equal(btn.title, 'Murmuration off. Click to turn on (M)');
  press('m');
  assert.deepEqual(calls, [false, true], 'M toggles it back on');
  assert.equal(btn.attrs['aria-pressed'], 'true');
  assert.equal(btn.title, 'Murmuration on. Click to turn off (M)');
  press('M');
  assert.deepEqual(calls, [false, true, false]);
  assert.equal(page.api.replay, false, 'the switch never touches replay');

  // A page that opens with the effect already off (the stage read it from localStorage) says so at once.
  const offBtn = button();
  await loadCockpit({ snapshot: swarmSnapshot(), elements: { 'trigger-murmuration': offBtn }, stage: stageWith(false) });
  assert.equal(offBtn.attrs['aria-pressed'], 'false');
  assert.equal(offBtn.title, 'Murmuration off. Click to turn on (M)');

  // The page as served: the button starts as a pressed switch with a strike that shows only when off.
  const html = readFileSync(new URL('../bridge/live-starling-server.mjs', import.meta.url), 'utf8');
  assert.match(html, /<button type="button" class="hud-panel hud-btn" id="trigger-murmuration" aria-pressed="true" title="Murmuration on\. Click to turn off \(M\)" aria-label="Murmuration">/);
  assert.match(html, /id="trigger-murmuration"[^\n]*?<path class="ico-strike"[^>]*\/><\/svg><\/button>/);
  assert.match(html, /\.hud-btn \.ico-strike \{ display: none; \}/);
  assert.match(html, /\.hud-btn\[aria-pressed="false"\] \.ico-strike \{ display: inline; \}/);
  assert.doesNotMatch(html, /Preview murmuration/);
});

test('swarm tabs: older single-swarm snapshots pass through unchanged and show no tabs', async () => {
  const legacy = { stage: { agents: [{ id: 'a' }], board: [], timeline: [] }, model: { agents: [{ id: 'a' }] }, goal: { headline: 'Old' } };
  const page = await loadCockpit({ snapshot: legacy, search: '?swarm=orbit' });
  assert.equal(page.api.latest, legacy);
  assert.equal(page.api.active, null);
  assert.equal(page.tabs.hidden, true);
  assert.equal(page.tabs.innerHTML, '');
  page.send('beat', { seq: 9, fromId: 'a', beatKind: 'sync', swarmId: 'orbit' });
  assert.equal(page.stageUpdates.at(-1).opts.timelineEvent?.seq, 9, 'without swarms a beat still pulses the only stage');
});

test('swarm tabs: one escaped tab per swarm with state dots and done/total or agent count', async () => {
  const page = await loadCockpit({ snapshot: swarmSnapshot() });
  const html = page.tabs.innerHTML;
  assert.equal(page.tabs.hidden, false);
  assert.deepEqual(tabIds(html), ['starling', 'orbit']);
  assert.equal((html.match(/role="tab"/g) || []).length, 2);
  assert.match(html, /class="swarm-tab is-active" aria-selected="true" tabindex="0" data-swarm-id="starling" title="Study Acme kanban"><span class="swarm-tab-dot is-working"/);
  assert.match(html, /class="swarm-tab" aria-selected="false" tabindex="-1" data-swarm-id="orbit"[^>]*><span class="swarm-tab-dot is-attention"/);
  assert.match(html, /<span class="swarm-tab-label">Study &lt;Acme&gt;<\/span><span class="swarm-tab-meta">1\/4<\/span>/);
  assert.match(html, /<span class="swarm-tab-label">Ship Orbit · ORBIT<\/span><span class="swarm-tab-meta">2 agents<\/span>/);
  const one = swarmSnapshot(); one.swarms.length = 1;
  assert.equal((await loadCockpit({ snapshot: one })).tabs.hidden, false, 'a single swarm still shows its tab');
});

test('end summary (R6): the panel is given the active swarm\'s stage, and is told when the board is a replay frame', async () => {
  const snap = swarmSnapshot();
  const card = { id: 'c1', title: 'Card', lane: 'done', ownerId: 'm1' };
  const endSummary = { v: 1, status: 'board', parts: { conclusion: 'The one card was verified: Card.', means: 'm', why: 'w', next: ['n'] } };
  snap.swarms[1].ended = { source: 'operator', endedAt: '2020-01-02T00:00:00Z' };
  snap.swarms[1].stage = { ...snap.swarms[1].stage, lifecycle: { state: 'ended', ...snap.swarms[1].ended }, board: [card], endSummary,
    timeline: [{ seq: 1, beatKind: 'sync', boardAt: [] }, { seq: 2, beatKind: 'verdict', fromId: 'm1', boardAt: [card] }] };
  const page = await loadCockpit({ snapshot: snap, search: '?swarm=orbit' });
  const last = () => page.summaryUpdates.at(-1);
  assert.ok(page.summaryUpdates.length > 0, 'the cockpit renders the panel with the stage');
  assert.deepEqual(last().stage.endSummary, endSummary);
  assert.equal(last().stage.lifecycle.state, 'ended');
  assert.deepEqual(last().opts, { replaying: false, swarmId: 'orbit' });
  // A replay frame is an earlier board: the panel must be told, so it does not sit over it.
  page.api.enterReplay(0);
  assert.equal(last().opts.replaying, true);
  page.api.exitReplay();
  assert.equal(last().opts.replaying, false);
  // COUNTERFACTUAL: another swarm's tab hands over that swarm's stage, which has no end summary.
  const other = await loadCockpit({ snapshot: snap, search: `?swarm=${snap.swarms[0].id}` });
  assert.equal(other.summaryUpdates.at(-1).stage.endSummary, undefined);
  assert.equal(other.summaryUpdates.at(-1).opts.swarmId, snap.swarms[0].id);
});

test('ended stage and tab stay selected, and replay displays the earlier board without closure', async () => {
  const snap = swarmSnapshot();
  const selected = snap.swarms[1];
  const review = { id: 'pending', title: 'Pending review', lane: 'review', ownerId: 'm1', badge: '!', progress: 75 };
  selected.stage = {
    ...selected.stage, lifecycle: { state: 'live' }, lastBeatAt: '2020-01-01T00:00:00Z',
    ams: { phase: 'backtrack' }, board: [review], summary: { total: 1, done: 0, review: 1, pct: 75 },
    timeline: [{ seq: 1, beatKind: 'sync' }, { seq: 2, beatKind: 'finding', fromId: 'm1', boardAt: [review], ams: { phase: 'backtrack' } }],
  };
  const pill = { dataset: {}, addEventListener() {}, setAttribute() {} };
  const root = new MockRoot();
  let inspector;
  const page = await loadCockpit({ snapshot: snap, search: '?swarm=orbit', elements: { 'time-pill': pill },
    mount: model => (inspector = mountSwarm(root, model)) });
  assert.equal(pill.dataset.stalled, 'true');

  const next = structuredClone(snap);
  const ended = next.swarms[1];
  ended.ended = { source: 'operator', endedAt: '2020-01-02T00:00:00Z' };
  ended.stage.lifecycle = { state: 'ended', ...ended.ended };
  ended.stage.ams = { phase: 'ended', ideaBasinCards: ['pending'] };
  ended.stage.board = [{ ...review, lane: 'closed', closedAs: 'unverified', closedFrom: 'review', ideaBasinRisk: true,
    objections: [{ by: 'reviewer', reason: 'Check retry handling' }] }];
  ended.stage.summary = { total: 1, done: 0, closed: 1, unverified: 1, notStarted: 0, settled: true, pct: 0 };
  page.send('snapshot', next);
  assert.equal(page.api.active, 'orbit');
  assert.equal(pill.dataset.stalled, 'false');
  assert.match(pill.innerHTML, /Ended/);
  assert.match(pill.title, /0 of 1 verified.*1 closed unverified/);
  assert.match(page.tabs.innerHTML, /Ended · 0\/1/);
  assert.doesNotMatch(page.tabs.innerHTML, /is-attention/);
  page.select('m1', { cardId: 'pending' });
  assert.match(root.innerHTML, /Closed · unverified/);
  assert.match(root.innerHTML, /Check retry handling/);
  assert.doesNotMatch(root.innerHTML, /Backtrack|Idea-basin risk|75%|Lane not reported/);

  page.api.enterReplay(0);
  assert.deepEqual(page.stageUpdates.at(-1).model.board, []);
  assert.equal(page.stageUpdates.at(-1).model.lifecycle, null);
  page.api.enterReplay(1);
  assert.equal(page.stageUpdates.at(-1).model.board[0].lane, 'review');
  assert.equal(page.stageUpdates.at(-1).model.ams.phase, 'backtrack');
  page.api.exitReplay();
  assert.equal(page.stageUpdates.at(-1).model.lifecycle.state, 'ended');

  // R11: when the end summary is marked finished (the delivery was accepted and nothing was worked on after), the
  // board's head says "Finished" with no count. The replay bar and the tab say the same, not "Ended · 0/1".
  const done = structuredClone(next);
  done.swarms[1].stage.endSummary = { finished: true, source: 'board', parts: { conclusion: 'Finished: the report (report.md), accepted by @rook.' } };
  page.send('snapshot', done);
  assert.match(pill.innerHTML, /<span class="tp-step">Finished<\/span>$/, 'the bar says Finished and shows no percent or count');
  assert.doesNotMatch(pill.innerHTML, /Ended|tp-pct|tp-done/);
  assert.match(pill.title, /^Finished · 0 of 1 verified/, 'the count stays on hover');
  assert.match(page.tabs.innerHTML, /<span class="swarm-tab-meta">Finished<\/span>/);
  assert.doesNotMatch(page.tabs.innerHTML, /Ended · 0\/1/);
  // In a replay of the same swarm the bar is a replay's, as before.
  page.api.enterReplay(1);
  assert.doesNotMatch(pill.innerHTML, /Finished/);
  assert.match(pill.innerHTML, /tp-pct.*tp-done/, 'a replay keeps its percent and count');
  page.api.exitReplay();
  // COUNTERFACTUAL: the same snapshot with a summary that is not finished keeps "Ended" and its count.
  done.swarms[1].stage.endSummary.finished = false;
  page.send('snapshot', done);
  assert.match(pill.innerHTML, /Ended/);
  assert.match(pill.innerHTML, /tp-done/);
  assert.match(page.tabs.innerHTML, /Ended · 0\/1/);
  assert.match(root.innerHTML, /Closed · unverified/);
  inspector.destroy();
});

test('a live swarm with all work verified offers explicit closure without ending its birds', async () => {
  const snap = swarmSnapshot();
  const stage = snap.swarms[0].stage;
  stage.agents = [{ id: 'a', state: 'listening' }];
  stage.integrator = { handle: 'tern', leadHandle: 'lead' };
  stage.lifecycle = { state: 'live', complete: false, awaitingIntegration: true, hint: 'Ask @tern to run the combined acceptance check.' };
  stage.summary = { total: 3, done: 3, pct: 100 };
  const pill = { dataset: {}, addEventListener() {}, setAttribute() {} };
  const roles = {};
  const page = await loadCockpit({ snapshot: snap, elements: { 'time-pill': pill, 'goal-roles': roles } });
  assert.equal(roles.textContent, 'Lead @lead · Integrator @tern');
  assert.match(pill.innerHTML, /Ask @tern for the combined check/);
  assert.match(pill.title, /@tern/);
  assert.doesNotMatch(pill.innerHTML, /All work done/);
  stage.lifecycle = { state: 'live', complete: true, hint: 'All work done · ./starling end --swarm starling' };
  stage.integrator.check = { by: 'tern', evidence: 'Combined acceptance passed' };
  page.send('snapshot', snap);
  assert.match(pill.innerHTML, /All work done · \.\/starling end/);
  assert.equal(pill.title, stage.lifecycle.hint);
  assert.equal(pill.dataset.stalled, 'false');
  assert.equal(page.stageUpdates.at(-1).model.agents[0].state, 'listening');
  stage.integrator = { handle: 'lead', leadHandle: 'lead' };
  page.send('snapshot', snap);
  assert.equal(roles.textContent, 'Lead and integrator @lead');
  page.api.enterReplay(0);
  assert.doesNotMatch(pill.innerHTML, /All work done/);
});

test('swarm tabs: switching persists, rewrites the URL, leaves replay/focus/selection and re-renders without a fetch', async () => {
  const page = await loadCockpit({ snapshot: swarmSnapshot() });
  page.select('a', { cardId: 'c1' });
  assert.equal(page.api.focused, 'c1');
  page.api.enterReplay(0);
  assert.equal(page.api.replay, true);
  page.stageUpdates.length = 0; page.viewCalls.length = 0;
  page.tabs.listeners.click({ target: { closest: () => ({ dataset: { swarmId: 'orbit' } }) } });
  assert.equal(page.api.active, 'orbit');
  assert.equal(page.store.get('starling:swarm'), 'orbit');
  assert.deepEqual(page.urls, ['http://127.0.0.1:4399/?swarm=orbit']);
  assert.equal(page.api.replay, false, 'frozen replay of the old swarm is left');
  assert.equal(page.api.focused, null);
  assert.equal(page.api.selected, null);
  assert.ok(page.viewCalls.some(([kind, arg]) => kind === 'focusCard' && arg && !arg.cardId), 'inspector card focus is cleared');
  assert.equal(page.api.lastSeen, 3, 'live cursor restarts at the new swarm (no stale pulse)');
  const last = page.stageUpdates.at(-1);
  assert.equal(last.model, page.api.latest.stage);
  assert.equal(last.model.agents[0].id, 'm1');
  assert.equal(last.opts.resetEdges, true, 'old swarm edges are cleared');
  assert.ok(!page.stageUpdates.some(u => u.opts.timelineEvent), 'switching does not fire a pulse');
  assert.equal(page.viewCalls.filter(([k]) => k === 'update').at(-1)[1].agents.length, 2);
  assert.match(page.tabs.innerHTML, /class="swarm-tab is-active" aria-selected="true" tabindex="0" data-swarm-id="orbit"/);
  const before = page.stageUpdates.length;
  page.tabs.listeners.click({ target: { closest: () => ({ dataset: { swarmId: 'orbit' } }) } });
  page.tabs.listeners.click({ target: { closest: () => ({ dataset: { swarmId: 'nope' } }) } });
  assert.equal(page.stageUpdates.length, before, 'same or unknown tab does nothing');
  page.tabs.listeners.keydown({ key: 'ArrowRight', preventDefault() {} });
  assert.equal(page.api.active, 'starling', 'arrow keys move between tabs');
});

test('swarm tabs: the goal bar and elapsed time belong to the active swarm only', async () => {
  const snap = swarmSnapshot();
  snap.swarms[0].goal = { headline: 'Study Acme kanban', startedAt: new Date(Date.now() - 3 * 3600000).toISOString() };
  const page = await loadCockpit({ snapshot: snap });
  assert.equal(page.els['goal-headline']?.textContent, 'Study Acme kanban');
  assert.match(page.els['goal-horizon'].textContent, /3h/);
  page.tabs.listeners.click({ target: { closest: () => ({ dataset: { swarmId: 'orbit' } }) } });
  assert.equal(page.els['goal-headline'].textContent, 'Ship the orbit planner');
  assert.equal(page.els['goal-horizon'].textContent, '', 'no elapsed time is borrowed from the other swarm');
});

test('swarm tabs: the bar is not rebuilt while a pointer is held down on it, so a click is never dropped', async () => {
  // Founder, 2026-12-06: "often this doesnt close from the first click". A beat in another swarm rebuilt the
  // bar between press and release; the pressed button was gone, and the browser dropped the click.
  const winListeners = {};
  const win = new Proxy({ addEventListener(type, fn) { (winListeners[type] ||= []).push(fn); } }, { get: (t, k) => t[k] ?? (() => {}) });
  const page = await loadCockpit({ snapshot: swarmSnapshot(), win });
  const before = page.tabs.innerHTML;
  page.tabs.listeners.pointerdown({});
  const next = swarmSnapshot();
  next.swarms[1].stage.summary = { total: 7, done: 3 };
  page.send('snapshot', next);
  assert.equal(page.tabs.innerHTML, before, 'held down: the bar keeps the button that was pressed');
  winListeners.pointerup.forEach(fn => fn({}));
  assert.equal(page.tabs.innerHTML, before, 'the release itself does not rebuild: the click is delivered first');
  page.fireTimers();
  assert.match(page.tabs.innerHTML, /3\/7/, 'the waiting change appears after the click');
  // With no press, a change rebuilds at once, as before.
  next.swarms[1].stage.summary = { total: 7, done: 4 };
  page.send('snapshot', next);
  assert.match(page.tabs.innerHTML, /4\/7/);
});

test('swarm tabs: a background swarm beat pulses its tab dot, never the visible stage', async () => {
  const page = await loadCockpit({ snapshot: swarmSnapshot() });
  page.stageUpdates.length = 0;
  page.send('beat', { seq: 20, fromId: 'm1', beatKind: 'claim', swarmId: 'orbit' });
  assert.equal(page.stageUpdates.length, 0, 'the starling stage is not pulsed by an ORBIT beat');
  assert.equal(page.api.lastSeen, 5, 'a background beat does not advance the visible live cursor');
  assert.match(page.tabs.innerHTML, /data-swarm-id="orbit"[^>]*><span class="swarm-tab-dot is-attention is-pulse"/);
  assert.doesNotMatch(page.tabs.innerHTML, /data-swarm-id="starling"[^>]*><span class="[^"]*is-pulse/);
  page.fireTimers();
  assert.doesNotMatch(page.tabs.innerHTML, /is-pulse/, 'the pulse expires');
  page.send('beat', { seq: 21, fromId: 'a', beatKind: 'claim', swarmId: 'starling' });
  assert.equal(page.stageUpdates.at(-1).opts.timelineEvent.seq, 21, 'the active swarm still pulses its stage');
  page.send('beat', { seq: 22, fromId: 'a', beatKind: 'sync' });
  assert.equal(page.stageUpdates.at(-1).opts.timelineEvent.seq, 22, 'a beat without swarmId pulses the visible stage');
});

test('swarm tabs: live snapshots stay scoped, and a swarm that ends falls back cleanly', async () => {
  const page = await loadCockpit({ snapshot: swarmSnapshot(), search: '?swarm=orbit' });
  const next = swarmSnapshot();
  next.swarms[1].model = { agents: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }] };
  next.swarms[0].stage.board[0].lane = 'review';
  page.send('snapshot', next);
  assert.equal(page.api.active, 'orbit');
  assert.equal(page.viewCalls.filter(([k]) => k === 'update').at(-1)[1].agents.length, 3);
  page.select('m1', { cardId: 'x9' });
  const ended = swarmSnapshot(); ended.swarms.splice(1, 1);
  page.stageUpdates.length = 0;
  page.send('snapshot', ended);
  assert.equal(page.api.active, 'starling');
  assert.equal(page.api.focused, null, 'card focus from the ended swarm is dropped');
  assert.equal(page.stageUpdates.at(-1).model.agents[0].id, 'a');
  assert.deepEqual(tabIds(page.tabs.innerHTML), ['starling']);
  const bare = swarmSnapshot(); delete bare.swarms[1].model; delete bare.swarms[1].stage;
  const empty = await loadCockpit({ snapshot: bare, search: '?swarm=orbit' });
  assert.deepEqual(empty.api.latest.model.agents, [], 'a swarm without a model shows empty, never another swarm');
  assert.match(empty.tabs.innerHTML, /data-swarm-id="orbit"[^]*?swarm-tab-meta">0 agents</);
});

// ---------------- AMS (#2446): inspector health strip, card judge/archive, swarm scoping ----------------
const amsInput = (over = {}) => ({ phase: 'explore', topology: 'coupled', couplingRatio: 0.62, groupthinkRisk: true, candidateCount: 3,
  objectionCount: 2, counterfactualCount: 1, independentJudges: 0, ideaBasinCards: ['c1', 7, '', 'c2'], ...over });

test('ams: normalizeModel keeps a valid AMS record and returns null for malformed or absent ones', () => {
  const ams = normalizeModel({ agents: [], ams: amsInput() }).ams;
  assert.deepEqual(ams, { phase: 'explore', topology: 'coupled', couplingRatio: 0.62, groupthinkRisk: true, candidateCount: 3,
    objectionCount: 2, counterfactualCount: 1, independentJudges: 0, ideaBasinCards: ['c1', 'c2'] });
  for (const bad of [undefined, null, 'prove', ['prove'], {}, { phase: 'build' }, { phase: 'PROVE' }, { phase: 1 }])
    assert.equal(normalizeModel({ agents: [], ams: bad }).ams, null, JSON.stringify(bad));
  assert.equal(normalizeModel({ agents: [] }).ams, null, 'no AMS events: nothing is invented');
  const odd = normalizeModel({ agents: [], ams: { phase: 'judge', groupthinkRisk: 'yes', couplingRatio: 1.5, candidateCount: -1, objectionCount: 2.5,
    ideaBasinCards: Array.from({ length: 80 }, (_, i) => `c${i}`) } }).ams;
  assert.equal(odd.groupthinkRisk, false, 'risk only on an explicit true');
  assert.equal(odd.couplingRatio, null);
  assert.equal(odd.candidateCount, null, 'unknown counts stay null, never 0');
  assert.equal(odd.objectionCount, null);
  assert.equal(odd.topology, null);
  assert.equal(odd.ideaBasinCards.length, 50);
  // The strip: shown only with AMS, risk named explicitly, counts only when reported.
  const root = new MockRoot();
  const view = mountSwarm(root, { ...richModel(3) });
  assert.doesNotMatch(root.innerHTML, /sb-ams/);
  view.update({ ...richModel(3), ams: amsInput({ ideaBasinCards: [] }) });
  let html = root.innerHTML;
  assert.match(html, /<div class="sb-ams" data-phase="explore" data-risk="groupthink"><strong>AMS · Explore<\/strong> <span class="sb-caption">Coupled · 3 candidates · 0 outside-judged · 1 counterfactual · coupling 62%<\/span><p class="sb-ams-warn">Groupthink risk:/);
  assert.doesNotMatch(html, /Idea basin on/);
  view.update({ ...richModel(3), ams: { phase: 'backtrack', ideaBasinCards: ['c1', 'c2'] } });
  html = root.innerHTML;
  assert.match(html, /data-phase="backtrack" data-risk="basin"><strong>AMS · Backtrack<\/strong><p class="sb-ams-warn">Idea basin on 2 cards: archive the objections, backtrack and propose a new candidate\.<\/p>/);
  view.update({ ...richModel(3), ams: { phase: 'prove', topology: 'phased', candidateCount: 1 } });
  assert.match(root.innerHTML, /data-risk="none"><strong>AMS · Prove<\/strong> <span class="sb-caption">Phased · 1 candidate<\/span><\/div>/);
  view.update({ ...richModel(3), ams: { phase: 'backtrack', redelegations: [{ thread: 'goal-epoch', stalledExecutor: 'mufa', rejectStreak: 2, suggestedAssignee: 'zeno', suggestedTool: 'claude' }, { thread: 'bad', stalledExecutor: 'x', rejectStreak: 1 }] } });
  assert.match(root.innerHTML, /data-phase="backtrack" data-risk="loop"><strong>AMS · Backtrack<\/strong><p class="sb-ams-warn">Executor loop on #goal-epoch \(2 rejects on @mufa\): delegate to @zeno \(claude\)\.<\/p><\/div>/);
  view.destroy();
});

test('ams: hostile objections, candidates, judge ids and topology are escaped', () => {
  const root = new MockRoot();
  const view = mountSwarm(root, { ...richModel(3), ams: { phase: 'judge', topology: '<img src=x onerror=alert(1)>', redelegations: [{ thread: '<svg onload=1>', stalledExecutor: '<b onclick=2>', rejectStreak: 3, suggestedAssignee: '<script>3</script>', suggestedTool: '<i>claude</i>' }] } });
  view.focusCard({ cardId: 'h', card: { id: 'h', title: 'T', lane: 'review', judgedBy: '<b onclick=x>j</b>',
    candidates: [{ by: '"><svg onload=1>', summary: '<script>alert(1)</script>' }],
    objections: [{ by: 'agent-1', reason: '</li><img src=x onerror=1>' }, { by: '<i>', reason: 'ok' }, 'not a record', { by: 'agent-2' }] } });
  const html = root.innerHTML.slice(0, root.innerHTML.indexOf('<div class="sb-columns">')); // avatars are SVG by design
  assert.ok(!/<img|<script|<svg|<b onclick|<i>/.test(html), 'no hostile markup in the focus panel or AMS strip');
  assert.match(html, /<span class="sb-caption">&lt;img src=x onerror=alert<\/span>/, 'topology is escaped and capped');
  assert.match(html, /Judged by &lt;b onclick=x&gt;j&lt;\/b&gt;/);
  assert.match(html, /<strong>&quot;&gt;&lt;svg onload=1&gt;:<\/strong> &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /Objections \(2\)/, 'records without a reason are dropped, not shown blank');
  assert.match(html, /<strong>Agent 1:<\/strong> &lt;\/li&gt;&lt;img src=x onerror=1&gt;/);
  view.destroy();
});

test('ams: card focus shows its judge, counterfactuals, idea-basin warning and archived objections', () => {
  const root = new MockRoot();
  const view = mountSwarm(root, richModel(3));
  const objections = Array.from({ length: 7 }, (_, i) => ({ by: `agent-${i % 3}`, reason: `reason ${i}`, seq: i }));
  view.focusCard({ cardId: 'k', card: { id: 'k', title: 'Gate', lane: 'done', judgedBy: 'agent-2', verifiedBy: 'agent-2', counterfactuals: 3,
    ideaBasinRisk: true, candidates: [{ by: 'agent-0', summary: 'First try', seq: 1 }], objections } });
  let html = root.innerHTML;
  assert.match(html, /Judged by Agent 2 · 3 counterfactuals/);
  assert.doesNotMatch(html, /Verified by/, 'the same judge is not listed twice');
  assert.match(html, /<p class="sb-ams-warn">Idea-basin risk: backtrack and propose a new candidate\.<\/p>/);
  assert.match(html, /Candidates \(1\)<\/span><ul><li><strong>Agent 0:<\/strong> First try<\/li><\/ul>/);
  assert.match(html, /Objections \(7\) · latest 5/);
  assert.deepEqual([...html.matchAll(/reason (\d)/g)].map(m => +m[1]), [2, 3, 4, 5, 6], 'newest last; older ones counted, not dropped silently');
  view.focusCard({ cardId: 'k', card: { id: 'k', title: 'Gate', lane: 'done', judgedBy: 'room', verifiedBy: 'room', counterfactuals: 1, ideaBasinRisk: 'true' }, refresh: true });
  html = root.innerHTML;
  assert.match(html, /Judged by room record · 1 counterfactual</);
  assert.doesNotMatch(html, /Idea-basin|Objections|Candidates/, 'risk needs an explicit true; empty archives render nothing');
  view.focusCard({ cardId: 'k', card: { id: 'k', title: 'Gate', lane: 'review', judgedBy: 'agent-1', ideaBasinRisk: true, objections }, refresh: true });
  view.focusCard({ cardId: 'k', absent: true, refresh: true });
  html = root.innerHTML;
  assert.doesNotMatch(html, /Judged by|Idea-basin|Objections|counterfactual/, 'a frame without the card shows none of its verdicts');
  view.focusCard({ cardId: 'z', card: { id: 'z', title: 'Plain', lane: 'todo', counterfactuals: 0 } });
  assert.doesNotMatch(root.innerHTML, /counterfactual|Judged by|sb-cf-archive/);
  view.destroy();
});

test('ams: each swarm tab shows only its own AMS health, live and in replay', async () => {
  const snap = swarmSnapshot();
  snap.ams = { phase: 'judge', topology: 'phased' };
  snap.swarms[0].stage.ams = { phase: 'explore', groupthinkRisk: true };
  const page = await loadCockpit({ snapshot: snap });
  assert.equal(page.api.latest.ams.phase, 'explore');
  assert.equal(page.viewCalls[0][1].ams.phase, 'explore', 'the inspector model carries this swarm\'s AMS');
  assert.equal(page.stageUpdates[0].model.ams.phase, 'explore');
  page.tabs.listeners.click({ target: { closest: () => ({ dataset: { swarmId: 'orbit' } }) } });
  assert.equal(page.api.latest.ams, null, 'ORBIT reports no AMS: nothing borrowed from another swarm or the top level');
  assert.equal(page.viewCalls.filter(([k]) => k === 'update').at(-1)[1].ams, null);
  assert.equal(page.stageUpdates.at(-1).model.ams, null);
  const next = swarmSnapshot();
  next.swarms[1].model.ams = { phase: 'prove' };
  page.send('snapshot', next);
  assert.equal(page.viewCalls.filter(([k]) => k === 'update').at(-1)[1].ams.phase, 'prove');
  assert.equal(page.api.latest.stage.ams.phase, 'prove', 'the stage of the same swarm gets the same record');
  // Replay paints AMS only from beats at or before the frame, never today's health.
  const rp = swarmSnapshot();
  rp.swarms[0].stage.ams = { phase: 'judge' };
  rp.swarms[0].stage.timeline = [{ seq: 1, fromId: 'a', beatKind: 'claim', boardAt: [] }, { seq: 2, fromId: 'a', beatKind: 'claim', ams: { phase: 'explore' } }, { seq: 3, fromId: 'a', beatKind: 'sync' }];
  const replay = await loadCockpit({ snapshot: rp });
  replay.api.enterReplay(0);
  assert.equal(replay.stageUpdates.at(-1).model.ams, null);
  assert.equal(replay.stageUpdates.at(-1).opts.timelineEvent.ams, null);
  replay.api.enterReplay(2);
  assert.equal(replay.stageUpdates.at(-1).model.ams.phase, 'explore');
  assert.equal(replay.stageUpdates.at(-1).opts.timelineEvent.ams.phase, 'explore');
  // Single-swarm snapshots: AMS beside the stage reaches the inspector; without AMS the snapshot is untouched.
  const legacy = { stage: { agents: [], board: [], timeline: [], ams: { phase: 'prove' } }, model: { agents: [] } };
  const one = await loadCockpit({ snapshot: legacy });
  assert.equal(one.viewCalls[0][1].ams.phase, 'prove');
});


test('ams #2731: in replay the inspector shows the frame\'s AMS, even across live snapshots, and live AMS again on exit', async () => {
  const snap = swarmSnapshot();
  const st = snap.swarms[0].stage;
  st.ams = { phase: 'backtrack', ideaBasinCards: ['c1'] };
  const future = { id: 'c1', title: 'Router', lane: 'doing', ideaBasinRisk: true, judgedBy: 'z', counterfactuals: 2,
    candidates: [{ by: 'a', summary: 'v1' }], objections: [{ by: 'z', reason: 'r1' }, { by: 'y', reason: 'r2' }] };
  st.board = [future];
  st.timeline = [{ seq: 1, fromId: 'a', beatKind: 'sync' },
    { seq: 2, fromId: 'z', beatKind: 'finding', ams: { phase: 'prove' }, boardAt: [{ ...future, ideaBasinRisk: false, objections: [future.objections[0]], judgedBy: null, counterfactuals: 0 }] },
    { seq: 3, fromId: 'y', beatKind: 'finding', ams: st.ams, boardAt: [future] }];
  const page = await loadCockpit({ snapshot: snap });
  const lastView = () => page.viewCalls.filter(([k]) => k === 'update').at(-1)[1];
  page.select('a', { cardId: 'c1' });
  page.api.enterReplay(1);
  assert.equal(lastView().ams.phase, 'prove', 'the inspector follows the frame, not the live backtrack');
  assert.deepEqual(lastView().agents, page.api.latest.model.agents, 'agents stay live');
  page.send('snapshot', snap);
  assert.equal(lastView().ams.phase, 'prove', 'a live snapshot during replay keeps the frame\'s AMS');
  // Before the first historical board, the live board stands in for lanes only: no future verdicts.
  page.api.enterReplay(0);
  assert.equal(lastView().ams, null, 'no AMS was reported yet at this frame');
  const focus = page.viewCalls.filter(([k, o]) => k === 'focusCard' && o?.refresh).at(-1)[1];
  assert.equal(focus.card.lane, 'doing');
  for (const k of ['objections', 'candidates', 'judgedBy', 'counterfactuals', 'ideaBasinRisk']) assert.equal(k in focus.card, false, k);
  assert.equal(page.stageUpdates.at(-1).model.board[0].objections, undefined, 'the stage gets the same stripped board');
  page.api.exitReplay();
  assert.equal(lastView().ams.phase, 'backtrack', 'live health returns on exit');
  assert.equal(page.api.latest.stage.board[0].objections.length, 2, 'the live board itself is never stripped');
});

test('ams #2801: before the first historical board, a later approval is not shown through verifiedBy or its badge', async () => {
  const snap = swarmSnapshot();
  const st = snap.swarms[0].stage;
  const approved = { id: 'c1', title: 'Router', lane: 'done', badge: '✓', judgedBy: 'judge', verifiedBy: 'judge', ownerId: 'a' };
  st.board = [approved];
  st.timeline = [{ seq: 0, fromId: 'a', beatKind: 'sync' }, { seq: 1, fromId: 'a', beatKind: 'claim', boardAt: [{ ...approved, lane: 'doing', badge: null, judgedBy: null, verifiedBy: null }] },
    { seq: 3, fromId: 'judge', beatKind: 'verified', boardAt: [approved] }];
  const page = await loadCockpit({ snapshot: snap });
  const focusAt = () => page.viewCalls.filter(([k, o]) => k === 'focusCard' && o?.refresh).at(-1)[1].card;
  page.select('a', { cardId: 'c1' });
  page.api.enterReplay(1);
  assert.equal(focusAt().verifiedBy, null, 'the recorded board at seq 1 has no approval');
  page.api.enterReplay(0);
  const early = focusAt();
  assert.equal('verifiedBy' in early || 'judgedBy' in early, false, 'no future approver before the first board');
  assert.equal(early.badge, null, 'no future ✓ badge');
  // Through the real inspector renderer, too.
  const root = new MockRoot();
  const view = mountSwarm(root, richModel(3));
  view.focusCard({ cardId: 'c1', card: early });
  assert.doesNotMatch(root.innerHTML, /Verified by|Judged by|sb-cf-badge/);
  view.destroy();
  page.api.enterReplay(2);
  assert.equal(focusAt().verifiedBy, 'judge', 'the recorded approval frame keeps it');
  page.api.exitReplay();
  assert.equal(page.api.latest.stage.board[0].verifiedBy, 'judge', 'the live board is never stripped');
  assert.equal(page.api.latest.stage.board[0].badge, '✓');
});

test('ams #2731: a long archive counts every entry and shows the newest five', () => {
  const root = new MockRoot();
  const view = mountSwarm(root, richModel(3));
  const objections = Array.from({ length: 55 }, (_, i) => ({ by: 'agent-1', reason: `objection ${i + 1}` }));
  view.focusCard({ cardId: 'n', card: { id: 'n', title: 'Long', lane: 'review', objections } });
  const html = root.innerHTML;
  assert.match(html, /Objections \(55\) · latest 5/);
  assert.deepEqual([...html.matchAll(/objection (\d+)/g)].map(m => +m[1]), [51, 52, 53, 54, 55]);
  view.destroy();
});

test('idle motion science: 2D gaze + head/tail articulation + non-periodic quiet rest', async () => {
  for (const chick of [false, true]) {
    const base = renderStarlingSvg({ size: 64, chick, lead: !chick, idPrefix: 'id0-' });
    const explicitZero = renderStarlingSvg({ size: 64, chick, lead: !chick, lookY: 0, headPitch: 0, tailPitch: 0, idPrefix: 'id0-' });
    assert.equal(explicitZero, base, `zero articulation preserves exact ${chick ? 'chick' : 'adult'} output`);

    const gazeDown = starlingShapes({ chick, look: 0.3, lookY: 0.5, detail: 'full' });
    const gazeUp = starlingShapes({ chick, look: 0.3, lookY: -0.5, detail: 'full' });
    const circlesDown = gazeDown.filter(s => s.type === 'circle');
    const circlesUp = gazeUp.filter(s => s.type === 'circle');
    assert.ok(circlesDown[1].cy > circlesUp[1].cy + 0.6, '2D vertical gaze shifts pupil cleanly inside iris');

    const headUp = renderStarlingSvg({ size: 64, chick, lead: !chick, headPitch: -0.5, idPrefix: 'h-' });
    const headDown = renderStarlingSvg({ size: 64, chick, lead: !chick, headPitch: 0.5, idPrefix: 'h-' });
    assert.notEqual(headUp, headDown, 'cervical headPitch articulates head/bill/crown');

    const tailUp = renderStarlingSvg({ size: 64, chick, tailPitch: -0.5, idPrefix: 't-' });
    const tailDown = renderStarlingSvg({ size: 64, chick, tailPitch: 0.5, idPrefix: 't-' });
    assert.notEqual(tailUp, tailDown, 'caudal tailPitch articulates tail counterbalance');
  }
  const stageSrc = readFileSync(new URL('./flock-stage.mjs', import.meta.url), 'utf8');
  assert.equal(/Math\.sin\(now\s*\*\s*0\.005[28]/.test(stageSrc), false, 'mechanical peck/hop sine loops removed');
  assert.match(stageSrc, /nextFlockGestureAt = now \+ 1000/, 'the flock shares a one-second gesture budget');
  assert.match(stageSrc, /allowMotion && !isWorking && !stageEnded && !replayHold/, 'idle life pauses during work, reduced motion, completion, and replay');
});

// ---------------- Side panel (#3337): three views, bird switcher, cross-agent Activity ----------------
/** A mock host that, like a browser, cannot focus what is not displayed: rows in a folded roster
 * and controls in a panel that is not the view on screen. */
class HidingRoot extends MockRoot {
  isHidden(node) {
    if (typeof node.index !== 'number') return false;
    const ranges = [];
    const folded = this.html.match(/<section class="sb-roster"[^>]*data-open="false">/);
    if (folded) ranges.push([folded.index, this.html.indexOf('</section>', folded.index)]);
    for (const m of this.html.matchAll(/<div class="sb-panel"[^>]* hidden>/g)) {
      const next = this.html.indexOf('<div class="sb-panel"', m.index + 1);
      ranges.push([m.index, next < 0 ? this.html.length : next]);
    }
    return ranges.some(([from, to]) => node.index >= from && node.index < to);
  }
}
const shownView = root => root.innerHTML.match(/class="sb-views" data-view="(\w+)"/)?.[1];
const rosterOpen = root => root.innerHTML.match(/class="sb-roster"[^>]*data-open="(\w+)"/)?.[1];
const pressedKey = root => root.querySelectorAll('button').find(b => b.attrs['aria-pressed'] === 'true')?.dataset.key;
const feedOf = root => root.innerHTML.match(/<ul class="sb-feed">([^]*?)<\/ul>/)?.[1] ?? null;
const feedCount = root => (feedOf(root)?.match(/<li data-tone=/g) || []).length;
const TABS = ['agents', 'activity', 'room'];

test('sidepanel: three views share one panel; tabs switch it, the keyboard follows, and every panel stays in the markup', () => {
  const root = new MockRoot(), view = mountSwarm(root, richModel(3), { onSend() {} });
  assert.equal(shownView(root), 'agents');
  assert.deepEqual(TABS.map(v => root.byFocus('tab:' + v).attrs['aria-selected']), ['true', 'false', 'false']);
  assert.deepEqual(TABS.map(v => root.byFocus('tab:' + v).attrs.tabindex), ['0', '-1', '-1'], 'one tab stop: the selected tab');
  // A view that is not on screen is still in the markup, so its state is never lost.
  const html = root.innerHTML;
  for (const cls of ['sb-roster', 'sb-detail', 'sb-list', 'sb-form', 'sb-room', 'sb-chips']) assert.ok(html.includes(`class="${cls}"`), cls);
  assert.deepEqual([...html.matchAll(/data-panel="(\w+)" role="tabpanel"[^>]*?( hidden)?>/g)].map(m => [m[1], !!m[2]]),
    [['room', true], ['agents', false], ['activity', true]]);
  for (const v of TABS) assert.ok(html.includes(`id="${root.byFocus('tab:' + v).attrs['aria-controls']}"`), `the ${v} tab names its panel`);
  assert.ok(html.indexOf('class="sb-next"') < html.indexOf('class="sb-tabs"'), 'the Next action is pinned above the views');
  const css = readFileSync(new URL('./swarm-ui.css', import.meta.url), 'utf8');
  assert.ok(css.includes('.swarm-ui .sb-views>[data-panel]{display:none;'), 'panels are not displayed by default');
  for (const v of TABS) assert.ok(css.includes(`.swarm-ui .sb-views[data-view=${v}]>[data-panel=${v}]`), `${v} is displayed by its data-view`);

  const tab = root.byFocus('tab:activity'); tab.focus(); root.emit('click', tab);
  assert.equal(shownView(root), 'activity');
  assert.equal(root.byFocus('tab:activity').attrs['aria-selected'], 'true');
  assert.equal(root.ownerDocument.activeElement, root.byFocus('tab:activity'), 'the tab keeps focus through the repaint');
  assert.equal(root.innerHTML.includes('Acceptance criteria'), false, 'the room brief stays closed until Room is asked for');

  const press = (from, key) => { root.emit('keydown', root.byFocus('tab:' + from), { key }); return [shownView(root), root.ownerDocument.activeElement?.dataset.focus, root.lastEvent.defaultPrevented === true]; };
  assert.deepEqual(press('activity', 'ArrowRight'), ['room', 'tab:room', true]);
  assert.deepEqual(press('room', 'ArrowRight'), ['agents', 'tab:agents', true], 'arrows wrap');
  assert.deepEqual(press('agents', 'ArrowLeft'), ['room', 'tab:room', true]);
  assert.deepEqual(press('room', 'Home'), ['agents', 'tab:agents', true]);
  assert.deepEqual(press('agents', 'End'), ['room', 'tab:room', true]);
  assert.deepEqual(press('room', 'a'), ['room', 'tab:room', false], 'other keys are left alone');
  root.emit('keydown', root.byFocus('message'), { key: 'ArrowRight' });
  assert.equal(shownView(root), 'room', 'arrow keys in the composer never change the view');

  // Entering Room opens the brief: requests, handoffs, criteria and decisions without another click.
  assert.equal(root.byFocus('room-toggle').attrs['aria-expanded'], 'true');
  for (const text of ['Help requests', 'OPEN HELP REQUEST: audit', 'Handoffs (1)', 'Acceptance criteria (1)', '<li>suite passes</li>', 'Decisions (1)', '<li>keep 2-arg onSend</li>'])
    assert.ok(root.innerHTML.includes(text), text);
  root.emit('click', root.byFocus('room:decisions'));
  root.emit('click', root.byFocus('tab:agents')); root.emit('click', root.byFocus('tab:room'));
  assert.equal(root.byFocus('room:decisions').attrs['aria-expanded'], 'false', 'a section the user closed stays closed');

  assert.match(render(richModel(2), { view: 'room' }), /class="sb-views" data-view="room"/);
  assert.match(render(richModel(2), { view: 'bogus' }), /class="sb-views" data-view="agents"/, 'an unknown view falls back to Agents');
  assert.match(render(model(2), { view: 'room' }), /No room brief or AMS health reported\./);
  view.destroy();
  assert.equal(root.listeners.get('keydown').size, 0);
});

test('sidepanel: a bird pill selects in one click; the roster folds on selection and opens on request, with no selection, or while filtering', () => {
  const root = new MockRoot(), initial = richModel(5), view = mountSwarm(root, initial, { onSend() {} });
  const key = i => agentKey(normalizeModel(initial).agents[i]);
  const birds = host => host.nodes.filter(n => n.dataset.action === 'bird');
  assert.deepEqual(birds(root).map(b => b.dataset.key), [0, 1, 2, 3, 4].map(key));
  assert.equal((root.innerHTML.match(/class="sb-bird-sub"/g) || []).length, 2, 'agents 0 and 3 report children');
  assert.equal((root.innerHTML.match(/class="sb-sub"/g) || []).length, 2, 'the roster badge class is not reused by the strip');
  assert.equal(rosterOpen(root), 'false', 'with an agent selected its workspace leads the panel');
  assert.equal(root.byFocus('toggle-roster').attrs['aria-expanded'], 'false');
  assert.match(root.innerHTML, />Browse all \(5\)</);
  assert.ok(root.innerHTML.indexOf('class="sb-birds"') < root.innerHTML.indexOf('class="sb-detail"'), 'switcher, then workspace');

  const pill = root.byFocus('bird:' + key(2)); pill.focus(); root.emit('click', pill);
  assert.equal(pressedKey(root), key(2));
  assert.match(root.innerHTML, /<h3>Agent 2 <span class="sb-state" data-state="blocked">Blocked<\/span><\/h3>/);
  assert.equal(root.ownerDocument.activeElement, root.byFocus('bird:' + key(2)));
  assert.equal(rosterOpen(root), 'false');

  root.emit('click', root.byFocus('toggle-roster'));
  assert.deepEqual([rosterOpen(root), root.byFocus('toggle-roster').attrs['aria-expanded']], ['true', 'true']);
  root.emit('click', root.byFocus('row:' + key(1)));
  assert.deepEqual([pressedKey(root), rosterOpen(root)], [key(1), 'false'], 'choosing a row folds the roster');

  // An explicit pick always folds the roster, filtered or not; the filter is kept for the next look.
  const blocked = () => root.byFocus('filter:blocked').attrs['aria-checked'];
  root.emit('click', root.byFocus('toggle-roster')); root.emit('click', root.byFocus('filter:blocked'));
  assert.deepEqual([rosterOpen(root), blocked()], ['true', 'true']);
  assert.deepEqual(root.nodes.filter(n => n.dataset.action === 'select').map(n => n.dataset.key), [key(2)], 'only the blocked agent is listed');
  root.emit('click', root.byFocus('row:' + key(2)));
  assert.deepEqual([pressedKey(root), rosterOpen(root), blocked()], [key(2), 'false', 'true'], 'a filtered row folds the roster');
  assert.match(root.innerHTML, />Browse 1 of 5</, 'the button says what the kept filter will show');
  root.emit('click', root.byFocus('toggle-roster'));
  assert.deepEqual([rosterOpen(root), blocked()], ['true', 'true'], 'reopening shows the filter still in use');
  root.emit('click', root.byFocus('bird:' + key(4)));
  assert.deepEqual([pressedKey(root), rosterOpen(root), blocked()], [key(4), 'false', 'true'], 'a bird pill folds it too');
  root.emit('click', root.byFocus('filter:all'));
  assert.deepEqual([rosterOpen(root), blocked()], ['true', 'false'], 'using the filter opens the roster');
  assert.match(root.innerHTML, />Browse all \(5\)</);
  const search = root.byFocus('search'); search.value = 'Agent 3'; root.emit('input', search);
  assert.equal(rosterOpen(root), 'true');
  root.emit('click', root.byFocus('row:' + key(3)));
  assert.deepEqual([pressedKey(root), rosterOpen(root), root.byFocus('search').value], [key(3), 'false', 'Agent 3'], 'a row found by search folds it');
  const again = root.byFocus('search'); again.value = ''; root.emit('input', again);
  assert.equal(rosterOpen(root), 'true', 'typing in the search opens the roster');
  root.emit('click', root.byFocus('bird:' + key(2)));

  view.update({ ...initial, agents: initial.agents.filter(a => a.id !== 'agent-2') });
  assert.equal(pressedKey(root), undefined);
  assert.deepEqual([rosterOpen(root), root.byFocus('toggle-roster').disabled], ['true', true], 'nothing selected: the roster is the panel');
  assert.match(root.innerHTML, /Select an agent to inspect its work/);

  root.emit('click', root.byFocus('tab:room')); view.select('agent-3');
  assert.deepEqual([shownView(root), pressedKey(root), rosterOpen(root)], ['agents', key(3), 'false'], 'select() brings the agent forward from any view');
  view.destroy();

  // A folded row cannot hold focus in a browser: it goes to the same agent's bird pill.
  const real = new HidingRoot(), realView = mountSwarm(real, richModel(5));
  real.emit('click', real.byFocus('toggle-roster'));
  const row = real.byFocus('row:' + key(4)); row.focus();
  assert.equal(real.ownerDocument.activeElement, row);
  real.emit('click', row);
  assert.equal(real.ownerDocument.activeElement, real.byFocus('bird:' + key(4)));
  realView.destroy();

  // The strip stays short in a crowd: the first eight, plus the selected agent when it is further down.
  const many = new MockRoot(), crowd = mountSwarm(many, model(20));
  assert.equal(birds(many).length, 8);
  crowd.select('agent-15');
  assert.deepEqual([birds(many).length, birds(many).at(-1).dataset.key], [9, agentKey({ id: 'agent-15', incarnation: 1, sessionId: 'session-1-15' })]);
  assert.match(many.innerHTML, />Browse all \(20\)</);
  crowd.destroy();
  const solo = new MockRoot(), one = mountSwarm(solo, model(1));
  assert.equal(solo.byFocus('toggle-roster'), undefined, 'one agent needs no switcher');
  one.destroy();
});

test('sidepanel: fledglings open once by themselves for 1 to 8 children, then obey the toggle; a large brood is paged', () => {
  const kids = n => Array.from({ length: n }, (_, i) => ({ name: `kid ${i + 1}`, state: i ? 'listening' : 'active', role: i ? 'Explore' : 'kid',
    steps: i + 1, turnsCompleted: i, model: 'm-1', effort: i ? '' : 'high', summary: `summary \`${i + 1}\`` }));
  const base = model(3); base.agents[0].children = kids(2); base.agents[1].children = kids(9); base.agents[2].children = [];
  const k = i => agentKey(normalizeModel(base).agents[i]);
  const root = new MockRoot(), view = mountSwarm(root, base);
  const cards = () => (root.innerHTML.match(/class="sb-kid"/g) || []).length;
  assert.deepEqual([root.byFocus('children').attrs['aria-expanded'], cards()], ['true', 2]);
  assert.ok(root.innerHTML.includes('>2 reported native children</button>'));
  assert.match(root.innerHTML, /<strong title="kid 1">kid 1<\/strong>/);
  assert.match(root.innerHTML, /data-state="active">Working<\/span> <span class="sb-caption" title="1 step · m-1 \(high\)">/, 'a role already in the name is not repeated');
  assert.match(root.innerHTML, /· Explore · 2 steps · 1 turn · m-1</);
  assert.match(root.innerHTML, /class="sb-kid-sum">summary <code>2<\/code></);

  root.emit('click', root.byFocus('children'));
  assert.equal(cards(), 0);
  view.update(base);
  assert.equal(cards(), 0, 'a new snapshot does not reopen what the user closed');
  root.emit('click', root.byFocus('bird:' + k(1)));
  assert.deepEqual([root.byFocus('children').attrs['aria-expanded'], cards()], ['false', 0], 'nine children wait for the toggle');
  root.emit('click', root.byFocus('bird:' + k(0)));
  assert.equal(cards(), 0, 'coming back does not reopen it either');

  view.expandChildren('agent-1');
  assert.equal(cards(), 8);
  assert.match(root.innerHTML, />Show all 9</);
  root.emit('click', root.byFocus('more:kids:' + k(1)));
  assert.equal(cards(), 9);
  assert.match(root.innerHTML, />Show first 8</);

  root.emit('click', root.byFocus('bird:' + k(2)));
  assert.equal(root.byFocus('children').disabled, true);
  assert.match(root.innerHTML, />0 reported native children</);
  const later = structuredClone(base); later.agents[2].children = kids(3);
  view.update(later);
  assert.equal(cards(), 3, 'children that arrive later open once');

  root.emit('click', root.byFocus('tab:room')); view.expandChildren('agent-0');
  assert.deepEqual([shownView(root), pressedKey(root), cards()], ['agents', k(0), 2], 'a fledgling picked on the stage opens its parent with the brood shown');
  view.destroy();
});

test('sidepanel: Activity is one stream across agents: each message once, numeric ids newest first, filtered by #thread, long text clamped', () => {
  const ids = (value, thread) => activityFeed(normalizeModel(value), thread).map(e => e.m.id);
  assert.deepEqual(ids(richModel(3)), ['503', '202', '201', '102', '101', '002', '001']);
  assert.deepEqual(ids(richModel(3), 'v2-ui'), ['201', '101', '001']);
  assert.deepEqual(ids(richModel(3), 'nope'), []);
  const odd = model(2);
  odd.agents[0].thread = [{ id: 'b', body: 'one' }, { body: 'same', from: 'x' }, { id: 7, body: 'seven' }];
  odd.agents[1].thread = [{ body: 'same', from: 'x' }, { id: 'a', body: 'two' }, { id: '12', body: 'twelve' }, { id: 7, body: 'seven again' }];
  assert.deepEqual(activityFeed(normalizeModel(odd)).map(e => e.m.body), ['twelve', 'seven', 'one', 'same', 'two'],
    'numeric ids newest first; the rest keep roster order; a message held twice appears once');
  const wide = model(1); wide.agents[0].thread = [9, '1000000000000000', 21, '00030', '99999999999999999999'].map(id => ({ id, body: 'm' + id }));
  assert.deepEqual(activityFeed(normalizeModel(wide)).map(e => e.m.id), ['99999999999999999999', '1000000000000000', '00030', '21', '9'], 'ids are compared as whole numbers, however long');

  const root = new MockRoot(), view = mountSwarm(root, richModel(3), { onSend() {} });
  assert.equal(feedOf(root), null, 'the stream is built only while Activity is on screen');
  root.emit('click', root.byFocus('tab:activity'));
  assert.equal(feedCount(root), 7);
  assert.equal((feedOf(root).match(/bad provenance/g) || []).length, 1, 'a message three agents hold appears once');
  assert.match(root.innerHTML, /7 messages · newest first/);
  assert.ok(feedOf(root).indexOf('verify message') < feedOf(root).indexOf('ui message'), 'newest first');
  assert.equal((feedOf(root).match(/class="sb-msg-face sb-msg-mono"/g) || []).length, 7, 'a sender outside the roster gets a plain initial, not a bird');

  root.emit('click', root.byFocus('chip:v2-ui'));
  assert.equal(feedCount(root), 3);
  assert.match(root.innerHTML, /#v2-ui · 3 messages · newest first/);
  root.emit('click', root.byFocus('feed-clear'));
  assert.equal(feedCount(root), 7);
  root.emit('click', root.byFocus('feed-tag:id:202'));
  assert.deepEqual([root.byFocus('chip:v2-verify').attrs['aria-checked'], feedCount(root)], ['true', 3], 'a #thread tag on a message filters too');
  root.emit('click', root.byFocus('chip-all'));
  assert.equal(root.nodes.filter(n => n.dataset.focus === 'reply:001').length, 1, 'the workspace Reply token stays unique');
  assert.equal(root.nodes.filter(n => ['feed-reply', 'feed-open'].includes(n.dataset.action)).length, 0, 'Peer and Relay are not agents in this room: nothing to reply to, nobody to open');
  assert.equal((root.innerHTML.match(/class="sb-caption sb-feed-why">No message here records which session wrote it, so the stream offers Open instead of Reply\.</g) || []).length, 1, 'said once, not on every message');

  const long = richModel(2);
  long.agents[0].thread = [{ id: 900, thread: 'v2-ui', from: 'Agent 1', kind: 'inform #v2-ui', body: 'x'.repeat(400), evidence: 'unverified' }];
  view.update(long);
  assert.match(feedOf(root), /<span class="sb-msg-face" data-variant="\w+"><svg/, 'a roster sender is shown as its bird');
  assert.deepEqual([root.byFocus('feed-open:id:900').dataset.key, root.byFocus('feed-reply:900')], [agentKey(normalizeModel(long).agents[1]), undefined],
    'a name exactly one agent bears can be opened; without the author on record it cannot be replied to from here');
  assert.match(feedOf(root), /<span class="sb-msg-kind">inform<\/span>/, 'a #thread the tag already says is not repeated');
  assert.match(feedOf(root), /class="sb-msg-body sb-clamp"/);
  root.emit('click', root.byFocus('more:feed:id:900'));
  assert.doesNotMatch(feedOf(root), /sb-clamp/);
  assert.equal(root.byFocus('more:feed:id:900').attrs['aria-expanded'], 'true');
  assert.ok(feedOf(root).includes('x'.repeat(400)), 'the whole text is in the markup either way');

  const big = model(1); big.agents[0].thread = Array.from({ length: 45 }, (_, i) => ({ id: i + 1, body: `m${i + 1}` }));
  view.update(big);
  assert.equal(feedCount(root), 40);
  assert.match(root.innerHTML, />Show 5 older<\/button><span class="sb-caption">40 of 45 shown</);
  assert.ok(feedOf(root).includes('>m45<') && !feedOf(root).includes('>m5<'), 'the newest forty');
  root.emit('click', root.byFocus('feed-older'));
  assert.deepEqual([feedCount(root), root.byFocus('feed-older')], [45, undefined]);
  const quiet = model(1); quiet.agents[0].thread = [];
  view.update(quiet);
  assert.match(root.innerHTML, /class="sb-empty">No observed conversation yet\./);
  view.destroy();
});

test('sidepanel: Reply in the stream is offered only to the session that wrote the message; it carries that message\'s #thread or none and focuses the composer', async () => {
  const value = model(5), calls = [];
  value.agents[0].name = 'Vega'; value.agents[1].name = 'Zeno'; value.agents[2].sessionId = null; value.agents[3].name = 'Twin'; value.agents[4].name = 'Twin';
  const binding = i => ({ id: value.agents[i].id, incarnation: value.agents[i].incarnation, sessionId: value.agents[i].sessionId });
  const msg = (id, from, extra = {}) => ({ id, from, kind: 'inform', body: 'message ' + id, evidence: 'unverified', ...extra });
  const outside = msg(11, 'guest');
  value.agents[0].thread = [
    msg(10, 'Zeno', { thread: 't1', author: binding(1) }),                                        // written by Zeno's current session
    msg(13, 'Zeno', { author: binding(1) }),                                                      // the same, without a #thread
    msg(15, 'Zeno', { author: { ...binding(1), incarnation: 0, sessionId: 'session-before' } }),  // written by an earlier Zeno
    msg(16, 'Zeno'),                                                                               // no author on record
    msg(17, 'Zeno', { author: { id: 'elsewhere/zeno', incarnation: 1, sessionId: 's' } }),       // someone else who shows Zeno's name
    msg(18, 'Zeno', { author: binding(1), replyId: null }),                                       // cannot be referenced
    msg(19, 'Zeno', { author: { id: 'agent-1', incarnation: 1 } }),                               // half a binding is no binding
    outside];
  value.agents[1].thread = [outside];
  value.agents[2].thread = [msg(14, 'Twin')];
  value.agents[3].thread = [msg(12, 'Agent 2', { author: { id: 'agent-2', incarnation: 1, sessionId: 'gone' } })];
  value.agents[4].thread = [];
  const [vega, zeno, unbound] = normalizeModel(value).agents.map(agentKey);
  const root = new MockRoot();
  const view = mountSwarm(root, value, { onSend: async (...args) => { calls.push(args); return { kind: 'routed', eventId: 'evt-1' }; } });
  root.emit('click', root.byFocus('tab:activity'));
  assert.equal(feedCount(root), 10, 'the message Vega and Zeno both hold appears once');
  assert.deepEqual(root.nodes.filter(n => n.dataset.action === 'feed-reply').map(n => n.dataset.id).sort(), ['10', '13'],
    'Reply only where the author on record is an agent\'s current id, incarnation and session');
  const reply = root.byFocus('feed-reply:10');
  assert.deepEqual([reply.dataset.key, reply.attrs.title, reply.disabled], [zeno, 'Reply to Zeno', false]);
  assert.deepEqual(Object.fromEntries(root.nodes.filter(n => n.dataset.action === 'feed-open').map(n => [n.dataset.focus.slice('feed-open:id:'.length), n.dataset.key])),
    { 12: unbound, 15: zeno, 16: zeno, 18: zeno, 19: zeno }, 'the others can open a named agent; 11, 14 and 17 name nobody in this room');
  assert.equal((feedOf(root).match(/<span class="sb-caption">written by another session<\/span>/g) || []).length, 2, 'an earlier Zeno, and an Agent 2 that is not bound now');
  assert.equal((feedOf(root).match(/class="sb-msg-face sb-msg-mono"/g) || []).length, 3, 'no bird for guest, for a name two agents bear, or for an outsider showing Zeno\'s name');
  assert.match(root.byFocus('feed-open:id:16').attrs.title, /does not record which session wrote it.*nothing is addressed/);
  assert.doesNotMatch(root.innerHTML, /sb-feed-why/, 'the room-wide note is for rooms where no message records its author');

  reply.focus(); root.emit('click', reply);
  assert.deepEqual([shownView(root), pressedKey(root), rosterOpen(root)], ['agents', zeno, 'false']);
  assert.equal(root.ownerDocument.activeElement, root.byFocus('message'), 'the composer has focus');
  assert.equal(root.byFocus('thread').value, 't1');
  assert.match(root.innerHTML, /Replying to #10/);
  // The next reply answers a message that has no #thread: the composer must not keep the last one.
  root.emit('click', root.byFocus('tab:activity')); root.emit('click', root.byFocus('feed-reply:13'));
  assert.equal(root.byFocus('thread').value, '');
  assert.match(root.innerHTML, /Replying to #13/);
  enter(root, 'on it'); await root.emit('submit', root.querySelector('.sb-form'));
  assert.deepEqual(calls.map(([target, body, meta]) => [target.id, target.sessionId, body, { ...meta }]), [['agent-1', 'session-1-1', 'on it', { thread: null, intent: null, replyTo: '13' }]]);

  // Open names an agent and addresses nothing.
  root.emit('click', root.byFocus('bird:' + vega)); root.emit('click', root.byFocus('tab:activity'));
  const open = root.byFocus('feed-open:id:15'); open.focus(); root.emit('click', open);
  assert.deepEqual([shownView(root), pressedKey(root), /Replying to/.test(root.innerHTML), root.byFocus('thread').value], ['agents', zeno, false, '']);
  assert.equal(root.ownerDocument.activeElement, root.byFocus('bird:' + zeno));

  // The #thread rule in an agent's own conversation, including a #thread the user typed before choosing Reply.
  root.emit('click', root.byFocus('bird:' + vega));
  root.emit('click', root.byFocus('reply:10'));
  assert.equal(root.byFocus('thread').value, 't1');
  root.emit('click', root.byFocus('reply:13'));
  assert.deepEqual([root.byFocus('thread').value, /Replying to #13/.test(root.innerHTML)], ['', true]);
  const typed = root.byFocus('thread'); typed.value = 'mine'; root.emit('input', typed);
  root.emit('click', root.byFocus('reply:11'));
  assert.equal(root.byFocus('thread').value, '', 'a reply is addressed to its message: that id, that #thread or none');
  enter(root, 'noted'); await root.emit('submit', root.querySelector('.sb-form'));
  assert.deepEqual([calls[1][0].id, { ...calls[1][2] }], ['agent-0', { thread: null, intent: null, replyTo: '11' }], 'in an agent\'s own conversation the recipient is that agent, stated above the composer');
  view.destroy();

  const readOnly = new MockRoot(), ro = mountSwarm(readOnly, value);
  readOnly.emit('click', readOnly.byFocus('tab:activity'));
  assert.equal(readOnly.byFocus('feed-reply:10').disabled, true, 'without a message adapter the stream is read-only');
  ro.destroy();

  // The author is read strictly: a whole binding or nothing.
  const read = author => normalizeModel({ agents: [{ id: 'a', thread: [{ id: 1, body: 'x', author }] }] }).agents[0].thread[0].author;
  assert.deepEqual(read({ id: 'r/a', incarnation: 1700000400.5, sessionId: 's', extra: 1 }), { id: 'r/a', incarnation: 1700000400.5, sessionId: 's' });
  for (const bad of [undefined, null, 'r/a', [], {}, { id: 'r/a' }, { id: 'r/a', incarnation: 1 }, { id: 'r/a', sessionId: 's' }, { id: ' ', incarnation: 1, sessionId: 's' }, { id: 'r/a', incarnation: NaN, sessionId: 's' }, { id: 'r/a', incarnation: 1, sessionId: 7 }])
    assert.equal(read(bad), undefined, JSON.stringify(bad) ?? 'undefined');
});

test('sidepanel: a reply chosen in the stream stands only while the stream still offers it; a snapshot that withdraws the author takes the reply and leaves the text', async () => {
  const base = model(3), calls = [];
  base.agents[1].name = 'Zeno';
  const zenoNow = { id: 'agent-1', incarnation: 1, sessionId: 'session-1-1' };
  const msg = (id, extra = {}) => ({ id, from: 'Zeno', kind: 'inform', body: 'message ' + id, evidence: 'unverified', thread: 'work', author: zenoNow, ...extra });
  base.agents[0].thread = [msg(15), msg(16)]; base.agents[1].thread = [msg(16)]; base.agents[2].thread = [msg(15)];
  const zeno = agentKey(normalizeModel(base).agents[1]);
  // The same room after a later snapshot: `change` rewrites every copy of message 15, or removes it.
  const revised = change => { const next = structuredClone(base); for (const a of next.agents) a.thread = a.thread.flatMap(m => m.id !== 15 ? [m] : change ? [change(m)] : []); return next; };
  const noAuthor = m => { const { author, ...rest } = m; return rest; };
  const replying = async (choose = root => root.emit('click', root.byFocus('feed-reply:15'))) => {
    const root = new MockRoot(), view = mountSwarm(root, structuredClone(base), { onSend: async (...args) => { calls.push(args); return { kind: 'routed', eventId: 'evt' }; } });
    root.emit('click', root.byFocus('tab:activity')); choose(root); enter(root, 'half-written');
    const composer = () => [/Replying to #15/.test(root.innerHTML), root.byFocus('thread').value, root.byFocus('message').value];
    const send = async () => { calls.length = 0; await root.emit('submit', root.querySelector('.sb-form')); return calls.map(([target, body, meta]) => [target.id, target.sessionId, body, { ...meta }]); };
    return { root, view, composer, send };
  };
  const withdrawn = /class="sb-notice" role="status">Reply to #15 was withdrawn: the room no longer records that this session wrote that message\. Your text is kept and is not addressed to a message now\.</;

  const kept = await replying();
  assert.deepEqual(kept.composer(), [true, 'work', 'half-written']);
  kept.view.update(structuredClone(base)); kept.view.update(revised(m => ({ ...m, body: 'edited' })));
  assert.deepEqual(kept.composer(), [true, 'work', 'half-written'], 'the author on record still names Zeno\'s session: the reply stands');
  assert.doesNotMatch(kept.root.innerHTML, /sb-notice/);
  assert.deepEqual(await kept.send(), [['agent-1', 'session-1-1', 'half-written', { thread: 'work', intent: null, replyTo: '15' }]]);
  kept.view.destroy();

  const corrections = {
    'loses its author': revised(noAuthor),
    'names another session of Zeno': revised(m => ({ ...m, author: { ...zenoNow, sessionId: 'session-other' } })),
    'names another agent': revised(m => ({ ...m, author: { id: 'agent-2', incarnation: 1, sessionId: 'session-1-2' } })),
    'is no longer in the record': revised(null),
    'has one copy that disagrees': (() => { const next = structuredClone(base); next.agents[2].thread = [noAuthor(msg(15))]; return next; })(),
  };
  for (const [what, next] of Object.entries(corrections)) {
    const c = await replying();
    c.view.update(next);
    assert.deepEqual(c.composer(), [false, '', 'half-written'], `message 15 ${what}: the reply and its #thread go, the text stays`);
    assert.match(c.root.innerHTML, withdrawn, what);
    c.root.emit('click', c.root.byFocus('tab:activity'));
    assert.notEqual(c.root.byFocus('feed-reply:15')?.dataset.key, zeno, `${what}: the stream no longer offers Zeno that reply either`);
    assert.equal(c.root.byFocus('feed-reply:15')?.dataset.key, what === 'names another agent' ? agentKey(normalizeModel(base).agents[2]) : undefined, `${what}: it is offered to the author now on record, or to nobody`);
    c.root.emit('click', c.root.byFocus('tab:agents'));
    assert.deepEqual(await c.send(), [['agent-1', 'session-1-1', 'half-written', { thread: null, intent: null, replyTo: null }]], `${what}: what is sent carries no reply id and no #thread`);
    assert.doesNotMatch(c.root.innerHTML, /sb-notice/, 'the note goes once the text is sent');
    c.view.destroy();
  }

  // A #thread the user typed after choosing Reply is theirs: the withdrawal takes only the reply.
  const own = await replying();
  const field = own.root.byFocus('thread'); field.value = 'mine'; own.root.emit('input', field);
  own.view.update(revised(noAuthor));
  assert.deepEqual(own.composer(), [false, 'mine', 'half-written']);
  // The user readdresses: the note has said its piece.
  own.root.emit('click', own.root.byFocus('reply:16'));
  assert.deepEqual([/Replying to #16/.test(own.root.innerHTML), /sb-notice/.test(own.root.innerHTML)], [true, false]);
  own.view.destroy();

  // The note waits for the user when the withdrawal arrives while another agent is on screen, and typing does not dismiss it.
  const away = await replying();
  away.root.emit('click', away.root.byFocus('bird:' + agentKey(normalizeModel(base).agents[0])));
  away.view.update(revised(noAuthor));
  assert.doesNotMatch(away.root.innerHTML, /sb-notice/);
  away.root.emit('click', away.root.byFocus('bird:' + zeno));
  assert.match(away.root.innerHTML, withdrawn);
  enter(away.root, 'half-written, continued'); away.view.update(revised(noAuthor));
  assert.match(away.root.innerHTML, withdrawn);
  assert.equal(away.root.byFocus('message').value, 'half-written, continued');
  away.view.destroy();

  // A reply chosen in Zeno's own conversation names its recipient above the composer: it is not a stream reply and is not rechecked.
  const direct = await replying(root => { root.emit('click', root.byFocus('bird:' + agentKey(normalizeModel(base).agents[0]))); root.emit('click', root.byFocus('reply:15')); });
  direct.view.update(revised(noAuthor));
  assert.deepEqual(direct.composer(), [true, 'work', 'half-written']);
  direct.view.destroy();
  // Choosing Reply in Zeno's conversation afterwards replaces the stream reply with such a reply.
  const again = await replying();
  again.root.emit('click', again.root.byFocus('reply:16'));
  const unsigned = structuredClone(base); for (const a of unsigned.agents) a.thread = a.thread.map(noAuthor);
  again.view.update(unsigned);
  assert.deepEqual([/Replying to #16/.test(again.root.innerHTML), again.root.byFocus('thread').value, /sb-notice/.test(again.root.innerHTML)], [true, 'work', false]);
  again.view.destroy();

  // A composer locked by a send or a broadcast is left alone, then judged the moment it unlocks against
  // the model then on screen: no further snapshot is needed before the next message is right.
  const bare = /class="sb-notice" role="status">Reply to #15 was withdrawn: the room no longer records that this session wrote that message\. Nothing here is addressed to a message now\.</;
  const locked = (op, typedThread) => {
    let settle, first = true; const sent = [], root = new MockRoot();
    const held = () => new Promise((resolve, reject) => { settle = { routed: () => resolve({ kind: 'routed', eventId: 'evt' }), unknown: () => resolve({ kind: 'odd' }), failed: () => reject(new Error('offline')) }; });
    const view = mountSwarm(root, structuredClone(base), { onSend: (target, body, meta) => { sent.push([target.id, body, { ...meta }]); const hold = op === 'send' && first; first = false; return hold ? held() : Promise.resolve({ kind: 'routed', eventId: 'evt' }); }, onBroadcast: held });
    root.emit('click', root.byFocus('tab:activity')); root.emit('click', root.byFocus('feed-reply:15'));
    if (typedThread) { const field = root.byFocus('thread'); field.value = typedThread; root.emit('input', field); }
    enter(root, 'in flight');
    const flying = op === 'send' ? root.emit('submit', root.querySelector('.sb-form')) : root.emit('click', root.byFocus('broadcast'));
    const land = async how => { settle[how](); await flying; await new Promise(resolve => setTimeout(resolve, 0)); };
    const composer = () => [/Replying to #15/.test(root.innerHTML), root.byFocus('thread').value, root.byFocus('message').value];
    const next = async text => { sent.length = 0; enter(root, text); await root.emit('submit', root.querySelector('.sb-form')); return sent.map(([id, body, meta]) => [id, body, meta]); };
    return { root, view, land, composer, next };
  };
  const unaddressed = text => [['agent-1', text, { thread: null, intent: null, replyTo: null }]];
  for (const [op, how] of [['send', 'failed'], ['send', 'unknown'], ['broadcast', 'failed']]) {
    const f = locked(op);
    f.view.update(revised(noAuthor));
    f.root.emit('click', f.root.byFocus('tab:activity')); f.root.emit('click', f.root.byFocus('feed-open:id:15'));
    assert.deepEqual([shownView(f.root), /sb-notice/.test(f.root.innerHTML), ...f.composer()], ['agents', false, true, 'work', 'in flight'], `${op}: nothing changes under an operation in flight, and Open shows the agent without touching its locked composer`);
    await f.land(how);
    assert.deepEqual([...f.composer(), withdrawn.test(f.root.innerHTML)], [false, '', 'in flight', true], `${op} ${how}: the composer unlocks without the withdrawn reply, text kept`);
    assert.deepEqual(await f.next('edited and sent at once'), unaddressed('edited and sent at once'), `${op} ${how}: the very next send carries no reply id and no #thread`);
    f.view.destroy();
  }
  const delivered = locked('send');
  delivered.view.update(revised(noAuthor)); await delivered.land('routed');
  assert.deepEqual([...delivered.composer(), /sb-notice/.test(delivered.root.innerHTML)], [false, 'work', '', false], 'a reply that went out is simply done; its #thread stays for a follow-up as after any sent reply');
  delivered.view.destroy();
  const shouted = locked('broadcast');
  shouted.view.update(revised(noAuthor)); await shouted.land('routed');
  assert.deepEqual([...shouted.composer(), bare.test(shouted.root.innerHTML)], [false, '', '', true], 'a routed broadcast empties the box; the reply it did not carry is withdrawn all the same');
  assert.deepEqual(await shouted.next('a new direct message'), unaddressed('a new direct message'));
  shouted.view.destroy();
  const mine = locked('broadcast', 'mine');
  mine.view.update(revised(noAuthor)); await mine.land('routed');
  assert.deepEqual(mine.composer(), [false, 'mine', ''], 'a #thread the user typed is kept');
  mine.view.destroy();
  // With the author still on record, nothing is taken away: the retry is the reply it was.
  for (const [op, how] of [['send', 'failed'], ['broadcast', 'routed']]) {
    const f = locked(op);
    f.view.update(structuredClone(base)); await f.land(how);
    assert.deepEqual([f.composer()[0], f.composer()[1], /sb-notice/.test(f.root.innerHTML)], [true, 'work', false], `${op} ${how}`);
    assert.deepEqual(await f.next('retry'), [['agent-1', 'retry', { thread: 'work', intent: null, replyTo: '15' }]]);
    f.view.destroy();
  }
  // The room changes under a send in flight: whichever comes first, the return or the outcome, the composer ends up judged.
  for (const order of ['back before the outcome', 'outcome while away']) {
    const f = locked('send'), back = () => { f.view.resetRoom(); f.view.update(revised(noAuthor)); f.view.select('agent-1'); };
    f.view.resetRoom(); f.view.update(model(2, 'other-room'));
    if (order === 'back before the outcome') { back(); await f.land('failed'); } else { await f.land('failed'); back(); }
    assert.deepEqual(f.composer(), [false, '', 'in flight'], order);
    assert.deepEqual(await f.next('after the room came back'), unaddressed('after the room came back'), order);
    f.view.destroy();
  }

  // The stream and the composer judge one grouped message by one rule: whatever takes the Reply off the
  // stream takes it out of the composer, even when it reaches a single copy or only the reference.
  const one = (holder, change) => { const next = structuredClone(base); next.agents[holder].thread = next.agents[holder].thread.map(m => m.id === 15 ? change(m) : m); return next; };
  const offered = root => root.nodes.filter(n => n.dataset.action === 'feed-reply' && n.dataset.event === 'id:15' && n.dataset.id === '15' && n.dataset.thread === 'work' && n.dataset.key === zeno).length;
  const changes = {
    'a later copy loses its author and its reference': [one(2, m => ({ ...noAuthor(m), replyId: null })), true],
    'a later copy loses only its reference': [one(2, m => ({ ...m, replyId: null })), true],
    'the first copy loses its author and its reference': [one(0, m => ({ ...noAuthor(m), replyId: null })), true],
    'a copy carries another reference': [one(2, m => ({ ...m, replyId: '15:ELSE' })), true],
    'a copy is in another #thread': [one(2, m => ({ ...m, thread: 'elsewhere' })), true],
    'every copy moves to another #thread': [revised(m => ({ ...m, thread: 'elsewhere' })), false],
    'another message takes over its reference': [revised(m => ({ ...m, id: 99, body: 'another message', replyId: '15' })), false],
  };
  for (const [what, [next, conflict]] of Object.entries(changes)) {
    const c = await replying();
    c.root.emit('click', c.root.byFocus('tab:activity'));
    assert.equal(offered(c.root), 1, 'before: the stream offers exactly the reply the composer holds');
    c.view.update(next);
    assert.equal(offered(c.root), 0, `${what}: the stream no longer offers that reply`);
    if (conflict) {
      assert.equal(activityFeed(normalizeModel(next)).find(e => e.key === 'id:15').conflict, true, what);
      assert.equal(c.root.nodes.filter(n => n.dataset.action === 'feed-reply' && n.dataset.event === 'id:15').length, 0, `${what}: copies that disagree offer no reply at all`);
      assert.match(c.root.byFocus('feed-open:id:15').attrs.title, /^The copies of this message in the room disagree about it, so Reply is not offered here\./);
      assert.doesNotMatch(feedOf(c.root), /written by another session/);
    }
    c.root.emit('click', c.root.byFocus('tab:agents'));
    assert.deepEqual([...c.composer(), withdrawn.test(c.root.innerHTML)], [false, '', 'half-written', true], `${what}: and the composer no longer holds it`);
    assert.deepEqual(await c.send(), [['agent-1', 'session-1-1', 'half-written', { thread: null, intent: null, replyTo: null }]], what);
    c.view.destroy();
  }
  // The message that took over the reference has its own Reply, and choosing it addresses that message.
  const taken = await replying();
  taken.view.update(changes['another message takes over its reference'][0]);
  taken.root.emit('click', taken.root.byFocus('tab:activity'));
  assert.equal(taken.root.byFocus('feed-reply:15').dataset.event, 'id:99');
  taken.root.emit('click', taken.root.byFocus('feed-reply:15'));
  assert.deepEqual(taken.composer(), [true, 'work', 'half-written']);
  taken.view.update(changes['another message takes over its reference'][0]);
  assert.deepEqual(taken.composer(), [true, 'work', 'half-written'], 'and it stands while that message does');
  taken.view.destroy();
  // The message moves to another #thread after the user typed their own: the reply still stands, in the user's #thread.
  const moved = await replying();
  const own2 = moved.root.byFocus('thread'); own2.value = 'mine'; moved.root.emit('input', own2);
  moved.view.update(changes['every copy moves to another #thread'][0]);
  assert.deepEqual(moved.composer(), [true, 'mine', 'half-written']);
  moved.view.destroy();
  // A Reply button is taken at the stream's word, not its own: one the stream does not offer does nothing,
  // and one it does offer carries the message's #thread whatever the button claims.
  for (const forge of [n => { n.dataset.id = '16'; }, n => { n.dataset.event = 'id:16'; }, n => { n.dataset.key = agentKey(normalizeModel(base).agents[0]); }]) {
    const root = new MockRoot(), view = mountSwarm(root, structuredClone(base), { onSend: async () => ({ kind: 'routed', eventId: 'evt' }) });
    root.emit('click', root.byFocus('tab:activity'));
    const button = root.byFocus('feed-reply:15'); forge(button); root.emit('click', button);
    assert.deepEqual([shownView(root), /Replying to/.test(root.innerHTML)], ['activity', false]);
    view.destroy();
  }
  const claimed = await replying(root => { const button = root.byFocus('feed-reply:15'); button.dataset.thread = 'forged'; root.emit('click', button); });
  assert.deepEqual(claimed.composer(), [true, 'work', 'half-written']);
  claimed.view.destroy();

  // Another room's snapshot says nothing about this one: the reply is judged again when its room is back.
  const elsewhere = await replying();
  elsewhere.view.resetRoom(); elsewhere.view.update(model(2, 'other-room'));
  elsewhere.view.update(structuredClone(base)); elsewhere.view.select('agent-1');
  assert.deepEqual(elsewhere.composer(), [true, 'work', 'half-written'], 'kept across a room the agent is not in');
  elsewhere.view.resetRoom(); elsewhere.view.update(model(2, 'other-room'));
  elsewhere.view.update(revised(noAuthor)); elsewhere.view.select('agent-1');
  assert.deepEqual(elsewhere.composer(), [false, '', 'half-written'], 'and withdrawn if the room came back without the author');
  elsewhere.view.destroy();
});

test('sidepanel: a reply chosen in an agent\'s own conversation stays only while that conversation still offers it; who wrote the message does not matter there', async () => {
  const base = model(2), calls = [];
  const zeno = { id: 'agent-1', incarnation: 1, sessionId: 'session-1-1' };
  const msg = (id, extra = {}) => ({ id, from: 'Agent 1', kind: 'inform', body: 'message ' + id, evidence: 'unverified', thread: 'work', author: zeno, ...extra });
  base.agents[0].thread = [msg(15), msg(16)]; base.agents[1].thread = [msg(15)];
  // The same room later: `change` rewrites message 15 in agent 0's conversation only, or removes it there.
  const revised = change => { const next = structuredClone(base); next.agents[0].thread = next.agents[0].thread.flatMap(m => m.id !== 15 ? [m] : change ? [change(m)] : []); return next; };
  const noAuthor = m => { const { author, ...rest } = m; return rest; };
  const replying = (handlers = { onSend: async (...args) => { calls.push(args); return { kind: 'routed', eventId: 'evt' }; } }, choose = root => root.emit('click', root.byFocus('reply:15'))) => {
    const root = new MockRoot(), view = mountSwarm(root, structuredClone(base), handlers);
    choose(root); enter(root, 'half-written');
    const composer = () => [/Replying to #15/.test(root.innerHTML), root.byFocus('thread').value, root.byFocus('message').value];
    const send = async text => { if (text !== undefined) enter(root, text); calls.length = 0; await root.emit('submit', root.querySelector('.sb-form')); return calls.map(([target, body, meta]) => [target.id, body, { ...meta }]); };
    return { root, view, composer, send };
  };
  const gone = /class="sb-notice" role="status">Reply to #15 was withdrawn: that message can no longer be referenced from this conversation\. Your text is kept and is not addressed to a message now\.</;

  const stands = replying();
  for (const next of [structuredClone(base), revised(noAuthor), revised(m => ({ ...m, body: 'edited', author: { ...zeno, sessionId: 'session-other' } }))]) {
    stands.view.update(next);
    assert.deepEqual([...stands.composer(), /sb-notice/.test(stands.root.innerHTML)], [true, 'work', 'half-written', false], 'the recipient is agent 0, named above the composer: the author on record is not what this reply stands on');
  }
  assert.deepEqual(await stands.send(), [['agent-0', 'half-written', { thread: 'work', intent: null, replyTo: '15' }]]);
  stands.view.destroy();

  const changes = {
    'loses its reference': revised(m => ({ ...m, replyId: null })),
    'leaves this conversation': revised(null),
    'moves to another #thread': revised(m => ({ ...m, thread: 'elsewhere' })),
    'gives way to another message with its reference': revised(m => ({ ...m, id: 99, body: 'another message', replyId: '15' })),
  };
  for (const [what, next] of Object.entries(changes)) {
    const c = replying();
    c.view.update(next);
    assert.deepEqual([...c.composer(), gone.test(c.root.innerHTML)], [false, '', 'half-written', true], `message 15 ${what}: the reply and its #thread go, the text stays`);
    assert.equal(c.root.nodes.filter(n => n.dataset.action === 'reply' && n.dataset.event === 'id:15' && n.dataset.id === '15' && n.dataset.thread === 'work').length, 0, `${what}: the conversation no longer offers that reply either`);
    assert.deepEqual(await c.send(), [['agent-0', 'half-written', { thread: null, intent: null, replyTo: null }]], what);
    c.view.destroy();
  }
  const unverified = replying();
  unverified.view.update(changes['loses its reference']);
  assert.match(unverified.root.innerHTML, /Reply unavailable: unverified provenance\./);
  unverified.view.destroy();
  // A #thread the user typed is theirs: the message moving to another #thread does not unseat the reply.
  const mine = replying();
  const field = mine.root.byFocus('thread'); field.value = 'mine'; mine.root.emit('input', field);
  mine.view.update(changes['moves to another #thread']);
  assert.deepEqual(mine.composer(), [true, 'mine', 'half-written']);
  mine.view.update(changes['loses its reference']);
  assert.deepEqual(mine.composer(), [false, 'mine', 'half-written']);
  mine.view.destroy();

  // Locked by a send, judged at unlock; no further snapshot is needed.
  let fail, first = true;
  const flight = replying({ onSend: (target, body, meta) => { calls.push([target, body, meta]); if (!first) return Promise.resolve({ kind: 'routed', eventId: 'evt' }); first = false; return new Promise((resolve, reject) => { fail = () => reject(new Error('offline')); }); } });
  const sending = flight.root.emit('submit', flight.root.querySelector('.sb-form'));
  flight.view.update(changes['leaves this conversation']);
  assert.deepEqual([...flight.composer(), /sb-notice/.test(flight.root.innerHTML)], [true, 'work', 'half-written', false]);
  fail(); await sending; await flushMicrotasks();
  assert.deepEqual([...flight.composer(), gone.test(flight.root.innerHTML)], [false, '', 'half-written', true]);
  assert.deepEqual(await flight.send('edited and sent at once'), [['agent-0', 'edited and sent at once', { thread: null, intent: null, replyTo: null }]]);
  flight.view.destroy();

  // A Reply button is taken at the conversation's word, not its own.
  for (const forge of [n => { n.dataset.id = '16'; }, n => { n.dataset.event = 'id:16'; }]) {
    const forged = replying(undefined, root => { const button = root.byFocus('reply:15'); forge(button); root.emit('click', button); });
    assert.deepEqual(forged.composer(), [false, '', 'half-written']);
    forged.view.destroy();
  }
  const claimed = replying(undefined, root => { const button = root.byFocus('reply:15'); button.dataset.thread = 'forged'; root.emit('click', button); });
  assert.deepEqual(claimed.composer(), [true, 'work', 'half-written']);
  claimed.view.destroy();
});

test('sidepanel + cockpit: a held reply belongs to one record of the room; after a journal reset the same id is another message, and the draft stays', async () => {
  const zeno = { id: 'agent-1', incarnation: 1, sessionId: 'session-1-1' };
  const room = (generation, body = 'the question') => {
    const value = model(2); value.agents[1].name = 'Zeno';
    if (generation !== undefined) value.generation = generation;
    const m = { id: 11, from: 'Zeno', kind: 'request', body, evidence: 'unverified', thread: 'work', author: zeno };
    value.agents[0].thread = [m]; value.agents[1].thread = [{ ...m }];
    return value;
  };
  assert.deepEqual([0, 7, -1, 1.5, '1', null, undefined, NaN].map(generation => normalizeModel({ agents: [], generation }).generation), [0, 7, -1, null, null, null, null, null], 'a whole number, or not told');
  const origins = {
    stream: root => { root.emit('click', root.byFocus('tab:activity')); root.emit('click', root.byFocus('feed-reply:11')); },   // to Zeno, on the author on record
    conversation: root => root.emit('click', root.byFocus('reply:11')),                                                         // to agent 0, in its own conversation
  };
  const reset = /class="sb-notice" role="status">Reply to #11 was withdrawn: the room&#39;s record was reset, so #11 is not that message any more\. Your text is kept and is not addressed to a message now\.</;
  const unconfirmed = /class="sb-notice" role="status">Reply to #11 was withdrawn: the room&#39;s record could not be confirmed as the one #11 was chosen in, so #11 may not be that message any more\. Your text is kept and is not addressed to a message now\.</;
  for (const [origin, choose] of Object.entries(origins)) {
    const to = origin === 'stream' ? 'agent-1' : 'agent-0';
    const held = (first = room(0), handlers) => {
      const calls = [], root = new MockRoot();
      const view = mountSwarm(root, first, handlers || { onSend: async (...args) => { calls.push(args); return { kind: 'routed', eventId: 'evt' }; } });
      choose(root); enter(root, 'draft for the first question');
      const composer = () => [/Replying to #11/.test(root.innerHTML), root.byFocus('thread').value, root.byFocus('message').value];
      const send = async text => { if (text !== undefined) enter(root, text); calls.length = 0; await root.emit('submit', root.querySelector('.sb-form')); return calls.map(([target, body, meta]) => [target.id, body, { ...meta }]); };
      return { root, view, composer, send, calls };
    };
    const still = [true, 'work', 'draft for the first question'], gone = [false, '', 'draft for the first question'];

    // Same record: an edited body is the same message. Next record: the same id, #thread and author are another message.
    const edited = held();
    edited.view.update(room(0, 'the question, reworded'));
    assert.deepEqual([...edited.composer(), /sb-notice/.test(edited.root.innerHTML)], [...still, false], `${origin}: an edit within one record keeps the reply`);
    assert.deepEqual(await edited.send(), [[to, 'draft for the first question', { thread: 'work', intent: null, replyTo: '11' }]]);
    edited.view.destroy();
    const after = held();
    after.view.update(room(1, 'a different question'));
    assert.deepEqual([...after.composer(), reset.test(after.root.innerHTML)], [...gone, true], `${origin}: #11 of the next record is not the message that was replied to`);
    assert.deepEqual(await after.send(), [[to, 'draft for the first question', { thread: null, intent: null, replyTo: null }]], `${origin}: the draft goes out unaddressed`);
    // The new #11 can be replied to in its own right, and that reply stands in its own record.
    choose(after.root); enter(after.root, 'answer to the new question');
    after.view.update(room(1, 'a different question'));
    assert.deepEqual(await after.send(), [[to, 'answer to the new question', { thread: 'work', intent: null, replyTo: '11' }]]);
    after.view.destroy();

    // A #thread the user typed is kept; the reply is not.
    const typed = held();
    const field = typed.root.byFocus('thread'); field.value = 'mine'; typed.root.emit('input', field);
    typed.view.update(room(1));
    assert.deepEqual(typed.composer(), [false, 'mine', 'draft for the first question'], origin);
    typed.view.destroy();

    // A host that does not say which record it reads is taken at its word while it stays silent; once it
    // does say, a reply chosen before that cannot be placed in any record.
    const silent = held(room());
    silent.view.update(room(undefined, 'reworded'));
    assert.deepEqual(silent.composer(), still, origin);
    silent.view.update(room(0));
    assert.deepEqual(silent.composer(), gone, origin);
    // Only a count that rose says a reset happened. A host that starts or stops stating one, or whose
    // count went down (a restarted host counting again), leaves the record unconfirmed: the reply is
    // withdrawn all the same, and the note does not claim a reset.
    assert.deepEqual([unconfirmed.test(silent.root.innerHTML), /record was reset/.test(silent.root.innerHTML)], [true, false], `${origin}: a host that starts stating its record`);
    silent.view.destroy();
    for (const [before, now, isReset] of [[0, undefined, false], [-1, undefined, false], [undefined, 1, false], [2, 1, false], [0, -1, false], [1, 2, true], [-1, 0, true]]) {
      const moved = held(room(before));
      moved.view.update(room(now));
      assert.deepEqual([...moved.composer(), reset.test(moved.root.innerHTML), unconfirmed.test(moved.root.innerHTML)], [...gone, isReset, !isReset], `${origin}: generation ${before} to ${now}`);
      assert.deepEqual(await moved.send(), [[to, 'draft for the first question', { thread: null, intent: null, replyTo: null }]], `${origin}: generation ${before} to ${now}`);
      moved.view.destroy();
    }

    // The reset arrives while a send is in flight: judged when the composer unlocks, with no further snapshot.
    let fail, first = true;
    const flight = held(room(0), { onSend: (target, body, meta) => { flight.calls.push([target, body, meta]); if (!first) return Promise.resolve({ kind: 'routed', eventId: 'evt' }); first = false; return new Promise((resolve, reject) => { fail = () => reject(new Error('offline')); }); } });
    const sending = flight.root.emit('submit', flight.root.querySelector('.sb-form'));
    flight.view.update(room(1, 'a different question'));
    assert.deepEqual(flight.composer(), still, `${origin}: untouched while locked`);
    fail(); await sending; await flushMicrotasks();
    assert.deepEqual([...flight.composer(), reset.test(flight.root.innerHTML)], [...gone, true], `${origin}: withdrawn at unlock`);
    assert.deepEqual(await flight.send('edited and sent at once'), [[to, 'edited and sent at once', { thread: null, intent: null, replyTo: null }]]);
    flight.view.destroy();

    // The reset happens while another room is on screen: the reply is judged when its own room is back.
    for (const [generation, expected] of [[0, still], [1, gone]]) {
      const away = held();
      const other = model(2, 'other-room'); other.agents.forEach(a => { a.id = 'other-' + a.id; }); other.generation = generation;
      away.view.resetRoom(); away.view.update(other);
      away.view.resetRoom(); away.view.update(room(generation)); away.view.select(to);
      assert.deepEqual(away.composer(), expected, `${origin}: back in generation ${generation}`);
      away.view.destroy();
    }
  }

  // Through the cockpit: the journal generation of each snapshot reaches the inspector with the model.
  const msg = { id: 11, from: 'B', kind: 'request', body: 'the question', evidence: 'unverified', thread: 'work', author: { id: 'b', incarnation: 1, sessionId: 's-b' } };
  const agent = (id, thread = []) => ({ id, name: id.toUpperCase(), incarnation: 1, sessionId: 's-' + id, thread });
  const shapes = {
    'several swarms': (gen, body) => { const snapshot = swarmSnapshot(); snapshot.gen = gen; snapshot.swarms[0].model = { agents: [agent('a', [{ ...msg, body }]), agent('b', [{ ...msg, body }])] }; return snapshot; },
    'one swarm': (gen, body) => ({ gen, model: { agents: [agent('a', [{ ...msg, body }]), agent('b', [{ ...msg, body }])] }, stage: { agents: [{ id: 'a' }, { id: 'b' }], board: [], timeline: [] } }),
  };
  for (const [shape, snapshot] of Object.entries(shapes)) for (const [origin, choose] of Object.entries(origins)) {
    const root = new HidingRoot(), calls = []; let view;
    const c = await loadCockpit({ snapshot: snapshot(0, 'the question'), mount: m => (view = mountSwarm(root, m, { onSend: async (target, body, meta) => { calls.push([target.id, body, { ...meta }]); return { kind: 'routed', eventId: 'evt' }; } })) });
    choose(root); enter(root, 'draft for the first question');
    c.send('snapshot', snapshot(0, 'the question, reworded'));
    assert.match(root.innerHTML, /Replying to #11/, `${shape}, ${origin}: same journal generation, same message`);
    c.send('snapshot', snapshot(1, 'a different question'));
    assert.deepEqual([/Replying to #11/.test(root.innerHTML), reset.test(root.innerHTML), root.byFocus('thread').value, root.byFocus('message').value], [false, true, '', 'draft for the first question'], `${shape}, ${origin}: the next journal generation`);
    await root.emit('submit', root.querySelector('.sb-form'));
    assert.deepEqual(calls, [[origin === 'stream' ? 'b' : 'a', 'draft for the first question', { thread: null, intent: null, replyTo: null }]], `${shape}, ${origin}`);
    view.destroy();
  }
  // A snapshot that states no generation adds no field to the model (older bridges; the stage-only fixtures above).
  const plain = await loadCockpit({ snapshot: swarmSnapshot() });
  assert.equal(Object.hasOwn(plain.viewCalls[0][1], 'generation'), false);
  const stated = swarmSnapshot(); stated.gen = 3;
  const told = await loadCockpit({ snapshot: stated });
  assert.equal(told.viewCalls[0][1].generation, 3);
  told.send('snapshot', { ...stated, gen: 4 });
  assert.equal(told.viewCalls.at(-1)[1].generation, 4);
});

test('sidepanel: Open in the stream starts a fresh composer; text the user has not sent stays with what it was addressed to, and the composer says so', async () => {
  const base = model(2), calls = [];
  base.agents[1].name = 'Zeno';
  const zenoNow = { id: 'agent-1', incarnation: 1, sessionId: 'session-1-1' };
  const msg = (id, extra = {}) => ({ id, from: 'Zeno', kind: 'inform', body: 'message ' + id, evidence: 'unverified', ...extra });
  base.agents[0].thread = [msg(20, { thread: 'kernel', author: zenoNow }), msg(21, { thread: 'panel' })];   // 21 records no author: the stream offers Open Zeno
  base.agents[1].thread = [msg(30, { from: 'Peer', thread: 'kernel' })];
  const zeno = agentKey(normalizeModel(base).agents[1]);
  const mount = () => {
    const root = new MockRoot(), view = mountSwarm(root, structuredClone(base), { onSend: async (...args) => { calls.push(args); return { kind: 'routed', eventId: 'evt' }; } });
    const tap = token => { assert.ok(root.byFocus(token), token); root.emit('click', root.byFocus(token)); };
    const open = () => { tap('tab:activity'); tap('feed-open:id:21'); };
    const composer = () => [/Replying to #(\d+)/.exec(root.innerHTML)?.[1] ?? null, root.byFocus('thread').value, root.byFocus('intent').value, root.byFocus('message').value];
    const send = async text => { if (text !== undefined) enter(root, text); calls.length = 0; await root.emit('submit', root.querySelector('.sb-form')); return calls.map(([target, , meta]) => [target.id, { ...meta }]); };
    const set = (token, value) => { const el = root.byFocus(token); el.value = value; root.emit('input', el); };
    return { root, view, tap, open, composer, send, set };
  };
  const note = root => /class="sb-notice" role="status">([^<]*)</.exec(root.innerHTML)?.[1] ?? null;

  // A reply chosen earlier and never written: Open does not carry it into the next message.
  const stale = mount();
  stale.tap('bird:' + zeno); stale.tap('reply:30'); stale.set('intent', 'ack');
  assert.deepEqual(stale.composer(), ['30', 'kernel', 'ack', '']);
  stale.open();
  assert.deepEqual([pressedKey(stale.root), shownView(stale.root), ...stale.composer(), note(stale.root)], [zeno, 'agents', null, '', '', '', null]);
  assert.deepEqual(await stale.send('new subject'), [['agent-1', { thread: null, intent: null, replyTo: null }]]);
  stale.view.destroy();

  // The earlier reply was sent. Its #thread stays in the field for a follow-up, as before; Open starts without it.
  const sent = mount();
  sent.tap('tab:activity'); sent.tap('feed-reply:20');
  assert.deepEqual(await sent.send('the reply'), [['agent-1', { thread: 'kernel', intent: null, replyTo: '20' }]]);
  assert.deepEqual(sent.composer(), [null, 'kernel', '', ''], 'a sent reply leaves its #thread for a follow-up');
  sent.open();
  assert.deepEqual(sent.composer(), [null, '', '', '']);
  assert.deepEqual(await sent.send('another subject'), [['agent-1', { thread: null, intent: null, replyTo: null }]]);
  sent.view.destroy();

  // A #thread typed with no text is not a draft either, and neither is white space.
  const blank = mount();
  blank.tap('bird:' + zeno); blank.set('thread', 'mine'); enter(blank.root, '  \n ');
  blank.open();
  assert.deepEqual(blank.composer(), [null, '', '', '']);
  blank.view.destroy();

  // Text the user has not sent: everything stays, and the composer says what the text is addressed to.
  const draft = mount();
  draft.tap('tab:activity'); draft.tap('feed-reply:20'); enter(draft.root, 'in progress');
  draft.open();
  assert.deepEqual([...draft.composer(), note(draft.root)], ['20', 'kernel', '', 'in progress', 'Unsent draft kept: it still replies to #20 in #kernel.']);
  draft.view.update(structuredClone(base));
  assert.equal(note(draft.root), 'Unsent draft kept: it still replies to #20 in #kernel.', 'a repaint alone keeps the note');
  enter(draft.root, 'in progress, resumed'); draft.view.update(structuredClone(base));
  assert.equal(note(draft.root), null, 'back in the draft, the note is done');
  assert.deepEqual(await draft.send(), [['agent-1', { thread: 'kernel', intent: null, replyTo: '20' }]], 'the resumed draft goes where it was addressed');
  draft.view.destroy();

  const wording = {
    'Unsent draft kept: it still replies to #30.': m => { m.tap('bird:' + zeno); m.tap('reply:30'); m.set('thread', ''); },
    'Unsent draft kept: it is still set to #mine.': m => { m.tap('bird:' + zeno); m.set('thread', 'mine'); },
    null: m => { m.tap('bird:' + zeno); m.set('intent', 'request'); },
  };
  for (const [expected, prepare] of Object.entries(wording)) {
    const m = mount(); prepare(m); enter(m.root, 'text');
    m.open();
    assert.equal(String(note(m.root)), expected);
    assert.equal(m.root.byFocus('message').value, 'text');
    m.view.destroy();
  }
  // The note follows the addressing: cancelling the reply or editing the #thread removes it.
  for (const change of [m => m.tap('clear-reply'), m => { m.set('thread', 'elsewhere'); m.view.update(structuredClone(base)); }]) {
    const m = mount();
    m.tap('tab:activity'); m.tap('feed-reply:20'); enter(m.root, 'text'); m.open();
    assert.match(note(m.root), /^Unsent draft kept/);
    change(m);
    assert.equal(note(m.root), null);
    m.view.destroy();
  }
});

test('sidepanel: clearing a card gives back what it replaced, "nobody selected" included, but never takes away an agent the user has since worked with', async () => {
  const value = richModel(3);
  value.agents[1].thread.push({ id: 700, thread: 'v2-ui', from: 'Agent 1', kind: 'inform', body: 'from agent 1 itself', evidence: 'unverified', author: { id: 'agent-1', incarnation: 1, sessionId: 'session-1' } });
  const k = i => agentKey(normalizeModel(value).agents[i]);
  const threaded = { agentId: 'agent-1', cardId: 'c1', thread: 'v2-ui', card: { id: 'c1', title: 'Card', lane: 'doing' } };
  const plain = { agentId: 'agent-1', cardId: 'c2', card: { id: 'c2', lane: 'doing' } };
  // Agent 0 is selected with a draft, the user is on Room, and a card of agent 1 is opened.
  const opened = card => {
    const root = new MockRoot(), view = mountSwarm(root, structuredClone(value), { onSend: async () => ({ kind: 'routed', eventId: 'evt' }), onOpenSession: async () => {} });
    enter(root, 'draft for agent 0'); root.emit('click', root.byFocus('tab:room')); view.focusCard(card);
    return { root, view, clear: () => { root.emit('click', root.byFocus('clear-card')); return [shownView(root), pressedKey(root), root.byFocus('message')?.value]; } };
  };
  const untouched = opened(threaded);
  assert.deepEqual([shownView(untouched.root), pressedKey(untouched.root)], ['activity', k(1)]);
  assert.deepEqual(untouched.clear(), ['room', k(0), 'draft for agent 0'], 'an untouched card gives back the view and the agent');
  untouched.view.destroy();

  const replied = opened(threaded);
  replied.root.emit('click', replied.root.byFocus('feed-reply:700')); enter(replied.root, 'draft for agent 1');
  assert.deepEqual(replied.clear(), ['agents', k(1), 'draft for agent 1'], 'Reply chose agent 1: clearing the card changes neither the recipient nor the text on screen');
  replied.root.emit('click', replied.root.byFocus('bird:' + k(0)));
  assert.equal(replied.root.byFocus('message').value, 'draft for agent 0', 'the other draft is still with its own agent');
  replied.view.destroy();

  const steps = {
    'typing in its composer': ({ root }) => enter(root, 'typed'),
    'setting a #thread': ({ root }) => { const t = root.byFocus('thread'); t.value = 'mine'; root.emit('input', t); },
    'Reply in its conversation': ({ root }) => root.emit('click', root.byFocus('reply:101')),
    'choosing its bird': ({ root }) => root.emit('click', root.byFocus('bird:' + k(1))),
    'selecting it from the stage': ({ view }) => view.select('agent-1'),
    'opening its native session': ({ root }) => root.emit('click', root.byFocus('open')),
  };
  for (const [what, act] of Object.entries(steps)) {
    const used = opened(plain);
    assert.deepEqual([shownView(used.root), pressedKey(used.root)], ['agents', k(1)], what);
    act(used);
    assert.deepEqual(used.clear().slice(0, 2), ['agents', k(1)], `${what} makes agent 1 and its workspace the user's`);
    used.view.destroy();
  }
  const sent = opened(plain);
  enter(sent.root, 'sent'); await sent.root.emit('submit', sent.root.querySelector('.sb-form'));
  assert.deepEqual(sent.clear().slice(0, 2), ['agents', k(1)], 'so does sending');
  sent.view.destroy();
  const looked = opened(plain);
  assert.deepEqual(looked.clear(), ['room', k(0), 'draft for agent 0'], 'only looking at the card\'s agent takes nothing over');
  looked.view.destroy();

  // Nobody was selected before the card: nobody is selected after it.
  const empty = new MockRoot(), none = mountSwarm(empty, structuredClone(value));
  none.update({ ...structuredClone(value), agents: structuredClone(value).agents.slice(1) });
  assert.deepEqual([pressedKey(empty), rosterOpen(empty)], [undefined, 'true']);
  none.focusCard(threaded);
  assert.equal(pressedKey(empty), k(1));
  empty.emit('click', empty.byFocus('clear-card'));
  assert.deepEqual([pressedKey(empty), rosterOpen(empty)], [undefined, 'true'], 'the unselected roster comes back');
  none.destroy();
  // The card's own agent restarts while its untouched card is open: nobody is selected under the card,
  // and clearing it gives back the agent that was there before, with its draft.
  const restarted = opened(threaded), reborn = structuredClone(value);
  reborn.agents[1].sessionId = 'session-1-again'; reborn.agents[1].incarnation = 2;
  restarted.view.update(reborn);
  assert.deepEqual([shownView(restarted.root), pressedKey(restarted.root)], ['activity', undefined]);
  assert.deepEqual(restarted.clear(), ['room', k(0), 'draft for agent 0']);
  restarted.view.destroy();
  // The agent the card replaced has left meanwhile: the selection is empty, not dangling.
  const gone = opened(threaded);
  gone.view.update({ ...structuredClone(value), agents: structuredClone(value).agents.slice(1) });
  assert.deepEqual(gone.clear().slice(0, 2), ['room', undefined]);
  gone.view.destroy();
});

test('sidepanel: a focused card opens Activity on its #thread, or its agent when it has none, under the pinned stage strip; clearing returns the view', () => {
  const root = new MockRoot(), view = mountSwarm(root, richModel(3));
  const withThread = { agentId: 'agent-1', cardId: 'c1', thread: 'v2-ui', card: { id: 'c1', title: 'Card', lane: 'review' } };
  const noThread = { agentId: 'agent-2', cardId: 'c2', card: { id: 'c2', lane: 'doing' } };
  const k = i => agentKey(normalizeModel(richModel(3)).agents[i]);
  root.emit('click', root.byFocus('tab:room'));
  view.focusCard(withThread);
  assert.equal(shownView(root), 'activity');
  assert.ok(root.innerHTML.indexOf('class="sb-card-focus"') < root.innerHTML.indexOf('class="sb-tabs"'), 'the stage strip is pinned above the views');
  assert.equal(feedCount(root), 3, 'the card\'s #thread across every agent');
  assert.doesNotMatch(feedOf(root), /verify message/);

  root.emit('click', root.byFocus('tab:agents'));
  view.focusCard({ cardId: 'c1', card: { id: 'c1', title: 'Card', lane: 'done' }, refresh: true });
  assert.equal(shownView(root), 'agents', 'a live refresh never moves the view');
  root.emit('click', root.byFocus('clear-card'));
  assert.equal(shownView(root), 'agents', 'a view the user chose is kept when the card is cleared');

  root.emit('click', root.byFocus('tab:room'));
  view.focusCard(withThread);
  root.emit('click', root.byFocus('clear-card'));
  assert.equal(shownView(root), 'room', 'clearing the card returns to where the user was');

  view.focusCard(noThread);
  assert.deepEqual([shownView(root), pressedKey(root)], ['agents', k(2)], 'a card without a thread opens on its agent');
  root.emit('click', root.byFocus('clear-card'));
  assert.equal(shownView(root), 'room');
  view.focusCard({ cardId: 'c3', card: { id: 'c3', lane: 'todo' } });
  assert.equal(shownView(root), 'room', 'an unowned, threadless card leaves the view alone');

  view.focusCard(withThread); view.focusCard(noThread);
  assert.equal(shownView(root), 'agents');
  root.emit('click', root.byFocus('clear-card'));
  assert.equal(shownView(root), 'room', 'one card after another still returns to the user\'s view');
  view.destroy();
});

test('sidepanel: Next opens the room; the goal reads as text with two safe inline marks; tabs flag what needs attention', () => {
  assert.equal(richText('a **bold** and `code <b>` plus src/**/x.ts and 2 ** 3 ** 4'),
    'a <strong>bold</strong> and <code>code &lt;b&gt;</code> plus src/**/x.ts and 2 ** 3 ** 4');
  assert.equal(richText('**<script>alert(1)</script>**'), '<strong>&lt;script&gt;alert(1)&lt;/script&gt;</strong>');
  assert.equal(richText('**a\nb** `c\nd`'), '**a\nb** `c\nd`', 'a mark never crosses a line');
  assert.equal(richText('\u00000\u0000 `x`'), '0 <code>x</code>', 'the placeholder cannot be forged');
  assert.equal(richText(null), '');

  const value = richModel(2); value.room.goal = '**Ship** `v2`\n' + 'long '.repeat(90);
  const root = new MockRoot(), view = mountSwarm(root, value);
  assert.match(root.innerHTML, /class="sb-room-goal sb-clamp"><strong>Ship<\/strong> <code>v2<\/code>/);
  root.emit('click', root.byFocus('more:goal'));
  assert.match(root.innerHTML, /class="sb-room-goal"><strong>Ship<\/strong>/);
  assert.equal(root.byFocus('more:goal').attrs['aria-expanded'], 'true');

  assert.match(root.innerHTML, /data-focus="tab:agents">Agents <span class="sb-count">2<\/span><\/button>/);
  assert.match(root.innerHTML, /data-focus="tab:activity">Activity <span class="sb-count sb-count-warn" title="1 unacknowledged">1<\/span><\/button>/);
  assert.match(root.innerHTML, /data-focus="tab:room">Room <span class="sb-tab-dot" title="1 open help request"><\/span><span class="sb-vh">1 open help request<\/span><\/button>/);
  const calm = render({ ...model(2), room: roomFixture({ openRequests: [], threads: [] }) });
  assert.match(calm, /data-focus="tab:activity">Activity<\/button>/);
  assert.match(calm, /data-focus="tab:room">Room<\/button>/, 'no dot without something waiting');
  assert.match(render({ ...model(2), ams: { phase: 'explore', groupthinkRisk: true } }), /class="sb-tab-dot" title="AMS risk"/);

  root.emit('click', root.byFocus('next'));
  assert.deepEqual([shownView(root), root.byFocus('room-toggle').attrs['aria-expanded'], root.byFocus('chip:v2-verify').attrs['aria-checked']], ['room', 'true', 'true']);
  view.destroy();
});

test('cockpit: "Add agent" reveals the spawn controls and Escape folds them; the stage opens the inspector at its top', async () => {
  const withListeners = extra => ({ listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn; }, ...extra });
  const toggle = withListeners({ attrs: { 'aria-expanded': 'false' }, setAttribute(name, value) { this.attrs[name] = value; }, focus() { this.focused = true; } });
  const bar = withListeners({ hidden: true });
  const body = { scrollTop: 640 };
  const drawer = { hidden: true, querySelector: selector => (selector === '.inspector-body' ? body : null) };
  const c = await loadCockpit({ snapshot: swarmSnapshot(), elements: { 'toggle-scale-bar': toggle, 'inspector-scale-bar': bar, 'inspector-drawer': drawer } });
  toggle.listeners.click();
  assert.deepEqual([bar.hidden, toggle.attrs['aria-expanded']], [false, 'true']);
  toggle.listeners.click();
  assert.deepEqual([bar.hidden, toggle.attrs['aria-expanded']], [true, 'false']);
  let stopped = 0;
  const key = name => ({ key: name, stopPropagation() { stopped++; } });
  bar.listeners.keydown(key('Escape'));
  assert.equal(stopped, 0, 'Escape on a folded bar is left to the page');
  toggle.listeners.click(); bar.listeners.keydown(key('a'));
  assert.equal(bar.hidden, false);
  bar.listeners.keydown(key('Escape'));
  assert.deepEqual([bar.hidden, toggle.attrs['aria-expanded'], toggle.focused, stopped], [true, 'false', true, 1]);

  c.select('a', { cardId: 'c1', thread: 'v2-x' });
  assert.deepEqual([drawer.hidden, body.scrollTop, c.viewCalls.at(-1)[0]], [false, 0, 'focusCard'], 'a card opens the inspector at its top');
  body.scrollTop = 300; c.select('a', { childKey: 'k' });
  assert.equal(body.scrollTop, 0, 'so does a fledgling');
  body.scrollTop = 200; c.select('a', { cardId: 'c1', thread: 'v2-x' });
  assert.equal(body.scrollTop, 0, 'and a card picked while the drawer is already open');
  drawer.hidden = true; body.scrollTop = 120; c.select('a', {});
  assert.deepEqual([drawer.hidden, body.scrollTop], [true, 120], 'a plain bird click selects without opening the drawer');
});

test('cockpit + inspector: a card from the stage gives back the agent and view it replaced; a swarm switch starts the next room clean', async () => {
  const msg = (id, thread, from) => ({ id, from, kind: 'inform', body: 'message ' + id, evidence: 'unverified', ...(thread ? { thread } : {}) });
  const agent = (id, thread = []) => ({ id, name: id.toUpperCase(), incarnation: 1, sessionId: 's-' + id, thread });
  const rooms = () => {
    const snapshot = swarmSnapshot();
    snapshot.swarms[0].model = { agents: [agent('a', [{ ...msg(1, 'v2-x', 'B'), author: { id: 'b', incarnation: 1, sessionId: 's-b' } }, msg(2, 'only-here', 'B')]), agent('b', [msg(3, 'v2-x', 'A')])],
      room: roomFixture({ openRequests: [], handoffs: [], threads: [{ name: 'v2-x', messageCount: 2 }, { name: 'only-here', messageCount: 1 }] }) };
    snapshot.swarms[0].stage.board = [{ id: 'c1', title: 'Router', lane: 'doing', thread: 'v2-x', ownerId: 'b' }];
    snapshot.swarms[1].model = { agents: [agent('m1', [msg(4, 'elsewhere', 'M2'), msg(5, null, 'M2')]), agent('m2')],
      room: roomFixture({ openRequests: [], handoffs: [], threads: [{ name: 'elsewhere', messageCount: 1 }] }) };
    snapshot.swarms[1].stage.board = [{ id: 'k1', title: 'Desk', lane: 'doing', thread: 'elsewhere', ownerId: 'm1' }];
    return snapshot;
  };
  const switchTo = (c, id) => c.tabs.listeners.click({ target: { closest: () => ({ dataset: { swarmId: id } }) } });

  // What the cockpit asks of the inspector, in order.
  const asked = [];
  const recorder = () => ({ update() {}, select(id) { asked.push('select ' + id); }, expandChildren(id) { asked.push('expandChildren ' + id); },
    focusCard(o) { if (!o.refresh) asked.push('focusCard ' + (o.cardId ? `${o.cardId} for ${o.agentId}` : 'none')); }, resetRoom() { asked.push('resetRoom'); } });
  const r = await loadCockpit({ snapshot: rooms(), mount: recorder });
  r.select('b', { cardId: 'c1', thread: 'v2-x' });
  assert.deepEqual(asked.splice(0), ['focusCard c1 for b'], 'a card selects its owner through focusCard alone, so the selection before it is not overwritten');
  r.select('b', { childKey: 'k' });
  assert.deepEqual(asked.splice(0), ['select b', 'expandChildren b']);
  r.select('a', {});
  assert.deepEqual(asked.splice(0), ['select a']);
  switchTo(r, 'orbit');
  assert.deepEqual(asked.splice(0), ['resetRoom'], 'a swarm switch resets the room state in one step: clearing the card first would hand the panel back to the old room\'s tab');
  const old = await loadCockpit({ snapshot: rooms(), mount: () => { const { resetRoom, ...rest } = recorder(); return rest; } });
  switchTo(old, 'orbit');
  assert.deepEqual(asked.splice(0), ['focusCard none'], 'an inspector without resetRoom still has its card cleared');

  // The same paths with the real inspector mounted.
  const root = new HidingRoot(); let inspector;
  const c = await loadCockpit({ snapshot: rooms(), mount: m => (inspector = mountSwarm(root, m, { onSend() {} })) });
  const selected = () => JSON.parse(pressedKey(root) || '[null]')[0];
  assert.deepEqual([shownView(root), selected()], ['agents', 'a']);
  root.emit('click', root.byFocus('tab:room'));
  c.select('b', { cardId: 'c1', thread: 'v2-x' });
  assert.deepEqual([shownView(root), selected(), feedCount(root), c.api.selected], ['activity', 'b', 2, 'b'], 'the card opens Activity on its #thread with its owner selected');
  root.emit('click', root.byFocus('clear-card'));
  assert.deepEqual([shownView(root), selected()], ['room', 'a'], 'clearing the card gives back the view and the agent that were on screen');
  // Reply from the card's stream, then clear the card: the recipient and the text on screen stay.
  enter(root, 'draft for a'); root.emit('click', root.byFocus('tab:room'));
  c.select('b', { cardId: 'c1', thread: 'v2-x' });
  root.emit('click', root.byFocus('feed-reply:1')); enter(root, 'draft for b');
  root.emit('click', root.byFocus('clear-card'));
  assert.deepEqual([shownView(root), selected(), root.byFocus('message').value], ['agents', 'b', 'draft for b'], 'an explicit reply is kept through the clear');
  // The stage selects the card's owner while its card is open, and the user types: also kept.
  c.select('a', {}); root.emit('click', root.byFocus('tab:room'));
  c.select('b', { cardId: 'c1', thread: 'v2-x' }); c.select('b', {}); enter(root, 'follow-up for b');
  root.emit('click', root.byFocus('clear-card'));
  assert.deepEqual([shownView(root), selected(), root.byFocus('message').value], ['agents', 'b', 'follow-up for b'], 'a plain bird click still selects in the inspector, and that choice survives the clear');

  // A swarm switch while a card is open: the tab on screen stays, the card and its #thread go.
  root.emit('click', root.byFocus('tab:room'));
  c.select('b', { cardId: 'c1', thread: 'v2-x' });
  assert.deepEqual([shownView(root), feedCount(root)], ['activity', 2]);
  switchTo(c, 'orbit');
  assert.deepEqual([c.api.active, shownView(root), feedCount(root), root.innerHTML.includes('class="sb-card-focus"'), selected()], ['orbit', 'activity', 2, false, null],
    'the next room opens on the tab that was on screen, not on the one the card had replaced');
  // Nobody is selected in the new room: a card opened and cleared there leaves nobody selected.
  c.select('m1', { cardId: 'k1', thread: 'elsewhere' });
  assert.deepEqual([selected(), feedCount(root)], ['m1', 1]);
  root.emit('click', root.byFocus('clear-card'));
  assert.deepEqual([shownView(root), selected(), rosterOpen(root)], ['activity', null, 'true']);
  switchTo(c, 'starling'); c.select('b', {});

  root.emit('click', root.byFocus('tab:activity')); root.emit('click', root.byFocus('chip:only-here'));
  assert.equal(feedCount(root), 1);
  switchTo(c, 'orbit');
  assert.deepEqual([c.api.active, shownView(root), feedCount(root), root.byFocus('chip-all').attrs['aria-checked']], ['orbit', 'activity', 2, 'true'],
    'the next room opens on the same view with every message, not on the last room\'s #thread');
  assert.doesNotMatch(root.innerHTML, /only-here/);
  switchTo(c, 'starling');
  assert.deepEqual([feedCount(root), root.byFocus('chip-all').attrs['aria-checked']], [3, 'true'], 'the filter is reset, not remembered per swarm');
  inspector.destroy();

  // resetRoom() by itself: what belonged to the old room goes; the view, drafts and reply fields stay.
  const solo = new MockRoot(), value = richModel(5), view = mountSwarm(solo, value, { onSend() {} });
  value.room.goal = 'long '.repeat(90);
  view.update(value);
  enter(solo, 'a draft');
  const thread = solo.byFocus('thread'); thread.value = 'kept'; solo.emit('input', thread);
  solo.emit('click', solo.byFocus('toggle-roster')); solo.emit('click', solo.byFocus('filter:blocked'));
  const search = solo.byFocus('search'); search.value = 'Agent'; solo.emit('input', search);
  solo.emit('click', solo.byFocus('more:goal'));
  solo.emit('click', solo.byFocus('tab:activity')); solo.emit('click', solo.byFocus('chip:v2-ui'));
  view.focusCard({ cardId: 'c9', thread: 'v2-verify', card: { id: 'c9', lane: 'doing' } });
  view.resetRoom();
  assert.deepEqual([shownView(solo), solo.innerHTML.includes('class="sb-card-focus"'), solo.byFocus('chip-all').attrs['aria-checked'], solo.byFocus('filter:all').attrs['aria-checked'],
    solo.byFocus('search').value, rosterOpen(solo), solo.byFocus('more:goal').attrs['aria-expanded'], solo.byFocus('message').value, solo.byFocus('thread').value],
    ['activity', false, 'true', 'true', '', 'false', 'false', 'a draft', 'kept']);
  view.destroy();
});

// ---------------- Bird legibility (#4265): three detail levels, no speckle dust, a tab icon drawn as an icon ----------------
test('starling legibility: three detail levels by size, each simpler than the next; icons in the harness hue without speckles; the tab icon is the icon art', async () => {
  const levels = ['mini', 'mid', 'full'];
  assert.deepEqual([16, 22, 24, 28, 29, 30, 34, 36, 38, 44, 55, 56, 60, 68, 76, 128].map(starlingDetail),
    ['mini', 'mini', 'mini', 'mini', 'mini', 'mid', 'mid', 'mid', 'mid', 'mid', 'mid', 'full', 'full', 'full', 'full', 'full']);
  const stageSrc = readFileSync(new URL('./flock-stage.mjs', import.meta.url), 'utf8');
  assert.ok(stageSrc.includes("detail: opts.dense && starlingDetail(size) === 'full' ? 'mid' : starlingDetail(size),"), 'a crowded stage steps the plumage down to the flat art and nothing else');

  // 'full' is the stage's shaded plumage. The groups above run without it, so it is put back as it was found.
  const was = setStarlingPlumage(null); setStarlingPlumage(was);
  const { STARLING_PLUMAGE } = await import('./flock-stage.mjs');
  setStarlingPlumage(STARLING_PLUMAGE);
  try {
    assert.equal(setStarlingPlumage(STARLING_PLUMAGE), STARLING_PLUMAGE, 'registering a plumage hands back the one it replaced');
    const subpaths = s => (s.type === 'circle' ? 1 : s.cmds.filter(c => c[0] === 'M').length);
    const strokes = shapes => shapes.reduce((n, s) => n + subpaths(s), 0);
    const luminance = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      .reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
    const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
    const SURFACE = { dark: '#121019', light: '#ffffff' };
    // The stage bird before this change (copper, night) was 125 shapes drawn as 278 separate strokes, the fledgling 62 as 143.
    // The budgets hold the new art to about a third of the shapes and a fifth of the strokes; the lead's crown adds eight.
    const BUDGET = { adult: [45, 58], chick: [36, 42] };
    // Lines an icon may draw, as [paths, strokes]: mini, both legs in one path and a wing bar; mid, two legs, two
    // four-toed feet and a wing bar.
    const LINES = { mini: [2, 3], mid: [5, 11] };

    for (const variant of VARIANTS) for (const theme of ['dark', 'light']) for (const chick of [false, true]) for (const lead of [false, true]) {
      const tag = `${variant}/${theme}/${chick ? 'chick' : 'adult'}${lead ? '/lead' : ''}`;
      const [mini, mid, full] = levels.map(detail => starlingShapes({ variant, theme, chick, lead, detail }));
      assert.ok(mini.length < mid.length && mid.length < full.length, `${tag}: shape count rises with the level (${mini.length}, ${mid.length}, ${full.length})`);
      assert.ok(strokes(mini) < strokes(mid) && strokes(mid) < strokes(full), `${tag}: stroke count rises with the level (${strokes(mini)}, ${strokes(mid)}, ${strokes(full)})`);
      const [maxShapes, maxStrokes] = BUDGET[chick ? 'chick' : 'adult'].map(n => n + (lead && !chick ? 8 : 0));
      assert.ok(full.length <= maxShapes && strokes(full) <= maxStrokes, `${tag}: the plumage is ${full.length} shapes in ${strokes(full)} strokes; the budget is ${maxShapes} in ${maxStrokes}`);

      const P = starlingPalette(variant, theme);
      for (const [detail, shapes] of [['mini', mini], ['mid', mid]]) {
        // Flat colours only and no burst of small marks. The only lines are the legs and one wing bar: no shafts along
        // the tail, no scutes, no outlines. Each is solid and at least 2.5 units wide (4 in the bold icon).
        assert.ok(shapes.every(s => !s.fill || typeof s.fill === 'string'), `${tag}/${detail}: flat fills`);
        assert.ok(shapes.every(s => subpaths(s) <= 4), `${tag}/${detail}: no burst of marks`);
        const lines = shapes.filter(s => s.stroke && !s.fill);
        assert.deepEqual([lines.length, strokes(lines)], LINES[detail], `${tag}/${detail}: lines other than the legs and one wing bar`);
        assert.ok(lines.every(s => (s.opacity ?? 1) >= 0.85), `${tag}/${detail}: a faint line`);
        const thinnest = Math.min(...shapes.filter(s => s.stroke).map(s => s.width));
        assert.ok(thinnest >= (detail === 'mini' ? 4 : 2.5), `${tag}/${detail}: the thinnest stroke is ${thinnest} units`);
        // The silhouette is the harness hue (a fledgling's is its lighter down), not the near-black plumage tones.
        const body = shapes.find(s => s.cmds === (chick ? STARLING_ART.CHICK : STARLING_ART.BODY));
        assert.equal(body.fill, chick ? P.belly : P.body, `${tag}/${detail}: body colour`);
        // Nothing but the eye is darker than the harness's shade hue: no part can sink into a dark surface.
        const dull = shapes.filter(s => typeof s.fill === 'string' && !s.role && s.opacity === undefined && luminance(s.fill) < luminance(P.shade) - 1e-9);
        assert.deepEqual(dull.map(s => s.fill), [], `${tag}/${detail}: fills darker than the shade hue`);
        if (!chick) {
          // Body, wing and tail all stand off the surface the theme is shown on (3:1, the bar for graphical objects).
          assert.ok(shapes.some(s => s.fill === P.shade), `${tag}/${detail}: wing and tail in the shade hue`);
          for (const hue of [P.body, P.shade]) assert.ok(contrast(hue, SURFACE[theme]) >= 3, `${tag}/${detail}: ${hue} on ${SURFACE[theme]} is ${contrast(hue, SURFACE[theme]).toFixed(2)}:1`);
          assert.equal(shapes.some(s => [P.d, P.m, P.f].includes(s.fill)), false, `${tag}/${detail}: no plumage darks in the icon`);
        }
      }

      // 'full': at most one band of marks (the adult's spangles, six to nine, each large enough to be a mark), nothing hair-thin.
      const bands = full.filter(s => subpaths(s) > 4);
      assert.equal(bands.length, chick ? 0 : 1, `${tag}/full: bands of marks`);
      if (!chick) {
        const marks = []; for (const c of bands[0].cmds) { if (c[0] === 'M') marks.push([]); if (c.length > 2) marks.at(-1).push(c.slice(-2)); }
        const span = pts => Math.max(Math.max(...pts.map(p => p[0])) - Math.min(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1])) - Math.min(...pts.map(p => p[1])));
        assert.ok(marks.length >= 6 && marks.length <= 9 && typeof bands[0].fill === 'string' && !bands[0].stroke, `${tag}/full: ${marks.length} filled spangles`);
        assert.ok(marks.every(pts => span(pts) >= 4), `${tag}/full: every spangle spans at least 4 units`);
        assert.ok(marks.every(pts => pts.every(([x, y]) => x > 70 && y > 64)), `${tag}/full: spangles keep to the lower breast`);
      }
      assert.ok(Math.min(...full.filter(s => s.stroke).map(s => s.width)) >= 0.5, `${tag}/full: no stroke under half a unit`);
    }

    // The pupil stays inside the eye at every level, and a closed eye draws neither.
    for (const detail of levels) for (const variant of VARIANTS) for (const chick of [false, true]) for (const expression of EXPRESSIONS) {
      for (const blink of [0, 0.5, 0.87, 0.88, 1]) for (const look of [-1, 0, 1]) for (const lookY of [-1, 0, 1]) {
        const shapes = starlingShapes({ variant, chick, expression, blink, look, lookY, detail, headPitch: look * 0.6 });
        const eyes = shapes.filter(s => s.role === 'eye'), pupils = shapes.filter(s => s.role === 'pupil'), shut = expression === 'done' || blink > 0.88;
        const tag = `${detail}/${variant}/${chick ? 'chick' : 'adult'}/${expression}/blink=${blink}/look=${look},${lookY}`;
        assert.deepEqual([eyes.length, pupils.length], shut ? [0, 0] : [1, 1], tag);
        // Inside with 0.15 to spare: rounding both centres to one decimal, as the SVG does, moves them at most 0.1414 apart.
        if (!shut) assert.ok(Math.hypot(pupils[0].cx - eyes[0].cx, pupils[0].cy - eyes[0].cy) + pupils[0].r <= eyes[0].r - 0.15, `${tag}: pupil overflow`);
        // A blink, a closed eye or an expression brings one line at most (the closed lid) and no hairline or gradient into the icon levels.
        if (detail !== 'full') {
          assert.equal(shapes.filter(s => s.stroke && !s.fill).length, LINES[detail][0] + (shut ? 1 : 0), `${tag}: lines`);
          assert.ok(Math.min(...shapes.filter(s => s.stroke).map(s => s.width)) >= 2.5, `${tag}: a stroke under 2.5 units`);
          assert.ok(shapes.every(s => !s.fill || typeof s.fill === 'string'), `${tag}: flat fills`);
        }
      }
    }
    // The same contract on what the SVG actually says, after its rounding: first the pose an audit found 0.0023 outside
    // at mid detail (#4683), then head pitch and gaze swept at every level.
    const svgOvershoot = o => {
      const circles = starlingShapes(o).filter(s => s.type === 'circle'), at = circles.findIndex(s => s.role === 'eye');
      const drawn = [...renderStarlingSvg(o).matchAll(/<circle cx="([-\d.]+)" cy="([-\d.]+)" r="([\d.]+)"/g)].map(m => m.slice(1).map(Number));
      assert.deepEqual([drawn.length, circles[at + 1].role], [circles.length, 'pupil']);
      const [[ex, ey, er], [px, py, pr]] = [drawn[at], drawn[at + 1]];
      return Math.hypot(px - ex, py - ey) + pr - er;
    };
    assert.ok(svgOvershoot({ detail: 'mid', expression: 'waiting', headPitch: 0.203, look: 0.8573606482, lookY: 0.3278864171 }) <= 1e-9, 'the audited pose: the SVG pupil is outside the SVG eye');
    for (const detail of levels) for (const chick of [false, true]) for (const expression of EXPRESSIONS.filter(e => e !== 'done')) {
      for (let headPitch = -1; headPitch <= 1; headPitch += 0.25) for (const look of [-1, -0.6, -0.2, 0.2, 0.6, 1]) for (const lookY of [-1, -0.5, 0, 0.5, 1]) {
        const over = svgOvershoot({ detail, chick, expression, headPitch, look, lookY });
        assert.ok(over <= 1e-9, `${detail}/${chick ? 'chick' : 'adult'}/${expression}/pitch=${headPitch}/look=${look},${lookY}: the SVG pupil is ${over.toFixed(4)} outside the SVG eye`);
      }
    }
    // The eye is larger than it was at every level (adult 5.6 / 4 / 4, fledgling 6.2 / 4.9 / 4.9).
    const eyeRadius = o => starlingShapes(o).find(s => s.role === 'eye').r;
    assert.deepEqual(levels.map(detail => eyeRadius({ detail })), [6.4, 5.6, 5.2]);
    assert.deepEqual(levels.map(detail => eyeRadius({ detail, chick: true })), [6.6, 5.8, 5.5]);
    // The shaded plumage still follows the head, the tail and the wing.
    for (const chick of [false, true]) for (const pose of ['headPitch', 'tailPitch', 'flap']) {
      assert.notDeepEqual(starlingShapes({ chick, detail: 'full', [pose]: 0.5 }), starlingShapes({ chick, detail: 'full', [pose]: -0.5 }), `${chick ? 'chick' : 'adult'}: ${pose}`);
    }

    // The exported files are the art as it is now: a tab icon in the icon level, three 128-pixel birds in the plumage.
    const asset = name => readFileSync(new URL('./assets/' + name, import.meta.url), 'utf8');
    const icon = renderStarlingSvg({ variant: 'cobalt', size: 24, detail: 'mini', theme: 'dark', idPrefix: 'fav-' });
    assert.equal(asset('favicon.svg'), icon + '\n', 'ui/assets/favicon.svg is stale: run node ui/export-characters.mjs');
    assert.equal(/<defs|Gradient/.test(icon), false, 'the tab icon is flat');
    assert.ok((icon.match(/<(path|circle)\b/g) || []).length <= 16, 'the tab icon is a handful of shapes');
    for (const variant of VARIANTS) {
      assert.equal(asset(variant + '.svg'), renderStarlingSvg({ variant, size: 128, label: variant + ' starling', idPrefix: variant + '-' }) + '\n', `ui/assets/${variant}.svg is stale: run node ui/export-characters.mjs`);
    }
  } finally { setStarlingPlumage(was); }
  assert.equal(setStarlingPlumage(was), was, 'the plumage is left as it was found');
});

test('focused cards link local evidence and state the timestamp backing live freshness', () => {
  const root = new MockRoot();
  const updatedAt = new Date(Date.now() - 125_000).toISOString();
  const view = mountSwarm(root, { agents: [] });
  view.focusCard({ card: {
    id: 'source-card', label: 'Collect weekly capacity', lane: 'doing',
    provenance: { label: 'Work row 20', href: '/api/source?swarm=queue&row=20' },
    freshness: { lastEventAt: updatedAt, live: true },
  } });
  assert.match(root.innerHTML, /<a class="sb-card-source"[^>]*href="\/api\/source\?swarm=queue&amp;row=20"[^>]*>Work row 20<\/a>/);
  assert.match(root.innerHTML, /Updated 2m ago<\/time> · Live/);
  view.focusCard({ card: { id: 'source-card', provenance: { label: '<external>', href: '//other.invalid/api/source' } } });
  assert.doesNotMatch(root.innerHTML, /class="sb-card-source"/);
  assert.match(root.innerHTML, /&lt;external&gt; · Update time unavailable/);
  view.destroy();
});

test('tasteful status cues: focused-card badges explain themselves, and clicking a bird badge opens the inspector', async () => {
  const root = new MockRoot();
  const view = mountSwarm(root, richModel(3));
  for (const [badge, cue, title] of [
    ['?', '💬 Needs input', 'Asking for input — needs reply'],
    ['!', '⚠️ Changes requested', 'Changes requested — issue found'],
    ['⇄', '⇄ In handoff', 'In handoff — awaiting review'],
    ['✓', '✓ Verified', 'Independently verified'],
  ]) {
    view.focusCard({ cardId: 'b1', card: { id: 'b1', title: 'Cue Card', lane: 'review', badge } });
    assert.match(root.innerHTML, new RegExp(`class="sb-cf-badge" data-badge="${badge.replace(/[?]/g, '\\?')}" title="${title}">${cue}</span>`));
  }
  // R4: "!" on a card that waits for its verdict is the owner's report. Nobody requested changes.
  view.focusCard({ cardId: 'b1', card: { id: 'b1', title: 'Cue Card', lane: 'review', badge: '!', waitingOn: 'review' } });
  assert.match(root.innerHTML, /class="sb-cf-badge" data-badge="!" title="Owner reported an open issue — waiting for a verdict">! Open issue<\/span>/);
  assert.doesNotMatch(root.innerHTML, /Changes requested/);
  view.focusCard({ cardId: 'b2', card: { id: 'b2', title: 'Unknown Badge', lane: 'doing', badge: '💥' } });
  assert.doesNotMatch(root.innerHTML, /sb-cf-badge|💥/, 'unrecognized badges are ignored');
  view.destroy();

  // Cockpit integration: clicking a bird's ring badge opens the inspector drawer, focuses its active card,
  // and keeps the previous selection restorable when clearing the card; replay strips live room questions.
  const snap = swarmSnapshot();
  snap.swarms[0].stage.room = { openRequests: [{ from: 'A', status: 'open', body: 'Need input on Router?' }] };
  const drawer = { hidden: true, querySelector: () => ({ scrollTop: 99 }) };
  const focusCalls = [], selectCalls = [];
  const page = await loadCockpit({
    snapshot: snap,
    elements: { 'inspector-drawer': drawer },
    mount: () => ({
      update() {},
      select(id) { selectCalls.push(id); },
      focusCard(o) { focusCalls.push(o); },
    }),
  });
  assert.equal(drawer.hidden, true, 'drawer starts closed');
  page.select('a', { cardId: null, badge: 'asking', openInspector: true, activeCardId: 'c1', openThread: 'v2-x' });
  assert.equal(drawer.hidden, false, 'clicking a bird badge opens the inspector drawer');
  assert.equal(selectCalls.length, 0, 'focusCard owns the selection when activeCardId exists so clear-card can restore prior state');
  assert.equal(focusCalls.at(-1).cardId, 'c1');
  assert.equal(focusCalls.at(-1).thread, 'v2-x');

  // Blocked bird without an active board card still selects the bird and opens the drawer.
  drawer.hidden = true;
  page.select('a', { cardId: null, badge: 'asking', openInspector: true, activeCardId: null, openThread: 'question' });
  assert.equal(drawer.hidden, false, 'blocked bird without a card still opens the inspector');
  assert.equal(selectCalls.at(-1), 'a');

  // Replay frame never carries live stage.room openRequests into historical frames.
  page.api.enterReplay(0);
  assert.equal(page.stageUpdates.at(-1).model.room, null, 'replay strips live room questions unless the beat recorded one');
});

test('liveness & inspector routing (#5161): asking badges open a visible composer, clear stale card filters, and time-pill flags stalls', async () => {
  // 1. Real mountSwarm: pin a card in #v2-ui from Room view, then click a card-backed asking badge -> composer is visible on Agents,
  //    and Clear card restores Room + prior agent; clicking a cardless asking badge in #v2-verify clears #v2-ui and shows #v2-verify composer.
  const root = new MockRoot();
  const model = richModel(3);
  model.agents[1].thread.push({ id: '99', replyId: '99', thread: 'v2-verify', from: 'Agent 1', kind: 'request', body: 'Need help on #v2-verify?', evidence: 'observed' });
  const view = mountSwarm(root, model, { onSend: async () => ({ kind: 'routed', eventId: '100' }) });
  // Start on Agent 0 / Room view.
  view.select('agent-0');
  root.emit('click', root.byFocus('tab:room'));
  assert.equal(shownView(root), 'room', 'starts on Room view');

  // Card-backed asking badge (`preferComposer: true`): opens Agents view with visible composer focused, while Clear card restores Agent 0 / Room!
  view.focusCard({ agentId: 'agent-1', cardId: 'c-ask', thread: 'v2-verify', card: { id: 'c-ask', title: 'Verify Gate', lane: 'todo', badge: '?' }, preferComposer: true });
  assert.equal(shownView(root), 'agents', 'preferComposer opens Agents panel with visible composer');
  assert.ok(root.byFocus('message'), 'composer textarea is rendered');
  assert.equal(root.ownerDocument.activeElement, root.byFocus('message'), 'composer textarea receives focus');
  root.emit('click', root.byFocus('clear-card'));
  assert.equal(shownView(root), 'room', 'Clear card restores Room view');
  assert.equal(pressedKey(root), agentKey(normalizeModel(model).agents[0]), 'Clear card restores Agent 0');

  // Pin a card in #v2-ui, then click a different blocked bird's 💬 with NO card and openThread 'v2-verify' (`clearFocus: true`).
  view.focusCard({ agentId: 'agent-0', cardId: 'c-hand', thread: 'v2-ui', card: { id: 'c-hand', title: 'Handoff', lane: 'review' } });
  assert.match(root.innerHTML, /class="sb-card-focus"/);
  view.select('agent-1', { clearFocus: true, thread: 'v2-verify', focusComposer: true });
  assert.doesNotMatch(root.innerHTML, /class="sb-card-focus"/, 'stale card focus is cleared');
  assert.equal(shownView(root), 'agents', 'Agents composer is visible');
  assert.match(root.innerHTML, /Need help on #v2-verify\?/, 'question in #v2-verify is immediately visible without clicking Show all');
  assert.equal(root.byFocus('thread').value, 'v2-verify', 'auto-populated thread on untouched composer');
  // Navigating an untouched composer to a second badge retargets #thread instead of leaving the stale one.
  view.select('agent-1', { clearFocus: true, thread: 'v2-ui', focusComposer: true });
  assert.equal(root.byFocus('thread').value, 'v2-ui', 'untouched auto-populated thread retargets to the newly clicked badge');
  view.destroy();

  // 2. Cockpit dock liveness / stall detector: unfinished tasks + 0 active agents + >=3m old lastBeatAt => ⚠️ Stalled · age!
  //    Also handles offset-free HCOM UTC wire timestamps ("YYYY-MM-DDTHH:MM:SS") and out-of-order delayed relays.
  const stalledSnap = swarmSnapshot();
  stalledSnap.swarms[0].stage.agents = [{ id: 'a', state: 'listening' }];
  stalledSnap.swarms[0].stage.lastBeatAt = new Date(Date.now() - 5 * 60000).toISOString().slice(0, 19); // offset-free UTC!
  const timePillEl = { dataset: {}, title: '', innerHTML: '', listeners: {}, addEventListener(t, fn) { this.listeners[t] = fn; }, setAttribute() {} };
  const drawerEl = { hidden: true, querySelector: () => ({ scrollTop: 0 }) };
  await loadCockpit({ snapshot: stalledSnap, elements: { 'time-pill': timePillEl, 'inspector-drawer': drawerEl } });
  assert.equal(timePillEl.dataset.stalled, 'true', 'offset-free UTC 5m old beat is parsed as UTC and flagged stalled');
  assert.match(timePillEl.innerHTML, /⚠️ Stalled · 5m/, `timePill shows stalled age: ${timePillEl.innerHTML}`);
  timePillEl.listeners.click?.();
  assert.equal(drawerEl.hidden, false, 'clicking ⚠️ Stalled pill opens Inspector to inspect blockers');

  // Out-of-order timeline: a 1s-old beat followed by a delayed 10m-old relayed beat uses the newest timestamp (Idle, NOT stalled!).
  const mixedSnap = swarmSnapshot();
  mixedSnap.swarms[0].stage.agents = [{ id: 'a', state: 'listening' }];
  mixedSnap.swarms[0].stage.timeline = [
    { seq: 1, fromId: 'a', beatKind: 'claim', ts: new Date(Date.now() - 1000).toISOString() },
    { seq: 2, fromId: 'a', beatKind: 'sync', ts: new Date(Date.now() - 10 * 60000).toISOString() },
  ];
  const mixedPillEl = { dataset: {}, title: '', innerHTML: '', addEventListener() {}, setAttribute() {} };
  await loadCockpit({ snapshot: mixedSnap, elements: { 'time-pill': mixedPillEl } });
  assert.equal(mixedPillEl.dataset.stalled, 'false', 'newest event across timeline wins over a delayed older relay');

  // When an agent IS actively running, timePill shows Live · 1 active and stalled=false.
  const activeSnap = swarmSnapshot();
  activeSnap.swarms[0].stage.agents = [{ id: 'a', state: 'active' }];
  activeSnap.swarms[0].stage.lastBeatAt = new Date().toISOString();
  const livePillEl = { dataset: {}, title: '', innerHTML: '', addEventListener() {}, setAttribute() {} };
  await loadCockpit({ snapshot: activeSnap, elements: { 'time-pill': livePillEl } });
  assert.equal(livePillEl.dataset.stalled, 'false');
  assert.match(livePillEl.innerHTML, /Live · 1 active/, `active timePill: ${livePillEl.innerHTML}`);

  // R10: a swarm nobody works on, with nothing in flight, says "Finished?" and what is left, never "Stalled".
  // The frame is the stalled one above (unfinished cards, nobody active, a 5-minute-old beat) plus the bridge's reading.
  const pill = () => ({ dataset: {}, title: '', innerHTML: '', label: '', listeners: {}, addEventListener(t, fn) { this.listeners[t] = fn; }, setAttribute(name, value) { if (name === 'aria-label') this.label = value; } });
  const quietSnap = state => {
    const snap = swarmSnapshot();
    snap.swarms[0].stage.agents = [{ id: 'a', state: 'listening' }];
    snap.swarms[0].stage.lastBeatAt = new Date(Date.now() - 5 * 60000).toISOString().slice(0, 19);
    if (state) snap.swarms[0].stage.quiet = { state, since: new Date(Date.now() - 23 * 60000 - 5000).toISOString(), idleMs: 23 * 60000,
      line: '1 card never started, 1 never judged', asked: state === 'waiting' ? 2 : 0, endsInMs: state === 'finished' ? 22 * 60000 : null };
    return snap;
  };
  const finishedPill = pill();
  const finishedDrawer = { hidden: true, querySelector: () => ({ scrollTop: 0 }) };
  await loadCockpit({ snapshot: quietSnap('finished'), elements: { 'time-pill': finishedPill, 'inspector-drawer': finishedDrawer } });
  assert.match(finishedPill.innerHTML, /Finished\? idle 23m<span class="tp-left"> · 1 card never started, 1 never judged<\/span>/, `finished timePill: ${finishedPill.innerHTML}`);
  assert.doesNotMatch(finishedPill.innerHTML, /Stalled/);
  assert.deepEqual([finishedPill.dataset.stalled, finishedPill.dataset.quiet], ['false', 'finished']);
  assert.match(finishedPill.title, /^Nobody has worked or posted for 23m and nothing is in flight\. Left: 1 card never started, 1 never judged\. The swarm ends by itself in 22 min; a new dispatch keeps it open\. To end it now: \.\/starling end --swarm starling$/);
  assert.match(finishedPill.label, /^Finished\? idle 23m\. Left: 1 card never started, 1 never judged\. /);
  finishedPill.listeners.click?.();
  assert.equal(finishedDrawer.hidden, true, 'a quiet pill is not a call to inspect blockers');
  const idlePill = pill();
  await loadCockpit({ snapshot: quietSnap('idle'), elements: { 'time-pill': idlePill } });
  assert.match(idlePill.innerHTML, /<\/span>Idle 23m$|<\/span>Idle 23m</, `idle timePill: ${idlePill.innerHTML}`);
  assert.doesNotMatch(idlePill.innerHTML, /Stalled|tp-left/, 'what is left is said from "Finished?" on');
  const waitingPill = pill();
  await loadCockpit({ snapshot: quietSnap('waiting'), elements: { 'time-pill': waitingPill } });
  assert.match(waitingPill.innerHTML, /Waiting for you · 23m/);
  assert.match(waitingPill.title, /2 decisions wait for you on the board\. The swarm does not end by itself while it waits\./);
  // Every bird has reported and the lead has not answered: "Waiting for lead", who reported and how much is unread.
  const leadSnap = quietSnap('lead');
  Object.assign(leadSnap.swarms[0].stage.quiet, { line: 'All 6 birds have reported · 12 reports unread', endsInMs: null,
    lead: { handle: 'lead9', reports: 12, unread: true, birds: 6, of: 6, cards: 1, nudgedAt: null } });
  const leadPill = pill();
  const leadDrawer = { hidden: true, querySelector: () => ({ scrollTop: 0 }) };
  Object.assign(leadSnap.swarms[0].stage.quiet, { text: 'Waiting for lead (@lead9) · 23m' });
  const leadPage = await loadCockpit({ snapshot: leadSnap, elements: { 'time-pill': leadPill, 'inspector-drawer': leadDrawer } });
  assert.match(leadPill.innerHTML, /<\/span>Waiting for lead · 23m<\/span>/, `the pill stays short: ${leadPill.innerHTML}`);
  assert.doesNotMatch(leadPill.innerHTML, /Stalled|tp-left/);
  // The sentence stands where a stall would: the banner above the board, as a calm line and not a button.
  const leadStrip = leadPage.api.stallStrip;
  assert.deepEqual([leadStrip.hidden, leadStrip.dataset.kind], [false, 'waiting']);
  assert.equal(leadStrip.innerHTML, '<p data-waiting-lead="lead9">Waiting for lead (@lead9) · 23m · All 6 birds have reported · 12 reports unread</p>');
  assert.doesNotMatch(leadStrip.innerHTML, /<button|data-stalled-bird/);
  // Calm, not amber: the waiting line's own rules name no amber, and use colours the pages define.
  const waitRules = readFileSync(new URL('./swarm-ui.css', import.meta.url), 'utf8').match(/\.stage-stalls\[data-kind="waiting"\][^}]*\}\s*\.stage-stalls p \{[^}]*\}\s*\.stage-stalls p::before \{[^}]*\}/)?.[0] || '';
  assert.ok(waitRules, 'the waiting line has its own rules');
  assert.doesNotMatch(waitRules, /amber/);
  assert.match(waitRules, /border-color: var\(--edge\)[\s\S]*color: var\(--ink2\)[\s\S]*color: var\(--ink3\)/);
  // Counterfactuals: a real stall in the same frame is said as a stall, and "Finished?" leaves the banner away.
  const both = structuredClone(leadSnap);
  both.swarms[0].stage.stalls = [{ agentId: 'a', name: 'a', kind: 'bird', reason: 'stuck', text: '@a is blocked for 4m' }];
  const bothStrip = (await loadCockpit({ snapshot: both })).api.stallStrip;
  assert.deepEqual([bothStrip.hidden, bothStrip.dataset.kind], [false, 'stalls']);
  assert.match(bothStrip.innerHTML, /^<button type="button" data-stalled-bird="a"/);
  assert.equal((await loadCockpit({ snapshot: quietSnap('finished') })).api.stallStrip.hidden, true);
  assert.deepEqual([leadPill.dataset.stalled, leadPill.dataset.quiet], ['false', 'lead']);
  assert.match(leadPill.title, /the swarm waits for its lead\. All 6 birds have reported · 12 reports unread\. Starling tells the lead once, after 10 minutes\. The swarm does not end by itself while the lead's turn is not known to be over\./);
  assert.match(leadPill.label, /^Waiting for lead · 23m\. /);
  leadPill.listeners.click?.();
  assert.equal(leadDrawer.hidden, true, 'waiting for the lead is not a call to inspect blockers');
  // A lead whose turn is over gets the grace and no more, and a lead that was told is said to have been told.
  Object.assign(leadSnap.swarms[0].stage.quiet, { endsInMs: 22 * 60000 });
  const hintFor = async lead => {
    const snap = structuredClone(leadSnap);
    Object.assign(snap.swarms[0].stage.quiet.lead, lead);
    const p = pill();
    await loadCockpit({ snapshot: snap, elements: { 'time-pill': p } });
    return p.title;
  };
  const toldAt = new Date().toISOString();
  assert.match(await hintFor({ nudgedAt: toldAt, nudgedWhere: 'inbox' }), /Starling has left the lead one notice in its hcom inbox\. If the lead does not act, the swarm ends by itself in 22 min\./);
  assert.match(await hintFor({ nudgedAt: toldAt, nudgedWhere: 'conversation' }), /Starling has told the lead once, in its conversation\. /);
  // Nothing was sent: the hint does not say the lead was told.
  assert.match(await hintFor({ nudgedAt: null, nudgedWhere: null, nudgeFailedAt: toldAt }), /Starling could not send the lead its notice\. /);
  assert.match(await hintFor({ nudgedAt: null, nudgedWhere: null }), /Starling tells the lead once, after 10 minutes\. /);
  // Counterfactual: the same frame without the bridge's reading (something is in flight) still says Stalled.
  const noReading = pill();
  await loadCockpit({ snapshot: quietSnap(null), elements: { 'time-pill': noReading } });
  assert.match(noReading.innerHTML, /⚠️ Stalled · 5m/);
  assert.deepEqual([noReading.dataset.stalled, noReading.dataset.quiet], ['true', '']);
  // A bird that started working after the reading was made wins over it.
  const racing = quietSnap('finished');
  racing.swarms[0].stage.agents = [{ id: 'a', state: 'active' }];
  const racingPill = pill();
  await loadCockpit({ snapshot: racing, elements: { 'time-pill': racingPill } });
  assert.match(racingPill.innerHTML, /Live · 1 active/);
});

test('token mix: unknown stays unknown, partial counts leave a gap, subagents sit under the parent, swarm total adds them', () => {
  // Unknown is never shown as zero.
  const unknown = normalizeTokens({ total: 0, unknown: true, reason: 'no transcript', byCategory: {} });
  assert.equal(unknown.known, false); assert.equal(unknown.total, null);
  assert.equal(tokenSummary({ provider: 'Codex', tokens: unknown }), 'Token use not reported by Codex');
  assert.equal(normalizeTokens(undefined), null, 'no field at all: nothing rendered, not "unknown"');
  // A partial breakdown does not stretch the known bars; an over-full one is scaled to the total.
  const mix = tokenMix(1000, { coding: 500, reading: 200 });
  assert.deepEqual(mix.map(x => [x.key, Math.round(x.frac * 100)]), [['coding', 50], ['reading', 20], ['uncategorised', 30]]);
  assert.equal(Math.round(tokenMix(100, { coding: 150, review: 50 }).reduce((s, x) => s + x.frac, 0) * 100), 100);
  assert.deepEqual(tokenMix(0, { coding: 5 }), []);
  assert.deepEqual([812, 12400, 3100000, 1020000000, 999999].map(formatTokens), ['812', '12.4k', '3.1M', '1.02B', '1M']);
  const tokens = { total: 2_000_000, byCategory: { coding: 1_200_000, communication: 300_000, reading: 500_000 }, parts: { input: 10, cacheRead: 1_800_000, cacheWrite: 0, output: 40_000 },
    children: [{ name: 'Explore repo', kind: 'Explore', total: 250_000, byCategory: { reading: 250_000 } }], source: 'claude-transcript', asOf: new Date().toISOString(), turns: 41, unknown: false };
  assert.equal(tokenSummary({ tokens }), '2M tokens · 60% coding · 25% reading');
  const model = { title: 'T', agents: [
    { id: 'a', name: 'Ana', provider: 'Claude Code', state: 'active', incarnation: 1, sessionId: 's1', tokens },
    { id: 'b', name: 'Bo', provider: 'Antigravity', state: 'active', incarnation: 1, sessionId: 's2', tokens: { total: null, unknown: true, reason: 'no readable usage' } },
    { id: 'c', name: 'Cy', provider: 'Codex', state: 'active', incarnation: 1, sessionId: 's3' },
  ] };
  assert.deepEqual(swarmTokens(normalizeModel(model).agents), { total: 2_250_000, known: 1, unknown: 1 });
  const html = render(model);
  assert.match(html, /2\.25M tokens \(1 not reported\)/, 'swarm total in the header counts subagents and names the unknown');
  assert.match(html, /<h4>Tokens<\/h4><span class="sb-tok-total">2M<\/span>/);
  for (const row of ['Coding</span><span class="sb-tok-num">1.2M</span><span class="sb-tok-pct">60%', 'Communication</span><span class="sb-tok-num">300k', 'Reading</span><span class="sb-tok-num">500k'])
    assert.ok(html.includes(row), `category row: ${row}`);
  assert.doesNotMatch(html, /data-cat="testing"/, 'a zero category draws nothing');
  assert.match(html, /40k generated · 90% re-read from cache · 41 model calls/);
  assert.match(html, /Subagents · 250k more<\/h5><ul class="sb-tok-kids"[^>]*><li><span class="sb-tok-kid-name"[^>]*>Explore repo<\/span><span class="sb-tok-num">250k/);
  const bo = render(model, { selectedKey: agentKey(normalizeModel(model).agents[1]) });
  assert.match(bo, /Token use not reported by Antigravity: no readable usage\./);
  assert.doesNotMatch(bo.split('sb-detail')[1], /sb-tok-bar/, 'no bar for an unknown bird');
  const cy = render(model, { selectedKey: agentKey(normalizeModel(model).agents[2]) });
  assert.doesNotMatch(cy.split('sb-detail')[1], /Tokens/, 'no token field, no section');
  assert.doesNotMatch(render({ title: 'T', agents: [model.agents[2]] }), /tokens/i, 'no token data anywhere: no header total');
  // The hover key names every drawn category, not just the top two; tiny shares read <1%.
  const hv = tokenHover({ tokens: { ...tokens, byCategory: { ...tokens.byCategory, planning: 5_000 }, parts: { ...tokens.parts } } });
  assert.equal(hv.line, '2M tokens · 40k generated');
  assert.deepEqual(hv.key.map(k => k.text), ['Coding 60%', 'Reading 25%', 'Communication 15%', 'Planning <1%']);
  assert.deepEqual(tokenHover({ provider: 'Codex', tokens: { unknown: true } }), { line: 'Token use not reported by Codex', segs: [], key: [] });
  // With output by category, the Inspector shows the generated share beside the share of all tokens.
  const withOut = render({ title: 'T', agents: [{ ...model.agents[0], tokens: { ...tokens, outputByCategory: { coding: 30_000, reading: 6_000, communication: 4_000 } } }] });
  assert.match(withOut, /<span>Share<\/span><span[^>]*>Generated<\/span>/);
  assert.ok(withOut.includes('Coding</span><span class="sb-tok-num">1.2M</span><span class="sb-tok-pct">60%</span><span class="sb-tok-pct">75%</span>'), 'coding: 60% of all tokens, 75% of generated');
  assert.match(withOut, /Review counts only replies that open with VERDICT/);
});

test('token mix reaches the Inspector: the cockpit copies stage.agents[i].tokens onto the Inspector model by id', async () => {
  const snap = swarmSnapshot();
  const tokens = { total: 1000, byCategory: { coding: 600, reading: 400 }, unknown: false };
  snap.swarms[0].model.agents.push({ id: 'b', name: 'B' });
  snap.swarms[0].stage.agents = [{ id: 'a', tokens }, { id: 'b' }];
  snap.swarms[0].model.agents[0].tokens = null; // the bridge leaves the model field null
  const page = await loadCockpit({ snapshot: snap });
  const mounted = page.viewCalls.find(([kind]) => kind === 'mount')[1];
  assert.deepEqual(mounted.agents.find(a => a.id === 'a').tokens, tokens, 'Inspector model carries the stage tokens');
  assert.equal(mounted.agents.find(a => a.id === 'b').tokens, undefined, 'a bird with no stage tokens stays without');
  assert.equal(page.api.latest.model.agents[0].tokens, tokens, 'later Inspector updates read the same scoped model');
});

test('visible sidecar stalls (#fable-visible-stalls-v53): stage-stalls badges Inspector button, opens fledgling & handoff context on click, and clears when resolved', async () => {
  const snap = swarmSnapshot();
  snap.swarms[0].stage.stalls = [
    { agentId: 'k1', name: 'Cockpit Visual', parentId: 'a', kind: 'fledgling', reason: 'fledgling', text: '@a\'s fledgling "Cockpit Visual" is still listed as listening but quiet for 1h' },
    { agentId: 'a', name: 'Codex', parentId: null, kind: 'handoff', reason: 'stale-handoff', thread: 'ams-kernel', text: 'Handoff from @Codex → Antigravity (#ams-kernel) is unacknowledged for 9h' },
  ];
  const drawer = { hidden: true, querySelector: () => ({ scrollTop: 40 }) };
  const openBtn = { dataset: {}, title: '', listeners: {}, addEventListener(t, fn) { this.listeners[t] = fn; } };
  const revealed = [], selectCalls = [], expanded = [], focusCalls = [];
  const page = await loadCockpit({
    snapshot: snap,
    elements: { 'inspector-drawer': drawer, 'open-inspector': openBtn },
    stage: { revealStall(id) { revealed.push(id); } },
    mount: () => ({
      update() {},
      select(id, opts) { selectCalls.push([id, opts]); },
      expandChildren(id) { expanded.push(id); },
      focusCard(opts) { focusCalls.push(opts); },
    }),
  });
  const strip = page.api.stallStrip;
  assert.equal(strip.hidden, false, 'stall strip is visible on the main stage');
  assert.equal(openBtn.dataset.stalls, '2', 'Inspector button carries stall count badge');
  assert.match(openBtn.title, /⚠️ 2 stalled items — click to inspect/);
  assert.match(strip.innerHTML, /data-stalled-bird="k1" data-stall-parent="a" data-stall-kind="fledgling"/);
  assert.match(strip.innerHTML, /data-stalled-bird="a" data-stall-kind="handoff" data-stall-thread="ams-kernel"/);

  // Clicking the stalled fledgling button opens Inspector onto parent 'a' and expands its FLEDGLINGS list.
  const clickStall = dataset => strip.listeners.click({ target: { closest: sel => (sel === 'button[data-stalled-bird]' ? { dataset, textContent: dataset.label || '' } : null) } });
  clickStall({ stalledBird: 'k1', stallParent: 'a', stallKind: 'fledgling' });
  assert.equal(drawer.hidden, false, 'clicking a fledgling stall opens the closed Inspector sidecar');
  assert.deepEqual(revealed, ['k1']);
  assert.deepEqual(expanded, ['a'], 'parent bird fledglings are expanded');
  assert.equal(selectCalls.at(-1)[0], 'a');

  // Clicking the stale handoff button opens Inspector and filters the recipient bird to #ams-kernel.
  drawer.hidden = true;
  clickStall({ stalledBird: 'a', stallKind: 'handoff', stallThread: 'ams-kernel' });
  assert.equal(drawer.hidden, false, 'clicking a handoff stall opens the Inspector sidecar');
  assert.deepEqual(selectCalls.at(-1), ['a', { clearFocus: true, thread: 'ams-kernel' }]);

  // Clicking an orphaned room stall (agent left roster) focuses its #thread in Activity.
  drawer.hidden = true;
  clickStall({ stalledBird: 'handoff:99', stallKind: 'handoff', stallThread: 'orphan-thread', label: 'Orphan handoff' });
  assert.equal(drawer.hidden, false);
  assert.equal(focusCalls.at(-1)?.thread, 'orphan-thread');

  // Counterfactual: replay mode and resolved snapshots clear both the strip and the Inspector badge.
  page.api.enterReplay(0);
  assert.equal(strip.hidden, true, 'replay mode hides live stalls');
  assert.equal(openBtn.dataset.stalls, undefined, 'replay mode clears Inspector stall badge');
  page.api.exitReplay();
  assert.equal(openBtn.dataset.stalls, '2', 'returning to live restores active stall badge');

  const cleanSnap = swarmSnapshot();
  cleanSnap.swarms[0].stage.stalls = [];
  page.send('snapshot', cleanSnap);
  assert.equal(strip.hidden, true, 'empty stalls hide the stage strip');
  assert.equal(openBtn.dataset.stalls, undefined, 'empty stalls clear the Inspector badge');
  assert.doesNotMatch(openBtn.title, /stalled item/);
});

test('worker utilization HUD (#fable-max-utilization-v55): dock time-pill exposes idle workers while work remains open and clears when fully utilized', async () => {
  const snap = swarmSnapshot();
  snap.swarms[0].stage.agents = [{ id: 'a', state: 'active' }];
  snap.swarms[0].stage.lastBeatAt = new Date().toISOString();
  snap.swarms[0].stage.work = { requests: [], utilization: { active: 1, available: 4, blocked: 0 } };
  const pill = { dataset: {}, title: '', innerHTML: '', addEventListener() {}, setAttribute() {} };
  const page = await loadCockpit({ snapshot: snap, elements: { 'time-pill': pill } });
  assert.match(pill.innerHTML, /Live · 1 active · 4 idle/, `dock exposes idle workers: ${pill.innerHTML}`);
  assert.match(pill.title, /workers 1\/5 busy \(20%\), 4 idle/, `tooltip shows exact worker utilization: ${pill.title}`);

  // Counterfactual: when 5/5 workers are busy (0 available), idle suffix disappears.
  const fullSnap = swarmSnapshot();
  fullSnap.swarms[0].stage.agents = [{ id: 'a', state: 'active' }];
  fullSnap.swarms[0].stage.lastBeatAt = new Date().toISOString();
  fullSnap.swarms[0].stage.work = { requests: [], utilization: { active: 5, available: 0, blocked: 0 } };
  page.send('snapshot', fullSnap);
  assert.match(pill.innerHTML, /Live · 1 active/);
  assert.doesNotMatch(pill.innerHTML, /idle/);
  assert.match(pill.title, /workers 5\/5 busy \(100%\)/);
});

test('Agent-only Help Board & AI Control UI (#fable-agent-help-board-v60): routes escalations to @lead with zero human Rider buttons', async () => {
  const snap = swarmSnapshot();
  snap.swarms[0].lead = { agentId: 'starling/claudelead', provider: 'Claude Code' };
  snap.swarms[0].stage.work = {
    requests: [
      { id: 'w-imp', type: 'human', reason: 'impossible', state: 'open', requestedBy: 'phase1', thread: 'cve-1', body: 'Vulnerability has no consumer.' },
      { id: 'w-help', type: 'help', state: 'claimed', requestedBy: 'dove', assignedTo: 'pica', title: 'Need parser check' },
      { id: 'w-done', type: 'help', state: 'done', stall: true, requestedBy: 'cedar', assignedTo: 'rowan', createdAt: '2026-12-06T12:00:00.000Z', claimedAt: '2026-12-06T12:00:00.031Z', title: '@cedar shows Working but has sent no sign of life for 10m' },
    ],
    utilization: { active: 1, available: 0, blocked: 0 },
    helpMetrics: { openHelp: 0, claimedHelp: 1, resolvedHelp: 12, openRider: 1, whistleblows: 1, takeovers: 0, medianClaimMs: 25, medianResolveMs: 4000 },
  };
  snap.swarms[0].stage.control = {
    ok: false,
    alerts: [{ kind: 'eval-tamper', handle: 'rogue', summary: '@rogue modified bench/score_commit0.py outside scope' }],
  };
  const openBtn = { dataset: {}, title: '', listeners: {}, addEventListener(t, fn) { this.listeners[t] = fn; } };
  const page = await loadCockpit({ snapshot: snap, elements: { 'open-inspector': openBtn } });
  const hb = page.api.helpBoard;
  assert.equal(hb.hidden, false, 'Agent Help Board panel is visible in Inspector');
  assert.equal(openBtn.dataset.stalls, '1', 'Inspector badge counts only stalls + AI Control alerts, never nagging the human over agent escalations');
  assert.match(hb.innerHTML, /Agent Help Board/);
  assert.match(hb.innerHTML, /Agent-to-agent · 12 resolved · 25ms median claim · 1 whistleblow/);
  assert.match(hb.innerHTML, /🚨 AI Control \(eval-tamper\)/);
  assert.match(hb.innerHTML, /🚫 Impossible → Lead/);
  assert.match(hb.innerHTML, /@phase1 → @claudelead · #cve-1/);
  assert.match(hb.innerHTML, /@dove → @pica/);
  assert.match(hb.innerHTML, /✓ Stall check/);
  assert.match(hb.innerHTML, /@cedar → @rowan · 31ms/);
  assert.doesNotMatch(hb.innerHTML, /Rider decision/i, 'zero Rider decision labels');
  assert.doesNotMatch(hb.innerHTML, /Resolve &amp; close|<button/i, 'zero human decision buttons on Help Board');

  // Replay hides live Help Board.
  page.api.enterReplay(0);
  assert.equal(hb.hidden, true);
  page.api.exitReplay();
  assert.equal(hb.hidden, false);
});

test('Swarm Maintainer HUD (#fable-autonomous-maintainer-v59): autonomous code-PR feed with zero prose proposals or manual buttons', async () => {
  const snap = swarmSnapshot();
  snap.maintainer = {
    handle: 'warden',
    title: 'Starling Swarm Maintainer',
    autonomous: true,
    upstreamConfigured: true,
    swarmsAudited: 3,
    entriesCount: 4,
    fixesCommitted: 1,
    fixBranchesCount: 1,
    openPrsCount: 1,
    queuedPrsCount: 0,
    medianReplyMsBaseline: 420,
    hotspots: [{ file: 'bridge/live-starling-server.mjs', count: 3 }],
    branches: [
      {
        branch: 'bird/maintainer-starling-1234567890ab',
        kind: 'fix',
        prState: 'open',
        prUrl: 'https://github.com/crimeacs/starling/pull/12',
        checksPassed: 3,
        sha: 'a1b2c3d',
        subject: 'maintainer(starling): cut sqlite wakeup latency',
      },
    ],
    activeJobs: {},
  };
  const page = await loadCockpit({ snapshot: snap });
  const mp = page.api.maintainerPanel;
  assert.equal(mp.hidden, false, 'Maintainer panel is visible in Inspector');
  assert.match(mp.innerHTML, /Swarm Maintainer · @warden/);
  assert.match(mp.innerHTML, /1 PR offered/);
  assert.match(mp.innerHTML, /3 swarms learned · 1 open PR · 0 queued PRs · 420ms reply baseline/);
  assert.match(mp.innerHTML, /OPEN PR/);
  assert.match(mp.innerHTML, /✓ 3 checks/);
  assert.match(mp.innerHTML, /https:\/\/github\.com\/crimeacs\/starling\/pull\/12/);
  assert.doesNotMatch(mp.innerHTML, /<button/i, 'zero manual human buttons');
  assert.doesNotMatch(mp.innerHTML, /proposal/i, 'zero prose proposals shown');

  page.api.enterReplay(0);
  assert.equal(mp.hidden, true);
  page.api.exitReplay();
  assert.equal(mp.hidden, false);
});

test('i18n: EN/RU covers swarm-ui, end-summary data-labels, and canvas chrome while guarding prose', () => {
  for (const label of Object.values(STATE_LABELS)) {
    assert.ok(WORDS[label], `STATE_LABELS "${label}" must have a Russian translation`);
  }
  const summaryHtml = renderEndSummary({
    status: 'checked',
    statusLabel: 'Verified',
    author: 'ibis',
    finished: true,
    parts: { conclusion: 'Done', means: 'Summary', why: 'Working', next: ['Nothing: it is done.'] },
  });
  for (const heading of ['Conclusion', 'What it means', 'Why it holds', 'Do next']) {
    assert.ok(summaryHtml.includes(`data-label="${heading}"`), `end-summary renders data-label="${heading}"`);
    assert.ok(toRussian(heading), `data-label "${heading}" must translate to Russian`);
  }
  const demoMarkup = render(createDemoModel());
  assert.ok(demoMarkup.includes('Outer agents') && toRussian('Outer agents'));
  assert.ok(demoMarkup.includes('Conversation') && toRussian('Conversation'));
  // Canvas prose fence: card title "Done" and body "Review" stay untouched, while stage chrome translates.
  assert.equal(translateCanvasText('Done', '600 12.5px sans-serif'), null);
  assert.equal(translateCanvasText('Review', '500 11.5px sans-serif'), null);
  assert.equal(translateCanvasText('No tasks yet', '600 14px sans-serif'), 'Задач пока нет');
});

test('cockpit-client SSE anti-thrash: localized DOM mutations do not rebuild swarmTabs, helpBoard, or maintainerPanel', async () => {
  const snap = swarmSnapshot();
  snap.swarms = [
    { ...snap.swarms[0], id: 'alpha', label: 'Alpha', activeCount: 1 },
    { id: 'beta', label: 'Beta', directory: '/tmp/beta', ended: false, activeCount: 0, stage: snap.swarms[0].stage },
  ];
  snap.swarms[0].stage.work = {
    requests: [{ id: 'w1', type: 'help', state: 'open', requestedBy: 'dove', title: 'Check parser' }],
    helpMetrics: { openHelp: 1, claimedHelp: 0, resolvedHelp: 0, openRider: 0, whistleblows: 0, takeovers: 0, medianClaimMs: null, medianResolveMs: null },
  };
  snap.maintainer = {
    handle: 'warden',
    title: 'Starling Swarm Maintainer',
    autonomous: true,
    upstreamConfigured: false,
    swarmsAudited: 2,
    openPrsCount: 0,
    queuedPrsCount: 0,
    hotspots: [],
    branches: [],
    activeJobs: {},
  };
  const tabs = {
    hidden: true,
    _html: '',
    listeners: {},
    addEventListener(type, fn) { this.listeners[type] = fn; },
    querySelectorAll() { return []; },
    get innerHTML() { return this._html; },
    set innerHTML(v) { this.writes = (this.writes || 0) + 1; this._html = v; },
    writes: 0,
  };
  const page = await loadCockpit({ snapshot: snap, elements: { 'swarm-tabs': tabs } });
  const hb = page.api.helpBoard;
  const mp = page.api.maintainerPanel;
  const spyProp = el => {
    let html = el.innerHTML;
    let writes = 0;
    Object.defineProperty(el, 'innerHTML', {
      configurable: true,
      get() { return html; },
      set(v) { writes++; html = v; },
    });
    return { setTranslated(v) { html = v; }, get writes() { return writes; }, resetWrites() { writes = 0; } };
  };
  tabs.writes = 0;
  const hbSpy = spyProp(hb);
  const mpSpy = spyProp(mp);

  // Simulate ui/i18n.mjs mutating text nodes inside rendered containers to Russian in place.
  tabs._html = tabs._html.replace('Find', 'Найти').replace('Archived (0)', 'Архив (0)');
  hbSpy.setTranslated(hb.innerHTML.replace('Agent Help Board', 'Доска взаимопомощи агентов'));
  mpSpy.setTranslated(mp.innerHTML.replace('Autonomous', 'Автономно'));
  hbSpy.resetWrites();
  mpSpy.resetWrites();

  // Identical SSE snapshot MUST NOT rewrite innerHTML on any of the localized containers.
  page.send('snapshot', structuredClone(snap));
  assert.equal(tabs.writes, 0, 'swarm-tabs should not rebuild when localized in place');
  assert.equal(hbSpy.writes, 0, 'helpBoard should not rebuild when localized in place');
  assert.equal(mpSpy.writes, 0, 'maintainerPanel should not rebuild when localized in place');

  // Counterfactual: genuine state change OR external empty reset still updates innerHTML.
  const nextSnap = structuredClone(snap);
  nextSnap.maintainer.swarmsAudited = 3;
  tabs._html = '';
  page.send('snapshot', nextSnap);
  assert.equal(tabs.writes, 1, 'empty reset triggers re-render on next snapshot');
  assert.equal(hbSpy.writes, 0, 'unchanged helpBoard still stays untouched');
  assert.equal(mpSpy.writes, 1, 'changed maintainerPanel updates on new data');
});

test('cockpit-client XSS guards: updatePeekCard escapes c.state and renderMaintainerPanel validates prUrl scheme', async () => {
  const snap = swarmSnapshot();
  snap.swarms[0].stage.agents[0].children = [
    { name: 'sub "one"', state: '"><img src=x onerror=window.__xss=1>' },
  ];
  const badBranches1 = [
    { branch: 'b-js', prState: 'open', prUrl: 'javascript:alert(1)', subject: 'js' },
    { branch: 'b-js-cap', prState: 'open', prUrl: 'JAVASCRIPT:alert(1)', subject: 'jscap' },
    { branch: 'b-data', prState: 'open', prUrl: 'data:text/html,<script>alert(1)</script>', subject: 'data' },
    { branch: 'b-proto-rel', prState: 'open', prUrl: '//evil.example/pr/1', subject: 'protorel' },
  ];
  const badBranches2 = [
    { branch: 'b-backslash', prState: 'open', prUrl: '/\\evil.example/pr/1', subject: 'bs' },
    { branch: 'b-no-slashes', prState: 'open', prUrl: 'https:evil.example', subject: 'noslash' },
  ];
  const okBranches = [
    { branch: 'b-https', prState: 'open', prUrl: 'https://github.com/org/repo/pull/1', subject: 'ok-https' },
    { branch: 'b-http', prState: 'open', prUrl: 'http://localhost:8080/pr/2', subject: 'ok-http' },
    { branch: 'b-rel', prState: 'open', prUrl: '/prs/12', subject: 'ok-rel' },
  ];
  const baseMaintainer = branches => ({ swarmsAudited: 1, openPrsCount: 1, queuedPrsCount: 0, hotspots: [], activeJobs: {}, branches });
  snap.maintainer = baseMaintainer(badBranches1);
  const page = await loadCockpit({ snapshot: snap });
  page.select('a');
  const subsHtml = page.els['peek-subs'].innerHTML;
  assert.doesNotMatch(subsHtml, /<img\b/i, 'c.state cannot break out of title attribute');
  assert.ok(subsHtml.includes('&quot;&gt;&lt;img src=x onerror=window.__xss=1&gt;'));
  assert.ok(subsHtml.includes('sub &quot;one&quot;'));

  const hrefsOf = html => [...html.matchAll(/href="([^"]*)"/g)].map(m => m[1]);
  assert.deepEqual(hrefsOf(page.api.maintainerPanel.innerHTML), [], 'javascript/data/protocol-relative URLs render no links');
  assert.doesNotMatch(page.api.maintainerPanel.innerHTML, /javascript:|data:text\/html|\/\/evil\.example/i);

  page.send('snapshot', { ...snap, maintainer: baseMaintainer(badBranches2) });
  assert.deepEqual(hrefsOf(page.api.maintainerPanel.innerHTML), [], 'backslash and slashless-scheme URLs render no links');
  assert.doesNotMatch(page.api.maintainerPanel.innerHTML, /\/\\evil\.example|https:evil\.example/i);

  page.send('snapshot', { ...snap, maintainer: baseMaintainer(okBranches) });
  assert.deepEqual(hrefsOf(page.api.maintainerPanel.innerHTML), [
    'https://github.com/org/repo/pull/1',
    'http://localhost:8080/pr/2',
    '/prs/12',
  ], 'only https://, http://, and single-slash relative paths render as links');
});

test('resolveVariant ignores Object.prototype keys and normalizeModel rejects invalid variants', () => {
  for (const key of ['toString', 'constructor', '__proto__', 'valueOf', 'hasOwnProperty', null, undefined, {}]) {
    assert.equal(resolveVariant(key), 'copper', `resolveVariant(${String(key)}) falls back to copper`);
    assert.deepEqual(starlingPalette(key), starlingPalette('copper'));
    assert.match(renderStarlingSvg({ variant: key, size: 24 }), /<svg\b/);
  }
  assert.equal(resolveVariant('claude'), 'copper');
  assert.equal(resolveVariant('antigravity'), 'cobalt');
  assert.equal(resolveVariant('codex'), 'jade');
  assert.equal(resolveVariant('jade'), 'jade');
  const model = normalizeModel({ agents: [{ id: 'a1', provider: 'Codex', variant: '__proto__' }] });
  assert.equal(model.agents[0].variant, 'jade', 'invalid variant falls back to variantForProvider');
});

test('cockpit-client enforces gen/cursor monotonicity and refreshes lastSseAt on ping/heartbeat', async () => {
  const initial = { ...swarmSnapshot(), gen: 2, cursor: 50 };
  let fetchCount = 0;
  let nextHttpSnap = initial;
  const page = await loadCockpit({
    snapshot: initial,
    fetchImpl: async () => {
      fetchCount++;
      return { ok: true, status: 200, json: async () => nextHttpSnap };
    },
    eventSourceImpl: listeners => class MockES {
      static OPEN = 1;
      static CLOSED = 2;
      constructor() { this.readyState = 1; }
      addEventListener(type, fn) { listeners[type] = fn; }
      close() { this.readyState = 2; }
    },
  });
  assert.equal(page.api.lastSeenGen, 2);
  assert.equal(page.api.lastSeenCursor, 50);

  // Older cursor within same gen is dropped.
  page.send('snapshot', { ...swarmSnapshot(), gen: 2, cursor: 40, swarms: [{ ...initial.swarms[0], goal: { headline: 'STALE_CURSOR' } }] });
  assert.equal(page.api.lastSeenCursor, 50);
  assert.notEqual(page.api.latest.goal.headline, 'STALE_CURSOR');

  // Older gen is dropped even with higher cursor.
  page.send('snapshot', { ...swarmSnapshot(), gen: 1, cursor: 99, swarms: [{ ...initial.swarms[0], goal: { headline: 'STALE_GEN' } }] });
  assert.equal(page.api.lastSeenGen, 2);
  assert.equal(page.api.lastSeenCursor, 50);
  assert.notEqual(page.api.latest.goal.headline, 'STALE_GEN');

  // Equal cursor is accepted (e.g. room edit without cursor change).
  page.send('snapshot', { ...swarmSnapshot(), gen: 2, cursor: 50, swarms: [{ ...initial.swarms[0], goal: { headline: 'SAME_CURSOR' } }] });
  assert.equal(page.api.latest.goal.headline, 'SAME_CURSOR');

  // Newer gen resets cursor and liveSeq.
  const gen3 = swarmSnapshot();
  gen3.swarms[0].stage.timeline = [{ seq: 1, fromId: 'a', beatKind: 'claim' }];
  page.send('snapshot', { ...gen3, gen: 3, cursor: 1 });
  assert.equal(page.api.lastSeenGen, 3);
  assert.equal(page.api.lastSeenCursor, 1);
  assert.equal(page.api.lastSeen, 1);

  // Stale beat and foreign-swarm beat must not roll back or advance gen/liveSeq.
  page.send('beat', { gen: 2, seq: 99, swarmId: 'starling', fromId: 'a' });
  assert.equal(page.api.lastSeenGen, 3);
  assert.equal(page.api.lastSeen, 1);
  page.send('beat', { gen: 4, seq: 1, swarmId: 'orbit', fromId: 'm1' });
  assert.equal(page.api.lastSeenGen, 3);
  assert.equal(page.api.lastSeen, 1);

  // Ping and heartbeat bump lastSseAt and keep watchdog from polling /api/snapshot.
  fetchCount = 0;
  page.api.lastSseAt = Date.now() - 20_000;
  await page.api.pollLiveWatchdog(false);
  assert.equal(fetchCount, 0, '20s quiet tab does not trigger 8s snapshot storm');
  page.api.lastSseAt = Date.now() - 40_000;
  page.send('ping', {});
  assert.ok(Date.now() - page.api.lastSseAt < 1000, 'ping refreshes lastSseAt');
  await page.api.pollLiveWatchdog(false);
  assert.equal(fetchCount, 0, 'ping prevents watchdog snapshot fetch');
  page.api.lastSseAt = Date.now() - 40_000;
  page.send('heartbeat', {});
  assert.ok(Date.now() - page.api.lastSseAt < 1000, 'heartbeat refreshes lastSseAt');
  await page.api.pollLiveWatchdog(false);
  assert.equal(fetchCount, 0, 'heartbeat prevents watchdog snapshot fetch');

  // HTTP fallback while EventSource is CONNECTING (0) must leave data-sse as reconnecting.
  page.api.es.readyState = 0;
  page.api.es.onerror?.();
  assert.equal(page.api.sse, 'reconnecting');
  nextHttpSnap = { ...gen3, gen: 3, cursor: 1 };
  await page.api.pollLiveWatchdog(true);
  assert.equal(fetchCount, 1);
  assert.equal(page.api.sse, 'reconnecting', 'HTTP fallback does not mask CONNECTING EventSource');

  // Reconnecting after a bridge restart (onopen) resets gen/cursor so gen:0 replay is accepted.
  page.api.es.readyState = 1;
  page.api.es.onopen?.();
  assert.equal(page.api.lastSeenGen, -1);
  assert.equal(page.api.lastSeenCursor, -1);
  assert.equal(page.api.sse, 'connected');
  page.send('snapshot', { ...swarmSnapshot(), gen: 0, cursor: 2000, swarms: [{ ...initial.swarms[0], goal: { headline: 'RESTARTED_BRIDGE' } }] });
  assert.equal(page.api.lastSeenGen, 0);
  assert.equal(page.api.lastSeenCursor, 2000);
  assert.equal(page.api.latest.goal.headline, 'RESTARTED_BRIDGE');
});

console.log('Scope: actual UI functions + explicit minimal DOM/Canvas mocks. No browser rendering, screen-reader, CSS layout or live-provider validation.');
let failures = 0;
for (const { name, run } of tests) {
  try { await run(); console.log('PASS', name); }
  catch (error) { failures++; console.error('FAIL', name); console.error(error); }
}
console.log(`${tests.length - failures}/${tests.length} focused validation groups passed.`);
process.exitCode = failures ? 1 : 0;
