import { VARIANTS, renderStarlingSvg, variantForProvider } from './starling.mjs';

export const STATE_LABELS = Object.freeze({ launching:'Starting',active:'Working',listening:'Listening',blocked:'Blocked',inactive:'Inactive',error:'Error',disconnected:'Disconnected',unknown:'Unknown' });
export const INTENTS = Object.freeze(['request','inform','ack']);
export const FILTER_STATES = Object.freeze(['all','active','blocked','listening']);
const FILTER_LABELS = { all:'All',active:'Working',blocked:'Blocked',listening:'Listening' };
const BADGE_ORDER = ['active','listening','blocked','disconnected','error','inactive','launching','unknown'];
const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const text = value => typeof value==='string' ? value : '';
const isRecord = value => value!==null && typeof value==='object' && !Array.isArray(value);
const isKnownVariant = value => typeof value === 'string' && (VARIANTS.includes(value) || value === 'claude' || value === 'antigravity' || value === 'codex');
/** A string id, or a safe integer stringified; anything else is no id. */
const idText = value => typeof value==='string'&&value.trim() ? value : Number.isSafeInteger(value) ? String(value) : null;
/** An incarnation as agents carry it: a finite number, a nonempty string, or null. */
const incarnationOf = value => typeof value==='number'&&Number.isFinite(value) ? value : text(value)||null;
const threadName = value => text(value).trim().replace(/^#/,'').slice(0,120);
const strList = (value,max=100) => Array.isArray(value) ? value.filter(x=>typeof x==='string'&&x.trim()).slice(0,max) : [];
const records = (value,max=100) => Array.isArray(value) ? value.filter(isRecord).slice(0,max) : [];
const count = value => Number.isSafeInteger(value)&&value>=0 ? value : null;
/** Epoch ms from an ISO string or epoch-ms number; anything else is unknown (null). */
const tsMs = value => typeof value==='number'&&Number.isFinite(value)&&value>1e12 ? value : typeof value==='string'&&value.trim()&&Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
export const STALE_AFTER_MS = 30*60*1000;
/** Compact age: "<1m", "14m", "5h", "3d". Unknown or future timestamps give null. */
export function formatAge(ageMs) {
  if(!Number.isFinite(ageMs)||ageMs<0)return null;
  const m=Math.floor(ageMs/60000);
  return m<1?'<1m':m<60?`${m}m`:m<48*60?`${Math.floor(m/60)}h`:`${Math.floor(m/1440)}d`;
}
function formatGoalDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const totalMinutes = Math.floor(ms / 60000);
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);
  const format = (whole, rest) => rest ? `${whole} ${rest}` : whole;
  if (hours === 0) return `${minutes}m`;
  if (hours < 24) return format(`${hours}h`, minutes ? `${minutes}m` : '');
  return format(`${Math.floor(hours / 24)}d`, hours % 24 ? `${hours % 24}h` : '');
}

export function goalWorkedLabel(goal, now = Date.now()) {
  if (!Number.isFinite(goal?.activeMs) || goal.activeMs < 0) return '';
  const asOf = Date.parse(goal.activeAsOf);
  const since = goal.activeNow && Number.isFinite(asOf) ? Math.max(0, Math.min(now - asOf, 600000)) : 0;
  return `${goal.activeFrom ? '≥' : ''}${formatGoalDuration(goal.activeMs + since)} worked`;
}

export function weeklyCapacity(capacity) {
  const value = capacity?.weeklyRemainingPct;
  const pct = Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
  return {
    pct,
    exhausted: pct === 0 || capacity?.state === 'exhausted',
    resetsAt: text(capacity?.resetsAt),
    source: text(capacity?.source),
    observedAt: text(capacity?.observedAt),
    reason: text(capacity?.reason),
    // R14: the limit error named no reset time; the bird is held until `heldUntil` and then tried again.
    resetUnknown: capacity?.resetUnknown === true,
    heldUntil: text(capacity?.heldUntil),
    fiveHourPct: Number.isFinite(capacity?.fiveHourRemainingPct) && capacity.fiveHourRemainingPct >= 0
      && capacity.fiveHourRemainingPct <= 100 ? capacity.fiveHourRemainingPct : null,
  };
}

const STALE_CAPACITY_MS = 6 * 60 * 60 * 1000;
const HARNESS_BY_VARIANT = Object.freeze({ jade: 'Codex', copper: 'Claude Code', cobalt: 'Antigravity' });

export function weeklyCapacityLabel({ capacity, provider, variant }, now = Date.now()) {
  const { pct, exhausted, resetsAt, source, observedAt, reason, fiveHourPct, resetUnknown, heldUntil } = weeklyCapacity(capacity);
  const harness = text(provider) || HARNESS_BY_VARIANT[variant] || 'the harness';
  const ageMs = now - Date.parse(observedAt);
  const stale = pct !== null && Number.isFinite(ageMs) && ageMs > STALE_CAPACITY_MS;
  const remaining = pct === null ? reason || `Weekly limit unreported by ${harness}`
    : `${pct.toLocaleString()}% of weekly limit left${stale ? ` as of ${formatAge(ageMs)} ago` : ''}`;
  const fiveHour = fiveHourPct === null ? '' : fiveHourPct === 0 ? '5-hour limit reached' : `5-hour window ${fiveHourPct.toLocaleString()}% left`;
  const reset = Date.parse(resetsAt);
  const resetAhead = Number.isFinite(reset) && reset > now;
  const resetLabel = resetAhead
    ? `Resets ${new Date(reset).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })}` : '';
  const age = stale ? '' : formatAge(ageMs);
  const from = source ? `From ${source}${age ? (age === '<1m' ? ' · just now' : ` · ${age} ago`) : ''}` : '';
  if (exhausted) {
    // A bird that cannot work says so first, in plain words, then when it can again (the viewer's own
    // clock; the date too when the reset is six days or more away, where a weekday alone could be misread).
    // What is left of other windows follows.
    const far = resetAhead && reset - now >= 6 * 24 * 60 * 60 * 1000;
    const held = Date.parse(heldUntil);
    // No reset time in the error: say so, and until when the bird is held before it is tried again. None is invented.
    const when = resetAhead ? `resets ${new Date(reset).toLocaleString([], { weekday: 'short', ...(far ? { month: 'short', day: 'numeric' } : {}), hour: 'numeric', minute: '2-digit' })}`
      : resetUnknown ? `reset time unknown${Number.isFinite(held) && held > now ? `, held until ${new Date(held).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}` : '';
    const weekly = pct === null ? '' : pct === 0 ? 'Weekly limit reached' : `${pct.toLocaleString()}% of weekly limit left${stale ? ` as of ${formatAge(ageMs)} ago` : ''}`;
    const name = text(provider) || HARNESS_BY_VARIANT[variant];
    return [`Out of ${name ? `${name} ` : ''}capacity`, when, fiveHourPct === 0 ? fiveHour : '', weekly, from].filter(Boolean).join(' · ');
  }
  return [remaining, fiveHour, resetLabel, from].filter(Boolean).join(' · ');
}

/** Token categories in stack order. Colours are the dataviz reference categorical slots 1-6, in this
 * order validated light and dark (adjacent CVD and normal-vision separation pass); 'other' is neutral. */
export const TOKEN_CATEGORIES = Object.freeze(['coding', 'review', 'reading', 'testing', 'communication', 'planning', 'other']);
export const TOKEN_LABELS = Object.freeze({ coding: 'Coding', review: 'Review', reading: 'Reading', testing: 'Testing', communication: 'Communication', planning: 'Planning', other: 'Other' });
export const TOKEN_COLORS = Object.freeze({
  light: { coding: '#257de0', review: '#f47230', reading: '#00b894', testing: '#f2a600', communication: '#ee7fac', planning: '#6a4ce2', other: '#a7a2b5' },
  dark: { coding: '#338ced', review: '#e76624', reading: '#00a888', testing: '#d28e05', communication: '#e24d8b', planning: '#9887ef', other: '#6f6981' },
});
const tokenCount = v => (Number.isFinite(v) && v >= 0 ? v : null);
const byCategory = raw => Object.fromEntries(TOKEN_CATEGORIES.map(k => [k, tokenCount(raw?.[k]) ?? 0]));

/** agent.tokens as the bridge reports it, or null when the snapshot has no token field at all.
 * Unknown stays unknown: total null, never 0. */
export function normalizeTokens(t) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) return null;
  const total = t.unknown === true ? null : tokenCount(t.total);
  const parts = t.parts && typeof t.parts === 'object' ? Object.fromEntries(['input', 'cacheRead', 'cacheWrite', 'output'].map(k => [k, tokenCount(t.parts[k])])) : null;
  const children = (Array.isArray(t.children) ? t.children : []).filter(c => c && typeof c === 'object').slice(0, 50).map(c => ({
    name: text(c.name).slice(0, 80) || 'Subagent', kind: text(c.kind).slice(0, 40), total: tokenCount(c.total), byCategory: byCategory(c.byCategory),
  }));
  return {
    known: total !== null, total, byCategory: byCategory(t.byCategory), parts,
    outputByCategory: t.outputByCategory && typeof t.outputByCategory === 'object' ? byCategory(t.outputByCategory) : null,
    children, source: text(t.source), asOf: text(t.asOf), turns: tokenCount(t.turns), reason: text(t.reason).slice(0, 200),
  };
}

/** 812 · 12.4k · 3.1M · 1.02B */
export function formatTokens(n) {
  if (!Number.isFinite(n)) return '';
  const unit = [[1e9, 'B'], [1e6, 'M'], [1e3, 'k']].find(([v]) => n >= v * 0.9995); // 999,999 reads 1M, not 1000k
  if (!unit) return String(Math.round(n));
  const v = n / unit[0];
  return `${v >= 100 ? Math.round(v) : v >= 10 ? v.toFixed(1).replace(/\.0$/, '') : v.toFixed(2).replace(/0$/, '').replace(/\.0?$/, '')}${unit[1]}`;
}

/** Stacked segments of a total. Whatever byCategory does not cover is 'uncategorised' (drawn as
 * track), so a partial count never stretches the known bars. Zero parts are dropped. */
export function tokenMix(total, cats) {
  if (!Number.isFinite(total) || total <= 0) return [];
  const segs = TOKEN_CATEGORIES.map(key => ({ key, label: TOKEN_LABELS[key], value: cats?.[key] || 0 })).filter(x => x.value > 0);
  const sum = segs.reduce((a, x) => a + x.value, 0), scale = sum > total ? total / sum : 1;
  const out = segs.map(x => ({ ...x, value: x.value * scale, frac: (x.value * scale) / total }));
  if (sum < total) out.push({ key: 'uncategorised', label: 'Uncategorised', value: total - sum, frac: (total - sum) / total });
  return out;
}

const harnessOf = ({ provider, variant }) => text(provider) || ({ jade: 'Codex', copper: 'Claude Code', cobalt: 'Antigravity' })[variant] || 'the harness';

/** One line for the hover card: total plus the two largest categories, or why it is unknown. */
export function tokenSummary(agent) {
  const t = agent?.tokens && 'known' in agent.tokens ? agent.tokens : normalizeTokens(agent?.tokens);
  if (!t) return '';
  if (!t.known) return `Token use not reported by ${harnessOf(agent)}`;
  const top = tokenMix(t.total, t.byCategory).filter(x => x.key !== 'uncategorised').sort((a, b) => b.value - a.value).slice(0, 2)
    .map(x => `${Math.round(x.frac * 100)}% ${x.label.toLowerCase()}`);
  return [`${formatTokens(t.total)} tokens`, ...top].join(' · ');
}

/** Hover card content: a header line (total and generated) and a key naming every drawn category. */
export function tokenHover(agent) {
  const t = agent?.tokens && 'known' in agent.tokens ? agent.tokens : normalizeTokens(agent?.tokens);
  if (!t) return null;
  if (!t.known) return { line: `Token use not reported by ${harnessOf(agent)}`, segs: [], key: [] };
  const segs = tokenMix(t.total, t.byCategory), out = t.parts?.output;
  return {
    line: [`${formatTokens(t.total)} tokens`, Number.isFinite(out) && out > 0 ? `${formatTokens(out)} generated` : ''].filter(Boolean).join(' · '),
    segs,
    key: segs.map(x => ({ key: x.key, text: `${x.label} ${x.frac < 0.01 ? '<1' : Math.round(x.frac * 100)}%` })),
  };
}

/** Swarm total: known birds and their subagents summed; birds without a record are counted, not guessed. */
export function swarmTokens(agents) {
  let total = 0, known = 0, unknown = 0;
  for (const a of agents || []) {
    const t = a?.tokens && 'known' in a.tokens ? a.tokens : normalizeTokens(a?.tokens);
    if (!t) continue;
    if (!t.known) { unknown++; continue; }
    known++;
    total += t.total + t.children.reduce((s, c) => s + (c.total || 0), 0);
  }
  return { total, known, unknown };
}

export function cardEvidence(card, now = Date.now()) {
  const label = text(card?.provenance?.label).trim();
  const href = text(card?.provenance?.href);
  const freshness = card?.freshness;
  const at = tsMs(freshness?.lastEventAt);
  const age = at === null ? null : formatAge(now - at);
  const when = age === '<1m' ? 'just now' : age ? `${age} ago` : '';
  const basis = freshness?.basis === 'room-edit' ? 'Room edited' : 'Updated';
  return {
    label: label || 'Source unavailable',
    href: href.startsWith('/api/source?') ? href : '',
    date: at === null ? '' : new Date(at).toISOString(),
    update: when ? `${basis} ${when}` : 'Update time unavailable',
    live: freshness?.live === true,
  };
}

/** Honest age of an unresolved item: shown, toned stale after 30m, never auto-closed or hidden. */
export function ageBadge(ts, now) {
  const label=ts===null?null:formatAge(now-ts);
  if(!label)return '';
  const stale=now-ts>STALE_AFTER_MS;
  return `<span class="sb-age" data-tone="${stale?'stale':'fresh'}" title="${esc(new Date(ts).toISOString())}">${stale?'stale · ':''}${label}</span>`;
}
const nowOf = ui => typeof ui.now==='function' ? ui.now() : Date.now();
export const agentKey = agent => JSON.stringify([agent.id,agent.incarnation ?? null,agent.sessionId ?? null]);
const expressionFor = state => ({active:'focused',listening:'waiting',blocked:'asking',error:'error',inactive:'waiting'}[state] || 'idle');

/** Room brief (adapter/room-brief.mjs shape). Unknown fields are dropped; nothing is inferred. */
function normalizeRoom(room) {
  if(!isRecord(room))return null;
  const seen=new Set(),threads=[];
  for(const t of Array.isArray(room.threads)?room.threads.slice(0,500):[]){
    const name=threadName(typeof t==='string'?t:isRecord(t)?t.name:'');
    if(!name||seen.has(name))continue;seen.add(name);
    threads.push({name,messageCount:isRecord(t)?count(t.messageCount??t.count):null,unacknowledgedCount:isRecord(t)?count(t.unacknowledgedCount):null,latestPreview:isRecord(t)?text(t.latestPreview).slice(0,240):''});
    if(threads.length>=100)break;
  }
  return {
    goal:text(room.goal),
    ...(text(room.integrator) ? { integrator:text(room.integrator) } : {}),
    ...(text(room.integratorWarning) ? { integratorWarning:text(room.integratorWarning) } : {}),
    finishedMeans:strList(room.finishedMeans),
    decisions:strList(room.decisions),
    openRequests:records(room.openRequests).map(r=>({eventId:idText(r.eventId),from:text(r.from),thread:threadName(r.thread),body:text(r.body)||text(r.text),status:r.status==='open'||r.status==='claimed'?r.status:'unknown',claimedBy:text(r.claimedBy)||null,respondedBy:strList(r.respondedBy,20),ts:tsMs(r.ts)})),
    threads,
    handoffs:records(room.handoffs).map(h=>({eventId:idText(h.eventId),from:text(h.from),to:Array.isArray(h.to)?strList(h.to,20):text(h.to)?[h.to]:[],thread:threadName(h.thread),artifact:text(h.artifact),nextAction:text(h.nextAction)||text(h.next),acknowledgedBy:strList(h.acknowledgedBy,20),ts:tsMs(h.ts),awaitingReply:typeof h.awaitingReply==='boolean'?h.awaitingReply:null})),
  };
}

function normalizeThreadItem(m) {
  const id=idText(m.id);
  // replyId is the canonical reply reference; explicit null means unverifiable provenance.
  const replyId=Object.hasOwn(m,'replyId')?idText(m.replyId):id;
  // author: the agent binding that wrote the event (id, incarnation and sessionId, exactly as a
  // roster agent carries them), when the adapter could show it. Anything short of a whole binding
  // is "not on record": the field is then left out, and nothing is addressed on a name alone.
  const a=isRecord(m.author)?{id:text(m.author.id),incarnation:incarnationOf(m.author.incarnation),sessionId:text(m.author.sessionId)||null}:null;
  const author=a&&a.id.trim()&&a.incarnation!==null&&a.sessionId!==null?a:null;
  return {from:text(m.from),kind:text(m.kind)||'message',body:text(m.body),evidence:text(m.evidence)||'unverified',id,thread:threadName(m.thread)||null,replyId,...(author?{author}:{})};
}

function normalizeChild(c) {
  const out={name:text(c.name)||text(c.id)||'Unnamed child',state:Object.hasOwn(STATE_LABELS,c.state)?c.state:'unknown'};
  const role=text(c.role).slice(0,120),kind=text(c.kind).slice(0,40),model=text(c.model).slice(0,80),effort=text(c.effort).slice(0,24),summary=text(c.summary).slice(0,220);
  const steps=count(c.steps),turns=count(c.turnsCompleted),ts=tsMs(c.lastActiveAt);
  if(role)out.role=role;if(kind)out.kind=kind;if(model)out.model=model;if(effort)out.effort=effort;
  if(steps!==null)out.steps=steps;if(turns!==null)out.turnsCompleted=turns;if(summary)out.summary=summary;if(ts!==null)out.lastActiveAt=ts;
  return out;
}

export const AMS_PHASES = Object.freeze(['explore','prove','judge','backtrack','ended']);
const AMS_PHASE_LABELS = { explore:'Explore',prove:'Prove',judge:'Judge',backtrack:'Backtrack',ended:'Ended' };
/** AMS health as the adapter measured it; null unless a known phase was reported. Counts stay null
 * when not reported (unknown), never 0. Risk is shown only on an explicit true. */
export function normalizeAms(ams) {
  if(!isRecord(ams)||!AMS_PHASES.includes(ams.phase))return null;
  const ratio=typeof ams.couplingRatio==='number'&&ams.couplingRatio>=0&&ams.couplingRatio<=1?ams.couplingRatio:null;
  const panels=normalizePanels(ams.panels);
  const redelegations=(Array.isArray(ams.redelegations)?ams.redelegations:[]).filter(r=>isRecord(r)&&text(r.thread)&&text(r.stalledExecutor)&&Number.isInteger(r.rejectStreak)&&r.rejectStreak>=2).slice(0,20).map(r=>({
    thread:text(r.thread).replace(/^#/,'').slice(0,64),stalledExecutor:text(r.stalledExecutor).replace(/^@/,'').slice(0,40),stalledTool:text(r.stalledTool).slice(0,24)||null,
    rejectStreak:r.rejectStreak,suggestedAssignee:text(r.suggestedAssignee).replace(/^@/,'').slice(0,40)||null,suggestedTool:text(r.suggestedTool).slice(0,24)||null}));
  return {phase:ams.phase,topology:text(ams.topology).slice(0,24)||null,couplingRatio:ratio,groupthinkRisk:ams.groupthinkRisk===true,
    candidateCount:count(ams.candidateCount),objectionCount:count(ams.objectionCount),counterfactualCount:count(ams.counterfactualCount),independentJudges:count(ams.independentJudges),ideaBasinCards:strList(ams.ideaBasinCards,50),...(redelegations.length?{redelegations}:{}),...(panels.length?{panels}:{})};
}
/* Judge panels (`./starling ams judge --panel`, adapter/judge-panel.mjs): unanimous ACCEPT only; a missing or
 * unparsed verdict is shown as not accepted, with the judge's raw text beside what the parser read. */
const PANEL_STATES = ['accepted','rejected','split','incomplete'];
const JUDGE_STATES = ['accept','reject','unparsed','missing'];
function normalizePanels(list) {
  return records(list,8).filter(p=>threadName(p.thread)&&PANEL_STATES.includes(p.state)).map(p=>({
    thread:threadName(p.thread),state:p.state,accepted:p.accepted===true&&p.state==='accepted',forced:p.forced===true,
    judges:records(p.judges,6).map(j=>({handle:text(j.handle).replace(/^@/,'').slice(0,40)||'unknown',harness:text(j.harness).slice(0,24)||null,
      state:JUDGE_STATES.includes(j.state)?j.state:'missing',
      parsed:isRecord(j.parsed)&&['ACCEPT','REJECT'].includes(j.parsed.verdict)?{verdict:j.parsed.verdict,reason:text(j.parsed.reason).slice(0,600)||null}:null,
      raw:text(j.raw).slice(0,4000)})),
  }));
}
const PANEL_LABELS = { accepted:'Accepted (unanimous)',rejected:'Rejected',split:'Split: judges disagree',incomplete:'Not accepted yet' };
const JUDGE_LABELS = { accept:'ACCEPT',reject:'REJECT',unparsed:'Unparsed: not counted as accept',missing:'No verdict yet' };
function renderPanels(panels) {
  return (panels||[]).map(p=>`<section class="sb-panelv" data-state="${p.state}" aria-label="Judge panel on #${esc(p.thread)}"><strong>Judge panel · #${esc(p.thread)}</strong> <span class="sb-caption">${PANEL_LABELS[p.state]}${p.forced?' · forced (composition rule not met)':''}</span><ul class="sb-panelv-list">${p.judges.map(j=>`<li data-state="${j.state}"><span class="sb-panelv-who">@${esc(j.handle)}${j.harness?` (${esc(j.harness)})`:''}</span> <span class="sb-panelv-parsed" data-bad="${j.state==='unparsed'||j.state==='missing'}">Parsed as: ${j.parsed?`${j.parsed.verdict}${j.parsed.reason?` — ${esc(j.parsed.reason)}`:''}`:esc(JUDGE_LABELS[j.state])}</span>${j.raw?`<details><summary>Raw text</summary><pre class="sb-panelv-raw">${esc(j.raw)}</pre></details>`:''}</li>`).join('')}</ul></section>`).join('');
}
const plural=(n,word)=>`${n} ${word}${n===1?'':'s'}`;
function renderAms(ams) {
  const ended=ams.phase==='ended';
  const loops=ended?[]:ams.redelegations||[];
  const groupthink=!ended&&ams.groupthinkRisk,basins=ended?0:ams.ideaBasinCards.length;
  const risk=groupthink?'groupthink':basins?'basin':loops.length?'loop':'none';
  const facts=[ams.topology&&esc(ams.topology[0].toUpperCase()+ams.topology.slice(1)),ams.candidateCount!==null&&plural(ams.candidateCount,'candidate'),ams.independentJudges!==null&&`${ams.independentJudges} outside-judged`,ams.counterfactualCount!==null&&plural(ams.counterfactualCount,'counterfactual'),ams.couplingRatio!==null&&`coupling ${Math.round(ams.couplingRatio*100)}%`].filter(Boolean);
  const loopWarns=loops.slice(0,2).map(r=>`Executor loop on #${esc(r.thread)} (${r.rejectStreak} rejects on @${esc(r.stalledExecutor)}): delegate to ${r.suggestedAssignee?`@${esc(r.suggestedAssignee)}${r.suggestedTool?` (${esc(r.suggestedTool)})`:''}`:r.suggestedTool?`a fresh ${esc(r.suggestedTool)} peer`:'another agent'}.`);
  const warns=[groupthink&&'Groupthink risk: agents are reading each other while exploring. Keep candidates independent before judging.',basins&&`Idea basin on ${plural(basins,'card')}: archive the objections, backtrack and propose a new candidate.`,...loopWarns].filter(Boolean);
  return `<div class="sb-ams" data-phase="${ams.phase}" data-risk="${risk}"><strong>AMS · ${AMS_PHASE_LABELS[ams.phase]}</strong>${facts.length?` <span class="sb-caption">${facts.join(' · ')}</span>`:''}${warns.map(w=>`<p class="sb-ams-warn">${w}</p>`).join('')}${renderPanels(ams.panels)}</div>`;
}

/* Blind cross-review (`./starling ams review`, adapter/council.mjs), after llm-council's Stage 1/2/3 tabs.
 * Authors stay null until the lead's decision is recorded; the raw review sits beside what was parsed. */
const COUNCIL_TABS = Object.freeze(['candidates','reviews','decision']);
const COUNCIL_TAB_LABELS = { candidates:'Candidates',reviews:'Reviews',decision:'Decision' };
const COUNCIL_IDS = /^[A-H]$/;
const councilId = v => typeof v==='string'&&COUNCIL_IDS.test(v) ? v : null;
const councilIds = v => Array.isArray(v)&&v.every(x=>councilId(x)) ? v.slice(0,8) : null;
const numOrNull = v => typeof v==='number'&&Number.isFinite(v) ? v : null;
export function normalizeCouncil(list) {
  if(!Array.isArray(list))return [];
  return list.filter(r=>isRecord(r)&&threadName(r.thread)).slice(0,12).map(r=>{
    const decision=isRecord(r.decision)&&councilId(r.decision.chosen)?{chosen:r.decision.chosen,override:text(r.decision.override).slice(0,600)||null,withPanel:r.decision.withPanel===true,by:text(r.decision.by).slice(0,40)||null}:null;
    return {
      thread:threadName(r.thread),reviewThread:threadName(r.reviewThread)||null,
      state:['reviewing','ready','decided'].includes(r.state)?r.state:'reviewing',
      candidates:records(r.candidates,8).filter(c=>councilId(c.id)).map(c=>({id:c.id,author:decision?text(c.author).slice(0,40)||null:null,text:text(c.text).slice(0,6000)})),
      reviews:records(r.reviews,12).map(v=>({reviewer:text(v.reviewer).slice(0,40)||'unknown',state:['parsed','unparsed','missing'].includes(v.state)?v.state:'missing',
        parsed:councilIds(v.parsed),error:text(v.error).slice(0,200)||null,raw:text(v.raw).slice(0,6000)||null,
        claims:records(v.claims,40).filter(c=>councilId(c.id)&&(c.status==='HOLDS'||c.status==='FALSE')).map(c=>({id:c.id,status:c.status,text:text(c.text).slice(0,300)})),
        selfRank:decision&&Number.isSafeInteger(v.selfRank)?v.selfRank:null})),
      aggregate:records(r.aggregate,8).filter(a=>councilId(a.id)).map(a=>({id:a.id,meanRank:numOrNull(a.meanRank),votes:count(a.votes)??0,falseClaims:count(a.falseClaims)??0,holdsClaims:count(a.holdsClaims)??0})),
      quorum:count(r.quorum),quorumMet:r.quorumMet===true,leaders:councilIds(r.leaders)||[],decision,
    };
  });
}
function renderCouncil(list, ui) {
  if(!list.length)return '';
  return list.map(r=>{
    const key='council:'+r.thread,tab=COUNCIL_TABS.includes(ui.councilTab?.get(r.thread))?ui.councilTab.get(r.thread):r.state==='decided'?'decision':'reviews';
    const who=id=>{const c=r.candidates.find(x=>x.id===id);return c&&c.author?` <span class="sb-caption">@${esc(c.author)}</span>`:'';};
    const readable=r.reviews.filter(v=>v.state==='parsed').length;
    const stateText=r.state==='decided'?`Decided: ${r.decision.chosen}${r.decision.override?' (override)':''}`:r.state==='ready'?'Ready for the lead':'Reviewing';
    const tabs=`<div class="sb-council-tabs" role="tablist" aria-label="Blind review of #${esc(r.thread)}">${COUNCIL_TABS.map(t=>`<button type="button" class="sb-pill-btn" role="tab" aria-selected="${t===tab}" data-action="council-tab" data-thread="${esc(r.thread)}" data-tab="${t}" data-focus="council:${esc(r.thread)}:${t}">${COUNCIL_TAB_LABELS[t]}</button>`).join('')}</div>`;
    let body='';
    if(tab==='candidates'){
      body=`<ul class="sb-council-list">${r.candidates.map(c=>{const k=`${key}:cand:${c.id}`,long=isLong(c.text),open=ui.open.has(k);return `<li><strong>${c.id}</strong>${who(c.id)}<p class="sb-msg-body${clampClass(long,open)}">${richText(c.text)}</p>${long?moreToggle(k,open):''}</li>`;}).join('')}</ul>${r.state==='decided'?'':'<p class="sb-caption">Authors are hidden until the lead records a decision.</p>'}`;
    } else if(tab==='reviews'){
      body=r.reviews.length?`<ul class="sb-council-list">${r.reviews.map(v=>{
        const k=`${key}:rev:${v.reviewer}`,raw=v.raw||'',long=isLong(raw),open=ui.open.has(k);
        const parsed=v.state==='parsed'?`<p class="sb-council-parsed">Parsed as: ${v.parsed.map((id,i)=>`${i+1}. ${id}`).join('  ')}</p>`:v.state==='unparsed'?`<p class="sb-council-parsed" data-bad="true">UNPARSED (does not count): ${esc(v.error||'unreadable ranking')}</p>`:'<p class="sb-caption">No reply yet.</p>';
        const chips=v.claims.length?`<p class="sb-council-claims">${v.claims.map(c=>`<span class="sb-council-claim" data-status="${c.status}" title="${esc(c.text)}">${c.id} ${c.status}</span>`).join('')}</p>`:'';
        const self=v.selfRank?` <span class="sb-caption">ranked own candidate #${v.selfRank}</span>`:'';
        return `<li><strong>@${esc(v.reviewer)}</strong>${self}${parsed}${chips}${raw?`<p class="sb-msg-body${clampClass(long,open)}">${richText(raw)}</p>${long?moreToggle(k,open):''}`:''}</li>`;
      }).join('')}</ul>`:'<p class="sb-caption">No reviewers.</p>';
    } else {
      const rows=r.aggregate.map(a=>`<tr${r.decision&&r.decision.chosen===a.id?' data-chosen="true"':''}><th scope="row">${a.id}${who(a.id)}</th><td>${a.meanRank===null?'—':a.meanRank}</td><td>${a.votes}</td><td>${a.falseClaims}</td><td>${a.holdsClaims}</td></tr>`).join('');
      const d=r.decision?`<p class="sb-council-decision">CHOSEN ${r.decision.chosen}${r.decision.by?` by @${esc(r.decision.by)}`:''} · ${r.decision.override?`OVERRIDE: ${esc(r.decision.override)}`:'with the panel'}</p>`:`<p class="sb-caption">No decision yet${r.leaders.length?` · panel leads: ${r.leaders.join(', ')}`:''}.</p>`;
      body=`<table class="sb-council-table"><thead><tr><th scope="col">Candidate</th><th scope="col">Mean rank</th><th scope="col">Votes</th><th scope="col">FALSE</th><th scope="col">HOLDS</th></tr></thead><tbody>${rows}</tbody></table>${d}`;
    }
    return `<section class="sb-council" data-state="${r.state}" aria-label="Blind review of #${esc(r.thread)}"><div class="sb-council-head"><strong>Blind review · #${esc(r.thread)}</strong> <span class="sb-caption">${stateText} · ${readable}/${r.reviews.length} readable${r.quorum!==null?` · quorum ${r.quorum}${r.quorumMet?' met':''}`:''}</span></div>${tabs}<div class="sb-council-body" role="tabpanel">${body}</div></section>`;
  }).join('');
}

/** This presentation model is ours, not the hcom JSON schema. No inferred completion. */
export function normalizeModel(input) {
  const ids=new Set();
  const agents=(Array.isArray(input?.agents)?input.agents:[]).map(a=>{
    if(!isRecord(a))throw new Error('Each outer agent must be an object with a stable id');
    if(typeof a.id!=='string'||!a.id.trim()||ids.has(a.id))throw new Error('Each outer agent needs a unique nonempty stable id');
    ids.add(a.id);
    const state=Object.hasOwn(STATE_LABELS,a.state)?a.state:'unknown';
    return {
      id:a.id,incarnation:incarnationOf(a.incarnation),
      sessionId:text(a.sessionId)||null,name:text(a.name)||a.id,provider:text(a.provider)||'Unknown harness',
      variant:isKnownVariant(a.variant) ? a.variant : variantForProvider(text(a.provider)||text(a.name),a.id),state,rawState:text(a.rawState)||text(a.state),stateDetail:text(a.stateDetail),observedAt:text(a.observedAt),
      task:text(a.task),artifact:text(a.artifact),resolution:text(a.resolution),
      capacity:isRecord(a.capacity) ? a.capacity : null,
      tokens:normalizeTokens(a.tokens),
      children:Array.isArray(a.children)&&a.children.every(isRecord)?a.children.map(normalizeChild):null,
      thread:Array.isArray(a.thread)?a.thread.filter(isRecord).slice(-50).map(normalizeThreadItem):[],
    };
  });
  // generation: which record of the room this model was read from. A host whose record can be reset
  // (message ids then start over) passes a whole number that goes up with every reset; null means not
  // told. A number that went down, or one missing on either side, says only that the record is not confirmed.
  return { title:text(input?.title)||'Swarm',demo:input?.demo===true,generation:Number.isInteger(input?.generation)?input.generation:null,agents,room:normalizeRoom(input?.room),ams:normalizeAms(input?.ams),who:normalizeWho(input?.who),council:normalizeCouncil(input?.council) };
}

// M1: whom to ask, from what birds did (bridge: adapter/findings.mjs whoKnows). Read by type; a
// malformed row is dropped, never guessed at.
function normalizeWho(rows) {
  const list=(v,f)=>Array.isArray(v)?v.filter(isRecord).slice(0,50).map(f):[];
  return (Array.isArray(rows)?rows:[]).filter(r=>isRecord(r)&&text(r.handle)).slice(0,12).map(r=>({
    handle:text(r.handle),
    threads:list(r.threads,t=>({thread:text(t.thread),messages:Number(t.messages)||0})),
    files:list(r.files,f=>({path:text(f.path),sha:text(f.sha)})),
    findings:list(r.findings,f=>({id:Number(f.id)||null,kind:f.kind==='finding'?'finding':'guess',claim:text(f.claim)})),
    verdicts:list(r.verdicts,v=>({id:Number(v.id)||null,verdict:text(v.verdict)})),
  }));
}

function renderWho(who, ui) {
  if(!who.length)return '';
  const open=(ui.roomSections instanceof Set?ui.roomSections:new Set()).has('who');
  const few=(items,f,n=3)=>items.slice(0,n).map(f).join(', ')+(items.length>n?` +${items.length-n}`:'');
  const row=r=>{
    const finds=r.findings.filter(f=>f.kind==='finding'),guesses=r.findings.length-finds.length;
    const parts=[
      r.files.length&&`committed ${few(r.files,f=>`<code>${esc(f.path)}</code>`)}`,
      finds.length&&`found ${few(finds,f=>`#${f.id}`)}`,
      guesses&&`${guesses} guess${guesses===1?'':'es'}`,
      r.verdicts.length&&`judged ${few(r.verdicts,v=>`${esc(v.verdict)} #${v.id}`)}`,
      r.threads.length&&`worked ${few(r.threads,t=>`#${esc(t.thread)} (${t.messages})`)}`,
    ].filter(Boolean);
    return `<li><strong>@${esc(r.handle)}</strong> <span class="sb-caption">${parts.join(' · ')}</span></li>`;
  };
  return `<section class="sb-room" aria-label="Whom to ask"><button type="button" class="sb-room-toggle" data-action="room-section" data-section="who" data-focus="room:who" aria-expanded="${open}">Whom to ask (${who.length})</button><p class="sb-caption">From what birds did: threads, files git flight committed, findings, verdicts. Never titles.</p>${open?`<ul class="sb-room-list">${who.map(row).join('')}</ul>`:''}</section>`;
}

/**
 * Evidence wording -> pill tone. The adapter states its verdict first ("replied by …",
 * "acknowledged by …", "routed to …"); only that leading verdict counts, so agent handles or
 * thread names containing evidence words cannot change the tone. An optional "simulated ·"
 * demo prefix is allowed. Anything else is unverified.
 */
export function evidenceTone(evidence) {
  const s=String(evidence||'').trim().toLowerCase().replace(/^simulated\s*[·:\-]\s*/,'');
  if(/^replied\b/.test(s))return 'replied';
  if(/^acknowledged\b/.test(s))return 'acknowledged';
  if(/^routed\b/.test(s))return 'routed';
  return 'unverified';
}

/** Roster filter: state pill AND case-insensitive search over name, provider and task. */
export function filterAgents(model, ui={}) {
  const state=FILTER_STATES.includes(ui.stateFilter)?ui.stateFilter:'all';
  const q=text(ui.search).trim().toLowerCase();
  return model.agents.filter(a=>(state==='all'||a.state===state)&&(!q||[a.name,a.provider,a.task].some(v=>v.toLowerCase().includes(q))));
}

function stateCounts(agents){const c={};for(const a of agents)c[a.state]=(c[a.state]||0)+1;return c;}

export const VIEWS = Object.freeze(['agents','activity','room']);
const VIEW_LABELS = { agents:'Agents',activity:'Activity',room:'Room' };
const ROOM_SECTIONS = ['handoffs','criteria','decisions','who'];
const FEED_PAGE = 40, STRIP_MAX = 8, KIDS_MAX = 8, CHIP_MAX = 12, LONG_TEXT = 320;
const viewOf = ui => VIEWS.includes(ui.view) ? ui.view : 'agents';
const openSet = ui => ui.open instanceof Set ? ui.open : new Set();
// Display-only marks on already-escaped text: `code` and **bold**, nothing else. A mark stays on
// one line and never opens inside a word, so a path glob such as src/**/x.ts is left alone.
export function richText(value) {
  const codes=[];
  const held=esc(value).replace(/\u0000/g,'').replace(/`([^`\n]{1,200})`/g,(_,c)=>`\u0000${codes.push(c)-1}\u0000`);
  return held.replace(/(^|[\s(\[;])\*\*([^\s*][^*\n]{0,200}?)\*\*(?=$|[\s.,;:!?)\]&])/g,'$1<strong>$2</strong>').replace(/\u0000(\d+)\u0000/g,(_,i)=>`<code>${codes[+i]}</code>`);
}
// A long text is clamped by CSS and gets one toggle; the whole text is always in the markup.
const isLong = (s,limit=LONG_TEXT) => s.length>limit||s.split('\n').length>5;
const clampClass = (long,open) => long&&!open ? ' sb-clamp' : '';
const moreToggle = (key,open,where='') => `<button type="button" class="sb-link sb-more" data-action="more" data-key="${esc(key)}" data-focus="more:${esc(where+key)}" aria-expanded="${open}">${open?'Show less':'Show more'}</button>`;
const hash = s => { let h=5381; for(let i=0;i<s.length;i++)h=((h<<5)+h+s.charCodeAt(i))|0; return (h>>>0).toString(36); };
const msgKey = m => m.id!==null ? 'id:'+m.id : 'x:'+hash([m.from,m.kind,m.thread,m.body].join('\u0001'));

function renderChips(room, ui) {
  if(!room.threads.length)return '';
  const tf=ui.threadFilter||null,all=room.threads,expanded=all.length<=CHIP_MAX||openSet(ui).has('chips');
  const shown=expanded?all:all.filter((t,i)=>i<CHIP_MAX||t.name===tf);
  const more=all.length>CHIP_MAX?`<button type="button" class="sb-link sb-more" data-action="more" data-key="chips" data-focus="more:chips" aria-expanded="${expanded}">${expanded?'Fewer threads':`+${all.length-shown.length} more`}</button>`:'';
  return `<div class="sb-chips" role="radiogroup" aria-label="Filter conversation by thread"><button type="button" class="sb-chip" role="radio" aria-checked="${!tf}" data-action="thread-filter" data-thread="" data-focus="chip-all">All</button>${shown.map(t=>`<button type="button" class="sb-chip" role="radio" aria-checked="${tf===t.name}" data-action="thread-filter" data-thread="${esc(t.name)}" data-focus="chip:${esc(t.name)}">#${esc(t.name)}${t.messageCount!==null?` <span class="sb-count">${t.messageCount}</span>`:''}${t.unacknowledgedCount?` <span class="sb-count sb-count-warn" title="unacknowledged">${t.unacknowledgedCount}</span>`:''}</button>`).join('')}${more}</div>`;
}

function renderRoom(room, ui) {
  const now=nowOf(ui),open=openSet(ui);
  const openCount=room.openRequests.filter(r=>r.status==='open').length,claimed=room.openRequests.filter(r=>r.status==='claimed').length;
  const stale=room.openRequests.filter(r=>(r.status==='open'||r.status==='claimed')&&r.ts!==null&&now-r.ts>STALE_AFTER_MS).length;
  const expanded=ui.roomOpen===true,sections=ui.roomSections instanceof Set?ui.roomSections:new Set();
  const section=(id,label,items,renderItem,tag='ul')=>items.length?`<button type="button" class="sb-room-toggle" data-action="room-section" data-section="${id}" data-focus="room:${id}" aria-expanded="${sections.has(id)}">${label} (${items.length})</button>${sections.has(id)?`<${tag} class="sb-room-list">${items.map(renderItem).join('')}</${tag}>`:''}`:'';
  const request=(r,i)=>{
    const key='req:'+(r.eventId??i),long=isLong(r.body),isOpen=open.has(key);
    return `<li><span class="sb-req" data-status="${r.status}">${r.status==='open'?'Open':r.status==='claimed'?'Claimed':'Unknown'}</span> ${ageBadge(r.ts,now)} <span class="sb-caption">${esc(r.from)||'unknown sender'}${r.thread?' · #'+esc(r.thread):''}${r.claimedBy?' · claimed by '+esc(r.claimedBy):''}${r.status==='open'&&r.respondedBy.length?' · replies from '+esc(r.respondedBy.join(', '))+', no claim yet':''}</span><p class="sb-req-body${clampClass(long,isOpen)}">${richText(r.body)}</p>${long?moreToggle(key,isOpen):''}</li>`;
  };
  const requests=room.openRequests.length?`<ul class="sb-requests">${room.openRequests.map(request).join('')}</ul>`:'<p class="sb-caption">No open help requests observed.</p>';
  const handoff=h=>`<li>${handoffPending(h)?ageBadge(h.ts,now)+' ':''}${esc(h.from)||'unknown'} → ${esc(h.to.join(', '))||'unaddressed'}${h.thread?' · #'+esc(h.thread):''}${h.artifact?` · <code>${esc(h.artifact)}</code>`:''}${h.nextAction?`<br><span class="sb-caption">Next: ${esc(h.nextAction)}</span>`:''}${h.acknowledgedBy.length?`<br><span class="sb-caption">Acknowledged by ${esc(h.acknowledgedBy.join(', '))}</span>`:''}</li>`;
  const body=expanded?`<div class="sb-room-body"><h4>Help requests</h4>${requests}${section('handoffs','Handoffs',room.handoffs,handoff)}${section('criteria','Acceptance criteria',room.finishedMeans,m=>`<li>${esc(m)}</li>`,'ol')}${section('decisions','Decisions',room.decisions,d=>`<li>${esc(d)}</li>`)}</div>`:'';
  const goalLong=isLong(room.goal),goalOpen=open.has('goal');
  return `<section class="sb-room" aria-label="Project room"><div class="sb-room-head"><button type="button" class="sb-room-toggle" data-action="room-toggle" data-focus="room-toggle" aria-expanded="${expanded}">Project room</button>${room.openRequests.length?`<span class="sb-help" data-open="${openCount>0}"${stale?' data-stale="true"':''}>${openCount} open · ${claimed} claimed${stale?` · ${stale} stale`:''}</span>`:''}</div><p class="sb-room-goal${clampClass(goalLong,goalOpen)}">${room.goal?richText(room.goal):'No goal recorded.'}</p>${goalLong?moreToggle('goal',goalOpen):''}${body}</section>`;
}

/**
 * The single "Next" item: the oldest unclaimed open request, else the oldest unacknowledged
 * handoff. Items without a timestamp keep their room order after timestamped ones.
 */
/** A handoff still awaits a reply until every addressed recipient has acknowledged it.
 * The bridge's awaitingReply (computed on canonical ids, before display labels) wins: two
 * handles can share one label, so labels alone cannot prove who acknowledged. */
export function handoffPending(h) {
  if(typeof h?.awaitingReply==='boolean')return h.awaitingReply;
  const to=new Set(h?.to||[]);if(!to.size)return true;
  return new Set((h.acknowledgedBy||[]).filter(a=>to.has(a))).size<to.size;
}
export function nextAction(room) {
  if(!room)return null;
  const byAge=list=>list.map((x,i)=>({x,i})).sort((a,b)=>(a.x.ts??Infinity)-(b.x.ts??Infinity)||a.i-b.i).map(e=>e.x);
  const req=byAge(room.openRequests.filter(r=>r.status==='open'&&!r.claimedBy))[0];
  if(req)return {kind:'request',from:req.from,thread:req.thread,ts:req.ts,eventId:req.eventId};
  const h=byAge(room.handoffs.filter(handoffPending))[0];
  return h?{kind:'handoff',from:h.from,to:h.to,thread:h.thread,ts:h.ts,eventId:h.eventId}:null;
}
function renderNext(room, ui) {
  const n=nextAction(room);if(!n)return '';
  const who=n.kind==='request'?`${esc(n.from)||'unknown'} needs help`:`Handoff ${esc(n.from)||'unknown'} → ${esc(n.to.join(', '))||'unaddressed'}`;
  return `<div class="sb-next"><button type="button" class="sb-next-chip" data-action="next" data-kind="${n.kind}" data-thread="${esc(n.thread)}" data-focus="next"><span class="sb-next-label">Next</span> ${who}${n.thread?` · #${esc(n.thread)}`:''} ${ageBadge(n.ts,nowOf(ui))}</button></div>`;
}

export const CARD_LANES = Object.freeze(['todo','doing','review','done']);
const LANE_LABELS = { todo:'To do',doing:'Doing',review:'Review',done:'Done' };
const BADGE_LABELS = { '?':'Asking for input — needs reply','!':'Changes requested — issue found','⇄':'In handoff — awaiting review','✓':'Independently verified' };
const BADGE_CUES = { '?':'💬 Needs input','!':'⚠️ Changes requested','⇄':'⇄ In handoff','✓':'✓ Verified' };
// R4: a "!" on a card that still waits for its verdict (or its merge) is the owner's own report of an open
// issue. Nobody asked for changes, so it does not say so and carries no warning.
const OPEN_ISSUE = Object.freeze({ label:'Owner reported an open issue — waiting for a verdict', cue:'! Open issue' });
/** An archive keeps its newest 50 entries plus the true total, so the renderer counts every
 * entry and shows the latest ones even when the adapter sent more than are kept. */
function archived(key,value,map,keep){
  const all=Array.isArray(value)?value.filter(isRecord).map(map).filter(keep):[];
  return {[key]:all.slice(-50),[key+'Total']:all.length};
}
/** Card focus is display-only: fields are copied as given, nothing about the lane is inferred. */
function normalizeFocus(opts) {
  const c=isRecord(opts.card)?opts.card:{};
  const id=text(opts.cardId)||text(c.id);if(!id)return null;
  const closed=c.lane==='closed';
  const lane=closed||CARD_LANES.includes(c.lane)?c.lane:null;
  const progress=!closed&&Number.isFinite(c.progress)?Math.max(0,Math.min(100,Math.round(c.progress))):null;
  return {cardId:id,title:(text(c.label)||text(c.title)).slice(0,120)||id,lane,badge:!closed&&Object.hasOwn(BADGE_LABELS,c.badge)?c.badge:null,openIssue:!closed&&c.badge==='!'&&(c.waitingOn==='review'||c.waitingOn==='merge'),progress,
    provenance:isRecord(c.provenance)?c.provenance:null,freshness:isRecord(c.freshness)?c.freshness:null,
    what:text(c.what),next:text(c.next),
    closedAs:closed?(c.closedAs==='not-started'?'not-started':'unverified'):null,
    thread:threadName(opts.thread)||threadName(c.thread),ownerId:text(c.ownerId),reviewerId:text(c.reviewerId),artifact:text(c.artifact),waitingOn:closed?'':text(c.waitingOn),awaitingId:closed?'':text(c.awaitingId),verifiedBy:closed?'':text(c.verifiedBy),cancelled:c.lane==='cancelled',
    judgedBy:text(c.judgedBy),counterfactuals:count(c.counterfactuals),ideaBasinRisk:!closed&&c.ideaBasinRisk===true,
    ...archived('candidates',c.candidates,x=>({by:text(x.by),summary:text(x.summary).slice(0,240)}),x=>x.summary),
    ...archived('objections',c.objections,x=>({by:text(x.by),reason:text(x.reason).slice(0,240)}),x=>x.reason)};
}
function renderFocus(f, model, now) {
  if(!f)return '';
  const nameOf=id=>model.agents.find(a=>a.id===id)?.name||id;
  const at=CARD_LANES.indexOf(f.lane);
  const closed=f.lane==='closed';
  const discs=CARD_LANES.map((l,i)=>`<li data-stage="${at<0?'unknown':i<at?'past':i===at?'current':'future'}"${i===at?' aria-current="step"':''}><span class="sb-cf-disc" aria-hidden="true"></span>${LANE_LABELS[l]}</li>`).join('');
  const WAIT={input:'input',review:'review',rework:'rework'};
  const who=id=>esc(id==='room'?'room record':nameOf(id)||'unknown');
  const status=[f.judgedBy&&`Judged by ${who(f.judgedBy)}`,f.verifiedBy&&f.verifiedBy!==f.judgedBy&&`Verified by ${who(f.verifiedBy)}`,f.counterfactuals>0&&plural(f.counterfactuals,'counterfactual'),f.waitingOn&&`Waiting on ${esc(WAIT[f.waitingOn]||f.waitingOn)}${f.awaitingId?` from ${esc(nameOf(f.awaitingId))}`:''}`,f.reviewerId&&`Reviewer ${esc(nameOf(f.reviewerId))}`,f.artifact&&`<code>${esc(f.artifact)}</code>`].filter(Boolean);
  if(!status.length&&f.ownerId)status.push(`Owner ${esc(nameOf(f.ownerId))}`);
  const evidence=cardEvidence(f,now);
  const source=evidence.href?`<a class="sb-card-source" data-focus="card-source" href="${esc(evidence.href)}" target="_blank" rel="noopener">${esc(evidence.label)}</a>`:esc(evidence.label);
  const updated=evidence.date?`<time datetime="${esc(evidence.date)}" title="${esc(evidence.date)}">${esc(evidence.update)}</time>`:esc(evidence.update);
  const origin=f.absent?'':`<p class="sb-caption">${source} · ${updated}${evidence.live?' · Live':''}</p>`;
  const details=f.what?`<p class="sb-caption">${esc(f.what)}</p>`:'';
  const next=f.next?`<p class="sb-caption">${esc(f.next)}</p>`:'';
  // Archive: newest last, the latest 5 shown; older entries are counted, never dropped silently.
  const archive=(label,list,body,total=list.length)=>list.length?`<div class="sb-cf-archive"><span class="sb-caption">${label} (${total})${total>5?` · latest 5`:''}</span><ul>${list.slice(-5).map(x=>`<li><strong>${who(x.by)}:</strong> ${esc(body(x))}</li>`).join('')}</ul></div>`:'';
  return `<section class="sb-card-focus" aria-label="Focused card"><div class="sb-cf-head"><strong>${esc(f.title)}</strong>${f.badge?` <span class="sb-cf-badge" data-badge="${esc(f.badge)}" title="${esc(f.openIssue?OPEN_ISSUE.label:BADGE_LABELS[f.badge])}">${esc(f.openIssue?OPEN_ISSUE.cue:BADGE_CUES[f.badge]||f.badge)}</span>`:''}${f.thread?` <span class="sb-caption">#${esc(f.thread)}</span>`:''}${f.progress!==null?` <span class="sb-caption">${f.progress}%</span>`:''}<button type="button" class="sb-cf-clear" data-action="clear-card" data-focus="clear-card" aria-label="Clear card focus">×</button></div>${closed?`<p class="sb-caption">Closed · ${f.closedAs==='not-started'?'not started':'unverified'}</p>`:`<ol class="sb-cf-stages">${discs}</ol>${at<0?`<p class="sb-caption">${f.absent?'Not on the board at this point.':f.cancelled?'Cancelled: retired from the board.':'Lane not reported.'}</p>`:''}`}${details}${status.length?`<p class="sb-caption">${status.join(' · ')}</p>`:''}${origin}${next}${f.ideaBasinRisk?'<p class="sb-ams-warn">Idea-basin risk: backtrack and propose a new candidate.</p>':''}${archive('Candidates',f.candidates,x=>x.summary,f.candidatesTotal)}${archive('Objections',f.objections,x=>x.reason,f.objectionsTotal)}</section>`;
}

// One stream over every agent's thread. A message held by several agents appears once (by id, or
// by its content when it has none). Numeric ids come newest first, compared as whole numbers of any
// length; the rest follow in roster order. `holder` is the first agent seen holding the message.
export function activityFeed(model, threadFilter=null) {
  // One message, held by several agents, appears once, as its first copy. Copies that disagree
  // about who wrote it, how a reply refers to it or which #thread it is in are a conflict: the
  // message is still shown, but nothing is offered that would address a reply to it.
  const seen=new Map(),items=[],sig=m=>JSON.stringify([m.author?agentKey(m.author):null,m.replyId,m.thread]);
  for(const holder of model.agents)for(const m of holder.thread){
    const key=msgKey(m),first=seen.get(key);
    if(first){if(sig(first.m)!==sig(m))first.conflict=true;continue;}
    const item={m,key,holder,conflict:false,seq:m.id!==null&&/^\d{1,60}$/.test(m.id)?BigInt(m.id):null,order:items.length};
    seen.set(key,item);items.push(item);
  }
  return (threadFilter?items.filter(e=>e.m.thread===threadFilter):items).sort((a,b)=>(a.seq===null)-(b.seq===null)||(a.seq===null||a.seq===b.seq?0:b.seq>a.seq?1:-1)||a.order-b.order);
}
/** Roster lookups for the stream: by agent id, and by a display name that exactly one agent bears. */
function rosterIndex(model) {
  const byId=new Map(model.agents.map(a=>[a.id,a])),byName=new Map();
  for(const a of model.agents)byName.set(a.name,byName.has(a.name)?null:a);
  return {byId,byName};
}
/**
 * The one-click reply the stream offers for a feed item, or null: who it goes to (the agent whose
 * current id, incarnation and session the message records as its author) and what it carries. The
 * stream draws its Reply buttons from this and the composer checks its stream reply against this,
 * so the two cannot disagree. A name is never enough: the same handle outlives its sessions.
 */
function streamReply(item, who) {
  const m=item.m;
  if(item.conflict||!m.author||!m.replyId)return null;
  const agent=who.byId.get(m.author.id);
  return agent&&agentKey(agent)===agentKey(m.author)?{agent,key:agentKey(agent),event:item.key,replyId:m.replyId,thread:m.thread||''}:null;
}
const face=(a,size,ui,chick=false,state=a.state)=>renderStarlingSvg({variant:a.variant,size,chick,expression:expressionFor(state),decorative:true,theme:ui.theme});

/** One message card, shared by an agent's conversation ("thread") and the room feed ("feed"). */
function renderMessage(m, o) {
  const tone=evidenceTone(m.evidence),key=msgKey(m),long=isLong(m.body),isOpen=o.open.has(key);
  const tag=m.thread?` <button type="button" class="sb-tag" data-action="thread-filter" data-thread="${esc(m.thread)}" data-focus="${o.where}-tag:${esc(key)}" title="Show only #${esc(m.thread)}">#${esc(m.thread)}</button>`:'';
  const foot=(o.reply||'')+(long?moreToggle(key,isOpen,o.where+':'):'');
  // The bridge's kind may already end in "#thread": the thread is said once, as the tag.
  const kind=m.thread&&m.kind.endsWith('#'+m.thread)?m.kind.slice(0,-m.thread.length-1).trim():m.kind;
  return `<li data-tone="${tone}">${o.face||''}<div class="sb-msg"><div class="sb-thread-head"><strong>${esc(m.from)||'Unknown sender'}</strong>${kind?` <span class="sb-msg-kind">${esc(kind)}</span>`:''}${tag} <span class="sb-pill" data-tone="${tone}" title="${esc(m.evidence)}">${esc(m.evidence)}</span></div><p class="sb-msg-body${clampClass(long,isOpen)}">${richText(m.body)}</p>${foot?`<div class="sb-msg-foot">${foot}</div>`:''}</div></li>`;
}

function renderTabs(model, ui, view) {
  const id=esc(ui.inputId),room=model.room;
  const unack=room?room.threads.reduce((n,t)=>n+(t.unacknowledgedCount||0),0):0;
  const waiting=room?room.openRequests.filter(r=>r.status==='open'&&!r.claimedBy).length:0;
  const risk=!!model.ams&&(model.ams.groupthinkRisk||model.ams.ideaBasinCards.length>0);
  const why=[waiting&&plural(waiting,'open help request'),risk&&'AMS risk'].filter(Boolean).join(' · ');
  const extra={agents:`<span class="sb-count">${model.agents.length}</span>`,
    activity:unack?`<span class="sb-count sb-count-warn" title="${unack} unacknowledged">${unack}</span>`:'',
    room:why?`<span class="sb-tab-dot" title="${why}"></span><span class="sb-vh">${why}</span>`:''};
  return `<div class="sb-tabs" role="tablist" aria-label="Inspector views">${VIEWS.map(v=>`<button type="button" class="sb-tab" role="tab" id="${id}-tab-${v}" aria-selected="${v===view}" aria-controls="${id}-panel-${v}" tabindex="${v===view?0:-1}" data-action="view" data-view="${v}" data-focus="tab:${v}">${VIEW_LABELS[v]}${extra[v]?' '+extra[v]:''}</button>`).join('')}</div>`;
}

/** Activity: the #thread chips, then (only while this view is on screen) the cross-agent feed. */
function renderActivity(model, ui, capabilities, view) {
  const chips=model.room?renderChips(model.room,ui):'';
  if(view!=='activity')return chips;
  const tf=ui.threadFilter||null,open=openSet(ui),all=activityFeed(model,tf),who=rosterIndex(model);
  const limit=Number.isSafeInteger(ui.feedLimit)&&ui.feedLimit>0?ui.feedLimit:FEED_PAGE,shown=all.slice(0,limit);
  const note=`<p class="sb-caption sb-feed-note">${tf?`#${esc(tf)} · `:''}${plural(all.length,'message')}${all.length>1?' · newest first':''}${tf?` <button type="button" class="sb-link" data-action="thread-filter" data-thread="" data-focus="feed-clear">Show all</button>`:''}</p>`;
  // Reply here is one click, so it is offered only where streamReply() names a recipient. A name
  // that exactly one agent bears still shows that agent's face and opens its workspace.
  const items=shown.map(item=>{
    const {m,key:mk}=item,name=m.from.trim(),offer=streamReply(item,who);
    const agent=offer?.agent||(m.author?who.byId.get(m.author.id):who.byName.get(name))||null,key=agent?agentKey(agent):'';
    const other=!item.conflict&&!!m.author&&!!agent&&key!==agentKey(m.author);
    const why=item.conflict?'The copies of this message in the room disagree about it, so Reply is not offered here.':other?`This message was written by another session of ${agent?.name}.`:!m.author?'This message does not record which session wrote it, so Reply is not offered here.':'This message cannot be referenced in a reply.';
    const action=!agent?'':offer
      ?`<button type="button" class="sb-reply" data-action="feed-reply" data-key="${esc(offer.key)}" data-event="${esc(offer.event)}" data-id="${esc(offer.replyId)}" data-thread="${esc(offer.thread)}" data-focus="feed-reply:${esc(offer.replyId)}" title="Reply to ${esc(agent.name)}" ${capabilities.send&&!ui.pending.has(key)?'':'disabled'}>Reply</button>`
      :`<button type="button" class="sb-link sb-open" data-action="feed-open" data-key="${esc(key)}" data-focus="feed-open:${esc(mk)}" title="${esc(why)} Opens ${esc(agent.name)}'s conversation; nothing is addressed. An unsent draft there is kept as it is.">Open ${esc(agent.name)}</button>${other?'<span class="sb-caption">written by another session</span>':''}`;
    const avatar=agent?`<span class="sb-msg-face" data-variant="${esc(agent.variant)}">${face(agent,24,ui)}</span>`:`<span class="sb-msg-face sb-msg-mono" aria-hidden="true">${esc((name[0]||'?').toUpperCase())}</span>`;
    return renderMessage(m,{where:'feed',open,reply:action,face:avatar});
  }).join('');
  const unsigned=all.some(e=>e.m.replyId)&&!all.some(e=>e.m.author)?'<p class="sb-caption sb-feed-why">No message here records which session wrote it, so the stream offers Open instead of Reply.</p>':'';
  const older=all.length>shown.length?`<div class="sb-feed-more"><button type="button" data-action="feed-older" data-focus="feed-older">Show ${Math.min(FEED_PAGE,all.length-shown.length)} older</button><span class="sb-caption">${shown.length} of ${all.length} shown</span></div>`:'';
  return `${chips}${note}${unsigned}${shown.length?`<ul class="sb-feed">${items}</ul>`:`<p class="sb-empty">${tf?'No messages in this thread from the agents in this room.':'No observed conversation yet.'}</p>`}${older}`;
}

function renderDetail(selected, ui, capabilities, demo) {
  const key=agentKey(selected),expanded=ui.expanded.has(key),pending=ui.pending.has(key),open=openSet(ui);
  const hasBinding=selected.incarnation!==null&&selected.sessionId!==null;
  const meta=ui.meta?.get?.(key)||{};
  const now=nowOf(ui);
  // Hero: who this is, what state it is in, and the way into its native session.
  const seenAt=tsMs(selected.observedAt),seenAge=seenAt===null?null:formatAge(now-seenAt);
  const observed=!selected.observedAt?'Observation time not supplied':seenAge?`<span title="${esc(selected.observedAt)}">Observed ${seenAge==='<1m'?'just now':seenAge+' ago'}</span>`:'Observed '+esc(selected.observedAt);
  const statusKey='status:'+key,statusLong=isLong(selected.stateDetail,200),statusOpen=open.has(statusKey);
  const hero=`<header class="sb-hero"><span class="sb-hero-face">${face(selected,36,ui)}</span><div class="sb-hero-id"><h3>${esc(selected.name)} <span class="sb-state" data-state="${selected.state}">${STATE_LABELS[selected.state]}</span></h3><p class="sb-caption">${esc(selected.provider)} · ${observed}</p></div><button type="button" class="sb-hero-open" data-action="open" data-focus="open" ${!capabilities.open||!hasBinding?'disabled':''}>Open native session</button></header><p class="sb-hero-status${clampClass(statusLong,statusOpen)}">${esc(selected.stateDetail)||'No further status evidence.'}</p>${statusLong?moreToggle(statusKey,statusOpen):''}`;
  const taskKey='task:'+key,taskLong=isLong(selected.task),taskOpen=open.has(taskKey);
  const capacity=selected.capacity?`<p class="sb-caption">${esc(weeklyCapacityLabel(selected,now))}</p>`:'';
  const task=`<div class="sb-task"><h4>Current task</h4><p class="sb-task-text${clampClass(taskLong,taskOpen)}">${selected.task?richText(selected.task):'No task reported.'}</p>${taskLong?moreToggle(taskKey,taskOpen):''}${selected.artifact?`<p class="sb-task-out"><span class="sb-caption">Deliverable</span> <code>${esc(selected.artifact)}</code></p>`:''}${selected.resolution?`<p class="sb-task-out"><span class="sb-caption">Resolution</span> ${esc(selected.resolution)}</p>`:''}${capacity}</div>`;
  const tokens=renderTokens(selected,ui);
  // Fledglings: the agent's reported native children, one scannable card each.
  const kid=c=>{
    const role=c.role||c.kind||'';
    const bits=[role&&!c.name.toLowerCase().includes(role.toLowerCase())?role:'',typeof c.steps==='number'?plural(c.steps,'step'):'',typeof c.turnsCompleted==='number'&&c.turnsCompleted>0?plural(c.turnsCompleted,'turn'):'',c.model?`${c.model}${c.effort?` (${c.effort})`:''}`:''].filter(Boolean).join(' · ');
    return `<li class="sb-kid" data-state="${esc(c.state)}"><span class="sb-kid-face">${face(selected,22,ui,true,c.state)}</span><div class="sb-kid-main"><div class="sb-kid-head"><strong title="${esc(c.name)}">${esc(c.name)}</strong>${c.lastActiveAt?ageBadge(c.lastActiveAt,now):''}</div><p class="sb-kid-meta"><span class="sb-state" data-state="${esc(c.state)}">${STATE_LABELS[c.state]}</span>${bits?` <span class="sb-caption" title="${esc(bits)}">· ${esc(bits)}</span>`:''}</p>${c.summary?`<p class="sb-kid-sum">${richText(c.summary)}</p>`:''}</div></li>`;
  };
  const count=selected.children?.length??0,kidsKey='kids:'+key,allKids=count<=KIDS_MAX||open.has(kidsKey);
  const kidList=expanded&&count?`<ul class="sb-kid-grid">${(allKids?selected.children:selected.children.slice(0,KIDS_MAX)).map(kid).join('')}</ul>${count>KIDS_MAX?`<button type="button" class="sb-link sb-more" data-action="more" data-key="${esc(kidsKey)}" data-focus="more:${esc(kidsKey)}" aria-expanded="${allKids}">${allKids?`Show first ${KIDS_MAX}`:`Show all ${count}`}</button>`:''}`:'';
  const kids=`<div class="sb-kids"><div class="sb-kids-head"><h4>Fledglings</h4>${selected.children===null?'<p class="sb-caption">Native children are not exposed by this snapshot.</p>':`<button type="button" data-action="children" data-focus="children" aria-expanded="${expanded&&count>0}"${count?'':' disabled'}>${count} reported native children</button>`}</div>${kidList}</div>`;
  // Conversation with this agent, newest at the bottom beside the composer.
  const tf=ui.threadFilter||null,items=tf?selected.thread.filter(m=>m.thread===tf):selected.thread;
  const canReply=!!capabilities.send&&hasBinding;
  const threadNote=tf?`<p class="sb-caption sb-thread-note">Showing #${esc(tf)}: ${items.length} of ${selected.thread.length} messages. <button type="button" class="sb-link" data-action="thread-filter" data-thread="" data-focus="clear-thread">Show all</button></p>`:'';
  const thread=items.length?`<ul class="sb-thread">${items.map(m=>renderMessage(m,{where:'thread',open,reply:m.replyId?`<button type="button" class="sb-reply" data-action="reply" data-event="${esc(msgKey(m))}" data-id="${esc(m.replyId)}" data-thread="${esc(m.thread||'')}" data-focus="reply:${esc(m.replyId)}" ${canReply&&!pending?'':'disabled'}>Reply</button>`:m.id?'<span class="sb-caption">Reply unavailable: unverified provenance.</span>':''})).join('')}</ul>`:tf?'<p class="sb-caption">No messages from this agent in this thread.</p>':'<p class="sb-caption">No observed conversation yet.</p>';
  const replying=meta.replyTo?`<p class="sb-replying">Replying to #${esc(meta.replyTo)} <button type="button" class="sb-link" data-action="clear-reply" data-focus="clear-reply">Cancel reply</button></p>`:'';
  // What the composer itself did to this draft's addressing (a reply withdrawn, a draft kept): said beside the draft.
  const noticeText=ui.notice?.get?.(key)?.text||'',notice=noticeText?`<p class="sb-notice" role="status">${esc(noticeText)}</p>`:'';
  const broadcasting=ui.broadcasting instanceof Set&&ui.broadcasting.has(key);
  const broadcast=capabilities.broadcast?`<button type="button" data-action="broadcast" data-focus="broadcast" aria-disabled="${pending}">${broadcasting?'Broadcasting…':'Broadcast open request'}</button>`:'';
  const metaFields=`<div class="sb-meta"><label>Thread <input type="text" name="thread" data-focus="thread" maxlength="120" placeholder="optional" value="${esc(meta.thread||'')}" ${pending?'readonly':''}></label><label>Intent <select name="intent" data-focus="intent" ${pending?'disabled':''}><option value="">none</option>${INTENTS.map(i=>`<option value="${i}"${meta.intent===i?' selected':''}>${i}</option>`).join('')}</select></label></div>`;
  const form=`<form class="sb-form" aria-busy="${pending}"><label for="${esc(ui.inputId)}">Message ${esc(selected.name)}</label>${replying}${notice}<textarea id="${esc(ui.inputId)}" data-focus="message" name="message" rows="2" maxlength="4000" ${pending?'readonly':''}>${esc(ui.drafts.get(key)||'')}</textarea><div class="sb-compose">${metaFields}<div class="sb-actions">${broadcast}<button type="submit" data-focus="send" aria-disabled="${pending}" ${!capabilities.send||!hasBinding?'disabled':''}>${pending&&!broadcasting?'Sending…':demo?'Send demo message':'Send message'}</button></div></div><p class="sb-feedback" role="status">${esc(ui.feedback.get(key)||(!hasBinding?'Session binding unavailable.':!capabilities.send?'Message adapter not connected.':''))}</p></form>`;
  return `<section class="sb-detail" data-variant="${esc(selected.variant)}" aria-label="Selected agent">${hero}${task}${tokens}${kids}<div class="sb-convo"><h4>Conversation${selected.thread.length?` <span class="sb-count">${selected.thread.length}</span>`:''}</h4>${threadNote}${thread}${form}</div></section>`;
}

// Token mix: a thin segmented bar, then one row per category (the table view), then subagents under it.
function tokenBar(total,cats,cls='sb-tok-bar'){
  const segs=tokenMix(total,cats);
  return `<span class="${cls}" role="img" aria-label="${esc(segs.map(x=>`${x.label} ${Math.round(x.frac*100)}%`).join(', ')||'No tokens')}">${segs.map(x=>`<span data-cat="${x.key}" style="flex-grow:${x.frac.toFixed(4)}"></span>`).join('')}</span>`;
}
function swarmTokenCaption(agents){
  const {total,known,unknown}=swarmTokens(agents);
  if(!known&&!unknown)return '';
  return ` · <span class="sb-tok-swarm" title="Every model call of these agents and their subagents, cache re-reads included">${known?`${formatTokens(total)} tokens`:'tokens'}${unknown?` (${unknown} not reported)`:''}</span>`;
}
function renderTokens(selected,ui){
  const t=selected.tokens;
  if(!t)return '';
  const now=nowOf(ui),at=tsMs(t.asOf),age=at===null?'':formatAge(now-at);
  const from=[t.source&&`From ${t.source}`,age&&(age==='<1m'?'just now':`${age} ago`)].filter(Boolean).join(' · ');
  if(!t.known)return `<div class="sb-tokens"><h4>Tokens</h4><p class="sb-caption">Token use not reported by ${esc(harnessOf(selected))}${t.reason?`: ${esc(t.reason)}`:''}.</p></div>`;
  // Cache re-reads are most of every total, so the share of what the model generated sits beside it.
  const outSum=t.outputByCategory?TOKEN_CATEGORIES.reduce((a,k)=>a+t.outputByCategory[k],0):0;
  const gen=x=>!outSum?'':x.key==='uncategorised'?'–':`${Math.round((t.outputByCategory[x.key]||0)/outSum*100)}%`;
  const pct=f=>f>0&&f<0.01?'<1%':`${Math.round(f*100)}%`;
  const head=outSum?`<li class="sb-tok-colhead" aria-hidden="true"><span></span><span></span><span>Tokens</span><span>Share</span><span title="Share of the tokens the model generated (output), without context re-read from cache">Generated</span></li>`:'';
  const rows=head+tokenMix(t.total,t.byCategory).map(x=>`<li${outSum?' class="sb-tok-gen"':''}><span class="sb-tok-key" data-cat="${x.key}" aria-hidden="true"></span><span>${esc(x.label)}</span><span class="sb-tok-num">${formatTokens(x.value)}</span><span class="sb-tok-pct">${pct(x.frac)}</span>${outSum?`<span class="sb-tok-pct">${gen(x)}</span>`:''}</li>`).join('');
  const out=t.parts?.output,reread=t.parts?.cacheRead;
  const parts=[out!==null&&out!==undefined&&`${formatTokens(out)} generated`,reread&&t.total?`${Math.round(reread/t.total*100)}% re-read from cache`:'',t.turns!==null?plural(t.turns,'model call'):''].filter(Boolean).join(' · ');
  const kids=t.children.length?`<ul class="sb-tok-kids" aria-label="Subagent tokens">${t.children.map(c=>`<li><span class="sb-tok-kid-name" title="${esc([c.name,c.kind].filter(Boolean).join(' · '))}">${esc(c.name)}</span><span class="sb-tok-num">${c.total===null?'unreported':formatTokens(c.total)}</span>${c.total?tokenBar(c.total,c.byCategory,'sb-tok-bar sb-tok-bar-thin'):''}</li>`).join('')}</ul>`:'';
  const kidSum=t.children.reduce((s,c)=>s+(c.total||0),0);
  return `<div class="sb-tokens"><div class="sb-tok-head"><h4>Tokens</h4><span class="sb-tok-total">${formatTokens(t.total)}</span></div>${tokenBar(t.total,t.byCategory)}<ul class="sb-tok-rows">${rows}</ul>${parts?`<p class="sb-caption">${esc(parts)}</p>`:''}${kids?`<h5 class="sb-tok-sub">Subagents · ${formatTokens(kidSum)} more</h5>${kids}`:''}<p class="sb-caption">Each model call gets one category from its tools and text (rule: bridge/token-usage.mjs). Review counts only replies that open with VERDICT, ACCEPT, REJECT or OBJECTION, so it is a lower bound.</p>${from?`<p class="sb-caption">${esc(from)}</p>`:''}</div>`;
}

export function renderSwarmMarkup(model, ui, capabilities={}) {
  const view=viewOf(ui),id=esc(ui.inputId);
  const selected=model.agents.find(a=>agentKey(a)===ui.selectedKey);
  const stateFilter=FILTER_STATES.includes(ui.stateFilter)?ui.stateFilter:'all',search=text(ui.search);
  const filtering=stateFilter!=='all'||search.trim()!=='';
  const counts=stateCounts(model.agents);
  const visible=filtering?filterAgents(model,ui):model.agents;
  const roster=visible.map(a=>{
    const key=agentKey(a),kids=Array.isArray(a.children)&&a.children.length?`<span class="sb-sub" title="${a.children.length} reported native children">${a.children.length} sub</span>`:'';
    return `<button type="button" class="sb-row" data-variant="${esc(a.variant)}" data-action="select" data-key="${esc(key)}" data-focus="row:${esc(key)}" aria-pressed="${key===ui.selectedKey}"><span class="sb-avatar">${renderStarlingSvg({variant:a.variant,size:28,expression:expressionFor(a.state),decorative:true,theme:ui.theme})}</span><span class="sb-person"><span class="sb-name">${esc(a.name)}</span><span class="sb-provider">${esc(a.provider)}</span>${a.task?`<span class="sb-row-task">${esc(a.task)}</span>`:''}</span><span class="sb-state" data-state="${a.state}">${kids}${STATE_LABELS[a.state]}</span></button>`;
  }).join('');
  const filterBar=model.agents.length>=4||filtering?`<div class="sb-filter"><div class="sb-pills" role="radiogroup" aria-label="Filter agents by state">${FILTER_STATES.map(s=>`<button type="button" class="sb-pill-btn" role="radio" aria-checked="${stateFilter===s}" data-action="state-filter" data-state="${s}" data-focus="filter:${s}">${FILTER_LABELS[s]} <span class="sb-count">${s==='all'?model.agents.length:counts[s]||0}</span></button>`).join('')}</div><input type="search" class="sb-search" name="roster-search" data-focus="search" aria-label="Search agents by name, provider or task" placeholder="Search name, provider, task" value="${esc(search)}" autocomplete="off">${filtering?`<span class="sb-caption">${visible.length} of ${model.agents.length} shown</span>`:''}</div>`:'';
  // The roster folds away once an agent is chosen, so its workspace starts at the top of the panel.
  // It is open with nothing selected and when asked for; using its filter or search asks for it.
  // A filter outlives the fold, and the button then says how many agents it will show.
  const rosterOpen=!selected||ui.rosterOpen===true;
  const strip=model.agents.slice(0,STRIP_MAX);
  if(selected&&!strip.includes(selected))strip.push(selected);
  const birds=model.agents.length>1?`<div class="sb-birds" role="group" aria-label="Switch agent">${strip.map(a=>{
    const key=agentKey(a),n=Array.isArray(a.children)?a.children.length:0;
    return `<button type="button" class="sb-bird" data-variant="${esc(a.variant)}" data-state="${a.state}" data-action="bird" data-key="${esc(key)}" data-focus="bird:${esc(key)}" aria-pressed="${key===ui.selectedKey}" title="${esc(`${a.name} · ${a.provider} · ${STATE_LABELS[a.state]}`)}"><span class="sb-bird-face">${face(a,22,ui)}</span><span class="sb-bird-name">${esc(a.name)}</span><span class="sb-dot" aria-hidden="true"></span><span class="sb-vh">${STATE_LABELS[a.state]}</span>${n?`<span class="sb-bird-sub" title="${n} reported native children">+${n}</span>`:''}</button>`;
  }).join('')}<button type="button" class="sb-browse" data-action="toggle-roster" data-focus="toggle-roster" aria-expanded="${rosterOpen}" aria-controls="${id}-roster"${selected?'':' disabled'}>${filtering?`Browse ${visible.length} of ${model.agents.length}`:`Browse all (${model.agents.length})`}</button></div>`:'';
  const detail=selected?renderDetail(selected,ui,capabilities,model.demo):'<div class="sb-empty">Select an agent to inspect its work.</div>';
  const badges=BADGE_ORDER.filter(s=>counts[s]).map(s=>`<span class="sb-badge" data-state="${s}"><span class="sb-dot" aria-hidden="true"></span>${STATE_LABELS[s]} ${counts[s]}</span>`).join('');
  const empty=model.agents.length?'<div class="sb-empty">No agents match this filter.</div>':'<div class="sb-empty">No outer agents reported.</div>';
  const agentsBody=`<div class="sb-columns">${birds}<section class="sb-roster" id="${id}-roster" aria-label="Outer agents" data-open="${rosterOpen}">${filterBar}<div class="sb-list">${roster||empty}</div></section><div>${detail}</div></div>`;
  const roomBody=(model.ams?renderAms(model.ams):'')+renderCouncil(model.council||[],ui)+(model.room?renderRoom(model.room,ui):'')+renderWho(model.who||[],ui)||'<p class="sb-empty">No room brief or AMS health reported.</p>';
  // Every panel is in the markup; CSS shows the one named by data-view. Room comes first in source
  // order only so that nothing drawn (a bird avatar) precedes the room text; tabs name the visual order.
  const panel=(name,body)=>`<div class="sb-panel" data-panel="${name}" role="tabpanel" id="${id}-panel-${name}" aria-labelledby="${id}-tab-${name}"${name===view?'':' hidden'}>${body}</div>`;
  return `<header class="sb-head"><strong>${esc(model.title)}</strong><span class="sb-caption">${model.demo?'DEMO · ':''}${model.agents.length} outer agents${model.demo?' · simulated data':''}${swarmTokenCaption(model.agents)}</span>${badges?`<span class="sb-badges" aria-label="Agents by state">${badges}</span>`:''}</header>${renderFocus(ui.focus||null,model,nowOf(ui))}${renderNext(model.room,ui)}${renderTabs(model,ui,view)}<div class="sb-views" data-view="${view}">${panel('room',roomBody)}${panel('agents',agentsBody)}${panel('activity',renderActivity(model,ui,capabilities,view))}</div>`;
}

/** Handlers receive captured identity; the adapter must revalidate before acting. */
export function mountSwarm(root, initialModel, handlers={}) {
  let model=normalizeModel(initialModel),alive=true,paintedKey=null;
  const uid='sb-message-'+Math.random().toString(36).slice(2,10);
  const media=globalThis.matchMedia?.('(prefers-color-scheme: dark)');
  const noFocus=()=>({thread:null,key:null,prevKey:null,view:null,prevView:null});
  const ui={ selectedKey:model.agents[0]?agentKey(model.agents[0]):null,expanded:new Set(),drafts:new Map(),pending:new Set(),feedback:new Map(),theme:media?.matches?'dark':'light',inputId:uid,
    stateFilter:'all',search:'',threadFilter:null,roomOpen:false,roomSections:new Set(),meta:new Map(),notice:new Map(),broadcasting:new Set(),focus:null,focusOwned:noFocus(),
    view:'agents',rosterOpen:false,open:new Set(),feedLimit:FEED_PAGE,kidsSeen:new Set(),roomSeen:false,councilTab:new Map() };
  // Undo only what card focus itself selected; a filter, agent or view the user picked since then stays.
  const releaseFocus=()=>{
    const o=ui.focusOwned;
    if(o.thread&&ui.threadFilter===o.thread)ui.threadFilter=null;
    // Also when the card's agent left while its card was open (update() emptied the selection).
    if(o.key&&(ui.selectedKey===o.key||ui.selectedKey===null))ui.selectedKey=o.prevKey&&model.agents.some(a=>agentKey(a)===o.prevKey)?o.prevKey:null;
    if(o.view&&ui.view===o.view&&o.prevView)ui.view=o.prevView;
    ui.focusOwned=noFocus();
  };
  // Fledglings open by themselves the first time the selected agent reports 1 to 8 of them; after
  // that the toggle belongs to the user.
  const greetKids=()=>{
    const a=model.agents.find(x=>agentKey(x)===ui.selectedKey),n=a&&Array.isArray(a.children)?a.children.length:0;
    if(!n||ui.kidsSeen.has(ui.selectedKey))return;
    ui.kidsSeen.add(ui.selectedKey);if(n<=KIDS_MAX)ui.expanded.add(ui.selectedKey);
  };
  // A view the user (or the host) asks for is theirs: card focus no longer undoes it.
  const setView=view=>{
    if(!VIEWS.includes(view))return false;
    ui.view=view;ui.focusOwned.view=null;ui.focusOwned.prevView=null;
    if(view==='room'){ui.roomOpen=true;if(!ui.roomSeen){ui.roomSeen=true;for(const s of ROOM_SECTIONS)ui.roomSections.add(s);}}
    return true;
  };
  // Working with the selected agent makes that selection the user's: choosing it, replying, typing
  // in its composer, sending, opening its session. Clearing a card then leaves the agent, and the
  // Agents view its workspace is in, where they are.
  const claimAgent=()=>{
    ui.focusOwned.key=null;ui.focusOwned.prevKey=null;
    if(ui.view==='agents'){ui.focusOwned.view=null;ui.focusOwned.prevView=null;}
  };
  const choose=key=>{ui.selectedKey=key;ui.rosterOpen=false;claimAgent();};
  const order=new Map(model.agents.map((a,i)=>[a.id,i]));
  const capabilities={send:typeof handlers.onSend==='function',open:typeof handlers.onOpenSession==='function',broadcast:typeof handlers.onBroadcast==='function'};
  root.classList.add('swarm-ui');
  const focusToken=token=>[...root.querySelectorAll('[data-focus]')].find(el=>el.dataset.focus===token);
  // Scroll state outlives a repaint and a hidden panel: a position is recorded only while its
  // element is on screen. The conversation follows its newest message until the user scrolls up.
  const scroll={list:0,thread:'end'};
  const onScreen=el=>typeof el.getClientRects!=='function'||el.getClientRects().length>0;
  function paint(){
    if(!alive)return;
    greetKids();
    const doc=root.ownerDocument,focus=doc.activeElement;
    const token=root.contains(focus)?focus?.dataset?.focus:null;
    const editable=focus?.tagName==='TEXTAREA'||(focus?.tagName==='INPUT'&&typeof focus.selectionStart==='number');
    const selection=editable?[focus.selectionStart,focus.selectionEnd]:null;
    const oldList=root.querySelector('.sb-list'),oldThread=root.querySelector('.sb-thread');
    if(oldList&&onScreen(oldList))scroll.list=oldList.scrollTop||0;
    if(paintedKey!==ui.selectedKey)scroll.thread='end';
    else if(oldThread&&onScreen(oldThread))scroll.thread=oldThread.scrollHeight-oldThread.scrollTop-oldThread.clientHeight<4?'end':oldThread.scrollTop||0;
    root.innerHTML=renderSwarmMarkup(model,ui,capabilities);
    const list=root.querySelector('.sb-list'),thread=root.querySelector('.sb-thread');
    if(list)list.scrollTop=scroll.list;
    if(thread)thread.scrollTop=scroll.thread==='end'?thread.scrollHeight||0:scroll.thread;
    paintedKey=ui.selectedKey;
    if(token){
      let next=focusToken(token);next?.focus({preventScroll:true});
      // A roster row that folded away hands focus to its stand-in in the bird strip.
      if(next&&doc.activeElement!==next&&token.startsWith('row:')){next=focusToken('bird:'+token.slice(4))||focusToken('toggle-roster');next?.focus({preventScroll:true});}
      if(selection&&(next?.tagName==='TEXTAREA'||next?.tagName==='INPUT'))try{next.setSelectionRange(...selection);}catch{}
    }
  }
  function capturedTarget(){const a=model.agents.find(x=>agentKey(x)===ui.selectedKey);return a?Object.freeze({id:a.id,incarnation:a.incarnation,sessionId:a.sessionId,key:agentKey(a)}):null;}
  // Per-agent composer fields. `via` says where a reply was chosen ('stream' or 'conversation'),
  // `replyEvent` which message it was chosen on and `replyGeneration` in which record of the room;
  // `threadFromReply` is true while the #thread field still holds what that reply brought.
  const metaFor=key=>ui.meta.get(key)||{thread:'',intent:'',replyTo:null,via:null,replyEvent:null,replyGeneration:null,threadFromReply:false,threadFromNav:false};
  // A reply takes its message's #thread, or none: it never keeps the thread of an earlier reply.
  const address=(key,reply,via)=>{ui.notice.delete(key);ui.meta.set(key,{...metaFor(key),replyTo:reply.replyId||null,thread:reply.thread||'',via,replyEvent:reply.event||null,replyGeneration:reply.generation??null,threadFromReply:true,threadFromNav:false});};
  // Badge navigation populates #thread only while the composer is untouched (no user draft, no chosen reply, and no custom thread).
  const navThread=(key,th)=>{
    if(!key)return;
    const m=metaFor(key),hasDraft=Boolean((ui.drafts.get(key)||'').trim());
    if(!m.replyTo&&!hasDraft&&(!m.thread||m.threadFromNav)){
      ui.meta.set(key,{...m,thread:th||'',threadFromNav:Boolean(th)});
    }
  };
  // What each place offers for the model on screen: the stream (one-click, recipient from the author
  // on record) and an agent's own conversation (recipient: that agent, named above the composer).
  // Every offer names the record it was read from: after a reset the same id is another message.
  const streamOffers=()=>{const who=rosterIndex(model);return activityFeed(model).map(item=>streamReply(item,who)).filter(Boolean).map(o=>({...o,generation:model.generation}));};
  const conversationOffers=a=>a.thread.filter(m=>m.replyId).map(m=>({key:agentKey(a),event:msgKey(m),replyId:m.replyId,thread:m.thread||'',generation:model.generation}));
  // A reply stays in the composer only while the place it was chosen in still offers that very reply:
  // the same message of the same record, to the same binding, with the same reference and #thread
  // (a #thread the user typed instead is theirs and is not compared). For the stream that
  // includes the room's record that the recipient's session wrote the message. When the model on
  // screen no longer offers it, the reply goes, with the #thread it brought unless the user has
  // edited that field since. The text stays for the user to readdress.
  // A composer that is locked by a send or a broadcast is left alone and judged when it unlocks.
  const recheckReplies=()=>{
    let stream=null;
    for(const a of model.agents){
      const key=agentKey(a),m=ui.meta.get(key);
      if(!m||!m.replyTo||ui.pending.has(key))continue;
      const offers=m.via==='stream'?(stream??=streamOffers()):conversationOffers(a);
      if(offers.some(o=>o.generation===m.replyGeneration&&o.key===key&&o.event===m.replyEvent&&o.replyId===m.replyTo&&(!m.threadFromReply||o.thread===m.thread)))continue;
      ui.meta.set(key,{...m,replyTo:null,via:null,replyEvent:null,replyGeneration:null,thread:m.threadFromReply?'':m.thread,threadFromReply:false});
      // Only a count that rose says a reset happened; any other difference says the record is not confirmed.
      const rose=m.replyGeneration!==null&&model.generation!==null&&model.generation>m.replyGeneration;
      const why=m.replyGeneration!==model.generation?(rose?`the room's record was reset, so #${m.replyTo} is not that message any more`:`the room's record could not be confirmed as the one #${m.replyTo} was chosen in, so #${m.replyTo} may not be that message any more`):m.via==='stream'?'the room no longer records that this session wrote that message':'that message can no longer be referenced from this conversation';
      ui.notice.set(key,{kind:'withdrawn',text:`Reply to #${m.replyTo} was withdrawn: ${why}. ${(ui.drafts.get(key)||'').trim()?'Your text is kept and is not addressed to a message now.':'Nothing here is addressed to a message now.'}`});
    }
  };
  // The composer unlocks against the model on screen now, not the one it was locked under.
  const unlock=key=>{ui.pending.delete(key);recheckReplies();};
  // Clear only the draft that was actually sent: a newer draft is never erased by a late receipt.
  const clearSentDraft=(key,sentRaw)=>{if(ui.drafts.get(key)===sentRaw)ui.drafts.delete(key);};
  function click(e){
    const button=e.target.closest?.('button[data-action]');if(!button||!root.contains(button)||button.disabled)return;
    const action=button.dataset.action;
    if(action==='select'||action==='bird'){choose(button.dataset.key);paint();return;}
    if(action==='view'){if(setView(button.dataset.view))paint();return;}
    if(action==='toggle-roster'){ui.rosterOpen=!ui.rosterOpen;paint();return;}
    if(action==='more'){const k=button.dataset.key;if(k){ui.open.has(k)?ui.open.delete(k):ui.open.add(k);paint();}return;}
    if(action==='feed-older'){ui.feedLimit+=FEED_PAGE;paint();return;}
    if(action==='council-tab'){if(COUNCIL_TABS.includes(button.dataset.tab)){ui.councilTab.set(button.dataset.thread,button.dataset.tab);paint();}return;}
    if(action==='children'){ui.expanded.has(ui.selectedKey)?ui.expanded.delete(ui.selectedKey):ui.expanded.add(ui.selectedKey);paint();return;}
    if(action==='state-filter'){ui.stateFilter=FILTER_STATES.includes(button.dataset.state)?button.dataset.state:'all';ui.rosterOpen=true;paint();return;}
    if(action==='thread-filter'){ui.threadFilter=button.dataset.thread||null;paint();return;}
    if(action==='room-toggle'){ui.roomOpen=!ui.roomOpen;paint();return;}
    if(action==='next'){ui.threadFilter=button.dataset.thread||null;setView('room');if(button.dataset.kind==='handoff')ui.roomSections.add('handoffs');paint();return;}
    if(action==='clear-card'){releaseFocus();ui.focus=null;paint();return;}
    if(action==='room-section'){const s=button.dataset.section;ui.roomSections.has(s)?ui.roomSections.delete(s):ui.roomSections.add(s);paint();return;}
    if(action==='reply'){
      // Addressed from what this agent's conversation offers for the model on screen.
      const key=ui.selectedKey;if(!key||ui.pending.has(key))return;
      const agent=model.agents.find(a=>agentKey(a)===key),offer=agent&&conversationOffers(agent).find(o=>o.event===button.dataset.event&&o.replyId===button.dataset.id);
      if(!offer)return;
      claimAgent();address(key,offer,'conversation');
      paint();focusToken('message')?.focus({preventScroll:true});return;
    }
    if(action==='feed-reply'){
      // Reply from the room feed: open that agent's workspace with the reply already addressed.
      // Addressed from what the stream offers for the model on screen, not from the button's own word.
      const offer=streamOffers().find(o=>o.key===button.dataset.key&&o.event===button.dataset.event&&o.replyId===button.dataset.id);
      if(!offer||ui.pending.has(offer.key))return;
      choose(offer.key);setView('agents');address(offer.key,offer,'stream');
      paint();focusToken('message')?.focus();return;
    }
    if(action==='feed-open'){
      // Open the named agent's workspace. Nothing is addressed, so with no unsent text the composer
      // starts fresh: no reply, no #thread, no intent left from an earlier message. Text the user
      // has not sent is theirs to resume: it stays with what it was addressed to, and the composer says so.
      const key=button.dataset.key;if(!key||!model.agents.some(a=>agentKey(a)===key))return;
      if(!ui.pending.has(key)){
        const m=metaFor(key),thread=threadName(m.thread);
        if(!(ui.drafts.get(key)||'').trim()){ui.meta.delete(key);ui.drafts.delete(key);ui.notice.delete(key);}
        else if(m.replyTo||thread)ui.notice.set(key,{kind:'kept',text:`Unsent draft kept: it ${m.replyTo?`still replies to #${m.replyTo}${thread?` in #${thread}`:''}`:`is still set to #${thread}`}.`});
      }
      choose(key);setView('agents');paint();
      for(const token of ['bird:'+key,'row:'+key,'toggle-roster']){const el=focusToken(token);el?.focus({preventScroll:true});if(el&&root.ownerDocument.activeElement===el)break;}
      return;
    }
    if(action==='clear-reply'){const key=ui.selectedKey;if(key){ui.notice.delete(key);const cur=metaFor(key);ui.meta.set(key,{...cur,replyTo:null,via:null,replyEvent:null,replyGeneration:null,threadFromReply:false,threadFromNav:Boolean((cur.threadFromReply||cur.threadFromNav)&&cur.thread)});}paint();focusToken('message')?.focus({preventScroll:true});return;}
    if(action==='broadcast'){broadcast();return;}
    if(action==='open'){
      const target=capturedTarget();if(!target||target.incarnation===null||!target.sessionId)return;
      claimAgent();
      Promise.resolve().then(()=>{if(alive&&capabilities.open&&model.agents.some(a=>agentKey(a)===target.key))return handlers.onOpenSession(target);}).catch(err=>{ui.feedback.set(target.key,'Could not open session: '+String(err?.message||err));paint();});
    }
  }
  // Tabs follow the tablist pattern: arrows, Home and End move between views and carry focus.
  function keydown(e){
    const tab=e.target;if(tab?.dataset?.action!=='view'||!root.contains(tab))return;
    const i=VIEWS.indexOf(tab.dataset.view),n=VIEWS.length;
    const j=e.key==='ArrowRight'?(i+1)%n:e.key==='ArrowLeft'?(i+n-1)%n:e.key==='Home'?0:e.key==='End'?n-1:-1;
    if(i<0||j<0)return;
    e.preventDefault();setView(VIEWS[j]);paint();focusToken('tab:'+VIEWS[j])?.focus({preventScroll:true});
  }
  function input(e){
    const t=e.target;
    // Typing does not repaint. A "draft kept" note has done its job once the user is back in the
    // draft and goes at the next paint; a withdrawal stays until the user readdresses or sends.
    if(t.matches?.('textarea[name=message]')){claimAgent();ui.drafts.set(ui.selectedKey,t.value);if(ui.notice.get(ui.selectedKey)?.kind==='kept')ui.notice.delete(ui.selectedKey);return;}
    const token=t.dataset?.focus;
    if(token==='search'){ui.search=String(t.value||'');ui.rosterOpen=true;paint();return;}
    // A #thread the user edits is theirs from then on, whatever reply first put it there.
    if((token==='thread'||token==='intent')&&ui.selectedKey){claimAgent();ui.notice.delete(ui.selectedKey);ui.meta.set(ui.selectedKey,{...metaFor(ui.selectedKey),[token]:String(t.value||''),...(token==='thread'?{threadFromReply:false,threadFromNav:false}:{})});}
  }
  const frozenMeta=m=>Object.freeze({thread:threadName(m.thread)||null,intent:INTENTS.includes(m.intent)?m.intent:null,replyTo:text(m.replyTo)||null});
  async function submit(e){
    if(!e.target.matches('.sb-form'))return;e.preventDefault();
    const target=capturedTarget(),raw=ui.drafts.get(ui.selectedKey)||'',body=raw.trim();
    if(!target||!capabilities.send||!body||target.incarnation===null||!target.sessionId||ui.pending.has(target.key))return;
    const meta=frozenMeta(metaFor(target.key));
    if(meta.intent==='ack'&&!meta.replyTo){ui.feedback.set(target.key,'An ack must answer a specific message: choose Reply first.');paint();return;}
    claimAgent();ui.pending.add(target.key);ui.feedback.set(target.key,'');ui.notice.delete(target.key);paint();
    try{
      const receipt=await handlers.onSend(target,body,meta);
      const sent=()=>{clearSentDraft(target.key,raw);const cur=metaFor(target.key);ui.meta.set(target.key,{...cur,replyTo:null,via:null,replyEvent:null,replyGeneration:null,threadFromReply:false,threadFromNav:Boolean((cur.threadFromReply||cur.threadFromNav)&&cur.thread)});};
      if(receipt?.kind==='simulated'&&model.demo){ui.feedback.set(target.key,'Simulated only — no agent received this message.');sent();}
      else if(receipt?.kind==='routed'&&typeof receipt.eventId==='string'&&receipt.eventId){ui.feedback.set(target.key,'Routed as '+receipt.eventId+'; acknowledgement not yet observed.');sent();}
      else ui.feedback.set(target.key,'Outcome unverified. Reconcile the event before retrying.');
    }catch(err){ui.feedback.set(target.key,'Outcome uncertain: '+String(err?.message||err)+'. Check the event journal before retrying.');}
    finally{unlock(target.key);paint();}
  }
  async function broadcast(){
    const key=ui.selectedKey;
    // Broadcast and direct Send share one composer, so they share its pending lock.
    if(!capabilities.broadcast||!key||ui.pending.has(key))return;
    const raw=ui.drafts.get(key)||'',body=raw.trim();
    if(!body){ui.feedback.set(key,'Write the open request in the message box first.');paint();return;}
    const payload=Object.freeze({body,thread:threadName(metaFor(key).thread)||null,intent:'request'});
    ui.pending.add(key);ui.broadcasting.add(key);ui.feedback.set(key,'');paint();
    try{
      const receipt=await handlers.onBroadcast(payload);
      if(receipt?.kind==='simulated'&&model.demo){ui.feedback.set(key,'Simulated broadcast only — no agent received it.');clearSentDraft(key,raw);}
      else if(receipt?.kind==='routed'&&typeof receipt.eventId==='string'&&receipt.eventId){ui.feedback.set(key,'Broadcast routed as '+receipt.eventId+'; no claim observed yet.');clearSentDraft(key,raw);}
      else ui.feedback.set(key,'Broadcast outcome unverified. Reconcile the event before retrying.');
    }catch(err){ui.feedback.set(key,'Broadcast outcome uncertain: '+String(err?.message||err)+'. Check the event journal before retrying.');}
    finally{unlock(key);ui.broadcasting.delete(key);paint();}
  }
  function theme(){ui.theme=media?.matches?'dark':'light';paint();}
  root.addEventListener('click',click);root.addEventListener('input',input);root.addEventListener('submit',submit);root.addEventListener('keydown',keydown);media?.addEventListener?.('change',theme);paint();
  return {
    update(next){
      model=normalizeModel(next);
      for(const a of model.agents)if(!order.has(a.id))order.set(a.id,order.size);
      model.agents.sort((a,b)=>order.get(a.id)-order.get(b.id));
      if(!model.agents.some(a=>agentKey(a)===ui.selectedKey))ui.selectedKey=null;
      recheckReplies();
      paint();
    },
    /**
     * The host is about to show a different room (a swarm switch): drop what belonged to the old one,
     * namely the #thread filter, any card focus, the roster filter and search, "Show more" and paging.
     * The view on screen stays, even one a card opened (nothing is handed back to the old room);
     * drafts and per-agent reply fields stay too. Call it before update().
     */
    resetRoom(){
      ui.focus=null;ui.focusOwned=noFocus();ui.threadFilter=null;ui.stateFilter='all';ui.search='';ui.rosterOpen=false;
      ui.open.clear();ui.feedLimit=FEED_PAGE;scroll.list=0;scroll.thread='end';
      paint();
    },
    /** Select an agent and bring its workspace forward: the Agents view, roster folded. */
    select(id,opts={}){
      if(opts?.clearFocus){releaseFocus();ui.focus=null;ui.focusOwned=noFocus();ui.threadFilter=null;}
      const a=model.agents.find(a=>a.id===id);
      ui.selectedKey=a?agentKey(a):null;
      claimAgent();
      if(isRecord(opts)&&Object.hasOwn(opts,'thread')){
        const th=threadName(opts.thread)||null;
        ui.threadFilter=th;
        navThread(ui.selectedKey,th);
      }
      if(a){ui.rosterOpen=false;setView('agents');}
      paint();
      if(opts?.focusComposer)focusToken('message')?.focus({preventScroll:true});
    },
    expandChildren(id){const a=model.agents.find(a=>a.id===id);if(a){const k=agentKey(a);choose(k);ui.expanded.add(k);ui.kidsSeen.add(k);setView('agents');paint();}},
    /**
     * Focus one board card: show its stage strip, filter to its #thread and select agentId.
     * A card with a #thread opens on Activity (its conversation across agents, under the strip);
     * a card that only names an agent (or preferComposer:true for an asking/workspace badge) opens on that agent. Clearing the card undoes both.
     * With refresh:true only the card data of the CURRENTLY focused card is updated (live board
     * ticks never override a selection or filter the user changed, nor revive a cleared focus).
     */
    focusCard(opts={}){
      const f=isRecord(opts)?normalizeFocus(opts):null;
      if(opts?.refresh){
        if(!f||ui.focus?.cardId!==f.cardId)return;
        // Absent from the frame on screen (replay scrubbed before the card existed): keep the title, drop the state.
        ui.focus=opts.absent?{...ui.focus,absent:true,lane:null,cancelled:false,badge:null,progress:null,waitingOn:'',awaitingId:'',verifiedBy:'',reviewerId:'',judgedBy:'',counterfactuals:null,ideaBasinRisk:false,candidates:[],objections:[],candidatesTotal:0,objectionsTotal:0,provenance:null,freshness:null,what:'',next:''}:{...f,thread:text(opts?.thread)?f.thread:(ui.focus.thread||f.thread)};
        paint();return;
      }
      // A new focus first releases whatever the previous card selected, so an unowned or
      // threadless card never inherits the previous card's agent or #thread.
      releaseFocus();
      ui.focus=f;
      if(f){
        if(f.thread){ui.threadFilter=f.thread;ui.focusOwned.thread=f.thread;}
        const a=text(opts?.agentId)&&model.agents.find(x=>x.id===opts.agentId);
        if(a){ui.focusOwned.prevKey=ui.selectedKey;ui.selectedKey=agentKey(a);ui.focusOwned.key=ui.selectedKey;}
        const want=opts?.preferComposer&&a?'agents':f.thread?'activity':a?'agents':ui.view;
        if(want==='agents'&&a)ui.rosterOpen=false;
        if(want!==ui.view){ui.focusOwned.prevView=ui.view;ui.view=want;ui.focusOwned.view=want;}
        if(opts?.preferComposer&&ui.selectedKey){
          navThread(ui.selectedKey,f.thread);
        }
      }
      paint();
      if(opts?.preferComposer)focusToken('message')?.focus({preventScroll:true});
    },
    destroy(){alive=false;root.removeEventListener('click',click);root.removeEventListener('input',input);root.removeEventListener('submit',submit);root.removeEventListener('keydown',keydown);media?.removeEventListener?.('change',theme);root.replaceChildren();root.classList.remove('swarm-ui');},
  };
}
