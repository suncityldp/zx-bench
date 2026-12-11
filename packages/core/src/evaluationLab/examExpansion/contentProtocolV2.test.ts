import {describe, expect, it} from 'vitest';
import {buildExamPaper, gradeReviewedMathPart, gradeReviewedMathPartV2, referenceOutput} from './index.js';

const part = buildExamPaper().parts.find(p => p.id === 'MX3-11-P1')!;
const merged = Object.fromEntries(part.items.map(i => [i.key, i.kind === 'exact' ? i.expected : i.reference]));
describe('complete math content submissions v2', () => {
  it('retains content with unrelated metadata and before a truncated revision', () => {
    const text = JSON.stringify({...merged, note: 'complete answer'});
    expect(gradeReviewedMathPart(part, text).earned).toBe(0);
    expect(gradeReviewedMathPartV2(part, text).earned).toBeCloseTo(part.points * .9);
    expect(gradeReviewedMathPartV2(part, text + '\n{"count":').earned).toBeCloseTo(part.points * .9);
  });
  it('uses the last complete answer for each item and preserves canonical credit', () => {
    expect(gradeReviewedMathPartV2(part, referenceOutput(part)).earned).toBe(part.points);
    const first = part.items[0];
    const result = gradeReviewedMathPartV2(part, JSON.stringify(merged) + '\n' + JSON.stringify({item: first.key, answer: 'wrong'}));
    expect(result.items.find(i => i.key === first.key)?.earned).toBe(0);
    expect(result.earned).toBeCloseTo((part.points - first.points) * .9);
  });
  it('does not accept conflicting duplicates or repair incomplete objects', () => {
    expect(gradeReviewedMathPartV2(part, '{"count":6').earned).toBe(0);
    const key = part.items[0].key;
    const result = gradeReviewedMathPartV2(part, JSON.stringify({...merged, items: [{item: key, answer: 'wrong'}]}));
    expect(result.items.find(i => i.key === key)?.earned).toBe(0);
  });
  it('preserves large integer tokens and braces inside strings', () => {
    const large = {...part, points: 10, items: [{key: 'n', kind: 'exact' as const, points: 10, expected: '123456789012345678901'}]};
    expect(gradeReviewedMathPartV2(large, '{"n":123456789012345678901,"note":"} {"}').earned).toBe(9);
  });
});
