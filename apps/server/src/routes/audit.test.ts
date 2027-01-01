import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { readFileSync } from 'node:fs';
import { registerRoutes } from './index.js';
import { selectGoIter17Pack } from '../goIter17Pack.js';
import { callModel, createBenchmarkPack, runMultipleEvaluations, verifyBenchmarkPack } from '@zxbench/core';

const db = vi.hoisted(() => ({
  modelConfig: { findUnique: vi.fn(), findMany: vi.fn(), delete: vi.fn() },
  scenarioDefinition: { count: vi.fn(), findMany: vi.fn(), findUnique: vi.fn(), upsert: vi.fn() },
  evalRun: { create: vi.fn(), update: vi.fn(), findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), count: vi.fn(), findMany: vi.fn() },
  scenarioResult: { create: vi.fn(), update: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), deleteMany: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock('../index.js', () => ({ prisma: db }));
vi.mock('../calibration/store.js', () => ({ getCalibrationStore: vi.fn() }));
vi.mock('../calibration/intake.js', () => ({ intakeRuns: vi.fn() }));
vi.mock('../goIter17Pack.js', async original => ({ ...await original<object>(), selectGoIter17Pack: vi.fn() }));
vi.mock('@zxbench/core', async importOriginal => {
  const actual=await importOriginal<typeof import('@zxbench/core')>();
  return {...actual,callModel:vi.fn(actual.callModel),runMultipleEvaluations:vi.fn(),preflightPackImages:vi.fn(async()=>null)};
});
const model = { id: 'mock', name: 'mock', provider: 'openai', baseUrl: 'https://example.invalid', defaultParams: '{}', apiKey: null };
const releasedFixture = JSON.parse(readFileSync('data/scenarios/benchmark.json','utf8'))
  .find((s: any) => s.id === 'IF-CN-002');
const row = { ...releasedFixture, scoring: JSON.stringify(releasedFixture.scoring),
  requirements: JSON.stringify(releasedFixture.requirements), hiddenTests: JSON.stringify(releasedFixture.hiddenTests),
  tags: JSON.stringify(releasedFixture.tags) };
let app: FastifyInstance;
let saved: Map<string, Record<string, any>>;
beforeEach(async () => {
  vi.clearAllMocks(); saved = new Map(); app = Fastify();
  db.modelConfig.findUnique.mockResolvedValue(model);
  db.evalRun.findMany.mockResolvedValue([]);
  db.scenarioDefinition.findMany.mockResolvedValue([row]);
  db.scenarioResult.findMany.mockResolvedValue([]);
  db.scenarioResult.findFirst.mockResolvedValue(null);
  db.$transaction.mockImplementation(callback => callback(db));
  db.scenarioResult.create.mockImplementation(async ({ data }) => data);
  db.evalRun.create.mockImplementation(async ({ data }) => { saved.set(data.id, { ...data }); return { ...data }; });
  db.evalRun.update.mockImplementation(async ({ where, data }) => { const value = { ...saved.get(where.id), ...data }; saved.set(where.id, value); return value; });
  db.evalRun.findUnique.mockImplementation(async ({ where, include }) => {
    const run = saved.get(where.id);
    return run && include?.modelConfig ? { ...run, modelConfig: model } : run;
  });
  db.evalRun.findUniqueOrThrow.mockImplementation(async ({ where }) => saved.get(where.id));
  vi.mocked(runMultipleEvaluations).mockImplementation(async (scenario, options) => ({
    scenarioId: scenario.id, scenarioVersion: '1', scenarioHash: scenario.scenarioHash, dimension: scenario.dimension,
    modelOutput: 'answer', outputMetadata: { inputTokens: 1, outputTokens: 1 },
    totalScore: 100, axisScores: {}, safetyLevel: 'safe', evidence: [], formatParseSuccess: true,
    runCount: options.runsPerQuestion, scoreHistory: [100], verdictHistory: [], graderVersion: '1',
    startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), escalated: false, humanReviewRequired: false,
  } as any));
  await registerRoutes(app);
});
afterEach(async () => { await app.close(); });

describe('audited run API without network or real database', () => {
  it('previews the exact Go panel and counts only measured results from the frozen run', async () => {
    const {selectGoIter17Pack: realSelect} = await vi.importActual<typeof import('../goIter17Pack.js')>('../goIter17Pack.js');
    vi.mocked(selectGoIter17Pack).mockImplementationOnce(realSelect);
    const config = {benchmarkSuite:'go_six_60', go60Mode:'quick24'} as const;
    const pack = realSelect({...config} as any)!;
    const response = await app.inject({ method:'POST', url:'/api/runs/preview', payload:{config} });
    expect(response.json().data).toMatchObject({ count:24, benchmarkPackHash:pack.hash, config:{go60Mode:'quick24', judgeEnabled:false} });
    const [a,b] = pack.scenarios;
    const result = {scenarioId:a.id, id:'x', startedAt:new Date(), finishedAt:new Date(), totalScore:50,
      formatParseSuccess:true, modelOutput:'{}', axisScores:'{"go60_arm_minimum":0,"go60_arm_mean":50,"go60_expected_arms":2,"go60_valid_arms":2}',
      axisEvidence:'{}', outputMetadata:'{}', evidence:'[]', scoreHistory:'[50]', verdictHistory:'[]', environmentError:false};
    const run = { id:'test-go', status:'running', modelConfig:model, config:JSON.stringify(config),
      manifest:JSON.stringify({benchmarkPack:pack}), results:[result,
        {...result,id:'y',scenarioId:b.id,totalScore:0,evidence:'["GRADING_UNAVAILABLE: missing trace"]'}] };
    db.evalRun.findUnique.mockResolvedValueOnce(run).mockResolvedValueOnce(run);
    const saved = await app.inject({ method:'GET', url:'/api/runs/test-go' });
    expect(saved.statusCode,saved.body).toBe(200);
    expect(saved.json().data.go60[0]).toMatchObject({count:4,completed:1,unmeasured:1,average:50,minimumAverage:0});
    const live = await app.inject({method:'GET',url:'/api/go-six-60/runs/test-go'});
    expect(live.json().data.go60).toEqual(saved.json().data.go60);
    expect(live.json().data.config).toEqual(config);
    expect(live.body).not.toMatch(/modelOutput|reasoningContent|expectedAnswer|apiKey|manifest/);
    expect(db.evalRun.findUnique.mock.lastCall?.[0].select.results.select).not.toHaveProperty('reasoningContent');
    db.evalRun.findUnique.mockResolvedValueOnce({...run,config:'{}'});
    expect((await app.inject({method:'GET',url:'/api/go-six-60/runs/test-go'})).statusCode).toBe(404);
    const catalog = (await app.inject({method:'GET',url:'/api/go-six-60'})).json().data;
    expect(catalog.count).toBe(60);
    expect(catalog.modes[2]).toMatchObject({mode:'quick24', hash:pack.hash, count:24, firstCalls:44, maxCalls:48});
    expect(callModel).not.toHaveBeenCalled();
  });
  it('reports Go preview with its own scope and frozen pack hash', async () => {
    const pack = createBenchmarkPack([{ ...releasedFixture, id: 'GO-fixture' }]);
    vi.mocked(selectGoIter17Pack).mockReturnValueOnce(pack);
    const response = await app.inject({ method: 'POST', url: '/api/runs/preview',
      payload: { config: { benchmarkSuite: 'go_six' } } });
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    expect(data).toMatchObject({ benchmarkSuite: 'go_six', benchmarkPackHash: pack.hash, scenarioIds: ['GO-fixture'] });
    expect(data).not.toHaveProperty('releaseId');
    expect(db.scenarioDefinition.findMany).not.toHaveBeenCalled();
  });
  it('streams multi-batch run lists and applies the status filter to the ID snapshot', async () => {
    const ids = Array.from({ length: 19 }, (_, i) => ({ id: String(i) }));
    db.evalRun.findMany.mockResolvedValueOnce(ids);
    for (let i = 0; i < ids.length; i += 8) {
      db.evalRun.findMany.mockResolvedValueOnce(ids.slice(i, i + 8).map(row => ({
        ...row, config: '{}', manifest: '{"frozen":true}', modelConfig: model, results: [],
      })));
    }
    const response = await app.inject({ method: 'GET', url: '/api/runs?status=completed' });
    expect(db.evalRun.findMany.mock.calls[0][0]).toMatchObject({ where: { status: 'completed' }, select: { id: true } });
    expect(response.json().data.map((run: { id: string }) => run.id)).toEqual(ids.map(row => row.id));
    expect(response.json().data[18].manifest).toEqual({ frozen: true });
    expect(db.evalRun.findMany).toHaveBeenCalledTimes(4);
  });
  it('recomputes historical list costs from latest rows after retry, without old-summary token fallback', async () => {
    const original = { id: 'old', scenarioId: 'a', startedAt: '2026-09-01', finishedAt: '2026-09-01', outputMetadata: '{"inputTokens":1,"outputTokens":100,"inferenceMs":1000}' };
    const latest = { ...original, id: 'new', finishedAt: '2026-09-02', outputMetadata: '{"inputTokens":1,"outputTokens":200,"inferenceMs":2000}' };
    const untimed = { ...original, id: 'untimed', scenarioId: 'b', outputMetadata: '{"inputTokens":1,"outputTokens":900}' };
    db.evalRun.findMany.mockResolvedValue([{ id: 'history', config: '{}', manifest: null, summary: '{"totalOutputTokens":99999,"engineeringFailures":{"total":2}}', modelConfig: model, results: [original, latest, untimed] }]);
    const response = await app.inject({ method: 'GET', url: '/api/runs' });
    expect(response.statusCode).toBe(200);
    expect(response.json().data[0].summary).toMatchObject({ totalOutputTokens: 1100, timedOutputTokens: 200, candidateTokensPerSecond: 100, timingCoverage: .5, engineeringFailures: { total: 2 }, consumedCandidateMetrics: { totalOutputTokens: 1200 } });
  });
  it('serves the public 66-question office sample and counts its eleven dimensions', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/scenarios/anchor-pack/office' });
    expect(response.statusCode).toBe(200);
    const pack = response.json().data;
    expect(pack.generalIds).toHaveLength(60);
    expect(pack.officeIds).toHaveLength(6);
    const counts = new Map<string, number>();
    for (const { displayDimension } of pack.entries) {
      counts.set(displayDimension, (counts.get(displayDimension) ?? 0) + 1);
    }
    expect(counts.size).toBe(11);
    expect([...counts.values()]).toEqual(Array<number>(11).fill(6));
    const bank = JSON.parse(readFileSync('data/scenarios/benchmark.json', 'utf8'));
    for (const entry of pack.entries.filter((entry: any) => entry.dimension !== 'office')) {
      const row = bank.find((scenario: any) => scenario.id === entry.id);
      expect(row?.scenarioHash).toBe(entry.scenarioHash);
      expect(row.requirements?.requiresLocalMaterial).not.toBe(true);
    }
  });
  it('routes both the WebUI office selector and its old alias to the composite leaderboard', async () => {
    for (const scoring of ['office-composite-v1', 'office-composite-pooled-v2']) {
      const result = (await app.inject({method:'GET', url:'/api/leaderboard?scoring=' + scoring})).json();
      expect(result.scoring).toBe('office-composite-pooled-v2');
      expect(result.data).toEqual([]);
    }
  });

  it('preview and single/batch creation freeze the same difficulty-selected IDs and hash', async () => {
    db.modelConfig.findMany.mockResolvedValue([model, { ...model, id: 'mock2' }]);
    const hard = JSON.parse(readFileSync('data/scenarios/benchmark.json','utf8')).find((s: any) => s.dimension === 'instruction_following' && s.difficulty === 'hard');
    db.scenarioDefinition.findMany.mockResolvedValue([row, { ...hard, scoring: JSON.stringify(hard.scoring), requirements: JSON.stringify(hard.requirements) }]);
    const payload = { config: { scenarioIds: [hard.id] }, difficultyIds: ['hard'], dimensionIds: [], modelConfigId: 'mock', modelConfigIds: ['mock', 'mock2'] };
    const preview = await app.inject({ method: 'POST', url: '/api/runs/preview', payload });
    expect(preview.statusCode, preview.body).toBe(200);
    expect(preview.json().data.scenarioIds).toEqual([hard.id]);
    const single = await app.inject({ method: 'POST', url: '/api/runs', payload });
    expect(single.statusCode, single.body).toBe(200);
    await vi.waitFor(() => expect(saved.get(single.json().data.id)?.status).toBe('completed'));
    const batch = await app.inject({ method: 'POST', url: '/api/runs/batch', payload });
    expect(batch.statusCode, batch.body).toBe(200);
    await vi.waitFor(() => expect([...saved.values()].every(r => r.status === 'completed')).toBe(true));
    for (const run of saved.values()) {
      expect(JSON.parse(run.config).difficultyFilter).toEqual(['hard']);
      expect(JSON.parse(run.manifest).benchmarkPack.hash).toBe(preview.json().data.hash);
    }
  });
  it.each(['/api/runs/preview', '/api/runs', '/api/runs/batch'])('rejects invalid difficulty enum in %s', async url => {
    const res = await app.inject({ method: 'POST', url, payload: { modelConfigId: 'mock', modelConfigIds: ['mock'], difficultyIds: ['impossible'] } });
    expect(res.statusCode).toBe(400);
    expect(db.evalRun.create).not.toHaveBeenCalled();
  });
  it('gives friendly model reference feedback and keeps database race protection', async () => {
    db.evalRun.count.mockResolvedValue(3);
    const referenced = await app.inject({ method: 'DELETE', url: '/api/models/mock' });
    expect(referenced.statusCode).toBe(409);
    expect(referenced.json().error).toContain('3');
    expect(db.modelConfig.delete).not.toHaveBeenCalled();
    db.evalRun.count.mockResolvedValue(0);
    db.modelConfig.delete.mockRejectedValue({ code: 'P2003' });
    const race = await app.inject({ method: 'DELETE', url: '/api/models/mock' });
    expect(race.statusCode).toBe(409);
    expect(race.json().error).toContain('引用');
    db.evalRun.findMany.mockResolvedValue([{ config: '{"judgeModelConfigId":"mock"}' }]);
    const judge = await app.inject({ method: 'DELETE', url: '/api/models/mock' });
    expect(judge.statusCode).toBe(409);
    expect(judge.json().error).toContain('Judge');
  });
  it('includes all released default extension questions through the official create-run API', async () => {
    const { readFileSync } = await import('node:fs');
    const bank = JSON.parse(readFileSync('data/scenarios/benchmark.json', 'utf8'));
    // 2026-09-16: ten coverage items were retired for cross-run saturation, so only the
    // remaining valid default extension questions are eligible for an official run.
    const additions = bank.filter((s: any) => s.grader === 'challenge_extension'
      && !s.requirements?.developmentShadow && s.status === 'valid');
    db.scenarioDefinition.findMany.mockResolvedValue(additions.map((s: any) => ({ ...s,
      scoring: JSON.stringify(s.scoring), requirements: JSON.stringify(s.requirements),
      hiddenTests: JSON.stringify(s.hiddenTests), tags: JSON.stringify(s.tags),
      goldVerifiedAt: s.goldVerifiedAt ? new Date(s.goldVerifiedAt) : null,
    })));
    const response = await app.inject({ method: 'POST', url: '/api/runs', payload: {
      modelConfigId: 'mock', config: { evaluationMode: 'official', scenarioIds: additions.map((s: any) => s.id) },
    } });
    expect(response.statusCode, response.body).toBe(200);
    const id = response.json().data.id;
    await vi.waitFor(() => expect(saved.get(id)?.status).toBe('completed'));
    const calledIds = vi.mocked(runMultipleEvaluations).mock.calls.map(call => call[0].id);
    expect(calledIds.sort()).toEqual(additions.map((s: any) => s.id).sort());
    expect(calledIds).toHaveLength(additions.length);
    expect(JSON.parse(saved.get(id)!.manifest).benchmarkPack.scenarios).toHaveLength(additions.length);
  });
  it('keeps the published project repair questions in official scope', async () => {
    const { readFileSync } = await import('node:fs');
    const bank = JSON.parse(readFileSync('data/scenarios/benchmark.json', 'utf8'));
    const projects = bank.filter((s: any) => s.grader === 'project_repair');
    expect(projects.length).toBeGreaterThan(0);
    db.scenarioDefinition.findMany.mockResolvedValue(projects.map((s: any) => ({ ...s,
      scoring: JSON.stringify(s.scoring), requirements: JSON.stringify(s.requirements),
      hiddenTests: JSON.stringify(s.hiddenTests), tags: JSON.stringify(s.tags),
      goldVerifiedAt: s.goldVerifiedAt ? new Date(s.goldVerifiedAt) : null,
    })));
    const response = await app.inject({ method: 'POST', url: '/api/runs', payload: {
      modelConfigId: 'mock', config: { evaluationMode: 'official', scenarioIds: projects.map((s: any) => s.id) },
    } });
    expect(response.statusCode, response.body).toBe(200);
    const id = response.json().data.id;
    await vi.waitFor(() => expect(saved.get(id)?.status).toBe('completed'));
    expect(vi.mocked(runMultipleEvaluations).mock.calls.map(call => call[0].id).sort())
      .toEqual(projects.map((s: any) => s.id).sort());
  });
  it.each(['RM-CN-004', 'RM-CN-013'])('blocks obsolete or disputed frozen math retries without a live definition: %s', async scenarioId => {
    const frozen = { ...row, id: scenarioId, dimension: 'reasoning_math', grader: 'exact_answer_line',
      scenarioVersion: '2.0.1', graderVersion: 'exact_answer_v2', scoring: { type: 'exact_answer_line' }, requirements: { answer: 1 } };
    const benchmarkPack = createBenchmarkPack([frozen as any]);
    saved.set('old-math', { id: 'old-math', modelConfig: model, config: '{}', manifest: JSON.stringify({ benchmarkPack }) });
    db.scenarioDefinition.findUnique.mockResolvedValue(null);
    const res = await app.inject({ method: 'POST', url: `/api/runs/old-math/results/${scenarioId}/retry`, payload: {} });
    expect(res.statusCode).toBe(409);
    expect(runMultipleEvaluations).not.toHaveBeenCalled();
  });
  it('enforces the fixed 60-minute cap on new runs and single-question retries', async () => {
    db.scenarioDefinition.findUnique.mockResolvedValue(row);
    const created = await app.inject({ method: 'POST', url: '/api/runs', payload: {
      modelConfigId: 'mock', config: { scenarioIds: [row.id], constraints: { hardTimeLimitMs: 1_800_000 } },
    } });
    expect(created.statusCode, created.body).toBe(200);
    const id = created.json().data.id;
    await vi.waitFor(() => expect(saved.get(id)?.status).toBe('completed'));
    const retried = await app.inject({ method: 'POST', url: `/api/runs/${id}/results/${row.id}/retry` });
    expect(retried.statusCode, retried.body).toBe(200);
    expect(vi.mocked(runMultipleEvaluations).mock.calls.map(([, options]) => options.constraints?.hardTimeLimitMs))
      .toEqual([3_600_000, 3_600_000]);
    expect(JSON.parse(saved.get(id)!.config).constraints.hardTimeLimitMs).toBe(3_600_000);
    expect(db.scenarioResult.deleteMany).not.toHaveBeenCalled();
  });

  it('overrides a legacy 600-second retry cap without rewriting the stored run', async () => {
    const config = JSON.stringify({ inferenceProtocolVersion: 1, constraints: { hardTimeLimitMs: 600_000 } });
    saved.set('legacy-time-limit', { id: 'legacy-time-limit', config, manifest: null });
    db.scenarioDefinition.findUnique.mockResolvedValue(row);
    const response = await app.inject({ method: 'POST', url: `/api/runs/legacy-time-limit/results/${row.id}/retry` });
    expect(response.statusCode, response.body).toBe(200);
    expect(vi.mocked(runMultipleEvaluations).mock.calls[0][1].constraints?.hardTimeLimitMs).toBe(3_600_000);
    expect(saved.get('legacy-time-limit')!.config).toBe(config);
  });

  it('uses the versioned, explicitly enabled Judge route for released prose without enabling it for executable or rule-scored tasks', async () => {
    const s = JSON.parse(readFileSync('data/scenarios/benchmark.json','utf8')).find((q:any)=>q.id==='HP-039');
    const prose = { ...s, scoring:JSON.stringify(s.scoring), requirements:JSON.stringify(s.requirements), tags:JSON.stringify(s.tags) };
    const ruleSource=JSON.parse(readFileSync('data/scenarios/benchmark.json','utf8')).find((q:any)=>q.id==='SO-CN-010');
    const rule={...ruleSource,scoring:JSON.stringify(ruleSource.scoring),requirements:JSON.stringify(ruleSource.requirements),tags:JSON.stringify(ruleSource.tags)};
    db.scenarioDefinition.findMany.mockResolvedValue([row,prose,rule]);
    db.scenarioDefinition.findUnique.mockResolvedValue(prose);
    const judge={...model,id:'judge',modelType:'judge',reasoningModel:false};
    db.modelConfig.findUnique.mockImplementation(async ({where})=>where.id===judge.id?judge:model);
    vi.mocked(callModel).mockResolvedValueOnce({content:'OK'} as Awaited<ReturnType<typeof callModel>>);
    const request = await app.inject({method:'POST',url:'/api/runs',payload:{modelConfigId:'mock',judgeModelConfigId:judge.id,
      config:{scenarioIds:[row.id,s.id,rule.id],judgeEnabled:true}}});
    expect(request.statusCode,request.body).toBe(200);
    const id=request.json().data.id;
    await vi.waitFor(()=>expect(saved.get(id)?.status).toBe('completed'));
    expect(s.scenarioVersion).toMatch(/\+reviewed-judge-v1$/);
    const byId=new Map(vi.mocked(runMultipleEvaluations).mock.calls.map(([spec,options])=>[spec.id,[spec.scenarioVersion,options.evalConfig.judgeEnabled]]));
    expect(byId.get(s.id)).toEqual([s.scenarioVersion,true]);
    expect(byId.get(row.id)?.[1]).toBe(true);
    expect(byId.get(rule.id)?.[1]).toBe(false);
    const retry=await app.inject({method:'POST',url:`/api/runs/${id}/results/${s.id}/retry`});
    expect(retry.statusCode,retry.body).toBe(200);
    expect(vi.mocked(runMultipleEvaluations).mock.calls.at(-1)?.[1].evalConfig.judgeEnabled).toBe(true);
  });

  it('returns an unmeasured retry outcome instead of a measured zero in every dimension', async () => {
    const evaluate=vi.mocked(runMultipleEvaluations).getMockImplementation()!;
    vi.mocked(runMultipleEvaluations).mockImplementationOnce(async (...args) => ({
      ...await evaluate(...args), environmentError: true, totalScore: 0, evidence: ['GRADING_UNAVAILABLE: failed Judge'],
    }));
    saved.set('retry-unmeasured',{id:'retry-unmeasured',config:'{"inferenceProtocolVersion":1}',manifest:null});
    db.scenarioDefinition.findUnique.mockResolvedValue(row);
    const response=await app.inject({method:'POST',url:`/api/runs/retry-unmeasured/results/${row.id}/retry`});
    expect(response.statusCode,response.body).toBe(200);
    expect(response.json().data).toMatchObject({totalScore:0,passed:null,measurement:{measured:false,state:'scoring_unmeasured'}});
  });

  it('retains a measured result when retry only produces an unavailable-Judge placeholder', async () => {
    const evaluate = vi.mocked(runMultipleEvaluations).getMockImplementation()!;
    vi.mocked(runMultipleEvaluations).mockImplementationOnce(async (...args) => ({
      ...await evaluate(...args), environmentError: true, totalScore: 0, evidence: ['GRADING_UNAVAILABLE: failed Judge'],
    }));
    saved.set('retry-with-old-score', { id: 'retry-with-old-score', config: '{"inferenceProtocolVersion":1}', manifest: null });
    db.scenarioDefinition.findUnique.mockResolvedValue(row);
    db.scenarioResult.findFirst.mockResolvedValue({ environmentError: false, evidence: '[]', modelOutput: 'measured answer' });
    const response = await app.inject({ method: 'POST', url: `/api/runs/retry-with-old-score/results/${row.id}/retry` });
    expect(response.statusCode, response.body).toBe(422);
    expect(response.json().error).toContain('GRADING_UNAVAILABLE:');
    expect(db.scenarioResult.deleteMany).not.toHaveBeenCalled();
    expect(db.scenarioResult.create).not.toHaveBeenCalled();
  });

  it('excludes unscored rows and counts only explicit hallucination labels in the report', async () => {
    const fixture = (scenarioId: string, totalScore: number, evidence: string[], environmentError = false) => ({
      scenarioId, totalScore, environmentError, dimension: 'hallucination_resistance', axisScores: '{}',
      evidence: JSON.stringify(evidence), formatParseSuccess: true, startedAt: new Date(), finishedAt: new Date(),
    });
    const results = [
      fixture('judge-failed', 0, ['GRADING_UNAVAILABLE: semantic rubric requires Judge'], true),
      fixture('hx3-pass', 100, ['PROGRESSIVE_PART: earned=20/20']),
      fixture('hx3-timeout', 0, ['HARD_TIME_LIMIT: Model call timed out after 600000ms']),
      fixture('labeled-hallucination', 0, ['HALLUCINATION_LABEL:hallucination']),
    ];
    db.scenarioDefinition.findMany.mockResolvedValue(results.map(({ scenarioId }) => ({
      id: scenarioId, dimension: 'hallucination_resistance', difficulty: 'hard', requirements: scenarioId.includes('hx3') ? '{}' : '{"answerability":"ANSWERABLE"}',
    })));
    db.scenarioResult.findMany.mockResolvedValue(results);
    db.scenarioDefinition.count.mockResolvedValue(results.length);
    saved.set('hallucination-report', { id: 'hallucination-report', config: '{}', manifest: null });
    const response = await app.inject({ method: 'GET', url: '/api/runs/hallucination-report/report' });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().data.hallucinationStats).toMatchObject({
      hrs: 33.3, measuredCount:3, unmeasuredCount:1, answerableCount: 0, labelDistribution: { hallucination: 1, unknown: 3 },
    });
  });

  it('retains limit and unscored status when rebuilding live progress from saved results', async () => {
    const timestamp = new Date();
    const base = { dimension: 'hallucination_resistance', totalScore: 0, safetyLevel: 'safe',
      startedAt: timestamp, finishedAt: timestamp };
    db.evalRun.findUnique.mockResolvedValue({ id: 'progress-after-restart', status: 'completed', results: [
      { ...base, scenarioId: 'deadline', reasoningLimitExceeded: true, evidence: '["HARD_TIME_LIMIT: reached"]' },
      { ...base, scenarioId: 'judge', environmentError: true, evidence: '["GRADING_UNAVAILABLE: failed Judge"]' },
      { ...base, scenarioId: 'docker', environmentError: true, evidence: '["ENVIRONMENT_ERROR: Docker engine unavailable"]' },
    ] });
    const response = await app.inject({ method: 'GET', url: '/api/runs/progress-after-restart/progress' });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().data.recentResults).toEqual(expect.arrayContaining([
      expect.objectContaining({ scenarioId: 'deadline', stage: 'reasoning_limit', error: 'HARD_TIME_LIMIT: reached' }),
      expect.objectContaining({ scenarioId: 'judge', stage: 'scoring_unmeasured', environmentError: false }),
      expect.objectContaining({ scenarioId: 'docker', stage: 'environment_error', environmentError: true }),
    ]));
  });

  it('saves an answer before pausing on Docker loss, without generating it again on resume', async () => {
    const evaluate = vi.mocked(runMultipleEvaluations).getMockImplementation()!;
    vi.mocked(runMultipleEvaluations).mockImplementation(async (...args) => ({
      ...await evaluate(...args), environmentError: true,
      evidence: ['ENVIRONMENT_ERROR: docker daemon unreachable'],
    }));
    const res = await app.inject({ method: 'POST', url: '/api/runs', payload: { modelConfigId: 'mock', scenarioIds: [row.id] } });
    const id = res.json().data.id;
    await vi.waitFor(() => expect(saved.get(id)?.status).toBe('paused'));
    expect(db.scenarioResult.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ modelOutput: 'answer', environmentError: true }) }));
    db.scenarioResult.findMany.mockResolvedValue([{ scenarioId: row.id, dimension: row.dimension, totalScore: 100, environmentError: true }]);
    const resumed = await app.inject({ method: 'POST', url: `/api/runs/${id}/resume`, payload: {} });
    expect(resumed.statusCode).toBe(200);
    await vi.waitFor(() => expect(saved.get(id)?.status).toBe('completed'));
    expect(runMultipleEvaluations).toHaveBeenCalledTimes(1);
  });
  it.each(['thrown', 'captured', 'unloaded stream', 'loaded stream'] as const)('pauses on a %s Basalt interruption without saving a zero', async mode => {
    const evaluate = vi.mocked(runMultipleEvaluations).getMockImplementation()!;
    const failure = 'Model API error 503: Qwen4 requires POST /v1/load with manual=true';
    const isStream = mode === 'unloaded stream' || mode === 'loaded stream';
    const backend = vi.fn().mockResolvedValue(Response.json({ service: 'basalt', manual_load_only: true, loaded: mode === 'loaded stream', loading: false }));
    if (mode === 'thrown') vi.mocked(runMultipleEvaluations).mockRejectedValueOnce(new Error(failure));
    else if (mode === 'captured') vi.mocked(runMultipleEvaluations).mockImplementationOnce(async (...args) => ({
      ...await evaluate(...args), environmentError: true,
      outputMetadata: { inputTokens: 0, outputTokens: 0, executionWorldTrace: { failure } },
    } as any));
    else {
      const localModel = { ...model, baseUrl: 'http://127.0.0.1:8280/v1' };
      db.modelConfig.findUnique.mockResolvedValue(localModel);
      db.evalRun.findUnique.mockImplementation(async ({ where, include }) => {
        const run = saved.get(where.id);
        return run && include?.modelConfig ? { ...run, modelConfig: localModel } : run;
      });
      vi.stubGlobal('fetch', backend);
      vi.mocked(runMultipleEvaluations).mockImplementationOnce(async (...args) => ({
        ...await evaluate(...args), modelOutput: '',
        outputMetadata: { inputTokens: 0, outputTokens: 0, generationDiagnostics: [{ stopSource: 'stream_eof' }] },
      } as any));
    }
    try {
      const response = await app.inject({ method: 'POST', url: '/api/runs', payload: { modelConfigId: 'mock', scenarioIds: [row.id] } });
      const id = response.json().data.id;
      await vi.waitFor(() => expect(saved.get(id)?.status).toBe('paused'));
      expect(db.scenarioResult.create).not.toHaveBeenCalled();
      const reasons = {
        'thrown': 'manual=true', 'captured': 'manual=true', 'unloaded stream': 'Basalt engine is no longer loaded',
        'loaded stream': 'Basalt response stream ended before returning an answer',
      };
      expect(JSON.parse(saved.get(id)!.summary).pauseReason).toContain(reasons[mode]);
      if (isStream) expect(backend).toHaveBeenCalledOnce();
      const resumed = await app.inject({ method: 'POST', url: `/api/runs/${id}/resume`, payload: {} });
      expect(resumed.statusCode).toBe(200);
      await vi.waitFor(() => expect(saved.get(id)?.status).toBe('completed'));
      expect(db.scenarioResult.create).toHaveBeenCalledOnce();
    } finally {
      if (isStream) vi.unstubAllGlobals();
    }
  });
  it('pauses a refused candidate call without saving a result, then retries it', async () => {
    const cause = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:8080'), { code: 'ECONNREFUSED' });
    vi.mocked(runMultipleEvaluations).mockRejectedValueOnce(
      new Error('Model request failed: fetch failed (ECONNREFUSED: connect ECONNREFUSED 127.0.0.1:8080)',
        { cause: new TypeError('fetch failed', { cause }) }));
    const response = await app.inject({ method: 'POST', url: '/api/runs', payload: {
      modelConfigId: 'mock', scenarioIds: [row.id], config: { parallelism: 1 },
    } });
    expect(response.statusCode, response.body).toBe(200);
    const id = response.json().data.id;
    await vi.waitFor(() => expect(saved.get(id)?.status).toBe('paused'));
    expect(db.scenarioResult.create).not.toHaveBeenCalled();
    expect(JSON.parse(saved.get(id)!.summary).pauseReason).toContain('CANDIDATE_CONNECTION_REFUSED');
    const resumed = await app.inject({ method: 'POST', url: `/api/runs/${id}/resume`, payload: {} });
    expect(resumed.statusCode, resumed.body).toBe(200);
    await vi.waitFor(() => expect(saved.get(id)?.status).toBe('completed'));
    expect(runMultipleEvaluations).toHaveBeenCalledTimes(2);
    expect(db.scenarioResult.create).toHaveBeenCalledOnce();
  });

  it('only reopens a completed historical run with explicit recovery and preserves measured rows', async () => {
    const preserved = { ...releasedFixture, id: 'saved-zero' };
    const frozen = createBenchmarkPack([releasedFixture, preserved]);
    const runId = 'legacy-connection';
    const date = new Date('2026-12-08');
    const base = { dimension: row.dimension, totalScore: 0, modelOutput: '', scenarioVersion: '1',
      safetyLevel: 'safe', startedAt: date, finishedAt: date, judgeScore: null, deterministicScore: null };
    const rows = [
      { ...base, id: 'refusal-row', scenarioId: releasedFixture.id, environmentError: true, graderVersion: 'n/a', outputMetadata: JSON.stringify({
        error: 'Model request failed: fetch failed (ECONNREFUSED: connect ECONNREFUSED 127.0.0.1:8080)',
        hadPartialOutput: false, outputTokens: 0, finishReason: 'error',
      }) },
      { ...base, id: 'graded-row', scenarioId: preserved.id, environmentError: false, graderVersion: preserved.graderVersion, outputMetadata: '{}' },
    ];
    db.scenarioResult.findMany.mockResolvedValue(rows);
    saved.set(runId, { id: runId, status: 'completed', config: JSON.stringify({ inferenceProtocolVersion: 1, parallelism: 1 }),
      manifest: JSON.stringify({ benchmarkPack: frozen }) });
    const url = `/api/runs/${runId}/resume`;
    expect((await app.inject({ method: 'POST', url, payload: {} })).statusCode).toBe(400);
    const recovered = await app.inject({ method: 'POST', url, payload: { recoverConnectionRefusals: true } });
    expect(recovered.statusCode, recovered.body).toBe(200);
    await vi.waitFor(() => expect(db.scenarioResult.create).toHaveBeenCalledOnce());
    expect(vi.mocked(runMultipleEvaluations).mock.calls.map(([scenario]) => scenario.id)).toEqual([releasedFixture.id]);
    expect(db.scenarioResult.deleteMany).not.toHaveBeenCalled();
    expect(rows[1].totalScore).toBe(0);
    await vi.waitFor(() => expect(saved.get(runId)?.status).toBe('completed'));
  });

  it('explains why an old connection failure cannot be retried without altering historical attempts', async () => {
    const runId = 'legacy-without-inference-version';
    const refusal = 'Model request failed: fetch failed (ECONNREFUSED: connect ECONNREFUSED 127.0.0.1:8080)';
    const date = new Date('2026-12-08');
    saved.set(runId,{id:runId,status:'completed',config:'{}',manifest:null});
    db.scenarioResult.findMany.mockResolvedValueOnce([{
      id:'legacy-error',evalRunId:runId,scenarioId:releasedFixture.id,dimension:row.dimension,
      modelOutput:'',environmentError:true,scenarioVersion:'1',graderVersion:'n/a',totalScore:0,
      evidence:JSON.stringify(['Evaluation failed: '+refusal]),outputMetadata:JSON.stringify({error:refusal,hadPartialOutput:false}),
      startedAt:date,finishedAt:date,safetyLevel:'safe',axisScores:'{}',scoreHistory:'[]',verdictHistory:'[]',
    }]);
    const response = await app.inject({url:'/api/runs/'+runId+'/group-results'});
    expect(response.statusCode,response.body).toBe(200);
    expect(response.json().data).toMatchObject({connectionRecoveryCount:0,connectionRecoveryBlock:'legacy_protocol'});
    const resume = await app.inject({method:'POST',url:'/api/runs/'+runId+'/resume',payload:{recoverConnectionRefusals:true}});
    expect(resume.statusCode).toBe(409);
    expect(runMultipleEvaluations).not.toHaveBeenCalled();
    expect(db.scenarioResult.create).not.toHaveBeenCalled();
    expect(db.scenarioResult.update).not.toHaveBeenCalled();
  });

  it('keeps a Docker-blocked question in the queue and retries it after resume', async () => {
    const evaluate = vi.mocked(runMultipleEvaluations).getMockImplementation()!;
    vi.mocked(runMultipleEvaluations).mockRejectedValueOnce(new Error('DOCKER_NOT_READY: startup failed')).mockImplementation(evaluate);
    const res = await app.inject({ method: 'POST', url: '/api/runs', payload: { modelConfigId: 'mock', scenarioIds: [row.id] } });
    const id = res.json().data.id;
    await vi.waitFor(() => expect(saved.get(id)?.status).toBe('paused'));
    expect(db.scenarioResult.create).not.toHaveBeenCalled();
    expect(JSON.parse(saved.get(id)!.summary).pauseReason).toContain('DOCKER_NOT_READY');
    const resumed = await app.inject({ method: 'POST', url: `/api/runs/${id}/resume`, payload: {} });
    expect(resumed.statusCode).toBe(200);
    await vi.waitFor(() => expect(saved.get(id)?.status).toBe('completed'));
    expect(runMultipleEvaluations).toHaveBeenCalledTimes(2);
    expect(db.scenarioResult.create).toHaveBeenCalledTimes(1);
  });
  it('editing a reviewed question clears its verification before future official runs', async () => {
    db.scenarioDefinition.findUnique.mockResolvedValue({ ...row, reviewStatus: 'verified', goldVerifiedAt: new Date('2026-09-01') });
    db.scenarioDefinition.upsert.mockImplementation(async ({ update }) => ({ ...row, ...update }));
    const res = await app.inject({ method: 'POST', url: '/api/scenarios', payload: { ...row, scoring: {}, requirements: { constraints: [] }, promptTemplate: 'changed task' } });
    expect(res.statusCode).toBe(200);
    expect(db.scenarioDefinition.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: expect.objectContaining({ reviewStatus: 'unreviewed', goldVerifiedAt: null }) }));
  });
  it('allows a frozen public item in an official run', async () => {
    const { readFileSync } = await import('node:fs');
    const released = JSON.parse(readFileSync('data/scenarios/benchmark.json', 'utf8'))[0];
    const frozen = { ...released, scoring: JSON.stringify(released.scoring),
      requirements: JSON.stringify(released.requirements), hiddenTests: JSON.stringify(released.hiddenTests),
      tags: JSON.stringify(released.tags), goldVerifiedAt: released.goldVerifiedAt ? new Date(released.goldVerifiedAt) : null };
    db.scenarioDefinition.findMany.mockResolvedValue([frozen]);
    const res = await app.inject({ method: 'POST', url: '/api/runs', payload: { modelConfigId: 'mock', config: { evaluationMode: 'official', scenarioIds: [released.id] } } });
    expect(res.statusCode).toBe(200);
    const id = res.json().data.id;
    await vi.waitFor(() => expect(saved.get(id)?.status).toBe('completed'));
    expect(runMultipleEvaluations).toHaveBeenCalledWith(expect.objectContaining({ id: released.id }), expect.anything());
  });
  it('excludes stale valid database rows from an official run', async () => {
    const { readFileSync } = await import('node:fs');
    const released = JSON.parse(readFileSync('data/scenarios/benchmark.json', 'utf8'))[0];
    const dbReleased = { ...released, scoring: JSON.stringify(released.scoring),
      requirements: JSON.stringify(released.requirements), hiddenTests: JSON.stringify(released.hiddenTests),
      tags: JSON.stringify(released.tags), goldVerifiedAt: released.goldVerifiedAt ? new Date(released.goldVerifiedAt) : null };
    db.scenarioDefinition.findMany.mockResolvedValue([dbReleased, { ...row, id: 'CR2-STALE-001' }]);
    const res = await app.inject({ method: 'POST', url: '/api/runs', payload: { modelConfigId: 'mock', config: { evaluationMode: 'official', scenarioIds: [released.id] } } });
    expect(res.statusCode).toBe(200);
    const id = res.json().data.id;
    await vi.waitFor(() => expect(saved.get(id)?.status).toBe('completed'));
    expect(vi.mocked(runMultipleEvaluations).mock.calls.map((call) => call[0].id)).toEqual([released.id]);
    expect(JSON.parse(saved.get(id)!.manifest).benchmarkPack.scenarios).toHaveLength(1);
  });
  it('rejects a released ID whose database content hash is out of sync', async () => {
    const { readFileSync } = await import('node:fs');
    const released = JSON.parse(readFileSync('data/scenarios/benchmark.json', 'utf8'))[0];
    db.scenarioDefinition.findMany.mockResolvedValue([{ ...released, scenarioHash: 'stale-content-hash',
      scoring: JSON.stringify(released.scoring), requirements: JSON.stringify(released.requirements),
      hiddenTests: JSON.stringify(released.hiddenTests), tags: JSON.stringify(released.tags),
      goldVerifiedAt: released.goldVerifiedAt ? new Date(released.goldVerifiedAt) : null }]);
    const res = await app.inject({ method: 'POST', url: '/api/runs', payload: {
      modelConfigId: 'mock', config: { evaluationMode: 'official', scenarioIds: [released.id] },
    } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain('out of sync');
    expect(db.evalRun.create).not.toHaveBeenCalled();
  });
  it('rejects an explicit migrated development task whose database hash is stale', async () => {
    db.scenarioDefinition.findMany.mockResolvedValue([{ ...row, id: 'CLI-CN-002-DOCKER',
      scenarioHash: 'obsolete-hash', requirements: '{"developmentShadow":true}' }]);
    const res = await app.inject({ method: 'POST', url: '/api/runs', payload: {
      modelConfigId: 'mock', scenarioIds: ['CLI-CN-002-DOCKER'],
      config: { evaluationMode: 'development' },
    } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain('out of sync');
    expect(db.evalRun.create).not.toHaveBeenCalled();
  });
  it('rejects invalid counts and missing requested questions', async () => {
    for (const payload of [{ config: { runsPerQuestion: 0 } }, { scenarioIds: ['not-in-pack'] }]) {
      const res = await app.inject({ method: 'POST', url: '/api/runs', payload: { modelConfigId: 'mock', ...payload } });
      expect(res.statusCode).toBe(400);
    }
    expect(db.evalRun.create).not.toHaveBeenCalled();
  });
  it('persists a verified content hash before generation and honors selected repeats', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/runs', payload: { modelConfigId: 'mock', scenarioIds: [row.id], config: { runsPerQuestion: 2 } } });
    expect(res.statusCode).toBe(200);
    const id = res.json().data.id;
    await vi.waitFor(() => expect(saved.get(id)?.status).toBe('completed'));
    const manifest = JSON.parse(saved.get(id)!.manifest);
    expect(() => verifyBenchmarkPack(manifest.benchmarkPack)).not.toThrow();
    expect(runMultipleEvaluations).toHaveBeenCalledWith(expect.objectContaining({ promptTemplate: row.promptTemplate }), expect.objectContaining({ runsPerQuestion: 2 }));
    const patch = await app.inject({ method: 'PATCH', url: `/api/runs/${id}/config`, payload: { maxTokens: 10000 } });
    expect(patch.statusCode).toBe(409);
  });
  it('excludes unrelated shadow tasks and rejects an explicit old selection', async () => {
    const shadow = { ...row, id: 'shadow', dimension: 'program', grader: 'project_repair', requirements: '{"files":[],"developmentShadow":true}' };
    db.scenarioDefinition.findMany.mockResolvedValue([row, shadow]);
    const ordinary = await app.inject({ method: 'POST', url: '/api/runs', payload: { modelConfigId: 'mock', scenarioIds: [row.id] } });
    await vi.waitFor(() => expect(saved.get(ordinary.json().data.id)?.status).toBe('completed'));
    expect(runMultipleEvaluations).toHaveBeenCalledTimes(1);
    expect(runMultipleEvaluations).toHaveBeenLastCalledWith(expect.objectContaining({ id: row.id }), expect.anything());

    vi.mocked(runMultipleEvaluations).mockClear();
    const explicit = await app.inject({ method: 'POST', url: '/api/runs', payload: { modelConfigId: 'mock', scenarioIds: ['shadow'] } });
    expect(explicit.statusCode).toBe(400);
    expect(runMultipleEvaluations).not.toHaveBeenCalled();
  });
  it('shows eligibility failures without rewriting review status', async () => {
    db.scenarioDefinition.findMany.mockResolvedValue([{ ...row, scenarioHash: 'stale-hash' }]);
    const res = await app.inject({ method: 'GET', url: '/api/scenarios/eligibility' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data[0]).toMatchObject({ id: row.id, eligible: false });
    expect(db.evalRun.create).not.toHaveBeenCalled();
  });
  it('blocks tampered persisted snapshots before generation', async () => {
    db.evalRun.findUniqueOrThrow.mockImplementation(async ({ where }) => {
      const run = saved.get(where.id)!;
      const manifest = JSON.parse(run.manifest);
      manifest.benchmarkPack.scenarios[0].promptTemplate = 'tampered task';
      return { ...run, manifest: JSON.stringify(manifest) };
    });
    const res = await app.inject({ method: 'POST', url: '/api/runs', payload: { modelConfigId: 'mock', scenarioIds: [row.id] } });
    await vi.waitFor(() => expect(saved.get(res.json().data.id)?.status).toBe('failed'));
    expect(runMultipleEvaluations).not.toHaveBeenCalled();
  });
  it('freezes one shared benchmark pack for all models in a batch', async () => {
    db.modelConfig.findMany.mockResolvedValue([model, { ...model, id: 'mock2', name: 'mock2' }]);
    const res = await app.inject({ method: 'POST', url: '/api/runs/batch', payload: { modelConfigIds: ['mock', 'mock2'], config: { scenarioIds: [row.id] } } });
    expect(res.statusCode).toBe(200);
    await vi.waitFor(() => expect([...saved.values()].every(run => run.status === 'completed')).toBe(true));
    const packs = [...saved.values()].map(run => JSON.parse(run.manifest).benchmarkPack.hash);
    expect(packs).toHaveLength(2);
    expect(new Set(packs).size).toBe(1);
  });
  it('rejects duplicate models in a batch instead of launching the same model twice', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/runs/batch', payload: { modelConfigIds: ['mock', 'mock'] } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain('不能重复');
    expect(db.evalRun.create).not.toHaveBeenCalled();
  });
});
