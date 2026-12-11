import {beforeEach,expect,it,vi} from 'vitest';
import {orchestrateEvaluation} from './orchestrator.js';
import {registerEvaluator} from './evaluators/index.js';
import {semanticProjectRepairEvaluator} from './evaluators/projectRepair.js';
import {verifiedProjectChecks} from './evaluators/reviewedProject.js';
import {runInContainer,isDockerAvailable} from './execution/index.js';
import {callModelWithRetry,callModel} from './model/caller.js';
vi.mock('./execution/index.js',async original=>({...await original<object>(),runInContainer:vi.fn(),isDockerAvailable:vi.fn(async()=>true)}));
vi.mock('./model/caller.js',()=>({callModelWithRetry:vi.fn(),callModel:vi.fn()}));
const response={content:'### file: main.js\n~~~js\nmodule.exports=1;\n~~~\n### file: docs/runbook.md\n~~~markdown\nA complete operational explanation.\n~~~',finishReason:'stop',usage:{inputTokens:5,outputTokens:5},latencyMs:1};
const good={success:true,stdout:'passed',stderr:'',exitCode:0,timedOut:false,durationMs:1};
const scenario=()=>({id:'project-semantic',dimension:'program',grader:'project_repair',graderVersion:'1.8.0',language:'javascript',requirements:{files:[{path:'main.js',content:'module.exports=0;'}],publicTests:[{description:'public',script:'public'}],hiddenTests:[{description:'hidden',script:'hidden'}],reviewedProject:{version:'project-execution-semantic-v1',sourceId:'project-semantic',caseIds:['a','b']},reviewedRubric:{scoreMode:'checklist_v1',criticalErrors:[],criteria:[{id:'delivery',weight:.1,checks:[{id:'project_file_delivery',description:'delivered a file'}]},{id:'behavior_a',weight:.4,checks:[{id:'project_behavior_1',description:'host test a'}]},{id:'behavior_b',weight:.4,checks:[{id:'project_behavior_2',description:'host test b'}]},{id:'runbook',weight:.1,checks:[{id:'runbook_complete',description:'complete operational explanation'}]}]}}} as any);
const options=()=>({scenario:scenario(),modelConfig:{id:'candidate',name:'candidate',provider:'local',baseUrl:'http://unused',defaultParams:{}},modelParams:{},evalConfig:{judgeEnabled:true},judgeOptions:{localModel:{id:'judge',name:'judge',provider:'local',baseUrl:'http://unused',defaultParams:{}},escalationThreshold:.85,outputProtocol:'judge_json_unbounded_v1'}} as any);
beforeEach(()=>{vi.clearAllMocks();registerEvaluator(semanticProjectRepairEvaluator);vi.mocked(isDockerAvailable).mockResolvedValue(true);vi.mocked(runInContainer).mockReset().mockResolvedValue(good);vi.mocked(callModelWithRetry).mockResolvedValue(response as any);vi.mocked(callModel).mockResolvedValue({...response,content:JSON.stringify({verdict:'correct',factuality:1,confidence:.99,needs_escalation:false,critical_error:false,check_results:{project_file_delivery:true,project_behavior_1:true,project_behavior_2:true,runbook_complete:true},rubric_scores:{delivery:1,behavior_a:1,behavior_b:1,runbook:1},score_evidence:{},evidence:[],notes:[]})} as any);});
it('pins execution facts despite a Judge reporting every behavior as passed',async()=>{
 vi.mocked(runInContainer).mockResolvedValueOnce(good).mockResolvedValueOnce({...good,success:false,exitCode:1,stdout:'assertion failed'});
 const result=await orchestrateEvaluation(options());expect(result.totalScore).toBe(60);expect(result.axisEvidence?.behavior_b).toBe('verified');expect(result.finalJudge?.rubricChecks?.project_behavior_2).toBe(false);expect(result.criterionResults?.find(c=>c.id==='behavior_b')?.source).toBe('verified');
});
it('marks missing required semantic grading unavailable instead of granting an unreviewed full score',async()=>{
 const input=options();input.evalConfig.judgeEnabled=false;const result=await orchestrateEvaluation(input);expect(result.totalScore).toBe(0);expect(result.environmentError).toBe(true);expect(result.humanReviewRequired).toBe(true);expect(callModel).not.toHaveBeenCalled();
});
it('rejects missing or duplicated saved observations rather than letting the Judge invent them',()=>{
 const input={questionId:'project-semantic',requirements:scenario().requirements,rawModelOutput:response.content,outputMetadata:{projectExecution:{version:'project-test-observations-v1',scenarioId:'project-semantic',tests:[{id:'a',observed:true,passed:true},{id:'a',observed:true,passed:true}]}}} as any;
 expect(()=>verifiedProjectChecks(input)).toThrow('PROJECT_EXECUTION_CASE_MISSING_OR_DUPLICATED');
});
