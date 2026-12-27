import {it,vi,expect} from 'vitest';
import Fastify from 'fastify';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {createBenchmarkPack,runMultipleEvaluations} from '@zxbench/core';
import {registerRoutes} from './index.js';

const db=vi.hoisted(()=>({
 evalRun:{findUnique:vi.fn(),findUniqueOrThrow:vi.fn(),update:vi.fn()},
 scenarioResult:{findMany:vi.fn(),findUniqueOrThrow:vi.fn(),create:vi.fn()}
}));
vi.mock('../index.js',()=>({prisma:db}));
vi.mock('../calibration/store.js',()=>({getCalibrationStore:vi.fn()}));
vi.mock('../calibration/intake.js',()=>({intakeRuns:vi.fn()}));
vi.mock('@zxbench/core',async original=>{
 const core=await original<typeof import('@zxbench/core')>();
 return {...core,runMultipleEvaluations:vi.fn(core.runMultipleEvaluations)};
});

it('blocks a bad deployment, pauses on the last grader crash, then appends a saved-only recovery',async()=>{
 const app=Fastify();
 await registerRoutes(app);
 const id='NEXT-SO-DTS-AUDIT-LEDGER-WHOLE49-001';
 const scenario=JSON.parse(fs.readFileSync('data/scenarios/benchmark.json','utf8')).find((s:any)=>s.id===id);
 const content=JSON.stringify(JSON.parse(fs.readFileSync('data/execution/offline-scoring/'+id+'/host/accepted-keys.json','utf8')).answer);
 const run={id:'local-grader',modelConfigId:'fixture',status:'paused',summary:'{}',dimensionFilter:null,
  modelConfig:{id:'fixture',name:'offline',provider:'custom',baseUrl:'http://127.0.0.1:1',apiKey:null,defaultParams:'{}'},
  config:JSON.stringify({inferenceProtocolVersion:1,parallelism:1,judgeEnabled:false,semanticFinalReviewEnabled:false,
    constraints:{hardTimeLimitMs:3600000},runsPerQuestion:1,reasoningPolicy:'preserve'}),
  manifest:JSON.stringify({benchmarkPack:createBenchmarkPack([scenario])})};
 const rows:any[]=[];
 db.evalRun.findUnique.mockImplementation(async()=>({...run}));
 db.evalRun.findUniqueOrThrow.mockImplementation(async()=>({...run}));
 db.evalRun.update.mockImplementation(async({data})=>Object.assign(run,data));
 db.scenarioResult.findMany.mockImplementation(async()=>[...rows].reverse());
 db.scenarioResult.findUniqueOrThrow.mockImplementation(async({where})=>rows.find(r=>r.id===where.id));
 db.scenarioResult.create.mockImplementation(async({data})=>{rows.push(data);return data;});
 const resume=()=>app.inject({method:'POST',url:'/api/runs/local-grader/resume'});
 vi.stubEnv('ZXBENCH_PYTHON','missing-interpreter-3436');
 try{
  const blocked=await resume();
  expect(blocked.statusCode).toBe(409);
  expect(blocked.json().error).toContain('STRUCTURED_PYTHON_UNAVAILABLE');
  expect(db.evalRun.update).not.toHaveBeenCalled();
 }finally{vi.unstubAllEnvs();}
 vi.mocked(runMultipleEvaluations).mockResolvedValueOnce({
  scenarioId:id,scenarioVersion:scenario.scenarioVersion,dimension:scenario.dimension,modelOutput:content,
  outputMetadata:{inputTokens:10,outputTokens:22,finishReason:'stop',selectedStructured:{protectedInput:true,
    artifact:{sha256:createHash('sha256').update(content).digest('hex')}}},
  environmentError:true,humanReviewRequired:true,runCount:1,evidence:['GRADING_UNAVAILABLE: GRADER_PROCESS_FAILED (nonzero_exit exit=1 signal=null)'],
  axisScores:{},scoreHistory:[],verdictHistory:[],totalScore:0,safetyLevel:'safe',graderVersion:'v1',
  startedAt:new Date(Date.now()-1000).toISOString(),finishedAt:new Date().toISOString()
 } as any);
  const started=await resume();
  expect(started.statusCode,started.body).toBe(200);
 await vi.waitFor(()=>expect(JSON.parse(run.summary).pauseReason).toContain('评分器故障'),{timeout:10000});
 expect(run.status).toBe('paused');
 expect(rows).toHaveLength(1);
 const original=JSON.stringify(rows[0]);
  const replay=await resume();
  expect(replay.statusCode,replay.body).toBe(200);
 await vi.waitFor(()=>expect(run.status).toBe('completed'),{timeout:15000});
 expect(JSON.stringify(rows[0])).toBe(original);
 expect(rows).toHaveLength(2);
 expect(rows[1].totalScore).toBe(100);
 expect(JSON.parse(rows[1].outputMetadata)).toMatchObject({outputTokens:22,graderReplay:{originalResultId:rows[0].id,candidateRequests:0,judgeRequests:0}});
 expect(vi.mocked(runMultipleEvaluations).mock.calls[1][1].savedCandidate?.response.content).toBe(content);
 await app.close();
},60000);
