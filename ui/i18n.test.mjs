import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORDS,
  PATTERNS,
  ATTRS,
  LANG_STORAGE_KEY,
  phrase,
  toRussian,
  translateCanvasText,
  isProseNode,
  isProseAttrNode,
  installI18n,
} from './i18n.mjs';

class MiniNode {
  constructor(nodeType, doc) {
    this.nodeType = nodeType;
    this.ownerDocument = doc;
    this.parentElement = null;
    this.childNodes = [];
  }
  remove() {
    if (!this.parentElement) return;
    this.parentElement.childNodes = this.parentElement.childNodes.filter(n => n !== this);
    this.parentElement = null;
  }
}

class MiniText extends MiniNode {
  constructor(value, doc) {
    super(3, doc);
    this.nodeValue = String(value);
  }
}

class MiniElement extends MiniNode {
  constructor(tagName, doc) {
    super(1, doc);
    this.tagName = tagName.toUpperCase();
    this._attrs = new Map();
    this.dataset = {};
    this.style = { cssText: '' };
    this.listeners = new Map();
    this.id = '';
    this.className = '';
    this.lang = '';
  }
  get classList() {
    return String(this.className || '').split(/\s+/).filter(Boolean);
  }
  get lastElementChild() {
    for (let i = this.childNodes.length - 1; i >= 0; i--) {
      if (this.childNodes[i].nodeType === 1) return this.childNodes[i];
    }
    return null;
  }
  get textContent() {
    return this.childNodes.map(c => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
  }
  set textContent(value) {
    this.childNodes = value === '' ? [] : [Object.assign(new MiniText(value, this.ownerDocument), { parentElement: this })];
  }
  setAttribute(name, value) {
    const str = String(value);
    if (name === 'id') this.id = str;
    if (name === 'class') this.className = str;
    this._attrs.set(name, str);
  }
  getAttribute(name) {
    if (name === 'id' && this.id) return this.id;
    if (name === 'class' && this.className) return this.className;
    return this._attrs.has(name) ? this._attrs.get(name) : null;
  }
  hasAttribute(name) {
    return this.getAttribute(name) !== null;
  }
  append(...nodes) {
    for (const node of nodes) {
      node.remove?.();
      node.parentElement = this;
      this.childNodes.push(node);
    }
  }
  after(...nodes) {
    if (!this.parentElement) return;
    const idx = this.parentElement.childNodes.indexOf(this);
    if (idx < 0) return;
    const inserted = [];
    for (const node of nodes) {
      node.remove?.();
      node.parentElement = this.parentElement;
      inserted.push(node);
    }
    this.parentElement.childNodes.splice(idx + 1, 0, ...inserted);
  }
  replaceWith(...nodes) {
    if (!this.parentElement) return;
    const idx = this.parentElement.childNodes.indexOf(this);
    if (idx < 0) return;
    for (const node of nodes) {
      node.remove?.();
      node.parentElement = this.parentElement;
    }
    this.parentElement.childNodes.splice(idx, 1, ...nodes);
    this.parentElement = null;
  }
  addEventListener(type, fn) {
    const list = this.listeners.get(type) || [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  click() {
    for (const fn of this.listeners.get('click') || []) fn({ target: this });
  }
  contains(node) {
    let cur = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }
  matches(selector) {
    return selector.split(',').map(s => s.trim()).filter(Boolean).some(part => matchesCompound(this, part));
  }
  closest(selector) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
  querySelector(selector) {
    return queryAll(this, selector)[0] || null;
  }
}

function matchesSimple(el, token) {
  if (token.startsWith('#')) return el.id === token.slice(1);
  if (token.startsWith('.')) return el.classList.includes(token.slice(1));
  if (token.startsWith('[')) {
    const m = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(token);
    if (!m) return false;
    const val = el.getAttribute(m[1]);
    return m[2] === undefined ? val !== null : val === m[2];
  }
  return el.tagName === token.toUpperCase();
}

function matchesCompound(el, sel) {
  const parts = sel.split(/\s+/).filter(Boolean);
  if (!parts.length) return false;
  const check = (node, expr) => {
    const tokens = expr.match(/(?:#[^.#\[]+|\.[^.#\[]+|\[[^\]]+\]|[a-zA-Z0-9_-]+)/g) || [];
    return tokens.length > 0 && tokens.every(tok => matchesSimple(node, tok));
  };
  if (!check(el, parts.at(-1))) return false;
  let cur = el.parentElement;
  for (let i = parts.length - 2; i >= 0; i--) {
    while (cur && cur.nodeType === 1 && !check(cur, parts[i])) cur = cur.parentElement;
    if (!cur || cur.nodeType !== 1) return false;
    cur = cur.parentElement;
  }
  return true;
}

function queryAll(root, selector) {
  const out = [];
  const walk = node => {
    for (const child of node.childNodes || []) {
      if (child.nodeType !== 1) continue;
      if (child.matches(selector)) out.push(child);
      walk(child);
    }
  };
  walk(root);
  return out;
}

function makeMiniDom({ title = 'Starling Live Swarm' } = {}) {
  const doc = {
    title,
    documentElement: null,
    body: null,
    createElement(tag) { return new MiniElement(tag, doc); },
    createTextNode(text) { return new MiniText(text, doc); },
    querySelector(selector) { return doc.body.querySelector(selector); },
  };
  doc.documentElement = new MiniElement('html', doc);
  doc.body = new MiniElement('body', doc);
  doc.documentElement.append(doc.body);
  const el = (tag, attrs = {}, children = []) => {
    const node = doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    for (const ch of children) {
      node.append(typeof ch === 'string' ? doc.createTextNode(ch) : ch);
    }
    return node;
  };
  return { doc, el };
}

function makeEnv(doc, { lang = null, navLang = 'en-US', throwingStorage = false } = {}) {
  const map = new Map();
  if (lang) map.set(LANG_STORAGE_KEY, lang);
  const storage = throwingStorage
    ? { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } }
    : { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)) };
  const events = [];
  class MockCustomEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail;
    }
  }
  const win = {
    CustomEvent: MockCustomEvent,
    dispatchEvent(ev) { events.push(ev); },
  };
  const drawn = [];
  class MockCanvas2D {
    constructor() { this.font = '600 11.5px sans-serif'; }
    fillText(text, x, y) { drawn.push({ text, x, y, font: this.font }); }
    measureText(text) { return { width: String(text).length * 6 }; }
  }
  const observers = [];
  class MockObserver {
    constructor(cb) { this.cb = cb; this.disconnected = false; observers.push(this); }
    observe() {}
    disconnect() { this.disconnected = true; }
    emit(records) { if (!this.disconnected) this.cb(records); }
  }
  return {
    env: { win, doc, storage, nav: { language: navLang }, Canvas2D: MockCanvas2D, Observer: MockObserver },
    map,
    events,
    drawn,
    MockCanvas2D,
    observers,
  };
}

test('WORDS and PATTERNS cover live HUD, stage, end-summary, capacity, and /new labels', () => {
  assert.equal(WORDS['Finished'], 'Выполнено');
  assert.equal(WORDS['Ended'], 'Завершён');
  assert.equal(toRussian('Needs attention (2)'), 'Требуют внимания (2)');
  assert.equal(WORDS['No tasks yet'], 'Задач пока нет');
  assert.equal(WORDS["The lead's first task appears in To do"], 'Первая задача ведущего появится в «К работе»');
  assert.equal(WORDS['Closed · unverified'], 'Закрыто · не проверено');
  assert.equal(WORDS['Closed · not started'], 'Закрыто · не начато');
  assert.equal(WORDS['Done ✓'], 'Готово ✓');
  assert.equal(WORDS['Pause'], 'Пауза');
  assert.equal(WORDS['Play'], 'Пуск');
  assert.equal(WORDS['Goal saved'], 'Цель сохранена');
  assert.equal(WORDS['Saving…'], 'Сохранение…');
  assert.equal(WORDS['Agent Help Board'], 'Доска взаимопомощи агентов');
  assert.equal(WORDS['Loading goal…'], 'Загрузка цели…');
  assert.equal(WORDS['No board cards'], 'Нет карточек на доске');
  assert.equal(WORDS['No goal recorded.'], 'Цель не записана.');
  assert.equal(WORDS['Explore'], 'Поиск');
  assert.equal(WORDS['Prove'], 'Доказательство');
  assert.equal(WORDS['Backtrack'], 'Откат');
  assert.equal(WORDS['Build'], 'Сборка');
  assert.equal(WORDS['Idle'], 'Простой');
  assert.equal(WORDS['Less'], 'Меньше');
  assert.equal(WORDS['Show less of the summary'], 'Свернуть итог');
  assert.equal(WORDS['Copy path'], 'Копировать путь');
  assert.equal(WORDS['Copied'], 'Скопировано');
  assert.equal(WORDS['Overall Swarm Progress'], 'Общий прогресс роя');
  assert.equal(WORDS['Final Verification'], 'Итоговая проверка');
  assert.equal(WORDS['Verified Complete'], 'Проверено и готово');
  assert.equal(WORDS['Waiting in the swarm'], 'Ждут в рое');
  assert.equal(WORDS['Combined check due'], 'Нужна общая проверка');
  assert.equal(WORDS['Model: Auto (Workhorse)'], 'Модель: авто (рабочая)');
  assert.equal(WORDS['Starling: new swarm'], 'Starling: новый рой');
  assert.equal(WORDS['No folder window on this system: type the folder path.'],
    'На этой системе нет окна выбора папки: введите путь вручную.');

  assert.equal(toRussian('1h 23m worked'), '1 ч 23 мин работы');
  assert.equal(toRussian('≥14m worked'), '≥14 мин работы');
  assert.equal(toRussian('Waiting for lead · 5m'), 'Ждёт ведущего · 5 мин');
  assert.equal(toRussian('All work done · ./starling end'), 'Вся работа готова · ./starling end');
  assert.equal(toRussian('Earlier work not verified: 2 cards'), 'Ранняя работа не проверена: 2 карт.');
  assert.equal(toRussian('Out of Codex capacity'), 'Исчерпан лимит: Codex');
  assert.equal(toRussian('60% of weekly limit left · Resets Dec 10 · From Session · 5m ago'),
    'Осталось 60% недельного лимита · Сброс: Dec 10 · Источник: Session · 5 мин назад');
  assert.equal(toRussian('AMS · Prove'), 'AMS · Доказательство');
  assert.equal(toRussian('AMS · Backtrack Phase'), 'AMS · фаза: откат');
  assert.equal(toRussian('Finished · 3 of 4 verified · 1 closed unverified · 0 closed unstarted'),
    'Выполнено · 3 из 4 проверено · 1 закрыто без проверки · 0 закрыто без начала');
  assert.equal(toRussian('claude-opus-5-5 (medium) · Advisor (heavy quota)'),
    'claude-opus-5-5 (medium) · советник (большой расход)');
  assert.equal(toRussian('Antigravity — 3 collaborators (2 working) · 1 native subagent · Model: g4\nClick to filter board & flock to Antigravity'),
    'Antigravity — агентов: 3 (работает: 2) · дочерних агентов: 1 · Модель: g4\nНажмите, чтобы показать на доске и в стае только Antigravity');
  assert.equal(toRussian('Coding 45%'), 'Код 45%');
  assert.equal(toRussian('Planning 10%'), 'План 10%');
  assert.equal(toRussian('AMS · Explore Phase'), 'AMS · фаза: изучение');
  assert.equal(toRussian('pr3i18n · weekly quota'), 'pr3i18n · недельный лимит');
  assert.equal(toRussian('Out of Codex capacity · reset time unknown · From statusline · 2h ago'),
    'Исчерпан лимит: Codex · время сброса неизвестно · Источник: statusline · 2 ч назад');
  assert.equal(toRussian('Out of Claude Code capacity · reset time unknown, held until 9:00 PM · From claude · just now'),
    'Исчерпан лимит: Claude Code · время сброса неизвестно, пауза до 9:00 PM · Источник: claude · только что');
  assert.equal(toRussian('Live · 2 active · 1 idle'), 'Сейчас · активно: 2 · свободно: 1');
  assert.equal(toRussian('Paused 3/10 · Ended board ↩'), 'Пауза 3/10 · Завершённая доска ↩');
});

test('ellipsis truncation scales proportionally, never adds ellipsis to shorter RU, and protects prose', () => {
  const full = "The lead's first task appears in To do";
  const fullRu = WORDS[full];
  let prevLen = Infinity;
  for (let len = full.length - 1; len >= 4; len--) {
    const cut = `${full.slice(0, len)}…`;
    const ru = phrase(cut);
    assert.ok(ru && ru.endsWith('…'), `expected Russian truncated string for ${cut}, got ${ru}`);
    const body = ru.slice(0, -1);
    assert.ok(body.length < fullRu.length, `truncated Russian (${body}) must stay shorter than full (${fullRu})`);
    assert.ok(body.length <= prevLen, `monotonic shrink failed at len=${len}: ${body.length} > ${prevLen}`);
    prevLen = body.length;
  }
  assert.equal(phrase('Swarm goal deta…'), 'Подробности ц…');
  // Truncated user prose that is not a stage chrome prefix must stay untouched.
  assert.equal(phrase('Summary of results…'), null);
  assert.equal(phrase('Done with patch…'), null);
  assert.equal(toRussian('Agents by sta…'), null);
  assert.equal(toRussian('Working on Windows port…'), null);
});

test('canvas translation protects card titles and body prose while translating chrome', () => {
  assert.equal(translateCanvasText('To do', '600 11.5px sans-serif'), 'К работе');
  assert.equal(translateCanvasText('No tasks yet', '600 14px sans-serif'), 'Задач пока нет');
  assert.equal(translateCanvasText("The lead's first task appears in To do", '500 11.5px sans-serif'),
    'Первая задача ведущего появится в «К работе»');
  assert.equal(translateCanvasText("The lead's first task appears in To do", '500 12.5px sans-serif'),
    'Первая задача ведущего появится в «К работе»');
  assert.equal(translateCanvasText('Closed · unverified', '500 9px sans-serif'), 'Закрыто · не проверено');
  assert.equal(translateCanvasText('AMS · Verify Phase', '600 12.5px sans-serif'), 'AMS · фаза: проверка');
  assert.equal(translateCanvasText('ibis · weekly quota', '600 12.5px sans-serif'), 'ibis · недельный лимит');
  assert.equal(translateCanvasText('Overall Swarm Progress', '600 12.5px sans-serif'), 'Общий прогресс роя');
  assert.equal(translateCanvasText('Final Verification', '600 12.5px sans-serif'), 'Итоговая проверка');
  assert.equal(translateCanvasText('Verified Complete', '600 12.5px sans-serif'), 'Проверено и готово');
  assert.equal(translateCanvasText('Waiting in the swarm', '600 12.5px sans-serif'), 'Ждут в рое');
  assert.equal(translateCanvasText('Help (Unassigned To do)', '600 12.5px sans-serif'), 'Помощь (свободные «К работе»)');
  assert.equal(translateCanvasText('To do Column', '600 12.5px sans-serif'), 'Колонка «К работе»');
  assert.equal(translateCanvasText('⚠️ Your decision', '600 12.5px sans-serif'), '⚠️ Ваше решение');
  assert.equal(translateCanvasText('Explore', '600 11px sans-serif'), 'Поиск');
  assert.equal(translateCanvasText('Prove', '600 11px sans-serif'), 'Доказательство');
  assert.equal(translateCanvasText('Backtrack', '600 11px sans-serif'), 'Откат');

  // Card titles (titleFont 600 12.5px), card tags (600 9px / 9.5px), and body prose (bodyFont 500 11.5px) must NOT translate.
  assert.equal(translateCanvasText('Done', '600 12.5px sans-serif'), null);
  assert.equal(translateCanvasText('Summary', '600 12.5px sans-serif'), null);
  assert.equal(translateCanvasText('Help', '600 9.5px sans-serif'), null);
  assert.equal(translateCanvasText('Done', '600 9px sans-serif'), null);
  assert.equal(translateCanvasText('Review', '500 11.5px sans-serif'), null);
});

test('DOM installation, prose isolation, data-label attributes, placement, and EN<->RU round-trip', () => {
  const { doc, el } = makeMiniDom({ title: 'Starling Live Swarm' });
  const hudActions = el('div', { class: 'hud-actions' }, [
    el('button', { id: 'open-inspector', title: 'Inspector' }),
  ]);
  const badges = el('div', { id: 'flock-badges' }, [
    el('a', { href: '/new', title: 'Start a swarm: pick a folder and write the goal' }, ['＋ New swarm']),
  ]);
  const goalHeadline = el('span', { id: 'goal-headline' }, ['Loading goal…']);
  const msgBody = el('p', { class: 'sb-msg-body' }, ['Done']);
  const cardTitle = el('div', { class: 'sb-cf-head' }, [el('strong', {}, ['Summary'])]);
  const esText = el('div', { class: 'es-text', 'data-label': 'Conclusion' }, ['Working']);
  const esFile = el('span', { class: 'es-file' }, ['Summary']);
  const pty = el('pre', { id: 'pty-output', class: 'pty-box' }, ['Help']);
  const ptyDiv = el('div', { class: 'pty-box' }, ['All']);
  const tabLabel = el('span', { class: 'swarm-tab-label' }, ['Room']);
  const noI18n = el('span', { 'data-no-i18n': '' }, ['Close']);
  const roomGoalEmpty = el('p', { class: 'sb-room-goal' }, ['No goal recorded.']);
  const roomGoalReal = el('p', { class: 'sb-room-goal' }, ['Done']);
  const leadSelect = el('select', { id: 'lead' }, [el('option', { value: 'opus' }, ['All'])]);
  const intentSelect = el('select', { name: 'intent' }, [el('option', { value: 'request' }, ['request'])]);
  const labelWrap = el('label', {}, ['Swarm goal', el('input', { placeholder: 'Search swarms' })]);
  doc.body.append(hudActions, badges, goalHeadline, msgBody, cardTitle, esText, esFile, pty, ptyDiv, tabLabel, noI18n, roomGoalEmpty, roomGoalReal, leadSelect, intentSelect, labelWrap);

  const { env, map, events, drawn, MockCanvas2D, observers } = makeEnv(doc, { lang: 'en' });
  const handle = installI18n(env);

  // Placed inside .hud-actions on /, never inside #flock-badges.
  assert.ok(hudActions.contains(handle.button));
  assert.ok(!badges.contains(handle.button));
  assert.equal(handle.button.className, 'hud-panel hud-btn');
  assert.equal(handle.button.textContent, 'EN');
  assert.equal(doc.documentElement.lang, 'en');

  // Switch to RU.
  handle.button.click();
  assert.equal(handle.getLang(), 'ru');
  assert.equal(map.get(LANG_STORAGE_KEY), 'ru');
  assert.equal(doc.documentElement.lang, 'ru');
  assert.equal(doc.title, 'Starling: живой рой');
  assert.equal(events.at(-1)?.type, 'starling:lang');
  assert.equal(events.at(-1)?.detail?.lang, 'ru');

  // UI chrome translated, including data-label on .es-text and initial goal placeholder.
  assert.equal(hudActions.querySelector('#open-inspector').getAttribute('title'), 'Инспектор');
  assert.equal(goalHeadline.textContent, 'Загрузка цели…');
  assert.equal(esText.getAttribute('data-label'), 'Вывод');
  assert.equal(labelWrap.childNodes[0].nodeValue, 'Цель роя');
  assert.equal(labelWrap.querySelector('input').getAttribute('placeholder'), 'Поиск роёв');
  assert.equal(roomGoalEmpty.textContent, 'Цель не записана.');
  assert.equal(intentSelect.childNodes[0].textContent, 'запрос');

  // User/agent prose MUST remain untouched.
  assert.equal(msgBody.textContent, 'Done');
  assert.equal(cardTitle.textContent, 'Summary');
  assert.equal(esText.textContent, 'Working');
  assert.equal(esFile.textContent, 'Summary');
  assert.equal(pty.textContent, 'Help');
  assert.equal(ptyDiv.textContent, 'All');
  assert.equal(tabLabel.textContent, 'Room');
  assert.equal(noI18n.textContent, 'Close');
  assert.equal(roomGoalReal.textContent, 'Done');
  assert.equal(leadSelect.childNodes[0].textContent, 'All');

  // Goal updated dynamically to a word matching WORDS ("Done") must stay untouched via MutationObserver.
  goalHeadline.textContent = 'Done';
  observers[0].emit([{ type: 'childList', target: goalHeadline, addedNodes: goalHeadline.childNodes }]);
  assert.equal(goalHeadline.textContent, 'Done');

  // New UI node added dynamically in RU mode gets translated automatically.
  const latePill = el('span', { title: 'Room record' }, ['To do']);
  doc.body.append(latePill);
  observers[0].emit([{ type: 'childList', target: doc.body, addedNodes: [latePill] }]);
  assert.equal(latePill.textContent, 'К работе');
  assert.equal(latePill.getAttribute('title'), 'Запись комнаты');

  // Canvas draws chrome in RU and card prose in EN.
  const ctx = new MockCanvas2D();
  ctx.font = '600 11.5px sans-serif';
  ctx.fillText('Review', 0, 0);
  ctx.font = '600 12.5px sans-serif';
  ctx.fillText('Review', 0, 0);
  assert.equal(drawn[0].text, 'Проверка');
  assert.equal(drawn[1].text, 'Review');

  // Canvas ellipsizeSingleLine convergence: shrinking English prefix shrinks measured Russian width cleanly.
  ctx.font = '500 11.5px sans-serif';
  let ell = "The lead's first task appears in To do";
  const maxW = 140;
  while (ell.length > 4 && ctx.measureText(`${ell}…`).width > maxW) ell = ell.slice(0, -1).trimEnd();
  ctx.fillText(`${ell}…`, 0, 0);
  const lastDrawn = drawn.at(-1).text;
  assert.ok(lastDrawn.startsWith('Первая задача'), `expected Russian truncated label, got ${lastDrawn}`);
  assert.ok(lastDrawn.length * 6 <= maxW, `expected measured Russian width <= ${maxW}, got ${lastDrawn.length * 6}`);

  // Toggle back to EN: restores exact English DOM and title.
  handle.button.click();
  assert.equal(doc.title, 'Starling Live Swarm');
  assert.equal(esText.getAttribute('data-label'), 'Conclusion');
  assert.equal(latePill.textContent, 'To do');
  assert.equal(latePill.getAttribute('title'), 'Room record');
  assert.equal(goalHeadline.textContent, 'Done');

  handle.cleanup();
  assert.equal(observers[0].disconnected, true);
  assert.ok(!hudActions.contains(handle.button));
});

test('/new slot, empty body null-safety, throwing storage, and idempotent Canvas cleanup', () => {
  // 1. [data-lang-switch] replacement on /new
  const { doc: docNew, el } = makeMiniDom({ title: 'Starling: new swarm' });
  const slot = el('span', { 'data-lang-switch': '' });
  const p = el('p', {}, [el('a', { href: '/' }, ['← To the board']), ' ', slot]);
  docNew.body.append(p);
  const { env: envNew } = makeEnv(docNew, { navLang: 'ru-RU', throwingStorage: true });
  const hNew = installI18n(envNew);
  assert.equal(hNew.getLang(), 'ru');
  assert.equal(docNew.title, 'Starling: новый рой');
  assert.ok(p.contains(hNew.button));
  assert.ok(!p.contains(slot));
  hNew.cleanup();

  // 1b. Undefined navigator + throwing storage safely defaults to 'en' and inserts before <script>.
  const { doc: docScript, el: elScript } = makeMiniDom({ title: 'Starling Live Swarm' });
  const scriptEl = elScript('script', { src: '/ui/i18n.mjs' });
  docScript.body.append(scriptEl);
  docScript.body.insertBefore = (node, ref) => {
    const idx = docScript.body.childNodes.indexOf(ref);
    node.parentElement = docScript.body;
    docScript.body.childNodes.splice(idx < 0 ? 0 : idx, 0, node);
  };
  const { env: envNoNav } = makeEnv(docScript, { throwingStorage: true });
  delete envNoNav.nav;
  const hNoNav = installI18n({ ...envNoNav, win: { ...envNoNav.win, navigator: undefined } });
  assert.equal(hNoNav.getLang(), 'en');
  assert.ok(docScript.body.childNodes.indexOf(hNoNav.button) < docScript.body.childNodes.indexOf(scriptEl));
  hNoNav.cleanup();

  // 2. Empty body does not throw
  const { doc: emptyDoc } = makeMiniDom();
  const { env: envEmpty, MockCanvas2D } = makeEnv(emptyDoc);
  const origFill = MockCanvas2D.prototype.fillText;
  const h1 = installI18n(envEmpty);
  const h2 = installI18n(envEmpty);
  assert.ok(emptyDoc.body.contains(h1.button));
  h2.cleanup();
  assert.equal(MockCanvas2D.prototype.fillText, origFill);
  h1.cleanup();
});
