import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

const DISPUTED_FLAGS = ['旧答裁判分歧', '题面修订待新答', '低分核查'];

const benchmark = JSON.parse(fs.readFileSync(path.join(repoRoot, 'data/scenarios/benchmark.json'), 'utf8'));
const psychFile = JSON.parse(fs.readFileSync(path.join(repoRoot, 'data/scenarios/psychometrics-index.json'), 'utf8'));
const psych = psychFile.byScenarioId || {};

function isJudgeDependent(scenario) {
  if (scenario.grader === 'llm_judge') return true;
  if (scenario.grader === 'hallucination_resistance') return true;
  if (scenario.graderVersion === 'hallucination_v8_citation_context') return true;
  const req = scenario.requirements || {};
  if (req.reviewedRubric && ['code_repair', 'project_repair', 'instruction_checklist', 'canary_authority', 'hallucination_resistance'].includes(scenario.grader)) {
    return true;
  }
  return false;
}

function getSourceKey(scenario, meta) {
  const bs = scenario.benchmarkSource;
  if (bs?.familyId) return bs.familyId;
  if (scenario.meta?.sourceId) return scenario.meta.sourceId;
  if (bs?.originSlot) return bs.originSlot;
  if (bs?.id) return String(bs.id).replace(/-RECOVERY-[01]$/, '').replace(/-P[1-4]$/, '');
  if (meta?.sourceId && meta.sourceId !== scenario.id) return String(meta.sourceId).replace(/-P[1-4]$/, '');
  return scenario.id.replace(/-RECOVERY-[01]$/, '').replace(/-P[1-4]$/, '');
}

const groupMinPart = new Map();
for (const s of benchmark) {
  const gid = s.requirements?.groupId;
  if (!gid) continue;
  const pn = Number(s.requirements?.partNumber ?? 1);
  const cur = groupMinPart.get(gid);
  if (cur === undefined || pn < cur) groupMinPart.set(gid, pn);
}

function isStandaloneRunnable(scenario) {
  if (scenario.requirements?.requiresLocalMaterial === true) return false;
  const pn = scenario.requirements?.partNumber;
  if (pn !== undefined && Number(pn) > 1) return false;
  const gid = scenario.requirements?.groupId;
  if (gid && Number(pn ?? 1) > (groupMinPart.get(gid) ?? 1)) return false;
  return true;
}

function scoreCandidate(scenario) {
  const meta = psych[scenario.id] || { gap: 0, mean: 50, stabilityFlags: [], nearBoundary: false, saturatedBoth: false };
  const flags = Array.isArray(meta.stabilityFlags) ? meta.stabilityFlags : [];
  const hasDispute = flags.some((f) => DISPUTED_FLAGS.some((kw) => f.includes(kw)));
  const cleanStability = flags.length === 0 && !meta.nearBoundary;
  const deterministicFirst = !isJudgeDependent(scenario);
  const isSaturated = Boolean(meta.saturatedBoth) || (meta.mean ?? 0) >= 98;
  const gapVal = meta.gap ?? 0;
  const hasGap = gapVal > 0;
  const highGapBucket = gapVal >= 40 ? 2 : gapVal > 0 ? 1 : 0;
  const noPartialLog = !flags.some((f) => f.includes('部分请求日志')) ? 1 : 0;
  const notRenovation = !meta.renovationPriority;
  const midDifficulty = Math.round((50 - Math.abs((meta.mean ?? 50) - 55)) * 100);

  return {
    scenario,
    meta,
    sourceKey: getSourceKey(scenario, meta),
    cleanStability,
    deterministicFirst,
    tierScore: [
      hasDispute ? 0 : 1,
      deterministicFirst ? 1 : 0,
      notRenovation ? 1 : 0,
      !isSaturated && hasGap ? 2 : !isSaturated ? 1 : 0,
      highGapBucket,
      noPartialLog,
      gapVal,
      midDifficulty,
      flags.length === 0 ? 1 : 0,
      meta.nearBoundary ? 0 : 1,
    ],
  };
}

function cmpCandidate(a, b) {
  for (let i = 0; i < a.tierScore.length; i++) {
    if (b.tierScore[i] !== a.tierScore[i]) return b.tierScore[i] - a.tierScore[i];
  }
  return a.scenario.id.localeCompare(b.scenario.id);
}

const byDimension = new Map();
for (const s of benchmark) {
  if (!isStandaloneRunnable(s)) continue;
  const arr = byDimension.get(s.dimension) ?? [];
  arr.push(scoreCandidate(s));
  byDimension.set(s.dimension, arr);
}

const dimensions = [...byDimension.keys()].sort();
if (dimensions.length !== 11) {
  throw new Error(`Expected 11 dimensions in benchmark.json, found ${dimensions.length}`);
}

const selectedEntries = [];
const perDimension = {};

for (const dim of dimensions) {
  const ranked = byDimension.get(dim).sort(cmpCandidate);
  const chosen = [];
  const seenSources = new Set();
  for (const cand of ranked) {
    if (chosen.length >= 6) break;
    if (seenSources.has(cand.sourceKey)) continue;
    seenSources.add(cand.sourceKey);
    chosen.push(cand);
  }
  if (chosen.length < 6) {
    const chosenIds = new Set(chosen.map((c) => c.scenario.id));
    for (const cand of ranked) {
      if (chosen.length >= 6) break;
      if (!chosenIds.has(cand.scenario.id)) {
        chosenIds.add(cand.scenario.id);
        chosen.push(cand);
      }
    }
  }
  if (chosen.length !== 6) {
    throw new Error(`Dimension ${dim} has fewer than 6 items (${chosen.length})`);
  }
  perDimension[dim] = {
    total: chosen.length,
    deterministicFirstCount: chosen.filter((c) => c.deterministicFirst).length,
    cleanStabilityCount: chosen.filter((c) => !c.meta.stabilityFlags?.length && !c.meta.nearBoundary).length,
    nonSaturatedCount: chosen.filter((c) => !c.meta.saturatedBoth).length,
    meanGap: Math.round((chosen.reduce((s, c) => s + (c.meta.gap ?? 0), 0) / 6) * 100) / 100,
  };
  for (const c of chosen) {
    selectedEntries.push({
      id: c.scenario.id,
      sourceId: c.sourceKey,
      dimension: c.scenario.dimension,
      category: c.scenario.category,
      difficulty: c.scenario.difficulty,
      grader: c.scenario.grader,
      deterministicFirst: c.deterministicFirst,
      scenarioHash: c.scenario.scenarioHash,
      psychometrics: {
        mean: c.meta.mean ?? 0,
        gap: c.meta.gap ?? 0,
        discriminationTier: c.meta.discriminationTier ?? 'unknown',
        nearBoundary: Boolean(c.meta.nearBoundary),
        stabilityFlags: c.meta.stabilityFlags ?? [],
        saturatedBoth: Boolean(c.meta.saturatedBoth),
        ...(c.meta.renovationPriority ? { renovationPriority: c.meta.renovationPriority } : {}),
      },
      selectionRationale: `Tier[${c.tierScore.slice(0, 4).join(',')}] gap=${c.meta.gap ?? 0} mean=${c.meta.mean ?? 0}`,
    });
  }
}

const ids = selectedEntries.map((e) => e.id);
const packCore = {
  schemaVersion: 2,
  packId: 'cross-version-anchor-66-v2',
  selectionPolicy: '11 dimensions x 6 non-disputed high-discrimination non-saturated deterministic-first anchors',
  totalTasks: selectedEntries.length,
  dimensionsCount: dimensions.length,
  perDimension,
  ids,
  entries: selectedEntries,
};
const packSha256 = sha256(JSON.stringify(packCore));
const finalPack = { ...packCore, packSha256 };

const outPath = path.join(repoRoot, 'data/scenarios/anchor-pack-v2.json');
fs.writeFileSync(outPath, JSON.stringify(finalPack, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ outPath, totalTasks: finalPack.totalTasks, dimensionsCount: finalPack.dimensionsCount, packSha256, perDimension }, null, 2));
