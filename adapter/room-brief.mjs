import { buildMessageThreads } from './project-hcom.mjs';

// Read the named sections of the project-room template as data. Code examples
// are excluded so headings and table rows inside a fence cannot assign work.
function* proseLines(markdown) {
  let fence;
  for (const line of markdown.split(/\r\n?|\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
      continue;
    }
    if (marker) {
      fence = marker[1];
      yield '';
      continue;
    }
    yield line;
  }
}

function roomSections(markdown) {
  const sections = new Map();
  let section;
  for (const line of proseLines(markdown)) {
    const heading = /^ {0,3}(#{1,2})[ \t]+(.+?)\s*$/.exec(line);
    if (heading) {
      const name = heading[2].replace(/\s+#+$/, '').trim().toLowerCase();
      section = heading[1] === '##' ? (sections.get(name) ?? []) : null;
      if (section) sections.set(name, section);
    } else {
      section?.push(line);
    }
  }
  return sections;
}

function roomClauses(lines) {
  const clauses = [];
  let words = [];
  for (const line of lines) {
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/.exec(line);
    if (item || !line.trim()) {
      if (words.length) clauses.push(words.join(' '));
      words = [];
    }
    const text = (item ? item[1] : line).trim();
    if (text) words.push(text);
  }
  if (words.length) clauses.push(words.join(' '));
  return clauses;
}

// A pipe delimits cells unless escaped or enclosed in matching backtick runs.
// Strip the code delimiters so owner handles and artifact paths remain usable.
function roomCells(line) {
  const cells = [''];
  const tokens = line.trim().match(/\\[\\|`]|`+|\||[^\\`|]+|\\/g) ?? [];
  let delimiters = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === '|') {
      cells.push('');
      delimiters++;
      continue;
    }
    if (token.startsWith('`')) {
      const end = tokens.indexOf(token, i + 1);
      if (end !== -1) {
        cells[cells.length - 1] += tokens.slice(i + 1, end).join('').replace(/\\\|/g, '|');
        i = end;
        continue;
      }
    }
    cells[cells.length - 1] += token.length === 2 && token[0] === '\\' ? token[1] : token;
  }
  if (!delimiters) return [];
  if (tokens[0] === '|') cells.shift();
  if (tokens.at(-1) === '|') cells.pop();
  return cells.map(cell => cell.trim());
}

const roomColumns = {
  participants: { agent: /^agent$|^name$/i, harness: /harness|session/i, responsibility: /responsibility|^role$/i },
  work: { task: /^task$/i, owner: /^owner$/i, state: /state|blocker|status/i, artifact: /artifact|evidence/i },
  questions: { question: /^question$/i, routing: /routing|from|open help/i, why: /why/i, ref: /ref/i },
};

function roomRows(lines, columns) {
  const rows = [];
  const keys = Object.keys(columns);
  for (let i = 0; i + 1 < lines.length; i++) {
    const headers = roomCells(lines[i]);
    const divider = roomCells(lines[i + 1]);
    if (!headers.length || divider.length !== headers.length || !divider.every(cell => /^:?-{3,}:?$/.test(cell))) continue;
    const positions = keys.map(key => headers.findIndex(header => columns[key].test(header)));
    if (positions.includes(-1)) continue;
    i += 2;
    for (; i < lines.length; i++) {
      const cells = roomCells(lines[i]);
      if (!cells.length) break;
      // GitHub-flavoured Markdown reads missing trailing cells as empty: a row
      // without an Artifact cell is still a row of the table.
      while (cells.length < headers.length) cells.push('');
      if (cells.length !== headers.length || !cells[positions[0]]) continue;
      rows.push(Object.fromEntries(keys.map((key, index) => [key, cells[positions[index]]])));
    }
  }
  return rows;
}

export function parseProjectRoom(markdown) {
  const sections = roomSections(typeof markdown === 'string' ? markdown : '');
  const lines = name => sections.get(name) ?? [];
  const integrators = lines('participants').flatMap(line => {
    const declaration = /^\s*Integrator:\s*(.*?)\s*$/i.exec(line);
    return declaration ? [declaration[1]] : [];
  });
  const integratorPattern = /^@([a-z0-9][a-z0-9_-]{0,31})$/i;
  const integrator = integrators.map(value => integratorPattern.exec(value)).find(Boolean)?.[1].toLowerCase();
  const malformedIntegrator = integrators.some(value => value !== '@handle (defaults to the lead)' && !integratorPattern.test(value));
  return {
    goal: lines('goal').join('\n').trim(),
    finishedMeans: roomClauses(lines('finished means')),
    constraints: roomClauses(lines('constraints')),
    participants: roomRows(lines('participants'), roomColumns.participants),
    ...(integrator ? { integrator } : {}),
    ...(malformedIntegrator ? { integratorWarning: 'Use Integrator: @handle under Participants with only the handle on that line.' } : {}),
    work: roomRows(lines('work'), roomColumns.work),
    questions: roomRows(lines('questions awaiting answers'), roomColumns.questions),
    decisions: roomClauses(lines('accepted decisions')),
    facts: roomClauses(lines('facts and working hypotheses')),
    review: lines('review and result').join('\n').trim(),
  };
}

const records = value => Array.isArray(value) ? value : [];
const contextFields = ['task', 'artifact', 'resolution'];
const handoffPrefix = /^\s*HANDOFF\s*:\s*/i;
const inlineTag = /\[(task|artifact|resolution|next)\s*:\s*([^\]\r\n]*)\]/gi;
const tagOrCode = new RegExp('(?<!`)(`+)(?!`).*?(?<!`)\\1(?!`)|' + inlineTag.source, 'gi');

function handle(value) {
  return typeof value === 'string' ? value.trim().replace(/^@/, '').toLowerCase() : '';
}

function rosterAliases(roster) {
  const aliases = new Map();
  for (const row of records(roster)) {
    const base = handle(row?.base_name) || handle(row?.name);
    if (base) aliases.set(base, base);
  }
  for (const row of records(roster)) {
    const display = handle(row?.name);
    if (display && !aliases.has(display)) aliases.set(display, handle(row?.base_name) || display);
  }
  return aliases;
}

function owners(value, aliases) {
  if (typeof value !== 'string') return [];
  // Each exact handle names a participant; a partial match in prose does not.
  const parts = value.split(/\s*(?:[,;&+/]|\band\b)\s*|\s+(?=@)/i);
  return new Set(parts.map(handle).filter(n => /^[\w.:-]+$/.test(n)).map(n => aliases.get(n) || n));
}

function emptyContext() {
  return { task: '', artifact: '', resolution: '' };
}

function briefContext(brief, aliases) {
  const context = new Map();
  for (const p of records(brief?.participants)) {
    for (const owner of owners(p?.agent, aliases)) {
      context.set(owner, { ...emptyContext(), task: p.responsibility || '' });
    }
  }
  const assignments = new Map();
  for (const row of records(brief?.work)) {
    for (const owner of owners(row?.owner, aliases)) {
      if (!assignments.has(owner)) assignments.set(owner, { tasks: new Set(), artifacts: new Set() });
      const work = assignments.get(owner);
      if (row.task) work.tasks.add(row.task);
      if (row.artifact) work.artifacts.add(row.artifact);
    }
  }
  for (const [owner, work] of assignments) {
    const current = context.get(owner) || emptyContext();
    current.task = [...work.tasks].join(' · ') || current.task;
    current.artifact = [...work.artifacts].join(' · ');
    context.set(owner, current);
  }
  return context;
}

function readTags(body) {
  const tags = {};
  for (const line of proseLines(body)) {
    if (/^ {0,3}>/.test(line)) continue;
    for (const [, code, field, raw] of line.matchAll(tagOrCode)) {
      if (code) continue;
      const value = raw.trim();
      if (value && value !== '...' && value !== '…') tags[field.toLowerCase()] = value;
    }
  }
  return tags;
}

function explicitlyClaims(reply) {
  const opening = reply.text.trimStart().split(/(?<=[.!?])|[\r\n]/, 1)[0];
  if (opening.endsWith('?')) return false;
  return /^claim(?:\s*:|[.!]?$)/i.test(opening)
    || /^(?:i claim|claiming|i(?: am|['’]m) claiming)\b(?!\s+(?:no|none|nothing|neither)\b)/i.test(opening);
}

const cannotReview = /\b(?:cannot|can not|can['’]t|could not|couldn['’]t|unable to|won['’]t|will not)\s+(?:yet\s+)?(?:verify|accept|approve|review|take|confirm)\b/i;
const declined = /^(?:no(?:[.!]|$)|(?:i\s+)?(?:declin(?:e[sd]?|ing)|reject(?:ed|ing)?|refus(?:e[sd]?|ing))\b|i(?: am|['’]m) unavailable\b)/i;
const unverified = /\bnot\s+(?:yet\s+)?(?:verified|accepted|approved|ready)\b|\b(?:verification|checks?|tests?)\s+(?:(?:still|all)\s+)?(?:failed|fails?|failing)\b/i;
const reworkVerdict = /\b(?:blocking (?:findings?|issues?)|(?:changes?|rework) (?:(?:is|are) )?(?:requested|needed|required)|(?:request(?:ing| for)?|requires?|needs?) (?:changes|rework))\b/i;

export function declinesReview(text) {
  for (const line of proseLines(text)) {
    if (/^\s*>/.test(line)) continue;
    const prose = line.replace(/(`+).*?\1|"[^"]*"|“[^”]*”/g, ' ').trim();
    // A cleared finding is positive evidence ("no blocking findings", "no rework needed", "no further change needed").
    const adverse = prose.replace(/\bno\s+(?:(?:more|further|other|additional)\s+)?(?:blocking (?:findings?|issues?)|(?:changes?|rework) (?:(?:are|is) )?(?:requested|needed|required))\b/gi, '');
    for (const assertion of adverse.split(/(?<=[.!?])\s+/)) {
      if (assertion.endsWith('?') || /^(?:if|when|example|usage)\b/i.test(assertion)) continue;
      if (cannotReview.test(assertion) || declined.test(assertion) || unverified.test(assertion) || reworkVerdict.test(assertion)) return true;
    }
  }
  return false;
}

/** Summarize only the supplied journal window. Claiming work requires an explicit linked peer claim. */
export function summarizeCollaboration({ events = [], roster = [], roomBrief = null, localDeviceShort = '' } = {}) {
  const entries = buildMessageThreads(records(events), localDeviceShort);
  const aliases = rosterAliases(roster);
  const context = briefContext(roomBrief, aliases);
  const updatedAt = new Map();
  const threads = new Map();
  const openRequests = [];
  const handoffs = [];

  for (const { message, responses } of entries) {
    const { id, text, ts, displayThread: thread, label, deliveredTo } = message;
    const tags = readTags(text);
    const peers = responses.filter(r => r.senderKind === 'instance' && r.replyTo);
    const to = [...new Set(deliveredTo)];
    const selfNote = to.length === 1 && handle(to[0]) === handle(message.from);
    let needsReply = !selfNote && message.intent === 'request' && responses.length === 0;

    if (message.isHelpRequest && !selfNote) {
      const claimedBy = peers.find(explicitlyClaims)?.from ?? null;
      const respondedBy = [...new Set(peers.map(r => r.from))];
      const request = { eventId: id, from: label, thread, body: text, respondedBy, claimedBy, status: claimedBy ? 'claimed' : 'open' };
      if (to.length) request.to = to;
      if (ts.trim()) request.ts = ts;
      if (thread && !message.thread) request.threadSource = 'declared';
      openRequests.push(request);
      needsReply = claimedBy === null;
    }
    if (!selfNote && handoffPrefix.test(text)) {
      const acknowledgedBy = [...new Set(peers.filter(r => to.includes(r.from) && !declinesReview(r.text)).map(r => r.from))];
      const summary = text.replace(handoffPrefix, '').replace(inlineTag, '').trim();
      handoffs.push({
        eventId: id, from: label, to, thread, ...(ts.trim() && { ts }), artifact: tags.artifact || '',
        nextAction: tags.next || summary, acknowledgedBy,
      });
      needsReply = !to.length || acknowledgedBy.length < to.length;
    }

    if (thread) {
      let item = threads.get(thread);
      if (!item) {
        item = { name: thread, messageCount: 0, participants: new Set(), unacknowledgedCount: 0 };
        threads.set(thread, item);
      }
      item.messageCount++;
      if (label) item.participants.add(label);
      for (const target of deliveredTo) item.participants.add(target);
      if (needsReply) item.unacknowledgedCount++;
      item.lastEventId = id;
      item.lastAt = message.ts;
      item.latestPreview = text.replace(/\s+/g, ' ').trim().slice(0, 160);
    }

    // The board can seed cards from agent context, too. Keep private reminders in message history.
    if (selfNote || message.senderKind !== 'instance' || !message.replyId) continue;
    const name = handle(message.from);
    const owner = aliases.get(name) || name;
    // A later local import can contain an older remote update. The author's own journal
    // orders tags for each field so backfill cannot overwrite a more recent report.
    const order = message.relay?.id ?? id;
    for (const field of contextFields) {
      if (!tags[field]) continue;
      const key = owner + '/' + field;
      if (order <= (updatedAt.get(key) ?? -1)) continue;
      if (!context.has(owner)) context.set(owner, emptyContext());
      context.get(owner)[field] = tags[field];
      updatedAt.set(key, order);
    }
  }
  return {
    threads: [...threads.values()].map(t => ({ ...t, participants: [...t.participants] }))
      .sort((a, b) => b.lastEventId - a.lastEventId),
    openRequests, handoffs, agentContext: Object.fromEntries(context),
  };
}

/** Merge the room snapshot into a fresh presentation model without changing roster identity. */
export function enrichProjectedWithRoom(projected, { roomBrief = null, collaboration = null } = {}) {
  const agents = records(projected?.agents);
  const aliases = rosterAliases(agents.map(a => ({ name: a.name, base_name: a.base_name || a.id?.split('/').at(-1) })));
  const seeded = briefContext(roomBrief, aliases);
  const current = new Map(Object.entries(collaboration?.agentContext ?? {}).map(([name, c]) => [aliases.get(handle(name)) || handle(name), c]));
  return {
    ...projected,
    agents: agents.map(agent => {
      const name = handle(agent.base_name || agent.id?.split('/').at(-1) || agent.name);
      const baseline = seeded.get(name);
      const update = current.get(name);
      const enriched = { ...agent };
      for (const field of contextFields) {
        enriched[field] = update?.[field] || agent[field] || baseline?.[field] || '';
      }
      return enriched;
    }),
    room: {
      goal: roomBrief?.goal || '', finishedMeans: records(roomBrief?.finishedMeans),
      ...(roomBrief?.integrator ? { integrator: roomBrief.integrator } : {}),
      ...(roomBrief?.integratorWarning ? { integratorWarning: roomBrief.integratorWarning } : {}),
      decisions: records(roomBrief?.decisions), work: records(roomBrief?.work),
      openRequests: records(collaboration?.openRequests), threads: records(collaboration?.threads),
      handoffs: records(collaboration?.handoffs),
    },
  };
}
