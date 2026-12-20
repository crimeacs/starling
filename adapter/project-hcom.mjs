// Projects raw hcom observations (`hcom list --json` rows + `hcom events --full` JSONL)
// into ui/swarm-ui.mjs's normalizeModel presentation schema.
//
// Truthfulness rules (ui/INTEGRATION.md, validation/messaging/findings.md):
// - never infer completion: there is no `done` state; silence/listening stay as observed;
// - children:null means "unknown", [] would mean "known none" and is never fabricated;
// - routing (`delivered_to`) is not reading; only a linked later peer event (`reply_to`)
//   upgrades evidence to replied/acknowledged;
// - relayed rows (`data._relay`) carry ids from another database: join them only through a
//   unique `<origin id>:<short>` token, never through coincident local ids.

import { closeSync, fstatSync, openSync, readSync } from 'node:fs';

const UI_STATES = new Set(['launching', 'active', 'listening', 'blocked', 'inactive', 'error', 'disconnected', 'unknown']);
// `disconnected` must come from a recorded participation stop, not from a status string.
const ROSTER_STATES = new Set(['launching', 'active', 'listening', 'blocked', 'inactive', 'error']);

// Device short IDs are exactly four uppercase ASCII letters/digits (hcom relay/control.rs).
const SHORT_RE = /^[A-Z0-9]{4}$/;
const isRecord = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const nonEmpty = v => (typeof v === 'string' && v.trim() ? v : null);
const messageId = value => Number.isSafeInteger(value) && value > 0;
const helpHeader = /^\s*OPEN HELP REQUEST(?:[ \t]*\[thread:[ \t]*([^\]\r\n]+)\])?[ \t]*:/i;
// A body of bare CLI options ("OPEN HELP REQUEST: --help") is a misparsed command, not a question.
export const optionOnlyHelp = text => /^\s*OPEN HELP REQUEST(?:[ \t]*\[thread:[^\]\r\n]*\])?[ \t]*:\s*(?:-{1,2}[a-z][\w-]*\s*)+$/i.test(String(text ?? ''));
const utf8 = new TextEncoder();

export class JournalAccumulator {
  constructor({ maxEvents = Infinity } = {}) {
    this.maxEvents = Number.isInteger(maxEvents) && maxEvents > 0 ? maxEvents : Infinity;
    this.reset();
    this.resets = 0;
    this.rejected = 0;
  }

  reset() {
    this.cursor = 0;
    this._statusRecs = [];
    this._statusSeqs = [];
    this._statusHead = 0;
    this._otherRecs = [];
    this._otherSeqs = [];
    this._otherHead = 0;
    this._seq = 0;
    this._count = 0;
    this._eventsCache = [];
    this.seen = new Set();
    this.recentlyEvicted = new Set();
    this._evictedRing = [];
    this._evictedHead = 0;
    this.evicted = 0;
  }

  get events() {
    if (this._eventsCache !== null) return this._eventsCache;
    const sRecs = this._statusRecs;
    const sSeqs = this._statusSeqs;
    const oRecs = this._otherRecs;
    const oSeqs = this._otherSeqs;
    let si = this._statusHead;
    let oi = this._otherHead;
    const sLen = sRecs.length;
    const oLen = oRecs.length;
    const out = new Array(this._count);
    let k = 0;
    while (si < sLen && oi < oLen) {
      if (sSeqs[si] < oSeqs[oi]) out[k++] = sRecs[si++];
      else out[k++] = oRecs[oi++];
    }
    while (si < sLen) out[k++] = sRecs[si++];
    while (oi < oLen) out[k++] = oRecs[oi++];
    this._eventsCache = out;
    return out;
  }

  /** Ingest one JSONL line. Returns 'event' | 'duplicate' | 'reset' | 'ignored'. */
  ingestLine(line) {
    if (typeof line !== 'string' || !line.trim()) return 'ignored';
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      this.rejected++;
      return 'ignored';
    }
    return this.ingest(rec);
  }

  ingest(rec) {
    if (!isRecord(rec)) { this.rejected++; return 'ignored'; }
    if (rec.db_reset === true) {
      // Old cursor and every buffered id/association belong to a dead database generation.
      this.reset();
      this.resets++;
      return 'reset';
    }
    if (typeof rec.id !== 'number' || !Number.isInteger(rec.id)) { this.rejected++; return 'ignored'; }
    if (this.seen.has(rec.id) || this.recentlyEvicted.has(rec.id)) return 'duplicate';
    this.seen.add(rec.id);
    const seq = this._seq++;
    if (rec.type === 'status') {
      this._statusRecs.push(rec);
      this._statusSeqs.push(seq);
    } else {
      this._otherRecs.push(rec);
      this._otherSeqs.push(seq);
    }
    this._count++;
    if (rec.id > this.cursor) this.cursor = rec.id;
    if (this._count > this.maxEvents) {
      let evicted;
      if (this._statusHead < this._statusRecs.length) {
        evicted = this._statusRecs[this._statusHead];
        this._statusRecs[this._statusHead] = null;
        this._statusHead++;
        if (this._statusHead === this._statusRecs.length) {
          this._statusRecs.length = 0;
          this._statusSeqs.length = 0;
          this._statusHead = 0;
        } else if (this._statusHead >= 1024 && this._statusHead * 2 >= this._statusRecs.length) {
          this._statusRecs = this._statusRecs.slice(this._statusHead);
          this._statusSeqs = this._statusSeqs.slice(this._statusHead);
          this._statusHead = 0;
        }
      } else {
        evicted = this._otherRecs[this._otherHead];
        this._otherRecs[this._otherHead] = null;
        this._otherHead++;
        if (this._otherHead === this._otherRecs.length) {
          this._otherRecs.length = 0;
          this._otherSeqs.length = 0;
          this._otherHead = 0;
        } else if (this._otherHead >= 1024 && this._otherHead * 2 >= this._otherRecs.length) {
          this._otherRecs = this._otherRecs.slice(this._otherHead);
          this._otherSeqs = this._otherSeqs.slice(this._otherHead);
          this._otherHead = 0;
        }
      }
      this._count--;
      this.seen.delete(evicted.id);
      this.recentlyEvicted.add(evicted.id);
      this._evictedRing.push(evicted.id);
      if (this.recentlyEvicted.size > this.maxEvents) {
        const oldest = this._evictedRing[this._evictedHead++];
        this.recentlyEvicted.delete(oldest);
        if (this._evictedHead >= 1024 && this._evictedHead * 2 >= this._evictedRing.length) {
          this._evictedRing = this._evictedRing.slice(this._evictedHead);
          this._evictedHead = 0;
        }
      }
      this.evicted++;
    }
    this._eventsCache = null;
    return 'event';
  }
}

/**
 * Load only the bounded trailing window of a JSONL journal file into a JournalAccumulator.
 * Scans backward in raw byte chunks (preserving UTF-8 across boundaries), stops at the newest
 * `{"db_reset":true}` marker, once `maxEvents` distinct non-status IDs are gathered, or once
 * `maxBytes` have been read, and replays kept records chronologically.
 */
export function loadJournalTail(filePath, {
  maxEvents = 2000,
  chunkBytes = 1024 * 1024,
  maxBytes = 8 * 1024 * 1024,
} = {}) {
  const acc = new JournalAccumulator({ maxEvents });
  const effectiveMax = acc.maxEvents;
  let fd;
  try {
    fd = openSync(filePath, 'r');
  } catch (err) {
    if (err?.code === 'ENOENT') return acc;
    throw err;
  }
  const keptRecs = [];
  const seenNonStatusIds = new Set();
  const seenStatusIds = new Set();
  let statusCount = 0;
  let maxSeenId = 0;
  let resetRec = null;
  let rejectedCount = 0;
  let stop = false;
  const handleLineBuf = buf => {
    const line = buf.toString('utf-8');
    if (!line.trim()) return;
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      rejectedCount++;
      return;
    }
    if (!isRecord(rec)) {
      rejectedCount++;
      return;
    }
    if (rec.db_reset === true) {
      resetRec = rec;
      stop = true;
      return;
    }
    if (typeof rec.id !== 'number' || !Number.isInteger(rec.id)) {
      rejectedCount++;
      return;
    }
    if (rec.id > maxSeenId) maxSeenId = rec.id;
    if (rec.type === 'status') {
      if (!seenStatusIds.has(rec.id)) {
        seenStatusIds.add(rec.id);
        if (statusCount < effectiveMax) {
          keptRecs.push(rec);
          statusCount++;
        }
      }
      return;
    }
    keptRecs.push(rec);
    seenNonStatusIds.add(rec.id);
    if (seenNonStatusIds.size >= effectiveMax) stop = true;
  };
  try {
    const size = fstatSync(fd).size;
    if (size <= 0) return acc;
    let pos = size;
    let bytesRead = 0;
    let carry = Buffer.alloc(0);
    while (pos > 0 && bytesRead < maxBytes && !stop) {
      const readLen = Math.min(chunkBytes, pos, maxBytes - bytesRead);
      pos -= readLen;
      const chunk = Buffer.allocUnsafe(readLen);
      let filled = 0;
      while (filled < readLen) {
        const n = readSync(fd, chunk, filled, readLen - filled, pos + filled);
        if (n <= 0) break;
        filled += n;
      }
      if (filled <= 0) break;
      bytesRead += filled;
      const combined = carry.length
        ? Buffer.concat([chunk.subarray(0, filled), carry])
        : chunk.subarray(0, filled);
      let lineEnd = combined.length;
      for (let i = combined.length - 1; i >= 0; i--) {
        if (combined[i] === 0x0a) {
          if (i + 1 < lineEnd) {
            handleLineBuf(combined.subarray(i + 1, lineEnd));
            if (stop) break;
          }
          lineEnd = i;
        }
      }
      if (stop) break;
      if (pos === 0) {
        if (lineEnd > 0) handleLineBuf(combined.subarray(0, lineEnd));
      } else {
        carry = Buffer.from(combined.subarray(0, lineEnd));
      }
    }
  } finally {
    try { closeSync(fd); } catch {}
  }
  if (resetRec) acc.ingest(resetRec);
  for (let i = keptRecs.length - 1; i >= 0; i--) acc.ingest(keptRecs[i]);
  if (maxSeenId > acc.cursor) acc.cursor = maxSeenId;
  acc.rejected += rejectedCount;
  return acc;
}

function messageView(ev) {
  const d = isRecord(ev.data) ? ev.data : {};
  // A damaged origin marker still denotes a foreign row.
  const foreign = Object.hasOwn(d, '_relay');
  const origin = d._relay;
  const relay = isRecord(origin) && messageId(origin.id) && SHORT_RE.test(str(origin.short))
    && (!Object.hasOwn(origin, 'device') || nonEmpty(origin.device))
    ? { id: origin.id, short: origin.short, device: nonEmpty(origin.device) }
    : null;
  const inst = str(ev.instance);
  const inferredKind = inst.startsWith('ext_') ? 'external' : inst.startsWith('sys_') ? 'system' : 'instance';
  const senderKind = Object.hasOwn(d, 'sender_kind') ? str(d.sender_kind) : inferredKind;
  const prefix = senderKind === 'external' ? 'ext_' : senderKind === 'system' ? 'sys_' : '';
  const from = str(d.from) || (prefix && inst.startsWith(prefix) ? inst.slice(prefix.length) : inst);
  // hcom writes the sender's routing namespace into the envelope. When that field is
  // available, a conflicting display name cannot prove who authored a reply.
  const verifiedAuthor = Boolean(from) && ['instance', 'external', 'system'].includes(senderKind)
    && (!inst || inst === prefix + from)
    && (foreign ? Boolean(relay && from.endsWith(':' + relay.short)) : !/:[A-Z0-9]{4}$/.test(from));
  const text = str(d.text);
  const help = helpHeader.exec(text);
  const declared = help?.[1]?.trim() || '';
  const nativeThread = str(d.thread);
  const validDeclaration = /^[\p{L}\p{N}_-]+$/u.test(declared) && utf8.encode(declared).length <= 64;
  return {
    id: ev.id,
    ts: str(ev.ts) || str(ev.timestamp),
    from,
    senderKind,
    author: `${senderKind}:${from}`,
    verifiedAuthor,
    label: senderKind === 'instance' ? from : `${from} (${senderKind})`,
    text,
    intent: str(d.intent),
    thread: nativeThread,
    isHelpRequest: Boolean(help) && !optionOnlyHelp(text),
    // Older broadcasts name the intended thread in their header so a peer can seed it on reply.
    displayThread: nativeThread || (validDeclaration ? declared : ''),
    deliveredTo: Array.isArray(d.delivered_to) ? d.delivered_to.filter(n => typeof n === 'string' && n) : [],
    replyTo: typeof d.reply_to === 'number' || typeof d.reply_to === 'string' ? String(d.reply_to).trim() : '',
    replyToLocal: messageId(d.reply_to_local) ? d.reply_to_local : null,
    hasReplyTo: Object.hasOwn(d, 'reply_to'),
    hasReplyToLocal: Object.hasOwn(d, 'reply_to_local'),
    foreign,
    relay,
  };
}

// Store null for ambiguous keys so another duplicate cannot restore a match.
function indexUnique(index, key, message) {
  index.set(key, index.has(key) ? null : message);
}

function replyIndexes(messages, localDeviceShort) {
  const byId = new Map();
  const byOrigin = new Map();
  const devices = new Map();
  const conflictingShorts = new Set();
  for (const m of messages) {
    indexUnique(byId, m.id, m);
    if (!m.relay) continue;
    const { id, short, device } = m.relay;
    indexUnique(byOrigin, `${id}:${short}`, m);
    if (short === localDeviceShort) conflictingShorts.add(short);
    if (device) {
      if (devices.has(short) && devices.get(short) !== device) conflictingShorts.add(short);
      devices.set(short, device);
    }
  }
  return { byId, byOrigin, conflictingShorts };
}

function canonicalReplyId(message, index) {
  if (!message.verifiedAuthor || index.byId.get(message.id) !== message) return null;
  if (!message.foreign) return String(message.id);
  if (!message.relay || index.conflictingShorts.has(message.relay.short)) return null;
  const token = `${message.relay.id}:${message.relay.short}`;
  return index.byOrigin.get(token) === message ? token : null;
}

/** Resolve a received reply using references in the writer's database namespace. */
function resolveReplyTarget(reply, idx, localDeviceShort) {
  if (!reply.replyId || (reply.hasReplyToLocal && !reply.replyToLocal)) return null;
  const match = /^(\d+)(?::([A-Z0-9]{4}))?$/.exec(reply.replyTo);
  if (reply.hasReplyTo && (!match || !messageId(Number(match[1])))) return null;
  if (!match && (reply.foreign || !reply.replyToLocal)) return null;

  const id = match ? Number(match[1]) : reply.replyToLocal;
  const short = match?.[2];
  let target;
  if (short) {
    if (idx.conflictingShorts.has(short)) return null;
    if (short === localDeviceShort && reply.foreign) {
      target = idx.byId.get(id);
      if (target?.foreign) return null;
    } else {
      target = idx.byOrigin.get(`${id}:${short}`);
    }
  } else if (reply.foreign) {
    // A bare ref on an import points into the writer's DB, even when our DB has the same row ID.
    if (reply.hasReplyToLocal && reply.replyToLocal !== id) return null;
    target = idx.byOrigin.get(`${id}:${reply.relay.short}`);
  } else {
    target = idx.byId.get(id);
  }

  if (!target?.replyId) return null;
  // Only a locally written reply_to_local is in our namespace. Its two forms must agree.
  if (!reply.foreign && reply.hasReplyToLocal && reply.replyToLocal !== target.id) return null;
  return target.id;
}

/**
 * Was `orig` written before `reply`? Observer-local ids order local writes; same-origin
 * imports can arrive out of order (relay backfill), so they compare origin ids instead.
 * Across different origin databases the verified reference itself is the ordering evidence.
 */
function precedes(orig, reply) {
  if (!reply.foreign) return orig.id < reply.id;
  if (orig.relay && reply.relay && orig.relay.short === reply.relay.short) return orig.relay.id < reply.relay.id;
  return true;
}

function joinList(names) {
  return [...new Set(names)].join(', ');
}

/** Return journal-ordered thread items and the verified peer responses to each message. */
export function buildMessageThreads(events = [], localDeviceShort = '') {
  const short = SHORT_RE.test(str(localDeviceShort)) ? localDeviceShort : null;
  const msgs = events
    .filter(ev => isRecord(ev) && ev.type === 'message' && messageId(ev.id))
    .sort((a, b) => a.id - b.id)
    .map(messageView);
  const idx = replyIndexes(msgs, short);
  for (const m of msgs) m.replyId = canonicalReplyId(m, idx);

  // Linked responses per original message, only from peers and only later in the journal.
  const responses = new Map();
  for (const m of msgs) {
    const target = resolveReplyTarget(m, idx, short);
    if (target === null) continue;
    const orig = idx.byId.get(target);
    if (!orig || !precedes(orig, m)) continue;
    if (m.author === orig.author) continue;
    const list = responses.get(target) || [];
    list.push(m);
    responses.set(target, list);
  }

  return msgs.map(m => {
    const linked = responses.get(m.id) || [];
    const replied = linked.filter(r => r.intent !== 'ack').map(r => r.label);
    const acked = linked.filter(r => r.intent === 'ack').map(r => r.label);
    let evidence;
    if (replied.length) evidence = `replied by ${joinList(replied)}`;
    else if (acked.length) evidence = `acknowledged by ${joinList(acked)}`;
    else if (m.deliveredTo.length) evidence = `routed to ${joinList(m.deliveredTo)} (no acknowledgement observed)`;
    else evidence = 'unverified (no named delivery)';
    if (replied.length && acked.length) evidence += `; acknowledged by ${joinList(acked)}`;
    const kind = m.intent ? `${m.intent}${m.thread ? ` #${m.thread}` : ''}` : 'message';
    const item = {
      id: String(m.id), eventId: m.id, replyId: m.replyId, thread: m.displayThread,
      from: m.label, kind, body: m.text, evidence,
    };
    if (m.displayThread && !m.thread) item.threadSource = 'declared';
    return { message: m, item, responses: linked };
  });
}

/**
 * Participation evidence per instance (base name), in journal order. A soft stop (e.g. an
 * Antigravity loop end) may be followed by more turns on the SAME row, so a stop is superseded
 * only by affirmative renewed participation compatible with that row: a later `status` event
 * reporting active/listening/blocked whose session equals the row's session_id (a soft stop keeps
 * instances.session_id and status events carry it, instance_lifecycle.rs:701-703; a sessionless
 * status may revive only a row that itself has no session), before any generation boundary:
 * life `created` for the instance, or `batch_launched` naming it in data.instances (logged under
 * the launcher's instance). A bare `started` is NOT a boundary: start.rs:731-755 emits it when
 * binding a session to an existing live row. Negative evidence (launch_failed, inactive/error
 * statuses) never revives a stopped row. Placeholder created_at <= 0 is no incarnation evidence.
 */
const BOUNDARY = new Set(['created']);
const RENEWED = new Set(['active', 'listening', 'blocked']);

function participationEvidence(events) {
  const byInst = new Map();
  const add = (inst, ev) => {
    const list = byInst.get(inst) || [];
    list.push(ev);
    byInst.set(inst, list);
  };
  for (const ev of events) {
    if (!isRecord(ev) || !Number.isInteger(ev.id) || !isRecord(ev.data)) continue;
    if (ev.type !== 'life' && ev.type !== 'status') continue;
    if (ev.type === 'life' && ev.data.action === 'batch_launched' && Array.isArray(ev.data.instances)) {
      // Relay import namespaces instance/from/mentions/delivered_to but copies data.instances
      // verbatim (relay/pull.rs:802-849): an imported batch's members live in the origin
      // device's namespace. Malformed provenance is skipped (fail closed).
      let ns = '';
      if (Object.hasOwn(ev.data, '_relay')) {
        const r = ev.data._relay;
        if (!isRecord(r) || !Number.isInteger(r.id) || !SHORT_RE.test(str(r.short))) continue;
        ns = r.short;
      }
      for (const n of new Set(ev.data.instances.filter(x => typeof x === 'string' && x))) {
        add(ns && !n.includes(':') ? `${n}:${ns}` : n, ev);
      }
      continue;
    }
    if (str(ev.instance)) add(ev.instance, ev);
  }
  // Same-origin imports can arrive out of order (relay backfill, relay/backfill.rs:3-16): when
  // every event for an instance is a verified import from one device, order by origin id, as
  // the message path does; otherwise by observer-local id.
  const originOf = e => {
    const r = e.data._relay;
    return isRecord(r) && Number.isInteger(r.id) && SHORT_RE.test(str(r.short)) ? r : null;
  };
  for (const list of byInst.values()) {
    const origins = list.map(originOf);
    // Same short AND no conflicting full device ids (a short collision is not one origin).
    const devices = new Set(origins.map(o => o && nonEmpty(o.device)).filter(Boolean));
    const oneDevice = origins.every(o => o && o.short === origins[0].short) && devices.size <= 1;
    list.sort(oneDevice ? (a, b) => originOf(a).id - originOf(b).id : (a, b) => a.id - b.id);
  }
  return byInst;
}

const validIncarnation = v => typeof v === 'number' && Number.isFinite(v) && v > 0;

function isStoppedRow(row, evidence) {
  if (!validIncarnation(row.created_at)) return false;
  const list = evidence.get(str(row.base_name) || str(row.name)) || [];
  let stopped = false;
  for (const ev of list) {
    const d = ev.data;
    if (ev.type === 'life' && d.action === 'stopped') {
      const snap = isRecord(d.snapshot) ? d.snapshot : {};
      if (snap.created_at === row.created_at) stopped = true; // unmatched stop proves nothing here
    } else if (stopped && ev.type === 'life' && (BOUNDARY.has(d.action) || d.action === 'batch_launched')) {
      return true; // a replacement generation began; the stopped generation stays stopped
    } else if (stopped && ev.type === 'status' && RENEWED.has(d.status)) {
      if (nonEmpty(d.session) === nonEmpty(row.session_id)) stopped = false; // null===null: unbound row
    }
  }
  return stopped;
}

/**
 * R14 item 6: what a row marked `launch_failed` is. hcom gives that mark to two different things:
 *  - a launch that failed: hcom started a process and it exited before it joined or was ready. The journal has
 *    a `life` event `launch_failed` for the name, with a reason and usually the terminal's last output;
 *  - a name no process of hcom's is bound to (`tool: adhoc`): an Antigravity peer's inbox, a lead's identity.
 *    About 30 s after the name is created hcom marks it "launch_failed, exited before binding". Nothing was
 *    launched and nothing failed; the bird may be at work in its own conversation.
 * Returns { failed: true, why } for the first, { failed: false } for the second, null for any other row.
 * Only the newest life event of the row's own generation counts, as for a blocked launch.
 */
function launchOf(row, list = []) {
  if (str(row.status_context) !== 'launch_failed') return null;
  const mirrored = /:[A-Z0-9]{4}$/.test(str(row.base_name) || str(row.name));
  const born = !mirrored && validIncarnation(row.created_at) ? row.created_at : null;
  let failure = null;
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i];
    if (e.type !== 'life') continue;
    const at = epochSeconds(e);
    if (!(born !== null && at !== null && at < born) && e.data.action === 'launch_failed') failure = e;
    break;
  }
  // A launch hcom made whose event has left the journal window is still a failed launch: the row says why.
  if (!failure && str(row.tool) === 'adhoc') return { failed: false };
  const lines = str(failure?.data.detail || row.status_detail).split('\n').map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const output = lines.indexOf('PTY output:');
  const said = output >= 0 ? lines.slice(output + 1).join(' ') : '';
  const what = (output >= 0 ? lines.slice(0, output) : lines).join(' ') || str(failure?.data.reason).replace(/_/g, ' ') || 'no reason recorded';
  return { failed: true, why: `${what}${said ? `; it printed: ${said}` : ''}`.slice(0, 240) };
}

// Only hcom's machine stale context or its exact generated descriptions (instance_lifecycle.rs);
// free text such as "active: msg from stale" is a sender name, not staleness evidence.
const isStale = r => str(r.status_context).startsWith('stale:') ||
  (r.status === 'inactive' && (r.description === 'inactive: stale' || (r.tool === 'adhoc' && r.description === 'stale')));

function stateOf(row, ev) {
  if (isStoppedRow(row, ev)) return 'disconnected';
  if (isStale(row)) return 'unknown'; // explicitly stale evidence is not current inactivity
  return ROSTER_STATES.has(row.status) ? row.status : 'unknown';
}

const epochSeconds = ev => {
  const t = Date.parse(str(ev.ts) || str(ev.timestamp));
  return Number.isFinite(t) ? t / 1000 : null;
};
// Launch outcomes after which an earlier launch_blocked prompt no longer describes the launch
// (launch_failed is terminal: db/events.rs:250-265).
const LAUNCH_CLEARED = new Set(['ready', 'launch_failed', 'stopped', 'batch_launched', ...BOUNDARY]);

/**
 * The remediation text hcom records only on the life event (delivery.rs), not on the list row.
 * Only the newest launch outcome for this row counts: anything predating the row's known
 * incarnation (when timestamps exist) or followed by a terminal/clearing event is obsolete,
 * and the roster's raw context is shown alone.
 */
function latestLaunchBlockedDetail(row, list = []) {
  // A mirrored (relayed) row's created_at is the observer's import time (relay/pull.rs:445-450),
  // not the origin launch generation, so it cannot date origin events.
  const mirrored = /:[A-Z0-9]{4}$/.test(str(row.base_name) || str(row.name));
  const born = !mirrored && validIncarnation(row.created_at) ? row.created_at : null;
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i];
    if (e.type !== 'life') continue;
    const at = epochSeconds(e);
    if (born !== null && at !== null && at < born) return ''; // older generation's observation
    if (e.data.action === 'launch_blocked') return str(e.data.detail).replace(/\s+/g, ' ').trim().slice(0, 240);
    if (LAUNCH_CLEARED.has(e.data.action)) return '';
  }
  return '';
}

/**
 * From which point is a message from this instance known to be written by the row's CURRENT
 * binding (its created_at generation and session_id)? Null when the journal cannot show it.
 * A handle outlives its sessions: a stopped agent is replaced by a new row under the same
 * base_name, and a reply addressed by name alone would reach a session that never wrote the
 * message. A message is attributed to the current binding only when it
 *   - is dated at or after the row's creation, and
 *   - follows the instance's last `created` boundary in the journal, and
 *   - follows the last report of a DIFFERENT session inside this generation (a status event's
 *     `session`, or a stop snapshot of this generation); after such a report it counts only from
 *     the next report of the row's own session on. A generation whose latest report names another
 *     session contradicts the row and attributes nothing.
 * A mirrored (relayed) row's created_at is the observer's import time and cannot date origin
 * events (see latestLaunchBlockedDetail); a row without a valid created_at or without a session
 * has no binding to attribute to. All of these fail closed: no author is stamped.
 */
function authorshipWindow(row, list = []) {
  const mirrored = /:[A-Z0-9]{4}$/.test(str(row.base_name) || str(row.name));
  const session = nonEmpty(row.session_id);
  if (mirrored || !validIncarnation(row.created_at) || !session) return null;
  let afterId = 0;
  let otherSession = false;
  for (const e of list) {
    const d = e.data;
    if (e.type === 'life' && BOUNDARY.has(d.action)) { afterId = Math.max(afterId, e.id); otherSession = false; continue; }
    let seen = null;
    if (e.type === 'status') {
      const at = epochSeconds(e);
      if (at !== null && at >= row.created_at) seen = nonEmpty(d.session);
    } else if (e.type === 'life' && d.action === 'stopped' && isRecord(d.snapshot) && d.snapshot.created_at === row.created_at) {
      seen = nonEmpty(d.snapshot.session_id);
    }
    if (seen === null) continue;
    if (seen !== session) { otherSession = true; afterId = Math.max(afterId, e.id); }
    else if (otherSession) { otherSession = false; afterId = Math.max(afterId, e.id); }
  }
  return otherSession ? null : { since: row.created_at, afterId };
}

// An interactive Claude Code / Codex lead joins hcom ad hoc (`hcom start --as claudelead|codexlead`),
// so hcom reports tool "adhoc"; name it by the harness it really is instead of "AD-HOC".
const LEAD_HANDLES = { claudelead: 'Claude Code', codexlead: 'Codex' };
const leadProvider = r => (r?.tool === 'adhoc' ? LEAD_HANDLES[String(r.base_name || r.name || '').toLowerCase()] : undefined);
const PROVIDERS = { adhoc: 'AD-HOC', claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity (agy)', gemini: 'Gemini CLI' };

/**
 * @param {{room:string,title?:string,roster:object[],events?:object[],observedAt?:string,
 *          localDeviceShort?:string}} input
 *   localDeviceShort: the observer's own trusted relay short; without it, imported replies that
 *   reference local rows by `N:SHORT` stay unverified.
 * @returns presentation model accepted by normalizeModel, plus `diagnostics` (ignored by the UI)
 */
export function projectHcomState({ room, title, roster, events = [], observedAt = '', localDeviceShort = '' } = {}) {
  if (!nonEmpty(room)) throw new Error('projectHcomState requires a room/device key for stable ids');
  const rows = (Array.isArray(roster) ? roster : []).filter(isRecord);
  const ev = participationEvidence(events);
  // Identity joins use base_name everywhere (messages, parent_name, life events);
  // `name` may carry a tag prefix and is display-only.
  const baseOf = r => str(r.base_name) || str(r.name);
  const bases = new Set(rows.map(baseOf).filter(Boolean));

  const childrenOf = new Map();
  const outer = [];
  const orphanChildren = [];
  for (const r of rows) {
    const parent = nonEmpty(r.parent_name);
    if (!parent || parent === baseOf(r)) { outer.push(r); continue; }
    if (bases.has(parent)) {
      if (!childrenOf.has(parent)) childrenOf.set(parent, []);
      childrenOf.get(parent).push(r);
    } else {
      // Not an outer participant; keep it off the board (no controls) until its root is observed.
      orphanChildren.push({ name: str(r.name) || baseOf(r), base_name: baseOf(r), parent_name: parent, state: stateOf(r, ev) });
    }
  }

  const threads = buildMessageThreads(events, localDeviceShort);

  // Stamp who wrote a message when the journal shows it was the sender row's current binding:
  // `author` repeats that agent's id, incarnation and sessionId exactly as the roster entry below
  // carries them, so a consumer can address a reply to the session that wrote the message and to
  // no other. Names are never evidence: the sender must be a verified local instance whose
  // base_name is exactly one outer row. Absent `author` means "not shown", never "nobody".
  const outerByBase = new Map();
  for (const r of outer) outerByBase.set(baseOf(r), outerByBase.has(baseOf(r)) ? null : r);
  for (const [base, r] of outerByBase) {
    const window = base && r ? authorshipWindow(r, ev.get(base)) : null;
    if (!window) continue;
    for (const { message: m, item } of threads) {
      if (m.senderKind !== 'instance' || m.from !== base || !m.verifiedAuthor || m.foreign) continue;
      const at = epochSeconds(m);
      if (at === null || at < window.since || m.id <= window.afterId) continue;
      item.author = { id: `${room}/${base}`, incarnation: r.created_at, sessionId: r.session_id };
    }
  }

  const agents = outer.map(r => {
    const base = baseOf(r);
    const kids = childrenOf.get(base);
    const state = stateOf(r, ev);
    const launch = launchOf(r, ev.get(base));
    // R14 item 6: "launch_failed" is said only of a launch that failed, with its reason; a name with no process
    // is "not connected yet". hcom's raw words for either are not shown.
    const detailParts = launch ? [launch.failed ? `Launch failed: ${launch.why}` : 'Not connected yet: no process has joined hcom under this name']
      : [str(r.status_context), str(r.status_detail)].filter(Boolean);
    if (isStale(r)) detailParts.unshift(`stale (raw ${str(r.status) || 'none'}: ${str(r.description) || 'no description'})`);
    const blockedDetail = r.status_context === 'launch_blocked' ? latestLaunchBlockedDetail(r, ev.get(base)) : '';
    if (blockedDetail) detailParts.push(blockedDetail);
    if (typeof r.status_age_seconds === 'number' && r.status_age_seconds > 0) detailParts.push(`status age ${r.status_age_seconds}s`);
    const detail = detailParts.join(' · ');
    return {
      id: `${room}/${base}`,
      incarnation: validIncarnation(r.created_at) ? r.created_at : null,
      sessionId: nonEmpty(r.session_id),
      name: str(r.name) || base,
      provider: leadProvider(r) || PROVIDERS[r.tool] || str(r.tool) || 'Unknown harness',
      state,
      // `launch_failed` here is the one sign of a failed launch that the page and the frame read.
      rawState: launch?.failed && state !== 'disconnected' ? 'launch_failed' : str(r.status),
      stateDetail: state === 'disconnected' ? `participation stop recorded${detail ? ` · last: ${detail}` : ''}` : detail,
      observedAt: str(observedAt),
      // Unknown unless hcom reported child rows for this root; never [] by default.
      children: kids && kids.length ? kids.map(c => ({ name: str(c.name) || baseOf(c), state: stateOf(c, ev) })) : null,
      thread: threads
        .filter(({ message: m }) => (m.senderKind === 'instance' && m.from === base) || m.deliveredTo.includes(base))
        .map(({ item }) => item),
    };
  });

  return { title: str(title) || `hcom · ${room}`, demo: false, agents, diagnostics: { orphanChildren } };
}

export const _internal = { UI_STATES, resolveReplyTarget, buildThreads: buildMessageThreads };
