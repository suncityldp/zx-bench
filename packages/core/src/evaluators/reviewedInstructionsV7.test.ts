import {describe,it,expect} from 'vitest';import {verifiedInstructionChecks,reviewedInstructionEvaluator,instructionOutputMeasurements} from './reviewedInstructionsV7.js';
import type {JudgeInput,Scenario} from '@zxbench/types';
const facts=(id:string,answer:string)=>verifiedInstructionChecks({questionId:id,rawModelOutput:answer,requirements:{reviewedInstruction:{version:'instruction-evidence-v7',sourceId:id}}} as unknown as JudgeInput);
describe('host-verified public instruction requirements',()=>{
 it('normalizes Windows line endings, checks exactly three paragraphs and rejects fullwidth digits',()=>{
  const valid=['第'+'学'.repeat(49),'第'+'习'.repeat(79),'第'+'时'.repeat(29)].join('\r\n\r\n');
  expect(Object.values(facts('IF-CN-011',valid)).every(f=>f.passed)).toBe(true);
  const extra=facts('IF-CN-011',valid+'\r\n\r\n第四段。');expect(extra.c1.passed).toBe(false);
  expect([extra.c2,extra.c3,extra.c4].every(c=>c.passed)).toBe(true);
  expect(facts('IF-CN-011',valid.replace('学','１')).c6.passed).toBe(false);
 });
 it('verifies five ten-character linked sentences rather than measuring ten characters across the whole answer',()=>{
  const valid=['学'+'习'.repeat(8)+'思','思'+'考'.repeat(8)+'悟','悟'+'理'.repeat(8)+'行','行'+'动'.repeat(8)+'勤','勤'+'奋'.repeat(8)+'成'].join('。')+'。';
  expect(Object.values(facts('IF-CN-028',valid)).every(f=>f.passed)).toBe(true);
  expect(facts('IF-CN-028',valid.replace('思考','错考')).c2.passed).toBe(false);
  expect(facts('IF-CN-028',valid.replace('习','')).c3.passed).toBe(false);
 });
 it('counts missing feature bullets and does not impose hidden line starts or recipe vocabulary',()=>{
  const output='# 更新\n\n## 功能甲\n- 一\n- 二\n- 三\n\n## 功能乙\n没有列表\n\n## 功能丙\n- 一\n- 二\n- 三';
  const measured=instructionOutputMeasurements({questionId:'IF-CN-002',rawModelOutput:output,requirements:{reviewedInstruction:{version:'instruction-evidence-v7'}}} as unknown as JudgeInput) as {levelTwoSections:{unorderedItems:number}[]};
  expect(measured.levelTwoSections.map(s=>s.unorderedItems)).toEqual([3,0,3]);
  expect(facts('IF-CN-002',output).c3).toBeUndefined();
  const recipe='第一步，洗净西红柿两个。第二步，打散鸡蛋三个。第三步，热油三勺炒蛋。第四步，加入菜块炒熟。';
  expect(Object.values(facts('IF-CN-019',recipe)).every(f=>f.passed)).toBe(true);
  expect(facts('IF-CN-019',recipe+'（盛盘）').c3.passed).toBe(false);
 });
 it('preserves exact fullwidth headings but accepts a standard tilde code fence',()=>{
  const output='A：开篇\n此处提及收束。文字开始。\nB：中篇\n承前写作。联系后文。\n~~~text\n第一行\n第二行\n~~~\nC：收束\n此处提及收束。至此结束。';
  expect(Object.values(facts('IF-CN-039',output)).every(f=>f.passed)).toBe(true);
  expect(facts('IF-CN-039',output.replace('A：','A:')).c7.passed).toBe(false);
  expect(facts('IF-CN-039',output.slice(0,output.indexOf('C：'))).c1.passed).toBe(true);
 });
 it('separates timeline format errors from chronology, count and description length',()=>{
  const text='1969 起点\n1983 迁移\n1989 提案\n1993 开放\n2022 规范';const result=facts('IF-CN-024',text);
  expect(result.c2.passed).toBe(false);for(const id of ['c1','c3','c4','c5','c6','c7','c8'])expect(result[id].passed,id).toBe(true);
 });
 it('checks all seven self-description conditions with no Judge when all are countable',async()=>{
  const input={id:'IF-CN-035',requirements:{reviewedInstruction:{version:'instruction-evidence-v7',sourceId:'IF-CN-035'},reviewedRubric:{criteria:Array.from({length:7},(_,i)=>({id:'c'+(i+1),weight:1/7,checks:[{id:'c'+(i+1)}]}))}}} as unknown as Scenario;
  let answer='';for(let n=1;n<100;n++){const candidate=`这段文字共有${n}个字，共有1句话，使用了中文，以句号结尾。`;if([...candidate].length===n)answer=candidate;}
  expect(answer).not.toBe('');const correct=await reviewedInstructionEvaluator.evaluate(input,answer,{} as never);
  expect(correct.totalScore).toBe(100);expect(correct.evidence?.[0]).toMatch(/^DETERMINISTIC_CHECKLIST_COMPLETE:/);
  const wrong=await reviewedInstructionEvaluator.evaluate(input,answer.replace('共有1句话','共有2句话'),{} as never);expect(wrong.totalScore).toBe(86);
 });
});
