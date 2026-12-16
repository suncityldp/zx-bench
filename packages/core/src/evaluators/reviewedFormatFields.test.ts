import {describe,expect,it} from 'vitest';import type {Scenario} from '@zxbench/types';
import {structuredOutputEvaluator,reviewedStructuredOutputEvaluator} from './structuredOutput.js';
import {evaluateStructuredTextContract} from './structuredTextContracts.js';
const task=(format:string,fields:string[],extra={})=>({id:'field-test',graderVersion:'schema_compliance_v7',requirements:{format,requiredFields:fields,...extra}} as unknown as Scenario);
const grade=(s:Scenario,answer:string)=>reviewedStructuredOutputEvaluator.evaluate(s,answer,{} as never,{} as never);
describe('versioned structured-output field equivalence',()=>{
 it('resolves GitLab job templates before judging deployment stages and permits SQL result sets without OUT parameters',()=>{
  const yaml=`stages: [lint, test, build, deploy]
variables: {A: a, B: b, C: c, D: d}
cache: {paths: [cache/]}
artifacts: {paths: [result/]}
.deploy:
  stage: deploy
  script: [deploy]
lint_job: {stage: lint, script: [lint], only: [main]}
unit_job: {stage: test, script: [unit], parallel: 2}
integration_job: {stage: test, script: [integration]}
build_job: {stage: build, script: [docker]}
staging_job:
  extends: .deploy
  environment: staging
production_job:
  extends: .deploy
  environment: production
  when: manual`;
  const old=evaluateStructuredTextContract('SO-CN-012','yaml',yaml,'v1');
  const current=evaluateStructuredTextContract('SO-CN-012','yaml',yaml,'v1',true);
  expect(old.find(c=>c.label.includes('production deploy'))?.pass).toBe(false);
  expect(current.find(c=>c.label.includes('production deploy'))?.pass).toBe(true);
  const sql='CREATE PROCEDURE place_order(IN p_customer_id BIGINT, IN p_items JSON) BEGIN DECLARE x INT; DECLARE cur CURSOR FOR SELECT product_id FROM products; DECLARE EXIT HANDLER FOR SQLEXCEPTION ROLLBACK; START TRANSACTION; SELECT customer_id INTO x FROM customers; INSERT INTO orders VALUES (1); INSERT INTO order_items VALUES (1); UPDATE products SET stock=stock-1; COMMIT; SELECT x AS order_id, 10 AS total_amount; END;';
  const checks=evaluateStructuredTextContract('SO-CN-017','sql',sql,'v2',true);
  expect(checks.find(c=>c.label.includes('requested input'))?.pass).toBe(true);
  expect(checks.find(c=>c.label.includes('multiple result'))?.pass).toBe(true);
 });
 it('accepts quoted YAML keys at any required depth, while retaining legacy failures for replay',async()=>{
  const s=task('yaml',['apiVersion','kind','metadata','spec','containers']);const answer='"apiVersion": apps/v1\n\'kind\': Deployment\nmetadata:\n  name: test\nspec:\n  containers:\n    - "name": main\n      image: nginx\n';
  const current=await grade(s,answer),legacy=await structuredOutputEvaluator.evaluate({...s,graderVersion:'schema_compliance_v6'},answer,{} as never,{} as never);
  expect(current.criterionResults?.filter(c=>c.id.startsWith('field')).every(c=>c.status==='pass')).toBe(true);
  expect(current.axisScores?.field_constraints).toBe(100);
  expect(current.totalScore!).toBeGreaterThan(legacy.totalScore!);
 });
 it('accepts the explicitly permitted path alternative and an optional MySQL DEFINER',async()=>{
  for(const [s,answer]of [[task('xml',['svg','polygon||path']),'<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0 L1 1 Z"/></svg>'],[task('sql',['CREATE PROCEDURE','BEGIN','END']),"CREATE DEFINER=`owner`@`localhost` PROCEDURE p() BEGIN SELECT 1; END;"]] as const){
   const result=await grade(s,answer);expect(result.evidence?.filter(e=>e.includes('Missing required field'))).toHaveLength(0);
   expect(result.axisScores?.field_constraints).toBe(100);
  }
 });
 it('accepts tilde JSON fences in a Markdown document',async()=>{
  const result=await grade(task('markdown',['```json']), '# API\n~~~json\n{"ok":true}\n~~~');
  expect(result.axisScores?.field_constraints).toBe(100);
 });
 const patterns=[
  {regex:'^1[3-9]\\d{9}$',examples:['13812345678','19912345678'],non_examples:['12812345678']},
  {regex:'^\\d{6}\\d{4}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\d|3[01])\\d{3}[0-9X]$',examples:['11010119900307123X','440305198712120012'],non_examples:['11010119901307123X']},
  {regex:'^[京沪粤][A-Z](?:[A-Z0-9]{5}|[DF][A-Z0-9]{5})$',examples:['京A12345','沪AD12345'],non_examples:['京A1234']},
  {regex:'^¥?(?:\\d+|\\d{1,3}(?:,\\d{3})+)(?:\\.\\d{1,2})?$',examples:['¥1,234,567.89','99.9'],non_examples:['¥1,23,456.78']},
  {regex:'^(?:\\d{4}年\\d{1,2}月\\d{1,2}日|[〇零一二三四五六七八九]{4}年[一二三四五六七八九十]{1,3}月[一二三四五六七八九十]{1,3}日)$',examples:['2024年3月15日','二〇二四年三月十五日'],non_examples:['2024/3/15']},
 ].map((p,i)=>({...p,name:'rule_'+i,description:'格式检查'}));
 it('matches the five regex categories by behavior and checks candidate-provided examples rather than hidden name keywords',async()=>{
  const s=task('json',['patterns'],{constraints:['regexPatternFixturesV2']});
  expect((await grade(s,JSON.stringify({patterns}))).axisScores?.field_constraints).toBe(100);
  for(const bad of [42,'definitely not a mobile number']){
   const mutation=structuredClone(patterns);mutation[0].examples[0]=bad as string;
   expect((await grade(s,JSON.stringify({patterns:mutation}))).axisScores?.field_constraints).toBeLessThan(100);
  }
 });
});
