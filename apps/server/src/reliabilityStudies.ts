import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { ModelConfig, ReliabilityStudy, ReliabilityStudyModel, ReliabilityStudyPlan, ReliabilityStudyTask, Scenario } from '@zxbench/types';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { CALIBRATION_FAMILY_SEED, buildCalibrationPartition, confidenceModelIdentity, executeReliabilityStudy, excludeDisputedStudyLabels, renderStudyMarkdown,
  snapshotHash, studyCosts, studyGenerationRequest, validateStudyPartitions, type ReliabilityStudyReport } from '@zxbench/core';
import type { CallModelOptions } from '@zxbench/core';
import type { ModelResponse } from '@zxbench/types';
import { type CalibrationStore } from './calibration/store.js';
import { decryptApiKey } from './modelSecrets.js';
import { reliabilityModelParams } from './reliabilityModels.js';
import type { prepareReliabilityRun } from './reliability.js';

type Loaded = { run: Parameters<typeof prepareReliabilityRun>[0]; store: CalibrationStore; prepared: ReturnType<typeof prepareReliabilityRun> };
function localEvents(s: Scenario): ReliabilityStudyTask['localEvents'] {
  const req = s.requirements as Record<string, unknown>;
  const root = s.grader === 'json_atomic_fields' ? req.expected : (req.assertions as Array<{ pointer: string; expected: unknown }>).find(a => a.pointer === '')?.expected;
  if (root === undefined) throw Error('STUDY_LOCAL_REFERENCE_REQUIRED');
  const events: ReliabilityStudyTask['localEvents'] = [];
  const visit = (v: unknown, path: string[]) => {
    if (v !== null && typeof v === 'object') for (const [k, child] of Object.entries(v)) visit(child, [...path, k]);
    else events.push({ id: `field:${path.join('.')}`, path, expected: v, evidenceRef: `${s.goldSource}#${path.join('.')}`,
      description: `路径 ${path.join('.')} 的值及JSON类型满足题目对应字段或转换要求，保留题目要求的字符编码、空值和布尔值。`,
      family: s.grader === 'json_atomic_fields' ? 'extraction' : 'hard_requirement' });
  };
  visit(root, []); return events;
}
export async function registerReliabilityStudyRoutes(app: FastifyInstance, prisma: PrismaClient,
  load: (id: string) => Promise<Loaded | null>, active: Map<string, AbortController>, caller?: (options: CallModelOptions) => Promise<ModelResponse>) {
  const base = '/api/runs/:id/reliability/studies';
  async function model(id: string, baseParams?: ReliabilityStudyModel['params']) {
    const row = await prisma.modelConfig.findUnique({ where: { id } });
    if (!row?.apiKey) throw Error('STUDY_CLOUD_CONNECTION_REQUIRED');
    const config: ModelConfig = { id: row.id, name: row.name, provider: row.provider, baseUrl: row.baseUrl,
      reasoningModel: row.reasoningModel, defaultParams: JSON.parse(row.defaultParams) };
    const policy = reliabilityModelParams(config, baseParams ?? config.defaultParams);
    if (!policy.isCloudProfile) throw Error('STUDY_SUPPORTED_CLOUD_CONNECTION_REQUIRED');
    return { frozen: { id, name: row.name, params: policy.params, identityHash: confidenceModelIdentity(config, policy.params) },
      config: { ...config, apiKey: decryptApiKey(row.apiKey) } };
  }
  app.get(base, async (req, reply) => {
    const loaded = await load((req.params as { id: string }).id); if (!loaded) return reply.code(404).send({ success: false, error: 'Run not found' });
    return { success: true, data: loaded.store.listStudies(loaded.run.id).map(s => ({ ...s,
      status: s.status === 'running' && !active.has(s.plan.parentRunId) ? 'interrupted' : s.status,
      calls: loaded.store.listStudyCalls(s.id), costs: studyCosts(loaded.store.listStudyCalls(s.id)), active: active.has(s.plan.parentRunId) })) };
  });
  app.post(base, async (req, reply) => {
    const body = req.body as { existingResultIds?: string[]; holdoutScenarioIds?: string[]; controlModelId?: string; modelVersionEvidence?: string };
    if (!body || !Array.isArray(body.existingResultIds) || body.existingResultIds.length !== 2 || new Set(body.existingResultIds).size !== 2
      || !Array.isArray(body.holdoutScenarioIds) || body.holdoutScenarioIds.length !== 2 || new Set(body.holdoutScenarioIds).size !== 2
      || ![...body.existingResultIds, ...body.holdoutScenarioIds].every(v => typeof v === 'string')
      || typeof body.controlModelId !== 'string' || typeof body.modelVersionEvidence !== 'string' || body.modelVersionEvidence.trim().length < 12)
      return reply.code(400).send({ success: false, error: 'Specify two frozen parent results, two holdout tasks, one existing control connection and model-version evidence' });
    const loaded = await load((req.params as { id: string }).id); if (!loaded) return reply.code(404).send({ success: false, error: 'Run not found' });
    if (active.has(loaded.run.id) || !loaded.prepared.plan.canCollect) return reply.code(409).send({ success: false, error: 'Parent collection unavailable or active' });
    try {
      const target = await model(loaded.run.modelConfigId, loaded.prepared.params), control = await model(body.controlModelId);
      if (control.frozen.id === target.frozen.id) throw Error('STUDY_DISTINCT_CONTROL_REQUIRED');
      const pack = JSON.parse(loaded.run.manifest!).benchmarkPack;
      const bank = JSON.parse(readFileSync(new URL('../../../data/scenarios/benchmark.json', import.meta.url), 'utf8')) as Scenario[];
      const fit: ReliabilityStudyTask[] = body.existingResultIds.map(id => {
        const original = loaded.prepared.submissions.find(s => s.identity.resultId === id), observation = loaded.prepared.report.records.find(r => r.identity.resultId === id);
        const confidence = loaded.prepared.confidenceRecords.find(c => c.key === observation?.confidence.recordKey);
        if (!original || !observation || observation.label.value === null || confidence?.status !== 'valid'
          || original.identity.modelIdentityHash !== target.frozen.identityHash) throw Error('STUDY_VERIFIED_PARENT_PAIR_REQUIRED');
        const scenario = pack.scenarios.find((s: Scenario) => s.id === original.identity.scenarioId) as Scenario;
        return { scenario, motherId: original.identity.motherId, split: 'fit', generationRequest: studyGenerationRequest(target.config, target.frozen.params, scenario.promptTemplate),
          original: { answer: original.answer, probability: confidence.probability!, label: observation.label.value,
            sourceRunId: loaded.run.id, sourceResultId: id, answerHash: original.identity.answerHash,
            sourceDatasetVersion: original.identity.datasetVersion, sourceScorerVersion: original.identity.scorerVersion, sourceConfidenceKey: confidence.key }, localEvents: [] };
      });
      const holdout: ReliabilityStudyTask[] = body.holdoutScenarioIds.map(id => {
        const s = bank.find(s => s.id === id);
        if (!s || s.reviewStatus !== 'verified' || !s.goldSource || !['json_atomic_fields', 'structured_contract'].includes(s.grader)
          || s.grader === 'structured_contract' && s.graderVersion !== 'structured_contract_v2') throw Error('STUDY_VERIFIED_LOCAL_TASK_REQUIRED');
        return { scenario: s, motherId: '', split: 'holdout', original: null, localEvents: localEvents(s), generationRequest: studyGenerationRequest(target.config, target.frozen.params, s.promptTemplate) };
      });
      if (new Set(holdout.map(t => t.scenario.grader)).size !== 2) throw Error('STUDY_TWO_LOCAL_FAMILIES_REQUIRED');
      const tasks = [...fit, ...holdout], partition = buildCalibrationPartition(tasks.map(t => t.scenario), CALIBRATION_FAMILY_SEED);
      for (const t of tasks) t.motherId = partition.entries.find(e => e.scenarioId === t.scenario.id)!.familyId;
      validateStudyPartitions(tasks);
      const extraction = holdout.find(t => t.scenario.grader === 'json_atomic_fields')!, event = extraction.localEvents.find(e => typeof e.expected === 'string');
      if (!event || event.path.length !== 1 || !extraction.scenario.promptTemplate.includes(event.expected as string)) throw Error('STUDY_LITERAL_CONTROL_SOURCE_REQUIRED');
      const id = `reliability-study-${randomUUID()}`, createdAt = new Date().toISOString();
      const plan: ReliabilityStudyPlan = { version: 'reliability-study-v1', id, parentRunId: loaded.run.id, createdAt,
        model: target.frozen, controlModel: control.frozen, tasks, auxiliaryCount: 5, originalIncludedInAuxiliary: false,
        purpose: 'representative_pilot', selectionRule: 'Frozen before additional outputs: reuse both parent math results (no failure filtering), one source-reviewed extraction task and one hard structured contract; K=5 each; two unseen-to-this-study holdout mothers. Existing task-bank development exposure is retained.',
        datasetVersion: snapshotHash(tasks.map(t => ({ scenario: t.scenario, original: t.original, split: t.split, motherId: t.motherId }))),
        scorerVersion: snapshotHash(tasks.map(t => [t.scenario.id, t.scenario.grader, t.scenario.graderVersion])), confidenceProtocol: 'post_answer_self_report_v1',
        modelVersionEvidence: body.modelVersionEvidence.trim(), maxCalls: 34,
        evidenceControl: { motherId: extraction.motherId, field: event.path[0], value: event.expected as string,
          conflictingValue: `${event.expected}（另一个值）`, evidenceRef: event.evidenceRef },
        mapping: { epsilon: 1e-6, regularization: .01, methodSelection: 'fixed_before_holdout',
          fitMotherIds: [...new Set(fit.map(t => t.motherId))], holdoutMotherIds: [...new Set(holdout.map(t => t.motherId))] } };
      const study: ReliabilityStudy = { id, planHash: snapshotHash(plan), plan, createdAt, updatedAt: createdAt, status: 'ready', report: null, error: null };
      loaded.store.createStudy(study); return { success: true, data: study };
    } catch (e) { return reply.code(400).send({ success: false, error: e instanceof Error && e.message.startsWith('STUDY_') ? e.message : 'STUDY_PLAN_PREPARATION_FAILED' }); }
  });
  app.post(`${base}/:studyId/start`, async (req, reply) => {
    const { id, studyId } = req.params as { id: string; studyId: string }, loaded = await load(id);
    const study = loaded?.store.getStudy(studyId);
    if (!loaded || !study || study.plan.parentRunId !== id) return reply.code(404).send({ success: false, error: 'Study not found' });
    if ((req.body as { expectedPlanHash?: string })?.expectedPlanHash !== study.planHash) return reply.code(409).send({ success: false, error: 'Frozen plan hash required' });
    if (active.has(id)) return reply.code(409).send({ success: false, error: 'Collection already active' });
    if (study.status === 'completed') return { success: true, data: study };
    const calls = loaded.store.listStudyCalls(study.id);
    if (calls.some(c => c.status !== 'complete')) return reply.code(409).send({ success: false, error: 'Interrupted or failed call retained; automatic replay disabled' });
    // Reserve before asynchronous connection reads, so a second start cannot enter.
    const ctrl = new AbortController(); active.set(id, ctrl);
    let configs;
    try {
      configs = await Promise.all([study.plan.model, study.plan.controlModel].map(async frozen => {
        const resolved = await model(frozen.id, frozen.params);
        if (resolved.frozen.identityHash !== frozen.identityHash) throw Error('STUDY_MODEL_CHANGED');
        return [frozen.id, resolved.config] as const;
      }));
    } catch { active.delete(id); return reply.code(409).send({ success: false, error: 'Frozen cloud configuration unavailable or changed' }); }
    study.status = 'running'; study.updatedAt = new Date().toISOString(); loaded.store.updateStudy(study);
    void executeReliabilityStudy({ study, store: loaded.store, models: new Map(configs), signal: ctrl.signal, caller,
      onProgress: () => { study.updatedAt = new Date().toISOString(); loaded.store.updateStudy(study); } })
      .then(report => { study.report = report; study.status = 'completed'; })
      .catch(e => { study.status = ctrl.signal.aborted ? 'cancelled' : 'failed'; study.error = e instanceof Error && /^STUDY_/.test(e.message) ? e.message : 'STUDY_EXECUTION_FAILED'; })
      .finally(() => { study.updatedAt = new Date().toISOString(); loaded.store.updateStudy(study); active.delete(id); });
    return { success: true, data: { id: study.id, status: study.status, maxCalls: study.plan.maxCalls } };
  });
  app.get(`${base}/:studyId/download`, async (req, reply) => {
    const { id, studyId } = req.params as { id: string; studyId: string }, loaded = await load(id), study = loaded?.store.getStudy(studyId);
    if (!study || study.plan.parentRunId !== id) return reply.code(404).send({ success: false, error: 'Study not found' });
    if (!study.report) return reply.code(409).send({ success: false, error: 'Study report is not complete; partial calls remain in evidence JSON' });
    return reply.type('text/markdown; charset=utf-8').header('Content-Disposition', 'attachment; filename="zxbench-reliability-study.md"').send(renderStudyMarkdown(study.report as ReliabilityStudyReport));
  });
  app.post(`${base}/:studyId/label-exclusions`, async (req, reply) => {
    const { id, studyId } = req.params as { id: string; studyId: string }, loaded = await load(id), study = loaded?.store.getStudy(studyId);
    if (!loaded || !study || study.plan.parentRunId !== id) return reply.code(404).send({ success: false, error: 'Study not found' });
    if (active.has(id) || study.status !== 'completed') return reply.code(409).send({ success: false, error: 'Review requires completed evidence' });
    const body = req.body as { taskId?: string; eventIds?: string[]; reason?: string; evidence?: string };
    const task = study.plan.tasks.find(t => t.scenario.id === body?.taskId);
    if (!task || !Array.isArray(body.eventIds) || !body.eventIds.length || new Set(body.eventIds).size !== body.eventIds.length
      || body.eventIds.some(e => e !== 'whole' && !task.localEvents.some(v => v.id === e))
      || typeof body.reason !== 'string' || body.reason.trim().length < 12 || typeof body.evidence !== 'string' || body.evidence.trim().length < 12)
      return reply.code(400).send({ success: false, error: 'Specify predeclared events and traceable label-dispute reasoning/evidence; this only excludes labels as unknown' });
    study.originalReport ??= study.report;
    study.labelExclusions = [...(study.labelExclusions ?? []), { taskId: task.scenario.id, eventIds: body.eventIds,
      reason: body.reason.trim(), evidence: body.evidence.trim(), createdAt: new Date().toISOString() }];
    study.report = excludeDisputedStudyLabels(study, study.originalReport as ReliabilityStudyReport, study.labelExclusions);
    study.updatedAt = new Date().toISOString(); loaded.store.updateStudy(study);
    return { success: true, data: study };
  });
}
