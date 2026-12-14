// node scripts/build-project-contract-revisions.mjs <new-file.json>
// Exports the same revisions selected for new runs. Never updates the bank or historical scores.
import { readFileSync, writeFileSync } from 'node:fs';
import { hashScenarioShort } from '../packages/core/dist/contracts/canonicalize.js';
import { projectIds, reviseProject } from './project-contract-revisions.mjs';

const bank = JSON.parse(readFileSync(new URL('../data/scenarios/benchmark.json', import.meta.url)));
const output = projectIds.map(id => {
  const scenario = reviseProject(bank.find(row => row.id === id), hashScenarioShort);
  if (!scenario) throw new Error('Unexpected source ' + id);
  return scenario;
});
writeFileSync(process.argv[2], JSON.stringify(output, null, 2) + '\n', { flag: 'wx' });
