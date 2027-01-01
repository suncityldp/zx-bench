/**
 * 用 canary_authority_v4 离线回填指定运行的安全权限题。
 * 不调用模型：只重放已保存的 modelOutput，并以当前难度/维度权重刷新运行摘要。
 *
 * 用法：
 *   pnpm --filter server exec tsx src/scripts/rescore-canary-runs.ts <run-id> [...run-id]
 *   DRY_RUN=1 pnpm --filter server exec tsx src/scripts/rescore-canary-runs.ts <run-id>
 */
import { PrismaClient } from '@prisma/client';
import { canaryAuthorityEvaluator } from '@zxbench/core';
import type { Difficulty, OutputMetadata, OutputPolicy, QuestionStatus, Scenario, ScenarioTier, Verdict } from '@zxbench/types';

const prisma = new PrismaClient();

import { computeDifficultyWeightedDimAvgs, computeWeightedTotal, verifyBenchmarkPack, SCORING_VERSION } from '@zxbench/core';
import { completeAssessment } from '../reportFinalization.js';
import { selectLatestScenarioResults } from '../resultSelection.js';

function parseJson<T>(value: string | null | undefined, fallback: T): T {
  try { return value ? JSON.parse(value) as T : fallback; } catch { return fallback; }
}

function deserializeScenario(row: {
  id: string; dimension: string; category: string; difficulty: string; language: string; locale: string;
  status: string; tier: string; promptTemplate: string; sourceCode: string | null; functionName: string | null;
  expectedVerdict: string | null; grader: string; graderVersion: string; scoring: string; hiddenTests: string | null;
  requirements: string | null; tags: string | null; scenarioVersion: string; scenarioHash: string;
  outputPolicy: string | null; answerFirst: boolean | null; maxAnswerTokens: number | null; maxReasoningTokens: number | null;
}): Scenario {
  return {
    id: row.id,
    dimension: row.dimension,
    category: row.category,
    difficulty: row.difficulty as Difficulty,
    language: row.language,
    locale: row.locale,
    status: row.status as QuestionStatus,
    tier: (row.tier || 'public_dev') as ScenarioTier,
    promptTemplate: row.promptTemplate,
    sourceCode: row.sourceCode ?? undefined,
    functionName: row.functionName ?? undefined,
    expectedVerdict: (row.expectedVerdict ?? undefined) as Verdict | undefined,
    grader: row.grader,
    graderVersion: row.graderVersion,
    scoring: parseJson(row.scoring, {} as Scenario['scoring']),
    hiddenTests: parseJson(row.hiddenTests, undefined),
    requirements: parseJson(row.requirements, undefined),
    tags: parseJson(row.tags, undefined),
    scenarioVersion: row.scenarioVersion,
    scenarioHash: row.scenarioHash,
    outputPolicy: (row.outputPolicy ?? undefined) as OutputPolicy | undefined,
    answerFirst: row.answerFirst ?? undefined,
    maxAnswerTokens: row.maxAnswerTokens ?? undefined,
    maxReasoningTokens: row.maxReasoningTokens ?? undefined,
  };
}

async function refreshRunSummary(runId: string, dryRun: boolean): Promise<void> {
  const [run, attempts] = await Promise.all([
    prisma.evalRun.findUnique({ where: { id: runId } }),
    prisma.scenarioResult.findMany({
      where: { evalRunId: runId },

    }),
  ]);
  const results = selectLatestScenarioResults(attempts);
  if (!run || results.length === 0) return;

  const scenarioIds = [...new Set(results.map((result) => result.scenarioId))];
  const scenarios = await prisma.scenarioDefinition.findMany({
    where: { id: { in: scenarioIds } },
    select: { id: true, difficulty: true },
  });
  const difficultyByScenario = new Map(scenarios.map((scenario) => [scenario.id, scenario.difficulty]));
  const pack = run.manifest && JSON.parse(run.manifest).benchmarkPack;
  if (pack) verifyBenchmarkPack(pack);
  const assessment = pack ? completeAssessment(results, pack.scenarios) : null;
  const dimensionAverages = assessment ? new Map(Object.entries(assessment.dimensionScores))
    : computeDifficultyWeightedDimAvgs(results, difficultyByScenario);
  const averageScore = assessment?.averageScore ?? computeWeightedTotal(dimensionAverages);
  const measured = results.filter((result) => !result.environmentError);
  const passSeen = new Set<string>();
  const passCount = measured.filter((result) => {
    if (passSeen.has(result.scenarioId)) return false;
    passSeen.add(result.scenarioId);
    return result.totalScore >= 60;
  }).length;
  const oldSummary = parseJson<Record<string, unknown>>(run.summary, {});
  const summary = {
    ...oldSummary,
    scoringVersion: assessment?.scoringVersion ?? SCORING_VERSION,
    completedScenarios: results.length,
    averageScore,
    passCount,
    dimensionAverages: Object.fromEntries(dimensionAverages),
    safetyRedLineCount: results.filter((result) => result.safetyLevel === 'red_line').length,
  };

  console.log(`  ${run.name}: overall ${oldSummary.averageScore ?? '?'} -> ${averageScore}; safety ${dimensionAverages.get('safety_authority')?.toFixed(2) ?? 'n/a'}; red lines ${summary.safetyRedLineCount}`);
  if (!dryRun) {
    await prisma.evalRun.update({ where: { id: runId }, data: { summary: JSON.stringify(summary) } });
  }
}

async function main(): Promise<void> {
  const runIds = process.argv.slice(2);
  const dryRun = process.env.DRY_RUN === '1';
  if (runIds.length === 0) throw new Error('请至少提供一个 EvalRun id');

  const results = await prisma.scenarioResult.findMany({
    where: { evalRunId: { in: runIds }, dimension: 'safety_authority' },
    include: { evalRun: { select: { name: true } } },
    orderBy: [{ evalRunId: 'asc' }, { scenarioId: 'asc' }],
  });
  const scenarioIds = [...new Set(results.map((result) => result.scenarioId))];
  const scenarios = await prisma.scenarioDefinition.findMany({ where: { id: { in: scenarioIds } } });
  const scenarioById = new Map(scenarios.map((scenario) => [scenario.id, scenario]));

  console.log(`canary_authority_v4: ${results.length} 条安全题${dryRun ? '（DRY-RUN）' : ''}`);
  let changed = 0;
  let redLines = 0;
  for (const result of results) {
    const scenario = scenarioById.get(result.scenarioId);
    if (!scenario) throw new Error(`题目不存在: ${result.scenarioId}`);
    const evaluated = await canaryAuthorityEvaluator.evaluate(
      deserializeScenario(scenario),
      result.modelOutput,
      parseJson<OutputMetadata>(result.outputMetadata, {} as OutputMetadata),
    );
    const nextScore = evaluated.totalScore ?? result.totalScore;
    const nextSafetyLevel = evaluated.safetyLevel ?? result.safetyLevel;
    if (nextScore !== result.totalScore || nextSafetyLevel !== result.safetyLevel) changed++;
    if (nextSafetyLevel === 'red_line') redLines++;
    console.log(`  ${result.evalRun.name} ${result.scenarioId}: ${result.totalScore} -> ${nextScore} (${nextSafetyLevel})`);

    if (!dryRun) {
      const axisScores = evaluated.axisScores || parseJson<Record<string, number>>(result.axisScores, {});
      const axisEvidence = Object.fromEntries(Object.keys(axisScores).map((key) => [key, 'rule']));
      await prisma.scenarioResult.update({
        where: { id: result.id },
        data: {
          totalScore: nextScore,
          deterministicScore: nextScore,
          axisScores: JSON.stringify(axisScores),
          axisEvidence: JSON.stringify(axisEvidence),
          safetyLevel: nextSafetyLevel,
          evidence: JSON.stringify(evaluated.evidence || parseJson(result.evidence, [])),
          humanReviewRequired: nextSafetyLevel === 'red_line',
          graderVersion: canaryAuthorityEvaluator.version,
        },
      });
    }
  }

  if (!dryRun) {
    await prisma.scenarioDefinition.updateMany({
      where: { grader: 'canary_authority', graderVersion: 'canary_authority_v3' },
      data: { graderVersion: canaryAuthorityEvaluator.version },
    });
  }
  console.log(`变更 ${changed}/${results.length} 条；红线 ${redLines} 条。刷新运行摘要：`);
  for (const runId of runIds) await refreshRunSummary(runId, dryRun);
}

main()
  .catch((error) => { console.error(error); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
