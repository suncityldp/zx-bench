export type OfficeAutomationPhase =
  | 'checking' | 'materials' | 'images' | 'importing' | 'verifying'
  | 'running' | 'pausing' | 'paused' | 'completed' | 'failed' | 'cancelled';

export interface OfficeAutomationJob {
  id: string;
  kind: 'prepare' | 'run';
  modelId?: string;
  modelName?: string;
  phase: OfficeAutomationPhase;
  message: string;
  received?: number;
  total?: number;
  caseId?: string;
  measured: number;
  delivered: number;
  score?: number;
  createdAt: string;
  updatedAt: string;
}

export interface OfficeAutomationState {
  ready: boolean;
  active: OfficeAutomationJob | null;
  recent: OfficeAutomationJob[];
}

export type OfficeAutomationAction =
  | { action: 'prepare' }
  | { action: 'start'; modelId: string }
  | { action: 'pause' | 'resume'; id: string };
