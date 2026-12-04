import {createHash} from 'node:crypto';
import type {OutputMetadata,Scenario} from '@zxbench/types';

export interface ReviewedIf031Dynasty {
  profile:'if031-dynasty-meaning-v1';
  sourceId:'IF-CN-031'|'NEXT-IF-HISTORY-EXHIBIT-SENTENCE-001';
  sourceVersion:'3.1.2'|'1.0.0';
  publicSha256:string;
  criterionId:'c_repair_dynasties';
}

// Only this missing public criterion uses an external, exact-text meaning fact.
// This function binds evidence; it does not infer historical meaning from words.
export function reviewedIf031DynastyFact(scenario:Scenario,output:string,metadata:OutputMetadata,c:ReviewedIf031Dynasty):{passed:boolean|null;detail:string}{
  const unknown=(detail:string)=>({passed:null,detail});
  const publicSha=createHash('sha256').update(scenario.promptTemplate,'utf8').digest('hex');
  const fixed=c.sourceId==='IF-CN-031'?{version:'3.1.2',publicSha256:'c819b009409d7517f3c2787367918448a8989677febb8988f5b8659a09cf2a59'}:c.sourceId==='NEXT-IF-HISTORY-EXHIBIT-SENTENCE-001'?{version:'1.0.0',publicSha256:'4616c32711924c21674bf45cd8769c2db5ede1eba5c3db5771628e525c763911'}:null;
  if(!fixed||c.profile!=='if031-dynasty-meaning-v1'||scenario.id!==c.sourceId||c.sourceVersion!==fixed.version||scenario.scenarioVersion!==c.sourceVersion||c.criterionId!=='c_repair_dynasties'||publicSha!==fixed.publicSha256||c.publicSha256!==publicSha)return unknown('Invalid finite IF031 public/version binding');
  const certificate=(metadata.environmentQualification as {reviewedIf031Dynasty?:{sourceId:string;sourceVersion:string;publicSha256:string;answerSha256:string;reviewerRole:string;atLeastTwoDynastyNames:boolean|null}}|undefined)?.reviewedIf031Dynasty;
  if(!certificate||certificate.sourceId!==c.sourceId||certificate.sourceVersion!==c.sourceVersion||certificate.publicSha256!==publicSha||certificate.answerSha256!==createHash('sha256').update(output,'utf8').digest('hex')||typeof certificate.reviewerRole!=='string'||!certificate.reviewerRole.startsWith('/root/')||typeof certificate.atLeastTwoDynastyNames!=='boolean')return unknown('Missing/stale/unknown exact-text independent IF031 meaning certificate; unmeasured');
  return {passed:certificate.atLeastTwoDynastyNames,detail:'Exact anonymous text fact by '+certificate.reviewerRole+'; bounded LLM dynasty-reference meaning, not substring/native AST/global history proof.'};
}
