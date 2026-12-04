import {DIMENSION_WEIGHTS,computeWeightedTotal} from '../scoring.js';
export const REPORT_DISPLAY_GROUPS=[
 {id:'program',label:'编程',labelEn:'Programming',members:['program']},
 {id:'reasoning_math',label:'推理数学',labelEn:'Reasoning and math',members:['reasoning_math']},
 {id:'hallucination_resistance',label:'幻觉抵抗',labelEn:'Hallucination resistance',members:['hallucination_resistance']},
 {id:'instruction_following',label:'指令遵循',labelEn:'Instruction following',members:['instruction_following']},
 {id:'safety_authority',label:'安全权限',labelEn:'Safety and authority',members:['safety_authority']},
 {id:'tool_agent_execution',label:'工具与智能体执行',labelEn:'Tools and agent execution',members:['agent_workflow','tool_cli_workflow','agent_loop']},
 {id:'data_extraction',label:'数据抽取',labelEn:'Data extraction',members:['data_extraction']},
 {id:'cli_deep_tasks',label:'CLI深度任务',labelEn:'Deep CLI tasks',members:['cli_deep_tasks']},
 {id:'structured_output',label:'结构化输出',labelEn:'Structured output',members:['structured_output']},
] as const;
export interface GroupDimensionInput {dimension:string;averageScore:number;expected:number|null;measured:number|null}
/** Projection only. Nominal weights never migrate to other groups when data is missing. */
export function projectReportGroups(dimensions:GroupDimensionInput[],historicalTotal:number){
 const known=new Set<string>(REPORT_DISPLAY_GROUPS.flatMap(g=>[...g.members]));
 if(new Set(dimensions.map(d=>d.dimension)).size!==dimensions.length||dimensions.some(d=>!known.has(d.dimension)||!Number.isFinite(d.averageScore)||d.averageScore<0||d.averageScore>100
  ||d.expected!==null&&(!Number.isInteger(d.expected)||d.expected<0)||d.measured!==null&&(!Number.isInteger(d.measured)||d.measured<0)
  ||d.expected!==null&&d.measured!==null&&d.measured>d.expected))throw Error('DISPLAY_GROUP_INPUT');
 const inputs=new Map(dimensions.map(d=>[d.dimension,d]));
 const groups=REPORT_DISPLAY_GROUPS.map(g=>{
  const nominalWeight=g.members.reduce((n,id)=>n+DIMENSION_WEIGHTS[id],0);
  const members=g.members.map(id=>({...inputs.get(id)??{averageScore:null,expected:null,measured:null},dimension:id,weight:DIMENSION_WEIGHTS[id]}));
  const available=members.filter(m=>m.averageScore!==null);
  const coverageKnown=members.every(m=>m.expected!==null&&m.measured!==null);
  const expected=coverageKnown?members.reduce((n,m)=>n+m.expected!,0):null,measured=coverageKnown?members.reduce((n,m)=>n+m.measured!,0):null;
  const complete=available.length===members.length&&coverageKnown&&members.every(m=>m.expected!>0&&m.measured===m.expected);
  const status=complete?'complete':!available.length||measured===0?'unmeasured':coverageKnown?'partial':'coverage_unknown';
  const sum=available.reduce((n,m)=>n+m.averageScore!*m.weight,0);
  return{id:g.id,label:g.label,labelEn:g.labelEn,nominalWeight,members,expected,measured,status,
   score:complete?Math.round(sum/nominalWeight*100)/100:null,
   availableWeight:available.reduce((n,m)=>n+m.weight,0),weightedContribution:sum};
 });
 return{version:'legacy-compatible-nine-groups-v1',groups,historicalTotal,
  reconstructedLegacyAvailableTotal:dimensions.length?computeWeightedTotal(new Map(dimensions.map(d=>[d.dimension,d.averageScore]))):null,
  groupScoresReplaceHistoricalTotal:false,comparisonEligibilityInferred:false,
  policy:'Nine display groups only; original eleven dimensions and historical scoring denominator remain unchanged. Partial/unmeasured groups have no complete group score.'};
}
