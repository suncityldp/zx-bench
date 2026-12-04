import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { GoAppRun,GoAppRunRequest,GoAppTask,GoAppTaskResult,ModelConfig } from '@zxbench/types';
import { GoState,KataGoClient,createGoRuleBaseline,createGoReferenceBaseline,createGoModelCandidate,createSavedGoCandidate,
  createGoStateScenario,createGoDecisionScenario,runGoExperiment,regradeGoExperiment,runGoEpisode,regradeGoEpisode,goEpisodeTurnId,
  gradeGoFiniteGoal,gradeGoSequence,regradeGoSequence,goSequencePrompt,goSequenceControl,gradeGoPlanRepair,regradeGoPlanRepair,goPlanRepairPrompt,goPlanRepairControl,normalizeGoCandidateOutput,createGoEpisodeReport,goDecisionValueDiagnostics } from '@zxbench/core';
import type { GoCandidateSource,GoEpisodeReport,GoExperimentReport } from '@zxbench/core';
import { goEvidenceHash } from '../../../../packages/core/dist/go/katagoProtocol.js';
import { openGoEpisodeJournal } from '../../../../scripts/go-episode-journal.mjs';
import { finitePrompt } from './catalog.js';
import {loadGoCatalogInWorker} from './catalogLoader.js';
import type { GoCatalogData } from './catalog.js';
import { goLocalContextWindow } from './localContext.js';
const check=(ok:unknown,code:string):void=>{if(!ok)throw Object.assign(Error(code),{code});};
const validId=(id:string)=>/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id);
const safeCode=(error:unknown)=>(error as {code?:string})?.code?.match(/^[A-Z0-9_]{1,80}$/)?.[0]??'GO_ENVIRONMENT_FAILURE';
export function goLocalModelAvailable(config:{baseUrl:string}){try{const u=new URL(config.baseUrl);return u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname);}catch{return false;}}
interface StoredPlan {schemaVersion:1;request:GoAppRunRequest;tasks:GoAppTask[];candidateIdentity:GoCandidateSource['identity'];createdAt:string;planHash:string}
export class GoAppStore {
  readonly directory:string;private active=new Map<string,AbortController>();private jobs=new Map<string,Promise<void>>();private creating=false;private loading?:Promise<GoCatalogData>;
  constructor(readonly root:string,readonly resolveModel:(id:string)=>Promise<ModelConfig|null>){this.directory=path.join(root,'work/go-app/runs');}
  catalog(){return this.loading??=loadGoCatalogInWorker(this.root).catch(error=>{this.loading=undefined;throw error;});}
  private file(id:string,name:string){check(validId(id),'GO_RUN_ID');return path.join(this.directory,id,name);}
  private async save(run:GoAppRun){run.updatedAt=new Date().toISOString();const file=this.file(run.id,'run.json'),temp=this.file(run.id,`.run-${randomUUID()}.json`);
    await fs.writeFile(temp,JSON.stringify(run,null,2)+'\n',{flag:'wx'});
    // Windows readers and scanners can briefly hold the destination open.
    // Retry only the same atomic file replacement, never a model action.
    for(let attempt=0;;attempt++){try{await fs.rename(temp,file);break;}catch(error){
      if(attempt>=5||!['EPERM','EACCES','EBUSY'].includes((error as {code?:string}).code??''))throw error;
      await new Promise(resolve=>setTimeout(resolve,25*(attempt+1)));}}
  }
  async get(id:string){let run=JSON.parse(await fs.readFile(this.file(id,'run.json'),'utf8')) as GoAppRun;
    check(run.id===id&&run.track==='dsr_go_experimental'&&run.formalRankingReady===false,'GO_RUN_IDENTITY');
    // A polling reader may receive a running snapshot just after its worker finishes.
    // Re-read after worker removal before recording a genuine server interruption.
    if(['running','pending'].includes(run.status)&&!this.active.has(id)){
      run=JSON.parse(await fs.readFile(this.file(id,'run.json'),'utf8')) as GoAppRun;
      check(run.id===id&&run.track==='dsr_go_experimental'&&run.formalRankingReady===false,'GO_RUN_IDENTITY');
      if(['running','pending'].includes(run.status)&&!this.active.has(id)){run.status='interrupted';run.lastCode='SERVER_INTERRUPTED_NO_AUTOMATIC_RETRY';await this.save(run);}
    }return run;}
  async list(){await fs.mkdir(this.directory,{recursive:true});const names=(await fs.readdir(this.directory)).filter(validId),runs:GoAppRun[]=[];
    for(const id of names){try{runs.push(await this.get(id));}catch{}}return runs.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));}
  private validate(request:GoAppRunRequest,data:GoCatalogData){
    check(request&&Object.keys(request).every(k=>['taskIds','mode','modelId','sourceLabel','savedOutputs','wallTimeoutMs','maxCandidateCalls','catalogHash'].includes(k)),'GO_RUN_OPTIONS');
    check(request.sourceLabel===undefined||(request.mode==='saved_outputs'&&typeof request.sourceLabel==='string'&&request.sourceLabel.trim().length>0&&request.sourceLabel.length<=80),'GO_SOURCE_LABEL');
    check(request.catalogHash===data.catalog.catalogHash,'GO_CATALOG_CHANGED');
    check(Array.isArray(request.taskIds)&&request.taskIds.length>0&&request.taskIds.length<=30&&new Set(request.taskIds).size===request.taskIds.length,'GO_TASK_SELECTION');
    check(['legal_first','greedy_capture','seeded_legal','reference_control','saved_outputs','local_model'].includes(request.mode),'GO_RUN_MODE');
    const tasks=request.taskIds.map(id=>data.catalog.tasks.find(t=>t.id===id));check(tasks.every(t=>t?.eligible),'GO_QUARANTINED_TASK');
    check(Number.isSafeInteger(request.wallTimeoutMs)&&request.wallTimeoutMs>=1000&&request.wallTimeoutMs<=1800000
      &&Number.isSafeInteger(request.maxCandidateCalls)&&request.maxCandidateCalls>=1&&request.maxCandidateCalls<=128,'GO_RUN_BUDGET');
    check(request.maxCandidateCalls>=tasks.reduce((n,t)=>n+(t!.kind==='short_episode'?8:1),0),'GO_INSUFFICIENT_CALL_BUDGET');
    if(request.mode==='saved_outputs'){
      check(request.savedOutputs&&goEvidenceHash(Object.keys(request.savedOutputs).sort())===goEvidenceHash([...request.taskIds].sort()),'GO_SAVED_COVERAGE');
      for(const t of tasks){const value=request.savedOutputs![t!.id],outputs=typeof value==='string'?[value]:value;
        check(Array.isArray(outputs)&&outputs.length===(t!.kind==='short_episode'?8:1)&&outputs.every(v=>typeof v==='string'&&Buffer.byteLength(v,'utf8')<=16384),'GO_SAVED_OUTPUT');}
    }else check(request.savedOutputs===undefined,'GO_UNEXPECTED_SAVED_OUTPUT');
    check(request.mode==='local_model'?typeof request.modelId==='string'&&request.modelId.length>0:request.modelId===undefined,'GO_MODEL_SELECTION');return tasks as GoAppTask[];
  }
  private async source(request:GoAppRunRequest,task:GoAppTask,engine?:KataGoClient){
    if(request.mode==='local_model'){
      const model=await this.resolveModel(request.modelId!);check(model&&goLocalModelAvailable(model),'GO_LOCAL_ENDPOINT_REQUIRED');
      const contextWindowTokens=await goLocalContextWindow(model!);
      return {candidate:createGoModelCandidate(model!,{maxCalls:request.maxCandidateCalls,maxOutputTokens:100000,timeoutMs:task.contract.budget.episodeWallTimeoutMs,contextWindowTokens}),engineForScoring:engine};
    }
    if(request.mode==='saved_outputs'){
      const value=request.savedOutputs![task.id],outputs=typeof value==='string'?[value]:value,scenario=task.kind==='state_tracking'?createGoStateScenario(task.contract):task.kind==='move_selection'?createGoDecisionScenario(task.contract):null;
      const answers=outputs.map((rawOutput,i)=>({scenarioId:task.kind==='short_episode'?goEpisodeTurnId(task.contract,i):scenario?.id??task.id,rawOutput}));
      return {candidate:createSavedGoCandidate(answers,request.sourceLabel??'imported-model-outputs'),engineForScoring:engine};
    }
    if(request.mode==='reference_control'&&task.scoringSource==='engine_estimate'){check(engine,'GO_ENGINE_UNAVAILABLE');return createGoReferenceBaseline(engine!);}
    if(request.mode==='reference_control'&&task.kind==='finite_goal'){
      const proof=(await this.catalog()).proofs.get(task.id)!;
      const candidate:GoCandidateSource={identity:{kind:'engine_baseline',modelId:'finite-proof-ceiling-control',sourceHash:proof.proofHash},
        request:async()=>({content:JSON.stringify({move:proof.actions.find(a=>a.value===proof.optimalValue)!.move}),finishReason:'stop'})};
      return {candidate,engineForScoring:engine};
    }
    if(task.repair){
      const proof=(await this.catalog()).repairProofs!.get(task.id)!;
      const candidate:GoCandidateSource={identity:{kind:request.mode==='reference_control'?'engine_baseline':'rule_baseline',modelId:`repair-${request.mode}`,sourceHash:goEvidenceHash({contract:task.repair,mode:request.mode})},
        request:async()=>({content:goPlanRepairControl(task.repair!,proof,request.mode as 'reference_control'|'legal_first'|'greedy_capture'|'seeded_legal'),finishReason:'stop'})};
      return {candidate,engineForScoring:engine};
    }
    if(task.sequence){
      const candidate:GoCandidateSource={identity:{kind:request.mode==='reference_control'?'engine_baseline':'rule_baseline',modelId:`sequence-${request.mode}`,sourceHash:goEvidenceHash({contract:task.sequence,mode:request.mode})},
        request:async()=>({content:goSequenceControl(task.sequence!,request.mode as 'reference_control'|'legal_first'|'greedy_capture'|'seeded_legal'),finishReason:'stop'})};
      return {candidate,engineForScoring:engine};
    }
    return {candidate:createGoRuleBaseline(request.mode==='reference_control'?'greedy_capture':request.mode as 'legal_first'|'greedy_capture'|'seeded_legal'),engineForScoring:engine};
  }
  async create(request:GoAppRunRequest){
    check(!this.creating&&this.active.size===0,'GO_RUN_ALREADY_ACTIVE');this.creating=true;
    try{return await this.createUnlocked(request);}finally{this.creating=false;}
  }
  private async createUnlocked(request:GoAppRunRequest){
    const data=await this.catalog(),tasks=this.validate(request,data);
    // Baseline identity is frozen per task in its native report; the run envelope records the selected procedure.
    const model=request.mode==='local_model'?await this.resolveModel(request.modelId!):null;
    if(request.mode==='local_model')check(model&&goLocalModelAvailable(model),'GO_LOCAL_ENDPOINT_REQUIRED');
    const createdAt=new Date().toISOString(),id=randomUUID(),identity={kind:request.mode==='local_model'?'model_adapter':request.mode==='saved_outputs'?'saved_outputs':request.mode==='reference_control'?'engine_baseline':'rule_baseline',
      modelId:model?.name??request.sourceLabel??request.mode,sourceHash:goEvidenceHash({mode:request.mode,model:model?{id:model.id,name:model.name,baseUrl:model.baseUrl,defaultParams:model.defaultParams}:null})} as GoCandidateSource['identity'];
    const body={schemaVersion:1 as const,request:structuredClone(request),tasks:structuredClone(tasks),candidateIdentity:identity,createdAt},plan={...body,planHash:goEvidenceHash(body)};
    const run:GoAppRun={schemaVersion:1,id,track:'dsr_go_experimental',formalRankingReady:false,createdAt,updatedAt:createdAt,status:'pending',mode:request.mode,
      modelName:model?.displayName??model?.name??request.sourceLabel??null,catalogHash:request.catalogHash,taskIds:request.taskIds,results:[],currentTaskId:null,lastCode:null,
      budget:{maxCandidateCalls:request.maxCandidateCalls,wallTimeoutMs:request.wallTimeoutMs,cashCeilingCNY:0},metrics:{candidateModelCalls:0,engineCalls:0,engineRequests:0,elapsedMs:0},
      summary:{planned:tasks.length,measured:0,unmeasured:0,pending:tasks.length,meanScore:null,motherCount:new Set(tasks.map(t=>t.motherId)).size,familyCount:new Set(tasks.map(t=>t.sourceFamilyId)).size}};
    await fs.mkdir(this.file(id,''),{recursive:true});await fs.writeFile(this.file(id,'plan.json'),JSON.stringify(plan,null,2)+'\n',{flag:'wx'});await this.save(run);
    this.launch(run,plan,data,false);return run;
  }
  private launch(run:GoAppRun,plan:StoredPlan,data:GoCatalogData,resume:boolean){const controller=new AbortController();this.active.set(run.id,controller);
    const job=this.execute(run,plan,data,controller,resume).catch(async error=>{run.status='interrupted';run.lastCode=safeCode(error);await this.save(run);})
      .finally(()=>{this.active.delete(run.id);this.jobs.delete(run.id);});this.jobs.set(run.id,job);}
  private summarize(run:GoAppRun,tasks:GoAppTask[]){
    const measured=run.results.filter(r=>r.status==='measured'),groups=new Map<string,number[]>();
    for(const r of measured){const mother=tasks.find(t=>t.id===r.id)!.motherId;groups.set(mother,[...(groups.get(mother)??[]),r.score!]);}
    const values=[...groups.values()].map(a=>a.reduce((n,v)=>n+v,0)/a.length),oneSource=new Set(tasks.map(t=>t.scoringSource)).size===1&&!tasks.some(t=>t.condition==='renewal');
    run.summary={...run.summary,measured:measured.length,unmeasured:run.results.filter(r=>r.status==='unmeasured').length,
      pending:run.taskIds.length-run.results.filter(r=>r.status!=='paused').length,meanScore:oneSource&&values.length?values.reduce((n,v)=>n+v,0)/values.length:null};
    run.metrics.candidateModelCalls=run.results.reduce((n,r)=>n+r.candidateModelCalls,0);run.metrics.engineCalls=run.results.reduce((n,r)=>n+r.engineCalls,0);
  }
  private async openEngine(data:GoCatalogData){const file=data.engineConfigFile,config=JSON.parse(await fs.readFile(file,'utf8'));
    for(const key of ['executable','model','config',...(config.tuningFile?['tuningFile']:[])])config[key]=path.resolve(path.dirname(file),config[key]);
    const engine=await KataGoClient.open(config);if(engine.identity.identityHash!==data.engineIdentityHash){await engine.close();throw Error('GO_ENGINE_IDENTITY_CHANGED');}return engine;}
  private async execute(run:GoAppRun,plan:StoredPlan,data:GoCatalogData,controller:AbortController,resume:boolean){
    run.status='running';await this.save(run);let engine:KataGoClient|undefined;
    const initialEngineRequests=run.metrics.engineRequests??run.metrics.engineCalls,
      expires=Date.parse(run.createdAt)+plan.request.wallTimeoutMs,timer=setTimeout(()=>controller.abort('RUN_WALL_LIMIT'),Math.max(1,expires-Date.now()));
    try{
      for(const task of plan.tasks){
        const prior=run.results.find(r=>r.id===task.id);if(prior&&prior.status!=='paused')continue;
        if(controller.signal.aborted||Date.now()>=expires){run.lastCode='GO_RUN_CANCELLED_OR_LIMIT';break;}
        run.currentTaskId=task.id;await this.save(run);const ordinal=plan.tasks.indexOf(task),taskDir=this.file(run.id,`task-${ordinal}`);
        let resuming=false;try{await fs.access(taskDir);resuming=true;}catch{}
        // An ambiguous non-episode action is never reissued after restart.
        if(resuming&&task.kind!=='short_episode')throw Object.assign(Error('GO_UNCERTAIN_ACTION_NO_RETRY'),{code:'GO_UNCERTAIN_ACTION_NO_RETRY'});
        if(task.scoringSource==='engine_estimate'&&!engine){try{engine=await this.openEngine(data);}catch{
          const result=this.emptyResult(task,'GO_ENGINE_UNAVAILABLE');run.results.push(result);this.summarize(run,plan.tasks);await this.save(run);continue;}}
        const {candidate,engineForScoring}=await this.source(plan.request,task,engine);
        const start=Date.now();let result:GoAppTaskResult;
        if(task.kind==='short_episode'){
          const journal=await openGoEpisodeJournal(taskDir,{resume:resuming}),committed=[...journal.events];let report:GoEpisodeReport;
          try{report=await runGoEpisode({contract:task.contract,candidate,engine:engineForScoring,signal:controller.signal,
            ...(resuming?{events:journal.events}:{}),onEvent:async event=>{await journal.append(event);committed.push(event);const p=event.payload;
              if(p.type==='action'){
                const live=createGoEpisodeReport(committed);
                result=this.episodeResult(task,live);run.results=run.results.filter(r=>r.id!==task.id);run.results.push(result);this.summarize(run,plan.tasks);await this.save(run);}}});
            regradeGoEpisode(report);const reportFile=path.join(taskDir,`report-${report.events.length}.json`);
            try{const saved=JSON.parse(await fs.readFile(reportFile,'utf8'));check(goEvidenceHash(saved)===goEvidenceHash(report),'GO_EPISODE_SNAPSHOT_CHANGED');}
            catch(error){if((error as {code?:string}).code!=='ENOENT')throw error;await fs.writeFile(reportFile,JSON.stringify(report,null,2)+'\n',{flag:'wx'});}
            result=this.episodeResult(task,report);
          }finally{await journal.close();}
        }else{
          await fs.mkdir(taskDir);await fs.writeFile(path.join(taskDir,'intent.json'),JSON.stringify({task,identity:candidate.identity,createdAt:new Date().toISOString()},null,2)+'\n',{flag:'wx'});
          if(task.kind==='finite_goal'||task.sequence||task.repair){
            let output;
            try{output=normalizeGoCandidateOutput(await candidate.request({scenarioId:task.id,prompt:task.repair?goPlanRepairPrompt(task.repair):task.sequence?goSequencePrompt(task.sequence):finitePrompt(data,task.id),position:task.contract.position,contract:task.contract,
              maxOutputTokens:task.contract.budget.perTurnMaxOutputTokens,signal:controller.signal}));}
            catch(error){result=this.emptyResult(task,controller.signal.aborted?'USER_CANCELLED':safeCode(error));result.candidateModelCalls=candidate.identity.kind==='model_adapter'?1:0;result.elapsedMs=Date.now()-start;
              if(task.condition!=='renewal'&&!controller.signal.aborted&&result.reason==='GO_MODEL_CALL_TIMEOUT'&&result.elapsedMs>=task.contract.budget.episodeWallTimeoutMs){result.status='measured';result.score=0;}
              const failure={schemaVersion:1,purpose:'go-app-recorded-failure',task,identity:candidate.identity,result};
              await fs.writeFile(path.join(taskDir,'failure.json'),JSON.stringify({...failure,failureHash:goEvidenceHash(failure)},null,2)+'\n',{flag:'wx'});}
            if(output){await fs.writeFile(path.join(taskDir,'output.json'),JSON.stringify(output,null,2)+'\n',{flag:'wx'});
              let sequenceEvidence,repairEvidence;
              try{if(task.repair)check(data.repairProofs?.has(task.id),'GO_REPAIR_PROOF_MISSING');
                repairEvidence=task.repair?gradeGoPlanRepair(task.repair,output.content,data.repairProofs!.get(task.id)):null;
                sequenceEvidence=task.sequence?gradeGoSequence(task.sequence,output.content,controller.signal):null;}
              catch(error){
                // A bounded objective proof failure is missing, never an engine
                // estimate or candidate loss. Retain the completed raw response.
                result=this.emptyResult(task,safeCode(error));result.rawOutputs=[output.content];
                result.candidateModelCalls=candidate.identity.kind==='model_adapter'?1:0;result.elapsedMs=Date.now()-start;
                const failure={schemaVersion:1,purpose:'go-app-recorded-failure',task,identity:candidate.identity,output,result};
                await fs.writeFile(path.join(taskDir,'failure.json'),JSON.stringify({...failure,failureHash:goEvidenceHash(failure)},null,2)+'\n',{flag:'wx'});
                run.results=run.results.filter(r=>r.id!==task.id);run.results.push(result);this.summarize(run,plan.tasks);run.lastCode=result.reason;break;
              }
              const
                grade=repairEvidence?.grade??sequenceEvidence?.grade??gradeGoFiniteGoal(data.proofs.get(task.id)!,output.content),budgetFailed=output.finishReason==='length'||(output.usage?.outputTokens??0)>task.contract.budget.perTurnMaxOutputTokens
                ||(output.latencyMs??0)>task.contract.budget.episodeWallTimeoutMs,
                providerFault=output.finishReason==='error'||(task.condition==='renewal'&&!['stop','length'].includes(output.finishReason)),resourceMissing=task.condition==='renewal'&&budgetFailed;
              const body={schemaVersion:1,purpose:repairEvidence?'go-app-repair-task':sequenceEvidence?'go-app-sequence-task':'go-app-finite-task',budgetPolicy:task.condition==='renewal'?'renewal-resource-missing-v1':'tokens-and-wall-v2',task,candidate:candidate.identity,output,grade,
                ...(repairEvidence?{repairEvidence}:sequenceEvidence?{sequenceEvidence}:{proofHash:data.proofs.get(task.id)!.proofHash}),budgetFailed},report={...body,reportHash:goEvidenceHash(body)};
              await fs.writeFile(path.join(taskDir,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
              result={id:task.id,status:providerFault||resourceMissing?'unmeasured':budgetFailed?'measured':grade.status as 'measured'|'unmeasured',score:providerFault||resourceMissing?null:budgetFailed?0:grade.score,reason:providerFault?'PROVIDER_ERROR':budgetFailed?'MODEL_OUTPUT_BUDGET':grade.errors[0]??'SCORED',reportHash:report.reportHash,
                board:repairEvidence?new GoState(repairEvidence.grade.position).snapshot().board:task.board,position:repairEvidence?.grade.position??task.contract.position,rawOutputs:[output.content],candidateModelCalls:candidate.identity.kind==='model_adapter'?1:0,engineCalls:0,elapsedMs:Date.now()-start,scoringSource:task.scoringSource,
                ...(sequenceEvidence?{sequenceDiagnostics:this.sequenceDiagnostics(sequenceEvidence.grade)}:{}),
                ...(repairEvidence&&!budgetFailed&&!providerFault?{repairDiagnostics:repairEvidence.grade.diagnostics}:{})};
            }
          }else{
            const scenario=task.kind==='state_tracking'?createGoStateScenario(task.contract):createGoDecisionScenario(task.contract),report=await runGoExperiment({scenarios:[scenario],candidate,engine:engineForScoring,
              signal:controller.signal,maxCandidateCalls:1,totalWallTimeoutMs:Math.min(600000,Math.max(1000,expires-Date.now())),onManifest:async m=>{await fs.writeFile(path.join(taskDir,'manifest.json'),JSON.stringify(m,null,2)+'\n',{flag:'wx'});}});
            regradeGoExperiment(report);await fs.writeFile(path.join(taskDir,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});result=this.singleResult(task,report);
          }
        }
        run.results=run.results.filter(r=>r.id!==task.id);run.results.push(result!);run.metrics.elapsedMs=Date.now()-Date.parse(run.createdAt);this.summarize(run,plan.tasks);
        if(engine)run.metrics.engineRequests=initialEngineRequests+engine.transportRecords().filter(r=>r.request.maxVisits!==undefined&&r.sent).length;await this.save(run);
        if(result!.status==='paused'){run.status='paused';run.lastCode=result!.reason;break;}
        if(candidate.identity.kind==='model_adapter'&&result!.status==='unmeasured'
          &&(result!.reason.startsWith('GO_MODEL_')||['CANDIDATE_PROVIDER_ERROR','CANDIDATE_PROVIDER_FAILED','PROVIDER_ERROR'].includes(result!.reason))){run.lastCode=result!.reason;break;}
      }
      if(run.status==='running')run.status=controller.signal.aborted?'cancelled':run.results.length===run.taskIds.length?'completed':'interrupted';
      run.currentTaskId=null;run.metrics.elapsedMs=Date.now()-Date.parse(run.createdAt);
    }finally{clearTimeout(timer);if(engine){await engine.close();const transportRecords=engine.transportRecords();run.metrics.engineRequests=initialEngineRequests+transportRecords.filter(r=>r.request.maxVisits!==undefined&&r.sent).length;
      await fs.writeFile(this.file(run.id,`engine-cleanup-${randomUUID()}.json`),JSON.stringify({diagnostics:engine.diagnostics(),transportRecords},null,2)+'\n',{flag:'wx'});}
      await this.save(run);}
  }
  private emptyResult(t:GoAppTask,reason:string):GoAppTaskResult{return {id:t.id,status:'unmeasured',score:null,reason,reportHash:goEvidenceHash({taskHash:t.contractHash,reason}),
    board:t.board,position:t.contract.position,rawOutputs:[],candidateModelCalls:0,engineCalls:0,elapsedMs:0,scoringSource:t.scoringSource};}
  private sequenceDiagnostics(grade:ReturnType<typeof regradeGoSequence>){return {plies:grade.plies.map(({ply,player,move,loss,discriminates,score})=>({ply,player,move,loss,discriminates,score})),stateCorrect:grade.stateCorrect,actualRemovedTargets:grade.actualRemovedTargets};}
  private episodeResult(t:GoAppTask,r:GoEpisodeReport):GoAppTaskResult{return {id:t.id,status:r.status,score:r.score,reason:r.reason,reportHash:r.reportHash,
    board:new GoState(r.position).snapshot().board,position:r.position,rawOutputs:r.slots.flatMap(s=>s.output?[s.output.content]:[]),candidateModelCalls:r.metrics.candidateModelCalls,
    engineCalls:r.metrics.engineCalls,elapsedMs:r.metrics.elapsedMs,scoringSource:t.scoringSource};}
  private singleResult(t:GoAppTask,r:GoExperimentReport):GoAppTaskResult{const v=r.results[0],resourceMissing=t.condition==='renewal'&&v.output&&(v.output.finishReason!=='stop'||(v.output.usage?.outputTokens??0)>t.contract.budget.perTurnMaxOutputTokens||(v.output.latencyMs??0)>t.contract.budget.episodeWallTimeoutMs);return {id:t.id,status:resourceMissing?'unmeasured':v.status,score:resourceMissing?null:v.score,reason:resourceMissing?'MODEL_OUTPUT_BUDGET':v.failureCode??v.outcome,reportHash:r.reportHash,
    board:t.board,position:t.contract.position,rawOutputs:v.output?[v.output.content]:[],candidateModelCalls:r.metrics.candidateModelCalls,
    engineCalls:v.decisionEvidence?new Set(v.decisionEvidence.rounds.flatMap(round=>[round.search,round.reference,round.candidate].flatMap(e=>e?[e.evidenceHash]:[]))).size:0,
    elapsedMs:r.metrics.elapsedMs,scoringSource:t.scoringSource};}
  async cancel(id:string){const controller=this.active.get(id);check(controller,'GO_RUN_NOT_ACTIVE');controller!.abort('USER_CANCELLED');return this.get(id);}
  async resume(id:string){check(!this.active.size,'GO_RUN_ALREADY_ACTIVE');const run=await this.get(id);check(['paused','interrupted'].includes(run.status),'GO_RUN_NOT_RESUMABLE');
    const plan=JSON.parse(await fs.readFile(this.file(id,'plan.json'),'utf8')) as StoredPlan,{planHash,...body}=plan;check(planHash===goEvidenceHash(body),'GO_PLAN_CHANGED');
    const data=await this.catalog();check(run.catalogHash===data.catalog.catalogHash,'GO_CATALOG_CHANGED');
    const model=plan.request.mode==='local_model'?await this.resolveModel(plan.request.modelId!):null;
    const expected=goEvidenceHash({mode:plan.request.mode,model:model?{id:model.id,name:model.name,baseUrl:model.baseUrl,defaultParams:model.defaultParams}:null});
    check(expected===plan.candidateIdentity.sourceHash,'GO_MODEL_CHANGED');check(Date.now()-Date.parse(run.createdAt)<run.budget.wallTimeoutMs,'GO_RUN_WALL_LIMIT');
    this.launch(run,plan,data,true);return run;}
  async evidence(id:string,taskId:string){const run=await this.get(id),index=run.taskIds.indexOf(taskId);check(index>=0,'GO_TASK_NOT_IN_RUN');const dir=this.file(id,`task-${index}`);
    const files=(await fs.readdir(dir)).filter(f=>/^report(-\d+)?\.json$/.test(f)).sort((a,b)=>parseInt(b.match(/\d+/)?.[0]??'0')-parseInt(a.match(/\d+/)?.[0]??'0'));
    if(!files.length){
      let failure;try{failure=JSON.parse(await fs.readFile(path.join(dir,'failure.json'),'utf8'));}catch{throw Object.assign(Error('GO_REPORT_PENDING'),{code:'GO_REPORT_PENDING'});}
      const {failureHash,...body}=failure;check(failureHash===goEvidenceHash(body)&&failure.purpose==='go-app-recorded-failure'
        &&goEvidenceHash(failure.result)===goEvidenceHash(run.results.find(r=>r.id===taskId))
        &&((failure.result.status==='unmeasured'&&failure.result.score===null)||(failure.result.status==='measured'&&failure.result.score===0
          &&failure.result.reason==='GO_MODEL_CALL_TIMEOUT'&&failure.result.elapsedMs>=failure.task.contract.budget.episodeWallTimeoutMs)),'GO_FAILURE_CHANGED');return failure;
    }
    const report=JSON.parse(await fs.readFile(path.join(dir,files[0]),'utf8'));
    if(report.purpose==='go-app-repair-task'){
      const {reportHash,...body}=report,task=(await this.catalog()).catalog.tasks.find(t=>t.id===taskId)!;
      check(reportHash===goEvidenceHash(body)&&goEvidenceHash(report.repairEvidence.contract)===task.contractHash
        &&goEvidenceHash(report.task.repair)===goEvidenceHash(task.repair)&&report.output.content===report.repairEvidence.rawOutput
        &&goEvidenceHash(regradeGoPlanRepair(report.repairEvidence))===goEvidenceHash(report.grade),'GO_REPORT_CHANGED');
    }else if(report.purpose==='go-app-sequence-task'){
      const {reportHash,...body}=report,task=(await this.catalog()).catalog.tasks.find(t=>t.id===taskId)!;
      check(reportHash===goEvidenceHash(body)&&goEvidenceHash(report.sequenceEvidence.contract)===task.contractHash
        &&report.output.content===report.sequenceEvidence.rawOutput&&goEvidenceHash(regradeGoSequence(report.sequenceEvidence))===goEvidenceHash(report.grade),'GO_REPORT_CHANGED');
    }else if(report.purpose==='go-app-finite-task'){
      const {reportHash,...body}=report,proof=(await this.catalog()).proofs.get(taskId)!;check(reportHash===goEvidenceHash(body)&&report.proofHash===proof.proofHash
        &&goEvidenceHash(gradeGoFiniteGoal(proof,report.output.content))===goEvidenceHash(report.grade),'GO_REPORT_CHANGED');
    }else if(report.events)regradeGoEpisode(report);else regradeGoExperiment(report);
    const originalTask=(await this.catalog()).catalog.tasks.find(t=>t.id===taskId)!;
    const bound=report.task?.contract??report.manifest.contract??report.manifest.benchmarkPack?.scenarios[0].requirements.go;
    check(goEvidenceHash(bound)===goEvidenceHash(originalTask.contract),'GO_REPORT_TASK_CHANGED');
    const saved=run.results.find(r=>r.id===taskId);check(saved&&saved.reportHash===report.reportHash,'GO_RESULT_CHANGED');
    const native=report.events?this.episodeResult(originalTask,report):['go-app-finite-task','go-app-sequence-task','go-app-repair-task'].includes(report.purpose)?null:this.singleResult(originalTask,report);
    if(native)check(goEvidenceHash(native)===goEvidenceHash(saved),'GO_RESULT_CHANGED');
    else {const failed=report.output.finishReason==='length'||(report.output.usage?.outputTokens??0)>originalTask.contract.budget.perTurnMaxOutputTokens
        ||(['tokens-and-wall-v2','renewal-resource-missing-v1'].includes(report.budgetPolicy)&&(report.output.latencyMs??0)>originalTask.contract.budget.episodeWallTimeoutMs),
      renewal=report.budgetPolicy==='renewal-resource-missing-v1',providerFault=report.output.finishReason==='error'||(renewal&&!['stop','length'].includes(report.output.finishReason)),score=providerFault||(renewal&&failed)?null:failed?0:report.grade.score,status=providerFault||(renewal&&failed)?'unmeasured':failed?'measured':report.grade.status;
      if(originalTask.condition==='renewal')check(renewal,'GO_RENEWAL_RESOURCE_POLICY_CHANGED');
      check(report.budgetFailed===failed&&saved!.score===score&&saved!.status===status&&goEvidenceHash(saved!.rawOutputs)===goEvidenceHash([report.output.content]),'GO_RESULT_CHANGED');}
    if(report.sequenceEvidence)check(goEvidenceHash(saved!.sequenceDiagnostics)===goEvidenceHash(this.sequenceDiagnostics(report.grade)),'GO_RESULT_CHANGED');
    if(report.repairEvidence){
      const profile=!report.budgetFailed&&report.output.finishReason!=='error'?report.grade.diagnostics:undefined;
      check(goEvidenceHash(saved!.repairDiagnostics??null)===goEvidenceHash(profile??null)&&new GoState(saved!.position).hash()===new GoState(report.grade.position).hash()
        &&goEvidenceHash(saved!.board)===goEvidenceHash(new GoState(report.grade.position).snapshot().board),'GO_RESULT_CHANGED');
    }
    return report;
  }
  async valueDiagnostics(id:string,taskId:string){
    const report=await this.evidence(id,taskId),decisions=report.events?report.slots.filter((s:any)=>s.decision).map((s:any)=>({turn:s.turn,decision:goDecisionValueDiagnostics(s.decision)})):
      (report.results??[]).filter((r:any)=>r.decisionEvidence).map((r:any)=>({turn:0,decision:goDecisionValueDiagnostics(r.decisionEvidence)}));
    return {scoringPolicyChanged:false,pointEstimateIsGold:false,decisions,saturatedTurns:decisions.filter((d:any)=>d.decision.flags.includes('SATURATED_REFERENCE_WINRATE')).length,
      fullScorePointDifferenceTurns:decisions.filter((d:any)=>d.decision.flags.includes('FULL_WINRATE_SCORE_WITH_POINT_DIFFERENCE')).length};
  }
  async export(id:string){const run=await this.get(id),plan=JSON.parse(await fs.readFile(this.file(id,'plan.json'),'utf8')) as StoredPlan,{planHash,...body}=plan;check(planHash===goEvidenceHash(body),'GO_PLAN_CHANGED');
    const reports:Array<{id:string;report:unknown}>=[];for(const r of run.results){if(r.status==='paused')continue;try{reports.push({id:r.id,report:await this.evidence(id,r.id)});}catch(error){if(r.rawOutputs.length)throw error;}}
    const data=await this.catalog(),finiteProofs=Object.fromEntries(plan.tasks.filter(t=>t.kind==='finite_goal').map(t=>[t.id,data.proofs.get(t.id)])),
      cleanupFiles=(await fs.readdir(this.file(id,''))).filter(f=>/^engine-cleanup-[a-f0-9-]+\.json$/.test(f)),engineCleanup:unknown[]=[];
    for(const f of cleanupFiles)engineCleanup.push(JSON.parse(await fs.readFile(this.file(id,f),'utf8')));
    const content={schemaVersion:1,track:'dsr_go_experimental',formalRankingReady:false,run,plan,reports,finiteProofs,engineCleanup,modelCredentialsIncluded:false};
    return {...content,exportHash:goEvidenceHash(content)};}
  async replay(id:string,taskId:string){const report=await this.evidence(id,taskId),data=await this.catalog(),task=data.catalog.tasks.find(t=>t.id===taskId)!;
    const actions=report.events?report.events.filter((e:any)=>e.payload.type==='action').map((e:any)=>({actor:e.payload.actor,move:e.payload.move})):
      report.sequenceEvidence||report.repairEvidence?report.grade.position.moves.slice(task.contract.position.moves.length).map(([actor,move]:[string,string])=>({actor,move})):[],
      state=new GoState({...task.contract.position,moves:[]}),frames:Array<{ply:number;actor:string;move:string|null;board:string[];stateHash:string}>=
      [{ply:0,actor:'setup',move:null,board:state.snapshot().board,stateHash:state.hash()}];
    for(const [color,move] of task.contract.position.moves){check(state.play(move,color).legal,'GO_REPLAY_ILLEGAL');frames.push({ply:frames.length,actor:color,move,board:state.snapshot().board,stateHash:state.hash()});}
    for(const a of actions){check(state.play(a.move).legal,'GO_REPLAY_ILLEGAL');frames.push({ply:frames.length,actor:a.actor,move:a.move,board:state.snapshot().board,stateHash:state.hash()});}
    return {taskId,reportHash:report.reportHash,frames,engineCalled:false,candidateModelCalled:false};
  }
  async prompt(taskId:string){const data=await this.catalog(),task=data.catalog.tasks.find(t=>t.id===taskId);check(task,'GO_TASK_NOT_FOUND');
    return {id:taskId,prompt:task!.repair?goPlanRepairPrompt(task!.repair):task!.sequence?goSequencePrompt(task!.sequence):task!.kind==='finite_goal'?finitePrompt(data,taskId):task!.kind==='state_tracking'?createGoStateScenario(task!.contract).promptTemplate:
      createGoDecisionScenario(task!.kind==='short_episode'?{...task!.contract,task:{kind:'move_selection',allowPass:false,maxModelTurns:1,legalityProbes:[]},
        budget:{...task!.contract.budget,maxModelCalls:1,maxCumulativeOutputTokens:task!.contract.budget.perTurnMaxOutputTokens}}:task!.contract).promptTemplate};
  }
  async close(){for(const c of this.active.values())c.abort('SERVER_SHUTDOWN');await Promise.allSettled([...this.jobs.values()]);}
}
