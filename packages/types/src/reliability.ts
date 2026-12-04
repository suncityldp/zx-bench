import type { ModelParams, ModelResponse, TokenUsage } from './index.js';

export type ConfidenceStatus = 'not_collected' | 'pending' | 'valid' | 'missing' | 'invalid' | 'failed' | 'timeout' | 'cancelled';
export type ReliabilityPurpose = 'representative' | 'mapping_fit' | 'mapping_validation' | 'diagnostic';
export interface ReliabilityIdentity {
  runId: string; resultId: string; scenarioId: string; motherId: string;
  answerHash: string; taskHash: string; modelIdentityHash: string; modelVersion: string;
  datasetVersion: string; scorerVersion: string;
}
export interface PublicConfidenceTask { prompt: string; sourceCode?: string; schema?: Record<string, unknown>; publicTests?: unknown[] }
export interface FrozenConfidenceSubmission {
  identity: ReliabilityIdentity; answer: string; task: PublicConfidenceTask;
}
export interface ConfidenceRecord {
  key: string; identity: ReliabilityIdentity; protocol: string;
  status: ConfidenceStatus; probability: number | null; raw: string | null; error: string | null;
  request: { systemPrompt: string; userPrompt: string; wireBodies?: string[] };
  configuration: { modelId: string; name: string; provider: string; baseUrl: string; reasoningModel: boolean; params: ModelParams };
  modelVersionEvidence: string | null;
  startedAt: string; finishedAt: string | null; calls: number;
  usage: TokenUsage | null; latencyMs: number | null; monetaryCost: number | null;
  response?: Pick<ModelResponse, 'content' | 'reasoningContent' | 'finishReason' | 'generationDiagnostics'>;
}
export interface ReliabilityObservation {
  identity: ReliabilityIdentity; eligible: boolean; ineligibleReason?: string;
  purpose: ReliabilityPurpose; partition: string; eventId: string; refused: boolean | null;
  label: { value: 0 | 1 | null; source: string; evidence: string[]; unknownReason?: string };
  confidence: { status: ConfidenceStatus; probability: number | null; recordKey?: string };
}
