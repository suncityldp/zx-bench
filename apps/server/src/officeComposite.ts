import { DIMENSION_WEIGHTS, snapshotHash } from '@zxbench/core';

export const OFFICE_COMPOSITE_VERSION = 'office-composite-v1';
export const OFFICE_COMPOSITE_SUITE = 'formal-1.1.1';
export const OFFICE_COMPOSITE_RELEASE = '1eccd103d532607697c5c13a257b07fbf2fe20cc2999e7a370e2ed447d159a94';

export function officeProfile(name: string, baseUrl: string) {
  return snapshotHash({ name, baseUrl: baseUrl.replace(/\/+$/, '') });
}

export function officeComposite(scores: Record<string, number>, office: number) {
  const keys = Object.keys(DIMENSION_WEIGHTS);
  if (keys.some(key => !Number.isFinite(scores[key]) || scores[key] < 0 || scores[key] > 100)
    || !Number.isFinite(office) || office < 0 || office > 100) return null;
  const legacy = keys.reduce((total, key) => total + DIMENSION_WEIGHTS[key] * scores[key], 0);
  return {
    averageScore: Math.round((legacy * 0.92 + office * 0.08) * 100) / 100,
    agentExecution: (8 * scores.agent_workflow + 3 * scores.agent_loop) / 11,
  };
}
