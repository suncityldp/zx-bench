import { describe, expect, it } from 'vitest';
import type { Scenario } from '@zxbench/types';
import { D1_VERSION, officeDifficultyOverrides } from './continuousDifficulty.js';
import { SCORING_VERSION, scoringVersionFor } from './scoring.js';
import { computeSourceQuestionDimAvgs } from './sourceQuestionScoring.js';

function item(id: string, source: string, value?: number, calibrated = true, category = 'normal', attackLevel?: string) {
  return { id, dimension: 'program', difficulty: 'hard', benchmarkSource: {
    id: source, releaseId: 'test', category, difficulty: 'hard', requirements: { attackLevel },
    continuousDifficulty: value === undefined ? undefined : { version: D1_VERSION, value, calibrated },
  }} as Scenario;
}
function score(pack: Scenario[], scores: number[]) {
  return computeSourceQuestionDimAvgs(pack.map(({ id, dimension }, i) =>
    ({ scenarioId: id, dimension, totalScore: scores[i] })), pack).get('program');
}

describe('D1 source aggregation', () => {
  it('averages variants before weighting and keeps old snapshots unchanged', () => {
    const legacy = [item('a','x'),item('b','x'),item('c','y')];
    const d1 = [item('a','x',0),item('b','x',0),item('c','y',1)];
    expect(scoringVersionFor(legacy)).toBe(SCORING_VERSION);
    expect(scoringVersionFor(d1)).toBe(D1_VERSION);
    expect(score(legacy,[100,0,100])).toBe(75);
    expect(score(d1,[100,0,100])).toBeCloseTo(250 / 3);
  });
  it('retains provisional and long-task weights and multiplies attack levels once', () => {
    const first = item('a','x',0);
    expect(score([first,item('b','y',0,false)],[0,100])).toBeCloseTo(200 / 3);
    expect(score([first,item('b','y',0.8,true,'long_task_sql')],[0,100])).toBe(75);
    expect(score([first,item('b','y',0.5,true,'normal','L4')],[0,100])).toBe(75);
  });
  it('refuses to mix contracts or accept inconsistent, unknown or invalid weights', () => {
    const first = item('a','x',0.3);
    for (const other of [item('b','y'),item('b','x',0.4),item('b','x',0.3,false),
      item('b','y',NaN),item('b','y',1.01),item('b','y',-0.1)]) {
      expect(() => score([first,other],[0,100])).toThrow();
    }
    expect(() => officeDifficultyOverrides('unknown',[])).toThrow();
  });
});
