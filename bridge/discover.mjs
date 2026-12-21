/**
 * Starling v0.5.0 Scientific Discovery Presets (Claude Conjectures + AI Co-Scientist).
 *
 * Reuses Starling's vettedLibrary, Graveyard, blind council, and Red Team primitives
 * for non-scalar open-ended discovery with mandatory external Librarian novelty verification.
 */

export const DISCOVERY_ROLES = Object.freeze({
  data_auditor: {
    name: 'data-auditor',
    phase: 'audit',
    brief: 'Phase-0 pre-flight auditor: verify input SHA-256 digests, ID stability, clock offsets, cross-sensor agreement, and positive-control power (>=80% scorable) before explorers unlock.',
  },
  coordinator: {
    name: 'coordinator',
    phase: 'coordinate',
    brief: 'Divide hypotheses across disjoint mechanisms, rank surviving leads, and trigger plateau Grave Diggers.',
  },
  explorer: {
    name: 'explorer',
    phase: 'generate',
    brief: 'Propose falsifiable conjectures grounded in data; log abandoned promising leads to the Graveyard.',
  },
  anomaly_hunter: {
    name: 'anomaly-hunter',
    phase: 'generate',
    brief: 'Ignore average fit; investigate only the worst residuals/outliers where existing models or theories fail.',
  },
  librarian: {
    name: 'librarian',
    phase: 'verify',
    brief: 'Check external literature/databases (native web search + scibot CLI + PubMed/arXiv/patents) before any conjecture earns novelty credit.',
  },
  red_team: {
    name: 'red-team',
    phase: 'verify',
    brief: 'Actively attempt to refute leading conjectures via confounders, batch artifacts, or counterfactual controls.',
  },
  remeasurer: {
    name: 're-measurer',
    phase: 'verify',
    brief: 'Independently recompute statistics, p-values, and held-out/time-split predictions from raw data.',
  },
  grave_digger: {
    name: 'grave-digger',
    phase: 'resurrect',
    brief: 'Revisit dropped leads in the persistent Graveyard when new tools or findings remove their original blocker.',
  },
  mock_grader: {
    name: 'mock-grader',
    phase: 'rank',
    brief: 'Blindly score surviving anonymized conjectures on novelty, falsifiability, and evidence strength.',
  },
});

/** Build a balanced Scientific Discovery flock of size N (scales from 4 to 100 agents). */
export function buildDiscoveryFlock({ numAgents = 8, includeGraveDigger = true, includeDataAuditor = true } = {}) {
  const n = Math.max(4, Number(numAgents) || 8);
  const flock = [
    ...(includeDataAuditor ? [{ handle: 'data-auditor-1', ...DISCOVERY_ROLES.data_auditor }] : []),
    { handle: 'librarian-1', ...DISCOVERY_ROLES.librarian },
    { handle: 'red-team-1', ...DISCOVERY_ROLES.red_team },
    { handle: 'remeasurer-1', ...DISCOVERY_ROLES.remeasurer },
    { handle: 'anomaly-1', ...DISCOVERY_ROLES.anomaly_hunter },
  ];
  if (includeGraveDigger && n >= 6) {
    flock.push({ handle: 'grave-digger-1', ...DISCOVERY_ROLES.grave_digger });
  }
  if (n >= 7) {
    flock.push({ handle: 'mock-grader-1', ...DISCOVERY_ROLES.mock_grader });
  }
  let expIdx = 1;
  while (flock.length < n) {
    flock.push({ handle: `explorer-${expIdx++}`, ...DISCOVERY_ROLES.explorer });
  }
  return flock;
}

const SHA256_RE = /^[0-9a-f]{64}$/i;

/**
 * Phase-0 Data Contract validator: blocks explorer waves from burning compute on broken labels,
 * uncalibrated clocks, cross-sensor disagreement, or underpowered positive controls.
 */
export function validateDataContract(contract, { minScorableRate = 0.80 } = {}) {
  const blockers = [];
  if (!contract || typeof contract !== 'object') {
    return { valid: false, scorableRate: 0, minScorableRate, blockers: ['missing_data_contract'] };
  }
  const inputs = Array.isArray(contract.inputs) ? contract.inputs : [];
  if (!inputs.length) {
    blockers.push('missing_input_digests');
  } else {
    for (const inp of inputs) {
      if (!inp || typeof inp.path !== 'string' || !inp.path.trim() || !SHA256_RE.test(String(inp.sha256 || '').trim())) {
        blockers.push(`invalid_input_sha256:${inp?.path || 'unknown'}`);
      }
    }
  }
  const checks = contract.checks && typeof contract.checks === 'object' ? contract.checks : {};
  if (checks.idStability !== true) blockers.push('failed_id_stability_check');
  if (checks.clockOffsetChecked !== true) blockers.push('failed_clock_offset_check');
  if (checks.crossSensorAgreement !== true) blockers.push('failed_cross_sensor_agreement');

  const pc = contract.positiveControl && typeof contract.positiveControl === 'object' ? contract.positiveControl : null;
  let scorableRate = 0;
  if (!pc) {
    blockers.push('missing_positive_control');
  } else {
    const total = Number(pc.totalExposures);
    const scorable = Number(pc.scorableCount);
    if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(scorable) || scorable < 0 || scorable > total) {
      blockers.push('invalid_positive_control_counts');
    } else {
      const rawRate = scorable / total;
      scorableRate = Number(rawRate.toFixed(4));
      if (rawRate < minScorableRate) {
        blockers.push(`underpowered_positive_control_${scorableRate.toFixed(2)}_below_${minScorableRate.toFixed(2)}`);
      }
    }
    if (pc.passed !== true) blockers.push('positive_control_not_passed');
  }
  return {
    valid: blockers.length === 0,
    scorableRate,
    minScorableRate,
    blockers,
  };
}

/** Gate explorer waves on a passing Phase-0 Data Contract. */
export function canUnlockExplorers(contract, opts = {}) {
  const res = validateDataContract(contract, opts);
  return {
    unlocked: res.valid,
    scorableRate: res.scorableRate,
    minScorableRate: res.minScorableRate,
    blockers: res.blockers,
  };
}

/**
 * External-search novelty gate (Google AI Co-Scientist ablation: ungrounded LLM review
 * inflated novelty on known ideas from 2.38/10 to 6.14/10).
 * A conjecture is eligible for vettedLibrary promotion only after Librarian search clears it.
 */
export function checkLibrarianNovelty({
  conjectureId,
  externalSearchPerformed = false,
  maxLiteratureSimilarity = null,
  similarityThreshold = 0.70,
  hasFalsifiablePrediction = false,
} = {}) {
  const reasons = [];
  if (!externalSearchPerformed) reasons.push('missing_external_librarian_search');
  const validSim = typeof maxLiteratureSimilarity === 'number' && Number.isFinite(maxLiteratureSimilarity);
  if (!validSim) {
    reasons.push('missing_or_invalid_literature_similarity');
  } else if (maxLiteratureSimilarity >= similarityThreshold) {
    reasons.push(`known_literature_overlap_${maxLiteratureSimilarity.toFixed(2)}`);
  }
  if (!hasFalsifiablePrediction) reasons.push('missing_falsifiable_prediction');
  return {
    conjectureId: conjectureId || null,
    novel: reasons.length === 0,
    noveltyScore: externalSearchPerformed && validSim
      ? Number((1 - Math.min(Math.max(maxLiteratureSimilarity, 0), 1)).toFixed(3))
      : 0,
    reasons,
  };
}
