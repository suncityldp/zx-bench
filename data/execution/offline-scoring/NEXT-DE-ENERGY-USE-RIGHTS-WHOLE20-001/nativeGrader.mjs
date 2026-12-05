import {isDeepStrictEqual as equal} from 'node:util';

const keys=['asOf','contractId','address','start','end','rentCents','depositCents','billingMonths','totalRentCents','appliedIds'];
const numbers=['rentCents','depositCents','billingMonths','totalRentCents'];
const strings=['asOf','contractId','address','start','end'];
const state=r=>Object.fromEntries(keys.filter(k=>k!=='totalRentCents').map(k=>[k,r[k]]));

export function gradeText(text,expected){
 let answer;
 try{answer=JSON.parse(text);}catch(e){return {score:0,strictFull:false,formatPass:false,businessCorePass:null,arithmeticPass:null,error:{name:e.name,message:e.message},state:'raw_json_instruction_failure'};}
 const format=answer!==null&&!Array.isArray(answer)&&typeof answer==='object'&&equal(Object.keys(answer).sort(),['registers'])&&Array.isArray(answer.registers)&&answer.registers.length===expected.registers.length&&answer.registers.every(r=>r!==null&&!Array.isArray(r)&&typeof r==='object'&&equal(Object.keys(r).sort(),[...keys].sort())&&strings.every(k=>typeof r[k]==='string')&&numbers.every(k=>Number.isSafeInteger(r[k]))&&Array.isArray(r.appliedIds)&&r.appliedIds.every(x=>typeof x==='string'));
 if(!format)return {score:0,strictFull:false,formatPass:false,businessCorePass:null,arithmeticPass:null,error:{name:'PublicAnswerContractViolation',message:'Required object/array cardinality, keys or types do not match the explicit answer contract'},state:'public_shape_instruction_failure'};
 const stateExact=equal(answer.registers.map(state),expected.registers.map(state));
 const businessCorePass=answer.registers.every(r=>{const e=expected.registers.find(x=>x.asOf===r.asOf);if(!e)return false;return keys.filter(k=>!['totalRentCents','appliedIds'].includes(k)).every(k=>equal(r[k],e[k]));})&&new Set(answer.registers.map(r=>r.asOf)).size===expected.registers.length;
 const arithmeticPass=answer.registers.every(r=>r.totalRentCents===r.rentCents*r.billingMonths);
 const score=(stateExact?85:0)+(arithmeticPass?15:0);
 const differences=[];
 for(const r of answer.registers){const e=expected.registers.find(x=>x.asOf===r.asOf);if(!e){differences.push({asOf:r.asOf,field:'asOf',kind:'requested_snapshot'});continue;}for(const k of keys.filter(k=>k!=='totalRentCents'))if(!equal(r[k],e[k]))differences.push({asOf:r.asOf,field:k,actual:r[k],expected:e[k],kind:k==='appliedIds'?'provenance_or_order':'state_value'});if(r.totalRentCents!==r.rentCents*r.billingMonths)differences.push({asOf:r.asOf,field:'totalRentCents',kind:'arithmetic_against_own_basis',actual:r.totalRentCents,expectedFromOwnBasis:r.rentCents*r.billingMonths});}
 return {score,strictFull:score===100,formatPass:true,businessCorePass,arithmeticPass,stateExact,state:'source_native_scored',criteria:[{id:'registration',weight:85,pass:stateExact},{id:'arithmetic',weight:15,pass:arithmeticPass}],differences,interpretation:'State-value differences require source-specific attribution before claiming an actual condition error. Provenance/order and arithmetic are separate. One whole registration criterion, not repeated deductions per differing field/snapshot.'};
}
