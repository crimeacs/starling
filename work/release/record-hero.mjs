// The directed hero film: ./starling demo, recorded with a camera.
//
//   PLAYWRIGHT_MODULE=<playwright/index.mjs> node work/release/record-hero.mjs <outDir> [options]
//     -> <outDir>/master.mp4 (1600x1000, 50 fps, yuv444p: the GIF's source)
//        <outDir>/hero.mp4   (same film, yuv420p + faststart: the one to post)
//        <outDir>/board.gif  (800 px, 25 fps, Bayer dither)   copy to docs/assets/board.gif
//   --fps 50           capture rate (the GIF takes every second frame; GIF delays are centiseconds)
//   --scale 3          device scale factor of the capture; the board is one canvas, so a 2.3x push-in is
//                      only sharp if the canvas was painted that large to begin with
//   --width 1600       width of the MP4 (height follows the 1280x800 page)
//   --only 1.2,4.5     capture just the frames nearest these film seconds, as <outDir>/still-<t>.png
//   --port 4533        the demo server's port for this run
//   --until 12         stop after this many film seconds (with --only: a quick look at one beat)
//   --no-gif           stop after the MP4s
//
// What is real and what is the film's: the board, the birds, the cards and every move they make are the
// product's own page replaying bridge/demo-fixture.json (bridge/demo-server.mjs). The film's own, all set
// by this recorder on the loaded page and nowhere in the product:
//   - the camera (a CSS transform on <body>, one per frame);
//   - the captions (outside <body>, so they stay put);
//   - a harness label under each bird (read from the fixture's roster: the board itself names birds by
//     handle, and colours them by harness);
//   - under the goal shot the stage fades to the page's colour, so the goal bar stands alone;
//   - the replay dock is hidden for the whole film: the caption plate sits where it is.
//
// Clocks: the demo server's Date.now and the page's virtual time (CDP) advance together, one frame at a
// time, so frames are evenly spaced on any machine. CLOCK maps film seconds to story seconds: the story
// runs slow under the opening, at about its own pace through each beat, and fast between beats.
//
// Capture is Page.captureScreenshot with no clip. Two things learned the hard way (Chrome 158, 2026-12):
// Playwright's page.screenshot() never returns while virtual time is paused, and a CDP screenshot with a
// `clip` goes through Chrome's device emulation, which drops the viewport override and can kill the browser.
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';

const PW = process.env.PLAYWRIGHT_MODULE || 'playwright'; // any Playwright install with a Chrome channel
const argv = process.argv.slice(2);
const outDir = argv.find(a => !a.startsWith('--'));
const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : fallback; };
if (!outDir) { console.error('usage: node work/release/record-hero.mjs <outDir> [--fps 50] [--scale 3] [--width 1600] [--only t,t] [--until s] [--port 4533] [--no-gif]'); process.exit(2); }
const FPS = Number(opt('fps', 50));
const SCALE = Number(opt('scale', 3));
const OUT_W = Number(opt('width', 1600));
const PORT = Number(opt('port', 4533));
const ONLY = opt('only', '') ? opt('only', '').split(',').map(Number) : null;
const PAGE = { w: 1280, h: 800 };
const OUT_H = Math.round(OUT_W * PAGE.h / PAGE.w);

// ---------------------------------------------------------------------------------------------
// The film. Times are film seconds; rectangles are CSS pixels of the 1280x800 page.
// ---------------------------------------------------------------------------------------------

const shot = (x, y, w) => ({ x, y, w, h: w * PAGE.h / PAGE.w });
const SHOTS = {
  goal: shot(340, -154.5, 600), // the goal bar, centred; the frame reaches above the page, which is why the stage is faded
  wide: shot(0, 0, 1280),     // the whole page
  split: shot(245, 140, 640), // the lead on the board's edge, To do and Doing
  help: shot(138, 275, 720),  // To do and Doing over the asker (tula) and the peer who answers (kavi)
  judge: shot(300, 275, 720), // Review and Done over the judge (jori)
};

/** The camera starts moving to `to` at `at` and arrives `move` seconds later; it holds until the next line. */
const CAMERA = [
  { at: 0, to: 'wide', move: 0 },
  { at: 1.5, to: 'goal', move: 1.0 },
  { at: 4.3, to: 'wide', move: 1.1 },
  { at: 7.7, to: 'split', move: 0.9 },
  { at: 12.7, to: 'help', move: 0.7 },
  { at: 17.9, to: 'judge', move: 1.0 },
  { at: 22.5, to: 'wide', move: 1.2 },
]; // a moving frame costs a GIF about ten times a still one: the moves are short and the holds are long
const FILM_SECONDS = 27.2;
/** While the camera is on the goal bar the stage (the canvas: board, birds, wire) is faded out behind it. */
const STAGE_FADE = { from: 1.55, to: 5.0, fadeIn: 0.8, fadeOut: 0.7 };
const PAGE_COLOUR = 'rgb(245, 243, 248)'; // what the canvas paints behind the goal bar

/** Film second -> story second (bridge/demo-fixture.json `at`), linear between the points. */
const CLOCK = [
  [0, 0],        // the flock, the goal, an empty board
  [7.7, 1.4],    //   ... still empty while the birds are named
  [8.6, 1.48],   // push in; the first task is handed out as the camera settles
  [12.7, 7.6],   // three tasks, three owners, To do -> Doing
  [13.4, 10.8],  // on to the help request
  [16.7, 15.06], // tula asks (11.0), kavi claims it (14.0)
  [17.9, 17.5],
  [18.7, 44.3],  // time-lapse under the pan: the first review, the reject, the fix, the counterfactual
  [20.7, 45.5],  // VERDICT: ACCEPT (45.5): Review -> Done
  [23.7, 48.5],  // the lead starts the merge (47.0)
  [27.2, 52.0],  // merged (50.0)
];
// The page falls behind the story when one frame is more than about 40 ms of it (2x at 50 fps), so every
// beat plays at about 2x or less and the fast stretches are over by the time the camera settles.

/** One caption at a time, lower third. Five words or fewer, each true of the fixture. */
const CAPTIONS = [
  // The film opens and closes on the same shot, caption and labels: the first frame is the still a page
  // shows before the GIF plays, and the loop joins on a match.
  { from: -0.5, to: 1.5, text: 'A swarm of coding agents' },
  { from: 2.1, to: 4.4, text: 'One goal' },
  { from: 5.3, to: 7.6, text: 'Claude Code, Codex and Antigravity' },
  { from: 8.6, to: 12.5, text: 'They split the work' },
  { from: 13.5, to: 17.7, text: 'One asks, another answers' },
  { from: 19.0, to: 22.3, text: 'An outside judge approves' },
  { from: 23.8, to: 27.2, text: 'A swarm of coding agents' },
];

/**
 * Harness labels. `who` is a handle in the fixture's roster; the text is that bird's harness. x, y are where
 * the label hangs: under the bird's @handle on the wire, beside it for the lead (the board is a canvas, so
 * these are read off the page; the flock stands 13-25 px left while remo's two subagents share the wire).
 */
const WIRE = { tula: [205, 639], jori: [495, 651], kavi: [785, 651], remo: [1075, 639] };
const LEAD = [686, 178, 'left'];
const LABELS = [
  { from: -0.5, to: 1.7, stagger: 0, birds: { lead: LEAD, ...WIRE } },
  { from: 4.9, to: 12.6, stagger: 0.08, birds: { lead: LEAD, ...WIRE } },
  { from: 13.2, to: 17.8, stagger: 0, birds: { tula: WIRE.tula, jori: [482, 651], kavi: [760, 652] } },
  { from: 18.9, to: 22.9, stagger: 0, birds: { jori: WIRE.jori }, note: { jori: 'judge' } },
  { from: 18.9, to: 27.2, stagger: 0, birds: { kavi: WIRE.kavi } },
  { from: 22.8, to: 27.2, stagger: 0.1, birds: { jori: WIRE.jori, lead: LEAD, tula: WIRE.tula, remo: WIRE.remo } },
];
const HARNESS = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' };

// ---------------------------------------------------------------------------------------------
// The camera and the clock, as pure functions of film time.
// ---------------------------------------------------------------------------------------------

const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2); // ease-in-out
const smooth = t => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); };

/** The rectangle the camera frames at film second `t`. */
function cameraAt(t) {
  let i = 0;
  while (i + 1 < CAMERA.length && CAMERA[i + 1].at <= t) i++;
  const key = CAMERA[i];
  const to = SHOTS[key.to];
  if (i === 0 || t >= key.at + key.move) return to;
  const from = SHOTS[CAMERA[i - 1].to];
  const e = ease((t - key.at) / key.move);
  // Zoom geometrically, and move the frame in step with its width: a point the two shots share stays put
  // on screen instead of swinging.
  const w = from.w * (to.w / from.w) ** e;
  const u = Math.abs(to.w - from.w) < 1e-6 ? e : (w - from.w) / (to.w - from.w);
  return { x: from.x + (to.x - from.x) * u, y: from.y + (to.y - from.y) * u, w, h: w * PAGE.h / PAGE.w };
}

/** Story seconds at film second `t`. */
function storyAt(t) {
  let i = 0;
  while (i + 2 < CLOCK.length && CLOCK[i + 1][0] <= t) i++;
  const [f0, s0] = CLOCK[i];
  const [f1, s1] = CLOCK[i + 1];
  return s0 + (s1 - s0) * Math.min(1, Math.max(0, (t - f0) / (f1 - f0)));
}

const FADE = 0.3;
/** 0..1: up over `fadeIn` from `from`, down over `fadeOut` to `to`; what is up at the end of the film stays up. */
const fadeAt = (t, from, to, fadeIn = FADE, fadeOut = FADE) => smooth((t - from) / fadeIn) * (to >= FILM_SECONDS ? 1 : smooth((to - t) / fadeOut));

/** Everything the page needs for the frame at film second `t`. */
function frameAt(t) {
  const cam = cameraAt(t);
  const z = PAGE.w / cam.w;
  return {
    transform: `translate(${(-cam.x * z).toFixed(3)}px,${(-cam.y * z).toFixed(3)}px) scale(${z.toFixed(5)})`,
    labelScale: z ** -0.55, // labels stay legible in the wide shot without shouting in a close one
    scrim: fadeAt(t, STAGE_FADE.from, STAGE_FADE.to, STAGE_FADE.fadeIn, STAGE_FADE.fadeOut),
    captions: CAPTIONS.map(c => fadeAt(t, c.from, c.to)),
    labels: LABELS.flatMap(g => Object.keys(g.birds).map((who, n) => fadeAt(t, g.from + n * g.stagger, g.to))),
  };
}

// ---------------------------------------------------------------------------------------------
// In the page: build the captions and labels once, then set one frame.
// ---------------------------------------------------------------------------------------------

function setupPage({ captions, labels, pageColour }) {
  const font = getComputedStyle(document.body).fontFamily; // the page's own font
  const html = document.documentElement;
  html.style.overflow = 'hidden';
  html.style.background = pageColour;
  document.body.style.transformOrigin = '0 0';
  const stage = document.getElementById('stage-wrap');
  const dock = document.querySelector('footer.dock');
  if (!stage || !dock) throw new Error('record-hero: the page has no #stage-wrap or footer.dock');
  dock.style.visibility = 'hidden';
  // Over the stage, under the HUD (the goal bar and the tabs are z-index 12).
  const scrim = document.createElement('div');
  scrim.style.cssText = `position:fixed;inset:0;z-index:1;pointer-events:none;opacity:0;background:${pageColour}`;
  stage.after(scrim);
  globalThis.__heroScrim = scrim;
  const make = (parent, css, text) => {
    const el = document.createElement('div');
    el.style.cssText = css;
    if (text) el.textContent = text;
    parent.appendChild(el);
    return el;
  };
  // Captions hang on <html>, outside the transformed <body>: they are the film's, not the board's.
  // The plate sits at the foot of the frame, under the labels: in the wide shots, where the replay dock was.
  const lower = make(html, 'position:fixed;left:0;right:0;bottom:9px;height:0;z-index:2147483647;pointer-events:none');
  globalThis.__heroCaptions = captions.map(text => make(lower,
    `position:absolute;left:50%;bottom:0;box-sizing:border-box;min-width:640px;text-align:center;white-space:nowrap;opacity:0;`
    + `padding:12px 30px 14px;border-radius:20px;background:#191b22;color:#f4f1ea;`
    + `font:600 34px/1.2 ${font};letter-spacing:.005em;box-shadow:0 8px 24px rgba(20,22,28,.2)`, text));
  // Labels live in <body>, so they ride the camera with the birds.
  const world = make(document.body, 'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483646;pointer-events:none');
  globalThis.__heroLabels = labels.map(l => {
    const el = make(world,
      `position:absolute;left:${l.x}px;top:${l.y}px;white-space:nowrap;opacity:0;display:flex;align-items:center;gap:8px;`
      + `padding:3px 13px 4px 10px;border-radius:999px;background:rgba(255,255,255,.96);color:#1d1f27;`
      + `border:1px solid rgba(20,22,28,.14);box-shadow:0 2px 8px rgba(20,22,28,.10);font:700 21px/1.25 ${font};`
      + `transform-origin:${l.align === 'left' ? '0 0' : '50% 0'}`);
    make(el, `width:11px;height:11px;border-radius:50%;background:${l.colour};flex:none`);
    make(el, '', l.text);
    if (l.note) make(el, 'font-weight:500;color:#5b5e6b', `· ${l.note}`);
    el.dataset.shift = l.align === 'left' ? '0' : '-50%';
    return el;
  });
  return { font, innerWidth, innerHeight, dpr: devicePixelRatio, canvas: document.querySelector('canvas')?.width };
}

function setFrame(f) {
  document.body.style.transform = f.transform;
  globalThis.__heroScrim.style.opacity = f.scrim.toFixed(3);
  globalThis.__heroCaptions.forEach((el, i) => {
    const o = f.captions[i];
    el.style.opacity = o.toFixed(3);
    el.style.transform = `translate(-50%,${((1 - o) * 12).toFixed(2)}px)`;
  });
  globalThis.__heroLabels.forEach((el, i) => {
    const o = f.labels[i];
    el.style.opacity = o.toFixed(3);
    el.style.transform = `translate(${el.dataset.shift},${((1 - o) * -5).toFixed(2)}px) scale(${f.labelScale.toFixed(4)})`;
  });
  // The page notes each flock flight (a murmuration) on this button; the recorder logs them. Stepped a frame
  // at a time the flight itself does not paint (the birds stay on the wire), here as in record-board.mjs.
  return document.getElementById('trigger-murmuration')?.title || '';
}

// ---------------------------------------------------------------------------------------------
// Record.
// ---------------------------------------------------------------------------------------------

async function record() {
  mkdirSync(outDir, { recursive: true });
  const { chromium } = await import(PW);
  // Fake server clock, installed before the demo module reads it.
  const realNow = Date.now.bind(Date);
  let fake = realNow();
  Date.now = () => fake;
  const { startDemo, loadFixture } = await import(new URL('../../bridge/demo-server.mjs', import.meta.url).href);
  const { starlingPalette, variantForProvider } = await import(new URL('../../ui/starling.mjs', import.meta.url).href);
  const tools = new Map(loadFixture().roster.map(r => [r.name, r.tool]));
  const labels = LABELS.flatMap(g => Object.entries(g.birds).map(([who, [x, y, align]]) => {
    const text = HARNESS[tools.get(who)];
    if (!text) throw new Error(`record-hero: ${who} is not a bird in the fixture's roster`);
    return { x, y, align: align || 'centre', text, note: g.note?.[who] || '', colour: starlingPalette(variantForProvider(text)).body };
  }));

  const demo = await startDemo({ port: PORT, livePort: 4599, loop: false, strictPort: true });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const ctx = await browser.newContext({ viewport: { width: PAGE.w, height: PAGE.h }, deviceScaleFactor: SCALE });
  const page = await ctx.newPage();
  page.on('crash', () => { console.error('record-hero: the page crashed'); process.exit(1); });
  const cdp = await ctx.newCDPSession(page);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const within = (ms, what, p) => Promise.race([p, sleep(ms).then(() => { throw new Error(`record-hero: ${what} did not finish in ${ms / 1000} s`); })]);
  const advance = budget => within(20000, 'virtual time', new Promise(res => {
    cdp.once('Emulation.virtualTimeBudgetExpired', res);
    cdp.send('Emulation.setVirtualTimePolicy', { policy: 'advance', budget });
  }));
  await cdp.send('Emulation.setVirtualTimePolicy', { policy: 'pause' });
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'commit' });
  // Let the page load and connect on a frozen story clock.
  for (let i = 0; i < 40; i++) { await advance(50); await sleep(60); }
  // Set on this session, so nothing Chrome does behind a capture can take it away.
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: PAGE.w, height: PAGE.h, deviceScaleFactor: SCALE, mobile: false });
  await advance(50); await sleep(100);
  const seen = await page.evaluate(setupPage, { captions: CAPTIONS.map(c => c.text), labels, pageColour: PAGE_COLOUR });
  if (seen.innerWidth !== PAGE.w || seen.innerHeight !== PAGE.h || seen.dpr !== SCALE || seen.canvas !== PAGE.w * SCALE) {
    throw new Error(`record-hero: the page is not ${PAGE.w}x${PAGE.h} at ${SCALE}x: ${JSON.stringify(seen)}`);
  }
  console.log(`page ${seen.innerWidth}x${seen.innerHeight} at ${seen.dpr}x, canvas ${seen.canvas} px, font ${seen.font.split(',')[0]}`);

  const total = Math.round(Math.min(FILM_SECONDS, Number(opt('until', FILM_SECONDS))) * FPS);
  const wanted = ONLY && new Map(ONLY.map(t => [Math.min(total - 1, Math.max(0, Math.round(t * FPS) - 1)), t]));
  let ff = null;
  let ffDone = null;
  if (!ONLY) {
    ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-',
      '-vf', `scale=${OUT_W}:${OUT_H}:flags=lanczos`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '10', '-pix_fmt', 'yuv444p',
      `${outDir}/master.mp4`], { stdio: ['pipe', 'inherit', 'inherit'] });
    ffDone = new Promise(r => ff.on('exit', r));
  }
  const t0 = realNow();
  let story = 0;
  let lastFlight = '';
  for (let i = 0; i < total; i++) {
    const t = (i + 1) / FPS;
    const dt = (storyAt(t) - story) * 1000;
    story = storyAt(t);
    fake += dt;                               // the story advances one frame on the server
    const flight = await page.evaluate(setFrame, frameAt(t)); // the camera, captions and labels for this frame
    if (flight !== lastFlight) { console.log(`film ${t.toFixed(2)} s, story ${story.toFixed(2)} s: ${flight}`); lastFlight = flight; }
    await sleep(110);                          // the demo ticks every 100 ms of real time and pushes over SSE
    await advance(Math.max(dt, 0.01));         // the page advances the same frame
    if (!wanted || wanted.has(i)) {
      const shotData = await within(30000, 'a screenshot', cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true }));
      const png = Buffer.from(shotData.data, 'base64');
      const [w, h] = [png.readUInt32BE(16), png.readUInt32BE(20)];
      if (w !== PAGE.w * SCALE || h !== PAGE.h * SCALE) throw new Error(`record-hero: frame ${i} is ${w}x${h}, not ${PAGE.w * SCALE}x${PAGE.h * SCALE}`);
      if (wanted) {
        const name = `${outDir}/still-${String(wanted.get(i)).padStart(5, '0')}.png`;
        writeFileSync(name, png);
        console.log(`still ${name} (film ${t.toFixed(2)} s, story ${story.toFixed(2)} s)`);
      } else if (!ff.stdin.write(png)) await new Promise(r => ff.stdin.once('drain', r));
    }
    if (i % 100 === 0) console.log(`frame ${i}/${total}  film ${t.toFixed(1)} s  story ${story.toFixed(1)} s  (${Math.round((realNow() - t0) / 1000)} s elapsed)`);
  }
  if (ff) {
    ff.stdin.end();
    const code = await ffDone;
    if (code !== 0) throw new Error(`record-hero: ffmpeg exited ${code}`);
  }
  await Promise.race([browser.close(), sleep(5000)]);
  await Promise.race([demo.close?.(), sleep(3000)]);
  Date.now = realNow;
  return total;
}

/** master.mp4 -> hero.mp4 (to post) and board.gif (README). */
function encode() {
  const run = args => {
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error(`record-hero: ffmpeg ${args.join(' ')} exited ${r.status}`);
  };
  run(['-i', `${outDir}/master.mp4`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${outDir}/hero.mp4`]);
  if (argv.includes('--no-gif')) return;
  // 800 px, 25 fps (GIF delays are centiseconds), Bayer dither. The first setting is the house one; the
  // next ones trade a little colour for size, tried in turn until the file is under the README's 8 MB.
  const LIMIT_MB = 7.8;
  let mb = Infinity;
  for (const [colours, bayer] of [[128, 4], [128, 5], [96, 5], [64, 5]]) {
    run(['-i', `${outDir}/master.mp4`, '-vf',
      `fps=25,scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=${colours}:stats_mode=diff[p];`
      + `[b][p]paletteuse=dither=bayer:bayer_scale=${bayer}:diff_mode=rectangle`,
      '-loop', '0', `${outDir}/board.gif`]);
    mb = statSync(`${outDir}/board.gif`).size / 1048576;
    console.log(`board.gif ${mb.toFixed(2)} MB (${colours} colours, bayer_scale ${bayer})`);
    if (mb <= LIMIT_MB) break;
  }
  if (mb > LIMIT_MB) throw new Error(`record-hero: board.gif is ${mb.toFixed(2)} MB, over ${LIMIT_MB} MB at every setting: shorten a camera move`);
}

function storyboard() {
  console.log('storyboard (film s: shot, caption, story s)');
  CAMERA.forEach((key, i) => {
    const end = CAMERA[i + 1]?.at ?? FILM_SECONDS;
    const caption = CAPTIONS.find(c => (c.from + c.to) / 2 >= key.at && (c.from + c.to) / 2 < end)?.text || '';
    console.log(`  ${key.at.toFixed(1).padStart(4)}-${end.toFixed(1).padStart(4)}  ${key.to.padEnd(5)}  ${key.move ? `move ${key.move} s` : 'cut in  '}  "${caption}"  story ${storyAt(key.at).toFixed(1)}-${storyAt(end).toFixed(1)}`);
  });
}

storyboard();
record().then(total => {
  if (!ONLY) encode();
  console.log('done', total, 'frames');
  process.exit(0);
}).catch(err => { console.error(err?.message || err); process.exit(1); });
