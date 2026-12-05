// Tests for adapter/judge-panel.mjs (`./starling ams judge --panel`).
import assert from 'node:assert/strict';
import { blindSubmission, checkPanel, formatPanel, harnessKind, panelJudgePrompt, panelVerdict } from './judge-panel.mjs';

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
console.log('JUDGE_PANEL_OK');
