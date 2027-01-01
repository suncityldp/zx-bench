// node apps/server/node_modules/tsx/dist/cli.mjs scripts/replay-go60-diagnostic.mts <history.db> <new.json>
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import type { BenchmarkPack, EvalRunConfig, OutputMetadata, Scenario } from '../packages/types/src/index.ts';
import { go60Axes, selectGoIter17Pack } from '../apps/server/src/goIter17Pack.ts';
import { go60Summary, policyChances } from '../apps/server/src/go60Summary.ts';
import { inspectMeasurement } from '../packages/core/src/report/measurement.ts';
import { snapshotHash, verifyBenchmarkPack } from '../packages/core/src/contracts/pack.ts';
import { goSix60Evaluator, type runGoSix60 } from '../packages/core/src/evaluators/goSix60.ts';
import { goSixDiagnosticEvaluator } from '../packages/core/src/evaluators/goSixDiagnostic.ts';

const [database, output] = process.argv.slice(2);
assert(database && output && process.argv.length === 4 && /\.json$/i.test(output),
  'Expected a history database and a new .json file');
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const round = (n: number) => Number(n.toFixed(2));
const average = (values: number[]) => values.reduce((sum, n) => sum + n, 0) / values.length;
const axes = go60Axes.map(([axis]) => axis);

function load(mode: 'classic60' | 'diagnostic60' | 'quick24', perAxis: number) {
  const pack = selectGoIter17Pack({ benchmarkSuite: 'go_six_60', go60Mode: mode } as EvalRunConfig);
  assert(pack, mode);
  verifyBenchmarkPack(pack);
  assert.equal(pack.scenarios.length, perAxis * axes.length);
  for (const axis of axes)
    assert.equal(pack.scenarios.filter(s => s.category === 'go60_' + axis).length, perAxis, mode + ' ' + axis);
  return pack;
}

const classic = load('classic60', 10), diagnostic = load('diagnostic60', 10), quick = load('quick24', 4);
const source = new Map(classic.scenarios.map(s => [s.id, s]));
const target = new Map(diagnostic.scenarios.map(s => [s.id, s]));
const selected = new Set(quick.scenarios.map(s => s.id));
for (const s of diagnostic.scenarios) {
  const original = source.get(s.id);
  assert(original, 'Unknown source question ' + s.id);
  // Compare the complete task, including every arm prompt and answer table omitted by scenarioHash.
  const expected = s.grader === 'go_freeboard' ? original : {
    ...original, scenarioVersion: s.scenarioVersion, scenarioHash: s.scenarioHash,
    graderVersion: goSixDiagnosticEvaluator.version,
  };
  assert(isDeepStrictEqual(s, expected), 'Task content changed ' + s.id);
}
for (const s of quick.scenarios)
  assert(isDeepStrictEqual(s, target.get(s.id)), 'Quick task changed ' + s.id);

type Saved = {
  id: string; scenarioId: string; scenarioVersion: string; graderVersion: string; runCount: number;
  environmentError: number; totalScore: number; deterministicScore: number; formatParseSuccess: number;
  modelOutput: string; outputMetadata: string; evidence: string; startedAt: number; finishedAt: number;
  axisScores:string; axisEvidence:string|null; humanReviewRequired:number;
  reasoningLimitExceeded: number;
};
type Run = { id: string; status: string; model: string; modelConfigId: string; pack: string; manifestId: string };
const calls = new Set<string>();
function measured(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
async function replay(run: Run, row: Saved, original: Scenario) {
  const runId = run.id;
  const id = original.id, axis = original.category.slice('go60_'.length);
  const label = runId + ' ' + id;
  assert(row.scenarioVersion === original.scenarioVersion && row.graderVersion === original.grader + '@' + original.graderVersion
    && row.environmentError === 0 && row.runCount === 1 && row.totalScore === row.deterministicScore
    && Number.isFinite(row.totalScore) && row.totalScore >= 0 && row.totalScore <= 100
    && [0, 1].includes(row.formatParseSuccess), 'Unusable result ' + label);
  const meta: OutputMetadata = JSON.parse(row.outputMetadata);
  const audit = meta.evaluationAudit;
  assert(audit && audit.scenarioHash === original.scenarioHash && audit.graderVersion === row.graderVersion
    && audit.lineage?.modelId === run.modelConfigId && audit.lineage.answerHash === snapshotHash(row.modelOutput),
    'Answer lineage mismatch ' + label);
  if (row.reasoningLimitExceeded) meta.reasoningLimitExceeded = true;
  const evidence: string[] = JSON.parse(row.evidence);
  const requests = meta.generationDiagnostics;
  if (Array.isArray(requests)) for (const request of requests) {
    assert(request.runId === runId && request.scenarioId === id && request.callId && !calls.has(request.callId),
      'Mismatched or repeated request identity ' + label);
    calls.add(request.callId);
  }
  const storedMin = row.totalScore, storedParsed = Boolean(row.formatParseSuccess);
  const originalMeasurement = inspectMeasurement({...row,environmentError:Boolean(row.environmentError),
    humanReviewRequired:Boolean(row.humanReviewRequired)});
  const storedArms: Record<string, number> = {};
  let equalMean = storedMin, strict = storedMin, strictParsed = storedParsed, unavailable = false;
  let counters: Record<string, number> = {}, planningFollowup: 'missing' | 'unfinished' | 'finished' | null = null;
  if (axis === 'planning') {
    const trace = JSON.parse(row.modelOutput);
    assert(original.grader === 'go_freeboard' && trace.protocol === 'go-freeboard-v2' && trace.id === id, label);
    counters = JSON.parse(row.axisScores);
    planningFollowup = trace.secondFinished == null ? 'missing' : trace.secondFinished ? 'finished' : 'unfinished';
  } else {
    assert(original.grader === goSix60Evaluator.name && original.graderVersion === goSix60Evaluator.version, label);
    const old = await goSix60Evaluator.evaluate(original, row.modelOutput, meta);
    assert(old.totalScore === storedMin && old.formatParseSuccess === storedParsed, 'Historical grading drift ' + label);
    const { arms } = original.expectedAnswer as Parameters<typeof runGoSix60>[1];
    assert(arms.length && old.evidence?.length === arms.length, label);
    for (const [i, arm] of arms.entries()) {
      const entry = /^(\S+) (\d+\.\d{2}) \/ 100$/.exec(evidence[i]);
      assert(entry && entry[1] === arm.name && old.evidence[i] === evidence[i], 'Arm evidence mismatch ' + label);
      storedArms[arm.name] = Number(entry[2]);
    }
    assert.equal(Object.keys(storedArms).length, arms.length, label);
    assert.equal(Math.min(...Object.values(storedArms)), storedMin, label);
    equalMean = average(Object.values(storedArms));
    const next = await goSixDiagnosticEvaluator.evaluate(target.get(id)!, row.modelOutput, meta);
    assert(typeof next.totalScore === 'number' && next.totalScore >= 0 && next.totalScore <= 100
      && typeof next.formatParseSuccess === 'boolean' && next.axisScores && next.evidence, label);
    strict = next.totalScore;
    strictParsed = next.formatParseSuccess;
    counters = next.axisScores;
    unavailable = next.evidence.some(line => line.startsWith('GRADING_UNAVAILABLE:'));
    assert(unavailable ? strict === 0 && !strictParsed : strict === counters.go60_arm_mean, label);
  }
  const reason = !originalMeasurement.measured ? originalMeasurement.reason : unavailable ? 'diagnostic_trace_incomplete' : null;
  return {
    runId, resultId: row.id, id, axis, quick: selected.has(id), grader: row.graderVersion,
    reason, measured:reason === null, fixed:reason === null ? strict : 0,
    outputSha256: sha(row.modelOutput), storedMin, equalMean: round(equalMean), strict, storedArms, counters,
    storedParsed, strictParsed, unavailable, planningFollowup,
    zeroWithPositiveArm: storedMin === 0 && equalMean > 0,
    changed: storedMin !== round(equalMean) || round(equalMean) !== strict || storedParsed !== strictParsed || unavailable,
    requests: requests?.length || null, inputTokens: measured(meta.inputTokens), outputTokens: measured(meta.outputTokens),
    usageSource: meta.tokenUsageSource === 'provider' || meta.tokenUsageSource === 'estimated' ? meta.tokenUsageSource : 'unknown',
    elapsedMs: measured(row.finishedAt - row.startedAt), replayed: evidence.includes('GO_UNLIMITED_OUTPUT_TRUNCATION_REPLAY'),
  };
}
type Item = Awaited<ReturnType<typeof replay>>;

function summarize(rows: Item[]) {
  const total = (key: 'inputTokens' | 'outputTokens' | 'requests' | 'elapsedMs') =>
    rows.reduce((sum, row) => sum + (row[key] ?? 0), 0);
  const count = (predicate: (row: Item) => boolean) => rows.filter(predicate).length;
  const scores = (key: 'storedMin' | 'equalMean' | 'strict' | 'fixed') => ({
    average: round(average(rows.map(r => r[key]))), zero: count(r => r[key] === 0), full: count(r => r[key] === 100),
  });
  return {
    items: rows.length, storedMin: scores('storedMin'), equalMean: scores('equalMean'), strict: scores('strict'),
    measured:count(r=>r.measured), fixed:scores('fixed'),
    measuredAverage:rows.some(r=>r.measured) ? round(average(rows.filter(r=>r.measured).map(r=>r.strict))) : null,
    storedParsed: count(r => r.storedParsed), strictParsed: count(r => r.strictParsed),
    unavailable: count(r => r.unavailable), zeroWithPositiveArm: count(r => r.zeroWithPositiveArm),
    changed: count(r => r.changed), planningMissing: count(r => r.planningFollowup === 'missing'),
    planningUnfinished: count(r => r.planningFollowup === 'unfinished'),
    requests: total('requests'), inputTokens: total('inputTokens'), outputTokens: total('outputTokens'),
    itemMinutes: round(total('elapsedMs') / 60000), replayed: count(r => r.replayed),
    estimated: count(r => r.usageSource === 'estimated'), unknownSource: count(r => r.usageSource === 'unknown'),
    missingRequests: count(r => r.requests == null), missingTime: count(r => r.elapsedMs == null),
    missingInput: count(r => r.inputTokens == null), missingOutput: count(r => r.outputTokens == null),
    zeroInput: count(r => r.inputTokens === 0), zeroOutput: count(r => r.outputTokens === 0),
  };
}

function ties(rows: Item[]) {
  const ids = [...new Set(rows.map(r => r.id))];
  const groups = ids.map(id => rows.filter(r => r.id === id));
  function compare(samples: Item[][]) {
    if (!samples.length || samples[0].length < 2) return null;
    const tied = (key: 'storedMin' | 'equalMean' | 'strict') => {
      const same = samples.filter(group => new Set(group.map(r => r[key])).size === 1);
      return { count: same.length, ids: same.map(group => group[0].id),
        outputTokens: same.flat().reduce((sum, r) => sum + (r.outputTokens ?? 0), 0) };
    };
    return { questions: samples.length, storedMin: tied('storedMin'), equalMean: tied('equalMean'), strict: tied('strict') };
  }
  return { all: compare(groups), commonMeasured:compare(groups.filter(group=>group.every(r=>r.measured))),
    allParsed: compare(groups.filter(group => group.every(r => r.measured && r.storedParsed && r.strictParsed))) };
}
function panel(rows: Item[], compare = false) {
  const summary = (items: Item[]) => ({ ...summarize(items), ...(compare ? { ties: ties(items) } : {}) });
  return { ...summary(rows), axes: Object.fromEntries(axes.map(axis => [axis, summary(rows.filter(r => r.axis === axis))])) };
}

const rows: Item[] = [], excluded: { runId: string; reason: string }[] = [];
function profile(pack:BenchmarkPack,items:Item[]) {
  return go60Summary(pack.scenarios,items.map(r=>({scenarioId:r.id, totalScore:r.strict,formatParseSuccess:r.strictParsed,
    axisScores:JSON.stringify(r.counters),evidence:r.reason?['GRADING_UNAVAILABLE: '+r.reason]:[]})));
}
const completed: { runId: string; model: string; full: ReturnType<typeof panel>; quick: ReturnType<typeof panel>;
  profile:ReturnType<typeof profile>; quickProfile:ReturnType<typeof profile> }[] = [];
const db = new DatabaseSync(database, { readOnly: true });
try {
  db.exec('PRAGMA query_only=ON; BEGIN');
  const runs = db.prepare(`SELECT id,status,modelConfigId,json_extract(manifest,'$.models[0].name') model,
    json_extract(manifest,'$.runId') manifestId,json_extract(manifest,'$.benchmarkPack') pack
    FROM EvalRun WHERE json_extract(config,'$.benchmarkSuite')='go_six_60' ORDER BY id`).all() as unknown as Run[];
  const results = db.prepare(`SELECT id,scenarioId,scenarioVersion,graderVersion,runCount,environmentError,
    totalScore,deterministicScore,formatParseSuccess,modelOutput,outputMetadata,evidence,startedAt,finishedAt,reasoningLimitExceeded,
    axisScores,axisEvidence,humanReviewRequired
    FROM ScenarioResult WHERE evalRunId=? ORDER BY scenarioId`);
  for (const run of runs) {
    if (run.status !== 'completed') { excluded.push({ runId: run.id, reason: run.status }); continue; }
    const pack: BenchmarkPack = JSON.parse(run.pack);
    verifyBenchmarkPack(pack);
    assert.equal(run.id, run.manifestId);
    if (pack.hash !== classic.hash) { excluded.push({ runId: run.id, reason: 'differentPack' }); continue; }
    const saved = results.all(run.id) as unknown as Saved[];
    assert(saved.length === source.size && new Set(saved.map(r => r.scenarioId)).size === source.size, run.id);
    const items: Item[] = [];
    for (const row of saved) {
      const original = source.get(row.scenarioId);
      assert(original, 'Unexpected question ' + run.id);
      items.push(await replay(run, row, original));
    }
    rows.push(...items);
    completed.push({ runId: run.id, model: run.model, full: panel(items), quick: panel(items.filter(r => r.quick)),
      profile:profile(diagnostic,items),quickProfile:profile(quick,items) });
  }
} finally {
  db.close();
}
assert(completed.length > 0, 'No complete classic60 run');
const policy = classic.scenarios.filter(s=>s.category==='go60_opposition').flatMap(s=>{
  const rates=policyChances(s);
  return rates.length ? [{id:s.id,rates,mean:average(rates)}] : [];
});
const report = {
  policy:{questions:policy,uniformByQuestion:average(policy.map(x=>x.mean)),uniformByBranch:average(policy.flatMap(x=>x.rates))},
  schema: 'go60-offline-replay-v1', newModelCalls: 0, kataGoCalls: 0,
  packs: { classic60: classic.hash, diagnostic60: diagnostic.hash, quick24: quick.hash },
  notes: [
    '核验整包内容、题号、版本、请求归属、评分审计中的模型和答卷哈希及已有子题评分。规划题保留库内实存分和解析状态，未重算引擎分。',
    'storedMin 为原库分，equalMean 仅等权平均原子题，strict 为严格解析及等权计分。未完整交卷按评分器返回的零分保留，unavailable 单列。三者均为固定分母离线回放，不替代正式复评。',
    'fixed 按当前有效测量规则，缺测在固定分母上记零。measuredAverage 仅计算有测量证据的答卷，profile 使用页面同一口径。保留原规划分的 strict 供核对版本差异。',
    '同分按所有纳入轮次的同题得分完全相同计算。commonMeasured 限三轮均已测，allParsed 再要求通过两版解析。重复型号、运行配置及格式失败会影响结果，不能证明跨模型区分度。',
    'quick 为原卷固定子集。只统计留存的请求及用量，未知来源、估算、缺失、零值和截断重跑分别计数。题时相加不等于墙钟时间。未实跑快速卷，不能据此推断实际节省。',
  ],
  completedCount: completed.length, unfinishedCount: excluded.filter(x => x.reason !== 'differentPack').length,
  excluded, completed, full: panel(rows, true), quick: panel(rows.filter(r => r.quick), true),
  changed: rows.filter(r => r.changed).map(r => ({ runId: r.runId, id: r.id })), rows,
};
const json = JSON.stringify(report, null, 2) + '\n';
writeFileSync(output, json, { flag: 'wx' });
console.log(JSON.stringify({ completed: completed.length, items: rows.length, changed: report.changed.length, sha256: sha(json) }));
