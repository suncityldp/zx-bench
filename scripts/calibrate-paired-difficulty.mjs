// Offline development pack. The two observations are supplied, never sampled by score.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const [packFile,pairsFile,output] = process.argv.slice(2);
if (!output) throw Error('Usage: node scripts/calibrate-paired-difficulty.mjs pack.json pairs.json output-directory');
const core = new URL('../packages/core/dist/',import.meta.url);
const {createBenchmarkPack,verifyBenchmarkPack} = await import(new URL('contracts/pack.js',core));
const {hashScenarioShort} = await import(new URL('contracts/canonicalize.js',core));
const {computeSourceQuestionDimAvgs} = await import(new URL('sourceQuestionScoring.js',core));
const read = f => JSON.parse(fs.readFileSync(f,'utf8'));
const pack = read(packFile), pairs = read(pairsFile);
verifyBenchmarkPack(pack);
const byId = new Map(pairs.map(r=>[r.id,r]));
assert.equal(byId.size,pairs.length);
assert.equal(pairs.length,pack.scenarios.length);
// Same four breakpoints as calibrate-math-difficulty.mjs. Never round before classification.
const band = mean => mean>=80?'easy':mean>=60?'medium':mean>=40?'hard':'adversarial';
const groups = new Map(), rows = [];
for (const s of pack.scenarios) {
  const r = byId.get(s.id), origin = s.benchmarkSource;
  assert.equal(r.source,origin?.id??s.id);
  assert.equal(r.hash,s.scenarioHash,s.id);
  assert.equal(hashScenarioShort(s),s.scenarioHash,s.id);
  assert.equal(r.old,s.difficulty,s.id);
  const samples = r.observations;
  assert(samples.length<=2 && new Set(samples.map(x=>x.family)).size===samples.length,s.id);
  for (const x of samples) {
    assert(x.model && x.family && x.model.toLowerCase().includes(x.family),s.id);
    assert(Number.isFinite(x.score) && x.score>=0 && x.score<=100,s.id);
  }
  const mean = samples.length===2 ? (samples[0].score+samples[1].score)/2 : null;
  const gap = samples.length===2 ? Math.abs(samples[0].score-samples[1].score) : null;
  const level = mean===null ? s.difficulty : band(mean);
  const discriminationTier = gap===null ? 'insufficient'
    : gap>=40 ? 'high' : gap>=15 ? 'medium' : mean===100 ? 'saturated' : mean===0 ? 'floor' : 'low';
  const nearBoundary = mean!==null && [40,60,80].some(b=>Math.abs(mean-b)<=5);
  const reviewLow = mean!==null && mean<10 && Math.max(...samples.map(x=>x.score))<30;
  const stabilityFlags = [
    ...(reviewLow ? ['review_low'] : []),
    ...(nearBoundary ? ['near_boundary'] : []),
    ...(gap===100 ? ['polarized_100_0'] : []),
    ...(r.notes?.includes('partial_requests') ? ['partial_requests'] : []),
  ];
  const row = {...r,dimension:s.dimension,mean,gap,discriminationTier,nearBoundary,stabilityFlags,level,changed:level!==s.difficulty,
    status:mean===null?'insufficient':'paired',reviewLow};
  rows.push(row);
  if (!groups.has(r.source)) groups.set(r.source,[]);
  groups.get(r.source).push(row);
}
const sources = [...groups].map(([source,items])=>{
  const complete = items.every(x=>x.mean!==null);
  const mean = complete ? items.reduce((a,x)=>a+x.mean,0)/items.length : null;
  return {source,instances:items.map(r=>r.id),mean,level:complete?band(mean):null,
    sameModels:new Set(items.map(x=>x.observations.map(o=>o.model).sort().join('|'))).size===1};
});
const levels = new Map(rows.map(r=>[r.id,r.level]));
const next = createBenchmarkPack(pack.scenarios.map(s=>{
  const difficulty = levels.get(s.id);
  if (difficulty===s.difficulty) return s;
  // Pin the source weight that was implicit in the old pack before changing the filter label.
  const source=s.benchmarkSource??{id:s.id,releaseId:pack.hash,scenarioHash:s.scenarioHash,
    dimension:s.dimension,category:s.category,taskCount:1};
  const revised={...s,difficulty,benchmarkSource:{...source,difficulty:source.difficulty??s.difficulty}};
  return {...revised,scenarioHash:hashScenarioShort(revised)};
}));
verifyBenchmarkPack(next);
const scores=pack.scenarios.map((s,i)=>({scenarioId:s.id,dimension:s.dimension,
  modelOutput:'weight parity',totalScore:(i*47+13)%101,environmentError:false}));
const before=computeSourceQuestionDimAvgs(scores,pack.scenarios);
const after=computeSourceQuestionDimAvgs(scores,next.scenarios);
assert(before.size>0 && before.size===after.size);
for(const [dim,v] of before) assert(Math.abs(after.get(dim)-v)<1e-9,dim);
const hist = labels => Object.fromEntries(['easy','medium','hard','adversarial'].map(k=>[k,labels.filter(l=>l===k).length]));
const summary={input:pack.hash,output:next.hash,instances:rows.length,paired:rows.filter(r=>r.mean!==null).length,
  sources:sources.length,pairedSources:sources.filter(r=>r.mean!==null).length,
  changed:rows.filter(r=>r.changed).length,retainedMissing:rows.filter(r=>r.mean===null).map(r=>r.id),
  prior:hist(rows.map(r=>r.old)),current:hist(rows.map(r=>r.level)),veryLow:rows.filter(r=>r.reviewLow).length,
  weightParityDimensions:before.size};
fs.mkdirSync(output,{recursive:true});
const save=(name,value)=>fs.writeFileSync(path.join(output,name),JSON.stringify(value),{flag:'wx'});
save('paired-pack.json',next);
save('paired-labels.json',{summary,rows,sources});
console.log(JSON.stringify(summary));
