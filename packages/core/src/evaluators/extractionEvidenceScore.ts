import {parseUniqueJson} from '../parsers/uniqueJson.js';
export interface ExtractionExpected {records:Record<string,any>[];conflicts:Record<string,any>[]}
const fields=['reviewer','product','rating','comment'];
const same=(a:unknown,b:unknown)=>a===b;
const exactKeys=(v:any,keys:string[])=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join('|')===[...keys].sort().join('|');
/** Development-only keyed extraction scorer. Never writes historical index-based scores. */
export function scoreExtractionEvidence(raw:string,expected:ExtractionExpected){
 let output;try{output=parseUniqueJson(raw) as any;}catch{return{measured:true,strictFull:false,formatValid:false,schemaValid:false,issues:['invalid_json'],fieldRecall:0,fieldPrecision:0};}
 const issues=[];let schema=exactKeys(output,['records','conflicts'])&&Array.isArray(output.records)&&Array.isArray(output.conflicts);
 const records=Array.isArray(output?.records)?output.records:[],conflicts=Array.isArray(output?.conflicts)?output.conflicts:[];
 const ids=new Set();let correct=0,claimed=0,evidenceCorrect=0;
 for(const row of records){
  const shape=exactKeys(row,['order_id',...fields,'evidence'])&&typeof row.order_id==='string'
   &&(row.reviewer===null||typeof row.reviewer==='string')&&typeof row.product==='string'
   &&(row.rating===null||(Number.isInteger(row.rating)&&row.rating>=1&&row.rating<=5))
   &&(row.comment===null||typeof row.comment==='string')&&exactKeys(row.evidence,['order_id',...fields])
   &&Object.values(row.evidence).every(v=>v===null||typeof v==='string');
  if(!shape){schema=false;issues.push('record_schema');}
  const duplicate=ids.has(row?.order_id);
  if(duplicate){schema=false;issues.push('duplicate_order_id');}ids.add(row?.order_id);
  const truth=expected.records.find(e=>e.order_id===row?.order_id);
  claimed+=fields.length;
  if(!truth){issues.push('invented_order');continue;}if(duplicate)continue;
  for(const key of fields){if(same(row[key],truth[key]))correct++;else issues.push(`value:${row.order_id}:${key}`);}
  for(const key of ['order_id',...fields]){if(same(row.evidence?.[key],truth.evidence[key]))evidenceCorrect++;else issues.push(`source:${row.order_id}:${key}`);}
 }
 const seenConflicts=new Set();let correctConflicts=0;
 const conflictKeys=['order_id','field','registry_value','review_value','registry_source','review_source'];
 for(const row of conflicts){
  if(!exactKeys(row,conflictKeys)||Object.values(row).some(v=>typeof v!=='string')){schema=false;issues.push('conflict_schema');}
  const key=JSON.stringify([row?.order_id,row?.field]);
  const duplicate=seenConflicts.has(key);
  if(duplicate){schema=false;issues.push('duplicate_conflict');}seenConflicts.add(key);
  const truth=expected.conflicts.find(e=>e.order_id===row?.order_id&&e.field===row?.field);
  if(!duplicate&&truth&&conflictKeys.every(k=>same(row[k],truth[k])))correctConflicts++;else issues.push('wrong_or_invented_conflict');
 }
 const missing=expected.records.filter(e=>!ids.has(e.order_id)).map(e=>e.order_id);
 if(missing.length)issues.push('missing_orders:'+missing.join(','));
 const denominator=expected.records.length*fields.length;
 const recall=correct/denominator,precision=claimed?correct/claimed:0;
 const strict=schema&&records.length===expected.records.length&&recall===1&&precision===1
  &&evidenceCorrect===expected.records.length*5&&correctConflicts===expected.conflicts.length&&conflicts.length===expected.conflicts.length;
 return{measured:true,strictFull:strict,formatValid:true,schemaValid:schema,
  fieldRecall:recall,fieldPrecision:precision,evidenceRecall:evidenceCorrect/(expected.records.length*5),
  conflictRecall:expected.conflicts.length?correctConflicts/expected.conflicts.length:1,
  conflictPrecision:conflicts.length?correctConflicts/conflicts.length:expected.conflicts.length?0:1,missingOrders:missing,issues};
}
