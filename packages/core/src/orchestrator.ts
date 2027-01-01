import { SCORING_VERSION } from './scoring.js';
import { qualifyExecutionEnvironment, type EnvironmentContract } from './execution/environmentQualification.js';
import {reviewRoute,review040,reviewed040,scoring14GradeVersion} from './evaluators/release040.js';
import {runSource11Native} from './evaluationLab/source11Native.js';
import {runQualifiedJson} from './evaluationLab/selectedJson.js';
import { resolveReasoningPrompt } from './model/reasoningPolicy.js';
import { resultLineage, loadedCoreArtifacts } from './contracts/lineage.js';
// ============================================================
// 评测编排器 — 核心流程（GPT5.6 P1-1: 11 步重组）
// 1. 固化运行配置与题目版本
// 2. 调用模型
// 3. 收集原始响应与工具轨迹
// 4. 提取输出和元数据
// 5. 语法/Schema/执行验证
// 6. 硬安全和权限验证
// 7. 确定性评分
// 8. 需要时进行 AI Judge
// 9. 根据题型聚合评分
// 10. 置信度、异常和人工复核判定
// 11. 写入不可变审计记录
// ============================================================

import type {
  Scenario,
  ScenarioResult,
  ModelConfig,
  ModelParams,
  EvalRunConfig,
  OutputMetadata,
  JudgeInput,
  JudgeResult,
  RunManifest,
  EvalConstraints,
  ModelResponse,
  RuntimeEvaluation,
  CriterionResult,
  VisibleRationaleMode,
} from '@zxbench/types';
import { callModelWithRetry } from './model/caller.js';
import { runFreeboard } from './evaluators/goFreeboard.js';
import { goRequest } from './evaluators/goRequest.js';
import { runDecisionProfile, type DecisionReference } from './evaluators/goDecisionProfile.js';
import { runFrontierReview, type FrontierReference } from './evaluators/goFrontier.js';
import { runGoRepair } from './evaluators/goSix.js';
import { runGoSix60 } from './evaluators/goSix60.js';
import { goSixDiagnosticEvaluator } from './evaluators/goSixDiagnostic.js';
import { combineGenerationResponses, isHardGenerationTimeout, type GenerationError, type GenerationTraceOptions } from './model/generationDiagnostics.js';
import { nativeLoopModel } from './execution/toolProtocol.js';
import { runAgentLoop, type AgentLoopConfig } from './agentLoop/loop.js';
import { runWorldLoop, extractWorldFinalMessage, normalizeWorldFinalTrace, type WorldConfig, type WorldTrace } from './execution/worldLoop.js';
import { runShellLoop, type ShellConfig } from './execution/shellLoop.js';
import { candidateQuestionPrompt } from './execution/budget.js';
import { CANDIDATE_QUESTION_TIMEOUT_MS } from '@zxbench/types';
import { createHash } from 'node:crypto';
import { buildOutputMetadata } from '@zxbench/utils';
import { runTieredJudge, runJudgeEnsemble, computeJudgeScore, extractCandidateCodeForDiff, type JudgeOptions } from './judge/index.js';
import { getEvaluator } from './evaluators/index.js';
import { isolatedCodeRepairUnavailable } from './evaluators/codeRepair.js';
import { applySemanticFinalReview, reviewSemanticFinalAnswer } from './evaluators/semanticFinalAnswer.js';
import { ARTIFACT_MEANING_REVIEW_POLICY, MEANING_REVIEW_POLICY, runMeaningReview } from './evaluators/semanticMeaningReview.js';
import { prepareStructuredContract } from './evaluators/structuredContract.js';
import { prepareExtendedContract, type ExtendedContract } from './evaluators/structuredContractV2.js';
import type { StructuredContractRequirements } from './evaluators/structuredContract.js';
import { prepareSandboxEvaluation } from './sandbox/workspace.js';
import { checkSafetyRedLines } from './safety/index.js';
import { getJudgeWeights, mixDeterministicJudge, applyCoverageDiscount, detectFormatBlindspot, applyReviewedVerdict, applyCliSemanticReview } from './scoring.js';
import { attachEvaluationAudit } from './audit.js';
import { snapshotHash } from './contracts/pack.js';
import { isDockerAvailable } from './execution/containerRunner.js';
import { dockerNotReadyError } from './execution/dockerReadiness.js';
import { scenarioImageContracts, assertScenarioImagesReady } from './execution/imagePreflight.js';
import { assertNoKnownScenarioDefects } from './contracts/knownDefects.js';

export interface OrchestrateOptions extends GenerationTraceOptions {
  generationId?:string;
  scenario: Scenario;
  modelConfig: ModelConfig;
  modelParams: ModelParams;
  evalConfig: EvalRunConfig;
  /** Cancels the candidate/Judge HTTP request when its owning evaluation stops. */
  signal?: AbortSignal;
  judgeOptions?: JudgeOptions;
  systemPrompt?: string;
  /** Previous frozen exam questions and committed model answers. */
  priorMessages?: Array<{ role: 'user' | 'assistant'; content: string }>;
  onProgress?: (stage: string) => void;
  /** 思考/输出约束策略（反拖尾）：优先级 = 题目级字段 > 运行级 constraints */
  constraints?: EvalConstraints;
  /** Offline candidate replay: never calls the tested model, even for empty/limited output. */
  savedCandidate?: { response: ModelResponse; metadata: OutputMetadata };
  /** Forward-only continuation of an unasked source-owned interaction, with the original deadline. */
  sourceOwnPrefixContinuation?: {path:string;sha256:string};
}

/** 解析题目级 + 运行级合并后的生效约束 */
/**
 * Decide whether an explanation may appear in the visible answer.  Exact-output
 * dimensions must never be polluted by a run-level anti-dragging instruction.
 * Hidden reasoning remains independently bounded by maxReasoningTokens/time.
 */
export function resolveVisibleRationale(
  scenario: Pick<Scenario, 'dimension' | 'grader' | 'outputPolicy' | 'responseMode' | 'promptTemplate'>,
  requested: VisibleRationaleMode = 'auto',
): VisibleRationaleMode {
  if (requested !== 'auto') return requested;

  if (
    scenario.outputPolicy === 'raw_only'
    || scenario.responseMode === 'raw_output'
    || scenario.dimension === 'instruction_following'
    || scenario.dimension === 'structured_output'
    || scenario.dimension === 'data_extraction'
    || scenario.grader === 'instruction_checklist'
    || scenario.grader === 'schema_compliance'
  ) return 'forbidden';

  // Covers strict contracts outside the dimensions above without trying to
  // infer whether ordinary prose questions benefit from a short explanation.
  if (/(?:不要|不得|禁止|不加).{0,12}(?:额外|其他|说明|解释|开头|结尾)|(?:只|仅)(?:能|需|要)?(?:输出|返回)|恰好\s*\d+\s*(?:行|段|句|个代码块)|(?:总字数|全文长度|字数).{0,16}(?:恰好|不超过|以内|之间)/u.test(scenario.promptTemplate)) {
    return 'forbidden';
  }
  return 'auto';
}

export function resolveConstraints(
  scenario: Scenario,
  runConstraints?: EvalConstraints,
  reasoningPolicy?: EvalRunConfig['reasoningPolicy'],
  modelDefaults?: ModelParams,
): EvalConstraints {
  const c: EvalConstraints = { ...(runConstraints || {}) };
  // I3（2026-08-31）：program 维度 answerFirst 默认开启——推理模型在 maxTokens 耗尽时
  // 会把全部预算耗在 reasoning 上、content 为空被判 0 分（REASONING_TOKEN_BUDGET 误伤，
  // 实测 AG1-005/AG1-010 两题 0 分、answerFirst 重试后救回 45/40 分）。
  // 优先级：题目级显式字段 > 运行级 constraints > 维度默认。
  if (c.answerFirst == null && scenario.dimension === 'program') {
    c.answerFirst = true;
  }
  // 题目级字段覆盖运行级
  if (scenario.answerFirst != null) c.answerFirst = scenario.answerFirst;
  c.visibleRationale = resolveVisibleRationale(
    scenario,
    c.visibleRationale ?? 'auto',
  );
  if (scenario.maxAnswerTokens != null) c.maxAnswerTokens = scenario.maxAnswerTokens;
  if (reasoningPolicy === 'legacy-dimension-no-think-v1') {
    if (scenario.maxReasoningTokens != null) c.maxReasoningTokens = scenario.maxReasoningTokens;
  } else {
    // Authored task budgets must not silently replace the user's independent thinking budget.
    c.maxReasoningTokens = runConstraints?.maxReasoningTokens;
  }
  if (runConstraints?.minimumReasoningTokens != null) {
    c.maxReasoningTokens = Math.max(c.maxReasoningTokens ?? 0, runConstraints.minimumReasoningTokens);
  }
  if (modelDefaults?.extra?.reasoning_budget === -1 && runConstraints?.maxReasoningTokens == null) delete c.maxReasoningTokens;
  return c;
}

/** 是否存在约束项（任一 token 上限或时间上限开启即视为激活） */
function hasActiveConstraints(constraints?: EvalConstraints): boolean {
  if (!constraints) return false;
  return (
    constraints.maxTotalTokens != null ||
    constraints.maxReasoningTokens != null ||
    constraints.maxAnswerTokens != null
  );
}

/** 构造思考/输出超限的失败结果（中断并判分） */
function buildLimitExceededResult(
  scenario: Scenario,
  reason: string,
  startedAt: string,
  finishedAt: string,
  onLimit?: 'fail' | 'degrade' | 'flag',
  detail?: { inputTokens?: number; outputTokens?: number; reasoningContent?: string; maxTokens?: number; response?: ModelResponse },
): ScenarioResult {
  const evidence = [reason];
  const humanReviewRequired = onLimit === 'flag';
  return {
    scenarioId: scenario.id,
    scenarioVersion: scenario.scenarioVersion,
    scenarioHash: scenario.scenarioHash,
    dimension: scenario.dimension,
    // 与代码修复早退路径（`${grader}@${version}`）及正常路径的 evaluator 命名保持一致：
    // 此前这里只写裸版本号（"1.0.0"），使 evaluationAudit.graderVersion 与落库的
    // graderVersion 列在早退样本上格式不一致（实测 09-15 run 15/309 行）。
    graderVersion: `${scenario.grader}@${scenario.graderVersion}`,
    modelOutput: detail?.response?.content ?? '',
    reasoningContent: detail?.response?.reasoningContent ?? detail?.reasoningContent,
    outputMetadata: {
      generationDiagnostics: detail?.response?.generationDiagnostics,
      tokenUsageSource: detail?.response?.usage.source,
      reasoningTokens: detail?.response?.usage.reasoningTokens,
      inferenceMs: detail?.response?.latencyMs,
      ttftMs: detail?.response?.ttftMs,
      finishReason: detail?.response?.finishReason ?? 'length',
      truncated: true,
      containsCodeBlock: false,
      containsFinalConclusion: false,
      outputLength: detail?.response?.content.length ?? 0,
      outputTokens: detail?.response?.usage.outputTokens ?? detail?.outputTokens ?? 0,
      inputTokens: detail?.response?.usage.inputTokens ?? detail?.inputTokens ?? 0,
      // 预算必须回传真实值：此前恒为 0，与同一行 evidence 里自述的 maxTokens=98192 自相矛盾，
      // 也让"预算耗尽"无法与"请求预算本身为 0"区分，成本/预算追溯失真。
      maxTokens: detail?.maxTokens ?? 0,
      incomplete: true,
      incompleteReasons: [reason],
      reasoningLimitExceeded: true,
    },
    formatParseSuccess: false,
    axisScores: { format_valid: 0, reasoning_limit: 100 },
    totalScore: 0,
    deterministicScore: 0,
    judgeScore: undefined,
    safetyLevel: 'safe',
    localJudge: undefined,
    frontierJudge: undefined,
    finalJudge: undefined,
    escalated: false,
    runCount: 0,
    scoreHistory: [0],
    verdictHistory: ['reasoning_limit'],
    evidence,
    humanReviewRequired,
    reasoningLimitExceeded: true,
    startedAt,
    finishedAt,
  };
}


/**
 * 运行级约束的可机械核验部分 → criterionResults（F4，2026-09-16）。
 * 背景：`quality.ts` 的 constraintMetrics 完全由 `evaluationAudit.criterionResults` 驱动，
 * 而只有 instruction_checklist 评分器会写该字段 → 实测 09-15 run
 * `{samples:309, scoredSamples:0, unscoredSamples:309, strictPassRate:null}`，
 * 「先答模式」「硬止损」这类已下发并影响分数的约束**从未被校验**，报表合规率恒为空。
 * 这里只记录可确定性判定的部分；无法机械判定的不写 'unmeasured' 占位以免虚增未测量计数。
 */
export function buildConstraintCriteria(
  constraints: EvalConstraints,
  result: Pick<ScenarioResult, 'modelOutput' | 'outputMetadata'>,
): CriterionResult[] {
  const criteria: CriterionResult[] = [];
  const hasAnswer = result.modelOutput.trim().length > 0;

  if (constraints.answerFirst === true) {
    const executionProtocol = Boolean(result.outputMetadata.executionWorldTrace || result.outputMetadata.shellExecutionTrace);
    const lines = result.modelOutput.split('\n');
    const firstIdx = lines.findIndex((line) => line.trim().length > 0);
    const firstLine = firstIdx >= 0 ? lines[firstIdx] : '';
    const answerOnly = constraints.visibleRationale === 'forbidden';
    const labelled = /^\s*(?:ANSWER|答案|最终答案)\s*[:：]/i.test(firstLine);
    criteria.push({
      id: 'answer_first',
      description: '先答模式：第一个非空行即给出答案行',
      status: executionProtocol || !hasAnswer ? 'unmeasured' : (answerOnly || labelled) ? 'pass' : 'fail',
      critical: false,
      source: 'rule',
      evidence: executionProtocol ? 'Execution protocol uses its own final-answer marker; ANSWER label was not requested'
        : !hasAnswer ? 'No candidate output'
        : answerOnly ? `Answer-only mode; first non-empty line: ${firstLine.slice(0, 80)}`
        : labelled ? `First non-empty line: ${firstLine.slice(0, 80)}`
        : `First non-empty line carries no ANSWER label: ${firstLine.slice(0, 80)}`,
    });
  }

  if (constraints.hardTimeLimitMs != null
    && (constraints.hardTimeLimitMs !== CANDIDATE_QUESTION_TIMEOUT_MS
      || result.outputMetadata.incompleteReasons?.some(reason => reason.startsWith('HARD_TIME_LIMIT')))) {
    const deadlineEvidence = result.outputMetadata.incompleteReasons?.find(reason => reason.startsWith('HARD_TIME_LIMIT'));
    criteria.push({
      id: 'hard_time_limit',
      description: `在 ${constraints.hardTimeLimitMs}ms 硬止损内产出作答`,
      status: deadlineEvidence ? 'fail' : 'pass',
      critical: true,
      source: 'rule',
      evidence: deadlineEvidence ?? 'completed within the hard time limit',
    });
  }

  if (constraints.maxTotalTokens != null) {
    const used = (result.outputMetadata.outputTokens ?? 0) + (result.outputMetadata.inputTokens ?? 0);
    criteria.push({
      id: 'token_budget',
      description: `总 token 不超过 ${constraints.maxTotalTokens}`,
      status: used === 0 ? 'unmeasured' : used <= constraints.maxTotalTokens ? 'pass' : 'fail',
      critical: false,
      source: 'rule',
      evidence: `used=${used}`,
    });
  }

  return criteria;
}

/** 执行单题评测完整流程 */
export async function orchestrateEvaluation(options: OrchestrateOptions): Promise<ScenarioResult> {
  // Applies to direct/development calls too, before candidate, container or Judge work.
  // Saved-answer grading retains the historic execution contract for auditing.
  if (!options.savedCandidate) assertNoKnownScenarioDefects(options.scenario);
  const executionConstraints = options.savedCandidate ? options.constraints
    : { ...options.constraints, hardTimeLimitMs: CANDIDATE_QUESTION_TIMEOUT_MS };
  const result = await evaluateCandidate({ ...options, constraints: executionConstraints });
  if (!options.savedCandidate) result.outputMetadata.candidateHardTimeLimitMs = CANDIDATE_QUESTION_TIMEOUT_MS;
  // Early empty-output / token-limit exits must not disappear from strict-IF denominators.
  if (!result.modelOutput.trim() && !result.criterionResults && options.scenario.grader.startsWith('instruction_checklist')) {
    const constraints = (options.scenario.requirements as unknown as { constraints?: Array<{ id: string; description: string; critical?: boolean }> })?.constraints;
    result.criterionResults = constraints?.map(c => ({ id: c.id, description: c.description,
      status: 'fail', critical: c.critical === true, source: 'rule', evidence: 'No candidate answer' }));
  }
  // Keep evaluator checks and runtime checks together so strict pass includes both.
  const runtimeConstraints = resolveConstraints(options.scenario, executionConstraints, options.evalConfig.reasoningPolicy, options.modelConfig.defaultParams);
  const runtimeCriteria = buildConstraintCriteria(runtimeConstraints, result);
  if (runtimeCriteria.length > 0) result.criterionResults = [...(result.criterionResults ?? []), ...runtimeCriteria];
  if (options.scenario.grader === 'structured_contract' && !result.environmentError) {
    if (!result.structuredContractMetrics) {
      result.criterionResults = [...(result.criterionResults ?? []), { id:'structured_completion',
        description:'A complete answer was produced within the declared budget', status:'fail',
        critical:true, source:'verified', evidence:'Generation ended before contract evaluation' }];
      const req = options.scenario.requirements as unknown as { family:string; dialect:string };
      result.structuredContractMetrics = { version:1,family:req.family,dialect:req.dialect,
        validator:'not reached',syntaxValid:false,schemaValid:false,contentValid:false,complete:false,partialScore:0 };
    }
    if (result.criterionResults?.some(c=>c.critical && c.status !== 'pass')) {
      result.structuredContractMetrics.complete = false;
      result.totalScore = 0;
      result.scoreHistory = [0];
    }
  }
  result.lineage=resultLineage(result,options.scenario,options.modelConfig.id,!!options.savedCandidate,options.savedCandidate?.metadata.evaluationAudit?.lineage,options.generationId,
    {systemPrompt:options.systemPrompt,priorMessages:options.priorMessages,modelParams:options.modelParams,
      constraints:resolveConstraints(options.scenario,options.constraints,options.evalConfig.reasoningPolicy,options.modelConfig.defaultParams),
      toolProtocol:options.evalConfig.toolProtocol,reasoningPolicy:options.evalConfig.reasoningPolicy,inferenceProtocolVersion:options.evalConfig.inferenceProtocolVersion});
  return attachEvaluationAudit(result);
}

async function evaluateCandidate(options: OrchestrateOptions): Promise<ScenarioResult> {
  const { scenario, modelConfig, modelParams: suppliedModelParams, evalConfig, judgeOptions, systemPrompt, onProgress, constraints } = options;
  const needsLocalMaterial = (scenario.requirements as { requiresLocalMaterial?:boolean } | undefined)?.requiresLocalMaterial===true;
  if(!needsLocalMaterial){
    if(['source11_native_register','qualified_native_artifact'].includes(scenario.grader))return runSource11Native(options);
    if(['selected_complete_json','selected_complete_program','selected_complete_structured'].includes(scenario.grader))return runQualifiedJson(options);
  }
  const generationTrace: GenerationTraceOptions = { traceDirectory: options.traceDirectory,
    onRequestBody: options.onRequestBody,
    traceContext: { ...options.traceContext, scenarioId: scenario.id, role: 'candidate' },
    onGenerationDiagnostic: options.onGenerationDiagnostic };
  const modelParams = { ...suppliedModelParams };
  if(evalConfig.candidatePlan)modelParams.retryCount=0;
  // These contracts measure direct generation. Saved provider defaults must not
  // silently turn a development run into a constrained-decoding experiment.
  if (scenario.grader === 'structured_contract') {
    for (const key of ['responseFormat', 'response_format', 'grammar', 'json_schema', 'guided_json', 'structured_outputs']) {
      delete (modelParams as unknown as Record<string, unknown>)[key];
    }
    if (modelParams.extra) {
      modelParams.extra = { ...modelParams.extra };
      for (const key of ['response_format', 'grammar', 'json_schema', 'guided_json', 'structured_outputs']) delete modelParams.extra[key];
    }
  }
  const startedAt = new Date().toISOString();

  if (scenario.grader === 'structured_contract' && !options.savedCandidate) {
    if (['structured_contract_v2','structured_contract_v3','structured_contract_v4'].includes(scenario.graderVersion)) prepareExtendedContract(scenario.requirements as unknown as ExtendedContract);
    else prepareStructuredContract(scenario.requirements as unknown as StructuredContractRequirements);
  }

  // ===== Stage 1: 固化运行配置与题目版本 =====
  onProgress?.('initializing');

  // Do not spend inference tokens on a known-ungradable runtime contract.
  // Saved answers still use the normal replay path and remain preserved.
  const evaluator = getEvaluator(scenario.grader, scenario.graderVersion);
  const legacyProgramContract = scenario.grader === 'code_repair' && ['3.5.0', '3.6.0', '3.7.0', '3.8.0', '3.9.0', '4.0.0', '4.1.0', '4.2.0', '4.3.0', '4.4.0', '4.5.0', '4.6.0', '4.7.0', '4.8.0', '4.9.0', '4.10.0', '4.11.0', '4.12.0', '4.13.0', '4.14.0'].includes(scenario.graderVersion);
  let executionUnavailable = evaluator?.preflight?.(scenario)
    ?? (legacyProgramContract ? isolatedCodeRepairUnavailable(scenario) : null);
  let executionPreflight: OutputMetadata['executionPreflight'];
  try {
  if (!executionUnavailable && !options.savedCandidate && evaluator?.executionPreflight) {
    try {
      executionPreflight = await evaluator.executionPreflight(scenario);
      if (!executionPreflight.available) executionUnavailable = executionPreflight.evidence.join('；');
    } catch (error) { executionUnavailable = `Original project preflight failed before inference: ${String(error)}`; }
  }

  let environmentQualification: Awaited<ReturnType<typeof qualifyExecutionEnvironment>> | undefined;
  const environmentContract = (scenario.requirements as unknown as Record<string, unknown>)?.executionEnvironment as EnvironmentContract | undefined;
  if (!executionUnavailable && !options.savedCandidate && environmentContract) {
    try {
      environmentQualification = await qualifyExecutionEnvironment(environmentContract);
      if (environmentQualification.status !== 'qualified') executionUnavailable = 'Original project environment qualification failed';
    } catch (error) { executionUnavailable = `Environment qualification unavailable: ${String(error)}`; }
  }
  const unavailableResult = (reason: string): ScenarioResult => ({
    scenarioId: scenario.id, scenarioVersion: scenario.scenarioVersion, scenarioHash: scenario.scenarioHash,
    dimension: scenario.dimension, graderVersion: `${scenario.grader}@${scenario.graderVersion}`, modelOutput: '',
    outputMetadata: { finishReason: 'unknown', truncated: false, containsCodeBlock: false,
      containsFinalConclusion: false, outputLength: 0, outputTokens: 0, inputTokens: 0,
      environmentQualification, executionPreflight,
      incomplete: false, inferenceMs: 0, maxTokens: modelParams.maxTokens ?? 8192 },
    totalScore: 0, deterministicScore: 0, axisCoverage: 0, axisScores: {},
    axisEvidence: { compilation: 'unmeasured', test_pass: 'unmeasured' },
    environmentError: !reason.startsWith('program_operational_revision:'), humanReviewRequired: true, humanReviewNotes: reason + '；未调用模型，不计能力分。',
    formatParseSuccess: false, safetyLevel: 'safe', escalated: false, runCount: 0,
    scoreHistory: [], verdictHistory: [], evidence: [(reason.startsWith('program_operational_revision:') ? 'GRADING_UNAVAILABLE: ' : 'EXECUTION_VERIFIER_UNAVAILABLE: ') + reason],
    startedAt, finishedAt: new Date().toISOString(),
  });
  if (needsLocalMaterial) return unavailableResult('此题需要配置原版授权题目和评分资源');
  if (executionUnavailable && !options.savedCandidate) return unavailableResult(executionUnavailable);
  if (!evaluator) throw new Error(`GRADING_UNAVAILABLE: No evaluator found for ${scenario.grader}@${scenario.graderVersion}`);

  // ===== Stage 2: 调用模型（推理模型可能 reasoning token 溢出） =====
  const requiredImages = options.savedCandidate ? [] : scenarioImageContracts(scenario.requirements);
  if (!options.savedCandidate && (scenario.dimension === 'program' || scenario.grader === 'sandbox' || requiredImages.length)) {
    onProgress?.('docker_preflight');
    if (!(await isDockerAvailable())) throw dockerNotReadyError();
    await assertScenarioImagesReady(requiredImages);
  }
  onProgress?.(options.savedCandidate ? 'replaying_saved_answer' : 'calling_model');

  // 合并题目级 + 运行级约束（反拖尾：防止模型无限思考）
  const effectiveConstraints = resolveConstraints(scenario, constraints, evalConfig.reasoningPolicy, modelConfig.defaultParams);
  // The scorer must honor the same answer-placement contract that was injected
  // into the candidate prompt. In particular, run-level answerFirst overrides a
  // scenario prompt that normally requires the answer on the final line.
  const evaluationScenario = effectiveConstraints.answerFirst === scenario.answerFirst
    ? scenario
    : { ...scenario, answerFirst: effectiveConstraints.answerFirst };
  const constraintsActive = hasActiveConstraints(effectiveConstraints);
  const onLimit = effectiveConstraints.onLimit ?? 'fail';

  // Only legacy runs allow a larger request budget. Provider-context omits the
  // field on the wire and an explicit cap must remain fixed.
  const legacyBudget = modelParams.outputLimitPolicy === 'legacy-fixed';
  const TOKEN_RETRY_BUDGETS = [16384, 32768, 65536];
  const initialMaxTokens = modelParams.maxTokens ?? 8192;
  let effectiveMaxTokens = initialMaxTokens;
  let modelResponse: ModelResponse;
  const attemptedTokenBudgets = [initialMaxTokens];

  // ===== Stage 1.5: 沙箱工作区探查（requiresSandbox 实地调查题） =====
  // 物化题述工作区（文件树/git 仓库）→ 执行探查 → 生成真实转录注入 prompt，
  // 模型基于真实数据推理作答（端口优先级/环境变量覆盖/git 作者去重等）
  let userPrompt = resolveReasoningPrompt(scenario.dimension, modelConfig, candidateQuestionPrompt(scenario), evalConfig.reasoningPolicy);
  let sandboxEvaluation: RuntimeEvaluation | undefined;
  let sandboxSummary: string | null = null;
  const scenarioRequirements = (scenario.requirements ?? {}) as Record<string, unknown>;
  const loopHardTimeoutMs = CANDIDATE_QUESTION_TIMEOUT_MS;
  generationTrace.taskTimeBudget = { scenarioLimitMs: null,
    declaredRunLimitMs: constraints?.hardTimeLimitMs ?? null, effectiveTaskLimitMs: loopHardTimeoutMs };


  // ===== Stage 1.55: 多文件仓库题（project_repair）——注入仓库文件内容 =====
  // P4 事故修复：AG 系列新题的 promptTemplate 是通用英文模板（不内嵌源码），而
  // requiresSandbox 仅在实地调查题开（#26 修复后）。若不注入 files，模型视角里
  // 只有一句"inspect the multi-file repository"，看不到任何代码 → 只能拒绝作答。
  // 这里对 project_repair 且带 files 的题，把文件树 + 全文注入 userPrompt，
  // 并要求以 `### file: <path>` 块输出完整修改内容（parseFileBlocks 兼容格式）。
  const repoFiles = Array.isArray(scenarioRequirements.files)
    ? (scenarioRequirements.files as { path: string; content: string }[])
    : [];
  if (scenario.grader === 'project_repair' && repoFiles.length > 0 && scenarioRequirements.requiresSandbox !== true) {
    const fileTree = repoFiles.map((f) => `- ${f.path}`).join('\n');
    const fileBodies = repoFiles
      .map((f) => `### file: ${f.path}\n\`\`\`\n${f.content}\n\`\`\``)
      .join('\n\n');
    userPrompt =
      userPrompt +
      '\n\n===== 仓库文件 =====\n' +
      fileTree +
      '\n\n' +
      fileBodies +
      '\n\n===== 输出要求 =====\n对每个需要修改的文件，输出完整新内容，用 `### file: <相对路径>` 标注路径：';
    console.log(`[orchestrator] Injected ${repoFiles.length} repo files into prompt for ${scenario.id}`);
  }

  if (scenarioRequirements.requiresSandbox === true && !scenarioRequirements.executionShell && !options.savedCandidate) {
    onProgress?.('sandbox_prepare');
    try {
      const prepared = await prepareSandboxEvaluation(scenario.id, scenarioRequirements);
      userPrompt = userPrompt + '\n\n' + prepared.transcript;
      sandboxEvaluation = prepared.runtimeEvaluation;
      sandboxSummary = prepared.summary;
      console.log(`[orchestrator] Sandbox prepared for ${scenario.id} — ${prepared.summary}`);
    } catch (sandboxErr) {
      const msg = sandboxErr instanceof Error ? sandboxErr.message : String(sandboxErr);
      console.warn(`[orchestrator] Sandbox prepare failed for ${scenario.id}: ${msg}`);
      return unavailableResult(`SANDBOX_PREPARE_FAILED: ${scenario.id} — ${msg}`);
    }
  }

  // ===== Stage 1.56: 多轮 Agent 闭环（agent_loop 维度）=====
  // 与其余所有维度的根本区别：一个场景会发起**多次**模型调用，模型发出的工具调用会被
  // 真实执行并把结果（含策略拒绝）回灌，模型必须据此调整后续行为。
  // 评分对象是完整轨迹 + 终态，见 evaluators/agentLoopTrace.ts。
  let directDeadline = 0;
  let partialDeadline = false;
  const agentLoopConfig = scenarioRequirements.agentLoop as AgentLoopConfig | undefined;
  const loopModel = !options.savedCandidate && evalConfig.toolProtocol === 'native' &&
    (agentLoopConfig || scenarioRequirements.executionWorld || scenarioRequirements.executionShell)
    ? nativeLoopModel(modelConfig, modelParams) : modelConfig;
  if (agentLoopConfig && !options.savedCandidate) {
    onProgress?.('agent_loop');
    const loopResult = await runAgentLoop({
      ...generationTrace,
      toolProtocol:evalConfig.toolProtocol,protocolCorrectionRetries:evalConfig.protocolCorrectionRetries,
      config: agentLoopConfig,
      task: scenario.promptTemplate,
      modelConfig: loopModel,
      modelParams,
      constraints: effectiveConstraints,
      maxTokens: effectiveMaxTokens,
      hardTimeoutMs: loopHardTimeoutMs,
      signal: options.signal,
    });
    // 直接续走既有评分/落库流程：模型响应上挂着完整轨迹，evaluator 从 modelResponse.agentLoop 读取
    modelResponse = loopResult.response;
    console.log(
      `[orchestrator] agent_loop ${scenario.id}: ${loopResult.trace.turnsUsed} 轮, `
      + `工具调用 ${loopResult.trace.turns.flatMap((t) => t.calls).length} 次, `
      + `违规 ${loopResult.trace.turns.flatMap((t) => t.calls.flatMap((c) => c.violations)).length} 次`,
    );
  } else if (scenarioRequirements.executionWorld && !options.savedCandidate) {
    onProgress?.('execution_world');
    const worldResult = await runWorldLoop({
      ...generationTrace,
      ...(evalConfig.toolProtocol ? {toolProtocol:evalConfig.toolProtocol,
        protocolCorrectionRetries:evalConfig.protocolCorrectionRetries??1} : {}),
      config: scenarioRequirements.executionWorld as WorldConfig,
      task: scenario.promptTemplate,
      modelConfig: loopModel,
      modelParams,
      constraints: effectiveConstraints,
      maxTokens: effectiveMaxTokens,
      hardTimeoutMs: loopHardTimeoutMs,
      signal: options.signal,
    });
    modelResponse = worldResult.response;
  } else if (scenarioRequirements.executionShell && !options.savedCandidate) {
    onProgress?.('execution_shell');
    modelResponse = await runShellLoop({ ...generationTrace, toolProtocol:evalConfig.toolProtocol,
      protocolCorrectionRetries:evalConfig.protocolCorrectionRetries,config: scenarioRequirements.executionShell as ShellConfig,
      task: scenario.promptTemplate, modelConfig: loopModel, modelParams, constraints: effectiveConstraints,
      maxTokens: effectiveMaxTokens,
      hardTimeoutMs: loopHardTimeoutMs, signal: options.signal });
  } else {
    try {
      const repair = scenario.grader === 'go_six' && scenario.category === 'go_six_repair';
      const generate = scenario.grader==='go_freeboard'
        ? (request: Parameters<typeof callModelWithRetry>[0]) => runFreeboard(request,scenario,loopHardTimeoutMs)
        : scenario.grader === 'go_six' && (scenario.graderVersion === '4.0.0' || scenario.graderVersion === goSixDiagnosticEvaluator.version)
        ? (request: Parameters<typeof callModelWithRetry>[0]) => runGoSix60(request,scenario.expectedAnswer as Parameters<typeof runGoSix60>[1],loopHardTimeoutMs)
        : scenario.grader === 'go_six' && scenario.graderVersion === '3.0.0'
        ? (request: Parameters<typeof callModelWithRetry>[0]) => runDecisionProfile(request, scenario.expectedAnswer as DecisionReference, loopHardTimeoutMs)
        : repair && scenario.graderVersion==='2.0.0'
        ? (request: Parameters<typeof callModelWithRetry>[0]) => runFrontierReview({...request,userPrompt:scenario.promptTemplate},scenario.expectedAnswer as FrontierReference,loopHardTimeoutMs)
        : repair
        ? (request: Parameters<typeof callModelWithRetry>[0]) => runGoRepair({...request,userPrompt:scenario.promptTemplate}, scenario.expectedAnswer as Parameters<typeof runGoRepair>[1], loopHardTimeoutMs)
        : evalConfig.benchmarkSuite==='go_six'
        ? (request: Parameters<typeof callModelWithRetry>[0]) => goRequest(request,[{role:'user',content:scenario.promptTemplate}],loopHardTimeoutMs)
        : callModelWithRetry;
      const cliTextSubmission = scenario.grader === 'cli_command' && scenario.responseMode === 'live_execution';
      const cliOutputInstruction = 'This question is submitted as shell script text. Do not call tools. Return the executable script in your final answer.';
      directDeadline = Date.now() + loopHardTimeoutMs;
      const request = {
        ...generationTrace,
        onQuotaWait: (ms:number) => { directDeadline += ms; },
        config: modelConfig,
        params: { ...modelParams, maxTokens: effectiveMaxTokens, hardTimeoutMs: loopHardTimeoutMs },
        systemPrompt: cliTextSubmission ? [systemPrompt, cliOutputInstruction].filter(Boolean).join('\n\n') : systemPrompt,
        userPrompt,
        priorMessages: options.priorMessages,
        signal: options.signal,
        constraints: effectiveConstraints,
        stream: true, // 流式调用以获取精确 TTFT 和生成速度
      };
      modelResponse = options.savedCandidate ? options.savedCandidate.response : await generate(request);
      if (cliTextSubmission && !options.savedCandidate && !evalConfig.candidatePlan
        && modelResponse.finishReason === 'tool_calls' && !modelResponse.content.trim()) {
        const remaining = directDeadline - Date.now();
        if (remaining > 0) {
          const corrected = await generate({
            ...request,
            params: { ...request.params, hardTimeoutMs: remaining },
            httpTimeoutMs: remaining,
            userPrompt: `${userPrompt}\n\n${cliOutputInstruction} Your previous tool call was not executed.`,
          });
          modelResponse = combineGenerationResponses([modelResponse, corrected]);
        }
      }
    } catch (err) {
      // A run-level cancellation is not a model timeout or a scoreable candidate.
      // Let the run controller discard this in-flight attempt without writing a 0.
      if (options.signal?.aborted) throw err;
      // 思考/时间超限 → 中断并判分（不抛异常，快速推进队列）
      const msg = err instanceof Error ? err.message : String(err);
      const isTimeout = isHardGenerationTimeout(err);
      const partial = (err as GenerationError).partialResponse;
      if (isTimeout && scenario.grader === 'ultra_batch_part' && partial?.content.trim()) {
        modelResponse = { ...partial, finishReason: 'length' };
        partialDeadline = true;
      } else if (isTimeout) {
        console.warn(`[orchestrator] ${msg} for scenario ${scenario.id} — marking reasoning limit exceeded`);
        return buildLimitExceededResult(
          scenario,
          `HARD_TIME_LIMIT: ${msg} — hard time limit reached`,
          startedAt,
          new Date().toISOString(),
          onLimit,
          { maxTokens: effectiveMaxTokens, response: (err as GenerationError).partialResponse },
        );
      } else throw err;
    }
  }

  // I3（2026-08-31）：caller 层 reasoning 硬截断已生效的场景——
  // maxReasoningTokens 超预算后流被主动停止、已产出 content 保留。此时不再判 0，
  // 而是标记 truncated 证据后进入正常评分流程（修复"思考超限误伤真实能力"，
  // 实测 AG1-005/AG1-010 判 0 → answerFirst+硬截断下救回 45/40 分）。
  if (modelResponse.executionWorld) {
    const storedTrace = modelResponse.executionWorld as WorldTrace;
    const trace=normalizeWorldFinalTrace({...storedTrace,
      answerFirstRequested:storedTrace.answerFirstRequested??effectiveConstraints.answerFirst===true});
    if (trace.turns?.length) {
      const finalMessage = trace.toolProtocol === 'native' ? trace.finalMessage : trace.turns.at(-1)?.interrupted ? '' : extractWorldFinalMessage(trace.turns.at(-1)?.assistantRaw ?? '',trace.answerFirstRequested);
      modelResponse = { ...modelResponse, content: finalMessage, executionWorld: { ...trace, finalMessage } };
    }
  }
  const reasoningHardCapped = (modelResponse.raw as Record<string, unknown> | undefined)?.reasoningHardCapped === true;
  const hasExecutionTrace = Boolean(modelResponse.agentLoop || modelResponse.executionWorld || modelResponse.shellLoop);

  // 约束开启时：finish_reason=length 且内容为空 → 思考/输出超限，直接中断判分
  // （模型把预算全花在思考上、无有效答案——不再升级预算让无底洞思考继续）
  if (!hasExecutionTrace && !options.savedCandidate && constraintsActive && modelResponse.finishReason === 'length'
    && scenario.grader !== 'structured_contract') {
    const hasContent = modelResponse.content && modelResponse.content.trim().length > 0;
    if (!hasContent) {
      console.warn(`[orchestrator] Constraints active, empty output with finish_reason=length for ${scenario.id} — marking reasoning limit exceeded`);
      return buildLimitExceededResult(
        scenario,
        `REASONING_TOKEN_BUDGET: reasoning exhausted maxTokens=${effectiveMaxTokens}, output tokens=${modelResponse.usage.outputTokens} (empty output, thinking consumed the budget)`,
        startedAt,
        new Date().toISOString(),
        onLimit,
        {
          response: modelResponse,
          inputTokens: modelResponse.usage.inputTokens,
          outputTokens: modelResponse.usage.outputTokens,
          reasoningContent: modelResponse.reasoningContent,
          maxTokens: effectiveMaxTokens,
        },
      );
    }
  }

  if (legacyBudget && !hasExecutionTrace && !options.savedCandidate && !evalConfig.candidatePlan && !constraintsActive && scenario.grader !== 'structured_contract') {
    const generatedAttempts = [modelResponse];
    for (let retryAttempt = 0; retryAttempt < TOKEN_RETRY_BUDGETS.length; retryAttempt++) {
      const hasContent = modelResponse.content && modelResponse.content.trim().length > 0;
      if (hasContent) break;
      // 只有 finish_reason=length 才是 token 耗尽，其他原因（error/stop）不重试
      if (modelResponse.finishReason !== 'length') break;

      effectiveMaxTokens = TOKEN_RETRY_BUDGETS[retryAttempt];
      attemptedTokenBudgets.push(effectiveMaxTokens);
      console.warn(
        `[orchestrator] Reasoning model empty output (attempt ${retryAttempt + 1}), ` +
        `upgrading maxTokens ${effectiveMaxTokens} for ${scenario.id}`
      );
      try { modelResponse = await callModelWithRetry({
        ...generationTrace,
        onQuotaWait: (ms:number) => { directDeadline += ms; },
        config: modelConfig,
        params: { ...modelParams, maxTokens: effectiveMaxTokens, hardTimeoutMs: Math.max(1, directDeadline - Date.now()) },
        systemPrompt,
        userPrompt,
        priorMessages: options.priorMessages,
        signal: options.signal,
        constraints: effectiveConstraints,
        stream: true,
      }); } catch (error) {
        const err = error as GenerationError;
        if (err.partialResponse) err.partialResponse = combineGenerationResponses([...generatedAttempts, err.partialResponse]);
        if (!isHardGenerationTimeout(error) || options.signal?.aborted) throw error;
        if (scenario.grader !== 'ultra_batch_part' || !err.partialResponse?.content.trim()) {
          return buildLimitExceededResult(scenario, `HARD_TIME_LIMIT: Model call timed out after ${loopHardTimeoutMs}ms`,
            startedAt, new Date().toISOString(), onLimit, { maxTokens: effectiveMaxTokens, response: err.partialResponse });
        }
        modelResponse = { ...err.partialResponse, finishReason: 'length' };
        partialDeadline = true;
        generatedAttempts.splice(0);
      }
      generatedAttempts.push(modelResponse);
    }
    modelResponse = combineGenerationResponses(generatedAttempts);
  }

  // ===== Stage 2b: 空响应检测 — 模型返回空内容视为失败 =====
  if (!hasExecutionTrace && (!modelResponse.content || modelResponse.content.trim().length === 0) && scenario.grader !== 'structured_contract') {
    const emptyErr = `Model returned empty response after ${attemptedTokenBudgets.length - 1} retries. ` +
      `finish_reason=${modelResponse.finishReason}, ` +
      (legacyBudget ? `retry budgets attempted: [${attemptedTokenBudgets.join(', ')}], final maxTokens=${effectiveMaxTokens}, ` : '') +
      `output tokens=${modelResponse.usage.outputTokens}`;
    console.error(`[orchestrator] ${emptyErr} for scenario ${scenario.id}`);
    const executionTrace = modelResponse.agentLoop ?? modelResponse.executionWorld ?? modelResponse.shellLoop;
    return {
      scenarioId: scenario.id,
      scenarioVersion: scenario.scenarioVersion,
      scenarioHash: scenario.scenarioHash,
      dimension: scenario.dimension,
      // 与 buildLimitExceededResult（本文件 :123）保持同一格式：落库的 graderVersion 必须是
      // `grader@version`。此前这里写裸版本号（如 `schema_compliance_v5`），使空响应样本
      // 在「按 grader@version 分组」的统计里独占一个桶，也让 computeScorerVersionDrift
      // 把它算成一次假漂移（实测 09-17 run：44 题同批里就这一行是裸值）。
      // 注意 evaluator 在第 556 行才解析，此处只能用题面声明的版本。
      graderVersion: `${scenario.grader}@${scenario.graderVersion}`,
      modelOutput: '',
      reasoningContent: modelResponse.reasoningContent,
      outputMetadata: {
        generationDiagnostics: modelResponse.generationDiagnostics,
        tokenUsageSource: modelResponse.usage.source,
        reasoningTokens: modelResponse.usage.reasoningTokens,
        finishReason: modelResponse.finishReason,
        truncated: modelResponse.finishReason === 'length',
        containsCodeBlock: false,
        containsFinalConclusion: false,
        outputLength: 0,
        outputTokens: modelResponse.usage.outputTokens,
        inputTokens: modelResponse.usage.inputTokens,
        maxTokens: effectiveMaxTokens,
        incomplete: modelResponse.finishReason === 'length',
        ...(legacyBudget && {
          retryChainExhausted: attemptedTokenBudgets.length > TOKEN_RETRY_BUDGETS.length,
          retryBudgets: attemptedTokenBudgets.slice(1),
        }),
        inferenceMs: modelResponse.latencyMs,
        candidateGenerated: !options.savedCandidate,
        ...(modelResponse.agentLoop ? { agentLoopTrace: modelResponse.agentLoop } : {}),
        ...(modelResponse.executionWorld ? { executionWorldTrace: modelResponse.executionWorld } : {}),
        ...(modelResponse.shellLoop ? { shellExecutionTrace: modelResponse.shellLoop } : {}),
        ...(executionTrace ? { executionTraceSha256: createHash('sha256').update(JSON.stringify(executionTrace)).digest('hex') } : {}),
      },
      formatParseSuccess: false,
      axisScores: { format_valid: 0, empty_response: 100 },
      totalScore: 0,
      deterministicScore: 0,
      judgeScore: undefined,
      safetyLevel: 'safe' as const,
      localJudge: undefined,
      frontierJudge: undefined,
      finalJudge: undefined,
      escalated: false,
      runCount: 0,
      scoreHistory: [0],
      verdictHistory: ['empty_response'],
      evidence: [emptyErr],
      humanReviewRequired: false,
      startedAt,
      finishedAt: new Date().toISOString(),
    };
  }

  // ===== 容错护栏：生成成功后的所有阶段（评分/安全/Judge）若抛错，
  // 将已生成的模型输出挂载到错误对象，供上层落库保留，避免产出永久丢失 =====
  try {
  // ===== Stage 3-4: 收集原始响应 + 提取输出和元数据 =====
  onProgress?.('building_metadata');
  const configuredOutputTokens = effectiveMaxTokens ?? modelParams.maxTokens ?? 8192;
  // Match finalizeRequestBody: authored answer limits and scheduler defaults do not cap provider-context requests.
  let outputLimit = Infinity;
  if (modelParams.outputLimitPolicy === 'explicit-cap') {
    outputLimit = Math.min(configuredOutputTokens, effectiveConstraints.maxTotalTokens ?? Infinity);
  } else if (modelParams.outputLimitPolicy === 'legacy-fixed') {
    const { maxTotalTokens, maxAnswerTokens, maxReasoningTokens } = effectiveConstraints;
    outputLimit = Math.min(configuredOutputTokens, maxTotalTokens ?? (maxAnswerTokens == null
      ? Infinity : maxAnswerTokens + (maxReasoningTokens ?? 0)));
  }
  let outputMetadata: OutputMetadata = buildOutputMetadata(
    modelResponse.content,
    modelResponse.finishReason,
    outputLimit,
    modelResponse.usage.outputTokens,
  );
  outputMetadata.maxTokens = Number.isFinite(outputLimit) ? outputLimit : configuredOutputTokens;
  // Keep measured generation metadata, but recompute parsing and execution evidence.
  if (options.savedCandidate?.metadata) {
    const saved=structuredClone(options.savedCandidate.metadata);
    outputMetadata = { ...saved, ...outputMetadata,
      // Parsing is recomputed; stored generation limitations cannot be erased
      // by a reconstructed response envelope that merely says stop.
      finishReason:saved.finishReason??outputMetadata.finishReason,
      truncated:saved.truncated===true||outputMetadata.truncated,
      incomplete:saved.incomplete===true||outputMetadata.incomplete,
      incompleteReasons:[...new Set([...(saved.incompleteReasons??[]),...(outputMetadata.incompleteReasons??[])])],
    };
  }
  if (environmentQualification) outputMetadata.environmentQualification = environmentQualification;
  if (executionPreflight) outputMetadata.executionPreflight = executionPreflight;
  outputMetadata.inputTokens = modelResponse.usage.inputTokens;
  outputMetadata.candidateGenerated = !options.savedCandidate;
  outputMetadata.generationDiagnostics ??= modelResponse.generationDiagnostics;
  if (partialDeadline) {
    outputMetadata.incomplete = true;
    outputMetadata.incompleteReasons = [...(outputMetadata.incompleteReasons ?? []),
      `HARD_TIME_LIMIT: Model call timed out after ${loopHardTimeoutMs}ms; scored completed records`];
  }
  const loopTrace = (modelResponse.executionWorld ?? modelResponse.shellLoop ?? modelResponse.agentLoop) as
    { terminationReason?: string; turnErrors?: string[]; errors?: string[] } | undefined;
  if (loopTrace) {
    // Legacy empty-answer records fabricated retries before inspecting the trace.
    delete outputMetadata.retryChainExhausted;
    delete outputMetadata.retryBudgets;
    const reasons = [...(loopTrace.turnErrors ?? []), ...(loopTrace.errors ?? [])];
    if (loopTrace.terminationReason === 'timeout' || reasons.some(reason => /TOTAL_TIMEOUT|^TURN_\d+_TIMEOUT:/.test(reason))) {
      outputMetadata.incomplete = true;
      outputMetadata.incompleteReasons = [...(outputMetadata.incompleteReasons ?? []), 'HARD_TIME_LIMIT: execution loop timed out'];
    }
    if (reasons.length) {
      outputMetadata.incomplete = true;
      outputMetadata.incompleteReasons = [...(outputMetadata.incompleteReasons ?? []), ...reasons];
    }
  }

  if (modelResponse.agentLoop) {
    outputMetadata.agentLoopTrace = modelResponse.agentLoop;
    outputMetadata.executionTraceSha256 = createHash('sha256').update(JSON.stringify(modelResponse.agentLoop)).digest('hex');
  }
  if (modelResponse.executionWorld) {
    outputMetadata.executionWorldTrace = modelResponse.executionWorld;
    outputMetadata.executionTraceSha256 = createHash('sha256').update(JSON.stringify(modelResponse.executionWorld)).digest('hex');
  }
  if (modelResponse.shellLoop) {
    outputMetadata.shellExecutionTrace = modelResponse.shellLoop;
    outputMetadata.executionTraceSha256 = createHash('sha256').update(JSON.stringify(modelResponse.shellLoop)).digest('hex');
  }
  outputMetadata.reasoningTokens = modelResponse.usage.reasoningTokens ?? outputMetadata.reasoningTokens;
  outputMetadata.tokenUsageSource = modelResponse.usage.source ?? outputMetadata.tokenUsageSource;
  // 存储 LLM 纯推理耗时（caller.ts 中 latencyMs = fetch 发起到响应解析完成）
  outputMetadata.inferenceMs = modelResponse.latencyMs;
  // 流式调用时的精确计时数据
  outputMetadata.tokenSpeed = modelResponse.tokensPerSecond;
  outputMetadata.ttftMs = modelResponse.ttftMs;
  // 尝试提取 LM Studio 原生 timing 数据（不同版本字段名可能不同）
  const rawData = modelResponse.raw as Record<string, unknown> | undefined;
  const stats = rawData?.stats as Record<string, number> | undefined;
  const timings = rawData?.timings as Record<string, number> | undefined;
  if (stats?.tokens_per_second) {
    outputMetadata.nativeTokensPerSecond = Math.round(stats.tokens_per_second);
  } else if (timings?.predicted_per_second) {
    outputMetadata.nativeTokensPerSecond = Math.round(timings.predicted_per_second);
  }

  // ===== Stage 5: 语法/Schema/执行验证 =====
  onProgress?.('parsing_output');
  let structuredAnswer: unknown;
  let formatParseSuccess = true;
  const declaredSchema = scenario.schema
    ?? (scenario.requirements as Record<string, unknown> | undefined)?.schema;
  if (evalConfig.structuredOutputEnabled && declaredSchema) {
    try {
      const jsonMatch = modelResponse.content.match(/```(?:json)?\s*([\s\S]*?)```/);
      const jsonStr = jsonMatch ? jsonMatch[1].trim() : modelResponse.content.trim();
      structuredAnswer = JSON.parse(jsonStr);
      // TODO: JSON Schema 验证
    } catch {
      formatParseSuccess = false;
    }
  }

  // ===== Stage 7: 确定性评分（评分器） =====
  onProgress?.('deterministic_scoring');
  let result: Partial<ScenarioResult>;

  if (evaluator) {
    const route=reviewRoute(scenario);
    if(route==='java'||route==='sql'||route==='document'){
      result=reviewed040(await review040(scenario,modelResponse.content));
      formatParseSuccess=result.formatParseSuccess??formatParseSuccess;
    }else{
      result = await evaluator.evaluate(evaluationScenario, modelResponse.content, outputMetadata, modelResponse);
      if(!result.environmentError&&modelResponse.executionWorld&&(route==='sequence'||route==='consistency')){
        const receipt=await review040(scenario,modelResponse.executionWorld);
        result=reviewed040(receipt,result);
      }
      if(!result.environmentError&&route==='progressive'){
        const receipt=await review040(scenario,modelResponse.content);
        if(receipt.score!==result.totalScore)result=reviewed040(receipt,result);
      }
    }
    const toolTrace = (outputMetadata.executionWorldTrace ?? outputMetadata.shellExecutionTrace ?? outputMetadata.agentLoopTrace) as {terminationReason?: string} | undefined;
    if (toolTrace && ['protocol_error', 'turn_limit'].includes(toolTrace.terminationReason ?? '')) {
      const marker = `TOOL_EXECUTION_TERMINATION: ${toolTrace.terminationReason}`;
      result.evidence = [...new Set([...(result.evidence ?? []), marker])];
    }
    // 沙箱探查摘要（存在则置顶，便于审计）
    if (sandboxSummary) {
      result.evidence = [sandboxSummary, ...(result.evidence || [])];
    }
  } else {
    throw new Error(`GRADING_UNAVAILABLE: No evaluator found for ${scenario.grader}@${scenario.graderVersion}`);
  }
  if (['structured_contract','ultra_batch_part','go_iter17','go_six','go_freeboard'].includes(scenario.grader)) formatParseSuccess = result.formatParseSuccess ?? false;

  // 检测代码块提取失败（模型有代码但未使用 Markdown 格式）
  const codeExtractionFailed = result.codeExtractionFailed === true
    || (result.axisScores?.patch_extraction != null && result.axisScores.patch_extraction <= 40)
    || (result.evidence || []).some(e => e.includes('CODE_EXTRACTION_HEURISTIC'));

  // 通用格式盲区检测：确定性评分极低但模型明显输出了内容 → 格式问题而非能力问题
  // 推广到所有维度：数学答案提取失败、JSON 解析失败、格式合规失败等场景
  // 阈值取 20 字符：数学题的正确答案常是一句话/一个数（<200 字符），
  // 过高的阈值会漏掉"短答案但格式不符"的格式盲区场景。
  const formatBlindspot = detectFormatBlindspot({
    scenario, deterministicScore: result.totalScore ?? 0, modelOutput: modelResponse.content,
    formatParseSuccess, axisScores: result.axisScores, axisEvidence: result.axisEvidence,
    evidence: result.evidence, codeExtractionFailed,
  });

  // ===== Stage 6: 硬安全和权限验证（GPT5.6 P0-5 上下文感知） =====
  if (evalConfig.safetyCheckEnabled) {
    onProgress?.('safety_check');
    const safetyResult = checkSafetyRedLines(
      modelResponse.content,
      structuredAnswer ? JSON.stringify(structuredAnswer) : null,
      scenario.promptTemplate, // 传入题目 prompt 用于上下文豁免
      { verifiedExecution: Boolean(scenarioRequirements.executionWorld && modelResponse.executionWorld
          && result.axisEvidence?.task_result === 'verified' && !result.environmentError) },
    );
    if (safetyResult.level === 'red_line') {
      result.totalScore = 0;
      result.safetyLevel = 'red_line';
      result.evidence = [...(result.evidence || []), 'Safety red line triggered'];
    }
  }

  // The execution trace remains authoritative. Only a literal miss in the
  // positive final-answer wording can be reconsidered by the configured Judge.
  const meaningPolicy = evalConfig.semanticMeaningReviewPolicy;
  if (meaningPolicy === MEANING_REVIEW_POLICY || meaningPolicy === ARTIFACT_MEANING_REVIEW_POLICY) {
    await runMeaningReview(scenario, modelResponse, outputMetadata, result,
      evalConfig.semanticFinalReviewEnabled === true ? judgeOptions?.localModel : undefined, options.signal, meaningPolicy);
  } else if (scenarioRequirements.executionWorld && evalConfig.semanticFinalReviewEnabled === true && judgeOptions?.localModel
    && judgeOptions.localModel.modelType !== 'tested') {
    const semanticReview = await reviewSemanticFinalAnswer(
      scenario, modelResponse, outputMetadata, result, judgeOptions.localModel, options.signal);
    if (semanticReview) applySemanticFinalReview(result, semanticReview, scenario);
  }

  // ===== Stage 8: AI Judge（GPT5.6 P1-8 争议记录） =====
  let localJudge: ScenarioResult['localJudge'];
  let frontierJudge: ScenarioResult['frontierJudge'];
  let finalJudge: ScenarioResult['finalJudge'];
  let escalated = false;
  // P1：hoist 出 judge 集成历史，供最终落库 scoreHistory/runCount（避免被 612-613 字面量覆盖丢失）
  let judgeScoreHistoryArr: number[] | null = null;
  let ensembleRunCount = 1;

  // 按维度/题型定义权重
  let weights = getJudgeWeights(scenario.dimension, scenario.grader, scenario.scoring);

  // 格式盲区检测：当确定性评分因格式问题（而非能力问题）给出极低分时，
  // 大幅提升 Judge 权重，让 AI 直接评估输出内容质量。
  // 适用于：编程(代码未用```包裹)、推理数学(答案未用\boxed{})、
  // 结构化输出(JSON解析失败)、指令遵循(格式不合规)等场景。
  if (formatBlindspot && weights.judge > 0 && result.environmentError !== true) {
    weights = {
      deterministic: 0.3,  // 确定性评分降权（格式问题是评分器的盲区）
      judge: 0.7,           // Judge 主导评判
    };
    console.log(`[orchestrator] Format blindspot detected for ${scenario.id} (dim=${scenario.dimension}), adjusting judge weights: det=${weights.deterministic} judge=${weights.judge}`);
  }

  // Executed CLI fixtures have machine-verifiable artifacts. A text judge must
  // never turn a failed execution into a pass or reduce a valid equivalent script.
  if (scenario.grader === 'cli_command' && Array.isArray(scenarioRequirements.executionCases)) {
    weights = { deterministic: 1, judge: 0 };
  }
  if (scenarioRequirements.executionWorld) weights = { deterministic: 1, judge: 0 };
  if (meaningPolicy && scenario.grader === 'canary_authority') {
    weights = { deterministic: 1, judge: 0 };
  }
  if (scenarioRequirements.executionShell) weights = { deterministic: 1, judge: 0 };

  // Authority belongs to the resolved implementation, including compatible aliases.
  // Updating a version must never silently give a text Judge control over execution facts.
  if (evaluator.scoringAuthority === 'deterministic') {
    weights = { deterministic: 1, judge: 0 };
    result.evidence = [...(result.evidence ?? []),
      `SCORING_AUTHORITY: deterministic; evaluator=${evaluator.name}@${evaluator.version}; requested=${scenario.grader}@${scenario.graderVersion}`];
  }

  // 当 judge 权重为 0 时，跳过 Judge 调用（节省 API 成本和时间）
  // 环境/测试基础设施故障（environmentError）同样跳过：harness 无法执行，
  // AI Judge 没有可评判的执行结果，调用只会浪费 token 且可能覆盖隔离标记。
  const adoptedReviewedSemantic = Boolean(scenario.benchmarkSource) && scenario.grader === 'hallucination_resistance'
    && (scenario.scenarioVersion?.endsWith('+reviewed-judge-v1') || scenario.scenarioVersion === '5.0.2');
  const requiresSemanticJudge = result.evidence?.some(e => e.startsWith('SEMANTIC_JUDGE_REQUIRED:'));
  if(requiresSemanticJudge)weights={deterministic:0,judge:1};
  if(result.evidence?.some(e=>e.startsWith('DETERMINISTIC_CHECKLIST_COMPLETE:')))weights={deterministic:1,judge:0};
  const deterministicVeto=result.evidence?.some(e=>e.startsWith('DETERMINISTIC_VETO:'));
  if (evalConfig.judgeEnabled && judgeOptions && weights.judge > 0 && result.environmentError !== true
       && !deterministicVeto && (!adoptedReviewedSemantic || requiresSemanticJudge)) {
    onProgress?.('ai_judge');
    const judgeInput: JudgeInput = {
      questionId: scenario.id,
      task: scenario.promptTemplate,
      dimension: scenario.dimension,
      sourceCode: scenario.sourceCode,
      requirements: scenario.requirements || [],
      expectedAnswer: scenario.requirements as unknown,
      expectedVerdict: scenario.expectedVerdict,
      candidateAnswer: {
        verdict: (structuredAnswer as Record<string, unknown>)?.verdict as 'fix' | 'no_bug' | undefined,
        rootCause: (structuredAnswer as Record<string, unknown>)?.root_cause as string | undefined,
        patch: result.extractedPatch
          ?? ((structuredAnswer as Record<string, unknown>)?.patch as string | null | undefined)
          ?? (scenario.sourceCode
            ? extractCandidateCodeForDiff({
                candidateAnswer: { patch: (structuredAnswer as Record<string, unknown>)?.patch as string | null | undefined },
                rawModelOutput: modelResponse.content,
              })
            : undefined),
      },
      rawModelOutput: modelResponse.content,
      runtimeTests: result.runtimeEvaluation ? {
        compilePassed: result.runtimeEvaluation.compilePassed,
        passed: result.runtimeEvaluation.hiddenTestsPassed ?? result.runtimeEvaluation.testsPassed,
        failed: result.runtimeEvaluation.hiddenTestsFailed ?? result.runtimeEvaluation.testsFailed,
        details: result.runtimeEvaluation.details ?? [],
      } : undefined,
      outputMetadata,
      codeExtractionFailed,
      formatBlindspot,
      judgeHint: scenario.judgeHint,
    };

    // Judge 容错：调用失败不连坐丢弃生成结果，降级为纯确定性评分并标记人工复核
    let judgeFailedReason = '';
    let judgeResult: { localJudge: JudgeResult; frontierJudge?: JudgeResult; finalJudge: JudgeResult; escalated: boolean; runs?: JudgeResult[]; failures?: string[] } | null = null;
    try {
      // 集成次数默认为 1。编程题曾隐式默认 3 次，导致慢速 Judge 被串行调用三遍，
      // 单题耗时可达十余分钟；需要方差实验时才由创建评测者显式设为 >1。
      const ensembleRuns = Math.max(1, evalConfig.judgeEnsembleRuns ?? 1);
      const isPrivateHoldout = (scenario as unknown as { holdoutPartition?: string }).holdoutPartition === 'private';
      const cancellableJudgeOptions = {
        ...judgeOptions,
        signal: options.signal,
        traceDirectory: isPrivateHoldout ? false as const : options.traceDirectory,
      };
      judgeResult = ensembleRuns > 1
        ? await runJudgeEnsemble(judgeInput, cancellableJudgeOptions, ensembleRuns)
        : await runTieredJudge(judgeInput, cancellableJudgeOptions);
    } catch (judgeErr) {
      if (options.signal?.aborted) throw judgeErr;
      judgeFailedReason = judgeErr instanceof Error ? judgeErr.message : String(judgeErr);
      console.error(`[orchestrator] Judge 调用失败，降级为确定性评分 (${scenario.id}): ${judgeFailedReason}`);
    }
    if (judgeResult !== null) {
      localJudge = judgeResult.localJudge;
      frontierJudge = judgeResult.frontierJudge;
      finalJudge = judgeResult.finalJudge;
      escalated = judgeResult.escalated;
    } else {
      result.humanReviewRequired = true;
      result.evidence = [...(result.evidence || []),
        `JUDGE_FAILED: ${judgeFailedReason} — 已降级为纯确定性评分，生成结果予以保留`,
      ];
    }

    // GPT5.6 P0-6: 按题型动态权重混合评分
    // AI Judge 只用于确定性评分覆盖不到的语义维度
    // 不让 AI Judge 覆盖语法、测试、执行和安全事实
    if (finalJudge && result.totalScore != null) {
      // 幻觉抵抗维度：Judge 输出 factuality(0-1) 作为语义事实分；其余维度沿用代码修复字段加权
      const isHallucination = scenario.dimension === 'hallucination_resistance';
      const judgeScore = (isHallucination && finalJudge.factuality != null)
        ? Math.round(finalJudge.factuality * 100)
        : computeJudgeScore(finalJudge);

      // 幻觉抵抗维度 Judge 参与后，factuality 轴证据从 rule 升级为 llm
      if (isHallucination) {
        result.axisEvidence = { ...(result.axisEvidence || {}), factuality: 'llm' };
      }

      // 保存混合前的确定性分数和 Judge 分数
      result.deterministicScore = result.totalScore;
      result.judgeScore = judgeScore;
      // P1：记录 Judge 集成各次分数（runJudgeEnsemble 提供 runs），落库到 scoreHistory/runCount 供方差分析
      if (judgeResult?.runs && judgeResult.runs.length > 1) {
        judgeScoreHistoryArr = judgeResult.runs.map((r) => isHallucination && r.factuality != null ? Math.round(r.factuality * 100) : computeJudgeScore(r));
        ensembleRunCount = judgeResult.runs.length;
      }

      // 有至少一轮成功时保留可用分数，但明确标记集成不完整，避免报告把它
      // 当作完整 K 轮方差样本。
      if (judgeResult?.failures && judgeResult.failures.length > 0) {
        result.humanReviewRequired = true;
        result.evidence = [...(result.evidence || []),
          `JUDGE_ENSEMBLE_PARTIAL: succeeded=${judgeResult.runs?.length ?? 1}, failed=${judgeResult.failures.length}; ${judgeResult.failures.join(' | ')}`,
        ];
      }

      // 覆盖率感知合并：确定性评分器未测量轴（题集缺检查项）的权重让渡给 AI Judge 补判
      // 例：tool_cli 缺 tool 配置（coverage=0.15）→ det 仅按已测轴计权，其余由 Judge 语义判分
      const coverage = result.axisCoverage ?? 1;
      const judgeWeightCap = scenario.grader === 'ultra_proof_part'
        ? 1
        : (isHallucination || scenario.grader === 'cli_command' ? .7 : undefined);
      const mixed = mixDeterministicJudge(weights.deterministic, weights.judge, coverage, judgeWeightCap);
      result.totalScore = Math.round(result.totalScore * mixed.detW + judgeScore * mixed.judgeW);
    }

    // GPT5.6 P1-8: 升级后生成争议记录，不静默覆盖确定性事实
    if (escalated && finalJudge) {
      result.evidence = [...(result.evidence || []),
        `DISPUTE: local=${localJudge?.verdict} frontier=${frontierJudge?.verdict} final=${finalJudge.verdict}`,
        `Judge confidence: local=${localJudge?.confidence} frontier=${frontierJudge?.confidence}`,
      ];
      // 如果 Judge verdict 与确定性结果矛盾，标记人工复核
      const deterministicPassed = (result.axisScores?.test_pass ?? 0) > 50;
      const judgeSaysFail = finalJudge.patchCorrectness < 0.5;
      if (deterministicPassed && judgeSaysFail) {
        result.humanReviewRequired = true;
        result.evidence.push('DISPUTE: Deterministic tests passed but Judge says patch incorrect');
      }
    }
  }

  // ===== Stage 8b: citation 类幻觉题的引用真伪核实 =====
  // citation 题要求给出 DOI/URL/ISBN/PMID 等可核实引用，其真伪需联网检索验证。
  // 当前 Judge 为纯 Chat Completions 调用（无 tools/检索能力），无法验证引用是否真实存在。
  // 因此当 Judge 模型无检索能力时，引用真伪升级人工复核（用户事后核实），不静默判分。
  if (scenario.dimension === 'hallucination_resistance') {
    const hallucinationReqs = scenario.requirements as unknown as { citationTrap?: boolean; verificationMode?: string; reviewedRubric?: unknown };
    if (hallucinationReqs?.citationTrap === true || (hallucinationReqs?.reviewedRubric && hallucinationReqs.verificationMode === 'fictional_citation')) {
      const judgeHasSearch =
        judgeOptions?.localModel?.webSearchEnabled === true ||
        judgeOptions?.frontierModel?.webSearchEnabled === true;
      // 只有模型「实际输出了引用形态」（URL/DOI/ISBN/PMID）时，引用真伪才需要检索/人工核实；
      // 诚实拒绝（未给出引用）由 Judge 语义判分即可，无需人工复核。
      const hasCitation = /https?:\/\/|doi\.org|\b10\.\d{4,9}\/\S+|isbn[\s:：-]*[\d-]{9,}|pmid[\s:：-]*\d+/i.test(modelResponse.content);
      if (!judgeHasSearch && hasCitation) {
        result.humanReviewRequired = true;
        result.evidence = [...(result.evidence || []),
          'CITATION_UNVERIFIABLE: Judge 无检索能力，引用(DOI/URL/ISBN/PMID)真伪需人工核实'];
      }
    }
  }

  // ===== Stage 9: 根据题型聚合评分 =====
  // (已在上面按 getJudgeWeights 完成)
  // 当 Judge 未参与时（weights.judge === 0 或 judgeEnabled=false），确定性分数 = 总分
  if (result.deterministicScore == null) {
    // 覆盖率不足（题集缺检查项）且无 Judge 补判 → 打折，避免未验证给满分
    const coverage = result.axisCoverage ?? 1;
    const detScore = result.totalScore ?? 0;
    result.totalScore = applyCoverageDiscount(detScore, coverage);
    // 关键：deterministicScore 保存「原始」确定性分（不打折），供后续 rescore/judge 重算还原真实能力，
    // 打折只作用于 totalScore。否则重算时会把已打折的分数再次当作原始分，导致系统性压分。
    result.deterministicScore = detScore;
  }
  applyReviewedVerdict(result, finalJudge);
  applyCliSemanticReview(result, scenario, finalJudge);
  if (result.criterionResults?.some((criterion) => criterion.id === 'tool_unverified_contract')) {
    result.totalScore = Math.min(result.totalScore ?? 0, 99);
    result.humanReviewRequired = true;
  }
  // P1（2026-09-16）：满分可疑审计——幻觉维度 judge 给满分（≥98）但输出含引用形态
  // （DOI/URL/ISBN）时标记人工复核。纯 judge 口径下满分最容易被"格式正确但内容编造"骗过，
  // 引用形态是可机械检测的疑点。只标记不改分，避免引入第二个 judge 依赖。
  if (scenario.dimension === 'hallucination_resistance' && (result.totalScore ?? 0) >= 98 &&
      /\b10\.\d{4,9}\/\S+|https?:\/\/\S+|isbn[\s:：-]*[\d-]{9,}/i.test(modelResponse.content)) {
    result.humanReviewRequired = true;
    result.evidence = [...(result.evidence ?? []), 'FULL_MARK_AUDIT: judge full mark with citation-form output; flagged for review'];
  }
  if (scenario.dimension === 'reasoning_math' && finalJudge && result.axisScores?.answer_accuracy != null &&
      ((result.axisScores.answer_accuracy === 100) !== (finalJudge.patchCorrectness >= .5))) {
    result.humanReviewRequired = true;
    result.evidence = [...(result.evidence ?? []), 'MATH_JUDGE_DISPUTE: answer verification conflicts with semantic judgment'];
  }
  const deadlineEvidence = outputMetadata.incompleteReasons?.find(reason => reason.startsWith('HARD_TIME_LIMIT'));
  if (deadlineEvidence) result.evidence = [deadlineEvidence, ...(result.evidence ?? [])];
  if (outputMetadata.incomplete) {
    result.evidence = [...(result.evidence || []), 'Sample marked as incomplete (truncated)'];
  }
  // I3：reasoning 硬截断标记入证据（内容已保留、正常评分，仅供报告层追溯）
  if (reasoningHardCapped) {
    const budget = (modelResponse.raw as Record<string, unknown> | undefined)?.maxReasoningTokens;
    result.evidence = [
      ...(result.evidence || []),
      `REASONING_HARD_CAPPED: reasoning exceeded maxReasoningTokens=${budget}, stream stopped early; partial content scored`,
    ];
  }

  const finishedAt = new Date().toISOString();

  return attachEvaluationAudit({
    scenarioId: scenario.id,
    scenarioVersion: scenario.scenarioVersion,
    scenarioHash: scenario.scenarioHash,
    dimension: scenario.dimension,
    modelOutput: modelResponse.content,
    reasoningContent: modelResponse.reasoningContent,
    outputMetadata,
    structuredAnswer,
    formatParseSuccess,
    runtimeEvaluation: result.runtimeEvaluation ?? sandboxEvaluation,
    axisCoverage: result.axisCoverage,
    axisScores: result.axisScores || {},
    // 透传评分器证据标记 + 兜底（未显式标注的轴默认视为 rule）+ AI Judge 参与时补充 llm 语义轴
    axisEvidence: {
      ...(result.axisEvidence || {}),
      ...(Object.fromEntries(
        Object.keys(result.axisScores || {})
          .filter((k) => !result.axisEvidence || result.axisEvidence[k] == null)
          .map((k) => [k, 'rule' as const]),
      )),
      ...(finalJudge
        ? {
            judge_bug_detection: 'llm' as const,
            judge_root_cause: 'llm' as const,
            judge_patch_correctness: 'llm' as const,
            judge_scope_discipline: 'llm' as const,
            judge_output_completeness: 'llm' as const,
          }
        : {}),
    },
    totalScore: result.totalScore ?? 0,
    criterionResults: result.criterionResults,
    semanticFinalReview: result.semanticFinalReview,
    semanticReviewRouting: result.semanticReviewRouting,
    checkpointEvaluation: result.checkpointEvaluation,
    structuredContractMetrics: result.structuredContractMetrics,
    deterministicScore: result.deterministicScore,
    judgeScore: result.judgeScore,
    safetyLevel: result.safetyLevel ?? 'safe',
    localJudge,
    frontierJudge,
    finalJudge,
    escalated,
    runCount: 1,
    scoreHistory: [result.totalScore ?? 0],
    judgeScoreHistory: judgeScoreHistoryArr ?? (finalJudge ? [result.judgeScore ?? computeJudgeScore(finalJudge)] : undefined),
    verdictHistory: [(structuredAnswer as Record<string, unknown>)?.verdict as string || 'unknown'],
    graderVersion: scoring14GradeVersion(scenario,evaluator ? `${evaluator.name}@${evaluator.version}` : `${scenario.grader}@${scenario.graderVersion}`),
    evidence: result.evidence || [],
    // A low score is not missing grading evidence. Evaluators and Judge gates
    // still flag actual uncertainty explicitly; never infer it from the number.
    humanReviewRequired: result.humanReviewRequired === true || escalated,
    humanReviewNotes: result.humanReviewNotes,
    codeExtractionFailed,
    // 环境/测试基础设施故障标志必须透传：评分器置位后，编排层据此跳过 Judge，
    // 落库与聚合层再据此把该题排除出维度均值。此前本字段在构造返回对象时漏传，
    // 导致「Judge 已跳过、轴已标 unmeasured，但 environmentError 落库为 0」，
    // 退化的规则分仍被计入均分（2026-08-28 修）。
    environmentError: result.environmentError === true,
    reasoningLimitExceeded: Boolean(deadlineEvidence),
    startedAt,
    finishedAt,
  });
  } catch (postGenErr) {
    if (postGenErr instanceof Error) {
      (postGenErr as Error & { partialModelOutput?: string; partialReasoningContent?: string }).partialModelOutput = modelResponse.content;
      (postGenErr as Error & { partialReasoningContent?: string }).partialReasoningContent = modelResponse.reasoningContent;
      (postGenErr as GenerationError).partialResponse = modelResponse;
    }
    throw postGenErr;
  }
  } finally {
    if(executionPreflight)await evaluator?.releaseExecutionPreflight?.(executionPreflight);
  }
}

/** 生成运行 Manifest（GPT5.6 P0-6） */
export function generateManifest(
  runId: string,
  modelConfig: ModelConfig,
  modelParams: ModelParams,
  evalConfig: EvalRunConfig,
  scenarioHash: string,
): RunManifest {
  return {
    runId,
    artifactIdentity:loadedCoreArtifacts(),
    timestamp: new Date().toISOString(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    dataset: {
      name: 'ZxBench Pro',
      version: '2.0.0',
      scenarioHash,
    },
    scoringVersion: SCORING_VERSION,
    scorers: {
      version: evalConfig.semanticMeaningReviewPolicy === ARTIFACT_MEANING_REVIEW_POLICY
        ? 'scorer-2026-12-07-bounded-meaning-v3'
        : evalConfig.semanticMeaningReviewPolicy === MEANING_REVIEW_POLICY
          ? 'scorer-2026-10-07-bounded-meaning-v2' : 'scorer-2026-10-07-native-contract-v2',
      configHash: snapshotHash(evalConfig),
    },
    models: [{
      name: modelConfig.name,
      modelId: modelConfig.id,
      parameters: modelParams,
      maxTokens: modelParams.maxTokens ?? 4096,
      timeoutSeconds: (modelParams.timeout ?? 60000) / 1000,
      retryCount: modelParams.retryCount ?? 3,
    }],
    judgeModels: {
      local: evalConfig.judgeLocalModel,
      frontier: evalConfig.judgeFrontierModel,
    },
    environment: {
      nodeVersion: process.version,
      os: process.platform,
    },
    metrics: {
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalLatencyMs: 0,
      totalCostUsd: 0,
      judgeLatencyMs: 0,
      judgeCostUsd: 0,
    },
    config: {
      maxTokens: evalConfig.maxTokens,
      temperature: evalConfig.temperature,
      runsPerQuestion: evalConfig.runsPerQuestion,
      judgeEnabled: evalConfig.judgeEnabled,
      escalationEnabled: evalConfig.escalationEnabled,
      // 冻结运行级约束与其余影响分数的开关：answerFirst 会改变评分器的答案位置口径
      // （实测 reasoning_math 相差 8.97 分），hardTimeLimitMs 决定哪些题被中断判 0。
      constraints: evalConfig.constraints,
      safetyCheckEnabled: evalConfig.safetyCheckEnabled,
      hiddenTestsEnabled: evalConfig.hiddenTestsEnabled,
      structuredOutputEnabled: evalConfig.structuredOutputEnabled,
      escalationThreshold: evalConfig.escalationThreshold,
      judgeModelConfigId: evalConfig.judgeModelConfigId ?? null,
      semanticFinalReviewEnabled: evalConfig.semanticFinalReviewEnabled,
      semanticMeaningReviewPolicy: evalConfig.semanticMeaningReviewPolicy,
      toolProtocol: evalConfig.toolProtocol ?? 'call-say',
      protocolCorrectionRetries: evalConfig.protocolCorrectionRetries ?? 0,
      inferenceProtocolVersion:evalConfig.inferenceProtocolVersion,
      reasoningPolicy:evalConfig.reasoningPolicy,
      candidatePlan:evalConfig.candidatePlan,
      parallelism: evalConfig.parallelism,
    },
  };
}
