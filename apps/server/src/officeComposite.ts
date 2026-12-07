import { DIMENSION_WEIGHTS, snapshotHash } from '@zxbench/core';
import type { Scenario } from '@zxbench/types';

export const OFFICE_COMPOSITE_VERSION = 'office-composite-v1';
export const OFFICE_COMPOSITE_SUITE = 'formal-1.1.1';
export const OFFICE_COMPOSITE_RELEASE = '1eccd103d532607697c5c13a257b07fbf2fe20cc2999e7a370e2ed447d159a94';

export function officeProfile(name: string, baseUrl: string) {
  return snapshotHash({ name, baseUrl: baseUrl.replace(/\/+$/, '') });
}

export function combineAgentExecution(workflow: number, loop: number) {
  const workflowWeight = DIMENSION_WEIGHTS.agent_workflow;
  const loopWeight = DIMENSION_WEIGHTS.agent_loop;
  return (workflowWeight * workflow + loopWeight * loop) / (workflowWeight + loopWeight);
}

export function projectAnchorScenarios(scenarios: Scenario[]): Scenario[] {
  const selectedCounts = new Map<string, number>();
  const sourceKey = (source: NonNullable<Scenario['benchmarkSource']>) => `${source.releaseId}/${source.id}`;
  for (const { benchmarkSource: source } of scenarios) {
    if (!source?.dimension || !source.difficulty) continue;
    const key = sourceKey(source);
    selectedCounts.set(key, (selectedCounts.get(key) ?? 0) + 1);
  }
  return scenarios.map(scenario => {
    const source = scenario.benchmarkSource;
    if (!source) return scenario;
    // Older snapshots may contain provenance without a complete source scoring contract.
    if (!source.dimension || !source.difficulty) return { ...scenario, benchmarkSource: undefined };
    // Completeness is defined by this anchor selection, not the larger source bank.
    return { ...scenario, benchmarkSource: { ...source,
      category: source.category ?? scenario.category, taskCount: selectedCounts.get(sourceKey(source))! } };
  });
}

export function officeComposite(scores: Record<string, number>, office: number) {
  const keys = Object.keys(DIMENSION_WEIGHTS);
  if (keys.some(key => !Number.isFinite(scores[key]) || scores[key] < 0 || scores[key] > 100)
    || !Number.isFinite(office) || office < 0 || office > 100) return null;
  const legacy = keys.reduce((total, key) => total + DIMENSION_WEIGHTS[key] * scores[key], 0);
  return {
    averageScore: Math.round((legacy * 0.92 + office * 0.08) * 100) / 100,
    agentExecution: combineAgentExecution(scores.agent_workflow, scores.agent_loop),
  };
}
