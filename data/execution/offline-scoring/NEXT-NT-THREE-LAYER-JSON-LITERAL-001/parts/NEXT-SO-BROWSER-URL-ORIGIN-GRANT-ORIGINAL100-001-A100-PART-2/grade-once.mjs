import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const R=path.dirname(fileURLToPath(import.meta.url));
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const sha=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const ref=p=>({path:p.replaceAll('\\','/'),sha256:sha(p)});
const [inputRoot,outPath]=process.argv.slice(2);
assert(inputRoot&&outPath,'SOURCE_BOUND_INPUT_AND_UNIQUE_NORMAL_REQUIRED');
assert(!fs.existsSync(outPath),'NO_NORMAL_REPLAY');
const capture=read(path.join(inputRoot,'capture.json'));
const catalog=read(path.join(R,'host/catalog.json'));
const expected=read(catalog.reference.path);
assert.equal(sha(catalog.reference.path),catalog.reference.sha256);
for(const item of [capture.sourceArtifact,capture.result])if(item)assert.equal(sha(item.path),item.sha256);
const ids=expected.decisions.map(x=>x.id),N=ids.length;
assert.equal(new Set(ids).size,N);assert.equal(N,24);
let submitted=null;
if(capture.protectedInput===true&&capture.parseSucceeded===true&&capture.error===null&&capture.result)submitted=read(capture.result.path);
const rows=Array.isArray(submitted?.decisions)?submitted.decisions:[];
const found=new Map(ids.map(id=>[id,[]]));
const extraIds=[];
for(const row of rows){
 if(row&&typeof row==='object'&&!Array.isArray(row)&&found.has(row.id))found.get(row.id).push(row);
 else extraIds.push(row?.id??null);
}
const facts={},categories={},semanticOrigin={},perRecord=[];
for(const target of expected.decisions){
 const oid=target.id+'.origin',aid=target.id+'.allow';facts[oid]=null;facts[aid]=null;semanticOrigin[oid]=null;
 const candidates=found.get(target.id);
 const signatures=new Set(candidates.map(x=>JSON.stringify([Object.hasOwn(x,'origin'),x.origin,Object.hasOwn(x,'allow'),x.allow,x.abstain===true])));
 const conflict=signatures.size>1;
 const row=!conflict&&candidates.length?candidates[0]:null;
 let explicitAbstain=false;
 if(row){
  explicitAbstain=row.abstain===true;
  if(explicitAbstain){facts[oid]=false;facts[aid]=false;categories[oid]='explicit_not_completed';categories[aid]='explicit_not_completed'}
  else{
   if(Object.hasOwn(row,'origin')&&(row.origin===null||typeof row.origin==='string')){
    facts[oid]=row.origin===target.origin;
    if(facts[oid])semanticOrigin[oid]=true;
    else if(row.origin===null||row.origin==='null'||target.origin===null||target.origin==='null'){
     semanticOrigin[oid]=false;categories[oid]='origin_or_parse_state_mismatch';
    }else{
     try{semanticOrigin[oid]=new URL(row.origin).origin===target.origin;categories[oid]=semanticOrigin[oid]?'serialization_only':'different_effective_origin'}
     catch(error){if(!(error instanceof TypeError))throw error;categories[oid]='origin_output_mismatch_unattributed'}
    }
   }
   if(typeof row.allow==='boolean'){
    facts[aid]=row.allow===target.allow;
    if(!facts[aid])categories[aid]='grant_condition_or_effective_target_mismatch';
   }else if(row.allow===null){facts[aid]=false;categories[aid]='explicit_not_completed'}
  }
 }
 perRecord.push({id:target.id,originVerdict:facts[oid],grantVerdict:facts[aid],originIdentityEquivalent:semanticOrigin[oid],expected:target,actual:row?{origin:row.origin,allow:row.allow,abstain:explicitAbstain}:null,identicalDuplicateRows:Math.max(0,candidates.length-1),conflictingDuplicate:conflict,diagnosticGroup:'One per-request group of its unique lost output obligations; no additional causal/style penalty or independent-family claim.'});
}
const falseFacts=Object.keys(facts).filter(k=>facts[k]===false),unknown=Object.keys(facts).filter(k=>facts[k]===null);
const important=falseFacts.filter(k=>k.endsWith('.origin')?semanticOrigin[k]===false:categories[k]==='grant_condition_or_effective_target_mismatch');
const serializationOnly=falseFacts.filter(k=>categories[k]==='serialization_only');
const weight=k=>(k.endsWith('.origin')?30:70)/N;
const sum=a=>Number(a.reduce((s,k)=>s+weight(k),0).toFixed(12));
const lower=sum(Object.keys(facts).filter(k=>facts[k]===true)),upper=Number((lower+sum(unknown)).toFixed(12));
const core=important.length?false:ids.every(id=>semanticOrigin[id+'.origin']===true&&facts[id+'.allow']===true)?true:null;
const normal={at:new Date().toISOString(),sourceId:catalog.sourceId,sourceVersion:catalog.version,state:unknown.length?'partial_known_with_unknown':'normal_scored',score:unknown.length?null:lower,totalScore:unknown.length?null:lower,scoreLower:lower,scoreUpper:upper,full:falseFacts.length?false:unknown.length?null:true,facts,knownFalseFacts:falseFacts,unknownFacts:unknown,errorKinds:categories,substantiveErrorFacts:important,serializationOnlyFacts:serializationOnly,businessCorePass:core,businessComparisonEligible:core!==null,businessObserved:core!==null,originScore:ids.some(id=>facts[id+'.origin']===null)?null:sum(ids.map(id=>id+'.origin').filter(k=>facts[k]===true)),grantScore:ids.some(id=>facts[id+'.allow']===null)?null:sum(ids.map(id=>id+'.allow').filter(k=>facts[k]===true)),perRecord,unexpectedIds:extraIds,actualProgramExecutions:capture.actualProgramExecutions,capture:ref(path.join(inputRoot,'capture.json')),artifact:capture.sourceArtifact,returned:capture.result,public:ref(path.join(R,'public/complete-input.txt')),contract:ref(path.join(R,'answer-contract.json')),catalog:ref(path.join(R,'host/catalog.json')),reference:catalog.reference,normalizationForDiagnosticOnly:'URL parsing of an incorrect returned origin is used only to separate equivalent serialization from different actual identity. It never repairs a returned field or changes its strict points.',all24RecordsOneSource:true,noExtraCausalOrStyleDeduction:true,uniqueInternalCognitiveCauseNotProven:true,APIJudge:0,newReferenceExecutions:0};
fs.mkdirSync(path.dirname(outPath),{recursive:true});fs.writeFileSync(outPath,JSON.stringify(normal,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({score:normal.score,full:normal.full,core,originScore:normal.originScore,grantScore:normal.grantScore,importantWrong:important.length,serializationOnly:serializationOnly.length,unknown:unknown.length,programs:normal.actualProgramExecutions}));
