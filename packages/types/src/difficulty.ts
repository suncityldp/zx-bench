export type DifficultyDisposition='main_retain'|'regression_sentinel'|'replace_candidate'|'repair_grader'|'investigate';
/** Screening evidence is separate from authored difficulty and scoring weights. */
export interface SourceDifficultyProfile {
  sourceId:string;dimension:string;familyId:string;instanceIds:string[];scenarioHashes:Record<string,string>;
  authoredDifficulty:string;scoringWeightPolicy:'unchanged-authored-difficulty';empiricalDifficulty:null;
  observed:{configurations:number;independentModelFamilies:null;meanScore:number;scoreStdPopulation:number;
    minScore:number;maxScore:number;fullScoreCount:number;fullScoreRate:number;fullSuccessRate:null;
    effectiveMeasuredDenominator:null;evidenceStatus:string;protocolIdentity:string;
    observations:Array<{runId:string;score:number;instances:number}>};
  review:{screen:'priority150'|'singleLoss35'|'not_selected';disposition:DifficultyDisposition;reason:string;
    nextAction:string;decisionStatus:'proposal_requires_qualification';executionAuthorization:'none';
    subject:string;promptExcerpt:string;graders:string[];basis:string};
}
export interface DifficultyProfileCatalog {
  schemaVersion:1;version:string;catalogSha256:string;releaseId:string;contractRevision?:string;partitionHash:string;
  sourceEvidence:Record<string,string>;profileHash:string;
  summary:{sourceQuestions:number;executionInstances:number;knownFamilies:number;priorityReview:number;singleLossReview:number;
    allConfigurationsFull:number;selectedDispositions:Partial<Record<DifficultyDisposition,number>>};
  limitations:string[];profiles:SourceDifficultyProfile[];
  familyDecisions:Array<{familyId:string;sourceIds:string[];instanceIds:string[];proposals:DifficultyDisposition[];
    disposition:'joint_review_required'|'retain_current';releaseAction:'none_until_family_qualification'}>;
}
