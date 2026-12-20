import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { whoKnows } from '../adapter/findings.mjs';

const FLIGHT_CLI = fileURLToPath(new URL('../git/flight.mjs', import.meta.url));
import { readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { antigravityAccountCapacity, antigravityCapacityError, createClaudeCapacityReader, createClaudeTranscriptCapacityReader, createCodexCapacityReader, modelTier, providerCapacityError, UNKNOWN_CAPACITY } from './swarm-capacity.mjs';
import { borrowedCapacity, createHarnessCapacityStore, groundedUntil, harnessKey, UNKNOWN_RESET_MS } from './harness-capacity.mjs';
import { claimEscalationNotices, claimOverdueOffers, claimTakeoverNotices, overdueOfferNotice, confirmedWorkers, createRequest, createSwarmScheduler, createWorkStore, changeRequest, ESCALATION_REASONS, handleOf, projectWork, PROVIDER_NAMES, reconcileBoardUtilization, reconcileStallHelp, reconcileTakeovers, reopenUndelivered, workCards, journalBoard, takeoverBoard } from './swarm-work.mjs';
import { applyUndelivered, approvalBlocks, approvalNotice, approvalUnable, createNoticeLedger, createWatchMemory, idleCapacity, idleSpellKey, idleNotice, lastLeadDispatch, failedLaunches, launchFailedNotice } from './work-watch.mjs';
import { auditEvalIntegrity } from './control-monitor.mjs';
import { saveSwarmEnd } from './swarm-end.mjs';
import { normalizeGoalKey } from './goal-epoch.mjs';
import { integrationLifecycle, projectIntegration } from './integrator.mjs';
import { callsRider, claimReviewNotices, projectReviews, reconcileReviews, reviewNoticesDue } from './swarm-review.mjs';
import { deliveredCards, idleEndReason, lastSignOfWork, leadNudge, mergeReports, outsideWork, readQuiet, reportsToLead } from './swarm-quiet.mjs';
import { withoutDelivered } from './stalls.mjs';

const slug = '[a-z0-9][a-z0-9-]{0,31}';
const threadPattern = /^[\w.:-]{1,64}$/;
const handlePattern = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const liveStates = new Set(['active', 'listening', 'launching', 'blocked']);
const epochOf = entry => JSON.stringify([entry.goal?.startedAt ?? null, entry.goal?.full ?? '']);
const fail = (error, fields = {}) => ({ ok: false, error, stopped: [], remaining: [], ...fields });

export function stopReportOrigin(entry, lead, events, target) {
  if (!handlePattern.test(target)) return null;
  if (threadPattern.test(lead?.originThread || '')) {
    const replyTo = /^\d+(?::[A-Z0-9]{4})?$/.test(lead.originReplyTo || '') ? lead.originReplyTo : undefined;
    return { target, thread: lead.originThread, replyTo };
  }
  const opened = events.find(event => event.type === 'message' && event.data?.intent === 'request'
    && handleOf(event.data.from) === target && !event.data.reply_to && !event.data.reply_to_local
    && (!entry.goal?.startedAt || Date.parse(event.ts) >= Date.parse(entry.goal.startedAt))
    && threadPattern.test(event.data.thread || ''));
  return { target, thread: opened?.data.thread || `${entry.id}-end`, replyTo: opened?.id };
}

/**
 * The work queue's send to one worker: check the worker against a fresh roster, then send. Every way out that
 * sent nothing is `{ rejected: true, error }`, which the scheduler retries on its next pass. R14 item 5: a roster
 * that could not be read used to throw, which the scheduler has to take for "may have been sent" and wait out.
 */
export function createWorkDispatch({ getRoster, loadNativeSessions, send, rosterCacheTtlMs = 30_000, now = () => Date.now() }) {
  let cachedRoster = null;
  let cachedAt = 0;
  return async message => {
    const worker = message.worker;
    // R8: a help request to the lead. The lead is no managed worker: it is addressed by its handle, as every notice to it is.
    if (!worker) return message.kind === 'ask' && message.canDispatch() ? send(message) : { rejected: true, error: 'No worker to dispatch to' };
    if (worker.provider === 'antigravity') {
      const binding = loadNativeSessions()[worker.target];
      if (binding?.conversationId !== worker.sessionId || binding.relayIncoming !== true) {
        return { rejected: true, error: 'Native worker binding changed before dispatch' };
      }
    } else {
      let rows;
      try {
        rows = await getRoster(true);
        if (Array.isArray(rows)) { cachedRoster = rows; cachedAt = now(); }
      } catch (firstErr) {
        try {
          rows = await getRoster(true);
          if (Array.isArray(rows)) { cachedRoster = rows; cachedAt = now(); }
        } catch (err) {
          if (cachedRoster && (now() - cachedAt) <= rosterCacheTtlMs) {
            rows = cachedRoster;
          } else {
            // `transient`: this says nothing about the worker, so it does not count against it (ASK_UNSENT_LIMIT).
            return { rejected: true, transient: true, error: `Roster could not be read before dispatch: ${String(err?.message || firstErr?.message || err)}` };
          }
        }
      }
      if (!rows.some(row => row.name === worker.target && row.session_id === worker.sessionId && (message.kind === 'handoff'
        ? ['active', 'listening', 'blocked', 'launching'].includes(row.status)
        // R8: a busy bird is asked for a subagent while it works; the message waits in its inbox.
        : message.kind === 'ask' ? ['active', 'listening'].includes(row.status)
          : row.status === 'listening' && !row.unread_count))) {
        return { rejected: true, error: 'Worker became busy or changed sessions before dispatch' };
      }
    }
    if (!message.canDispatch()) return { rejected: true, error: 'Swarm changed before dispatch' };
    return send(message);
  };
}

export function createOrchestration({ runtimeDir, getSnapshot, getRegistry, getOtherSwarms = null, dispatch, kill, report, remindIntegrator, notify = remindIntegrator, nudgeLead = notify, getNativeStatus, refresh,
  deliveries = () => [], claimDeliveryNotices = () => [], ackNotice = () => {}, releaseNotice = () => {} }) {
  const codex = createCodexCapacityReader();
  const claudeTranscript = createClaudeTranscriptCapacityReader();
  const claude = createClaudeCapacityReader(join(runtimeDir, 'claude-limits'));
  // R14: what those readers found, kept per harness account on this machine (runtime/harness-capacity.json).
  const harnessFacts = createHarnessCapacityStore(runtimeDir);
  const leadAccountsFile = join(runtimeDir, 'claude-lead-accounts.json');
  let leadAccounts = { mtimeMs: -1, map: {} };
  const leadAccount = handle => {
    try {
      const { mtimeMs } = statSync(leadAccountsFile);
      if (mtimeMs !== leadAccounts.mtimeMs) leadAccounts = { mtimeMs, map: JSON.parse(readFileSync(leadAccountsFile, 'utf8')) || {} };
    } catch { leadAccounts = { mtimeMs: -1, map: {} }; }
    return Object.hasOwn(leadAccounts.map, handle) ? leadAccounts.map[handle]?.account : null;
  };
  const store = createWorkStore(runtimeDir);
  const told = createNoticeLedger(runtimeDir);
  const memory = createWatchMemory(runtimeDir);
  const schedule = createSwarmScheduler({ store, send: dispatch, refresh });
  const stopping = new Set();
  const paused = new Map();
  const quotaFailures = new Map();
  const stopReceipts = new Map();
  let pendingWork = false;
  // M1 "whom do I ask?" for the Inspector: git flight's attributions, refreshed at most once a minute
  // in a child process (about a second of git on a real repo), never on the frame's event loop. The
  // frame uses the last good list; a hung git is killed at the deadline.
  const flight = { at: 0, commits: [], running: false };
  function flightNow() {
    if (!flight.running && Date.now() - flight.at > 60_000) {
      flight.running = true;
      execFile(process.execPath, [FLIGHT_CLI, 'commits', '--json', '--root', join(runtimeDir, '..')], {
        timeout: 20_000, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat' },
      }, (err, stdout) => {
        flight.running = false;
        flight.at = Date.now();
        if (err) return console.error('[starling-who] git flight unavailable:', String(err.message).split('\n')[0]);
        try { flight.commits = JSON.parse(stdout).commits || []; refresh?.(); }
        catch (parseErr) { console.error('[starling-who] git flight output unreadable:', parseErr.message); }
      });
    }
    return flight.commits;
  }
  function readStopReceipt(id) {
    if (!stopReceipts.has(id)) {
      try {
        stopReceipts.set(id, JSON.parse(readFileSync(join(runtimeDir, `${id}-stop-report.json`), 'utf8')));
      } catch (err) {
        if (err.code !== 'ENOENT') console.error('[starling-stop]', err.message);
        stopReceipts.set(id, null);
      }
    }
    return stopReceipts.get(id);
  }

  function context(entry, descriptors = [], snapshot = {}) {
    const desc = (snapshot.descriptors || descriptors).find(row => row.id === entry.id);
    const registry = getRegistry().swarms?.[entry.id];
    const roster = desc?.roster ?? snapshot.rawRoster ?? [];
    const bindings = desc?.sessions ?? snapshot.rawSessions ?? {};
    const lead = registry?.lead || desc?.explicitLead || null;
    return { desc, registry, lead, roster, workers: confirmedWorkers({ swarm: entry, roster, bindings, lead }) };
  }

  function canRun(entry) {
    return !entry.ended && entry.stage?.lifecycle?.state !== 'ended' && !stopping.has(entry.id)
      && paused.get(entry.id) !== epochOf(entry) && readStopReceipt(entry.id)?.epoch !== epochOf(entry);
  }

  function observeQuotaFailure(conversationId, message) {
    const capacity = providerCapacityError('antigravity', message);
    if (capacity.state !== 'exhausted') return;
    if (quotaFailures.size >= 256 && !quotaFailures.has(conversationId)) quotaFailures.delete(quotaFailures.keys().next().value);
    quotaFailures.set(conversationId, { capacity: { ...capacity, observedAt: new Date().toISOString() }, at: Date.now() });
    refresh();
  }

  function fillCapacities(entry, desc) {
    const providerBySession = new Map((desc?.roster || []).map(row => [row.session_id, row]));
    const nativeIds = new Set(Object.values(desc?.sessions || {}).map(binding => binding.conversationId));
    const byId = new Map();
    // R14: per bird, what its own evidence says (`capacity`), which account that is evidence about (`key`), and
    // when its latest turn ended without the limit error (`clean`), if it did.
    const readings = (entry.stage.agents || []).map(agent => {
      const row = providerBySession.get(agent.sessionId);
      let capacity = UNKNOWN_CAPACITY;
      let runningAt = null;
      if (nativeIds.has(agent.sessionId)) {
        const native = getNativeStatus(agent.sessionId);
        // A conversation that is generating now: the account answers (the rule that already frees this bird below).
        if (native?.conv?.state?.runState === 'RUN_STATE_RUNNING' && Number.isFinite(native.at)) runningAt = new Date(native.at).toISOString();
        const observedFailure = quotaFailures.get(agent.sessionId);
        const trajectory = native?.trajectoryCapacity;
        capacity = trajectory?.state === 'exhausted' && (!trajectory.resetsAt || Date.parse(trajectory.resetsAt) > Date.now())
          ? trajectory : antigravityCapacityError(native?.conv);
        if (capacity.state !== 'exhausted' && observedFailure) {
          if (native?.conv?.state?.runState === 'RUN_STATE_RUNNING' && native.at > observedFailure.at) {
            quotaFailures.delete(agent.sessionId);
          } else {
            capacity = observedFailure.capacity;
          }
        }
        if (capacity.resetsAt && Date.parse(capacity.resetsAt) <= Date.now()) {
          quotaFailures.delete(agent.sessionId);
          capacity = UNKNOWN_CAPACITY;
        }
        // The account's live quota outranks an old quota error in a conversation's history; only a quota
        // failure seen after that reading keeps the bird grounded.
        const live = native?.accountQuota;
        if (live && Date.now() - live.at < 5 * 60 * 1000 && !(observedFailure && observedFailure.at > live.at && capacity.state === 'exhausted')) {
          capacity = antigravityAccountCapacity(live);
        }
      } else if (row?.tool === 'codex') {
        capacity = codex(row.transcript_path);
      } else if (row?.tool === 'claude') {
        capacity = claude(row.session_id);
        // The status line can be missing or older than the turn that hit the limit: the transcript's own
        // usage-limit record then says what the status line has not said yet.
        const refused = capacity.state === 'exhausted' ? UNKNOWN_CAPACITY : claudeTranscript(row.transcript_path);
        if (refused.state === 'exhausted' && !(Date.parse(capacity.observedAt) >= Date.parse(refused.observedAt))) capacity = refused;
        // No record of its own and no stated reason (a bird started before limits were recorded): the
        // account's freshest reading, when this machine has shown only one account.
        if (capacity.state === 'unknown' && !capacity.reason) {
          const account = claude.soleAccount();
          if (account) capacity = claude.forAccount(account);
        }
      }
      if (capacity.state === 'unknown' && !nativeIds.has(agent.sessionId) && /claude/i.test(agent.provider || agent.harness || '')) {
        const account = leadAccount(handleOf(agent.id));
        if (account) capacity = claude.forAccount(account);
      }
      const harness = nativeIds.has(agent.sessionId) ? 'antigravity' : row?.tool;
      let account = null;
      let clean = null;
      const later = (a, b) => (Number.isFinite(Date.parse(b)) && !(Date.parse(a) >= Date.parse(b)) ? b : a);
      if (harness === 'codex') {
        const turn = codex.lastTurn(row.transcript_path);
        if (turn && !turn.limited) clean = turn.at;
      } else if (harness === 'claude') {
        // An API-key session has no subscription limit, its own or anybody's, whatever login folder it runs in.
        account = capacity.reason ? null : claude.accountOf(row.session_id) || claude.soleAccount() || leadAccount(handleOf(agent.id));
        const turn = claudeTranscript.lastTurn(row.transcript_path);
        if (turn && !turn.limited) clean = turn.at;
        if (capacity.state === 'available') clean = later(clean, capacity.observedAt);
      } else if (harness === 'antigravity') {
        clean = later(runningAt, capacity.state === 'available' ? capacity.observedAt : null);
      }
      // An error that gave no reset time grounds for a stated default, then the bird may be tried again.
      if (capacity.state === 'exhausted' && !capacity.resetsAt && Number.isFinite(Date.parse(capacity.observedAt))) {
        capacity = Date.now() - Date.parse(capacity.observedAt) >= UNKNOWN_RESET_MS ? UNKNOWN_CAPACITY
          : { ...capacity, resetUnknown: true, heldUntil: groundedUntil({ state: 'exhausted', observedAt: capacity.observedAt }) };
      }
      return { agent, row, harness, key: harnessKey(harness, account), account, capacity, clean };
    });
    for (const { agent, harness, key, account, capacity } of readings) {
      if (key && capacity.state === 'exhausted') {
        harnessFacts.observe(key, { harness, account, resetsAt: capacity.resetsAt, source: capacity.source, observedAt: capacity.observedAt,
          bird: handleOf(agent.id), swarm: entry.id });
      }
    }
    for (const { agent, harness, key, clean } of readings) {
      if (key && clean) harnessFacts.succeeded(key, { at: clean, bird: handleOf(agent.id), harness });
    }
    entry.stage.agents = readings.map(({ agent, harness, key, capacity: own }) => {
      // A bird with no evidence of its own is as far along as its account: a new Codex bird has an empty
      // transcript and read "unknown" until its own first turn failed (founder report, 2026-12-06 22:13Z).
      // (A bird whose own turn ended clean after the error has already dropped the record, just above.)
      const fact = own.state === 'exhausted' ? null : harnessFacts.get(key);
      const capacity = fact ? borrowedCapacity(fact) : own;
      const tier = modelTier(agent.model);
      // Out of capacity is a state of its own, whatever the harness last reported (a Codex bird that hit its
      // limit can still read Working): the bird is blocked, and the detail says on what.
      // R14 item 6: not a bird whose launch failed. It never ran; it keeps saying that, and why.
      const fields = {
        capacity, ...(tier ? { modelTier: tier } : {}),
        ...(capacity.state === 'exhausted' && PROVIDER_NAMES[harness] && agent.rawState !== 'launch_failed'
          ? { state: 'blocked', stateDetail: `Out of ${PROVIDER_NAMES[harness]} capacity` } : {}),
      };
      byId.set(agent.id, fields);
      return { ...agent, ...fields };
    });
    entry.model.agents = (entry.model.agents || []).map(agent => ({ ...agent, ...(byId.get(agent.id) || { capacity: UNKNOWN_CAPACITY }) }));
    if (Array.isArray(entry.stage.stalls)) {
      entry.stage.stalls = entry.stage.stalls.filter(stall => stall.kind !== 'bird' || byId.get(stall.agentId)?.capacity?.state !== 'exhausted');
    }
  }

  async function sendIntegrationReminder(entry, desc) {
    const { handle, key } = entry.stage.integrator;
    const agent = entry.stage.agents.find(agent => handleOf(agent.id) === handle);
    const row = desc?.roster?.find(row => handleOf(row.base_name || row.name) === handle && liveStates.has(row.status)
      && (row.tag === entry.id || (row.session_id && row.session_id === agent?.sessionId)));
    const binding = desc?.sessions?.[handle];
    const nativeTarget = binding?.swarm === entry.id && binding.relayIncoming === true ? handle : null;
    const target = row?.name || nativeTarget;
    if (!target) return;

    const thread = `${entry.id}-integrate`;
    const body = `The task cards are verified. Run the combined acceptance check against the room’s Finished means on the final artifacts. For interface changes, run the original callers unchanged as well as the new behavior. Identify any substitutes or checks you could not run. If a check fails, return the smallest example to its owner and retest before closing. Record the passing check and result with ./starling work integrate --swarm ${entry.id} -- "<check and result>".`;
    const marker = store.mutate(items => {
      if (items.some(item => item.type === 'integration-reminder' && item.swarm === entry.id && item.integrationKey === key)) return;
      const item = createRequest({ swarm: entry.id, startedAt: entry.goal?.startedAt ?? null,
        requestedBy: handle, thread, body, type: 'integration-reminder' });
      Object.assign(item, { state: 'done', completedAt: new Date().toISOString(), integrationKey: key });
      items.push(item);
      return item;
    });
    if (marker) await remindIntegrator({ target, sender: 'starling-integration', intent: 'inform', thread, body });
  }

  // What Starling tells the lead about its swarm (a takeover, an offer that reached nobody, a bird on a
  // prompt, free birds, birds that wait) goes through `nudgeLead`: the lead's hcom inbox, and where the bridge
  // is switched to it, the lead's own Antigravity conversation (bridge/lead-notice.mjs). Two kinds stay on
  // plain `notify`: a notice to a bird, and "#id did not reach @x". The second must: if a notice to the lead
  // could not be written into its conversation, saying so through that same conversation would fail again,
  // and each failure would make the next notice.
  const tellLead = nudgeLead || notify;

  // Help Board is strictly agent-to-agent: humans do not decide items on the board while swarms run.
  // Worker escalations route directly to @<leadHandle>; self-escalations posted by @<leadHandle> itself
  // notify the lead to decide within goal rails (or ask in its native main session) and close cleanly.
  async function tellLeadOfEscalations(entry, leadHandle) {
    let closedSelf = false;
    for (const item of claimEscalationNotices(store, entry)) {
      if (handleOf(item.requestedBy) === leadHandle) {
        store.mutate(all => {
          const rec = all.find(r => r.id === item.id);
          if (!rec || rec.state === 'done') return;
          rec.state = 'done';
          rec.completedAt = new Date().toISOString();
          rec.autoClosedSelfEscalation = true;
          return rec;
        });
        closedSelf = true;
        await notify({
          target: leadHandle,
          sender: 'starling-work',
          intent: 'inform',
          thread: item.thread,
          body: [
            `[HELP BOARD IS AGENT-ONLY] You (@${leadHandle}) posted escalation "${item.title}" to the Help Board, and humans do NOT monitor or click board decisions while a swarm is running.`,
            `As Swarm Lead, resolve operational decisions autonomously within goal rails and dispatch workers directly — or if genuine user input is required, ask the user in your native main chat thread where the swarm was started. (Closed self-escalation ${item.id} from the board.)`,
          ].join('\n'),
        }).catch(err => console.error('[starling-work] self-escalation notice to lead failed:', err.message));
        continue;
      }
      const tag = item.reason === 'impossible' ? 'IMPOSSIBLE TASK'
        : item.reason === 'integrity' ? 'INTEGRITY WHISTLEBLOW'
        : 'LEAD DECISION';
      await notify({
        target: leadHandle,
        sender: 'starling-work',
        intent: 'request',
        thread: item.thread,
        body: [
          `[${tag} FOR @${leadHandle}] @${item.requestedBy} escalated on #${item.thread}:`,
          item.body,
          `Humans do NOT decide items on the Help Board while a swarm is running. Decide this as Swarm Lead within goal rails (or ask the user in your native main chat thread if strictly required), reply to @${item.requestedBy} on #${item.thread}, and close with: ./starling work done ${item.id} --swarm ${entry.id} --as ${leadHandle}`,
        ].join('\n'),
      }).catch(err => console.error('[starling-work] escalation delivery to lead failed:', err.message));
    }
    if (closedSelf) refresh();
  }

  // One message per takeover, on the card's thread. The journal is marked before the send, so a crash or
  // an ambiguous delivery never tells the lead twice; a failed send is logged, and the board still shows it.
  async function tellLeadOfTakeovers(entry, leadHandle) {
    for (const item of claimTakeoverNotices(store, entry)) {
      const { handle, provider, until, card, cause, reason } = item.takeover;
      const first = cause === 'undelivered' ? `Work offered: the assignment for "${card}" never reached @${handle} (${reason || 'delivery failed'}).`
        : cause === 'approval' ? `Work offered: @${handle} still waits on a permission prompt nobody answered (${reason || 'no detail'}).`
        : `Work moved: @${handle} ran out of ${PROVIDER_NAMES[provider] || 'harness'} capacity${until ? ` and cannot work until ${until}` : ''}.`;
      const notOn = cause !== 'approval' && PROVIDER_NAMES[provider] ? ` that is not on ${PROVIDER_NAMES[provider]}` : '';
      await tellLead({
        target: leadHandle, sender: 'starling-work', intent: 'inform', thread: item.thread,
        body: [
          first,
          `Its card "${card}" was dispatched directly, not through the work queue, so Starling opened takeover request ${item.id} for the next free bird${notOn}. Nothing @${handle} did was closed.`,
          'The takeover carries the original assignment where the bridge still has it. If no such bird is free it waits in the queue: assign it yourself if it cannot wait.',
        ].join('\n'),
      }).catch(err => console.error('[starling-work] takeover notice to the lead failed:', err.message));
    }
  }

  // R4: what a settled review still owes a bird: a REJECT that did not reach the card's owner, or the
  // merge command for an accepted head that is not in main. One message each, on the card's thread; the
  // journal is marked before the send, so a crash or an ambiguous delivery never tells twice.
  async function tellOfReviews(entry, desc, leadHandle) {
    const name = handle => desc?.roster?.find(row => handleOf(row.base_name || row.name) === handle && liveStates.has(row.status))?.name || handle;
    const notices = claimReviewNotices(store, entry, { events: desc?.events || [], integrator: entry.stage.integrator?.handle, lead: leadHandle });
    for (const notice of notices) {
      if (!handlePattern.test(notice.target)) continue;
      await notify({ target: name(notice.target), sender: 'starling-work', intent: 'inform', thread: notice.thread, body: notice.body })
        .catch(err => console.error(`[starling-work] review notice (${notice.kind}) to @${notice.target} failed:`, err.message));
    }
  }

  // R14 item 5: a help or takeover request that has reached no bird a minute after it was opened. One message.
  async function tellLeadOfOverdueOffers(entry, leadHandle) {
    for (const item of claimOverdueOffers(store, entry)) {
      await tellLead({ target: leadHandle, sender: 'starling-work', intent: 'inform', thread: item.thread || `${entry.id}-help`,
        body: overdueOfferNotice(item, { lead: leadHandle }) })
        .catch(err => console.error('[starling-work] could not tell the lead that an offer reached nobody:', err.message));
    }
  }

  // R7: the sender of a message that could not be delivered hears it once, as a reply on the same thread.
  // A message Starling itself sent, or one from outside the roster, goes to the lead of the recipient's swarm.
  async function tellSendersOfUndelivered(swarms, descriptors) {
    const registry = getRegistry().swarms || {};
    const rows = descriptors.flatMap(desc => desc.roster || []).filter(row => liveStates.has(row.status));
    for (const record of claimDeliveryNotices()) {
      const entry = swarms.find(swarm => (swarm.stage?.agents || []).some(agent => agent.sessionId === record.conversationId));
      const desc = descriptors.find(row => row.id === entry?.id);
      const lead = handleOf(registry[entry?.id]?.lead?.handle || desc?.explicitLead?.handle || entry?.lead?.agentId);
      // The lead may not be in the roster (a CLI or Antigravity lead): its own handle is still where it reads.
      const senderRow = rows.find(row => [row.name, row.base_name].includes(record.from)) || null;
      const sender = senderRow?.name
        || (handlePattern.test(lead) && handleOf(record.from) === lead ? lead : null);
      const target = sender || (handlePattern.test(lead) ? lead : null);
      const expectedTargets = new Set([
        handleOf(target),
        ...(senderRow ? [handleOf(senderRow.name), handleOf(senderRow.base_name)] : []),
      ].filter(Boolean));
      // `uncertain`: the send got no answer and the conversation did not settle it. The bird may have the
      // message, so the sender is not told to send it again or to give the work away.
      // Starling's own notice to the lead, which the bridge also writes into the lead's conversation where it
      // is switched to (bridge/lead-notice.mjs): there is nothing to re-send and no bird to assign.
      const ownNotice = !sender && handlePattern.test(lead) && handleOf(record.recipient) === lead && handleOf(record.from) === 'starling-work';
      const body = ownNotice
        ? `Starling's notice #${record.eventId} ${record.uncertain ? 'may not have been' : 'could not be'} written into your conversation: ${record.reason}. It is in this inbox${threadPattern.test(record.thread) ? `, on #${record.thread}` : ''}.`
        : (record.uncertain
          ? `#${record.eventId} may not have reached @${record.recipient}: ${record.reason}. Ask @${record.recipient} whether it has it before you send it again or assign another bird.`
          : `#${record.eventId} did not reach @${record.recipient}: ${record.reason}. Re-send or assign another bird.`)
          + (sender ? '' : ` (It was sent by ${record.from || 'an unknown sender'}.)`);
      if (!target || !notify) { console.error(`[starling-work] nobody to tell: ${body}`); continue; }
      try {
        const result = await notify({ target, sender: 'starling-work', intent: 'inform', replyTo: record.eventId,
          thread: threadPattern.test(record.thread) ? record.thread : `${entry?.id || 'starling'}-delivery`, body });
        const deliveredList = Array.isArray(result?.delivered_to) ? result.delivered_to : null;
        const matchesTarget = d => typeof d === 'string' && expectedTargets.has(handleOf(d));
        const delivered = Boolean(
          result && typeof result === 'object' &&
          result.rejected !== true && result.ok !== false &&
          deliveredList && deliveredList.some(matchesTarget)
        );
        if (!delivered) {
          releaseNotice(record.key);
          console.error(`[starling-work] could not tell @${target} that #${record.eventId} was not delivered:`, result?.error || (deliveredList ? `not in delivered_to (${deliveredList.join(',') || 'empty'})` : 'rejected'));
        } else {
          ackNotice(record.key);
        }
      } catch (err) {
        releaseNotice(record.key);
        console.error(`[starling-work] could not tell @${target} that #${record.eventId} was not delivered:`, err.message);
      }
    }
  }

  // R7: a bird waiting on a permission prompt cannot go on by itself. The lead hears it once per prompt.
  async function tellLeadOfApprovals(entry, leadHandle, blocks) {
    for (const block of blocks) {
      if (!told.claim(`approval:${block.key}`)) continue;
      const card = journalBoard(entry.stage.board || []).find(item => !item.workType && item.thread && (item.ownerId === block.agentId || item.awaitingId === block.agentId));
      await tellLead({ target: leadHandle, sender: 'starling-work', intent: 'inform', thread: card?.thread || `${entry.id}-approval`,
        body: approvalNotice(block, entry) })
        .catch(err => console.error(`[starling-work] could not tell the lead that @${block.handle} waits on a prompt:`, err.message));
    }
  }

  // R14 item 6: a bird whose launch failed never ran. The lead hears it once per launch.
  async function tellLeadOfFailedLaunches(entry, leadHandle, failures) {
    for (const failure of failures) {
      if (!told.claim(`launch:${failure.key}`)) continue;
      await tellLead({ target: leadHandle, sender: 'starling-work', intent: 'inform', thread: `${entry.id}-launch`,
        body: launchFailedNotice(failure, { ...entry, stage: { ...entry.stage, board: journalBoard(entry.stage.board || []) } }) })
        .catch(err => console.error(`[starling-work] could not tell the lead that @${failure.handle} did not start:`, err.message));
    }
  }

  // R7: free birds while work waits, said once per quiet spell of the lead.
  async function tellLeadOfIdle(entry, leadHandle, idle) {
    if (!told.claim(`idle:${entry.id}:${entry.goal?.startedAt ?? ''}:${idle.key}`)) return;
    await tellLead({ target: leadHandle, sender: 'starling-work', intent: 'inform', thread: `${entry.id}-idle`, body: idleNotice(idle, entry) })
      .catch(err => console.error('[starling-work] could not tell the lead about idle birds:', err.message));
  }

  // R10: every bird has reported and the lead has not answered. The lead hears it once per spell, through
  // `nudgeLead` (the lead's hcom inbox; the bridge may also put it into an Antigravity lead's conversation).
  // The claim is written before the send, so a crash or an ambiguous delivery never tells the lead twice.
  // What the board says of it is written after: "told in its inbox" once the send succeeded, "told in its
  // conversation" once the relay says it arrived, and that it could not be sent when the send failed.
  async function tellLeadBirdsWait(entry, leadHandle, quiet, key, idleKey = null) {
    if (!told.claim(key)) return;
    if (idleKey) told.claim(idleKey);
    try {
      const receipt = await nudgeLead({ target: leadHandle, sender: 'starling-work', intent: 'inform', thread: `${entry.id}-lead`, body: leadNudge(quiet, entry) });
      told.mark(`${key}:inbox`);
      if (typeof receipt?.relay?.then === 'function') {
        receipt.relay.then(state => { if (state === 'delivered') { told.mark(`${key}:conversation`); refresh?.(); } })
          .catch(err => console.error('[starling-quiet] the notice did not reach the lead\'s conversation:', err.message));
      }
    } catch (err) {
      told.mark(`${key}:failed`);
      console.error('[starling-quiet] could not tell the lead that its birds wait:', err.message);
    }
    refresh?.();
  }

  function project(swarms, descriptors, isCurrent) {
    let undelivered = [];
    try { undelivered = deliveries(); } catch (err) { console.error('[starling-work] undelivered records unavailable:', err.message); }
    if (isCurrent() && undelivered.some(record => record.state === 'failed' && !record.toldAt)) {
      queueMicrotask(() => tellSendersOfUndelivered(swarms, descriptors)
        .catch(err => console.error('[starling-work] could not report undelivered messages:', err.message)));
    }
    let requests;
    try {
      requests = store.load();
    } catch (err) {
      console.error('[starling-work] journal unavailable:', err.message);
      requests = [];
    }
    pendingWork = false;
    const byId = new Map(descriptors.map(desc => [desc.id, desc]));
    const registry = getRegistry().swarms || {};
    // R10: every swarm's window, read only when a quiet swarm needs it (a bird spawned under another
    // swarm's tag posts in that swarm's window), and the newest event id of the frame.
    let everyEvent = null;
    const allEvents = () => (everyEvent ??= descriptors.flatMap(desc => desc.events || []));
    const newestEventId = () => allEvents().reduce((max, ev) => (Number(ev?.id) > max ? Number(ev.id) : max), 0);
    for (const entry of swarms) {
      const desc = byId.get(entry.id);
      // A frame object projected again holds the board this function wrote: read the journal's cards (R14 item 3).
      if (entry.stage?.board) entry.stage.board = journalBoard(entry.stage.board);
      fillCapacities(entry, desc);
      const workers = confirmedWorkers({
        swarm: entry, roster: desc?.roster || [], bindings: desc?.sessions,
        lead: registry[entry.id]?.lead || desc?.explicitLead,
      });
      let runnable = canRun(entry);
      const leadHandle = handleOf(registry[entry.id]?.lead?.handle || desc?.explicitLead?.handle || entry.lead?.agentId);
      // R7: what keeps assigned work from being done besides capacity (bridge/work-watch.mjs).
      let unable = new Map();
      let prompts = [];
      try {
        unable = applyUndelivered(entry, undelivered);
        if (runnable) {
          prompts = approvalBlocks(entry, { roster: desc?.roster || [], events: desc?.events || [], lead: leadHandle,
            remembered: sessionId => memory.get(`prompt:${sessionId}`) });
          // What each standing prompt asked is kept for when its status event leaves the window, and dropped
          // when the roster says that bird no longer waits on a prompt.
          for (const block of prompts) {
            if (block.eventId !== null) memory.set(`prompt:${block.sessionId}`, { eventId: block.eventId, since: block.since, tool: block.tool, detail: block.detail });
          }
          const waiting = new Set(prompts.map(block => block.sessionId));
          for (const row of desc?.roster || []) {
            if (row?.session_id && !waiting.has(row.session_id) && !(row.status === 'blocked' && row.status_context === 'approval')) memory.delete(`prompt:${row.session_id}`);
          }
        }
        for (const [agentId, reason] of approvalUnable(prompts)) if (!unable.has(agentId)) unable.set(agentId, reason);
      } catch (err) { console.error('[starling-work] could not read delivery and approval state:', err.message); }
      // R10: a swarm nobody works on, with nothing in flight, reads as idle, as "Finished?" or as waiting
      // for the rider; never as stalled (bridge/swarm-quiet.mjs). The time of the last sign of work is kept
      // in the watch memory: it leaves the event window long before a long quiet spell ends.
      let quiet = null;
      // Doing cards their owner has delivered: that bird is not blamed for them and not asked to resume them.
      let delivered = new Map();
      let nudgeKey = null;
      const quietKey = `quiet:${entry.id}:${entry.goal?.startedAt ?? ''}`;
      if (runnable) {
        try {
          const board = entry.stage.board || [];
          const members = [...new Set([...(entry.stage.agents || []).map(agent => handleOf(agent.id)), ...(registry[entry.id]?.handles || []).map(handleOf)])];
          const scope = { board, agents: entry.stage.agents || [], lead: leadHandle, members, swarm: entry.id };
          const sign = lastSignOfWork({ ...scope, events: desc?.events || [] });
          const before = memory.get(quietKey);
          const known = [sign, Number(before?.since)].filter(Number.isFinite);
          delivered = deliveredCards({ ...scope, events: desc?.events || [], requests });
          // What the birds sent the lead since it last wrote in the swarm. The lead's last post is kept once
          // seen, and so are the reports of this quiet spell: both leave the window long before it ends.
          const postKey = `leadpost:${entry.id}:${entry.goal?.startedAt ?? ''}`;
          const fresh = reportsToLead({ ...scope, events: desc?.events || [], after: Number(memory.get(postKey)?.id) || 0 });
          if (fresh.after) memory.set(postKey, { id: fresh.after });
          const reports = mergeReports(fresh, before?.reports);
          // hcom's own count for the lead's inbox, where the roster has it: "unread" is said only if it covers them.
          const leadRow = (desc?.roster || []).find(row => handleOf(row.base_name || row.name) === leadHandle);
          const unread = reports.ids.length > 0 && Number(leadRow?.unread_count) >= reports.ids.length;
          nudgeKey = `leadwait:${entry.id}:${entry.goal?.startedAt ?? ''}:${reports.after}`;
          const markedAt = what => { const at = Date.parse(told.at(`${nudgeKey}:${what}`) || ''); return Number.isFinite(at) ? at : null; };
          const nudge = { claimed: told.has(nudgeKey), inbox: markedAt('inbox'), conversation: markedAt('conversation'), failed: markedAt('failed') };
          const reading = { entry, requests, lead: leadHandle, workers, unable, since: known.length ? Math.max(...known) : null,
            delivered, reports: { ...reports, unread }, nudge };
          quiet = readQuiet(reading);
          if (quiet?.left.neverStarted) {
            const otherSwarms = typeof getOtherSwarms === 'function' ? getOtherSwarms(entry.id, descriptors, swarms) : null;
            const outside = outsideWork({ board, members, lead: leadHandle, events: allEvents(), goalStartedAt: entry.goal?.startedAt, swarm: entry.id, otherSwarms });
            if (outside.size) quiet = readQuiet({ ...reading, outside });
          }
          if (quiet) memory.set(quietKey, { since: Date.parse(quiet.since), ...(reports.ids.length ? { reports } : {}) });
          else memory.delete(quietKey);
        } catch (err) { console.error('[starling-quiet] could not read the quiet state:', err.message); quiet = null; }
      }
      const { endDue: quietEndDue = false, nudgeDue: leadNudgeDue = false, ...quietView } = quiet || {};
      entry.stage.quiet = quiet ? quietView : null;
      // Nobody works and nothing is in flight: a blocked or idle bird is not a stall there, and the stall
      // help it would open is work no one needs. While the swarm works, a bird is still not blamed for a
      // card it has delivered.
      if (quiet) entry.stage.stalls = [];
      else if (delivered.size && Array.isArray(entry.stage.stalls)) {
        entry.stage.stalls = withoutDelivered(entry.stage.stalls, { board: entry.stage.board || [], delivered });
      }
      const finishing = quiet?.state === 'finished';
      if (finishing && quietEndDue && isCurrent()) {
        // The swarm ends by itself: one record, no message to anyone. The next frame settles its board and
        // lists the birds tied to the goal (bridge/swarm-end.mjs); a post or a working bird reopens it.
        try {
          saveSwarmEnd(runtimeDir, {
            swarm: entry.id, goalKey: normalizeGoalKey(entry.goal?.full), goalStartedAt: entry.goal?.startedAt,
            goalGen: entry.stage?.lifecycle?.goalGen || 0, endedAt: new Date().toISOString(), endedBy: null,
            reason: idleEndReason(quiet), source: 'idle', eventId: null, eventFence: newestEventId(),
            quietSince: quiet.since, left: quiet.left,
            label: entry.label, directory: entry.directory, goal: entry.goal?.full, board: null,
          });
          memory.delete(quietKey);
          console.error(`[starling-quiet] swarm ${entry.id} ended by itself: ${idleEndReason(quiet)}`);
          // It has ended: this frame starts nothing more for it, not even the notice that was still due.
          runnable = false;
          refresh?.();
        } catch (err) { console.error('[starling-quiet] could not record the idle end:', err.message); }
      }
      if (runnable && isCurrent()) {
        try { requests = reconcileStallHelp(store, entry, requests, { events: desc?.events || [], unable }); }
        catch (err) { console.error('[starling-work] could not update stall help:', err.message); }
        try {
          // Only what certainly did not arrive is requeued: a message that may have arrived may be being worked on.
          const lost = new Set(undelivered.filter(record => record.state === 'failed' && !record.uncertain && record.from === 'starling-work').map(record => record.eventId));
          if (reopenUndelivered(store, entry, lost)) requests = store.load();
        } catch (err) { console.error('[starling-work] could not requeue undelivered work:', err.message); }
        // R4: reviews are reconciled before takeovers. A verdict owed by a bird that ran out of capacity
        // goes back to the review queue for another judge; a takeover is only for work a bird owns.
        // This keeps the review items in line with the board also while the swarm reads "Finished?":
        // nothing is handed out then (the schedule below does not run), a verdict that arrives still closes its item.
        try { requests = reconcileReviews(store, entry, requests, { workers, events: desc?.events || [], lead: leadHandle }); }
        catch (err) { console.error('[starling-work] could not update reviews:', err.message); }
        // R10: while a swarm reads "Finished?", Starling opens no takeover and hands out no board work for it.
        if (!finishing) {
          try { requests = reconcileTakeovers(store, entry, requests, { workers, events: desc?.events || [], lead: leadHandle, unable }); }
          catch (err) { console.error('[starling-work] could not update takeovers:', err.message); }
          // Reviews are R4's (reconcileReviews above): the utilization pass leaves waiting cards to it, so no card is offered to two judges.
          try { requests = reconcileBoardUtilization(store, entry, requests, { workers, events: desc?.events || [], lead: leadHandle, reviews: false, delivered }); }
          catch (err) { console.error('[starling-work] could not update board utilization:', err.message); }
        }
        const untold = prompts.filter(block => block.noticeDue && !told.has(`approval:${block.key}`));
        if (notify && handlePattern.test(leadHandle) && untold.length) {
          queueMicrotask(() => {
            if (canRun(entry) && isCurrent()) tellLeadOfApprovals(entry, leadHandle, untold)
              .catch(err => console.error('[starling-work] could not report a waiting prompt:', err.message));
          });
        }
        const unstarted = failedLaunches(entry, { lead: leadHandle }).filter(failure => !told.has(`launch:${failure.key}`));
        if (notify && handlePattern.test(leadHandle) && unstarted.length) {
          queueMicrotask(() => {
            if (canRun(entry) && isCurrent()) tellLeadOfFailedLaunches(entry, leadHandle, unstarted)
              .catch(err => console.error('[starling-work] could not report a failed launch:', err.message));
          });
        }
        if (notify && handlePattern.test(leadHandle) && requests.some(item => item.takeover && !item.takeover.leadToldAt && item.state !== 'done'
          && item.swarm === entry.id && item.startedAt === (entry.goal?.startedAt ?? null))) {
          queueMicrotask(() => {
            if (canRun(entry) && isCurrent()) tellLeadOfTakeovers(entry, leadHandle)
              .catch(err => console.error('[starling-work] could not tell the lead about a takeover:', err.message));
          });
        }
        if (notify && handlePattern.test(leadHandle)) {
          queueMicrotask(() => {
            if (canRun(entry) && isCurrent()) tellLeadOfOverdueOffers(entry, leadHandle)
              .catch(err => console.error('[starling-work] could not report an undelivered offer:', err.message));
          });
        }
        if (notify && handlePattern.test(leadHandle) && requests.some(item => item.type === 'human' && !item.leadToldAt && item.state !== 'done'
          && item.swarm === entry.id && item.startedAt === (entry.goal?.startedAt ?? null))) {
          queueMicrotask(() => {
            if (canRun(entry) && isCurrent()) tellLeadOfEscalations(entry, leadHandle)
              .catch(err => console.error('[starling-work] could not route escalation to the lead:', err.message));
          });
        }
      }
      const reviewLead = handleOf(registry[entry.id]?.lead?.handle || desc?.explicitLead?.handle || entry.lead?.agentId);
      entry.stage.work = projectWork({ entry, workers, requests });
      // The bridge's event window (not the whole journal; `./starling who` reads all of it) plus git flight.
      const recentCommits = flightNow();
      if (entry.model) {
        try { entry.model.who = whoKnows({ events: desc?.events || [], commits: recentCommits }).slice(0, 12); }
        catch (err) { console.error('[starling-who]', err.message); }
      }
      try {
        entry.stage.control = auditEvalIntegrity({
          commits: recentCommits,
          board: entry.stage.board || [],
          events: desc?.events || [],
        });
        if (!entry.ended && entry.stage.lifecycle?.state !== 'ended' && !entry.stage.control.ok) {
          entry.hasAttention = true;
        }
      } catch (err) {
        console.error('[starling-control]', err.message);
      }
      entry.stage.integrator = projectIntegration(entry, {
        configured: registry[entry.id]?.integrator, lead: registry[entry.id]?.lead || desc?.explicitLead, requests,
      });
      entry.stage.lifecycle = integrationLifecycle(entry.stage.lifecycle, entry.stage.integrator, entry.id);
      if (!entry.ended && entry.stage.lifecycle?.state !== 'ended') {
        entry.stage.board = [...workCards(entry), ...(entry.stage.board || []).filter(card => !card.workType)];
      }
      // Each waiting card says where its review stands; the queue is the swarm's, the stuck ones the rider's.
      const reviews = projectReviews(entry, requests);
      // R14 item 3, last, so that every rule above read the board as the journal has it: a bird that is out of
      // capacity holds no Doing card; its card waits in To do for a free bird, then shows the bird that took it.
      entry.stage.board = !entry.ended && entry.stage.lifecycle?.state !== 'ended' ? takeoverBoard(reviews.board, requests, { agents: entry.stage.agents || [], lead: leadHandle, entry }) : reviews.board;
      entry.stage.reviews = reviews.queue;
      // The swarm's tab follows the header: its dot is for a Rider card or a stuck review (and the
      // signals the bridge found outside the board), never for a card that waits on a bird.
      // The control monitor's alert (set above) is kept: it is a signal the bridge found outside the board.
      const controlAlert = !entry.ended && entry.stage.lifecycle?.state !== 'ended' && entry.stage.control?.ok === false;
      entry.hasAttention = Boolean(entry.attentionSignals) || controlAlert || (!entry.ended && callsRider(reviews.board));
      if (!runnable) continue;
      if (notify && reviewNoticesDue(entry, requests)) {
        queueMicrotask(() => {
          if (canRun(entry) && isCurrent()) tellOfReviews(entry, desc, reviewLead)
            .catch(err => console.error('[starling-work] could not send review notices:', err.message));
        });
      }
      if (notify && handlePattern.test(leadHandle) && isCurrent()) {
        let idle = null;
        let spell = null;
        try {
          // The lead's last dispatch is kept once seen: it leaves the window long before a long quiet spell ends.
          const dispatchKey = `dispatch:${entry.id}:${entry.goal?.startedAt ?? ''}`;
          const seen = lastLeadDispatch(desc?.events || [], workers, leadHandle);
          if (seen) memory.set(dispatchKey, seen);
          const lastDispatch = seen || memory.get(dispatchKey);
          spell = idleSpellKey(lastDispatch ?? null);
          // On the journal's board: a card that waits for its takeover is not "To do, nobody assigned".
          idle = idleCapacity({ ...entry, stage: { ...entry.stage, board: journalBoard(entry.stage.board) } }, { workers, requests, events: desc?.events || [], lead: leadHandle, unable, lastDispatch });
        }
        catch (err) { console.error('[starling-work] could not read idle capacity:', err.message); }
        // R10: one notice, not two. While the birds wait for the lead with reports it has not answered, the
        // lead is told that (below); the notice about free birds is not sent on top of it, in this quiet spell
        // of the lead or after it. Its key is claimed together with the notice: the very next frame may no
        // longer read "Waiting for lead" (Starling hands a waiting card to a free bird), and would send it.
        const birdsWait = quiet?.state === 'lead' && quiet.lead.reports > 0;
        const idleKey = spell === null ? null : `idle:${entry.id}:${entry.goal?.startedAt ?? ''}:${idle?.key ?? spell}`;
        if (birdsWait && leadNudgeDue && nudgeLead) {
          queueMicrotask(() => {
            if (canRun(entry) && isCurrent()) tellLeadBirdsWait(entry, leadHandle, quiet, nudgeKey, idleKey)
              .catch(err => console.error('[starling-quiet] could not report that the birds wait:', err.message));
          });
        }
        if (!birdsWait && idle && idleKey && !told.has(idleKey)) {
          queueMicrotask(() => {
            if (canRun(entry) && isCurrent()) tellLeadOfIdle(entry, leadHandle, idle)
              .catch(err => console.error('[starling-work] could not report idle birds:', err.message));
          });
        }
      }
      if (remindIntegrator && entry.stage.lifecycle?.awaitingIntegration && !requests.some(item =>
        item.type === 'integration-reminder' && item.swarm === entry.id && item.integrationKey === entry.stage.integrator.key)) {
        queueMicrotask(() => {
          if (canRun(entry) && isCurrent()) sendIntegrationReminder(entry, desc)
            .catch(err => console.error('[starling-integration] could not notify the integrator:', err.message));
        });
      }
      const hasWork = entry.stage.work.requests.some(item => item.type !== 'human' && item.state !== 'done');
      const hasCapacity = workers.some(worker => worker.agent.capacity?.state === 'exhausted');
      if (hasWork || hasCapacity || workers.length || entry.stage.agents.some(agent => agent.state !== 'inactive')) pendingWork = true;
      // R10: no handoff request and no dispatch from the queue either, while it reads "Finished?".
      if (!finishing && (hasWork || hasCapacity || schedule.hasHandoffs(entry.id))) {
        // Lifecycle projection must publish before work is sent. Changes schedule a new frame.
        queueMicrotask(() => schedule({ entry, workers, events: desc?.events || [], canDispatch: () => canRun(entry) && isCurrent(),
          canRun: () => canRun(entry), lead: handlePattern.test(leadHandle) ? leadHandle : null })
          .catch(err => console.error('[starling-work]', err.message)));
      }
    }
  }

  async function handleWork(entry, snapshot, body) {
    const { lead, roster } = context(entry, [], snapshot);
    const alias = roster.find(row => handleOf(row.name) === handleOf(body.sender));
    const sender = handleOf(alias?.base_name || body.sender);
    const leadHandle = handleOf(lead?.handle || entry.lead?.agentId);
    const enrolled = (entry.stage.agents || []).some(agent => handleOf(agent.id) === sender);
    const integrator = entry.stage.integrator;
    const recordsIntegration = body.action === 'integrate' && (sender === integrator?.handle
      || (sender === 'operator' && integrator?.handle === 'bigboss'));
    if (!handlePattern.test(sender) || (!enrolled && sender !== leadHandle && sender !== 'operator' && !recordsIntegration)) {
      return [403, fail('Work requests require a participant in this swarm')];
    }
    if (!canRun(entry)) return [409, fail('This goal is ending or ended')];
    if (body.action === 'integrate') {
      if (!recordsIntegration) return [403, fail(`Only @${integrator?.handle || leadHandle} can record the combined check`)];
      if (!integrator?.ready) return [409, fail('Verify the cards and close open requests before recording the combined check')];
      const evidence = typeof body.body === 'string' ? body.body.trim() : '';
      if (!evidence || evidence.length > 12000) return [400, fail('Supply the combined acceptance check and its result')];
      const item = createRequest({
        swarm: entry.id, startedAt: entry.goal?.startedAt ?? null, requestedBy: integrator.handle, body: evidence, type: 'integration',
      });
      Object.assign(item, { state: 'done', completedAt: new Date().toISOString(), integrationKey: integrator.key });
      store.mutate(items => { items.push(item); return item; });
      refresh();
      return [200, { ok: true, item }];
    }
    if (['done', 'reopen'].includes(body.action)) {
      const item = changeRequest(store, entry, { action: body.action, id: body.id, sender, lead: leadHandle });
      refresh();
      return [200, { ok: true, item }];
    }
    if (body.action !== 'add' || !['help', 'backlog', 'human'].includes(body.type)) return [400, fail('Invalid work action')];
    if (body.type === 'backlog' && ![leadHandle, 'operator'].includes(sender)) return [403, fail('Only the lead or operator can queue backlog work')];
    const text = typeof body.body === 'string' ? body.body.trim() : '';
    const thread = body.thread || '';
    if (!text || text.length > 12000 || (thread && !threadPattern.test(thread))) return [400, fail('Supply a work description and a valid thread name')];
    if (body.reason && !ESCALATION_REASONS.has(body.reason)) {
      return [400, fail('Escalation reason must be impossible, integrity, or decision')];
    }
    const item = createRequest({
      swarm: entry.id, startedAt: entry.goal?.startedAt ?? null, requestedBy: sender, thread, body: text, type: body.type,
      reason: body.reason || null,
    });
    store.mutate(items => { items.push(item); return item; });
    refresh();
    return [200, { ok: true, item }];
  }

  async function stop(entry, body) {
    if (body.confirm !== true || !Object.hasOwn(body, 'goalStartedAt')) return [400, fail('Explicit confirmation and goal timestamp are required')];
    if (body.goalStartedAt !== (entry.goal?.startedAt ?? null)) return [409, fail('The goal changed. Review the new goal before stopping.')];
    const epoch = epochOf(entry);
    const prior = readStopReceipt(entry.id);
    if (prior?.epoch === epoch && prior.response?.ok) return [200, prior.response];
    if (stopping.has(entry.id)) return [409, fail('Stop already in progress')];
    stopping.add(entry.id);
    paused.set(entry.id, epoch);
    try {
      const snap = await getSnapshot(true);
      const fresh = snap.swarms.find(swarm => swarm.id === entry.id);
      if (!fresh || epoch !== epochOf(fresh)) {
        paused.delete(entry.id);
        return [409, fail('The goal changed. Review the new goal before stopping.')];
      }
      const { desc, lead, workers } = context(fresh, [], snap);
      const leadHandle = handleOf(lead?.handle || fresh.lead?.agentId);
      const managed = new Map(workers.map(worker => [worker.handle, worker]));
      const remaining = [];
      const stopped = prior?.epoch === epoch ? [...prior.stopped] : [];
      const nativeIds = new Set(Object.values(desc?.sessions || {}).map(binding => binding?.conversationId).filter(Boolean));
      for (const agent of fresh.stage.agents || []) {
        const handle = handleOf(agent.id);
        if (handle === leadHandle) continue;
        if (agent.state === 'unknown' && nativeIds.has(agent.sessionId)) {
          remaining.push({ handle, reason: 'Native Antigravity status is unavailable' });
          continue;
        }
        if (!liveStates.has(agent.state)) continue;
        const worker = managed.get(handle);
        if (!worker) remaining.push({ handle, reason: 'Worker ownership or current process could not be verified' });
        else if (worker.provider === 'antigravity') {
          const native = getNativeStatus(worker.sessionId);
          if (native?.conv?.state?.runState !== 'RUN_STATE_IDLE'
            || !Array.isArray(native.kidsResp?.conversations)
            || native.kidsResp.conversations.some(child => child.state?.runState !== 'RUN_STATE_IDLE')) {
            remaining.push({ handle, reason: 'Use Stop in the native Antigravity conversation' });
          }
        } else if (!worker.processBound) remaining.push({ handle, reason: 'Worker has no tracked harness process' });
      }
      const killable = workers.filter(worker => worker.provider !== 'antigravity' && worker.processBound);
      const results = await Promise.allSettled(killable.map(async worker => ({ worker, outcome: await kill(worker) })));
      for (const [index, result] of results.entries()) {
        if (result.status === 'fulfilled' && result.value.outcome.stopped) {
          if (!stopped.includes(result.value.worker.handle)) stopped.push(result.value.worker.handle);
        }
        else remaining.push({
          handle: killable[index].handle,
          reason: result.status === 'fulfilled' ? (result.value.outcome.error || 'Termination unverified') : 'Termination failed',
        });
      }
      const reason = 'Stopped by Starling board operator';
      if (!remaining.length) {
        const board = journalBoard(fresh.stage?.board || []).filter(card => !card.workType)
          .map(card => ['done', 'cancelled'].includes(card.lane) ? card : { ...card, lane: 'cancelled' });
        saveSwarmEnd(runtimeDir, {
          swarm: fresh.id, goalKey: normalizeGoalKey(fresh.goal?.full), goalStartedAt: fresh.goal?.startedAt,
          goalGen: fresh.stage?.lifecycle?.goalGen || 0, endedAt: new Date().toISOString(), endedBy: 'operator',
          reason, source: 'operator', eventId: null, eventFence: snap.cursor,
          label: fresh.label, directory: fresh.directory, goal: fresh.goal?.full, board,
        });
      }
      const summary = [
        `Swarm ${fresh.label || fresh.id} ${remaining.length ? 'partially stopped' : 'stopped'}.`,
        `Goal: ${fresh.goal?.full || fresh.id}`,
        `Stopped workers: ${stopped.join(', ') || 'none'}.`,
        ...(remaining.length ? [`Still running: ${remaining.map(worker => `@${worker.handle} (${worker.reason})`).join(', ')}.`] : []),
        ...journalBoard(fresh.stage?.board || []).map(card => `- ${card.title || 'Work item'}: ${card.lane || 'unknown'}`),
      ].join('\n').slice(0, 7000);
      const reportPath = join(runtimeDir, `${fresh.id}-stop-report.json`);
      const localReport = { swarm: fresh.id, epoch, goalStartedAt: body.goalStartedAt, at: new Date().toISOString(), stopped, remaining, summary };
      const saveReport = value => {
        const tmp = `${reportPath}.${process.pid}.tmp`;
        writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
        renameSync(tmp, reportPath);
        stopReceipts.set(fresh.id, value);
      };
      saveReport(localReport);
      const delivery = await report({ entry: fresh, lead, events: desc?.events || [], summary, leadHandle })
        .catch(err => ({ delivered: false, error: String(err.message || err) }));
      const response = remaining.length
        ? fail('Some workers are still running', { stopped, remaining, report: delivery })
        : { ok: true, stopped, remaining, report: delivery };
      saveReport({ ...localReport, response });
      refresh();
      return [remaining.length ? 409 : 200, response];
    } finally {
      stopping.delete(entry.id);
    }
  }

  async function route(req, res, url, readBody) {
    const match = new RegExp(`^/api/swarms/(${slug})/(stop|work)$`).exec(url.pathname);
    if (!match || req.method !== 'POST') return false;
    const [, swarmId, action] = match;
    const input = await readBody(req);
    const body = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    const snap = await getSnapshot(true);
    const entry = snap.swarms.find(s => s.id === swarmId);
    const [status, payload] = !entry ? [404, fail('Unknown swarm')]
      : action === 'stop' ? await stop(entry, body) : await handleWork(entry, snap, body);
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(payload));
    return true;
  }

  return { project, route, observeQuotaFailure, hasPendingWork: () => pendingWork };
}
