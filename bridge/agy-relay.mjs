// R7 (founder, 2026-12-06): a dispatch to an Antigravity peer failed once (the language server had moved,
// runtime/agy-ls-env.json was refreshed three minutes later), was never tried again, and nobody was told.
// The board said "assigned" and the bird sat idle.
//
// This is the relay's delivery engine. One message to one Antigravity conversation is a job:
//   - tried at once; after a definite failure the LS credentials are read again and it is retried
//     after 2 s, 5 s, 15 s and 45 s, inside a 2 min wall-clock limit;
//   - jobs for one conversation run one after another, so messages keep their order;
//   - a delivered message is never sent twice: the caller's dedup set is checked before every attempt
//     and written the moment an attempt succeeds. An attempt that was killed at its deadline may have
//     arrived, so it is not sent again: it ends as "could not confirm";
//   - a message that has not arrived is a record in runtime/agy-undelivered.json from the moment it is
//     queued ("sending", then "retrying", then "failed") that the board reads, so a card never says
//     "assigned" for an assignment that did not arrive. The record goes when the message arrives.
import { execFile } from 'node:child_process';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

export const RELAY_RETRY_DELAYS_MS = Object.freeze([2000, 5000, 15000, 45000]);
export const RELAY_ATTEMPT_TIMEOUT_MS = 10000;
// 2 + 5 + 15 + 45 s of waiting plus five attempts of at most 10 s each.
export const RELAY_DEADLINE_MS = 120000;
// A conversation that just ate a whole schedule gets one retry per message until a send succeeds again.
const DOWN_RETRIES = 1;
// A message still "retrying" when the bridge stopped is resumed if it is this fresh, otherwise reported.
export const RELAY_RESUME_MS = 10 * 60 * 1000;
const RECORD_TTL_MS = 24 * 60 * 60 * 1000;
const TAIL_CHARS = 300;

const GONE = /\b(?:conversation|recipient|cascade|trajectory)\b[^\n]{0,60}\b(?:not found|does not exist|no longer exists)\b|\b(?:not[ _]found|no such conversation|unknown conversation)\b/i;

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
    return { ambiguous: true, gone: false, tail,
      reason: `the Antigravity language server did not answer within ${seconds} s, so Starling cannot tell whether the message arrived and did not send it again` };
  }
  if (typeof err?.code === 'string') {
    // The command could not be started at all (ENOENT, EACCES): nothing was sent. Any other error code
    // (an output overflow, say) came after it started, so it may have arrived.
    const notStarted = ['ENOENT', 'EACCES', 'EPERM', 'ENOEXEC', 'ENOTDIR', 'E2BIG'].includes(err.code);
    return { ambiguous: !notStarted, gone: false, tail, reason: notStarted
      ? `the agentapi command could not be started (${err.code})`
      : `the agentapi command broke off (${err.code}), so Starling cannot tell whether the message arrived and did not send it again` };
  }
  const exit = Number.isInteger(err?.code) ? `exit ${err.code}` : 'failed';
  return { ambiguous: false, gone: GONE.test(tail), tail,
    reason: GONE.test(tail) ? `the Antigravity conversation is gone (${tail})` : `agentapi ${exit}${tail ? `: ${tail}` : ' with no output'}` };
}

function runCommand(file, args, { timeout, env }) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout, env, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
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
 * @param onFailure    (conversationId, text) for quota detection
 * @param onChange     the board should be drawn again
 */
export function createAgyRelay({
  file, credentials, binding, delivered, holdOffMs = () => 0, onFailure = () => {}, onChange = () => {},
  run = runCommand, sleep = realSleep, now = Date.now, log = (...args) => console.error(...args),
  delays = RELAY_RETRY_DELAYS_MS, attemptTimeoutMs = RELAY_ATTEMPT_TIMEOUT_MS, deadlineMs = RELAY_DEADLINE_MS,
}) {
  const queues = new Map();
  const down = new Set();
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
      const tmp = `${file}.tmp.${process.pid}`;
      writeFileSync(tmp, JSON.stringify([...records.values()], null, 2) + '\n', { mode: 0o600 });
      renameSync(tmp, file);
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
    for (const [key, record] of records) if (match(record)) changed = records.delete(key) || changed;
    if (changed) { save(); onChange(); }
    return changed;
  }
  const stillBound = job => {
    const latest = binding(job.recipient);
    if (!latest || latest.conversationId !== job.conversationId || latest.relayIncoming === false) return false;
    return job.incarnation === undefined || latest.incarnation === undefined || latest.incarnation === job.incarnation;
  };

  // A real wall-clock limit: execFile's own timeout does not return while a grandchild holds the pipes.
  function attempt(job, creds) {
    const { agentApi, lsAddress, csrfToken } = creds;
    // `send-message` is a subcommand of the agentapi mode: the ~/.gemini wrapper adds it, the raw
    // language_server binary (what ANTIGRAVITY_AGENTAPI_EXE names inside Antigravity) does not, and
    // agentapi reads the LS address/token from the environment, not from flags.
    const prefix = /(^|\/)language_server$/.test(agentApi || '') ? ['agentapi'] : [];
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

  async function runJob(job) {
    if (delivered.has(job.key)) { drop(record => record.key === job.key); return 'delivered'; }
    const started = now();
    const schedule = down.has(job.conversationId) ? delays.slice(0, DOWN_RETRIES) : delays;
    for (let n = 0; ; n++) {
      // The binding is read again before every attempt: a bird rebound to another conversation is not this job's.
      if (!stillBound(job)) { drop(record => record.key === job.key); return 'skipped'; }
      if (delivered.has(job.key)) { drop(record => record.key === job.key); return 'delivered'; }
      let failure;
      const used = credentials(n > 0);
      // On record before the command runs: a bridge that stops now must not send this one again.
      if (!records.get(job.key)?.inFlight) put(job, { ...progress(job), inFlight: true }, { quiet: true });
      try {
        await attempt(job, used);
      } catch (err) {
        failure = describeFailure(err, { prompt: job.prompt, timeoutMs: attemptTimeoutMs });
        onFailure(job.conversationId, [err?.stderr, err?.stdout].filter(Boolean).join('\n'));
      }
      if (!failure) {
        delivered.add(job.key);
        down.delete(job.conversationId);
        // This message, and an earlier one to the same bird on the same thread that never arrived (it was sent again).
        drop(record => record.key === job.key || (record.state === 'failed' && record.recipient === job.recipient
          && record.thread && record.thread === job.thread && record.eventId < job.eventId));
        if (n > 0) log(`[agy-relay] delivered to ${job.recipient} (#${job.eventId}) on attempt ${n + 1}`);
        return 'delivered';
      }
      log(`[agy-relay] attempt ${n + 1}/${schedule.length + 1} failed for ${job.recipient} (#${job.eventId}): ${failure.reason}`);
      // Read the credentials from their source now. If the language server moved, the old address was the
      // fault: try the new one after the shortest delay. If it did not, wait the schedule, and no sooner
      // than the bridge's own LS reader will ask about this conversation again.
      let moved = false;
      try { const fresh = credentials(true); moved = fresh.lsAddress !== used.lsAddress || fresh.csrfToken !== used.csrfToken; } catch {}
      const wait = moved ? Math.min(schedule[n] ?? 0, delays[0] ?? 0) : Math.max(schedule[n] ?? 0, holdOffMs(job.conversationId) || 0);
      const outOfTime = now() - started + wait > deadlineMs;
      if (failure.ambiguous || failure.gone || n >= schedule.length || outOfTime) {
        down.add(job.conversationId);
        const tries = `${n + 1} attempt${n ? 's' : ''}`;
        put(job, { state: 'failed', attempts: n + 1, nextAt: null,
          reason: failure.ambiguous || failure.gone ? failure.reason : `${failure.reason} (${tries} in ${Math.max(1, Math.round((now() - started) / 1000))} s)` });
        return 'failed';
      }
      put(job, { state: 'retrying', attempts: n + 1, nextAt: iso(now() + wait), reason: failure.reason });
      await sleep(wait);
    }
  }

  /** Queue one message for one conversation. Resolves to 'delivered', 'failed' or 'skipped'; never rejects. */
  function deliver(job) {
    // Not delivered from this moment, for the board. With nothing queued ahead its attempt starts at once.
    if (!delivered.has(job.key)) put(job, { state: 'sending', attempts: 0, nextAt: null, reason: '', inFlight: !queues.has(job.conversationId) });
    const previous = queues.get(job.conversationId) || Promise.resolve();
    const next = previous.then(() => runJob(job)).catch(err => {
      log(`[agy-relay] relay of #${job.eventId} to ${job.recipient} broke:`, err?.message || err);
      put(job, { state: 'failed', attempts: 0, nextAt: null, reason: `Starling's relay failed: ${String(err?.message || err).slice(0, 200)}` });
      return 'failed';
    });
    queues.set(job.conversationId, next);
    void next.then(() => { if (queues.get(job.conversationId) === next) queues.delete(job.conversationId); });
    return next;
  }

  /** A bird that answers on the thread has the thread: an older undelivered message there is settled. */
  function noteMessage(ev) {
    if (!records.size || ev?.type !== 'message' || typeof ev.id !== 'number') return;
    const from = String(ev.data?.from || ev.instance || '');
    const thread = String(ev.data?.thread || '');
    if (!from || !thread) return;
    drop(record => record.state === 'failed' && record.recipient === from && record.thread === thread && record.eventId < ev.id);
  }

  /** Messages that have not arrived, oldest first: { key, eventId, recipient, from, thread, state: 'sending'|'retrying'|'failed', attempts, reason, firstAt, lastAt, nextAt }. */
  function list() {
    drop(record => now() - Date.parse(record.lastAt) > RECORD_TTL_MS);
    return [...records.values()].map(record => ({ ...record })).sort((a, b) => a.eventId - b.eventId);
  }

  /** Failed messages whose sender has not been told, each marked as told before it is returned. */
  function claimNotices() {
    const untold = [...records.values()].filter(record => record.state === 'failed' && !record.toldAt);
    if (!untold.length) return [];
    const at = iso(now());
    for (const record of untold) record.toldAt = at;
    save();
    return untold.map(record => ({ ...record }));
  }

  /**
   * After a restart: messages that had not arrived. One that was waiting (queued, or between two attempts),
   * is fresh and whose event is at hand is returned to be relayed again. One whose attempt was running when
   * the bridge stopped may have arrived, so it is not sent again; that one, an old one and an unknown one
   * become failures the sender is told about.
   */
  function pendingAfterRestart(events = []) {
    const byId = new Map(events.filter(ev => ev?.type === 'message' && typeof ev.id === 'number').map(ev => [ev.id, ev]));
    const resume = [];
    for (const record of [...records.values()]) {
      if (record.state === 'failed') continue;
      const ev = byId.get(record.eventId);
      if (!record.inFlight && ev && now() - Date.parse(record.firstAt) <= RELAY_RESUME_MS) {
        resume.push({ event: ev, recipient: record.recipient, key: record.key });
        continue;
      }
      put(record, { state: 'failed', attempts: record.attempts || 0, nextAt: null, reason: record.inFlight
        ? 'the bridge restarted while it was being sent, so Starling cannot tell whether the message arrived and did not send it again'
        : `${record.reason || 'it was not delivered'}; the bridge restarted before another attempt` }, { quiet: true });
    }
    return resume;
  }

  return { deliver, noteMessage, list, claimNotices, pendingAfterRestart };
}
