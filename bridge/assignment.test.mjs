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
  // COUNTERFACTUAL: the same words inside a sentence are prose, not a label.
  assert.deepEqual(assignmentSlots('The outcome: nobody knows. My role: unclear. Come first: no. I ask: why? Excellent report: thank you. It is not yours: fine.'), NONE);
  assert.deepEqual(assignmentSlots('[task: Launch report: acted on] kite is fixing B1.'), NONE, 'a task title that ends in "report:"');
  assert.deepEqual(assignmentSlots(''), NONE);
  assert.deepEqual(assignmentSlots(undefined), NONE);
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
