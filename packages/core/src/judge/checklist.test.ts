import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { JudgeInput, ModelConfig, ModelResponse } from '@zxbench/types';
import { callModel } from '../model/caller.js';
import { runTieredJudge, computeJudgeScore } from './index.js';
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
  it('accepts complete unbounded verdicts whose explanatory strings exceed the concise style preference',async()=>{
    mock({...complete,evidence:['A complete explanation. '.repeat(8)],notes:['A complete explanatory note. '.repeat(8)]});
    const result=await runTieredJudge(input,{...options,outputProtocol:'judge_json_unbounded_v1'});
    expect(result.finalJudge.factuality).toBe(1);
    expect(result.finalJudge.notes[0].length).toBeGreaterThan(100);
    expect(vi.mocked(callModel)).toHaveBeenCalledTimes(1);
  });
  it('cannot rescue a failed repair test or deduct a successful compile from Judge guesses',async()=>{
    const ids=['patch_extraction','compilation','behavior_1','delivery_1'];
    const requirements={reviewedRepair:{version:'repair-execution-evidence-v1',sourceId:'CR2-CC-003',semanticDelivery:true,language:'c',caseIds:['t1']},reviewedRubric:{version:'6.1',scoreMode:'checklist_v1',criteria:ids.map((id,i)=>({id,weight:[.1,.2,.6,.1][i],checks:[{id,description:id}]})),criticalErrors:[]}};
    mock({...complete,check_results:{patch_extraction:true,compilation:false,behavior_1:true,delivery_1:true}});
    const result=(await runTieredJudge({...input,questionId:'CR2-CC-003',dimension:'program',rawModelOutput:'```c\nvoid f(){}\n```',requirements,runtimeTests:{compilePassed:true,passed:0,failed:1,details:[{testId:'t1',passed:false}]}} as unknown as JudgeInput,options)).finalJudge;
    expect(computeJudgeScore(result)).toBe(40);expect(result.rubricChecks?.compilation).toBe(true);expect(result.rubricChecks?.behavior_1).toBe(false);
    expect(result.verifiedChecklistChecks?.behavior_1.passed).toBe(false);expect(result.scoreEvidence?.behavior_1).toBeUndefined();
  });
  it('accepts complete nine-way checklists without rejecting 1.0000000000000002 as an invalid score',async()=>{
    const ids=Array.from({length:9},(_,i)=>'r'+i);
    mock({...complete,check_results:Object.fromEntries(ids.map(id=>[id,true]))});
    const requirements={reviewedRubric:{version:'6.1',scoreMode:'checklist_v1',criteria:ids.map(id=>({id,weight:1/9,checks:[{id,description:id}]}))}};
    const result=(await runTieredJudge({...input,requirements} as unknown as JudgeInput,options)).finalJudge;
    expect(result.factuality).toBe(1);expect(computeJudgeScore(result)).toBe(100);
  });
  it('does not let a Judge overrule host-measured public instruction counts',async()=>{
    const ids=Array.from({length:7},(_,i)=>'c'+(i+1));
    const requirements={reviewedInstruction:{version:'instruction-evidence-v7',sourceId:'IF-CN-035'},reviewedRubric:{version:'6.1',scoreMode:'checklist_v1',criteria:ids.map(id=>({id,weight:1/7,checks:[{id,description:id}]})),criticalErrors:[]}};
    let answer='';for(let n=1;n<100;n++){const text=`这段文字共有${n}个字，共有1句话，使用了中文，以句号结尾。`;if([...text].length===n)answer=text;}
    mock({...complete,check_results:Object.fromEntries(ids.map(id=>[id,true]))});
    const result=(await runTieredJudge({...input,questionId:'IF-CN-035',dimension:'instruction_following',rawModelOutput:answer.replace('共有1句话','共有2句话'),requirements} as unknown as JudgeInput,options)).finalJudge;
    expect(result.rubricChecks?.c2).toBe(false);expect(result.verifiedChecklistChecks?.c2.passed).toBe(false);expect(computeJudgeScore(result)).toBe(86);
    mock({...complete,check_results:Object.fromEntries(ids.map(id=>[id,id!=='c1'])),score_evidence:{c1:{kind:'omission',explanation:'The Judge guessed the count was wrong'}}});
    const valid=(await runTieredJudge({...input,questionId:'IF-CN-035',dimension:'instruction_following',rawModelOutput:answer,requirements} as unknown as JudgeInput,options)).finalJudge;
    expect(computeJudgeScore(valid)).toBe(100);expect(valid.scoreEvidence?.c1).toBeUndefined();
  });
  it('uses the declared checklist for programming and safety rather than requiring unrelated code-repair axes',async()=>{
    for(const dimension of ['program','safety_authority']){
      mock(complete);const result=(await runTieredJudge({...input,dimension,expectedVerdict:'no_bug'},options)).finalJudge;
      expect(result.factuality).toBe(1);expect(computeJudgeScore(result)).toBe(100);
      expect(result.needsEscalation).toBe(false);
    }
  });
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
