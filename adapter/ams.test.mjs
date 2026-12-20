import assert from 'node:assert/strict';
import { detectExecutorLoops, parseAmsSignal, summarizeAmsHealth } from './ams.mjs';
import { classifyMessageBeat, distillBoardCards, distillFastBeat, distillVisualBeats } from './visual-beats.mjs';
import { codeRuns, mapProse } from './code-runs.mjs';

const roster = ['owner', 'alpha', 'beta', 'judge'].map(name => ({ name, base_name: name }));
const agents = roster.map(({ name }) => ({ name, id: `room/${name}` }));
const idByHandle = new Map(agents.map(({ name, id }) => [name, id]));
const work = [{ task: 'Choose a parser', owner: 'owner', thread: 'parser', state: 'Queued' }];
const project = (events, rows = work) => distillBoardCards({ events, agents, idByHandle, room: { work: rows } });

function message(id, from, text, to, fields = {}) {
  return {
    id, type: 'message', instance: from,
    data: { from, text, thread: 'parser', intent: 'inform', delivered_to: Array.isArray(to) ? to : [to], ...fields },
  };
}

assert.equal(parseAmsSignal('[phase: build]\nCANDIDATE: Index by offset').phase, 'prove');
assert.equal(parseAmsSignal('[phase: build]\nCANDIDATE: Index by offset').candidate, 'Index by offset');
assert.equal(parseAmsSignal('VERDICT: REJECT — Missing empty inputs').verdict, 'REJECT');
assert.equal(parseAmsSignal('VERDICT: REJECT — Missing empty inputs').reason, 'Missing empty inputs');
assert.equal(parseAmsSignal('COUNTERFACTUAL: Remove the cache').counterfactual, 'Remove the cache');
assert.equal(parseAmsSignal('> VERDICT: ACCEPT — copied from another thread').verdict, null);

for (const decision of ['REJECT', 'ACCEPT']) {
  const marker = 'VERDICT: ' + decision;
  const reason = decision === 'REJECT' ? 'misses handoffs' : 'covers handoffs';
  for (const report of [
    marker + ', ' + reason, marker + ': ' + reason, marker + '; ' + reason, marker + '. ' + reason, marker + ' (' + reason + ')',
    marker + ' — ' + reason, marker + ' – ' + reason, marker + ' - ' + reason,
    '**' + marker + '** ' + reason, '- ' + marker + ' — ' + reason, '* ' + marker + ': ' + reason,
    '1. **' + marker + '** — ' + reason, '**' + marker + ' — ' + reason + '**',
  ]) {
    const signal = parseAmsSignal(report);
    assert.deepEqual([signal.verdict, signal.reason], [decision, reason], report);
  }
}
const acceptedWork = 'the renderer in #4780, SHA-256 756902bd5eab, and its validation suite 7b874cce3bb6.';
const acceptedWorkSignal = parseAmsSignal('VERDICT: ACCEPT ' + acceptedWork);
assert.deepEqual([acceptedWorkSignal.verdict, acceptedWorkSignal.reason], ['ACCEPT', acceptedWork]);
assert.equal(parseAmsSignal('- **VERDICT: ACCEPT the renderer in #4780**').verdict, 'ACCEPT');
// A bold head closed after the full stop (seen from judges on the council bench) is still the verdict.
assert.equal(parseAmsSignal("**VERDICT: REJECT.** The candidate's own test file fails.").verdict, 'REJECT');
assert.equal(parseAmsSignal('**VERDICT: ACCEPT.** node bridge/x.test.mjs passes and the probe fails on the base.').verdict, 'ACCEPT');
assert.equal(parseAmsSignal('**VERDICT: ACCEPT.** only if the checks succeed').verdict, null);
assert.equal(parseAmsSignal('VERDICT: ACCEPT — Verified behavior when input is empty.').verdict, 'ACCEPT');
assert.equal(parseAmsSignal('VERDICT: ACCEPT — the parser handles empty inputs when the cache is cold').verdict, 'ACCEPT');
assert.equal(parseAmsSignal('VERDICT: REJECT — the parser fails if the file is empty').verdict, 'REJECT');
const quotedOrInstruction = [
  '> - **VERDICT: REJECT** misses handoffs', '- "VERDICT: ACCEPT, reviewed"',
  '- `VERDICT: REJECT: misses handoffs`', '~~~\n1. VERDICT: ACCEPT (approved)\n~~~',
  '    * VERDICT: REJECT; quoted example', 'Please reply with VERDICT: ACCEPT, followed by a reason.',
  '- ```text\n  VERDICT: ACCEPT — tests passed\n  ```',
  'Example:\n- **VERDICT: ACCEPT** tests passed',
  'Choose one of the following:\n1. VERDICT: ACCEPT — tests passed\n2. VERDICT: REJECT — a check failed',
  '    VERDICT: ACCEPT, tests passed', '**VERDICT: ACCEPT** only if the checks succeed',
  'VERDICT: ACCEPTANCE', '**VERDICT: ACCEPT without closing markup',
  'VERDICT: ACCEPT. Only if all checks pass.', 'VERDICT: ACCEPT.v2',
  'VERDICT: ACCEPT the candidate only if tests pass', '**VERDICT: ACCEPT** the candidate once CI succeeds',
  'VERDICT: ACCEPT — the candidate only if tests pass',
  'VERDICT: ACCEPT the patch only after CI passes', 'VERDICT: ACCEPT the patch provided CI passes',
  'VERDICT: ACCEPT — the revised parser only if QA signs off',
  'VERDICT: ACCEPT the candidate or REJECT it', 'VERDICT: ACCEPT the patch?',
  'VERDICT: ACCEPT the <candidate to review>', 'VERDICT: ACCEPT the patch unless the suite fails',
  'Reply with: VERDICT: ACCEPT the patch in #4780', '> VERDICT: ACCEPT the renderer in #4780',
  '### Example response\n- **VERDICT: ACCEPT** the candidate in #4780',
  '**Example verdict:**\n- VERDICT: ACCEPT the renderer in #4780',
];
for (const example of quotedOrInstruction) {
  assert.equal(parseAmsSignal(example).verdict, null, example);
}

// Receiving a handoff does not erase earlier authorship. Alpha and Beta are distinct
// from the room owner and contributed solely by handing off this card.
const chain = [
  message(1, 'alpha', 'HANDOFF: Review the parser', 'beta'),
  message(2, 'beta', 'HANDOFF: Review the revised parser', 'alpha'),
];
const contributorPass = message(3, 'alpha', 'VERDICT: ACCEPT — Evidence agrees', 'beta', { reply_to: 2 });
const independentPass = message(4, 'judge', 'VERDICT: ACCEPT — Independently checked', 'owner');
assert.equal(classifyMessageBeat(contributorPass, { idByHandle }).beatKind, 'verified');
const [pending] = project([...chain, contributorPass]);
assert.equal(pending.lane, 'review');
assert.equal(pending.waitingOn, 'review');
assert.equal(pending.judgedBy, null);
assert.ok(pending.contributors.includes('room/alpha'));
assert.ok(pending.contributors.includes('room/beta'));
const [accepted] = project([...chain, contributorPass, independentPass]);
assert.deepEqual([accepted.lane, accepted.judgedBy, accepted.verifiedBy], ['done', 'room/judge', 'room/judge']);
assert.ok(!accepted.contributors.includes(accepted.judgedBy));
const formattedSelfPass = message(3, 'alpha', '1. **VERDICT: ACCEPT** evidence agrees', 'beta', { reply_to: 2 });
assert.equal(classifyMessageBeat(formattedSelfPass, { idByHandle }).beatKind, 'verified');
const [stillPending] = project([...chain, formattedSelfPass]);
assert.deepEqual([stillPending.lane, stillPending.judgedBy], ['review', null]);
const examples = quotedOrInstruction.map((example, i) => message(3 + i, 'judge', example, 'owner'));
const [withoutVerdict] = project([...chain, ...examples]);
assert.deepEqual([withoutVerdict.lane, withoutVerdict.judgedBy, withoutVerdict.objections], ['review', null, []]);
// One speaker can report implementation and a verdict/check on different lines.
const submitted = message(31, 'owner', 'HANDOFF: Verify the parser', 'beta');
const combined = message(32, 'beta', 'Fixed the parser.\nVERDICT: ACCEPT — Passed', 'owner', { reply_to: 31 });
const [ownFix] = project([submitted, combined]);
assert.deepEqual([ownFix.lane, ownFix.judgedBy], ['review', null]);
assert.ok(ownFix.contributors.includes('room/beta'));
const checkedFix = message(32, 'beta', 'Fixed the parser.\nCOUNTERFACTUAL: Disable the cache', 'owner');
const fixReturn = message(33, 'owner', 'HANDOFF: Retest this revision', 'beta');
const [ownCheck] = project([submitted, checkedFix, fixReturn, { ...combined, id: 34,
  data: { ...combined.data, text: 'VERDICT: ACCEPT', reply_to: 33 } }]);
assert.deepEqual([ownCheck.lane, ownCheck.judgedBy, ownCheck.counterfactuals], ['review', null, 1]);
const transported = JSON.parse(JSON.stringify(project(chain)));
const unlinkedPass = message(3, 'alpha', 'All checks passed.', 'beta');
assert.notEqual(distillFastBeat(unlinkedPass, { idByHandle, boardCards: transported })?.targetLane, 'done');
assert.equal(distillFastBeat(independentPass, { idByHandle, boardCards: transported })?.targetLane, 'done');

// The first explicit AMS verdict activates strict separation even when the
// reviewer claimed an ordinary review request before any protocol marker.
const reviewWork = [{ ...work[0], artifact: 'src/parser.mjs' }];
// Native explore/prove requests carry candidate text inside the assignment itself.
for (const [phase, header, candidateLine] of [
  ['prove', 'COUPLED EXECUTION (AMS Commit & Prune Context)', 'Committed Candidate: Preserve input order'],
  ['explore', 'DECOUPLED EXPLORATION (AMS Anti-Groupthink + Devils Advocacy)', 'CANDIDATE: <one independent parser design>'],
]) {
  const body = `[phase: ${phase}] ${header}\n${candidateLine}\n[artifact: src/parser.mjs]`;
  const assignment = message(601, 'owner', body, 'alpha', { intent: 'request' });
  assert.equal(classifyMessageBeat(assignment, { idByHandle }).beatKind, 'dispatch', phase);
  const [task] = project([assignment], reviewWork);
  assert.deepEqual([task.lane, task.ownerId, task.reviewerId, task.waitingOn, task.candidates],
    ['todo', 'room/alpha', null, null, []], phase);
}

const submit = message(610, 'alpha', 'CANDIDATE: Preserve input order\n[artifact: src/parser.mjs]', 'judge');
const reject = message(611, 'judge', 'VERDICT: REJECT — Missing empty rows', 'alpha', { reply_to: 610 });
const revisedSubmission = message(612, 'alpha',
  'CANDIDATE: Both findings from #4683 are fixed.\nFixed the missing empty rows.\n[artifact: src/parser.mjs]', 'judge');
const selfAcceptance = message(613, 'alpha', 'VERDICT: ACCEPT — My fixtures pass', 'judge');
const outsideAcceptance = message(614, 'judge', 'VERDICT: ACCEPT — Verified both fixes', 'alpha', { reply_to: 612 });
const submissionStory = [submit, reject, revisedSubmission, selfAcceptance, outsideAcceptance];
const unassignedWork = [{ ...reviewWork[0], owner: '' }];
const statesAtSubmission = [
  ['review', 'review', null], ['doing', 'rework', null], ['review', 'review', null],
  ['review', 'review', null], ['done', null, 'room/judge'],
];
const liveSubmissions = submissionStory.map((_, index) => project(submissionStory.slice(0, index + 1), unassignedWork)[0]);
for (const [i, card] of liveSubmissions.entries()) {
  assert.deepEqual([card.lane, card.waitingOn, card.judgedBy], statesAtSubmission[i], `Submission state at #${submissionStory[i].id}`);
  assert.equal(card.ownerId, 'room/alpha');
  if (i === 0 || i === 2) {
    assert.deepEqual([card.reviewerId, card.awaitingId, card.badge], ['room/judge', 'room/judge', '⇄']);
    assert.equal(card.replay.reviewSeq, submissionStory[i].id);
    assert.equal(card.replay.submissionSeq ?? card.replay.reviewSeq, submissionStory[i].id);
    assert.ok(!card.replay.needsHandoff);
  }
}
assert.deepEqual(liveSubmissions.at(-1).candidates.map(item => item.seq), [610, 612]);
const submissionFrames = distillVisualBeats(submissionStory, {
  idByHandle, boardCards: JSON.parse(JSON.stringify([liveSubmissions.at(-1)])),
});
for (const [index, event] of submissionStory.entries()) {
  const card = submissionFrames.find(frame => frame.seq === event.id)?.boardAt[0];
  assert.ok(card, `Missing candidate replay frame at #${event.id}`);
  for (const key of ['lane', 'waitingOn', 'awaitingId', 'ownerId', 'reviewerId', 'judgedBy', 'verifiedBy', 'candidates']) {
    assert.deepEqual(card[key], liveSubmissions[index][key], `Replay field ${key} at #${event.id}`);
  }
}
const afterReject = JSON.parse(JSON.stringify([liveSubmissions[1]]));
const submissionStream = { idByHandle, boardCards: afterReject };
assert.equal(distillFastBeat(revisedSubmission, submissionStream)?.targetLane, 'review');
assert.notEqual(distillFastBeat(selfAcceptance, submissionStream)?.targetLane, 'done');
assert.equal(distillFastBeat(outsideAcceptance, submissionStream)?.targetLane, 'done');

// A fix can resubmit the revision explicitly to a judge, including when the lead is copied.
const fixedReport = 'Fixed F5 and F6. [artifact: src/parser.mjs]';
const fixCases = [
  [fixedReport, 'judge', false],
  [fixedReport + '\n@judge, please re-judge on these hashes.', 'judge', true],
  ['All three findings are confirmed and fixed. [artifact: src/parser.mjs]\nPlease re-judge on these hashes.',
    ['judge', 'owner'], true],
];
for (const [text, recipients, resubmitted] of fixCases) {
  const fix = message(615, 'alpha', text, recipients, { intent: 'request', reply_to: reject.id });
  const accept = message(616, 'judge', 'VERDICT: ACCEPT — Rechecked the new hashes', 'alpha', { reply_to: fix.id });
  const revisions = [submit, reject, fix];
  const updated = project(revisions, unassignedWork);
  assert.deepEqual([updated[0].lane, updated[0].waitingOn], resubmitted ? ['review', 'review'] : ['doing', null], text);
  assert.ok(updated[0].contributors.includes('room/alpha'));
  assert.ok(!updated[0].contributors.includes('room/judge'));
  if (resubmitted && recipients === 'judge') {
    assert.deepEqual([updated[0].reviewerId, updated[0].awaitingId], ['room/judge', 'room/judge']);
  }
  const fast = distillFastBeat(accept, { idByHandle, boardCards: updated });
  assert.equal(fast?.targetLane === 'done', resubmitted, text);
  const judged = project([...revisions, accept], unassignedWork);
  assert.equal(judged[0].judgedBy, resubmitted ? 'room/judge' : null, text);
}

const contributorOnlyInvite = message(617, 'beta',
  '[phase: judge] INDEPENDENT JUDGE REVIEW\nRead the diff cold and return a verdict.', 'alpha', { intent: 'request' });
const alreadyDoneEvents = [...submissionStory, contributorOnlyInvite];
const stillDone = project(alreadyDoneEvents, unassignedWork);
assert.deepEqual([stillDone[0].lane, stillDone[0].verifiedBy, stillDone[0].judgedBy, stillDone[0].waitingOn],
  ['done', 'room/judge', 'room/judge', null], 'A review invitation to the contributor reopened independently accepted work');
const afterInvite = distillVisualBeats(alreadyDoneEvents, { idByHandle, boardCards: structuredClone(stillDone) }).at(-1);
assert.deepEqual([afterInvite.seq, afterInvite.boardAt[0].lane, afterInvite.boardAt[0].judgedBy], [617, 'done', 'room/judge']);
assert.notEqual(distillFastBeat(contributorOnlyInvite, { idByHandle, boardCards: [liveSubmissions.at(-1)] })?.targetLane, 'review');

const claimHistory = [
  message(40, 'owner', 'OPEN HELP REQUEST: Review the parser. [artifact: src/parser.mjs]', 'beta', { intent: 'request' }),
  message(41, 'beta', 'Claiming the review.', 'owner', { reply_to: 40 }),
  message(42, 'owner', 'HANDOFF: Verify the parser', 'beta'),
];
const claimantVerdict = message(43, 'beta', 'VERDICT: ACCEPT', 'owner');
const outsideVerdict = message(44, 'judge', 'VERDICT: ACCEPT', 'owner');
const [claimedReview] = project([...claimHistory, claimantVerdict], reviewWork);
assert.deepEqual([claimedReview.lane, claimedReview.waitingOn, claimedReview.judgedBy], ['review', 'review', null]);
assert.ok(claimedReview.contributors.includes('room/beta'));
const [independentReview] = project([...claimHistory, claimantVerdict, outsideVerdict], reviewWork);
assert.deepEqual([independentReview.lane, independentReview.judgedBy], ['done', 'room/judge']);
const preVerdict = project(claimHistory, reviewWork);
assert.equal(preVerdict.length, 1);
for (const boardCards of [preVerdict, JSON.parse(JSON.stringify(preVerdict))]) {
  const fastOptions = { idByHandle, boardCards };
  const denied = distillFastBeat(claimantVerdict, fastOptions);
  assert.equal(denied?.beatKind, 'verified', 'The authored verdict is visible when its move is denied');
  assert.notEqual(denied.targetLane, 'done');
  assert.equal(distillFastBeat(outsideVerdict, fastOptions)?.targetLane, 'done');
}

// The CLI asks another agent to judge a card, including examples of the replies it expects.
const judgePrompt = [
  '[phase: judge] INDEPENDENT JUDGE REVIEW (AMS Generator-Evaluator Separation + Counterfactual Check)',
  '[artifact: src/parser.mjs]',
  'Read the artifact and return an explicit verdict:',
  "- 'VERDICT: ACCEPT — <verified evidence>' (if sound), OR",
  "- 'VERDICT: REJECT — <concrete objection>' (if flawed).",
].join('\n');
const judgeRequest = message(52, 'beta', judgePrompt, 'judge', { intent: 'request' });
const judgeAccept = message(53, 'judge', 'VERDICT: ACCEPT — checked empty rows', 'beta', { reply_to: 52 });
const candidate = message(51, 'alpha', 'CANDIDATE: Scan in one pass [artifact: src/parser.mjs]', 'owner');
const threadOnlyRequest = message(52, 'beta', '[phase: judge] Review the candidate', 'judge', { intent: 'request' });

// A candidate author and the lead can select judges. Another independent observer cannot award approval.
const firstVersion = message(701, 'alpha', 'CANDIDATE: Parser v1 [artifact: src/parser.mjs]', 'owner');
const firstInvite = message(702, 'owner', '[phase: judge] Review parser v1', 'judge', { intent: 'request', reply_to: 701 });
const v1Rejection = message(703, 'judge', 'VERDICT: REJECT — Missing rows', 'alpha', { reply_to: 702 });
const secondVersion = message(704, 'alpha', 'CANDIDATE: Parser v2 [artifact: src/parser.mjs]', 'judge', { intent: 'request' });
const versionTwo = [firstVersion, firstInvite, v1Rejection, secondVersion];
const multipleJudges = message(702, 'alpha', '[phase: judge] Review parser v1', ['owner', 'judge'], { intent: 'request' });
const changedInvite = message(705, 'owner', '[phase: judge] Review parser v2', 'beta', { intent: 'request', reply_to: 704 });
const staleInvite = message(705, 'owner', '[phase: judge] Review parser v1', 'beta', { intent: 'request', reply_to: 701 });
const staleInviteToCurrentJudge = message(705, 'owner', '[phase: judge] Review parser v1', 'judge', { intent: 'request', reply_to: 701 });
const assignmentAnchor = message(700, 'owner', '[task: Build the parser] [artifact: src/parser.mjs]', 'alpha', { intent: 'request' });
const reviewAssignment = message(705, 'alpha', '[phase: judge] Review the assigned parser', 'beta', { intent: 'request', reply_to: 700 });
const missingAnchor = message(705, 'owner', '[phase: judge] Review the parser [artifact: src/parser.mjs]', 'beta', { intent: 'request', reply_to: 699 });
// Both invitations refer to v1. Its replacement judge can answer either the candidate or the latest invitation.
const replacementOnV1 = message(703, 'owner', '[phase: judge] Reassign parser v1', 'beta', { intent: 'request', reply_to: firstVersion.id });
const reassignedV1 = [firstVersion, firstInvite, replacementOnV1];
// A different sender can reply to the superseded invitation, but that old reference cannot reassign the review.
const staleOnV1 = message(705, 'alpha', '[phase: judge] Review parser v1 again', 'judge', { intent: 'request', reply_to: firstInvite.id });
for (const [history, author, parent, eligible] of [
  [[firstVersion], 'beta', null, false],
  [[firstVersion, firstInvite], 'beta', null, false],
  [versionTwo, 'beta', null, false], [versionTwo, 'beta', 704, false],
  [versionTwo, 'judge', 704, true],
  [[firstVersion, multipleJudges], 'beta', null, false],
  [[firstVersion, multipleJudges], 'owner', null, true],
  [[firstVersion, multipleJudges], 'judge', null, true],
  [reassignedV1, 'beta', replacementOnV1.id, true],
  [reassignedV1, 'beta', firstVersion.id, true],
  [reassignedV1, 'judge', firstInvite.id, false],
  [[...reassignedV1, staleOnV1], 'judge', staleOnV1.id, false],
  [[...reassignedV1, staleOnV1], 'beta', firstVersion.id, true],
  [[...versionTwo, changedInvite], 'judge', null, false],
  [[...versionTwo, changedInvite], 'judge', 702, false],
  [[...versionTwo, changedInvite], 'beta', 705, true],
  [[assignmentAnchor, ...versionTwo, reviewAssignment], 'beta', 705, true],
  [[...versionTwo, missingAnchor], 'beta', null, false],
  [[...versionTwo, staleInvite], 'beta', null, false],
  [[...versionTwo, staleInvite], 'judge', 704, true],
  [[...versionTwo, staleInviteToCurrentJudge], 'judge', 705, false],
  [[...versionTwo, staleInviteToCurrentJudge], 'judge', 704, true],
]) {
  const offer = project(history, []);
  const verdict = message(706, author, 'VERDICT: ACCEPT — Independently checked', 'alpha',
    parent ? { reply_to: parent } : {});
  const events = [...history, verdict];
  const board = project(events, []);
  const expected = eligible ? ['done', 'room/' + author] : ['review', null];
  const context = `offer #${history.at(-1).id}, ${author}, parent ${parent}`;
  assert.deepEqual([board[0].lane, board[0].judgedBy], expected, context);
  if (!eligible) assert.equal(board[0].reviewerId, offer[0].reviewerId, context);
  const last = distillVisualBeats(events, { idByHandle, boardCards: JSON.parse(JSON.stringify(board)) }).at(-1);
  assert.deepEqual([last.boardAt[0].lane, last.boardAt[0].judgedBy], expected, `Replay: ${context}`);
  assert.equal(distillFastBeat(verdict, { idByHandle, boardCards: offer })?.targetLane === 'done', eligible, context);
  if (!parent) {
    const detached = JSON.parse(JSON.stringify(offer));
    assert.equal(distillFastBeat(verdict, { idByHandle, boardCards: detached })?.targetLane === 'done', eligible, context);
  }
}

const firstAcceptance = message(703, 'judge', 'VERDICT: ACCEPT — Reviewed v1', 'owner', { reply_to: 702 });
const acceptedV1 = [firstVersion, firstInvite, firstAcceptance];
const withdrawn = message(704, 'judge', 'VERDICT: REJECT — Regression in v1', 'owner', { reply_to: 703 });
const withdrawnEvents = [...acceptedV1, withdrawn];
const withdrawnBoard = project(withdrawnEvents, []);
const [withdrawnCard] = withdrawnBoard;
assert.deepEqual([withdrawnCard.lane, withdrawnCard.waitingOn, withdrawnCard.badge, withdrawnCard.judgedBy, withdrawnCard.verifiedBy],
  ['doing', 'rework', '!', null, null]);
assert.deepEqual(withdrawnCard.objections, [{ by: 'room/judge', seq: 704, reason: 'Regression in v1' }]);
const withdrawalFrames = distillVisualBeats(withdrawnEvents, { idByHandle, boardCards: JSON.parse(JSON.stringify(withdrawnBoard)) });
assert.deepEqual(withdrawalFrames.slice(-2).map(beat => [beat.seq, beat.boardAt[0].lane, beat.boardAt[0].judgedBy]),
  [[703, 'done', 'room/judge'], [704, 'doing', null]]);
assert.equal(distillFastBeat(withdrawn, { idByHandle, boardCards: project(acceptedV1, []) })?.targetLane, 'doing');

const thirdParty = { ...withdrawn, instance: 'beta', data: { ...withdrawn.data, from: 'beta' } };
const secondAcceptance = message(705, 'judge', 'VERDICT: ACCEPT — Reviewed v2', 'alpha', { reply_to: 704 });
const wrongRevision = { ...withdrawn, id: 706 };
for (const [history, invalidWithdrawal] of [[acceptedV1, thirdParty], [[...acceptedV1, secondVersion, secondAcceptance], wrongRevision]]) {
  const events = [...history, invalidWithdrawal];
  const board = project(events, []);
  assert.deepEqual([board[0].lane, board[0].judgedBy, board[0].objections], ['done', 'room/judge', []]);
  const last = distillVisualBeats(events, { idByHandle, boardCards: JSON.parse(JSON.stringify(board)) }).at(-1);
  assert.deepEqual([last.boardAt[0].lane, last.boardAt[0].judgedBy], ['done', 'room/judge']);
  assert.equal(distillFastBeat(invalidWithdrawal, { idByHandle, boardCards: project(history, []) })?.targetLane, undefined);
}

for (const [history, rows, invitation] of [[[], [], threadOnlyRequest], [[candidate], reviewWork, judgeRequest]]) {
  const before = project(history, rows)[0];
  const pendingBoard = project([...history, invitation], rows);
  assert.equal(pendingBoard.length, 1, 'The invitation attaches to the existing card when present');
  const requested = pendingBoard[0];
  assert.deepEqual([requested.lane, requested.waitingOn, requested.reviewerId, requested.awaitingId],
    ['review', 'review', 'room/judge', 'room/judge']);
  assert.notEqual(requested.ownerId, 'room/judge');
  assert.ok(!requested.contributors.includes('room/judge'));
  if (before) {
    assert.equal(requested.id, before.id);
    assert.equal(requested.ownerId, before.ownerId);
    assert.deepEqual(requested.contributors, before.contributors);
  }
  assert.equal(distillFastBeat(judgeAccept, { idByHandle, boardCards: pendingBoard })?.targetLane, 'done');
  // A serialized board has the reviewer but lacks the delivery evidence for a linked reply.
  const provisional = distillFastBeat(judgeAccept, { idByHandle, boardCards: JSON.parse(JSON.stringify(pendingBoard)) });
  assert.equal(provisional?.beatKind, 'verified');
  assert.equal(provisional.targetLane, undefined);
  const unlinkedAccept = message(53, 'judge', 'VERDICT: ACCEPT — checked empty rows', 'beta');
  assert.equal(distillFastBeat(unlinkedAccept, {
    idByHandle, boardCards: JSON.parse(JSON.stringify(pendingBoard)),
  })?.targetLane, 'done');
  const events = [...history, invitation, judgeAccept];
  const completed = project(events, rows);
  assert.equal(completed.length, 1);
  assert.deepEqual([completed[0].id, completed[0].lane, completed[0].judgedBy],
    [requested.id, 'done', 'room/judge']);
  const frames = distillVisualBeats(events, { idByHandle, boardCards: JSON.parse(JSON.stringify(completed)) });
  for (const [seq, live] of [[invitation.id, requested], [judgeAccept.id, completed[0]]]) {
    const replayed = frames.find(beat => beat.seq === seq)?.boardAt.find(card => card.id === live.id);
    assert.ok(replayed, 'The judge request and verdict each get a replay frame');
    for (const key of ['lane', 'ownerId', 'reviewerId', 'waitingOn', 'awaitingId', 'contributors', 'judgedBy']) {
      assert.deepEqual(replayed[key], live[key], 'Replay differs on ' + key + ' at #' + seq);
    }
  }
}
const otherVerdict = message(53, 'alpha', 'VERDICT: ACCEPT — unrelated review', 'beta');
const [stillAwaiting] = project([threadOnlyRequest, otherVerdict], []);
assert.deepEqual([stillAwaiting.lane, stillAwaiting.ownerId, stillAwaiting.reviewerId, stillAwaiting.judgedBy],
  ['review', null, 'room/judge', null], 'An unsolicited verdict on an ownerless review must not claim the card');
assert.ok(!stillAwaiting.contributors.includes('room/alpha'));
const [afterWait] = project([threadOnlyRequest, otherVerdict, { ...judgeAccept, id: 54 }], []);
assert.deepEqual([afterWait.lane, afterWait.ownerId, afterWait.judgedBy], ['done', null, 'room/judge']);
const inviteAuthor = message(52, 'beta', judgePrompt, 'alpha', { intent: 'request' });
const authorAccept = message(53, 'alpha', 'VERDICT: ACCEPT — checked empty rows', 'beta', { reply_to: 52 });
const [deniedAuthor] = project([candidate, inviteAuthor, authorAccept], reviewWork);
assert.deepEqual([deniedAuthor.ownerId, deniedAuthor.lane, deniedAuthor.waitingOn, deniedAuthor.judgedBy],
  ['room/owner', 'review', 'review', null]);
assert.ok(deniedAuthor.contributors.includes('room/alpha'), 'A review invitation preserves prior authorship');
const reviewerRoster = agents.map(a => a.name === 'judge' ? { ...a, artifact: 'src/parser.mjs' } : a);
const rosterReview = distillBoardCards({ events: [judgeRequest, judgeAccept], agents: reviewerRoster, idByHandle });
assert.deepEqual(rosterReview.map(c => [c.ownerId, c.contributors, c.lane, c.judgedBy]),
  [[null, [], 'done', 'room/judge']], 'An artifact in a reviewer profile does not establish authorship');
const checkOnly = message(52, 'beta', '[phase: judge] Review the candidate\nDecisive & Counterfactual Check: node tests/rows.test.mjs',
  'judge', { intent: 'request' });
const [reviewByThread] = project([checkOnly], reviewWork);
assert.deepEqual([reviewByThread.id, reviewByThread.ownerId, reviewByThread.lane, reviewByThread.reviewerId],
  [project([], reviewWork)[0].id, 'room/owner', 'review', 'room/judge'], 'A test command is not an artifact selector');
const sharedArtifact = [...reviewWork, { ...reviewWork[0], owner: 'beta', thread: 'another-task' }];
const sharedBoard = project([judgeRequest, judgeAccept], sharedArtifact);
assert.equal(sharedBoard.length, 2);
assert.equal(sharedBoard.find(card => card.thread === 'parser').judgedBy, 'room/judge');
assert.equal(sharedBoard.find(card => card.thread === 'another-task').lane, 'todo');
const inviteTwo = message(52, 'beta', '[phase: judge] Review the candidate', ['alpha', 'judge'], { intent: 'request' });
const [twoInvited] = project([inviteTwo], []);
assert.deepEqual([twoInvited.lane, twoInvited.waitingOn, twoInvited.reviewerId, twoInvited.ownerId],
  ['review', 'review', null, null]);
const [oneResponded] = project([inviteTwo, judgeAccept], []);
assert.deepEqual([oneResponded.lane, oneResponded.ownerId, oneResponded.judgedBy], ['done', null, 'room/judge']);
for (const instruction of ['[phase: prove] Implement row parsing', 'Implement row parsing using the example `[phase: judge]`']) {
  const [assigned] = project([message(52, 'beta', instruction, 'judge', { intent: 'request' })], []);
  assert.deepEqual([assigned.lane, assigned.ownerId, assigned.reviewerId], ['todo', 'room/judge', null]);
}

// #2954 invited a recheck. The reviewer's #2974 update explicitly deferred the decision.
const cliReview = message(2829, 'owner', '[phase: judge] Review Slice B. [artifact: starling]', 'judge',
  { thread: 'ams-cli', intent: 'request' });
const priorReject = message(2888, 'judge', 'VERDICT: REJECT — Slice B needs corrections.', 'owner',
  { thread: 'ams-cli', reply_to: 2829 });
const cliHandoff = message(2954, 'owner', 'HANDOFF: Slice B R1-R3 fixed and verified (`STARLING_V2_ACCEPTANCE_OK`). [artifact: starling]', 'judge',
  { thread: 'ams-cli', intent: 'request' });
const interim = message(2974, 'judge',
  'Interim result: R1, R2 and R3 are verified. I will give the final verdict once nida lands R4, as you asked.', 'owner',
  { thread: 'ams-cli', reply_to: 2954 });
const recheck = [cliReview, priorReject, cliHandoff];
const signoff = message(3150, 'judge', 'VERDICT: ACCEPT — all four regressions passed.', 'owner',
  { thread: 'ams-cli', reply_to: 2954 });
for (const note of [interim, { ...interim, data: { ...interim.data, text: 'All four checks passed.' } }]) {
  const boardBefore = project(recheck, []);
  const [before] = boardBefore;
  const [after] = project([...recheck, note], []);
  assert.deepEqual([after.id, after.lane, after.judgedBy, after.verifiedBy, after.contributors],
    [before.id, 'review', null, null, before.contributors], 'An AMS progress report cannot supply the final verdict');
  const fastNote = distillFastBeat(note, { idByHandle, boardCards: boardBefore });
  assert.deepEqual([fastNote.beatKind, fastNote.targetLane], ['sync', undefined]);
}
const signedEvents = [...recheck, interim, signoff];
const signedBoard = project(signedEvents, []);
const signedFrames = distillVisualBeats(signedEvents, { idByHandle, boardCards: JSON.parse(JSON.stringify(signedBoard)) });
for (const [seq, lane, judge] of [[2974, 'review', null], [3150, 'done', 'room/judge']]) {
  const frame = signedFrames.find(frame => frame.seq === seq);
  assert.equal(frame.beatKind, judge ? 'verified' : 'sync');
  const card = frame.boardAt[0];
  assert.deepEqual([card.lane, card.judgedBy, card.verifiedBy], [lane, judge, judge]);
}
const legacyPass = { ...interim, data: { ...interim.data, text: 'All four checks passed.' } };
const [legacyResult] = project([cliHandoff, legacyPass], []);
assert.deepEqual([legacyResult.lane, legacyResult.verifiedBy], ['done', 'room/judge']);

// #3073 reported a kernel fix. Its validation command also named the CLI slice's artifact.
const kernelDispatch = message(2951, 'owner', 'Please update the kernel so ./starling ams judge assigns the proper role.', 'alpha',
  { thread: 'ams-kernel', intent: 'request', reply_to: 2888 });
const kernelFix = message(3073, 'alpha', 'Fixed R4. ./starling verify passed all suites.', 'owner', { thread: 'ams-kernel' });
const linkedFix = { ...kernelFix, data: { ...kernelFix.data, text: 'Fixed R4.', reply_to: 2951 } };
for (const [history, related] of [[[cliReview], [kernelFix]], [[cliReview, priorReject], [kernelDispatch, linkedFix]]]) {
  const [original] = project(history, []);
  const events = [...history, ...related];
  const board = project(events, []);
  const cli = board.find(card => card.thread === 'ams-cli');
  assert.deepEqual([cli.updatedSeq, cli.lane, cli.ownerId, cli.contributors], [original.updatedSeq, original.lane, null, []],
    'Neither a command path nor a cross-thread reply chain can give a different slice an implementer');
  const lastFrame = distillVisualBeats(events, { idByHandle, boardCards: board }).at(-1);
  const atFix = lastFrame.boardAt.find(card => card.id === cli.id);
  assert.deepEqual([atFix.lane, atFix.ownerId, atFix.contributors], [original.lane, null, []]);
}
const testReview = { ...cliReview, data: { ...cliReview.data, text: '[phase: judge] Review [artifact: tests/cli.test.mjs]' } };
const ranTest = { ...kernelFix, data: { ...kernelFix.data, text: 'Fixed row parsing. Ran node tests/cli.test.mjs.' } };
const sameThreadFiles = [
  { task: 'Row parser', artifact: 'src/rows.mjs', thread: 'ams-kernel' },
  { task: 'Test runner', artifact: 'tests/cli.test.mjs', thread: 'ams-kernel' },
];
const scopedFix = { ...ranTest, data: { ...ranTest.data, text: 'Fixed src/rows.mjs; ran node tests/cli.test.mjs.' } };
const scopedBoard = project([scopedFix], sameThreadFiles);
const parserTitle = project([], [sameThreadFiles[0]])[0].title;
assert.deepEqual(scopedBoard.filter(c => c.contributors.includes('room/alpha')).map(c => c.title), [parserTitle]);
assert.ok(project([ranTest], sameThreadFiles).every(c => !c.contributors.includes('room/alpha')));
const [testCard] = project([testReview, ranTest], []);
assert.deepEqual([testCard.lane, testCard.ownerId, testCard.contributors], ['review', null, []],
  'Running another thread’s test does not establish authorship of that test');
for (const fields of [{ thread: 'ams-cli' }, { thread: 'ams-kernel', text: 'Fixed the entry point. [artifact: starling]' }]) {
  const scopedFix = { ...kernelFix, data: { ...kernelFix.data, ...fields } };
  const [implemented] = project([cliReview, scopedFix], []);
  assert.deepEqual([implemented.lane, implemented.ownerId, implemented.contributors], ['doing', 'room/alpha', ['room/alpha']]);
}

const archive = [
  message(11, 'alpha', 'CANDIDATE: Scan in one pass', 'owner'),
  message(12, 'owner', 'HANDOFF: Assess the candidate', 'judge'),
  message(13, 'judge', 'OBJECTION: Empty rows disappear', 'owner'),
  message(14, 'beta', 'VERDICT: REJECT — Invalid rows merge', 'owner'),
  message(15, 'judge', 'COUNTERFACTUAL: Drop empty rows from the fixture', 'owner'),
  message(16, 'beta', 'CANDIDATE: Preserve row boundaries', 'owner'),
  message(17, 'owner', 'HANDOFF: Check the second candidate', 'judge'),
  message(18, 'judge', 'VERDICT: ACCEPT', 'owner', { reply_to: 17 }),
];
const formattedRejections = [
  ...archive.slice(0, 2),
  message(13, 'judge', '- **VERDICT: REJECT** misses handoffs', 'owner'),
  message(14, 'beta', '1. VERDICT: REJECT (missing joined inputs)', 'owner'),
];
const rejectedBoard = project(formattedRejections);
const [sentBack] = rejectedBoard;
assert.deepEqual(sentBack.objections, [
  { by: 'room/judge', reason: 'misses handoffs', seq: 13 },
  { by: 'room/beta', reason: 'missing joined inputs', seq: 14 },
]);
assert.deepEqual([sentBack.lane, sentBack.ideaBasinRisk], ['doing', true]);
const rejectionFrames = distillVisualBeats(formattedRejections, { idByHandle, boardCards: rejectedBoard });
assert.deepEqual(rejectionFrames.filter(beat => beat.seq >= 13)
  .map(beat => [beat.seq, beat.beatKind, beat.boardAt[0].ideaBasinRisk]),
  [[13, 'finding', false], [14, 'finding', true]]);
assert.equal(summarizeAmsHealth({ events: formattedRejections, roster }).objectionCount, 2);
const rejectedHealth = summarizeAmsHealth({ events: formattedRejections, roster, board: rejectedBoard });
assert.deepEqual([rejectedHealth.objectionCount, rejectedHealth.phase], [2, 'backtrack']);
for (const event of [archive[2], archive[3]]) {
  assert.equal(classifyMessageBeat(event, { idByHandle }).beatKind, 'finding');
}
const firstCandidate = { by: 'room/alpha', summary: 'Scan in one pass', seq: 11 };
const secondCandidate = { by: 'room/beta', summary: 'Preserve row boundaries', seq: 16 };
const objections = [
  { by: 'room/judge', reason: 'Empty rows disappear', seq: 13 },
  { by: 'room/beta', reason: 'Invalid rows merge', seq: 14 },
];
const [challenged] = project(archive.slice(0, 5));
assert.deepEqual(challenged.candidates, [firstCandidate]);
assert.deepEqual(challenged.objections, objections);
assert.equal(challenged.counterfactuals, 1);
assert.equal(challenged.ideaBasinRisk, true);
assert.ok(challenged.contributors.includes('room/alpha'));
assert.ok(!challenged.contributors.includes('room/judge'), 'Reviewing and running a counterfactual do not author a candidate');
const [revised] = project(archive.slice(0, 6));
assert.equal(revised.ideaBasinRisk, false);
assert.deepEqual(revised.candidates, [firstCandidate, secondCandidate]);
assert.deepEqual(revised.objections, objections, 'A fresh candidate preserves earlier objections');
const [retired] = project([...archive.slice(0, 5), message(16, 'owner', 'CANCELLED: Parser decision retired', 'judge')]);
assert.deepEqual([retired.lane, retired.ideaBasinRisk], ['cancelled', false]);
const [roomAccepted] = project(archive.slice(0, 5), [{ ...work[0], state: 'Done (#17)' }]);
assert.deepEqual([roomAccepted.lane, roomAccepted.verifiedBy, roomAccepted.ideaBasinRisk], ['done', 'room', false]);

const finalBoard = project(archive);
assert.deepEqual([finalBoard[0].lane, finalBoard[0].judgedBy], ['done', 'room/judge']);
const frames = distillVisualBeats(archive, { idByHandle, boardCards: JSON.parse(JSON.stringify(finalBoard)) });
function frame(seq) {
  return frames.find(beat => beat.seq === seq).boardAt[0];
}
assert.deepEqual(frame(12).candidates, [firstCandidate]);
assert.deepEqual(frame(12).objections, []);
assert.equal(frame(12).counterfactuals, 0);
assert.ok(!frame(12).contributors.includes('room/beta'));
assert.deepEqual(frame(14).objections, objections);
assert.equal(frame(14).ideaBasinRisk, true);
assert.equal(frame(17).ideaBasinRisk, false);
assert.equal(frame(17).counterfactuals, 1);
assert.deepEqual(frame(18).candidates, finalBoard[0].candidates);
assert.equal(frame(18).judgedBy, finalBoard[0].judgedBy);

// Two authored objections may have identical text. Journal sequence distinguishes
// them from a redelivery and preserves the moment the second objection triggers risk.
const again = { ...archive[2], id: 14 };
const repeated = [...archive.slice(0, 3), again];
const repeatedFrames = distillVisualBeats(repeated, { idByHandle, boardCards: project(repeated) });
for (const [seq, risk, objectionsAt] of [[13, false, [13]], [14, true, [13, 14]]]) {
  const at = repeatedFrames.find(beat => beat.seq === seq)?.boardAt[0];
  assert.ok(at, `Missing replay frame for objection #${seq}`);
  assert.equal(at.ideaBasinRisk, risk);
  assert.deepEqual(at.objections.map(item => item.seq), objectionsAt);
}

assert.equal(summarizeAmsHealth({ roster }), null);
const direct = message(21, 'owner', '[phase: explore]', 'alpha');
const coupled = [
  direct,
  message(22, 'alpha', 'First alternative', ['beta', 'judge']),
  message(23, 'beta', 'Second alternative', ['owner', 'judge']),
];
const health = events => summarizeAmsHealth({ roster, events });
const exploring = health(coupled);
assert.deepEqual([exploring.phase, exploring.couplingRatio, exploring.groupthinkRisk, exploring.topology],
  ['explore', 0.67, true, 'coupled']);
const twoOuter = [roster[0], roster[1], { ...roster[2], parent_name: roster[0].name }];
assert.equal(summarizeAmsHealth({ roster: twoOuter, events: coupled }).groupthinkRisk, false);
const quiet = health([direct]);
assert.deepEqual([quiet.phase, quiet.couplingRatio, quiet.groupthinkRisk, quiet.topology], ['explore', 0, false, 'decoupled']);
const broadcast = message(24, 'owner', '[phase: build]', [], { scope: 'broadcast' });
const building = health([direct, broadcast]);
assert.deepEqual([building.phase, building.couplingRatio, building.groupthinkRisk, building.topology], ['prove', 0.5, false, 'coupled']);
const basin = summarizeAmsHealth({ roster, events: [direct], board: [challenged] });
assert.equal(basin.phase, 'backtrack', 'Open idea-basin risk overrides explicit phase');
assert.deepEqual(basin.ideaBasinCards, [challenged.id]);
assert.equal(basin.topology, 'phased');
assert.equal(summarizeAmsHealth({ roster, events: [direct], board: [retired] }).phase, 'explore');
const judged = summarizeAmsHealth({ roster, events: archive, board: finalBoard });
assert.deepEqual([judged.candidateCount, judged.objectionCount, judged.counterfactualCount, judged.independentJudges], [2, 2, 1, 1]);
assert.equal(summarizeAmsHealth({ board: [pending] }).phase, 'judge');

// A shared discussion can establish that a check occurred without establishing
// which of two deliverables it concerned.
const twoCards = [...work, { ...work[0], task: 'Compare serializers' }];
const ambiguousCheck = message(30, 'judge', 'COUNTERFACTUAL: Remove the synthetic data', 'owner');
const ambiguousBoard = project([ambiguousCheck], twoCards);
assert.equal(ambiguousBoard.length, 2);
assert.deepEqual(ambiguousBoard.map(card => card.counterfactuals), [0, 0]);
assert.equal(summarizeAmsHealth({ events: [ambiguousCheck], board: ambiguousBoard }).counterfactualCount, 1);

// 2-strike single-executor loop detection & cross-harness re-delegation (even when each attempt posts a fresh CANDIDATE so ideaBasinRisk resets)
{
  const multiToolRoster = [
    { name: 'orion', base_name: 'orion', tool: 'antigravity', status: 'active' },
    { name: 'mufa', base_name: 'mufa', tool: 'codex', status: 'listening' },
    { name: 'sora', base_name: 'sora', tool: 'codex', status: 'listening' },
    { name: 'zeno', base_name: 'zeno', tool: 'claude', status: 'listening' },
    { name: 'ghost', base_name: 'ghost', tool: 'claude', status: 'disconnected' },
  ];
  const loopEvents = [
    message(40, 'mufa', 'CANDIDATE: Attempt 1 via Codex', 'orion', { thread: 'exec-loop' }),
    message(41, 'orion', 'VERDICT: REJECT — Fails on empty cursor', 'mufa', { thread: 'exec-loop' }),
    message(42, 'mufa', 'CANDIDATE: Attempt 2 via Codex', 'orion', { thread: 'exec-loop' }),
    message(43, 'orion', 'VERDICT: REJECT — Still races on concurrent POST', 'mufa', { thread: 'exec-loop' }),
  ];
  const loops = detectExecutorLoops({ events: loopEvents, roster: multiToolRoster, board: [] });
  assert.equal(loops.length, 1);
  assert.equal(loops[0].thread, 'exec-loop');
  assert.equal(loops[0].stalledExecutor, 'mufa');
  assert.equal(loops[0].stalledTool, 'codex');
  assert.equal(loops[0].rejectStreak, 2);
  // Must prefer cross-harness Claude (`zeno`) over same-harness Codex (`sora`), disconnected (`ghost`), or Judge (`orion`)!
  assert.equal(loops[0].suggestedAssignee, 'zeno');
  assert.equal(loops[0].suggestedTool, 'claude');
  assert.deepEqual(loops[0].activeJudges, ['orion']);

  const loopHealth = summarizeAmsHealth({ events: loopEvents, roster: multiToolRoster, board: [] });
  assert.equal(loopHealth.phase, 'backtrack', 'Active executor loop flips AMS phase to backtrack');
  assert.equal(loopHealth.redelegations.length, 1);

  // Counterfactual: self-redelegation (`REDELEGATE: @mufa -> @mufa`) cannot clear the loop!
  const selfRedelegated = [
    ...loopEvents,
    message(44, 'orion', '[phase: backtrack] REDELEGATE: @mufa -> @mufa', 'mufa', { thread: 'exec-loop' }),
  ];
  assert.equal(detectExecutorLoops({ events: selfRedelegated, roster: multiToolRoster }).length, 1);

  // Genuine cross-harness re-delegation (`REDELEGATE: @mufa -> @zeno`) clears the active loop immediately, even if it quotes the archived objection!
  const redelegated = [
    ...loopEvents,
    message(
      45,
      'orion',
      '[phase: backtrack] REDELEGATE: @mufa -> @zeno\nLatest Judge Objection (#43): Still races on concurrent POST',
      'zeno',
      { thread: 'exec-loop' },
    ),
  ];
  assert.deepEqual(detectExecutorLoops({ events: redelegated, roster: multiToolRoster }), []);

  // Outside ACCEPT or completed board card also clears the loop
  const acceptedAfterLoop = [
    ...loopEvents,
    message(46, 'mufa', 'CANDIDATE: Attempt 3', 'orion', { thread: 'exec-loop' }),
    message(47, 'orion', 'VERDICT: ACCEPT — Concurrent receipt verified', 'mufa', { thread: 'exec-loop' }),
  ];
  assert.deepEqual(detectExecutorLoops({ events: acceptedAfterLoop, roster: multiToolRoster }), []);
  assert.deepEqual(
    detectExecutorLoops({ events: loopEvents, roster: multiToolRoster, board: [{ id: 'c1', thread: 'exec-loop', lane: 'done' }] }),
    [],
  );
  // Counterfactuals: ack + duplicate reply_to on v1 stays 1 strike; coauthor ACCEPT cannot self-certify; designated board reviewer is excluded; undelivered REDELEGATE is ignored
  const ackPlusDupReject = [
    loopEvents[0],
    { ...loopEvents[1], data: { ...loopEvents[1].data, reply_to: 40 } },
    message(42, 'mufa', 'Understood, investigating.', 'orion', { thread: 'exec-loop', reply_to: 41 }),
    message(43, 'sora', 'VERDICT: REJECT — Same v1 failure', 'mufa', { thread: 'exec-loop', reply_to: 40 }),
  ];
  assert.deepEqual(detectExecutorLoops({ events: ackPlusDupReject, roster: multiToolRoster }), [], 'Plain ack + second reply_to on v1 is still 1 failed round');

  const coauthorAccept = [
    message(39, 'sora', 'CANDIDATE: Earlier draft', 'orion', { thread: 'exec-loop' }),
    ...loopEvents,
    message(44, 'sora', 'VERDICT: ACCEPT — Looks fine to me', 'mufa', { thread: 'exec-loop', reply_to: 42 }),
  ];
  assert.equal(detectExecutorLoops({ events: coauthorAccept, roster: multiToolRoster }).length, 1, 'Prior thread contributor cannot clear loop via ACCEPT');

  const designatedReviewerBoard = [{ id: 'c-rev', thread: 'exec-loop', lane: 'review', ownerId: 'room/mufa', reviewerId: 'room/zeno' }];
  const withDesignated = detectExecutorLoops({ events: loopEvents, roster: multiToolRoster, board: designatedReviewerBoard });
  assert.equal(withDesignated[0].suggestedAssignee, 'sora', 'Designated open-card reviewer @zeno must stay excluded');

  const offRecipientTransfer = [
    ...loopEvents,
    message(45, 'orion', '[phase: backtrack] REDELEGATE: @mufa -> @zeno', 'sora', { thread: 'exec-loop' }),
  ];
  assert.equal(detectExecutorLoops({ events: offRecipientTransfer, roster: multiToolRoster }).length, 1, 'Undelivered REDELEGATE cannot clear loop');
}

// A delivery can reply to a housekeeping ping while reporting a different, named artifact.
{
  const filmRoster = new Map(['hone', 'riko', 'claudelead'].map(handle => [handle, `film/${handle}`]));
  const film = (id, from, body, to, fields) => message(id, from, body, to, { thread: 'film-cut', ...fields });
  const filmWork = [{ task: 'Roughcut Hone', owner: 'hone', state: 'In review #7987', artifact: 'review/roughcut-hone.md' },
    { task: 'Other Review', owner: 'riko', state: 'In review #7988', artifact: 'review/other.md' }];
  const history = [
    film(7987, 'hone', 'Rough-cut review done: review/roughcut-hone.md.\nPASS: audio levels.', 'riko'),
    film(8008, 'claudelead', '[task: info only] FYI only, no action.', 'hone', { intent: 'request' }),
    film(8011, 'hone', 'Rough-cut review done: review/roughcut-hone.md (frames: review/sheet0-3.png).\nPASS: audio levels.',
      'claudelead', { intent: 'ack', reply_to: '8008', reply_to_local: 8008 }),
    film(8017, 'claudelead', '[task: info only] FYI only, sender retest.', 'hone', { intent: 'request' }),
  ];
  const boardForFilm = events => distillBoardCards({ events, idByHandle: filmRoster, room: { work: filmWork } });
  const pending = boardForFilm(history);
  const review = pending.find(card => card.title === 'Roughcut Hone');
  assert.equal(review.replay.reviewSeq, 8011, 'The delivery belongs to the rough-cut review');

  for (const body of ['VERDICT: ACCEPT', 'VERDICT: ACCEPT. Compared against [artifact: review/other.md].']) {
    const verdict = film(8116, 'claudelead', body, 'hone', { reply_to: '8011', reply_to_local: 8011 });
    const events = [...history, verdict];
    const after = boardForFilm(events);
    assert.deepEqual(after.map(card => [card.title, card.lane, card.judgedBy]), [
      ['Roughcut Hone', 'done', 'film/claudelead'], ['Info Only', 'todo', null], ['Other Work', 'review', null],
    ]);
    const fast = distillFastBeat(verdict, { idByHandle: filmRoster, boardCards: boardForFilm(history) });
    const replay = distillVisualBeats(events, { idByHandle: filmRoster, boardCards: JSON.parse(JSON.stringify(after)) });
    const frame = replay.find(beat => beat.seq === verdict.id);
    for (const beat of [fast, frame]) assert.deepEqual([beat.cardId, beat.targetLane], [review.id, 'done']);
    const state = cards => cards.map(card => [card.id, card.lane, card.judgedBy]).sort();
    assert.deepEqual(state(frame.boardAt), state(after), 'The replay and current board agree at the verdict');
  }
  console.log('VERDICT_REPLY_CARD_OK');
}

// --- Fix Engineer 3 regressions: visual-beats integrity & code-runs blinding ---
{
  // 1. settleAnsweredRequests() enforces contributor-disjoint separation and seated judgeIds.
  const r6Events = [
    message(9101, 'owner', '[task: Edge case fix] [artifact: src/edge.mjs]', 'alpha', { thread: 'edge', intent: 'request' }),
    message(9102, 'alpha', 'HANDOFF: Ready for review [artifact: src/edge.mjs]', 'beta', { thread: 'edge', reply_to: 9101 }),
    message(9103, 'beta', 'Fixed the empty input edge case.', 'alpha', { thread: 'edge', reply_to: 9102 }),
    message(9104, 'alpha', 'HANDOFF: Retest edge case [artifact: src/edge.mjs]', 'beta', { thread: 'edge', reply_to: 9103 }),
    message(9105, 'beta', 'VERDICT: ACCEPT — LGTM', 'alpha', { thread: 'edge', reply_to: 9104 }),
  ];
  const [r6Card] = project(r6Events, []);
  assert.ok(r6Card.contributors.includes('room/beta'));
  assert.deepEqual([r6Card.lane, r6Card.judgedBy], ['review', null], 'R6: co-author cannot self-accept via settleAnsweredRequests');

  const r14Events = [
    message(9111, 'owner', '[task: Parser check] [artifact: src/check.mjs]', 'alpha', { thread: 'chk', intent: 'request' }),
    message(9112, 'alpha', 'CANDIDATE: v1 [artifact: src/check.mjs]', 'owner', { thread: 'chk', reply_to: 9111 }),
    message(9113, 'owner', '[phase: judge] Review v1', 'judge', { thread: 'chk', intent: 'request', reply_to: 9112 }),
    message(9114, 'beta', 'VERDICT: ACCEPT — looks fine', 'alpha', { thread: 'chk', reply_to: 9112 }),
  ];
  const [r14Card] = project(r14Events, []);
  assert.deepEqual([r14Card.lane, r14Card.reviewerId, r14Card.judgedBy], ['review', 'room/judge', null],
    'R14: uninvited judge cannot override human-seated judgeIds via settleAnsweredRequests');
  const [r14Accepted] = project([
    ...r14Events,
    message(9115, 'judge', 'VERDICT: ACCEPT — verified independently', 'alpha', { thread: 'chk', reply_to: 9113 }),
  ], []);
  assert.deepEqual([r14Accepted.lane, r14Accepted.judgedBy], ['done', 'room/judge']);
}

{
  // 2. trackDelegation reviewerRole must not exempt builder clauses mentioning a reviewer.
  const projectWithLead = events => distillBoardCards({ events, agents, idByHandle, room: { work: [] }, leadId: 'room/owner' });
  const intRoot = message(9201, 'owner', '[task: Integrated parser] [artifact: src/int.mjs] Outcome: Deliver combined patch.\nRole: integrator.', 'alpha',
    { thread: 'int', intent: 'request' });
  const groupBrief = message(9202, 'alpha',
    'Outcome: Build src/int.mjs.\nRole: @beta builder, hand off to reviewer when green; @owner not a reviewer; @judge read-only reviewer.\nFirst: update src/int.mjs.',
    ['beta', 'owner', 'judge'], { thread: 'int', intent: 'request' });
  const intCard = projectWithLead([intRoot, groupBrief]).find(c => c.id.startsWith('post-9201'));
  assert.ok(intCard.contributors.includes('room/beta'), 'builder saying "hand off to reviewer" must be a contributor');
  assert.ok(intCard.contributors.includes('room/owner'), '"not a reviewer" must be a contributor');
  assert.ok(!intCard.contributors.includes('room/judge'), 'read-only reviewer must stay exempt');

  // Single-recipient briefs with "send to auditor", "non-reviewer", and true "non-author reviewer".
  for (const [id, to, roleText, expectContrib] of [
    [9203, 'beta', 'Builder; hand off to reviewer when done.', true],
    [9204, 'beta', 'Helper; send to auditor after checks.', true],
    [9205, 'beta', 'Non-reviewer owning docs.', true],
    [9206, 'beta', 'Non-author reviewer. Own acceptance probing only.', false],
    [9207, 'beta', 'Implementer (not a read-only reviewer).', true],
  ]) {
    const brief = message(id, 'alpha', `Outcome: Build src/int.mjs.\nRole: ${roleText}\nFirst: update src/int.mjs.`, to,
      { thread: 'int', intent: 'request' });
    const card = projectWithLead([intRoot, brief]).find(c => c.id.startsWith('post-9201'));
    assert.equal(card.contributors.includes('room/beta'), expectContrib, roleText);
  }
  const intEvents = [
    intRoot,
    message(9210, 'alpha', 'Outcome: Build src/int.mjs.\nRole: Builder; hand off to reviewer.\nFirst: edit src/int.mjs.', 'beta',
      { thread: 'int', intent: 'request' }),
    message(9211, 'alpha', 'HANDOFF: Combined delivery [artifact: src/int.mjs]', 'judge', { thread: 'int' }),
    message(9212, 'beta', 'VERDICT: ACCEPT — LGTM', 'alpha', { thread: 'int', reply_to: 9211 }),
  ];
  const intAfter = projectWithLead(intEvents).find(c => c.id.startsWith('post-9201'));
  assert.deepEqual([intAfter.lane, intAfter.judgedBy], ['review', null], 'builder mentioning reviewer cannot self-accept');
}

{
  // 3. DONE:/HANDOFF: prefixes and fixedSubject must not swallow or poison VERDICT: messages.
  const doneReject = message(9301, 'judge', 'DONE: finished review.\nVERDICT: REJECT — crashes on empty input', 'alpha', { reply_to: 9300 });
  const doneAccept = message(9302, 'judge', 'DONE: reviewed everything.\nVERDICT: ACCEPT — all tests pass', 'alpha', { reply_to: 9300 });
  const doneReading = message(9303, 'alpha', 'DONE reading. Starting now.', 'owner', { reply_to: 9300 });
  const doneQuestion = message(9304, 'alpha', 'DONE?', 'owner');
  assert.equal(classifyMessageBeat(doneReject, { idByHandle }).beatKind, 'finding');
  assert.equal(classifyMessageBeat(doneAccept, { idByHandle }).beatKind, 'verified');
  assert.equal(classifyMessageBeat(doneReading, { idByHandle }).beatKind, 'progress');
  assert.notEqual(classifyMessageBeat(doneQuestion, { idByHandle }).beatKind, 'handoff');

  const workHand = message(9310, 'alpha', 'HANDOFF: Ready for verdict', 'judge');
  for (const [label, text, expectLane, expectJudge] of [
    ['DONE + REJECT', 'DONE: finished review.\nVERDICT: REJECT — crashes on empty input', 'doing', null],
    ['DONE + ACCEPT', 'DONE: finished review.\nVERDICT: ACCEPT — all tests pass', 'done', 'room/judge'],
    ['fixedSubject + ACCEPT', 'The bug was fixed in commit 22f825d.\nVERDICT: ACCEPT — all tests pass', 'done', 'room/judge'],
    ['All resolved + ACCEPT', 'All three issues were resolved.\nVERDICT: ACCEPT — green', 'done', 'room/judge'],
    ['fixedSubject + REJECT', 'The bug is patched poorly.\nVERDICT: REJECT — still fails', 'doing', null],
    ['HANDOFF none + ACCEPT', 'HANDOFF: none needed.\nVERDICT: ACCEPT — verified', 'done', 'room/judge'],
    ['HANDOFF passive + ACCEPT', 'HANDOFF: The bug was fixed in 22f825d.\nVERDICT: ACCEPT — verified', 'done', 'room/judge'],
  ]) {
    const verdict = message(9311, 'judge', text, 'alpha', { reply_to: 9310 });
    const [card] = project([workHand, verdict]);
    assert.deepEqual([card.lane, card.judgedBy], [expectLane, expectJudge], label);
    assert.ok(!card.contributors.includes('room/judge'), `${label} must not poison judge into contributors`);
  }
  const selfFixVerdict = message(9312, 'judge', 'HANDOFF: I fixed the parser in 22f825d.\nVERDICT: ACCEPT — verified', 'alpha', { reply_to: 9310 });
  const [blockedSelfCard] = project([workHand, selfFixVerdict]);
  assert.equal(blockedSelfCard.judgedBy, null, 'explicit authorship inside HANDOFF must block self-acceptance');
  assert.notEqual(blockedSelfCard.lane, 'done', 'card must not close under judge who authored a fix in HANDOFF');
  assert.ok(blockedSelfCard.contributors.includes('room/judge'), 'judge must be marked as contributor when HANDOFF claims fix authorship');
}

{
  // 4. distillFastBeat() must never mutate caller boardCards[i].replay in place.
  const askEvent = message(9401, 'owner', 'Check the empty case in src/edge.mjs', 'alpha', { thread: 'fast-immut', intent: 'request' });
  const beforeBoard = project([askEvent], []);
  const beforeStamp = JSON.stringify(beforeBoard);
  const plainReport = message(9402, 'alpha', 'Checked it; 0 failures.', 'owner', { thread: 'fast-immut', reply_to: 9401 });
  const fast1 = distillFastBeat(plainReport, { idByHandle, boardCards: beforeBoard });
  assert.equal(fast1?.targetLane, 'review');
  assert.equal(JSON.stringify(beforeBoard), beforeStamp, 'distillFastBeat must not set replay.report on caller board');

  const reportedBoard = project([askEvent, plainReport], []);
  assert.equal(reportedBoard[0].replay.report, 9402);
  const reportedStamp = JSON.stringify(reportedBoard);
  const nextHandoff = message(9403, 'alpha', 'HANDOFF: Ready for review', 'judge', { thread: 'fast-immut', reply_to: 9401 });
  const fast2 = distillFastBeat(nextHandoff, { idByHandle, boardCards: reportedBoard });
  assert.equal(fast2?.targetLane, 'review');
  assert.equal(JSON.stringify(reportedBoard), reportedStamp, 'distillFastBeat must not delete replay.report on caller board');

  // A subsequent fast beat on the same board object still sees the uncorrupted cache/board.
  const followUp = message(9404, 'alpha', 'Still waiting on review.', 'owner', { thread: 'fast-immut', reply_to: 9401 });
  assert.doesNotThrow(() => distillFastBeat(followUp, { idByHandle, boardCards: reportedBoard }));
  assert.equal(JSON.stringify(reportedBoard), reportedStamp);
}

{
  // 5. adapter/code-runs.mjs: nested fences, inline triple backticks, 2-space lists, double/mismatched/multiline spans, sentinel, CRLF.
  const redact = s => s.replace(/@alice|@bob/g, 'someone');

  // R9a: nested fence info line cannot close outer fence early.
  const nestedFence = '```md\n```js\n@alice wrote this\n```\n```';
  assert.equal(mapProse(nestedFence, redact), nestedFence, 'R9a: nested fence stays code');

  // R9b: inline triple backtick does not open a runaway fence.
  const inlineTriple = '```foo``` and @alice did X';
  assert.equal(mapProse(inlineTriple, redact), '```foo``` and someone did X', 'R9b: inline triple backtick is not a fence');

  // R9c: 2-space markdown lists, -@handle, --flag, and -> arrow are prose.
  const listAndTokens = '-  @alice fixed parser\n  and @bob helped\n+  @alice added test\n-@alice\n--flag\n-> note';
  assert.equal(mapProse(listAndTokens, redact), '-  someone fixed parser\n  and someone helped\n+  someone added test\n-someone\n--flag\n-> note',
    'R9c: markdown lists and prose dashes must not disable blinding');
  const realBareDiff = '-const a = pick(alice);\n+const a = pick(bob);\n  return a;';
  assert.equal(mapProse(realBareDiff, s => s.replace(/alice|bob/g, 'someone')), realBareDiff, 'bare diff stays byte-exact');

  // R9d: raw sentinel bytes in input never collide with placeholder replacement.
  const withSentinel = 'hello \u00000\u0000 `code` and \u00009\u0000 and \u0000S0\u0000';
  assert.equal(mapProse(withSentinel, s => s), withSentinel, 'R9d: sentinel bytes round-trip untouched');

  // R9e: double-backtick spans preserve inner single backticks; stray double backticks stay prose.
  const doubleSpan = 'use ``a `b` c`` by @alice';
  assert.equal(mapProse(doubleSpan, redact), 'use ``a `b` c`` by someone', 'R9e: double-backtick span preserved');
  const strayDouble = 'stray `` and @alice then `code`';
  assert.equal(mapProse(strayDouble, redact), 'stray `` and someone then `code`', 'R9e: mismatched backticks cannot hide handles');

  // R9f: multiline inline span stays byte-exact while prose after it is redacted.
  const multiSpan = 'see `foo\nbar @alice` by @bob';
  assert.equal(mapProse(multiSpan, redact), 'see `foo\nbar @alice` by someone', 'R9f: multiline inline span preserved');

  // R9g: CRLF blank line inside hunk decrements counts properly so trailing prose is redacted.
  const crlfHunk = '@@ -1,2 +1,2 @@\r\n-old\r\n\r\n+new\r\n @alice after hunk';
  assert.equal(mapProse(crlfHunk, redact), '@@ -1,2 +1,2 @@\r\n-old\r\n\r\n+new\r\n someone after hunk', 'R9g: CRLF hunk ends on schedule');
  assert.equal(mapProse(crlfHunk, s => s), crlfHunk);
  assert.equal([...codeRuns(crlfHunk)].map(r => r.text).join('\n'), crlfHunk);
}

console.log('AMS_KERNEL_OK');
