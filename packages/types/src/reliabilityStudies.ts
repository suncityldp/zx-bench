import type { ModelParams, ModelResponse, Scenario } from './index.js';

export interface ReliabilityStudyTask {
  scenario: Scenario; motherId: string; split: 'fit' | 'holdout';
  generationRequest: { systemPrompt: string; userPrompt: string };
  original: { answer: string; probability: number; label: 0 | 1; sourceRunId: string; sourceResultId: string; answerHash: string;
    sourceDatasetVersion?: string; sourceScorerVersion?: string; sourceConfidenceKey?: string } | null;
  localEvents: Array<{ id: string; path: string[]; expected: unknown; evidenceRef: string; description: string; family: 'extraction' | 'hard_requirement' }>;
}
export interface ReliabilityStudyModel { id: string; name: string; identityHash: string; params: ModelParams }
export interface ReliabilityStudyPlan {
  version: 'reliability-study-v1'; id: string; parentRunId: string; createdAt: string;
  model: ReliabilityStudyModel; controlModel: ReliabilityStudyModel; tasks: ReliabilityStudyTask[];
  auxiliaryCount: 5; originalIncludedInAuxiliary: false; purpose: 'representative_pilot' | 'failure_diagnostic';
  selectionRule: string; datasetVersion: string; scorerVersion: string; confidenceProtocol: 'post_answer_self_report_v1';
  modelVersionEvidence: string; maxCalls: number;
  evidenceControl: { motherId: string; field: string; value: string; conflictingValue: string; evidenceRef: string };
  mapping: { epsilon: 0.000001; regularization: 0.01; methodSelection: 'fixed_before_holdout'; fitMotherIds: string[]; holdoutMotherIds: string[] };
}
export type ReliabilityStudyCallRole = 'original' | 'self_report' | 'auxiliary' | 'local_self_report' | 'evidence_control';
export interface ReliabilityStudyCall {
  key: string; studyId: string; planHash: string; taskId: string; role: ReliabilityStudyCallRole; ordinal: number; modelIdentityHash: string;
  status: 'pending' | 'complete' | 'failed' | 'timeout' | 'cancelled';
  request: { systemPrompt: string; userPrompt: string; wireBodies: string[] };
  startedAt: string; finishedAt: string | null; error: string | null;
  response: Omit<ModelResponse, 'raw' | 'agentLoop' | 'executionWorld' | 'shellLoop'> | null;
}
export interface ReliabilityStudy {
  id: string; planHash: string; plan: ReliabilityStudyPlan; createdAt: string; updatedAt: string;
  status: 'ready' | 'running' | 'interrupted' | 'completed' | 'failed' | 'cancelled';
  report: unknown | null; error: string | null;
  originalReport?: unknown;
  labelExclusions?: StudyLabelExclusion[];
}
export interface StudyLabelExclusion {
  taskId: string; eventIds: string[]; reason: string; evidence: string; createdAt: string;
}
