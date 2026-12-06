import { createHash } from 'node:crypto';
import { handleOf } from './swarm-work.mjs';

export const integratorHandle = value => {
  const handle = handleOf(String(value || '').trim().replace(/^@/, ''));
  return /^[a-z0-9][a-z0-9_-]{0,31}$/.test(handle) ? handle : '';
};

export function verifiedCardsReady(completion, board) {
  return completion.complete && board.some(card => card.lane === 'done')
    && board.every(card => ['done', 'cancelled'].includes(card.lane));
}

export function projectIntegration(entry, { configured, lead, requests }) {
  const stage = entry.stage;
  const leadHandle = integratorHandle(lead?.handle || entry.lead?.agentId) || 'operator';
  const handle = integratorHandle(configured || entry.model?.room?.integrator) || leadHandle;
  const warning = entry.model?.room?.integratorWarning;
  const ready = stage.lifecycle?.state === 'live' && stage.lifecycle.cardsReady === true
    && !(stage.work?.requests || []).some(item => item.state !== 'done');
  const result = { handle, leadHandle, ready, key: null, check: null, ...(warning ? { warning } : {}) };
  if (!ready) return result;

  // A receipt applies to this goal, its acceptance criteria and its card verdicts.
  const cards = (stage.board || []).filter(card => !card.workType && card.lane === 'done')
    .map(card => [card.id, card.title, card.verifiedBy, card.freshness?.lastEventId ?? card.updatedSeq ?? null])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  const key = createHash('sha256').update(JSON.stringify([
    entry.goal?.full, entry.goal?.startedAt, stage.lifecycle.goalGen, handle,
    entry.goal?.finishedMeans ?? entry.model?.room?.finishedMeans, cards,
  ])).digest('hex');
  const record = requests.findLast(item => item.type === 'integration' && item.swarm === entry.id
    && item.integrationKey === key && item.requestedBy === handle && item.state === 'done');
  return { ...result, key, check: record ? { evidence: record.body, by: record.requestedBy, at: record.completedAt } : null };
}

export function integrationLifecycle(lifecycle, integration, swarm) {
  if (lifecycle?.state !== 'live') return lifecycle;
  const awaitingIntegration = integration.ready && !integration.check;
  const complete = integration.ready && !!integration.check;
  const hint = awaitingIntegration
    ? `Ask @${integration.handle} to run the combined acceptance check. Record it with ./starling work integrate --swarm ${swarm} -- "<check and result>".`
    : complete ? `All work done · ./starling end --swarm ${swarm}` : null;
  return { ...lifecycle, awaitingIntegration, complete, hint };
}
