// Use the same frozen source denominator as the report. Never reconstruct a pool from old means.
import {verifyBenchmarkPack} from '@zxbench/core';
import {completeAssessment} from '../../dist/reportFinalization.js';
import {selectLatestScenarioResults} from '../../dist/resultSelection.js';

export function savedAssessment(db, runId, rows) {
  const run = db.prepare('SELECT manifest FROM EvalRun WHERE id=?').get(runId);
  const pack = JSON.parse(run?.manifest ?? 'null')?.benchmarkPack;
  if (!pack) throw new Error('Cannot rescore without frozen scenarios: '+runId);
  verifyBenchmarkPack(pack);
  return completeAssessment(selectLatestScenarioResults(rows.map(r=>({...r, finishedAt:new Date(r.finishedAt), startedAt:new Date(r.startedAt)}))),pack.scenarios);
}
