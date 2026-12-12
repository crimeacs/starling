// Recheck the full cohort before selecting examples. Never aggregate just the saved examples.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { check, summarize } from './holdout.mjs';
import { parseVrp } from './verify.mjs';

const [, , dataDir, resultsDir, output] = process.argv;
assert.equal(process.argv.length, 5, 'Usage: node splices.mjs DATA_DIR FOLLOWUP_DIR OUTPUT.html');
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const manifest = read(join(import.meta.dirname, 'heldout.json'));
const data = {};
const trials = readdirSync(resultsDir).filter(f => /^X-.*\.json$/.test(f)).sort().map(file => {
  const t = read(join(resultsDir, file));
  assert.equal(file, t.instance + '-' + t.seed + '.json');
  assert(Object.hasOwn(manifest, t.instance));
  if (!data[t.instance]) {
    const raw = readFileSync(join(dataDir, t.instance + '.vrp'));
    assert.equal(createHash('sha256').update(raw).digest('hex'), manifest[t.instance].sha256);
    data[t.instance] = parseVrp(raw.toString());
  }
  check(data[t.instance], t);
  return t;
});
assert(trials.length > 0, 'No saved trials');
const summary = summarize(trials);
const examples = trials.flatMap(t => {
  const w = t.arms.merge.witness;
  if (!w) return [];
  return [{ instance: t.instance, seed: t.seed, ...w, gain: w.bestComplete - w.cost,
    losing: w.components.filter(c => c.parentCost > w.original).length }];
}).sort((a, b) => b.gain - a.gain);
const points = Object.fromEntries(Object.entries(data).map(([name, d]) => [name, d.coordinates]));

function explore({ summary, examples, points }) {
  const $ = id => document.getElementById(id);
  const num = n => n.toLocaleString('en-US');
  const pct = (n, decimals = 2) => n === null ? 'undefined' : n.toFixed(decimals) + '%';
  const { primary: p, mechanisms, totals } = summary;
  $('scope').textContent = (p.trials < 96 ? 'Partial results · ' : '') + p.instances + ' instances · ' + p.trials + ' of 96 trials';
  $('finding').innerHTML = p.closed === null ? 'Winner selection reached the optimum in every trial.'
    : p.closed === 0 ? 'Merging and winner selection had equal mean gaps.'
    : p.closed > 0 ? `Merging closed <em>${pct(p.closed, 1)}</em> of the remaining gap.`
    : `Merging widened the gap by <em class="loss">${pct(-p.closed, 1)}</em>.`;
  $('summary').textContent = `The mean gap to the optimum went from ${pct(p.baselineGap, 3)} with winner selection to ${pct(p.candidateGap, 3)} with merging. Merging ${p.totalDistanceSaved >= 0 ? 'saved' : 'added'} ${num(Math.abs(p.totalDistanceSaved))} distance units in total. Mean savings per trial were ${pct(p.meanCostSaving, 3)}.`;
  if (p.instances > 1 && p.ci.every(Number.isFinite)) {
    $('confidence').textContent = '95% bootstrap interval for gap closed · ' + p.ci.map(x => pct(x, 1)).join(' to ');
  }
  const labels = { private: 'Private', serial: 'Serial', winner: 'Winner', merge: 'Merge' };
  const max = Math.max(...Object.values(totals).map(a => a.meanGap), 1e-9);
  $('scores').innerHTML = Object.entries(labels).map(([key, label]) => {
    const a = totals[key];
    return `<tr class="${key}"><th>${label}</th><td><div class="track"><i style="width:${a.meanGap * 100 / max}%"></i></div></td>
      <td>${pct(a.meanGap, 3)}</td><td>${(a.totalCpuMs / 1000).toFixed(1)} s</td></tr>`;
  }).join('');
  $('wins').textContent = `Merge vs winner by instance · ${p.wins} wins / ${p.ties} ties / ${p.losses} losses · Sign test p = ${p.signTestP.toPrecision(3)}`;
  const { splices, losingSplices } = mechanisms;
  $('mechanism').textContent = `In ${splices.blocks} blocks across ${splices.trials} trials, a merge beat both the starting plan and every complete proposal. In ${losingSplices.blocks} of those blocks across ${losingSplices.trials} trials, it used a change from a proposal that was worse than the starting plan.`;
  if (!examples.length) {
    $('atlas').hidden = true;
    return;
  }

  const picker = $('trial'), lane = $('lane'), changes = $('changes');
  let selected = -1;
  const authors = { A: 'Codex', B: 'Codex', C: 'Claude', D: 'Claude' };
  examples.forEach((x, i) => picker.add(new Option(`${x.instance} · Seed ${x.seed} · +${x.gain}${x.losing ? ' *' : ''}`, i)));
  // Default to the fully replayed illustration when it is in this cohort.
  const featured = examples.findIndex(x => x.instance === 'X-n313-k71' && x.seed === 17);
  picker.selectedIndex = featured >= 0 ? featured : Math.max(0, examples.findIndex(x => x.losing));
  $('largest').onclick = () => { picker.selectedIndex = 0; choose(); };
  $('loser').disabled = !examples.some(x => x.losing);
  $('loser').onclick = () => { picker.selectedIndex = examples.findIndex(x => x.losing); choose(); };

  function choose() {
    const w = examples[picker.selectedIndex];
    selected = -1;
    lane.replaceChildren(new Option('All workers', ''));
    for (const key of Object.keys(authors)) {
      if (w.components.some(c => c.lane === key)) lane.add(new Option(key + ' · ' + authors[key], key));
    }
    $('block').textContent = `Block ${w.block} of 12`;
    $('original').textContent = num(w.original);
    $('best').textContent = num(w.bestComplete);
    $('after').textContent = num(w.cost);
    $('gain').textContent = num(w.gain);
    $('detail').textContent = `${w.losing} of ${w.components.length} changes came from losing proposals. Together all changes saved ${num(w.original - w.cost)} units against the starting plan.`;
    changes.innerHTML = w.components.map((c, i) => `<tr><th><button class="${c.lane}" data-index="${i}">${i + 1} · ${c.lane} ${authors[c.lane]}</button></th>
      <td class="${c.parentCost > w.original ? 'loss' : ''}">${num(c.parentCost)}${c.parentCost > w.original ? ' *' : ''}</td><td>${num(c.saving)}</td></tr>`).join('');
    draw();
  }

  // Both panels always use the same coordinates. There is no record of untouched
  // routes for this block, so show only their customer locations as context.
  function draw() {
    const w = examples[picker.selectedIndex], xy = points[w.instance];
    const active = w.components.map((c, i) => selected >= 0 ? i === selected : !lane.value || lane.value === c.lane);
    const context = $('context').checked, legs = $('legs').checked;
    const ids = new Set(w.components.flatMap((c, i) => active[i] ? c.before.flat() : []));
    const frame = xy.filter((_, i) => context || ids.has(i) || (!i && legs));
    const limits = axis => {
      const a = frame.map(p => p[axis]);
      return [Math.min(...a), Math.max(...a)];
    };
    const [xmin, xmax] = limits(0), [ymin, ymax] = limits(1);
    const unit = 460 / Math.max(xmax - xmin, ymax - ymin, 1);
    const coords = xy.map(([x, y]) => [250 + (x - (xmin+xmax)/2) * unit, 250 - (y - (ymin+ymax)/2) * unit].map(v => v.toFixed(2)));
    const dot = (id, r) => `<circle cx="${coords[id][0]}" cy="${coords[id][1]}" r="${r}"/>`;
    const background = context ? xy.map((_, i) => i && !ids.has(i) ? dot(i, 2.5) : '').join('') : '';
    const depot = context || legs ? `<rect x="-6" y="-6" width="12" height="12" transform="translate(${coords[0]}) rotate(45)"/>` : '';
    for (const side of ['before', 'merged']) {
      const routes = w.components.map((c, i) => {
        if (!active[i]) return '';
        const paths = (side === 'before' ? c.before : c.after).map(r => {
          const stem = legs ? `<path d="M${coords[r[0]]}L${coords[0]} ${coords[r.at(-1)]}"/>` : '';
          return stem + `<polyline points="${r.map(id => coords[id]).join(' ')}"/>` + r.map(id => dot(id, 4)).join('');
        });
        return `<g class="${c.lane}" data-index="${i}"><title>Change ${i + 1} · ${c.lane} · ${c.saving} saved</title>${paths.join('')}</g>`;
      });
      $(side).innerHTML = background + routes.join('') + depot;
    }
    for (const [i, row] of [...changes.rows].entries()) {
      row.hidden = !!lane.value && lane.value !== w.components[i].lane;
      row.querySelector('button').setAttribute('aria-pressed', selected === i);
    }
    const total = w.components.reduce((s, c, i) => s + (active[i] ? c.saving : 0), 0);
    $('focus').textContent = num(ids.size) + ' customers · ' + num(total) + ' units saved locally';
  }

  for (const part of [changes, $('before'), $('merged')]) part.onclick = e => {
    const target = e.target.closest('[data-index]');
    if (!target) return;
    const i = Number(target.dataset.index);
    selected = selected === i ? -1 : i;
    draw();
  };
  picker.onchange = choose;
  lane.onchange = () => { selected = -1; draw(); };
  $('legs').onchange = $('context').onchange = draw;
  choose();
}

writeFileSync(output, `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>Starling · Can a losing plan contain a winning change?</title>
<style>
:root{--ink:#192d2a;--gray:#52615d;--rule:#d7dbd1;--teal:#04685c;--serif:Georgia,serif}
*{box-sizing:border-box}
body{margin:auto;max-width:1360px;padding:0 4% 42px;background:#fbfaf5;color:var(--ink);font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-variant-numeric:tabular-nums}
header,.line,.picker{display:flex;align-items:center;flex-wrap:wrap;justify-content:space-between;gap:10px}
header{border-bottom:2px solid;padding:16px 0;font-size:14px}
header b{font:bold 24px var(--serif);letter-spacing:-1px}
.lead{display:grid;grid-template-columns:1.15fr 1fr;gap:6%;padding:32px 0;align-items:center}
h1,h2{margin:0;font-family:var(--serif);line-height:1.06;letter-spacing:-.035em;font-weight:400;text-wrap:balance}
h1{font-size:clamp(39px,4.2vw,56px)}
h2{font-size:33px}
p{margin:12px 0 0;color:var(--gray)}
.small,label{font-size:14px}
#scope,#block{font:12px/1.5 ui-monospace,monospace;text-transform:uppercase;letter-spacing:.08em;margin:0 0 10px}
em,.merge,#gain{color:var(--teal)}
.loss{color:#a43120}
table{border-collapse:collapse;width:100%;white-space:nowrap;font-size:14px;text-align:right}
th,td{border-bottom:1px solid var(--rule);padding:7px 4px}
th:first-child{text-align:left;padding-left:0}
thead th{font-size:12px;color:var(--gray);font-weight:500}
.track,.track i{height:9px;background:#e5e8de}
.track{min-width:40px}
.track i{display:block;background:#a7b2ac}
.winner i{background:#4a5f61}
.merge i{background:var(--teal)}
#mechanism{border-top:1px solid var(--rule);margin:0;padding:19px 0;color:var(--ink);font-size:17px}
section,details{border-top:1px solid;padding:22px 0}
.picker{justify-content:flex-start;gap:8px}
select,button{cursor:pointer;font:inherit;font-size:14px;padding:7px 9px;min-height:36px;border:1px solid #b5bfb7;color:inherit;background:transparent;border-radius:4px;max-width:100%}
button:hover,select:hover,button[aria-pressed=true]{background:#e3ede6;border-color:var(--teal)}
:focus-visible{outline:2px solid #166e8d;outline-offset:2px}
:disabled{opacity:.45;cursor:default}
.metrics{display:grid;grid-template-columns:repeat(4,1fr);margin-top:20px;border-block:1px solid var(--rule);padding:12px 0;gap:10px}
.metrics span{display:block;font-size:13px;color:var(--gray)}
.metrics b{font:30px/1.25 var(--serif)}
.maps{display:grid;grid-template-columns:1fr 1fr 280px;gap:22px;align-items:start;margin-top:20px}
figure{margin:0}
figcaption{font-weight:600;margin-bottom:9px}
svg{display:block;width:100%;background:#fffefa;border:1px solid var(--rule);color:#c6cec9}
svg circle,svg rect{stroke:#fffefa;stroke-width:1.2;fill:currentColor}
svg rect{fill:var(--ink)}
svg path,svg polyline{fill:none;stroke:currentColor;stroke-width:2.6;stroke-linejoin:round}
svg path{stroke-width:1.6;opacity:.35}
g{cursor:pointer}
g:hover polyline{stroke-width:4}
.A{color:#087362}.B{color:#295dae}.C{color:#b94a27}.D{color:#aa296b}
aside select{width:100%}
aside label{display:block;margin-top:8px}
input{accent-color:var(--teal)}
#changes button{font-weight:600}
#changes td,#changes th{padding-block:4px}
summary{cursor:pointer;font-weight:600}
details p{max-width:80ch}
@media(max-width:1050px){.maps{grid-template-columns:1fr 1fr}aside{grid-column:1/-1}aside select{max-width:330px}}
@media(max-width:850px){.lead{grid-template-columns:1fr;gap:20px}}
@media(max-width:660px){.maps{grid-template-columns:1fr}.metrics{grid-template-columns:1fr 1fr}#trial{width:100%}header{gap:3px}.track{min-width:12px}}
</style></head>
<body>
<header><b>Starling</b><span>Vehicle routing / Can a losing plan contain a winning change?</span></header>
<main>
<div class="lead">
<div><p id="scope"></p><h1 id="finding"></h1><p id="summary"></p><p class="small" id="confidence"></p></div>
<div><strong>Final plans · Lower gaps are better</strong>
<table><thead><tr><th>Method</th><th style="width:35%"></th><th>Mean gap</th><th>Total CPU</th></tr></thead><tbody id="scores"></tbody></table>
<p id="wins" class="small"></p></div></div>
<p id="mechanism"></p>
<section id="atlas">
<div class="line"><h2>Inside a merge</h2><div class="picker">
<select id="trial" aria-label="Recorded example ranked by gain"></select>
<button id="loser">Best with a losing plan</button><button id="largest">Largest gain</button></div></div>
<p class="small">One recorded block per trial with a successful merge, ranked by gain over the best complete plan available in that block.
An asterisk marks a losing proposal or a block that used one.</p>
<div class="metrics" aria-live="polite">
<div><span>Starting distance</span><b id="original"></b></div>
<div><span>Best complete plan</span><b id="best"></b></div>
<div><span>Merged distance</span><b id="after"></b></div>
<div><span>Gain over best complete</span><b id="gain"></b></div></div>
<p><strong id="block"></strong> · <span id="detail"></span></p>
<div class="maps">
<figure><figcaption>Before · Starting routes</figcaption><svg viewBox="0 0 500 500" role="img" aria-label="Previous routes" id="before"></svg></figure>
<figure><figcaption>After · Merged routes</figcaption><svg viewBox="0 0 500 500" role="img" aria-label="Replacement routes" id="merged"></svg></figure>
<aside>
<select id="lane" aria-label="Filter by worker"></select>
<table><thead><tr><th>Change</th><th>Full proposal</th><th>Saved</th></tr></thead><tbody id="changes"></tbody></table>
<p id="focus" class="small" aria-live="polite"></p>
<label><input type="checkbox" id="context" checked> Show other customers</label>
<label><input type="checkbox" id="legs" checked> Show depot legs</label>
</aside></div>
<p class="small">Select a change on either map or in the table to isolate it. Select it again to reset.
Colors identify the worker who proposed the replacement. The diamond marks the depot. Gray dots show other customers.
Both maps show only the affected routes. Turn off both checkboxes to zoom in.</p>
</section>
<details><summary>How the comparison works</summary>
<p>All four methods used the same four search policies and evaluated 384 proposals per trial in 12 blocks.
Private kept each worker’s search separate. Serial passed improvements to the next worker. Winner shared the best complete plan after each block.</p>
<p>Merge also tried combining changes that served separate customer groups. Each change replaced whole routes while serving exactly the same customers.
A losing proposal cost more than the starting plan. Its local change could still save distance.
The best complete plan includes the starting plan. Block gains do not measure the final advantage over the winner method.</p>
<p>The main comparison includes every trial, including those with no successful merge. Gap closed equals one minus the ratio of mean gaps to the published optimum.
Wins and the paired bootstrap interval use instance means across seeds. The sign test excludes ties.
The mix of Codex and Claude policies stayed fixed.</p>
</details>
</main><script>(${explore})(${JSON.stringify({ summary, examples, points }).replaceAll('<', '\\u003c')})</script></body></html>
`);
