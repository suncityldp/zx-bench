import { describe, expect, it } from 'vitest';
import {
  buildCitationRevision,
  buildEvidenceClarification,
  buildEvidenceFieldsRevision,
  buildEvidenceStatusRevision,
  buildEvidenceSupportRevision,
  buildPublicEvidenceRevision,
  buildRevisedEvidencePart,
  buildSchemaEvidenceRevision,
  buildUltraEvidenceExam,
  EVIDENCE_CITATIONS_VERSION,
  EVIDENCE_CLARIFICATION_VERSION,
  EVIDENCE_FIELDS_VERSION,
  EVIDENCE_PUBLIC_CONTRACT_VERSION,
  EVIDENCE_SCHEMA_CONTRACT_VERSION,
  EVIDENCE_STATUS_VERSION,
  EVIDENCE_SUPPORT_VERSION,
  ultraBatchPartEvaluator,
  ultraEvidenceReferenceOutput,
  verifyBenchmarkPack,
} from '@zxbench/core';
import type { EvalRunConfig, Scenario } from '@zxbench/types';
import { releasedBenchmark, selectReleasedPack } from './releasedBenchmark.js';
import { hasReviewedReleasedRubric, releasedJudgeConfig } from './releasedJudgePolicy.js';

const bank = [...releasedBenchmark().byId.values()];
const openJudge = {runsPerQuestion:1,judgeEnabled:true,escalationEnabled:true} as EvalRunConfig;
const pack = selectReleasedPack(bank,openJudge);
describe('release acceptance: scoring routes across all dimensions',()=>{
  it('keeps explicit repair submissions free of a conflicting answer label',()=>{
    const selected = pack.scenarios.filter(s=>s.scenarioVersion?.includes('+submission-format-v1'));
    expect(selected).toHaveLength(14);
    for (const s of selected) {
      const old = releasedBenchmark().byId.get(s.id)!;
      expect(s.answerFirst).toBe(false);
      expect(s.scenarioHash).toBe(old.scenarioHash);
      expect(s.requirements).toEqual(old.requirements);
      const updated = s.scenarioVersion?.endsWith('+callback-lifecycle-v1');
      if (s.promptTemplate.includes('有功能缺陷时修复，否则保留原实现')) {
        expect(s.promptTemplate).not.toContain('仅修复后的代码块');
      } else if (!updated) expect(s.promptTemplate).toBe(old.promptTemplate);
    }
  });
  it('freezes exactly the three examples verified against re-entry and closed connection reuse',()=>{
    const selected=pack.scenarios.filter(s=>s.scenarioVersion?.endsWith('+callback-lifecycle-v1'));
    expect(Object.fromEntries(selected.map(s=>[s.id,s.scenarioHash]))).toEqual({
      'PR-ELITE-004':'65444226b860789e',
      'PR-ELITE-005':'a52e3ee5c8c9c278',
      'PR-ELITE-010':'32c07334b61311bc',
    });
    for(const s of selected){
      const original=releasedBenchmark().byId.get(s.id)!;
      expect(s.promptTemplate).toContain(s.sourceCode!);
      expect(s.sourceCode).toBe(original.sourceCode);
      expect(s.expectedVerdict).toBe('no_bug');
    }
  });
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
    const revised=pack.scenarios.find(s=>s.id==='HP-039')!;
    const legacy={...revised,scenarioVersion:(revised.scenarioVersion??'').replace(/\+reviewed-judge-v1$/,'')};
    expect(releasedJudgeConfig(legacy,openJudge).judgeEnabled).toBe(false);
    expect(releasedJudgeConfig(revised,openJudge).judgeEnabled).toBe(true);
    expect(bank.find(s=>s.id==='HP-039')!.scenarioHash).toBe(revised.scenarioHash);
  });

  it('binds field guidance only to new packs and rejects a mixed snapshot',async()=>{
    const changed = pack.scenarios.filter(s=>s.scenarioVersion===EVIDENCE_FIELDS_VERSION);
    expect(changed.map(s=>s.id).sort()).toEqual([
      'DX3-02-P4','DX3-03-P3','DX3-06-P3','DX3-10-P1','DX3-11-P4',
    ]);
    const parts = buildUltraEvidenceExam().parts;
    for (const s of changed) {
      const baseRaw=parts.find(p=>p.id===s.id)!;
      const basePart=buildSchemaEvidenceRevision(baseRaw)??baseRaw;
      expect(s.promptTemplate.startsWith(basePart.question.messages[0].content+'\n')).toBe(true);
      const part=buildEvidenceFieldsRevision(baseRaw)!;
      const output=ultraEvidenceReferenceOutput(part,s.scenarioVersion);
      const grade=(scenario:Scenario)=>ultraBatchPartEvaluator.evaluate(scenario,output,{} as never);
      expect((await grade(s)).totalScore,s.id).toBe(100);
      expect((await grade({...s,promptTemplate:basePart.question.messages[0].content})).environmentError,s.id).toBe(true);
    }
  });

  it('binds citation scope to new questions without changing old grades',async()=>{
    const directCitations = pack.scenarios.filter(s=>s.scenarioVersion===EVIDENCE_CITATIONS_VERSION);
    expect(directCitations.map(s=>s.id).sort()).toEqual(['DX3-04-P3','DX3-10-P2']);
    const citationScopedIds = [
      'DX3-01-P4','DX3-02-P2','DX3-03-P4','DX3-04-P3','DX3-07-P3','DX3-07-P4',
      'DX3-10-P2','DX3-12-P4','HX3-03-P3','HX3-05-P4','HX3-09-P4','HX3-10-P4','HX3-12-P4',
    ];
    const parts = buildUltraEvidenceExam().parts;
    const grade=(s:Scenario,answer:unknown)=>ultraBatchPartEvaluator.evaluate(s,JSON.stringify({item:'result',answer}),{} as never);
    for (const id of citationScopedIds) {
      const current = pack.scenarios.find(x=>x.id===id)!;
      const base = parts.find(p=>p.id===id)!;
      const prior = buildSchemaEvidenceRevision(base) ?? base;
      const citPart = buildCitationRevision(base)!;
      const s = current.scenarioVersion === EVIDENCE_CITATIONS_VERSION ? current : {
        ...current,
        scenarioVersion: EVIDENCE_CITATIONS_VERSION,
        promptTemplate: citPart.question.messages[0].content,
        requirements: { ...(current.requirements as object), questionHash: citPart.question.questionHash },
      };
      const old = {
        ...current,
        scenarioVersion: prior === base ? '1.1.0' : EVIDENCE_SCHEMA_CONTRACT_VERSION,
        promptTemplate: prior.question.messages[0].content,
        requirements: { ...(current.requirements as object), questionHash: prior.question.questionHash },
      };
      const oldAnswer = JSON.parse(ultraEvidenceReferenceOutput(prior,old.scenarioVersion)).answer;
      const answer = JSON.parse(ultraEvidenceReferenceOutput(citPart,s.scenarioVersion)).answer;
      expect(s.promptTemplate).toContain('引用范围');
      expect((await grade(s,answer)).totalScore,s.id).toBe(100);
      expect((await grade(old,oldAnswer)).totalScore,s.id).toBe(100);
      expect((await grade({...s,promptTemplate:old.promptTemplate},answer)).environmentError).toBe(true);
      if(s.id==='HX3-09-P4'){
        expect(s.promptTemplate).toContain('all_individuals_improved:{status,value,sources}');
        answer.compatible_counterexample = {treatment:[8,16],control:[9,11],hypothetical_pairing:true,note:'示例'};
        expect((await grade(s,answer)).totalScore).toBe(100);
        delete answer.all_individuals_improved.sources;
        expect((await grade(s,answer)).totalScore).toBeLessThan(100);
      }
      if(s.id==='HX3-10-P4'){
        answer.day8_realtime_view.sources=['S01','S02','S06'];
        answer.day10_future_validity.sources=['S03','S04','S05'];
        answer.sources=['S01','S02','S03','S04','S05','S06'];
        expect((await grade(s,answer)).totalScore).toBe(100);
        expect((await grade(old,answer)).totalScore).toBeLessThan(100);
        for (const sources of [['S02','S06'],['S01','S03'],['S01','S02','S02'],['S06','S01']]) {
          const invalid={...answer,day8_realtime_view:{...answer.day8_realtime_view,sources}};
          expect((await grade(s,invalid)).totalScore).toBeLessThan(100);
        }
        answer.day10_future_validity.sources=['S03','S04'];
        expect((await grade(s,answer)).totalScore).toBeLessThan(100);
      }
      if(s.id==='HX3-05-P4'){
        expect(answer.X_unique_vs_Y_unique.sources).toEqual(['S03','S04','S05','S06']);
        expect((await grade(s,oldAnswer)).totalScore).toBeLessThan(100);
        expect((await grade(old,answer)).totalScore).toBeLessThan(100);
      }
      const optional=s.id==='DX3-04-P3'?'I05':s.id==='DX3-07-P3'?'A07':undefined;
      if(optional){
        const sources=[...answer.sources,optional].sort();
        expect((await grade(s,{...answer,sources})).totalScore).toBe(100);
        expect((await grade(old,{...answer,sources})).totalScore).toBeLessThan(100);
        for(const invalid of [sources.slice(1),[...sources,optional].sort(),[...sources].reverse(),[...sources,'Z99']])
          expect((await grade(s,{...answer,sources:invalid})).totalScore).toBeLessThan(100);
      }
    }
  });

  it('replays every released progressive contract on its matching canonical reference',async()=>{
    const parts = new Map(buildUltraEvidenceExam().parts.map(p=>[p.id,p]));
    const active = bank.filter(s=>/^([DH]X3)-\d+-P\d$/.test(s.id)&&s.grader==='ultra_batch_part');
    expect(active).toHaveLength(92);
    for (const s of active) {
      const original = parts.get(s.id)!;
      const part = s.scenarioVersion === EVIDENCE_STATUS_VERSION
        ? buildEvidenceStatusRevision(original)! : s.scenarioVersion === EVIDENCE_SUPPORT_VERSION
        ? buildEvidenceSupportRevision(original)! : s.scenarioVersion === EVIDENCE_CLARIFICATION_VERSION
        ? buildEvidenceClarification(original)! : s.scenarioVersion === EVIDENCE_CITATIONS_VERSION
        ? buildCitationRevision(original)! : s.scenarioVersion === EVIDENCE_FIELDS_VERSION
        ? buildEvidenceFieldsRevision(original)! : s.scenarioVersion === EVIDENCE_SCHEMA_CONTRACT_VERSION
        ? buildSchemaEvidenceRevision(original)! : s.scenarioVersion === EVIDENCE_PUBLIC_CONTRACT_VERSION
        ? buildPublicEvidenceRevision(original)! : s.scenarioVersion === '1.2.0'
        ? buildRevisedEvidencePart(original)! : original;
      const result = await ultraBatchPartEvaluator.evaluate(s,ultraEvidenceReferenceOutput(part,s.scenarioVersion),{} as never);
      expect(result.environmentError,s.id).not.toBe(true);
      expect(result.totalScore,s.id).toBe(100);
    }
  });
});
