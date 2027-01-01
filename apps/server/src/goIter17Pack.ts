import fs from 'node:fs';
import type { BenchmarkPack, EvalRunConfig } from '@zxbench/types';
import { createBenchmarkPack, hashScenarioShort, verifyBenchmarkPack } from '@zxbench/core';

export const go60Pack = new URL('../../../data/pilots/dsr-go-v1/six60-pack.json', import.meta.url);
const directory = new URL('../../../data/pilots/dsr-go-v1/iter17-v1/', import.meta.url);

export const go60Axes = [
  ['goal','目标权衡'], ['transfer','迁移'], ['opposition','对抗推理'],
  ['planning','多步规划'], ['repair','计划修复'], ['state','状态重建'],
] as const;

export const go60Modes = ['classic60', 'diagnostic60', 'quick24'] as const;
const sourceHash = '8ccf70da8422ce7b515dfd59c0cc464609a6748aec64c937d676fa4be2a57dce';
// One frozen, structure-based panel. Never adapt the slots to a model's results.
const quickSlots: Record<typeof go60Axes[number][0], number[]> = {
  goal: [1,2,4,9],          // unique optima, ties under either objective, smaller arena
  transfer: [1,2,5,9],    // all three source formats, both target conditions kept
  opposition: [1,2,8,9],  // three/four-branch policies and a free response
  planning: [2,3,5,7],    // 20–42 historical turns, both sides to play
  repair: [1,4,7,10],     // two six-ply and two seven-ply problems
  state: [1,3,6,7],       // high/low skip loads, superko, reoccupation
};

export function readGo60Pack(mode: NonNullable<EvalRunConfig['go60Mode']> = 'classic60'): BenchmarkPack {
  if (!go60Modes.includes(mode)) throw Error('未知的围棋题集模式');
  const pack = JSON.parse(fs.readFileSync(go60Pack, 'utf8')) as BenchmarkPack;
  verifyBenchmarkPack(pack);
  if (pack.hash !== sourceHash || pack.scenarios.some(s => s.scenarioHash !== hashScenarioShort(s))) {
    throw Error('围棋六维源题包已改变，请复核题目、参考答案和抽样清单');
  }
  if (mode === 'classic60') return pack;
  const rows = go60Axes.flatMap(([axis]) => {
    const questions = pack.scenarios.filter(s => s.category === 'go60_' + axis);
    return mode === 'quick24' ? quickSlots[axis].map(n => questions[n-1]) : questions;
  });
  return createBenchmarkPack(rows.map(source => {
    if (source.grader === 'go_freeboard') return source;
    const question = { ...source, graderVersion: '7.0.0', scenarioVersion: 'go-six-diagnostic-v1' };
    return { ...question, scenarioHash: hashScenarioShort(question) };
  }));
}

export function go60Catalog() {
  const modes = go60Modes.map(mode => {
    const pack = readGo60Pack(mode);
    const axes = go60Axes.map(([id,label]) => ({ id,label,count:pack.scenarios.filter(s => s.category === 'go60_' + id).length }));
    const firstCalls = pack.scenarios.reduce((sum,s) => sum + (s.grader === 'go_freeboard' ? 1
      : (s.expectedAnswer as {arms: unknown[]}).arms.length), 0);
    const followUps = pack.scenarios.filter(s => s.grader === 'go_freeboard').length;
    return { mode, hash: pack.hash, axes, count: pack.scenarios.length, firstCalls, maxCalls: firstCalls + followUps };
  });
  return { ...modes[0], modes };
}

export function selectGoIter17Pack(config: EvalRunConfig, dimensionIds?: string[]): BenchmarkPack | undefined {
  if (config.go60Mode !== undefined && config.benchmarkSuite !== 'go_six_60') throw Error('题集模式仅适用于围棋六维');
  if (config.benchmarkSuite === 'go_six_60') {
    if (dimensionIds?.length || config.scenarioIds?.length || config.dimensionFilter?.length || config.difficultyFilter?.length
      || config.holdoutMode === 'public_and_private' || (config.specialPack && config.specialPack !== 'default')) {
      throw Error('围棋六维仅使用独立冻结题包，不能追加题目或自定义筛选');
    }
    const pack = readGo60Pack(config.go60Mode);
    config.go60Mode ??= 'classic60';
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
