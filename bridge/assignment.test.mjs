// R16: what a task says, so the bird does not have to ask (bridge/assignment.mjs, templates/ASSIGNMENT.md).
// Run: node --test bridge/assignment.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ASSIGNMENT_SLOTS, assignmentAdvice, assignmentSlots } from './assignment.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const template = readFileSync(join(REPO, 'templates', 'ASSIGNMENT.md'), 'utf-8');
const ALL = { outcome: true, role: true, first: true, ask: true, report: true, notYours: true };
const NONE = { outcome: false, role: false, first: false, ask: false, report: false, notYours: false };

test('R16: the template names the six lines, and its own example carries all six', () => {
  const [head, example] = template.split(/^## Example\s*$/m);
  assert.ok(example, 'the template has an example');
  for (const slot of ASSIGNMENT_SLOTS) {
    assert.match(head, new RegExp(`^${slot.name}: \\S`, 'm'), `${slot.name}: is a line of the template`);
  }
  assert.deepEqual(assignmentSlots(head), ALL);
  assert.deepEqual(assignmentSlots(example), ALL, 'the example dispatch says all six');
  assert.equal(assignmentAdvice(example), '');
  // COUNTERFACTUAL: the same example without its Outcome line is advised, and the other five are still read.
  const cut = example.replace(/^Outcome:[^\n]*\n/m, '');
  assert.notEqual(cut, example);
  assert.deepEqual(assignmentSlots(cut), { ...ALL, outcome: false });
  assert.match(assignmentAdvice(cut), /^advice: this task has no "Outcome:" line/);
});

test('R16: a label is read where a line or a sentence opens, in the forms a lead writes', () => {
  // The lead's own dispatch of this task (#39595): labels in running text, after a tag and after sentences.
  const lead = '[task: R16: the questions a bird asks] [artifact: work/release/briefs/R16.md] New founder request. '
    + 'Outcome: the template and dispatch carry the answers a bird needs. Role: builder. '
    + "Report as: CANDIDATE first on this thread, then a sha 'for judging'. Read the brief. Not yours: README.md.";
  assert.deepEqual(assignmentSlots(lead), { ...ALL, first: false, ask: false });
  assert.deepEqual(assignmentSlots('Outcome: a fix.\nRole: builder\nFirst: this one\nAsk: @tarn\nReport as: a sha\nNot yours: docs/'), ALL);
  assert.deepEqual(assignmentSlots('[task: x] Outcome: a fix'), { ...NONE, outcome: true }, 'right after the tags');
  assert.deepEqual(assignmentSlots('outcome: a fix; priority: before the docs pass; who knows: @tarn; report: a sha'),
    { ...NONE, outcome: true, first: true, ask: true, report: true }, 'lower case, and the other names of First, Ask and Report as');
  // As a list item, in emphasis, after a dash or an opening bracket (ibis #41277: a lead that follows a
  // template writes lists, and was told "no Outcome: line" about a task that had one).
  for (const form of ['- Outcome: a fix', '* Outcome: a fix', '• Outcome: a fix', '1. Outcome: a fix', '2) Outcome: a fix', '  - Outcome: a fix',
    '**Outcome:** a fix', '**Outcome**: a fix', '__Outcome__: a fix', '`Outcome`: a fix', '- **Outcome:** a fix',
    'Fix the reconnect — Outcome: a fix', 'Fix the reconnect - Outcome: a fix', 'Fix the reconnect (Outcome: a fix)']) {
    assert.deepEqual(assignmentSlots(form), { ...NONE, outcome: true }, form);
    assert.equal(assignmentAdvice(form), '', form);
  }
  assert.deepEqual(assignmentSlots('- **Outcome:** a fix\n- **Role:** builder\n- **First:** this\n- **Ask:** @tarn\n- **Report as:** a sha\n- **Not yours:** docs/'), ALL);
  // COUNTERFACTUAL: after a comma or a colon, or joined to a word, it is still prose.
  assert.deepEqual(assignmentSlots('My view, outcome: unclear. Note: role: none. The sub-outcome: nothing. A by-role: list.'), NONE);
  // COUNTERFACTUAL: the same words inside a sentence are prose, not a label.
  assert.deepEqual(assignmentSlots('The outcome: nobody knows. My role: unclear. Come first: no. I ask: why? Excellent report: thank you. It is not yours: fine.'), NONE);
  assert.deepEqual(assignmentSlots('[task: Launch report: acted on] kite is fixing B1.'), NONE, 'a task title that ends in "report:"');
  assert.deepEqual(assignmentSlots(''), NONE);
  assert.deepEqual(assignmentSlots(undefined), NONE);
});

test('R16: the lead\'s side is written down and the suite is run by verify', () => {
  const skill = readFileSync(join(REPO, '.agents', 'skills', 'starling-swarm', 'SKILL.md'), 'utf-8');
  // The dispatch example in the skill puts each label on its own line; sent as written, the three are read.
  const example = /^\s*\.\/starling dispatch [^\n]*--task [^\n]* -- "(Outcome: [^"]*)"$/m.exec(skill)?.[1];
  assert.ok(example, 'the skill shows a task dispatch with labelled lines');
  assert.deepEqual(example.split('\n').map(line => /^\s*([A-Z][a-z ]+):/.exec(line)?.[1] ?? null), ['Outcome', 'Role', 'Report as', null]);
  assert.deepEqual(assignmentSlots(example), { ...NONE, outcome: true, role: true, report: true });
  // COUNTERFACTUAL: the same text run together on one line reads the first label only.
  assert.deepEqual(assignmentSlots(example.replace(/\n\s*/g, ' ')), { ...NONE, outcome: true });
  assert.match(skill, /asks once, with its proposal, and starts on it\. Answer yes, no or the change in the same turn; if you say nothing, it goes on as proposed\./);
  assert.match(readFileSync(join(REPO, 'starling'), 'utf-8'), /\['bridge\/assignment\.test\.mjs', join\(ROOT, 'bridge', 'assignment\.test\.mjs'\)\]/, './starling verify runs this file');
});

test('R16: the advice is one line, names what else is missing, and is silent when the outcome is said', () => {
  const none = assignmentAdvice('[task: Reconnect events] Find duplicate events.');
  assert.equal(none, 'advice: this task has no "Outcome:" line (what is true when the slice is done, and by when); also missing: Role:, Report as:. '
    + 'It was sent as written. The six lines a bird needs: templates/ASSIGNMENT.md');
  assert.equal(none.split('\n').length, 1);
  assert.match(assignmentAdvice('Find duplicate events. Role: builder.'), /; also missing: Report as:\. It was sent/);
  assert.match(assignmentAdvice('Find duplicate events. Role: builder. Report as: a sha.'), /by when\)\. It was sent/, 'nothing else to name');
  assert.match(assignmentAdvice('x', { template: '/repo/templates/ASSIGNMENT.md' }), /bird needs: \/repo\/templates\/ASSIGNMENT\.md$/);
  // First, Ask and Not yours apply to some tasks only: their absence is never named.
  assert.doesNotMatch(none, /First|Ask|Not yours/);
  // COUNTERFACTUAL: with an Outcome line there is no advice, whatever else is missing.
  assert.equal(assignmentAdvice('Outcome: a test that reproduces the duplicate.'), '');
});
