import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { createBenchmarkPack } from '../packages/core/dist/index.js';

test('aggregate shadow uses the selected denominator and leaves SQLite bytes unchanged', context => {
  fs.mkdirSync('output', { recursive: true });
  const temp = fs.mkdtempSync(path.resolve('output/replay-cli-'));
  context.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const filename = path.join(temp,'fixture.db');
  const db = new DatabaseSync(filename);
  const scenarios = ['a','b'].map(id => ({id,dimension:'program',difficulty:'medium'}));
  const pack = createBenchmarkPack(scenarios);
  db.exec(`CREATE TABLE EvalRun(id TEXT,modelConfigId TEXT,manifest TEXT,config TEXT,summary TEXT);
    CREATE TABLE ScenarioResult(id TEXT,evalRunId TEXT,scenarioId TEXT,dimension TEXT,
      totalScore REAL,outputMetadata TEXT,modelOutput TEXT,startedAt INTEGER,finishedAt INTEGER);`);
  db.prepare('INSERT INTO EvalRun VALUES(?,?,?,?,?)').run('run','model',JSON.stringify({benchmarkPack:pack}),'{}','{"averageScore":100}');
  db.prepare('INSERT INTO ScenarioResult VALUES(?,?,?,?,?,?,?,?,?)').run('one','run','a','program',100,'{}','saved answer',1,2);
  db.close();
  const digest = () => createHash('sha256').update(fs.readFileSync(filename)).digest('hex');
  const before = digest(), out = path.join(temp,'shadow');
  const result = spawnSync(process.execPath,['scripts/replay-saved-run.mjs','--database',filename,'--run','run','--out',out,'--aggregate-only'],{encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  const receipt = JSON.parse(fs.readFileSync(path.join(out,'receipt.json'),'utf8'));
  assert.equal(receipt.currentAggregate.averageScore,50);
  assert.equal(receipt.currentAggregate.measurement.scoringComplete,false);
  assert.equal(receipt.candidateRequests,0);
  assert.equal(receipt.judgeRequests,0);
  assert.equal(digest(),before);
});
