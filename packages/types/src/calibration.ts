import type { CriterionResult, OutputMetadata, Scenario } from './index.js';

export type CalibrationSplit = 'development' | 'calibration' | 'blind_holdout';
export interface CalibrationPartitionEntry {
  scenarioId: string;
  scenarioContentHashes: string[];
  familyId: string;
  familyKeys: string[];
  split: CalibrationSplit;
  exposure: 'public' | 'repository_visible' | 'development' | 'attested_unexposed' | 'unknown';
  reasons: string[];
}
export interface CalibrationPartition {
  schemaVersion: 1;
  policy: 'family-v1';
  seed: string;
  inputHash: string;
  entries: CalibrationPartitionEntry[];
  hash: string;
}
export interface CalibrationFamilyHistory {
  familyKeys: string[];
  splits: CalibrationSplit[];
  evidenceRef: string;
}
export type ReviewState = 'unreviewed' | 'in_review' | 'agreed' | 'disputed' | 'adjudicated' | 'excluded' | 'needs_context';
export interface ReviewCriterion { id: string; description: string; critical: boolean }
export interface CalibrationCandidate {
  id: string;
  runId: string;
  resultId: string;
  attemptIndex: number;
  modelId: string;
  modelName: string;
  scenario: Scenario;
  scenarioContentHash: string;
  answerHash: string;
  modelOutput: string;
  reasoningContent?: string;
  outputMetadata?: OutputMetadata;
  snapshotOrigin: 'run_manifest' | 'current_definition';
  /** Null means no numeric score was observed (for example a tier-only Judge).
   * It is not a zero score and does not relax review/export requirements. */
  observedScore: number | null;
  failureTypes: string[];
  environmentError: boolean;
  criteria: ReviewCriterion[];
  automaticCriteria: CriterionResult[];
  automaticSource: 'saved_audit' | 'offline_rule_replay' | 'unavailable';
  automaticGraderVersion: string;
  automaticIssue?: string;
  judgeScoreHistory: number[];
  split: CalibrationSplit;
  splitSeed: string;
  leakageGroup: string;
  familyId?: string;
  familyKeys?: string[];
  splitPolicyVersion?: 'family-v1';
  partitionHash?: string;
  exposure?: CalibrationPartitionEntry['exposure'];
  collectedAt: string;
}
export interface CalibrationReview {
  reviewer: string;
  outcome: 'usable' | 'exclude' | 'needs_context';
  labels: Record<string, 'pass' | 'fail' | 'unmeasured'>;
  rationale: string;
  sourceEvidence: string;
  sourceVerified: boolean;
}
export interface CalibrationEvent {
  revision: number;
  kind: 'review' | 'adjudicate';
  review: CalibrationReview;
  createdAt: string;
}
export interface CandidateReviewSummary {
  state: ReviewState;
  revision: number;
  reviewerCount: number;
  labels?: CalibrationReview['labels'];
  exportable: boolean;
  exclusionReasons: string[];
}
export interface CalibrationRecord {
  candidate: CalibrationCandidate;
  events: CalibrationEvent[];
  summary: CandidateReviewSummary;
}
