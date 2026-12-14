import { expect, it } from 'vitest';
import { buildEvidenceExam, buildEvidenceClarification, buildEvidenceSupportRevision,
  EVIDENCE_CLARIFICATION_VERSION, EVIDENCE_SUPPORT_VERSION, gradePart, referenceOutput } from './index.js';

const parts = buildEvidenceExam().parts;
it.each([
  ['HX3-09-P3', 'S01', 'S04'],
  ['HX3-05-P4', 'S04', 'S01'],
])('allows only the related supporting record without replacing the primary source on %s', (id, extra, primary) => {
  const base = parts.find(p => p.id === id)!;
  const old = buildEvidenceClarification(base)!;
  const part = buildEvidenceSupportRevision(base)!;
  const record = JSON.parse(referenceOutput(part, EVIDENCE_SUPPORT_VERSION));
  const claim = record.answer.overall_rate ?? record.answer;
  const score = (sources: string[]) => {
    claim.sources = sources;
    return gradePart(part, JSON.stringify(record), EVIDENCE_SUPPORT_VERSION).earned;
  };
  expect(part.question.questionHash).not.toBe(old.question.questionHash);
  expect(score([primary])).toBe(part.points);
  expect(score([primary, extra].sort())).toBe(part.points);
  expect(gradePart(old, JSON.stringify(record), EVIDENCE_CLARIFICATION_VERSION).earned).toBeLessThan(old.points);
  for (const invalid of [[extra], [extra, extra, primary].sort(), [primary, extra].sort().reverse(), [primary, 'Z99']])
    expect(score(invalid)).toBeLessThan(part.points);
  claim.value = 99;
  expect(score([primary, extra].sort())).toBeLessThan(part.points);
});
