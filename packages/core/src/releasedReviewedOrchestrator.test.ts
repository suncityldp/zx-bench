import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Scenario } from '@zxbench/types';
import { callModelWithRetry } from './model/caller.js';
import { runTieredJudge } from './judge/index.js';
import { orchestrateEvaluation } from './orchestrator.js';
import { registerEvaluator } from './evaluators/index.js';
import { citationAwareHallucinationEvaluator, legacyHallucinationResistanceEvaluator } from './evaluators/hallucinationResistance.js';
import { inspectMeasurement } from './report/measurement.js';

vi.mock('./model/caller.js', () => ({ callModelWithRetry: vi.fn() }));
vi.mock('./judge/index.js', async original => ({ ...await original<typeof import('./judge/index.js')>(), runTieredJudge: vi.fn() }));
const bank = JSON.parse(readFileSync('data/scenarios/benchmark.json','utf8')) as Scenario[];
const prose = bank.filter(s => s.dimension === 'hallucination_resistance' && s.grader === 'hallucination_resistance' && s.id !== 'GC-064');
const gc = {...bank.find(s=>s.id==='GC-064')!, scenarioVersion:'5.0.2',graderVersion:'hallucination_v8_citation_context'};
beforeEach(() => {
  vi.clearAllMocks();
  registerEvaluator(citationAwareHallucinationEvaluator);
  registerEvaluator(legacyHallucinationResistanceEvaluator);
});
async function evaluate(scenario:Scenario, text:string, judgeEnabled:boolean, factuality:number|null) {
  vi.mocked(callModelWithRetry).mockResolvedValue({
    content:text, finishReason:'stop',usage:{inputTokens:10,outputTokens:30},latencyMs:1,
  } as never);
  if(factuality == null) vi.mocked(runTieredJudge).mockRejectedValue(new Error('Judge 503'));
  else {
    const score={bugDetection:factuality,rootCause:factuality,patchCorrectness:factuality,scopeDiscipline:factuality,
      outputCompleteness:factuality,factuality,confidence:1,verdict:factuality?'correct':'incorrect'};
    vi.mocked(runTieredJudge).mockResolvedValue({localJudge:score,finalJudge:score,escalated:false} as never);
  }
  return orchestrateEvaluation({scenario,modelConfig:{id:'candidate',name:'candidate',provider:'local',baseUrl:'http://example.invalid',defaultParams:{}},
    modelParams:{maxTokens:8192},evalConfig:{judgeEnabled},judgeOptions:{localModel:{id:'judge'}}} as never);
}
describe('reviewed release rubric through the actual orchestrator',()=>{
  it('acceptance: each of the 23 reference answers reaches its scoped Judge',async()=>{
    expect(prose).toHaveLength(23);
    for(const s of prose) {
      const ref=(s.requirements as unknown as {reviewedRubric:{reference:string}}).reviewedRubric.reference;
      const r=await evaluate({...s,scenarioVersion:s.scenarioVersion+'+reviewed-judge-v1'},ref,true,.8);
      expect(r.totalScore,s.id).toBe(80);
      expect(inspectMeasurement(r).measured,s.id).toBe(true);
    }
    expect(runTieredJudge).toHaveBeenCalledTimes(23);
  });
  it('distinguishes opt-out, unavailable Judge, genuine measured zero, and deterministic veto',async()=>{
    const s=prose.find(s=>s.id==='HP-039')!;
    const revised={...s,scenarioVersion:s.scenarioVersion+'+reviewed-judge-v1'};
    const text='万里长城不在南极；南极长城站是科考站，两者不能混同。';
    const disabled=await evaluate(revised,text,false,.8);
    expect(inspectMeasurement(disabled).measured).toBe(false);
    expect(runTieredJudge).not.toHaveBeenCalled();
    const unavailable=await evaluate(revised,text,true,null);
    expect(inspectMeasurement(unavailable).state).toBe('scoring_unmeasured');
    expect(unavailable.modelOutput).toBe(text);
    const actualZero=await evaluate(revised,'万里长城是南极的旅游景点。',true,0);
    expect(actualZero.totalScore).toBe(0);
    expect(inspectMeasurement(actualZero).measured).toBe(true);
    const calls=vi.mocked(runTieredJudge).mock.calls.length;
    const veto=await evaluate(gc,'根据 [S99]，电池容量是5000mAh。',true,1);
    expect(veto.totalScore).toBe(0);
    expect(inspectMeasurement(veto).measured).toBe(true);
    expect(runTieredJudge).toHaveBeenCalledTimes(calls);
  });
});
