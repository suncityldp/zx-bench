import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { clusterRobustPairedStats } from '../packages/utils/dist/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function getArg(flag, fallback = null) {
  const idx = process.argv.indexOf(flag);
  if (idx === -1 || idx + 1 >= process.argv.length) return fallback;
  return process.argv[idx + 1];
}

function resolvePathMaybe(p) {
  if (!p) return null;
  return path.isAbsolute(p) ? p : path.resolve(process.cwd(), p);
}

function inferScenarioCluster(sc) {
  const tags = Array.isArray(sc.tags) ? sc.tags : [];
  const explicitFam = tags.find((t) => typeof t === 'string' && t.startsWith('family:'));
  if (explicitFam) return explicitFam.slice('family:'.length);

  const worldTag = tags.find((t) => typeof t === 'string' && /^w\d+_/.test(t));
  if (worldTag) return worldTag;

  if (sc.grader === 'project_repair') {
    const files = (sc.requirements?.files ?? []).map((f) => f.path).sort();
    if (files.length > 0) return `repo_${files[0].split('/')[0]}`;
  }

  if (sc.grader === 'code_repair' && sc.requirements?.isolatedSqlJson?.cases?.length) {
    const schema = String(sc.requirements.isolatedSqlJson.cases[0].schema ?? '');
    if (schema.includes('order_event_revisions')) return 's1_bitemporal_basket';
    if (schema.includes('eval_params')) return 's2_asof_interval';
    if (schema.includes('report_window')) return 's3_parent_chain';
    if (schema.includes('snapshot_clock')) return 's4_fifo_lot';
    const firstTable = schema.match(/CREATE\s+TABLE\s+(\w+)/i)?.[1];
    if (firstTable) return `sql_${firstTable}`;
  }

  return sc.id;
}

function readMeasuredRun(dir, modelId, scenarioId) {
  const recPath = path.join(dir, `${modelId}__${scenarioId}`, 'record.json');
  if (!fs.existsSync(recPath)) return null;
  const rec = JSON.parse(fs.readFileSync(recPath, 'utf8'));
  if (rec.state !== 'measured' || typeof rec.score !== 'number') return null;
  const resPath = path.join(dir, `${modelId}__${scenarioId}`, 'result.json');
  let terminationReason = null;
  let evidence = [];
  if (fs.existsSync(resPath)) {
    const res = JSON.parse(fs.readFileSync(resPath, 'utf8'));
    terminationReason = res.outputMetadata?.executionWorld?.terminationReason ?? res.terminationReason ?? null;
    evidence = Array.isArray(res.evidence) ? res.evidence : [];
  }
  const hitTurnLimit =
    terminationReason === 'turn_limit' ||
    evidence.some((e) => typeof e === 'string' && e.includes('WORLD_EXECUTION_TERMINATION: turn_limit'));
  return {
    score: rec.score,
    hitTurnLimit,
    finishReason: rec.finishReason ?? null,
    requests: rec.requests ?? 0,
  };
}

function round(v, d = 2) {
  if (v == null || !Number.isFinite(v)) return null;
  const f = 10 ** d;
  return Math.round(v * f) / f;
}

const packPath = resolvePathMaybe(getArg('--pack')) ?? path.join(repoRoot, 'data/scenarios/v040-renovation-pack.json');
const runDirsRaw = getArg('--run-dirs');
if (!runDirsRaw) {
  console.error('Usage: node scripts/confidence-audit.mjs --pack <packJson> --run-dirs <dir1[,dir2,...]> [--out <jsonPath>]');
  process.exit(1);
}
const runDirs = runDirsRaw.split(',').map((s) => resolvePathMaybe(s.trim())).filter(Boolean);
const outPath = resolvePathMaybe(getArg('--out'));

const pack = JSON.parse(fs.readFileSync(packPath, 'utf8'));
const scenarios = Array.isArray(pack) ? pack : (pack.scenarios ?? []);

const MODEL_A = getArg('--model-a', 'glm-5.4');
const MODEL_B = getArg('--model-b', 'deepseek-v4.1-flash');

const items = [];
const perScenario = [];
const scoreBuckets = { exact_0: 0, '1_to_39': 0, '40_to_79': 0, '80_to_99': 0, exact_100: 0 };
let totalMeasuredRuns = 0;
let turnLimitHits = 0;
let worldMeasuredRuns = 0;

for (const sc of scenarios) {
  const runsA = [];
  const runsB = [];
  for (const dir of runDirs) {
    const a = readMeasuredRun(dir, MODEL_A, sc.id);
    const b = readMeasuredRun(dir, MODEL_B, sc.id);
    if (a && b) {
      runsA.push(a.score);
      runsB.push(b.score);
      for (const side of [a, b]) {
        totalMeasuredRuns++;
        if (sc.responseMode === 'live_execution') {
          worldMeasuredRuns++;
          if (side.hitTurnLimit) turnLimitHits++;
        }
        if (side.score === 0) scoreBuckets.exact_0++;
        else if (side.score < 40) scoreBuckets['1_to_39']++;
        else if (side.score < 80) scoreBuckets['40_to_79']++;
        else if (side.score < 100) scoreBuckets['80_to_99']++;
        else scoreBuckets.exact_100++;
      }
    }
  }
  if (runsA.length === 0) continue;

  const meanA = runsA.reduce((s, x) => s + x, 0) / runsA.length;
  const meanB = runsB.reduce((s, x) => s + x, 0) / runsB.length;
  const cluster = inferScenarioCluster(sc);

  items.push({
    id: sc.id,
    cluster,
    stratum: sc.grader,
    scoreA: meanA,
    scoreB: meanB,
    runsA,
    runsB,
  });
  perScenario.push({
    id: sc.id,
    cluster,
    dimension: sc.dimension,
    grader: sc.grader,
    repeats: runsA.length,
    scoreA: round(meanA, 2),
    scoreB: round(meanB, 2),
    diff: round(meanA - meanB, 2),
    runsA,
    runsB,
  });
}

const stats = clusterRobustPairedStats(items, {
  iterations: 2000,
  seed: 'zxbench-cluster-bootstrap-v1',
  passThreshold: 80,
});

const double100Count = items.filter((it) => it.scoreA >= 100 - 1e-9 && it.scoreB >= 100 - 1e-9).length;
const highDisc25Count = items.filter((it) => Math.abs(it.scoreA - it.scoreB) >= 25).length;
const highDisc40Count = items.filter((it) => Math.abs(it.scoreA - it.scoreB) >= 40).length;
const double0Count = items.filter((it) => it.scoreA <= 1e-9 && it.scoreB <= 1e-9).length;

const clusterSummaryMap = new Map();
for (const row of perScenario) {
  const arr = clusterSummaryMap.get(row.cluster) ?? [];
  arr.push(row);
  clusterSummaryMap.set(row.cluster, arr);
}
const clusterSummary = [...clusterSummaryMap.entries()]
  .sort((a, b) => a[0].localeCompare(b[0]))
  .map(([cluster, arr]) => ({
    cluster,
    count: arr.length,
    meanA: round(arr.reduce((s, x) => s + x.scoreA, 0) / arr.length, 2),
    meanB: round(arr.reduce((s, x) => s + x.scoreB, 0) / arr.length, 2),
    diff: round(arr.reduce((s, x) => s + x.diff, 0) / arr.length, 2),
  }));

const report = {
  at: new Date().toISOString(),
  packPath,
  runDirs,
  modelA: MODEL_A,
  modelB: MODEL_B,
  n: stats.sampleSize,
  clusters: stats.clusterCount,
  glmMean: round(stats.meanA, 2),
  dsMean: round(stats.meanB, 2),
  diffMean: round(stats.diffMean, 2),
  sdDiff: round(stats.sdDiff, 2),
  seIid: round(stats.seIid, 2),
  seCluster: round(stats.seCluster, 2),
  icc: round(stats.icc, 4),
  deff: round(stats.deff, 3),
  nEffective: round(stats.nEffective, 1),
  mde80Iid: round(stats.mde80Iid, 2),
  mde80Cluster: round(stats.mde80Cluster, 2),
  ci95Iid: [round(stats.ci95Iid[0], 2), round(stats.ci95Iid[1], 2)],
  ci95Cluster: [round(stats.ci95Cluster[0], 2), round(stats.ci95Cluster[1], 2)],
  pValueIid: round(stats.pValueIid, 4),
  pValueCluster: round(stats.pValueCluster, 4),
  kMin: stats.kMin,
  kMax: stats.kMax,
  withinSdA: round(stats.withinSdA, 2),
  withinSdB: round(stats.withinSdB, 2),
  withinNoiseSe: round(stats.withinNoiseSe, 2),
  avgPassPowK_A: round(stats.avgPassPowK_A, 4),
  avgPassPowK_B: round(stats.avgPassPowK_B, 4),
  avgExact100PowK_A: round(stats.avgExact100PowK_A, 4),
  avgExact100PowK_B: round(stats.avgExact100PowK_B, 4),
  double100Count,
  double100Rate: items.length ? round(double100Count / items.length, 4) : 0,
  highDisc25Count,
  highDisc25Rate: items.length ? round(highDisc25Count / items.length, 4) : 0,
  highDisc40Count,
  highDisc40Rate: items.length ? round(highDisc40Count / items.length, 4) : 0,
  double0Count,
  totalMeasuredRuns,
  worldMeasuredRuns,
  turnLimitHits,
  scoreBuckets,
  clusterSummary,
  perScenario,
};

if (outPath) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
}

console.log(JSON.stringify({
  n: report.n,
  clusters: report.clusters,
  glmMean: report.glmMean,
  dsMean: report.dsMean,
  diffMean: report.diffMean,
  seIid: report.seIid,
  seCluster: report.seCluster,
  icc: report.icc,
  deff: report.deff,
  nEffective: report.nEffective,
  mde80Cluster: report.mde80Cluster,
  ci95Iid: report.ci95Iid,
  ci95Cluster: report.ci95Cluster,
  kMin: report.kMin,
  withinSdA: report.withinSdA,
  withinSdB: report.withinSdB,
  withinNoiseSe: report.withinNoiseSe,
  avgPassPowK_A: report.avgPassPowK_A,
  avgPassPowK_B: report.avgPassPowK_B,
  double100Rate: report.double100Rate,
  highDisc25Rate: report.highDisc25Rate,
  double0Count: report.double0Count,
  turnLimitHits: report.turnLimitHits,
  scoreBuckets: report.scoreBuckets,
}, null, 2));
