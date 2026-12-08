// Client of the board's "New swarm" page (bridge/new-swarm.mjs).
const token = document.querySelector('meta[name="starling-token"]').content;
const $ = id => document.getElementById(id);
const status = (text, bad = false) => { $('status').textContent = text; $('status').classList.toggle('bad', bad); };
const post = async (path, body = {}) => (await fetch(path, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-starling-token': token },
  body: JSON.stringify(body),
})).json();

$('dir').value = localStorage.getItem('starling-new-swarm-dir') || '';

$('pick').addEventListener('click', async () => {
  $('pick').disabled = true;
  status('Откройте окно выбора папки: оно могло появиться за браузером.');
  try {
    const answer = await post('/api/pick-folder');
    if (answer.ok && answer.path) $('dir').value = answer.path;
    status(answer.ok ? '' : answer.error, !answer.ok);
  } catch (err) {
    status(`Доска не отвечает: ${err.message}`, true);
  }
  $('pick').disabled = false;
});

$('new-swarm').addEventListener('submit', async event => {
  event.preventDefault();
  $('go').disabled = true;
  status('Запускаю ведущего и агентов. Это занимает около минуты…');
  try {
    const answer = await post('/api/new-swarm', {
      dir: $('dir').value, goal: $('goal').value, leadModel: $('lead').value,
      antigravity: $('agy').checked, trust: $('trust').checked,
    });
    if (answer.ok) {
      localStorage.setItem('starling-new-swarm-dir', $('dir').value);
      status('Рой запущен. Открываю доску…');
      location.href = answer.url;
      return;
    }
    status(answer.error, true);
  } catch (err) {
    status(`Доска не отвечает: ${err.message}`, true);
  }
  $('go').disabled = false;
});
