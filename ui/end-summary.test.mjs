// The ended board's summary panel (item R6): what the pure renderer writes, and what the demo's
// ended state feeds it. No browser: how it looks is judged from screenshots, not here.
// Run: node --test ui/end-summary.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { END_SUMMARY_CSS, mountEndSummary, renderEndSummary } from './end-summary.mjs';
import { boardFacts, mechanicalSummary } from '../bridge/end-summary.mjs';
import { buildDemoSnapshot, compileFixture, loadFixture } from '../bridge/demo-server.mjs';

const base = (over = {}) => ({
  v: 1, swarm: 's', source: 'bird', author: 'tern', status: 'cited', statusLabel: 'Citations check out',
  parts: { conclusion: 'Notes work offline.', means: 'The next build can ship it.', why: 'The judge accepted the merge.', next: ['Ship to beta.', 'Watch the flag.'] },
  evidence: [{ kind: 'verdict', ref: 41, ok: true, text: '@jori accepted Merge conflicts', href: '/api/source?event=41', card: 'c1' }],
  flags: [], notVerified: '', facts: { cards: { total: 4, verified: 4 }, merges: 3, activeMs: 42 * 60000, tokens: 1250000 },
  ...over,
});
const order = (html, ...needles) => needles.map(n => { const i = html.indexOf(n); assert.ok(i >= 0, `missing: ${n}`); return i; });
const ascending = list => list.every((v, i) => i === 0 || v > list[i - 1]);

test('four labelled parts, in the founder\'s order, each with its text', () => {
  const html = renderEndSummary(base());
  assert.ok(ascending(order(html, '<dt>Conclusion</dt>', 'Notes work offline.', '<dt>What it means</dt>', 'The next build can ship it.',
    '<dt>Why it holds</dt>', 'The judge accepted the merge.', '<dt>Do next</dt>', 'Ship to beta.', 'Watch the flag.')));
  assert.equal((html.match(/<dt>/g) || []).length, 4);
  // The narrow board shows the label as a run-in prefix: every part carries it.
  for (const label of ['Conclusion', 'What it means', 'Why it holds', 'Do next']) assert.ok(html.includes(`data-label="${label}"`), label);
  assert.match(END_SUMMARY_CSS, /attr\(data-label\)/);
  // COUNTERFACTUAL: nothing to render is an empty string, not an empty panel.
  assert.equal(renderEndSummary(null), '');
  assert.equal(renderEndSummary({ status: 'cited' }), '');
});

test('text a bird wrote cannot become markup', () => {
  const evil = '<img src=x onerror=alert(1)>"\'';
  const html = renderEndSummary(base({
    author: evil, statusLabel: evil, notVerified: evil, note: evil,
    parts: { conclusion: evil, means: evil, why: evil, next: [evil] },
    evidence: [{ kind: 'test', ref: 7, ok: false, text: evil, reason: evil, card: evil }],
    flags: [{ claim: evil, board: evil }], check: { by: evil, reason: evil },
  }), { expanded: true });
  assert.ok(!html.includes('<img'), 'no tag from bird text');
  assert.ok(!/onerror=alert\(1\)>"/.test(html), 'quotes are escaped inside attributes');
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;&quot;&#39;'));
  // COUNTERFACTUAL: plain text passes through unchanged.
  assert.ok(renderEndSummary(base()).includes('Notes work offline.'));
});

test('a chip links only to the bridge\'s own source route', () => {
  const chipFor = href => renderEndSummary(base({ evidence: [{ kind: 'verdict', ref: 41, ok: true, text: 'accepted', href }] }));
  assert.match(chipFor('/api/source?event=41'), /<a class="es-chip" data-ok="true" href="\/api\/source\?event=41" target="_blank" rel="noopener"/);
  for (const bad of ['javascript:alert(1)', 'https://evil.example/api/source?event=1', '//evil.example', '/api/source?event=1"onclick="x', '/api/other?x=1']) {
    const html = chipFor(bad);
    assert.ok(!html.includes('<a '), `no link for ${bad}`);
    assert.ok(!html.includes('href='), `no href for ${bad}`);
    assert.ok(html.includes('accepted'), 'the chip still shows');
  }
  // A chip with a card and no link opens the card instead.
  assert.match(renderEndSummary(base({ evidence: [{ kind: 'card', ref: 'c9', ok: true, text: 'Sync queue', card: 'c9' }] })), /<button type="button" class="es-chip" data-ok="true" data-es-card="c9"/);
});

test('what does not hold is shown first and in the failing words', () => {
  const html = renderEndSummary(base({
    status: 'unverified', statusLabel: 'Unverified',
    flags: [{ claim: 'all cards are done', board: '1 of 4 verified' }],
    evidence: [
      { kind: 'verdict', ref: 126, ok: true, text: '@tula accepted Safari wipes the cache' },
      { kind: 'verdict', ref: 130, ok: false, text: '@jori rejected · #130', reason: '#130 is a REJECT by @jori' },
      { kind: 'test', ref: 999, ok: false, text: '#999', reason: "#999 is not in this swarm's journal for this goal" },
    ],
    facts: { cards: { total: 4, verified: 1 } },
  }));
  assert.ok(ascending(order(html, 'says “all cards are done” · board: 1 of 4 verified', '#130 is a REJECT by @jori', '#999 is not in this swarm', '@tula accepted Safari wipes the cache')),
    'count flags, then failed citations, then the ones that resolve');
  assert.ok(!html.includes('@jori rejected · #130'), 'a failed chip shows the reason, not the claim');
  assert.equal((html.match(/data-ok="false"/g) || []).length, 3);
  assert.match(html, /class="es-badge" data-tone="warn"/);
  assert.match(html, /data-status="unverified"/);
  // A count of something else that no cited report shows says so, instead of quoting the board.
  const uncited = renderEndSummary(base({ status: 'unverified', statusLabel: 'Unverified', flags: [{ claim: '14/14', board: '2 of 10 verified', note: 'no cited report says 14/14' }] }));
  assert.ok(uncited.includes('says “14/14” · no cited report says 14/14'));
  assert.ok(!uncited.includes('board: 2 of 10 verified'));
  // A citation that resolves but backs nothing (a card, a report of tests not run) has no tick.
  const TICK = 'M3.5 8.4l3 3 6-6.6';
  const plain = renderEndSummary(base({ status: 'unverified', statusLabel: 'Unverified', evidence: [{ kind: 'test', ref: 131, ok: true, backs: false, outcome: 'unclear', text: '@jori reported: "I did not run the tests."' }] }));
  const plainChip = plain.slice(plain.indexOf('class="es-chip"'), plain.indexOf('I did not run the tests'));
  assert.ok(plainChip.includes('data-backs="false"') && !plainChip.includes(TICK), plainChip);
  assert.match(plain, /title="test #131: Starling found this in the journal or git; it does not show that the work was accepted or passed its tests"/);
  // COUNTERFACTUAL: the same chip for a report that backs the text carries the tick.
  const ticked = renderEndSummary(base({ evidence: [{ kind: 'test', ref: 131, ok: true, backs: true, outcome: 'pass', text: '@jori reported: "41/41 pass."' }] }));
  const tickedChip = ticked.slice(ticked.indexOf('class="es-chip"'), ticked.indexOf('41/41 pass'));
  assert.ok(tickedChip.includes(TICK) && !tickedChip.includes('data-backs'), tickedChip);

  // COUNTERFACTUAL: with every citation resolving there is no amber chip at all.
  const clean = renderEndSummary(base());
  assert.ok(!clean.includes('data-ok="false"'));
  assert.match(clean, /class="es-badge" data-tone="ok"/);
});

test('open cards are counted on the top line, whatever the text says', () => {
  const html = renderEndSummary(base({ notVerified: 'Not verified, 8 of 10 cards: A, B (closed unverified).', facts: { cards: { total: 10, verified: 2 } } }));
  assert.match(html, /class="es-open" title="Not verified, 8 of 10 cards: A, B \(closed unverified\)\.">.*8 of 10 not verified<\/span>/);
  assert.ok(html.indexOf('es-open') < html.indexOf('es-parts'), 'above the four parts, so it shows without More');
  assert.match(html, /<footer class="es-foot"><p>Not verified, 8 of 10 cards/);
  // COUNTERFACTUAL: a fully verified board has no such chip.
  assert.ok(!renderEndSummary(base()).includes('es-open'));
});

test('the badge says who stands behind the summary', () => {
  const tone = (status, statusLabel) => renderEndSummary(base({ status, statusLabel })).match(/class="es-badge" data-tone="(\w+)"[^>]*>(?:<svg.*?<\/svg>)?([^<]*)</).slice(1);
  assert.deepEqual(tone('board', 'From the board · no bird wrote this'), ['plain', 'From the board · no bird wrote this']);
  assert.deepEqual(tone('unverified', 'Unverified'), ['warn', 'Unverified']);
  assert.deepEqual(tone('rejected', 'Rejected by @hobo'), ['warn', 'Rejected by @hobo']);
  assert.deepEqual(tone('cited', 'Citations check out'), ['ok', 'Citations check out']);
  assert.deepEqual(tone('checked', 'Checked by @hobo'), ['strong', 'Checked by @hobo']);
  assert.ok(renderEndSummary(base()).includes('written by @tern'));
  // COUNTERFACTUAL: Starling's own summary names no author.
  assert.ok(!renderEndSummary(base({ source: 'board', author: null, status: 'board', statusLabel: 'From the board' })).includes('written by'));
});

test('the switch and More carry their state', () => {
  const closed = renderEndSummary(base(), { cards: 4 });
  assert.match(closed, /data-view="summary" data-expanded="false"/);
  assert.match(closed, /data-es-more aria-expanded="false" aria-label="Show the whole summary"><span>More<\/span>/);
  assert.match(closed, /data-es-view="summary" aria-pressed="true">Summary</);
  assert.match(closed, /data-es-view="cards" aria-pressed="false">Cards 4</);
  const open = renderEndSummary(base(), { view: 'cards', expanded: true });
  assert.match(open, /data-view="cards" data-expanded="true"/);
  assert.match(open, /aria-expanded="true" aria-label="Show less of the summary"><span>Less<\/span>/);
  assert.match(open, /data-es-view="cards" aria-pressed="true">Cards</);
  // R11: a sentence is never cut. Nothing in the stylesheet clamps a line or puts an ellipsis into
  // a part; a well that is too small drops the chips, then runs the labels in, then scrolls.
  assert.doesNotMatch(END_SUMMARY_CSS, /line-clamp/);
  assert.doesNotMatch(END_SUMMARY_CSS, /\.es-text\{[^}]*(?:overflow:hidden|text-overflow)/);
  assert.match(END_SUMMARY_CSS, /\.es\[data-fit="2"\] \.es-chips,[^{]*\{display:none\}/);
  // At the last level the well takes the height of its text, past the board's frame, so "Do next" needs no scroll
  // inside the card (a phone); it scrolls only when the window is shorter than the text.
  assert.match(END_SUMMARY_CSS, /\.es\[data-fit="0"\]\{z-index:12;height:auto!important;max-height:calc\(100vh - var\(--es-top,200px\) - 96px\);overflow-y:auto/);
  // COUNTERFACTUAL: at every other level the well keeps the board's height.
  for (const level of ['1', '2', '3']) assert.doesNotMatch(END_SUMMARY_CSS, new RegExp(`\\.es\\[data-fit="${level}"\\]\\{[^}]*height:auto`));
});

test('one next action is a sentence, several are numbered; the footer says what it cost', () => {
  assert.match(renderEndSummary(base({ parts: { ...base().parts, next: ['Ship to beta.'] } })), /<ol class="es-next is-one"><li>Ship to beta\.<\/li><\/ol>/);
  assert.match(renderEndSummary(base()), /<ol class="es-next"><li>Ship to beta\.<\/li><li>Watch the flag\.<\/li><\/ol>/);
  assert.match(renderEndSummary(base()), /<p>42 min worked · 1\.3M tokens · 3 merges into main<\/p>/);
  // COUNTERFACTUAL: nothing spent and nothing open is no footer.
  assert.ok(!renderEndSummary(base({ facts: { cards: { total: 4, verified: 4 } } })).includes('es-foot'));
});

test('a board where most cards closed unverified reads as such', () => {
  const card = (i, lane, over = {}) => ({ id: `c${i}`, label: `Card ${i}`, lane, ...over });
  const board = [card(1, 'done', { judgedBy: 'r/jori' }), card(2, 'done', { judgedBy: 'r/jori' }),
    ...[3, 4, 5, 6, 7, 8, 9].map(i => card(i, 'closed', { closedAs: 'unverified' })), card(10, 'closed', { closedAs: 'not-started' })];
  const html = renderEndSummary(mechanicalSummary(boardFacts({ board, goal: 'Ship the release' }), { swarm: 'release', endedAt: '2026-12-06T10:00:00Z' }), { expanded: true });
  assert.match(html, /data-tone="plain"[^>]*>From the board · no bird wrote this</);
  assert.match(html, />8 of 10 not verified</);
  assert.match(html, />Not finished: the release is only partly verified\.</);
  assert.match(html, />Do not rely on it yet: 7 cards delivered without a verdict, 1 card never started\.</);
  // Eight names do not fit one line: Starling's own list of them is in the foot.
  assert.match(html, /<footer class="es-foot"><p>Not verified, 8 of 10 cards: Card 3, Card 4, Card 5, Card 6, Card 7, Card 8, Card 9 \(closed unverified\); Card 10 \(never started\)\.<\/p>/);
  // COUNTERFACTUAL: the same board fully judged says so and raises no amber.
  const all = renderEndSummary(mechanicalSummary(boardFacts({ board: board.map(c => ({ ...c, lane: 'done', judgedBy: 'r/jori', closedAs: undefined })), goal: 'Ship the release' }), { swarm: 'release', endedAt: '2026-12-06T10:00:00Z' }));
  assert.match(all, />Shipped, pending the combined check: the release\.</);
  assert.ok(!all.includes('es-open') && !all.includes('never started'));
});

test('R11: the delivered file is on the card under line one, as a path a click copies', () => {
  const path = '/srv/decks/acme/Jo_Doe_New_Hire_IntroSlide.pptx';
  const html = renderEndSummary(base({ deliverable: { path, eventId: 31989 } }));
  assert.match(html, new RegExp(`<dd class="es-lead"><div class="es-text" data-label="Conclusion">[^<]+</div><button type="button" class="es-file" data-es-copy="${path}" title="Copy the path of the delivered file">.*?<span><span class="es-dir">/<wbr>srv/<wbr>decks/<wbr>acme/<wbr></span><span class="es-short" aria-hidden="true">…/</span>Jo_<wbr>Doe_<wbr>New_<wbr>Hire_<wbr>IntroSlide.pptx</span><i>Copy path</i></button></dd>`));
  // A long name breaks after "/" or "_" (a <wbr> after each), not inside a word; the text and what a click copies are unchanged.
  assert.equal(html.match(/data-es-copy="([^"]*)"/)[1], path);
  assert.equal(html.match(/<button type="button" class="es-file"[^>]*>.*?<span>(.*?)<\/span><i>/)[1].replace(/<[^>]+>/g, '').replace('…/', ''), path);
  // COUNTERFACTUAL: a name with neither mark has no break to offer.
  assert.doesNotMatch(renderEndSummary(base({ deliverable: { path: 'report.md' } })), /<wbr>/);
  // A narrow card (a phone) gives the folder up for "…/", so the file's name is not pushed onto a third line; a click still copies
  // the whole path and "More" shows it. COUNTERFACTUAL: on a wide card the folder is shown and the mark is not.
  const narrow = END_SUMMARY_CSS.slice(END_SUMMARY_CSS.indexOf('@container (max-width:460px){'));
  const wide = END_SUMMARY_CSS.slice(0, END_SUMMARY_CSS.indexOf('@container (max-width:460px){'));
  assert.ok(narrow.includes('.es-dir{display:none}') && narrow.includes('.es-short{display:inline}') && narrow.includes('.es[data-expanded=true] .es-dir{display:inline}'));
  assert.ok(wide.includes('.es-short{display:none}') && !wide.includes('.es-dir{display:none}'));
  // A file with no folder has nothing to give up.
  assert.match(renderEndSummary(base({ deliverable: { path: 'report.md' } })), /<span>report\.md<\/span><i>Copy path<\/i>/);
  assert.match(renderEndSummary(base({ deliverable: { path } }), { copied: true }), /<i>Copied<\/i>/);
  // The path is Starling's, never markup: what a bird posted is escaped.
  assert.match(renderEndSummary(base({ deliverable: { path: 'a"><img src=x>.md' } })), /data-es-copy="a&quot;&gt;&lt;img src=x&gt;\.md"/);
  // COUNTERFACTUAL: a summary with no delivered file has no such button.
  for (const deliverable of [null, undefined, {}, { path: '  ' }]) assert.ok(!renderEndSummary(base({ deliverable })).includes('es-file'), JSON.stringify(deliverable));
  // The click copies the path and says so; nothing else on the panel changes.
  const copied = [];
  const listeners = {};
  const host = { hidden: true, innerHTML: '', firstElementChild: null, addEventListener: (name, fn) => { listeners[name] = fn; } };
  const doc = { createElement: tag => (tag === 'style' ? { textContent: '' } : host), head: { appendChild() {} }, body: { appendChild() {} } };
  const win = { addEventListener() {}, navigator: { clipboard: { writeText: text => { copied.push(text); return Promise.resolve(); } } }, setTimeout: () => 1, clearTimeout() {}, requestAnimationFrame() {}, cancelAnimationFrame() {} };
  const panel = mountEndSummary({ stage: {}, canvas: {}, doc, win });
  panel.update({ lifecycle: { state: 'ended' }, endSummary: base({ deliverable: { path } }), summary: { total: 4 } }, { swarmId: 's' });
  assert.match(host.innerHTML, /<i>Copy path<\/i>/);
  listeners.click({ target: { closest: () => ({ dataset: { esCopy: path } }) } });
  return Promise.resolve().then(() => Promise.resolve()).then(() => {
    assert.deepEqual(copied, [path]);
    assert.match(host.innerHTML, /<i>Copied<\/i>/);
    assert.deepEqual(panel.state(), { view: 'summary', expanded: false, visible: true });
  });
});

test('R11: a finished summary does not argue with itself: the open count and the other citations are under "More"', () => {
  const evidence = [
    { kind: 'verdict', ref: 31989, ok: true, delivery: true, text: '@judge accepted version 9b' },
    { kind: 'verdict', ref: 30007, ok: true, text: '@judge accepted Candidate v7', card: 'v7' },
    { kind: 'receipt', ref: 28638, ok: true, text: 'Journey map · signed off without a judge', card: 'r3' },
  ];
  const done = base({ finished: true, evidence, facts: { cards: { total: 10, verified: 8 } }, notVerified: 'Earlier work not verified, 2 cards from before the accepted version: A (closed unverified); B (never started).' });
  const head = html => html.slice(0, html.indexOf('<dl class="es-parts">'));
  const count = (html, text) => html.split(text).length - 1;
  const closed = renderEndSummary(done);
  // In the head: no amber count. By default one chip: the accept of the delivered file.
  assert.ok(!head(closed).includes('es-open'));
  assert.equal(count(closed, 'class="es-chip"'), 1);
  assert.match(closed, /<div class="es-chips"><span class="es-chip" data-ok="true"[^>]*>.*?<span>@judge accepted version 9b<\/span><i>#31989<\/i><\/span><\/div>/);
  // Under "More": the count as earlier work, the names, and every citation, the delivery's first.
  const open = renderEndSummary(done, { expanded: true });
  assert.ok(!head(open).includes('es-open'));
  assert.match(open, /<footer class="es-foot"><p><span class="es-open" title="[^"]*">.*?Earlier work not verified: 2 cards<\/span><\/p><p>Earlier work not verified, 2 cards from before the accepted version: /);
  assert.equal(count(open, 'class="es-chip"'), 3);
  assert.ok(open.indexOf('accepted version 9b') < open.indexOf('accepted Candidate v7'));
  // COUNTERFACTUAL: the same summary not finished (no accept, or work after it) keeps the amber count in the head and shows every chip.
  const doubt = renderEndSummary({ ...done, finished: false, evidence: evidence.map(({ delivery, ...row }) => row) });
  assert.match(head(doubt), /<span class="es-open" title="[^"]*">.*?2 of 10 not verified<\/span>/);
  assert.equal(count(doubt, 'class="es-chip"'), 3);
  assert.ok(!renderEndSummary({ ...done, finished: false }, { expanded: true }).includes('Earlier work not verified: 2 cards'));
  // The count is the summary's own (`facts.open`): a card the accept of the delivery covers is not in it.
  const covered = renderEndSummary({ ...done, facts: { ...done.facts, open: 1 }, notVerified: 'Earlier work not verified, 1 card from before the accepted version: B (never started).' }, { expanded: true });
  assert.ok(covered.includes('Earlier work not verified: 1 card</span>') && !covered.includes('2 cards'));
  assert.ok(!renderEndSummary({ ...done, facts: { ...done.facts, open: 0 }, notVerified: null }, { expanded: true }).includes('es-open'), 'nothing left open: no amber at all');
  assert.ok(head(renderEndSummary({ ...done, finished: false, facts: { ...done.facts, open: 1 } })).includes('1 of 10 not verified'));
  // COUNTERFACTUAL: a summary stored before the field has the board's count.
  assert.ok(renderEndSummary(done, { expanded: true }).includes('Earlier work not verified: 2 cards'));
  // COUNTERFACTUAL: finished with nothing left open has no such chip at all.
  assert.ok(!renderEndSummary({ ...done, facts: { cards: { total: 10, verified: 10 } }, notVerified: null }, { expanded: true }).includes('es-open'));
});

test('./starling demo --ended ends on a summary whose citations resolve in the recording', () => {
  const at = Date.parse('2026-01-01T00:00:00Z');
  const compiled = compileFixture(loadFixture(), at);
  const live = buildDemoSnapshot(compiled, compiled.end);
  assert.equal(live.stage.lifecycle.state, 'live');
  assert.equal(live.stage.endSummary, undefined, 'a running swarm has no end summary');
  const ended = buildDemoSnapshot(compiled, compiled.end, { ended: true });
  assert.equal(ended.stage.lifecycle.state, 'ended');
  assert.equal(ended.swarms[0].ended, true);
  const s = ended.stage.endSummary;
  assert.equal(s.status, 'cited', JSON.stringify(s.evidence.filter(e => !e.ok)));
  assert.equal(s.source, 'bird');
  assert.ok(s.evidence.length >= 3 && s.evidence.every(e => e.ok && !('href' in e)), 'a recording has no /api/source to link to');
  assert.deepEqual(s.flags, []);
  assert.equal(s.facts.cards.verified, s.facts.cards.total);
  const html = renderEndSummary(s, { cards: ended.stage.board.length });
  assert.match(html, /Citations check out/);
  assert.ok(!html.includes('data-ok="false"') && !html.includes('es-open'));
  // COUNTERFACTUAL 1: the same author citing the judge's REJECT is shown as unverified.
  const fx = loadFixture();
  const withReject = compileFixture({ ...fx, endSummary: { ...fx.endSummary, evidence: ['verdict:{#reject}'] } }, at);
  const bad = buildDemoSnapshot(withReject, withReject.end, { ended: true }).stage.endSummary;
  assert.equal(bad.status, 'unverified');
  assert.match(renderEndSummary(bad), /data-tone="warn"[^>]*>.*Unverified/);
  // COUNTERFACTUAL 2: with no written summary the demo falls back to Starling's own.
  const { endSummary: _drop, ...bare } = fx;
  const plain = compileFixture(bare, at);
  assert.equal(buildDemoSnapshot(plain, plain.end, { ended: true }).stage.endSummary.source, 'board');
});
