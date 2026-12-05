#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const STAGE_URL = 'http://127.0.0.1:4399/?swarm=swarmfilm';
// Keep compact-UI text legible at phone size and capture native detail before
// the final full-frame 1080×1920 crop.
const VIEWPORT = { width: 432, height: 768 };
const DEVICE_SCALE_FACTOR = 2.5;
const FPS = 30;
const LEGACY_PRESETS = {
  'b03-flock': { seconds: 5.5, prepare: flock, zoom: 0.03, anchorY: 0.5 },
  'b05-hud': { seconds: 4.5, prepare: harnessHud, anchorY: 0.18 },
  'b06-goal': { seconds: 5, prepare: goal, anchorY: 0.25 },
  'b07-explore-apart': { seconds: 5, prepare: exploreApart, anchorY: 0.38 },
  'b09-judge': { seconds: 5.5, prepare: judge, anchorY: 0.36 },
  'b10-help-handoff': { seconds: 5, prepare: board, anchorY: 0.5 },
  'b13-replay': { seconds: 6, prepare: replay, zoom: 0.03, anchorY: 0.7 },
};
const COMMAND_CARD_FRAMING = {
  cardSafe: true, seconds: 7, zoom: 0.03, anchorY: 0.4,
};
const PRESETS = {
  ...LEGACY_PRESETS,
  'c1-stage-up': { ...COMMAND_CARD_FRAMING, prepare: startStage },
  'c2-goal': { ...COMMAND_CARD_FRAMING, prepare: page => goal(page, true) },
  'c3-explore': { ...COMMAND_CARD_FRAMING, prepare: practicalExplore },
  'c4-prove': { ...COMMAND_CARD_FRAMING, prepare: prove },
  'c5-judge': { ...COMMAND_CARD_FRAMING, seconds: 9, prepare: practicalJudge },
  'c6-ask': { ...COMMAND_CARD_FRAMING, prepare: askAndReply },
  'c8-replay': { ...COMMAND_CARD_FRAMING, seconds: 8, prepare: fastReplay },
};
// Reframe the live page inside the capture browser only. The board still
// draws its own flock, actors, events, and layout from the real stage data.
const COMMAND_CARD_STYLE = `
  body { background: linear-gradient(#121019, #171521 30vh); }
  #stage-wrap { top: 30vh; }
  .hud-top, .inspector-drawer { top: calc(20vh + 12px); }
  .goal-popover { top: calc(20vh + 132px); }
`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    help: { type: 'boolean', short: 'h' },
    out: { type: 'string', short: 'o' },
    seconds: { type: 'string' },
    preview: { type: 'boolean' },
    'single-process': { type: 'boolean' },
    channel: { type: 'string' },
    'judge-agent': { type: 'string' },
    'judge-text': { type: 'string' },
    'board-agent': { type: 'string' },
    'board-text': { type: 'string' },
    'prove-text': { type: 'string' },
    'start-beat': { type: 'string' },
  },
});

if (values.help) {
  console.log(`Usage: node tools/capture.mjs [all | PRESET ...] [options]

Presets: ${Object.keys(PRESETS).join(', ')}

  --out DIR              Output folder (default: captures/test in this project)
  --seconds SECONDS      Override clip duration (1–30)
  --preview              Record unavailable beats as *-preview layout references
  --judge-agent NAME     Judge name in the Inspector (default: Antigravity)
  --judge-text TEXT      Exact excerpt from the judge's recorded finding
  --board-agent NAME     Agent associated with the recorded help/handoff
  --board-text TEXT      Exact excerpt from a real help or handoff message
  --prove-text TEXT      Exact excerpt from the commit dispatch for c4-prove
  --start-beat NUMBER    One-based replay start beat visible in the scrubber
  --channel chrome       Use installed Chrome instead of Playwright Chromium
  --single-process       Use single-process headless Chromium if needed

Requires Playwright, Chromium, and FFmpeg. Set PLAYWRIGHT_MODULE to a
Playwright entry point if the package is installed outside the project.`);
} else {
  await main();
}

async function main() {
  const presets = positionals.length === 0 || positionals.join() === 'all'
    ? Object.keys(LEGACY_PRESETS)
    : [...new Set(positionals)];
  const invalid = presets.find(name => !Object.hasOwn(PRESETS, name));
  if (invalid) throw new Error(`Unknown preset "${invalid}". See --help.`);
  const seconds = values.seconds === undefined ? null : Number(values.seconds);
  if (seconds !== null && (!Number.isFinite(seconds) || seconds < 1 || seconds > 30)) {
    throw new Error('--seconds must be a number from 1 to 30.');
  }
  if (values['start-beat'] && !/^[1-9][0-9]*$/.test(values['start-beat'])) {
    throw new Error('--start-beat must be a positive integer.');
  }

  const out = values.out ? resolve(values.out) : fileURLToPath(new URL('../captures/test/', import.meta.url));
  await mkdir(out, { recursive: true });
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const browser = await chromium.launch({
    channel: values.channel,
    args: values['single-process'] ? ['--single-process', '--disable-gpu'] : [],
  });
  try {
    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: DEVICE_SCALE_FACTOR,
      colorScheme: 'dark',
      reducedMotion: 'no-preference',
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    for (const name of presets) {
      const preset = PRESETS[name];
      try {
        const response = await page.goto(STAGE_URL);
        if (!response?.ok()) throw new Error(`Flock Stage responded with HTTP ${response?.status()}.`);
        await page.locator('#flock-canvas').waitFor();
        await page.locator('body[data-sse="connected"]').waitFor();
        if (preset.cardSafe) await page.addStyleTag({ content: COMMAND_CARD_STYLE });
        const swarmTab = page.getByRole('tab', { name: /Swarm Riding for Dummies/, selected: true });
        await swarmTab.waitFor();
        const prepared = await preset.prepare(page);
        if (prepared?.missing) {
          console.warn(`${name}: ${prepared.missing}`);
          if (!values.preview) {
            process.exitCode ||= 2;
            continue;
          }
        }

        await swarmTab.evaluate(tab => tab.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'instant' }));
        await page.mouse.move(2, VIEWPORT.height - 2);
        const duration = seconds ?? preset.seconds;
        const stem = resolve(out, name + (prepared?.missing ? '-preview' : ''));
        const frames = await takeFrames(page, duration, prepared);
        await encodeVideo(frames, duration, stem + '.mp4', preset);
        await makeContactSheet(duration, stem);
        console.log(`${stem}.mp4 and ${stem}.png · ${frames.length} source frames`);
      } catch (error) {
        process.exitCode = 1;
        console.error(`${name}: ${error.message}`);
      }
    }
  } finally {
    await browser.close();
  }
}

async function flock(page) {
  await page.locator('#time-pill[data-live="true"]').waitFor();
}

async function harnessHud(page) {
  await flock(page);
  for (const provider of ['Antigravity', 'Codex', 'Claude Code']) {
    await page.locator(`#flock-badges [data-prov="${provider}"]`).waitFor();
  }
}

async function startStage(page) {
  await harnessHud(page);
  return replay(page);
}

async function goal(page, holdOpen = false) {
  const goalPill = page.locator('#goal-pill');
  await goalPill.click();
  await page.getByRole('region', { name: 'Swarm goal details' }).waitFor();
  if (await page.locator('#goal-criteria li').count() === 0) {
    return { missing: 'The live Goal popover contains the film goal, but its acceptance checklist is empty.' };
  }
  if (holdOpen) return;
  await page.locator('#goal-close').click();
  return { transition: { fraction: 0.12, run: () => goalPill.click() } };
}

async function inspect(page, tab) {
  const drawer = page.locator('#inspector-drawer');
  await page.locator('#open-inspector').click();
  await drawer.getByRole('tab', { name: tab }).click();
  return drawer;
}

async function selectAgent(drawer, name) {
  const agents = drawer.getByRole('group', { name: 'Switch agent' });
  let bird = agents.getByRole('button').filter({ has: drawer.page().getByText(name, { exact: true }) });
  if (await bird.count() === 0) {
    const browse = drawer.getByRole('button', { name: /^Browse (all|\d)/ });
    if (!await browse.isEnabled()) return false;
    await browse.click();
    bird = drawer.locator('.sb-row').filter({ has: drawer.page().getByText(name, { exact: true }) });
  }
  if (await bird.count() !== 1) return false;
  await bird.click();
  return true;
}

async function showMessage(drawer, cards, excerpt, author, behavior = 'instant', block = 'center') {
  let match;
  while (true) {
    match = cards.filter({ has: drawer.page().locator('.sb-msg-body').filter({ hasText: excerpt }) });
    if (author) {
      match = match.filter({ has: drawer.page().locator('.sb-thread-head').getByText(author, { exact: true }) });
    }
    const older = drawer.getByRole('button', { name: /^Show \d+ older$/ });
    if (await match.count() > 0 || !await older.isVisible()) break;
    await older.click();
  }
  if (await match.count() === 0) return false;
  const card = match.first();
  const showMore = card.getByRole('button', { name: 'Show more', exact: true });
  if (await showMore.isVisible()) await showMore.click();
  await card.evaluate((element, options) => element.scrollIntoView(options), { block, behavior });
  return true;
}

function timeline(page) {
  return page.locator('#beat-track .beat-bar');
}

async function selectTimelineBeat(beat) {
  // Use the stage's real scrubber, even when its bars are too narrow for a normal click.
  const point = await beat.evaluate(button => {
    const box = button.getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  });
  await beat.page().mouse.click(point.x, point.y);
  await beat.and(beat.page().locator('[aria-current="true"]')).waitFor();
  await beat.page().locator('#time-pill[data-live="false"]').waitFor();
}

async function exploreApart(page) {
  // The Inspector's actual candidate submissions remain available as the
  // live scrubber window moves on to later production stages.
  const drawer = await inspect(page, 'Activity');
  const cards = drawer.locator('.sb-feed > li');
  const showCandidate = (author, behavior) => showMessage(drawer, cards, 'CANDIDATE:', author, behavior);
  const foundClaude = await showCandidate('Claude Code');
  const foundCodex = await showCandidate('Codex');
  if (!foundClaude || !foundCodex) {
    return { missing: 'The room feed does not expose both independent candidate submissions.' };
  }
  await showCandidate('Claude Code');
  return { transition: { fraction: 0.45, run: () => showCandidate('Codex', 'smooth') } };
}

async function roomActivity(page, thread) {
  const drawer = await inspect(page, 'Activity');
  if (thread) {
    await drawer.locator('.sb-chips').getByRole('radio', {
      name: new RegExp(`^#${thread}\\b`),
    }).click();
  }
  return { drawer, cards: drawer.locator('.sb-feed > li') };
}

async function practicalExplore(page) {
  const { drawer, cards } = await roomActivity(page, 'film-script-v2');
  const show = (author, behavior) => showMessage(drawer, cards, 'CANDIDATE:', author, behavior, 'start');
  if (!await show('Codex') || !await show('Claude Code #2')) {
    return { missing: 'Both independent v2 candidates must appear in the film-script-v2 activity feed.' };
  }
  return { transition: { fraction: 0.26, run: () => show('Codex', 'smooth') } };
}

async function prove(page) {
  const { drawer, cards } = await roomActivity(page);
  const excerpt = values['prove-text'] || '[phase: prove]';
  if (!await showMessage(drawer, cards, excerpt, 'Claude Code', 'instant', 'start')) {
    return { missing: 'The requested Prove dispatch is not present in the live feed.' };
  }
}

async function askAndReply(page) {
  const drawer = await inspect(page, /^Agents/);
  if (!await selectAgent(drawer, 'Codex')) {
    return { missing: 'Codex’s Inspector conversation is unavailable.' };
  }
  const cards = drawer.locator('.sb-thread > li');
  const reply = 'the swarmfilm goal now has a 6-item Finished means checklist';
  const ask = 'I need help with beat 6';
  const acknowledged = cards.filter({ hasText: reply }).filter({
    has: page.getByText('acknowledged by Codex', { exact: true }),
  });
  if (await acknowledged.count() !== 1) {
    return { missing: 'The checklist reply with Codex’s acknowledgement is not visible.' };
  }
  await acknowledged.getByRole('button', { name: '#film-build', exact: true }).click();
  if (!await showMessage(drawer, cards, reply, 'Claude Code') ||
      !await showMessage(drawer, cards, ask, 'Codex')) {
    return { missing: 'Both the Codex help request and the lead’s checklist reply must be visible.' };
  }
  // Use the native conversation's scroll window to frame the ask body and
  // the full acknowledged reply. Surrounding cards and metadata stay intact.
  const framed = await drawer.locator('.sb-thread').evaluate((list, excerpts) => {
    const request = Array.from(list.querySelectorAll('.sb-msg-body'))
      .find(body => body.textContent.includes(excerpts.ask));
    const replyCard = Array.from(list.children).find(card => card.textContent.includes(excerpts.reply));
    if (!request || request.closest('li').nextElementSibling !== replyCard) return false;
    const top = request.getBoundingClientRect().top;
    const end = replyCard.getBoundingClientRect().bottom;
    const scrollTop = list.scrollTop + top - list.getBoundingClientRect().top;
    list.style.maxHeight = 'none';
    list.style.height = `${Math.ceil(end - top) + 2}px`;
    list.scrollIntoView({ block: 'center', behavior: 'instant' });
    list.scrollTop = scrollTop;
    return true;
  }, { ask, reply });
  if (!framed) return { missing: 'The original help request and reply are not adjacent in the conversation.' };
}

async function judge(page) {
  const drawer = await inspect(page, /^Agents/);
  const agent = values['judge-agent'] || 'Antigravity';
  if (!await selectAgent(drawer, agent)) {
    await drawer.getByRole('tab', { name: 'Room' }).click();
    return { missing: `No uniquely identified ${agent} judge appears in this swarm's Inspector.` };
  }
  const excerpt = values['judge-text']?.trim();
  const cards = drawer.locator('.sb-thread > li');
  if (!excerpt || !await showMessage(drawer, cards, excerpt, agent)) {
    return { missing: 'The outside judge’s recorded finding has not been identified. Supply its exact excerpt with --judge-text.' };
  }
}

async function practicalJudge(page) {
  const drawer = await inspect(page, /^Agents/);
  const agent = values['judge-agent'] || 'Antigravity';
  const excerpt = values['judge-text']?.trim();
  if (!excerpt || !await selectAgent(drawer, agent)) {
    return { missing: 'Choose the outside judge and provide an exact excerpt with --judge-text.' };
  }
  const finding = drawer.locator('.sb-thread > li')
    .filter({ has: page.locator('.sb-msg-body').filter({ hasText: excerpt }) })
    .filter({ has: page.locator('.sb-thread-head').getByText(agent, { exact: true }) });
  if (await finding.count() !== 1) {
    return { missing: 'The recorded judge finding was not uniquely identified.' };
  }
  const thread = finding.locator('.sb-tag[data-thread="film-cut-v2"]');
  await thread.click();
  const more = finding.getByRole('button', { name: 'Show more', exact: true });
  if (!await more.isVisible()) {
    return { missing: 'The judge finding does not have an expandable message.' };
  }
  await finding.evaluate(card => card.scrollIntoView({ block: 'start', behavior: 'instant' }));
  return {
    transitions: [
      { fraction: 0.1, run: async () => {
        await more.click();
        await finding.evaluate(card => card.scrollIntoView({ block: 'start', behavior: 'instant' }));
      } },
      { fraction: 0.54, run: () => drawer.locator('.sb-thread').evaluate(list => {
        list.scrollBy({ top: 42, behavior: 'smooth' });
      }) },
    ],
  };
}

async function board(page) {
  const agent = values['board-agent'];
  const drawer = await inspect(page, agent ? /^Agents/ : 'Activity');
  if (agent && !await selectAgent(drawer, agent)) {
    return { missing: `No uniquely identified agent named "${agent}" appears in the Inspector.` };
  }
  const excerpt = values['board-text']?.trim();
  const cards = drawer.locator(agent ? '.sb-thread > li' : '.sb-feed > li');
  if (!excerpt || !await showMessage(drawer, cards, excerpt)) {
    return { missing: 'A real help or handoff message has not been identified. Supply its exact excerpt with --board-text.' };
  }
  if (agent) {
    await drawer.locator('.inspector-body').evaluate(panel => { panel.scrollTop = 0; });
    return { transition: { fraction: 0.2, run: () => showMessage(drawer, cards, excerpt, undefined, 'smooth') } };
  }
}

async function replay(page) {
  const beats = timeline(page);
  await beats.first().waitFor();
  if (values['start-beat']) {
    const beat = beats.and(page.locator(`[data-idx="${Number(values['start-beat']) - 1}"]`));
    if (await beat.count() !== 1) throw new Error('--start-beat is not shown on the current timeline.');
    await selectTimelineBeat(beat);
  }
  return {
    start: async () => {
      await page.locator('#step-play').click();
      await page.mouse.move(2, VIEWPORT.height - 2);
    },
  };
}

async function fastReplay(page) {
  const bars = timeline(page);
  await bars.first().waitFor();
  const indices = await bars.evaluateAll(elements => elements.map(element => Number(element.dataset.idx)));
  const first = values['start-beat'] ? Number(values['start-beat']) - 1 : indices.at(-9) ?? indices[0];
  const recent = indices.filter(index => index >= first);
  if (recent.length < 2 || recent[0] !== first) {
    return { missing: 'Choose a visible replay start beat with later events to scrub through.' };
  }
  const seek = async index => {
    await selectTimelineBeat(bars.and(page.locator(`[data-idx="${index}"]`)));
    await page.mouse.move(2, VIEWPORT.height - 2);
  };
  await seek(first);
  return {
    transitions: recent.slice(1).map((index, i) => ({
      fraction: 0.07 + 0.61 * i / (recent.length - 1),
      run: () => seek(index),
    })).concat({
      fraction: 0.74,
      run: async () => {
        await page.locator('#replay-live').click();
        await page.locator('#time-pill[data-live="true"]').waitFor();
        await page.mouse.move(2, VIEWPORT.height - 2);
      },
    }),
  };
}

async function takeFrames(page, seconds, { start, transition, transitions = transition ? [transition] : [] } = {}) {
  // Chromium screencast here delivers CSS-sized frames. Playwright's device
  // screenshots keep native text detail and a consistent canvas scale.
  const frames = [];
  const interval = 1000 / FPS;
  let cue = 0;
  if (start) await start();
  const beganAt = performance.now();
  for (let nextAt = 0; nextAt < seconds * 1000;) {
    const wait = nextAt - (performance.now() - beganAt);
    if (wait > 0) await delay(wait);
    const at = performance.now() - beganAt;
    if (at >= seconds * 1000 && frames.length) break;
    if (cue < transitions.length && at >= seconds * 1000 * transitions[cue].fraction) {
      await transitions[cue++].run();
    }
    const jpeg = await page.screenshot({ type: 'jpeg', quality: 92, scale: 'device' });
    frames.push({ at, jpeg });
    nextAt = at + interval;
  }
  return frames;
}

async function encodeVideo(frames, seconds, output, { zoom = 0.04, anchorY }) {
  const count = Math.round(seconds * FPS);
  function* timedFrames() {
    let source = 0;
    for (let frame = 0; frame < count; frame++) {
      const time = frame * 1000 / FPS;
      while (frames[source + 1] && frames[source + 1].at <= time) source++;
      yield frames[source].jpeg;
    }
  }
  const filters = [
    'scale=2160:3840:flags=bicubic',
    `zoompan=z=1+${zoom}*on/${count - 1}:x=(iw-iw/zoom)/2:y=(ih-ih/zoom)*${anchorY}:d=1:s=1080x1920:fps=${FPS}`,
    'setsar=1',
  ];
  await ffmpeg([
    '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', 'pipe:0',
    '-map', '0:v:0', '-vf', filters.join(','), '-c:v', 'libx264', '-crf', '18',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', output,
  ], Readable.from(timedFrames()));
}

async function makeContactSheet(seconds, stem) {
  const last = Math.round(seconds * FPS) - 1;
  const picks = [0, Math.floor(last / 2), last].map(i => `eq(n\\,${i})`).join('+');
  await ffmpeg([
    '-i', stem + '.mp4', '-vf', `select=${picks},scale=360:640:flags=lanczos,tile=3x1:padding=6:margin=6`,
    '-frames:v', '1', '-update', '1', stem + '.png',
  ]);
}

async function ffmpeg(args, input) {
  const child = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-n', ...args], {
    stdio: [input ? 'pipe' : 'ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const exited = once(child, 'close');
  const supplied = input ? pipeline(input, child.stdin) : Promise.resolve();
  const [status, stream] = await Promise.allSettled([exited, supplied]);
  if (status.status === 'rejected') throw status.reason;
  if (status.value[0] !== 0) throw new Error(stderr.trim() || `FFmpeg exited with code ${status.value[0]}.`);
  if (stream.status === 'rejected') throw stream.reason;
}
