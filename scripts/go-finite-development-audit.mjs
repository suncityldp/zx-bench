// New exact-target diagnostic for every original development mother.
// This never grants or changes the historical KataGo qualification.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {GoState,goPositionFeatures,goDevelopmentStateGold,createGoFiniteGoalProof,verifyGoFiniteGoalProof,gradeGoFiniteGoal,goFiniteGoalPrompt} from '../packages/core/dist/index.js';
import {goEvidenceHash as hash} from '../packages/core/dist/go/katagoProtocol.js';
import {IndependentGoState,independentCoordinates} from './lib/go-independent-state.mjs';
const check=(v,c)=>{if(!v)throw Error(c);};
export const FINITE_DEVELOPMENT_POLICY=Object.freeze({version:'go-finite-development-audit-v1',source:'data/pilots/dsr-go-v1/development-phase5-v4-gpu/public/corpus.json',priorAudit:'data/pilots/dsr-go-v1/development-phase5-v4-gpu/reference/audit.json',motherCount:30,horizonPlies:3,maxNodes:18000,maxFullScoreFraction:.35,maxShortcutScore:85,sourceExposure:'previously-public-development',qualification:'separate-exact-target-diagnostic-not-historical-reference-repair',formalRankingReady:false});
export function selectFiniteObjective(m,position){const s=new GoState(position),board=[...s.snapshot().board].reverse().join(''),coordinate=m=>'ABCDEFGHJ'.indexOf(m[0])+9*(Number(m[1])-1),original=m.targetStones??[];
 if(original.length&&original.every(t=>board[coordinate(t)]===s.toMove))return {metric:'preserve_original',actor:s.toMove,targets:original,horizonPlies:3,selection:'original-surviving-group'};
 const groups=goPositionFeatures(position).groups,own=groups.filter(g=>g.color===s.toMove&&g.liberties.length<=2&&g.stones.length<=12).sort((a,b)=>a.liberties.length-b.liberties.length||b.stones.length-a.stones.length||a.stones[0].localeCompare(b.stones[0]));
 const enemy=groups.filter(g=>g.color!==s.toMove&&g.liberties.length<=2&&g.stones.length<=12).sort((a,b)=>a.liberties.length-b.liberties.length||b.stones.length-a.stones.length||a.stones[0].localeCompare(b.stones[0]));
 const list=own.length?own:enemy;check(list.length,'FINITE_DEVELOPMENT_NO_TARGET');let targets=[];for(const g of list.slice(0,2))if(targets.length+g.stones.length<=16)targets.push(...g.stones);
 return {metric:own.length?'preserve_original':'capture_original',actor:s.toMove,targets:targets.sort(),horizonPlies:3,selection:original.length?'new-future-target-after-irreversible-loss':'predeclared-weak-group-selection'};
}
export function independentFiniteCertificate(proof){verifyGoFiniteGoalProof(proof);const visited=new Set();let states=0,actions=0;const c=proof.contract,targetColor=c.objective.metric==='preserve_original'?c.objective.actor:c.objective.actor==='B'?'W':'B';
 const walk=(id,p,removed=[])=>{if(visited.has(id))return;visited.add(id);const oracle=new IndependentGoState(p),n=proof.nodes[id],s=new GoState(p);
  check(isDeepStrictEqual(oracle.answer([]),s.answer([])),'FINITE_DEVELOPMENT_STATE_MISMATCH');check(isDeepStrictEqual(n.removed,removed),'FINITE_DEVELOPMENT_TARGET_REMOVAL');states++;
  if(n.terminal){const value=c.objective.metric==='preserve_original'?c.objective.targets.length-removed.length:removed.length;check(n.value===value,'FINITE_DEVELOPMENT_TERMINAL_UTILITY');return;}
  const legal=independentCoordinates.filter(m=>oracle.analyze(m).legal).sort();actions+=81;if(n.mode==='complete')check(isDeepStrictEqual(n.edges.map(e=>e.move).sort(),legal),'FINITE_DEVELOPMENT_COVERAGE');
  for(const e of n.edges){check(legal.includes(e.move),'FINITE_DEVELOPMENT_ILLEGAL_EDGE');const next={...p,moves:[...p.moves,[oracle.player,e.move]]},after=new IndependentGoState(next);const gone=c.objective.targets.map((t,i)=>i).filter(i=>removed.includes(i)||after.board.get(c.objective.targets[i])!==targetColor);walk(e.to,next,gone);}
 };walk(proof.root,c.go.position);check(visited.size===proof.nodeCount,'FINITE_DEVELOPMENT_INDEPENDENT_REACHABILITY');return {states,actions,oracle:'go-map-union-find-psk-v1',independentImplementation:true};
}
export function finiteAdmission(proof){const s=new GoState(proof.contract.go.position),legal=proof.actions.map(a=>a.move).sort(),greedy=[...legal].sort((a,b)=>s.analyze(b).captured-s.analyze(a).captured||a.localeCompare(b))[0];
 const controls=[{name:'first-legal',move:legal[0]},{name:'immediate-capture',move:greedy}].map(b=>({...b,grade:gradeGoFiniteGoal(proof,JSON.stringify({move:b.move}))}));
 const fraction=proof.actions.filter(a=>a.value===proof.optimalValue).length/proof.actions.length;
 return {qualified:proof.optimalValue>0&&fraction<=.35&&controls.every(b=>b.grade.score!==null&&b.grade.score<=85),fullScoreFraction:fraction,optimalValue:proof.optimalValue,legalMoves:legal.length,controls};
}
export async function buildFiniteDevelopment(directory){await fs.mkdir(directory);const c=JSON.parse(await fs.readFile(FINITE_DEVELOPMENT_POLICY.source,'utf8')),a=JSON.parse(await fs.readFile(FINITE_DEVELOPMENT_POLICY.priorAudit,'utf8')),entries=[],rejected=[];
 const sources=await Promise.all(['scripts/go-finite-development-audit.mjs','scripts/lib/go-independent-state.mjs','packages/core/dist/go/finiteGoal.js','packages/core/dist/go/developmentCorpus.js','packages/core/dist/go/state.js'].map(async p=>({path:p,hash:hash(await fs.readFile(p,'utf8'))})));
 await fs.writeFile(path.join(directory,'policy.json'),JSON.stringify({policy:FINITE_DEVELOPMENT_POLICY,sources,originalCorpusHash:c.corpusHash,originalAuditHash:a.auditHash,modelCalls:0},null,2),{flag:'wx'});
 for(const m of c.mothers){const base=c.entries.find(e=>e.motherId===m.id&&e.condition==='base'),e={motherId:m.id,group:m.group,family:m.originFamilyId,originalQuarantined:a.summary.quarantinedMotherIds.includes(m.id)};
  try{if(m.group==='state_rules'){const gold=goDevelopmentStateGold().find(g=>g.motherId===m.id).expected;check(isDeepStrictEqual(new IndependentGoState(base.contract.position).answer(base.contract.task.legalityProbes),gold),'FINITE_DEVELOPMENT_AUTHORED_GOLD');entries.push({...e,kind:'state',contract:base.contract,gold,qualified:true,scope:'authored-rule-state'});}
   else{const selected=selectFiniteObjective(m,base.contract.position),{selection,...objective}=selected,go=structuredClone(base.contract);go.task={kind:'move_selection',allowPass:false,maxModelTurns:1,legalityProbes:[]};go.budget={perTurnMaxOutputTokens:100000,maxCumulativeOutputTokens:100000,maxModelCalls:1,episodeWallTimeoutMs:600000};
    const contract={version:'go-finite-goal-v1',go,objective,proofBudget:{maxNodes:18000}},proof=createGoFiniteGoalProof(contract),admission=finiteAdmission(proof);if(!admission.qualified){rejected.push({...e,reason:'FINITE_TARGET_SHORTCUT_OR_LOW_DISCRIMINATION',admission});}
    else{const independent=independentFiniteCertificate(proof),prompt=goFiniteGoalPrompt(contract);entries.push({...e,kind:'finite',contract,proof,admission,independent,prompt,promptHash:hash(prompt),selection,qualified:true,scope:'explicit-target-count-within-three-plies'});await fs.writeFile(path.join(directory,m.id+'.private.json'),JSON.stringify(entries.at(-1)),{flag:'wx'});}}
  }catch(err){rejected.push({...e,reason:err.code??err.message});}
  await fs.writeFile(path.join(directory,'progress.json'),JSON.stringify({processed:entries.length+rejected.length,qualified:entries.map(e=>e.motherId),rejected:rejected.map(e=>({motherId:e.motherId,reason:e.reason})),modelCalls:0}));console.log(JSON.stringify({phase:'exact-target-audit',motherId:m.id,qualified:entries.length,rejected:rejected.length}));}
 const body={version:FINITE_DEVELOPMENT_POLICY.version,policy:FINITE_DEVELOPMENT_POLICY,sources,originalCorpusHash:c.corpusHash,originalAuditHash:a.auditHash,originalMotherIds:c.mothers.map(m=>m.id),entries,rejected,modelCalls:0,qualifiedMothers:entries.length,plannedMothers:30,qualificationGrantedToHistoricalAudit:false,formalRankingReady:false};
 const out={...body,corpusHash:hash(body)};await fs.writeFile(path.join(directory,'corpus.private.json'),JSON.stringify(out),{flag:'wx'});console.log(JSON.stringify({corpusHash:out.corpusHash,qualified:entries.length,rejected:rejected.length,historicalQualificationChanged:false}));return out;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))buildFiniteDevelopment(process.argv[2]).catch(e=>{console.error(e.code??e.message);process.exitCode=1;});
