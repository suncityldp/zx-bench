import type { PrismaClient } from '@prisma/client';
import type { RunOverview } from '@zxbench/types';

export async function listRunOverviews(prisma: Pick<PrismaClient, 'evalRun'>): Promise<RunOverview[]> {
  const runs = await prisma.evalRun.findMany({
    orderBy: { createdAt: 'desc' },
    select: {
      id: true, name: true, status: true, createdAt: true, updatedAt: true,
      groupName: true, parentRunId: true, summary: true,
      modelConfig: { select: { name: true, provider: true } },
    },
  });
  return runs.map(run => ({
    ...run,
    createdAt: run.createdAt.toISOString(),
    updatedAt: run.updatedAt.toISOString(),
    summary: overviewSummary(run.summary),
  }));
}

function overviewSummary(raw: string | null): RunOverview['summary'] {
  let stored: RunOverview['summary'] | null;
  try { stored = raw ? JSON.parse(raw) : null; }
  catch { return {}; }
  const { averageScore, totalScenarios, completedScenarios, safetyRedLineCount, avgTokensPerSecond } = stored ?? {};
  return { averageScore, totalScenarios, completedScenarios, safetyRedLineCount, avgTokensPerSecond };
}
