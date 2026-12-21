import{expect,it}from'vitest';import{reviewAnswerFields}from'./mathAnswerFields.js';
const fields=[{label:'不良率',expected:'3.10%',weight:1},{label:'来自A的概率',expected:'25.81%',weight:1}],cmp=(a:string,b:string)=>a===b?100:0;
it('retains the correct first field when a later label is malformed',()=>expect(reviewAnswerFields('不良率[3.10]%，来自A概率[25.81]%',fields,cmp).accuracy).toBe(50));
it('separates declared content label aliases from protocol compliance',()=>{const r=reviewAnswerFields('不良率[3.10]%，来自A概率[25.81]%',[fields[0],{...fields[1],contentLabelAliases:['来自A概率']}],cmp);expect(r.accuracy).toBe(100);expect(r.validShape).toBe(false);expect(r.completeFields).toBe(true);});
it('does not accept swapped fields or incorrect units through aliases',()=>{const f=[fields[0],{...fields[1],contentLabelAliases:['来自A概率']}];expect(reviewAnswerFields('不良率25.81%，来自A概率3.10%',f,cmp).accuracy).toBe(0);expect(reviewAnswerFields('不良率3.10元，来自A概率25.81元',f,cmp).accuracy).toBe(0);});
