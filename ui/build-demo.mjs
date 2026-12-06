import { readFile, writeFile } from 'node:fs/promises';
const dir = new URL('.', import.meta.url);
const read = name => readFile(new URL(name, dir), 'utf8');

/**
 * Tiny scoped bundler: each module runs in its own function scope, so top-level helper names
 * (e.g. `clamp` in both starling.mjs and flock-stage.mjs) never collide. Only single-line
 * `import { a, b as c } from './x.mjs'` and `export function|const|let|class name` are
 * supported; anything else fails the build loudly instead of shipping a broken page.
 */
const MODULES = ['starling.mjs', 'swarm-ui.mjs', 'flock-stage.mjs', 'demo.mjs']; // in import order: flock-stage.mjs imports from swarm-ui.mjs
const IMPORT_RE = /^import\s*\{([^}]*)\}\s*from\s*'\.\/([\w.-]+\.mjs)';?[ \t]*$/gm;
const EXPORT_RE = /^export\s+(?:async\s+)?(function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm;

async function bundle() {
  const parts = [];
  for (const name of MODULES) {
    let src = await read(name);
    src = src.replace(IMPORT_RE, (_, names, from) => {
      if (!MODULES.slice(0, MODULES.indexOf(name)).includes(from)) throw new Error(`${name}: import from ${from} is not bundled before it`);
      const binds = names.split(',').map(s => s.trim()).filter(Boolean).map(s => s.replace(/^([\w$]+)\s+as\s+([\w$]+)$/, '$1: $2')).join(', ');
      return `const { ${binds} } = __starlingModules[${JSON.stringify(from)}];`;
    });
    if (/^\s*import\s/m.test(src)) throw new Error(`${name}: unsupported import form`);
    const exported = [...src.matchAll(EXPORT_RE)].map(m => m[2]);
    src = src.replace(/^export\s+(?=(?:async\s+)?(?:function|const|let|class)\b)/gm, '');
    if (/^\s*export\s/m.test(src)) throw new Error(`${name}: unsupported export form`);
    parts.push(`__starlingModules[${JSON.stringify(name)}] = (() => {\n${src}\nreturn { ${exported.join(', ')} };\n})();`);
  }
  return `'use strict';\nconst __starlingModules = Object.create(null);\n${parts.join('\n')}`.replace(/<\/script/gi, '<\\/script');
}

const js = await bundle();
const css = await read('swarm-ui.css');
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Starling Swarm</title>
<style>
/* Tokens mirror THEMES in flock-stage.mjs: ink for progress, amber for attention, hue only on birds. */
:root{color-scheme:light dark;--sky:light-dark(#eae8f0,#121019);--surface:light-dark(#ffffff,#211e2e);--raised:light-dark(#f4f3f8,#2d293c);--edge:light-dark(rgba(29,26,38,.11),rgba(255,255,255,.10));--ink:light-dark(#1d1a26,#f4f0ea);--ink2:light-dark(#696379,#aca6bc);--ink3:light-dark(#a7a2b5,#6f6981);--track:light-dark(rgba(29,26,38,.09),rgba(244,240,234,.11));--amber:light-dark(#e59c0e,#f6bb42);--float:light-dark(0 12px 34px rgba(58,48,92,.16),0 12px 34px rgba(4,2,10,.55));--font-ui:"Avenir Next","Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,sans-serif;--font-num:"DIN Alternate","Avenir Next Condensed","SF Pro Display",system-ui,sans-serif}
*{box-sizing:border-box}
[hidden]{display:none!important}
html,body{margin:0;height:100%;overflow:hidden;background:var(--sky);color:var(--ink);font:500 13px/1.4 var(--font-ui);-webkit-font-smoothing:antialiased}
#stage{position:fixed;inset:0;width:100vw;height:100vh;display:block;touch-action:manipulation}
button{font:inherit;color:inherit}
:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
svg.ico{width:16px;height:16px;display:block;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.panel{background:color-mix(in srgb,var(--surface) 88%,transparent);border:1px solid var(--edge);border-radius:14px;box-shadow:var(--float);-webkit-backdrop-filter:blur(16px) saturate(1.3);backdrop-filter:blur(16px) saturate(1.3)}
.bar{position:fixed;top:14px;left:14px;right:14px;display:flex;align-items:center;gap:8px;pointer-events:none;z-index:2}
.bar>*{pointer-events:auto}
.legend{display:flex;align-items:center;gap:16px;padding:7px 16px 7px 11px;font-weight:600;white-space:nowrap}
.hb{display:inline-flex;align-items:center;gap:6px}
.bird-ico{display:inline-flex;width:22px;height:22px}
.bird-ico svg{width:100%;height:100%}
.seg{display:flex;gap:2px;padding:4px}
.seg button{min-width:36px;height:30px;padding:0 9px;border:0;border-radius:10px;background:transparent;color:var(--ink2);font:700 14px/1 var(--font-num);cursor:pointer;transition:color .14s ease,background-color .14s ease}
.seg button:hover{color:var(--ink);background:var(--track)}
.seg button[aria-pressed=true]{background:var(--ink);color:var(--surface)}
.goal-pill{display:inline-flex;align-items:center;gap:8px;height:38px;padding:0 13px 0 11px;font-weight:600;font-size:13px;letter-spacing:-.005em;min-width:0;max-width:min(420px,36vw)}
.goal-pill svg.ico{width:15px;height:15px;color:var(--ink2);flex:none}
.goal-pill span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.spacer{flex:1}
.hud-btn{width:38px;height:38px;padding:0;border-radius:12px;display:grid;place-items:center;cursor:pointer;color:var(--ink2);transition:color .14s ease,background-color .14s ease}
.hud-btn:hover{color:var(--ink);background:var(--surface)}
.hud-btn .ico-strike{display:none}
.hud-btn[aria-pressed=false]{color:var(--ink3)}
.hud-btn[aria-pressed=false]:hover{color:var(--ink)}
.hud-btn[aria-pressed=false] .ico-strike{display:inline}
.dock{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);display:flex;align-items:center;gap:12px;padding:8px 10px;z-index:2;max-width:calc(100vw - 20px);user-select:none;-webkit-user-select:none}
.transport{display:flex;align-items:center;gap:2px}
.icon-btn{width:30px;height:30px;padding:0;border:0;border-radius:9px;background:transparent;color:var(--ink2);display:grid;place-items:center;cursor:pointer;transition:color .14s ease,background-color .14s ease}
.icon-btn:hover:not(:disabled){color:var(--ink);background:var(--track)}
.icon-btn:disabled{opacity:.3;cursor:default}
.icon-btn.play{width:34px;height:34px;border-radius:50%;background:var(--ink);color:var(--surface);margin:0 3px}
.icon-btn.play:hover:not(:disabled){background:var(--ink);color:var(--surface);transform:scale(1.05)}
/* The story is a sequence, so it is drawn as one: five stops on a line that fills as it plays. */
.steps{display:flex;align-items:center;list-style:none;margin:0;padding:0}
.steps li{display:flex;align-items:center}
.steps li+li::before{content:"";width:14px;height:2px;background:var(--track)}
.steps li[data-reached=true]::before{background:var(--ink)}
.steps button{width:32px;height:32px;padding:0;border-radius:50%;display:grid;place-items:center;border:1.5px solid var(--edge);background:transparent;color:var(--ink3);cursor:pointer;transition:color .16s ease,background-color .16s ease,border-color .16s ease,box-shadow .16s ease}
.steps button:hover{color:var(--ink);border-color:var(--ink3)}
.steps button[data-done=true]{background:var(--ink);border-color:var(--ink);color:var(--surface)}
.steps button[aria-current=step]{border-color:var(--ink);color:var(--ink);box-shadow:0 0 0 4px var(--track)}
.time-pill{display:flex;align-items:center;gap:10px;height:34px;padding:0 12px;border:1px solid var(--edge);border-radius:10px;background:var(--raised);font:700 14px/1 var(--font-num);font-variant-numeric:tabular-nums;white-space:nowrap}
.time-pill>span{display:inline-flex;align-items:center;gap:5px}
.time-pill>span+span{padding-left:10px;border-left:1px solid var(--edge)}
.time-pill>.tp-pct{gap:1px}
.tp-step{color:var(--ink2)}
.tp-pct i{font-style:normal;font-size:11px;color:var(--ink2)}
.tp-done svg{width:13px;height:13px}
.tp-stuck{color:var(--amber)}
.tp-stuck b{display:grid;place-items:center;width:16px;height:16px;border-radius:50%;border:1px solid var(--amber);background:rgba(246,187,66,.2);font-size:9.5px;line-height:1}
.drawer{position:fixed;top:0;right:0;bottom:0;width:min(580px,100vw);background:var(--surface);border-left:1px solid var(--edge);box-shadow:-24px 0 60px light-dark(rgba(58,48,92,.18),rgba(4,2,10,.6));z-index:3;display:flex;flex-direction:column;transform:translateX(100%);transition:transform .22s ease-out;visibility:hidden}
.drawer[data-open=true]{transform:none;visibility:visible}
.drawer header{display:flex;align-items:center;justify-content:space-between;padding:12px 12px 12px 18px;border-bottom:1px solid var(--edge)}
.drawer h2{margin:0;font:600 15px/1.2 var(--font-ui)}
.drawer .body{overflow:auto;padding:14px;flex:1}
@media(max-width:620px){.bar{top:10px;left:10px;right:10px;gap:5px}.legend{gap:7px;padding:6px 9px 6px 7px;font-size:11.5px;height:38px}.hb{gap:4px}.bird-ico{width:16px;height:16px}.seg{height:38px}.seg button{min-width:26px;padding:0 5px;font-size:13px}.tp-step{display:none!important}.time-pill>.tp-step+span{padding-left:0;border-left:0}.dock{gap:6px;padding:6px;bottom:10px}.icon-btn{width:22px}.icon-btn.play{width:30px;height:30px;margin:0 1px}.steps li+li::before{width:4px}.steps button{width:24px;height:24px}.steps svg.ico{width:13px;height:13px}.time-pill{gap:6px;padding:0 7px;font-size:12px;height:30px}.time-pill>span+span{padding-left:6px}}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
${css}</style></head><body>
<canvas id="stage" aria-label="Animated starling flock: each bird is an AI agent session, gathered around a shared board"></canvas>
<nav class="bar" aria-label="Demo controls">
  <div class="panel legend" title="Simulated offline demo"><span class="hb"><span class="bird-ico" data-bird="cobalt"></span>Antigravity</span><span class="hb"><span class="bird-ico" data-bird="jade"></span>Codex</span><span class="hb"><span class="bird-ico" data-bird="copper"></span>Claude</span></div>
  <div class="panel seg" role="group" aria-label="Flock size"><button type="button" data-scale="3" aria-pressed="true" title="3 birds" aria-label="3 birds">3</button><button type="button" data-scale="12" aria-pressed="false" title="12 birds" aria-label="12 birds">12</button><button type="button" data-scale="36" aria-pressed="false" title="36 birds" aria-label="36 birds">36</button></div>
  <span class="spacer"></span>
  <div class="panel goal-pill" title="Swarm goal"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><circle cx="8" cy="8" r="2.2" fill="currentColor" stroke="none"/></svg><span>Ship cross-harness release safely</span></div>
  <span class="spacer"></span>
  <button type="button" class="panel hud-btn" id="inspect" aria-expanded="false" aria-controls="inspector" aria-label="Open inspector" title="Inspector"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.8" y="2.6" width="12.4" height="10.8" rx="2.4"/><path d="M10 2.6v10.8"/></svg></button>
</nav>
<div class="panel dock" role="group" aria-label="Story">
  <div class="transport"><button type="button" class="icon-btn" id="step-prev" aria-label="Previous step" title="Previous step (←)"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 3.5v9"/><path d="M12 3.6 6.4 8l5.6 4.4Z" fill="currentColor"/></svg></button><button type="button" id="play" class="icon-btn play" aria-label="Play story" title="Play story"></button><button type="button" class="icon-btn" id="step-next" aria-label="Next step" title="Next step (→)"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M12 3.5v9"/><path d="M4 3.6 9.6 8 4 12.4Z" fill="currentColor"/></svg></button></div>
  <ol class="steps" id="steps"></ol>
  <output class="time-pill" id="progress" aria-live="polite"></output>
  <div id="caption" hidden></div>
</div>
<aside class="drawer" id="inspector" data-open="false" aria-label="Inspector" aria-hidden="true"><header><h2>Inspector</h2><button type="button" class="icon-btn" id="inspect-close" aria-label="Close inspector" title="Close"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg></button></header><div class="body"><div id="swarm-root"></div></div></aside>
<script>${js}</script></body></html>`;
await writeFile(new URL('demo.html', dir), html);
console.log(`Built self-contained ui/demo.html (${MODULES.join(' + ')})`);
