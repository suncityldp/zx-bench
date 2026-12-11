import type { EvalRunConfig, Scenario } from '@zxbench/types';

const reviewedSemanticVersion = /\+reviewed-judge-v1$/;
export const RELEASED_CITATION_LIST_VERSION = '5.0.2';

export function hasReviewedReleasedRubric(scenario: Scenario): boolean {
  const requirements = scenario.requirements as { reviewedRubric?: { version?: string; scoreMode?: string; criteria?: { checks?: unknown[] }[] } } | undefined;
  const rubric = requirements?.reviewedRubric;
  const supported = rubric?.version === '5.0' || (['6.0','6.1'].includes(rubric?.version ?? '') && rubric?.scoreMode === 'checklist_v1'
    && rubric.criteria?.every(criterion => (criterion.checks?.length ?? 0) > 0));
  return scenario.dimension === 'hallucination_resistance' && scenario.grader === 'hallucination_resistance'
    && Boolean(supported) && (rubric?.criteria?.length ?? 0) > 0;
}

// A new snapshot version opts in. Old snapshots retain their original routing;
// disabling Judge or omitting its credentials must never start a billable call.
export function releasedJudgeConfig(scenario: Scenario, config: EvalRunConfig): EvalRunConfig {
  if (!scenario.benchmarkSource) return config;
  if (hasReviewedReleasedRubric(scenario) && (
    scenario.graderVersion === 'hallucination_v8_citation_context'
    || (scenario.graderVersion === 'hallucination_v5' && reviewedSemanticVersion.test(scenario.scenarioVersion ?? ''))
  )) return config;
  return { ...config, judgeEnabled: false, escalationEnabled: false };
}

export function reviewedReleasedSemanticVersion(scenario: Scenario): string | undefined {
  if (!scenario.benchmarkSource || scenario.graderVersion !== 'hallucination_v5' || !hasReviewedReleasedRubric(scenario)) return undefined;
  return `${scenario.scenarioVersion}+reviewed-judge-v1`;
}
