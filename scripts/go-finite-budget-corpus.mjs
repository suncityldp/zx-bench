import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGoFiniteGoalProof,verifyGoFiniteGoalProof,gradeGoFiniteGoal } from '../packages/core/dist/index.js';
import { goEvidenceHash } from '../packages/core/dist/go/katagoProtocol.js';
import { verifyGoFiniteGoalCorpus } from './go-finite-goal-corpus.mjs';
const check=(ok,message)=>{if(!ok)throw Error(message);};
function budgetContract(source,tokens){const contract=structuredClone(source);contract.go.budget.perTurnMaxOutputTokens=tokens;contract.go.budget.maxCumulativeOutputTokens=tokens;
  if(tokens>=16000)contract.go.budget.episodeWallTimeoutMs=600000;return contract;}
export async function buildGoFiniteBudgetCorpus(source,directory,tokens=8192){
  check([8192,16000,32000,100000].includes(tokens),'Unsupported finite budget');
  const original=await verifyGoFiniteGoalCorpus(source),entries=[];await fs.mkdir(directory);
  for(const e of original.entries.filter(e=>e.condition==='base')){
    const contract=budgetContract(e.contract,tokens),proof=createGoFiniteGoalProof(contract),id=e.motherId+'-budget'+tokens,proofFile=id+'.proof.json';verifyGoFiniteGoalProof(proof);
    const originalProof=JSON.parse(await fs.readFile(path.join(source,e.proofFile),'utf8'));
    check(goEvidenceHash(proof.actions.map(a=>({move:a.move,value:a.value})))===goEvidenceHash(originalProof.actions.map(a=>({move:a.move,value:a.value}))),'Budget changed game values');
    await fs.writeFile(path.join(directory,proofFile),JSON.stringify(proof)+'\n',{flag:'wx'});
    entries.push({id,motherId:e.motherId,sourceFamilyId:e.sourceFamilyId,condition:'budget'+tokens,contract,contractHash:proof.contractHash,proofFile,proofHash:proof.proofHash,
      originalTaskId:e.id,originalProofHash:e.proofHash,baselines:e.baselines.map(b=>({...b,grade:gradeGoFiniteGoal(proof,b.rawOutput)}))});
  }
  const body={schemaVersion:1,purpose:'finite-goal-budget-supplement',sourceCorpusHash:original.corpusHash,outputTokenBudget:tokens,
    motherCount:4,sourceFamilyCount:1,conditionCount:4,formalRankingReady:false,entries},corpus={...body,corpusHash:goEvidenceHash(body)};
  await fs.writeFile(path.join(directory,'corpus.json'),JSON.stringify(corpus,null,2)+'\n',{flag:'wx'});return corpus;
}
export async function verifyGoFiniteBudgetCorpus(source,directory,verifiedSource){
  const original=verifiedSource??await verifyGoFiniteGoalCorpus(source),corpus=JSON.parse(await fs.readFile(path.join(directory,'corpus.json'),'utf8')),{corpusHash,...body}=corpus;
  const tokens=corpus.outputTokenBudget;
  check(corpusHash===goEvidenceHash(body)&&corpus.purpose==='finite-goal-budget-supplement'&&corpus.sourceCorpusHash===original.corpusHash&&[8192,16000,32000,100000].includes(tokens)
    &&corpus.motherCount===4&&corpus.sourceFamilyCount===1&&corpus.conditionCount===4&&corpus.entries.length===4&&corpus.formalRankingReady===false,'Budget supplement identity changed');
  for(const e of original.entries.filter(e=>e.condition==='base')){
    const row=corpus.entries.find(r=>r.id===e.motherId+'-budget'+tokens);check(row&&row.originalTaskId===e.id&&row.originalProofHash===e.proofHash
      &&row.motherId===e.motherId&&row.sourceFamilyId===e.sourceFamilyId&&row.condition==='budget'+tokens&&row.proofFile===row.id+'.proof.json'
      &&row.contractHash===goEvidenceHash(budgetContract(e.contract,tokens))&&goEvidenceHash(row.contract)===row.contractHash,'Budget supplement contract changed');
    const proof=JSON.parse(await fs.readFile(path.join(directory,row.proofFile),'utf8')),originalProof=JSON.parse(await fs.readFile(path.join(source,e.proofFile),'utf8'));
    verifyGoFiniteGoalProof(proof);check(proof.proofHash===row.proofHash&&proof.contractHash===row.contractHash&&proof.optimalValue===3
      &&goEvidenceHash(proof.actions.map(a=>({move:a.move,value:a.value})))===goEvidenceHash(originalProof.actions.map(a=>({move:a.move,value:a.value}))),'Budget supplement proof changed');
    check(row.baselines.length===e.baselines.length&&row.baselines.every((b,i)=>b.policy===e.baselines[i].policy&&b.rawOutput===e.baselines[i].rawOutput
      &&goEvidenceHash(b.grade)===goEvidenceHash(gradeGoFiniteGoal(proof,b.rawOutput))),'Budget supplement baseline changed');
  }return corpus;
}
async function main(){const [mode,source,directory,tokens,...extra]=process.argv.slice(2);check(['build','verify'].includes(mode)&&source&&directory&&!extra.length&&(!tokens||mode==='build'),'Specify build|verify, original finite corpus, new budget corpus [build token ceiling]');
  const c=await(mode==='build'?buildGoFiniteBudgetCorpus(source,directory,tokens?Number(tokens):8192):verifyGoFiniteBudgetCorpus(source,directory));console.log(JSON.stringify({verified:true,corpusHash:c.corpusHash,mothers:4,conditions:4,families:1,outputTokenBudget:c.outputTokenBudget,formalRankingReady:false}));}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error(e.message);process.exitCode=1;});
