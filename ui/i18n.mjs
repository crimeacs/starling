// Board language switch (EN / RU). It translates the board's own labels in place and leaves the board's code alone:
// a whole text node or a title/placeholder/aria-label that matches the dictionary is swapped, anything else stays.
// What agents and people wrote (goals, cards, summaries) is not in the dictionary, so it is never touched.
const WORDS = {
  // lanes and progress
  'To do': 'К работе', 'Doing': 'В работе', 'Review': 'Проверка', 'Done': 'Готово', 'Help': 'Помощь', 'Judge': 'Судья',
  'Ended': 'Завершён', 'Unverified': 'Не проверено', 'Verified': 'Проверено', 'Needs rework': 'Нужна доработка',
  'Summary': 'Итог', 'More': 'Ещё', 'Show more': 'Показать больше', 'Show the whole summary': 'Показать итог целиком',
  'End summary': 'Итог роя', 'Conclusion': 'Вывод', 'What it means': 'Что это значит', 'Why it holds': 'Почему верно',
  'Do next': 'Что дальше', 'Nothing: it is done.': 'Ничего: всё готово.', 'What the ended board shows': 'Что показывает завершённая доска',
  // tabs and swarms
  'Find': 'Найти', 'Find swarms': 'Найти рои', 'Search swarms': 'Поиск роёв', 'Find and reorder swarms': 'Найти и упорядочить рои',
  'Archived tabs': 'Архив вкладок', 'No archived tabs': 'В архиве пусто', 'Hide tab': 'Скрыть вкладку', 'Close tab': 'Закрыть вкладку',
  'Swarm tabs': 'Вкладки роёв', 'Open swarms': 'Открытые рои', 'Close swarm menu': 'Закрыть меню роя', 'Dismiss tab notice': 'Скрыть уведомление',
  '＋ New swarm': '＋ Новый рой', 'Start a swarm: pick a folder and write the goal': 'Запустить рой: выберите папку и напишите цель',
  'Swarm goal': 'Цель роя', 'Swarm goal details': 'Подробности цели', 'Save goal': 'Сохранить цель', 'Stop goal': 'Остановить цель',
  'Stop goal?': 'Остановить цель?', 'Cancel': 'Отмена', 'Undo': 'Вернуть', 'Close': 'Закрыть', 'Refresh': 'Обновить', 'Share': 'Поделиться',
  'Starling Live Swarm': 'Starling: живой рой', 'Project room': 'Комната проекта', 'Room': 'Комната',
  'Synced with PROJECT_ROOM.md': 'Совпадает с PROJECT_ROOM.md',
  // agents
  'Agents': 'Агенты', 'Add agent': 'Добавить агента', 'Spawn:': 'Запустить:', 'Spawn a new collaborator': 'Запустить нового агента',
  'Add a Claude collaborator': 'Добавить агента Claude', 'Add a Codex collaborator': 'Добавить агента Codex',
  'Add an Antigravity collaborator': 'Добавить агента Antigravity', 'Model for a new collaborator': 'Модель нового агента',
  'Outer agents': 'Внешние агенты', 'Selected agent': 'Выбранный агент', 'Inspect this agent': 'Открыть этого агента',
  'Agents by state': 'Агенты по состоянию', 'Bird states': 'Состояния птиц', 'Stalled birds': 'Застрявшие птицы',
  'Waiting for the lead': 'Ждут ведущего', 'Filter by harness': 'Фильтр по программе', 'All': 'Все',
  'Listening': 'Слушает', 'Working': 'Работает', 'Reviewing': 'Проверяет', 'Stalled': 'Застрял', 'Asks you': 'Спрашивает вас',
  'Autonomous': 'Автономно', 'Fledglings': 'Птенцы', 'Kill': 'Остановить', 'Disconnect': 'Отключить',
  'Current task': 'Текущая задача', 'No task reported.': 'Задача не указана.', 'First action': 'Первое действие',
  'Native session': 'Родная сессия', 'Open native session': 'Открыть родную сессию', 'Observed just now': 'Замечен только что',
  'Native children are not exposed by this snapshot.': 'Этот снимок не показывает дочерних агентов.',
  // inspector and conversation
  'Inspector': 'Инспектор', 'Open inspector': 'Открыть инспектор', 'Close inspector': 'Закрыть инспектор', 'Inspector views': 'Разделы инспектора',
  'Conversation': 'Переписка', 'Activity': 'Активность', 'Thread': 'Ветка', 'Intent': 'Тип', 'Reply': 'Ответить', 'Send message': 'Отправить',
  'Broadcast open request': 'Запрос всем', 'Filter conversation by thread': 'Фильтр переписки по ветке', 'Approve (y)': 'Принять (y)',
  'Whom to ask': 'Кого спросить', 'optional': 'необязательно', 'none': 'нет', 'request': 'запрос', 'inform': 'сообщение', 'ack': 'принято',
  'operator (external)': 'оператор (снаружи)',
  // the "New swarm" page
  'There is no such folder. Pick the project folder.': 'Такой папки нет. Выберите папку проекта.',
  'Write what the result should be.': 'Напишите, что должно получиться.',
  'Unknown lead model.': 'Неизвестная модель ведущего.',
  'Pick the project folder and write what the result should be. The agents start on their own.': 'Выберите папку проекта и напишите, что должно получиться. Агенты начнут работу сами.',
  'Project folder': 'Папка проекта',
  'Browse…': 'Обзор…',
  'What the result should be': 'Что должно получиться',
  'For example: add a dark theme with a switch, the choice is saved, the tests pass.': 'Например: добавить тёмную тему с переключателем, настройка сохраняется, тесты проходят.',
  'Write the result and how to check it. The lead agent splits the work into tasks itself.': 'Напишите результат и как его проверить. Ведущий агент сам разделит работу на задачи.',
  'Lead model': 'Модель ведущего',
  'Add an Antigravity agent': 'Добавить агента Antigravity',
  '(a new conversation appears in the Antigravity app)': '(в приложении Antigravity появится новый разговор)',
  'I trust this folder': 'Я доверяю этой папке',
  '(Claude Code may run its settings and hooks; needed once for a new folder)': '(Claude Code сможет выполнять её настройки и хуки; нужно один раз для новой папки)',
  'Start the swarm': 'Запустить рой',
  '← To the board': '← К доске',
  'Find the folder window: it may have opened behind the browser.': 'Откройте окно выбора папки: оно могло появиться за браузером.',
  'Starting the lead and the agents. This takes about a minute…': 'Запускаю ведущего и агентов. Это занимает около минуты…',
  'The swarm is running. Opening the board…': 'Рой запущен. Открываю доску…',
  'New swarm': 'Новый рой',
  // card hover
  'Update time unavailable': 'Время обновления неизвестно', 'Source unavailable': 'Источник неизвестен', 'Not started': 'Не начато',
  'Live': 'Сейчас', 'Missing on disk!': 'Нет на диске!', 'Unclaimed': 'Никто не взял', 'Room receipt': 'Запись комнаты',
  'Room record': 'Запись комнаты', 'Asking for input — needs reply': 'Ждёт ответа на вопрос',
  'Changes requested — issue found': 'Нужны правки: найдена проблема', 'In handoff — awaiting review': 'Передано: ждёт проверки',
  'Independently verified': 'Проверено независимо',
  // tokens and capacity
  'Tokens': 'Токены', 'Generated': 'Создано', 'Coding': 'Код', 'Reading': 'Чтение', 'Testing': 'Тесты', 'Communication': 'Общение',
  'Weekly capacity': 'Недельный лимит', 'Grounded': 'Обосновано',
  'Every model call of these agents and their subagents, cache re-reads included': 'Все вызовы моделей этих агентов и их субагентов, включая повторное чтение из кэша',
  'Share of the tokens the model generated (output), without context re-read from cache': 'Доля токенов, которые модель создала (вывод), без повторного чтения контекста из кэша',
  // replay and stage
  'Replay': 'Повтор', 'Replay (Space)': 'Повтор (пробел)', 'Step back': 'Шаг назад', 'Step back (←)': 'Шаг назад (←)',
  'Step forward': 'Шаг вперёд', 'Step forward (→)': 'Шаг вперёд (→)', 'Back to live': 'К живому виду', 'Progress over time': 'Прогресс во времени',
  'Murmuration': 'Мурмурация', 'Murmuration on. Click to turn off (M)': 'Мурмурация включена. Нажмите, чтобы выключить (M)',
  'Murmuration off. Click to turn on (M)': 'Мурмурация выключена. Нажмите, чтобы включить (M)',
  'Starling flock: each bird is an agent session, gathered around the shared board': 'Стая Starling: каждая птица — сессия агента у общей доски',
  'Run verification suites': 'Запустить проверки', 'Help Board and AI Control': 'Справка по доске и управлению',
  'Swarm Maintainer (@warden)': 'Смотритель роя (@warden)',
  'Runs automatically before goal completion · verified code PRs queue locally until the Starling git remote is set.':
    'Запускается сам перед завершением цели · проверенные PR ждут локально, пока не задан git-адрес Starling.',
  'From what birds did: threads, files git flight committed, findings, verdicts. Never titles.':
    'По делам птиц: ветки, закоммиченные файлы, находки, вердикты. Не по заголовкам.',
};

// Labels with numbers and names in them. First match wins.
const cards = text => text.replaceAll('closed unverified', 'закрыто без проверки').replaceAll('never started', 'не начато');
const PATTERNS = [
  [/^(\d+)m worked$/, '$1 мин работы'],
  [/^(\d+) min worked · (\S+) tokens$/, '$1 мин работы · $2 токенов'],
  [/^(\S+) tokens$/, '$1 токенов'],
  [/^(\d+) of (\d+) not verified$/, '$1 из $2 не проверено'],
  [/^(\d+)% verified$/, '$1% проверено'],
  [/^Ended · (.+)$/, (m, rest) => `Завершён · ${rest.replace(/(\d+) of (\d+) verified/, '$1 из $2 проверено')
    .replace(/(\d+) closed unverified/, '$1 закрыто без проверки').replace(/(\d+) closed unstarted/, '$1 закрыто без начала')}`],
  [/^(?:⚠️ )?Stalled · (\d+)m$/, '⚠ Застой · $1 мин'],
  [/^(.+) · Stalled$/, '$1 · застрял'],
  [/^Cards (\d+)$/, 'Карточки $1'],
  [/^Archived \((\d+)\)$/, 'Архив ($1)'],
  [/^Whom to ask \((\d+)\)$/, 'Кого спросить ($1)'],
  [/^(Listening|Working|Reviewing|Stalled) (\d+)$/, (m, state, n) => `${WORDS[state]} ${n}`],
  [/^written by (@\S+)$/, 'написал $1'],
  [/^Lead (@\S+) · Integrator (@\S+)$/, 'Ведущий $1 · Сборщик $2'],
  [/^Lead and integrator (@\S+)$/, 'Ведущий и сборщик $1'],
  [/^Swarm Goal · Lead (@\S+) · Integrator (@\S+) · (\d+)m worked$/, 'Цель роя · Ведущий $1 · Сборщик $2 · $3 мин работы'],
  [/^Swarm Maintainer · (@\S+)$/, 'Смотритель роя · $1'],
  [/^model (.+)$/, 'модель $1'],
  [/^Model: (.+)$/, 'Модель: $1'],
  [/^Message (.+)$/, 'Сообщение для $1'],
  [/^Show only (#\S+)$/, 'Показать только $1'],
  [/^(\d+) outer agents ·$/, 'внешних агентов: $1 ·'],
  [/^Not verified, (\d+) of (\d+) cards?: (.*)$/, (m, n, all, rest) => `Не проверено, ${n} из ${all} карточек: ${cards(rest)}`],
  [/^no commit (\w+) in this repository$/, 'коммита $1 нет в этом репозитории'],
  [/^commit (\w+): this citation does not resolve$/, 'коммит $1: ссылка не находится'],
  [/^routed to (.+) \(no acknowledgement observed\)$/, 'отправлено: $1 (подтверждения не было)'],
  [/^From (.+) · (\d+)m ago$/, 'Источник: $1 · $2 мин назад'],
  [/^Close (.+) tab$/, 'Закрыть вкладку «$1»'],
  // card hover: its lines are joined with " · ", and each part is looked up on its own (see toRussian)
  [/^(\W*)Idle now \(no agent active\)$/, '$1Сейчас простой (нет активного агента)'],
  [/^(\W*)Stale \((\S+) idle$/, '$1Устарело (простой $2'],
  [/^no agent active\)$/, 'нет активного агента)'],
  [/^(\W*)Live now([^·]*)$/, '$1Работает сейчас$2'],
  [/^(\W*)Recorded$/, '$1Записано'],
  [/^(Updated|Room edited) just now$/, (m, what) => `${what === 'Updated' ? 'Обновлено' : 'Комната изменена'} только что`],
  [/^(Updated|Room edited) (\S+) ago$/, (m, what, age) => `${what === 'Updated' ? 'Обновлено' : 'Комната изменена'} ${age} назад`],
  [/^Owner: ([^·]+)$/, 'Владелец: $1'],
  [/^Judged: ([^·]+)$/, 'Судья: $1'],
  [/^Verified by: ([^·]+)$/, 'Проверил: $1'],
  [/^Reviewer: ([^·]+)$/, 'Проверяющий: $1'],
  [/^Deliverable: ([^·]+)$/, 'Результат: $1'],
  [/^Disk ✓(.*)$/, (m, rest) => `На диске ✓${rest.replace('just now', 'только что').replace(' ago', ' назад')}`],
  [/^From (@\S+)$/, 'От $1'],
  [/^Sent to ([^·]+)$/, 'Отправлено: $1'],
  [/^assigned to ([^·]+)$/, 'назначено: $1'],
  [/^(@\S+)'s current task$/, 'текущая задача $1'],
  [/^(\d+) counterfactuals?$/, 'контрпроверок: $1'],
  [/^Swarm in (\S+)$/, 'Рой в $1'],
  [/^The board does not answer: (.*)$/, 'Доска не отвечает: $1'],
  [/^From (.+) · just now$/, 'Источник: $1 · только что'],
  [/^(.+) — (\d+) collaborators?(.*)\nClick to filter board & flock to (.+)$/s,
    (m, name, n, rest, to) => `${name} — агентов: ${n}${rest.replace('Model:', 'Модель:')}\nНажмите, чтобы показать на доске и в стае только ${to}`],
  [/^Coding (\d+%), Reading (\d+%), Testing (\d+%), Communication (\d+%)$/, 'Код $1, Чтение $2, Тесты $3, Общение $4'],
  [/^(\S+) generated · (\d+%) re-read from cache · (\d+) model calls?$/, 'создано $1 · $2 перечитано из кэша · вызовов модели: $3'],
  [/^(\d+) swarms learned · (\d+) open PRs · (\d+) queued PRs$/, 'изучено роёв: $1 · открытых PR: $2 · PR в очереди: $3'],
  [/^AMS · Ended$/, 'AMS · завершён'],
  [/^(\S+) · (Flash Workhorse|Workhorse|Fast|Visual|Advisor \(heavy quota\))$/, (m, model, role) => `${model} · ${
    { 'Flash Workhorse': 'быстрая рабочая', Workhorse: 'рабочая', Fast: 'быстрая', Visual: 'визуальная' }[role] || 'советник (большой расход)'}`],
  [/^(\d+%) of weekly limit left · 5-hour window (\d+%) left · Resets (.+?) · From (.+) · (.+)$/,
    'Осталось $1 недельного лимита · в 5-часовом окне $2 · сброс: $3 · источник: $4 · $5'],
];

const KEY = 'starling-lang';
let lang = localStorage.getItem(KEY) || (navigator.language.startsWith('ru') ? 'ru' : 'en');
const ATTRS = ['title', 'placeholder', 'aria-label'];
const texts = new WeakMap(); // text node -> { en, ru }
const attrs = new WeakMap(); // element -> { [attribute]: { en, ru } }

function toRussian(text) {
  const core = text.trim();
  if (!core) return null;
  let ru = phrase(core);
  if (ru === null && core.includes(' · ')) {
    // A line of several labels: each part on its own.
    const parts = core.split(' · ');
    const translated = parts.map(part => phrase(part) ?? part);
    if (translated.some((part, i) => part !== parts[i])) ru = translated.join(' · ');
  }
  return ru === null ? null : text.replace(core, () => ru);
}

function phrase(core) {
  if (WORDS[core] !== undefined) return WORDS[core];
  // The stage cuts a long line with "…" before it draws it: a cut label is cut the same way in Russian.
  if (core.length > 6 && core.endsWith('…')) {
    const whole = Object.keys(WORDS).find(key => key.startsWith(core.slice(0, -1)));
    if (whole) return `${WORDS[whole].slice(0, core.length - 1)}…`;
  }
  const hit = PATTERNS.find(([pattern]) => pattern.test(core));
  return hit ? core.replace(hit[0], hit[1]) : null;
}

// One value, in the chosen language. `seen` remembers the English original, so the switch back needs no reload.
function shown(seen, value) {
  if (!seen || (value !== seen.en && value !== seen.ru)) seen = { en: value, ru: toRussian(value) };
  return [seen, lang === 'ru' && seen.ru !== null ? seen.ru : seen.en];
}

function visit(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    if (node.parentElement?.closest('script,style,textarea,[contenteditable]')) return;
    const [seen, value] = shown(texts.get(node), node.nodeValue);
    texts.set(node, seen);
    if (node.nodeValue !== value) node.nodeValue = value;
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  visitAttributes(node);
  for (const child of node.childNodes) visit(child);
}

function visitAttributes(node) {
  const known = attrs.get(node) || {};
  for (const name of ATTRS) {
    if (!node.hasAttribute(name)) continue;
    const [seen, value] = shown(known[name], node.getAttribute(name));
    known[name] = seen;
    if (node.getAttribute(name) !== value) node.setAttribute(name, value);
  }
  attrs.set(node, known);
}

// The flock stage draws its labels on a canvas, where there are no text nodes: translate them as they are drawn.
for (const name of ['fillText', 'measureText']) {
  const draw = CanvasRenderingContext2D.prototype[name];
  CanvasRenderingContext2D.prototype[name] = function (text, ...rest) {
    return draw.call(this, (lang === 'ru' && typeof text === 'string' && toRussian(text)) || text, ...rest);
  };
}

const button = document.createElement('button');
button.type = 'button';
button.style.cssText = 'font:inherit;color:inherit;background:none;border:0;border-left:1px solid var(--edge);padding:0 0 0 10px;cursor:pointer';
const label = () => {
  button.textContent = lang === 'ru' ? 'RU' : 'EN';
  button.title = lang === 'ru' ? 'Switch the board to English' : 'Показать доску по-русски';
  document.documentElement.lang = lang;
};
button.addEventListener('click', () => {
  lang = lang === 'ru' ? 'en' : 'ru';
  localStorage.setItem(KEY, lang);
  label();
  visit(document.body);
});
label();
(document.querySelector('[data-lang-switch], a[href="/new"]') || document.body.lastElementChild).after(button);

visit(document.body);
new MutationObserver(records => {
  for (const record of records) {
    if (record.target === button || button.contains(record.target)) continue;
    if (record.type === 'childList') record.addedNodes.forEach(visit);
    else if (record.type === 'attributes') visitAttributes(record.target);
    else visit(record.target);
  }
}).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
