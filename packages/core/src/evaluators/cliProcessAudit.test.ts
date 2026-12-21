import{it,expect,vi}from'vitest';
const state=vi.hoisted(()=>({events:[] as any[],auditError:undefined as string|undefined}));
vi.mock('../execution/sessionRunner.js',()=>({DockerSession:{create:async()=>({imageId:'test',execScript:async()=>({exitCode:0,stdout:'{"executionEvents":[{"path":"/workspace/code/app"}]}',stderr:'',executionEvents:state.events,auditError:state.auditError}),readArtifact:()=>'',matchesArtifacts:()=>[],exec:async()=>({exitCode:0}),close:async()=>{}})}}));
import{cliCommandEvaluator}from'./cliCommand.js';
const scenario:any={id:'audit',requirements:{executionImage:'test',executionCases:[{files:[],assertCommands:['trusted verifier runs app successfully'],requiredExecutions:[{path:'code/app'}]}]}};
it('a trusted verifier or forged candidate stdout cannot substitute for candidate execution',async()=>{
 state.events=[];state.auditError=undefined;
 const result=await cliCommandEvaluator.evaluate(scenario,'printf fabricated',{} as any);
 expect(result.totalScore).toBe(0);expect(result.environmentError).not.toBe(true);
 state.events=[{path:'/workspace/code/app',argv:['./app'],cwd:'/workspace/code',pid:1,exitCode:0}];
 expect((await cliCommandEvaluator.evaluate(scenario,'./app',{} as any)).totalScore).toBe(100);
});
it('fails closed and isolates grading when the kernel observer is unavailable',async()=>{
 state.events=[];state.auditError='ptrace unavailable';
 const result=await cliCommandEvaluator.evaluate(scenario,'./app',{} as any);
 expect(result.environmentError).toBe(true);expect(result.axisCoverage).toBe(0);expect(result.totalScore).toBe(0);
});
