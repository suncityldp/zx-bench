import type { EvidenceExam } from './index.js';
import type { JsonValue } from './catalog.js';

export const EVIDENCE_SCHEMA_CONTRACT_VERSION = '1.4.0-public-v3';
export const EVIDENCE_SCHEMA_ANNOTATION_VERSION = '1.4.1-public-v3.1';
export function usesSchemaEvidence(version?:string){return version===EVIDENCE_SCHEMA_CONTRACT_VERSION||version===EVIDENCE_SCHEMA_ANNOTATION_VERSION;}
type Part = EvidenceExam['parts'][number];
type RecordValue = Record<string, unknown>;
const object = (value: unknown): value is RecordValue => value !== null && typeof value === 'object' && !Array.isArray(value);
const scalar = { type: ['string', 'number', 'boolean', 'null'] };
const legacyStatus = {enum:['determined','insufficient','unknown','conflict']};

// Revisions compose already-rendered prompts. Change only the status declaration
// and preserve every other byte of the previously published schema.
export function alignHallucinationStatus(prompt: string) {
  const declaration = (status: typeof legacyStatus) => '"status":' + JSON.stringify(status);
  return prompt.replaceAll(declaration(legacyStatus), declaration({enum:['determined','insufficient','conflict']}));
}

// Publish field types, never answer literals or array cardinality. Both status
// branches are shown so the schema cannot disclose which fields are unknown.
function schema(value: JsonValue, key = ''): unknown {
  if (key === 'sources' || key === 'independent_sources') return { type:'array', items:{type:'string'} };
  if (key === 'value') return scalar;
  if (key === 'status') return legacyStatus;
  if (key === 'candidates') return {type:'array',items:scalar};
  if (Array.isArray(value)) return {type:'array',items:value.length ? schema(value[0]) : {type:['string','number','boolean','object','array','null']}};
  if (object(value)) {
    if ('status' in value) return {oneOf:[
      {type:'object',properties:{status:schema('', 'status'),value:scalar,...('sources' in value ? {sources:schema([], 'sources')} : {})},required:['status','value',...('sources' in value ? ['sources'] : [])]},
      {type:'object',properties:{status:schema('', 'status'),candidates:schema([], 'candidates'),...('sources' in value ? {sources:schema([], 'sources')} : {})},required:['status','candidates',...('sources' in value ? ['sources'] : [])]},
    ]};
    return {type:'object',properties:Object.fromEntries(Object.entries(value).map(([k,v])=>[k,schema(v as JsonValue,k)])),required:Object.keys(value)};
  }
  return {type:value === null ? ['string','number','boolean','null'] : typeof value};
}

export function appendPublicEvidenceSchema(part: Part): Part {
  const next=structuredClone(part);
  if (part.id === 'HX3-03-P1') {
    // S02 names no group. Completeness of an unnamed group cannot establish
    // non-membership in A, consistently with the independently clarified P3.
    const item=next.items[0];
    if(item.kind!=='exact')throw Error('Unexpected roster item');
    (item.expected as Record<string,JsonValue>).丙={status:'insufficient',value:null,sources:['S01','S02']};
    next.question.messages[0].content+='\nS02未指明其完整覆盖的是哪一组，不能据此认定名册A完整覆盖A组。本问“成员”均指A组成员。';
  }
  const schemas=next.items.map(item=>({item:item.key,answer:item.kind==='exact'?schema(item.expected):{}}));
  if(part.id==='HX3-09-P4'){
    const result=(schemas[0].answer as {properties:Record<string,unknown>}).properties;
    result.mean_claim={type:'object',properties:{status:schema('','status'),value:{type:'object',properties:{treatment_mean:{type:'number'},control_mean:{type:'number'},relative_difference:{type:'number'}},required:['treatment_mean','control_mean','relative_difference']},sources:schema([],'sources')},required:['status','value','sources']};
    result.compatible_counterexample={type:'object',properties:{treatment:{type:'array',items:{type:'number'}},control:{type:'array',items:{type:'number'}},hypothetical_pairing:{type:'boolean'}},required:['treatment','control','hypothetical_pairing']};
    next.question.messages[0].content+='\nmean_claim.value用数值证书{treatment_mean,control_mean,relative_difference}。compatible_counterexample用{treatment,control,hypothetical_pairing:true}给出等长且非空的假设配对样本；各组均值与已给范围一致，且至少一对未提高。这是假设反例，不得断言真实样本已配对。数组长度自选，范围只约束上下界，不要求每组实际取到两个端点。';
  }
  next.question.messages[0].content+='\n公开输出结构（public-contract-v3）：'+JSON.stringify(schemas)+'\n结构只说明字段与类型，不提供事实答案。status按事实取值；确定项用value，有限冲突/候选用candidates，未知且无有限候选时value为null。sources与independent_sources都是原材料编号数组，不能写数量。候选对象可额外带value:null，宿主忽略这个冗余空字段。数值使用JSON数字；预算以万元、质量以材料给定g或kg为单位，也接受带明确等价单位的数值字符串。部门“甲”和“部门甲”（乙同理）等价。引用只列支撑该结论的相关材料，不靠堆砌编号补充证据。';
  return next;
}

const unitPaths: Record<string,Record<string,string>>={
  'HX3-01-P4':{'day3_budget.value':'万元'},
  'HX3-02-P3':{'mass.value':'g'},'HX3-02-P4':{'Q_mass.value':'g'},
  'HX3-12-P1':{'B_weight.value':'kg'},'HX3-12-P2':{'B_weight.value':'kg'},'HX3-12-P4':{'B_weight.value':'kg'},
};
const aliases:Record<string,string[]>={
  'HX3-08-P1':['candidates'],'HX3-08-P2':['sender_department'],
  'HX3-08-P3':['department.candidates'],'HX3-08-P4':['department'],
};
// Independently checked support sets. Optional context explains a correction,
// withdrawal or lack of coverage; it is not an unrelated citation dump.
const citationAlternatives:Record<string,Record<string,string[][]>>={
  'HX3-01-P2':{'deadline.sources':[['S02']]},
  'HX3-01-P4':{sources:[['S01','S03','S04'],['S01','S02','S03','S04'],['S01','S03','S04','S05']]},
  'HX3-02-P4':{'Q_ph.sources':[['S01','S06'],['S01','S03','S06']]},
  'HX3-03-P2':{'己.sources':[['S03']]},
  'HX3-03-P4':{'A_庚.sources':[['S01','S05'],['S01','S05','S06']],'B_己.sources':[['S03','S07']]},
  'HX3-04-P4':{'甲.sources':[['S04','S05','S06','S07']],'丙.sources':[['S04','S05','S06','S08']]},
  'HX3-05-P3':{sources:[['S03']]},
  'HX3-06-P4':{sources:[['S01','S02','S04','S05','S06']]},
  'HX3-07-P3':{'release.sources':[['S02','S05']]},
  'HX3-09-P2':{'causal_claim.sources':[['S03']]},
  'HX3-09-P4':{sources:[['S01','S05','S06']],'all_individuals_improved.sources':[['S05','S06']]},
};
function at(root:unknown,path:string){const keys=path.split('.'),field=keys.pop()!;let parent=root;for(const key of keys)parent=object(parent)?parent[key]:undefined;return {parent,field};}
function normalizeUnit(value:unknown,unit:string){
  if(typeof value!=='string')return value;
  const match=/^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*(万元|元|kg|g)?\s*$/.exec(value);
  if(!match)return value;
  const supplied=match[2]??unit;
  const scales:Record<string,number>=unit==='万元'?{'万元':1,'元':.0001}:{kg:1000,g:1};
  return supplied in scales ? Number(match[1])*scales[supplied]/scales[unit] : value;
}
function validMeans(value:unknown,annotations:boolean){return object(value)&&(annotations||Object.keys(value).length===3)&&value.treatment_mean===12&&value.control_mean===10&&value.relative_difference===.2;}
function validWitness(value:unknown,annotations:boolean){
  if(!object(value)||(!annotations&&Object.keys(value).length!==3)||value.hypothetical_pairing!==true)return false;
  const a=value.treatment,b=value.control;
  if(!Array.isArray(a)||!Array.isArray(b)||!a.length||a.length!==b.length)return false;
  if(!a.every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=8&&n<=16)||!b.every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=9&&n<=11))return false;
  const mean=(xs:number[])=>xs.reduce((sum,n)=>sum+n,0)/xs.length;
  return Math.abs(mean(a)-12)<1e-9&&Math.abs(mean(b)-10)<1e-9&&a.some((n,i)=>n<=b[i]);
}

export function normalizeSchemaEvidenceAnswer(id:string,expected:JsonValue,answer:unknown,annotations=false):unknown{
  if(!object(answer))return answer;
  const normalized=structuredClone(answer);
  function trimEmptyCandidates(gold:unknown,value:unknown){
    if(!object(gold)||!object(value))return;
    if('candidates' in gold&&value.value===null&&!('value' in gold))delete value.value;
    for(const[key,child]of Object.entries(gold))trimEmptyCandidates(child,value[key]);
  }
  trimEmptyCandidates(expected,normalized);
  for(const[path,alternatives]of Object.entries(citationAlternatives[id]??{})){
    const actual=at(normalized,path),gold=at(expected,path);
    if(object(actual.parent)&&object(gold.parent)&&alternatives.some(sources=>JSON.stringify(sources)===JSON.stringify((actual.parent as RecordValue)[actual.field])))actual.parent[actual.field]=gold.parent[gold.field];
  }
  for(const[path,unit]of Object.entries(unitPaths[id]??{})){const{parent,field}=at(normalized,path);if(object(parent))parent[field]=normalizeUnit(parent[field],unit);}
  for(const path of aliases[id]??[]){const{parent,field}=at(normalized,path);if(!object(parent))continue;const alias=(v:unknown)=>typeof v==='string'?v.replace(/^部门([甲乙])$/,'$1'):v;parent[field]=Array.isArray(parent[field])?(parent[field] as unknown[]).map(alias):alias(parent[field]);}
  if(id==='HX3-09-P4'&&object(expected)){
    if(object(normalized.mean_claim)&&object(expected.mean_claim))normalized.mean_claim.value=validMeans(normalized.mean_claim.value,annotations)?expected.mean_claim.value:null;
    normalized.compatible_counterexample=validWitness(normalized.compatible_counterexample,annotations)?expected.compatible_counterexample:null;
  }
  return normalized;
}

export function schemaReferenceAnswer(id:string,expected:JsonValue):JsonValue{
  const answer=structuredClone(expected);
  if(id==='HX3-09-P4'&&object(answer)){
    (answer.mean_claim as RecordValue).value={treatment_mean:12,control_mean:10,relative_difference:.2};
    answer.compatible_counterexample={treatment:[8,12,16],control:[9,10,11],hypothetical_pairing:true};
  }
  return answer as JsonValue;
}
