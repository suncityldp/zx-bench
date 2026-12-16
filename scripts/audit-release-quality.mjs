import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { releasedBenchmark, selectReleasedPack } from '../apps/server/dist/releasedBenchmark.js';
import { releaseQuality } from '../apps/server/dist/releaseQuality.js';

// All SQL reads use SQLite's read-only mode. No provider or Judge requests.
const args = process.argv.slice(2);
const option = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
const root = fileURLToPath(new URL('../', import.meta.url));
const scenarios = [...releasedBenchmark().byId.values()];
const frozen = selectReleasedPack(scenarios, {}).scenarios;
const current = new Map(frozen.map(s => [s.id, s.scenarioHash]));
const report = releaseQuality(scenarios);
const filename = option('--database');
if (filename) {
  const db = new DatabaseSync(path.resolve(filename), { readOnly: true });
  try {
    const coverage = new Map();
    const query = db.prepare(`SELECT s.scenarioId, s.environmentError,
      json_extract(s.outputMetadata,'$.evaluationAudit.scenarioHash') AS scenarioHash
      FROM ScenarioResult s JOIN EvalRun r ON r.id=s.evalRunId WHERE r.status='completed'`);
    for (const row of query.iterate()) {
      if (!current.has(row.scenarioId) || row.environmentError) continue;
      const entry = coverage.get(row.scenarioId) ?? { byId: 0, byHash: 0 };
      entry.byId++;
      if (row.scenarioHash === current.get(row.scenarioId)) entry.byHash++;
      coverage.set(row.scenarioId, entry);
    }
    report.coverage = report.rows.map(row => ({ id: row.id,
      expectedScenarioHash: current.get(row.id), ...(coverage.get(row.id) ?? { byId: 0, byHash: 0 }) }));
    report.coverageScope = 'completed_non_environment_rows_exact_current_question_hash; scorer_and_request_equivalence_not_inferred';
  } finally { db.close(); }
}
const destination = option('--out');
const text = JSON.stringify(report, null, 2) + '\n';
if (destination) fs.writeFileSync(path.resolve(root, destination), text, { flag: 'wx' });
else process.stdout.write(text);
