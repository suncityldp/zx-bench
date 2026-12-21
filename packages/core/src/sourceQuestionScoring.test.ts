import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Scenario } from '@zxbench/types';
import { computeSourceQuestionDimAvgs } from './sourceQuestionScoring.js';
import { normalizeDimension, createDimAvgExclusionStats } from './scoring.js';

const source = (id: string,taskCount: number) => ({ releaseId:'nine-model-adopted-2026-09-29',id,
  scenarioHash:'frozen',dimension:'agent_workflow',difficulty:'medium' as const,category:'test',taskCount });
const bank = [{ id:'a',difficulty:'easy',benchmarkSource:source('source-a',1) },
  { id:'b0',difficulty:'adversarial',benchmarkSource:source('source-b',2) },
  { id:'b1',difficulty:'adversarial',benchmarkSource:source('source-b',2) }] as Scenario[];
const results = [{ scenarioId:'a',dimension:'agent_workflow',totalScore:100 },
  { scenarioId:'b0',dimension:'agent_workflow',totalScore:0 },
  { scenarioId:'b1',dimension:'agent_workflow',totalScore:0 }];

describe('released source-question scoring', () => {
  it('gives each source its original weight regardless of number/difficulty of task instances', () => {
    expect(computeSourceQuestionDimAvgs(results,bank).get('agent_workflow')).toBe(50);
  });
  it('does not average a source until all its instances have results', () => {
    expect(computeSourceQuestionDimAvgs(results.slice(0,2),bank).get('agent_workflow')).toBe(100);
  });
  it('excludes an entire source with an engineering failure and reports the failed instance', () => {
    const stats = createDimAvgExclusionStats();
    expect(computeSourceQuestionDimAvgs([results[0],results[1],{ ...results[2],environmentError:true }],bank,stats)
      .get('agent_workflow')).toBe(100);
    expect(stats.excludedTotal).toBe(1);
  });
  it('preserves historical task scoring when the frozen source marker is absent', () => {
    const historical = bank.map(({ benchmarkSource,...s }) => s as Scenario);
    expect(computeSourceQuestionDimAvgs(results,historical).get('agent_workflow')).toBeCloseTo(100/6);
  });
});


describe('frozen selection completeness', () => {
  it('scores a selected half of a paired source', () => {
    expect(computeSourceQuestionDimAvgs(results.slice(0,2),bank.slice(0,2)).get('agent_workflow')).toBe(50);
  });
  it('reports incomplete sources instead of silently excluding them', () => {
    const stats = createDimAvgExclusionStats();
    computeSourceQuestionDimAvgs(results.slice(0,2),bank,stats);
    expect(stats.excludedByKind.get('incomplete_source')).toBe(2);
  });
  it('counts every released source, including provenance-only metadata', () => {
    const released = JSON.parse(fs.readFileSync(new URL('../../../data/scenarios/benchmark.json',import.meta.url),'utf8')) as Scenario[];
    const rows = released.map(s=>({scenarioId:s.id,dimension:s.dimension,totalScore:100}));
    const keys = new Map<string,string[]>();
    for (const s of released) {
      const key=s.benchmarkSource?`${s.benchmarkSource.releaseId}/${s.benchmarkSource.id}`:s.id;
      keys.set(key,[...(keys.get(key)??[]),s.id]);
    }
    const full=computeSourceQuestionDimAvgs(rows,released);
    for(const ids of keys.values()) {
      const selected = new Set(ids);
      const changed=computeSourceQuestionDimAvgs(rows.map(row=>selected.has(row.scenarioId)?{...row,totalScore:0}:row),released);
      const dimension=normalizeDimension(released.find(s=>s.id===ids[0])!.dimension);
      expect(changed.get(dimension),ids.join(',')).toBeLessThan(full.get(dimension)!);
    }
  });
  it('scores all 6 single-sided RECOVERY sources in anchor-pack-66 without incomplete_source skips', () => {
    const released = JSON.parse(fs.readFileSync(new URL('../../../data/scenarios/benchmark.json', import.meta.url), 'utf8')) as Scenario[];
    const anchor = JSON.parse(fs.readFileSync(new URL('../../../data/scenarios/anchor-pack-66.json', import.meta.url), 'utf8')) as { ids: string[] };
    const selected = released.filter(s => anchor.ids.includes(s.id));
    expect(selected.length).toBe(66);
    const recovery = selected.filter(s => /-RECOVERY-(0|1)$/.test(s.id));
    expect(recovery.length).toBeGreaterThanOrEqual(6);
    const rows = [
      ...selected.map(s => ({ scenarioId: s.id, dimension: s.dimension, totalScore: 100 })),
      { scenarioId: 'NON_EXISTENT_STRAY_ID', dimension: 'agent_workflow', totalScore: 0 },
    ];
    const stats = createDimAvgExclusionStats();
    const avgs = computeSourceQuestionDimAvgs(rows, selected, stats);
    expect(stats.excludedByKind.get('incomplete_source')).toBeUndefined();
    expect(stats.excludedTotal).toBe(0);
    expect(avgs.size).toBe(10);
    expect(avgs.has('agent_workflow')).toBe(true);
    expect(avgs.has('agent_loop')).toBe(false);
    for (const value of avgs.values()) expect(value).toBeCloseTo(100, 6);
  });
  it('still excludes a multi-instance subset source when one selected instance has an engineering failure', () => {
    const partialBank = bank.filter(s => s.id === 'b0' || s.id === 'b1');
    const partialRows = [
      { scenarioId: 'b0', dimension: 'agent_workflow', totalScore: 100 },
      { scenarioId: 'b1', dimension: 'agent_workflow', totalScore: 0, environmentError: true },
    ];
    const stats = createDimAvgExclusionStats();
    const avgs = computeSourceQuestionDimAvgs(partialRows, partialBank, stats);
    expect(avgs.get('agent_workflow')).toBeUndefined();
    expect(stats.excludedTotal).toBe(1);
  });
});
