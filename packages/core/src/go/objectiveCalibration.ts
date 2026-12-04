import type { GoDecisionEvidence } from './decisionScoring.js';
import { regradeGoDecisionEvidence } from './decisionScoring.js';
import { goEvidenceHash,kataGoValueForPlayer } from './katagoProtocol.js';

// Development tolerances, frozen before this version's replay. They are not a point-to-score curve.
export const GO_OBJECTIVE_CALIBRATION_POLICY=Object.freeze({
  version:'go-objective-calibration-v1',primaryObjective:'win_probability',
  auxiliaryObjective:'reference_relative_score_lead',pointDriftTolerance:1,
  negativeReferenceTolerancePoints:.5,materialPointDifference:2,
  pointScoreCurve:null,referenceOptimalityValidated:false,
} as const);
export type GoMarginCheck='budget'|'repeat'|'budget-and-repeat';
export interface GoMarginSample {
  visits:number;referenceMove:string;candidateMove:string;referenceScoreLead:number;candidateScoreLead:number;
}

/** Pure assessment of already verified, player-normalized estimates; callers must verify scope and distinct requests. */
export function assessGoReferenceMargin(samples:readonly GoMarginSample[],requiredChecks:GoMarginCheck){
  if(!['budget','repeat','budget-and-repeat'].includes(requiredChecks))throw Error('Invalid margin confirmation scope');
  for(const s of samples){
    if(!Number.isSafeInteger(s.visits)||s.visits<1||!Number.isFinite(s.referenceScoreLead)||!Number.isFinite(s.candidateScoreLead)
      ||!s.referenceMove||!s.candidateMove)throw Error('Invalid margin sample');
    if(s.referenceMove===s.candidateMove&&s.referenceScoreLead!==s.candidateScoreLead)throw Error('Same action must reuse one estimate');
  }
  const policy=GO_OBJECTIVE_CALIBRATION_POLICY,visits=[...new Set(samples.map(s=>s.visits))].sort((a,b)=>a-b),
    final=samples.filter(s=>s.visits===visits.at(-1)),sameAction=samples.length>0&&samples.every(s=>s.referenceMove===s.candidateMove);
  const mean=(values:number[])=>values.length?values.reduce((a,b)=>a+b,0)/values.length:null;
  const spread=(values:number[])=>values.length?Math.max(...values)-Math.min(...values):null;
  const losses=samples.map(s=>s.referenceScoreLead-s.candidateScoreLead),signedLossPoints=mean(final.map(s=>s.referenceScoreLead-s.candidateScoreLead));
  const budgetChecked=visits.length>=2,repeatChecked=final.length>=2,reasons:string[]=[];
  if(!samples.length)reasons.push('MARGIN_ESTIMATES_MISSING');
  if(new Set(samples.map(s=>s.referenceMove)).size>1||new Set(samples.map(s=>s.candidateMove)).size>1)reasons.push('COMPARISON_ACTION_CHANGED');
  if(samples.length&&!sameAction){
    if(requiredChecks!=='repeat'&&!budgetChecked)reasons.push('MARGIN_BUDGET_CONFIRMATION_MISSING');
    if(requiredChecks!=='budget'&&!repeatChecked)reasons.push('MARGIN_REPEAT_CONFIRMATION_MISSING');
    if(spread(samples.map(s=>s.referenceScoreLead))! > policy.pointDriftTolerance)reasons.push('REFERENCE_MARGIN_UNSTABLE');
    if(spread(samples.map(s=>s.candidateScoreLead))! > policy.pointDriftTolerance)reasons.push('CANDIDATE_MARGIN_UNSTABLE');
    if(spread(losses)! > policy.pointDriftTolerance)reasons.push('PAIRED_MARGIN_UNSTABLE');
    // Do not turn a better-than-reference candidate into a zero-loss success.
    if(losses.some(loss=>loss< -policy.negativeReferenceTolerancePoints))reasons.push('MARGIN_REFERENCE_OUTPERFORMED');
  }
  const status=reasons.length?'unmeasured':'estimable';
  return {objective:policy.auxiliaryObjective,status,score:null,requiredChecks,sampleCount:samples.length,visits,
    sameAction,budgetChecked,repeatChecked,signedLossPoints,
    lossPoints:status==='estimable'?Math.max(0,signedLossPoints!):null,
    materialDifference:status==='estimable'?signedLossPoints!>=policy.materialPointDifference:null,
    observedDrift:{referencePoints:spread(samples.map(s=>s.referenceScoreLead)),candidatePoints:spread(samples.map(s=>s.candidateScoreLead)),pairedLossPoints:spread(losses)},
    reasons,referenceOptimalityValidated:false,qualificationGranted:false,pointEstimateIsGold:false};
}

/** A separate calibration receipt. The historical grader and contract remain the primary score. */
export function goDecisionObjectiveCalibration(evidence:GoDecisionEvidence){
  const e=regradeGoDecisionEvidence(evidence),samples:GoMarginSample[]=e.rounds.flatMap(r=>{
    if(!r.reference||!r.candidate)return [];
    return [{visits:r.visits,referenceMove:r.referenceMove!,candidateMove:e.grade.parsed!.move,
      referenceScoreLead:kataGoValueForPlayer(r.reference.response,e.grade.player).scoreLead,
      candidateScoreLead:kataGoValueForPlayer(r.candidate.response,e.grade.player).scoreLead}];
  });
  // A failed request invalidates a partial comparison, even if one earlier pair succeeded.
  const margin=assessGoReferenceMargin(e.failureCode?[]:samples,'budget');
  const content={schemaVersion:1,purpose:'go-decision-objective-calibration',policy:GO_OBJECTIVE_CALIBRATION_POLICY,
    decisionEvidenceHash:e.evidenceHash,contractHash:e.contractHash,player:e.grade.player,
    winProbability:{objective:'win_probability',graderVersion:e.graderVersion,policyVersion:e.policyVersion,
      status:e.grade.status,score:e.grade.score,lossPp:e.grade.lossPp??null,errors:e.grade.errors},
    referenceMargin:margin,qualificationGranted:false,formalRankingReady:false,scoringPolicyChanged:false};
  return {...content,calibrationHash:goEvidenceHash(content)};
}
