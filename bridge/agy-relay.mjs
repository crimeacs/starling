// R7 (founder, 2026-12-06): a dispatch to an Antigravity peer failed once (the language server had moved,
// runtime/agy-ls-env.json was refreshed three minutes later), was never tried again, and nobody was told.
// The board said "assigned" and the bird sat idle.
//
// This is the relay's delivery engine. One message to one Antigravity conversation is a job:
//   - tried at once; after a definite failure the LS credentials are read again and it is retried
//     after 2 s, 5 s, 15 s and 45 s, inside a 4 min wall-clock limit (each attempt has 20 s);
//   - jobs for one conversation run one after another, so messages keep their order;
//   - a delivered message is never sent twice: the caller's dedup set is checked before every attempt
//     and written the moment an attempt succeeds. An attempt that got no answer (killed at its deadline, or
//     running when the bridge stopped) may have arrived, so before anything is sent again the conversation
//     is read (`confirm`): the message is there, so it is delivered; it is not, so it is sent again on the
//     same schedule; the conversation cannot be read, so it is looked for again at each step of the
//     schedule and ends as "cannot tell whether it arrived", never as a second copy. Such a record is
//     marked `uncertain`: the sender is told, but nobody is told the bird has not seen the message;
//   - a message that has not arrived is a record in runtime/agy-undelivered.json from the moment it is
//     queued ("sending", then "retrying", then "failed") that the board reads, so a card never says
//     "assigned" for an assignment that did not arrive. The record goes when the message arrives.
import { execFile } from 'node:child_process';
import { agentApiPrefix, writeJsonAtomic } from './agy-ls.mjs';
import { readFileSync } from 'node:fs';

export const RELAY_RETRY_DELAYS_MS = Object.freeze([2000, 5000, 15000, 45000]);
// 10 s was the old limit and three sends in another swarm that hit it never arrived. A send that is only slow
// (the machine ran at a load average of 60 to 90 that day) gets twice that before it is cut off; the
// conversation is read after a cut-off, so the longer limit cannot produce a second copy.
export const RELAY_ATTEMPT_TIMEOUT_MS = 20000;
// 2 + 5 + 15 + 45 s of waiting and room for the attempts (22 s each at most) and the reads of the
// conversation (20 s each at most) that fit between them; whatever is left over is cut off here.
export const RELAY_DEADLINE_MS = 240000;
// A conversation that just ate a whole schedule gets one retry per message until a send succeeds again.
const DOWN_RETRIES = 1;
// A message still "retrying" when the bridge stopped is resumed if it is this fresh, otherwise reported.
export const RELAY_RESUME_MS = 10 * 60 * 1000;
export const NOTICE_LEASE_MS = 5 * 60 * 1000;
const RECORD_TTL_MS = 24 * 60 * 60 * 1000;
const TAIL_CHARS = 300;

// "The conversation is gone" ends the retries and is what the sender reads, so it is said only of output
// that names the conversation. A bare "not found" is also a missing command (exit 127), a 404 from a
// language server that moved, a missing token file: those are retried with the credentials read again.
// The output is read as one line, so nothing after a colon belongs to the conversation named before it:
// "send to conversation 53d8: sh: agentapi: command not found" is a missing command.
// PermissionDenied / project_id mismatch is a routing mismatch (wrong LS window), NOT a deleted conversation.
const GONE = /\b(?:conversation|recipient|cascade|trajectory)\b[^\n:]{0,60}\b(?:not found|does not exist|no longer exists)\b|\b(?:no such conversation|unknown conversation)\b/i;
const PROJECT_MISMATCH_IDS = /source project_id\s+\\?"([^"\\]+)\\?"\s+does not match target project_id\s+\\?"([^"\\]+)\\?"/i;
const PROJECT_MISMATCH = /does not match target project_id/i;
const PERMISSION_DENIED = /\bpermission_denied\b|\bPermissionDenied\b/i;

/** The end of what the command printed, on one line, without the prompt it was given. */
export function outputTail(err, prompt = '') {
  let text = [err?.stderr, err?.stdout].filter(value => typeof value === 'string' && value.trim()).join('\n');
  if (prompt) text = text.split(prompt).join('[message]');
  text = text.replace(/\s+/g, ' ').trim();
  return text.length > TAIL_CHARS ? `…${text.slice(-TAIL_CHARS)}` : text;
}

/** What one failed attempt means: why, whether the conversation is gone, and whether it may have arrived. */
export function describeFailure(err, { prompt = '', timeoutMs = RELAY_ATTEMPT_TIMEOUT_MS } = {}) {
  const tail = outputTail(err, prompt);
  const seconds = Math.round(timeoutMs / 1000);
  if (err?.deadline || err?.killed || err?.signal) {
    return { ambiguous: true, gone: false, tail, short: `no answer from the Antigravity language server within ${seconds} s`,
      reason: `the Antigravity language server did not answer within ${seconds} s, so Starling cannot tell whether the message arrived and did not send it again` };
  }
  if (typeof err?.code === 'string') {
    // The command could not be started at all (ENOENT, EACCES, EINVAL on Windows .bat): nothing was sent.
    // Any other error code (an output overflow, say) came after it started, so it may have arrived.
    const notStarted = ['ENOENT', 'EACCES', 'EPERM', 'ENOEXEC', 'ENOTDIR', 'E2BIG', 'EINVAL'].includes(err.code);
    return { ambiguous: !notStarted, gone: false, tail, short: `the agentapi command broke off (${err.code})`, reason: notStarted
      ? `the agentapi command could not be started (${err.code})`
      : `the agentapi command broke off (${err.code}), so Starling cannot tell whether the message arrived and did not send it again` };
  }
  const exit = Number.isInteger(err?.code) ? `exit ${err.code}` : 'failed';
  const mismatchMatch = tail.match(PROJECT_MISMATCH_IDS);
  if (mismatchMatch || PROJECT_MISMATCH.test(tail)) {
    const pair = mismatchMatch ? ` (source ${mismatchMatch[1].slice(0, 8)} -> target ${mismatchMatch[2].slice(0, 8)})` : '';
    return {
      ambiguous: false,
      gone: false,
      projectMismatch: true,
      tail,
      reason: `project_id routing mismatch${pair}: the message reached a different Antigravity project window${tail ? ` (${tail})` : ''}`,
    };
  }
  const gone = GONE.test(tail);
  const permissionDenied = !gone && PERMISSION_DENIED.test(tail);
  if (permissionDenied) {
    return {
      ambiguous: false,
      gone: false,
      projectMismatch: false,
      permissionDenied: true,
      tail,
      reason: `agentapi ${exit} permission denied${tail ? `: ${tail}` : ''}`,
    };
  }
  return { ambiguous: false, gone, projectMismatch: false, tail,
    reason: gone ? `the Antigravity conversation is gone (${tail})` : `agentapi ${exit}${tail ? `: ${tail}` : ' with no output'}` };
}

function runCommand(file, args, { timeout, env }) {
  return new Promise((resolve, reject) => {
    const opts = { timeout, env, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024 };
    if (process.platform === 'win32') opts.windowsHide = true;
    execFile(file, args, opts, (err, stdout, stderr) => {
      if (err) reject(Object.assign(err, { stdout, stderr }));
      else resolve({ stdout, stderr });
    });
  });
}

const realSleep = ms => new Promise(resolve => { setTimeout(resolve, ms).unref?.(); });

/**
 * @param file         where undelivered records are kept (runtime/agy-undelivered.json)
 * @param credentials  (force) => { agentApi, lsAddress, csrfToken }; force re-reads them from their source
 * @param binding      recipient => its current session binding, or null
 * @param delivered    { has(key), add(key) }: the relay's dedup set; add() also persists it
 * @param holdOffMs    conversationId => ms the LS reader is still backing off from that conversation
 * @param confirm      (job, credentials) => 'present' | 'absent' | 'busy' | 'unknown': is the message in the conversation?
 *                     Only 'absent' allows a second send; 'busy' (a turn is running, the message may be queued) and
 *                     'unknown' (could not be read) send nothing.
 *                     Read-only. Without it an attempt that got no answer is never sent again.
 * @param onFailure    (conversationId, text) for quota detection
 * @param onChange     the board should be drawn again
 */
export function createAgyRelay({
  file, credentials, binding, delivered, holdOffMs = () => 0, confirm = null, onFailure = () => {}, onChange = () => {},
  run = runCommand, sleep = realSleep, now = Date.now, log = (...args) => console.error(...args),
  delays = RELAY_RETRY_DELAYS_MS, attemptTimeoutMs = RELAY_ATTEMPT_TIMEOUT_MS, deadlineMs = RELAY_DEADLINE_MS,
  noticeLeaseMs = NOTICE_LEASE_MS,
}) {
  const queues = new Map();
  // key -> the promise of a job that is queued or running: one message to one bird is one job, however often it is handed in.
  const queued = new Map();
  const down = new Set();
  // In-memory lease for claimed failure notices so toldAt is only persisted after delivery succeeds (ackNotice).
  const noticeLeases = new Map();
  let records = new Map();
  try {
    const stored = JSON.parse(readFileSync(file, 'utf8'));
    for (const record of Array.isArray(stored) ? stored : []) if (record?.key) records.set(record.key, record);
  } catch (err) {
    if (err.code !== 'ENOENT') log('[agy-relay] undelivered records unreadable, starting empty:', err.message);
  }

  const iso = ms => new Date(ms).toISOString();
  function save() {
    try {
      writeJsonAtomic(file, [...records.values()], 0o600);
    } catch (err) {
      log('[agy-relay] could not save undelivered records:', err.message);
    }
  }
  function put(job, fields, { quiet = false } = {}) {
    const prior = records.get(job.key);
    records.set(job.key, {
      key: job.key, eventId: job.eventId, recipient: job.recipient, from: job.from || '', thread: job.thread || '',
      intent: job.intent || '', conversationId: job.conversationId, firstAt: prior?.firstAt || iso(now()),
      ...(prior?.toldAt ? { toldAt: prior.toldAt } : {}), ...fields, lastAt: iso(now()),
    });
    save();
    if (!quiet) onChange();
  }
  function drop(match) {
    let changed = false;
    for (const [key, record] of records) {
      if (match(record)) {
        noticeLeases.delete(key);
        changed = records.delete(key) || changed;
      }
    }
    if (changed) { save(); onChange(); }
    return changed;
  }
  const stillBound = job => {
    const latest = binding(job.recipient);
    // `relayIncoming: false` keeps the birds' messages out of a lead's conversation. Starling's own notice to
    // that lead (`asLead`: its birds all wait for it, said once) is the one message that may go in.
    if (!latest || latest.conversationId !== job.conversationId || (latest.relayIncoming === false && job.asLead !== true)) return false;
    return job.incarnation === undefined || latest.incarnation === undefined || latest.incarnation === job.incarnation;
  };

  // A real wall-clock limit: execFile's own timeout does not return while a grandchild holds the pipes.
  function attempt(job, creds) {
    const { agentApi, lsAddress, csrfToken } = creds;
    // `send-message` is a subcommand of the agentapi mode: the ~/.gemini wrapper adds it, the raw
    // language_server binary (what ANTIGRAVITY_AGENTAPI_EXE names inside Antigravity) does not, and
    // agentapi reads the LS address/token from the environment, not from flags.
    const prefix = agentApiPrefix(agentApi);
    const env = { ...process.env, ANTIGRAVITY_LS_ADDRESS: lsAddress || '', ANTIGRAVITY_CSRF_TOKEN: csrfToken || '' };
    let timer;
    const limit = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('deadline'), { deadline: true })), attemptTimeoutMs + 2000);
      timer.unref?.();
    });
    const sent = Promise.resolve().then(() => run(agentApi, [...prefix, 'send-message', `--title=${job.title}`, '--', job.conversationId, job.prompt],
      { timeout: attemptTimeoutMs, env }));
    sent.catch(() => {});
    return Promise.race([sent, limit]).finally(() => clearTimeout(timer));
  }

  const progress = job => {
    const { state = 'sending', attempts = 0, reason = '' } = records.get(job.key) || {};
    return { state, attempts, reason, nextAt: null };
  };

  const RESTARTED = { ambiguous: true, gone: false, tail: '', short: 'the bridge restarted while it was being sent',
    reason: 'the bridge restarted while it was being sent, so Starling cannot tell whether the message arrived and did not send it again' };

  function settle(job) {
    delivered.add(job.key);
    down.delete(job.conversationId);
    // This message, and an earlier one to the same bird that never arrived: on the same thread it was sent
    // again; with no thread at all, a later message that reaches the bird is the only sign there will be.
    drop(record => record.key === job.key || (record.state === 'failed' && record.recipient === job.recipient
      && record.eventId < job.eventId && (!record.thread || record.thread === job.thread)));
  }

  /** The last attempt may have arrived and the conversation did not settle it: what the record and the sender read. */
  const doubt = (unsure, seen, looks) => ({ ...unsure, ambiguous: true, unread: true, reason: !confirm ? unsure.reason
    : seen === 'busy' ? `${unsure.short} and its conversation was busy each time Starling looked (${looks} time${looks > 1 ? 's' : ''}), so the message may be waiting there: Starling cannot tell whether it arrived and did not send it again`
      : `${unsure.short} and its conversation could not be read (${looks} time${looks > 1 ? 's' : ''}), so Starling cannot tell whether the message arrived and did not send it again` });

  async function look(job, creds) {
    if (!confirm) return 'unknown';
    try {
      const seen = await confirm(job, creds);
      return ['present', 'absent', 'busy'].includes(seen) ? seen : 'unknown';
    } catch (err) {
      log(`[agy-relay] could not read ${job.recipient}'s conversation for #${job.eventId}:`, err?.message || err);
      return 'unknown';
    }
  }

  async function runJob(job) {
    if (delivered.has(job.key)) { drop(record => record.key === job.key); return 'delivered'; }
    const started = now();
    const schedule = down.has(job.conversationId) ? delays.slice(0, DOWN_RETRIES) : delays;
    // Set while the last attempt may have arrived: nothing is sent again until the conversation says it did not.
    let unsure = job.unsure ? RESTARTED : null;
    let sends = 0;
    let looks = 0;
    const found = why => {
      settle(job);
      log(`[agy-relay] #${job.eventId} is in ${job.recipient}'s conversation: delivered (${why})`);
      return 'delivered';
    };
    for (let n = 0; ; n++) {
      // The binding is read again before every attempt: a bird rebound to another conversation is not this job's.
      if (!stillBound(job)) { drop(record => record.key === job.key); return 'skipped'; }
      if (delivered.has(job.key)) { drop(record => record.key === job.key); return 'delivered'; }
      let failure = null;
      const used = credentials(n > 0, job.projectId || '');
      if (unsure) {
        const seen = await look(job, used);
        looks++;
        if (seen === 'present') return found(unsure.short);
        if (seen === 'absent') {
          log(`[agy-relay] #${job.eventId} is not in ${job.recipient}'s conversation (${unsure.short}): sending it again`);
          unsure = null;
        } else {
          if (confirm) log(seen === 'busy'
            ? `[agy-relay] ${job.recipient}'s conversation is busy and does not show #${job.eventId} (${unsure.short}): nothing is sent while it may be waiting there`
            : `[agy-relay] ${job.recipient}'s conversation could not be read for #${job.eventId} (${unsure.short}): nothing is sent until it can be`);
          failure = doubt(unsure, seen, looks);
        }
      } else if (n > 0 && confirm) {
        // The last attempt said it failed. A command can deliver and still exit non-zero, so the conversation
        // is read once before the message goes again; only finding it there changes anything.
        if (await look(job, used) === 'present') return found('the command had reported a failure');
      }
      if (!unsure) {
        // On record before the command runs: a bridge that stops now must not send this one again unseen.
        if (!records.get(job.key)?.inFlight) put(job, { ...progress(job), inFlight: true }, { quiet: true });
        sends++;
        try {
          await attempt(job, used);
        } catch (err) {
          failure = describeFailure(err, { prompt: job.prompt, timeoutMs: attemptTimeoutMs });
          onFailure(job.conversationId, [err?.stderr, err?.stdout].filter(Boolean).join('\n'));
        }
        if (!failure) {
          settle(job);
          if (n > 0) log(`[agy-relay] delivered to ${job.recipient} (#${job.eventId}) on attempt ${sends}`);
          return 'delivered';
        }
        if (failure.ambiguous) unsure = failure;
        log(`[agy-relay] attempt ${sends}/${schedule.length + 1} failed for ${job.recipient} (#${job.eventId}): ${failure.ambiguous && confirm ? `${failure.short}; reading its conversation before anything is sent again` : failure.reason}`);
      }
      // Read the credentials from their source now. If the language server moved, the old address was the
      // fault: try the new one after the shortest delay. If it did not, wait the schedule, and no sooner
      // than the bridge's own LS reader will ask about this conversation again.
      let moved = false;
      try { const fresh = credentials(true, job.projectId || ''); moved = fresh.lsAddress !== used.lsAddress || fresh.csrfToken !== used.csrfToken; } catch {}
      const wait = moved ? Math.min(schedule[n] ?? 0, delays[0] ?? 0) : Math.max(schedule[n] ?? 0, holdOffMs(job.conversationId) || 0);
      const outOfTime = now() - started + wait > deadlineMs;
      if (failure.gone || (failure.projectMismatch && !moved) || n >= schedule.length || outOfTime || (failure.ambiguous && !confirm)) {
        if (confirm && failure.ambiguous && !failure.unread) {
          // The last send allowed got no answer. One more read, so that the record says what is known:
          // it arrived, it did not, or Starling cannot tell.
          const seen = await look(job, used);
          looks++;
          if (seen === 'present') return found(failure.short);
          failure = seen === 'absent'
            ? { ...failure, ambiguous: false, reason: `${failure.short}, and the message is not in its conversation` }
            : doubt(failure, seen, looks);
        }
        down.add(job.conversationId);
        const tries = `${sends} attempt${sends === 1 ? '' : 's'}`;
        // `uncertain`: the message may have arrived. Nobody may act as if the bird had not seen it.
        put(job, { state: 'failed', attempts: sends, nextAt: null,
          ...(failure.ambiguous ? { uncertain: true } : {}),
          ...(failure.projectMismatch ? { projectMismatch: true } : {}),
          reason: failure.ambiguous || failure.gone || failure.projectMismatch ? failure.reason : `${failure.reason} (${tries} in ${Math.max(1, Math.round((now() - started) / 1000))} s)` });
        return 'failed';
      }
      // `inFlight` stays on the record while the last attempt may have arrived: a restart then looks before it sends.
      put(job, { state: 'retrying', attempts: sends, nextAt: iso(now() + wait), reason: failure.ambiguous ? failure.short : failure.reason,
        ...(failure.ambiguous ? { inFlight: true } : {}) });
      await sleep(wait);
    }
  }

  /** Queue one message for one conversation. Resolves to 'delivered', 'failed' or 'skipped'; never rejects. */
  function deliver(job) {
    // Handed in a second time while it is queued or running (a restart resumes a message once per recipient
    // record): it is the same job, not a second send.
    const same = queued.get(job.key);
    if (same) return same;
    // Not delivered from this moment, for the board. With nothing queued ahead its attempt starts at once.
    if (!delivered.has(job.key)) put(job, { state: 'sending', attempts: 0, nextAt: null, reason: '', inFlight: !queues.has(job.conversationId) });
    const previous = queues.get(job.conversationId) || Promise.resolve();
    const next = previous.then(() => runJob(job)).catch(err => {
      log(`[agy-relay] relay of #${job.eventId} to ${job.recipient} broke:`, err?.message || err);
      put(job, { state: 'failed', attempts: 0, nextAt: null, uncertain: true, reason: `Starling's relay failed: ${String(err?.message || err).slice(0, 200)}` });
      return 'failed';
    });
    queues.set(job.conversationId, next);
    queued.set(job.key, next);
    void next.then(() => {
      if (queues.get(job.conversationId) === next) queues.delete(job.conversationId);
      if (queued.get(job.key) === next) queued.delete(job.key);
    });
    return next;
  }

  /**
   * A bird that answers on the thread has the thread: an older undelivered message there is settled. So is
   * one it replies to by id, and one that had no thread when the bird later writes with no thread either.
   */
  function noteMessage(ev) {
    if (!records.size || ev?.type !== 'message' || typeof ev.id !== 'number') return;
    const from = String(ev.data?.from || ev.instance || '');
    const thread = String(ev.data?.thread || '');
    const replyTo = String(ev.data?.reply_to ?? '');
    if (!from) return;
    drop(record => record.state === 'failed' && record.recipient === from && record.eventId < ev.id
      && (replyTo === String(record.eventId) || record.thread === thread));
  }

  /**
   * Messages that have not arrived, oldest first: { key, eventId, recipient, from, thread, state: 'sending'|'retrying'|'failed',
   * attempts, reason, firstAt, lastAt, nextAt, uncertain? }. `uncertain` on a failed record: it may have arrived.
   */
  function list() {
    drop(record => now() - Date.parse(record.lastAt) > RECORD_TTL_MS);
    return [...records.values()].map(record => ({ ...record })).sort((a, b) => a.eventId - b.eventId);
  }

  /**
   * Failed messages whose sender has not been told. Claims each notice under an in-memory lease without
   * stamping `toldAt` on disk; call `ackNotice(key)` after notify() succeeds or `releaseNotice(key)` on error.
   */
  function claimNotices({ leaseMs = noticeLeaseMs } = {}) {
    const currentMs = now();
    const untold = [...records.values()].filter(record =>
      record.state === 'failed' && !record.toldAt && (noticeLeases.get(record.key) ?? -Infinity) <= currentMs);
    if (!untold.length) return [];
    const leaseUntil = currentMs + Math.max(0, leaseMs);
    for (const record of untold) noticeLeases.set(record.key, leaseUntil);
    return untold.map(record => ({ ...record }));
  }

  /** Permanently mark a notice delivered after notify() succeeded. */
  function ackNotice(key) {
    noticeLeases.delete(key);
    const record = records.get(key);
    if (!record || record.toldAt) return false;
    record.toldAt = iso(now());
    save();
    return true;
  }

  /** Release a claimed notice after notify() failed so the next claimNotices() retries it immediately. */
  function releaseNotice(key) {
    return noticeLeases.delete(key);
  }

  /**
   * After a restart: messages that had not arrived. One that is fresh and whose event is at hand is returned
   * to be relayed again; if its attempt was running when the bridge stopped it may have arrived, so it comes
   * back with `unsure` and its conversation is read before anything is sent (without `confirm` it is not
   * sent again at all). An old one and an unknown one become failures the sender is told about.
   */
  function pendingAfterRestart(events = []) {
    const byId = new Map(events.filter(ev => ev?.type === 'message' && typeof ev.id === 'number').map(ev => [ev.id, ev]));
    const resume = [];
    for (const record of [...records.values()]) {
      if (record.state === 'failed') continue;
      const ev = byId.get(record.eventId);
      if ((!record.inFlight || confirm) && ev && now() - Date.parse(record.firstAt) <= RELAY_RESUME_MS) {
        resume.push({ event: ev, recipient: record.recipient, key: record.key, unsure: Boolean(record.inFlight) });
        continue;
      }
      put(record, { state: 'failed', attempts: record.attempts || 0, nextAt: null, ...(record.inFlight ? { uncertain: true } : {}),
        reason: record.inFlight
          ? RESTARTED.reason
          : `${record.reason || 'it was not delivered'}; the bridge restarted before another attempt` }, { quiet: true });
    }
    return resume;
  }

  return { deliver, noteMessage, list, claimNotices, ackNotice, releaseNotice, pendingAfterRestart };
}
