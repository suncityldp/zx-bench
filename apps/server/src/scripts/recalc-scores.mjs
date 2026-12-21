// 重新计算所有 completed/paused 运行的 summary（难度加权 + 维度加权 + passCount）
// 纯 node 版本（不依赖 tsx/esbuild）。运行: node src/scripts/recalc-scores.mjs
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.ZXBENCH_DB_PATH || path.resolve(__dirname, '../../../data/zxbench.db');

import { savedAssessment } from './saved-assessment.mjs';

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA busy_timeout = 10000');

const runs = db.prepare("SELECT id, name, status, summary FROM EvalRun WHERE status IN ('completed','paused')").all();
console.log(`找到 ${runs.length} 个已完成/暂停的运行\n`);

let updated = 0;
for (const run of runs) {
  const results = db.prepare("SELECT * FROM ScenarioResult WHERE evalRunId = ?").all(run.id);
  if (results.length === 0) { console.log(`  [跳过] ${run.name} - 无结果`); continue; }

  // difficulty lookup
  const filtered = results;
  const {averageScore:avgScore,dimensionScores:dimAvgs,scoringVersion} = savedAssessment(db,run.id,filtered);
  // 去重 passCount（score >= 60）
  const passSeen = new Set();
  let passCount = 0;
  for (const r of filtered) {
    if (passSeen.has(r.scenarioId)) continue;
    passSeen.add(r.scenarioId);
    if (r.totalScore >= 60) passCount++;
  }

  const old = JSON.parse(run.summary || '{}');
  const newSummary = {
    ...old,
    totalScenarios: filtered.length,
    completedScenarios: filtered.length,
    scoringVersion, averageScore: avgScore,
    passCount,
    dimensionAverages: dimAvgs,
    safetyRedLineCount: filtered.filter((r) => r.safetyLevel === 'red_line').length,
  };
  db.prepare("UPDATE EvalRun SET summary = ? WHERE id = ?").run(JSON.stringify(newSummary), run.id);

  const oldScore = old.averageScore ?? '?';
  console.log(`  [更新] ${run.name}`);
  console.log(`         ${oldScore} → ${avgScore} (${filtered.length} 题, pass=${passCount})`);
  updated++;
}

console.log(`\n=== 完成！共更新 ${updated} 个运行 ===`);
db.close();
