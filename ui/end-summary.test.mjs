// The ended board's summary panel (item R6): what the pure renderer writes, and what the demo's
// ended state feeds it. No browser: how it looks is judged from screenshots, not here.
// Run: node --test ui/end-summary.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { END_SUMMARY_CSS, renderEndSummary } from './end-summary.mjs';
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
  assert.match(END_SUMMARY_CSS, /\.es\[data-fit="0"\]\{overflow-y:auto/);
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
  assert.match(html, />Partly verified: the release, with 2 of 10 cards verified\.</);
  assert.match(html, />8 cards are still open: 7 delivered but not verified, 1 never started\.</);
  // Eight names do not fit one line: Starling's own list of them is in the foot.
  assert.match(html, /<footer class="es-foot"><p>Not verified, 8 of 10 cards: Card 3, Card 4, Card 5, Card 6, Card 7, Card 8, Card 9 \(closed unverified\); Card 10 \(never started\)\.<\/p>/);
  // COUNTERFACTUAL: the same board fully judged says so and raises no amber.
  const all = renderEndSummary(mechanicalSummary(boardFacts({ board: board.map(c => ({ ...c, lane: 'done', judgedBy: 'r/jori', closedAs: undefined })), goal: 'Ship the release' }), { swarm: 'release', endedAt: '2026-12-06T10:00:00Z' }));
  assert.match(all, />Shipped, pending the combined check: the release\.</);
  assert.ok(!all.includes('es-open') && !all.includes('never started'));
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
