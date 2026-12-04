import type { GoAppTask } from '@zxbench/types';
import { validateGoContract } from '@zxbench/core';
import { goEvidenceHash } from '../../../../packages/core/dist/go/katagoProtocol.js';
/** Candidate resources change; positions, reference budgets and eligibility stay bound to the source. */
export function goHighBudgetCondition(source:GoAppTask):GoAppTask {
  return goBudgetCondition(source,100000);
}
export function goBudgetCondition(source:GoAppTask,tokens:16000|32000|100000):GoAppTask {
  if(source.condition!=='base'||!source.eligible||source.kind==='finite_goal')throw Error('GO_BUDGET_SOURCE');
  const contract=structuredClone(source.contract);
  if(![16000,32000,100000].includes(tokens))throw Error('GO_BUDGET_PROFILE');
  contract.budget={...contract.budget,perTurnMaxOutputTokens:tokens,
    maxCumulativeOutputTokens:tokens===100000?tokens*contract.budget.maxModelCalls:Math.min(64000,tokens*contract.budget.maxModelCalls),episodeWallTimeoutMs:600000};
  if(!validateGoContract(contract).valid)throw Error('GO_BUDGET_CONTRACT');
  return {...structuredClone(source),id:source.id.replace(/--base$/,'--budget'+tokens),condition:'budget'+tokens,contract,
    contractHash:goEvidenceHash(contract),budgetSourceTaskId:source.id,budgetSourceContractHash:source.contractHash};
}
