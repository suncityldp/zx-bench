import { isDeepStrictEqual } from 'node:util';
import type { GoContract, GoPosition } from '@zxbench/types';
import { requireGoContract } from './contract.js';
import { GoState, GoDatasetError, GO_RULES_VERSION } from './state.js';
import { createGoDecisionScenario } from './decisionScenario.js';
import { createGoDecisionEvidence, regradeGoDecisionEvidence, GO_DECISION_POLICY_VERSION } from './decisionScoring.js';
import type { GoAnalysisEngine, GoDecisionEvidence } from './decisionScoring.js';
import { normalizeGoCandidateOutput,validGoContextProtection } from './experiment.js';
import type { GoCandidateSource, GoCandidateIdentity, GoCandidateOutput } from './experiment.js';
import { buildKataGoQuery, goEvidenceHash, verifyKataGoEvidence } from './katagoProtocol.js';
import type { KataGoIdentity, KataGoAnalysisEvidence, KataGoAnalysisOptions } from './katagoProtocol.js';

export const GO_EPISODE_VERSION='go-eight-turn-journal-v1' as const;
export interface GoEpisodeManifest {
  schemaVersion:1;track:'dsr_go_experimental';purpose:'development-shadow';referenceCalibrated:false;
  runnerVersion:typeof GO_EPISODE_VERSION;rulesVersion:typeof GO_RULES_VERSION;
  decisionPolicyVersion:typeof GO_DECISION_POLICY_VERSION;createdAt:string;
  contract:GoContract;candidate:GoCandidateIdentity;engineIdentity:KataGoIdentity|null;
  policy:{slots:8;passAllowed:false;opponent:'katago-order-zero';wallClock:'includes-downtime';
    uncertainCall:'unmeasured-no-retry';unknownUsage:'reserve-request-allowance';maxEngineCalls:56};
  manifestHash:string;
}
export type GoEpisodePayload=
  |{type:'manifest';manifest:GoEpisodeManifest}
  |{type:'call';turn:number;scenarioId:string;stateHash:string;maxOutputTokens:number}
  |{type:'output';turn:number;output:GoCandidateOutput;elapsedMs:number}
  |{type:'decision';turn:number;evidence:GoDecisionEvidence}
  |{type:'engine_call';turn:number;stage:'decision'|'opponent';ordinal:number;key:string;options:KataGoAnalysisOptions}
  |{type:'engine_output';turn:number;key:string;evidence:KataGoAnalysisEvidence}
  |{type:'opponent';turn:number;evidence:KataGoAnalysisEvidence;move:string}
  |{type:'action';turn:number;actor:'candidate'|'opponent';move:string;beforeHash:string;afterHash:string}
  |{type:'terminal';reason:'completed'|'model_failure'|'no_permitted_action'|'environment_error';code:string};
export interface GoEpisodeEvent { sequence:number;previousHash:string|null;elapsedMs:number;payload:GoEpisodePayload;eventHash:string }
export interface GoEpisodeSlot { turn:number;output?:GoCandidateOutput;decision?:GoDecisionEvidence;score:number|null;
  candidateMove?:string;opponentMove?:string;opponentEvidence?:KataGoAnalysisEvidence }
export interface GoEpisodeReport {
  schemaVersion:1;track:'dsr_go_experimental';referenceCalibrated:false;manifest:GoEpisodeManifest;
  events:GoEpisodeEvent[];status:'paused'|'measured'|'unmeasured';score:number|null;reason:string;
  slots:GoEpisodeSlot[];position:GoPosition;stateHash:string;
  metrics:{logicalCandidateCalls:number;candidateModelCalls:number;observedInputTokens:number;observedOutputTokens:number;
    chargedOutputTokens:number;missingUsageCount:number;estimatedUsageCount:number;engineCalls:number;elapsedMs:number};reportHash:string;
}
const fail=(code:string):never=>{throw new GoDatasetError(code,code);};
export const goEpisodeTurnId=(c:GoContract,turn:number)=>`DSR-GO-EPISODE-${c.familyId}-turn-${turn+1}`;
/** Derive one frozen A task from the actual current history, without resetting the episode budget. */
export function goEpisodeDecisionContract(contract:GoContract,position:GoPosition):GoContract {
  return {...structuredClone(contract),position:structuredClone(position),
    task:{kind:'move_selection',allowPass:false,maxModelTurns:1,legalityProbes:[]},
    budget:{...contract.budget,maxModelCalls:1,maxCumulativeOutputTokens:contract.budget.perTurnMaxOutputTokens}};
}
export function freezeGoEpisode(value:unknown,candidate:GoCandidateIdentity,engineIdentity:KataGoIdentity|null,
  createdAt=new Date().toISOString()):GoEpisodeManifest {
  const {contract}=requireGoContract({go:value});
  if(contract.task.kind!=='short_episode')fail('EPISODE_TASK');
  if(!Number.isFinite(Date.parse(createdAt))||new Date(createdAt).toISOString()!==createdAt)fail('EPISODE_TIMESTAMP');
  if(!candidate||!['saved_outputs','model_adapter','rule_baseline','engine_baseline'].includes(candidate.kind)||!candidate.modelId||typeof candidate.modelId!=='string'
    ||!/^[a-f0-9]{64}$/.test(candidate.sourceHash)||!validGoContextProtection(candidate)||Object.keys(candidate).some(k=>!['kind','modelId','sourceHash','savedAnswers','contextProtection'].includes(k)))fail('CANDIDATE_IDENTITY');
  if(candidate.kind==='saved_outputs'){
    const expected=Array.from({length:8},(_,turn)=>goEpisodeTurnId(contract,turn)).sort();
    const rows=candidate.savedAnswers;
    if(!rows||rows.length!==8||!isDeepStrictEqual(rows.map(r=>r.scenarioId).sort(),expected)
      ||rows.some(r=>Object.keys(r).some(k=>!['scenarioId','outputHash'].includes(k))||!/^[a-f0-9]{64}$/.test(r.outputHash))
      ||candidate.sourceHash!==goEvidenceHash(rows))fail('SAVED_ANSWERS');
  }else if(candidate.savedAnswers!==undefined)fail('CANDIDATE_IDENTITY');
  const content={schemaVersion:1 as const,track:'dsr_go_experimental' as const,purpose:'development-shadow' as const,referenceCalibrated:false as const,
    runnerVersion:GO_EPISODE_VERSION,rulesVersion:GO_RULES_VERSION,decisionPolicyVersion:GO_DECISION_POLICY_VERSION,createdAt,
    contract,candidate:structuredClone(candidate),engineIdentity:structuredClone(engineIdentity),
    policy:{slots:8 as const,passAllowed:false as const,opponent:'katago-order-zero' as const,wallClock:'includes-downtime' as const,
      uncertainCall:'unmeasured-no-retry' as const,unknownUsage:'reserve-request-allowance' as const,maxEngineCalls:56 as const}};
  return {...content,manifestHash:goEvidenceHash(content)};
}
function permitted(state:GoState):boolean {
  if(state.ended)return false;
  for(const x of 'ABCDEFGHJ')for(let y=1;y<=9;y++)if(state.analyze(`${x}${y}`).legal)return true;
  return false;
}
function exactUsage(output:GoCandidateOutput):boolean {return !!output.usage&&output.usage.source!=='estimated';}
interface Replay {
  manifest:GoEpisodeManifest;state:GoState;slots:GoEpisodeSlot[];turn:number;
  phase:'call'|'output'|'decision'|'candidate_action'|'opponent'|'opponent_action'|'done';
  terminal?:Extract<GoEpisodePayload,{type:'terminal'}>;failure?:string;pendingAllowance:number;
  enginePending?:Extract<GoEpisodePayload,{type:'engine_call'}>;
  searches:Map<string,{stage:'decision'|'opponent';evidence:KataGoAnalysisEvidence}>;
  metrics:GoEpisodeReport['metrics'];
}
const payloadKeys:Record<GoEpisodePayload['type'],string[]>={
  manifest:['type','manifest'],call:['type','turn','scenarioId','stateHash','maxOutputTokens'],
  output:['type','turn','output','elapsedMs'],decision:['type','turn','evidence'],
  engine_call:['type','turn','stage','ordinal','key','options'],engine_output:['type','turn','key','evidence'],
  opponent:['type','turn','evidence','move'],action:['type','turn','actor','move','beforeHash','afterHash'],
  terminal:['type','reason','code'],
};
function validateEventShape(event:GoEpisodeEvent):void {
  const p=event?.payload;
  if(!event||!p||!Object.hasOwn(payloadKeys,p.type)
    ||!isDeepStrictEqual(Object.keys(event).sort(),['sequence','previousHash','elapsedMs','payload','eventHash'].sort())
    ||!isDeepStrictEqual(Object.keys(p).sort(),[...payloadKeys[p.type]].sort())
    ||(p.type==='action'&&!['candidate','opponent'].includes(p.actor))
    ||(p.type==='engine_call'&&!['decision','opponent'].includes(p.stage)))fail('EPISODE_EVENT_SCHEMA');
}
/** Replay checks the transition order as well as hashes. Hashes alone do not prove a legal trajectory. */
function replay(events:GoEpisodeEvent[]):Replay {
  if(!events.length||events[0].payload.type!=='manifest')fail('EPISODE_MANIFEST_MISSING');
  const manifest=(events[0].payload as Extract<GoEpisodePayload,{type:'manifest'}>).manifest;
  if(!isDeepStrictEqual(freezeGoEpisode(manifest.contract,manifest.candidate,manifest.engineIdentity,manifest.createdAt),manifest))fail('EPISODE_MANIFEST_DRIFT');
  const r:Replay={manifest,state:new GoState(manifest.contract.position),slots:Array.from({length:8},(_,turn)=>({turn,score:null})),
    turn:0,phase:'call',pendingAllowance:0,searches:new Map(),
    metrics:{logicalCandidateCalls:0,candidateModelCalls:0,observedInputTokens:0,observedOutputTokens:0,chargedOutputTokens:0,
      missingUsageCount:0,estimatedUsageCount:0,engineCalls:0,elapsedMs:0}};
  let previousHash:string|null=null;
  for(const [sequence,event] of events.entries()){
    validateEventShape(event);
    const {eventHash,...body}=event;
    if(event.sequence!==sequence||event.previousHash!==previousHash||goEvidenceHash(body)!==eventHash
      ||!Number.isSafeInteger(event.elapsedMs)||event.elapsedMs<r.metrics.elapsedMs)fail('EPISODE_JOURNAL_INTEGRITY');
    previousHash=eventHash;r.metrics.elapsedMs=event.elapsedMs;
    const p=event.payload,c=manifest.contract;
    if(sequence===0)continue;
    if(r.terminal||p.type==='manifest')fail('EPISODE_TRANSITION');
    if('turn' in p&&(p.turn!==r.turn||r.turn>=8))fail('EPISODE_TURN');
    const slot=r.slots[r.turn];
    if(p.type==='call'){
      const allowance=Math.min(c.budget.perTurnMaxOutputTokens,c.budget.maxCumulativeOutputTokens-r.metrics.chargedOutputTokens);
      if(r.phase!=='call'||!permitted(r.state)||p.stateHash!==r.state.hash()||p.scenarioId!==goEpisodeTurnId(c,r.turn)
        ||p.maxOutputTokens!==allowance||allowance<1||event.elapsedMs>=c.budget.episodeWallTimeoutMs)fail('EPISODE_CALL_SCOPE');
      r.pendingAllowance=allowance;r.metrics.logicalCandidateCalls++;
      r.metrics.chargedOutputTokens+=allowance;
      if(manifest.candidate.kind==='model_adapter')r.metrics.candidateModelCalls++;
      r.phase='output';
    }else if(p.type==='output'){
      if(r.phase!=='output'||!isDeepStrictEqual(normalizeGoCandidateOutput(p.output),p.output)||!Number.isFinite(p.elapsedMs)||p.elapsedMs<0)fail('EPISODE_OUTPUT_SCOPE');
      if(manifest.candidate.kind==='saved_outputs'&&manifest.candidate.savedAnswers!.find(a=>a.scenarioId===goEpisodeTurnId(c,r.turn))!.outputHash!==goEvidenceHash(p.output))fail('SAVED_OUTPUT_DRIFT');
      slot.output=p.output;
      const used=p.output.usage;
      if(!used)r.metrics.missingUsageCount++;
      else {r.metrics.observedInputTokens+=used.inputTokens;r.metrics.observedOutputTokens+=used.outputTokens;if(used.source==='estimated')r.metrics.estimatedUsageCount++;}
      const charge=exactUsage(p.output)?used!.outputTokens:r.pendingAllowance;r.metrics.chargedOutputTokens+=charge-r.pendingAllowance;
      r.failure=p.output.finishReason==='length'?'MODEL_OUTPUT_LIMIT'
        :charge>r.pendingAllowance||r.metrics.chargedOutputTokens>c.budget.maxCumulativeOutputTokens?'MODEL_TOKEN_LIMIT'
        :event.elapsedMs>=c.budget.episodeWallTimeoutMs||p.elapsedMs>c.budget.episodeWallTimeoutMs?'MODEL_CALL_TIMEOUT'
        :p.output.finishReason==='error'?'CANDIDATE_PROVIDER_ERROR':undefined;
      r.phase='decision';
    }else if(p.type==='engine_call'){
      if(r.enginePending||r.phase!==p.stage||!manifest.engineIdentity||r.failure||r.searches.has(p.key)
        ||r.metrics.engineCalls>=manifest.policy.maxEngineCalls||p.options.allowPass!==false||p.options.includePolicy!==undefined
        ||p.ordinal!==[...r.searches.values()].filter(s=>s.stage===p.stage).length||p.ordinal>=(p.stage==='decision'?6:1)
        ||Object.keys(p.options).some(k=>!['maxVisits','allowPass','forcedMove'].includes(k))
        ||(p.stage==='opponent'&&(p.options.maxVisits!==c.analysis.opponentVisits||p.options.forcedMove!==undefined))
        ||(p.stage==='decision'&&![c.analysis.oracleVisits,c.analysis.confirmationVisits].includes(p.options.maxVisits)))fail('EPISODE_SEARCH_SCOPE');
      const {query,stateHash}=buildKataGoQuery(r.state.snapshot().position,p.options,'journal');
      const {id:_id,...request}=query;
      if(p.key!==goEvidenceHash({request,stateHash,ordinal:p.ordinal}))fail('EPISODE_SEARCH_KEY');
      r.enginePending=p;r.metrics.engineCalls++;
    }else if(p.type==='engine_output'){
      if(!r.enginePending||r.enginePending.key!==p.key||!manifest.engineIdentity)fail('EPISODE_SEARCH_SCOPE');
      verifyKataGoEvidence(p.evidence,manifest.engineIdentity!);
      const query=buildKataGoQuery(r.state.snapshot().position,r.enginePending!.options,p.evidence.request.id).query;
      if(!isDeepStrictEqual(query,p.evidence.request))fail('EPISODE_SEARCH_BINDING');
      r.searches.set(p.key,{stage:r.enginePending!.stage,evidence:p.evidence});r.enginePending=undefined;
    }else if(p.type==='decision'){
      if(r.phase!=='decision'||r.failure||!slot.output)fail('EPISODE_DECISION_SCOPE');
      regradeGoDecisionEvidence(p.evidence);
      const derived=goEpisodeDecisionContract(c,r.state.snapshot().position);
      if(!isDeepStrictEqual(derived,p.evidence.contract)||p.evidence.rawOutput!==slot.output!.content
        ||!isDeepStrictEqual(p.evidence.engineIdentity,manifest.engineIdentity))fail('EPISODE_DECISION_BINDING');
      const used=new Set(p.evidence.rounds.flatMap(round=>[round.search,round.reference,round.candidate].filter(Boolean).map(e=>e!.evidenceHash)));
      const saved=[...r.searches.values()].filter(s=>s.stage==='decision').map(s=>s.evidence.evidenceHash);
      if(saved.length!==used.size||saved.some(hash=>!used.has(hash))||(!p.evidence.failureCode&&r.enginePending))fail('EPISODE_SEARCH_COVERAGE');
      slot.decision=p.evidence;slot.score=p.evidence.grade.score;
      if(p.evidence.grade.status==='unmeasured')r.failure='REFERENCE_UNMEASURED';
      else if(!p.evidence.grade.protocolValid||!p.evidence.grade.legal||p.evidence.grade.errors.length)r.failure='MODEL_INVALID_ACTION';
      r.phase='candidate_action';
    }else if(p.type==='opponent'){
      if(r.phase!=='opponent'||!manifest.engineIdentity||!permitted(r.state))fail('EPISODE_OPPONENT_SCOPE');
      verifyKataGoEvidence(p.evidence,manifest.engineIdentity!);
      const expected=buildKataGoQuery(r.state.snapshot().position,{maxVisits:c.analysis.opponentVisits,allowPass:false},p.evidence.request.id).query;
      if(!isDeepStrictEqual(expected,p.evidence.request)||p.move!==p.evidence.response.moveInfos.find(m=>m.order===0)!.move)fail('EPISODE_OPPONENT_BINDING');
      const saved=[...r.searches.values()].filter(s=>s.stage==='opponent');
      if(r.enginePending||saved.length!==1||saved[0].evidence.evidenceHash!==p.evidence.evidenceHash)fail('EPISODE_SEARCH_COVERAGE');
      slot.opponentEvidence=p.evidence;r.phase='opponent_action';
    }else if(p.type==='action'){
      if(r.failure||r.enginePending||r.phase!==(p.actor==='candidate'?'candidate_action':'opponent_action')||p.beforeHash!==r.state.hash()
        ||p.move==='pass'||p.move!==(p.actor==='candidate'?slot.decision?.grade.parsed?.move:slot.opponentEvidence?.response.moveInfos.find(m=>m.order===0)!.move))fail('EPISODE_ACTION_SCOPE');
      r.state.play(p.move);
      if(p.afterHash!==r.state.hash())fail('EPISODE_ACTION_HASH');
      if(p.actor==='candidate'){slot.candidateMove=p.move;r.phase='opponent';}
      else {slot.opponentMove=p.move;r.turn++;r.searches.clear();r.phase=r.turn===8?'done':'call';}
    }else if(p.type==='terminal'){
      if(p.reason==='completed'){
        if(r.phase!=='done'||p.code!=='EIGHT_TURNS_COMPLETE')fail('EPISODE_TERMINAL_SCOPE');
      }else if(p.reason==='no_permitted_action'){
        if(!['call','opponent'].includes(r.phase)||permitted(r.state)||p.code!=='NO_PERMITTED_ACTION')fail('EPISODE_TERMINAL_SCOPE');
      }else if(p.reason==='model_failure'){
        const expected=r.failure&&r.failure!=='CANDIDATE_PROVIDER_ERROR'&&r.failure!=='REFERENCE_UNMEASURED'?r.failure
          :r.phase==='call'&&r.metrics.chargedOutputTokens>=c.budget.maxCumulativeOutputTokens?'MODEL_TOKEN_LIMIT'
          :r.phase==='call'&&event.elapsedMs>=c.budget.episodeWallTimeoutMs?'MODEL_EPISODE_TIMEOUT'
          :r.phase==='output'&&event.elapsedMs>=c.budget.episodeWallTimeoutMs?'MODEL_CALL_TIMEOUT':undefined;
        if(p.code!==expected)fail('EPISODE_TERMINAL_SCOPE');
      }else if(p.reason==='environment_error'){
        // Search/provider exceptions are recorded faults; they never become a measured model zero.
        if(!['ENGINE_UNAVAILABLE','ENGINE_ANALYSIS_FAILED','ENGINE_IDENTITY_DRIFT','CANDIDATE_IDENTITY_DRIFT',
          'CANDIDATE_PROVIDER_ERROR','CANDIDATE_OUTPUT_ERROR','REFERENCE_UNMEASURED','AMBIGUOUS_CANDIDATE_CALL',
          'EPISODE_TIMEOUT_SCORING','AMBIGUOUS_ENGINE_CALL','GO_MODEL_CONTEXT_EXHAUSTED','GO_MODEL_CONTEXT_OUTPUT_LIMIT'].includes(p.code))fail('EPISODE_TERMINAL_SCOPE');
        if(p.code.startsWith('GO_MODEL_CONTEXT_')&&(r.phase!=='output'||!r.manifest.candidate.contextProtection))fail('EPISODE_TERMINAL_SCOPE');
        if(p.code==='AMBIGUOUS_CANDIDATE_CALL'&&r.phase!=='output')fail('EPISODE_TERMINAL_SCOPE');
        if(p.code==='REFERENCE_UNMEASURED'&&r.failure!=='REFERENCE_UNMEASURED')fail('EPISODE_TERMINAL_SCOPE');
        if(p.code==='AMBIGUOUS_ENGINE_CALL'&&!r.enginePending)fail('EPISODE_TERMINAL_SCOPE');
        if(p.code==='EPISODE_TIMEOUT_SCORING'&&event.elapsedMs<c.budget.episodeWallTimeoutMs)fail('EPISODE_TERMINAL_SCOPE');
      }else fail('EPISODE_TERMINAL_SCOPE');
      r.terminal=p;
    }else fail('EPISODE_TRANSITION');
  }
  return r;
}
export function createGoEpisodeReport(events:GoEpisodeEvent[]):GoEpisodeReport {
  const r=replay(events),terminal=r.terminal,status:GoEpisodeReport['status']=terminal?(terminal.reason==='environment_error'?'unmeasured':'measured'):'paused';
  const slots=structuredClone(r.slots);
  if(status==='measured')for(const slot of slots)slot.score??=0;
  const content={schemaVersion:1 as const,track:'dsr_go_experimental' as const,referenceCalibrated:false as const,
    manifest:r.manifest,events:structuredClone(events),status,score:status==='measured'?slots.reduce((s,t)=>s+t.score!,0)/8:null,
    reason:terminal?.code??'BOUNDARY_PAUSE',slots,position:r.state.snapshot().position,stateHash:r.state.hash(),metrics:r.metrics};
  return {...content,reportHash:goEvidenceHash(content)};
}
export function regradeGoEpisode(report:GoEpisodeReport):GoEpisodeReport {
  const computed=createGoEpisodeReport(report.events);
  if(!isDeepStrictEqual(computed,report))fail('EPISODE_REPORT_DRIFT');return computed;
}
async function abortable<T>(promise:Promise<T>,signal:AbortSignal):Promise<T> {
  return new Promise((resolve,reject)=>{
    const aborted=()=>reject(Object.assign(Error('REQUEST_CANCELLED'),{code:'REQUEST_CANCELLED'}));
    promise.then(resolve,reject).finally(()=>signal.removeEventListener('abort',aborted));
    if(signal.aborted)aborted();else signal.addEventListener('abort',aborted,{once:true});
  });
}
/** onEvent must durably commit before returning. A rejected commit stops execution immediately. */
export async function runGoEpisode(options:{contract:unknown;candidate:GoCandidateSource;engine?:GoAnalysisEngine;
  events?:GoEpisodeEvent[];signal?:AbortSignal;onEvent:(event:GoEpisodeEvent)=>Promise<void>;
  pauseAfterEvents?:number}):Promise<GoEpisodeReport> {
  const events=structuredClone(options.events??[]);
  const {contract}=requireGoContract({go:options.contract});
  const persist=async(payload:GoEpisodePayload)=>{
    const createdAt=events[0]?.payload.type==='manifest'?events[0].payload.manifest.createdAt
      :payload.type==='manifest'?payload.manifest.createdAt:fail('EPISODE_MANIFEST_MISSING');
    const body={sequence:events.length,previousHash:events.at(-1)?.eventHash??null,
      elapsedMs:Math.max(events.at(-1)?.elapsedMs??0,Date.now()-Date.parse(createdAt)),payload};
    const event={...body,eventHash:goEvidenceHash(body)};
    // Validate the exact proposed transition before any side effect or durable write.
    replay([...events,event]);await options.onEvent(structuredClone(event));events.push(event);
  };
  if(!events.length)await persist({type:'manifest',manifest:freezeGoEpisode(contract,options.candidate.identity,options.engine?.identity??null)});
  let r=replay(events);
  if(!isDeepStrictEqual(contract,r.manifest.contract)||!isDeepStrictEqual(options.candidate.identity,r.manifest.candidate)
    ||!isDeepStrictEqual(options.engine?.identity??null,r.manifest.engineIdentity))fail('EPISODE_RESUME_IDENTITY');
  if(r.terminal)return createGoEpisodeReport(events);
  const finish=async(reason:Extract<GoEpisodePayload,{type:'terminal'}>['reason'],code:string)=>{
    await persist({type:'terminal',reason,code});return createGoEpisodeReport(events);
  };
  // A recorded intent without a durably saved response is not safe to call again.
  if(r.phase==='output')return finish('environment_error','AMBIGUOUS_CANDIDATE_CALL');
  if(r.enginePending)return finish('environment_error','AMBIGUOUS_ENGINE_CALL');
  const controller=new AbortController(),externalAbort=()=>controller.abort();
  options.signal?.addEventListener('abort',externalAbort,{once:true});if(options.signal?.aborted)controller.abort();
  const remaining=Date.parse(r.manifest.createdAt)+contract.budget.episodeWallTimeoutMs-Date.now();
  let timeout=false;
  const timer=setTimeout(()=>{timeout=true;controller.abort();},Math.max(0,remaining));
  let commitFailure:unknown;
  const durableSearchEngine=():GoAnalysisEngine=>{
    let ordinal=0;
    return {identity:structuredClone(r.manifest.engineIdentity!),analyze:async(position,parameters,control)=>{
    const current=replay(events),stage=current.phase;
    if(stage!=='decision'&&stage!=='opponent')fail('EPISODE_SEARCH_SCOPE');
    const {query,stateHash}=buildKataGoQuery(position,parameters,'journal'),{id:_id,...request}=query;
    const index=ordinal++,key=goEvidenceHash({request,stateHash,ordinal:index}),cached=current.searches.get(key);
    if(cached)return structuredClone(cached.evidence);
    const commit=async(payload:GoEpisodePayload)=>{try{await persist(payload);}catch(error){commitFailure=error;throw error;}};
    await commit({type:'engine_call',turn:current.turn,stage:stage as 'decision'|'opponent',ordinal:index,key,options:parameters});
    if(!isDeepStrictEqual(options.engine?.identity,current.manifest.engineIdentity))fail('ENGINE_IDENTITY_DRIFT');
    const evidence=await options.engine!.analyze(position,parameters,control);
    await commit({type:'engine_output',turn:current.turn,key,evidence});return evidence;
    }};
  };
  try {
    while(true){
      r=replay(events);
      if(r.terminal)return createGoEpisodeReport(events);
      if(r.phase==='done')return finish('completed','EIGHT_TURNS_COMPLETE');
      if(r.failure)return finish(r.failure==='CANDIDATE_PROVIDER_ERROR'||r.failure==='REFERENCE_UNMEASURED'?'environment_error':'model_failure',r.failure);
      if(options.pauseAfterEvents!==undefined&&events.length>=options.pauseAfterEvents)return createGoEpisodeReport(events);
      if(options.signal?.aborted)return createGoEpisodeReport(events);
      const expired=timeout||Date.now()-Date.parse(r.manifest.createdAt)>=contract.budget.episodeWallTimeoutMs;
      if(expired)return finish(r.phase==='call'?'model_failure':'environment_error',r.phase==='call'?'MODEL_EPISODE_TIMEOUT':'EPISODE_TIMEOUT_SCORING');
      if(!isDeepStrictEqual(options.candidate.identity,r.manifest.candidate))return finish('environment_error','CANDIDATE_IDENTITY_DRIFT');
      if(!isDeepStrictEqual(options.engine?.identity??null,r.manifest.engineIdentity))return finish('environment_error','ENGINE_IDENTITY_DRIFT');
      if(['call','opponent'].includes(r.phase)&&!permitted(r.state))return finish('no_permitted_action','NO_PERMITTED_ACTION');
      if(!options.engine)return finish('environment_error','ENGINE_UNAVAILABLE');
      const turn=r.turn,slot=r.slots[turn];
      if(r.phase==='call'){
        const allowance=Math.min(contract.budget.perTurnMaxOutputTokens,contract.budget.maxCumulativeOutputTokens-r.metrics.chargedOutputTokens);
        if(allowance<1)return finish('model_failure','MODEL_TOKEN_LIMIT');
        const scenarioId=goEpisodeTurnId(contract,turn);
        const promptContract=goEpisodeDecisionContract(contract,r.state.snapshot().position);
        promptContract.budget.perTurnMaxOutputTokens=allowance;promptContract.budget.maxCumulativeOutputTokens=allowance;
        const prompt=`这是固定对手的短交互第${turn+1}/8轮。对手每次使用冻结引擎预算选择order=0着法。\n`
          +createGoDecisionScenario(promptContract).promptTemplate
          +`\n本轮实际输出上限${allowance} token；累计剩余额度${contract.budget.maxCumulativeOutputTokens-r.metrics.chargedOutputTokens} token。`;
        await persist({type:'call',turn,scenarioId,stateHash:r.state.hash(),maxOutputTokens:allowance});
        const started=Date.now();let output:GoCandidateOutput;
        try {output=normalizeGoCandidateOutput(await abortable(Promise.resolve().then(()=>options.candidate.request({scenarioId,prompt,maxOutputTokens:allowance,signal:controller.signal,position:r.state.snapshot().position,contract:promptContract})),controller.signal));}
        catch(error){
          if(controller.signal.aborted){
            if(options.signal?.aborted)return createGoEpisodeReport(events);
            return finish('model_failure','MODEL_CALL_TIMEOUT');
          }
          const contextCode=(error as {code?:string})?.code;
          return finish('environment_error',options.candidate.identity.contextProtection&&['GO_MODEL_CONTEXT_EXHAUSTED','GO_MODEL_CONTEXT_OUTPUT_LIMIT'].includes(contextCode??'')
            ?contextCode!:error instanceof GoDatasetError?'CANDIDATE_OUTPUT_ERROR':'CANDIDATE_PROVIDER_ERROR');
        }
        await persist({type:'output',turn,output,elapsedMs:Date.now()-started});
      }else if(r.phase==='decision'){
        const evidence=await createGoDecisionEvidence(goEpisodeDecisionContract(contract,r.state.snapshot().position),slot.output!.content,durableSearchEngine(),controller.signal);
        if(commitFailure)throw commitFailure;
        if(options.signal?.aborted)return createGoEpisodeReport(events);
        if(timeout)return finish('environment_error','EPISODE_TIMEOUT_SCORING');
        await persist({type:'decision',turn,evidence});
      }else if(r.phase==='candidate_action'||r.phase==='opponent_action'){
        const actor=r.phase==='candidate_action'?'candidate' as const:'opponent' as const;
        const move=actor==='candidate'?slot.decision!.grade.parsed!.move:slot.opponentEvidence!.response.moveInfos.find(m=>m.order===0)!.move;
        const beforeHash=r.state.hash();r.state.play(move);
        await persist({type:'action',turn,actor,move,beforeHash,afterHash:r.state.hash()});
      }else if(r.phase==='opponent'){
        let evidence:KataGoAnalysisEvidence;
        try {evidence=await durableSearchEngine().analyze(r.state.snapshot().position,{maxVisits:contract.analysis.opponentVisits,allowPass:false},{signal:controller.signal});}
        catch {
          if(commitFailure)throw commitFailure;
          if(options.signal?.aborted)return createGoEpisodeReport(events);
          return finish('environment_error',timeout?'EPISODE_TIMEOUT_SCORING':'ENGINE_ANALYSIS_FAILED');
        }
        await persist({type:'opponent',turn,evidence,move:evidence.response.moveInfos.find(m=>m.order===0)!.move});
      }
    }
  }finally{clearTimeout(timer);options.signal?.removeEventListener('abort',externalAbort);}
}
