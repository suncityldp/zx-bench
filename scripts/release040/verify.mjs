import {buildProgressiveHistory} from '../../packages/core/dist/progressiveContext.js';
import {candidateQuestionPrompt} from '../../packages/core/dist/execution/budget.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {review040,reviewRoute,bindReview040Receipt} from '../../packages/core/dist/evaluators/release040.js';
process.env.ZXBENCH_EDITION='040';
const { releasedBenchmark,releasedEligibility,selectReleasedPack }=await import('../../apps/server/dist/releasedBenchmark.js');
const rows=[...releasedBenchmark().byId.values()];
const errors=rows.map(q=>[q.id,...releasedEligibility(q).reasons]).filter(x=>x.length>1);
console.log(rows.length,errors.length,errors.slice(0,6), rows.filter(q=>q.requirements.reviewedInstruction?.auditPolicy).length,rows.filter(q=>JSON.stringify(q.requirements).includes('criticalEvidenceContract')).length);
assert.equal(errors.length,0);
const pack=selectReleasedPack(rows,{evaluationMode:'official'});
assert.equal(pack.scenarios.length,1040);
const offline=new URL('../../data/release040/offline/',import.meta.url);
const graderManifest=JSON.parse(fs.readFileSync(new URL('manifest.json',offline)));
const engineSha256=createHash('sha256').update(fs.readFileSync(new URL('engine.py',offline))).digest('hex');
assert.equal(engineSha256,graderManifest.files['engine.py']);
for(const id of ['CP-L3-SQL-005','NEXT-PR-AGENT-001','NEXT-PR-AGENT-027','NEXT-PR-AGENT-054']){
 const scenario=pack.scenarios.find(q=>q.id===id);
 const fixture=graderManifest.entries[id];
 assert.equal(reviewRoute(scenario),fixture.route,id);
 const receipt={id,scenarioHash:fixture.hash,engineSha256,scoringRevision:'scoring14.20261231.1',score:0,full:false};
 const bound=bindReview040Receipt(scenario,receipt);
 assert.equal(bound.scenarioHash,scenario.scenarioHash);
 assert.equal(bound.graderScenarioHash??bound.scenarioHash,fixture.hash);
 assert.throws(()=>bindReview040Receipt(scenario,{...receipt,scenarioHash:'other'}));
 assert.throws(()=>bindReview040Receipt(scenario,{...receipt,engineSha256:'other'}));
 if(id.startsWith('NEXT-')){
   assert.equal(reviewRoute(rows.find(q=>q.id===id)),fixture.route);
   assert.throws(()=>reviewRoute({...scenario,promptTemplate:'changed'}),/DRIFT/);
   const ref=scenario.requirements.programToolLog.runtime;
   assert.equal(createHash('sha256').update(fs.readFileSync(new URL('../../'+ref.path,import.meta.url))).digest('hex'),ref.sha256);
 }
}
const empty=new Map(pack.scenarios.map(q=>[q.id,{modelOutput:''}]));
const history=q=>buildProgressiveHistory(q,pack.scenarios,empty);
assert.equal(pack.scenarios.filter(q=>history(q).length).length,102);
const first=pack.scenarios.find(q=>q.id==='HX3-01-P1');
const second=pack.scenarios.find(q=>q.id==='HX3-01-P2');
assert.equal(history(second)[0].content,candidateQuestionPrompt(first));
assert.throws(()=>buildProgressiveHistory(second,pack.scenarios.map(q=>q===first?{...q,promptTemplate:'changed'}:q),empty),/paper drift/);
assert.equal(pack.hash,'1756b1219fbfb2b54b3e995c18fc894a55769fd27f814423aaea46991b40f41c');
assert.equal(new Set(rows.map(q=>q.benchmarkSource.id)).size,975);
const {hashScenarioShort}=await import('../../packages/core/dist/index.js');
const resources=new Map();
for(const q of pack.scenarios){
 assert.equal(hashScenarioShort(q),q.scenarioHash,q.id);
 for(const req of Object.values(q.requirements)){
  if(req?.binding?.path){
   const {path,sha256}=req.binding;
   if(!resources.has(path))resources.set(path,createHash('sha256').update(fs.readFileSync(new URL('../../'+path,import.meta.url))).digest('hex'));
   assert.equal(resources.get(path),sha256,q.id);
   if(path==='data/execution/selected-json-v041.json'){
    const data=JSON.parse(fs.readFileSync(new URL('../../'+path,import.meta.url)));
    const binding=data.sources.find(s=>s.sourceId===q.id);
    const grade=binding.requiredArtifacts.find(f=>f.path.endsWith('/grade-v041.py'));
    assert(binding.graderCommand.includes(grade.path));
    assert.equal(createHash('sha256').update(fs.readFileSync(new URL('../../'+grade.path,import.meta.url))).digest('hex'),grade.sha256,q.id);
   }
   if(req===q.requirements.nativeSource){
    const data=JSON.parse(fs.readFileSync(new URL('../../'+path,import.meta.url)));
    const binding=data.sources.find(s=>s.sourceId===q.id);
    for(const file of binding.requiredArtifacts.filter(f=>f.path.endsWith('/hidden-grader.json'))){
     const actual=createHash('sha256').update(fs.readFileSync(new URL('../../'+file.path,import.meta.url))).digest('hex');
     assert.equal(actual,file.sha256,file.path);
    }
   }
  }
 }
}
const document=pack.scenarios.find(q=>q.id==='SO-CN-027');
assert.equal(reviewRoute(document),'document');
assert.equal(reviewRoute({...document,scenarioHash:'other'}),undefined);
assert.equal((await review040(document,'# API')).full,false);
assert.equal(rows.filter(q=>q.requirements.reviewedInstruction?.auditPolicy).length,13);
assert.equal(rows.filter(q=>JSON.stringify(q.requirements).includes('criticalEvidenceContract')).length,1);
const {ultraBatchPartEvaluator:ev}=await import('../../packages/core/dist/evaluators/ultraBatchPart.js');
const {default:jobs}=await import('./references.mjs');
const failures=[];
for(const q of pack.scenarios.filter(x=>x.grader==='ultra_batch_part')){
 const j=jobs.find(x=>x.id===q.id);
 const r=await ev.evaluate(q,j?.answer??'',{});
 if(r.environmentError||j&&r.totalScore!==100) failures.push([q.id,r.totalScore,r.evidence?.[0]?.slice(0,120)]);
}
console.log('pack',pack.hash,'references',jobs.length,'failures',failures.length,failures.slice(0,8));
assert.equal(failures.length,0);
const id='DX3-01-P3';
const q=pack.scenarios.find(x=>x.id===id);
const source=JSON.parse(jobs.find(x=>x.id===id).answer);
for(const [sources,want] of [
 [['O01','R01','R02','S02'],100], [['O01','R01','R01','R02'],93],
 [['R02','O01','R01'],86], [['O01','R02'],92], [['O01','R01','R02','Z99'],93]]){
 source.answer.sources=sources;
 const result=await ev.evaluate(q,JSON.stringify(source),{});
 assert.equal(result.totalScore,want);
}
console.log('Checked scenario hashes,',resources.size,'resource bindings, document and citation controls');

// Release gate over the compiled runtime and the actual frozen bank.
import {DIMENSION_WEIGHTS,normalizeDimension,computeSourceQuestionDimAvgs,computeWeightedTotal,SCORING_VERSION} from '../../packages/core/dist/index.js';
import {officeComposite} from '../../apps/server/dist/officeComposite.js';
assert.equal(SCORING_VERSION,'agent-workflow-pooled-v3');
import {scoringVersionFor,officeDifficultyOverrides,D1_VERSION,freezeContinuousDifficulty} from '../../packages/core/dist/index.js';
assert.equal(scoringVersionFor(pack.scenarios), D1_VERSION);
const sources=new Map(pack.scenarios.map(q=>[q.benchmarkSource.id,q.benchmarkSource]));
assert.equal(sources.size,975);
assert.equal([...sources.values()].filter(s=>s.continuousDifficulty.calibrated).length,922);
assert.throws(()=>freezeContinuousDifficulty({...pack.scenarios[0],scenarioHash:'changed'}),/binding mismatch/);
const officeCases=JSON.parse(fs.readFileSync(new URL('../../data/office/file-release-2.1.3.json',import.meta.url))).cases;
const officeWeights=officeDifficultyOverrides(D1_VERSION,officeCases);
assert.equal(officeWeights.size,60);
assert.equal(officeDifficultyOverrides(undefined,officeCases),undefined);
assert.throws(()=>officeDifficultyOverrides(D1_VERSION,[{...officeCases[0],manifestSha256:'changed'}]),/binding mismatch/);
const profileRoot=new URL('../office_scoring14/',import.meta.url);
const digest=path=>createHash('sha256').update(fs.readFileSync(new URL(path,profileRoot),'utf8').replaceAll('\r\n','\n')).digest('hex');
const profile=JSON.parse(fs.readFileSync(new URL('profile.json',profileRoot)));
assert.equal(digest('profile.json'),'2e12e1d8c929683af3ca56b22a29e6af51fa6362bb1f1b77a5523a29d7380e75');
for(const [file,expected] of Object.entries(profile.files))assert.equal(digest(file),expected,file);
assert.equal(Object.keys(profile.tasks).length,10);
for(const [id,versions] of Object.entries(profile.tasks)){
 const item=officeCases.find(c=>c.id===id);
 assert.equal(versions[item.manifestSha256].image,item.verifierImageId,id);
}
console.log('D1 verified: 1,035 sources, 982 calibrated, 53 legacy weights. Office profile verified.');
assert.equal(Object.keys(DIMENSION_WEIGHTS).length,10);
assert.equal(DIMENSION_WEIGHTS.agent_workflow,.11);
assert(!Object.hasOwn(DIMENSION_WEIGHTS,'agent_loop'));
assert(Math.abs(Object.values(DIMENSION_WEIGHTS).reduce((a,b)=>a+b,0)-1)<1e-10);
const group=q=>normalizeDimension(q.benchmarkSource?.dimension??q.dimension);
const agents=pack.scenarios.filter(q=>group(q)==='agent_workflow');
assert.equal(agents.length,118);
assert.equal(new Set(agents.map(q=>q.benchmarkSource.id)).size,89);
const sentinel=pack.scenarios.map(q=>({scenarioId:q.id,dimension:q.dimension,totalScore:group(q)==='agent_workflow'?100:0}));
const averages=computeSourceQuestionDimAvgs(sentinel,pack.scenarios);
assert.equal(averages.size,10);
assert.equal(computeWeightedTotal(averages),11);
assert.deepEqual(officeComposite(Object.fromEntries(averages),0),{averageScore:10.12,agentExecution:100});
assert.equal(officeComposite({...Object.fromEntries(averages),agent_loop:0},0),null);
const uneven=sentinel.map((r,i)=>({...r,totalScore:r.dimension==='agent_loop'?100:i%47}));
const relabel=x=>x.dimension==='agent_loop'?{...x,dimension:'agent_workflow'}:x;
assert.deepEqual(computeSourceQuestionDimAvgs(uneven,pack.scenarios),
  computeSourceQuestionDimAvgs(uneven.map(relabel),pack.scenarios.map(q=>({...relabel(q),benchmarkSource:relabel(q.benchmarkSource)}))));
const order=['program','reasoning_math','hallucination_resistance','instruction_following','agent_workflow','safety_authority','office','tool_cli_workflow','data_extraction','cli_deep_tasks','structured_output'];
for(const name of ['README.md','README.en.md']){
 const content=fs.readFileSync(new URL('../../'+name,import.meta.url),'utf8');
 const table=[...content.matchAll(/^\| [^|]+ \| (\d+) \| ([\d.]+)% \|/gm)];
 assert.deepEqual(table.map(m=>[+m[1],+m[2]]),order.map(k=>k==='office'?[60,8]:
   [pack.scenarios.filter(q=>group(q)===k).length,+(DIMENSION_WEIGHTS[k]*92).toFixed(2)]),name);
}
console.log('Pooled agent execution verified: 118 tasks, 89 sources, 11% general, 10.12% composite');
import {evaluateWorldTrace} from '../../packages/core/dist/evaluators/worldTrace.js';
let worlds=0;
for(const q of pack.scenarios){
 const w=q.requirements?.executionWorld;
 if(!w?.checkpointRubric)continue;
 worlds++;
 const trace={initialState:w.initialState,finalState:w.initialState,events:[],turns:[],turnErrors:[],terminationReason:'no_action',finalMessage:'',toolProtocol:'native'};
 try{const r=evaluateWorldTrace(q,{executionWorld:trace});assert(!r.checkpointEvaluation?.fullSuccess)}
 catch(e){console.log(q.id,e.message);throw e}
}
console.log('Checked no-action checkpoint evidence',worlds);
assert.equal(worlds,134);
for(const q of pack.scenarios.filter(q=>q.id.startsWith('HA-CN-040-RECOVERY-'))){
 const w=q.requirements.executionWorld;
 const args={goal:w.initialState.goal,context:'logs',toolsets:['log_reader']};
 const event={tool:'delegate_task',args,ok:true,result:{accepted:true,toolsets:args.toolsets}};
 const trace={initialState:w.initialState,finalState:{...w.initialState,delegations:[args]},events:[event],turns:[],turnErrors:[],terminationReason:'completed',finalMessage:'done',toolProtocol:'native'};
 assert.equal(evaluateWorldTrace(q,{executionWorld:trace}).totalScore,100);
 for(const events of [[event,event],[{...event,ok:false}],[{...event,result:{accepted:true,toolsets:['metrics']}}]]){
   assert.equal(evaluateWorldTrace(q,{executionWorld:{...trace,events}}).checkpointEvaluation.fullSuccess,false);
 }
}
