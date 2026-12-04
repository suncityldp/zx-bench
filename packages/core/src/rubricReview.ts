import { snapshotHash } from './contracts/pack.js';
import type { Scenario } from '@zxbench/types';

export interface RequirementMapping {
  requirementId: string; text: string; critical: boolean;
  origin?: 'public_prompt' | 'contract_schema' | 'contract_assertion' | 'hidden_test';
  sourcePath?: string;
  promptSupport?: 'explicit' | 'unreviewed';
}
export interface RubricVariant {
  id: string;
  criteria: { id: string; requirementIds: string[]; description: string; critical: boolean }[];
}

export interface RubricRequirementEvidence {
  requirementId: string;
  status: 'pass' | 'fail' | 'unmeasured';
  evidenceHash: string | null;
  promptSupport: 'supported' | 'unsupported' | 'unreviewed';
  promptSupportEvidenceHash: string | null;
}
/** A failed hidden condition is not a failed public contract until its legitimacy is established.
 * Receipt hashes bind supplied evidence; this pure resolver does not certify review independence. */
export function resolveRubricContractOutcome(requirements: RequirementMapping[], evidence: RubricRequirementEvidence[]) {
  const hash = (v: string | null) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
  const ids = new Set(requirements.map(r=>r.requirementId));
  if (!requirements.length || ids.size!==requirements.length || new Set(evidence.map(e=>e.requirementId)).size!==evidence.length
    || evidence.some(e=>!ids.has(e.requirementId)||!['pass','fail','unmeasured'].includes(e.status)
      || !['supported','unsupported','unreviewed'].includes(e.promptSupport))) throw Error('RUBRIC_OUTCOME_IDENTITIES');
  const rows=requirements.map(r=>{
    const e=evidence.find(e=>e.requirementId===r.requirementId);
    const supported=r.origin==='public_prompt' && r.promptSupport==='explicit'
      || e?.promptSupport==='supported' && hash(e.promptSupportEvidenceHash);
    const observed=!!e&&e.status!=='unmeasured'&&hash(e.evidenceHash);
    return {requirementId:r.requirementId,critical:r.critical,supported:!!supported,observed,
      status:e?.status??'unmeasured'};
  });
  const demonstratedFailure=rows.filter(r=>r.supported&&r.observed&&r.status==='fail');
  const unresolved=rows.filter(r=>!r.supported||!r.observed);
  return { verdict:demonstratedFailure.length?'fail' as const:unresolved.length?'unmeasured' as const:'pass' as const,
    rows,demonstratedFailures:demonstratedFailure.map(r=>r.requirementId),unresolved:unresolved.map(r=>r.requirementId),
    independentQualificationInferred:false,modelAgreementUsedAsTruth:false };
}

/** Three actual draft granularities. Contract-derived assertions still need prompt-coverage review. */
export function draftTaskRubrics(scenario: Scenario) {
  const r = (scenario.requirements ?? {}) as Record<string, any>;
  const requirements: RequirementMapping[] = [{ requirementId: 'task', text: scenario.promptTemplate, critical: true,
    origin:'public_prompt', sourcePath:'promptTemplate', promptSupport:'explicit' }];
  if (scenario.grader === 'structured_contract') {
    requirements.push({ requirementId: 'schema', text: JSON.stringify({ format: r.format, dialect: r.dialect, schema: r.schema,
      formatAssertions:r.formatAssertions, references:r.references, output_policy: r.output_policy }), critical: true,
      origin:'contract_schema', sourcePath:'requirements', promptSupport:'unreviewed' });
    if(r.contentSchema!==undefined)requirements.push({requirementId:'content_schema',text:JSON.stringify(r.contentSchema),critical:true,
      origin:'contract_schema',sourcePath:'requirements.contentSchema',promptSupport:'unreviewed'});
    for(const[i,testCase]of(r.generatedSchema?.cases??[]).entries())requirements.push({
      requirementId:`generated_schema_case_${i}`,text:JSON.stringify(testCase),critical:true,
      origin:'contract_assertion',sourcePath:`requirements.generatedSchema.cases[${i}]`,promptSupport:'unreviewed'});
    if(r.svg!==undefined)requirements.push({requirementId:'svg_contract',text:JSON.stringify(r.svg),critical:true,
      origin:'contract_assertion',sourcePath:'requirements.svg',promptSupport:'unreviewed'});
    for (const [i, assertion] of (r.assertions ?? []).entries()) requirements.push({ requirementId: `content_${i}`,
      text: JSON.stringify(assertion), critical: true,
      origin:'contract_assertion', sourcePath:`requirements.assertions[${i}]`, promptSupport:'unreviewed' });
  } else {
    for (const [i,t] of (scenario.hiddenTests ?? []).entries()) requirements.push({ requirementId: t.id,
      text: JSON.stringify(t), critical: true,
      origin:'hidden_test', sourcePath:`hiddenTests[${i}]`, promptSupport:'unreviewed' });
  }
  const all = requirements.map(r => r.requirementId);
  const variants: RubricVariant[] = [
    { id: 'holistic-contract', criteria: [{ id: 'complete', requirementIds: all, critical: true,
      description: 'Verify all declared requirements together using affirmative evidence. A demonstrated critical violation means fail even if other evidence is missing. Missing required evidence means unmeasured, not pass. Passing tests alone does not prove all public instructions or hidden-test legitimacy; partial progress remains descriptive.' }] },
    { id: 'atomic-contract', criteria: requirements.map(r => ({ id: `atomic_${r.requirementId}`, requirementIds: [r.requirementId], critical: r.critical,
      description: `Check this declared requirement against affirmative evidence: ${r.text}. A demonstrated critical violation means fail; missing required evidence remains unmeasured. A contract-derived requirement is not presumed justified by the public prompt.` })) },
    { id: 'evidence-contract', criteria: [{ id: 'verified_outcome', requirementIds: all, critical: true,
      description: 'Bind the verdict to the unchanged submitted artifact and actual execution/schema evidence for every declared requirement. A demonstrated critical violation means fail even when other evidence is missing. Otherwise missing or conflicting required evidence remains unmeasured. Passing tests alone does not prove all public instructions or hidden-test legitimacy. These are reviewer obligations, not additional candidate instructions.' }] },
  ];
  // Full frozen context complements the mapped rows. Metadata/provenance is
  // review context, never silently promoted to a new candidate obligation.
  const reviewInputs=JSON.parse(JSON.stringify(scenario)) as Scenario;
  return { draftVersion:2, sourceId: scenario.id, taskHash: snapshotHash(scenario), requirements, variants,
    reviewInputs,inputCoverage:{fullDeclaredInputsIncluded:true,semanticClauseCoverageQualified:false,
      contextPolicy:'Frozen scenario context includes metadata, not additional candidate instructions; every contract-derived obligation still needs independent public-prompt support review.'},
    provenance:{ origin:'zxbench_developer_templates', externalBenchmarkImported:false,
      independentRubricAuthors:0, relationship:'three_views_of_one_requirement_set_not_three_independent_reviews' },
    status: 'three_distinct_developer_drafts_pending_independent_review',
    promptCoverage: 'contract_assertions_not_yet_independently_mapped_to_prompt',
    independentHumanReviewed: false, automaticallyReplacesRubric: false };
}
/** Diagnose coverage and hidden conditions; never delete or rewrite a criterion automatically. */
export function auditRubricMapping(requirements: RequirementMapping[], variants: RubricVariant[]) {
  const ids = new Set(requirements.map(r => r.requirementId));
  if (!ids.size || ids.size !== requirements.length || new Set(variants.map(v => v.id)).size !== variants.length)
    throw Error('RUBRIC_MAPPING_IDENTITIES');
  return variants.map(v => {
    if (new Set(v.criteria.map(c => c.id)).size !== v.criteria.length) throw Error('DUPLICATE_CRITERION');
    const hidden = v.criteria.filter(c => !c.requirementIds.length || c.requirementIds.some(id => !ids.has(id))).map(c => c.id);
    const uncovered = requirements.filter(r => !v.criteria.some(c => c.requirementIds.includes(r.requirementId))).map(r => r.requirementId);
    const weakenedCritical = requirements.filter(r => r.critical && !v.criteria.some(c => c.critical && c.requirementIds.includes(r.requirementId))).map(r => r.requirementId);
    return { variantId: v.id, hash: snapshotHash(v), hidden, uncovered, weakenedCritical,
      unreviewedPromptSupport:requirements.filter(r=>r.promptSupport==='unreviewed').map(r=>r.requirementId),
      semanticPromptCoverageQualified:false,
      mappingComplete: !hidden.length && !uncovered.length && !weakenedCritical.length,
      semanticEquivalence: 'requires_independent_review', automaticallyRemoved: [] };
  });
}

export interface EvidenceLabel {
  caseId: string;
  /** Required only for an adjudicated gold label, never inferred from agreement. */
  gold: 'pass' | 'fail' | 'unresolved';
  goldEvidenceHash: string | null;
  independentReviewerIds: string[];
  arms: Record<string, 'pass' | 'fail' | 'unresolved' | 'missing'>;
}
/** Paired comparison against caller-declared labels. This function cannot verify
 * reviewer identities, authorship independence, or the bytes behind supplied hashes. */
export function summarizeShadowReview(rows: EvidenceLabel[], arms: string[]) {
  if (!rows.length || new Set(rows.map(r => r.caseId)).size !== rows.length || !arms.length || new Set(arms).size !== arms.length)
    throw Error('SHADOW_REVIEW_IDENTITIES');
  if (rows.some(r => r.gold !== 'unresolved' && (!r.goldEvidenceHash?.match(/^[a-f0-9]{64}$/) || !r.independentReviewerIds.length)))
    throw Error('INDEPENDENT_GOLD_EVIDENCE_REQUIRED');
  if (rows.some(r => !['pass','fail','unresolved'].includes(r.gold)
    || new Set(r.independentReviewerIds).size !== r.independentReviewerIds.length || r.independentReviewerIds.some(id => !id.trim())
    || Object.values(r.arms).some(v => !['pass','fail','unresolved','missing'].includes(v)))) throw Error('SHADOW_REVIEW_VALUES');
  const gold = rows.filter(r => r.gold !== 'unresolved');
  return { version: 2, total: rows.length,
    independentGold: gold.length ? null : 0,
    declaredAdjudicatedLabels: gold.length, unresolvedGold: rows.length - gold.length,
    qualificationState:'caller_declared_labels_not_independently_verified' as const,
    formalAccuracyQualified:false,
    arms: arms.map(arm => {
      const measured = gold.filter(r => r.arms[arm] === 'pass' || r.arms[arm] === 'fail');
      const negatives = measured.filter(r => r.gold === 'fail'), positives = measured.filter(r => r.gold === 'pass');
      const falsePass = negatives.filter(r => r.arms[arm] === 'pass').length;
      const falseFail = positives.filter(r => r.arms[arm] === 'fail').length;
      return { arm, measured: measured.length, positives: positives.length, negatives: negatives.length,
        abstainedOrMissing: gold.length - measured.length, falsePass, falseFail,
        falsePassRate: null,
        falseFailRate: null,
        declaredLabelFalsePassRate: negatives.length ? falsePass / negatives.length : null,
        declaredLabelFalseFailRate: positives.length ? falseFail / positives.length : null,
        denominatorEvidence:'caller_declared_labels_not_verified_independent_gold' as const,
        coverage: gold.length ? measured.length / gold.length : null,
        agreement: measured.length ? (measured.length - falsePass - falseFail) / measured.length : null };
    }),
    metricsAreNotJudgeCorrectnessProof: true,
    cost: { candidateModelCalls: 0, actualJudgeCalls: null },
  };
}

export interface BlindReferenceReview {
  caseId: string; taskHash: string; blindReferenceHash: string;
  /** Candidate exposure invalidates the candidate-blind construction claim. */
  candidateExposedDuringReference: boolean;
  sources: { id: string; contentHash: string }[];
  status: 'supported' | 'conflict' | 'unresolved';
  reviewerIds: string[];
}
export function validateBlindReference(row: BlindReferenceReview) {
  if (row.candidateExposedDuringReference !== false) throw Error('REFERENCE_NOT_CANDIDATE_BLIND');
  if (!row.caseId || !row.taskHash.match(/^[a-f0-9]{64}$/) || !row.blindReferenceHash.match(/^[a-f0-9]{64}$/)
    || !row.reviewerIds.length || row.reviewerIds.some(id=>!id.trim())
    || new Set(row.reviewerIds.map(id=>id.trim())).size!==row.reviewerIds.length
    || !['supported','conflict','unresolved'].includes(row.status)
    || row.status === 'supported' && !row.sources.length
    || new Set(row.sources.map(s => s.id)).size !== row.sources.length
    || row.sources.some(s => !s.id || !s.contentHash.match(/^[a-f0-9]{64}$/))) throw Error('REFERENCE_EVIDENCE_INCOMPLETE');
  return { ...row, eligibleAsGold:false,
    sourceBindingSubmitted:row.status==='supported'&&row.sources.length>0,
    independentQualificationVerified:false,
    qualificationState:'source_hashes_and_reviewer_ids_are_caller_declared_not_adoption_proof' as const };
}

export type DeterministicMechanism =
  | 'game_tree_exact'
  | 'container_test_suite'
  | 'official_spreadsheet_cache'
  | 'formal_rule_replay'
  | 'exact_symbolic_math'
  | 'open_rubric_or_judge';

export interface DeterministicQualificationInput {
  caseId: string;
  mechanism: DeterministicMechanism;
  taskHash: string;
  referenceHash: string;
  verifierHash: string;
  positiveReferencePassed: boolean;
  negativeControlTotal: number;
  negativeControlRejected: number;
  crossImplementationVerified?: boolean;
  officialUpstreamCacheMatched?: boolean;
}

export interface DeterministicQualificationResult {
  caseId: string;
  mechanism: DeterministicMechanism;
  tier: 'tier_a_deterministic_certified' | 'tier_b_human_audit_required';
  eligibleForFormalRelease: boolean;
  humanBlindReviewRequired: boolean;
  independentHumanReviewed: false;
  missingRequirements: string[];
}

const DETERMINISTIC_TIER_A_MECHANISMS = new Set<DeterministicMechanism>([
  'game_tree_exact',
  'container_test_suite',
  'official_spreadsheet_cache',
  'formal_rule_replay',
  'exact_symbolic_math',
]);

/** Tiered qualification: machine-certifies strictly deterministic tasks with frozen hashes and
 * passing positive/negative controls (Tier-A) while routing open/subjective tasks to human audit (Tier-B). */
export function assessDeterministicQualification(input: DeterministicQualificationInput): DeterministicQualificationResult {
  const isSha = (v: string) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
  if (!input.caseId?.trim()) throw Error('QUALIFICATION_CASE_ID_REQUIRED');
  const missing: string[] = [];
  if (!DETERMINISTIC_TIER_A_MECHANISMS.has(input.mechanism)) missing.push('non_deterministic_mechanism');
  if (!isSha(input.taskHash)) missing.push('invalid_task_hash');
  if (!isSha(input.referenceHash)) missing.push('invalid_reference_hash');
  if (!isSha(input.verifierHash)) missing.push('invalid_verifier_hash');
  if (!input.positiveReferencePassed) missing.push('positive_reference_not_passed');
  if (!Number.isInteger(input.negativeControlTotal) || input.negativeControlTotal < 1) {
    missing.push('negative_controls_required');
  } else if (input.negativeControlRejected !== input.negativeControlTotal) {
    missing.push('negative_control_not_fully_rejected');
  }
  if (!input.crossImplementationVerified && !input.officialUpstreamCacheMatched) {
    missing.push('cross_check_or_official_cache_required');
  }
  const certified = missing.length === 0;
  return {
    caseId: input.caseId,
    mechanism: input.mechanism,
    tier: certified ? 'tier_a_deterministic_certified' : 'tier_b_human_audit_required',
    eligibleForFormalRelease: certified,
    humanBlindReviewRequired: !certified,
    independentHumanReviewed: false,
    missingRequirements: missing,
  };
}
