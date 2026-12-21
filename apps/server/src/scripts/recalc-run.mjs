// 重新计算单个 run 的 summary（难度加权 + 维度加权），修复被 group 聚合污染的分值
// 用法: node recalc-run.mjs <runId 或 "glm">
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';

const DB_PATH = (process.env.ZXBENCH_DB_PATH || path.resolve(import.meta.dirname, '../../../data/zxbench.db'));
import { savedAssessment } from './saved-assessment.mjs';

const arg = process.argv[2];
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA busy_timeout = 15000');

// find run
let run;
if (!arg || arg === 'glm') {
  run = db.prepare("SELECT r.id, r.name, r.summary FROM EvalRun r JOIN ModelConfig m ON r.modelConfigId = m.id WHERE m.name LIKE '%glm-5.2%' AND r.status = 'completed' ORDER BY r.updatedAt DESC LIMIT 1").get();
} else {
  run = db.prepare("SELECT id, name, summary FROM EvalRun WHERE id = ?").get(arg);
}
if (!run) { console.error('run not found'); process.exit(1); }
console.log('run:', run.id, '| name:', run.name);

const results = db.prepare("SELECT * FROM ScenarioResult WHERE evalRunId = ?").all(run.id);
console.log('results:', results.length);

const {averageScore:avgScore,dimensionScores:dimAvgs,scoringVersion} = savedAssessment(db,run.id,results);
const passSeen = new Set(); let passCount = 0;
for (const r of results) {
  if (passSeen.has(r.scenarioId)) continue;
  passSeen.add(r.scenarioId);
  if (r.totalScore >= 60) passCount++;
}
const redLine = results.filter(r => r.safetyLevel === 'red_line').length;

const old = JSON.parse(run.summary || '{}');
const newSummary = {
  ...old,
  totalScenarios: old.totalScenarios ?? results.length,
  completedScenarios: results.length,
  scoringVersion, averageScore: avgScore,
  passCount,
  dimensionAverages: dimAvgs,
  safetyRedLineCount: redLine,
};
db.prepare("UPDATE EvalRun SET summary = ? WHERE id = ?").run(JSON.stringify(newSummary), run.id);

console.log('\nold averageScore:', old.averageScore ?? '?');
console.log('new averageScore:', avgScore, '(pass=' + passCount + ', redLine=' + redLine + ')');
console.log('dimensionAverages:', JSON.stringify(dimAvgs, null, 0));
db.close();