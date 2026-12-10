import { requireStructuredPython } from './structuredPythonRuntime.js';
import type { ScenarioResult, CriterionResult } from '@zxbench/types';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export type GeneratedFileOpsContract = { profile: 'cli-fileops4-fixed-v1' | 'cli-workflows2-fixed-v1' | 'cli-archives2-fixed-v1' | 'cli-records3-fixed-v1' | 'cli-configs3-fixed-v1' | 'cli-maintenance3-fixed-v1' | 'cli-ordered-config-execution-witness-v1'; sourceId: string; evidenceKey?: string };
const ids = new Set(['NEXT-CLI-TSV-LOGICAL-RECORDS-001','NEXT-CLI-ARCHIVE-CUTOFF-COLLISIONS-001','NEXT-CLI-DEDUP-OLDEST-UTF8-TIE-001','NEXT-CLI-FLATTEN-OCCUPIED-BASENAMES-001']);
const newIds = new Set(['NEXT-CLI-TOP-BYTE-FILES-001','NEXT-CLI-ERROR-LOG-RECORDS-001']);
const archiveIds = new Set(['NEXT-CLI-SELECTIVE-TAR-EXTRACT-001','NEXT-CLI-STRIP-ONE-RELEASE-PREFIX-001']);
const recordIds = new Set(['NEXT-CLI-ACCESS-STATUS-COUNTS-001','NEXT-CLI-LOOP-EXACT-REPAIR-001','NEXT-CLI-TOML-SECTION-REPAIR-001']);
const configIds = new Set(['NEXT-CLI-ACTUAL-LISTENER-CONFIG-001','NEXT-CLI-ACTUAL-REQUIREMENT-PIN-001','NEXT-CLI-ORDERED-FIELD-CONFIG-001']);
const maintenanceIds = new Set(['NEXT-CLI-SHEBANG-DIRECT-RUN-001','NEXT-CLI-ZERO-TIMEOUT-PRECEDENCE-001','NEXT-CLI-AUTHORIZED-MAINTENANCE-REVISIONS-001']);
/** Declared fixed fixtures only. Private expected state never enters the candidate namespace. */
export function evaluateGeneratedFileOps(sourceId: string, output: string, contract: GeneratedFileOpsContract): Partial<ScenarioResult> {
  if (sourceId !== contract.sourceId || !((contract.profile === 'cli-fileops4-fixed-v1' && ids.has(sourceId)) || (contract.profile === 'cli-workflows2-fixed-v1' && newIds.has(sourceId)) || (contract.profile === 'cli-archives2-fixed-v1' && archiveIds.has(sourceId)) || (contract.profile === 'cli-records3-fixed-v1' && recordIds.has(sourceId)) || (contract.profile === 'cli-configs3-fixed-v1' && configIds.has(sourceId)) || (contract.profile === 'cli-maintenance3-fixed-v1' && maintenanceIds.has(sourceId)) || (contract.profile === 'cli-ordered-config-execution-witness-v1' && sourceId === 'NEXT-CLI-ORDERED-FIELD-CONFIG-001'))) return {totalScore:0,environmentError:true,humanReviewRequired:true,evidence:['Declared file-operation profile unavailable']};
  try {
    const called = spawnSync(requireStructuredPython('grader').executable,['-B','-X','utf8',fileURLToPath(new URL('./generatedFileOps.py',import.meta.url))],{input:JSON.stringify({sourceId,modelOutput:output,evidenceKey:contract.evidenceKey,profile:contract.profile}),encoding:'utf8',windowsHide:true,timeout:180000,maxBuffer:4194304});
    if (called.status !== 0) throw Error(called.stderr || String(called.error));
    const actual=JSON.parse(called.stdout) as {status:string;checks:Array<{id:string;status:'pass'|'fail';detail:unknown}>;evidencePath?:string;issue?:string};
    const unknown=actual.status==='unknown';const score=actual.status==='pass'?100:0;
    const criteria:CriterionResult[]=actual.checks.map(c=>({id:c.id,description:'Published fixed final-state requirement',status:c.status,critical:true,source:'verified',evidence:JSON.stringify(c.detail)}));
    return {totalScore:score,deterministicScore:score,criterionResults:criteria,axisScores:unknown?{}:{task_result:score},axisEvidence:unknown?{}:{task_result:'verified'},axisCoverage:unknown?0:1,environmentError:unknown,humanReviewRequired:unknown,evidence:[JSON.stringify(actual),'Fixed final-state evidence only; no full algorithm/transient-write/private-read/security certification']};
  } catch(error) {return {totalScore:0,environmentError:true,humanReviewRequired:true,axisCoverage:0,evidence:[String(error)]};}
}
