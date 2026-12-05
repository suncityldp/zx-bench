const R=fileURLToPath(new URL('.',import.meta.url)),read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';


export function score(content){
 let text=content.trim(),data=null,parseError=null;
 const fence=/^```(?:json)?\s*\n([\s\S]*)\n```$/i.exec(text);if(fence)text=fence[1];
 try{data=JSON.parse(text);}catch(error){parseError={errorClass:error.name,error:error.message};}
 const records=read(R+'/host/accepted-keys.json').records;
 const submitted=data?.errors;
 const unknown=()=>({state:'delivery_unknown',score:null,full:null,facts:[],unknown:records.length,parseError});
 if(!Array.isArray(submitted)||!submitted.every(x=>Array.isArray(x)&&x.length===2&&x.every(y=>typeof y==='string')))return unknown();
 let ids;
 try{ids=submitted.map(([location,keyword])=>{
   const pointer=location.startsWith('#')?decodeURIComponent(location.slice(1)):location;
   if(pointer!==''&&!pointer.startsWith('/'))throw new Error('ERROR_LOCATION_NOT_JSON_POINTER');
   const segments=pointer===''?[]:pointer.slice(1).split('/').map(s=>s.replaceAll('~1','/').replaceAll('~0','~'));
   return JSON.stringify([segments,keyword.trim().toLowerCase()]);
 });}catch(error){parseError={errorClass:error.name,error:error.message};return unknown();}
 const accepted=new Set(ids),expected=new Set(records.map(x=>x.id));
 const tp=[...accepted].filter(x=>expected.has(x)).length,fp=accepted.size-tp,fn=expected.size-tp;
 const facts=[...new Set([...expected,...accepted])].sort().map(key=>({key,
    correct:accepted.has(key)===expected.has(key),expectedAccepted:expected.has(key),actualAccepted:accepted.has(key),
    errorIdentity:JSON.parse(key),meaning:'full_evaluation_logical_diagnostic_identity'}));
 return {state:'normal_scored',score:100*2*tp/(2*tp+fp+fn),full:fp===0&&fn===0,
   correct:facts.filter(x=>x.correct).length,wrong:facts.filter(x=>!x.correct).length,unknown:0,
   acceptedFactIds:[...accepted].sort(),expectedAcceptedFactIds:[...expected].sort(),
   truePositive:tp,falsePositive:fp,falseNegative:fn,duplicatesIgnored:submitted.length-accepted.size,
   outsideCandidateIds:[...accepted].filter(x=>!expected.has(x)).sort(),facts,parseError,
   noProofWordingOrderingOrFormattingPoints:true,explanationsUnscored:data?.explanations??null,
   measurement:'One recursive manifest with a connected schema graph; unique diagnostic pairs are obligations, not separate questions.'};
}

