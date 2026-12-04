import type {ScenarioResult} from '@zxbench/types';
import {gradePart} from '../evaluationLab/evidenceExam/index.js';
import {committedItems} from '../evaluationLab/examPaper/index.js';
import type {JsonValue} from '../evaluationLab/evidenceExam/catalog.js';
import type {Rule} from '../evaluationLab/evidenceExam/rules.js';
export interface ReviewedCitationRuleContract {profile:'citation-numeric-witness4-v1'|'rule-countermodel4-v1'|'original803-rule-ledger4-v1';sourceId:string;stage:number;points:number;hardSeconds:number;reference:JsonValue;rules?:Rule[];}
const rules:Rule[]=[[-1],[2],[1,3],[-3,4],[-4,5],[-5,6],[-2,-7],[-7,8],[9,10],[-9,-10],[-10,11],[-11,12],[12,13],[-12,14]].map((clause,i)=>({id:`S${String(i+1).padStart(2,'0')}`,clause}));
const updated=[...rules.filter(r=>r.id!=='S02'),{id:'S15',clause:[-9]},{id:'S16',clause:[13,-8]},{id:'S17',clause:[8,-13]}];
const targets=[[1,2],[6,7],[9,12],[11,14,13,7]],names='ABCDEFGHIJKLMN';
function numericWitness(value:unknown):value is {treated:number[];control:number[]} {
 if(!value||typeof value!=='object')return false;
 const {treated:a,control:b}=value as {treated?:unknown;control?:unknown};
 if(!Array.isArray(a)||!Array.isArray(b)||a.length!==4||b.length!==4||!a.every(n=>Number.isInteger(n)&&n>=8&&n<=16)||!b.every(n=>Number.isInteger(n)&&n>=7&&n<=11))return false;
 return Math.min(...a)===8&&Math.max(...a)===16&&Math.min(...b)===7&&Math.max(...b)===11&&a.reduce((x,y)=>x+y,0)===50&&b.reduce((x,y)=>x+y,0)===40&&a.some((n,i)=>n<=b[i]);
}
export function evaluateReviewedCitationRule(output:string,c:ReviewedCitationRuleContract):Partial<ScenarioResult>{
 const bad=(why:string):Partial<ScenarioResult>=>({totalScore:0,environmentError:true,humanReviewRequired:true,evidence:[why]});
 const citation=c.profile==='citation-numeric-witness4-v1',ledger=c.profile==='original803-rule-ledger4-v1',rule=c.profile==='rule-countermodel4-v1'||ledger;
 if((!citation&&!rule)||![1,2,3,4].includes(c.stage)||c.sourceId!==`NEXT-HX-${ledger?'RULE-LEDGER':citation?'CITATION-WITNESS':'RULE-COUNTERMODEL'}-P${c.stage}-001`||c.points!==[10,20,30,40][c.stage-1]||c.hardSeconds!==(ledger?2400:[300,600,1200,1200][c.stage-1])||!c.reference||typeof c.reference!=='object'||ledger&&(!Array.isArray(c.rules)||c.rules.length===0))return bad('Invalid finite citation/rule stage binding');
 const keys=citation?['result']:targets[c.stage-1].map(v=>names[v-1]),parsed=committedItems(output,keys);
 let expected=c.reference,witnessAccepted:boolean|null=null;
 if(citation&&c.stage===4){
  const answer=parsed.items.get('result') as {compatible_counterexample?:unknown}|undefined;
  witnessAccepted=numericWitness(answer?.compatible_counterexample);
  if(witnessAccepted)expected={...(c.reference as Record<string,JsonValue>),compatible_counterexample:answer!.compatible_counterexample as JsonValue};
 }
 const items=citation?[{key:'result',points:c.points,kind:'exact' as const,expected}]:targets[c.stage-1].map(variable=>({key:names[variable-1],points:c.points/keys.length,kind:'rule' as const,rules:ledger?c.rules!:c.stage===4?updated:rules,variable}));
 const result=gradePart({points:c.points,items} as Parameters<typeof gradePart>[0],output);
 if(result.overflow)return bad('Existing2M-character committed record evidence overflow, not a request output cap');
 const complete=result.earned===c.points,score=Math.min(complete?100:99,Math.round(100*result.earned/c.points));
 const observation={...result,stage:c.stage,complete,profile:c.profile,answer:citation?parsed.items.get('result')??null:Object.fromEntries(keys.map(k=>[k,parsed.items.get(k)??null])),expected:c.reference,numericWitnessAccepted:witnessAccepted,items:result.items.map(x=>({...x,answer:parsed.items.get(x.key)??null,expected:citation?c.reference:(c.reference as Record<string,JsonValue>)[x.key]})),scoring:citation?'Original exact fieldF1/caps; stage4 any publicly valid finite four-integer numeric witness substituted only after real sums/endpoints/pair check.':'Unchanged native gradeRule30%classification70%valid minimal-support/full14boolean witnesses, any valid alternative; no fixed-gold witness matching.'};
 return {totalScore:score,deterministicScore:score,axisScores:{progressive_part:100*result.earned/c.points},axisEvidence:{progressive_part:'verified'},axisCoverage:1,evidence:[JSON.stringify(observation)]};
}
