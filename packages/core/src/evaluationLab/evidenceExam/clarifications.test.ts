import { describe, it, expect } from 'vitest';
import { buildEvidenceExam, buildCitationRevision, buildEvidenceClarification, buildSchemaEvidenceRevision, gradePart, EVIDENCE_CLARIFICATION_VERSION, EVIDENCE_CITATIONS_VERSION, EVIDENCE_SCHEMA_CONTRACT_VERSION, referenceOutput } from './index.js';

describe('hallucination status and source rules', () => {
  const parts = buildEvidenceExam().parts;
  const v = EVIDENCE_CLARIFICATION_VERSION;
  it('keeps the three statuses in the prompt and preserves old snapshots', () => {
    const rows = parts.filter(p => p.id.startsWith('HX3-') && buildSchemaEvidenceRevision(p)?.question.messages[0].content.includes('"unknown"'));
    expect(rows).toHaveLength(42);
    for (const part of rows) {
      const old = buildSchemaEvidenceRevision(part)!;
      const next = buildEvidenceClarification(part)!;
      const text = next.question.messages[0].content;
      expect(text).toContain('"enum":["determined","insufficient","conflict"]');
      expect(text).not.toContain('"unknown"');
      expect(old.question.messages[0].content).toContain('"unknown"');
      expect(next.question.questionHash).not.toBe(old.question.questionHash);
      const ref = referenceOutput(next,v);
      expect(ref).not.toContain('"status":"unknown"');
      expect(gradePart(next,ref,v).earned,part.id).toBe(part.points);
    }
  });
  it('accepts both Boolean outcomes only on unresolved licence claims in the new prompt', () => {
    const base = parts.find(x => x.id === 'HX3-10-P4')!;
    const next = buildEvidenceClarification(base)!;
    const prior = buildCitationRevision(base)!;
    const record = JSON.parse(referenceOutput(next,v));
    const score = () => gradePart(next,JSON.stringify(record),v).earned;
    const retro = record.answer.day8_retro_review;
    delete retro.value;
    retro.candidates = [false, true];
    record.answer.day10_future_validity.candidates = [true, false];
    expect(score()).toBe(next.points);
    expect(gradePart(prior,JSON.stringify(record),EVIDENCE_CITATIONS_VERSION).earned).toBeLessThan(prior.points);
    for (const patch of [
      {candidates:[true]}, {candidates:[false,false]}, {candidates:[0,1]},
      {candidates:[true,false,true]}, {value:false}, {status:'conflict'}, {sources:['S03']},
    ]) {
      record.answer.day8_retro_review = {...retro, ...patch};
      expect(score()).toBeLessThan(next.points);
    }
    record.answer.day8_retro_review = retro;
    record.answer.day13.candidates = [true,false];
    expect(score()).toBeLessThan(next.points);
  });
  it('permits the measurement validity note only for R pH, with both primary records', () => {
    const base = parts.find(x => x.id === 'HX3-02-P4')!;
    const next = buildEvidenceClarification(base)!;
    const old = buildSchemaEvidenceRevision(base)!;
    const record = JSON.parse(referenceOutput(next,v));
    record.answer.R_ph.sources = ['S03','S06','S07'];
    expect(gradePart(next,JSON.stringify(record),v).earned).toBe(next.points);
    expect(gradePart(old,JSON.stringify(record),EVIDENCE_SCHEMA_CONTRACT_VERSION).earned).toBeLessThan(old.points);
    for (const sources of [['S06','S07'],['S03','S07'],['S03','S06','S07','S07'],['S03','S07','S06']]) {
      record.answer.R_ph.sources = sources;
      expect(gradePart(next,JSON.stringify(record),v).earned).toBeLessThan(next.points);
    }
    record.answer.R_ph.sources = ['S03','S06'];
    record.answer.R_mass.sources = ['S07'];
    expect(gradePart(next,JSON.stringify(record),v).earned).toBeLessThan(next.points);
  });
});

describe('supporting citations in new data extraction questions', () => {
  const parts = buildEvidenceExam().parts;
  it.each([
    ['DX3-07-P3', ['A02','A07']],
    ['DX3-07-P4', ['A01','A02','A08']],
    ['DX3-08-P4', ['M02']],
    ['DX3-10-P4', ['T01']],
  ] as const)('accepts supporting records only in the new %s snapshot', (id, additions) => {
    const base = parts.find(x=>x.id===id)!;
    const next = buildEvidenceClarification(base)!;
    const prior = buildCitationRevision(base) ?? base;
    const v = EVIDENCE_CLARIFICATION_VERSION;
    const record = JSON.parse(referenceOutput(next, v));
    const required: string[] = record.answer.sources;
    const sources = [...required, ...additions].sort();
    const answer = (refs:string[]) => JSON.stringify({...record, answer:{...record.answer, sources:refs}});
    const points = (refs:string[]) => gradePart(next, answer(refs), v).earned;
    expect(points(required)).toBe(next.points);
    expect(points(sources)).toBe(next.points);
    expect(points(sources.filter(x=>x!==required[0]))).toBeLessThan(next.points);
    expect(points([...sources,'Z99'])).toBeLessThan(next.points);
    expect(points([...sources,...additions].sort())).toBeLessThan(next.points);
    expect(points([...sources].reverse())).toBeLessThan(next.points);
    expect(gradePart(prior, answer(sources), id==='DX3-10-P4' ? undefined : EVIDENCE_CITATIONS_VERSION).earned).toBeLessThan(prior.points);
  });
});
