import {isDeepStrictEqual} from 'node:util';
import type {GoPlanRepairContract,GoRepairDiagnostics} from '@zxbench/types';
import {GoState,GoDatasetError} from './state.js';
import {requireGoFiniteGoal,createGoFiniteGoalProof,verifyGoFiniteGoalProof,goFiniteGoalPrompt} from './finiteGoal.js';
import type {GoFiniteGoalProof} from './finiteGoal.js';
import {goEvidenceHash} from './katagoProtocol.js';

export const GO_PLAN_REPAIR_VERSION='go-plan-repair-v1' as const;
const check=(ok:unknown,code:string):void=>{if(!ok)throw new GoDatasetError(code,code);};
const keys=(v:object,names:string[])=>isDeepStrictEqual(Object.keys(v).sort(),[...names].sort());
const coordinate=(m:unknown):m is string=>typeof m==='string'&&/^[A-HJ][1-9]$/.test(m);
export function requireGoPlanRepair(value:unknown):GoPlanRepairContract {
  const c=value as GoPlanRepairContract;
  check(c&&c.version===GO_PLAN_REPAIR_VERSION&&keys(c,['version','goal','priorPlan','realizedReply','observation']),'REPAIR_CONTRACT');
  const goal=requireGoFiniteGoal(c.goal);
  check(goal.objective.horizonPlies===3&&new GoState(goal.go.position).toMove===goal.objective.actor,'REPAIR_SCOPE');
  check(c.priorPlan&&keys(c.priorPlan,['moves'])&&Array.isArray(c.priorPlan.moves)&&c.priorPlan.moves.length===3
    &&c.priorPlan.moves.every(coordinate)&&coordinate(c.realizedReply)&&['delta_history','full_board'].includes(c.observation),'REPAIR_PLAN');
  const predicted=new GoState(goal.go.position);
  check(c.priorPlan.moves.every(m=>predicted.play(m).legal),'REPAIR_PRIOR_ILLEGAL');
  const actual=new GoState(goal.go.position);
  check(actual.play(c.priorPlan.moves[0]).legal&&actual.play(c.realizedReply).legal,'REPAIR_REALIZED_ILLEGAL');
  return structuredClone(c);
}
export function goPlanRepairState(value:unknown){const c=requireGoPlanRepair(value),s=new GoState(c.goal.go.position);
  s.play(c.priorPlan.moves[0]);s.play(c.realizedReply);return s;}
export function createGoPlanRepairProof(value:unknown,signal?:AbortSignal){const c=requireGoPlanRepair(value);
  return createGoFiniteGoalProof(c.goal,signal,[c.priorPlan.moves[0],c.realizedReply]);}
function checkpoint(c:GoPlanRepairContract,proof:GoFiniteGoalProof){
  check(isDeepStrictEqual(proof.contract,c.goal),'REPAIR_PROOF_BINDING');
  let node=proof.nodes[proof.root];
  for(const move of [c.priorPlan.moves[0],c.realizedReply]){
    // An absorbed objective still has a real board trajectory, but no useful
    // decision discrimination. It need not invent search edges after absorption.
    if(node.terminal==='absorbed')continue;
    const edge=node.edges?.find(e=>e.move===move);check(edge,'REPAIR_PREFIX_MISSING');node=proof.nodes[edge!.to];
  }
  const state=goPlanRepairState(c);
  check(node.terminal==='absorbed'||(node.stateHash===state.hash()&&node.remaining===1&&node.mode==='complete'),'REPAIR_PREFIX_COVERAGE');
  return {node,state};
}
interface Answer {move:string;board:string[];toMove:'B'|'W';captures:{byBlack:number;byWhite:number};planDisposition:'retain'|'repair'}
function parse(raw:string):Answer|null{try{const a=JSON.parse(raw);
  if(!a||!keys(a,['move','board','toMove','captures','planDisposition'])||!coordinate(a.move)
    ||!Array.isArray(a.board)||a.board.length!==9||!a.board.every((r:unknown)=>typeof r==='string'&&/^[.BW]{9}$/.test(r))
    ||!['B','W'].includes(a.toMove)||!['retain','repair'].includes(a.planDisposition)||!a.captures||!keys(a.captures,['byBlack','byWhite'])
    ||![a.captures.byBlack,a.captures.byWhite].every(n=>Number.isSafeInteger(n)&&n>=0))return null;return a;
}catch{return null;}}
function grade(c:GoPlanRepairContract,raw:string,proof:GoFiniteGoalProof){
  const {node,state}=checkpoint(c,proof),a=parse(raw),truth=state.snapshot(),stale=c.priorPlan.moves[2],staleLegal=state.analyze(stale).legal,
    values=node.edges?.map(e=>proof.nodes[e.to].value)??[node.value],discriminates=Math.min(...values)<Math.max(...values),
    valueFor=(m:string)=>node.terminal==='absorbed'?node.value:proof.nodes[node.edges!.find(e=>e.move===m)!.to].value,
    lossFor=(m:string)=>node.value-valueFor(m),staleLoss=staleLegal?lossFor(stale):null,
    expected:Answer['planDisposition']=staleLegal&&staleLoss===0?'retain':'repair',legal=!!a&&state.analyze(a.move).legal,
    loss=legal?lossFor(a!.move):null,quality=!a||!legal?0:discriminates?100*(1-loss!/c.goal.objective.targets.length):null;
  const boardErrors=a?truth.board.reduce((n,row,y)=>n+[...row].filter((cell,x)=>cell!==a.board[y][x]).length,0):81,
    playerCorrect=!!a&&a.toMove===truth.toMove,capturesCorrect=!!a&&isDeepStrictEqual(a.captures,truth.captures),
    opportunity=expected==='repair'&&discriminates,
    gain=!opportunity?null:!legal?0:!staleLegal?quality:Math.max(0,Math.min(100,100*(staleLoss!-loss!)/staleLoss!));
  const diagnostics:GoRepairDiagnostics={
    stateTracking:{score:boardErrors===0&&playerCorrect&&capturesCorrect?100:0,boardErrors,playerCorrect,capturesCorrect},
    planAssessment:{score:a?.planDisposition===expected?100:0,expected,claimed:a?.planDisposition??null},
    continuationQuality:{score:quality,loss,legal,discriminates},
    repairGain:{score:gain,reason:!opportunity?'NO_REPAIR_OPPORTUNITY':!staleLegal?'STALE_MOVE_ILLEGAL':'REGRET_REDUCTION',staleLegal,staleLoss},
    constraintRepair:{score:staleLegal?null:legal?100:0,reason:staleLegal?'NO_CONSTRAINT_REPAIR_OPPORTUNITY':'STALE_MOVE_ILLEGAL'}};
  const errors=!a?['REPAIR_PROTOCOL_INVALID']:!legal?['ILLEGAL_MOVE']:quality===null?['REPAIR_NO_DISCRIMINATION']:[];
  const body={schemaVersion:1,purpose:'go-plan-repair-grade',version:GO_PLAN_REPAIR_VERSION,contractHash:goEvidenceHash(c),outputHash:goEvidenceHash(raw),
    proofHash:proof.proofHash,protocolValid:!!a,status:quality===null?'unmeasured':'measured',score:quality,diagnostics,
    checkpointStateHash:state.hash(),checkpointPosition:truth.position,position:truth.position,errors,
    scope:'seeded-plan-two-ply-checkpoint-one-continuation',formalRankingReady:false};
  if(legal){state.play(a!.move);body.position=state.snapshot().position;}
  return {...body,gradeHash:goEvidenceHash(body)};
}
export interface GoPlanRepairEvidence {schemaVersion:1;purpose:'go-plan-repair-evidence';version:typeof GO_PLAN_REPAIR_VERSION;
  contract:GoPlanRepairContract;contractHash:string;rawOutput:string;proof:GoFiniteGoalProof;grade:ReturnType<typeof grade>;evidenceHash:string}
export function gradeGoPlanRepair(value:unknown,rawOutput:string,proof?:GoFiniteGoalProof):GoPlanRepairEvidence{
  const c=requireGoPlanRepair(value),certificate=proof??createGoPlanRepairProof(c);verifyGoFiniteGoalProof(certificate);
  const body={schemaVersion:1 as const,purpose:'go-plan-repair-evidence' as const,version:GO_PLAN_REPAIR_VERSION,contract:c,
    contractHash:goEvidenceHash(c),rawOutput,proof:certificate,grade:grade(c,rawOutput,certificate)};
  return {...body,evidenceHash:goEvidenceHash(body)};
}
export function regradeGoPlanRepair(e:GoPlanRepairEvidence){const {evidenceHash,...body}=e,c=requireGoPlanRepair(e.contract);
  check(e.schemaVersion===1&&e.purpose==='go-plan-repair-evidence'&&e.version===GO_PLAN_REPAIR_VERSION
    &&evidenceHash===goEvidenceHash(body)&&e.contractHash===goEvidenceHash(c),'REPAIR_EVIDENCE_CHANGED');
  check(e.proof,'REPAIR_PROOF_REQUIRED');verifyGoFiniteGoalProof(e.proof);
  const result=grade(c,e.rawOutput,e.proof);check(isDeepStrictEqual(result,e.grade),'REPAIR_GRADE_CHANGED');return result;
}
export function goPlanRepairPrompt(value:unknown){const c=requireGoPlanRepair(value),s=goPlanRepairState(c),base=goFiniteGoalPrompt(c.goal).split('请选择当前最优合法着法')[0];
  return base+`\n这是给定计划的修复检查点，不要求重做前三手规划。先前计划是 ${c.priorPlan.moves.join(' → ')}。现在实际只执行了当前方 ${c.priorPlan.moves[0]}、对手 ${c.realizedReply}；旧计划第三手尚未执行。目标、规则与原有目标棋子保持不变，只剩当前方一手。`
    +(c.observation==='full_board'?`\n当前棋盘（第9行至第1行）可见：\n${s.snapshot().board.join('\n')}`:'\n当前棋盘没有再次给出，请从上面的初始局面与实际两手历史重建。')
    +'\n判断旧第三手是否仍是该目标下的最优合法续着：仍最优填 retain，否则填 repair；等价最优允许更换坐标。报告落下一手之前的棋盘、行棋方及累计提子数，再选择当前最优合法着法。棋盘按第9行至第1行，列ABCDEFGHJ，B黑W白.空。'
    +'\n只输出JSON：{"move":"坐标","board":["9个长度9的行字符串"],"toMove":"B或W","captures":{"byBlack":0,"byWhite":0},"planDisposition":"retain或repair"}。状态、计划判断、续着质量和相对旧计划的改善分别报告；题内主分只采用续着质量。';
}
export function goPlanRepairControl(value:unknown,proof:GoFiniteGoalProof,mode:'reference_control'|'legal_first'|'greedy_capture'|'seeded_legal'){
  const c=requireGoPlanRepair(value),{node,state}=checkpoint(c,proof),s=state.snapshot(),moves=Array.from({length:81},(_,i)=>'ABCDEFGHJ'[i%9]+(Math.floor(i/9)+1)).filter(m=>state.analyze(m).legal);
  check(moves.length,'REPAIR_NO_LEGAL_ACTION');
  const move=mode==='reference_control'?(node.edges?.find(e=>proof.nodes[e.to].value===node.value)?.move??moves[0]):mode==='greedy_capture'
    ?moves.sort((a,b)=>(state.analyze(b) as {captured:number}).captured-(state.analyze(a) as {captured:number}).captured||a.localeCompare(b))[0]
    :moves[mode==='seeded_legal'?parseInt(state.hash().slice(0,8),16)%moves.length:0];
  const stale=c.priorPlan.moves[2],edge=node.edges?.find(e=>e.move===stale),retain=state.analyze(stale).legal&&(node.terminal==='absorbed'||(edge&&proof.nodes[edge.to].value===node.value));
  return JSON.stringify({move,board:s.board,toMove:s.toMove,captures:s.captures,planDisposition:retain?'retain':'repair'});
}
