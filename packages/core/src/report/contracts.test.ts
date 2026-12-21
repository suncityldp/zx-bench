import {describe,it,expect} from 'vitest';
import type {RunManifest,Scenario} from '@zxbench/types';
import {adoptCompleteResults} from './adoption.js';
import {summarizeMeasurements,inspectMeasurement} from './measurement.js';
import {compareRunContracts,comparisonContract,freezeInteractionHashes} from '../contracts/comparison.js';
import {buildCompareReportUserPrompt,comparisonDisclosure} from './prompts.js';
const scenarios=[{id:'a',scenarioHash:'h1',scenarioVersion:'1',graderVersion:'g1',promptTemplate:'one'},
 {id:'b',scenarioHash:'h2',scenarioVersion:'1',graderVersion:'g1',promptTemplate:'two'}] as Scenario[];
const base={id:'base',status:'completed',modelConfigId:'model',scenarios,results:[{scenarioId:'a',totalScore:100},{scenarioId:'b',totalScore:0}]};
const supplement={id:'supp',status:'completed',modelConfigId:'model',scenarios:[scenarios[0]],results:[{scenarioId:'a',totalScore:20}]};
const policy={version:'fixed-infrastructure-v1' as const,baseRunId:'base',supplementalRunId:'supp',scenarioIds:['a'],reasons:{a:'已核实推理服务断连'}};
describe('fixed complete adoption',()=>{
 it('adopts a lower replacement, keeps originals and exact provenance',()=>{
  const result=adoptCompleteResults(base,supplement,policy);
  expect(result.results.map(r=>r.totalScore)).toEqual([20,0]);expect(base.results[0].totalScore).toBe(100);
  expect(result.provenance.replaced).toBe(1);expect(result.provenance.rows[0].adoptedRunId).toBe('supp');
 });
 it('blocks partial, duplicate, out-of-list, changed questions and mismatched models',()=>{
  for(const bad of [{...supplement,status:'running'},{...supplement,results:[]},
   {...supplement,results:[supplement.results[0],supplement.results[0]]},
   {...supplement,scenarios:[{...scenarios[0],promptTemplate:'changed'}]},
   {...supplement,modelConfigId:'other'}])expect(()=>adoptCompleteResults(base,bad,policy)).toThrow();
  expect(()=>adoptCompleteResults(base,supplement,{...policy,scenarioIds:['b']})).toThrow();
 });
});
describe('measurement failure classification',()=>{
 it('recognizes stored retail traces and a partially unmeasured critical criterion',()=>{
  expect(inspectMeasurement({scenarioId:'x',totalScore:0,outputMetadata:{agentLoopTrace:{terminationReason:'protocol_error'}}}).kind).toBe('protocol');
  expect(inspectMeasurement({scenarioId:'x',totalScore:80,outputMetadata:{evaluationAudit:{criterionResults:[{critical:true,status:'unmeasured'}]}},axisEvidence:{format:'rule',accuracy:'unmeasured'}}).kind).toBe('scoring_unmeasured');
 });
 it('never promotes low/empty/model timeouts to infrastructure failures',()=>{
  expect(inspectMeasurement({scenarioId:'x',totalScore:0,outputMetadata:{executionWorldTrace:{terminationReason:'timeout'}}}).kind).toBe('timeout');
  expect(inspectMeasurement({scenarioId:'x',totalScore:0}).kind).toBe('task');
  expect(inspectMeasurement({scenarioId:'x',totalScore:0,environmentError:true}).kind).toBe('infrastructure');
 });
 it('separates protocol recovery, accepted calls, state change and effective coverage',()=>{
  const rows=[{scenarioId:'x',totalScore:100,outputMetadata:{executionWorldTrace:{terminationReason:'completed',firstPassProtocolValid:false,protocolRecovered:true,stateChanged:true,events:[{ok:true},{ok:false}]}}},
    {scenarioId:'y',totalScore:0,humanReviewRequired:true}];
  const summary=summarizeMeasurements(rows,3);expect(summary.scoringComplete).toBe(false);expect(summary.effectiveCoverage).toBe(1/3);
  expect(summary.protocol).toMatchObject({observed:1,firstPassValid:0,recovered:1});expect(summary.activity.successfulToolCalls).toBe(1);
  expect(summary.byKind.scoring_unmeasured).toBe(1);expect(summary.missing).toBe(1);
 });
});
describe('frozen comparability',()=>{
 const manifest=()=>({benchmarkPack:{scenarios},scorers:{version:'s1'},config:{parallelism:1,toolProtocol:'native',protocolCorrectionRetries:1},
   models:[{modelId:'one',parameters:{maxTokens:100}}],...freezeInteractionHashes(scenarios,'native',1)}) as unknown as RunManifest;
 it('compares differing models only within identical conditions',()=>{
  const a=manifest(),b=manifest();b.models[0].modelId='two';expect(compareRunContracts(a,b).status).toBe('comparable');
  b.config.parallelism=2;expect(compareRunContracts(a,b).status).toBe('different');
  expect(compareRunContracts(a,b).commonScenarioIds).toEqual(['a','b']);
 });
 it('marks missing historical provenance unverified and catches prompt drift',()=>{
  expect(comparisonContract({} as RunManifest).verified).toBe(false);
  const a=manifest();delete a.toolSchemaHash;expect(comparisonContract(a).verified).toBe(false);
  expect(compareRunContracts(a,manifest()).status).toBe('unverified');
  expect(freezeInteractionHashes([{...scenarios[0],promptTemplate:'different'}],'native',1).systemPromptHash).not.toBe(manifest().systemPromptHash);
 });
 it('discloses a corrected subset instead of treating a mixed prompt contract as unchanged',()=>{
  const a=manifest(),b=manifest();
  (b as any).correctiveReruns=[{repairId:'repair',scenarioIds:['a'],systemPromptHash:'repaired'}];
  const comparison=compareRunContracts(a,b);
  expect(comparison.status).toBe('different');expect(comparison.differences).toContain('correctiveReruns');
 });
});

it('discloses reference conditions to the report generator and removes unconditional rank instructions',()=>{
 const data={models:[{modelName:'test',modelProvider:'local',overview:{totalScenarios:2,averageScore:50,passRate:50,passCount:1,redLineCount:0,formatFailCount:0,environmentIsolationCount:1},dimensions:[]}],
   comparison:{status:'reference' as const,runs:[{runId:'run-a',notes:['缺失 toolSchemaHash','环境缺测 1/2']}]}};
 const prompt=buildCompareReportUserPrompt(data);
 expect(prompt).toContain('不得给出无条件能力排名');expect(prompt).not.toContain('| 排名 |');
 expect(prompt).toContain('固定分母');expect(prompt).toContain('缺失 toolSchemaHash');
 expect(comparisonDisclosure(data)).toContain('环境缺测 1/2');
});
