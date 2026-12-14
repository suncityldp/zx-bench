import {describe,expect,it} from 'vitest';
import {buildEvidenceExam,gradeExact,gradePart,referenceOutput} from './index.js';

describe('evidence field identity',()=>{
  it('distinguishes literal property names from nested objects and array positions',()=>{
    const target={owner:{value:'A',sources:['S01']},status:'determined'};
    const result=gradeExact(target,{'owner.value':'A','owner.sources[0]':'S01',status:'determined'},10);
    expect(result.correctLeaves).toBe(1);
    expect(result.earned).toBeLessThan(10);
    expect(gradeExact({sources:['S01']},{sources:{'0':'S01'}},10).earned).toBe(0);
    expect(gradeExact({'x.y':1,x:{y:2}},{x:{y:2}},10).expectedLeaves).toBe(2);
  });

  it('preserves a wrong nested value when an extra dotted key gives the correct value',()=>{
    const target={owner:{status:'determined',value:1}};
    const result=gradeExact(target,{owner:{status:'unknown',value:1},'owner.status':'determined'},10);
    expect(result.statusErrors).toBe(1);
    expect(result.submittedLeaves).toBe(3);
    expect(result.earned).toBeLessThanOrEqual(5);
  });

  it('requires the actual source list in the committed answer',()=>{
    const p=buildEvidenceExam().parts.find(x=>x.id==='DX3-01-P1')!;
    const item=JSON.parse(referenceOutput(p));
    item.answer['sources[0]']=item.answer.sources[0];
    delete item.answer.sources;
    expect(gradePart(p,JSON.stringify(item)).earned).toBeLessThan(p.points);
  });

  it('keeps existing caps for status, content and source-only errors',()=>{
    const answer={a:1,b:2,c:3,d:4,e:5,status:'determined',sources:['S01']};
    expect(gradeExact(answer,answer,10).earned).toBe(10);
    expect(gradeExact(answer,{...answer,status:'conflict'},10).earned).toBe(5);
    expect(gradeExact(answer,{...answer,a:3},10).earned).toBe(8);
    expect(gradeExact(answer,{...answer,sources:['S02']},10).earned).toBeCloseTo(60/7);
  });
});
