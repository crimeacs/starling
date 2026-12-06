// Records ./starling demo as a smooth video: the demo server's clock and the page's virtual clock (CDP) advance
// one frame at a time, so frames are evenly spaced however loaded the machine is.
// node work/release/record-board.mjs <outDir> [fps=30] [seconds] [width=800] [height=500] [scale=2] [speed=1] -> <outDir>/master.mp4
// speed 1.5 plays the story and the page's animations 1.5x faster; <seconds> is story time.
// Deterministic capture of ./starling demo: server clock and page clock advance in lockstep.
import { mkdirSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
const PW = process.env.PLAYWRIGHT_MODULE || 'playwright'; // any Playwright install with a Chrome channel
const { chromium } = await import(PW);
const [,, outDir, fps = '30', seconds = '', widthArg = '800', heightArg = '500', scaleArg = '2', speedArg = '1'] = process.argv;
const speed = Number(speedArg) > 0 ? Number(speedArg) : 1;
mkdirSync(outDir, { recursive: true });
const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', fps, '-i', '-', '-c:v', 'libx264', '-preset', 'slow', '-crf', '10', '-pix_fmt', 'yuv444p', `${outDir}/master.mp4`], { stdio: ['pipe', 'inherit', 'inherit'] });
const ffDone = new Promise(r => ff.on('exit', r));
// Fake server clock, installed before the demo module reads it.
const realNow = Date.now.bind(Date);
let fake = realNow();
Date.now = () => fake;
const { startDemo } = await import(new URL('../../bridge/demo-server.mjs', import.meta.url).href);
const port = 4531;
const demo = await startDemo({ port, livePort: 4599, loop: false, strictPort: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: +widthArg, height: +heightArg }, deviceScaleFactor: +scaleArg });
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await cdp.send('Emulation.setVirtualTimePolicy', { policy: 'pause' });
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'commit' });
const step = 1000 / +fps;
const advance = budget => new Promise(res => { cdp.once('Emulation.virtualTimeBudgetExpired', res); cdp.send('Emulation.setVirtualTimePolicy', { policy: 'advance', budget }); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Let the page load and connect on a frozen story clock.
for (let i = 0; i < 40; i++) { await advance(50); await sleep(60); }
const total = seconds ? +seconds * 1000 : 52000;
const n = Math.round(total / (step * speed));
const t0 = realNow();
for (let i = 0; i < n; i++) {
  fake += step * speed;         // story advances one frame on the server
  await sleep(110);             // the demo ticks every 100 ms of real time and pushes over SSE
  await advance(step * speed);  // the page advances the same frame
  const buf = await page.screenshot({ type: 'png' });
  if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
  if (i % 150 === 0) console.log(`frame ${i}/${n} (${Math.round((realNow() - t0) / 1000)} s)`);
}
ff.stdin.end();
console.log('ffmpeg exit', await ffDone);
await browser.close();
await demo.close?.();
console.log('done', n);
process.exit(0);
