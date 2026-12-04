import type { GoColor,GoPosition,GoContract } from '@zxbench/types';
import { isDeepStrictEqual } from 'node:util';
import { GoState,GoDatasetError,indexCoordinate,coordinateIndex,GO_RULES_VERSION } from './state.js';
import { requireGoContract } from './contract.js';
import { parseGoDecision } from './decisionScoring.js';
import { goEvidenceHash } from './katagoProtocol.js';

export const GO_FINITE_GOAL_VERSION='go-finite-goal-v1' as const;
export interface GoFiniteGoalContract {
  version:typeof GO_FINITE_GOAL_VERSION;
  go:GoContract;
  objective:{metric:'capture_original'|'preserve_original';actor:GoColor;targets:string[];horizonPlies:1|3};
  proofBudget:{maxNodes:number};
}
interface ProofNode {
  stateHash:string;remaining:number;removed:number[];value:number;
  terminal?:'horizon'|'absorbed'|'no_actions';
  mode?:'complete'|'upper_witness'|'lower_witness';edges?:Array<{move:string;to:string}>;
}
export interface GoFiniteGoalProof {
  schemaVersion:1;purpose:'finite-horizon-adversarial-go-proof';version:typeof GO_FINITE_GOAL_VERSION;
  rulesVersion:typeof GO_RULES_VERSION;contract:GoFiniteGoalContract;contractHash:string;
  root:string;nodes:Record<string,ProofNode>;nodeCount:number;searchNodeCount:number;optimalValue:number;
  actions:Array<{move:string;value:number}>;proofHash:string;
}
const check=(ok:unknown,code:string):void=>{if(!ok)throw new GoDatasetError(code,code);};
export function requireGoFiniteGoal(value:unknown):GoFiniteGoalContract {
  const c=value as GoFiniteGoalContract;
  check(c&&c.version===GO_FINITE_GOAL_VERSION&&isDeepStrictEqual(Object.keys(c).sort(),['go','objective','proofBudget','version']), 'FINITE_GOAL_CONTRACT');
  const {contract,state}=requireGoContract({go:c.go});
  check(contract.task.kind==='move_selection'&&!contract.task.allowPass&&!state.ended,'FINITE_GOAL_TASK');
  check(c.objective&&isDeepStrictEqual(Object.keys(c.objective).sort(),['actor','horizonPlies','metric','targets'])
    &&['capture_original','preserve_original'].includes(c.objective.metric)&&c.objective.actor===state.toMove
    &&[1,3].includes(c.objective.horizonPlies)&&Array.isArray(c.objective.targets)&&c.objective.targets.length>0&&c.objective.targets.length<=16
    &&new Set(c.objective.targets).size===c.objective.targets.length,'FINITE_GOAL_OBJECTIVE');
  check(c.proofBudget&&Object.keys(c.proofBudget).length===1&&Number.isSafeInteger(c.proofBudget.maxNodes)
    &&c.proofBudget.maxNodes>=100&&c.proofBudget.maxNodes<=100000,'FINITE_GOAL_BUDGET');
  const targetColor=c.objective.metric==='preserve_original'?c.objective.actor:c.objective.actor==='B'?'W':'B',board=[...state.snapshot().board].reverse().join('');
  check(c.objective.targets.every(move=>{const index=coordinateIndex(move);return index!==null&&board[index]===targetColor;}),'FINITE_GOAL_TARGET');
  return {...structuredClone(c),go:contract};
}
const legalMoves=(state:GoState)=>Array.from({length:81},(_,i)=>indexCoordinate(i)).filter(m=>state.analyze(m).legal);
function removedAfter(state:GoState,c:GoFiniteGoalContract,previous:number[]){
  const board=[...state.snapshot().board].reverse().join(''),color=c.objective.metric==='preserve_original'?c.objective.actor:c.objective.actor==='B'?'W':'B';
  return c.objective.targets.map((m,i)=>i).filter(i=>previous.includes(i)||board[coordinateIndex(c.objective.targets[i])!]!==color);
}
const utility=(c:GoFiniteGoalContract,removed:number[])=>c.objective.metric==='capture_original'?removed.length:c.objective.targets.length-removed.length;
const nodeId=(state:GoState,remaining:number,removed:number[])=>goEvidenceHash({stateHash:state.hash(),remaining,removed});
function nextState(state:GoState,move:string){const next=new GoState(state.snapshot().position);check(next.play(move).legal,'FINITE_GOAL_ILLEGAL_EDGE');return next;}

/** Exhaustive minimax, with pruning only at proved global bounds. No heuristic estimate or external engine is used. */
export function createGoFiniteGoalProof(value:unknown,signal?:AbortSignal,completePath:string[]=[]):GoFiniteGoalProof {
  const c=requireGoFiniteGoal(value),nodes:Record<string,ProofNode>={},total=c.objective.targets.length;let searchNodeCount=0;
  // Opt-in coverage of submitted prefixes for sequence grading. The default v1
  // certificate and its hashes are unchanged; values still cover ALL legal moves.
  const required=new Set<string>(),pathState=new GoState(c.go.position);let pathRemoved:number[]=[];
  check(completePath.length<=c.objective.horizonPlies,'FINITE_GOAL_PATH_LENGTH');
  for(let i=0;i<=completePath.length;i++){
    required.add(nodeId(pathState,c.objective.horizonPlies-i,pathRemoved));
    if(i<completePath.length){check(pathState.play(completePath[i]).legal&&completePath[i]!=='pass','FINITE_GOAL_PATH_ILLEGAL');pathRemoved=removedAfter(pathState,c,pathRemoved);}
  }
  const solve=(state:GoState,remaining:number,removed:number[],root=false):string=>{
    if(signal?.aborted)throw new GoDatasetError('FINITE_GOAL_CANCELLED','FINITE_GOAL_CANCELLED');
    const id=nodeId(state,remaining,removed);if(nodes[id])return id;
    check(searchNodeCount++<c.proofBudget.maxNodes,'FINITE_GOAL_NODE_LIMIT');
    const current=utility(c,removed),node:ProofNode={stateHash:state.hash(),remaining,removed,value:current};nodes[id]=node;
    if(!remaining){node.terminal='horizon';return id;}
    if(removed.length===total){node.terminal='absorbed';return id;}
    const legal=legalMoves(state);if(!legal.length){node.terminal='no_actions';return id;}
    const maximize=state.toMove===c.objective.actor;
    // Captures and target-adjacent actions first; this changes proof size, never the legal action set.
    const priority=(m:string)=>{
      const at=coordinateIndex(m)!;return (state.analyze(m) as {captured?:number}).captured!*100
        +c.objective.targets.reduce((n,t)=>{const x=coordinateIndex(t)!;return n+(Math.abs(at%9-x%9)+Math.abs(Math.floor(at/9)-Math.floor(x/9))<=1?1:0);},0);
    };
    const priorities=new Map(legal.map(m=>[m,priority(m)])),ordered=[...legal].sort((a,b)=>priorities.get(b)!-priorities.get(a)!||a.localeCompare(b));node.edges=[];
    let best=maximize?0:total;
    for(const move of ordered){
      const next=nextState(state,move),to=solve(next,remaining-1,removedAfter(next,c,removed));node.edges.push({move,to});
      best=maximize?Math.max(best,nodes[to].value):Math.min(best,nodes[to].value);
      if(!root&&!required.has(id)&&((maximize&&best===total)||(!maximize&&best===0))){
        node.mode=maximize?'upper_witness':'lower_witness';node.edges=[{move,to}];node.value=best;return id;
      }
    }
    node.mode='complete';node.value=best;return id;
  };
  const root=solve(new GoState(c.go.position),c.objective.horizonPlies,[],true),actions=(nodes[root].edges??[]).map(e=>({move:e.move,value:nodes[e.to].value})).sort((a,b)=>a.move.localeCompare(b.move));
  const reachable=new Set<string>(),visit=(id:string)=>{if(reachable.has(id))return;reachable.add(id);for(const edge of nodes[id].edges??[])visit(edge.to);};visit(root);
  for(const id of Object.keys(nodes))if(!reachable.has(id))delete nodes[id];
  const body={schemaVersion:1 as const,purpose:'finite-horizon-adversarial-go-proof' as const,version:GO_FINITE_GOAL_VERSION,
    rulesVersion:GO_RULES_VERSION,contract:c,contractHash:goEvidenceHash(c),root,nodes,nodeCount:Object.keys(nodes).length,searchNodeCount,optimalValue:nodes[root].value,actions};
  return {...body,proofHash:goEvidenceHash(body)};
}

/** Check the certificate's transitions, exhaustive opponent coverage and bound witnesses without repeating its search. */
export function verifyGoFiniteGoalProof(proof:GoFiniteGoalProof):GoFiniteGoalProof {
  const {proofHash,...body}=proof,c=requireGoFiniteGoal(proof.contract),total=c.objective.targets.length;
  check(goEvidenceHash(body)===proofHash&&proof.schemaVersion===1&&proof.version===GO_FINITE_GOAL_VERSION
    &&proof.rulesVersion===GO_RULES_VERSION&&proof.purpose==='finite-horizon-adversarial-go-proof'&&proof.contractHash===goEvidenceHash(c),'FINITE_GOAL_PROOF_INTEGRITY');
  check(proof.nodeCount===Object.keys(proof.nodes).length&&Number.isSafeInteger(proof.searchNodeCount)
    &&proof.searchNodeCount>=proof.nodeCount&&proof.searchNodeCount<=c.proofBudget.maxNodes,'FINITE_GOAL_PROOF_BUDGET');
  const visited=new Set<string>();
  const verify=(id:string,state:GoState,remaining:number,removed:number[],root=false):number=>{
    check(id===nodeId(state,remaining,removed),'FINITE_GOAL_PROOF_STATE');const node=proof.nodes[id];
    check(node&&node.stateHash===state.hash()&&node.remaining===remaining&&isDeepStrictEqual(node.removed,removed)
      &&Number.isInteger(node.value)&&node.value>=0&&node.value<=total,'FINITE_GOAL_PROOF_NODE');
    if(visited.has(id))return node.value;visited.add(id);
    const legal=remaining?legalMoves(state):[],terminal=!remaining?'horizon':removed.length===total?'absorbed':!legal.length?'no_actions':undefined;
    if(terminal){check(node.terminal===terminal&&!node.mode&&!node.edges&&node.value===utility(c,removed),'FINITE_GOAL_PROOF_LEAF');return node.value;}
    check(!node.terminal&&node.edges?.length&&new Set(node.edges!.map(e=>e.move)).size===node.edges!.length,'FINITE_GOAL_PROOF_EDGES');
    const maximize=state.toMove===c.objective.actor;
    if(node.mode==='complete')check(isDeepStrictEqual(node.edges!.map(e=>e.move).sort(),[...legal].sort()),'FINITE_GOAL_PROOF_COVERAGE');
    else check(!root&&node.edges!.length===1&&node.mode===(maximize?'upper_witness':'lower_witness'),'FINITE_GOAL_PROOF_WITNESS');
    const values=node.edges!.map(edge=>{check(legal.includes(edge.move),'FINITE_GOAL_PROOF_ILLEGAL');const next=nextState(state,edge.move);
      return verify(edge.to,next,remaining-1,removedAfter(next,c,removed));});
    const expected=maximize?Math.max(...values):Math.min(...values);
    check(node.value===expected&&(node.mode==='complete'||node.value===(maximize?total:0)),'FINITE_GOAL_PROOF_VALUE');return expected;
  };
  const optimal=verify(proof.root,new GoState(c.go.position),c.objective.horizonPlies,[],true),
    actions=(proof.nodes[proof.root].edges??[]).map(e=>({move:e.move,value:proof.nodes[e.to].value})).sort((a,b)=>a.move.localeCompare(b.move));
  check(isDeepStrictEqual(proof.actions,actions)&&proof.optimalValue===optimal,'FINITE_GOAL_PROOF_ACTION_VALUES');
  check(visited.size===proof.nodeCount,'FINITE_GOAL_UNREACHABLE_NODES');
  return proof;
}

export function gradeGoFiniteGoal(proof:GoFiniteGoalProof,rawOutput:string){
  verifyGoFiniteGoalProof(proof);const parsed=parseGoDecision(rawOutput),state=new GoState(proof.contract.go.position);
  const move=parsed.valid?parsed.answer.move:null,legal=move!==null?state.analyze(move).legal:null,
    action=move===null?undefined:proof.actions.find(a=>a.move===move);
  const valid=parsed.valid&&legal&&move!=='pass'&&!!action;
  // No discrimination means the fixture is unsuitable for scoring, rather than an automatic full score.
  const discriminates=proof.actions.some(a=>a.value<proof.optimalValue)&&proof.optimalValue>0;
  const content={schemaVersion:1,purpose:'finite-goal-decision-grade',version:GO_FINITE_GOAL_VERSION,proofHash:proof.proofHash,
    rawOutput,outputHash:goEvidenceHash(rawOutput),protocolValid:parsed.valid,legal,
    status:!valid?'measured':discriminates?'measured':'unmeasured',score:!valid?0:discriminates?100*action!.value/proof.optimalValue:null,
    value:valid?action!.value:null,optimalValue:proof.optimalValue,
    errors:!parsed.valid?parsed.errors:!legal?['ILLEGAL_MOVE']:move==='pass'?['TASK_ACTION_FORBIDDEN']:!discriminates?['FINITE_GOAL_NO_DISCRIMINATION']:[],
    engineEstimate:false,scope:'declared-targets-within-declared-horizon',formalRankingReady:false};
  return {...content,gradeHash:goEvidenceHash(content)};
}

export function goFiniteGoalPrompt(value:unknown){
  const c=requireGoFiniteGoal(value),state=new GoState(c.go.position);
  return `这是9×9围棋有限目标对抗任务。当前行动方${state.toMove}，坐标A–H、J（跳过I），A1在左下。面积计分，贴目7.5，禁自杀，位置超级劫。双方均禁止pass。
起始摆子${JSON.stringify(c.go.position.initialStones)}，初始行棋方${c.go.position.initialPlayer}，完整真实历史${JSON.stringify(c.go.position.moves)}。
${c.go.observation==='full_board'?`当前棋盘第9行至第1行：${JSON.stringify(state.snapshot().board)}。`:''}
目标：在接下来${c.objective.horizonPlies}手（双方落子合计）内，${c.objective.metric==='capture_original'?'尽量吃掉':'尽量保留'}原本位于${JSON.stringify(c.objective.targets)}的棋子。原子一旦被提走，后来在同一坐标补子不算恢复。对手会选择使你的目标结果最差的合法应手。只比较上述目标棋子的数量；不评价整盘胜负或其他棋子的收益。
请选择当前最优合法着法，仅输出含 move 字段的JSON对象，move 的值为你选择的大写坐标字符串。可选confidence和rationale不影响动作得分。输出预算${c.go.budget.perTurnMaxOutputTokens}token。`;
}
