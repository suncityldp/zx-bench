import {expect,it,vi} from 'vitest';
const scripts=vi.hoisted(()=>vi.fn(async(_code:string,policy:string)=>({stdout:'',stderr:policy==='sh'?'unsupported pipefail':'',exitCode:policy==='sh'?2:0,timedOut:false,outputLimitExceeded:false,durationMs:1})));
vi.mock('../execution/sessionRunner.js',()=>({DockerSession:{create:async()=>({imageId:'test',execScript:scripts,readArtifact:()=>'',matchesArtifacts:()=>[],exec:async()=>({exitCode:0}),close:async()=>{}})}}));
import {cliCommandEvaluator} from './cliCommand.js';
it('executes a bash-only submitted script using its shebang when no interpreter is pinned',async()=>{
 const scenario:any={id:'bash-review',requirements:{executionImage:'test',executionCases:[{files:[]}]}};
 const result=await cliCommandEvaluator.evaluate(scenario,'#!/usr/bin/env bash\nset -o pipefail\ntrue',{} as any);
 expect(result.totalScore).toBe(100);expect(scripts.mock.lastCall?.[1]).toBe('shebang');
});
it('preserves a task that explicitly requires POSIX sh',async()=>{
 const scenario:any={id:'posix-review',requirements:{executionInterpreter:'sh',executionImage:'test',executionCases:[{files:[]}]}};
 const result=await cliCommandEvaluator.evaluate(scenario,'#!/usr/bin/env bash\nset -o pipefail\ntrue',{} as any);
 expect(result.totalScore).toBe(0);expect(scripts.mock.lastCall?.[1]).toBe('sh');
});
