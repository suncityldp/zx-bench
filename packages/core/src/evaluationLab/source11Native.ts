import {bindProjectReceipt,requiresProjectReview} from './projectReceipt040.js';
import {checkedAsset,legacyMembership} from './frozenAssets.js';
import {GraderFailure,runFrozenGrader,graderEnvironment} from './graderProcess.js';
import { DEFAULT_EVALUATION_TIME_LIMIT_MS, TaskBudget, type TaskTiming } from '../model/timeBudget.js';
import {reviewRoute,review040,scoring14GradeVersion} from '../evaluators/release040.js';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {boundRuntimeResource,localBenchmarkWorkspace,runtimeOutput} from '../../../../scripts/runtime-resource.mjs';
import type {Scenario,ScenarioResult,EvalRunConfig,ModelConfig,ModelParams,ModelChatMessage,ModelResponse,ModelToolDefinition} from '@zxbench/types';
import type {OrchestrateOptions} from '../orchestrator.js';
import {callModel} from '../model/caller.js';
import {isPythonRuntimeFailure} from '../evaluators/structuredPythonRuntime.js';
import {createBenchmarkPack,snapshotHash} from '../contracts/pack.js';
import {nativeReplyLimit,programLogRuntime,withProgramAgentDeadline} from './programAgentReplies.js';
import {hashScenarioShort} from '../contracts/canonicalize.js';

const ID='NEXT-DE-SIGNED-PDF-REVIEW-WHOLE11-001';
const root=fileURLToPath(new URL('../../../../',import.meta.url));
const builtinProgramPath=path.join(root,'data/execution/program-native-artifacts.json');
const builtinProgramV3Path=path.join(root,'data/execution/program-native-artifacts-v3.json');
const builtinProgramV4Path=path.join(root,'data/execution/program-native-artifacts-v4.json');
const builtinProgramV5Path=path.join(root,'data/execution/program-native-artifacts-v5.json');
const builtinNativeV2Path=path.join(root,'data/execution/native-artifacts-v2.json');
const source11Binding=()=>path.join(localBenchmarkWorkspace()??root,'data/execution/source11-native.json');
function nativeRegistryFor(id:string):string|undefined {
 const local=localBenchmarkWorkspace();
 const bundledNativePath=path.join(root,'data/execution/native-artifacts.json');
 const nativeRegistries=local
  ?[builtinProgramV5Path,builtinProgramV4Path,builtinProgramV3Path,builtinNativeV2Path,path.join(local,'data/execution/native-artifacts.json'),builtinProgramPath,bundledNativePath]
  :[builtinProgramV5Path,builtinProgramV4Path,builtinProgramV3Path,builtinNativeV2Path,builtinProgramPath,bundledNativePath];
 return nativeRegistries.find(file=>fs.existsSync(file)&&read(file).sources.some((entry:{sourceId:string})=>entry.sourceId===id));
}
const read=(p:string)=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const digest=(value:Buffer|string)=>createHash('sha256').update(value).digest('hex');
const save=(p:string,value:unknown)=>{fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,JSON.stringify(value,null,2)+'\n',{flag:'wx'});};
function nativeConfig(config:EvalRunConfig){
 if(config.evaluationMode!=='development'||config.runsPerQuestion!==1||config.judgeEnabled||config.semanticFinalReviewEnabled
  ||config.toolProtocol!=='native'||config.protocolCorrectionRetries!==0||config.reasoningPolicy!=='preserve'
  ||(config.constraints?.hardTimeLimitMs!==2400000&&config.constraints?.hardTimeLimitMs!==DEFAULT_EVALUATION_TIME_LIMIT_MS)
  ||config.constraints.maxTotalTokens!=null||config.constraints.maxAnswerTokens!=null)throw Error('SOURCE11_FROZEN_NATIVE_CONFIG_REQUIRED');
}
function runtimeConfig(config:EvalRunConfig){
 if(config.constraints?.maxTotalTokens!=null||config.constraints?.maxAnswerTokens!=null)throw Error('SOURCE11_FIXED_OUTPUT_CAP_FORBIDDEN');
}
export function selectedCloudModelParams(model:Pick<ModelConfig,'name'|'baseUrl'>,params:ModelParams,remaining:number,previousResponseId?:string,reasoningBudget?:number):ModelParams{
 const base=model.baseUrl.replace(/\/$/,'');
 const qwenFlash=model.name==='qwen3.8-flash'&&base==='https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1';
 const deepseekDirect=model.name==='deepseek-flash'&&base==='https://api.deepseek.com';
 const extra={...params.extra};for(const name of ['max_tokens','max_completion_tokens','n_predict','reasoning_effort','previous_response_id','thinking_budget','thinking_budget_tokens','reasoning_budget_tokens','max_thinking_tokens'])delete extra[name];
 if(previousResponseId)extra.previous_response_id=previousResponseId;
 if(qwenFlash){
  Object.assign(extra,{enable_thinking:true,preserve_thinking:true,...(reasoningBudget==null?{}:{thinking_budget:reasoningBudget})});
  return {...params,extra,maxTokens:undefined,outputLimitPolicy:'provider-context',retryCount:0,
   reasoningBudgetManagedByProvider:reasoningBudget==null,timeout:remaining,hardTimeoutMs:remaining};
 }
 if(deepseekDirect){
  Object.assign(extra,{thinking:{type:'enabled'},reasoning_effort:'max'});
  return {...params,extra,maxTokens:undefined,outputLimitPolicy:'provider-context',retryCount:0,
   reasoningBudgetManagedByProvider:reasoningBudget==null,timeout:remaining,hardTimeoutMs:remaining};
 }
 // Generalized multi-family execution: preserve provider-context output policy (no fixed output cap)
 // and enable thinking on Alibaba TokenPlan Qwen/DeepSeek models without locking out other model families.
 if(/token-plan\./i.test(base)){
  if(/^qwen/i.test(model.name))Object.assign(extra,{enable_thinking:true,preserve_thinking:true});
  else if(/deepseek/i.test(model.name))Object.assign(extra,{enable_thinking:true});
 }
 return {...params,extra,maxTokens:undefined,outputLimitPolicy:'provider-context',retryCount:0,
  reasoningBudgetManagedByProvider:reasoningBudget==null,timeout:remaining,hardTimeoutMs:remaining};
}
export function boundNativeToolContent(result: unknown, maxChars = 256_000): string {
 const raw = JSON.stringify(result);
 if (raw.length <= maxChars) return raw;
 return JSON.stringify({
  truncated: true,
  reason: 'TOOL_OUTPUT_TRUNCATED_TO_PROTECT_CONTEXT_WINDOW',
  originalChars: raw.length,
  maxChars,
  head: raw.slice(0, Math.floor(maxChars * 0.6)),
  tail: raw.slice(-Math.floor(maxChars * 0.15)),
 });
}
export function isSource11InfraFailure(termination:string,failure:string|null):boolean{
 return termination==='execution_error'&&typeof failure==='string'
  &&!/^(?:SOURCE11_TOOL_NOT_ALLOWED|QUALIFIED_NATIVE_TRAJECTORY_TIME_LIMIT)/.test(failure)
  &&/(?:Model API error\s+(?:402|429|5\d\d)|quota_exceeded|rate.?limit|in_flight_budget|fetch failed|Model request failed|MODEL_RESPONSE_STREAM_EOF|ECONNRESET|ETIMEDOUT|UND_ERR_|socket|network)/i.test(failure);
}
export {selectedCloudModelParams as source11ModelParams};
function checked(ref:{path:string;sha256:string}){
 return checkedAsset(ref,'SOURCE11_BOUND_FILE_CHANGED');
}
function source(id=ID,frozenBinding?:{path:string;sha256:string}){
 const file=frozenBinding?boundRuntimeResource(frozenBinding):id===ID?source11Binding():nativeRegistryFor(id);
 if(!file)throw Error('QUALIFIED_NATIVE_SOURCE_NOT_INSTALLED: '+id);
 const bytes=frozenBinding?checked(frozenBinding):fs.readFileSync(file),data=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
 const binding=id===ID?data:data.sources.find((item:{sourceId:string})=>item.sourceId===id);
 if(!binding)throw Error('QUALIFIED_NATIVE_SOURCE_NOT_IN_FROZEN_BINDING: '+id);
 for(const ref of [binding.public,binding.artifactContract,binding.runtime,binding.qualification,...binding.candidateVisible])checked(ref);
 for(const ref of binding.requiredArtifacts)checked(ref);
 return {binding,bindingRef:{path:localBenchmarkWorkspace()?file:path.relative(root,file).replaceAll(path.sep,'/'),sha256:digest(bytes)},pub:JSON.parse(checked(binding.public).toString('utf8')),
  contract:JSON.parse(checked(binding.artifactContract).toString('utf8'))};
}
export async function selectSource11Pack(config:EvalRunConfig,dimensionIds?:string[]){
 const ids=config.scenarioIds??[];
 if(!ids.length)return undefined;
 const id=ids.find(id=>id===ID?fs.existsSync(source11Binding()):nativeRegistryFor(id));if(!id)return undefined;
 nativeConfig(config);if(ids.length!==1)throw Error('QUALIFIED_NATIVE_SINGLE_SOURCE_SELECTION_REQUIRED');
 const {binding,bindingRef,pub,contract}=source(id),isSource11=id===ID;
 if(dimensionIds&&(dimensionIds.length!==1||dimensionIds[0]!==binding.dimension))throw Error('QUALIFIED_NATIVE_DIMENSION_MISMATCH');
 const runtime=await import(pathToFileURL(boundRuntimeResource(binding.runtime)).href),tools=runtime.definitions(binding.worldArm) as ModelToolDefinition[];
 const sourceScope=binding.originalOrdinal?'original120:'+binding.originalOrdinal:binding.experimentId??binding.releaseId;
 const formallyReleased=binding.formalAdoption===true;
 const scenario={id,dimension:binding.dimension,category:isSource11?'native_signed_archive_register':'qualified_native_physical_artifact',difficulty:'adversarial',language:binding.language??(binding.artifactKind==='svg_file'?'svg':'json'),locale:binding.locale??'zh-CN',status:'valid',tier:'public_dev',
  promptTemplate:binding.promptOverride ? checked(binding.promptOverride).toString('utf8') : JSON.stringify({task:pub,delivery:contract}),grader:isSource11?'source11_native_register':'qualified_native_artifact',graderVersion:isSource11?'source11_native_register_v1':'qualified_native_artifact_v1',
  scoring:{type:'weighted_axes',authoritative:isSource11?'frozen-source-grade-answer.py':'frozen-source-normal-grader'},requirements:{[isSource11?'source11':'nativeSource']:{binding:bindingRef,integrationRevision:binding.integrationRevision,
   systemPrompt:contract.systemPrompt,tools,systemPromptHash:snapshotHash(contract.systemPrompt),toolSchemaHash:snapshotHash(tools)}},
  scenarioVersion:binding.sourceVersion,scenarioHash:'',reviewStatus:binding.reviewStatus??'codex_independent_fixed_instance_reviewed',goldSource:binding.qualification.path,
  benchmarkSource:{id:binding.originalSourceId,familyId:binding.motherGroupId,releaseId:binding.releaseId??'next-selected-original120-development'},
  tags:[sourceScope,'source-qualified-native-tools',formallyReleased?'program-engineering':'development-selection-not-formal-adoption',...(binding.gradingCoverage==='component_only'?['component-only-not-joint-original-score']:[])]} as unknown as Scenario;
 scenario.scenarioHash=hashScenarioShort(scenario);
 return {...createBenchmarkPack([withProgramAgentDeadline(scenario)],'development'),developmentRevision:{revision:binding.integrationRevision,
  sourceScope,executionKind:isSource11?'native_source11':'native_physical_artifact',sourceVersion:binding.sourceVersion,formalAdoption:formallyReleased}};
}
export {selectSource11Pack as selectQualifiedNativePack};

function startWorld(out:string,bindingRef:string,sourceId:string,limitMs:number){
 const worker=spawn(process.execPath,[path.join(root,'scripts/qualified-native-worker.mjs'),bindingRef,out,sourceId,String(limitMs)],{cwd:root,windowsHide:true,
  env:sourceId===ID?graderEnvironment(out):{...process.env,TEMP:path.join(out,'temp'),TMP:path.join(out,'temp'),PYTHONDONTWRITEBYTECODE:'1'},stdio:['pipe','pipe','pipe']});
 const stderrFile=path.join(out,'worker.stderr.txt');
 let next=0,buffer='',terminal=false,worldStarted=false;const pending=new Map<number,{resolve:(value:any)=>void;reject:(error:Error)=>void}>();
 let readyResolve:()=>void,readyReject:(error:Error)=>void;
 const ready=new Promise<void>((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});
 const exit=new Promise<void>((resolve,reject)=>{worker.once('error',error=>{readyReject(error);reject(error);});worker.once('close',code=>{
  terminal=true;
  const startupStderr=!worldStarted&&fs.existsSync(stderrFile)?fs.readFileSync(stderrFile,'utf8'):'';
  const missingImage=startupStderr.match(/^Error: (Required local image unavailable: [^\r\n]+)/m)?.[1];
  const error=Error(missingImage?'DOCKER_NOT_READY: '+missingImage:'SOURCE11_TOOL_WORKER_EXIT_'+code);
  readyReject(error);for(const item of pending.values())item.reject(error);pending.clear();code===0?resolve():reject(error);
 });});
 // A failed worker may be observed before close() awaits the same terminal handle.
 void exit.catch(()=>{});
 worker.stdout.setEncoding('utf8');
 worker.stdout.on('data',chunk=>{
  fs.appendFileSync(path.join(out,'worker.stdout.jsonl'),chunk);buffer+=chunk;
  let end;while((end=buffer.indexOf('\n'))>=0){const row=JSON.parse(buffer.slice(0,end));buffer=buffer.slice(end+1);
   if(row.ready){worldStarted=true;readyResolve();continue;}
   const item=pending.get(row.id);if(!item)continue;pending.delete(row.id);row.ok?item.resolve(JSON.parse(checked(row.result).toString('utf8'))):item.reject(Error(row.error));}
 });
 worker.stderr.on('data',chunk=>fs.appendFileSync(stderrFile,chunk));
 worker.stdin.on('error',error=>{for(const item of pending.values())item.reject(error);pending.clear();});
 const request=(value:Record<string,unknown>)=>new Promise<any>((resolve,reject)=>{
  const id=++next,requestFile=path.join(out,'rpc','request-'+id+'.json');save(requestFile,{...value,id});
  pending.set(id,{resolve,reject});worker.stdin.write(JSON.stringify({id,request:{path:requestFile,sha256:digest(fs.readFileSync(requestFile))}})+'\n',error=>{if(error){pending.delete(id);reject(error);}});
 });
 return {request,ready,get terminal(){return terminal;},async close(){try{await request({action:'close'});}finally{worker.stdin.end();await exit;}}};
}

export async function runSource11Native(options:OrchestrateOptions):Promise<ScenarioResult>{
 const {scenario,modelConfig}=options;
 const frozen=(scenario.requirements as any)[scenario.id===ID?'source11':'nativeSource'];
 const timedStructure=scenario.dimension==='structured_output'&&[
  'data/execution/native-artifacts-v2.json','data/execution/reviewed-dashboards-v2.json'
 ].includes(frozen.binding.path);
 const {binding,bindingRef,contract}=source(scenario.id,frozen.binding);
 const allowance=options.constraints?.hardTimeLimitMs??options.evalConfig.constraints?.hardTimeLimitMs??DEFAULT_EVALUATION_TIME_LIMIT_MS;
 const replyLimit=nativeReplyLimit(scenario,binding.maximumReplies??contract.maximumRepliesPerProfile,allowance);
 if(!options.savedCandidate)runtimeConfig(options.evalConfig);
 if(frozen.binding.sha256!==bindingRef.sha256||scenario.scenarioHash!==hashScenarioShort(scenario))throw Error('QUALIFIED_NATIVE_FROZEN_SCENARIO_CHANGED');
 selectedCloudModelParams(modelConfig,options.modelParams,allowance);
 const isDeepSeek=modelConfig.name==='deepseek-flash';
 const directory=runtimeOutput(binding.outputRoot);
 fs.mkdirSync(directory,{recursive:true});const out=fs.mkdtempSync(path.join(directory,'run-'));fs.mkdirSync(path.join(out,'temp'));
 let worldBinding=boundRuntimeResource(bindingRef);
 const runtime=programLogRuntime(scenario);
 if(runtime && !options.savedCandidate){
  // Validate both the original task binding and its versioned tool-log override.
  if(binding.runtime.sha256!=='6454716f0173876f18dc3463639d121e7bcc3af9039edb3ffdf4ad4ef93c51a4')throw Error('UNSUPPORTED_PROGRAM_TOOL_LOG_BASE');
  checked(runtime);
  worldBinding=path.join(out,'effective-world-binding.json');
  save(worldBinding,{sources:[{...binding,runtime}]});
 }
 const started=Date.now(),startedAt=new Date(started).toISOString(),world=options.savedCandidate?undefined:startWorld(out,worldBinding,scenario.id,allowance);
 let trajectoryStarted=started, timing: TaskTiming | undefined;
 let budget: TaskBudget | undefined;
 // Archived payloads describe the former 40-minute wall clock. Keep their
 // hashes intact and record the live request with the configured allowance.
 let userPrompt=scenario.promptTemplate,systemPrompt=contract.systemPrompt,tools=frozen.tools;
 if(timedStructure&&!options.savedCandidate){
  const minutes=allowance/60000;
  if(binding.artifactKind==='svg_file'){
   const payload=JSON.parse(userPrompt);
   payload.task.delivery.minutes=payload.delivery.minutes=minutes;
   userPrompt=JSON.stringify(payload);
  }else{
   userPrompt=userPrompt.replace('40 minutes and at most',minutes+' effective minutes and at most');
   systemPrompt=systemPrompt.replace('trajectory40minutes','trajectory '+minutes+' effective minutes');
  }
  tools=structuredClone(tools);
  tools[0].function.description=tools[0].function.description.replace(/40minutes?/,minutes+' effective minutes');
  save(path.join(out,'live-deadline.json'),{limitMs:allowance,userPrompt,systemPrompt,tools});
 }
 const messages:ModelChatMessage[]=[{role:'user',content:userPrompt}],responses:ModelResponse[]=[];
 const toolEvents:{sequence:number;tool:string;ok:boolean|null;errorClass:string|null}[]=[];
 const historyViews:any[]=[];
 let finalMessage='',termination='turn_limit',failure:string|null=null,capture:any=null,graded:any=null,attempts=0,inheritedAttempts=0;
 save(path.join(out,'frozen-contract.json'),{scenario,modelId:modelConfig.id,modelName:modelConfig.name,artifactContract:binding.artifactContract,
  maximumReplies:replyLimit,trajectoryAllowanceMilliseconds:allowance,
  ownReasoningHistoryPreserved:true,newReferenceOrJudgeCalls:0,ownPrefixContinuation:options.sourceOwnPrefixContinuation});
 if(options.savedCandidate){
  const stored = options.savedCandidate.metadata as unknown as Record<string,any>;
  const saved = stored[scenario.id===ID?'source11Native':'nativeSource'];
  capture=structuredClone(saved?.artifactCapture);
  if(!capture?.available || !capture.capture?.artifact || !capture.protectedInput)
   throw Error('SAVED_PHYSICAL_DELIVERY_UNAVAILABLE: '+scenario.id);
  const artifact=capture.capture.artifact;
  const bytes=fs.readFileSync(artifact.path);
  if(digest(bytes)!==artifact.sha256)throw Error('SAVED_PHYSICAL_DELIVERY_CHANGED: '+scenario.id);
  // The packing grader verifies handoff + source under the original capture's
  // tool-context. Re-rooting just the capture would break that ownership check.
  const copy=scenario.id==='NEXT-O803-HA-CN-036'?artifact.path:path.join(out,'saved-delivery'+path.extname(artifact.path));
  if(copy!==artifact.path)fs.writeFileSync(copy,bytes,{flag:'wx'});
  capture.capture.artifact={path:copy,sha256:artifact.sha256};
  // Dashboard replays also grade the captured solver beside its rendered SVG.
  const original=capture.capture.original;
  if(original){
   if(path.dirname(path.resolve(original.path))!==path.dirname(path.resolve(artifact.path)))
    throw Error('SAVED_PHYSICAL_COMPANION_NOT_ADJACENT: '+scenario.id);
   const originalBytes=fs.readFileSync(original.path);
   if(digest(originalBytes)!==original.sha256)throw Error('SAVED_PHYSICAL_COMPANION_CHANGED: '+scenario.id);
   const originalCopy=path.join(out,path.basename(original.path));
   fs.writeFileSync(originalCopy,originalBytes,{flag:'wx'});
   capture.capture.original={path:originalCopy,sha256:original.sha256};
  }
  finalMessage=options.savedCandidate.response.content;termination='saved_delivery_replay';
  save(path.join(out,'artifact-capture.json'),capture);
  save(path.join(out,'replay.json'),{policy:'saved-delivery-v2',originalArtifact:artifact,originalCompanion:original,newModelCalls:0});
 }else if(world){
 try{
  await world.ready;
  if(binding.deadlineStartsAfterWorldReady)trajectoryStarted=Date.now();
  if(options.sourceOwnPrefixContinuation){
   if(!binding.continuityResponseHandling)throw Error('SOURCE_DOES_NOT_ACCEPT_OWN_PREFIX_CONTINUATION');
   const prefix=JSON.parse(checked(options.sourceOwnPrefixContinuation).toString('utf8'));
   const previousClose=JSON.parse(checked(prefix.originalNativeClose).toString('utf8'));
   const sharedEncoding=prefix.continuationKind==='frozen_shared_memory_encoding';
   if(sharedEncoding&&(!binding.sharedEncodingGroup||prefix.encodingGroup!==binding.sharedEncodingGroup||
    !prefix.allowedSourceIds.includes(scenario.id)||previousClose.encodingGroup!==binding.sharedEncodingGroup||
    previousClose.questionRevealed!==false||previousClose.responseSha256!==prefix.encodingResponse.sha256||
    digest(checked(prefix.encodingResponse))!==prefix.encodingResponse.sha256||prefix.responses.length!==1||
    snapshotHash(prefix.responses[0])!==snapshotHash(JSON.parse(checked(prefix.encodingResponse).toString('utf8')))))
    throw Error('FROZEN_SHARED_ENCODING_IDENTITY_REQUIRED');
   const afterToolError=prefix.continuationKind==='after_observed_tool_error';
   const beforePendingView=prefix.continuationKind==='before_pending_history_view_after_worker_crash';
   const recoveredClose=beforePendingView&&previousClose.hostRecoveredClosure===true&&previousClose.workerTerminated===true;
   if(prefix.sourceId!==scenario.id||prefix.sourceVersion!==scenario.scenarioVersion||prefix.modelConfigId!==modelConfig.id||
    (afterToolError?prefix.originalPromptTemplate:prefix.messages[0].content)!==scenario.promptTemplate||
    (!afterToolError&&previousClose.historyView)||previousClose.answer||(!previousClose.closeReturned&&!recoveredClose))
    throw Error('OWN_PREFIX_MUST_PRECEDE_AN_UNASKED_QUESTION');
   const originalStarted=Date.parse(prefix.originalStartedAt);if(!Number.isFinite(originalStarted))throw Error('ORIGINAL_PREFIX_START_REQUIRED');trajectoryStarted=originalStarted;
   responses.push(...prefix.responses);attempts=inheritedAttempts=prefix.responses.length;
   const next=beforePendingView?
    await world.request({action:'continuePendingView',messages:prefix.messages,sourceState:JSON.parse(checked(prefix.originalSourceState).toString('utf8'))}):afterToolError?
    await world.request({action:'continueAfterToolError',messages:prefix.messages,sourceState:JSON.parse(checked(prefix.originalSourceState).toString('utf8'))}):
    await world.request({action:'continueOwnPrefix',messages:prefix.messages});
   messages.splice(0,messages.length,...next.messages);historyViews.push(next.metadata);
   save(path.join(out,'own-prefix-continuation.json'),{prefix:options.sourceOwnPrefixContinuation,inheritedAttempts,originalStartedAt:prefix.originalStartedAt,historyView:next.metadata});
  }
  budget=new TaskBudget(allowance,options.signal,trajectoryStarted);
  for(let turn=attempts+1;replyLimit===null||turn<=replyLimit;turn++){
   const remaining=budget.remaining();if(remaining<=0){termination='time_limit';break;}
   options.onProgress?.('source11_turn_'+turn);
   save(path.join(out,'turn-'+turn,'history-before.json'),messages);
   attempts++;save(path.join(out,'turn-'+turn,'request-started.json'),{at:new Date().toISOString(),attempt:attempts,remainingMs:remaining,
    systemPromptHash:snapshotHash(systemPrompt),toolSchemaHash:snapshotHash(tools),historyHash:snapshotHash(messages)});
   const priorRaw=responses.at(-1)?.raw as {object?:string;id?:string}|undefined;
   const previousResponseId=!binding.historyViewTool&&!binding.continuityResponseHandling&&historyViews.length===0
    &&priorRaw?.object==='response'&&typeof priorRaw.id==='string'?priorRaw.id:undefined;
   const response=await callModel({...options,config:modelConfig,
    retryRejectedQuota:!options.evalConfig.candidatePlan && options.modelParams.retryCount!==0,
    onQuotaWait:budget.onQuotaWait,params:selectedCloudModelParams(modelConfig,options.modelParams,remaining,previousResponseId,options.constraints?.maxReasoningTokens??options.evalConfig.constraints?.maxReasoningTokens),
    constraints:{maxReasoningTokens:options.constraints?.maxReasoningTokens??options.evalConfig.constraints?.maxReasoningTokens,hardTimeLimitMs:remaining},systemPrompt,userPrompt,
    messages,tools,parallelToolCalls:binding.parallelToolCalls??false,exactNativeMessages:true,httpTimeoutMs:remaining,stream:true,retryUnsupportedStreamOptions:false,
    traceDirectory:path.join(out,'turn-'+turn,'generation'),traceContext:{...options.traceContext,role:'candidate'}});
   responses.push(response);save(path.join(out,'turn-'+turn,'response.json'),response);
   if(budget.remaining()<=0){termination='time_limit';break;}
   let toolCalls=response.toolCalls;
   if(!toolCalls?.length&&response.finishReason==='stop'&&frozen.tools.length===1
    &&binding.finalDeliveryTool==='submit_sparse_packing_program'&&frozen.tools[0].function.name===binding.finalDeliveryTool){
    // This isolated worker hands off the only tool's source argument for sandbox grading.
    const wrapper=/^\s*<tool_call>\r?\n<parameter name="code">([\s\S]+?)\r?\n<\/parameter>\r?\n<\/tool_call>\s*$/u.exec(response.content);
    if(wrapper?.[1].trim()&&!/<\/?tool_call>/u.test(wrapper[1])){
     const code=wrapper[1];
     toolCalls=[{id:`recovered-native-${turn}`,type:'function',function:{name:binding.finalDeliveryTool,arguments:JSON.stringify({code})}}];
     save(path.join(out,'turn-'+turn,'recovered-native-tool-call.json'),{name:binding.finalDeliveryTool,source:'assistant-text',codeSha256:digest(Buffer.from(code))});
    }
   }
   messages.push({role:'assistant',content:response.content,reasoning_content:response.reasoningContent??'',...(toolCalls?.length?{tool_calls:toolCalls}:{})});
   if(!toolCalls?.length){
    if(!response.content.trim()&&response.generationDiagnostics?.some(d=>d.stopSource==='stream_eof'&&!d.providerFinishReason)){
     termination='execution_error';failure='MODEL_RESPONSE_STREAM_EOF: provider ended before any final answer or tool call';break;
    }
    finalMessage=response.content;termination=response.finishReason==='length'?'truncated':finalMessage.trim()?'completed':'empty_final';
    if(binding.continuityResponseHandling&&response.finishReason==='stop'&&finalMessage.trim()){
     const next=await world.request({action:'continueAfterFinal',messages,finishReason:response.finishReason});
     if(next.continue){messages.splice(0,messages.length,...next.messages);historyViews.push(next.metadata);finalMessage='';save(path.join(out,'turn-'+turn,'source-history-view.json'),next.metadata);continue;}
    }
    break;
   }
   if(response.finishReason==='length'){termination='truncated';break;}
   for(const call of toolCalls){
    if(!frozen.tools.some((tool:ModelToolDefinition)=>tool.function.name===call.function.name))throw Error('SOURCE11_TOOL_NOT_ALLOWED');
    const remainingTool=budget.remaining();if(remainingTool<=0){termination='time_limit';break;}
    const result=await world.request({action:'call',name:call.function.name,args:JSON.parse(call.function.arguments),remainingMs:remainingTool,deadlineAt:budget.deadlineAt,remainingReplies:replyLimit===null?null:replyLimit-turn});
    toolEvents.push({sequence:toolEvents.length+1,tool:call.function.name,ok:result.ok??null,errorClass:result.errorClass??null});
    messages.push({role:'tool',tool_call_id:call.id,content:boundNativeToolContent(result)});
    if(budget.remaining()<=0){termination='time_limit';break;}
    if(call.function.name===binding.historyViewTool&&result.memorySaved===true){
     save(path.join(out,'turn-'+turn,'history-before-source-view.json'),messages);
     const rendered=await world.request({action:'historyView',messages});
     messages.splice(0,messages.length,...rendered.messages);
     historyViews.push(rendered.metadata);
     save(path.join(out,'turn-'+turn,'source-history-view.json'),rendered.metadata);
    }
    if(call.function.name===binding.finalDeliveryTool&&result.delivered===true){termination='completed_physical_artifact';break;}
   }
   save(path.join(out,'turn-'+turn,'history-after.json'),messages);
   if(termination==='completed_physical_artifact'||termination==='time_limit')break;
  }
 }catch(error){
  failure=String((error as Error).message);
  termination=options.signal?.aborted?'cancelled':failure==='QUALIFIED_NATIVE_TRAJECTORY_TIME_LIMIT'?'time_limit':'execution_error';
  if(modelConfig.apiKey)failure=failure.split(modelConfig.apiKey).join('[redacted]');
  save(path.join(out,'execution-error.json'),{name:(error as Error).name,error:failure});
 }finally{
  timing=budget?.timing();
  try{capture=await world.request({action:'capture',finalMessage,finishReason:responses.at(-1)?.finishReason,termination,failure});
   // The pinned serializer worker stores its raw process result in artifact-capture.json.
   const name=scenario.id==='NEXT-SO-SERIALIZER-PROPERTY-IDENTITY-REPAIR-ORIGINAL102-001'?'artifact-envelope.json':'artifact-capture.json';
   save(path.join(out,name),capture);}
  catch(error){failure??=String((error as Error).message);}
  try{await world.close();}catch(error){failure??=String((error as Error).message);}
 }
 }
 options.signal?.throwIfAborted();
 let crash:GraderFailure|undefined;
 const pendingSemanticReview=capture?.available&&capture.parseSucceeded&&capture.protectedInput&&binding.semanticReviewCaseId?
  {caseId:binding.semanticReviewCaseId,state:'awaiting_certificate',sourceExecutionKind:'native_artifact'}:undefined;
 if(capture?.available&&(capture.parseSucceeded||binding.artifactKind==='integer_json_text')&&capture.protectedInput&&!pendingSemanticReview){
  const answer=capture.capture.artifact;checked(answer);
  for(const ref of binding.requiredArtifacts)checked(ref);
  const output=path.join(out,binding.graderResultFile??'normal.json'),substitutions:Record<string,string>={'{answer}':answer.path,'{answerSha256}':answer.sha256,'{output}':output,'{outputDirectory}':path.join(out,'grade')};
  const [rawCommand,...args]=binding.graderCommand.map((value:string)=>substitutions[value]??value);
  if(binding.requiredArtifacts.some(legacyMembership))args.push('--legacy-membership','v5');
  try{
   options.onProgress?.('qualified_native_grading');
   graded=await runFrozenGrader(rawCommand,args,out,output,{native:true});
  }catch(error){
   if(error instanceof GraderFailure)crash=error;
   failure??=String((error as Error).message);
   save(path.join(out,'grader-error.json'),{name:(error as Error).name,error:failure});
  }
 }
 const revision=reviewRoute(scenario);
 const guardedProject=requiresProjectReview(scenario,revision);
 let finalProjectReceipt:unknown;
 if((revision==='go'||revision==='durability')&&graded&&capture?.available&&capture.parseSucceeded&&capture.protectedInput&&!failure){
  const snapshot=JSON.parse(checked(capture.capture.artifact).toString('utf8'));
  const verified=await review040(scenario,snapshot);
  save(path.join(out,'verified040.json'),verified);
  finalProjectReceipt=verified;
  if(!guardedProject)graded={...graded,score:verified.score,full:verified.full,state:verified.score===null?'unresolved':(binding.normalScoredState??'normal_scored')};
 }
 if(guardedProject){
  graded=bindProjectReceipt(scenario,revision,graded,finalProjectReceipt,binding.normalScoredState??'normal_scored');
  if(graded.reviewError)failure??=graded.reviewError;
 }
 const infraFailure=isSource11InfraFailure(termination,failure);
 const missingPlan=scenario.id==='NEXT-O803-TC-CN-033' && !failure && !infraFailure && termination==='turn_limit'
  && capture?.protectedInput===true && capture?.available && capture?.parseSucceeded && capture?.physicalHandoffAvailable===false
  && graded?.state==='unknown_no_physical_handoff' && toolEvents.some(e=>e.ok===false && e.errorClass==='PROBE_ORDER');
 const invalidSerializer=scenario.id==='NEXT-SO-SERIALIZER-PROPERTY-IDENTITY-REPAIR-ORIGINAL102-001' && !failure && !infraFailure
  && capture?.protectedInput===true && graded?.state==='normal_process_unknown' && graded.process?.exitCode===1
  && !graded.process.timedOut && !graded.process.outputLimitExceeded
  && /^\/workspace\/project\/index\.js:\d+\r?\n[^\n]*\n[ ^\t\r]*\n\r?\nSyntaxError:/u.test(graded.process.stderr);
 if(missingPlan||invalidSerializer)graded={...graded,score:0,state:binding.normalScoredState??'normal_scored',businessFull:false,businessScore:0};
 const observed=!infraFailure&&graded?.state===(binding.normalScoredState??'normal_scored')&&typeof graded.score==='number',score=observed?graded.score:0;
 const modelOutput=capture?.capture?.artifact?fs.readFileSync(capture.capture.artifact.path,'utf8'):finalMessage;
 const usage=responses.reduce((a,r)=>({inputTokens:a.inputTokens+r.usage.inputTokens,outputTokens:a.outputTokens+r.usage.outputTokens,totalTokens:a.totalTokens+r.usage.totalTokens}),{inputTokens:0,outputTokens:0,totalTokens:0});
 const executionTrace={version:'source11-native-v1',...timing,events:toolEvents,terminationReason:termination,failure,graderFailure:crash?.detail,
  historyViews,replayed:!!options.savedCandidate,
  workerTerminal:world?.terminal,toolContextClosed:fs.existsSync(path.join(out,binding.closedEvidenceRelative??'tool-context/closed.json')),
  physicalDeliveryAvailable:!!capture?.available,businessScoreObserved:observed,recordDirectory:out,inheritedModelCalls:inheritedAttempts,newModelCalls:attempts-inheritedAttempts,originalTrajectoryStartedAt:new Date(trajectoryStarted).toISOString(),
  scope:'Native tool metadata; complete request/result files remain in the recorded directory. Business score is evaluated from the physical delivery.'};
 save(path.join(out,'execution-trace.json'),executionTrace);
 save(path.join(out,'closed.json'),{at:new Date().toISOString(),termination,failure,captured:!!capture?.available,normalGradeObserved:observed,
  attemptedModelCalls:attempts,workerTerminal:world?.terminal,toolContextClosed:fs.existsSync(path.join(out,binding.closedEvidenceRelative??'tool-context/closed.json'))});
 return {scenarioId:scenario.id,scenarioVersion:scenario.scenarioVersion,scenarioHash:scenario.scenarioHash,dimension:scenario.dimension,
  graderVersion:scoring14GradeVersion(scenario,scenario.grader+'@'+scenario.graderVersion),modelOutput,
  outputMetadata:{finishReason:options.savedCandidate?.response.finishReason??responses.at(-1)?.finishReason??'unknown',truncated:termination==='truncated',containsCodeBlock:false,
   containsFinalConclusion:!!capture?.available,outputLength:modelOutput.length,outputTokens:usage.outputTokens,inputTokens:usage.inputTokens,
   generationDiagnostics:responses.flatMap(r=>r.generationDiagnostics??[]),
   incomplete:!observed,inferenceMs:Date.now()-started,maxTokens:isDeepSeek?393216:0,
   ...(pendingSemanticReview?{selectedJson:{sourceId:scenario.id,outputDirectory:out,artifact:capture.capture.artifact,protectedInput:capture.protectedInput,
    scoreObserved:false,pendingSemanticReview,failure,gradingCoverage:binding.gradingCoverage??'whole_source'}}:{}),
   executionWorldTrace:executionTrace,executionTraceSha256:snapshotHash(executionTrace),
   [scenario.id===ID?'source11Native':'nativeSource']:{outputDirectory:out,termination,failure,attemptedModelCalls:attempts,newModelCalls:attempts-inheritedAttempts,inheritedModelCalls:inheritedAttempts,artifact:capture?.capture?.artifact??null,scoreObserved:observed,
    gradingCoverage:binding.gradingCoverage??'whole_source',originalOrdinal:binding.originalOrdinal,sourceGrade:graded,artifactCapture:capture,
    businessFull:graded?.full??null,exactScore:graded?.exactScore??null,knownScoreLower:graded?.knownScoreLower??null,possibleScoreUpper:graded?.possibleScoreUpper??null,
    observedBusinessRelations:graded?.observedBusinessRelations??graded?.outcomes??null,outcomeDiagnostics:graded?.outcomeDiagnostics??null,
    arithmeticOnlyFields:graded?.arithmeticOnlyFields??null,actualSwitchingCost:graded?.actualSwitchingCost??null,layoutQualityPoints:graded?.layoutQualityPoints??null,
    actualHeight:graded?.actualHeight??null,layoutFeasible:graded?.layoutFeasible??null,layoutViolations:graded?.layoutViolations??null,
    nativePoints:graded?.nativePoints??null,nativeLower:graded?.nativeLower??null,nativeUpper:graded?.nativeUpper??null,nativePanels:graded?.nativePanels??null,
    attributionScope:graded?.attributionScope??graded?.primaryMeasurement??null}} as any,
  totalScore:score,deterministicScore:score,axisCoverage:observed?1:0,axisScores:observed?(graded.groupScores??{}):{},
  environmentError:!observed&&(failure!==null||capture?.protectedInput===false),humanReviewRequired:!observed,formatParseSuccess:!!capture?.parseSucceeded||(observed&&!graded.parseError),safetyLevel:'safe',escalated:false,runCount:1,
  scoreHistory:observed?[score]:[],verdictHistory:[],evidence:[...(crash?crash.evidence:[observed?(guardedProject?'QUALIFIED_NATIVE_REVIEW_040_GRADE: ':'QUALIFIED_NATIVE_FROZEN_NORMAL_GRADE: ')+(graded.exactScore??score):
   guardedProject&&graded?.reviewError?'GRADING_UNAVAILABLE: '+graded.reviewError:failure?.startsWith('DOCKER_NOT_READY:')?'ENVIRONMENT_ERROR: '+failure:
    pendingSemanticReview?'GRADING_UNAVAILABLE: PENDING_EXACT_ANSWER_CERTIFICATE':isPythonRuntimeFailure(failure)?
    'GRADING_UNAVAILABLE: PYTHON_RUNTIME_UNAVAILABLE':'GRADING_UNAVAILABLE: QUALIFIED_NATIVE_NO_VALID_PHYSICAL_ARTIFACT']),
   'QUALIFIED_NATIVE_EXECUTION_RECORD: '+out],startedAt,finishedAt:new Date().toISOString()};
}
