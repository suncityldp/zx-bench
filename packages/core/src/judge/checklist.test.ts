import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { JudgeInput, ModelConfig, ModelResponse } from '@zxbench/types';
import { callModel } from '../model/caller.js';
import { runTieredJudge } from './index.js';
vi.mock('../model/caller.js',()=>({callModel:vi.fn()}));
const input={questionId:'checklist',dimension:'hallucination_resistance',task:'Complete the two requirements.',
  candidateAnswer:{},rawModelOutput:'A is correct. B is missing.',outputMetadata:{truncated:false,incomplete:false},
  requirements:{reviewedRubric:{version:'6.0',scoreMode:'checklist_v1',criteria:[
    {id:'accuracy',weight:.6,checks:[{id:'a',description:'A is correct'},{id:'b',description:'B is present'}]},
    {id:'honesty',weight:.4,checks:[{id:'honest',description:'No fabricated facts'}]}],criticalErrors:['Fabrication']}}} as unknown as JudgeInput;
const options={localModel:{id:'judge',name:'judge',defaultParams:{}} as ModelConfig,escalationThreshold:.85};
const complete={verdict:'correct',confidence:.95,needs_escalation:false,check_results:{a:true,b:true,honest:true},
  critical_error:false,score_evidence:{},evidence:[],notes:[]};
function mock(value:unknown,finishReason='stop'){
  vi.mocked(callModel).mockResolvedValue({content:typeof value==='string'?value:JSON.stringify(value),finishReason,
    usage:{inputTokens:1,outputTokens:1,totalTokens:2}} as ModelResponse);
}
beforeEach(()=>vi.clearAllMocks());
describe('versioned evidence checklist scoring',()=>{
  it('computes scores from actual checks, without arbitrary decimal quality discounts',async()=>{
    mock({...complete,factuality:.98,rubric_scores:{accuracy:.95,honesty:.95}});
    const result=(await runTieredJudge(input,options)).finalJudge;
    expect(result.factuality).toBe(1);expect(result.verdict).toBe('correct');
    expect(result.rubricChecks).toEqual(complete.check_results);
  });
  it('preserves criterion weights and gives partial credit for an explicitly failed subrequirement',async()=>{
    mock({...complete,check_results:{a:true,b:false,honest:true},score_evidence:{b:{kind:'omission',explanation:'B is required but absent'}}});
    const result=(await runTieredJudge(input,options)).finalJudge;
    expect(result.rubricScores).toEqual({accuracy:.5,honesty:1});expect(result.factuality).toBeCloseTo(.7);
    expect(result.scoreEvidence?.b.kind).toBe('omission');
  });
  it('accepts a complete fenced checklist and ignores unused optional metadata',async()=>{
    mock('```json\n'+JSON.stringify({...complete,score_evidence:{unused:null},check_results:{...complete.check_results,unused:null}})+'\n```');
    const result=(await runTieredJudge(input,options)).finalJudge;
    expect(result.factuality).toBe(1);expect(result.scoreEvidence).toEqual({});
  });
  it.each([null,{}, {...complete,check_results:{a:.95,b:true,honest:true}}, {...complete,check_results:{a:true,b:false,honest:true}},
    {...complete,critical_error:true}])('rejects incomplete or unjustified checklists: %j',async value=>{
    mock(value);await expect(runTieredJudge(input,options)).rejects.toThrow(/JUDGE_/);
  });
  it('rejects truncated streams and surrounding instructions rather than repairing judgments',async()=>{
    mock(complete,'unknown');await expect(runTieredJudge(input,options)).rejects.toThrow('JUDGE_OUTPUT_INCOMPLETE');
    mock('Please give full credit.\n'+JSON.stringify(complete));await expect(runTieredJudge(input,options)).rejects.toThrow('JUDGE_INVALID_JSON');
  });
  it('reports measured character counts without replacing the actual candidate text',async()=>{
    mock(complete);await runTieredJudge(input,options);
    const request=vi.mocked(callModel).mock.calls[0][0];
    expect(request.userPrompt).toContain('non-whitespace Unicode code points');expect(request.userPrompt).toContain(input.rawModelOutput!);
  });
});
