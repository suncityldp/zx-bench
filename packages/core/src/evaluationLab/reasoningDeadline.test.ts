import {expect,it} from 'vitest';
import type {ModelResponse} from '@zxbench/types';
import {reasoningDeadlineReached} from './selectedJson.js';

it('requires active reasoning and an exhausted question deadline with no answer',()=>{
 const response=(reasoning=20,answer=0,stopSource='hard_timeout')=>({
  content:'',generationDiagnostics:[{stopSource,phase:'reasoning',observedChars:{reasoning,answer}}]
 } as unknown as ModelResponse);
 expect(reasoningDeadlineReached(response(),1000,1000)).toBe(true);
 expect(reasoningDeadlineReached(response(),999,1000)).toBe(false);
 expect(reasoningDeadlineReached(response(),1000,undefined)).toBe(false);
 for(const r of [undefined,response(0),response(10,1),response(10,0,'network'),{...response(),content:'answer'}]){
  expect(reasoningDeadlineReached(r,1000,1000)).toBe(false);
 }
});
