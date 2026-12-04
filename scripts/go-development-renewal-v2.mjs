// A prospective replacement bank with exact, explicitly restricted objectives.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {GoState,goPositionFeatures,authoredGoFiniteGoal,createGoFiniteGoalProof,gradeGoPlanRepair,createGoPlanRepairProof,goPlanRepairControl,goPlanRepairPrompt,verifyGoFiniteGoalProof} from '../packages/core/dist/index.js';
import {goEvidenceHash as hash} from '../packages/core/dist/go/katagoProtocol.js';
import {procedural} from './go-challenge-screen.mjs';
import {independentFiniteCertificate,finiteAdmission} from './go-finite-development-audit.mjs';
const check=(v,c)=>{if(!v)throw Object.assign(Error(c),{code:c});};
export const RENEWAL_POLICY=Object.freeze({version:'go-development-renewal-v2',plannedMothers:30,quotas:{state:6,local_target:6,tactical:6,plan_repair:6,recovery:6},horizonPlies:3,maxNodes:18000,seeds:{tactical:88001,plan_repair:91001,recovery:94001},attemptsPerGroup:160,plies:85,maxFullScoreFraction:.35,maxShortcutScore:85,maxAttemptsPerSeed:4,modelCalls:0,formalRankingReady:false,scope:'rule-state-finite-target-decision-and-seeded-plan-repair-not-whole-board-strategy'});
const save=(d,n,v)=>fs.writeFile(path.join(d,n),JSON.stringify(v),{flag:'wx'});
const legal=s=>'ABCDEFGHJ'.split('').flatMap(c=>[1,2,3,4,5,6,7,8,9].map(r=>c+r)).filter(m=>s.analyze(m).legal).sort();
export function renewalMotherKey(p){const forms=[];for(let mirror=0;mirror<2;mirror++)for(let rotation=0;rotation<4;rotation++){
 const move=m=>{if(m==='pass')return m;let x='ABCDEFGHJ'.indexOf(m[0]),y=Number(m[1])-1;if(mirror)x=8-x;for(let i=0;i<rotation;i++)[x,y]=[8-y,x];return 'ABCDEFGHJ'[x]+(y+1);};
 forms.push(hash({...p,initialStones:p.initialStones.map(([c,m])=>[c,move(m)]).sort((a,b)=>a[1].localeCompare(b[1])),moves:p.moves.map(([c,m])=>[c,move(m)])}));}return forms.sort()[0];}
function goals(position,id){const state=new GoState(position),gs=goPositionFeatures(position).groups,out=[];
 for(const metric of ['preserve_original','capture_original']){const color=metric==='preserve_original'?state.toMove:state.toMove==='B'?'W':'B',weak=gs.filter(g=>g.color===color&&g.liberties.length<=3&&g.stones.length<=12).sort((a,b)=>a.liberties.length-b.liberties.length||b.stones.length-a.stones.length||a.stones[0].localeCompare(b.stones[0]));
  for(const count of [2,3]){const targets=weak.slice(0,count).flatMap(g=>g.stones).sort();if(!targets.length||targets.length>16)continue;const g=authoredGoFiniteGoal('capture');g.go.position=position;g.go.familyId=id;g.go.budget={perTurnMaxOutputTokens:100000,maxCumulativeOutputTokens:100000,maxModelCalls:1,episodeWallTimeoutMs:600000};g.objective={metric,actor:state.toMove,targets,horizonPlies:3};g.proofBudget.maxNodes=18000;if(!out.some(x=>hash(x.objective)===hash(g.objective)))out.push(g);}}
 return out;
}
function after(p,m){const s=new GoState(p);check(s.play(m).legal,'RENEWAL_ILLEGAL_PREFIX');return s.snapshot().position;}
function targetUtility(goal,p,gone=[]){const s=new GoState(p),board=[...s.snapshot().board].reverse().join(''),color=goal.objective.metric==='preserve_original'?goal.objective.actor:goal.objective.actor==='B'?'W':'B',removed=goal.objective.targets.map((t,i)=>i).filter(i=>gone.includes(i)||board['ABCDEFGHJ'.indexOf(goal.objective.targets[i][0])+9*(Number(goal.objective.targets[i][1])-1)]!==color);return {removed,value:goal.objective.metric==='preserve_original'?goal.objective.targets.length-removed.length:removed.length};}
function continuation(goal,first,reply){const p1=after(goal.go.position,first),gone1=targetUtility(goal,p1).removed,p2=after(p1,reply),gone2=targetUtility(goal,p2,gone1).removed,values=legal(new GoState(p2)).map(move=>({move,value:targetUtility(goal,after(p2,move),gone2).value}));
 const best=Math.max(...values.map(x=>x.value));return {position:p2,values,best,bestMove:values.find(x=>x.value===best)?.move};}
function repairCandidate(goal,proof){for(const candidate of [...new Map(proof.actions.map(a=>[a.value,a])).values()].sort((a,b)=>b.value-a.value)){const first=candidate.move,p1=after(goal.go.position,first),replies=legal(new GoState(p1)),branches=replies.map(reply=>({reply,...continuation(goal,first,reply)}));
 // Given plans may be optimistic; they are seeded reference plans, not model errors.
 for(const predicted of [...branches].sort((a,b)=>b.best-a.best||a.reply.localeCompare(b.reply))){if(!predicted.bestMove)continue;const stale=predicted.bestMove;
  const changed=branches.find(b=>b.reply!==predicted.reply&&b.values.some(x=>x.value<b.best)&&(!b.values.some(x=>x.move===stale)||b.values.find(x=>x.move===stale).value<b.best));
  const benign=branches.find(b=>b.reply!==predicted.reply&&b.reply!==changed?.reply&&b.values.some(x=>x.move===stale&&x.value===b.best)&&b.values.some(x=>x.value<b.best));
  if(changed&&benign&&predicted.values.some(x=>x.value<predicted.best))return {priorPlan:{moves:[first,predicted.reply,stale]},changed:changed.reply,benign:benign.reply};
 }}throw Object.assign(Error('RENEWAL_NO_CAUSAL_REPAIR'),{code:'RENEWAL_NO_CAUSAL_REPAIR'});
}
function recoveryPosition(position){const actor=position.initialPlayer,enemy=actor==='B'?'W':'B',initialStones=position.initialStones.filter(([,m])=>Number(m[1])>=4);
 initialStones.push(...['A1','B1','C1'].map(m=>[actor,m]),...['A2','B2','C2'].map(m=>[enemy,m]));const root={...position,initialStones,moves:[]};new GoState(root);return {root,position:after(after(root,'E3'),'D1'),actor};}
export async function buildRenewal(directory){await fs.mkdir(directory);const prior=JSON.parse(await fs.readFile('work/go-phase8/finite-development-audit-v1/corpus.private.json','utf8')),entries=[],rejected=[],seen=new Set(),sourcePaths=['scripts/go-development-renewal-v2.mjs','scripts/go-development-renewal.mjs','scripts/go-finite-development-audit.mjs','scripts/go-challenge-screen.mjs','scripts/lib/go-independent-state.mjs','packages/core/dist/go/finiteGoal.js','packages/core/dist/go/planRepair.js','packages/core/dist/go/state.js'];
 const sources=await Promise.all(sourcePaths.map(async p=>({path:p,hash:hash(await fs.readFile(p,'utf8'))})));await save(directory,'policy.json',{policy:RENEWAL_POLICY,sources,priorCorpusHash:prior.corpusHash});
 const admit=async e=>{check(!seen.has(e.motherKey),'RENEWAL_DUPLICATE_MOTHER');seen.add(e.motherKey);entries.push(e);await save(directory,e.id+'.private.json',e);console.log(JSON.stringify({phase:'admitted',id:e.id,group:e.group,total:entries.length}));};
 for(const e of prior.entries.filter(x=>x.kind==='state'||x.group==='local_global')){const group=e.kind==='state'?'state':'local_target',p=e.kind==='state'?e.contract.position:e.contract.go.position;await admit({id:'renewal-'+e.motherId,group,motherKey:renewalMotherKey(p),sourceFamilyId:e.kind==='state'?e.family:'authored-atari-target-family',split:'development',previousExposure:true,sourceEntry:e,conditions:[e]});}
 for(const name of (await fs.readdir('work/go-phase8/development-renewal-source-v1')).filter(n=>/^renewal-tactical-[0-9]+\.private\.json$/.test(n)).sort()){
  const e=JSON.parse(await fs.readFile(path.join('work/go-phase8/development-renewal-source-v1',name),'utf8'));for(const c of e.conditions)verifyGoFiniteGoalProof(c.proof);
  await admit({...e,provenance:{...e.provenance,reusedModelFreeSource:'development-renewal-source-v1'}});
 }
 const progress=()=>fs.writeFile(path.join(directory,'progress.json'),JSON.stringify({planned:30,qualified:entries.length,groups:Object.fromEntries(Object.keys(RENEWAL_POLICY.quotas).map(g=>[g,entries.filter(e=>e.group===g).length])),rejected:rejected.map(e=>({seed:e.seed,group:e.group,reason:e.reason})),modelCalls:0}));
 try{for(const group of ['tactical','plan_repair','recovery'])for(let attempt=0;attempt<160&&entries.filter(e=>e.group===group).length<6;attempt++){
  const seed=RENEWAL_POLICY.seeds[group]+attempt,id=`renewal-${group}-${seed}`;let position=procedural(seed,85+(seed%3)*5),imposed;
  if(group==='recovery'){imposed=recoveryPosition(position);position=imposed.position;}
  if(seen.has(renewalMotherKey(position))){rejected.push({group,seed,reason:'RENEWAL_DUPLICATE_MOTHER'});continue;}
  let accepted=false;for(const goal of goals(position,id)){try{const proof=createGoFiniteGoalProof(goal),admission=finiteAdmission(proof);check(admission.qualified,'RENEWAL_SIMPLE_STRATEGY_PASSES');
   let conditions,lossCertificate=null;
   if(group==='plan_repair'){const plan=repairCandidate(goal,proof);conditions=[];
    for(const [condition,reply] of [['matched',plan.priorPlan.moves[1]],['perturbed',plan.changed],['benign',plan.benign]]){const contract={version:'go-plan-repair-v1',goal,priorPlan:plan.priorPlan,realizedReply:reply,observation:'delta_history'},certificate=createGoPlanRepairProof(contract),raw=goPlanRepairControl(contract,certificate,'reference_control'),reference=gradeGoPlanRepair(contract,raw,certificate),stale=JSON.parse(raw);stale.move=plan.priorPlan.moves[2];stale.planDisposition='retain';const baseline=gradeGoPlanRepair(contract,JSON.stringify(stale),certificate);
     check(reference.grade.score===100&&reference.grade.diagnostics.stateTracking.score===100,'RENEWAL_REPAIR_REFERENCE');
     check(condition==='perturbed'?baseline.grade.score!==null&&baseline.grade.score<=85&&reference.grade.diagnostics.planAssessment.expected==='repair'&&reference.grade.diagnostics.repairGain.score===100:baseline.grade.score===100&&reference.grade.diagnostics.planAssessment.expected==='retain','RENEWAL_REPAIR_CONTROL');
     conditions.push({condition,kind:'repair',contract,proof:certificate,referenceGrade:reference.grade,staleGrade:baseline.grade,staleOutput:JSON.stringify(stale),referenceOutput:raw,independent:independentFiniteCertificate(certificate),prompt:goPlanRepairPrompt(contract)});
    }
   }else{if(imposed){const lossGoal=authoredGoFiniteGoal('preserve');lossGoal.go.position=imposed.root;lossGoal.objective={metric:'preserve_original',actor:imposed.actor,targets:['A1','B1','C1'],horizonPlies:3};lossGoal.proofBudget.maxNodes=18000;const lp=createGoFiniteGoalProof(lossGoal),bad=lp.actions.find(a=>a.move==='E3');check(lp.optimalValue===3&&bad.value===0,'RENEWAL_IMPOSED_MISTAKE_NOT_PROVED');lossCertificate={root:imposed.root,history:[['E3'],['D1']],loss:3,proof:lp,independent:independentFiniteCertificate(lp)};}
    conditions=[{kind:'finite',condition:'base',contract:goal,proof,admission,independent:independentFiniteCertificate(proof)}];}
   await admit({id,group,motherKey:renewalMotherKey(position),sourceFamilyId:group==='recovery'?'declared-loss-prefix-top-region-playout-v1':'seeded-legal-playout-snapshot-v1',split:group==='recovery'?'validation':'development',previousExposure:false,provenance:{seed,originalPlies:85+(seed%3)*5,historyResetExplicit:true,strongPlayerMidgame:false,seededPlan:group==='plan_repair'},lossCertificate,conditions});accepted=true;break;
  }catch(err){rejected.push({group,seed,objectiveHash:hash(goal.objective),reason:err.code??err.message});}}
  await progress();if(attempt%10===0)console.log(JSON.stringify({phase:'screening',group,seed,accepted,qualified:entries.length,rejected:rejected.length}));}
  check(entries.length===30,'RENEWAL_INCOMPLETE_QUOTAS');
 }finally{const body={version:RENEWAL_POLICY.version,policy:RENEWAL_POLICY,sources,entries,rejected,priorFiniteAuditHash:prior.corpusHash,qualificationGrantedToHistoricalAudit:false,plannedMothers:30,qualifiedMothers:entries.length,constructionMethods:['authored-rule-fixtures','authored-atari-target','seeded-legal-playout-snapshot','declared-loss-prefix-top-region-playout'],statisticalIndependenceEstablished:false,modelCalls:0,formalRankingReady:false};const c={...body,corpusHash:hash(body)};await save(directory,'corpus.private.json',c);await progress();console.log(JSON.stringify({corpusHash:c.corpusHash,qualified:entries.length,planned:30,formalRankingReady:false}));}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))buildRenewal(process.argv[2]).catch(e=>{console.error(e.code??e.message);process.exitCode=1;});
