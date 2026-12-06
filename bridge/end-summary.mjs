// R6: the end summary. When a swarm ends, the rider gets four short parts (Conclusion, What it
// means, Why it holds, Do next) that can be read in ten seconds and trusted.
//
// Two authors, in this order:
//   - Starling itself, from the frozen board and git alone (`source: 'board'`). Always written,
//     at once, with no model: it is what the rider sees when no bird is alive or none answers.
//   - a bird of the swarm (`source: 'bird'`), through `./starling summary`. Its evidence is typed
//     (verdict:#event, test:#event, commit:<sha>, card:<id>) and every item is checked here
//     against the journal and git. The chip the rider reads is Starling's reading of the cited
//     thing, never the bird's words about it.
// A bird summary with a citation that does not resolve, a count that contradicts the board, or no
// resolving evidence at all is `unverified` and shown as such. What was not verified is written by
// Starling from the board (`notVerified`), so an author cannot leave it out.
// Nothing here blocks ending a swarm: every caller runs it after the end record is saved.
import { execFileSync } from 'node:child_process';
import { parseAmsSignal } from '../adapter/ams.mjs';
import { parseUtcMs } from './goal-epoch.mjs';

export const SUMMARY_PARTS = Object.freeze([
  ['conclusion', 'Conclusion'],
  ['means', 'What it means'],
  ['why', 'Why it holds'],
  ['next', 'Do next'],
]);
export const SUMMARY_STATUS = Object.freeze({
  board: 'From the board · no bird wrote this',
  unverified: 'Unverified',
  cited: 'Citations check out',
  checked: 'Checked by an outside bird',
  rejected: 'Rejected by an outside bird',
});
export const MAX_PART_CHARS = 320;
export const MAX_NEXT = 3;

const rows = v => (Array.isArray(v) ? v : []);
export const handleOf = v => String(v || '').split('/').at(-1).trim().replace(/^@/, '').toLowerCase();
const clean = v => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
const clip = (v, max) => { const s = clean(v); return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s; };
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const cardLabel = card => clean(card?.label || card?.what || card?.title || card?.id || 'card');

/**
 * One spelling per bird. hcom shows a bird as "<tag>-<handle>" (release-lark), cards store
 * "<session>/<handle>", people type "@Lark": all are "lark". `aliases` maps roster names to
 * handles for tags that are not the swarm id.
 */
export function birdHandle(value, { swarm = '', aliases = null } = {}) {
  const raw = handleOf(value);
  const known = aliases instanceof Map ? aliases.get(raw) : aliases?.[raw];
  if (known) return handleOf(known);
  const prefix = swarm ? `${String(swarm).toLowerCase()}-` : '';
  return prefix && raw.startsWith(prefix) && raw.length > prefix.length ? raw.slice(prefix.length) : raw;
}
/**
 * For refusals only: a name that ends in "-<handle>" under a tag Starling does not know is treated
 * as that bird, so an unknown prefix never turns a worker into an outsider.
 */
export const sameBird = (a, b) => Boolean(a && b) && (a === b || a.endsWith(`-${b}`) || b.endsWith(`-${a}`));

function listLabels(items, max = 3) {
  const names = items.slice(0, max).map(item => item.label);
  const more = items.length - names.length;
  return names.join(', ') + (more > 0 ? ` and ${more} more` : '');
}

/** Sentences in a part: ends of sentences followed by a new one. "v1.2" and "e.g. x" do not count. */
export function sentenceCount(text) {
  const s = clean(text);
  if (!s) return 0;
  return s.split(/(?<=[.!?]["')\]]?)\s+(?=["'(\[]?[A-Z0-9@#])/).filter(Boolean).length;
}

/**
 * What the frozen board, git and the work store say, with no interpretation.
 * `board` is the settled board of the end record; `merges` are merge commits of this swarm's
 * birds since the goal started; `unmerged` are bird branches still ahead of main.
 */
export function boardFacts({ board = [], merges = [], unmerged = [], check = null, goal = '', activeMs = null, tokens = null } = {}) {
  const verified = [], unverified = [], notStarted = [];
  let cancelled = 0;
  for (const card of rows(board)) {
    if (!card || card.workType) continue;
    const base = { id: String(card.id || ''), label: cardLabel(card) };
    if (card.lane === 'done') {
      const by = card.judgedBy || (card.verifiedBy && card.verifiedBy !== 'room' ? card.verifiedBy : '');
      const eventId = Number(card.freshness?.lastEventId ?? card.updatedSeq) || null;
      verified.push({ ...base, judge: by && by !== 'room' ? handleOf(by) : null, eventId });
    } else if (card.lane === 'closed') {
      if (card.closedAs === 'not-started') notStarted.push(base);
      else unverified.push({ ...base, from: card.closedFrom || 'review', waiting: clean(card.next || '') });
    } else if (card.lane === 'cancelled') cancelled++;
    else unverified.push({ ...base, from: card.lane || 'todo', waiting: clean(card.next || '') });
  }
  const total = verified.length + unverified.length + notStarted.length;
  return {
    goal: clean(goal),
    cards: { total, verified: verified.length, unverified: unverified.length, notStarted: notStarted.length, cancelled,
      pct: total ? Math.round(100 * verified.length / total) : 0 },
    verified, unverified, notStarted,
    merges: rows(merges).map(m => ({ sha: String(m.sha || ''), bird: handleOf(m.bird), approvedBy: handleOf(m.approvedBy) || null, commits: Number(m.commits) || null })),
    unmerged: rows(unmerged).map(b => ({ bird: handleOf(b.bird || b.handle), ahead: Number(b.ahead) || 0 })).filter(b => b.bird && b.ahead > 0),
    check: check && check.evidence ? { by: handleOf(check.by), at: check.at || null, evidence: clean(check.evidence) } : null,
    activeMs: Number.isFinite(Number(activeMs)) && activeMs !== null ? Number(activeMs) : null,
    tokens: Number.isFinite(Number(tokens)) && tokens !== null ? Number(tokens) : null,
  };
}

/** The line only Starling writes: what the board does not show as verified. Null when nothing is open. */
export function notVerifiedLine(facts) {
  const parts = [];
  if (facts.unverified.length) parts.push(`${listLabels(facts.unverified)} (closed unverified)`);
  if (facts.notStarted.length) parts.push(`${listLabels(facts.notStarted)} (never started)`);
  if (!parts.length) return null;
  const open = facts.unverified.length + facts.notStarted.length;
  return `Not verified, ${open} of ${plural(facts.cards.total, 'card')}: ${parts.join('; ')}.`;
}

function mechanicalNext(facts) {
  const next = [];
  if (facts.unverified.length) next.push(`Get an independent verdict on ${listLabels(facts.unverified)}.`);
  if (facts.notStarted.length) next.push(`Decide whether to restart or drop ${listLabels(facts.notStarted)}.`);
  if (facts.unmerged.length) {
    next.push(`Review and merge ${facts.unmerged.slice(0, 3).map(b => `bird/${b.bird} (${plural(b.ahead, 'commit')})`).join(', ')}${facts.unmerged.length > 3 ? ` and ${facts.unmerged.length - 3} more` : ''}.`);
  }
  if (!next.length) {
    next.push(facts.cards.total === 0 ? 'Nothing was put on the board; read the journal before relying on this swarm.'
      : facts.check ? 'Nothing is open on the board. Use the result.'
      : 'Run the combined acceptance check against the goal before relying on the result.');
  }
  return next.slice(0, MAX_NEXT);
}

/** The summary Starling writes by itself, from the facts only. It never claims more than the board shows. */
export function mechanicalSummary(facts, { swarm = '', endedAt = null, note = '', now = () => new Date().toISOString() } = {}) {
  const c = facts.cards;
  const open = c.total - c.verified;
  // Only what there is: "6 closed unverified, 2 never started", never "0 never started".
  const left = [c.unverified ? `${c.unverified} closed unverified` : '', c.notStarted ? `${c.notStarted} never started` : ''].filter(Boolean).join(', ');
  const conclusion = c.total === 0 ? 'The swarm ended with no cards on its board.'
    : open === 0 ? (c.total === 1 ? `The one card was verified: ${listLabels(facts.verified)}.` : `All ${c.total} cards were verified: ${listLabels(facts.verified)}.`)
    : c.verified === 0 ? `None of the ${plural(c.total, 'card')} was verified: ${left}.`
    : `${c.verified} of ${plural(c.total, 'card')} ${c.verified === 1 ? 'was' : 'were'} verified (${listLabels(facts.verified)}); ${left}.`;
  const goal = facts.goal ? `Goal: "${clip(facts.goal.replace(/[.!?\s]+$/, ''), 110)}". ` : '';
  const means = goal + (c.total === 0 ? 'The board shows nothing either way.'
    : open > 0 ? `The board does not show it met: ${open} of ${plural(c.total, 'card')} ${open === 1 ? 'has' : 'have'} no accepted verdict.`
    : facts.check ? `@${facts.check.by || 'the integrator'} recorded the combined acceptance check.`
    : 'Every card has a verdict, but no combined acceptance check was recorded for the goal.');
  const judged = facts.verified.filter(v => v.judge && v.eventId);
  const receipts = facts.verified.filter(v => !v.judge && v.eventId);
  const whyBits = [];
  if (judged.length) whyBits.push(`${plural(judged.length, 'card')} accepted by a judge`);
  if (receipts.length) whyBits.push(`${plural(receipts.length, 'card')} closed in the room with a receipt`);
  if (facts.merges.length) whyBits.push(`${plural(facts.merges.length, 'merge')} into main`);
  if (facts.check) whyBits.push('a recorded combined check');
  const why = whyBits.length ? `Read from the journal and git: ${whyBits.join(', ')}.` : 'The journal and git hold no verdict or merge for this goal.';
  const evidence = [
    ...judged.map(v => ({ kind: 'verdict', ref: v.eventId, ok: true, text: `@${v.judge} accepted ${v.label}`, card: v.id })),
    ...receipts.map(v => ({ kind: 'receipt', ref: v.eventId, ok: true, text: `${v.label} · room receipt`, card: v.id })),
    ...facts.merges.map(m => ({ kind: 'commit', ref: m.sha, ok: true, onMain: true,
      text: `bird/${m.bird} merged${m.approvedBy ? ` · approved by @${m.approvedBy}` : ''}` })),
  ];
  return finalize({
    v: 1, swarm, endedAt, source: 'board', author: null, writtenAt: now(),
    parts: { conclusion, means, why, next: mechanicalNext(facts) },
    evidence, flags: [], check: null, request: null, checkRequest: null, note: clean(note),
  }, facts);
}

/** Parse one `--evidence` value: verdict:#<event>, test:#<event>, commit:<sha>, card:<id or label>. */
export function parseEvidence(raw) {
  const m = /^(verdict|test|commit|card)\s*:\s*(.+)$/i.exec(clean(raw));
  if (!m) throw new Error(`Evidence "${clean(raw)}" must be verdict:#<event>, test:#<event>, commit:<sha> or card:<id>.`);
  const kind = m[1].toLowerCase();
  const value = m[2].trim();
  if (kind === 'verdict' || kind === 'test') {
    const id = /^#?(\d{1,12})$/.exec(value);
    if (!id) throw new Error(`Evidence "${clean(raw)}" needs a journal event number, such as ${kind}:#1234.`);
    return { kind, ref: Number(id[1]) };
  }
  if (kind === 'commit') {
    if (!/^[0-9a-f]{7,40}$/i.test(value)) throw new Error(`Evidence "${clean(raw)}" needs a commit sha of 7 to 40 hex characters.`);
    return { kind, ref: value.toLowerCase() };
  }
  return { kind, ref: value };
}

const TEST_REPORT = /\b(?:pass(?:ed|es|ing)?|fail(?:ed|s|ing|ures?)?|green|tests?|suite|assert\w*|verified|\d+\s*\/\s*\d+)\b/i;
const PASS_WORD = /\b(?:pass(?:ed|es|ing)?|green)\b/i;
const FAIL_WORD = /\b(?:fail(?:ed|s|ing|ures?)?|red|broken|timed out|(?:not|n't)\s+pass(?:ed|ing)?)\b/i;
const TEST_WORD = /\b(?:tests?|suites?|assert\w*|specs?|checks?|cases?)\b/i;
const NO_FAILURES = /\b(?:0|no|zero|none|nothing|without)\s+(?:of\s+\d+\s+)?(?:tests?\s+)?(?:fail(?:ed|s|ing|ures?)?|errors?)\b/gi;
// The tests were not run at all.
const NOT_RUN = /\b(?:not|never|n't|unable to|cannot)\s+(?:yet\s+|been\s+)?(?:run|ran|running|tested?|executed?|rerun)\b|\b(?:untested|skipped|skipping)\b/i;
// The result is expected, hoped for or asked about, not reported.
const DOUBT = /\b(?:should|will|would|could|might|expect(?:ed|s|ing)?|hope(?:fully|s|d)?|probably|maybe|perhaps|presumably|not sure|unsure|if|once\s+(?:the|it|we|i|they|that|this|a)|going to|ought to)\b|\?/i;

// A report is read clause by clause. A clause that describes the counterfactual (the fix taken out,
// the rule mutated) says what happens without the work, so it is not the result.
const UNDONE = /\b(?:counterfactual|revert(?:ed|ing|s)?|without the (?:fix|rule|change)|before the fix|with the (?:fix|rule|change) removed|mutat(?:ed|ion|ing))\b/i;
const clauses = body => String(body || '').split(/(?<=[.!?;])\s+|\n+/).map(clean).filter(Boolean);

// A word that takes a pass back or makes it partial or second-hand: "no tests pass", "only half
// pass", "I think they pass", "green except for ...".
const QUALIFIER = /\b(?:no|none|not|never|neither|nor|cannot|only|half|some|few|most|mostly|partly|partially|almost|nearly|barely|hardly|except|but|unless|until|think|thinks|believe|believes|suppose[ds]?|seems?|apparently|guess|assum\w+|claim\w*|allegedly|single)\b|n't\b/i;
// The plain forms a pass comes in. Anything else that holds a pass word is not taken as one.
const TESTS_PASS = /\b(?:tests?|suites?|specs?|checks?|cases?|assertions?)\s+(?:(?:is|are|all|now|have|has|still)\s+){0,2}pass(?:ed|es|ing)?\b/i;
const ALL_PASS = /\ball\b[^.;:]{0,40}\bpass(?:ed|es|ing)?\b/i;
const IS_GREEN = /\b(?:tests?|suites?|specs?|checks?|build|main|ci)\b[^.;:]{0,20}\b(?:is|are|went|stays?|all)\s+green\b/i;

/**
 * What one clause of a report says about the tests: 'fail', 'unrun' (they were not run), 'doubt'
 * (a result that is expected, asked about, negated, partial or second-hand), 'pass', or null
 * (nothing about a result). A pass is taken only in a plain form (a full ratio beside a pass or
 * test word, "0 failed", "tests pass", "all ... pass", "suite is green") with nothing in the clause
 * that qualifies it; a real pass in an odd wording reads as doubt, which is the safe side.
 */
function readClause(raw) {
  if (UNDONE.test(raw)) return null;
  if (NOT_RUN.test(raw)) return 'unrun';
  let noFailures = false;
  let fullRatio = false;
  let fail = false;
  const clause = raw.replace(NO_FAILURES, () => { noFailures = true; return ' '; });
  // A ratio is read with the clause it is in: "2 of 10 cards" beside "the suite is green" is not a test result.
  for (const m of clause.matchAll(/\b(\d{1,6})\s*(?:\/|of|out of)\s*(\d{1,6})\b/gi)) {
    if (CARD_NOUN.test(clause.slice(m.index + m[0].length, m.index + m[0].length + 12))) continue;
    if (!PASS_WORD.test(clause) && !FAIL_WORD.test(clause) && !TEST_WORD.test(clause)) continue;
    const [n, of] = [Number(m[1]), Number(m[2])];
    if (FAIL_WORD.test(clause) && !PASS_WORD.test(clause)) { if (n > 0) fail = true; else noFailures = true; }
    else if (n < of) fail = true;
    else if (of > 0) fullRatio = true;
  }
  if (FAIL_WORD.test(clause)) fail = true;
  const passWord = PASS_WORD.test(clause);
  const about = passWord || noFailures || fullRatio;
  // "They should pass", "will pass once the fix lands", "pass?", "no tests pass", "only half pass".
  if ((about || fail) && DOUBT.test(raw)) return 'doubt';
  if (fail) return 'fail';
  if (about && QUALIFIER.test(clause)) return 'doubt';
  const plain = noFailures || fullRatio || (passWord && TESTS_PASS.test(clause))
    || (passWord && ALL_PASS.test(clause) && TEST_WORD.test(clause)) || IS_GREEN.test(clause);
  if (plain) return 'pass';
  // A pass word about tests in no plain form is not a result Starling will read; one with no test
  // word ("it passed review") says nothing about the tests.
  return passWord && TEST_WORD.test(clause) ? 'doubt' : null;
}

/**
 * What a test report says happened: 'pass', 'fail' or 'unclear'. Starling did not run the tests;
 * this reads the report's own words. Anything that says a test failed makes it 'fail'; a clause
 * that says the tests were not run, or only expects a result, makes it 'unclear'.
 */
export function testOutcome(body) {
  const read = clauses(body).map(readClause);
  if (read.includes('fail')) return 'fail';
  if (read.includes('unrun') || read.includes('doubt')) return 'unclear';
  return read.includes('pass') ? 'pass' : 'unclear';
}

/** The clause of a report that decides how it is read, in the report's own words. */
function reportLine(body) {
  const all = clauses(body);
  const read = all.map(readClause);
  const first = kind => all.find((clause, i) => read[i] === kind);
  const live = all.filter(clause => !UNDONE.test(clause));
  const best = first('fail') || first('unrun') || first('doubt') || first('pass')
    || live.find(clause => TEST_REPORT.test(clause)) || all[0] || '';
  return clip(best, 90);
}

/**
 * Check typed evidence against the journal, the frozen board and git.
 * ctx: { swarm, board, events (this swarm's), goalStartedAt, members (Set of handles, may be
 * empty = unknown), git: { commit(sha) -> { sha, subject, at, bird, onMain: true|false|null } | null } }.
 * Returns one row per item: { kind, ref, ok, backs?, text, reason?, href?, card?, onMain?, outcome? }.
 */
export function checkEvidence(items = [], ctx = {}) {
  const who = v => birdHandle(v, { swarm: ctx.swarm, aliases: ctx.aliases });
  const startMs = parseUtcMs(ctx.goalStartedAt);
  const endMs = parseUtcMs(ctx.endedAt);
  const messages = new Map();
  for (const ev of rows(ctx.events)) {
    if (ev?.type !== 'message' || !Number.isSafeInteger(Number(ev.id))) continue;
    const ms = parseUtcMs(ev.ts ?? ev.timestamp);
    // The goal's epoch: nothing from before it started or after the swarm ended.
    if (Number.isFinite(startMs) && Number.isFinite(ms) && ms < startMs) continue;
    if (Number.isFinite(endMs) && Number.isFinite(ms) && ms > endMs) continue;
    messages.set(Number(ev.id), ev);
  }
  const board = rows(ctx.board).filter(card => card && !card.workType);
  const members = new Set([...(ctx.members instanceof Set ? ctx.members : rows(ctx.members))].map(who).filter(Boolean));
  const href = id => (ctx.swarm ? `/api/source?swarm=${encodeURIComponent(ctx.swarm)}&event=${id}` : null);
  // A journal event counts only when it is in this swarm's journal for this goal AND its author is
  // a bird of this swarm. With no member list the author cannot be placed, so it does not count.
  const unplaced = (kind, ref, ev) => {
    if (!ev) return { kind, ref, ok: false, text: `#${ref}`, reason: `#${ref} is not in this swarm's journal for this goal` };
    const by = who(ev.data?.from || ev.instance);
    if (!members.size) return { kind, ref, ok: false, text: `#${ref}`, reason: `Starling has no member list for this swarm, so #${ref} cannot be placed in it`, href: href(ref) };
    if (!members.has(by)) return { kind, ref, ok: false, text: `#${ref}`, reason: `#${ref} is from @${by}, who is not in this swarm`, href: href(ref) };
    return null;
  };
  const laneWords = card => (card.lane === 'cancelled' ? 'was cancelled' : card.closedAs === 'not-started' ? 'was never started' : 'closed unverified');

  // `backs` on a resolving row: does it stand behind the text (the tick), or does it only exist.
  const mark = row => (row.ok ? { ...row, backs: backs(row) } : row);
  return rows(items).map(item => mark((() => {
    const { kind, ref } = item || {};
    if (kind === 'verdict') {
      const ev = messages.get(Number(ref));
      const out = unplaced(kind, ref, ev);
      if (out) return out;
      const by = who(ev.data?.from || ev.instance);
      const signal = parseAmsSignal(String(ev.data?.text || ''));
      if (!signal.verdict) return { kind, ref, ok: false, text: `#${ref}`, reason: `#${ref} is not a verdict`, href: href(ref) };
      if (signal.verdict !== 'ACCEPT') return { kind, ref, ok: false, text: `@${by} rejected · #${ref}`, reason: `#${ref} is a REJECT by @${by}`, href: href(ref) };
      // Every card this message could be about, whatever lane it ended in: the one it closed, or its thread.
      const thread = clean(ev.data?.thread);
      const closes = card => Number(card.freshness?.lastEventId ?? card.updatedSeq) === Number(ref);
      const related = board.filter(card => closes(card) || (thread && clean(card.thread) === thread));
      const own = related.find(card => [card.ownerId, ...rows(card.contributors)].map(who).some(worker => sameBird(worker, by)));
      if (own) return { kind, ref, ok: false, text: `@${by} accepted ${cardLabel(own)}`, reason: `#${ref} is @${by} accepting its own work`, href: href(ref), card: own.id };
      // Good only as the independent acceptance the board itself took to verify a card: the judge it
      // recorded, or, for a card verified by a room receipt, the very message that receipt closed on.
      const receipt = card => !card.judgedBy && card.verifiedBy === 'room' && closes(card);
      const verified = related.find(card => card.lane === 'done' && (who(card.judgedBy) === by || receipt(card)));
      if (verified) return { kind, ref, ok: true, text: `@${by} accepted ${cardLabel(verified)}`, href: href(ref), card: verified.id };
      const done = related.find(card => card.lane === 'done');
      if (done) {
        const judge = who(done.judgedBy);
        return { kind, ref, ok: false, text: `@${by} accepted ${cardLabel(done)}`, href: href(ref), card: done.id,
          reason: `#${ref} is not the acceptance that verified ${cardLabel(done)} (${judge && judge !== 'room' ? `that was @${judge}` : 'it has a room receipt; cite the card'})` };
      }
      if (related.length) {
        return { kind, ref, ok: false, text: `@${by} accepted ${cardLabel(related[0])}`, href: href(ref), card: related[0].id,
          reason: `#${ref} did not verify a card: ${cardLabel(related[0])} ${laneWords(related[0])}` };
      }
      return { kind, ref, ok: false, text: `@${by} accepted${thread ? ` · ${thread}` : ''}`, href: href(ref), reason: `#${ref} is not the acceptance of any card on this board` };
    }
    if (kind === 'test') {
      const ev = messages.get(Number(ref));
      const out = unplaced(kind, ref, ev);
      if (out) return out;
      const by = who(ev.data?.from || ev.instance);
      const body = String(ev.data?.text || '');
      if (!TEST_REPORT.test(body)) return { kind, ref, ok: false, text: `#${ref}`, reason: `#${ref} does not report a test run`, href: href(ref) };
      // Starling did not run it: the chip says who reported it and what the report says.
      return { kind, ref, ok: true, outcome: testOutcome(body), text: `@${by} reported: "${reportLine(body)}"`, href: href(ref) };
    }
    if (kind === 'commit') {
      let commit = null;
      try { commit = ctx.git?.commit ? ctx.git.commit(String(ref)) : null; } catch { commit = null; }
      if (!commit) return { kind, ref, ok: false, text: String(ref).slice(0, 9), reason: `no commit ${String(ref).slice(0, 12)} in this repository` };
      const short = String(commit.sha).slice(0, 9);
      const bad = reason => ({ kind, ref: commit.sha, ok: false, text: clip(commit.subject, 60) || short, reason });
      // The same two questions as for a journal event: is it from this goal, and from a bird of this swarm.
      if (Number.isFinite(startMs)) {
        const at = parseUtcMs(commit.at);
        if (!Number.isFinite(at)) return bad(`Starling cannot date commit ${short}, so it cannot be placed in this goal`);
        if (at < startMs) return bad(`commit ${short} was made before this goal started`);
        if (Number.isFinite(endMs) && at > endMs) return bad(`commit ${short} was made after this swarm ended`);
      }
      const bird = who(commit.bird);
      if (bird && !members.size) return bad(`Starling has no member list for this swarm, so commit ${short} cannot be placed in it`);
      if (bird && !members.has(bird)) return bad(`commit ${short} is from @${bird}, who is not in this swarm`);
      return { kind, ref: commit.sha, ok: true, onMain: commit.onMain === true,
        text: `${clip(commit.subject, 60) || 'commit'} · ${commit.onMain === true ? 'on main' : commit.onMain === false ? 'not on main' : 'main not checked'}` };
    }
    if (kind === 'card') {
      const want = clean(ref).toLowerCase();
      const hits = board.filter(c => String(c.id).toLowerCase() === want);
      const byLabel = hits.length ? hits : board.filter(c => cardLabel(c).toLowerCase() === want);
      if (byLabel.length !== 1) return { kind, ref, ok: false, text: clip(ref, 40), reason: byLabel.length ? `"${clip(ref, 40)}" names ${byLabel.length} cards; cite the card id` : `no card "${clip(ref, 40)}" on the ended board` };
      const card = byLabel[0];
      const lane = card.lane === 'done' ? 'verified' : card.lane === 'cancelled' ? 'cancelled' : card.closedAs === 'not-started' ? 'never started' : 'closed unverified';
      return { kind, ref: card.id, ok: true, text: `${cardLabel(card)} · ${lane}`, card: card.id, lane };
    }
    return { kind: String(kind || '?'), ref, ok: false, text: clean(ref), reason: 'unknown kind of evidence' };
  })()));
}

const CARD_NOUN = /\b(?:cards?|tasks?|items?)\b/i;
const CARD_STATE = /\b(?:verified|done|complete[d]?|accepted|finished|shipped)\b/i;
const OTHER_THING = /\b(?:tests?|assertions?|checks?|suites?|specs?|cases?|files?|commits?|edits?|runs?|lines?|pass(?:ed|es|ing)?|fail(?:ed|s|ing|ures?)?|green)\b/i;
const RATIO = /\b(\d{1,5})\s*(?:\/|of|out of)\s*(\d{1,5})\b/gi;
const PERCENT = /\b(\d{1,3})\s?%/g;
const near = (clause, index, length) => ({
  before: clause.slice(0, index).split(/\s+/).filter(Boolean).slice(-3).join(' '),
  after: clause.slice(index + length).split(/\s+/).filter(Boolean).slice(0, 3).join(' '),
});

/**
 * Counts in an author's text that Starling cannot stand behind. A count is fine when it is the
 * board's own ("2 of 10", "20%"), or when it sits next to the other thing it counts ("14/14
 * passed") AND the same count is in the text of a cited report that resolved (`evidenceText`).
 * Everything else is flagged: "10/10 done", "Tests 10/10 done", "3 of 5 tests" with no report.
 * `text` is one string or the four parts as a list; every part is read, "Do next" included.
 * Returns [{ claim, board, note? }]; `note` says a count of something else has no cited report.
 */
export function countFlags(text, facts, { evidenceText = [] } = {}) {
  const c = facts.cards;
  const flags = [];
  const truth = `${c.verified} of ${c.total} verified`;
  const seen = new Set();
  for (const body of rows(evidenceText)) {
    for (const m of String(body ?? '').matchAll(RATIO)) seen.add(`${Number(m[1])}/${Number(m[2])}`);
    for (const m of String(body ?? '').matchAll(PERCENT)) seen.add(`${Number(m[1])}%`);
  }
  const flag = (claim, board, other) => flags.push(other ? { claim, board, note: `no cited report says ${claim}` } : { claim, board });
  for (const part of Array.isArray(text) ? text : [text]) {
    for (const clause of clean(part).split(/(?<=[.;!?])\s+/)) {
      for (const m of clause.matchAll(RATIO)) {
        if (Number(m[1]) === c.verified && Number(m[2]) === c.total) continue;
        const { before, after } = near(clause, m.index, m[0].length);
        // Next to the thing it counts, and not next to a word for cards or for their state.
        const other = OTHER_THING.test(`${before} ${after}`) && !CARD_NOUN.test(after) && !CARD_STATE.test(after.split(' ')[0] || '');
        if (other && seen.has(`${Number(m[1])}/${Number(m[2])}`)) continue;
        flag(m[0], truth, other);
      }
      for (const m of clause.matchAll(PERCENT)) {
        if (Number(m[1]) === c.pct) continue;
        const { before, after } = near(clause, m.index, m[0].length);
        const other = OTHER_THING.test(`${before} ${after}`) && !CARD_NOUN.test(after);
        if (other && seen.has(`${Number(m[1])}%`)) continue;
        // A share of something that is neither the work nor a countable report ("10% of users") is not a count of cards.
        if (!other && !CARD_NOUN.test(clause) && !CARD_STATE.test(clause) && !/\b(?:work|board|goal)\b/i.test(clause)) continue;
        flag(m[0], `${c.pct}% verified`, other);
      }
      if (c.verified < c.total) {
        const all = /\b(?:all|every|everything|each)\b([^.;!?]{0,40}?)\b(?:verified|done|complete[d]?|accepted|finished)\b/i.exec(clause);
        // "all tests are done" is about the tests; "all 10 are done" and "everything is verified" are about the work.
        if (all && !OTHER_THING.test(all[1].split(/\s+/).filter(Boolean).slice(0, 2).join(' '))) flag(clip(all[0], 60), truth, false);
      }
    }
  }
  return flags;
}

// What can stand behind a conclusion: an acceptance that verified a card, a report that says the
// tests ran and passed, a commit (work that exists, not a check). A card proves only that the card
// exists; a report of failing tests, or of tests not run, proves nothing for it.
const backs = e => Boolean(e?.ok) && (e.kind === 'verdict' || e.kind === 'commit' || (e.kind === 'test' && e.outcome === 'pass'));
const UNBACKED = 'Nothing cited here shows the work was accepted, passed its tests or was committed; a card does not, nor does a report of tests that failed or were not run.';

function statusOf(summary) {
  if (summary.source === 'board') return 'board';
  if (summary.flags.length || summary.evidence.some(e => !e.ok) || !summary.evidence.some(backs)) return 'unverified';
  if (summary.check?.verdict === 'reject') return 'rejected';
  if (summary.check?.verdict === 'accept') return 'checked';
  return 'cited';
}

function finalize(summary, facts) {
  const out = {
    ...summary,
    notVerified: notVerifiedLine(facts),
    facts: { cards: facts.cards, merges: facts.merges.length, unmerged: facts.unmerged.length, check: Boolean(facts.check), activeMs: facts.activeMs, tokens: facts.tokens },
  };
  out.status = statusOf(out);
  out.statusLabel = out.status === 'checked' ? `Checked by @${out.check.by}`
    : out.status === 'rejected' ? `Rejected by @${out.check.by}`
    : SUMMARY_STATUS[out.status];
  return out;
}

/**
 * Build a bird's summary: validate the four parts, check its evidence and its counts.
 * Throws with a message the bird can act on when a part is missing or too long; a citation that
 * fails does not throw: the summary is returned as `unverified` with the reason on the chip.
 */
export function birdSummary({ author, parts = {}, evidence = [], facts, ctx = {}, swarm = '', endedAt = null, request = null, checkRequest = null, now = () => new Date().toISOString() }) {
  const by = birdHandle(author, { swarm, aliases: ctx.aliases });
  if (!by) throw new Error('A summary needs its author: pass --as <handle>.');
  const text = {};
  for (const [key, label] of SUMMARY_PARTS) {
    if (key === 'next') continue;
    const value = clean(parts[key]);
    if (!value) throw new Error(`"${label}" is missing: pass --${key} "<one or two sentences>".`);
    if (value.length > MAX_PART_CHARS || sentenceCount(value) > 2) {
      throw new Error(`"${label}" must be one or two sentences (at most ${MAX_PART_CHARS} characters); it has ${sentenceCount(value)} sentences and ${value.length} characters.`);
    }
    text[key] = value;
  }
  const next = rows(parts.next).map(clean).filter(Boolean);
  if (!next.length || next.length > MAX_NEXT) throw new Error(`"Do next" needs one to ${MAX_NEXT} actions: pass --next "<action>" up to ${MAX_NEXT} times.`);
  const long = next.find(action => action.length > 200);
  if (long) throw new Error(`Each "Do next" action must be at most 200 characters: "${clip(long, 50)}".`);
  const checked = checkEvidence(evidence, { ...ctx, swarm });
  // A count of something other than cards is visible to Starling only in a cited report that resolved.
  const cited = new Set(checked.filter(row => row.ok && (row.kind === 'test' || row.kind === 'verdict')).map(row => Number(row.ref)));
  const evidenceText = rows(ctx.events).filter(ev => cited.has(Number(ev?.id))).map(ev => String(ev.data?.text || ''));
  const flags = countFlags([text.conclusion, text.means, text.why, ...next], facts, { evidenceText });
  // The bird asked at the end to check it stays named until it answers; an author is never its own check.
  const asked = checkRequest?.to && !sameBird(birdHandle(checkRequest.to, { swarm, aliases: ctx.aliases }), by) ? checkRequest : null;
  return finalize({
    v: 1, swarm, endedAt, source: 'bird', author: by, writtenAt: now(),
    parts: { ...text, next }, evidence: checked, flags, check: null, request, checkRequest: asked,
    // Every citation resolved and none backs the text: say why it is still Unverified.
    note: checked.length && checked.every(row => row.ok) && !checked.some(backs) ? UNBACKED
      : asked ? `@${handleOf(asked.to)} was asked to check it${asked.eventId ? ` (#${asked.eventId})` : ''}; no check yet.` : '',
  }, facts);
}

/**
 * Cards somebody worked on that name no owner and no contributor. While there is one, Starling
 * cannot tell who worked on the goal, so it cannot tell who is outside it. A card nobody started
 * and a cancelled card hide no worker.
 */
export function ownerlessCards(board = []) {
  return rows(board).filter(card => card && !card.workType && card.lane !== 'cancelled' && card.lane !== 'todo'
    && !(card.lane === 'closed' && card.closedAs === 'not-started')
    && ![card.ownerId, ...rows(card.contributors)].some(person => handleOf(person)));
}

/** Everyone who worked on the goal: card owners and contributors, birds with a branch (merged or not), the author. */
export function contributorsOf({ board = [], merges = [], unmerged = [], author = null, swarm = '', aliases = null } = {}) {
  const who = v => birdHandle(v, { swarm, aliases });
  const out = new Set();
  for (const card of rows(board)) {
    if (!card || card.workType) continue;
    for (const person of [card.ownerId, ...rows(card.contributors)]) if (who(person)) out.add(who(person));
  }
  for (const branch of [...rows(merges), ...rows(unmerged)]) if (who(branch?.bird || branch?.handle)) out.add(who(branch.bird || branch.handle));
  if (who(author)) out.add(who(author));
  return out;
}

/**
 * The bird to ask for the outside check when a swarm ends: one that is running and did not work on
 * the goal. Never the author, a contributor or anyone in `exclude` (the lead and the integrator run
 * the goal). A bird that judged cards in this swarm comes first, the one with most verdicts ahead.
 * No such bird gives '': nobody is asked. Nobody is asked either while a worked card names no owner:
 * Starling would be guessing who is outside the goal.
 */
export function pickOutsideJudge({ reachable = [], board = [], merges = [], unmerged = [], author = null, exclude = [], swarm = '', aliases = null } = {}) {
  const who = v => birdHandle(v, { swarm, aliases });
  if (ownerlessCards(board).length) return '';
  const worked = contributorsOf({ board, merges, unmerged, author, swarm, aliases });
  for (const person of rows(exclude)) if (who(person)) worked.add(who(person));
  worked.add('room');
  const judged = new Map();
  for (const card of rows(board)) {
    if (!card || card.workType) continue;
    for (const person of [card.judgedBy, ...rows(card.objections).map(o => o?.by)]) {
      const handle = who(person);
      if (handle) judged.set(handle, (judged.get(handle) || 0) + 1);
    }
  }
  const free = [...new Set(rows(reachable).map(who).filter(Boolean))].filter(handle => ![...worked].some(worker => sameBird(handle, worker)));
  return free.sort((a, b) => (judged.get(b) || 0) - (judged.get(a) || 0) || a.localeCompare(b))[0] || '';
}

/**
 * An outside bird's verdict on a bird-written summary. The judge must be a bird Starling knows
 * (`known`: the swarm's members and the birds running now); a name on no list signs nothing.
 * Refused for the author and for anyone who worked on the goal, under any spelling of their name;
 * refused while `ownerless` worked cards name no owner (nobody can be shown to be outside the
 * goal); and an accept is refused for a summary that is Unverified (fix that first).
 */
export function recordOutsideCheck(summary, { judge, verdict, reason = '', contributors = new Set(), known = null, ownerless = 0, aliases = null, eventId = null, now = () => new Date().toISOString() }) {
  const who = v => birdHandle(v, { swarm: summary?.swarm, aliases });
  const by = who(judge);
  const word = String(verdict || '').toLowerCase();
  if (!summary || summary.source !== 'bird') throw new Error('There is no bird-written summary to check; the board summary is checked by Starling itself.');
  if (!by) throw new Error('A check needs its judge: pass --as <handle>.');
  if (!['accept', 'reject'].includes(word)) throw new Error('Pass --verdict accept or --verdict reject.');
  const author = who(summary.author);
  if (sameBird(by, author)) throw new Error(`@${author} wrote this summary and cannot check it.`);
  const worker = [...contributors].map(who).find(person => sameBird(by, person));
  if (worker) throw new Error(`@${worker} worked on this goal and cannot check its summary; ask a bird outside it.`);
  const birds = new Set([...(known || [])].map(who).filter(Boolean));
  if (!birds.size) throw new Error(`Starling has no list of birds for swarm "${summary.swarm || ''}", so it cannot tell whether @${by} is one; no check is recorded.`);
  if (!birds.has(by)) throw new Error(`@${by} is not a bird Starling knows: it is not a member of swarm "${summary.swarm || ''}" and it is not running now. A check is signed by a real bird.`);
  if (Number(ownerless) > 0) throw new Error(`${plural(Number(ownerless), 'card')} on this board ${Number(ownerless) === 1 ? 'has' : 'have'} no owner, so Starling cannot tell who worked on this goal and cannot record an outside check.`);
  if (word === 'reject' && !clean(reason)) throw new Error('A rejection needs its reason after --.');
  if (word === 'accept' && summary.status === 'unverified') {
    throw new Error(summary.flags?.length || rows(summary.evidence).some(e => !e.ok)
      ? 'This summary has citations that do not resolve; it cannot be accepted until they are fixed.'
      : 'This summary cites nothing that shows the work was accepted, passed its tests or was committed; it cannot be accepted until it does.');
  }
  const next = { ...summary, check: { by, verdict: word, reason: clip(reason, 240), at: now(), eventId: Number(eventId) || null },
    ...(summary.checkRequest ? { note: '' } : {}) }; // the "no check yet" line has been answered
  next.status = statusOf(next);
  next.statusLabel = next.status === 'checked' ? `Checked by @${by}` : next.status === 'rejected' ? `Rejected by @${by}` : SUMMARY_STATUS[next.status];
  return next;
}

function duration(ms) {
  const minutes = Math.round(ms / 60000);
  return minutes < 60 ? `${minutes} min` : `${(minutes / 60).toFixed(minutes % 60 ? 1 : 0)} h`;
}
const compact = n => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));

/** The four labelled lines for a terminal, then the status and each piece of evidence. */
export function summaryLines(summary) {
  if (!summary?.parts) return [];
  const p = summary.parts;
  const pad = label => `${label}:`.padEnd(15);
  const lines = [
    `End summary (${summary.statusLabel}${summary.author ? ` · written by @${summary.author}` : ''})`,
    `  ${pad('Conclusion')}${p.conclusion}`,
    `  ${pad('What it means')}${p.means}`,
    `  ${pad('Why it holds')}${p.why}${summary.notVerified ? ` ${summary.notVerified}` : ''}`,
    ...rows(p.next).map((action, i) => `  ${i ? ' '.repeat(15) : pad('Do next')}${rows(p.next).length > 1 ? `${i + 1}. ` : ''}${action}`),
  ];
  for (const e of rows(summary.evidence)) {
    const ref = e.kind === 'commit' ? String(e.ref).slice(0, 9) : e.kind === 'card' ? '' : `#${e.ref}`;
    // ✓ backs the text, · was found but backs nothing (a card, a report of tests not run), ✗ does not resolve.
    lines.push(`  ${[e.ok ? (e.backs === false ? '·' : '✓') : '✗', e.kind, ref, e.ok ? e.text : e.reason].filter(Boolean).join(' ')}`);
  }
  for (const f of rows(summary.flags)) lines.push(`  ✗ count  the text says "${f.claim}"; ${f.note || `the board says ${f.board}`}`);
  if (summary.check?.reason) lines.push(`  ${summary.check.verdict === 'accept' ? '✓' : '✗'} check  @${summary.check.by}: ${summary.check.reason}`);
  if (summary.note) lines.push(`  ${summary.note}`);
  const f = summary.facts || {};
  const spent = [Number.isFinite(f.activeMs) && f.activeMs > 0 ? `${duration(f.activeMs)} worked` : '', Number.isFinite(f.tokens) && f.tokens > 0 ? `${compact(f.tokens)} tokens` : ''].filter(Boolean);
  if (spent.length) lines.push(`  ${spent.join(' · ')}`);
  return lines;
}

/** The request Starling sends the integrator (or lead) when the swarm ends: the template and the facts. */
export function summaryRequest({ swarm, to, facts }) {
  const c = facts.cards;
  const list = (title, items, fmt) => (items.length ? [title, ...items.slice(0, 12).map(fmt), ...(items.length > 12 ? [`  … and ${items.length - 12} more`] : [])] : []);
  return [
    `End summary wanted: swarm "${swarm}" has ended. Write the summary the rider reads first: four parts, one or two sentences each.`,
    '',
    `./starling summary --swarm ${swarm} --as ${to} \\`,
    '  --conclusion "<what the swarm found or built, stated as a result>" \\',
    '  --means "<what that changes for the rider\'s goal>" \\',
    '  --why "<how the swarm got there>" \\',
    '  --next "<an action for the rider>" [--next "..." up to 3] \\',
    '  --evidence verdict:#<event> --evidence test:#<event> --evidence commit:<sha> --evidence card:<id>',
    '',
    'Starling checks every --evidence against the journal and git and shows the rider what it finds there, not your wording. A citation that does not resolve, or a count that differs from the board, marks the summary Unverified. Starling adds what was not verified itself; do not restate it. Run the command again to replace your summary.',
    '',
    `Board facts${facts.goal ? ` for the goal "${clip(facts.goal, 160)}"` : ''}:`,
    `  ${c.verified} of ${plural(c.total, 'card')} verified (${c.pct}%), ${c.unverified} closed unverified, ${c.notStarted} never started, ${c.cancelled} cancelled.`,
    ...list('Verified:', facts.verified, v => `  ${v.label} [card:${v.id}]${v.judge ? ` · accepted by @${v.judge}` : ''}${v.eventId ? ` #${v.eventId}` : ''}`),
    ...list('Closed unverified:', facts.unverified, v => `  ${v.label} [card:${v.id}]${v.waiting ? ` · ${v.waiting}` : ''}`),
    ...list('Never started:', facts.notStarted, v => `  ${v.label} [card:${v.id}]`),
    ...list('Merged into main:', facts.merges, m => `  ${m.sha.slice(0, 9)} bird/${m.bird}${m.approvedBy ? ` · approved by @${m.approvedBy}` : ''}`),
    ...list('Not merged:', facts.unmerged, b => `  bird/${b.bird} · ${plural(b.ahead, 'commit')} ahead of main`),
    facts.check ? `Combined check by @${facts.check.by}: ${clip(facts.check.evidence, 200)}` : 'No combined acceptance check was recorded.',
    ...(facts.activeMs || facts.tokens ? [`Spent: ${[facts.activeMs ? `${duration(facts.activeMs)} worked` : '', facts.tokens ? `${compact(facts.tokens)} tokens` : ''].filter(Boolean).join(', ')}.`] : []),
  ].join('\n');
}

/** What Starling sends, at the end, to the bird picked for the outside check. */
export function summaryCheckRequest({ swarm, to, author, facts }) {
  const c = facts.cards;
  return [
    `End summary check wanted: swarm "${swarm}" has ended and @${author} has been asked to write its summary. You did not work on this goal, so you are asked to check it.`,
    '',
    'There is nothing to do until it is written: you get a message when it is, or `./starling summary --swarm ' + swarm + '` shows "written by". Then answer with one of:',
    '',
    `./starling summary --swarm ${swarm} --as ${to} --verdict accept -- "<what you opened and checked>"`,
    `./starling summary --swarm ${swarm} --as ${to} --verdict reject -- "<what is wrong>"`,
    '',
    'Starling has already checked that each citation exists in the journal or git. You check what it cannot: that the cited evidence supports the conclusion, and that nothing open is passed over. A summary with a citation that does not resolve cannot be accepted. If no summary is written, there is nothing to check.',
    '',
    `Board${facts.goal ? ` for the goal "${clip(facts.goal, 160)}"` : ''}: ${c.verified} of ${plural(c.total, 'card')} verified (${c.pct}%), ${c.unverified} closed unverified, ${c.notStarted} never started.`,
  ].join('\n');
}

const GIT_ENV = { GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', GIT_OPTIONAL_LOCKS: '0' };

/** A read-only git reader with a hard timeout per call and a budget overall. Every method returns null/[] on failure. */
export function gitReader(root, { base = 'main', timeoutMs = 5000, budgetMs = Infinity } = {}) {
  // budgetMs bounds the reader as a whole: once spent, every further call answers "nothing".
  const deadline = Date.now() + budgetMs;
  const run = args => {
    if (Date.now() > deadline) return null;
    try {
      return execFileSync('git', args, { cwd: root, timeout: timeoutMs, killSignal: 'SIGKILL', encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, ...GIT_ENV } });
    } catch { return null; }
  };
  // true / false / null. --is-ancestor exits 1 for "no"; a git that timed out, was killed or failed
  // some other way has not answered, and "not on main" must never be said for it.
  const isAncestor = sha => {
    if (Date.now() > deadline) return null;
    try {
      execFileSync('git', ['merge-base', '--is-ancestor', sha, base], { cwd: root, timeout: timeoutMs, killSignal: 'SIGKILL',
        stdio: 'ignore', env: { ...process.env, ...GIT_ENV } });
      return true;
    } catch (err) { return err?.status === 1 ? false : null; }
  };
  return {
    commit(sha) {
      if (!/^[0-9a-f]{7,40}$/i.test(String(sha))) return null;
      const out = run(['log', '-1', '--format=%H%x1f%s%x1f%cI%x1f%b', `${sha}^{commit}`, '--']);
      if (!out) return null;
      const [full, subject = '', at = '', body = ''] = out.trim().split('\x1f');
      if (!/^[0-9a-f]{40}$/.test(full || '')) return null;
      // The bird a commit names: flight's merge subject or its Bird: trailer. Most commits name none.
      const bird = handleOf(/^merge bird\/([a-z0-9][a-z0-9_-]*):/i.exec(subject)?.[1] || /^Bird:\s*@?([\w-]+)/im.exec(body)?.[1]) || null;
      return { sha: full, subject, at: at || null, bird, onMain: isAncestor(full) };
    },
    /** Merges of bird branches on `base` since `since`: [{ sha, bird, approvedBy, commits, at }]. */
    merges({ since = null, birds = null } = {}) {
      const ms = parseUtcMs(since);
      const out = run(['log', '--merges', '--first-parent', '-n400', ...(Number.isFinite(ms) ? [`--since=${new Date(ms).toISOString()}`] : []),
        '--format=%H%x1f%aI%x1f%s%x1f%b%x1e', base, '--']);
      if (!out) return [];
      const wanted = birds ? new Set([...birds].map(handleOf)) : null;
      const found = [];
      for (const rec of out.split('\x1e')) {
        const [sha, at, subject, body = ''] = rec.replace(/^\s+/, '').split('\x1f');
        const m = /^merge bird\/([a-z0-9][a-z0-9_-]*): (\d+) commit/i.exec(subject || '');
        if (!m) continue;
        const bird = m[1].toLowerCase();
        if (wanted && !wanted.has(bird)) continue;
        found.push({ sha, at, bird, commits: Number(m[2]), approvedBy: handleOf(/^Approved-by:\s*@?([\w-]+)/im.exec(body)?.[1]) || null });
      }
      return found;
    },
    /** Bird branches with commits main does not have: [{ bird, ahead }]. */
    unmerged({ birds = null } = {}) {
      const out = run(['for-each-ref', '--format=%(refname:short)', 'refs/heads/bird/']);
      if (!out) return [];
      const wanted = birds ? new Set([...birds].map(handleOf)) : null;
      const found = [];
      for (const branch of out.split('\n').filter(Boolean)) {
        const bird = branch.slice('bird/'.length).toLowerCase();
        if (wanted && !wanted.has(bird)) continue;
        const ahead = Number(run(['rev-list', '--count', `${base}..${branch}`, '--'])?.trim());
        if (ahead > 0) found.push({ bird, ahead });
      }
      return found;
    },
  };
}
