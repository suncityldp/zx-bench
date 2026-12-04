import fs from 'node:fs/promises';
import path from 'node:path';
import type { GoAppCatalog,GoAppTask } from '@zxbench/types';
import { GoState,goFiniteGoalPrompt } from '@zxbench/core';
import type { GoFiniteGoalProof } from '@zxbench/core';
import { goEvidenceHash } from '../../../../packages/core/dist/go/katagoProtocol.js';
import { verifyGoDevelopmentBundle } from '../../../../scripts/go-development-corpus.mjs';
import { verifyGoFiniteGoalCorpus } from '../../../../scripts/go-finite-goal-corpus.mjs';
import { verifyGoFiniteBudgetCorpus } from '../../../../scripts/go-finite-budget-corpus.mjs';
import { goBudgetCondition } from './budgetConditions.js';
import { verifySequenceCorpus } from '../../../../scripts/go-sequence-corpus.mjs';
import { verifyGoRepairCorpus } from '../../../../scripts/go-plan-repair-corpus.mjs';
import {verifyRenewalCorpus} from '../../../../scripts/go-development-renewal-verify.mjs';
export interface GoCatalogData {catalog:Omit<GoAppCatalog,'models'>;proofs:Map<string,GoFiniteGoalProof>;repairProofs?:Map<string,GoFiniteGoalProof>;engineConfigFile:string;engineIdentityHash:string}
export function goRenewalDevelopmentTasks(corpus:{entries:any[]}):GoAppTask[]{
  return corpus.entries.filter(e=>e.split==='development').flatMap(e=>e.conditions.map((c:any)=>{
    const contract=c.kind==='repair'?c.contract.goal.go:c.kind==='finite'?c.contract.go:c.contract;
    return {id:`RENEWAL-${e.id}-${c.condition??'base'}`,motherId:e.id,sourceFamilyId:e.sourceFamilyId,condition:'renewal',group:contract.group,
      kind:c.kind==='repair'?'plan_repair':c.kind==='finite'?'finite_goal':'state_tracking',eligible:true,reason:null,
      contractHash:goEvidenceHash(c.contract),contract,board:new GoState(contract.position).snapshot().board,
      ...(c.kind==='repair'?{repair:c.contract,objective:c.contract.goal.objective}:c.kind==='finite'?{objective:c.contract.objective}:{}),
      scoringSource:c.kind==='repair'?'finite_repair_proof':c.kind==='finite'?'finite_goal_proof':'exact_rules'} as GoAppTask;
  }));
}
export function goRepairDevelopmentTasks(corpus:{entries:any[]}):GoAppTask[]{
  return corpus.entries.filter(e=>e.split==='development').map(e=>({id:e.id,motherId:e.motherId,sourceFamilyId:e.sourceFamilyId,
    condition:'repair32000',group:'adaptation',kind:'plan_repair',eligible:true,reason:null,contractHash:e.contractHash,
    contract:e.contract.goal.go,repair:e.contract,objective:e.contract.goal.objective,
    board:new GoState(e.contract.goal.go.position).snapshot().board,scoringSource:'finite_repair_proof'}));
}
export function goSequenceDevelopmentTasks(corpus:{entries:any[]}):GoAppTask[]{
  return corpus.entries.filter(e=>e.split==='development').map(e=>({id:e.id,motherId:e.motherId,sourceFamilyId:e.sourceFamilyId,condition:'sequence-multistage32000',group:e.contract.goal.go.group,
    kind:e.contract.kind,eligible:true,reason:null,contractHash:e.contractHash,contract:e.contract.goal.go,sequence:e.contract,objective:e.contract.goal.objective,
    board:new GoState(e.contract.goal.go.position).snapshot().board,scoringSource:'finite_sequence_proof'}));
}
export async function loadGoCatalog(root:string):Promise<GoCatalogData>{
  const source=await verifyGoDevelopmentBundle(path.join(root,'data/pilots/dsr-go-v1/development-phase5-v4-gpu')),
    finiteDirectory=path.join(root,'data/pilots/dsr-go-v1/finite-goal-v1'),finite=await verifyGoFiniteGoalCorpus(finiteDirectory),
    budgetDirectory=path.join(root,'data/pilots/dsr-go-v1/finite-budget8192-v1'),budget=await verifyGoFiniteBudgetCorpus(finiteDirectory,budgetDirectory,finite),
    highDirectory=path.join(root,'data/pilots/dsr-go-v1/finite-budget100000-v1'),high=await verifyGoFiniteBudgetCorpus(finiteDirectory,highDirectory,finite),tasks:GoAppTask[]=[],proofs=new Map<string,GoFiniteGoalProof>();
  for(const e of source.corpus.entries){
    const eligible=source.audit.summary.eligibleMotherIds.includes(e.motherId);
    tasks.push({id:e.id,motherId:e.motherId,sourceFamilyId:e.originFamilyId,condition:e.condition,group:e.group,kind:e.contract.task.kind,
      eligible,reason:eligible?null:'参考稳定性或条件对照未通过，保留隔离',contractHash:e.contractHash,contract:e.contract,
      board:new GoState(e.contract.position).snapshot().board,scoringSource:e.contract.task.kind==='state_tracking'?'exact_rules':'engine_estimate'});
  }
  const localBudgets:Array<{directory:string;corpus:Awaited<ReturnType<typeof verifyGoFiniteBudgetCorpus>>}>=[];
  for(const tokens of [16000,32000] as const){const directory=path.join(root,`data/pilots/dsr-go-v1/finite-budget${tokens}-v1`);
    localBudgets.push({directory,corpus:await verifyGoFiniteBudgetCorpus(finiteDirectory,directory,finite)});}
  const bases=tasks.filter(t=>t.eligible&&t.condition==='base');
  for(const tokens of [16000,32000,100000] as const)tasks.push(...bases.map(t=>goBudgetCondition(t,tokens)));
  for(const {entry:e,directory} of [...finite.entries.map((entry:any)=>({entry,directory:finiteDirectory})),...budget.entries.map((entry:any)=>({entry,directory:budgetDirectory})),...high.entries.map((entry:any)=>({entry,directory:highDirectory})),...localBudgets.flatMap(b=>b.corpus.entries.map((entry:any)=>({entry,directory:b.directory})))]){
    const proof=JSON.parse(await fs.readFile(path.join(directory,e.proofFile),'utf8')) as GoFiniteGoalProof;proofs.set(e.id,proof);
    tasks.push({id:e.id,motherId:e.motherId,sourceFamilyId:e.sourceFamilyId,condition:e.condition==='base'?'budget1024':e.condition,group:e.contract.go.group,kind:'finite_goal',eligible:true,reason:null,
      contractHash:e.contractHash,contract:e.contract.go,board:new GoState(e.contract.go.position).snapshot().board,objective:e.contract.objective,scoringSource:'finite_goal_proof'});
  }
  // Same existing mothers: mechanism coverage, not independent new sources.
  for(const original of tasks.filter(t=>t.kind==='finite_goal'&&t.condition==='budget32000'&&['finite-capture','finite-preserve'].includes(t.contract.familyId))){
    const goal=structuredClone(proofs.get(original.id)!.contract);goal.objective.horizonPlies=3;
    for(const kind of ['variation_prediction','threat_identification'] as const){
      const sequence={version:'go-strategic-sequence-v1' as const,kind,goal:goal as import('@zxbench/types').GoSequenceContract['goal'],
        ...(kind==='threat_identification'?{plannedMove:'A5'}:{})};
      tasks.push({...original,id:`SEQUENCE-${kind}-${original.motherId}`,condition:'sequence32000',kind,contractHash:goEvidenceHash(sequence),
        sequence,objective:sequence.goal.objective,scoringSource:'finite_sequence_proof'});
    }
  }
  let sequenceCorpusHash:string|null=null,sequenceMothers=0,sequenceDevelopmentMothers=0,sequenceHoldoutMothers=0;
  const sequenceFile=path.join(root,'data/pilots/dsr-go-v1/sequence-multistage-v1/corpus.private.json');
  try{
    const corpus=await verifySequenceCorpus(JSON.parse(await fs.readFile(sequenceFile,'utf8')));sequenceCorpusHash=corpus.corpusHash;sequenceMothers=corpus.motherCount;
    const development=corpus.entries.filter((e:any)=>e.split==='development');sequenceDevelopmentMothers=new Set(development.map((e:any)=>e.motherId)).size;
    sequenceHoldoutMothers=sequenceMothers-sequenceDevelopmentMothers;
    tasks.push(...goSequenceDevelopmentTasks(corpus));
  }catch(error){if((error as {code?:string}).code!=='ENOENT')throw error;}
  const repairProofs=new Map<string,GoFiniteGoalProof>();let repairCorpusHash:string|null=null,repairMothers=0;
  try{const corpus=verifyGoRepairCorpus(JSON.parse(await fs.readFile(path.join(root,'data/pilots/dsr-go-v1/plan-repair-v2/corpus.private.json'),'utf8')));
    repairCorpusHash=corpus.corpusHash;const projected=goRepairDevelopmentTasks(corpus);tasks.push(...projected);repairMothers=new Set(projected.map(t=>t.motherId)).size;
    for(const task of projected)repairProofs.set(task.id,corpus.entries.find((e:any)=>e.id===task.id).proof);
  }catch(error){if((error as {code?:string}).code!=='ENOENT')throw error;}
  let renewalCorpusHash:string|null=null,renewalMothers=0,renewalDevelopmentMothers=0,renewalValidationMothers=0,renewalConditions=0;
  try{const c=JSON.parse(await fs.readFile(path.join(root,'data/pilots/dsr-go-v1/development-renewal-v2/corpus.private.json'),'utf8'));verifyRenewalCorpus(c);
    renewalCorpusHash=c.corpusHash;renewalMothers=c.entries.length;renewalDevelopmentMothers=c.entries.filter((e:any)=>e.split==='development').length;
    renewalValidationMothers=renewalMothers-renewalDevelopmentMothers;renewalConditions=c.entries.reduce((n:number,e:any)=>n+e.conditions.length,0);
    const projected=goRenewalDevelopmentTasks(c);tasks.push(...projected);
    for(const task of projected){const e=c.entries.find((e:any)=>e.id===task.motherId),condition=e.conditions.find((x:any)=>task.id===`RENEWAL-${e.id}-${x.condition??'base'}`);
      if(task.kind==='finite_goal')proofs.set(task.id,condition.proof);if(task.repair)repairProofs.set(task.id,condition.proof);}
  }catch(error){if((error as {code?:string}).code!=='ENOENT')throw error;}
  const defaultTaskIds=tasks.filter(t=>t.eligible&&t.condition==='budget16000').map(t=>t.id),engineConfigFile=path.join(root,'work/go-phase5/runtime-gpu/verify-config.json');
  let available=false;try{await fs.access(engineConfigFile);available=true;}catch{}
  const catalogHash=goEvidenceHash({version:'go-app-catalog-v1',promptVersion:'go-public-prompt-v3',sourceBundleHash:source.bundleHash,finiteCorpusHash:finite.corpusHash,budgetCorpusHash:budget.corpusHash,highBudgetCorpusHash:high.corpusHash,sequenceCorpusHash,repairCorpusHash,renewalCorpusHash,defaultTaskIds,tasks});
  return {catalog:{schemaVersion:1,track:'dsr_go_experimental',formalRankingReady:false,catalogHash,defaultTaskIds,tasks,
    engine:{available,identityHash:source.audit.engineIdentity.identityHash},coverage:{originalMothers:30,eligibleOriginal:17,quarantinedOriginal:13,finiteMothers:4,finiteFamilies:1,
      sequenceMothers,sequenceDevelopmentMothers,sequenceHoldoutMothers,repairMothers,renewalMothers,renewalDevelopmentMothers,renewalValidationMothers,renewalConditions}},proofs,repairProofs,engineConfigFile,engineIdentityHash:source.audit.engineIdentity.identityHash};
}
export function finitePrompt(data:GoCatalogData,id:string){const proof=data.proofs.get(id);if(!proof)throw Error('GO_TASK_NOT_FOUND');return goFiniteGoalPrompt(proof.contract);}
