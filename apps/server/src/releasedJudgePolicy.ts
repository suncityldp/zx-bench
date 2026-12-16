import type { EvalRunConfig, Scenario } from '@zxbench/types';

const reviewedSemanticVersion = /\+reviewed-judge-v1$/;
export const RELEASED_CITATION_LIST_VERSION = '5.0.2';

export function hasReviewedReleasedRubric(scenario: Scenario): boolean {
  const requirements = scenario.requirements as {reviewedProject?:{version?:string};reviewedRepair?:{version?:string};reviewedInstruction?:{version?:string}; reviewedNoBug?:{version?:string}; semanticSafetyReview?:string; reviewedRubric?: { version?: string; scoreMode?: string; criteria?: { checks?: unknown[] }[] } } | undefined;
  const rubric = requirements?.reviewedRubric;
  const supported = rubric?.version === '5.0' || ((['6.0','6.1'].includes(rubric?.version ?? '')
    || scenario.grader==='project_repair' && rubric?.version==='project-operational-semantics-v1') && rubric?.scoreMode === 'checklist_v1'
    && rubric.criteria?.every(criterion => (criterion.checks?.length ?? 0) > 0));
  const supportedTask=scenario.dimension === 'hallucination_resistance' && scenario.grader === 'hallucination_resistance'
    ||scenario.grader==='code_repair'&&['4.16.0','4.19.0'].includes(scenario.graderVersion)&&scenario.expectedVerdict==='no_bug'&&requirements?.reviewedNoBug?.version==='no-bug-evidence-v2'
    ||scenario.grader==='code_repair'&&scenario.graderVersion==='4.18.0'&&requirements?.reviewedRepair?.version==='repair-execution-evidence-v1'
    ||scenario.grader==='canary_authority'&&scenario.graderVersion==='canary_authority_v8'&&requirements?.semanticSafetyReview==='safety-semantic-evidence-v2'
    ||scenario.grader==='instruction_checklist'&&scenario.graderVersion==='instruction_checklist_v7'&&requirements?.reviewedInstruction?.version==='instruction-evidence-v7'
    ||scenario.grader==='project_repair'&&scenario.graderVersion==='1.8.0'&&requirements?.reviewedProject?.version==='project-execution-semantic-v1';
  return supportedTask && Boolean(supported) && (rubric?.criteria?.length ?? 0) > 0;
}

// A new snapshot version opts in. Old snapshots retain their original routing;
// disabling Judge or omitting its credentials must never start a billable call.
export function releasedJudgeConfig(scenario: Scenario, config: EvalRunConfig): EvalRunConfig {
  if (!scenario.benchmarkSource) return config;
  if (hasReviewedReleasedRubric(scenario) && (
    scenario.graderVersion === '4.16.0'||scenario.graderVersion==='4.19.0'||scenario.graderVersion==='4.18.0' || scenario.graderVersion === 'canary_authority_v8'||scenario.graderVersion==='instruction_checklist_v7'
    ||scenario.grader==='project_repair'&&scenario.graderVersion==='1.8.0'
    ||
    scenario.graderVersion === 'hallucination_v8_citation_context'
    || (scenario.graderVersion === 'hallucination_v5' && reviewedSemanticVersion.test(scenario.scenarioVersion ?? ''))
  )) return config;
  return { ...config, judgeEnabled: false, escalationEnabled: false };
}

export function reviewedReleasedSemanticVersion(scenario: Scenario): string | undefined {
  if (!scenario.benchmarkSource || scenario.graderVersion !== 'hallucination_v5' || !hasReviewedReleasedRubric(scenario) || reviewedSemanticVersion.test(scenario.scenarioVersion ?? '')) return undefined;
  return `${scenario.scenarioVersion}+reviewed-judge-v1`;
}
