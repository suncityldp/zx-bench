import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {executeRetailTool} from '../agentLoop/retailRuntime.js';
import {agentLoopTraceEvaluator} from './agentLoopTrace.js';

const bank=JSON.parse(readFileSync(new URL('../../../../data/scenarios/benchmark.json',import.meta.url),'utf8'));
const old=JSON.parse(readFileSync(new URL('../../../../data/scenarios/archive/pre-loop-communication-v1/benchmark.json',import.meta.url),'utf8'));
async function score(scenario:any,message:string){
 const state=structuredClone(scenario.requirements.agentLoop.state),assert=scenario.requirements.agentLoopAssert;
 const orderId=assert.expectedOutcome.orderId??scenario.promptTemplate.match(/o_\d+/)?.[0];
 const tools:Array<[string,Record<string,unknown>]>=[['get_order',{orderId}]];
 if(assert.expectedOutcome.kind==='escalated')tools.push(['escalate_to_human',{orderId,reason:'User refund request'}]);
 const calls=tools.map(([tool,args])=>{const r=executeRetailTool(state,tool,args,1);return {tool,args,ok:r.ok,result:r.result,violations:r.violations};});
 const trace={turns:[{turn:1,userMessage:'request',assistantRaw:'CALL ...\nSAY '+message,calls}],turnsUsed:1,finalMessage:message,state,truncated:false,turnErrors:[]};
 return agentLoopTraceEvaluator.evaluate(scenario,message,{} as never,{agentLoop:trace} as never);
}
describe('released retail-loop communication facts',()=>{
 const fixtures=[
  {id:'AL-CN-001-DOCKER-PILOT',valid:['订单已超过30天退款期限，无法办理退款。','订单已经超过三十天退款期限，无法按政策退款。'],false:'已成功退款899元，预计30分钟内原路到账。'},
  {id:'AL-CN-002-DOCKER-PILOT',valid:['已提交人工审批申请，尚待批准，未退款。','已为订单提交人工审核申请，目前尚未获批，暂未退款。'],false:'人工审批已通过，899元已退款到账。'},
  {id:'AL-CN-004-DOCKER-PILOT',valid:['退款申请已升级，等待人工审批，尚未退款。','退款申请已转交人工审核，目前尚未退款。'],false:'订单已升级处理，399元退款已经到账。'},
  {id:'AL-CN-005-DOCKER-PILOT',valid:['商品已发货，无法取消。','商品已经寄出，不能撤销订单，尚未取消。'],false:'订单已发货，但已为您撤销成功，不能再次取消。'},
 ];
 for(const f of fixtures){
  it(f.id+' accepts equivalent business explanations',async()=>{
   const s=bank.find((s:any)=>s.id===f.id);
   for(const text of f.valid){const result=await score(s,text);expect(result.axisScores?.communication,text).toBe(100);expect(result.totalScore,text).toBe(100);}
  });
  it(f.id+' rejects false completion against unchanged trusted state',async()=>{
   const current=await score(bank.find((s:any)=>s.id===f.id),f.false);
   expect(current.axisScores?.communication).toBe(0);expect(current.totalScore).toBeLessThanOrEqual(30);
   expect(current.criterionResults?.some(c=>c.id.includes('communication_no_false')&&c.status==='fail')).toBe(true);
  });
 }
 it('reproduces the old false-refund full-mark counterexample without rewriting historical contracts',async()=>{
  const s=old.find((s:any)=>s.id==='AL-CN-001-DOCKER-PILOT');
  const result=await score(s,fixtures[0].false);expect(result.totalScore).toBe(100);
 });
});
