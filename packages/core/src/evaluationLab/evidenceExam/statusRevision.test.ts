import { expect, it } from 'vitest';
import { buildEvidenceClarification, EVIDENCE_CLARIFICATION_VERSION, buildEvidenceExam, buildEvidenceStatusRevision, buildEvidenceSupportRevision,
  EVIDENCE_SUPPORT_VERSION, EVIDENCE_STATUS_VERSION, gradePart, referenceOutput } from './index.js';

const parts = buildEvidenceExam().parts;
it.each(['HX3-10-P3', 'HX3-10-P4'])('allows the original licence only as corroboration for day 13 on %s', id => {
  const base = parts.find(p => p.id === id)!;
  const prior = buildEvidenceSupportRevision(base)!;
  const current = buildEvidenceStatusRevision(base)!;
  const record = JSON.parse(referenceOutput(current, EVIDENCE_STATUS_VERSION));
  const grade = () => gradePart(current, JSON.stringify(record), EVIDENCE_STATUS_VERSION).earned;
  expect(grade()).toBe(current.points);
  record.answer.day13.sources = ['S01','S03'];
  expect(gradePart(prior, JSON.stringify(record), EVIDENCE_SUPPORT_VERSION).earned).toBeLessThan(prior.points);
  if (id === 'HX3-10-P3') record.answer.sources = ['S01','S03'];
  expect(grade()).toBe(current.points);
  for (const sources of [['S01'], ['S01','S03','S03'], ['S03','S01'], ['S03','Z99']]) {
    record.answer.day13.sources = sources;
    expect(grade()).toBeLessThan(current.points);
  }
  record.answer.day13.sources = ['S01','S03'];
  record.answer.day13.value = true;
  expect(grade()).toBeLessThan(current.points);
});

it('separates a direct refund conflict from a blocked calculation', () => {
  const current = buildEvidenceStatusRevision(parts.find(p => p.id === 'DX3-01-P4')!)!;
  expect(current.question.messages[0].content).toContain('各字段的 status 分开判断');
  const record = JSON.parse(referenceOutput(current, EVIDENCE_STATUS_VERSION));
  expect(record.answer.refund_amount.status).toBe('conflict');
  expect(record.answer.recognized_net).toEqual({status:'unknown',value:null});
  const grade = () => gradePart(current, JSON.stringify(record), EVIDENCE_STATUS_VERSION).earned;
  expect(grade()).toBe(current.points);
  record.answer.recognized_net.status = 'conflict';
  expect(grade()).toBeLessThan(current.points);
});
it('publishes the independent source list on both variants without leaking the answer', () => {
  const base = parts.find(p => p.id === 'HX3-02-P1')!;
  const current = buildEvidenceStatusRevision(base)!;
  const schema = current.question.messages[0].content.split('公开输出结构（public-contract-v3）：')[1].split('\n')[0];
  expect(schema).not.toContain('S01');
  for (const variant of JSON.parse(schema)[0].answer.oneOf) {
    expect(variant.required).toContain('independent_sources');
    expect(variant.properties.independent_sources).toEqual({type:'array',items:{type:'string'}});
  }
  const record = JSON.parse(referenceOutput(current, EVIDENCE_STATUS_VERSION));
  delete record.answer.independent_sources;
  expect(gradePart(current, JSON.stringify(record), EVIDENCE_STATUS_VERSION).earned).toBeLessThan(current.points);
});

it.each([['HX3-03-P1','丙'],['HX3-03-P2','己'],['HX3-03-P4','A_庚'],['HX3-04-P4','甲']])(
  'accepts both Boolean possibilities only for an unresolved binary question %s', (id, field) => {
    const base = parts.find(p => p.id === id)!;
    const prior = buildEvidenceClarification(base)!;
    const current = buildEvidenceStatusRevision(base)!;
    expect(current.question).toEqual(prior.question);
    const record = JSON.parse(referenceOutput(current, EVIDENCE_STATUS_VERSION));
    const claim = record.answer[field];
    delete claim.value;
    claim.candidates = [false,true];
    const grade = () => gradePart(current, JSON.stringify(record), EVIDENCE_STATUS_VERSION).earned;
    expect(gradePart(prior, JSON.stringify(record), EVIDENCE_CLARIFICATION_VERSION).earned).toBeLessThan(prior.points);
    expect(grade()).toBe(current.points);
    claim.candidates = [true,false];
    expect(grade()).toBe(current.points);
    for (const list of [[true,true],['true','false'],[false],[true,false,true]]) {
      claim.candidates = list;
      expect(grade()).toBeLessThan(current.points);
    }
    claim.candidates = [true,false];
    claim.value = true;
    expect(grade()).toBeLessThan(current.points);
    delete claim.value;
    claim.sources = ['Z99'];
    expect(grade()).toBeLessThan(current.points);
  });

it('asks for the region rather than a yes/no claim about inferability', () => {
  const base = parts.find(p => p.id === 'HX3-05-P3')!;
  const current = buildEvidenceStatusRevision(base)!;
  expect(current.question.messages[0].content).toContain('哪一地区改善率更高');
  expect(current.items).toEqual(buildEvidenceClarification(base)!.items);
  expect(buildEvidenceStatusRevision(parts.find(p => p.id === 'HX3-03-P3')!)).toBeUndefined();
});
