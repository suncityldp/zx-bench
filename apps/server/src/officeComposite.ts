import { DIMENSION_WEIGHTS, snapshotHash } from '@zxbench/core';
import type { Scenario } from '@zxbench/types';

export const OFFICE_COMPOSITE_VERSION = 'office-composite-v1';
export const OFFICE_COMPOSITE_SUITE = 'formal-2.1.3';
export const OFFICE_COMPOSITE_RELEASE = '8d8780265750c9db9a0482fe2efcebcbc4ce086e97d3b44bae7ee86268802387';
export const OFFICE_COMPOSITE_RELEASES = new Set([
  OFFICE_COMPOSITE_RELEASE,
]);

/** Checks whether a loaded office release hash matches the active formal-2.1.3 suite. */
export function isCompatibleOfficeReleaseHash(hash?: string | null): boolean {
  return typeof hash === 'string' && OFFICE_COMPOSITE_RELEASES.has(hash);
}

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


type OfficeAnchorRun = {
  caseId:string; batchId?:string|null; imageId:string; profile?:string; cohort?:string;
  measurementIssue?:string; score:{totalScore:number|null}|null;
};

// Rows arrive in chronological order. An incomplete first attempt must not be replaced by a higher score.
export function officeAnchorBatch(rows:OfficeAnchorRun[], ids:string[], profile:string) {
  const groups = new Map<string, {batchId:string; scores:Map<string,number|null>}>();
  for (const row of rows) {
    if (row.profile!==profile || row.cohort!=='formal' || !row.batchId || row.measurementIssue || !ids.includes(row.caseId)) continue;
    const key = JSON.stringify([row.batchId,row.imageId]);
    const group = groups.get(key) ?? {batchId:row.batchId,scores:new Map<string,number|null>()};
    if (!group.scores.has(row.caseId)) group.scores.set(row.caseId,row.score?.totalScore ?? null);
    groups.set(key, group);
  }
  const complete = [...groups.values()].filter(group=>ids.every(id=>group.scores.get(id)!=null));
  if (complete.length===1) return complete[0];
  return groups.size===1 ? [...groups.values()][0] : undefined;
}
