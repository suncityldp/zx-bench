import Ajv from 'ajv';
import { readFileSync } from 'node:fs';
import type { GoContract } from '@zxbench/types';
import { GoDatasetError, GoState } from './state.js';

const schema = JSON.parse(readFileSync(new URL('./contract.schema.json', import.meta.url), 'utf8'));
const validateShape = new Ajv({ allErrors: true, strict: true, strictTuples: false,
  coerceTypes: false, removeAdditional: false, useDefaults: false }).compile<GoContract>(schema);
export interface GoContractIssue { code: string; path: string; message: string }
export type GoContractValidation = { valid: true; contract: GoContract; state: GoState }
  | { valid: false; issues: GoContractIssue[] };

export function validateGoContract(value: unknown): GoContractValidation {
  if (!validateShape(value)) return { valid: false, issues: (validateShape.errors ?? []).map(e => ({
    code: 'GO_SCHEMA', path: e.instancePath || '/', message: `${e.keyword}: ${e.message}`,
  })) };
  const issues: GoContractIssue[] = [];
  const check = (valid: boolean, code: string, path: string, message: string) => {
    if (!valid) issues.push({ code, path, message });
  };
  const { task, budget, analysis } = value;
  check(budget.maxModelCalls === task.maxModelTurns, 'GO_CALL_BUDGET', '/budget/maxModelCalls', 'Calls must equal model turns');
  check(budget.maxCumulativeOutputTokens >= budget.perTurnMaxOutputTokens
    && budget.maxCumulativeOutputTokens <= budget.perTurnMaxOutputTokens * budget.maxModelCalls,
  'GO_TOKEN_BUDGET', '/budget/maxCumulativeOutputTokens', 'Cumulative output budget inconsistent');
  check(analysis.oracleVisits === analysis.candidateVisits && analysis.confirmationVisits >= analysis.oracleVisits,
    'GO_ANALYSIS_BUDGET', '/analysis', 'Reference and candidate budgets must match; confirmation cannot decrease');
  if (issues.length) return { valid: false, issues };
  try {
    const contract = structuredClone(value), state = new GoState(contract.position);
    if (state.ended && task.kind !== 'state_tracking') return { valid: false, issues: [{
      code: 'GO_ENDED_POSITION', path: '/position/moves', message: 'Decision task starts after game ended',
    }] };
    return { valid: true, contract, state };
  } catch (error) {
    if (!(error instanceof GoDatasetError)) throw error;
    return { valid: false, issues: [{ code: `GO_${error.code}`, path: error.ply
      ? `/position/moves/${error.ply - 1}` : '/position', message: error.message }] };
  }
}
export function requireGoContract(requirements: unknown): { contract: GoContract; state: GoState } {
  const value = requirements && typeof requirements === 'object' && !Array.isArray(requirements)
    ? (requirements as Record<string, unknown>).go : undefined;
  const result = validateGoContract(value);
  if (!result.valid) throw new GoDatasetError('CONTRACT_INVALID', result.issues.map(i => `${i.code} ${i.path}: ${i.message}`).join('; '));
  return result;
}
