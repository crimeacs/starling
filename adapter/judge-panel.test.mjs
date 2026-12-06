// Tests for adapter/judge-panel.mjs (`./starling ams judge --panel`).
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { blindSubmission, checkPanel, formatPanel, harnessKind, panelJudgePrompt, panelVerdict, panelViews, sendPanel } from './judge-panel.mjs';
import { normalizeModel, renderSwarmMarkup } from '../ui/swarm-ui.mjs';

// --- harness kinds
assert.equal(harnessKind('Claude Code'), 'claude');
assert.equal(harnessKind('codex'), 'codex');
assert.equal(harnessKind('agy'), 'antigravity');
assert.equal(harnessKind(''), null);

// --- panel composition: >=2 distinct judges, none an author, >=1 on a harness no author uses
const claudeAuthor = [{ handle: 'nase', harness: 'claude' }];
assert.deepEqual(checkPanel({ judges: [{ handle: 'nida', harness: 'codex' }, { handle: 'bobo', harness: 'claude' }], authors: claudeAuthor }),
  { ok: true, errors: [], crossHarness: ['nida'] });
{
  const r = checkPanel({ judges: [{ handle: 'bobo', harness: 'claude' }, { handle: 'zeno', harness: 'claude' }], authors: claudeAuthor });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(';'), /harness other than the author's \(claude\)/);
}
assert.match(checkPanel({ judges: [{ handle: 'nida', harness: 'codex' }], authors: claudeAuthor }).errors.join(';'), /at least 2 distinct judges/);
assert.match(checkPanel({ judges: [{ handle: 'nida', harness: 'codex' }, { handle: '@NIDA', harness: 'codex' }], authors: claudeAuthor }).errors.join(';'), /listed twice/);
assert.match(checkPanel({ judges: [{ handle: 'nase', harness: 'codex' }, { handle: 'nida', harness: 'codex' }], authors: claudeAuthor }).errors.join(';'), /@nase contributed/);
assert.match(checkPanel({ judges: [{ handle: 'nida', harness: 'codex' }, { handle: 'kiri', harness: '' }], authors: claudeAuthor }).errors.join(';'), /@kiri: harness unknown/);
// Author unknown: the judges must at least differ from each other.
assert.equal(checkPanel({ judges: [{ handle: 'a', harness: 'claude' }, { handle: 'b', harness: 'claude' }], authors: [] }).ok, false);
assert.equal(checkPanel({ judges: [{ handle: 'a', harness: 'claude' }, { handle: 'b', harness: 'codex' }], authors: [] }).ok, true);

// --- blinding: author names leave the prose; code stays byte-exact
{
  const src = 'CANDIDATE from @nase (claude): fixed it. Nase ran verify.\n`work/nase/x.md` stays\n```\nconst nase = 1; // @nase\n```\nnasefix is not a name';
  const out = blindSubmission(src, ['nase']);
  assert.equal(out, 'CANDIDATE from the author (claude): fixed it. the author ran verify.\n`work/nase/x.md` stays\n```\nconst nase = 1; // @nase\n```\nnasefix is not a name');
  assert.equal(blindSubmission(src, []), src);
}
{
  const p = panelJudgePrompt({ submission: 'S', thread: 't1', check: 'node x.test.mjs', size: 2 });
  assert.match(p, /^\[phase: judge\]/);
  assert.match(p, /one of 2 judges on a blind panel for #t1/);
  assert.match(p, /every judge ACCEPTs/);
}

// --- aggregation: unanimous ACCEPT only; missing / unparsed = not accepted; raw text kept
const T0 = '2026-12-05T10:00:00.000Z';
const msg = (id, from, text, ts = '2026-12-05T10:05:00.000Z', thread = 't1') => ({ id, type: 'message', instance: from, ts, data: { from, thread, text } });
const panel = { thread: 't1', ts: T0, judges: [{ handle: 'nida', harness: 'codex' }, { handle: 'bobo', harness: 'claude' }] };
const ACC = 'VERDICT: ACCEPT — node x.test.mjs passes; COUNTERFACTUAL below\nCOUNTERFACTUAL: reverting the guard fails the test';
const REJ = 'VERDICT: REJECT — the guard is gone: a missing journal crashes verify';
{
  const r = panelVerdict({ panel, events: [msg(1, 'nida', ACC), msg(2, 'bobo', ACC)] });
  assert.equal(r.state, 'accepted');
  assert.equal(r.accepted, true);
  assert.equal(r.judges[0].parsed.counterfactual, 'reverting the guard fails the test');
  assert.equal(r.judges[0].raw, ACC);
}
{
  const r = panelVerdict({ panel, events: [msg(1, 'nida', ACC), msg(2, 'bobo', REJ)] });
  assert.equal(r.state, 'split');
  assert.equal(r.accepted, false);
  assert.deepEqual(r.objections.map(o => o.handle), ['bobo']);
}
{
  const r = panelVerdict({ panel, events: [msg(1, 'nida', REJ)] });
  assert.equal(r.state, 'rejected');
  assert.equal(r.judges[1].state, 'missing');
}
{
  // A judge that answered but whose verdict the parser refuses is NOT an acceptance, and its text is shown.
  const r = panelVerdict({ panel, events: [msg(1, 'nida', ACC), msg(2, 'bobo', 'VERDICT: ACCEPT if the CI is green')] });
  assert.equal(r.state, 'incomplete');
  assert.equal(r.accepted, false);
  assert.equal(r.judges[1].state, 'unparsed');
  assert.equal(r.judges[1].raw, 'VERDICT: ACCEPT if the CI is green');
  const txt = formatPanel(r);
  assert.match(txt, /@bobo \(claude\): UNPARSED \(counts as not accepted\)/);
  assert.match(txt, /parsed as: \(nothing\)/);
  assert.match(txt, /raw: VERDICT: ACCEPT if the CI is green/);
  assert.match(txt, /@nida \(codex\): ACCEPT\n {4}parsed as: ACCEPT — node x\.test\.mjs passes/);
}
{
  // Verdicts from before the panel was dispatched, on another thread, or from a non-judge do not count.
  const r = panelVerdict({ panel, events: [
    msg(1, 'nida', ACC, '2026-12-05T09:00:00.000Z'), msg(2, 'bobo', ACC, undefined, 'other'), msg(3, 'zeno', ACC),
  ] });
  assert.equal(r.state, 'incomplete');
  assert.deepEqual(r.judges.map(j => j.state), ['missing', 'missing']);
}
{
  // A later verdict replaces an earlier one; a progress note after the verdict does not erase it.
  const r = panelVerdict({ panel, events: [msg(1, 'nida', REJ), msg(2, 'nida', ACC, '2026-12-05T10:06:00.000Z'), msg(3, 'nida', 'thanks, done', '2026-12-05T10:07:00.000Z'), msg(4, 'bobo', ACC)] });
  assert.equal(r.state, 'accepted');
}
{
  // One judge is never a panel, even if it accepts.
  const r = panelVerdict({ panel: { ...panel, judges: [panel.judges[0]] }, events: [msg(1, 'nida', ACC)] });
  assert.equal(r.accepted, false);
}

// --- Inspector: the latest panel per thread of this swarm, raw text beside the parsed verdict
{
  const dir = mkdtempSync(join(tmpdir(), 'jpanel-'));
  try {
    const rec = p => JSON.stringify(p) + '\n';
    writeFileSync(join(dir, 'ams-panels.jsonl'), rec({ ...panel, ts: '2026-12-05T08:00:00.000Z' }) + rec(panel) + rec({ ...panel, thread: 'elsewhere', swarm: 'other' }) + 'not json\n');
    const views = panelViews(dir, 'starling', [msg(1, 'nida', ACC), msg(2, 'bobo', 'VERDICT: ACCEPT if the CI is green <script>')]);
    assert.equal(views.length, 1);
    assert.equal(views[0].ts, T0);
    assert.equal(views[0].state, 'incomplete');
    const model = normalizeModel({ title: 'S', agents: [], ams: { phase: 'judge', panels: views } });
    assert.equal(model.ams.panels[0].judges[1].state, 'unparsed');
    const html = renderSwarmMarkup(model, { view: 'room' });
    assert.match(html, /Judge panel · #t1/);
    assert.match(html, /Not accepted yet/);
    assert.match(html, /Parsed as: ACCEPT — node x\.test\.mjs passes/);
    assert.match(html, /Parsed as: Unparsed: not counted as accept/);
    assert.match(html, /<pre class="sb-panelv-raw">VERDICT: ACCEPT if the CI is green &lt;script&gt;<\/pre>/);
    assert.equal(/<script>/.test(html), false);
    // A model that claims acceptance without the accepted state is not shown as accepted.
    const forged = normalizeModel({ title: 'S', agents: [], ams: { phase: 'judge', panels: [{ ...views[0], accepted: true }] } });
    assert.equal(forged.ams.panels[0].accepted, false);
    assert.equal(normalizeModel({ title: 'S', agents: [], ams: { phase: 'judge' } }).ams.panels, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Judge osprey #30759, must-fix 2: a tool string that names no harness is "unknown", never "another harness".
// An ad-hoc session is whatever its owner runs (the live lead is a Claude Code session listed as adhoc), and a
// bird that left the roster may carry only its colour variant.
for (const tool of ['adhoc', 'copper', 'cobalt', 'jade', 'Fixture harness']) assert.equal(harnessKind(tool), null, tool);
assert.equal(harnessKind('antigravity'), 'antigravity');
assert.equal(harnessKind('Gemini CLI'), 'gemini');
{
  const adhocJudge = checkPanel({ judges: [{ handle: 'bobo', harness: 'claude' }, { handle: 'claudelead', harness: 'adhoc' }], authors: claudeAuthor });
  assert.equal(adhocJudge.ok, false);
  assert.deepEqual(adhocJudge.crossHarness, []);
  assert.match(adhocJudge.errors.join(';'), /no judge runs on a harness other than the author's/);
  assert.match(adhocJudge.errors.join(';'), /@claudelead: harness unknown/);
  // An author known only by a colour variant does not make two Claude judges "another harness".
  const variantAuthor = checkPanel({ judges: [{ handle: 'bobo', harness: 'claude' }, { handle: 'zeno', harness: 'claude' }], authors: [{ handle: 'gone', harness: 'copper' }] });
  assert.equal(variantAuthor.ok, false);
  assert.deepEqual(variantAuthor.crossHarness, []);
}

// Must-fix 3: the text other agents read says when a panel was forced, and one judge named twice is one judge.
{
  const at = '2026-12-05T10:00:00.000Z';
  const verdict = (from, text, id) => ({ id, type: 'message', ts: '2026-12-05T10:05:00.000Z', data: { from, thread: 't1', text } });
  const forced = { thread: 't1', ts: at, forced: true, problems: ['@nase contributed to the submission'],
    judges: [{ handle: 'nase', harness: 'claude' }, { handle: 'nida', harness: 'codex' }] };
  const r = panelVerdict({ panel: forced, events: [verdict('nase', 'VERDICT: ACCEPT — fine', 1), verdict('nida', 'VERDICT: ACCEPT — fine', 2)] });
  assert.equal(r.forced, true);
  const first = formatPanel(r).split('\n')[0];
  assert.match(first, /FORCED/);
  assert.match(first, /@nase contributed to the submission/);
  // An unforced panel's first line is unchanged.
  const clean = panelVerdict({ panel: { ...forced, forced: false, problems: [], judges: [{ handle: 'kiri', harness: 'claude' }, { handle: 'nida', harness: 'codex' }] },
    events: [verdict('kiri', 'VERDICT: ACCEPT — fine', 1), verdict('nida', 'VERDICT: ACCEPT — fine', 2)] });
  assert.equal(formatPanel(clean).split('\n')[0], 'Panel #t1: ACCEPTED');
  // --panel @a @a --force with one ACCEPT from @a is not a panel of two.
  const twice = panelVerdict({ panel: { thread: 't1', ts: at, forced: true, problems: ['a judge is listed twice'], judges: [{ handle: 'nida', harness: 'codex' }, { handle: '@NIDA', harness: 'codex' }] },
    events: [verdict('nida', 'VERDICT: ACCEPT — fine', 1)] });
  assert.equal(twice.accepted, false);
  assert.notEqual(twice.state, 'accepted');
  assert.match(formatPanel(twice).split('\n')[0], /not accepted/);
}

// Judge ibis #31411, must-fix 1: the panel's blinding leaves code byte for byte, an unfenced diff included.
{
  const bare = '-const judge = pick(judges);\n+const judge = pick(judges, dove);';
  const full = 'diff --git a/bridge/dove-lift.mjs b/bridge/dove-lift.mjs\n@@ -1 +1 @@\n-dove()\n+dove(1)';
  const out = blindSubmission(`dove changed the picker:\n${bare}\nand then, says @dove:\n${full}\nRun \`node bridge/dove-lift.mjs\`. Thanks dove.`, ['dove']);
  assert.ok(out.includes(bare), 'a diff pasted without a fence is byte-exact');
  assert.ok(out.includes(full), 'a unified diff is byte-exact');
  assert.ok(out.includes('`node bridge/dove-lift.mjs`'), 'inline code is byte-exact');
  assert.match(out, /^the author changed the picker:/);
  assert.match(out, /says the author:/);
  assert.match(out, /Thanks the author\.$/);
}

// Must-fix 2: one ACCEPT with the other judge silent is not an acceptance.
{
  const at = '2026-12-05T10:00:00.000Z';
  const two = { thread: 't1', ts: at, judges: [{ handle: 'nida', harness: 'codex' }, { handle: 'bobo', harness: 'claude' }] };
  const accept = { id: 1, type: 'message', ts: '2026-12-05T10:05:00.000Z', data: { from: 'nida', thread: 't1', text: 'VERDICT: ACCEPT — node x.test.mjs passes' } };
  const r = panelVerdict({ panel: two, events: [accept] });
  assert.equal(r.accepted, false, 'ACCEPT plus a silent judge is not accepted');
  assert.equal(r.state, 'incomplete');
  assert.deepEqual(r.judges.map(j => j.state), ['accept', 'missing']);
  assert.match(formatPanel(r).split('\n')[0], /INCOMPLETE \(not accepted\)/);
  // Note from the same review: a verdict with no timestamp cannot be shown to come after the panel, so it does not count.
  const undated = { id: 2, type: 'message', data: { from: 'bobo', thread: 't1', text: 'VERDICT: ACCEPT — fine' } };
  const r2 = panelVerdict({ panel: two, events: [accept, undated] });
  assert.equal(r2.accepted, false, 'an undated verdict does not complete a dated panel');
  assert.equal(r2.judges[1].state, 'missing');
}

// Note from the same review: the panel record is saved after every send, so a failed send leaves a record of
// who was asked, and the judge who was never asked reads as missing (not accepted).
{
  const record = { thread: 't1', ts: '2026-12-05T10:00:00.000Z', judges: [{ handle: 'nida', harness: 'codex' }, { handle: 'bobo', harness: 'claude' }] };
  const saved = [];
  const send = async judge => { if (judge.handle === 'bobo') throw new Error('send failed'); return { event_id: 7 }; };
  await assert.rejects(sendPanel({ record, send, save: r => saved.push(JSON.parse(JSON.stringify(r))) }), /send failed/);
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0].dispatched, ['nida']);
  assert.deepEqual(saved[0].judges.map(j => j.handle), ['nida', 'bobo']);
  assert.equal(panelVerdict({ panel: saved.at(-1), events: [] }).state, 'incomplete');
  // Every send succeeding: one save per judge, the last one listing them all.
  const all = [];
  const receipts = await sendPanel({ record: { ...record, dispatched: undefined }, send: async j => ({ event_id: j.handle.length }), save: r => all.push(JSON.parse(JSON.stringify(r))) });
  assert.deepEqual(all.map(r => r.dispatched), [['nida'], ['nida', 'bobo']]);
  assert.deepEqual(receipts.map(r => r.judge), ['nida', 'bobo']);
}
console.log('JUDGE_PANEL_OK');
