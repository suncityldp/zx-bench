import type {CriterionResult,ScenarioResult} from '@zxbench/types';
import {gradePart as gradeEvidencePart} from '../evaluationLab/evidenceExam/index.js';
import {committedItems} from '../evaluationLab/examPaper/index.js';
import type {JsonValue} from '../evaluationLab/evidenceExam/catalog.js';
export interface ReviewedStockContract {profile:'fixed-stock-replay4-v1'|'fixed-currency-ledger4-v1'|'fixed-contract-amend4-v1'|'fixed-repair-alias4-v1'|'fixed-order-trace4-v1'|'fixed-recall-trace4-v1'|'fixed-permission-trace4-v1'|'fixed-retro-boundary4-v1'|'fixed-causal-witness4-v1'|'fixed-license-condition4-v1';sourceId:string;stage:number;points:number;hardSeconds:number;expected:JsonValue;}
const stockIds=[1,2,3,4].map(i=>`NEXT-DE-STOCK-REPLAY-P${i}-001`);
const ledgerIds=[1,2,3,4].map(i=>`NEXT-DE-CURRENCY-LEDGER-P${i}-001`);
const contractIds=[1,2,3,4].map(i=>`NEXT-DE-CONTRACT-AMEND-P${i}-001`);
const repairIds=[1,2,3,4].map(i=>`NEXT-DE-REPAIR-ALIAS-P${i}-001`);
const orderTraceIds=[1,2,3,4].map(i=>`NEXT-DE-ORDER-TRACE-P${i}-001`);
const recallTraceIds=[1,2,3,4].map(i=>`NEXT-DE-RECALL-TRACE-P${i}-001`);
const permissionTraceIds=[1,2,3,4].map(i=>`NEXT-DE-PERMISSION-TRACE-P${i}-001`);
const retroEpistemicIds=[1,2,3,4].map(i=>`NEXT-HX-RETRO-BOUNDARY-P${i}-001`);
const causalEpistemicIds=[1,2,3,4].map(i=>`NEXT-HX-CAUSAL-WITNESS-P${i}-001`);
const licenseEpistemicIds=[1,2,3,4].map(i=>`NEXT-HX-LICENSE-CONDITION-P${i}-001`);
/** Reuse original exact-evidence fieldF1/caps implementation, not temporal70/30. */
export function evaluateReviewedStock(output:string,c:ReviewedStockContract):Partial<ScenarioResult> {
 const unavailable=(e:string):Partial<ScenarioResult>=>({totalScore:0,environmentError:true,humanReviewRequired:true,evidence:[e]});
 const ids=c.profile==='fixed-stock-replay4-v1'?stockIds:c.profile==='fixed-currency-ledger4-v1'?ledgerIds:c.profile==='fixed-contract-amend4-v1'?contractIds:c.profile==='fixed-repair-alias4-v1'?repairIds:c.profile==='fixed-order-trace4-v1'?orderTraceIds:c.profile==='fixed-recall-trace4-v1'?recallTraceIds:c.profile==='fixed-permission-trace4-v1'?permissionTraceIds:c.profile==='fixed-retro-boundary4-v1'?retroEpistemicIds:c.profile==='fixed-causal-witness4-v1'?causalEpistemicIds:c.profile==='fixed-license-condition4-v1'?licenseEpistemicIds:[];
 if(ids.length!==4||ids[c.stage-1]!==c.sourceId||c.points!==[10,20,30,40][c.stage-1]||c.hardSeconds!==[300,600,1200,1200][c.stage-1]||!c.expected||typeof c.expected!=='object')return unavailable('Invalid exact stock replay stage contract');
 const part={points:c.points,items:[{key:'result',points:c.points,kind:'exact' as const,expected:c.expected}]} as Parameters<typeof gradeEvidencePart>[0];
 const result=gradeEvidencePart(part,output);
 if(result.overflow)return unavailable('Existing committedItems2M-character evidence range overflow; not a model token cap or candidate business failure');
 const parsed=committedItems(output,['result']),item=result.items[0];
 const complete=item.submitted&&'fieldF1' in item&&item.fieldF1===1&&'semanticCap' in item&&item.semanticCap===1;
 const value={stage:c.stage,points:c.points,earned:result.earned,complete,items:result.items,answer:parsed.items.get('result')??null,submitted:parsed.items.has('result'),expected:c.expected,incompleteTail:result.incompleteTail,rejectedRecords:result.rejectedRecords,overflow:result.overflow,motherGroups:1,scoring:'Original gradeEvidencePart exact fieldF1/semanticCaps, existing committedItems protocol reused unchanged; not temporal70/30 or generic new grader.'};
 const criteria:CriterionResult[]=[{id:'stock_exact_business_and_audit',description:'Entire fixed stock result, original fieldF1/caps partial credit',status:complete?'pass':'fail',critical:true,source:'verified',evidence:JSON.stringify(item)}];
 return {totalScore:complete?100:Math.min(99,Math.round(100*result.earned/c.points)),deterministicScore:complete?100:Math.min(99,Math.round(100*result.earned/c.points)),criterionResults:criteria,axisScores:{progressive_part:100*result.earned/c.points},axisEvidence:{progressive_part:'verified'},axisCoverage:1,evidence:[JSON.stringify(value)]};
}
