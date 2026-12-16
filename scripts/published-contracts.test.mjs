import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, readFileSync, realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {runtimeOutput} from './runtime-resource.mjs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';

const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const read = (relative) => readFileSync(path.join(root, relative));
const json = (relative) => JSON.parse(read(relative));
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

function isWithinRoot(file) {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

test('the public selection, scenario definitions, and execution bindings ship together', () => {
  const metadata = json('data/scenarios/benchmark-release.json');
  const scopeFile = path.posix.join('data/scenarios', metadata.executionScope.path);
  assert.equal(digest(read(scopeFile)), metadata.executionScope.sha256);
  const scope = json(scopeFile);
  const scenarios = json('data/scenarios/benchmark.json');
  assert.equal(scenarios.length, metadata.executionInstanceCount);
  assert.equal(new Set(scope.ids).size, scope.ids.length);
  assert.deepEqual([...scope.ids].sort(), scenarios.map(({id}) => id).sort());
  for (const scenario of scenarios) assert.equal(scenario.status, 'valid', scenario.id);
  assert.equal(new Set(metadata.migrationTasks.map(({taskId}) => taskId)).size, metadata.migrationTaskCount);
  assert.ok(metadata.migrationTasks.every(({taskId}) => Object.hasOwn(scope.localScenarioHashes, taskId)));

  const checked = new Map();
  for (const scenario of scenarios) {
    for (const contract of Object.values(scenario.requirements ?? {})) {
      if (!contract?.binding?.path) continue;
      const binding = contract.binding;
      assert.ok(!path.posix.isAbsolute(binding.path) && !path.win32.isAbsolute(binding.path), scenario.id);
      if (!checked.has(binding.path)) {
        const file = realpathSync(path.resolve(root, binding.path));
        assert.ok(isWithinRoot(file), binding.path);
        checked.set(binding.path, digest(readFileSync(file)));
      }
      assert.equal(checked.get(binding.path), binding.sha256, scenario.id);
    }
  }
  assert.ok(checked.size > 0);
});

test('the Office formula calculator keeps its frozen release bytes', () => {
  const canonical = read('scripts/office_calc_values.py');
  assert.equal(digest(canonical), '8381a32e433af11f958e3c46dc5fd2568e8ba1c3bbceb3989adc70fbcead206b');
  // The original 1.2 calculator was frozen with one CRLF at EOF.
  assert.equal(digest(Buffer.concat([canonical.subarray(0,-1),Buffer.from('\r\n')])),
    'cc1373162dce2877a63020031569e2260e2a3eff039e0f99b74de926ae36249f');
});

test('frozen local graders may retain their output path inside the opted-in root', (t) => {
  const allowed = path.resolve(tmpdir());
  const external = path.join(allowed, 'zxbench-frozen-verifier', 'case-A');
  const outside = path.join(path.dirname(allowed), 'zxbench-other', 'case-A');
  const original = process.env;
  t.after(() => { process.env = original; });
  process.env = { ...original };
  delete process.env.ZXBENCH_LOCAL_BENCHMARK_ROOT;
  process.env.ZXBENCH_FROZEN_BENCHMARK_ROOT = allowed;
  delete process.env.ZXBENCH_LOCAL_BENCHMARK_OUTPUT_ROOT;
  assert.ok(isWithinRoot(runtimeOutput(external)));
  process.env.ZXBENCH_LOCAL_BENCHMARK_OUTPUT_ROOT = allowed;
  assert.equal(runtimeOutput(external), external);
  assert.ok(isWithinRoot(runtimeOutput(outside)));
});

test('the public deployment entry points link to files in the checkout', () => {
  for (const document of ['README.md', 'README.en.md', 'docs/install-optional-resources-v0.3.md']) {
    for (const match of read(document).toString('utf8').matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = match[1];
      if (/^(?:#|[a-z][a-z\d+.-]*:)/i.test(target)) continue;
      const file = path.resolve(root, path.dirname(document), decodeURIComponent(target.split('#')[0]));
      assert.ok(isWithinRoot(file) && existsSync(file), `${document}: ${target}`);
    }
  }
});
