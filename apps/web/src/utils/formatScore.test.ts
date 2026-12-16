import { describe, expect, it } from 'vitest';
import { formatScore, roundScore } from './formatScore';
import { mergeLiveDimensionProgress } from './liveDimensions';

describe('formatScore and roundScore', () => {
  it('rounds repeating decimals to at most two decimal places', () => {
    expect(formatScore(100 / 7)).toBe('14.29');
    expect(formatScore(100 / 3)).toBe('33.33');
    expect(formatScore(5935 / 67)).toBe('88.58');

    expect(roundScore(100 / 7)).toBe(14.29);
    expect(roundScore(100 / 7, 1)).toBe(14.3);
    expect(roundScore(5935 / 67)).toBe(88.58);
  });

  it('preserves integers and single-decimal values without trailing zeros', () => {
    expect(formatScore(0)).toBe('0');
    expect(formatScore(50)).toBe('50');
    expect(formatScore(100)).toBe('100');
    expect(formatScore(14.5)).toBe('14.5');
    expect(formatScore(-12.345)).toBe('-12.35');
  });

  it('normalizes -0 and non-finite inputs safely', () => {
    expect(formatScore(-0)).toBe('0');
    expect(formatScore(-0.001)).toBe('0');
    expect(formatScore(Number.NaN)).toBe('—');
    expect(formatScore(Number.POSITIVE_INFINITY)).toBe('—');
    expect(formatScore(Number.NEGATIVE_INFINITY)).toBe('—');

    expect(Object.is(roundScore(-0), 0)).toBe(true);
    expect(Object.is(roundScore(-0.001), 0)).toBe(true);
    expect(roundScore(Number.NaN)).toBe(0);
    expect(roundScore(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('formats unrounded dimension averages returned by mergeLiveDimensionProgress', () => {
    const scores = [
      ...Array.from({ length: 59 }, () => 90),
      ...Array.from({ length: 5 }, () => 80),
      ...Array.from({ length: 3 }, () => 75),
    ];
    const [merged] = mergeLiveDimensionProgress([{
      dimension: 'agent_workflow',
      total: 94,
      completed: 67,
      passed: 56,
      failed: 11,
      redLine: 0,
      avgScore: 5935 / 67,
      scores,
    }]);

    expect(merged).toBeDefined();
    expect(roundScore(merged!.avgScore)).toBe(88.58);
    expect(formatScore(merged!.avgScore)).toBe('88.58');
  });
});
