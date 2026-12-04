import { GoState,indexCoordinate,GoDatasetError } from './state.js';
import { goEvidenceHash,buildKataGoQuery } from './katagoProtocol.js';
import type { KataGoAnalysisEvidence } from './katagoProtocol.js';
import type { GoCandidateSource } from './experiment.js';
import type { GoAnalysisEngine } from './decisionScoring.js';
export type GoRuleBaseline='legal_first'|'greedy_capture'|'seeded_legal';
/** Uses only the same public position/history supplied to a model; never consults hidden answers or an engine. */
export function createGoRuleBaseline(policy:GoRuleBaseline,seed='go-rule-baseline-v1'):GoCandidateSource {
  if(!['legal_first','greedy_capture','seeded_legal'].includes(policy)||!seed||seed.length>128)throw new GoDatasetError('BASELINE_POLICY','BASELINE_POLICY');
  const identity={kind:'rule_baseline' as const,modelId:`rule-${policy}`,sourceHash:goEvidenceHash({version:'go-rule-baseline-v1',policy,seed})};
  return {identity,request:async input=>{
    if(input.signal.aborted)throw new GoDatasetError('REQUEST_CANCELLED','REQUEST_CANCELLED');
    if(!input.position)throw new GoDatasetError('BASELINE_PUBLIC_STATE_MISSING','BASELINE_PUBLIC_STATE_MISSING');
    const state=new GoState(input.position),moves=Array.from({length:81},(_,i)=>indexCoordinate(i)).flatMap(move=>{
      const a=state.analyze(move);return a.legal?[{move,captured:a.captured}]:[];
    });
    if(input.contract?.task.kind==='state_tracking')return {content:JSON.stringify(state.answer(input.contract.task.legalityProbes)),finishReason:'stop'};
    if(!moves.length)throw new GoDatasetError('BASELINE_NO_ACTION','BASELINE_NO_ACTION');
    let move=moves[0].move;
    if(policy==='greedy_capture')move=moves.sort((a,b)=>b.captured-a.captured||a.move.localeCompare(b.move))[0].move;
    if(policy==='seeded_legal')move=moves[parseInt(goEvidenceHash({seed,stateHash:state.hash()}).slice(0,8),16)%moves.length].move;
    return {content:JSON.stringify({move}),finishReason:'stop'};
  }};
}

/** Privileged ceiling control, explicitly distinguished from a model. The decision grader reuses its exact root search. */
export function createGoReferenceBaseline(engine:GoAnalysisEngine){
  const roots:KataGoAnalysisEvidence[]=[],cache=new Map<string,KataGoAnalysisEvidence>();
  const key=(position:Parameters<GoAnalysisEngine['analyze']>[0],parameters:Parameters<GoAnalysisEngine['analyze']>[1])=>{
    const {query,stateHash}=buildKataGoQuery(position,parameters,'baseline-key'),{id:_id,...request}=query;return goEvidenceHash({request,stateHash});
  };
  const candidate:GoCandidateSource={identity:{kind:'engine_baseline',modelId:'reference-order-zero-control',
    sourceHash:goEvidenceHash({version:'go-reference-baseline-v1',identityHash:engine.identity.identityHash})},request:async input=>{
    if(!input.position||!input.contract)throw new GoDatasetError('BASELINE_PUBLIC_STATE_MISSING','BASELINE_PUBLIC_STATE_MISSING');
    const params={maxVisits:input.contract.analysis.oracleVisits,allowPass:false},e=await engine.analyze(input.position,params,{signal:input.signal});
    const move=e.response.moveInfos.find(m=>m.order===0)?.move;if(!move)throw new GoDatasetError('BASELINE_REFERENCE_MISSING','BASELINE_REFERENCE_MISSING');
    roots.push(e);cache.set(key(input.position,params),e);return {content:JSON.stringify({move}),finishReason:'stop'};
  }};
  const engineForScoring:GoAnalysisEngine={get identity(){return engine.identity;},analyze:async(position,params,options)=>{
    const id=key(position,params),e=cache.get(id);if(e){cache.delete(id);return e;}return engine.analyze(position,params,options);
  }};
  return {candidate,engineForScoring,roots};
}
