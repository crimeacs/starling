// Blind cross-review of candidates (`./starling ams review`), after karpathy/llm-council's Stage 2.
//
// Kept from llm-council: anonymous "Response X" labels, critique before ranking, a strict
// `FINAL RANKING:` block, mean rank with a vote count, raw text shown beside what was parsed.
// Changed, because llm-council gets these wrong (see work/council/candidate-luto.md):
//   - each reviewer gets its own random order (llm-council never shuffles: council.py:50);
//   - author names, harness and model names, candidate paths and commit shas are stripped;
//   - claims are checked first (CLAIM … HOLDS|FALSE) and counted per candidate;
//   - the parse fails closed: no "any mention in prose" fallback (council.py:206-208);
//   - the lead records CHOSEN/OVERRIDE before authors are revealed (llm-council de-anonymises
//     for the chairman: council.py:133).
// Pure module: no I/O. The CLI (adapter/council-cli.mjs) reads events and writes the record.

import { authoredLines, parseAmsSignal } from './ams.mjs';

export const RECORD_VERSION = 1;
export const MAX_CANDIDATES = 8;
const LETTERS = 'ABCDEFGH';

const handleOf = value => String(value || '').trim().replace(/^@/, '').split('/').pop().toLowerCase();
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Uniform shuffle with an injectable rng (crypto in the CLI, seeded in tests). */
export function shuffle(items, rng = Math.random) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Small deterministic rng for tests and reproducible benchmark arms. */
export function seededRng(seed) {
  // Mix the seed first: raw xorshift from a small seed returns near-zero values for many steps.
  let s = Math.imul((Number(seed) >>> 0) ^ 0x9e3779b9, 0x85ebca6b) >>> 0 || 1;
  const next = () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
  for (let i = 0; i < 16; i++) next();
  return next;
}

/**
 * Latest CANDIDATE per author on a thread. Dispatch prompts (`[phase: …]`) carry a template
 * CANDIDATE line and are never candidates.
 */
export function collectCandidates(events = [], thread = '') {
  const want = String(thread || '').replace(/^#/, '').toLowerCase();
  const byAuthor = new Map();
  for (const ev of events) {
    if (ev?.type !== 'message' || !ev.data) continue;
    const d = ev.data;
    if (String(d.thread || '').replace(/^#/, '').toLowerCase() !== want) continue;
    const text = String(d.text || '');
    const signal = parseAmsSignal(text);
    if (!signal.candidate || signal.phase) continue;
    const author = handleOf(d.from || ev.instance);
    if (!author) continue;
    const prior = byAuthor.get(author);
    if (!prior || Number(ev.id) > Number(prior.eventId)) {
      const artifact = /\[artifact:\s*([^\]]+)\]/i.exec(text)?.[1]?.trim() || null;
      byAuthor.set(author, { author, eventId: ev.id, text, summary: signal.candidate, artifact });
    }
  }
  return [...byAuthor.values()].sort((a, b) => Number(a.eventId) - Number(b.eventId));
}

const HARNESS_WORDS = [
  'claude code', 'claude', 'anthropic', 'opus', 'sonnet', 'haiku', 'fable',
  'codex', 'openai', 'chatgpt', 'gpt-[\\w.-]+', 'gpt', 'sol', 'terra', 'luna', 'astra',
  'antigravity', 'gemini(?:-[\\w.-]+)?', 'google', 'carbon', 'neon', 'hydrogen',
];

const DIFF_LINE = /^(?:[+\- \\]|@@|index |--- |\+\+\+ |diff --git |new file mode|deleted file mode|similarity |rename |old mode|new mode|Binary files)/;

/** Split text into prose and code runs: fenced blocks and unified-diff regions are code. */
function* runsOf(text) {
  let fence = '', diff = false, buf = [], code = false;
  const flush = function* (nextCode) { if (buf.length) yield { code, text: buf.join('\n') }; buf = []; code = nextCode; };
  for (const line of text.split('\n')) {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    let isCode;
    if (fence) { isCode = true; if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = ''; }
    else if (marker) { fence = marker[1]; isCode = true; diff = false; }
    else if (/^diff --git /.test(line)) { diff = true; isCode = true; }
    else if (diff && DIFF_LINE.test(line)) isCode = true;
    else { diff = false; isCode = false; }
    if (isCode !== code) yield* flush(isCode);
    buf.push(line);
  }
  yield* flush(false);
}

/**
 * Remove what identifies an author. Everywhere: the author and reviewer handles and candidate-<handle>
 * paths. In prose only (never inside a diff or fenced code, which must stay byte-exact): harness, vendor
 * and model names, other @mentions, commit shas, routing tags, and line-leading signal words.
 */
export function blindText(text, names = []) {
  const handles = [...new Set(names.map(handleOf).filter(h => h.length >= 2))].sort((a, b) => b.length - a.length);
  const harness = new RegExp(`\\b(?:${HARNESS_WORDS.join('|')})\\b`, 'gi');
  const out = [];
  for (const run of runsOf(String(text || ''))) {
    let t = run.text;
    for (const h of handles) {
      t = t.replace(new RegExp(`candidate-${escapeRe(h)}\\b`, 'gi'), 'candidate-X');
      t = t.replace(new RegExp(`@?\\b${escapeRe(h)}\\b`, 'gi'), 'someone');
    }
    if (!run.code) {
      t = t.replace(/\[(?:phase|thread|next|task)\s*:[^\]]*\]/gi, '');
      t = t.replace(/\b[0-9a-f]{7,40}\b/gi, m => (/[a-f]/i.test(m) && /\d/.test(m) ? '<sha>' : m));
      t = t.replace(harness, 'an agent');
      t = t.replace(/(^|[^\w.])@[a-z0-9][a-z0-9_-]{1,31}\b/gi, '$1someone');
      // Quoted signal lines must not read as the dispatcher's own CANDIDATE/VERDICT (adapter/ams.mjs).
      t = t.replace(/^(\s*(?:[-*+]\s+)?(?:\*\*)?)(CANDIDATE|VERDICT|OBJECTION|COUNTERFACTUAL)(\s*:)/gim, '$1$2 (quoted)$3');
    }
    out.push(t);
  }
  return out.join('\n').trim();
}

/**
 * A review record: canonical ids are assigned in a random order (so the lead cannot read
 * authorship from position), and each reviewer gets its own random display order.
 */
export function createReview({ thread, reviewThread, candidates, reviewers, check = '', rng = Math.random, now = new Date(), swarm = '', quorum = 0 }) {
  if (!Array.isArray(candidates) || candidates.length < 2) throw new Error('A review needs at least 2 candidates');
  if (candidates.length > MAX_CANDIDATES) throw new Error(`A review takes at most ${MAX_CANDIDATES} candidates`);
  const reviewerHandles = [...new Set((reviewers || []).map(handleOf).filter(Boolean))];
  if (!reviewerHandles.length) throw new Error('A review needs at least 1 reviewer');
  const names = [...candidates.map(c => c.author), ...reviewerHandles];
  const shuffled = shuffle(candidates, rng);
  const ids = LETTERS.slice(0, candidates.length).split('');
  const entries = shuffled.map((c, i) => ({
    id: ids[i],
    author: handleOf(c.author),
    authorTool: c.tool || null,
    eventId: c.eventId ?? null,
    artifact: c.artifact || null,
    text: blindText(c.body ?? c.text, names),
  }));
  return {
    version: RECORD_VERSION,
    swarm,
    thread: String(thread || '').replace(/^#/, ''),
    reviewThread: String(reviewThread || '').replace(/^#/, ''),
    createdAt: now.toISOString(),
    check: String(check || ''),
    quorum: Math.max(1, Math.min(reviewerHandles.length, Number(quorum) || reviewerHandles.length)),
    candidates: entries,
    reviewers: reviewerHandles.map(handle => ({ handle, order: shuffle(ids, rng), dispatchId: null })),
    decision: null,
  };
}

/** Display label (what this reviewer saw) -> canonical id. */
export function displayMap(record, reviewer) {
  const r = record.reviewers.find(x => x.handle === handleOf(reviewer));
  if (!r) return null;
  return new Map(r.order.map((id, i) => [LETTERS[i], id]));
}

export function buildReviewPrompt(record, reviewer) {
  const r = record.reviewers.find(x => x.handle === handleOf(reviewer));
  if (!r) throw new Error(`@${reviewer} is not a reviewer on this record`);
  const byId = new Map(record.candidates.map(c => [c.id, c]));
  const n = r.order.length;
  const blocks = r.order.map((id, i) => `===== Response ${LETTERS[i]} =====\n${byId.get(id).text}\n===== end of Response ${LETTERS[i]} =====\n`);
  const example = r.order.map((_, i) => `${i + 1}. Response ${LETTERS[(i + 1) % n]}`).join('\n');
  return [
    `[phase: review] BLIND CROSS-REVIEW of ${n} candidates for #${record.thread}`,
    `The authors are hidden and the order is random. Do not try to guess who wrote what. One response may be yours: judge it like the others.`,
    record.check ? `Finished means / decisive check: ${record.check}` : null,
    '',
    ...blocks,
    '',
    `Your task, in this order:`,
    `1. CHECK CLAIMS. For every response, check up to 5 of its concrete factual claims against the repo (open the file, run the command). Write one line per claim:`,
    `   CLAIM Response <X>: HOLDS — <claim> — <evidence: file:line, command and output>`,
    `   CLAIM Response <X>: FALSE — <claim> — <what is actually there>`,
    `2. For every response, name its decisive weakness against the finished-means above in one line: WEAKNESS Response <X>: <text>`,
    `3. End with the ranking, best first, and nothing after it:`,
    `FINAL RANKING:`,
    example,
    ``,
    `The ranking must list each of the ${n} responses exactly once. A ranking that cannot be read counts as no review.`,
    `Reply on #${record.reviewThread}.`,
  ].filter(line => line !== null).join('\n');
}

/**
 * Strict ranking parse. Returns { ok, ranking: ['B','A',…] (display labels), error }.
 * Rules: exactly one authored `FINAL RANKING:` line opens the block; the next non-blank lines must be
 * `1. Response X` … `n. Response X` in order, each label exactly once; no later line may name a Response.
 */
export function parseFinalRanking(text, count) {
  const lines = [...authoredLines(String(text || ''))];
  const clean = l => l.trim().replace(/^#{1,6}\s+/, '').replace(/\*\*|__/g, '').trim();
  const heads = [];
  lines.forEach((l, i) => { if (/^FINAL RANKING\s*:\s*$/i.test(clean(l))) heads.push(i); });
  if (!heads.length) return { ok: false, ranking: [], error: 'no FINAL RANKING: line' };
  if (heads.length > 1) return { ok: false, ranking: [], error: `${heads.length} FINAL RANKING: blocks` };
  const start = heads[0];
  const ranking = [];
  let i = start + 1;
  for (; i < lines.length && ranking.length < count; i++) {
    const l = clean(lines[i]);
    if (!l) continue;
    const m = /^(\d{1,2})[.)]\s*Response\s+([A-H])\s*$/i.exec(l);
    if (!m) return { ok: false, ranking, error: `line "${l.slice(0, 60)}" is not "<n>. Response <X>"` };
    if (Number(m[1]) !== ranking.length + 1) return { ok: false, ranking, error: `rank ${m[1]} out of order` };
    const label = m[2].toUpperCase();
    if (LETTERS.indexOf(label) >= count) return { ok: false, ranking, error: `Response ${label} does not exist` };
    if (ranking.includes(label)) return { ok: false, ranking, error: `Response ${label} ranked twice` };
    ranking.push(label);
  }
  if (ranking.length !== count) return { ok: false, ranking, error: `ranked ${ranking.length} of ${count} responses` };
  for (; i < lines.length; i++) {
    if (/\bResponse\s+[A-H]\b/.test(lines[i])) return { ok: false, ranking, error: 'text after the ranking names a response' };
  }
  return { ok: true, ranking, error: null };
}

/** `CLAIM Response X: HOLDS|FALSE — …` lines (display labels). */
export function parseClaims(text, count) {
  const claims = [];
  for (const line of authoredLines(String(text || ''))) {
    const l = line.trim().replace(/^[-*+]\s+/, '').replace(/\*\*/g, '');
    const m = /^CLAIM\s+Response\s+([A-H])\s*:\s*(HOLDS|FALSE)\b\s*[—–:-]*\s*(.*)$/i.exec(l);
    if (!m) continue;
    const label = m[1].toUpperCase();
    if (LETTERS.indexOf(label) >= count) continue;
    claims.push({ label, status: m[2].toUpperCase(), text: m[3].trim() });
  }
  return claims;
}

/** Latest reply per reviewer on the review thread, after that reviewer's dispatch. */
export function collectReplies(record, events = []) {
  const want = record.reviewThread.toLowerCase();
  const after = new Map(record.reviewers.map(r => [r.handle, Number(r.dispatchId) || 0]));
  const latest = new Map();
  for (const ev of events) {
    if (ev?.type !== 'message' || !ev.data) continue;
    if (String(ev.data.thread || '').replace(/^#/, '').toLowerCase() !== want) continue;
    const who = handleOf(ev.data.from || ev.instance);
    if (!after.has(who) || Number(ev.id) <= after.get(who)) continue;
    const text = String(ev.data.text || '');
    if (/\[phase:\s*review\]/i.test(text)) continue;
    const prior = latest.get(who);
    if (!prior || Number(ev.id) > Number(prior.eventId)) latest.set(who, { reviewer: who, eventId: ev.id, text });
  }
  return [...latest.values()];
}

/**
 * Tally replies into canonical ids. Before a decision the result carries no author information:
 * self-rank flags and the mapping appear only once `record.decision` is set.
 */
export function tally(record, replies = []) {
  const n = record.candidates.length;
  const byReviewer = new Map(replies.map(r => [handleOf(r.reviewer), r]));
  const revealed = Boolean(record.decision);
  const reviews = [];
  const agg = new Map(record.candidates.map(c => [c.id, { id: c.id, ranks: [], ranksExSelf: [], falseClaims: 0, holdsClaims: 0, firstPlaces: 0 }]));
  for (const r of record.reviewers) {
    const reply = byReviewer.get(r.handle);
    const map = new Map(r.order.map((id, i) => [LETTERS[i], id]));
    if (!reply) { reviews.push({ reviewer: r.handle, state: 'missing', parsed: null, error: null, claims: [], raw: null, eventId: null }); continue; }
    const parse = parseFinalRanking(reply.text, n);
    const claims = parseClaims(reply.text, n).map(c => ({ ...c, id: map.get(c.label) }));
    for (const c of claims) {
      const a = agg.get(c.id);
      if (c.status === 'FALSE') a.falseClaims++; else a.holdsClaims++;
    }
    const parsed = parse.ok ? parse.ranking.map(label => map.get(label)) : null;
    const ownId = record.candidates.find(c => c.author === r.handle)?.id || null;
    if (parsed) {
      parsed.forEach((id, i) => {
        const a = agg.get(id);
        a.ranks.push(i + 1);
        if (id !== ownId) a.ranksExSelf.push(i + 1);
        if (i === 0) a.firstPlaces++;
      });
    }
    reviews.push({
      reviewer: r.handle,
      state: parse.ok ? 'parsed' : 'unparsed',
      parsed,
      error: parse.error,
      claims,
      raw: reply.text,
      eventId: reply.eventId,
      shownOrder: r.order,
      ...(revealed && ownId ? { selfRank: parsed ? parsed.indexOf(ownId) + 1 : null } : {}),
    });
  }
  const mean = xs => (xs.length ? Math.round(100 * xs.reduce((s, x) => s + x, 0) / xs.length) / 100 : null);
  const aggregate = [...agg.values()].map(a => ({
    id: a.id,
    meanRank: mean(a.ranks),
    votes: a.ranks.length,
    meanRankExSelf: mean(a.ranksExSelf),
    firstPlaces: a.firstPlaces,
    falseClaims: a.falseClaims,
    holdsClaims: a.holdsClaims,
  })).sort((x, y) => (x.meanRank ?? Infinity) - (y.meanRank ?? Infinity)
    || x.falseClaims - y.falseClaims || x.id.localeCompare(y.id));
  const parsedCount = reviews.filter(r => r.state === 'parsed').length;
  const best = aggregate[0]?.meanRank;
  return {
    reviews,
    aggregate,
    parsedCount,
    missing: reviews.filter(r => r.state === 'missing').map(r => r.reviewer),
    unparsed: reviews.filter(r => r.state === 'unparsed').map(r => r.reviewer),
    quorum: record.quorum,
    quorumMet: parsedCount >= record.quorum,
    leaders: best == null ? [] : aggregate.filter(a => a.meanRank === best).map(a => a.id),
    revealed,
  };
}

/**
 * The lead's decision, written before the reveal. `CHOSEN: <id>` must be a panel leader
 * with quorum met, or come with `OVERRIDE: <reason>`.
 */
export function checkDecision(record, result, text) {
  const body = String(text || '');
  const chosen = /(?:^|\n)\s*CHOSEN\s*:\s*([A-H])\b/i.exec(body)?.[1]?.toUpperCase() || null;
  const override = /(?:^|\n)\s*OVERRIDE\s*:\s*(\S.{3,})/i.exec(body)?.[1]?.trim() || null;
  if (record.decision) return { ok: false, error: `Already decided: CHOSEN ${record.decision.chosen}` };
  if (!chosen) return { ok: false, error: 'Write the decision as "CHOSEN: <id>" (and "OVERRIDE: <reason>" to go against the panel)' };
  if (!record.candidates.some(c => c.id === chosen)) return { ok: false, error: `No candidate ${chosen} in this review` };
  const withPanel = result.quorumMet && result.leaders.includes(chosen);
  if (!withPanel && !override) {
    const why = !result.quorumMet
      ? `quorum not met (${result.parsedCount}/${record.quorum} readable reviews)`
      : `the panel ranks ${result.leaders.join('/')} first`;
    return { ok: false, error: `CHOSEN ${chosen} goes against the review: ${why}. Add "OVERRIDE: <reason>" to proceed.` };
  }
  return { ok: true, chosen, override, withPanel };
}

export function decide(record, result, text, { by = '', now = new Date() } = {}) {
  const check = checkDecision(record, result, text);
  if (!check.ok) return { ok: false, error: check.error, record };
  const decided = {
    ...record,
    decision: {
      chosen: check.chosen,
      override: check.override,
      withPanel: check.withPanel,
      by: handleOf(by) || null,
      at: now.toISOString(),
      leaders: result.leaders,
      aggregate: result.aggregate,
      text: String(text || '').slice(0, 4000),
    },
  };
  return { ok: true, record: decided, reveal: revealMap(decided) };
}

export function revealMap(record) {
  if (!record?.decision) return null;
  return Object.fromEntries(record.candidates.map(c => [c.id, c.author]));
}

/** Board view: Candidates / Reviews / Decision. Authors appear only after the decision. */
export function stageView(record, result) {
  if (!record) return null;
  const revealed = Boolean(record.decision);
  return {
    thread: record.thread,
    reviewThread: record.reviewThread,
    state: revealed ? 'decided' : result.quorumMet ? 'ready' : 'reviewing',
    candidates: record.candidates.map(c => ({ id: c.id, author: revealed ? c.author : null, text: c.text.slice(0, 6000) })),
    reviews: result.reviews.map(r => ({
      reviewer: r.reviewer,
      state: r.state,
      parsed: r.parsed,
      error: r.error,
      claims: r.claims.map(c => ({ id: c.id, status: c.status, text: c.text.slice(0, 300) })),
      raw: r.raw ? r.raw.slice(0, 6000) : null,
      ...(revealed && 'selfRank' in r ? { selfRank: r.selfRank } : {}),
    })),
    aggregate: result.aggregate,
    quorum: record.quorum,
    quorumMet: result.quorumMet,
    leaders: result.leaders,
    decision: record.decision ? {
      chosen: record.decision.chosen, override: record.decision.override,
      withPanel: record.decision.withPanel, by: record.decision.by, at: record.decision.at,
    } : null,
  };
}
