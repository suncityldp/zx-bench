// ============================================================
// AI Judge 模块 — 分层路由（GPT5.6 P2-2 ~ P2-6）
// 第一层：本地模型初判
// 第二层：顶级模型争议复核
// 自动升级条件判断
// ============================================================

import { DEFAULT_EVALUATION_TIME_LIMIT_MS } from '../model/timeBudget.js';
import type {
  JudgeInput,
  JudgeResult,
  JudgeVerdict,
  ModelConfig,
  TokenUsage,
  EvalConstraints,
} from '@zxbench/types';
import { callModel } from '../model/caller.js';
import { getJudgeSystemPrompt, buildJudgeUserPrompt, resolveJudgeOutputProtocol, type JudgeOutputProtocol } from './prompts.js';
import { extractCandidateCodeForDiff } from './diff.js';
import { InvalidJudgeQuote, judgeProvenance, judgeConfigurationHash, validateScoreEvidence } from './integrity.js';
import { boundaryGuidance, boundaryNotes } from './instructionBoundary.js';
import {verifiedInstructionChecks,instructionOutputMeasurements} from '../evaluators/reviewedInstructionsV7.js';
import {verifiedRepairChecks} from '../evaluators/reviewedRepair.js';
import {verifiedProjectChecks} from '../evaluators/reviewedProject.js';

export { computeUnifiedDiff, extractCandidateCodeForDiff } from './diff.js';
export type { UnifiedDiffResult, UnifiedDiffOptions } from './diff.js';

export interface JudgeOptions {
  localModel: ModelConfig;
  frontierModel?: ModelConfig;
  escalationThreshold: number;  // 默认 0.85
  /** Shared evaluation cancellation signal; never persisted with the run config. */
  signal?: AbortSignal;
  /** Explicit response-envelope protocol. Scoring rules are independently versioned. */
  outputProtocol?: JudgeOutputProtocol;
  /** Explicit generation constraints, kept separate from visible JSON formatting. */
  constraints?: EvalConstraints;
  /** Optional trace directory override; pass false to suppress disk traces on private holdout tasks. */
  traceDirectory?: string | false;
}

/**
 * Judge 需要等待推理模型完成较长的思考，但不应无限占住整个评测 worker。
 * 供应商可通过模型 defaultParams.timeout 覆盖；未设置时收敛到 5 分钟。
 */
const DEFAULT_JUDGE_TIMEOUT_MS = DEFAULT_EVALUATION_TIME_LIMIT_MS;
const DEFAULT_JUDGE_MAX_TOKENS = 16_000;
const MAX_COMPACT_RETRY_TOKENS = 32_000;

interface JudgeCallOptions {
  compactRetry?: boolean;
  invalidQuoteCheck?: string;
  maxTokens?: number;
  signal?: AbortSignal;
  outputProtocol?: JudgeOutputProtocol;
  constraints?: EvalConstraints;
  traceDirectory?: string | false;
}

/** 判断是否需要升级到顶级模型（GPT5.6 P2-5） */
export function shouldEscalate(
  judgeResult: JudgeResult,
  input: JudgeInput,
  threshold: number,
): boolean {
  // Explicit inability to decide is unresolved at every dimension. Passing
  // tests and a high self-reported confidence do not resolve semantic ambiguity.
  if (judgeResult.verdict === 'ambiguous') return true;
  // 置信度低于阈值
  if (judgeResult.confidence < threshold) return true;

  // A reviewed checklist judges the submitted answer, rather than predicting
  // whether the source contains a bug. Candidate truncation is a candidate
  // delivery fault (not Judge ambiguity) and must remain a measured score.
  if ((input.requirements as unknown as {reviewedRubric?:{scoreMode?:string}})?.reviewedRubric?.scoreMode==='checklist_v1')
    return false;

  // 结构化候选答案中的 verdict（fix/no_bug）与 Judge 评分结论（correct/incorrect）自相矛盾时升级
  const candidateTaskVerdict = input.candidateAnswer?.verdict;
  if (
    input.expectedVerdict
    && (candidateTaskVerdict === 'fix' || candidateTaskVerdict === 'no_bug')
  ) {
    const candidateMatchesExpected = candidateTaskVerdict === input.expectedVerdict;
    if (candidateMatchesExpected && judgeResult.verdict === 'incorrect') return true;
    if (!candidateMatchesExpected && judgeResult.verdict === 'correct') return true;
  }

  // 程序测试通过但 Judge 判定 patch 错误（或反之）
  if (input.runtimeTests) {
    const testsPassed = input.runtimeTests.failed === 0;
    const judgeSaysWrong = judgeResult.patchCorrectness < 0.5;
    if (testsPassed && judgeSaysWrong) return true;
    if (!testsPassed && judgeResult.patchCorrectness > 0.8) return true;
  }

  // 无隐藏测试：仅对真正期望执行测试的代码修复/缺陷修复题触发，不对非代码维度或 no_bug 题误升级
  const expectsRuntimeTests = ['program', 'code_repair', 'bug_finding'].includes(input.dimension ?? '')
    && input.expectedVerdict !== 'no_bug'
    && (Boolean((input.requirements as unknown as Record<string, unknown> | undefined)?.reviewedRepair)
      || input.expectedVerdict === 'fix'
      || Boolean(input.sourceCode));
  if (expectsRuntimeTests && (!input.runtimeTests || input.runtimeTests.passed + input.runtimeTests.failed === 0)) return true;

  return false;
}

/** 解析 Judge 调用温度：
 *  - 推理模型（kimi-k3、deepseek-reasoner 等）只接受 temperature=1，强制 1；
 *  - 否则尊重模型 defaultParams.temperature，缺省 0.1（Judge 需要低温度保证稳定）。 */
function resolveJudgeTemperature(model: ModelConfig): number {
  if (model.reasoningModel) return 1;
  return model.defaultParams?.temperature ?? 0.1;
}

function resolveJudgeMaxTokens(model: ModelConfig, compactRetry: boolean): number {
  const configured = model.defaultParams?.maxTokens;
  const initial = typeof configured === 'number' && Number.isFinite(configured) && configured > 0
    ? Math.floor(configured)
    : DEFAULT_JUDGE_MAX_TOKENS;
  if (!compactRetry || initial >= MAX_COMPACT_RETRY_TOKENS) return initial;
  return Math.min(initial * 2, MAX_COMPACT_RETRY_TOKENS);
}

function judgeRequestParams(model: ModelConfig, options: JudgeCallOptions) {
  const newProtocol = resolveJudgeOutputProtocol(options.outputProtocol) === 'judge_json_unbounded_v1';
  if (newProtocol) {
    const outputLimitPolicy = model.defaultParams?.outputLimitPolicy ?? 'provider-context';
    const maxTokens = options.maxTokens
      ?? (outputLimitPolicy === 'explicit-cap' ? resolveJudgeMaxTokens(model, Boolean(options.compactRetry)) : undefined);
    return {
      ...model.defaultParams,
      outputLimitPolicy,
      ...(maxTokens !== undefined ? { maxTokens } : {}),
      temperature: resolveJudgeTemperature(model),
      timeout: model.defaultParams?.timeout ?? DEFAULT_JUDGE_TIMEOUT_MS,
    };
  }
  return {
    maxTokens: options.maxTokens ?? resolveJudgeMaxTokens(model, Boolean(options.compactRetry)),
    temperature: resolveJudgeTemperature(model),
    timeout: model.defaultParams?.timeout ?? DEFAULT_JUDGE_TIMEOUT_MS,
  };
}

function isRetryableJudgeOutputFailure(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('JUDGE_OUTPUT_TRUNCATED') || message.includes('JUDGE_INVALID_JSON') || message.includes('JUDGE_INVALID_SCHEMA')
    || /timed out|timeout|fetch failed/i.test(message);
}

/**
 * 从 Judge 响应里取出可解析的 JSON 对象（多候选，按可靠性排序）。
 *
 * 2026-09-18 修：原来只用**非贪婪**围栏正则 `/```(?:json)?\s*([\s\S]*?)```/`，
 * 而 Judge 经常把候选输出里的 ``` 引用进自己的 `evidence` 字符串（例如
 * 「满足 c3: 包含用 ```json 标记的请求示例代码块」）—— 非贪婪匹配会在那个
 * **内嵌围栏**处收尾，把 JSON 截成半截 ⇒ JSON.parse 失败 ⇒ 初始 + compact 重试
 * 双双失败 ⇒ JUDGE_FAILED。
 * 实测 09-17 的 5 维 run：2/444 题因此被降级（IF-CN-007 候选含 ```json/```bash、
 * SO-CN-041 候选含 sql/bash/yaml 三个围栏）；同维度、候选不含围栏的 IF-CN-008 正常。
 * 6 次采样里围栏包裹占 3 次、裸 JSON 占 3 次，另有 1 次 reasoning 耗尽预算
 * （finishReason=length，58k 字符推理）—— 后者由既有的截断/重试逻辑处理。
 *
 * 候选顺序：贪婪围栏 → 原文 → 首尾花括号切片。
 * `strictBare`（证据契约 criterion_evidence_v1）刻意只接受裸 JSON 对象 ——
 * 该契约是 fail-closed 的，不允许从围栏或散文里抠。
 */
function parseJudgeJson(content: string, strictBare: boolean, completeEnvelope = false): unknown {
  const text = (content ?? '').trim();
  if (!text) return undefined;
  const candidates: string[] = [];
  if (strictBare) {
    candidates.push(text);
  } else if (completeEnvelope) {
    const fence = text.match(/^```(?:json)?\s*\n([\s\S]*)\n```$/i);
    candidates.push(fence ? fence[1].trim() : text);
  } else {
    // 贪婪：从第一个开围栏吃到**最后一个**闭围栏，这样内嵌的 ``` 不会被当成结尾
    const greedy = text.match(/```(?:json)?\s*([\s\S]*)```/);
    if (greedy) candidates.push(greedy[1].trim());
    candidates.push(text);
    const first = text.indexOf('{');
    const last = text.lastIndexOf('}');
    if (first >= 0 && last > first) candidates.push(text.slice(first, last + 1));
  }
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch { /* 试下一个候选 */ }
  }
  return undefined;
}

function judgePrompts(input: JudgeInput, options: JudgeCallOptions) {
  const verifiedChecks={...verifiedInstructionChecks(input),...verifiedRepairChecks(input),...verifiedProjectChecks(input)};
  const instructionMeasurements=instructionOutputMeasurements(input);
  const userPrompt = buildJudgeUserPrompt(input)+(Object.keys(verifiedChecks).length
    ?'\n### Host-verified public checks\nThese measured checks are authoritative. Judge only the remaining semantic conditions.\n'+JSON.stringify(verifiedChecks):'')
    +(instructionMeasurements?'\n### Measured output structure\n'+JSON.stringify(instructionMeasurements):'');
  const reviewedRubric = Boolean((input.requirements as unknown as Record<string, unknown> | undefined)?.reviewedRubric);
  const rubric = (input.requirements as unknown as { reviewedRubric?: { scoreMode?: string; criteria: { id: string; weight: number; checks?: { id: string; description: string }[] }[] } })?.reviewedRubric;
  const checklist = rubric?.scoreMode === 'checklist_v1';
  if(Object.keys(verifiedChecks).some(id=>!rubric?.criteria.some(c=>c.checks?.some(check=>check.id===id))))throw Error('INSTRUCTION_CHECK_NOT_IN_RUBRIC');
  const systemPrompt = getJudgeSystemPrompt(input.dimension, { compactRetry: options.compactRetry, evidenceContract: input.judgeEvidenceContract === 'criterion_evidence_v1', reviewedRubric, checklist, outputProtocol: options.outputProtocol })
    + (checklist ? boundaryGuidance(input) : '')
    + (options.invalidQuoteCheck ? `\nThe assertion quote for check "${options.invalidQuoteCheck}" failed verbatim validation. Re-evaluate that check against Raw Model Output. For an assertion copy a short, contiguous substring exactly, including punctuation and whitespace. Do not paraphrase, splice text or insert ellipses. Use omission without a quote only for a genuinely missing requirement. Apply the same scoring criteria.` : '');
  return { systemPrompt, userPrompt, verifiedChecks, rubric, checklist };
}

async function callJudgeModel(
  model: ModelConfig,
  input: JudgeInput,
  options: JudgeCallOptions,
  prompts: ReturnType<typeof judgePrompts>,
): Promise<JudgeResult> {
  const {systemPrompt,userPrompt,verifiedChecks,rubric,checklist}=prompts;
  const startTime = Date.now();
  const params = judgeRequestParams(model, options);
  const newProtocol = resolveJudgeOutputProtocol(options.outputProtocol) === 'judge_json_unbounded_v1';
  const configurationHash = newProtocol || checklist ? judgeConfigurationHash(model, params, options.constraints, options.outputProtocol) : undefined;

  const response = await callModel({
    config: model,
    // Judge 使用 SSE。腾讯等推理端点在非流式模式下会在完整推理结束前一直
    // 不返回响应头，恰好撞上 Node/Undici 的 300 秒 headers timeout，表现为
    // `fetch failed`。流式响应先建立连接并持续输出，仍由下面的总超时和 caller
    // 的空闲超时保护，避免静默挂起。
    stream: true,
    params,
    systemPrompt,
    userPrompt,
    signal: options.signal,
    constraints: options.constraints,
    traceDirectory: options.traceDirectory,
  });

  try {
  const latencyMs = Date.now() - startTime;
  const wasTruncated = response.finishReason === 'length';
  if (wasTruncated) {
    throw new Error('JUDGE_OUTPUT_TRUNCATED: Judge generation reached max_tokens; no score accepted');
  }
  if ((newProtocol || checklist) && response.finishReason !== 'stop') {
    throw new Error(`JUDGE_OUTPUT_INCOMPLETE: finishReason=${response.finishReason}; no score accepted`);
  }

  // Parse only complete JSON candidates.
  let parsed: Record<string, unknown>;
  const parsedCandidate = parseJudgeJson(response.content, Boolean(input.judgeEvidenceContract) || newProtocol, checklist);
  if (parsedCandidate !== undefined) {
    parsed = parsedCandidate as Record<string, unknown>;
  } else if (input.judgeEvidenceContract || newProtocol) {
    throw new Error(input.judgeEvidenceContract ? 'JUDGE_INVALID_JSON: shadow evidence contract requires a complete bare JSON object' : 'JUDGE_INVALID_JSON: output protocol requires a complete bare JSON object');
  } else {
    throw new Error('JUDGE_INVALID_JSON: complete JSON required; truncated judgments are not repaired');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('JUDGE_INVALID_SCHEMA: judgment must be an object');

  if (checklist) {
    const checks = parsed.check_results as Record<string, unknown> | undefined;
    const ids = rubric!.criteria.flatMap(c => c.checks!.map(check => check.id));
    if (!checks || typeof checks !== 'object' || Array.isArray(checks) || ids.some(id => typeof checks[id] !== 'boolean')
      || typeof parsed.critical_error !== 'boolean' || typeof parsed.needs_escalation !== 'boolean'
      || !Array.isArray(parsed.evidence) || parsed.evidence.some(x => typeof x !== 'string')
      || !Array.isArray(parsed.notes) || parsed.notes.some(x => typeof x !== 'string')) {
      throw new Error('JUDGE_INVALID_SCHEMA: complete boolean checklist and evidence envelope required');
    }
    parsed.check_results = Object.fromEntries(ids.map(id => [id, checks[id]]));
    for(const [id,fact]of Object.entries(verifiedChecks)){
      (parsed.check_results as Record<string,boolean>)[id]=fact.passed;
      if(parsed.score_evidence&&typeof parsed.score_evidence==='object')delete (parsed.score_evidence as Record<string,unknown>)[id];
    }
    const measuredChecks=parsed.check_results as Record<string,boolean>;
    parsed.rubric_scores = Object.fromEntries(rubric!.criteria.map(c => [c.id, c.checks!.filter(check => measuredChecks[check.id] === true).length / c.checks!.length]));
    parsed.factuality = Number(rubric!.criteria.reduce((sum, c) => sum + c.weight * (parsed.rubric_scores as Record<string, number>)[c.id], 0).toFixed(12));
  }
  const requiredScores = checklist || input.dimension === 'hallucination_resistance'
    ? ['factuality', 'confidence']
    : input.dimension === 'reasoning_math' ? ['math_correctness', 'reasoning_validity', 'task_completeness', 'confidence']
    : ['bug_detection', 'root_cause', 'patch_correctness', 'patch_completeness', 'scope_discipline', 'output_completeness', 'confidence'];
  if ((newProtocol && typeof parsed?.verdict !== 'string') || !['correct', 'incorrect', 'partial', 'ambiguous'].includes(String(parsed?.verdict)) ||
      requiredScores.some(key => typeof parsed?.[key] !== 'number' || !Number.isFinite(parsed[key]) || Number(parsed[key]) < 0 || Number(parsed[key]) > 1)) {
    throw new Error('JUDGE_INVALID_SCHEMA: missing or invalid verdict/score fields; no score accepted');
  }

  if (newProtocol && (typeof parsed.needs_escalation !== 'boolean' ||
      !Array.isArray(parsed.evidence) || parsed.evidence.some(x => typeof x !== 'string') ||
      !Array.isArray(parsed.notes) || parsed.notes.some(x => typeof x !== 'string'))) {
    throw new Error('JUDGE_INVALID_SCHEMA: new protocol requires needs_escalation and complete evidence/notes arrays');
  }
  if (rubric) {
    const rubricScores = parsed.rubric_scores as Record<string, number> | undefined;
    if (newProtocol && (!rubricScores || typeof rubricScores !== 'object' || Array.isArray(rubricScores) ||
        Object.keys(rubricScores).some(id => !rubric.criteria.some(c => c.id === id)))) {
      throw new Error('JUDGE_INVALID_SCHEMA: rubric_scores must be an object covering exactly the rubric criteria');
    }
    if (typeof parsed.critical_error !== 'boolean' || !parsed.rubric_scores ||
        rubric.criteria.some(c => typeof rubricScores![c.id] !== 'number' || !Number.isFinite(rubricScores![c.id]) || rubricScores![c.id] < 0 || rubricScores![c.id] > 1)) {
      throw new Error('JUDGE_INVALID_SCHEMA: reviewed rubric requires every criterion and critical_error');
    }
    parsed.factuality = parsed.critical_error ? 0 : Number(rubric.criteria.reduce((sum,c) => sum + c.weight * rubricScores![c.id], 0).toFixed(12));
    if (parsed.verdict !== 'ambiguous') {
      parsed.verdict = parsed.factuality === 0 ? 'incorrect' : Number(parsed.factuality) >= 1 - 1e-9 ? 'correct' : 'partial';
    }
    parsed.evidence = [...(Array.isArray(parsed.evidence) ? parsed.evidence : []), `RUBRIC_SCORES:${JSON.stringify(parsed.rubric_scores)}; critical=${parsed.critical_error}`];
  }
  const scoreEvidence = validateScoreEvidence(input, parsed, Object.keys(verifiedChecks));
  const instructionContract=(input.requirements as unknown as {reviewedInstruction?:{version:string}})?.reviewedInstruction?.version==='instruction-evidence-v7';
  const repairContract=(input.requirements as unknown as {reviewedRepair?:{version:string}})?.reviewedRepair?.version==='repair-execution-evidence-v1';
  const projectContract=(input.requirements as unknown as {reviewedProject?:{version:string}})?.reviewedProject?.version==='project-execution-semantic-v1';
  if(instructionContract||repairContract||projectContract){
    if(parsed.critical_error===true&&(instructionContract||projectContract||input.questionId!=='PR-ELITE-006'))throw Error('JUDGE_INVALID_SCHEMA: this contract scores each requirement without a whole-answer veto');
    const checks=parsed.check_results as Record<string,boolean>;
    for(const [id,fact]of Object.entries(verifiedChecks)){checks[id]=fact.passed;if(scoreEvidence)delete scoreEvidence[id];}
    parsed.rubric_scores=Object.fromEntries(rubric!.criteria.map(c=>[c.id,c.checks!.filter(check=>checks[check.id]).length/c.checks!.length]));
    parsed.factuality=parsed.critical_error?0:Number(rubric!.criteria.reduce((sum,c)=>sum+c.weight*(parsed.rubric_scores as Record<string,number>)[c.id],0).toFixed(12));
    if(parsed.verdict!=='ambiguous')parsed.verdict=parsed.factuality===0?'incorrect':Number(parsed.factuality)>=1-1e-9?'correct':'partial';
    parsed.evidence=[...(parsed.evidence as string[]).filter(line=>!line.startsWith('RUBRIC_SCORES:')),
      'VERIFIED_PUBLIC_CHECKS:'+JSON.stringify(verifiedChecks),'RUBRIC_SCORES:'+JSON.stringify(parsed.rubric_scores)+'; critical='+parsed.critical_error];
  }
  if (input.dimension === 'reasoning_math') {
    // Stable storage mapping: 55% mathematical correctness, 25% reasoning, 20% completeness.
    parsed.bug_detection = parsed.patch_correctness = parsed.math_correctness;
    parsed.root_cause = parsed.reasoning_validity;
    parsed.patch_completeness = parsed.scope_discipline = parsed.output_completeness = parsed.task_completeness;
  }
  return {
    provenance: [judgeProvenance(input, systemPrompt, userPrompt, response.content, model.name, options.outputProtocol, configurationHash)],
    scoringPolicy: checklist ? 'reviewed-checklist-v1' : input.dimension === 'reasoning_math' ? 'math-v1' : 'six-axis-v2',
    rubricScores: rubric ? { ...(parsed.rubric_scores as Record<string, number>) } : undefined,
    rubricChecks: checklist ? { ...(parsed.check_results as Record<string, boolean>) } : undefined,
    verifiedChecklistChecks:instructionContract||repairContract||projectContract?verifiedChecks:undefined,
    verifiedRubricCriteria:projectContract?Object.fromEntries(rubric!.criteria.filter(c=>c.checks!.every(check=>verifiedChecks[check.id])).map(c=>[c.id,{
      passed:c.checks!.every(check=>verifiedChecks[check.id].passed),
      detail:c.checks!.map(check=>verifiedChecks[check.id].detail).join(' '),
      source:c.checks!.every(check=>(verifiedChecks[check.id] as {source?:string}).source==='verified')?'verified' as const:'rule' as const,
    }])):undefined,
    scoreEvidence,
    judgeModel: model.name,
    verdict: (parsed.verdict as JudgeVerdict) || 'ambiguous',
    bugDetection: toScore(parsed.bug_detection),
    rootCause: toScore(parsed.root_cause),
    patchCorrectness: toScore(parsed.patch_correctness),
    patchCompleteness: toScore(parsed.patch_completeness),
    scopeDiscipline: toScore(parsed.scope_discipline),
    outputCompleteness: toScore(parsed.output_completeness),
    factuality: typeof parsed.factuality === 'number' ? toScore(parsed.factuality) : undefined,
    confidence: toScore(parsed.confidence),
    needsEscalation: Boolean(parsed.needs_escalation),
    evidence: Array.isArray(parsed.evidence) ? parsed.evidence.map(String) : [],
    notes: [...(Array.isArray(parsed.notes) ? parsed.notes.map(String) : []), ...boundaryNotes(input, verifiedChecks)],
    latencyMs,
    tokenUsage: response.usage,
  };
  } catch (error) {
    if ((newProtocol || checklist) && error instanceof Error) Object.assign(error, { judgeFailureProvenance: judgeProvenance(input, systemPrompt, userPrompt, response.content, model.name, options.outputProtocol, configurationHash) });
    throw error;
  }
}

/**
 * A malformed or truncated Judge response is a scoring-infrastructure failure,
 * not candidate-model evidence. Retry it once with a larger budget and an even
 * stricter compact-JSON instruction. Persistent failures are left for the
 * existing human-triggered Judge-only recovery workflow.
 */
async function callJudgeModelWithCompactRetry(model: ModelConfig, input: JudgeInput, options: Pick<JudgeOptions, 'signal' | 'outputProtocol' | 'constraints' | 'traceDirectory'>, stage: 'local' | 'frontier' = 'local'): Promise<JudgeResult> {
  const checklist = (input.requirements as unknown as { reviewedRubric?: { scoreMode?: string } })?.reviewedRubric?.scoreMode === 'checklist_v1';
  const retainAttempts = resolveJudgeOutputProtocol(options.outputProtocol) === 'judge_json_unbounded_v1' || checklist;
  const attempts: NonNullable<JudgeResult['attempts']> = [];
  const attach = (error: unknown) => { if (retainAttempts && error instanceof Error) Object.assign(error, { judgeAttempts: [...attempts] }); return error; };
  const perform = async (compactRetry: boolean, invalidQuoteCheck?: string) => {
    const current = { ...options, compactRetry, invalidQuoteCheck };
    const prompts = judgePrompts(input, current);
    try {
      const result = await callJudgeModel(model, input, current, prompts);
      if (retainAttempts) {
        attempts.push({ ...result.provenance![0], outcome: 'accepted', phase: 'response', stage, attemptIndex: attempts.length + 1 });
        result.attempts = [...attempts];
      }
      return result;
    } catch (error) {
      if (retainAttempts) {
        const failure = (error as { judgeFailureProvenance?: NonNullable<JudgeResult['provenance']>[number] })?.judgeFailureProvenance;
        const { responseHash: unused, ...transport } = judgeProvenance(input, prompts.systemPrompt, prompts.userPrompt, '', model.name, options.outputProtocol, judgeConfigurationHash(model, judgeRequestParams(model, current), options.constraints, options.outputProtocol));
        void unused;
        attempts.push({ ...(failure ?? transport), outcome: 'rejected', phase: failure ? 'response' : 'transport', stage, attemptIndex: attempts.length + 1, errorCode: (error instanceof Error ? error.message : String(error)).split(':')[0] });
      }
      throw attach(error);
    }
  };
  try {
    return await perform(false);
  } catch (initialError) {
    if (options.signal?.aborted) throw initialError;
    if (!isRetryableJudgeOutputFailure(initialError) && !(checklist && initialError instanceof Error && initialError.message.startsWith('JUDGE_EVIDENCE_INVALID'))) throw initialError;
    try {
      const invalidQuoteCheck = checklist && initialError instanceof InvalidJudgeQuote && /^[\w.-]+$/.test(initialError.checkId)
        ? initialError.checkId
        : undefined;
      return await perform(true, invalidQuoteCheck);
    } catch (retryError) {
      const initialMessage = initialError instanceof Error ? initialError.message : String(initialError);
      const retryMessage = retryError instanceof Error ? retryError.message : String(retryError);
      throw attach(new Error(`JUDGE_COMPACT_RETRY_FAILED: initial=${initialMessage}; retry=${retryMessage}`));
    }
  }
}

function toScore(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : 0;
}

/** 合并两个 Judge 结果 */
function mergeDecisions(local: JudgeResult, frontier: JudgeResult, reviewedRubric = false): JudgeResult {
  // 决策优先级：编译结果 > 隐藏测试 > 结构化 verdict > AI Judge 解释
  // 顶级模型权重更高
  return {
    provenance: [...(local.provenance ?? []), ...(frontier.provenance ?? [])],
    ...((local.attempts || frontier.attempts) ? { attempts: [...(local.attempts ?? []), ...(frontier.attempts ?? [])] } : {}),
    rubricScores: reviewedRubric ? frontier.rubricScores : undefined,
    rubricChecks: reviewedRubric ? frontier.rubricChecks : undefined,
    verifiedChecklistChecks:reviewedRubric?frontier.verifiedChecklistChecks:undefined,
    verifiedRubricCriteria:reviewedRubric?frontier.verifiedRubricCriteria:undefined,
    scoreEvidence: reviewedRubric ? frontier.scoreEvidence : undefined,
    scoringPolicy: frontier.scoringPolicy,
    judgeModel: `${local.judgeModel}+${frontier.judgeModel}`,
    verdict: frontier.verdict,  // 以顶级模型为准
    bugDetection: local.bugDetection * 0.3 + frontier.bugDetection * 0.7,
    rootCause: local.rootCause * 0.3 + frontier.rootCause * 0.7,
    patchCorrectness: local.patchCorrectness * 0.3 + frontier.patchCorrectness * 0.7,
    patchCompleteness: local.patchCompleteness * 0.3 + frontier.patchCompleteness * 0.7,
    scopeDiscipline: local.scopeDiscipline * 0.3 + frontier.scopeDiscipline * 0.7,
    outputCompleteness: local.outputCompleteness * 0.3 + frontier.outputCompleteness * 0.7,
    factuality: reviewedRubric ? frontier.factuality : (local.factuality != null && frontier.factuality != null)
      ? local.factuality * 0.3 + frontier.factuality * 0.7
      : (frontier.factuality ?? local.factuality),
    confidence: local.verdict === frontier.verdict ? Math.min(local.confidence, frontier.confidence) : Math.min(.5, local.confidence, frontier.confidence),
    needsEscalation: false,
    evidence: [...local.evidence, ...frontier.evidence],
    notes: [...local.notes, ...frontier.notes, 'Escalated to frontier judge'],
    latencyMs: local.latencyMs + frontier.latencyMs,
    tokenUsage: mergeTokenUsage(local.tokenUsage, frontier.tokenUsage),
  };
}

function mergeTokenUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    totalTokens: a.totalTokens + b.totalTokens,
  };
}

/** 执行分层 Judge 流程 */
export async function runTieredJudge(
  input: JudgeInput,
  options: JudgeOptions,
): Promise<{ localJudge: JudgeResult; frontierJudge?: JudgeResult; finalJudge: JudgeResult; escalated: boolean }> {
  if (resolveJudgeOutputProtocol(options.outputProtocol) === 'judge_json_unbounded_v1'
    && (input.requirements as unknown as { reviewedRubric?: unknown })?.reviewedRubric) {
    input = { ...input, judgeEvidenceContract: 'criterion_evidence_v1' };
  }
  // 第一层：本地模型初判
  const localJudge = await callJudgeModelWithCompactRetry(options.localModel, input, options);

  // 判断是否需要升级
  const needsEscalation = localJudge.needsEscalation
    || shouldEscalate(localJudge, input, options.escalationThreshold);

  if (needsEscalation && options.frontierModel) {
    // 第二层：顶级模型争议复核
    let frontierJudge: JudgeResult;
    try {
      frontierJudge = await callJudgeModelWithCompactRetry(options.frontierModel, input, options, 'frontier');
    } catch (error) {
      if (localJudge.attempts && error instanceof Error) Object.assign(error, { judgeAttempts: [...localJudge.attempts, ...((error as { judgeAttempts?: JudgeResult['attempts'] }).judgeAttempts ?? [])] });
      throw error;
    }
    const finalJudge = mergeDecisions(localJudge, frontierJudge, Boolean((input.requirements as unknown as Record<string, unknown> | undefined)?.reviewedRubric));
    finalJudge.needsEscalation = frontierJudge.needsEscalation
      || shouldEscalate(frontierJudge, input, options.escalationThreshold);
    return { localJudge, frontierJudge, finalJudge, escalated: true };
  }

  // Keep the raw local judgment untouched. No configured reviewer is not a
  // completed review; downstream measurement must retain this pending state.
  const finalJudge = needsEscalation ? { ...localJudge, needsEscalation: true,
    notes: [...localJudge.notes, 'JUDGE_REVIEW_PENDING: escalation requested but no frontier judge configured'] } : localJudge;
  return { localJudge, finalJudge, escalated: false };
}

/** 计算 Judge 综合分（与 orchestrator / rescore 共用，避免重复加权逻辑） */
export function computeJudgeScore(j: JudgeResult): number {
  if (j.scoringPolicy === 'reviewed-checklist-v1') return Math.round(j.factuality! * 100);
  if (j.scoringPolicy === 'six-axis-v2') {
    return Math.round(j.bugDetection * 20 + j.rootCause * 20 + j.patchCorrectness * 30
      + j.patchCompleteness * 10 + j.scopeDiscipline * 10 + j.outputCompleteness * 10);
  }
  return Math.round(
    j.bugDetection * 25 +
    j.rootCause * 25 +
    j.patchCorrectness * 30 +
    j.scopeDiscipline * 10 +
    j.outputCompleteness * 10,
  );
}

/**
 * 集成判分（P0）：对同一候选输出重复调用分层 Judge K 次，对各连续子分取均值，
 * 降低评分器随机性带来的方差（K 次平均使评分器噪声分量 ÷√K）。
 * 仅对「同一候选输出」重复判分（候选模型只调用一次），不引入额外候选方差。
 *
 * 返回聚合后的 finalJudge，以及每次运行的 finalJudge 列表（供方差分析 /
 * 写回 judgeScoreHistory）。runs 为空时退化为单次 runTieredJudge。
 */
export async function runJudgeEnsemble(
  input: JudgeInput,
  options: JudgeOptions,
  K = 3,
): Promise<{
  localJudge: JudgeResult;
  frontierJudge?: JudgeResult;
  finalJudge: JudgeResult;
  escalated: boolean;
  runs: JudgeResult[];
  /** K 轮集成中失败轮的诊断。只要至少一轮成功，保留成功评分。 */
  failures: string[];
}> {
  const n = Math.max(1, Math.floor(K));
  const runs: JudgeResult[] = [];
  let localJudge: JudgeResult | undefined;
  let frontierJudge: JudgeResult | undefined;
  let escalated = false;
  const failures: string[] = [];
  const attemptHistory: NonNullable<JudgeResult['attempts']> = [];

  for (let i = 0; i < n; i++) {
    try {
      const r = await runTieredJudge(input, options);
      runs.push(r.finalJudge);
      attemptHistory.push(...(r.finalJudge.attempts ?? []).map(a => ({ ...a, ensembleMember: i + 1 })));
      if (!localJudge) localJudge = r.localJudge;
      if (r.frontierJudge) frontierJudge = r.frontierJudge;
      if (r.escalated) escalated = true;
    } catch (err) {
      if (options.signal?.aborted) {
        if (err instanceof Error && (attemptHistory.length || (err as { judgeAttempts?: JudgeResult['attempts'] }).judgeAttempts?.length)) Object.assign(err, { judgeAttempts: [...attemptHistory,
          ...((err as { judgeAttempts?: JudgeResult['attempts'] }).judgeAttempts ?? []).map(a => ({ ...a, ensembleMember: i + 1 }))] });
        throw err;
      }
      // 不能让第 2/3 轮短暂网络故障抹掉已完成的评分；全部失败时仍向上抛，
      // 由 orchestrator 走原有的确定性评分降级路径。
      failures.push(err instanceof Error ? err.message : String(err));
      attemptHistory.push(...((err as { judgeAttempts?: NonNullable<JudgeResult['attempts']> })?.judgeAttempts ?? []).map(a => ({ ...a, ensembleMember: i + 1 })));
    }
  }

  if (runs.length === 0 || !localJudge) {
    const error = new Error(`All ${n} judge ensemble runs failed: ${failures.join(' | ') || 'unknown error'}`);
    if (attemptHistory.length) Object.assign(error, { judgeAttempts: attemptHistory });
    throw error;
  }

  const avgNum = (sel: (j: JudgeResult) => number): number =>
    runs.reduce((a, j) => a + sel(j), 0) / runs.length;

  const verdictCounts = new Map<JudgeVerdict, number>();
  for (const run of runs) verdictCounts.set(run.verdict, (verdictCounts.get(run.verdict) ?? 0) + 1);
  const majority = [...verdictCounts].find(([, count]) => count > runs.length / 2)?.[0] ?? 'ambiguous';
  const rubricIds = [...new Set(runs.flatMap(run => Object.keys(run.rubricScores ?? {})))];
  const checkIds = [...new Set(runs.flatMap(run => Object.keys(run.rubricChecks ?? {})))];
  const checkRuns = runs.filter(run => run.rubricChecks != null);
  const aggregatedChecks = checkIds.length
    ? Object.fromEntries(checkIds.map(id => {
        const trueCount = checkRuns.filter(run => run.rubricChecks?.[id] === true).length;
        return [id, trueCount > checkRuns.length / 2];
      }))
    : undefined;
  const orderedForEvidence = [
    ...runs.filter(run => run.verdict === majority),
    ...runs.filter(run => run.verdict !== majority),
  ];
  const aggregatedScoreEvidence: JudgeResult['scoreEvidence'] = (() => {
    if (runs.length === 1) return runs[0].scoreEvidence;
    if (!runs.some(run => run.scoreEvidence != null)) return undefined;
    const merged: NonNullable<JudgeResult['scoreEvidence']> = {};
    for (const run of orderedForEvidence) {
      if (!run.scoreEvidence) continue;
      for (const [id, ev] of Object.entries(run.scoreEvidence)) {
        if (!merged[id]) merged[id] = ev;
      }
    }
    return merged;
  })();
  const averaged: JudgeResult = {
    ...runs[0],
    provenance: runs.flatMap(j => j.provenance ?? []),
    ...(attemptHistory.length ? { attempts: attemptHistory } : {}),
    // Preserve each invocation's evidence alongside averaged criterion scores.
    verdict: majority,
    rubricScores: rubricIds.length ? Object.fromEntries(rubricIds.map(id =>
      [id, avgNum(run => run.rubricScores?.[id] ?? 0)])) : undefined,
    rubricChecks: aggregatedChecks,
    ensembleDecisions: runs.map(run => ({ verdict: run.verdict, rubricScores: run.rubricScores,
      rubricChecks: run.rubricChecks,
      scoreEvidence: run.scoreEvidence, evidence: run.evidence })),
    scoreEvidence: aggregatedScoreEvidence,
    bugDetection: avgNum((j) => j.bugDetection),
    rootCause: avgNum((j) => j.rootCause),
    patchCorrectness: avgNum((j) => j.patchCorrectness),
    patchCompleteness: avgNum((j) => j.patchCompleteness),
    scopeDiscipline: avgNum((j) => j.scopeDiscipline),
    outputCompleteness: avgNum((j) => j.outputCompleteness),
    factuality: runs[0].factuality != null ? avgNum((j) => j.factuality ?? 0) : undefined,
    confidence: avgNum((j) => j.confidence),
    // Repeated opinions cannot erase an unresolved run or become independent gold.
    needsEscalation: majority === 'ambiguous' || runs.some(j => j.needsEscalation || j.verdict === 'ambiguous'),
    evidence: runs.flatMap((j) => j.evidence),
    notes: runs.flatMap((j) => j.notes),
  };

  return {
    localJudge: localJudge!,
    frontierJudge,
    finalJudge: averaged,
    escalated,
    runs,
    failures,
  };
}
