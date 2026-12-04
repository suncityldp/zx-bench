import {createHash} from 'node:crypto';
import type {Scenario,OutputMetadata,ScenarioResult} from '@zxbench/types';
import {certificateDiagnostic} from '../evaluationLab/certificateDiagnostic.js';
import {parseAnswer} from '../evaluationLab/methodsV2/verify.js';
import {numericEqual,exactKeys} from '../evaluationLab/challengeTypes.js';
const ID='NEXT-RM-SELECTIVE-REPORT-001';
const PROFILE='selective-report-fixed-20261031-v1';
const PROMPT_SHA='323197a11623f6d300cfae5d5b997395618bc0d3ed5a25344c4e2221de980d46';
const EXPECTED={"report_probability":"7417/40425","posterior_a":"2412/7417","early_stop_probability":"5385/7417","next_red_probability":"16373/44502","next_two_same_probability":"10396/37085"};
export function evaluateReviewedSelectiveProbability(s:Scenario,output:string,m:OutputMetadata):Partial<ScenarioResult>{
 const c=(s.requirements as unknown as {reviewedSelectiveProbability?:{profile?:string;sourceId?:string}})?.reviewedSelectiveProbability;
 const unavailable=(why:string):Partial<ScenarioResult>=>({totalScore:0,deterministicScore:0,axisCoverage:0,axisScores:{},axisEvidence:{},environmentError:true,formatParseSuccess:false,evidence:['GRADING_UNAVAILABLE: '+why]});
 if(s.id!==ID||s.scenarioVersion!=='1.0.0'||s.dimension!=='reasoning_math'||c?.profile!==PROFILE||c.sourceId!==ID||createHash('sha256').update(s.promptTemplate).digest('hex')!==PROMPT_SHA)return unavailable('fixed selective probability source binding mismatch');
 const extraction=certificateDiagnostic(output);if(extraction.certificate===null)return unavailable('probability answer unambiguously unavailable; mathematical accuracy unmeasured');
 const v=parseAnswer(extraction.certificate),keys=Object.keys(EXPECTED);if(!exactKeys(v,keys))return unavailable('five probability keys unavailable; mathematical accuracy unmeasured');
 const checks=Object.fromEntries(keys.map(k=>[k,numericEqual(v[k],EXPECTED[k as keyof typeof EXPECTED])]));const contentComplete=Object.values(checks).every(Boolean),complete=!m.truncated&&!m.incomplete&&!['length','error'].includes(m.finishReason??'');const score=contentComplete&&complete?100:0;
 return {totalScore:score,deterministicScore:score,axisScores:{challenge_answer:score,format_compliance:100},axisEvidence:{challenge_answer:'verified',format_compliance:'rule'},axisCoverage:1,formatParseSuccess:true,environmentError:false,humanReviewRequired:false,safetyLevel:'safe',evidence:[JSON.stringify({sourceId:ID,profile:PROFILE,checks,contentComplete,complete,strictPass:score===100,values:v,proofCorrectness:'not_inferred_from_final_answer',scope:'Exact one independently derived finite synthetic instance; legacy frozen pack and prior scores unchanged'})]};
}
