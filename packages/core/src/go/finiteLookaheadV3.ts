// Separate v3 certificate. Frozen v1 contracts and proof semantics remain unchanged.
import type { GoColor,GoPosition,GoContract } from '@zxbench/types';
import { isDeepStrictEqual } from 'node:util';
import { GoState,GoDatasetError,indexCoordinate,coordinateIndex,GO_RULES_VERSION } from './state.js';
import { requireGoContract } from './contract.js';
import { parseGoDecision } from './decisionScoring.js';
import { goEvidenceHash } from './katagoProtocol.js';

export const GO_LOOKAHEAD_VERSION='go-finite-lookahead-v3' as const;
export interface GoLookaheadContract {
  version:typeof GO_LOOKAHEAD_VERSION;
  go:GoContract;
  objective:{metric:'capture_original'|'preserve_original';actor:GoColor;targets:string[];horizonPlies:1|3|5|7|9};
  proofBudget:{maxNodes:number};
}
interface ProofNode {
  stateHash:string;remaining:number;removed:number[];value:number;
  terminal?:'horizon'|'absorbed'|'no_actions';
  mode?:'complete'|'upper_witness'|'lower_witness';edges?:Array<{move:string;to:string}>;
}
export interface GoLookaheadProof {
  schemaVersion:1;purpose:'finite-lookahead-go-proof-v3';version:typeof GO_LOOKAHEAD_VERSION;
  rulesVersion:typeof GO_RULES_VERSION;contract:GoLookaheadContract;contractHash:string;
  root:string;nodes:Record<string,ProofNode>;nodeCount:number;searchNodeCount:number;optimalValue:number;
  actions:Array<{move:string;value:number}>;proofHash:string;
}
const check=(ok:unknown,code:string):void=>{if(!ok)throw new GoDatasetError(code,code);};
export function requireGoLookahead(value:unknown):GoLookaheadContract {
  const c=value as GoLookaheadContract;
  check(c&&c.version===GO_LOOKAHEAD_VERSION&&isDeepStrictEqual(Object.keys(c).sort(),['go','objective','proofBudget','version']), 'LOOKAHEAD_CONTRACT');
  const {contract,state}=requireGoContract({go:c.go});
  check(contract.task.kind==='move_selection'&&!contract.task.allowPass&&!state.ended,'LOOKAHEAD_TASK');
  check(c.objective&&isDeepStrictEqual(Object.keys(c.objective).sort(),['actor','horizonPlies','metric','targets'])
    &&['capture_original','preserve_original'].includes(c.objective.metric)&&c.objective.actor===state.toMove
    &&[1,3,5,7,9].includes(c.objective.horizonPlies)&&Array.isArray(c.objective.targets)&&c.objective.targets.length>0&&c.objective.targets.length<=16
    &&new Set(c.objective.targets).size===c.objective.targets.length,'LOOKAHEAD_OBJECTIVE');
  check(c.proofBudget&&Object.keys(c.proofBudget).length===1&&Number.isSafeInteger(c.proofBudget.maxNodes)
    &&c.proofBudget.maxNodes>=100&&c.proofBudget.maxNodes<=100000,'LOOKAHEAD_BUDGET');
  const targetColor=c.objective.metric==='preserve_original'?c.objective.actor:c.objective.actor==='B'?'W':'B',board=[...state.snapshot().board].reverse().join('');
  check(c.objective.targets.every(move=>{const index=coordinateIndex(move);return index!==null&&board[index]===targetColor;}),'LOOKAHEAD_TARGET');
  return {...structuredClone(c),go:contract};
}
const legalMoves=(state:GoState)=>Array.from({length:81},(_,i)=>indexCoordinate(i)).filter(m=>state.analyze(m).legal);
function removedAfter(state:GoState,c:GoLookaheadContract,previous:number[]){
  const board=[...state.snapshot().board].reverse().join(''),color=c.objective.metric==='preserve_original'?c.objective.actor:c.objective.actor==='B'?'W':'B';
  return c.objective.targets.map((m,i)=>i).filter(i=>previous.includes(i)||board[coordinateIndex(c.objective.targets[i])!]!==color);
}
const utility=(c:GoLookaheadContract,removed:number[])=>c.objective.metric==='capture_original'?removed.length:c.objective.targets.length-removed.length;
const nodeId=(state:GoState,remaining:number,removed:number[])=>goEvidenceHash({stateHash:state.hash(),remaining,removed});
function nextState(state:GoState,move:string){const next=new GoState(state.snapshot().position);check(next.play(move).legal,'LOOKAHEAD_ILLEGAL_EDGE');return next;}

/** Exhaustive minimax, with pruning only at proved global bounds. No heuristic estimate or external engine is used. */
export function createGoLookaheadProof(value:unknown,signal?:AbortSignal):GoLookaheadProof {
  const c=requireGoLookahead(value),nodes:Record<string,ProofNode>={},total=c.objective.targets.length;let searchNodeCount=0;
  const solve=(state:GoState,remaining:number,removed:number[],root=false):string=>{
    if(signal?.aborted)throw new GoDatasetError('LOOKAHEAD_CANCELLED','LOOKAHEAD_CANCELLED');
    const id=nodeId(state,remaining,removed);if(nodes[id])return id;
    check(searchNodeCount++<c.proofBudget.maxNodes,'LOOKAHEAD_NODE_LIMIT');
    const current=utility(c,removed),node:ProofNode={stateHash:state.hash(),remaining,removed,value:current};nodes[id]=node;
    if(!remaining){node.terminal='horizon';return id;}
    if(removed.length===total){node.terminal='absorbed';return id;}
    const legal=legalMoves(state);if(!legal.length){node.terminal='no_actions';return id;}
    const maximize=state.toMove===c.objective.actor, upper=c.objective.metric==='preserve_original'?total-removed.length:total, lower=c.objective.metric==='capture_original'?removed.length:0;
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
      if(!root&&((maximize&&best===upper)||(!maximize&&best===lower))){
        node.mode=maximize?'upper_witness':'lower_witness';node.edges=[{move,to}];node.value=best;return id;
      }
    }
    node.mode='complete';node.value=best;return id;
  };
  const root=solve(new GoState(c.go.position),c.objective.horizonPlies,[],true),actions=(nodes[root].edges??[]).map(e=>({move:e.move,value:nodes[e.to].value})).sort((a,b)=>a.move.localeCompare(b.move));
  const reachable=new Set<string>(),visit=(id:string)=>{if(reachable.has(id))return;reachable.add(id);for(const edge of nodes[id].edges??[])visit(edge.to);};visit(root);
  for(const id of Object.keys(nodes))if(!reachable.has(id))delete nodes[id];
  const body={schemaVersion:1 as const,purpose:'finite-lookahead-go-proof-v3' as const,version:GO_LOOKAHEAD_VERSION,
    rulesVersion:GO_RULES_VERSION,contract:c,contractHash:goEvidenceHash(c),root,nodes,nodeCount:Object.keys(nodes).length,searchNodeCount,optimalValue:nodes[root].value,actions};
  return {...body,proofHash:goEvidenceHash(body)};
}

/** Check the certificate's transitions, exhaustive opponent coverage and bound witnesses without repeating its search. */
export function verifyGoLookaheadProof(proof:GoLookaheadProof):GoLookaheadProof {
  const {proofHash,...body}=proof,c=requireGoLookahead(proof.contract),total=c.objective.targets.length;
  check(goEvidenceHash(body)===proofHash&&proof.schemaVersion===1&&proof.version===GO_LOOKAHEAD_VERSION
    &&proof.rulesVersion===GO_RULES_VERSION&&proof.purpose==='finite-lookahead-go-proof-v3'&&proof.contractHash===goEvidenceHash(c),'LOOKAHEAD_PROOF_INTEGRITY');
  check(proof.nodeCount===Object.keys(proof.nodes).length&&Number.isSafeInteger(proof.searchNodeCount)
    &&proof.searchNodeCount>=proof.nodeCount&&proof.searchNodeCount<=c.proofBudget.maxNodes,'LOOKAHEAD_PROOF_BUDGET');
  const visited=new Set<string>();
  const verify=(id:string,state:GoState,remaining:number,removed:number[],root=false):number=>{
    check(id===nodeId(state,remaining,removed),'LOOKAHEAD_PROOF_STATE');const node=proof.nodes[id];
    check(node&&node.stateHash===state.hash()&&node.remaining===remaining&&isDeepStrictEqual(node.removed,removed)
      &&Number.isInteger(node.value)&&node.value>=0&&node.value<=total,'LOOKAHEAD_PROOF_NODE');
    if(visited.has(id))return node.value;visited.add(id);
    const legal=remaining?legalMoves(state):[],terminal=!remaining?'horizon':removed.length===total?'absorbed':!legal.length?'no_actions':undefined;
    if(terminal){check(node.terminal===terminal&&!node.mode&&!node.edges&&node.value===utility(c,removed),'LOOKAHEAD_PROOF_LEAF');return node.value;}
    check(!node.terminal&&node.edges?.length&&new Set(node.edges!.map(e=>e.move)).size===node.edges!.length,'LOOKAHEAD_PROOF_EDGES');
    const maximize=state.toMove===c.objective.actor, upper=c.objective.metric==='preserve_original'?total-removed.length:total, lower=c.objective.metric==='capture_original'?removed.length:0;
    if(node.mode==='complete')check(isDeepStrictEqual(node.edges!.map(e=>e.move).sort(),[...legal].sort()),'LOOKAHEAD_PROOF_COVERAGE');
    else check(!root&&node.edges!.length===1&&node.mode===(maximize?'upper_witness':'lower_witness'),'LOOKAHEAD_PROOF_WITNESS');
    const values=node.edges!.map(edge=>{check(legal.includes(edge.move),'LOOKAHEAD_PROOF_ILLEGAL');const next=nextState(state,edge.move);
      return verify(edge.to,next,remaining-1,removedAfter(next,c,removed));});
    const expected=maximize?Math.max(...values):Math.min(...values);
    check(node.value===expected&&(node.mode==='complete'||node.value===(maximize?upper:lower)),'LOOKAHEAD_PROOF_VALUE');return expected;
  };
  const optimal=verify(proof.root,new GoState(c.go.position),c.objective.horizonPlies,[],true),
    actions=(proof.nodes[proof.root].edges??[]).map(e=>({move:e.move,value:proof.nodes[e.to].value})).sort((a,b)=>a.move.localeCompare(b.move));
  check(isDeepStrictEqual(proof.actions,actions)&&proof.optimalValue===optimal,'LOOKAHEAD_PROOF_ACTION_VALUES');
  check(visited.size===proof.nodeCount,'LOOKAHEAD_UNREACHABLE_NODES');
  return proof;
}

export function gradeGoLookahead(proof:GoLookaheadProof,rawOutput:string){
  verifyGoLookaheadProof(proof);const parsed=parseGoDecision(rawOutput),state=new GoState(proof.contract.go.position);
  const move=parsed.valid?parsed.answer.move:null,legal=move!==null?state.analyze(move).legal:null,
    action=move===null?undefined:proof.actions.find(a=>a.move===move);
  const valid=parsed.valid&&legal&&move!=='pass'&&!!action;
  // No discrimination means the fixture is unsuitable for scoring, rather than an automatic full score.
  const discriminates=proof.actions.some(a=>a.value<proof.optimalValue)&&proof.optimalValue>0;
  const content={schemaVersion:1,purpose:'finite-lookahead-decision-grade-v3',version:GO_LOOKAHEAD_VERSION,proofHash:proof.proofHash,
    rawOutput,outputHash:goEvidenceHash(rawOutput),protocolValid:parsed.valid,legal,
    status:!valid?'measured':discriminates?'measured':'unmeasured',score:!valid?0:discriminates?100*action!.value/proof.optimalValue:null,
    value:valid?action!.value:null,optimalValue:proof.optimalValue,
    errors:!parsed.valid?parsed.errors:!legal?['ILLEGAL_MOVE']:move==='pass'?['TASK_ACTION_FORBIDDEN']:!discriminates?['LOOKAHEAD_NO_DISCRIMINATION']:[],
    engineEstimate:false,scope:'declared-targets-within-declared-horizon',formalRankingReady:false};
  return {...content,gradeHash:goEvidenceHash(content)};
}

export function goLookaheadPrompt(value:unknown){
  const c=requireGoLookahead(value),state=new GoState(c.go.position);
  return `这是9×9围棋有限目标对抗任务。当前行动方${state.toMove}，坐标A–H、J（跳过I），A1在左下。面积计分，贴目7.5，禁自杀，位置超级劫。双方均禁止pass。
起始摆子${JSON.stringify(c.go.position.initialStones)}，初始行棋方${c.go.position.initialPlayer}，完整真实历史${JSON.stringify(c.go.position.moves)}。
${c.go.observation==='full_board'?`当前棋盘第9行至第1行：${JSON.stringify(state.snapshot().board)}。`:''}
目标：在接下来${c.objective.horizonPlies}手（双方落子合计）内，${c.objective.metric==='capture_original'?'尽量吃掉':'尽量保留'}原本位于${JSON.stringify(c.objective.targets)}的棋子。原子一旦被提走，后来在同一坐标补子不算恢复。对手会选择使你的目标结果最差的合法应手。只比较上述目标棋子的数量；不评价整盘胜负或其他棋子的收益。
请选择当前最优合法着法，仅输出含 move 字段的JSON对象，move 的值为你选择的大写坐标字符串。可选confidence和rationale不影响动作得分。输出预算${c.go.budget.perTurnMaxOutputTokens}token。`;
}
