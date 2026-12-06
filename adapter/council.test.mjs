import assert from 'node:assert/strict';
import {
  blindText, buildReviewPrompt, checkDecision, collectCandidates, collectReplies, createReview, decide,
  displayMap, parseClaims, parseFinalRanking, revealMap, seededRng, shuffle, stageView, tally,
} from './council.mjs';
import { parseAmsSignal } from './ams.mjs';

const msg = (id, from, text, thread = 'pick', extra = {}) => ({ id, type: 'message', instance: from, data: { from, text, thread, ...extra } });

// --- candidates: latest per author, never the dispatch template -------------------------------
{
  const events = [
    msg(1, 'lead', '[phase: explore] DECOUPLED EXPLORATION\nCANDIDATE: <your strongest thesis & concrete plan>'),
    msg(2, 'alpha', 'CANDIDATE: cache by offset'),
    msg(3, 'beta', 'CANDIDATE: index by key [artifact: work/candidate-beta.md]'),
    msg(4, 'alpha', 'CANDIDATE: cache by offset, v2'),
    msg(5, 'gamma', 'CANDIDATE: elsewhere', 'other'),
  ];
  const c = collectCandidates(events, '#pick');
  assert.deepEqual(c.map(x => x.author), ['beta', 'alpha']);
  assert.equal(c.find(x => x.author === 'alpha').summary, 'cache by offset, v2');
  assert.equal(c.find(x => x.author === 'beta').artifact, 'work/candidate-beta.md');
}

// --- blinding ----------------------------------------------------------------------------------
{
  const t = blindText('@alpha (Claude Code, opus) wrote work/council/candidate-alpha.md at b44e912; alpha agrees with Codex gpt-6.2-sol. Line 1234567 stays.', ['alpha', 'beta']);
  assert.doesNotMatch(t, /alpha|claude|opus|codex|gpt|b44e912/i);
  assert.match(t, /candidate-X\.md/);
  assert.match(t, /<sha>/);
  assert.match(t, /1234567/, 'a pure number is not a sha');
  // Code stays byte-exact: a diff or fenced block keeps harness words, shas and @-decorators.
  const diff = 'diff --git a/x.mjs b/x.mjs\nindex 1a2b3c4..5d6e7f8 100644\n--- a/x.mjs\n+++ b/x.mjs\n@@ -1,2 +1,2 @@\n-const tool = "codex";\n+const tool = "claude"; // @media\n ';
  const fenced = '```js\nif (provider === "antigravity") use("gemini-4-neon");\n```';
  const mixed = blindText(`Codex wrote this:\n${diff}\nThen Claude said:\n${fenced}\nby @alpha`, ['alpha']);
  assert.ok(mixed.includes(diff), 'diff unchanged');
  assert.ok(mixed.includes(fenced), 'fenced code unchanged');
  assert.match(mixed, /^an agent wrote this:/);
  assert.match(mixed, /Then an agent said:/);
  assert.match(mixed, /by someone$/);
  // Judge ibis #31411 (lead's decision #31433): code stays byte for byte, a handle inside it included. The
  // reviewer is told to open the file and run the command; a renamed path or identifier does not exist.
  {
    const names = ['dove', 'judge', 'crane'];
    const fence = '```bash\n./starling ams judge @kiri --thread t -- "check it"\ngit diff main...bird/dove -- bridge/dove-lift.mjs\n```';
    const fullDiff = 'diff --git a/adapter/dove-panel.mjs b/adapter/dove-panel.mjs\n--- a/adapter/dove-panel.mjs\n+++ b/adapter/dove-panel.mjs\n@@ -1,2 +1,2 @@\n-const judge = pick(judges);\n+const judge = pick(judges, dove);\n context by crane';
    const bareDiff = '-const judge = pick(judges);\n+const judge = pick(judges, dove);\n+  return crane(judge);';
    const headerless = '@@ -4 +4 @@ function dove() {\n-  crane();\n+  judge();';
    const out = blindText([
      'CANDIDATE: @dove proposes the lift. Run `git log bird/dove` first.', fence, 'The change, by dove:', fullDiff,
      'and reviewed by @crane:', bareDiff, 'One hunk more:', headerless, '---', '- dove found it', '+1 from dove',
    ].join('\n'), names);
    for (const [label, code] of Object.entries({ fence, fullDiff, bareDiff, headerless })) assert.ok(out.includes(code), `${label} is byte-exact`);
    assert.ok(out.includes('`git log bird/dove`'), 'an inline code span is byte-exact');
    // Prose around the code is still blinded: bylines, list items, a "+1", the line after a rule of dashes.
    const prose = [fence, fullDiff, bareDiff, headerless, '`git log bird/dove`'].reduce((t, code) => t.replace(code, ''), out);
    assert.doesNotMatch(prose, /dove|crane/i);
    assert.match(prose, /The change, by someone:/);
    assert.match(prose, /- someone found it\n\+1 from someone/);
  }
}

// --- record: canonical ids random, per-reviewer order random, deterministic with a seed ---------
const candidates = [
  { author: 'alpha', tool: 'claude', text: 'CANDIDATE: plan alpha by @alpha' },
  { author: 'beta', tool: 'codex', text: 'CANDIDATE: plan beta' },
  { author: 'gamma', tool: 'codex', text: 'CANDIDATE: plan gamma' },
];
const make = seed => createReview({ thread: 'pick', reviewThread: 'pick-review', candidates, reviewers: ['alpha', '@delta', 'delta'], rng: seededRng(seed), check: 'tests pass', quorum: 2, now: new Date('2026-12-05T00:00:00Z') });
{
  const r = make(7);
  assert.deepEqual(r.candidates.map(c => c.id), ['A', 'B', 'C']);
  assert.deepEqual(r.reviewers.map(x => x.handle), ['alpha', 'delta'], 'reviewers deduplicated');
  assert.ok(r.candidates.every(c => !/alpha|beta|gamma/.test(c.text)), 'candidate text is blinded');
  assert.deepEqual(make(7), make(7), 'seeded records are reproducible');
  // Over many seeds every canonical id holds every author, and orders differ between reviewers.
  const seen = new Set();
  let differ = 0;
  for (let s = 1; s <= 60; s++) {
    const x = make(s);
    for (const c of x.candidates) seen.add(`${c.id}:${c.author}`);
    if (x.reviewers[0].order.join('') !== x.reviewers[1].order.join('')) differ++;
  }
  assert.equal(seen.size, 9, 'authors land on every id across seeds');
  assert.ok(differ > 30, `reviewer orders are independent (${differ}/60 differ)`);
  assert.throws(() => createReview({ thread: 't', candidates: candidates.slice(0, 1), reviewers: ['x'] }), /at least 2/);
  assert.throws(() => createReview({ thread: 't', candidates, reviewers: [] }), /at least 1 reviewer/);
}

// --- shuffle is uniform enough (position bias of the tool itself) -------------------------------
{
  const rng = seededRng(42);
  const firsts = { a: 0, b: 0, c: 0 };
  for (let i = 0; i < 3000; i++) firsts[shuffle(['a', 'b', 'c'], rng)[0]]++;
  for (const k of Object.keys(firsts)) assert.ok(firsts[k] > 900 && firsts[k] < 1100, `first-place share ${k}=${firsts[k]}`);
}

// --- prompt -----------------------------------------------------------------------------------
{
  const r = make(3);
  const p = buildReviewPrompt(r, 'delta');
  assert.match(p, /^\[phase: review\]/);
  assert.match(p, /===== Response A =====/);
  assert.match(p, /===== Response C =====/);
  assert.match(p, /FINAL RANKING:/);
  assert.match(p, /Finished means \/ decisive check: tests pass/);
  assert.doesNotMatch(p, /alpha|beta|gamma/);
  const map = displayMap(r, 'delta');
  // The text shown as Response A is the canonical candidate the map says.
  const shownA = p.split('===== Response A =====\n')[1].split('\n===== end')[0];
  assert.equal(shownA, r.candidates.find(c => c.id === map.get('A')).text);
  // The dispatch quotes candidates but is not itself a CANDIDATE, VERDICT or phase change.
  const sig = parseAmsSignal(p);
  assert.equal(sig.candidate, null);
  assert.equal(sig.verdict, null);
  assert.throws(() => buildReviewPrompt(r, 'nobody'), /not a reviewer/);
}

// --- strict ranking parse ---------------------------------------------------------------------
{
  const ok = parseFinalRanking('A is weak.\n\nFINAL RANKING:\n1. Response C\n2. Response A\n3. Response B', 3);
  assert.deepEqual(ok, { ok: true, ranking: ['C', 'A', 'B'], error: null });
  assert.equal(parseFinalRanking('**FINAL RANKING:**\n1. **Response B**\n2. Response A', 2).ok, true, 'bold is fine');
  assert.equal(parseFinalRanking('## FINAL RANKING:\n\n1) Response B\n\n2) Response A\n', 2).ok, true);
  // Fail closed where llm-council guesses (council.py:202-208).
  assert.match(parseFinalRanking('Response B is best, then Response A.', 2).error, /no FINAL RANKING/);
  assert.match(parseFinalRanking('FINAL RANKING:\nResponse B, Response A', 2).error, /not "<n>\. Response <X>"/);
  assert.match(parseFinalRanking('FINAL RANKING:\n1. Response B\n2. Response B', 2).error, /twice/);
  assert.match(parseFinalRanking('FINAL RANKING:\n1. Response B', 2).error, /ranked 1 of 2/);
  assert.match(parseFinalRanking('FINAL RANKING:\n1. Response B\n3. Response A', 2).error, /out of order/);
  assert.match(parseFinalRanking('FINAL RANKING:\n1. Response D\n2. Response A', 2).error, /does not exist/);
  assert.match(parseFinalRanking('FINAL RANKING:\n1. Response B\n2. Response A\nOn reflection Response A is better.', 2).error, /after the ranking/);
  assert.equal(parseFinalRanking('FINAL RANKING:\n1. Response B\n2. Response A\nThanks!', 2).ok, true, 'a closing line that names no response is fine');
  // A template quoted in a code fence is not a ranking; the last real block wins.
  assert.equal(parseFinalRanking('```\nFINAL RANKING:\n1. Response A\n2. Response B\n```', 2).ok, false);
  assert.deepEqual(parseFinalRanking('FINAL RANKING:\n1. Response A\n2. Response B\n\nCorrection:\nFINAL RANKING:\n1. Response B\n2. Response A', 2).ok, false,
    'an earlier block followed by text naming responses is rejected, not guessed');
}

// --- claims -----------------------------------------------------------------------------------
{
  const c = parseClaims('CLAIM Response A: HOLDS — parse is strict — adapter/x.mjs:10\n- **CLAIM Response B: FALSE** — cites line 99 — file has 40 lines\nCLAIM Response Z: FALSE — out of range', 2);
  assert.deepEqual(c.map(x => `${x.label}${x.status}`), ['AHOLDS', 'BFALSE']);
}

// --- tally: canonical mapping, missing/unparsed, no author info before the decision -------------
const rankingFor = (record, reviewer, canonicalBestFirst) => {
  const map = displayMap(record, reviewer);
  const inv = new Map([...map].map(([label, id]) => [id, label]));
  return 'FINAL RANKING:\n' + canonicalBestFirst.map((id, i) => `${i + 1}. Response ${inv.get(id)}`).join('\n');
};
const claimFor = (record, reviewer, id, status) => {
  const inv = new Map([...displayMap(record, reviewer)].map(([label, cid]) => [cid, label]));
  return `CLAIM Response ${inv.get(id)}: ${status} — x — y`;
};
{
  const r = make(11);
  r.reviewers.forEach((x, i) => { x.dispatchId = 100 + i; });
  const events = [
    msg(99, 'alpha', 'early reply before dispatch', 'pick-review'),
    msg(120, 'alpha', claimFor(r, 'alpha', 'B', 'FALSE') + '\n' + rankingFor(r, 'alpha', ['A', 'C', 'B']), 'pick-review'),
    msg(121, 'delta', claimFor(r, 'delta', 'B', 'FALSE') + '\n' + rankingFor(r, 'delta', ['C', 'A', 'B']), 'pick-review'),
  ];
  const replies = collectReplies(r, events);
  assert.deepEqual(replies.map(x => x.eventId).sort(), [120, 121]);
  const t = tally(r, replies);
  assert.equal(t.parsedCount, 2);
  assert.equal(t.quorumMet, true);
  const byId = Object.fromEntries(t.aggregate.map(a => [a.id, a]));
  assert.equal(byId.A.meanRank, 1.5);
  assert.equal(byId.C.meanRank, 1.5);
  assert.equal(byId.B.meanRank, 3);
  assert.equal(byId.B.falseClaims, 2);
  assert.deepEqual(t.leaders.sort(), ['A', 'C']);
  assert.ok(t.reviews.every(x => !('selfRank' in x)), 'no self flags before the decision');
  const view = stageView(r, t);
  assert.ok(view.candidates.every(c => c.author === null), 'authors hidden before the decision');
  assert.equal(view.state, 'ready');
  assert.equal(revealMap(r), null);

  // Missing and unparsed reviews never count.
  const t2 = tally(r, [{ reviewer: 'alpha', eventId: 130, text: 'I like Response A best.' }]);
  assert.deepEqual(t2.unparsed, ['alpha']);
  assert.deepEqual(t2.missing, ['delta']);
  assert.equal(t2.quorumMet, false);
  assert.ok(t2.aggregate.every(a => a.votes === 0));

  // --- decision: with the panel, against it, without quorum ------------------------------------
  const against = ['A', 'B', 'C'].find(id => !t.leaders.includes(id));
  assert.equal(checkDecision(r, t, `CHOSEN: ${t.leaders[0]}`).ok, true);
  assert.match(checkDecision(r, t, `CHOSEN: ${against}`).error, /goes against the review/);
  assert.equal(checkDecision(r, t, `CHOSEN: ${against}\nOVERRIDE: the panel missed the failing test`).ok, true);
  assert.match(checkDecision(r, t, 'pick B').error, /CHOSEN/);
  assert.match(checkDecision(r, t, 'CHOSEN: F').error, /No candidate F/);
  assert.match(checkDecision(r, t2, 'CHOSEN: A').error, /quorum not met/);

  const d = decide(r, t, `CHOSEN: ${t.leaders[0]}`, { by: '@lead', now: new Date('2026-12-05T00:00:00Z') });
  assert.equal(d.ok, true);
  assert.equal(d.record.decision.by, 'lead');
  assert.deepEqual(Object.values(d.reveal).sort(), ['alpha', 'beta', 'gamma']);
  const after = tally(d.record, replies);
  const alphaReview = after.reviews.find(x => x.reviewer === 'alpha');
  const alphaId = d.record.candidates.find(c => c.author === 'alpha').id;
  assert.equal(alphaReview.selfRank, ['A', 'C', 'B'].indexOf(alphaId) + 1, 'self rank shown after the reveal');
  assert.equal(stageView(d.record, after).state, 'decided');
  assert.ok(stageView(d.record, after).candidates.every(c => c.author), 'authors shown after the decision');
  assert.match(checkDecision(d.record, after, 'CHOSEN: A').error, /Already decided/);
}

console.log('COUNCIL_REVIEW_OK');

// --- CLI end to end with fake deps: start -> replies -> status -> decide -> prove input ----------
{
  const { mkdtempSync, writeFileSync: wf, mkdirSync: md, readFileSync: rf, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join: pj } = await import('node:path');
  const cli = await import('./council-cli.mjs');
  const root = mkdtempSync(pj(tmpdir(), 'council-cli-'));
  const runtime = pj(root, 'runtime');
  md(pj(root, 'work'), { recursive: true });
  wf(pj(root, 'work', 'candidate-beta.md'), '# beta plan\nby @beta (Codex)\nCANDIDATE: long form');
  const events = [
    msg(1, 'lead', '[phase: explore] x\nCANDIDATE: <template>'),
    msg(2, 'alpha', 'CANDIDATE: alpha plan'),
    msg(3, 'beta', 'CANDIDATE: beta plan [artifact: work/candidate-beta.md]'),
  ];
  const outer = new Map([['alpha', { tool: 'claude' }], ['beta', { tool: 'codex' }], ['delta', { tool: 'codex' }], ['eps', { tool: 'claude' }]]);
  const sent = [];
  let nextId = 50;
  const deps = {
    ROOT: root, RUNTIME_DIR: runtime,
    loadScopedSwarmAmsContext: async () => ({ effectiveSwarmId: 'sw', scopedEvents: events, outerByHandle: outer }),
    runFastSend: async m => { sent.push(m); return { event_id: nextId++ }; },
    resolveSenderIdentity: h => h || 'lead',
  };
  const quiet = async fn => { const log = console.log; const out = []; console.log = (...x) => out.push(x.join(' ')); try { await fn(); } finally { console.log = log; } return out.join('\n'); };

  // Same-harness-only panels are refused.
  await assert.rejects(cli.cmdReview(['@eps', '--thread', 'pick'], deps), /no reviewer from another harness.*@alpha/);
  // Judge osprey #30759: an ad-hoc session or a colour variant names no harness, so it is not "another harness".
  outer.set('zed', { tool: 'adhoc' }); outer.set('yan', { tool: 'copper' });
  await assert.rejects(cli.cmdReview(['@zed', '@yan', '--thread', 'pick'], deps), /no reviewer from another harness.*@alpha/);
  const started = JSON.parse(await quiet(() => cli.cmdReview(['@delta', '@eps', '--thread', 'pick', '--quorum', '2', '--check', 'tests pass'], deps)));
  assert.equal(started.ok, true);
  assert.equal(started.reviewThread, 'pick-review');
  assert.equal(sent.length, 2, 'one dispatch per reviewer');
  assert.ok(sent.every(m => m.targets.length === 1 && m.thread === 'pick-review'));
  assert.ok(sent.every(m => !/alpha|beta|codex|claude/i.test(m.body)), 'dispatches carry no author or harness');
  assert.match(sent.find(m => /long form/.test(m.body)).body, /attached document/);
  const record = cli.readRecord(runtime, 'sw', 'pick');
  assert.deepEqual(record.reviewers.map(r => r.dispatchId), [50, 51]);
  await assert.rejects(cli.cmdReview(['@delta', '--thread', 'pick'], deps), /already exists/);

  // Replies arrive; the status shows labels only.
  events.push(msg(60, 'delta', rankingFor(record, 'delta', ['B', 'A']), 'pick-review'));
  events.push(msg(61, 'eps', 'I prefer Response A.', 'pick-review'));
  const status = await quiet(() => cli.cmdReview(['status', '--thread', 'pick'], deps));
  assert.match(status, /1\/2 readable, quorum 2 NOT met/);
  assert.match(status, /UNPARSED: @eps/);
  assert.doesNotMatch(status, /@alpha|@beta/, 'no authors before the decision');
  await assert.rejects(cli.cmdReview(['decide', '--thread', 'pick', '--', 'CHOSEN: B'], deps), /quorum not met/);
  events.push(msg(62, 'eps', rankingFor(record, 'eps', ['B', 'A']), 'pick-review'));
  const decided = JSON.parse(await quiet(() => cli.cmdReview(['decide', '--thread', 'pick', '--', 'CHOSEN: B'], deps)));
  assert.equal(decided.decision.chosen, 'B');
  assert.equal(decided.decision.by, 'lead');
  assert.deepEqual(Object.values(decided.reveal).sort(), ['alpha', 'beta']);
  const after = await quiet(() => cli.cmdReview(['status', '--thread', 'pick'], deps));
  assert.match(after, /B \(@\w+\): mean rank 1/);
  const views = cli.councilViews(runtime, 'sw', events);
  assert.equal(views.length, 1);
  assert.equal(views[0].state, 'decided');
  assert.equal(JSON.parse(rf(cli.recordPath(runtime, 'sw', 'pick'), 'utf8')).decision.chosen, 'B');
  rmSync(root, { recursive: true, force: true });
}

// --- Inspector markup: Candidates / Reviews / Decision ------------------------------------------
{
  const { renderSwarmMarkup, normalizeModel } = await import('../ui/swarm-ui.mjs');
  const r = make(5);
  r.reviewers.forEach((x, i) => { x.dispatchId = 10 + i; });
  const replies = [
    { reviewer: 'alpha', eventId: 20, text: 'CLAIM Response A: FALSE — wrong line — x\n' + rankingFor(r, 'alpha', ['B', 'A', 'C']) },
    { reviewer: 'delta', eventId: 21, text: 'Response B wins.' },
  ];
  const ui = { inputId: 't', open: new Set(), councilTab: new Map([['pick', 'reviews']]), roomSections: new Set(), meta: new Map(), pending: new Set(), feedback: new Map(), notice: new Map(), expanded: new Set(), view: 'room' };
  const render = (record, tab) => {
    ui.councilTab.set('pick', tab);
    const model = normalizeModel({ agents: [], council: [stageView(record, tally(record, replies))] });
    return renderSwarmMarkup(model, ui);
  };
  const reviews = render(r, 'reviews');
  assert.match(reviews, /Blind review · #pick/);
  const alphaShown = displayMap(r, 'alpha');
  assert.match(reviews, new RegExp(`Parsed as: 1\\. B  2\\. A  3\\. C`));
  assert.match(reviews, /UNPARSED \(does not count\): no FINAL RANKING/);
  assert.match(reviews, new RegExp(`data-status="FALSE"[^>]*>${alphaShown.get('A')} FALSE`));
  assert.match(render(r, 'candidates'), /Authors are hidden/);
  assert.doesNotMatch(render(r, 'candidates') + render(r, 'decision'), /@beta|@gamma|ranked own candidate/);
  // A hostile view cannot smuggle authors in before the decision.
  const leaked = normalizeModel({ agents: [], council: [{ ...stageView(r, tally(r, replies)), candidates: [{ id: 'A', author: 'beta', text: 'x' }] }] });
  assert.equal(leaked.council[0].candidates[0].author, null);
  const decided = decide(r, tally(r, [...replies, { reviewer: 'delta', eventId: 22, text: rankingFor(r, 'delta', ['B', 'C', 'A']) }]), 'CHOSEN: B', { by: 'lead' }).record;
  const replies2 = [...replies.slice(0, 1), { reviewer: 'delta', eventId: 22, text: rankingFor(r, 'delta', ['B', 'C', 'A']) }];
  ui.councilTab.set('pick', 'decision');
  const dview = renderSwarmMarkup(normalizeModel({ agents: [], council: [stageView(decided, tally(decided, replies2))] }), ui);
  assert.match(dview, /CHOSEN B by @lead · with the panel/);
  assert.match(dview, new RegExp(`<th scope="row">B <span class="sb-caption">@${decided.candidates.find(c => c.id === 'B').author}</span>`));
}

console.log('COUNCIL_CLI_OK');
