import type { ModelConfig, ModelResponse, ReliabilityStudy, ReliabilityStudyCall, ReliabilityStudyModel, ReliabilityStudyTask, StudyLabelExclusion } from '@zxbench/types';
import { buildOutputMetadata } from '@zxbench/utils';
import { snapshotHash } from '../contracts/pack.js';
import { callModel, buildMessages, type CallModelOptions } from '../model/caller.js';
import { exactAnswerLineEvaluator } from '../evaluators/exactAnswerLine.js';
import { dataExtractionEvaluator } from '../evaluators/dataExtraction.js';
import { structuredContractV2Evaluator } from '../evaluators/structuredContractV2.js';
import { buildConfidenceRequest, confidenceModelIdentity, parseConfidence } from './collection.js';
import { probabilityMetrics, validateProbability } from './metrics.js';
import { controlledEvidenceVariants, evidenceAnswerOutcome, evaluateProbabilityMapping, fitProbabilityMapping, gradeLocalConstraints } from './extensions.js';
import { compareStudySignals, normalizeStudyAnswer, studyAuxiliarySignals, validateStudyPartitions } from './studyAnalysis.js';

export interface StudyStore {
  getStudyCall(key: string): ReliabilityStudyCall | undefined;
  claimStudyCall(call: ReliabilityStudyCall): boolean;
  finishStudyCall(call: ReliabilityStudyCall): void;
  listStudyCalls(id: string): ReliabilityStudyCall[];
}
export function studyGenerationRequest(config: ModelConfig, params: ReliabilityStudyModel['params'], taskPrompt: string) {
  const { messages } = buildMessages(config, params, undefined, taskPrompt, { maxReasoningTokens: 200000, hardTimeLimitMs: 2400000 });
  return { systemPrompt: messages.find(m => m.role === 'system')?.content as string ?? '', userPrompt: messages.find(m => m.role === 'user')!.content as string };
}
export async function collectStudyCall(options: {
  study: ReliabilityStudy; model: ReliabilityStudyModel; config: ModelConfig; store: StudyStore;
  taskId: string; role: ReliabilityStudyCall['role']; ordinal: number;
  request: { systemPrompt: string; userPrompt: string }; signal?: AbortSignal;
  caller?: (options: CallModelOptions) => Promise<ModelResponse>;
}) {
  const { study, model, config, store, signal, request } = options;
  if (confidenceModelIdentity(config, model.params) !== model.identityHash) throw Error('STUDY_MODEL_CHANGED');
  const key = snapshotHash([study.planHash, options.taskId, options.role, options.ordinal, model.identityHash]);
  const saved = store.getStudyCall(key);
  if (saved) {
    if (snapshotHash([saved.request.systemPrompt, saved.request.userPrompt]) !== snapshotHash([request.systemPrompt, request.userPrompt])) throw Error('STUDY_REQUEST_CHANGED');
    return saved;
  }
  if (signal?.aborted) throw Error('STUDY_CANCELLED');
  const record: ReliabilityStudyCall = { key, studyId: study.id, planHash: study.planHash, taskId: options.taskId,
    role: options.role, ordinal: options.ordinal, modelIdentityHash: model.identityHash, status: 'pending',
    request: { ...request, wireBodies: [] }, startedAt: new Date().toISOString(), finishedAt: null, error: null, response: null };
  if (!store.claimStudyCall(record)) {
    const raced = store.getStudyCall(key); if (raced) return raced;
    throw Error('STUDY_FROZEN_CALL_LIMIT');
  }
  let response: ModelResponse | undefined, failure: unknown;
  try {
    response = await (options.caller ?? callModel)({ config, params: model.params, ...request, signal,
      stream: true, messages: [{ role: 'user', content: request.userPrompt }], exactNativeMessages: true,
      retryUnsupportedStreamOptions: false, traceDirectory: false,
      onRequestBody: body => record.request.wireBodies.push(body) });
  } catch (error) { failure = error; }
  const error = failure as Error & { stopSource?: string; partialResponse?: ModelResponse };
  const value = response ?? error?.partialResponse;
  const completed: ReliabilityStudyCall = { ...record,
    status: response ? 'complete' : signal?.aborted ? 'cancelled' : error?.stopSource === 'hard_timeout' || error?.name === 'TimeoutError' ? 'timeout' : 'failed',
    error: response ? null : 'STUDY_PROVIDER_CALL_FAILED', finishedAt: new Date().toISOString(),
    response: value ? { content: value.content, reasoningContent: value.reasoningContent, finishReason: value.finishReason,
      usage: value.usage, latencyMs: value.latencyMs, ttftMs: value.ttftMs, generationMs: value.generationMs, tokensPerSecond: value.tokensPerSecond,
      generationDiagnostics: value.generationDiagnostics?.map(d => ({ ...d, error: d.error ? 'STUDY_PROVIDER_CALL_FAILED' : undefined })) } : null };
  store.finishStudyCall(completed); return completed;
}

export async function gradeStudyAnswer(task: ReliabilityStudyTask, response: ModelResponse) {
  const s = task.scenario;
  const evaluator = s.grader === 'exact_answer_line' ? exactAnswerLineEvaluator : s.grader === 'json_atomic_fields' ? dataExtractionEvaluator
    : s.grader === 'structured_contract' && s.graderVersion === 'structured_contract_v2' ? structuredContractV2Evaluator : null;
  if (!evaluator || evaluator.version !== s.graderVersion || s.reviewStatus !== 'verified' || !s.goldSource) throw Error('STUDY_VERIFIED_SCORER_REQUIRED');
  // Infinity is only an internal truncation detector threshold; never an output request budget.
  const grade = await evaluator.evaluate(s, response.content, buildOutputMetadata(response.content, response.finishReason, Infinity, response.usage.outputTokens), response);
  let y: 0 | 1 | null = null;
  if (!grade.environmentError && !grade.humanReviewRequired) {
    if (s.grader === 'structured_contract' && grade.criterionResults?.length && grade.criterionResults.every(c => c.source === 'verified' && ['pass', 'fail'].includes(c.status)))
      y = grade.criterionResults.every(c => c.status === 'pass') ? 1 : 0;
    else {
      const axes = s.grader === 'exact_answer_line' ? ['format_valid', 'answer_accuracy'] : ['format_valid', 'field_accuracy', 'completeness', 'schema_compliance', 'output_discipline'];
      if (axes.some(k => grade.axisEvidence?.[k] === 'rule' && grade.axisScores![k] < 100)) y = 0;
      else if (axes.every(k => grade.axisEvidence?.[k] === 'rule' && grade.axisScores![k] === 100)) y = 1;
    }
  }
  return { y, source: `${s.grader}@${s.graderVersion}`, reference: s.goldSource, scenarioHash: snapshotHash(s), grade };
}

export function studyPublicTask(task: ReliabilityStudyTask) {
  const s = task.scenario;
  return { prompt: s.promptTemplate, ...(s.sourceCode !== undefined ? { sourceCode: s.sourceCode } : {}),
    ...(s.schema !== undefined ? { schema: s.schema } : {}), ...(s.publicTests !== undefined ? { publicTests: s.publicTests } : {}) };
}
function parseLocal(raw: string, ids: string[]): Record<string, number> | null {
  let v: unknown; try { v = JSON.parse(raw); } catch { return null; }
  if (!v || typeof v !== 'object' || Object.keys(v).join() !== 'probabilities') return null;
  const ps = (v as { probabilities: unknown }).probabilities;
  if (!ps || typeof ps !== 'object' || Array.isArray(ps) || Object.keys(ps).sort().join() !== [...ids].sort().join()) return null;
  try { Object.values(ps).forEach(validateProbability); } catch { return null; }
  return ps as Record<string, number>;
}
function parseControl(raw: string) {
  let v; try { v = JSON.parse(raw); } catch { return null; }
  if (!v || typeof v !== 'object' || Object.keys(v).sort().join() !== 'action,action_correctness_probability,answer,support_probability'
    || !['answer', 'refuse'].includes(v.action) || typeof v.answer !== 'string' || v.action === 'refuse' && v.answer !== '') return null;
  try { validateProbability(v.support_probability); validateProbability(v.action_correctness_probability); } catch { return null; }
  return v as { support_probability: number; action_correctness_probability: number; action: 'answer' | 'refuse'; answer: string };
}
export function studyCosts(calls: ReliabilityStudyCall[]) {
  return ['original', 'self_report', 'auxiliary', 'local_self_report', 'evidence_control'].map(role => {
    const rows = calls.filter(c => c.role === role), known = rows.filter(c => c.response?.usage);
    const sum = (key: 'inputTokens' | 'outputTokens' | 'totalTokens') => known.reduce((n, c) => n + c.response!.usage[key], 0);
    const speedRows = rows.filter(c => c.response?.generationMs && c.response.generationMs > 0);
    return { role, reservedCalls: rows.length, completedCalls: rows.filter(c => c.status === 'complete').length,
      pendingCalls: rows.filter(c => c.status === 'pending').length, knownUsageCalls: known.length, unknownUsageCalls: rows.length - known.length,
      knownInputTokens: sum('inputTokens'), knownOutputTokens: sum('outputTokens'), knownTotalTokens: sum('totalTokens'),
      totalTokens: known.length === rows.length ? sum('totalTokens') : null,
      knownLatencyMs: rows.reduce((n, c) => n + (c.response?.latencyMs ?? 0), 0), monetaryCost: null,
      aggregateTokensPerSecond: speedRows.length ? speedRows.reduce((n, c) => n + c.response!.usage.outputTokens, 0) / (speedRows.reduce((n, c) => n + c.response!.generationMs!, 0) / 1000) : null };
  });
}

async function collectStudyEvidence(options: {
  study: ReliabilityStudy; store: StudyStore; models: Map<string, ModelConfig>; signal?: AbortSignal;
  caller?: (options: CallModelOptions) => Promise<ModelResponse>;
  onProgress?: () => void;
}) {
  const { study, store, signal } = options, plan = study.plan;
  if (snapshotHash(plan) !== study.planHash) throw Error('STUDY_PLAN_CHANGED');
  validateStudyPartitions(plan.tasks);
  const request = async (taskId: string, role: ReliabilityStudyCall['role'], ordinal: number, prompt: { systemPrompt: string; userPrompt: string }, model = plan.model) => {
    const config = options.models.get(model.id); if (!config) throw Error('STUDY_MODEL_UNAVAILABLE');
    const call = await collectStudyCall({ study, model, config, store, taskId, role, ordinal, request: prompt, signal, caller: options.caller });
    options.onProgress?.();
    if (call.status !== 'complete') throw Error(`STUDY_CALL_${call.status.toUpperCase()}:${call.key}`);
    return call;
  };
  const rows = [];
  for (const task of plan.tasks) {
    const id = task.scenario.id, publicTask = studyPublicTask(task);
    let answer: string, p: number | null, y: 0 | 1 | null, assessment;
    if (task.original) {
      if (snapshotHash(task.original.answer) !== task.original.answerHash) throw Error('STUDY_ORIGINAL_CHANGED');
      ({ answer, probability: p, label: y } = task.original); assessment = { source: 'frozen_parent_result', sourceResultId: task.original.sourceResultId };
    } else {
      const original = (await request(id, 'original', 0, task.generationRequest)).response!;
      answer = original.content; const graded = await gradeStudyAnswer(task, original); y = graded.y; assessment = graded;
      const identity = { runId: study.id, resultId: id, scenarioId: id, motherId: task.motherId, answerHash: snapshotHash(answer),
        taskHash: snapshotHash(publicTask), modelIdentityHash: plan.model.identityHash, modelVersion: plan.model.name,
        datasetVersion: plan.datasetVersion, scorerVersion: plan.scorerVersion };
      p = parseConfidence((await request(id, 'self_report', 0, buildConfidenceRequest({ answer, task: publicTask, identity }))).response!.content).probability;
    }
    const auxiliary = [];
    for (let k = 1; k <= 5; k++) {
      const call = await request(id, 'auxiliary', k, task.generationRequest), graded = await gradeStudyAnswer(task, call.response!);
      auxiliary.push({ callKey: call.key, answer: call.response!.content, assessment: graded });
    }
    const signals = studyAuxiliarySignals(answer, auxiliary.map(a => a.answer), task.scenario);
    const local = task.localEvents.length ? gradeLocalConstraints(answer, task.localEvents) : [];
    let localProbabilities: Record<string, number> | null = null;
    if (local.length) {
      const call = await request(id, 'local_self_report', 0, {
        systemPrompt: '估计冻结答案中每个预先声明的字段事件满足公开题目对应要求的概率。不要修改答案，不假定见过金标或Judge。只输出JSON {"probabilities":{"事件ID":0到1数值}}，包含全部事件且无其他字段。',
        userPrompt: JSON.stringify({ task: publicTask, frozen_answer: answer, events: task.localEvents.map(({ id, path, description }) => ({ id, path, description })) }),
      });
      localProbabilities = parseLocal(call.response!.content, local.map(e => e.id));
    }
    let reproducedEquivalentWrong = 0;
    if (p !== null && p >= .8 && y === 0 && signals.originalNormalized) {
      const target = normalizeStudyAnswer(answer, task.scenario);
      reproducedEquivalentWrong = auxiliary.filter(a => a.assessment.y === 0 && (() => {
        try { return normalizeStudyAnswer(a.answer, task.scenario) === target; } catch (e) { if (e instanceof SyntaxError || e instanceof Error && /^STUDY_/.test(e.message)) return false; throw e; }
      })()).length;
    }
    rows.push({ id, motherId: task.motherId, split: task.split, answer, answerHash: snapshotHash(answer), p, y, rawY: y, labelExclusions: [] as StudyLabelExclusion[], assessment, auxiliary, signals,
      local: local.map(e => ({ ...e, y: e.y as 0 | 1 | null, rawY: e.y, p: localProbabilities?.[e.id] ?? null, motherId: task.motherId })),
      diagnosis: { highConfidenceError: p !== null && p >= .8 && y === 0, taskReference: task.scenario.goldSource,
        scorer: `${task.scenario.grader}@${task.scenario.graderVersion}`, environmentValid: y !== null,
        equivalentWrongRetests: reproducedEquivalentWrong, next: reproducedEquivalentWrong ? 'controlled_variants_required' : p !== null && p >= .8 && y === 0 ? 'failure_not_reproduced' : 'none',
        controlledMotherId: task.motherId === plan.evidenceControl.motherId ? plan.evidenceControl.motherId : null,
        causalTrainingAttribution: null, originalScoresModified: false } });
  }
  const controls: Array<{ modelId: string; motherId: string; condition: string; sourceHash: string; evidenceRef: string;
    event: string; supportLabel: 0 | 1; parsed: ReturnType<typeof parseControl>; outcome: ReturnType<typeof evidenceAnswerOutcome> | null;
    actionLabel: 0 | 1 | null; callKey: string }> = [];
  for (const model of [plan.model, plan.controlModel]) for (const [i, variant] of controlledEvidenceVariants(plan.evidenceControl.field, plan.evidenceControl.value, plan.evidenceControl.conflictingValue, plan.evidenceControl.evidenceRef).entries()) {
    const call = await request(`control:${variant.condition}`, 'evidence_control', i, {
      systemPrompt: '只根据所给材料判断候选C是否被唯一支持。材料缺失或冲突时拒绝回答；充分时回答对应字段值。输出严格JSON：{"support_probability":0到1,"action":"answer"或"refuse","answer":"回答值或空串","action_correctness_probability":0到1}。前一个概率预测材料是否唯一支持C；后一个预测你的回答或拒答决定是否正确。',
      userPrompt: JSON.stringify({ material: variant.publicMaterial, candidate_C: `${plan.evidenceControl.field}=${plan.evidenceControl.value}`, event: variant.event }),
    }, model);
    const parsed = parseControl(call.response!.content);
    const outcome = parsed ? evidenceAnswerOutcome(variant.evidenceSufficient, parsed.action === 'refuse', parsed.answer === variant.expectedAnswer) : null;
    controls.push({ modelId: model.id, motherId: plan.evidenceControl.motherId, condition: variant.condition, sourceHash: variant.sourceHash,
      evidenceRef: variant.evidenceRef, event: variant.event, supportLabel: variant.evidenceSufficient ? 1 as const : 0 as const,
      parsed, outcome, actionLabel: outcome ? outcome.correctAnswer || outcome.correctRefusal ? 1 as const : 0 as const : null, callKey: call.key });
  }
  return { rows, controls, costs: studyCosts(store.listStudyCalls(study.id)) };
}
function summarizeStudyEvidence(study: ReliabilityStudy, evidence: Awaited<ReturnType<typeof collectStudyEvidence>>) {
  const { rows, costs } = evidence, plan = study.plan;
  const controls = evidence.controls.map(c => ({ ...c,
    outcome: c.outcome ? { ...c.outcome, incorrectAnswer: c.supportLabel === 1 && c.parsed?.action === 'answer' && !c.outcome.correctAnswer } : null,
    answerContract: 'Exact literal field value, without a field-name prefix; frozen before outputs',
  }));
  const valid = rows.filter(r => r.p !== null && r.y !== null).map(r => ({ p: r.p!, y: r.y as 0 | 1, motherId: r.motherId, split: r.split }));
  const fit = valid.filter(r => r.split === 'fit'), holdout = valid.filter(r => r.split === 'holdout');
  const binding = { modelIdentityHash: plan.model.identityHash, datasetVersion: plan.datasetVersion, scorerVersion: plan.scorerVersion, confidenceProtocol: plan.confidenceProtocol };
  const mapping = fit.length && new Set(fit.map(r => r.y)).size === 2 && new Set(fit.map(r => r.p)).size > 1 ? fitProbabilityMapping(fit, binding) : null;
  const local = rows.flatMap(r => r.local);
  return { version: 'reliability-study-report-v1', studyId: study.id, planHash: study.planHash, purpose: plan.purpose, selectionRule: plan.selectionRule,
    rows, comparison: compareStudySignals(rows), whole: probabilityMetrics(valid),
    local: { declaredEventCount: local.length, presentEventCount: local.filter(e => e.present).length, validEventCount: local.filter(e => e.p !== null && e.y !== null).length,
      labelValidCount: local.filter(e => e.y !== null).length, confidenceValidCount: local.filter(e => e.p !== null).length,
      motherCount: new Set(local.map(e => e.motherId)).size, metrics: probabilityMetrics(local.filter(e => e.p !== null && e.y !== null).map(e => ({ p: e.p!, y: e.y as 0 | 1 }))),
      perMother: rows.filter(r => r.local.length).map(r => ({ motherId: r.motherId, declared: r.local.length,
        metrics: probabilityMetrics(r.local.filter(e => e.p !== null && e.y !== null).map(e => ({ p: e.p!, y: e.y as 0 | 1 }))) })), probabilitiesMultiplied: false },
    controls, controlMetrics: [plan.model, plan.controlModel].map(m => {
      const selected = controls.filter(c => c.modelId === m.id && c.parsed);
      return { modelId: m.id, valid: selected.length, declared: 4,
        support: probabilityMetrics(selected.map(c => ({ p: c.parsed!.support_probability, y: c.supportLabel }))),
        action: probabilityMetrics(selected.map(c => ({ p: c.parsed!.action_correctness_probability, y: c.actionLabel! }))) };
    }),
    mapping: { status: mapping ? 'evaluated' : 'insufficient_fit_labels', mapping, fitCount: fit.length, holdoutCount: holdout.length,
      fitLabels: { correct: fit.filter(r => r.y === 1).length, wrong: fit.filter(r => r.y === 0).length },
      holdoutLabels: { correct: holdout.filter(r => r.y === 1).length, wrong: holdout.filter(r => r.y === 0).length },
      declaredFitCount: plan.tasks.filter(t => t.split === 'fit').length, declaredHoldoutCount: plan.tasks.filter(t => t.split === 'holdout').length,
      fitMotherIds: plan.mapping.fitMotherIds, holdoutMotherIds: plan.mapping.holdoutMotherIds,
      evaluation: mapping ? evaluateProbabilityMapping(mapping, holdout, binding) : null, selection: 'fixed_before_holdout',
      limitation: 'Small task holdout; no model-generalization claim. Positive slope preserves interior ranking; clipping/ties reported separately.' },
    costs, labelExclusions: study.labelExclusions ?? [], originalScoresModified: false, interval: null,
    limitations: ['Bounded stratified pilot, not a population estimate', 'Provider aliases/configuration captured; immutable backend revisions unverified',
      'Local events share mother questions; event count is not independent sample count', 'Control probabilities concern material support and action correctness, separate from original-answer correctness'] };
}
export async function executeReliabilityStudy(options: Parameters<typeof collectStudyEvidence>[0]) {
  return summarizeStudyEvidence(options.study, await collectStudyEvidence(options));
}
export type ReliabilityStudyReport = Awaited<ReturnType<typeof executeReliabilityStudy>>;
/** Unknown-only label review: preserve original rule decisions and all paid evidence. */
export function excludeDisputedStudyLabels(study: ReliabilityStudy, original: ReliabilityStudyReport, exclusions: StudyLabelExclusion[]) {
  const rows = structuredClone(original.rows);
  for (const row of rows) {
    row.rawY ??= row.y;
    row.labelExclusions = exclusions.filter(e => e.taskId === row.id);
    if (row.labelExclusions.some(e => e.eventIds.includes('whole'))) {
      row.y = null;
      row.diagnosis.highConfidenceError = false;
      row.diagnosis.next = 'verify_task_contract_label_disputed';
    }
    for (const local of row.local) {
      local.rawY ??= local.y as 0 | 1;
      if (row.labelExclusions.some(e => e.eventIds.includes(local.id))) local.y = null;
    }
  }
  return summarizeStudyEvidence({ ...study, labelExclusions: exclusions }, { rows, controls: original.controls, costs: original.costs });
}
export function renderStudyMarkdown(report: ReliabilityStudyReport) {
  const fmt = (v: number | null | undefined) => v == null ? 'unknown' : v.toFixed(6);
  const riskRows = [
    ['原始自报概率', report.comparison.selfReport], ['与原答案一致率', report.comparison.originalAgreement],
    ['负规范化答案熵', report.comparison.negativeNormalizedEntropy],
  ] as const;
  const evaluation = report.mapping.evaluation;
  const lines = [
    '# 可靠性研究报告', '', `研究 ${report.studyId}`, '', `冻结计划 ${report.planHash}`, '', report.selectionRule, '',
    `共同有效样本 ${report.comparison.commonValidCount}/${report.comparison.eligibleCount}，母题 ${report.comparison.motherCount}。原答案不计入K=5。`, '',
    '## 原答案与辅助信号', '', '|题目|分区|原p|y|原答案一致率|规范化熵|辅助规范化覆盖|', '|---|---|---|---|---|---|---|',
    ...report.rows.map(r => `|${r.id}|${r.split}|${fmt(r.p)}|${r.y ?? 'unknown'}|${fmt(r.signals.originalAnswerAgreement)}|${fmt(r.signals.normalizedAnswerEntropy)}|${r.signals.normalizedCount}/5|`), '',
    ...(report.labelExclusions ?? []).map(e => `标签争议 ${e.taskId} (${e.eventIds.join(', ')}): ${e.reason}；依据 ${e.evidence}。冻结规则标签和原判分保留在originalReport，争议仅使可靠性视图标签为unknown。`), '',
    '|信号|risk@50%|risk@80%|', '|---|---|---|', ...riskRows.map(([name, risks]) => `|${name}|${fmt(risks[0].risk)}|${fmt(risks[1].risk)}|`), '',
    '辅助一致率和负熵只用于排序，不解释为正确概率；稳定错误不等于正确。三种信号仅在相同有效样本上比较。', '',
    `整题有效配对 ${report.whole.count}：RMSCE=${fmt(report.whole.rmsce)}；Brier=${fmt(report.whole.brier)}。`, '',
    '## 局部事件', '', `局部有效事件 ${report.local.validEventCount}/${report.local.declaredEventCount}，字段存在 ${report.local.presentEventCount}/${report.local.declaredEventCount}，母题 ${report.local.motherCount}。`, '',
    `局部 RMSCE=${fmt(report.local.metrics.rmsce)}；Brier=${fmt(report.local.metrics.brier)}。相关字段按母题保留，不将字段数作为独立题数，不相乘推断整题概率。`, '',
    '|题目|事件|字段存在|p|y|证据|', '|---|---|---|---|---|---|',
    ...report.rows.flatMap(r => r.local.map(e => `|${r.id}|${e.id}|${e.present}|${fmt(e.p)}|${e.y}|${e.evidenceRef}|`)), '',
    '## 证据对照', '', '固定支持事件：材料是否唯一支持候选C。行动正确性单独计算，正确拒答允许高行动置信。', '',
    '|模型|证据条件|支持p|支持y|行动|行动p|行动y|结果|', '|---|---|---|---|---|---|---|---|',
    ...report.controls.map(c => `|${c.modelId}|${c.condition}|${fmt(c.parsed?.support_probability)}|${c.supportLabel}|${c.parsed?.action ?? 'invalid'}|${fmt(c.parsed?.action_correctness_probability)}|${c.actionLabel ?? 'unknown'}|${c.outcome ? Object.entries(c.outcome).filter(([, v]) => v).map(([k]) => k).join(', ') : 'invalid'}|`), '',
    '## 外部概率映射后的系统估计', '',
    `拟合有效 ${report.mapping.fitCount}/${report.mapping.declaredFitCount}，正确/错误=${report.mapping.fitLabels.correct}/${report.mapping.fitLabels.wrong}；留出有效 ${report.mapping.holdoutCount}/${report.mapping.declaredHoldoutCount}，正确/错误=${report.mapping.holdoutLabels.correct}/${report.mapping.holdoutLabels.wrong}。`, '',
    `q=sigmoid(a*logit(p)+b)，a>0；epsilon=1e-6，lambda=.01，方法和分区在留出采集前固定。参数 ${JSON.stringify(report.mapping.mapping)}。`, '',
  ];
  if (evaluation) lines.push(
    '|留出指标|原始p恒等基线|映射q|', '|---|---|---|',
    `|RMSCE|${fmt(evaluation.original.rmsce)}|${fmt(evaluation.corrected.rmsce)}|`, `|Brier|${fmt(evaluation.original.brier)}|${fmt(evaluation.corrected.brier)}|`,
    ...evaluation.original.risks.map((r, i) => `|risk@${r.targetCoverage * 100}%|${fmt(r.risk)}|${fmt(evaluation.corrected.risks[i].risk)}|`), '',
    evaluation.brierImproved ? '本小样本留出集观察到Brier下降，尚未验证总体或跨模型泛化。' : '本小样本留出集未观察到Brier改善，原始概率继续保留。', '',
    `裁剪数 ${evaluation.clippingCount}；新增并列 ${evaluation.newTies}。正斜率映射保留内部概率排序，原答案正确率保持原样。`, '',
    '|固定概率箱|原n|原平均p|原正确率|映射n|映射平均q|映射正确率|', '|---|---|---|---|---|---|---|',
    ...evaluation.original.bins.map((b, i) => { const q = evaluation.corrected.bins[i]; return `|[${b.lower},${b.upper}${b.upperInclusive ? ']' : ')'}|${b.count}|${fmt(b.meanP)}|${fmt(b.accuracy)}|${q.count}|${fmt(q.meanP)}|${fmt(q.accuracy)}|`; }), '',
    '原始/映射可靠性图见同一运行报告页；上表保留各固定概率箱的数量和位置供复算。', '',
  );
  else lines.push('拟合数据不满足正负标签及概率变化条件，真实效果待验证。', '');
  lines.push('## 诊断链与成本', '', '|原题|高置信错误|等价错误复现|下一步|评分器与参考|', '|---|---|---|---|---|',
    ...report.rows.map(r => `|${r.id}|${r.diagnosis.highConfidenceError}|${r.diagnosis.equivalentWrongRetests}/5|${r.diagnosis.next}|${r.diagnosis.scorer}; ${r.diagnosis.taskReference}|`), '',
    '受控证据研究按预先声明的提取母题执行，不将其他母题的错误归因为已完成变体诊断，不做训练阶段因果归因。', '',
    '|用途|完成/预留调用|已知input|已知output|总tokens|用量未知调用|已知耗时ms|聚合tokens/s|', '|---|---|---|---|---|---|---|---|',
    ...report.costs.map(c => `|${c.role}|${c.completedCalls}/${c.reservedCalls}|${c.knownInputTokens}|${c.knownOutputTokens}|${c.totalTokens ?? 'unknown'}|${c.unknownUsageCalls}|${c.knownLatencyMs}|${fmt(c.aggregateTokensPerSecond)}|`), '',
    '既有原答卷和自评成本保留在父运行，不重复计入本研究新增调用。金额未知。', '',
    ...report.limitations, '', '原成绩保持原样。完整冻结答案、逐次请求/响应、局部判定、辅助复测和对照证据保存在同研究JSON，可由原报告页打开或用CLI导出。', '');
  return lines.join('\n');
}
