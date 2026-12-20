import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {review040,reviewRoute} from '../../packages/core/dist/evaluators/release040.js';
process.env.ZXBENCH_EDITION='040';
const { releasedBenchmark,releasedEligibility,selectReleasedPack }=await import('../../apps/server/dist/releasedBenchmark.js');
const rows=[...releasedBenchmark().byId.values()];
const errors=rows.map(q=>[q.id,...releasedEligibility(q).reasons]).filter(x=>x.length>1);
console.log(rows.length,errors.length,errors.slice(0,6), rows.filter(q=>q.requirements.reviewedInstruction?.auditPolicy).length,rows.filter(q=>JSON.stringify(q.requirements).includes('criticalEvidenceContract')).length);
assert.equal(errors.length,0);
const pack=selectReleasedPack(rows,{evaluationMode:'official'});
assert.equal(pack.scenarios.length,1040);
assert.equal(pack.hash,'372717473ef4eb7b6f9a58f8bb203ef124093ea83009c15f5e8b0d7b0c76d486');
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
