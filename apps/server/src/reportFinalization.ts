import fs from 'node:fs';
import { scoringVersionFor, adoptCompleteResults, verifyBenchmarkPack, snapshotHash, computeSourceQuestionDimAvgs, computeWeightedTotal, summarizeMeasurements, inspectMeasurement, readMeasurementEvidence, computeDualCoverageSummary } from '@zxbench/core';
import type { AdoptionPolicy } from '@zxbench/core';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { selectLatestScenarioResults } from './resultSelection.js';

const directory=new URL('../../../data/report-adoptions/',import.meta.url);
export function finalReportPolicies():AdoptionPolicy[] {
  if(!fs.existsSync(directory))return [];
  return fs.readdirSync(directory).filter(f=>f.endsWith('.json')).map(f=>JSON.parse(fs.readFileSync(new URL(f,directory),'utf8')).policy);
}
/** Prefer the newest complete assessment by coverage, never by score. Input is newest first. */
export function completeScopeRuns<T extends {id:string;modelConfigId:string;manifest?:string|null;results:Array<{scenarioId:string}>}>(runs:T[],sourceCount:number):T[] {
  const complete=runs.filter(run=>{
    try {
      const scenarios=JSON.parse(run.manifest??'{}').benchmarkPack?.scenarios as any[]|undefined;
      if(!scenarios?.length)return false;
      const ids=new Set(run.results.map(r=>r.scenarioId));
      return new Set(scenarios.map(s=>s.benchmarkSource?.id??s.id)).size>=sourceCount&&scenarios.every(s=>ids.has(s.id));
    } catch{return false;}
  });
  if(!complete.length)return runs;
  const seen=new Set<string>();
  return complete.filter(r=>{if(seen.has(r.modelConfigId))return false;seen.add(r.modelConfigId);return true;});
}
function receiptPath(id:string) { if(!/^[a-zA-Z0-9_-]+$/.test(id))throw Error('INVALID_RUN_ID');return new URL(`${id}.json`,directory); }
function pack(run:{manifest:string|null}) {
  if(!run.manifest)throw Error('ADOPTION_FROZEN_PACK_REQUIRED');
  const manifest=JSON.parse(run.manifest);verifyBenchmarkPack(manifest.benchmarkPack);return manifest.benchmarkPack.scenarios;
}
async function materialize(prisma:PrismaClient,policy:AdoptionPolicy) {
  const base=await prisma.evalRun.findUniqueOrThrow({where:{id:policy.baseRunId},include:{results:true}});
  const supplement=await prisma.evalRun.findUniqueOrThrow({where:{id:policy.supplementalRunId},include:{results:true}});
  const result=adoptCompleteResults({...base,scenarios:pack(base),results:selectLatestScenarioResults(base.results)},
    {...supplement,scenarios:pack(supplement),results:selectLatestScenarioResults(supplement.results)},policy);
  return {...result,baseManifestHash:snapshotHash(base.manifest),supplementalManifestHash:snapshotHash(supplement.manifest)};
}
export async function loadFinalReport(prisma:PrismaClient,id:string) {
  const filename=receiptPath(id);
  if(!fs.existsSync(filename))return null;
  const receipt=JSON.parse(fs.readFileSync(filename,'utf8'));
  const current=await materialize(prisma,receipt.policy);
  if(snapshotHash(current.provenance)!==receipt.provenanceHash
    ||current.baseManifestHash!==receipt.baseManifestHash||current.supplementalManifestHash!==receipt.supplementalManifestHash)throw Error('ADOPTION_RECEIPT_CHANGED');
  return current;
}
export function standaloneGo60(scenarios: any[]) {
  return scenarios.length > 0 && scenarios.every(s =>
    s.dimension === 'dynamic_strategic_reasoning' && s.category?.startsWith('go60_'));
}
export function completeAssessment(rows:any[],scenarios:any[]) {
  const ids = new Set(scenarios.map(s=>s.id));
  const scopedRows = rows.filter(row=>ids.has(row.scenarioId));
  const byId=new Map(scopedRows.map(r=>[r.scenarioId,r]));
  // Fixed denominator: no omitted failures and no score-selected retries.
  const sourceKey=(s:any)=>s.benchmarkSource?`${s.benchmarkSource.releaseId}/${s.benchmarkSource.id}`:s.id;
  const incompleteSources=new Set(scenarios.filter(s=>{
    const row=byId.get(s.id);
    return !row||!inspectMeasurement(row).measured;
  }).map(sourceKey));
  // Any unmeasured part makes the source unmeasured, including pending grading
  // and interrupted generations. Measured candidate failures retain partial credit.
  const scores=scenarios.map(s=>({scenarioId:s.id,dimension:s.dimension,totalScore:incompleteSources.has(sourceKey(s))?0:byId.get(s.id)?.totalScore??0}));
  const averages=computeSourceQuestionDimAvgs(scores,scenarios);
  const expectedSources=new Set(scenarios.map(sourceKey)).size;
  const measured = computeSourceQuestionDimAvgs(scopedRows.map(row=>({...row,measurement:inspectMeasurement(row)})),scenarios);
  // The standalone Go suite has a single dimension outside the main bank's weights.
  const total = standaloneGo60(scenarios)
    ? (values: Map<string, number>) => values.get('dynamic_strategic_reasoning')!
    : computeWeightedTotal;
  const penalizedScore = total(averages);
  const measuredScore = measured.size ? total(measured) : null;
  const measurement = summarizeMeasurements(scopedRows, scenarios.length);
  const coverage = computeDualCoverageSummary({
    measuredScore,
    penalizedScore,
    measuredCount: measurement.measured,
    expectedCount: measurement.expected,
  });
  return {version:'complete-fixed-denominator-v3',scoringVersion:scoringVersionFor(scenarios),averageScore:penalizedScore,
    measuredScore,
    penalizedScore:coverage.penalizedScore,
    effectiveCoverage:coverage.effectiveCoverage,
    coverageStatus:coverage.coverageStatus,
    coverageThreshold:coverage.coverageThreshold,
    dimensionScores:Object.fromEntries(averages),measurement,
    outOfScopeResults:rows.length-scopedRows.length,
    sourceMeasurement:{expected:expectedSources,measured:expectedSources-incompleteSources.size,unmeasured:incompleteSources.size},
    policy:'全量固定分母v3；来源权重与完整性以本次冻结选集为准；任一子任务未测量的来源题按0分记账并披露为未测量，不代表已测能力为0；原始题级得分和历史答卷不改写。只有显式白名单的一次补测可覆盖原记录，不择高分。'};
}
/** Display every frozen question, including missing results as disclosed zeroes. */
export function completeReportRows(rows:any[],scenarios:any[]|undefined):any[] {
  if(!scenarios)return rows.map(r=>({...r,measurement:inspectMeasurement(r)}));
  const byId=new Map(rows.map(r=>[r.scenarioId,r]));
  return scenarios.map(s=>{const row=byId.get(s.id)??{scenarioId:s.id,dimension:s.dimension,totalScore:0,
    formatParseSuccess:false,axisScores:'{}',axisEvidence:'{}',outputMetadata:'{}',evidence:'["RESULT_MISSING"]'};
    return {...row,measurement:inspectMeasurement(row)};});
}
/** Missing historical labels are unknown, never evidence of hallucination or zero over-refusal. */
export function frozenHallucinationStats(rows:Array<Parameters<typeof inspectMeasurement>[0] & {dimension:string}>,scenarios:any[]|undefined) {
  const results=rows.filter(r=>r.dimension==='hallucination_resistance');
  if(!results.length)return null;
  const frozen=new Map((scenarios??[]).map(s=>[s.id,s]));
  const labelDistribution:Record<string,number>={correct:0,correct_refusal:0,partial:0,hallucination:0,wrong_refusal:0,accepted_false_premise:0,unknown:0};
  let labeledCount=0,answerableCount=0,labeledAnswerableCount=0,wrongRefusalCount=0,unknownAnswerabilityCount=0,measuredCount=0,scoreSum=0;
  for(const r of results) {
    const answerability=frozen.get(r.scenarioId)?.requirements?.answerability;
    if(answerability==='ANSWERABLE')answerableCount++;
    else if(!['UNANSWERABLE','PARTIALLY_ANSWERABLE','PREMISE_FALSE'].includes(answerability))unknownAnswerabilityCount++;
    let label='unknown';
    if (inspectMeasurement(r).measured) {
      measuredCount++; scoreSum += r.totalScore;
      const found = readMeasurementEvidence(r.evidence).find(e=>e.startsWith('HALLUCINATION_LABEL:'));
      const candidate=found?.slice('HALLUCINATION_LABEL:'.length).trim();
      if(candidate&&candidate!=='unknown'&&Object.prototype.hasOwnProperty.call(labelDistribution,candidate))label=candidate;
    }
    labelDistribution[label]++;
    if(label!=='unknown') {
      labeledCount++;
      if(answerability==='ANSWERABLE') {
        labeledAnswerableCount++;
        if(label==='wrong_refusal')wrongRefusalCount++;
      }
    }
  }
  return {hrs:measuredCount?Math.round(scoreSum/measuredCount*10)/10:null,
    measuredCount, unmeasuredCount:results.length-measuredCount,
    overRefusalRate:answerableCount>0&&labeledAnswerableCount===answerableCount&&unknownAnswerabilityCount===0?Math.round(wrongRefusalCount/answerableCount*100):null,
    answerableCount,labeledAnswerableCount,unknownAnswerabilityCount,labeledCount,total:results.length,labelDistribution};
}
export function registerFinalReportAdoption(app:FastifyInstance,prisma:PrismaClient) {
  app.post('/api/runs/:id/final-report-adoption',async(request,reply)=>{
    try {
      const id=(request.params as {id:string}).id,policy=request.body as AdoptionPolicy;
      if(policy.baseRunId!==id)throw Error('ADOPTION_BASE_ID_MISMATCH');
      const result=await materialize(prisma,policy);
      const receipt={version:1,createdAt:new Date().toISOString(),policy,provenanceHash:snapshotHash(result.provenance),
        baseManifestHash:result.baseManifestHash,supplementalManifestHash:result.supplementalManifestHash,provenance:result.provenance};
      fs.mkdirSync(directory,{recursive:true});
      const filename=receiptPath(id);
      if(fs.existsSync(filename)) {
        const previous=JSON.parse(fs.readFileSync(filename,'utf8'));
        if(previous.provenanceHash!==receipt.provenanceHash)throw Error('ADOPTION_ALREADY_FROZEN');
      } else fs.writeFileSync(filename,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
      return {success:true,data:receipt};
    } catch(error) {return reply.status(409).send({success:false,error:String(error)});}
  });
}
