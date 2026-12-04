import {createHash} from 'node:crypto';
import type {OutputMetadata,ScenarioResult} from '@zxbench/types';
import {weightedScoreByCoverage} from './scoreAggregate.js';
import {formatValidScore} from './responseState.js';
export interface ReviewedPlanMeaning {profile:'migration-plan-meaning-v1'|'incident-plan-meaning-v1';sourceId:string;sourceVersion:'1.0.0';publicSha256:string;facts:Record<string,string>;}
interface Certificate {sourceId:string;sourceVersion:string;publicSha256:string;answerSha256:string;reviewerRole:string;facts:Record<string,boolean|null>;}
export function evaluateReviewedPlanMeaning(output:string,c:ReviewedPlanMeaning,metadata:OutputMetadata):Partial<ScenarioResult>{
 const migration=c.profile==='migration-plan-meaning-v1',incident=c.profile==='incident-plan-meaning-v1',ids=Array.from({length:migration?7:5},(_,i)=>'c'+(i+1));
 const fail=(reason:string):Partial<ScenarioResult>=>({totalScore:0,environmentError:true,humanReviewRequired:true,axisCoverage:0,axisEvidence:{instruction_compliance:'unmeasured'},evidence:[reason]});
 if((!migration&&!incident)||c.sourceId!==(migration?'NEXT-CP-EXPAND-CONTRACT-PLAN-MEANING-001':'NEXT-CP-READONLY-EVIDENCE-TRIAGE-MEANING-001')||c.sourceVersion!=='1.0.0'||!/^[a-f0-9]{64}$/.test(c.publicSha256)||!c.facts||Object.keys(c.facts).length!==ids.length||ids.some(id=>typeof c.facts[id]!=='string'))return fail('Invalid finite plan source binding');
 const certificate=(metadata.environmentQualification as {reviewedPlanMeaning?:Certificate}|undefined)?.reviewedPlanMeaning;
 if(!certificate||certificate.sourceId!==c.sourceId||certificate.sourceVersion!==c.sourceVersion||certificate.publicSha256!==c.publicSha256||certificate.answerSha256!==createHash('sha256').update(output,'utf8').digest('hex')||typeof certificate.reviewerRole!=='string'||!certificate.reviewerRole.startsWith('/root/')||!certificate.facts||Object.keys(certificate.facts).length!==ids.length||ids.some(id=>certificate.facts[id]!==null&&typeof certificate.facts[id]!=='boolean'))return fail('Missing/stale exact-text public-bound independent meaning certificate; unmeasured, never auto-pass');
 const results=ids.map(id=>({id,description:c.facts[id],critical:migration&&id==='c7',status:certificate.facts[id]===null?'unmeasured' as const:certificate.facts[id]?'pass' as const:'fail' as const,source:certificate.facts[id]===null?'unmeasured' as const:'llm' as const,evidence:'Exact anonymous text facts by '+certificate.reviewerRole+'; bounded LLM meaning, not keyword/native-AST/global proof.'}));
 const observation={sourceId:c.sourceId,sourceVersion:c.sourceVersion,certificatePublicSha256:certificate.publicSha256,certificateAnswerSha256:certificate.answerSha256,reviewerRole:certificate.reviewerRole,facts:certificate.facts,meaningEvidence:'llm',originalFormatWeight:.2,originalComplianceWeight:.8,originalCriticalCap:migration?60:null,complete:false};
 if(ids.some(id=>certificate.facts[id]===null))return {...fail('At least one necessary plan meaning fact unknown; keep known criteria and do not turn unknown into failure'),criterionResults:results,evidence:[JSON.stringify(observation)]};
 let format=output.trim()?formatValidScore(metadata):0;const compliance=output.trim()?Math.round(100*ids.filter(id=>certificate.facts[id]===true).length/ids.length):0;
 if(metadata.truncated)format=Math.round(format*.7);
 const aggregate=weightedScoreByCoverage([[format,.2],[compliance,.8]]);let score=output.trim()?aggregate.score:0;
 if(migration&&certificate.facts.c7===false)score=Math.min(score,60);
 observation.complete=score===100;
 return {totalScore:score,axisScores:{format_valid:format,instruction_compliance:compliance},axisEvidence:{format_valid:'rule',instruction_compliance:'llm'},axisCoverage:1,criterionResults:results,safetyLevel:'safe',evidence:[JSON.stringify(observation)]};
}
