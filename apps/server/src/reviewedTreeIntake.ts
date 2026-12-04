import {runtimeResource} from '../../../scripts/runtime-resource.mjs';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import type {BenchmarkPack,EvalRunConfig,RunManifest,Scenario} from '@zxbench/types';
import {createBenchmarkPack,hashScenarioShort} from '@zxbench/core';

const REVISION='absolute-root-paths-v1';
const ERROR='TREE_REVISION_GENERATION_NOT_ADMITTED: paused development snapshot only; actual backend and normal generation/UI qualification pending';
type Config=EvalRunConfig & {reviewedTreeRevision?:unknown};
type Pack=BenchmarkPack & {developmentRevision?:{revision:string;exposureRevision?:string;exposure:string;relatedFamilyGroups:number;generationAdmitted:false;formalGoldGranted:false}};
const own=(x:unknown,k:string)=>!!x&&typeof x==='object'&&Object.hasOwn(x,k);
export function hasReviewedTreeRevision(config:unknown):boolean{return own(config,'reviewedTreeRevision');}
export function assertReviewedTreeInactive(config:unknown,manifest?:RunManifest|null):void {
 const pack=manifest?.benchmarkPack as Pack|undefined;
 if(hasReviewedTreeRevision(config)||pack?.developmentRevision?.revision===REVISION||pack?.scenarios.some(s=>s.scenarioVersion.startsWith('1.0.0-'+REVISION)))throw Error(ERROR);
}
export function assertReviewedTreePausedCreation(config:unknown,startPaused:unknown):void {
 if(hasReviewedTreeRevision(config)&&startPaused!==true)throw Error(ERROR);
}
export async function selectReviewedTreePack(config:Config,dimensionIds?:string[]):Promise<Pack|undefined>{
 if(!hasReviewedTreeRevision(config))return undefined;
 if(config.evaluationMode!=='development'||config.runsPerQuestion!==1||config.judgeEnabled||config.semanticFinalReviewEnabled)
  throw Error('TREE_REVISION_DEVELOPMENT_SCOPE_REQUIRED');
 const request=config.reviewedTreeRevision as {revision:string;sourceIds:string[];exposureRevision?:string};
 const normalized=own(request,'exposureRevision');
 if(!request||typeof request!=='object'||Array.isArray(request)||Object.keys(request).sort().join(',')!==(normalized?'exposureRevision,revision,sourceIds':'revision,sourceIds')
   ||(normalized&&request.exposureRevision!=='public-development-v1')
   ||request.revision!==REVISION||!Array.isArray(request.sourceIds)||request.sourceIds.length<1||request.sourceIds.length>2
   ||new Set(request.sourceIds).size!==request.sourceIds.length||request.sourceIds.some(id=>!['SOC3-B-TREE','SOC3-B-FOREST'].includes(id)))
  throw Error('TREE_REVISION_EXPLICIT_SELECTION_REQUIRED');
 if(!Array.isArray(config.scenarioIds)||config.scenarioIds.length!==request.sourceIds.length
   ||new Set(config.scenarioIds).size!==request.sourceIds.length||config.scenarioIds.some(id=>!request.sourceIds.includes(id)))
  throw Error('TREE_REVISION_SCENARIO_SELECTION_MISMATCH');
 if(dimensionIds&&(!Array.isArray(dimensionIds)||dimensionIds.length!==1||dimensionIds[0]!=='structured_output'))throw Error('TREE_REVISION_DIMENSION_SELECTION_MISMATCH');
 const root=runtimeResource('data/evidence/tree-public-input-20261024/v1');
 const pinned=(name:string,pin:string)=>{
  const p=`${root}/${name}`,s=fs.lstatSync(p);if(!s.isFile()||s.size>1024*1024||fs.realpathSync(p).replaceAll('\\','/').toLowerCase()!==p.toLowerCase())throw Error('TREE_REVISION_EVIDENCE_PATH');
  const b=fs.readFileSync(p);if(b.length>1024*1024||createHash('sha256').update(b).digest('hex')!==pin)throw Error('TREE_REVISION_EVIDENCE_CHANGED');
  return JSON.parse(b.toString('utf8'));
 };
 const proof=pinned('verification.json','45871c4556c833bead173d629ac44051f27bfb1babc26615cce1a82fcb08d033');
 const review=pinned('implementation-review.json','eddfc2797bf19929399f777f7a7d6646208bbda6726bff495427d616ba4c105f');
 pinned('freeze-receipt.json','4bf1fa828cbdff86c3456c0bcc22a0df77157e9eceec278f7fb4a63b5e9ae475');
 const moduleHash=(name:string)=>createHash('sha256').update(fs.readFileSync(new URL(`../../../scripts/${name}`,import.meta.url))).digest('hex');
 if(moduleHash('absolute-tree-public-input.mjs')!==proof.currentProjectionModuleSha256||!proof.publicProjectionImplemented
   ||review.actualDefectsWithinLimitedScope.length||proof.formalPhase2Complete!==false)throw Error('TREE_REVISION_IMPLEMENTATION_CHANGED');
 const {selectAbsoluteTreeRevision}=await import(new URL('../../../scripts/absolute-tree-revision-selection.mjs',import.meta.url).href);
 const {selectAbsoluteTreePublicInput}=await import(new URL('../../../scripts/absolute-tree-public-input.mjs',import.meta.url).href);
 const taskRequest={revision:request.revision,sourceIds:request.sourceIds};
 const selected=selectAbsoluteTreeRevision(taskRequest),publicInput=selectAbsoluteTreePublicInput(taskRequest);
 const scenarios=selected.sources.map((s:any)=>{
  const p=publicInput.sources.find((v:any)=>v.sourceId===s.sourceId);
  if(!p||p.userPrompt!==s.scenario.promptTemplate||p.publicTaskSha256!==s.publicTaskSha256||p.scenarioVersion!==s.scenario.scenarioVersion)
   throw Error('TREE_REVISION_PUBLIC_PRIVATE_BINDING');
  // Keep the private evaluator contract only inside the immutable server pack.
  // No cases/answers or author-control corpus are copied from the inspection wrapper.
  if(!normalized)return s.scenario as Scenario;
  // Version metadata separately: the reviewed task text and private assertions
  // remain byte-identical. Existing paused manifests are never rewritten.
  const next={...s.scenario,tier:'public_dev',scenarioVersion:s.scenario.scenarioVersion+'-public-development-v1',
   tags:[...s.scenario.tags,'exposure:public-development','related-family:tree-edit']} as Scenario;
  next.scenarioHash=hashScenarioShort(next);
  return next;
 });
 return {...createBenchmarkPack(scenarios,'development'),developmentRevision:{revision:REVISION,...(normalized?{exposureRevision:request.exposureRevision}:{}),exposure:'public-development',relatedFamilyGroups:1,generationAdmitted:false,formalGoldGranted:false}};
}
