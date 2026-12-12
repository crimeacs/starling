// Fixed comparisons and decision rule in PROTOCOL.md. All percentage fields use 0–100 units.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { audit } from './verify.mjs';

const seeds = [17, 43, 97];
const smoke = 'X-n242-k48';
const names = ['solo', 'homogeneous', 'independent', 'pooled', 'exchange'];
const bootstrap = { draws: 25000, seed: 20261212, confidence: 0.95, method: 'paired instance percentile' };
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const sum = xs => xs.reduce((a, b) => a + b, 0);
const mean = xs => sum(xs) / xs.length;
const gap = (t, name) => 100 * (t.arms[name].cost - t.optimum) / t.optimum;
const closure = (a, b) => b === 0 ? null : 100 * (b - a) / b;

function signTest(wins, losses) {
  // Twice the smaller inclusive binomial tail, excluding tied instance means.
  const n = wins + losses;
  let choose = 1, tail = 1;
  for (let k = 1; k <= Math.min(wins, losses); k++) {
    choose = choose * (n - k + 1) / k;
    tail += choose;
  }
  return Math.min(1, 2 * tail / 2 ** n);
}

function interval(pairs) {
  // Reset xorshift32 for every contrast to use identical cluster draws.
  let state = bootstrap.seed;
  const values = [];
  for (let i = 0; i < bootstrap.draws; i++) {
    let a = 0, b = 0;
    for (let j = 0; j < pairs.length; j++) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      const pair = pairs[Math.floor((state >>> 0) * pairs.length / 2 ** 32)];
      a += pair.a;
      b += pair.b;
    }
    // A sample at the comparator's exact optimum has no gap to close.
    if (!b) return [null, null];
    values.push(closure(a, b));
  }
  values.sort((a, b) => a - b);
  function quantile(p) {
    const x = p * (values.length - 1), k = Math.floor(x);
    return values[k] + (x - k) * (values[k + 1] - values[k]);
  }
  return [quantile(.025), quantile(.975)];
}

export function compare(trials, candidate, baseline) {
  const saved = t => t.arms[baseline].cost - t.arms[candidate].cost;
  const pairs = [...Map.groupBy(trials, t => t.instance).values()].map(group => ({
    a: mean(group.map(t => gap(t, candidate))),
    b: mean(group.map(t => gap(t, baseline))),
    saved: sum(group.map(saved)), // integer sums avoid rounding ties into losses
  }));
  const wins = pairs.filter(p => p.saved > 0).length;
  const losses = pairs.filter(p => p.saved < 0).length;
  const candidateGap = mean(pairs.map(p => p.a)), baselineGap = mean(pairs.map(p => p.b));
  return {
    candidate, baseline, instances: pairs.length, trials: trials.length, candidateGap, baselineGap,
    closed: closure(candidateGap, baselineGap), ci: interval(pairs),
    meanCostSaving: mean(trials.map(t => 100 * saved(t) / t.arms[baseline].cost)),
    totalDistanceSaved: sum(trials.map(saved)),
    wins, ties: pairs.length - wins - losses, losses, signTestP: signTest(wins, losses),
  };
}

export function checkTrial({ instance, seed, optimum, arms }) {
  const id = instance + '-' + seed;
  for (const name of names) {
    const { cost, cpuMs, wallMs, proposals, bestProposal, firstRoundSha256, proposalsSha256, origins } = arms[name];
    const label = id + ' ' + name;
    assert(cost >= optimum, label + ' below optimum');
    assert.equal(proposals, 384, label + ' wrong proposal count');
    assert(Number.isSafeInteger(bestProposal) && bestProposal >= cost, label + ' invalid best proposal');
    assert([cpuMs, wallMs].every(ms => Number.isFinite(ms) && ms >= 0), label + ' invalid timing');
    assert([firstRoundSha256, proposalsSha256].every(s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)),
      label + ' invalid proposal digest');
    assert(Array.isArray(origins) && origins.every(s => /^[A-D](\+[A-D])*$/.test(s)), label + ' invalid origins');
  }
  for (const name of ['exchange', 'pooled']) {
    assert.equal(arms[name].firstRoundSha256, arms.independent.firstRoundSha256, id + ' first rounds differ');
  }
  assert.equal(arms.pooled.bestProposal, arms.independent.bestProposal, id + ' pooled proposal mismatch');
  assert.equal(arms.pooled.proposalsSha256, arms.independent.proposalsSha256, id + ' pooled histories differ');
  const { laneCosts, cost } = arms.independent;
  assert(Array.isArray(laneCosts) && laneCosts.length === 4 && laneCosts.every(Number.isSafeInteger),
    id + ' invalid private lane costs');
  assert.equal(Math.min(...laneCosts), cost, id + ' independent must use the best private lane');
}

function summarizeArm(trials, name) {
  const rows = trials.map(t => t.arms[name]);
  return {
    meanGap: mean(trials.map(t => gap(t, name))), meanCost: mean(rows.map(a => a.cost)),
    atOptimum: trials.filter(t => t.arms[name].cost === t.optimum).length,
    totalCpuMs: sum(rows.map(a => a.cpuMs)), totalWallMs: sum(rows.map(a => a.wallMs)),
    totalProposals: sum(rows.map(a => a.proposals)),
    betterThanBestProposal: rows.filter(a => a.cost < a.bestProposal).length,
  };
}

function secondary(trials) {
  const selected = trials.filter(t => t.instance === smoke);
  const optimum = selected[0].optimum;
  assert.equal(optimum, 82751);
  const limit = Math.floor(optimum * 1005 / 1000);
  const results = selected.map(t => ({
    seed: t.seed, cost: t.arms.exchange.cost, gap: gap(t, 'exchange'), met: t.arms.exchange.cost <= limit,
  }));
  return { instance: smoke, optimum, limit, results, meanGap: mean(results.map(r => r.gap)),
    successes: results.filter(r => r.met).length };
}

function synthesis(trials) {
  const rows = trials.map(t => t.arms.exchange);
  // A strictly lower cost rules out copying a complete proposal. Equal cost is inconclusive.
  const improved = rows.filter(a => a.cost < a.bestProposal);
  return {
    strictlyBetterThanEveryProposal: improved.length,
    alsoBeatIndependent: trials.filter(({ arms: a }) => a.exchange.cost < a.exchange.bestProposal &&
      a.exchange.cost < a.independent.cost).length,
    withRoutesExclusiveToEachModel: improved.filter(({ origins }) =>
      origins.some(s => !/[CD]/.test(s)) && origins.some(s => !/[AB]/.test(s))).length,
    meanCostSavingVsBestProposal: mean(rows.map(a => 100 * (a.bestProposal - a.cost) / a.bestProposal)),
    evidence: 'Best proposal costs and lane origins are controller records. Broadcast copies can share origins.',
  };
}

export function report(dataDir, resultsDir) {
  const frozen = read(join(import.meta.dirname, 'instances.json'));
  const instances = Object.keys(frozen).sort();
  assert.equal(instances.length, 21);
  const verified = audit(dataDir, resultsDir, frozen);
  assert.equal(verified.trials, instances.length * seeds.length, 'Expected all 63 instance and seed pairs');
  const trials = instances.flatMap(instance => seeds.map(seed => {
    const t = read(join(resultsDir, instance + '-' + seed + '.json'));
    checkTrial(t);
    return t;
  }));
  const arms = Object.fromEntries(names.map(name => [name, summarizeArm(trials, name)]));
  const primary = compare(trials, 'exchange', 'independent');
  const comparisons = {
    exchangeVsSolo: compare(trials, 'exchange', 'solo'),
    exchangeVsPooled: compare(trials, 'exchange', 'pooled'),
    exchangeVsHomogeneous: compare(trials, 'exchange', 'homogeneous'),
    pooledVsIndependent: compare(trials, 'pooled', 'independent'),
    homogeneousVsSolo: compare(trials, 'homogeneous', 'solo'),
  };
  return {
    primary, comparisons, arms,
    strongResult: primary.closed >= 30 && primary.ci[0] > 0 && arms.exchange.meanGap < arms.solo.meanGap,
    extraPrivateControlRequired: arms.exchange.totalCpuMs > arms.independent.totalCpuMs,
    sensitivity: { excluded: smoke, ...compare(trials.filter(t => t.instance !== smoke), 'exchange', 'independent') },
    secondary: secondary(trials), synthesis: synthesis(trials),
    verified: { ...verified, matchingFirstRoundDigests: trials.length, matchingPooledHistories: trials.length,
      bestOfFourPrivateLanes: trials.length }, seeds, bootstrap,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  assert.equal(process.argv.length, 4, 'Usage: node stats.mjs DATA_DIR RESULTS_DIR');
  console.log(JSON.stringify(report(process.argv[2], process.argv[3]), null, 2));
}
