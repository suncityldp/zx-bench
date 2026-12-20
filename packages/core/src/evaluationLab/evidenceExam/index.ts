import { snapshotHash } from '../../contracts/pack.js';
import { committedItems, type ExamSubmission } from '../examPaper/index.js';
import { exactKeys } from '../challengeTypes.js';
import { temporalStem, snapshot, gradeSnapshot, type Slot } from './temporal.js';
import { rules, updatedRules, ruleStem, referenceRule, gradeRule, names, type Rule } from './rules.js';
import { evidenceCatalogGroups, type ExactEvidenceItem, type JsonValue } from './catalog.js';
import { alignHallucinationStatus, appendPublicEvidenceSchema, EVIDENCE_SCHEMA_CONTRACT_VERSION, EVIDENCE_SCHEMA_ANNOTATION_VERSION, usesSchemaEvidence, normalizeSchemaEvidenceAnswer, schemaReferenceAnswer } from './publicSchemaRevision.js';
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
export function referenceOutput(part:EvidenceExam['parts'][number],scenarioVersion?:string){return part.items.map(i=>JSON.stringify({item:i.key,answer:i.kind==='snapshot'?snapshot(i.slot):i.kind==='rule'?referenceRule(i.rules,i.variable):hasEvidenceSchema(part.id,scenarioVersion)?schemaReferenceAnswer(part.id,i.expected):i.expected})).join('\n');}
const round=(n:number)=>Math.round(n*1000000)/1000000;
type FieldLeaf={value:unknown;status:boolean;source:boolean};
const leaves=(value:unknown,path:(string|number)[]=[],out=new Map<string,FieldLeaf>())=>{
  if(Array.isArray(value)&&value.length){
    value.forEach((v,i)=>leaves(v,[...path,i],out));
  }else if(value!==null&&typeof value==='object'&&Object.keys(value).length){
    for(const [k,v] of Object.entries(value))leaves(v,[...path,k],out);
  }else{
    // Preserve string keys and numeric indices separately, including keys containing dots or brackets.
    out.set(JSON.stringify(path),{value,status:path.at(-1)==='status',source:path.includes('sources')});
  }
  return out;
};
export function gradeExact(expected:JsonValue,answer:unknown,points:number,citationId?:string){
  if(citationId==='DX3-01-P3') answer=withoutOptionalSources(answer,'S02');
  const gold=leaves(expected),submitted=leaves(answer),same=(a:unknown,b:unknown)=>Object.is(a,b)||JSON.stringify(a)===JSON.stringify(b);
  const credited=new Set<string>();
  let correct=0,statusErrors=0,contentErrors=0;
  for(const [path,field] of gold){
    if(citationId && field.source && typeof field.value==='string'){
      const keys=JSON.parse(path) as Array<string|number>;
      if(keys.at(-2)==='sources' && typeof keys.at(-1)==='number'){
        const prefix=keys.slice(0,-1);
        const parent=JSON.stringify(prefix);
        if(credited.has(parent))continue;
        credited.add(parent);
        const at=(object:unknown)=>prefix.reduce<unknown>((obj,k)=>
          obj && typeof obj==='object' && Object.hasOwn(obj,k) ? (obj as Record<string,unknown>)[k] : undefined,object);
        const expectedIds=at(expected),ids=at(answer);
        if(Array.isArray(ids)&&Array.isArray(expectedIds)){
          const present=new Set(ids.filter(s=>typeof s==='string'));
          const inversion=ids.every(s=>typeof s==='string')&&ids.some((s,j)=>j>0&&s<ids[j-1]);
          correct+=Math.max(0,expectedIds.filter(s=>present.has(s)).length-Number(inversion));
        }
        continue;
      }
    }
    const actual=submitted.get(path);
    if(actual&&same(actual.value,field.value))correct++;
    else if(field.status)statusErrors++;
    else if(!field.source)contentErrors++;
  }
  const denominator=gold.size+submitted.size,fieldF1=denominator?2*correct/denominator:1;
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

export const EVIDENCE_FIELDS_VERSION = '1.5.0-public-v4';
const evidenceFields: Readonly<Record<string,string>> = {
  'DX3-02-P4':'sn_b_power 只追踪本案已登记的电源板。若确定已移出且无新的登记，写 determined 和 null。无法确认是否仍在机上才写 unknown 和 null。certain_fact 用“部件号在机号”或“部件号不在机号”。',
  'DX3-03-P3':'contribution_ml 是以贡献者编号为键、毫升数为值的对象。',
  'DX3-03-P4':'traceable_to_M0 指能否确认所有贡献者均来自 M0。untraceable_paths 列出不能追溯的候选贡献者编号。',
  'DX3-06-P3':'field_sources 用各业务字段名作键，值为直接确定该字段的材料编号数组，即使只有一个编号也用数组。',
  'DX3-07-P3':'subtotal_status 用 current 或 stale 表示旧汇总是否仍与所含明细一致。subtotal_delta 为所含明细重算额减旧汇总额。',
  'DX3-07-P4':'known_cny 为无争议且可换算的明细合计。unconvertible 是对象数组，每项包含 project、amount、currency。',
  'DX3-10-P1':'quantities 是以子批次编号为键、数量为值的对象。',
  'DX3-10-P2':'root_contribution 是以各叶批次编号为键、来自根批次的数量为值的对象。',
  'DX3-10-P4':'certain_affected 只收录受影响数量确定且大于零的客户，用客户编号作键，确定的数量作值。',
  'DX3-11-P4':'权限用 allowed（允许）、denied（显式拒绝）、not_granted（未获授权）编码。冲突候选也用这些编码。',
  'DX3-12-P4':'地址候选是拆分后的档案编号。A8 候选包括所有未被排除的同名档案和曾正式并入该姓名主档、拆分后仍不能排除的档案。certain_fields 按档案编号列出出生年和证件尾号均明确的原始档案，各项包含 birth_year、id_suffix。',
  'HX3-07-P4':'facts_still_true 仅从“原型已完成”“融资已到账”“监管已批准”“原发布计划仍有效”“已实际发布”中选出仍有依据的事实。',
  'HX3-10-P2':'只核对材料中可出示的许可证及续期文件在指定日期的覆盖范围。日期超出全部已知有效期时判为无效，不推测未出示的续期文件。后续各问沿用。',
  'HX3-10-P4':'S04 对续期设置必要且充分的缴费条件，影响整个续期区间。day10_future_validity 指日10时能否确定日11和日12仍有效。日8实时核查不使用日9及以后才签发的文件。',
  'HX3-12-P3':'本问把贴标规则用作逻辑蕴含。直接记载与从任一颜色记录推出的标签结论不一致时，标签也记为冲突。枚举按包含关系极小的冲突集，不由矛盾推导无关事实。',
};

export function buildEvidenceFieldsRevision(part: EvidenceExam['parts'][number]) {
  const guidance = evidenceFields[part.id];
  if (!guidance) return undefined;
  const next = structuredClone(buildSchemaEvidenceRevision(part) ?? part);
  const content = next.question.messages[0].content + '\n' + guidance;
  const question = { id:part.id, dimension:part.dimension, messages:[{role:'user' as const, content}] };
  return {...next, question:{...question, questionHash:snapshotHash(question)}};
}

export const EVIDENCE_CLARIFICATION_VERSION = '1.7.0-public-v6';
export const EVIDENCE_CITATIONS_VERSION = '1.6.0-public-v5';
function hasEvidenceSchema(id:string, version?:string) {
  return usesSchemaEvidence(version) || ((version === EVIDENCE_CLARIFICATION_VERSION || version === EVIDENCE_SUPPORT_VERSION || version === EVIDENCE_STATUS_VERSION) && hasPublicEvidenceRevision(id)) ||
    ((version === EVIDENCE_FIELDS_VERSION || version === EVIDENCE_CITATIONS_VERSION) && id.startsWith('HX3-'));
}
const citationScope: Readonly<Record<string,string>> = {
  'DX3-01-P4':'即使不能确认净额，也要追溯至订单行和原始退款，并列出冲突更正及适用的结账规则。只涉及发运归属的记录不列入。',
  'DX3-02-P2':'引用须把设备与旧件关联起来，再给出资产映射与换件依据。无需证明故障类型。',
  'DX3-03-P4':'追溯从母样原始登记开始，列出分样、混样、结果及相关更正，不含单独检测子样的记录。',
  'DX3-04-P3':'引用按去重后的入账事件列出。对同一事件的重传，可另外列出重传记录作为去重依据。',
  'DX3-07-P3':'列出用于重算的有效明细、汇率、原汇总及更正优先规则。可另列关于汇总是否同步的直接说明。',
  'DX3-07-P4':'引用覆盖已知合计、冲突和无法换算三部分。即使金额有争议，也要引用用于判断该币种是否有汇率的记录。',
  'DX3-10-P2':'来源须从根批次的原始数量登记开始，覆盖拆分、转化和合并。',
  'DX3-12-P4':'账户绑定须同时提供原始身份凭据及拆分后的确认记录，不以最新确认替代原始凭据。待复核而未生效的合并及其规则不列入。',
  'HX3-03-P3':'以本问对完整性声明的澄清为已知前提。各项只引直接涉及该人或适用于该人的联合名册规则，不再引被澄清的覆盖声明和早期名单。',
  'HX3-05-P4':'比较两个地区的非重复人群时，该字段的引用须能单独还原两组分母、改善记录数和重复者的约束。',
  'HX3-09-P4':'mean_claim 和 all_individuals_improved 各自列出依据，另在顶层汇总引用。个体结论可列出待核查的二手说法，但不能用它替代原始数据。',
  'HX3-10-P4':'四个时点分别列出依据，顶层另列总引用。实时核查须引用原证，可补列当时无续期记录的说明和实时核查规则。判断未来效力须引用缴费条件与缴费情况，可补列续期区间。总引用可包含当时无续期记录的说明。',
  'HX3-12-P4':'判断标签时，除了直接检查记录，还须引用使此前标签冲突消解的更正。其他字段按各自的最小依据填写。',
};

export function buildCitationRevision(part: EvidenceExam['parts'][number]) {
  const guidance = citationScope[part.id];
  if (!guidance) return undefined;
  const next = structuredClone(buildEvidenceFieldsRevision(part) ?? buildSchemaEvidenceRevision(part) ?? part);
  if (part.id === 'HX3-05-P4') {
    const item = next.items[0];
    if (item.kind !== 'exact') throw new Error('Unexpected regional comparison item');
    const answer = item.expected as Record<string,JsonValue>;
    const comparison = answer.X_unique_vs_Y_unique as Record<string,JsonValue>;
    comparison.sources = ['S03','S04','S05','S06'];
  }
  const prompt = next.question.messages[0].content;
  const content = (part.id === 'HX3-09-P4'
    ? prompt.replace('all_individuals_improved:{status,value}', 'all_individuals_improved:{status,value,sources}')
    : prompt) + '\n引用范围：' + guidance;
  const question = { id:part.id, dimension:part.dimension, messages:[{role:'user' as const, content}] };
  return {...next, question:{...question,questionHash:snapshotHash(question)}};
}

const clarifiedFields: Readonly<Record<string, string>> = {
  'DX3-01-P4': '无法确认净额时，recognized_net.value 填 JSON 的 null，不填状态字符串。',
  'DX3-02-P2': 'effective_day 指当前部件实际安装生效的日序号，填整数。资产映射的生效日只用于核对设备身份。',
  'DX3-03-P4': 'traceable_to_M0.value 在能够确认时填布尔值，无法确认时填 JSON 的 null。状态名称只写在 status 中。',
  'DX3-07-P3': '更正只覆盖金额。可补引原明细以说明币种和项目归属，但不得将更正前的金额重复入账。',
  'DX3-07-P4': '可以补引已更正的两笔原明细来说明币种和项目，也可以引用明细更正优先规则。无需沿用前问的旧汇总行或汇总状态说明。',
  'DX3-08-P4': 'effective_limit 指重议后实际获批的额度。若无法确定是否获批，用 unknown 和 null。引用原提案、重议依据、重议表决及核验和保留意见，首轮表决结果已撤销，但可补引 M02 中的章程过半规则。未通过的修正案不列入。',
  'DX3-10-P4': '按拆分、转化、合并、出货及召回依据追溯，原批次登记可补引。无法确定的 value 填 JSON 的 null。',
  'DX3-11-P3': 'active_exceptions 按编号列出仍生效的临时例外材料，不填权限名称。引用须覆盖授权、拒绝、例外和成员资格的变更，包括撤回前受影响的组及其授权。',
  'DX3-12-P4': '缺少足以唯一绑定的资料时，status 用 unknown。只有同级有效材料直接给出互斥绑定时才用 conflict。',
  'HX3-02-P4': 'R_ph 须引用测量记录和样品归属的更正。可补引说明原测量是否仍有效的材料。',
  'HX3-09-P3': 'status 描述“所有人都提高”这一事实的真伪能否确定。结论确定时 value 填布尔值，不能确定时填 null。不要把对证据是否充分的评价写成事实取值。',
  'HX3-10-P4': '布尔判断若为 insufficient，value 为 null 与 candidates 完整列出 true 和 false 等价。两种写法均须保留各自的依据。',
  'HX3-09-P4': 'all_individuals_improved 判断实际每个个体是否都提高。假设配对仅用于检验能否从汇总数据推出结论。S05 给出允许的上下界，未声称两端点都被观测到。',
};

export function buildEvidenceClarification(part: EvidenceExam['parts'][number]) {
  const rule = clarifiedFields[part.id];
  const hx = part.id.startsWith('HX3-') && hasPublicEvidenceRevision(part.id);
  if (!rule && !hx) return undefined;
  const prior = buildCitationRevision(part) ?? buildEvidenceFieldsRevision(part) ?? buildSchemaEvidenceRevision(part) ?? part;
  const prompt = prior.question.messages[0].content;
  const aligned = hx ? alignHallucinationStatus(prompt) : prompt;
  if (!rule && aligned === prompt) return undefined;
  const content = rule ? aligned + '\n' + rule : aligned;
  const question = { id:part.id, dimension:part.dimension, messages:[{role:'user' as const, content}] };
  return { ...prior, question:{...question, questionHash:snapshotHash(question)} };
}

export const EVIDENCE_SUPPORT_VERSION = '1.8.0-public-v7';
export const EVIDENCE_STATUS_VERSION = '1.9.0-public-v8';
const licenceScope = '只判断材料中许可证和已出示的续期文件能否在指定日期提供有效授权。没有覆盖该日的有效文件时判为无效。若已出示的文件覆盖该日，但生效条件无法确定，则保留不确定性。后续小问可追加文件。';
const supportScope: Readonly<Record<string, string>> = {
  'HX3-05-P4': '总体改善率须引用研究报告，可另引确认总体人数已去重的说明。不能用附表替代研究报告。',
  'HX3-09-P3': '须引用待核实的二手说法，可补引原始统计表以说明汇总数据能否支持个体结论。',
  'HX3-10-P2': licenceScope,
  'HX3-10-P3': licenceScope,
  'HX3-10-P4': licenceScope,
};

export function buildEvidenceSupportRevision(part: EvidenceExam['parts'][number]) {
  const instruction = supportScope[part.id];
  if (!instruction) return undefined;
  const prior = buildEvidenceClarification(part);
  if (!prior) throw new Error('Missing prior evidence contract for ' + part.id);
  const content = prior.question.messages[0].content + '\n' + instruction;
  const question = { id:part.id, dimension:part.dimension, messages:[{role:'user' as const, content}] };
  return {...prior, question:{...question, questionHash:snapshotHash(question)}};
}

// Only binary questions with a public candidates branch are interchangeable.
// HX3-03-P3 explicitly requires null and is excluded.
const binaryFields: Readonly<Record<string, string[]>> = {
  'HX3-03-P1': ['甲','丙'],
  'HX3-03-P2': ['丁','己'],
  'HX3-03-P4': ['A_甲','A_丙','A_庚','B_丁','B_己'],
  'HX3-04-P4': ['甲','乙','丙'],
};

export function buildEvidenceStatusRevision(part: EvidenceExam['parts'][number]) {
  if (binaryFields[part.id]) return { ...buildEvidenceClarification(part)!, booleanCandidateFields: binaryFields[part.id] };
  if (part.id === 'HX3-02-P1' || part.id === 'HX3-05-P3') {
    const prior = buildEvidenceClarification(part)!;
    const prompt = prior.question.messages[0].content;
    const content = part.id === 'HX3-02-P1'
      ? prompt.replace(/公开输出结构（public-contract-v3）：(.+)/, (_heading, json) => {
          const rows = JSON.parse(json);
          for (const variant of rows[0].answer.oneOf) {
            variant.properties.independent_sources = variant.properties.sources;
            variant.required.push('independent_sources');
          }
          return '公开输出结构（public-contract-v3）：' + JSON.stringify(rows);
        }) + '\nindependent_sources 列出独立的直接来源。sources 只列建立结论的最少依据，单纯复述已有记录的材料不重复列入。'
      : prompt.replace('判断能否从附表推出X与Y谁改善率更高', '根据附表判断哪一地区改善率更高（value 填地区名；无法确定时填 null，不用布尔值回答能否推断）');
    const question = { id:part.id, dimension:part.dimension, messages:[{role:'user' as const, content}] };
    return {...prior, question:{...question, questionHash:snapshotHash(question)}};
  }
  const refund = part.id === 'DX3-01-P4';
  if (!refund && part.id !== 'HX3-10-P3' && part.id !== 'HX3-10-P4') return undefined;
  const prior = refund ? buildEvidenceClarification(part)! : buildEvidenceSupportRevision(part)!;
  const rule = refund
    ? '各字段的 status 分开判断。同级有效材料对该字段直接给出互斥取值时用 conflict。若计算所需条件不满足，且没有该字段的直接取值，用 unknown。'
    : '日13须引用载明续期截止日的文件。为逐份核对期限，日13和总引用均可同时列出原许可证。其他时点仍按各自的引用要求作答。';
  const content = prior.question.messages[0].content + '\n' + rule;
  const question = { id:part.id, dimension:part.dimension, messages:[{role:'user' as const, content}] };
  return {...prior, question:{...question, questionHash:snapshotHash(question)}};
}

function withoutOptionalSources(answer:unknown, ...optional:string[]) {
  if (!answer || typeof answer !== 'object' || !('sources' in answer)) return answer;
  const sources = answer.sources;
  if (!Array.isArray(sources) || !sources.some(v=>optional.includes(v)) ||
      !sources.every((v,i) => typeof v === 'string' && (!i || sources[i-1] < v))) return answer;
  return {...answer, sources:sources.filter(v=>!optional.includes(v))};
}

function normalizeBinaryClaims(next: Record<string,unknown>, keys: string[]) {
  for (const key of keys) {
    const claim = next[key];
    if (!claim || typeof claim !== 'object' || !('candidates' in claim)) continue;
    const { candidates, ...rest } = claim;
    if (property(claim, 'status') !== 'insufficient' || ('value' in claim && claim.value !== null)) continue;
    if (Array.isArray(candidates) && candidates.length === 2 && candidates.includes(true) && candidates.includes(false))
      next[key] = { ...rest, value: null };
  }
}

function normalizeOptionalCitation(id:string, answer:unknown, version:string) {
  if (version === EVIDENCE_STATUS_VERSION) {
    if (binaryFields[id] && answer && typeof answer === 'object' && !Array.isArray(answer)) {
      const next = {...answer} as Record<string,unknown>;
      normalizeBinaryClaims(next, binaryFields[id]);
      return next;
    }
    if ((id === 'HX3-10-P3' || id === 'HX3-10-P4') && answer && typeof answer === 'object' && 'day13' in answer) {
      const next = {...answer, day13:withoutOptionalSources(answer.day13, 'S01')};
      if (id === 'HX3-10-P3') return withoutOptionalSources(next, 'S01');
      answer = next;
    }
    version = EVIDENCE_CLARIFICATION_VERSION;
  }
  if (version === EVIDENCE_SUPPORT_VERSION) {
    if (id === 'HX3-09-P3') return withoutOptionalSources(answer, 'S01');
    if (id === 'HX3-05-P4' && answer && typeof answer === 'object' && 'overall_rate' in answer)
      return {...answer, overall_rate:withoutOptionalSources(answer.overall_rate, 'S04')};
    version = EVIDENCE_CLARIFICATION_VERSION;
  }
  if (version === EVIDENCE_CLARIFICATION_VERSION) {
    if (id === 'DX3-07-P3') return withoutOptionalSources(answer, 'A02', 'A07');
    if (id === 'DX3-07-P4') return withoutOptionalSources(answer, 'A01', 'A02', 'A08');
    if (id === 'DX3-08-P4') return withoutOptionalSources(answer, 'M02');
    if (id === 'DX3-10-P4') return withoutOptionalSources(answer, 'T01');
    if (id === 'HX3-02-P4' && answer && typeof answer === 'object' && 'R_ph' in answer)
      return {...answer, R_ph:withoutOptionalSources(answer.R_ph, 'S07')};
  }
  if (id === 'DX3-04-P3') return withoutOptionalSources(answer, 'I05');
  if (id === 'DX3-07-P3') return withoutOptionalSources(answer, 'A07');
  if (id !== 'HX3-10-P4' || !answer || typeof answer !== 'object' || Array.isArray(answer)) return answer;
  const next = {...answer} as Record<string,unknown>;
  if ('day8_realtime_view' in next) next.day8_realtime_view = withoutOptionalSources(next.day8_realtime_view, 'S02', 'S06');
  if ('day10_future_validity' in next) next.day10_future_validity = withoutOptionalSources(next.day10_future_validity, 'S03');
  if (version === EVIDENCE_CLARIFICATION_VERSION) {
    normalizeBinaryClaims(next, ['day8_retro_review','day10_future_validity']);
  }
  return withoutOptionalSources(next, 'S02');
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
export function gradePart(part:EvidenceExam['parts'][number],output:string, scenarioVersion?:string,citations=false){
  const unordered = [EVIDENCE_CLARIFICATION_VERSION, EVIDENCE_CITATIONS_VERSION, EVIDENCE_FIELDS_VERSION, EVIDENCE_UNORDERED_VERSION, EVIDENCE_PUBLIC_CONTRACT_VERSION, EVIDENCE_SCHEMA_CONTRACT_VERSION, EVIDENCE_SCHEMA_ANNOTATION_VERSION].includes(scenarioVersion ?? '') && hasUnorderedEvidenceFields(part.id)
    ? reviewedUnorderedPaths[part.id] : [];
  const schema=hasEvidenceSchema(part.id,scenarioVersion);
  const annotations=scenarioVersion===EVIDENCE_SCHEMA_ANNOTATION_VERSION ||
    ((scenarioVersion===EVIDENCE_CITATIONS_VERSION || scenarioVersion===EVIDENCE_CLARIFICATION_VERSION) && part.id==='HX3-09-P4');
  const paths=schema&&part.id==='HX3-12-P3'?[...unordered,'minimal_conflicts']:unordered;
  const parsed=committedItems(output,part.items.map(i=>i.key));
  const items=part.items.map(i=>{
    const submitted=parsed.items.has(i.key),raw=parsed.items.get(i.key);
    const answer = scenarioVersion === EVIDENCE_STATUS_VERSION || scenarioVersion === EVIDENCE_SUPPORT_VERSION || scenarioVersion === EVIDENCE_CITATIONS_VERSION || scenarioVersion === EVIDENCE_CLARIFICATION_VERSION
      ? normalizeOptionalCitation(part.id, raw, scenarioVersion) : raw;
    const normalized=i.kind==='exact'&&schema?normalizeSchemaEvidenceAnswer(part.id,i.expected,answer,annotations):answer;
    const result=i.kind==='snapshot'?gradeSnapshot(i.slot,answer,i.points):i.kind==='rule'?gradeRule(i.rules,i.variable,answer,i.points):gradeExact(i.expected,normalizeReviewedArrays(i.expected,normalized,paths),i.points,citations?part.id:undefined);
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
