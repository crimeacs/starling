// Board language switch (EN / RU). It translates the board's own labels in place and leaves user/agent prose alone:
// only UI chrome text nodes and attributes (title/placeholder/aria-label/data-label) outside prose containers are
// swapped, and canvas text is guarded by role/font so card titles and task bodies are never altered.

export const LANG_STORAGE_KEY = 'starling-lang';
export const ATTRS = Object.freeze(['title', 'placeholder', 'aria-label', 'data-label']);

const PROSE_SKIP_SELECTOR = [
  'script',
  'style',
  'textarea',
  '[contenteditable]',
  'pre',
  'code',
  'kbd',
  'samp',
  '#goal-criteria',
  '#pty-output',
  '.pty-box',
  '.goal-text',
  '.sb-msg-body',
  '.sb-req-body',
  '.sb-row-task',
  '.sb-task-out code',
  '.sb-kid-head strong',
  '.sb-kid-sum',
  '.sb-name',
  '.sb-bird-name',
  '.sb-provider',
  '.sb-panelv-raw',
  '.sb-panelv-who',
  '.sb-council-list strong',
  '.sb-hb-text',
  '.sb-mt-subj',
  '.sb-mt-link',
  '.sb-mt-ref',
  '.sb-mt-err',
  '.sb-cf-head strong',
  '.sb-cf-archive ul',
  '.es-text',
  '.es-file',
  '.es-next',
  '.swarm-tab-label',
  '#lead option',
  '[data-i18n-skip]',
  '[data-no-i18n]',
].join(',');

// Elements whose initial placeholder text is UI chrome, but once populated become user/agent prose.
const PLACEHOLDER_ONLY_PROSE = Object.freeze({
  '#goal-headline': 'Loading goal…',
  '.sb-task-text': 'No task reported.',
  '.sb-hero-status': 'No further status evidence.',
  '.sb-room-goal': 'No goal recorded.',
});

export const WORDS = Object.freeze({
  // lanes and progress
  'To do': 'К работе',
  'Doing': 'В работе',
  'Review': 'Проверка',
  'Done': 'Готово',
  'Done ✓': 'Готово ✓',
  'Help': 'Помощь',
  'Judge': 'Судья',
  'Closed': 'Закрыто',
  'Closed · unverified': 'Закрыто · не проверено',
  'Closed · not started': 'Закрыто · не начато',
  'Ended': 'Завершён',
  'Ended board': 'Завершённая доска',
  'Finished': 'Выполнено',
  'Unverified': 'Не проверено',
  'Verified': 'Проверено',
  'Needs rework': 'Нужна доработка',
  'No tasks yet': 'Задач пока нет',
  "The lead's first task appears in To do": 'Первая задача ведущего появится в «К работе»',
  'No board cards': 'Нет карточек на доске',
  'No goal recorded.': 'Цель не записана.',
  'Explore': 'Поиск',
  'Prove': 'Доказательство',
  'Backtrack': 'Откат',
  'Build': 'Сборка',
  'Overall Swarm Progress': 'Общий прогресс роя',
  'Final Verification': 'Итоговая проверка',
  'Verified Complete': 'Проверено и готово',
  'Waiting in the swarm': 'Ждут в рое',
  'Help (Unassigned To do)': 'Помощь (свободные «К работе»)',
  'Combined check due': 'Нужна общая проверка',
  'Summary': 'Итог',
  'More': 'Ещё',
  'Less': 'Меньше',
  'Show more': 'Показать больше',
  'Show less': 'Скрыть',
  'Show all': 'Показать все',
  'Show the whole summary': 'Показать итог целиком',
  'Show less of the summary': 'Свернуть итог',
  'Fewer threads': 'Свернуть ветки',
  'End summary': 'Итог роя',
  'Conclusion': 'Вывод',
  'What it means': 'Что это значит',
  'Why it holds': 'Почему верно',
  'Do next': 'Что дальше',
  'Nothing: it is done.': 'Ничего: всё готово.',
  'What the ended board shows': 'Что показывает завершённая доска',
  'Copy path': 'Копировать путь',
  'Copied': 'Скопировано',
  'Copy the path of the delivered file': 'Скопировать путь к итоговому файлу',
  'A count in the text that Starling cannot stand behind': 'Число в тексте, которое Starling не может подтвердить',
  // tabs and swarms
  'Find': 'Найти',
  'Find swarms': 'Найти рои',
  'Search swarms': 'Поиск роёв',
  'Search by name, goal, lead or file': 'Название, цель, ведущий или файл',
  'Filter swarms': 'Фильтр роёв',
  'Needs attention': 'Требуют внимания',
  'Waiting for you': 'Ждёт вас',
  'Waiting for lead': 'Ждёт ведущего',
  'Quiet': 'Затишье',
  'Current': 'Текущий',
  'Archived': 'В архиве',
  'verified': 'проверено',
  'No swarms need attention': 'Ни один рой не требует внимания',
  'Navigate': 'Выбор',
  'Find swarms (⌘/Ctrl K)': 'Найти рои (⌘/Ctrl K)',
  'Find and reorder swarms': 'Найти и упорядочить рои',
  'Archived tabs': 'Архив вкладок',
  'No archived tabs': 'В архиве пусто',
  'No matching swarms': 'Подходящих роёв нет',
  'No open swarms': 'Нет открытых роёв',
  'Hide tab': 'Скрыть вкладку',
  'Close tab': 'Закрыть вкладку',
  'Restore': 'Вернуть',
  'Unavailable': 'Недоступно',
  'In overflow': 'В списке ещё',
  'Swarm tabs': 'Вкладки роёв',
  'Open swarms': 'Открытые рои',
  'Close swarm menu': 'Закрыть меню роя',
  'Dismiss tab notice': 'Скрыть уведомление',
  '＋ New swarm': '＋ Новый рой',
  'Start a swarm: pick a folder and write the goal': 'Запустить рой: выберите папку и напишите цель',
  'Swarm goal': 'Цель роя',
  'Swarm Goal': 'Цель роя',
  'Swarm goal details': 'Подробности цели',
  'Swarm goal & long-horizon checklist': 'Цель роя и список этапов',
  'Loading goal…': 'Загрузка цели…',
  'Save goal': 'Сохранить цель',
  'Saving…': 'Сохранение…',
  'Goal saved': 'Цель сохранена',
  'Stop goal': 'Остановить цель',
  'Stop goal?': 'Остановить цель?',
  'Cancel': 'Отмена',
  'Undo': 'Вернуть',
  'Close': 'Закрыть',
  'Refresh': 'Обновить',
  'Enter': 'Ввод',
  'Share': 'Доля',
  'Starling Live Swarm': 'Starling: живой рой',
  'Starling: new swarm': 'Starling: новый рой',
  'Project room': 'Комната проекта',
  'Room': 'Комната',
  'Synced with PROJECT_ROOM.md': 'Совпадает с PROJECT_ROOM.md',
  // agents and states
  'Agents': 'Агенты',
  'Add agent': 'Добавить агента',
  'Spawn:': 'Запустить:',
  'Spawn a new collaborator': 'Запустить нового агента',
  'Add a Claude collaborator': 'Добавить агента Claude',
  'Add a Codex collaborator': 'Добавить агента Codex',
  'Add an Antigravity collaborator': 'Добавить агента Antigravity',
  'Model for a new collaborator': 'Модель нового агента',
  'Model: Auto (Workhorse)': 'Модель: авто (рабочая)',
  'Outer agents': 'Внешние агенты',
  'Selected agent': 'Выбранный агент',
  'Inspect this agent': 'Открыть этого агента',
  'Switch agent': 'Переключить агента',
  'Agents by state': 'Агенты по состоянию',
  'Bird states': 'Состояния птиц',
  'Stalled birds': 'Застрявшие птицы',
  'Waiting for the lead': 'Ждут ведущего',
  'Filter by harness': 'Фильтр по программе',
  'Filter agents by state': 'Фильтр агентов по состоянию',
  'Search agents by name, provider or task': 'Поиск агентов по имени, программе или задаче',
  'Search name, provider, task': 'Имя, программа, задача',
  'All': 'Все',
  'Starting': 'Запуск',
  'Listening': 'Слушает',
  'Working': 'Работает',
  'Reviewing': 'Проверяет',
  'Blocked': 'Заблокирован',
  'Inactive': 'Неактивен',
  'Error': 'Ошибка',
  'Disconnected': 'Отключён',
  'Unknown': 'Неизвестно',
  'Stalled': 'Застрял',
  'Asks you': 'Спрашивает вас',
  'Autonomous': 'Автономно',
  'Fledglings': 'Птенцы',
  'Kill': 'Остановить',
  'Disconnect': 'Отключить',
  'Current task': 'Текущая задача',
  'No task reported.': 'Задача не указана.',
  'No further status evidence.': 'Нет дополнительных сведений о статусе.',
  'First action': 'Первое действие',
  'Native session': 'Родная сессия',
  'Open native session': 'Открыть родную сессию',
  'Observed just now': 'Замечен только что',
  'Observation time not supplied': 'Время наблюдения не передано',
  'Native children are not exposed by this snapshot.': 'Этот снимок не показывает дочерних агентов.',
  'No agents match this filter.': 'Нет агентов по этому фильтру.',
  'No outer agents reported.': 'Внешние агенты не найдены.',
  'Select an agent to inspect its work.': 'Выберите агента для просмотра работы.',
  'No room brief or AMS health reported.': 'Нет сводки комнаты или состояния AMS.',
  // inspector, help board, and conversation
  'Inspector': 'Инспектор',
  'Open inspector': 'Открыть инспектор',
  'Close inspector': 'Закрыть инспектор',
  'Inspector views': 'Разделы инспектора',
  'Conversation': 'Переписка',
  'Activity': 'Активность',
  'Thread': 'Ветка',
  'Intent': 'Тип',
  'Reply': 'Ответить',
  'Cancel reply': 'Отменить ответ',
  'Send message': 'Отправить',
  'Broadcast open request': 'Запрос всем',
  'Broadcasting…': 'Отправка всем…',
  'Filter conversation by thread': 'Фильтр переписки по ветке',
  'Approve (y)': 'Принять (y)',
  'Whom to ask': 'Кого спросить',
  'optional': 'необязательно',
  'none': 'нет',
  'request': 'запрос',
  'inform': 'сообщение',
  'ack': 'принято',
  'operator (external)': 'оператор (снаружи)',
  'Open': 'Открыто',
  'Claimed': 'Взято',
  'Agent Help Board': 'Доска взаимопомощи агентов',
  'Agent-to-agent': 'Агент ↔ агент',
  'Takeover': 'Перехват',
  'Stall check': 'Проверка застоя',
  'Auto-judge': 'Авто-судья',
  'Auto-resume': 'Авто-продолжение',
  'Peer help': 'Помощь агента',
  'Lead escalation': 'Передача ведущему',
  'waiting for peer': 'ожидает агента',
  'peer': 'агент',
  'worker': 'исполнитель',
  'Focused card': 'Выбранная карточка',
  'Clear card focus': 'Снять фокус карточки',
  'Not on the board at this point.': 'На этот момент карточки нет на доске.',
  'Cancelled: retired from the board.': 'Отменена: убрана с доски.',
  'Lane not reported.': 'Колонка не указана.',
  'Idea-basin risk: backtrack and propose a new candidate.': 'Риск застревания идеи: откатитесь и предложите новый вариант.',
  'No observed conversation yet.': 'Сообщений пока не зафиксировано.',
  'No messages from this agent in this thread.': 'В этой ветке нет сообщений от этого агента.',
  'Reply unavailable: unverified provenance.': 'Ответ недоступен: источник не подтверждён.',
  // the "New swarm" page
  'There is no such folder. Pick the project folder.': 'Такой папки нет. Выберите папку проекта.',
  'Write what the result should be.': 'Напишите, что должно получиться.',
  'Unknown lead model.': 'Неизвестная модель ведущего.',
  'No folder window on this system: type the folder path.': 'На этой системе нет окна выбора папки: введите путь вручную.',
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
  // card hover and tooltips
  'Update time unavailable': 'Время обновления неизвестно',
  'Source unavailable': 'Источник неизвестен',
  'Not started': 'Не начато',
  'Live': 'Сейчас',
  'Idle': 'Простой',
  'Missing on disk!': 'Нет на диске!',
  'Unclaimed': 'Никто не взял',
  'Room receipt': 'Запись комнаты',
  'Room record': 'Запись комнаты',
  'Asking for input — needs reply': 'Ждёт ответа на вопрос',
  'Changes requested — issue found': 'Нужны правки: найдена проблема',
  'In handoff — awaiting review': 'Передано: ждёт проверки',
  'Independently verified': 'Проверено независимо',
  'Click to inspect': 'Нажмите для просмотра',
  'Click to open #thread in Inspector': 'Нажмите, чтобы открыть #ветку в Инспекторе',
  'Waiting for the human rider': 'Ждёт ответа пользователя',
  'Not reported': 'Нет данных',
  "The five seeds show how much of the harness's weekly limit is left: each filled seed is a fifth. Dashed seeds: the harness has not reported it.":
    'Пять зёрен показывают остаток недельного лимита: каждое заполненное зерно — одна пятая. Пунктир — данных от программы нет.',
  // tokens and capacity
  'Tokens': 'Токены',
  'tokens': 'токены',
  'No tokens': 'Нет токенов',
  'unreported': 'нет данных',
  'Generated': 'Создано',
  'Coding': 'Код',
  'Reading': 'Чтение',
  'Testing': 'Тесты',
  'Communication': 'Общение',
  'Planning': 'План',
  'Other': 'Другое',
  'Subagent tokens': 'Токены дочерних агентов',
  'Weekly capacity': 'Недельный лимит',
  'Grounded': 'Обосновано',
  'Every model call of these agents and their subagents, cache re-reads included': 'Все вызовы моделей этих агентов и их субагентов, включая повторное чтение из кэша',
  'Share of the tokens the model generated (output), without context re-read from cache': 'Доля токенов, которые модель создала (вывод), без повторного чтения контекста из кэша',
  // replay and stage
  'Replay': 'Повтор',
  'Play': 'Пуск',
  'Pause': 'Пауза',
  'Replay from the start': 'Повторить сначала',
  'Replay (Space)': 'Повтор (пробел)',
  'Step back': 'Шаг назад',
  'Step back (←)': 'Шаг назад (←)',
  'Step forward': 'Шаг вперёд',
  'Step forward (→)': 'Шаг вперёд (→)',
  'Back to live': 'К живому виду',
  'Progress over time': 'Прогресс во времени',
  'Murmuration': 'Мурмурация',
  'Murmuration on. Click to turn off (M)': 'Мурмурация включена. Нажмите, чтобы выключить (M)',
  'Murmuration off. Click to turn on (M)': 'Мурмурация выключена. Нажмите, чтобы включить (M)',
  'Starling flock: each bird is an agent session, gathered around the shared board': 'Стая Starling: каждая птица — сессия агента у общей доски',
  'Run verification suites': 'Запустить проверки',
  'Help Board and AI Control': 'Доска помощи и управление ИИ',
  'Swarm Maintainer (@warden)': 'Смотритель роя (@warden)',
  'Runs automatically before goal completion · verified code PRs queue locally until the Starling git remote is set.':
    'Запускается сам перед завершением цели · проверенные PR ждут локально, пока не задан git-адрес Starling.',
  'Runs automatically before goal completion · opens verified code PRs directly on the Starling repo.':
    'Запускается сам перед завершением цели · открывает проверенные PR напрямую в репозитории Starling.',
  'From what birds did: threads, files git flight committed, findings, verdicts. Never titles.':
    'По делам птиц: ветки, закоммиченные файлы, находки, вердикты. Не по заголовкам.',
});

const TOKEN_CAT_RU = Object.freeze({
  Coding: 'Код',
  Review: 'Проверка',
  Reading: 'Чтение',
  Testing: 'Тесты',
  Communication: 'Общение',
  Planning: 'План',
  Other: 'Другое',
});

const ROLE_RU = Object.freeze({
  'Flash Workhorse': 'быстрая рабочая',
  'Workhorse': 'рабочая',
  'Fast': 'быстрая',
  'Visual': 'визуальная',
  'Advisor (heavy quota)': 'советник (большой расход)',
});

const PHASE_RU = Object.freeze({
  Explore: 'изучение',
  Prove: 'доказательство',
  Build: 'сборка',
  Implement: 'реализация',
  Verify: 'проверка',
  Judge: 'оценка',
  Decide: 'решение',
  Backtrack: 'откат',
  Ended: 'завершён',
});

// Explicit list of long stage/UI chrome labels that `ellipsizeSingleLine` may truncate with '…'.
// Restricting truncation matching to known UI chrome avoids mangling truncated user/agent prose.
const STAGE_TRUNC_KEYS = Object.freeze([
  "The lead's first task appears in To do",
  'Click to open #thread in Inspector',
  'Awaiting independent verification',
  'Waiting for the human rider',
  'Swarm goal & long-horizon checklist',
  'Swarm goal details',
  'Waiting for the lead',
  'Closed · not started',
  'Closed · unverified',
  'Show the whole summary',
  'Show less of the summary',
  'Needs rework',
  'Unverified',
  'Listening',
  'Reviewing',
  'Disconnected',
  'Autonomous',
]);

function formatAgeRu(age) {
  return String(age)
    .replace(/^<1m$/, '<1 мин')
    .replace(/^(\d+)m$/, '$1 мин')
    .replace(/^(\d+)h$/, '$1 ч')
    .replace(/^(\d+)d$/, '$1 дн');
}

function formatDurationRu(dur) {
  return String(dur)
    .replace(/(\d+)d/g, '$1 дн')
    .replace(/(\d+)h/g, '$1 ч')
    .replace(/(\d+)m/g, '$1 мин');
}

function formatCardsRu(text) {
  return String(text)
    .replaceAll('closed unverified', 'закрыто без проверки')
    .replaceAll('closed unstarted', 'закрыто без начала')
    .replaceAll('never started', 'не начато');
}

function translateBadgesSummary(rest) {
  return String(rest)
    .replace(/\((\d+) working\)/g, '(работает: $1)')
    .replace(/(\d+) native subagents?/g, 'дочерних агентов: $1')
    .replace('Model:', 'Модель:');
}

// Labels with numbers and names in them. First match wins.
export const PATTERNS = Object.freeze([
  [/^(≥?(?:\d+d\s*)?(?:\d+h\s*)?(?:\d+m)) worked$/, (m, dur) => `${formatDurationRu(dur)} работы`],
  [/^(\d+) min worked · (\S+) tokens$/, '$1 мин работы · $2 токенов'],
  [/^(\S+) tokens$/, '$1 токенов'],
  [/^(\d+) of (\d+) not verified$/, '$1 из $2 не проверено'],
  [/^(\d+) of (\d+) shown$/, 'показано $1 из $2'],
  [/^(\d+)% verified$/, '$1% проверено'],
  [/^(\d+)% left$/, 'осталось $1%'],
  [/^(Ended|Finished) · (.+)$/, (m, head, rest) => `${WORDS[head]} · ${rest
    .replace(/(\d+) of (\d+) verified/, '$1 из $2 проверено')
    .replace(/(\d+) closed unverified/, '$1 закрыто без проверки')
    .replace(/(\d+) closed unstarted/, '$1 закрыто без начала')}`],
  [/^(?:⚠️ )?Stalled · (\S+)$/, (m, age) => `⚠ Застой · ${formatAgeRu(age)}`],
  [/^(.+) · Stalled$/, '$1 · застрял'],
  [/^(.+) · Click to inspect$/, (m, head) => `${phrase(head) || head} · Нажмите для просмотра`],
  [/^Replay (\d+\/\d+)$/, 'Повтор $1'],
  [/^Paused (\d+\/\d+) · (.+) ↩$/, (m, step, target) => `Пауза ${step} · ${WORDS[target] || target} ↩`],
  [/^Live · (\d+) active(?: · (\d+) idle)?$/, (m, a, i) => `Сейчас · активно: ${a}${i ? ` · свободно: ${i}` : ''}`],
  [/^Done · (\d+) free$/, 'Готово · свободно: $1'],
  [/^Idle(?: · (\d+) free)?(?: · (\S+))?$/, (m, f, age) => `Простой${f ? ` · свободно: ${f}` : ''}${age ? ` · ${formatAgeRu(age)}` : ''}`],
  [/^Waiting for (you|lead) · (\S+)$/, (m, who, age) => `${who === 'you' ? 'Ждёт вас' : 'Ждёт ведущего'} · ${formatAgeRu(age)}`],
  [/^Finished\? idle (\S+)$/, (m, age) => `Завершён? простой ${formatAgeRu(age)}`],
  [/^Cards (\d+)$/, 'Карточки $1'],
  [/^Archived \((\d+)\)$/, 'Архив ($1)'],
  [/^Needs attention \((\d+)\)$/, 'Требуют внимания ($1)'],
  [/^More \((\d+)\)$/, 'Ещё ($1)'],
  [/^\+(\d+) more$/, '+$1 ещё'],
  [/^Whom to ask \((\d+)\)$/, 'Кого спросить ($1)'],
  [/^Browse all \((\d+)\)$/, 'Показать всех ($1)'],
  [/^Browse (\d+) of (\d+)$/, 'Показать $1 из $2'],
  [/^Show first (\d+)$/, 'Показать первые $1'],
  [/^Show all (\d+)$/, 'Показать все $1'],
  [/^Show (\d+) older$/, 'Показать ещё $1 старых'],
  [/^Observed (\S+) ago$/, (m, age) => `Замечен ${formatAgeRu(age)} назад`],
  [/^(Listening|Working|Reviewing|Stalled) (\d+)$/, (m, state, n) => `${WORDS[state]} ${n}`],
  [/^written by (@\S+)$/, 'написал $1'],
  [/^Lead (@\S+) · Integrator (@\S+)$/, 'Ведущий $1 · Сборщик $2'],
  [/^Lead and integrator (@\S+)$/, 'Ведущий и сборщик $1'],
  [/^Swarm Goal · Lead (@\S+) · Integrator (@\S+) · (.+?) worked$/,
    (m, l, i, dur) => `Цель роя · Ведущий ${l} · Сборщик ${i} · ${formatDurationRu(dur)} работы`],
  [/^Swarm Maintainer · (@\S+)$/, 'Смотритель роя · $1'],
  [/^model (.+)$/, 'модель $1'],
  [/^Model: (.+)$/, 'Модель: $1'],
  [/^Message (.+)$/, 'Сообщение для $1'],
  [/^Show only (#\S+)$/, 'Показать только $1'],
  [/^(\d+) outer agents ·$/, 'внешних агентов: $1 ·'],
  [/^(\d+) outer agents$/, 'внешних агентов: $1'],
  [/^(\d+) reported native children$/, 'дочерних агентов: $1'],
  [/^(\d+) sub$/, '$1 доч.'],
  [/^Not verified, (\d+) of (\d+) cards?: (.*)$/, (m, n, all, rest) => `Не проверено, ${n} из ${all} карточек: ${formatCardsRu(rest)}`],
  [/^Earlier work not verified: (\d+) cards?$/, 'Ранняя работа не проверена: $1 карт.'],
  [/^no commit (\w+) in this repository$/, 'коммита $1 нет в этом репозитории'],
  [/^commit (\w+): this citation does not resolve$/, 'коммит $1: ссылка не находится'],
  [/^routed to (.+) \(no acknowledgement observed\)$/, 'отправлено: $1 (подтверждения не было)'],
  [/^From (.+) · (\S+) ago$/, (m, src, age) => `Источник: ${src} · ${formatAgeRu(age)} назад`],
  [/^From (.+) · just now$/, 'Источник: $1 · только что'],
  [/^From ([^@·][^·]*)$/, 'Источник: $1'],
  [/^just now$/, 'только что'],
  [/^(\S+) ago$/, (m, age) => `${formatAgeRu(age)} назад`],
  [/^reset time unknown(?:, held until (.+))?$/, (m, until) => `время сброса неизвестно${until ? `, пауза до ${until}` : ''}`],
  [/^Close (.+) tab$/, 'Закрыть вкладку «$1»'],
  [/^Restore (.+) tab$/, 'Вернуть вкладку «$1»'],
  [/^Move (.+) earlier$/, 'Сдвинуть «$1» раньше'],
  [/^Move (.+) later$/, 'Сдвинуть «$1» позже'],
  [/^(\W*)Idle now \(no agent active\)$/, '$1Сейчас простой (нет активного агента)'],
  [/^(\W*)Stale \((\S+) idle$/, (m, pre, age) => `${pre}Устарело (простой ${formatAgeRu(age)}`],
  [/^no agent active\)$/, 'нет активного агента)'],
  [/^(\W*)Live now([^·]*)$/, '$1Работает сейчас$2'],
  [/^(\W*)Recorded$/, '$1Записано'],
  [/^(Updated|Room edited) just now$/, (m, what) => `${what === 'Updated' ? 'Обновлено' : 'Комната изменена'} только что`],
  [/^(Updated|Room edited) (\S+) ago$/, (m, what, age) => `${what === 'Updated' ? 'Обновлено' : 'Комната изменена'} ${formatAgeRu(age)} назад`],
  [/^Owner: ([^·]+)$/, 'Владелец: $1'],
  [/^Judged: ([^·]+)$/, 'Судья: $1'],
  [/^Verified by: ([^·]+)$/, 'Проверил: $1'],
  [/^Reviewer: ([^·]+)$/, 'Проверяющий: $1'],
  [/^Deliverable: ([^·]+)$/, 'Результат: $1'],
  [/^Disk ✓(.*)$/, (m, rest) => `На диске ✓${rest.replace('just now', 'только что').replace(/(\S+) ago/, (_, a) => `${formatAgeRu(a)} назад`)}`],
  [/^From (@\S+)$/, 'От $1'],
  [/^Sent to ([^·]+)$/, 'Отправлено: $1'],
  [/^assigned to ([^·]+)$/, 'назначено: $1'],
  [/^(@\S+)'s current task$/, 'текущая задача $1'],
  [/^(\d+) counterfactuals?$/, 'контрпроверок: $1'],
  [/^Swarm in (\S+)$/, 'Рой в $1'],
  [/^The board does not answer: (.*)$/, 'Доска не отвечает: $1'],
  [/^Waiting on reply(?: from ([^·]+))?$/, (m, who) => `Ждёт ответа${who ? ` от ${who}` : ''}`],
  [/^Changes requested(?: by ([^·]+))?$/, (m, who) => `Нужны правки${who ? ` от ${who}` : ''}`],
  [/^Awaiting independent verification(?: by ([^·]+))?$/, (m, who) => `Ждёт независимой проверки${who ? `: ${who}` : ''}`],
  [/^Rework #(\d+) in progress$/, 'Доработка №$1 в процессе'],
  [/^Idea-basin risk(?: \((\d+) rejections\))?$/, (m, n) => `Риск застревания идеи${n ? ` (отказов: ${n})` : ''}`],
  [/^Rejected(?: by ([^·]+))?$/, (m, who) => `Отклонено${who ? `: ${who}` : ''}`],
  [/^Objection(?: from ([^:]+))?: (.*)$/, (m, who, r) => `Возражение${who ? ` от ${who}` : ''}: ${r}`],
  [/^(.+) — (\d+) collaborators?(.*)\nClick to filter board & flock to (.+)$/s,
    (m, name, n, rest, to) => `${name} — агентов: ${n}${translateBadgesSummary(rest)}\nНажмите, чтобы показать на доске и в стае только ${to}`],
  [/^Coding (\d+%), Reading (\d+%), Testing (\d+%), Communication (\d+%)$/, 'Код $1, Чтение $2, Тесты $3, Общение $4'],
  [/^(Coding|Review|Reading|Testing|Communication|Planning|Other) (\d+%)$/, (m, cat, pct) => `${TOKEN_CAT_RU[cat]} ${pct}`],
  [/^(\S+) generated · (\d+%) re-read from cache · (\d+) model calls?$/, 'создано $1 · $2 перечитано из кэша · вызовов модели: $3'],
  [/^(\d+) swarms learned · (\d+) open PRs? · (\d+) queued PRs?$/, 'изучено роёв: $1 · открытых PR: $2 · PR в очереди: $3'],
  [/^(\d+) PRs? offered$/, 'предложено PR: $1'],
  [/^(\d+) resolved$/, 'решено: $1'],
  [/^(\S+) median claim$/, 'медиана взятия: $1'],
  [/^(\d+) whistleblows?$/, 'сигналов: $1'],
  [/^AMS · (\w+) Phase$/, (m, phase) => `AMS · фаза: ${PHASE_RU[phase] || phase}`],
  [/^AMS · Ended$/, 'AMS · завершён'],
  [/^AMS · (Explore|Prove|Build|Judge|Backtrack)$/, (m, phase) => `AMS · ${WORDS[phase] || phase}`],
  [/^All work done · (.+)$/, 'Вся работа готова · $1'],
  [/^(To do|Doing|Review|Done|Closed) Column$/, (m, lane) => `Колонка «${WORDS[lane] || lane}»`],
  [/^(\W*)Your decision$/, '$1Ваше решение'],
  [/^At risk: (.+)$/, 'Под риском: $1'],
  [/^Coupling (\d+%)$/, 'Связность $1'],
  [/^(\d+) candidates?$/, 'кандидатов: $1'],
  [/^(\d+) outside-judged$/, 'независимых судей: $1'],
  [/^(.+?) · weekly quota$/, '$1 · недельный лимит'],
  [/^(.+?) · (Flash Workhorse|Workhorse|Fast|Visual|Advisor \(heavy quota\))$/,
    (m, model, role) => `${model} · ${ROLE_RU[role]}`],
  [/^Out of (.+?)capacity$/, (m, name) => `Исчерпан лимит${name ? `: ${name.trim()}` : ''}`],
  [/^Weekly limit unreported by (.+)$/, 'Недельный лимит не передан ($1)'],
  [/^Weekly limit reached$/, 'Недельный лимит исчерпан'],
  [/^5-hour limit reached$/, '5-часовой лимит исчерпан'],
  [/^5-hour window (\d+(?:[.,]\d+)?%) left$/, 'в 5-часовом окне $1'],
  [/^(\d+(?:[.,]\d+)?%) of weekly limit left(?: as of (\S+) ago)?$/,
    (m, pct, age) => `Осталось ${pct} недельного лимита${age ? ` (${formatAgeRu(age)} назад)` : ''}`],
  [/^[Rr]esets (.+)$/, 'Сброс: $1'],
]);

function translateTruncatedChrome(core) {
  if (!core.endsWith('…') || core.length < 4) return null;
  const prefix = core.slice(0, -1);
  const whole = STAGE_TRUNC_KEYS.find(key => key.startsWith(prefix) && prefix.length < key.length);
  if (!whole) return null;
  const ru = WORDS[whole] ?? phrase(whole);
  if (!ru) return null;
  const keep = Math.max(1, Math.min(ru.length - 1, Math.floor(ru.length * (prefix.length / whole.length))));
  return `${ru.slice(0, keep).trimEnd()}…`;
}

export function phrase(core, { allowTruncated = true } = {}) {
  if (WORDS[core] !== undefined) return WORDS[core];
  if (allowTruncated) {
    const truncated = translateTruncatedChrome(core);
    if (truncated !== null) return truncated;
  }
  const hit = PATTERNS.find(([pattern]) => pattern.test(core));
  return hit ? core.replace(hit[0], hit[1]) : null;
}

export function toRussian(text, opts) {
  if (typeof text !== 'string') return null;
  const core = text.trim();
  if (!core) return null;
  let ru = phrase(core, opts);
  if (ru === null && core.includes(' · ')) {
    const parts = core.split(' · ');
    const translated = parts.map(part => phrase(part, opts) ?? part);
    if (translated.some((part, i) => part !== parts[i])) ru = translated.join(' · ');
  }
  return ru === null ? null : text.replace(core, () => ru);
}

// Canvas font strings used strictly for user/agent prose headers or body lines.
const CANVAS_TITLE_CHROME_ONLY = /^(?:AMS · .+ Phase|.+ · weekly quota|Overall Swarm Progress|Final Verification|Verified Complete|Waiting in the swarm|Help \(Unassigned To do\)|(?:To do|Doing|Review|Done|Closed) Column|\W*Your decision)$/;
const CANVAS_BODY_CHROME_PREFIX = "The lead's first task appears in To do";
const CANVAS_SEEDS_BODY = "The five seeds show how much of the harness's weekly limit is left: each filled seed is a fifth. Dashed seeds: the harness has not reported it.";

export function translateCanvasText(text, font = '') {
  if (typeof text !== 'string') return null;
  const core = text.trim();
  if (!core) return null;
  const f = String(font || '');
  // titleFont (600 12.5px) draws card titles and bird names; only translate known chrome patterns.
  if (/\b12\.5px\b/.test(f) && /\b600\b/.test(f)) {
    return CANVAS_TITLE_CHROME_ONLY.test(core) ? toRussian(text, { allowTruncated: false }) : null;
  }
  // bodyFont (500 11.5px) draws tooltip bodies; only translate known stage body chrome.
  if (/\b11\.5px\b/.test(f) && /\b500\b/.test(f)) {
    if (core === CANVAS_SEEDS_BODY || core === CANVAS_BODY_CHROME_PREFIX) return toRussian(text);
    if (core.endsWith('…') && CANVAS_BODY_CHROME_PREFIX.startsWith(core.slice(0, -1))) {
      return toRussian(text);
    }
    return null;
  }
  // Card tags on the board stage use 600 9px / 9.5px; never swap card tags as UI labels.
  if (/\b(?:9|9\.5)px\b/.test(f) && /\b600\b/.test(f)) return null;
  return toRussian(text);
}

const ATTR_SKIP_SELECTOR = 'script,style,textarea,[contenteditable],pre,code,kbd,samp,#pty-output,.pty-box,.es-file,.sb-panelv-raw,.sb-kid-head strong,.sb-name,.sb-bird-name,#lead option,[data-i18n-skip],[data-no-i18n]';

export function isProseAttrNode(node, button = null) {
  const el = node?.nodeType === 1 ? node : node?.parentElement;
  if (!el) return false;
  if (button && (el === button || button.contains?.(el))) return true;
  return Boolean(el.closest?.(ATTR_SKIP_SELECTOR));
}

export function isProseNode(node, button = null) {
  const el = node?.nodeType === 1 ? node : node?.parentElement;
  if (!el) return false;
  if (button && (el === button || button.contains?.(el))) return true;
  if (el.closest?.(PROSE_SKIP_SELECTOR)) return true;
  for (const [selector, allowedPlaceholder] of Object.entries(PLACEHOLDER_ONLY_PROSE)) {
    const host = el.closest?.(selector);
    if (host) {
      const raw = String(node?.nodeValue ?? el.textContent ?? '').trim();
      if (raw !== allowedPlaceholder && raw !== WORDS[allowedPlaceholder]) return true;
    }
  }
  return false;
}

function readStoredLang(storage, nav) {
  try {
    const saved = storage?.getItem?.(LANG_STORAGE_KEY);
    if (saved === 'en' || saved === 'ru') return saved;
  } catch {}
  const browserLang = String(nav?.language || '').toLowerCase();
  return browserLang.startsWith('ru') ? 'ru' : 'en';
}

function saveStoredLang(storage, lang) {
  try {
    storage?.setItem?.(LANG_STORAGE_KEY, lang);
  } catch {}
}

const PATCHED_CANVAS = new WeakMap();

/**
 * Installs the EN/RU language toggle, DOM MutationObserver, and Canvas text interceptor.
 * Dependencies default to browser globals and may be injected for deterministic Node tests.
 */
export function installI18n(env = {}) {
  const win = env.win ?? (typeof window !== 'undefined' ? window : globalThis);
  const doc = env.doc ?? (typeof document !== 'undefined' ? document : null);
  if (!doc?.body) return null;
  const storage = env.storage ?? (() => { try { return win.localStorage; } catch { return null; } })();
  const nav = env.nav ?? win.navigator ?? (typeof navigator !== 'undefined' ? navigator : null);
  const Canvas2D = env.Canvas2D ?? win.CanvasRenderingContext2D ?? (typeof CanvasRenderingContext2D !== 'undefined' ? CanvasRenderingContext2D : null);
  const Observer = env.Observer ?? win.MutationObserver ?? (typeof MutationObserver !== 'undefined' ? MutationObserver : null);

  let lang = readStoredLang(storage, nav);
  const texts = new WeakMap();
  const attrs = new WeakMap();
  let titleSeen = null;

  function shown(seen, value) {
    if (!seen || (value !== seen.en && value !== seen.ru)) seen = { en: value, ru: toRussian(value) };
    return [seen, lang === 'ru' && seen.ru !== null ? seen.ru : seen.en];
  }

  function syncTitle() {
    if (typeof doc.title !== 'string') return;
    const [seen, value] = shown(titleSeen, doc.title);
    titleSeen = seen;
    if (doc.title !== value) doc.title = value;
  }

  function visitAttributes(node) {
    if (isProseAttrNode(node, button)) return;
    const known = attrs.get(node) || {};
    for (const name of ATTRS) {
      if (!node.hasAttribute?.(name)) continue;
      const [seen, value] = shown(known[name], node.getAttribute(name));
      known[name] = seen;
      if (node.getAttribute(name) !== value) node.setAttribute(name, value);
    }
    attrs.set(node, known);
  }

  function visit(node) {
    if (!node || node === button) return;
    if (node.nodeType === 3) {
      if (isProseNode(node, button)) return;
      const [seen, value] = shown(texts.get(node), node.nodeValue);
      texts.set(node, seen);
      if (node.nodeValue !== value) node.nodeValue = value;
      return;
    }
    if (node.nodeType !== 1) return;
    visitAttributes(node);
    for (const child of node.childNodes || []) visit(child);
  }

  // Canvas labels are drawn directly on Canvas2D without DOM text nodes.
  let restoreCanvas = null;
  if (Canvas2D?.prototype) {
    const originals = PATCHED_CANVAS.get(Canvas2D.prototype) || {
      fillText: Canvas2D.prototype.fillText,
      measureText: Canvas2D.prototype.measureText,
    };
    PATCHED_CANVAS.set(Canvas2D.prototype, originals);
    for (const name of ['fillText', 'measureText']) {
      const draw = originals[name];
      if (typeof draw !== 'function') continue;
      Canvas2D.prototype[name] = function (text, ...rest) {
        const translated = lang === 'ru' && typeof text === 'string' ? translateCanvasText(text, this.font) : null;
        return draw.call(this, translated || text, ...rest);
      };
    }
    restoreCanvas = () => {
      for (const name of ['fillText', 'measureText']) {
        if (typeof originals[name] === 'function') Canvas2D.prototype[name] = originals[name];
      }
    };
  }

  const button = doc.createElement('button');
  button.type = 'button';
  button.dataset.i18nSwitch = 'true';

  const hudActions = doc.querySelector?.('.hud-actions');
  const explicitSlot = doc.querySelector?.('[data-lang-switch]');
  if (explicitSlot) {
    button.style.cssText = 'font:inherit;color:inherit;background:none;border:0;border-left:1px solid var(--edge);padding:0 0 0 10px;cursor:pointer';
    explicitSlot.replaceWith ? explicitSlot.replaceWith(button) : explicitSlot.after?.(button);
  } else if (hudActions) {
    // Placing the toggle inside top-right .hud-actions keeps bottom-right #flock-badges from colliding with .dock.
    button.className = 'hud-panel hud-btn';
    button.style.cssText = 'font-weight:700;font-size:11.5px;letter-spacing:.03em;width:38px;height:38px';
    hudActions.append?.(button);
  } else {
    const anchor = doc.querySelector?.('a[href="/new"]');
    if (anchor?.classList?.contains?.('hud-panel')) {
      button.className = 'hud-panel hud-btn';
      button.style.cssText = 'font-weight:700;font-size:11.5px;letter-spacing:.03em;width:38px;height:38px';
    } else {
      button.style.cssText = 'font:inherit;color:inherit;background:none;border:0;border-left:1px solid var(--edge);padding:0 0 0 10px;cursor:pointer';
    }
    if (anchor?.after) {
      anchor.after(button);
    } else {
      const firstScript = [...(doc.body.childNodes || [])].find(n => n.nodeType === 1 && n.tagName === 'SCRIPT');
      if (firstScript && typeof doc.body.insertBefore === 'function') doc.body.insertBefore(button, firstScript);
      else doc.body.append?.(button);
    }
  }

  const updateButtonLabel = () => {
    button.textContent = lang === 'ru' ? 'RU' : 'EN';
    button.title = lang === 'ru' ? 'Switch the board to English' : 'Показать доску по-русски';
    button.setAttribute('aria-label', button.title);
    if (doc.documentElement) doc.documentElement.lang = lang;
  };

  const setLang = nextLang => {
    lang = nextLang === 'ru' ? 'ru' : 'en';
    saveStoredLang(storage, lang);
    updateButtonLabel();
    syncTitle();
    visit(doc.body);
    if (typeof win.CustomEvent === 'function' && typeof win.dispatchEvent === 'function') {
      win.dispatchEvent(new win.CustomEvent('starling:lang', { detail: { lang } }));
    }
  };

  button.addEventListener('click', () => setLang(lang === 'ru' ? 'en' : 'ru'));

  updateButtonLabel();
  syncTitle();
  visit(doc.body);

  let observer = null;
  if (Observer) {
    observer = new Observer(records => {
      for (const record of records) {
        if (record.target === button || button.contains?.(record.target)) continue;
        if (record.type === 'childList') record.addedNodes?.forEach?.(visit);
        else if (record.type === 'attributes') visitAttributes(record.target);
        else visit(record.target);
      }
    });
    observer.observe(doc.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }

  return {
    getLang: () => lang,
    setLang,
    button,
    visit,
    cleanup() {
      observer?.disconnect?.();
      restoreCanvas?.();
      button.remove?.();
    },
  };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined' && document.body) {
  installI18n();
}
