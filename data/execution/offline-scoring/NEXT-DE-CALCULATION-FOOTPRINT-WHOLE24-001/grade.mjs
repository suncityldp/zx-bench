const R=fileURLToPath(new URL('.',import.meta.url)),read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {fileURLToPath} from 'node:url';
export function score(content){
 let text=content.trim();const fence=/^```(?:json)?\s*\n([\s\S]*?)\n```\s*$/i.exec(text);if(fence)text=fence[1];let value;
 try{value=JSON.parse(text);}catch(e){return {state:'delivery_unknown',score:null,full:null,facts:[],unknown:1,errorClass:e.name,error:e.message};}
 if(!value||!Array.isArray(value.bindings)||value.bindings.some(x=>!x||typeof x.sumFact!=='string'||!Array.isArray(x.contributors)||x.contributors.some(id=>typeof id!=='string')))return {state:'delivery_unknown',score:null,full:null,facts:[],unknown:1,errorClass:'ArtifactSchemaError',error:'Expected bindings array with string sumFact and string-array contributors'};
 const tokens=new Set();for(const b of value.bindings){tokens.add(JSON.stringify([b.sumFact,'binding']));for(const id of b.contributors)tokens.add(JSON.stringify([b.sumFact,id]));}
 const key=read(R+'/host/accepted-keys.json'),expected=new Set(key.tokens),tp=[...expected].filter(x=>tokens.has(x)).length,fp=[...tokens].filter(x=>!expected.has(x)).length,fn=expected.size-tp;
 const score=expected.size+tokens.size===0?100:200*tp/(expected.size+tokens.size);
 const facts=[...[...expected].map(key=>({key,correct:tokens.has(key),meaning:'native_calculation_binding_or_occurrence_membership'})),...[...tokens].filter(x=>!expected.has(x)).map(key=>({key,correct:false,actualUnexpectedToken:true,meaning:'false_binding_or_contributor_occurrence'}))];
 return {state:'normal_scored',score,full:fp===0&&fn===0,correct:tp,wrong:fp+fn,unknown:0,truePositive:tp,falsePositive:fp,falseNegative:fn,facts,numericConsistencyArithmeticProofOrStylePoints:0};
}
