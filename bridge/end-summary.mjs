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
const eventAuthor = ev => handleOf(ev?.data?.from || ev?.instance);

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
    evidence, flags: [], check: null, request: null, note: clean(note),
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

/**
 * Check typed evidence against the journal, the frozen board and git.
 * ctx: { swarm, board, events (this swarm's), goalStartedAt, members (Set of handles, may be
 * empty = unknown), git: { commit(sha) -> { sha, subject, onMain } | null } }.
 * Returns one row per item: { kind, ref, ok, text, reason?, href?, card?, onMain? }.
 */
export function checkEvidence(items = [], ctx = {}) {
  const startMs = parseUtcMs(ctx.goalStartedAt);
  const messages = new Map();
  for (const ev of rows(ctx.events)) {
    if (ev?.type !== 'message' || !Number.isSafeInteger(Number(ev.id))) continue;
    const ms = parseUtcMs(ev.ts ?? ev.timestamp);
    if (Number.isFinite(startMs) && Number.isFinite(ms) && ms < startMs) continue;
    messages.set(Number(ev.id), ev);
  }
  const board = rows(ctx.board).filter(card => card && !card.workType);
  const members = ctx.members instanceof Set ? ctx.members : new Set(rows(ctx.members).map(handleOf));
  const href = id => (ctx.swarm ? `/api/source?swarm=${encodeURIComponent(ctx.swarm)}&event=${id}` : null);
  const missing = id => `#${id} is not in this swarm's journal for this goal`;

  return rows(items).map(item => {
    const { kind, ref } = item || {};
    if (kind === 'verdict') {
      const ev = messages.get(Number(ref));
      if (!ev) return { kind, ref, ok: false, text: `#${ref}`, reason: missing(ref) };
      const by = eventAuthor(ev);
      const signal = parseAmsSignal(String(ev.data?.text || ''));
      if (!signal.verdict) return { kind, ref, ok: false, text: `#${ref}`, reason: `#${ref} is not a verdict`, href: href(ref) };
      if (signal.verdict !== 'ACCEPT') return { kind, ref, ok: false, text: `@${by} rejected · #${ref}`, reason: `#${ref} is a REJECT by @${by}`, href: href(ref) };
      const closes = card => card.lane === 'done' && Number(card.freshness?.lastEventId ?? card.updatedSeq) === Number(ref);
      const thread = clean(ev.data?.thread);
      const card = board.find(closes) || (thread ? board.find(c => c.lane === 'done' && clean(c.thread) === thread) : null) || null;
      if (card && handleOf(card.judgedBy) !== by) {
        // The board accepted `judgedBy` as independent. Anyone else who worked on the card is not.
        const workers = new Set([card.ownerId, ...rows(card.contributors)].map(handleOf).filter(Boolean));
        if (workers.has(by)) return { kind, ref, ok: false, text: `@${by} accepted ${cardLabel(card)}`, reason: `#${ref} is @${by} accepting its own work`, href: href(ref), card: card.id };
      }
      return { kind, ref, ok: true, text: card ? `@${by} accepted ${cardLabel(card)}` : `@${by} accepted${thread ? ` · ${thread}` : ''}`, href: href(ref), card: card?.id || null };
    }
    if (kind === 'test') {
      const ev = messages.get(Number(ref));
      if (!ev) return { kind, ref, ok: false, text: `#${ref}`, reason: missing(ref) };
      const by = eventAuthor(ev);
      if (members.size && !members.has(by)) return { kind, ref, ok: false, text: `#${ref}`, reason: `#${ref} is from @${by}, who is not in this swarm`, href: href(ref) };
      const body = String(ev.data?.text || '');
      if (!TEST_REPORT.test(body)) return { kind, ref, ok: false, text: `#${ref}`, reason: `#${ref} does not report a test run`, href: href(ref) };
      // Starling did not run it: the chip says who reported it.
      return { kind, ref, ok: true, text: `@${by} reported a test run`, href: href(ref) };
    }
    if (kind === 'commit') {
      let commit = null;
      try { commit = ctx.git?.commit ? ctx.git.commit(String(ref)) : null; } catch { commit = null; }
      if (!commit) return { kind, ref, ok: false, text: String(ref).slice(0, 9), reason: `no commit ${String(ref).slice(0, 12)} in this repository` };
      return { kind, ref: commit.sha, ok: true, onMain: commit.onMain === true,
        text: `${clip(commit.subject, 60) || 'commit'} · ${commit.onMain ? 'on main' : 'not on main'}` };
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
  });
}

const CARD_WORDS = /\b(?:cards?|tasks?|items?|work|verified|done|complete[d]?|accepted|finished|shipped)\b/i;

/**
 * Counts in an author's text that contradict the board: "10/10 done", "9 of 10 cards", "100%
 * verified", "all work is verified". A count about something else ("3 of 5 tests") is left alone.
 * Returns [{ claim, board }].
 */
export function countFlags(text, facts) {
  const c = facts.cards;
  const flags = [];
  const truth = `${c.verified} of ${c.total} verified`;
  for (const clause of clean(text).split(/(?<=[.;!?])\s+/)) {
    if (!CARD_WORDS.test(clause)) continue;
    if (/\btests?\b|\bassertions?\b|\bchecks?\b|\bsuites?\b|\bfiles?\b|\bcommits?\b/i.test(clause) && !/\bcards?\b|\btasks?\b/i.test(clause)) continue;
    for (const m of clause.matchAll(/\b(\d{1,4})\s*(?:\/|of|out of)\s*(\d{1,4})\b/gi)) {
      if (Number(m[1]) !== c.verified || Number(m[2]) !== c.total) flags.push({ claim: m[0], board: truth });
    }
    for (const m of clause.matchAll(/\b(\d{1,3})\s?%/g)) {
      if (Number(m[1]) !== c.pct) flags.push({ claim: m[0], board: `${c.pct}% verified` });
    }
    if (c.verified < c.total) {
      const all = /\b(?:all|every|everything|each)\b[^.;!?]{0,40}?\b(?:verified|done|complete[d]?|accepted|finished)\b/i.exec(clause);
      if (all) flags.push({ claim: clip(all[0], 60), board: truth });
    }
  }
  return flags;
}

function statusOf(summary) {
  if (summary.source === 'board') return 'board';
  if (summary.flags.length || summary.evidence.some(e => !e.ok) || !summary.evidence.some(e => e.ok)) return 'unverified';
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
export function birdSummary({ author, parts = {}, evidence = [], facts, ctx = {}, swarm = '', endedAt = null, request = null, now = () => new Date().toISOString() }) {
  const by = handleOf(author);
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
  const flags = countFlags([text.conclusion, text.means, text.why].join(' '), facts);
  return finalize({
    v: 1, swarm, endedAt, source: 'bird', author: by, writtenAt: now(),
    parts: { ...text, next }, evidence: checked, flags, check: null, request, note: '',
  }, facts);
}

/** Everyone who worked on the goal: card owners and contributors, birds with merges, the author. */
export function contributorsOf({ board = [], merges = [], author = null } = {}) {
  const out = new Set();
  for (const card of rows(board)) {
    if (!card || card.workType) continue;
    for (const who of [card.ownerId, ...rows(card.contributors)]) if (handleOf(who)) out.add(handleOf(who));
  }
  for (const merge of rows(merges)) if (handleOf(merge.bird)) out.add(handleOf(merge.bird));
  if (handleOf(author)) out.add(handleOf(author));
  return out;
}

/**
 * An outside bird's verdict on a bird-written summary. Refused for the author and for anyone who
 * worked on the goal, and for a summary whose citations do not resolve (fix those first).
 */
export function recordOutsideCheck(summary, { judge, verdict, reason = '', contributors = new Set(), eventId = null, now = () => new Date().toISOString() }) {
  const by = handleOf(judge);
  const word = String(verdict || '').toLowerCase();
  if (!summary || summary.source !== 'bird') throw new Error('There is no bird-written summary to check; the board summary is checked by Starling itself.');
  if (!by) throw new Error('A check needs its judge: pass --as <handle>.');
  if (!['accept', 'reject'].includes(word)) throw new Error('Pass --verdict accept or --verdict reject.');
  if (by === summary.author) throw new Error(`@${by} wrote this summary and cannot check it.`);
  if (contributors.has(by)) throw new Error(`@${by} worked on this goal and cannot check its summary; ask a bird outside it.`);
  if (word === 'reject' && !clean(reason)) throw new Error('A rejection needs its reason after --.');
  if (word === 'accept' && summary.status === 'unverified') throw new Error('This summary has citations that do not resolve; it cannot be accepted until they are fixed.');
  const next = { ...summary, check: { by, verdict: word, reason: clip(reason, 240), at: now(), eventId: Number(eventId) || null } };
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
    lines.push(`  ${[e.ok ? '✓' : '✗', e.kind, ref, e.ok ? e.text : e.reason].filter(Boolean).join(' ')}`);
  }
  for (const f of rows(summary.flags)) lines.push(`  ✗ count  the text says "${f.claim}"; the board says ${f.board}`);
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
  return {
    commit(sha) {
      if (!/^[0-9a-f]{7,40}$/i.test(String(sha))) return null;
      const out = run(['log', '-1', '--format=%H%x1f%s', `${sha}^{commit}`, '--']);
      if (!out) return null;
      const [full, subject] = out.trim().split('\x1f');
      if (!/^[0-9a-f]{40}$/.test(full || '')) return null;
      // --is-ancestor exits 1 when it is not an ancestor: `run` returns null for that too.
      return { sha: full, subject: subject || '', onMain: run(['merge-base', '--is-ancestor', full, base]) !== null };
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
