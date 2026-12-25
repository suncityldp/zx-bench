import {afterEach,expect,it,vi} from 'vitest';
import {orchestrateEvaluation,type OrchestrateOptions} from '../orchestrator.js';
import {registerEvaluator} from '../evaluators/index.js';
import {QUOTA_RETRY_MS} from '../model/quota.js';

vi.mock('./containerRunner.js',async original=>({...await original<object>(),isDockerAvailable:async()=>true}));
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});

it.each(['resume','cancel'] as const)('releases the original L4 preflight exactly once on %s',async mode=>{
  vi.useFakeTimers();
  const resource={available:true,status:'qualified' as const,contractHash:'fixture',evidence:[]};
  const executionPreflight=vi.fn(async()=>resource);
  const releaseExecutionPreflight=vi.fn(async()=>{});
  const evaluate=vi.fn(async()=>({totalScore:100,axisScores:{test_pass:100},evidence:[]}));
  registerEvaluator({name:'project_repair',version:'quota-fixture',executionPreflight,releaseExecutionPreflight,evaluate});
  const send=vi.fn().mockResolvedValueOnce(new Response('denied',{status:429})).mockImplementationOnce(async()=>{
    vi.setSystemTime(Date.now()+3_300_000);
    const chunk={choices:[{index:0,delta:{content:'test'},finish_reason:'stop'}]};
    return new Response('data: '+JSON.stringify(chunk)+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
  });
  vi.stubGlobal('fetch',send);
  const controller=new AbortController();
  const work=orchestrateEvaluation({
    scenario:{id:'CP-L4-fixture',dimension:'program',grader:'project_repair',graderVersion:'quota-fixture',
      scenarioVersion:'1',scenarioHash:'synthetic',requirements:{},scoring:{},promptTemplate:'test'},
    modelConfig:{id:mode,name:mode,baseUrl:'http://unused',provider:'openai',defaultParams:{}},modelParams:{},
    signal:controller.signal,traceDirectory:false,evalConfig:{judgeEnabled:false,maxTokens:100,temperature:0},
  } as unknown as OrchestrateOptions);
  await vi.advanceTimersByTimeAsync(1);
  expect(send).toHaveBeenCalledOnce();
  expect(releaseExecutionPreflight).not.toHaveBeenCalled();
  if(mode==='cancel'){
    controller.abort(Error('cancelled'));
    await expect(work).rejects.toThrow('cancelled');
    expect(evaluate).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledOnce();
  }else{
    await vi.advanceTimersByTimeAsync(QUOTA_RETRY_MS-1);
    expect((await work).outputMetadata.candidateHardTimeLimitMs).toBe(3_600_000);
    expect(evaluate).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledTimes(2);
  }
  expect(executionPreflight).toHaveBeenCalledOnce();
  expect(releaseExecutionPreflight).toHaveBeenCalledOnce();
  expect(releaseExecutionPreflight).toHaveBeenCalledWith(resource);
});
