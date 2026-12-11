import fs from 'node:fs';
import {it,expect} from 'vitest';
import {cliCommandEvaluator} from './cliCommand.js';
it('enforces critical shell conclusions across supported contract versions',async()=>{
 const bank=JSON.parse(fs.readFileSync(new URL('../../../../data/scenarios/benchmark.json',import.meta.url),'utf8'));
 const scenarios=bank.filter((s:any)=>s.requirements?.executionShell);
 for(const scenario of scenarios){
  const events=Array.from({length:scenario.requirements.executionShell.minCommands??1},()=>({stdout:'observed',exitCode:0}));
  const result=await cliCommandEvaluator.evaluate(scenario,'wrong answer',{} as any,{shellLoop:{answer:'wrong answer',events,errors:[]}} as any);
  expect(result.totalScore,scenario.id).toBeLessThan(60);
 }
});
