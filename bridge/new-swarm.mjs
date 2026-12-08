// "New swarm" page of the board: a rider picks a folder, writes what finished means and presses one button.
// No command line. The bridge then runs the same CLI commands a person would type:
//   up (registers the swarm) -> spawn claude (the lead) -> up --lead @lead (the other birds) -> dispatch (the goal).
// The lead is a headless Claude Code bird that leads by the starling-swarm skill; the rider answers on the board.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { loadSwarmsRegistry } from './multi-swarm.mjs';

const execFileAsync = promisify(execFile);
const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};
const esc = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** The operating system's own "choose a folder" window. Returns the folder, or '' when the rider cancels. */
export async function pickFolder({ platform = process.platform, exec = execFileAsync } = {}) {
  if (platform === 'win32') {
    // UTF-8 out, or a Cyrillic folder name arrives as question marks. TopMost owner: the window opens in front.
    const script = [
      '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
      'Add-Type -AssemblyName System.Windows.Forms',
      '$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; Opacity = 0 }',
      '$owner.Show()',
      '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog -Property @{ Description = "Starling: project folder"; UseDescriptionForTitle = $true }',
      'if ($dialog.ShowDialog($owner) -eq "OK") { $dialog.SelectedPath }',
      '$owner.Close()',
    ].join('; ');
    const { stdout } = await exec('powershell.exe', ['-NoProfile', '-STA', '-Command', script], { encoding: 'utf-8', timeout: 300000, windowsHide: true });
    return stdout.trim();
  }
  if (platform === 'darwin') {
    try {
      const { stdout } = await exec('osascript', ['-e', 'POSIX path of (choose folder with prompt "Starling: project folder")'], { encoding: 'utf-8', timeout: 300000 });
      return stdout.trim();
    } catch { return ''; } // "User canceled" is an error exit there.
  }
  throw new Error('No folder window on this system: type the folder path.');
}

/** A swarm id for a folder: its name in a-z, 0-9 and dashes, made unique among the ids already taken. */
export function swarmIdFor(dir, taken = []) {
  const base = basename(dir).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'swarm';
  const start = /^[a-z0-9]/.test(base) && base !== 'starling' ? base : `s-${base}`;
  let id = start;
  for (let n = 2; taken.includes(id); n++) id = `${start}-${n}`;
  return id;
}

/** What the lead is told. It runs the CLI as `node <file>`: that form is on a bird's list of allowed commands. */
export function leadBrief({ root, swarm, dir, goal }) {
  const cli = `node "${join(root, 'starling').replaceAll('\\', '/')}"`;
  return [
    `You lead the Starling swarm "${swarm}" in ${dir} until its goal is met, then end it.`,
    'Nobody is at a keyboard. The rider (a human) started this swarm from the board with one sentence, watches the board, and answers only there.',
    `Goal, in the rider's words: ${goal}`,
    'How:',
    '1. Load the starling-swarm skill and lead by it. The swarm is already up, its birds are started and you are its lead: do not run `up` again.',
    `2. Run the CLI as \`${cli} <command> --swarm ${swarm}\`. Start with \`status\` to see your birds.`,
    '3. Write the goal and how to check it into PROJECT_ROOM.md, split the goal into tasks and dispatch them. Each task says what is true when it is done.',
    '4. A bird that did not write a piece of work reviews it before you count it done.',
    '5. When only the rider can decide something, raise a Rider card and wait for the answer. Do not guess.',
    `6. When the goal is met and checked, run \`end --swarm ${swarm} --reason "<one line>"\`.`,
    "Write task titles, Rider cards and the end summary in the language of the rider's goal.",
    'Nobody answers this message: start now. The end summary is your report.',
  ].join('\n');
}

/**
 * Starts a swarm for `dir` with a lead and gives the lead the goal. `run(args)` runs one CLI command and returns
 * its stdout; it throws with the CLI's own message when the command fails.
 */
export async function launchSwarm({ root, runtimeDir, dir, goal, leadModel = 'claude-opus-5-5', antigravity = false, trust = false, run }) {
  const folder = resolve(String(dir || '').trim());
  if (!String(dir || '').trim() || !existsSync(folder) || !statSync(folder).isDirectory()) throw new Error('There is no such folder. Pick the project folder.');
  const text = String(goal || '').trim();
  if (text.length < 5) throw new Error('Write what the result should be.');
  if (!/^[a-zA-Z0-9._:-]{1,64}$/.test(leadModel)) throw new Error('Unknown lead model.');

  const registry = loadSwarmsRegistry(runtimeDir).swarms || {};
  const existing = Object.entries(registry).find(([, sw]) => sw?.directory && resolve(sw.directory) === folder);
  const swarm = existing ? existing[0] : swarmIdFor(folder, ['starling', ...Object.keys(registry)]);
  const lead = `lead${Math.random().toString(36).replace(/[^a-z]/g, '').slice(0, 4) || 'x'}`;
  const where = ['--swarm', swarm, '--dir', folder];

  await run(['up', ...where, '--goal', text, '--lead', 'cli', '--claude', '0', '--codex', '0', '--antigravity', '0']);
  await run(['spawn', 'claude', '--swarm', swarm, '--name', lead, '--model', leadModel, ...(trust ? ['--trust'] : [])]);
  // The lead is one Claude Code bird already, so "2" adds one worker beside it.
  await run(['up', ...where, '--goal', text, '--lead', `@${lead}`, '--claude', '2', '--codex', '1', '--antigravity', antigravity ? '1' : '0']);
  // Sent as information, not as a task: a task would be a card that nobody can review.
  await run(['dispatch', `@${lead}`, '--swarm', swarm, '--thread', 'lead', '--intent', 'inform', '--', leadBrief({ root, swarm, dir: folder, goal: text })]);
  return { swarm, lead, directory: folder };
}

export function newSwarmPage({ token, models = [] }) {
  const options = models.map(m => `<option value="${esc(m.id)}"${m.selected ? ' selected' : ''}>${esc(m.label)}</option>`).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="starling-token" content="${token}">
<title>Starling: new swarm</title>
<link rel="icon" type="image/svg+xml" href="/favicon.ico">
<style>
  :root { color-scheme: light dark; --sky: light-dark(#eae8f0, #121019); --surface: light-dark(#fff, #211e2e); --edge: light-dark(rgba(29,26,38,.14), rgba(255,255,255,.14)); --ink: light-dark(#1d1a26, #f4f0ea); --ink2: light-dark(#696379, #aca6bc); --bad: light-dark(#c8372d, #f0695c); }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; background: var(--sky); color: var(--ink); font: 500 15px/1.45 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; }
  main { width: min(640px, 100%); background: var(--surface); border: 1px solid var(--edge); border-radius: 18px; padding: 28px; }
  h1 { margin: 0 0 4px; font-size: 22px; }
  p.sub { margin: 0 0 22px; color: var(--ink2); }
  label { display: block; margin: 18px 0 6px; font-weight: 600; }
  .row { display: flex; gap: 8px; }
  input[type=text], textarea, select { width: 100%; padding: 10px 12px; border: 1px solid var(--edge); border-radius: 10px; background: transparent; color: inherit; font: inherit; }
  textarea { min-height: 130px; resize: vertical; }
  button { padding: 10px 16px; border: 1px solid var(--edge); border-radius: 10px; background: transparent; color: inherit; font: inherit; font-weight: 600; cursor: pointer; white-space: nowrap; }
  button.go { margin-top: 24px; width: 100%; padding: 13px; background: var(--ink); color: var(--surface); border-color: var(--ink); font-size: 16px; }
  button:disabled { opacity: .55; cursor: progress; }
  .check { display: flex; gap: 9px; align-items: flex-start; margin-top: 12px; font-weight: 500; }
  .check input { margin-top: 4px; }
  .hint { color: var(--ink2); font-size: 13px; margin-top: 5px; }
  #status { margin-top: 16px; min-height: 22px; color: var(--ink2); white-space: pre-wrap; }
  #status.bad { color: var(--bad); }
  a { color: inherit; }
</style></head><body>
<main>
  <h1>New swarm</h1>
  <p class="sub">Pick the project folder and write what the result should be. The agents start on their own.</p>
  <form id="new-swarm">
    <label for="dir">Project folder</label>
    <div class="row"><input type="text" id="dir" autocomplete="off" placeholder="D:\\Projects\\my-app" required><button type="button" id="pick">Browse…</button></div>
    <label for="goal">What the result should be</label>
    <textarea id="goal" required placeholder="For example: add a dark theme with a switch, the choice is saved, the tests pass."></textarea>
    <div class="hint">Write the result and how to check it. The lead agent splits the work into tasks itself.</div>
    <label for="lead">Lead model</label>
    <select id="lead">${options}</select>
    <label class="check"><input type="checkbox" id="agy"> <span>Add an Antigravity agent <span class="hint">(a new conversation appears in the Antigravity app)</span></span></label>
    <label class="check"><input type="checkbox" id="trust"> <span>I trust this folder <span class="hint">(Claude Code may run its settings and hooks; needed once for a new folder)</span></span></label>
    <button type="submit" class="go" id="go">Start the swarm</button>
  </form>
  <div id="status" role="status"></div>
  <p class="hint"><a href="/">← To the board</a> <span data-lang-switch></span></p>
</main>
<script type="module" src="/ui/new-swarm.mjs"></script>
<script type="module" src="/ui/i18n.mjs"></script>
</body></html>`;
}

/** Routes of the page. Returns true when the request was one of them. */
export async function route(req, res, url, readJsonBody, { root, runtimeDir, token, models = () => [] }) {
  if (req.method === 'GET' && url.pathname === '/new') {
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'",
    });
    res.end(newSwarmPage({ token, models: models() }));
    return true;
  }
  if (req.method === 'GET' && url.pathname === '/ui/new-swarm.mjs') {
    res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'no-store' });
    res.end(readFileSync(join(root, 'ui', 'new-swarm.mjs')));
    return true;
  }
  if (req.method === 'POST' && url.pathname === '/api/pick-folder') {
    req.setTimeout(0); // the rider may take a while in the folder window
    try { json(res, 200, { ok: true, path: await pickFolder() }); } catch (err) { json(res, 200, { ok: false, error: err.message }); }
    return true;
  }
  if (req.method === 'POST' && url.pathname === '/api/new-swarm') {
    const body = await readJsonBody(req);
    req.setTimeout(0); // readJsonBody gives the socket 5 seconds; starting the birds takes about a minute
    const run = async args => {
      try {
        // STARLING_CLI_NAME unset and no bird's variables: the CLI must see a plain terminal, not a bird, as its caller.
        const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(HCOM_|CLAUDE|CODEX_|ANTIGRAVITY_)/.test(k)));
        return (await execFileAsync(process.execPath, [join(root, 'starling'), ...args], { encoding: 'utf-8', timeout: 180000, env })).stdout;
      } catch (err) {
        const said = String(err.stderr || err.stdout || err.message).trim().split('\n').filter(Boolean);
        throw new Error(said.find(line => /starling error:/.test(line))?.replace(/^.*starling error:\s*/, '') || said.slice(-3).join('\n'));
      }
    };
    try {
      const started = await launchSwarm({ root, runtimeDir, dir: body?.dir, goal: body?.goal, leadModel: body?.leadModel || undefined, antigravity: body?.antigravity === true, trust: body?.trust === true, run });
      json(res, 200, { ok: true, ...started, url: `/?swarm=${started.swarm}` });
    } catch (err) {
      json(res, 200, { ok: false, error: err.message });
    }
    return true;
  }
  return false;
}
