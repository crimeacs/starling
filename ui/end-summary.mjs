// R6: the end summary on the ended board. Four labelled rows the rider reads in ten seconds
// (Conclusion, What it means, Why it holds, Do next), laid over the card well of the ended board,
// under its "Ended · N% verified" header. A Summary | Cards switch flips back to the cards.
//
// The summary itself is built and checked by bridge/end-summary.mjs; this file only draws what it
// is given. The chips are Starling's reading of each citation: ink when it resolved, amber when it
// did not. What was not verified is on the top line, never behind "More"; with one exception: a
// summary Starling marks `finished` (the goal's file was accepted and nothing was worked on after
// that verdict) shows it under "More" as earlier work, so the card does not argue with itself.
// The accept of the delivered file is the one chip shown by default; the other citations are under "More".
// R11: a line is never cut. The four parts are whole sentences and are shown whole; when the well
// is too small for them the chips go first (they are under "More"), then the labels run in, and
// last the well scrolls. No ellipsis is ever put into a sentence here.
// The delivered file is on the card, under line one: its path, which a click copies (a page served
// over http cannot open a local file, and the bridge serves none).
// The styles live here (END_SUMMARY_CSS) so the live page and the demo share one source.

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rows = v => (Array.isArray(v) ? v : []);
const safeHref = v => (typeof v === 'string' && /^\/api\/source\?[\w=&%.-]+$/.test(v) ? v : '');

const ICON = {
  ok: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.4l3 3 6-6.6"/></svg>',
  warn: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.6l6 10.6H2z"/><path d="M8 6.6v3.2M8 11.6v.2"/></svg>',
  plain: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 8h7"/></svg>',
  chevron: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5L6 8l3.5-3.5"/></svg>',
  file: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5h5l3 3v8H4z"/><path d="M9 2.5v3h3"/></svg>',
};

export const END_SUMMARY_CSS = `
.es{position:fixed;z-index:8;display:flex;flex-direction:column;gap:5px;padding:8px 12px;border-radius:10px;background:var(--raised);color:var(--ink);font:500 12.5px/18px var(--font-ui);overflow:hidden;container-type:inline-size}
.es[hidden]{display:none}
.es[data-view=cards]{background:none;padding:5px 6px;pointer-events:none;height:auto!important}
.es[data-view=cards] .es-top>:not(.es-switch),.es[data-view=cards] .es-parts,.es[data-view=cards] .es-foot{display:none}
.es[data-view=cards] .es-switch{pointer-events:auto;margin-left:auto;box-shadow:0 1px 5px rgba(20,16,40,.12)}
.es[data-expanded=true]{z-index:20;height:auto!important;max-height:calc(100vh - var(--es-top,200px) - 96px);overflow:auto;box-shadow:var(--float);outline:1px solid var(--edge)}
.es-top{display:flex;align-items:center;gap:4px 8px;min-height:22px;flex:none}
.es-badge{display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 8px 0 6px;border-radius:7px;border:1px solid var(--edge);font-weight:650;font-size:12px;white-space:nowrap;color:var(--ink2);min-width:0;overflow:hidden;text-overflow:ellipsis}
.es-badge svg,.es-chip svg,.es-open svg{width:13px;height:13px;flex:none;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.es-badge[data-tone=ok]{color:var(--ink)}
.es-badge[data-tone=strong]{color:var(--surface);background:var(--ink);border-color:var(--ink)}
.es-badge[data-tone=warn],.es-open{color:color-mix(in srgb,var(--amber) 62%,var(--ink));border-color:color-mix(in srgb,var(--amber) 60%,var(--edge));background:color-mix(in srgb,var(--amber) 13%,var(--surface))}
.es-open{display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 8px 0 6px;border-radius:7px;border:1px solid;font-weight:650;font-size:12px;white-space:nowrap;font-variant-numeric:tabular-nums}
.es-by{color:var(--ink2);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.es-gap{flex:1 1 auto}
.es button{font:inherit;color:inherit;cursor:pointer}
.es-more{display:inline-flex;align-items:center;gap:3px;height:22px;padding:0 5px 0 7px;border:0;border-radius:7px;background:none;color:var(--ink2);font-weight:650;font-size:12px}
.es-more svg{width:12px;height:12px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;transition:transform .15s ease}
.es-more[aria-expanded=true] svg{transform:rotate(180deg)}
.es-more:hover{color:var(--ink);background:var(--track)}
.es-switch{display:inline-flex;gap:2px;padding:2px;border-radius:8px;background:var(--surface);border:1px solid var(--edge);flex:none}
.es-switch button{height:20px;padding:0 8px;border:0;border-radius:6px;background:none;color:var(--ink2);font-weight:650;font-size:12px;font-variant-numeric:tabular-nums}
.es-switch button:hover{color:var(--ink)}
.es-switch button[aria-pressed=true]{background:var(--ink);color:var(--surface)}
.es-parts{display:grid;grid-template-columns:max-content minmax(0,1fr);column-gap:14px;row-gap:4px;margin:0;min-height:0}
.es-parts dt{color:var(--ink2);font-weight:650;font-size:12px;white-space:nowrap}
.es-parts dd{margin:0;min-width:0}
.es-text{overflow-wrap:anywhere}
.es-lead .es-text{font-weight:650;font-size:13.5px;letter-spacing:-.005em}
.es[data-status=unverified] .es-text,.es[data-status=rejected] .es-text{color:var(--ink2);font-weight:500}
.es-file{display:inline-flex;align-items:flex-start;gap:5px;max-width:100%;margin-top:2px;padding:1px 7px 1px 5px;border:1px solid var(--edge);border-radius:6px;background:var(--surface);color:var(--ink);font:500 11.5px/17px var(--font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);text-align:left;overflow-wrap:anywhere}
.es-file svg{width:13px;height:13px;flex:none;margin-top:2px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.es-file i{font:650 11px/17px var(--font-ui);font-style:normal;color:var(--ink2);white-space:nowrap;margin-left:3px;padding-left:8px;border-left:1px solid var(--edge)}
.es-short{display:none}
.es-file:hover{border-color:var(--ink2)}
.es-file:hover i{color:var(--ink)}
.es-next{display:inline;margin:0;padding:0;list-style:none;counter-reset:es}
.es-next li{display:inline;counter-increment:es}
.es-next li::before{content:counter(es);display:inline-block;min-width:15px;height:15px;margin-right:5px;border-radius:50%;background:var(--track);color:var(--ink2);font:700 10.5px/15px var(--font-num);text-align:center;vertical-align:1px}
.es-next li+li{margin-left:10px}
.es-next.is-one li::before{display:none}
.es-chips{display:flex;flex-wrap:nowrap;gap:5px;margin-top:3px;overflow:hidden;min-width:0}
.es-chips.is-cut{-webkit-mask-image:linear-gradient(90deg,#000 calc(100% - 34px),transparent);mask-image:linear-gradient(90deg,#000 calc(100% - 34px),transparent)}
.es-chip{display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 7px 0 5px;border-radius:6px;border:1px solid var(--edge);background:var(--surface);color:var(--ink);font-weight:600;font-size:11.5px;white-space:nowrap;text-decoration:none;flex:0 0 auto;max-width:100%;overflow:hidden;text-overflow:ellipsis}
a.es-chip:hover,button.es-chip:hover{border-color:var(--ink2)}
.es-chip i{font-style:normal;color:var(--ink3);font-variant-numeric:tabular-nums}
.es-chip[data-ok=false]{color:color-mix(in srgb,var(--amber) 62%,var(--ink));border-color:color-mix(in srgb,var(--amber) 60%,var(--edge));background:color-mix(in srgb,var(--amber) 13%,var(--surface))}
.es-chip[data-ok=false] i{color:inherit;opacity:.75}
.es-chip[data-backs=false]{color:var(--ink2);font-weight:500}
.es-foot{display:none;color:var(--ink2);font-size:12px;border-top:1px solid var(--edge);padding-top:7px;margin-top:2px}
.es-foot p{margin:0}
.es-foot p+p{margin-top:3px}
.es-foot .es-open{margin-bottom:2px}
.es[data-expanded=true] .es-chips{flex-wrap:wrap}
.es[data-expanded=true] .es-chip{white-space:normal;height:auto;min-height:21px;padding-top:1px;padding-bottom:1px}
.es[data-expanded=true] .es-next{display:block}
.es[data-expanded=true] .es-next li{display:block}
.es[data-expanded=true] .es-next li+li{margin:3px 0 0}
.es[data-expanded=true] .es-next.is-one,.es[data-expanded=true] .es-next.is-one li{display:inline}
.es[data-expanded=true] .es-foot{display:block}
.es[data-expanded=true] .es-parts{row-gap:9px;flex:none}
.es-foot{flex:none}
.es[data-fit="2"] .es-chips,.es[data-fit="1"] .es-chips,.es[data-fit="0"] .es-chips{display:none}
.es[data-fit="1"] .es-parts,.es[data-fit="0"] .es-parts{display:block}
.es[data-fit="1"] .es-parts dt,.es[data-fit="0"] .es-parts dt{display:none}
.es[data-fit="1"] .es-parts dd+dt+dd,.es[data-fit="0"] .es-parts dd+dt+dd{margin-top:3px}
.es[data-fit="1"] .es-text::before,.es[data-fit="0"] .es-text::before{content:attr(data-label);margin-right:7px;color:var(--ink2);font:650 11px/18px var(--font-ui);letter-spacing:0}
.es[data-fit="0"]{z-index:12;height:auto!important;max-height:calc(100vh - var(--es-top,200px) - 96px);overflow-y:auto;overscroll-behavior:contain;box-shadow:var(--float);outline:1px solid var(--edge)}
@container (max-width:460px){
.es-top{flex-wrap:wrap}
.es-gap{display:none}
.es-switch{margin-left:auto}
.es-more span,.es-by{display:none}
.es-parts{display:block}
.es-parts dt{display:none}
.es-parts dd+dt+dd{margin-top:4px}
.es-text::before{content:attr(data-label);margin-right:7px;color:var(--ink2);font:650 11px/18px var(--font-ui);letter-spacing:0}
.es[data-expanded=true] .es-parts dd+dt+dd{margin-top:8px}
.es-dir{display:none}
.es-short{display:inline}
.es[data-expanded=true] .es-dir{display:inline}
.es[data-expanded=true] .es-short{display:none}
}
`;

// The path as shown: whole on a wide card; on a narrow one its folder gives way to "…/" (the
// whole path is still what a click copies, and "More" shows it). A line breaks after "/" or "_",
// and inside a word only when one stretch between them is longer than the line.
function fileLabel(path) {
  const cut = path.lastIndexOf('/') + 1;
  const text = part => esc(part).replace(/[/_]/g, mark => mark + '<wbr>');
  return cut > 1 ? `<span class="es-dir">${text(path.slice(0, cut))}</span><span class="es-short" aria-hidden="true">…/</span>${text(path.slice(cut))}` : text(path);
}

function chip(e) {
  const ref = e.kind === 'commit' ? String(e.ref || '').slice(0, 7) : e.kind === 'card' ? '' : e.ref ? `#${e.ref}` : '';
  const label = e.ok ? e.text : e.reason || e.text;
  // The tick is for a citation that backs the text. One that was found but backs nothing (a card,
  // a report of tests that failed or were not run) gets a plain mark.
  const found = e.ok && e.backs === false;
  const body = `${found ? ICON.plain : e.ok ? ICON.ok : ICON.warn}<span>${esc(label)}</span>${ref && !String(label).includes(ref) ? `<i>${esc(ref)}</i>` : ''}`;
  const title = `${e.kind}${ref ? ` ${ref}` : ''}: ${found ? 'Starling found this in the journal or git; it does not show that the work was accepted or passed its tests'
    : e.ok ? 'Starling found this in the journal or git' : 'this citation does not resolve'}`;
  const href = safeHref(e.href);
  const state = `data-ok="${e.ok === true}"${found ? ' data-backs="false"' : ''}`;
  if (href) return `<a class="es-chip" ${state} href="${esc(href)}" target="_blank" rel="noopener" title="${esc(title)}">${body}</a>`;
  if (e.card) return `<button type="button" class="es-chip" ${state} data-es-card="${esc(e.card)}" title="${esc(title)} · show the card">${body}</button>`;
  return `<span class="es-chip" ${state} title="${esc(title)}">${body}</span>`;
}

const duration = ms => { const m = Math.round(ms / 60000); return m < 60 ? `${m} min` : `${(m / 60).toFixed(m % 60 ? 1 : 0)} h`; };
const compact = n => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));

/** The summary as HTML. Pure: the same input gives the same string, in Node or a browser. */
export function renderEndSummary(summary, { view = 'summary', expanded = false, cards = null, copied = false } = {}) {
  if (!summary?.parts) return '';
  const p = summary.parts;
  const tone = summary.status === 'checked' ? 'strong' : summary.status === 'cited' ? 'ok'
    : summary.status === 'unverified' || summary.status === 'rejected' ? 'warn' : 'plain';
  // `facts.open` leaves out a card the accept of the delivery covers; a summary stored before it has the board's count.
  const open = Number.isInteger(summary.facts?.open) ? summary.facts.open : summary.facts?.cards ? summary.facts.cards.total - summary.facts.cards.verified : 0;
  const flags = rows(summary.flags).map(f => `<span class="es-chip" data-ok="false" title="A count in the text that Starling cannot stand behind">${ICON.warn}<span>says “${esc(f.claim)}” · ${esc(f.note || `board: ${f.board}`)}</span></span>`);
  const finished = summary.finished === true;
  const evidence = [...rows(summary.evidence).filter(e => !e.ok), ...rows(summary.evidence).filter(e => e.ok)];
  // The verdict on the delivered file stands alone until "More" is opened.
  const lead = evidence.find(e => e.delivery === true);
  const chips = (lead && expanded !== true ? [lead] : lead ? [lead, ...evidence.filter(e => e !== lead)] : evidence).map(chip);
  const earlier = finished && open > 0 ? `<p><span class="es-open" title="${esc(summary.notVerified || '')}">${ICON.warn}Earlier work not verified: ${open} card${open === 1 ? '' : 's'}</span></p>` : '';
  const next = rows(p.next);
  // The file the rider opens, as Starling found it (never the author's wording).
  const path = typeof summary.deliverable?.path === 'string' ? summary.deliverable.path.trim() : '';
  const file = path ? `<button type="button" class="es-file" data-es-copy="${esc(path)}" title="Copy the path of the delivered file">${ICON.file}<span>${fileLabel(path)}</span><i>${copied ? 'Copied' : 'Copy path'}</i></button>` : '';
  const foot = [
    earlier,
    summary.notVerified ? `<p>${esc(summary.notVerified)}</p>` : '',
    summary.check?.reason ? `<p>@${esc(summary.check.by)}: ${esc(summary.check.reason)}</p>` : '',
    summary.note ? `<p>${esc(summary.note)}</p>` : '',
    (() => {
      const f = summary.facts || {};
      const spent = [Number.isFinite(f.activeMs) && f.activeMs > 0 ? `${duration(f.activeMs)} worked` : '', Number.isFinite(f.tokens) && f.tokens > 0 ? `${compact(f.tokens)} tokens` : '',
        f.merges ? `${f.merges} merge${f.merges === 1 ? '' : 's'} into main` : ''].filter(Boolean);
      return spent.length ? `<p>${esc(spent.join(' · '))}</p>` : '';
    })(),
  ].join('');
  // The label is a <dt> on a wide board and a run-in prefix of the text on a narrow one (data-label).
  const part = (cls, label, text, extra = '') => `<dt>${label}</dt><dd class="${cls}"><div class="es-text" data-label="${label}">${text}</div>${extra}</dd>`;
  return `<section class="es" data-status="${esc(summary.status)}" data-view="${view === 'cards' ? 'cards' : 'summary'}" data-expanded="${expanded === true}" aria-label="End summary">`
    + '<header class="es-top">'
    + `<span class="es-badge" data-tone="${tone}" title="${esc(summary.statusLabel)}">${tone === 'warn' ? ICON.warn : tone === 'plain' ? '' : ICON.ok}${esc(summary.statusLabel)}</span>`
    + (summary.author ? `<span class="es-by">written by @${esc(summary.author)}</span>` : '')
    + (open > 0 && !finished ? `<span class="es-open" title="${esc(summary.notVerified || '')}">${ICON.warn}${open} of ${summary.facts.cards.total} not verified</span>` : '')
    + '<span class="es-gap"></span>'
    + `<button type="button" class="es-more" data-es-more aria-expanded="${expanded === true}" aria-label="${expanded ? 'Show less of the summary' : 'Show the whole summary'}"><span>${expanded ? 'Less' : 'More'}</span>${ICON.chevron}</button>`
    + '<div class="es-switch" role="group" aria-label="What the ended board shows">'
    + `<button type="button" data-es-view="summary" aria-pressed="${view !== 'cards'}">Summary</button>`
    + `<button type="button" data-es-view="cards" aria-pressed="${view === 'cards'}">Cards${Number.isFinite(cards) ? ` ${cards}` : ''}</button>`
    + '</div></header>'
    + '<dl class="es-parts">'
    + part('es-lead', 'Conclusion', esc(p.conclusion), file)
    + part('es-rest', 'What it means', esc(p.means))
    + part('es-rest', 'Why it holds', esc(p.why), chips.length || flags.length ? `<div class="es-chips">${flags.join('')}${chips.join('')}</div>` : '')
    + part('es-rest', 'Do next', `<ol class="es-next${next.length === 1 ? ' is-one' : ''}">${next.map(a => `<li>${esc(a)}</li>`).join('')}</ol>`)
    + '</dl>'
    + (foot ? `<footer class="es-foot">${foot}</footer>` : '')
    + '</section>';
}

/**
 * Mount the summary over the stage. `stage` is the object mountFlockStage returns (boardBody(),
 * focus()); `canvas` is its canvas. Returns { update(stageModel, { replaying, swarmId }) }.
 */
export function mountEndSummary({ stage, canvas, doc = globalThis.document, win = globalThis.window }) {
  const style = doc.createElement('style');
  style.textContent = END_SUMMARY_CSS;
  doc.head.appendChild(style);
  const host = doc.createElement('div');
  host.hidden = true;
  doc.body.appendChild(host);
  const state = { key: '', view: 'summary', expanded: false, shown: '', summary: null, cards: null, copied: false };
  let copyTimer = 0;

  const place = () => {
    const el = host.firstElementChild;
    if (!el || host.hidden) return;
    const body = stage.boardBody?.();
    if (!body) return;
    const origin = canvas.getBoundingClientRect();
    const top = Math.round(origin.top + body.y);
    el.style.left = `${Math.round(origin.left + body.x)}px`;
    el.style.top = `${top}px`;
    el.style.width = `${Math.round(body.w)}px`;
    el.style.height = `${Math.round(body.h)}px`;
    el.style.setProperty('--es-top', `${top}px`);
    fit(el);
  };
  // The well is as tall as the board makes it, and the four parts are shown whole. Give up what
  // is not a sentence until they fit: 3 = everything, 2 = without the chips (they are under
  // "More"), 1 = the labels run into the text, which gives each line the full width, 0 = the same,
  // and the well grows past the board to the height of its text (a phone: the board is 230 px
  // high and the four lines need more), scrolling only when the window itself is too short.
  // A sentence is never cut.
  const fit = el => {
    if (state.view === 'cards' || state.expanded) { delete el.dataset.fit; return; }
    for (const level of ['3', '2', '1', '0']) {
      el.dataset.fit = level;
      if (el.scrollHeight <= el.clientHeight + 1) break;
    }
    const chips = el.querySelector('.es-chips');
    if (chips) chips.classList.toggle('is-cut', chips.scrollWidth > chips.clientWidth + 1);
  };
  const draw = () => {
    const html = renderEndSummary(state.summary, state);
    if (html !== state.shown) {
      state.shown = html;
      host.innerHTML = html;
    }
    host.hidden = !html;
    place();
  };
  host.addEventListener('click', event => {
    const target = event.target.closest?.('[data-es-view],[data-es-more],[data-es-card],[data-es-copy]');
    if (!target) return;
    if (target.dataset.esCopy) {
      // Best effort: a page without clipboard access still shows the path, which can be selected.
      Promise.resolve(win.navigator?.clipboard?.writeText?.(target.dataset.esCopy)).then(() => {
        state.copied = true;
        draw();
        win.clearTimeout(copyTimer);
        copyTimer = win.setTimeout(() => { state.copied = false; draw(); }, 1600);
      }).catch(() => {});
      return;
    }
    if (target.dataset.esView) {
      state.view = target.dataset.esView === 'cards' ? 'cards' : 'summary';
      state.expanded = false;
    } else if (target.dataset.esCard) {
      state.view = 'cards';
      state.expanded = false;
      stage.focus?.({ cardId: target.dataset.esCard });
    } else state.expanded = !state.expanded;
    draw();
  });
  win.addEventListener('keydown', event => {
    if (event.key === 'Escape' && state.expanded && !host.hidden) { state.expanded = false; draw(); }
  });
  let raf = 0;
  win.addEventListener('resize', () => {
    win.cancelAnimationFrame(raf);
    // The stage lays itself out on the same event; read its board after it has.
    raf = win.requestAnimationFrame(() => win.requestAnimationFrame(place));
  });

  return {
    update(stageModel, { replaying = false, swarmId = '' } = {}) {
      const summary = !replaying && stageModel?.lifecycle?.state === 'ended' && stageModel.endSummary?.parts ? stageModel.endSummary : null;
      const key = summary ? `${swarmId}|${summary.endedAt || ''}` : '';
      if (key !== state.key) Object.assign(state, { key, view: 'summary', expanded: false, copied: false });
      state.summary = summary;
      state.cards = Number.isFinite(Number(stageModel?.summary?.total)) ? Number(stageModel.summary.total) : null;
      draw();
    },
    /** For tests and hosts: what is on screen now. */
    state: () => ({ view: state.view, expanded: state.expanded, visible: !host.hidden }),
  };
}
