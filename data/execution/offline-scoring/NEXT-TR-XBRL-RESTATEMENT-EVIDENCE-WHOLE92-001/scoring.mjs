import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {R,read,sha,worlds} from './runtime.mjs';
export {R,read,sha,worlds};
export const ref=p=>({path:p,sha256:sha(p)});
export function save(p,x){fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,JSON.stringify(x,null,2)+'\n',{flag:'wx'});}
export function gradeWorld(id,out,certificatePath){
 assert(!fs.existsSync(out+'/normal-grade.json'),'NO_NORMAL_REPLAY');
 const root=worlds+'/'+id,state=read(root+'/state.json'),closed=read(root+'/closed.json');let result;
 if(!closed.protectedInput||(state.answerSource?.kind==='actual_provider_content'&&state.answerSource.protectedInput!==true))result={state:'input_protection_unknown',totalScore:null,full:null,businessObserved:false};
 else if(state.answerSource?.kind==='actual_provider_content'&&state.answerSource.finalDeclared!==true)result={state:'incomplete_provider_response_unknown',totalScore:null,full:null,businessObserved:false};
 else if(!state.answer?.trim())result={state:'answer_capture_unknown',totalScore:null,full:null,businessObserved:false};
 else{
  assert(certificatePath&&fs.existsSync(certificatePath),'PENDING_EXACT_TEXT_CERTIFICATE_NORMAL_NOT_CONSUMED');
  const cp=R+'/host/W92.catalog.json',catalog=read(cp),cert=read(certificatePath),receipt=read(cert.reviewReceipt.path);
  assert.equal(sha(cert.reviewReceipt.path),cert.reviewReceipt.sha256);assert.equal(cert.caseId,'W92');
  assert.equal(cert.publicTaskSha256,sha(R+'/public/task.json'));assert.equal(cert.publicEvaluationSha256,sha(R+'/public/evaluation.json'));assert.equal(cert.publicDocumentsSha256,sha(R+'/public/documents.json'));
  assert.deepEqual(cert.documentTextHashes,Object.fromEntries(read(R+'/public/documents.json').documents.map(d=>[d.id,sha(d.text.path)])));
  assert.equal(cert.catalogSha256,sha(cp));assert.equal(cert.answerSha256,sha(root+'/answer.txt'));
  const witness=receipt.rows.find(x=>x.id===id&&x.bindings.answerSHA===cert.answerSha256&&x.bindings.catalogSHA===cert.catalogSha256&&x.bindings.exactpublicSHA['task.json']===cert.publicTaskSha256&&x.bindings.exactpublicSHA['evaluation.json']===cert.publicEvaluationSha256&&x.bindings.documentsManifestSHA===cert.publicDocumentsSha256);
  assert(witness,'EXACT_TEXT_AND_DOCUMENTS_RECEIPT_REQUIRED');assert.deepEqual(witness.bindings.documentTextHashes,cert.documentTextHashes);
  assert.deepEqual(cert.facts,Object.fromEntries(Object.entries(witness.byFact).map(([k,v])=>[k,v.verdict])));
  assert.deepEqual(cert.errorKinds,Object.fromEntries(Object.entries(witness.byFact).filter(([k,v])=>v.verdict===false).map(([k,v])=>[k,v.errorCategory])));
  assert.deepEqual(cert.causeGroups,witness.businessErrors);assert.deepEqual(cert.secondaryIssues,witness.secondaryIssues);
  const ids=catalog.facts.map(f=>f.id),weights=Object.fromEntries(catalog.facts.map(f=>[f.id,f.weight]));
  assert.deepEqual(Object.keys(cert.facts).sort(),[...ids].sort());for(const v of Object.values(cert.facts))assert([true,false,null].includes(v));
  const failed=ids.filter(k=>cert.facts[k]===false),unknown=ids.filter(k=>cert.facts[k]===null),known=!unknown.length;
  const assigned=[];let nativeLoss=0,expertLoss=0;
  for(const group of cert.causeGroups){
   assert(group.causeId&&group.affectedFacts.length,'NAMED_ACTUAL_CAUSE_REQUIRED');
   for(const k of group.affectedFacts){assert(failed.includes(k),'CAUSE_MUST_POINT_TO_FALSE_FACT');assert(!assigned.includes(k),'FACT_CAUSE_ASSIGNED_ONCE');assigned.push(k);}
   const components=new Set(group.affectedFacts.map(k=>k.startsWith('n')?'native':'expert'));assert.equal(components.size,1,'INDEPENDENT_COMPONENT_ERRORS_NOT_MERGED');
   const deduction=Math.max(...group.affectedFacts.map(k=>weights[k]));
   if(components.has('native'))nativeLoss+=deduction;else expertLoss+=deduction;
  }
  assert.deepEqual(assigned.sort(),[...failed].sort(),'EVERY_FALSE_FACT_HAS_ONE_EXPLICIT_CAUSE');
  const component=(prefix,maximum,loss)=>{const subset=ids.filter(k=>k.startsWith(prefix)),f=subset.filter(k=>cert.facts[k]===false),u=subset.filter(k=>cert.facts[k]===null);return {score:u.length?null:maximum-loss,full:f.length?false:u.length?null:true,failedFacts:f,unknownFacts:u,maximum};};
  const native=component('n',15,nativeLoss),expert=component('e',85,expertLoss),full=failed.length?false:known?true:null,total=known?native.score+expert.score:null;
  result={state:known?'normal_scored':'semantic_unknown',totalScore:total,taskScore:total,full,taskFull:full,native,expert,modelScore:expert.score===null?null:expert.score/85*100,modelFull:expert.full,businessScore:total,businessFull:full,businessObserved:known,modelObserved:!expert.unknownFacts.length,knownFalseFacts:failed,unknownFacts:unknown,errorKinds:cert.errorKinds,substantiveErrorFacts:failed.filter(k=>k.startsWith('e')&&['object_or_evidence_representation','condition_or_scope'].includes(cert.errorKinds[k])),causeGroups:cert.causeGroups,secondaryIssues:cert.secondaryIssues,certificate:ref(certificatePath),reviewReceipt:cert.reviewReceipt,scorePolicy:'Each important fact retains its actual verdict. One initiating cause is charged once, using the largest affected item; independent causes add. No extra support bonus or auxiliary all-or-nothing block.'};
 }
 result={...result,worldId:id,caseId:'W92',answer:state.answerArtifact??null,answerSource:state.answerSource??null,stateArtifact:ref(root+'/state.json'),close:ref(root+'/closed.json'),scoreAxis:'whole92_retained_restatement_and_expert_fact_identity',sourceCatalog:ref(R+'/host/W92.catalog.json'),unit:'One complete new version of original92, not two original units or a new mother.',sessionKind:'Host exacttext artifact context; no native program, container or candidate code execution'};
 save(out+'/normal-grade.json',result);return result;
}
