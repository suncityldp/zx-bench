import {createHash} from 'node:crypto';
import type {DifficultyProfileCatalog,Scenario} from '@zxbench/types';

/** Fails closed on bank drift, partial source coverage or fabricated calibration. No score mutation. */
export function validateDifficultyProfiles(data:DifficultyProfileCatalog,bank:Scenario[],catalogBytes:string) {
  const sources=new Map<string,Scenario[]>();for(const s of bank){const id=s.benchmarkSource?.id??s.id;sources.set(id,[...(sources.get(id)??[]),s]);}
  const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
  if(data.schemaVersion!==1||data.catalogSha256!==hash(catalogBytes)||data.profileHash!==hash(JSON.stringify(data.profiles)))throw Error('DIFFICULTY_PROFILE_INTEGRITY');
  if(data.profiles.length!==sources.size||new Set(data.profiles.map(p=>p.sourceId)).size!==sources.size)throw Error('DIFFICULTY_SOURCE_COVERAGE');
  const dispositions=new Set(['main_retain','regression_sentinel','replace_candidate','repair_grader','investigate']);
  for(const p of data.profiles){
    const tasks=sources.get(p.sourceId);
    if(!tasks||new Set(p.instanceIds).size!==tasks.length||p.instanceIds.length!==tasks.length||tasks.some(s=>!p.instanceIds.includes(s.id)||p.scenarioHashes[s.id]!==s.scenarioHash))throw Error('DIFFICULTY_INSTANCE_DRIFT');
    if(!p.familyId||p.scoringWeightPolicy!=='unchanged-authored-difficulty'||p.empiricalDifficulty!==null||p.observed.fullSuccessRate!==null||p.observed.effectiveMeasuredDenominator!==null||p.observed.independentModelFamilies!==null)throw Error('DIFFICULTY_UNSUPPORTED_CALIBRATION');
    if(!dispositions.has(p.review.disposition)||!p.review.reason.trim()||!p.review.nextAction.trim()||p.review.executionAuthorization!=='none'||p.review.decisionStatus!=='proposal_requires_qualification')throw Error('DIFFICULTY_REVIEW_INVALID');
    if(p.observed.observations.length!==p.observed.configurations||new Set(p.observed.observations.map(o=>o.runId)).size!==p.observed.configurations)throw Error('DIFFICULTY_OBSERVATION_DUPLICATE');
    const scores=p.observed.observations.map(o=>o.score),full=scores.filter(n=>Math.abs(n-100)<1e-6).length;
    if(!scores.length||scores.some(n=>!Number.isFinite(n)||n<0||n>100)||full!==p.observed.fullScoreCount||Math.abs(full/scores.length-p.observed.fullScoreRate)>1e-7||Math.abs(scores.reduce((n,s)=>n+s,0)/scores.length-p.observed.meanScore)>1e-4)throw Error('DIFFICULTY_STATISTIC_DRIFT');
  }
  const families=new Map(data.familyDecisions.map(f=>[f.familyId,f]));
  if(families.size!==data.familyDecisions.length)throw Error('DIFFICULTY_FAMILY_DUPLICATE');
  for(const p of data.profiles){const f=families.get(p.familyId);if(!f?.sourceIds.includes(p.sourceId)||f.releaseAction!=='none_until_family_qualification'||p.instanceIds.some(id=>!f.instanceIds.includes(id)))throw Error('DIFFICULTY_FAMILY_INCOMPLETE');}
  const s=data.summary;if(s.sourceQuestions!==sources.size||s.executionInstances!==bank.length||s.knownFamilies!==families.size||s.priorityReview!==data.profiles.filter(p=>p.review.screen==='priority150').length||s.singleLossReview!==data.profiles.filter(p=>p.review.screen==='singleLoss35').length)throw Error('DIFFICULTY_SUMMARY_DRIFT');
  return data;
}
