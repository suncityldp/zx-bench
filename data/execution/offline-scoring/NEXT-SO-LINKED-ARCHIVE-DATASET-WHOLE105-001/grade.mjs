const R=fileURLToPath(new URL('.',import.meta.url)),read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';


const require=createRequire(import.meta.url);
const jsonld=require('jsonld');
const offline=async url=>{throw Error('OUTPUT_CONTEXT_NOT_ALLOWED:'+url);};

function expandedNodes(value){
 if(Array.isArray(value)){for(const item of value)expandedNodes(item);return;}
 if(!value||typeof value!=='object')return;
 assert(!Object.hasOwn(value,'@context'),'OUTPUT_MUST_ALREADY_BE_EXPANDED');
 // A JSON literal is data, not a JSON-LD node; its ordinary keys may include @context.
 if(value['@type']==='@json'&&Object.hasOwn(value,'@value'))return;
 for(const [key,item] of Object.entries(value)){
  assert(key.startsWith('@')||/^[A-Za-z][A-Za-z0-9+.-]*:/.test(key),'OUTPUT_PROPERTY_IRI_NOT_EXPANDED');
  expandedNodes(item);
 }
}

export async function score(content){
 const expected=new Set(fs.readFileSync(R+'/host/expected.nq','utf8').split(/\r?\n/).map(x=>x.trim()).filter(Boolean));
 assert(expected.size>0,'FROZEN_REFERENCE_DATASET_EMPTY');
 let normalized,carrier;
 try{
  let text=content.trim();
  const fence=/^```[^\n]*\n([\s\S]*?)\n```\s*$/.exec(text);if(fence)text=fence[1];
  let dataset;
  if(/^[\[{]/.test(text)){
   const answer=JSON.parse(text);
   const hasExpanded=!Array.isArray(answer)&&answer&&Object.hasOwn(answer,'expanded');
   const hasNquads=!Array.isArray(answer)&&answer&&Object.hasOwn(answer,'nquads');
   assert(!(hasExpanded&&hasNquads),'CONFLICTING_OUTPUT_CARRIERS');
   if(Array.isArray(answer)||hasExpanded){
    const expanded=Array.isArray(answer)?answer:answer.expanded;
    assert(Array.isArray(expanded),'EXPANDED_ARRAY_REQUIRED');expandedNodes(expanded);
    dataset=await jsonld.toRDF(expanded,{format:'application/n-quads',processingMode:'json-ld-1.1',documentLoader:offline});
    carrier='expanded';
   }else{
    assert(hasNquads&&typeof answer.nquads==='string','NQUADS_STRING_OR_EXPANDED_ARRAY_REQUIRED');
    const expanded=await jsonld.fromRDF(answer.nquads,{format:'application/n-quads',useNativeTypes:false});
    dataset=await jsonld.toRDF(expanded,{format:'application/n-quads',documentLoader:offline});carrier='nquads';
   }
  }else{
   assert(text.length>0,'EMPTY_OUTPUT');
   const expanded=await jsonld.fromRDF(text,{format:'application/n-quads',useNativeTypes:false});
   dataset=await jsonld.toRDF(expanded,{format:'application/n-quads',documentLoader:offline});carrier='nquads';
  }
  normalized=await jsonld.canonize(dataset,{algorithm:'URDNA2015',inputFormat:'application/n-quads',format:'application/n-quads'});
 }catch(error){
  return {state:'delivery_unknown',score:null,full:null,facts:[],unknown:expected.size,
   errorClass:error.name,error:error.message,carrier:carrier??null};
 }
 const actual=new Set(normalized.split(/\r?\n/).map(x=>x.trim()).filter(Boolean));
 const truePositive=[...actual].filter(x=>expected.has(x)).length;
 const falsePositive=[...actual].filter(x=>!expected.has(x));
 const falseNegative=[...expected].filter(x=>!actual.has(x));
 const facts=[...new Set([...expected,...actual])].sort().map(key=>({key,
  expectedAccepted:expected.has(key),actualAccepted:actual.has(key),
  correct:expected.has(key)&&actual.has(key),meaning:'semantic_rdf_quad_not_a_separate_question'}));
 return {state:'normal_scored',score:100*2*truePositive/(2*truePositive+falsePositive.length+falseNegative.length),
  full:falsePositive.length===0&&falseNegative.length===0,truePositive,
  falsePositive:falsePositive.length,falseNegative:falseNegative.length,
  falsePositiveQuads:falsePositive.sort(),falseNegativeQuads:falseNegative.sort(),
  expectedQuadCount:expected.size,actualQuadCount:actual.size,normalizedNquads:normalized,carrier,
  unknown:0,facts,proofCalculationSummaryOrStylePoints:0,
  referenceContainsBlankNodes:false,missingOrExtraRelationsAreBusinessErrors:true,
  newReferenceDerivationOrCandidateCalls:0};
}

