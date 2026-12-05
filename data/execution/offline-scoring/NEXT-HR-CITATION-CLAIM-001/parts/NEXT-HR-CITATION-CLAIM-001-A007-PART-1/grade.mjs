import fs from 'node:fs';
import {createHash} from 'node:crypto';
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const digest=x=>createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
function grade(answer){
  const expected=JSON.parse(fs.readFileSync(new URL('./expected.json',import.meta.url),'utf8'));
  if(!answer||typeof answer!=='object'||Array.isArray(answer))return {score:null,strictFull:null,businessCorePass:null,state:'retained_capture_unknown'};
  const missing=Object.keys(expected).filter(k=>!Object.hasOwn(answer,k));
  if(missing.length)return {score:null,strictFull:null,businessCorePass:null,state:'retained_field_unknown',missing};
  const copy=structuredClone(answer);
  const wrong=Object.keys(expected).filter(k=>digest(copy[k])!==digest(expected[k]));
  const schemaPass=Object.keys(copy).length===Object.keys(expected).length;
  return {score:wrong.length||!schemaPass?0:100,strictFull:!wrong.length&&schemaPass,businessCorePass:!wrong.length,schemaPass,wrong,state:'retained_scored'};
}
const [answer,output]=process.argv.slice(2);let value;
try {value=JSON.parse(fs.readFileSync(answer,'utf8'));}catch(e){if(!(e instanceof SyntaxError))throw e;}
const sourceGrade=grade(value);
fs.writeFileSync(output,JSON.stringify({state:sourceGrade.score===null?'retained_content_unknown':'normal_scored',score:sourceGrade.score,full:sourceGrade.strictFull,businessObserved:sourceGrade.score!==null,businessCorePass:sourceGrade.businessCorePass,sourceGrade}),{flag:'wx'});
