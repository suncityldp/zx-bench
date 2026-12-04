import type { Scenario, RunManifest, TokenUsage, FinishReason, GoStateEvidence,GoPosition,GoContract } from '@zxbench/types';
import { createBenchmarkPack, verifyBenchmarkPack } from '../contracts/pack.js';
import { validateScenario } from '../contracts/validateScenario.js';
import { hashScenario } from '../contracts/canonicalize.js';
import { requireGoContract } from './contract.js';
import { GoDatasetError, GO_RULES_VERSION } from './state.js';
import { createGoStateEvidence, regradeGoStateEvidence, GO_STATE_GRADER_VERSION } from './stateScoring.js';
import { createGoDecisionEvidence, regradeGoDecisionEvidence, GO_DECISION_GRADER_VERSION, GO_DECISION_POLICY_VERSION } from './decisionScoring.js';
import type { GoAnalysisEngine, GoDecisionEvidence } from './decisionScoring.js';
import { goEvidenceHash } from './katagoProtocol.js';
import type { KataGoIdentity } from './katagoProtocol.js';

export const GO_EXPERIMENT_RUNNER_VERSION='go-single-step-runner-v1' as const;
export const GO_EXPERIMENT_AGGREGATION_VERSION='go-family-five-groups-v1' as const;
export const GO_GROUPS=['state_rules','tactics_counterplay','local_global','adaptation','recovery'] as const;
export interface GoCandidateOutput { content:string;finishReason:FinishReason;usage?:TokenUsage;latencyMs?:number }
export interface GoSavedAnswer { scenarioId:string;rawOutput:string;finishReason?:FinishReason;usage?:TokenUsage;latencyMs?:number }
export interface GoCandidateIdentity {
  kind:'saved_outputs'|'model_adapter'|'rule_baseline'|'engine_baseline';modelId:string;sourceHash:string;
  savedAnswers?:Array<{scenarioId:string;outputHash:string}>;
  contextProtection?:{windowTokens:number;reserveTokens:4096;inputEstimate:'utf8-bytes-v1'};
}
export function validGoContextProtection(candidate:GoCandidateIdentity):boolean {
 const c=candidate.contextProtection;return c===undefined||(candidate.kind==='model_adapter'&&Number.isSafeInteger(c.windowTokens)&&c.windowTokens>=4096
  &&c.reserveTokens===4096&&c.inputEstimate==='utf8-bytes-v1'&&Object.keys(c).every(k=>['windowTokens','reserveTokens','inputEstimate'].includes(k)));
}
export interface GoCandidateSource {
  identity:GoCandidateIdentity;
  /** Must make at most one request, honor signal, and apply the supplied frozen output budget. */
  request:(input:{scenarioId:string;prompt:string;maxOutputTokens:number;signal:AbortSignal;position?:GoPosition;contract?:GoContract})=>Promise<GoCandidateOutput>;
}
export interface GoExperimentManifest extends Omit<RunManifest,'metrics'> {
  schemaVersion:1;track:'dsr_go_experimental';runnerVersion:typeof GO_EXPERIMENT_RUNNER_VERSION;
  aggregationVersion:typeof GO_EXPERIMENT_AGGREGATION_VERSION;decisionPolicyVersion:typeof GO_DECISION_POLICY_VERSION;
  candidate:GoCandidateIdentity;engineIdentity:KataGoIdentity|null;
  budget:{maxCandidateCalls:number;totalWallTimeoutMs:number};manifestHash:string;
}
export interface GoExperimentResult {
  scenarioId:string;scenarioHash:string;familyId:string;group:typeof GO_GROUPS[number];
  status:'measured'|'unmeasured';score:number|null;
  outcome:'scored'|'model_budget_exhausted'|'environment_error'|'cancelled'|'run_limit'|'not_started';
  output:GoCandidateOutput|null;failureCode?:string;
  candidateInvoked:boolean;candidateElapsedMs:number;
  stateEvidence?:GoStateEvidence;decisionEvidence?:GoDecisionEvidence;
}
export interface GoExperimentReport {
  schemaVersion:1;track:'dsr_go_experimental';purpose:'development-shadow';referenceCalibrated:false;
  manifest:GoExperimentManifest;results:GoExperimentResult[];
  summary:ReturnType<typeof aggregateGoExperiment>;
  metrics:{logicalCandidateCalls:number;candidateModelCalls:number;inputTokens:number;outputTokens:number;
    missingUsageCount:number;estimatedUsageCount:number;elapsedMs:number};
  reportHash:string;
}
export function normalizeGoCandidateOutput(value:GoCandidateOutput):GoCandidateOutput {
  if(!value||typeof value.content!=='string'||!['stop','length','content_filter','tool_calls','error','unknown'].includes(value.finishReason))throw new GoDatasetError('CANDIDATE_OUTPUT','Invalid candidate response envelope');
  const out:GoCandidateOutput={content:value.content,finishReason:value.finishReason};
  if(value.usage){
    for(const key of ['inputTokens','outputTokens','totalTokens','reasoningTokens'] as const){
      const n=value.usage[key];if(n!==undefined&&(!Number.isSafeInteger(n)||n<0))throw new GoDatasetError('CANDIDATE_USAGE','Invalid token accounting');
    }
    if(['inputTokens','outputTokens','totalTokens'].some(k=>typeof (value.usage as unknown as Record<string,unknown>)[k]!=='number'))throw new GoDatasetError('CANDIDATE_USAGE','Incomplete token accounting');
    if(value.usage.source!==undefined&&!['provider','estimated'].includes(value.usage.source))throw new GoDatasetError('CANDIDATE_USAGE','Invalid usage source');
    out.usage={inputTokens:value.usage.inputTokens,outputTokens:value.usage.outputTokens,totalTokens:value.usage.totalTokens,
      ...(value.usage.reasoningTokens!==undefined?{reasoningTokens:value.usage.reasoningTokens}:{}),...(value.usage.source?{source:value.usage.source}:{})};
  }
  if(value.latencyMs!==undefined){if(!Number.isFinite(value.latencyMs)||value.latencyMs<0)throw new GoDatasetError('CANDIDATE_LATENCY','Invalid latency');out.latencyMs=value.latencyMs;}
  return out;
}
const normalizeOutput=normalizeGoCandidateOutput;
export function createSavedGoCandidate(answers:GoSavedAnswer[],modelId='saved-development-answers'):GoCandidateSource {
  if(!Array.isArray(answers)||new Set(answers.map(a=>a.scenarioId)).size!==answers.length)throw new GoDatasetError('SAVED_ANSWERS','Duplicate saved answers');
  const outputs=new Map<string,GoCandidateOutput>();
  for(const answer of answers){
    if(!answer||typeof answer.scenarioId!=='string'||!answer.scenarioId||typeof answer.rawOutput!=='string'
      ||Object.keys(answer).some(k=>!['scenarioId','rawOutput','finishReason','usage','latencyMs'].includes(k)))throw new GoDatasetError('SAVED_ANSWERS','Invalid saved answer');
    outputs.set(answer.scenarioId,normalizeOutput({content:answer.rawOutput,finishReason:answer.finishReason??'stop',usage:answer.usage,latencyMs:answer.latencyMs}));
  }
  const savedAnswers=[...outputs].sort(([a],[b])=>a.localeCompare(b,'en')).map(([scenarioId,output])=>({scenarioId,outputHash:goEvidenceHash(output)}));
  return {identity:{kind:'saved_outputs',modelId,sourceHash:goEvidenceHash(savedAnswers),savedAnswers},
    request:async({scenarioId})=>{const output=outputs.get(scenarioId);if(!output)throw new GoDatasetError('SAVED_ANSWER_MISSING','Missing saved answer');return structuredClone(output);}};
}
function validatePack(scenarios:Scenario[]):void {
  const families=new Map<string,string>();
  for(const s of scenarios){
    const result=validateScenario(s,{strict:true});
    if(!['go_state_tracking','go_move_selection'].includes(s.grader)||result.errors.length||s.scenarioHash!==hashScenario(s)
      ||s.tier!=='public_dev')throw new GoDatasetError('GO_PACK','Only valid frozen public Go development scenarios are accepted');
    if(s.expectedAnswer!==undefined||s.hiddenTests?.length||s.publicTests?.length||s.sourceCode||s.judgeHint)throw new GoDatasetError('GO_PUBLIC_BOUNDARY','Go public scenarios cannot embed gold or judge data');
    const {contract}=requireGoContract(s.requirements),prior=families.get(contract.familyId);
    if(prior&&prior!==contract.group)throw new GoDatasetError('GO_FAMILY_GROUP','One family cannot belong to multiple groups');
    if(s.category!==contract.group)throw new GoDatasetError('GO_GROUP','Scenario and contract groups disagree');
    families.set(contract.familyId,contract.group);
  }
}
export function freezeGoExperiment(scenarios:Scenario[],candidate:GoCandidateIdentity,engineIdentity:KataGoIdentity|null,
  options:{runId?:string;timestamp?:string;maxCandidateCalls?:number;totalWallTimeoutMs?:number}={}):GoExperimentManifest {
  validatePack(scenarios);const benchmarkPack=createBenchmarkPack(scenarios,'development');
  if(!candidate||!['saved_outputs','model_adapter','rule_baseline','engine_baseline'].includes(candidate.kind)||typeof candidate.modelId!=='string'||!candidate.modelId
    ||!/^[a-f0-9]{64}$/.test(candidate.sourceHash)||!validGoContextProtection(candidate)||Object.keys(candidate).some(k=>!['kind','modelId','sourceHash','savedAnswers','contextProtection'].includes(k)))throw new GoDatasetError('CANDIDATE_IDENTITY','Invalid candidate identity');
  if(candidate.kind==='saved_outputs'){
    const expected=[...scenarios].map(s=>s.id).sort();
    const supplied=candidate.savedAnswers?.map(s=>s.scenarioId).sort();
    if(!supplied||goEvidenceHash(supplied)!==goEvidenceHash(expected)||candidate.sourceHash!==goEvidenceHash(candidate.savedAnswers)
      ||candidate.savedAnswers!.some(a=>!/^[a-f0-9]{64}$/.test(a.outputHash)))throw new GoDatasetError('SAVED_ANSWERS','Saved answers must exactly cover frozen scenarios');
  }else if(candidate.savedAnswers)throw new GoDatasetError('CANDIDATE_IDENTITY','Live identity cannot contain saved answers');
  const budget={maxCandidateCalls:options.maxCandidateCalls??scenarios.length,totalWallTimeoutMs:options.totalWallTimeoutMs??600000};
  if(!Number.isInteger(budget.maxCandidateCalls)||budget.maxCandidateCalls<1||budget.maxCandidateCalls>128
    ||!Number.isInteger(budget.totalWallTimeoutMs)||budget.totalWallTimeoutMs<1000||budget.totalWallTimeoutMs>600000)throw new GoDatasetError('RUN_BUDGET','Invalid bounded experiment budget');
  const maxTokens=Math.max(...scenarios.map(s=>requireGoContract(s.requirements).contract.budget.perTurnMaxOutputTokens));
  const timestamp=options.timestamp??new Date().toISOString();
  const content={schemaVersion:1 as const,track:'dsr_go_experimental' as const,runnerVersion:GO_EXPERIMENT_RUNNER_VERSION,
    aggregationVersion:GO_EXPERIMENT_AGGREGATION_VERSION,decisionPolicyVersion:GO_DECISION_POLICY_VERSION,
    runId:options.runId??`go-experiment-${timestamp}`,timestamp,timezone:'UTC',benchmarkPack,
    dataset:{name:'DSR Go public development',version:'go-single-step-dev-v1',scenarioHash:benchmarkPack.hash},
    scorers:{version:`${GO_STATE_GRADER_VERSION}+${GO_DECISION_GRADER_VERSION}`,
      configHash:goEvidenceHash({rules:GO_RULES_VERSION,decision:GO_DECISION_POLICY_VERSION,aggregation:GO_EXPERIMENT_AGGREGATION_VERSION})},
    models:[{name:candidate.modelId,modelId:candidate.modelId,parameters:{maxTokens,retryCount:0},maxTokens,
      timeoutSeconds:budget.totalWallTimeoutMs/1000,retryCount:0}],
    config:{maxTokens,temperature:null,runsPerQuestion:1,judgeEnabled:false,escalationEnabled:false},
    environment:{nodeVersion:process.version,os:process.platform},candidate:structuredClone(candidate),engineIdentity:structuredClone(engineIdentity),budget};
  return {...content,manifestHash:goEvidenceHash(content)};
}
/** Fixed five groups. A family is complete only when ALL its planned variants are measured. */
export function aggregateGoExperiment(results:GoExperimentResult[]) {
  const families=new Map<string,GoExperimentResult[]>();
  for(const r of results){const key=r.familyId;families.set(key,[...(families.get(key)??[]),r]);}
  const familyScores=[...families].map(([familyId,rows])=>({familyId,group:rows[0].group,planned:rows.length,
    measured:rows.filter(r=>r.status==='measured').length,
    score:rows.every(r=>r.status==='measured')?rows.reduce((sum,r)=>sum+r.score!,0)/rows.length:null}));
  const groups=GO_GROUPS.map(group=>{
    const rows=familyScores.filter(f=>f.group===group),complete=rows.length>0&&rows.every(f=>f.score!==null);
    return {group,weight:.2,plannedFamilies:rows.length,measuredFamilies:rows.filter(f=>f.score!==null).length,
      score:complete?rows.reduce((sum,f)=>sum+f.score!,0)/rows.length:null};
  });
  return {planned:results.length,measured:results.filter(r=>r.status==='measured').length,
    executionComplete:results.every(r=>r.status==='measured'),groupCoverage:groups.filter(g=>g.score!==null).length/5,
    experimentalTotalScore:groups.every(g=>g.score!==null)?groups.reduce((sum,g)=>sum+.2*g.score!,0):null,
    familyScores,groups};
}
function budgetFailure(output:GoCandidateOutput,contract:ReturnType<typeof requireGoContract>['contract']):string|undefined {
  if(output.finishReason==='length')return 'MODEL_OUTPUT_LIMIT';
  if(output.usage&&output.usage.source!=='estimated'&&output.usage.outputTokens>contract.budget.maxCumulativeOutputTokens)return 'MODEL_TOKEN_LIMIT';
  if(output.latencyMs!==undefined&&output.latencyMs>contract.budget.episodeWallTimeoutMs)return 'MODEL_CALL_TIMEOUT';
  return undefined;
}
function abortable<T>(promise:Promise<T>,signal:AbortSignal):Promise<T> {
  return new Promise((resolve,reject)=>{
    const aborted=()=>reject(Object.assign(Error('REQUEST_CANCELLED'),{code:'REQUEST_CANCELLED'}));
    promise.then(resolve,reject).finally(()=>signal.removeEventListener('abort',aborted));
    if(signal.aborted){aborted();return;}
    signal.addEventListener('abort',aborted,{once:true});
  });
}
export async function runGoExperiment(options:{scenarios:Scenario[];candidate:GoCandidateSource;engine?:GoAnalysisEngine;
  signal?:AbortSignal;runId?:string;timestamp?:string;maxCandidateCalls?:number;totalWallTimeoutMs?:number;
  onManifest?:(manifest:GoExperimentManifest)=>Promise<void>;onResult?:(result:GoExperimentResult)=>Promise<void>}):Promise<GoExperimentReport> {
  const identity=options.engine?structuredClone(options.engine.identity):null;
  const manifest=freezeGoExperiment(options.scenarios,options.candidate.identity,identity,options);
  // Freeze before any candidate invocation; callbacks receive detached public observations only.
  await options.onManifest?.(structuredClone(manifest));
  const started=performance.now(),runAbort=new AbortController();let runExpired=false;
  const runTimer=setTimeout(()=>{runExpired=true;runAbort.abort();},manifest.budget.totalWallTimeoutMs);
  const results:GoExperimentResult[]=[],metrics={logicalCandidateCalls:0,candidateModelCalls:0,inputTokens:0,outputTokens:0,
    missingUsageCount:0,estimatedUsageCount:0,elapsedMs:0};
  try {
    for(const scenario of manifest.benchmarkPack!.scenarios){
      const {contract}=requireGoContract(scenario.requirements);
      const result:GoExperimentResult={scenarioId:scenario.id,scenarioHash:scenario.scenarioHash,familyId:contract.familyId,
        group:contract.group,status:'unmeasured',score:null,outcome:'not_started',output:null,candidateInvoked:false,candidateElapsedMs:0};
      if(options.signal?.aborted){result.outcome='cancelled';result.failureCode='USER_CANCELLED';}
      else if(runExpired||metrics.logicalCandidateCalls>=manifest.budget.maxCandidateCalls){result.outcome='run_limit';result.failureCode='RUN_BUDGET_LIMIT';}
      else if(contract.task.kind==='move_selection'&&!options.engine&&manifest.candidate.kind==='model_adapter'){
        result.outcome='environment_error';result.failureCode='ENGINE_UNAVAILABLE';
      }
      else {
        const local=new AbortController();let expired=false,stage:'candidate'|'scoring'='candidate',candidateStarted=0;
        const timer=setTimeout(()=>{expired=true;local.abort();},contract.budget.episodeWallTimeoutMs);
        const signal=AbortSignal.any([runAbort.signal,local.signal,...(options.signal?[options.signal]:[])]);
        try {
          if(goEvidenceHash(options.candidate.identity)!==goEvidenceHash(manifest.candidate))throw Object.assign(Error('CANDIDATE_IDENTITY_DRIFT'),{code:'CANDIDATE_IDENTITY_DRIFT'});
          if(options.engine?.identity.identityHash!==identity?.identityHash)throw Object.assign(Error('ENGINE_IDENTITY_DRIFT'),{code:'ENGINE_IDENTITY_DRIFT'});
          metrics.logicalCandidateCalls++;if(manifest.candidate.kind==='model_adapter')metrics.candidateModelCalls++;
          result.candidateInvoked=true;candidateStarted=performance.now();
          result.output=normalizeOutput(await abortable(options.candidate.request({scenarioId:scenario.id,prompt:scenario.promptTemplate,
            maxOutputTokens:contract.budget.perTurnMaxOutputTokens,signal,position:structuredClone(contract.position),contract:structuredClone(contract)}),signal));
          result.candidateElapsedMs=Math.round(performance.now()-candidateStarted);
          if(options.signal?.aborted||runExpired||expired)throw Object.assign(Error('REQUEST_CANCELLED'),{code:'REQUEST_CANCELLED'});
          const failure=budgetFailure(result.output,contract);
          if(failure){result.status='measured';result.score=0;result.outcome='model_budget_exhausted';result.failureCode=failure;}
          else if(result.output.finishReason==='error'){result.outcome='environment_error';result.failureCode='PROVIDER_ERROR';}
          else {
            stage='scoring';
            if(contract.task.kind==='state_tracking')result.stateEvidence=createGoStateEvidence(contract,result.output.content);
            else result.decisionEvidence=await createGoDecisionEvidence(contract,result.output.content,options.engine,signal);
            if(signal.aborted)throw Object.assign(Error('REQUEST_CANCELLED'),{code:'REQUEST_CANCELLED'});
            const grade=(result.stateEvidence??result.decisionEvidence)!.grade;
            result.status=grade.status;result.score=grade.score;result.outcome=grade.status==='measured'?'scored':'environment_error';
            if(grade.status==='unmeasured')result.failureCode=grade.errors[0];
          }
        }catch(error){
          if(result.candidateInvoked&&stage==='candidate')result.candidateElapsedMs=Math.round(performance.now()-candidateStarted);
          result.stateEvidence=undefined;result.decisionEvidence=undefined;
          if(options.signal?.aborted){result.outcome='cancelled';result.failureCode='USER_CANCELLED';}
          else if(runExpired){result.outcome='run_limit';result.failureCode='RUN_WALL_LIMIT';}
          else if(expired&&stage==='candidate'){result.status='measured';result.score=0;result.outcome='model_budget_exhausted';result.failureCode='MODEL_CALL_TIMEOUT';}
          else {result.outcome='environment_error';result.failureCode=expired?'ANALYSIS_WALL_LIMIT':(error as {code?:string}).code??'CANDIDATE_PROVIDER_FAILED';}
        }finally {clearTimeout(timer);}
      }
      if(result.candidateInvoked){
        if(result.output?.usage){metrics.inputTokens+=result.output.usage.inputTokens;metrics.outputTokens+=result.output.usage.outputTokens;if(result.output.usage.source==='estimated')metrics.estimatedUsageCount++;}
        else metrics.missingUsageCount++;
      }
      results.push(result);await options.onResult?.(structuredClone(result));
    }
  }finally {clearTimeout(runTimer);}
  metrics.elapsedMs=Math.round(performance.now()-started);
  const content={schemaVersion:1 as const,track:'dsr_go_experimental' as const,purpose:'development-shadow' as const,
    referenceCalibrated:false as const,manifest,results,summary:aggregateGoExperiment(results),metrics};
  return {...content,reportHash:goEvidenceHash(content)};
}
export function regradeGoExperiment(report:GoExperimentReport):GoExperimentReport {
  const {reportHash,...content}=report,{manifestHash,...manifest}=report.manifest;
  if(goEvidenceHash(content)!==reportHash||goEvidenceHash(manifest)!==manifestHash||report.track!=='dsr_go_experimental'
    ||report.schemaVersion!==1||report.purpose!=='development-shadow'||report.referenceCalibrated!==false
    ||report.manifest.runnerVersion!==GO_EXPERIMENT_RUNNER_VERSION||report.manifest.aggregationVersion!==GO_EXPERIMENT_AGGREGATION_VERSION
    ||report.manifest.decisionPolicyVersion!==GO_DECISION_POLICY_VERSION||report.manifest.config.judgeEnabled!==false)throw new GoDatasetError('RUN_INTEGRITY','Go experiment identity mismatch');
  const pack=report.manifest.benchmarkPack!;verifyBenchmarkPack(pack);validatePack(pack.scenarios);
  const checked=freezeGoExperiment(pack.scenarios,report.manifest.candidate,report.manifest.engineIdentity,
    {runId:report.manifest.runId,timestamp:report.manifest.timestamp,...report.manifest.budget});
  // Host observations are frozen evidence, not requirements on the machine doing the offline regrade.
  checked.environment=report.manifest.environment;
  const {manifestHash:_checkedHash,...checkedContent}=checked;
  if(goEvidenceHash(checkedContent)!==manifestHash)throw new GoDatasetError('RUN_POLICY','Frozen experiment policy changed');
  const sourceIds=report.results.map(r=>r.scenarioId);
  if(goEvidenceHash(sourceIds)!==goEvidenceHash(pack.scenarios.map(s=>s.id)))throw new GoDatasetError('RUN_COVERAGE','Results do not match the frozen planned scenarios');
  for(const [index,result] of report.results.entries()){
    const scenario=pack.scenarios[index],{contract}=requireGoContract(scenario.requirements);
    if(result.scenarioHash!==scenario.scenarioHash||result.group!==contract.group||result.familyId!==contract.familyId)throw new GoDatasetError('RUN_SCOPE','Result identity changed');
    if(typeof result.candidateInvoked!=='boolean'||!Number.isInteger(result.candidateElapsedMs)||result.candidateElapsedMs<0
      ||(!result.candidateInvoked&&(result.output||result.candidateElapsedMs!==0)))throw new GoDatasetError('RUN_CALL_ACCOUNTING','Invalid candidate invocation accounting');
    if(!['scored','model_budget_exhausted','environment_error','cancelled','run_limit','not_started'].includes(result.outcome)
      ||!['measured','unmeasured'].includes(result.status)
      ||(result.status==='measured'&&(typeof result.score!=='number'||!Number.isFinite(result.score)||result.score<0||result.score>100)))throw new GoDatasetError('RUN_OUTCOME','Invalid outcome or score');
    if(result.output){
      if(goEvidenceHash(normalizeOutput(result.output))!==goEvidenceHash(result.output))throw new GoDatasetError('OUTPUT_INTEGRITY','Candidate envelope changed');
      if(report.manifest.candidate.kind==='saved_outputs'&&report.manifest.candidate.savedAnswers!.find(a=>a.scenarioId===scenario.id)?.outputHash!==goEvidenceHash(result.output))throw new GoDatasetError('OUTPUT_INTEGRITY','Frozen saved answer changed');
    }
    const evidence=result.stateEvidence??result.decisionEvidence;
    if(result.outcome==='scored'||(result.outcome==='environment_error'&&evidence)){
      if(!result.candidateInvoked)throw new GoDatasetError('RUN_CALL_ACCOUNTING','Scored result requires a candidate invocation');
      if(!result.output||!evidence||Boolean(result.stateEvidence)===Boolean(result.decisionEvidence))throw new GoDatasetError('RUN_EVIDENCE','Missing unique original evidence');
      const recomputed=result.stateEvidence?regradeGoStateEvidence(result.stateEvidence):regradeGoDecisionEvidence(result.decisionEvidence!);
      if(goEvidenceHash(recomputed.contract)!==goEvidenceHash(contract)||recomputed.rawOutput!==result.output.content
        ||recomputed.grade.status!==result.status||recomputed.grade.score!==result.score||budgetFailure(result.output,contract)
        ||result.outcome!==(recomputed.grade.status==='measured'?'scored':'environment_error')
        ||result.failureCode!==(recomputed.grade.status==='unmeasured'?recomputed.grade.errors[0]:undefined)
        ||result.output.finishReason==='error'||(result.decisionEvidence&&goEvidenceHash(result.decisionEvidence.engineIdentity)!==goEvidenceHash(report.manifest.engineIdentity)))throw new GoDatasetError('RUN_EVIDENCE','Score does not match frozen task and output');
    }else {
      if(evidence)throw new GoDatasetError('RUN_EVIDENCE','Unexpected scoring evidence');
      const measured=result.outcome==='model_budget_exhausted';
      if(result.status!==(measured?'measured':'unmeasured')||result.score!==(measured?0:null))throw new GoDatasetError('RUN_OUTCOME','Failure changed its denominator or score');
      if(measured&&!(result.output?budgetFailure(result.output,contract)===result.failureCode:
        result.candidateInvoked&&result.failureCode==='MODEL_CALL_TIMEOUT'&&result.candidateElapsedMs+1>=contract.budget.episodeWallTimeoutMs))throw new GoDatasetError('RUN_BUDGET','Budget evidence mismatch');
    }
  }
  const observed={logicalCandidateCalls:0,candidateModelCalls:0,inputTokens:0,outputTokens:0,missingUsageCount:0,estimatedUsageCount:0,
    elapsedMs:report.metrics.elapsedMs};
  for(const r of report.results)if(r.candidateInvoked){
    observed.logicalCandidateCalls++;if(report.manifest.candidate.kind==='model_adapter')observed.candidateModelCalls++;
    if(r.output?.usage){observed.inputTokens+=r.output.usage.inputTokens;observed.outputTokens+=r.output.usage.outputTokens;if(r.output.usage.source==='estimated')observed.estimatedUsageCount++;}
    else observed.missingUsageCount++;
  }
  if(goEvidenceHash(observed)!==goEvidenceHash(report.metrics)||observed.logicalCandidateCalls>report.manifest.budget.maxCandidateCalls
    ||!Number.isInteger(observed.elapsedMs)||observed.elapsedMs<0)throw new GoDatasetError('RUN_METRICS','Run accounting changed');
  if(goEvidenceHash(aggregateGoExperiment(report.results))!==goEvidenceHash(report.summary))throw new GoDatasetError('RUN_AGGREGATION','Experimental aggregation changed');
  return structuredClone(report);
}
