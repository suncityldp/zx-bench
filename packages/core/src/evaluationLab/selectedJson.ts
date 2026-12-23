import {recoverDelivery,deliveryFailure} from './recoverDelivery.js';
import {reviewRoute,review040} from '../evaluators/release040.js';
import fs from 'node:fs';
import {boundRuntimeResource,localBenchmarkWorkspace,runtimeOutput} from '../../../../scripts/runtime-resource.mjs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import type {EvalRunConfig,ModelChatMessage,ModelResponse,Scenario,ScenarioResult} from '@zxbench/types';
import type {OrchestrateOptions} from '../orchestrator.js';
import type {GenerationError} from '../model/generationDiagnostics.js';
import {callModel} from '../model/caller.js';
import {isPythonRuntimeFailure,resolveFrozenGraderCommand} from '../evaluators/structuredPythonRuntime.js';
import {createBenchmarkPack,snapshotHash} from '../contracts/pack.js';
import {hashScenarioShort} from '../contracts/canonicalize.js';
import { DEFAULT_EVALUATION_TIME_LIMIT_MS } from '../model/timeBudget.js';
import {selectedCloudModelParams} from './source11Native.js';

interface FileRef {path:string;sha256:string}
interface Binding {
 sourceId:string;sourceVersion:string;originalSourceId:string;originalOrdinal?:number;dimension:string;motherGroupId:string;
 messages:FileRef;publicInput:FileRef;publicInputs:FileRef[];qualification:FileRef;sourceScope:FileRef;dialogueUserTurns?:FileRef[];
 independentParts?:string[];requiredArtifacts:FileRef[];graderCommand:string[];graderResultFile:string;outputRoot:string;answerFormat?:'python'|'structured';structuredFormat?:'json'|'csv'|'xml'|'text'|'toml';normalScoredState?:string;semanticReviewCaseId?:string;completeResponseRequired?:boolean;gradingCoverage?:'whole_source'|'component_only';reviewStatus?:string;
}
const root=fileURLToPath(new URL('../../../../',import.meta.url));
const selectedBindings=()=>{
 const local=localBenchmarkWorkspace();
 return (local?[local,root]:[root]).map(dir=>path.join(dir,'data/execution/selected-json.json')).filter(file=>fs.existsSync(file));
};
const digest=(value:Buffer|string)=>createHash('sha256').update(value).digest('hex');
const read=(p:string)=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const save=(p:string,value:unknown)=>{fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,JSON.stringify(value,null,2)+'\n',{flag:'wx'});};
function checked(ref:FileRef){
 const bytes=fs.readFileSync(boundRuntimeResource(ref));if(digest(bytes)!==ref.sha256)throw Error('SELECTED_JSON_BOUND_FILE_CHANGED: '+ref.path);return bytes;
}
function findSelectedBinding(ids:string[]){
 for(const bindingPath of selectedBindings()){
  const bytes=fs.readFileSync(bindingPath);
  const binding=(JSON.parse(bytes.toString('utf8')).sources as Binding[]).find(x=>ids.includes(x.sourceId));
  if(binding)return {bindingPath,bytes,binding};
 }
 return undefined;
}
function readFrozenBinding(sourceId:string,ref:FileRef){
 const bytes=checked(ref);
 const sources=(JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')).sources as Binding[]);
 const binding=sources.find(source=>source.sourceId===sourceId);
 if(!binding)throw Error('SELECTED_JSON_SOURCE_NOT_IN_FROZEN_BINDING: '+sourceId);
 return {bindingPath:boundRuntimeResource(ref),bytes,binding};
}
function selected(sourceId:string,frozenBinding?:FileRef){
 const source=frozenBinding?readFrozenBinding(sourceId,frozenBinding):findSelectedBinding([sourceId]);
 if(!source)return undefined;
 const {bindingPath,bytes,binding}=source;
 for(const ref of [binding.messages,binding.publicInput,binding.qualification,binding.sourceScope,...binding.publicInputs,...binding.requiredArtifacts])checked(ref);
 const messages=JSON.parse(checked(binding.messages).toString('utf8')) as ModelChatMessage[];
 // The original request builder read Windows text with universal newlines; the saved messages are the exact wire authority.
 if(messages.length!==1||messages[0].role!=='user'||String(messages[0].content).replace(/\r\n/g,'\n')!==checked(binding.publicInput).toString('utf8').replace(/\r\n/g,'\n'))throw Error('SELECTED_JSON_FROZEN_INPUT_MISMATCH');
 if(binding.dialogueUserTurns){
  if(binding.sourceId!=='NEXT-IF-CONTINUING-PUBLICATION-REVISION-001'||binding.dialogueUserTurns.length!==3||
   checked(binding.dialogueUserTurns[0]).toString('utf8')!==messages[0].content)throw Error('PUBLICATION31_FROZEN_THREE_USER_TURNS_REQUIRED');
  for(const turn of binding.dialogueUserTurns)checked(turn);
 }
 return {binding,messages,bindingRef:{path:path.relative(root,bindingPath).replaceAll(path.sep,'/'),sha256:digest(bytes)}};
}
function requiredConfig(config:EvalRunConfig){
 if(config.evaluationMode!=='development'||config.runsPerQuestion!==1||config.judgeEnabled||config.semanticFinalReviewEnabled
  ||config.toolProtocol!=='native'||config.protocolCorrectionRetries!==0||config.reasoningPolicy!=='preserve'
  ||(config.constraints?.hardTimeLimitMs!==2400000&&config.constraints?.hardTimeLimitMs!==DEFAULT_EVALUATION_TIME_LIMIT_MS)
  ||config.constraints.maxTotalTokens!=null||config.constraints.maxAnswerTokens!=null)throw Error('SELECTED_JSON_FROZEN_CONFIG_REQUIRED');
}
export function selectQualifiedJsonPack(config:EvalRunConfig,dimensionIds?:string[]){
 const ids=config.scenarioIds??[];
 if(!ids.length||!findSelectedBinding(ids))return undefined;
 requiredConfig(config);if(ids.length!==1)throw Error('SELECTED_JSON_SINGLE_SOURCE_SELECTION_REQUIRED');
 return packForBinding(ids[0],dimensionIds);
}
function packForBinding(id:string,dimensionIds?:string[],frozenBinding?:FileRef){
 const {binding,messages,bindingRef}=selected(id,frozenBinding)!;
 const sourceScope=binding.originalOrdinal?'original120:'+binding.originalOrdinal:'original803:'+binding.originalSourceId;
 if(dimensionIds&&(dimensionIds.length!==1||dimensionIds[0]!==binding.dimension))throw Error('SELECTED_JSON_DIMENSION_MISMATCH');
 const program=binding.answerFormat==='python',structured=binding.answerFormat==='structured';
 const requirement=program?'selectedProgram':structured?'selectedStructured':'selectedJson',grader=program?'selected_complete_program':structured?'selected_complete_structured':'selected_complete_json';
 const scenario={id:binding.sourceId,dimension:binding.dimension,category:program?'source_qualified_complete_program':structured?'source_qualified_structured_file':'source_qualified_complete_json',difficulty:'adversarial',
  language:program?'python':binding.structuredFormat??'json',locale:'zh-CN',status:'valid',tier:'public_dev',promptTemplate:messages[0].content,
  grader,graderVersion:grader+'_v1',scoring:{authoritative:'frozen-source-grade-answer.py'},
  requirements:{[requirement]:{binding:frozenBinding??bindingRef,sourceId:binding.sourceId,systemPromptHash:snapshotHash(null),toolSchemaHash:snapshotHash([]),messagesHash:snapshotHash(messages)}},
  scenarioVersion:binding.sourceVersion,scenarioHash:'',reviewStatus:binding.reviewStatus??'codex_independent_fixed_instance_reviewed',goldSource:binding.qualification.path,
  benchmarkSource:{id:binding.originalSourceId,familyId:binding.motherGroupId,releaseId:binding.originalOrdinal?'next-selected-original120-development':'next-original803-development'},
  tags:[sourceScope,program?'source-qualified-complete-program':structured?'source-qualified-structured-file':'source-qualified-complete-json','development-selection-not-formal-adoption',...(binding.gradingCoverage==='component_only'?['component-only-not-joint-original-score']:[])]} as unknown as Scenario;
 scenario.scenarioHash=hashScenarioShort(scenario);
 return {...createBenchmarkPack([scenario],'development'),developmentRevision:{revision:'normal-selected-json-v1',sourceScope,
  executionKind:binding.dialogueUserTurns?'source31_three_turn_revision':program?'single_response_complete_program':structured?'single_response_structured_file':'single_response_complete_json',sourceVersion:binding.sourceVersion,formalAdoption:false}};
}
export function selectedPartHashes(ids:string[],binding:FileRef){
 return ids.map(id=>({id,scenarioHash:packForBinding(id,undefined,binding).scenarios[0].scenarioHash}));
}
export function extractJsonObjectCarrier(raw:string):Record<string,unknown>|null{
 const text=raw.replace(/^\uFEFF/,'').trim();
 if(!text)return null;
 const tryParse=(candidate:string):Record<string,unknown>|null=>{
  try{
   const v=JSON.parse(candidate.trim());
   return v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;
  }catch{return null;}
 };
 const direct=tryParse(text);
 if(direct)return direct;
 const fences=[...text.matchAll(/```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```/gi)];
 for(let i=fences.length-1;i>=0;i--){
  const parsed=tryParse(fences[i][1]);
  if(parsed)return parsed;
 }
 // Fallback: find the largest balanced top-level JSON object span
 let best:Record<string,unknown>|null=null,bestLen=0;
 let depth=0,inStr=false,esc=false,start=-1;
 for(let i=0;i<text.length;i++){
  const ch=text[i];
  if(inStr){
   if(esc)esc=false;
   else if(ch==='\\')esc=true;
   else if(ch==='"')inStr=false;
   continue;
  }
  if(ch==='"'){inStr=true;continue;}
  if(ch==='{'){if(depth===0)start=i;depth++;}
  else if(ch==='}'&&depth>0){
   depth--;
   if(depth===0&&start>=0){
    const len=i-start+1;
    if(len>bestLen){
     const parsed=tryParse(text.slice(start,i+1));
     if(parsed){best=parsed;bestLen=len;}
    }
    start=-1;
   }
  }
 }
 return best;
}
const SO_CN_034_COLUMNS:Record<string,string[]>={
 A:['lot','slot','quantity'],
 B:['lot','slot','quantity'],
 C:['ticket','lot'],
 D:['action','lot','quantity'],
 F:['lot','slot','quantity'],
 G:['action','lot','quantity'],
};
export function hasSoCn034ObjectRows(parsed:Record<string,unknown>):boolean{
 return Object.entries(SO_CN_034_COLUMNS).some(([key,cols])=>{
  const rows=parsed[key];
  return Array.isArray(rows)&&rows.some(r=>r!==null&&typeof r==='object'&&!Array.isArray(r)&&cols.every(c=>Object.hasOwn(r as object,c)));
 });
}
export function normalizeSelectedJsonCarrier(sourceId:string,parsed:Record<string,unknown>):Record<string,unknown>{
 if(sourceId==='NEXT-O803-DE-CN-010'&&parsed.requests&&typeof parsed.requests==='object'&&!Array.isArray(parsed.requests)){
  const entries=Object.entries(parsed.requests as Record<string,unknown>);
  if(entries.length>0&&entries.every(([,v])=>v!==null&&typeof v==='object'&&!Array.isArray(v))){
   const ordered=entries.map(([k,v])=>({request:k,...(v as Record<string,unknown>)}));
   return {...parsed,requests:ordered};
  }
 }
 if(sourceId==='NEXT-O803-SO-CN-034'&&hasSoCn034ObjectRows(parsed)){
  const next:Record<string,unknown>={...parsed};
  for(const [key,cols] of Object.entries(SO_CN_034_COLUMNS)){
   const rows=next[key];
   if(!Array.isArray(rows))continue;
   next[key]=rows.map(r=>{
    if(r!==null&&typeof r==='object'&&!Array.isArray(r)&&cols.every(c=>Object.hasOwn(r as object,c))&&Object.keys(r as object).length===cols.length){
     return cols.map(c=>(r as Record<string,unknown>)[c]);
    }
    return r;
   });
  }
  return next;
 }
 return parsed;
}
async function grade(binding:Binding,answer:string,out:string,suffix=''){
 const normalFile=suffix?`normal-${suffix}.json`:'normal.json';
 const gradeDir=suffix?`grade-${suffix}`:'grade';
 const stdoutFile=suffix?`grade-${suffix}.stdout.txt`:'grade.stdout.txt';
 const stderrFile=suffix?`grade-${suffix}.stderr.txt`:'grade.stderr.txt';
 const exitFile=suffix?`grade-${suffix}-exit.json`:'grade-exit.json';
 const substitutions:Record<string,string>={'{answer}':answer,'{output}':path.join(out,normalFile),'{outputDirectory}':path.join(out,gradeDir)};
 const [rawCommand,...args]=binding.graderCommand.map(x=>substitutions[x]??x);
 const command=resolveFrozenGraderCommand(rawCommand);
 const stdout=fs.openSync(path.join(out,stdoutFile),'wx'),stderr=fs.openSync(path.join(out,stderrFile),'wx');
 try{
  await new Promise<void>((resolve,reject)=>{
   const child=spawn(command,args,{cwd:root,windowsHide:true,env:{...process.env,TEMP:path.join(out,'temp'),TMP:path.join(out,'temp'),PYTHONDONTWRITEBYTECODE:'1'},stdio:['ignore',stdout,stderr]});
   // The frozen program runner owns its shared120s budget and container cleanup; allow that cleanup to finish.
   const timeout=setTimeout(()=>{child.kill();},binding.answerFormat==='python'?150000:120000);
   child.once('error',error=>{clearTimeout(timeout);reject(error);});
   child.once('close',(code,signal)=>{clearTimeout(timeout);save(path.join(out,exitFile),{code,signal});
    code===0?resolve():reject(Error('SELECTED_JSON_UNIQUE_GRADER_FAILED: '+code+'/'+signal));});
  });
 }finally{fs.closeSync(stdout);fs.closeSync(stderr);}
 const resultFile=suffix&&binding.graderResultFile==='normal.json'?normalFile:binding.graderResultFile;
 return read(path.join(out,resultFile));
}
function runtimeJsonConfig(config:EvalRunConfig){
 if(config.constraints?.maxTotalTokens!=null||config.constraints?.maxAnswerTokens!=null)throw Error('SELECTED_JSON_FIXED_OUTPUT_CAP_FORBIDDEN');
}
export function reasoningDeadlineReached(response:ModelResponse|undefined,elapsed:number,limit:number|undefined):boolean {
 const d=response?.generationDiagnostics?.at(-1);
 return limit!=null&&limit>0&&elapsed>=limit&&d?.stopSource==='hard_timeout'&&d.phase==='reasoning'
  &&d.observedChars.reasoning>0&&d.observedChars.answer===0&&!response?.content?.trim()&&!response?.toolCalls?.length;
}

export async function runQualifiedJson(options:OrchestrateOptions):Promise<ScenarioResult>{
 const {scenario,modelConfig}=options;
 const requirement=scenario.grader==='selected_complete_program'?'selectedProgram':scenario.grader==='selected_complete_structured'?'selectedStructured':'selectedJson';
 const frozen=(scenario.requirements as any)[requirement];
 const {binding,messages,bindingRef}=selected(scenario.id,frozen.binding)!;
 if(!options.savedCandidate)runtimeJsonConfig(options.evalConfig);
 const program=binding.answerFormat==='python',structured=binding.answerFormat==='structured';
 if(frozen.binding.sha256!==bindingRef.sha256||frozen.messagesHash!==snapshotHash(messages)||scenario.scenarioHash!==hashScenarioShort(scenario))throw Error('SELECTED_JSON_FROZEN_SCENARIO_CHANGED');
 if(binding.independentParts?.length){
  const started=Date.now();
  const parts:ScenarioResult[]=[];
  for(const id of binding.independentParts){
   const child=packForBinding(id,undefined,frozen.binding).scenarios[0];
   let savedCandidate = options.savedCandidate;
   if (savedCandidate) {
    const trace = savedCandidate.metadata.executionWorldTrace as unknown as { recordDirectory: string };
    const receipt = read(path.join(trace.recordDirectory,'parts.json'));
    const original = receipt.parts.find((part:ScenarioResult)=>part.scenarioId===id) as ScenarioResult|undefined;
    const contents = JSON.parse(savedCandidate.response.content) as Record<string,string>;
    if(!original || original.modelOutput!==contents[id])throw Error('SAVED_INDEPENDENT_PART_CHANGED: '+id);
    savedCandidate={response:{...savedCandidate.response,content:original.modelOutput,
      finishReason:original.outputMetadata.finishReason??'unknown'},metadata:original.outputMetadata};
   }
   parts.push(await runQualifiedJson({...options,scenario:child,savedCandidate}));
  }
  const observed=parts.every(part=>part.axisCoverage===1);
  const score=observed?Math.min(...parts.map(p=>p.totalScore)):0;
  const content=JSON.stringify(Object.fromEntries(parts.map(p=>[p.scenarioId,p.modelOutput])));
  const directory=runtimeOutput(binding.outputRoot);
  fs.mkdirSync(directory,{recursive:true});
  const out=fs.mkdtempSync(path.join(directory,'run-'));
  const receipt={policy:'minimum_of_independent_deliveries',observed,score:observed?score:null,parts};
  save(path.join(out,'parts.json'),receipt);
  return {
   scenarioId:scenario.id,scenarioVersion:scenario.scenarioVersion,scenarioHash:scenario.scenarioHash,dimension:scenario.dimension,
   graderVersion:scenario.grader+'@'+scenario.graderVersion,modelOutput:content,
   outputMetadata:{finishReason:observed?'stop':'unknown',incomplete:!observed,truncated:parts.some(p=>p.outputMetadata?.truncated),
    containsCodeBlock:parts.some(p=>p.outputMetadata?.containsCodeBlock),containsFinalConclusion:observed,outputLength:content.length,
    outputTokens:parts.reduce((n,p)=>n+(p.outputMetadata?.outputTokens??0),0),inputTokens:parts.reduce((n,p)=>n+(p.outputMetadata?.inputTokens??0),0),
    inferenceMs:Date.now()-started,maxTokens:0,executionWorldTrace:{sourceId:binding.sourceId,recordDirectory:out,
    parts:parts.map(p=>({id:p.scenarioId,score:p.axisCoverage===1?p.totalScore:null,observed:p.axisCoverage===1}))}},
   totalScore:score,deterministicScore:score,axisCoverage:observed?1:0,axisScores:{},environmentError:parts.some(p=>p.environmentError),
   humanReviewRequired:!observed,formatParseSuccess:parts.every(p=>p.formatParseSuccess),safetyLevel:'safe',escalated:false,runCount:1,
   scoreHistory:observed?[score]:[],verdictHistory:[],evidence:['INDEPENDENT_DELIVERIES: '+out],
   startedAt:new Date(started).toISOString(),finishedAt:new Date().toISOString()
  };
 }
 const runLimit=options.evalConfig.constraints?.hardTimeLimitMs;
 const allowance=runLimit??2400000,directory=runtimeOutput(binding.outputRoot);
 fs.mkdirSync(directory,{recursive:true});const out=fs.mkdtempSync(path.join(directory,'run-'));fs.mkdirSync(path.join(out,'temp'));
 let quotaWaitMs=0;
 const started=Date.now(),startedAt=new Date(started).toISOString(),responses:ModelResponse[]=[];let response:ModelResponse|undefined,failure:string|null=null,graded:any=null,attempts=0;
 const userTurns=binding.dialogueUserTurns?.map(turn=>checked(turn).toString('utf8'))??[String(messages[0].content)];
 save(path.join(out,'frozen-contract.json'),{scenario,modelId:modelConfig.id,modelName:modelConfig.name,qualification:binding.qualification,
  maximumReplies:userTurns.length,maximumModelHTTP:userTurns.length,allowanceMilliseconds:allowance,
  allowanceScope:runLimit!=null?'per_question':binding.dialogueUserTurns?'per_response_as_original_three_turn_contract':'single_response',newReferenceOrJudgeCalls:0});
 if(options.savedCandidate){
  response=options.savedCandidate.response;responses.push(response);
  save(path.join(out,'replay.json'),{policy:'saved-delivery-v1',candidateSha256:digest(response.content),newModelCalls:0});
 }else try{
  save(path.join(out,'request-started.json'),{at:new Date().toISOString(),messagesHash:snapshotHash(messages)});
  const history=structuredClone(messages);
  for(let turn=0;turn<userTurns.length;turn++){
   options.signal?.throwIfAborted();attempts++;options.onProgress?.(binding.dialogueUserTurns?'publication31_turn_'+(turn+1):'selected_json_response');
   if(turn)history.push({role:'user',content:userTurns[turn]});
   if(binding.dialogueUserTurns)save(path.join(out,'dialogue','turn-'+(turn+1),'history-before.json'),history);
   const remaining=runLimit!=null?allowance-(Date.now()-started-quotaWaitMs):allowance;
   if(remaining<=0)throw Error('SELECTED_JSON_TASK_TIME_LIMIT');
   const params=selectedCloudModelParams(modelConfig,options.modelParams,remaining,undefined,options.constraints?.maxReasoningTokens??options.evalConfig.constraints?.maxReasoningTokens);
   response=await callModel({...options,config:modelConfig,
    retryRejectedQuota:!options.evalConfig.candidatePlan && options.modelParams.retryCount!==0,
    onQuotaWait:ms=>{quotaWaitMs+=ms;},params,constraints:{maxReasoningTokens:options.constraints?.maxReasoningTokens??options.evalConfig.constraints?.maxReasoningTokens,hardTimeLimitMs:remaining},
    systemPrompt:undefined,userPrompt:userTurns[turn],messages:history,exactNativeMessages:true,httpTimeoutMs:remaining,stream:true,
    tools:undefined,retryUnsupportedStreamOptions:false,traceDirectory:path.join(out,binding.dialogueUserTurns?'dialogue/turn-'+(turn+1)+'/generation':'generation'),traceContext:{...options.traceContext,role:'candidate'}});
   responses.push(response);
   if(binding.dialogueUserTurns){
    save(path.join(out,'dialogue','turn-'+(turn+1),'response.json'),response);
    if(response.finishReason!=='stop'||!response.content.trim()||response.toolCalls?.length){failure='PUBLICATION31_INTERMEDIATE_OR_FINAL_RESPONSE_INCOMPLETE';break;}
    history.push({role:'assistant',content:response.content,reasoning_content:response.reasoningContent??''});
    save(path.join(out,'dialogue','turn-'+(turn+1),'history-after.json'),history);
   }
  }
 }catch(error){
  response=(error as GenerationError).partialResponse;failure=String((error as Error).message);
  if(response)responses.push(response);
  if(modelConfig.apiKey)failure=failure.split(modelConfig.apiKey).join('[redacted]');
  save(path.join(out,'generation-error.json'),{name:(error as Error).name,error:failure});
 }
 const content=response?.content??'',answer=path.join(out,'content.txt');
 // The source grader owns complete JSON or program/fence parsing; save the response without extraction or repair.
 fs.writeFileSync(answer,content,{flag:'wx'});if(response)save(path.join(out,'response.json'),response);
 let objectParsed=false,parseError:string|null=null;
 if(!program&&(!structured||binding.structuredFormat==='json'))try{
  const text=content.replace(/^\uFEFF/,''),fence=text.match(/^\s*```(?:json)?\s*\n(.*)\n```\s*$/is);
  const value=JSON.parse(fence?fence[1]:text);objectParsed=value!==null&&typeof value==='object'&&!Array.isArray(value);
  if(!objectParsed)parseError='TOP_LEVEL_JSON_NOT_OBJECT';
 }catch(error){parseError=String((error as Error).message);}
 let protectedInput=true;
 try{for(const ref of [binding.messages,binding.publicInput,...binding.publicInputs,...binding.requiredArtifacts,...(binding.dialogueUserTurns??[])])checked(ref);}
 catch(error){protectedInput=false;failure??=String((error as Error).message);}
 const responseComplete=response?.finishReason==='stop'&&!failure,eligibleDelivery=!!content.trim()&&protectedInput&&(!binding.completeResponseRequired||responseComplete);
 let carrierExtracted=false, recoveredMalformedPolicy=false;
 if(eligibleDelivery&&!binding.semanticReviewCaseId){
  try{graded=await grade(binding,answer,out);}catch(error){failure??=String((error as Error).message);}
  if(responseComplete && graded && graded.score==null && !graded.infrastructureError){
   const recovered=recoverDelivery(binding.sourceId,content,graded.state);
   if(recovered){
    const recoveredAnswer=path.join(out,'recovered-answer.txt');
    fs.writeFileSync(recoveredAnswer,recovered,{flag:'wx'});
    try{
     const result=await grade(binding,recoveredAnswer,out,'recovered');
     if(result.state===(binding.normalScoredState??'normal_scored') && (Number.isFinite(result.score) || (result.score===undefined && result.businessObserved===true && Number.isFinite(result.businessScore)))){
      graded=result;
      carrierExtracted=true;
     }
    }catch(error){failure??=String((error as Error).message);}
   }
  }
  const unparsedCarrier=!program&&graded&&graded.businessObserved!==true&&(graded.state==='carrier_unknown'||graded.state==='unknown_unparseable_answer');
  const recoverDegradedDiagnosis=structured&&binding.sourceId==='NEXT-O803-CP-L3-AW-PLAN-002'&&graded?.state==='unreadable_policy';
  const needsSoCn034RowNorm=binding.sourceId==='NEXT-O803-SO-CN-034'&&graded?.state==='normal_scored'&&Array.isArray(graded?.cases)&&graded.cases.some((c:any)=>Array.isArray(c?.actual)&&c.actual.some((r:any)=>r&&typeof r==='object'&&!Array.isArray(r)));
  if(unparsedCarrier||needsSoCn034RowNorm||recoverDegradedDiagnosis){
   const extracted=extractJsonObjectCarrier(content);
   if(extracted&&(!recoverDegradedDiagnosis||Array.isArray(extracted.initial_order))){
    // An ambiguous damaged tree cannot be dispatched. The original rubric scores the intact order independently.
    const normalized=recoverDegradedDiagnosis?{initial_order:extracted.initial_order}:normalizeSelectedJsonCarrier(binding.sourceId,extracted);
    const extractedAnswer=path.join(out,'extracted-answer.json');
    fs.writeFileSync(extractedAnswer,JSON.stringify(normalized,null,2)+'\n',{flag:'wx'});
    try{
     const regraded=await grade(binding,extractedAnswer,out,'extracted');
     if(regraded?.state===(binding.normalScoredState??'normal_scored')||regraded?.businessObserved===true){
      if(!needsSoCn034RowNorm||(typeof regraded?.score==='number'&&regraded.score>=(graded?.score??0))){
       graded=regraded;
       carrierExtracted=true;
       recoveredMalformedPolicy=recoverDegradedDiagnosis;
      }
     }
    }catch{}
   }
  }
 }
 if(program){objectParsed=graded?.parseSucceeded??((graded?.mode==='json'||graded?.mode==='python')?!graded.error:!!graded?.actualModule&&graded?.complete!==false);parseError=graded?.error?.message??null;}
  if(structured){objectParsed=graded?.legacyResult?.formatParseSuccess??graded?.legacyResult?.structuredContractMetrics?.syntaxValid??graded?.parseSucceeded??objectParsed;
  parseError=binding.structuredFormat==='xml'?graded?.error??null:graded?.decodeError?.message??null;}
  // The pinned grader verifies the entire runtime snapshot against its contract.
  const runtimeIdentified=binding.originalSourceId==='SOC3-A-POLICY'
   ?graded?.runtimeOutput?.runtime==='v20.20.2'
   :typeof graded?.runtimeOutput?.python==='string';
  const pinnedRuntimeScore=graded?.score===undefined&&graded?.businessObserved===true&&
  graded.sourceId===binding.originalSourceId&&graded.sourceVersion===binding.sourceVersion&&
   runtimeIdentified&&Number.isFinite(graded.businessScore)&&
  graded.businessScore>=0&&graded.businessScore<=100&&graded.businessFull===(graded.businessScore===100)
  ?graded.businessScore:undefined;
 const revision=reviewRoute(scenario);
 if(graded&&protectedInput&&!failure&&(revision==='chronicle'||revision==='channel')){
  const receipt=graded.execution;
  let submission:unknown;
  if(revision==='chronicle'&&graded.state==='normal_scored'&&objectParsed)submission=content;
  if(revision==='channel'&&receipt?.stdout&&receipt?.stderr){
   const stream=(key:'stdout'|'stderr')=>{
    const ref=receipt[key];
    const target=path.resolve(ref.path);
    if(path.dirname(target)!==path.resolve(out)||path.basename(target)!=='program.'+key)throw Error('Unexpected batch receipt path');
    const bytes=fs.readFileSync(target);
    if(digest(bytes)!==ref.sha256)throw Error('Batch receipt changed');
    return bytes.toString('utf8');
   };
   submission={state:receipt.state,process:receipt.process,stdout:stream('stdout'),stderr:stream('stderr')};
  }
  if(submission!==undefined){
   const verified=await review040(scenario,submission);
   fs.writeFileSync(path.join(out,'verified040.json'),JSON.stringify(verified),{flag:'wx'});
   graded={...graded,score:verified.score,full:verified.full,state:verified.score===null?'unresolved':(binding.normalScoredState??'normal_scored')};
  }
 }
 const graderScore=graded?.score??pinnedRuntimeScore;
 const candidateTimeout=protectedInput&&!options.savedCandidate&&!!failure&&!content.trim()
  &&reasoningDeadlineReached(response,Date.now()-started-quotaWaitMs,runLimit);
 const providerContextExhausted=protectedInput&&!failure&&!content.trim()&&response?.finishReason==='length'
  &&response.generationDiagnostics?.some(d=>d.stopSource==='provider'&&d.providerFinishReason==='length');
 const explicitNoSubmission=responseComplete&&protectedInput&&graded?.state==='carrier_unknown'
  &&/^\s*\{\s*"status"\s*:\s*"error"\s*,\s*"message"\s*:\s*"(?:[^"\\]|\\.)*"\s*\}\s*$/su.test(content);
 const normalScoreObserved=graded?.state===(binding.normalScoredState??'normal_scored')&&typeof graderScore==='number';
 // This frozen roster grader reports an invalid submitted object as unresolved;
 // a complete response violating its explicit JSON delivery contract is measured failure.
 const invalidRosterDelivery=responseComplete&&protectedInput&&binding.sourceId==='NEXT-O803-GC-068'
  &&graded?.state==='unresolved_roster_exports'&&graded.parseSucceeded===false&&!objectParsed;
 const invalidDelivery=responseComplete&&protectedInput&&!failure&&deliveryFailure(binding.sourceId,content,graded);
 const observed=invalidDelivery||normalScoreObserved||candidateTimeout||!!providerContextExhausted||explicitNoSubmission||invalidRosterDelivery,score=normalScoreObserved?graderScore:0;
 const pendingSemanticReview=binding.semanticReviewCaseId&&eligibleDelivery?
  {caseId:binding.semanticReviewCaseId,state:'awaiting_certificate',sourceVersion:binding.sourceVersion}:undefined;
 const usage=responses.reduce((sum,r)=>({inputTokens:sum.inputTokens+r.usage.inputTokens,outputTokens:sum.outputTokens+r.usage.outputTokens,totalTokens:sum.totalTokens+r.usage.totalTokens}),{inputTokens:0,outputTokens:0,totalTokens:0});
 const trace={version:binding.dialogueUserTurns?'publication31-three-turn-v1':program?'selected-complete-program-v1':structured?'selected-structured-file-v1':'selected-complete-json-v1',events:[],terminationReason:candidateTimeout?'timeout':failure?'execution_error':response?.finishReason??'no_response',failure,
  ...(binding.dialogueUserTurns?{requiredUserTurns:3,completedUserTurns:responses.filter(r=>r.finishReason==='stop'&&r.content.trim()&&!r.toolCalls?.length).length}:{}),
  attemptedModelCalls:attempts,replayed:!!options.savedCandidate,toolsAllowed:0,protectedInput,physicalDeliveryAvailable:!!content.trim(),responseComplete,completeResponseRequired:binding.completeResponseRequired??false,businessScoreObserved:observed,recordDirectory:out};
 save(path.join(out,'execution-trace.json'),trace);save(path.join(out,'closed.json'),{at:new Date().toISOString(),...trace,graderInvoked:eligibleDelivery&&!binding.semanticReviewCaseId});
 return {scenarioId:scenario.id,scenarioVersion:scenario.scenarioVersion,scenarioHash:scenario.scenarioHash,dimension:scenario.dimension,
  graderVersion:scenario.grader+'@'+scenario.graderVersion,modelOutput:content,
  outputMetadata:{finishReason:response?.finishReason??'unknown',truncated:response?.finishReason==='length',containsCodeBlock:/```/.test(content),
   containsFinalConclusion:!!content.trim(),outputLength:content.length,outputTokens:usage.outputTokens,inputTokens:usage.inputTokens,
   incomplete:!observed,inferenceMs:Date.now()-started,maxTokens:modelConfig.name==='deepseek-flash'?393216:0,
   executionWorldTrace:trace,executionTraceSha256:snapshotHash(trace),[requirement]:{outputDirectory:out,sourceId:binding.sourceId,scoreObserved:observed,
    gradingCoverage:binding.gradingCoverage??'whole_source',originalOrdinal:binding.originalOrdinal,
    pendingSemanticReview,
    businessFull:graded?.businessFull??graded?.full??null,businessCorePass:graded?.businessCorePass??null,
    strictFull:graded?.full??null,formatOnlyNonFull:graded?.formatOnlyNonFull??false,formatIssues:graded?.formatIssues??[],
    knownScoreLower:graded?.knownScoreLower??graded?.scoreBounds?.[0]??null,possibleScoreUpper:graded?.possibleScoreUpper??graded?.knownScoreUpper??graded?.scoreBounds?.[1]??null,
    primaryMathematicsObserved:graded?.primaryMathematicsObserved??null,primaryMathematicsScore:graded?.primaryMathematicsScore??null,
    actualProgramExecutions:graded?.actualProgramExecutions??null,programExecution:graded?.programExecution??null,programError:graded?.programError??null,
    structuredContractMetrics:graded?.legacyResult?.structuredContractMetrics??null,diagnosticKind:graded?.diagnosticKind??null,
    scorePolicy:graded?.scorePolicy??null,
    facts:graded?.facts??graded?.factVerdicts??graded?.cases??graded?.documents??null,observedBusinessRelations:graded?.observedBusinessRelations??graded?.primaryBusinessFacts??graded?.primaryIdentityFacts??null,
    factVerdicts:graded?.factVerdicts,falseFacts:graded?.falseFacts,packetOutcomes:graded?.packetOutcomes,deliveryLossGroups:graded?.deliveryLossGroups,
    native:graded?.native,expert:graded?.expert,formatContract:graded?.formatContract,errorKinds:graded?.errorKinds,
    knownFalseFacts:graded?.knownFalseFacts,unknownFacts:graded?.unknownFacts,causeGroups:graded?.causeGroups,secondaryIssues:graded?.secondaryIssues,sourceGrade:graded?.sourceGrade,
    observedRepresentationOrConditionFailures:graded?.observedRepresentationOrConditionFailures,secondaryOrUnattributedFailures:graded?.secondaryOrUnattributedFailures,
    currentProjectionErrors:graded?.currentProjectionErrors??null,nativeBuildErrors:graded?.nativeBuildErrors??null,buildSyntaxErrors:graded?.buildSyntaxErrors??null,
    continuationErrors:graded?.continuationErrors??null,syntaxErrors:graded?.syntaxErrors??null,runtimeUnknown:graded?.runtimeUnknown??null,
    substantiveErrorFacts:graded?.substantiveErrorFacts??null,arithmeticOnlyFacts:graded?.arithmeticOnlyFacts??null,
    nativeAmountCauseUnresolvedFacts:graded?.nativeAmountCauseUnresolvedFacts??null,
    secondaryArithmeticFacts:graded?.secondaryClockUnionArithmeticFacts??null,carrierExtracted,artifact:{path:answer,sha256:digest(fs.readFileSync(answer))},protectedInput,parseError,failure}} as any,
  totalScore:score,deterministicScore:score,axisCoverage:observed?1:0,axisScores:{},environmentError:!observed&&(!protectedInput||failure!==null),humanReviewRequired:!observed,
  formatParseSuccess:!recoveredMalformedPolicy&&(objectParsed||carrierExtracted),safetyLevel:'safe',escalated:false,runCount:1,scoreHistory:observed?[score]:[],verdictHistory:[],
  evidence:[candidateTimeout?'HARD_TIME_LIMIT: no answer at candidate deadline':observed?(program?'SELECTED_PROGRAM_FROZEN_NORMAL_GRADE: ':structured?'SELECTED_STRUCTURED_FROZEN_NORMAL_GRADE: ':'SELECTED_JSON_FROZEN_NORMAL_GRADE: ')+score:
   pendingSemanticReview?'GRADING_UNAVAILABLE: PENDING_EXACT_ANSWER_CERTIFICATE':
   isPythonRuntimeFailure(failure)?'GRADING_UNAVAILABLE: PYTHON_RUNTIME_UNAVAILABLE':
   'GRADING_UNAVAILABLE: '+(program?'SELECTED_PROGRAM':structured?'SELECTED_STRUCTURED':'SELECTED_JSON')+'_NO_COMPLETE_MEASUREMENT',
   ...(invalidDelivery?['INVALID_DELIVERY: '+graded.state]:[]),
   ...(carrierExtracted?['SELECTED_JSON_CARRIER_EXTRACTED: true']:[]),
   ...(providerContextExhausted?['STRUCTURED_EMPTY_ANSWER: provider context limit yielded no final answer']:[]),
   ...(explicitNoSubmission?['MODEL_DELIVERY_FAILURE: candidate reported an error without supplying the requested object']:[]),
   ...(invalidRosterDelivery?['MODEL_DELIVERY_FAILURE: complete roster response does not supply the required JSON object']:[]),
   ...(recoveredMalformedPolicy?['MALFORMED_POLICY_PARTIAL_CREDIT: only the intact initial order was considered']:[]),
   (program?'SELECTED_PROGRAM':structured?'SELECTED_STRUCTURED':'SELECTED_JSON')+'_EXECUTION_RECORD: '+out],startedAt,finishedAt:new Date().toISOString()};
}
