import { randomUUID, createHash } from 'node:crypto';
import { readFileSync, readdirSync,existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { Scenario, ScenarioResult, ResultLineage } from '@zxbench/types';
import { snapshotHash } from './pack.js';

let artifacts: {hash:string;files:Array<{path:string;sha256:string}>}|undefined;
/** Content identity of the loaded core tree; commit/name alone cannot identify a dirty checkout. */
export function loadedCoreArtifacts() {
  if(artifacts)return artifacts;
  const root=fileURLToPath(new URL('../',import.meta.url));
  const files:Array<{path:string;sha256:string}>=[];
  const walk=(directory:string,labelRoot=root,prefix='core/')=>{for(const entry of readdirSync(directory,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name,'en'))){
    if(entry.isSymbolicLink()||entry.name==='__pycache__'||entry.name==='scripts')continue;
    const filename=path.join(directory,entry.name);
    if(entry.isDirectory())walk(filename,labelRoot,prefix);
    else if(/\.(?:ts|js|mjs|json|py)$/.test(entry.name)&&!entry.name.includes('.test.')&&!entry.name.endsWith('.d.ts'))files.push({path:prefix+path.relative(labelRoot,filename).replaceAll('\\','/'),sha256:createHash('sha256').update(readFileSync(filename)).digest('hex')});
  }};walk(root);
  const utils=fileURLToPath(new URL(`../../../utils/${path.basename(root.replace(/[\\/]$/,''))}/`,import.meta.url));
  if(existsSync(utils))walk(utils,utils,'utils/');
  const workspace=fileURLToPath(new URL('../../../../',import.meta.url));
  for(const name of ['pnpm-lock.yaml','packages/core/package.json','packages/utils/package.json']){
    const filename=path.join(workspace,name);if(existsSync(filename))files.push({path:name,sha256:createHash('sha256').update(readFileSync(filename)).digest('hex')});
  }
  return artifacts={hash:snapshotHash(files),files};
}

/** Candidate-visible material and interaction state; gold/rubric changes alone do not require a new answer. */
export function materialInput(s:Scenario) {
  const r=(s.requirements??{}) as Record<string,any>;
  const runtime=Object.fromEntries(['executionWorld','executionShell','agentLoop','fixture','files','inputFiles','toolSchema','requiresSandbox','input','data','documents','initialState','policy'].filter(k=>r[k]!=null).map(k=>[k,
    ['executionWorld','executionShell','agentLoop'].includes(k)?Object.fromEntries(Object.entries(r[k]).filter(([field])=>!['expectedState','expectedFiles','finalMessageMustContain','finalMessageMustContainAny','successCriteria','scoreMode','scoring'].includes(field))):r[k]]));
  return {id:s.id,dimension:s.dimension,prompt:s.promptTemplate,sourceCode:s.sourceCode,language:s.language,
    functionName:s.functionName,tools:(s as Scenario&{toolSchema?:unknown}).toolSchema,schema:s.schema,runtime,
    contextGroup:{groupId:r.groupId,partNumber:r.partNumber},responseMode:s.responseMode,outputPolicy:s.outputPolicy,
    constraints:{declared:s.constraints,answerFirst:s.answerFirst,maxAnswerTokens:s.maxAnswerTokens,maxReasoningTokens:s.maxReasoningTokens,hardSeconds:r.hardSeconds}};
}

export function resultLineage(result:ScenarioResult,scenario:Scenario,modelId:string,replay=false,previous?:ResultLineage,newGenerationId?:string,inputContext?:unknown):ResultLineage {
  const answerHash=snapshotHash(result.modelOutput),reasoningHash=result.reasoningContent==null?null:snapshotHash(result.reasoningContent);
  if(previous&&(previous.answerHash!==answerHash||previous.reasoningHash!==reasoningHash))throw Error('LINEAGE_REPLAY_CHANGED_ANSWER');
  if(previous&&previous.modelId!==modelId)throw Error('LINEAGE_REPLAY_MODEL_CHANGED');
  const generationId=previous?.generationId??(replay?null:result.runCount===0?null:newGenerationId??randomUUID());
  const generationInputHash=previous?.generationInputHash??(replay||!generationId?null:snapshotHash(materialInput(scenario)));
  const generationContextHash=previous?.generationContextHash??(replay||!generationId||inputContext==null?null:snapshotHash(inputContext));
  const scorerArtifactHash=loadedCoreArtifacts().hash;
  return {version:1,generationId,generationInputHash,generationContextHash,answerHash,reasoningHash,modelId,
    gradingRevisionId:snapshotHash({generationId,answerHash,reasoningHash,scenario:snapshotHash(scenario),scorerArtifactHash,grader:result.graderVersion,total:result.totalScore,axes:result.axisScores,evidence:result.evidence,criteria:result.criterionResults}),
    scorerArtifactHash,previousGradingRevisionId:previous?.gradingRevisionId??null,
    generationIdentityStatus:generationId?'identified':'historical_unknown'};
}

export interface ReuseReceipt {fromInputHash:string;toInputHash:string;kind:'format-only';evidenceRef:string}
/** Field paths and content digests are reviewable without disclosing candidate answers. */
export function diffMaterialInputs(before:Scenario,after:Scenario){
  const changes:Array<{path:string;beforeHash:string|null;afterHash:string|null}>=[];
  const walk=(a:any,b:any,key:string)=>{if(snapshotHash(a??null)===snapshotHash(b??null))return;
    if(a&&b&&typeof a==='object'&&typeof b==='object'&&!Array.isArray(a)&&!Array.isArray(b)){
      for(const k of [...new Set([...Object.keys(a),...Object.keys(b)])].sort())walk(a[k],b[k],key?`${key}.${k}`:k);
    }else changes.push({path:key,beforeHash:a==null?null:snapshotHash(a),afterHash:b==null?null:snapshotHash(b)});
  };walk(materialInput(before),materialInput(after),'');return changes;
}
export interface HistoricalAnswer {scenario:Scenario;modelId:string;generationId:string|null;generationContextHash?:string|null;finishedAt:string;graderArtifactHash:string;answerHash:string;reasoningHash:string|null;resultId:string}
export function planAnswerReuse(targets:Scenario[],history:HistoricalAnswer[],modelId:string,scorerArtifactHash:string,receipts:ReuseReceipt[]=[],contextHashes:Record<string,string>={}) {
  return targets.map(s=>{
    const inputHash=snapshotHash(materialInput(s));
    const r=s.requirements as Record<string,unknown>;
    if((r?.groupId||r?.executionWorld||r?.executionShell||r?.agentLoop)&&!contextHashes[s.id])throw Error('REUSE_CONTEXT_REQUIRED: freeze prior messages, system prompt, tool/runtime and request policies before planning');
    const candidates=history.filter(h=>h.modelId===modelId&&h.scenario.id===s.id).filter(h=>{
      if(!Number.isFinite(Date.parse(h.finishedAt)))throw Error('REUSE_HISTORICAL_TIME_UNKNOWN');
      if(contextHashes[s.id]&&h.generationContextHash!==contextHashes[s.id])throw Error('REUSE_HISTORICAL_CONTEXT_UNVERIFIED');
      const old=snapshotHash(materialInput(h.scenario));
      return old===inputHash||receipts.some(r=>r.kind==='format-only'&&r.fromInputHash===old&&r.toInputHash===inputHash&&r.evidenceRef.trim().length>0);
    }).sort((a,b)=>Date.parse(b.finishedAt)-Date.parse(a.finishedAt)||b.resultId.localeCompare(a.resultId,'en'));
    const old=candidates[0];
    // Grading revisions bind the frozen scenario as well as the loaded code.
    // Equal candidate input permits answer reuse, never stale score reuse when
    // hidden cases, weights, gold or grader protocol changed in that scenario.
    const gradingChanged=!!old&&(old.graderArtifactHash!==scorerArtifactHash||snapshotHash(old.scenario)!==snapshotHash(s));
    return {scenarioId:s.id,inputHash,action:!old?'generate':gradingChanged?'regrade':'reuse',
      candidateCalls:old?0:1,generationId:old?.generationId??null,sourceResultId:old?.resultId??null,
      queueKey:snapshotHash({modelId,scenarioId:s.id,inputHash}),reason:old?'newest_compatible_answer_not_highest_score':'no_compatible_material_input',
      materialDiff:old?diffMaterialInputs(old.scenario,s):null};
  });
}
