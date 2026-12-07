/**
 * R16: what a task says, so the bird does not have to ask.
 *
 * templates/ASSIGNMENT.md names six labelled lines. A lead writes them in the message of a dispatch;
 * this module reads which ones are there. `./starling dispatch` uses it to print one line of advice
 * (never a refusal) when a new task leaves the outcome out.
 *
 * Only labels are read. Whether a task says its outcome in plain words cannot be told from keywords:
 * against 24 hand-labelled dispatches a keyword rule agreed with the labels no better than chance
 * (work/release/evidence/R16).
 */

// The label opens a line or a sentence: "Outcome: …", "… merged. Role: builder.", "[task: x] Outcome: …".
// Also as a list item, in emphasis, after a dash or an opening bracket, which is how a lead that follows a
// template writes: "- Outcome: …", "1. Outcome: …", "**Outcome:** …", "**Outcome**: …", "… — Outcome: …",
// "(Outcome: …". Not after a comma or a colon: that is how a sentence runs on ("My view, role: unclear").
const OPENS = '(?:^|[.;!?\\](]|\\s[—–-])\\s*(?:(?:[-*•]|\\d+[.)])\\s+)?(?:\\*\\*|__|`)?';
const label = words => new RegExp(`${OPENS}(?:${words})(?:\\*\\*|__|\`)?\\s*:`, 'im');

export const ASSIGNMENT_SLOTS = [
  { key: 'outcome', name: 'Outcome', pattern: label('Outcome') },
  { key: 'role', name: 'Role', pattern: label('Role') },
  { key: 'first', name: 'First', pattern: label('First|Priority') },
  { key: 'ask', name: 'Ask', pattern: label('Ask|Who knows') },
  { key: 'report', name: 'Report as', pattern: label('Report as|Report') },
  { key: 'notYours', name: 'Not yours', pattern: label('Not yours') },
];

/** Which of the six labelled lines a message carries: { outcome: true, role: false, … }. */
export function assignmentSlots(text) {
  const body = String(text || '');
  return Object.fromEntries(ASSIGNMENT_SLOTS.map(slot => [slot.key, slot.pattern.test(body)]));
}

// The three a bird most often has to ask for; the other three apply to some tasks only.
const ADVISED = ['outcome', 'role', 'report'];

/**
 * One line for the lead who just wrote a task with no "Outcome:" line, or '' when it has one.
 * It names the other advised labels that are missing too, so one reading fixes the next dispatch.
 */
export function assignmentAdvice(text, { template = 'templates/ASSIGNMENT.md' } = {}) {
  const has = assignmentSlots(text);
  if (has.outcome) return '';
  const also = ASSIGNMENT_SLOTS.filter(slot => ADVISED.includes(slot.key) && slot.key !== 'outcome' && !has[slot.key]).map(slot => `${slot.name}:`);
  return `advice: this task has no "Outcome:" line (what is true when the slice is done, and by when)`
    + `${also.length ? `; also missing: ${also.join(', ')}` : ''}. It was sent as written. The six lines a bird needs: ${template}`;
}
