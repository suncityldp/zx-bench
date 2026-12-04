import type {CriterionResult,ScenarioResult} from '@zxbench/types';
import {committedItems} from '../evaluationLab/examPaper/index.js';
import {exactKeys} from '../evaluationLab/challengeTypes.js';
type Snapshot={status:'determined'|'missing'|'conflict';value:string|null|string[];sources:string[]};
export interface ReviewedTemporalContract {profile:'fixed-ticket-bitemporal4-v1';sourceId:string;stage:number;points:number;hardSeconds:number;slots:Array<{key:string;points:number;expected:Snapshot}>;}
const ids=[1,2,3,4].map(i=>`NEXT-DE-BITEMPORAL-TICKET-P${i}-001`);
const sameSet=(a:unknown,b:string[])=>Array.isArray(a)&&new Set(a).size===a.length&&a.length===b.length&&a.every(x=>typeof x==='string'&&b.includes(x));
/** Same existing last-complete parser and 70/30 snapshot scoring; only frozen expected slots differ. */
export function evaluateReviewedTemporal(output:string,c:ReviewedTemporalContract):Partial<ScenarioResult> {
 const unavailable=(e:string):Partial<ScenarioResult>=>({totalScore:0,environmentError:true,humanReviewRequired:true,evidence:[e]});
 if(c.profile!=='fixed-ticket-bitemporal4-v1'||ids[c.stage-1]!==c.sourceId||c.points!==[10,20,30,40][c.stage-1]||c.hardSeconds!==[300,600,1200,1200][c.stage-1]||!c.slots?.length||c.slots.some(x=>!x.key||!(x.points>0)||!x.expected)||new Set(c.slots.map(x=>x.key)).size!==c.slots.length||c.slots.reduce((a,x)=>a+x.points,0)!==c.points)return unavailable('Invalid exact staged temporal contract');
 const parsed=committedItems(output,c.slots.map(x=>x.key));
 if(parsed.overflow)return unavailable('Existing committedItems2000000-character evidence range overflow; preserved output is not a model token cap or business failure');
 const criteria:CriterionResult[]=[];
 const items=c.slots.map(slot=>{
  const submitted=parsed.items.has(slot.key),answer=parsed.items.get(slot.key),gold=slot.expected;
  const shape=exactKeys(answer,['status','value','sources']);
  const valueCorrect=shape&&answer.status===gold.status&&(Array.isArray(gold.value)?sameSet(answer.value,gold.value):answer.value===gold.value);
  const evidenceCorrect=valueCorrect&&sameSet(answer.sources,gold.sources);
  const earned=valueCorrect?slot.points*(evidenceCorrect?1:0.7):0;
  criteria.push({id:slot.key+'_value',description:'Public status/value70%',status:valueCorrect?'pass':'fail',critical:true,source:'verified',evidence:JSON.stringify({submitted,answer,gold})},{id:slot.key+'_audit',description:'Exact audit set30% after correct value',status:evidenceCorrect?'pass':'fail',critical:true,source:'verified',evidence:JSON.stringify({observed:shape?answer.sources:null,expected:gold.sources})});
  return {key:slot.key,points:slot.points,submitted,answer:submitted?answer:null,expected:gold,valueCorrect,evidenceCorrect,earned:Number(earned.toFixed(6))};
 });
 const earned=Number(items.reduce((a,x)=>a+x.earned,0).toFixed(6)),complete=items.every(x=>x.evidenceCorrect);
 const valuePoints=items.reduce((a,x)=>a+(x.valueCorrect?x.points:0),0);
 const value={stage:c.stage,points:c.points,earned,complete,items,acceptedRecords:parsed.accepted,rejectedRecords:parsed.rejected,incompleteTail:parsed.incompleteTail,overflow:parsed.overflow,priorStageScoresUnchanged:true,motherGroups:1,scope:'Only exact four-stage public ticket contract. Existing last-complete commit parser and original70/30 semantics retained; tail does not erase committed records. Related stages not independent samples.'};
 return {totalScore:complete?100:Math.min(99,Math.round(100*earned/c.points)),deterministicScore:complete?100:Math.min(99,Math.round(100*earned/c.points)),criterionResults:criteria,axisScores:{progressive_part:100*earned/c.points,content_accuracy:100*valuePoints/c.points},axisEvidence:{progressive_part:'verified',content_accuracy:'verified'},axisCoverage:1,evidence:[JSON.stringify(value)]};
}
