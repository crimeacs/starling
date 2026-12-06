import { buildMessageThreads, optionOnlyHelp } from './project-hcom.mjs';
import { declinesReview } from './room-brief.mjs';
import { authoredLines, parseAmsSignal } from './ams.mjs';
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
const deliveryReport = { test: prose => /^(?:item\s+\d+[a-z]?\s+done\b|done\s*:)/i.test(prose) || /^DONE\b/.test(prose) };
function classify(message, idByHandle) {
  const prose = (message.prose ??= authoredProse(message.text)).replace(/^(?:\[phase:\s*(?:explore|prove|build|judge|backtrack)\]\s*)+/i, '');
  // A swarm lifecycle marker (`./starling end`) is bookkeeping: it never moves or creates a card.
  if (SWARM_LIFECYCLE_MARKER.test(prose)) return 'sync';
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
    for (const line of prose.split('\n')) {
      const assertion = line.trim();
      if (/^handoff\s*:/i.test(assertion)) message.authoredWork = 'handoff';
      else if (!message.authoredWork && (fixReport.test(assertion) || fixedSubject.test(assertion))) message.authoredWork = 'fix';
    }
  }
  const first = prose.split(/(?<=[.!?])(?:\s+|$)|\n/, 1)[0].trim();
  if (/^(?:(?:cancelled|canceled|superseded)\s*:|\[(?:cancelled|canceled|superseded)\])/i.test(prose)) return 'cancelled';
  if (optionOnlyHelp(message.text)) return 'sync';
  if (message.isHelpRequest || /^open help request\b/i.test(prose)) return 'help';
  if (/^handoff\s*:/i.test(prose)) return 'handoff';
  // "ITEM 23 DONE: …", "done: …" or "DONE …" opens a delivery report: the work is handed back
  // for its requester's verdict. Words inside it ("grounds the failed session", "remain unknown")
  // describe the delivery and are never an objection (lead #10308).
  if (deliveryReport.test(prose)) return 'handoff';
  // R12: "Progress: …" opens a bird's own status report: what it did and what it is on now. Its words
  // ("confirmed", "fails") are neither a verdict nor an objection on anyone's card.
  if (/^progress\s*:/i.test(prose) && !signal?.verdict && !signal?.candidate && !signal?.objection) return 'progress';
  // R12 (lead #35757, from ibis #35752). A task title that states a finished fact ("dipper-r8 merged",
  // "R4 is on main", "stand by") is an announcement: it asks nobody for anything, so it opens no card.
  // A decline ("Nothing to take here (…)", "No verdict: there is nothing to judge") hands nothing in, so
  // it moves no card to Review, whatever it says it checked along the way.
  if (!signal?.verdict && !signal?.candidate && !signal?.objection && !message.judgeRequest
    && (announces(message.text) || declinesWork.test(prose))) return 'sync';
  if (claimLead.test(first) && !first.endsWith('?')) return 'claim';
  const request = message.intent === 'request';
  if (assignment.test(prose) || (request && (directive.test(prose) || /\bfile ownership\s*:/i.test(first)))) return 'dispatch';
  if (signal?.objection || signal?.verdict === 'REJECT') return 'finding';
  if (signal?.verdict === 'ACCEPT' && !signal.candidate) return 'verified';
  if (signal?.candidate) return 'candidate';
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
  const senderId = idByHandle.get(message.from) || idByHandle.get(message.from.toLowerCase());
  const isLead = message.senderKind === 'external' || /^(?:lead|operator|bigboss)$/i.test(message.from)
    || (senderId && senderId === idByHandle.get('lead'));
  if (request && (isLead || !prose.endsWith('?'))) return 'dispatch';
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
      if (!peerParent && (message.judgeRequest || message.ams?.verdict === 'REJECT')) {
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
  const slots = history ? history.slots.map(slot => ({ ...slot, card: { ...slot.card }, contributors: new Set(slot.contributors) }))
    : cards.filter(c => typeof c?.id === 'string').map(c => boardSlot(c));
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

// A judge can withdraw their decision, and a coordinator can update their own review assignment.
function isOwnReviewReply(message, prior) {
  const parent = prior?.message;
  const reassigns = message.judgeRequest && (parent?.judgeRequest || prior?.kind === 'dispatch');
  const withdraws = message.ams?.verdict === 'REJECT' && parent?.ams?.verdict === 'ACCEPT';
  if ((!reassigns && !withdraws) || !message.replyId || !parent.replyId || message.senderKind !== 'instance' || message.author !== parent.author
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
    if (card.badge === '?' || card.badge === '!') summary.blocked++;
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
  return rows(cards).map(card => {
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
  if (!['dispatch', 'finding', 'verified'].includes(beat.beatKind) || message.ams?.verdict || message.ams?.objection || message.ams?.candidate) return false;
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
  return held.length === 1 && isResubmission(held[0], record, ctx) ? held[0] : null;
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
  return judged && slot.judgeIds?.includes(beat.fromId) ? slot : undefined;
}

// "@btwx give me the exact deploy runbook for the branch to shadow: files, backups" reads "Exact deploy runbook".
function askTask(text) {
  const first = plainLine(String(text || '').replace(/^\s*(?:@[\w-]+[,:]?\s+)+/, ''))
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
function judgeSubject(text) {
  const quoted = /\bJUDGE REVIEW\b[^\n]*?\bfor\s+"([^"\n]{3,80})"/i.exec(String(text || ''))?.[1];
  if (quoted && !/^\[?starling-work:/i.test(quoted)) return quoted.trim();
  const lines = String(text || '').split(/\r?\n/);
  const end = lines.findLastIndex(line => /^\s*-\s*'VERDICT:/.test(line) || /\breturn an explicit verdict\b/i.test(line));
  if (end < 0) return '';
  const own = lines.slice(end + 1).map(line => line.trim()).find(line => line && !/^\[[^\]]*\]$/.test(line)) || '';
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
  const eligible = slots.filter(slot => (!slot.origin || slot.origin <= beat.seq)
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
    resubmittedSeq: historical ? 0 : card.replay?.resubmittedSeq ?? 0,
    amsActive: !historical && Boolean(card.replay?.amsActive || card.candidates?.length || card.counterfactuals),
    judgeIds: !historical && Array.isArray(card.replay?.judgeIds) ? card.replay.judgeIds : null,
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

function applyBoardMove(slot, { message, beat, parentSeq, reviewOnlyClaim, parentKind }, subject) {
  const card = slot.card;
  const kind = beat.beatKind;
  const note = kind === 'counterfactual' || (kind === 'sync' && message.ams?.phase);
  const submission = kind === 'candidate' || kind === 'handoff';
  if ((!lanes[kind] && !note) || card.lane === 'cancelled' || beat.seq <= card.updatedSeq) return null;
  if (kind === 'dispatch' && card.lane !== 'todo') return null;
  if (card.lane === 'done' && message.judgeRequest && beat.toIds.length && beat.toIds.every(id => slot.contributors.has(id))) return null;
  if (kind === 'help' && card.lane !== 'todo' && card.lane !== 'doing') return null;
  // R12: a progress report moves only a card its sender holds, and only one that is not delivered yet.
  if (kind === 'progress' && (!beat.fromId || !['todo', 'doing'].includes(card.lane) || (card.ownerId && card.ownerId !== beat.fromId))) return null;
  // A review may be requested against the original assignment or the current revision.
  if (message.judgeRequest && (message.hasReplyTo || message.hasReplyToLocal)) {
    if (!parentSeq || (parentKind !== 'dispatch' && parentSeq < slot.submissionSeq)) return null;
  }
  // A stale or declined invitation grants neither review authority nor the right to reassign it.
  if (parentKind === 'judge' && (message.judgeRequest || message.ams?.verdict) && parentSeq !== slot.reviewSeq) return null;
  const reviewsSubmission = parentSeq === slot.submissionSeq && slot.judgeIds?.includes(beat.fromId);
  if (parentSeq && ((kind === 'verified' && parentSeq < slot.reviewSeq && !reviewsSubmission) ||
      (kind === 'finding' && parentSeq < slot.submissionSeq))) return null;
  if (kind === 'verified' && (!beat.fromId || (card.verifiedBy === 'room' && beat.fromId === card.ownerId))) return null;
  if ((note || kind === 'candidate') && !beat.fromId) return null;
  const invited = slot.judgeIds ?? slot.submissionReviewers;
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
  const peerReport = Boolean(beat.fromId && beat.fromId !== card.ownerId && (card.ownerId || invited?.includes(beat.fromId)));
  const selfReport = !peerReport || slot.contributors.has(beat.fromId);
  // Self-acceptance must not displace the submission an outside judge is reviewing.
  if (kind === 'verified' && message.ams?.verdict === 'ACCEPT' && slot.contributors.has(beat.fromId)) return null;
  if (kind === 'verified' && peerReport) {
    if (selfReport && (card.lane === 'review' || card.lane === 'done')) return null;
    if (!selfReport && (card.lane !== 'review' || slot.needsHandoff)) return null;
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
    if (submission) {
      if (message.judgeRequest) {
        slot.judgeIds = beat.toIds;
        slot.judgeAsker = beat.fromId;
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
    const withdrawn = reopened && card.judgedBy === beat.fromId && message.ams?.verdict === 'REJECT';
    if (peerReport && (card.lane === 'review' || slot.needsHandoff || withdrawn)) {
      if (card.lane === 'review' || withdrawn) card.reworkCount++;
      lane = 'doing';
      waitingOn = 'rework';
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

// An interim test report in an AMS review is an update. Keep the raw classifier
// independent of board history; live and replay both render this card's result.
function boardOutcome(slot, record, subject, ctx = {}) {
  const { message, beat } = record;
  const { card } = slot;
  // A "Resume active slice" nudge is a reminder to the card's owner: it is filed under the card and moves nothing.
  if (ctx.judgeItems?.get(beat.seq)?.kind === 'resume') return null;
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
    slot.resubmittedSeq = beat.seq;
    if (card.replay?.report) delete card.replay.report;
    return { cardId: card.id, targetLane: lane };
  }
  // R12: the bird a request went to reports back. Whatever the report says ("one blocker", "the suite fails
  // outside staging"), it is that bird's delivery, and the card waits for whoever asked. While a third
  // reviewer has it, a report to the requester changes nothing.
  if (slot.ask && beat.fromId === slot.ask.to && ['finding', 'verified'].includes(beat.beatKind) && !message.ams?.verdict && isOpen(card)) {
    if (card.lane === 'review' && card.reviewerId && card.reviewerId !== slot.ask.by) return null;
    const lane = applyBoardMove(slot, { ...record, beat: { ...beat, beatKind: 'handoff' } }, subject);
    if (!lane) return null;
    card.reviewerId = card.awaitingId = slot.ask.by;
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
  const targetLane = applyBoardMove(slot, record, subject);
  if (targetLane === 'done' && message.ams?.verdict === 'ACCEPT') slot.acceptedSeq = beat.seq;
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

function matchOrPost(slots, record, subject, parent, ctx = {}) {
  const reviewed = reviewedSlot(slots, record, parent, ctx);
  if (reviewed !== undefined) return reviewed;
  if (ctx.cited) return ctx.cited;
  if (record.ownReviewReply) {
    if (!parent || (record.message.displayThread && parent.card.thread && record.message.displayThread !== parent.card.thread)
      || (subject.explicitFiles && !subject.pathKeys.every(key => parent.pathKeys.includes(key)))) return null;
    if (record.message.judgeRequest) return parent;
    return parent.acceptedSeq === record.parentSeq && parent.card.lane === 'done'
      && parent.card.judgedBy === record.beat.fromId ? parent : null;
  }
  const ask = isLeadAsk(record, ctx);
  // R12: the lead's next request to the same bird on the thread replaces its earlier one there, and the
  // progress card that bird opened there: the lead moved on. Marked in journal order, so nothing after
  // this request is filed under the old one; closed when the board is settled.
  if (ask) {
    for (const slot of slots) {
      const holder = slot.ask?.to || slot.progressBy;
      if (!slot.movedOn && slot.origin && slot.origin < record.beat.seq && holder === record.beat.toIds[0]
        && slot.card.thread === record.message.displayThread && (!slot.ask || slot.ask.by === record.beat.fromId)) slot.movedOn = record.beat.seq;
    }
  }
  const match = handInOnOwnCard(slots, record, parent, ctx) || findBoardCard(slots, record, subject, parent, { ...ctx, ask }) || ownSubmission(slots, record, ctx);
  if (match) return match;
  const { message, beat } = record;
  const kind = beat.beatKind;
  // R12: a bird's progress report with no card of its own to move opens one, in Doing, held by that bird.
  const progress = kind === 'progress' && Boolean(beat.fromId && beat.fromId !== ctx.leadId && message.displayThread);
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
  // so beat.fromId is null there and a test of fromId alone never fired (R8; bainintro showed a card whose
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
  if (ask) card.replay.ask = { by: beat.fromId, to: beat.toIds[0] };
  if (progress) card.replay.progressBy = beat.fromId;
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
  if (replay) card.replay = replay;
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
function settleAnsweredRequests(slots, records, linked) {
  const bySeq = new Map(records.map(record => [record.beat.seq, record]));
  const workRows = slots.filter(slot => /^(?:work|topic)-/.test(slot.card.id));
  const close = (slot, point) => {
    slot.card.replay.checkpoints.push(point);
    applyCheckpoint(slot, point, true);
  };
  // R12: a request the lead has replaced (see matchOrPost) is retired, never Done. A card that waits for a
  // third reviewer keeps waiting; a Done card stays Done.
  const movedOnAt = slot => !slot.movedOn || !isOpen(slot.card)
    || (slot.card.lane === 'review' && slot.card.reviewerId && slot.card.reviewerId !== (slot.ask?.by ?? null)) ? 0 : slot.movedOn;
  for (const slot of slots) {
    const { card } = slot;
    if (!slot.origin || !card.replay) continue;
    const next = movedOnAt(slot);
    if (next) {
      close(slot, { seq: Math.max(card.updatedSeq, next), lane: 'cancelled', badge: null, retiredAs: slot.ask ? 'answered' : 'moved-on' });
      continue;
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
    // A verdict or report the replay placed on another card answers that card, not this one.
    const ours = answers.filter(record => !linked.get(record.beat.seq) || linked.get(record.beat.seq) === slot);
    const verdict = ours.filter(record => record.message.ams?.verdict).at(-1);
    const judge = verdict?.beat.fromId;
    // A review request is accepted by its reviewer; assigned work by someone other than its assignee.
    const independent = judge && judge !== card.ownerId
      && (origin.message.judgeRequest || kind === 'handoff' ? recipients.has(judge) : !recipients.has(judge));
    // R12: a verdict older than the latest resubmission judged an earlier revision (#27709 against #33700).
    if (verdict?.message.ams.verdict === 'ACCEPT' && independent && verdict.beat.seq > (slot.resubmittedSeq || 0)) {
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
    // A CANDIDATE is delivered work too (rule 15: "CANDIDATE: … [artifact: …]" retired its task as "Answered · nothing left").
    if (own.some(record => ['fix', 'handoff', 'candidate'].includes(record.beat.beatKind))) continue;
    const latest = new Map(own.map(record => [record.beat.fromId, record]));
    if (latest.size === recipients.size && [...latest.values()].every(record => !['claim', 'help', 'finding', 'progress'].includes(record.beat.beatKind))) {
      close(slot, { seq: Math.max(card.updatedSeq, ...[...latest.values()].map(record => record.beat.seq)), lane: 'cancelled', badge: null, retiredAs: 'answered' });
    }
  }
}

// Threads of one round: "wave7b-prove" and "wave7b-judge" share the round "wave7b".
const threadRound = thread => fold(thread).replace(/^#/, '').replace(/-(?:explore|prove|build|judge|review|exec|fix)$/, '');

// Parallel explorations are one round. A lead fans an explore out to several birds at once,
// one thread per slice ("top100-w2-orbit", "top100-w2-sim"), and the round's judge then runs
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
  for (const record of records) {
    const { message, beat, parentSeq } = record;
    const { seq, beatKind: kind } = beat;
    advanceCheckpoints(seq - 1);
    senders.set(seq, beat.fromId);
    if (kind === 'handoff') handoffAudience.set(seq, message.deliveredTo);
    if (canRouteReport(message, kind, parentSeq, handoffAudience.get(parentSeq))) {
      const subject = record.subject ??= boardSubject(record);
      const cited = citedHandIn(record, linked, senders);
      const slot = matchOrPost(slots, record, subject, linked.get(parentSeq), cited ? { ...ctx, cited } : ctx);
      if (slot) {
        linked.set(seq, slot);
        const result = boardOutcome(slot, record, subject, ctx);
        if (result && (create || result.beatKind || visible.has(slot.card.id))) moves.set(seq, result);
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
    const subjectLine = reviewed || (names ? said : '') || (plainFile ? '' : file) || said || file || threadName(message.displayThread);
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
      const by = card.judgedBy || card.verifiedBy;
      if (by && by !== 'room') return `Done · verified by ${who(by)}`;
      return row?.receipt ? `Done · receipt #${row.receipt} in the room` : 'Done';
    }
    case 'cancelled':
      if (card.retiredAs === 'merged') return `Folded into "${labelOf(card.mergedInto) || 'another card'}"`;
      if (card.retiredAs === 'answered') return 'Answered · nothing left';
      if (card.retiredAs === 'moved-on') return 'Its bird moved on to a newer request';
      return /^superseded\b/i.test(state) ? 'Superseded' : 'Cancelled';
    case 'closed':
      return card.closedAs === 'not-started' ? 'Closed when the swarm ended · never started' : 'Closed when the swarm ended · not verified';
  }
  if (/^blocked\b/i.test(state)) return clipWords(`Blocked: ${state.replace(/^blocked\s*:?\s*/i, '') || 'no reason given'}`, 120);
  if (card.waitingOn === 'input') return `Waiting for ${waiting || 'a reply'} to answer`;
  // R12: who has to make the changes, and who asked for them. awaitingId on a rework card is the owner.
  if (card.waitingOn === 'rework') {
    const by = card.reviewerId || rows(card.objections).at(-1)?.by;
    return `Changes requested${card.ownerId ? ` of ${who(card.ownerId)}` : ''}${by && by !== card.ownerId ? ` by ${who(by)}` : ''}${card.ownerId ? '' : ' · nobody assigned'}`;
  }
  if (card.badge === '!') return `Changes requested${waiting ? ` by ${waiting}` : ''}`;
  if (card.lane === 'review') {
    if (row && /^(?:done|verified)\b/i.test(state) && !row.receipt) return 'Marked done in the room · no receipt (#event) cited yet';
    const reviewer = card.reviewerId || card.awaitingId;
    // R12: the bird reported back on a request; the one who asked has it to read. No verdict is owed.
    if (card.replay?.report && reviewer) return `Reported · waiting for ${who(reviewer)}`;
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
    slot.card.label = /^work [0-9a-f]{8}$/i.test(named) || !/[a-z]{2}/i.test(named) ? (from ? `Request from ${from}` : 'Request') : named;
    const summary = candidateSummary(slot.card, what, slot.card.label);
    if (summary) slot.card.summary = summary;
    else delete slot.card.summary;
    // The hover text of every card (round closure, the only reader of a row's detail, ran already).
    slot.card.detail = what;
  }
  const labels = new Map(slots.map(slot => [slot.card.id, slot.card.label]));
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

function selectBoard(ranked, limit) {
  if (ranked.length <= limit) return ranked;
  // Lane diversity only boosts dated active-epoch cards; undated fallbacks or ancient orphan posts (>1200 events stale) yield to newer room work.
  const fresh = c => c.updatedSeq > 0 && (!c.id.startsWith('post-') || (ranked[0]?.updatedSeq ?? 0) - c.updatedSeq <= 1200);
  // R12: open work that moved lately is seated first, newest first; Done cards fill the seats that are left.
  const moving = ranked.filter(c => isOpen(c) && fresh(c));
  const representatives = new Set([ranked[0], ranked.find(c => c.badge === '?' && fresh(c))]);
  for (const lane of ['doing', 'review', 'todo', 'done']) representatives.add(ranked.find(c => c.lane === lane && fresh(c)));
  const visible = new Set([...new Set([...moving, ...representatives, ...ranked])].filter(Boolean).slice(0, limit));
  return ranked.filter(c => visible.has(c));
}

/** Derive the shared pinboard independently of the replay budget. Only named work
 * or an observed post can introduce a card; an idle participant never completes one. */
export function distillBoardCards({ room = null, agents = [], events = [], idByHandle = new Map(), maxCards = 6, leadId: namedLead = null, workItems = null } = {}) {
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
  const ranked = slots.map(({ card, reviewSeq, submissionSeq, needsHandoff, contributors, amsActive, judgeIds, submissionReviewers, reviewClaimants, counterfactualSeqs, judgeAsker, resubmittedSeq }) => {
    if (judgeAsker) card.replay.judgeAsker = judgeAsker;
    if (resubmittedSeq) card.replay.resubmittedSeq = resubmittedSeq;
    if (reviewSeq) card.replay.reviewSeq = reviewSeq;
    if (submissionSeq !== reviewSeq) card.replay.submissionSeq = submissionSeq;
    if (needsHandoff) card.replay.needsHandoff = true;
    if (contributors.size) card.replay.contributors = [...contributors];
    if (amsActive) card.replay.amsActive = true;
    if (judgeIds) card.replay.judgeIds = [...judgeIds];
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
