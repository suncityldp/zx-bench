import { describe, expect, it } from 'vitest';
import type { EvalRunConfig, Scenario } from '@zxbench/types';
import { buildPublicEvidenceRevision, buildSchemaEvidenceRevision, buildUltraEvidenceExam, EVIDENCE_PUBLIC_CONTRACT_VERSION, EVIDENCE_SCHEMA_CONTRACT_VERSION, ultraEvidenceReferenceOutput, ultraBatchPartEvaluator, verifyBenchmarkPack } from '@zxbench/core';
import { releasedBenchmark, selectReleasedPack } from './releasedBenchmark.js';
import { hasReviewedReleasedRubric, releasedJudgeConfig } from './releasedJudgePolicy.js';

const bank = [...releasedBenchmark().byId.values()];
const openJudge = {runsPerQuestion:1,judgeEnabled:true,escalationEnabled:true} as EvalRunConfig;
const pack = selectReleasedPack(bank,openJudge);
describe('release acceptance: scoring routes across all dimensions',()=>{
  it('confirms the execution inventory and checks Judge routing for every frozen release instance',()=>{
    verifyBenchmarkPack(pack);
    expect(pack.scenarios).toHaveLength(973);
    expect(new Set(pack.scenarios.map(s=>s.benchmarkSource?.id??s.id)).size).toBe(908);
    expect(new Set(pack.scenarios.map(s=>s.dimension)).size).toBe(11);
    const adopted=pack.scenarios.filter(s=>s.benchmarkSource);
    const reviewed=adopted.filter(hasReviewedReleasedRubric);
    expect(reviewed).toHaveLength(58);
    expect(reviewed.filter(s=>s.graderVersion==='4.18.0').map(s=>s.id).sort()).toEqual(['CR2-CC-003','CR2-SH-001','PR-ELITE-006']);
    expect(reviewed.filter(s=>s.scenarioVersion?.endsWith('+reviewed-judge-v1'))).toHaveLength(23);
    for(const s of adopted){
      expect(releasedJudgeConfig(s,openJudge).judgeEnabled,s.id).toBe(hasReviewedReleasedRubric(s));
      expect(releasedJudgeConfig(s,{...openJudge,judgeEnabled:false}).judgeEnabled,s.id).toBe(false);
    }
    expect(pack.scenarios.filter(s=>s.grader==='ultra_proof_part')).toHaveLength(0);
  });

  it('keeps the required operational Judge enabled for released Spring and SQL projects',()=>{
    const projects=pack.scenarios.filter(s=>s.grader==='project_repair'&&s.graderVersion==='1.8.0');
    expect(projects.map(s=>s.id).sort()).toEqual(['CP-L4-JV-001','CP-L4-SQL-001']);
    for(const scenario of projects){
      expect(hasReviewedReleasedRubric(scenario),scenario.id).toBe(true);
      expect(releasedJudgeConfig(scenario,openJudge).judgeEnabled,scenario.id).toBe(true);
      expect(releasedJudgeConfig(scenario,{...openJudge,judgeEnabled:false}).judgeEnabled,scenario.id).toBe(false);
      expect(releasedJudgeConfig({...scenario,graderVersion:'1.7.0'},openJudge).judgeEnabled,scenario.id).toBe(false);
    }
  });

  it('preserves frozen old routing while new selections opt in to the reviewed contract',()=>{
    const legacy=bank.find(s=>s.id==='HP-039')!;
    const revised=pack.scenarios.find(s=>s.id===legacy.id)!;
    expect(releasedJudgeConfig(legacy,openJudge).judgeEnabled).toBe(false);
    expect(releasedJudgeConfig(revised,openJudge).judgeEnabled).toBe(true);
    expect(legacy.scenarioHash).not.toBe(revised.scenarioHash);
    expect(legacy.promptTemplate).toBe(revised.promptTemplate);
    expect(releasedBenchmark().byId.get(legacy.id)).toBe(legacy);
  });

  it('replays every released progressive contract on its matching canonical reference',async()=>{
    const parts = new Map(buildUltraEvidenceExam().parts.map(p=>[p.id,p]));
    const active = bank.filter(s=>/^([DH]X3)-\d+-P\d$/.test(s.id)&&s.grader==='ultra_batch_part');
    expect(active).toHaveLength(92);
    for (const s of active) {
      const original = parts.get(s.id)!;
      const part = s.scenarioVersion === EVIDENCE_SCHEMA_CONTRACT_VERSION
        ? buildSchemaEvidenceRevision(original)! : s.scenarioVersion === EVIDENCE_PUBLIC_CONTRACT_VERSION
        ? buildPublicEvidenceRevision(original)! : original;
      const result = await ultraBatchPartEvaluator.evaluate(s,ultraEvidenceReferenceOutput(part,s.scenarioVersion),{} as never);
      expect(result.environmentError,s.id).not.toBe(true);
      expect(result.totalScore,s.id).toBe(100);
    }
  });
});
