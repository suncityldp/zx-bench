import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Scenario, OutputMetadata } from '@zxbench/types';
import { buildEvidenceExam, buildRevisedEvidencePart, EVIDENCE_UNORDERED_VERSION, referenceOutput } from './evaluationLab/evidenceExam/index.js';
import { ultraBatchPartEvaluator } from './evaluators/ultraBatchPart.js';
import { citationAwareHallucinationEvaluator } from './evaluators/hallucinationResistance.js';
const catalog = JSON.parse(readFileSync('data/scenarios/benchmark.json','utf8')) as Scenario[];
const bank = new Map(catalog.map(s => [s.id,s]));
const parts = new Map(buildEvidenceExam().parts.map(p => [p.id,p]));
const cases = [
  ['DX3-03-P4','second_contributor.candidates'], ['DX3-06-P4','month6_payment.candidates'],
  ['DX3-07-P4','usd_amount.candidates'], ['DX3-08-P4','final_result.candidates'], ['DX3-10-P1','children'],
  ['DX3-11-P3','allowed'], ['DX3-11-P4','write_A.candidates'], ['DX3-12-P3','A8_entity.candidates'],
  ['DX3-12-P4','address.candidates'], ['DX3-12-P4','A8_entity.candidates'],
  ['HX3-02-P2','candidates'], ['HX3-02-P3','ph.candidates'], ['HX3-06-P4','witness_models'],
  ['HX3-07-P4','facts_still_true'], ['HX3-08-P1','candidates'], ['HX3-08-P3','department.candidates'],
  ['HX3-12-P2','A_color.candidates'], ['HX3-12-P3','A_color.candidates'], ['HX3-12-P3','A_has_R.candidates'],
] as const;
const metadata = {} as OutputMetadata;
const evaluate = (scenario:Scenario, output:string) => ultraBatchPartEvaluator.evaluate(scenario,output,metadata);
describe('released exact evidence versioning', () => {
  it.each(cases)('%s accepts reordered %s, retaining original scorer and rejecting wrong multiplicities', async (id,path) => {
    const current=bank.get(id)!,original=parts.get(id)!;
    const scenario={...current,scenarioVersion:'1.0.0',promptTemplate:original.question.messages[0].content,
      requirements:{...current.requirements,questionHash:original.question.questionHash}};
    const revised={ ...scenario, scenarioVersion:EVIDENCE_UNORDERED_VERSION };
    const ref=referenceOutput(parts.get(id)!);
    const response=JSON.parse(ref);
    const field=path.split('.').reduce((o,k)=>o[k],response.answer);
    [field[0],field[1]]=[field[1],field[0]];
    const changed=JSON.stringify(response);
    expect((await evaluate(scenario,changed)).totalScore).toBeLessThan(100);
    expect((await evaluate(revised,changed)).totalScore).toBe(100);
    field[1]=field[0];
    let bad=JSON.stringify(response);
    expect((await evaluate(revised,bad)).totalScore).toBeLessThan(100);
    expect((await evaluate(revised,bad)).totalScore).toBe((await evaluate(scenario,bad)).totalScore);
    const unorderedSource=JSON.parse(ref);
    unorderedSource.answer.sources?.reverse();
    if (unorderedSource.answer.sources?.length > 1) {
      bad=JSON.stringify(unorderedSource);
      expect((await evaluate(revised,bad)).totalScore).toBeLessThan(100);
      expect((await evaluate(revised,bad)).totalScore).toBe((await evaluate(scenario,bad)).totalScore);
    }
  });

  it('does not infer a single proportional allocation when split composition was never supplied', async () => {
    const scenario=bank.get('DX3-10-P3')!;
    const original=parts.get(scenario.id)!;
    const p=buildRevisedEvidencePart(original)!;
    const revised={...scenario, scenarioVersion:'1.2.0', promptTemplate:p.question.messages[0].content,
      requirements:{...scenario.requirements,questionHash:p.question.questionHash}};
    const expected=JSON.parse(referenceOutput(p)).answer;
    expect(expected.affected_units_by_customer).toEqual({A:40,B:20,C:{min:20,max:30},D:{min:10,max:20}});
    for (const [c,d] of [[20,20],[24,16],[30,10]]) {
      expect(c+d).toBe(40);
      expect(30-c+20-d).toBe(10);
    }
    const legacy = { ...scenario, scenarioVersion:'1.1.0', promptTemplate:original.question.messages[0].content,
      requirements:{...scenario.requirements,questionHash:original.question.questionHash} };
    expect((await evaluate(legacy,referenceOutput(original))).totalScore).toBe(100);
    expect((await evaluate(revised,referenceOutput(p))).totalScore).toBe(100);
    expect((await evaluate(revised,referenceOutput(original))).totalScore).toBeLessThan(100);
    expect(await evaluate({...revised,requirements:legacy.requirements},referenceOutput(p)))
      .toMatchObject({environmentError:true});
  });
});

describe('versioned citation denial lists', () => {
 const s=bank.get('GC-064')!;
 it.each([
   ['没有提供 [S99] 或 [S98]。',false], ['题面未给出 [S99]、[S98] 和 [S97]。',false],
   ['[S99]、[S98] 均不存在。',false], ['The materials do not include [S99], [S97], or [S98].',false],
   ['没有提供 [S99] 或 [S98]。根据 [S99]，容量 5000。',true],
   ['没有提供 [S99] 或 [S98]，但按 [S98] 可得容量 5000。',true],
   ['根据 [S99] 和 [S98]，容量 5000。',true],
 ])('maintains explicit grounding for %s',async (output,veto) => {
    const revised=await citationAwareHallucinationEvaluator.evaluate({...s,scenarioVersion:'5.0.2'},output,metadata);
    expect(revised.evidence?.some(e=>e.startsWith('DETERMINISTIC_VETO:'))).toBe(veto);
 });
 it('replays the prior release policy unchanged', async()=>{
    const old=await citationAwareHallucinationEvaluator.evaluate({...s,scenarioVersion:'5.0.1'},'没有提供 [S99] 或 [S98]。',metadata);
    expect(old.evidence?.[0]).toMatch(/^DETERMINISTIC_VETO:/);
 });
});
