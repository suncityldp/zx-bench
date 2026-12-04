import type { Evaluator } from '../evaluators/index.js';
import { validateScenario } from '../contracts/validateScenario.js';
import { hashScenario, hashScenarioShort } from '../contracts/canonicalize.js';
import { GoDatasetError } from './state.js';
import { requireGoContract } from './contract.js';
import { createGoStateEvidence, GO_STATE_GRADER_VERSION } from './stateScoring.js';

/** Explicit registration in the experimental runner only, until its aggregation policy is wired. */
export const goStateTrackingEvaluator: Evaluator = {
  name: 'go_state_tracking', version: GO_STATE_GRADER_VERSION,
  async evaluate(scenario, output) {
    if (scenario.graderVersion !== GO_STATE_GRADER_VERSION) throw new GoDatasetError('GRADER_VERSION', 'Unsupported Go grader version');
    const validation = validateScenario(scenario, { strict: true });
    if (scenario.grader !== 'go_state_tracking' || validation.errors.length
      || ![hashScenario(scenario), hashScenarioShort(scenario)].includes(scenario.scenarioHash)) {
      throw new GoDatasetError('SCENARIO_INVALID', 'Go state scenario is invalid or its frozen hash changed');
    }
    const { contract } = requireGoContract(scenario.requirements);
    const receipt = createGoStateEvidence(contract, output), grade = receipt.grade;
    return { totalScore: grade.score, deterministicScore: grade.score, formatParseSuccess: grade.protocolValid,
      axisScores: { ...grade.axes }, axisEvidence: { board: 'rule', captures: 'rule', toMove: 'rule', legality: 'rule' },
      axisCoverage: 1, structuredAnswer: grade.parsed, safetyLevel: 'safe', humanReviewRequired: false,
      evidence: [`GO_STATE_RULES: ${receipt.rulesVersion}`, `GO_STATE_HASH: ${receipt.stateHash}`,
        `GO_STATE_EVIDENCE_HASH: ${receipt.evidenceHash}`, ...grade.errors], goStateEvidence: receipt };
  },
};
