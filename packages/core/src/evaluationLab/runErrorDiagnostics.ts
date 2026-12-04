import type { AuditRun } from './discriminationContract.js';

const object = (v: unknown): Record<string, any> => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, any> : {};
const text = (v: unknown) => typeof v === 'string' && v.trim() ? v : null;
const digest = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/i.test(v) ? v : null;
const category = (v: unknown) => ['none', 'substantive_representation', 'substantive_information_condition', 'substantive_business_decision', 'amount_only', 'amount_related', 'proof_only', 'arithmetic_only', 'boundary_only', 'unknown'].includes(v as string) ? v as string : 'unknown';

/** Displays saved text reviews OR objective requirement-check receipts. Never judges an answer. */
export function runErrorDiagnostic(run: AuditRun) {
  const evidence = object(run.evidence), objective = Object.hasOwn(evidence, 'objectiveRequirementCheck');
  const ambiguous = objective && Object.hasOwn(evidence, 'exactTextReview');
  const d = object(objective ? evidence.objectiveRequirementCheck : evidence.exactTextReview), binding = object(d.binding), receipt = object(d.receipt), checker = object(d.checker);
  const bound = !!digest(binding.answerSha256) && !!digest(binding.publicTaskSha256) && !!digest(binding.publicEvaluationSha256)
    && !!digest(binding.catalogSha256) && !!text(receipt.path) && !!digest(receipt.sha256) && Array.isArray(d.requirements) && d.requirements.length > 0
    && !ambiguous && (!objective || !!text(checker.version) && !!digest(checker.artifactSha256) && typeof d.measurementEligible === 'boolean');
  const requirements = bound ? d.requirements.map((raw: unknown) => {
    const x = object(raw);
    return { id: text(x.id), verdict: [true, false, null].includes(x.verdict) ? x.verdict as boolean | null : null,
      category: category(x.category), reason: text(x.reason), quote: text(x.quote),
      critical: typeof x.critical === 'boolean' ? x.critical : null,
      evidence: Array.isArray(x.evidence) ? x.evidence.filter((v: unknown) => text(v)) : [], checkerVersion: text(x.checkerVersion) };
  }) : [];
  const valid = bound && requirements.every((r: any) => r.id && r.reason && (r.verdict !== false || r.category !== 'none')
    && (!objective || r.critical !== null && r.evidence.length > 0 && r.checkerVersion === checker.version))
    && new Set(requirements.map((r: any) => r.id)).size === requirements.length;
  const facts = valid ? requirements : [];
  const errors = facts.filter((r: any) => r.verdict === false);
  const recorded = errors.some((r: any) => ['substantive_representation', 'substantive_information_condition'].includes(r.category));
  const business = errors.some((r: any) => r.category === 'substantive_business_decision');
  const complete = valid && facts.every((r: any) => r.verdict !== null && r.category !== 'unknown');
  const measurable = !objective || d.measurementEligible === true;
  const recordedSubstantiveError = !measurable ? null : recorded || business ? true : complete ? false : null;
  // A saved limitation can explain an alternative cause; it never changes a verdict or certifies cognition.
  const limit = object(evidence.attributionLimit), limitBinding = object(limit.binding), limitReceipt = object(limit.receipt);
  const ids = Array.isArray(limit.affectedRequirementIds) ? limit.affectedRequirementIds : [];
  const alternatives = Array.isArray(limit.alternativeExplanations) ? limit.alternativeExplanations : [];
  const attributionBound = valid && limit.independentMeaningErrorEstablished === false
    && ['answerSha256', 'publicTaskSha256', 'publicEvaluationSha256', 'catalogSha256'].every(k => digest(limitBinding[k]) && limitBinding[k] === binding[k])
    && !!text(limitReceipt.path) && !!digest(limitReceipt.sha256) && !!text(limit.explanation)
    && ids.length > 0 && ids.every((id: unknown) => text(id) && facts.some((f: any) => f.id === id)) && new Set(ids).size === ids.length
    && alternatives.length > 0 && alternatives.every((a: unknown) => ['numeric_error_propagation', 'shared_error_propagation', 'group_weight_amplification', 'other_unresolved_cause'].includes(a as string));
  const attributionLimit = attributionBound ? { explanation: limit.explanation as string, affectedRequirementIds: ids as string[],
    alternativeExplanations: alternatives as string[], independentMeaningErrorEstablished: false as const,
    receipt: { path: limitReceipt.path as string, sha256: limitReceipt.sha256 as string },
    binding: { answerSha256: binding.answerSha256 as string, publicTaskSha256: binding.publicTaskSha256 as string,
      publicEvaluationSha256: binding.publicEvaluationSha256 as string, catalogSha256: binding.catalogSha256 as string } } : null;
  return { runId: run.id, modelId: run.modelId, repetition: run.repetition, state: run.state, score: run.score, strictPass: run.strictPass,
    exactTextReviewAvailable: valid && !objective, requirementReviewAvailable: valid,
    verdictKind: valid ? objective ? 'objective_requirement_check' : 'exact_text_review' : null,
    checker: valid && objective ? { version: checker.version as string, artifactSha256: checker.artifactSha256 as string } : null,
    measurementEligible: valid ? measurable : false,
    receipt: valid ? { path: receipt.path as string, sha256: receipt.sha256 as string } : null,
    binding: valid ? { answerSha256: binding.answerSha256 as string, publicTaskSha256: binding.publicTaskSha256 as string,
      publicEvaluationSha256: binding.publicEvaluationSha256 as string, catalogSha256: binding.catalogSha256 as string } : null,
    requirements: facts, failureCategories: [...new Set(errors.map((r: any) => r.category))] as string[],
    recordedRepresentationOrConditionError: !measurable ? null : recorded ? true : complete ? false : null,
    recordedBusinessDecisionError: !measurable ? null : business ? true : complete ? false : null,
    recordedSubstantiveError,
    attributionLimit, attributionLimitState: attributionBound ? 'bound_limit_recorded' : Object.hasOwn(evidence, 'attributionLimit') ? 'unbound_limit_ignored' : 'not_supplied',
    interpretation: 'Saved text-review or objective-check provenance, not a new judgment or proof of internal cognition. Receipt metadata is not a cryptographic authenticity proof. Categories never override scores, strict full success or formal acceptance.' };
}

/** Describes saved error records across every planned repetition, not core success or a new score. */
export function compareRecordedErrors(left: ReturnType<typeof runErrorDiagnostic>[], right: ReturnType<typeof runErrorDiagnostic>[], expected: number, observedPair: boolean) {
  const source = (d: ReturnType<typeof runErrorDiagnostic>) => d.binding && JSON.stringify([
    d.verdictKind, d.checker?.version ?? null, d.checker?.artifactSha256 ?? null,
    d.binding.publicTaskSha256, d.binding.publicEvaluationSha256, d.binding.catalogSha256,
    d.requirements.map((f: any) => f.id).sort(),
  ]);
  const all = [...left, ...right];
  const eligible = observedPair && left.length === expected && right.length === expected
    && all.every(d => d.requirementReviewAvailable && d.recordedSubstantiveError !== null && d.repetition !== null)
    && new Set(all.map(source)).size === 1
    && new Set(left.map(d => d.repetition)).size === expected && new Set(right.map(d => d.repetition)).size === expected
    && left.every(d => right.some(r => r.repetition === d.repetition));
  const repetitions = eligible ? left.map(l => {
    const r = right.find(r => r.repetition === l.repetition)!;
    return { repetition: l.repetition, leftRunId: l.runId, rightRunId: r.runId,
      leftRecordedError: l.recordedSubstantiveError!, rightRecordedError: r.recordedSubstantiveError!,
      leftCategories: l.failureCategories, rightCategories: r.failureCategories };
  }) : [];
  const differing = repetitions.filter(r => r.leftRecordedError !== r.rightRecordedError);
  return { evidencePaired: eligible, recordedErrorPatternDiffers: eligible ? differing.length > 0 : null,
    leftOnlyRecordedErrorRepetitions: differing.filter(r => r.leftRecordedError).length,
    rightOnlyRecordedErrorRepetitions: differing.filter(r => r.rightRecordedError).length,
    repetitions,
    interpretation: 'Exploratory comparison of saved business/representation/condition errors only; amount-only errors do not create a substantive-error contrast. No such record is not core success. All repetitions, raw scores and strict outcomes remain separate. No ranking or formal acceptance change.' };
}

/** An explicitly linked older outcome remains visible, outside this separately authorized cohort. */
export function linkedHistoricalOutcomes(source: unknown) {
  const rows = object(source).linkedHistoricalOutcomes;
  if (!Array.isArray(rows)) return [];
  return rows.map((raw: unknown) => {
    const r = object(raw), evidence = object(r.evidence);
    return { runId: text(r.runId), modelId: text(r.modelId), state: text(r.state),
      score: r.score === null ? null : typeof r.score === 'number' && Number.isFinite(r.score) ? r.score : null,
      reason: text(r.reason), evidence: text(evidence.path) && digest(evidence.sha256) ? { path: evidence.path as string, sha256: evidence.sha256 as string } : null };
  }).filter(r => r.runId && r.modelId && r.state && r.reason && r.evidence);
}
