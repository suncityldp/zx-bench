import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
function checked(ref){
  const data=fs.readFileSync(ref.path);
  assert.equal(createHash('sha256').update(data).digest('hex'),ref.sha256,ref.path);
  return data;
}
const contract=read(new URL('./contract.json',import.meta.url));
const {facts}=JSON.parse(checked(contract.facts));
const reference=JSON.parse(checked(contract.nativeReference));
checked(contract.nativeGrader);
const {gradeText}=await import(pathToFileURL(contract.nativeGrader.path));
const [answer,output]=process.argv.slice(2);
let value,parseError=null;
try {value=read(answer);} catch(e) {
  if(!(e instanceof SyntaxError))throw e;
  parseError=e.message;
}
const same=(list,expected)=>Array.isArray(list)&&new Set(list).size===list.length&&list.length===expected.length&&expected.every(x=>list.includes(x));
const keys=(obj,names)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&same(Object.keys(obj),names);
const native=value?.native;
const nativeRows=keys(native,['registers'])&&Array.isArray(native.registers)&&native.registers.length===3?
  native.registers.map((record,i)=>gradeText(JSON.stringify({registers:[record]}),{registers:[reference.registers[i]]})):null;
const nativeScore=nativeRows?.reduce((score,row)=>score+row.score/15,0)??0;
const slots=new Map();
const energy=Array.isArray(value?.energy)?value.energy:[];
for(const row of energy){
  if(!keys(row,['caseId','satisfiesBenefits','asset','assetUseBenefits','clientRights']))continue;
  slots.set(row.caseId,slots.has(row.caseId)?null:row);
}
const s=slots.get('S'),h=slots.get('H'),expected=contract.expected;
const passes={
 e01:s?.asset===expected.S.asset&&same(s?.assetUseBenefits,expected.S.assetUseBenefits),
 e02:s?.satisfiesBenefits===expected.S.satisfiesBenefits&&same(s?.clientRights,expected.S.clientRights),
 e03:h?.asset===expected.H.asset&&same(h?.assetUseBenefits,expected.H.assetUseBenefits),
 e04:h?.satisfiesBenefits===expected.H.satisfiesBenefits&&same(h?.clientRights,expected.H.clientRights),
};
const expertScore=facts.reduce((total,f)=>total+(passes[f.id]?f.weight:0),0);
const completeShape=keys(value,['native','energy'])&&energy.length===2&&energy[0]?.caseId==='S'&&energy[1]?.caseId==='H'&&
  !!s&&!!h&&nativeRows?.every(r=>r.formatPass);
fs.writeFileSync(output,JSON.stringify({sourceId:contract.sourceId,sourceVersion:contract.version,state:'normal_scored',
  score:nativeScore+expertScore,full:!!completeShape&&nativeRows.every(r=>r.strictFull)&&facts.every(f=>passes[f.id]),
  parseSucceeded:!parseError,parseError,formatPass:!!completeShape,perAnswerSemanticCertificateRequired:false,
  facts:facts.map(f=>({id:f.id,weight:f.weight,correct:passes[f.id]})),native:{score:nativeScore,rows:nativeRows},expert:{score:expertScore}},null,2)+'\n');

