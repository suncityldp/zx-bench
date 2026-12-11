import type { Scenario } from '@zxbench/types';
import { snapshotHash } from '@zxbench/core';
import { hasReviewedReleasedRubric } from './releasedJudgePolicy.js';

/** Catalogue metadata is evidence to inspect, not a substitute for human review. */
export function releaseQuality(scenarios: Scenario[]) {
  const count = (field: 'dimension' | 'difficulty' | 'grader') => Object.fromEntries(
    [...new Set(scenarios.map(s => s[field]))].sort().map(value =>
      [value, scenarios.filter(s => s[field] === value).length]));
  const rows = scenarios.map(scenario => {
    const req = scenario.requirements as Record<string, unknown>;
    const binding = req?.nativeSource ?? req?.source11 ?? req?.selectedStructured ?? req?.selectedJson ?? req?.selectedProgram;
    const rubric = req?.reviewedRubric as { reference?: string; criteria?: unknown[] } | undefined;
    const review = scenario.reviewStatus ?? 'unknown';
    return {
      id: scenario.id, scenarioHash: scenario.scenarioHash, dimension: scenario.dimension,
      grader: scenario.grader, reviewStatus: review,
      reviewEvidenceRequired: !['verified', 'reviewed', 'frozen_stage_pair_reviewed',
        'codex_independent_fixed_instance_reviewed', 'docker_baseline_and_reference_verified',
        'verified_docker_reference_and_baseline'].includes(review),
      goldSource: scenario.goldSource ?? null,
      hasReferenceMaterial: Boolean(scenario.goldSource || rubric?.reference || req?.answer || binding),
      semanticRubricCriteria: rubric?.criteria?.length ?? 0,
      releasedSemanticJudge: hasReviewedReleasedRubric(scenario),
      originalTier: scenario.tier, distribution: 'public' as const, confidentialHoldout: false,
      promptCharacters: [...scenario.promptTemplate].length,
      promptTokens: null,
      replayEvidence: binding ? 'frozen_binding_and_saved_delivery' : 'grader_specific',
    };
  });
  return { version: 'release-quality-v1', catalogueHash: snapshotHash(scenarios),
    executionInstances: scenarios.length,
    sourceQuestions: new Set(scenarios.map(s => s.benchmarkSource
      ? `${s.benchmarkSource.releaseId}/${s.benchmarkSource.id}` : s.id)).size,
    dimensions: count('dimension'), difficulties: count('difficulty'), graders: count('grader'),
    distribution: { public: scenarios.length, confidentialHoldout: 0,
      exposedLegacyPrivateLabels: rows.filter(s => s.originalTier !== 'public_dev').length },
    reviewEvidenceRequired: rows.filter(s => s.reviewEvidenceRequired).length,
    missingGoldSourceField: rows.filter(s => !s.goldSource).length,
    semanticRubricCount: rows.filter(s => s.semanticRubricCriteria > 0).length,
    tokenMeasurement: 'requires_target_tokenizer', rows };
}
