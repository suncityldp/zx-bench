import type { GoDecisionEvidence } from './decisionScoring.js';
import { regradeGoDecisionEvidence } from './decisionScoring.js';
import { goEvidenceHash,kataGoValueForPlayer } from './katagoProtocol.js';

export const GO_VALUE_DIAGNOSTIC_POLICY={version:'go-value-diagnostics-v1',saturationPp:1,pointDifferenceFlag:2} as const;
/** Auxiliary estimates: they do not change the grader, declare point loss as gold, or grant qualification. */
export function goDecisionValueDiagnostics(evidence:GoDecisionEvidence){
  const e=regradeGoDecisionEvidence(evidence),policy=GO_VALUE_DIAGNOSTIC_POLICY;
  const rounds=e.rounds.map(round=>{
    const base={visits:round.visits,referenceMove:round.referenceMove??null,candidateMove:e.grade.parsed?.move??null};
    if(!round.reference||!round.candidate)return {...base,values:null};
    const reference=kataGoValueForPlayer(round.reference.response,e.grade.player),candidate=kataGoValueForPlayer(round.candidate.response,e.grade.player);
    return {...base,values:{referenceWinratePp:100*reference.winrate,candidateWinratePp:100*candidate.winrate,
      winrateLossPp:100*(reference.winrate-candidate.winrate),referenceScoreLead:reference.scoreLead,candidateScoreLead:candidate.scoreLead,
      scoreLeadLossPoints:reference.scoreLead-candidate.scoreLead,
      referenceWinrateSaturated:100*reference.winrate<=policy.saturationPp||100*reference.winrate>=100-policy.saturationPp}};
  });
  const final=rounds.at(-1)?.values??null,flags:string[]=[];
  if(final?.referenceWinrateSaturated)flags.push('SATURATED_REFERENCE_WINRATE');
  if(final&&e.grade.status==='measured'&&e.grade.score===100&&final.scoreLeadLossPoints>=policy.pointDifferenceFlag)
    flags.push('FULL_WINRATE_SCORE_WITH_POINT_DIFFERENCE');
  const content={schemaVersion:1,purpose:'auxiliary-engine-value-diagnostics',policy,decisionEvidenceHash:e.evidenceHash,
    contractHash:e.contractHash,player:e.grade.player,originalGrade:{status:e.grade.status,score:e.grade.score,lossPp:e.grade.lossPp??null},
    qualificationGranted:false,scoringPolicyChanged:false,pointEstimateIsGold:false,rounds,flags};
  return {...content,diagnosticHash:goEvidenceHash(content)};
}
