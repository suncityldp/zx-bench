import type { Scenario, ScenarioResult } from '@zxbench/types';
import { snapshotHash } from './pack.js';

export interface ReferenceCandidate { id: string; kind: 'reference' | 'equivalent' | 'negative'; payload: unknown }
export function assertExecutionQualification(scenario:Scenario,receipt:any,artifactHash:string) {
  if(receipt?.version!=='execution-reference-v2'||receipt.scenarioId!==scenario.id||receipt.scenarioHash!==scenario.scenarioHash
    ||receipt.graderVersion!==scenario.graderVersion||receipt.evaluatorArtifactHash!==artifactHash||receipt.passed!==true)
    throw Error(`EXECUTION_QUALIFICATION_STALE: ${scenario.id}`);
  const observations=receipt.observations;
  if(!Array.isArray(observations)||!['reference','equivalent','negative'].every(kind=>observations.some(o=>o.kind===kind))
    ||new Set(observations.map(o=>o.id)).size!==observations.length
    ||observations.some(o=>!o.measured||!o.passed||!o.inputHash||!Number.isFinite(o.score)
      ||!['reference','equivalent','negative'].includes(o.kind)||(o.kind==='negative'?o.score>=60:o.score!==100)))
    throw Error(`EXECUTION_QUALIFICATION_INVALID: ${scenario.id}`);
}
export async function qualifyExecutionReference(scenario: Scenario, candidates: ReferenceCandidate[],
  evaluate: (candidate: ReferenceCandidate) => Promise<Partial<ScenarioResult>>) {
  if (!['reference','equivalent','negative'].every(kind => candidates.some(c => c.kind === kind))
    || new Set(candidates.map(c=>c.id)).size !== candidates.length) throw Error('REFERENCE_CANDIDATE_COVERAGE_REQUIRED');
  const observations=[];
  for(const candidate of candidates) {
    const result=await evaluate(candidate);
    const measured=result.environmentError!==true && result.humanReviewRequired!==true
      && result.totalScore!=null && (result.axisCoverage??1)>0;
    const valid=measured && (candidate.kind==='negative' ? result.totalScore!<60
      : result.totalScore===100 && (result.criterionResults??[]).every(c=>!c.critical||c.status==='pass'));
    observations.push({id:candidate.id,kind:candidate.kind,inputHash:snapshotHash(candidate.payload),
      score:result.totalScore,measured,passed:valid,evidence:result.evidence??[]});
  }
  return {version:'execution-reference-v2' as const,scenarioId:scenario.id,scenarioHash:scenario.scenarioHash,
    graderVersion:scenario.graderVersion,passed:observations.every(c=>c.passed),observations};
}
