// Build an offline report from scored trials. Keep local paths and incidental logs out of the file.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkTrial, compare as contrast } from './stats.mjs';
import { audit, parseVrp } from './verify.mjs';

const [, , dataDir, resultsDir, output] = process.argv;
if (process.argv.length !== 5) throw new Error('Usage: node visualize.mjs DATA_DIR RESULTS_DIR OUTPUT.html');
const read = file => readFileSync(file, 'utf8');
const verified = audit(dataDir, resultsDir, JSON.parse(read(join(import.meta.dirname, 'instances.json'))));
const instances = {};
const trials = readdirSync(resultsDir).filter(file => /^X-.*\.json$/.test(file)).sort().map(file => {
  const { instance, seed, optimum, arms } = JSON.parse(read(join(resultsDir, file)));
  instances[instance] ??= parseVrp(read(join(dataDir, instance + '.vrp')));
  if (Object.values(arms).some(arm => 'proposals' in arm)) checkTrial({ instance, seed, optimum, arms });
  for (const name of ['exchange', 'pooled']) {
    const { origins } = arms[name];
    if (name === 'pooled' && !origins) continue;
    if (!origins?.every(origin => /^[A-D](\+[A-D])*$/.test(origin))) {
      throw new Error(file + ' requires ' + name + ' route origins such as A or A+C');
    }
  }
  return { instance, seed, optimum, arms: Object.fromEntries(
    Object.entries(arms).map(([name, { cost, routes, proposals, cpuMs, origins, bestProposal }]) => [name, {
      cost, routes, proposals, cpuMs, bestProposal, origins: ['exchange', 'pooled'].includes(name) ? origins : undefined
    }])
  ) };
});
if (trials.length !== verified.trials) throw new Error('Trial count changed during verification');
const primary = contrast(trials, 'exchange', 'independent');
const groups = [...Map.groupBy(trials, t => t.instance).values()];
const mean = values => values.reduce((a, b) => a + b, 0) / values.length;
const gap = (t, key) => 100 * (t.arms[key].cost - t.optimum) / t.optimum;
const means = Object.fromEntries(Object.keys(trials[0].arms).map(key =>
  [key, mean(groups.map(group => mean(group.map(t => gap(t, key)))))]
));

// Inline this function so opening the file never needs a server.
function report({ trials, instances, primary, means }, gap) {
  const el = id => document.getElementById(id);
  const number = n => n.toLocaleString('en-US');
  const pct = (n, digits = 2) => (n && Math.abs(n) < 10 ** -digits ? n.toPrecision(1) : n.toFixed(digits)) + '%';
  const sum = values => values.reduce((acc, n) => acc + n, 0);
  const names = {
    solo: 'Solo', homogeneous: 'All Codex', independent: 'Independent', pooled: 'Final pool', exchange: 'Exchange'
  };
  const keys = Object.keys(names);
  const { closed, ci, wins, ties, losses, totalDistanceSaved: distance, meanCostSaving } = primary;
  const plural = (n, word, many = word + 's') => number(n) + ' ' + (n === 1 ? word : many);
  const delta = n => n === 0 ? 'No change' : number(Math.abs(n)) + (n > 0 ? ' saved' : ' extra');

  el('sample').textContent = plural(primary.instances, 'instance') + '  /  ' + plural(trials.length, 'trial');
  el('finding').innerHTML = closed === null && means.exchange > 0 ? 'Exchange fell short of the optimum reached by independent search.'
    : !closed ? 'Exchange matched the mean gap of independent search.'
    : closed > 0 ? `Exchange closed <em>${pct(closed, 1)}</em> of the gap to the optimum.`
    : `Exchange widened the gap to the optimum by <em class="loss">${pct(-closed, 1)}</em>.`;
  el('comparison').innerHTML = `Sharing routes each round ${distance === 0 ? 'cost the same in total as'
    : (distance > 0 ? 'saved' : 'added') + ' <b>' + plural(Math.abs(distance), 'distance unit') + '</b> in total compared with'}
    taking the best of four independent searches. Mean savings per trial were <b>${pct(meanCostSaving)}</b>.`;
  if (ci.every(Number.isFinite) && primary.instances > 1) {
    el('interval').textContent = 'The 95% bootstrap interval for the share closed runs from ' + ci.map(v => pct(v, 1)).join(' to ') + '.';
  }
  if (trials.every(t => t.arms.exchange.proposals)) {
    const cpu = k => (sum(trials.map(t => t.arms[k].cpuMs)) / 1000).toFixed(1);
    el('budget').textContent = `Each method evaluated ${trials[0].arms.exchange.proposals} proposals per trial.
      Exchange used ${cpu('exchange')} CPU seconds in total and independent search used ${cpu('independent')}.`;
  }
  el('outcomes').textContent = [plural(wins, 'win'), plural(ties, 'tie'), plural(losses, 'loss', 'losses')].join(' / ');
  const largest = Math.max(...Object.values(means), 1e-9);
  el('chart').innerHTML = keys.map(k => `<div class="bar ${k}"><span>${names[k]}</span>
    <span class="track"><i style="width:${100 * means[k] / largest}%"></i></span>
    <span>${pct(means[k], 3)}</span></div>`).join('');

  const trial = el('trial'), solution = el('solution'), compare = el('compare'), route = el('route');
  const workers = { A: 'Codex', B: 'Codex', C: 'Claude', D: 'Claude', shared: 'Multiple workers', different: 'Different routes' };
  let focus = '', visible = [];
  trials.forEach((t, i) => trial.add(new Option(t.instance + '  ·  Seed ' + t.seed, i)));
  for (const k of ['exchange', 'pooled']) {
    if (trials.every(t => t.arms[k].origins)) solution.add(new Option(names[k], k));
  }
  solution.disabled = solution.options.length === 1;
  for (const k of keys) compare.add(new Option(names[k], k));
  compare.value = 'independent';

  // Map both solutions in the same Euclidean frame. On the comparison map,
  // trace entire tours serving stops selected on the first map.
  function map(data, arm, selected, origins) {
    const { coordinates } = data;
    const xs = coordinates.map(p => p[0]), ys = coordinates.map(p => p[1]);
    const x = Math.min(...xs), y = Math.min(...ys);
    const width = Math.max(...xs) - x, height = Math.max(...ys) - y;
    const scale = 464 / Math.max(width, height, 1);
    const points = coordinates.map(([u, v]) =>
      [250 + (u - x - width / 2) * scale, 250 - (v - y - height / 2) * scale].map(n => n.toFixed(2)));
    const layers = [[], []];
    arm.routes.forEach((stops, i) => {
      const active = stops.some(id => selected.has(id));
      if (!active && !el('context').checked) return;
      const color = !active ? 'muted' : !origins ? 'control' : focus.length === 1 ? focus
        : origins[i].includes('+') ? 'shared' : origins[i];
      const legs = el('legs').checked
        ? `<path class="legs" d="M${points[stops[0]]} L${points[0]} ${points[stops.at(-1)]}"/>` : '';
      const line = stops.map(id => points[id]).join(' ');
      const dots = stops.map(id => `<circle cx="${points[id][0]}" cy="${points[id][1]}" r="3.7"/>`).join('');
      layers[Number(active)].push(`<g class="${color}" ${origins && active ? 'data-tour="' + i + '"' : ''}>
        <title>Route ${i + 1} · ${plural(stops.length, 'stop')}${origins ? ' · ' + origins[i] : ''}</title>
        ${legs}<polyline points="${line}"/>${dots}</g>`);
    });
    return layers.flat().join('') + `<rect transform="translate(${points[0]}) rotate(45)" x="-7" y="-7" width="14" height="14"/>`;
  }

  function draw() {
    const t = trials[trial.selectedIndex], data = instances[t.instance], k = compare.value;
    const current = t.arms[solution.value], control = t.arms[k];
    const index = Number(route.value);
    const routes = index >= 0 ? [current.routes[index]] : visible;
    const selected = new Set(routes.flat());
    el('left').innerHTML = map(data, current, selected, current.origins);
    el('right').innerHTML = map(data, control, selected);
    const caption = key => number(t.arms[key].cost) + ' · ' + pct(gap(t, key)) + ' gap · ' + plural(t.arms[key].routes.length, 'route');
    el('solutionCost').textContent = caption(solution.value);
    el('compareCost').textContent = caption(k);
    el('difference').textContent = delta(control.cost - current.cost);
    el('difference').classList.toggle('loss', control.cost < current.cost);
    const shared = current.origins.filter(o => o.includes('+')).length;
    const better = current.bestProposal - current.cost;
    el('evidence').textContent = (Number.isSafeInteger(current.bestProposal)
      ? names[solution.value] + (better > 0 ? ' beat its best complete proposal by ' + plural(better, 'unit')
        : ' matched its best complete proposal at ' + number(current.cost)) + '. ' : '') +
      'Multiple workers proposed ' + shared + ' of the ' + current.routes.length + ' routes.';
    el('selection').textContent = index < 0
      ? plural(routes.length, 'route') + ' · ' + plural(selected.size, 'stop')
      : plural(selected.size, 'stop') + ' · Load ' +
        sum(routes[0].map(id => data.demands[id])) + ' / ' + data.capacity;
    el('context').disabled = !focus && index < 0;
  }

  function filter(key, keepRoute = false) {
    const { arms } = trials[trial.selectedIndex];
    const { origins, routes } = arms[solution.value];
    const canonical = r => (r[0] < r.at(-1) ? r : [...r].reverse()).join(',');
    const other = new Set(arms[compare.value].routes.map(canonical));
    const matches = (value, i) => value === 'different' ? !other.has(canonical(routes[i]))
      : origins[i].includes(value === 'shared' ? '+' : value);
    focus = routes.some((_, i) => matches(key, i)) ? key : '';
    for (const button of el('filters').children) {
      const value = button.dataset.worker;
      button.setAttribute('aria-pressed', value === focus);
      const count = routes.filter((_, i) => matches(value, i)).length;
      button.lastChild.textContent = count;
      button.disabled = !count;
    }
    const previous = route.value;
    route.replaceChildren(new Option('All visible routes', -1));
    visible = routes.filter((_, i) => {
      if (!matches(focus, i)) return false;
      route.add(new Option('Route ' + (i + 1) + ' · ' + origins[i], i, false, keepRoute && String(i) === previous));
      return true;
    });
    draw();
  }

  function select(i) {
    trial.selectedIndex = i;
    const t = trials[i], data = instances[t.instance];
    if (compare.value === solution.value) compare.value = solution.value === 'exchange' ? 'pooled' : 'exchange';
    for (const option of compare.options) option.disabled = option.value === solution.value;
    el('spec').textContent = plural(data.coordinates.length - 1, 'customer') + ' · Capacity ' +
      data.capacity + ' · Optimum ' + number(t.optimum);
    for (const row of el('rows').rows) row.classList.toggle('current', row.sectionRowIndex === i);
    filter('');
  }

  el('filters').innerHTML = Object.entries({ '': 'All routes', ...workers }).map(([id, label]) =>
    `<button type="button" data-worker="${id}"><i class="${id}">${id.length === 1 ? id : ''}</i>${label}<b></b></button>`
  ).join('');
  for (const button of el('filters').children) button.onclick = () => filter(focus === button.dataset.worker ? '' : button.dataset.worker);
  el('left').onclick = event => {
    const tour = event.target.closest('[data-tour]');
    route.value = !tour || route.value === tour.dataset.tour ? '-1' : tour.dataset.tour;
    draw();
  };
  for (const input of [route, el('legs'), el('context')]) input.onchange = draw;
  solution.onchange = () => select(trial.selectedIndex);
  compare.onchange = () => filter(focus, true);
  trial.onchange = () => select(trial.selectedIndex);
  el('prev').onclick = () => select((trial.selectedIndex + trials.length - 1) % trials.length);
  el('next').onclick = () => select((trial.selectedIndex + 1) % trials.length);
  el('prev').disabled = el('next').disabled = trials.length === 1;

  el('columns').innerHTML = ['Instance', 'Seed', 'Optimum', ...Object.values(names), 'Saved'].map(label =>
    `<th scope="col">${label}</th>`).join('');
  el('rows').innerHTML = trials.map((t, i) => {
    const best = Math.min(...keys.map(k => t.arms[k].cost));
    const cells = keys.map(k => `<td class="${t.arms[k].cost === best ? 'best' : ''}">${number(t.arms[k].cost)}</td>`).join('');
    const n = t.arms.independent.cost - t.arms.exchange.cost;
    return `<tr><th scope="row"><a href="#atlas" data-trial="${i}">${t.instance}</a></th>
      <td>${t.seed}</td><td>${number(t.optimum)}</td>${cells}
      <td class="${n < 0 ? 'loss' : n ? 'gain' : ''}">${number(n)}</td></tr>`;
  }).join('');
  el('rows').onclick = event => {
    const link = event.target.closest('a');
    if (link) select(Number(link.dataset.trial));
  };
  select(0);
}

const content = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>Starling · Route exchange</title>
<style>
  :root {
    --ink: #192d2a; --faint: #d7dbd1; --gray: #52615d; --green: #04685c; --paper: #fbfaf5;
    --mono: "SFMono-Regular", Consolas, "Liberation Mono", monospace; --serif: Georgia, "Times New Roman", serif;
  }
  * { box-sizing: border-box }
  body { background: var(--paper); color: var(--ink); margin: 0 auto; max-width: 1310px;
    padding: 0 clamp(16px, 4vw, 64px) 48px; font: 16px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif }
  header, .line, .picker, .toolbar, nav { display: flex; align-items: center; gap: 16px; flex-wrap: wrap }
  header, .line, .toolbar { justify-content: space-between }
  header { padding: 20px 0 17px; border-bottom: 2px solid }
  header strong { font: bold 24px var(--serif); letter-spacing: -1px }
  header small { display: inline-block; margin-left: 16px; padding-left: 16px; border-left: 1px solid var(--faint) }
  header small, nav, label, select, button, summary { font-size: 14px }
  a { color: inherit; text-underline-offset: 4px; text-decoration-color: #99afa6 }
  a:hover { color: var(--green); text-decoration-thickness: 2px }
  .lead { display: grid; grid-template-columns: 1.28fr 1fr; gap: 7%; align-items: center; padding: 40px 0 }
  h1, h2 { margin: 0; font-family: var(--serif); font-weight: 400; line-height: 1.06; letter-spacing: -.035em }
  h1 { font-size: clamp(40px,4.1vw,58px); text-wrap: balance }
  h2 { font-size: 34px }
  p { margin: 0; color: var(--gray) }
  em, .exchange, .gain, .best, #difference { color: var(--green) }
  .loss, #difference.loss { color: #a33724 }
  #comparison { margin-top: 18px; max-width: 58ch }
  #interval:not(:empty), #budget:not(:empty) { margin-top: 10px }
  .eyebrow, #outcomes { font: 12px/1.45 var(--mono); text-transform: uppercase; letter-spacing: .08em }
  .eyebrow { color: var(--gray) }
  #sample { margin-bottom: 15px }
  #chart { margin: 12px 0; display: grid; gap: 10px }
  .bar { display: grid; align-items: center; grid-template-columns: 98px minmax(0,1fr) 68px; gap: 10px; font-size: 14px }
  .bar span:last-child, #difference, #solutionCost, #compareCost, #selection { font: 13px/1.5 var(--mono) }
  .bar span:last-child { text-align: right }
  .bar.independent, .bar.exchange { font-weight: 650 }
  .track, .track i { display: block; height: 9px; background: #e8ebe2 }
  .track i { background: #a7b2ac }
  .independent i { background: #4a5f61 }
  .exchange i { background: var(--green) }
  .mini, .note { font-size: 14px; color: var(--gray) }
  .score { padding-top: 12px; border-top: 1px solid var(--faint); display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: baseline }
  section { border-top: 1px solid; padding: 26px 0 36px }
  .toolbar { margin-bottom: 22px }
  .picker { gap: 8px }
  button, select, summary { color: var(--ink); cursor: pointer; font-family: inherit }
  button, select { background: transparent; padding: 6px 10px; min-height: 38px; border-radius: 4px; border: 1px solid #b5bfb7 }
  #trial { font-family: var(--mono); max-width: 100% }
  .picker button { font-size: 18px; line-height: 1; min-width: 38px }
  button:hover, select:hover { background: #edf1e8 }
  button:active { transform: scale(.98) }
  :focus-visible { outline: 2px solid #166e8d; outline-offset: 2px }
  :disabled { cursor: default; opacity: .45 }
  .maps { display: grid; grid-template-columns: 1fr 1fr 220px; align-items: start; gap: 24px }
  figure { margin: 0; min-width: 0 }
  figcaption { padding-bottom: 11px }
  figcaption div { min-height: 38px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 3px }
  #solution { font-weight: 650; border-color: #76a095; color: var(--green) }
  #solutionCost, #compareCost { display: block; margin-top: 4px; color: var(--gray) }
  svg { width: 100%; display: block; background-color: #fffefa;
    background-image: radial-gradient(circle, #d9dfd5 1px, transparent 1px); background-size: 5% 5%;
    background-position: center; border: 1px solid var(--faint) }
  svg path, svg polyline { stroke: currentColor; stroke-width: 2.5; fill: none; stroke-linejoin: round }
  svg path { stroke-width: 1.4; opacity: .4 }
  svg circle, svg rect { stroke: #fffefa; stroke-width: 1.2; fill: currentColor }
  svg rect { stroke-width: 2 }
  svg .muted { color: #dfe4df }
  [data-tour] { cursor: pointer }
  [data-tour]:hover path { opacity: 1; stroke-width: 2 }
  [data-tour]:hover polyline { stroke-width: 4 }
  .A { color: #397322 } .B { color: #345eb0 } .C { color: #b94a27 } .D { color: #ad286c }
  .shared { color: #036b82 } .control { color: #4d6268 }
  aside { border-left: 1px solid var(--faint); padding-left: 20px }
  #filters { margin: 10px 0 14px; display: grid; gap: 1px }
  #filters button { display: flex; align-items: center; gap: 9px; text-align: left; padding: 4px 7px; border-color: transparent }
  #filters button[aria-pressed=true] { background: #e3ede6; border-color: #76a095 }
  #filters b { margin-left: auto; font: 13px var(--mono) }
  #filters i { width: 20px; height: 20px; display: grid; place-items: center; border-radius: 50%; border: 1px solid;
    font: bold 12px var(--mono) }
  #filters i.shared { background: currentColor }
  #filters i.different { border: 2px dashed var(--gray) }
  #route { width: 100%; margin: 5px 0 }
  #selection { margin: 4px 0 12px }
  aside label { display: block; margin-top: 6px }
  input { margin: 0 5px 0 0; accent-color: var(--green) }
  .note { margin-top: 15px; max-width: 100ch }
  #evidence { margin: 20px 0 0; font-weight: 600 }
  .depot { display: inline-block; width: 10px; height: 10px; background: var(--ink); transform: rotate(45deg); margin: 0 5px 0 2px }
  details { margin: 24px 0 0; border-top: 1px solid var(--faint); padding-top: 16px }
  summary { font-weight: 600 }
  details p { max-width: 82ch; font-size: 15px; margin-top: 12px }
  .scroll { max-width: 100%; overflow: auto; margin-top: 18px }
  table { border-collapse: collapse; width: 100%; font: 14px/1.3 var(--mono); white-space: nowrap }
  th, td { padding: 10px; text-align: right; border-bottom: 1px solid var(--faint); font-weight: normal }
  th:first-child { text-align: left; background-color: var(--paper); position: sticky; left: 0 }
  thead th, .best { font-weight: bold }
  thead th { border-bottom-color: var(--ink); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif }
  tr.current > *, tbody tr:hover > * { background-color: #e8efe7 }
  @media(max-width:1050px) {
    .maps { grid-template-columns: 1fr 1fr }
    aside { grid-column: 1 / -1; padding-left: 0; border: none }
    #filters { display: flex; flex-wrap: wrap; gap: 3px 10px }
    #filters button { gap: 6px }
    aside label { display: inline-block; margin-right: 12px }
    #route { width: auto }
    #selection { display: inline; margin-left: 12px }
  }
  @media(max-width:800px) {
    .lead { grid-template-columns: 1fr; gap: 26px; padding: 28px 0 }
    .maps { gap: 16px }
    .toolbar { gap: 12px }
    #selection { display: block; margin-left: 0 }
    #sample { margin-bottom: 10px }
    .line { gap: 5px }
  }
  @media(max-width:670px) {
    .maps { grid-template-columns: 1fr }
    header small { display: none }
    .picker { flex-wrap: nowrap; width: 100%; gap: 5px }
    #trial { flex: 1; min-width: 0; font-size: 13px }
    #filters { display: grid; grid-template-columns: 1fr 1fr; gap: 2px }
    #filters button { font-size: 13px; padding: 3px }
    .bar { gap: 6px }
    .score { flex-direction: column }
    table { font-size: 12px }
    th, td { padding: 9px 6px }
  }
  @media print {
    body { padding: 0 }
    nav, .picker button { display: none }
    .maps { grid-template-columns: 1fr 1fr }
    aside { grid-column: 1 / -1 }
    .scroll { overflow: visible }
    table { font-size: 9px }
    th, td { padding: 4px }
    tr, .maps { break-inside: avoid }
  }
</style></head>
<body>
<header>
  <div><strong>Starling</strong><small>Capacitated vehicle routing</small></div>
  <nav><a href="#atlas">Route atlas</a><a href="#results">Trial results</a></nav>
</header>
<main>
  <div class="lead">
    <div>
      <p id="sample" class="eyebrow"></p>
      <h1 id="finding"></h1>
      <p id="comparison"></p>
      <p id="interval" class="mini"></p>
    </div>
    <div>
      <div class="line"><strong>Mean gap to optimum</strong><span class="mini">Lower is better</span></div>
      <div id="chart"></div>
      <div class="score"><strong id="outcomes"></strong><span class="mini">Exchange by instance</span></div>
      <p id="budget" class="mini"></p>
    </div>
  </div>
  <section id="atlas" aria-labelledby="title">
    <div class="toolbar">
      <div><h2 id="title">Route atlas</h2><p id="spec" class="mini"></p></div>
      <div class="picker">
        <button type="button" id="prev" aria-label="Previous trial">←</button>
        <select id="trial" aria-label="Instance and seed"></select>
        <button type="button" id="next" aria-label="Next trial">→</button>
      </div>
    </div>
    <div class="maps">
      <figure>
        <figcaption><div><select id="solution" aria-label="Solution to inspect"></select><span id="difference" aria-live="polite"></span></div>
          <span id="solutionCost"></span></figcaption>
        <svg id="left" viewBox="0 0 500 500" role="img" aria-label="Selected routes by worker"></svg>
      </figure>
      <figure>
        <figcaption><div><label for="compare">Compare with</label><select id="compare"></select></div>
          <span id="compareCost"></span></figcaption>
        <svg id="right" viewBox="0 0 500 500" role="img" aria-label="Comparison routes serving selected customers"></svg>
      </figure>
      <aside>
        <strong>Filter routes</strong>
        <div id="filters" role="group" aria-label="Filter by worker"></div>
        <label for="route">Inspect a route</label>
        <select id="route"></select>
        <p id="selection" aria-live="polite"></p>
        <label><input id="legs" type="checkbox" checked> Show depot legs</label>
        <label><input id="context" type="checkbox" checked> Show other routes</label>
      </aside>
    </div>
    <p id="evidence"></p>
    <p class="note"><span class="depot"></span>The diamond marks the depot. Each dot is a customer. Select a worker or a colored route
      to highlight the routes serving those customers on both maps. Costs always cover the full solution.</p>
    <p class="note">Worker counts overlap when several searches proposed the same route.
      Exchange can include copies of shared solutions. Choose Final pool to see proposals made independently.
      Different routes are absent from the comparison in either direction.</p>
    <details><summary>How the five searches differ</summary>
      <p><b>Independent</b> keeps the four searches separate and takes their best complete solution.
        <b>Final pool</b> combines their routes only at the end. <b>Exchange</b> combines routes after each round and shares
        the best solution before the next round. All three use the same four policies designed by Codex and Claude.</p>
      <p><b>Solo</b> runs four policies designed in a single Codex session, passing the best solution from one search to the next.
        <b>All Codex</b> applies the exchange procedure to those same policies.</p>
      <p>All five use one solver. Matching proposal counts does not equalize CPU time or design cost.
        The main comparison tests sharing between searches. It cannot isolate a benefit from mixing models.</p>
    </details>
  </section>
  <section id="results" aria-labelledby="results-title">
    <h2 id="results-title">Trial results</h2>
    <p class="note">Choose an instance to inspect its routes. Bold values mark the shortest distance in each trial.
      Savings equal independent distance minus exchange distance.</p>
    <div class="scroll" tabindex="0" role="region" aria-label="Distances by trial">
      <table><thead><tr id="columns"></tr></thead><tbody id="rows"></tbody></table>
    </div>
    <p class="note">Each instance contributes equally to the mean percentage above the CVRPLIB optimum.
      Gap closed equals one minus the ratio of exchange to independent mean gaps. Wins, ties and losses
      compare the two searches by mean distance across seeds for each instance.</p>
  </section>
</main>
<noscript>Enable JavaScript to explore the embedded trial data.</noscript>
<script>(${report})(${JSON.stringify({ instances, trials, primary, means }).replaceAll('<', '\\u003c')}, ${gap})</script>
</body></html>
`;
writeFileSync(output, content);
