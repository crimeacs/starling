import { buildMessageThreads, optionOnlyHelp } from './project-hcom.mjs';
import { declinesReview } from './room-brief.mjs';
import { authoredLines, dispatchText, parseAmsSignal, verdictLine } from './ams.mjs';
import { findingsForThread, findingsIn, parseFinding } from './findings.mjs';

// Replay labels come exclusively from this vocabulary. Message prose never goes on screen.
const labels = {
  help: 'Need help?',
  claim: 'Task claimed',
  handoff: 'Handoff',
  finding: 'Issue found',
  fix: 'Fix applied',
  verified: 'Verified ✓',
  dispatch: 'Task dispatched',
  sync: 'Notes synced',
  cancelled: 'Task retired',
  candidate: 'Candidate proposed',
  counterfactual: 'Counterfactual checked',
  shared: 'Finding shared',
  progress: 'Progress posted',
  guessed: 'Guess shared',
};

function authoredProse(text) {
  if (!/[\r\n`~>"'“‘*]/.test(text) && !/^(?: {4}| {0,3}\t)/.test(text)) return text.trim();
  const lines = [];
  for (const line of authoredLines(text)) {
    // A standalone formatted test marker is a report. Inline code inside prose is often an example.
    const markerOnly = /^\s*`(PASS|[A-Z][A-Z0-9_]*_OK)`[.!]?\s*$/.exec(line);
    lines.push(markerOnly ? markerOnly[1] : line.replace(/(`+).*?\1/g, ' ')
      .replace(/"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’|(?<!\w)'[^'\n]*'(?!\w)/g, ' ')
      .replace(/\*\*/g, ''));
  }
  return lines.join('\n').trim();
}

const claimLead = /^(?:claim(?:\s*:|[.!]?$)|(?:claiming|i claim(?:ed)?|i(?: am|['’]m) claiming)\b(?!\s+(?:no|none|nothing)\b)|i(?: will|['’]ll) take (?:this|the task|the review)\b)/i;
const assignment = /^(?:\[task\s*:|(?:task assigned|assignment|dispatch)\s*:)/i;
const directive = /^(?:please\s+|(?:can|could|would) you\s+)?(?:implement|build|review|verify|inspect|test|check|create|run|investigate|audit|take|read|fix|add|update|perform)\b/i;
const outstanding = /\b(?:still (?:fails?|failing|broken|reproduc\w*|open)|(?:bugs?|issues?|findings?|regressions?|blockers?) (?:still )?(?:remain(?:s)?|persist(?:s)?|reproduce(?:s)?)\b|(?:remaining|unresolved|outstanding) (?:bugs?|issues?|findings?|blockers?)|release blockers?)\b/i;
const countedFindings = /\b(?:[1-9]\d*|one|two|three|four|five|six|seven|eight|nine|ten) (?:new |remaining |reproducible )?(?:bugs?|issues?|findings?|regressions?|blockers?)\b/i;
const fixReport = /^(?:(?:i|we)(?:[’']ve| have)?\s+)?(?:fixed|resolved|patched|applied\s+(?:a|the|both|all|these|those|patch|fix)\b|implemented\s+(?:#\d+|(?:the |a )?(?:fix|patch)))\b/i;
const fixedSubject = /^(?:all\b|both\b|(?:the )?(?:bug|issue|regression|fix|patch)\b).{0,100}\b(?:fixed|resolved|patched|applied)\b/i;
const fixedReference = /^#\d+\s+(?:is|was|has been)\s+(?:confirmed and )?(?:fixed|resolved|patched)\b/i;
const requestsRecheck = /(?:^|[.!?]\s+)\s*(?:@[\w-]+[,:]?\s+)?(?:please\s+)?re-?(?:judge|review|test|check)\b/im;
const issueReport = /\b(?:reproduced|found|identified|confirmed|discovered)\b.{0,64}\b(?:bug|issue|regression|failure|defect|collision|blocker)s?\b|\b(?:reproducible .{0,24}findings?|verified .{0,24}collision|probes? found the following)\b|^(?:findings?|bugs?|regressions?|reproducible issue|fail(?:ed|ure)?)\b|\b(?:failed|fails|failing|broken)\b|\bactual\s*:\s*fail\b/im;
const partialFailure = /\b(?:not (?:all|every) (?:\w+ ){0,3}(?:pass(?:ed)?|green)|(?:did not|didn['’]t) pass)\b/i;
const cleared = /\b(?:no (?:remaining |further |open |new )?(?:bugs?|issues?|findings?|failures?|regressions?)|(?:all|both) (?:\w+ )?(?:checks|tests|suites) pass(?:ed)?)\b/gi;
// A zero count ("18 active / 0 failed", "0 losses, 0 HALTs") or a fail-closed safety stop
// in a status report is not a failure. It is not verification of anyone's card either.
const benign = /\b(?:(?:0|zero) (?:failed|failures?|fails|errors?|losses|halts?)|fail(?:s|ed|ing)?[- ]closed)\b/gi;
const positive = /\b(?:verified|confirmed(?!\s+(?:receipt|receiv\w*|delivery|i (?:got|saw|received))\b)|passed|[A-Z0-9_]+_OK)\b|\b(?:checks|suites|tests|probes|gates|fixtures) (?:all )?pass\b/i;

// Take the role from the original request. Claiming a review can be independent
// of implementation; claiming input, a fix, or a mixed assignment cannot.
function reviewOnlyRequest(body) {
  const request = authoredProse(plain(body)).replace(/^open help request(?:\s*\[thread:[^\]]+\])?\s*:\s*/i, '');
  const review = /^(?:please\s+)?(?:independently\s+)?(?:review|verify|audit|retest|(?:provide|perform|do) (?:an? )?(?:independent |code )?review)\b/i;
  const implementation = /(?:\b(?:and|then|also)\s+|[.;!\n]\s*)(?:please\s+)?(?:fix|patch|implement|write|edit|change|supply|provide (?:input|data)|update|build|add)\b/i;
  return review.test(request) && !implementation.test(request);
}

// These are reports made by speakers. A request to verify, or a description of a test
// case in a task assignment, does not itself establish an outcome.
const deliveryReport = { test: prose => /^(?:item\s+\d+[a-z]?\s+done\b|done\s*:)/i.test(prose)
  || (/^DONE\b/.test(prose) && !/^DONE\s+(?:reading|reviewing|checking|inspecting)\b/i.test(prose)) };

// R4 (founder, 2026-12-06: reviews are the swarm's job). A commit a bird names on its own branch
// ("22f825d on bird/wick", "Commit 99d7ec4 on bird/sable") is the head it hands back for a verdict.
// Such a reply is a delivery whatever else it says ("Two issues remain" lists the issues left in a
// file, it is nobody's objection), and a verdict that names the head judges that card on any thread.
const SHA = '[0-9a-f]{7,40}';
const shaTokens = text => String(text || '').toLowerCase().match(/\b[0-9a-f]{7,40}\b/g) ?? [];
const sameHead = (a, b) => Boolean(a && b) && (a.startsWith(b) || b.startsWith(a));
const deliveryLead = /\b(?:done|delivered|ready|landed|pushed|shipped|committed)\b/i;
function deliveredHead(message) {
  if (message.head !== undefined) return message.head;
  const text = String(message.text || '').replace(/[`*]/g, '');
  const self = String(message.from || '').toLowerCase();
  const mine = handle => Boolean(self) && (self === handle || self.endsWith('-' + handle));
  // The author's own branch, or a second branch of its own: "bird/dipper-r8" is dipper's.
  const own = branch => { const b = branch.toLowerCase(); return mine(b) || [...b.matchAll(/-/g)].some(dash => mine(b.slice(0, dash.index))); };
  let head = null;
  message.headBranch = null;
  // The first head a hand-in names, in its first line, on a branch that is no bird's ("RESUBMIT 3:
  // bird/shadow-scorer @ a6ee3f1 …"; "… both items are closed on bird/shadow-scorer @ a6ee3f1 and
  // resubmitted to the judge"): that is what is handed in, and a later mention of the author's own
  // bird branch says where something else lives (a live swarm, #38153 and #38154; lead #39441).
  // Only when the first line hands in, and not when its opening sentence names the author's own branch
  // ("Done: merged bird/fixes 1234567 into bird/wick 7654321"). A branch of one word is a bird's own
  // branch, whoever that bird is or was; a longer name is a bird's second branch when it starts with
  // the name of a bird the journal knows (replayJournal gives the names).
  const from = text.length - text.trimStart().length;
  const first = text.slice(from).split('\n', 1)[0];
  const opening = from + first.split(/(?<=[.!?])\s/, 1)[0].length;
  const birds = message.birds || new Set();
  const bird = branch => { const b = branch.toLowerCase(); return !b.includes('-') || [...b.matchAll(/-/g)].some(dash => birds.has(b.slice(0, dash.index))); };
  // "216edd9 on bird/wick", "bird/wick 216edd9", "bird/wick at 216edd9", "bird/wick is 216edd9".
  const named = [...text.matchAll(new RegExp(`\\b(${SHA})\\s+on\\s+(?:branch\\s+)?bird/([\\w-]+)|\\bbird/([\\w-]+)\\s*(?:@|at\\b|is\\b|:)?\\s*(${SHA})\\b`, 'gi'))];
  const topic = named[0] && named[0].index < from + first.length && !bird(named[0][2] || named[0][3]) && HANDS_IN.test(first) ? named[0] : null;
  const m = named.find(m => m.index < opening && own(m[2] || m[3])) || topic || named.find(m => own(m[2] || m[3]));
  if (m) { head = (m[1] || m[4]).toLowerCase(); message.headBranch = (m[2] || m[3]).toLowerCase(); message.headAt = m.index; }
  if (!head && message.intent !== 'request') {
    const opening = text.slice(0, 400);
    const commit = new RegExp(`\\bcommit(?:ted)?(?:\\s+(?:is|as|at))?\\s*:?\\s*(${SHA})\\b`, 'i').exec(opening);
    if (commit && deliveryLead.test(opening.split(/(?<=[.!?:])\s/, 1)[0])) head = commit[1].toLowerCase();
  }
  return (message.head = head);
}
// R4 (judge ibis #35614, lead #35652): naming a commit is not handing it in. A message that names a
// commit on its author's own branch hands it in for a verdict when it says so, in its first line or
// in the sentence that names the commit; when it is a reply (the answer to "reply with the sha",
// rework handed back to a judge); or when it goes to two birds or more (its judge together with
// whoever asked). It never does when its first line is headed as a status, progress or interim
// report or a question, when its opening or the commit's sentence says the work is held back, or
// when the commit's sentence is itself a question. A commit named to one bird outside a reply,
// with none of those words, is information. Measured on the 209 such messages in the journal of
// 2026-12-06: work/release/evidence/R4/round8-handin-fit.txt.
const HANDS_IN = /\b(?:ready|candidate|verified|(?:re)?submit(?:ted|s|ting)?|(?:re)?submission|delta|addendum|correction|for (?:judging|review|a verdict|merge)|to (?:judge|merge)|hand(?:ed|ing|s)?[- ]?(?:it |this )?in|done|delivered|landed|shipped|finished|built|final|committed|applied|updated|fixed)\b/i;
const HELD_BACK = /\b(?:wip|work in progress|in progress|not (?:yet )?(?:ready|done|finished|final|complete)|(?:do not|don't|dont|not to|no need to) (?:judge|review|merge)|not for (?:judging|review|merge)|not (?:yet )?hand(?:ing|ed)?(?:\s+\w+){0,2}[- ]in|before (?:any|a|the|my|i) [^.\n]{0,40}hand(?:ed|ing|s)?[- ]?(?:it |this )?in|still (?:failing|fails?|to do|to go|open|missing|working)|more to come|to follow|so far)\b/i;
const STATUS_HEADING = /^(?:\[[^\]]*\]\s*)?(?:[#@\w-]+:?\s+){0,2}(?:status|progress|interim|question|heads[- ]up|fyi)\b/i;
function handsIn(message) {
  if (message.handsIn !== undefined) return message.handsIn;
  if (!deliveredHead(message)) return (message.handsIn = false);
  const text = String(message.text || '').replace(/[`*]/g, '');
  const first = text.trimStart().split('\n', 1)[0].slice(0, 300);
  const opening = first.split(/(?<=[.!?])\s/, 1)[0];
  // The sentence that names the commit (the first line when the head was read from "commit <sha>").
  const at = message.headAt ?? 0;
  const from = text.lastIndexOf('\n', at) + 1;
  const to = text.indexOf('\n', at);
  let offset = from;
  const sentence = text.slice(from, to < 0 ? text.length : to).split(/(?<=[.!?])\s/)
    .find(part => { const hit = at < offset + part.length + 1; offset += part.length + 1; return hit; }) || first;
  if (STATUS_HEADING.test(first) || HELD_BACK.test(opening) || HELD_BACK.test(sentence) || /\?\s*$/.test(sentence)) return (message.handsIn = false);
  return (message.handsIn = HANDS_IN.test(first) || HANDS_IN.test(sentence) || Boolean(message.hasReplyTo || message.hasReplyToLocal)
    || (message.deliveredTo?.length ?? 0) >= 2);
}
// The heads a verdict names on its own line: "VERDICT: REJECT — bird/wick 216edd9 (follow-up on b7b4694)".
// Only the authored line the verdict itself was read from counts: a quoted "> VERDICT: … <sha>" above
// it, or a sha elsewhere in the message, names nothing.
function verdictHeads(message) {
  return message.verdictHeads ??= shaTokens(verdictLine(String(message.text || '')));
}
// The heads a judge dispatch names in its own words ("[phase: judge] Judge bird/wick 4a65840 against main 5257b35").
function judgedHeads(message) {
  return message.judgedHeads ??= shaTokens([...authoredLines(String(message.text || ''))].join('\n'));
}
// A person's judge dispatch that names a card's submitted head seats its recipients on that card:
// the delivery waits for their verdict, and the dispatch is not a card of its own. Never a bird
// that worked on the card, and never Starling's own invitation (that one names its card).
const seatsJudge = (slot, message, beat) => Boolean(message.judgeRequest && !message.reviewRequest && beat.toIds.length
  && slot.card.head && slot.card.ownerId && (slot.card.lane === 'review' || slot.card.lane === 'doing')
  && (!slot.origin || slot.origin < beat.seq) && !beat.toIds.some(id => slot.contributors.has(id))
  && judgedHeads(message).some(token => sameHead(token, slot.card.head)));
// A verdict line can also name its card outright ("VERDICT: ACCEPT — post-27593"): the way to judge
// a delivery that has no head, and the answer to Starling's "which card did you mean?".
function verdictCards(message) {
  return message.verdictCards ??= verdictLine(String(message.text || '')).toLowerCase().match(/\b[a-z]+-[a-z0-9]+\b/g) ?? [];
}
const namesHead = (slot, message) => Boolean(message.ams?.verdict) && (
  Boolean(slot.card.head) && verdictHeads(message).some(token => sameHead(token, slot.card.head))
  || verdictCards(message).includes(slot.card.id.split('.')[0].toLowerCase()));
// Starling's own review request (bridge/swarm-review.mjs): it names the card and the head it invites a judge for.
const starlingReview = /^\[starling-work:[0-9a-f-]+\]\s+Review request\b[^\n]*?\[card:\s*([\w-]+)\](?:[^\n]*?\[head:\s*([0-9a-f]{7,40})\])?/i;
function classify(message, idByHandle) {
  if (message.intent === 'request') message.text = dispatchText(message.text);
  const prose = (message.prose ??= authoredProse(message.text)).replace(/^(?:\[phase:\s*(?:explore|prove|build|judge|backtrack)\]\s*)+/i, '');
  // A swarm lifecycle marker (`./starling end`) is bookkeeping: it never moves or creates a card.
  if (SWARM_LIFECYCLE_MARKER.test(prose)) return 'sync';
  // R4: Starling invites this message's recipient to judge one card at one head.
  const invitation = message.from === 'starling-work' && message.senderKind !== 'instance' ? starlingReview.exec(message.text) : null;
  if (invitation) {
    message.judgeRequest = true;
    message.reviewRequest = { card: invitation[1], head: invitation[2]?.toLowerCase() || null };
    return 'handoff';
  }
  // Starling passing a verdict on, or asking for a merge, reports nothing of its own: it moves no card.
  if (message.from === 'starling-work' && message.senderKind !== 'instance' && /^\[starling-work:[0-9a-f-]+\]\s+Review notice\b/i.test(message.text)) return 'sync';
  // A FINDING or GUESS (`./starling finding`) is shared evidence for whoever reads it. Its words
  // ("fails", "bug") are not an objection to anyone's card, so it never moves or creates one.
  const shared = parseFinding(message.text);
  if (shared) {
    message.shared = shared.kind;
    return 'sync';
  }
  if (/\[phase\s*:|\b(?:candidate|counterfactual|verdict|objection)\s*:/i.test(message.text)) message.ams ??= parseAmsSignal(message.text);
  const signal = message.ams;
  if (message.intent === 'request') {
    // Phase prompts can quote a candidate or describe defects in the assignment.
    if (signal?.phase === 'prove' || signal?.phase === 'explore') return 'dispatch';
    if (signal?.phase === 'judge') {
      message.judgeRequest = true;
      return 'handoff';
    }
  }
  if (signal && (signal.phase || signal.verdict || signal.candidate || signal.counterfactual || signal.objection)) {
    // A verdict or counterfactual on another line cannot erase an authored fix.
    // A message carrying VERDICT: without CANDIDATE: is a judgement: passive statements about
    // someone else's fix ("The bug was fixed in 22f825d.") or "HANDOFF: none needed." must not
    // turn an independent judge into a contributor. Explicit fix reports ("Fixed the parser.")
    // still mark authorship so a fixer cannot self-accept.
    const pureVerdict = Boolean(signal.verdict && !signal.candidate);
    for (const line of prose.split('\n')) {
      const assertion = line.trim();
      const handoff = /^handoff\s*:\s*/i.test(assertion);
      const content = handoff ? assertion.replace(/^handoff\s*:\s*/i, '') : assertion;
      if (!pureVerdict && handoff) message.authoredWork = 'handoff';
      else if (!message.authoredWork && (fixReport.test(content) || (!pureVerdict && fixedSubject.test(content)))) message.authoredWork = 'fix';
    }
  }
  const first = prose.split(/(?<=[.!?])(?:\s+|$)|\n/, 1)[0].trim();
  if (/^(?:(?:cancelled|canceled|superseded)\s*:|\[(?:cancelled|canceled|superseded)\])/i.test(prose)) return 'cancelled';
  if (optionOnlyHelp(message.text)) return 'sync';
  if (message.isHelpRequest || /^open help request\b/i.test(prose)) return 'help';
  const notVerdict = !signal?.verdict && !signal?.objection && !signal?.candidate;
  if (notVerdict && /^handoff\s*:/i.test(prose)) return 'handoff';
  // "ITEM 23 DONE: …", "done: …" or "DONE …" opens a delivery report: the work is handed back
  // for its requester's verdict. Words inside it ("grounds the failed session", "remain unknown")
  // describe the delivery and are never an objection (lead #10308).
  if (notVerdict && deliveryReport.test(prose) && !first.endsWith('?') && !declinesWork.test(prose)) return 'handoff';
  // R12: "Progress: …" opens a bird's own status report: what it did and what it is on now. Its words
  // ("confirmed", "fails") are neither a verdict nor an objection on anyone's card.
  if (/^progress\s*:/i.test(prose) && !signal?.verdict && !signal?.candidate && !signal?.objection) return 'progress';
  // R12 (cases a, b): the same report under a heading of the bird's own ("#34563 progress: …"). It moves the
  // card its bird holds and opens none (movesOnly): a judge's "progress on wren's review" is no new work.
  const birdNote = message.senderKind === 'instance' && message.intent !== 'request' && !signal?.verdict && !signal?.candidate && !signal?.objection;
  if (birdNote && PROGRESS_HEADING.test(first)) {
    message.movesOnly = true;
    return 'progress';
  }
  // R12 (lead #35757, from ibis #35752; cases e, f). A task title that states a finished fact ("dipper-r8
  // merged", "R4 is on main", "stand by") is an announcement; a standing instruction ("standing instruction",
  // "from now on") or a notice that says it is not a task / no reply needed opens no card either.
  // A decline ("Nothing to take here (…)", "No verdict: there is nothing to judge") hands nothing in, so
  // it moves no card to Review, whatever it says it checked along the way.
  const instructionLike = message.intent === 'request' || assignment.test(prose);
  if (!signal?.verdict && !signal?.candidate && !signal?.objection && !message.judgeRequest
    && (announces(message.text) || declinesWork.test(prose)
      || (instructionLike && (standingInstruction.test(String(message.text || '').slice(0, 300)) || noTaskOrReply.test(prose))))) {
    message.declines = declinesWork.test(prose);
    return 'sync';
  }
  // A new structured assignment can describe existing defects and failing tests in its spec.
  if (message.intent === 'request' && !message.hasReplyTo && !message.hasReplyToLocal
    && !signal?.verdict && !signal?.candidate && !signal?.objection && !signal?.counterfactual
    && /^outcome:[^\n]+\n\s*role:[^\n]+\n\s*first:\s*\S/i.test(stripLeadAddress(prose))) return 'dispatch';
  // R4: a commit on the speaker's own branch is handed back for a verdict; its words object to nothing.
  // (Naming a commit is not handing it in: handsIn.)
  if (!signal?.verdict && !signal?.objection && !signal?.candidate && handsIn(message)) return 'handoff';
  // R12 (cases a, b): the reply that takes a request. The work goes on; nothing is answered yet.
  if (birdNote && (message.hasReplyTo || message.hasReplyToLocal) && takesWork(prose, idByHandle)) {
    message.movesOnly = message.takes = true;
    return 'progress';
  }
  if (claimLead.test(first) && !first.endsWith('?')) return 'claim';
  const request = message.intent === 'request';
  const senderId = idByHandle.get(message.from) || idByHandle.get(message.from.toLowerCase());
  const isLead = message.senderKind === 'external' || /^(?:lead|operator|bigboss)$/i.test(message.from)
    || (senderId && senderId === idByHandle.get('lead'));
  // A non-lead bird replying to an assignment with FINDING / CANDIDATE / NEXT: free is reporting
  // results back (even if it used intent:"request" to ask what to do next), never dispatching a new task.
  const birdReplyReport = !isLead && (message.hasReplyTo || message.hasReplyToLocal)
    && /^\s*(?:FINDING\b|CANDIDATE\s*:|NEXT\s*:\s*free\b)/im.test(prose);
  if (!birdReplyReport && (assignment.test(prose) || (request && (directive.test(prose) || /\bfile ownership\s*:/i.test(first))))) return 'dispatch';
  if (signal?.objection || signal?.verdict === 'REJECT') return 'finding';
  if (signal?.verdict === 'ACCEPT' && !signal.candidate) return 'verified';
  if (signal?.candidate) return 'candidate';
  if (birdReplyReport) return 'finding';
  const reportsFix = fixReport.test(first) || fixedSubject.test(first) || fixedReference.test(first);
  // An author can explicitly return a fix to the judge without using a protocol marker.
  if (reportsFix && requestsRecheck.test(prose)) {
    message.authoredWork = 'fix';
    return 'handoff';
  }
  if (message.authoredWork) return message.authoredWork;
  if (signal?.counterfactual) return 'counterfactual';

  // Scope the negative checks to actual assertions. A historical failure inside a fix
  // announcement is different from a report that something still fails after that fix.
  // A conditional verdict can mention failed or passing tests without reporting either outcome.
  const ordinaryProse = prose.replace(/^\s*(?:(?:[-*+]|\d+[.)])[ \t]+)?VERDICT\s*:[^\n]*/gim, '');
  const assertions = ordinaryProse.split(/(?<=[.!?])\s+|\n+/).filter(sentence => {
    const s = sentence.trim().replace(/^[-*•]\s+/, '');
    return s && !s.endsWith('?') && !/^(?:please|if|when|once|example|usage|expected|do not|don't|(?:i|we)(?: will|['’]ll)|next step|run)\b/i.test(s);
  }).join('\n');
  if (declinesReview(ordinaryProse)) return 'finding';
  let adverse = assertions.replace(cleared, '').replace(benign, '');
  if (/have regression coverage/i.test(adverse)) {
    adverse = adverse.replace(/[^.?!\n]+/g, clause => /\bhave regression coverage\b/i.test(clause) ? '' : clause);
  }
  if (outstanding.test(adverse) || partialFailure.test(assertions)) return 'finding';
  if (reportsFix) return 'fix';
  if (countedFindings.test(adverse) || issueReport.test(adverse)) return 'finding';
  const evidence = assertions.replace(/\b(?:not(?: yet)?|never|unconfirmed|pending)\s+(?:verified|confirmed|pass(?:ed)?)\b/gi, '');
  const tally = /(?:^|\bpassed\s+)([1-9]\d*)\/\1\b|\b([1-9]\d*)\/\2\s+(?:passed|pass|checks|suites|tests)\b/im;
  const unfinished = /\b(?:does not|do not|is not|isn't|not yet)\b[^.!?\n]{0,55}\byet\b/i.test(evidence);
  const accepts = /^(?:(?:i|we)\s+)?(?:accept(?:ed)?|approv(?:e|ed))\b(?!\s+(?:if|when|once|pending|the (?:task|assignment|request)\b))/im;
  if (!unfinished && (positive.test(evidence) || accepts.test(evidence) || /^\s*PASS\s*(?:[:.!]|$)/m.test(evidence)
    || evidence.search(cleared) >= 0 || tally.test(evidence))) return 'verified';
  if (request && !birdReplyReport && (isLead || !prose.endsWith('?'))) return 'dispatch';
  return 'sync';
}

const announcedTitle = /^(?:fyi|announcement|notice|heads[- ]up)\b|\b(?:(?:is|are|now) (?:on|in) main|merged|landed|shipped|released|deployed|stand(?:ing)? by)\s*[.!]?$/i;
const askedTitle = /^(?:get|have|make|keep|see|check|ensure|verify|confirm|wait|find|say|tell|decide)\b/i;
/** The message's [task: …] title announces a finished fact and asks for nothing. */
function announces(text) {
  const title = /\[task:\s*([^\]\n]+)\]/i.exec(String(text || ''))?.[1]?.trim() || '';
  return Boolean(title) && announcedTitle.test(title) && !askedTitle.test(title);
}
const declinesWork = /^(?:nothing (?:to|for me to) (?:take|do|judge|review|fix|add|claim)\b|no verdict\b[^.:\n]{0,60}[:.]\s*(?:there is )?nothing to judge\b|not (?:mine|for me) to take\b|(?:i )?declin(?:e|ed|ing)\b)/i;
const standingInstruction = /\bstanding (?:instruction|order|rule)\b|\bfrom (?:now|here) on\b/i;
const noTaskOrReply = /\bnot a task\b|\bno (?:reply|action|answer) (?:is )?needed\b/i;
// Strip `[...]` prefixes, `@handle[:,]`, and bare `<handle>[:,]` (for known handles or when an ack opening follows;
// never strip speech-act headers like `Progress:`, `Noted:`, `Done:`, `Order:`).
const NOT_HANDLE_PREFIX = /^(?:progress|noted|ack(?:nowledged)?|understood|taken|done|handoff|summary|status|verdict|candidate|blocker|finding|result|issue|repro|reply|answer|question|fixed|built|added|order|update|fyi|note|test)$/i;
function stripLeadAddress(text, idByHandle = null) {
  let s = String(text || '');
  while (true) {
    const bracket = /^\s*\[[^\]]*\]\s*/.exec(s);
    if (bracket) { s = s.slice(bracket[0].length); continue; }
    const at = /^\s*@[\w-]+[,:]?\s+/.exec(s);
    if (at) { s = s.slice(at[0].length); continue; }
    const bare = /^\s*([\w-]+)[,:]\s+/.exec(s);
    if (bare && !NOT_HANDLE_PREFIX.test(bare[1]) && (idByHandle?.has(bare[1]) || idByHandle?.has(bare[1].toLowerCase())
      || /^(?:noted|ack(?:nowledged)?|understood|taken|on it|will do|got it|roger|received)\b/i.test(s.slice(bare[0].length)))) {
      s = s.slice(bare[0].length);
      continue;
    }
    break;
  }
  return s;
}
// R12 (founder, 2026-12-07: "looks done while three birds work"). The bird takes the request: "Started #34563
// (…)", "Understood. … Starting items 1 to 4 now", "Taken. Order: … meanwhile I start …", "cato: noted, …
// Order from here: …". An acknowledgement that says the work starts is not the request's answer.
const TAKES_OPENING = /^(?:understood|on it|will do|got it|acknowledged|taken|taking (?:it|this)|start(?:ed|ing)|done\s+(?:reading|reviewing|checking|inspecting))\b/i;
const TAKES_START = /\b(?:start(?:ed|ing|s)?\s+(?:on\b|now\b|with\b|items?\b)|start(?:ed|ing|s)?|on it|will do|taking (?:it|this)|order\s*(?:of work|from here|:)|working on|i(?:'|’)ll (?:do|build|run|write|fix|take)|first\b[^.\n]{0,120}\b(?:after|then))\b/i;
const TAKES_ORDER_FROM_NOTED = /\b(?:order\s*(?:of work|from here)|meanwhile\s+i\s+start|start(?:ing|ed)?\s+(?:on\b|now\b|with\b|items?\b))\b/i;
function takesWork(prose, idByHandle = null) {
  const lead = stripLeadAddress(prose, idByHandle);
  const head = lead.slice(0, 400);
  // A reply promising implementation is a start, even when it already names the file.
  if (/^(?:i|we)(?: will|['’]ll) (?:implement|build|write|edit|patch|fix|add|update)\b/i.test(lead)) return true;
  if (TAKES_OPENING.test(lead)) return TAKES_START.test(head);
  return /^noted\b/i.test(lead) && TAKES_ORDER_FROM_NOTED.test(head);
}
// A report headed as progress in its own words: "#34563 progress: …", "aldo progress on #37944 (…): …",
// "@claudelead count progress (#37981), nothing to decide yet."
const PROGRESS_HEADING = /^(?:\[[^\]]*\]\s*)?(?:[#@\w-]+[,:]?\s+){0,3}progress\b/i;
// A pure question ("which sha do I judge?") has an answer and no deliverable. A request with a task tag is work.
function pureQuestion(text) {
  const raw = String(text || '');
  if (/\[task\s*:/i.test(raw)) return false;
  const sentences = plain(raw.replace(/\[[^\]]*\]/g, ' ')).replace(/^(?:@[\w-]+[,:]?\s+)+/, '').split(/(?<=[.!?])\s+/).filter(Boolean);
  return /\?$/.test(sentences[0] || '') || (sentences.length <= 3 && /\?$/.test(sentences.at(-1) || ''));
}

function rawBeat(message, idByHandle) {
  const beatKind = classify(message, idByHandle);
  return {
    seq: message.id, beatKind, label: message.shared ? labels[message.shared === 'finding' ? 'shared' : 'guessed'] : labels[beatKind], fromRaw: message.from,
    toRaws: [...new Set(message.deliveredTo)],
  };
}

/** Classify the author's report. The replay separately corroborates claims against the journal. */
export function classifyMessageBeat(ev, { idByHandle = new Map() } = {}) {
  // A single report deliberately retains raw handles, independent of the caller's roster.
  const entry = buildMessageThreads([ev])[0];
  return entry?.message.replyId && entry.message.senderKind !== 'system' ? rawBeat(entry.message, idByHandle) : null;
}

function journalWindow(events) {
  const byId = new Map();
  for (const event of Array.isArray(events) ? events : []) {
    if (event?.db_reset === true) {
      byId.clear();
      continue;
    }
    if (event?.type !== 'message' || !Number.isSafeInteger(event.id) || event.id < 1) continue;
    const previous = byId.get(event.id);
    if (previous === undefined) byId.set(event.id, event);
    // A repeated journal observation is common on reconnect. Contradictory rows cannot
    // establish which author or message a reply belongs to, in either observation order.
    else if (previous && previous !== event && (previous.instance !== event.instance
      || JSON.stringify(previous.data) !== JSON.stringify(event.data))) byId.set(event.id, null);
  }
  return byId;
}

/** Fit the opening assignments and each distinct type of milestone before routine exchanges. */
function selectBeats(beats, limit, parentOfClaim) {
  if (beats.length <= limit) return beats;
  const dispatches = new Map();
  const recentByKind = new Map();
  for (const beat of beats) {
    if (beat.beatKind === 'dispatch') {
      if (!dispatches.has(beat.route)) dispatches.set(beat.route, beat);
    } else if (beat.beatKind !== 'sync') recentByKind.set(beat.beatKind, beat);
  }
  const latest = [...beats].reverse();
  const selected = new Set();
  const firstDispatch = dispatches.values().next().value;
  if (firstDispatch) selected.add(firstDispatch);
  for (const group of [recentByKind.values(), dispatches.values(), latest.filter(b => b.beatKind !== 'sync'), latest]) {
    for (const beat of group) {
      if (selected.size >= limit) break;
      const parent = parentOfClaim.get(beat.seq);
      if (parent && !selected.has(parent) && selected.size + 2 <= limit) selected.add(parent);
      selected.add(beat);
    }
  }
  return beats.filter(b => selected.has(b));
}

const journalCache = new WeakMap();
const boardHistory = new WeakMap();
const liveTails = new WeakMap();

function rosterResolver(idByHandle) {
  const ids = new Map();
  for (const [handle, id] of idByHandle) {
    if (typeof handle === 'string' && typeof id === 'string' && id) ids.set(handle.toLowerCase(), id);
  }
  return idByHandle.size ? handle => ids.get(handle.toLowerCase()) : handle => handle;
}

function resolvedRecord(message, kind, resolve, parentSeq) {
  const actor = message.senderKind === 'external' ? 'ext_' + message.from : message.from;
  const fromId = resolve(actor) || null;
  if (message.deliveredTo.length && message.deliveredTo.every(name =>
    name.toLowerCase() === actor.toLowerCase() || (fromId && resolve(name) === fromId))) return null;
  const toIds = [...new Set(message.deliveredTo.map(resolve).filter(id => id && id !== fromId))];
  if (!fromId && (message.senderKind !== 'external' || !toIds.length)) return null;
  const route = JSON.stringify([message.displayThread, actor, [...toIds].sort()]);
  const beat = { seq: message.id, fromId, toIds, beatKind: kind, label: labels[kind], route };
  // Recipients who are not birds of this swarm (a request to a bird of another swarm). They are
  // kept, so the card names who it really waits on instead of borrowing a local bird.
  const outsideTo = [...new Set(message.deliveredTo.filter(name => name.toLowerCase() !== actor.toLowerCase() && !resolve(name))
    .map(name => name.toLowerCase()))];
  return { message, beat, actor, parentSeq, outsideTo };
}

function replayJournal(events, idByHandle) {
  events = Array.isArray(events) ? events : [];
  // The bridge shares its snapshot array across both calls. Public callers may
  // also edit a row or a handle mapping in place between calls.
  const signature = JSON.stringify([...idByHandle]);
  const relevant = events.filter(ev => ev?.type === 'message' || ev?.db_reset === true);
  const stamp = JSON.stringify(relevant);
  const previous = journalCache.get(events);
  if (previous?.signature === signature && previous.stamp === stamp) return previous;
  const rawById = journalWindow(relevant);
  const window = [...rawById.values()].filter(Boolean);
  const entries = buildMessageThreads(window);
  // Who the birds are, for reading whose branch a message names (deliveredHead): the roster, and whoever
  // wrote or was written to in this journal (a bird that has left still has its branch).
  const last = name => String(name || '').toLowerCase().split('-').pop();
  const birds = new Set([...idByHandle.keys()].map(last));
  for (const { message } of entries) for (const name of [message.from, ...(message.deliveredTo || [])]) birds.add(last(name));
  for (const { message } of entries) Object.defineProperty(message, 'birds', { value: birds, configurable: true });
  const reports = new Map();
  for (const { message } of entries) {
    if (message.replyId && message.senderKind !== 'system') reports.set(message.id, classify(message, idByHandle));
  }
  const helpForClaim = new Map();
  const reviewClaims = new Set();
  const replyParents = new Map();
  for (const { message, responses } of entries) {
    for (const response of responses) replyParents.set(response.id, message.id);
    if (reports.get(message.id) !== 'help') continue;
    const firstClaim = responses.find(r => r.senderKind === 'instance' && r.replyTo && reports.get(r.id) === 'claim');
    if (firstClaim) {
      helpForClaim.set(firstClaim.id, message.id);
      if (reviewOnlyRequest(message.text)) reviewClaims.add(firstClaim.id);
    }
  }
  const resolve = rosterResolver(idByHandle);
  const records = [];
  // Keep canonical parent evidence by both observer ID and relay token. A
  // streamed reply can now check one parent without reopening the journal.
  const evidence = new Map();
  const origin = new Map();
  const claimed = new Set(helpForClaim.values());
  const devices = new Map();
  for (const [id, row] of rawById) if (!row) evidence.set(id, null);
  for (const { message } of entries) {
    if (message.relay?.device) {
      const { short, device } = message.relay;
      devices.set(short, devices.has(short) && devices.get(short) !== device ? null : device);
    }
    const authored = reports.get(message.id);
    const kind = authored === 'claim' && !helpForClaim.has(message.id) ? 'sync' : authored;
    if (kind) {
      const peerParent = replyParents.get(message.id);
      let ownParent;
      if (!peerParent && (message.judgeRequest || message.ams?.verdict)) {
        const ref = boardReplyReference(message);
        const parent = typeof ref === 'number' ? evidence.get(ref) : origin.get(ref);
        if (isOwnReviewReply(message, parent)) ownParent = parent.message.id;
      }
      // The author of a request can retire it: "SUPERSEDED: …" / "CANCELLED: …" as a reply to
      // their own message. hcom does not count a self-reply as a peer response.
      let retiredParent;
      if (!peerParent && kind === 'cancelled') {
        const ref = boardReplyReference(message);
        const parent = typeof ref === 'number' ? evidence.get(ref) : origin.get(ref);
        if (isOwnRetirement(message, parent)) retiredParent = parent.message.id;
      }
      const record = resolvedRecord(message, kind, resolve, peerParent ?? ownParent ?? retiredParent);
      if (record) {
        if (ownParent) record.ownReviewReply = true;
        if (record.parentSeq) {
          const anchor = evidence.get(record.parentSeq);
          record.parentKind = anchor?.message.judgeRequest ? 'judge' : anchor?.kind;
        }
        if (reviewClaims.has(message.id)) record.reviewOnlyClaim = true;
        records.push(record);
      }
    }
    const item = { event: rawById.get(message.id), message, kind };
    evidence.set(message.id, item);
    if (message.relay) origin.set(message.relay.id + ':' + message.relay.short, message.replyId ? item : null);
  }
  const journal = { records, helpForClaim, evidence, origin, devices, claimed, stamp, signature };
  journalCache.set(events, journal);
  return journal;
}

export function distillVisualBeats(events = [], { idByHandle = new Map(), maxBeats = 24, boardCards = [], leadId = null, workItems = null } = {}) {
  const limit = Number.isFinite(maxBeats) ? Math.max(0, Math.floor(maxBeats)) : 24;
  if (!limit) return [];
  const journal = replayJournal(events, idByHandle);
  const { records, helpForClaim } = journal;
  const recentSync = new Map();
  const milestones = [];
  const lastReport = new Map();
  for (const { message, beat, actor } of records) {
    if (beat.beatKind === 'sync') {
      const endpoints = [actor, ...new Set(message.deliveredTo)].map(s => s.toLowerCase()).sort();
      recentSync.set(JSON.stringify([message.displayThread, endpoints]), beat);
    } else {
      const signature = JSON.stringify([beat.route, beat.beatKind, message.replyTo, message.text.trim()]);
      if (lastReport.get(message.displayThread) === signature && !message.ams && beat.beatKind !== 'finding') continue;
      lastReport.set(message.displayThread, signature);
      milestones.push(beat);
    }
  }
  const beats = milestones.concat([...recentSync.values()]).sort((a, b) => a.seq - b.seq);
  const helps = new Map(milestones.filter(b => b.beatKind === 'help').map(b => [b.seq, b]));
  const parentOfClaim = new Map([...helpForClaim].map(([claim, help]) => [claim, helps.get(help)]));
  const selected = selectBeats(beats, limit, parentOfClaim)
    .map(({ route, ...beat }) => ({ ...beat, toIds: [...beat.toIds] }));
  if (rows(boardCards).length && selected.length) {
    const cards = rows(boardCards);
    replayBoard(records, boardCards, { frames: selected,
      ctx: replayContext({ leadId, workItems, cards: [...cards, ...rows(cards[0]?.replay?.retired)] }) });
  }
  return selected;
}

// Incremental observations belong to one board generation. Keep only the recent
// messages needed as reply targets; retain a claim on a snapshot parent until
// the bridge supplies its next board, even if the claim itself ages out.
function streamContext(scope, cards, stamp, history, roster) {
  let stream = liveTails.get(scope);
  if (stream?.stamp === stamp && stream.roster === roster) return stream;
  // Invisible posts still compete for a thread or artifact. Copy the complete
  // routing state and filter to visible IDs only when emitting the beat.
  const cloneCard = card => (card?.replay ? { ...card, replay: structuredClone(card.replay) } : { ...card });
  const slots = history ? history.slots.map(slot => ({
    ...slot,
    card: cloneCard(slot.card),
    contributors: new Set(slot.contributors),
    ...(Array.isArray(slot.reviewClaimants) ? { reviewClaimants: [...slot.reviewClaimants] } : {}),
    ...(Array.isArray(slot.counterfactualSeqs) ? { counterfactualSeqs: [...slot.counterfactualSeqs] } : {}),
    ...(Array.isArray(slot.judgeIds) ? { judgeIds: [...slot.judgeIds] } : {}),
    ...(Array.isArray(slot.handedTo) ? { handedTo: [...slot.handedTo] } : {}),
    ...(Array.isArray(slot.submissionReviewers) ? { submissionReviewers: [...slot.submissionReviewers] } : {}),
    ...(slot.accepts ? { accepts: new Map(slot.accepts) } : {}),
  }))
    : cards.filter(c => typeof c?.id === 'string').map(c => boardSlot(cloneCard(c)));
  stream = { stamp, roster, slots, rows: new Map(), origins: new Map(), devices: new Map(), claimed: new Set() };
  liveTails.set(scope, stream);
  return stream;
}

function evidenceAt(index, base, key) {
  return index.has(key) ? index.get(key) : base?.get(key);
}

function validOrigin(message, stream, journal) {
  if (!message.relay) return true;
  const { short, device } = message.relay;
  const prior = evidenceAt(stream.devices, journal?.devices, short);
  if (prior === null || (device && prior !== undefined && prior !== device)) {
    stream.devices.set(short, null);
    return false;
  }
  if (device) stream.devices.set(short, device);
  const priorRow = evidenceAt(stream.origins, journal?.origin, message.replyId);
  if (priorRow === null || (priorRow && priorRow.message.id !== message.id)) {
    stream.origins.set(message.replyId, null);
    return false;
  }
  return true;
}

function boardReplyReference(message) {
  let ref = message.replyTo || String(message.replyToLocal);
  if (message.foreign && /^\d+$/.test(ref)) ref += ':' + message.relay.short;
  return /^\d+$/.test(ref) ? Number(ref) : ref;
}

function isOwnRetirement(message, prior) {
  const parent = prior?.message;
  return Boolean(parent && message.replyId && parent.replyId && message.senderKind === 'instance' && message.author === parent.author
    && message.foreign === parent.foreign && parent.id < message.id
    && (!message.displayThread || !parent.displayThread || message.displayThread === parent.displayThread));
}

// A judge can withdraw their decision, a coordinator can update their own review assignment, and
// the bird that asked for work can answer its own assignment with its verdict on what came back
// (whether anything did is checked on the card: requesterVerdict).
function isOwnReviewReply(message, prior) {
  const parent = prior?.message;
  const reassigns = message.judgeRequest && (parent?.judgeRequest || prior?.kind === 'dispatch');
  const withdraws = message.ams?.verdict === 'REJECT' && parent?.ams?.verdict === 'ACCEPT';
  const decides = Boolean(message.ams?.verdict) && !message.judgeRequest && prior?.kind === 'dispatch';
  if ((!reassigns && !withdraws && !decides) || !message.replyId || !parent.replyId || message.senderKind !== 'instance' || message.author !== parent.author
    || message.foreign !== parent.foreign || parent.id >= message.id
    || (message.displayThread && parent.displayThread && message.displayThread !== parent.displayThread)) return false;
  const target = parent.relay?.id ?? parent.id;
  if (message.foreign && (message.relay.short !== parent.relay.short || target >= message.relay.id)) return false;
  if (message.hasReplyToLocal && message.replyToLocal !== target) return false;
  if (!message.hasReplyTo) return !message.foreign && message.replyToLocal === target;
  return message.replyTo === String(target) || message.replyTo === parent.replyId;
}

function streamParent(message, event, stream, journal) {
  if (!message.hasReplyTo && !message.hasReplyToLocal) return null;
  const ref = boardReplyReference(message);
  const parent = typeof ref === 'number'
    ? evidenceAt(stream.rows, journal?.evidence, ref)
    : evidenceAt(stream.origins, journal?.origin, ref);
  if (!parent?.message.replyId || stream.rows.get(parent.message.id) === null) return null;
  if (parent.message.relay && !validOrigin(parent.message, stream, journal)) return null;
  if (isOwnReviewReply(message, parent)) return parent;
  // Reuse native checks for peer authorship, ordering, local/foreign namespaces
  // and agreement of the two reply IDs. Only these two rows are examined.
  return buildMessageThreads([parent.event, event]).some(entry =>
    entry.responses.some(response => response.id === event.id)) ? parent : null;
}

function rememberFastRow(item, stream, journal) {
  const { message } = item;
  stream.rows.set(message.id, item);
  if (message.relay) stream.origins.set(message.replyId, item);
  if (stream.rows.size > 2000) {
    const oldest = stream.rows.keys().next().value;
    const expired = stream.rows.get(oldest);
    stream.rows.delete(oldest);
    if (expired?.message.relay && stream.origins.get(expired.message.replyId) === expired) {
      stream.origins.delete(expired.message.replyId);
    }
    if (!journal?.evidence.has(oldest)) stream.claimed.delete(oldest);
  }
}

/** Project a single arrival, reusing only the matching board's prior evidence. */
export function distillFastBeat(event, { idByHandle = new Map(), boardCards } = {}) {
  const scope = Array.isArray(boardCards) ? boardCards : idByHandle;
  if (event?.db_reset === true) {
    liveTails.delete(scope);
    boardHistory.delete(scope);
    return null;
  }
  if (event?.type !== 'message' || !Number.isSafeInteger(event.id) || event.id < 1
    || typeof event.data?.text !== 'string' || !event.data.text.trim()) return null;
  const message = buildMessageThreads([event])[0]?.message;
  if (!message?.replyId || message.senderKind === 'system') return null;
  const cards = rows(boardCards);
  const stamp = JSON.stringify(cards);
  const snapshot = boardHistory.get(scope);
  const history = snapshot?.boardStamp === stamp ? snapshot : null;
  const journal = history?.journal;
  const roster = JSON.stringify([...idByHandle]);
  const stream = streamContext(scope, cards, stamp, history, roster);
  const known = evidenceAt(stream.rows, journal?.evidence, message.id);
  if (known === null || (known && (known.event.instance !== event.instance || (known.event !== event
    && JSON.stringify(known.event.data) !== JSON.stringify(event.data))))) {
    stream.rows.set(message.id, null);
    return null;
  }
  if (!validOrigin(message, stream, journal)) return null;
  let kind = classify(message, idByHandle);
  const parent = streamParent(message, event, stream, journal);
  if (kind === 'claim') {
    const existingClaim = known?.kind === 'claim' && parent;
    if (!existingClaim && (message.senderKind !== 'instance' || !message.replyTo || parent?.kind !== 'help'
      || journal?.claimed.has(parent.message.id) || stream.claimed.has(parent.message.id))) kind = 'sync';
  }
  const resolve = rosterResolver(idByHandle);
  const record = resolvedRecord(message, kind, resolve, parent?.message.id);
  if (record && parent?.message.author === message.author) record.ownReviewReply = true;
  if (record && parent) record.parentKind = parent.message.judgeRequest ? 'judge' : parent.kind;
  if (record && kind === 'claim') record.reviewOnlyClaim = reviewOnlyRequest(parent?.message.text);
  if (!record) {
    // An offscreen author's help or handoff can still corroborate a visible
    // peer's subsequent reply. Keep evidence without emitting this speaker.
    if (!known) {
      if (kind === 'claim') stream.claimed.add(parent.message.id);
      rememberFastRow({ event, message, kind, move: null }, stream, journal);
    }
    return null;
  }
  let linkedId, move;
  const canRoute = canRouteReport(message, kind, parent?.message.id, parent?.kind === 'handoff' ? parent.message.deliveredTo : null);
  if (canRoute && known && known.kind === kind && (known.move !== undefined || history?.journal.signature === roster)) {
    linkedId = known.linkedId ?? history?.linked.get(message.id)?.card.id;
    move = known.move ?? history?.moves.get(message.id);
  } else if (cards.length && canRoute) {
    const parentId = parent?.linkedId || history?.linked.get(record.parentSeq)?.card.id;
    const parentSlot = parentId && stream.slots.find(s => s.card.id === parentId);
    const subject = boardSubject(record);
    const ctx = history?.ctx || replayContext({ cards: [...cards, ...rows(cards[0]?.replay?.retired)] });
    const slot = matchOrPost(stream.slots, record, subject, parentSlot, ctx);
    if (slot) {
      linkedId = slot.card.id;
      move = boardOutcome(slot, record, subject, ctx);
    }
  }
  if (!known) {
    if (kind === 'claim') stream.claimed.add(record.parentSeq);
    rememberFastRow({ event, message, kind, linkedId, move: move ?? null }, stream, journal);
  }
  const { route, ...beat } = record.beat;
  const visible = move && cards.some(c => c?.id === move.cardId);
  if (move?.beatKind) Object.assign(beat, { beatKind: move.beatKind, label: move.label });
  return { ...beat, cardId: visible ? move.cardId : undefined, targetLane: visible ? move.targetLane : undefined,
    ts: message.ts || undefined };
}

export function classifyToolGlyph(detail = '') {
  if (detail && typeof detail === 'object') {
    detail = [detail.status_context ?? detail.context, detail.status_detail ?? detail.detail]
      .filter(value => typeof value === 'string').join(' ');
  }
  if (typeof detail !== 'string') return null;
  const tool = detail.trim().toLowerCase().replace(/^tool(?:_failed)?:\s*/, '');
  if (/^(?:edit|multiedit|write|apply_patch|notebookedit)\b/.test(tool)) return 'code';
  if (/^(?:read|glob|grep|search|websearch|webfetch|find)\b/.test(tool)) return 'search';
  if (/^(?:deliver:|message received\b|(?:collaboration\.)?(?:send|send_message|spawn_agent|followup_task|chat|agent)\b)/.test(tool)) return 'chat';
  const command = tool.replace(/^(?:bash|shell|exec_command)\b\s*:?\s*/, '');
  for (const step of command.split(/\s*(?:&&|[;|\n])\s*/)) {
    if (/^(?:cd|pwd)\b/.test(step)) continue;
    if (/^(?:\S*\/)?(?:rg|grep|egrep|find|cat|head|tail|sed|ls|nl|read|glob)\b/.test(step)) return 'search';
    if (/^(?:\S*\/)?(?:pytest|vitest|jest|unittest|validate-ui)\b|^(?:\S*\/)?(?:npm|npx|pnpm|yarn|node|python[\d.]*|uv|cargo|go|starling)\b[^;&|\n]*\b(?:test|tests|pytest|unittest|validate-ui|verify|vitest|jest)\b/.test(step)) return 'test';
    if (/^(?:\S*\/)?(?:hcom\s+send|chat)\b/.test(step)) return 'chat';
    if (/^(?:\S*\/)?(?:apply_patch|patch)\b/.test(step)) return 'code';
  }
  return /^(?:bash|shell|exec_command|node|python[\d.]*|cargo|run|make)\b/.test(tool) ? 'run' : null;
}

// Files are compared by path. The card title can use a basename independently.
const extension = /\.[a-z][a-z0-9]{0,11}$/i;
const namedFile = /^(?:Dockerfile|Makefile|Gemfile|Rakefile|Procfile|LICENSE|README|CHANGELOG|Cargo\.lock|starling)$/;
const possibleArtifact = /\.[a-z]|\.\/|Dockerfile|Makefile|Gemfile|Rakefile|Procfile|LICENSE|README|CHANGELOG|starling/i;
const hash = /^(?:[0-9a-f]{7,}|[0-9a-f]{8}-[0-9a-f-]{27,})$/i;

function artifactPaths(value = '') {
  const paths = new Set();
  function add(raw) {
    if (!possibleArtifact.test(raw)) return;
    const path = raw.trim().replace(/(?::\d+(?::\d+)?|#L\d+(?:-L?\d+)?)$/i, '').replace(/^\.\/(?:\.\/)*/, '');
    const base = path.slice(path.lastIndexOf('/') + 1);
    if (!base || hash.test(base) || /^(?:e\.g|i\.e)$/i.test(base) || !/^[\w.@+ /-]+$/u.test(path) || path.includes('//')) return;
    if (!extension.test(base) && !namedFile.test(base) && !(raw.startsWith('./') && /^[\w-]+$/.test(base))) return;
    paths.add(path.replace(/\/\.\//g, '/'));
  }
  for (const part of Array.isArray(value) ? value : [value]) {
    if (typeof part !== 'string') continue;
    if (!possibleArtifact.test(part)) continue;
    let text = part.replace(/\[[^\]\n]*\]\(\s*<?(?:https?|file|ftp):\/\/[^)\n]+\)/gi, ' ')
      .replace(/\[[^\]\n]*\]\(\s*<?([^)>]+)>?\s*\)/g, ' `$1` ')
      .replace(/(?:[a-z][\w+.-]*:\/\/|www\.)[^\s`<>)\]]+/gi, ' ');
    // Quoting can mean one filename with spaces or a code span containing a list.
    text = text.replace(/(`+|"|')([^\r\n]*?)\1/g, (full, quote, inner) => {
      if (!/[,;|]/.test(inner) && /\s/.test(inner) && /^(?:\.?\.?\/|[\w.-]+\/)/.test(inner) && !/\.[a-z]+\s/i.test(inner)) {
        add(inner);
        return ' ';
      }
      return ' ' + inner + ' ';
    });
    for (const token of text.match(/(?:\.{1,2}\/|\/)?[\w.@+-]+(?:\/[\w.@+-]+)*(?::\d+(?::\d+)?)?/gu) ?? []) {
      add(token.replace(/[.,;]+$/, ''));
    }
  }
  return [...paths];
}

const subjects = [
  [/\b(?:demo\b.*\b(?:board|cards?)|(?:board|cards?)\b.*\bdemo)\b/i, 'Board Demo'],
  [/\b(?:board cards?|card distill\w*|kanban|pinboard)\b/i, 'Board Cards'],
  [/\b(?:standalone demo|visual first standalone|build demo)\b/i, 'Stage Demo'],
  [/\b(?:visual beats?|beat distill\w*)\b/i, 'Visual Beats'],
  [/\b(?:edge[ -]cases?|independent)\b.{0,32}\b(?:audit|review)\b|\bedge audit\b|\baudit\b.*\bedge cases?\b/i, 'Edge Audit'],
  [/\b(?:starling|swarm) ui\b|\bfilterable\b.{0,18}\bui\b/i, 'Swarm UI'],
  [/\broom (?:parser|brief)|\broom\b.{0,12}\bparser\b/i, 'Room Parser'],
  [/\bflock stage\b/i, 'Flock Stage'],
  [/\b(?:sse bridge|live (?:bridge|starling server)|bridge wiring)\b/i, 'Live Bridge'],
];
const stopWords = new Set('a an the to by of for from with in into on at is are be as and or all now please help open request need build create add remove update run fix implement inspect investigate support draft new shared verify test task completed ready work src lib index v1 v2 v3 can could will would i you we they me us it this that what which why how believe think might may should tell determine happens happening helpful someone available collaborator eg take look follow up our your their really today about'.split(' '));
const spelling = { ui:'UI', api:'API', sse:'SSE', cli:'CLI', xml:'XML', css:'CSS', html:'HTML', url:'URL', sql:'SQL', authentication:'Auth', configuration:'Config', verification:'Review', integration:'Integration' };
function words(value) {
  return String(value || '').replace(/https?:\/\/\S+|\[[^\]]*\]|#[\w-]+|\b[0-9a-f]{7,}\b/gi, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2').match(/[a-zA-Z][a-zA-Z0-9]*/g) ?? [];
}
function subject(tokens) {
  const phrase = tokens.join(' ');
  return subjects.find(([pattern]) => pattern.test(phrase))?.[1];
}
function shortTitle(tokens) {
  const selected = [];
  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (lower.length < 2 || stopWords.has(lower) || hash.test(lower)) continue;
    const word = spelling[lower] || lower[0].toUpperCase() + lower.slice(1);
    if (!selected.includes(word) && [...selected, word].join(' ').length <= 18) selected.push(word);
    if (selected.length === 2) return selected.join(' ');
  }
  if (selected.length) {
    const title = selected[0] + ' Work';
    if (title.length <= 18) return title;
  }
  return '';
}

function boardTitle(task = '', artifacts = [], thread = '', fallback = 'Work Item') {
  const stems = artifactPaths(artifacts).map(p => words(p.split('/').at(-1).replace(/(?:\.test|\.spec)?\.[^.]+$/, '')));
  const plainTask = String(task || '').split(/[\r\n;:]/, 1)[0].split(/\babout\s+/i).at(-1)
    .replace(/\S*\/\S+|[\w.@-]+\.[a-z][\w]{0,10}\b/gi, ' ');
  const taskWords = words(plainTask), threadWords = words(String(thread || '').replace(/^#/, ''));
  return subject(taskWords) || stems.map(subject).find(Boolean) || subject(threadWords)
    || stems.map(shortTitle).find(Boolean) || shortTitle(taskWords) || shortTitle(threadWords)
    || (fallback === 'Work Item' ? fallback : shortTitle(words(fallback))) || 'Work Item';
}

const lanes = { help: 'todo', dispatch: 'todo', claim: 'doing', fix: 'doing', progress: 'doing', finding: 'review', handoff: 'review', candidate: 'review', verified: 'done', cancelled: 'cancelled' };
const badges = { help: '?', finding: '!', handoff: '⇄', verified: '✓' };
const rows = value => Array.isArray(value) ? value : [];
const plain = value => typeof value === 'string' ? value.trim() : '';
const fold = value => plain(value).toLowerCase();

function cardProgress({ lane, badge, ownerId }, fixed = false) {
  if (lane === 'done') return 100;
  if (lane === 'review') return badge === '!' ? 75 : 85;
  if (lane === 'doing') return fixed ? 65 : 50;
  return badge === '?' ? 15 : ownerId ? 10 : 0;
}

const isOpenMessageCard = card => /^post-\d+/.test(card?.id || '') && ['todo', 'doing', 'review'].includes(card.lane);

/**
 * A live swarm is complete when its room has Work rows, every row's State is done,
 * verified, cancelled or superseded, no help request is unclaimed, and no message card is
 * open, past the visible cap included. Completion is only an offer to end: it never
 * ends a swarm or touches its birds.
 */
export function boardCompletion({ room = null, board = [], agents = null } = {}) {
  const work = rows(room?.work).filter(row => plain(row?.task) || plain(row?.artifact));
  const unfinished = work.filter(row => !/^(?:done|verified|cancelled|canceled|superseded)\b/i.test(plain(row.state))).map(row => plain(row.task));
  // An unclaimed request is open by itself. A claimed one is as open as its card: while that card
  // is open it already counts below (past the visible cap included); once the card is Done or
  // retired, the request is answered. Counting every claimed request kept a swarm that ever
  // asked for help from completing (release V1b).
  const openRequests = rows(room?.openRequests)
    .filter(request => request && !optionOnlyHelp(request.body) && request.status !== 'claimed').length;
  const openCards = rows(board).filter(isOpenMessageCard).length + (Number(board?.openBeyondCap) || 0);
  let complete = work.length > 0 && !unfinished.length && !openRequests && !openCards;
  // A swarm led without a Work table is complete when its whole board is settled: at least one
  // card verified, none open (even past the visible cap), no open request, and no bird working.
  // Agents unknown (null) never complete a table-less swarm.
  const working = Array.isArray(agents) ? agents.filter(agent => agent && ['active', 'launching'].includes(agent.state)).length : null;
  const boardOnly = !work.length && working === 0 && !openRequests && !openCards
    && rows(board).some(card => card?.lane === 'done')
    && rows(board).every(card => ['done', 'cancelled'].includes(card?.lane));
  if (boardOnly) complete = true;
  return { complete, workRows: work.length, unfinished, openRequests, openCards, ...(working === null ? {} : { working }) };
}

export function summarizeBoardProgress(cards = []) {
  const summary = { total: 0, todo: 0, doing: 0, review: 0, done: 0, blocked: 0, pct: 0 };
  let sum = 0;
  let closed = 0, unverified = 0, notStarted = 0;
  for (const card of rows(cards)) {
    if (!card) continue;
    if (card.lane === 'closed') {
      // A card closed when its swarm ended stays in the total but never counts as verified.
      summary.total++;
      closed++;
      if (card.closedAs === 'not-started') notStarted++;
      else unverified++;
      continue;
    }
    if (!['todo', 'doing', 'review', 'done'].includes(card.lane)) continue;
    summary.total++;
    summary[card.lane]++;
    // Waiting for a verdict (or for the merge) is the review queue, not a block (R4).
    if (card.badge === '?' || (card.badge === '!' && !['review', 'merge'].includes(card.waitingOn))) summary.blocked++;
    sum += Number.isFinite(card.progress) ? card.progress : cardProgress(card, card.fixed);
  }
  const ended = rows(cards).some(card => card?.settled === true);
  if (ended) {
    // An ended swarm's % is the verified share only: closed cards add nothing.
    Object.assign(summary, { settled: true, closed, unverified, notStarted, blocked: 0 });
    if (summary.total) summary.pct = Math.round(100 * summary.done / summary.total);
  } else if (summary.total) {
    summary.pct = Math.round(sum / summary.total);
  }
  return summary;
}

export const SWARM_LIFECYCLE_MARKER = /^\s*SWARM-(?:END|REOPEN)\s*:/i;

/** Settle a board when its swarm ends. Verified (`done`) cards stay done, `cancelled` cards
 * stay cancelled; every other card closes visibly: review/doing as unverified, todo as not
 * started. Nothing is ever promoted to done. Returns new card objects; input is untouched. */
export function settleBoard(cards = []) {
  // Where a review stood (bridge/swarm-review.mjs projectReviews) is a live fact: a settled card keeps its own words.
  const plain = card => { if (!card?.review) return card; const { review, ...rest } = card; return { ...rest, next: review.plainNext }; };
  return rows(cards).map(plain).map(card => {
    if (!card || typeof card !== 'object') return card;
    if (card.lane === 'closed') return { ...card, settled: true };
    if (card.lane === 'done' || card.lane === 'cancelled') return { ...card, settled: true };
    const closedFrom = ['todo', 'doing', 'review'].includes(card.lane) ? card.lane : 'todo';
    const closedAs = closedFrom === 'todo' ? 'not-started' : 'unverified';
    return {
      ...card,
      lane: 'closed',
      closedAs,
      closedFrom,
      settled: true,
      waitingOn: null,
      awaitingId: null,
      next: closedAs === 'not-started'
        ? 'Closed when the swarm ended · never started'
        : 'Closed when the swarm ended · not verified',
    };
  });
}

function fingerprint(value) {
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < value.length; i++) hash = BigInt.asUintN(64, (hash ^ BigInt(value.charCodeAt(i))) * 0x100000001b3n);
  return hash.toString(36);
}

function deliverableName(files = [], raw = '') {
  const names = [...new Set(rows(files).map(f => String(f || '').trim().split('/').pop()).filter(Boolean))];
  if (names.length) return names.length > 1 ? `${names[0]} +${names.length - 1}` : names[0];
  const text = plain(raw).replace(/^\[?(?:artifact|deliverable)\s*:\s*/i, '').replace(/\]$/, '').trim();
  if (!text || text.length > 48 || /[\r\n]/.test(text)) return null;
  return text.split('/').pop() || null;
}

function makeCard(key, task, files, thread, ownerId) {
  // The artifact keys allow a JSON-round-tripped board to match exact paths without
  // carrying full directory paths or private lookup tables in the presentation model.
  const pathKeys = [...new Set(files.map(fingerprint))].sort();
  return {
    id: [key, ...pathKeys].join('.'), title: boardTitle(task, files, thread), detail: plain(task).slice(0, 180), lane: 'todo', ownerId,
    reviewerId: null, badge: null, thread, waitingOn: null, awaitingId: null,
    reworkCount: 0, hasDeliverable: Boolean(files.length), deliverable: deliverableName(files), verifiedBy: null, updatedSeq: 0,
    progress: cardProgress({ lane: 'todo', ownerId }),
    replay: { initialOwnerId: ownerId, initialHasDeliverable: Boolean(files.length && !key.startsWith('post-')), checkpoints: [] },
  };
}

function boardSubject({ message, beat }) {
  // A backticked path is common in a status report. Keep such paths while excluding
  // quoted messages, fenced examples and other inline code from topic selection.
  const withPaths = message.text.replace(/`([^\s`]+\.[a-z0-9]{1,8})`/gi, '$1');
  const text = withPaths === message.text ? (message.prose ??= authoredProse(withPaths)) : authoredProse(withPaths);
  if (!possibleArtifact.test(text) && !/\[task|\[artifact|file ownership/i.test(text)) {
    return { task: '', files: [], pathKeys: [], text, explicitFiles: false };
  }
  const task = plain(/\[task\s*:\s*([^\]\n]+)\]/i.exec(text)?.[1]);
  const tags = [...text.matchAll(/\[artifact\s*:\s*([^\]\n]+)\]/gi)].map(m => m[1]);
  const ownership = /\bfile ownership\s*:\s*(?:only\s+)?([^()\n—]+)/i.exec(text)?.[1];
  // A Judge prompt can name a test command for an entirely different file.
  // Only its explicit artifact identifies the work under review.
  let source = tags.length ? tags : ownership;
  if (!source && !message.judgeRequest) {
    source = text.split(/\n\s*\n/, 1)[0];
    if (beat.beatKind === 'fix' || message.authoredWork === 'fix') {
      // These invocations identify the checks run. Keep other file references
      // in the same sentence available for matching the actual fix.
      source = source.replace(/(?<![\w./@+-])(?:\.\/starling(?=\s+[\w-])|node\s+(?:--?[\w=.-]+\s+)*[\w./@+-]+\.[cm]?js\b)/gi, ' ');
    }
  }
  const files = artifactPaths(source || '');
  return { task, files, pathKeys: files.map(fingerprint), text, explicitFiles: Boolean(tags.length || ownership) };
}

function unique(list) {
  return list.length === 1 ? list[0] : null;
}

// A card that waits only on birds outside this swarm, and a beat that involves neither its
// requester nor (being unresolvable) those outside birds.
function strangerTo(slot, beat) {
  const card = slot.card;
  if (!card.outsideTo?.length || card.ownerId) return false;
  return !card.requestedBy || (beat.fromId !== card.requestedBy && !beat.toIds.includes(card.requestedBy));
}

// ---- R12: who holds a card (a working swarm looks like it is working) ----

const isOpen = card => ['todo', 'doing', 'review'].includes(card?.lane);

/** What a replay knows beyond the journal: who leads, and which deliveries were Starling's own judge items. */
function replayContext({ leadId = null, workItems = null, cards = [] } = {}) {
  const judgeItems = new Map();
  for (const item of rows(workItems)) {
    const seq = Number(item?.deliveryEventId);
    const kind = item?.autoWork?.kind;
    // review: an outside judge sent to a card. resume: a nudge to the owner of a card left in Doing.
    if (!['review', 'resume'].includes(kind) || !plain(item.autoWork.cardId) || !Number.isSafeInteger(seq) || seq < 1) continue;
    // A judge item's key ends in the candidate it was filed for: the card is found by it when its id has changed.
    const candSeq = kind === 'review' ? Number(/:(\d+)$/.exec(plain(item.autoWork.key))?.[1]) || 0 : 0;
    judgeItems.set(seq, { seq, kind, thread: plain(item.thread), cardId: item.autoWork.cardId, candSeq });
  }
  // A published board carries what its own replay needs: who asked (the lead), and its judge deliveries.
  for (const card of rows(cards)) {
    for (const item of rows(card?.replay?.judgeItems)) {
      if (Number.isSafeInteger(item?.seq) && !judgeItems.has(item.seq)) {
        judgeItems.set(item.seq, { seq: item.seq, kind: item.kind === 'resume' ? 'resume' : 'review', thread: plain(item.thread), cardId: card.id, candSeq: 0 });
      }
    }
    leadId ||= card?.replay?.ask?.by || null;
  }
  return { leadId, judgeItems };
}

/** The lead's plain request to exactly one bird of the swarm: it opens a card of its own, held by that bird. */
function isLeadAsk({ message, beat }, ctx) {
  // The lead's order that reads as a fix report ("All four fixed items are in; now patch …") is a request too.
  return Boolean(ctx.leadId && ['dispatch', 'fix'].includes(beat.beatKind) && beat.fromId === ctx.leadId && beat.toIds.length === 1
    && new Set(message.deliveredTo).size === 1 && message.intent === 'request' && message.displayThread
    && !message.hasReplyTo && !message.hasReplyToLocal && !message.judgeRequest && !message.ams?.phase);
}

/**
 * A bird hands its work to a reviewer in a plain request of its own (no HANDOFF:, no CANDIDATE:). On a card
 * with invited judges: a bird that is no judge, and did not invite them, writes to one of them; it is the
 * author. With none invited: the owner asks a bird other than the one the work is for. Read as a dispatch,
 * such a request was ignored on every card past To do, and the author never became the owner.
 */
function isResubmission(slot, { message, beat }, ctx = {}) {
  const { card } = slot;
  if (message.intent !== 'request' || message.judgeRequest || !beat.fromId || card.lane === 'cancelled') return false;
  const handoffOnProgress = beat.beatKind === 'handoff' && slot.progressBy === beat.fromId && !slot.ask;
  if ((!['dispatch', 'finding', 'verified'].includes(beat.beatKind) && !handoffOnProgress) || message.ams?.verdict || message.ams?.objection || message.ams?.candidate) return false;
  if (card.ownerId ? card.ownerId !== beat.fromId : !slot.judgeIds?.length) return false;
  if (slot.judgeIds?.length) {
    return !slot.judgeIds.includes(beat.fromId) && beat.fromId !== slot.judgeAsker && beat.toIds.some(id => slot.judgeIds.includes(id));
  }
  return ['doing', 'review'].includes(card.lane) && beat.toIds.length > 0 && beat.toIds.every(id => id !== slot.ask?.by && id !== ctx.leadId);
}

/** The one open card on the message's thread that its sender owns and may hand to a reviewer. */
function ownSubmission(slots, record, ctx) {
  const { message, beat } = record;
  if (!beat.fromId || beat.fromId === ctx.leadId || !message.displayThread || message.hasReplyTo || message.hasReplyToLocal) return null;
  const held = slots.filter(slot => slot.card.thread === message.displayThread && slot.card.ownerId === beat.fromId
    && isOpen(slot.card) && slot.origin < beat.seq && !slot.movedOn);
  return held.length === 1 && isResubmission(held[0], record, ctx) ? held[0] : null;
}

/**
 * R12 (rule 16): a bird hands its next commit to the judge of its own card as a reply to a note the lead sent to
 * several birds ("READY for judging: …", #37157 answering #36771). It is the next round on the bird's card, not
 * an answer on the note's card, which is nobody's.
 */
function handInOnOwnCard(slots, record, parent, ctx) {
  const { message, beat } = record;
  if (!parent || !beat.fromId || beat.fromId === ctx.leadId || !message.displayThread) return null;
  if (parent.card.ownerId === beat.fromId || parent.ask?.to === beat.fromId || parent.judgeIds?.some(id => beat.toIds.includes(id))) return null;
  const held = slots.filter(slot => slot !== parent && slot.card.thread === message.displayThread && slot.card.ownerId === beat.fromId
    && slot.card.lane !== 'cancelled' && slot.origin < beat.seq && !slot.movedOn && slot.judgeIds?.some(id => beat.toIds.includes(id)));
  // (With R4 such a message is a hand-in when it names its head; the note it answers is one sent to several birds.)
  return held.length === 1 && (isResubmission(held[0], record, ctx) || (beat.beatKind === 'handoff' && parent.card.sentTo?.length > 1)) ? held[0] : null;
}

/** The card a "Progress:" report is about: one its sender holds in To do or Doing (the replied-to one first). */
function progressCard(slots, { message, beat }, parent) {
  // Not a request the lead has since replaced with a newer one to this bird (#28183, open for four hours).
  const mine = slot => ['todo', 'doing'].includes(slot.card.lane) && !slot.movedOn
    && (slot.card.ownerId ? slot.card.ownerId === beat.fromId : slot.ask?.to === beat.fromId);
  if (!beat.fromId) return null;
  if (parent && mine(parent)) return parent;
  if (!message.displayThread) return null;
  return slots.filter(slot => slot.card.thread === message.displayThread && mine(slot) && slot.origin < beat.seq)
    .sort((a, b) => b.card.updatedSeq - a.card.updatedSeq)[0] || null;
}

/**
 * Starling's own judge item (the utilization pass sends an outside judge to a card in Review). Its delivery,
 * and a verdict the judge posts on the item's thread, belong to the card under review: no second card.
 * undefined: not a judge item's message. null: one whose card is not on this board.
 */
function reviewedSlot(slots, { message, beat }, parent, ctx) {
  const items = ctx.judgeItems;
  if (!items?.size) return undefined;
  const find = item => slots.find(slot => slot.card.id === (item.foundId || item.cardId))
    || unique(slots.filter(slot => slot.card.id.split('.')[0] === String(item.cardId).split('.')[0]))
    || (item.candSeq && slots.find(slot => rows(slot.card.candidates).some(candidate => candidate?.seq === item.candSeq))) || null;
  if (items.has(beat.seq)) {
    const item = items.get(beat.seq);
    let slot = find(item);
    // The card's id has changed since the nudge was filed (a Work row came or went): the nudge names its card
    // in quotes and went to its owner.
    const named = !slot && item.kind === 'resume' ? fold(/\bResume active slice "([^"\n]+)"/.exec(message.text)?.[1] || '') : '';
    if (named) {
      slot = unique(slots.filter(candidate => isOpen(candidate.card) && candidate.card.ownerId && beat.toIds.includes(candidate.card.ownerId)
        && fold(candidate.card.title).startsWith(named))) || null;
    }
    if (slot) item.foundId = slot.card.id;
    return slot;
  }
  if (parent || !message.displayThread || message.hasReplyTo || message.hasReplyToLocal || !beat.fromId) return undefined;
  // An item sent on the card's own thread needs no help: the thread already leads to the card.
  const item = [...items.values()].filter(it => idThread(it.thread) && it.thread === message.displayThread && it.seq < beat.seq).at(-1);
  const slot = item && find(item);
  if (!slot) return undefined;
  // On a nudge's thread the card's owner speaks for the card; on a judge item's thread, its judge's verdict.
  if (item.kind === 'resume') return beat.fromId === slot.card.ownerId ? slot : undefined;
  const judged = message.ams?.verdict || message.ams?.objection || message.ams?.counterfactual;
  if (judged && slot.judgeIds?.includes(beat.fromId)) return slot;
  // And the author's revision, sent back to that judge where the judge objected ("Revision 2 … is ready for
  // re-review"): it had no card, so the judge's ACCEPT of it had none either and the card read "Changes
  // requested" for good.
  // As on a reminder's thread, the author speaks for its card there; nobody else does.
  return beat.fromId === slot.card.ownerId && slot.card.waitingOn === 'rework' ? slot : undefined;
}

// "@aldo give me the exact deploy runbook for the branch to shadow: files, backups" reads "Exact deploy runbook".
// (ibis #40792 C.) What it asks for comes first: "… I will do one more restart, not two: finish the screen first
// (…), then fix …" reads "Finish the screen first", not "Judge ACCEPT". With no instruction in its opening
// sentences: its first sentence, up to its first bracket.
const ASK_VERBS = 'add|build|check|compare|continue|create|cut|do|draft|drop|find|finish|fix|give|hand|hold|implement|investigate|keep|list|make|measure|merge|move|pick|prepare|put|read|rebase|remove|rename|render|replay|report|rerun|review|rewrite|run|send|ship|start|stop|take|tell|test|trace|update|use|verify|wait|write';
const INSTRUCTS = new RegExp(`^(?:(?:please|now|then|next|first|so|and)[,:]?\\s+)*(?:${ASK_VERBS})\\b`, 'i');
const NEXT_INSTRUCTION = new RegExp(`\\s*[(\\[]|,?\\s+(?:then|and)\\s+(?=(?:${ASK_VERBS})\\b)|[.!?]$`, 'i');
function askTask(text) {
  const whole = String(text || '').replace(/\[(?:phase|artifact|deliverable|task|thread|files?)\s*:[^\]]*\]/gi, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(?:@[\w-]+[,:]?\s+)+/, '');
  const clauses = whole.split(/(?<=[.!?])\s+/).slice(0, 4).flatMap(sentence => sentence.split(/:\s+|;\s+/)).map(clause => clause.trim());
  const body = plainLine(String(text || '').replace(/^\s*(?:@[\w-]+[,:]?\s+)+/, ''));
  // (A clause that names a path, "Fix in .worktrees/aldo", is a place and no title.)
  const take = clause => clause.replace(/^(?:(?:please|now|then|next|first|so|and)[,:]?\s+)+/i, '').split(NEXT_INSTRUCTION)[0].replace(/^(?:the|an?)\s+/i, '').trim();
  const instruction = clauses.map(clause => INSTRUCTS.test(clause) ? take(clause) : '')
    .find(part => part.split(/\s+/).length >= 3 && !/(?:^|\s)[.~]?[\w.-]*\/[\w./-]+/.test(part));
  if (instruction) return sentenceCase(instruction);
  const first = body
    .replace(/^(?:please\s+|(?:can|could|would) you\s+|(?:give|send|get) me\s+|(?:i|we) need\s+)+/i, '');
  const words = text => text.split(/\s+/).filter(Boolean).length;
  const clause = first.split(/:\s+|\s+[—–]\s+|;\s+/)[0];
  // "Yes: build the clean branch" and "Owner request: stop judging" name nothing before the colon.
  const base = words(clause) >= 3 ? clause : first.split(/(?<=[.!?])\s+/)[0];
  const head = base.split(/\s+(?:for|to|on|in|with|of|at|from|so|and|that|which|before|after|until|unless)\s+/i)[0];
  return sentenceCase((words(head) >= 3 ? head : base).replace(/^(?:the|an?)\s+/i, '').trim());
}

// "Progress: runbook sent. Now on the follow-ups branch (not for this deploy)." reads "Follow-ups branch".
function progressTask(text) {
  const body = String(text || '').replace(/^\s*(?:\[[^\]]*\]\s*)*progress\s*:\s*/i, '');
  const now = /\bnow\s+(?:on|working on|doing|at|with)\s+([^.\n(;]+)/i.exec(body)?.[1];
  const first = now || body.split(/(?<=[.!?])\s+|\n/)[0].replace(/\([^)]*\)/g, ' ');
  return sentenceCase(first.replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '').replace(/^(?:the|an?)\s+/i, ''));
}

// What a review request reviews, in the requester's words. Starling's own item says: for "<title>".
// `./starling ams judge` puts the requester's line after its template: "@author Subject: summary".
function requesterLine(text) {
  const lines = String(text || '').split(/\r?\n/);
  const end = lines.findLastIndex(line => /^\s*-\s*'VERDICT:/.test(line) || /\breturn an explicit verdict\b/i.test(line));
  return end < 0 ? '' : lines.slice(end + 1).map(line => line.trim()).find(line => line && !/^\[[^\]]*\]$/.test(line)) || '';
}
/** The requester names the work to its author: "@author Subject: summary". Any other line is a sentence, not a name. */
const addressedSubject = text => /^(?:@[\w-]+[,:]?\s+)+([^:.!?()[\]\/\\]{3,60}):\s/.exec(requesterLine(text))?.[1].trim() || '';
function judgeSubject(text) {
  const quoted = /\bJUDGE REVIEW\b[^\n]*?\bfor\s+"([^"\n]{3,80})"/i.exec(String(text || ''))?.[1];
  if (quoted && !/^\[?starling-work:/i.test(quoted)) return quoted.trim();
  const own = requesterLine(text);
  if (!own) return '';
  const said = own.replace(/^(?:@[\w-]+[,:]?\s+)+/, '');
  const subject = /^([^:.!?]{3,60}):\s/.exec(said)?.[1] || said.split(/(?<=[.!?])\s+/)[0];
  return clipWords(subject.replace(/[.\s]+$/, ''), 80);
}

// A thread Starling named by an id ("work-8a114b3b") names nothing a person can read.
const idThread = thread => /^#?work-[0-9a-f]{8}$/i.test(String(thread || ''));
const bareId = /\s*(?:\b(?:at|for|of|on|to|from)\s+|@\s*)?\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/gi;
/** No card is named by an id: a commit or item id is dropped from a title ("Runbook for 61796a2 sent" -> "Runbook sent"). */
const withoutIds = text => String(text || '').replace(bareId, ' ').replace(/\s+/g, ' ').replace(/\s+([:;,.!?])/g, '$1').trim();

function findBoardCard(slots, record, subject, parent, ctx = {}) {
  const { message, beat, parentKind } = record;
  const posted = slots.find(slot => slot.origin === beat.seq);
  if (posted) return posted;
  if (beat.beatKind === 'progress') return progressCard(slots, record, parent);
  const newTask = beat.beatKind === 'dispatch' && subject.task;
  // Commands and cross-thread replies can identify related work without saying
  // that the speaker contributed to it. Apply this before following any parent.
  const assignsWork = ['dispatch', 'claim', 'fix', 'handoff', 'candidate'].includes(beat.beatKind)
    || message.authoredWork || message.ams?.candidate;
  const reportThread = message.displayThread || parent?.card.thread || '';
  const threadScoped = (message.judgeRequest && reportThread) || (assignsWork && !subject.explicitFiles);
  // R12 (rule 17): a request the lead has replaced takes nothing new, except a reply to it. By the file it named
  // it went on collecting the lead's later requests and the commits handed in for them, for hours.
  const eligible = slots.filter(slot => (!slot.origin || slot.origin <= beat.seq) && (!slot.movedOn || slot === parent)
    && (!threadScoped || !slot.card.thread || slot.card.thread === reportThread)
    && (!newTask || (slot.card.lane !== 'cancelled' && (!slot.assignment || slot.assignment === fold(subject.task))
      && (!slot.card.thread || !message.displayThread || slot.card.thread === message.displayThread))));
  // The marker retires the card on this thread. Its prose may name a replacement's path.
  if (beat.beatKind === 'cancelled' && !subject.explicitFiles) {
    if (parent && eligible.includes(parent)) return parent;
    if (message.hasReplyTo || message.hasReplyToLocal || !message.displayThread) return null;
    const topic = unique(eligible.filter(slot => slot.card.thread === message.displayThread && slot.card.lane !== 'cancelled'));
    return topic && !topic.sharedThread ? topic : null;
  }
  const linkedParent = parent && eligible.includes(parent) ? parent : null;
  if (linkedParent && message.ams?.verdict) return linkedParent;
  // A status report can answer a pathless ping while delivering a named artifact.
  // Check the file evidence before inheriting the ping's card in that case.
  const reportsArtifact = linkedParent && parentKind === 'dispatch' && !linkedParent.pathKeys.length
    && subject.files.length && (beat.beatKind === 'verified' || beat.beatKind === 'finding');
  if (linkedParent && !newTask && !subject.explicitFiles && !reportsArtifact) return linkedParent;
  // A message tagged with a Work row's exact task is that row, whatever path it names:
  // the room's table stays the one card for that work.
  if (subject.task) {
    const task = fold(subject.task);
    const keys = new Set(['', message.displayThread || ''].flatMap(t => ['work-', 'topic-'].map(p => p + fingerprint(task + '|' + t))));
    const row = unique(eligible.filter(slot => keys.has(slot.card.id.split('.')[0])));
    if (row) return row;
  }
  // An exploration request or candidate that merely mentions a path (often a CLI command
  // like ./starling) is not work on that artifact; only an explicit [artifact: …] ties a
  // proposal to an existing card.
  const proposal = beat.beatKind === 'candidate' || (beat.beatKind === 'dispatch' && message.ams?.phase === 'explore');
  if (subject.files.length && !(proposal && !subject.explicitFiles)) {
    const exact = eligible.filter(slot => subject.explicitFiles
      ? subject.pathKeys.every(key => slot.pathKeys.includes(key))
      : subject.pathKeys.some(key => slot.pathKeys.includes(key)));
    if (exact.length) {
      if (exact.includes(parent)) return parent;
      if (message.displayThread) {
        const onThread = unique(exact.filter(slot => slot.card.thread === message.displayThread));
        if (onThread && (!onThread.sharedThread || subject.pathKeys.some(key => onThread.card.replay?.threadUniquePaths?.includes(key)))) return onThread;
      }
      if (exact.length === 1 && subject.pathKeys.some(key => exact[0].uniquePaths.has(key))) return exact[0];
      return subject.task ? unique(exact.filter(slot => fold(slot.card.title) === fold(boardTitle(subject.task)))) : null;
    }
    // Caller-supplied demo cards may have readable IDs and titles, without generated path keys.
    const named = eligible.filter(slot => !slot.pathKeys.length
      && subject.files.every(file => fold(boardTitle('', [file])) === fold(slot.card.title)));
    if (!named.length && reportsArtifact && linkedParent && !subject.explicitFiles) return linkedParent;
    if (named.length || !message.judgeRequest) return unique(named);
    // A candidate may have been posted on its thread before its path was supplied.
    const topic = unique(eligible.filter(slot => message.displayThread && slot.card.thread === message.displayThread));
    return topic && !topic.sharedThread && !topic.pathKeys.length ? topic : null;
  }
  if (linkedParent) return linkedParent;
  if (message.hasReplyTo || message.hasReplyToLocal) return null;
  if (subject.task) {
    const title = fold(boardTitle(subject.task));
    const named = eligible.filter(slot => fold(slot.card.title) === title);
    if (named.length || newTask) return unique(named);
  }
  if (!message.displayThread) return null;
  // R12: the lead's new request to a bird is a card of its own; it does not vanish into the thread's only card.
  if (ctx.ask) return null;
  // A thread alone never hands a card that waits on an outside bird to local birds who
  // neither asked for it nor were asked (lead #10883: lana's request to @guru became kazu's).
  const topic = unique(eligible.filter(slot => slot.card.thread === message.displayThread && !strangerTo(slot, beat)));
  if (beat.beatKind === 'help') return null;
  if (topic && !topic.sharedThread && message.ams && (message.judgeRequest || message.ams.candidate || message.ams.counterfactual
    || message.ams.objection || message.ams.verdict)) return topic;
  // A work row's thread groups tasks. When the display cap hides a sibling, that
  // thread alone still cannot establish which artifact an unlinked report covers.
  return topic && !topic.sharedThread && !/^(?:work|agent)-/.test(topic.card.id) ? topic : null;
}

function boardSlot(card, { historical = false } = {}) {
  const [key, ...refs] = card.id.split('.');
  const pathKeys = refs.filter(r => r !== '!thread').map(r => r.replace(/^!/, ''));
  const origin = /^post-(\d+)$/.exec(key);
  const contributors = new Set(historical ? [] : rows(card.contributors ?? card.replay?.contributors));
  if (card.ownerId) contributors.add(card.ownerId);
  // Older snapshots kept the single displayed reviewer, but not a candidate's entire audience.
  const candidate = rows(card.candidates).at(-1);
  const previousAudience = candidate && candidate.seq === card.replay?.reviewSeq ? [card.reviewerId].filter(Boolean) : null;
  const state = { candidates: [], objections: [], counterfactuals: 0, ideaBasinRisk: false,
    judgedBy: null, ...card, contributors: [...contributors] };
  return { card: state, pathKeys, uniquePaths: new Set(refs.filter(r => !r.startsWith('!'))), sharedThread: refs.includes('!thread') || card.replay?.sharedThread,
    origin: origin ? Number(origin[1]) : 0, contributors, assignment: '',
    // R12. ask: the lead's request this card is, and the bird it went to. progressBy: the bird whose "Progress:" opened it.
    ask: card.replay?.ask || null, progressBy: card.replay?.progressBy || null, movedOn: 0,
    judgeAsker: historical ? null : card.replay?.judgeAsker ?? null,
    amsActive: !historical && Boolean(card.replay?.amsActive || card.candidates?.length || card.counterfactuals),
    judgeIds: !historical && Array.isArray(card.replay?.judgeIds) ? card.replay.judgeIds : null,
    autoReview: !historical && Boolean(card.replay?.autoReview), citedSeat: !historical && Boolean(card.replay?.citedSeat),
    handedTo: !historical && Array.isArray(card.replay?.handedTo) ? card.replay.handedTo : null,
    submissionReviewers: historical ? null : Array.isArray(card.replay?.submissionReviewers) ? card.replay.submissionReviewers : previousAudience,
    reviewClaimants: historical ? [] : rows(card.replay?.reviewClaimants),
    counterfactualSeqs: historical ? [] : rows(card.replay?.counterfactualSeqs),
    submissionSeq: historical ? 0 : card.replay?.submissionSeq ?? card.replay?.reviewSeq ?? 0,
    reviewSeq: historical ? 0 : card.replay?.reviewSeq ?? (card.waitingOn === 'review' ? card.updatedSeq : 0),
    needsHandoff: !historical && (card.replay?.needsHandoff ?? (card.reworkCount > 0 && card.lane === 'doing')) };
}

// Preserve ambiguity in the source definitions when only part of the board is
// serialized for replay. A shared reference can corroborate a linked reply but
// cannot identify a card on its own. Lane or ownership changes never alter the ID.
function qualifyReferences(seeds) {
  const counts = new Map();
  const threadCounts = new Map();
  const threadFiles = new Map();
  for (const card of seeds.values()) {
    threadCounts.set(card.thread, (threadCounts.get(card.thread) || 0) + 1);
    for (const key of card.id.split('.').slice(1)) {
      counts.set(key, (counts.get(key) || 0) + 1);
      const pair = card.thread + '|' + key;
      threadFiles.set(pair, (threadFiles.get(pair) || 0) + 1);
    }
  }
  return [...seeds.values()].map(card => {
    const [origin, ...files] = card.id.split('.');
    const refs = files.map(key => counts.get(key) > 1 ? '!' + key : key);
    if (card.thread && threadCounts.get(card.thread) > 1) {
      // A file shared across threads can still identify one row within this thread.
      const threadUniquePaths = files.filter(key => counts.get(key) > 1 && threadFiles.get(card.thread + '|' + key) === 1);
      if (threadUniquePaths.length) card.replay.threadUniquePaths = threadUniquePaths;
      if (/^(?:work|agent)-/.test(origin)) card.replay.sharedThread = true;
      else refs.push('!thread');
    }
    const id = [origin, ...refs].join('.');
    return { ...card, id };
  });
}

function addContributor(slot, id) {
  if (!id || slot.contributors.has(id)) return;
  slot.contributors.add(id);
  slot.card.contributors = [...slot.contributors];
}

function recordClaimant(slot, id, reviewOnly) {
  if (!id) return;
  if (!reviewOnly || slot.amsActive) addContributor(slot, id);
  else if (!slot.reviewClaimants.includes(id)) slot.reviewClaimants = [...slot.reviewClaimants, id];
}

function archiveEvidence(slot, message, beat, subject) {
  const card = slot.card;
  const by = beat.fromId;
  const initialContributors = slot.contributors.size;
  const { phase, candidate, objection, verdict, reason, counterfactual } = message.ams || {};
  const seq = beat.seq;
  if (!slot.amsActive && (phase || candidate || objection || verdict || counterfactual)) {
    // Explicit AMS judging includes every claimant. Legacy, unmarked review-only
    // assignments retain their established eligibility until the protocol appears.
    slot.amsActive = true;
    for (const claimant of slot.reviewClaimants) addContributor(slot, claimant);
  }
  if (!by || beat.beatKind === 'dispatch' || message.judgeRequest) return slot.contributors.size !== initialContributors;
  if (message.authoredWork) addContributor(slot, by);
  if (candidate) {
    addContributor(slot, by);
    card.candidates = [...card.candidates, { by, summary: candidate, seq }];
    card.ideaBasinRisk = false;
    slot.submissionSeq = slot.reviewSeq = seq;
  }
  if (counterfactual) {
    card.counterfactuals++;
    slot.counterfactualSeqs = [...slot.counterfactualSeqs, seq];
  }
  const rejected = beat.beatKind === 'finding' || objection || verdict === 'REJECT';
  if (rejected) {
    const prior = card.objections.at(-1);
    const since = card.candidates.at(-1)?.seq || 0;
    card.ideaBasinRisk = Boolean(prior && prior.seq >= since);
    card.objections = [...card.objections, { by, reason: objection || reason || (verdict === 'REJECT' ? 'REJECT' : subject.text), seq }];
  }
  return Boolean(candidate || counterfactual || rejected || slot.contributors.size !== initialContributors);
}

// The bird that asked for the work answers its own assignment with a verdict once the work is
// delivered ("VERDICT: ACCEPT — re-run and verified by @nettle"). It did not do the work, so that is a
// verdict on the card: before the delivery it is only a remark on the plan.
const requesterVerdict = (slot, { message, beat, parentSeq, ownReviewReply }) => Boolean(ownReviewReply && message.ams?.verdict
  && !message.judgeRequest && beat.fromId && parentSeq && parentSeq === slot.origin && slot.submissionSeq > parentSeq
  && slot.card.ownerId && !slot.contributors.has(beat.fromId) && slot.card.lane === 'review' && slot.card.waitingOn === 'review');

// The phase a message is tagged with: "[phase: explore]" among the tags it opens with ("[task: …] [phase: explore] …").
// The same words in running text are talk about a phase (the lead's #38199 described this rule and
// was read as an explore request).
const openingPhase = message => {
  const tags = /^(?:\s*\[[^\]\n]*\])+/.exec(String(message.text || ''))?.[0] || '';
  return /\[phase:\s*(explore|prove|build|judge|backtrack)\]/i.exec(tags)?.[1].toLowerCase() || null;
};

// A hand-in that asks for a judge in so many words, in its first line or in the sentence line that names the head.
const ASKS_JUDGE = /\bfor (?:judging|review|a verdict)\b|\bto judge\b/i;
const asksForJudge = message => {
  const text = String(message.text || '').replace(/[`*]/g, '');
  const at = message.headAt ?? 0;
  const to = text.indexOf('\n', at);
  return ASKS_JUDGE.test(text.trimStart().split('\n', 1)[0]) || ASKS_JUDGE.test(text.slice(text.lastIndexOf('\n', at) + 1, to < 0 ? text.length : to));
};

const invitedJudges = (slot, byHead, floated) =>
  (byHead || floated) && (!slot.judgeIds || slot.autoReview || slot.citedSeat) ? null : slot.judgeIds ?? slot.submissionReviewers;

function applyBoardMove(slot, record, subject) {
  const { message, beat, parentSeq, reviewOnlyClaim, parentKind } = record;
  const card = slot.card;
  const kind = beat.beatKind;
  const note = kind === 'counterfactual' || (kind === 'sync' && message.ams?.phase);
  const submission = kind === 'candidate' || kind === 'handoff';
  if ((!lanes[kind] && !note) || card.lane === 'cancelled' || beat.seq <= card.updatedSeq) return null;
  // The round the card is in: the phase of the latest request or phase note on it, and who asked.
  const round = openingPhase(message);
  if (round && (kind === 'dispatch' || kind === 'sync')) { slot.roundPhase = round; slot.roundBy = beat.fromId; }
  if (kind === 'dispatch' && card.lane !== 'todo') return null;
  // (R4: the pass's nudge to resume joins its card and changes nothing on it.)
  if (resumeNudge(message)) return null;
  if (card.lane === 'done' && message.judgeRequest && beat.toIds.length && beat.toIds.every(id => slot.contributors.has(id))) return null;
  if (kind === 'help' && card.lane !== 'todo' && card.lane !== 'doing') return null;
  // R4: Starling's invitation is for one head, while that head still waits for its verdict, and
  // never to a bird that worked on the card.
  if (message.reviewRequest) {
    if (card.lane !== 'review' || card.waitingOn === 'merge' || !beat.toIds.length || beat.toIds.some(id => slot.contributors.has(id))
      || (message.reviewRequest.head && card.head && !sameHead(message.reviewRequest.head, card.head))) return null;
  }
  // R4: a verdict that names this card's submitted head judges this card, whatever message it
  // answers and on whatever thread; only a bird that did not work on the card can give it.
  const byHead = Boolean(beat.fromId) && !slot.contributors.has(beat.fromId) && namesHead(slot, message);
  // A review may be requested against the original assignment or the current revision.
  if (message.judgeRequest && (message.hasReplyTo || message.hasReplyToLocal) && !seatsJudge(slot, message, beat)) {
    if (!parentSeq || (parentKind !== 'dispatch' && parentSeq < slot.submissionSeq)) return null;
  }
  // A stale or declined invitation grants neither review authority nor the right to reassign it.
  // (A judge item no card owns is not an invitation to another card: its verdict is placed like a floating one.)
  const floated = Boolean(record.unowned && message.ams?.verdict && parentSeq > slot.reviewSeq);
  if (!byHead && !floated && parentKind === 'judge' && (message.judgeRequest || message.ams?.verdict) && parentSeq !== slot.reviewSeq) return null;
  const reviewsSubmission = parentSeq === slot.submissionSeq && slot.judgeIds?.includes(beat.fromId);
  if (!byHead && !requesterVerdict(slot, record) && parentSeq && ((kind === 'verified' && parentSeq < slot.reviewSeq && !reviewsSubmission) ||
      (kind === 'finding' && parentSeq < slot.submissionSeq))) return null;
  if (kind === 'verified' && (!beat.fromId || (card.verifiedBy === 'room' && beat.fromId === card.ownerId))) return null;
  if ((note || kind === 'candidate') && !beat.fromId) return null;
  // Judges a person chose stay the only judges; an invitation Starling made on its own does not
  // shut out another outside bird that names the head.
  // Nor does the audience of the hand-in shut out a bird that was asked for this verdict by a judge
  // request no card owns (the lead's judge task, a judge item of main's utilization pass): linden's essay
  // went to its lead, nettle and maple were each asked to judge it, and neither ACCEPT counted (another swarm, #36935, #37000).
  // (R12: nor does a judge seated by a request that only cites the hand-in. On main that request is a card of its
  // own or none, so a bird another judge request asked still decided this card: the rule of #37000 above.)
  const invited = invitedJudges(slot, byHead, floated);
  const restrictedVerdict = kind === 'verified' || (message.ams?.verdict === 'REJECT' && (slot.judgeIds || card.lane === 'done'));
  if (restrictedVerdict && invited && !invited.includes(beat.fromId)) {
    if (message.authoredWork) addContributor(slot, beat.fromId);
    return null;
  }
  if (archiveEvidence(slot, message, beat, subject)) card.updatedSeq = beat.seq;
  if (card.lane === 'done' && (message.ams?.candidate || message.authoredWork || slot.contributors.has(card.judgedBy))) {
    card.lane = 'review';
    card.badge = badges.handoff;
    card.waitingOn = 'review';
    card.awaitingId = card.reviewerId = null;
    card.verifiedBy = card.judgedBy = null;
    card.updatedSeq = slot.submissionSeq = slot.reviewSeq = beat.seq;
    card.progress = cardProgress(card);
  }
  if (note) {
    card.updatedSeq = beat.seq;
    return card.lane;
  }
  // Work asked of birds outside this swarm is done there, out of this journal. A VERDICT: ACCEPT
  // that answers the request itself closes the card, verified by its author; it never makes
  // that judge the card's implementer (lead #10883).
  if (kind === 'verified' && card.outsideTo?.length && !card.ownerId) {
    // A verdict that does not answer the request cannot say whose delivery it judged.
    if (message.ams?.verdict !== 'ACCEPT' || !beat.fromId || parentSeq !== slot.origin) return null;
    Object.assign(card, { lane: 'done', badge: badges.verified, waitingOn: null, awaitingId: null,
      reviewerId: beat.fromId, verifiedBy: beat.fromId, judgedBy: beat.fromId, updatedSeq: beat.seq });
    card.progress = cardProgress(card);
    return 'done';
  }
  // A standalone invitation has no known implementer. Its addressed reviewers
  // can report a verdict without turning its requester or reviewer into an owner.
  const peerReport = Boolean(beat.fromId && beat.fromId !== card.ownerId && (card.ownerId || invited?.includes(beat.fromId) || byHead));
  const selfReport = !peerReport || slot.contributors.has(beat.fromId);
  // Self-acceptance must not displace the submission an outside judge is reviewing.
  if (kind === 'verified' && message.ams?.verdict === 'ACCEPT' && slot.contributors.has(beat.fromId)) return null;
  // R4 (lead #32999): for one head, the latest verdict by a bird that did not work on the card
  // decides. An ACCEPT that names the head another bird rejected accepts it, while the owner has
  // not delivered again.
  const acceptsRejected = byHead && message.ams?.verdict === 'ACCEPT' && card.lane === 'doing' && card.waitingOn === 'rework';
  if (kind === 'verified' && peerReport) {
    if (selfReport && (card.lane === 'review' || card.lane === 'done')) return null;
    if (!selfReport && (card.lane !== 'review' || slot.needsHandoff) && !acceptsRejected) return null;
    if (acceptsRejected) slot.needsHandoff = false;
  }
  const recipient = new Set(message.deliveredTo).size === 1 ? unique(beat.toIds) : null;
  let lane = lanes[kind];
  let badge = badges[kind] || null;
  let waitingOn = null;
  let awaitingId = null;

  if (kind === 'help') {
    lane = card.lane;
    waitingOn = 'input';
    awaitingId = recipient;
  } else if (kind === 'dispatch') {
    if (recipient) card.ownerId = recipient;
    if (subject.task || subject.explicitFiles) slot.assignment = fold(subject.task) || card.id;
  } else if (kind === 'claim' || kind === 'fix' || kind === 'progress') {
    recordClaimant(slot, beat.fromId, reviewOnlyClaim);
    // Claiming a help request on assigned work does not transfer the deliverable.
    if (kind === 'claim' && card.lane === 'doing' && card.waitingOn === 'input' && card.ownerId !== beat.fromId) {
      waitingOn = 'input';
      awaitingId = beat.fromId;
      badge = badges.help;
    }
    card.ownerId ||= beat.fromId;
  } else if (submission || (kind === 'verified' && selfReport)) {
    lane = 'review';
    waitingOn = 'review';
    badge = badges.handoff;
    if (!message.judgeRequest) card.ownerId ||= beat.fromId;
    slot.reviewSeq = beat.seq;
    // Another invitation changes who reviews this revision, not which revision they review.
    if (!message.judgeRequest || !slot.submissionSeq) slot.submissionSeq = beat.seq;
    // R4: the head this delivery names is what a verdict has to name; one review per head.
    // (R12: a report on a request is no hand-in: it names no head to judge and is handed to no judge.)
    if (!record.report && !message.judgeRequest && beat.fromId && beat.fromId === card.ownerId) {
      const head = deliveredHead(message);
      if (head) { card.head = head; card.headBranch = message.headBranch || null; slot.headSeq = beat.seq; }
      // The birds the owner handed this delivery to. One of them that did not work on the card
      // has it in front of it: the review queue asks nobody else meanwhile (release #33150).
      slot.handedTo = submission ? beat.toIds.filter(id => id !== card.ownerId) : slot.handedTo;
      // R4 (lead #38199): what a bird sends back while its card is in an explore round, or marks as
      // an exploration itself, is a proposal. It waits for the lead's choice, not for a verdict; the
      // chosen one is reviewed once it is built and handed in (a later prove or build request ends the round).
      // The round ends on this card when the asker has answered the proposal and the bird then hands in a
      // new head and asks for a judge: that is built work (lead #38967). A second candidate is another proposal.
      if (submission) {
        if (slot.roundPhase === 'explore' && slot.roundAnswered > slot.proposalSeq && head && !sameHead(head, slot.proposalHead) && asksForJudge(message)) slot.roundPhase = 'build';
        card.proposal = slot.roundPhase === 'explore' || openingPhase(message) === 'explore';
        if (card.proposal) Object.assign(slot, { proposalSeq: beat.seq, proposalHead: head || null });
      }
    }
    if (submission) {
      if (message.judgeRequest) {
        slot.autoReview = Boolean(message.reviewRequest);
        slot.autoJudgeItem = Boolean(message.from === 'starling-work' && message.senderKind !== 'instance');
        // R12: the request sits on this card because it cites the card's hand-in (rule 16), not because a person
        // replied on the card. Its judge is seated; it is not the card's only judge (see `invited`).
        slot.citedSeat = Boolean(record.cited);
        slot.judgeIds = beat.toIds;
        slot.judgeAsker = beat.fromId;
        // A judge somebody asked for a proposal makes it a review, and ends the explore round on its card (osprey #38946).
        card.proposal = false;
        if (slot.roundPhase === 'explore') slot.roundPhase = 'judge';
      } else if (kind === 'candidate' || slot.submissionReviewers) slot.submissionReviewers = beat.toIds;
      if (!message.judgeRequest) addContributor(slot, beat.fromId);
      slot.needsHandoff = false;
    }
    // A resubmission may copy a coordinator. Only a new judge invitation changes a formal assignment.
    const reviewer = slot.judgeIds ? unique(slot.judgeIds) : recipient;
    card.reviewerId = reviewer === card.ownerId && !message.judgeRequest ? null : reviewer;
    awaitingId = card.reviewerId;
  } else if (kind === 'finding') {
    if (peerReport) card.reviewerId = beat.fromId;
    const reopened = card.lane === 'done';
    // A REJECT of an accepted card sends it back to its owner: by the bird that accepted it, or
    // (R4, the latest verdict decides) by any other bird that did not work on the card.
    const withdrawn = reopened && message.ams?.verdict === 'REJECT'
      && (card.judgedBy === beat.fromId || (peerReport && !slot.contributors.has(beat.fromId)));
    if (peerReport && (card.lane === 'review' || slot.needsHandoff || withdrawn)) {
      if (card.lane === 'review' || withdrawn) card.reworkCount++;
      lane = 'doing';
      waitingOn = 'rework';
      // R12: a judge sends its objection to the author. On a card nobody owns (the lead's judge request), the one
      // bird it goes to besides whoever asked for the verdict has it to fix. Unowned, the card is To do
      // "nobody assigned", and main's utilization pass gives it to the next free bird (the restart simulation,
      // our own #41787: it would have handed the author's rework to someone else).
      if (!card.ownerId) {
        const authors = beat.toIds.filter(id => id !== beat.fromId && id !== slot.judgeAsker && !slot.judgeIds?.includes(id));
        if (authors.length === 1) card.ownerId = authors[0];
      }
      awaitingId = card.ownerId;
      slot.needsHandoff = true;
      slot.reviewSeq = beat.seq;
    } else {
      waitingOn = 'review';
      awaitingId = card.reviewerId;
    }
    if (reopened) {
      slot.needsHandoff = true;
      slot.reviewSeq = beat.seq;
    }
  } else if (kind === 'verified') {
    card.reviewerId = beat.fromId;
  }

  if (!card.thread && message.displayThread && (slot.origin || subject.explicitFiles)) card.thread = message.displayThread;
  addContributor(slot, card.ownerId);
  // R12 (founder: "why noone is assigned to this?"): a card in Doing has an owner. With nobody to hold it, it is To do.
  if (lane === 'doing' && !card.ownerId) lane = 'todo';
  card.lane = lane;
  card.badge = badge;
  card.waitingOn = waitingOn;
  card.awaitingId = awaitingId;
  card.verifiedBy = lane === 'done' ? beat.fromId : null;
  card.judgedBy = card.verifiedBy;
  if (lane === 'done' || lane === 'cancelled') card.ideaBasinRisk = false;
  card.hasDeliverable ||= Boolean(subject.files.length || (kind === 'handoff' && /\b(?:artifact|deliverable)\s*:\s*[^\]\s]/i.test(subject.text)));
  if (!card.deliverable) {
    const tagged = kind === 'handoff' ? /\b(?:artifact|deliverable)\s*:\s*([^\]\r\n]+)/i.exec(subject.text)?.[1] : '';
    card.deliverable = deliverableName(subject.files, tagged);
  }
  card.updatedSeq = beat.seq;
  card.progress = cardProgress(card, kind === 'fix');
  return lane;
}

// R4: an ACCEPT can name a head before any card has it: the judge was asked through a work item
// and read the commit from the branch, and the owner's report of that head came later (release R9,
// 2026-12-06: #29909, then #29996). The delivery that then submits that head is already judged, by
// a bird that did not work on the card, in a verdict given after the card was assigned.
// A REJECT given that way counts the same (judge ibis, #32993): the latest of those verdicts
// decides, and a rejected delivery goes to its owner as rework without waiting for a judge.
function judgeEarlier(slot, early, seq) {
  const card = slot?.card;
  if (!card?.head || card.lane !== 'review' || card.waitingOn !== 'review' || slot.reviewSeq !== seq) return;
  const verdict = early.findLast(item => item.heads.some(token => sameHead(token, card.head))
    && !slot.contributors.has(item.by) && item.by !== card.ownerId && slot.origin > 0 && item.seq > slot.origin);
  if (!verdict) return;
  if (verdict.verdict === 'REJECT') {
    Object.assign(card, { lane: 'doing', badge: badges.finding, waitingOn: 'rework', awaitingId: card.ownerId,
      reviewerId: verdict.by, verifiedBy: null, judgedBy: null, reworkCount: (card.reworkCount || 0) + 1 });
    card.progress = cardProgress(card);
    slot.needsHandoff = true;
    return;
  }
  Object.assign(card, { lane: 'done', badge: badges.verified, waitingOn: null, awaitingId: null,
    reviewerId: verdict.by, verifiedBy: verdict.by, judgedBy: verdict.by });
  card.progress = cardProgress(card);
  Object.assign(slot, { acceptedSeq: verdict.seq, acceptedHeads: verdict.heads });
}

// R12: "Noted: … I will …" answers a request. Whatever commit it names further down ("status: the flag is on
// bird/x c39e618, 51 tests pass") is told along the way and handed in nowhere: not when the message opens
// with the acknowledgement and no sentence of it hands anything in by name.
const ACKNOWLEDGES = /^(?:noted|ack(?:nowledged)?|understood|got it|ok(?:ay)?|will do|on it|roger|received|taken)\b/i;
const HANDS_IN_BY_NAME = /\bfor (?:judging|review|a verdict|merge)\b|\b(?:re)?submi(?:t|ssion)|\bhand(?:ed|ing|s)?[- ]?(?:it |this )?in\b|\bcandidate\b/i;
const acknowledges = (text, idByHandle = null) => {
  const prose = stripLeadAddress(text, idByHandle);
  return ACKNOWLEDGES.test(prose) && !HANDS_IN_BY_NAME.test(prose);
};

const COMPLETION_REPORT = /\b(?:built|done|delivered|ready|landed|pushed|shipped|committed|finished|completed?|added|written|fixed|patched|resolved|implemented)\b/i;
const RESUMING_NOTE = /\bresum(?:e|es|ed|ing)\b/i;

// An interim test report in an AMS review is an update. Keep the raw classifier
// independent of board history; live and replay both render this card's result.
function boardOutcome(slot, record, subject, ctx = {}) {
  const { message, beat } = record;
  const { card } = slot;
  // The integrator can assign work and ask the authors to cross-check each other's slices.
  // Those exchanges do not transfer ownership or deliver the combined work to its requester.
  const integrator = card.replay?.integratorId;
  if (integrator && beat.seq > slot.origin && !message.judgeRequest && !message.ams?.verdict) {
    if (beat.fromId === integrator && (beat.beatKind === 'dispatch'
      || (beat.toIds.length && beat.toIds.every(id => slot.contributors.has(id))))) return null;
    if (beat.fromId !== integrator && slot.contributors.has(beat.fromId)) return null;
  }
  // A "Resume active slice" nudge is a reminder to the card's owner: it is filed under the card and moves nothing.
  if (ctx.judgeItems?.get(beat.seq)?.kind === 'resume') return null;
  // R12 (rule 25): an acknowledgement moves nothing on the card of the lead's request to one bird, unless it
  // explicitly says the bird is taking/starting the work (`message.takes`). (A verdict opening with "Noted" is settled apart.)
  if (slot.ask && !message.takes && acknowledges(message.text)) return null;
  // "SUPERSEDED: accepted by @nettle on #34194 …; no action needed" in answer to Starling's judge item or reminder
  // withdraws that item. An accepted card is not cancelled by it (a finished swarm of ours: two cards Done on
  // main read "Cancelled"). Whether the card is accepted is known when its rounds are closed, so the
  // withdrawal is kept for then (withdrawItems): a card still open is cancelled by it, as before.
  if (beat.beatKind === 'cancelled' && ctx.judgeItems?.has(record.parentSeq)) {
    slot.itemWithdrawn = beat.seq;
    return null;
  }
  // The owner's answer to that reminder, on a card that already waits for its invited judge, restates what is
  // under review. The review in progress stands: the judge's verdict on it is not made stale by the reminder.
  if (beat.beatKind === 'candidate' && ctx.judgeItems?.get(record.parentSeq)?.kind === 'resume' && card.lane === 'review'
    && slot.judgeIds?.length && beat.fromId === card.ownerId) return null;
  // R12: the owner's own note on its accepted card is no objection (#33444: "on the old file the new tests
  // fail"). Done reopens on a new submission, or on a finding from someone else.
  if (beat.beatKind === 'finding' && card.lane === 'done' && beat.fromId && beat.fromId === card.ownerId
    && message.intent !== 'request' && !message.ams?.verdict && !message.ams?.objection) return null;
  // The lead's order that opened this card is a dispatch to its bird, however its prose reads.
  if (slot.ask && slot.origin === beat.seq && beat.beatKind !== 'dispatch') {
    const lane = applyBoardMove(slot, { ...record, beat: { ...beat, beatKind: 'dispatch' } }, subject);
    return lane ? { cardId: card.id, targetLane: lane } : null;
  }
  if (isResubmission(slot, record, ctx)) {
    const lane = applyBoardMove(slot, { ...record, beat: { ...beat, beatKind: 'handoff' } }, subject);
    if (!lane) return null;
    if (card.replay?.report) delete card.replay.report;
    return { cardId: card.id, targetLane: lane };
  }
  // R12: the bird a request went to reports back. Whatever the report says ("one blocker", "the suite fails
  // outside staging"), it is that bird's delivery, and the card waits for whoever asked. While a third
  // reviewer has it, a report to the requester changes nothing.
  // R12 (lead #40528, heron #40512: a newcomer's swarm ended with 0 of 0). The same in plain words: the bird a
  // request went to replies to it ("Done. node --test: …", "Added multiply and its test") or reports it built
  // citing `#N`. That is its report, not the end of the card: only a question is answered by its answer.
  const asked = slot.ask ? beat.fromId === slot.ask.to : Boolean(beat.fromId && beat.fromId === card.ownerId && record.parentKind === 'dispatch' && !card.replay?.backlog);
  const plainReport = asked && beat.beatKind === 'sync' && record.parentSeq === slot.origin && !card.replay?.question
    && message.intent !== 'request' && !message.shared && !message.declines && !/\?\s*$/.test(String(message.text || '').trim())
    && (() => {
      const prose = message.prose ?? authoredProse(message.text);
      return !HELD_BACK.test(prose) && !RESUMING_NOTE.test(prose) && !acknowledges(message.text)
        && (Boolean(message.hasReplyTo || message.hasReplyToLocal) || COMPLETION_REPORT.test(prose));
    })();
  if (asked && ((slot.ask && ['finding', 'verified'].includes(beat.beatKind)) || plainReport) && !message.ams?.verdict && isOpen(card)) {
    const asker = slot.ask?.by ?? null;
    // (Nor while a commit handed in on the card waits for its verdict: ibis #40792, a report had taken such a
    // card from its judge and read "Reported · waiting for @lead".)
    if (card.lane === 'review' && (card.head || (card.reviewerId && card.reviewerId !== asker))) return null;
    const lane = applyBoardMove(slot, { ...record, report: true, beat: { ...beat, beatKind: 'handoff' } }, subject);
    if (!lane) return null;
    card.reviewerId = card.awaitingId = asker;
    // (R4: the owner's own report of an open issue keeps its "!"; the card waits, nothing is blocked.)
    if (beat.beatKind === 'finding') card.badge = badges.finding;
    // A report is not a hand-in: it waits for the one who asked to read it. Nothing in it is a candidate for
    // an outside judge (kite #36087: "there is nothing to judge"), so the utilization pass leaves it alone.
    if (card.replay) card.replay.report = beat.seq;
    return { cardId: card.id, targetLane: lane };
  }
  if (beat.beatKind === 'verified' && message.ams?.verdict !== 'ACCEPT' &&
      (slot.amsActive || slot.judgeIds || message.ams?.phase)) {
    if (message.ams?.phase) applyBoardMove(slot, { ...record, beat: { ...beat, beatKind: 'sync' } }, subject);
    return { cardId: slot.card.id, beatKind: 'sync', label: labels.sync };
  }
  const wasDone = card.lane === 'done';
  const targetLane = applyBoardMove(slot, record, subject);
  // The heads the accepting verdict names on its own line: the review queue asks for no merge of a head it did
  // not name. And the head the card had when it was accepted: a later hand-in of another head is a new round.
  if (targetLane === 'done' && message.ams?.verdict === 'ACCEPT') {
    Object.assign(slot, { acceptedSeq: beat.seq, acceptedHeads: verdictHeads(message) });
    (slot.accepts ??= new Map()).set(beat.seq, { head: slot.card.head || null, named: slot.acceptedHeads });
  }
  // Something was handed in after the report (HANDOFF:, CANDIDATE:): the card is a review like any other.
  if (targetLane && (['handoff', 'candidate'].includes(beat.beatKind) || message.judgeRequest) && card.replay?.report) delete card.replay.report;
  return targetLane ? { cardId: slot.card.id, targetLane } : null;
}

const speakerGlyph = { help: 'chat', claim: 'chat', handoff: 'chat', finding: 'search',
  fix: 'code', verified: 'test', dispatch: 'chat', sync: 'chat', candidate: 'chat', counterfactual: 'test', progress: 'code' };

function activeAgentsAt(beat, cards) {
  const agents = new Map();
  function set(id, state, glyph, card) {
    agents.set(id, { id, state, glyph, activeCardId: card?.id ?? null, progress: card?.progress ?? 0 });
  }
  for (const card of cards) {
    if (card.lane === 'doing' && card.ownerId && !agents.has(card.ownerId)) {
      set(card.ownerId, card.badge === '?' ? 'blocked' : 'active', 'code', card);
    }
  }
  for (const card of cards) {
    if (card.lane === 'review' && card.reviewerId && agents.get(card.reviewerId)?.glyph !== 'search') {
      set(card.reviewerId, 'active', 'search', card);
    }
  }
  if (beat.fromId) {
    const duty = agents.get(beat.fromId);
    const card = cards.find(c => c.id === beat.cardId) || cards.find(c => c.id === duty?.activeCardId);
    const reviewing = card?.lane === 'review' && card.reviewerId === beat.fromId;
    set(beat.fromId, beat.beatKind === 'help' ? 'blocked' : 'active',
      reviewing ? 'search' : speakerGlyph[beat.beatKind], card);
  }
  return [...agents.values()];
}

function canRouteReport(message, kind, parentSeq, audience) {
  // A shared FINDING/GUESS rides on its thread's card (card.findings); it is never a move on one.
  if (message.shared) return false;
  if ((kind !== 'verified' && kind !== 'finding') || (!message.hasReplyTo && !message.hasReplyToLocal)) return true;
  return Boolean(parentSeq && (!audience || (message.senderKind === 'instance' && audience.includes(message.from))));
}

// R4: the cards a verdict judges without help from a reply link. First, every card whose submitted
// head the verdict line names (first-named first). Otherwise, for a verdict that replies to nothing:
// the one card in Review that invited this bird, or, on a thread several cards share, the one card
// of that thread that waits in Review.
function headTargets(slots, record) {
  const { message, beat } = record;
  if (!message.ams?.verdict || !beat.fromId) return [];
  const heads = verdictHeads(message);
  if (!heads.length && !verdictCards(message).length) return [];
  const rank = slot => { const at = heads.findIndex(token => sameHead(token, slot.card.head)); return at < 0 ? heads.length : at; };
  return slots.filter(slot => slot.card.lane !== 'cancelled' && (!slot.origin || slot.origin <= beat.seq)
    && !slot.contributors.has(beat.fromId) && namesHead(slot, message)).sort((a, b) => rank(a) - rank(b));
}
function judgeTargets(slots, record) {
  const { message, beat } = record;
  if (!message.judgeRequest || message.reviewRequest || !beat.toIds.length || !judgedHeads(message).length) return [];
  const rank = slot => judgedHeads(message).findIndex(token => sameHead(token, slot.card.head));
  return slots.filter(slot => seatsJudge(slot, message, beat)).sort((a, b) => rank(a) - rank(b));
}
// A verdict that answers a message this swarm cannot see (a note to a bird of another swarm, an id
// outside the bridge's window) has no parent to follow: it is read like one that replies to nothing.
// So is one that answers a judge item no card owns (`record.unowned`, set in the replay): a work
// item that asked for a verdict and named no head (another swarm, #32369).
const unanchoredVerdict = ({ message, beat, parentSeq, unowned }) => Boolean(message.ams?.verdict && beat.fromId && (!parentSeq || unowned)
  && (message.hasReplyTo || message.hasReplyToLocal));
// A verdict with no head on its line and no parent this swarm can follow is "floating": the one card
// it can only mean (target), or the cards it could mean when that is in doubt. In doubt it judges
// nothing (judge merl, #28645):
//   - the cards that wait for a verdict are counted across every owner, the author's own included,
//     before the author's card is set aside: two waiting cards on a thread are two candidates;
//   - an invitation counts only on the thread the verdict was posted on;
//   - a verdict line that names some other head is about that head, not about a card found by thread.
function floatingVerdict(slots, record) {
  const { message, beat } = record;
  const none = { target: null, doubt: [] };
  if (!message.ams?.verdict || !beat.fromId) return none;
  const unanchored = unanchoredVerdict(record);
  if ((message.hasReplyTo || message.hasReplyToLocal) && !unanchored) return none;
  const thread = message.displayThread;
  // An unowned judge item is about what waited when it was sent, never about a later delivery.
  const waiting = slots.filter(slot => slot.card.lane === 'review' && slot.card.waitingOn === 'review' && slot.card.ownerId
    && (!slot.origin || slot.origin <= beat.seq) && !(record.unowned && slot.reviewSeq > record.parentSeq));
  const scope = thread ? waiting.filter(slot => slot.card.thread === thread) : waiting;
  const otherHead = verdictHeads(message).length > 0;
  const can = slot => !slot.contributors.has(beat.fromId) && !(otherHead && slot.card.head);
  const invited = scope.filter(slot => can(slot) && slot.judgeIds?.includes(beat.fromId));
  if (invited.length === 1) return { target: invited[0], doubt: [] };
  if (invited.length > 1) return { target: null, doubt: invited };
  if (!thread || !scope.length) return none;
  if (scope.length > 1) return { target: null, doubt: scope.filter(can) };
  const shared = slots.filter(slot => slot.card.thread === thread && slot.card.lane !== 'cancelled').length > 1;
  return can(scope[0]) && (unanchored || shared) ? { target: scope[0], doubt: [] } : none;
}
function verdictTargets(slots, record) {
  const named = headTargets(slots, record);
  if (named.length) return named;
  const { target } = floatingVerdict(slots, record);
  return target ? [target] : [];
}
const verdictDoubt = (slots, record) => (headTargets(slots, record).length ? [] : floatingVerdict(slots, record).doubt);
/** The task inside Starling's "Backlog assignment" message, without the control tag, the requester line and the closing instructions. */
function backlogTask(text) {
  const head = /^\s*\[starling-work:[^\]]+\]\s*Backlog assignment\b\s*/.exec(String(text || ''));
  if (!head) return '';
  const task = String(text).slice(head[0].length)
    .replace(/^(?:Requested by @\S+ in swarm [^\s.]+\.|Swarm [^\s.]+\.)\s*/, '')
    .replace(/\s*Keep the work within the request's file ownership[\s\S]*$/, '').trim();
  // A review assignment (the utilization pass's judge item, or its nudge to the reviewer) is not a task with a card
  // of its own: its card is the one under review. Made into a card, it was handed out for review itself (#34343).
  if (/^(?:\[phase:\s*judge\]|Complete independent Judge review for\b)/i.test(task)) return '';
  return /\[task\s*:\s*([^\]\n]+)\]/i.exec(task)?.[1]?.trim() || task;
}

const resumeNudge = message => message.from === 'starling-work' && message.senderKind !== 'instance'
  && /^\s*\[starling-work:[^\]]+\]\s*Backlog assignment\b[\s\S]{0,200}?^Resume active slice\b/im.test(String(message.text || ''));

// R12 (rule 16): the lead's judge request names the hand-in it sends to the judge ("dipper #36385") without
// replying to it, and may name another file. It is that hand-in's review: it belongs to the card the hand-in
// is on, not to a card of its own that the task's card then waits beside for ever.
function citedHandIn({ message, beat, parentSeq }, linked, senders) {
  if (!message.judgeRequest || parentSeq || !message.displayThread) return null;
  for (const [, id] of String(message.text || '').matchAll(/#(\d{3,})\b/g)) {
    const seq = Number(id), slot = linked.get(seq), by = senders.get(seq);
    if (slot && by && by !== beat.fromId && !beat.toIds.includes(by) && slot.card.ownerId === by
      && slot.card.thread === message.displayThread) return slot;
  }
  return null;
}

// An explicit combined assignment has one integrator. Assigning an implementation slice
// makes its recipient a contributor to that assignment, not to every card on the thread.
function assignmentText(message) {
  const prose = message.prose ?? authoredProse(message.text);
  return stripLeadAddress(prose) || taskTag(prose);
}

function assignmentRole(prose) {
  const line = /(?:^|[.!?\n])\s*Role:\s*([^\n]+)/i.exec(prose)?.[1] || '';
  return line.split(/\s+(?:outcome|first|priority|ask|who knows|report(?: as)?|not yours)\s*:/i, 1)[0];
}
const BUILDER_ROLE = /\b(?:builder|implementer|writer|author|coder|developer|owner|owns|implements?|builds?|writes?|edits?|patches?|fixes?)\b/i;
const REVIEWER_ROLE = /\b(?:non[- ]?(?:author|writer)|read[- ]only|review[- ]only|reviewer|auditor)\b/i;
function reviewerRole(role) {
  const text = String(role || '').trim();
  if (!text) return false;
  // Strip explicit negations of authoring so "non-author reviewer" or "do not edit" stays eligible.
  const authorCheck = text
    .replace(/\bnon[- ]?(?:author|writer|builder|implementer|owner)\b/gi, ' ')
    .replace(/\b(?:not|never|no)\s+(?:(?:a|an|the|any)\s+)?(?:author|writer|builder|implementer|owner|edits?|writes?|patches?|fixes?|code\s+changes?)\b/gi, ' ')
    .replace(/\bdo(?:es)?\s+not\s+(?:author|write|build|implement|edit|patch|fix|own)\b/gi, ' ');
  if (BUILDER_ROLE.test(authorCheck)) return false;
  // Strip negated reviewer markers ("not a reviewer", "non-reviewer", "not read-only") and handoff
  // or counterpart mentions ("hand off to reviewer", "send to auditor", "for the reviewer").
  const roleCheck = text
    .replace(/\bnon[- ]?(?:reviewer|auditor)\b/gi, ' ')
    .replace(/\b(?:not|no|never)\s+(?:(?:a|an|the)\s+)?(?:(?:read[- ]only|review[- ]only)\s+)?(?:read[- ]only|review[- ]only|reviewer|auditor)\b/gi, ' ')
    .replace(/\b(?:hand(?:s|ed|ing)?(?:\s+off)?|pass(?:es|ed|ing)?|send(?:s|ing)?|sent|route(?:s|d|ing)?|forward(?:s|ed|ing)?|submit(?:s|ted|ting)?|deliver(?:s|ed|ing)?|escalat(?:e|es|ed|ing)|ping(?:s|ed|ing)?|report(?:s|ed|ing)?|reply(?:ing)?|ask(?:s|ed|ing)?|defer(?:s|red|ring)?|wait(?:s|ed|ing)?|paired|checked|reviewed|audited|approved|verified|for|to|by|with|from|after|before|until|once)\s+(?:(?:off|it|this|back|over|on|in|up)\s+)*(?:(?:a|an|the|your|its|our|independent|outside|external|separate|human)\s+)*(?:non[- ]?(?:author|writer)\s+)?(?:reviewer|auditor|non[- ]?(?:author|writer))s?\b/gi, ' ');
  return REVIEWER_ROLE.test(roleCheck);
}

function trackDelegation(slots, { message, beat }, subject) {
  if (beat.beatKind !== 'dispatch' || message.intent !== 'request' || !message.displayThread
    || !beat.fromId || !beat.toIds.length || message.judgeRequest) return;
  const root = unique(slots.filter(slot => slot.card.replay?.integratorId === beat.fromId
    && slot.card.thread === message.displayThread && slot.origin < beat.seq && !slot.movedOn
    && (['todo', 'doing'].includes(slot.card.lane) || (slot.card.lane === 'review' && slot.card.waitingOn === 'review'
      && subject.pathKeys.some(key => slot.pathKeys.includes(key))))));
  if (!root) return;
  const prose = assignmentText(message);
  const role = assignmentRole(prose);
  const implementsWork = /(?:^|[.!?\n])\s*(?:(?:outcome|first):\s*)?(?:please\s+)?(?:implement|build|write|edit|patch|fix|add|own|update)\b/i.test(prose);
  if (reviewOnlyRequest(prose) || (!implementsWork && !/\b(?:builder|implementer|writer|author|owns)\b/i.test(role))) return;
  // In a group brief the same request may also address a named read-only reviewer.
  // A later reference to someone's feedback or tests cannot rewrite their assignment.
  const roles = role.startsWith('@') ? new Map() : null;
  if (roles) {
    for (const [, name, text] of role.matchAll(/@([\w-]+)([^@]*)/g)) {
      const key = fold(name);
      if (!roles.has(key)) roles.set(key, text.split(/[.!?]/, 1)[0]);
    }
  }
  for (const id of beat.toIds) {
    const part = roles ? roles.get(fold(id.split('/').pop())) : role.split('.', 1)[0];
    if (!reviewerRole(part)) addContributor(root, id);
  }
}

function matchOrPost(slots, record, subject, parent, ctx = {}) {
  trackDelegation(slots, record, subject);
  const reviewed = reviewedSlot(slots, record, parent, ctx);
  if (reviewed !== undefined) return reviewed;
  if (ctx.cited) return ctx.cited;
  if (record.ownReviewReply) {
    if (!parent || (record.message.displayThread && parent.card.thread && record.message.displayThread !== parent.card.thread)
      || (subject.explicitFiles && !subject.pathKeys.every(key => parent.pathKeys.includes(key)))) return null;
    if (record.message.judgeRequest || requesterVerdict(parent, record)) return parent;
    return parent.acceptedSeq === record.parentSeq && parent.card.lane === 'done'
      && parent.card.judgedBy === record.beat.fromId ? parent : null;
  }
  // R4: Starling's review request names its card; it never opens one.
  if (record.message.reviewRequest) return slots.find(slot => slot.card.id.split('.')[0] === record.message.reviewRequest.card) || null;
  // R4: nor does the utilization pass's nudge to resume a Doing card ('Resume active slice "<title>" (#thread)').
  // It joins the card it names, the open card of its recipient on that thread, so the owner's reply is that
  // card's delivery. As a card of its own it went to Review on the reply while the verdicts went to the
  // real card, and a judge was invited for work already accepted (another swarm, #34619).
  if (resumeNudge(record.message)) {
    const thread = record.message.displayThread || '';
    return unique(slots.filter(slot => slot.card.thread === thread && record.beat.toIds.includes(slot.card.ownerId)
      && !['done', 'cancelled'].includes(slot.card.lane) && (!slot.origin || slot.origin < record.beat.seq))) || null;
  }
  const judged = verdictTargets(slots, record)[0] || judgeTargets(slots, record)[0];
  if (judged) return judged;
  // In doubt between cards, a verdict lands on none of them (not on the nearest one by thread or file either).
  if (verdictDoubt(slots, record).length) return null;
  const ask = isLeadAsk(record, ctx);
  // R12 (ibis #40792 B: "Noted, and thank you …; keep the flag on every run" retired an open task). The lead's
  // untagged request on the thread of a task it gave that bird is a note on that task: it is filed there,
  // opens no card and replaces nothing. (A lead that tags nothing: its requests replace each other, below.)
  // Not a request that names its file: that is work of its own, with a card to find by the file (a one-word
  // polish of an accepted essay had been filed on the thread's first, answered task, "In progress" for good).
  if (ask && !taskTag(record.message.text) && !subject.explicitFiles) {
    const task = slots.filter(slot => slot.ask?.tagged && !slot.movedOn && isOpen(slot.card) && slot.origin < record.beat.seq
      && slot.ask.to === record.beat.toIds[0] && slot.card.thread === record.message.displayThread)
      .sort((a, b) => b.origin - a.origin)[0];
    if (task) return task;
  }
  // R12: the lead's next request to the same bird on the thread replaces its earlier one there, and the
  // progress card that bird opened there: the lead moved on. Marked in journal order, so nothing after
  // this request is filed under the old one; closed when the board is settled.
  if (ask) {
    for (const slot of slots) {
      const holder = slot.ask?.to || slot.progressBy;
      // Not a card with a commit handed in or a verdict on it (R4): delivered work stays open until it is judged.
      if (!slot.movedOn && slot.origin && slot.origin < record.beat.seq && holder === record.beat.toIds[0]
        && slot.card.thread === record.message.displayThread
        && !slot.card.head && !['rework', 'merge'].includes(slot.card.waitingOn)) slot.movedOn = record.beat.seq;
    }
  }
  const match = handInOnOwnCard(slots, record, parent, ctx) || findBoardCard(slots, record, subject, parent, { ...ctx, ask }) || ownSubmission(slots, record, ctx);
  if (match) return match;
  const { message, beat } = record;
  const kind = beat.beatKind;
  // R12: a bird's progress report with no card of its own to move opens one, in Doing, held by that bird.
  const progress = kind === 'progress' && !message.movesOnly && Boolean(beat.fromId && beat.fromId !== ctx.leadId && message.displayThread);
  const candidatePost = kind === 'candidate' && !message.hasReplyTo && !message.hasReplyToLocal
    && !slots.some(s => subject.files.length ? subject.pathKeys.some(k => s.pathKeys.includes(k))
      : message.displayThread && s.card.thread === message.displayThread);
  const judgePost = message.judgeRequest && !message.hasReplyTo && !message.hasReplyToLocal
    && (subject.explicitFiles ? !slots.some(s => (!s.card.thread || !message.displayThread || s.card.thread === message.displayThread)
        && subject.pathKeys.some(key => s.pathKeys.includes(key)))
      : message.displayThread && !slots.some(s => s.card.thread === message.displayThread && s.origin < beat.seq));
  const newPost = ask || progress || kind === 'help' || candidatePost || judgePost || (kind === 'handoff' && !message.judgeRequest && subject.explicitFiles)
    || (kind === 'dispatch' && (subject.task || subject.explicitFiles || (!message.hasReplyTo && message.displayThread
      && !slots.some(s => s.card.thread === message.displayThread && s.origin < beat.seq && !strangerTo(s, beat)))));
  if (!newPost) return null;
  // Starling's own work messages. A help or takeover request already has its card (workCards): never a second
  // one from the message. The sender is known by name: in a live swarm starling-work is no bird on the stage,
  // so beat.fromId is null there and a test of fromId alone never fired (R8; another swarm showed a card whose
  // face was "[starling-work:9d2d…"). A backlog assignment has no other card: it keeps this one, named by
  // the task and not by the envelope Starling put around it.
  const own = message.from === 'starling-work' || /(^|\/)starling-work$/.test(String(beat.fromId || ''));
  const backlog = own ? backlogTask(message.text) : '';
  if (own && !backlog) return null;
  const description = backlog || subject.task || (progress ? progressTask(message.text) : '') || (ask ? askTask(message.text) : '')
    || message.ams?.candidate || subject.text.replace(/^\s*(?:open help request(?:\s*\[[^\]]+\])?|handoff)\s*:\s*/i, '');
  // The envelope names ./starling in its closing line: that is no deliverable of the task.
  // A progress report names what was touched along the way: none of it is this card's deliverable.
  const card = makeCard('post-' + beat.seq, description, backlog ? artifactPaths(backlog) : progress ? [] : subject.files, message.displayThread, null);
  if (kind === 'dispatch' && message.intent === 'request' && !message.judgeRequest && beat.toIds.length === 1
    && (beat.fromId === ctx.leadId || message.senderKind === 'external')) {
    const prose = assignmentText(message);
    if (!reviewOnlyRequest(prose) && (/\bintegrator\b/i.test(assignmentRole(prose).split('.', 1)[0])
      || /\b(?:integrated|combined) (?:implementation|delivery|solution|patch)\b/i.test(prose))) card.replay.integratorId = beat.toIds[0];
  }
  if (ask) card.replay.ask = { by: beat.fromId, to: beat.toIds[0], ...(taskTag(message.text) ? { tagged: true } : {}) };
  // R12 (#40528): a question is answered by its answer; anything else asked for is work (boardOutcome).
  if ((ask || kind === 'dispatch') && pureQuestion(message.text)) card.replay.question = true;
  if (progress) card.replay.progressBy = beat.fromId;
  if (backlog) card.replay.backlog = true;
  // A request that only went to birds outside this swarm: the card waits on them, by name.
  if (record.outsideTo?.length && !beat.toIds.length) Object.assign(card, { outsideTo: record.outsideTo, requestedBy: beat.fromId });
  // R12 (kite #36544): the lead's note to several birds of the swarm has no single owner, and is not unowned
  // work either: those birds have it. The card says who.
  if (kind === 'dispatch' && !message.judgeRequest && ctx.leadId && beat.fromId === ctx.leadId && beat.toIds.length > 1) card.sentTo = [...beat.toIds];
  const slot = boardSlot(card);
  slots.push(slot);
  return slot;
}

// A published card contains its current state. Rebuild from its definition so a
// late owner, review, retirement or deliverable cannot leak into earlier frames.
function initialSlot(source) {
  const { id, title, thread, tag, replay } = source;
  const posted = /^post-\d+(?:\.|$)/.test(id);
  const ownerId = replay ? replay.initialOwnerId : posted ? null : source.ownerId;
  const hasDeliverable = replay?.initialHasDeliverable ?? (!posted && (source.hasDeliverable ?? id.includes('.')));
  const card = { id, title, thread, tag, lane: 'todo', ownerId: ownerId || null, reviewerId: null, badge: null,
    waitingOn: null, awaitingId: null, reworkCount: 0, hasDeliverable, verifiedBy: null, updatedSeq: 0 };
  // Who an outside request went to is part of the card's definition, set when it was posted.
  if (posted && Array.isArray(source.outsideTo) && source.outsideTo.length) Object.assign(card, { outsideTo: [...source.outsideTo], requestedBy: source.requestedBy || null });
  if (posted && Array.isArray(source.sentTo) && source.sentTo.length) card.sentTo = [...source.sentTo];
  card.progress = cardProgress(card);
  if (replay) card.replay = structuredClone(replay);
  return boardSlot(card, { historical: true });
}

function applyCheckpoint(slot, point, live) {
  const card = slot.card;
  if (card.lane === 'cancelled') return;
  const claimedBy = live && point.claimedBy;
  const assisting = claimedBy && card.lane === 'doing' && card.ownerId && card.ownerId !== claimedBy;
  let lane = point.lane;
  if (point.waitingOn === 'input') {
    if (card.lane !== 'todo' && card.lane !== 'doing') return;
    lane = claimedBy || card.lane === 'doing' ? 'doing' : 'todo';
  }
  card.lane = lane;
  card.badge = claimedBy && !assisting ? null : point.badge;
  if ('ownerId' in point) card.ownerId = point.ownerId;
  if (claimedBy) card.ownerId ||= claimedBy;
  // R12: a card in Doing has an owner. A row the room calls in progress with nobody named is To do.
  if (card.lane === 'doing' && !card.ownerId) card.lane = 'todo';
  addContributor(slot, card.ownerId);
  recordClaimant(slot, claimedBy, point.reviewOnlyClaim);
  if ('reviewerId' in point) card.reviewerId = point.reviewerId;
  card.waitingOn = claimedBy && !assisting ? null : point.waitingOn ?? (lane === 'review' ? 'review' : null);
  card.awaitingId = assisting ? claimedBy : card.waitingOn ? point.awaitingId || null : null;
  // A dated room confirmation can corroborate an independently observed verdict.
  if (lane !== 'done') card.judgedBy = null;
  if (lane === 'done' && point.judgedBy) card.judgedBy = point.judgedBy;
  if (point.retiredAs) card.retiredAs = point.retiredAs;
  if (point.mergedInto) card.mergedInto = point.mergedInto;
  if (point.coveredBy) { card.coveredBy = point.coveredBy; card.coveredHead = point.coveredHead || null; }
  if (point.acceptedBy) card.acceptedBy = point.acceptedBy;
  else if (card.acceptedBy) delete card.acceptedBy;
  // A merge receipt closes the card for the head that is in main; any later move takes it off.
  if (lane === 'done' && point.mergedHead) Object.assign(card, { mergedHead: point.mergedHead, mergeApprovedBy: point.mergeApprovedBy || null });
  else if (card.mergedHead) { delete card.mergedHead; delete card.mergeApprovedBy; }
  card.verifiedBy = lane === 'done' ? card.judgedBy || 'room' : null;
  if (lane === 'done' || lane === 'cancelled') card.ideaBasinRisk = false;
  card.hasDeliverable ||= Boolean(point.hasDeliverable);
  card.updatedSeq = point.seq;
  card.progress = cardProgress(card, point.fixed);
  if (point.waitingOn !== 'input') {
    if (lane !== 'done') slot.submissionSeq = slot.reviewSeq = point.seq;
    slot.needsHandoff = false;
  }
}

// A request's answers: its reply chain, plus its recipients' later messages on its
// thread until another task or review round starts there.
function requestAnswers(records, origin, slot = null, linked = null) {
  const thread = origin.message.displayThread;
  const recipients = new Set(origin.beat.toIds);
  const task = fold((origin.subject ??= boardSubject(origin)).task);
  const chain = new Set([origin.beat.seq]);
  const answers = [];
  let scoped = Boolean(thread);
  for (const record of records) {
    const { seq, fromId, beatKind } = record.beat;
    if (seq <= origin.beat.seq) continue;
    // A finding shared on the thread is not the assignee's answer to the request.
    if (record.message.shared) continue;
    const onThread = scoped && record.message.displayThread === thread;
    // The requester's follow-up request on this same card is another turn of its round.
    if (slot && linked?.get(seq) === slot && fromId === origin.beat.fromId && (beatKind === 'dispatch' || record.message.judgeRequest)) {
      chain.add(seq);
      continue;
    }
    if (onThread && !chain.has(record.parentSeq) && (beatKind === 'dispatch' || record.message.judgeRequest)
      && (!task || fold((record.subject ??= boardSubject(record)).task) !== task)) scoped = false;
    if (chain.has(record.parentSeq) || (scoped && onThread && recipients.has(fromId))) {
      chain.add(seq);
      answers.push(record);
    }
  }
  return answers;
}

// A message card is open work only until its request is answered. An answer cited by
// one Work row's State merges the card into that row; otherwise only an independent
// VERDICT: ACCEPT closes it as Done. A REJECT, claim, ACK or report leaves it open.
// Each closure is a checkpoint, so a replay of the published board reaches the same lane.
// A withdrawn judge item or reminder (see boardOutcome) cancels the card it was sent for, unless that card
// is accepted.
function withdrawItems(slots) {
  for (const slot of slots) {
    const { card } = slot;
    if (!slot.itemWithdrawn || card.lane === 'done' || card.lane === 'cancelled') continue;
    const point = { seq: Math.max(card.updatedSeq, slot.itemWithdrawn), lane: 'cancelled', badge: null };
    card.replay.checkpoints.push(point);
    applyCheckpoint(slot, point, true);
  }
}

function settleAnsweredRequests(slots, records, linked) {
  const bySeq = new Map(records.map(record => [record.beat.seq, record]));
  const workRows = slots.filter(slot => /^(?:work|topic)-/.test(slot.card.id));
  const close = (slot, point) => {
    slot.card.replay.checkpoints.push(point);
    applyCheckpoint(slot, point, true);
  };
  // R12: a request the lead has replaced (see matchOrPost) is retired, never Done. A card that waits for a
  // third reviewer keeps waiting; a Done card stays Done.
  // Nor is one a commit was handed in on after the lead moved on (rule 17), or one that waits for rework or a merge.
  const movedOnAt = slot => !slot.movedOn || !isOpen(slot.card) || slot.card.head || ['rework', 'merge'].includes(slot.card.waitingOn)
    || (slot.card.lane === 'review' && slot.card.reviewerId && slot.card.reviewerId !== (slot.ask?.by ?? null)) ? 0 : slot.movedOn;
  for (const slot of slots) {
    const { card } = slot;
    if (!slot.origin || !card.replay) continue;
    const next = movedOnAt(slot);
    if (next) {
      close(slot, { seq: Math.max(card.updatedSeq, next), lane: 'cancelled', badge: null, retiredAs: slot.ask ? 'answered' : 'moved-on' });
      continue;
    }
    // R12 (ibis #40792 A, lead #40805): the lead's plain request does not outlive its answer. A finished swarm
    // had gained three "Not started · assigned to @judge" cards on ab97480.
    if (slot.ask && card.lane === 'todo') {
      const from = record => record.beat.seq > slot.origin && record.beat.fromId === slot.ask.to && record.beat.toIds.includes(slot.ask.by);
      // Its bird answered the one who asked, and the answer is on another card of the thread (the verdict on
      // the candidate's card): that card carries the work. Not the bird's answer to another request of the
      // lead's, which says nothing about this one (rule 17: #31878 answers #31403, not #31416).
      const elsewhere = records.find(record => from(record) && (record.message.displayThread || '') === (card.thread || '')
        && linked.get(record.beat.seq) && linked.get(record.beat.seq) !== slot && !linked.get(record.beat.seq).ask);
      if (elsewhere) {
        close(slot, { seq: Math.max(card.updatedSeq, elsewhere.beat.seq), lane: 'cancelled', badge: null, retiredAs: 'answered' });
        continue;
      }
      // Its bird never wrote on it, has answered the same asker on something later, and the board has moved on
      // by more than its window of fresh work: nobody is about to start it ("stop judging one at a time",
      // six hours in To do). Taken up later, it is a card again: the board is rebuilt from the journal.
      const since = records.find(record => from(record) && linked.get(record.beat.seq) !== slot);
      const touched = records.some(record => record.beat.seq > slot.origin && record.beat.fromId === slot.ask.to && linked.get(record.beat.seq) === slot);
      if (since && !touched && (records.at(-1)?.beat.seq ?? 0) - slot.origin > FRESH_WINDOW) {
        close(slot, { seq: card.updatedSeq, lane: 'cancelled', badge: null, retiredAs: 'not-taken' });
        continue;
      }
    }
    const origin = bySeq.get(slot.origin);
    const kind = origin?.beat.beatKind;
    if (!origin || !(kind === 'dispatch' || kind === 'help' || kind === 'handoff' || origin.message.judgeRequest)) continue;
    // A message card the replay accepted is a duplicate when one Work row cites that same
    // acceptance: the row stays the single completed card for that work.
    if (card.lane === 'done') {
      const citing = workRows.filter(row => rows(row.card.replay?.checkpoints).some(point => point.seq === card.updatedSeq));
      const recipients = new Set(origin.beat.toIds);
      const row = unique(citing) || unique(citing.filter(r => recipients.has(r.card.ownerId)));
      if (row && card.updatedSeq) close(slot, { seq: card.updatedSeq, lane: 'cancelled', badge: null, retiredAs: 'merged', mergedInto: row.card.id });
      continue;
    }
    if (!['todo', 'doing', 'review'].includes(card.lane)) continue;
    const answers = requestAnswers(records, origin, slot, linked);
    const answered = new Set(answers.map(record => record.beat.seq));
    const citing = workRows.map(row => ({ row, seq: Math.max(0, ...rows(row.card.replay?.checkpoints)
      .filter(point => answered.has(point.seq)).map(point => point.seq)) })).filter(hit => hit.seq);
    const recipients = new Set(origin.beat.toIds);
    const hit = unique(citing) || unique(citing.filter(({ row }) => recipients.has(row.card.ownerId)));
    if (hit) {
      close(slot, { seq: Math.max(card.updatedSeq, hit.seq), lane: 'cancelled', badge: null, retiredAs: 'merged', mergedInto: hit.row.card.id });
      continue;
    }
    // An integrated hand-in stays in review until the normal verdict checks in applyBoardMove pass.
    // A slice's ACCEPT on the same thread cannot close it, nor is the report a mere answer.
    if (card.replay.integratorId) continue;
    // A verdict or report the replay placed on another card answers that card, not this one.
    const ours = answers.filter(record => !linked.get(record.beat.seq) || linked.get(record.beat.seq) === slot);
    // The requester's verdict on its own assignment is placed by the replay, and only once work
    // came back (requesterVerdict): here it would close a card nothing was delivered on.
    const verdict = ours.filter(record => record.message.ams?.verdict && !(record.ownReviewReply && record.parentSeq === slot.origin)).at(-1);
    const judge = verdict?.beat.fromId;
    const byHead = Boolean(judge) && !slot.contributors.has(judge) && namesHead(slot, verdict.message);
    const floated = Boolean(verdict?.unowned && verdict.parentSeq > slot.reviewSeq);
    const invited = invitedJudges(slot, byHead, floated);
    const allowed = invited && slot.autoJudgeItem && slot.submissionReviewers
      ? [...invited, ...slot.submissionReviewers]
      : invited;
    // A review request is accepted by its reviewer; assigned work by someone other than its assignee.
    // Neither a contributor nor an uninvited bird (when judges are seated) can self-accept or override.
    const independent = judge && judge !== card.ownerId && !slot.contributors.has(judge)
      && (!allowed || allowed.includes(judge))
      && (origin.message.judgeRequest || kind === 'handoff' ? recipients.has(judge) : !recipients.has(judge));
    // R4, the latest verdict decides whether or not it replies to anything: a REJECT the replay put
    // on this card after that ACCEPT stands (release #34247: the ACCEPT was a reply, the REJECT was not).
    const rejectedSince = card.waitingOn === 'rework' && slot.reviewSeq > (verdict?.beat.seq || 0)
      && bySeq.get(slot.reviewSeq)?.message.ams?.verdict === 'REJECT';
    // An ACCEPT the card got while it had another head than it has now judged an earlier round (a live swarm,
    // #39788: accepted in #27709, sent back in #38582, resubmitted in #39107 and read as accepted). Not
    // when the head it has now was accepted too: the owner naming an accepted head again starts no round,
    // and the heads that accept named stay the ones the review queue reads (#40827, #40913).
    const acceptedNow = [...(slot.accepts?.values() || [])].findLast(accept => sameHead(accept.head, card.head));
    const earlierRound = Boolean(verdict && card.head) && slot.accepts?.has(verdict.beat.seq) && !acceptedNow;
    if (verdict?.message.ams.verdict === 'ACCEPT' && independent && !rejectedSince && !earlierRound) {
      slot.acceptedHeads = acceptedNow ? acceptedNow.named : verdictHeads(verdict.message);
      close(slot, { seq: Math.max(card.updatedSeq, verdict.beat.seq), lane: 'done', badge: '✓', judgedBy: judge });
      continue;
    }
    // A plain request is answered once every recipient's latest answer is neither a claim,
    // a question nor an objection, and no answer delivered work (a fix or a handoff):
    // delivered work stays open until a verdict. A retired card verifies nothing.
    // AMS round requests (explore/prove/judge) are not "answered" by a candidate or a report:
    // they close with their round (closeAcceptedRounds).
    if (origin.message.judgeRequest || kind === 'handoff' || origin.message.ams?.phase || !recipients.size) continue;
    // R12: the lead's request to a bird is answered by what that bird tells the lead, not by a note it sends
    // someone else on the thread (#33842, to the judge). A progress report says the work goes on.
    const own = ours.filter(record => recipients.has(record.beat.fromId) && (!slot.ask || record.beat.toIds.includes(slot.ask.by)));
    // A card that waits for the judge the requester sent it to is not "answered, nothing left" (rule 16).
    if (card.lane === 'review' && slot.judgeIds?.length && card.reviewerId && slot.judgeIds.includes(card.reviewerId) && card.reviewerId !== slot.ask?.by) continue;
    // A CANDIDATE is delivered work too (R12 rule 15: "CANDIDATE: … [artifact: …]" retired its task as "Answered · nothing left").
    const delivered = own.filter(record => ['fix', 'handoff', 'candidate'].includes(record.beat.beatKind)
      // (R4: nor is the work answered by its owner saying where its branch stands while holding it back.)
      || (record.beat.fromId === card.ownerId && deliveredHead(record.message) && !handsIn(record.message))).at(-1);
    // (Delivered work a named judge has given a verdict on since is not waiting for a judge: ibis #40792 A, v5.)
    if (delivered && !ours.some(record => record.message.ams?.verdict && record.beat.seq > delivered.beat.seq
      && record.beat.fromId !== delivered.beat.fromId && recipients.has(record.beat.fromId))) continue;
    // R4: a recipient's verdict that the replay placed on the card it judged (by its head) is this
    // request's answer all the same: "judge wick's head" is answered by the verdict, ACCEPT or REJECT.
    const elsewhere = new Set(answers.filter(record => recipients.has(record.beat.fromId) && record.message.ams?.verdict
      && linked.get(record.beat.seq) && linked.get(record.beat.seq) !== slot));
    const latest = new Map([...own, ...elsewhere].sort((a, b) => a.beat.seq - b.beat.seq).map(record => [record.beat.fromId, record]));
    // R12 (#40528): a report is not a cancellation. The card waits for the one who asked (after any ACCEPT is checked).
    if (card.replay?.report) continue;
    // Nor is a note the bird sends along the way ("disk full hit my fetch for #34563"), an acknowledgement, or
    // a question back: those do not retire a single-bird task as answered.
    const inFlight = record => {
      if (record.beat.beatKind !== 'sync' || elsewhere.has(record) || record.message.ams?.verdict || record.message.declines) return false;
      if ((slot.ask && acknowledges(record.message.text)) || /\?\s*$/.test(String(record.message.text || '').trim())) return true;
      const prose = record.message.prose ?? authoredProse(record.message.text);
      return HELD_BACK.test(prose) || RESUMING_NOTE.test(prose) || Boolean(record.citedAsk && !COMPLETION_REPORT.test(prose));
    };
    if (latest.size === recipients.size && [...latest.values()].every(record => elsewhere.has(record)
      || (!['claim', 'help', 'finding', 'progress'].includes(record.beat.beatKind) && !inFlight(record)))) {
      close(slot, { seq: Math.max(card.updatedSeq, ...[...latest.values()].map(record => record.beat.seq)), lane: 'cancelled', badge: null, retiredAs: 'answered' });
    }
  }
}

// Threads of one round: "wave7b-prove" and "wave7b-judge" share the round "wave7b".
const threadRound = thread => fold(thread).replace(/^#/, '').replace(/-(?:explore|prove|build|judge|review|exec|fix)$/, '');

// Parallel explorations are one round. A lead fans an explore out to several birds at once,
// one thread per slice ("catalog-w2-orbit", "catalog-w2-sim"), and the round's judge then runs
// on just one of those threads. Explore requests from one author, sent within two minutes of
// each other, on threads that differ in exactly one hyphen segment, share a round.
const FANOUT_MS = 120000;
function fanoutRounds(records) {
  const parent = new Map();
  const find = round => { while (parent.has(round) && parent.get(round) !== round) round = parent.get(round); return round; };
  const siblings = (a, b) => {
    const x = a.split('-'), y = b.split('-');
    return a !== b && x.length >= 2 && x.length === y.length && x.filter((part, i) => part !== y[i]).length === 1;
  };
  const explores = records.filter(record => record.message.ams?.phase === 'explore' && record.message.displayThread
    && record.beat.beatKind !== 'candidate' && Number.isFinite(Date.parse(record.message.ts)));
  for (let i = 0; i < explores.length; i++) {
    for (let j = 0; j < i; j++) {
      const a = explores[j], b = explores[i];
      if (a.beat.fromId !== b.beat.fromId || Math.abs(Date.parse(b.message.ts) - Date.parse(a.message.ts)) > FANOUT_MS) continue;
      const ra = find(threadRound(a.message.displayThread)), rb = find(threadRound(b.message.displayThread));
      if (ra !== rb && siblings(threadRound(a.message.displayThread), threadRound(b.message.displayThread))) parent.set(rb, ra);
    }
  }
  return thread => find(threadRound(thread));
}

// An independent ACCEPT closes its AMS round. Every round card still open on that round
// (an explore candidate, a superseded review request, a prove dispatch whose result was
// judged), quiet since before the ACCEPT, merges into the accepted card. Never Done.
// Ordinary requests on the same thread are not part of the round and stay as they are.
function closeAcceptedRounds(slots, records, linked) {
  const roundOf = fanoutRounds(records);
  const target = slot => slot && (slot.card.mergedInto ? slots.find(s => s.card.id === slot.card.mergedInto) : slot);
  const bySeq = new Map(records.map(record => [record.beat.seq, record]));
  const sliceTask = slot => {
    const origin = bySeq.get(slot.origin);
    return origin ? (origin.subject ??= boardSubject(origin)).task : /^(?:work|topic)-/.test(slot.card.id) ? slot.card.detail : '';
  };
  const reviewCard = slot => Boolean(bySeq.get(slot.origin)?.message.judgeRequest);
  // A slice's scope is its explicit [artifact: …] (a Work row's Artifact cell); a path a
  // proposal merely mentions, like a ./starling command, is no scope.
  const scopePaths = slot => {
    const origin = bySeq.get(slot.origin);
    if (!origin) return slot.pathKeys;
    const subject = origin.subject ??= boardSubject(origin);
    return subject.explicitFiles ? subject.pathKeys : [];
  };
  const roundCard = slot => {
    const origin = bySeq.get(slot.origin);
    return Boolean(origin && (origin.beat.beatKind === 'candidate' || origin.message.ams?.phase || origin.message.ams?.candidate));
  };
  // Closing events: an ACCEPT, or a request merged into the done Work row citing its answer.
  const closings = records.filter(record => record.message.ams?.verdict === 'ACCEPT')
    .map(record => ({ record, accepted: target(linked.get(record.beat.seq)) }));
  for (const slot of slots) {
    const merge = slot.card.retiredAs === 'merged' && rows(slot.card.replay?.checkpoints).at(-1);
    const origin = merge && bySeq.get(slot.origin);
    if (origin && roundCard(slot)) closings.push({ record: { ...origin, beat: { ...origin.beat, seq: merge.seq } }, accepted: target(slot) });
  }
  closings.sort((a, b) => a.record.beat.seq - b.record.beat.seq);
  for (const { record, accepted } of closings) {
    if (!record.message.displayThread) continue;
    if (!accepted || accepted.card.lane !== 'done') continue;
    // Only an accepted round card, or the Work row it merged into, closes a round: an ACCEPT
    // of an ordinary request on the same thread says nothing about the round's other work.
    if (!/^(?:work|topic)-/.test(accepted.card.id) && !roundCard(accepted)) continue;
    const round = roundOf(record.message.displayThread);
    const seq = record.beat.seq;
    for (const slot of slots) {
      const { card } = slot;
      if (slot === accepted || !slot.origin || slot.origin >= seq || !card.replay || !card.thread) continue;
      if (!['todo', 'doing', 'review'].includes(card.lane) || card.updatedSeq > seq || roundOf(card.thread) !== round || !roundCard(slot)) continue;
      if (card.ownerId && card.ownerId === record.beat.fromId) continue;
      // Two slices of one round stay apart: a different [task:], or two review invitations
      // (or two work slices) on disjoint artifacts, are another slice this ACCEPT does not cover.
      const task = fold(sliceTask(slot)), acceptedTask = fold(sliceTask(accepted));
      if (task && acceptedTask && task !== acceptedTask) continue;
      const own = scopePaths(slot), covered = scopePaths(accepted);
      if (reviewCard(slot) === reviewCard(accepted) && own.length && covered.length && !own.some(key => covered.includes(key))) continue;
      const point = { seq, lane: 'cancelled', badge: null, retiredAs: 'merged', mergedInto: accepted.card.id };
      card.replay.checkpoints.push(point);
      applyCheckpoint(slot, point, true);
    }
  }
}

// R4: every bird commits on its own branch, so a later head contains the earlier ones. An ACCEPT
// of an owner's later head therefore covers that owner's earlier deliveries on the same thread that
// are still open (round 1 under round 2, a fix-up under the final head). Another thread is other
// work the judge may not have read: it stays open.
function coverEarlierHeads(slots, records) {
  const bySeq = new Map(records.map(record => [record.beat.seq, record]));
  const accepted = slots.filter(slot => slot.card.lane === 'done' && slot.card.head && slot.card.ownerId && slot.card.thread
    && slot.card.judgedBy && slot.card.judgedBy !== 'room' && bySeq.get(slot.card.updatedSeq)?.message.ams?.verdict === 'ACCEPT')
    .sort((a, b) => a.card.updatedSeq - b.card.updatedSeq);
  for (const top of accepted) {
    const { judgedBy, updatedSeq: seq, ownerId, thread, id } = top.card;
    for (const slot of slots) {
      const { card } = slot;
      if (slot === top || !card.replay || card.ownerId !== ownerId || card.thread !== thread || !['doing', 'review'].includes(card.lane)) continue;
      if (!card.head || !slot.submissionSeq || slot.submissionSeq >= top.submissionSeq || card.updatedSeq >= seq || slot.contributors.has(judgedBy)) continue;
      // The covering head travels with the card: the card that carries it may not be on the board (it shows ten).
      const point = { seq, lane: 'done', badge: '✓', judgedBy, coveredBy: id, coveredHead: top.card.head };
      card.replay.checkpoints.push(point);
      applyCheckpoint(slot, point, true);
    }
  }
}

// R4 (lead #30409): a bird commits on one branch, so its later head contains its earlier ones. A
// card that still waits for a verdict at a head its owner has since moved past is judged with the
// later head: it is marked `supersededBy` and asks for no judge of its own
// (bridge/swarm-review.mjs needsReviewer). A verdict that names the earlier head still judges it.
// The later head counts wherever its owner named it: on another card, or in a message that sits
// on no card ("for judging: bird/dipper-r8 481385e", release #32770). One line of heads per
// branch: a head on the owner's second branch supersedes nothing on its first.
const headLine = (ownerId, branch) => {
  const owner = String(ownerId).split('/').pop().toLowerCase();
  return `${ownerId} ${!branch || owner === branch || owner.endsWith('-' + branch) ? '' : branch}`;
};
// Every head a bird reported on a branch of its own, per line, in journal order (a head reported without a branch is on its own).
function headReports(records) {
  const reports = new Map();
  for (const { message, beat } of records) {
    if (!beat.fromId || message.ams?.verdict) continue;
    const head = deliveredHead(message);
    if (!head) continue;
    const key = headLine(beat.fromId, message.headBranch);
    if (!reports.has(key)) reports.set(key, []);
    const list = reports.get(key);
    // A head named again is the report it first was: mentioning an old head moves nothing.
    if (!list.some(report => sameHead(report.head, head))) list.push({ seq: beat.seq, head });
  }
  return reports;
}
function markSuperseded(slots, records = []) {
  const at = slot => slot.submissionSeq || slot.reviewSeq || 0;
  const reports = headReports(records);
  for (const slot of slots) {
    const { card } = slot;
    if (!card.replay || !card.head || !card.ownerId || card.lane !== 'review' || card.waitingOn !== 'review' || !at(slot)) continue;
    const later = (reports.get(headLine(card.ownerId, card.headBranch)) || []).findLast(report => report.seq > at(slot) && !sameHead(report.head, card.head));
    if (later) card.supersededBy = later.head;
  }
}

// R4: one head, one judge. The birds its owner handed a head to have it in front of them wherever
// that hand-in sits: on this card, on another card of the owner, or on no card. (release #36555:
// a new head handed to its judge on the R10 thread; the owner's answer on the next task then named
// the same head, #36556, and that card asked for a second judge.)
function shareHandIns(slots, records = []) {
  const handed = new Map();
  for (const { message, beat } of records) {
    if (!beat.fromId || message.ams?.verdict || message.judgeRequest || !handsIn(message)) continue;
    const key = headLine(beat.fromId, message.headBranch);
    if (!handed.has(key)) handed.set(key, []);
    handed.get(key).push({ head: message.head, to: (beat.toIds || []).filter(id => id !== beat.fromId) });
  }
  for (const slot of slots) {
    const { card } = slot;
    if (!card.head || !card.ownerId || card.lane !== 'review' || card.waitingOn !== 'review') continue;
    const to = (handed.get(headLine(card.ownerId, card.headBranch)) || []).filter(entry => sameHead(entry.head, card.head)).flatMap(entry => entry.to);
    if (to.length) slot.handedTo = [...new Set([...(slot.handedTo || []), ...to])];
  }
}

// R4: an ACCEPT of work on a bird branch is half of Done; the other half is the merge. `merged`
// answers for a head: true (in main), false (not yet), null (not a commit this checkout knows, so
// nothing to wait for); undefined means not looked up yet and holds the card like false, so a card
// never shows Done and then takes it back. A Set lists the merged heads; a Map gives each answer.
//
// The other way round (judge merl, #27494): a head that is already in main was reviewed by whoever
// merged it, whatever lane its card is in and whether or not a VERDICT was ever posted. That card is
// Done by its merge receipt: `approver(head)` names the bird in the merge's Approved-by trailer, when
// there is one. While the answer is on its way the card is marked `mergeUnknown`, so nobody is
// invited to review work that may already be in main.
//
// The lookup is asked for the head with its owner's handle, and may answer 'untracked': the head is
// not in main, and Starling cannot merge it (it is not on the owner's bird branch in the swarm's
// repo, or that repo merges its own way). Then the ACCEPT alone closes the card (`mergeUntracked`).
function holdForMerge(slots, merged, approver = null, resolve = () => null) {
  if (merged == null) return;
  const handle = id => String(id || '').split('/').pop();
  const lookup = typeof merged === 'function' ? merged : head => {
    for (const [key, value] of merged instanceof Map ? merged : [...merged].map(key => [key, true])) {
      if (sameHead(String(key).toLowerCase(), head)) return value;
    }
    return merged instanceof Map ? undefined : false;
  };
  const byId = new Map(slots.map(slot => [slot.card.id, slot]));
  for (const slot of slots) {
    const { card } = slot;
    if (card.replay && card.head && card.ownerId && (card.lane === 'review' || card.lane === 'doing')) {
      const state = lookup(card.head, handle(card.ownerId));
      if (state === true) {
        const handle = String((typeof approver === 'function' && approver(card.head)) || '').replace(/^@/, '').toLowerCase();
        const by = handle ? resolve(handle) : null;
        const approved = by && by !== card.ownerId;
        const point = { seq: card.updatedSeq, lane: 'done', badge: '✓', judgedBy: approved ? by : 'room', mergedHead: card.head,
          ...(approved ? { mergeApprovedBy: handle } : {}) };
        card.replay.checkpoints.push(point);
        applyCheckpoint(slot, point, true);
      } else if (state === undefined && card.lane === 'review' && card.waitingOn === 'review') card.mergeUnknown = true;
      continue;
    }
    if (card.lane !== 'done' || !card.replay || !card.judgedBy || card.judgedBy === 'room') continue;
    const head = card.coveredBy ? card.coveredHead || byId.get(card.coveredBy)?.card.head : card.head;
    if (!head) continue;
    const state = lookup(head, handle(card.ownerId));
    if (state === 'untracked') card.mergeUntracked = true;
    if (state === true || state === null || state === 'untracked') continue;
    const point = { seq: card.updatedSeq, lane: 'review', badge: null, waitingOn: 'merge', reviewerId: card.judgedBy, acceptedBy: card.judgedBy };
    card.replay.checkpoints.push(point);
    applyCheckpoint(slot, point, true);
    // Held only because git has not answered yet: nobody is told to merge it meanwhile.
    if (state === undefined) card.mergeUnknown = true;
  }
}

// R4: a bird commits on one branch, so its latest accepted head contains the earlier ones. Of an
// owner's cards that wait for the merge on one branch, the one delivered last names the head to
// merge; the others carry it (`mergeWith`, and who accepted it), so one command goes out for one
// head even when that card is not among those the board shows (release, after #33320).
function mergeWithLatest(slots, records = []) {
  // When the owner reported the head (a verdict moves reviewSeq, so that is not it).
  const at = slot => slot.headSeq || slot.submissionSeq || slot.reviewSeq || 0;
  const line = card => headLine(card.ownerId, card.headBranch);
  const waiting = slots.filter(slot => slot.card.replay && slot.card.lane === 'review' && slot.card.waitingOn === 'merge' && slot.card.head && slot.card.ownerId);
  const latest = new Map();
  for (const slot of waiting) {
    const top = latest.get(line(slot.card));
    if (!top || at(slot) > at(top)) latest.set(line(slot.card), slot);
  }
  for (const slot of waiting) {
    const top = latest.get(line(slot.card));
    if (top === slot || sameHead(top.card.head, slot.card.head)) continue;
    slot.card.mergeWith = top.card.head;
    slot.card.mergeWithBy = top.card.acceptedBy || top.card.judgedBy || null;
  }
  // Lead #34336: an accepted head its owner has since moved past is no longer the tip of the branch
  // (`./starling git merge` refuses it): nobody is told to merge it. It is Done when main has it.
  const reports = headReports(records);
  // A head another bird's verdict line gives for that branch ("VERDICT: REJECT — bird/wick 0f58b30")
  // is a head of the branch too: the judge read it from the branch before its owner reported it.
  // Only a head the owner never reported counts: a late verdict on an earlier round moves nothing.
  const judged = (key, top) => {
    const branch = top.card.headBranch || String(top.card.ownerId).split('/').pop().toLowerCase();
    const known = [...(reports.get(key) || []).map(report => report.head), ...waiting.map(slot => slot.card.head)];
    const named = new RegExp(`\\bbird/${branch.replace(/[^\w-]/g, '')}\\s*(?:@|at\\b|is\\b|:)?\\s*(${SHA})\\b`, 'i');
    for (const { message, beat } of records.toReversed()) {
      if (beat.seq <= at(top)) break;
      if (!message.ams?.verdict || !beat.fromId || beat.fromId === top.card.ownerId) continue;
      const head = named.exec(verdictLine(String(message.text || '')).replace(/[`*]/g, ''))?.[1].toLowerCase();
      if (head && !known.some(other => sameHead(other, head))) return { seq: beat.seq, head };
    }
    return null;
  };
  for (const [key, top] of latest) {
    const later = (reports.get(key) || []).findLast(report => report.seq > at(top) && !sameHead(report.head, top.card.head)) || judged(key, top);
    if (!later) continue;
    for (const slot of waiting) if (line(slot.card) === key) slot.card.mergeMoved = later.head;
  }
}

/** The lead's request to this bird that the bird names by id in its opening clause ("#N progress:", "(#N): built", "Progress: #N ..."). */
function citedOwnRequest(slots, { message, beat }) {
  if (!beat.fromId || message.hasReplyTo || message.hasReplyToLocal || !String(message.text || '').includes('#')) return null;
  const body = String(message.text || '').slice(0, 240).replace(/^\s*(?:\[[^\]]*\]\s*|(?:@[\w-]+|[\w-]+[,:])\s+)?(?:progress|status|update)\s*:\s*/i, '');
  const opening = body.split(/[:.!?](?:\s|$)|\n/, 1)[0];
  if (!opening.includes('#')) return null;
  const ids = new Set([...opening.matchAll(/#(\d+)\b/g)].map(m => Number(m[1])));
  if (!ids.size) return null;
  const found = slots.filter(slot => slot.ask && slot.ask.to === beat.fromId && ids.has(slot.origin) && slot.origin < beat.seq);
  return found.length === 1 ? found[0] : null;
}

function replayBoard(records, cards, { create = false, live = create, frames = [], ctx = null } = {}) {
  const retired = rows(cards[0]?.replay?.retired);
  const definitions = [...cards, ...retired].filter(card => typeof card?.id === 'string');
  ctx ??= replayContext({ cards: definitions });
  const slots = definitions.map(initialSlot);
  // A caller using the old wire format may supply only the final owner. If the
  // journal explains that assignment, show it starting at the assigning event.
  if (frames.length && cards.some(c => c?.ownerId && !c.replay)) {
    const legacy = cards.map(c => c?.ownerId && !c.replay ? { ...c, ownerId: null } : c);
    const inferred = replayBoard(records, legacy, { ctx }).slots;
    for (let i = 0; i < slots.length; i++) {
      if (!definitions[i].replay && inferred[i].card.ownerId === slots[i].card.ownerId) {
        slots[i].contributors.delete(slots[i].card.ownerId);
        slots[i].card.contributors = [...slots[i].contributors];
        slots[i].card.ownerId = null;
        slots[i].card.progress = cardProgress(slots[i].card);
      }
    }
  }
  const visible = new Map(slots.map(slot => [slot.card.id, slot]));
  const linked = new Map();
  const senders = new Map();
  const handoffAudience = new Map();
  const moves = new Map();
  const checkpoints = slots.flatMap(slot => rows(slot.card.replay?.checkpoints)
    .filter(point => point.seq > 0 || live).map(point => ({ slot, point })))
    .sort((a, b) => a.point.seq - b.point.seq);
  let cursor = 0;
  function advanceCheckpoints(seq) {
    while (cursor < checkpoints.length && checkpoints[cursor].point.seq <= seq) {
      const { slot, point } = checkpoints[cursor++];
      applyCheckpoint(slot, point, live);
    }
  }
  const framesBySeq = new Map(frames.map(frame => [frame.seq, frame]));
  const early = [];   // verdicts whose line names a head no card had submitted yet (judgeEarlier)
  for (const record of records) {
    const { message, beat } = record;
    let { parentSeq } = record;
    const { seq, beatKind: kind } = beat;
    advanceCheckpoints(seq - 1);
    const citedAsk = !parentSeq ? citedOwnRequest(slots, record) : null;
    if (citedAsk) {
      record.citedAsk = true;
      parentSeq = record.parentSeq = citedAsk.origin;
      if (!linked.get(parentSeq)) linked.set(parentSeq, citedAsk);
    }
    const reportedOn = citedAsk || (parentSeq && linked.get(parentSeq)?.ask?.to === beat.fromId ? linked.get(parentSeq) : null);
    if (reportedOn?.movedOn && seq > reportedOn.movedOn
      && (kind === 'progress' || (citedAsk && ['fix', 'candidate', 'finding', 'verified'].includes(kind))
        || (kind === 'sync' && COMPLETION_REPORT.test(message.prose ?? authoredProse(message.text))
          && !HELD_BACK.test(message.prose ?? '') && !RESUMING_NOTE.test(message.prose ?? '')))
      && !acknowledges(message.text) && !message.declines) {
      reportedOn.movedOn = 0;
    }
    senders.set(seq, beat.fromId);
    if (message.ams?.verdict && beat.fromId && verdictHeads(message).length && !headTargets(slots, record).length) {
      early.push({ seq, by: beat.fromId, heads: verdictHeads(message), verdict: message.ams.verdict });
    }
    if (kind === 'handoff') handoffAudience.set(seq, message.deliveredTo);
    record.unowned = Boolean(message.ams?.verdict && parentSeq && record.parentKind === 'judge' && !linked.get(parentSeq));
    // The asker's answer to a proposal, in plain words, moves no card; it is what a later hand-in of built
    // work answers (osprey #38946, lead #38967). A reply to the card, or to the owner on the thread of its one proposal.
    const asked = slot => slot?.card.proposal && slot.roundBy === beat.fromId && beat.toIds.includes(slot.card.ownerId);
    const answered = asked(linked.get(parentSeq)) ? linked.get(parentSeq)
      : unique(slots.filter(slot => asked(slot) && slot.card.thread === (message.displayThread || '')));
    if (answered) answered.roundAnswered = seq;
    const named = [...headTargets(slots, record), ...judgeTargets(slots, record)];
    // The cards a verdict in doubt could have meant carry it, so its author can be asked which (bridge/swarm-review.mjs).
    if (!named.length && message.ams?.verdict) {
      for (const slot of verdictDoubt(slots, record)) slot.doubt = { seq, by: beat.fromId, verdict: message.ams.verdict };
    }
    // An unanchored verdict is routed only when it has exactly one card to judge.
    if (named.length || (unanchoredVerdict(record) && verdictTargets(slots, record).length) || canRouteReport(message, kind, parentSeq, handoffAudience.get(parentSeq))) {
      const subject = record.subject ??= boardSubject(record);
      const cited = citedHandIn(record, linked, senders);
      record.cited = Boolean(cited);
      const slot = matchOrPost(slots, record, subject, linked.get(parentSeq), cited ? { ...ctx, cited } : ctx);
      if (slot) {
        linked.set(seq, slot);
        const result = boardOutcome(slot, record, subject, ctx);
        if (result && (create || result.beatKind || visible.has(slot.card.id))) moves.set(seq, result);
        // R4: a verdict line (or a judge dispatch) that names several submitted heads reaches each of those cards.
        for (const other of named) if (other !== slot) boardOutcome(other, record, subject);
        if (early.length) judgeEarlier(slot, early, seq);
      }
    }
    // An explicit room checkpoint attests to the state at the end of its event.
    advanceCheckpoints(seq);
    const move = moves.get(seq);
    if (move?.targetLane) move.targetLane = linked.get(seq).card.lane;
    const frame = framesBySeq.get(seq);
    if (frame) {
      let shown = [...visible.values()].map(slot => slot.card);
      if (retired.length) shown = selectBoard(shown.sort(compareCards), cards.length);
      if (move?.beatKind) Object.assign(frame, { beatKind: move.beatKind, label: move.label });
      if (move && shown.some(c => c.id === move.cardId)) Object.assign(frame, move);
      frame.boardAt = shown.map(({ replay, ...card }) => card);
      frame.summary = summarizeBoardProgress(frame.boardAt);
      frame.agentsAt = activeAgentsAt(frame, frame.boardAt);
    }
  }
  advanceCheckpoints(Infinity);
  return { slots, moves, linked };
}

function workLane(state) {
  if (/^(?:cancelled|canceled|superseded)\b/i.test(state)) return 'cancelled';
  if (/^(?:verified|done)\b/i.test(state)) return 'done';
  if (/^(?:completed?|shipped|passed)\b/i.test(state)) return 'review';
  if (/^(?:in review|review(?:ing)?|awaiting review|blocked)\b/i.test(state)) return 'review';
  if (/^(?:in progress|doing|working|active|claimed|started|fixed|patched|fix applied)\b/i.test(state)) return 'doing';
  return 'todo';
}

// Item 11 (founder: "this is a bad description, it literally tells me nothing"). Every card
// carries plain text for people, separate from `title`, which stays the matching key:
//   label  a short title from the Work row's task or the request's task ("Top 100 Traders
//          finished but shows Stalled"), never "Work Item";
//   what   one line: what this card is;
//   next   one line: what is left, from its lane, owner, reviewer and the room's State.
// Every card's `detail` (the hover text) becomes `what` instead of raw message text.
const weakWords = new Set('must say says show shows shown finished make makes made track real per each every nothing hidden bigger stronger tiny remaining instead working doing maximize decide decided prepare reads read proposes belongs opens expand handled provably what whether idle should would could more less better best fast faster really done ready round candidate'.split(' '));
const boilerplate = /^(?:decoupled exploration|coupled execution|independent judge review|commit (?:&|and) prune context|work independently|challenge your own|reply on #|do not read|you are an independent|read the artifact|decisive (?:&|and) counterfactual check)\b/i;
function clipWords(text, max) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  if (value.length <= max) return value;
  let out = '';
  for (const word of value.split(' ')) {
    if ((out ? out.length + 1 : 0) + word.length > max - 1) break;
    out += (out ? ' ' : '') + word;
  }
  return (out || value.slice(0, max - 1)).replace(/[\s,;:&+-]+$/, '') + '…';
}
const sentenceCase = text => text ? text[0].toUpperCase() + text.slice(1) : text;
function plainLine(raw) {
  const kept = [];
  for (let line of String(raw || '').split(/\r?\n/)) {
    line = line.replace(/\[(?:phase|artifact|deliverable|task|thread|files?)\s*:[^\]]*\]/gi, ' ')
      .replace(/<your\b[^>]*>/gi, ' ')
      .replace(/\((?:AMS|#|plus\s+\d+\s+distinct\s+fallback)[^)]*\)/gi, ' ')
      .replace(/^\s*(?:[-*>]\s*)?(?:open help request|handoff|candidate|committed candidate|task|request|fyi|note)\s*:\s*/i, '')
      .replace(/\b(?:round[- ]\d+\s+)?(?:[\w.-]+\s+){0,2}(?:v\d+\s+)?candidate\s+ready\s+for\s+(?:outside\s+)?(?:judge\s+)?(?:re-?)?(?:audit|review)\b[:.,\s-]*/gi, ' ')
      .replace(/\s+/g, ' ').trim();
    if (!line || boilerplate.test(line) || !/[a-z]/i.test(line)) continue;
    // A shouted header ("INDEPENDENT JUDGE REVIEW") says the protocol, not the work.
    if (line === line.toUpperCase() && line.length > 6) continue;
    kept.push(line);
    if (kept.join(' ').length > 160) break;
  }
  const text = kept.join(' ');
  const first = text.split(/(?<=[.!?])\s+(?=[A-Z])/)[0] || text;
  return clipWords(first.replace(/\s+([:;,.!?])/g, '$1').replace(/[.\s]+$/, ''), 140);
}
function rowLabel(task, { colon = true } = {}) {
  const text = plain(task).replace(/^(?:item\s*)?\d{1,3}\s*[:.)\-–—]\s*/i, '');
  const clause = text.split(colon ? /\s*;\s+|\s+[—–]\s+|:\s+/ : /\s*;\s+|\s+[—–]\s+/)[0];
  const lean = clause.replace(/\([^)]*\)|"[^"]*"|“[^”]*”/g, ' ')
    // "Workstream C: items 4, 6, 19" -> "Workstream C": a list of item numbers names nothing.
    .replace(/[:,]?\s*\bitems?\s+\d.*$/i, '')
    .replace(/\s+/g, ' ').replace(/\s+([:;,.!?])/g, '$1').trim() || clause;
  return faceLabel(sentenceCase(lean));
}
// The card face (lead #10308: "2-5 words a stranger understands, never a lone tag word"):
// over five words, drop connectives, then soft verbs inside the phrase, then cut at five words
// without ending on a connective. "Top 100 Traders finished but shows Stalled" reads
// "Top 100 Traders shows Stalled".
const faceGlue = new Set('a an the and but or so yet of to for with in on at by from as that which who is are was be been being it its into than then via'.split(' '));
function faceLabel(text, maxWords = 5, maxChars = 34) {
  let words = String(text || '').replace(/[.,;:]+(?=\s|$)/g, '').split(/\s+/).filter(Boolean);
  const fits = () => words.length <= maxWords && words.join(' ').length <= maxChars;
  const drop = test => {
    for (let i = 1; i < words.length - 1 && !fits();) if (test(words[i].toLowerCase())) words.splice(i, 1); else i++;
  };
  // A lone "+" or "->" joins two halves: kept inside, never left dangling at the end.
  const glue = w => faceGlue.has(w) || !/[\p{L}\p{N}]/u.test(w);
  drop(w => faceGlue.has(w));
  drop(w => weakWords.has(w));
  while (words.length > 1 && !fits()) words.pop();
  while (words.length > 1 && glue(words.at(-1).toLowerCase())) words.pop();
  const out = words.join(' ');
  return out.length > maxChars ? out.slice(0, maxChars - 1).trimEnd() + '…' : out;
}
// "[task: [orbit] Wave 7A Catalog Scan]" nests a swarm tag; the subject parser stops at "]".
function taskTag(text) {
  const raw = /\[task:\s*((?:\[[^\]\n]*\]|[^\]\n])+)\]/i.exec(String(text || ''))?.[1] || '';
  return raw.replace(/^\s*\[[^\]]*\]\s*/, '').replace(/\s*\(#[\w-]+\)\s*$/, '').trim();
}
// "ETA_10USD_REPORT.md" reads "Eta 10USD Report".
function fileLabel(path) {
  const stem = String(path || '').split('/').at(-1).replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').trim();
  return stem === stem.toUpperCase()
    ? stem.split(' ').map(w => /\d/.test(w) ? w : w[0] + w.slice(1).toLowerCase()).join(' ')
    : sentenceCase(stem);
}
const humanThread = thread => sentenceCase(String(thread || '').replace(/^#/, '').replace(/[-_]+/g, ' ').trim());
const who = id => !id ? '' : id === 'room' ? 'the room' : '@' + String(id).split('/').pop();
// hcom stamps "2026-12-05T03:22:58.123456+00:00"; a bare "2026-12-05 03:22:58" is UTC.
function isoTime(raw) {
  const s = plain(raw);
  const ms = Date.parse(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(s) ? s.replace(' ', 'T') + 'Z' : s);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function cardWhat(slot, records, row) {
  if (row) return clipWords(sentenceCase(plain(row.task).replace(/^(?:item\s*)?\d{1,3}\s*[:.)\-–—]\s*/i, '')), 140);
  const origin = records.find(record => record.beat.seq === slot.origin);
  // R12: a thread named by an id ("work-8a114b3b") is a detail of the card, never its name.
  const threadName = thread => idThread(thread) ? '' : humanThread(thread);
  if (!origin) return plainLine(slot.card.detail) || threadName(slot.card.thread) || slot.card.title;
  const { message, beat } = origin;
  if (beat.beatKind === 'progress') return clipWords(progressTask(message.text) || threadName(message.displayThread) || `Work of ${who(beat.fromId)}`, 140);
  const subject = origin.subject ??= boardSubject(origin);
  // The lead's plain request, with no [task:] of its own: its first words, without the @mention and the "give me".
  if (slot.ask && !plain(subject.task) && !taskTag(message.text)) {
    return clipWords(askTask(message.text) || threadName(message.displayThread) || `Request to ${who(slot.ask.to)}`, 140);
  }
  const taskLine = /(?:^|\n|\s)Task:\s*([^\n]+?)(?=\s+Work independently|\s+Challenge|\n|$)/i.exec(message.text)?.[1];
  const tagged = taskTag(message.text);
  const task = (tagged.length > plain(subject.task).length ? tagged : plain(subject.task).replace(/\s*\(#[\w-]+\)\s*$/, '')) || plain(taskLine);
  const file = subject.files[0] ? fileLabel(subject.files[0]) : '';
  const reviewed = task.replace(/^(?:independent\s+)?(?:judge\s+)?(?:review|re-?audit|audit)\s*(?:of|:)?\s*/i, '');
  if (message.judgeRequest) {
    // The task's own words first. A file that names its work ("Fast yes executor") is a fair second; a file
    // named like every other ("Readme", "Result") gives way to the requester's own subject line (R12).
    const plainFile = /^(?:readme|results?|notes?|summary|report|index|main|output|draft|changelog|todo|v\d+)$/i.test(file.trim());
    // The requester's line names the work when it is words of its own: two or more, no path, not a bare count ("Two items").
    const said = judgeSubject(message.text);
    const names = said.split(/\s+/).length >= 2 && !/[\/\\]/.test(said) && !/^(?:\d+|two|three|four|both|several|some|all)\s+\w+$/i.test(said);
    // No title worse than main's (ibis #40792 C: "Benchmark results" read "Line 106 (and nice-to-haves line").
    // The task; then the name the requester gave the work to its author ("@author Subject: summary"); then a
    // file that names its work, then the thread, as on main. Any other line of the requester's is a sentence:
    // it stands in only for a file named like every other, and for a thread named by an id or by nothing.
    const quoted = /\bJUDGE REVIEW\b[^\n]*?\bfor\s+"/i.test(message.text) && names ? said : '';
    const given = addressedSubject(message.text);
    const subjectLine = reviewed || quoted || (given.split(/\s+/).length >= 2 ? given : '') || (plainFile ? '' : file)
      || (plainFile && names ? said : '') || threadName(message.displayThread) || (names ? said : '') || file || said;
    return clipWords(subjectLine ? `Independent review of ${subjectLine}` : `Review asked by ${who(beat.fromId) || '@' + plain(message.from)}`, 140);
  }
  if (beat.beatKind === 'candidate' && !task) return clipWords(`Proposal: ${plainLine(message.ams?.candidate || message.text)}`, 140);
  if (message.ams?.phase === 'explore') return clipWords(`Explore: ${task || threadName(message.displayThread) || plainLine(message.text)}`, 140);
  if (beat.beatKind === 'help') return clipWords(`Help needed: ${task || plainLine(message.text)}`, 140);
  // A card made from Starling's backlog delivery is named by the task, not by the envelope around it.
  return clipWords(sentenceCase(task || plainLine(backlogTask(message.text) || message.text) || threadName(message.displayThread)
    || `Request from ${who(beat.fromId) || '@' + plain(message.from)}`), 140);
}

/**
 * A To do card whose owner is seen working on it: the card moves to Doing, and its status line moves
 * with it. (The line was written while the card was still To do and said "Not started".)
 */
export function startedCard(card) {
  const progress = Math.max(Number.isFinite(Number(card.progress)) ? Number(card.progress) : 0, 35);
  const next = /^Not started\b/.test(card.next || '') ? `In progress${card.ownerId ? ` · ${who(card.ownerId)}` : ''}` : card.next;
  return { ...card, lane: 'doing', progress, ...(next === undefined ? {} : { next }) };
}

function cardNext(card, row, labelOf) {
  const state = plain(row?.state);
  const waiting = card.awaitingId ? who(card.awaitingId) : '';
  switch (card.lane) {
    case 'done': {
      if (card.mergeUntracked && card.judgedBy && card.judgedBy !== 'room') return `Accepted by ${who(card.judgedBy)} · no Starling merge to wait for`;
      if (card.mergedHead) return `Done · merged into main${card.mergeApprovedBy ? ` · approved by @${card.mergeApprovedBy}` : ''}`;
      const by = card.judgedBy || card.verifiedBy;
      if (by && by !== 'room') return `Done · verified by ${who(by)}`;
      return row?.receipt ? `Done · receipt #${row.receipt} in the room` : 'Done';
    }
    case 'cancelled':
      if (card.retiredAs === 'merged') return `Folded into "${labelOf(card.mergedInto) || 'another card'}"`;
      if (card.retiredAs === 'answered') return 'Answered · nothing left';
      if (card.retiredAs === 'not-taken') return `Not taken up${card.ownerId ? ` · ${who(card.ownerId)} has answered ${who(card.replay?.ask?.by) || 'the lead'} since` : ''}`;
      if (card.retiredAs === 'moved-on') return 'Its bird moved on to a newer request';
      return /^superseded\b/i.test(state) ? 'Superseded' : 'Cancelled';
    case 'closed':
      return card.closedAs === 'not-started' ? 'Closed when the swarm ended · never started' : 'Closed when the swarm ended · not verified';
  }
  if (/^blocked\b/i.test(state)) return clipWords(`Blocked: ${state.replace(/^blocked\s*:?\s*/i, '') || 'no reason given'}`, 120);
  if (card.waitingOn === 'input') return `Waiting for ${waiting || 'a reply'} to answer`;
  // R4: changes are requested by the bird that gave the REJECT (the card waits on its owner), and
  // only then. "!" on a card that waits for its verdict is its owner's own report of an open issue.
  // R12: a rework card with no owner says so (it is shown in To do, for the utilization pass to hand out).
  if (card.waitingOn === 'rework' || (card.badge === '!' && card.waitingOn !== 'review')) {
    const asked = card.reviewerId || (card.waitingOn === 'rework' ? rows(card.objections).at(-1)?.by : null);
    const by = asked && asked !== card.ownerId ? who(asked) : '';
    return `Changes requested${by ? ` by ${by}` : ''}${card.ownerId ? ` · ${who(card.ownerId)} to fix` : card.waitingOn === 'rework' ? ' · nobody assigned' : ''}`;
  }
  if (card.waitingOn === 'merge') return `Accepted by ${who(card.acceptedBy) || 'a judge'} · waiting for the merge into main`;
  if (card.lane === 'review') {
    if (row && /^(?:done|verified)\b/i.test(state) && !row.receipt) return 'Marked done in the room · no receipt (#event) cited yet';
    const reviewer = card.reviewerId || card.awaitingId;
    if (card.supersededBy && card.waitingOn === 'review') return `Waiting with the later head ${card.supersededBy}`;
    // R12: the bird reported back on a request; the one who asked has it to read. No verdict is owed.
    // (Asked at the terminal, or by someone who is no bird of this swarm: nobody to name.)
    if (card.replay?.report) return `Reported · waiting for ${reviewer ? who(reviewer) : 'whoever asked'}`;
    if (card.badge === '!' && !reviewer) return `${who(card.ownerId) || 'Its owner'} reported an open issue · waiting for a verdict`;
    if (card.proposal && card.waitingOn === 'review') return `Proposal · waiting for ${reviewer ? `${who(reviewer)}'s` : "the lead's"} choice`;
    if (reviewer) return `Waiting for ${who(reviewer)}'s verdict`;
    if (!card.ownerId && card.outsideTo?.length) return `Waiting for ${card.outsideTo.map(h => '@' + h).join(', ')}'s verdict (outside this swarm)`;
    const proposals = rows(card.candidates).length;
    if (proposals) return `${proposals} proposal${proposals === 1 ? '' : 's'} · waiting for a judge`;
    return 'Delivered · waiting for an independent verdict';
  }
  if (card.lane === 'doing') return `In progress${card.ownerId ? ` · ${who(card.ownerId)}` : ''}`;
  // Asked of birds in another swarm: name them, never a local stand-in (lead #10883).
  if (!card.ownerId && card.outsideTo?.length) return `Waiting for ${card.outsideTo.map(h => '@' + h).join(', ')} (outside this swarm)`;
  if (!card.ownerId && row && workLane(state) === 'doing') return 'In progress in the room · nobody assigned';
  if (!card.ownerId && card.sentTo?.length) return `Sent to ${card.sentTo.map(who).join(', ')}`;
  return card.ownerId ? `Not started · assigned to ${who(card.ownerId)}` : 'Not started · nobody assigned';
}

// Item 15 (founder: "i dont trust those cards, i must know if its for real and in real time").
// provenance: where a card comes from, a Work row of the room or one journal message (or a bird's
// own task); the bridge adds a link that opens that exact source. freshness: the last journal
// event that moved the card and when; the bridge adds `live` (a bird on it is working now).
function cardProvenance(card, row, origin) {
  if (row) return { kind: 'work-row', id: row.number, label: `Work row ${row.number}` };
  const seq = Number(/^post-(\d+)/.exec(card.id)?.[1]);
  if (Number.isSafeInteger(seq)) {
    const from = origin ? who(origin.beat.fromId) || '@' + plain(origin.message.from) : '';
    return { kind: 'message', id: seq, label: from ? `Message #${seq} from ${from}` : `Message #${seq}` };
  }
  if (card.id.startsWith('agent-')) return { kind: 'agent', id: card.ownerId, label: `${who(card.ownerId) || 'A bird'}'s current task` };
  return { kind: 'unknown', id: null, label: 'Source unknown' };
}

function candidateSummary(card, what, label) {
  const raw = rows(card.candidates).at(-1)?.summary;
  if (!plain(raw)) return '';
  const cleaned = plainLine(raw);
  if (cleaned.split(/\s+/).filter(Boolean).length < 3 || cleaned.length < 18) return '';
  const norm = s => words(String(s || '').replace(/^(?:explore|proposal|independent review of|help needed)\s*:?\s*/i, '')).map(fold).join(' ');
  const nw = norm(cleaned);
  if (!nw || nw === norm(what) || nw === norm(label)) return '';
  return cleaned;
}

function describeCards(slots, records, rowRefs) {
  const bySeq = new Map(records.map(record => [record.beat.seq, record]));
  for (const slot of slots) {
    const row = rowRefs.get(slot.card.id) || null;
    slot.card.provenance = cardProvenance(slot.card, row, bySeq.get(slot.origin));
    const lastEventId = slot.card.updatedSeq || row?.receipt || null;
    const at = lastEventId ? bySeq.get(lastEventId)?.message.ts : null;
    slot.card.freshness = { lastEventId, lastEventAt: at ? isoTime(at) : null };
  }
  for (const slot of slots) {
    const row = rowRefs.get(slot.card.id) || null;
    const what = cardWhat(slot, records, row);
    slot.card.what = what;
    // R12 (founder: "Works ... is a real failure of transparency"): no card is named by an id.
    const named = row ? rowLabel(withoutIds(row.task))
      : rowLabel(withoutIds(what.replace(/^(?:independent review of|proposal|explore|help needed)\s*:?\s*/i, '')), { colon: false }) || slot.card.title;
    const from = slot.card.provenance?.kind === 'message' ? /\bfrom (@\S+)/.exec(slot.card.provenance.label)?.[1] : '';
    // A title that names nothing ("R14", what is left of "R14 item 5 merged" once a list of item numbers is
    // dropped) gives way to the task's own first clause, and only then to who asked (lead #38707).
    const weak = text => /^work [0-9a-f]{8}$/i.test(text) || !/[a-z]{2}/i.test(text);
    const whole = weak(named) ? faceLabel(sentenceCase(withoutIds(plain(row ? row.task : what)
      .replace(/^(?:independent review of|proposal|explore|help needed)\s*:?\s*/i, '')).split(/\s*;\s+|\s+[—–]\s+/)[0])) : '';
    slot.card.label = !weak(named) ? named : !weak(whole) ? whole : (from ? `Request from ${from}` : 'Request');
    const summary = candidateSummary(slot.card, what, slot.card.label);
    if (summary) slot.card.summary = summary;
    else delete slot.card.summary;
    // The hover text of every card (round closure, the only reader of a row's detail, ran already).
    slot.card.detail = what;
  }
  const labels = new Map(slots.map(slot => [slot.card.id, slot.card.label]));
  // Only a card that waits for a choice is a proposal: once judged, taken back or merged it is not.
  for (const { card } of slots) if (card.proposal && !(card.lane === 'review' && card.waitingOn === 'review')) card.proposal = false;
  for (const slot of slots) slot.card.next = cardNext(slot.card, rowRefs.get(slot.card.id), id => labels.get(id));
}

// Prefer a thread's distinguishing word when several cards share a generic title.
function assignTags(cards) {
  const generic = new Set(['flock', 'stage', 'work', 'item', 'task', 'shared', 'live', 'swarm', 'goal', 'card', 'cards']);
  const options = cards.map(card => {
    // Longer words name the work better than "Top" or "And"; ties keep the title's order.
    const title = words(card.label || card.title).map(fold)
      .filter(word => word.length > 2 && !weakWords.has(word) && !stopWords.has(word))
      .sort((a, b) => Number(b.length >= 4) - Number(a.length >= 4));
    const thread = words(card.thread.replace(/^#?v\d+-/i, '')).map(fold);
    return { title, thread: thread.filter(word => !generic.has(word) && !stopWords.has(word)) };
  });
  const counts = new Map();
  for (const { title, thread } of options) {
    for (const word of new Set([...title, ...thread])) counts.set(word, (counts.get(word) || 0) + 1);
  }
  const used = new Set();
  cards.forEach((card, i) => {
    const { title, thread } = options[i];
    const candidates = [...title.filter(w => !generic.has(w)), ...thread, ...title];
    const tag = candidates.find(w => counts.get(w) === 1 && !used.has(w)) || candidates.find(w => !used.has(w)) || candidates[0] || 'work';
    used.add(tag);
    card.tag = spelling[tag] || tag[0].toUpperCase() + tag.slice(1);
  });
}

function compareCards(a, b) {
  return Number(a.lane === 'cancelled') - Number(b.lane === 'cancelled')
    || b.updatedSeq - a.updatedSeq || a.id.localeCompare(b.id);
}

/** How far behind the newest card a card still counts as fresh work (journal events). */
const FRESH_WINDOW = 1200;
function selectBoard(ranked, limit) {
  if (ranked.length <= limit) return ranked;
  // Lane diversity only boosts dated active-epoch cards; undated fallbacks or ancient orphan posts (>1200 events stale) yield to newer room work.
  const fresh = c => c.updatedSeq > 0 && (!c.id.startsWith('post-') || (ranked[0]?.updatedSeq ?? 0) - c.updatedSeq <= FRESH_WINDOW);
  // R12: open work that moved lately is seated first, newest first; Done cards fill the seats that are left.
  const moving = ranked.filter(c => isOpen(c) && fresh(c));
  const representatives = new Set([ranked[0], ranked.find(c => c.badge === '?' && fresh(c))]);
  for (const lane of ['doing', 'review', 'todo', 'done']) representatives.add(ranked.find(c => c.lane === lane && fresh(c)));
  const visible = new Set([...new Set([...moving, ...representatives, ...ranked])].filter(Boolean).slice(0, limit));
  return ranked.filter(c => visible.has(c));
}

/** Derive the shared pinboard independently of the replay budget. Only named work
 * or an observed post can introduce a card; an idle participant never completes one. */
export function distillBoardCards({ room = null, agents = [], events = [], idByHandle = new Map(), maxCards = 6, mergedHeads = null, mergeApprover = null, leadId: namedLead = null, workItems = null } = {}) {
  const limit = Number.isFinite(maxCards) ? Math.max(0, Math.floor(maxCards)) : 6;
  if (!limit) return [];
  const ids = new Map();
  for (const agent of rows(agents)) {
    if (!plain(agent?.id)) continue;
    for (const name of [agent.id, agent._rawName, agent.base_name, agent.name, agent.id.split('/').at(-1)]) {
      if (plain(name)) ids.set(fold(name), agent.id);
    }
  }
  for (const [handle, id] of idByHandle) if (plain(handle) && plain(id)) ids.set(fold(handle), id);
  const leadId = rows(agents).find(a => a?.isLead || a?._isLead)?.id || null;
  const one = value => {
    const key = fold(value).replace(/^@/, '');
    return ids.get(key) || (key === 'lead' ? leadId : null);
  };
  // "@hone, @riko" or "@hone prompts, lead generation": the first participant named owns the card.
  const resolve = value => one(value) || String(value ?? '').split(/[\s,;&+/]+/).map(one).find(Boolean) || null;
  const journal = replayJournal(events, idByHandle.size ? idByHandle : ids);
  const { records } = journal;
  const seeds = new Map();
  const rowRefs = new Map();
  const workThread = /(?:^|[\s(`])#([a-z][\w-]*)/i;
  let rowNumber = 0;
  for (const row of rows(room?.work)) {
    rowNumber++;
    if (!row || (!plain(row.task) && !plain(row.artifact))) continue;
    const files = artifactPaths(row.artifact);
    const state = plain(row.state);
    const thread = plain(row.thread) || workThread.exec(state)?.[1] || workThread.exec(plain(row.task))?.[1] || '';
    // A thread-only work definition has no finer artifact scope. An artifact-backed
    // row instead needs a path, named subject or linked post to identify a move.
    const key = (thread && (!files.length || plain(row.thread)) ? 'topic-' : 'work-') + fingerprint(fold(row.task) + '|' + thread);
    const card = makeCard(key, row.task, files, thread, resolve(row.owner));
    const refs = [...state.matchAll(/#(\d+)\b/g)].map(m => Number(m[1]));
    const seq = Math.max(0, ...refs.filter(Number.isSafeInteger));
    const reported = workLane(state);
    const lane = reported === 'done' && !seq ? 'review' : reported;
    const badge = lane === 'done' ? '✓' : /^blocked\b/i.test(state) ? '!' : null;
    const fixed = /^(?:fixed|patched|fix applied)\b/i.test(state);
    if (seq || lane !== 'todo') card.replay.checkpoints.push({ seq, lane, badge, fixed });
    seeds.set(card.id, card);
    rowRefs.set(card.id, { task: plain(row.task), state, number: rowNumber, receipt: seq || null });
  }

  const observed = new Set(journal.evidence.keys());
  for (const [kind, summaries] of [['help', room?.openRequests], ['handoff', room?.handoffs]]) {
    for (const summary of rows(summaries)) {
      const seq = Number(summary?.eventId);
      if (!Number.isSafeInteger(seq) || seq < 1 || observed.has(seq)) continue;
      if (kind === 'help' && optionOnlyHelp(summary.body)) continue;
      const files = artifactPaths(summary.artifact || summary.body);
      const thread = plain(summary.thread);
      const claimed = kind === 'help' && summary.status === 'claimed';
      const sender = resolve(summary.from);
      const recipients = [...new Set(rows(summary.to))];
      const recipient = resolve(unique(recipients));
      if (recipients.length === 1 && (fold(recipients[0]) === fold(summary.from) || (sender && sender === recipient))) continue;
      const pathKeys = files.map(fingerprint);
      const matches = pathKeys.length ? [...seeds.values()].filter(c => /^(?:work|topic)-/.test(c.id)
        && pathKeys.every(key => c.id.split('.').includes(key))) : [];
      const matching = (thread && unique(matches.filter(c => c.thread === thread))) || unique(matches);
      const card = matching || makeCard('post-' + seq, plain(summary.body) || plain(summary.nextAction), files, thread, null);
      // The request dates the question. A summary-only claimant has no dated claim.
      const checkpoint = { seq, lane: lanes[kind], badge: badges[kind], awaitingId: recipient,
        waitingOn: kind === 'handoff' ? 'review' : 'input', hasDeliverable: Boolean(files.length || plain(summary.artifact)) };
      if (kind === 'handoff') {
        if (sender) checkpoint.ownerId = sender;
        checkpoint.reviewerId = recipient;
      } else if (claimed) {
        checkpoint.claimedBy = resolve(summary.claimedBy);
        if (reviewOnlyRequest(summary.body)) checkpoint.reviewOnlyClaim = true;
      }
      card.replay.checkpoints.push(checkpoint);
      card.thread ||= thread;
      card.deliverable ||= deliverableName(files, summary.artifact);
      seeds.set(card.id, card);
    }
  }
  // Agent context is a fallback. Dispatch tags can also appear on the author's card,
  // so prefer the journal's actual assignee whenever the artifact is already present.
  const assignments = records.filter(r => r.beat.beatKind === 'dispatch' || r.message.judgeRequest).filter(r => {
    r.subject ??= boardSubject(r);
    return r.subject.task || r.subject.explicitFiles;
  });
  // An agent's context that only lists its Work rows ("Task A · Task B") is those rows.
  const rowTasks = new Set(rows(room?.work).map(row => fold(row?.task)).filter(Boolean));
  for (const agent of rows(agents)) {
    if (!plain(agent?.task) && !plain(agent?.artifact)) continue;
    if (plain(agent.task) && plain(agent.task).split(' · ').every(part => rowTasks.has(fold(part)))) continue;
    const files = artifactPaths(agent.artifact);
    const title = boardTitle(agent.task, files);
    const pathKeys = files.map(fingerprint);
    const agentId = resolve(agent.id);
    if (assignments.some(({ subject, message, beat }) => {
      if (message.judgeRequest) {
        // The reviewer's or coordinator's context can echo the invitation's
        // artifact. Preserve independently named implementation work.
        if (beat.fromId !== agentId && !beat.toIds.includes(agentId)) return false;
        if (plain(agent.task) && fold(agent.task) !== fold(subject.task) && !reviewOnlyRequest(agent.task)) return false;
      }
      return pathKeys.length ? pathKeys.some(key => subject.pathKeys.includes(key)) : subject.task && fold(subject.task) === fold(agent.task);
    })) continue;
    if ([...seeds.values()].some(c => pathKeys.length ? pathKeys.some(key => c.id.split('.').includes(key))
      : c.title === title && c.ownerId === resolve(agent.id))) continue;
    const card = makeCard('agent-' + fingerprint(agent.id + '|' + fold(agent.task)), agent.task, files, '', agentId);
    seeds.set(card.id, card);
  }
  const definitions = qualifyReferences(seeds);
  const ctx = replayContext({ leadId: plain(namedLead) || leadId, workItems });
  const { slots, moves, linked } = replayBoard(records, definitions, { create: true, ctx });
  // The reviewed card carries its judge deliveries, so a replay of the published board places them too.
  for (const item of ctx.judgeItems.values()) {
    const slot = linked.get(item.seq);
    if (slot?.card.replay) slot.card.replay.judgeItems = [...rows(slot.card.replay.judgeItems).filter(it => it.seq !== item.seq), { seq: item.seq, thread: item.thread, kind: item.kind }];
  }
  settleAnsweredRequests(slots, records, linked);
  closeAcceptedRounds(slots, records, linked);
  coverEarlierHeads(slots, records);
  markSuperseded(slots, records);
  shareHandIns(slots, records);
  holdForMerge(slots, mergedHeads, mergeApprover, handle => ids.get(fold(handle)) || idByHandle.get(handle) || null);
  mergeWithLatest(slots, records);
  withdrawItems(slots);
  describeCards(slots, records, rowRefs);
  // M1: what birds found on a card's thread rides on the card (newest first), FINDING or GUESS.
  const shared = findingsIn(events);
  if (shared.length) {
    for (const slot of slots) {
      const found = findingsForThread(shared, slot.card.thread);
      if (found.length) slot.card.findings = found;
    }
  }
  // Definitions occupy the initial slots. A newly learned thread can change
  // which earlier dispatches match when replay starts from the published board.
  const sameThreads = definitions.every((card, i) => card.thread === slots[i].card.thread);
  const ranked = slots.map(({ card, reviewSeq, submissionSeq, needsHandoff, contributors, amsActive, judgeIds, autoReview, handedTo, submissionReviewers, reviewClaimants, counterfactualSeqs, doubt, acceptedHeads, judgeAsker, citedSeat }) => {
    if (acceptedHeads?.length) card.replay.acceptedHeads = acceptedHeads;
    if (judgeAsker) card.replay.judgeAsker = judgeAsker;
    if (citedSeat) card.replay.citedSeat = true;
    // Still waiting at the delivery the verdict was about: the question is open.
    if (doubt && card.lane === 'review' && card.waitingOn === 'review' && doubt.seq > (submissionSeq || reviewSeq || 0)) card.unplacedVerdict = doubt;
    if (reviewSeq) card.replay.reviewSeq = reviewSeq;
    if (submissionSeq !== reviewSeq) card.replay.submissionSeq = submissionSeq;
    if (needsHandoff) card.replay.needsHandoff = true;
    if (contributors.size) card.replay.contributors = [...contributors];
    if (amsActive) card.replay.amsActive = true;
    if (judgeIds) card.replay.judgeIds = [...judgeIds];
    if (autoReview) card.replay.autoReview = true;
    if (handedTo?.length) card.replay.handedTo = [...handedTo];
    if (submissionReviewers) card.replay.submissionReviewers = [...submissionReviewers];
    if (reviewClaimants.length) card.replay.reviewClaimants = reviewClaimants;
    if (counterfactualSeqs.length) card.replay.counterfactualSeqs = counterfactualSeqs;
    return card;
  }).sort(compareCards);
  assignTags(ranked);
  const board = selectBoard(ranked, limit);
  // Open message cards past the visible cap still count against completion.
  Object.defineProperty(board, 'openBeyondCap', { value: ranked.filter(c => !board.includes(c) && isOpenMessageCard(c)).length });
  // The board never hides work silently: how many live cards (not retired) sit past the cap,
  // and how many of those are still open.
  const beyond = ranked.filter(c => !board.includes(c) && c.lane !== 'cancelled');
  Object.defineProperty(board, 'hidden', { value: { count: beyond.length, open: beyond.filter(c => ['todo', 'doing', 'review'].includes(c.lane)).length } });
  // A retirement can free the last visible seat. Carry its definition through
  // JSON so replay can fill that same seat with the original card before retirement.
  const retired = ranked.filter(c => c.lane === 'cancelled' && c.updatedSeq && !board.includes(c));
  if (retired.length) board[0].replay.retired = retired.map(({ id, title, tag, thread, replay }) => ({ id, title, tag, thread, replay }));
  // Hidden siblings affect ambiguous matches. Use the same routing as a
  // JSON-round-tripped board when the visibility cap removes any slots.
  const projection = board === ranked && sameThreads ? { moves, linked, slots } : replayBoard(records, board, { live: true, ctx });
  boardHistory.set(board, { journal, ...projection, ctx, boardStamp: JSON.stringify(board) });
  return board;
}
