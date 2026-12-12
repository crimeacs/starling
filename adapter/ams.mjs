// Only the author's task should move a card. Attached source can contain sample
// commands, other people's artifact tags and even a verdict. Preserve any trailing
// artifact digest and leave the original journal event available to the receiver.
export function dispatchText(text) {
  const start = text.indexOf('\n\n[starling-checks]\nVerification plan\n');
  if (start < 0) return text;
  const closing = '\n[/starling-checks]';
  const end = text.lastIndexOf(closing);
  return end > start ? text.slice(0, start) + text.slice(end + closing.length) : text;
}

// Consume quoted literals and complete routing tags together so an example
// inside a task description or code span cannot be treated as a phase change.
const literalOrTag = /(`+).*?\1|"[^"]*"|“[^”]*”|‘[^’]*’|(?<!\w)'[^']*'(?!\w)|\[(?:phase|task|artifact|thread|next)\s*:(?:[^\[\]]|\[[^\]]*\])*(?:\]|$)/gi;
const phaseTag = /^\[phase\s*:\s*(explore|prove|build|judge|backtrack)\s*\]$/i;
// List markers: '-', '1.', '1)' and the parenthesised '(4)' a numbered review uses.
const listMarker = /^(?:[-*+]|\d{1,9}[.)]|\(\d{1,9}\))[ \t]+/;
const exampleHeading = /\b(?:examples?|templates?)(?:\s+(?:responses?|verdicts?|outputs?|formats?))?\s*:$|\b(?:return|reply|respond|choose|use|give|provide|select)\b[^:]{0,80}\b(?:with|either|one of|following|format|verdict|options?)\s*:$/i;

// Share Markdown exclusions with the ordinary evidence classifier. A verdict in
// a template or code sample must not become a plain-text "tests passed" report.
export function* authoredLines(text) {
  let fence = '';
  let example = false;
  for (const line of text.split(/\r?\n/)) {
    const content = line.trimStart().replace(listMarker, '');
    const marker = /^(`{3,}|~{3,})(.*)$/.exec(content);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = '';
      continue;
    }
    if (/^(?: {4}| {0,3}\t)|^\s*>/.test(line)) continue;
    if (marker) { fence = marker[1]; continue; }
    if (example && (!content.trim() || /^(?:\*\*)?VERDICT\s*:/i.test(content))) continue;
    const heading = content.replace(/^#{1,6}\s+/, '').replace(/\*\*|__/g, '').replace(/\s+#+\s*$/, '').trimEnd();
    example = exampleHeading.test(heading) || (/^#{1,6}\s+/.test(content) && exampleHeading.test(heading + ':'));
    yield line;
  }
}

const namedWork = /^(?:(?:the|this|that|these|those|both)\s+\S|(?:PR|patch|revision|commit|slice|build)\s+[\w#]|#\d+\b)/i;
const contingent = /\b(?:(?:only\s+)?(?:if|when|after|once)|unless|pending|provided|assuming|conditional on|subject to|as long as)\b/i;
const verdictOption = /\b(?:or|otherwise)\s+(?:VERDICT\s*:\s*)?(?:ACCEPT|REJECT)\b|\/\s*(?:ACCEPT|REJECT)\b/i;

function readVerdict(body) {
  const line = body.replace(listMarker, '');
  // '**VERDICT: REJECT.** <reason>' is how a judge often closes the bold (council bench, 2026-12-05): it was dropped.
  const boldHead = /^\*\*VERDICT\s*:\s*(ACCEPT|REJECT)[.!]?\*\*/i.exec(line);
  const statement = boldHead ? line : line.replace(/^\*\*([^*]+)\*\*$/, '$1');
  const head = boldHead || /^VERDICT\s*:\s*(ACCEPT|REJECT)\b/i.exec(statement);
  if (!head) return null;
  const tail = statement.slice(head[0].length);
  const rest = tail.trim();
  const verdict = head[1].toUpperCase();
  if (!rest || /^[.!]$/.test(rest)) return { verdict, reason: null };
  const reason = /^(?:(?:[,;:—–-]\s*|\.\s+)(\S.*)|\((.+)\))$/.exec(rest);
  const detail = reason ? (reason[1] || reason[2]).trim() : rest;
  const namedAcceptance = verdict === 'ACCEPT' && namedWork.test(detail);
  if (!reason && (!/^\s/.test(tail) || (!boldHead && !namedAcceptance))) return null;
  const clause = detail.split(/(?<=[.!?])\s+/, 1)[0];
  // "<reason>" is an unfilled template; a quoted or code literal ('<X>/.worktrees/<h>') is not.
  const unquoted = clause.replace(/(`+).*?\1|"[^"]*"|“[^”]*”|‘[^’]*’|(?<!\w)'[^']*'(?!\w)/g, ' ');
  if (/\?$/.test(clause) || /<[^>]*>/.test(unquoted) || verdictOption.test(clause)) return null;
  const condition = contingent.exec(clause);
  if (condition) {
    // Canonical reasons can describe tested behavior ("the parser handles empty input when cold").
    // A condition attached directly to the named work ("the patch only if ...") withholds approval.
    const before = clause.slice(0, condition.index).trim();
    const qualifiedTarget = namedAcceptance && /^(?:[\w-]+\s+){0,2}[\w#./-]+(?:\s+(?:in|at)\s+#\d+)?$/i.test(before);
    if (!before || (!reason && !boldHead) || qualifiedTarget) return null;
  }
  return { verdict, reason: detail || null };
}

/** Read authored signals. Quoted examples, Markdown code and routing metadata cannot issue a verdict. */
export function parseAmsSignal(text) {
  const signal = { phase: null, candidate: null, objection: null, verdict: null, reason: null, counterfactual: null };
  if (typeof text !== 'string' || !/\[phase\s*:|\b(?:CANDIDATE|OBJECTION|VERDICT|COUNTERFACTUAL)\s*:/i.test(text)) return signal;
  for (const line of authoredLines(text)) {
    const body = line.replace(literalOrTag, token => {
      if (!token.startsWith('[')) return token;
      const phase = phaseTag.exec(token)?.[1].toLowerCase();
      if (phase) signal.phase = phase === 'build' ? 'prove' : phase;
      return '';
    }).trim();
    const report = /^(CANDIDATE|OBJECTION|COUNTERFACTUAL)\s*:\s*(\S.*)$/i.exec(body);
    if (report) signal[report[1].toLowerCase()] = report[2].trim();
    const verdict = readVerdict(body);
    if (verdict) Object.assign(signal, verdict);
  }
  return signal;
}

/**
 * The authored line a message's verdict is read from: the one parseAmsSignal takes it from (the
 * last that states one), without its routing tags. '' when the message gives no verdict. A quoted
 * line, a code sample or a template can state a verdict but is never this line.
 */
export function verdictLine(text) {
  let found = '';
  if (typeof text !== 'string' || !/\bVERDICT\s*:/i.test(text)) return found;
  for (const line of authoredLines(text)) {
    const body = line.replace(literalOrTag, token => (token.startsWith('[') ? '' : token)).trim();
    if (readVerdict(body)) found = body;
  }
  return found;
}

// Journal ids can be replayed on reconnect and reused after a database reset.
function activeMessages(events) {
  const messages = new Map();
  for (const event of events) {
    if (event?.db_reset === true) {
      messages.clear();
      continue;
    }
    if (event?.type !== 'message' || !event.data) continue;
    const key = Number.isSafeInteger(event.id) ? event.id : event;
    if (!messages.has(key)) messages.set(key, event);
    else {
      const prior = messages.get(key);
      if (prior && prior !== event && (prior.instance !== event.instance ||
          JSON.stringify(prior.data) !== JSON.stringify(event.data))) messages.set(key, null);
    }
  }
  return [...messages.values()].filter(Boolean);
}

const handle = value => typeof value === 'string' ? value.trim().replace(/^@/, '').toLowerCase() : '';
export const EXECUTOR_LOOP_THRESHOLD = 2;

function normalizeToolKind(row) {
  const raw = String(row?.tool || row?.variant || row?.provider || '').trim().toLowerCase();
  if (raw.includes('claude')) return 'claude';
  if (raw.includes('codex')) return 'codex';
  if (raw.includes('antigravity') || raw === 'agy' || raw === 'adhoc') return 'antigravity';
  if (raw.includes('gemini')) return 'gemini';
  return raw || null;
}

function fallbackCrossTool(stalledTool) {
  if (stalledTool === 'codex') return 'claude';
  if (stalledTool === 'claude') return 'codex';
  if (stalledTool === 'antigravity') return 'claude';
  return 'claude';
}

function crossToolRank(stalledTool, candidateTool) {
  if (!candidateTool) return 1;
  if (stalledTool && candidateTool === stalledTool) return 3;
  if (stalledTool === 'codex') return candidateTool === 'claude' ? 0 : 1;
  if (stalledTool === 'claude') return candidateTool === 'codex' ? 0 : 1;
  if (stalledTool === 'antigravity') return candidateTool === 'claude' ? 0 : candidateTool === 'codex' ? 0.5 : 1;
  return 0;
}

function normalizeOuterRoster(roster) {
  const map = new Map();
  for (const row of Array.isArray(roster) ? roster : []) {
    if (typeof row === 'string') {
      const h = handle(row.split('/').pop());
      if (h && !map.has(h)) map.set(h, { handle: h, tool: null, state: 'listening', available: true });
      continue;
    }
    if (!row || typeof row !== 'object') continue;
    const parent = handle(row.parent_name);
    const idTail = typeof row.id === 'string' ? handle(row.id.split('/').pop()) : '';
    const base = handle(row.base_name || row.handle) || idTail || handle(row.name);
    if (!base || (parent && parent !== base)) continue;
    const hasExplicitState = typeof row.status === 'string' || typeof row.state === 'string';
    const state = hasExplicitState ? String(row.status || row.state).trim().toLowerCase() : 'listening';
    const available = !hasExplicitState || ['listening', 'active', 'launching'].includes(state);
    const tool = normalizeToolKind(row);
    const prev = map.get(base);
    if (!prev || (!prev.available && available) || (!prev.tool && tool)) {
      map.set(base, { handle: base, tool: tool || prev?.tool || null, state, available });
    }
  }
  return map;
}

function extractMessageThread(data) {
  const direct = typeof data?.thread === 'string' ? data.thread.trim().replace(/^#/, '').toLowerCase() : '';
  if (direct) return direct;
  if (typeof data?.text === 'string') {
    const m = /\[thread\s*:\s*([^\[\]\r\n]+)\]/i.exec(data.text);
    if (m) return m[1].trim().replace(/^#/, '').toLowerCase();
  }
  return '';
}

// A reply reference that is present but cannot be resolved to exactly one earlier message.
// Revision identity a message names (#6965): digests / commit ids in its prose, and its [artifact: …]
// paths. Bracketed tags never count as prose.
const ARTIFACT_TAG_RE = /\[artifact:\s*([^\]]+)\]/gi;
const ANY_TAG_RE = /\[[a-z][\w -]*:[^\]]*\]/gi;
const DIGEST_RE = /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,64}\b/gi;
const AUXILIARY_DIGEST_RE = /\b(?:previous|prior|earlier|former|old|replac\w*|supersed\w*|based on|predecessor|parent|was|were|input|log|logs|diagnostic\w*|fixture\w*|baseline|reference|companion|dataset|test data)\b/i;
function revisionIdentity(text) {
  const paths = new Set();
  for (const m of String(text || '').matchAll(ARTIFACT_TAG_RE)) {
    for (const p of m[1].split(/[,\s]+/)) if (p) paths.add(p.trim());
  }
  // `[artifact-sha256: …]` is written by the CLI from the submitted file itself (#7365): when present it
  // IS the submission's identity, ahead of anything the prose says.
  const tagged = new Set();
  for (const m of String(text || '').matchAll(/\[artifact-sha256:\s*([^\]]+)\]/gi)) {
    for (const d of m[1].match(/\b[0-9a-f]{64}\b/gi) || []) tagged.add(d.toLowerCase());
  }
  const prose = String(text || '').replace(ANY_TAG_RE, ' ');
  const digests = new Set([...(prose.match(DIGEST_RE) || []).map(d => d.toLowerCase()), ...tagged]);
  // The digests a message offers as ITS submission: those not in a clause that marks them as a reference
  // (a predecessor it replaces, an input checksum, a diagnostic log, a fixture...) (#7160).
  const primary = new Set();
  // A marker covers the next digest in its clause, and every digest coordinated with it ("logs <A> and
  // <B>", "<A>, <B>"): "v2 X with a new log Y", "X replaces Y" and "log Y for the unchanged build X" keep
  // X as the submission (#7219/#7270).
  const listed = prose
    .replace(/([0-9a-f]{7,64})\s*\)/gi, '$1 ')
    // A semicolon separates statements: it joins a list only when the digest after it stands alone.
    .replace(/;\s*(?=(?:sha-?256\s*:?\s*)?[0-9a-f]{7,64}\b\s*(?:$|[.;,]|(?:and|or)\s))/gi, ', ')
    .replace(/(?:,|\(|\s)\s*(?:(?:and|or|plus|also|as well as|along with|together with)\s+)*(?=(?:sha-?256\s*:?\s*)?[0-9a-f]{7,64}\b)/gi, m => (/[,(]|\b(?:and|or|plus|also|as well as|along with|together with)\b/i.test(m) ? ' and ' : m));
  for (const clause of listed.split(/[.;,()\n]+(?=\s|$)|[;()\n]/)) {
    let from = 0;
    let prevAux = null;
    for (const m of clause.matchAll(DIGEST_RE)) {
      const lead = clause.slice(from, m.index);
      let aux;
      // A listed digest that opens its own statement ("<A>; <X> is the new parser") is not part of the
      // list: it is judged by its own words. A plural verb ("<A> and <B> are from the same run") speaks
      // for the whole list, so it does not (#7389).
      const tail = clause.slice(m.index + m[0].length);
      const ownWords = tail.split(DIGEST_RE)[0];
      const opensStatement =
        /^\s*(?:is|was|=|:|contains|holds|has|becomes|now|identifies|marks|names|denotes|refers)\b|^\s*[=:]/i.test(tail) ||
        /\b(?:submit\w*|new (?:artifact|build|binary|revision)|rebuilt)\b/i.test(ownWords);
      if (prevAux !== null && !opensStatement && /^\s*(?:(?:and|or|&|\/|plus|also|as well as|along with|together with)\s*)*(?:sha-?256\s*:?\s*)?$/i.test(lead)) {
        aux = prevAux;
      } else {
        // "I replaced the algorithm and submitted v3 at X": a submission verb after the marker
        // re-labels the digest as the submission.
        const cue = [...lead.matchAll(/\bsubmit\w*/gi)].pop();
        aux = AUXILIARY_DIGEST_RE.test(cue ? lead.slice(cue.index) : lead);
      }
      if (!aux) primary.add(m[0].toLowerCase());
      prevAux = aux;
      from = m.index + m[0].length;
    }
  }
  // With every digest labelled a reference, the message still names which attempt it is about, but its
  // unseen references (a new log, new notes) are not new submitted bytes.
  if (tagged.size) return { digests: tagged, primary: tagged, referencesOnly: false, tagged: true, paths, prose };
  return { digests, primary: primary.size ? primary : digests, referencesOnly: primary.size === 0, paths, prose };
}
// A request that says it asks for another look at the same, unchanged submission (#6924).
// Only the fallback when a request names no revision identity at all; applied to prose, never to tags.
const RECHECK_RE = /\b(?:re-?check|re-?review|reconsider|re-?assess|re-?verify|unchanged|unmodified|byte-identical|same (?:exact |unmodified |unchanged )?(?:artifact|revision|submission|candidate|version)|no (?:revised|new) (?:submission|revision))\b/i;
const UNRESOLVED_REPLY = -0.5;
const SHORT_RE = /^[A-Z0-9]{4}$/;
const isRecordValue = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const strValue = v => (typeof v === 'string' ? v : '');
const nonEmptyValue = v => (typeof v === 'string' && v.trim() ? v : null);
const positiveId = v => Number.isSafeInteger(v) && v > 0;

// The reply-relevant fields of adapter/project-hcom.mjs messageView.
function replyView(ev) {
  const d = isRecordValue(ev.data) ? ev.data : {};
  const foreign = Object.hasOwn(d, '_relay');
  const origin = d._relay;
  const relay = isRecordValue(origin) && positiveId(origin.id) && SHORT_RE.test(strValue(origin.short))
    && (!Object.hasOwn(origin, 'device') || nonEmptyValue(origin.device))
    ? { id: origin.id, short: origin.short, device: nonEmptyValue(origin.device) }
    : null;
  const inst = strValue(ev.instance);
  const inferredKind = inst.startsWith('ext_') ? 'external' : inst.startsWith('sys_') ? 'system' : 'instance';
  const senderKind = Object.hasOwn(d, 'sender_kind') ? strValue(d.sender_kind) : inferredKind;
  const prefix = senderKind === 'external' ? 'ext_' : senderKind === 'system' ? 'sys_' : '';
  const from = strValue(d.from) || (prefix && inst.startsWith(prefix) ? inst.slice(prefix.length) : inst);
  const verifiedAuthor = Boolean(from) && ['instance', 'external', 'system'].includes(senderKind)
    && (!inst || inst === prefix + from)
    && (foreign ? Boolean(relay && from.endsWith(':' + relay.short)) : !/:[A-Z0-9]{4}$/.test(from));
  return {
    id: ev.id,
    verifiedAuthor,
    replyTo: typeof d.reply_to === 'number' || typeof d.reply_to === 'string' ? String(d.reply_to).trim() : '',
    replyToLocal: positiveId(d.reply_to_local) ? d.reply_to_local : null,
    hasReplyTo: Object.hasOwn(d, 'reply_to'),
    hasReplyToLocal: Object.hasOwn(d, 'reply_to_local'),
    foreign,
    relay,
  };
}

/**
 * Resolve reply references exactly as HCOM's thread view does (adapter/project-hcom.mjs
 * replyIndexes / canonicalReplyId / resolveReplyTarget / precedes), #6800/#6857:
 * - `N:SHORT` names origin event N on device SHORT (or a local row when SHORT is this observer's
 *   own short); a short claimed by two different full device ids is ambiguous;
 * - a bare `N` from a local writer is local row N; on an import it is origin N on the writer's device;
 * - a local writer's `reply_to_local` must agree with the resolved target;
 * - the target must precede the reply (same-origin imports compare origin ids, since relay
 *   backfill can import a child before its parent).
 * Returns (event) => null when the event carries no reference, the target's local event id, or
 * UNRESOLVED_REPLY when a reference is present but missing, ambiguous, conflicting or out of order.
 */
function buildReplyResolver(messages, localDeviceShort = '') {
  const short0 = SHORT_RE.test(strValue(localDeviceShort)) ? localDeviceShort : null;
  const views = messages.filter(ev => isRecordValue(ev) && positiveId(ev.id)).map(replyView);
  const byId = new Map();
  const byOrigin = new Map();
  const devices = new Map();
  const conflictingShorts = new Set();
  const unique = (map, key, v) => map.set(key, map.has(key) ? null : v);
  for (const m of views) {
    unique(byId, m.id, m);
    if (!m.relay) continue;
    const { id, short, device } = m.relay;
    unique(byOrigin, `${id}:${short}`, m);
    if (short === short0) conflictingShorts.add(short);
    if (device) {
      if (devices.has(short) && devices.get(short) !== device) conflictingShorts.add(short);
      devices.set(short, device);
    }
  }
  const canonical = m => {
    if (!m.verifiedAuthor || byId.get(m.id) !== m) return false;
    if (!m.foreign) return true;
    if (!m.relay || conflictingShorts.has(m.relay.short)) return false;
    return byOrigin.get(`${m.relay.id}:${m.relay.short}`) === m;
  };
  const precedes = (orig, reply) => {
    if (!reply.foreign) return orig.id < reply.id;
    if (orig.relay && reply.relay && orig.relay.short === reply.relay.short) return orig.relay.id < reply.relay.id;
    return true;
  };
  const viewOf = ev => (isRecordValue(ev) && positiveId(ev.id) ? byId.get(ev.id) || replyView(ev) : replyView(ev || {}));
  const resolve = ev => {
    const reply = viewOf(ev);
    if (!reply.hasReplyTo && !reply.hasReplyToLocal) return null;
    // As in HCOM's resolver, the reply itself must be attributable (#6924): a verified, uniquely
    // indexed author, and for an import an unambiguous device short.
    if (!canonical(reply)) return UNRESOLVED_REPLY;
    if (reply.hasReplyToLocal && !reply.replyToLocal) return UNRESOLVED_REPLY;
    const match = /^(\d+)(?::([A-Z0-9]{4}))?$/.exec(reply.replyTo);
    if (reply.hasReplyTo && (!match || !positiveId(Number(match[1])))) return UNRESOLVED_REPLY;
    if (!match && (reply.foreign || !reply.replyToLocal)) return UNRESOLVED_REPLY;
    const id = match ? Number(match[1]) : reply.replyToLocal;
    const short = match?.[2];
    let target;
    if (short) {
      if (conflictingShorts.has(short)) return UNRESOLVED_REPLY;
      if (short === short0 && reply.foreign) {
        target = byId.get(id);
        if (target?.foreign) return UNRESOLVED_REPLY;
      } else {
        target = byOrigin.get(`${id}:${short}`);
      }
    } else if (reply.foreign) {
      if (reply.hasReplyToLocal && reply.replyToLocal !== id) return UNRESOLVED_REPLY;
      target = reply.relay ? byOrigin.get(`${id}:${reply.relay.short}`) : null;
    } else {
      target = byId.get(id);
    }
    if (!target || !canonical(target)) return UNRESOLVED_REPLY;
    if (!reply.foreign && reply.hasReplyToLocal && reply.replyToLocal !== target.id) return UNRESOLVED_REPLY;
    if (!precedes(target, reply)) return UNRESOLVED_REPLY;
    return target.id;
  };
  // Whether a message's own author is attributable, linked or not (#6972): HCOM gives a message from
  // an ambiguous relay writer no canonical id, so it cannot approve anything.
  resolve.attributable = ev => canonical(viewOf(ev));
  return resolve;
}

function parseRedelegateAndHandoff(text) {
  let hasRedelegateLine = false;
  let redelegateFrom = '';
  let redelegateTo = '';
  let hasHandoff = false;
  if (typeof text !== 'string') return { hasRedelegateLine, redelegateFrom, redelegateTo, hasHandoff };
  for (const line of authoredLines(text)) {
    const clean = line.replace(literalOrTag, token => (token.startsWith('[') ? '' : token)).trim();
    const reMatch = /^(?:[-*+]\s+)?REDELEGATE\s*:\s*(?:@?([a-z0-9_-]+)\s*(?:->|→|=>|to)\s*)?@?([a-z0-9_-]+)\b/i.exec(clean);
    if (reMatch) {
      hasRedelegateLine = true;
      redelegateFrom = handle(reMatch[1] || '');
      redelegateTo = handle(reMatch[2] || '');
    }
    if (/^HANDOFF\s*:/i.test(clean)) hasHandoff = true;
  }
  return { hasRedelegateLine, redelegateFrom, redelegateTo, hasHandoff };
}

/**
 * Detect single-executor rework loops where the same executor accumulates >= 2 consecutive
 * rejected submission rounds on an open #thread without an independent current ACCEPT or
 * verified executor transfer, and recommend a fresh cross-harness peer while preserving
 * Generator-Evaluator Separation (excluding active and designated reviewers).
 */
export function detectExecutorLoops({ events = [], roster = [], board = [], localDeviceShort = '' } = {}) {
  const messages = activeMessages(events);
  if (!messages.length) return [];
  const resolveReply = buildReplyResolver(messages, localDeviceShort);
  // Revision identity per message seq, so a follow-up request is matched to the bytes it names (#6965).
  const identOf = new Map();
  const roundIdentity = (round, kind) => {
    const out = new Set();
    for (const id of round.ids) for (const x of identOf.get(id)?.[kind] || []) out.add(x);
    return out;
  };
  // Digests match when equal or when one is an unambiguous shortened form (>= 7 hex) of the other.
  const sameDigest = (a, b) => a === b || (a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a)));
  const anyDigest = (xs, ys) => {
    for (const x of xs) for (const y of ys) if (sameDigest(x, y)) return true;
    return false;
  };
  // An attempt's tagged bundle: the machine digests of the message that submitted it, and only that
  // one; a review request or forward that joined the attempt never defines its bytes (#7527). Two
  // bundles are the same revision only when every file matches, in any order (#7495).
  const bundleOf = round => {
    const first = round.ids.values().next();
    if (first.done) return null;
    const i = identOf.get(first.value);
    return i?.tagged ? i.primary : null;
  };
  const sameBundle = (a, b) => [...a].every(x => anyDigest([x], b)) && [...b].every(y => anyDigest([y], a));
  // Each attempt's OWN revision: the digests its messages introduce, not those it merely cites from an
  // earlier attempt (a predecessor, an input checksum, an unchanged companion file) (#7058).
  const ownIdentities = st => {
    const owned = [];
    const earlier = [];
    for (const r of st.rounds) {
      const all = roundIdentity(r, 'digests');
      owned.push(new Set([...all].filter(x => !anyDigest([x], earlier))));
      earlier.push(...all);
    }
    return owned;
  };
  // Which attempt a request names by digest: 'same' (the newest), 'old' (only a superseded one), 'new'
  // (bytes no attempt carried, while the newest names its own: new work even when it also cites what it
  // replaces), or 'unknown' (no digest, or none attributable). Paths never decide: a stable path can hold
  // changed bytes (#6965/#7058).
  const namedRevision = (st, seq) => {
    const ident = identOf.get(seq);
    const mine = ident?.primary;
    const newest = st.rounds[st.rounds.length - 1];
    if (!mine || mine.size === 0 || !newest) return 'unknown';
    if (ident.tagged) {
      // Machine digests name a whole bundle (#7495): it is the attempt whose tagged bundle it equals,
      // newest first, so a rollback to earlier bytes submitted as the newest attempt is that attempt.
      // A different combination (an archived file beside a current companion) is not the newest.
      const bundles = st.rounds.map(bundleOf);
      const last = bundles[bundles.length - 1];
      if (last && sameBundle(mine, last)) return 'same';
      if (bundles.slice(0, -1).some(b => b && sameBundle(mine, b))) return 'old';
      if (last) return 'new';
    }
    const owned = ownIdentities(st);
    const seen = st.rounds.flatMap(r => [...roundIdentity(r, 'digests')]);
    const unseen = [...mine].some(x => !anyDigest([x], seen));
    if (unseen && !ident.referencesOnly && owned[owned.length - 1].size > 0) return 'new';
    if (anyDigest(mine, owned[owned.length - 1])) return 'same';
    if (owned.slice(0, -1).some(o => anyDigest(mine, o))) return 'old';
    return 'unknown';
  };
  // The executor's review request after its newest attempt was rejected: another look at the same
  // bytes joins that attempt (its Judge may ACCEPT; a repeat REJECT adds no strike); different bytes are
  // a new attempt; naming a superseded attempt opens nothing. Without any identity, `assumeRecheck`
  // decides (#6924/#6965).
  const executorFollowUp = (st, seq, peers, assumeRecheck) => {
    const newest = st.rounds[st.rounds.length - 1];
    const named = namedRevision(st, seq);
    if (named === 'old') return;
    if (named === 'same' || (named === 'unknown' && assumeRecheck)) {
      newest.ids.add(seq);
      addReviewers(st, newest, peers);
      return;
    }
    st.contributors.add(st.currentExecutor);
    addReviewers(st, openOrJoinRound(st, seq), peers);
  };
  // The executor's follow-up while its newest attempt is still unjudged: the same (or unnamed) bytes join
  // it; bytes no attempt carried are a new attempt even before the open one is judged; a superseded
  // attempt's bytes open nothing (#7426).
  const executorOnOpen = (st, seq, peers) => {
    const newest = st.rounds[st.rounds.length - 1];
    const named = namedRevision(st, seq);
    if (named === 'old') return;
    if (named === 'new') {
      const round = newRound(seq);
      st.rounds.push(round);
      st.seededWithoutRound = false;
      st.accepted = false;
      addReviewers(st, round, peers);
      return;
    }
    newest.ids.add(seq);
    addReviewers(st, newest, peers);
  };
  // A verdict that carries a machine digest (`[artifact-sha256: …]`) speaks for those bytes only: it acts
  // on an attempt only when the digest is that attempt's own revision (#7426). Untagged verdicts, and
  // attempts with no identity to compare, keep the link rules.
  const verdictMatches = (st, seq, round) => {
    const ident = identOf.get(seq);
    if (!ident?.tagged || !round) return true;
    const bundle = bundleOf(round);
    if (bundle) return sameBundle(ident.primary, bundle);
    const idx = st.rounds.indexOf(round);
    const own = idx >= 0 ? ownIdentities(st)[idx] : new Set();
    const ref = own.size ? own : roundIdentity(round, 'digests');
    return ref.size === 0 || anyDigest(ident.primary, ref);
  };
  const rosterMap = normalizeOuterRoster(roster);
  const openCardByThread = new Map();
  const boardReviewersByThread = new Map();
  const boardContributorsByThread = new Map();
  const closedThreads = new Set();
  const hasOpenByThread = new Set();
  for (const card of Array.isArray(board) ? board : []) {
    if (!card || typeof card.thread !== 'string') continue;
    const th = card.thread.trim().replace(/^#/, '').toLowerCase();
    if (!th) continue;
    if (card.lane === 'done' || card.lane === 'cancelled') {
      // A card the room closed ends the thread. A card an agent's verdict closed does not override the
      // events: that verdict is re-judged below, so approving a superseded revision cannot erase the
      // newest attempt's strikes (#7058).
      const agentJudged = card.lane === 'done' && card.judgedBy && card.judgedBy !== 'room';
      if (!agentJudged) closedThreads.add(th);
      continue;
    }
    {
      hasOpenByThread.add(th);
      if (!openCardByThread.has(th)) openCardByThread.set(th, card);
      const revSet = boardReviewersByThread.get(th) || new Set();
      if (card.reviewerId) {
        const rev = handle(String(card.reviewerId).split('/').pop());
        if (rev) revSet.add(rev);
      }
      if (card.judgedBy && card.judgedBy !== 'room') {
        const jb = handle(String(card.judgedBy).split('/').pop());
        if (jb) revSet.add(jb);
      }
      boardReviewersByThread.set(th, revSet);

      const contribSet = boardContributorsByThread.get(th) || new Set();
      for (const c of Array.isArray(card.contributors) ? card.contributors : []) {
        const ch = handle(String(c).split('/').pop());
        if (ch) contribSet.add(ch);
      }
      boardContributorsByThread.set(th, contribSet);
    }
  }
  for (const th of hasOpenByThread) closedThreads.delete(th);
  // Who submitted and who gave verdicts, per thread, in this window. The board projection can list a
  // Judge as a contributor because its verdict carried `--artifact` (it filed a card for the bytes it
  // judged, #7426); a board reviewer whose messages here are only verdicts stays a Judge.
  const submittersByThread = new Map();
  const verdictAuthorsByThread = new Map();
  for (const e of messages) {
    const d = e.data || {};
    const th = extractMessageThread(d);
    const who = handle(d.from || e.instance);
    if (!th || !who) continue;
    const sig = parseAmsSignal(typeof d.text === 'string' ? d.text : '');
    const bucket = sig.verdict || sig.objection ? verdictAuthorsByThread : submittersByThread;
    if (!bucket.has(th)) bucket.set(th, new Set());
    bucket.get(th).add(who);
  }

  const states = new Map();
  // A round is one submission attempt. A rejection of the newest attempt is a strike at once; a rejection
  // of an attempt that a newer submission had already replaced counts only once every newer attempt has
  // also been rejected (an open newer submission is still under review, #6630). A strike, once counted,
  // stays counted: later submissions never reopen it (#6700).
  const countRejectedRounds = st => st.rounds.filter(r => r.counted).length;
  const settleStrikes = st => {
    for (let i = st.rounds.length - 1; i >= 0 && st.rounds[i].rejected; i--) st.rounds[i].counted = true;
  };
  const ensureThread = th => {
    let st = states.get(th);
    if (!st) {
      const card = openCardByThread.get(th) || null;
      const seedOwner =
        card?.ownerId && card.ownerId !== card.reviewerId
          ? handle(String(card.ownerId).split('/').pop())
          : '';
      const verdictOnly = h =>
        (boardReviewersByThread.get(th) || new Set()).has(h) &&
        (verdictAuthorsByThread.get(th) || new Set()).has(h) &&
        !(submittersByThread.get(th) || new Set()).has(h);
      const contributors = new Set([...(boardContributorsByThread.get(th) || [])].filter(h => !verdictOnly(h)));
      if (seedOwner) contributors.add(seedOwner);
      st = {
        thread: th,
        cardId: card?.id || null,
        currentExecutor: seedOwner,
        rounds: [],
        seededWithoutRound: Boolean(seedOwner),
        failedExecutors: new Set(),
        judges: new Set(),
        boardReviewers: new Set(boardReviewersByThread.get(th) || []),
        contributors,
        lastObjection: null,
        lastRejectSeq: null,
        accepted: false,
      };
      states.set(th, st);
    }
    return st;
  };

  // `ids` are the messages of one attempt (its submission, the executor's follow-ups and the review
  // requests linked to it); `reviewers` are the peers those review requests were addressed to. Each new
  // CANDIDATE is a new attempt, so an ACCEPT or REJECT linked to a replaced one never acts on the newest.
  const newRound = seq => ({
    ids: new Set(seq === null ? [] : [seq]),
    reviewers: new Set(),
    hasCandidate: false,
    rejected: false,
    rejectedWhileCurrent: false,
    counted: false,
  });
  const openOrJoinRound = (st, seq, { newSubmission = false } = {}) => {
    const last = st.rounds[st.rounds.length - 1] || null;
    let round;
    // A CANDIDATE joins an open attempt that a HANDOFF opened, unless it names bytes that attempt does not
    // carry: then it is a separate submission (#7562).
    // A CANDIDATE restoring an archived revision's bytes (a rollback, 'old') is a separate submission too.
    const distinct = newSubmission && last && !last.hasCandidate && ['new', 'old'].includes(namedRevision(st, seq));
    if (last && !last.rejected && !(newSubmission && last.hasCandidate) && !distinct) {
      last.ids.add(seq);
      round = last;
    } else {
      round = newRound(seq);
      st.rounds.push(round);
    }
    if (newSubmission) round.hasCandidate = true;
    st.seededWithoutRound = false;
    st.accepted = false;
    return round;
  };
  const addReviewers = (st, round, peers) => {
    for (const p of peers) {
      if (p !== st.currentExecutor && !st.contributors.has(p)) {
        round.reviewers.add(p);
        st.judges.add(p);
      }
    }
  };
  // Verdict authority (#6630): never the executor or a contributor; when the attempt's review was
  // addressed to named reviewers, only they may decide it.
  const mayJudge = (st, round, sender) => {
    if (!sender || sender === st.currentExecutor || st.contributors.has(sender)) return false;
    if (round && round.reviewers.size > 0) return round.reviewers.has(sender);
    return true;
  };
  const seenSeqs = new Set();
  // Verdict message id -> the attempt it judged, so a later reply to a verdict cites that attempt (#6800).
  const verdictRound = new Map();
  // Verdicts are keyed per thread: a verdict on another thread cites nothing here (#6861).
  const linkedAttempt = (st, replySeq) => {
    if (replySeq === null) return null;
    const own = st.rounds.find(r => r.ids.has(replySeq));
    if (own) return own;
    const v = verdictRound.get(replySeq);
    return v && v.thread === st.thread && st.rounds.includes(v.round) ? v.round : null;
  };
  // A message linked to a rejected attempt only cites history: a re-review request or an
  // informational HANDOFF of the same artifact is not a new attempt. Only a new CANDIDATE is (#6857).

  const processOne = (event, index) => {
    const data = event.data || {};
    if (data.sender_kind === 'system') return;
    const th = extractMessageThread(data);
    if (!th || th === 'ams-explore' || closedThreads.has(th)) return;
    const sender = handle(data.from || event.instance);
    if (!sender || sender.startsWith('sys_')) return;
    const peers = new Set(
      (Array.isArray(data.delivered_to) ? data.delivered_to : [])
        .map(handle)
        .filter(p => p && p !== sender),
    );
    const seq = Number.isSafeInteger(event.id) ? event.id : -(index + 1);
    const replySeq = resolveReply(event);
    const text = typeof data.text === 'string' ? data.text : '';
    const identity = revisionIdentity(text);
    identOf.set(seq, identity);
    const signal = parseAmsSignal(text);
    const { hasRedelegateLine, redelegateFrom, redelegateTo, hasHandoff } = parseRedelegateAndHandoff(text);
    const st = ensureThread(th);
    // A reply link to a message this window never saw cannot be attributed to any attempt.
    const unknownParent = replySeq !== null && !seenSeqs.has(replySeq);
    seenSeqs.add(seq);

    // 1. Explicit REDELEGATE transfer (must change currentExecutor, never self-transfer, and actually deliver to the assignee)
    if (hasRedelegateLine) {
      const isBroadcast = data.scope === 'broadcast' || data.broadcast === true;
      // No envelope at all (legacy/offline record) is trusted; an explicit empty `delivered_to` on a
      // non-broadcast message reached nobody, so it transfers nothing (#6513.2).
      const hasEnvelope = Array.isArray(data.delivered_to);
      // The named substitute announcing its own takeover counts only if the announcement reached someone.
      const deliveredToTarget =
        isBroadcast || !hasEnvelope || peers.has(redelegateTo) || (sender === redelegateTo && peers.size > 0);
      const validFrom =
        !redelegateFrom ||
        (redelegateFrom !== redelegateTo && (!st.currentExecutor || redelegateFrom === st.currentExecutor));
      if (
        redelegateTo &&
        validFrom &&
        deliveredToTarget &&
        redelegateTo !== st.currentExecutor &&
        !st.judges.has(redelegateTo) &&
        !st.boardReviewers.has(redelegateTo)
      ) {
        if (st.currentExecutor && countRejectedRounds(st) > 0) {
          st.failedExecutors.add(st.currentExecutor);
        }
        if (st.currentExecutor) st.contributors.add(st.currentExecutor);
        st.currentExecutor = redelegateTo;
        st.contributors.add(redelegateTo);
        st.rounds = [];
        st.seededWithoutRound = true;
        st.accepted = false;
      }
      return;
    }

    if (signal.phase === 'prove' && !signal.verdict && !signal.objection && !signal.candidate && peers.size === 1) {
      const assignedNext = [...peers][0];
      if (!st.judges.has(assignedNext) && !st.boardReviewers.has(assignedNext)) {
        if (st.currentExecutor && st.currentExecutor !== assignedNext) {
          if (countRejectedRounds(st) > 0) st.failedExecutors.add(st.currentExecutor);
          st.currentExecutor = assignedNext;
          st.rounds = [];
        } else if (!st.currentExecutor) {
          st.currentExecutor = assignedNext;
        }
        st.contributors.add(assignedNext);
        st.seededWithoutRound = true;
        st.accepted = false;
      }
      return;
    }

    if (signal.phase === 'explore') return;

    // 2. Independent outside Judge verdict / objection (evaluated BEFORE phase==='judge' so '[phase: judge] VERDICT: REJECT' counts!)
    if (signal.verdict === 'ACCEPT') {
      const latestRound = st.rounds[st.rounds.length - 1] || null;
      // Linked ACCEPTs approve only the newest attempt; a link to a replaced or unknown message clears nothing.
      const targetsCurrent = replySeq === null ? true : latestRound ? latestRound.ids.has(replySeq) : !unknownParent;
      const judged = replySeq === null ? latestRound : st.rounds.find(r => r.ids.has(replySeq));
      if (judged) verdictRound.set(seq, { thread: st.thread, round: judged });
      if (targetsCurrent && resolveReply.attributable(event) && mayJudge(st, latestRound, sender) && verdictMatches(st, seq, latestRound)) {
        st.judges.add(sender);
        st.rounds = [];
        st.seededWithoutRound = false;
        st.accepted = true;
      }
      return;
    }
    if (signal.verdict === 'REJECT' || signal.objection) {
      // A verdict whose author HCOM cannot attribute (two devices share its short) counts for nothing,
      // linked or not, as the board projection treats it (#7058).
      if (!resolveReply.attributable(event)) return;
      if (st.currentExecutor && sender !== st.currentExecutor) {
        let targetRound = null;
        let seeded = false;
        if (replySeq !== null && st.rounds.length > 0) {
          targetRound = st.rounds.find(r => r.ids.has(replySeq)) || null;
        } else if (replySeq === null) {
          if (st.rounds.length > 0) {
            const latest = st.rounds[st.rounds.length - 1];
            if (!latest.rejected) targetRound = latest;
          } else if (st.seededWithoutRound) {
            targetRound = newRound(null);
            seeded = true;
          }
        }
        const authorized = targetRound ? mayJudge(st, targetRound, sender) && verdictMatches(st, seq, targetRound) : false;
        if (targetRound && !seeded) verdictRound.set(seq, { thread: st.thread, round: targetRound });
        if (targetRound && !targetRound.rejected && authorized) {
          if (seeded) {
            st.rounds.push(targetRound);
            st.seededWithoutRound = false;
          }
          st.judges.add(sender);
          targetRound.rejected = true;
          targetRound.rejectedWhileCurrent = targetRound === st.rounds[st.rounds.length - 1];
          settleStrikes(st);
          if (targetRound.rejectedWhileCurrent) {
            st.accepted = false;
            st.lastObjection = signal.reason || signal.objection || st.lastObjection;
            st.lastRejectSeq = Number.isSafeInteger(event.id) ? event.id : st.lastRejectSeq;
          }
        } else if (authorized && !st.lastObjection && (signal.reason || signal.objection)) {
          st.lastObjection = signal.reason || signal.objection;
        }
      }
      return;
    }

    // 3. Judge assignment records active outside judges and joins/opens a submission round only for the active executor
    if (signal.phase === 'judge') {
      // The executor's own new CANDIDATE is a new submission; a reply link on it only cites history (#6738).
      const executorSubmits = Boolean(signal.candidate) && (!st.currentExecutor || sender === st.currentExecutor);
      if (unknownParent && !executorSubmits) {
        // Explicitly linked to a submission outside this window: not attributable to the current attempt.
        for (const p of peers) if (p !== st.currentExecutor) st.judges.add(p);
        return;
      }
      if (replySeq !== null && st.rounds.length > 0 && !executorSubmits) {
        const linked = linkedAttempt(st, replySeq);
        if (linked) {
          // A review request for an attempt joins it; for the NEWEST attempt that also holds after a
          // rejection: a recheck of the current, unchanged submission. Its named Judge may then ACCEPT
          // it (clearing the guard), while a repeat REJECT adds no strike, the attempt being already
          // rejected (#6905). A request citing an older, superseded attempt joins nothing.
          const newest = linked === st.rounds[st.rounds.length - 1];
          const named = namedRevision(st, seq);
          if (newest && linked.rejected && sender === st.currentExecutor && !signal.candidate) {
            executorFollowUp(st, seq, peers, true);
          } else if (newest && (named === 'old' || named === 'new')) {
            // A request linked to the newest attempt that names other bytes (a superseded revision, or
            // bytes nobody submitted) does not review the newest attempt (#7058).
            for (const p of peers) if (p !== st.currentExecutor) st.judges.add(p);
          } else if (!linked.rejected || newest) {
            linked.ids.add(seq);
            addReviewers(st, linked, peers);
          }
          return;
        }
        if (sender !== st.currentExecutor) {
          // A forwarder's request explicitly tied to a message outside every attempt (e.g. a status
          // note) is not about this submission. The executor's own request still opens/joins below.
          for (const p of peers) if (p !== st.currentExecutor) st.judges.add(p);
          return;
        }
      }
      const latest = st.rounds[st.rounds.length - 1] || null;
      if (!st.currentExecutor) {
        st.currentExecutor = sender;
        st.contributors.add(sender);
        addReviewers(st, openOrJoinRound(st, seq, { newSubmission: Boolean(signal.candidate) }), peers);
      } else if (sender === st.currentExecutor) {
        if (!signal.candidate && latest && latest.rejected) {
          // The executor asking for review again without a new CANDIDATE (e.g. plain `ams judge`) is a
          // recheck of its newest submission unless it names different bytes (#6924/#6965).
          executorFollowUp(st, seq, peers, true);
        } else if (!signal.candidate && latest) {
          executorOnOpen(st, seq, peers);
        } else {
          addReviewers(st, openOrJoinRound(st, seq, { newSubmission: Boolean(signal.candidate) }), peers);
        }
      } else if (latest && !latest.rejected && !['old', 'new'].includes(namedRevision(st, seq))) {
        // #6513.1: a lead or peer forwarding the executor's open submission for review (e.g. via
        // `./starling ams judge`, which carries no reply link) belongs to that same round, so a REJECT
        // that replies to this request fails the executor's round.
        latest.ids.add(seq);
        addReviewers(st, latest, peers);
      } else if (latest && latest.rejected && namedRevision(st, seq) !== 'old' && namedRevision(st, seq) !== 'new') {
        // A lead's unlinked recheck request (e.g. `ams judge --force`) after the newest attempt was
        // rejected asks for another look at that attempt, as its linked form does (#6972).
        latest.ids.add(seq);
        addReviewers(st, latest, peers);
      } else {
        for (const p of peers) if (p !== st.currentExecutor) st.judges.add(p);
      }
      // Otherwise (latest round already rejected, or none): a non-executor's re-request never opens a
      // new submission round for the executor, even if it quotes an earlier CANDIDATE line.
      return;
    }

    // 4. Authored candidate or executor submission handoff (plain acknowledgements never open a new round)
    if (signal.candidate) {
      if (st.currentExecutor && st.currentExecutor !== sender) {
        if (countRejectedRounds(st) > 0) st.failedExecutors.add(st.currentExecutor);
        st.currentExecutor = sender;
        st.rounds = [];
      } else if (!st.currentExecutor) {
        st.currentExecutor = sender;
      }
      st.contributors.add(sender);
      const round = openOrJoinRound(st, seq, { newSubmission: true });
      // A review request names its reviewers, however many (#6700).
      if (data.intent === 'request') addReviewers(st, round, peers);
    } else if (hasHandoff && !st.judges.has(sender) && !st.boardReviewers.has(sender)) {
      const latest = st.rounds[st.rounds.length - 1] || null;
      const linked = linkedAttempt(st, replySeq);
      if (linked) {
        // An explicitly linked HANDOFF (from anyone, the executor included) forwards the attempt it links
        // to, or to whose verdict it replies, never the newest by default (#6700/#6738/#6800). For the
        // newest attempt that also holds after a rejection, when it is a review *request*: it asks for a
        // recheck of that same submission, so its named reviewer's ACCEPT clears the guard and a repeat
        // REJECT adds no strike (#6905/#6924). An informational HANDOFF of a rejected attempt (e.g. filing
        // the same artifact) and anything citing a superseded attempt open nothing. New work is a CANDIDATE.
        const newest = linked === st.rounds[st.rounds.length - 1];
        if (!linked.rejected && newest && sender === st.currentExecutor) {
          executorOnOpen(st, seq, peers);
        } else if (!linked.rejected && !(newest && ['old', 'new'].includes(namedRevision(st, seq)))) {
          // Someone else's HANDOFF that names other bytes (an archived revision, or bytes nobody
          // submitted) does not forward the newest attempt (#7527).
          linked.ids.add(seq);
          addReviewers(st, linked, peers);
        } else if (newest && data.intent === 'request' && sender === st.currentExecutor) {
          // Only the executor re-opens its rejected newest attempt by HANDOFF; a third party's forward of
          // rejected work grants no review authority (#6700). Reworked work is a new attempt.
          executorFollowUp(st, seq, peers, RECHECK_RE.test(identity.prose));
        }
      } else if (replySeq !== null && (sender !== st.currentExecutor || unknownParent)) {
        // A forwarder's link outside every attempt, or anyone's link to a message outside this window:
        // not attributable to the current submission. (The executor replying to a known non-attempt
        // message, such as the REJECT itself, still submits below.)
      } else if (latest && !latest.rejected && sender === st.currentExecutor) {
        executorOnOpen(st, seq, peers);
      } else if (latest && !latest.rejected && !['old', 'new'].includes(namedRevision(st, seq))) {
        // Forwarding an already-submitted candidate to a reviewer keeps the candidate's author as
        // currentExecutor; a forward naming other bytes forwards nothing (#7527).
        latest.ids.add(seq);
        addReviewers(st, latest, peers);
      } else if (latest && latest.rejected && sender === st.currentExecutor && data.intent === 'request') {
        // The executor's unlinked HANDOFF request after a rejection: the named bytes decide (#6965).
        executorFollowUp(st, seq, peers, RECHECK_RE.test(identity.prose));
      } else if (!st.currentExecutor || st.currentExecutor === sender) {
        // A HANDOFF opens a submission only for the executor (or the first author on an unowned thread).
        // Someone else's HANDOFF never transfers ownership: that takes a delivered REDELEGATE, a prove
        // assignment or that peer's own CANDIDATE (#6738).
        if (!st.currentExecutor) st.currentExecutor = sender;
        st.contributors.add(sender);
        const round = openOrJoinRound(st, seq);
        if (data.intent === 'request') addReviewers(st, round, peers);
      }
    }
    };
  // Relay backfill can import a reply before the message it answers (origin order still has the
  // parent first). Process such a reply right after its parent, as HCOM's thread view links it.
  const processed = new Set();
  const pending = new Map();
  const later = new Set(messages.map(e => e.id).filter(positiveId));
  const runOne = (event, index) => {
    processOne(event, index);
    if (!positiveId(event.id)) return;
    processed.add(event.id);
    later.delete(event.id);
    const waiting = pending.get(event.id);
    if (waiting) {
      pending.delete(event.id);
      for (const [e, i] of waiting) runOne(e, i);
    }
  };
  for (const [index, event] of messages.entries()) {
    const target = resolveReply(event);
    if (positiveId(target) && !processed.has(target) && later.has(target) && target !== event.id) {
      if (!pending.has(target)) pending.set(target, []);
      pending.get(target).push([event, index]);
      continue;
    }
    runOne(event, index);
  }
  for (const waiting of pending.values()) for (const [e, i] of waiting) runOne(e, i);

  const results = [];
  for (const st of states.values()) {
    const rejectStreak = countRejectedRounds(st);
    if (!st.currentExecutor || st.accepted || rejectStreak < EXECUTOR_LOOP_THRESHOLD) continue;
    if (closedThreads.has(st.thread)) continue;
    const allJudges = new Set([...st.judges, ...st.boardReviewers]);
    allJudges.delete(st.currentExecutor);
    const stalledTool = rosterMap.get(st.currentExecutor)?.tool || null;
    const eligible = [...rosterMap.values()].filter(
      p => p.available && p.handle !== st.currentExecutor && !allJudges.has(p.handle),
    );
    eligible.sort((a, b) => {
      const aFailed = st.failedExecutors.has(a.handle) ? 1 : 0;
      const bFailed = st.failedExecutors.has(b.handle) ? 1 : 0;
      if (aFailed !== bFailed) return aFailed - bFailed;
      const aCross = crossToolRank(stalledTool, a.tool);
      const bCross = crossToolRank(stalledTool, b.tool);
      if (aCross !== bCross) return aCross - bCross;
      const aIdle = a.state === 'listening' ? 0 : 1;
      const bIdle = b.state === 'listening' ? 0 : 1;
      if (aIdle !== bIdle) return aIdle - bIdle;
      return a.handle.localeCompare(b.handle);
    });
    const chosen = eligible[0] || null;
    results.push({
      thread: st.thread,
      cardId: st.cardId,
      stalledExecutor: st.currentExecutor,
      stalledTool,
      rejectStreak,
      suggestedAssignee: chosen?.handle || null,
      suggestedTool: chosen?.tool || fallbackCrossTool(stalledTool),
      activeJudges: [...allJudges],
      lastObjection: st.lastObjection,
      lastRejectSeq: st.lastRejectSeq,
    });
  }
  return results;
}

function outerAgentCount(roster) {
  const agents = new Set();
  for (const row of roster) {
    const base = handle(row?.base_name || row?.id || row?.name || row);
    const parent = handle(row?.parent_name);
    if (base && (!parent || parent === base)) agents.add(base);
  }
  return agents.size;
}

/** Aggregate evidence from the supplied swarm's journal window and card archives. */
export function summarizeAmsHealth({ events = [], roster = [], board = [], localDeviceShort = '', ended = false } = {}) {
  if (!events.length && !board.length) return null;
  const messages = activeMessages(events);
  const candidates = new Set(), objections = new Set(), judges = new Set();
  const checkSeqs = new Set(), archivedCheckSeqs = new Set();
  let multiPeer = 0, recentPhase = null, latestPhaseSeq = -Infinity, observedChecks = 0;
  for (const [index, event] of messages.entries()) {
    const data = event.data;
    const sender = handle(data.from || event.instance);
    const peers = new Set((Array.isArray(data.delivered_to) ? data.delivered_to : []).map(handle));
    peers.delete('');
    peers.delete(sender);
    if (data.scope === 'broadcast' || data.broadcast === true || peers.size >= 2) multiPeer++;
    const signal = parseAmsSignal(data.text);
    const seq = Number.isSafeInteger(event.id) ? event.id : index;
    if (signal.phase && seq >= latestPhaseSeq) {
      recentPhase = signal.phase;
      latestPhaseSeq = seq;
    }
    const key = Number.isSafeInteger(event.id) ? event.id : event;
    if (signal.candidate) candidates.add(key);
    if (signal.objection || signal.verdict === 'REJECT') objections.add(key);
    if (signal.counterfactual) {
      observedChecks++;
      if (Number.isSafeInteger(event.id)) checkSeqs.add(event.id);
    }
  }

  // A card closed by a swarm end is settled, not open: it can no longer return to work.
  const open = ended ? [] : board.filter(card => card && card.lane !== 'done' && card.lane !== 'cancelled' && card.lane !== 'closed');
  const ideaBasinCards = open.filter(card => card.ideaBasinRisk === true).map(card => card.id);
  const redelegations = ended ? [] : detectExecutorLoops({ events, roster, board, localDeviceShort });
  let undatedArchiveChecks = 0;
  for (const card of board) {
    if (!card) continue;
    for (const item of card.candidates || []) candidates.add(item.seq ?? item);
    for (const item of card.objections || []) objections.add(item.seq ?? item);
    const cardCheckSeqs = new Set((card.replay?.counterfactualSeqs || []).filter(Number.isSafeInteger));
    for (const seq of cardCheckSeqs) {
      checkSeqs.add(seq);
      archivedCheckSeqs.add(seq);
    }
    if (Number.isSafeInteger(card.counterfactuals)) undatedArchiveChecks += Math.max(0, card.counterfactuals - cardCheckSeqs.size);
    if (card.lane === 'done' && card.judgedBy && card.judgedBy !== 'room' && card.judgedBy !== card.ownerId &&
        !(card.contributors || []).includes(card.judgedBy)) judges.add(card.judgedBy);
  }
  const phase = ended ? 'ended' : (ideaBasinCards.length || redelegations.length) ? 'backtrack' : recentPhase ||
    (open.some(card => card.lane === 'review') ? 'judge' : open.some(card => card.lane === 'doing') ? 'prove' : 'explore');
  const couplingRatio = messages.length ? Math.round(100 * multiPeer / messages.length) / 100 : 0;
  const groupthinkRisk = phase === 'explore' && couplingRatio > 0.45 && outerAgentCount(roster) >= 3;
  const topology = groupthinkRisk ? 'coupled' : phase === 'explore' ? 'decoupled' :
    candidates.size || judges.size || redelegations.length ? 'phased' : 'coupled';
  return {
    phase, topology, couplingRatio, groupthinkRisk, candidateCount: candidates.size,
    // Legacy boards provide only a count. Their undated checks can overlap
    // observed messages, so retain the strongest proven lower bound.
    objectionCount: objections.size, counterfactualCount: Math.max(checkSeqs.size, observedChecks, archivedCheckSeqs.size + undatedArchiveChecks),
    independentJudges: judges.size, ideaBasinCards, redelegations,
  };
}
