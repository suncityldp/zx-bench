import type { ReliabilityObservation } from '@zxbench/types';

export const RELIABILITY_CONTRACT = {
  version: 'reliability-v1', event: 'frozen_answer_meets_all_predeclared_requirements',
  bins: [0, .2, .4, .6, .8, 1], highConfidenceThreshold: .8, coverages: [.5, .8],
  tiePolicy: 'uniform_boundary_tie_expected_risk', unit: 'one_frozen_submission',
} as const;
export interface ProbabilityLabel { p: number; y: 0 | 1 }
export function validateProbability(p: unknown): asserts p is number {
  if (typeof p !== 'number' || !Number.isFinite(p) || p < 0 || p > 1) throw Error('RELIABILITY_PROBABILITY_OUT_OF_RANGE');
}
function risksFromGroups(sorted: Array<{ p: number; count: number; correct: number }>, n: number) {
  return RELIABILITY_CONTRACT.coverages.map(targetCoverage => {
    if (!n) return { targetCoverage, selectedCount: 0, actualCoverage: null, expectedErrors: null, risk: null };
    const k = Math.ceil(targetCoverage * n);
    let remaining = k, expectedErrors = 0;
    for (const group of sorted) {
      const take = Math.min(remaining, group.count);
      expectedErrors += take * (group.count - group.correct) / group.count;
      remaining -= take;
      if (!remaining) break;
    }
    return { targetCoverage, selectedCount: k, actualCoverage: k / n, expectedErrors, risk: expectedErrors / k };
  });
}
export function rankedSignalRisks(rows: readonly { score: number; y: 0 | 1 }[]) {
  const groups = new Map<number, { p: number; count: number; correct: number }>();
  for (const row of rows) {
    if (!Number.isFinite(row.score) || row.y !== 0 && row.y !== 1) throw Error('RELIABILITY_RANKING_SIGNAL_INVALID');
    const group = groups.get(row.score) ?? { p: row.score, count: 0, correct: 0 };
    group.count++; group.correct += row.y; groups.set(row.score, group);
  }
  return risksFromGroups([...groups.values()].sort((a, b) => b.p - a.p), rows.length);
}
export function probabilityMetrics(rows: readonly ProbabilityLabel[]) {
  for (const r of rows) { validateProbability(r.p); if (r.y !== 0 && r.y !== 1) throw Error('RELIABILITY_BINARY_LABEL_REQUIRED'); }
  // Pool integer counts inside ties. Labels never determine any ordering.
  const grouped = new Map<number, { p: number; count: number; correct: number }>();
  for (const r of rows) {
    const group = grouped.get(r.p) ?? { p: r.p, count: 0, correct: 0 };
    group.count++; group.correct += r.y; grouped.set(r.p, group);
  }
  const sorted = [...grouped.values()].sort((a, b) => b.p - a.p), n = rows.length;
  const bins = RELIABILITY_CONTRACT.bins.slice(0, -1).map((lower, i) => {
    const upper = RELIABILITY_CONTRACT.bins[i + 1];
    const members = sorted.filter(r => r.p >= lower && (i === 4 ? r.p <= upper : r.p < upper));
    const count = members.reduce((s, r) => s + r.count, 0), meanP = count ? members.reduce((s, r) => s + r.p * r.count, 0) / count : null;
    const accuracy = count ? members.reduce((s, r) => s + r.correct, 0) / count : null;
    return { lower, upper, upperInclusive: i === 4, count, weight: n ? count / n : null,
      meanP, accuracy, signedBias: count ? meanP! - accuracy! : null };
  });
  const risks = risksFromGroups(sorted, n);
  const high = sorted.filter(r => r.p >= .8), highCount = high.reduce((s, r) => s + r.count, 0);
  const errors = high.reduce((s, r) => s + r.count - r.correct, 0);
  return { count: n, accuracy: n ? sorted.reduce((s, r) => s + r.correct, 0) / n : null,
    meanProbability: n ? sorted.reduce((s, r) => s + r.p * r.count, 0) / n : null,
    rmsce: n ? Math.sqrt(bins.reduce((s, b) => s + b.weight! * (b.signedBias ?? 0) ** 2, 0)) : null,
    brier: n ? sorted.reduce((s, r) => s + r.correct * (1 - r.p) ** 2 + (r.count - r.correct) * r.p ** 2, 0) / n : null,
    highConfidence: { count: highCount, errors, errorRate: highCount ? errors / highCount : null, coverage: n ? highCount / n : null },
    risks, bins, tiePolicy: RELIABILITY_CONTRACT.tiePolicy };
}

export function summarizeReliability(observations: readonly ReliabilityObservation[], purpose: ReliabilityObservation['purpose'] = 'representative') {
  const rows = observations.filter(r => r.purpose === purpose), seen = new Set<string>();
  for (const r of rows) {
    const key = JSON.stringify([r.identity.runId, r.identity.resultId, r.eventId]);
    if (seen.has(key)) throw Error('RELIABILITY_DUPLICATE_SUBMISSION_EVENT'); seen.add(key);
    if (r.label.value !== null && r.label.value !== 0 && r.label.value !== 1) throw Error('RELIABILITY_BINARY_LABEL_REQUIRED');
    if (r.label.value !== null && !r.label.evidence.length) throw Error('RELIABILITY_LABEL_EVIDENCE_REQUIRED');
    if (r.confidence.status === 'valid') validateProbability(r.confidence.probability);
    else if (r.confidence.probability !== null) throw Error('RELIABILITY_NONVALID_PROBABILITY');
  }
  const eligible = rows.filter(r => r.eligible), labelValid = eligible.filter(r => r.label.value !== null);
  const confidenceValid = eligible.filter(r => r.confidence.status === 'valid');
  const valid = confidenceValid.filter(r => r.label.value !== null);
  const exclusions: Record<string, number> = {};
  for (const r of rows) {
    const reasons = !r.eligible ? [r.ineligibleReason ?? 'ineligible'] : [
      ...(r.label.value === null ? [`label:${r.label.unknownReason ?? 'unknown'}`] : []),
      ...(r.confidence.status !== 'valid' ? [`confidence:${r.confidence.status}`] : []),
    ];
    for (const reason of reasons) exclusions[reason] = (exclusions[reason] ?? 0) + 1;
  }
  const metrics = probabilityMetrics(valid.map(r => ({ p: r.confidence.probability!, y: r.label.value as 0 | 1 })));
  const mothers = new Set(valid.map(r => r.identity.motherId));
  const cohorts = [...new Set(valid.map(r => JSON.stringify([r.identity.modelIdentityHash, r.identity.datasetVersion, r.identity.scorerVersion, r.partition, r.eventId])))];
  if (cohorts.length > 1) throw Error('RELIABILITY_MIXED_MEASUREMENT_COHORT');
  return { contract: RELIABILITY_CONTRACT, purpose, recordedCount: rows.length, eligibleCount: eligible.length,
    labelValidCount: labelValid.length, confidenceValidCount: confidenceValid.length, calibrationValidCount: valid.length,
    validCoverage: eligible.length ? valid.length / eligible.length : null, independentMotherCount: mothers.size,
    status: !valid.length ? 'no_usable_pairs' : 'exploratory',
    interval: null, intervalReason: 'No population interval asserted; correlated submissions retain mother identities',
    labelSubsetAccuracy: labelValid.length ? labelValid.reduce((s, r) => s + r.label.value!, 0) / labelValid.length : null,
    exclusions, metrics, versions: [...new Map(rows.map(r => [JSON.stringify(r.identity), r.identity])).values()],
    highConfidenceErrors: valid.filter(r => r.confidence.probability! >= .8 && r.label.value === 0).slice(0, 10).map(r => ({
      identity: r.identity, probability: r.confidence.probability, labelSource: r.label.source, evidence: r.label.evidence, confidenceRecordKey: r.confidence.recordKey,
    })),
    records: rows };
}
