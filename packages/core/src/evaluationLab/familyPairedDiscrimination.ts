import { auditRunEligibility, validateDiscriminationData, type AuditDataset, type AuditQuestion, type AuditRun } from './discriminationContract.js';
import { runErrorDiagnostic, compareRecordedErrors, linkedHistoricalOutcomes } from './runErrorDiagnostics.js';

export interface PairedAuditPlan {
  left: string;
  right: string;
  aggregation: 'mean_score_all_repetitions_strict';
  /** Recorded before generation for confirmatory use, not reconstructed from outputs. */
  expectedRunsPerModel: number;
  bootstrap: { iterations: number; seed: number; confidence: number };
  inference: null | {
    registration: { evidence: string; registeredAt: string; firstGenerationAt: string };
    primaryMetric: 'family_equal_mean_score_difference';
    minimumPracticalDifference: number;
    equivalenceMargin: number | null;
    minFamilies: number;
    minPairedItems: number;
    minCoverage: number;
  };
}
const mean = (v: number[]) => v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
const tally = (values: string[]) => Object.fromEntries([...new Set(values)].sort().map(v => [v, values.filter(x => x === v).length]));
const signature = (v: AuditQuestion | AuditRun) => JSON.stringify([
  'questionId' in v ? v.questionId : v.id, 'questionVersion' in v ? v.questionVersion : v.version,
  v.inputHash, v.packageHash, v.scorer?.id, v.scorer?.version, v.scorer?.artifactHash,
]);
const condition = (r: AuditRun) => JSON.stringify([r.conditions?.promptHash, r.conditions?.budgetHash, r.conditions?.toolsHash, r.conditions?.environmentHash, r.conditions?.samplingHash]);
const identifiedConditions = (r: AuditRun) => r.conditions && ['promptHash', 'budgetHash', 'toolsHash', 'environmentHash', 'samplingHash'].every(k => typeof (r.conditions as any)[k] === 'string' && (r.conditions as any)[k].trim());
const requestedCondition = (r: AuditRun) => JSON.stringify([r.conditions?.promptHash, r.conditions?.budgetHash, r.conditions?.toolsHash, r.conditions?.samplingHash]);
const configurationComplete = (runs: AuditRun[]) => runs.length > 0 && runs.every(r => r.configuration?.id && r.configuration.evidence && r.configuration.executionClass
  && ['promptHash', 'budgetHash', 'toolsHash', 'samplingHash'].every(k => typeof (r.conditions as any)?.[k] === 'string' && (r.conditions as any)[k].trim()))
  && new Set(runs.map(r => r.configuration!.id)).size === 1 && new Set(runs.map(r => r.configuration!.executionClass)).size === 1
  && new Set(runs.map(requestedCondition)).size === 1 && new Set(runs.map(r => r.modelVersion).filter(Boolean)).size <= 1;

function aggregate(runs: AuditRun[], expected: number) {
  const eligible = runs.filter(r => auditRunEligibility(r).valid);
  const reasons = runs.filter(r => !auditRunEligibility(r).valid).map(r => auditRunEligibility(r).reason);
  const complete = runs.length === expected && eligible.length === expected;
  const versions = [...new Set(runs.map(r => r.modelVersion))];
  const repetitions = runs.map(r => r.repetition);
  return {
    runIds: runs.map(r => r.id), runs: runs.length, validRuns: eligible.length,
    reasons: tally(reasons), complete,
    modelVersions: versions, modelFamilies: [...new Set(runs.map(r => r.modelFamily))],
    identityComplete: versions.length === 1 && !!versions[0] && runs.every(identifiedConditions)
      && new Set(runs.map(condition)).size === 1 && runs.every(r => r.repetition !== null) && new Set(repetitions).size === runs.length,
    meanScore: mean(eligible.map(r => r.score!)),
    minScore: eligible.length ? Math.min(...eligible.map(r => r.score!)) : null,
    maxScore: eligible.length ? Math.max(...eligible.map(r => r.score!)) : null,
    strictPassRate: mean(eligible.map(r => Number(r.strictPass))),
    strictPass: complete ? eligible.every(r => r.strictPass === true) : null,
  };
}

function validatePlan(p: PairedAuditPlan) {
  if (!p.left || !p.right || p.left === p.right || p.aggregation !== 'mean_score_all_repetitions_strict') throw Error('Explicit distinct model pair and aggregation required');
  if (!Number.isInteger(p.expectedRunsPerModel) || p.expectedRunsPerModel < 1) throw Error('Positive expected repetition count required');
  const b = p.bootstrap;
  if (!Number.isInteger(b.iterations) || b.iterations < 100 || b.iterations > 100000 || !Number.isInteger(b.seed) || b.seed < 0 || b.seed > 0xffffffff || !(b.confidence > 0 && b.confidence < 1)) throw Error('Invalid bootstrap configuration');
  const i = p.inference;
  if (i) {
    const t0 = Date.parse(i.registration?.registeredAt), t1 = Date.parse(i.registration?.firstGenerationAt);
    if (!i.registration?.evidence || !Number.isFinite(t0) || !Number.isFinite(t1) || t0 >= t1) throw Error('Inference requires pre-generation registration evidence and timestamps');
    if (i.primaryMetric !== 'family_equal_mean_score_difference' || !Number.isFinite(i.minimumPracticalDifference) || i.minimumPracticalDifference <= 0 || i.minimumPracticalDifference > 100
      || i.equivalenceMargin !== null && (!Number.isFinite(i.equivalenceMargin) || i.equivalenceMargin <= 0 || i.equivalenceMargin > 100)
      || !Number.isInteger(i.minFamilies) || i.minFamilies < 2 || !Number.isInteger(i.minPairedItems) || i.minPairedItems < 1 || !Number.isFinite(i.minCoverage) || i.minCoverage <= 0 || i.minCoverage > 1) throw Error('Invalid predeclared inference policy');
  }
}

/** Seeded cluster percentile bootstrap; never treats within-family variants/repetitions as families. */
function bootstrap(deltas: number[], p: PairedAuditPlan['bootstrap']) {
  let seed = p.seed >>> 0;
  const random = () => { seed += 0x6d2b79f5; let t = seed; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const samples: number[] = [];
  for (let i = 0; i < p.iterations; i++) {
    let sum = 0;
    for (let j = 0; j < deltas.length; j++) sum += deltas[Math.floor(random() * deltas.length)];
    samples.push(sum / deltas.length);
  }
  samples.sort((a, b) => a - b);
  const quantile = (q: number) => { const x = (samples.length - 1) * q, a = Math.floor(x); return samples[a] + (samples[Math.ceil(x)] - samples[a]) * (x - a); };
  return { low: quantile((1 - p.confidence) / 2), high: quantile((1 + p.confidence) / 2) };
}

export function familyPairedDiscrimination(data: AuditDataset, plan: PairedAuditPlan) {
  validatePlan(plan);
  const validation = validateDiscriminationData(data);
  if (validation.errors.length) throw Error(validation.errors.join('; '));
  const relevant = data.runs.filter(r => r.modelId === plan.left || r.modelId === plan.right);
  const known = new Set(data.questions.map(signature));
  const unmatchedRuns = relevant.filter(r => !known.has(signature(r))).map(r => ({ runId: r.id, questionId: r.questionId, reason: 'question_version_input_or_scorer_mismatch' }));
  const items = data.questions.map(q => {
    const runs = relevant.filter(r => signature(r) === signature(q));
    const l = runs.filter(r => r.modelId === plan.left), r = runs.filter(r => r.modelId === plan.right);
    const left = aggregate(l, plan.expectedRunsPerModel), right = aggregate(r, plan.expectedRunsPerModel);
    const exclusions: string[] = [];
    if (!q.version || !q.inputHash || !q.packageHash || !q.scorer?.id || !q.scorer?.version || !q.scorer?.artifactHash) exclusions.push('question_identity_unknown');
    if (!q.family?.id || !q.family.evidence) exclusions.push('family_unknown');
    if (!l.length || !r.length) exclusions.push('one_or_both_models_missing');
    if (!left.complete || !right.complete) exclusions.push('incomplete_or_invalid_repetitions');
    if (!left.identityComplete || !right.identityComplete) exclusions.push('run_identity_or_conditions_unknown_or_mixed');
    if (l.length && r.length && identifiedConditions(l[0]) && identifiedConditions(r[0]) && condition(l[0]) !== condition(r[0])) exclusions.push('noncomparable_conditions');
    const paired = !exclusions.length;
    // Saved outcomes remain descriptive evidence even when strict inference is unsupported.
    const observedPair = !!q.version && !!q.inputHash && !!q.packageHash && !!q.scorer?.id && !!q.scorer.version && !!q.scorer.artifactHash
      && left.complete && right.complete && l.every(x => x.repetition !== null) && r.every(x => x.repetition !== null)
      && new Set(l.map(x => x.repetition)).size === l.length && new Set(r.map(x => x.repetition)).size === r.length;
    const configurationExclusions: string[] = [];
    if (!observedPair) configurationExclusions.push('incomplete_or_unmatched_outcomes');
    if (!q.family?.id || !q.family.evidence) configurationExclusions.push('family_unknown');
    if (!configurationComplete(l) || !configurationComplete(r)) configurationExclusions.push('configuration_or_requested_controls_unknown_or_mixed');
    for (const model of [plan.left, plan.right]) {
      const modelRows = relevant.filter(x => x.modelId === model);
      if (new Set(modelRows.map(x => x.configuration?.id).filter(Boolean)).size > 1) configurationExclusions.push(`mixed_configuration_across_items:${model}`);
      if (new Set(modelRows.map(x => x.modelVersion).filter(Boolean)).size > 1) configurationExclusions.push(`mixed_known_backend_versions:${model}`);
    }
    if (l.length && r.length) {
      if (requestedCondition(l[0]) !== requestedCondition(r[0])) configurationExclusions.push('different_requested_controls');
      if (l[0].configuration?.executionClass !== r[0].configuration?.executionClass) configurationExclusions.push('different_execution_classes');
      const environments = [...l, ...r].map(x => x.conditions.environmentHash).filter(Boolean);
      if (new Set(environments).size > 1) configurationExclusions.push('known_environment_difference');
    }
    const eligible = runs.filter(r => auditRunEligibility(r).valid);
    const measuredModels = [...new Set(eligible.map(r => r.modelId))];
    const errorDiagnostics = { version: 'exact-text-provenance-v1', left: l.map(runErrorDiagnostic), right: r.map(runErrorDiagnostic) };
    return {
      questionId: q.id, questionVersion: q.version, inputHash: q.inputHash, packageHash: q.packageHash, scorer: q.scorer,
      familyId: q.family?.id ?? null, dimension: q.dimension, role: q.role, usage: q.usage, experimentalArm: q.experimentalArm, capabilityTags: q.capabilityTags,
      left, right, paired, exclusions, observedPair,
      errorDiagnostics,
      recordedErrorComparison: compareRecordedErrors(errorDiagnostics.left, errorDiagnostics.right, plan.expectedRunsPerModel, observedPair),
      linkedHistoricalOutcomes: linkedHistoricalOutcomes(q.source),
      observedDelta: observedPair ? left.meanScore! - right.meanScore! : null,
      configurationPair: configurationExclusions.length === 0, configurationExclusions,
      configurationWarnings: ['Exact backend weights/hardware may be unknown; this is a configured-service comparison, not an isolated model-weight effect.'],
      delta: paired ? left.meanScore! - right.meanScore! : null,
      validModels: measuredModels.length, validRuns: eligible.length,
      passRate: mean(eligible.map(r => Number(r.strictPass))),
      saturation: eligible.length > 0 && eligible.every(r => r.strictPass === true),
      floor: eligible.length > 0 && eligible.every(r => r.strictPass === false),
      lowEffectiveSample: measuredModels.length < 2 || !paired,
      confirmationEvidenceDeclared: q.usage === 'confirmation' ? !!q.confirmation?.isolationEvidence && !!q.confirmation.accessEvidence : null,
    };
  });
  type Item = typeof items[number];
  const summarize = (rows: Item[]) => {
    const pairs = rows.filter(r => r.paired), n = pairs.length;
    const families = [...new Set(pairs.filter(r => r.familyId).map(r => r.familyId!))].sort().map(id => {
      const members = pairs.filter(r => r.familyId === id);
      return { familyId: id, pairedItems: members.length, questionIds: members.map(r => r.questionId), leftMean: mean(members.map(r => r.left.meanScore!))!, rightMean: mean(members.map(r => r.right.meanScore!))!, delta: mean(members.map(r => r.delta!))! };
    });
    const a = pairs.filter(r => r.left.strictPass && !r.right.strictPass).length;
    const b = pairs.filter(r => !r.left.strictPass && r.right.strictPass).length;
    return {
      plannedItems: rows.length, declaredFamilyCount: new Set(rows.map(r => r.familyId).filter(Boolean)).size,
      unknownFamilyItems: rows.filter(r => !r.familyId).length,
      pairedItems: n, familyCount: families.length, coverage: rows.length ? n / rows.length : 0,
      leftMean: mean(pairs.map(r => r.left.meanScore!)), rightMean: mean(pairs.map(r => r.right.meanScore!)), itemMeanDelta: mean(pairs.map(r => r.delta!)),
      familyEqualMeanDelta: mean(families.map(f => f.delta)),
      leftOnlySuccess: a, rightOnlySuccess: b,
      bothSuccess: pairs.filter(r => r.left.strictPass && r.right.strictPass).length,
      bothFailure: pairs.filter(r => !r.left.strictPass && !r.right.strictPass).length,
      discordanceRate: n ? (a + b) / n : null, netWinRate: n ? (a - b) / n : null,
      exclusions: tally(rows.flatMap(r => r.exclusions)), families,
    };
  };
  const summary = summarize(items), i = plan.inference;
  const descriptive = (select: (x: Item) => boolean) => summarize(items.map(x => ({ ...x, paired: select(x), delta: select(x) ? x.observedDelta : null })));
  const observedSummary = descriptive(x => x.observedPair);
  const configurationSummary = descriptive(x => x.configurationPair);
  const recordedErrorSummary = {
    scope: 'exploratory_saved_requirement_outcomes_not_core_success_or_formal_acceptance',
    plannedItems: items.length,
    evidencePairedItems: items.filter(x => x.recordedErrorComparison.evidencePaired).length,
    recordedErrorDifferenceItems: items.filter(x => x.recordedErrorComparison.recordedErrorPatternDiffers === true).length,
    noRecordedErrorDifferenceItems: items.filter(x => x.recordedErrorComparison.recordedErrorPatternDiffers === false).length,
    unmeasuredItems: items.filter(x => !x.recordedErrorComparison.evidencePaired).length,
    declaredRelatedGroups: new Set(items.filter(x => x.recordedErrorComparison.evidencePaired).map(x => x.familyId).filter(Boolean)).size,
    replacesFormalThresholds: false,
  };
  const reasons: string[] = [];
  if (!i) reasons.push('exploratory_no_preregistration');
  if (summary.familyCount < (i?.minFamilies ?? 2)) reasons.push('too_few_families');
  if (summary.pairedItems < (i?.minPairedItems ?? 1)) reasons.push('too_few_pairs');
  if (summary.coverage < (i?.minCoverage ?? 1) || unmatchedRuns.length > 0) reasons.push('insufficient_or_unmatched_coverage');
  if (i && new Set(data.questions.map(q => q.usage)).size > 1) reasons.push('mixed_data_usages');
  if (i && validation.warnings.some(w => w.startsWith('Development/confirmation') || w.startsWith('Unproven confirmation'))) reasons.push('confirmation_isolation_unproven');
  // A model label is one declared configuration: do not pool backend revisions unnoticed across questions.
  for (const model of [plan.left, plan.right]) if (new Set(relevant.filter(r => r.modelId === model).map(r => r.modelVersion)).size > 1) reasons.push(`mixed_model_versions:${model}`);
  // Percentile resampling cannot estimate unseen family variation from a point mass.
  // In particular, an all-pass/all-fail sample must not manufacture equivalence/significance.
  if (summary.families.length > 0 && new Set(summary.families.map(f => f.delta)).size === 1) reasons.push('degenerate_family_deltas_no_uncertainty_estimate');
  const invalidMeasurement = summary.pairedItems === 0;
  const interval = !invalidMeasurement && reasons.length === 0 ? bootstrap(summary.families.map(f => f.delta), plan.bootstrap) : null;
  let conclusion: 'meaningful_directional_difference' | 'equivalent_within_prespecified_margin' | 'insufficient_evidence' | 'measurement_invalid' = invalidMeasurement ? 'measurement_invalid' : 'insufficient_evidence';
  let direction: 'left' | 'right' | null = null;
  if (interval && i) {
    if (interval.low > i.minimumPracticalDifference) { conclusion = 'meaningful_directional_difference'; direction = 'left'; }
    else if (interval.high < -i.minimumPracticalDifference) { conclusion = 'meaningful_directional_difference'; direction = 'right'; }
    else if (i.equivalenceMargin !== null && interval.low > -i.equivalenceMargin && interval.high < i.equivalenceMargin) conclusion = 'equivalent_within_prespecified_margin';
    else reasons.push('interval_does_not_establish_practical_direction_or_equivalence');
  }
  const strata = (field: 'dimension' | 'familyId' | 'role') => [...new Set(items.map(r => r[field]))].map(value => ({ value, ...summarize(items.filter(r => r[field] === value)) }));
  return {
    version: 'family-paired-discrimination-v1.1', schemaVersion: data.schemaVersion, plan,
    scoreScale: '0..100, delta=left-right', aggregation: 'Equal questions within each family, equal families in primary mean; repeats averaged per question. Strict group success requires every planned repetition to pass.',
    summary, observedSummary, configurationSummary, recordedErrorSummary, conclusionScope: 'strict_pairs_only', items, unmatchedRuns, byDimension: strata('dimension'), byFamily: strata('familyId'), byRole: strata('role'),
    failures: tally(relevant.filter(r => !auditRunEligibility(r).valid).map(r => auditRunEligibility(r).reason)),
    bootstrap: { ...plan.bootstrap, algorithm: 'mulberry32-cluster-percentile-v1', unit: 'declared_evidenced_family', interval },
    conclusion, direction, reasons, validationWarnings: validation.warnings,
    rawRuns: relevant,
    limitations: [
      'Family independence and registration evidence are declared provenance, not automatically certified by this calculation.',
      'A frozen package proves identity, not secret confirmation material. No ranking, automatic deletion or promotion.',
      'Intervals are conditional on valid paired coverage; missing outcomes can bias them. No missing-at-random assumption is established.',
      'Exploratory strata/multiple model pairs have no multiplicity correction and cannot replace a preregistered primary comparison.',
      'Sample minimums are declared policy, not a power calculation. All-equal family deltas withhold bootstrap inference.',
    ],
  };
}

export function renderFamilyPairedReport(r: ReturnType<typeof familyPairedDiscrimination>): string {
  const s = r.summary;
  const lines = [
    `Family paired discrimination / ${r.version}`,
    `Models: ${r.plan.left} vs ${r.plan.right}; conclusion=${r.conclusion}; direction=${r.direction ?? 'unknown'}`,
    `Conclusion scope: strict pairs only; it does not invalidate saved outcomes. Observed pairs=${r.observedSummary.pairedItems}; configured-service comparable pairs=${r.configurationSummary.pairedItems}; strict pairs=${s.pairedItems}`,
    `Observed (not a controlled difference): ${JSON.stringify(r.observedSummary)}`,
    `Configured-service descriptive results (no inference interval): ${JSON.stringify(r.configurationSummary)}`,
    `Recorded representation/condition error comparison (not core success or formal acceptance): ${JSON.stringify(r.recordedErrorSummary)}`,
    `Paired coverage: ${s.pairedItems}/${s.plannedItems} (${(100 * s.coverage).toFixed(2)}%); evidenced families=${s.familyCount} paired / ${s.declaredFamilyCount} declared; unknown-family items=${s.unknownFamilyItems}`,
    `Means (paired items, 0..100): left=${s.leftMean ?? 'unknown'} right=${s.rightMean ?? 'unknown'}`,
    `Net score delta (left-right): item=${s.itemMeanDelta ?? 'unknown'}; family equal=${s.familyEqualMeanDelta ?? 'unknown'}`,
    `Strict outcomes: A-only=${s.leftOnlySuccess}, B-only=${s.rightOnlySuccess}, both=${s.bothSuccess}, neither=${s.bothFailure}`,
    `Discordance=${s.discordanceRate ?? 'unknown'}; net win=${s.netWinRate ?? 'unknown'}; these are different metrics.`,
    `Bootstrap: ${JSON.stringify(r.bootstrap)}; reasons=${r.reasons.join(', ') || 'none'}`,
    `Failures (excluded): ${JSON.stringify(r.failures)}; unmatched versions/inputs/scorers=${r.unmatchedRuns.length}`,
    `Aggregation: ${r.aggregation}`, `Plan: ${JSON.stringify(r.plan)}`,
    ...r.items.map(x => `${x.questionId}@${x.questionVersion ?? 'unknown'} / family=${x.familyId ?? 'unknown'} / scorer=${JSON.stringify(x.scorer)} / paired=${x.paired} / delta=${x.delta ?? 'unknown'} / excluded=${x.exclusions.join(',')} / runs=${x.left.validRuns}+${x.right.validRuns}`),
    ...r.items.flatMap(x => [...x.errorDiagnostics.left, ...x.errorDiagnostics.right].map(d => `SAVED REQUIREMENT DIAGNOSTIC ${x.questionId}/${d.modelId}/${d.runId}: score=${d.score}; strictPass=${d.strictPass}; verdictKind=${d.verdictKind}; recordedSubstantiveError=${d.recordedSubstantiveError}; categories=${d.failureCategories.join(',') || 'none_or_unmeasured'}; receipt=${d.receipt?.path ?? 'absent'}`)),
    ...r.items.flatMap(x => [...x.errorDiagnostics.left, ...x.errorDiagnostics.right].filter(d => d.attributionLimit).map(d => `SAVED ATTRIBUTION LIMIT ${x.questionId}/${d.modelId}/${d.runId}: ${d.attributionLimit!.explanation}; requirements=${d.attributionLimit!.affectedRequirementIds.join(',')}; independent meaning error not established; receipt=${d.attributionLimit!.receipt.path}`)),
    ...r.items.flatMap(x => x.linkedHistoricalOutcomes.map(h => `RETAINED HISTORY ${x.questionId}/${h.modelId}/${h.runId}: state=${h.state}; score=${h.score}; outside this separately authorized cohort: ${h.reason}; original=${h.evidence?.path}`)),
    `Dimensions: ${JSON.stringify(r.byDimension)}`, `Roles: ${JSON.stringify(r.byRole)}`,
    ...r.limitations.map(x => `LIMIT: ${x}`), ...r.validationWarnings.map(x => `WARNING: ${x}`),
    'Recorded decision errors are outcomes, not proof of independent cognitive causes; numerical propagation or group-weight amplification may require a separate saved attribution limit.',
    'Machine-readable JSON includes exact run conditions, versions, repetitions, provenance and raw rows. Historical thresholds unchanged.',
  ];
  return lines.join('\n') + '\n';
}
