// Client of the board's "New swarm" page (bridge/new-swarm.mjs).
const token = document.querySelector('meta[name="starling-token"]')?.content || '';
const $ = id => document.getElementById(id);
const status = (text, bad = false) => { $('status').textContent = text; $('status').classList.toggle('bad', bad); };
const post = async (path, body = {}) => {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-starling-token': token },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  try { return JSON.parse(text); } catch { return { ok: false, error: text || res.statusText || `HTTP ${res.status}` }; }
};

const readSavedDir = () => { try { return localStorage.getItem('starling-new-swarm-dir') || ''; } catch { return ''; } };
const writeSavedDir = value => { try { localStorage.setItem('starling-new-swarm-dir', value); } catch {} };

$('dir').value = readSavedDir();

$('pick').addEventListener('click', async () => {
  $('pick').disabled = true;
  status('Find the folder window: it may have opened behind the browser.');
  try {
    const answer = await post('/api/pick-folder');
    if (answer.ok && answer.path) $('dir').value = answer.path;
    status(answer.ok ? '' : answer.error, !answer.ok);
  } catch (err) {
    status(`The board does not answer: ${err.message}`, true);
  }
  $('pick').disabled = false;
});

$('new-swarm').addEventListener('submit', async event => {
  event.preventDefault();
  $('go').disabled = true;
  status('Starting the lead and the agents. This takes about a minute…');
  try {
    const answer = await post('/api/new-swarm', {
      dir: $('dir').value, goal: $('goal').value, leadModel: $('lead').value,
      antigravity: $('agy').checked, trust: $('trust').checked,
    });
    if (answer.ok) {
      writeSavedDir($('dir').value);
      status('The swarm is running. Opening the board…');
      location.href = answer.url;
      return;
    }
    status(answer.error, true);
  } catch (err) {
    status(`The board does not answer: ${err.message}`, true);
  }
  $('go').disabled = false;
});
