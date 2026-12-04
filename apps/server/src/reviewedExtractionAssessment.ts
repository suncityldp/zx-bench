import {runtimeResource} from '../../../scripts/runtime-resource.mjs';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import type {FastifyInstance} from 'fastify';
import {snapshotHash} from '@zxbench/core';

export const REVIEWED_EXTRACTION_REVISION='finite-reviewed-extraction-v4-development';
export const REVIEWED_EXTRACTION_VALUES_REVISION='finite-reviewed-extraction-v5-development';
const policyPath=runtimeResource('data/evidence/extraction-reviewed-policy-20261026/v1/policy.json');
const deliveryPath=runtimeResource('data/evidence/extraction-reviewed-weighted-20261026/v2/delivery.json');
const pins={policy:'23d72669a5b5fdb36ee3f7bad66094ed7ee57a552fa68f83ba12945c358419f6',
 delivery:'adc02b31643078c9f3a10d0c017ad4fee4c0204989dc1dacdda0aafff34527c9',
 weighted:'bd2e60eb38720ad3f4cc372f5b54a38a9c634e6627798875d013bd95bcf6db96',
 completion:'6b35a3d5444c3392304e673685386706cfeb940d3285913659a3b12fb7b89339'};
const sha=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
function pinned(path:string,pin:string){
 const stat=fs.lstatSync(path);
 if(!stat.isFile()||stat.size>1024*1024||fs.realpathSync(path).replaceAll('\\','/').toLowerCase()!==path.replaceAll('\\','/').toLowerCase())throw Error('REVIEWED_EXTRACTION_EVIDENCE_PATH');
 const bytes=fs.readFileSync(path);if(sha(bytes)!==pin)throw Error('REVIEWED_EXTRACTION_EVIDENCE_CHANGED');return bytes;
}
function object(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==='object'&&!Array.isArray(value);}
export async function loadReviewedExtractionAssessment(revision:string){
 const workspaceUrl=new URL('../../../NEXT_WORKSPACE.json',import.meta.url);
 const workspace=JSON.parse(fs.readFileSync(workspaceUrl,'utf8'));
 const actual=fs.realpathSync(fileURLToPath(new URL('../../../',import.meta.url))).toLowerCase();
 if(workspace.channel!=='next'||fs.realpathSync(workspace.workspaceRoot).toLowerCase()!==actual)throw Error('REVIEWED_EXTRACTION_NEXT_ONLY');
 const extended=revision===REVIEWED_EXTRACTION_VALUES_REVISION;
 const selectedPins=extended?{...pins,policy:'c32a93c1871d28b2c350c8f359efd0968f01a2d761cf24e2f8bdd11692850d5e',
  weighted:'aaad2534b4978e5fde3fb1e5ed454b0ec0823070e0fecf4b5d4ec3247341de5e',
  completion:'52e0b219c0bd401954f3f0ef3c7b170963d0cfcc35480371eb206790210e94c9'}:pins;
 const policy=JSON.parse(pinned(extended?policyPath.replace('/v1/','/v3/'):policyPath,selectedPins.policy).toString('utf8'));
 if(extended){
  const reviewRoot=runtimeResource('data/evidence/xing-extraction-saved-answer-replay-20261026/v1/');
  pinned(reviewRoot+'stage-h-stored-artifact-review.json','9ab5ca0a50345ebffe7f7534439a8cd92eea162bb7f6964b7fe11a8fc9dd3424');
  pinned(reviewRoot+'stage-h-freeze.json','a25df3106d6f07bac8d924e093b8c15f01b1763984e0af0ad4353a3453b860de');
 }
 const delivery=JSON.parse(pinned(deliveryPath,pins.delivery).toString('utf8'));
 if(delivery.stageFRootSchemaDisagreementResolved!==true||delivery.formalPhase2Complete!==false)throw Error('REVIEWED_EXTRACTION_REVIEW_SCOPE');
 const weighted=new URL(extended?'../../../scripts/reviewed-extraction-weighted-v5.mjs':'../../../scripts/reviewed-extraction-weighted-v4.mjs',import.meta.url);
 pinned(fileURLToPath(weighted),selectedPins.weighted);
 pinned(fileURLToPath(new URL(extended?'../../../scripts/reviewed-extraction-completion-v3.mjs':'../../../scripts/reviewed-extraction-completion.mjs',import.meta.url)),selectedPins.completion);
 const module=await import(weighted.href);
 return {policy,assess:module.assessReviewedExtractionWeighted,selectedPins};
}
const knownRevision=(revision:string)=>[REVIEWED_EXTRACTION_REVISION,REVIEWED_EXTRACTION_VALUES_REVISION].includes(revision);
export function registerReviewedExtractionAssessmentRoutes(app:FastifyInstance){
 const base='/api/reviewed-extraction/:revision';
 app.get(base+'/contracts',async(request:any,reply:any)=>{
  if(!knownRevision(request.params.revision))return reply.code(404).send({error:'REVIEWED_EXTRACTION_REVISION_NOT_FOUND'});
  if(Object.keys(request.query??{}).length)return reply.code(400).send({error:'REVIEWED_EXTRACTION_QUERY_NOT_ALLOWED'});
  try{const {policy}=await loadReviewedExtractionAssessment(request.params.revision);reply.header('Cache-Control','no-store');return {revision:request.params.revision,
   developmentOnly:true,formalGoldGranted:false,contracts:policy.cases.map((c:any)=>({sourceId:c.sourceId,publicTask:c.frozenScenario.promptTemplate,publicTaskSha256:c.publicTaskSha256}))};
  }catch{return reply.code(409).send({error:'REVIEWED_EXTRACTION_EVIDENCE_UNAVAILABLE'});}
 });
 const handler=(download:boolean)=>async(request:any,reply:any)=>{
  if(!knownRevision(request.params.revision))return reply.code(404).send({error:'REVIEWED_EXTRACTION_REVISION_NOT_FOUND'});
  if(Object.keys(request.query??{}).length)return reply.code(400).send({error:'REVIEWED_EXTRACTION_QUERY_NOT_ALLOWED'});
  const body=request.body;
  if(!object(body)||Object.keys(body).sort().join(',')!=='answer,metadata,publicTaskSha256,sourceId'
   ||typeof body.sourceId!=='string'||typeof body.publicTaskSha256!=='string'||!/^[a-f0-9]{64}$/.test(body.publicTaskSha256)
   ||typeof body.answer!=='string'||Buffer.byteLength(body.answer)>131072||!object(body.metadata)
   ||!Object.hasOwn(body.metadata,'finishReason')||Object.keys(body.metadata).some(k=>!['finishReason','truncated','incomplete','hardTimeout'].includes(k))
   ||(body.metadata.finishReason!==null&&(typeof body.metadata.finishReason!=='string'||!['stop','length','tool_calls','content_filter','error','cancelled'].includes(body.metadata.finishReason)))
   ||Object.entries(body.metadata).some(([k,v])=>k!=='finishReason'&&typeof v!=='boolean'))return reply.code(400).send({error:'REVIEWED_EXTRACTION_INPUT_REQUIRED'});
  try{
   const {policy,assess,selectedPins}=await loadReviewedExtractionAssessment(request.params.revision);const selected=policy.cases.find((c:any)=>c.sourceId===body.sourceId);
   if(!selected)return reply.code(404).send({error:'REVIEWED_EXTRACTION_SOURCE_NOT_INCLUDED'});
   if(selected.publicTaskSha256!==body.publicTaskSha256)return reply.code(409).send({error:'REVIEWED_EXTRACTION_PUBLIC_TASK_MISMATCH'});
   const metadata={...body.metadata,incomplete:body.metadata.incomplete===true||body.metadata.finishReason!=='stop'};
   const result=assess(selected.frozenScenario,body.answer,metadata,{snapshotHash});
   const report={schema:'zxbench-reviewed-extraction-development-assessment-v1',revision:request.params.revision,
    sourceId:body.sourceId,publicTaskSha256:body.publicTaskSha256,answerSha256:sha(Buffer.from(body.answer)),
    scope:'submitted_software_artifact_against_exact_frozen_development_public_task',developmentOnly:true,
    runtimeCompletionVerified:false,weightMeaning:'Explicit development partial-credit policy; not semantic gold or formal model measurement.',
    provenance:{policySha256:selectedPins.policy,reviewDeliverySha256:pins.delivery,weightedImplementationSha256:selectedPins.weighted},
    assessment:result,qualification:{formalGoldGranted:false,formalModelMeasured:false,formalAdoption:false,historicalScoresChanged:false}};
   reply.header('Cache-Control','no-store');
   if(download){reply.header('Content-Type','application/json; charset=utf-8');reply.header('Content-Disposition','attachment; filename="zxbench-reviewed-extraction-development.json"');return JSON.stringify(report,null,2)+'\n';}
   return report;
  }catch{return reply.code(409).send({error:'REVIEWED_EXTRACTION_EVIDENCE_UNAVAILABLE'});}
 };
 app.post(base+'/assessment',{bodyLimit:262144},handler(false));
 app.post(base+'/assessment/download',{bodyLimit:262144},handler(true));
}
