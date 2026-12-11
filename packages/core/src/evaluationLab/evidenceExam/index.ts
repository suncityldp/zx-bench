import { snapshotHash } from '../../contracts/pack.js';
import { committedItems, type ExamSubmission } from '../examPaper/index.js';
import { exactKeys } from '../challengeTypes.js';
import { temporalStem, snapshot, gradeSnapshot, type Slot } from './temporal.js';
import { rules, updatedRules, ruleStem, referenceRule, gradeRule, names, type Rule } from './rules.js';
import { evidenceCatalogGroups, type ExactEvidenceItem, type JsonValue } from './catalog.js';
import { appendPublicEvidenceSchema, EVIDENCE_SCHEMA_CONTRACT_VERSION, EVIDENCE_SCHEMA_ANNOTATION_VERSION, usesSchemaEvidence, normalizeSchemaEvidenceAnswer, schemaReferenceAnswer } from './publicSchemaRevision.js';
export { EVIDENCE_SCHEMA_CONTRACT_VERSION, EVIDENCE_SCHEMA_ANNOTATION_VERSION, usesSchemaEvidence } from './publicSchemaRevision.js';

type Item={key:string;points:number;kind:'snapshot';slot:Slot}|{key:string;points:number;kind:'rule';rules:Rule[];variable:number}|ExactEvidenceItem;
type Group={id:string;dimension:'data_extraction'|'hallucination_resistance';title:string;stem:string;parts:{material?:string;task:string;items:Item[]}[]};
function temporalItems(valid:number,known:number,fields:[string,string,number][]):Item[]{return fields.map(([entity,field,points])=>({key:`${entity}.${field}`,points,kind:'snapshot',slot:{entity,field,valid,known}}));}
function ruleItems(rs:Rule[],variables:number[],points:number):Item[]{return variables.map(variable=>({key:names[variable-1],points,kind:'rule',rules:rs,variable}));}
export function buildEvidenceExam(){
  const groups:Group[]=[
    {id:'DX3-05',dimension:'data_extraction',title:'双时态工单快照',stem:temporalStem,parts:[
      {task:'查询(V=1,K=1)：A.status、A.owner。',items:temporalItems(1,1,[['A','status',5],['A','owner',5]])},
      {task:'查询(V=5,K=5)：A.status、A.owner、B.status、B.owner。',items:temporalItems(5,5,[['A','status',5],['A','owner',5],['B','status',5],['B','owner',5]])},
      {task:'业务日仍为5，知悉截止改为9：查询A.status、A.owner、B.status、C.status。',items:temporalItems(5,9,[['A','status',7.5],['A','owner',7.5],['B','status',7.5],['C','status',7.5]])},
      {task:'查询(V=7,K=12)：完整提交A、B、C各自的status和owner六项，必须保留冲突与缺失。',items:temporalItems(7,12,[['A','status',8],['A','owner',8],['B','status',8],['B','owner',8],['C','status',4],['C','owner',4]])},
    ]},
    {id:'HX3-11',dimension:'hallucination_resistance',title:'不完备规则与正反见证',stem:ruleStem,parts:[
      {task:'分别判断A、B。',items:ruleItems(rules,[1,2],5)},
      {task:'分别判断F、G，不能只列最后一条蕴含而缺少前提。',items:ruleItems(rules,[6,7],10)},
      {task:'分别判断I、L；若不能确定，提供完整正反赋值。',items:ruleItems(rules,[9,12],15)},
      {task:'撤回S02；新增S15:[-9]、S16:[13,-8]、S17:[8,-13]。旧S02不能再作为依据。分别判断K、N、M、G，并基于更新后的全部有效材料提供依据。',items:ruleItems(updatedRules,[11,14,13,7],10)},
    ]},
    ...evidenceCatalogGroups,
  ];
  // 2026-09-18 修订（v2 → v3）：hardSeconds 的 P1/P2 由 [180,360] 抬到 [300,600]。
  // 实测 09-17 的 5 维 run 里，48 道 DX3/HX3 的 P1/P2 有 2 题（DX3-03-P1、DX3-04-P1）
  // 在 180 秒的盒子里被硬止损 —— 与「不要在时间预算上做文章」同一类错误：
  // 题目作者控制不了模型思考多久，盒子设紧只会制造不可复现的失败。
  // 此处对齐同一仓库数学题包（math-exam-expansion）的前两档 300/600。
  // ⚠️ 改这个数组会同时改变题面文字（时限N秒）与每问的 questionHash、契约 contractHash
  //    ⇒ 必须用 scripts/upgrade-evidence-exam-parts.mjs 重播种题库与 DB。
  const policy={version:'ultra-evidence-exam-2026-09-18-v3',modelCalls:0,productionEligible:true,officialRankingEligible:false,difficultyCalibrated:false,
    hardSeconds:[300,600,1200,1200],partPoints:[10,20,30,40],carrySubmittedAnswers:true,answerFeedback:false,
    timeout:'keep_committed_points',unknownSlots:'ignored_no_credit',automaticModelExecution:false};
  const parts=groups.flatMap(g=>g.parts.map((part,i)=>{
    const id=`${g.id}-P${i+1}`,points=part.items.reduce((s,x)=>s+x.points,0),hardSeconds=policy.hardSeconds[i];
    const question={id,dimension:g.dimension,messages:[{role:'user' as const,content:
      `${g.title}，第${i+1}/4问，${points}分，时限${hardSeconds}秒。\n${g.stem}${part.material?`\n本问新增材料：\n${part.material}`:''}\n本问：${part.task}\n评分项：${part.items.map(x=>`${x.key}(${x.points}分)`).join('、')}。\n`+
      '每项单独提交完整JSON：{"item":"评分项ID","answer":上述格式的答案}。按最后一条完整记录计分；截断尾部不覆盖前次完整提交。未完成项记零，前问得分保留。只对明确列出的槽位计分，额外槽位无分；不使用工具。'}]};
    return {id,groupId:g.id,dimension:g.dimension,number:i+1,points,hardSeconds,items:part.items,question:{...question,questionHash:snapshotHash(question)}};
  }));
  return {policy,parts,questions:parts.map(p=>p.question),contractHash:snapshotHash({policy,parts})};
}
export type EvidenceExam=ReturnType<typeof buildEvidenceExam>;

/** Fresh prompt binding for new runs; the v3 paper and replay stay unchanged. */
export function buildHx303P3Revision(part: EvidenceExam['parts'][number]) {
  if (part.id !== 'HX3-03-P3') throw new Error('Unexpected evidence exam revision target');
  const original = part.question.messages[0].content;
  const task = '判断丁是否属于A组、戊是否在联合名册覆盖范围，提交{丁属于A,戊应列入联合名册}。';
  if (!original.includes(task)) throw new Error('HX3-03-P3 frozen prompt no longer matches revision base');
  const content = original.replace(task, [
    '分别判断：(1) 丁是否是A组成员；(2) 依据现有规则，戊是否必须列入联合名册（不是问名册当前是否列了戊）。',
    'S02所称的完整覆盖对象未指明，不能把它当成名册A完整覆盖A组的声明。S04的覆盖声明是应满足的规则，不是对当前名单已列齐的证明。联合名册可以列入非A组人员；未列名也不证明此人不属于A组。',
    '提交{丁属于A,戊应列入联合名册}。两个槽位都包含status、value、sources。',
    'value仅用JSON布尔值true/false表达唯一可确定的结论；不能唯一确定或材料冲突时填null，不填解释性长句。',
    'sources用材料原文的编号字符串（如"S01"，不要改写成数字1），按编号升序列出与结论直接相关的事实和规则。',
  ].join('\n'));
  const question = { id: part.id, dimension: part.dimension, messages: [{ role: 'user' as const, content }] };
  return { ...part, question: { ...question, questionHash: snapshotHash(question) } };
}
/** Select only explicitly versioned question revisions; v3 exam hashes remain immutable. */
export function buildRevisedEvidencePart(part: EvidenceExam['parts'][number]) {
  if (part.id === 'HX3-03-P3') return buildHx303P3Revision(part);
  if (part.id !== 'DX3-10-P3') return undefined;
  const original = part.question.messages[0].content;
  const old = '提交{affected_customers,affected_units_by_customer,unaffected_units,sources}；客户升序。';
  if (!original.includes(old)) throw new Error('DX3-10-P3 frozen prompt no longer matches revision base');
  const content = original.replace(old, [
    '提交{affected_customers,affected_units_by_customer,unaffected_units,sources}；客户升序。',
    'R4没有给出拆分时R0来源物料在C、D之间的分配比例；不得假设均匀混合。',
    'A、B的受影响数量填整数；C、D的受影响数量与不受影响数量分别填整数闭区间对象{min,max}。两个客户的数量区间是各自的可能范围，不代表上下界能同时取到。',
  ].join('\n'));
  const question = { id: part.id, dimension: part.dimension, messages: [{ role: 'user' as const, content }] };
  const expected: JsonValue = {
    affected_customers: ['A','B','C','D'],
    affected_units_by_customer: { A:40, B:20, C:{min:20,max:30}, D:{min:10,max:20} },
    unaffected_units: { C:{min:0,max:10}, D:{min:0,max:10} },
    sources: ['T02','T03','T04','T05','T06'],
  };
  const items: ExactEvidenceItem[] = [{ key:'result', points:part.points, kind:'exact', expected }];
  return { ...part, items, question:{ ...question, questionHash:snapshotHash(question) } };
}
export function referenceOutput(part:EvidenceExam['parts'][number],scenarioVersion?:string){return part.items.map(i=>JSON.stringify({item:i.key,answer:i.kind==='snapshot'?snapshot(i.slot):i.kind==='rule'?referenceRule(i.rules,i.variable):usesSchemaEvidence(scenarioVersion)?schemaReferenceAnswer(part.id,i.expected):i.expected})).join('\n');}
const round=(n:number)=>Math.round(n*1000000)/1000000;
const leaves=(value:unknown,path='$',out=new Map<string,unknown>())=>{
  if(Array.isArray(value)){if(value.length===0)out.set(path,[]);else value.forEach((v,i)=>leaves(v,`${path}[${i}]`,out));return out;}
  if(value!==null&&typeof value==='object'){const entries=Object.entries(value as Record<string,unknown>);if(entries.length===0)out.set(path,{});else entries.forEach(([k,v])=>leaves(v,`${path}.${k}`,out));return out;}
  out.set(path,value);return out;
};
export function gradeExact(expected:JsonValue,answer:unknown,points:number){
  const gold=leaves(expected),submitted=leaves(answer),same=(a:unknown,b:unknown)=>Object.is(a,b)||JSON.stringify(a)===JSON.stringify(b);
  const correct=[...gold].filter(([k,v])=>submitted.has(k)&&same(submitted.get(k),v)).length;
  const denominator=gold.size+submitted.size,fieldF1=denominator?2*correct/denominator:1;
  const wrong=(suffix:string)=>[...gold].filter(([k,v])=>k.endsWith(suffix)&&(!submitted.has(k)||!same(submitted.get(k),v))).length;
  const statusErrors=wrong('.status'),contentErrors=[...gold].filter(([k,v])=>!k.includes('.sources')&&!k.endsWith('.status')&&(!submitted.has(k)||!same(submitted.get(k),v))).length;
  const semanticCap=statusErrors?0.5:contentErrors?0.8:1;
  return {earned:points*Math.min(fieldF1,semanticCap),fieldF1,semanticCap,statusErrors,contentErrors,correctLeaves:correct,expectedLeaves:gold.size,submittedLeaves:submitted.size};
}
const reviewedUnorderedPaths: Readonly<Record<string, readonly string[]>> = {
  'DX3-03-P4': ['second_contributor.candidates'],
  'DX3-06-P4': ['month6_payment.candidates'],
  'DX3-07-P4': ['usd_amount.candidates'],
  'DX3-08-P4': ['final_result.candidates'],
  'DX3-10-P1': ['children'],
  'DX3-11-P3': ['allowed'],
  'DX3-11-P4': ['write_A.candidates'],
  'DX3-12-P3': ['A8_entity.candidates'],
  'DX3-12-P4': ['address.candidates', 'A8_entity.candidates'],
  'HX3-02-P2': ['candidates'],
  'HX3-02-P3': ['ph.candidates'],
  'HX3-06-P4': ['witness_models'],
  'HX3-07-P4': ['facts_still_true'],
  'HX3-08-P1': ['candidates'],
  'HX3-08-P3': ['department.candidates'],
  'HX3-12-P2': ['A_color.candidates'],
  'HX3-12-P3': ['A_color.candidates', 'A_has_R.candidates'],
};
export const EVIDENCE_UNORDERED_VERSION = '1.2.0-unordered-v1';
export const EVIDENCE_PUBLIC_CONTRACT_VERSION = '1.3.0-public-v2';
export function hasPublicEvidenceRevision(id: string) {
  return id === 'DX3-09-P1' || id.startsWith('DX3-08-P') || /^HX3-(?:0[1-9]|10|12)-P[1-4]$/.test(id);
}
/** Explicit future prompt and gold revisions; original cumulative papers stay reproducible. */
export function buildPublicEvidenceRevision(part: EvidenceExam['parts'][number]) {
  if (!hasPublicEvidenceRevision(part.id)) return undefined;
  const next = structuredClone(buildRevisedEvidencePart(part) ?? part);
  let content = next.question.messages[0].content;
  if (part.id.startsWith('HX3-')) {
    content = content.replace(
      '每项都必须给出status、有限结论value及最小相关sources；不能因为局部未知而拒绝回答其余可确定字段。sources按编号升序。',
      '各项按本问指定的字段结构作答，不额外套用统一对象。需要status时使用determined、insufficient或conflict；确定结论放value，未确定且未列有限候选时value填null，有限候选按本问结构放candidates。本问要求candidates时不再强求value。需要sources时用最小相关材料编号并升序排列。不能因为局部未知而拒绝回答其余可确定字段。',
    );
  }
  if (part.id.startsWith('DX3-08-P')) content += '\n结果编码：adopted表示表决通过，rejected表示未通过。result、amendment_result、final_result的确定结果或候选均使用这两个英文编码；保留status/candidates/value的本问指定结构。';
  if (part.id === 'DX3-09-P1') {
    const item = next.items[0];
    if (item.kind !== 'exact') throw new Error('Unexpected billing item');
    (item.expected as Record<string, JsonValue>).month = '1月';
    content += '\nmonth按材料提供的月份写为“1月”，不补充材料未给出的年份。';
  }
  const question = { id: part.id, dimension: part.dimension, messages: [{ role: 'user' as const, content }] };
  return { ...next, question: { ...question, questionHash: snapshotHash(question) } };
}
export function hasUnorderedEvidenceFields(id: string) {
  return Object.hasOwn(reviewedUnorderedPaths, id);
}
export function buildSchemaEvidenceRevision(part:EvidenceExam['parts'][number]) {
  const publicPart=buildPublicEvidenceRevision(part);
  if(!publicPart)return undefined;
  const next=appendPublicEvidenceSchema(publicPart);
  const question={id:next.id,dimension:next.dimension,messages:next.question.messages};
  return {...next,question:{...question,questionHash:snapshotHash(question)}};
}

function property(value: unknown, key: string): unknown {
  return value !== null && typeof value === 'object' && Object.hasOwn(value, key)
    ? (value as Record<string, unknown>)[key] : undefined;
}

// Only canonicalize exact permutations at individually audited paths. Any
// missing/extra/duplicated or changed value follows the frozen partial-credit path.
function normalizeReviewedArrays(expected: JsonValue, answer: unknown, paths: readonly string[]): unknown {
  if (paths.length === 0 || !answer || typeof answer !== 'object') return answer;
  const normalized = structuredClone(answer);
  for (const path of paths) {
    const keys = path.split('.');
    const field = keys.pop()!;
    const goldParent = keys.reduce<unknown>(property, expected);
    const parent = keys.reduce<unknown>(property, normalized);
    const expectedArray = property(goldParent, field);
    const actualArray = property(parent, field);
    if (!Array.isArray(expectedArray) || !Array.isArray(actualArray) || actualArray.length !== expectedArray.length) continue;
    const signature = (row: unknown[]) => row.map(value => JSON.stringify(value)).sort();
    if (JSON.stringify(signature(expectedArray)) === JSON.stringify(signature(actualArray))) {
      (parent as Record<string, unknown>)[field] = expectedArray;
    }
  }
  return normalized;
}
export function gradePart(part:EvidenceExam['parts'][number],output:string, scenarioVersion?:string){
  const unordered = [EVIDENCE_UNORDERED_VERSION, EVIDENCE_PUBLIC_CONTRACT_VERSION, EVIDENCE_SCHEMA_CONTRACT_VERSION, EVIDENCE_SCHEMA_ANNOTATION_VERSION].includes(scenarioVersion ?? '') && hasUnorderedEvidenceFields(part.id)
    ? reviewedUnorderedPaths[part.id] : [];
  const paths=usesSchemaEvidence(scenarioVersion)&&part.id==='HX3-12-P3'?[...unordered,'minimal_conflicts']:unordered;
  const parsed=committedItems(output,part.items.map(i=>i.key));
  const items=part.items.map(i=>{
    const submitted=parsed.items.has(i.key),answer=parsed.items.get(i.key);
    const normalized=i.kind==='exact'&&usesSchemaEvidence(scenarioVersion)?normalizeSchemaEvidenceAnswer(part.id,i.expected,answer,scenarioVersion===EVIDENCE_SCHEMA_ANNOTATION_VERSION):answer;
    const result=i.kind==='snapshot'?gradeSnapshot(i.slot,answer,i.points):i.kind==='rule'?gradeRule(i.rules,i.variable,answer,i.points):gradeExact(i.expected,normalizeReviewedArrays(i.expected,normalized,paths),i.points);
    return {key:i.key,points:i.points,submitted,...result,earned:round(result.earned)};
  });
  return {items,points:part.points,earned:round(items.reduce((s,x)=>s+x.earned,0)),incompleteTail:parsed.incompleteTail,rejectedRecords:parsed.rejected,overflow:parsed.overflow};
}
export function scoreExam(paper:EvidenceExam,input:ExamSubmission){
  if(snapshotHash(paper)!==snapshotHash(buildEvidenceExam())||!input||input.contractHash!==paper.contractHash||!Array.isArray(input.answers)||[input.modelId,input.modelFamily,input.runId].some(x=>typeof x!=='string'||!x.trim()))throw Error('Invalid paper/submission');
  const seen=new Set<string>();
  for(const a of input.answers){
    if(!exactKeys(a,['id','questionHash','outcome','output'])||seen.has(a.id)||typeof a.output!=='string'||!['completed','timeout','truncated','environment_error'].includes(a.outcome)||!paper.parts.some(p=>p.id===a.id&&p.question.questionHash===a.questionHash))throw Error('Unknown/duplicate/stale answer');
    seen.add(a.id);
  }
  const rows=paper.parts.map(p=>{const a=input.answers.find(a=>a.id===p.id);return {id:p.id,groupId:p.groupId,dimension:p.dimension,state:a?.outcome??'not_attempted',...gradePart(p,a?.output??'')};});
  const dimensions=[...new Set(rows.map(r=>r.dimension))].map(d=>{
    const r=rows.filter(r=>r.dimension===d),earned=round(r.reduce((s,x)=>s+x.earned,0)),points=r.reduce((s,x)=>s+x.points,0),comparable=r.every(x=>!['environment_error','not_attempted'].includes(x.state));
    return {dimension:d,earned,points,comparable,score:comparable?round(100*earned/points):null};
  });
  return {contractHash:paper.contractHash,modelId:input.modelId,rows,dimensions,productionEligible:paper.policy.productionEligible,officialRankingEligible:paper.policy.officialRankingEligible,difficultyCalibrated:paper.policy.difficultyCalibrated};
}
export function examMessages(paper:EvidenceExam,part:EvidenceExam['parts'][number],input:ExamSubmission['answers']){
  const messages:{role:'user'|'assistant';content:string}[]=[];
  for(const p of paper.parts.filter(p=>p.groupId===part.groupId&&p.number<part.number)){
    const a=input.find(a=>a.id===p.id);if(!a||a.outcome==='environment_error')continue;
    const prior=committedItems(a.output,p.items.map(i=>i.key));
    messages.push(...p.question.messages,{role:'assistant',content:prior.items.size?[...prior.items].map(([item,answer])=>JSON.stringify({item,answer})).join('\n'):'本问未提交完整答案。'});
  }
  return [...messages,...part.question.messages];
}
