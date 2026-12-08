export interface RunOverview {
  id: string;
  name: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  groupName: string | null;
  parentRunId: string | null;
  modelConfig: { name: string; provider: string };
  summary: {
    averageScore?: number | null;
    totalScenarios?: number;
    completedScenarios?: number;
    safetyRedLineCount?: number;
    avgTokensPerSecond?: number | null;
  };
}
