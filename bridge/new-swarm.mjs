// "New swarm" page of the board: a rider picks a folder, writes what finished means and presses one button.
// No command line. The bridge then runs the same CLI commands a person would type:
//   up (registers the swarm) -> spawn <harness> (the lead) -> up --lead @lead (available workers) -> dispatch (the goal).
// The lead is a headless bird (or Antigravity when CLI harnesses are unavailable) that leads by the starling-swarm skill.
import { execFile } from 'node:child_process';
import { copyFileSync, constants as fsConstants, existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { liveHubs } from './agy-ls.mjs';
import { accountKey } from './claude-statusline.mjs';
import { harnessLaunchProblem } from './doctor.mjs';
import { groundedHarness, HARNESS_NAMES, holds, readHarnessCapacity, refusal } from './harness-capacity.mjs';
import { discoverAllHarnessModels, recommendModelsForTask } from './model-catalog.mjs';
import { loadSwarmsRegistry, saveSwarmsRegistry } from './multi-swarm.mjs';
import { sameFolder } from './runnable.mjs';
import { allocateStaffing, claudeTrustedKey, estimateStaffing, gitMainTop, readClaudeConfig } from './spawn-launch.mjs';

const execFileAsync = promisify(execFile);
const HARNESS_ORDER = ['claude', 'codex', 'antigravity'];
const activeFolderLaunches = new Set();
const harnessProblemCache = new Map();
const HARNESS_CACHE_TTL_MS = 15000;

const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};
const esc = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** True when a catalog entry is safe to spawn automatically as a swarm lead or worker. */
export function isWorkerEligibleModel(model) {
  if (!model || typeof model !== 'object' || !model.id) return false;
  if (model.workerEligible === false) return false;
  if (model.intendedRole === 'frontier_advisor') return false;
  if (model.hasUsageDrawdownWarning || model.deprecationNotice) return false;
  return !/fable|astra/i.test(String(model.id));
}

function defaultCheckHarness(harness, { root, force = false } = {}) {
  const key = `${root || ''}:${harness}`;
  const cached = harnessProblemCache.get(key);
  if (!force && cached && Date.now() - cached.at < HARNESS_CACHE_TTL_MS) return cached.problem;
  const problem = harnessLaunchProblem(harness, { root });
  harnessProblemCache.set(key, { problem, at: Date.now() });
  return problem;
}

/**
 * Inspects capacity, installation/login state, and eligible non-advisor models for each harness.
 */
export function inspectLeadHarnesses({
  root,
  runtimeDir,
  catalog = discoverAllHarnessModels(),
  capacity = null,
  checkHarness = null,
  hasAgyHub = null,
  hubs = null,
  env = process.env,
  now = Date.now(),
} = {}) {
  const claudeAccount = accountKey(env);
  const activeCapacity = capacity || (runtimeDir ? readHarnessCapacity(runtimeDir, now) : {});
  const groundedFor = harness => {
    if (capacity) {
      if (harness !== 'claude') return holds(activeCapacity[harness], now) ? activeCapacity[harness] : null;
      const claudeKey = `claude:${claudeAccount}`;
      if (Object.keys(activeCapacity).some(k => /^claude:[0-9a-f]{64}$/.test(k))) {
        return holds(activeCapacity[claudeKey], now) ? activeCapacity[claudeKey] : null;
      }
      const entries = Object.entries(activeCapacity).filter(([k, r]) => k.startsWith('claude:') && holds(r, now));
      return entries.length === 1 ? entries[0][1] : null;
    }
    return runtimeDir ? groundedHarness(runtimeDir, harness, { account: harness === 'claude' ? claudeAccount : null, now }) : null;
  };
  const launchCheck = checkHarness || (harness => defaultCheckHarness(harness, { root }));
  const agyReady = hasAgyHub
    ? hasAgyHub
    : () => Boolean((hubs ?? liveHubs()).length > 0 || (env.ANTIGRAVITY_LS_ADDRESS && env.ANTIGRAVITY_CSRF_TOKEN));
  const recommended = recommendModelsForTask('', catalog).recommendations;

  const harnesses = {};
  for (const harness of HARNESS_ORDER) {
    const record = groundedFor(harness);
    let available = true;
    let reason = '';
    if (record) {
      available = false;
      reason = refusal(record, { now }).split(';')[0];
    } else if (harness === 'antigravity') {
      if (!agyReady()) {
        available = false;
        reason = 'Antigravity desktop hub not detected';
      }
    } else {
      const problem = launchCheck(harness);
      if (problem) {
        available = false;
        reason = problem;
      }
    }

    const rawModels = catalog?.[harness]?.models || [];
    const eligible = rawModels.filter(isWorkerEligibleModel);
    const mainEligible = eligible.filter(m => m.section === 'main');
    const pool = mainEligible.length ? mainEligible : eligible;
    const recId = recommended?.[harness]?.model;
    const defaultModel = (recId && pool.some(m => m.id === recId) ? recId : pool[0]?.id) || '';

    harnesses[harness] = {
      harness,
      label: HARNESS_NAMES[harness] || harness,
      available,
      reason,
      grounded: Boolean(record),
      record,
      defaultModel,
      models: pool,
    };
  }
  return harnesses;
}

/**
 * Selectable lead model options for `/new` (excludes advisor/heavy-quota models, preserves alias fallback,
 * skips exhausted/unavailable harnesses, and marks at most one recommended default).
 */
export function leadModelOptions(opts = {}) {
  const harnesses = inspectLeadHarnesses(opts);
  const options = [];
  let selectedAssigned = false;

  for (const harness of HARNESS_ORDER) {
    const info = harnesses[harness];
    if (!info.available) continue;
    for (const m of info.models) {
      const isDefault = !selectedAssigned && m.id === info.defaultModel;
      if (isDefault) selectedAssigned = true;
      options.push({
        id: `${harness}:${m.id}`,
        harness,
        model: m.id,
        label: `${info.label} · ${m.id}`,
        selected: isDefault,
      });
    }
  }
  if (!selectedAssigned && options.length) options[0].selected = true;
  return options;
}

/** Summarizes why no lead harness is currently available when `leadModelOptions` is empty. */
export function unavailableLeadNotice(opts = {}) {
  const harnesses = inspectLeadHarnesses(opts);
  return HARNESS_ORDER
    .map(h => (!harnesses[h].available && harnesses[h].reason ? `${harnesses[h].label}: ${harnesses[h].reason}` : ''))
    .filter(Boolean)
    .join(' · ');
}

function findCatalogModel(catalog, harness, modelId) {
  const pools = harness
    ? [catalog?.[harness]?.models || []]
    : HARNESS_ORDER.map(h => catalog?.[h]?.models || []);
  for (const list of pools) {
    const hit = list.find(m => m?.id === modelId);
    if (hit) return hit;
  }
  return null;
}

function parseLeadSelection(rawModel, explicitHarness, catalog) {
  let harness = explicitHarness ? String(explicitHarness).trim().toLowerCase() : '';
  let model = String(rawModel || '').trim();
  const prefixed = /^(claude|codex|antigravity):(.+)$/i.exec(model);
  if (prefixed) {
    harness = harness || prefixed[1].toLowerCase();
    model = prefixed[2].trim();
  }
  if (harness && !HARNESS_ORDER.includes(harness)) {
    throw new Error('Unknown lead harness.');
  }
  if (model && model !== 'auto' && !/^[a-zA-Z0-9._:-]{1,64}$/.test(model)) {
    throw new Error('Unknown lead model.');
  }
  if (!harness && model && model !== 'auto') {
    if (['pro', 'flash', 'flash_lite'].includes(model) || /^gemini-/i.test(model) || (catalog?.antigravity?.models || []).some(m => m.id === model)) harness = 'antigravity';
    else if ((catalog?.codex?.models || []).some(m => m.id === model) || /^gpt-/i.test(model)) harness = 'codex';
    else harness = 'claude';
  }
  return { harness, model: model === 'auto' ? '' : model };
}

/** The operating system's own "choose a folder" window. Returns the folder, or '' when the rider cancels. */
export async function pickFolder({ platform = process.platform, exec = execFileAsync } = {}) {
  if (platform === 'win32') {
    // EnableVisualStyles gives the modern folder picker with an address bar; UTF-8 out preserves non-ASCII paths.
    const script = [
      '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
      'Add-Type -AssemblyName System.Windows.Forms',
      '[System.Windows.Forms.Application]::EnableVisualStyles()',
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
export function leadBrief({ root, swarm, dir, goal, lead, staffing, trust = false }) {
  const cli = `node "${join(root, 'starling').replaceAll('\\', '/')}"`;
  const scaleCommand = `${cli} up --swarm ${swarm} --lead @${lead} --ready N --antigravity 0${trust ? ' --trust' : ''}`;
  return [
    `You lead the Starling swarm "${swarm}" in ${dir} until its goal is met, then end it.`,
    'Nobody is at a keyboard. The rider started this swarm from the board with one goal.',
    `Goal, in the rider's words: ${goal}`,
    'How:',
    '1. Load the starling-swarm skill. You already lead this swarm.',
    `2. Run the CLI as \`${cli} <command> --swarm ${swarm}\`. Start with \`status\` to see your birds.`,
    ...(staffing ? [`The launch requested ${staffing.claude} Claude and ${staffing.codex} Codex workers beside you${staffing.antigravity ? ', plus an Antigravity peer' : ''}. The workload estimate was ${staffing.target} workers (${staffing.reason}).`] : []),
    '3. Write the goal and its acceptance check in PROJECT_ROOM.md. Count independent slices that can run now. Give each available worker a bounded slice and a check. Queue remaining ready slices with work add.',
    ...(lead ? [`When the ready work exceeds the staffed workers and the rider gave no fixed count or limit, run \`${scaleCommand}\`. Replace N with the total Claude/Codex workers needed, excluding you. If the queue contains all ready slices and current claims, use queue for N. Recheck status and dispatch the new workers.`] : []),
    '4. A bird that did not write a piece of work reviews it before you count it done.',
    '5. Resolve operational choices within the goal autonomously (the Help Board is agent-only); if a genuine blocker cannot be decided from the project, record the conservative choice in PROJECT_ROOM.md and list the decision for the rider under Do next in the end summary.',
    `6. When the goal is met and checked, run \`${cli} end --swarm ${swarm} --reason "<one line>"\` and submit \`${cli} summary --swarm ${swarm} ...\`.`,
    "Write task titles, findings and the end summary in the language of the rider's goal.",
    'Nobody answers this message: start now. The end summary is your report.',
  ].join('\n');
}

function taggedHandlesInDb(runtimeDir, swarm) {
  if (!runtimeDir || !swarm) return [];
  const dbPath = join(runtimeDir, 'hcom-state', 'hcom.db');
  if (!existsSync(dbPath) || typeof process.getBuiltinModule !== 'function') return [];
  const origEmit = process.emitWarning;
  let db = null;
  try {
    process.emitWarning = (warning, ...rest) => {
      const msg = typeof warning === 'string' ? warning : warning?.message || '';
      if (msg.includes('SQLite is an experimental feature')) return;
      return origEmit.call(process, warning, ...rest);
    };
    const DatabaseSync = process.getBuiltinModule('node:sqlite')?.DatabaseSync;
    if (!DatabaseSync) return [];
    db = new DatabaseSync(dbPath, { readOnly: true });
    return db
      .prepare("SELECT name FROM instances WHERE tag = ? AND (parent_name IS NULL OR parent_name = '')")
      .all(swarm)
      .map(r => String(r.name || '').trim())
      .filter(Boolean);
  } catch {
    return [];
  } finally {
    process.emitWarning = origEmit;
    try { db?.close(); } catch {}
  }
}

/**
 * Starts a swarm for `dir` with an available lead and capacity-safe workers, rolling back partial state on failure.
 */
export async function launchSwarm({
  root,
  runtimeDir,
  dir,
  goal,
  leadHarness = '',
  leadModel = '',
  antigravity = false,
  trust = false,
  run,
  catalog = discoverAllHarnessModels(),
  capacity = null,
  checkHarness = null,
  hasAgyHub = null,
  loadClaudeConfig = readClaudeConfig,
  env = process.env,
  now = Date.now(),
} = {}) {
  const rawDir = String(dir || '').trim();
  const folder = resolve(rawDir);
  if (!rawDir || !existsSync(folder) || !statSync(folder).isDirectory()) {
    throw new Error('There is no such folder. Pick the project folder.');
  }
  const text = String(goal || '').trim();
  if (text.length < 5) throw new Error('Write what the result should be.');

  const parsed = parseLeadSelection(leadModel, leadHarness, catalog);
  if (parsed.model) {
    const entry = findCatalogModel(catalog, parsed.harness, parsed.model);
    if ((entry && !isWorkerEligibleModel(entry)) || /fable|astra/i.test(parsed.model)) {
      throw new Error(`Model "${parsed.model}" is an advisor/heavy-quota model and cannot be launched automatically as a swarm lead.`);
    }
  }

  const harnesses = inspectLeadHarnesses({ root, runtimeDir, catalog, capacity, checkHarness, hasAgyHub, env, now });
  let chosenHarness = parsed.harness;
  if (chosenHarness) {
    const info = harnesses[chosenHarness];
    if (!info.available) {
      if (info.grounded && info.record) {
        const others = HARNESS_ORDER.filter(h => h !== chosenHarness && harnesses[h].available);
        throw new Error(refusal(info.record, { now, others }));
      }
      throw new Error(info.reason || `${info.label} is not available.`);
    }
  } else {
    chosenHarness = HARNESS_ORDER.find(h => harnesses[h].available) || '';
    if (!chosenHarness) {
      const details = HARNESS_ORDER
        .map(h => (harnesses[h].reason ? `${harnesses[h].label}: ${harnesses[h].reason}` : ''))
        .filter(Boolean)
        .join('; ');
      throw new Error(`No harness is available to lead a swarm right now (${details || 'check ./starling doctor'}).`);
    }
  }

  if (antigravity && !harnesses.antigravity.available) {
    const info = harnesses.antigravity;
    if (info.grounded && info.record) {
      const others = HARNESS_ORDER.filter(h => h !== 'antigravity' && harnesses[h].available);
      throw new Error(refusal(info.record, { now, others }));
    }
    throw new Error(info.reason || 'Antigravity is not available.');
  }

  const taskRecs = recommendModelsForTask(text, catalog).recommendations;
  const chosenModel = parsed.model || taskRecs?.[chosenHarness]?.model || harnesses[chosenHarness].defaultModel;
  if (!chosenModel) throw new Error(`No eligible model available for ${harnesses[chosenHarness].label}.`);
  const chosenEntry = findCatalogModel(catalog, chosenHarness, chosenModel);
  if ((chosenEntry && !isWorkerEligibleModel(chosenEntry)) || /fable|astra/i.test(chosenModel)) {
    throw new Error(`Model "${chosenModel}" is an advisor/heavy-quota model and cannot be launched automatically as a swarm lead.`);
  }

  if (activeFolderLaunches.has(folder)) {
    throw new Error('A swarm launch is already in progress for this folder.');
  }
  activeFolderLaunches.add(folder);

  let swarm = '';
  let lead = '';
  let spawnedLead = false;
  let step3Started = false;
  let createdRoomFile = '';

  try {
    const registry = loadSwarmsRegistry(runtimeDir).swarms || {};
    let endedKeys = [];
    if (runtimeDir) {
      try {
        const endsFile = process.env.STARLING_SWARM_ENDS_FILE || join(runtimeDir, 'swarm-ends.json');
        if (existsSync(endsFile)) {
          const parsed = JSON.parse(readFileSync(endsFile, 'utf-8'));
          endedKeys = Object.keys(parsed?.swarms || {});
        }
      } catch {}
    }
    const takenIds = ['starling', ...Object.keys(registry), ...endedKeys];
    swarm = swarmIdFor(folder, takenIds);
    if (sameFolder(folder, root) && swarm === 'starling') swarm = swarmIdFor(folder, [...takenIds, 'starling']);
    lead = `lead${Math.random().toString(36).replace(/[^a-z]/g, '').slice(0, 4) || 'x'}`;
    const where = ['--swarm', swarm, '--dir', folder];

    const templateRoom = join(root, 'templates', 'PROJECT_ROOM.md');
    const targetRoom = join(folder, 'PROJECT_ROOM.md');
    if (existsSync(templateRoom) && !existsSync(targetRoom)) {
      try {
        copyFileSync(templateRoom, targetRoom, fsConstants.COPYFILE_EXCL);
        createdRoomFile = targetRoom;
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
      }
    }

    const estimate = estimateStaffing({ goal: text });
    // A Claude lead passes the CLI trust check at spawn. With another lead,
    // route its workers around a known trust prompt before computing the split.
    const checkTrust = harnesses.claude.available && chosenHarness !== 'claude' && !trust;
    const config = checkTrust ? loadClaudeConfig() : null;
    const claudeCanLaunch = harnesses.claude.available
      && (!config || Boolean(claudeTrustedKey(config, folder, { repoTop: gitMainTop(folder) })));
    const allocation = allocateStaffing({
      target: estimate.target,
      available: { claude: claudeCanLaunch, codex: harnesses.codex.available },
    });
    const wantAgy = antigravity ? 1 : 0;
    const staffing = { ...estimate, ...allocation, antigravity: wantAgy };
    // Explicit CLI targets include the lead on its harness.
    const wantClaude = allocation.claude + (chosenHarness === 'claude' ? 1 : 0);
    const wantCodex = allocation.codex + (chosenHarness === 'codex' ? 1 : 0);

    await run(['up', ...where, '--goal', text, '--lead', 'cli', '--claude', '0', '--codex', '0', '--antigravity', '0']);

    await run(['spawn', chosenHarness, '--swarm', swarm, '--name', lead, '--model', chosenModel, ...(chosenHarness === 'claude' && trust ? ['--trust'] : [])]);
    spawnedLead = true;

    step3Started = true;
    await run([
      'up', ...where, '--goal', text, '--lead', `@${lead}`,
      '--claude', String(wantClaude), '--codex', String(wantCodex), '--antigravity', String(wantAgy),
      ...(trust && wantClaude > 0 ? ['--trust'] : []),
    ]);

    // Sent as information, not as a task: a task would be a card that nobody can review.
    await run(['dispatch', `@${lead}`, '--swarm', swarm, '--thread', `${swarm}-lead`, '--intent', 'inform', '--', leadBrief({ root, swarm, dir: folder, goal: text, lead, staffing, trust })]);
    return { swarm, lead, harness: chosenHarness, model: chosenModel, directory: folder, staffing };
  } catch (err) {
    let registryHandles = [];
    if (swarm && runtimeDir) {
      try {
        const current = loadSwarmsRegistry(runtimeDir);
        if (Object.hasOwn(current.swarms, swarm)) {
          const prior = current.swarms[swarm];
          if (Array.isArray(prior?.handles)) registryHandles = prior.handles.filter(Boolean);
          delete current.swarms[swarm];
          saveSwarmsRegistry(runtimeDir, current);
        }
      } catch {}
    }
    if (spawnedLead || step3Started) {
      const dbHandles = taggedHandlesInDb(runtimeDir, swarm);
      const handlesToStop = [...new Set([...registryHandles, ...dbHandles, ...(spawnedLead ? [lead] : [])])]
        .map(h => String(h || '').replace(/^@/, '').trim())
        .filter(h => h && h !== 'cli');
      for (const h of handlesToStop) {
        await run(['stop', `@${h}`]).catch(() => {});
      }
    }
    if (createdRoomFile) {
      try { rmSync(createdRoomFile, { force: true }); } catch {}
    }
    throw err;
  } finally {
    activeFolderLaunches.delete(folder);
  }
}

export function newSwarmPage({ token, models = [], capacityNotice = '' }) {
  const options = models.map(m => `<option value="${esc(m.id)}"${m.selected ? ' selected' : ''}>${esc(m.label)}</option>`).join('');
  const disabled = models.length === 0 ? ' disabled' : '';
  const initialStatus = models.length === 0 && capacityNotice ? esc(capacityNotice) : '';
  const statusClass = initialStatus ? ' class="bad"' : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="starling-token" content="${esc(token)}">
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
  input[type=text], textarea, select { width: 100%; padding: 10px 12px; border: 1px solid var(--edge); border-radius: 10px; background: var(--surface); color: inherit; font: inherit; }
  select option { background: var(--surface); color: var(--ink); }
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
    <div class="row"><input type="text" id="dir" autocomplete="off" placeholder="/path/to/project" required><button type="button" id="pick">Browse…</button></div>
    <label for="goal">What the result should be</label>
    <textarea id="goal" required placeholder="For example: add a dark theme with a switch, the choice is saved, the tests pass."></textarea>
    <div class="hint">Write the result and how to check it. The lead agent splits the work into tasks itself.</div>
    <label for="lead">Lead model</label>
    <select id="lead"${disabled}>${options}</select>
    <label class="check"><input type="checkbox" id="agy"> <span>Add an Antigravity agent <span class="hint">(a new conversation appears in the Antigravity app)</span></span></label>
    <label class="check"><input type="checkbox" id="trust"> <span>I trust this folder <span class="hint">(Claude Code may run its settings and hooks; needed once for a new folder)</span></span></label>
    <button type="submit" class="go" id="go"${disabled}>Start the swarm</button>
  </form>
  <div id="status" role="status"${statusClass}>${initialStatus}</div>
  <p class="hint"><a href="/">← To the board</a> <span data-lang-switch></span></p>
</main>
<script type="module" src="/ui/new-swarm.mjs"></script>
<script type="module" src="/ui/i18n.mjs"></script>
</body></html>`;
}

/** Routes of the page. Returns true when the request was one of them. */
export async function route(req, res, url, readJsonBody, {
  root,
  runtimeDir,
  token,
  models = () => leadModelOptions({ root, runtimeDir }),
  capacityNotice = () => unavailableLeadNotice({ root, runtimeDir }),
  onLaunched = () => {},
  pick = pickFolder,
  launch = launchSwarm,
} = {}) {
  if (req.method === 'GET' && url.pathname === '/new') {
    const availableModels = typeof models === 'function' ? models() : models;
    const notice = availableModels.length === 0
      ? (typeof capacityNotice === 'function' ? capacityNotice() : capacityNotice)
      : '';
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'",
    });
    res.end(newSwarmPage({ token, models: availableModels, capacityNotice: notice }));
    return true;
  }
  if (req.method === 'GET' && url.pathname === '/ui/new-swarm.mjs') {
    res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'no-store' });
    res.end(readFileSync(join(root, 'ui', 'new-swarm.mjs')));
    return true;
  }
  if (req.method === 'POST' && url.pathname === '/api/pick-folder') {
    req.setTimeout(0); // the rider may take a while in the folder window
    try { json(res, 200, { ok: true, path: await pick() }); } catch (err) { json(res, 400, { ok: false, error: err.message }); }
    return true;
  }
  if (req.method === 'POST' && url.pathname === '/api/new-swarm') {
    let body;
    try {
      body = await readJsonBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        json(res, 400, { ok: false, error: 'Invalid request body.' });
        return true;
      }
    } catch (err) {
      json(res, 400, { ok: false, error: err.message });
      return true;
    }
    req.setTimeout(0); // readJsonBody gives the socket 5 seconds; starting the birds takes about a minute
    const run = async args => {
      try {
        // STARLING_CLI_NAME unset and no bird's variables (keep CLAUDE_CONFIG_DIR): the CLI must see a plain terminal.
        const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(HCOM_|CLAUDECODE$|CLAUDE_CODE_|CLAUDE_SESSION_ID$|CODEX_|ANTIGRAVITY_|STARLING_CLI_NAME$)/.test(k)));
        return (await execFileAsync(process.execPath, [join(root, 'starling'), ...args], { encoding: 'utf-8', timeout: args[0] === 'up' ? 300000 : 180000, env, windowsHide: true })).stdout;
      } catch (err) {
        const said = String(err.stderr || err.stdout || err.message).trim().split(/\r?\n/).filter(Boolean);
        throw new Error(said.find(line => /starling error:/.test(line))?.replace(/^.*starling error:\s*/, '') || said.slice(-3).join('\n'));
      }
    };
    try {
      const started = await launch({
        root,
        runtimeDir,
        dir: body.dir,
        goal: body.goal,
        leadHarness: body.leadHarness || undefined,
        leadModel: body.leadModel || undefined,
        antigravity: body.antigravity === true,
        trust: body.trust === true,
        run,
      });
      await onLaunched(started);
      json(res, 200, { ok: true, ...started, url: `/?swarm=${started.swarm}` });
    } catch (err) {
      const code = /already in progress/i.test(err.message) ? 409 : 400;
      json(res, code, { ok: false, error: err.message });
    }
    return true;
  }
  return false;
}
