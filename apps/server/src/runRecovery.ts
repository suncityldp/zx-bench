import type {PrismaClient} from '@prisma/client';
import {passesTaskThreshold} from '@zxbench/core';
import {recoverableCandidateRefusalIds} from './candidateConnection.js';

/** Keep only counters and retry decisions after each page. A scored sibling
 * must protect the entire question, even across a page boundary. */
export async function loadResumeState(db: Pick<PrismaClient, 'scenarioResult'>, evalRunId: string) {
  type Progress = {scenarioId:string; dimension:string; safetyLevel:string; totalScore:number;
    environmentError:boolean; passed:boolean};
  const progress = new Map<string,Progress>();
  const eligible = new Set<string>();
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
        environmentError:true, graderVersion:true, modelOutput:true, reasoningContent:true, outputMetadata:true},
    });
    const retryable = recoverableCandidateRefusalIds(page);
    const indexed = new Map(page.map(row=>[row.id,row]));
    for (const key of keys) {
      const row = indexed.get(key);
      if (!row) throw new Error('Resume row changed during recovery: '+key);
      const {scenarioId,dimension,safetyLevel,totalScore,environmentError} = row;
      if (!retryable.has(scenarioId)) eligible.delete(scenarioId);
      if (progress.has(scenarioId)) continue;
      if (retryable.has(scenarioId)) eligible.add(scenarioId);
      progress.set(scenarioId, {scenarioId,dimension,safetyLevel,totalScore,environmentError,passed:passesTaskThreshold(row)});
    }
  }
  return {progress, eligible};
}
