
// 清理重复题行（每题保留 finishedAt 最新的一条）+ 重算受影响 run 的 summary
// 用法: node src/scripts/dedup-results.mjs            -> 预览（不落库）
//       node src/scripts/dedup-results.mjs --apply    -> 执行清理+重算
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';

const DB_PATH = (process.env.ZXBENCH_DB_PATH || path.resolve(import.meta.dirname, '../../../data/zxbench.db'));
const APPLY = process.argv.includes('--apply');

import { savedAssessment } from './saved-assessment.mjs';

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA busy_timeout = 10000');

const affected = db.prepare("SELECT evalRunId, COUNT(*) AS total, COUNT(DISTINCT scenarioId) AS uniq FROM ScenarioResult GROUP BY evalRunId HAVING total != uniq").all();
console.log((APPLY ? '【执行】' : '【预览】') + ' 有重复题行的 run: ' + affected.length + ' 个\n');

let totalDeleted = 0;
for (const a of affected) {
  const runId = a.evalRunId;
  const run = db.prepare("SELECT id, name, status, summary FROM EvalRun WHERE id = ?").get(runId);
  if (!run) continue;

  const rows = db.prepare("SELECT id, scenarioId, startedAt, finishedAt FROM ScenarioResult WHERE evalRunId = ?").all(runId);
  // 每题保留 finishedAt 最新（并列取 startedAt 最新，再取 id 最大）
  const latest = new Map();
  for (const r of rows) {
    const t = Date.parse(r.finishedAt) || 0;
    const s = Date.parse(r.startedAt) || 0;
    const cur = latest.get(r.scenarioId);
    if (!cur || t > cur.t || (t === cur.t && s > cur.s) || (t === cur.t && s === cur.s && r.id > cur.id)) {
      latest.set(r.scenarioId, { id: r.id, t, s });
    }
  }
  const idSet = new Set([...latest.values()].map((v) => v.id));
  const toDelete = rows.filter((r) => !idSet.has(r.id));
  const after = rows.filter((r) => idSet.has(r.id));
  const afterIds = new Set(after.map((r) => r.id));

  // 重算 summary（用删除后保留的结果）
  const allRows = db.prepare("SELECT * FROM ScenarioResult WHERE evalRunId = ?").all(runId);
  const kept = allRows.filter((r) => afterIds.has(r.id));

  const {averageScore:avgScore,dimensionScores:dimAvgs,scoringVersion} = savedAssessment(db,run.id,kept);
  const passSeen = new Set(); let passCount = 0;
  for (const r of kept) {
    if (passSeen.has(r.scenarioId)) continue;
    passSeen.add(r.scenarioId);
    if (r.totalScore >= 60) passCount++;
  }
  const redLine = kept.filter((r) => r.safetyLevel === 'red_line').length;

  const old = JSON.parse(run.summary || '{}');
  const oldScore = old.averageScore ?? '?';

  console.log('\n  run: ' + (run.name || runId).slice(0, 55));
  console.log('    行数: ' + rows.length + ' -> ' + kept.length + '（删 ' + toDelete.length + ' 条重复）');
  console.log('    综合分: ' + oldScore + ' -> ' + avgScore);
  console.log('    passCount: ' + (old.passCount ?? '?') + ' -> ' + passCount + ' | redLine: ' + (old.safetyRedLineCount ?? '?') + ' -> ' + redLine);

  if (APPLY) {
    const delStmt = db.prepare("DELETE FROM ScenarioResult WHERE id = ?");
    for (const r of toDelete) delStmt.run(r.id);
    const newSummary = {
      ...old,
      completedScenarios: kept.length,
      scoringVersion, averageScore: avgScore,
      passCount,
      dimensionAverages: dimAvgs,
      safetyRedLineCount: redLine,
    };
    db.prepare("UPDATE EvalRun SET summary = ? WHERE id = ?").run(JSON.stringify(newSummary), runId);
    totalDeleted += toDelete.length;
  }
}

console.log('\n' + (APPLY ? '=== 已清理 ' + totalDeleted + ' 条重复行 ===' : '=== 预览完成，加 --apply 执行 ==='));
db.close();