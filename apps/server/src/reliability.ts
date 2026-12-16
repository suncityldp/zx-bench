import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { CalibrationRecord, FrozenConfidenceSubmission, ModelConfig, ModelParams, ReliabilityObservation, RunManifest, Scenario } from '@zxbench/types';
import { buildProgressiveHistory, progressiveMemberIds, candidateQuestionPrompt, CALIBRATION_FAMILY_SEED, buildCalibrationPartition, CONFIDENCE_PROTOCOL, RELIABILITY_CONTRACT, buildConfidenceRequest, collectConfidence, confidenceCost, confidenceKey,
  confidenceModelIdentity, renderReliabilityMarkdown, snapshotHash, summarizeReliability, verifyBenchmarkPack } from '@zxbench/core';
import type { CallModelOptions } from '@zxbench/core';
import type { ModelResponse } from '@zxbench/types';
import { getCalibrationStore, type CalibrationStore } from './calibration/store.js';
import { decryptApiKey } from './modelSecrets.js';
import { reliabilityModelParams } from './reliabilityModels.js';
import { registerReliabilityStudyRoutes } from './reliabilityStudies.js';

type SavedRun = { id: string; status: string; config: string; manifest: string | null; modelConfigId: string;
  modelConfig: { id: string; name: string; provider: string; baseUrl: string; apiKey: string | null; defaultParams: string; reasoningModel: boolean };
  results: Array<{ id: string; scenarioId: string; modelOutput: string; environmentError: boolean; humanReviewRequired: boolean;
    graderVersion?: string; axisScores?: string; axisEvidence?: string | null; runCount: number }> };

export function publicTask(scenario: Scenario, scenarios: Scenario[], rows: SavedRun['results']) {
  if (scenario.category === 'ultra_progressive_exam') {
    const {prior} = progressiveMemberIds(scenario,scenarios);
    if(prior.length !== (scenario.requirements as {partNumber:number}).partNumber-1)return null;
    const historyRows = new Map<string, SavedRun['results'][number]>();
    for (const id of prior) {
      const previous = scenarios.find(s=>s.id===id) as (Scenario & {holdoutPartition?:string})|undefined;
      const matches = rows.filter(row=>row.scenarioId===id);
      if (!previous || previous.holdoutPartition==='private' || matches.length!==1 || matches[0].runCount!==1) return null;
      historyRows.set(id,matches[0]);
    }
    const history=buildProgressiveHistory(scenario,scenarios,historyRows);
    return {prompt:JSON.stringify([...history,{role:'user',content:candidateQuestionPrompt(scenario)}])};
  }
  return { prompt: scenario.promptTemplate, ...(scenario.sourceCode !== undefined ? { sourceCode: scenario.sourceCode } : {}),
    ...(scenario.schema !== undefined ? { schema: scenario.schema } : {}), ...(scenario.publicTests !== undefined ? { publicTests: scenario.publicTests } : {}) };
}
function eligibleScenario(s: Scenario) {
  if ((s as Scenario & { holdoutPartition?: string }).holdoutPartition === 'private') return false;
  if (s.category==='ultra_progressive_exam' && s.grader==='ultra_batch_part') return true;
  const req = s.requirements as Record<string, unknown> | undefined;
  return ['reasoning_math', 'structured_output', 'data_extraction'].includes(s.dimension)
    && ['exact_answer_line', 'exact_answer_v3', 'json_atomic_fields', 'schema_compliance', 'structured_output_v2', 'structured_contract'].includes(s.grader)
    && !s.responseMode?.startsWith('live') && !req?.executionShell && !req?.executionWorld && !req?.requiresSandbox && !req?.execution;
}
export function prepareReliabilityRun(run: SavedRun, reviews: CalibrationRecord[], store: Pick<CalibrationStore, 'getConfidence' | 'listConfidence'>) {
  const manifest: Partial<RunManifest> | null = run.manifest ? JSON.parse(run.manifest) : null;
  const pack = manifest?.benchmarkPack;
  if (pack) verifyBenchmarkPack(pack);
  const familyEntries = pack ? buildCalibrationPartition(pack.scenarios, CALIBRATION_FAMILY_SEED).entries : [];
  const declared = manifest?.models?.find(m => m.modelId === run.modelConfigId);
  const scorerVersion = manifest?.scorers ? `${manifest.scorers.version}:${manifest.scorers.configHash}` : 'unrecorded_scorer_identity';
  const model: ModelConfig = { id: run.modelConfig.id, name: run.modelConfig.name, provider: run.modelConfig.provider,
    baseUrl: run.modelConfig.baseUrl, reasoningModel: run.modelConfig.reasoningModel, defaultParams: JSON.parse(run.modelConfig.defaultParams) };
  // Budget updates apply only to the extra collection, never to original records.
  const { params, isCloudProfile, aliDeepSeek } = reliabilityModelParams(model, declared?.parameters ?? model.defaultParams);
  const modelIdentityHash = confidenceModelIdentity(model, params);
  const submissions: FrozenConfidenceSubmission[] = [], observations: ReliabilityObservation[] = [];
  const stored = store.listConfidence(run.id);
  for (const row of run.results) {
    const scenario = pack?.scenarios.find(s => s.id === row.scenarioId), answerHash = snapshotHash(row.modelOutput);
    const isPrivate = (scenario as (Scenario & { holdoutPartition?: string }) | undefined)?.holdoutPartition === 'private';
    const visible = scenario && !isPrivate ? publicTask(scenario,pack!.scenarios,run.results) : null;
    const task = visible ?? { prompt: '' };
    // Once captured, retain the measurement identity even if the saved connection later changes.
    const captured = stored.find(r => r.identity.resultId === row.id && r.identity.answerHash === answerHash
      && r.identity.taskHash === snapshotHash(task) && r.identity.datasetVersion === pack?.hash
      && r.identity.scorerVersion === scorerVersion && r.protocol === CONFIDENCE_PROTOCOL);
    const identity = captured?.identity ?? { runId: run.id, resultId: row.id, scenarioId: row.scenarioId,
      motherId: familyEntries.find(f => f.scenarioId === row.scenarioId)?.familyId ?? row.scenarioId,
      answerHash, taskHash: snapshotHash(task), modelIdentityHash,
      modelVersion: declared?.name ?? 'unrecorded', datasetVersion: pack?.hash ?? 'missing_frozen_pack',
      scorerVersion };
    const submission = { identity, answer: row.modelOutput, task };
    const confidence = captured ?? store.getConfidence(confidenceKey(submission));
    const reviewed = reviews.find(r => r.candidate.runId === run.id && r.candidate.resultId === row.id
      && r.candidate.answerHash === answerHash && r.candidate.scenarioContentHash === (scenario ? snapshotHash(scenario) : '')
      && r.summary.exportable && !r.candidate.environmentError && Object.keys(r.summary.labels ?? {}).length === 1
      && ['pass', 'fail'].includes(r.summary.labels?.overall_correct ?? ''));
    const label = reviewed?.summary.labels?.overall_correct;
    let labelValue: 0 | 1 | null = row.environmentError ? null : label === 'pass' ? 1 : label === 'fail' ? 0 : null;
    let labelSource = reviewed ? 'existing_reviewed_overall_correct' : 'unverified';
    let labelEvidence = reviewed ? [`calibration:${reviewed.candidate.id}:revision:${reviewed.summary.revision}`] : [];
    // The exact-answer grader's complete event is format AND answer, not its weighted quality score.
    const req = scenario?.requirements as Record<string, unknown> | undefined;
    if (labelValue === null && !row.environmentError && !row.humanReviewRequired && scenario?.grader === 'exact_answer_line'
      && scenario.reviewStatus === 'verified' && scenario.goldSource && req?.answer !== undefined
      && row.graderVersion === `${scenario.grader}@${scenario.graderVersion}` && row.axisScores && row.axisEvidence) {
      const axes = JSON.parse(row.axisScores) as Record<string, number>, evidence = JSON.parse(row.axisEvidence) as Record<string, string>;
      const formatMeasured = evidence.format_valid === 'rule' && axes.format_valid >= 0 && axes.format_valid <= 100;
      const answerMeasured = evidence.answer_accuracy === 'rule' && axes.answer_accuracy >= 0 && axes.answer_accuracy <= 100;
      if (formatMeasured && (axes.format_valid < 100 || answerMeasured)) {
        labelValue = axes.format_valid === 100 && axes.answer_accuracy === 100 ? 1 : 0;
        labelSource = 'deterministic_exact_answer_all_requirements';
        labelEvidence = [`frozen-pack:${pack!.hash}`, `grader:${row.graderVersion}`, `reference:${scenario.goldSource}`,
          `format_valid=${axes.format_valid};answer_accuracy=${answerMeasured ? axes.answer_accuracy : 'unmeasured'}`];
      }
    }
    const eligible = !!visible && !!scenario && eligibleScenario(scenario) && row.runCount === 1;
    observations.push({ identity, eligible,
      ineligibleReason: !scenario ? 'missing_frozen_pack' : row.runCount !== 1 ? 'requires_individual_attempt_snapshot' : 'unsupported_event_or_public_context',
      purpose: 'representative', partition: 'original_run',
      eventId: RELIABILITY_CONTRACT.event, refused: null,
      label: { value: labelValue, source: labelSource, evidence: labelEvidence,
        ...(labelValue === null ? { unknownReason: row.environmentError ? 'infrastructure' : row.humanReviewRequired ? 'label_disputed' : 'no_verified_binary_label' } : {}) },
      confidence: { status: confidence?.status ?? 'not_collected', probability: confidence?.probability ?? null, recordKey: confidence?.key } });
    if (eligible) submissions.push(submission);
  }
  const report = summarizeReliability(observations);
  const blockReasons = [
    ...(!pack ? ['missing_frozen_pack'] : []), ...(!declared || declared.name !== model.name ? ['original_model_configuration_mismatch'] : []),
    ...(!isCloudProfile ? ['unsupported_cloud_profile'] : []), ...(!run.modelConfig.apiKey ? ['missing_cloud_credential'] : []),
    ...(!submissions.length ? ['no_eligible_submissions'] : []), ...(['running', 'pending'].includes(run.status) ? ['original_run_active'] : []),
    ...(stored.some(r => r.identity.modelIdentityHash !== modelIdentityHash) ? ['collection_configuration_changed'] : []),
  ];
  return { report, confidenceRecords: stored, submissions, model, params,
    plan: { protocol: CONFIDENCE_PROTOCOL, modelIdentityHash, eligibleResultIds: submissions.map(s => s.identity.resultId),
      canCollect: blockReasons.length === 0, blockReasons,
      versionVerification: 'Saved model name/configuration only; provider backend revision requires original-version evidence',
      requiredVersionEvidence: 'Bind a traceable backend/model revision to original and collection; no alias-only claim',
      params, maxQuestionsPerRequest: 10, concurrency: 1, timeoutPerCallMs: 2_400_000,
      estimatedNewCalls: submissions.filter(s => !store.getConfidence(confidenceKey(s))).length,
      estimatedTokens: null, estimatedMonetaryCost: null, independentThinkingBudget: aliDeepSeek || model.name === 'deepseek-flash' ? 'enabled/max; numeric execution unknown'
        : model.name === 'qwen3.8-flash' ? 200000 : 'original provider-native reasoning; numeric budget execution unknown',
      originalStatisticsUntouched: true } };
}

export async function registerReliabilityRoutes(app: FastifyInstance, prisma: PrismaClient,
  storeProvider: () => CalibrationStore = getCalibrationStore, caller?: (options: CallModelOptions) => Promise<ModelResponse>) {
  const active = new Map<string, AbortController>();
  app.addHook('onClose', async () => { for (const ctrl of active.values()) ctrl.abort(); });
  async function load(id: string) {
    const run = await prisma.evalRun.findUnique({ where: { id }, include: { modelConfig: true, results: true } });
    if (!run) return null;
    const store = storeProvider();
    return { run, store, prepared: prepareReliabilityRun(run, store.listAll(), store) };
  }
  await registerReliabilityStudyRoutes(app, prisma, load, active, caller);
  app.get('/api/runs/:id/reliability', async (request, reply) => {
    const loaded = await load((request.params as { id: string }).id);
    if (!loaded) return reply.code(404).send({ success: false, error: 'Run not found' });
    const { report, confidenceRecords, plan } = loaded.prepared;
    return { success: true, data: { report, plan, cost: confidenceCost(confidenceRecords), confidenceRecords, active: active.has(loaded.run.id) } };
  });
  app.get('/api/runs/:id/reliability/download', async (request, reply) => {
    const loaded = await load((request.params as { id: string }).id);
    if (!loaded) return reply.code(404).send({ success: false, error: 'Run not found' });
    const { report, confidenceRecords } = loaded.prepared;
    reply.type('text/markdown; charset=utf-8').header('Content-Disposition', 'attachment; filename="zxbench-reliability.md"');
    return renderReliabilityMarkdown(report, confidenceRecords);
  });
  app.post('/api/runs/:id/reliability/collect', async (request, reply) => {
    const body = request.body as { resultIds?: string[]; expectedModelIdentityHash?: string; modelVersionEvidence?: string };
    if (!body || !Array.isArray(body.resultIds) || !body.resultIds.length || body.resultIds.length > 10
      || body.resultIds.some(id => typeof id !== 'string') || new Set(body.resultIds).size !== body.resultIds.length
      || typeof body.modelVersionEvidence !== 'string' || body.modelVersionEvidence.trim().length < 12)
      return reply.code(400).send({ success: false, error: 'Select 1–10 unique results and provide traceable original/collection model revision evidence' });
    const loaded = await load((request.params as { id: string }).id);
    if (!loaded) return reply.code(404).send({ success: false, error: 'Run not found' });
    const { run, store, prepared } = loaded;
    if (!prepared.plan.canCollect || body.expectedModelIdentityHash !== prepared.plan.modelIdentityHash)
      return reply.code(409).send({ success: false, error: 'Frozen task/model or selected cloud collection configuration unavailable or changed' });
    if (prepared.confidenceRecords.some(r => r.modelVersionEvidence !== body.modelVersionEvidence))
      return reply.code(409).send({ success: false, error: 'Model revision evidence differs from this run collection; keep the earlier records' });
    if (active.has(run.id)) return reply.code(409).send({ success: false, error: 'Confidence collection already active' });
    const selected = body.resultIds.map(id => prepared.submissions.find(s => s.identity.resultId === id));
    if (selected.some(s => !s || s.identity.modelIdentityHash !== prepared.plan.modelIdentityHash))
      return reply.code(400).send({ success: false, error: 'Result is not eligible under the current collection identity' });
    const ctrl = new AbortController(); active.set(run.id, ctrl);
    const config = { ...prepared.model, apiKey: run.modelConfig.apiKey ? decryptApiKey(run.modelConfig.apiKey) : undefined };
    try {
      const results: Awaited<ReturnType<typeof collectConfidence>>[] = [];
      for (const submission of selected) {
        if (ctrl.signal.aborted) break;
        buildConfidenceRequest(submission!);
        results.push(await collectConfidence({ submission: submission!, config, params: prepared.params, store, signal: ctrl.signal, caller,
          modelVersionEvidence: body.modelVersionEvidence }));
      }
      return { success: true, data: { records: results, cost: confidenceCost(results), originalRunModified: false } };
    } finally { active.delete(run.id); }
  });
  app.post('/api/runs/:id/reliability/cancel', async request => {
    const ctrl = active.get((request.params as { id: string }).id); ctrl?.abort();
    return { success: true, data: { cancellationRequested: !!ctrl } };
  });
}
