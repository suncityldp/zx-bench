import{expect,it,vi}from'vitest';
const closedRead=vi.hoisted(()=>vi.fn(()=>{throw Error('Docker session is closed');}));
vi.mock('../execution/sessionRunner.js',()=>({DockerSession:{create:async()=>({imageId:'test',execScript:async()=>({stdout:'',stderr:'',exitCode:null,timedOut:true,outputLimitExceeded:false,durationMs:30000}),readArtifact:closedRead,matchesArtifacts:closedRead,exec:closedRead,close:async()=>{}})}}));
import{cliCommandEvaluator}from'./cliCommand.js';
it('preserves candidate timeout as a measured zero instead of reading the closed session',async()=>{
 const s:any={id:'timeout-review',requirements:{executionImage:'test',executionCases:[{files:[],unchangedFiles:['sentinel'],assertCommands:['true']}]}};
 const m:any={};const e=await cliCommandEvaluator.evaluate(s,'#!/bin/sh\nwhile true; do :; done',m);
 expect(e.totalScore).toBe(0);expect(e.environmentError).not.toBe(true);expect(closedRead).not.toHaveBeenCalled();expect(m.cliExecutionTrace[0].timedOut).toBe(true);
});
