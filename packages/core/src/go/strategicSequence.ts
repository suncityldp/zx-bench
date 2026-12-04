import type { GoSequenceContract } from '@zxbench/types';
import { isDeepStrictEqual } from 'node:util';
import { GoState,GoDatasetError,indexCoordinate,coordinateIndex } from './state.js';
import { requireGoFiniteGoal,createGoFiniteGoalProof,verifyGoFiniteGoalProof,goFiniteGoalPrompt } from './finiteGoal.js';
import type { GoFiniteGoalProof } from './finiteGoal.js';
import { goEvidenceHash } from './katagoProtocol.js';

export const GO_SEQUENCE_VERSION='go-strategic-sequence-v1' as const;
const check=(ok:unknown,code:string):void=>{if(!ok)throw new GoDatasetError(code,code);};
export function requireGoSequence(value:unknown):GoSequenceContract {
  const c=value as GoSequenceContract;
  check(c&&c.version===GO_SEQUENCE_VERSION&&['variation_prediction','threat_identification'].includes(c.kind),'SEQUENCE_CONTRACT');
  check(isDeepStrictEqual(Object.keys(c).sort(),(c.kind==='threat_identification'?['version','kind','goal','plannedMove']:['version','kind','goal']).sort()),'SEQUENCE_CONTRACT_KEYS');
  const goal=requireGoFiniteGoal(c.goal);check(goal.objective.horizonPlies===3,'SEQUENCE_HORIZON');
  if(c.kind==='threat_identification')check(typeof c.plannedMove==='string'&&c.plannedMove!=='pass'&&new GoState(goal.go.position).analyze(c.plannedMove).legal,'SEQUENCE_PLANNED_MOVE');
  return structuredClone(c);
}
function parse(c:GoSequenceContract,raw:string):{moves:string[];removedTargets:string[]}|null {
  try{const v=JSON.parse(raw);if(!v||!isDeepStrictEqual(Object.keys(v).sort(),['moves','removedTargets'])
    ||!Array.isArray(v.moves)||v.moves.length!==(c.kind==='variation_prediction'?3:2)
    ||!v.moves.every((m:unknown)=>typeof m==='string'&&/^[A-HJ][1-9]$/.test(m))
    ||!Array.isArray(v.removedTargets)||!v.removedTargets.every((m:unknown)=>typeof m==='string'&&c.goal.objective.targets.includes(m))
    ||new Set(v.removedTargets).size!==v.removedTargets.length)return null;return v;}catch{return null;}
}
function removedAt(state:GoState,c:GoSequenceContract,prior:string[]){
  const color=c.goal.objective.metric==='preserve_original'?c.goal.objective.actor:c.goal.objective.actor==='B'?'W':'B',board=[...state.snapshot().board].reverse().join('');
  return c.goal.objective.targets.filter(m=>prior.includes(m)||board[coordinateIndex(m)!]!==color);
}
export interface GoSequencePly {ply:number;player:'B'|'W';move:string;stateHash:string;value:number;bestValue:number;loss:number;discriminates:boolean;score:number|null}
function grade(c:GoSequenceContract,raw:string,proof?:GoFiniteGoalProof){
  const answer=parse(c,raw),state=new GoState(c.goal.go.position),plies:GoSequencePly[]=[];
  let removed:string[]=[],legal=!!answer,error=answer?null:'SEQUENCE_PROTOCOL_INVALID',node=proof?.nodes[proof.root];
  const moves=answer?(c.kind==='threat_identification'?[c.plannedMove!,...answer.moves]:answer.moves):[];
  for(let i=0;i<moves.length;i++){
    const move=moves[i],stateHash=state.hash(),player=state.toMove;
    if(!state.analyze(move).legal){legal=false;error='ILLEGAL_MOVE';break;}
    if(proof){
      check(node&&(node.terminal==='absorbed'||node.mode==='complete'),'SEQUENCE_PREFIX_COVERAGE');
      const edge=node!.edges?.find(e=>e.move===move),values=node!.edges?.map(e=>proof.nodes[e.to].value)??[node!.value];
      check(node!.terminal==='absorbed'||edge,'SEQUENCE_EDGE_MISSING');
      const value=edge?proof.nodes[edge.to].value:node!.value,bestValue=node!.value,
        loss=player===c.goal.objective.actor?bestValue-value:value-bestValue,discriminates=Math.min(...values)<Math.max(...values);
      check(loss>=0,'SEQUENCE_NEGATIVE_REGRET');
      if(c.kind==='variation_prediction'||i>0)plies.push({ply:i+1,player,move,stateHash,value,bestValue,loss,discriminates,
        score:discriminates?100*(1-loss/c.goal.objective.targets.length):null});
      node=edge?proof.nodes[edge.to]:node;
    }
    state.play(move);removed=removedAt(state,c,removed);
  }
  const stateCorrect=legal&&isDeepStrictEqual([...answer!.removedTargets].sort(),[...removed].sort()),scored=plies.filter(p=>p.score!==null),
    measured=!legal||scored.length>0,score=!legal?0:!measured?null:.9*scored.reduce((n,p)=>n+p.score!,0)/scored.length+(stateCorrect?10:0);
  const body={schemaVersion:1,purpose:'go-sequence-grade',version:GO_SEQUENCE_VERSION,contractHash:goEvidenceHash(c),outputHash:goEvidenceHash(raw),
    proofHash:proof?.proofHash??null,protocolValid:!!answer,legal,status:measured?'measured':'unmeasured',score,plies,stateCorrect,
    actualRemovedTargets:removed,position:state.snapshot().position,errors:error?[error]:!measured?['SEQUENCE_NO_DISCRIMINATION']:[],
    weights:{discriminatingPlyMean:.9,removedTargets:.1},scope:'declared-targets-three-plies',formalRankingReady:false};
  return {...body,gradeHash:goEvidenceHash(body)};
}
export interface GoSequenceEvidence {schemaVersion:1;purpose:'go-strategic-sequence-evidence';version:typeof GO_SEQUENCE_VERSION;
  contract:GoSequenceContract;contractHash:string;rawOutput:string;proof:GoFiniteGoalProof|null;grade:ReturnType<typeof grade>;evidenceHash:string}
/** Gold is fixed by the public objective. Answer-conditioned expansion proves all
 * legal alternatives at EACH submitted prefix, without forcing a single PV. */
export function gradeGoSequence(value:unknown,rawOutput:string,signal?:AbortSignal):GoSequenceEvidence {
  const c=requireGoSequence(value),answer=parse(c,rawOutput),state=new GoState(c.goal.go.position),
    moves=answer?(c.kind==='threat_identification'?[c.plannedMove!,...answer.moves]:answer.moves):[];
  const legal=!!answer&&moves.every(m=>state.play(m).legal);
  const proof=legal?createGoFiniteGoalProof(c.goal,signal,moves):null;
  if(proof)verifyGoFiniteGoalProof(proof);
  const body={schemaVersion:1 as const,purpose:'go-strategic-sequence-evidence' as const,version:GO_SEQUENCE_VERSION,contract:c,
    contractHash:goEvidenceHash(c),rawOutput,proof,grade:grade(c,rawOutput,proof??undefined)};
  return {...body,evidenceHash:goEvidenceHash(body)};
}
export function regradeGoSequence(evidence:GoSequenceEvidence){
  const {evidenceHash,...body}=evidence,c=requireGoSequence(evidence.contract);
  check(evidenceHash===goEvidenceHash(body)&&evidence.version===GO_SEQUENCE_VERSION&&evidence.schemaVersion===1
    &&evidence.purpose==='go-strategic-sequence-evidence'&&evidence.contractHash===goEvidenceHash(c),'SEQUENCE_EVIDENCE_CHANGED');
  if(evidence.proof){verifyGoFiniteGoalProof(evidence.proof);check(isDeepStrictEqual(evidence.proof.contract,c.goal),'SEQUENCE_PROOF_BINDING');}
  const answer=parse(c,evidence.rawOutput),state=new GoState(c.goal.go.position),moves=answer?(c.kind==='threat_identification'?[c.plannedMove!,...answer.moves]:answer.moves):[];
  check(!!evidence.proof===(!!answer&&moves.every(m=>state.play(m).legal)),'SEQUENCE_PROOF_REQUIRED');
  const result=grade(c,evidence.rawOutput,evidence.proof??undefined);check(isDeepStrictEqual(result,evidence.grade),'SEQUENCE_GRADE_CHANGED');return result;
}
export function goSequencePrompt(value:unknown){
  const c=requireGoSequence(value),base=goFiniteGoalPrompt(c.goal).split('请选择当前最优合法着法')[0];
  return base+(c.kind==='variation_prediction'
    ?'提交连续3手变化：当前方最佳着法、对手针对公开目标的最强反击、当前方最佳续着。'
    :`当前方已计划下 ${c.plannedMove}（无需评价该计划）。提交之后2手：对手针对公开目标的最强反击、当前方最佳应对。`)
    +'每手都须在前面落子后的真实局面合法。等价最优着法均可。只输出JSON：{"moves":[坐标字符串],"removedTargets":[最终已被提走的原有目标坐标]}。removedTargets不是整盘提子数；未被提走则为空数组。着法评分占90%，最终目标状态预测占10%；无区分度的着法项单独标注缺测。';
}
/** Deterministic controls; never presented as candidate-model measurements. */
export function goSequenceControl(value:unknown,mode:'reference_control'|'legal_first'|'greedy_capture'|'seeded_legal'){
  const c=requireGoSequence(value),proof=createGoFiniteGoalProof(c.goal),state=new GoState(c.goal.go.position);let node=proof.nodes[proof.root],removed:string[]=[];
  const moves:string[]=[];
  const captures=(move:string)=>{const action=state.analyze(move);return action.legal?action.captured:0;};
  for(let i=0;i<3;i++){
    const legal=Array.from({length:81},(_,j)=>indexCoordinate(j)).filter(m=>state.analyze(m).legal);check(legal.length,'SEQUENCE_NO_LEGAL_ACTION');
    const move=i===0&&c.kind==='threat_identification'?c.plannedMove!:mode==='reference_control'&&node.edges
      ?node.edges.find(e=>proof.nodes[e.to].value===node.value)!.move:mode==='greedy_capture'
      ?legal.sort((a,b)=>captures(b)-captures(a)||a.localeCompare(b))[0]
      :legal[mode==='seeded_legal'?(parseInt(state.hash().slice(0,8),16)%legal.length):0];
    moves.push(move);state.play(move);removed=removedAt(state,c,removed);
    const edge=node.edges?.find(e=>e.move===move);if(edge)node=proof.nodes[edge.to];
  }
  return JSON.stringify({moves:c.kind==='threat_identification'?moves.slice(1):moves,removedTargets:removed});
}
