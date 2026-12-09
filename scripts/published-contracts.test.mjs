import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, readFileSync, realpathSync} from 'node:fs';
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
  assert.equal(digest(read('scripts/office_calc_values.py')),
    'cc1373162dce2877a63020031569e2260e2a3eff039e0f99b74de926ae36249f');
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
