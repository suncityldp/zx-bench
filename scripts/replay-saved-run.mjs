import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {savedGraderCandidate} from '../apps/server/dist/runRecovery.js';
import { inspectMeasurement, orchestrateEvaluation, verifyBenchmarkPack } from '../packages/core/dist/index.js';
import { registerEvaluators } from '../apps/server/dist/registerEvaluators.js';
import {selectLatestScenarioResults} from '../apps/server/dist/resultSelection.js';
import { completeAssessment } from '../apps/server/dist/reportFinalization.js';

const args = process.argv.slice(2);
const option = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
const database = option('--database'), runId = option('--run'), directory = option('--out');
if (!database || !runId || !directory) throw Error('Usage: node scripts/replay-saved-run.mjs --database DB --run RUN --out NEW_DIRECTORY [--scenario ID] [--aggregate-only | --grader-failures]');
const out = path.resolve(directory);
fs.mkdirSync(out); // A new directory keeps every previous regrade reviewable.
const db = new DatabaseSync(path.resolve(database), { readOnly: true });
try {
  const run = db.prepare('SELECT * FROM EvalRun WHERE id=?').get(runId);
  if (!run?.manifest) throw Error('Frozen benchmark manifest required');
  const manifest = JSON.parse(run.manifest);
  verifyBenchmarkPack(manifest.benchmarkPack);
  const scenarios = manifest.benchmarkPack.scenarios;
  const rows = db.prepare('SELECT * FROM ScenarioResult WHERE evalRunId=? ORDER BY finishedAt,id').all(runId);
  const normalized = rows.map(row=>({...row,startedAt:typeof row.startedAt==='number'?new Date(row.startedAt).toISOString():row.startedAt,finishedAt:typeof row.finishedAt==='number'?new Date(row.finishedAt).toISOString():row.finishedAt}));
  const latest = new Map(selectLatestScenarioResults(normalized).map(row => [row.scenarioId, row]));
  const requested = option('--scenario');
  if (requested && !scenarios.some(s => s.id === requested)) throw Error('Scenario is outside the frozen run');
  const config = JSON.parse(run.config);
  registerEvaluators();
  const outcomes = [];
  const replayed = [];
  const failuresOnly=args.includes('--grader-failures');
  const scope=scenarios.filter(s=>{
    if(requested&&s.id!==requested)return false;
    const row=latest.get(s.id);
    return !failuresOnly||row&&['grader_process_failed','python_runtime_unavailable'].includes(inspectMeasurement(row).reason);
  });
  for (const scenario of scope) {
    const row = latest.get(scenario.id);
    if (!row) { outcomes.push({ scenarioId: scenario.id, status: 'missing_saved_answer' }); continue; }
    if (args.includes('--aggregate-only')) continue;
    try {
      const metadata = JSON.parse(row.outputMetadata);
      const result = await orchestrateEvaluation({ scenario,
        modelConfig: { id: run.modelConfigId, name: 'saved-candidate', provider: 'custom', baseUrl: 'http://127.0.0.1:1', apiKey: undefined, modelType: 'tested' },
        modelParams: {}, evalConfig: { ...config, judgeEnabled: false, semanticFinalReviewEnabled: false },
        constraints: config.constraints,
        savedCandidate: failuresOnly?savedGraderCandidate(scenario,row,config.auditVersion===1?config.runsPerQuestion??1:1):{ metadata, response: { content: row.modelOutput, reasoningContent: row.reasoningContent,
          finishReason: metadata.finishReason ?? 'unknown', usage: {inputTokens:0,outputTokens:0,totalTokens:0}, latencyMs:0,
          executionWorld: metadata.executionWorldTrace, shellLoop: metadata.shellExecutionTrace,
          agentLoop: metadata.agentLoopTrace } },
      });
      const measurement=inspectMeasurement(result);
      fs.writeFileSync(path.join(out, encodeURIComponent(scenario.id) + '.json'), JSON.stringify(result, null, 2), {flag:'wx'});
      replayed.push(result);
      outcomes.push({scenarioId:scenario.id,originalResultId:row.id,status:measurement.measured?'replayed':'unmeasured',
        reason:measurement.reason,before:row.totalScore,after:measurement.measured?result.totalScore:null});
    } catch (error) {
      outcomes.push({ scenarioId:scenario.id, status:'unavailable', error:error.message });
    }
  }
  const receipt = { policy:'saved-run-shadow-v1', runId, frozenPackHash:manifest.benchmarkPack.hash,
    candidateRequests:0, judgeRequests:0, originalSummary:JSON.parse(run.summary ?? '{}'),
    currentAggregate:completeAssessment([...latest.values()],scenarios),
    replayedAssessment:args.includes('--aggregate-only')||!scope.length?null:completeAssessment(replayed,scope), outcomes };
  fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(receipt,null,2),{flag:'wx'});
  console.log(JSON.stringify({receipt:path.join(out,'receipt.json'),outcomes:outcomes.length,unavailable:outcomes.filter(r=>r.status==='unavailable').length}));
} finally { db.close(); }
