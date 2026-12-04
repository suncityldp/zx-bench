// Fixed-seed, model-free screening. Rejected fixtures remain in the screening log.
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {GoState,coordinateIndex,indexCoordinate} from '../packages/core/dist/go/state.js';
import {authoredGoFiniteGoal} from '../packages/core/dist/go/finiteSources.js';
import {createGoLookaheadProof,verifyGoLookaheadProof,goLookaheadPrompt} from '../packages/core/dist/go/finiteLookaheadV3.js';
import {goEvidenceHash} from '../packages/core/dist/go/katagoProtocol.js';
import {IndependentGoState,independentCoordinates} from './lib/go-independent-state.mjs';
import {isDeepStrictEqual} from 'node:util';

export const CHALLENGE_VERSION='go-branch-challenge-v1';
export const budget={perTurnMaxOutputTokens:16000,maxCumulativeOutputTokens:16000,maxModelCalls:1,episodeWallTimeoutMs:300000};
function rng(seed){let x=seed>>>0;return()=>{x^=x<<13;x^=x>>>17;x^=x<<5;return(x>>>0)/4294967296;};}
function groups(state){
  const board=[...state.snapshot().board].reverse().join(''),seen=new Set(),out=[];
  for(let i=0;i<81;i++)if(board[i]!=='.'&&!seen.has(i)){
    const stones=[],libs=new Set(),todo=[i];seen.add(i);
    while(todo.length){const at=todo.pop();stones.push(indexCoordinate(at));
      const ns=[...(at%9?[at-1]:[]),...(at%9<8?[at+1]:[]),...(at>=9?[at-9]:[]),...(at<72?[at+9]:[])];
      for(const n of ns)if(board[n]==='.')libs.add(indexCoordinate(n));else if(board[n]===board[i]&&!seen.has(n)){seen.add(n);todo.push(n);}}
    out.push({color:board[i],stones:stones.sort(),liberties:[...libs].sort()});
  }return out;
}
export function procedural(seed,plies=80){
  const random=rng(seed),base=authoredGoFiniteGoal('preserve'),position={...base.go.position,initialStones:[],moves:[]},state=new GoState(position);
  for(let i=0;i<plies;i++){const legal=independentCoordinates.filter(m=>state.analyze(m).legal);if(!legal.length)break;
    // Deliberately varied legal playouts, not claimed to be strong-player midgames.
    state.play(legal[Math.floor(random()*legal.length)]);}
  const snap=state.snapshot(),initialStones=[];
  snap.board.forEach((r,y)=>[...r].forEach((c,x)=>{if(c!=='.')initialStones.push([c,'ABCDEFGHJ'[x]+(9-y)]);}));
  return {...position,initialPlayer:state.toMove,initialStones,moves:[]};
}
export function makeContract(position,metric,targets,horizon,id){
  const c=authoredGoFiniteGoal('preserve');c.version='go-finite-lookahead-v3';c.go.familyId=id;c.go.group='tactics_counterplay';
  c.go.position=position;c.go.budget={...budget};c.objective={metric,actor:position.initialPlayer,targets,horizonPlies:horizon};c.proofBudget.maxNodes=18000;return c;
}
function shortcutValues(proof){
  const state=new GoState(proof.contract.go.position),legal=proof.actions.map(a=>a.move).sort(),greedy=[...legal].sort((a,b)=>state.analyze(b).captured-state.analyze(a).captured||a.localeCompare(b));
  return [{name:'first-legal',move:legal[0]},{name:'immediate-capture',move:greedy[0]}].map(b=>({...b,value:proof.actions.find(a=>a.move===b.move).value}));
}
export function challengePrompt(c,options){
  return goLookaheadPrompt(c)+'\n此外，必须对下列每个候选着法报告同一目标、同一总手数、双方最优对抗下的精确目标数量（最差结果）：'+JSON.stringify(options)+
    '。只输出JSON：{"move":"你认为最优的当前着法","values":{各候选坐标:整数}}。values 必须覆盖所有列出的候选点，不得添加其他字段。move可选任意合法点，不限于候选列表。';
}
export function branchOptions(proof){
  const buckets=new Map();for(const a of proof.actions){if(!buckets.has(a.value))buckets.set(a.value,[]);buckets.get(a.value).push(a.move);}
  // Include the entire utility spectrum. Public choices reveal neither utility nor which are optimal.
  const options=[...buckets.values()].map(ms=>ms[Math.floor(ms.length/2)]);
  for(const b of shortcutValues(proof))if(!options.includes(b.move))options.push(b.move);
  for(const a of proof.actions)if(options.length<6&&!options.includes(a.move))options.push(a.move);
  return options.sort();
}
export function independentCertificateCheck(proof){
  verifyGoLookaheadProof(proof);let states=0,checked=0;const visited=new Set();
  const walk=(id,position)=>{if(visited.has(id))return;visited.add(id);const oracle=new IndependentGoState(position),node=proof.nodes[id];
    if(!isDeepStrictEqual(oracle.answer([]),new GoState(position).answer([])))throw Error('GO_CHALLENGE_RULE_STATE');states++;
    if(node.edges){const legal=independentCoordinates.filter(m=>oracle.analyze(m).legal);checked+=81;
      if(node.mode==='complete'&&!isDeepStrictEqual(node.edges.map(e=>e.move).sort(),legal.sort()))throw Error('GO_CHALLENGE_RULE_COVERAGE');
      for(const e of node.edges){if(!legal.includes(e.move))throw Error('GO_CHALLENGE_RULE_EDGE');walk(e.to,{...position,moves:[...position.moves,[oracle.player,e.move]]});}}
  };walk(proof.root,proof.contract.go.position);return {states,legalActionsChecked:checked,thirdPartyCertification:false};
}
export async function screen(directory){
  await fs.mkdir(directory);const accepted=[],rejected=[],seen=new Set();
  async function attempt(contract,id,source){
    const key=goEvidenceHash({position:contract.go.position,objective:contract.objective});if(seen.has(key))return;seen.add(key);
    try{const proof=createGoLookaheadProof(contract);if(!proof.actions.length){rejected.push({id,reason:'NO_ACTIONS'});return;}
      const shortcuts=shortcutValues(proof),optimal=proof.actions.filter(a=>a.value===proof.optimalValue);
      const suitable=proof.optimalValue>0&&optimal.length/proof.actions.length<=.2&&shortcuts.every(b=>b.value<proof.optimalValue)
        &&new Set(proof.actions.map(a=>a.value)).size>=2;
      if(!suitable){rejected.push({id,reason:'SHORTCUT_OR_LOW_DISCRIMINATION',optimalValue:proof.optimalValue,shortcuts,fullScoreFraction:optimal.length/proof.actions.length});return;}
      const options=branchOptions(proof),prompt=challengePrompt(contract,options),independentCheck=independentCertificateCheck(proof);
      accepted.push({id,motherId:source.motherId,source,contract,proof,options,prompt,promptHash:goEvidenceHash(prompt),shortcuts,independentCheck,
        admission:{fullScoreFraction:optimal.length/proof.actions.length,legalActions:proof.actions.length,utilityLevels:[...new Set(proof.actions.map(a=>a.value))].sort((a,b)=>a-b)}});
      console.log(JSON.stringify({accepted:id,total:accepted.length,nodes:proof.nodeCount,horizon:contract.objective.horizonPlies,metric:contract.objective.metric,levels:accepted.at(-1).admission.utilityLevels}));
    }catch(e){if(!['LOOKAHEAD_NODE_LIMIT','SETUP_NO_LIBERTIES'].includes(e.code))throw e;rejected.push({id,reason:e.code});}
    finally{await fs.writeFile(path.join(directory,'screening.json'),JSON.stringify({accepted:accepted.map(c=>c.id),rejected,modelRequests:0})+'\n');}
  }
  // Random snapshots provide different configurations; seeds are not independent source families.
  for(let seed=17011;seed<17131&&accepted.length<12;seed++){
    const position=procedural(seed,65+(seed%4)*10),state=new GoState(position),gs=groups(state);
    for(const metric of ['preserve_original','capture_original']){
      const color=metric==='preserve_original'?state.toMove:state.toMove==='B'?'W':'B',candidates=gs.filter(g=>g.color===color&&g.liberties.length<=3&&g.stones.length<=12);
      if(!candidates.length)continue;
      candidates.sort((a,b)=>a.liberties.length-b.liberties.length||b.stones.length-a.stones.length);
      const targets=[...new Set(candidates.slice(0,2).flatMap(g=>g.stones))].slice(0,16),id=`snapshot-${seed}-${metric}`;
      await attempt(makeContract(position,metric,targets,seed%3===0?5:3,id),id,{family:'seeded-legal-playout-snapshot-v1',seed,originalPlies:65+(seed%4)*10,motherId:`snapshot-${seed}`,historyResetExplicit:true});
      if(accepted.length>=12)break;
    }
    if(seed%5===0)console.log(JSON.stringify({screenedSeeds:seed-17010,accepted:accepted.length,rejected:rejected.length}));
  }
  const body={version:CHALLENGE_VERSION,conditions:accepted,conditionCount:accepted.length,motherCount:new Set(accepted.map(c=>c.motherId)).size,
    constructionFamilyCount:1,independentSourceFamilyCount:null,formalRankingReady:false,scope:'public-development-branch-comparison',budget,
    admission:{maxFullScoreFraction:.2,firstLegalAndGreedyBelowOptimal:true},rejected,modelRequests:0,
    provenance:{proofSource:goEvidenceHash(await fs.readFile('packages/core/src/go/finiteLookaheadV3.ts','utf8')),
      screeningSource:goEvidenceHash(await fs.readFile(new URL(import.meta.url),'utf8'))}};
  if(body.conditionCount<12||body.motherCount<8)throw Error('GO_CHALLENGE_INSUFFICIENT_ADMITTED');
  const corpus={...body,corpusHash:goEvidenceHash(body)};await fs.writeFile(path.join(directory,'corpus.private.json'),JSON.stringify(corpus)+'\n',{flag:'wx'});
  await fs.writeFile(path.join(directory,'candidate-inputs.json'),JSON.stringify({version:CHALLENGE_VERSION,conditions:accepted.map(c=>({id:c.id,prompt:c.prompt,promptHash:c.promptHash}))},null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({frozen:true,corpusHash:corpus.corpusHash,conditions:body.conditionCount,mothers:body.motherCount,rejected:rejected.length}));return corpus;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)screen(process.argv[2]).catch(e=>{console.error(e.message);process.exitCode=1;});
