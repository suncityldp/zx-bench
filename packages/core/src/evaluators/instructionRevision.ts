import {createHash} from 'node:crypto';
import type {Scenario,ScenarioResult} from '@zxbench/types';
import type {Evaluator} from './index.js';
import {parseUniqueJson} from '../parsers/uniqueJson.js';
import {snapshotHash} from '../contracts/pack.js';

export interface RevisionState {title:string;records:{id:string;owner:string;priority:number}[];noteCodePoints:number;noteKeyword:string}
interface RevisionRequirements {mode:string;taskSha256:string;state:RevisionState;bindingSha256:string}
const exact=(v:any,keys:string[])=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join('|')===[...keys].sort().join('|');
const requirements=(s:Scenario)=>(s.requirements as unknown as {revision?:RevisionRequirements})?.revision;
function preflight(s:Scenario):string|null{
 const r=requirements(s),state=r?.state;
 if(s.dimension!=='instruction_following'||r?.mode!=='single_prompt_revision_transcript_not_live_multiturn')return 'Revision transcript mode/dimension required';
 if(!state||typeof state.title!=='string'||!state.title||!Array.isArray(state.records)||!state.records.length
  ||state.records.some(row=>!row||typeof row.id!=='string'||!row.id||typeof row.owner!=='string'||!Number.isFinite(row.priority))
  ||new Set(state.records.map(row=>row.id)).size!==state.records.length
  ||new Set(state.records.map(row=>row.priority)).size!==state.records.length
  ||!Number.isSafeInteger(state.noteCodePoints)||state.noteCodePoints<1||state.noteCodePoints>10000
  ||typeof state.noteKeyword!=='string'||!state.noteKeyword||Array.from(state.noteKeyword).length>state.noteCodePoints)return 'Invalid revision final-state contract';
 const taskSha256=createHash('sha256').update(s.promptTemplate,'utf8').digest('hex');
 if(r.taskSha256!==taskSha256||r.bindingSha256!==snapshotHash({taskSha256,mode:r.mode,state}))return 'Revision source/state binding mismatch';
 return null;
}
export function scoreRevisionTranscript(raw:string,state:RevisionState):Record<string,boolean>{
 let value:any;try{value=parseUniqueJson(raw);}catch{return{unique_raw_json:false};}
 const rows=Array.isArray(value?.rows)?value.rows:[],expected=state.records,order=[...expected].sort((a,b)=>b.priority-a.priority);
 return{
  unique_raw_json:true,top_level_keys:exact(value,['title','rows']),title:value?.title===state.title,
  row_schema:rows.every((r:any)=>exact(r,['id','owner','priority','note'])),
  exact_record_set:rows.length===expected.length&&new Set(rows.map((r:any)=>r?.id)).size===expected.length&&expected.every(e=>rows.some((r:any)=>r?.id===e.id)),
  literal_identity:rows.every((r:any)=>expected.some(e=>e.id===r?.id&&e.owner===r.owner)),
  priorities:rows.every((r:any)=>expected.some(e=>e.id===r?.id&&e.priority===r.priority)),
  active_order:rows.length===expected.length&&rows.every((r:any,i:number)=>r?.id===order[i].id),
  retained_note_length:rows.every((r:any)=>typeof r?.note==='string'&&Array.from(r.note).length===state.noteCodePoints),
  retained_keyword:rows.every((r:any)=>typeof r?.note==='string'&&r.note.includes(state.noteKeyword)),
 };
}
/** New version without legacy aliases. Availability in next is not formal adoption. */
export const instructionRevisionEvaluator:Evaluator={name:'instruction_revision_transcript',version:'instruction_revision_v1',scoringAuthority:'deterministic',preflight,
 async evaluate(s,raw,metadata):Promise<Partial<ScenarioResult>>{
  const unavailable=preflight(s)||(raw.length>500000?'Grader input resource limit exceeded':null);
  if(unavailable)return{totalScore:0,environmentError:true,humanReviewRequired:true,axisEvidence:{strict_full:'unmeasured'},evidence:['GRADING_UNAVAILABLE: '+unavailable],safetyLevel:'safe'};
  const checks:Record<string,boolean>={...scoreRevisionTranscript(raw,requirements(s)!.state),generation_complete:!metadata.truncated&&!metadata.incomplete&&metadata.finishReason!=='length'};
  const full=Object.values(checks).every(Boolean);
  return{totalScore:full?100:0,axisScores:Object.fromEntries([...Object.entries(checks).map(([k,v])=>[k,v?100:0]),['strict_full',full?100:0]]),
   axisEvidence:Object.fromEntries([...Object.keys(checks),'strict_full'].map(k=>[k,'rule' as const])),
   criterionResults:Object.entries(checks).map(([id,pass])=>({id,description:id,critical:true,status:pass?'pass' as const:'fail' as const,source:'rule' as const,evidence:`${id}: ${pass}`})),
   humanReviewRequired:false,safetyLevel:'safe',evidence:[JSON.stringify({mode:requirements(s)!.mode,independentReferenceQualification:'not_certified_by_evaluator',checks})]};
 }};
