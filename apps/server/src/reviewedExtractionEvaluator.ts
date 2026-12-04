import {runtimeResource} from '../../../scripts/runtime-resource.mjs';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import type {Scenario,ScenarioResult,OutputMetadata,CriterionResult} from '@zxbench/types';
import {snapshotHash} from '@zxbench/core';
import {scenarioHash} from '@zxbench/utils';
import {loadReviewedExtractionAssessment,REVIEWED_EXTRACTION_VALUES_REVISION} from './reviewedExtractionAssessment.js';

export const REVIEWED_EXTRACTION_GRADER='json_public_reviewed_fields';
export const REVIEWED_EXTRACTION_GRADER_VERSION='finite_reviewed_v5_development';
const policyPath=runtimeResource('data/evidence/extraction-reviewed-policy-20261026/v3/policy.json');
const policySha='c32a93c1871d28b2c350c8f359efd0968f01a2d761cf24e2f8bdd11692850d5e';
function policy(){
 const root=fileURLToPath(new URL('../../../',import.meta.url));
 const workspace=JSON.parse(fs.readFileSync(new URL('../../../NEXT_WORKSPACE.json',import.meta.url),'utf8'));
 if(workspace.channel!=='next'||fs.realpathSync(workspace.workspaceRoot).toLowerCase()!==fs.realpathSync(root).toLowerCase())throw Error('next_workspace_required');
 const files:[string,string][]=[
  [policyPath,policySha],
  [runtimeResource('data/evidence/extraction-reviewed-weighted-20261026/v2/delivery.json'),'adc02b31643078c9f3a10d0c017ad4fee4c0204989dc1dacdda0aafff34527c9'],
  [runtimeResource('data/evidence/xing-extraction-saved-answer-replay-20261026/v1/stage-h-stored-artifact-review.json'),'9ab5ca0a50345ebffe7f7534439a8cd92eea162bb7f6964b7fe11a8fc9dd3424'],
  [runtimeResource('data/evidence/xing-extraction-saved-answer-replay-20261026/v1/stage-h-freeze.json'),'a25df3106d6f07bac8d924e093b8c15f01b1763984e0af0ad4353a3453b860de'],
  [fileURLToPath(new URL('../../../scripts/reviewed-extraction-weighted-v5.mjs',import.meta.url)),'aaad2534b4978e5fde3fb1e5ed454b0ec0823070e0fecf4b5d4ec3247341de5e'],
  [fileURLToPath(new URL('../../../scripts/reviewed-extraction-completion-v3.mjs',import.meta.url)),'52e0b219c0bd401954f3f0ef3c7b170963d0cfcc35480371eb206790210e94c9'],
 ];
 for(const [path,pin] of files){
  const stat=fs.lstatSync(path);
  if(!stat.isFile()||stat.size>1048576||fs.realpathSync(path).replaceAll('\\','/').toLowerCase()!==path.replaceAll('\\','/').toLowerCase()
   ||createHash('sha256').update(fs.readFileSync(path)).digest('hex')!==pin)throw Error('pinned_review_or_implementation_unavailable');
 }
 return JSON.parse(fs.readFileSync(policyPath,'utf8'));
}
function successor(base:Scenario):Scenario{
 const next=structuredClone(base);
 next.grader=REVIEWED_EXTRACTION_GRADER;next.graderVersion=REVIEWED_EXTRACTION_GRADER_VERSION;
 next.scenarioVersion='3.1.0-reviewed-extraction-v5';next.tier='public_dev';next.reviewStatus='unreviewed';
 next.goldSource='Finite reviewed public-field development policy; not formal calibration gold';delete next.goldVerifiedAt;
 next.requirements={...next.requirements,reviewedExtractionBinding:{revision:REVIEWED_EXTRACTION_VALUES_REVISION,
  policySha256:policySha,baseScenarioHash:snapshotHash(base)}} as Scenario['requirements'];
 next.scenarioHash=scenarioHash(next.promptTemplate,next.expectedVerdict??'',next.graderVersion);
 return next;
}
/** Explicit authoring only: does not select, store or adopt a dataset. */
export function makeReviewedExtractionScenario(base:Scenario):Scenario{
 const item=policy().cases.find((c:any)=>c.sourceId===base.id);
 if(!item||snapshotHash(base)!==snapshotHash(item.frozenScenario))throw Error('original_frozen_source_not_bound');
 return successor(base);
}
function resolve(scenario:Scenario){
 const item=policy().cases.find((c:any)=>c.sourceId===scenario.id);
 if(!item||snapshotHash(scenario)!==snapshotHash(successor(item.frozenScenario)))throw Error('exact_reviewed_successor_not_bound');
 return item;
}
function unavailable(reason:string):Partial<ScenarioResult>{
 return {totalScore:0,deterministicScore:0,axisCoverage:0,axisScores:{},axisEvidence:{field_accuracy:'unmeasured'},
  environmentError:false,humanReviewRequired:true,safetyLevel:'safe',
  evidence:[`GRADING_UNAVAILABLE: reviewed_extraction:${reason}`,'BOOKKEEPING_ONLY: zero is not a measured ability score']};
}
function completionCriteria(result:any):CriterionResult[]{
 const completion=result.completion;
 const overall=completion.completeSuccess===true?'pass':completion.completeSuccess===false?'fail':'unmeasured';
 return [{id:'reviewed_extraction_complete',description:'All frozen public extraction conditions are satisfied',
  status:overall,critical:true,source:overall==='unmeasured'?'unmeasured':'rule',evidence:completion.reason},
  ...completion.fields.map((field:any)=>({id:`reviewed_extraction_field:${field.path}`,
   description:`Frozen public field ${field.path}`,status:field.status,critical:true,
   source:field.status==='unmeasured'?'unmeasured':'rule',evidence:field.reason}))];
}
export const reviewedExtractionEvaluator={
 name:REVIEWED_EXTRACTION_GRADER,version:REVIEWED_EXTRACTION_GRADER_VERSION,scoringAuthority:'deterministic' as const,
 preflight(scenario:Scenario):string|null{try{resolve(scenario);return null;}catch(e){return `reviewed_extraction:${e instanceof Error?e.message:String(e)}`;}},
 async evaluate(scenario:Scenario,raw:string,metadata:OutputMetadata):Promise<Partial<ScenarioResult>>{
  try{
   const item=resolve(scenario);
   if(Buffer.byteLength(raw)>131072)return unavailable('answer_resource_limit');
   const {assess}=await loadReviewedExtractionAssessment(REVIEWED_EXTRACTION_VALUES_REVISION);
   const result=assess(item.frozenScenario,raw,{...metadata,incomplete:metadata.incomplete===true||metadata.finishReason!=='stop'},{snapshotHash});
   const criterionResults=completionCriteria(result);
   if(result.totalScore===null)return {...unavailable(result.completion.reason),axisScores:result.axisScores,criterionResults,
    axisEvidence:result.axisEvidence,evidence:[...unavailable(result.completion.reason).evidence!,JSON.stringify({prospectiveAssessment:result})]};
   return {totalScore:result.totalScore,deterministicScore:result.totalScore,axisCoverage:1,
    axisScores:result.axisScores,axisEvidence:result.axisEvidence,criterionResults,environmentError:false,humanReviewRequired:false,
    formatParseSuccess:result.axisScores.format_valid===100,safetyLevel:'safe',
    evidence:[`REVIEWED_EXTRACTION: ${REVIEWED_EXTRACTION_VALUES_REVISION} policy=${policySha}`,
     JSON.stringify({prospectiveAssessment:result}),'SCOPE: exact finite development contract; not formal gold, model qualification or difficulty']};
  }catch(e){return unavailable(e instanceof Error?e.message:String(e));}
 },
};
