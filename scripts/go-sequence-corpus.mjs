// Prospective, model-free multistage screening. One procedural construction
// family; distinct snapshots are not claimed to be independent source families.
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {GoState,indexCoordinate,coordinateIndex,authoredGoFiniteGoal,createGoFiniteGoalProof,
  gradeGoSequence,regradeGoSequence,goSequencePrompt} from '../packages/core/dist/index.js';
import {goEvidenceHash} from '../packages/core/dist/go/katagoProtocol.js';
import {procedural} from './go-challenge-screen.mjs';
export const VERSION='go-multistage-sequence-corpus-v1';
const family='seeded-legal-playout-snapshot-v1';
const check=(ok,code)=>{if(!ok)throw Error(code);};
const legal=s=>Array.from({length:81},(_,i)=>indexCoordinate(i)).filter(m=>s.analyze(m).legal);
function groups(position){
  const board=[...new GoState(position).snapshot().board].reverse().join(''),seen=new Set(),result=[];
  for(let i=0;i<81;i++)if(board[i]!=='.'&&!seen.has(i)){
    const todo=[i],stones=[],liberties=new Set();seen.add(i);
    while(todo.length){const at=todo.pop();stones.push(indexCoordinate(at));
      for(const n of [...(at%9?[at-1]:[]),...(at%9<8?[at+1]:[]),...(at>=9?[at-9]:[]),...(at<72?[at+9]:[])]){
        if(board[n]==='.')liberties.add(n);else if(board[n]===board[i]&&!seen.has(n)){seen.add(n);todo.push(n);}
      }
    }result.push({color:board[i],stones:stones.sort(),liberties:liberties.size});
  }return result;
}
function removed(s,c,previous=[]){const color=c.goal.objective.actor==='B'?'W':'B',board=[...s.snapshot().board].reverse().join('');
  return c.goal.objective.targets.filter(t=>previous.includes(t)||board[coordinateIndex(t)]!==color);}
function answer(c,policy,proof){
  const s=new GoState(c.goal.go.position),moves=[];let gone=[],node=proof?.nodes[proof.root];
  for(let i=0;i<3;i++){
    const actions=legal(s),maximize=s.toMove===c.goal.objective.actor;
    check(actions.length,'SEQUENCE_SOURCE_NO_ACTION');
    const value=m=>{const next=new GoState(s.snapshot().position);next.play(m);return removed(next,c,gone).length;};
    const capture=m=>s.analyze(m).captured;
    let move=i===0&&c.kind==='threat_identification'?c.plannedMove:policy==='reference'&&node?.edges
      ?node.edges.find(e=>proof.nodes[e.to].value===node.value).move:policy==='target-greedy'
      ?actions.sort((a,b)=>(maximize?value(b)-value(a):value(a)-value(b))||a.localeCompare(b))[0]
      :policy==='capture-greedy'?actions.sort((a,b)=>capture(b)-capture(a)||a.localeCompare(b))[0]:actions.sort()[0];
    moves.push(move);s.play(move);gone=removed(s,c,gone);
    const edge=node?.edges?.find(e=>e.move===move);if(edge)node=proof.nodes[edge.to];
  }
  return JSON.stringify({moves:c.kind==='threat_identification'?moves.slice(1):moves,removedTargets:gone});
}
const admission=e=>e.grade.score===100&&e.grade.plies.filter(p=>p.discriminates).length>=2;
export async function buildSequenceCorpus(directory){
  await fs.mkdir(directory);const entries=[],attempts=[],seen=new Set();
  const policy={developmentSource:'work/go-phase8/challenge-corpus-v2/corpus.private.json',holdoutSeed:33006,screenNodes:12000,
    minDiscriminatingPlies:2,maxTargetGreedyScore:85,perTurnMaxOutputTokens:32000,episodeWallTimeoutMs:600000,
    split:'previous-root-development-vs-fresh-never-called-holdout'};
  const previous=JSON.parse(await fs.readFile(policy.developmentSource,'utf8')),{corpusHash,...previousBody}=previous;
  check(corpusHash===goEvidenceHash(previousBody),'SEQUENCE_DEVELOPMENT_SOURCE_CHANGED');
  const candidates=previous.conditions.filter(e=>e.contract.objective.horizonPlies===3&&e.contract.objective.metric==='capture_original')
    .map(e=>({goal:structuredClone(e.contract),motherId:e.motherId,split:'development',provenance:{sourceCondition:e.id,previousRootChoiceExposure:true,historyResetExplicit:true,strongPlayerMidgame:false}}));
  const seed=policy.holdoutSeed,position=procedural(seed,65+(seed%4)*10),enemy=position.initialPlayer==='B'?'W':'B',weak=groups(position)
    .filter(g=>g.color===enemy&&g.liberties<=3&&g.stones.length<=12).sort((a,b)=>a.liberties-b.liberties||a.stones.length-b.stones.length||a.stones[0].localeCompare(b.stones[0]));
  for(const set of [weak.slice(0,3),weak.slice(0,4),weak.slice(1,4),weak.slice(0,2),weak.slice(-3)]){
    const targets=[...new Set(set.flatMap(g=>g.stones))].sort();if(targets.length<2||targets.length>16)continue;
    const goal=authoredGoFiniteGoal('capture');goal.go.position=position;goal.objective={metric:'capture_original',actor:position.initialPlayer,targets,horizonPlies:3};
    candidates.push({goal,motherId:`snapshot-${seed}`,split:'holdout',provenance:{seed,originalPlies:65+(seed%4)*10,previousRootChoiceExposure:false,historyResetExplicit:true,strongPlayerMidgame:false}});
  }
  for(const candidate of candidates){
      const {motherId,split,provenance}=candidate;if(entries.some(e=>e.motherId===motherId))continue;
      const goal=candidate.goal;goal.version='go-finite-goal-v1';goal.go.familyId=`sequence-${motherId}`;
      goal.go.budget={perTurnMaxOutputTokens:32000,maxCumulativeOutputTokens:32000,maxModelCalls:1,episodeWallTimeoutMs:600000};goal.proofBudget.maxNodes=policy.screenNodes;
      const signature=goEvidenceHash({position:goal.go.position,targets:goal.objective.targets});if(seen.has(signature))continue;seen.add(signature);
      const attempt={motherId,split,signature,targets:goal.objective.targets.length};
      try{
        const proof=createGoFiniteGoalProof(goal);if(!proof.actions.some(a=>a.value<proof.optimalValue)){attempt.reason='ROOT_NO_DISCRIMINATION';continue;}
        // Published budget permits complete submitted-prefix expansion. Rebind
        // the valid reference certificate; its transitions/values do not change.
        goal.proofBudget.maxNodes=100000;proof.contract=structuredClone(goal);proof.contractHash=goEvidenceHash(goal);
        const {proofHash,...pb}=proof;proof.proofHash=goEvidenceHash(pb);
        const variation={version:'go-strategic-sequence-v1',kind:'variation_prediction',goal},reference=gradeGoSequence(variation,answer(variation,'reference',proof));
        if(!admission(reference)){attempt.reason='FEWER_THAN_TWO_MEANINGFUL_PLIES';continue;}
        const targetGreedy=gradeGoSequence(variation,answer(variation,'target-greedy'));
        if(targetGreedy.grade.score===null||targetGreedy.grade.score>policy.maxTargetGreedyScore){attempt.reason='TARGET_GREEDY_PASSES';continue;}
        let threat,threatReference,threatGreedy;
        // A completely secured or completely lost plan often leaves only one
        // meaningful reply. Include intermediate root values, without model data.
        const representative=new Map();for(const a of proof.actions)if(!representative.has(a.value))representative.set(a.value,a.move);
        const plans=[...representative.values(),JSON.parse(targetGreedy.rawOutput).moves[0]].slice(0,10);
        for(const plannedMove of [...new Set(plans)]){
          const c={...variation,kind:'threat_identification',plannedMove},e=gradeGoSequence(c,answer(c,'reference',proof));
          if(admission(e)){const greedy=gradeGoSequence(c,answer(c,'target-greedy'));
            if(greedy.grade.score!==null&&greedy.grade.score<=policy.maxTargetGreedyScore){threat=c;threatReference=e;threatGreedy=greedy;break;}}
        }
        // Admit protocols separately; a good B task must not be discarded just
        // because this mother cannot support a meaningful two-action C task.
        for(const [contract,referenceEvidence,targetGreedyEvidence] of [[variation,reference,targetGreedy],...(threat?[[threat,threatReference,threatGreedy]]:[])]){
          const baselines=['target-greedy','capture-greedy','first-legal'].map(name=>{const e=name==='target-greedy'?targetGreedyEvidence:gradeGoSequence(contract,answer(contract,name));return {name,rawOutput:e.rawOutput,score:e.grade.score,losses:e.grade.plies.map(p=>p.loss)};});
          const prompt=goSequencePrompt(contract);entries.push({id:`MULTISTAGE-${contract.kind}-${motherId}`,motherId,sourceFamilyId:family,split,
            contract,contractHash:goEvidenceHash(contract),prompt,promptHash:goEvidenceHash(prompt),referenceEvidence,baselines,
            targetGreedyEvidence,provenance});
        }
        attempt.reason=threat?'ACCEPTED_B_AND_C':'ACCEPTED_B_ONLY';console.log(JSON.stringify({accepted:motherId,split,protocols:threat?2:1,discriminating:reference.grade.plies.filter(p=>p.discriminates).length,targetGreedy:targetGreedy.grade.score}));
      }catch(e){attempt.reason=e.code??e.message;}
      finally{attempts.push(attempt);}
  }
  const body={schemaVersion:1,version:VERSION,policy,entries,attempts,motherCount:new Set(entries.map(e=>e.motherId)).size,constructionFamilies:1,independentSourceFamilyCount:null,
    modelRequests:0,formalRankingReady:false,modelCalibrated:false,sourceHash:goEvidenceHash(await fs.readFile(new URL(import.meta.url),'utf8')),
    generatorSourceHash:goEvidenceHash(await fs.readFile(new URL('./go-challenge-screen.mjs',import.meta.url),'utf8')),
    developmentSourceHash:previous.corpusHash,
    disclosure:'One procedural family. Development reuses previously root-tested boards; not new independent samples. Fresh seed33006 holdout never model-called. Both protocols require >=2 discriminating optimal plies and target-greedy <=85. Holdout never returned by the public catalogue.'};
  const corpus={...body,corpusHash:goEvidenceHash(body)};
  await fs.writeFile(path.join(directory,'screening.json'),JSON.stringify({policy,attempts,mothers:corpus.motherCount},null,2)+'\n',{flag:'wx'});
  check(entries.some(e=>e.split==='development')&&entries.some(e=>e.split==='holdout'),'SEQUENCE_INSUFFICIENT_MULTISTAGE_SOURCES');
  await fs.writeFile(path.join(directory,'corpus.private.json'),JSON.stringify(corpus)+'\n',{flag:'wx'});
  console.log(JSON.stringify({frozen:corpus.corpusHash,mothers:corpus.motherCount,development:entries.filter(e=>e.split==='development').length,holdout:entries.filter(e=>e.split==='holdout').length,modelRequests:0}));return corpus;
}
export async function verifySequenceCorpus(value){
  const {corpusHash,...body}=value;check(corpusHash===goEvidenceHash(body)&&value.version===VERSION&&value.schemaVersion===1&&value.formalRankingReady===false
    &&value.modelRequests===0&&value.sourceHash===goEvidenceHash(await fs.readFile(new URL(import.meta.url),'utf8'))
    &&value.generatorSourceHash===goEvidenceHash(await fs.readFile(new URL('./go-challenge-screen.mjs',import.meta.url),'utf8')),'GO_SEQUENCE_CORPUS_IDENTITY');
  check(value.motherCount===new Set(value.entries.map(e=>e.motherId)).size&&new Set(value.entries.map(e=>e.id)).size===value.entries.length,'GO_SEQUENCE_CORPUS_COVERAGE');
  for(const mother of new Set(value.entries.map(e=>e.motherId))){
    const pair=value.entries.filter(e=>e.motherId===mother),split=mother===`snapshot-${value.policy.holdoutSeed}`?'holdout':'development';
    check(pair.length>=1&&pair.length<=2&&new Set(pair.map(e=>e.contract.kind)).size===pair.length&&pair.every(e=>e.split===split),'GO_SEQUENCE_CORPUS_SPLIT');
    if(pair.length===2)check(isDeepStrictEqual(pair[0].contract.goal,pair[1].contract.goal),'GO_SEQUENCE_CORPUS_PAIR');
  }
  for(const e of value.entries){
    const grade=regradeGoSequence(e.referenceEvidence);check(admission({grade})&&e.contractHash===goEvidenceHash(e.contract)
      &&isDeepStrictEqual(e.contract,e.referenceEvidence.contract)&&e.prompt===goSequencePrompt(e.contract)&&e.promptHash===goEvidenceHash(e.prompt),'GO_SEQUENCE_CORPUS_TASK');
    const greedy=regradeGoSequence(e.targetGreedyEvidence);check(greedy.score!==null&&greedy.score<=value.policy.maxTargetGreedyScore
      &&isDeepStrictEqual(e.targetGreedyEvidence.contract,e.contract)&&e.baselines.find(b=>b.name==='target-greedy').score===greedy.score,'GO_SEQUENCE_CORPUS_SHORTCUT');
  }return value;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){const [mode,file]=process.argv.slice(2);
  (mode==='build'?buildSequenceCorpus(file):mode==='verify'?fs.readFile(file,'utf8').then(t=>verifySequenceCorpus(JSON.parse(t))):Promise.reject(Error('Usage: go-sequence-corpus.mjs build DIRECTORY | verify CORPUS')))
    .then(c=>console.log(JSON.stringify({verifiedOrBuilt:true,hash:c.corpusHash,mothers:c.motherCount}))).catch(e=>{console.error(e.message);process.exitCode=1;});}
