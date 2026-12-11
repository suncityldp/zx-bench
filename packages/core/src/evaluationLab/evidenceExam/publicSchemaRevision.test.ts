import {describe,it,expect} from 'vitest';
import {buildEvidenceExam,buildPublicEvidenceRevision,buildSchemaEvidenceRevision,EVIDENCE_PUBLIC_CONTRACT_VERSION,EVIDENCE_SCHEMA_CONTRACT_VERSION,EVIDENCE_SCHEMA_ANNOTATION_VERSION,gradePart,referenceOutput} from './index.js';

const original=(id:string)=>buildEvidenceExam().parts.find(p=>p.id===id)!;
const revised=(id:string)=>buildSchemaEvidenceRevision(original(id))!;
const answer=(id:string)=>JSON.parse(referenceOutput(revised(id),EVIDENCE_SCHEMA_CONTRACT_VERSION)).answer;
function score(id:string,value:unknown){const p=revised(id);return gradePart(p,JSON.stringify({item:'result',answer:value}),EVIDENCE_SCHEMA_CONTRACT_VERSION).earned/p.points;}

describe('public schema and numeric-certificate evidence contracts',()=>{
  it('accepts certificate annotations in v3.1 while retaining v3 results and checking every required fact',()=>{
    const p=revised('HX3-09-P4'),a=answer(p.id);
    a.mean_claim.value.note='20% relative mean difference';
    a.compatible_counterexample.explanation='hypothetical pairing only';
    const grade=(v:string)=>gradePart(p,JSON.stringify({item:'result',answer:a}),v).earned;
    expect(grade(EVIDENCE_SCHEMA_CONTRACT_VERSION)).toBeLessThan(p.points);
    expect(grade(EVIDENCE_SCHEMA_ANNOTATION_VERSION)).toBe(p.points);
    a.compatible_counterexample.treatment=[12];a.compatible_counterexample.control=[10];
    expect(grade(EVIDENCE_SCHEMA_ANNOTATION_VERSION)).toBeLessThan(p.points);
    a.compatible_counterexample=answer(p.id).compatible_counterexample;
    expect(grade(EVIDENCE_SCHEMA_ANNOTATION_VERSION)).toBe(p.points);
    a.mean_claim.value.relative_difference=.3;
    expect(grade(EVIDENCE_SCHEMA_ANNOTATION_VERSION)).toBeLessThan(p.points);
    expect(referenceOutput(p,EVIDENCE_SCHEMA_ANNOTATION_VERSION)).toBe(referenceOutput(p,EVIDENCE_SCHEMA_CONTRACT_VERSION));
  });
  it('grades all 49 new references through their published contract without mutating old papers',()=>{
    const old=buildEvidenceExam();
    const parts=old.parts.map(buildSchemaEvidenceRevision).filter(p=>p!==undefined);
    expect(parts).toHaveLength(49);
    for(const p of parts)expect(gradePart(p,referenceOutput(p,EVIDENCE_SCHEMA_CONTRACT_VERSION),EVIDENCE_SCHEMA_CONTRACT_VERSION).earned,p.id).toBe(p.points);
    expect(buildEvidenceExam()).toEqual(old);
    expect(original('HX3-03-P1').items).not.toEqual(revised('HX3-03-P1').items);
    const p=buildPublicEvidenceRevision(original('HX3-03-P1'))!;
    expect(gradePart(p,referenceOutput(p),EVIDENCE_PUBLIC_CONTRACT_VERSION).earned).toBe(p.points);
  });
  it('publishes nested structures without answer values, candidate values or cardinalities',()=>{
    const p=revised('HX3-08-P3');
    const fragment=p.question.messages[0].content.split('公开输出结构（public-contract-v3）：')[1].split('\n结构只说明')[0];
    const schema=JSON.parse(fragment);
    expect(schema[0].answer.properties.department.oneOf).toHaveLength(2);
    expect(fragment).not.toContain('甲');expect(fragment).not.toContain('乙');expect(fragment).not.toContain('S05');expect(fragment).not.toContain('minItems');
    expect(revised('DX3-08-P4').question.messages[0].content).toContain('"unknown"');
  });
  it('accepts explicitly equivalent units and departments while rejecting changed values or dimensions',()=>{
    for(const value of ['90万元','900000元',90]){const a=answer('HX3-01-P4');a.day3_budget.value=value;expect(score('HX3-01-P4',a)).toBe(1);}
    const bad=answer('HX3-01-P4');bad.day3_budget.value='90元';expect(score('HX3-01-P4',bad)).toBeLessThan(1);
    const weight=answer('HX3-12-P1');weight.B_weight.value='5000g';expect(score('HX3-12-P1',weight)).toBe(1);weight.B_weight.value='5万元';expect(score('HX3-12-P1',weight)).toBeLessThan(1);
    const department=answer('HX3-08-P1');department.candidates=['部门乙','部门甲'];expect(score('HX3-08-P1',department)).toBe(1);department.candidates=['部门甲','部门丙'];expect(score('HX3-08-P1',department)).toBeLessThan(1);
  });
  it('accepts different valid numeric counterexamples and rejects invalid means, ranges, pairing claims and old prose certificates',()=>{
    const id='HX3-09-P4',a=answer(id);
    for(const witness of [{treatment:[8,16],control:[11,9],hypothetical_pairing:true},{treatment:[8,12,16],control:[9,10,11],hypothetical_pairing:true}]){a.compatible_counterexample=witness;expect(score(id,a)).toBe(1);}
    for(const witness of [{treatment:[8,13,16],control:[9,10,11],hypothetical_pairing:true},{treatment:[7,12,17],control:[9,10,11],hypothetical_pairing:true},{treatment:[8,16],control:[11,9],hypothetical_pairing:false},{treatment:[12],control:[10],hypothetical_pairing:true},'处理组至少可含取值8者，对照组可含取值11者']){a.compatible_counterexample=witness;expect(score(id,a)).toBeLessThan(1);}
    const incorrect=answer(id);incorrect.mean_claim.value.relative_difference=.3;expect(score(id,incorrect)).toBeLessThan(1);
    const wrongFact=answer(id);wrongFact.all_individuals_improved.status='determined';wrongFact.all_individuals_improved.value=true;expect(score(id,wrongFact)).toBeLessThan(1);
  });
  it('allows redundant null alongside finite candidates and set order without accepting omitted candidates',()=>{
    const id='HX3-12-P3',a=answer(id);a.A_color.value=null;a.A_has_R.value=null;a.minimal_conflicts.reverse();expect(score(id,a)).toBe(1);delete a.A_color.candidates;expect(score(id,a)).toBeLessThan(1);
  });
  it('accepts source-adjudicated context citations and still rejects unrelated or missing decisive evidence',()=>{
    const a=answer('HX3-01-P2');a.deadline.sources=['S02'];expect(score('HX3-01-P2',a)).toBe(1);a.deadline.sources=['S01'];expect(score('HX3-01-P2',a)).toBeLessThan(1);
    const b=answer('HX3-12-P4');b.A_has_R.sources=['S05'];expect(score('HX3-12-P4',b)).toBeLessThan(1);
  });
});
