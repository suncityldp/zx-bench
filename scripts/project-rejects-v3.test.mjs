import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hashScenarioShort } from '../packages/core/dist/contracts/canonicalize.js';
import { withCsvRejectContract } from './project-rejects-v3.mjs';

const source = JSON.parse(readFileSync(new URL('../data/scenarios/benchmark.json', import.meta.url)))
  .find(row => row.id === 'CP-L4-TS-002');
test('CSV revision changes only its own contract and fixture, and rejects drift', () => {
  const before = structuredClone(source);
  assert.equal(source.scenarioVersion, '3.0.1-gb');
  assert.equal(source.scenarioHash, '13b8dc338678e7fd');
  assert.equal(hashScenarioShort(source), source.scenarioHash);
  assert.ok(source.promptTemplate.includes('out + ".rejects"'));
  assert.ok(source.promptTemplate.includes('1,000,000,000 字节'));
  const files = new Map(source.requirements.hiddenTestFiles.map(file => [file.path, file.content]));
  assert.ok(files.has('tests/hidden/bigfile.js'));
  assert.ok(files.get('tests/hidden/rejects.test.ts')?.includes('invalid_third_column'));
  assert.ok(files.get('tests/hidden/rejects.test.ts')?.includes('invalid_column_count'));
  assert.ok(files.get('tests/hidden/run_pipeline.ts')?.includes('ZX_PEAK_KIB='));
  assert.throws(() => withCsvRejectContract(source, hashScenarioShort), /Expected frozen CSV pipeline 2\.1\.0/);
  assert.throws(() => withCsvRejectContract({ ...source, promptTemplate: 'changed' }, hashScenarioShort));
  assert.deepEqual(source, before);
});