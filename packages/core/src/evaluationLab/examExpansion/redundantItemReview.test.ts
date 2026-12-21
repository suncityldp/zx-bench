import{expect,it}from'vitest';import{buildExamPaper,gradeReviewedMathPart}from'./index.js';
const part=buildExamPaper().parts.find(p=>p.id==='MX3-01-P3')!;
const answers={value:120,certificate:{status:'optimal',x:[1,2,1,3,2],y:[2,1,3,2,1],value:120}};
it('retains declared 90% content credit for agreeing redundant item records',()=>{const r=gradeReviewedMathPart(part,JSON.stringify({...answers,items:Object.entries(answers).map(([item,answer])=>({item,answer}))}));expect(r.earned).toBe(27);expect(r.protocolValid).toBe(false);});
it('does not pick the favorable value when the redundant list contradicts it',()=>expect(gradeReviewedMathPart(part,JSON.stringify({...answers,items:[{item:'value',answer:121}]})).earned).toBe(0));
it('does not ignore unrelated extra fields',()=>expect(gradeReviewedMathPart(part,JSON.stringify({...answers,unrelated:1})).earned).toBe(0));
