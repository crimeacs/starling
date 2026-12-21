// M1 (founder's management-science brief, items 3-5): what a bird found, whom to ask, and which
// discoveries another bird built on.
//
// 3. Sharing evidence and sharing an explanation are different acts. A FINDING carries the
//    evidence it rests on (a test, a log, a path, a sha) and may say what would disprove it; a
//    claim without evidence is a GUESS, whatever its author called it.
// 4. Know whom to ask: record what each bird actually did (threads it wrote on, files git flight
//    committed for it, findings it posted, verdicts it gave), never a title it gave itself.
// 5. A discovery traveled when another bird built on it later: replied to it or cited its event id
//    (#123) in a message, a handoff or its own commit. Not travel: the author citing itself, a
//    non-bird (the work queue, the operator, an outside sender, the swarm's lead), a bare #thread
//    mention, or a reply that rejects or objects to it (lark #15217).
import { parseAmsSignal } from './ams.mjs';

const text = value => (typeof value === 'string' ? value : value == null ? '' : String(value));
const oneLine = value => text(value).replace(/\s+/g, ' ').trim();
export const handleOf = value => text(value).split('/').at(-1).trim().replace(/^@/, '').toLowerCase();

// Words that say "I have no evidence" are no evidence.
const NO_EVIDENCE = /^(?:none|n\/?a|na|no|nothing|tbd|todo|unknown|-+|\?+|\.+)$/i;
const tag = (body, name) => {
  const m = new RegExp(`\\[${name}\\s*:\\s*([^\\]]*)\\]`, 'i').exec(body);
  return m ? oneLine(m[1]) : '';
};

/** The text `./starling finding` posts. Without evidence it is a GUESS. */
export function formatFinding({ claim, evidence = '', doubt = '' } = {}) {
  const what = oneLine(claim).replace(/[[\]]/g, '');
  if (!what) throw new Error('A finding needs a claim: what you found');
  const ev = oneLine(evidence).replace(/[[\]]/g, '');
  const why = oneLine(doubt).replace(/[[\]]/g, '');
  const proven = ev && !NO_EVIDENCE.test(ev);
  return [proven ? `FINDING: ${what}` : `GUESS: ${what}`, proven ? `[evidence: ${ev}]` : '', why ? `[doubt: ${why}]` : '']
    .filter(Boolean).join(' ');
}

/**
 * A posted FINDING or GUESS, or null. A FINDING whose evidence tag is missing or empty is read as a
 * GUESS: the label follows the evidence, not the word its author chose.
 */
export function parseFinding(body) {
  const raw = text(body).trim();
  const head = /^(FINDING|GUESS)\s*:\s*/.exec(raw);
  if (!head) return null;
  const rest = raw.slice(head[0].length);
  const evidence = tag(rest, 'evidence');
  const doubt = tag(rest, 'doubt');
  const claim = oneLine(rest.replace(/\[(?:evidence|doubt)\s*:[^\]]*\]/gi, ''));
  if (!claim) return null;
  const proven = head[1] === 'FINDING' && evidence && !NO_EVIDENCE.test(evidence);
  return { kind: proven ? 'finding' : 'guess', claim, evidence: proven ? evidence : '', doubt };
}

const messages = events => (Array.isArray(events) ? events : []).filter(ev => ev?.type === 'message' && ev.data);
const idOf = ev => Number(ev.id);
const replyOf = ev => Number(ev.data.reply_to_local ?? ev.data.reply_to);

/** Every FINDING/GUESS in the journal, oldest first. */
export function findingsIn(events) {
  const out = [];
  for (const ev of messages(events)) {
    const f = parseFinding(ev.data.text);
    if (!f) continue;
    out.push({ id: idOf(ev), by: handleOf(ev.data.from), thread: text(ev.data.thread), ts: text(ev.ts), ...f });
  }
  return out.sort((a, b) => a.id - b.id);
}

/** A board card's findings: the ones posted on its thread, newest first (max 3 on the card). */
export function findingsForThread(findings, thread, max = 3) {
  const t = text(thread).replace(/^#/, '');
  if (!t) return [];
  return findings.filter(f => f.thread === t).slice(-max).reverse()
    .map(({ id, kind, by, claim, evidence, doubt }) => ({ id, kind, by, claim, evidence, doubt }));
}

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const citesId = (body, id) => new RegExp(`(?:^|[^\\w&])#${id}(?!\\d)`).test(body);
/** Handles that are never birds, whatever they post. Callers add the swarm's lead. */
export const NOT_BIRDS = ['operator', 'starling-work', 'bigboss', 'claudelead', 'codexlead'];
// A reply that rejects or objects did not build on the finding: an AMS verdict REJECT or objection, a
// line that starts with REJECT/OBJECTION (optionally after VERDICT: or [tags]), or a revert commit.
const REJECTS = /(?:^|\n)\s*(?:\[[^\]\n]*\]\s*)*(?:\*\*)?(?:VERDICT\s*:\s*)?(?:REJECT(?:ED|S)?|OBJECTION)\b|^Revert\b/;
const rejects = body => {
  const signal = parseAmsSignal(body);
  return signal.verdict === 'REJECT' || Boolean(signal.objection) || REJECTS.test(body);
};

/**
 * Which findings traveled: another bird built on one later, by replying to it or citing its event id
 * (#123) in a message, handoff or its own commit. Guesses are counted apart. Not travel: the author
 * citing itself, a sender that is not a bird (NOT_BIRDS, `leads`, outside senders), a #thread mention,
 * or a citation that rejects or objects to the finding.
 * @param commits [{sha, by, at (ms or ISO), subject, body, kind}] from git flight (kind 'commit' only)
 * @param leads the swarm's lead handle(s): the lead routes work, it is not a bird building on it
 */
export function traveledDiscoveries(events, commits = [], { leads = [] } = {}) {
  const found = findingsIn(events);
  const later = messages(events);
  const notBird = new Set([...NOT_BIRDS, ...(Array.isArray(leads) ? leads : [leads])].map(handleOf).filter(Boolean));
  const result = found.map(f => {
    const by = [];
    for (const ev of later) {
      if (idOf(ev) <= f.id || ev.data.sender_kind === 'external') continue;
      const who = handleOf(ev.data.from);
      if (!who || who === f.by || notBird.has(who)) continue;
      const body = text(ev.data.text);
      const how = replyOf(ev) === f.id ? 'reply' : citesId(body, f.id) ? 'event id' : '';
      if (how && !rejects(body)) by.push({ who, via: `message #${idOf(ev)}`, how });
    }
    const at = Date.parse(f.ts);
    for (const c of Array.isArray(commits) ? commits : []) {
      if (c.kind && c.kind !== 'commit') continue;
      const who = handleOf(c.by);
      const when = typeof c.at === 'number' ? c.at : Date.parse(c.at);
      if (!who || who === f.by || notBird.has(who) || !(when > at)) continue;
      const body = `${text(c.subject)}\n${text(c.body)}`;
      if (citesId(body, f.id) && !rejects(body)) by.push({ who, via: `commit ${text(c.sha).slice(0, 9)}`, how: 'event id' });
    }
    return { ...f, traveledTo: [...new Set(by.map(b => b.who))], references: by };
  });
  const findings = result.filter(f => f.kind === 'finding');
  const guesses = result.filter(f => f.kind === 'guess');
  return {
    findings: findings.length,
    guesses: guesses.length,
    traveled: findings.filter(f => f.traveledTo.length).length,
    guessesTraveled: guesses.filter(f => f.traveledTo.length).length,
    items: result.map(({ id, kind, by, thread, claim, traveledTo, references }) => ({ id, kind, by, thread, claim, traveledTo, references: references.slice(0, 5) })),
  };
}

const WEIGHT = { file: 3, finding: 3, verdict: 2, guess: 1, thread: 1 };

/**
 * Whom to ask, from what birds did: threads they wrote on, files git flight committed for them,
 * findings they posted, verdicts they gave. Nothing a bird says about itself counts.
 * With `word`, only evidence that mentions it (thread, path, finding text, verdict thread) counts.
 * @param commits [{sha, by, files: [path]}] attributed by git flight (see git/flight.mjs flightCommits)
 * @param skip handles that are not birds (operator, the work queue)
 */
export function whoKnows({ events = [], commits = [], word = '', skip = ['operator', 'starling-work', 'bigboss'] } = {}) {
  const q = text(word).trim().toLowerCase().replace(/^#/, '');
  // The word starts a word in the evidence: "stall" finds stalls.mjs and #stall-help, not install.sh.
  const starts = q ? new RegExp(`(?:^|[^a-z0-9])${escapeRe(q)}`, 'i') : null;
  const hit = (...fields) => !starts || fields.some(f => starts.test(text(f)));
  const ignore = new Set(skip.map(handleOf));
  const birds = new Map();
  const bird = h => {
    if (!birds.has(h)) birds.set(h, { handle: h, threads: new Map(), files: new Map(), findings: [], verdicts: [] });
    return birds.get(h);
  };
  for (const ev of messages(events)) {
    const h = handleOf(ev.data.from);
    if (!h || ignore.has(h) || ev.data.sender_kind === 'external') continue;
    const thread = text(ev.data.thread);
    const body = text(ev.data.text);
    const f = parseFinding(body);
    if (f && hit(thread, f.claim, f.evidence)) bird(h).findings.push({ id: idOf(ev), kind: f.kind, thread, claim: f.claim });
    const verdict = /\bverdict\s*:/i.test(body) ? parseAmsSignal(body)?.verdict : null;
    // A verdict names what it judged: its words count, as a finding's do.
    if (verdict && hit(thread, body)) bird(h).verdicts.push({ id: idOf(ev), verdict, thread });
    if (thread && hit(thread)) {
      const row = bird(h).threads.get(thread) || { thread, messages: 0, lastId: 0 };
      row.messages += 1;
      row.lastId = Math.max(row.lastId, idOf(ev));
      bird(h).threads.set(thread, row);
    }
  }
  for (const c of Array.isArray(commits) ? commits : []) {
    const h = handleOf(c.by);
    // Only a bird's own commit credits a file: never a merge row (lark #15217).
    if (!h || ignore.has(h) || (c.kind && c.kind !== 'commit')) continue;
    for (const path of Array.isArray(c.files) ? c.files : []) {
      if (!hit(path)) continue;
      const b = bird(h);
      if (!b.files.has(path)) b.files.set(path, { path, sha: text(c.sha).slice(0, 9), commits: 0 });
      b.files.get(path).commits += 1;
    }
  }
  return [...birds.values()].map(b => {
    const threads = [...b.threads.values()].sort((x, y) => y.messages - x.messages || y.lastId - x.lastId);
    const files = [...b.files.values()].sort((x, y) => y.commits - x.commits || x.path.localeCompare(y.path));
    const score = files.length * WEIGHT.file + threads.length * WEIGHT.thread + b.verdicts.length * WEIGHT.verdict
      + b.findings.reduce((n, f) => n + WEIGHT[f.kind], 0);
    return { handle: b.handle, score, threads, files, findings: b.findings, verdicts: b.verdicts };
  }).filter(b => b.score > 0).sort((a, b) => b.score - a.score || a.handle.localeCompare(b.handle));
}

/** One line per bird for the CLI and the Inspector. */
export function whoLine(row, { max = 3 } = {}) {
  const parts = [];
  if (row.files.length) parts.push(`committed ${row.files.slice(0, max).map(f => `${f.path} (${f.sha})`).join(', ')}${row.files.length > max ? ` +${row.files.length - max}` : ''}`);
  const finds = row.findings.filter(f => f.kind === 'finding');
  if (finds.length) parts.push(`found ${finds.slice(-max).map(f => `#${f.id}`).join(', ')}${finds.length > max ? ` +${finds.length - max}` : ''}`);
  const guesses = row.findings.length - finds.length;
  if (guesses) parts.push(`${guesses} guess${guesses === 1 ? '' : 'es'}`);
  if (row.verdicts.length) parts.push(`judged ${row.verdicts.slice(-max).map(v => `${v.verdict} #${v.id}`).join(', ')}${row.verdicts.length > max ? ` +${row.verdicts.length - max}` : ''}`);
  if (row.threads.length) parts.push(`worked ${row.threads.slice(0, max).map(t => `#${t.thread} (${t.messages})`).join(', ')}${row.threads.length > max ? ` +${row.threads.length - max}` : ''}`);
  return `@${row.handle}: ${parts.join(' · ')}`;
}

/**
 * Epistemic-gated findings library: keeps ONLY evidence-backed FINDING entries
 * (never GUESSes, never raw chat prose) and excludes findings rejected by a later
 * REJECT/OBJECTION reply or citation. Author handles are stripped so downstream
 * workers inherit verified facts without conversational herding or author bias.
 */
export function vettedLibrary(events, { thread = '', max = 50, excludeRejected = true } = {}) {
  const filterThread = text(thread).replace(/^#/, '');
  const all = findingsIn(events);
  const later = messages(events);
  let excludedGuesses = 0;
  let excludedRejected = 0;
  const items = [];
  for (const f of all) {
    if (filterThread && f.thread !== filterThread) continue;
    if (f.kind !== 'finding') {
      excludedGuesses++;
      continue;
    }
    if (excludeRejected) {
      const disputed = later.some(ev => {
        if (idOf(ev) <= f.id || ev.data.sender_kind === 'external') return false;
        const body = text(ev.data.text);
        const targets = replyOf(ev) === f.id || citesId(body, f.id);
        return targets && rejects(body);
      });
      if (disputed) {
        excludedRejected++;
        continue;
      }
    }
    items.push({ id: f.id, thread: f.thread, claim: f.claim, evidence: f.evidence, doubt: f.doubt });
  }
  const sliced = max > 0 ? items.slice(-max) : items;
  return { count: sliced.length, totalVetted: items.length, excludedGuesses, excludedRejected, items: sliced };
}

/** Format a vetted findings library as a compact, prose-free epistemic context packet. */
export function formatVettedLibrary(lib) {
  if (!lib || !Array.isArray(lib.items) || !lib.items.length) {
    return '[vetted-findings-library: 0 evidence-backed findings; guesses and raw chat excluded]';
  }
  const header = `[vetted-findings-library: ${lib.items.length} evidence-backed finding${lib.items.length === 1 ? '' : 's'}; guesses and raw chat excluded]`;
  const lines = lib.items.map(f => [
    `- #${f.id}`,
    f.thread ? `[thread: ${f.thread}]` : '',
    `Claim: ${f.claim}`,
    `| Evidence: ${f.evidence}`,
    f.doubt ? `| Doubt: ${f.doubt}` : '',
  ].filter(Boolean).join(' '));
  return [header, ...lines].join('\n');
}

const NEGATIVE_BELIEF_RE = /\b(?:does\s+not\s+work|doesn['’]t\s+work|cannot\s+beat|can['’]t\s+beat|impossible|never\s+beats?|exceeds\s+gather|dead\s+end)\b/i;

/**
 * Strip negative prose conclusions from vetted findings so Gen 2+ board-connected
 * workers inherit raw measured evidence without inheriting stale Gen-1 lock-in beliefs.
 */
export function formatRawMetricsLibrary(lib) {
  if (!lib || !Array.isArray(lib.items) || !lib.items.length) {
    return '[raw-metrics-library: 0 measured findings]';
  }
  const lines = lib.items
    .filter(f => f.evidence && !NEGATIVE_BELIEF_RE.test(f.claim))
    .map(f => `- #${f.id} Evidence: ${f.evidence}`);
  if (!lines.length) return '[raw-metrics-library: 0 non-negative measured findings]';
  return [`[raw-metrics-library: ${lines.length} measured finding${lines.length === 1 ? '' : 's'}; negative prose beliefs stripped]`, ...lines].join('\n');
}

/** Format a persistent Graveyard entry for dropped/pruned leads (Claude Conjectures pattern). */
export function formatGraveyardEntry({ idea, reason = '', score = null, seedId = '', artifact = '' } = {}) {
  const cleanIdea = text(idea).trim();
  if (!cleanIdea) throw new Error('graveyard entry requires an idea');
  const lines = [`GRAVEYARD: ${cleanIdea}`];
  if (text(reason).trim()) lines.push(`Reason: ${text(reason).trim()}`);
  if (typeof score === 'number' && Number.isFinite(score)) lines.push(`Score: ${score}`);
  if (text(seedId).trim()) lines.push(`Seed: ${text(seedId).trim()}`);
  if (text(artifact).trim()) lines.push(`Artifact: ${text(artifact).trim()}`);
  return lines.join('\n');
}

/** Parse a `GRAVEYARD:` or `GRAVEYARD_RESURRECTED:` message body. */
export function parseGraveyardEntry(body) {
  const raw = text(body);
  const resMatch = raw.match(/^GRAVEYARD_RESURRECTED:\s*#?(\d+)\b(.*)$/im);
  if (resMatch) {
    return { kind: 'resurrected', targetId: Number(resMatch[1]), note: text(resMatch[2]) };
  }
  const m = raw.match(/^GRAVEYARD:\s*(.+)$/im);
  if (!m) return null;
  const reason = (raw.match(/^Reason:\s*(.+)$/im) || [])[1] || '';
  const scoreRaw = (raw.match(/^Score:\s*([+-]?\d+(?:\.\d+)?)$/im) || [])[1];
  const seedId = (raw.match(/^Seed:\s*(.+)$/im) || [])[1] || '';
  const artifact = (raw.match(/^Artifact:\s*(.+)$/im) || [])[1] || '';
  return {
    kind: 'graveyard',
    idea: text(m[1]),
    reason: text(reason),
    score: scoreRaw !== undefined ? Number(scoreRaw) : null,
    seedId: text(seedId),
    artifact: text(artifact),
  };
}

/**
 * Extract persistent Graveyard entries from journal events (anonymized; excludes resurrected
 * entries unless includeResurrected is true).
 */
export function graveyardEntries(events, { thread = '', includeResurrected = false, max = 50 } = {}) {
  const filterThread = text(thread).replace(/^#/, '');
  const resurrected = new Set();
  const raw = [];
  for (const ev of messages(events)) {
    const parsed = parseGraveyardEntry(ev.data.text);
    if (!parsed) continue;
    if (parsed.kind === 'resurrected') {
      resurrected.add(parsed.targetId);
      continue;
    }
    const evThread = text(ev.data.thread);
    if (filterThread && evThread !== filterThread) continue;
    raw.push({
      id: idOf(ev),
      thread: evThread,
      idea: parsed.idea,
      reason: parsed.reason,
      score: parsed.score,
      seedId: parsed.seedId,
      artifact: parsed.artifact,
    });
  }
  const items = raw
    .map(item => ({ ...item, resurrected: resurrected.has(item.id) }))
    .filter(item => includeResurrected || !item.resurrected);
  const resurrectedInScope = raw.filter(item => resurrected.has(item.id)).length;
  const sliced = max > 0 ? items.slice(-max) : items;
  return { count: sliced.length, total: raw.length, resurrectedCount: resurrectedInScope, items: sliced };
}

/** Format persistent Graveyard entries for a plateau-triggered Grave Digger bird. */
export function formatGraveyard(list) {
  if (!list || !Array.isArray(list.items) || !list.items.length) {
    return '[graveyard: 0 open dropped leads]';
  }
  const header = `[graveyard: ${list.items.length} dropped lead${list.items.length === 1 ? '' : 's'} eligible for resurrection]`;
  const lines = list.items.map(g => [
    `- #${g.id}`,
    `Idea: ${g.idea}`,
    g.reason ? `| Dropped: ${g.reason}` : '',
    g.score !== null ? `| Score: ${g.score}` : '',
    g.artifact ? `| Artifact: ${g.artifact}` : '',
  ].filter(Boolean).join(' '));
  return [header, ...lines].join('\n');
}

const FACT_KIND_TAG_RE = /\[kind\s*:\s*(DATA_GOTCHA|NULL_RESULT|POSITIVE_CONTROL|FINDING|GRAVEYARD)\]/i;

/**
 * Extract project-promotable facts from swarm journal events:
 * - Evidence-backed FINDING entries surviving review/red-team (excluding guesses & rejected claims)
 * - Open GRAVEYARD entries so downstream swarms avoid repeating dead-ends.
 */
export function extractPromotableFacts(events, { swarmId = '', max = 50 } = {}) {
  const vetted = vettedLibrary(events, { max, excludeRejected: true });
  const grave = graveyardEntries(events, { max, includeResurrected: false });
  const out = [];
  for (const item of vetted.items) {
    const kindMatch = FACT_KIND_TAG_RE.exec(item.claim) || FACT_KIND_TAG_RE.exec(item.evidence);
    const kind = kindMatch ? kindMatch[1].toUpperCase() : 'FINDING';
    const claim = oneLine(item.claim.replace(FACT_KIND_TAG_RE, ''));
    if (!claim) continue;
    out.push({
      kind,
      claim,
      evidence: item.evidence,
      doubt: item.doubt || '',
      sourceSwarm: text(swarmId),
      sourceThread: item.thread || '',
      verdictRef: `#${item.id}`,
    });
  }
  for (const g of grave.items) {
    out.push({
      kind: 'GRAVEYARD',
      claim: g.idea,
      evidence: [g.reason && `Dropped: ${g.reason}`, g.artifact && `Artifact: ${g.artifact}`].filter(Boolean).join(' | '),
      doubt: '',
      sourceSwarm: text(swarmId),
      sourceThread: g.thread || '',
      verdictRef: `#${g.id}`,
    });
  }
  return out;
}
