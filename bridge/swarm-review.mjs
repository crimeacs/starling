// R4 (founder, 2026-12-06: "its not my attention they will get, we need to deal with it within a
// swarm"). A card that waits in Review is the swarm's work, not the rider's and not something the
// lead has to remember. For each such card Starling keeps one work-queue item of type "review",
// keyed by the card and the head it submitted:
//
//   open      no free bird yet that did not work on the card (it waits in the queue), or nobody
//             can judge it at all (review.stuck: the one case the rider is asked to decide);
//   claimed   the scheduler sent the invitation to a free bird (see reviewInvitation);
//   done      the card left Review at that head: accepted, rejected, redelivered, merged or retired.
//
// A head that is already in main is reviewed (its merge receipt closes the card), and a card whose
// judge a person dispatched stays with that judge: neither gets an invitation. A judge that runs out
// of capacity gives the review back to this queue; it is never a capacity takeover.
//
// The verdict itself is read from the journal by the board adapter (adapter/visual-beats.mjs): the
// invitation names the card and the head, the judge answers "VERDICT: ACCEPT|REJECT — <head>".
// This module never moves a card.
import { execFile, execFileSync } from 'node:child_process';
import { createRequest, handleOf, judgeable } from './swarm-work.mjs';
import { dispatchText, parseAmsSignal, verdictLine } from '../adapter/ams.mjs';

const SHA_TOKEN_RE = /\b(?:(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,64}|[0-9a-f]{12,64})\b/gi;
const ARTIFACT_SHA_RE = /\[artifact-sha256\s*:\s*([0-9a-f,\s]+)\]/gi;

function shaMatches(a, b) {
  const x = String(a || '').trim().toLowerCase();
  const y = String(b || '').trim().toLowerCase();
  return x.length >= 7 && y.length >= 7 && (x.startsWith(y) || y.startsWith(x));
}

/**
 * Bind a judge VERDICT line strictly to the card's current submitted commit head or artifact SHA-256.
 * Rejects verdicts that cite a stale/mismatched SHA (and, when `requireSha` is true, verdicts that omit a SHA).
 */
export function validateVerdictSha({ card, verdictText = '', requireSha = false } = {}) {
  const signal = parseAmsSignal(verdictText);
  if (!signal.verdict) return { ok: false, reason: 'no_verdict', expected: [], named: [] };
  const line = verdictLine(verdictText);
  const named = [...new Set([...line.matchAll(SHA_TOKEN_RE)].map(m => m[0].toLowerCase()))];
  const expected = [];
  if (card?.head) expected.push(String(card.head).trim().toLowerCase());
  for (const digest of Array.isArray(card?.artifactShas) ? card.artifactShas : []) {
    if (digest) expected.push(String(digest).trim().toLowerCase());
  }
  for (const m of String(card?.detail || '').matchAll(ARTIFACT_SHA_RE)) {
    for (const part of m[1].split(',')) {
      const clean = part.trim().toLowerCase();
      if (clean.length >= 7) expected.push(clean);
    }
  }
  const uniqExpected = [...new Set(expected)];
  if (!uniqExpected.length) return { ok: true, reason: 'no_expected_sha', expected: [], named };
  if (!named.length) {
    return requireSha
      ? { ok: false, reason: 'missing_verdict_sha', expected: uniqExpected, named }
      : { ok: true, reason: 'unpinned_verdict', expected: uniqExpected, named };
  }
  const matched = named.some(n => uniqExpected.some(e => shaMatches(n, e)));
  if (!matched) {
    return {
      ok: false,
      reason: 'stale_verdict_sha',
      expected: uniqExpected,
      named,
      summary: `Rejected stale VERDICT (${signal.verdict}): named ${named.join(', ')} does not match current head/artifact SHA ${uniqExpected.join(', ')}`,
    };
  }
  return { ok: true, reason: 'sha_matched', expected: uniqExpected, named };
}

const LIVE = new Set(['active', 'listening', 'blocked', 'launching']);
const MAX_QUOTE = 1200;
const current = (item, entry) => item.swarm === entry.id && item.startedAt === (entry.goal?.startedAt ?? null);
const holds = item => item.state === 'claimed' || item.state === 'dispatching';
const cardKey = card => String(card?.id || '').split('.')[0];
const submission = card => card.replay?.submissionSeq ?? card.replay?.reviewSeq ?? card.updatedSeq ?? 0;
const exhausted = worker => worker.agent?.capacity?.state === 'exhausted';

/** The card as people read it on the board: its face, never its one-word tag. */
export const cardTitle = card => String(card?.label || card?.what || card?.detail || card?.title || 'Untitled card').replace(/\s+/g, ' ').trim();

/** One review per card and per submitted head; a delivery without a commit is dated by its message. */
export const reviewKey = card => `${cardKey(card)}@${card.head || `s${submission(card)}`}`;

/**
 * A card that needs Starling to find its judge: delivered by a bird of this swarm, waiting for a
 * verdict, and carrying something to judge (a submitted head or an artifact; a plain question and
 * its answer never opens a review; "!" without a head is the owner's report of an open issue or a
 * Blocked row). A card whose judges a person chose stays with them while one of them is still in
 * the swarm and able to work. A head whose merge into main is not known yet waits for that answer:
 * a merged head is reviewed, and the adapter closes its card. A card whose assignment has left the
 * journal window is never reviewed automatically, and neither is a head its owner has moved past.
 */
// R8's help ladder asks a bird on the request's own thread (bridge/swarm-work.mjs: askThread,
// "help-<requester>-<first 8 of the item id>"). What is written there is help, not a delivery to
// judge (lead #33807): no review for a card on such a thread, no question about a verdict line there.
const HELP_THREAD = /^help-[a-zA-Z0-9.-]+-[0-9a-f]{8}$/;
export const onHelpThread = (thread, requests = []) => Boolean(thread)
  && (HELP_THREAD.test(thread) || requests.some(item => item?.askThread === thread));

export function needsReviewer(card, { agents = new Map(), lead = '', requests = [] } = {}) {
  if (!card?.id || !judgeable(card) || card.mergeUnknown) return false;
  if (onHelpThread(card.thread, requests)) return false;
  // A bare card of a bird's current task ("agent-…") has no assignment in the journal window: what
  // was already said about that work cannot be placed on it, so nobody is invited (lead #29907).
  if (String(card.id).startsWith('agent-')) return false;
  // Its owner has delivered a later head on the same branch: that head is the one to judge (lead #30409).
  if (card.supersededBy) return false;
  // A proposal of an explore round waits for the lead's choice, not for a verdict (lead #38199).
  if (card.proposal) return false;
  // A judge a person chose, or a bird the owner handed this delivery to that did not work on the card.
  const worked = new Set(card.contributors || []);
  const chosen = [...(card.replay?.autoReview ? [] : card.replay?.judgeIds || []), ...(card.replay?.handedTo || [])];
  const able = id => { const agent = agents.get(id); return LIVE.has(agent?.state) && agent.capacity?.state !== 'exhausted'; };
  if (chosen.some(id => !worked.has(id) && id !== card.ownerId && handleOf(id) !== lead && able(id))) return false;
  // A judge item the utilization pass filed for this submission before the review queue took reviews
  // over (bridge/swarm-work.mjs, step 5: autoWork.kind "review"), not closed yet: the bird that has it,
  // or will get it, is this submission's judge (ibis #38111: a second invitation 37 s after the first).
  // An item whose bird has left or is out of capacity holds nothing.
  const latest = Array.isArray(card.candidates) && card.candidates.length ? card.candidates.at(-1) : null;
  const passKey = latest ? `review:${card.id}:${latest.seq || 0}` : `review:${card.id}`;
  const byHandle = handle => [...agents.keys()].find(id => handleOf(id) === handleOf(handle));
  // (The pass keys an item by the card and its latest candidate, and hands a head out once on whatever card names it.)
  return !requests.some(item => item?.autoWork?.kind === 'review' && item.state !== 'done'
    && (item.autoWork.key === passKey || Boolean(item.autoWork.head && card.head
      && (String(card.head).startsWith(item.autoWork.head) || String(item.autoWork.head).startsWith(card.head))))
    && (!item.assignedTo || able(byHandle(item.assignedTo))));
}

const quote = (text, id) => {
  const body = String(text || '').trim();
  const cut = body.length > MAX_QUOTE ? `${body.slice(0, MAX_QUOTE)}… (cut here: the whole text is message #${id})` : body;
  // Quoted lines cannot issue a verdict or a candidate of their own (adapter/ams.mjs authoredLines).
  return cut.split(/\r?\n/).map(line => `> ${line}`).join('\n');
};
const messages = events => (events || []).filter(ev => ev?.type === 'message' && typeof ev.data?.text === 'string');
const eventById = (events, id) => Number.isSafeInteger(id) ? messages(events).find(ev => ev.id === id) : null;

/** The text of the invitation, after its "[starling-work:<id>] " tag. Its first line is what the adapter reads. */
export function reviewInvitation({ entry, card, lead = '', events = [], id = '<id>' }) {
  const owner = handleOf(card.ownerId);
  const title = cardTitle(card);
  const head = card.head || '';
  const thread = card.thread || `${entry.id}-review`;
  const asked = eventById(events, Number(/^post-(\d+)/.exec(card.id)?.[1]));
  const said = messages(events).filter(ev => handleOf(ev.data.from) === owner && (!card.thread || ev.data.thread === card.thread));
  // A later message on a reused thread may describe an entirely different delivery.
  const last = said.findLast(ev => ev.id === submission(card));
  const artifacts = [...new Set([...dispatchText(asked?.data.text || '').matchAll(/\[artifact\s*:\s*([^\]\n]+)\]/gi)].map(match => match[1].trim()))];
  const to = [...new Set([owner, lead].filter(Boolean))].map(handle => `@${handle}`).join(' and ');
  const line = head ? ` — ${head}` : '';
  return [
    `Review request [card: ${cardKey(card)}]${head ? ` [head: ${head}]` : ''}`,
    `Swarm ${entry.id}: "${title}" by @${owner} needs an independent review. If you contributed to it, hand it back.`,
    `Thread: #${thread}`,
    ...(head ? [`Head: ${head} on bird/${card.headBranch || owner} (see it with: git diff main...${head})`] : []),
    ...(artifacts.length ? [`Artifact: ${artifacts.join(', ')}`] : []),
    ...(asked ? [`What was asked (message #${asked.id} from @${handleOf(asked.data.from)}):`, quote(asked.data.text, asked.id)] : []),
    ...(last ? [`@${owner}'s last reply (message #${last.id}):`, quote(last.data.text, last.id)] : [`@${owner}'s delivery is no longer in the bridge's event window: read thread #${thread}.`]),
    'Judge the work, not the report: read the diff or the artifact and run what can be run.',
    ...(card.replay?.integratorId ? [
      'Review the combined delivery. Check the shared interface from a real consumer and test existing behavior. A single slice or a test adapter alone cannot establish compatibility.',
      'Name the paths and checks you covered. If you cannot verify the full scope, report the missing evidence and hand the review back.',
    ] : []),
    `Answer as a reply to this message, on #${thread}, to ${to || 'the lead'}. Start with these two lines:`,
    // "line 1:" keeps these two from reading as a verdict or a counterfactual of Starling's own.
    `  line 1: VERDICT: <ACCEPT or REJECT>${line}`,
    '  line 2: COUNTERFACTUAL: <one check that would have failed if the work were wrong, and what it showed>',
    `After a REJECT, list what must change: @${owner} fixes it and delivers a new head on this thread, and Starling asks for a new verdict.`,
    `If you cannot judge it, hand it back: ./starling work reopen ${id} --swarm ${entry.id} --as <your handle>`,
  ].join('\n');
}

const providerOf = (handle, workers, agents) => workers.find(worker => worker.handle === handle)?.provider
  || ['codex', 'claude', 'antigravity'].find(key => new RegExp(key, 'i').test(
    [...agents.values()].filter(agent => handleOf(agent.id) === handle).map(agent => `${agent.provider || ''} ${agent.harness || ''}`).join(' '))) || null;

/** Free birds are tried in this order: one already judging on this swarm, then one on another provider than the author. */
function reviewerOrder(owner, workers, judges, agents) {
  const authorProvider = providerOf(owner, workers, agents);
  const rank = worker => (judges.has(worker.handle) ? 0 : 2) + (authorProvider && worker.provider !== authorProvider ? 0 : 1);
  return [...workers].sort((a, b) => rank(a) - rank(b) || String(a.handle).localeCompare(String(b.handle))).map(worker => worker.handle);
}

/** Why no bird can take this review, with the decision it leaves to the rider; null while some bird could. */
function stuckReason(item, card, workers, lead, entry) {
  const title = cardTitle(card);
  const eligible = workers.filter(worker => worker.handle !== item.requestedBy && !item.excluded.includes(worker.handle));
  const ask = lead && lead !== item.requestedBy && !item.excluded.includes(lead) ? ` or ask @${lead} for the verdict` : '';
  if (!eligible.length) {
    return { reason: 'no-reviewer', text: `No bird in this swarm can judge "${title}": every bird here worked on it or has left.`,
      decide: `Add a bird to swarm ${entry.id}${ask}.` };
  }
  if (eligible.every(exhausted)) {
    const resets = eligible.map(worker => Date.parse(worker.agent.capacity?.resetsAt)).filter(Number.isFinite).sort((a, b) => a - b)[0];
    const until = Number.isFinite(resets) ? ` until ${new Date(resets).toISOString()}` : '';
    return { reason: 'capacity', text: `Every bird that could judge "${title}" is out of capacity${until} (${eligible.map(worker => `@${worker.handle}`).join(', ')}).`,
      decide: `Wait for the reset, add a bird on another provider${ask}.` };
  }
  return null;
}

/** How a card that no longer waits at this item's head left it. */
function outcomeOf(item, card) {
  if (!card || card.lane === 'cancelled' || card.lane === 'closed') return 'withdrawn';
  if (reviewKey(card) !== item.review.key) return 'redelivered';
  // In main before anyone gave a verdict: the merge receipt is the review.
  if (card.lane === 'done' && card.mergedHead) return 'merged';
  if (card.lane === 'done' || card.waitingOn === 'merge') return 'accepted';
  if (card.waitingOn === 'rework' || card.lane === 'doing') return 'rejected';
  if (card.supersededBy) return 'superseded';
  return 'withdrawn';
}

/**
 * Bring the review items in line with the board. Returns the journal (unchanged when nothing moved).
 * Never two items for one card and head; an item nobody settled (its judge ran `work done` without a
 * verdict, or left) reopens for another bird.
 */
export function reconcileReviews(store, entry, requests, { workers = [], events = [], lead = '', reservedJudges = [] } = {}) {
  const reserved = new Set([...(entry.reservedJudges || []), ...reservedJudges].map(handleOf).filter(Boolean));
  const board = (entry.stage.board || []).filter(card => card?.id && !card.workType);
  const agents = new Map((entry.stage.agents || []).filter(agent => agent?.id).map(agent => [agent.id, agent]));
  const waiting = new Map(board.filter(card => needsReviewer(card, { agents, lead, requests })).map(card => [reviewKey(card), card]));
  const merging = new Map(board.filter(card => card.waitingOn === 'merge' && !card.mergeUnknown && card.ownerId && card.head).map(card => [reviewKey(card), card]));
  const mine = requests.filter(item => current(item, entry) && item.review);
  const byKey = new Map(board.map(card => [cardKey(card), card]));
  // Accepted, then rejected by another bird at the same head: the latest verdict decides (lead #32999).
  const overturned = item => {
    const card = byKey.get(item.review.card);
    const objection = (card?.objections || []).at(-1);
    return item.state === 'done' && item.review.outcome === 'accepted' && card && reviewKey(card) === item.review.key
      && card.waitingOn === 'rework' && objection && objection.by !== card.ownerId ? objection : null;
  };
  // A settled item follows its card when the card was judged since at the same head: withdrawn (a judge
  // somebody chose took the card, or its owner handed it on) and then accepted, or rejected and then accepted
  // by another bird. So the merge command, or a REJECT its owner was not sent, still goes out.
  const judgedSince = item => {
    if (item.state !== 'done') return null;
    const card = byKey.get(item.review.card);
    const outcome = outcomeOf(item, card);
    if (outcome === item.review.outcome) return null;
    if (outcome === 'accepted') return { outcome, acceptedBy: handleOf(card.acceptedBy || card.judgedBy) };
    // Sent back by another bird, after the hand-in this item is about.
    const objection = (card?.objections || []).at(-1);
    return outcome === 'rejected' && card.waitingOn === 'rework' && objection && objection.by !== card.ownerId && objection.seq > submission(card)
      ? { outcome, reject: { by: handleOf(objection.by), seq: objection.seq } } : null;
  };
  if (!waiting.size && !merging.size && !mine.some(item => item.state !== 'done' || overturned(item) || judgedSince(item))) return requests;
  const judges = new Set(board.flatMap(card => [card.judgedBy, card.acceptedBy,
    ...(card.objections || []).map(objection => objection?.by).filter(by => by && by !== card.ownerId)])
    .filter(id => id && id !== 'room').map(handleOf));

  return store.mutate(all => {
    const scoped = all.filter(item => current(item, entry) && item.review);
    const now = new Date().toISOString();
    let changed = false;
    const set = (target, fields) => {
      for (const [key, value] of Object.entries(fields)) {
        if (JSON.stringify(target[key]) === JSON.stringify(value)) continue;
        if (value === undefined) delete target[key]; else target[key] = value;
        changed = true;
      }
    };
    const seen = new Set();
    for (const item of scoped) {
      const { key } = item.review;
      const card = waiting.get(key);
      if (seen.has(key)) continue;
      seen.add(key);
      if (!card) {
        const left = byKey.get(item.review.card);
        if (item.state === 'done') {
          // The item's outcome follows the card, so the owner hears of a REJECT that did not reach it.
          const objection = overturned(item);
          if (objection) {
            Object.assign(item.review, { outcome: 'rejected', reject: { by: handleOf(objection.by), seq: objection.seq } });
            delete item.review.acceptedBy;
            changed = true;
          }
          const judged = judgedSince(item);
          if (judged) { delete item.review.reject; delete item.review.acceptedBy; Object.assign(item.review, judged); changed = true; }
          continue;
        }
        // The bridge has just started and git has not said yet whether this head is in main: nothing is
        // decided. The item stays as it is, with the judge it is with (the restart of 2026-12-06 23:55Z
        // closed one and gave it to a second bird a frame later).
        if (left?.mergeUnknown) continue;
        const outcome = outcomeOf(item, left);
        const objection = outcome === 'rejected' ? (left.objections || []).at(-1) : null;
        Object.assign(item.review, { outcome, ...(objection ? { reject: { by: handleOf(objection.by), seq: objection.seq } } : {}),
          ...(outcome === 'accepted' ? { acceptedBy: handleOf(left.acceptedBy || left.judgedBy) } : {}) });
        delete item.review.stuck;
        Object.assign(item, { state: 'done', completedAt: now });
        delete item.error;
        changed = true;
        continue;
      }
      if (item.state === 'done') {
        // Closed without a verdict on the card (its judge ran `work done`, or the verdict was withdrawn).
        if (item.assignedTo && !item.excluded.includes(item.assignedTo)) item.excluded.push(item.assignedTo);
        Object.assign(item, { state: 'open', assignedTo: null });
        delete item.completedAt;
        delete item.review.outcome;
        changed = true;
      }
      // Everyone who worked on the card is out, whenever they joined it.
      // v0.5.2: dynamically exclude reserved standby judges only while an unreserved eligible reviewer exists;
      // release them back into eligibility if all unreserved reviewers leave, exhaust capacity, or hand back.
      const authors = [...new Set([card.ownerId, ...(card.contributors || [])].map(handleOf).filter(Boolean))];
      for (const handle of authors) if (handle !== item.requestedBy && !item.excluded.includes(handle)) { item.excluded.push(handle); changed = true; }
      const prevReserved = new Set(item.review.reservedExcluded || []);
      const permanentExcluded = new Set(item.excluded.filter(h => !prevReserved.has(h) || authors.includes(h)));
      const hasUnreserved = workers.some(w => w.handle !== item.requestedBy
        && !authors.includes(w.handle)
        && !permanentExcluded.has(w.handle)
        && !reserved.has(w.handle)
        && !exhausted(w));
      if (hasUnreserved) {
        const nextReserved = [...reserved].filter(h => h !== item.requestedBy && !permanentExcluded.has(h));
        for (const handle of nextReserved) {
          if (!item.excluded.includes(handle)) { item.excluded.push(handle); changed = true; }
        }
        set(item.review, { reservedExcluded: nextReserved.length ? nextReserved : undefined });
      } else if (prevReserved.size) {
        item.excluded = item.excluded.filter(h => !prevReserved.has(h) || permanentExcluded.has(h));
        delete item.review.reservedExcluded;
        changed = true;
      }
      // A later frame can identify a contributor after an invitation was reserved or sent.
      // Release the reservation and its delivery evidence together before choosing a new judge.
      if (holds(item) && item.assignedTo && (authors.includes(item.assignedTo)
        || (item.state === 'claimed' && exhausted(workers.find(worker => worker.handle === item.assignedTo) || {})))) {
        if (!item.excluded.includes(item.assignedTo)) item.excluded.push(item.assignedTo);
        set(item, { state: 'open', assignedTo: null, assignedTarget: undefined, assignedSessionId: undefined,
          claimedAt: undefined, deliveryEventId: undefined, error: undefined });
      }
      if (holds(item)) { set(item.review, { stuck: undefined }); continue; }
      set(item, { prefer: reviewerOrder(item.requestedBy, workers, judges, agents) });
      set(item.review, { stuck: stuckReason(item, card, workers, lead, entry) ?? undefined });
    }
    for (const [key, card] of waiting) {
      if (seen.has(key)) continue;
      const owner = handleOf(card.ownerId);
      const item = createRequest({
        swarm: entry.id, startedAt: entry.goal?.startedAt ?? null, requestedBy: owner, thread: card.thread, type: 'review',
        body: `Review: ${cardTitle(card)}`,
      });
      const baseExcluded = [...new Set([owner, ...(card.contributors || []).map(handleOf)].filter(Boolean))].filter(handle => handle !== owner);
      const hasUnreserved = workers.some(w => w.handle !== owner && !baseExcluded.includes(w.handle) && !reserved.has(w.handle) && !exhausted(w));
      const reservedExcluded = hasUnreserved ? [...reserved].filter(h => h !== owner && !baseExcluded.includes(h)) : [];
      item.excluded = reservedExcluded.length ? [...new Set([...baseExcluded, ...reservedExcluded])] : baseExcluded;
      item.review = { key, card: cardKey(card), cardId: card.id, head: card.head || null, title: cardTitle(card), ...(reservedExcluded.length ? { reservedExcluded } : {}) };
      item.header = `Review request [card: ${cardKey(card)}]${card.head ? ` [head: ${card.head}]` : ''}`;
      item.body = reviewInvitation({ entry, card, lead, events, id: item.id }).split('\n').slice(1).join('\n');
      item.prefer = reviewerOrder(owner, workers, judges, agents);
      const stuck = stuckReason(item, card, workers, lead, entry);
      if (stuck) item.review.stuck = stuck;
      all.push(item);
      changed = true;
    }
    // An ACCEPT given outside the queue (a judge the lead ran) still needs its merge: keep one settled
    // record per card and head, so the integrator is told once.
    for (const [key, card] of merging) {
      if (scoped.some(item => item.review.key === key) || all.some(item => current(item, entry) && item.review?.key === key)) continue;
      const item = createRequest({
        swarm: entry.id, startedAt: entry.goal?.startedAt ?? null, requestedBy: handleOf(card.ownerId), thread: card.thread, type: 'review',
        body: `Review: ${cardTitle(card)}`,
      });
      Object.assign(item, { state: 'done', completedAt: now });
      item.review = { key, card: cardKey(card), cardId: card.id, head: card.head, title: cardTitle(card), outcome: 'accepted', acceptedBy: handleOf(card.acceptedBy) };
      all.push(item);
      changed = true;
    }
    return changed ? all : undefined;
  }) || requests;
}

/** The top of the git checkout a swarm works in, or null when its directory is not one. Asked only when a merge command is about to go out. */
function gitTop(directory) {
  if (!directory) return null;
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: directory, encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL',
      stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' } }).trim() || null;
  } catch { return null; }
}

// A verdict in doubt (adapter: card.unplacedVerdict) that still has a waiting card it could have meant.
const openQuestions = (board, requests = []) => {
  const bySeq = new Map();
  for (const card of board) {
    const doubt = card?.unplacedVerdict;
    if (!doubt || card.workType || card.lane !== 'review' || card.waitingOn !== 'review' || !handleOf(doubt.by)) continue;
    if (onHelpThread(card.thread, requests)) continue;
    if (!bySeq.has(doubt.seq)) bySeq.set(doubt.seq, { ...doubt, cards: [] });
    bySeq.get(doubt.seq).cards.push(card);
  }
  return [...bySeq.values()];
};
const askKey = seq => `ask-${seq}`;

/**
 * What a review still owes somebody, each marked as told in the journal before it is returned (a
 * crash or an ambiguous send never tells twice):
 *   reject  the REJECT did not go to the card's owner (the judge answered someone else), so Starling
 *           passes it on, on the card's thread;
 *   merge   the head was accepted on the owner's bird branch and is not in main: the integrator gets
 *           the command, with the checkout to run it from. (The board holds a card for a merge only
 *           when Starling can merge that head there: createMergeReceipts.)
 *   which   a verdict that could have meant more than one waiting card judged none: its author is
 *           asked once which card it meant.
 */
export function claimReviewNotices(store, entry, { events = [], integrator = '', lead = '', repoRoot = gitTop } = {}) {
  const board = new Map((entry.stage.board || []).filter(card => card?.id && !card.workType).map(card => [cardKey(card), card]));
  return store.mutate(all => {
    const settled = all.filter(item => current(item, entry) && item.review && item.state === 'done');
    const now = new Date().toISOString();
    const notices = [];
    const asked = new Set(all.filter(item => current(item, entry) && item.review?.ask).map(item => item.review.key));
    for (const question of openQuestions(board.values(), all)) {
      if (asked.has(askKey(question.seq))) continue;
      const judge = handleOf(question.by);
      const verdict = eventById(events, question.seq);
      const thread = verdict?.data.thread || question.cards[0].thread;
      const item = createRequest({ swarm: entry.id, startedAt: entry.goal?.startedAt ?? null, requestedBy: judge, thread, type: 'review',
        body: `Asked @${judge} which card the verdict in #${question.seq} judged` });
      Object.assign(item, { state: 'done', completedAt: now });
      item.review = { key: askKey(question.seq), card: null, title: item.body, ask: { seq: question.seq, by: judge, cards: question.cards.map(cardKey) }, askedAt: now };
      all.push(item);
      notices.push({ kind: 'which', target: judge, thread, body: [
        `[starling-work:${item.id}] Review notice: which card did your verdict judge?`,
        `Your VERDICT: ${question.verdict} in message #${question.seq}${thread ? ` on #${thread}` : ''} names no card and could mean more than one card that waits for a verdict, so it judged none.`,
        'The cards it could have meant:',
        ...question.cards.map(card => `- "${cardTitle(card)}" by @${handleOf(card.ownerId)}: card ${cardKey(card)}${card.head ? `, head ${card.head}` : ` (delivered in message #${submission(card)})`}`),
        // Mid-line, so this is not a verdict of Starling's own.
        `Say it again with the card or its head on the verdict line, like this: VERDICT: ${question.verdict} — ${cardKey(question.cards[0])}`,
        'Starling asks this once.',
      ].join('\n') });
    }
    const mergesTold = new Set(settled.filter(item => item.review.mergeToldAt).map(item => `${item.requestedBy}@${item.review.mergeHead}`));
    // The card that carries the head to merge goes first: the one command for that head is headed by it.
    const carries = item => { const card = board.get(item.review.card); return card && !card.mergeWith && !card.coveredBy ? 0 : 1; };
    for (const item of [...settled].sort((a, b) => carries(a) - carries(b))) {
      const { review } = item;
      const card = board.get(review.card);
      const owner = item.requestedBy;
      const thread = item.thread;
      if (review.outcome === 'rejected' && review.reject && !review.ownerToldAt) {
        review.ownerToldAt = now;
        const verdict = eventById(events, review.reject.seq);
        const reached = (verdict?.data.delivered_to || []).some(name => handleOf(name) === owner || handleOf(name).endsWith(`-${owner}`));
        if (!reached && card && card.waitingOn === 'rework') {
          notices.push({ kind: 'reject', target: owner, thread, body: [
            `[starling-work:${item.id}] Review notice: changes requested on "${review.title}"${review.head ? ` (${review.head})` : ''}`,
            `@${review.reject.by} judged it REJECT${verdict ? ` in message #${verdict.id}${verdict.data.thread && verdict.data.thread !== thread ? ` on #${verdict.data.thread}` : ''}, which did not go to you` : ''}.`,
            ...(verdict ? [quote(verdict.data.text, verdict.id)] : []),
            `Fix it, commit on bird/${card.headBranch || owner}, and reply on #${thread} with the new head ("<sha> on bird/${card.headBranch || owner}"). Starling then asks for a new verdict.`,
          ].join('\n') });
        }
      }
      // Not while git has yet to say whether the head is in main (the first frames after a start).
      // Nor for a head its owner has since moved past (card.mergeMoved): it is not the branch tip any more.
      if (review.outcome === 'accepted' && card?.waitingOn === 'merge' && !card.mergeUnknown && !card.mergeMoved && !review.mergeToldAt) {
        // The owner's latest accepted head on that branch contains this one: the command is for that head.
        // A covered card never names its own head (it may be one a judge rejected): the head that covers it, which the card carries.
        const head = card.mergeWith || (card.coveredBy ? card.coveredHead : card.head);
        const by = handleOf(card.mergeWith ? card.mergeWithBy || card.acceptedBy : card.acceptedBy) || review.acceptedBy;
        review.mergeToldAt = now;
        review.mergeHead = head;
        if (!head || !by || mergesTold.has(`${owner}@${head}`)) continue;
        mergesTold.add(`${owner}@${head}`);
        const target = integrator && integrator !== owner ? integrator : lead;
        if (!target || target === 'operator') continue;
        // The command is for one checkout: without it there is nothing to tell anyone to run.
        const top = repoRoot(entry.directory);
        if (!top) { review.mergeSkipped = 'no-repo'; continue; }
        // The accepting verdict names a head on its own line, and it is not this one: nobody is asked to
        // merge a head its judge did not name. The lead is told instead, with the command in case the
        // judge did mean it (a live swarm, #38889; lead #39441).
        const named = card.mergeWith || card.coveredBy ? [] : card.replay?.acceptedHeads || [];
        if (named.length && !named.some(token => head.startsWith(token) || token.startsWith(head))) {
          review.mergeSkipped = 'other-head';
          if (lead && lead !== 'operator') notices.push({ kind: 'mismatch', target: lead, thread, body: [
            `[starling-work:${item.id}] Review notice: no merge asked for "${review.title}"`,
            `@${by}'s ACCEPT names ${named.join(', ')}. The card shows @${owner}'s head ${head} on bird/${card.headBranch || owner}, which that verdict does not name, so Starling asked nobody to merge it.`,
            `Ask @${by} which head it judged, or @${owner} to hand in the head it means.`,
            `If ${head} is the head @${by} judged: ./starling git merge @${owner} --approved-by @${by} --sha ${head} (run from ${top})`,
          ].join('\n') });
          continue;
        }
        notices.push({ kind: 'merge', target, thread, body: [
          `[starling-work:${item.id}] Review notice: merge needed for ${carries(item) ? `@${owner}'s head ${head}, which contains ` : ''}"${review.title}"`,
          `@${by} accepted @${owner}'s head ${head} on bird/${owner}. The card stays in Review until that head is in main.`,
          `Merge it, run from ${top}: ./starling git merge @${owner} --approved-by @${by} --sha ${head}`,
        ].join('\n') });
      }
    }
    return notices.length || settled.some(item => item.review.ownerToldAt === now || item.review.mergeToldAt === now) ? notices : undefined;
  }) || [];
}

/** Whether claimReviewNotices has anything to send: asked on every frame, so it never opens the journal. */
export function reviewNoticesDue(entry, requests) {
  const waitsForMerge = new Set((entry.stage.board || []).filter(card => card?.id && !card.workType && card.waitingOn === 'merge' && !card.mergeUnknown && !card.mergeMoved).map(cardKey));
  const questions = openQuestions(entry.stage.board || [], requests);
  if (questions.length) {
    const asked = new Set(requests.filter(item => current(item, entry) && item.review?.ask).map(item => item.review.key));
    if (questions.some(question => !asked.has(askKey(question.seq)))) return true;
  }
  return requests.some(item => current(item, entry) && item.review && item.state === 'done'
    && ((item.review.outcome === 'rejected' && item.review.reject && !item.review.ownerToldAt)
      || (item.review.outcome === 'accepted' && !item.review.mergeToldAt && waitsForMerge.has(item.review.card))));
}

/**
/** Whether the board calls the rider (the amber counter of the header, and the swarm tab's dot): a Rider card or a stuck review. */
export const callsRider = board => (board || []).some(card => card?.id && !['done', 'closed', 'cancelled'].includes(card.lane)
  && (card.workType === 'human' || card.review?.state === 'stuck'));

/**
 * The board with each waiting card saying where its review stands, and the queue as one record:
 *   review.state  with     a bird has the invitation (reviewer)
 *                 queued   waits for a free bird
 *                 stuck    no bird can judge it (text, decide): the rider's call
 * Cards are copied, never changed in place.
 */
export function projectReviews(entry, requests) {
  const items = new Map(requests.filter(item => current(item, entry) && item.review && item.state !== 'done').map(item => [item.review.key, item]));
  const queue = { inReview: 0, with: {}, unassigned: 0, merge: 0, stuck: [] };
  // A memoized stage hands the same board back on the next frame: what an earlier frame wrote is taken off first.
  const plain = card => { if (!card?.review) return card; const { review, ...rest } = card; return { ...rest, next: review.plainNext }; };
  const mark = (card, review, next) => ({ ...card, review: { ...review, plainNext: card.next }, next });
  const board = (entry.stage.board || []).map(plain).map(card => {
    if (!card?.id || card.workType || card.lane !== 'review') return card;
    queue.inReview++;
    if (card.waitingOn === 'merge') { queue.merge++; return card; }
    const item = card.waitingOn === 'review' ? items.get(reviewKey(card)) : null;
    const reviewer = item ? (holds(item) ? item.assignedTo : null) : handleOf(card.reviewerId || card.awaitingId) || null;
    if (!item) {
      if (reviewer) queue.with[reviewer] = (queue.with[reviewer] || 0) + 1; else queue.unassigned++;
      return card;
    }
    if (reviewer) {
      queue.with[reviewer] = (queue.with[reviewer] || 0) + 1;
      return mark(card, { state: 'with', reviewer, item: item.id }, `Waiting for @${reviewer}'s verdict · asked by Starling`);
    }
    queue.unassigned++;
    if (item.review.stuck) {
      queue.stuck.push({ cardId: card.id, title: cardTitle(card), ...item.review.stuck });
      return mark(card, { state: 'stuck', item: item.id, ...item.review.stuck }, `${item.review.stuck.text} ${item.review.stuck.decide}`);
    }
    return mark(card, { state: 'queued', item: item.id }, 'In the review queue · the next free bird that did not work on it judges it');
  });
  return { board, queue };
}

/**
 * Which heads are in main, asked of git off the event loop and remembered. lookup(head, owner) answers
 * true (merged), false (not yet, and Starling can merge it: asked again every `ttlMs`), 'untracked'
 * (not in main, and not a head `./starling git merge @owner` can merge here: see `mergeable`), null
 * (git does not know the commit or the base: nothing to wait for), or undefined while the first
 * answer is on its way. `onChange` fires when an
 * answer arrives that differs from the last one, so the caller can rebuild its board.
 *
 * approver(head) is the merge receipt of a merged head: the handle in the Approved-by trailer of the
 * merge that brought it into base (`./starling git merge` writes it), when that merge reviewed this
 * head or a later one that contains it; null otherwise. It is known before lookup answers true.
 */
export function createMergeReceipts({ root, base = 'main', onChange = () => {}, ttlMs = 30_000, retryMs = 1000, run = execFile } = {}) {
  const heads = new Map();
  const approvers = new Map();
  let version = 0;
  let starlingMerges = false;          // base carries a Starling merge receipt; once true it stays true
  const git = (args, done) => run('git', args, {
    cwd: root, timeout: 10_000, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', LC_ALL: 'C' },
  }, done);
  // git did not run to an exit code: killed at its timeout, or never started (a busy machine). That
  // is no answer. Read as "not in main" or "not on the branch" it would show a card Done and then
  // take it back.
  const unanswered = err => Boolean(err) && (err.killed || Boolean(err.signal) || typeof err.code !== 'number');
  function ask(head, owner, entry) {
    entry.running = true;
    const settle = (merged, approver = null) => {
      Object.assign(entry, { running: false, at: Date.now(), failures: 0 });
      if (merged === entry.merged && entry.known && approver === (approvers.get(head) ?? null)) return;
      Object.assign(entry, { merged, known: true });
      if (merged === true) approvers.set(head, approver);
      version++;
      onChange();
    };
    // Say nothing new and ask again shortly; after a few tries the next lookup asks.
    const again = () => {
      entry.failures = (entry.failures || 0) + 1;
      if (entry.failures > 5) { Object.assign(entry, { running: false, at: Date.now() }); return; }
      setTimeout(() => ask(head, owner, entry), retryMs * entry.failures).unref?.();
    };
    git(['merge-base', '--is-ancestor', head, base], err => {
      if (unanswered(err)) return again();
      // Exit 0: an ancestor of base. Exit 1: not one. Any other exit code (128): git does not know the commit or the base.
      if (!err) return receipt(head, approver => settle(true, approver), again);
      if (err.code !== 1) return settle(null);
      // A lookup that names no owner only asks whether the head is in base.
      if (!owner) return settle(false);
      mergeable(head, owner, yes => settle(yes ? false : 'untracked'), again);
    });
  }
  // The first merge on base's own line that contains the head is the one that brought it in.
  function receipt(head, done, again) {
    const format = '%H%x09%(trailers:key=Approved-by,valueonly,separator=%x2C)%x09%(trailers:key=Reviewed-sha,valueonly,separator=%x2C)';
    git(['log', '--first-parent', '--merges', '--ancestry-path', '--reverse', `--format=${format}`, `${head}..${base}`], (err, stdout) => {
      if (unanswered(err)) return again();
      const [, by = '', reviewed = ''] = String((!err && stdout) || '').split('\n', 1)[0].split('\t');
      const approver = /^@?([\w-]+)$/.exec(by.trim())?.[1].toLowerCase() || null;
      const sha = reviewed.trim().toLowerCase();
      if (!approver || !/^[0-9a-f]{7,40}$/.test(sha)) return done(null);
      if (sha.startsWith(head) || head.startsWith(sha)) return done(approver);
      // The merge reviewed a later commit: its approval covers this head only if that commit contains it.
      git(['merge-base', '--is-ancestor', head, sha], failed => (unanswered(failed) ? again() : done(failed ? null : approver)));
    });
  }
  // Can `./starling git merge @owner --sha head` merge this head here? Two conditions (judge merl
  // #28645, lead #28708):
  //   1. refs/heads/bird/<owner> exists in this repo and contains the head;
  //   2. the repo merges through Starling: base carries a Starling merge receipt (a "Bird: @…"
  //      trailer), or base has not merged anything since this head forked from it. A repo that has
  //      merged since then without a single Starling receipt merges its own way.
  function mergeable(head, owner, done, again) {
    if (!/^[\w-]+$/.test(owner)) return done(false);
    const branch = `refs/heads/bird/${owner}`;
    git(['rev-parse', '--verify', '--quiet', `${branch}^{commit}`], missing => {
      if (unanswered(missing)) return again();
      if (missing) return done(false);
      git(['merge-base', '--is-ancestor', head, branch], outside => {
        if (unanswered(outside) || (outside && outside.code !== 1)) return again();
        if (outside) return done(false);
        if (starlingMerges) return done(true);
        git(['log', '-1', '--merges', '--format=%H', '--grep=^Bird: @', base], (err, stdout) => {
          if (err) return again();
          if (String(stdout || '').trim()) { starlingMerges = true; return done(true); }
          git(['rev-list', '--count', '--first-parent', '--merges', `${head}..${base}`], (failed, count) => (failed ? again() : done(Number(String(count || '').trim()) === 0)));
        });
      });
    });
  }
  function lookup(head, owner = '') {
    if (!/^[0-9a-f]{7,40}$/.test(String(head || ''))) return null;
    const who = String(owner || '').toLowerCase();
    const key = `${head} ${who}`;
    let entry = heads.get(key);
    if (!entry) heads.set(key, entry = { merged: undefined, known: false, running: false, at: 0 });
    if (!entry.running && (!entry.known || (entry.merged !== true && Date.now() - entry.at > ttlMs))) ask(head, who, entry);
    return entry.known ? entry.merged : undefined;
  }
  return { lookup, approver: head => approvers.get(head) || null, version: () => version };
}
