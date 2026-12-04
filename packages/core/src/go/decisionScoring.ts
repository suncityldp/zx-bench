import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import type { GoContract, GoColor } from '@zxbench/types';
import { requireGoContract } from './contract.js';
import { GO_RULES_VERSION, GoDatasetError } from './state.js';
import { parseGoRawJson } from './strictJson.js';
import { buildKataGoQuery, goEvidenceHash, verifyKataGoEvidence, kataGoValueForPlayer } from './katagoProtocol.js';
import type { KataGoIdentity, KataGoAnalysisEvidence, KataGoAnalysisOptions } from './katagoProtocol.js';
import type { KataGoClient } from './katago.js';

export const GO_DECISION_GRADER_VERSION='go_move_selection_v1' as const;
export const GO_DECISION_POLICY_VERSION='go-paired-confirmation-v1' as const;
export interface GoDecisionAnswer { move:string;confidence?:number;rationale?:string }
export interface GoDecisionGrade {
  status:'measured'|'unmeasured';score:number|null;protocolValid:boolean;legal:boolean|null;
  player:GoColor;parsed?:GoDecisionAnswer;lossPp?:number;referenceMove?:string;errors:string[];
}
export interface GoDecisionRound {
  visits:number;search?:KataGoAnalysisEvidence;referenceMove?:string;
  reference?:KataGoAnalysisEvidence;candidate?:KataGoAnalysisEvidence;
}
export interface GoDecisionEvidence {
  schemaVersion:1;track:'dsr_go_experimental';graderVersion:typeof GO_DECISION_GRADER_VERSION;
  policyVersion:typeof GO_DECISION_POLICY_VERSION;rulesVersion:typeof GO_RULES_VERSION;
  contract:GoContract;contractHash:string;stateHash:string;rawOutput:string;outputHash:string;
  engineIdentity:KataGoIdentity|null;rounds:GoDecisionRound[];failureCode?:string;
  grade:GoDecisionGrade;evidenceHash:string;
}
export type GoAnalysisEngine=Pick<KataGoClient,'identity'|'analyze'>;

export function parseGoDecision(output:string):{valid:true;answer:GoDecisionAnswer}|{valid:false;errors:string[]} {
  try {
    const data=parseGoRawJson(output) as GoDecisionAnswer;
    if(!data||typeof data!=='object'||Array.isArray(data)||typeof data.move!=='string'
      ||!/^([A-HJ][1-9]|pass)$/.test(data.move)||Object.keys(data).some(k=>!['move','confidence','rationale'].includes(k))
      ||(Object.hasOwn(data,'confidence')&&(typeof data.confidence!=='number'||!Number.isFinite(data.confidence)||data.confidence<0||data.confidence>1))
      ||(Object.hasOwn(data,'rationale')&&(typeof data.rationale!=='string'||Buffer.byteLength(data.rationale,'utf8')>4096))) {
      return {valid:false,errors:['DECISION_SCHEMA']};
    }
    return {valid:true,answer:structuredClone(data)};
  }catch(error){return {valid:false,errors:[error instanceof SyntaxError?'INVALID_RAW_JSON':(error as Error).message]};}
}
export function goLossScore(loss:number,curve:number[][]):number {
  if(!Number.isFinite(loss)||loss<0||loss>100)throw new GoDatasetError('LOSS_RANGE','Loss must be 0..100 percentage points');
  for(let i=1;i<curve.length;i++)if(loss<=curve[i][0]){
    const [x0,y0]=curve[i-1],[x1,y1]=curve[i];return y0+(loss-x0)/(x1-x0)*(y1-y0);
  }
  return curve.at(-1)![1];
}
const scoreBand=(loss:number,curve:number[][])=>curve.findIndex((point,i)=>i>0&&Math.max(0,loss)<=point[0]);
function validateAnalysis(e:KataGoAnalysisEvidence,identity:KataGoIdentity,contract:GoContract,visits:number,forcedMove?:string):void {
  verifyKataGoEvidence(e,identity);
  const expected=buildKataGoQuery(contract.position,{maxVisits:visits,allowPass:contract.task.allowPass,
    includePolicy:false,...(forcedMove!==undefined?{forcedMove}:{})},e.request.id).query;
  if(goEvidenceHash(expected)!==goEvidenceHash(e.request))throw new GoDatasetError('ANALYSIS_SCOPE','Analysis does not match the frozen task');
}
function deriveGrade(contract:GoContract,raw:string,rounds:GoDecisionRound[],identity:KataGoIdentity|null,failureCode?:string):GoDecisionGrade {
  const {state}=requireGoContract({go:contract}),player=state.toMove,parsed=parseGoDecision(raw);
  const base={player,protocolValid:parsed.valid,legal:null,score:0,status:'measured' as const,errors:[] as string[]};
  if(!parsed.valid){if(rounds.length||failureCode)throw new GoDatasetError('EVIDENCE_SCOPE','Invalid protocol cannot have search evidence');return {...base,errors:parsed.errors};}
  const answer=parsed.answer,legality=state.analyze(answer.move);
  const allowed=answer.move!=='pass'||contract.task.allowPass;
  if(!legality.legal||!allowed){
    if(rounds.length||failureCode)throw new GoDatasetError('EVIDENCE_SCOPE','Invalid action cannot have search evidence');
    return {...base,parsed:answer,legal:legality.legal,errors:[!allowed?'TASK_ACTION_FORBIDDEN':`ILLEGAL_${!legality.legal?legality.reason:''}`]};
  }
  const validBase={...base,parsed:answer,legal:true};
  const losses:number[]=[];
  for(const [index,round] of rounds.entries()){
    const visits=index===0?contract.analysis.oracleVisits:contract.analysis.confirmationVisits;
    if(index>1||round.visits!==visits||!identity)throw new GoDatasetError('EVIDENCE_SCOPE','Wrong analysis round or identity');
    if(round.search){
      validateAnalysis(round.search,identity,contract,visits);
      const best=round.search.response.moveInfos.find(m=>m.order===0)!.move;
      if(round.referenceMove!==best)throw new GoDatasetError('REFERENCE_MOVE','Reference must be order=0');
    }else if(round.referenceMove||round.reference||round.candidate)throw new GoDatasetError('EVIDENCE_SCOPE','Missing reference search');
    if(round.reference){
      if(!round.referenceMove)throw new GoDatasetError('EVIDENCE_SCOPE','Missing reference move');
      validateAnalysis(round.reference,identity,contract,visits,round.referenceMove);
    }
    if(round.candidate){
      if(!round.reference)throw new GoDatasetError('EVIDENCE_SCOPE','Missing paired reference');
      validateAnalysis(round.candidate,identity,contract,visits,answer.move);
      if(round.referenceMove===answer.move&&!isDeepStrictEqual(round.reference,round.candidate))throw new GoDatasetError('SAME_MOVE_VALUE','Identical moves must reuse one estimate');
      losses.push(100*(kataGoValueForPlayer(round.reference.response,player).winrate-kataGoValueForPlayer(round.candidate.response,player).winrate));
    }
  }
  if(failureCode)return {...validBase,status:'unmeasured',score:null,errors:[failureCode]};
  if(!rounds.length||losses.length!==rounds.length||!identity)throw new GoDatasetError('EVIDENCE_INCOMPLETE','Missing complete decision evidence');
  const first=rounds[0],same=first.referenceMove===answer.move;
  if((same&&rounds.length!==1)||(!same&&rounds.length!==2))throw new GoDatasetError('CONFIRMATION_REQUIRED','Distinct candidates require exactly one confirmation');
  const final=losses.at(-1)!,unstable=final<-.5||(!same&&losses[0]<-.5&&final>=-.5&&Math.abs(losses[0]-final)>.5)
    ||(!same&&Math.abs(losses[0]-final)>.5
    &&scoreBand(losses[0],contract.scoring.curve)!==scoreBand(final,contract.scoring.curve));
  if(unstable)return {...validBase,status:'unmeasured',score:null,referenceMove:rounds.at(-1)!.referenceMove,errors:['REFERENCE_UNSTABLE']};
  const loss=Math.max(0,final);
  return {...validBase,lossPp:loss,referenceMove:rounds.at(-1)!.referenceMove,score:goLossScore(loss,contract.scoring.curve)};
}
function receipt(contract:GoContract,rawOutput:string,rounds:GoDecisionRound[],identity:KataGoIdentity|null,failureCode?:string):GoDecisionEvidence {
  const {state}=requireGoContract({go:contract});
  const content={schemaVersion:1 as const,track:'dsr_go_experimental' as const,graderVersion:GO_DECISION_GRADER_VERSION,
    policyVersion:GO_DECISION_POLICY_VERSION,rulesVersion:GO_RULES_VERSION,contract,contractHash:goEvidenceHash(contract),
    stateHash:state.hash(),rawOutput,outputHash:createHash('sha256').update(rawOutput,'utf8').digest('hex'),
    engineIdentity:identity,rounds,...(failureCode?{failureCode}:{}),grade:deriveGrade(contract,rawOutput,rounds,identity,failureCode)};
  return {...content,evidenceHash:goEvidenceHash(content)};
}
export async function createGoDecisionEvidence(value:unknown,rawOutput:string,engine?:GoAnalysisEngine,signal?:AbortSignal):Promise<GoDecisionEvidence> {
  const {contract,state}=requireGoContract({go:value});
  if(contract.task.kind!=='move_selection')throw new GoDatasetError('TASK_KIND','Decision grader requires move_selection');
  const parsed=parseGoDecision(rawOutput),identity=engine?structuredClone(engine.identity):null;
  if(!parsed.valid||!state.analyze(parsed.answer.move).legal||(parsed.answer.move==='pass'&&!contract.task.allowPass))return receipt(contract,rawOutput,[],identity);
  if(!engine)return receipt(contract,rawOutput,[],null,'ENGINE_UNAVAILABLE');
  const rounds:GoDecisionRound[]=[];
  try {
    for(let index=0;index<2;index++){
      const visits=index===0?contract.analysis.oracleVisits:contract.analysis.confirmationVisits;
      const round:GoDecisionRound={visits};rounds.push(round);
      const analyze=async(forcedMove?:string)=>{
        if(signal?.aborted)throw Object.assign(Error('REQUEST_CANCELLED'),{code:'REQUEST_CANCELLED'});
        if(engine.identity.identityHash!==identity!.identityHash)throw Object.assign(Error('ENGINE_IDENTITY_DRIFT'),{code:'ENGINE_IDENTITY_DRIFT'});
        const e=await engine.analyze(contract.position,{maxVisits:visits,allowPass:contract.task.allowPass,
          ...(forcedMove!==undefined?{forcedMove}:{})},{signal});
        validateAnalysis(e,identity!,contract,visits,forcedMove);return e;
      };
      round.search=await analyze();round.referenceMove=round.search.response.moveInfos.find(m=>m.order===0)!.move;
      round.reference=await analyze(round.referenceMove);
      round.candidate=round.referenceMove===parsed.answer.move?round.reference:await analyze(parsed.answer.move);
      if(index===0&&round.referenceMove===parsed.answer.move)break;
    }
    return receipt(contract,rawOutput,rounds,identity);
  }catch(error){return receipt(contract,rawOutput,rounds,identity,(error as {code?:string}).code??'ENGINE_ANALYSIS_FAILED');}
}
export function regradeGoDecisionEvidence(evidence:GoDecisionEvidence):GoDecisionEvidence {
  const {evidenceHash,...content}=evidence;
  if(goEvidenceHash(content)!==evidenceHash||evidence.contract.task.kind!=='move_selection')throw new GoDatasetError('EVIDENCE_INTEGRITY','Go decision evidence identity mismatch');
  const computed=receipt(evidence.contract,evidence.rawOutput,evidence.rounds,evidence.engineIdentity,evidence.failureCode);
  if(!isDeepStrictEqual(computed,evidence))throw new GoDatasetError('EVIDENCE_DRIFT','Go decision rules, evidence or scoring changed');
  return computed;
}
