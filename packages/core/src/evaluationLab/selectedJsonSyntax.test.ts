import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {runQualifiedJson} from './selectedJson.js';

const root=new URL('../../../../',import.meta.url);
const bank=JSON.parse(readFileSync(new URL('data/scenarios/benchmark.json',root),'utf8'));
const scenario=bank.find((s:any)=>s.id==='NEXT-O803-CI-072');
const contract=JSON.parse(readFileSync(new URL('data/execution/receipt-scoring/NEXT-O803-CI-072/grading.json',root),'utf8'));
const replay=async(content:string)=>runQualifiedJson({scenario,modelConfig:{id:'offline-syntax',name:'offline-syntax',provider:'local',baseUrl:'http://invalid',defaultParams:{}} as never,
 evalConfig:{runsPerQuestion:1} as never,savedCandidate:{response:{content,finishReason:'stop',usage:{inputTokens:0,outputTokens:0,totalTokens:0}},metadata:{truncated:false,incomplete:false,finishReason:'stop'} as never}} as never);
describe('source-owned JSON syntax diagnostics',()=>{
 it('reports valid reference JSON as parsed even when the original grader omits a parse flag',async()=>{
  const r=await replay(JSON.stringify(contract.expected));expect(r.totalScore).toBe(100);expect(r.formatParseSuccess).toBe(true);
 });
 it('keeps JSON syntax independent of missing business fields',async()=>{
  const r=await replay('{"unrecognized":1}');expect(r.totalScore).toBe(0);expect(r.formatParseSuccess).toBe(true);
 });
 it('does not claim malformed JSON parsed',async()=>{
  const r=await replay('{"K04":');expect(r.formatParseSuccess).toBe(false);
 });
});
