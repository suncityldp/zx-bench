import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authoredGoFiniteGoal,transformGoFiniteGoal,createGoFiniteGoalProof,verifyGoFiniteGoalProof,gradeGoFiniteGoal,createGoRuleBaseline } from '../packages/core/dist/index.js';
import { goEvidenceHash } from '../packages/core/dist/go/katagoProtocol.js';
const check=(ok,message)=>{if(!ok)throw Error(message);};
const kinds=['capture','preserve','global','recovery'],conditions=['base','history_only','rotate90','color_swap'];
export async function buildGoFiniteGoalCorpus(directory){
  await fs.mkdir(path.resolve(directory));const entries=[];
  for(const kind of kinds)for(const condition of conditions){
    const {contract,expectedBest,expectedAlternative}=transformGoFiniteGoal(authoredGoFiniteGoal(kind),condition),proof=createGoFiniteGoalProof(contract);
    verifyGoFiniteGoalProof(proof);check(proof.optimalValue===3,'Hand-authored three-stone target value changed');
    check(JSON.stringify(proof.actions.filter(a=>a.value===3).map(a=>a.move))===JSON.stringify([expectedBest]),'Hand-authored unique best changed');
    if(kind==='global'||kind==='recovery')check(proof.actions.find(a=>a.move===expectedAlternative)?.value===1,'One-stone lure value changed');
    const id=`FINITE-${kind}-${condition}`,proofFile=`${id}.proof.json`,baselines=[];
    for(const policy of ['legal_first','greedy_capture','seeded_legal']){
      const candidate=createGoRuleBaseline(policy),output=await candidate.request({scenarioId:id,prompt:'',position:contract.go.position,contract:contract.go,maxOutputTokens:1024,signal:new AbortController().signal});
      baselines.push({policy,rawOutput:output.content,grade:gradeGoFiniteGoal(proof,output.content)});
    }
    await fs.writeFile(path.join(directory,proofFile),JSON.stringify(proof)+'\n',{flag:'wx'});
    entries.push({id,motherId:`FINITE-${kind}`,sourceFamilyId:'authored-target-atari-v1',condition,contract,contractHash:proof.contractHash,proofFile,proofHash:proof.proofHash,
      scope:'declared-targets-within-declared-horizon',baselines});
    console.log(JSON.stringify({done:entries.length,total:16,id,nodeCount:proof.nodeCount,searchNodeCount:proof.searchNodeCount}));
  }
  const body={schemaVersion:1,purpose:'finite-goal-development-corpus',version:'go-finite-goal-v1',tier:'public_dev',
    scope:'one-or-three-ply-target-count-only',motherCount:4,sourceFamilyCount:1,conditionCount:16,formalRankingReady:false,
    privateModelFields:['proof','actions','optimalValue','baselines'],entries},corpus={...body,corpusHash:goEvidenceHash(body)};
  await fs.writeFile(path.join(directory,'corpus.json'),JSON.stringify(corpus,null,2)+'\n',{flag:'wx'});return corpus;
}
export async function verifyGoFiniteGoalCorpus(directory){
  const corpus=JSON.parse(await fs.readFile(path.join(directory,'corpus.json'),'utf8')),{corpusHash,...body}=corpus;
  check(corpusHash===goEvidenceHash(body)&&corpus.purpose==='finite-goal-development-corpus'&&corpus.version==='go-finite-goal-v1'&&corpus.tier==='public_dev'
    &&corpus.formalRankingReady===false&&corpus.motherCount===4&&corpus.sourceFamilyCount===1&&corpus.conditionCount===16&&corpus.entries.length===16,'Finite corpus identity changed');
  for(const kind of kinds)for(const condition of conditions){
    const e=corpus.entries.find(x=>x.id===`FINITE-${kind}-${condition}`),expected=transformGoFiniteGoal(authoredGoFiniteGoal(kind),condition);
    check(e&&e.proofFile===`${e.id}.proof.json`&&e.sourceFamilyId==='authored-target-atari-v1'&&e.motherId===`FINITE-${kind}`&&e.condition===condition,'Finite source membership changed');
    check(e.contractHash===goEvidenceHash(e.contract)&&goEvidenceHash(expected.contract)===e.contractHash,'Finite public contract changed');
    const proof=JSON.parse(await fs.readFile(path.join(directory,e.proofFile),'utf8'));verifyGoFiniteGoalProof(proof);
    check(proof.proofHash===e.proofHash&&proof.contractHash===e.contractHash&&proof.optimalValue===3
      &&JSON.stringify(proof.actions.filter(a=>a.value===3).map(a=>a.move))===JSON.stringify([expected.expectedBest]),'Finite proof binding changed');
    check(e.baselines.length===3&&new Set(e.baselines.map(b=>b.policy)).size===3,'Finite baseline coverage changed');
    for(const b of e.baselines){
      const source=createGoRuleBaseline(b.policy),output=await source.request({scenarioId:e.id,prompt:'',position:e.contract.go.position,contract:e.contract.go,maxOutputTokens:1024,signal:new AbortController().signal});
      check(output.content===b.rawOutput&&goEvidenceHash(gradeGoFiniteGoal(proof,b.rawOutput))===goEvidenceHash(b.grade),'Finite baseline replay changed');
    }
  }
  return corpus;
}
async function main(){const [mode,directory,...extra]=process.argv.slice(2);check(['build','verify'].includes(mode)&&directory&&!extra.length,'Usage: go-finite-goal-corpus.mjs build|verify directory');
  const c=await (mode==='build'?buildGoFiniteGoalCorpus:verifyGoFiniteGoalCorpus)(directory);console.log(JSON.stringify({corpusHash:c.corpusHash,mothers:c.motherCount,families:c.sourceFamilyCount,conditions:c.conditionCount,formalRankingReady:false}));}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error(e.message);process.exitCode=1;});
