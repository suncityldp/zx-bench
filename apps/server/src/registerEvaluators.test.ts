import { expect, it } from 'vitest';
import { getEvaluator, getGraderContract } from '@zxbench/core';
import { registerEvaluators } from './registerEvaluators.js';
import { releasedBenchmark } from './releasedBenchmark.js';

// These contracts are dispatched directly by the orchestrator to dedicated runners.
const directGraders = new Set([
  'qualified_native_artifact', 'source11_native_register',
  'selected_complete_json', 'selected_complete_program', 'selected_complete_structured',
]);

it('resolves every released scenario to a registered scorer or a direct execution contract', () => {
  registerEvaluators();
  const unresolved = [...releasedBenchmark().byId.values()]
    .filter(scenario => directGraders.has(scenario.grader)
      ? getGraderContract(scenario.grader)?.version !== scenario.graderVersion
      : !getEvaluator(scenario.grader, scenario.graderVersion))
    .map(scenario => `${scenario.id}: ${scenario.grader}@${scenario.graderVersion}`);
  expect(unresolved).toEqual([]);
});
