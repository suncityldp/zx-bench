import fs from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {GoState,verifyGoFiniteGoalProof,gradeGoPlanRepair,goPlanRepairPrompt} from '../packages/core/dist/index.js';
import {goEvidenceHash as hash} from '../packages/core/dist/go/katagoProtocol.js';
import {RENEWAL_POLICY,renewalMotherKey} from './go-development-renewal-v2.mjs';
import {finiteAdmission} from './go-finite-development-audit.mjs';
import {IndependentGoState} from './lib/go-independent-state.mjs';
const check=(v,c)=>{if(!v)throw Error(c);};
export function verifyRenewalCorpus(c){const {corpusHash,...body}=c;check(hash(body)===corpusHash&&hash(c.policy)===hash(RENEWAL_POLICY)&&c.entries.length===30&&c.qualifiedMothers===30&&c.plannedMothers===30&&c.modelCalls===0&&c.formalRankingReady===false&&c.qualificationGrantedToHistoricalAudit===false,'RENEWAL_CORPUS_INTEGRITY');
 const seen=new Set(),ids=new Set(),splits=new Map();for(const e of c.entries){check(!seen.has(e.motherKey)&&!ids.has(e.id),'RENEWAL_MOTHER_DUPLICATE');seen.add(e.motherKey);ids.add(e.id);
  check(!splits.has(e.sourceFamilyId)||splits.get(e.sourceFamilyId)===e.split,'RENEWAL_FAMILY_SPLIT');splits.set(e.sourceFamilyId,e.split);const p=e.group==='state'?e.conditions[0].contract.position:e.group==='plan_repair'?e.conditions[0].contract.goal.go.position:e.conditions[0].contract.go.position;
  check(e.motherKey===renewalMotherKey(p),'RENEWAL_MOTHER_BINDING');check(e.conditions.length===(e.group==='plan_repair'?3:1),'RENEWAL_CONDITION_COVERAGE');
  for(const x of e.conditions){if(e.group==='state'){check(isDeepStrictEqual(new IndependentGoState(p).answer(x.contract.task.legalityProbes),x.gold),'RENEWAL_AUTHORED_GOLD');continue;}
   verifyGoFiniteGoalProof(x.proof);check(isDeepStrictEqual(x.proof.contract,x.kind==='repair'?x.contract.goal:x.contract),'RENEWAL_PROOF_BINDING');
   check(x.independent?.independentImplementation===true&&x.independent.states===x.proof.nodeCount&&x.independent.actions>=81,'RENEWAL_RULE_ORACLE_RECEIPT');
   if(e.group==='plan_repair'){check(['matched','perturbed','benign'].includes(x.condition)&&x.prompt===goPlanRepairPrompt(x.contract),'RENEWAL_REPAIR_PROMPT');const r=gradeGoPlanRepair(x.contract,x.referenceOutput,x.proof).grade,s=gradeGoPlanRepair(x.contract,x.staleOutput,x.proof).grade;
    check(hash(r)===hash(x.referenceGrade)&&hash(s)===hash(x.staleGrade)&&r.score===100&&r.diagnostics.stateTracking.score===100,'RENEWAL_REPAIR_GRADE');check(x.condition==='perturbed'?s.score!==null&&s.score<=85&&r.diagnostics.planAssessment.expected==='repair'&&r.diagnostics.repairGain.score===100:s.score===100&&r.diagnostics.planAssessment.expected==='retain','RENEWAL_CAUSAL_CONTROL');
   }else check(hash(x.admission)===hash(finiteAdmission(x.proof))&&x.admission.qualified,'RENEWAL_FINITE_ADMISSION');
  }
  if(e.group==='plan_repair')check(new Set(e.conditions.map(x=>x.condition)).size===3&&e.conditions.every(x=>hash(x.contract.goal)===hash(e.conditions[0].contract.goal)&&hash(x.contract.priorPlan)===hash(e.conditions[0].contract.priorPlan)),'RENEWAL_REPAIR_MATCHING');
  if(e.group==='recovery'){const l=e.lossCertificate;verifyGoFiniteGoalProof(l.proof);check(l.loss===3&&l.proof.optimalValue===3&&l.proof.actions.find(a=>a.move==='E3')?.value===0,'RENEWAL_IMPOSED_LOSS');const s=new GoState(l.root);s.play('E3');s.play('D1');check(hash(s.snapshot().position)===hash(p)&&e.split==='validation','RENEWAL_RECOVERY_PREFIX');}
 }
 for(const [group,n] of Object.entries(RENEWAL_POLICY.quotas))check(c.entries.filter(e=>e.group===group).length===n,'RENEWAL_QUOTAS');return {verified:true,corpusHash,mothers:30,conditions:c.entries.reduce((n,e)=>n+e.conditions.length,0),sourceFamilies:splits.size,validationMothers:c.entries.filter(e=>e.split==='validation').length,formalRankingReady:false,historicalQualificationChanged:false};
}
export async function verifyRenewalFile(file){const c=JSON.parse(await fs.readFile(file,'utf8'));return {corpus:c,verification:verifyRenewalCorpus(c)};}
