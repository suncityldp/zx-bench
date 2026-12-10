import { describe, expect, it } from 'vitest';
import type { CriterionResult } from '@zxbench/types';
import { groupRecordedChecks } from './recordedChecks';

const check = (id: string, status: CriterionResult['status'], evidence = 'Recorded evidence'): CriterionResult =>
  ({ id, status, evidence, description: id, source: 'rule', critical: false });

describe('display of recorded evaluation checks', () => {
  it('labels a 2/2 runtime-only result without consulting or modifying the score', () => {
    const result = Object.freeze({
      totalScore: 0,
      evidence: ['PROGRESSIVE_PART: earned=0/30'],
      criterionResults: Object.freeze([
        check('answer_first', 'pass', 'Final answer begins on the first line'),
        check('hard_time_limit', 'pass', 'Completed within the allotted time'),
      ]),
    });
    expect(groupRecordedChecks(result.criterionResults)).toEqual([{
      kind: 'runtime', checks: result.criterionResults, passed: 2, failed: 0, unmeasured: 0, color: 'green',
    }]);
    expect(result.totalScore).toBe(0);
    expect(result.evidence).toEqual(['PROGRESSIVE_PART: earned=0/30']);
  });

  it('separates run checks from other checks and does not count unmeasured as failed', () => {
    const runtime = check('token_budget', 'unmeasured', 'Token count unavailable');
    const formula = check('formula', 'fail', 'Incorrect amount');
    const structure = check('schema', 'pass');
    expect(groupRecordedChecks([formula, runtime, structure])).toEqual([
      { kind: 'runtime', checks: [runtime], passed: 0, failed: 0, unmeasured: 1, color: 'default' },
      { kind: 'other', checks: [formula, structure], passed: 1, failed: 1, unmeasured: 0, color: 'red' },
    ]);
  });

  it('leaves unrecorded historical checks empty rather than inventing a pass or failure', () => {
    expect(groupRecordedChecks(undefined)).toEqual([]);
    expect(groupRecordedChecks([])).toEqual([]);
  });
});
