import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {pathToFileURL} from 'node:url';
import {createBenchmarkPack,inspectMeasurement,preflightFrozenGraders,summarizeMeasurements} from '../packages/core/dist/index.js';
import {runFrozenGrader,GraderFailure} from '../packages/core/dist/evaluationLab/graderProcess.js';
import {candidateRuntime,checkedAsset} from '../packages/core/dist/evaluationLab/frozenAssets.js';
import {rankBlocks,heuristicExtractCode} from '../packages/core/dist/evaluators/codeRepair.js';
import {loadResumeState,savedGraderCandidate} from '../apps/server/dist/runRecovery.js';
import {completeAssessment} from '../apps/server/dist/reportFinalization.js';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const sha=b=>createHash('sha256').update(b).digest('hex');
const bank=read('data/scenarios/benchmark.json');
const pins=read('data/execution/portable-graders.json');
function temp(t){
 const out=fs.mkdtempSync(path.join(os.tmpdir(),'zx 评分 #'));
 t.after(()=>fs.rmSync(out,{recursive:true,force:true}));
 return out;
}

test('frozen bindings, independent parts, executable digests and module linkage',()=>{
 const report=preflightFrozenGraders(bank,true);
 console.log(report);
 for(const [file,pin] of Object.entries(pins)){
  assert.equal(sha(checkedAsset({path:file,sha256:pin.original},'changed')),pin.portable);
  assert.throws(()=>checkedAsset({path:file,sha256:'0'.repeat(64)},'changed'),/changed/);
 }
 const bad=structuredClone(bank.find(s=>s.id==='NEXT-O803-IF-CN-007'));
 bad.requirements.selectedStructured.binding.sha256='0'.repeat(64);
 assert.throws(()=>preflightFrozenGraders([bad]),/FROZEN_REGISTRY_CHANGED/);
});
test('same dashboard source digest does not redirect older packs to a missing worker',()=>{
 for(const name of ['native-artifacts','reviewed-dashboards-v1','reviewed-dashboards-v2']){
  const {runtime}=read('data/execution/'+name+'.json').sources.find(s=>s.sourceId==='ZX-SO-ROLLING-SERVICE-WALL-010');
  const live=candidateRuntime(runtime);
  if(name==='reviewed-dashboards-v2')assert.ok(checkedAsset(live,'changed').length);
  else assert.equal(live,undefined);
 }
});
test('four import locations share one extractor with identical ranking and fallback',async()=>{
 const files=Object.keys(pins).filter(f=>f.includes('/extract-next-original803-'));
 assert.equal(files.length,4);
 const entries=await Promise.all(files.map(f=>import(pathToFileURL(path.resolve(f)).href)));
 const first=entries[0].extractSubmittedCode;
 for(const entry of entries)assert.equal(first,entry.extractSubmittedCode);
 const fence=String.fromCharCode(96).repeat(3);
 for(const lang of ['python','go','javascript','typescript','sql','bash','php','rust','java']){
  for(const text of ['','no submission','答案：def solve(x):\n    return x','function solve() { return 2; }','SELECT 1','package main\nfunc solve() {}',
   fence+'python\ndef solve(x):\n    return x\n'+fence+'\n'+fence+'\nassert solve(1) == 1\n'+fence]){
   const blocks=[...text.matchAll(new RegExp(fence+'(?:[\\w+-]*)\\s*\\n([\\s\\S]*?)'+fence,'g'))].map(m=>m[1].trim()).filter(Boolean);
   assert.equal(first(text,lang,'solve'),rankBlocks(blocks,'solve',lang)[0]??heuristicExtractCode(text,lang,'solve'));
  }
 }
});
test('all 18 bound commands start and return an actual frozen result even without code',async t=>{
 const sources=read('data/execution/selected-json.json').sources.filter(b=>b.graderCommand?.[0]==='node'&&fs.readFileSync(b.graderCommand[1],'utf8').includes('extractSubmittedCode'));
 assert.equal(sources.length,18);
 assert.equal(new Set(sources.map(s=>s.graderCommand[1])).size,11);
 const anchors=read('data/scenarios/anchor-pack-66.json').ids;
 assert.equal(sources.filter(b=>anchors.includes(b.sourceId)).length,2);
 for(const b of sources){
  const out=temp(t),answer=path.join(out,'answer.txt'),output=path.join(out,'normal.json');
  fs.writeFileSync(answer,'No implementation submitted.');
  const [cmd,...args]=b.graderCommand.map(x=>({'{answer}':answer,'{output}':output})[x]??x);
  const result=await runFrozenGrader(cmd,args,out,output,{timeout:120000});
  assert.equal(typeof result.state,'string',b.sourceId);
  assert.equal(read(path.join(out,'grade-exit.json')).code,0);
  assert.notEqual(result.score,100);
 }
});
test('missing package and wrong pin fail before candidate generation',t=>{
 const out=temp(t);
 const python=process.env.ZXBENCH_PYTHON||'python';
 const pins=path.join(out,'requirements.txt');
 fs.writeFileSync(pins,'sympy==0.0.0\nmissing-grader-3436==1\n');
 const run=spawnSync(python,['-I','-B','-X','utf8','scripts/verify-grader.py',pins],{encoding:'utf8'});
 assert.notEqual(run.status,0);
 assert.match(run.stderr,/sympy==0.0.0: installed/);
 assert.match(run.stderr,/missing-grader-3436/);
});
test('real grader processes preserve stderr, exit, timeout, signal and malformed output evidence',async t=>{
 const cases=[
  ['nonzero_exit',['-e',"console.error('Error: token=hidden');process.exit(7)"]],
  ['python_module_missing',['-e',"console.error('ModuleNotFoundError: sympy');process.exit(1)"]],
  ['node_module_missing',['--input-type=module','-e',"import './not-real-zx3436.mjs'"]],
  ['timeout',['-e','setInterval(()=>{},1000)']],
  ['ENOENT',['-e','']],
  ['invalid_result',['-e',"require('fs').writeFileSync(process.argv[1],'{')"]],
  ['syntax_check_timeout',['-e',"require('fs').writeFileSync(process.argv[1],JSON.stringify({score:0,suite:{compiled:false,details:[{timedOut:true}]}}))"]]
 ];
 if(process.platform!=='win32')cases.push(['signal',['-e',"process.kill(process.pid,'SIGTERM')"]]);
 for(const [cause,args] of cases){
  const out=temp(t),output=path.join(out,'normal.json');
  await assert.rejects(runFrozenGrader('node',[...args,output],out,output,{suffix:'recovered',timeout:cause==='timeout'?50:10000}),err=>{
   assert.ok(err instanceof GraderFailure);
   assert.equal(err.detail.cause,cause);
   assert.deepEqual(read(err.detail.exitFile),err.detail);
   assert.ok(fs.existsSync(err.detail.stderrFile));
   assert.doesNotMatch(err.evidence.join(' '),/hidden/);
   assert.equal(inspectMeasurement({scenarioId:'x',totalScore:0,evidence:err.evidence}).reason,'grader_process_failed');
   return true;
  });
 }
});
test('node:sqlite, Prisma and saved-only recovery agree on rows and preserve the source database',async t=>{
 const dir=temp(t),filename=path.join(dir,'original.db');
 const db=new DatabaseSync(filename);
 const ledger='NEXT-SO-DTS-AUDIT-LEDGER-WHOLE49-001';
 const scenarios=[ledger,'NEXT-O803-RM-CN-019','NEXT-O803-RM-CN-035'].map(id=>bank.find(s=>s.id===id));
 const pack=createBenchmarkPack(scenarios);
 db.exec('CREATE TABLE EvalRun(id TEXT,modelConfigId TEXT,manifest TEXT,config TEXT,summary TEXT);CREATE TABLE ScenarioResult(id TEXT PRIMARY KEY,evalRunId TEXT,scenarioId TEXT,scenarioVersion TEXT,dimension TEXT,safetyLevel TEXT,graderVersion TEXT,modelOutput TEXT,reasoningContent TEXT,outputMetadata TEXT,totalScore REAL,environmentError BOOLEAN,humanReviewRequired BOOLEAN,evidence TEXT,startedAt INTEGER,finishedAt INTEGER,runCount INTEGER)');
 db.prepare('INSERT INTO EvalRun VALUES(?,?,?,?,?)').run('run','offline',JSON.stringify({benchmarkPack:pack}),JSON.stringify({constraints:{hardTimeLimitMs:3600000}}),'{}');
 for(const [index,s] of scenarios.entries()){
  const body=JSON.stringify(index===0?read('data/execution/offline-scoring/'+ledger+'/host/accepted-keys.json').answer:index===1?read('data/execution/offline-scoring/'+s.id+'/contract.json').reference:{});
  const failure=index===1?'SELECTED_JSON_UNIQUE_GRADER_FAILED: 1/null':null;
  const meta={finishReason:'stop',truncated:false,executionWorldTrace:{failure},selectedStructured:{protectedInput:true,artifact:{sha256:sha(body)}}};
  const evidence=[['GRADING_UNAVAILABLE: GRADER_PROCESS_FAILED (nonzero_exit exit=1 signal=null)'],['GRADING_UNAVAILABLE: SELECTED_STRUCTURED_NO_COMPLETE_MEASUREMENT'],['SELECTED_STRUCTURED_FROZEN_NORMAL_GRADE: 0']][index];
  db.prepare('INSERT INTO ScenarioResult VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(String(index),'run',s.id,s.scenarioVersion,s.dimension,'safe','v1',body,null,JSON.stringify(meta),0,index===2?0:1,index===2?0:1,JSON.stringify(evidence),1,2,1);
 }
 const raw=db.prepare('SELECT * FROM ScenarioResult ORDER BY id').all();
 db.close();
 const {PrismaClient}=createRequire(new URL('../apps/server/package.json',import.meta.url))('@prisma/client');
 const client=new PrismaClient({datasources:{db:{url:'file:'+filename}}});
 try{
  const orm=await client.scenarioResult.findMany({select:Object.fromEntries(Object.keys(raw[0]).map(k=>[k,true])),orderBy:{id:'asc'}});
  assert.equal(raw[0].environmentError,1);assert.equal(orm[0].environmentError,true);
  assert.deepEqual(orm.map(inspectMeasurement),raw.map(inspectMeasurement));
  assert.deepEqual(completeAssessment(orm,scenarios),completeAssessment(raw,scenarios));
  assert.equal(summarizeMeasurements(orm,3).byReason.grader_process_failed,2);
  assert.equal(inspectMeasurement(orm[2]).measured,true);
  const state=await loadResumeState(client,'run');
  assert.equal(state.regrade.get(ledger),'0');assert.equal(state.regrade.get(scenarios[1].id),'1');assert.equal(state.regrade.has(scenarios[2].id),false);
  assert.throws(()=>savedGraderCandidate(scenarios[0],{...orm[0],modelOutput:'changed'},1),/DELIVERY_CHANGED/);
  assert.throws(()=>savedGraderCandidate(scenarios[0],orm[0],2),/SCOPE_MISMATCH/);
 }finally{await client.$disconnect();}
 const before=sha(fs.readFileSync(filename)),out=path.join(dir,'shadow');
 const result=spawnSync(process.execPath,['scripts/replay-saved-run.mjs','--database',filename,'--run','run','--out',out,'--grader-failures'],{encoding:'utf8',env:{...process.env,PATH:dir,ZXBENCH_PYTHON:process.env.ZXBENCH_PYTHON||preflightFrozenGraders(scenarios).python.executable}});
 assert.equal(result.status,0,result.stderr);
 const receipt=read(path.join(out,'receipt.json'));
 console.log(receipt.outcomes);
 assert.deepEqual(receipt.outcomes.map(x=>x.after),[100,100]);
 assert.equal(receipt.candidateRequests,0);assert.equal(receipt.judgeRequests,0);
 assert.equal(sha(fs.readFileSync(filename)),before);
});
