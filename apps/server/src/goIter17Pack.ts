import fs from 'node:fs';
import type { BenchmarkPack, EvalRunConfig } from '@zxbench/types';
import { verifyBenchmarkPack } from '@zxbench/core';

export const go60Pack = new URL('../../../data/pilots/dsr-go-v1/six60-pack.json', import.meta.url);
const directory = new URL('../../../data/pilots/dsr-go-v1/iter17-v1/', import.meta.url);

export const go60Axes = [
  ['goal','目标权衡'], ['transfer','迁移'], ['opposition','对抗推理'],
  ['planning','多步规划'], ['repair','计划修复'], ['state','状态重建'],
] as const;

export function selectGoIter17Pack(config: EvalRunConfig, dimensionIds?: string[]): BenchmarkPack | undefined {
  if (config.benchmarkSuite === 'go_six_60') {
    if (dimensionIds?.length || config.scenarioIds?.length) throw Error('围棋六维使用独立的 60 题题包');
    const pack = JSON.parse(fs.readFileSync(go60Pack,'utf8')) as BenchmarkPack;
    verifyBenchmarkPack(pack);
    Object.assign(config,{evaluationMode:'development',runsPerQuestion:1,reasoningPolicy:'preserve',
      judgeEnabled:false,escalationEnabled:false,structuredOutputEnabled:false});
    config.constraints={...config.constraints,answerFirst:false,visibleRationale:'auto'};
    return pack;
  }
  const six = config.benchmarkSuite === 'go_six';
  const free = config.benchmarkSuite === 'go_freeboard';
  if (!free && !six && config.benchmarkSuite !== 'go_iter17') return;
  if (dimensionIds?.length || config.scenarioIds?.length) throw Error('围棋专项使用完整冻结题包。');
  const pack = JSON.parse(fs.readFileSync(new URL(free?'freeboard-pack.json':six?'six-pack.json':'evaluation-pack.json',directory),'utf8')) as BenchmarkPack;
  verifyBenchmarkPack(pack);
  if(free){
    const report=JSON.parse(fs.readFileSync(new URL('freeboard-report.json',directory),'utf8'));
    if(report.packHash!==pack.hash||pack.scenarios.some(s=>s.grader!=='go_freeboard'||s.graderVersion!=='2.0.0'))throw Error('自由选点题包与评分报告不匹配');
  }
  const design=six?JSON.parse(fs.readFileSync(new URL('six-design.json',directory),'utf8')):undefined;
  const bound = free || (six ? design.packHash===pack.hash : pack.scenarios.length===22);
  const embedded = six && pack.scenarios.some(s=>s.grader==='go_freeboard');
  const freeMembers=new Set<string>();
  if(embedded){
    const frozen=JSON.parse(fs.readFileSync(new URL('freeboard-pack.json',directory),'utf8')) as BenchmarkPack;
    verifyBenchmarkPack(frozen);
    const report=JSON.parse(fs.readFileSync(new URL('freeboard-report.json',directory),'utf8'));
    if(frozen.hash!==report.packHash)throw Error('自由选点参考版本不匹配');
    for(const s of frozen.scenarios)freeMembers.add(s.scenarioHash!);
    if(design.openPackHash){
      const open=JSON.parse(fs.readFileSync(new URL('six-open-pack.json',directory),'utf8')) as BenchmarkPack;
      verifyBenchmarkPack(open);
      if(open.hash!==design.openPackHash || open.scenarios.some(s=>s.grader!=='go_freeboard'||s.graderVersion!=='2.0.0'))throw Error('六维开放局面与冻结评分清单不匹配');
      for(const s of open.scenarios)freeMembers.add(s.scenarioHash!);
    }
  }
  if (!bound || !free && pack.scenarios.some(s => s.grader==='go_freeboard'
    ? !(six && s.graderVersion==='2.0.0' && freeMembers.has(s.scenarioHash!))
    : s.grader==='go_six' ? !(six && ['1.0.0','2.0.0','3.0.0'].includes(s.graderVersion!))
    : s.grader!=='go_iter17' || s.graderVersion!=='1.0.0')) {
    throw Error('围棋专项的冻结题包不完整。');
  }
  Object.assign(config, { evaluationMode: 'development', runsPerQuestion: 1, reasoningPolicy: 'preserve',
    judgeEnabled: false, escalationEnabled: false, structuredOutputEnabled: false });
  config.constraints = { ...config.constraints, answerFirst: false, visibleRationale: 'auto',
    hardTimeLimitMs: config.constraints?.hardTimeLimitMs ?? 2_400_000 };
  return pack;
}
