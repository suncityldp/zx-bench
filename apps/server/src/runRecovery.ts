import type {PrismaClient} from '@prisma/client';
import {createHash} from 'node:crypto';
import type {OutputMetadata,ModelResponse,Scenario,ScenarioResult} from '@zxbench/types';
import {inspectMeasurement,passesTaskThreshold} from '@zxbench/core';
import {recoverableCandidateRefusalIds} from './candidateConnection.js';

/** Keep only counters and retry decisions after each page. A scored sibling
 * must protect the entire question, even across a page boundary. */
export async function loadResumeState(db: Pick<PrismaClient, 'scenarioResult'>, evalRunId: string) {
  type Progress = {scenarioId:string; dimension:string; safetyLevel:string; totalScore:number;
    environmentError:boolean; passed:boolean};
  const progress = new Map<string,Progress>();
  const eligible = new Set<string>();
  const regrade = new Map<string,string>();
  // Sort small IDs once. Re-sorting full answer bodies for each page makes
  // SQLite repeatedly materialize the entire run in a temporary B-tree.
  const ids = await db.scenarioResult.findMany({
    where: {evalRunId}, select: {id:true},
    orderBy: [{finishedAt:'desc'}, {startedAt:'desc'}, {id:'desc'}],
  });
  const pageSize = 32;
  for (let offset=0; offset<ids.length; offset+=pageSize) {
    const keys = ids.slice(offset,offset+pageSize).map(row=>row.id);
    const page = await db.scenarioResult.findMany({
      where: {evalRunId,id:{in:keys}},
      select: {id:true, scenarioId:true, dimension:true, safetyLevel:true, totalScore:true,
        environmentError:true, evidence:true, graderVersion:true, modelOutput:true, reasoningContent:true, outputMetadata:true},
    });
    const retryable = recoverableCandidateRefusalIds(page);
    const indexed = new Map(page.map(row=>[row.id,row]));
    for (const key of keys) {
      const row = indexed.get(key);
      if (!row) throw new Error('Resume row changed during recovery: '+key);
      const {scenarioId,dimension,safetyLevel,totalScore,environmentError} = row;
      if (!retryable.has(scenarioId)) eligible.delete(scenarioId);
      if (progress.has(scenarioId)) continue;
      if(['grader_process_failed','python_runtime_unavailable'].includes(inspectMeasurement(row).reason))regrade.set(scenarioId,row.id);
      if (retryable.has(scenarioId)) eligible.add(scenarioId);
      progress.set(scenarioId, {scenarioId,dimension,safetyLevel,totalScore,environmentError,passed:passesTaskThreshold(row)});
    }
  }
  return {progress, eligible, regrade};
}

/** Only a single, frozen, deterministic delivery can be replayed automatically. */
export function savedGraderCandidate(scenario:Scenario,row:{id:string;scenarioId:string;scenarioVersion:string;runCount:number;modelOutput:string;reasoningContent:string|null;outputMetadata:string},attempts:number){
 if(row.scenarioId!==scenario.id||row.scenarioVersion!==scenario.scenarioVersion||attempts!==1||row.runCount!==1)
  throw Error('SAVED_GRADER_SCOPE_MISMATCH: '+row.id);
 const metadata=JSON.parse(row.outputMetadata);
 const native=['qualified_native_artifact','source11_native_register'].includes(scenario.grader);
 const selected=['selected_complete_program','selected_complete_json','selected_complete_structured'].includes(scenario.grader);
 if(!native&&!selected)throw Error('SAVED_GRADER_UNSUPPORTED: '+row.id);
 if(selected&&!metadata.executionWorldTrace?.parts){
  const delivery=metadata.selectedStructured??metadata.selectedProgram??metadata.selectedJson;
  if(!delivery?.protectedInput||!row.modelOutput.trim()||
    createHash('sha256').update(row.modelOutput).digest('hex')!==delivery.artifact?.sha256)
   throw Error('SAVED_GRADER_DELIVERY_CHANGED: '+row.id);
 }
 const response:ModelResponse={content:row.modelOutput,reasoningContent:row.reasoningContent??undefined,
  finishReason:metadata.finishReason,usage:{inputTokens:0,outputTokens:0,totalTokens:0},latencyMs:0};
 return {response,metadata:metadata as OutputMetadata};
}

export function retainCandidateUsage(result:ScenarioResult,savedCandidate:ReturnType<typeof savedGraderCandidate>,replayId:string){
  const {inputTokens,outputTokens,inferenceMs,generationDiagnostics,reasoningTokens,tokenUsageSource}=savedCandidate.metadata;
  Object.assign(result.outputMetadata,{inputTokens,outputTokens,inferenceMs,generationDiagnostics,reasoningTokens,tokenUsageSource,
    graderReplay:{originalResultId:replayId,candidateRequests:0,judgeRequests:0}});
  result.reasoningContent=savedCandidate.response.reasoningContent;
}
