import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {GoState,createGoPlanRepairProof,gradeGoPlanRepair,regradeGoPlanRepair,goPlanRepairControl,goPlanRepairPrompt,verifyGoFiniteGoalProof} from '../packages/core/dist/index.js';
import {goEvidenceHash} from '../packages/core/dist/go/katagoProtocol.js';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export const GO_REPAIR_CORPUS_VERSION='go-plan-repair-corpus-v2';
const check=(ok,code)=>{if(!ok)throw Error(code);};
export function verifyGoRepairCorpus(c){const {corpusHash,...body}=c;
  check(c.schemaVersion===1&&c.version===GO_REPAIR_CORPUS_VERSION&&corpusHash===goEvidenceHash(body)&&c.modelCalls===0&&c.formalRankingReady===false&&c.entries.length===10
    &&c.motherCount===2&&c.constructionFamilies===1&&c.independentNewMothers===0&&c.scope==='seeded-plan-repair-checkpoint-not-same-session-self-correction','REPAIR_CORPUS_HASH');
  const ids=new Set(),mothers=new Set(),pairKeys=new Map();
  for(const e of c.entries){check(!ids.has(e.id)&&e.split==='development','REPAIR_SOURCE_SPLIT');ids.add(e.id);mothers.add(e.motherId);
    const pair=goEvidenceHash({goal:e.contract.goal,priorPlan:e.contract.priorPlan});
    check(['matched','perturbed','benign'].includes(e.condition)&&e.provenance.seededPriorPlan===true&&e.provenance.sameModelConversation===false
      &&e.provenance.previousDevelopmentExposure===true&&e.sourceFamilyId==='seeded-legal-playout-snapshot-v1'
      &&e.id===`REPAIR-${e.motherId}-${e.contractHash.slice(0,12)}`
      &&(e.condition==='matched')===(e.contract.realizedReply===e.contract.priorPlan.moves[1]),'REPAIR_SOURCE_PROVENANCE');
    check(!pairKeys.has(e.motherId)||pairKeys.get(e.motherId)===pair,'REPAIR_PAIR_OBJECTIVE');pairKeys.set(e.motherId,pair);
    const g=regradeGoPlanRepair(e.referenceEvidence);check(goEvidenceHash(e.contract)===e.contractHash&&e.contractHash===e.referenceEvidence.contractHash
      &&e.proof.proofHash===e.referenceEvidence.proof.proofHash&&isDeepStrictEqual(e.proof,e.referenceEvidence.proof)
      &&e.prompt===goPlanRepairPrompt(e.contract)&&e.promptHash===goEvidenceHash(e.prompt),'REPAIR_SOURCE_BINDING');
    const irreversible=e.motherId==='snapshot-17041'&&e.condition==='perturbed';
    check(irreversible?g.score===null&&!g.diagnostics.continuationQuality.discriminates:g.score===100&&g.diagnostics.continuationQuality.discriminates,'REPAIR_SOURCE_GATE');
    check(g.diagnostics.stateTracking.score===100&&g.diagnostics.planAssessment.score===100
      &&g.diagnostics.planAssessment.expected===(e.condition==='perturbed'?'repair':'retain'),'REPAIR_DIAGNOSTIC_GATE');
    check(e.condition==='perturbed'&&!irreversible?g.diagnostics.repairGain.score===100:g.diagnostics.repairGain.score===null,'REPAIR_OPPORTUNITY_GATE');
    check(!irreversible||g.diagnostics.constraintRepair.score===100,'REPAIR_CONSTRAINT_GATE');
    const stale=gradeGoPlanRepair(e.contract,e.staleControl.rawOutput,e.proof).grade;
    check(isDeepStrictEqual(stale,e.staleControl.grade),'REPAIR_STALE_CONTROL_CHANGED');
  }
  check(mothers.size===2&&new Set(c.entries.map(e=>`${e.motherId}/${e.condition}/${e.contract.observation}`)).size===10
    &&c.entries.filter(e=>e.condition==='benign').length===2,'REPAIR_SOURCE_COVERAGE');return c;
}
async function main(){const out=path.join(root,'data/pilots/dsr-go-v1/plan-repair-v2');
  const source='work/go-phase8/sequence-model-1791086698039/local_model-export.json',bundle=JSON.parse(await fs.readFile(path.join(root,source),'utf8')),
    {exportHash,...body}=bundle;
  check(exportHash===goEvidenceHash(body)&&exportHash==='2b129617a2fc1a319035dc1b492d9a830a095fb96b868b7e0361cde12da7f0d3','REPAIR_SEED_EXPORT');
  const e=bundle.reports.find(e=>e.id==='MULTISTAGE-variation_prediction-snapshot-17041').report.sequenceEvidence;
  verifyGoFiniteGoalProof(e.proof);const prior=JSON.parse(e.rawOutput),first=e.proof.nodes[e.proof.nodes[e.proof.root].edges.find(a=>a.move===prior.moves[0]).to];
  check(e.grade.score<100&&first.mode==='complete','REPAIR_SEED_NOT_ERROR');
  const candidates=first.edges.filter(a=>e.proof.nodes[a.to].value===first.value).map(a=>a.move).sort((a,b)=>{
    const legal=m=>{const s=new GoState(e.contract.goal.go.position);s.play(prior.moves[0]);s.play(m);return s.analyze(prior.moves[2]).legal;};
    return Number(legal(a))-Number(legal(b))||a.localeCompare(b);
  });
  check(candidates.length,'REPAIR_NO_STRONG_REPLY');const entries=[];
  const sourceCorpus='data/pilots/dsr-go-v1/sequence-multistage-v1/corpus.private.json',existing=JSON.parse(await fs.readFile(path.join(root,sourceCorpus),'utf8')),
    {corpusHash,...sourceBody}=existing;
  check(corpusHash===goEvidenceHash(sourceBody)&&corpusHash==='4fb2fcadf7e2d00542eda47da4eea948f9f3df08f3db918e01852a2abbfda411','REPAIR_DEVELOPMENT_SEED');
  const strategic=existing.entries.find(e=>e.motherId==='snapshot-17044'&&e.split==='development');verifyGoFiniteGoalProof(strategic.referenceEvidence.proof);
  const seeds=[{motherId:'snapshot-17041',goal:e.contract.goal,moves:prior.moves,reply:candidates[0],provenance:{sourceExport:source,sourceExportHash:exportHash,
    sourceTaskId:'MULTISTAGE-variation_prediction-snapshot-17041',priorModel:'Swift-1.5-Qwen3.8-27B-GGUF'}},
    {motherId:'snapshot-17044',goal:strategic.contract.goal,moves:JSON.parse(strategic.referenceEvidence.rawOutput).moves,reply:'A7',
      provenance:{sourceCorpus,sourceCorpusHash:corpusHash,sourceTaskId:strategic.id,priorModel:null,priorPlanSource:'exact-reference-control'}}];
  for(const seed of seeds)for(const condition of seed.motherId==='snapshot-17041'?['matched','perturbed','benign']:['matched','perturbed']){
    const base={version:'go-plan-repair-v1',goal:seed.goal,priorPlan:{moves:seed.moves},realizedReply:condition==='matched'?seed.moves[1]:condition==='benign'?'E6':seed.reply,observation:'delta_history'},proof=createGoPlanRepairProof(base);
    for(const observation of ['delta_history','full_board']){const contract={...base,observation},raw=goPlanRepairControl(contract,proof,'reference_control'),referenceEvidence=gradeGoPlanRepair(contract,raw,proof),
        stale=JSON.parse(raw);stale.move=seed.moves[2];stale.planDisposition='retain';
      const staleEvidence=gradeGoPlanRepair(contract,JSON.stringify(stale),proof),id=`REPAIR-${seed.motherId}-${goEvidenceHash(contract).slice(0,12)}`;
      entries.push({id,motherId:seed.motherId,sourceFamilyId:'seeded-legal-playout-snapshot-v1',split:'development',condition,contract,contractHash:goEvidenceHash(contract),proof,
        prompt:goPlanRepairPrompt(contract),promptHash:goEvidenceHash(goPlanRepairPrompt(contract)),referenceEvidence,
        staleControl:{rawOutput:JSON.stringify(stale),grade:staleEvidence.grade},provenance:{seededPriorPlan:true,sameModelConversation:false,
          ...seed.provenance,previousDevelopmentExposure:true}});
    }
  }
  const content={schemaVersion:1,version:GO_REPAIR_CORPUS_VERSION,motherCount:2,constructionFamilies:1,independentNewMothers:0,modelCalls:0,formalRankingReady:false,entries,
    scope:'seeded-plan-repair-checkpoint-not-same-session-self-correction',policy:{perTaskOutputTokens:32000,taskWallTimeoutMs:600000,maxCalls:1,sourceRetuningFromCandidateOutputs:false}};
  const corpus={...content,corpusHash:goEvidenceHash(content)};verifyGoRepairCorpus(corpus);await fs.mkdir(out,{recursive:true});await fs.writeFile(path.join(out,'corpus.private.json'),JSON.stringify(corpus,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({out,corpusHash:corpus.corpusHash,mothers:2,modelCalls:0,entries:entries.map(x=>({id:x.id,reference:x.referenceEvidence.grade.score,stale:x.staleControl.grade.score,diagnostics:x.referenceEvidence.grade.diagnostics}))}));
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error(e.message);process.exitCode=1;});
