/** Read-only development evidence. These types do not authorize product execution. */
export type OfficeDecision = 'pass' | 'fail' | 'review_required' | 'unmeasured' | 'invalid_measurement';
export interface OfficeEvidence {
  id: string; name: string; sha256: string; locator: string; bytes: number;
  downloadUrl?: string;
  integrity?: 'changed'; actualSha256?: string;
}
export interface OfficeRequirement {
  id: string; description: string; kind: string; decision: OfficeDecision;
  automatedDecision: OfficeDecision; reviewDecision?: OfficeDecision;
  recordedDecision?: OfficeDecision;
  summary: string; scope: string; issueIds: string[]; evidence: OfficeEvidence[];
}
export interface OfficeRun {
  id: string; caseId: string; product: string; attempt: string; mode: 'development';
  firstAcceptance: OfficeDecision; currentAutomatedAcceptance: OfficeDecision;
  acceptance: OfficeDecision; business: OfficeDecision;
  reviewedAt: string; reviewer: string; artifact: OfficeEvidence;
  recordedAcceptance?: OfficeDecision; recordedEvaluation?: OfficeEvidence;
  evidenceChanges?: OfficeEvidence[];
  requirements: OfficeRequirement[]; notExercised: string[];
  cost: { observedIntervalSeconds: number | null; operatorInterventions: number | null;
    humanActiveSeconds: null; productCost: null };
}
export interface OfficeIssue {
  id: string; category: string; status: string; scope: string; observed: string;
  expected: string; hypothesis: string; alternatives: string[]; unknowns: string[];
  repairStatus: string; nextAction: string; evidence: OfficeEvidence[];
}
export interface OfficeReportSummary {
  id: string; title: string; createdAt: string; sourceSha256: string;
  counts: { completed: number; cases: number; byProduct: Record<string, number>; formal: 0 };
}
export interface OfficeReport extends OfficeReportSummary {
  runs: OfficeRun[]; issues: OfficeIssue[];
  gates: { id: string; status: string; action: string }[];
  limitations: string[]; state: string; formalEligible: false;
  evidenceIntegrity: 'verified' | 'review-evidence-changed'; evidenceTruth: 'operator-attestations';
}

export interface OfficeWorkflowCatalog {
  cases: {id:string;title:string;contract:string}[];
  products: {id:string;title:string}[];
  environments: {id:string;title:string;observedAt:string;currentGuestVerified:false;formalReady:false}[];
  mode:'development'; provenance:'operator-attested'|'offline-qa'; execution:'manual-client-handoff'; formalEligible:false;
}
export interface OfficeWorkflowRun {
  id:string;caseId:string;product:string;environmentId:string;
  status:'preparing'|'prepared'|'preparation_failed'|'running'|'sealing'|'collection_failed'|'evaluation_failed'|'evaluated'|'abandoned';
  createdAt:string;updatedAt:string;revision:number;provenance:'operator-attested'|'offline-qa'|'file-executor';
  files:{name:string;bytes:number;sha256:string;downloadUrl?:string|null}[];
  events:{sequence:number;event:string;observedAt:string;detail:string}[];
  packetUrl:string|null;packetSha256?:string;receiptSha256?:string;evaluationSha256?:string;
  productExecutionVerified:false;productInputProtection:'unmeasured';formalEligible:false;recordingGap:boolean;
  inputFileComparison?:{state:'incomplete'|'unchanged'|'changed'|'different_input_material';
    actualClientSelectionVerified:false;selectionBasis:string;scope:string;
    files:{name:string;expectedSha256:string;beforeSha256:string|null;afterSha256:string|null;
      beforeMatchesMaterial:boolean|null;unchanged:boolean|null}[]}|null;
  failure?:string;observation?:string;
  evaluation?:{overallAcceptance:OfficeDecision;independentReviewPending:true;
    requirements:{id:string;description?:string;kind:string;decision:OfficeDecision}[]};
  reviewEvidence:{id:string;name:string;bytes:number;sha256:string;downloadUrl:string}[];
  nativeInspections?:{id:string;name:string;artifactSha256:string;state:string;nativeOpened:boolean;editableObserved:boolean|null;
    pages:number|null;evidenceIds:string[];sourceUnchanged?:boolean;observedAt?:string;observationSha256?:string;
    error:{errorClass:string;error:string}|null}[];
  reviewBinding:{receiptSha256:string|null;evaluationSha256:string|null;artifactSha256:string|null};
  reviewSummary:OfficeWorkflowReview|null;
  acceptanceSummary?:{decision:'pass'|'fail'|'review_required';formalEligible:false;scope:string;
    requirements:{requirementId:string;decision:OfficeDecision;basis:'operator-review'|'first-machine-evaluation';reviewId:string|null}[];
    failedRequirementIds:string[];pendingRequirementIds:string[];reusedMachineRequirementIds:string[]}|null;
  reviewHistory:(OfficeWorkflowReview&{sha256:string})[];
}
export interface OfficeWorkflowReviewRequirement {
  requirementId:string;decision:'pass'|'fail'|'review_required'|'unmeasured';
  method:'artifact-inspection'|'native-application'|'input-protection-observation';
  summary:string;scope:string;evidenceIds:string[];reviewId?:string;
  issue?:{category:'product'|'execution-environment'|'adapter'|'scorer'|'task-library'|'undetermined';
    status:'observed'|'supported'|'confirmed'|'unresolved';observed:string;expected:string;hypothesis:string;
    alternatives:string[];unknowns:string[];nextAction:string;repairStatus:string;
    confirmation?:{observation:string;evidenceIds:string[]}};
}
export interface OfficeWorkflowReview {
  id:string;runId:string;caseId:string;product:string;provenance:'operator-attested'|'offline-qa'|'file-executor';
  previousReviewId:string|null;createdAt:string;reviewer:string;
  reviewerIdentityVerified:false;independenceVerified:false;formalEligible:false;
  receiptSha256:string;evaluationSha256:string;artifactSha256:string;
  requirements:OfficeWorkflowReviewRequirement[];amendedRequirementIds:string[];unreviewedRequirementIds:string[];
  totalRequirements:number;decision:'pass'|'fail'|'review_required';automatedDisagreements:string[];scope:string;
  evidenceBindings:{id:string;name:string;sha256:string;bytes:number}[];
}
