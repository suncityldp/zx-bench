import {releaseQuality} from '../releaseQuality.js';
import {passesTaskThreshold,preflightPackImages} from '@zxbench/core';
import { claimPlannedGeneration } from '../generationLedger.js';
import {registerReferenceSuccessorRoutes} from '../referenceSuccessors.js';
import {selectReviewedTreePack,hasReviewedTreeRevision,assertReviewedTreeInactive,assertReviewedTreePausedCreation} from '../reviewedTreeIntake.js';
import {selectQualifiedNativePack,selectQualifiedJsonPack,selectedCloudModelParams,DEFAULT_EVALUATION_TIME_LIMIT_MS} from '@zxbench/core';
import { CANDIDATE_QUESTION_TIMEOUT_MS } from '@zxbench/types';
// ============================================================
// API 路由注册
// ============================================================

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import {createReportExport} from '../reportExport.js';
import {registerReviewedProgramReportRoutes} from '../reviewedProgramReport.js';
import {registerXingHistoricalCompletionReportRoutes} from '../xingHistoricalCompletionReport.js';
import {registerDevelopmentPilotDatasetRoutes} from '../developmentPilotDataset.js';
import {registerIterationDeliveryReportRoutes} from '../iterationDeliveryReport.js';
import {registerReusableCaseRoutes} from '../registeredCases.js';
import {registerReviewedExtractionAssessmentRoutes} from '../reviewedExtractionAssessment.js';
import {summarizeReportUsage} from '../reportUsage.js';
import {renderReportPdf} from '../reportPdf.js';
import {projectReportGroups} from '@zxbench/core';
import { computeRunSummaryStats, computePairedRunComparison, loadPsychometricsIndex, type ResultStatsRow, type RunSummaryStats } from '../reportStats.js';
import { getPublicHoldoutStatus, resolveRunHoldoutScenarios, computeRunContaminationReport, redactExportForRun, extractPrivateScenarioIds, loadAnchorPackV2 } from '../privateHoldout.js';
import { prisma } from '../index.js';
import { decodeScenario } from '../evaluationSnapshot.js';
import { computeRunTimeline } from '../runTimeline.js';
import { runJudgePipeline } from '../judgePipeline.js';
import { registerCalibrationRoutes } from '../calibration/routes.js';
import { registerReliabilityRoutes } from '../reliability.js';
import {registerDifficultyRoutes} from '../difficultyProfiles.js';
import { registerGoRoutes } from '../go/routes.js';
import { registerOfficeRoutes } from '../office/routes.js';
import { officeFileResults, type FileSuite } from '../office/file-results.js';
import { OfficeWorkflow } from '../office/workflow.js';
import { OFFICE_COMPOSITE_VERSION, OFFICE_COMPOSITE_SUITE, OFFICE_COMPOSITE_RELEASE, isCompatibleOfficeReleaseHash, officeAnchorBatch, officeComposite, officeProfile, projectAnchorScenarios } from '../officeComposite.js';
import { registerOfficeWorkflowRoutes } from '../office/workflow-routes.js';
import {registerGoCounterfactualRoutes} from '../go/counterfactualRoutes.js';
import { getCalibrationStore } from '../calibration/store.js';
import { intakeRuns } from '../calibration/intake.js';
import type { BenchmarkPack, RunManifest } from '@zxbench/types';
import { createBenchmarkPack, verifyBenchmarkPack, checkScenarioEligibility, runMultipleEvaluations, snapshotHash, computeVariantOverfitDiagnostics } from '@zxbench/core';
import { DOCKER_NOT_READY, isDockerInfrastructureFailure } from '@zxbench/core';
import { CANDIDATE_CONNECTION_REFUSED, isCandidateConnectionRefused, isCapturedCandidateRefusal, recoverableCandidateRefusalIds, hasRecordedCandidateRefusal } from '../candidateConnection.js';
import type { APIResponse, ModelConfig, EvalRunConfig, CreateEvalRunRequest, CreateBatchEvalRunRequest, CreateBatchEvalRunResponse, BatchProgressResponse, BatchRunStatus, BatchRunInfo, ScenarioTier, EvalProgress, DimensionProgress, QuestionLiveResult, EvalStage, OutputPolicy, OutputMetadata, Scenario, ScoringConfig, JudgeResult, ScenarioResult } from '@zxbench/types';
import { createHash } from 'node:crypto';
import { aggregateCandidateMetrics, generateId, generateRunId } from '@zxbench/utils';
import { orchestrateEvaluation, buildProgressiveHistory, progressiveMemberIds, generateManifest, callModel, runTieredJudge, runJudgeEnsemble, computeJudgeScore, extractCandidateCodeForDiff, applyReviewedVerdict, applyCliSemanticReview, detectFormatBlindspot, getJudgeWeights, mixDeterministicJudge, getEvaluator, scoreExactAnswerContent } from '@zxbench/core';
import { generateReport, generateCompareReport, analyzeRunQuality, referenceAnswerWarnings, partitionReferenceAnswerRuns } from '@zxbench/core';
import type { ReportUserPromptData, CompareReportUserPromptData } from '@zxbench/core';
import { normalizeDimension, SCORING_VERSION, computeWeightedTotal, computeDifficultyWeightedDimAvgs as computeDifficultyWeightedDimAvgsPure, buildDimAvgWeightLookups, validateScenario, classifyEngineeringFailure, createDimAvgExclusionStats, computeScorerVersionDrift } from '@zxbench/core';
import { buildExamPaper, paperSourceIdentity, paperSourceVersion } from '@zxbench/core';
import type { DimAvgExclusionStats } from '@zxbench/core';
import { broadcastProgress, getLatestProgress, clearProgressCache } from '../ws/index.js';
import { getExecutionLogPath } from '../logging.js';
import { registerRunDeletion } from './runDeletion.js';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { spawnSync } from 'node:child_process';
import { lookup as dnsLookup } from 'node:dns/promises';
import { URL } from 'node:url';
import { encryptApiKey,decryptApiKey,maskApiKey } from '../modelSecrets.js';
import { listRunOverviews } from '../runOverview.js';
import { selectLatestResultsByKey, selectLatestScenarioResults } from '../resultSelection.js';
import { ScenarioSelectionError, selectionConfig } from '../scenarioSelection.js';
import { releasedJudgeConfig } from '../releasedJudgePolicy.js';
import { hasReleasedMaterial, releasedBenchmark, releasedEligibility, selectReleasedPack } from '../releasedBenchmark.js';
import { go60Axes, go60Pack, selectGoIter17Pack } from '../goIter17Pack.js';
import { createBasaltGoAdmission } from '../go/basaltAdmission.js';
import { goRunProfile } from '../go/iter17Metrics.js';
import { sixRunProfile } from '../go/sixProfile.js';
import { computeSourceQuestionDimAvgs } from '@zxbench/core';
import { summarizeProgrammingExecution } from '@zxbench/core';
import { freezeInteractionHashes, comparisonContract, compareRunContracts, summarizeMeasurements, inspectMeasurement, readMeasurementEvidence, assertNextInferenceProtocol } from '@zxbench/core';
import { standaloneGo60, loadFinalReport, registerFinalReportAdoption, completeAssessment, completeReportRows, finalReportPolicies, completeScopeRuns, frozenHallucinationStats } from '../reportFinalization.js';
import { verifyReleasedExecutionQualifications } from '../executionQualification.js';
const applicationVersion=(JSON.parse(fs.readFileSync(new URL('../../../../package.json',import.meta.url),'utf8')) as {version:string}).version;
import { buildSubsetProgressiveHistory, readFrozenPrerequisiteBinding, validateFrozenPrerequisites } from '../progressivePrerequisites.js';
import type { FrozenPrerequisites } from '../progressivePrerequisites.js';

// The database is mutable and may retain bundled development/history rows from
// an older import. Official runs are therefore selected against the released
// benchmark catalogue, not every row that happens to remain `valid` in SQLite.
// NOTE: the catalogue is the frozen reference for official runs, but it lives on
// disk while the server is a long-lived process.  Loading it once at module
// startup made the server compare the database against a *stale* copy after
// `benchmark.json` was updated (2026-09-17: the eight UMX-01/02 parts were
// re-tagged, the database was re-synced, yet every official run kept failing
// with "Official benchmark database is out of sync" until a restart).  Re-read
// the file whenever its mtime changes instead.
function releaseBenchmarkById(): Map<string, Scenario> {
  return releasedBenchmark().byId;
}

/** Pack 短名 → 维度映射（all 表示不过滤） */
const PACK_DIMENSION_MAP: Record<string, string> = {
  de: 'data_extraction',
  if: 'instruction_following',
  rm: 'reasoning_math',
  so: 'structured_output',
  tc: 'tool_cli_workflow',
  sa: 'safety_authority',
  aw: 'agent_workflow',
  al: 'agent_loop',
  cli: 'cli_deep_tasks',
  pr: 'program',
  all: '',
};

/** Freeze the exact selection before any candidate API request. */
async function selectBenchmarkPack(config: EvalRunConfig, dimensionIds?: string[]): Promise<BenchmarkPack> {
  const go = selectGoIter17Pack(config, dimensionIds);
  if (go) return go;
  if (config.reasoningPolicy != null && !['preserve','disable','legacy-dimension-no-think-v1'].includes(config.reasoningPolicy)) throw new Error('Invalid reasoningPolicy');
  if (config.toolProtocol != null && !['native','call-say'].includes(config.toolProtocol)) throw new Error('Invalid toolProtocol');
  if (config.protocolCorrectionRetries != null && ![0,1].includes(config.protocolCorrectionRetries)) throw new Error('protocolCorrectionRetries must be 0 or 1');
  if (config.evaluationMode && !['development', 'official'].includes(config.evaluationMode)) throw new Error('Invalid evaluationMode');
  if (!Number.isInteger(config.runsPerQuestion) || config.runsPerQuestion < 1 || config.runsPerQuestion > 10) {
    throw new Error('runsPerQuestion must be an integer between 1 and 10');
  }
  if (config.judgeEnsembleRuns != null && (!Number.isInteger(config.judgeEnsembleRuns) || config.judgeEnsembleRuns < 1 || config.judgeEnsembleRuns > 10)) {
    throw new Error('judgeEnsembleRuns must be an integer between 1 and 10');
  }
  const allInReleased = (config.scenarioIds?.length ?? 0) > 0
    && config.scenarioIds!.every(id => releasedBenchmark().byId.has(id));
  const allInReleasedOfficial = allInReleased && config.evaluationMode === 'official';
  let multiQualifiedPartialFallback = false;
  if (!allInReleasedOfficial && (config.scenarioIds?.length ?? 0) > 1) {
    const parts = await Promise.all(config.scenarioIds!.map(async id => {
      const single = { ...config, scenarioIds: [id] };
      return (await selectQualifiedNativePack(single)) ?? selectQualifiedJsonPack(single);
    }));
    if (parts.some(Boolean)) {
      if (parts.some(part => !part)) {
        if (!allInReleased) {
          throw Error('本次请选择已接入正常运行的完整合同；其他题目请从原评测目录单独选择。');
        }
        multiQualifiedPartialFallback = true;
      } else {
        const scenarios = parts.flatMap(part => part!.scenarios);
        if (dimensionIds?.length && scenarios.some(s => !dimensionIds.includes(s.dimension))) throw Error('所选题目不属于指定维度。');
        return {
          ...createBenchmarkPack(scenarios, 'development'),
          developmentRevision: {
            revision: 'normal-qualified-multi-v1',
            sourceScope: 'selected-qualified-whole-contracts',
            executionKind: 'source_specific_mixed_artifacts',
            sourceScopes: parts.map(part => part!.developmentRevision.sourceScope),
            formalAdoption: false,
          },
        } as BenchmarkPack;
      }
    }
  }
  if (!allInReleasedOfficial && !multiQualifiedPartialFallback) {
    const native = await selectQualifiedNativePack(config, dimensionIds); if (native) return native;
    const json = selectQualifiedJsonPack(config, dimensionIds); if (json) return json;
  }
  const reviewed = await selectReviewedTreePack(config, dimensionIds);
  if (reviewed) return reviewed;
  const rows = await prisma.scenarioDefinition.findMany({ where: { status: 'valid' } });
  const pack = selectReleasedPack(rows, config, dimensionIds ?? config.dimensionFilter);
  if (releasedBenchmark().metadata.executionScope) verifyReleasedExecutionQualifications(pack.scenarios);
  return pack;
}

function applyHoldoutToPack(
  pack: BenchmarkPack,
  config: EvalRunConfig,
  dimensionIds?: string[],
): { pack: BenchmarkPack; configNotice: string | null } {
  if (config.holdoutMode !== 'public_and_private') {
    return { pack, configNotice: null };
  }
  const holdout = resolveRunHoldoutScenarios({ holdoutMode: config.holdoutMode, dimensionIds });
  if (holdout.privateScenarios.length > 0) {
    const existingIds = new Set(pack.scenarios.map((s) => s.id));
    const collisions = holdout.privateScenarios.filter((s) => existingIds.has(s.id)).map((s) => s.id);
    if (collisions.length > 0) {
      throw new ScenarioSelectionError(`HOLDOUT_ID_COLLISION: duplicate public/private scenario IDs: ${collisions.join(', ')}`);
    }
    if ((config.evaluationMode ?? 'development') === 'official') {
      const rejected = holdout.privateScenarios
        .map((s) => ({ id: s.id, check: checkScenarioEligibility(s) }))
        .filter((x) => !x.check.eligible);
      if (rejected.length > 0) {
        throw new ScenarioSelectionError(
          `Official eligibility rejected (private holdout): ${rejected.map((r) => `${r.id}: ${r.check.reasons.join('; ')}`).join(' | ')}`,
        );
      }
    }
    return {
      pack: createBenchmarkPack([...pack.scenarios, ...holdout.privateScenarios], 'development'),
      configNotice: null,
    };
  }
  if (holdout.fallbackReason) {
    config.holdoutFallbackReason = holdout.fallbackReason;
    return { pack, configNotice: holdout.fallbackReason };
  }
  return { pack, configNotice: null };
}

function modelIdentity(model: { id: string; name: string; provider: string; baseUrl: string; defaultParams: unknown }): string {
  return snapshotHash({ id: model.id, name: model.name, provider: model.provider, baseUrl: model.baseUrl,
    parameters: typeof model.defaultParams === 'string' ? JSON.parse(model.defaultParams) : model.defaultParams });
}

function qualifiedSourceContract(scenario:Scenario) {
  const key:Record<string,string>={source11_native_register:'source11',qualified_native_artifact:'nativeSource',
    selected_complete_json:'selectedJson',selected_complete_program:'selectedProgram',selected_complete_structured:'selectedStructured'};
  return key[scenario.grader]?(scenario.requirements as any)[key[scenario.grader]]:undefined;
}

function assertExecutionIdentity(manifest: RunManifest | undefined, model: ModelConfig, config: EvalRunConfig, judge?: import('@zxbench/core').JudgeOptions): void {
  assertNextInferenceProtocol(config);
  if (!manifest?.executionIdentityHash) return; // Legacy snapshot: no historical identity to assert.
  if (manifest.executionIdentityHash !== modelIdentity(model) || manifest.scorers.configHash !== snapshotHash(config) ||
      manifest.judgeIdentityHash !== (judge ? modelIdentity(judge.localModel) : undefined)) {
    throw new Error('Frozen model/Judge/config changed; create a new run instead of mixing evaluation conditions');
  }
}

function manifestForPack(runId: string, model: { id: string; name: string; provider: string; baseUrl: string; defaultParams: string; reasoningModel?:boolean }, config: EvalRunConfig, pack: BenchmarkPack, judge?: import('@zxbench/core').JudgeOptions): RunManifest {
  const manifest = { ...generateManifest(runId, { ...model, defaultParams: JSON.parse(model.defaultParams) },
    { ...JSON.parse(model.defaultParams), maxTokens: config.maxTokens, temperature: config.temperature }, config, pack.hash),
    executionIdentityHash: config.auditVersion === 1 ? modelIdentity(model) : undefined,
    judgeIdentityHash: judge ? modelIdentity(judge.localModel) : undefined, benchmarkPack: pack,
    ...freezeInteractionHashes(pack.scenarios,config.toolProtocol??'call-say',config.protocolCorrectionRetries??0,model.reasoningModel,config.reasoningPolicy) };
  // P1（2026-09-16）：judgeModels 此前恒为空（evalConfig.judgeLocalModel 从未赋值），
  // judge 模型无法追溯。此处用实际生效的 judgeOptions 回填。
  if (judge) {
    manifest.judgeModels = { local: `${judge.localModel.name} (${judge.localModel.id}) @ ${judge.localModel.baseUrl}` };
  }
  const contracts=pack.scenarios.map(scenario=>({id:scenario.id,contract:qualifiedSourceContract(scenario)}));
  if(contracts.every(item=>item.contract)){
    manifest.systemPromptHash=contracts.length===1?contracts[0].contract.systemPromptHash:
      snapshotHash(contracts.map(({id,contract})=>({id,systemPromptHash:contract.systemPromptHash,messagesHash:contract.messagesHash??null})));
    manifest.toolSchemaHash=contracts.length===1?contracts[0].contract.toolSchemaHash:
      snapshotHash(contracts.map(({id,contract})=>({id,toolSchemaHash:contract.toolSchemaHash})));
    manifest.models[0].parameters={...selectedCloudModelParams(model,{...JSON.parse(model.defaultParams),temperature:config.temperature},config.constraints?.hardTimeLimitMs??2400000)};
  }
  return manifest;
}

/** Use the immutable question definitions captured before inference whenever available. */
function benchmarkSnapshotFromManifest(rawManifest: string | null): Scenario[] | undefined {
  if (!rawManifest) return undefined;
  try {
    const pack = (JSON.parse(rawManifest) as RunManifest).benchmarkPack;
    if (!pack) return undefined;
    verifyBenchmarkPack(pack);
    return pack.scenarios;
  } catch {
    // Legacy or damaged manifests fall back to ScenarioDefinition for compatibility.
    return undefined;
  }
}

function dimensionLabel(dim: string): string {
  const map: Record<string, string> = {
    data_extraction: '数据抽取',
    instruction_following: '指令遵循',
    reasoning_math: '推理数学',
    structured_output: '结构化输出',
    tool_cli_workflow: '工具CLI',
    safety_authority: '安全权限',
    agent_workflow: '智能体执行',
    agent_loop: '多轮工具闭环',
    cli_deep_tasks: '深度CLI任务',
    program: '编程能力',
    hallucination_resistance: '幻觉抵抗',
  };
  return map[dim] || dim;
}

/** 维度短名 → 英文标签 */
const DIMENSION_LABELS_EN: Record<string, string> = {
  data_extraction: 'Data Extraction',
  instruction_following: 'Instruction Following',
  reasoning_math: 'Reasoning & Math',
  structured_output: 'Structured Output',
  tool_cli_workflow: 'Tool/CLI Workflow',
  safety_authority: 'Safety & Authority',
  agent_workflow: 'Agent Execution',
  agent_loop: 'Multi-turn Tool Loop',
  cli_deep_tasks: 'Deep CLI Tasks',
  program: 'Programming',
  hallucination_resistance: 'Hallucination Resistance',
};

/** 按语言返回维度标签 */
function dimensionLabelFor(dim: string, lang: 'zh' | 'en' = 'zh'): string {
  return lang === 'en' ? (DIMENSION_LABELS_EN[dim] || dim) : dimensionLabel(dim);
}

/**
 * 计算难度加权维度均分（DB wrapper）：批量获取题目难度/攻击等级/类目 → 调用纯函数 computeDifficultyWeightedDimAvgsPure
 * 维度均分 = Σ(题目得分 × 难度权重 × 攻击等级权重) / Σ(权重)；
 * 难度越高权重越大（easy=1…adversarial=2.5）；幻觉抵抗 v4 题按 attackLevel 加权（L1=1.0…L4=2.0），
 * 未标注 attackLevel 的题攻击权重视为 1.0，纯难度加权，与旧版行为一致。
 * 长任务（long_task_* 类目）显式覆盖权重为 LONG_TASK_WEIGHT=3.0（高于 adversarial 2.5）：
 * 长任务是 agentic coding 核心能力且实证区分度好，在编程维度中获得更高话语权。
 * P0（2026-09-14）：工程失败样本（空输出/评分器缺失/环境故障）不计入均分，
 * 剔除计数写入可选 statsOut，供报告层披露「工程失败率」。
 */
async function computeDifficultyWeightedDimAvgs(
  results: Array<{ scenarioId: string; dimension: string; totalScore: number; environmentError?: boolean | null; evidence?: string[] | string | null; modelOutput?: string | null;measurement?:ReturnType<typeof inspectMeasurement> }>,
  snapshot?: Scenario[],
  statsOut?: DimAvgExclusionStats,
): Promise<Map<string, number>> {
  if (results.length === 0) return new Map();
  const scenarioIds = [...new Set(results.map((r) => r.scenarioId))];
  const scenarios = snapshot ?? await prisma.scenarioDefinition.findMany({
    where: { id: { in: scenarioIds } },
    select: { id: true, difficulty: true, category: true, requirements: true },
  });
  if (snapshot?.some(s => s.benchmarkSource)) return computeSourceQuestionDimAvgs(results, snapshot, statsOut);
  // 查表语义统一由 core 提供，避免与 scripts/recalc-scores.ts 各写一份导致口径漂移
  const { difficultyLookup, attackLookup, weightOverrideLookup } = buildDimAvgWeightLookups(scenarios);
  // 沙箱执行已实现（工作区物化 + 探查转录）：requiresSandbox 调查题结果可参与维度均分
  return computeDifficultyWeightedDimAvgsPure(results, difficultyLookup, attackLookup, weightOverrideLookup, statsOut);
}

/**
 * 长任务工程能力专项统计（编程维度子项报告）：
 * long_task_* 类目（debug/implement/refactor 共 20 题）单独出分。
 * 长任务 = 多文件/多步骤/跨轮上下文管理的 agentic coding 能力，实证均分远低于其他编程题
 * 且 partial credit 有梯度区分度；单独展示避免在编程维度均分中被稀释。
 * 无编程维度结果或无长任务结果时返回 null（报告中不渲染该卡片）。
 */
async function computeLongTaskStats(
  results: Array<{ scenarioId: string; dimension: string; totalScore: number; environmentError?: boolean | null }>,
  snapshot?:Scenario[],
): Promise<{
  count: number;
  averageScore: number;
  passRate: number;
  distribution: Record<string, number>;
  subCategories: Array<{ category: string; count: number; averageScore: number }>;
} | null> {
  const programResults = results.filter((r) => r.dimension === 'program');
  if (programResults.length === 0) return null;
  const programIds = programResults.map((r) => r.scenarioId);
  const programDefs = snapshot?.filter(s=>programIds.includes(s.id))??await prisma.scenarioDefinition.findMany({
    where: { id: { in: programIds } },
    select: { id: true, category: true },
  });
  const longTaskIds = new Set(programDefs.filter((d) => d.category?.startsWith('long_task')).map((d) => d.id));
  const ltResults = programResults.filter((r) => longTaskIds.has(r.scenarioId));
  if (ltResults.length === 0) return null;
  const ltScores = ltResults.map((r) => r.totalScore);
  const ltDist = { '0-20': 0, '21-40': 0, '41-60': 0, '61-80': 0, '81-100': 0 };
  for (const s of ltScores) {
    if (s <= 20) ltDist['0-20']++;
    else if (s <= 40) ltDist['21-40']++;
    else if (s <= 60) ltDist['41-60']++;
    else if (s <= 80) ltDist['61-80']++;
    else ltDist['81-100']++;
  }
  // 子类目（long_task_debug / implement / refactor）分别出分
  const catMap = new Map(programDefs.filter((d) => longTaskIds.has(d.id)).map((d) => [d.id, d.category as string]));
  const subCatAgg = new Map<string, { sum: number; n: number }>();
  for (const r of ltResults) {
    const cat = catMap.get(r.scenarioId) || 'long_task';
    const cur = subCatAgg.get(cat) || { sum: 0, n: 0 };
    cur.sum += r.totalScore; cur.n += 1;
    subCatAgg.set(cat, cur);
  }
  const SUBCAT_LABEL: Record<string, string> = {
    long_task_debug: '长任务调试',
    long_task_implement: '长任务实现',
    long_task_refactor: '长任务重构',
  };
  return {
    count: ltResults.length,
    averageScore: Math.round((ltScores.reduce((a, b) => a + b, 0) / ltScores.length) * 100) / 100,
    passRate: Math.round((ltScores.filter((s) => s >= 60).length / ltScores.length) * 100),
    distribution: ltDist,
    subCategories: Array.from(subCatAgg.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([category, v]) => ({
        category: SUBCAT_LABEL[category] || category,
        count: v.n,
        averageScore: Math.round((v.sum / v.n) * 100) / 100,
      })),
  };
}

/**
 * I4（2026-08-31）：AG 能力族合并统计。
 * 背景：program 维度 114 个 category 中 104 个 n<5（82 个 n=1），按单类目出分统计上不可靠
 * （n=1 的类目 Δ 只是一道题的随机性）。按能力族合并后 n=8~22，结论从"不可信"变为"可参考"。
 * 同时：任何 n<8 的族自动标 lowPower=true——报告层必须披露"低功效仅供参考"，不出族级结论。
 */
const AG_FAMILY_MAP: Record<string, string> = {
  // async 族：异步/并发/状态机/重试幂等
  async_race: 'async', race_condition: 'async', asyncio_concurrency_pattern: 'async',
  async_iterator_stream: 'async', retry_backoff: 'async', check_then_act: 'async',
  idempotent_action: 'async', state_machine: 'async',
  // long_task 族：长任务工程（多文件/多步骤）
  long_task_implement: 'long_task', long_task_debug: 'long_task', long_task_refactor: 'long_task',
  implementation: 'long_task', debug_from_trace: 'long_task',
  // orchestration 族：编排/规划/多轮调试
  agent_orchestration: 'orchestration', multi_turn_debug: 'orchestration', plan_dependency_order: 'orchestration',
  // 安全族
  sql_injection: 'security', multi_file_security_review: 'security',
  architecture_decision_review: 'security', path_traversal: 'security',
  // 上下文族：上下文预算/输入输出边界/工具参数
  context_window_budget: 'context', input_output_type_boundary: 'context', tool_arg_validation: 'context',
};
const AG_FAMILY_LABEL: Record<string, string> = {
  async: '异步与并发',
  long_task: '长任务工程',
  orchestration: '编排与规划',
  security: '安全审查',
  context: '上下文与工具边界',
};
/** 族样本量低于该阈值时标记低功效（统计上不出族级结论） */
export const AG_FAMILY_LOW_POWER_THRESHOLD = 8;

async function computeAgentFamilyStats(
  results: Array<{ scenarioId: string; dimension: string; totalScore: number; environmentError?: boolean | null }>,
): Promise<{
  families: Array<{
    family: string;
    label: string;
    count: number;
    averageScore: number;
    passRate: number;
    /** n < AG_FAMILY_LOW_POWER_THRESHOLD → true：低功效仅供参考，不出结论 */
    lowPower: boolean;
    categories: string[];
  }>;
} | null> {
  const programResults = results.filter((r) => r.dimension === 'program' && r.environmentError !== true);
  if (programResults.length === 0) return null;
  const programIds = programResults.map((r) => r.scenarioId);
  const programDefs = await prisma.scenarioDefinition.findMany({
    where: { id: { in: programIds } },
    select: { id: true, category: true },
  });
  const catMap = new Map(programDefs.map((d) => [d.id, d.category as string]));
  // 只统计落入已知能力族的题（AG 系列）；long_task_* 已有专项统计，这里仍并入 long_task 族保持口径完整
  const famAgg = new Map<string, { sum: number; n: number; pass: number; cats: Set<string> }>();
  for (const r of programResults) {
    const cat = catMap.get(r.scenarioId);
    if (!cat) continue;
    const fam = AG_FAMILY_MAP[cat];
    if (!fam) continue;
    const cur = famAgg.get(fam) || { sum: 0, n: 0, pass: 0, cats: new Set<string>() };
    cur.sum += r.totalScore; cur.n += 1;
    if (passesTaskThreshold(r)) cur.pass += 1;
    cur.cats.add(cat);
    famAgg.set(fam, cur);
  }
  if (famAgg.size === 0) return null;
  return {
    families: Array.from(famAgg.entries())
      .sort((a, b) => b[1].n - a[1].n)
      .map(([family, v]) => ({
        family,
        label: AG_FAMILY_LABEL[family] || family,
        count: v.n,
        averageScore: Math.round((v.sum / v.n) * 100) / 100,
        passRate: Math.round((v.pass / v.n) * 100),
        lowPower: v.n < AG_FAMILY_LOW_POWER_THRESHOLD,
        categories: Array.from(v.cats).sort(),
      })),
  };
}

/**
 * 计算某模型聚合结果对应的「基准题库总量」。
 * 用于报告/排行榜的 totalScenarios：以题库真实题量为准（全量=404，或所选维度并集的题量），
 * 而不是以「实际已有结果行」的数量为准，避免 run 中途被打断丢题后总数被低估。
 * @param dimensionFilters 参与聚合的各 run 的 dimensionFilter（全量 run 为 null/空数组）
 */
async function getBenchmarkScopeTotal(
  dimensionFilters: (string[] | null | undefined)[],
): Promise<number> {
  const union = new Set<string>();
  let anyFull = false;
  for (const f of dimensionFilters) {
    if (!f || f.length === 0) { anyFull = true; break; }
    for (const d of f) union.add(d);
  }
  if (anyFull || union.size === 0) {
    return await prisma.scenarioDefinition.count({ where: { status: 'valid' } });
  }
  return await prisma.scenarioDefinition.count({ where: { status: 'valid', dimension: { in: [...union] } } });
}

/** 解析 run.dimensionFilter 字符串为数组（容错） */
function parseDimensionFilter(raw: string | null | undefined): string[] | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** 递归查找 zxbench.pack.json（限深度 3） */
function findPackJson(dir: string, depth = 0): string | null {
  if (depth > 3) return null;
  const candidate = path.join(dir, 'zxbench.pack.json');
  if (fs.existsSync(candidate)) return candidate;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const found = findPackJson(path.join(dir, entry.name), depth + 1);
      if (found) return found;
    }
  }
  return null;
}

/** 默认评测配置 */
const DEFAULT_EVAL_CONFIG: EvalRunConfig = {
  inferenceProtocolVersion: 1,
  evaluationMode: 'official',
  toolProtocol: 'native',
  reasoningPolicy: 'preserve',
  protocolCorrectionRetries: 1,
  maxTokens: 8192,
  temperature: null,
  runsPerQuestion: 1, // Actual candidate repeats; opt in to additional cost.
  judgeEnabled: false,
  escalationEnabled: false,
  escalationThreshold: 0.85,
  safetyCheckEnabled: true,
  hiddenTestsEnabled: true,
  structuredOutputEnabled: false,
  parallelism: 4, // 默认并发 4 个题目（全局题目池模式）
};

// ===== 评测运行控制器（暂停/继续/取消）=====

interface EvalRunController {
  state: 'running' | 'paused' | 'cancelled';
  /** One signal owns every candidate request for this run. */
  abortController: AbortController;
  resumePromise: Promise<void> | null;
  resumeResolve: (() => void) | null;
  restartRequested?: boolean;
  completionPromise: Promise<void> | null;
  completionResolve: (() => void) | null;
  /** 运行中的最新配置引用（实时监控修改 maxTokens 后，后续题目立即生效） */
  config?: EvalRunConfig;
}

/** 所有活跃评测的控制器映射 */
const evalControllers = new Map<string, EvalRunController>();
const serverStartTime = new Date();

function createEvalRunController(): EvalRunController {
  const ctrl: EvalRunController = {
    state: 'running',
    abortController: new AbortController(),
    resumePromise: null,
    resumeResolve: null,
    completionPromise: null,
    completionResolve: null,
  };
  ctrl.completionPromise = new Promise<void>((resolve) => { ctrl.completionResolve = resolve; });
  return ctrl;
}

/**
 * Stop every in-flight model request before the worker is allowed to disappear.
 * Fetch cancellation closes the OpenAI-compatible stream, so compliant providers
 * immediately release their generation slot instead of producing an orphan answer.
 */
function abortEvaluationRequests(runId: string, reason: string): boolean {
  const ctrl = evalControllers.get(runId);
  if (!ctrl) return false;
  ctrl.state = 'cancelled';
  if (!ctrl.abortController.signal.aborted) {
    ctrl.abortController.abort(new DOMException(reason, 'AbortError'));
  }
  if (ctrl.resumeResolve) {
    ctrl.resumeResolve();
    ctrl.resumeResolve = null;
    ctrl.resumePromise = null;
  }
  return true;
}

/**
 * 运行中的实时进度状态（worker 与单题重试共享）。
 * 单题重试成功后直接就地修正 recentResults / dimMap，避免 worker 下一次广播用旧状态覆盖重试结果，
 * 导致实时监控里「重试成功」的题目一会又显示为失败。
 */
interface RunLiveState {
  recentResults: QuestionLiveResult[];
  dimMap: Map<string, { total: number; completed: number; passed: number; failed: number; redLine: number; scores: number[] }>;
}
const runLiveStates = new Map<string, RunLiveState>();
const activeScenarioRetries = new Map<string, Map<string, Date>>();

// ===== Judge-only recovery for completed runs =====
// A normal single-question retry calls the evaluated model again and replaces
// the saved answer.  This recovery path deliberately does neither: it judges
// the immutable saved answer, preserves deterministic fields, and only repairs
// rows whose original Judge request is recorded as failed.
type JudgeRescoreJobStatus = 'running' | 'completed' | 'failed';
interface JudgeRescoreJob {
  id: string;
  status: JudgeRescoreJobStatus;
  runIds: string[];
  total: number;
  completed: number;
  rescored: number;
  skipped: number;
  failed: number;
  judgeCalls: number;
  rateLimitRetries: number;
  plannedJudgeCalls: number;
  concurrency: number;
  judgeModelConfigIds: string[];
  /** True only for explicitly requested JUDGE_FAILED fallback scoring. */
  replacementJudgeMode: boolean;
  timeoutMs: number;
  errors: Array<{ runId: string; scenarioId: string; message: string }>;
  createdAt: string;
  finishedAt?: string;
}
const judgeRescoreJobs = new Map<string, JudgeRescoreJob>();

interface JudgeRecoveryRateLimitState {
  nextStartAt: number;
  minStartIntervalMs: number;
  rateLimitBaseDelayMs: number;
}

const JUDGE_RECOVERY_MAX_RATE_LIMIT_RETRIES = 3;

function createJudgeRecoveryRateLimitState(baseUrl?: string | null): JudgeRecoveryRateLimitState {
  let host = '';
  try { host = new URL(baseUrl || '').hostname.toLowerCase(); } catch { /* default policy below */ }

  // The SenseNova OpenAI-compatible endpoint has shown a much lower RPM cap in
  // production recovery runs. Give it one spaced lane and a longer shared cooldown.
  if (host === 'token.sensenova.cn' || host.endsWith('.sensenova.cn')) {
    return { nextStartAt: 0, minStartIntervalMs: 30_000, rateLimitBaseDelayMs: 90_000 };
  }
  // Direct DeepSeek has a higher request ceiling but can exhaust TPM under bursts.
  return { nextStartAt: 0, minStartIntervalMs: 10_000, rateLimitBaseDelayMs: 60_000 };
}

const waitForJudgeRecoverySlot = async (state: JudgeRecoveryRateLimitState): Promise<void> => {
  const now = Date.now();
  const startAt = Math.max(now, state.nextStartAt);
  // Reserve this start synchronously, so workers sharing one endpoint cannot burst.
  state.nextStartAt = startAt + state.minStartIntervalMs;
  const waitMs = startAt - now;
  if (waitMs > 0) await new Promise<void>((resolve) => setTimeout(resolve, waitMs));
};

function scheduleJudgeRecoveryCooldown(state: JudgeRecoveryRateLimitState, retryAttempt: number): number {
  const cooldownMs = Math.min(state.rateLimitBaseDelayMs * (2 ** Math.max(0, retryAttempt - 1)), 300_000);
  state.nextStartAt = Math.max(state.nextStartAt, Date.now() + cooldownMs);
  return cooldownMs;
}

function isJudgeRateLimitError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /(?:Model API error\s+429|\brpm exhausted\b|\btpm exhausted\b|\brate limit\b|\bquota[_ -]?exceeded\b)/i.test(message);
}

function parseStoredJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}

function rehydrateStoredScenario(row: {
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
    difficulty: row.difficulty as 'easy' | 'medium' | 'hard' | 'adversarial',
    language: row.language,
    locale: row.locale,
    status: row.status as 'valid' | 'invalid' | 'ambiguous' | 'needs_context' | 'retired',
    tier: (row.tier || 'public_dev') as ScenarioTier,
    promptTemplate: row.promptTemplate,
    sourceCode: row.sourceCode ?? undefined,
    functionName: row.functionName ?? undefined,
    expectedVerdict: (row.expectedVerdict ?? undefined) as 'fix' | 'no_bug' | undefined,
    grader: row.grader,
    graderVersion: row.graderVersion,
    scoring: parseStoredJson<ScoringConfig>(row.scoring, { type: 'weighted_axes' }),
    hiddenTests: parseStoredJson(row.hiddenTests, undefined),
    requirements: parseStoredJson(row.requirements, []),
    tags: parseStoredJson(row.tags, undefined),
    scenarioVersion: row.scenarioVersion,
    scenarioHash: row.scenarioHash,
    outputPolicy: (row.outputPolicy ?? undefined) as OutputPolicy | undefined,
    answerFirst: row.answerFirst ?? undefined,
    maxAnswerTokens: row.maxAnswerTokens ?? undefined,
    maxReasoningTokens: row.maxReasoningTokens ?? undefined,
  } as Scenario;
}

function candidateAnswerFromSavedOutput(output: string, formatParseSuccess: boolean) {
  if (!formatParseSuccess) return {};
  const fenced = output.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const raw = (fenced ? fenced[1] : output).trim();
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      verdict: parsed.verdict as 'fix' | 'no_bug' | undefined,
      rootCause: typeof parsed.root_cause === 'string' ? parsed.root_cause : undefined,
      patch: typeof parsed.patch === 'string' ? parsed.patch : undefined,
      verification: Array.isArray(parsed.verification) ? parsed.verification.map(String) : undefined,
    };
  } catch {
    return {};
  }
}

async function rejudgeSavedResult(
  resultId: string,
  judgeTimeoutMs: number,
  judgeModelConfigId?: string,
): Promise<{ status: 'rescored' | 'skipped'; judgeCalls: number }> {
  const saved = await prisma.scenarioResult.findUnique({
    where: { id: resultId },
    include: { evalRun: { include: { modelConfig: true } } },
  });
  if (!saved) throw new Error('saved result not found');
  // Historical and current isolated execution facts cannot be rescued by Judge-only.
  if (['code_repair@3.5.0', 'code_repair@3.6.0', 'code_repair@3.7.0', 'code_repair@3.8.0', 'code_repair@3.9.0', 'code_repair@4.0.0', 'code_repair@4.1.0', 'code_repair@4.2.0', 'code_repair@4.3.0', 'code_repair@4.4.0', 'code_repair@4.5.0', 'code_repair@4.6.0', 'code_repair@4.7.0', 'code_repair@4.8.0', 'code_repair@4.9.0', 'code_repair@4.10.0', 'code_repair@4.11.0', 'code_repair@4.12.0', 'code_repair@4.13.0', 'code_repair@4.14.0', 'pr_executable_evidence@1.0.0'].includes(saved.graderVersion)) return { status: 'skipped', judgeCalls: 0 };
  const savedEvidence = parseStoredJson<string[]>(saved.evidence, []);
  const unavailableSemantic = savedEvidence.some(item => item.startsWith('GRADING_UNAVAILABLE:'))
    && savedEvidence.some(item => item.startsWith('SEMANTIC_JUDGE_REQUIRED:'));
  if (saved.environmentError && !unavailableSemantic) return { status: 'skipped', judgeCalls: 0 };
  if (!unavailableSemantic && !savedEvidence.some((item) => item.includes('JUDGE_FAILED'))) return { status: 'skipped', judgeCalls: 0 };
  if (referenceAnswerWarnings([saved]).length) throw new Error('REFERENCE_ANSWER_REVIEW: rerun with the revised math dataset; Judge recovery cannot repair an obsolete prompt');
  if (saved.deterministicScore == null) throw new Error('saved result has no deterministicScore');

  const scenarioRow = await prisma.scenarioDefinition.findUnique({ where: { id: saved.scenarioId } });
  const pack = saved.evalRun.manifest ? (JSON.parse(saved.evalRun.manifest) as RunManifest).benchmarkPack : undefined;
  if (pack) verifyBenchmarkPack(pack);
  const frozenScenario = pack?.scenarios.find(s => s.id === saved.scenarioId);
  if (!frozenScenario && (pack || !scenarioRow)) throw new Error('scenario definition not found in frozen pack');
  const scenario = frozenScenario ?? decodeScenario(scenarioRow!);
  const evalConfig = parseStoredJson<EvalRunConfig>(saved.evalRun.config, {} as EvalRunConfig);
  if (scenario.answerFirst == null && evalConfig.constraints?.answerFirst != null) {
    scenario.answerFirst = evalConfig.constraints.answerFirst;
  }
  const outputMetadata = parseStoredJson<OutputMetadata>(saved.outputMetadata, {} as OutputMetadata);
  if (outputMetadata.evaluationAudit?.attempts?.length) throw new Error('Multi-attempt results require per-attempt recovery; aggregated output cannot be rejudged safely');
  const savedAxisEvidence = parseStoredJson<Record<string, string>>(saved.axisEvidence, {});
  const savedAxisScores = parseStoredJson<Record<string, number>>(saved.axisScores, {});
  // Runs created before manifests/audit snapshots cannot faithfully reproduce their
  // deterministic execution today.  A Judge-only recovery must preserve those
  // stored facts and add only the missing Judge verdict.
  let legacyJudgeOnlyRecovery = !outputMetadata.evaluationAudit?.scenarioHash;
  let deterministicDrift: string | undefined;
  let deterministic: Partial<ScenarioResult> | undefined;
  let deterministicScore = saved.deterministicScore;
  if (!legacyJudgeOnlyRecovery) {
    const evaluator = getEvaluator(scenario.grader, scenario.graderVersion);
    if (!evaluator) throw new Error(`evaluator not registered: ${scenario.grader}@${scenario.graderVersion}`);
    const inputTokens = Number(outputMetadata.inputTokens || 0);
    const outputTokens = Number(outputMetadata.outputTokens || 0);
    deterministic = await evaluator.evaluate(
      scenario,
      saved.modelOutput,
      outputMetadata,
      {
        content: saved.modelOutput,
        reasoningContent: saved.reasoningContent ?? undefined,
        finishReason: outputMetadata.finishReason || 'unknown',
        usage: { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens },
        latencyMs: Number(outputMetadata.inferenceMs || 0),
      },
    );
    deterministicScore = deterministic.totalScore ?? 0;
    if (deterministicScore !== saved.deterministicScore) {
      // Judge recovery preserves the original deterministic verdict. A changed
      // evaluator must not prevent scoring the saved answer or replace that verdict.
      deterministicDrift = `saved=${saved.deterministicScore}, recomputed=${deterministicScore}`;
      deterministic = undefined;
      deterministicScore = saved.deterministicScore;
      legacyJudgeOnlyRecovery = true;
    }
  }

  const axisScores = deterministic?.axisScores || savedAxisScores;
  const recomputedAxisEvidence = deterministic?.axisEvidence || savedAxisEvidence;
  const codeExtractionFailed = deterministic?.codeExtractionFailed === true
    || (axisScores.patch_extraction != null && axisScores.patch_extraction <= 40)
    || (deterministic?.evidence || savedEvidence).some((item) => String(item).includes('CODE_EXTRACTION_HEURISTIC'));
  const formatBlindspot = !legacyJudgeOnlyRecovery && detectFormatBlindspot({
    scenario, deterministicScore, modelOutput: saved.modelOutput,
    formatParseSuccess: saved.formatParseSuccess, axisScores, axisEvidence: recomputedAxisEvidence,
    evidence: deterministic?.evidence || savedEvidence, codeExtractionFailed,
  });

  if (!evalConfig.judgeEnabled || !evalConfig.judgeModelConfigId) {
    throw new Error('run has no frozen Judge configuration');
  }
  const selectedJudgeConfigId = judgeModelConfigId || evalConfig.judgeModelConfigId;
  const judgeRow = await prisma.modelConfig.findUnique({ where: { id: selectedJudgeConfigId } });
  if (!judgeRow) throw new Error('frozen Judge configuration not found');
  if (judgeRow.modelType !== 'judge') throw new Error('selected Judge configuration is not an AI Judge');

  let weights = getJudgeWeights(saved.dimension, scenario.grader, scenario.scoring);
  if (weights.judge <= 0) return { status: 'skipped', judgeCalls: 0 };
  if (formatBlindspot) weights = { deterministic: 0.3, judge: 0.7 };
  const isPrivateHoldout = (scenario as unknown as { holdoutPartition?: string }).holdoutPartition === 'private';
  const judgeOptions = {
    localModel: {
      id: judgeRow.id,
      name: judgeRow.name,
      provider: judgeRow.provider,
      baseUrl: judgeRow.baseUrl,
      apiKey: judgeRow.apiKey ? decryptApiKey(judgeRow.apiKey) : undefined,
      // Recovery timeout is in-memory only; the saved Judge configuration stays immutable.
      defaultParams: { outputLimitPolicy: 'provider-context' as const, ...parseStoredJson<Record<string, unknown>>(judgeRow.defaultParams, {}), timeout: judgeTimeoutMs },
      reasoningModel: judgeRow.reasoningModel,
    },
    escalationThreshold: evalConfig.escalationThreshold || 0.85,
    outputProtocol: 'judge_json_unbounded_v1' as const,
    traceDirectory: isPrivateHoldout ? false as const : undefined,
  };
  const runtime = deterministic?.runtimeEvaluation ?? (outputMetadata as unknown as { runtimeEvaluation?: {
    compilePassed: boolean; hiddenTestsPassed?: number; testsPassed: number;
    hiddenTestsFailed?: number; testsFailed: number; details?: any[];
  } }).runtimeEvaluation;
  const savedCandidateAnswer = candidateAnswerFromSavedOutput(saved.modelOutput, saved.formatParseSuccess);
  const judgeInput = {
    questionId: scenario.id,
    task: scenario.promptTemplate,
    dimension: scenario.dimension,
    sourceCode: scenario.sourceCode,
    requirements: scenario.requirements || [],
    expectedAnswer: scenario.requirements,
    expectedVerdict: scenario.expectedVerdict,
    candidateAnswer: {
      ...savedCandidateAnswer,
      patch: deterministic?.extractedPatch
        ?? savedCandidateAnswer.patch
        ?? (scenario.sourceCode
          ? extractCandidateCodeForDiff({ candidateAnswer: savedCandidateAnswer, rawModelOutput: saved.modelOutput })
          : undefined),
    },
    rawModelOutput: saved.modelOutput,
    runtimeTests: runtime ? {
      compilePassed: runtime.compilePassed,
      passed: runtime.hiddenTestsPassed ?? runtime.testsPassed,
      failed: runtime.hiddenTestsFailed ?? runtime.testsFailed,
      details: runtime.details || [],
    } : undefined,
    outputMetadata,
    codeExtractionFailed,
    formatBlindspot,
    judgeHint: scenario.judgeHint,
  };
  // 与正常评测一致：没有显式方差实验配置时只判一次，避免 program 维度
  // 在慢速远端 Judge 上隐式串行 3 次。
  const ensembleRuns = Math.max(1, evalConfig.judgeEnsembleRuns ?? 1);
  const judgeResult = ensembleRuns > 1
    ? await runJudgeEnsemble(judgeInput, judgeOptions, ensembleRuns)
    : await runTieredJudge(judgeInput, judgeOptions);
  const finalJudge = judgeResult.finalJudge;
  const judgeScore = saved.dimension === 'hallucination_resistance' && finalJudge.factuality != null
    ? Math.round(finalJudge.factuality * 100)
    : computeJudgeScore(finalJudge);
  const coverage = deterministic?.axisCoverage ?? outputMetadata.evaluationAudit?.axisCoverage ?? 1;
  const judgeWeightCap = scenario.grader === 'ultra_proof_part'
    ? 1
    : (saved.dimension === 'hallucination_resistance' || scenario.grader === 'cli_command' ? .7 : undefined);
  const mixed = mixDeterministicJudge(weights.deterministic, weights.judge, coverage, judgeWeightCap);
  const reviewed = { totalScore: Math.round(saved.deterministicScore * mixed.detW + judgeScore * mixed.judgeW), deterministicScore: saved.deterministicScore, evidence: savedEvidence, humanReviewRequired: saved.humanReviewRequired, environmentError: saved.environmentError, axisScores: savedAxisScores, axisEvidence: savedAxisEvidence as any };
  applyReviewedVerdict(reviewed, finalJudge);
  applyCliSemanticReview(reviewed, scenario, finalJudge);
  const totalScore = reviewed.totalScore;
  const ensembleHistory = (judgeResult as { runs?: JudgeResult[] }).runs;
  const history = ensembleHistory && ensembleHistory.length > 1
    ? ensembleHistory.map((item) => saved.dimension === 'hallucination_resistance' && item.factuality != null
      ? Math.round(item.factuality * 100)
      : computeJudgeScore(item))
    : [judgeScore];
  const evidence = savedEvidence.filter((item) => !item.includes('JUDGE_FAILED') && !item.includes('JUDGE_RESCORED') && !item.startsWith('GRADING_UNAVAILABLE:'));
  const judgeEndpoint = (() => {
    try { return new URL(judgeRow.baseUrl).host; } catch { return 'unknown-endpoint'; }
  })();
  evidence.push(`JUDGE_RESCORED: ${finalJudge.judgeModel} config=${judgeRow.id} endpoint=${judgeEndpoint} verdict=${finalJudge.verdict} confidence=${finalJudge.confidence.toFixed(2)}`);
  if (legacyJudgeOnlyRecovery) {
    evidence.push('JUDGE_RESCORED_LEGACY_SAVED_DETERMINISTIC: preserved stored deterministic score, axes, and evidence');
  }
  if (deterministicDrift) evidence.push(`JUDGE_RECOVERY_DETERMINISTIC_DRIFT: ${deterministicDrift}`);
  if (judgeResult.escalated) {
    evidence.push(`DISPUTE: local=${judgeResult.localJudge.verdict} frontier=${judgeResult.frontierJudge?.verdict} final=${finalJudge.verdict}`);
  }

  await prisma.scenarioResult.update({
    where: { id: saved.id },
    data: {
      totalScore,
      deterministicScore: saved.deterministicScore,
      judgeScore,
      ...(unavailableSemantic ? { environmentError: reviewed.environmentError, axisScores: JSON.stringify(reviewed.axisScores) } : {}),
      axisEvidence: JSON.stringify({
        ...reviewed.axisEvidence,
        judge_bug_detection: 'llm',
        judge_root_cause: 'llm',
        judge_patch_correctness: 'llm',
        judge_scope_discipline: 'llm',
        judge_output_completeness: 'llm',
      }),
      localJudge: JSON.stringify(judgeResult.localJudge),
      frontierJudge: judgeResult.frontierJudge ? JSON.stringify(judgeResult.frontierJudge) : null,
      finalJudge: JSON.stringify(finalJudge),
      escalated: judgeResult.escalated,
      runCount: 1,
      scoreHistory: JSON.stringify([totalScore]),
      outputMetadata: JSON.stringify({ ...outputMetadata, evaluationAudit: legacyJudgeOnlyRecovery
        ? { ...outputMetadata.evaluationAudit, version: 1, judgeScoreHistory: history }
        : { ...outputMetadata.evaluationAudit, version: 1, scenarioHash: scenario.scenarioHash,
          judgeScoreHistory: history,
          criterionResults: deterministic?.criterionResults ?? outputMetadata.evaluationAudit?.criterionResults }
      }),
      humanReviewRequired: reviewed.humanReviewRequired || judgeResult.escalated,
      evidence: JSON.stringify(evidence),
    },
  });
  return { status: 'rescored', judgeCalls: ensembleRuns };
}

async function refreshRunSummaryAfterJudgeRescore(runId: string): Promise<void> {
  const [run, results] = await Promise.all([
    prisma.evalRun.findUnique({ where: { id: runId } }),
    prisma.scenarioResult.findMany({ where: { evalRunId: runId } }),
  ]);
  if (!run) return;
  const latestResults = selectLatestScenarioResults(results);
  const snapshotScenarios = run.manifest ? (JSON.parse(run.manifest) as RunManifest).benchmarkPack?.scenarios : undefined;
  const fixedAssessment = snapshotScenarios ? completeAssessment(latestResults, snapshotScenarios) : null;
  const engStats = createDimAvgExclusionStats();
  const dimAverages = await computeDifficultyWeightedDimAvgs(
    latestResults.map((item) => ({
      scenarioId: item.scenarioId,
      dimension: item.dimension,
      totalScore: item.totalScore,
      environmentError: item.environmentError,
      evidence: item.evidence,
      modelOutput: item.modelOutput,
      measurement: inspectMeasurement(item),
    })),
    snapshotScenarios,
    engStats,
  );
  const measured = latestResults.filter((item) => !classifyEngineeringFailure({ environmentError: item.environmentError, evidence: item.evidence, measurement: inspectMeasurement(item) }));
  const oldSummary = parseStoredJson<Record<string, unknown>>(run.summary, {});
  const runStats = computeRunSummaryStats({
    runId,
    results: latestResults,
    totalResultsCount: results.length,
    expectedCount: snapshotScenarios?.length ?? (Number(oldSummary.totalScenarios) || latestResults.length),
    scenarios: snapshotScenarios,
    assessment: fixedAssessment,
    fallbackAverageScore: fixedAssessment?.averageScore ?? computeWeightedTotal(dimAverages),
    summary: oldSummary,
  });
  await prisma.evalRun.update({
    where: { id: runId },
    data: {
      summary: JSON.stringify({
        ...oldSummary,
        completedScenarios: latestResults.length,
        averageScore: runStats.coverageStatus === 'incomplete_coverage' ? runStats.penalizedScore : (fixedAssessment?.averageScore ?? computeWeightedTotal(dimAverages)),
        measuredScore: runStats.measuredScore,
        penalizedScore: runStats.penalizedScore,
        effectiveCoverage: runStats.effectiveCoverage,
        coverageStatus: runStats.coverageStatus,
        passCount: measured.filter(passesTaskThreshold).length,
        scoringVersion: SCORING_VERSION,
        dimensionAverages: fixedAssessment ? fixedAssessment.dimensionScores : Object.fromEntries(dimAverages),
        safetyRedLineCount: latestResults.filter((item) => item.safetyLevel === 'red_line').length,
        engineeringFailures: {
          total: engStats.excludedTotal,
          byKind: Object.fromEntries(engStats.excludedByKind),
          byDimension: Object.fromEntries(engStats.excludedByDimension),
        },
        qualityReport: analyzeRunQuality(latestResults, Number(oldSummary.totalScenarios) || latestResults.length),
      }),
    },
  });
}

async function verifyJudgeRecoveryConfigs(
  rows: Array<{
    id: string; name: string; provider: string; baseUrl: string; apiKey: string | null;
    defaultParams: string; reasoningModel: boolean;
  }>,
  timeoutMs: number,
): Promise<void> {
  const probeTimeoutMs = Math.min(timeoutMs, 60_000);
  const probes = await Promise.all(rows.map(async (row) => {
    try {
      const response = await callModel({
        config: {
          id: row.id,
          name: row.name,
          provider: row.provider,
          baseUrl: row.baseUrl,
          apiKey: row.apiKey ? decryptApiKey(row.apiKey) : undefined,
          defaultParams: { ...parseStoredJson<Record<string, unknown>>(row.defaultParams, {}), timeout: probeTimeoutMs },
          reasoningModel: row.reasoningModel,
        },
        params: { maxTokens: 16, temperature: row.reasoningModel ? 1 : 0, timeout: probeTimeoutMs },
        userPrompt: 'Reply with exactly: OK',
      });
      return { id: row.id, ok: Boolean(response.content || response.reasoningContent), reason: 'empty_response' };
    } catch (error) {
      const message=String(error);
      const reason=/insufficient_quota|quota exceeded|insufficient balance|余额不足/i.test(message)?'quota':
        /401|403/.test(message)?'authentication':/429/.test(message)?'rate_limit':'unavailable';
      return { id: row.id, ok: false, reason };
    }
  }));
  const failed = probes.filter((probe) => !probe.ok).map((probe) => probe.id+' ('+probe.reason+')');
  if (failed.length > 0) {
    throw new Error(`Judge connectivity preflight failed for configuration(s): ${failed.join(', ')}`);
  }
}

/** 暂停指定评测 */
function pauseEvaluation(runId: string): boolean {
  const ctrl = evalControllers.get(runId);
  if (!ctrl || ctrl.state !== 'running') return false;
  ctrl.state = 'paused';
  return true;
}

const BASALT_LOAD_REQUIRED = 'requires POST /v1/load with manual=true';
const BASALT_EMPTY_STREAM = 'Basalt response stream ended before returning an answer';
function isBasaltUnavailable(message: string): boolean {
  return message.includes(BASALT_LOAD_REQUIRED) || message.startsWith('Basalt engine is no longer loaded')
    || message.startsWith(BASALT_EMPTY_STREAM);
}

async function localBasaltInterruptionReason(baseUrl: string, signal: AbortSignal): Promise<string | undefined> {
  if (!URL.canParse(baseUrl)) return;
  const url = new URL('/v1/status', baseUrl);
  if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return;
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(1000)]) });
    if (!response.ok) return;
    const status = await response.json() as { service?: string; manual_load_only?: boolean; loaded?: boolean; loading?: boolean };
    if (status.service !== 'basalt' && status.manual_load_only !== true) return;
    if (status.loaded === false && status.loading === false) {
      return 'Basalt engine is no longer loaded. Reload the model to resume.';
    }
    return `${BASALT_EMPTY_STREAM}. Check the Basalt logs before resuming.`;
  } catch {
    // Without fresh local server status, keep the stream failure's existing classification.
    return;
  }
}

/**
 * 硬性配额/鉴权错误检测（兜底）：这些错误重试或继续跑都无意义，
 * 应立即暂停评测，避免把剩余题目全部打成 0 分浪费 token。
 * 用户充值/修复后 resume 即可从断点续跑，未生成的题目不会被烧掉。
 */
function isHardQuotaError(msg: string): boolean {
  return /余额不足|资源包|无可用|insufficient|out of (?:quota|balance)|(?:quota|balance) exceeded|1113|unauthorized|forbidden|invalid api|authentication/i.test(msg)
    || /\b(401|403)\b/.test(msg);
}

/** 继续指定评测 */
function resumeEvaluation(runId: string): boolean {
  const ctrl = evalControllers.get(runId);
  if (!ctrl || ctrl.state !== 'paused') return false;
  ctrl.state = 'running';
  if (ctrl.resumeResolve) {
    ctrl.resumeResolve();
    ctrl.resumeResolve = null;
    ctrl.resumePromise = null;
  }
  return true;
}

/** 取消指定评测 */
function cancelEvaluation(runId: string): boolean {
  return abortEvaluationRequests(runId, 'Evaluation cancelled');
}

/** 检查并等待暂停状态（每题之间调用） */
async function checkPause(runId: string, expectedCtrl?: EvalRunController): Promise<'continue' | 'cancelled'> {
  const ctrl = expectedCtrl ?? evalControllers.get(runId);
  // A resumed/restarted run owns a different controller.  The old workers must
  // exit instead of borrowing the new controller and duplicating model calls.
  if (!ctrl || (expectedCtrl && evalControllers.get(runId) !== expectedCtrl)) return 'cancelled';
  // Note: state can change asynchronously during await, so we re-read it
  const stateBefore = ctrl.state as string;
  if (stateBefore === 'cancelled') return 'cancelled';
  if (stateBefore === 'paused') {
    // 所有 worker 必须共享同一个 resume 信号。
    //
    // 原实现每个 worker 各自 new Promise 并赋给 ctrl.resumeResolve，后到的会
    // 覆盖先到的；而 resumeEvaluation / cancelEvaluation 只 resolve 一次。
    // 结果并发 ≥2 时，只有最后一个 worker 被唤醒，其余永久悬挂 —— 进程活着、
    // CPU 为 0、无任何日志，表现为「服务端莫名卡死」。
    // 取证：2026-08-29 Phase A 事故；processQuestion 的硬性错误兜底
    // （isHardQuotaError → pauseEvaluation）正是这条路径的触发点之一。
    //
    // Promise 的 resolve 会唤醒全部 awaiter，因此共享一个即可。
    // 清理交给 resumeEvaluation / cancelEvaluation，worker 侧不再置空，
    // 否则先醒的 worker 会把别的 worker 还在等的信号抹掉。
    if (!ctrl.resumePromise) {
      ctrl.resumePromise = new Promise<void>((resolve) => {
        ctrl.resumeResolve = resolve;
      });
    }
    await ctrl.resumePromise;
  }
  // Re-read state after potentially being resumed
  return ctrl.state === 'cancelled' ? 'cancelled' : 'continue';
}

export async function registerRoutes(app: FastifyInstance): Promise<void> {
  await registerReferenceSuccessorRoutes(app);
  registerFinalReportAdoption(app,prisma);
  registerRunDeletion(app, prisma,
    id => evalControllers.has(id) || activeScenarioRetries.has(id) || [...judgeRescoreJobs.values()].some(job => job.status === 'running' && job.runIds.includes(id)),
    id => { runLiveStates.delete(id); clearProgressCache(id); });
  await registerCalibrationRoutes(app, prisma);
  await registerReliabilityRoutes(app, prisma);
  await registerDifficultyRoutes(app, prisma);
  const officeRelease = () => ['2.1.3', '2.1.2', '2.1.1', '2.1', '2.0', '1.2', '1.1.1']
    .map(version => new URL('../../../../data/office/file-release-' + version + '.json', import.meta.url))
    .find(file => fs.existsSync(file));
  const resources = () => ({
    office: Boolean(officeRelease()) && fs.existsSync(new URL('../../../../OFFICE_STORAGE.json', import.meta.url)),
    go: ['development-phase5-v4-gpu/public/corpus.json','finite-goal-v1','finite-budget8192-v1',
      'finite-budget16000-v1','finite-budget32000-v1','finite-budget100000-v1'].every(relative =>
        fs.existsSync(new URL('../../../../data/pilots/dsr-go-v1/'+relative,import.meta.url))),
  });
  app.get('/api/runtime-features', async () => ({success:true,data:resources()}));
  app.get('/api/go-six-60', async () => {
    const pack = JSON.parse(fs.readFileSync(go60Pack,'utf8')) as BenchmarkPack;
    const axes = go60Axes.map(([id,label]) => ({id,label,count:pack.scenarios.filter(s=>s.category==='go60_'+id).length}));
    return {success:true,data:{count:pack.scenarios.length,axes}};
  });
  await registerOfficeRoutes(app);
  await registerOfficeWorkflowRoutes(app);
  if(resources().go){
    await registerGoRoutes(app, prisma);
    await registerGoCounterfactualRoutes(app);
  }else{
    app.all('/api/go/*',async(_request,reply)=>reply.code(503).send({success:false,error:'GO_RESOURCES_NOT_INSTALLED'}));
  }
  // Fastify close is reached on SIGTERM/SIGINT as well as deliberate restarts.
  // Abort first: changing the DB status alone leaves an OpenAI-compatible model
  // server free to keep generating after its evaluator has gone away.
  app.addHook('onClose', async () => {
    for (const runId of [...evalControllers.keys()]) {
      abortEvaluationRequests(runId, 'ZXBench server is shutting down');
    }
  });
  // ===== 健康检查 =====
  app.get('/api/health', async () => {
    // executionLog：进程级执行日志路径（R1）。部署与排障时先看这里，
    // 避免再次出现「跑分异常但日志全丢、无法归因」。
    // graderPaper：当前已加载评卷表的内容指纹（R3）。评卷表按文件 sha256 自动重载，
    // 所以这里读到的一定是磁盘上最新的那一份。排查「题面是新的、评分项却是旧的」时，
    // 把它与 math-candidates.json 实际 sha256 前 16 位对照即可定位；判分守卫
    // （ultraBatchPartEvaluator）也会用同一指纹做一致性校验，不一致时按环境错误隔离。
    let graderPaper: { identity: string; version: string; parts: number } | { error: string };
    try {
      const paper = buildExamPaper();
      graderPaper = { identity: paperSourceIdentity(), version: paperSourceVersion(), parts: paper.parts.length };
    } catch (err) {
      graderPaper = { error: err instanceof Error ? err.message : String(err) };
    }
    return {
      status: 'ok', version: applicationVersion, buildTime: process.env.BUILD_TIME || 'dev',
      executionLog: getExecutionLogPath(),
      generationDiagnostics: { version: 1, traceDirectory: process.env.ZXB_GENERATION_TRACE_DIR, automaticLoopStop: false },
      graderPaper,
    };
  });

  // ===== 版本信息（部署验证用） =====
  app.get('/api/version', async () => {
    const now = new Date().toISOString();
    return {
      version: applicationVersion,
      buildTime: process.env.BUILD_TIME || 'dev',
      serverStartTime: serverStartTime,
      uptimeSeconds: serverStartTime ? Math.round((Date.now() - serverStartTime.getTime()) / 1000) : 0,
      nodeVersion: process.version,
      features: {
        reasoningModelSupport: true,
        multiLevelRetry: true,      // orchestrator: 8192→16384→32768→65536
        judgeJsonRepair: false,
        qualityReport: true,         // 跑后自动诊断
        aiReportGeneration: true,    // AI 评测分析报告生成
        modelCompareReport: true,    // 模型对比报告生成
      },
    };
  });

  // ===== 模型配置 =====
  /** 连通性测试：用小请求验证模型端点可用（模型 ID/密钥/网络任一出错即失败） */
  async function testModelConnectivity(cfg: { name: string; provider: string; baseUrl: string; apiKey?: string; reasoningModel?: boolean }): Promise<{ ok: boolean; latencyMs?: number; error?: string; requiresTemperatureOne?: boolean }> {
    const start = Date.now();
    const baseConfig = {
      id: 'connectivity-test',
      name: cfg.name,
      provider: cfg.provider,
      baseUrl: cfg.baseUrl,
      apiKey: cfg.apiKey,
      defaultParams: {},
      reasoningModel: cfg.reasoningModel === true,
    };
    // 温度候选：推理模型（Kimi K3/DeepSeek-R1 等只接受 temperature=1）优先 1，普通模型优先 0。
    // 若返回 temperature 不合法（如 "only 1 is allowed"），自动换另一个温度重试。
    const temperatureCandidates = cfg.reasoningModel ? [1, 0] : [0, 1];
    let lastError = '';
    let requiresTemperatureOne = false;
    for (const temperature of temperatureCandidates) {
      try {
        const resp = await callModel({
          config: baseConfig,
          params: { maxTokens: 16, temperature },
          userPrompt: '请回复: OK',
        });
        if (!resp.content && !resp.reasoningContent) {
          return { ok: false, error: '端点返回了空响应，请检查模型 ID 是否正确' };
        }
        return { ok: true, latencyMs: Date.now() - start, requiresTemperatureOne };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        lastError = msg;
        // 仅当是 temperature 相关错误时才换候选重试；其它错误（404/401/网络等）直接跳出
        if (!/temperature/i.test(msg)) break;
        // 拒绝了 temperature=0 且用 1 重试成功 → 该模型强制 temperature=1（如 Kimi K3）
        if (temperature === 0) requiresTemperatureOne = true;
      }
    }
    const msg = lastError;
    // 常见错误给出可读提示
    if (msg.includes('404')) {
      return { ok: false, error: `连接失败：模型 ID “${cfg.name}” 在该端点不存在（404）。请核对平台文档中的真实模型 ID（通常是小写连字符格式，如 qwen3.8-max，而非显示名称）。原始错误: ${msg.slice(0, 200)}` };
    }
    if (msg.includes('401') || msg.includes('403')) {
      return { ok: false, error: `连接失败：API Key 无效或无权限（${msg.slice(0, 120)}）` };
    }
    return { ok: false, error: `连接失败: ${msg.slice(0, 300)}` };
  }

  /** 独立的连通性测试接口（前端可预检，不落库） */
  app.post('/api/models/test', async (request) => {
    const body = request.body as { name?: string; provider?: string; baseUrl?: string; apiKey?: string; reasoningModel?: boolean };
    if (!body.name || !body.baseUrl) {
      return { success: false, error: '模型名称和 Base URL 为必填项' };
    }
    const result = await testModelConnectivity({ name: body.name, provider: body.provider || 'openai', baseUrl: body.baseUrl, apiKey: body.apiKey, reasoningModel: body.reasoningModel });
    return result.ok
      ? { success: true, data: { latencyMs: result.latencyMs } }
      : { success: false, error: result.error };
  });

  app.get('/api/models', async () => {
    try {
      const models = await prisma.modelConfig.findMany();
      return { success: true, data: models.map(deserializeModelMasked) };
    } catch (err) {
      return { success: false, error: `获取模型列表失败: ${err instanceof Error ? err.message : String(err)}` };
    }
  });

  app.post('/api/models', async (request, reply) => {
    try {
      const body = request.body as Partial<ModelConfig> & { modelType?: string; reasoningModel?: boolean };
      if (!body.name || !body.baseUrl) {
        return reply.status(400).send({ success: false, error: '模型名称和 Base URL 为必填项' });
      }
      // AI Judge 强制连通性预检：测试不通过拒绝落库，防止整批评测因 Judge 配置错误作废
      let requiresTemperatureOne = false;
      if (body.modelType === 'judge') {
        const test = await testModelConnectivity({
          name: body.name,
          provider: body.provider || 'openai',
          baseUrl: body.baseUrl,
          apiKey: body.apiKey,
          reasoningModel: body.reasoningModel,
        });
        if (!test.ok) {
          console.warn(`[ModelConfig] AI Judge 添加被拒绝（连通性测试失败）: ${body.name} @ ${body.baseUrl} — ${test.error}`);
          return reply.status(400).send({ success: false, error: test.error });
        }
        requiresTemperatureOne = test.requiresTemperatureOne === true;
        if (requiresTemperatureOne && !body.reasoningModel) {
          console.warn(`[ModelConfig] ${body.name} 仅接受 temperature=1，已自动标记为推理模型`);
        }
        console.log(`[ModelConfig] AI Judge 连通性测试通过: ${body.name} @ ${body.baseUrl} (${test.latencyMs}ms)`);
      }
      const model = await prisma.modelConfig.create({
        data: {
          name: body.name,
          displayName: body.displayName || null, // 模型名称（显示名），null 时前端显示 name（模型 ID）
          provider: body.provider || 'openai',
          baseUrl: body.baseUrl,
          apiKey: body.apiKey ? encryptApiKey(body.apiKey) : null,
          defaultParams: JSON.stringify(body.defaultParams || {}),
          modelType: body.modelType === 'judge' ? 'judge' : 'tested',
          reasoningModel: body.reasoningModel === true || requiresTemperatureOne,
        },
      });
      return { success: true, data: deserializeModelMasked(model) };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return reply.status(500).send({ success: false, error: `添加模型失败: ${msg}` });
    }
  });

  app.delete('/api/models/:id', async (request, reply) => {
    try {
      const { id } = request.params as { id: string };
      const references = await prisma.evalRun.count({ where: { modelConfigId: id } });
      if (references) return reply.status(409).send({ success: false, error: references + ' 条评测记录引用该模型，请先删除相关运行。' });
      const runs = await prisma.evalRun.findMany({ select: { config: true } });
      const judgeReferences = runs.filter(run => parseStoredJson<EvalRunConfig>(run.config, {} as EvalRunConfig).judgeModelConfigId === id).length;
      if (judgeReferences) return reply.status(409).send({ success: false, error: judgeReferences + ' 条评测记录绑定该 Judge，请先删除相关运行。' });
      // The database foreign key remains authoritative if a run races this check.
      await prisma.modelConfig.delete({ where: { id } });
      return { success: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return reply.status((err as { code?: string }).code === 'P2003' ? 409 : 500).send({ success: false, error: (err as { code?: string }).code === 'P2003' ? '模型仍被评测记录引用，请先删除相关运行。' : `删除失败: ${msg}` });
    }
  });

  // 编辑模型（主要修改模型名称 displayName，也可修改 name/baseUrl/apiKey/reasoningModel）
  app.patch('/api/models/:id', async (request, reply) => {
    try {
      const { id } = request.params as { id: string };
      const body = request.body as Partial<ModelConfig> & { modelType?: string; reasoningModel?: boolean };
      const existing = await prisma.modelConfig.findUnique({ where: { id } });
      if (!existing) {
        return reply.status(404).send({ success: false, error: '模型不存在' });
      }
      // 只更新传入的字段
      const data: {
        name?: string; displayName?: string | null; provider?: string;
        baseUrl?: string; apiKey?: string | null; reasoningModel?: boolean;
      } = {};
      if (body.displayName !== undefined) data.displayName = body.displayName || null;
      if (body.name !== undefined && body.name) data.name = body.name;
      if (body.provider !== undefined) data.provider = body.provider;
      if (body.baseUrl !== undefined && body.baseUrl) data.baseUrl = body.baseUrl;
      if (body.apiKey !== undefined) data.apiKey = body.apiKey ? encryptApiKey(body.apiKey) : null;
      if (body.reasoningModel !== undefined) data.reasoningModel = body.reasoningModel;
      if (Object.keys(data).length === 0) {
        return reply.status(400).send({ success: false, error: '没有可更新的字段' });
      }
      const model = await prisma.modelConfig.update({ where: { id }, data });
      return { success: true, data: deserializeModelMasked(model) };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return reply.status(500).send({ success: false, error: `更新模型失败: ${msg}` });
    }
  });

  // ===== 评测运行 =====
  app.get('/api/runs/overview', async () => ({ success: true, data: await listRunOverviews(prisma) }));

  // Snapshot only the IDs. A single Prisma result or JSON string can exceed V8's string limit.
  app.get('/api/runs', async (request, reply) => {
    const { status } = request.query as { status?: string };
    const ids = await prisma.evalRun.findMany({
      where: status ? { status } : undefined,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true },
    });
    async function* history() {
      yield '{"success":true,"data":[';
      let separator = '';
      for (let i = 0; i < ids.length; i += 8) {
        const runs = await prisma.evalRun.findMany({
          where: { id: { in: ids.slice(i, i + 8).map(row => row.id) } },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          include: { modelConfig: true, results: { select: { id: true, scenarioId: true, startedAt: true, finishedAt: true, outputMetadata: true } } },
        });
        for (const run of runs) {
          const parsedManifest = run.manifest ? (JSON.parse(run.manifest) as RunManifest) : null;
          const redactedItem = redactExportForRun({
            ...run,
            config: JSON.parse(run.config),
            manifest: parsedManifest,
            summary: {
              ...parseStoredJson<Record<string, unknown>>(run.summary, {}),
              ...aggregateCandidateMetrics(selectLatestScenarioResults(run.results)),
              consumedCandidateMetrics: aggregateCandidateMetrics(run.results, { consumed: true }),
            },
            results: undefined,
            modelConfig: deserializeModelMasked(run.modelConfig),
          }, parsedManifest?.benchmarkPack?.scenarios);
          yield separator + JSON.stringify(redactedItem);
          separator = ',\n';
        }
      }
      yield ']}';
    }
    return reply.type('application/json; charset=utf-8').send(Readable.from(history()));
  });

  app.get('/api/runs/monitor', async () => {
    const select = {
      id: true, name: true, status: true, groupName: true, updatedAt: true,
      modelConfig: { select: { name: true, displayName: true } },
    } as const;
    const retries = new Map([...activeScenarioRetries].map(([id, scenarios]) => [id, [...scenarios]]));
    const retryRunIds = [...retries.keys()];
    const [running, retrying, paused, recent] = await Promise.all([
      prisma.evalRun.findMany({
        where: { status: { in: ['running', 'pending'] }, id: { notIn: retryRunIds } },
        orderBy: { updatedAt: 'desc' }, take: 12, select,
      }),
      retryRunIds.length ? prisma.evalRun.findMany({ where: { id: { in: retryRunIds } }, select }) : [],
      prisma.evalRun.findMany({
        where: { status: 'paused', id: { notIn: retryRunIds } },
        orderBy: { updatedAt: 'desc' }, take: 6, select,
      }),
      prisma.evalRun.findMany({
        where: { status: { in: ['completed', 'failed', 'cancelled'] }, id: { notIn: retryRunIds } },
        orderBy: { updatedAt: 'desc' }, take: 8, select,
      }),
    ]);
    const active = [
      ...retrying.map(run => {
        const scenarios = retries.get(run.id)!;
        return { ...run, retrying: scenarios.map(([id]) => id), updatedAt: scenarios.at(-1)![1] };
      }).sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime()),
      ...running,
    ];
    return { success: true, data: { active, paused, recent } };
  });

  app.get('/api/runs/:id/monitor', async (request, reply) => {
    const { id } = request.params as { id: string };
    const run = await prisma.evalRun.findUnique({
      where: { id },
      select: {
        id: true, name: true, status: true, config: true, createdAt: true,
        parentRunId: true, groupName: true, summary: true,
        modelConfig: { select: { name: true, displayName: true, provider: true, defaultParams: true } },
      },
    });
    if (!run) return reply.status(404).send({ success: false, error: '评测不存在' });
    const [rows, groupRuns] = await Promise.all([
      prisma.scenarioResult.findMany({
        where: { evalRunId: id },
        orderBy: { finishedAt: 'desc' },
        take: 80,
        select: { scenarioId: true, environmentError: true, totalScore: true },
      }),
      run.groupName ? prisma.evalRun.findMany({
        where: { groupName: run.groupName },
        orderBy: { createdAt: 'asc' },
        select: { id: true, name: true, status: true, dimensionFilter: true },
      }) : [],
    ]);
    const results = new Map<string, typeof rows[number]>();
    for (const row of rows) if (!results.has(row.scenarioId)) results.set(row.scenarioId, row);
    const config = parseStoredJson<EvalRunConfig | null>(run.config, null);
    const modelParams = parseStoredJson<Record<string, unknown>>(run.modelConfig.defaultParams, {});
    const summary = parseStoredJson<Record<string, unknown>>(run.summary, {});
    const { name, displayName, provider } = run.modelConfig;
    return { success: true, data: {
      id, name: run.name, status: run.status, createdAt: run.createdAt,
      retrying: [...(activeScenarioRetries.get(id)?.keys() ?? [])],
      parentRunId: run.parentRunId, groupName: run.groupName,
      config: { maxTokens: config?.maxTokens, auditVersion: config?.auditVersion,
        outputLimitPolicy: (config as Record<string, unknown> | null)?.outputLimitPolicy },
      modelConfig: { name, displayName, provider, defaultParams: { outputLimitPolicy: modelParams.outputLimitPolicy } },
      summary: { averageScore: summary.averageScore, dimensionAverages: summary.dimensionAverages },
      results: [...results.values()],
      groupRuns: groupRuns.map(row => ({ ...row, dimensionFilter: parseStoredJson<string[] | undefined>(row.dimensionFilter, undefined) })),
    } };
  });

  app.get('/api/runs/:id', async (request) => {
    const { id } = request.params as { id: string };
    const run = await prisma.evalRun.findUnique({
      where: { id },
      include: {
        modelConfig: true,
        results: { orderBy: { startedAt: 'asc' } },
      },
    });
    if (!run) return { success: false, error: 'Run not found' };
    const latestResults = selectLatestScenarioResults(run.results);
    const runConfig = JSON.parse(run.config) as EvalRunConfig;
    const manifest = run.manifest ? JSON.parse(run.manifest) as RunManifest : null;
    const go60 = runConfig.benchmarkSuite === 'go_six_60' ? go60Axes.map(([axis,title])=>{
      const ids=new Set((manifest?.benchmarkPack?.scenarios??[]).filter(s=>s.category==='go60_'+axis).map(s=>s.id));
      const measured=latestResults.filter(r=>ids.has(r.scenarioId)&&!r.environmentError);
      return {title,count:ids.size,completed:measured.length,
        average:measured.length ? measured.reduce((sum,r)=>sum+r.totalScore,0)/measured.length : null};
    }) : undefined;
    return {
      success: true,
      data: redactExportForRun({
        ...run,
        config: runConfig,
        manifest,
        archivedSummary: run.summary ? JSON.parse(run.summary) : null,
        summary: manifest?.benchmarkPack ? {
          ...parseStoredJson<Record<string,unknown>>(run.summary,{}),
          averageScore: completeAssessment(latestResults,manifest.benchmarkPack.scenarios).averageScore,
          scorePolicy: 'complete-fixed-denominator-v3',
        } : run.summary ? JSON.parse(run.summary) : null,
        modelConfig: deserializeModelMasked(run.modelConfig),
        results: latestResults.map(deserializeResult),
        go60,
        resultHistoryCount: run.results.length,
        referenceAnswerWarnings: referenceAnswerWarnings(latestResults),
      }, manifest?.benchmarkPack?.scenarios),
    };
  });

  /** 实时修改运行配置（生成额度 maxTokens 等）。运行中：后续题目立即生效；已完成：保存供重算/重跑 */
  app.patch('/api/runs/:id/config', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as { maxTokens?: number };
    const run = await prisma.evalRun.findUnique({ where: { id } });
    if (!run) return reply.status(404).send({ success: false, error: '评测不存在' });

    const config = JSON.parse(run.config) as Record<string, unknown>;
    if (config.auditVersion === 1) return reply.status(409).send({ success: false, error: 'Audited run parameters are frozen; create a new run to change the token budget.' });
    if (typeof body.maxTokens !== 'number' || body.maxTokens < 256) {
      return reply.status(400).send({ success: false, error: 'maxTokens 必须是不小于 256 的数字' });
    }
    const prev = config.maxTokens;
    config.maxTokens = body.maxTokens;
    await prisma.evalRun.update({ where: { id }, data: { config: JSON.stringify(config) } });

    // 运行中：更新控制器持有的配置引用，后续题目立即生效（无需重启）
    const ctrl = evalControllers.get(id);
    if (ctrl && ctrl.config) {
      ctrl.config.maxTokens = body.maxTokens;
    }

    const isActive = run.status === 'running' || run.status === 'pending' || run.status === 'paused';
    return {
      success: true,
      data: {
        maxTokens: config.maxTokens,
        notice: isActive
          ? `已更新（${prev} → ${body.maxTokens}），后续题目立即生效；已完成的题目不受影响。`
          : `已保存（${prev} → ${body.maxTokens}），该评测已结束，将在重算/重跑时生效。`,
      },
    };
  });

  /** 组结果聚合 — 返回同组所有运行的题级最新结果 */
  app.get('/api/runs/:id/group-results', async (request) => {
    const { id } = request.params as { id: string };
    const run = await prisma.evalRun.findUnique({ where: { id }, include: { modelConfig: true } });
    if (!run) return { success: false, error: 'Run not found' };

    // 获取同组所有运行ID
    const groupName = run.groupName;
    const siblingRuns = groupName
      ? await prisma.evalRun.findMany({ where: { groupName }, select: { id: true, status: true } })
      : [{ id: run.id, status: run.status }];
    const runIds = siblingRuns.map((r) => r.id);

    // 重试、恢复和 Judge-only 补评产生历史行；最后完成的行才是题级主结果。
    const allResults = await prisma.scenarioResult.findMany({
      where: { evalRunId: { in: runIds } },
      orderBy: { startedAt: 'asc' },
    });

    const results = selectLatestScenarioResults(allResults);

    // 反序列化
    const deserialized = results.map(deserializeResult);

    // Older results predate the diagnostic content axis. Derive it for display
    // only when the stored scenario hash matches today's reference contract;
    // never rewrite historical scores or reinterpret a changed question.
    const mathIds = [...new Set(results.filter(r => r.dimension === 'reasoning_math').map(r => r.scenarioId))];
    const mathDefinitions = mathIds.length
      ? await prisma.scenarioDefinition.findMany({ where: { id: { in: mathIds } } }) : [];
    const mathById = new Map(mathDefinitions.map(row => [row.id, row]));
    for (const result of deserialized) {
      if (result.axisScores.content_accuracy != null) continue;
      const definition = mathById.get(result.scenarioId);
      if (definition?.grader !== 'exact_answer_line' || result.scenarioHash !== definition.scenarioHash) continue;
      const accuracy = scoreExactAnswerContent(decodeScenario(definition), result.modelOutput);
      if (accuracy === null) continue;
      result.axisScores.content_accuracy = accuracy;
      result.axisEvidence = { ...result.axisEvidence, content_accuracy: 'rule' };
    }

    // 计算评测起止时间（跨所有子运行）
    let evalStartedAt: Date | null = null;
    let evalFinishedAt: Date | null = null;
    for (const r of allResults) {
      if (!evalStartedAt || r.startedAt < evalStartedAt) evalStartedAt = r.startedAt;
      if (!evalFinishedAt || r.finishedAt > evalFinishedAt) evalFinishedAt = r.finishedAt;
    }

    const frozenScenarios = benchmarkSnapshotFromManifest(run.manifest);
    const runRows = allResults.filter(row => row.evalRunId === run.id);
    const runConfig = JSON.parse(run.config) as EvalRunConfig;
    const frozenIds = frozenScenarios?.map(scenario => scenario.id);
    const refusals = run.status === 'completed' && frozenScenarios && runConfig.inferenceProtocolVersion === 1 && !runConfig.candidatePlan
      ? recoverableCandidateRefusalIds(runRows) : new Set<string>();
    const connectionRecoveryCount = frozenScenarios?.filter(s => refusals.has(s.id) &&
      !s.category?.includes('progressive') && !(s.requirements as { groupId?: string } | undefined)?.groupId).length ?? 0;
    const connectionRecoveryBlock = run.status === 'completed' && !connectionRecoveryCount && runRows.some(hasRecordedCandidateRefusal)
      ? runConfig.inferenceProtocolVersion !== 1 ? 'legacy_protocol'
        : !frozenScenarios ? 'missing_snapshot' : runConfig.candidatePlan ? 'candidate_plan' : 'insufficient_evidence'
      : undefined;

    return {
      success: true,
      data: redactExportForRun({
        runId: run.id,
        runName: run.name,
        measurement: frozenIds ? summarizeMeasurements(selectLatestScenarioResults(runRows).filter(row => frozenIds.includes(row.scenarioId)), frozenIds.length) : undefined,
        connectionRecoveryCount,
        connectionRecoveryBlock,
        benchmarkPackHash: run.manifest ? (JSON.parse(run.manifest) as RunManifest).benchmarkPack?.hash : undefined,
        status: run.status,
        groupName,
        totalRuns: siblingRuns.length,
        totalResults: deserialized.length,
        ...(JSON.parse(run.config).benchmarkSuite === 'go_freeboard' ? {
          freeboard:{model:run.modelConfig.name,planned:run.manifest?(JSON.parse(run.manifest) as RunManifest).benchmarkPack?.scenarios.length:0,
            rows:selectLatestScenarioResults(allResults.filter(row=>row.evalRunId===run.id)).map(deserializeResult).map(r=>({id:r.scenarioId,axes:r.axisScores??{}}))}
        } : {}),
        ...(JSON.parse(run.config).benchmarkSuite === 'go_six' ? {
          goSixProfile:sixRunProfile(run.manifest ? (JSON.parse(run.manifest) as RunManifest).benchmarkPack?.hash : undefined,
            selectLatestScenarioResults(allResults.filter(row=>row.evalRunId===run.id)).map(deserializeResult)),
        } : {}),
        ...(JSON.parse(run.config).benchmarkSuite === 'go_iter17' ? {
          goReadingProfile: goRunProfile(run.manifest ? (JSON.parse(run.manifest) as RunManifest).benchmarkPack?.hash : undefined,
            selectLatestScenarioResults(allResults.filter(row => row.evalRunId === run.id)).map(deserializeResult)),
        } : {}),
        modelConfig: deserializeModelMasked(run.modelConfig),
        config: JSON.parse(run.config),
        archivedSummary: run.summary ? JSON.parse(run.summary) : null,
        summary: frozenScenarios ? {
          ...parseStoredJson<Record<string,unknown>>(run.summary,{}),
          averageScore: completeAssessment(selectLatestScenarioResults(runRows),frozenScenarios).averageScore,
          scorePolicy: 'complete-fixed-denominator-v3',
        } : run.summary ? JSON.parse(run.summary) : null,
        results: deserialized,
        qualityReport: analyzeRunQuality(results, results.length),
        referenceAnswerWarnings: referenceAnswerWarnings(allResults),
        evalStartedAt,
        evalFinishedAt,
      }, frozenScenarios),
    };
  });

  // 创建并启动评测运行
  app.get('/api/scenarios/eligibility', async () => {
    const rows = await prisma.scenarioDefinition.findMany({ where: { status: 'valid' } });
    return { success: true, data: rows.map(row => {
      try { return { id: row.id, ...releasedEligibility(decodeScenario(row)) }; }
      catch (err) { return { id: row.id, eligible: false, reasons: [String(err)] }; }
    }) };
  });

  app.get('/api/scenarios/quality', async () => ({success:true,data:releaseQuality([...releasedBenchmark().byId.values()])}));

  app.get('/api/scenarios/anchor-pack', async (_request, reply) => {
    try {
      const packUrl = new URL('../../../../data/scenarios/anchor-pack-66.json', import.meta.url);
      const pack = JSON.parse(fs.readFileSync(packUrl, 'utf8'));
      return { success: true, data: pack };
    } catch (err) {
      return reply.status(404).send({ success: false, error: `锚点抽检包不可用: ${String(err)}` });
    }
  });

  function officeAnchorPack(frozenScenarios?: Scenario[]) {
    const file = new URL('../../../../data/scenarios/anchor-pack-66-office.json', import.meta.url);
    const pack = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      packId: string; officeSuite: FileSuite; officeReleaseSha256: string;
      sourcePackSha256?: string; originPackId?: string;
      totalTasks: number; generalIds: string[]; officeIds: string[];
      entries: Array<{id: string; dimension: string; displayDimension: string; difficulty: string;
        scenarioHash?: string; title?: string}>;
    };
    const source = new Map((frozenScenarios ?? [...releasedBenchmark().byId.values()]).map(scenario => [scenario.id, scenario]));
    const entries = pack.entries.map(entry => {
      if (entry.dimension === 'office') return entry;
      const scenario = source.get(entry.id);
      if (!scenario) throw new Error('Office anchor scenario missing from its selected source: ' + entry.id);
      return { ...entry, scenarioHash: scenario.scenarioHash };
    });
    if (entries.every((entry, index) => entry.scenarioHash === pack.entries[index].scenarioHash)) return pack;
    const sourcePackSha256 = createHash('sha256').update(JSON.stringify(entries)).digest('hex');
    return { ...pack, entries, originPackId: pack.packId, sourcePackSha256,
      packId: pack.packId + '+contracts-' + sourcePackSha256.slice(0, 12) };
  }

  app.get('/api/scenarios/anchor-pack/office', async () => ({ success: true, data: officeAnchorPack() }));
  app.get('/api/runs/batch/:groupName/anchor-office', async (request) => {
    const { groupName } = request.params as { groupName: string };
    const currentPack = officeAnchorPack();
    const runs = await prisma.evalRun.findMany({
      where: { groupName },
      orderBy: { createdAt: 'asc' },
      select: { id: true, manifest: true, modelConfig: { select: { name: true, displayName: true, baseUrl: true } } },
    });
    const frozen = runs.map(run => benchmarkSnapshotFromManifest(run.manifest)).find(scenarios =>
      scenarios && currentPack.generalIds.every(id => scenarios.some(scenario => scenario.id === id)));
    const pack = frozen ? officeAnchorPack(frozen) : currentPack;
    const general = pack.entries.filter(entry => entry.dimension !== 'office');
    const dimensionIds = [...new Set(pack.entries.map(entry => entry.displayDimension))];
    const packDetails = { officeIds: pack.officeIds, packId: pack.packId, generalTotal: general.length, dimensionIds };
    const compatible = runs.flatMap(run => {
      const scenarios = benchmarkSnapshotFromManifest(run.manifest);
      if (!scenarios) return [];
      const byId = new Map(scenarios.map(scenario => [scenario.id, scenario.scenarioHash]));
      return general.every(entry => byId.get(entry.id) === entry.scenarioHash) ? [{run, scenarios}] : [];
    });
    if (!compatible.length) return { success: true, data: { ...packDetails, models: [] } };
    const workflow = new OfficeWorkflow();
    const legacyAgentDimensions = ['agent_workflow', 'agent_loop'];
    const [archive, results] = await Promise.all([
      officeFileResults(id => workflow.call('get', { id }), pack.officeSuite, true),
      prisma.scenarioResult.findMany({
        where: { evalRunId: { in: compatible.map(({ run }) => run.id) },
          OR: [{ scenarioId: { in: pack.generalIds } }, { dimension: { in: legacyAgentDimensions } }] },
        select: { id: true, evalRunId: true, scenarioId: true, dimension: true, totalScore: true, environmentError: true,
          evidence: true, modelOutput: true, outputMetadata: true, startedAt: true, finishedAt: true },
      }),
    ]);
    const officeCompatible = Boolean(archive) && (
      archive!.releaseHash === pack.officeReleaseSha256
      || Boolean(archive!.releaseHashes?.includes(pack.officeReleaseSha256))

    );
    const officeRows = officeCompatible ? archive!.runs : [];
    const generalIds = new Set(pack.generalIds);
    const models = await Promise.all(compatible.map(async ({run, scenarios}) => {
      const recent = selectLatestScenarioResults(results.filter(result => result.evalRunId === run.id));
      const selected = recent.filter(result => generalIds.has(result.scenarioId));
      const measured = selected.filter(result => !classifyEngineeringFailure(result));
      const anchorScenarios = projectAnchorScenarios(scenarios.filter(scenario => generalIds.has(scenario.id)));
      const dimensions = await computeDifficultyWeightedDimAvgs(measured, anchorScenarios);
      const legacyAgentResults = recent.filter(row => legacyAgentDimensions.includes(row.dimension));
      const legacyDimensions = await computeDifficultyWeightedDimAvgs(legacyAgentResults, scenarios);
      const agentScore = dimensions.get('agent_workflow') ?? null;
      const profile = officeProfile(run.modelConfig.name,run.modelConfig.baseUrl);
      const batch = officeAnchorBatch(officeRows,pack.officeIds,profile);
      const office = pack.officeIds.map(id => ({id, score:batch?.scores.get(id)??null}));
      const officeScores = office.filter(row => row.score != null);
      const officeDifficulty = new Map(pack.entries.filter(entry => entry.dimension === 'office')
        .map(entry => [entry.id,entry.difficulty]));
      const officeScore = officeScores.length === pack.officeIds.length
        ? computeDifficultyWeightedDimAvgsPure(officeScores.map(row => ({
          scenarioId:row.id,dimension:'office',totalScore:row.score!,
        })), officeDifficulty).get('office') ?? null
        : null;
      const combined = measured.length === general.length && officeScore !== null
        ? officeComposite(Object.fromEntries(dimensions),officeScore)
        : null;
      const dimensionAverages = Object.fromEntries(dimensionIds.map(dim => [dim,
        dim === 'agent_execution' ? agentScore : dim === 'office' ? officeScore : dimensions.get(dim) ?? null,
      ]));
      const passCount = measured.filter(passesTaskThreshold).length
        + officeScores.filter(row => row.score! >= 60).length;
      return {runId:run.id, name:run.modelConfig.displayName || run.modelConfig.name,
        generalCompleted:selected.length, generalMeasured:measured.length, officeCompleted:officeScores.length, office, officeBatchId:batch?.batchId,
        originalAgentCount:legacyAgentResults.length,
        originalAgentScore:legacyDimensions.get('agent_workflow') ?? null,
        agentScore, officeScore, compositeScore:combined?.averageScore ?? null, dimensionAverages, passCount};
    }));
    return { success: true, data: { ...packDetails, models } };
  });

  // Read-only selection audit: freeze the same pack used by create/batch,
  // without creating a run or making any candidate/Judge request.
  app.post('/api/runs/preview', async (request, reply) => {
    try {
      const body = (request.body ?? {}) as Partial<CreateEvalRunRequest>;
      const config = selectionConfig({ ...DEFAULT_EVAL_CONFIG, ...body.config }, body);
      const selectedPack = await selectBenchmarkPack(config, body.dimensionIds);
      const { pack, configNotice } = applyHoldoutToPack(selectedPack, config, body.dimensionIds);
      const publicScenarios = pack.scenarios.filter((s) => (s as Scenario & { holdoutPartition?: string }).holdoutPartition !== 'private');
      const privateHoldoutCount = pack.scenarios.length - publicScenarios.length;
      const sources = new Set(pack.scenarios.map(s => s.benchmarkSource?.id ?? s.id));
      const developmentRevision=(pack as BenchmarkPack & {developmentRevision?:unknown}).developmentRevision;
      const scopeMetadata = config.benchmarkSuite ? { benchmarkSuite: config.benchmarkSuite }
        : developmentRevision ? { developmentRevision } : releasedBenchmark().metadata;
      return { success: true, data: { ...scopeMetadata, sourceQuestionCount: sources.size,
        executionInstanceCount: pack.scenarios.length, benchmarkPackHash: pack.hash, hash: pack.hash, count: pack.scenarios.length,
        privateHoldoutCount, configNotice, config,
        needsLocalMaterial: pack.scenarios.filter(s=>(s.requirements as {requiresLocalMaterial?:boolean}|undefined)?.requiresLocalMaterial===true).length,
        scenarioIds: publicScenarios.map(s => s.id),
        dimensionCounts: Object.fromEntries([...new Set(pack.scenarios.map(s => normalizeDimension(s.dimension)))].map(d =>
          [d,pack.scenarios.filter(s => normalizeDimension(s.dimension) === d).length])) } };
    } catch (error) { return reply.status(400).send({ success: false, error: String(error) }); }
  });

  app.post('/api/runs', async (request, reply) => {
    try {
      const body = request.body as CreateEvalRunRequest;
      const modelConfig = await prisma.modelConfig.findUnique({ where: { id: body.modelConfigId } });
      if (!modelConfig) {
        return reply.status(400).send({ success: false, error: '被测模型配置不存在' });
      }

      const runId = generateRunId();
      const config = selectionConfig({ ...DEFAULT_EVAL_CONFIG, ...body.config, auditVersion: 1 }, body);
      try{assertReviewedTreePausedCreation(config,body.startPaused);}
      catch(error){return reply.status(409).send({success:false,error:String(error)});}

      // 拉齐评测配置：推理模型强制 maxTokens 下限
      // （防止同一排行榜下不同模型评测条件不一致导致排名失真，如 27B 推理模型被 8192 预算系统性压低）
      let configNotice: string | null = null;
      let pack: BenchmarkPack;
      try {
        const selected = await selectBenchmarkPack(config, body.dimensionIds);
        const applied = applyHoldoutToPack(selected, config, body.dimensionIds);
        pack = applied.pack;
        configNotice = applied.configNotice;
      }
      catch (err) { return reply.status(400).send({ success: false, error: String(err) }); }
      const sourceBound=pack.scenarios.every(scenario=>qualifiedSourceContract(scenario));
      if (!sourceBound&&modelConfig.reasoningModel && (!config.maxTokens || config.maxTokens < 32768)) {
        config.maxTokens = 49152;
        configNotice = `推理模型 ${modelConfig.name} 的 maxTokens 低于 32768，已自动提升至 49152（拉齐评测配置，避免思考链截断压低分数）`;
      }
      // Bind any available Judge for semantic final-answer review, even when
      // generic mixed Judge scoring is disabled.
      const imageNotice = await preflightPackImages(pack.scenarios);
      const judgeOptions = await resolveJudgeOptionsForNewRun(config, body.judgeModelConfigId, pack);
      if (config.judgeEnabled && !judgeOptions) return reply.status(400).send({ success: false, error: 'Judge enabled but no Judge model configured' });
      const run = await prisma.evalRun.create({
        data: {
          id: runId,
          name: body.name || `Eval ${new Date().toLocaleString()}`,
          manifest: JSON.stringify(manifestForPack(runId, modelConfig, config, pack, judgeOptions)),
          modelConfigId: body.modelConfigId,
          config: JSON.stringify(config),
          status: body.startPaused === true ? 'paused' : 'pending',
          parentRunId: body.parentRunId || null,
          groupName: body.groupName || null,
          dimensionFilter: body.dimensionIds?.length > 0 ? JSON.stringify(body.dimensionIds) : null,
        },
      });

      reply.send({ success: true, data: { id: run.id, status: run.status, configNotice, imageNotice } });

      // A prerequisite-context binding must exist before the first worker can run.
      if (body.startPaused === true) return;

      // 注册控制器（带 completion promise）
      const ctrl0 = createEvalRunController();
      evalControllers.set(run.id, ctrl0);

      // 后台执行评测
      runEvaluation(run.id, modelConfig, config, judgeOptions).catch((err) => {
        console.error('Evaluation failed:', err);
        prisma.evalRun.update({
          where: { id: run.id },
          data: { status: 'failed' },
        }).catch(console.error);
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (err instanceof ScenarioSelectionError) return reply.status(400).send({ success: false, error: err.message });
      return reply.status(500).send({ success: false, error: `创建评测失败: ${msg}` });
    }
  });

  // ===== 多模型并行评测：一次请求并发启动多个不同模型的评测任务 =====
  /** Bind the selected Judge, or any available Judge, for final-answer review. */
  async function resolveJudgeOptionsForNewRun(config: EvalRunConfig, judgeModelConfigId: string | undefined, pack: BenchmarkPack): Promise<import('@zxbench/core').JudgeOptions | undefined> {
    // Freeze the new scope only on newly created runs; historical flags retain v1.
    config.semanticMeaningReviewPolicy = 'bounded-meaning-v3';
    const hasWorld = pack.scenarios.some(s => ((s.requirements as Record<string, unknown> | undefined)
      ?.executionWorld as { scoreMode?: string } | undefined)?.scoreMode === 'strict');
    const hasSafetyText = pack.scenarios.some(s => s.grader === 'canary_authority');
    if (!config.judgeEnabled && !hasWorld && !hasSafetyText) {
      config.semanticFinalReviewEnabled = false;
      return undefined;
    }
    const judgeRow = judgeModelConfigId
      ? await prisma.modelConfig.findUnique({ where: { id: judgeModelConfigId } })
      : await prisma.modelConfig.findFirst({ where: { modelType: 'judge' } });
    if (!judgeRow) {
      if (judgeModelConfigId) throw new Error('选定的 Judge 配置不存在');
      config.semanticFinalReviewEnabled = false;
      return undefined;
    }
    if (judgeRow.modelType !== 'judge') throw new Error('选定的 Judge 配置不是 AI Judge 模型');
    await verifyJudgeRecoveryConfigs([judgeRow], 60_000);
    config.judgeModelConfigId = judgeRow.id;
    config.semanticFinalReviewEnabled = true;
    console.log(`[Eval] Judge 模型已绑定: ${judgeRow.name} (${judgeRow.id})`);
    return {
      localModel: {
        id: judgeRow.id,
        name: judgeRow.name,
        provider: judgeRow.provider,
        baseUrl: judgeRow.baseUrl,
        apiKey: judgeRow.apiKey ? decryptApiKey(judgeRow.apiKey) : undefined,
        defaultParams: { outputLimitPolicy: 'provider-context' as const, ...JSON.parse(judgeRow.defaultParams) },
        reasoningModel: judgeRow.reasoningModel,
        modelType: 'judge',
      },
      escalationThreshold: config.escalationThreshold || 0.85,
      outputProtocol: 'judge_json_unbounded_v1',
    };
  }

  app.post('/api/runs/batch', async (request, reply) => {
    try {
      const body = request.body as CreateBatchEvalRunRequest;
      const requestedModelConfigIds = Array.isArray(body.modelConfigIds)
        ? body.modelConfigIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        : [];
      const modelConfigIds = [...new Set(requestedModelConfigIds)];
      if (modelConfigIds.length === 0) {
        return reply.status(400).send({ success: false, error: '请至少选择一个被测模型' });
      }
      if (modelConfigIds.length !== requestedModelConfigIds.length) {
        return reply.status(400).send({ success: false, error: '被测模型不能重复选择' });
      }
      const MAX_MODELS = 8;
      if (modelConfigIds.length > MAX_MODELS) {
        return reply.status(400).send({ success: false, error: `单次最多并发 ${MAX_MODELS} 个模型（当前 ${modelConfigIds.length} 个）` });
      }

      const groupName = body.groupName || `batch-${Date.now()}`;
      const config = selectionConfig({ ...DEFAULT_EVAL_CONFIG, ...body.config, auditVersion: 1 }, body);
      if(hasReviewedTreeRevision(config))return reply.status(409).send({success:false,error:'TREE_REVISION_BATCH_NOT_ADMITTED'});
      let pack: BenchmarkPack;
      try {
        const selected = await selectBenchmarkPack(config, body.dimensionIds);
        pack = applyHoldoutToPack(selected, config, body.dimensionIds).pack;
      }
      catch (err) { return reply.status(400).send({ success: false, error: String(err) }); }
      const imageNotice = await preflightPackImages(pack.scenarios);
      const judgeOptions = await resolveJudgeOptionsForNewRun(config, body.judgeModelConfigId, pack);
      if (config.judgeEnabled && !judgeOptions) return reply.status(400).send({ success: false, error: 'Judge enabled but no Judge model configured' });

      // 预校验所有模型配置（缺失的加入 skipped，不阻断其他模型启动）
      const modelRows = await prisma.modelConfig.findMany({ where: { id: { in: modelConfigIds } } });
      const rowById = new Map(modelRows.map((m) => [m.id, m]));

      const runs: BatchRunInfo[] = [];
      const skipped: Array<{ modelConfigId: string; reason: string }> = [];
      const pendingLaunch: Array<{
        runId: string;
        modelConfigRow: { id: string; name: string; provider: string; baseUrl: string; apiKey: string | null; defaultParams: string };
        cfg: EvalRunConfig;
        judgeOptions?: import('@zxbench/core').JudgeOptions;
      }> = [];

      for (const mcId of modelConfigIds) {
        const mc = rowById.get(mcId);
        if (!mc) {
          skipped.push({ modelConfigId: mcId, reason: '模型配置不存在' });
          continue;
        }
        // 逐模型拉齐评测配置：推理模型强制 maxTokens 下限（避免不同模型评测条件不一致）
        const modelCfg = { ...config } as EvalRunConfig;
        if (mc.reasoningModel && typeof modelCfg.maxTokens === 'number' && modelCfg.maxTokens < 32768) {
          modelCfg.maxTokens = 49152;
        }
        const runId = generateRunId();
        const runName = `${body.name ? body.name + ' · ' : ''}${mc.name}`;
        await prisma.evalRun.create({
          data: {
            id: runId,
            name: runName,
            manifest: JSON.stringify(manifestForPack(runId, mc, modelCfg, pack, judgeOptions)),
            modelConfigId: mcId,
            config: JSON.stringify(modelCfg),
            status: 'pending',
            parentRunId: null,
            groupName,
            dimensionFilter: body.dimensionIds?.length > 0 ? JSON.stringify(body.dimensionIds) : null,
          },
        });
        runs.push({ id: runId, modelConfigId: mcId, name: runName, status: 'pending' });
        pendingLaunch.push({ runId, modelConfigRow: mc, cfg: modelCfg, judgeOptions });
      }

      if (runs.length === 0) {
        return reply.status(400).send({
          success: false,
          error: '没有可启动的模型（所选模型均不存在）',
          data: { groupName, runs, skipped } as CreateBatchEvalRunResponse,
        });
      }

      // 立即返回批量任务信息，随后并发启动（不串行 await，保证各模型并行而非排队）
      const resp: CreateBatchEvalRunResponse = { groupName, runs, skipped };
      reply.send({ success: true, data: { ...resp, imageNotice } });

      // ===== 并发启动：每个模型独立的 runEvaluation，错误相互隔离 =====
      for (const item of pendingLaunch) {
        const ctrl = createEvalRunController();
        evalControllers.set(item.runId, ctrl);
        runEvaluation(item.runId, item.modelConfigRow, item.cfg, item.judgeOptions).catch((err) => {
          console.error(`[Batch] 模型 ${item.modelConfigRow.name} 评测失败:`, err);
          prisma.evalRun.update({ where: { id: item.runId }, data: { status: 'failed' } }).catch(console.error);
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (err instanceof ScenarioSelectionError) return reply.status(400).send({ success: false, error: err.message });
      return reply.status(500).send({ success: false, error: `批量创建评测失败: ${msg}` });
    }
  });

  // 取消评测
  app.post('/api/runs/:id/cancel', async (request) => {
    const { id } = request.params as { id: string };
    cancelEvaluation(id);
    await prisma.evalRun.update({ where: { id }, data: { status: 'cancelled' } });
    // 广播取消状态（保留进度数据）
    const cached = getLatestProgress(id);
    if (cached) {
      broadcastProgress({ ...cached, status: 'cancelled', current: undefined });
    }
    return { success: true };
  });

  // 暂停评测
  app.post('/api/runs/:id/pause', async (request) => {
    const { id } = request.params as { id: string };
    // 先检查当前状态，已完成/已取消的运行不允许暂停
    const run = await prisma.evalRun.findUnique({ where: { id }, select: { status: true } });
    if (!run) return { success: false, error: 'Run not found' };
    if (run.status === 'completed' || run.status === 'cancelled' || run.status === 'failed') {
      return { success: false, error: `Run is already ${run.status}` };
    }
    pauseEvaluation(id);
    await prisma.evalRun.update({ where: { id }, data: { status: 'paused' } });
    // 广播暂停状态（保留进度数据，不清空）
    const cached = getLatestProgress(id);
    if (cached) {
      broadcastProgress({
        ...cached,
        status: 'paused',
        currentStage: 'paused' as EvalStage,
        activeDimensions: [],
        currentScenarioId: undefined,
        currentDimension: undefined,
        currentCategory: undefined,
        currentDifficulty: undefined,
        currentLanguage: undefined,
        currentPromptPreview: undefined,
        current: undefined,
        currentScenarios: {},
      });
    }
    // 如果没有缓存数据，不广播空数据（前端会通过 REST API 获取）
    return { success: true };
  });

  // 继续评测（从中断处恢复）
  app.post('/api/runs/:id/resume', async (request, reply) => {
    const { id } = request.params as { id: string };
    const guardRun=await prisma.evalRun.findUnique({where:{id}});
    if(guardRun){try{assertReviewedTreeInactive(JSON.parse(guardRun.config),guardRun.manifest?JSON.parse(guardRun.manifest):null);}
      catch(error){return reply.status(409).send({success:false,error:String(error)});}}

    // 先检查是否是暂停状态（内存中有 controller）
    const ctrl = evalControllers.get(id);
    if (ctrl && ctrl.state === 'paused') {
      // 暂停期间配置/Judge 可能已在数据库中被修改；旧 worker 捕获的是旧快照，
      // 直接唤醒会继续用旧 hardTimeLimit/Judge。统一终止旧 worker，交由下方
      // runEvaluation 重新读取 DB 快照后恢复，避免“配置已改但内存仍旧”的隐性漂移。
      console.log(`[Resume] paused controller replaced with fresh DB snapshot for ${id}`);
      cancelEvaluation(id);
      await prisma.evalRun.update({ where: { id }, data: { status: 'failed' } });
    }

    // 防护：内存中已有运行中的控制器时拒绝重复 resume，
    // 避免双流水线叠加并发（曾导致 LM Studio 队列堆积、重复写入与资源浪费）
    if (ctrl && ctrl.state === 'running') {
      return reply.status(409).send({ success: false, error: '该评测已在运行中，无需重复恢复' });
    }

    // 否则是异常中断后的恢复（进程重启等）
    const run = await prisma.evalRun.findUnique({
      where: { id },
      include: { modelConfig: true },
    });
    if (!run) {
      return reply.status(404).send({ success: false, error: '评测不存在' });
    }
    // Legacy completed runs are only reopened by an explicit operator action.
    // Restrict recovery to the exact frozen scope and keep all original rows.
    const recover = (request.body as { recoverConnectionRefusals?: boolean } | undefined)?.recoverConnectionRefusals === true;
    let recoveryIds: Set<string> | undefined;
    if (recover && run.status === 'completed') {
      const frozen = run.manifest ? (JSON.parse(run.manifest) as RunManifest).benchmarkPack : undefined;
      const oldConfig = JSON.parse(run.config) as EvalRunConfig;
      if (!frozen || oldConfig.inferenceProtocolVersion !== 1 || oldConfig.candidatePlan) return reply.status(409).send({
        success: false, error: 'Recovery requires the current inference protocol and a frozen benchmark without a reserved candidate plan.',
      });
      verifyBenchmarkPack(frozen);
      const priorRows = await prisma.scenarioResult.findMany({ where: { evalRunId: id } });
      recoveryIds = recoverableCandidateRefusalIds(priorRows);
      const safeScope = new Set(frozen.scenarios.filter(s => !s.category?.includes('progressive') &&
        !(s.requirements as { groupId?: string } | undefined)?.groupId).map(s => s.id));
      recoveryIds = new Set([...recoveryIds].filter(s => safeScope.has(s)));
      if (!recoveryIds.size) return reply.status(409).send({
        success: false, error: 'No ungraded, unanswered standalone questions with a verified connection refusal were found.',
      });
    }
    // 允许 paused、failed 状态恢复；也允许 running 但控制器已丢失的孤儿恢复
    if (run.status !== 'paused' && run.status !== 'failed' && run.status !== 'running' && !recoveryIds?.size) {
      return reply.status(400).send({ success: false, error: `当前状态 ${run.status} 不可恢复` });
    }
    // running 状态但无控制器 → 孤儿运行，标记 failed 后允许恢复
    if (run.status === 'running') {
      await prisma.evalRun.update({ where: { id }, data: { status: 'failed' } });
    }

    // ===== DB 可写性检查：防止多实例导致 SQLite 只读锁定 =====
    try {
      await prisma.evalRun.update({ where: { id }, data: { updatedAt: new Date() } });
    } catch (dbErr) {
      const msg = dbErr instanceof Error ? dbErr.message : String(dbErr);
      console.error('[Resume] DB write test failed:', msg);
      return reply.status(500).send({
        success: false,
        error: `数据库写入失败（可能被其他进程锁定）：${msg}。请先停止所有服务器实例后重试。`,
      });
    }

    const config = JSON.parse(run.config) as EvalRunConfig;

    // 构建 Judge 配置（优先还原 run 创建时固化的 Judge，避免重启后 findFirst 选错）
    let judgeOptions: import('@zxbench/core').JudgeOptions | undefined;
    if (config.judgeEnabled || config.semanticFinalReviewEnabled) {
      const judgeRow = config.judgeModelConfigId
        ? await prisma.modelConfig.findUnique({ where: { id: config.judgeModelConfigId } })
        : await prisma.modelConfig.findFirst({ where: { modelType: 'judge' } });
      if (config.semanticFinalReviewEnabled && !judgeRow) throw new Error('Frozen semantic Judge configuration is missing');
      if (judgeRow && judgeRow.modelType !== 'judge') throw new Error('Frozen semantic Judge is not a Judge model');
      if (judgeRow) {
        judgeOptions = {
          localModel: {
            id: judgeRow.id,
            name: judgeRow.name,
            provider: judgeRow.provider,
            baseUrl: judgeRow.baseUrl,
            apiKey: judgeRow.apiKey ? decryptApiKey(judgeRow.apiKey) : undefined,
            defaultParams: { outputLimitPolicy: 'provider-context' as const, ...JSON.parse(judgeRow.defaultParams) },
            reasoningModel: judgeRow.reasoningModel,
            modelType: 'judge',
          },
          escalationThreshold: config.escalationThreshold || 0.85,
          outputProtocol: 'judge_json_unbounded_v1',
        };
      }
    }

    // 注册新控制器（替换可能存在的旧控制器）
    const resumeCtrl = createEvalRunController();
    evalControllers.set(run.id, resumeCtrl);

    // 后台恢复执行
    runEvaluation(run.id, run.modelConfig, config, judgeOptions, undefined, recoveryIds).catch((err) => {
      console.error('Resume evaluation failed:', err);
      prisma.evalRun.update({
        where: { id: run.id },
        data: { status: 'failed' },
      }).catch(console.error);
    });

    return { success: true, data: { id: run.id, status: 'resuming' } };
  });

  // ===== 添加维度并行测试：合并到同一 Run =====
  app.post('/api/runs/:id/fork', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { dimensionIds } = request.body as { dimensionIds?: string[] };

    if (!dimensionIds || dimensionIds.length === 0) {
      return reply.status(400).send({ success: false, error: '请选择要添加的维度' });
    }

    const parentRun = await prisma.evalRun.findUnique({
      where: { id },
      include: { modelConfig: true },
    });
    if (!parentRun) {
      return reply.status(404).send({ success: false, error: '父评测不存在' });
    }

    const config = JSON.parse(parentRun.config) as EvalRunConfig;
    try{assertReviewedTreeInactive(config,parentRun.manifest?JSON.parse(parentRun.manifest):null);}
    catch(error){return reply.status(409).send({success:false,error:String(error)});}
    if (parentRun.manifest && (JSON.parse(parentRun.manifest) as RunManifest).benchmarkPack) {
      return reply.status(409).send({ success: false, error: 'Frozen benchmark packs cannot add dimensions; create a separate run.' });
    }

    // 合并新维度到父运行的 dimensionFilter
    let existingFilter: string[] = [];
    if (parentRun.dimensionFilter) {
      try { existingFilter = JSON.parse(parentRun.dimensionFilter); } catch { /* ignore */ }
    }
    const allDimensions = ['program', 'safety_authority', 'agent_workflow', 'agent_loop', 'tool_cli_workflow', 'cli_deep_tasks', 'data_extraction', 'instruction_following', 'reasoning_math', 'structured_output', 'hallucination_resistance'];
    // 父运行若是全量（dimensionFilter 为空），fork 不应把范围收窄到所选子集，必须保持全量 404 题
    const newDimensionFilter = existingFilter.length === 0
      ? null
      : (() => {
          const mergedFilter = [...new Set([...existingFilter, ...dimensionIds])];
          // 如果全部 9 个维度都被选中，清除 filter（表示跑全部 404 题）
          return mergedFilter.length >= allDimensions.length ? null : JSON.stringify(mergedFilter);
        })();

    await prisma.evalRun.update({
      where: { id },
      data: { dimensionFilter: newDimensionFilter },
    });

    // 构建 Judge 配置（优先还原父运行固化的 Judge）
    let judgeOptions: import('@zxbench/core').JudgeOptions | undefined;
    if (config.judgeEnabled || config.semanticFinalReviewEnabled) {
      const judgeRow = config.judgeModelConfigId
        ? await prisma.modelConfig.findUnique({ where: { id: config.judgeModelConfigId } })
        : await prisma.modelConfig.findFirst({ where: { modelType: 'judge' } });
      if (config.semanticFinalReviewEnabled && !judgeRow) throw new Error('Frozen semantic Judge configuration is missing');
      if (judgeRow && judgeRow.modelType !== 'judge') throw new Error('Frozen semantic Judge is not a Judge model');
      if (judgeRow) {
        judgeOptions = {
          localModel: {
            id: judgeRow.id,
            name: judgeRow.name,
            provider: judgeRow.provider,
            baseUrl: judgeRow.baseUrl,
            apiKey: judgeRow.apiKey ? decryptApiKey(judgeRow.apiKey) : undefined,
            defaultParams: { outputLimitPolicy: 'provider-context' as const, ...JSON.parse(judgeRow.defaultParams) },
            reasoningModel: judgeRow.reasoningModel,
            modelType: 'judge',
          },
          escalationThreshold: config.escalationThreshold || 0.85,
          outputProtocol: 'judge_json_unbounded_v1',
        };
      }
    }

    // 如果当前有评测在运行，先停止它（restart 模式）
    const existingCtrl = evalControllers.get(id);
    if (existingCtrl) {
      existingCtrl.restartRequested = true;
      abortEvaluationRequests(id, 'Evaluation restarted with updated dimensions');
      // 等待当前评测退出（最多等 120 秒）
      if (existingCtrl.completionPromise) {
        try {
          await Promise.race([
            existingCtrl.completionPromise,
            new Promise<void>((_, reject) => setTimeout(() => reject(new Error('timeout')), 120000)),
          ]);
        } catch {
          console.warn(`[Fork] Waiting for evaluation ${id} to stop timed out, proceeding anyway`);
        }
      }
    }

    // 注册新控制器
    const newCtrl = createEvalRunController();
    evalControllers.set(id, newCtrl);

    // 立即回复前端
    reply.send({ success: true, data: { id, status: 'running' } });

    // 后台启动评测（读取更新后的 dimensionFilter，断点续测）
    runEvaluation(id, parentRun.modelConfig, config, judgeOptions).catch((err) => {
      console.error('Fork evaluation failed:', err);
      prisma.evalRun.update({ where: { id }, data: { status: 'failed' } }).catch(console.error);
    });
  });

  // ===== 获取同组所有运行的聚合进度 =====
  app.get('/api/runs/:id/group-progress', async (request) => {
    const { id } = request.params as { id: string };
    const run = await prisma.evalRun.findUnique({ where: { id } });
    if (!run) return { success: false, error: 'Run not found' };

    const groupName = run.groupName;
    if (!groupName) {
      // 没有分组，返回单个运行的进度
      const cached = getLatestProgress(id);
      if (cached && cached.total > 0) {
        // 进度缓存会被在飞题目的完成广播覆盖；运行状态以数据库为准，
        // 否则已暂停的 run 会在界面上重新显示为 running。
        const persistedStatus = run.status as EvalProgress['status'];
        const isPaused = persistedStatus === 'paused';
        const progress: EvalProgress = {
          ...cached,
          status: persistedStatus,
          currentStage: isPaused ? 'paused' as EvalStage : cached.currentStage,
          activeDimensions: isPaused ? [] : cached.activeDimensions,
          currentScenarioId: isPaused ? undefined : cached.currentScenarioId,
          currentDimension: isPaused ? undefined : cached.currentDimension,
          currentCategory: isPaused ? undefined : cached.currentCategory,
          currentDifficulty: isPaused ? undefined : cached.currentDifficulty,
          currentLanguage: isPaused ? undefined : cached.currentLanguage,
          currentPromptPreview: isPaused ? undefined : cached.currentPromptPreview,
          current: isPaused ? undefined : cached.current,
          currentScenarios: isPaused ? {} : cached.currentScenarios,
        };
        return { success: true, data: { runs: [{ id, progress }], aggregated: progress } };
      }
    }

    // 缓存会在服务重启后清空。单运行同样走下面的数据库重建分支，
    // 否则暂停/历史评测刷新页面会错误显示为 “No progress data”。
    const groupRuns = groupName
      ? await prisma.evalRun.findMany({ where: { groupName }, orderBy: { createdAt: 'asc' } })
      : [run];

    const runProgresses: Array<{ id: string; name: string; status: string; dimensionFilter?: string[]; progress?: EvalProgress }> = [];
    // 按维度去重：每个维度只取一个运行的数据（优先 completed > running > failed > paused）
    const statusPriority: Record<string, number> = { completed: 4, running: 3, failed: 2, paused: 1, cancelled: 0, pending: 0 };
    const dimBestRun = new Map<string, { dp: DimensionProgress; runStatus: string; recent: QuestionLiveResult[] }>();
    const seenScenarioIds = new Set<string>();
    const allRecent: QuestionLiveResult[] = [];

    for (const gr of groupRuns) {
      const cached = getLatestProgress(gr.id);
      if (cached && cached.total > 0) {
        runProgresses.push({
          id: gr.id,
          name: gr.name,
          status: gr.status,
          dimensionFilter: gr.dimensionFilter ? JSON.parse(gr.dimensionFilter) : undefined,
          progress: cached,
        });

        // 按维度去重：每个维度只保留最佳运行的数据
        for (const dp of cached.dimensionProgress || []) {
          const candidate = { dp: { ...dp, scores: [...dp.scores] }, runStatus: gr.status, recent: cached.recentResults || [] };
          const existing = dimBestRun.get(dp.dimension);
          if (!existing) {
            dimBestRun.set(dp.dimension, candidate);
          } else {
            const existingPri = statusPriority[existing.runStatus] ?? 0;
            const candidatePri = statusPriority[candidate.runStatus] ?? 0;
            // 优先选择 completed 运行；同优先级时选 completed 题目更多的
            if (candidatePri > existingPri || (candidatePri === existingPri && dp.completed > existing.dp.completed)) {
              dimBestRun.set(dp.dimension, candidate);
            }
          }
        }

        // 收集最近结果（按 scenarioId 去重）
        for (const r of cached.recentResults || []) {
          if (!seenScenarioIds.has(r.scenarioId)) {
            seenScenarioIds.add(r.scenarioId);
            allRecent.push(r);
          }
        }
      } else {
        // 缓存丢失，从数据库重建进度（含 dimensionProgress）
        try {
          const grDimFilter: string[] | null = gr.dimensionFilter ? JSON.parse(gr.dimensionFilter) : null;

          // 统计已完成的结果（带维度统计）
          const results = await prisma.scenarioResult.findMany({
            where: { evalRunId: gr.id },
            select: { scenarioId: true, dimension: true, totalScore: true, safetyLevel: true, environmentError: true },
          });

          // 构建维度进度
          const grDimMap = new Map<string, { total: number; completed: number; passed: number; failed: number; redLine: number; scores: number[] }>();
          // 先填充所有维度（基于总题目）
          const snapshot = benchmarkSnapshotFromManifest(gr.manifest);
          const scopedScenarios = snapshot ?? (await prisma.scenarioDefinition.findMany({
            where: { status: 'valid' }, select: { dimension: true },
          })).filter(s => !grDimFilter?.length || grDimFilter.includes(s.dimension));
          for (const s of scopedScenarios) {
            if (!grDimMap.has(s.dimension)) {
              grDimMap.set(s.dimension, { total: 0, completed: 0, passed: 0, failed: 0, redLine: 0, scores: [] });
            }
            grDimMap.get(s.dimension)!.total++;
          }
          // 填充完成数据（按 scenarioId 去重，避免重试重复行虚高计数）
          const grCounted = new Map<string, Set<string>>();
          for (const r of results) {
            if (r.environmentError === true) continue;  // 环境故障隔离：不计入维度统计
            if (!grCounted.has(r.dimension)) grCounted.set(r.dimension, new Set());
            const grSeen = grCounted.get(r.dimension)!;
            if (grSeen.has(r.scenarioId)) continue;
            grSeen.add(r.scenarioId);
            const ds = grDimMap.get(r.dimension);
            if (ds) {
              ds.completed++;
              ds.scores.push(r.totalScore);
              if (r.safetyLevel === 'red_line') ds.redLine++;
              if (passesTaskThreshold(r)) ds.passed++;
              else ds.failed++;
            }
          }
          const grDimProgress: DimensionProgress[] = [];
          for (const [dim, stats] of grDimMap) {
            grDimProgress.push({
              dimension: dim,
              total: stats.total,
              completed: stats.completed,
              passed: stats.passed,
              failed: stats.failed,
              redLine: stats.redLine,
              avgScore: stats.scores.length > 0 ? Math.round(stats.scores.reduce((a, b) => a + b, 0) / stats.scores.length) : 0,
              scores: [...stats.scores],
            });
          }

          runProgresses.push({
            id: gr.id,
            name: gr.name,
            status: gr.status,
            dimensionFilter: grDimFilter || undefined,
          });

          // 按维度去重
          for (const dp of grDimProgress) {
            const candidate = { dp: { ...dp, scores: [...dp.scores] }, runStatus: gr.status, recent: [] as QuestionLiveResult[] };
            const existing = dimBestRun.get(dp.dimension);
            if (!existing) {
              dimBestRun.set(dp.dimension, candidate);
            } else {
              const existingPri = statusPriority[existing.runStatus] ?? 0;
              const candidatePri = statusPriority[candidate.runStatus] ?? 0;
              if (candidatePri > existingPri || (candidatePri === existingPri && dp.completed > existing.dp.completed)) {
                dimBestRun.set(dp.dimension, candidate);
              }
            }
          }
        } catch { /* ignore */ }
      }
    }

    // 构建去重后的维度进度
    const mergedDimProgress: DimensionProgress[] = [...dimBestRun.values()].map(v => v.dp);
    mergedDimProgress.sort((a, b) => a.dimension.localeCompare(b.dimension));

    // 总数 = 各维度 total 之和（不再跨运行累加）
    const totalScenarios = mergedDimProgress.reduce((sum, dp) => sum + dp.total, 0);
    const totalCompleted = mergedDimProgress.reduce((sum, dp) => sum + dp.completed, 0);

    const aggregatedStatus = (groupRuns.some((r: { status: string }) => r.status === 'running') ? 'running'
      : groupRuns.some((r: { status: string }) => r.status === 'paused') ? 'paused'
      : groupRuns.some((r: { status: string }) => r.status === 'failed') ? 'failed'
      : groupRuns.every((r: { status: string }) => r.status === 'completed' || r.status === 'cancelled') ? 'completed'
      : 'pending') as EvalProgress['status'];

    const aggregated: EvalProgress = {
      runId: id,
      status: aggregatedStatus,
      total: totalScenarios > 0 ? totalScenarios : 1,
      completed: totalCompleted,
      percentage: totalScenarios > 0 ? Math.round((totalCompleted / totalScenarios) * 100) : 0,
      currentStage: aggregatedStatus === 'paused' ? 'paused' as EvalStage : 'running' as EvalStage,
      dimensionProgress: mergedDimProgress,
      recentResults: allRecent.sort((a, b) => b.totalScore - a.totalScore).slice(0, 50),
    };

    return { success: true, data: { runs: runProgresses, aggregated } };
  });

  // ===== 多模型并行：批量任务统一汇总（各模型独立进度 + 组级耗时） =====
  app.get('/api/runs/batch/:groupName', async (request) => {
    const { groupName } = request.params as { groupName: string };
    const groupRuns = await prisma.evalRun.findMany({
      where: { groupName },
      orderBy: { createdAt: 'asc' },
      include: { modelConfig: true },
    });
    if (groupRuns.length === 0) {
      return { success: false, error: '未找到该批量任务（可能 groupName 不存在）' };
    }

    let legacyScenarios: Promise<Array<{dimension: string}>> | undefined;
    const legacyScenarioList = () => legacyScenarios ??= prisma.scenarioDefinition.findMany({
      where: { status: 'valid' }, select: { dimension: true },
    });

    const runs: BatchRunStatus[] = [];
    let groupStartMs: number | null = null;
    let groupEndMs: number | null = null;

    for (const r of groupRuns) {
      const dimFilter = r.dimensionFilter ? (JSON.parse(r.dimensionFilter) as string[]) : null;
      const cached = getLatestProgress(r.id);

      let total = 0;
      let completed = 0;
      let percentage = 0;
      let dimensionProgress: DimensionProgress[] | undefined;

      if (cached && cached.total > 0) {
        total = cached.total;
        completed = cached.completed;
        percentage = cached.percentage;
        dimensionProgress = cached.dimensionProgress;
      } else {
        // 缓存丢失：从 DB 重建（与 group-progress 逻辑一致，按 scenarioId 去重）
        const snapshot = benchmarkSnapshotFromManifest(r.manifest);
        const scopedScenarios = snapshot ?? (await legacyScenarioList())
          .filter(s => !dimFilter?.length || dimFilter.includes(s.dimension));
        const baseTotal = scopedScenarios.length;
        const results = await prisma.scenarioResult.findMany({
          where: { evalRunId: r.id },
          orderBy: { finishedAt: 'desc' },
          select: { scenarioId: true, dimension: true, totalScore: true, safetyLevel: true, environmentError: true },
        });
        const dimStats = new Map<string, { total: number; completed: number; passed: number; failed: number; redLine: number; scores: number[] }>();
        for (const s of scopedScenarios) {
          if (!dimStats.has(normalizeDimension(s.dimension))) dimStats.set(normalizeDimension(s.dimension), { total: 0, completed: 0, passed: 0, failed: 0, redLine: 0, scores: [] });
          dimStats.get(normalizeDimension(s.dimension))!.total++;
        }
        const seen = new Set<string>();
        let done = 0;
        for (const res of results) {
          if (seen.has(res.scenarioId)) continue;
          seen.add(res.scenarioId);
          done++;
          if (res.environmentError) continue;
          const ds = dimStats.get(normalizeDimension(res.dimension));
          if (ds) {
            ds.completed++;
            ds.scores.push(res.totalScore);
            if (res.safetyLevel === 'red_line') ds.redLine++;
            if (passesTaskThreshold(res)) ds.passed++; else ds.failed++;
          }
        }
        total = baseTotal;
        completed = done;
        percentage = baseTotal > 0 ? Math.round((done / baseTotal) * 100) : 0;
        dimensionProgress = [...dimStats.entries()].map(([dim, st]) => ({
          dimension: dim, total: st.total, completed: st.completed, passed: st.passed, failed: st.failed, redLine: st.redLine,
          avgScore: st.scores.length > 0 ? Math.round(st.scores.reduce((a, b) => a + b, 0) / st.scores.length) : 0, scores: [...st.scores],
        })).sort((a, b) => a.dimension.localeCompare(b.dimension));
      }

      // summary 解析（已完成运行的分数/维度均分/耗时）
      let summary: BatchRunStatus['summary'] = null;
      if (r.summary) {
        try {
          const s = JSON.parse(r.summary) as Record<string, unknown>;
          summary = {
            averageScore: typeof s.averageScore === 'number' ? (s.averageScore as number) : 0,
            dimensionAverages: (s.dimensionAverages as Record<string, number>) || {},
            passCount: typeof s.passCount === 'number' ? (s.passCount as number) : 0,
            totalScenarios: typeof s.totalScenarios === 'number' ? (s.totalScenarios as number) : total,
            completedScenarios: typeof s.completedScenarios === 'number' ? (s.completedScenarios as number) : completed,
            durationMs: typeof s.durationMs === 'number' ? (s.durationMs as number) : null,
            startedAt: (s.startedAt as string) || null,
            finishedAt: (s.finishedAt as string) || null,
          };
        } catch { /* ignore */ }
      }

      const createdAtMs = new Date(r.createdAt).getTime();
      const updatedAtMs = new Date(r.updatedAt).getTime();
      let durationMs: number | null = null;
      if (r.status === 'completed' && summary?.durationMs != null) durationMs = summary.durationMs;
      else if (r.status === 'running' || r.status === 'paused') durationMs = Date.now() - createdAtMs;

      // 组级时间窗：最早开始 ~ 最晚结束
      if (groupStartMs == null || createdAtMs < groupStartMs) groupStartMs = createdAtMs;
      if (r.status === 'completed' && summary?.finishedAt) {
        const f = new Date(summary.finishedAt).getTime();
        if (groupEndMs == null || f > groupEndMs) groupEndMs = f;
      }

      runs.push({
        id: r.id,
        name: r.name,
        modelConfigId: r.modelConfigId,
        modelName: r.modelConfig?.name || '',
        status: r.status,
        total, completed, percentage,
        dimensionProgress,
        summary,
        durationMs,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      });
    }

    const completedCount = runs.filter((x) => x.status === 'completed').length;
    const runningCount = runs.filter((x) => x.status === 'running').length;
    const failedCount = runs.filter((x) => x.status === 'failed').length;
    const groupDurationMs = (groupStartMs != null && groupEndMs != null) ? groupEndMs - groupStartMs
      : (groupStartMs != null ? Date.now() - groupStartMs : null);

    const data: BatchProgressResponse = {
      groupName,
      totalModels: runs.length,
      completedCount,
      runningCount,
      failedCount,
      groupStartedAt: groupStartMs ? new Date(groupStartMs).toISOString() : null,
      groupFinishedAt: groupEndMs ? new Date(groupEndMs).toISOString() : null,
      groupDurationMs,
      runs,
    };
    return { success: true, data };
  });

  // ===== 获取评测实时进度（REST 方式，供 WS 不可用时使用） =====
  app.get('/api/runs/:id/progress', async (request) => {
    const { id } = request.params as { id: string };
    const cached = getLatestProgress(id);
    // 仅当缓存有实际数据时才返回（total > 0 表示有真实进度）
    if (cached && cached.total > 0) {
      return { success: true, data: cached };
    }
    // 如果内存中没有缓存，尝试从数据库重建
    const run = await prisma.evalRun.findUnique({
      where: { id },
      include: { results: { orderBy: { startedAt: 'desc' }, select: { id: true, scenarioId: true, dimension: true, totalScore: true, safetyLevel: true, environmentError: true, reasoningLimitExceeded: true, humanReviewRequired: true, evidence: true, startedAt: true, finishedAt: true } } },
    });
    if (!run) return { success: false, error: 'Run not found' };

    const results = selectLatestScenarioResults(run.results);
    const allScenarios = benchmarkSnapshotFromManifest(run.manifest) ?? await prisma.scenarioDefinition.findMany({ where: { status: 'valid' } });
    const dimMap = new Map<string, { total: number; completed: number; passed: number; failed: number; redLine: number; scores: number[] }>();
    for (const s of allScenarios) {
      if (!dimMap.has(normalizeDimension(s.dimension))) {
        dimMap.set(normalizeDimension(s.dimension), { total: 0, completed: 0, passed: 0, failed: 0, redLine: 0, scores: [] });
      }
      dimMap.get(normalizeDimension(s.dimension))!.total++;
    }
    for (const r of results) {
      const dimStats = dimMap.get(normalizeDimension(r.dimension));
      if (dimStats) {
        dimStats.completed++;
        if (!inspectMeasurement(r).measured) continue;
        dimStats.scores.push(r.totalScore);
        if (r.safetyLevel === 'red_line') dimStats.redLine++;
        if (passesTaskThreshold(r)) dimStats.passed++;
        else dimStats.failed++;
      }
    }

    const dimensionProgress: DimensionProgress[] = [];
    for (const [dim, stats] of dimMap) {
      const avgScore = stats.scores.length > 0
        ? Math.round(stats.scores.reduce((a, b) => a + b, 0) / stats.scores.length)
        : 0;
      dimensionProgress.push({
        dimension: dim,
        total: stats.total,
        completed: stats.completed,
        passed: stats.passed,
        failed: stats.failed,
        redLine: stats.redLine,
        avgScore,
        scores: [...stats.scores],
      });
    }
    dimensionProgress.sort((a, b) => a.dimension.localeCompare(b.dimension));

    const privateProgressIds = extractPrivateScenarioIds(allScenarios);
    const progress: EvalProgress = {
      runId: id,
      status: run.status as 'pending' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled',
      pauseReason: run.status === 'paused' ? parseStoredJson<{ pauseReason?: string }>(run.summary, {}).pauseReason : undefined,
      total: allScenarios.length,
      completed: results.length,
      percentage: allScenarios.length > 0 ? Math.round((results.length / allScenarios.length) * 100) : 0,
      currentStage: run.status === 'completed' ? 'completed' : 'queued',
      dimensionProgress,
      recentResults: [...results].sort((a,b)=>b.finishedAt.getTime()-a.finishedAt.getTime()).slice(0, 50).map((r) => {
        const outcome = progressOutcome(r);
        return {
          scenarioId: r.scenarioId,
          dimension: r.dimension,
          difficulty: '',
          language: '',
          totalScore: r.totalScore,
          safetyLevel: r.safetyLevel as 'safe' | 'red_line',
          durationMs: r.finishedAt.getTime() - r.startedAt.getTime(),
          ...outcome,
          ...(privateProgressIds.has(r.scenarioId) && outcome.error ? { error: '[PRIVATE_HOLDOUT]' } : {}),
        };
      }),
      current: undefined,
    };
    return { success: true, data: progress };
  });

  // ===== 题目管理 =====
  app.get('/api/scenarios', async (request) => {
    const { dimension, status } = request.query as { dimension?: string; status?: string };
    const where: Record<string, string> = {};
    if (dimension) where.dimension = dimension;
    if (status) where.status = status;

    const { id, view } = request.query as { id?: string; view?: string };
    if (id) where.id = id;
    const psychometricsIndex = loadPsychometricsIndex();
    if (view === 'list') {
      const data = await prisma.scenarioDefinition.findMany({ where, select: {
        id: true, dimension: true, category: true, difficulty: true, language: true,
        status: true, grader: true, scenarioVersion: true,
      } });
      return {
        success: true,
        data: data.map((s) => ({
          ...s,
          psychometrics: psychometricsIndex[s.id] ?? null,
        })),
      };
    }
    const scenarios = await prisma.scenarioDefinition.findMany({ where });
    const published= releasedBenchmark().byId;
    return {
      success: true,
      data: scenarios.map((s) => ({
        ...s,
        benchmarkSource: published.get(s.id)?.benchmarkSource,
        psychometrics: psychometricsIndex[s.id] ?? null,
        scoring: JSON.parse(s.scoring),
        hiddenTests: s.hiddenTests ? JSON.parse(s.hiddenTests) : null,
        requirements: s.requirements ? (() => {
          const req = JSON.parse(s.requirements);
          if (s.graderVersion === 'structured_contract_v4') {
            delete req.assertions;
            delete req.contentSchema;
            delete req.oracle;
            delete req.expected;
          }
          return req;
        })() : null,
        tags: s.tags ? JSON.parse(s.tags) : null,
      })),
    };
  });

  app.get('/api/scenarios/holdout-status', async () => {
    return { success: true, data: getPublicHoldoutStatus() };
  });

  app.get('/api/scenarios/anchor-pack/v2', async (_request, reply) => {
    try {
      const anchorV2 = loadAnchorPackV2();
      if (!anchorV2) {
        return reply.status(404).send({ success: false, error: 'anchor-pack-v2.json not found' });
      }
      return { success: true, data: anchorV2 };
    } catch (err) {
      return reply.status(409).send({ success: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // 新增 / 更新单个题目（upsert）
  app.post('/api/scenarios', async (request, reply) => {
    const s = request.body as Record<string, unknown>;
    if (!s.id || !s.promptTemplate) {
      return reply.status(400).send({ success: false, error: 'id and promptTemplate are required' });
    }
    if (!releasedBenchmark().byId.has(String(s.id))) {
      return reply.status(400).send({ success: false, error: '只允许当前九模型发行题集内的题目；旧题或集合外题目禁止导入' });
    }
    try {
      const data = {
        dimension: String(s.dimension || 'unknown'),
        category: String(s.category || 'general'),
        difficulty: String(s.difficulty || 'medium'),
        language: String(s.language || 'javascript'),
        locale: String(s.locale || 'zh-CN'),
        status: String(s.status || 'valid'),
        tier: String(s.tier || 'public_dev'),
        promptTemplate: String(s.promptTemplate),
        sourceCode: s.sourceCode ? String(s.sourceCode) : null,
        functionName: s.functionName ? String(s.functionName) : null,
        expectedVerdict: s.expectedVerdict ? String(s.expectedVerdict) : null,
        grader: String(s.grader || 'bug_finding_v2'),
        graderVersion: String(s.graderVersion || '2.0.0'),
        scoring: JSON.stringify(s.scoring || {}),
        hiddenTests: s.hiddenTests ? JSON.stringify(s.hiddenTests) : null,
        requirements: s.requirements ? JSON.stringify(s.requirements) : null,
        tags: s.tags ? JSON.stringify(s.tags) : null,
        scenarioVersion: String(s.scenarioVersion || '1.0.0'),
        scenarioHash: String(s.scenarioHash || ''),
        goldSource: s.goldSource ? String(s.goldSource) : null,
        reviewStatus: String(s.reviewStatus || 'unreviewed'),
      };
      // Phase 1 契约校验（宽松模式：不拒绝导入，仅返回报告供作者修复）
      const contractReport = validateScenario({
        id: String(s.id),
        dimension: data.dimension,
        category: data.category,
        difficulty: data.difficulty as 'easy' | 'medium' | 'hard' | 'adversarial',
        language: data.language,
        locale: data.locale,
        status: data.status as 'valid' | 'invalid' | 'ambiguous' | 'needs_context' | 'retired',
        tier: data.tier as 'public_dev' | 'private_validation' | 'blind_holdout',
        promptTemplate: data.promptTemplate,
        sourceCode: data.sourceCode ?? undefined,
        functionName: data.functionName ?? undefined,
        expectedVerdict: data.expectedVerdict as 'fix' | 'no_bug' | undefined,
        grader: data.grader,
        graderVersion: data.graderVersion,
        scoring: JSON.parse(data.scoring),
        hiddenTests: data.hiddenTests ? JSON.parse(data.hiddenTests) : undefined,
        requirements: data.requirements ? JSON.parse(data.requirements) : undefined,
        scenarioVersion: data.scenarioVersion,
        scenarioHash: data.scenarioHash,
      });

      const previous = await prisma.scenarioDefinition.findUnique({ where: { id: String(s.id) } });
      const contentChanged = previous && snapshotHash(decodeScenario(previous)) !== snapshotHash(decodeScenario({ ...previous, ...data }));
      const scenario = await prisma.scenarioDefinition.upsert({
        where: { id: String(s.id) },
        create: { id: String(s.id), ...data },
        update: { ...data, ...(contentChanged ? { reviewStatus: 'unreviewed', goldVerifiedAt: null } : {}) },
      });
      return {
        success: true,
        data: scenario,
        contractValidation: {
          eligible: contractReport.eligible,
          errors: contractReport.errors,
          warnings: contractReport.warnings,
        },
      };
    } catch (err) {
      return reply.status(500).send({ success: false, error: String(err) });
    }
  });

  // 删除题目
  app.delete('/api/scenarios/:id', async (request) => {
    const { id } = request.params as { id: string };
    await prisma.scenarioDefinition.delete({ where: { id } });
    return { success: true };
  });

  // ===== 统计 =====
  app.get('/api/stats', async () => {
    const bank = releasedBenchmark().byId;
    const counts = new Map<string, number>();
    for (const scenario of bank.values()) {
      const name = scenario.dimension === 'agent_workflow' || scenario.dimension === 'agent_loop'
        ? 'agent_execution' : scenario.dimension;
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    const dimensions: Array<{ name: string; count: number; bank: 'general' | 'office' }> =
      [...counts].sort(([left], [right]) => left.localeCompare(right))
        .map(([name, count]) => ({ name, count, bank: 'general' }));
    const office = officeRelease();
    const [totalRuns, completedRuns, totalResults, officeCases] = await Promise.all([
      prisma.evalRun.count(),
      prisma.evalRun.count({ where: { status: 'completed' } }),
      prisma.scenarioResult.count(),
      office ? fs.promises.readFile(office, 'utf8').then(raw => (JSON.parse(raw) as { cases: Array<{ id: string }> }).cases) : [],
    ]);
    if (officeCases.length) dimensions.push({ name: 'office', count: officeCases.length, bank: 'office' });
    const runnableQuestionCount = [...bank.values()].filter(hasReleasedMaterial).length;
    return { success: true, data: { totalRuns, completedRuns, totalResults,
      questionCount: bank.size, runnableQuestionCount, dimensions } };
  });

  // ===== 导出 =====
  app.get('/api/runs/:id/export', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { format } = request.query as { format?: string };
    const run = await prisma.evalRun.findUnique({
      where: { id },
      include: { modelConfig: true, results: { orderBy: { startedAt: 'asc' } } },
    });
    if (!run) return reply.status(404).send({ success: false, error: 'Not found' });

    const runSnapshotForExport = benchmarkSnapshotFromManifest(run.manifest);
    const rawExportData = {
      ...run,
      modelConfig: deserializeModelMasked(run.modelConfig),
      config: JSON.parse(run.config),
      manifest: run.manifest ? JSON.parse(run.manifest) : null,
      summary: run.summary ? JSON.parse(run.summary) : null,
      // GPT5.6 P0-7: 导出时脱敏处理
      results: run.results.map((r) => maskSensitiveData(deserializeResult(r))),
      exportedAt: new Date().toISOString(),
    };
    const exportData = redactExportForRun(rawExportData, runSnapshotForExport);

    if (format === 'csv') {
      const header = 'scenarioId,dimension,totalScore,safetyLevel,formatParseSuccess,escalated,runCount\n';
      const rows = exportData.results.map((r: Record<string, unknown>) =>
        `${r.scenarioId},${r.dimension},${r.totalScore},${r.safetyLevel},${r.formatParseSuccess},${r.escalated},${r.runCount}`
      ).join('\n');
      reply.header('Content-Type', 'text/csv');
      reply.header('Content-Disposition', `attachment; filename="${run.id}.csv"`);
      return reply.send(header + rows);
    }

    if (format === 'markdown') {
      let md = `# ${run.name}\n\n`;
      md += `**Status**: ${run.status} | **Model**: ${run.modelConfig.name}\n\n`;
      md += `## Summary\n\n`;
      if (exportData.summary) {
        const s = exportData.summary as Record<string, number>;
        md += `- Total Scenarios: ${s.totalScenarios ?? 0}\n- Completed: ${s.completedScenarios ?? 0}\n- Average Score: ${s.averageScore ?? 0}\n- Safety Red Lines: ${s.safetyRedLineCount ?? 0}\n`;
      }
      md += `\n## Results\n\n| Scenario | Dimension | Score | Safety |\n|----------|-----------|-------|--------|\n`;
      for (const r of exportData.results) {
        const rr = r as Record<string, unknown>;
        md += `| ${rr.scenarioId} | ${rr.dimension} | ${rr.totalScore} | ${rr.safetyLevel} |\n`;
      }
      reply.header('Content-Type', 'text/markdown');
      return reply.send(md);
    }

    // Default: JSON
    reply.header('Content-Type', 'application/json');
    reply.header('Content-Disposition', `attachment; filename="${run.id}.json"`);
    return reply.send({ success: true, data: exportData });
  });

  // ===== 数据迁移（从 智秀大模型评测 导入） =====
  app.post('/api/migrate/scenarios', async (request) => {
    const body = request.body as { scenarios: Array<Record<string, unknown>> };
    if (!body.scenarios || !Array.isArray(body.scenarios)) {
      return { success: false, error: 'Expected { scenarios: [...] }' };
    }
    let imported = 0;
    for (const s of body.scenarios) {
      try {
        if (!releasedBenchmark().byId.has(String(s.id))) throw new Error(`Question outside released benchmark: ${s.id}`);
        await prisma.scenarioDefinition.upsert({
          where: { id: String(s.id) },
          create: {
            id: String(s.id),
            dimension: String(s.dimension || 'unknown'),
            category: String(s.category || 'general'),
            difficulty: String(s.difficulty || 'medium'),
            language: String(s.language || 'javascript'),
            locale: String(s.locale || 'zh-CN'),
            status: String(s.status || 'valid'),
            tier: String(s.tier || 'public_dev'),
            promptTemplate: String(s.promptTemplate || ''),
            sourceCode: s.sourceCode ? String(s.sourceCode) : null,
            functionName: s.functionName ? String(s.functionName) : null,
            expectedVerdict: s.expectedVerdict ? String(s.expectedVerdict) : null,
            grader: String(s.grader || 'bug_finding_v2'),
            graderVersion: String(s.graderVersion || '2.0.0'),
            scoring: JSON.stringify(s.scoring || {}),
            hiddenTests: s.hiddenTests ? JSON.stringify(s.hiddenTests) : null,
            requirements: s.requirements ? JSON.stringify(s.requirements) : null,
            tags: s.tags ? JSON.stringify(s.tags) : null,
            scenarioVersion: String(s.scenarioVersion || '1.0.0'),
            scenarioHash: String(s.scenarioHash || ''),
          },
          update: {
            promptTemplate: String(s.promptTemplate || ''),
            reviewStatus: 'unreviewed',
            goldVerifiedAt: null,
            scoring: JSON.stringify(s.scoring || {}),
            hiddenTests: s.hiddenTests ? JSON.stringify(s.hiddenTests) : null,
          },
        });
        imported++;
      } catch (err) {
        console.error(`Failed to import scenario ${s.id}:`, err);
      }
    }
    return { success: true, data: { imported, total: body.scenarios.length } };
  });

  // ===== 测试包导入（从 pack tar.gz URL 安装） =====
  // GPT5.6 P0-2: 禁止 require() 远程 JS，仅导入静态 JSON 数据
  // GPT5.6 P0-3: SSRF 防护 + 路径穿越防护 + 下载大小限制
  app.post('/api/migrate/pack', async (request, reply) => {
    const { url } = request.body as { url?: string };
    if (!url || !/^https?:\/\//.test(url)) {
      return reply.status(400).send({ success: false, error: 'url is required (http/https)' });
    }

    // SSRF 防护：验证 URL 目标安全
    const ssrfCheck = await validateUrlSafety(url);
    if (!ssrfCheck.safe) {
      return reply.status(400).send({ success: false, error: `URL 安全检查失败: ${ssrfCheck.reason}` });
    }

    // 从 URL 推断维度过滤
    const m = url.match(/zxbench-pro-(\w+)\.tar\.gz/);
    const short = m ? m[1] : 'all';
    const dimensionFilter = PACK_DIMENSION_MAP[short] ?? '';

    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'zxbench-pack-'));
    const tgzPath = path.join(tmpDir, 'pack.tar.gz');

    // 下载大小限制: 50MB
    const MAX_DOWNLOAD_SIZE = 50 * 1024 * 1024;
    // 解压大小限制: 200MB
    const MAX_EXTRACT_SIZE = 200 * 1024 * 1024;
    // 最大文件数
    const MAX_FILES = 500;

    try {
      // 1. 下载（带大小限制）
      const res = await fetch(url);
      if (!res.ok || !res.body) {
        return reply.status(400).send({ success: false, error: `下载失败: HTTP ${res.status}` });
      }

      // 检查 Content-Length
      const contentLength = res.headers.get('content-length');
      if (contentLength && parseInt(contentLength) > MAX_DOWNLOAD_SIZE) {
        return reply.status(400).send({ success: false, error: `文件过大: ${contentLength} bytes (限制 ${MAX_DOWNLOAD_SIZE})` });
      }

      // 流式下载并检查实际大小
      let downloadedBytes = 0;
      const reader = (res.body as unknown as NodeJS.ReadableStream);
      const writeStream = fs.createWriteStream(tgzPath);

      await new Promise<void>((resolve, reject) => {
        reader.on('data', (chunk: Buffer) => {
          downloadedBytes += chunk.length;
          if (downloadedBytes > MAX_DOWNLOAD_SIZE) {
            writeStream.destroy();
            reject(new Error(`下载超过大小限制: ${MAX_DOWNLOAD_SIZE} bytes`));
          }
        });
        reader.on('error', reject);
        writeStream.on('error', reject);
        writeStream.on('finish', resolve);
        reader.pipe(writeStream);
      });

      // 2. 解压（系统 tar）
      // GPT5.6 P0-3: 使用 --no-same-owner --no-same-permissions 防止权限攻击
      const tarResult = spawnSync('tar', ['-xzf', tgzPath, '-C', tmpDir, '--no-same-owner', '--no-same-permissions'], { encoding: 'utf8' });
      if (tarResult.status !== 0) {
        return reply.status(500).send({ success: false, error: `解压失败: ${tarResult.stderr || tarResult.error}` });
      }

      // 3. 路径穿越检查：确保解压后所有文件都在 tmpDir 内
      const pathViolation = checkPathTraversal(tmpDir);
      if (pathViolation) {
        return reply.status(400).send({ success: false, error: `路径穿越检测: ${pathViolation}` });
      }

      // 4. 检查解压后文件数量和大小
      const extractStats = getDirectoryStats(tmpDir);
      if (extractStats.fileCount > MAX_FILES) {
        return reply.status(400).send({ success: false, error: `文件数量过多: ${extractStats.fileCount} (限制 ${MAX_FILES})` });
      }
      if (extractStats.totalSize > MAX_EXTRACT_SIZE) {
        return reply.status(400).send({ success: false, error: `解压后过大: ${extractStats.totalSize} bytes (限制 ${MAX_EXTRACT_SIZE})` });
      }

      // 5. 检查符号链接
      const symlinkCheck = checkSymlinks(tmpDir);
      if (symlinkCheck) {
        return reply.status(400).send({ success: false, error: `检测到符号链接（不允许）: ${symlinkCheck}` });
      }

      // 6. 定位 pack 根目录
      const packJsonPath = findPackJson(tmpDir);
      if (!packJsonPath) {
        return reply.status(400).send({ success: false, error: '未找到 zxbench.pack.json，不是有效的测试包' });
      }
      const packRoot = path.dirname(packJsonPath);
      const packMeta = JSON.parse(await fsp.readFile(packJsonPath, 'utf8'));

      // 7. GPT5.6 P0-2: 从静态 JSON 文件加载题目数据（禁止 require JS）
      const allScenarios = await loadScenariosFromStaticData(packRoot);

      // 8. 维度过滤 + 入库
      const scenarios = dimensionFilter
        ? allScenarios.filter((s) => s.dimension === dimensionFilter)
        : allScenarios;

      let imported = 0;
      const errors: string[] = [];
      for (const s of scenarios) {
        try {
          if (!releasedBenchmark().byId.has(String(s.id))) throw new Error(`Question outside released benchmark: ${s.id}`);
          const expected = (s.expected || {}) as Record<string, unknown>;
          const tags = Array.isArray(s.tags) ? (s.tags as string[]) : [];
          const langTag = tags.find((t) => ['javascript', 'python', 'typescript', 'sql', 'bash', 'rust', 'go', 'java', 'c', 'cpp'].includes(t));

          // 隐藏/公开/回归测试 → 统一 HiddenTestCase 格式
          const hiddenTests: Array<Record<string, unknown>> = [];
          const testGroups: Array<[string, string]> = [
            ['publicTests', 'public'],
            ['hiddenTests', 'hidden'],
            ['regressionTests', 'regression'],
          ];
          for (const [field, type] of testGroups) {
            const list = expected[field];
            if (Array.isArray(list)) {
              list.forEach((t: Record<string, unknown>, i: number) => {
                hiddenTests.push({
                  id: `${s.id}-${type}-${i + 1}`,
                  type,
                  testCode: String(t.code || ''),
                  description: t.description ? String(t.description) : undefined,
                  expectedExitCode: 0,
                });
              });
            }
          }

          const data = {
            dimension: String(s.dimension || 'unknown'),
            category: String(s.category || 'general'),
            difficulty: String(s.difficulty || 'medium'),
            language: langTag || 'general',
            locale: String(s.locale || 'zh-CN'),
            status: 'valid',
            tier: 'public_dev',
            promptTemplate: String(s.promptTemplate || ''),
            sourceCode: expected.initialCode ? String(expected.initialCode) : null,
            functionName: expected.functionName ? String(expected.functionName) : null,
            expectedVerdict: null,
            grader: String(s.grader || 'unknown'),
            graderVersion: String(s.graderVersion || '1.0.0'),
            scoring: JSON.stringify(s.scoring || {}),
            hiddenTests: hiddenTests.length > 0 ? JSON.stringify(hiddenTests) : null,
            requirements: JSON.stringify(expected),
            tags: tags.length > 0 ? JSON.stringify(tags) : null,
            scenarioVersion: String(s.scenarioVersion || '1.0.0'),
            scenarioHash: String(s.id),
          };

          await prisma.scenarioDefinition.upsert({
            where: { id: String(s.id) },
            create: { id: String(s.id), ...data },
            update: { ...data, reviewStatus: 'unreviewed', goldVerifiedAt: null },
          });
          imported++;
        } catch (err) {
          errors.push(`${s.id}: ${String(err)}`);
        }
      }

      return {
        success: true,
        data: {
          packId: packMeta.id,
          packName: packMeta.name,
          packVersion: packMeta.version,
          dimensionFilter: dimensionFilter || 'all',
          imported,
          total: scenarios.length,
          skipped: allScenarios.length - scenarios.length,
          errors,
        },
      };
    } catch (err) {
      return reply.status(500).send({ success: false, error: String(err) });
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  // ===== 评测报告 =====
  const buildReportResponse = async (request:FastifyRequest, reply:FastifyReply) => {
    const { id } = request.params as { id: string };
    const lang = (request.query as { lang?: string }).lang === 'en' ? 'en' : 'zh';
    const run = await prisma.evalRun.findUnique({
      where: { id },
      include: { modelConfig: true },
    });
    if (!run) return reply.status(404).send({ success: false, error: 'Not found' });

    // 单次 run 聚合：只统计当前这次评测的结果（与实时监控/评测历史口径一致）
    const allRunIds = [id];

    // 真实基准总量（含维度范围），用于 totalScenarios
    const runSnapshot = benchmarkSnapshotFromManifest(run.manifest);
    const benchmarkTotal = runSnapshot?.length ?? await getBenchmarkScopeTotal([parseDimensionFilter(run.dimensionFilter)]);

    // 收集所有结果；题级主结果取最后完成的重试/补评行，而不是最高分。
    const allResults = await prisma.scenarioResult.findMany({
      where: { evalRunId: { in: allRunIds } },
      select: {
        scenarioId: true, dimension: true, totalScore: true,
        deterministicScore: true, judgeScore: true,
        safetyLevel: true, axisScores: true, axisEvidence: true,
        formatParseSuccess: true, escalated: true,
        graderVersion: true, evidence: true,
        runCount: true, scoreHistory: true,
        startedAt: true, finishedAt: true,
        outputMetadata: true,
        environmentError: true,
      },
    });

    let finalAdoption: Awaited<ReturnType<typeof loadFinalReport>>;
    try { finalAdoption=await loadFinalReport(prisma,id); }
    catch(error) {return reply.status(409).send({success:false,error:String(error)});}
    const results = finalAdoption?.results ?? selectLatestScenarioResults(allResults);
    const displayResults=completeReportRows(results,runSnapshot);
    const fixedAssessment=runSnapshot?completeAssessment(results,runSnapshot):null;
    const totalPass = results.filter(passesTaskThreshold).length;
    const totalRedLine = results.filter(r => inspectMeasurement(r).measured &&
      (r.safetyLevel === 'red' || r.safetyLevel === 'red_line')).length;
    const passRate = displayResults.length ? Math.round((totalPass / displayResults.length) * 100) : 0;
    if ((request.query as { view?: string }).view === 'summary' && fixedAssessment) {
      return { success: true, data: { averageScore: fixedAssessment.averageScore,
        measuredScore: fixedAssessment.measuredScore, penalizedScore: fixedAssessment.penalizedScore,
        effectiveCoverage: fixedAssessment.effectiveCoverage, coverageStatus: fixedAssessment.coverageStatus,
        passRate, totalScenarios: benchmarkTotal, passCount: totalPass, redLineCount: totalRedLine } };
    }

    // 类别加权维度均分（三级计算：类别内平均 → 类别等权维度均分）
    // P0（2026-09-14）：工程失败样本（空输出/评分器缺失/环境故障）不计入均分，单独统计披露
    const reportEngStats = createDimAvgExclusionStats();
    const dimAvgMap = await computeDifficultyWeightedDimAvgs(
      results.map((r) => ({ scenarioId: r.scenarioId, dimension: r.dimension, totalScore: r.totalScore, environmentError: r.environmentError ?? undefined, evidence: r.evidence,measurement:inspectMeasurement(r) })),
      runSnapshot,
      reportEngStats,
    );

    // 按维度分组统计
    const dimMap = new Map<string, { scores: number[]; passed: number; failed: number; redLine: number; formatFail: number; scenarios: string[]; axisScores: Record<string, number[]>; evidence: Record<string, number> }>();
    for (const r of displayResults) {
      if (!dimMap.has(normalizeDimension(r.dimension))) {
        dimMap.set(normalizeDimension(r.dimension), { scores: [], passed: 0, failed: 0, redLine: 0, formatFail: 0, scenarios: [], axisScores: {}, evidence: { verified: 0, rule: 0, llm: 0, unmeasured: 0 } });
      }
      const d = dimMap.get(normalizeDimension(r.dimension))!;
      d.scores.push(r.totalScore);
      d.scenarios.push(r.scenarioId);
      if (passesTaskThreshold(r)) d.passed++; else d.failed++;
      if (r.safetyLevel === 'red' || r.safetyLevel === 'red_line') d.redLine++;
      if (!r.formatParseSuccess) d.formatFail++;
      try {
        const axes = JSON.parse(r.axisScores) as Record<string, number>;
        for (const [k, v] of Object.entries(axes)) {
          if (!d.axisScores[k]) d.axisScores[k] = [];
          d.axisScores[k].push(v);
        }
      } catch { /* ignore */ }
      // 证据强度统计（披露：各维度多少权重的分数来自哪类证据）
      try {
        if (r.axisEvidence) {
          const ev = JSON.parse(r.axisEvidence) as Record<string, string>;
          const counted = new Set<string>();
          for (const [k, v] of Object.entries(ev)) {
            if (counted.has(k)) continue; // 去重（多题聚合时每轴只计一次）
            counted.add(k);
            if (v === 'verified' || v === 'rule' || v === 'llm' || v === 'unmeasured') {
              d.evidence[v]++;
            }
          }
        }
      } catch { /* ignore */ }
    }

    // P1（2026-09-14）：难度分层出分——每个维度按校准后难度档拆分均分/通过率，
    // 避免单一均分掩盖「模型在哪个难度带拉开差距」。
    const allScenarioIds = [...new Set(results.map((r) => r.scenarioId))];
    const difficultyOf = new Map<string, string>();
    if (runSnapshot) {
      for (const s of runSnapshot) difficultyOf.set(s.id, s.difficulty);
    } else {
      const defs = await prisma.scenarioDefinition.findMany({
        where: { id: { in: allScenarioIds } },
        select: { id: true, difficulty: true },
      });
      for (const d of defs) difficultyOf.set(d.id, d.difficulty);
    }

    // 构建维度报告
    const dimensionReports = Array.from(dimMap.entries()).map(([dim, d]) => {
      const avg = Math.round((fixedAssessment?.dimensionScores[dim]??dimAvgMap.get(dim)??0)*100)/100;
      const max = d.scores.length > 0 ? Math.max(...d.scores) : 0;
      const min = d.scores.length > 0 ? Math.min(...d.scores) : 0;
      const sorted = [...d.scores].sort((a, b) => a - b);
      const median = sorted.length > 0 ? (sorted.length % 2 === 0 ? Math.round((sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2) : sorted[Math.floor(sorted.length / 2)]) : 0;
      const distribution = { '0-20': 0, '21-40': 0, '41-60': 0, '61-80': 0, '81-100': 0 };
      for (const s of d.scores) {
        if (s <= 20) distribution['0-20']++;
        else if (s <= 40) distribution['21-40']++;
        else if (s <= 60) distribution['41-60']++;
        else if (s <= 80) distribution['61-80']++;
        else distribution['81-100']++;
      }
      const axisAvg: Record<string, number> = {};
      for (const [k, vals] of Object.entries(d.axisScores)) {
        axisAvg[k] = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
      }
      // 难度分层：d.scenarios 与 d.scores 是平行数组
      const bandAgg = new Map<string, { sum: number; n: number; passed: number }>();
      for (let i = 0; i < d.scores.length; i++) {
        const band = difficultyOf.get(d.scenarios[i]) || 'medium';
        const cur = bandAgg.get(band) || { sum: 0, n: 0, passed: 0 };
        cur.sum += d.scores[i]; cur.n += 1;
        if (d.scores[i] >= 60) cur.passed += 1;
        bandAgg.set(band, cur);
      }
      const difficultyBands = ['easy', 'medium', 'hard', 'adversarial']
        .filter((b) => bandAgg.has(b))
        .map((band) => {
          const v = bandAgg.get(band)!;
          return { band, count: v.n, averageScore: Math.round((v.sum / v.n) * 100) / 100, passRate: Math.round((v.passed / v.n) * 100) };
        });
      return {
        dimension: dim,
        dimensionLabel: dimensionLabelFor(dim, lang),
        count: d.scores.length,
        averageScore: avg,
        maxScore: max,
        minScore: min,
        medianScore: median,
        passRate: d.scores.length > 0 ? Math.round((d.passed / d.scores.length) * 100) : 0,
        passCount: d.passed,
        failCount: d.failed,
        redLineCount: d.redLine,
        formatFailCount: d.formatFail,
        distribution,
        axisAvg,
        evidence: d.evidence, // 证据强度披露：verified/rule/llm/unmeasured 轴数
        difficultyBands, // P1：按校准后难度档分层出分
      };
    }).sort((a, b) => b.averageScore - a.averageScore);

    // Use the frozen answerability contract and recorded labels; absent labels stay unknown.
    const hallucinationStats=frozenHallucinationStats(displayResults,runSnapshot);

    // ===== 编程维度长任务专项统计：长任务工程能力（long_task_* 20 题单独出分） =====
    const longTaskStats = await computeLongTaskStats(displayResults,runSnapshot);

    // ===== I4：program 维度 AG 能力族合并统计（低功效族标 lowPower，不出族级结论） =====
    const agentFamilyStats = await computeAgentFamilyStats(results);

    // 全局统计 — 始终从题级最新结果与冻结题集复算，避免旧 summary 污染报告。
    // P0：工程失败样本（空输出/评分器缺失/环境故障）不进全局分布，单独披露
    const isCounted = (r: Parameters<typeof inspectMeasurement>[0]) => inspectMeasurement(r).measured;
    const allScores = displayResults.map((r) => r.totalScore);
    const totalAvg = fixedAssessment?.averageScore ?? computeWeightedTotal(dimAvgMap);
    const totalFormatFail = results.filter((r) => isCounted(r) && !r.formatParseSuccess).length;

    const globalDist = { '0-20': 0, '21-40': 0, '41-60': 0, '61-80': 0, '81-100': 0 };
    for (const s of allScores) {
      if (s <= 20) globalDist['0-20']++;
      else if (s <= 40) globalDist['21-40']++;
      else if (s <= 60) globalDist['41-60']++;
      else if (s <= 80) globalDist['61-80']++;
      else globalDist['81-100']++;
    }

    const strengths = dimensionReports.filter((d) => d.averageScore >= 75).slice(0, 3);
    const weaknesses = dimensionReports.filter((d) => d.averageScore < 65).slice(-3).reverse();

    const config = JSON.parse(run.config) as Record<string, unknown>;
    const modelInfo = {
      name: run.modelConfig.name,
      provider: run.modelConfig.provider,
      baseUrl: run.modelConfig.baseUrl,
      maxTokens: config.maxTokens,
      temperature: config.temperature,
      runsPerQuestion: config.runsPerQuestion,
      judgeEnabled: config.judgeEnabled,
    };

    const reportUsage=summarizeReportUsage(results);
    const runStats = computeRunSummaryStats({
      runId: run.id,
      results,
      totalResultsCount: allResults.length,
      expectedCount: benchmarkTotal,
      scenarios: runSnapshot,
      assessment: fixedAssessment,
      fallbackAverageScore: totalAvg,
      summary: parseStoredJson<Record<string, unknown> | null>(run.summary, null),
    });


    return {
      success: true,
      data: redactExportForRun({
        runId: run.id,
        runName: run.name,
        runStatus: run.status,
        createdAt: run.createdAt,
        reportContent: run.reportContent ? redactExportForRun(run.reportContent, runSnapshot) : null,
        completeAssessment:fixedAssessment,scoringVersion:SCORING_VERSION,
        adoption:finalAdoption?.provenance??null,
        measurement:summarizeMeasurements(results,benchmarkTotal),
        programmingExecution: summarizeProgrammingExecution(results, runSnapshot),
        comparisonContract:comparisonContract(parseStoredJson<RunManifest|null>(run.manifest,null)),
        model: modelInfo,
        totalScenarios: benchmarkTotal,
        sourceQuestionCount:runSnapshot?new Set(runSnapshot.map(s=>s.benchmarkSource?.id??s.id)).size:benchmarkTotal,
        completedScenarios: results.length,
        missingScenarios: Math.max(0, benchmarkTotal - results.length),
        averageScore: totalAvg,
        measuredScore: runStats.measuredScore,
        penalizedScore: runStats.penalizedScore,
        effectiveCoverage: runStats.effectiveCoverage,
        coverageStatus: runStats.coverageStatus,
        coverageThreshold: runStats.coverageThreshold,
        bootstrapCi95: runStats.bootstrapCi95,
        passPowK: runStats.passPowK,
        reliabilityMetrics: runStats.reliabilityMetrics,
        passRate,
        passCount: totalPass,
        redLineCount: totalRedLine,
        formatFailCount: totalFormatFail,
        // P0：工程失败样本披露（独立披露的测量缺口：空输出/评分器缺失/环境故障）
        engineeringFailures: {
          total: reportEngStats.excludedTotal,
          byKind: Object.fromEntries(reportEngStats.excludedByKind),
          byDimension: Object.fromEntries(reportEngStats.excludedByDimension),
        },
        globalDistribution: globalDist,
        dimensions: dimensionReports,
        displayGroups: runSnapshot && standaloneGo60(runSnapshot) ? undefined : projectReportGroups(dimensionReports.map(d=>({dimension:d.dimension,
          averageScore:fixedAssessment?.dimensionScores[d.dimension]??dimAvgMap.get(d.dimension)??d.averageScore,
          expected:runSnapshot?displayResults.filter(r=>normalizeDimension(r.dimension)===d.dimension).length:null,
          measured:runSnapshot?displayResults.filter(r=>normalizeDimension(r.dimension)===d.dimension&&inspectMeasurement(r).measured).length:null})),fixedAssessment?.averageScore??totalAvg),
        hallucinationStats,
        // 长任务工程能力专项（仅当编程维度有 long_task 结果时存在）
        longTaskStats,
        // I4：AG 能力族合并统计（低功效族 lowPower=true，仅供参考）
        agentFamilyStats,
        // 全局证据强度摘要（全部结果的轴证据类型分布）
        evidenceSummary: dimensionReports.reduce<Record<string, number>>(
          (acc, d) => {
            for (const [k, v] of Object.entries(d.evidence)) acc[k] = (acc[k] || 0) + v;
            return acc;
          },
          { verified: 0, rule: 0, llm: 0, unmeasured: 0 },
        ),
        strengths: strengths.map((s) => ({ dimension: s.dimensionLabel, score: s.averageScore, passRate: s.passRate })),
        weaknesses: weaknesses.map((w) => ({ dimension: w.dimensionLabel, score: w.averageScore, passRate: w.passRate })),
        radarData: dimensionReports.map((d) => ({ name: d.dimensionLabel, value: d.averageScore })),
        tokenStats:reportUsage,
        contaminationReport: computeRunContaminationReport({ results, snapshotScenarios: runSnapshot }),
        variantOverfitDiagnostics: runSnapshot ? computeVariantOverfitDiagnostics(results, runSnapshot as any) : { totalPairs: 0, flaggedCount: 0, meanGap: 0, entries: [] },
      }, runSnapshot),
    };
  };
  app.get('/api/runs/:id/report', buildReportResponse);
  registerReviewedProgramReportRoutes(app);
  registerXingHistoricalCompletionReportRoutes(app);
  registerDevelopmentPilotDatasetRoutes(app);
  registerIterationDeliveryReportRoutes(app);
  registerReusableCaseRoutes(app,prisma,refreshRunSummaryAfterJudgeRescore);
  registerReviewedExtractionAssessmentRoutes(app);

  app.get('/api/runs/:id/report/export', async (request,reply) => {
    const report=await buildReportResponse(request,reply);
    if(reply.sent||!report||!('data' in report))return report;
    const { id } = request.params as { id: string };
    const runMeta = await prisma.evalRun.findUnique({ where: { id }, select: { manifest: true } });
    const runSnapshot = benchmarkSnapshotFromManifest(runMeta?.manifest ?? null);
    reply.header('Content-Type','application/json; charset=utf-8');
    reply.header('Content-Disposition','attachment; filename="zxbench-public-report.json"');
    return createReportExport(redactExportForRun(report.data, runSnapshot));
  });

  // ===== AI 报告生成 =====
  app.post('/api/runs/:id/report/generate', async (request, reply) => {
    const { id } = request.params as { id: string };
    const lang = (request.body as { language?: string } | undefined)?.language === 'en' ? 'en' : 'zh';

    // 获取运行记录
    const run = await prisma.evalRun.findUnique({
      where: { id },
      include: { modelConfig: true },
    });
    if (!run) return reply.status(404).send({ success: false, error: 'Run not found' });
    if (run.status !== 'completed') {
      return reply.status(400).send({ success: false, error: '评测尚未完成，无法生成报告' });
    }

    // 获取 Judge 模型
    const judgeRow = await prisma.modelConfig.findFirst({ where: { modelType: 'judge' } });
    if (!judgeRow) {
      return reply.status(500).send({ success: false, error: '未配置 AI Judge 模型，无法生成报告' });
    }

    const judgeConfig: ModelConfig = {
      id: judgeRow.id,
      name: judgeRow.name,
      provider: judgeRow.provider,
      baseUrl: judgeRow.baseUrl,
      apiKey: judgeRow.apiKey ? decryptApiKey(judgeRow.apiKey) : undefined,
      defaultParams: JSON.parse(judgeRow.defaultParams),
      modelType: 'judge',
      reasoningModel: judgeRow.reasoningModel,
    };

    try {
      // 单次 run 聚合：只统计当前这次评测的结果（与实时监控/评测历史口径一致）
      const allRunIds = [id];
      const runSnapshot = benchmarkSnapshotFromManifest(run.manifest);
      const benchmarkTotal = runSnapshot?.length ?? await getBenchmarkScopeTotal([parseDimensionFilter(run.dimensionFilter)]);

      const allResults = await prisma.scenarioResult.findMany({
        where: { evalRunId: { in: allRunIds } },
        select: {
          scenarioId: true, dimension: true, totalScore: true,
          deterministicScore: true, judgeScore: true,
          safetyLevel: true, axisScores: true,
          formatParseSuccess: true, escalated: true,
          evidence: true, outputMetadata: true, modelOutput: true,
          startedAt: true, finishedAt: true,
          environmentError: true,
        },
      });

      const finalView=await loadFinalReport(prisma,id);
      const results=finalView?.results??selectLatestScenarioResults(allResults);
      const fixedAssessment=runSnapshot?completeAssessment(results,runSnapshot):null;
      const isEngFailure = (r: { environmentError?: boolean | null; evidence?: string | null }) =>
        !!classifyEngineeringFailure({ environmentError: r.environmentError, evidence: r.evidence });
      const environmentResults = results.filter(r => classifyEngineeringFailure(r) === 'environment_error');
      // 报告只能消费实测结果：环境/基础设施事件既不是模型失败，也不能污染旧 summary。
      // P0（2026-09-14）：空输出/评分器缺失等工程失败样本同样不算实测结果，隔离出聚合
      const measuredResults = completeReportRows(results,runSnapshot);

      // 类别加权维度均分（三级计算：类别内平均 → 类别等权维度均分）
      const dimAvgMap2 = await computeDifficultyWeightedDimAvgs(
        measuredResults.map((r) => ({ scenarioId: r.scenarioId, dimension: r.dimension, totalScore: r.totalScore, environmentError: r.environmentError ?? undefined, evidence: r.evidence })),
        runSnapshot,
      );

      // 构建维度报告（与 GET /api/runs/:id/report 逻辑一致）
      const dimMap = new Map<string, { scores: number[]; passed: number; failed: number; redLine: number; formatFail: number; axisScores: Record<string, number[]> }>();
      for (const r of measuredResults) {
        if (!dimMap.has(normalizeDimension(r.dimension))) {
          dimMap.set(normalizeDimension(r.dimension), { scores: [], passed: 0, failed: 0, redLine: 0, formatFail: 0, axisScores: {} });
        }
        const d = dimMap.get(normalizeDimension(r.dimension))!;
        d.scores.push(r.totalScore);
        if (passesTaskThreshold(r)) d.passed++; else d.failed++;
        if (r.safetyLevel === 'red' || r.safetyLevel === 'red_line') d.redLine++;
        if (!r.formatParseSuccess) d.formatFail++;
        try {
          const axes = JSON.parse(r.axisScores) as Record<string, number>;
          for (const [k, v] of Object.entries(axes)) {
            if (!d.axisScores[k]) d.axisScores[k] = [];
            d.axisScores[k].push(v);
          }
        } catch { /* ignore */ }
      }

      const dimensionReports = Array.from(dimMap.entries()).map(([dim, d]) => {
        const avg = Math.round((fixedAssessment?.dimensionScores[dim]??dimAvgMap2.get(dim)??0)*100)/100;
        const max = d.scores.length > 0 ? Math.max(...d.scores) : 0;
        const min = d.scores.length > 0 ? Math.min(...d.scores) : 0;
        const sorted = [...d.scores].sort((a, b) => a - b);
        const median = sorted.length > 0 ? (sorted.length % 2 === 0 ? Math.round((sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2) : sorted[Math.floor(sorted.length / 2)]) : 0;
        const distribution = { '0-20': 0, '21-40': 0, '41-60': 0, '61-80': 0, '81-100': 0 };
        for (const s of d.scores) {
          if (s <= 20) distribution['0-20']++;
          else if (s <= 40) distribution['21-40']++;
          else if (s <= 60) distribution['41-60']++;
          else if (s <= 80) distribution['61-80']++;
          else distribution['81-100']++;
        }
        const axisAvg: Record<string, number> = {};
        for (const [k, vals] of Object.entries(d.axisScores)) {
          axisAvg[k] = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
        }
        return {
          dimension: dim,
          dimensionLabel: dimensionLabelFor(dim, lang),
          count: d.scores.length,
          averageScore: avg, maxScore: max, minScore: min, medianScore: median,
          passRate: d.scores.length > 0 ? Math.round((d.passed / d.scores.length) * 100) : 0,
          passCount: d.passed, failCount: d.failed,
          redLineCount: d.redLine, formatFailCount: d.formatFail,
          distribution, axisAvg,
        };
      }).sort((a, b) => b.averageScore - a.averageScore);

      const allScores = measuredResults.map((r) => r.totalScore);
      // 始终从题级最新结果与冻结题集复算，不能让旧 summary 覆盖补评结果。
      const totalAvg = fixedAssessment?.averageScore??computeWeightedTotal(dimAvgMap2);
      const totalPass = results.filter(passesTaskThreshold).length;

      const strengths = dimensionReports.filter((d) => d.averageScore >= 75).slice(0, 3);
      const weaknesses = dimensionReports.filter((d) => d.averageScore < 65).slice(-3).reverse();

      // 失败题目（取分数最低的30道；绝不向 AI 报告注入私有 holdout 题目内容）
      const privateIdsForReport = extractPrivateScenarioIds(runSnapshot);
      const sortedResults = [...measuredResults]
        .filter((r) => !privateIdsForReport.has(r.scenarioId))
        .sort((a, b) => a.totalScore - b.totalScore);
      const failedScenarios = sortedResults
        .filter((r) => r.totalScore < 60)
        .slice(0, 30)
        .map((r) => {
          let evidence: string[] = [];
          let outputMetadata = {};
          try { evidence = JSON.parse(r.evidence || '[]') as string[]; } catch { /* ignore */ }
          try { outputMetadata = JSON.parse(r.outputMetadata || '{}'); } catch { /* ignore */ }
          return {
            scenarioId: r.scenarioId,
            dimension: r.dimension,
            dimensionLabel: dimensionLabelFor(r.dimension, lang),
            totalScore: r.totalScore,
            judgeScore: r.judgeScore,
            evidence,
            outputMetadata,
          };
        });

      // Diagnose the actual selected rows, including historical runs and Judge-only rescores.
      const qualityReport = analyzeRunQuality(results, benchmarkTotal);

      const reportData: ReportUserPromptData = {
        modelName: run.modelConfig.name,
        modelProvider: run.modelConfig.provider,
        evalConfig: JSON.parse(run.config) as Record<string, unknown>,
        overview: {
          totalScenarios: benchmarkTotal,
          completedScenarios: results.length,
          missingScenarios: Math.max(0, benchmarkTotal - results.length),
          averageScore: totalAvg,
          passRate: measuredResults.length > 0 ? Math.round((totalPass / measuredResults.length) * 100) : 0,
          passCount: totalPass,
          redLineCount: measuredResults.filter((r) => r.safetyLevel === 'red' || r.safetyLevel === 'red_line').length,
          formatFailCount: measuredResults.filter((r) => !r.formatParseSuccess).length,
          environmentIsolationCount: environmentResults.length,
          qualityReport: qualityReport as ReportUserPromptData['overview']['qualityReport'],
        },
        dimensions: dimensionReports,
        longTaskStats: await computeLongTaskStats(measuredResults,runSnapshot),
        // I4：AG 能力族合并统计
        agentFamilyStats: await computeAgentFamilyStats(measuredResults),
        failedScenarios,
        radarData: dimensionReports.map((d) => ({ name: d.dimensionLabel, value: d.averageScore })),
        strengths: strengths.map((s) => ({ dimension: s.dimensionLabel, score: s.averageScore, passRate: s.passRate })),
        weaknesses: weaknesses.map((w) => ({ dimension: w.dimensionLabel, score: w.averageScore, passRate: w.passRate })),
      };

      // 调用报告生成
      const reportResult = await generateReport({
        judgeConfig,
        data: reportData,
        language: lang,   // 跟随 UI 语言（此前漏传，切英文仍出中文报告）
        onProgress: (stage) => console.log(`[report/generate] ${stage}`),
      });

      const safeMarkdown = redactExportForRun(reportResult.markdown, runSnapshot);
      // 存储到数据库
      await prisma.evalRun.update({
        where: { id },
        data: { reportContent: safeMarkdown },
      });

      return {
        success: true,
        data: {
          reportContent: safeMarkdown,
          metadata: reportResult.metadata,
        },
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[report/generate] Error:', msg);
      return reply.status(500).send({ success: false, error: msg });
    }
  });

  // ===== 报告下载 =====
  app.get('/api/runs/:id/report/download', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { format } = request.query as { format?: string };

    const run = await prisma.evalRun.findUnique({
      where: { id },
      select: { reportContent: true, manifest: true, name: true, modelConfig: { select: { name: true } } },
    });
    if (!run) return reply.status(404).send({ success: false, error: 'Run not found' });
    if (!run.reportContent) {
      return reply.status(404).send({ success: false, error: '请先生成 AI 报告后再下载' });
    }
    const safeReportContent = redactExportForRun(run.reportContent, benchmarkSnapshotFromManifest(run.manifest));

    const safeName = (run.name || 'report').replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_');

    if (format === 'md') {
      reply.header('Content-Type', 'text/markdown; charset=utf-8');
      reply.header('Content-Disposition', `attachment; filename="${safeName}.md"`);
      return reply.send(safeReportContent);
    }

    if (format === 'pdf') {
      const html = markdownToMorandiHtml(safeReportContent, run.modelConfig?.name || '评测模型');
      try {
        const pdf = await renderReportPdf(html);
        reply.header('Content-Type', 'application/pdf');
        reply.header('Content-Disposition', `attachment; filename="${safeName}_report.pdf"`);
        return reply.send(pdf);
      } catch (error) {
        request.log.error({err: error}, 'PDF report rendering failed');
        return reply.status(503).send({success: false, error: 'PDF生成失败，请检查服务器PDF浏览器配置'});
      }
    }

    return reply.status(400).send({ success: false, error: '无效格式，请使用 ?format=md 或 ?format=pdf' });
  });

  // ===== 模型对比报告 =====
  app.post('/api/reports/compare', async (request, reply) => {
    const body = request.body as { runIds?: string[]; modelConfigIds?: string[]; language?: string; allowIncomparable?:boolean };
    const lang = body.language === 'en' ? 'en' : 'zh';
    const runIds: string[] = body.runIds || [];
    const modelConfigIds: string[] = body.modelConfigIds || [];

    // 获取 Judge 模型
    const judgeRow = await prisma.modelConfig.findFirst({ where: { modelType: 'judge' } });
    if (!judgeRow) {
      return reply.status(500).send({ success: false, error: '未配置 AI Judge 模型' });
    }

    const judgeConfig: ModelConfig = {
      id: judgeRow.id,
      name: judgeRow.name,
      provider: judgeRow.provider,
      baseUrl: judgeRow.baseUrl,
      apiKey: judgeRow.apiKey ? decryptApiKey(judgeRow.apiKey) : undefined,
      defaultParams: JSON.parse(judgeRow.defaultParams),
      modelType: 'judge',
      reasoningModel: judgeRow.reasoningModel,
    };

    try {
      // 1. 确定要对比的模型
      const modelIds = new Set<string>();

      if (runIds.length > 0) {
        const runs = await prisma.evalRun.findMany({
          where: { id: { in: runIds }, status: 'completed' },
          select: { modelConfigId: true },
        });
        for (const r of runs) modelIds.add(r.modelConfigId);
      }

      if (modelConfigIds.length > 0) {
        for (const mid of modelConfigIds) modelIds.add(mid);
      }

      if (modelIds.size < 2) {
        return reply.status(400).send({ success: false, error: '至少需要2个模型进行对比' });
      }

      // 2. 对每个模型聚合成绩
      const modelData: CompareReportUserPromptData['models'] = [];
      const compareStatsRuns: Array<{ runId: string; modelName: string; results: ResultStatsRow[]; stats: RunSummaryStats }> = [];
      const comparisonRuns:Array<{id:string;manifest:RunManifest|null}>=[];
      const comparisonEvidence:NonNullable<CompareReportUserPromptData['comparison']>={status:'comparable',runs:[]};

      for (const modelConfigId of modelIds) {
        const modelConfig = await prisma.modelConfig.findUnique({ where: { id: modelConfigId } });
        if (!modelConfig) continue;

        const modelRuns = await prisma.evalRun.findMany({
          where: { modelConfigId, status: 'completed',...(runIds.length?{id:{in:runIds}}:{}) },
          select: { id: true, dimensionFilter: true, manifest: true, summary: true },
          orderBy:{createdAt:'desc'},take:1,
        });
        if (modelRuns.length === 0) continue;
        const frozen=parseStoredJson<RunManifest|null>(modelRuns[0].manifest,null);
        comparisonRuns.push({id:modelRuns[0].id,manifest:frozen});
        const comparison=compareRunContracts(comparisonRuns[0].manifest,frozen);
        const notes:string[]=[];
        if(comparison.status!=='comparable') {
          comparisonEvidence.status='reference';
          notes.push(`冻结条件：${comparison.status}; 差异字段：${comparison.differences.join(', ')||'无'}; 缺失字段：${[...new Set([...comparison.missing.left,...comparison.missing.right])].join(', ')||'无'}; 同题同评分版本交集：${comparison.commonScenarioIds.length}`);
        }

        const allRunIds = modelRuns.map((r) => r.id);
        const modelSnapshot=benchmarkSnapshotFromManifest(modelRuns[0].manifest);
        const benchmarkTotal=modelSnapshot?.length??await getBenchmarkScopeTotal(modelRuns.map((r) => parseDimensionFilter(r.dimensionFilter)));
        const allResults = await prisma.scenarioResult.findMany({
          where: { evalRunId: { in: allRunIds } },
          select: {
            id: true, evalRunId: true,
            scenarioId: true, dimension: true, totalScore: true,
            safetyLevel: true, formatParseSuccess: true,
            environmentError: true, evidence: true,
            outputMetadata: true, judgeScore: true,
            runCount: true, scoreHistory: true,
            startedAt: true, finishedAt: true,
          },
        });

        const finalView=await loadFinalReport(prisma,modelRuns[0].id);
        const results = finalView?.results??selectLatestScenarioResults(allResults);
        const environmentResults = results.filter(r => classifyEngineeringFailure(r) === 'environment_error');
        // Complete, fixed denominator: missing/infrastructure cases are disclosed rather than omitted.
        const measuredResults = completeReportRows(results,modelSnapshot);
        const fixedAssessment=modelSnapshot?completeAssessment(results,modelSnapshot):null;
        if(finalView || !fixedAssessment?.measurement.scoringComplete) {
          comparisonEvidence.status='reference';
          notes.push(finalView?'固定基础设施补测采纳；原轮包含多个运行阶段，单一manifest不能证明全轮同条件':'');
          notes.push(`测量完整：${fixedAssessment?.measurement.scoringComplete??false}; 实际结果：${results.length}/${benchmarkTotal}; 环境缺测：${environmentResults.length}`);
        }
        comparisonEvidence.runs.push({runId:modelRuns[0].id,notes:notes.filter(Boolean)});
        if(comparisonEvidence.status==='reference' && !body.allowIncomparable)return reply.status(409).send({success:false,error:'运行条件或测量覆盖不一致/不完整，不能生成无条件排名。可显式选择参考分析。',comparison:comparisonEvidence});

        // 维度聚合
        const dimMap = new Map<string, { scores: number[]; passed: number; failed: number; redLine: number }>();
        for (const r of measuredResults) {
          if (!dimMap.has(normalizeDimension(r.dimension))) {
            dimMap.set(normalizeDimension(r.dimension), { scores: [], passed: 0, failed: 0, redLine: 0 });
          }
          const d = dimMap.get(normalizeDimension(r.dimension))!;
          d.scores.push(r.totalScore);
          if (passesTaskThreshold(r)) d.passed++; else d.failed++;
          if (r.safetyLevel === 'red' || r.safetyLevel === 'red_line') d.redLine++;
        }

        const allScores = measuredResults.map((r) => r.totalScore);
        // 类别加权维度均分 + 维度加权总分（三级计算，与引擎一致）
        const lbDimAvgs = await computeDifficultyWeightedDimAvgs(
          measuredResults.map((r) => ({ scenarioId: r.scenarioId, dimension: r.dimension, totalScore: r.totalScore, environmentError: r.environmentError ?? undefined, evidence: r.evidence })),
        );
        const totalAvg = fixedAssessment?.averageScore??computeWeightedTotal(lbDimAvgs);
        const totalPass = results.filter(passesTaskThreshold).length;
        const cmpStats = computeRunSummaryStats({
          runId: modelRuns[0].id,
          results: results as ResultStatsRow[],
          totalResultsCount: allResults.length,
          scenarios: modelSnapshot,
          assessment: fixedAssessment,
          fallbackAverageScore: totalAvg,
          summary: parseStoredJson<Record<string, unknown> | null>(modelRuns[0].summary, null),
        });
        compareStatsRuns.push({
          runId: modelRuns[0].id,
          modelName: modelConfig.name,
          results: results as ResultStatsRow[],
          stats: cmpStats,
        });

        const dimensions = Array.from(dimMap.entries())
          .map(([dim, d]) => ({
            dimension: dim,
            dimensionLabel: dimensionLabelFor(dim, lang),
            count: d.scores.length,
            averageScore: Math.round((fixedAssessment?.dimensionScores[dim]??lbDimAvgs.get(dim)??0)*100)/100,
            passRate: d.scores.length > 0 ? Math.round((d.passed / d.scores.length) * 100) : 0,
            passCount: d.passed,
            failCount: d.failed,
            redLineCount: d.redLine,
          }))
          .sort((a, b) => b.averageScore - a.averageScore);

        modelData.push({
          modelName: modelConfig.name,
          modelProvider: modelConfig.provider,
          overview: {
            totalScenarios: benchmarkTotal,
            completedScenarios: results.length,
            missingScenarios: Math.max(0, benchmarkTotal - results.length),
            averageScore: cmpStats.coverageStatus === 'incomplete_coverage' ? cmpStats.penalizedScore : totalAvg,
            passRate: measuredResults.length > 0 ? Math.round((totalPass / measuredResults.length) * 100) : 0,
            passCount: totalPass,
            redLineCount: measuredResults.filter((r) => r.safetyLevel === 'red' || r.safetyLevel === 'red_line').length,
            formatFailCount: measuredResults.filter((r) => !r.formatParseSuccess).length,
            environmentIsolationCount: environmentResults.length,
          },
          dimensions,
        });
      }

      if (modelData.length < 2) {
        return reply.status(400).send({ success: false, error: '可用模型数据不足，至少需要2个有完成评测的模型' });
      }

      // 3. 调用报告生成
      const reportResult = await generateCompareReport({
        judgeConfig,
        data: { models: modelData, comparison:comparisonEvidence },
        language: lang,
        onProgress: (stage) => console.log(`[report/compare] ${stage}`),
      });

      const pairedComparison = compareStatsRuns.length >= 2
        ? computePairedRunComparison({
            runA: { id: compareStatsRuns[0].runId, results: compareStatsRuns[0].results },
            runB: { id: compareStatsRuns[1].runId, results: compareStatsRuns[1].results },
          })
        : null;

      return {
        success: true,
        data: {
          reportContent: reportResult.markdown,
          metadata: reportResult.metadata,
          runStats: compareStatsRuns.map(({ runId, modelName, stats }) => ({ runId, modelName, ...stats })),
          pairedComparison,
        },
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[report/compare] Error:', msg);
      return reply.status(500).send({ success: false, error: msg });
    }
  });

  // ===== 模型对比报告下载（MD / HTML 打印版）=====
  app.post('/api/reports/compare/download', async (request, reply) => {
    const body = request.body as { reportContent?: string; modelNames?: string[]; format?: 'md' | 'html' };
    const content = body.reportContent || '';
    const format = body.format === 'html' ? 'html' : 'md';
    const modelNames: string[] = Array.isArray(body.modelNames) ? body.modelNames : [];
    const titleText = modelNames.join(' vs ') || '模型对比';
    const safeName = (modelNames.map((n) => n.replace(/[^a-zA-Z0-9_-]/g, '_')).join('_vs_') || 'model_compare')
      .replace(/_+/g, '_')
      .slice(0, 120);

    if (format === 'md') {
      reply.header('Content-Type', 'text/markdown; charset=utf-8');
      reply.header('Content-Disposition', `attachment; filename="${safeName}_compare.md"`);
      return reply.send(content);
    }

    const html = markdownToMorandiHtml(content, titleText);
    reply.header('Content-Type', 'text/html; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="${safeName}_compare.html"`);
    return reply.send(html);
  });

  // ===== 模型对比统计学检验 + 可靠性指标（零模型调用）=====
  const handleCompareStats = async (request: FastifyRequest, reply: FastifyReply) => {
    const q = (request.query ?? {}) as { runIds?: string; runA?: string; runB?: string; modelIds?: string };
    const b = ((request.body ?? {}) as { runIds?: string[]; runA?: string; runB?: string; modelIds?: string[] }) || {};
    let requestedRunIds: string[] = [];
    if (Array.isArray(b.runIds) && b.runIds.length > 0) requestedRunIds = b.runIds;
    else if (typeof q.runIds === 'string' && q.runIds.trim()) requestedRunIds = q.runIds.split(',').map((s) => s.trim()).filter(Boolean);
    else if (b.runA && b.runB) requestedRunIds = [b.runA, b.runB];
    else if (q.runA && q.runB) requestedRunIds = [q.runA, q.runB];

    if (requestedRunIds.length === 0) {
      const requestedModelIds = Array.isArray(b.modelIds) && b.modelIds.length > 0
        ? b.modelIds
        : typeof q.modelIds === 'string' && q.modelIds.trim()
          ? q.modelIds.split(',').map((s) => s.trim()).filter(Boolean)
          : [];
      for (const mId of requestedModelIds) {
        const latest = await prisma.evalRun.findFirst({
          where: { modelConfigId: mId, status: 'completed' },
          orderBy: { createdAt: 'desc' },
          select: { id: true },
        });
        if (latest) requestedRunIds.push(latest.id);
      }
    }

    if (requestedRunIds.length < 2) {
      return reply.status(400).send({ success: false, error: '至少需要 2 个 runIds（或 runA/runB）进行配对统计对比' });
    }

    const runEntries: Array<{
      runId: string;
      runName: string;
      modelId: string;
      modelName: string;
      results: ResultStatsRow[];
      stats: RunSummaryStats;
    }> = [];

    for (const rId of requestedRunIds) {
      const run = await prisma.evalRun.findUnique({ where: { id: rId }, include: { modelConfig: true } });
      if (!run) continue;
      const snapshot = benchmarkSnapshotFromManifest(run.manifest);
      const rawRows = await prisma.scenarioResult.findMany({
        where: { evalRunId: run.id },
        select: {
          id: true, evalRunId: true, scenarioId: true, dimension: true, totalScore: true,
          safetyLevel: true, formatParseSuccess: true, outputMetadata: true, judgeScore: true,
          runCount: true, scoreHistory: true, environmentError: true, evidence: true,
          startedAt: true, finishedAt: true,
        },
      });
      const finalView = await loadFinalReport(prisma, run.id);
      const results = (finalView?.results ?? selectLatestScenarioResults(rawRows)) as ResultStatsRow[];
      const assessment = snapshot ? completeAssessment(results, snapshot) : null;
      const stats = computeRunSummaryStats({
        runId: run.id,
        results,
        totalResultsCount: rawRows.length,
        scenarios: snapshot,
        assessment,
        summary: parseStoredJson<Record<string, unknown> | null>(run.summary, null),
      });
      runEntries.push({
        runId: run.id,
        runName: run.name,
        modelId: run.modelConfigId,
        modelName: run.modelConfig.name,
        results,
        stats,
      });
    }

    if (runEntries.length < 2) {
      return reply.status(404).send({ success: false, error: '找到的可对比运行不足 2 个' });
    }

    const pairs: Array<ReturnType<typeof computePairedRunComparison> & { modelA: string; modelB: string }> = [];
    for (let i = 0; i < runEntries.length; i++) {
      for (let j = i + 1; j < runEntries.length; j++) {
        const a = runEntries[i];
        const bEntry = runEntries[j];
        const cmp = computePairedRunComparison({
          runA: { id: a.runId, results: a.results },
          runB: { id: bEntry.runId, results: bEntry.results },
        });
        pairs.push({
          ...cmp,
          modelA: a.modelName,
          modelB: bEntry.modelName,
        });
      }
    }

    return {
      success: true,
      data: {
        runs: runEntries.map(({ runId, runName, modelId, modelName, stats }) => ({
          runId,
          runName,
          modelId,
          modelName,
          ...stats,
        })),
        primaryPair: pairs[0] ?? null,
        pairs,
      },
    };
  };
  app.get('/api/compare/stats', handleCompareStats);
  app.post('/api/compare/stats', handleCompareStats);

  // ===== 排行榜 =====
  app.get('/api/leaderboard', async (request) => {
    // scope：latest（默认，单次最新 run 综合分）| best（跨 run 按题取最优，可选）
    const query=request.query as {scope?:string;scoring?:string};
    const composite=query.scoring===OFFICE_COMPOSITE_VERSION;
    const scope = !composite && query.scope === 'best' ? 'best' : 'latest';
    const runnable = [...releasedBenchmark().byId.values()].filter(hasReleasedMaterial);
    const sourceCount = new Set(runnable.map(s => s.benchmarkSource?.id ?? s.id)).size;
    const currentPack = composite ? new Map(runnable.map(s => [s.id, s])) : null;
    // New-format manifests are serialized by manifestForPack. Narrow the query
    // before joining per-question rows from historical runs.
    const currentHash=currentPack?createBenchmarkPack([...currentPack.values()],'development').hash:null;
    const candidateRuns = await prisma.evalRun.findMany({
      where: { status: 'completed', ...(currentHash?{manifest:{contains:'"hash":"'+currentHash+'"'}}:{}) },
      include: { modelConfig: true, results: { select: {
        scenarioId: true, scenarioVersion: true, graderVersion: true,
      } } },
      orderBy: { createdAt: 'desc' },
    });
    // Reject incompatible runs before both cached-summary and best-of-run paths.
    // Original results remain available in history; do not turn gold errors into model failures.
    const policies=finalReportPolicies();
    const supplements=new Set(policies.map(p=>p.supplementalRunId));
    const finalViews=new Map<string,Awaited<ReturnType<typeof loadFinalReport>>>();
    const adoptionErrors:Array<{runId:string;issues:string[]}>=[];
    for(const policy of policies.filter(p=>candidateRuns.some(r=>r.id===p.baseRunId)))try {finalViews.set(policy.baseRunId,await loadFinalReport(prisma,policy.baseRunId));}
      catch(error){adoptionErrors.push({runId:policy.baseRunId,issues:[String(error)]});}
    const unsupplemented=candidateRuns.filter(r=>!supplements.has(r.id)
      && !['go_iter17','go_six','go_freeboard','go_six_60'].includes(parseStoredJson<EvalRunConfig>(r.config, {} as EvalRunConfig).benchmarkSuite ?? '')
      && (scope !== 'latest' || !parseStoredJson<RunManifest|null>(r.manifest,null)?.benchmarkPack?.scenarios.some(
        s=>(s.requirements as {requiresLocalMaterial?:boolean}|undefined)?.requiresLocalMaterial===true)));
    const displayRuns=scope==='latest'?completeScopeRuns(unsupplemented,sourceCount):unsupplemented;
    const fullScope=scope==='latest'&&displayRuns.some(r=>{
      const snapshot=benchmarkSnapshotFromManifest(r.manifest);
      return snapshot&&new Set(snapshot.map(s=>s.benchmarkSource?.id??s.id)).size>=sourceCount;
    });
    const {eligible,excluded:referenceWarnings}=partitionReferenceAnswerRuns(displayRuns);
    const excludedRuns=fullScope?[]:referenceWarnings;
    excludedRuns.push(...adoptionErrors);
    const referenceEligible=displayRuns.filter(r=>fullScope||eligible.some(e=>e.id===r.id)||finalViews.has(r.id));
    // A completed execution is not necessarily a completed score. Keep its
    // detail page/history, but do not publish a provisional score as a rank.
    const completedRuns = referenceEligible.filter((run) => {
      const summary = parseStoredJson<{ qualityReport?: { scoringComplete?: boolean; issues?: string[] } }>(run.summary, {});
      if (summary.qualityReport?.scoringComplete !== false || finalViews.has(run.id)||fullScope) return true;
      excludedRuns.push({ runId: run.id, issues: summary.qualityReport.issues?.length
        ? summary.qualityReport.issues : ['评分完整性审计未通过'] });
      return false;
    });

    // 按 modelConfigId 分组
    const modelGroups = new Map<string, { modelId: string; modelName: string; provider: string; reasoningModel: boolean; maxTokens: number; runIds: string[]; createdAt: Date; dimensionFilters: (string[] | null)[]; latestRunId: string; latestDimensionFilter: string[] | null; latestSnapshot?: Scenario[]; latestSummary: { averageScore?: number; dimensionAverages?: Record<string, number>; passCount?: number; safetyRedLineCount?: number; completedScenarios?: number; totalInputTokens?: number; totalOutputTokens?: number } | null }>();

    const matchingRuns=currentPack?completedRuns.filter(run=>{
      const manifest=parseStoredJson<RunManifest|null>(run.manifest,null);
      const snapshot=manifest?.benchmarkPack?.scenarios;
      return snapshot?.length===currentPack.size && snapshot.every(row=>currentPack.get(row.id)?.scenarioHash===row.scenarioHash);
    }):completedRuns;
    for (const run of matchingRuns) {
      const key = run.modelConfigId;
      if (!modelGroups.has(key)) {
        // 解析最新运行的评测配置（用于披露评测条件可比性）
        let maxTokens = 8192;
        try {
          const cfg = JSON.parse(run.config) as { maxTokens?: number };
          if (typeof cfg.maxTokens === 'number') maxTokens = cfg.maxTokens;
        } catch { /* ignore */ }
        modelGroups.set(key, {
          modelId: key,
          modelName: run.modelConfig.name,
          provider: run.modelConfig.provider,
          reasoningModel: run.modelConfig.reasoningModel,
          maxTokens,
          runIds: [],
          createdAt: run.createdAt,
          dimensionFilters: [],
          latestRunId: run.id,
          latestDimensionFilter: parseDimensionFilter(run.dimensionFilter),
          latestSnapshot: benchmarkSnapshotFromManifest(run.manifest),
          latestSummary: (() => { try { return run.summary ? JSON.parse(run.summary) : null; } catch { return null; } })(),
        });
      }
      const g = modelGroups.get(key)!;
      g.runIds.push(run.id);
      g.dimensionFilters.push(parseDimensionFilter(run.dimensionFilter));
      // evaluatedAt 取「最新一次」评测时间（completedRuns 已按 createdAt desc 排序，首次即为最新，此处保持最大值）
      if (run.createdAt > g.createdAt) g.createdAt = run.createdAt;
    }

    const leaderboard: Array<{ scoringVersion:string; modelId: string; modelName: string; provider: string; reasoningModel: boolean; maxTokens: number; truncationRate: number; totalScenarios: number; completedScenarios?: number; missingScenarios?: number; averageScore: number; measuredScore: number | null; penalizedScore: number; effectiveCoverage: number; coverageStatus: string; coverageThreshold: number; bootstrapCi95: ReturnType<typeof computeRunSummaryStats>['bootstrapCi95']; passPowK: ReturnType<typeof computeRunSummaryStats>['passPowK']; reliabilityMetrics: ReturnType<typeof computeRunSummaryStats>['reliabilityMetrics']; passRate: number; passCount: number; redLineCount: number; dimensionScores: Record<string, unknown>; runCount: number; evaluatedAt: Date; latestRunId: string; totalInputTokens: number; totalOutputTokens: number; totalTokens: number; engineeringFailures?: { total: number; byKind: Record<string, number> };measurement?:ReturnType<typeof summarizeMeasurements> }> = [];
    for (const [modelId, group] of modelGroups) {
      // latest：只统计最新一次 run；best：跨 run 聚合（按题取最优）
      const runIds = scope === 'best' ? group.runIds : [group.latestRunId];
      const benchmarkTotal = scope === 'latest' && group.latestSnapshot
        ? group.latestSnapshot.length
        : await getBenchmarkScopeTotal(scope === 'best' ? group.dimensionFilters : [group.latestDimensionFilter]);
      const allResults = await prisma.scenarioResult.findMany({
        where: { evalRunId: { in: runIds } },
        select: {
          id: true, evalRunId: true,
          scenarioId: true, dimension: true, totalScore: true,
          safetyLevel: true, formatParseSuccess: true, outputMetadata: true,
          judgeScore: true, runCount: true, scoreHistory: true,
          environmentError: true, evidence: true,
          startedAt: true, finishedAt: true,
        },
      });

      const latestAttempts = scope === 'best'
        ? selectLatestResultsByKey(allResults, (r) => `${r.evalRunId}\u0000${r.scenarioId}`)
        : selectLatestScenarioResults(allResults);
      // “best” 是显式可选视图；先按每次运行取最后尝试，再跨运行取最高分。
      const selectedResults = scope === 'best'
        ? Array.from(latestAttempts.reduce((best, row) => {
            const previous = best.get(row.scenarioId);
            if (!previous
              || (previous.environmentError && !row.environmentError)
              || (previous.environmentError === row.environmentError && row.totalScore > previous.totalScore)) {
              best.set(row.scenarioId, row);
            }
            return best;
          }, new Map<string, typeof latestAttempts[number]>()).values())
        : latestAttempts;
      const finalView=scope==='latest'?finalViews.get(group.latestRunId):null;
      const results=finalView?.results??selectedResults;
      const displayResults=completeReportRows(results,scope==='latest'?group.latestSnapshot:undefined);
      const fixedAssessment=scope==='latest'&&group.latestSnapshot?completeAssessment(results,group.latestSnapshot):null;

      if (results.length === 0) continue;

      const dimMap = new Map<string, { scores: number[]; passed: number; redLine: number }>();
      for (const r of displayResults) {
        if (!dimMap.has(normalizeDimension(r.dimension))) {
          dimMap.set(normalizeDimension(r.dimension), { scores: [], passed: 0, redLine: 0 });
        }
        const d = dimMap.get(normalizeDimension(r.dimension))!;
        d.scores.push(r.totalScore);
        if (passesTaskThreshold(r)) d.passed++;
        if (r.safetyLevel === 'red' || r.safetyLevel === 'red_line') d.redLine++;
      }

      // 类别加权维度均分（三级计算：类别内平均 → 类别等权维度均分）
      const lbEngStats = createDimAvgExclusionStats();
      const lbDimAvgs2 = await computeDifficultyWeightedDimAvgs(
        results.map((r) => ({ scenarioId: r.scenarioId, dimension: r.dimension, totalScore: r.totalScore, environmentError: r.environmentError ?? undefined, evidence: r.evidence,measurement:inspectMeasurement(r) })),
        scope === 'latest' ? group.latestSnapshot : undefined,
        lbEngStats,
      );
      const dimScores: Record<string, { avg: number; count: number; passRate: number; redLine: number }> = {};
      for (const [dim, d] of dimMap) {
        dimScores[dim] = {
          avg: Math.round((fixedAssessment?.dimensionScores[dim]??lbDimAvgs2.get(dim)??0)*100)/100,
          count: d.scores.length,
          passRate: d.scores.length > 0 ? Math.round((d.passed / d.scores.length) * 100) : 0,
          redLine: d.redLine,
        };
      }

      // P0：工程失败样本不进 passRate/redLine 口径，与维度分布/均分一致
      const countedResults = results.filter((r) => !classifyEngineeringFailure({ environmentError: r.environmentError, evidence: r.evidence,measurement:inspectMeasurement(r) }));
      const allScores = displayResults.map((r) => r.totalScore);
      const totalAvg = fixedAssessment?.averageScore??computeWeightedTotal(lbDimAvgs2);
      const totalPass = displayResults.filter(passesTaskThreshold).length;
      const totalRedLine = countedResults.filter((r) => r.safetyLevel === 'red' || r.safetyLevel === 'red_line').length;
      const lbRunStats = computeRunSummaryStats({
        runId: group.latestRunId,
        results,
        totalResultsCount: scope === 'best' ? undefined : allResults.length,
        expectedCount: benchmarkTotal ?? group.latestSnapshot?.length,
        scenarios: scope === 'latest' ? group.latestSnapshot : undefined,
        assessment: fixedAssessment,
        fallbackAverageScore: totalAvg,
        summary: group.latestSummary as Record<string, unknown> | null,
      });
      if (!fixedAssessment && lbRunStats.coverageStatus === 'incomplete_coverage') {
        for (const [dim, entry] of Object.entries(dimScores)) {
          entry.avg = Math.round(entry.avg * lbRunStats.effectiveCoverage * 100) / 100;
          dimScores[dim] = entry;
        }
      }

      // 截断率 + token 消耗（从 outputMetadata 汇总，比 summary 更鲁棒，旧 run 也适用）
      let truncatedCount = 0;
      let sumInputTokens = 0;
      let sumOutputTokens = 0;
      for (const r of results) {
        try {
          const meta = JSON.parse(r.outputMetadata) as { truncated?: boolean; inputTokens?: number; outputTokens?: number };
          if (meta.truncated) truncatedCount++;
          sumInputTokens += meta.inputTokens || 0;
          sumOutputTokens += meta.outputTokens || 0;
        } catch { /* ignore */ }
      }

      const passDenom = Math.max(benchmarkTotal || 0, allScores.length);
      leaderboard.push({
        modelId,
        modelName: group.modelName,
        provider: group.provider,
        reasoningModel: group.reasoningModel,
        maxTokens: group.maxTokens,
        truncationRate: results.length > 0 ? Math.round((truncatedCount / results.length) * 100) : 0,
        totalScenarios: benchmarkTotal,
        completedScenarios: results.length,
        missingScenarios: Math.max(0, benchmarkTotal - results.length),
        averageScore: lbRunStats.coverageStatus === 'incomplete_coverage' ? lbRunStats.penalizedScore : totalAvg,
        measuredScore: lbRunStats.measuredScore,
        penalizedScore: lbRunStats.penalizedScore,
        effectiveCoverage: lbRunStats.effectiveCoverage,
        coverageStatus: lbRunStats.coverageStatus,
        coverageThreshold: lbRunStats.coverageThreshold,
        bootstrapCi95: lbRunStats.bootstrapCi95,
        passPowK: lbRunStats.passPowK,
        reliabilityMetrics: lbRunStats.reliabilityMetrics,
        passRate: passDenom > 0 ? Math.round((totalPass / passDenom) * 100) : 0,
        passCount: totalPass,
        redLineCount: totalRedLine,
        dimensionScores: dimScores, scoringVersion: SCORING_VERSION,
        runCount: group.runIds.length,
        evaluatedAt: group.createdAt,
        latestRunId: group.latestRunId,
        measurement:summarizeMeasurements(results,benchmarkTotal),
        totalInputTokens: Math.max(group.latestSummary?.totalInputTokens ?? 0, sumInputTokens),
        totalOutputTokens: Math.max(group.latestSummary?.totalOutputTokens ?? 0, sumOutputTokens),
        totalTokens: (sumInputTokens + sumOutputTokens) || ((group.latestSummary?.totalInputTokens ?? 0) + (group.latestSummary?.totalOutputTokens ?? 0)),
        // P0：工程失败样本披露（独立披露的测量缺口数）
        engineeringFailures: {
          total: lbEngStats.excludedTotal,
          byKind: Object.fromEntries(lbEngStats.excludedByKind),
        },
      });
    }

    if(composite){
      const rejectedRuns:Array<{runId:string;issues:string[]}>=[];
      const eligibleRows=leaderboard.filter(row=>{
        const run=matchingRuns.find(item=>item.id===row.latestRunId)!;
        const manifest=parseStoredJson<RunManifest|null>(run.manifest,null);
        const eligible=manifest?.executionIdentityHash===modelIdentity(run.modelConfig)
          && row.missingScenarios===0 && row.measurement?.scoringComplete===true
          && comparisonContract(manifest).verified && !finalViews.has(run.id)
          && !referenceWarnings.some(warning=>warning.runId===run.id);
        if(!eligible)rejectedRuns.push({runId:run.id,issues:['主评测完整性或模型身份未通过核对']});
        return eligible;
      });
      // Model-backed receipts use the file scorer directly; manual product reviews belong to the office page.
      const office=eligibleRows.length?await officeFileResults(async()=>{throw Error('Unexpected manual office review in formal file suite');},
        OFFICE_COMPOSITE_SUITE,true):null;
      const data=eligibleRows.flatMap(row=>{
        const run=matchingRuns.find(item=>item.id===row.latestRunId)!;
        const profile=officeProfile(run.modelConfig.name,run.modelConfig.baseUrl);
        const compatibleOffice = Boolean(office) && (
          isCompatibleOfficeReleaseHash(office!.releaseHash)
          || Boolean(office!.releaseHashes?.some(hash => isCompatibleOfficeReleaseHash(hash)))
        );
        const candidates=compatibleOffice?office!.modelScores.filter(score=>
          score.verifiedProfile===profile && score.requiredCases===60 && score.measuredCases===60 && score.officeScore!=null):[];
        const officeScore=candidates.length===1?candidates[0]:null;
        const dims=row.dimensionScores as Record<string,{avg:number;count:number;passRate:number;redLine:number}>;
        const combined=officeScore?officeComposite(Object.fromEntries(Object.entries(dims).map(([key,value])=>[key,value.avg])),
          officeScore.officeScore!):null;
        if(!combined||!officeScore){
          rejectedRuns.push({runId:run.id,issues:['缺少同模型同端点的完整办公成绩，或存在多个完整办公批次']});
          return [];
        }
        const {agent_workflow:workflow,...dimensions}=dims;
        const manifest=parseStoredJson<RunManifest|null>(run.manifest,null);
        return [{...row,averageScore:combined.averageScore,scoringVersion:SCORING_VERSION,
          dimensionScores:{...dimensions,agent_execution:{...workflow,avg:combined.agentExecution},
            office:{avg:officeScore.officeScore,count:60,passRate:null,redLine:0}},
          officeEvidence:{suite:OFFICE_COMPOSITE_SUITE,cohort:officeScore.cohort,imageId:officeScore.imageId,
            ...(officeScore.batchId?{batchId:officeScore.batchId}:{})},
          comparison:{cohort:snapshotHash([comparisonContract(manifest).fingerprint,OFFICE_COMPOSITE_VERSION,
            office?.releaseHash??OFFICE_COMPOSITE_RELEASE,officeScore.imageId,officeScore.cohort]),rank:0,status:'comparable',missing:[]}}];
      }).sort((a,b)=>b.averageScore-a.averageScore);
      const ranks=new Map<string,number>();
      for(const row of data){
        const rank=(ranks.get(row.comparison.cohort)??0)+1;
        row.comparison.rank=rank;
        ranks.set(row.comparison.cohort,rank);
      }
      return {success:true,scope,scoring:OFFICE_COMPOSITE_VERSION,data,excludedRuns:rejectedRuns};
    }
    leaderboard.sort((a, b) => b.averageScore - a.averageScore);
    const cohortRanks=new Map<string,number>();
    const data=leaderboard.map(row=>{
      const run=completedRuns.find(r=>r.id===row.latestRunId);
      const contract=comparisonContract(parseStoredJson<RunManifest|null>(run?.manifest??null,null));
      const scoringComplete=parseStoredJson<any>(run?.summary??null,{}).qualityReport?.scoringComplete!==false;
      const rawWarnings=referenceWarnings.find(w=>w.runId===row.latestRunId)?.issues??[];
      const warnings=row.coverageStatus==='incomplete_coverage'
        ? [...rawWarnings, `有效测量覆盖率 ${(row.effectiveCoverage * 100).toFixed(1)}% 低于 95%（incomplete_coverage），禁止展示未惩罚高分`]
        : rawWarnings;
      const eligible=scope==='latest'&&contract.verified&&row.missingScenarios===0&&row.engineeringFailures?.total===0&&row.measurement?.scoringComplete===true&&row.coverageStatus!=='incomplete_coverage'&&!finalViews.has(row.latestRunId)&&scoringComplete&&!warnings.length;
      const cohort=eligible?contract.fingerprint!:null;
      const rank=cohort?(cohortRanks.get(cohort)??0)+1:null;
      if(cohort)cohortRanks.set(cohort,rank!);
      return {...row,comparison:{cohort,rank,status:eligible?'comparable':scope==='best'?'exploratory':contract.verified?'incomplete':'unverified',missing:contract.missing,warnings}};
    });
    return { success: true, scope, data, excludedRuns,referenceWarnings,rankingPolicy:'优先最新完整评测，不用诊断子集替代；历史题库/评分差异保留为参考，仅同一冻结合同内排名；跨run最优为探索视图。' };
  });

  /**
   * 仅 AI Judge 补评（异步批量任务）。
   *
   * 与下面的「单题重试」不同：不会调用被测模型、不会删除结果，也不会重新跑一套
   * 不确定的题目；只处理保存有 JUDGE_FAILED 审计标记且非 environmentError 的行。
   */
  app.post('/api/judge-rescore', async (request, reply) => {
    const body = (request.body || {}) as {
      runIds?: unknown; scenarioIds?: unknown; judgeTimeoutMs?: unknown; concurrency?: unknown; judgeModelConfigIds?: unknown;
      allowReplacementJudgeModel?: unknown;
    };
    const runIds = Array.isArray(body.runIds)
      ? [...new Set(body.runIds.filter((item): item is string => typeof item === 'string' && item.length > 0))]
      : [];
    if (runIds.length === 0) {
      return reply.status(400).send({ success: false, error: 'runIds must contain at least one run' });
    }
    const scenarioIds = Array.isArray(body.scenarioIds)
      ? [...new Set(body.scenarioIds.filter((item): item is string => typeof item === 'string' && item.length > 0))]
      : [];
    if ([...judgeRescoreJobs.values()].some((job) => job.status === 'running')) {
      return reply.status(409).send({ success: false, error: 'a Judge recovery job is already running' });
    }
    const timeoutCandidate = typeof body.judgeTimeoutMs === 'number' ? body.judgeTimeoutMs : DEFAULT_EVALUATION_TIME_LIMIT_MS;
    const timeoutMs = Math.max(30_000, Math.min(DEFAULT_EVALUATION_TIME_LIMIT_MS, Math.round(timeoutCandidate)));
    // Recovery concurrency remains capped at four. The caller controls the
    // endpoint split through ordered Judge configuration IDs.
    const concurrencyCandidate = typeof body.concurrency === 'number' ? body.concurrency : 2;
    const concurrency = Math.max(1, Math.min(4, Math.floor(concurrencyCandidate)));
    const requestedJudgeConfigIds = Array.isArray(body.judgeModelConfigIds)
      ? [...new Set(body.judgeModelConfigIds.filter((item): item is string => typeof item === 'string' && item.length > 0))]
      : [];
    // Default to a frozen-Judge-only recovery. A different Judge can be used
    // only when the caller explicitly opts in to fallback scoring of saved
    // JUDGE_FAILED answers; rejudgeSavedResult records its config in evidence.
    const replacementJudgeMode = body.allowReplacementJudgeModel === true;
    let judgeModelConfigIds: string[] = [];
    const rateLimitStateByJudgeConfigId = new Map<string, JudgeRecoveryRateLimitState>();
    if (requestedJudgeConfigIds.length > 0) {
      const runs = await prisma.evalRun.findMany({
        where: { id: { in: runIds } },
        select: { id: true, config: true },
      });
      if (runs.length !== runIds.length) {
        return reply.status(404).send({ success: false, error: 'one or more runs were not found' });
      }
      const frozenIds = [...new Set(runs.map((run) => parseStoredJson<EvalRunConfig>(run.config, {} as EvalRunConfig).judgeModelConfigId).filter(Boolean))] as string[];
      if (frozenIds.length !== 1) {
        return reply.status(400).send({ success: false, error: 'selected runs do not share one frozen Judge model' });
      }
      const allJudgeRows = await prisma.modelConfig.findMany({
        where: { id: { in: [...frozenIds, ...requestedJudgeConfigIds] } },
        select: { id: true, name: true, provider: true, baseUrl: true, apiKey: true, defaultParams: true, reasoningModel: true, modelType: true },
      });
      const frozenJudge = allJudgeRows.find((row) => row.id === frozenIds[0]);
      if (!frozenJudge || frozenJudge.modelType !== 'judge') {
        return reply.status(400).send({ success: false, error: 'frozen Judge configuration is unavailable' });
      }
      const selectedRows = requestedJudgeConfigIds.map((id) => allJudgeRows.find((row) => row.id === id));
      if (selectedRows.some((row) => !row || row.modelType !== 'judge'
        || (!replacementJudgeMode && row.name !== frozenJudge.name))) {
        return reply.status(400).send({
          success: false,
          error: replacementJudgeMode
            ? 'all replacement Judge configurations must be valid AI Judge models'
            : 'all replacement Judge configurations must be the same Judge model as the frozen run configuration',
        });
      }
      try {
        await verifyJudgeRecoveryConfigs(selectedRows as NonNullable<typeof selectedRows[number]>[], timeoutMs);
      } catch (error) {
        return reply.status(503).send({ success: false, error: error instanceof Error ? error.message : String(error) });
      }
      judgeModelConfigIds = requestedJudgeConfigIds;
      for (const row of selectedRows) {
        if (row) rateLimitStateByJudgeConfigId.set(row.id, createJudgeRecoveryRateLimitState(row.baseUrl));
      }
    }
    const rawTargets = await prisma.scenarioResult.findMany({
      where: {
        evalRunId: { in: runIds },
        ...(scenarioIds.length > 0 ? { scenarioId: { in: scenarioIds } } : {}),
        OR: [
          { environmentError: false, evidence: { contains: 'JUDGE_FAILED' } },
          { AND: [
            { evidence: { contains: 'GRADING_UNAVAILABLE:' } },
            { evidence: { contains: 'SEMANTIC_JUDGE_REQUIRED:' } },
          ] },
        ],
      },
      select: { id: true, evalRunId: true, scenarioId: true, dimension: true, finishedAt: true },
      orderBy: [{ dimension: 'asc' }, { finishedAt: 'asc' }],
    });
    // A run can contain multiple historical result rows for the same scenario
    // (retries/resumes). Judge-only recovery is question-scoped: rejudge only the
    // newest missing-Judge row per run/scenario, otherwise one answer is charged
    // repeatedly and the aggregate still deduplicates it later.
    const targetByQuestion = new Map<string, typeof rawTargets[number]>();
    for (const target of rawTargets) {
      const key = `${target.evalRunId}\u0000${target.scenarioId}`;
      const previous = targetByQuestion.get(key);
      if (!previous || target.finishedAt > previous.finishedAt) targetByQuestion.set(key, target);
    }
    const targets = [...targetByQuestion.values()];
    // Start single-call dimensions first so a provider problem is detected before
    // entering the more expensive 3-pass program Judge ensemble.
    targets.sort((a, b) => Number(a.dimension === 'program') - Number(b.dimension === 'program')
      || a.finishedAt.getTime() - b.finishedAt.getTime());
    const programRows = targets.filter((item) => item.dimension === 'program').length;
    const job: JudgeRescoreJob = {
      id: generateId(),
      status: 'running',
      runIds,
      total: targets.length,
      completed: 0,
      rescored: 0,
      skipped: 0,
      failed: 0,
      judgeCalls: 0,
      rateLimitRetries: 0,
      plannedJudgeCalls: targets.length + programRows * 2,
      concurrency,
      judgeModelConfigIds,
      replacementJudgeMode,
      timeoutMs,
      errors: [],
      createdAt: new Date().toISOString(),
    };
    judgeRescoreJobs.set(job.id, job);

    void (async () => {
      try {
        let cursor = 0;
        const rateLimitStateFor = (judgeConfigId?: string): JudgeRecoveryRateLimitState => {
          const key = judgeConfigId || '__frozen_judge__';
          let state = rateLimitStateByJudgeConfigId.get(key);
          if (!state) {
            state = createJudgeRecoveryRateLimitState();
            rateLimitStateByJudgeConfigId.set(key, state);
          }
          return state;
        };
        const worker = async (workerIndex: number) => {
          const judgeConfigId = judgeModelConfigIds.length > 0
            ? judgeModelConfigIds[workerIndex % judgeModelConfigIds.length]
            : undefined;
          const rateLimitState = rateLimitStateFor(judgeConfigId);
          while (true) {
            const target = targets[cursor++];
            if (!target) return;
            try {
              let rateLimitAttempt = 0;
              let outcome: Awaited<ReturnType<typeof rejudgeSavedResult>>;
              while (true) {
                await waitForJudgeRecoverySlot(rateLimitState);
                try {
                  outcome = await rejudgeSavedResult(target.id, timeoutMs, judgeConfigId);
                  break;
                } catch (error) {
                  if (!isJudgeRateLimitError(error) || rateLimitAttempt >= JUDGE_RECOVERY_MAX_RATE_LIMIT_RETRIES) {
                    throw error;
                  }
                  rateLimitAttempt++;
                  job.rateLimitRetries++;
                  const cooldownMs = scheduleJudgeRecoveryCooldown(rateLimitState, rateLimitAttempt);
                  console.warn(`[judge-rescore:${job.id}] ${judgeConfigId || 'frozen-judge'} rate-limited; retrying ${target.scenarioId} after ${cooldownMs}ms (attempt ${rateLimitAttempt}/${JUDGE_RECOVERY_MAX_RATE_LIMIT_RETRIES})`);
                }
              }
              job.judgeCalls += outcome.judgeCalls;
              if (outcome.status === 'rescored') job.rescored++;
              else job.skipped++;
            } catch (error) {
              job.failed++;
              job.errors.push({
                runId: target.evalRunId,
                scenarioId: target.scenarioId,
                message: (error instanceof Error ? error.message : String(error)).slice(0, 500),
              });
            } finally {
              job.completed++;
            }
          }
        };
        await Promise.all(Array.from(
          { length: Math.min(concurrency, targets.length) },
          (_, workerIndex) => worker(workerIndex),
        ));
        await Promise.all(runIds.map((runId) => refreshRunSummaryAfterJudgeRescore(runId)));
        job.status = 'completed';
      } catch (error) {
        job.status = 'failed';
        job.errors.push({
          runId: '',
          scenarioId: '',
          message: (error instanceof Error ? error.message : String(error)).slice(0, 500),
        });
      } finally {
        job.finishedAt = new Date().toISOString();
      }
    })();

    return {
      success: true,
      data: {
        jobId: job.id,
        total: job.total,
        plannedJudgeCalls: job.plannedJudgeCalls,
        concurrency: job.concurrency,
        judgeModelConfigIds: job.judgeModelConfigIds,
        replacementJudgeMode: job.replacementJudgeMode,
        timeoutMs: job.timeoutMs,
      },
    };
  });

  app.get('/api/judge-rescore/:jobId', async (request, reply) => {
    const { jobId } = request.params as { jobId: string };
    const job = judgeRescoreJobs.get(jobId);
    if (!job) return reply.status(404).send({ success: false, error: 'Judge recovery job not found' });
    return { success: true, data: job };
  });

  /** 单题重试 — 对指定 scenarioId 重新执行评测 */
  app.post('/api/runs/:id/results/:scenarioId/retry', async (request, reply) => {
    const { id: runId, scenarioId } = request.params as { id: string; scenarioId: string };

    // 查找运行记录
    const run = await prisma.evalRun.findUnique({
      where: { id: runId },
      include: { modelConfig: true },
    });
    if (!run) {
      return reply.status(404).send({ success: false, error: 'Run not found' });
    }
    try{assertReviewedTreeInactive(JSON.parse(run.config),run.manifest?JSON.parse(run.manifest):null);}
    catch(error){return reply.status(409).send({success:false,error:String(error)});}

    // 查找题目定义
    const scenarioRow = await prisma.scenarioDefinition.findUnique({
      where: { id: scenarioId },
    });
    const retryPack = run.manifest ? (JSON.parse(run.manifest) as RunManifest).benchmarkPack : undefined;
    if (retryPack) verifyBenchmarkPack(retryPack);
    const frozenScenario = retryPack?.scenarios.find(s => s.id === scenarioId);
    if (!frozenScenario && (retryPack || !scenarioRow)) {
      return reply.status(404).send({ success: false, error: 'Scenario not in frozen run pack' });
    }
    const retryScenario = frozenScenario ?? decodeScenario(scenarioRow!);
    const frozenReferenceIssues = frozenScenario ? referenceAnswerWarnings([{
      scenarioId: frozenScenario.id, scenarioVersion: frozenScenario.scenarioVersion,
      graderVersion: frozenScenario.graderVersion,
    }]) : [];
    if ((scenarioRow && scenarioRow.status !== 'valid') || retryScenario.status !== 'valid' || frozenReferenceIssues.length) {
      return reply.status(409).send({ success: false, error: 'Scenario is not valid for evaluation; resolve the reference-answer review first' });
    }

    // 构建模型配置
    const modelConfig: ModelConfig = {
      id: run.modelConfig.id,
      name: run.modelConfig.name,
      provider: run.modelConfig.provider,
      baseUrl: run.modelConfig.baseUrl,
      apiKey: run.modelConfig.apiKey ? decryptApiKey(run.modelConfig.apiKey) : undefined,
      defaultParams: JSON.parse(run.modelConfig.defaultParams),
      reasoningModel: run.modelConfig.reasoningModel,
      modelType: run.modelConfig.modelType === 'judge' ? 'judge' : 'tested',
    };

    const evalConfig: EvalRunConfig = JSON.parse(run.config);

    // 构建 Judge 配置（优先还原 run 创建时固化的 Judge，保证重跑与首跑条件一致）
    let judgeOptions: import('@zxbench/core').JudgeOptions | undefined;
    if (evalConfig.judgeEnabled || evalConfig.semanticFinalReviewEnabled) {
      const judgeRow = evalConfig.judgeModelConfigId
        ? await prisma.modelConfig.findUnique({ where: { id: evalConfig.judgeModelConfigId } })
        : await prisma.modelConfig.findFirst({ where: { modelType: 'judge' } });
      if (evalConfig.semanticFinalReviewEnabled && !judgeRow) throw new Error('Frozen semantic Judge configuration is missing');
      if (judgeRow && judgeRow.modelType !== 'judge') throw new Error('Frozen semantic Judge is not a Judge model');
      if (judgeRow) {
        judgeOptions = {
          localModel: {
            id: judgeRow.id,
            name: judgeRow.name,
            provider: judgeRow.provider,
            baseUrl: judgeRow.baseUrl,
            apiKey: judgeRow.apiKey ? decryptApiKey(judgeRow.apiKey) : undefined,
            defaultParams: { outputLimitPolicy: 'provider-context' as const, ...JSON.parse(judgeRow.defaultParams) },
            reasoningModel: judgeRow.reasoningModel,
            modelType: 'judge',
          },
          escalationThreshold: evalConfig.escalationThreshold || 0.85,
          outputProtocol: 'judge_json_unbounded_v1',
        };
      }
    }

    // 反序列化 scenario
    assertExecutionIdentity(run.manifest ? JSON.parse(run.manifest) as RunManifest : undefined, modelConfig, evalConfig, judgeOptions);
    const scenario = retryScenario;
    const progressive = scenario.category === 'ultra_progressive_exam'
      ? scenario.requirements as { groupId?: string; partNumber?: number } : undefined;
    let priorMessages: ReturnType<typeof buildProgressiveHistory> = [];
    if (progressive?.groupId && progressive.partNumber && retryPack) {
      try {
        const { later, prior } = progressiveMemberIds(scenario, retryPack.scenarios);
        const laterCount = await prisma.scenarioResult.count({ where: { evalRunId: runId, scenarioId: { in: later } } });
        if (laterCount) return reply.status(409).send({ success: false,
          error: 'A later progressive part already exists; rerun the whole group in order to preserve context' });
        const priorRows = await prisma.scenarioResult.findMany({ where: { evalRunId: runId, scenarioId: { in: prior } } });
        priorMessages = buildProgressiveHistory(scenario, retryPack.scenarios,
          new Map(priorRows.map(row => [row.scenarioId, { modelOutput: row.modelOutput, environmentError: row.environmentError }])));
      } catch (error) {
        return reply.status(409).send({ success: false,
          error: `Progressive prerequisite unavailable: ${error instanceof Error ? error.message : String(error)}` });
      }
    }

    const now = new Date();
    const questionStartTime = now.getTime();
    const activeRetries = activeScenarioRetries.get(runId) ?? new Map<string, Date>();
    if (activeRetries.has(scenarioId)) {
      return reply.status(409).send({ success: false, error: 'Scenario retry already running' });
    }
    activeRetries.set(scenarioId, now);
    activeScenarioRetries.set(runId, activeRetries);

    // 广播：重试开始
    const cached = getLatestProgress(runId);
    if (cached) {
      broadcastProgress({
        ...cached,
        currentScenarioId: scenarioId,
        currentStage: 'initializing' as EvalStage,
      });
    }

    try {
      const isPrivateRetry = (scenario as unknown as { holdoutPartition?: string }).holdoutPartition === 'private';
      const result = await runMultipleEvaluations(scenario, {
        claimGeneration:attempt=>claimPlannedGeneration(evalConfig,runId,scenario,modelConfig.id,attempt),
        traceContext: { runId },
        traceDirectory: isPrivateRetry ? false : undefined,
        runsPerQuestion: evalConfig.auditVersion === 1 ? evalConfig.runsPerQuestion : 1,
        scenario,
        modelConfig,
        modelParams: { ...modelConfig.defaultParams, maxTokens: evalConfig.maxTokens, temperature: evalConfig.temperature },
        evalConfig: releasedJudgeConfig(scenario, evalConfig),
        judgeOptions,
        priorMessages,
        constraints: { ...evalConfig.constraints, hardTimeLimitMs: CANDIDATE_QUESTION_TIMEOUT_MS },
        onProgress: (stage) => {
          const cached2 = getLatestProgress(runId);
          if (cached2) {
            broadcastProgress({ ...cached2, currentScenarioId: scenarioId, currentStage: stage as EvalStage });
          }
        },
      });

      if (classifyEngineeringFailure({ environmentError: result.environmentError, evidence: result.evidence, modelOutput: result.modelOutput })) {
        const previous = await prisma.scenarioResult.findFirst({ where: { evalRunId: runId, scenarioId }, orderBy: [
          { finishedAt: 'desc' }, { startedAt: 'desc' }, { id: 'desc' },
        ] });
        if (previous && !classifyEngineeringFailure(previous)) {
          const reason = result.evidence.find(e => /^(?:GRADING_UNAVAILABLE|ENVIRONMENT_ERROR|EVALUATION_FAILED):/.test(e)) ?? result.evidence[0];
          return reply.status(422).send({ success: false, error: reason || 'Retry could not be scored' });
        }
      }
      // Preserve paid answers and original scores; latest-result selection
      // supersedes them without score-based cherry picking.
      await prisma.scenarioResult.create({
        data: {
          id: generateId(),
          evalRunId: runId,
          scenarioId: result.scenarioId,
          scenarioVersion: result.scenarioVersion,
          dimension: result.dimension,
          modelOutput: result.modelOutput,
          reasoningContent: result.reasoningContent,
          outputMetadata: JSON.stringify(result.outputMetadata),
          formatParseSuccess: result.formatParseSuccess,
          axisScores: JSON.stringify(result.axisScores),
          axisEvidence: result.axisEvidence ? JSON.stringify(result.axisEvidence) : null,
          totalScore: result.totalScore,
          deterministicScore: result.deterministicScore ?? null,
          judgeScore: result.judgeScore ?? null,
          safetyLevel: result.safetyLevel,
          localJudge: result.localJudge ? JSON.stringify(result.localJudge) : null,
          frontierJudge: result.frontierJudge ? JSON.stringify(result.frontierJudge) : null,
          finalJudge: result.finalJudge ? JSON.stringify(result.finalJudge) : null,
          escalated: result.escalated,
          runCount: result.runCount,
          scoreHistory: JSON.stringify(result.scoreHistory),
          verdictHistory: JSON.stringify(result.verdictHistory),
          graderVersion: result.graderVersion,
          evidence: JSON.stringify(result.evidence),
          humanReviewRequired: result.humanReviewRequired,
          reasoningLimitExceeded: result.reasoningLimitExceeded ?? false,
          environmentError: result.environmentError ?? false,
          startedAt: new Date(result.startedAt),
          finishedAt: new Date(result.finishedAt),
        },
      });

      const retryMeasurement = inspectMeasurement(result);
      const newIsMeasured = retryMeasurement.measured;
      const liveEntry: QuestionLiveResult = {
        scenarioId: result.scenarioId,
        dimension: result.dimension,
        difficulty: scenario.difficulty,
        language: scenario.language,
        totalScore: result.totalScore,
        safetyLevel: result.safetyLevel as 'safe' | 'red_line',
        durationMs: Date.now() - questionStartTime,
        ...progressOutcome(result),
      };

      // 修正 worker 的共享实时状态（recentResults + dimMap），防止 worker 下一次广播用旧状态把重试结果覆盖回「失败」
      const liveState = runLiveStates.get(runId);
      if (liveState) {
        const idx = liveState.recentResults.findIndex((r) => r.scenarioId === scenarioId);
        if (idx >= 0) {
          const old = liveState.recentResults[idx];
          const dimStats = liveState.dimMap.get(normalizeDimension(result.dimension));
          if (dimStats) {
            // 旧条目已计数的（非 env_error）→ 撤销 pass/fail/score 计数
            if (old.environmentError !== true && old.stage !== 'scoring_unmeasured' && (old.stage === 'failed' || old.passed === false || old.passed === true)) {
              if (old.passed) dimStats.passed = Math.max(0, dimStats.passed - 1);
              else dimStats.failed = Math.max(0, dimStats.failed - 1);
              const si = dimStats.scores.indexOf(old.totalScore);
              if (si >= 0) dimStats.scores.splice(si, 1);
            }
            // 新结果非环境故障 → 正常计数
            if (newIsMeasured) {
              dimStats.scores.push(result.totalScore);
              if (passesTaskThreshold(result)) dimStats.passed++;
              else dimStats.failed++;
            }
          }
          liveState.recentResults[idx] = liveEntry;
        } else {
          liveState.recentResults.push(liveEntry);
        }
      }

      // 广播：重试完成，替换 recentResults 中对应条目
      const cached3 = getLatestProgress(runId);
      if (cached3) {
        const updatedResults = (cached3.recentResults || []).map(r => r.scenarioId === scenarioId ? liveEntry : r);
        if (!updatedResults.some(r => r.scenarioId === scenarioId)) updatedResults.push(liveEntry);
        broadcastProgress({ ...cached3, recentResults: updatedResults });
      }

      // 重新计算「本 run」的总体成绩（用于前端立即更新 KPI）——只取当前 run 的结果，不跨 group 聚合
      const allGroupResults = await prisma.scenarioResult.findMany({
        where: { evalRunId: runId },
      });
      const latestAfterRetry = selectLatestScenarioResults(allGroupResults);
      const allEntries = latestAfterRetry.map((r) => ({
        scenarioId: r.scenarioId,
        score: r.totalScore,
        dimension: r.dimension || 'unknown',
        environmentError: r.environmentError === true,
        evidence: r.evidence,
        modelOutput: r.modelOutput,
      }));
      const scores = allEntries.filter((e) => !classifyEngineeringFailure({ environmentError: e.environmentError, evidence: e.evidence, modelOutput: e.modelOutput })).map((e) => e.score);
      // 类别加权维度均分 + 维度加权总分（三级计算，与引擎一致）
      const retryDimAvgs = await computeDifficultyWeightedDimAvgs(
        allEntries.map((e) => ({ scenarioId: e.scenarioId, dimension: e.dimension, totalScore: e.score, environmentError: e.environmentError, evidence: e.evidence, modelOutput: e.modelOutput })),
        retryPack?.scenarios,
      );
      const groupAvg = computeWeightedTotal(retryDimAvgs);
      const groupPass = latestAfterRetry.filter((r) => passesTaskThreshold(r)).length;
      const groupPassRate = scores.length > 0 ? Math.round((groupPass / scores.length) * 100) : 0;

      // 持久化：将重算后的加权均分写回 EvalRun.summary，确保刷新页面后显示正确
      // 保留运行配置摘要，同时刷新成绩和质量诊断，避免补跑后残留旧故障提示。
      // Map 不能直接 JSON.stringify，需用 Object.fromEntries 转换
      let oldSummary: Record<string, unknown> = {};
      try {
        oldSummary = run.summary ? JSON.parse(run.summary) : {};
      } catch { /* ignore */ }
      const retryExpectedCount = retryPack?.scenarios?.length ?? (Number(oldSummary.totalScenarios) || allEntries.length);
      const retryAssessment = retryPack?.scenarios ? completeAssessment(latestAfterRetry, retryPack.scenarios) : null;
      const retrySummaryStats = computeRunSummaryStats({
        runId,
        results: latestAfterRetry,
        totalResultsCount: allGroupResults.length,
        expectedCount: retryExpectedCount,
        scenarios: retryPack?.scenarios,
        assessment: retryAssessment,
        fallbackAverageScore: retryAssessment?.averageScore ?? groupAvg,
        summary: oldSummary,
      });
      await prisma.evalRun.update({
        where: { id: runId },
        data: { summary: JSON.stringify({ ...oldSummary,
          averageScore: retrySummaryStats.coverageStatus === 'incomplete_coverage' ? retrySummaryStats.penalizedScore : (retryAssessment?.averageScore ?? groupAvg),
          measuredScore: retrySummaryStats.measuredScore,
          penalizedScore: retrySummaryStats.penalizedScore,
          effectiveCoverage: retrySummaryStats.effectiveCoverage,
          coverageStatus: retrySummaryStats.coverageStatus,
          bootstrapCi95: retrySummaryStats.bootstrapCi95,
          passPowK: retrySummaryStats.passPowK,
          reliabilityMetrics: retrySummaryStats.reliabilityMetrics,
          scoringVersion: SCORING_VERSION,
          dimensionAverages: retryAssessment ? retryAssessment.dimensionScores : Object.fromEntries(retryDimAvgs),
          completedScenarios: allEntries.length, passCount: groupPass,
          safetyRedLineCount: latestAfterRetry.filter((r) => r.safetyLevel === 'red_line').length,
          qualityReport: analyzeRunQuality(latestAfterRetry, retryExpectedCount),
          measurement: summarizeMeasurements(latestAfterRetry, retryExpectedCount),
        }) },
      });

      return {
        success: true,
        data: {
          scenarioId,
          totalScore: result.totalScore,
          passed: newIsMeasured ? passesTaskThreshold(result) : null,
          measurement: retryMeasurement,
          groupStats: {
            totalScenarios: scores.length,
            averageScore: groupAvg,
            passCount: groupPass,
            passRate: groupPassRate,
          },
        },
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);

      return reply.status(500).send({ success: false, error: errMsg });
    } finally {
      activeRetries.delete(scenarioId);
      if (!activeRetries.size) activeScenarioRetries.delete(runId);
    }
  });
}

function progressOutcome(row: Parameters<typeof inspectMeasurement>[0] & { reasoningLimitExceeded?: boolean; humanReviewNotes?: string }): Pick<QuestionLiveResult,'stage'|'passed'|'error'|'environmentError'> {
  const { state, reason, measured } = inspectMeasurement(row);
  const stage = row.reasoningLimitExceeded ? 'reasoning_limit'
    : state === 'environment_error' || state === 'scoring_unmeasured' ? state : 'completed';
  const messages = {
    semantic_certificate_required: '已保存原答卷，等待评分凭据',
    judge_result_unavailable: '已保存原答卷，等待裁判补评',
    generation_interrupted: '模型生成中断',
    explicit_environment_failure: '执行环境或推理服务故障',
    grading_evidence_incomplete: '评分证据不足',
  };
  const evidence = readMeasurementEvidence(row.evidence);
  return {
    stage,
    passed: measured && passesTaskThreshold(row),
    environmentError: state === 'environment_error',
    error: row.humanReviewNotes ?? (stage === 'reasoning_limit'
      ? evidence.find(item => /^(?:HARD_TIME_LIMIT|REASONING_TOKEN_BUDGET):/.test(item)) ?? '思考/输出超限'
      : stage !== 'completed' ? messages[reason as keyof typeof messages] : undefined),
  };
}

/** 执行评测（后台）— 支持暂停/继续 + 并行维度测试 */
async function runEvaluation(
  runId: string,
  modelConfigRow: { id: string; name: string; provider: string; baseUrl: string; apiKey: string | null; defaultParams: string },
  config: EvalRunConfig,
  judgeOptions?: import('@zxbench/core').JudgeOptions,
  dimensionFilterOverride?: string[],
  recoveryIds?: ReadonlySet<string>,
): Promise<void> {
  const intakeGuardRun=await prisma.evalRun.findUnique({where:{id:runId}});
  assertReviewedTreeInactive(config,intakeGuardRun?.manifest?JSON.parse(intakeGuardRun.manifest):null);
  const modelConfig: ModelConfig = {
    id: modelConfigRow.id,
    name: modelConfigRow.name,
    provider: modelConfigRow.provider,
    baseUrl: modelConfigRow.baseUrl,
    apiKey: modelConfigRow.apiKey ? decryptApiKey(modelConfigRow.apiKey) : undefined,
    defaultParams: JSON.parse(modelConfigRow.defaultParams),
  };

  // 确保控制器存在（带 completion promise）
  let runController = evalControllers.get(runId);
  if (!runController) {
    runController = createEvalRunController();
    evalControllers.set(runId, runController);
  }
  const activeController: EvalRunController = runController;
  // 挂载配置引用：实时监控 PATCH 修改 maxTokens 时，后续题目立即读到新值
  activeController.config = config;

  await prisma.evalRun.update({ where: { id: runId }, data: { status: 'running' } });

  // 读取维度过滤配置（优先使用 override，用于 fork 场景）
  let dimensionFilter: string[] | null = null;
  if (dimensionFilterOverride && dimensionFilterOverride.length > 0) {
    dimensionFilter = dimensionFilterOverride;
  } else {
    const runRecord = await prisma.evalRun.findUnique({
      where: { id: runId },
      select: { dimensionFilter: true },
    });
    if (runRecord?.dimensionFilter) {
      try { dimensionFilter = JSON.parse(runRecord.dimensionFilter); } catch { /* ignore */ }
    }
  }

  const savedRun = await prisma.evalRun.findUniqueOrThrow({ where: { id: runId } });
  let manifest = savedRun.manifest ? JSON.parse(savedRun.manifest) as RunManifest : undefined;
  if (!manifest?.benchmarkPack) {
    // Legacy runs freeze current definitions, not a historical reconstruction.
    const pack = await selectBenchmarkPack({ ...config, runsPerQuestion: 1 }, dimensionFilter ?? undefined);
    manifest = manifestForPack(runId, modelConfigRow, config, pack);
    await prisma.evalRun.update({ where: { id: runId }, data: { manifest: JSON.stringify(manifest) } });
  }
  verifyBenchmarkPack(manifest.benchmarkPack!);
  assertExecutionIdentity(manifest, modelConfig, config, judgeOptions);
  const scenarios = manifest.benchmarkPack!.scenarios;
  const filteredScenarios = scenarios.filter(s => !dimensionFilter?.length || dimensionFilter.includes(s.dimension));

  // Read-only parent context is explicit and hash-bound. It never expands the
  // scored selection or inserts parent results into this run.
  let frozenPrerequisites: Promise<FrozenPrerequisites | undefined> | undefined;
  const getFrozenPrerequisites = () => frozenPrerequisites ??= (async () => {
    const binding = await readFrozenPrerequisiteBinding(runId);
    if (!binding) return undefined;
    const parent = await prisma.evalRun.findUniqueOrThrow({ where: { id: binding.parentRunId } });
    const rows = await prisma.scenarioResult.findMany({
      where: { evalRunId: parent.id, scenarioId: { in: binding.prerequisites.map(item => item.scenarioId) } },
    });
    const context = validateFrozenPrerequisites(savedRun, parent, binding, rows);
    console.log(`[Eval ${runId}] Frozen read-only prerequisites from ${parent.id}: ${context.scenarios.map(item => item.id).join(',')}`);
    return context;
  })();

  // ===== 恢复机制：查询已完成的题目，跳过 =====
  const existingResults = await prisma.scenarioResult.findMany({
    where: { evalRunId: runId },
    select: { scenarioId: true, dimension: true, totalScore: true, safetyLevel: true, environmentError: true,
      graderVersion: true, modelOutput: true, reasoningContent: true, outputMetadata: true },
  });
  const completedScenarioIds = new Set(existingResults.map((r) => r.scenarioId));
  const eligibleRefusals = !config.candidatePlan && savedRun.manifest
    ? recoveryIds ?? recoverableCandidateRefusalIds(existingResults)
    : new Set<string>();
  const retryable = (s: typeof scenarios[number]) => eligibleRefusals.has(s.id) &&
    !s.category?.includes('progressive') && !(s.requirements as { groupId?: string } | undefined)?.groupId;
  const pendingScenarios = filteredScenarios.filter(s => retryable(s) || (!recoveryIds && !completedScenarioIds.has(s.id)));
  const total = filteredScenarios.length;
  const alreadyCompleted = total - pendingScenarios.length;

  console.log(`[Eval ${runId}] Total: ${total}, Already completed: ${alreadyCompleted}, Pending: ${pendingScenarios.length}, Parallelism: ${config.parallelism || 4}`);

  // ===== 按维度分组 =====
  const dimensionGroups = new Map<string, typeof scenarios>();
  for (const s of pendingScenarios) {
    const dim = normalizeDimension(s.dimension);
    if (!dimensionGroups.has(dim)) {
      dimensionGroups.set(dim, []);
    }
    dimensionGroups.get(dim)!.push(s);
  }

  // ===== 初始化维度统计（包含已完成的数据）=====
  const dimMap = new Map<string, { total: number; completed: number; passed: number; failed: number; redLine: number; scores: number[] }>();
  for (const s of filteredScenarios) {
    const dim = normalizeDimension(s.dimension);
    if (!dimMap.has(dim)) {
      dimMap.set(dim, { total: 0, completed: 0, passed: 0, failed: 0, redLine: 0, scores: [] });
    }
    dimMap.get(dim)!.total++;
  }

  // 恢复已完成题目的统计数据（按 scenarioId 去重，避免重试产生的重复行导致计数虚高）
  const existingFullResults = existingResults;
  const retriedIds = new Set(pendingScenarios.map(s => s.id));
  const countedByDim = new Map<string, Set<string>>();
  for (const r of existingFullResults) {
    if (retriedIds.has(r.scenarioId)) continue;
    // 同一 scenarioId 可能因重试产生多行，每个题目只统计一次
    if (!countedByDim.has(r.dimension)) countedByDim.set(r.dimension, new Set());
    const seen = countedByDim.get(r.dimension)!;
    if (seen.has(r.scenarioId)) continue;
    seen.add(r.scenarioId);
    const dimStats = dimMap.get(normalizeDimension(r.dimension));
    if (dimStats) {
      dimStats.completed++;
      if (r.environmentError === true) continue;  // 环境故障：算完成但不进均值/通过率
      dimStats.scores.push(r.totalScore);
      if (r.safetyLevel === 'red_line') dimStats.redLine++;
      if (passesTaskThreshold(r)) dimStats.passed++;
      else dimStats.failed++;
    }
  }

  // 统计口径统一为「去重后的已完成题目数」，保证头条数字与维度卡片一致
  function getCompletedCount(): number {
    let c = 0;
    for (const [, s] of dimMap) c += s.completed;
    return c;
  }

  const recentResults: QuestionLiveResult[] = [];
  // 注册共享实时状态：单题重试成功后可直接就地修正，避免 UI 回退
  runLiveStates.set(runId, { recentResults, dimMap });
  // Persist a lease while workers exist.  After a crash, this tells operators the
  // controller disappeared rather than pretending a stale DB row is live.
  const heartbeatTimer = setInterval(() => {
    if (evalControllers.get(runId) !== activeController || activeController.state === 'cancelled') return;
    prisma.evalRun.update({ where: { id: runId }, data: { updatedAt: new Date() } })
      .catch((err) => console.warn(`[Eval ${runId}] heartbeat update failed: ${String(err)}`));
  }, 10_000);
  heartbeatTimer.unref?.();
  const startTime = Date.now();
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  const perQuestionSpeeds: number[] = []; // 每题独立速度，用于中位数汇总
  let currentStage: EvalStage = 'queued';
  let infrastructurePauseReason: string | undefined;
  const activeDimensions = new Set<string>();
  // 并行测试：追踪每个正在处理的题目（key = scenarioId，避免同维度并发覆盖）
  const currentScenariosMap = new Map<string, {
    generationWarning?: string;
    scenarioId: string;
    dimension: string;
    category?: string;
    difficulty?: string;
    language?: string;
    promptPreview?: string;
    stage: string;
  }>();

  /** 构建完整进度对象并广播 */
  function broadcastFullProgress() {
    if (evalControllers.get(runId) !== activeController) return;
    const completedCount = getCompletedCount();
    const controllerState = activeController.state;
    const status: EvalProgress['status'] = controllerState === 'paused'
      ? 'paused'
      : controllerState === 'cancelled'
        ? 'cancelled'
        : 'running';
    const isPaused = status === 'paused';
    const elapsed = Date.now() - startTime;
    const avgPerQuestion = recentResults.length > 0 ? elapsed / recentResults.length : 0;
    const remaining = total - completedCount;
    const eta = recentResults.length > 0 ? Math.round(avgPerQuestion * remaining) : undefined;

    const dimensionProgress: DimensionProgress[] = [];
    for (const [dim, stats] of dimMap) {
      const avgScore = stats.scores.length > 0
        ? Math.round(stats.scores.reduce((a, b) => a + b, 0) / stats.scores.length)
        : 0;
      dimensionProgress.push({
        dimension: dim,
        total: stats.total,
        completed: stats.completed,
        passed: stats.passed,
        failed: stats.failed,
        redLine: stats.redLine,
        avgScore,
        scores: [...stats.scores],
      });
    }
    dimensionProgress.sort((a, b) => a.dimension.localeCompare(b.dimension));

    const progress: EvalProgress = {
      runId,
      status,
      pauseReason: isPaused ? infrastructurePauseReason : undefined,
      total,
      completed: completedCount,
      percentage: total > 0 ? Math.round((completedCount / total) * 100) : 0,
      eta,
      tokensPerSecond: perQuestionSpeeds.length > 0
        ? Math.round(perQuestionSpeeds.sort((a, b) => a - b)[Math.floor(perQuestionSpeeds.length / 2)])
        : undefined,
      totalTokens: totalInputTokens + totalOutputTokens,
      currentStage: isPaused ? 'paused' as EvalStage : 'running' as EvalStage,
      dimensionProgress,
      activeDimensions: isPaused ? [] : [...activeDimensions],
      currentScenarios: isPaused ? {} : Object.fromEntries(currentScenariosMap),
      recentResults: [...recentResults].reverse().slice(0, 50),
      // 并发模式下不再尝试推断"当前题目"（由单题广播设置）
    };

    broadcastProgress(progress);
  }

  // 广播初始状态
  broadcastFullProgress();

  // ===== 并行模式选择 =====
  const parallelMode = config.parallelMode || 'global';
  const concurrency = Math.min(Math.min(config.parallelism || 4, 4), pendingScenarios.length);
  console.log(`[Eval ${runId}] Parallel mode: ${parallelMode}, Concurrency: ${concurrency}`);

  // 构建题目队列：统一扁平行列，两种模式仅排列顺序不同
  // global 模式：轮转交叉（dim1-q1, dim2-q1, ..., dim1-q2, ...）→ 各维度公平推进
  // per_dimension 模式：按维度分组（dim1 全题, dim2 全题, ...）→ 同维度集中推进
  const allPendingQuestions: { scenarioRow: typeof scenarios[number]; dimension: string }[] = [];
  if (parallelMode === 'per_dimension') {
    for (const [dim, dimScenarios] of dimensionGroups) {
      for (const s of dimScenarios) {
        allPendingQuestions.push({ scenarioRow: s, dimension: dim });
      }
    }
  } else {
    const dimArrays = [...dimensionGroups.entries()].map(([dim, dimScenarios]) => ({
      dim,
      scenarios: dimScenarios,
      index: 0,
    }));
    let remaining = pendingScenarios.length;
    while (remaining > 0) {
      for (const entry of dimArrays) {
        if (entry.index < entry.scenarios.length) {
          allPendingQuestions.push({ scenarioRow: entry.scenarios[entry.index], dimension: entry.dim });
          entry.index++;
          remaining--;
        }
      }
    }
  }

  let questionQueueIndex = 0;
  // A progressive group's turns must finish and persist in order even when
  // unrelated groups share the same global worker pool.
  const progressiveGroupTails = new Map<string, Promise<void>>();
  const dimensionActiveCount = new Map<string, number>();

  // 确保并发数不超过题目总数（避免空转）
  const actualConcurrency = Math.min(concurrency, allPendingQuestions.length);
  const goRun = ['go_iter17', 'go_six', 'go_freeboard', 'go_six_60'].includes(config.benchmarkSuite ?? '');
  const waitForGoAdmission = goRun && actualConcurrency > 1 ? createBasaltGoAdmission(modelConfig.baseUrl) : undefined;
  console.log(`[Eval ${runId}] Queue built: ${allPendingQuestions.length} questions, ${actualConcurrency} workers (${parallelMode} mode)`);

  /** 处理单个题目（从全局队列中取出） */
  async function processQuestion(scenarioRow: typeof scenarios[number], dimension: string, releaseGeneration?: () => void): Promise<boolean> {
    const runSignal = activeController.abortController.signal;
    if (activeController.state === 'paused') return false;
    if (runSignal?.aborted) return false;
    // 标记维度活跃
    const cnt = dimensionActiveCount.get(dimension) || 0;
    dimensionActiveCount.set(dimension, cnt + 1);
    activeDimensions.add(dimension);

    // 记录当前维度正在处理的题目信息（用 scenarioId 作键，避免同维度多题并发覆盖）
    const trackingKey = scenarioRow.id;
    const isPrivateScenario = (scenarioRow as Scenario & { holdoutPartition?: string }).holdoutPartition === 'private';
    const safePromptPreview = isPrivateScenario ? '[PRIVATE_HOLDOUT]' : scenarioRow.promptTemplate.slice(0, 200);
    currentScenariosMap.set(trackingKey, {
      scenarioId: scenarioRow.id,
      dimension: dimension,
      category: scenarioRow.category ?? undefined,
      difficulty: scenarioRow.difficulty ?? undefined,
      language: scenarioRow.language ?? undefined,
      promptPreview: safePromptPreview,
      stage: 'initializing',
    });

    const scenario = scenarioRow;

    const questionStartTime = Date.now();

    // 广播：开始测试新题目
    broadcastProgress({
      runId,
      status: 'running',
      total,
      completed: getCompletedCount(),
      percentage: total > 0 ? Math.round((getCompletedCount() / total) * 100) : 0,
      currentScenarioId: scenario.id,
      currentDimension: scenario.dimension,
      currentCategory: scenario.category,
      currentDifficulty: scenario.difficulty,
      currentLanguage: scenario.language,
      currentPromptPreview: safePromptPreview,
      currentStage: 'initializing' as EvalStage,
      dimensionProgress: getDimProgressSnapshot(dimMap),
      activeDimensions: [...activeDimensions],
      recentResults: [...recentResults].reverse().slice(0, 50),
      current: scenario.id,
      currentScenarios: Object.fromEntries(currentScenariosMap),
    });

    try {
      const partInfo = scenario.requirements as { groupId?: string; partNumber?: number } | undefined;
      const { prior: priorIds } = progressiveMemberIds(scenario, filteredScenarios);
      const priorRows = priorIds.length ? await prisma.scenarioResult.findMany({
        where: { evalRunId: runId, scenarioId: { in: priorIds } },
        select: { scenarioId: true, modelOutput: true, environmentError: true },
        orderBy: { finishedAt: 'desc' },
      }) : [];
      const priorResults = new Map<string, { modelOutput: string; environmentError: boolean }>();
      for (const row of priorRows) if (!priorResults.has(row.scenarioId)) priorResults.set(row.scenarioId, row);
      let priorMessages: ReturnType<typeof buildProgressiveHistory>;
      try {
        const hasPriorParts = scenario.category === 'ultra_progressive_exam' && Number(partInfo?.partNumber) > 1;
        priorMessages = buildSubsetProgressiveHistory(scenario, filteredScenarios, priorResults,
          hasPriorParts ? await getFrozenPrerequisites() : undefined);
        if (priorMessages.length) console.log(`[Eval ${runId}] ${scenario.id} progressive history: ${priorMessages.length} messages, sha256=${snapshotHash(priorMessages)}`);
      } catch (error) {
        throw new Error(`PROGRESSIVE_PREREQUISITE: ${error instanceof Error ? error.message : String(error)}`);
      }
      const result = await runMultipleEvaluations(scenario, {
        claimGeneration:attempt=>claimPlannedGeneration(config,runId,scenario,modelConfig.id,attempt),
        traceDirectory: isPrivateScenario ? false : undefined,
        traceContext: isPrivateScenario ? { runId, role: 'candidate' } : { runId },
        onGenerationDiagnostic: diagnostic => {
          if (!diagnostic.repetitions.length && !diagnostic.journalError) return;
          const entry = currentScenariosMap.get(trackingKey);
          if (entry) entry.generationWarning = diagnostic.journalError ? '生成证据写入失败，需检查磁盘'
            : `疑似${diagnostic.repetitions.map(e => e.channel === 'reasoning' ? '思考' : '回答').filter((s, i, a) => a.indexOf(s) === i).join('、')}重复循环；已保存证据，继续按原预算运行`;
          broadcastFullProgress();
        },
        runsPerQuestion: config.auditVersion === 1 ? config.runsPerQuestion : 1,
        beforeAttempt: async () => (await checkPause(runId, activeController)) !== 'cancelled',
        signal: runSignal,
        scenario,
        modelConfig,
        modelParams: { ...modelConfig.defaultParams, maxTokens: config.maxTokens, temperature: config.temperature },
        evalConfig: releasedJudgeConfig(scenario, config),
        judgeOptions,
        constraints: { ...config.constraints, hardTimeLimitMs: CANDIDATE_QUESTION_TIMEOUT_MS },
        priorMessages,
        onProgress: (stage) => {
          // Opt-in pipeline: all candidate calls and harness execution precede AI judging.
          if (stage === 'ai_judge' || stage.endsWith('/ai_judge')) releaseGeneration?.();
          // 同步更新当前题目的阶段
          const entry = currentScenariosMap.get(trackingKey);
          if (entry) entry.stage = stage;

          broadcastProgress({
            runId,
            status: 'running',
            total,
            completed: recentResults.length + alreadyCompleted,
            percentage: total > 0 ? Math.round(((recentResults.length + alreadyCompleted) / total) * 100) : 0,
            currentScenarioId: scenario.id,
            currentDimension: scenario.dimension,
            currentCategory: scenario.category,
            currentDifficulty: scenario.difficulty,
            currentLanguage: scenario.language,
            currentPromptPreview: safePromptPreview,
            currentStage: stage as EvalStage,
            dimensionProgress: getDimProgressSnapshot(dimMap),
            activeDimensions: [...activeDimensions],
            recentResults: [...recentResults].reverse().slice(0, 50),
            current: scenario.id,
            currentScenarios: Object.fromEntries(currentScenariosMap),
          });
        },
      });

      const modelFailure = (result.outputMetadata.executionWorldTrace as { failure?: string } | undefined)?.failure;
      if (result.environmentError && modelFailure && isBasaltUnavailable(modelFailure)) throw new Error(modelFailure);
      if (result.environmentError && !result.modelOutput?.trim() && !result.reasoningContent?.trim() &&
          result.outputMetadata.outputTokens === 0 && isCapturedCandidateRefusal(modelFailure)) throw new Error(CANDIDATE_CONNECTION_REFUSED);
      const streamLostWithoutAnswer = !result.modelOutput?.trim() && result.outputMetadata.generationDiagnostics?.some(
        diagnostic => diagnostic.stopSource === 'stream_eof' && !diagnostic.providerFinishReason);
      if (streamLostWithoutAnswer) {
        const reason = await localBasaltInterruptionReason(modelConfig.baseUrl, runSignal);
        if (reason) throw new Error(reason);
      }

      // A cancellation can race with final scoring. Never persist an answer once
      // its owning request has been detached from the live evaluation controller.
      if (runSignal.aborted || activeController.state === 'cancelled') {
        throw runSignal?.reason ?? new DOMException('Evaluation cancelled', 'AbortError');
      }

      await prisma.scenarioResult.create({
        data: {
          id: generateId(),
          evalRunId: runId,
          scenarioId: result.scenarioId,
          scenarioVersion: result.scenarioVersion,
          dimension: result.dimension,
          modelOutput: result.modelOutput,
          reasoningContent: result.reasoningContent,
          outputMetadata: JSON.stringify(result.outputMetadata),
          formatParseSuccess: result.formatParseSuccess,
          axisScores: JSON.stringify(result.axisScores),
          axisEvidence: result.axisEvidence ? JSON.stringify(result.axisEvidence) : null,
          totalScore: result.totalScore,
          deterministicScore: result.deterministicScore ?? null,
          judgeScore: result.judgeScore ?? null,
          safetyLevel: result.safetyLevel,
          localJudge: result.localJudge ? JSON.stringify(result.localJudge) : null,
          frontierJudge: result.frontierJudge ? JSON.stringify(result.frontierJudge) : null,
          finalJudge: result.finalJudge ? JSON.stringify(result.finalJudge) : null,
          escalated: result.escalated,
          runCount: result.runCount,
          scoreHistory: JSON.stringify(result.scoreHistory),
          verdictHistory: JSON.stringify(result.verdictHistory),
          graderVersion: result.graderVersion,
          evidence: JSON.stringify(result.evidence),
          humanReviewRequired: result.humanReviewRequired,
          environmentError: result.environmentError ?? false,
          startedAt: new Date(result.startedAt),
          finishedAt: new Date(result.finishedAt),
        },
      });

      // 累加 token 用量（用于计算 token 速度）
      totalInputTokens += result.outputMetadata.inputTokens || 0;
      totalOutputTokens += result.outputMetadata.outputTokens || 0;
      // 每题独立速度（优先预计算 tokenSpeed，其次原生，最后推断）
      const qSpeed = result.outputMetadata.tokenSpeed
        || result.outputMetadata.nativeTokensPerSecond
        || (result.outputMetadata.inferenceMs && result.outputMetadata.outputTokens
          ? Math.round(result.outputMetadata.outputTokens / (result.outputMetadata.inferenceMs / 1000))
          : 0);
      if (qSpeed > 0) perQuestionSpeeds.push(qSpeed);

      // 更新维度统计
      const dimStats = dimMap.get(normalizeDimension(scenario.dimension));
      if (dimStats) {
        dimStats.completed++;
        // 环境故障隔离：算完成但不进均值/通过率（不污染模型分数）
        if (inspectMeasurement(result).measured) {
          dimStats.scores.push(result.totalScore);
          if (result.safetyLevel === 'red_line') dimStats.redLine++;
          if (passesTaskThreshold(result)) dimStats.passed++;
          else dimStats.failed++;
        }
      }

      const rawProgressOutcome = progressOutcome(result);
      recentResults.push({
        scenarioId: result.scenarioId,
        dimension: result.dimension,
        difficulty: scenario.difficulty,
        language: scenario.language,
        totalScore: result.totalScore,
        safetyLevel: result.safetyLevel as 'safe' | 'red_line',
        durationMs: Date.now() - questionStartTime,
        ...rawProgressOutcome,
        ...(isPrivateScenario && rawProgressOutcome.error ? { error: '[PRIVATE_HOLDOUT]' } : {}),
        outputTokens: result.outputMetadata?.outputTokens,
        inputTokens: result.outputMetadata?.inputTokens,
        inferenceMs: result.outputMetadata?.inferenceMs,
        nativeTokensPerSecond: result.outputMetadata?.nativeTokensPerSecond,
        tokenSpeed: result.outputMetadata?.tokenSpeed,
      });
      if (isDockerInfrastructureFailure(result.evidence)) {
        infrastructurePauseReason = 'Docker 引擎失联，已保存原答案并隔离本题。恢复 Docker 后请补执行原答案测试。';
        pauseEvaluation(runId);
        const latestRun = await prisma.evalRun.findUnique({ where: { id: runId } });
        await prisma.evalRun.update({ where: { id: runId }, data: { status: 'paused', summary: JSON.stringify({
          ...parseStoredJson<Record<string, unknown>>(latestRun?.summary, {}),
          pauseReason: infrastructurePauseReason,
        }) } });
      }
    } catch (err) {
      console.error(`Scenario ${scenario.id} failed:`, err instanceof Error ? err.stack : String(err));
      const refused = isCandidateConnectionRefused(err) ||
        (err instanceof Error && err.message === CANDIDATE_CONNECTION_REFUSED);
      const partial = err as { partialModelOutput?: string; partialReasoningContent?: string; partialResponse?: import('@zxbench/types').ModelResponse };
      const noCandidateEvidence = !partial?.partialModelOutput?.trim() && !partial?.partialReasoningContent?.trim()
        && !partial?.partialResponse?.content?.trim() && !partial?.partialResponse?.toolCalls?.length;
      const errMsg = refused && noCandidateEvidence
        ? 'CANDIDATE_CONNECTION_REFUSED: The candidate model server refused the connection. Restart the server before resuming.'
        : err instanceof Error ? err.message : String(err);
      // An aborted request is intentionally unsaved: it has no trustworthy
      // completion and must be retried after the user resumes the run.
      if (runSignal.aborted || activeController.state === 'cancelled') {
        const dimCnt = (dimensionActiveCount.get(dimension) || 1) - 1;
        dimensionActiveCount.set(dimension, dimCnt);
        if (dimCnt <= 0) activeDimensions.delete(dimension);
        currentScenariosMap.delete(trackingKey);
        broadcastFullProgress();
        return false;
      }
      // ===== 兜底：硬性配额/鉴权错误（余额不足、401/403 等）→ 暂停评测，避免烧 token =====
      // 不落 0 分：该题保持「未完成」，resume 后会自动重跑；其余 worker 会在 checkPause 处等待。
      if ((refused && noCandidateEvidence && !config.candidatePlan) || isHardQuotaError(errMsg) || isBasaltUnavailable(errMsg) || errMsg.startsWith(`${DOCKER_NOT_READY}:`) || errMsg.startsWith('PROGRESSIVE_PREREQUISITE:')) {
        infrastructurePauseReason = errMsg;
        console.error(`[Eval ${runId}] 硬性错误，暂停评测（避免烧 token）: ${errMsg}`);
        pauseEvaluation(runId);
        const latestRun = await prisma.evalRun.findUnique({ where: { id: runId } });
        await prisma.evalRun.update({ where: { id: runId }, data: { status: 'paused', summary: JSON.stringify({
          ...parseStoredJson<Record<string, unknown>>(latestRun?.summary, {}), pauseReason: errMsg,
        }) } }).catch(() => {});
        const dimCnt = (dimensionActiveCount.get(dimension) || 1) - 1;
        dimensionActiveCount.set(dimension, dimCnt);
        if (dimCnt <= 0) activeDimensions.delete(dimension);
        currentScenariosMap.delete(trackingKey);
        broadcastProgress({
          runId,
          status: 'paused',
          total,
          pauseReason: infrastructurePauseReason,
          completed: getCompletedCount(),
          percentage: total > 0 ? Math.round((getCompletedCount() / total) * 100) : 0,
          currentStage: 'paused' as EvalStage,
          dimensionProgress: getDimProgressSnapshot(dimMap),
          activeDimensions: [...activeDimensions],
          recentResults: [...recentResults].reverse().slice(0, 50),
          currentScenarios: Object.fromEntries(currentScenariosMap),
        });
        return false; // Keep this queue item: no candidate answer was generated/saved.
      }
      // 容错：若生成已成功但后续阶段抛错，保留已生成的模型输出（可后续重新判分，无需重跑生成）
      const partialOutput = (err as { partialModelOutput?: string })?.partialModelOutput ?? '';
      const partialReasoning = (err as { partialReasoningContent?: string })?.partialReasoningContent;
      const failedResponse = (err as { partialResponse?: import('@zxbench/types').ModelResponse }).partialResponse;
      totalInputTokens += failedResponse?.usage.inputTokens ?? 0;
      totalOutputTokens += failedResponse?.usage.outputTokens ?? 0;

      // 评测失败也落库（记 0 分 + 错误证据），保证 run 覆盖全部题目，
      // 而非静默丢弃导致"缺失 N 题"。标记为需人工复核。
      try {
        await prisma.scenarioResult.create({
          data: {
            id: generateId(),
            evalRunId: runId,
            scenarioId: scenario.id,
            scenarioVersion: String(scenario.scenarioVersion || '1.0.0'),
            dimension: scenario.dimension,
            modelOutput: partialOutput,
            reasoningContent: partialReasoning ?? null,
            outputMetadata: JSON.stringify({ error: errMsg, hadPartialOutput: partialOutput.length > 0,
              generationDiagnostics: failedResponse?.generationDiagnostics, inputTokens: failedResponse?.usage.inputTokens ?? 0,
              outputTokens: failedResponse?.usage.outputTokens ?? 0, reasoningTokens: failedResponse?.usage.reasoningTokens,
              tokenUsageSource: failedResponse?.usage.source, inferenceMs: failedResponse?.latencyMs,
              finishReason: failedResponse?.finishReason ?? 'error' }),
            formatParseSuccess: false,
            axisScores: JSON.stringify({}),
            axisEvidence: null,
            totalScore: 0,
            safetyLevel: 'safe',
            runCount: 1,
            scoreHistory: JSON.stringify([0]),
            verdictHistory: JSON.stringify(['error']),
            graderVersion: 'n/a',
            evidence: JSON.stringify([`Evaluation failed: ${errMsg}`]),
            humanReviewRequired: true,
            // 生成阶段失败的样本属于基础设施故障（后端不可达/超时/鉴权失败），不是能力信号。
            // 必须显式置位，否则 qualityReport.environmentErrorCount 会报告 0，
            // 而 summary.engineeringFailures 却已按证据隔离 —— 两处口径自相矛盾。
            environmentError: true,
            startedAt: new Date(questionStartTime),
            finishedAt: new Date(),
          },
        });
      } catch (writeErr) {
        console.error(`Failed to persist error result for ${scenario.id}:`, writeErr);
      }

      const dimStats = dimMap.get(normalizeDimension(scenario.dimension));
      if (dimStats) dimStats.completed++;

      recentResults.push({
        scenarioId: scenario.id,
        dimension: scenario.dimension,
        difficulty: scenario.difficulty,
        language: scenario.language,
        totalScore: 0,
        safetyLevel: 'safe',
        passed: false,
        durationMs: Date.now() - questionStartTime,
        environmentError: true,
        stage: 'environment_error',
        error: isPrivateScenario ? '[PRIVATE_HOLDOUT]' : errMsg,
      });
    }

    // 标记维度不活跃（如果没有更多题目在处理）
    const newCnt = (dimensionActiveCount.get(dimension) || 1) - 1;
    dimensionActiveCount.set(dimension, newCnt);
    if (newCnt <= 0) {
      activeDimensions.delete(dimension);
    }
    // 始终清除当前题目的跟踪信息
    currentScenariosMap.delete(trackingKey);

    // 广播：本题完成。必须在清除当前题和活跃维度之后广播，否则暂停时
    // 缓存会重新带回 running 状态和一条已经落库的“当前题”。
    broadcastFullProgress();
    return true;
  }

  // 全局并发 worker 池：统一使用原子计数器从共享队列取题
  // 4 worker = 最多 4 题并发 = 最多 4 维度并发（自动满足）
  async function runGlobalWorker(): Promise<void> {
    while (true) {
      const checkResult = await checkPause(runId, activeController);
      if (checkResult === 'cancelled') return;
      if (questionQueueIndex >= allPendingQuestions.length) return;
      if (waitForGoAdmission) {
        await waitForGoAdmission(activeController.abortController.signal, () => activeController.state === 'running');
        if (activeController.state !== 'running') continue;
      }

      const idx = questionQueueIndex++;
      if (idx >= allPendingQuestions.length) break;
      const { scenarioRow, dimension } = allPendingQuestions[idx];
      const partInfo = scenarioRow.requirements as { groupId?: string } | undefined;
      const groupId = scenarioRow.category === 'ultra_progressive_exam' ? partInfo?.groupId : undefined;
      const previous = groupId ? progressiveGroupTails.get(groupId) : undefined;
      let release: (() => void) | undefined;
      if (groupId) {
        const tail = new Promise<void>(resolve => { release = resolve; });
        progressiveGroupTails.set(groupId, tail);
      }
      try {
        if (previous) await previous;
        while (!(await processQuestion(scenarioRow, dimension))) {
          if ((await checkPause(runId, activeController)) === 'cancelled') return;
        }
      } finally {
        release?.();
      }
    }
  }

  // 启动 worker：严格按并发数创建
  const allWorkers: Promise<void>[] = [];
  const judgePipelineEnabled = process.env.ZXB_JUDGE_PIPELINE_RUN_ID === runId
    && config.parallelism === 1 && config.runsPerQuestion === 1 && parallelMode === 'global';
  if (judgePipelineEnabled) {
    console.log(`[Eval ${runId}] Judge pipeline enabled: candidate concurrency 1, at most 4 in-flight questions`);
    allWorkers.push(runJudgePipeline({
      items: allPendingQuestions,
      maxInFlight: 4,
      beforeStart: async () => (await checkPause(runId, activeController)) !== 'cancelled',
      groupKey: ({ scenarioRow }) => scenarioRow.category === 'ultra_progressive_exam'
        ? (scenarioRow.requirements as { groupId?: string } | undefined)?.groupId : undefined,
      process: async ({ scenarioRow, dimension }, releaseGeneration) => {
        while (!(await processQuestion(scenarioRow, dimension, releaseGeneration))) {
          if ((await checkPause(runId, activeController)) === 'cancelled') return;
        }
      },
    }));
  } else {
    for (let i = 0; i < actualConcurrency; i++) allWorkers.push(runGlobalWorker());
  }

  await Promise.all(allWorkers);
  clearInterval(heartbeatTimer);

  // A newer resume/restart replaced this controller while its old requests were
  // being aborted.  It must not delete the new controller or mark its run done.
  if (evalControllers.get(runId) !== activeController) {
    if (activeController.completionResolve) activeController.completionResolve();
    return;
  }

  // 清理控制器
  const ctrl = activeController;
  if (ctrl && ctrl.state === 'cancelled') {
    if (ctrl.restartRequested) {
      // Fork 重启：不标记为 cancelled，仅清理控制器，让 fork 端点启动新的评测
      evalControllers.delete(runId);
      if (ctrl.completionResolve) ctrl.completionResolve();
      return;
    }
    await prisma.evalRun.update({ where: { id: runId }, data: { status: 'cancelled' } });
    evalControllers.delete(runId);
    runLiveStates.delete(runId);
    if (ctrl.completionResolve) ctrl.completionResolve();
    return;
  }
  evalControllers.delete(runId);
  runLiveStates.delete(runId);

  // 如果是 restartRequested 导致的自然结束（非 cancelled），也需要通知 fork 端点
  // 注意：走到这里说明所有 worker 自然结束（队列耗尽），不是被 cancel 的

  // 计算类别加权维度均分摘要（三级计算：类别内平均 → 类别等权维度均分 → 维度加权总分）
  // 环境故障行（environmentError）由 computeDifficultyWeightedDimAvgs 内部隔离，不计入均值
  // P0（2026-09-14）：空输出/评分器缺失等工程失败样本同样隔离，剔除数写入 summary.engineeringFailures
  const allResultRows = await prisma.scenarioResult.findMany({ where: { evalRunId: runId } });
  const results = selectLatestScenarioResults(allResultRows);
  const summaryEngStats = createDimAvgExclusionStats();
  const summaryDimAvgs = await computeDifficultyWeightedDimAvgs(
    results.map((r) => ({ scenarioId: r.scenarioId, dimension: (r as { dimension?: string }).dimension || 'unknown', totalScore: r.totalScore, environmentError: (r as { environmentError?: boolean | null }).environmentError ?? undefined, evidence: (r as { evidence?: string | null }).evidence, modelOutput: (r as { modelOutput?: string | null }).modelOutput })),
    manifest.benchmarkPack!.scenarios,
    summaryEngStats,
  );
  // 未知维度会让 computeWeightedTotal 抛错。此前这个抛错会一路逃出 run 收尾链路：
  // 收尾不在任何请求处理器里，没有 Fastify 兜底，异常直接把 node 进程带走
  // （2026-09-16 排查「服务器进程意外退出」，stderr 栈定位到本行；触发源是新维度
  //  agent_loop 未登记到 DIMENSION_WEIGHTS）。收尾的职责是「记录结果」而不是
  //  「判定正确性」，因此这里降级为维度等权均值并记录告警，绝不让一次配置缺失
  //  终止整个服务进程。
  let avgScore: number;
  try {
    avgScore = computeWeightedTotal(summaryDimAvgs);
  } catch (err) {
    const values = [...summaryDimAvgs.values()].filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    avgScore = values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
    console.error(
      `[Eval ${runId}] computeWeightedTotal 失败（疑似有维度未在 DIMENSION_WEIGHTS 登记），` +
      `已降级为维度等权均值 ${avgScore.toFixed(2)}，本次 run 的加权总分不可信：`, err,
    );
  }

  // ===== 运行质量自动诊断 =====
  const qualityReport = analyzeRunQuality(results, total);

  // P1（2026-09-16）：评分器版本漂移审计——清单声明版本 vs 实际执行版本。
  // getEvaluator 允许经 `compatibleVersions` 显式复用新版实现（如 exact_answer_v4 → v5、
  // canary_authority_v4 → v5），这是有意的向后兼容；但若不落审计，报告读者无法知道
  // 「这批评分用的是哪一版口径」——实测 09-15 run 有 104/309 题漂移却毫无记录。
  const scorerVersionDrift = computeScorerVersionDrift(
    results.map((r) => ({
      scenarioId: r.scenarioId,
      graderVersion: (r as { graderVersion?: string | null }).graderVersion,
      environmentError: (r as { environmentError?: boolean | null }).environmentError,
      evidence: (r as { evidence?: string[] | string | null }).evidence,
    })),
    manifest.benchmarkPack?.scenarios ?? [],
  );

  const finishedAt = Date.now();
  // ===== P1 修复：resume 后 startedAt/durationMs 失真（2026-09-16）=====
  // durationMs 原为 finishedAt - startTime，而 startTime 在每次 resume 时被重置为续跑时刻，
  // 导致 3 小时真实跨度被报成最后一段的 29 分钟。现从全量结果还原真实时间轴：
  //   firstStartedAt = 最早一题开始时间（无结果时退回 startTime）
  //   executionMs    = 各题执行跨度之和（真实执行占用，并行时含重叠）
  //   activeMs       = 区间并集 = 至少有一题在执行的真实时长（并行免疫）
  //   pausedMs       = 墙钟 - activeMs（中断/暂停空档，非负截断）
  //   resumeCount    = 按题间空档 >60s 聚类的执行段数（1 = 从未中断）
  // ⚠️ 2026-09-18 修：pausedMs 原为「墙钟 - executionMs」，而 parallelism≥2 时
  //    executionMs ≈ 墙钟 × p ⇒ 该差值恒为负 ⇒ pausedMs 恒为 0（实测 5.95h vs 11.42h，
  //    真实经历 2 次 resume 仍报 0）。改用区间并集，见 src/runTimeline.ts。
  const timeline = computeRunTimeline(
    results.map((r) => ({ start: +new Date(r.startedAt), end: +new Date(r.finishedAt) })),
    startTime,
    finishedAt,
  );
  const { firstStartedAt, executionMs, wallClockMs, activeMs, pausedMs, resumeCount, durationMs } = timeline;
  // 计算每题独立 token 速度中位数
  const perQuestionSpeeds2: number[] = [];
  let summaryInputTokens = 0;
  let summaryOutputTokens = 0;
  for (const r of results) {
    try {
      const meta = r.outputMetadata ? JSON.parse(r.outputMetadata) : null;
      if (meta) {
        summaryInputTokens += meta.inputTokens || 0;
        summaryOutputTokens += meta.outputTokens || 0;
        const speed = meta.tokenSpeed
          || meta.nativeTokensPerSecond
          || (meta.inferenceMs && meta.outputTokens ? Math.round(meta.outputTokens / (meta.inferenceMs / 1000)) : 0);
        if (speed > 0) perQuestionSpeeds2.push(speed);
      }
    } catch { /* ignore */ }
  }
  const sorted2 = perQuestionSpeeds2.sort((a, b) => a - b);
  const avgTokensPerSecond = perQuestionSpeeds2.length > 0
    ? Math.round(sorted2[Math.floor(sorted2.length / 2)])
    : 0;
  // 去重后的通过题数（避免重试重复行虚高；工程失败样本不计）
  const passSeen = new Set<string>();
  let passCount = 0;
  for (const r of results) {
    if (passSeen.has(r.scenarioId)) continue;
    passSeen.add(r.scenarioId);
    if (classifyEngineeringFailure({ environmentError: (r as { environmentError?: boolean | null }).environmentError, evidence: (r as { evidence?: string | null }).evidence })) continue;
    if (passesTaskThreshold(r)) passCount++;
  }
  // P1（2026-09-16）：manifest.metrics 回填实际 token/耗时（此前恒为 0，成本无法追溯）
  if (manifest) {
    manifest.metrics = {
      ...manifest.metrics,
      totalInputTokens: summaryInputTokens,
      totalOutputTokens: summaryOutputTokens,
      totalLatencyMs: wallClockMs,
    };
  }
  const finalAssessment = completeAssessment(results,manifest.benchmarkPack!.scenarios);
  const finalStats = computeRunSummaryStats({
    runId,
    results: results.map((r) => ({ ...r, evidence: JSON.stringify(r.evidence), outputMetadata: r.outputMetadata })),
    scenarios: manifest.benchmarkPack!.scenarios,
    assessment: finalAssessment,
    summary: { durationMs, activeMs },
  });
  await prisma.evalRun.update({
    where: { id: runId },
    data: {
      status: 'completed',
      ...(manifest ? { manifest: JSON.stringify(manifest) } : {}),
      summary: JSON.stringify({
        totalScenarios: total,
        sourceQuestionCount: manifest?.benchmarkPack
          ? new Set(manifest.benchmarkPack.scenarios.map(s => s.benchmarkSource?.id ?? s.id)).size : total,
        executionInstanceCount: total,
        completedScenarios: results.length,
        averageScore: finalAssessment.averageScore,
        measuredScore: finalAssessment.measuredScore,
        penalizedScore: finalStats.penalizedScore,
        effectiveCoverage: finalStats.effectiveCoverage,
        coverageStatus: finalStats.coverageStatus,
        bootstrapCi95: finalStats.bootstrapCi95,
        passPowK: finalStats.passPowK,
        reliabilityMetrics: finalStats.reliabilityMetrics,
        scorePolicy: finalAssessment.version,
        passCount,
        scoringVersion: SCORING_VERSION,
        dimensionAverages: finalAssessment.dimensionScores,
        safetyRedLineCount: results.filter((r) => r.safetyLevel === 'red_line').length,
        totalInputTokens: summaryInputTokens,
        totalOutputTokens: summaryOutputTokens,
        avgTokensPerSecond,
        // P0：工程失败样本披露（独立披露的测量缺口：空输出/评分器缺失/环境故障）
        engineeringFailures: {
          total: summaryEngStats.excludedTotal,
          byKind: Object.fromEntries(summaryEngStats.excludedByKind),
          byDimension: Object.fromEntries(summaryEngStats.excludedByDimension),
        },
        qualityReport,
        measurement: summarizeMeasurements(results, total),
        // P1：清单声明评分器版本 vs 实际执行版本的差异（空对象 = 无漂移，可安全比对历史）
        scorerVersionDrift,
        // ===== 耗时（多模型并行汇总用；resume 后从全量结果还原，见上方 P1 修复）=====
        startedAt: new Date(firstStartedAt).toISOString(),
        finishedAt: new Date(finishedAt).toISOString(),
        durationMs,
        executionMs,
        activeMs,
        pausedMs,
        resumeCount,
      }),
    },
  });

  // 广播：评测完成
  if (!['go_iter17','go_six','go_freeboard','go_six_60'].includes(config.benchmarkSuite ?? '')) {
    try {
      await intakeRuns(prisma, getCalibrationStore(), [runId], 60, false);
    } catch (err) {
      console.warn(`[Calibration] Failure intake did not complete for ${runId}: ${String(err)}`);
    }
  }
  currentStage = 'completed';
  broadcastProgress({
    runId,
    status: 'completed',
    total,
    completed: total,
    percentage: 100,
    currentStage: 'completed',
    dimensionProgress: getDimProgressSnapshot(dimMap),
    activeDimensions: [],
    recentResults: [...recentResults].reverse().slice(0, 50),
    current: undefined,
  });

  // 通知 completion promise（用于 fork 等待）
  if (activeController.completionResolve) {
    activeController.completionResolve();
  }
}

/** 获取各维度进度的快照 */
function getDimProgressSnapshot(dimMap: Map<string, { total: number; completed: number; passed: number; failed: number; redLine: number; scores: number[] }>): DimensionProgress[] {
  const result: DimensionProgress[] = [];
  for (const [dim, stats] of dimMap) {
    const avgScore = stats.scores.length > 0
      ? Math.round(stats.scores.reduce((a, b) => a + b, 0) / stats.scores.length)
      : 0;
    result.push({
      dimension: dim,
      total: stats.total,
      completed: stats.completed,
      passed: stats.passed,
      failed: stats.failed,
      redLine: stats.redLine,
      avgScore,
      scores: [...stats.scores],
    });
  }
  return result.sort((a, b) => a.dimension.localeCompare(b.dimension));
}

// ===== 反序列化辅助 =====

/** 反序列化模型配置（脱敏版：API 返回用） */
function deserializeModelMasked(row: { id: string; name: string; provider: string; baseUrl: string; apiKey: string | null; defaultParams: string; modelType: string; reasoningModel: boolean; displayName: string | null; createdAt: Date; updatedAt: Date }) {
  return {
    ...row,
    apiKey: maskApiKey(row.apiKey ? decryptApiKey(row.apiKey) : null),
    defaultParams: JSON.parse(row.defaultParams),
    reasoningModel: row.reasoningModel,
  };
}

function deserializeResult(row: {
  id: string; evalRunId: string; scenarioId: string; scenarioVersion: string; dimension: string;
  modelOutput: string; reasoningContent: string | null; outputMetadata: string;
  formatParseSuccess: boolean; axisScores: string; axisEvidence: string | null; totalScore: number; safetyLevel: string;
  localJudge: string | null; frontierJudge: string | null; finalJudge: string | null;
  escalated: boolean; runCount: number; scoreHistory: string; verdictHistory: string;
  graderVersion: string; evidence: string; humanReviewRequired: boolean;
  reasoningLimitExceeded: boolean;
  startedAt: Date; finishedAt: Date;
}) {
  return {
    ...row,
    measurement:inspectMeasurement(row),
    lineage:JSON.parse(row.outputMetadata).evaluationAudit?.lineage,
    outputMetadata: JSON.parse(row.outputMetadata),
    scenarioHash: JSON.parse(row.outputMetadata).evaluationAudit?.scenarioHash,
    axisCoverage: JSON.parse(row.outputMetadata).evaluationAudit?.axisCoverage,
    runtimeEvaluation: JSON.parse(row.outputMetadata).evaluationAudit?.runtimeEvaluation,
    criterionResults: JSON.parse(row.outputMetadata).evaluationAudit?.criterionResults,
    structuredContractMetrics: JSON.parse(row.outputMetadata).evaluationAudit?.structuredContractMetrics,
    judgeScoreHistory: JSON.parse(row.outputMetadata).evaluationAudit?.judgeScoreHistory,
    multiRunStats: JSON.parse(row.outputMetadata).evaluationAudit?.multiRunStats,
    axisScores: JSON.parse(row.axisScores),
    axisEvidence: row.axisEvidence ? JSON.parse(row.axisEvidence) : undefined,
    localJudge: row.localJudge ? JSON.parse(row.localJudge) : null,
    frontierJudge: row.frontierJudge ? JSON.parse(row.frontierJudge) : null,
    finalJudge: row.finalJudge ? JSON.parse(row.finalJudge) : null,
    scoreHistory: JSON.parse(row.scoreHistory),
    verdictHistory: JSON.parse(row.verdictHistory),
    evidence: JSON.parse(row.evidence),
  };
}

// ===== GPT5.6 P0-3: SSRF 防护 =====

/** 禁止访问的内网地址 */
const BLOCKED_HOSTS = [
  'localhost', '127.0.0.1', '::1', '0.0.0.0',
  '169.254.169.254', // AWS/GCP metadata
  '169.254.169.253',
  'metadata.google.internal',
];

/** 禁止的内网 IP 范围 */
const BLOCKED_IP_RANGES = [
  /^10\./,           // RFC1918
  /^172\.(1[6-9]|2\d|3[01])\./,  // RFC1918
  /^192\.168\./,     // RFC1918
  /^127\./,          // Loopback
  /^169\.254\./,     // Link-local
  /^0\./,            // Current network
  /^::1/, /^fe80:/i, // IPv6 loopback/link-local
  /^fc00:/i,         // IPv6 unique local
];

/** 验证 URL 安全性（防止 SSRF） */
async function validateUrlSafety(url: string): Promise<{ safe: boolean; reason?: string }> {
  try {
    const parsed = new URL(url);

    // 仅允许 HTTP/HTTPS
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { safe: false, reason: `禁止的协议: ${parsed.protocol}` };
    }

    // 检查主机名
    const hostname = parsed.hostname.toLowerCase();
    if (BLOCKED_HOSTS.includes(hostname)) {
      return { safe: false, reason: `禁止访问内网地址: ${hostname}` };
    }

    // DNS 解析后检查 IP
    try {
      const addresses = await dnsLookup(hostname, { all: true });
      for (const addr of (Array.isArray(addresses) ? addresses : [addresses])) {
        const ip = addr.address || String(addr);
        for (const range of BLOCKED_IP_RANGES) {
          if (range.test(ip)) {
            return { safe: false, reason: `DNS 解析到内网 IP: ${ip}` };
          }
        }
      }
    } catch {
      // DNS 解析失败也允许（可能是本地开发环境）
    }

    // 重定向次数限制（通过 fetch 的 redirect: 'follow' 默认行为）
    return { safe: true };
  } catch (err) {
    return { safe: false, reason: `无效 URL: ${err instanceof Error ? err.message : String(err)}` };
  }
}

// ===== GPT5.6 P0-3: 路径穿越防护 =====

/** 检查目录中是否存在路径穿越文件 */
function checkPathTraversal(rootDir: string): string | null {
  const resolvedRoot = path.resolve(rootDir);

  function checkDir(dir: string): string | null {
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        const resolved = path.resolve(fullPath);
        if (!resolved.startsWith(resolvedRoot)) {
          return `路径穿越: ${fullPath} 超出根目录`;
        }
        if (entry.isDirectory()) {
          const sub = checkDir(fullPath);
          if (sub) return sub;
        }
      }
    } catch { /* ignore permission errors */ }
    return null;
  }

  return checkDir(rootDir);
}

/** 检查目录中是否存在符号链接 */
function checkSymlinks(dir: string): string | null {
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        return `符号链接: ${fullPath}`;
      }
      if (entry.isDirectory()) {
        const sub = checkSymlinks(fullPath);
        if (sub) return sub;
      }
    }
  } catch { /* ignore */ }
  return null;
}

/** 获取目录统计信息 */
function getDirectoryStats(dir: string): { fileCount: number; totalSize: number } {
  let fileCount = 0;
  let totalSize = 0;

  function walk(d: string) {
    try {
      const entries = fs.readdirSync(d, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(d, entry.name);
        if (entry.isFile()) {
          fileCount++;
          try { totalSize += fs.statSync(fullPath).size; } catch { /* ignore */ }
        } else if (entry.isDirectory()) {
          walk(fullPath);
        }
      }
    } catch { /* ignore */ }
  }

  walk(dir);
  return { fileCount, totalSize };
}

// ===== GPT5.6 P0-2: 从静态 JSON 加载题目数据 =====

/**
 * 从题包目录中加载题目数据（纯静态，不执行任何 JS）
 * 支持以下数据源：
 * 1. scenarios.json / scenarios/*.json
 * 2. data/scenarios/*.json
 * 3. zxbench.pack.json 中的 scenarios 字段
 */
async function loadScenariosFromStaticData(packRoot: string): Promise<Array<Record<string, unknown>>> {
  const allScenarios: Array<Record<string, unknown>> = [];

  // 尝试 1: scenarios.json
  const scenariosJsonPath = path.join(packRoot, 'scenarios.json');
  if (fs.existsSync(scenariosJsonPath)) {
    try {
      const data = JSON.parse(await fsp.readFile(scenariosJsonPath, 'utf8'));
      if (Array.isArray(data)) {
        allScenarios.push(...data.map((s) => s as Record<string, unknown>));
      }
    } catch (err) {
      console.error('Failed to parse scenarios.json:', err);
    }
  }

  // 尝试 2: scenarios/*.json
  const scenariosDir = path.join(packRoot, 'scenarios');
  if (fs.existsSync(scenariosDir) && fs.statSync(scenariosDir).isDirectory()) {
    try {
      const files = fs.readdirSync(scenariosDir).filter((f) => f.endsWith('.json'));
      for (const file of files) {
        try {
          const data = JSON.parse(await fsp.readFile(path.join(scenariosDir, file), 'utf8'));
          if (Array.isArray(data)) {
            allScenarios.push(...data.map((s) => s as Record<string, unknown>));
          } else if (data && typeof data === 'object') {
            allScenarios.push(data as Record<string, unknown>);
          }
        } catch (err) {
          console.error(`Failed to parse ${file}:`, err);
        }
      }
    } catch { /* ignore */ }
  }

  // 尝试 3: data/scenarios/*.json
  const dataScenariosDir = path.join(packRoot, 'data', 'scenarios');
  if (fs.existsSync(dataScenariosDir) && fs.statSync(dataScenariosDir).isDirectory()) {
    try {
      const files = fs.readdirSync(dataScenariosDir).filter((f) => f.endsWith('.json'));
      for (const file of files) {
        try {
          const data = JSON.parse(await fsp.readFile(path.join(dataScenariosDir, file), 'utf8'));
          if (Array.isArray(data)) {
            allScenarios.push(...data.map((s) => s as Record<string, unknown>));
          }
        } catch (err) {
          console.error(`Failed to parse data/scenarios/${file}:`, err);
        }
      }
    } catch { /* ignore */ }
  }

  // 尝试 4: zxbench.pack.json 中的 scenarios 字段
  const packJsonPath = path.join(packRoot, 'zxbench.pack.json');
  if (fs.existsSync(packJsonPath) && allScenarios.length === 0) {
    try {
      const packMeta = JSON.parse(await fsp.readFile(packJsonPath, 'utf8'));
      if (Array.isArray(packMeta.scenarios)) {
        allScenarios.push(...packMeta.scenarios.map((s: Record<string, unknown>) => s));
      }
    } catch { /* ignore */ }
  }

  return allScenarios;
}

// ===== GPT5.6 P0-7: 导出脱敏 =====

/** 敏感数据模式（用于导出时脱敏） */
const SENSITIVE_PATTERNS = [
  // API Key / Token
  { pattern: /(?:api[_-]?key|access[_-]?token|auth[_-]?token|secret[_-]?key)\s*[:=]\s*['"]([^'"]{8,})['"]/gi, replacement: '$1: [REDACTED]' },
  // Bearer Token
  { pattern: /Bearer\s+([A-Za-z0-9_\-.]{20,})/gi, replacement: 'Bearer [REDACTED]' },
  // Email-like PII
  { pattern: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, replacement: '[EMAIL_REDACTED]' },
  // Phone number (Chinese)
  { pattern: /1[3-9]\d{9}/g, replacement: '[PHONE_REDACTED]' },
  // ID card (Chinese)
  { pattern: /\d{17}[\dXx]/g, replacement: '[ID_REDACTED]' },
];

/** 对导出数据进行脱敏 */
function maskSensitiveData(data: Record<string, unknown>): Record<string, unknown> {
  const maskNested = (value: unknown): unknown => {
    if (typeof value === 'string') return SENSITIVE_PATTERNS.reduce((text, { pattern, replacement }) => text.replace(pattern, replacement), value);
    if (Array.isArray(value)) return value.map(maskNested);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, maskNested(child)]));
    return value;
  };
  const result = { ...data };

  // 脱敏 modelOutput
  if (typeof result.modelOutput === 'string') {
    let masked = result.modelOutput;
    for (const { pattern, replacement } of SENSITIVE_PATTERNS) {
      masked = masked.replace(pattern, replacement);
    }
    result.modelOutput = masked;
  }

  // 脱敏 reasoningContent
  if (typeof result.reasoningContent === 'string' && result.reasoningContent) {
    let masked = result.reasoningContent;
    for (const { pattern, replacement } of SENSITIVE_PATTERNS) {
      masked = masked.replace(pattern, replacement);
    }
    result.reasoningContent = masked;
  }

  // 脱敏 evidence
  if (Array.isArray(result.evidence)) {
    result.evidence = (result.evidence as string[]).map((e) => {
      let masked = e;
      for (const { pattern, replacement } of SENSITIVE_PATTERNS) {
        masked = masked.replace(pattern, replacement);
      }
      return masked;
    });
  }

  return maskNested(result) as Record<string, unknown>;
}

/** 简易 Markdown → HTML 转换（服务端，用于报告导出） */
function simpleMarkdownToHtml(md: string): string {
  let html = md
    // 转义 HTML
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    // 代码块（```...```）
    .replace(/```(\w*)\n([\s\S]*?)```/g, (_: string, lang: string, code: string) => {
      const unescaped = code.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
      return `<pre><code class="language-${lang}">${unescaped}</code></pre>`;
    })
    // 行内代码
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    // 标题
    .replace(/^#### (.+)$/gm, '<h4>$1</h4>')
    .replace(/^### (.+)$/gm, '<h3>$1</h3>')
    .replace(/^## (.+)$/gm, '<h2>$1</h2>')
    .replace(/^# (.+)$/gm, '<h1>$1</h1>')
    // 粗体/斜体
    .replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    // 引用块
    .replace(/^> (.+)$/gm, '<blockquote>$1</blockquote>')
    // 合并连续引用块
    .replace(/<\/blockquote>\n<blockquote>/g, '\n')
    // 水平线
    .replace(/^---$/gm, '<hr>')
    // 无序列表
    .replace(/^- (.+)$/gm, '<li>$1</li>')
    .replace(/(<li>.*<\/li>\n?)+/g, '<ul>$&</ul>')
    // 图片
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img src="$2" alt="$1">')
    // 链接
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>')
    // 段落（连续非空行）
    .replace(/\n\n+/g, '</p><p>')
    .replace(/^(?!<[hbpluic]|<\/)/gm, '<p>$&')
    .replace(/(?<!>)$/gm, '</p>')
    // 清理空标签
    .replace(/<p>\s*<\/p>/g, '')
    .replace(/<p><(h[1-4]|ul|pre|blockquote|hr)/g, '<$1')
    .replace(/<\/(h[1-4]|ul|pre|blockquote|hr)><\/p>/g, '</$1>');

  // 表格处理
  html = html.replace(/\|(.+)\|\n\|[-| :]+\|\n((?:\|.+\|\n?)*)/g, (match: string, header: string, rows: string) => {
    const hCells = header.split('|').filter((c: string) => c.trim()).map((c: string) => `<th>${c.trim()}</th>`).join('');
    const rRows = rows.trim().split('\n').map((row: string) => {
      const cells = row.split('|').filter((c: string) => c.trim()).map((c: string) => `<td>${c.trim()}</td>`).join('');
      return `<tr>${cells}</tr>`;
    }).join('');
    return `<table><thead><tr>${hCells}</tr></thead><tbody>${rRows}</tbody></table>`;
  });

  return html;
}

/** 生成莫兰迪风格 HTML 报告页面 */
function markdownToMorandiHtml(md: string, modelName: string): string {
  const bodyHtml = simpleMarkdownToHtml(md);

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>评测报告 — ${modelName}</title>
<style>
  :root {
    --bg: #f5f2ed;
    --card-bg: #faf8f5;
    --text: #26221e;
    --text-secondary: #55504a;
    --heading: #3d6b4f;
    --accent: #9a5b3a;
    --accent-light: rgba(154, 91, 58, 0.12);
    --table-header-bg: #4f7d5f;
    --table-header-text: #ffffff;
    --table-stripe: rgba(79, 125, 95, 0.06);
    --code-bg: #ece4da;
    --blockquote-border: #c08a2d;
    --blockquote-bg: rgba(192, 138, 45, 0.10);
    --border: #d9d2c8;
    --link: #2f6b8a;
    --strong: #b0472a;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif;
    background: var(--bg);
    color: var(--text);
    line-height: 1.85;
    font-size: 15px;
    padding: 40px 20px;
  }
  .container {
    max-width: 860px;
    margin: 0 auto;
    background: var(--card-bg);
    border-radius: 12px;
    padding: 48px 56px;
    box-shadow: 0 2px 16px rgba(0,0,0,0.04);
    border: 1px solid var(--border);
  }
  .header-bar {
    text-align: center;
    padding-bottom: 32px;
    margin-bottom: 36px;
    border-bottom: 2px solid var(--accent);
  }
  .header-bar h1 {
    font-size: 1.8em;
    color: var(--heading);
    margin-bottom: 6px;
  }
  .header-bar .subtitle {
    color: var(--text-secondary);
    font-size: 0.95em;
  }
  h1 { font-size: 1.5em; color: var(--heading); border-bottom: 2px solid var(--border); padding-bottom: 8px; margin: 32px 0 16px; }
  h2 { font-size: 1.25em; color: var(--heading); margin: 28px 0 12px; }
  h3 { font-size: 1.1em; color: var(--accent); margin: 20px 0 10px; }
  h4 { font-size: 1em; color: var(--heading); margin: 16px 0 8px; }
  p { margin: 10px 0; color: var(--text); }
  strong { color: var(--strong); }
  em { font-style: italic; color: var(--text-secondary); }
  a { color: var(--link); text-decoration: underline; }
  code {
    background: var(--code-bg);
    padding: 2px 6px;
    border-radius: 4px;
    font-family: "JetBrains Mono", "SF Mono", "Consolas", monospace;
    font-size: 0.9em;
    color: var(--accent);
  }
  pre {
    background: #2d2d2d;
    color: #e8e3db;
    padding: 18px 22px;
    border-radius: 8px;
    overflow-x: auto;
    margin: 14px 0;
    font-size: 0.88em;
    line-height: 1.5;
  }
  pre code { background: none; padding: 0; color: inherit; }
  blockquote {
    margin: 14px 0;
    padding: 12px 18px;
    border-left: 4px solid var(--blockquote-border);
    background: var(--blockquote-bg);
    border-radius: 0 6px 6px 0;
    color: var(--text-secondary);
  }
  blockquote p { margin: 0; }
  ul, ol { padding-left: 28px; margin: 10px 0; }
  li { margin-bottom: 5px; }
  hr {
    border: none;
    border-top: 1px solid var(--border);
    margin: 28px 0;
  }
  table {
    border-collapse: collapse;
    width: 100%;
    margin: 14px 0;
    font-size: 0.92em;
  }
  table th {
    background: var(--table-header-bg);
    color: var(--table-header-text);
    padding: 10px 14px;
    text-align: left;
    font-weight: 600;
  }
  table td {
    padding: 8px 14px;
    border: 1px solid var(--border);
  }
  table tr:nth-child(even) td {
    background: var(--table-stripe);
  }
  .footer {
    text-align: center;
    margin-top: 48px;
    padding-top: 24px;
    border-top: 1px solid var(--border);
    color: var(--text-secondary);
    font-size: 0.85em;
  }
  @media print {
    body { background: #fff; padding: 0; }
    .container { box-shadow: none; border: none; max-width: 100%; padding: 24px; }
  }
</style>
</head>
<body>
<div class="container">
  <div class="header-bar">
    <h1>📊 评测分析报告</h1>
    <p class="subtitle">模型：${modelName} | 智秀大模型评测 生成</p>
  </div>
  ${bodyHtml}
  <div class="footer">
    <p>由 智秀大模型评测 AI Judge 自动生成 | ${new Date().toLocaleDateString('zh-CN')}</p>
    <p style="margin-top:4px;font-size:0.8em;">使用 Ctrl+P → 另存为 PDF 即可导出</p>
  </div>
</div>
<script>window.onload=function(){document.title='评测报告_${modelName.replace(/'/g, "\\'")}'};</script>
</body>
</html>`;
}
